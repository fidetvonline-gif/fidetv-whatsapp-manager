// Local backend test: mock D1 over node:sqlite, exercise API + webhook.
import{DatabaseSync}from"node:sqlite";
import assert from"node:assert";
const sqlite=new DatabaseSync(":memory:");
class Stmt{constructor(sql){this.sql=sql;this.args=[]}
 bind(...a){this.args=a;return this}
 async run(){sqlite.prepare(this.sql).run(...this.args);return{success:true}}
 async first(){return sqlite.prepare(this.sql).get(...this.args)||null}
 async all(){return{results:sqlite.prepare(this.sql).all(...this.args)}}}
const DB={prepare:s=>new Stmt(s),batch:async ss=>{for(const s of ss)await s.run();return[]}};
const env={DB,WHATSAPP_VERIFY_TOKEN:"test-verify"};
const api=(await import("../functions/api/[[path]].js")).onRequest;
const call=async(path,method="GET",body,cookie="")=>{
 const req=new Request("https://whatsapp.fidetv.online/api/"+path,{method,
  headers:{"Content-Type":"application/json",...(cookie?{cookie}:{})},
  body:body?JSON.stringify(body):undefined});
 const res=await api({request:req,env,params:{path:path.split("/")}});
 return{status:res.status,data:await res.json().catch(()=>({})),cookie:res.headers.get("set-cookie")||""}};
// auth setup + login gate
let r=await call("auth/status");assert.equal(r.data.setupNeeded,true);
r=await call("state");assert.equal(r.status,200); // no PIN yet = setup mode
r=await call("auth/setup","POST",{pin:"1234"});assert.equal(r.status,200);
const cookie=r.cookie.split(";")[0];assert.ok(cookie.includes("fidetv_wa_session="));
r=await call("state");assert.equal(r.status,401);
r=await call("auth/login","POST",{pin:"9999"});assert.equal(r.status,401);
r=await call("auth/login","POST",{pin:"1234"});assert.equal(r.status,200);
// contacts import/CRUD/groups/tags
r=await call("contacts/import","POST",{contacts:[
 {name:"Adaeze",phone:"08031234567"},{name:"Dup",phone:"+2348031234567"},{name:"Bad",phone:"123"}],
 group:"Church",tags:["vip"]},cookie);
assert.deepEqual([r.data.added,r.data.dup,r.data.bad],[1,1,1]);
r=await call("groups","GET",null,cookie);assert.deepEqual(r.data.groups,["Church"]);
r=await call("tags","GET",null,cookie);assert.deepEqual(r.data.tags,["vip"]);
r=await call("contacts/2348031234567","PUT",{realName:"Adaeze Okafor"},cookie);assert.equal(r.status,200);
// inbox STOP/name + queue + collections + settings sync
r=await call("inbox","POST",{phone:"08059876543",message:"Hello, my name is Bola Ahmed"},cookie);
assert.equal(r.data.contact.realName,"Bola Ahmed");assert.equal(r.data.contact.optedIn,true);
r=await call("inbox","POST",{phone:"08059876543",message:"STOP"},cookie);
assert.equal(r.data.contact.status,"opted-out");
r=await call("queue","GET",null,cookie);assert.equal(r.data.queue.length,1);
r=await call("campaigns","PUT",{campaigns:[{name:"New Year",message:"Hi {name}",audience:"opted-in",sent:[],createdAt:1}]},cookie);
assert.equal(r.data.campaigns.length,1);
r=await call("settings","PUT",{cfg:{ownNumber:"2348108889805",bizName:"FideTV",dailyLimit:50}},cookie);
assert.equal(r.status,200);
// send guards: opted-out + outside window (no API token needed to reach guard)
r=await call("send","POST",{phone:"2348059876543",text:"hi"},cookie);assert.equal(r.status,403);
r=await call("send-template","POST",{phone:"2348031234567",template:"hello_world"},cookie);
assert.equal(r.status,403); // not opted in
// webhook: verify + ingest name capture (no token => send skipped gracefully)
const wh=await import("../functions/api/webhook.js");
let res=await wh.onRequestGet({request:new Request(
 "https://x/api/webhook?hub.mode=subscribe&hub.verify_token=test-verify&hub.challenge=42"),env});
assert.equal(await res.text(),"42");
res=await wh.onRequestPost({request:new Request("https://x/api/webhook",{method:"POST",
 body:JSON.stringify({entry:[{changes:[{value:{contacts:[{wa_id:"2348071112222",profile:{name:"Chidi"}}],
 messages:[{id:"wamid.1",from:"2348071112222",type:"text",text:{body:"my name is Chidi Eze"}}]}}]}]})}),env});
assert.equal(res.status,200);
r=await call("contacts?q=Chidi","GET",null,cookie);
r=await call("state","GET",null,cookie);
const chidi=r.data.state.contacts.find(c=>c.phone==="2348071112222");
assert.equal(chidi.realName,"Chidi Eze");assert.equal(chidi.displayName,"Chidi");
assert.ok(r.data.state.inbox.some(m=>m.message.includes("Chidi Eze")));
// large import persistence: batched, deduped, status never reset by re-import
const big=Array.from({length:3000},(_,i)=>({name:"Person "+i,
 phone:"23480"+String(10000000+i)}));
r=await call("contacts/import","POST",{contacts:big,group:"Bulk",tags:["imported"]},cookie);
assert.deepEqual([r.data.added,r.data.dup,r.data.bad],[3000,0,0]);
assert.ok(r.data.total>=3003);
r=await call("contacts/import","POST",{contacts:big},cookie);
assert.deepEqual([r.data.added,r.data.dup],[0,3000]); // re-import adds nothing
r=await call("contacts/2348010000000","PUT",{realName:"Kept Name",status:"confirmed"},cookie);
r=await call("contacts/import","POST",{contacts:[{name:"Other",phone:"08010000000"}]},cookie);
assert.equal(r.data.dup,1);
r=await call("state","GET",null,cookie);
assert.ok(r.data.state.contacts.length>=3003);
const kept=r.data.state.contacts.find(c=>c.phone==="2348010000000");
assert.equal(kept.realName,"Kept Name");assert.equal(kept.status,"confirmed");
assert.ok(kept.updatedAt>0);
// whole-state sync with many full contacts: light response, fields applied
r=await call("state","PUT",{state:{contacts:big.map(c=>({phone:c.phone,
 savedName:c.name,status:"greeted",group:"Bulk",tags:["imported"]}))}},cookie);
assert.equal(r.status,200);assert.equal(r.data.savedContacts,3000);
assert.equal(r.data.state,undefined);
// clear wipes backend (PIN kept), then small re-import for health check
r=await call("state/clear","POST",{},cookie);assert.equal(r.data.cleared,true);
r=await call("state","GET",null,cookie);assert.equal(r.data.state.contacts.length,0);
r=await call("contacts/import","POST",{contacts:[
 {name:"A",phone:"08031234567"},{name:"B",phone:"08059876543"},
 {name:"C",phone:"08071112222"}]},cookie);
assert.equal(r.data.added,3);
// health
const health=await import("../functions/api/health.js");
const h=await(await health.onRequestGet({env})).json();
assert.equal(h.dbConnected,true);assert.ok(h.contacts>=3);
console.log("ALL BACKEND TESTS PASSED",{contacts:h.contacts});
