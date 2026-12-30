// FideTV WhatsApp Manager backend API (Cloudflare Pages Function + D1 binding DB).
// Routes: /api/state /api/sync /api/auth/* /api/contacts[/import] /api/groups /api/tags
// /api/campaigns /api/rules /api/templates /api/workflows /api/messages /api/inbox
// /api/queue[/action] /api/settings /api/send /api/send-template
import{json,now,normPhone,validPhone,sha256,ensureSchema,getSetting,setSetting,pinHash,authed,
 makeSession,contactOut,contactStmt,upsertContact,importContacts,logActivity,sendText,sendWhatsApp,storeMessage}from"../_lib/core.js";

const SEED_RULES=[
 {keys:"hello,hi,hey,good morning,good afternoon,good evening",reply:"Hello {name}! Welcome to FideTV. How can we help you today?"},
 {keys:"save,save my number,saved",reply:"Thank you {name}! Please reply with your full name so we save you correctly too."},
 {keys:"website,web design,build a website",reply:"Hello {name}! FideTV builds professional websites. Tell us about your business."},
 {keys:"live,stream,livestream,event",reply:"Hello {name}! We cover livestreams for events in Akwa Ibom. What is the event and date?"}];
const SEED_TPLS=[{name:"Save my number",text:"Hello {name}, this is FideTV. Please save this number, and reply with your full name."}];
const DEFAULT_CFG={ownNumber:"",bizName:"FideTV",dailyLimit:50,greetTpl:SEED_TPLS[0].text,greetedOn:"",greetedCount:0,wabaId:"",phoneId:"",verifyToken:""};
const DEFAULT_LEAD={title:"Save the FideTV number",sub:"Tap below, send the message, and save this number.",btn:"💬 Chat on WhatsApp",msg:"Hello FideTV, I have saved your number. My name is ",visits:0};

async function seed(db){
 const r=await db.prepare("SELECT COUNT(*) n FROM rules").first();
 if(!r.n)for(const x of SEED_RULES)await db.prepare("INSERT INTO rules(keys,reply) VALUES(?,?)").bind(x.keys,x.reply).run();
 const t=await db.prepare("SELECT COUNT(*) n FROM templates").first();
 if(!t.n)for(const x of SEED_TPLS)await db.prepare("INSERT INTO templates(name,text) VALUES(?,?)").bind(x.name,x.text).run()}
async function getState(db){
 await seed(db);
 const q=async s=>(await db.prepare(s).all()).results||[];
 const contacts=(await q("SELECT * FROM contacts ORDER BY added_at")).map(contactOut);
 const messages=await q("SELECT * FROM messages ORDER BY created_at DESC LIMIT 200");
 const byPhone=new Map(contacts.map(c=>[c.phone,c]));
 const nameOf=p=>{const c=byPhone.get(p);return c?(c.realName||c.displayName||c.savedName||("+"+p)):("+"+p)};
 return{contacts,
  rules:await q("SELECT keys,reply FROM rules ORDER BY id"),
  templates:await q("SELECT name,text FROM templates ORDER BY id"),
  workflows:(await q("SELECT * FROM workflows ORDER BY id")).map(w=>({name:w.name,trigger:w.trigger_text,cond:w.cond,action:w.action,value:w.value})),
  campaigns:(await q("SELECT * FROM campaigns ORDER BY created_at DESC")).map(c=>({id:c.id,name:c.name,message:c.message,audience:c.audience,group:c.group_name,when:c.when_at,sent:JSON.parse(c.sent||"[]"),createdAt:c.created_at})),
  inbox:messages.filter(m=>m.direction==="in").reverse().map(m=>({phone:m.phone,name:nameOf(m.phone),message:m.body,action:m.action,at:m.created_at})),
  messages:messages.reverse().map(m=>({phone:m.phone,direction:m.direction,body:m.body,status:m.status,action:m.action,at:m.created_at})),
  activity:(await q("SELECT type,at FROM activity ORDER BY at DESC LIMIT 2000")).reverse(),
  cfg:{...DEFAULT_CFG,...(await getSetting(db,"cfg",{}))},
  lead:{...DEFAULT_LEAD,...(await getSetting(db,"lead",{}))},
  checks:await getSetting(db,"checks",{})}}
async function putState(db,s){
 let savedContacts=0;
 if(Array.isArray(s.contacts)&&s.contacts.length){
  const stmts=s.contacts.map(c=>contactStmt(db,c)).filter(Boolean);
  for(let i=0;i<stmts.length;i+=100)await db.batch(stmts.slice(i,i+100));
  savedContacts=stmts.length}
 if(Array.isArray(s.rules)){await db.prepare("DELETE FROM rules").run();
  for(const r of s.rules)await db.prepare("INSERT INTO rules(keys,reply) VALUES(?,?)").bind(r.keys||"",r.reply||"").run()}
 if(Array.isArray(s.templates)){await db.prepare("DELETE FROM templates").run();
  for(const t of s.templates)await db.prepare("INSERT INTO templates(name,text) VALUES(?,?)").bind(t.name||"",t.text||"").run()}
 if(Array.isArray(s.workflows)){await db.prepare("DELETE FROM workflows").run();
  for(const w of s.workflows)await db.prepare("INSERT INTO workflows(name,trigger_text,cond,action,value) VALUES(?,?,?,?,?)")
   .bind(w.name||"",w.trigger||"",w.cond||"always",w.action||"reply",w.value||"").run()}
 if(Array.isArray(s.campaigns)){await db.prepare("DELETE FROM campaigns").run();
  for(const c of s.campaigns)await db.prepare("INSERT INTO campaigns(id,name,message,audience,group_name,when_at,sent,created_at) VALUES(?,?,?,?,?,?,?,?)")
   .bind(String(c.id||c.createdAt||now())+"-"+(c.name||""),c.name||"",c.message||"",c.audience||"opted-in",c.group||"",c.when||"",JSON.stringify(c.sent||[]),c.createdAt||now()).run()}
 if(s.cfg){const{pinHash:_drop,...cfg}=s.cfg;await setSetting(db,"cfg",cfg)}
 if(s.lead)await setSetting(db,"lead",s.lead);
 if(s.checks)await setSetting(db,"checks",s.checks);
 // Light return: echoing full state back made every sync a multi-MB response
 // once contacts reached five figures.
 return{savedContacts}}

export async function onRequest({request,env,params}){
 const db=env.DB;
 if(!db)return json({ok:false,error:"D1 binding DB not configured yet",dbConnected:false},503);
 await ensureSchema(db);
 const path=(params.path||[]).join("/");
 const method=request.method;
 const body=method==="GET"?{}:await request.json().catch(()=>({}));
 // --- auth ---
 if(path==="auth/status"){const a=await authed(request,db,env);
  return json({ok:true,authRequired:!a.setupNeeded,authenticated:a.ok,setupNeeded:a.setupNeeded})}
 if(path==="auth/setup"&&method==="POST"){
  if(await pinHash(db,env))return json({ok:false,error:"PIN already set — log in instead"},409);
  if(!body.pin||String(body.pin).length<4)return json({ok:false,error:"PIN must be at least 4 digits"},400);
  await setSetting(db,"pinHash",await sha256("pin:"+body.pin));
  return json({ok:true},200,{ "Set-Cookie":await makeSession(db)})}
 if(path==="auth/login"&&method==="POST"){
  const hash=await pinHash(db,env);
  if(!hash)return json({ok:false,error:"No PIN set yet — use setup",setupNeeded:true},409);
  if(await sha256("pin:"+body.pin)!==hash)return json({ok:false,error:"Wrong PIN"},401);
  return json({ok:true},200,{ "Set-Cookie":await makeSession(db)})}
 if(path==="auth/logout"&&method==="POST")
  return json({ok:true},200,{"Set-Cookie":"fidetv_wa_session=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0"});
 const a=await authed(request,db,env);
 if(!a.ok)return json({ok:false,error:"Login required",authRequired:true},401);
 if(path==="auth/pin"&&method==="POST"){
  if(env.ADMIN_PIN)return json({ok:false,error:"PIN is managed by ADMIN_PIN env secret"},400);
  await setSetting(db,"pinHash",body.pin?await sha256("pin:"+body.pin):"");
  return json({ok:true,pinSet:!!body.pin})}
 // --- state / sync / settings ---
 if(path==="state"&&method==="GET")return json({ok:true,dbConnected:true,state:await getState(db)});
 if((path==="state"||path==="sync")&&(method==="PUT"||method==="POST"))
  return json({ok:true,...await putState(db,body.state||body)});
 if(path==="state/clear"&&method==="POST"){
  await db.batch(["contacts","messages","campaigns","rules","templates","workflows","activity"]
   .map(t=>db.prepare("DELETE FROM "+t)));
  for(const k of["cfg","lead","checks"])await setSetting(db,k,k==="checks"?{}:{});
  await seed(db);return json({ok:true,cleared:true})}
 if(path==="settings"&&method==="GET"){const s=await getState(db);return json({ok:true,cfg:s.cfg,lead:s.lead,checks:s.checks})}
 if(path==="settings"&&(method==="PUT"||method==="POST")){
  if(body.cfg)await setSetting(db,"cfg",{...DEFAULT_CFG,...body.cfg});
  if(body.lead)await setSetting(db,"lead",body.lead);
  if(body.checks)await setSetting(db,"checks",body.checks);
  return json({ok:true})}
 // --- contacts CRUD/import, groups/tags ---
 if(path==="contacts"&&method==="GET"){
  const u=new URL(request.url),st=u.searchParams.get("status"),g=u.searchParams.get("group"),q=(u.searchParams.get("q")||"").toLowerCase();
  let rows=(await db.prepare("SELECT * FROM contacts ORDER BY added_at").all()).results.map(contactOut);
  if(st)rows=rows.filter(c=>c.status===st);if(g)rows=rows.filter(c=>c.group===g);
  if(q)rows=rows.filter(c=>(c.realName+c.displayName+c.savedName+c.phone+c.tags.join(" ")).toLowerCase().includes(q));
  return json({ok:true,contacts:rows,total:rows.length})}
 if(path==="contacts/import"&&method==="POST"){
  const r=await importContacts(db,body.contacts||[],
   {group:body.group||"",tags:body.tags||[]});
  if(body.log!==false)await logActivity(db,"import"); // sync chunks log once
  const total=(await db.prepare("SELECT COUNT(*) n FROM contacts").first())?.n??null;
  return json({ok:true,...r,total})}
 if(path==="contacts"&&method==="POST"){
  const phone=await upsertContact(db,body.contact||body);
  return phone?json({ok:true,phone}):json({ok:false,error:"Invalid phone"},400)}
 if(path.startsWith("contacts/")&&(method==="PUT"||method==="DELETE")){
  const phone=normPhone(decodeURIComponent(path.slice(9)));
  if(method==="DELETE"){await db.prepare("DELETE FROM contacts WHERE phone=?").bind(phone).run();return json({ok:true})}
  const ex=await db.prepare("SELECT * FROM contacts WHERE phone=?").bind(phone).first();
  if(!ex)return json({ok:false,error:"Not found"},404);
  await upsertContact(db,{...contactOut(ex),...body,phone});return json({ok:true})}
 if(path==="groups"||path==="tags"){
  const rows=(await db.prepare("SELECT * FROM contacts").all()).results.map(contactOut);
  const vals=path==="groups"?rows.map(c=>c.group).filter(Boolean):rows.flatMap(c=>c.tags);
  return json({ok:true,[path]:[...new Set(vals)].sort()})}
 // --- collections CRUD (campaigns/rules/templates/workflows) ---
 const coll={campaigns:"campaigns",rules:"rules",templates:"templates",workflows:"workflows"}[path];
 if(coll&&(method==="GET"||method==="PUT"||method==="POST")){
  if(method!=="GET")await putState(db,{[coll]:body[coll]||body.items||[]});
  const q=async sql=>(await db.prepare(sql).all()).results||[];
  const out=coll==="rules"?await q("SELECT keys,reply FROM rules ORDER BY id")
   :coll==="templates"?await q("SELECT name,text FROM templates ORDER BY id")
   :coll==="workflows"?(await q("SELECT * FROM workflows ORDER BY id"))
     .map(w=>({name:w.name,trigger:w.trigger_text,cond:w.cond,action:w.action,value:w.value}))
   :(await q("SELECT * FROM campaigns ORDER BY created_at DESC"))
     .map(c=>({id:c.id,name:c.name,message:c.message,audience:c.audience,group:c.group_name,when:c.when_at,sent:JSON.parse(c.sent||"[]"),createdAt:c.created_at}));
  return json({ok:true,[coll]:out})}
 // --- messages / inbox manual match ---
 if(path==="messages"&&method==="GET"){const s=await getState(db);return json({ok:true,messages:s.messages,inbox:s.inbox})}
 if(path==="inbox"&&method==="POST"){
  const phone=normPhone(body.phone),msg=String(body.message||"").trim();
  if(!validPhone(phone)||!msg)return json({ok:false,error:"Valid phone + message required"},400);
  let row=await db.prepare("SELECT * FROM contacts WHERE phone=?").bind(phone).first();
  let c=row?contactOut(row):{phone,savedName:"",displayName:"",realName:"",status:"replied",optedIn:false,group:"",tags:[],addedAt:now()};
  if(body.displayName)c.displayName=body.displayName;
  const low=msg.toLowerCase();let action="";
  const nameMatch=msg.match(/my name is\s+([A-Za-z][A-Za-z'’\- ]{1,60})/i);
  if(/\bstop\b|unsubscribe|remove me/.test(low)){c.status="opted-out";c.optedIn=false;action="Opted out (STOP)."}
  else if(/\bstart\b|subscribe/.test(low)){c.status="replied";c.optedIn=true;action="Opted in (START)."}
  else{c.status=c.realName?"confirmed":"replied";c.optedIn=true;action="Marked replied + opted in."}
  if(nameMatch&&c.status!=="opted-out"){c.realName=nameMatch[1].trim().replace(/[.!]+$/,"");c.status="confirmed";
   action+=" Real name captured: "+c.realName+"."}
  c.lastInboundAt=now();c.lastAction="inbox";await upsertContact(db,c);
  await storeMessage(db,{phone,direction:"in",body:msg,action});
  await logActivity(db,"inbox");
  const s=await getState(db);
  const rule=s.rules.find(r=>r.keys.split(",").some(k=>k.trim()&&low.includes(k.trim().toLowerCase())));
  const first=(c.realName||c.displayName||c.savedName||"friend").split(" ")[0];
  const reply=c.status==="opted-out"?"You have been removed and will not receive more messages from us. Thank you."
   :(rule?rule.reply:"Hello {name}! Thank you for messaging FideTV. How can we help you today?").replaceAll("{name}",first);
  return json({ok:true,contact:c,action,reply})}
 // --- greeting queue ---
 if(path==="queue"&&method==="GET"){const s=await getState(db);
  const today=new Date().toISOString().slice(0,10);
  const greeted=s.cfg.greetedOn===today?s.cfg.greetedCount:0;
  const left=Math.max(0,(s.cfg.dailyLimit||50)-greeted);
  return json({ok:true,greetedToday:greeted,left,queue:s.contacts.filter(c=>c.status==="pending").slice(0,left)})}
 if(path==="queue/action"&&method==="POST"){
  const phone=normPhone(body.phone);
  const row=await db.prepare("SELECT * FROM contacts WHERE phone=?").bind(phone).first();
  if(!row)return json({ok:false,error:"Not found"},404);
  const c=contactOut(row);const s=await getState(db);
  if(body.action==="greet"){c.status="greeted";c.lastAction="greeted";
   const today=new Date().toISOString().slice(0,10);
   if(s.cfg.greetedOn!==today){s.cfg.greetedOn=today;s.cfg.greetedCount=0}
   s.cfg.greetedCount++;await setSetting(db,"cfg",s.cfg);await logActivity(db,"greet")}
  else if(body.action==="skip"){c.status="skipped"}
  else return json({ok:false,error:"action must be greet|skip"},400);
  await upsertContact(db,c);return json({ok:true,contact:c})}
 // --- official API send (service window / template, opted-in only) ---
 if(path==="send"&&method==="POST"){
  const phone=normPhone(body.phone);
  const row=await db.prepare("SELECT * FROM contacts WHERE phone=?").bind(phone).first();
  if(row&&row.status==="opted-out")return json({ok:false,error:"Contact opted out (STOP)"},403);
  const lastIn=row?.last_inbound_at||0;
  if(now()-lastIn>24*3600e3)return json({ok:false,
   error:"Outside 24-hour service window — use an approved template (send-template) or one-tap wa.me"},403);
  const r=await sendText(env,phone,String(body.text||""));
  if(r.ok){await storeMessage(db,{waId:r.id,phone,direction:"out",body:body.text,status:"sent"});
   await logActivity(db,"send")}
  return json(r,r.ok?200:502)}
 if(path==="send-template"&&method==="POST"){
  const phone=normPhone(body.phone);
  const row=await db.prepare("SELECT * FROM contacts WHERE phone=?").bind(phone).first();
  if(!row||!row.opted_in||row.status==="opted-out")
   return json({ok:false,error:"Templates only to opted-in contacts"},403);
  const params=(body.params||[]).map(p=>({type:"text",text:String(p)}));
  const r=await sendWhatsApp(env,{to:phone,type:"template",template:{
   name:body.template,language:{code:body.language||"en"},
   ...(params.length?{components:[{type:"body",parameters:params}]}:{})}});
  if(r.ok){await storeMessage(db,{waId:r.id,phone,direction:"out",body:"[template] "+body.template,status:"sent"});
   await logActivity(db,"template")}
  return json(r,r.ok?200:502)}
 return json({ok:false,error:"Unknown API route: /api/"+path},404)}
