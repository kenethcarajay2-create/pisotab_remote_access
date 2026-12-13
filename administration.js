import {uuid} from './policy.js';
const integer=(n,min,max)=>Number.isInteger(n)&&n>=min&&n<=max;
const text=(s,n)=>typeof s==='string'&&s.length>0&&s.length<=n;
const bool=v=>typeof v==='boolean';
const b64=(s,min,max)=>text(s,max)&&s.length>=min&&s.length%4===0&&/^[A-Za-z0-9+/]+={0,2}$/.test(s);
export const ADMIN_RESULTS=['applied','expired','disabled','busy','invalid','credential_rejected','storage_error'];
export function valueFor(type,v){
 if(!v||typeof v!=='object'||Array.isArray(v))return null;
 if(type==='business'&&bool(v.closed))return {closed:v.closed};
 if(type==='cinema'&&bool(v.enabled))return {enabled:v.enabled};
 if(type==='pricing'&&[1,5,10,20].every(k=>integer(v.rates?.[k],1,1440)))return {rates:Object.fromEntries([1,5,10,20].map(k=>[k,v.rates[k]]))};
 if(type==='schedule'&&Array.isArray(v.periods)&&v.periods.length<=12&&v.periods.every(p=>p&&bool(p.enabled)&&integer(p.start,0,1439)&&integer(p.end,0,1439)&&p.start!==p.end&&integer(p.days,1,127)&&text(p.reason,160)&&p.reason.trim()))return {periods:v.periods.map(({enabled,start,end,days,reason})=>({enabled,start,end,days,reason}))};
 if(type==='credential'&&b64(v.wrapped,344,344)&&b64(v.iv,16,16)&&b64(v.ciphertext,24,2400))return {wrapped:v.wrapped,iv:v.iv,ciphertext:v.ciphertext};
 return null;
}
export function adminStatus(v){
 if(!v||typeof v!=='object')return null;
 return {enabled:v.enabled===true,key:v.enabled===true&&b64(v.key,300,600)?v.key:null,businessClosed:bool(v.businessClosed)?v.businessClosed:null,cinemaEnabled:bool(v.cinemaEnabled)?v.cinemaEnabled:null,rates:valueFor('pricing',v)?.rates??null,periods:valueFor('schedule',v)?.periods??null,pulsePricing:bool(v.pulsePricing)?v.pulsePricing:null,credentialType:['PIN','PASSWORD','PATTERN'].includes(v.credentialType)?v.credentialType:null,locallyBusy:v.locallyBusy!==false};
}
export function eligible(d,now=Date.now()){
 const age=now-(d?.telemetryAt instanceof Date?d.telemetryAt.getTime():0);
 return d?.disabled===false&&!!d.pairedAt&&d.licensed===true&&age>=0&&age<35000&&d.telemetry?.administration?.enabled===true&&d.telemetry.administration.locallyBusy===false&&d.telemetry?.alarms?.theftActive===false;
}
export function deviceOffer(c){return c?{id:c._id,type:c.type,value:c.value,expiresAtMs:c.expiresAt.getTime()}:null;}
export function notification(d,kind,epoch,now,config,detail){
 const id=`${d._id}:${kind}:${epoch}`; const label=String(d.label).replace(/[\r\n]/g,' ');
 return {_id:id,deviceId:d._id,label,causes:detail,kind,createdAt:now,emailState:config?'pending':'not_configured',nextAttempt:now,attempts:0,...(config?{message:{from:config.from,to:[config.to],subject:`Piso Tabs — ${kind}: ${label}`,text:`${label}: ${detail}\nReported: ${now.toISOString()}\n${config.origin}`}}:{})};
}

export function alertPrefs(v={}){
 return {offline:v.offline!==false,online:v.online!==false,lowBattery:v.lowBattery!==false,charger:v.charger!==false,restart:v.restart!==false,cashThresholdCentavos:integer(v.cashThresholdCentavos,0,100000000)?v.cashThresholdCentavos:0};
}
export function transitions(d,t,now){
 const pref=alertPrefs(d.alertPreferences),old=d.telemetry,epoch=d.telemetryAt instanceof Date?d.telemetryAt.getTime():now.getTime(),out=[];
 const add=(kind,detail)=>out.push({kind,detail,epoch});
 if(pref.online&&d.lastSeenAt instanceof Date&&now-d.lastSeenAt>=300000)add('online','Tablet heartbeat restored after at least five minutes.');
 if(!t)return out;
 if(pref.lowBattery&&t.batteryPercent!==null&&t.batteryPercent<15&&(old?.batteryPercent==null||old.batteryPercent>=15))add('low_battery',`Battery below 15%: ${t.batteryPercent}%.`);
 if(pref.charger&&t.alarms?.chargerActive===true&&old?.alarms?.chargerActive!==true)add('charger_alarm','Tablet charger alarm is active.');
 if(pref.restart&&Number.isSafeInteger(t.uptimeMs)&&Number.isSafeInteger(old?.uptimeMs)&&t.uptimeMs+10000<old.uptimeMs)add('restart','Tablet uptime decreased; possible restart.');
 // One generic incident per ten-minute bucket; never persist the unapproved app identity.
 if(t.supervision?.enabled===true&&t.supervision?.usageAccess===true&&t.supervision?.alerts===true&&t.supervision?.kind==='unapproved'&&old?.supervision?.kind!=='unapproved')out.push({kind:'possible_unapproved_app',detail:'Possible unapproved application observed during paid kiosk use. Review approved-app restrictions.',epoch:Math.floor(now.getTime()/600000)*600000});
 const limit=pref.cashThresholdCentavos;if(limit&&t.cash?.complete&&t.cash.boxCentavos>=limit&&(!old?.cash?.complete||old.cash.boxCentavos<limit))add('cash_threshold',`Reported cash box reached ₱${(limit/100).toFixed(2)}.`);
 return out;
}
