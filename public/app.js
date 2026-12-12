'use strict';
const $=id=>document.getElementById(id), msg=(s,bad=false)=>{$('message').textContent=s;$('message').className=bad?'error':'';};
let signedIn=false, busy=false, current={}, pending=null;
try{pending=JSON.parse(localStorage.getItem('piso-remote-pending')||'null');}catch{}
function setPending(v){if(v)localStorage.setItem('piso-remote-pending',JSON.stringify(v));else localStorage.removeItem('piso-remote-pending');pending=v;}
async function api(path,body){const r=await fetch(path,{method:body===undefined?'GET':'POST',credentials:'same-origin',headers:body===undefined?{}:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),cache:'no-store'});const data=await r.json();if(!r.ok){const e=new Error(data.error||'Request failed');e.status=r.status;throw e;}return data;}
function showLogin(){closeScreen();signedIn=false;$('login').hidden=false;$('dashboard').hidden=true;$('logout').hidden=true;$('pairResult').hidden=true;$('pairCode').textContent='';}
function el(tag,value,cls){const e=document.createElement(tag);if(value!==undefined)e.textContent=value;if(cls)e.className=cls;return e;}
function duration(s){return `${Math.floor(s/3600)}h ${Math.floor(s%3600/60)}m`;}
async function refresh(){try{const x=await api('/api/admin/overview');signedIn=true;$('login').hidden=true;$('dashboard').hidden=false;$('logout').hidden=false;if(!busy&&document.activeElement?.tagName==='INPUT'&&document.activeElement.closest('#devices')){current=x;}else render(x);}catch(e){if(e.status===401)showLogin();else msg('Unable to load portal: '+e.message,true);}}
async function grant(d,seconds){if(busy)return;if(pending&&(pending.deviceId!==d._id||pending.seconds!==seconds)){msg('A previous grant is awaiting confirmation. Retry that exact grant first.',true);return;}
 if(!pending){if(!confirm(`Add ${duration(seconds)} to ${d.label}?`))return;try{setPending({deviceId:d._id,seconds,requestId:crypto.randomUUID()});}catch{msg('Browser storage unavailable; grant not sent.',true);pending=null;return;}}
 busy=true;render(current);try{const x=await api(`/api/admin/devices/${d._id}/grants`,{seconds,requestId:pending.requestId});setPending(null);msg('Grant '+x.status.replaceAll('_',' ')+'. Check history for tablet confirmation.');}catch(e){if([400,409].includes(e.status)){setPending(null);msg('Grant rejected: '+e.message,true);}else{msg('Grant confirmation unavailable. Retry the same grant; do not create a new one.',true);if(e.status===401)showLogin();}}finally{busy=false;if(signedIn)await refresh();}}
// A viewer is intentionally never restored from localStorage, sessionStorage or a URL.
let screenDevice=null,screenSession=null,screenTimer=null,screenGeneration=0,screenStarting=false,shownFrame=null,frameExpiryTimer=null;
const screenStateLabel={idle:'Waiting for coin',launcher:'Customer launcher',cinema:'Cinema',maintenance:'Maintenance',restricted:'Protected or unavailable',background:'Outside Piso Tabs / unfocused',unknown:'Unknown'};
function clearFrame(){clearTimeout(frameExpiryTimer);frameExpiryTimer=null;const image=$('screenFrame');image.hidden=true;image.removeAttribute('src');shownFrame=null;}
function closeScreen(message=''){
 const old=screenSession;screenGeneration++;screenSession=null;screenDevice=null;screenStarting=false;
 clearTimeout(screenTimer);screenTimer=null;clearFrame();$('screenPassword').value='';$('screenStart').disabled=false;$('screenStartForm').hidden=false;$('screenViewer').hidden=true;$('screenStatus').textContent='';
 if(old)fetch(`/api/admin/screen/${old}/stop`,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:'{}',keepalive:true,cache:'no-store'}).catch(()=>{});
 if(message)msg(message);
}
function openScreen(d){closeScreen();screenDevice=d; $('screenDevice').textContent=d.label;$('screenViewer').hidden=false;$('screenStatus').textContent='Waiting for your request. Someone at the tablet must approve.';$('screenViewer').scrollIntoView({block:'start'});}
async function screenApi(path,body){
 const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),4500);
 try{const r=await fetch(path,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),cache:'no-store',signal:controller.signal});const result=await r.json();if(!r.ok){const e=new Error(result.error||'Request failed');e.status=r.status;throw e;}return result;}finally{clearTimeout(timeout);}
}
async function pollScreen(generation){
 if(generation!==screenGeneration||!screenSession||document.hidden||!signedIn){if(generation===screenGeneration)closeScreen();return;}
 const id=screenSession;
 try{
  const s=await screenApi(`/api/admin/screen/${id}/status`,{});
  if(generation!==screenGeneration||screenSession!==id)return;
  $('screenStatus').textContent=s.approved?(s.frameVersion===null?'Approved — waiting for a fresh snapshot':`Viewing · latest snapshot ${Math.floor(s.frameAgeMs/1000)}s old · ${Math.ceil(s.remainingMs/1000)}s remaining`):'Waiting for local approval (expires if unanswered).';
  if(!s.approved||s.frameVersion===null){clearFrame();}
  else {
   if(shownFrame!==s.frameVersion){clearFrame();const image=$('screenFrame');shownFrame=s.frameVersion;image.src=`/api/admin/screen/${id}/frame?seq=${s.frameVersion}`;}
   clearTimeout(frameExpiryTimer);frameExpiryTimer=setTimeout(clearFrame,Math.max(0,6000-s.frameAgeMs));
  }
  screenTimer=setTimeout(()=>pollScreen(generation),s.intervalMs===1000?1000:2000);
 }catch(e){if(generation===screenGeneration){closeScreen('Screen viewing ended or connection lost. Start a new request to view again.');if(e.status===401)showLogin();}}
}
$('screenFrame').onload=()=>{if(screenSession&&shownFrame!==null&&!document.hidden)$('screenFrame').hidden=false;};
$('screenFrame').onerror=()=>{clearFrame();};
$('screenStop').onclick=()=>closeScreen('Screen viewer stopped.');
$('screenStartForm').onsubmit=async e=>{
 e.preventDefault();if(screenStarting||screenSession||!screenDevice||document.hidden)return;
 const generation=screenGeneration,device=screenDevice,password=$('screenPassword').value,mode=$('screenMode').value;
 $('screenPassword').value='';screenStarting=true;$('screenStart').disabled=true;
 try{
  const s=await screenApi(`/api/admin/devices/${device._id}/screen/start`,{password,mode});
  if(generation!==screenGeneration||document.hidden||!signedIn){fetch(`/api/admin/screen/${s.id}/stop`,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:'{}',keepalive:true}).catch(()=>{});return;}
  screenSession=s.id;$('screenStartForm').hidden=true;await pollScreen(generation);
 }catch(e){if(generation===screenGeneration){$('screenStatus').textContent='Unable to start: '+e.message;if(e.status===401){$('screenStatus').textContent='Password confirmation failed.';}}}
 finally{if(generation===screenGeneration){screenStarting=false;$('screenStart').disabled=false;}}
};
document.addEventListener('visibilitychange',()=>{if(document.hidden)closeScreen();});
window.addEventListener('pagehide',()=>closeScreen());
const peso=v=>Number.isSafeInteger(v)?new Intl.NumberFormat('en-PH',{style:'currency',currency:'PHP'}).format(v/100):'Unknown';
const yesNo=v=>v===true?'Yes':v===false?'No':'Unknown';
function metrics(d){
 const b=el('section',undefined,'metrics');const t=d.telemetry;const fresh=d.online&&d.telemetryAt&&Date.now()-new Date(d.telemetryAt).getTime()<35000;
 if(!t){b.append(el('p','Monitoring unavailable. Install the updated tablet APK.','muted'));return b;}
 b.append(el('p',fresh?'Status reported '+new Date(d.telemetryAt).toLocaleTimeString():'STALE — last reported '+new Date(d.telemetryAt).toLocaleString(),'muted'));
 const grid=el('div',undefined,'metric-grid');const cash=t.cash||{}; const c=t.controller||{};
 for(const [title,value] of [['Battery',t.batteryPercent==null?'Unknown':`${t.batteryPercent}%`],['External power',yesNo(t.externalPower)],['Controller',`${c.transport||'Unknown'} · settings confirmed: ${yesNo(c.settingsConfirmed)}`],['Kiosk',t.lockTaskState===1?'Locked task':t.lockTaskState===2?'Pinned':t.lockTaskState===0?'Not locked':'Unknown'],['Schedule',t.scheduleClosed===true?'Closed':t.scheduleClosed===false?'Open':'Unknown'],['Storage',t.availableStorageBytes==null?'Unknown':`${(t.availableStorageBytes/1073741824).toFixed(1)} GiB free`],['Version',t.appVersion||'Unknown'],['Uptime',t.uptimeMs==null?'Unknown':duration(t.uptimeMs/1000)]]){const m=el('div',undefined,'metric');m.append(el('small',title),el('strong',value));grid.append(m);}b.append(grid);
 const screen=t.screen||{};const sr=el('section',undefined,'security-panel');sr.append(el('h4','Remote screen'),el('p',screenStateLabel[screen.state]||'Unknown','muted'));const view=el('button','View screen');view.type='button';view.disabled=!fresh||d.disabled||d.licensed!==true||screen.enabled!==true||!['idle','launcher'].includes(screen.state);view.onclick=()=>openScreen(d);sr.append(view,el('p',screen.enabled!==true?'Enable remote screen requests in tablet Maintenance → Remote Access.':'Local consent is required for every viewing session.','muted'));b.append(sr);
 b.append(el('h4','Cash box'));const cg=el('div',undefined,'metric-grid');for(const [title,key] of [['Uncollected','boxCentavos'],['Today','todayCentavos'],['This week','weekCentavos'],['This month','monthCentavos'],['All time','allTimeCentavos'],['Collected','collectedCentavos']]){const m=el('div',undefined,'metric');m.append(el('small',title),el('strong',cash.complete?peso(cash[key]):'Unavailable'));cg.append(m);}b.append(cg,el('p',cash.complete?'Hardware ledger only · sampled up to once per minute.':'Incomplete report; do not use for collection.','muted'));
 const a=t.alarms||{};const security=el('section',undefined,a.theftActive?'alarm-panel':'security-panel');security.append(el('h4',a.theftActive?'THEFT ALARM — security lock remains active':a.theftActive===false?'Theft alarm clear':'Theft status unknown'));
 if(a.theftActive){security.append(el('p',[a.bluetoothLatched?'Bluetooth controller':null,a.wifiLatched?'Wi-Fi controller':null,a.geofenceLatched?'Geofence':null].filter(Boolean).join(' · ')||'Theft alarm'));
 if(a.silencedRemainingMs>0)security.append(el('p',`Siren mute reported: ${Math.ceil(a.silencedRemainingMs/1000)}s remaining. This is a snapshot, not a live countdown.`));
 const form=el('form'), label=el('label','Confirm portal password to silence for 5 minutes'), pass=el('input');pass.type='password';pass.autocomplete='current-password';pass.required=true;label.append(pass);const button=el('button','Silence theft siren');button.disabled=busy||!fresh||d.disabled||!a.remoteSilenceAllowed||!a.incidentId||a.silencedRemainingMs!==0;pass.disabled=button.disabled;form.append(label,button);form.onsubmit=async e=>{e.preventDefault();if(busy||button.disabled)return;const password=pass.value;pass.value='';if(!confirm(`Mute ${d.label}'s theft siren for five minutes? The security lock stays active.`))return;busy=true;button.disabled=true;try{const result=await api(`/api/admin/devices/${d._id}/silence-theft`,{requestId:crypto.randomUUID(),incidentId:a.incidentId,password});msg(`Silence ${result.status}. Check alarm command history and tablet status.`);}catch(e){msg(`Silence not confirmed: ${e.message}. Check history before retrying.`,true);}finally{busy=false;await refresh();}};security.append(form);
 if(!a.remoteSilenceAllowed)security.append(el('p','Enable remote theft siren silence in tablet Maintenance → Remote Access.','muted'));
 }
 security.append(el('p',`Charger alarm: ${a.chargerActive===true?'Active — not silenced by this command':a.chargerActive===false?'Clear':'Unknown'}`,'muted'));b.append(security);return b;
}
function render(x){if(!x.devices)return;current=x;const devices=$('devices'), history=$('history');devices.replaceChildren();history.replaceChildren();const names=new Map(x.devices.map(d=>[d._id,d.label]));
 for(const d of x.devices){const c=el('article',undefined,'card'),row=el('div',undefined,'row');row.append(el('h3',d.label),el('span',d.disabled?'Disabled':!d.pairedAt?'Awaiting pairing':d.online?'Online':'Offline','status'));c.append(row);
 if(d.pairedAt){c.append(el('p',`${d.licensed===true?'Licensed':d.licensed===false?'Unlicensed':'License unknown'} · Last reported time: ${duration(d.remainingSeconds||0)}`,'muted'));c.append(el('p',d.lastSeenAt?'Last seen '+new Date(d.lastSeenAt).toLocaleString():'Not yet connected','muted'));
 c.append(metrics(d));
 const allowed=!d.disabled&&d.licensed!==false;const retry=pending?.deviceId===d._id;
 if(retry){const b=el('button',`Retry ${duration(pending.seconds)} grant`);b.disabled=busy;b.onclick=()=>grant(d,pending.seconds);c.append(b);}else{const q=el('div',undefined,'quick');for(const m of [15,30,60,120,180,300]){const b=el('button',m<60?`${m} min`:`${m/60} hr`);b.disabled=busy||!allowed||!!pending;b.onclick=()=>grant(d,m*60);q.append(b);}c.append(q);const f=el('form'),label=el('label','Custom minutes (1–1440)'),input=el('input');input.type='number';input.min='1';input.max='1440';input.step='1';input.required=true;input.value='60';label.append(input);const b=el('button','Grant time');b.disabled=busy||!allowed||!!pending;f.append(label,b);f.onsubmit=e=>{e.preventDefault();const n=Number(input.value);if(Number.isInteger(n)&&n>=1&&n<=1440)grant(d,n*60);};c.append(f);}
 }else c.append(el('p','Enter the generated pairing code in the tablet administrator Remote Access page. Expired codes require a new pairing.','muted'));devices.append(c);}
 if(!x.devices.length)devices.append(el('p','No tablets paired yet. Create a pairing code above.'));
 for(const g of x.commands){const c=el('article',undefined,'history'),r=el('div',undefined,'row');r.append(el('strong',`${names.get(g.deviceId)||g.deviceId} · ${duration(g.seconds)}`),el('span',g.status.replaceAll('_',' '),'status'));c.append(r,el('p',`${new Date(g.createdAt).toLocaleString()}${g.reason?' · '+g.reason:''}`,'muted'));history.append(c);}if(!x.commands.length)history.append(el('p','No grants recorded.'));
 const alarms=$('alarmHistory'), incidents=$('incidents');alarms.replaceChildren();incidents.replaceChildren();$('emailStatus').textContent=x.emailConfigured?'Email provider configured. Delivery is not guaranteed.':'Email not configured — set server environment variables.';
 for(const a of x.alarmCommands||[]){const row=el('article',undefined,'history');row.append(el('strong',`${names.get(a.deviceId)||a.deviceId} · Silence theft siren`),el('p',`${a.status.replaceAll('_',' ')} · ${new Date(a.createdAt).toLocaleString()}${a.reason?' · '+a.reason:''}`,'muted'));alarms.append(row);}if(!alarms.children.length)alarms.append(el('p','No alarm commands recorded.'));
 for(const a of x.incidents||[]){const row=el('article',undefined,'history');row.append(el('strong',a.label),el('p',`${a.causes} · ${new Date(a.createdAt).toLocaleString()} · email: ${a.emailState.replaceAll('_',' ')}`,'muted'));incidents.append(row);}if(!incidents.children.length)incidents.append(el('p','No theft incidents reported.'));
 }
$('loginForm').onsubmit=async e=>{e.preventDefault();try{await api('/api/login',{password:$('password').value});$('password').value='';msg('');await refresh();}catch(e){msg('Sign in failed: '+e.message,true);}};
$('logout').onclick=async()=>{closeScreen();try{await api('/api/logout',{});showLogin();msg('Signed out.');}catch(e){msg(e.message,true);}};
$('pairForm').onsubmit=async e=>{e.preventDefault();const button=e.target.querySelector('button');button.disabled=true;try{const d=await api('/api/admin/pairings',{label:$('label').value});$('pairCode').textContent=d.code;$('pairResult').hidden=false;$('label').value='';await refresh();}catch(e){msg('Pairing creation failed: '+e.message,true);}finally{button.disabled=false;}};
$('copyCode').onclick=async()=>{try{await navigator.clipboard.writeText($('pairCode').textContent);msg('Pairing code copied.');}catch{msg('Select and copy the pairing code manually.');}};
refresh();setInterval(()=>{if(signedIn&&!busy)refresh();},10000);
