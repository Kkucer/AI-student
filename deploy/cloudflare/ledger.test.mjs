import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import assert from "node:assert/strict";
import { Ledger } from "./ledger.mjs";

const caps={rpm:5,concurrent:2,globalConcurrent:8,dailyLimits:{demo:1}};
function setup(t) {
  const db=new DatabaseSync(":memory:");
  t.after(()=>db.close());
  const storage={
    sql:{exec(query,...args){
      const stmt=db.prepare(query);
      if(query.startsWith("SELECT"))return {one:()=>stmt.get(...args)};
      return stmt.run(...args);
    }},
    transactionSync(run){
      db.exec("BEGIN IMMEDIATE");
      try {const r=run();db.exec("COMMIT");return r;}
      catch(error){db.exec("ROLLBACK");throw error;}
    },
  };
  return {ledger:new Ledger(storage),db};
}
test("Beijing midnight resets daily counts but not rolling RPM or concurrency",t=>{
  const {ledger}=setup(t);
  const midnight=Date.parse("2026-12-31T00:00:00+08:00");
  const use=(ts,c=caps)=>ledger.admit("call","a","demo",c,ts);
  const id=use(midnight-500);
  assert.ok(id);
  assert.equal(use(midnight-1),null);
  assert.equal(use(midnight,{...caps,concurrent:1}),null);
  ledger.release(id);
  assert.equal(use(midnight,{...caps,rpm:1}),null);
  assert.ok(use(midnight+59500,{...caps,rpm:1}));
});
test("abandoned leases expire, consumed calls stay charged",t=>{
  const {ledger}=setup(t);
  const rule={...caps,globalConcurrent:1};
  assert.ok(ledger.admit("call","a","demo",rule,0));
  assert.equal(ledger.admit("call","b","demo",rule,149999),null);
  assert.equal(ledger.admit("call","a","demo",rule,150000),null);
  assert.ok(ledger.admit("call","b","demo",rule,150000));
});
test("80 and 40 calls are independent for each visitor, even past 400 total calls",t=>{
  const {db,ledger}=setup(t);
  const rule={...caps,dailyLimits:{"deepseek-flash":80,"gpt-6.2-sol":40}};
  const midnight=Date.parse("2026-12-31T00:00:00+08:00");
  db.exec(`INSERT INTO daily VALUES(${Math.floor((midnight-1+28800000)/86400000)},'*',100)`);
  for(const visitor of ["a","b","c","d"]) {
    let time=midnight-8000000;
    for(const [model,limit] of Object.entries(rule.dailyLimits)) {
      for(let i=0;i<limit;i++) {
        const lease=ledger.admit("call",visitor,model,rule,time+=61000);
        assert.ok(lease);ledger.release(lease);
      }
      assert.equal(ledger.admit("call",visitor,model,rule,time+=61000),null);
    }
  }
  assert.equal(db.prepare("SELECT n FROM daily WHERE subject='*'").get().n,100);
  for(const model of Object.keys(rule.dailyLimits)) assert.ok(ledger.admit("call","a",model,rule,midnight));
});
test("storage abort rolls back the visitor count and lease",t=>{
  const {db,ledger}=setup(t);
  db.exec("CREATE TRIGGER interrupted BEFORE INSERT ON daily WHEN new.subject <> '*' BEGIN SELECT raise(ABORT,'write failed'); END");
  assert.throws(()=>ledger.admit("call","a","demo",caps,1),/write failed/);
  for(const table of ["daily","events"]) assert.equal(db.prepare("SELECT count(*) AS n FROM "+table).get().n,0);
});
