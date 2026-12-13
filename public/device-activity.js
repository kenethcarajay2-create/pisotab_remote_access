export function screenBlock(d, now=Date.now()) {
 const age=now-new Date(d?.telemetryAt||0).getTime(), s=d?.telemetry?.screen;
 if(!d?.online || !Number.isFinite(age) || age < 0 || age >= 35000) return 'Tablet offline or status stale. Wait for a fresh report.';
 if(d.disabled!==false || !d.pairedAt || d.licensed!==true) return 'Tablet is disabled, not paired or unlicensed.';
 if(s?.enabled!==true) return 'Enable Allow remote screen requests in tablet Maintenance → Remote Access.';
 if(s.unattended===true && (s.state!== 'idle' || d.remainingSeconds!==0)) return 'Unattended viewing is available only at Insert Coin with zero remaining credit. Customer activity is not captured.';
 if(!['idle','launcher'].includes(s.state)) return 'Return to the eligible Piso Tabs home screen. Other apps and protected screens are not shared.';
 if(s.unattended===true && d.telemetry?.alarms?.theftActive!==false) return 'Theft alarm active or status unavailable.';
 return '';
}
export function activityText(d, now=Date.now()) {
 const age=now-new Date(d?.telemetryAt||0).getTime(), a=d?.telemetry?.activity;
 if(!d?.online||!Number.isFinite(age)||age<0||age>=35000) return ['Unavailable','Tablet offline or status stale.'];
 if(!a) return ['Not reported','Install Android 1.7.2 or newer.'];
 if(!a.enabled) return ['Disabled','Enable Report current kiosk activity on the tablet.'];
 switch(a.kind){
 case 'inactive': return ['No active playtime','No title being reported.'];
 case 'launcher': return ['Customer launcher','Browsing Piso Tabs.'];
 case 'cinema_browse': return ['Cinema library','No selected video.'];
 case 'cinema_selected': return [a.title||'Cinema title unavailable','Selected Cinema title; may be buffering or paused.'];
 case 'last_launch': return [a.title||'App name unavailable','Last app launched through Piso Tabs; foreground app not verified.'];
 default: return ['Unavailable','Current application cannot be verified.'];
 }
}

export function displayBlock(d,now=Date.now()) {
 const age=now-new Date(d?.telemetryAt||0).getTime(),s=d?.telemetry?.screen;
 if(!d?.online||!Number.isFinite(age)||age<0||age>=35000)return 'Tablet offline or status stale.';
 if(d.disabled!==false||!d.pairedAt||d.licensed!==true)return 'Tablet is not eligible.';
 if(s?.displayEnabled!==true)return 'Enable Allow full-display sharing on the tablet; notifications must be enabled.';
 if(!(d.remainingSeconds>0))return 'Full-display sharing is available during paid playtime only. Use the idle viewer otherwise.';
 if(d.telemetry?.alarms?.theftActive!==false||d.telemetry?.scheduleClosed!==false)return 'Security or schedule restriction active.';
 if(d.telemetry?.lockTaskState!==1)return 'Start Kiosk Mode on the tablet.';
 if(!['launcher','cinema','background'].includes(s.displayState))return 'Return to the paid customer launcher to approve sharing.';
 return '';
}

// A foreground estimate, not a screenshot or proof of what is happening within an app.
export function supervisionText(d,now=Date.now()) {
 const age=now-new Date(d?.telemetryAt||0).getTime(),a=d?.telemetry?.supervision;
 if(!d?.online||!Number.isFinite(age)||age<0||age>=35000)return {title:'Unavailable',detail:'Tablet offline or report stale.',recent:[]};
 if(!a)return {title:'Not reported',detail:'Install Android 1.9 or newer.',recent:[]};
 if(!a.enabled)return {title:'Disabled',detail:'Enable Child safety — app supervision in tablet Maintenance.',recent:[]};
 if(!a.usageAccess)return {title:'Permission required',detail:'Grant Usage Access in tablet Android Settings.',recent:[]};
 if(!(d.remainingSeconds>0)||a.kind==='inactive')return {title:'Inactive',detail:'No eligible paid customer activity.',recent:[]};
 const recent=Array.isArray(a.recent)?a.recent:[];
 if(a.kind==='approved')return {title:a.title||'Approved app',detail:`${a.category||'Applications'} · estimated foreground: ${a.seconds==null?'unknown duration':Math.floor(a.seconds/60)+'m '+a.seconds%60+'s'} · approved`,recent};
 if(a.kind==='unapproved')return {title:'Possible unapproved application',detail:'Review kiosk restrictions. App identity is not reported.',recent};
 if(a.kind==='kiosk')return {title:'Piso Tabs',detail:'Customer launcher or Cinema.',recent};
 return {title:'Not verified',detail:'Waiting for an eligible Android activity transition; system dialogs are excluded.',recent};
}
