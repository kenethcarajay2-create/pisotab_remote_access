import {adminStatus} from './administration.js';
import {screenStatus} from './screen-view.js';
import {uuid} from './policy.js';
const bool=v=>typeof v==='boolean'?v:null;
const num=(v,max)=>Number.isSafeInteger(v)&&v>=0&&v<=max?v:null;
const str=(v,max)=>typeof v==='string'&&v.length<=max?v:null;
export const ALARM_TTL_MS=60_000;
export const ALARM_RESULTS=['applied','expired','disabled','incident_changed','already_silenced','storage_error'];
// Explicit allowlist, never persist arbitrary client data or credentials.
export function activityStatus(raw){
 if(!raw||typeof raw.enabled!=='boolean')return null;
 if(!raw.enabled)return {enabled:false,kind:'disabled',title:null};
 const kind=['inactive','launcher','cinema_browse','cinema_selected','last_launch','unavailable'].includes(raw.kind)?raw.kind:'unavailable';
 const title=['cinema_selected','last_launch'].includes(kind)&&typeof raw.title==='string'&&raw.title.length<=160?raw.title.replace(/[\x00-\x1f\x7f]/g,'').trim()||null:null;
 return {enabled:true,kind,title};
}
export function supervisionStatus(raw){
 if(!raw||typeof raw.enabled!=='boolean')return null;
 const blank=(kind,access=false)=>({enabled:raw.enabled,usageAccess:access,kind,title:null,category:null,seconds:null,alerts:false,recent:[]});
 if(!raw.enabled)return blank('disabled');
 if(raw.usageAccess!==true)return blank('permission_required');
 const kind=['approved','unapproved','unknown','inactive','kiosk'].includes(raw.kind)?raw.kind:'unknown';
 if(kind==='inactive')return blank(kind,true);
 const name=v=>typeof v==='string'&&v.length<=160?v.replace(/[\x00-\x1f\x7f]/g,'').trim()||null:null;
 const category=v=>['Games','Educational','Social','Entertainment','Tools','Applications'].includes(v)?v:'Applications';
 const title=kind==='approved'?name(raw.title):null;
 const recent=Array.isArray(raw.recent)?raw.recent.slice(0,5).map(v=>({title:name(v?.title),category:category(v?.category)})).filter(v=>v.title):[];
 return {enabled:true,usageAccess:true,kind:kind==='approved'&&!title?'unknown':kind,title,category:title?category(raw.category):null,seconds:title?num(raw.seconds,604800):null,alerts:raw.alerts===true,recent};
}
export function telemetry(raw){
 if(!raw||raw.schema!==1)return null;
 const a=raw.alarms||{},c=raw.controller||{},cash=raw.cash||{};
 const result={schema:1,sectionErrors:Array.isArray(raw.sectionErrors)?raw.sectionErrors.filter(x=>["schedule","controller","alarms","cash","screen","administration","activity","supervision"].includes(x)).slice(0,8):[],activity:activityStatus(raw.activity),supervision:supervisionStatus(raw.supervision),administration:adminStatus(raw.administration),screen:screenStatus(raw.screen),uptimeMs:num(raw.uptimeMs,Number.MAX_SAFE_INTEGER),appVersion:str(raw.appVersion,80),batteryPercent:num(raw.batteryPercent,100),externalPower:bool(raw.externalPower),availableStorageBytes:num(raw.availableStorageBytes,Number.MAX_SAFE_INTEGER),lockTaskState:num(raw.lockTaskState,2),scheduleClosed:bool(raw.scheduleClosed),controller:{transport:['bluetooth','wifi','none'].includes(c.transport)?c.transport:null,settingsConfirmed:bool(c.settingsConfirmed)},alarms:{theftActive:bool(a.theftActive),bluetoothLatched:bool(a.bluetoothLatched),wifiLatched:bool(a.wifiLatched),geofenceLatched:bool(a.geofenceLatched),chargerActive:bool(a.chargerActive),chargerEnabled:bool(a.chargerEnabled),chargerState:str(a.chargerState,40),incidentId:a.theftActive===true&&uuid(a.incidentId)?a.incidentId:null,remoteSilenceAllowed:a.remoteSilenceAllowed===true,silencedRemainingMs:num(a.silencedRemainingMs,300000)},cash:{complete:cash.complete===true,sampleAgeMs:num(cash.sampleAgeMs,3600000)}};
 for(const key of ['boxCentavos','todayCentavos','weekCentavos','monthCentavos','allTimeCentavos','collectedCentavos'])result.cash[key]=num(cash[key],Number.MAX_SAFE_INTEGER);
 if(Object.entries(result.cash).some(([k,v])=>k.endsWith('Centavos')&&v===null))result.cash.complete=false;
 return result;
}
export function canSilence(d,incident,now=Date.now()){
 const a=d?.telemetry?.alarms;
 return d?.disabled===false&&!!d.pairedAt&&d.telemetryAt instanceof Date&&now-d.telemetryAt.getTime()>=0&&now-d.telemetryAt.getTime()<35000&&a?.remoteSilenceAllowed===true&&a.theftActive===true&&uuid(incident)&&a.incidentId===incident&&a.silencedRemainingMs===0;
}
export function alarmEmail(d,t,now,config){
 const a=t?.alarms;if(!a?.theftActive||!uuid(a.incidentId))return null;
 const causes=[a.bluetoothLatched?'Bluetooth controller lost':null,a.wifiLatched?'Wi-Fi controller lost':null,a.geofenceLatched?'Geofence violation':null].filter(Boolean).join(', ')||'Theft alarm';
 const label=String(d.label).replace(/[\r\n]/g,' ');
 return {_id:`${d._id}:${a.incidentId}`,deviceId:d._id,label,incidentId:a.incidentId,causes,createdAt:now,emailState:config?'pending':'not_configured',nextAttempt:now,attempts:0,...(config?{message:{from:config.from,to:[config.to],subject:`Piso Tabs theft alert — ${label}`,text:`Theft alarm reported by ${label}.\nReason: ${causes}\nReported: ${now.toISOString()}\nBattery: ${t.batteryPercent??'unknown'}%\nOpen the remote portal: ${config.origin}\nThe security lock remains active until locally resolved.`}}:{})};
}
