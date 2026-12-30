"use strict";
/* FideTV WhatsApp Manager — original code by FideTV Media Studio.
   Local-first: all data stays in this browser. No unofficial WhatsApp
   automation, no QR-session bots, no bulk blasting, no access token
   in the frontend. Sending is one-tap by the owner, or server-side
   via the official Cloud API webhook (24-hour service window). */
const $=s=>document.querySelector(s);
const KEY="fidetv-wa-manager-v1";
const today=()=>new Date().toISOString().slice(0,10);
const seedRules=[
 {keys:"hello,hi,hey,good morning,good afternoon,good evening",reply:"Hello {name}! Welcome to FideTV. How can we help you today?"},
 {keys:"save,save my number,saved",reply:"Thank you {name}! Your number is saved. Please reply with your full name so we save you correctly too."},
 {keys:"price,cost,how much,rate",reply:"Hello {name}, thanks for asking. Please tell us exactly what you need and we will send you the details."},
 {keys:"website,web design,build a website",reply:"Hello {name}! FideTV builds professional websites. Tell us about your business and what the site should do."},
 {keys:"live,stream,livestream,event",reply:"Hello {name}! We cover livestreams for events in Akwa Ibom. What is the event and date?"},
 {keys:"movie,film,nollywood",reply:"Hello {name}! Follow FideTV and Nollywood Vibes for movie updates. What are you looking for?"},
 {keys:"stop,unsubscribe,remove me",reply:"You have been removed and will not receive more messages from us. Thank you."}];
const seedTpls=[
 {name:"New Year greeting",text:"Happy New Year {name}! This is Fidelis from FideTV. Please save this number so you keep receiving our updates, and reply with your full name so we save you correctly. Thank you!"},
 {name:"Save my number",text:"Hello {name}, this is FideTV. Please save this number to keep receiving our updates, and reply with your full name."},
 {name:"Welcome",text:"Welcome to FideTV, {name}! Reply with what you need — website, livestream, or media coverage."},
 {name:"Promo / announcement",text:"Hello {name}! FideTV update: [your announcement here]. Reply STOP to opt out."}];
let db;
try{db=JSON.parse(localStorage.getItem(KEY))||null}catch(e){db=null}
if(!db||!db.contacts)db={contacts:[],rules:seedRules,templates:seedTpls,inbox:[],
 cfg:{ownNumber:"",bizName:"FideTV",dailyLimit:50,greetTpl:seedTpls[0].text,greetedOn:"",greetedCount:0,wabaId:"",phoneId:"",verifyToken:"",pinHash:""}};
/* migrate older saves */
db.campaigns=db.campaigns||[];db.workflows=db.workflows||[];db.activity=db.activity||[];
db.lead=db.lead||{title:"Save the FideTV number",sub:"Tap below, send the message, and save this number so you never miss FideTV updates.",btn:"💬 Chat on WhatsApp",msg:"Hello FideTV, I have saved your number. My name is ",visits:0};
db.checks=db.checks||{};
const normContact=c=>({phone:c.phone,savedName:c.savedName||"",displayName:c.displayName||"",
 realName:c.realName||"",status:c.status||"pending",optedIn:!!c.optedIn,group:c.group||"",
 tags:c.tags||[],addedAt:c.addedAt||0,lastAction:c.lastAction||"",
 lastInboundAt:c.lastInboundAt||0,updatedAt:c.updatedAt||0});
db.contacts=db.contacts.map(normContact);
// Cheap change fingerprint (diffDirty runs it over every contact on each
// save; JSON.stringify(normContact(c)) allocated an object per contact).
const canon=c=>[c.phone,c.savedName,c.displayName,c.realName,c.status,
 c.optedIn?1:0,c.group,(c.tags||[]).join(","),c.addedAt,c.lastAction,
 c.lastInboundAt,c.updatedAt].join("");
/* Backend sync: contacts upload in chunks to /api/contacts/import (never one
   giant whole-state PUT); small collections go to /api/state. localStorage is
   an offline cache only — at ~20k contacts it can exceed the browser quota,
   so a failed cache write must never break an import or block D1 sync. */
let _syncTimer=null,_backend=false,_syncPromise=null,_syncAgain=false,_retries=0;
const _synced=new Map();       // phone -> canon() as last confirmed in D1
const _dirty=new Map();        // phone -> contact not yet confirmed in D1
let _tombstones=[];try{_tombstones=JSON.parse(localStorage.getItem(KEY+"-deleted"))||[]}catch(e){}
const saveTombstones=()=>{try{localStorage.setItem(KEY+"-deleted",JSON.stringify(_tombstones))}catch(e){}};
let _cacheTimer=null;
function cacheLocal(){
 // At five-figure contacts the JSON is multi-MB: stringifying it on every
 // save (and usually blowing the localStorage quota anyway) just stalls the
 // UI. When D1 is connected it is the source of truth, so skip the cache;
 // a stale smaller cache still union-merges safely on reload.
 if(_backend&&db.contacts.length>8000)return false;
 clearTimeout(_cacheTimer);
 _cacheTimer=setTimeout(()=>{try{localStorage.setItem(KEY,JSON.stringify(db))}
  catch(e){const el=document.querySelector("#connBox");
   if(el&&_backend)el.innerHTML='<span class="dot"></span>Browser cache full — data is kept in D1, reload is safe'}},400);
 return true}
function diffDirty(){if(!_backend)return;const seen=new Set();
 for(const c of db.contacts){seen.add(c.phone);
  if(_synced.get(c.phone)!==canon(c)){
   // Stamp fresh local edits so reload-merge prefers them over stale D1 rows
   const prev=_dirty.get(c.phone);
   if(prev!==c)c.updatedAt=Date.now(); // same object already stamped/queued
   _dirty.set(c.phone,c)}
  else _dirty.delete(c.phone)}
 for(const phone of _synced.keys())if(!seen.has(phone)&&!_tombstones.includes(phone)){
  _tombstones.push(phone);saveTombstones()}}
const save=()=>{cacheLocal();diffDirty();scheduleSync()};
function scheduleSync(){if(!_backend)return;clearTimeout(_syncTimer);
 _syncTimer=setTimeout(()=>{syncToServer()},800)}
async function postJson(url,method,payload){const r=await fetch(url,{method,
  headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
 const d=await r.json().catch(()=>({}));
 if(!r.ok||d.ok===false)throw new Error(d.error||("HTTP "+r.status));return d}
let _progressCb=null;
function syncToServer(){if(!_backend)return Promise.resolve(false);
 if(_syncPromise){_syncAgain=true;return _syncPromise}
 _syncPromise=(async()=>{let ok=true;
  try{
   // 1,000-contact chunks, 4 in flight. Sequential 250-chunks meant 64+
   // round-trips for a 16k import — minutes of apparent stall.
   const total=_dirty.size;let sent=0;
   const report=()=>{const el=$("#connBox");
    if(el&&total>1000)el.innerHTML='<span class="dot"></span>Saving to D1… '+
     sent.toLocaleString()+" / "+Math.max(total,sent).toLocaleString()+" contacts";
    if(_progressCb)_progressCb(sent,total)};
   report();
   while(_dirty.size){
    const chunks=[];const pending=[..._dirty.values()];
    for(let i=0;i<pending.length&&chunks.length<4;i+=1000)
     chunks.push(pending.slice(i,i+1000));
    await Promise.all(chunks.map(async(chunk,ci)=>{
     await postJson("/api/contacts/import","POST",{contacts:chunk,
      log:pending.length<=4000&&ci===chunks.length-1}); // one activity row
     for(const c of chunk){_synced.set(c.phone,canon(c));
      if(_dirty.get(c.phone)===c)_dirty.delete(c.phone)}
     sent+=chunk.length;report()}))}
   while(_tombstones.length){const phone=_tombstones[0];
    await postJson("/api/contacts/"+encodeURIComponent(phone),"DELETE",{});
    _tombstones.shift();_synced.delete(phone);saveTombstones()}
   const{pinHash:_d,...cfg}=db.cfg;
   await postJson("/api/state","PUT",{state:{...db,contacts:[],cfg}});
   _retries=0;const el=$("#connBox");
   if(el)el.innerHTML='<span class="dot ok"></span>Backend connected (Cloudflare D1) · '+db.contacts.length+' contacts saved';
  }catch(e){ok=false;_retries++;
   const el=$("#connBox");
   if(el)el.innerHTML='<span class="dot"></span>Sync failed ('+esc(e.message)+') — kept in this browser, retrying…';
   clearTimeout(_syncTimer);
   _syncTimer=setTimeout(()=>{syncToServer()},Math.min(30000,1000*2**_retries))}
  _syncPromise=null;
  if(ok&&(_syncAgain||_dirty.size)){_syncAgain=false;return syncToServer()}
  _syncAgain=false;return ok})();
 return _syncPromise}
async function flushSync(onProgress){clearTimeout(_syncTimer);
 if(!_backend)return false;diffDirty();
 if(onProgress)_progressCb=onProgress;
 try{return await syncToServer()}finally{if(_progressCb===onProgress)_progressCb=null}}
async function initBackend(){
 try{const a=await(await fetch("/api/auth/status")).json();
  if(!a.ok)return;
  if(a.authRequired&&!a.authenticated){window._serverAuth=true;
   $("#gate").style.display="flex";
   $("#pinMsg").textContent="Server PIN required (data now lives in Cloudflare D1).";return}
  await loadServerState(a)}catch(e){/* offline/local mode */}}
async function loadServerState(auth){
 const r=await fetch("/api/state");if(!r.ok)return;
 const{state}=await r.json();_backend=true;window._backend=true;
 const serverContacts=(state.contacts||[]).map(normContact);
 _synced.clear();for(const c of serverContacts)_synced.set(c.phone,canon(c));
 const dead=new Set(_tombstones);
 const merged=new Map(serverContacts.filter(c=>!dead.has(c.phone)).map(c=>[c.phone,c]));
 // Union merge: local-only contacts (imported before PIN/backend, or whose
 // sync never landed) are kept and uploaded, never wiped by a reload.
 // Same phone on both sides: newer updatedAt wins.
 for(const raw of db.contacts){const c=normContact(raw);if(dead.has(c.phone))continue;
  const ex=merged.get(c.phone);
  if(!ex){merged.set(c.phone,c);_dirty.set(c.phone,c)}
  else if(canon(c)!==canon(ex)&&(c.updatedAt||0)>(ex.updatedAt||0)){
   merged.set(c.phone,c);_dirty.set(c.phone,c)}}
 const serverEmpty=!serverContacts.length&&!(state.campaigns||[]).length;
 const localHas=db.contacts.length||db.campaigns.length;
 const keepPin=db.cfg.pinHash;
 db=serverEmpty&&localHas
  ?{...db,contacts:[...merged.values()]}
  :{...db,...state,contacts:[...merged.values()],
    cfg:{...db.cfg,...state.cfg,pinHash:keepPin}};
 db.contacts=db.contacts.map(normContact);
 cacheLocal();render();
 $("#connBox").innerHTML='<span class="dot ok"></span>Backend connected (Cloudflare D1)';
 if(_dirty.size||_tombstones.length||(serverEmpty&&localHas))scheduleSync()}
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function log(type){db.activity.push({type,at:Date.now()});if(db.activity.length>2000)db.activity=db.activity.slice(-2000)}
function normPhone(raw){let d=String(raw||"").replace(/[^\d]/g,"");
 if(d.startsWith("00"))d=d.slice(2);
 if(d.startsWith("0")&&d.length===11)d="234"+d.slice(1);
 if(d.length===10&&/^[789]/.test(d))d="234"+d;return d}
const validPhone=d=>/^234[789]\d{9}$/.test(d)||/^\d{10,15}$/.test(d);
const displayName=c=>c.realName||c.displayName||c.savedName||c.phone;
const fill=(t,c)=>String(t||"").replaceAll("{name}",(displayName(c)||"friend").split(" ")[0]);
const waLink=(phone,text)=>"https://wa.me/"+phone+"?text="+encodeURIComponent(text);
const groups=()=>[...new Set(db.contacts.map(c=>c.group).filter(Boolean))].sort();
function addContacts(list,group,tags,{defer=false}={}){
 let added=0,dup=0,bad=0;const byPhone=new Map(db.contacts.map(c=>[c.phone,c]));
 for(const item of list){const phone=normPhone(item.phone);
  if(!validPhone(phone)){bad++;continue}
  const ex=byPhone.get(phone);
  if(ex){dup++;let changed=false;
   if(item.name&&!ex.savedName){ex.savedName=item.name.trim();changed=true}
   if(group&&!ex.group){ex.group=group;changed=true}
   for(const t of tags||[])if(!ex.tags.includes(t)){ex.tags.push(t);changed=true}
   if(changed)ex.updatedAt=Date.now();continue}
  const c=normContact({phone,savedName:(item.name||"").trim(),status:"pending",
   group:group||"",tags:[...(tags||[])],addedAt:Date.now(),updatedAt:Date.now()});
  byPhone.set(phone,c);db.contacts.push(c);added++}
 if(!defer){save();render()}return{added,dup,bad}}
function parsePaste(text){return text.split(/\r?\n/).map(l=>l.trim()).filter(Boolean).map(l=>{
 const m=l.match(/^(.*?)[,;\t]?\s*(\+?[\d\s\-()]{7,})$/);
 return m?{name:m[1].replace(/[,;\t]+$/,"").trim(),phone:m[2]}:{name:"",phone:l}})}
function parseVcf(text){const out=[];let name="";
 const lines=text.replace(/\r?\n[ \t]/g,"").split(/\r?\n/); // unfold folded lines
 for(const line of lines){
  if(/^BEGIN:VCARD/i.test(line))name="";
  else if(/^FN[:;]/i.test(line))name=line.replace(/^FN[^:]*:/i,"").trim();
  else if(/^TEL[:;]/i.test(line))out.push({name,
   phone:line.replace(/^TEL[^:]*:/i,"").replace(/^tel:/i,"").trim()})}
 return out}
function parseCsvRows(text){const rows=[];let row=[],cell="",quoted=false;
 for(let i=0;i<text.length;i++){const ch=text[i];
  if(quoted){if(ch==='"'){if(text[i+1]==='"'){cell+='"';i++}else quoted=false}else cell+=ch}
  else if(ch==='"')quoted=true;
  else if(ch===","){row.push(cell);cell=""}
  else if(ch==="\n"||ch==="\r"){if(ch==="\r"&&text[i+1]==="\n")i++;
   row.push(cell);cell="";if(row.some(x=>x.trim()))rows.push(row);row=[]}
  else cell+=ch}
 row.push(cell);if(row.some(x=>x.trim()))rows.push(row);return rows}
function parseCsv(text){const rows=parseCsvRows(text);if(!rows.length)return[];
 const head=rows[0].map(h=>h.trim().toLowerCase());
 const hasHead=head.some(h=>/name|phone|number|tel/.test(h));
 const ni=head.findIndex(h=>/name/.test(h)),
       pi=head.findIndex(h=>/phone|number|tel|mobile/.test(h));
 const out=[];
 for(const p0 of rows.slice(hasHead?1:0)){const p=p0.map(x=>x.trim());
  let name="",phones=[];
  if(hasHead&&pi>=0){name=ni>=0?p[ni]:"";phones=String(p[pi]||"").split(/:::|;/)}
  else{const phone=p.find(x=>/\d{7,}/.test(x))||"";
   name=p.find(x=>x!==phone)||"";phones=[phone]}
  for(const phone of phones)if(phone.trim())out.push({name,phone:phone.trim()})}
 return out}
function download(name,content,type){const a=document.createElement("a");
 a.href=URL.createObjectURL(new Blob([content],{type}));a.download=name;a.click();
 setTimeout(()=>URL.revokeObjectURL(a.href),2000)}
/* ---------- tabs / sidebar ---------- */
const tabs=[["dashboard","📊","Dashboard"],["connect","🔌","Connect"],["contacts","👥","Contacts"],
 ["queue","👋","Greeting Queue"],["inbox","📥","Inbox"],["campaigns","📣","Campaigns"],
 ["automations","🤖","Automations"],["workflow","🧩","Workflow Builder"],["leadpages","🎯","Lead Pages"],
 ["analytics","📈","Analytics"],["integrations","🔗","Integrations"],["api","⚙️","API Gateway"],["settings","🛠️","Settings"]];
$("#tabs").innerHTML=tabs.map(([id,icon,label],i)=>
 `<button data-tab="${id}" class="${i===0?"on":""}" title="${label}">${icon} <span>${label}</span></button>`).join("");
let _activeTab="dashboard";
function showTab(id){_activeTab=id;document.querySelectorAll("#tabs button").forEach(x=>x.classList.toggle("on",x.dataset.tab===id));
 document.querySelectorAll("main section").forEach(s=>s.classList.toggle("on",s.id==="tab-"+id));
 $("#pageTitle").textContent=(tabs.find(t=>t[0]===id)||[])[2]||id;render()}
$("#tabs").addEventListener("click",e=>{const b=e.target.closest("button[data-tab]");if(b)showTab(b.dataset.tab)});
document.querySelector("#tab-dashboard").classList.add("on");
/* ---------- shared stats ---------- */
const nStatus=s=>db.contacts.filter(c=>c.status===s).length;
const optedIn=()=>db.contacts.filter(c=>c.optedIn&&c.status!=="opted-out");
// One pass over contacts (was ~8 full filters per render at 19k+ contacts).
function contactCounts(){const n={total:db.contacts.length,pending:0,greeted:0,
 replied:0,realNames:0,optedIn:0,optedOut:0};
 for(const c of db.contacts){
  if(c.status==="pending")n.pending++;else if(c.status==="greeted")n.greeted++;
  else if(c.status==="replied")n.replied++;else if(c.status==="opted-out")n.optedOut++;
  if(c.realName)n.realNames++;
  if(c.optedIn&&c.status!=="opted-out")n.optedIn++}
 return n}
function stats(n=contactCounts()){return[
 ["Total contacts",n.total],["Pending greeting",n.pending],["Greeted",n.greeted],
 ["Replied",n.replied],["Confirmed real names",n.realNames],
 ["Opted in",n.optedIn],["Opted out",n.optedOut],
 ["Campaigns",db.campaigns.length],["Auto-reply rules",db.rules.length],["Inbox messages",db.inbox.length]]}
function greetedToday(){return db.cfg.greetedOn===today()?db.cfg.greetedCount:0}
/* ---------- render ---------- */
function render(){
 const n=contactCounts();
 $("#hdrStats").textContent=n.total+" contacts · "+n.realNames+
  " real names · "+n.optedIn+" opted in · greeted today "+greetedToday()+"/"+db.cfg.dailyLimit;
 // Only the visible tab: rendering all 13 sections (each filtering 19k+
 // contacts) on every save/import made the page appear frozen.
 const t=_activeTab;
 if(t==="dashboard"){$("#stats").innerHTML=stats(n).map(([l,v])=>
   `<div class="card stat"><b>${v}</b><span>${l}</span></div>`).join("");
  renderChart();renderOnboard();renderRecent()}
 else if(t==="connect")renderConnect();
 else if(t==="contacts")renderContacts();
 else if(t==="queue")renderQueue();
 else if(t==="inbox")renderInbox();
 else if(t==="campaigns")renderCampaigns();
 else if(t==="automations")renderRules();
 else if(t==="workflow")renderWorkflows();
 else if(t==="leadpages")renderLead();
 else if(t==="analytics")renderAnalytics();
 else if(t==="integrations")renderIntegrations();
 else if(t==="api"||t==="settings")renderCfg()}
function renderChart(){const days=[...Array(7)].map((_,i)=>{const d=new Date(Date.now()-(6-i)*864e5);
  return{key:d.toISOString().slice(0,10),label:d.toLocaleDateString(undefined,{weekday:"short"})}});
 const counts=days.map(d=>db.activity.filter(a=>new Date(a.at).toISOString().slice(0,10)===d.key).length);
 const max=Math.max(1,...counts);
 $("#chart").innerHTML=days.map((d,i)=>`<div class="col"><b>${counts[i]||""}</b>
  <i style="height:${Math.max(3,counts[i]/max*85)}px"></i>${d.label}</div>`).join("")}
const onboardSteps=[
 ["number","Add your WhatsApp number (Settings)",()=>!!db.cfg.ownNumber],
 ["import","Import your contacts (Contacts)",()=>db.contacts.length>0],
 ["greet","Send your first greetings (Greeting Queue)",()=>db.activity.some(a=>a.type==="greet")],
 ["reply","Match a reply & capture a real name (Inbox)",()=>db.contacts.some(c=>c.realName)],
 ["lead","Share your lead page link",()=>!!db.checks.lead],
 ["api","Connect official Cloud API (API Gateway)",()=>!!(db.cfg.wabaId&&db.cfg.phoneId)]];
function renderOnboard(){$("#onboard").innerHTML=onboardSteps.map(([id,label,auto])=>{
 const done=auto()||db.checks[id];
 return`<div class="step"><input type="checkbox" data-check="${id}" ${done?"checked":""}>
 <span style="${done?"text-decoration:line-through;color:var(--mut)":""}">${label}</span></div>`}).join("")}
function renderRecent(){$("#recentContacts").innerHTML=db.contacts.slice(-6).reverse().map(c=>
 `<div class="row" style="border-bottom:1px solid var(--line);padding:7px 0"><div><b>${esc(displayName(c))}</b>
 <div class="mut">+${esc(c.phone)}${c.group?" · "+esc(c.group):""}</div></div>
 <span class="pill ${c.status==="opted-out"?"bad":c.status==="pending"?"warn":""}">${esc(c.status)}</span></div>`).join("")
 ||`<p class="mut">No contacts yet — import them in Contacts.</p>`}
const connectSteps=[
 "Meta developer account verified (developers.facebook.com)",
 "Meta app created + WhatsApp product added (free test number)",
 "Phone Number ID + WABA ID saved in API Gateway",
 "Webhook callback + verify token set in Meta; secrets saved in Cloudflare",
 "Test message received through the webhook",
 "Dedicated business number added when ready (never test on your main line first)"];
function renderConnect(){$("#connectSteps").innerHTML=connectSteps.map((s,i)=>
 `<div class="step"><input type="checkbox" data-check="conn${i}" ${db.checks["conn"+i]?"checked":""}><span>${s}</span></div>`).join("")}
let _groupsSig="";
function renderContacts(){
 const q=($("#search").value||"").toLowerCase(),f=$("#filterStatus").value,g=$("#filterGroup").value;
 const gs=groups(),sig=gs.join("");
 if(sig!==_groupsSig){_groupsSig=sig; // rebuilding <option>s every keystroke is waste
  $("#filterGroup").innerHTML=`<option value="">All groups</option>`+gs.map(x=>
   `<option ${x===g?"selected":""}>${esc(x)}</option>`).join("")}
 const rows=db.contacts.filter(c=>(!f||c.status===f)&&(!g||c.group===g)&&
  (!q||displayName(c).toLowerCase().includes(q)||c.phone.includes(q)||c.tags.join(" ").toLowerCase().includes(q)));
 $("#contactRows").innerHTML=rows.slice(0,300).map(c=>`<tr>
  <td><b>${esc(displayName(c))}</b>${c.realName?` <span class="pill">real name</span>`:""}
  ${c.savedName&&c.savedName!==displayName(c)?`<div class="mut">saved as ${esc(c.savedName)}</div>`:""}</td>
  <td>+${esc(c.phone)}</td>
  <td>${esc(c.group||"—")}${c.tags.length?`<div>${c.tags.map(t=>`<span class="pill grey">${esc(t)}</span>`).join(" ")}</div>`:""}</td>
  <td><span class="pill ${c.status==="opted-out"?"bad":c.status==="pending"?"warn":""}">${esc(c.status)}</span></td>
  <td><button class="btn small alt" data-act="name" data-p="${c.phone}">Real name</button>
  <button class="btn small alt" data-act="tag" data-p="${c.phone}">Group/tags</button>
  <button class="btn small alt" data-act="opt" data-p="${c.phone}">${c.status==="opted-out"?"Opt in":"Opt out"}</button>
  <button class="btn small danger" data-act="del" data-p="${c.phone}">Delete</button></td></tr>`).join("")
  ||`<tr><td colspan="5" class="mut">No contacts match — import above.</td></tr>`;
 $("#contactCount").textContent="Showing "+Math.min(rows.length,300)+" of "+rows.length+" matching ("+db.contacts.length+" total)"}
function renderQueue(){
 $("#greetTpl").value=db.cfg.greetTpl;$("#dailyLimit").value=db.cfg.dailyLimit;
 $("#greetedToday").value=greetedToday()+" / "+db.cfg.dailyLimit;
 const left=Math.max(0,db.cfg.dailyLimit-greetedToday());
 const next=[];for(const c of db.contacts){if(next.length>=left)break;
  if(c.status==="pending")next.push(c)}
 $("#queueList").innerHTML=left===0?`<p class="notice ok">Daily limit reached. Come back tomorrow — gradual is safe.</p>`
  :next.length?next.map(c=>`<div class="row" style="border-bottom:1px solid var(--line);padding:8px 0">
    <div><b>${esc(displayName(c))}</b><div class="mut">+${esc(c.phone)}</div></div>
    <a class="btn small" target="_blank" rel="noopener" href="${waLink(c.phone,fill(db.cfg.greetTpl,c))}" data-greet="${c.phone}">Open in WhatsApp</a>
    <button class="btn small alt" data-skip="${c.phone}">Skip</button></div>`).join("")
  :`<p class="mut">Queue empty. Import contacts to begin.</p>`}
function renderInbox(){$("#inboxLog").innerHTML=db.inbox.slice(-20).reverse().map(m=>
 `<div style="border-bottom:1px solid var(--line);padding:8px 0"><b>${esc(m.name||("+"+m.phone))}</b>
 <span class="mut">${new Date(m.at).toLocaleString()}</span><div>${esc(m.message)}</div>
 <div class="mut">${esc(m.action)}</div></div>`).join("")||`<p class="mut">Nothing yet.</p>`}
function campAudience(camp){let list=optedIn();
 if(camp.audience==="confirmed")list=list.filter(c=>c.realName);
 if(camp.audience==="group")list=list.filter(c=>c.group===camp.group);
 return list}
function renderCampaigns(){
 $("#campGroup").innerHTML=groups().map(g=>`<option>${esc(g)}</option>`).join("")||`<option value="">(no groups yet)</option>`;
 $("#campList").innerHTML=db.campaigns.length?db.campaigns.map((camp,i)=>{
  const aud=campAudience(camp),sent=camp.sent||[],next=aud.find(c=>!sent.includes(c.phone));
  const due=camp.when&&new Date(camp.when)>new Date();
  return`<div style="border-bottom:1px solid var(--line);padding:11px 0">
   <div class="row"><div><b>${esc(camp.name)}</b> <span class="pill ${due?"warn":""}">${due?"scheduled "+new Date(camp.when).toLocaleString():next?"in progress":"complete"}</span>
   <div class="mut">${esc(camp.message.slice(0,110))}</div>
   <div class="mut">Audience ${aud.length} opted-in · sent ${sent.length}</div>
   <div class="bar"><i style="width:${aud.length?sent.length/aud.length*100:0}%"></i></div></div>
   ${next&&!due?`<a class="btn small" target="_blank" rel="noopener" href="${waLink(next.phone,fill(camp.message,next))}" data-campsend="${i}" data-p="${next.phone}">Send next: ${esc(displayName(next).split(" ")[0])}</a>`:""}
   <button class="btn small danger" data-delcamp="${i}">Delete</button></div></div>`}).join("")
  :`<p class="mut">No campaigns yet. Create one above — opted-in contacts only.</p>`;
 const ready=optedIn(),lists=[];for(let i=0;i<ready.length;i+=256)lists.push(ready.slice(i,i+256));
 $("#broadcastPlan").innerHTML=ready.length
  ?`<p><b>${ready.length}</b> opted-in contacts → <b>${lists.length}</b> broadcast list(s) of up to 256.</p>`+
   lists.map((l,i)=>`<div class="row"><div>List ${i+1}: ${l.length} people</div>
   <button class="btn small alt" data-bclist="${i}">Download numbers</button></div>`).join("")
  :`<p class="mut">No opted-in contacts yet. People become broadcast-ready when they reply and confirm (Inbox), and only receive broadcasts after saving your number.</p>`;
 window._bcLists=lists}
function renderRules(){
 const auto=db.inbox.length,rate=db.contacts.length?Math.round(optedIn().length/db.contacts.length*100):0;
 $("#autoStats").innerHTML=[["Active rules",db.rules.length],["Workflows",db.workflows.length],
  ["Messages handled",auto],["Opt-in rate",rate+"%"]]
  .map(([l,v])=>`<div class="card stat"><b>${v}</b><span>${l}</span></div>`).join("");
 $("#ruleList").innerHTML=db.rules.map((r,i)=>`<div class="row" style="border-bottom:1px solid var(--line);padding:8px 0">
  <div><b>${esc(r.keys)}</b><div class="mut">${esc(r.reply)}</div></div>
  <button class="btn small danger" data-delrule="${i}">Delete</button></div>`).join("");
 $("#tplList").innerHTML=db.templates.map((t,i)=>`<div class="row" style="border-bottom:1px solid var(--line);padding:8px 0">
  <div><b>${esc(t.name)}</b><div class="mut">${esc(t.text)}</div>
  <button class="btn small alt" data-usetpl="${i}">Use as greeting</button>
  <button class="btn small alt" data-campTpl="${i}">Use in campaign</button></div>
  <button class="btn small danger" data-deltpl="${i}">Delete</button></div>`).join("")}
function renderWorkflows(){$("#wfList").innerHTML=db.workflows.length?db.workflows.map((w,i)=>
 `<div style="border-bottom:1px solid var(--line);padding:10px 0"><b>${esc(w.name)}</b>
 <div class="flow" style="margin:7px 0"><span class="node">💬 “${esc(w.trigger)}”</span><span class="arr">→</span>
 <span class="node">${esc({always:"Always",optedin:"If opted in",newname:"If name given"}[w.cond]||w.cond)}</span><span class="arr">→</span>
 <span class="node">${esc({reply:"Reply",tag:"Add tag",group:"Move to group"}[w.action]||w.action)}: ${esc(String(w.value).slice(0,60))}</span>
 <button class="btn small danger" data-delwf="${i}">Delete</button></div></div>`).join("")
 :`<p class="mut">No workflows yet — create your first above.</p>`}
function leadUrl(){return db.cfg.ownNumber?waLink(normPhone(db.cfg.ownNumber),db.lead.msg):""}
function renderLead(){const L=db.lead;
 $("#leadTitle").value=L.title;$("#leadSub").value=L.sub;$("#leadBtn").value=L.btn;$("#leadMsg").value=L.msg;
 $("#leadPrev").innerHTML=`<h2>${esc(L.title)}</h2><p>${esc(L.sub)}</p>
  <a class="btn" ${leadUrl()?`href="${leadUrl()}" target="_blank" rel="noopener"`:""}>${esc(L.btn)}</a>
  ${leadUrl()?"":`<p class="mut" style="color:#ffe9a8">Add your number in Settings to activate the button.</p>`}`;
 $("#leadLink").value=leadUrl()||"Add your number in Settings first";
 $("#leadEmbed").value=leadUrl()?`<a href="${leadUrl()}" target="_blank" rel="noopener" style="background:#25d366;color:#06351f;padding:12px 20px;border-radius:9px;font-weight:700;text-decoration:none;font-family:sans-serif">${esc(L.btn)}</a>`:"";
 $("#leadStats").textContent="Lead page opens from this browser: "+(L.visits||0)+" · Conversions are counted when people reply and are matched in the Inbox ("+optedIn().length+" opted in so far)."}
function renderAnalytics(){const c=db.contacts,total=Math.max(1,c.length);
 $("#anStats").innerHTML=[["Contacts",c.length],["Greeted+",c.filter(x=>x.status!=="pending").length],
  ["Replied/confirmed",c.filter(x=>["replied","confirmed"].includes(x.status)).length],
  ["Real names",c.filter(x=>x.realName).length],["Opted in",optedIn().length],["Opted out",nStatus("opted-out")]]
  .map(([l,v])=>`<div class="card stat"><b>${v}</b><span>${l}</span></div>`).join("");
 const funnel=[["Imported",c.length],["Greeted",c.filter(x=>x.status!=="pending").length],
  ["Replied",c.filter(x=>["replied","confirmed"].includes(x.status)).length],
  ["Real name captured",c.filter(x=>x.realName).length],["Broadcast-ready",optedIn().length]];
 $("#funnel").innerHTML=funnel.map(([l,v])=>`<p style="margin:8px 0 3px"><b>${l}</b> — ${v} (${Math.round(v/total*100)}%)</p>
  <div class="bar"><i style="width:${v/total*100}%"></i></div>`).join("");
 $("#byGroup").innerHTML=groups().length?groups().map(g=>{const list=c.filter(x=>x.group===g);
  return`<p style="margin:8px 0 3px"><b>${esc(g)}</b> — ${list.length} contacts, ${list.filter(x=>x.optedIn).length} opted in</p>
  <div class="bar"><i style="width:${list.length/total*100}%"></i></div>`}).join("")
  :`<p class="mut">No groups yet — set a group when importing.</p>`;
 $("#campPerf").innerHTML=db.campaigns.length?db.campaigns.map(camp=>{const aud=campAudience(camp);
  return`<p style="margin:8px 0 3px"><b>${esc(camp.name)}</b> — sent ${(camp.sent||[]).length}/${aud.length}</p>
  <div class="bar"><i style="width:${aud.length?(camp.sent||[]).length/aud.length*100:0}%"></i></div>`}).join("")
  :`<p class="mut">No campaigns yet.</p>`}
function renderIntegrations(){const items=[
 ["Meta WhatsApp Cloud API",db.cfg.phoneId?"IDs saved — webhook "+(window._health?.webhookConfigured?"configured":"not yet configured"):"Not connected yet (API Gateway)"],
 ["Google Contacts","Ready — vCard export with real names"],
 ["Google Sheets / Excel","Ready — CSV exports"],
 ["Website embed","Ready — lead page embed code"],
 ["Broadcast lists","Ready — 256-person list downloads"]];
 $("#intList").innerHTML=items.map(([n,s])=>`<div class="row" style="border-bottom:1px solid var(--line);padding:9px 0">
 <div><b>${n}</b><div class="mut">${esc(s)}</div></div><span class="pill">${s.startsWith("Ready")||s.includes("saved")?"available":"pending"}</span></div>`).join("")}
function renderCfg(){
 $("#ownNumber").value=db.cfg.ownNumber||"";$("#bizName").value=db.cfg.bizName||"FideTV";
 $("#saveLink").value=db.cfg.ownNumber?waLink(normPhone(db.cfg.ownNumber),"Hello "+(db.cfg.bizName||"FideTV")+", I have saved your number. My name is "):"Add your number above first";
 $("#wabaId").value=db.cfg.wabaId||"";$("#phoneId").value=db.cfg.phoneId||"";
 $("#verifyToken").value=db.cfg.verifyToken||"";
 $("#webhookUrl").value=location.origin+"/api/webhook";
 const n=Number($("#costN").value||0);$("#costOut").value="$"+(n*0.0516).toFixed(2)}
async function checkHealth(){try{const r=await fetch("/api/health");const h=await r.json();window._health=h;
  const txt=(h.dbConnected?"D1 backend connected · ":"")+ (h.apiConnected?"Official API connected (server)":h.webhookConfigured?"Webhook configured — API token not set yet":"One-tap mode — official API not connected yet");
  $("#connBox").innerHTML=`<span class="dot ${h.apiConnected?"ok":""}"></span>${txt}`;
  const html=`<p class="notice ${h.apiConnected?"ok":""}">${txt}.<br>
   <span class="mut">Webhook: <code>${location.origin}/api/webhook</code> · verify token ${h.webhookConfigured?"set on server ✓":"not set on server yet"}</span></p>`;
  $("#healthBox").innerHTML=html;$("#apiHealth").innerHTML=html;$("#dashConn").innerHTML=html;
 }catch(e){$("#connBox").innerHTML=`<span class="dot"></span>One-tap mode (local preview)`;
  const html=`<p class="notice">Server health endpoint not reachable here (local preview). On whatsapp.fidetv.online it reports webhook/API status without exposing secrets.</p>`;
  $("#healthBox").innerHTML=html;$("#apiHealth").innerHTML=html;$("#dashConn").innerHTML=html}
 renderIntegrations()}
/* ---------- actions ---------- */
const importMeta=()=>({group:$("#importGroup").value.trim(),
 tags:$("#importTags").value.split(",").map(t=>t.trim()).filter(Boolean)});
const nextFrame=()=>new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0)));
async function finishImport(base){
 if(!_backend){$("#importMsg").textContent=base+
  " Saved in this browser — uploads to D1 once the backend/PIN is connected.";return}
 $("#importMsg").textContent=base+" Saving to D1…";
 const ok=await flushSync((sent,total)=>{if(total>1000)
  $("#importMsg").textContent=base+" Saving to D1… "+
   sent.toLocaleString()+" / "+Math.max(total,sent).toLocaleString()});
 $("#importMsg").textContent=base+(ok&&!_dirty.size
  ?" Saved to D1 ✓ ("+db.contacts.length.toLocaleString()+" contacts total)."
  :" D1 save not confirmed yet — kept here and retrying automatically; do not clear browser data.")}
async function doImport(list,m,label){
 const r=addContacts(list,m.group,m.tags);
 await finishImport(`${label}added ${r.added}, duplicates skipped ${r.dup}, invalid ${r.bad}.`);
 return r}
$("#importPaste").onclick=async()=>{const m=importMeta();
 $("#importMsg").textContent="Importing…";await nextFrame();
 await doImport(parsePaste($("#pasteBox").value),m,"");$("#pasteBox").value=""};
$("#fileInput").onchange=async e=>{const files=[...e.target.files];
 e.target.value=""; // allow re-selecting the same file
 const m=importMeta(),parts=[];
 // Parse+add every file first (yielding so status paints), then ONE
 // diff/render/D1 flush — not a full save+render+sync per file.
 for(const f of files){$("#importMsg").textContent="Reading "+f.name+"…";
  await nextFrame();
  const t=await f.text();
  const list=/\.vcf$/i.test(f.name)||/^BEGIN:VCARD/m.test(t)?parseVcf(t):parseCsv(t);
  $("#importMsg").textContent="Importing "+f.name+" ("+
   list.length.toLocaleString()+" entries)…";await nextFrame();
  const r=addContacts(list,m.group,m.tags,{defer:true});
  parts.push(`${f.name}: added ${r.added}, duplicates skipped ${r.dup}, invalid ${r.bad}.`)}
 save();render();
 await finishImport(parts.join(" "))};
let _searchTimer=null;
$("#search").oninput=()=>{clearTimeout(_searchTimer);
 _searchTimer=setTimeout(renderContacts,150)}; // don't rescan 19k+ per keystroke
$("#filterStatus").onchange=renderContacts;$("#filterGroup").onchange=renderContacts;
document.addEventListener("change",e=>{const c=e.target.closest("[data-check]");
 if(c){db.checks[c.dataset.check]=c.checked;save();renderOnboard()}});
document.addEventListener("click",e=>{
 const g=e.target.closest("[data-greet]");
 if(g){const c=db.contacts.find(x=>x.phone===g.dataset.greet);
  if(c){c.status="greeted";c.lastAction="greeted "+today();
   if(db.cfg.greetedOn!==today()){db.cfg.greetedOn=today();db.cfg.greetedCount=0}
   db.cfg.greetedCount++;log("greet");save();setTimeout(render,300)}return}
 const cs=e.target.closest("[data-campsend]");
 if(cs){const camp=db.campaigns[+cs.dataset.campsend];camp.sent=camp.sent||[];
  if(!camp.sent.includes(cs.dataset.p))camp.sent.push(cs.dataset.p);log("campaign");save();setTimeout(render,300);return}
 const sk=e.target.closest("[data-skip]");
 if(sk){const c=db.contacts.find(x=>x.phone===sk.dataset.skip);if(c){c.status="skipped";save();render()}return}
 const b=e.target.closest("[data-act]");
 if(b){const c=db.contacts.find(x=>x.phone===b.dataset.p);if(!c)return;
  if(b.dataset.act==="name"){const v=prompt("Confirmed real name for +"+c.phone,c.realName||"");
   if(v!==null){c.realName=v.trim();if(c.realName&&c.status!=="opted-out")c.status="confirmed";save();render()}}
  if(b.dataset.act==="tag"){const v=prompt("Group, tag1, tag2 for +"+c.phone,[c.group,...c.tags].filter(Boolean).join(", "));
   if(v!==null){const parts=v.split(",").map(x=>x.trim()).filter(Boolean);c.group=parts[0]||"";c.tags=parts.slice(1);save();render()}}
  if(b.dataset.act==="opt"){c.status=c.status==="opted-out"?"pending":"opted-out";
   if(c.status==="opted-out")c.optedIn=false;save();render()}
  if(b.dataset.act==="del"&&confirm("Delete +"+c.phone+"?")){
   db.contacts=db.contacts.filter(x=>x.phone!==c.phone);
   if(!_tombstones.includes(c.phone)){_tombstones.push(c.phone);saveTombstones()}
   save();render()}
  return}
 const del=(sel,arr)=>{const d=e.target.closest(sel);if(d){arr.splice(+d.dataset[Object.keys(d.dataset)[0]],1);save();render();return true}};
 if(del("[data-delrule]",db.rules)||del("[data-deltpl]",db.templates)||
    del("[data-delcamp]",db.campaigns)||del("[data-delwf]",db.workflows))return;
 const ut=e.target.closest("[data-usetpl]");if(ut){db.cfg.greetTpl=db.templates[+ut.dataset.usetpl].text;save();showTab("queue");return}
 const ct=e.target.closest("[data-campTpl]");if(ct){$("#campMsg").value=db.templates[+ct.dataset.campTpl].text;showTab("campaigns");return}
 const bc=e.target.closest("[data-bclist]");
 if(bc)download("broadcast-list-"+(+bc.dataset.bclist+1)+".csv",
  "name,phone\n"+window._bcLists[+bc.dataset.bclist].map(c=>`"${displayName(c)}",+${c.phone}`).join("\n"),"text/csv")});
const doExportCsv=()=>download("fidetv-contacts.csv",
 "saved_name,display_name,real_name,phone,group,tags,status,opted_in\n"+db.contacts.map(c=>
 [c.savedName,c.displayName,c.realName,"+"+c.phone,c.group,c.tags.join(";"),c.status,c.optedIn]
 .map(x=>`"${String(x??"").replaceAll('"','""')}"`).join(",")).join("\n"),"text/csv");
$("#exportCsv").onclick=doExportCsv;
$("#exportVcf").onclick=()=>download("fidetv-real-names.vcf",
 db.contacts.map(c=>"BEGIN:VCARD\nVERSION:3.0\nFN:"+(c.realName?("FideTV - "+c.realName):displayName(c))+
 "\nTEL;TYPE=CELL:+"+c.phone+"\nEND:VCARD").join("\n"),"text/vcard");
const clearAll=async()=>{const where=_backend?"ALL manager data, including the D1 backend":"ALL local manager data in this browser";
 if(!confirm("Delete "+where+"? Export a backup first if unsure."))return;
 if(_backend){try{await postJson("/api/state/clear","POST",{})}
  catch(e){alert("Backend clear failed: "+e.message);return}}
 clearTimeout(_cacheTimer);
 localStorage.removeItem(KEY);localStorage.removeItem(KEY+"-deleted");location.reload()};
$("#clearAll").onclick=clearAll;$("#clearAll2").onclick=clearAll;
const backup=()=>download("fidetv-whatsapp-manager-backup.json",JSON.stringify(db,null,1),"application/json");
$("#exportBackup").onclick=backup;$("#exportBackup2").onclick=backup;
$("#restoreFile").onchange=e=>{const f=e.target.files[0];if(!f)return;
 f.text().then(t=>{try{const data=JSON.parse(t);if(!data.contacts)throw 0;
  if(confirm("Restore backup with "+data.contacts.length+" contacts? This replaces current local data.")){
   clearTimeout(_cacheTimer);
   try{localStorage.setItem(KEY,JSON.stringify(data))}catch(e){
    $("#restoreMsg").textContent="Backup too large for browser storage — import its contacts via CSV/VCF instead.";return}
   location.reload()}}
  catch(_){$("#restoreMsg").textContent="That file is not a valid manager backup."}})};
$("#saveQueueCfg").onclick=()=>{db.cfg.greetTpl=$("#greetTpl").value;
 db.cfg.dailyLimit=Math.max(1,Math.min(500,Number($("#dailyLimit").value)||50));save();render()};
function runWorkflows(c,msg,low,hasName){const notes=[];let reply="";
 for(const w of db.workflows){if(!low.includes(w.trigger.toLowerCase()))continue;
  if(w.cond==="optedin"&&!c.optedIn)continue;
  if(w.cond==="newname"&&!hasName)continue;
  if(w.action==="reply")reply=fill(w.value,c);
  if(w.action==="tag"&&!c.tags.includes(w.value.trim()))c.tags.push(w.value.trim());
  if(w.action==="group")c.group=w.value.trim();
  notes.push("Workflow “"+w.name+"” ran.")}
 return{reply,notes}}
$("#matchBtn").onclick=()=>{
 const phone=normPhone($("#inPhone").value),msg=$("#inMsg").value.trim();
 if(!validPhone(phone)||!msg){$("#matchResult").innerHTML=`<p class="notice">Enter a valid phone and their message.</p>`;return}
 let c=db.contacts.find(x=>x.phone===phone);
 if(!c){c={phone,savedName:"",displayName:"",realName:"",status:"replied",optedIn:false,group:"",tags:[],addedAt:Date.now(),lastAction:""};
  db.contacts.push(c)}
 if($("#inDisplay").value.trim())c.displayName=$("#inDisplay").value.trim();
 const low=msg.toLowerCase();let action="",reply="";
 const nameMatch=msg.match(/my name is\s+([A-Za-z][A-Za-z'’\- ]{1,60})/i);
 if(/\bstop\b|unsubscribe|remove me/.test(low)){c.status="opted-out";c.optedIn=false;action="Opted out (STOP). Never queue again."}
 else if(/\bstart\b|subscribe/.test(low)){c.status="replied";c.optedIn=true;action="Opted in (START)."}
 else{c.status=c.realName?"confirmed":"replied";c.optedIn=true;action="Marked replied + opted in."}
 if(nameMatch&&c.status!=="opted-out"){c.realName=nameMatch[1].trim().replace(/[.!]+$/,"");c.status="confirmed";
  action+=" Real name captured: "+c.realName+"."}
 const wf=c.status==="opted-out"?{reply:"",notes:[]}:runWorkflows(c,msg,low,!!nameMatch);
 if(wf.notes.length)action+=" "+wf.notes.join(" ");
 const rule=db.rules.find(r=>r.keys.split(",").some(k=>k.trim()&&low.includes(k.trim().toLowerCase())));
 reply=wf.reply||(rule?fill(rule.reply,c):fill("Hello {name}! Thank you for messaging FideTV. How can we help you today?",c));
 if(c.status==="opted-out")reply="You have been removed and will not receive more messages from us. Thank you.";
 c.lastAction="inbox "+today();log("inbox");
 db.inbox.push({phone,name:displayName(c),message:msg,action,at:Date.now()});
 save();render();
 $("#matchResult").innerHTML=`<div class="notice ok"><b>${esc(displayName(c))}</b> (+${esc(phone)}) — ${esc(action)}
  <p><b>Prepared reply:</b> ${esc(reply)}</p>
  <a class="btn small" target="_blank" rel="noopener" href="${waLink(phone,reply)}">Send reply in WhatsApp</a></div>`};
$("#createCamp").onclick=()=>{const name=$("#campName").value.trim(),message=$("#campMsg").value.trim();
 if(!name||!message){$("#campMsgOut").textContent="Give the campaign a name and a message.";return}
 const camp={name,message,audience:$("#campAudience").value,group:$("#campGroup").value,
  when:$("#campWhen").value,sent:[],createdAt:Date.now()};
 db.campaigns.unshift(camp);save();render();
 $("#campMsgOut").textContent="Created. Audience right now: "+campAudience(camp).length+
  " opted-in contacts. Send gradually with “Send next”, or download a broadcast list below.";
 $("#campName").value="";$("#campMsg").value=""};
$("#campFromTpl").onclick=()=>{$("#campMsg").value=db.cfg.greetTpl};
$("#addRule").onclick=()=>{const keys=$("#ruleKeys").value.trim(),reply=$("#ruleReply").value.trim();
 if(!keys||!reply)return;db.rules.push({keys,reply});save();render();$("#ruleKeys").value="";$("#ruleReply").value=""};
$("#addTpl").onclick=()=>{const name=$("#tplName").value.trim(),text=$("#tplText").value.trim();
 if(!name||!text)return;db.templates.push({name,text});save();render();$("#tplName").value="";$("#tplText").value=""};
$("#addWf").onclick=()=>{const name=$("#wfName").value.trim(),trigger=$("#wfTrigger").value.trim(),value=$("#wfValue").value.trim();
 if(!name||!trigger||!value)return;
 db.workflows.push({name,trigger,cond:$("#wfCond").value,action:$("#wfAction").value,value});
 save();render();$("#wfName").value="";$("#wfTrigger").value="";$("#wfValue").value=""};
$("#wfTestBtn").onclick=()=>{const msg=$("#wfTest").value.trim();if(!msg)return;
 const low=msg.toLowerCase(),demo={realName:"Test Person",optedIn:true,tags:[],group:"",phone:"2348000000000",savedName:"",displayName:""};
 const wf=runWorkflows(demo,msg,low,/my name is/i.test(msg));
 const rule=db.rules.find(r=>r.keys.split(",").some(k=>k.trim()&&low.includes(k.trim().toLowerCase())));
 $("#wfTestOut").innerHTML=`<div class="notice ok">${wf.notes.length?esc(wf.notes.join(" ")):"No workflow matched."}
 ${rule?`<br>Keyword rule “${esc(rule.keys)}” would reply: ${esc(fill(rule.reply,demo))}`:"<br>No keyword rule matched — default welcome reply would be used."}
 ${wf.reply?`<br><b>Workflow reply:</b> ${esc(wf.reply)}`:""}</div>`};
$("#saveLead").onclick=()=>{db.lead={...db.lead,title:$("#leadTitle").value.trim()||db.lead.title,
 sub:$("#leadSub").value.trim(),btn:$("#leadBtn").value.trim()||db.lead.btn,msg:$("#leadMsg").value};
 db.checks.lead=true;save();render()};
$("#downloadLead").onclick=()=>{const L=db.lead;db.lead.visits=(db.lead.visits||0)+1;save();
 download("fidetv-save-my-number.html",
 `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(L.title)}</title></head><body style="font-family:sans-serif;background:#075e54;color:#fff;text-align:center;padding:48px 20px">
<h1>${esc(L.title)}</h1><p>${esc(L.sub)}</p>
<p><a href="${leadUrl()}" style="background:#25d366;color:#06351f;padding:14px 26px;border-radius:10px;font-weight:800;text-decoration:none">${esc(L.btn)}</a></p>
<p style="opacity:.8">© FideTV Media Studio</p></body></html>`,"text/html");renderLead()};
$("#genToken").onclick=()=>{const a=new Uint8Array(24);crypto.getRandomValues(a);
 db.cfg.verifyToken="fidetv_"+[...a].map(x=>x.toString(16).padStart(2,"0")).join("");save();renderCfg();
 $("#apiMsg").textContent="Generated. Save this same value as WHATSAPP_VERIFY_TOKEN secret in Cloudflare Pages."};
$("#saveApi").onclick=()=>{db.cfg.wabaId=$("#wabaId").value.trim();db.cfg.phoneId=$("#phoneId").value.trim();
 save();render();$("#apiMsg").textContent="Saved IDs locally. Access token stays server-side only."};
$("#costN").oninput=renderCfg;
$("#recheckHealth").onclick=checkHealth;
$("#saveSettings").onclick=()=>{db.cfg.ownNumber=$("#ownNumber").value.trim();
 db.cfg.bizName=$("#bizName").value.trim()||"FideTV";save();render()};
async function sha(t){const b=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(t));
 return[...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join("")}
$("#setPin").onclick=async()=>{const v=$("#newPin").value.trim();
 if(_backend||window._serverAuth){try{
   const a=await(await fetch("/api/auth/status")).json();
   const ep=a.setupNeeded?"/api/auth/setup":"/api/auth/pin";
   const r=await fetch(ep,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({pin:v})});
   const d=await r.json();alert(d.ok?(v?"Server PIN set.":"Server PIN removed."):(d.error||"PIN failed"));
   if(d.ok&&a.setupNeeded){_backend=true;await loadServerState(a)}return}catch(e){}}
 db.cfg.pinHash=v?await sha(v):"";save();alert(v?"PIN set for this browser.":"PIN removed.")};
$("#pinBtn").onclick=async()=>{const v=$("#pinInput").value.trim();
 if(window._serverAuth){try{const r=await fetch("/api/auth/login",{method:"POST",
   headers:{"Content-Type":"application/json"},body:JSON.stringify({pin:v})});
   if(r.ok){$("#gate").style.display="none";window._serverAuth=false;
    const a=await(await fetch("/api/auth/status")).json();await loadServerState(a);checkHealth();return}
   $("#pinMsg").textContent="Wrong PIN.";return}catch(e){}}
 if(await sha(v)===db.cfg.pinHash)$("#gate").style.display="none";
 else $("#pinMsg").textContent="Wrong PIN."};
if(db.cfg.pinHash)$("#gate").style.display="flex";
$("#yr").textContent=new Date().getFullYear();
render();checkHealth();initBackend();
