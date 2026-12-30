// Shared backend helpers. Secrets only from env; DB = D1 binding.
export const json=(d,s=200,h={})=>new Response(JSON.stringify(d),{status:s,headers:{"Content-Type":"application/json",...h}});
export const now=()=>Date.now();
export function normPhone(raw){let d=String(raw||"").replace(/[^\d]/g,"");
 if(d.startsWith("00"))d=d.slice(2);
 if(d.startsWith("0")&&d.length===11)d="234"+d.slice(1);
 if(d.length===10&&/^[789]/.test(d))d="234"+d;return d}
export const validPhone=d=>/^234[789]\d{9}$/.test(d)||/^\d{10,15}$/.test(d);
const enc=new TextEncoder();
export async function sha256(t){const b=await crypto.subtle.digest("SHA-256",enc.encode(t));
 return[...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join("")}
export const randToken=()=>{const a=new Uint8Array(32);crypto.getRandomValues(a);
 return[...a].map(x=>x.toString(16).padStart(2,"0")).join("")};
const _schemaReady=new WeakSet();
export async function ensureSchema(db){
 if(!db)return false;
 // Memoized per isolate: re-running 9 CREATEs on every request made each
 // 250-contact sync chunk pay a full extra D1 round-trip.
 if(_schemaReady.has(db))return true;
 await db.batch([
  db.prepare("CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)"),
  db.prepare("CREATE TABLE IF NOT EXISTS contacts (phone TEXT PRIMARY KEY, saved_name TEXT DEFAULT '', display_name TEXT DEFAULT '', real_name TEXT DEFAULT '', status TEXT DEFAULT 'pending', opted_in INTEGER DEFAULT 0, group_name TEXT DEFAULT '', tags TEXT DEFAULT '[]', added_at INTEGER, last_action TEXT DEFAULT '', last_inbound_at INTEGER DEFAULT 0, updated_at INTEGER DEFAULT 0)"),
  db.prepare("CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY AUTOINCREMENT, wa_id TEXT UNIQUE, phone TEXT NOT NULL, direction TEXT NOT NULL, body TEXT DEFAULT '', status TEXT DEFAULT '', action TEXT DEFAULT '', created_at INTEGER NOT NULL)"),
  db.prepare("CREATE TABLE IF NOT EXISTS campaigns (id TEXT PRIMARY KEY, name TEXT, message TEXT, audience TEXT DEFAULT 'opted-in', group_name TEXT DEFAULT '', when_at TEXT DEFAULT '', sent TEXT DEFAULT '[]', created_at INTEGER)"),
  db.prepare("CREATE TABLE IF NOT EXISTS rules (id INTEGER PRIMARY KEY AUTOINCREMENT, keys TEXT, reply TEXT)"),
  db.prepare("CREATE TABLE IF NOT EXISTS templates (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, text TEXT)"),
  db.prepare("CREATE TABLE IF NOT EXISTS workflows (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, trigger_text TEXT, cond TEXT DEFAULT 'always', action TEXT DEFAULT 'reply', value TEXT DEFAULT '')"),
  db.prepare("CREATE TABLE IF NOT EXISTS activity (id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT, at INTEGER)"),
  db.prepare("CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL)")]);
 _schemaReady.add(db);return true}
export async function getSetting(db,k,fb=null){const r=await db.prepare("SELECT value FROM settings WHERE key=?").bind(k).first();
 if(!r)return fb;try{return JSON.parse(r.value)}catch{return r.value}}
export async function setSetting(db,k,v){await db.prepare(
 "INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
 .bind(k,JSON.stringify(v)).run()}
export async function pinHash(db,env){return env.ADMIN_PIN?await sha256("pin:"+env.ADMIN_PIN):await getSetting(db,"pinHash","")}
export async function authed(request,db,env){
 const hash=await pinHash(db,env);if(!hash)return{ok:true,setupNeeded:true};
 const cookie=request.headers.get("cookie")||"";
 const m=cookie.match(/fidetv_wa_session=([a-f0-9]{64})/);if(!m)return{ok:false};
 const row=await db.prepare("SELECT expires_at FROM sessions WHERE token_hash=?").bind(await sha256(m[1])).first();
 return{ok:!!row&&row.expires_at>now(),setupNeeded:false}}
export async function makeSession(db){const t=randToken();
 await db.prepare("INSERT INTO sessions(token_hash,expires_at) VALUES(?,?)").bind(await sha256(t),now()+30*864e5).run();
 return `fidetv_wa_session=${t}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${30*86400}`}
export const contactOut=r=>({phone:r.phone,savedName:r.saved_name||"",displayName:r.display_name||"",
 realName:r.real_name||"",status:r.status||"pending",optedIn:!!r.opted_in,group:r.group_name||"",
 tags:JSON.parse(r.tags||"[]"),addedAt:r.added_at||0,lastAction:r.last_action||"",
 lastInboundAt:r.last_inbound_at||0,updatedAt:r.updated_at||0});
export function contactStmt(db,c){
 const phone=normPhone(c.phone);if(!validPhone(phone))return null;
 return db.prepare(`INSERT INTO contacts(phone,saved_name,display_name,real_name,status,opted_in,group_name,tags,added_at,last_action,last_inbound_at,updated_at)
  VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(phone) DO UPDATE SET
  saved_name=CASE WHEN excluded.saved_name<>'' THEN excluded.saved_name ELSE contacts.saved_name END,
  display_name=CASE WHEN excluded.display_name<>'' THEN excluded.display_name ELSE contacts.display_name END,
  real_name=CASE WHEN excluded.real_name<>'' THEN excluded.real_name ELSE contacts.real_name END,
  status=excluded.status,opted_in=excluded.opted_in,group_name=excluded.group_name,
  tags=excluded.tags,last_action=excluded.last_action,
  last_inbound_at=MAX(contacts.last_inbound_at,excluded.last_inbound_at),updated_at=excluded.updated_at`)
 .bind(phone,c.savedName||c.name||"",c.displayName||"",c.realName||"",c.status||"pending",c.optedIn?1:0,
  c.group||"",JSON.stringify(c.tags||[]),c.addedAt||now(),c.lastAction||"",c.lastInboundAt||0,c.updatedAt||now())}
export async function upsertContact(db,c){
 const stmt=contactStmt(db,c);if(!stmt)return null;
 await stmt.run();return normPhone(c.phone)}
// Bulk import that survives large files: dedupe in-payload (Map, O(n)),
// fetch existing rows in ONE json_each query (D1 caps bound params at
// 100/query, so IN(?,?,…) needed a query per 90 phones), then write with
// db.batch() in <=100-statement chunks, a few batches in flight at once.
// Plain items {name,phone} never reset an existing contact's status/names;
// full contact objects (offline-sync upload) update their fields.
async function fetchExisting(db,phones){
 const existing=new Map();if(!phones.length)return existing;
 try{const rows=(await db.prepare(
   "SELECT * FROM contacts WHERE phone IN (SELECT value FROM json_each(?))")
   .bind(JSON.stringify(phones)).all()).results||[];
  for(const r of rows)existing.set(r.phone,contactOut(r));return existing}
 catch(e){/* json_each unavailable: fall back to <=90-phone IN() chunks */}
 const jobs=[];
 for(let i=0;i<phones.length;i+=90){const chunk=phones.slice(i,i+90);
  jobs.push(db.prepare(
   `SELECT * FROM contacts WHERE phone IN (${chunk.map(()=>"?").join(",")})`)
   .bind(...chunk).all())}
 for(const res of await Promise.all(jobs))
  for(const r of res.results||[])existing.set(r.phone,contactOut(r));
 return existing}
export async function importContacts(db,list,{group="",tags=[]}={}){
 let added=0,dup=0,bad=0;const byPhone=new Map();
 for(const item of list||[]){const phone=normPhone(item?.phone);
  if(!validPhone(phone)){bad++;continue}
  if(byPhone.has(phone)){dup++;continue}
  byPhone.set(phone,{...item,phone})}
 const existing=await fetchExisting(db,[...byPhone.keys()]);
 const stmts=[];
 for(const[phone,item]of byPhone){const ex=existing.get(phone);let c;
  if(ex){dup++;const full=item.status!==undefined||item.realName!==undefined;
   c=full?{...ex,...item,phone,tags:item.tags||ex.tags}
    :{...ex,savedName:ex.savedName||item.name||item.savedName||"",
      group:ex.group||group,tags:[...new Set([...ex.tags,...tags])]}}
  else{added++;c={phone,savedName:item.savedName||item.name||"",
   displayName:item.displayName||"",realName:item.realName||"",
   status:item.status||"pending",optedIn:!!item.optedIn,
   group:item.group||group,tags:item.tags||tags,addedAt:item.addedAt||now(),
   lastAction:item.lastAction||"",lastInboundAt:item.lastInboundAt||0,
   updatedAt:item.updatedAt||now()}}
  const stmt=contactStmt(db,c);if(stmt)stmts.push(stmt)}
 const batches=[];for(let i=0;i<stmts.length;i+=100)batches.push(stmts.slice(i,i+100));
 for(let i=0;i<batches.length;i+=4) // overlap round-trips, cap concurrency
  await Promise.all(batches.slice(i,i+4).map(b=>db.batch(b)));
 return{added,dup,bad}}
export async function logActivity(db,type){await db.prepare("INSERT INTO activity(type,at) VALUES(?,?)").bind(type,now()).run()}
export async function sendWhatsApp(env,payload){
 if(!env.WHATSAPP_ACCESS_TOKEN||!env.WHATSAPP_PHONE_NUMBER_ID)
  return{ok:false,error:"Official API not connected on server (WHATSAPP_ACCESS_TOKEN / WHATSAPP_PHONE_NUMBER_ID missing)"};
 const res=await fetch(`https://graph.facebook.com/v21.0/${env.WHATSAPP_PHONE_NUMBER_ID}/messages`,{
  method:"POST",headers:{Authorization:`Bearer ${env.WHATSAPP_ACCESS_TOKEN}`,"Content-Type":"application/json"},
  body:JSON.stringify({messaging_product:"whatsapp",...payload})});
 const data=await res.json().catch(()=>({}));
 return{ok:res.ok,id:data.messages?.[0]?.id||"",error:data.error?.message||(res.ok?"":"Meta API error "+res.status),data}}
export const sendText=(env,to,body)=>sendWhatsApp(env,{to,type:"text",text:{body}});
export async function storeMessage(db,m){
 await db.prepare("INSERT OR IGNORE INTO messages(wa_id,phone,direction,body,status,action,created_at) VALUES(?,?,?,?,?,?,?)")
 .bind(m.waId||null,normPhone(m.phone),m.direction,m.body||"",m.status||"",m.action||"",m.at||now()).run()}
