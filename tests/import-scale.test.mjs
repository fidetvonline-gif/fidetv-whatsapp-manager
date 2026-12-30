// Scale regression: large VCF import against ~19k existing contacts must
// dedupe in O(n) with a bounded number of D1 queries (one json_each lookup,
// batched writes) — not a query per contact or per 90 phones.
import{DatabaseSync}from"node:sqlite";
import assert from"node:assert";
const sqlite=new DatabaseSync(":memory:");
let prepares=0,batches=0;
class Stmt{constructor(sql){this.sql=sql;this.args=[];prepares++}
 bind(...a){this.args=a;return this}
 async run(){sqlite.prepare(this.sql).run(...this.args);return{success:true}}
 async first(){return sqlite.prepare(this.sql).get(...this.args)||null}
 async all(){return{results:sqlite.prepare(this.sql).all(...this.args)}}}
const DB={prepare:s=>new Stmt(s),
 batch:async ss=>{batches++;for(const s of ss)await s.run();return[]}};
const {ensureSchema,importContacts}=await import("../functions/_lib/core.js");
await ensureSchema(DB);
await ensureSchema(DB); // memoized: no second schema round-trip
const schemaBatches=batches;
await ensureSchema(DB);assert.equal(batches,schemaBatches);
// 19,638 existing contacts (the live manager's size when the stall hit)
const existing=Array.from({length:19638},(_,i)=>({name:"Existing "+i,
 phone:"23480"+String(10000000+i),status:"pending",updatedAt:1}));
let t0=Date.now();
let r=await importContacts(DB,existing);
assert.deepEqual([r.added,r.dup,r.bad],[19638,0,0]);
console.log("seed 19,638:",Date.now()-t0,"ms");
// 16,489-entry VCF: 1,029 already known, 24 invalid, rest new; plus
// in-file duplicates of the same number in local format.
const vcf=[];
for(let i=0;i<1029;i++)vcf.push({name:"Dup "+i,phone:"080"+String(10000000+i)});
for(let i=0;i<24;i++)vcf.push({name:"Bad "+i,phone:"123"});
for(let i=0;i<15436;i++)vcf.push({name:"New "+i,phone:"23490"+String(10000000+i)});
vcf.push({name:"In-file dup",phone:"09010000000"});
prepares=0;batches=0;t0=Date.now();
r=await importContacts(DB,vcf);
const ms=Date.now()-t0;
assert.deepEqual([r.added,r.dup,r.bad],[15436,1030,24]);
console.log("import 16,490 vs 19,638 existing:",ms,"ms, prepares",prepares,
 "batches",batches);
// Bounded queries: 1 existing-lookup + ceil(16466/100) write batches.
// (Per-contact or per-90-phone lookups would be hundreds/thousands.)
assert.ok(prepares<=16500,"prepare count bounded, got "+prepares);
assert.ok(batches<=170,"batch count bounded, got "+batches);
assert.ok(ms<10000,"import not stalled, took "+ms+"ms");
// Re-importing the same file adds nothing and resets nothing.
r=await importContacts(DB,vcf);
assert.deepEqual([r.added,r.dup,r.bad],[0,16466,24]);
const total=sqlite.prepare("SELECT COUNT(*) n FROM contacts").get().n;
assert.equal(total,19638+15436);
console.log("IMPORT SCALE TESTS PASSED",{total});
