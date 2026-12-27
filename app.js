"use strict";
/* FideTV WhatsApp Manager — original code by FideTV Media Studio.
   Local-first: all data stays in this browser. No unofficial WhatsApp
   automation, no bulk blasting, no access token in the frontend. */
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
 {name:"Welcome",text:"Welcome to FideTV, {name}! Reply with what you need — website, livestream, or media coverage."}];
let db;
try{db=JSON.parse(localStorage.getItem(KEY))||null}catch(e){db=null}
if(!db||!db.contacts)db={contacts:[],rules:seedRules,templates:seedTpls,inbox:[],
 cfg:{ownNumber:"",dailyLimit:50,greetTpl:seedTpls[0].text,greetedOn:"",greetedCount:0,wabaId:"",phoneId:"",verifyToken:"",pinHash:""}};
const save=()=>localStorage.setItem(KEY,JSON.stringify(db));
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function normPhone(raw){
 let d=String(raw||"").replace(/[^\d]/g,"");
 if(d.startsWith("00"))d=d.slice(2);
 if(d.startsWith("0")&&d.length===11)d="234"+d.slice(1);
 if(d.length===10&&/^[789]/.test(d))d="234"+d;
 return d;
}
const validPhone=d=>/^234[789]\d{9}$/.test(d)||/^\d{10,15}$/.test(d);
const displayName=c=>c.realName||c.displayName||c.savedName||c.phone;
const fill=(t,c)=>String(t||"").replaceAll("{name}",(displayName(c)||"friend").split(" ")[0]);
const waLink=(phone,text)=>"https://wa.me/"+phone+"?text="+encodeURIComponent(text);
function addContacts(list){
 let added=0,dup=0,bad=0;const seen=new Set(db.contacts.map(c=>c.phone));
 for(const item of list){
  const phone=normPhone(item.phone);
  if(!validPhone(phone)){bad++;continue}
  if(seen.has(phone)){dup++;continue}
  seen.add(phone);
  db.contacts.push({phone,savedName:(item.name||"").trim(),displayName:"",realName:"",
   status:"pending",optedIn:false,addedAt:Date.now(),lastAction:""});
  added++;
 }
 save();render();
 return{added,dup,bad};
}
function parsePaste(text){
 return text.split(/\r?\n/).map(l=>l.trim()).filter(Boolean).map(l=>{
  const m=l.match(/^(.*?)[,;\t]?\s*(\+?[\d\s\-()]{7,})$/);
  return m?{name:m[1].replace(/[,;\t]+$/,"").trim(),phone:m[2]}:{name:"",phone:l};
 });
}
function parseVcf(text){
 const out=[];let name="";
 for(const line of text.split(/\r?\n/)){
  if(/^FN[:;]/i.test(line))name=line.replace(/^FN[^:]*:/i,"").trim();
  if(/^TEL[:;]/i.test(line)){out.push({name,phone:line.replace(/^TEL[^:]*:/i,"").trim()});name=""}
 }
 return out;
}
function parseCsv(text){
 const lines=text.split(/\r?\n/).filter(l=>l.trim());if(!lines.length)return[];
 const head=lines[0].toLowerCase();
 const hasHead=/name|phone|number|tel/.test(head);
 const cols=head.split(",").map(h=>h.trim());
 const ni=cols.findIndex(h=>/name/.test(h)),pi=cols.findIndex(h=>/phone|number|tel|mobile/.test(h));
 return lines.slice(hasHead?1:0).map(l=>{
  const p=l.split(",").map(x=>x.replace(/^"|"$/g,"").trim());
  if(hasHead&&pi>=0)return{name:ni>=0?p[ni]:"",phone:p[pi]};
  const phone=p.find(x=>/[\d]{7,}/.test(x))||"";const name=p.find(x=>x!==phone)||"";
  return{name,phone};
 });
}
function download(name,content,type){
 const a=document.createElement("a");
 a.href=URL.createObjectURL(new Blob([content],{type}));a.download=name;a.click();
 setTimeout(()=>URL.revokeObjectURL(a.href),2000);
}
/* ---------- tabs ---------- */
const tabs=[["dashboard","Dashboard"],["contacts","Contacts"],["queue","Greeting Queue"],
 ["inbox","Inbox"],["rules","Rules & Templates"],["broadcast","Broadcast"],["api","Official API"],["settings","Settings"]];
$("#tabs").innerHTML=tabs.map(([id,label],i)=>`<button data-tab="${id}" class="${i===0?"on":""}">${label}</button>`).join("");
$("#tabs").addEventListener("click",e=>{
 const b=e.target.closest("button[data-tab]");if(!b)return;
 document.querySelectorAll("#tabs button").forEach(x=>x.classList.toggle("on",x===b));
 document.querySelectorAll("main section").forEach(s=>s.classList.toggle("on",s.id==="tab-"+b.dataset.tab));
 render();
});
document.querySelector("#tab-dashboard").classList.add("on");
/* ---------- render ---------- */
function stats(){
 const c=db.contacts,n=s=>c.filter(x=>x.status===s).length;
 return[["Total contacts",c.length],["Pending",n("pending")],["Greeted",n("greeted")],
 ["Replied",n("replied")],["Confirmed real names",c.filter(x=>x.realName).length],
 ["Opted out",n("opted-out")],["Broadcast-ready (opted in)",c.filter(x=>x.optedIn&&x.status!=="opted-out").length],
 ["Inbox messages",db.inbox.length]];
}
function render(){
 const st=stats();
 $("#stats").innerHTML=st.map(([l,v])=>`<div class="card stat"><b>${v}</b><span>${l}</span></div>`).join("");
 $("#hdrStats").textContent=db.contacts.length+" contacts · "+db.contacts.filter(c=>c.realName).length+" real names";
 renderContacts();renderQueue();renderInbox();renderRules();renderBroadcast();renderCfg();
}
function renderContacts(){
 const q=($("#search").value||"").toLowerCase(),f=$("#filterStatus").value;
 const rows=db.contacts.filter(c=>(!f||c.status===f)&&
   (!q||displayName(c).toLowerCase().includes(q)||c.phone.includes(q)));
 $("#contactRows").innerHTML=rows.slice(0,300).map(c=>`<tr>
  <td><b>${esc(displayName(c))}</b>${c.realName?` <span class="pill">real name</span>`:""}
  ${c.savedName&&c.savedName!==displayName(c)?`<div class="mut">saved as ${esc(c.savedName)}</div>`:""}</td>
  <td>+${esc(c.phone)}</td>
  <td><span class="pill ${c.status==="opted-out"?"bad":c.status==="pending"?"warn":""}">${esc(c.status)}</span></td>
  <td><button class="btn small alt" data-act="name" data-p="${c.phone}">Real name</button>
  <button class="btn small alt" data-act="opt" data-p="${c.phone}">${c.status==="opted-out"?"Opt in":"Opt out"}</button>
  <button class="btn small danger" data-act="del" data-p="${c.phone}">Delete</button></td></tr>`).join("")
  ||`<tr><td colspan="4" class="mut">No contacts yet — import above.</td></tr>`;
 $("#contactCount").textContent="Showing "+Math.min(rows.length,300)+" of "+rows.length+" matching ("+db.contacts.length+" total)";
}
function greetedToday(){return db.cfg.greetedOn===today()?db.cfg.greetedCount:0}
function renderQueue(){
 $("#greetTpl").value=db.cfg.greetTpl;$("#dailyLimit").value=db.cfg.dailyLimit;
 $("#greetedToday").value=greetedToday()+" / "+db.cfg.dailyLimit;
 const left=Math.max(0,db.cfg.dailyLimit-greetedToday());
 const next=db.contacts.filter(c=>c.status==="pending").slice(0,Math.max(left,0)||0);
 $("#queueList").innerHTML=left===0?`<p class="notice ok">Daily limit reached. Come back tomorrow — gradual is safe.</p>`
  :next.length?next.map(c=>`<div class="row" style="border-bottom:1px solid var(--line);padding:8px 0">
    <div><b>${esc(displayName(c))}</b><div class="mut">+${esc(c.phone)}</div></div>
    <a class="btn small" target="_blank" rel="noopener" href="${waLink(c.phone,fill(db.cfg.greetTpl,c))}" data-greet="${c.phone}">Open in WhatsApp</a>
    <button class="btn small alt" data-skip="${c.phone}">Skip</button></div>`).join("")
  :`<p class="mut">Queue empty. Import contacts to begin.</p>`;
}
function renderInbox(){
 $("#inboxLog").innerHTML=db.inbox.slice(-20).reverse().map(m=>`<div style="border-bottom:1px solid var(--line);padding:8px 0">
  <b>${esc(m.name||("+"+m.phone))}</b> <span class="mut">${new Date(m.at).toLocaleString()}</span>
  <div>${esc(m.message)}</div><div class="mut">${esc(m.action)}</div></div>`).join("")
  ||`<p class="mut">Nothing yet.</p>`;
}
function renderRules(){
 $("#ruleList").innerHTML=db.rules.map((r,i)=>`<div class="row" style="border-bottom:1px solid var(--line);padding:8px 0">
  <div><b>${esc(r.keys)}</b><div class="mut">${esc(r.reply)}</div></div>
  <button class="btn small danger" data-delrule="${i}">Delete</button></div>`).join("");
 $("#tplList").innerHTML=db.templates.map((t,i)=>`<div class="row" style="border-bottom:1px solid var(--line);padding:8px 0">
  <div><b>${esc(t.name)}</b><div class="mut">${esc(t.text)}</div>
  <button class="btn small alt" data-usetpl="${i}">Use as greeting</button></div>
  <button class="btn small danger" data-deltpl="${i}">Delete</button></div>`).join("");
}
function renderBroadcast(){
 const ready=db.contacts.filter(c=>c.optedIn&&c.status!=="opted-out");
 const lists=[];for(let i=0;i<ready.length;i+=256)lists.push(ready.slice(i,i+256));
 $("#broadcastPlan").innerHTML=ready.length
  ?`<p><b>${ready.length}</b> opted-in contacts &rarr; <b>${lists.length}</b> broadcast list(s) of up to 256.</p>`+
   lists.map((l,i)=>`<div class="row"><div>List ${i+1}: ${l.length} people</div>
   <button class="btn small alt" data-bclist="${i}">Download numbers</button></div>`).join("")
  :`<p class="mut">No opted-in contacts yet. People become broadcast-ready when they reply and confirm (Inbox tab), and only reach broadcast lists after saving your number.</p>`;
 window._bcLists=lists;
}
function renderCfg(){
 $("#ownNumber").value=db.cfg.ownNumber||"";
 $("#saveLink").value=db.cfg.ownNumber?waLink(normPhone(db.cfg.ownNumber),"Hello FideTV, I have saved your number. My name is "):"Add your number above first";
 $("#wabaId").value=db.cfg.wabaId||"";$("#phoneId").value=db.cfg.phoneId||"";
 $("#verifyToken").value=db.cfg.verifyToken||"";
 $("#webhookUrl").value=location.origin+"/api/webhook";
 const n=Number($("#costN").value||0);$("#costOut").value="$"+(n*0.0516).toFixed(2);
}
/* ---------- actions ---------- */
$("#importPaste").onclick=()=>{
 const r=addContacts(parsePaste($("#pasteBox").value));
 $("#importMsg").textContent=`Added ${r.added}, duplicates skipped ${r.dup}, invalid ${r.bad}.`;
 $("#pasteBox").value="";
};
$("#fileInput").onchange=e=>{
 const f=e.target.files[0];if(!f)return;
 f.text().then(t=>{
  const list=/\.vcf$/i.test(f.name)||/^BEGIN:VCARD/m.test(t)?parseVcf(t):parseCsv(t);
  const r=addContacts(list);
  $("#importMsg").textContent=`${f.name}: added ${r.added}, duplicates skipped ${r.dup}, invalid ${r.bad}.`;
 });
};
$("#search").oninput=renderContacts;$("#filterStatus").onchange=renderContacts;
document.addEventListener("click",e=>{
 const g=e.target.closest("[data-greet]");
 if(g){const c=db.contacts.find(x=>x.phone===g.dataset.greet);
  if(c){c.status="greeted";c.lastAction="greeted "+today();
   if(db.cfg.greetedOn!==today()){db.cfg.greetedOn=today();db.cfg.greetedCount=0}
   db.cfg.greetedCount++;save();setTimeout(render,300)}return}
 const sk=e.target.closest("[data-skip]");
 if(sk){const c=db.contacts.find(x=>x.phone===sk.dataset.skip);if(c){c.status="skipped";save();render()}return}
 const b=e.target.closest("[data-act]");
 if(b){const c=db.contacts.find(x=>x.phone===b.dataset.p);if(!c)return;
  if(b.dataset.act==="name"){const v=prompt("Confirmed real name for +"+c.phone,c.realName||"");
   if(v!==null){c.realName=v.trim();if(c.realName&&c.status!=="opted-out")c.status="confirmed";save();render()}}
  if(b.dataset.act==="opt"){c.status=c.status==="opted-out"?"pending":"opted-out";c.optedIn=c.status!=="opted-out"&&c.optedIn;save();render()}
  if(b.dataset.act==="del"&&confirm("Delete +"+c.phone+"?")){db.contacts=db.contacts.filter(x=>x.phone!==c.phone);save();render()}
  return}
 const dr=e.target.closest("[data-delrule]");if(dr){db.rules.splice(+dr.dataset.delrule,1);save();render();return}
 const dt=e.target.closest("[data-deltpl]");if(dt){db.templates.splice(+dt.dataset.deltpl,1);save();render();return}
 const ut=e.target.closest("[data-usetpl]");if(ut){db.cfg.greetTpl=db.templates[+ut.dataset.usetpl].text;save();render();
  document.querySelector('[data-tab="queue"]').click();return}
 const bc=e.target.closest("[data-bclist]");
 if(bc){download("broadcast-list-"+(+bc.dataset.bclist+1)+".csv",
  "name,phone\n"+window._bcLists[+bc.dataset.bclist].map(c=>`"${displayName(c)}",+${c.phone}`).join("\n"),"text/csv")}
});
$("#exportCsv").onclick=()=>download("fidetv-contacts.csv",
 "saved_name,display_name,real_name,phone,status,opted_in\n"+db.contacts.map(c=>
 [c.savedName,c.displayName,c.realName,"+"+c.phone,c.status,c.optedIn].map(x=>`"${String(x??"").replaceAll('"','""')}"`).join(",")).join("\n"),"text/csv");
$("#exportVcf").onclick=()=>download("fidetv-real-names.vcf",
 db.contacts.map(c=>"BEGIN:VCARD\nVERSION:3.0\nFN:"+(c.realName?("FideTV - "+c.realName):displayName(c))+
 "\nTEL;TYPE=CELL:+"+c.phone+"\nEND:VCARD").join("\n"),"text/vcard");
$("#clearAll").onclick=()=>{if(confirm("Delete ALL local manager data in this browser? Export first if unsure.")){
 localStorage.removeItem(KEY);location.reload()}};
$("#saveQueueCfg").onclick=()=>{db.cfg.greetTpl=$("#greetTpl").value;
 db.cfg.dailyLimit=Math.max(1,Math.min(500,Number($("#dailyLimit").value)||50));save();render()};
$("#matchBtn").onclick=()=>{
 const phone=normPhone($("#inPhone").value),msg=$("#inMsg").value.trim();
 if(!validPhone(phone)||!msg){$("#matchResult").innerHTML=`<p class="notice">Enter a valid phone and their message.</p>`;return}
 let c=db.contacts.find(x=>x.phone===phone);
 if(!c){c={phone,savedName:"",displayName:"",realName:"",status:"replied",optedIn:false,addedAt:Date.now(),lastAction:""};
  db.contacts.push(c)}
 if($("#inDisplay").value.trim())c.displayName=$("#inDisplay").value.trim();
 const low=msg.toLowerCase();let action="",reply="";
 const nameMatch=msg.match(/my name is\s+([A-Za-z][A-Za-z'’\- ]{1,60})/i);
 if(/\bstop\b|unsubscribe|remove me/.test(low)){c.status="opted-out";c.optedIn=false;action="Opted out (STOP). Never queue again."}
 else if(/\bstart\b|subscribe/.test(low)){c.status="replied";c.optedIn=true;action="Opted in (START)."}
 else{c.status=c.realName?"confirmed":"replied";c.optedIn=true;action="Marked replied + opted in."}
 if(nameMatch&&c.status!=="opted-out"){c.realName=nameMatch[1].trim().replace(/[.!]+$/,"");c.status="confirmed";
  action+=" Real name captured: "+c.realName+"."}
 const rule=db.rules.find(r=>r.keys.split(",").some(k=>k.trim()&&low.includes(k.trim().toLowerCase())));
 reply=rule?fill(rule.reply,c):fill("Hello {name}! Thank you for messaging FideTV. How can we help you today?",c);
 if(c.status==="opted-out")reply=fill("You have been removed and will not receive more messages from us. Thank you.",c);
 c.lastAction="inbox "+today();
 db.inbox.push({phone,name:displayName(c),message:msg,action,at:Date.now()});
 save();render();
 $("#matchResult").innerHTML=`<div class="notice ok"><b>${esc(displayName(c))}</b> (+${esc(phone)}) — ${esc(action)}
  <p><b>Prepared reply:</b> ${esc(reply)}</p>
  <a class="btn small" target="_blank" rel="noopener" href="${waLink(phone,reply)}">Send reply in WhatsApp</a></div>`;
};
$("#addRule").onclick=()=>{const keys=$("#ruleKeys").value.trim(),reply=$("#ruleReply").value.trim();
 if(!keys||!reply)return;db.rules.push({keys,reply});save();render();$("#ruleKeys").value="";$("#ruleReply").value=""};
$("#addTpl").onclick=()=>{const name=$("#tplName").value.trim(),text=$("#tplText").value.trim();
 if(!name||!text)return;db.templates.push({name,text});save();render();$("#tplName").value="";$("#tplText").value=""};
$("#genToken").onclick=()=>{const a=new Uint8Array(24);crypto.getRandomValues(a);
 db.cfg.verifyToken="fidetv_"+[...a].map(x=>x.toString(16).padStart(2,"0")).join("");save();renderCfg();
 $("#apiMsg").textContent="Generated. Save this same value as WHATSAPP_VERIFY_TOKEN secret in Cloudflare Pages."};
$("#saveApi").onclick=()=>{db.cfg.wabaId=$("#wabaId").value.trim();db.cfg.phoneId=$("#phoneId").value.trim();
 save();$("#apiMsg").textContent="Saved IDs locally. Access token stays server-side only."};
$("#costN").oninput=renderCfg;
$("#saveSettings").onclick=()=>{db.cfg.ownNumber=$("#ownNumber").value.trim();save();renderCfg()};
async function sha(t){const b=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(t));
 return[...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join("")}
$("#setPin").onclick=async()=>{const v=$("#newPin").value.trim();
 db.cfg.pinHash=v?await sha(v):"";save();alert(v?"PIN set for this browser.":"PIN removed.")};
$("#pinBtn").onclick=async()=>{
 if(await sha($("#pinInput").value.trim())===db.cfg.pinHash)$("#gate").style.display="none";
 else $("#pinMsg").textContent="Wrong PIN."};
if(db.cfg.pinHash)$("#gate").style.display="flex";
$("#yr").textContent=new Date().getFullYear();
render();
