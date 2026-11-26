import express from 'express';
import helmet from 'helmet';
import {rateLimit} from 'express-rate-limit';
import {MongoClient} from 'mongodb';
import {randomUUID,randomBytes} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {sha,same,uuid,validSeconds,validToken,validPairCode,COMMAND_TTL_MS,PAIR_TTL_MS,signSession,verifySession,commandState} from './policy.js';
const {MONGODB_URI,MONGODB_DB='piso_tabs_remote_access',APP_ORIGIN,ADMIN_PASSWORD,SESSION_SECRET}=process.env;
if(!MONGODB_URI || !APP_ORIGIN || new URL(APP_ORIGIN).origin !== APP_ORIGIN || !APP_ORIGIN.startsWith('https://') || !ADMIN_PASSWORD || ADMIN_PASSWORD.length<20 || !SESSION_SECRET || SESSION_SECRET.length<32) throw Error('Configure MongoDB, exact HTTPS APP_ORIGIN, ADMIN_PASSWORD (20+ chars), SESSION_SECRET (32+ chars)');
const client = new MongoClient(MONGODB_URI,{serverSelectionTimeoutMS:10000,retryWrites:true});
await client.connect();
const db=client.db(MONGODB_DB), devices=db.collection('remote_devices'), commands=db.collection('remote_commands');
await devices.createIndex({pairHash:1},{unique:true});
await devices.createIndex({tokenHash:1},{unique:true,sparse:true});
await commands.createIndex({deviceId:1,state:1,createdAt:1});
const app=express();
app.disable('x-powered-by'); app.set('trust proxy',1);
app.use(helmet()); app.use(express.json({limit:'8kb'}));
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
app.post('/api/logout',origin,(req,res)=>{res.clearCookie(cookieName,{httpOnly:true,secure:true,sameSite:'strict',path:'/'});res.json({ok:true});});
app.use('/api/admin',adminLimit,admin);
app.get('/api/admin/overview',wrap(async(req,res)=>{
  const ds=await devices.find({}, {projection:{label:1,createdAt:1,pairedAt:1,pairExpiresAt:1,lastSeenAt:1,disabled:1,licensed:1,remainingSeconds:1}}).sort({createdAt:-1}).limit(200).toArray();
  const cs=await commands.find({},{projection:{deviceId:1,seconds:1,createdAt:1,expiresAt:1,state:1,deliveredAt:1,ackedAt:1,reason:1}}).sort({createdAt:-1}).limit(100).toArray();
  res.json({devices:ds.map(d=>({...d,online:!!d.lastSeenAt && Date.now()-d.lastSeenAt.getTime()<35000})),commands:cs.map(c=>({...c,status:commandState(c)}))});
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
  const now=new Date();await devices.updateOne({_id:req.device._id},{$set:{lastSeenAt:now,licensed,remainingSeconds}});
  // An expired command is never delivered for first-time application. Previously delivered commands are reoffered only for reconciliation.
  const cmd=await commands.findOneAndUpdate({deviceId:req.device._id,state:'pending',$or:[{expiresAt:{$gt:now}},{deliveredAt:{$exists:true}}]},[{$set:{deliveredAt:{$ifNull:['$deliveredAt',now]}}}],{sort:{createdAt:1,_id:1},returnDocument:'after',writeConcern:{w:'majority'}});
  res.json({serverTimeMs:Date.now(),command:cmd?{id:cmd._id,seconds:cmd.seconds,expiresAtMs:cmd.expiresAt.getTime()}:null});
}));
app.post('/api/device/ack',deviceAuth,wrap(async(req,res)=>{
  const {id,result}=req.body||{};if(!uuid(id)||!['applied','expired','unlicensed','balance_limit'].includes(result))return err(res,400,'INVALID_ACK');
  const filter={_id:id,deviceId:req.device._id,deliveredAt:{$exists:true}};
  const update=await commands.updateOne({...filter,state:'pending'},{$set:{state:result==='applied'?'applied':'rejected',reason:result,ackedAt:new Date()}},{writeConcern:{w:'majority'}});
  if(!update.matchedCount){const previous=await commands.findOne(filter);if(!previous||previous.reason!==result)return err(res,409,'ACK_CONFLICT');}
  res.json({ok:true});
}));
app.use('/api',(req,res)=>err(res,404,'NOT_FOUND'));
app.use(express.static(fileURLToPath(new URL('./public/',import.meta.url)),{index:'index.html'}));
app.use((e,req,res,next)=>{console.error('Request failed:',e.name,e.code||'');if(res.headersSent)return next(e);err(res,e.status===400?400:e.status===413?413:503,'REQUEST_FAILED');});
const port=Number(process.env.PORT||3000);const server=app.listen(port,'0.0.0.0',()=>console.log('Remote portal listening'));
process.on('SIGTERM',()=>server.close(()=>client.close().finally(()=>process.exit(0))));
