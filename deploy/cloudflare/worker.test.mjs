import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Miniflare, Response, convertV4MiniflareOptions } from "miniflare";
import { origin, catalogPath, policy } from "./policy.mjs";

const config=JSON.parse(readFileSync(new URL("wrangler.jsonc",import.meta.url)));
const bindings={...config.vars,WHYBOARD_ENABLED:"1",WHYBOARD_SHARED_DEEPSEEK_KEY:"local-fixture-deepseek",
  WHYBOARD_XHY_GPT_KEY:"local-fixture-sol-only"};
const sample={action:"inspectOcr",source:"model",pages:["一加一等于二。"]};
const completion=(text='{"issues":[]}')=>Response.json({status:"completed",output:[{content:[{type:"output_text",text}]}]});
function setup(t,vars={},respond=()=>completion()) {
  const calls=[];
  const options={...bindings,...vars};
  for(const k of Object.keys(options)) if(options[k]===undefined) delete options[k];
  const mf=new Miniflare(convertV4MiniflareOptions({
    modules:true,scriptPath:"dist/worker.mjs",compatibilityDate:config.compatibility_date,
    compatibilityFlags:config.compatibility_flags,bindings:options,
    durableObjects:{STUDY:{className:"Study",useSQLite:true}},
    ratelimits:{EDGE:{namespace_id:"837391",simple:{limit:60,period:60}}},
    cf:false,host:"127.0.0.1",
    outboundService:async request=>{
      const token=request.headers.get("authorization");
      calls.push({url:request.url,token,body:await request.json(),headers:[...request.headers.keys()]});
      return respond(calls.length);
    }
  }));
  t.after(()=>mf.dispose());
  const send=(guest="a",model="deepseek-flash",input=sample,extra={},path="/api/whyboard")=>{
    const get=path===catalogPath;
    return mf.dispatchFetch(origin+path,{method:get?"GET":"POST",body:get?undefined:JSON.stringify(input),
      headers:{"cf-connecting-ip":"192.0.2.1","Content-Type":"application/json",
        ...(!get && guest && {"x-whyboard-guest":guest.repeat(64)}),...(!get && {"x-whyboard-model":model}),...extra}});
  };
  return {send,calls};
}

test("Worker + SQLite DO: anonymous catalog and only the fixed model transports", async t=>{
  const {send,calls}=setup(t);
  const catalog=await send("a",undefined,null,{},catalogPath);
  assert.equal(catalog.status,200);
  assert.deepEqual((await catalog.json()).dailyLimits,{"deepseek-flash":40,"gpt-6.2-sol":20});
  for(const model of ["deepseek-flash","gpt-6.2-sol"]) {
    const r=await send("a",model);
    const text=await r.text();
    assert.equal(r.status,200,text);
    assert.deepEqual(JSON.parse(text),{kind:"ocrCheck",pages:[]});
    const call=calls.at(-1);
    assert.equal(call.body.model,model);
    assert.ok(call.body.max_output_tokens<=8192);
    assert.equal(call.url,model==="deepseek-flash"?"https://api.deepseek.com/responses":"https://xhyapi.com/v1/responses");
    assert.equal(call.token,"Bearer "+(model==="deepseek-flash"?bindings.WHYBOARD_SHARED_DEEPSEEK_KEY:bindings.WHYBOARD_XHY_GPT_KEY));
    assert.ok(!call.headers.includes("cookie") && !call.headers.includes("x-study-uid") && !call.headers.includes("x-whyboard-guest"));
  }
  assert.equal(calls.length,2);
});

test("configuration errors disable service, including absent bindings and malformed or missing quotas",()=>{
  const env={...bindings,EDGE:{limit(){}},STUDY:{getByName(){}}};
  assert.ok(policy(env));
  for (const name of Object.keys(env)) {
    if (["WHYBOARD_SHARED_DEEPSEEK_KEY","WHYBOARD_XHY_GPT_KEY"].includes(name)) continue;
    let p;
    try {p=policy({...env,[name]:undefined});}catch {p=null;}
    assert.ok(!p,name);
  }
  for(const n of ["0","-1","1.0","2e1","5001","Infinity","5 "])
    assert.throws(()=>policy({...env,WHYBOARD_SHARED_PER_USER:n}));
  assert.equal(policy({...env,WHYBOARD_XHY_GPT_KEY:env.WHYBOARD_SHARED_DEEPSEEK_KEY}),null);
  assert.equal(policy({...env,WHYBOARD_XHY_GPT_KEY:undefined,WHYBOARD_SHARED_DEEPSEEK_KEY:undefined}),null);
});

test("kill switch also disables catalog",async t=>{
  const {send,calls}=setup(t,{WHYBOARD_ENABLED:"0"});
  assert.equal((await send()).status,503);
  assert.equal((await send("a",undefined,null,{},catalogPath)).status,503);
  assert.equal(calls.length,0);
});

test("missing visitor, personal headers and invalid actions cannot trigger generation",async t=>{
  const {send,calls}=setup(t);
  for(const guest of ["","bad","z"])assert.equal((await send(guest)).status,403);
  for(const header of ["authorization","x-whyboard-visitor","x-whyboard-guest","x-study-uid","cookie","origin"]) {
    assert.equal((await send("a",undefined,sample,{[header]:"forged"})).status,403);
  }
  assert.equal((await send("a","unknown")).status,403);
  assert.equal((await send("a",undefined,sample,{},"/v1/chat/completions")).status,404);
  assert.equal((await send("a",undefined,{...sample,pages:["x".repeat(65536)]})).status,413);
  assert.equal((await send("a",undefined,{...sample,baseUrl:"https://untrusted.invalid"})).status,400);
  for(const path of ["/api/exam-work","/api/exam-paper","/api/atlas/import","/api/learning-review"])
    assert.equal((await send("a",undefined,{}, {},path)).status,400,path);
  assert.equal(calls.length,0);
});

test("per-visitor daily limits stay independent across models and ignore the former global pool",async t=>{
  const {send,calls}=setup(t,{WHYBOARD_SHARED_PER_USER:"1",WHYBOARD_XHY_GPT_PER_USER:"1",WHYBOARD_GLOBAL_DAILY:"1"});
  assert.equal((await send()).status,200);
  assert.equal((await send("a")).status,429);
  assert.equal((await send("a","gpt-6.2-sol")).status,200);
  assert.equal((await send("b")).status,200);
  assert.equal((await send("b","gpt-6.2-sol")).status,200);
  assert.equal((await send("a","gpt-6.2-sol")).status,429);
  assert.equal(calls.length,4);
});

test("rolling RPM is shared by all models for a user",async t=>{
  const {send,calls}=setup(t,{WHYBOARD_RPM:"1"});
  assert.equal((await send()).status,200);
  assert.equal((await send("a","gpt-6.2-sol")).status,429);
  assert.equal((await send("b")).status,200);
  assert.equal(calls.length,2);
});

test("concurrent requests hit user and global leases, which release on upstream failure",{timeout:10000},async t=>{
  const started=Promise.withResolvers(),release=Promise.withResolvers();
  const {send,calls}=setup(t,{WHYBOARD_CONCURRENT:"1",WHYBOARD_GLOBAL_CONCURRENT:"2"},async n=>{
    if(n<=2){if(n===2)started.resolve();await release.promise;return new Response("private-provider-error",{status:500});}
    return completion();
  });
  const first=send();
  const pending=[first,send("b")];
  await started.promise;
  try {
    assert.equal((await send("a")).status,429);
    assert.equal((await send("c")).status,429);
  } finally {release.resolve();}
  for(const r of await Promise.all(pending)){
    assert.equal(r.status,502);
    assert.doesNotMatch(await r.text(),/private-provider-error/);
  }
  assert.equal((await send()).status,200);
  assert.equal(calls.length,3);
});

test("last visitor slot is atomic under contention",async t=>{
  const {send,calls}=setup(t,{WHYBOARD_SHARED_PER_USER:"1"});
  const results=await Promise.all([send(),send()]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,429]);
  assert.equal(calls.length,1);
});

test("upstream echo is blocked and consumes budget; no provider error or redirect leaks",async t=>{
  const {send,calls}=setup(t,{WHYBOARD_SHARED_PER_USER:"2"},n=>n===1
    ? completion(bindings.WHYBOARD_SHARED_DEEPSEEK_KEY)
    : new Response("secret",{status:302,headers:{location:"https://untrusted.invalid"}}));
  for(let i=0;i<2;i++){
    const r=await send();
    assert.equal(r.status,502);
    assert.doesNotMatch(await r.text(),/fixture|secret|untrusted/);
  }
  assert.equal((await send()).status,429);
  assert.equal(calls.length,2);
});

test("schema retries cannot exceed the remaining quota, including NDJSON",async t=>{
  const {send,calls}=setup(t,{WHYBOARD_SHARED_PER_USER:"1"},()=>completion("invalid"));
  const r=await send("a",undefined,{source:"model",action:"start",question:"为什么天空是蓝色？"},{accept:"application/x-ndjson"});
  assert.equal(r.status,200);
  const events=(await r.text()).trim().split("\n").map(line=>JSON.parse(line));
  assert.equal(events.at(-1).status,429);
  assert.equal(calls.length,1);
});

test("same UID cannot bypass a live lease by choosing another model",{timeout:10000},async t=>{
  const start=Promise.withResolvers(),done=Promise.withResolvers();
  const {send,calls}=setup(t,{WHYBOARD_CONCURRENT:"1"},async n=>{
    if(n===1){start.resolve();await done.promise;}
    return completion();
  });
  const first=send();
  await start.promise;
  try {
    assert.equal((await send("a","gpt-6.2-sol")).status,429);
    assert.equal((await send("b")).status,200);
  } finally {done.resolve();}
  assert.equal((await first).status,200);
  assert.equal((await send()).status,200);
  assert.equal(calls.length,3);
});

test("missing visitor limit disables all forwarding",async t=>{
  const {send,calls}=setup(t,{WHYBOARD_SHARED_PER_USER:""});
  assert.equal((await send()).status,503);
  assert.equal(calls.length,0);
});

test("a single configured provider cannot authorize the other model",async t=>{
  const {send,calls}=setup(t,{WHYBOARD_XHY_GPT_KEY:undefined});
  const r=await send("a",undefined,null,{},catalogPath);
  assert.deepEqual((await r.json()).models,["deepseek-flash"]);
  assert.equal((await send("a","gpt-6.2-sol")).status,403);
  assert.equal(calls.length,0);
});

test("anonymous NDJSON start uses only the validated learning protocol and charges recovery",async t=>{
  const lesson={kind:"concept",message:"判别式刻画实根的情形。",title:"判别式",subject:"数学",steps:[],answer:"",
    suggestions:["零判别式怎样理解？"],links:["二次方程"],prerequisites:[],
    sections:[{title:"重根",body:"判别式为零，对应两个重合的实根。"},{title:"交点",body:"抛物线此时与横轴相切。"}]};
  const {send,calls}=setup(t,{WHYBOARD_SHARED_PER_USER:"2"},n=>completion(n===1?"invalid":JSON.stringify(lesson)));
  const r=await send("a",undefined,{source:"model",action:"start",question:"解释一元二次方程判别式"},{accept:"application/x-ndjson"});
  assert.match(r.headers.get("content-type"),/application\/x-ndjson/);
  const events=(await r.text()).trim().split("\n").map(line=>JSON.parse(line));
  assert.equal(events.at(-1).type,"result");
  assert.equal((await send()).status,429);
  assert.equal(calls.length,2);
});
