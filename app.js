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
db.contacts.forEach(c=>{c.group=c.group||"";c.tags=c.tags||[]});
const save=()=>{localStorage.setItem(KEY,JSON.stringify(db));scheduleSync()};
/* Backend sync: D1 via /api/state when available; localStorage = offline cache/fallback. */
let _syncTimer=null,_backend=false,_syncing=false;
function scheduleSync(){if(!_backend)return;clearTimeout(_syncTimer);
 _syncTimer=setTimeout(syncToServer,800)}
async function syncToServer(){if(!_backend||_syncing)return;_syncing=true;
 try{const{pinHash:_d,...cfg}=db.cfg;
  await fetch("/api/state",{method:"PUT",headers:{"Content-Type":"application/json"},
   body:JSON.stringify({state:{...db,cfg}})})}catch(e){/* offline: local cache kept */}
 _syncing=false}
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
 const serverEmpty=!state.contacts.length&&!state.campaigns.length;
 const localHas=db.contacts.length||db.campaigns.length;
 if(serverEmpty&&localHas){await syncToServer();
  $("#connBox").innerHTML='<span class="dot ok"></span>Backend connected — local data migrated to D1';return}
 const keepPin=db.cfg.pinHash;
 db={...db,...state,cfg:{...db.cfg,...state.cfg,pinHash:keepPin}};
 localStorage.setItem(KEY,JSON.stringify(db));render();
 $("#connBox").innerHTML='<span class="dot ok"></span>Backend connected (Cloudflare D1)'}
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
function addContacts(list,group,tags){
 let added=0,dup=0,bad=0;const seen=new Set(db.contacts.map(c=>c.phone));
 for(const item of list){const phone=normPhone(item.phone);
  if(!validPhone(phone)){bad++;continue}
  if(seen.has(phone)){dup++;
   const ex=db.contacts.find(c=>c.phone===phone);
   if(ex){if(group&&!ex.group)ex.group=group;(tags||[]).forEach(t=>{if(!ex.tags.includes(t))ex.tags.push(t)})}
   continue}
  seen.add(phone);
  db.contacts.push({phone,savedName:(item.name||"").trim(),displayName:"",realName:"",
   status:"pending",optedIn:false,group:group||"",tags:tags||[],addedAt:Date.now(),lastAction:""});
  added++}
 save();render();return{added,dup,bad}}
function parsePaste(text){return text.split(/\r?\n/).map(l=>l.trim()).filter(Boolean).map(l=>{
 const m=l.match(/^(.*?)[,;\t]?\s*(\+?[\d\s\-()]{7,})$/);
 return m?{name:m[1].replace(/[,;\t]+$/,"").trim(),phone:m[2]}:{name:"",phone:l}})}
function parseVcf(text){const out=[];let name="";
 for(const line of text.split(/\r?\n/)){
  if(/^FN[:;]/i.test(line))name=line.replace(/^FN[^:]*:/i,"").trim();
  if(/^TEL[:;]/i.test(line)){out.push({name,phone:line.replace(/^TEL[^:]*:/i,"").trim()});name=""}}
 return out}
function parseCsv(text){const lines=text.split(/\r?\n/).filter(l=>l.trim());if(!lines.length)return[];
 const head=lines[0].toLowerCase(),hasHead=/name|phone|number|tel/.test(head);
 const cols=head.split(",").map(h=>h.trim());
 const ni=cols.findIndex(h=>/name/.test(h)),pi=cols.findIndex(h=>/phone|number|tel|mobile/.test(h));
 return lines.slice(hasHead?1:0).map(l=>{const p=l.split(",").map(x=>x.replace(/^"|"$/g,"").trim());
  if(hasHead&&pi>=0)return{name:ni>=0?p[ni]:"",phone:p[pi]};
  const phone=p.find(x=>/[\d]{7,}/.test(x))||"";return{name:p.find(x=>x!==phone)||"",phone}})}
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
function showTab(id){document.querySelectorAll("#tabs button").forEach(x=>x.classList.toggle("on",x.dataset.tab===id));
 document.querySelectorAll("main section").forEach(s=>s.classList.toggle("on",s.id==="tab-"+id));
 $("#pageTitle").textContent=(tabs.find(t=>t[0]===id)||[])[2]||id;render()}
$("#tabs").addEventListener("click",e=>{const b=e.target.closest("button[data-tab]");if(b)showTab(b.dataset.tab)});
document.querySelector("#tab-dashboard").classList.add("on");
/* ---------- shared stats ---------- */
const nStatus=s=>db.contacts.filter(c=>c.status===s).length;
const optedIn=()=>db.contacts.filter(c=>c.optedIn&&c.status!=="opted-out");
function stats(){const c=db.contacts;return[
 ["Total contacts",c.length],["Pending greeting",nStatus("pending")],["Greeted",nStatus("greeted")],
 ["Replied",nStatus("replied")],["Confirmed real names",c.filter(x=>x.realName).length],
 ["Opted in",optedIn().length],["Opted out",nStatus("opted-out")],
 ["Campaigns",db.campaigns.length],["Auto-reply rules",db.rules.length],["Inbox messages",db.inbox.length]]}
function greetedToday(){return db.cfg.greetedOn===today()?db.cfg.greetedCount:0}
/* ---------- render ---------- */
function render(){
 $("#stats").innerHTML=stats().map(([l,v])=>`<div class="card stat"><b>${v}</b><span>${l}</span></div>`).join("");
 $("#hdrStats").textContent=db.contacts.length+" contacts · "+db.contacts.filter(c=>c.realName).length+
  " real names · "+optedIn().length+" opted in · greeted today "+greetedToday()+"/"+db.cfg.dailyLimit;
 renderChart();renderOnboard();renderRecent();renderConnect();renderContacts();renderQueue();
 renderInbox();renderCampaigns();renderRules();renderWorkflows();renderLead();renderAnalytics();
 renderIntegrations();renderCfg()}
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
function renderContacts(){
 const q=($("#search").value||"").toLowerCase(),f=$("#filterStatus").value,g=$("#filterGroup").value;
 $("#filterGroup").innerHTML=`<option value="">All groups</option>`+groups().map(x=>
  `<option ${x===g?"selected":""}>${esc(x)}</option>`).join("");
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
 const next=db.contacts.filter(c=>c.status==="pending").slice(0,left);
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
$("#importPaste").onclick=()=>{const m=importMeta();
 const r=addContacts(parsePaste($("#pasteBox").value),m.group,m.tags);
 $("#importMsg").textContent=`Added ${r.added}, duplicates skipped ${r.dup}, invalid ${r.bad}.`;$("#pasteBox").value=""};
$("#fileInput").onchange=e=>{const f=e.target.files[0];if(!f)return;const m=importMeta();
 f.text().then(t=>{const list=/\.vcf$/i.test(f.name)||/^BEGIN:VCARD/m.test(t)?parseVcf(t):parseCsv(t);
  const r=addContacts(list,m.group,m.tags);
  $("#importMsg").textContent=`${f.name}: added ${r.added}, duplicates skipped ${r.dup}, invalid ${r.bad}.`})};
$("#search").oninput=renderContacts;$("#filterStatus").onchange=renderContacts;$("#filterGroup").onchange=renderContacts;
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
  if(b.dataset.act==="del"&&confirm("Delete +"+c.phone+"?")){db.contacts=db.contacts.filter(x=>x.phone!==c.phone);save();render()}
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
const clearAll=()=>{if(confirm("Delete ALL local manager data in this browser? Export a backup first if unsure.")){
 localStorage.removeItem(KEY);location.reload()}};
$("#clearAll").onclick=clearAll;$("#clearAll2").onclick=clearAll;
const backup=()=>download("fidetv-whatsapp-manager-backup.json",JSON.stringify(db,null,1),"application/json");
$("#exportBackup").onclick=backup;$("#exportBackup2").onclick=backup;
$("#restoreFile").onchange=e=>{const f=e.target.files[0];if(!f)return;
 f.text().then(t=>{try{const data=JSON.parse(t);if(!data.contacts)throw 0;
  if(confirm("Restore backup with "+data.contacts.length+" contacts? This replaces current local data.")){
   localStorage.setItem(KEY,JSON.stringify(data));location.reload()}}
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
