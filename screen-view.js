import {randomUUID} from 'node:crypto';
export const MAX_FRAME_BYTES=96*1024;
export const SCREEN_STATES=['idle','launcher','cinema','maintenance','restricted','background','unknown'];
export const safeScreen = state => state==='idle'||state==='launcher';
export const screenStatus = raw => ({enabled:raw?.enabled===true,state:SCREEN_STATES.includes(raw?.state)?raw.state:'unknown',controlEnabled:raw?.controlEnabled===true,unattended:raw?.unattended===true,...(raw?.displayEnabled===true?{displayEnabled:true,displayState:SCREEN_STATES.includes(raw?.displayState)?raw.displayState:'unknown'}:{})});
export function screenEligible(d,now=Date.now()) {
 const age=d?.telemetryAt instanceof Date?now-d.telemetryAt.getTime():Infinity;
 const screen=d?.telemetry?.screen;
 return d?.disabled===false&&!!d.pairedAt&&d.licensed===true&&age>=0&&age<35000&&screen?.enabled===true&&safeScreen(screen.state)&&
 (screen.unattended!==true||(screen.state==='idle'&&d.remainingSeconds===0&&d.telemetry?.alarms?.theftActive===false));
}
// Display sharing is separate, view-only, and always requires a fresh local OS consent.
export function displayEligible(d,now=Date.now()) {
 const age=d?.telemetryAt instanceof Date?now-d.telemetryAt.getTime():Infinity;
 const s=d?.telemetry?.screen;
 return d?.disabled===false&&!!d.pairedAt&&d.licensed===true&&age>=0&&age<35000&&s?.displayEnabled===true&&d.remainingSeconds>0&&d.telemetry?.alarms?.theftActive===false&&d.telemetry?.scheduleClosed===false&&d.telemetry?.lockTaskState===1&&['launcher','cinema','background'].includes(s.displayState);
}
export function sessionEligible(d,s,now=Date.now()){return s?.kind==='display'?displayEligible(d,now):screenEligible(d,now);}
export function validControl(action,value){return (['home','diagnostics','display'].includes(action)&&value===null)||(action==='brightness'&&Number.isInteger(value)&&value>=20&&value<=100);}
const MODES={light:5000,low:2000,balanced:1000,display:3000,display240:3000,display240slow:5000};
// Bound decoded dimensions too, not just transfer size. Only baseline/progressive JPEG.
export function validFrame(b,shortEdge=360){
 if(!Buffer.isBuffer(b)||b.length<12||b.length>MAX_FRAME_BYTES||b[0]!==255||b[1]!==216||b.at(-2)!==255||b.at(-1)!==217)return false;
 let i=2,dimensions=false;
 while(i<b.length-2){
  if(b[i++]!==255)return false;while(b[i]===255)i++;
  const marker=b[i++];if(marker===218)return dimensions; // start of compressed scan
  if(marker===0||marker===216||marker===217||i+2>b.length)return false;
  const length=b.readUInt16BE(i);if(length<2||i+length>b.length)return false;
  if(marker===192||marker===194){if(dimensions||length<8||b[i+2]!==8)return false;const h=b.readUInt16BE(i+3),w=b.readUInt16BE(i+5);if(!h||!w||Math.max(h,w)>(shortEdge===240?426:640)||Math.min(h,w)>shortEdge)return false;dimensions=true;}
  else if(marker>=192&&marker<=207&&![196,204].includes(marker))return false;
  i+=length;
 }
 return false;
}

// Ephemeral by design. Nothing in this object is persisted, logged, or shared between processes.
export class ScreenViews {
 constructor(clock=Date.now){this.clock=clock;this.sessions=new Map();}
 clean(){const now=this.clock();for(const [id,s] of this.sessions){if(now>=s.expires||now>=s.lease||(!s.approved&&now>=s.offerExpires))this.sessions.delete(id);else if(s.frame&&now-s.frame.at>=6500)s.frame=null;}}
 start(device,owner,mode,control=false,kind='window'){this.clean();if(typeof mode!=='string'||!['window','display'].includes(kind)||(kind==='display'&&(control||!['light','display','display240','display240slow'].includes(mode)))||(kind==='window'&&mode.startsWith('display'))||!Object.hasOwn(MODES,mode)||this.sessions.size>=4||[...this.sessions.values()].some(s=>s.device===device||s.owner===owner))return null;const now=this.clock();const s={id:randomUUID(),device,owner,interval:MODES[mode],expires:now+300000,lease:now+12000,offerExpires:now+(kind==='display'?90000:45000),kind,shortEdge:mode.startsWith('display240')?240:360,approved:false,pauseSupported:false,paused:false,frame:null,seq:0,lastFrame:0,control:control===true,command:null};this.sessions.set(s.id,s);return s;}
 get(id){this.clean();return this.sessions.get(id);}
 forDevice(device){this.clean();return [...this.sessions.values()].find(s=>s.device===device);}
 viewer(id,owner,renew=false){const s=this.get(id);if(!s||s.owner!==owner)return null;if(renew)s.lease=Math.min(s.expires,this.clock()+12000);return s;}
 device(id,device){const s=this.get(id);return s?.device===device?s:null;}
 approve(id,device,pauseSupported=false){const s=this.device(id,device);if(!s||s.approved)return false;s.approved=true;s.pauseSupported=s.kind==='display'&&pauseSupported===true;return true;}
 pause(id,owner,paused){const s=this.viewer(id,owner);if(!s?.approved||!s.pauseSupported||s.kind!=='display'||typeof paused!=='boolean')return null;s.paused=paused;s.frame=null;return s;}
 frame(id,device,bytes){const s=this.device(id,device),now=this.clock();if(!s?.approved||!validFrame(bytes,s.shortEdge))return false;if(s.paused)return true; // discard in-flight image, never retain while paused
 if(s.seq&&now-s.lastFrame<s.interval-200)return false;s.lastFrame=now;s.frame={bytes,at:now,seq:++s.seq};return true;}
 queue(id,owner,action,value){const s=this.viewer(id,owner),now=this.clock();if(!s?.approved||!s.control||!s.frame||now-s.frame.at>6000||!validControl(action,value)||s.command&&(!['applied','rejected','expired'].includes(s.command.state)&&now<s.command.expires))return null; s.command={id:randomUUID(),action,value,expires:now+8000,state:'queued'};return s.command.id;}
 take(id,device){const s=this.device(id,device),c=s?.command,now=this.clock();if(!s?.control||!s.approved||!c||c.state!=='queued'||now>=c.expires)return null;c.state='delivered';return {id:c.id,action:c.action,value:c.value,remainingMs:c.expires-now};}
 ack(id,device,commandId,result){const s=this.device(id,device),c=s?.command;if(!s?.control||!c||c.id!==commandId||c.state!=='delivered'||!['applied','rejected'].includes(result))return false;c.state=result;return true;}
 stop(id){this.sessions.delete(id);}
 stopOwner(owner){for(const s of this.sessions.values())if(s.owner===owner)this.stop(s.id);}
 stopDevice(device){for(const s of this.sessions.values())if(s.device===device)this.stop(s.id);}
 public(s){const now=this.clock();return {id:s.id,approved:s.approved,pauseSupported:s.pauseSupported,paused:s.paused,intervalMs:s.interval,remainingMs:Math.max(0,s.expires-now),frameVersion:s.frame?.seq??null,frameAgeMs:s.frame?now-s.frame.at:null,kind:s.kind,control:s.control,command:s.command?{id:s.command.id,state:now>=s.command.expires&&["queued","delivered"].includes(s.command.state)?"expired":s.command.state}:null};}
 offer(s){return {id:s.id,intervalMs:s.interval,expiresAtMs:s.expires,offerExpiresAtMs:s.offerExpires,approved:s.approved,control:s.control,kind:s.kind,shortEdge:s.shortEdge};}
}
