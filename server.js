import {valueFor,eligible,deviceOffer,ADMIN_RESULTS,notification,alertPrefs,transitions} from './administration.js';
import express from 'express';
import helmet from 'helmet';
import {rateLimit} from 'express-rate-limit';
import {MongoClient} from 'mongodb';
import {randomUUID,randomBytes} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {sha,same,uuid,validSeconds,validToken,validPairCode,COMMAND_TTL_MS,PAIR_TTL_MS,signSession,verifySession,commandState} from './policy.js';
import {ScreenViews,MAX_FRAME_BYTES,screenEligible,sessionEligible} from './screen-view.js';
import {telemetry,canSilence,alarmEmail,ALARM_TTL_MS,ALARM_RESULTS} from './management.js';
const {MONGODB_URI,MONGODB_DB='piso_tabs_remote_access',APP_ORIGIN,ADMIN_PASSWORD,SESSION_SECRET}=process.env;
if(!MONGODB_URI || !APP_ORIGIN || new URL(APP_ORIGIN).origin !== APP_ORIGIN || !APP_ORIGIN.startsWith('https://') || !ADMIN_PASSWORD || ADMIN_PASSWORD.length<20 || !SESSION_SECRET || SESSION_SECRET.length<32) throw Error('Configure MongoDB, exact HTTPS APP_ORIGIN, ADMIN_PASSWORD (20+ chars), SESSION_SECRET (32+ chars)');
const client = new MongoClient(MONGODB_URI,{serverSelectionTimeoutMS:10000,retryWrites:true});
await client.connect();
const db=client.db(MONGODB_DB), devices=db.collection('remote_devices'), commands=db.collection('remote_commands');
const adminCommands=db.collection('remote_admin_commands');
await adminCommands.createIndex({deviceId:1},{unique:true,partialFilterExpression:{state:'pending'}});
const alarmCommands=db.collection('remote_alarm_commands'), alerts=db.collection('remote_security_events');
const emailConfig=process.env.RESEND_API_KEY && process.env.ALERT_FROM && process.env.ALERT_TO ? {from:process.env.ALERT_FROM,to:process.env.ALERT_TO,origin:APP_ORIGIN} : null;
await alarmCommands.createIndex({deviceId:1,state:1,expiresAt:1});
await alerts.createIndex({emailState:1,nextAttempt:1});
await devices.createIndex({pairHash:1},{unique:true});
await devices.createIndex({tokenHash:1},{unique:true,sparse:true});
await commands.createIndex({deviceId:1,state:1,createdAt:1});
const app=express();
const screenViews=new ScreenViews();
const screenCleanup=setInterval(()=>screenViews.clean(),1000); screenCleanup.unref();
app.disable('x-powered-by'); app.set('trust proxy',1);
app.use(helmet()); app.use(express.json({limit:'24kb'}));
const err=(res,status,code)=>res.status(status).json({error:code});
const wrap=fn=>(req,res,next)=>Promise.resolve(fn(req,res,next)).catch(next);
app.get('/healthz',wrap(async(req,res)=>{await db.command({ping:1});res.json({ok:true});}));
app.use('/api',(req,res,next)=>{res.set('Cache-Control','no-store');next();});
const limit=(max,windowMs)=>rateLimit({limit:max,windowMs,standardHeaders:true,legacyHeaders:false,message:{error:'RATE_LIMITED'}});
const adminLimit=limit(180,60000), deviceLimit=limit(1800,60000), loginLimit=limit(8,15*60000);
function origin(req,res,next){if(req.get('origin')!==APP_ORIGIN)return err(res,403,'ORIGIN_DENIED'); next();}
const cookieName='__Host-piso_remote';
function cookie(req){return (req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith(cookieName+'='))?.slice(cookieName.length+1);}
function admin(req,res,next){if(!verifySession(cookie(req),SESSION_SECRET))return err(res,401,'LOGIN_REQUIRED');next();}
app.post('/api/login',loginLimit,origin,(req,res)=>{const password=req.body?.password;if(typeof password!=='string'||password.length>1024||!same(password,ADMIN_PASSWORD))return err(res,401,'INVALID_LOGIN');res.cookie(cookieName,signSession(SESSION_SECRET),{httpOnly:true,secure:true,sameSite:'strict',path:'/',maxAge:8*60*60*1000});res.json({ok:true});});
app.post('/api/logout',origin,(req,res)=>{if(cookie(req))screenViews.stopOwner(sha(cookie(req)));res.clearCookie(cookieName,{httpOnly:true,secure:true,sameSite:'strict',path:'/'});res.json({ok:true});});
app.use('/api/admin',adminLimit,admin);
app.get('/api/admin/overview',wrap(async(req,res)=>{
  const ds=await devices.find({}, {projection:{label:1,createdAt:1,pairedAt:1,pairExpiresAt:1,lastSeenAt:1,disabled:1,licensed:1,remainingSeconds:1,telemetry:1,telemetryAt:1,alertPreferences:1}}).sort({createdAt:-1}).limit(200).toArray();
  const cs=await commands.find({},{projection:{deviceId:1,seconds:1,createdAt:1,expiresAt:1,state:1,deliveredAt:1,ackedAt:1,reason:1}}).sort({createdAt:-1}).limit(100).toArray();
  const ac=await alarmCommands.find({}, {projection:{deviceId:1,type:1,createdAt:1,expiresAt:1,state:1,deliveredAt:1,ackedAt:1,reason:1}}).sort({createdAt:-1}).limit(100).toArray();
  const incidents=await alerts.find({}, {projection:{deviceId:1,label:1,causes:1,createdAt:1,emailState:1}}).sort({createdAt:-1}).limit(100).toArray();
  const changes=await adminCommands.find({}, {projection:{deviceId:1,type:1,state:1,createdAt:1,expiresAt:1,deliveredAt:1,ackedAt:1,reason:1}}).sort({createdAt:-1}).limit(100).toArray();
  res.json({adminCommands:changes.map(c=>({...c,status:commandState(c)})),emailConfigured:!!emailConfig,incidents,alarmCommands:ac.map(c=>({...c,status:commandState(c)})),devices:ds.map(d=>({...d,online:!!d.lastSeenAt && Date.now()-d.lastSeenAt.getTime()<35000})),commands:cs.map(c=>({...c,status:commandState(c)}))});
}));
app.post('/api/admin/pairings',origin,wrap(async(req,res)=>{
  const label=req.body?.label;if(typeof label!=='string'||label.trim().length<1||label.trim().length>60)return err(res,400,'INVALID_LABEL');
  const code=randomBytes(16).toString('hex'), id=randomUUID(), now=new Date();
  await devices.insertOne({_id:id,label:label.trim(),pairHash:sha(code),pairExpiresAt:new Date(now.getTime()+PAIR_TTL_MS),createdAt:now,disabled:false},{writeConcern:{w:'majority'}});
  res.status(201).json({id,code,expiresInSeconds:PAIR_TTL_MS/1000});
}));
app.post('/api/admin/devices/:id/grants',origin,wrap(async(req,res)=>{
  const deviceId=req.params.id,{requestId,seconds}=req.body||{};
  if(!uuid(deviceId)||!uuid(requestId)||!validSeconds(seconds))return err(res,400,'INVALID_GRANT');
  const prior=await commands.findOne({_id:requestId});
  if(prior){if(prior.deviceId!==deviceId||prior.seconds!==seconds)return err(res,409,'REQUEST_ID_CONFLICT');return res.json({id:requestId,status:commandState(prior)});}
  const d=await devices.findOne({_id:deviceId,disabled:false,pairedAt:{$exists:true}});if(!d)return err(res,409,'DEVICE_NOT_PAIRED');
  if(d.licensed===false)return err(res,409,'DEVICE_UNLICENSED');
  const now=new Date(),doc={_id:requestId,deviceId,seconds,state:'pending',createdAt:now,expiresAt:new Date(now.getTime()+COMMAND_TTL_MS)};
  try{await commands.insertOne(doc,{writeConcern:{w:'majority'}});}catch(e){if(e.code!==11000)throw e;const old=await commands.findOne({_id:requestId});if(!old||old.deviceId!==deviceId||old.seconds!==seconds)return err(res,409,'REQUEST_ID_CONFLICT');return res.json({id:requestId,status:commandState(old)});}
  res.status(201).json({id:requestId,status:'queued'});
}));
// Changes are explicitly typed, short-lived and bound to one device. Credentials are browser-encrypted.
app.post('/api/admin/devices/:id/change',origin,loginLimit,wrap(async(req,res)=>{
 const deviceId=req.params.id,{password,requestId,type,value}=req.body||{};
 if(typeof password!=='string'||password.length>1024||!same(password,ADMIN_PASSWORD))return err(res,401,'INVALID_LOGIN');
 const v=valueFor(type,value); if(!uuid(deviceId)||!uuid(requestId)||!v)return err(res,400,'INVALID_CHANGE');
 const prior=await adminCommands.findOne({_id:requestId});if(prior){if(prior.deviceId!==deviceId||prior.type!==type)return err(res,409,'REQUEST_ID_CONFLICT');return res.json({id:requestId,status:commandState(prior)});}
 const d=await devices.findOne({_id:deviceId});if(!eligible(d))return err(res,409,'ADMIN_NOT_AVAILABLE');
 if(type!=='business'&&d.remainingSeconds>0)return err(res,409,'PAID_SESSION_ACTIVE');
 if(type==='pricing'&&d.telemetry.administration.businessClosed!==true)return err(res,409,'CLOSE_BUSINESS_BEFORE_PRICING');
 if(type==='credential'&&!d.telemetry.administration.key)return err(res,409,'NO_DEVICE_KEY');
 const now=new Date();
 await adminCommands.updateMany({deviceId,state:'pending',expiresAt:{$lte:now}},{$set:{state:'expired_unconfirmed'},$unset:{value:''}});
 try{await adminCommands.insertOne({_id:requestId,deviceId,type,value:v,state:'pending',createdAt:now,expiresAt:new Date(now.getTime()+60000)},{writeConcern:{w:'majority'}});}catch(e){if(e.code===11000)return err(res,409,'CHANGE_ALREADY_PENDING');throw e;}
 res.status(201).json({id:requestId,status:'queued'});
}));
app.post('/api/admin/devices/:id/rename',origin,loginLimit,wrap(async(req,res)=>{
 const {password,label}=req.body||{};if(typeof password!=='string'||password.length>1024||!same(password,ADMIN_PASSWORD))return err(res,401,'INVALID_LOGIN');
 if(!uuid(req.params.id)||typeof label!=='string'||!label.trim()||label.trim().length>60)return err(res,400,'INVALID_LABEL');
 const r=await devices.updateOne({_id:req.params.id,disabled:false},{$set:{label:label.trim()}},{writeConcern:{w:'majority'}});if(!r.matchedCount)return err(res,404,'NOT_FOUND');res.json({ok:true});
}));
app.post('/api/admin/devices/:id/alerts',origin,loginLimit,wrap(async(req,res)=>{
 const {password,preferences}=req.body||{};if(typeof password!=='string'||password.length>1024||!same(password,ADMIN_PASSWORD))return err(res,401,'INVALID_LOGIN');
 if(!uuid(req.params.id)||!preferences||!['offline','online','lowBattery','charger','restart'].every(k=>typeof preferences[k]==='boolean')||!Number.isInteger(preferences.cashThresholdCentavos)||preferences.cashThresholdCentavos<0||preferences.cashThresholdCentavos>100000000)return err(res,400,'INVALID_ALERT_PREFERENCES');
 const r=await devices.updateOne({_id:req.params.id,disabled:false},{$set:{alertPreferences:alertPrefs(preferences)}},{writeConcern:{w:'majority'}});if(!r.matchedCount)return err(res,404,'NOT_FOUND');res.json({ok:true});
}));
// Fresh operator password required for every new silence request. No password is stored in the command.
app.post('/api/admin/devices/:id/silence-theft',origin,loginLimit,wrap(async(req,res)=>{
 const deviceId=req.params.id,{requestId,incidentId,password}=req.body||{};
 if(!uuid(deviceId)||!uuid(requestId)||!uuid(incidentId))return err(res,400,'INVALID_ALARM_COMMAND');
 if(typeof password!=='string'||password.length>1024||!same(password,ADMIN_PASSWORD))return err(res,401,'INVALID_LOGIN');
 const prior=await alarmCommands.findOne({_id:requestId});
 if(prior){if(prior.deviceId!==deviceId||prior.incidentId!==incidentId)return err(res,409,'REQUEST_ID_CONFLICT');return res.json({id:requestId,status:commandState(prior)});}
 const d=await devices.findOne({_id:deviceId});if(!canSilence(d,incidentId))return err(res,409,'ALARM_NOT_AVAILABLE');
 const now=new Date(),doc={_id:requestId,deviceId,incidentId,type:'silence_theft',state:'pending',createdAt:now,expiresAt:new Date(now.getTime()+ALARM_TTL_MS)};
 try{await alarmCommands.insertOne(doc,{writeConcern:{w:'majority'}});}catch(e){if(e.code!==11000)throw e;const old=await alarmCommands.findOne({_id:requestId});if(!old||old.deviceId!==deviceId||old.incidentId!==incidentId)return err(res,409,'REQUEST_ID_CONFLICT');return res.json({id:requestId,status:commandState(old)});}
 res.status(201).json({id:requestId,status:'queued'});
}));
// Screen sessions are scoped to the exact signed browser session and paired tablet.
const controlEligible=d=>screenEligible(d)&&d.telemetry?.screen?.controlEnabled===true&&d.telemetry.screen.state==='idle'&&d.remainingSeconds===0&&d.telemetry?.alarms?.theftActive===false;
app.post('/api/admin/devices/:id/screen/start',origin,loginLimit,wrap(async(req,res)=>{
 const {password,mode,control=false,kind='window'}=req.body||{};if(typeof password!=='string'||password.length>1024||!same(password,ADMIN_PASSWORD))return err(res,401,'INVALID_LOGIN');
 if(!uuid(req.params.id)||!['window','display'].includes(kind)||!(kind==='display'?['light','display','display240','display240slow']:['light','low','balanced']).includes(mode))return err(res,400,'INVALID_SCREEN_REQUEST');
 const d=await devices.findOne({_id:req.params.id});if(!sessionEligible(d,{kind}))return err(res,409,'SCREEN_NOT_AVAILABLE');
 if(typeof control!=='boolean'||(control&&(kind==='display'||!controlEligible(d))))return err(res,409,'CONTROL_NOT_AVAILABLE');
 const s=screenViews.start(d._id,sha(cookie(req)),mode,control,kind);if(!s)return err(res,409,'SCREEN_BUSY');res.status(201).json(screenViews.public(s));
}));
app.post('/api/admin/screen/:id/status',origin,wrap(async(req,res)=>{
 const s=screenViews.viewer(req.params.id,sha(cookie(req)));if(!s)return err(res,404,'SCREEN_ENDED');
 const d=await devices.findOne({_id:s.device},{projection:{disabled:1,pairedAt:1,licensed:1,telemetryAt:1,telemetry:1,remainingSeconds:1}});
 if(!sessionEligible(d,s)||(s.control&&!controlEligible(d))){screenViews.stop(s.id);return err(res,409,'SCREEN_NOT_AVAILABLE');}
 const renewed=screenViews.viewer(s.id,sha(cookie(req)),true);if(!renewed)return err(res,404,'SCREEN_ENDED');res.json(screenViews.public(renewed));
}));
app.post('/api/admin/screen/:id/pause',origin,wrap(async(req,res)=>{
 const owner=sha(cookie(req)),s=screenViews.viewer(req.params.id,owner);if(!s?.pauseSupported||s.kind!=='display')return err(res,404,'PAUSE_NOT_AVAILABLE');
 const d=await devices.findOne({_id:s.device});if(!sessionEligible(d,s)){screenViews.stop(s.id);return err(res,409,'SCREEN_NOT_AVAILABLE');}
 const updated=screenViews.pause(s.id,owner,req.body?.paused);if(!updated)return err(res,409,'PAUSE_REJECTED');res.json(screenViews.public(updated));
}));
app.post('/api/admin/screen/:id/control',origin,wrap(async(req,res)=>{
 const s=screenViews.viewer(req.params.id,sha(cookie(req)));if(!s?.control)return err(res,404,'CONTROL_NOT_AVAILABLE');
 const d=await devices.findOne({_id:s.device});if(!controlEligible(d)){screenViews.stop(s.id);return err(res,409,'CONTROL_NOT_AVAILABLE');}
 const id=screenViews.queue(s.id,sha(cookie(req)),req.body?.action,req.body?.value??null);if(!id)return err(res,409,'CONTROL_BUSY_OR_INVALID');res.status(201).json({id,status:'queued'});
}));
app.get('/api/admin/screen/:id/frame' , (req,res)=>{
 const s=screenViews.viewer(req.params.id,sha(cookie(req)));if(!s?.approved||!s.frame||String(s.frame.seq)!==req.query.seq)return err(res,404,'NO_CURRENT_FRAME');
 res.set({'Content-Type':'image/jpeg','Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff'});res.set('Content-Length',String(s.frame.bytes.length));res.end(s.frame.bytes);
});
app.post('/api/admin/screen/:id/stop',origin,(req,res)=>{
 const s=screenViews.viewer(req.params.id,sha(cookie(req)));if(s)screenViews.stop(s.id);res.json({ok:true});
});
app.use('/api/device',deviceLimit);
app.post('/api/device/pair',wrap(async(req,res)=>{
  const {code,token}=req.body||{};if(!validPairCode(code)||!validToken(token))return err(res,400,'INVALID_PAIRING');
  const pairHash=sha(code),tokenHash=sha(token),now=new Date();
  // A repeated identical pairing can recover a lost response, even after the code expires.
  let d=await devices.findOne({pairHash,tokenHash,disabled:false});
  if(!d){try{d=await devices.findOneAndUpdate({pairHash,pairExpiresAt:{$gt:now},pairedAt:{$exists:false},disabled:false},{$set:{tokenHash,pairedAt:now}},{returnDocument:'after',writeConcern:{w:'majority'}});}catch(e){if(e.code!==11000)throw e;d=await devices.findOne({pairHash,tokenHash,disabled:false});}}
  if(!d)d=await devices.findOne({pairHash,tokenHash,disabled:false});
  if(!d)return err(res,403,'PAIRING_INVALID_OR_USED');res.json({id:d._id,label:d.label});
}));
const deviceAuth=wrap(async(req,res,next)=>{const t=req.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];if(!t)return err(res,401,'DEVICE_AUTH_REQUIRED');const d=await devices.findOne({tokenHash:sha(t),disabled:false,pairedAt:{$exists:true}});if(!d)return err(res,403,'DEVICE_AUTH_DENIED');req.device=d;next();});
app.post('/api/device/poll',deviceAuth,wrap(async(req,res)=>{
  const {licensed,remainingSeconds}=req.body||{};if(typeof licensed!=='boolean'||!Number.isInteger(remainingSeconds)||remainingSeconds<0||remainingSeconds>604800)return err(res,400,'INVALID_STATUS');
  const now=new Date(), t=telemetry(req.body?.telemetry);
  if(t?.supervision&&(!licensed||remainingSeconds===0||t.lockTaskState!==1||t.alarms?.theftActive!==false||t.scheduleClosed!==false||t.administration?.locallyBusy!==false)){
    t.supervision={enabled:t.supervision.enabled,usageAccess:t.supervision.usageAccess,kind:t.supervision.enabled?'inactive':'disabled',title:null,category:null,seconds:null,alerts:false,recent:[]};
  }
  await devices.updateOne({_id:req.device._id},{$set:{lastSeenAt:now,licensed,remainingSeconds,...(t?{telemetry:t,telemetryAt:now}:{})}});
  if(t){
    const incident=alarmEmail(req.device,t,now,emailConfig);
    if(incident)try{await alerts.updateOne({_id:incident._id},{$setOnInsert:incident},{upsert:true,writeConcern:{w:'majority'}});}catch(e){if(e.code!==11000)console.error('Alarm event persistence failed:',e.name);}
  }
  for(const change of transitions(req.device,t,now))try{const event=notification(req.device,change.kind,change.epoch,now,emailConfig,change.detail);await alerts.updateOne({_id:event._id},{$setOnInsert:event},{upsert:true,writeConcern:{w:'majority'}});}catch(e){if(e.code!==11000)console.error('Alert event persistence:',e.name);}
  // Legacy clients do not send an incident ID and never receive an alarm command.
  let screenOffer=screenViews.forDevice(req.device._id);
  if(screenOffer&&!sessionEligible({...req.device,licensed,remainingSeconds,telemetry:t,telemetryAt:now},screenOffer)){screenViews.stop(screenOffer.id);screenOffer=null;}
  if(screenOffer?.control&&!controlEligible({...req.device,licensed,remainingSeconds,telemetry:t,telemetryAt:now})){screenViews.stop(screenOffer.id);screenOffer=null;}
  const a=t?.alarms; let control=null;
  if(a?.remoteSilenceAllowed&&a.theftActive&&a.incidentId){
    control=await alarmCommands.findOneAndUpdate({deviceId:req.device._id,incidentId:a.incidentId,state:'pending',expiresAt:{$gt:now}},[{$set:{deliveredAt:{$ifNull:['$deliveredAt',now]}}}],{sort:{createdAt:1,_id:1},returnDocument:'after',writeConcern:{w:'majority'}});
  }
  // An expired command is never delivered for first-time application. Previously delivered commands are reoffered only for reconciliation.
  const cmd=await commands.findOneAndUpdate({deviceId:req.device._id,state:'pending',$or:[{expiresAt:{$gt:now}},{deliveredAt:{$exists:true}}]},[{$set:{deliveredAt:{$ifNull:['$deliveredAt',now]}}}],{sort:{createdAt:1,_id:1},returnDocument:'after',writeConcern:{w:'majority'}});
  let adminCommand=null;
  try{if(eligible({...req.device,licensed,telemetry:t,telemetryAt:now})){
    adminCommand=await adminCommands.findOneAndUpdate({deviceId:req.device._id,state:'pending',expiresAt:{$gt:now}},[{$set:{deliveredAt:{$ifNull:['$deliveredAt',now]}}}],{returnDocument:'after',writeConcern:{w:'majority'}});
  }
  }catch(e){console.error("Administration poll deferred:",e.name);}
  res.json({telemetryAccepted:!!t,adminCommand:deviceOffer(adminCommand),remoteManagementTelemetryVersion:1,screenViewerVersion:1,screenOffer:screenOffer?screenViews.offer(screenOffer):null,alarmCommand:control?{id:control._id,type:control.type,incidentId:control.incidentId,expiresAtMs:control.expiresAt.getTime()}:null,serverTimeMs:Date.now(),command:cmd?{id:cmd._id,seconds:cmd.seconds,expiresAtMs:cmd.expiresAt.getTime()}:null});
}));
app.post('/api/device/screen/:id/approve',deviceAuth,(req,res)=>{
 const s=screenViews.device(req.params.id,req.device._id);
 if(!s||!sessionEligible(req.device,s)||(s.control&&!controlEligible(req.device))||!screenViews.approve(req.params.id,req.device._id,req.body?.pauseSupported===true))return err(res,409,'SCREEN_NOT_AVAILABLE');res.json({ok:true,pauseSupported:s.pauseSupported});
});
app.post('/api/device/screen/:id/display-status',deviceAuth,(req,res)=>{
 const s=screenViews.device(req.params.id,req.device._id);
 if(!s?.approved||!s.pauseSupported||s.kind!=='display'||!sessionEligible(req.device,s))return err(res,409,'SCREEN_NOT_AVAILABLE');res.json({paused:s.paused});
});
app.post('/api/device/screen/:id/frame',deviceAuth,express.raw({type:'image/jpeg',limit:MAX_FRAME_BYTES,inflate:false}),(req,res)=>{
 const s=screenViews.device(req.params.id,req.device._id);
 if(!s||!sessionEligible(req.device,s)||(s.control&&!controlEligible(req.device))||!screenViews.frame(req.params.id,req.device._id,req.body))return err(res,409,'SCREEN_FRAME_REJECTED');res.json({ok:true,command:screenViews.take(req.params.id,req.device._id)});
});
app.post('/api/device/screen/:id/control-ack',deviceAuth,(req,res)=>{
 if(!screenViews.ack(req.params.id,req.device._id,req.body?.id,req.body?.result))return err(res,409,'CONTROL_ACK_REJECTED');res.json({ok:true});
});
app.post('/api/device/screen/:id/stop' ,deviceAuth,(req,res)=>{
 const s=screenViews.device(req.params.id,req.device._id);if(s)screenViews.stop(s.id);res.json({ok:true});
});
app.post('/api/device/ack',deviceAuth,wrap(async(req,res)=>{
  const {id,result}=req.body||{};if(!uuid(id)||!['applied','expired','unlicensed','balance_limit'].includes(result))return err(res,400,'INVALID_ACK');
  const filter={_id:id,deviceId:req.device._id,deliveredAt:{$exists:true}};
  const update=await commands.updateOne({...filter,state:'pending'},{$set:{state:result==='applied'?'applied':'rejected',reason:result,ackedAt:new Date()}},{writeConcern:{w:'majority'}});
  if(!update.matchedCount){const previous=await commands.findOne(filter);if(!previous||previous.reason!==result)return err(res,409,'ACK_CONFLICT');}
  res.json({ok:true});
}));
app.post('/api/device/alarm-ack',deviceAuth,wrap(async(req,res)=>{
 const {id,result}=req.body||{};if(!uuid(id)||!ALARM_RESULTS.includes(result))return err(res,400,'INVALID_ACK');
 const filter={_id:id,deviceId:req.device._id,deliveredAt:{$exists:true}};
 const update=await alarmCommands.updateOne({...filter,state:'pending'},{$set:{state:result==='applied'?'applied':'rejected',reason:result,ackedAt:new Date()}},{writeConcern:{w:'majority'}});
 if(!update.matchedCount){const old=await alarmCommands.findOne(filter);if(!old||old.reason!==result)return err(res,409,'ACK_CONFLICT');}
 res.json({ok:true});
}));
app.post('/api/device/admin-ack',deviceAuth,wrap(async(req,res)=>{
 const {id,result}=req.body||{};if(!uuid(id)||!ADMIN_RESULTS.includes(result))return err(res,400,'INVALID_ACK');
 const filter={_id:id,deviceId:req.device._id,deliveredAt:{$exists:true}};
 const r=await adminCommands.updateOne({...filter,state:'pending'},{$set:{state:result==='applied'?'applied':'rejected',reason:result,ackedAt:new Date()},$unset:{value:''}},{writeConcern:{w:'majority'}});
 if(!r.matchedCount){const old=await adminCommands.findOne(filter);if(!old||old.reason!==result)return err(res,409,'ACK_CONFLICT');}
 if(result==='applied'){const old=await adminCommands.findOne(filter);if(old?.type==='credential'){const event=notification(req.device,'credential_changed',id,new Date(),emailConfig,'Tablet administrator credential changed.');await alerts.updateOne({_id:event._id},{$setOnInsert:event},{upsert:true});}}
 res.json({ok:true});
}));
app.use('/api',(req,res)=>err(res,404,'NOT_FOUND'));
app.use(express.static(fileURLToPath(new URL('./public/',import.meta.url)),{index:'index.html'}));
app.use((e,req,res,next)=>{console.error('Request failed:',e.name,e.code||'');if(res.headersSent)return next(e);err(res,e.status===400?400:e.status===413?413:503,'REQUEST_FAILED');});
const port=Number(process.env.PORT||3000);const server=app.listen(port,'0.0.0.0',()=>console.log('Remote portal listening'));
// Email outbox: bounded retries within provider's 24-hour idempotency window.
let mailing=false;
async function drainAlerts(){
 if(!emailConfig||mailing)return; mailing=true;
 try{
  const now=new Date();
  await alerts.updateMany({emailState:'pending',createdAt:{$lte:new Date(now.getTime()-20*3600000)}},{$set:{emailState:'expired'}});
  const row=await alerts.findOneAndUpdate({emailState:'pending',nextAttempt:{$lte:now},createdAt:{$gt:new Date(now.getTime()-20*3600000)}},{$set:{nextAttempt:new Date(now.getTime()+120000)},$inc:{attempts:1}},{sort:{createdAt:1},returnDocument:'after',writeConcern:{w:'majority'}});
  if(!row)return;
  let ok=false, permanent=false;
  try{const r=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:`Bearer ${process.env.RESEND_API_KEY}`,'Content-Type':'application/json','Idempotency-Key':`${row.kind?'piso-alert':'theft'}/${row._id}`},body:JSON.stringify(row.message),signal:AbortSignal.timeout(10000),redirect:'error'});ok=r.ok;permanent=r.status>=400&&r.status<500&&![408,409,429].includes(r.status);await r.body?.cancel();}catch{}
  await alerts.updateOne({_id:row._id,attempts:row.attempts,emailState:'pending'},{$set:{emailState:ok?'provider_accepted':permanent||row.attempts>=8?'failed':'pending',nextAttempt:new Date(Date.now()+Math.min(3600000,30000*2**row.attempts)),...(ok?{acceptedAt:new Date()}:{})}},{writeConcern:{w:'majority'}});
 }catch(e){console.error('Alert worker:',e.name);}finally{mailing=false;}
}
// Offline alert: one event per last-seen timestamp, only after five minutes.
let checking=false;
async function checkOffline(){if(checking)return;checking=true;try{
 const now=new Date(); await adminCommands.updateMany({state:'pending',expiresAt:{$lte:now}},{$set:{state:'expired_unconfirmed'},$unset:{value:''}});
 const rows=await devices.find({disabled:false,pairedAt:{$exists:true},lastSeenAt:{$lte:new Date(now.getTime()-300000),$gt:new Date(now.getTime()-86400000)}}).limit(200).toArray();
 for(const d of rows){if(!alertPrefs(d.alertPreferences).offline)continue;const e=notification(d,'offline',d.lastSeenAt.getTime(),now,emailConfig,'No tablet heartbeat for at least five minutes.');await alerts.updateOne({_id:e._id},{$setOnInsert:e},{upsert:true});}
 }catch(e){console.error('Monitoring worker:',e.name);}finally{checking=false;}}
const offlineTimer=setInterval(checkOffline,60000);offlineTimer.unref();
const mailTimer=setInterval(drainAlerts,5000);mailTimer.unref();
process.on('SIGTERM',()=>{clearInterval(mailTimer);clearInterval(offlineTimer);clearInterval(screenCleanup);screenViews.sessions.clear();server.close(()=>client.close().finally(()=>process.exit(0)));});
