// Official WhatsApp Cloud API webhook. Secrets from env only.
// Stores inbound messages/contacts in D1 (binding DB) when configured;
// STOP / name capture / keyword+workflow auto-reply inside 24h service window.
import{normPhone,ensureSchema,contactOut,upsertContact,logActivity,sendText,storeMessage}from"../_lib/core.js";
const FALLBACK_RULES=[
 {keys:"hello,hi,hey",reply:"Hello! Welcome to FideTV. How can we help you today?"},
 {keys:"save",reply:"Thank you! Please reply with your full name so we save you correctly."},
 {keys:"website,web design",reply:"FideTV builds professional websites. Tell us about your business."},
 {keys:"live,stream,livestream",reply:"We cover livestreams for events in Akwa Ibom. What is the event and date?"}];
async function verifySignature(request,rawBody,appSecret){
 const header=request.headers.get("x-hub-signature-256")||"";
 if(!appSecret)return true;
 if(!header.startsWith("sha256="))return false;
 const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(appSecret),
  {name:"HMAC",hash:"SHA-256"},false,["sign"]);
 const sig=await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(rawBody));
 const hex=[...new Uint8Array(sig)].map(b=>b.toString(16).padStart(2,"0")).join("");
 return hex===header.slice(7)}
export async function onRequestGet({request,env}){
 const url=new URL(request.url);
 if(url.searchParams.get("hub.mode")==="subscribe"&&env.WHATSAPP_VERIFY_TOKEN&&
    url.searchParams.get("hub.verify_token")===env.WHATSAPP_VERIFY_TOKEN)
  return new Response(url.searchParams.get("hub.challenge")||"",{status:200});
 return new Response("Forbidden",{status:403})}
export async function onRequestPost({request,env}){
 const raw=await request.text();
 if(!(await verifySignature(request,raw,env.WHATSAPP_APP_SECRET)))
  return new Response("Bad signature",{status:401});
 let payload;try{payload=JSON.parse(raw)}catch{return new Response("Bad JSON",{status:400})}
 const db=env.DB||null;if(db)await ensureSchema(db).catch(()=>{});
 for(const entry of payload.entry||[])for(const change of entry.changes||[]){
  const value=change.value||{};
  const profiles={};for(const p of value.contacts||[])profiles[p.wa_id]=p.profile?.name||"";
  for(const st of value.statuses||[]){ // delivery/read receipts
   if(db&&st.id)await db.prepare("UPDATE messages SET status=? WHERE wa_id=?").bind(st.status||"",st.id).run().catch(()=>{})}
  for(const msg of value.messages||[]){
   if(msg.type!=="text")continue;
   const phone=normPhone(msg.from),text=(msg.text?.body||"").trim(),low=text.toLowerCase();
   let c={phone,savedName:"",displayName:profiles[msg.from]||"",realName:"",status:"replied",
    optedIn:true,group:"",tags:[],addedAt:Date.now(),lastInboundAt:Date.now()};
   let rules=FALLBACK_RULES,workflows=[];
   if(db){const row=await db.prepare("SELECT * FROM contacts WHERE phone=?").bind(phone).first().catch(()=>null);
    if(row)c={...contactOut(row),lastInboundAt:Date.now()};
    if(profiles[msg.from])c.displayName=profiles[msg.from];
    const rr=await db.prepare("SELECT keys,reply FROM rules").all().catch(()=>null);
    if(rr?.results?.length)rules=rr.results;
    const ww=await db.prepare("SELECT * FROM workflows").all().catch(()=>null);
    if(ww?.results)workflows=ww.results}
   let action="",reply="";
   const nameMatch=text.match(/my name is\s+([A-Za-z][A-Za-z'’\- ]{1,60})/i);
   if(/\bstop\b|unsubscribe|remove me/.test(low)){c.status="opted-out";c.optedIn=false;action="Opted out (STOP).";
    reply="You have been removed and will not receive more messages from us. Thank you."}
   else{
    if(/\bstart\b|subscribe/.test(low)){c.optedIn=true;action="Opted in (START)."}
    else{c.optedIn=true;action="Replied via WhatsApp."}
    if(nameMatch){c.realName=nameMatch[1].trim().replace(/[.!]+$/,"");c.status="confirmed";
     action+=" Real name captured: "+c.realName+"."}
    else if(c.status!=="confirmed")c.status="replied";
    for(const w of workflows){if(!low.includes((w.trigger_text||"").toLowerCase()))continue;
     if(w.cond==="optedin"&&!c.optedIn)continue;
     if(w.cond==="newname"&&!nameMatch)continue;
     if(w.action==="reply")reply=w.value;
     if(w.action==="tag"&&!c.tags.includes(w.value.trim()))c.tags.push(w.value.trim());
     if(w.action==="group")c.group=w.value.trim();
     action+=" Workflow ran."}
    if(!reply){const rule=rules.find(r=>String(r.keys).split(",")
      .some(k=>k.trim()&&low.includes(k.trim().toLowerCase())));
     reply=rule?rule.reply:"Hello! Thank you for messaging FideTV. How can we help you today?"}
    const first=(c.realName||c.displayName||c.savedName||"friend").split(" ")[0];
    reply=reply.replaceAll("{name}",first)}
   c.lastAction="webhook";
   if(db){await upsertContact(db,c).catch(()=>{});
    await storeMessage(db,{waId:msg.id,phone,direction:"in",body:text,action}).catch(()=>{});
    await logActivity(db,"inbox").catch(()=>{})}
   const sent=await sendText(env,phone,reply);
   if(db&&sent.ok)await storeMessage(db,{waId:sent.id,phone,direction:"out",body:reply,status:"sent"}).catch(()=>{});
  }}
 return new Response("EVENT_RECEIVED",{status:200})}
