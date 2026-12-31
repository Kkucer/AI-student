import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Miniflare, Response, convertV4MiniflareOptions } from "miniflare";
import { origin, catalogPath, policy } from "./policy.mjs";
import { testPng } from "./png-fixture.mjs";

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
  assert.deepEqual((await catalog.json()).dailyLimits,{"deepseek-flash":80,"gpt-6.2-sol":40});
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

const start={source:"model",action:"start",question:"怎样配方？"};
const split={accept:"application/x-ndjson","x-whyboard-lesson":"split"};
const frame=(type,fields)=>new TextEncoder().encode("data: "+JSON.stringify({type,...fields})+"\n\n");
const lessonText=JSON.stringify({message:"先补成完全平方。",kind:"derivation",title:"配方法",answer:"先把一次项系数除以二，再补上它的平方。",sections:[]});
test("并行学习提示可在主讲首段前到达，分开计次且辅助结果绑定主讲教案",{timeout:10000},async t=>{
  const gate=Promise.withResolvers();
  t.after(()=>gate.resolve());
  const {send,calls}=setup(t,{WHYBOARD_SHARED_PER_USER:"2"},async n=>{
    if(n===1){await gate.promise;return completion(lessonText);}
    return completion(JSON.stringify({message:"先看一次项系数。",subject:"数学",prerequisites:[],suggestions:["怎样检验？"],links:["平方"]}));
  });
  const events=async function*(stream){
    let rows="";
    for await(const part of stream.pipeThrough(new TextDecoderStream())){
      rows+=part;
      const lines=rows.split("\n");rows=lines.pop();
      for(const line of lines)if(line)yield JSON.parse(line);
    }
  };
  const main=events((await send("a",undefined,start,{...split,"x-whyboard-agents":"parallel"})).body);
  const agent=(await main.next()).value;
  assert.equal(agent.type,"agent");
  const helper=events((await send("a",undefined,{action:"prepare",stage:"atlas",source:"model",planId:agent.ticket,atlasTopics:[]},{accept:split.accept})).body);
  try{
    assert.equal((await helper.next()).value.value.body,"先看一次项系数。");
    assert.deepEqual(calls.map(c=>c.body.text.format.name),["whyboard_start","whyboard_study_agent"]);
    assert.ok(calls.every(c=>c.body.stream));
  }finally{gate.resolve();}
  let lesson,notes;
  for await(const event of main)if(event.type==="result")lesson=event.value.plan;
  for await(const event of helper)if(event.type==="result")notes=event.value;
  assert.equal(lesson.answer,JSON.parse(lessonText).answer);
  assert.equal(lesson.id,notes.planId);
  assert.deepEqual(notes.support.links,["平方"]);
  assert.equal((await send()).status,429);
  assert.equal(calls.length,2);
});
for(const model of ["deepseek-flash","gpt-6.2-sol"])test(model+" accepts a full companion crop, full-size study image and long OCR separately",async t=>{
  const annotation=JSON.stringify({message:"核对原式。",style:"none",lines:[],regions:[],latex:"x^2"});
  const {send,calls}=setup(t,{},n=>completion([annotation,lessonText,'{"issues":[]}'][n-1]));
  const cropPng=testPng();
  const length=Buffer.from(cropPng,"base64").length;
  assert.ok(length>559000 && length<=560000);
  const crop={action:"reading",source:"model",mode:"annotate",question:"识别原式",lines:[],cropPng};
  const r=await send("a",model,crop);
  assert.equal(r.status,200);
  assert.equal((await r.json()).latex,"x^2");
  const image="data:image/png;base64,"+testPng(1798,1000);
  assert.ok(image.length>2398000 && image.length<=2400000);
  const materials=[{name:"原文.md",text:"材料".repeat(7500)},{name:"图.png",text:"",image}];
  const lesson=await send("a",model,{...start,materials},{"x-whyboard-lesson":"split"});
  assert.equal(lesson.status,200);
  assert.equal((await lesson.json()).plan.title,"配方法");
  for(const [i,url] of ["data:image/png;base64,"+cropPng,image].entries()) {
    const content=calls[i].body.input[0].content;
    assert.equal(content.length,2);
    assert.ok(content[1].image_url===url && content[1].detail==="high");
    assert.doesNotMatch(content[0].text,/iVBORw0KGgo/);
  }
  const ocr=await send("a",model,{...sample,pages:["文".repeat(24000)]});
  assert.equal(ocr.status,200);
  assert.equal(calls.length,3);
});

test("image allowance cannot be spent on text, screen uploads, bad PNGs or oversized batches",async t=>{
  const {send,calls}=setup(t,{WHYBOARD_SHARED_PER_USER:"1"});
  const cropPng=testPng();
  const crop={action:"reading",source:"model",mode:"annotate",question:"识别原式",lines:[],cropPng};
  const item={name:"框选图.png",text:"",image:"data:image/png;base64,"+cropPng};
  assert.equal((await send("a",undefined,{...crop,screen:true})).status,413);
  assert.equal((await send("a",undefined,{...crop,cropPng:cropPng.slice(0,-8)})).status,400);
  assert.equal((await send("a",undefined,{...start,materials:[item],question:"字".repeat(65536)})).status,413);
  assert.equal((await send("a",undefined,{...start,materials:Array(4).fill(item)})).status,413);
  const smaller={...item,image:"data:image/png;base64,"+testPng(450,400)};
  assert.ok(item.image.length*3+smaller.image.length<2400000+192*1024);
  assert.equal((await send("a",undefined,{...start,materials:[item,item,item,smaller]})).status,413);
  assert.equal(calls.length,0);
  assert.equal((await send()).status,200);
  assert.equal(calls.length,1);
});

for(const model of ["deepseek-flash","gpt-6.2-sol"])test(model+" streams a filtered preview before completion, holds leases and charges support separately",{timeout:10000},async t=>{
  const gate=Promise.withResolvers();
  t.after(()=>gate.resolve());
  const {send,calls}=setup(t,{WHYBOARD_CONCURRENT:"1",WHYBOARD_SHARED_PER_USER:"2",WHYBOARD_XHY_GPT_PER_USER:"2"},n=>{
    if(n>1)return completion(JSON.stringify({subject:"数学",prerequisites:[],suggestions:["如何检验？"],links:["平方"],connections:[]}));
    return new Response(new ReadableStream({async start(c){
      c.enqueue(frame("response.reasoning_text.delta",{delta:"hidden-thinking"}));
      c.enqueue(frame("response.output_text.delta",{delta:lessonText.slice(0,20)}));
      await gate.promise;
      c.enqueue(frame("response.output_text.delta",{delta:lessonText.slice(20)}));
      c.enqueue(frame("response.completed",{response:{status:"completed"}}));c.close();
    }}),{headers:{"content-type":"text/event-stream","x-private":"hidden"}});
  });
  const r=await send("a",model,start,{...split,"x-whyboard-agents":"parallel"});
  assert.equal(r.headers.get("x-private"),null);
  const reader=r.body.getReader(),decoder=new TextDecoder();
  let events="";
  try {
    while(!events.includes("先补成完全平方")){
      const part=await reader.read();assert.ok(!part.done,events);events+=decoder.decode(part.value,{stream:true});
    }
    assert.equal(calls[0].body.stream,true);
    assert.doesNotMatch(JSON.stringify(calls[0].body),/prerequisites|suggestions|connections/);
    assert.doesNotMatch(events,/hidden-thinking|response\.|"type":"result"|"type":"agent"/);
    assert.equal((await send("a",model)).status,429);
  }finally{gate.resolve();}
  for(;;){const part=await reader.read();if(part.done)break;events+=decoder.decode(part.value,{stream:true});}
  const result=JSON.parse(events.trim().split("\n").at(-1));
  assert.equal(result.type,"result",events);
  assert.deepEqual(result.value.plan.suggestions,[]);
  const support=await send("a",model,{source:"model",action:"prepare",stage:"atlas",planId:result.value.plan.id,atlasTopics:[]});
  assert.equal(support.status,200);
  assert.deepEqual((await support.json()).support.suggestions,["如何检验？"]);
  assert.equal((await send("a",model)).status,429);
  assert.equal(calls.length,2);
});

test("partial support survives a lost reply and only the missing field uses a new provider call",async t=>{
  const {send,calls}=setup(t,{},n=>completion([lessonText,
    JSON.stringify({subject:"数学",prerequisites:[],suggestions:["如何检验？"],links:[],connections:[]}),
    JSON.stringify({links:["配方"]})][n-1]));
  const {plan}=await (await send("a",undefined,start,{"x-whyboard-lesson":"split"})).json();
  const input={source:"model",action:"prepare",stage:"atlas",planId:plan.id,atlasTopics:[]};
  const prepare=async retryFields=>(await send("a",undefined,{...input,retryFields})).json();
  const partial=await prepare();
  assert.deepEqual(partial.missingSupport,["links"]);
  assert.deepEqual(await prepare(),partial);
  assert.equal(calls.length,2);
  const done=await prepare(partial.missingSupport);
  assert.deepEqual(done.support.links,["配方"]);
  assert.deepEqual(done.support.suggestions,["如何检验？"]);
  assert.deepEqual(done.atlas,partial.atlas);
  assert.deepEqual(await prepare(partial.missingSupport),done);
  assert.equal(calls.length,3);
});

test("split provider echoes across frames, interrupted output and provider errors never commit",async t=>{
  const {send,calls}=setup(t,{},n=>new Response(new ReadableStream({start(c){
    const secret=bindings.WHYBOARD_XHY_GPT_KEY;
    const text=n===1 ? lessonText.replace("先补成完全平方",secret) : lessonText;
    c.enqueue(frame("response.output_text.delta",{delta:text.slice(0,25)}));
    c.enqueue(frame("response.output_text.delta",{delta:text.slice(25)}));
    if(n===1)c.enqueue(frame("response.completed",{response:{status:"completed"}}));
    if(n===2)c.enqueue(frame("response.failed",{response:{error:{message:"hidden-error"}}}));
    c.close();
  }}),{headers:{"content-type":"text/event-stream"}}));
  for(let i=0;i<3;i++){
    const text=await (await send("a",undefined,start,split)).text();
    assert.doesNotMatch(text,/local-fixture|hidden-error|"type":"result"/);
    assert.equal(JSON.parse(text.trim().split("\n").at(-1)).type,"error");
  }
  assert.equal(calls.length,3);
});

test("oversized SSE releases the only slot, never commits and stays charged",async t=>{
  const {send,calls}=setup(t,{WHYBOARD_CONCURRENT:"1",WHYBOARD_SHARED_PER_USER:"2"},n=>n===1 ?
    new Response(new Uint8Array(1048577),{headers:{"content-type":"text/event-stream"}}) : completion());
  const events=await (await send("a",undefined,start,split)).text();
  assert.doesNotMatch(events,/"type":"result"/);
  assert.equal(JSON.parse(events.trim().split("\n").at(-1)).type,"error");
  assert.equal((await send()).status,200);
  assert.equal((await send()).status,429);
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
  assert.equal((await send("a",undefined,{...sample,pages:["x".repeat(192*1024)]})).status,413);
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
