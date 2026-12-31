// Production build in an isolated, environment-file-free copy only.
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readdirSync,readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Miniflare,Response as MFResponse,convertV4MiniflareOptions } from "miniflare";
import assert from "node:assert/strict";
import { origin } from "./policy.mjs";
import { testPng } from "./png-fixture.mjs";
const web=fileURLToPath(new URL("../../web",import.meta.url));
if(readdirSync(web).some(name=>name.startsWith(".env")) || process.env.WHYBOARD_ISOLATED_TEST!=="1")
  throw Error("Only run in a clean test copy with an isolated HOME");
const config=JSON.parse(readFileSync(new URL("wrangler.jsonc",import.meta.url)));
let calls=0;
const visitors=[];
const finishLecture=Promise.withResolvers();
const cropPng=testPng();
const cropUrl="data:image/png;base64,"+cropPng;
let imageCalls=0;
const mf=new Miniflare(convertV4MiniflareOptions({
  modules:true,scriptPath:fileURLToPath(new URL("dist/worker.mjs",import.meta.url)),cf:false,host:"127.0.0.1",
  compatibilityDate:config.compatibility_date,compatibilityFlags:config.compatibility_flags,
  durableObjects:{STUDY:{className:"Study",useSQLite:true}},
  ratelimits:{EDGE:{namespace_id:"837391",simple:{limit:60,period:60}}},
  bindings:{...config.vars,WHYBOARD_ENABLED:"1",WHYBOARD_SHARED_DEEPSEEK_KEY:"fixture-only-provider",
    WHYBOARD_XHY_GPT_KEY:"fixture-only-secondary"},
  outboundService:async r=>{
    const expected=new Map([["https://api.deepseek.com/responses","fixture-only-provider"],["https://xhyapi.com/v1/responses","fixture-only-secondary"]]);
    if(!expected.has(r.url) || r.headers.get("authorization")!=="Bearer "+expected.get(r.url) || r.headers.has("x-whyboard-guest"))
      throw Error("Unexpected outbound call");
    calls++;
    const payload=await r.json();
    const content=payload.input?.[0]?.content;
    if(content?.[1]?.type==="input_image"){
      assert.ok(content.length===2 && content[1].image_url===cropUrl && content[1].detail==="high");
      assert.doesNotMatch(content[0].text,/iVBORw0KGgo/);
      imageCalls++;
      if(!payload.stream)return MFResponse.json({status:"completed",output:[{content:[{type:"output_text",
        text:JSON.stringify({message:"核对原式。",style:"none",lines:[],regions:[],latex:"x^2"})}]}]});
    }
    if(payload.stream){
      const lesson=JSON.stringify({message:"先配成完全平方。",kind:"derivation",title:"配方",answer:"把一次项系数的一半平方后加上，再减去相同的数。",sections:[]});
      return new MFResponse(new ReadableStream({async start(controller){
        const emit=event=>controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`));
        emit({type:"response.output_text.delta",delta:lesson.slice(0,20)});
        await finishLecture.promise;
        emit({type:"response.output_text.delta",delta:lesson.slice(20)});
        emit({type:"response.completed",response:{status:"completed"}});
        controller.close();
      }}),{headers:{"content-type":"text/event-stream"}});
    }
    return MFResponse.json({status:"completed",output:[{content:[{type:"output_text",text:'{"issues":[]}'}]}]});
  }
}));
await mf.ready;
Object.assign(process.env,{NODE_ENV:"production",WHYBOARD_ENABLE_CLOUD:"1",WHYBOARD_DESKTOP_ID:"local.test"});
const http=globalThis.fetch;
globalThis.fetch=async (input,init)=>{
  const req=new Request(input,init);
  if(req.url.startsWith(origin+"/api/")){
    assert.equal(req.headers.get("authorization"),null);
    assert.equal(req.headers.get("cookie"),null);
    if(req.method==="POST")visitors.push(req.headers.get("x-whyboard-guest"));
    else assert.equal(req.headers.get("x-whyboard-guest"),null);
    req.headers.set("cf-connecting-ip","192.0.2.1");
    const res=await mf.dispatchFetch(req.url,{method:req.method,headers:Object.fromEntries(req.headers),
      body:req.method==="POST"?await req.text():undefined});
    return new Response(res.body,{status:res.status,headers:Object.fromEntries(res.headers)});
  }
  throw Error("External network blocked in smoke test");
};
const next=createRequire(new URL("../../web/package.json",import.meta.url))("next");
const app=next({dev:false,dir:web,hostname:"127.0.0.1"});
const server=createServer(app.getRequestHandler());
try {
  await app.prepare();
  await new Promise((resolve,reject)=>server.once("error",reject).listen(0,"127.0.0.1",resolve));
  const base="http://127.0.0.1:"+server.address().port;
  const jar=new Map();
  const send=async(path,status,body)=>{
    const res=await http(base+path,{method:body?"POST":"GET",headers:{origin:base,"content-type":"application/json",
      cookie:[...jar].map(([k,v])=>k+"="+v).join("; ")},body:JSON.stringify(body)});
    for(const cookie of res.headers.getSetCookie()){
      const [name,value]=cookie.split(";")[0].split("=");
      if(value)jar.set(name,value);else jar.delete(name);
    }
    const text=await res.text();
    assert.doesNotMatch(text,/fixture-only-/);
    assert.equal(res.status,status,path+" "+text.slice(0,200));
    return JSON.parse(text);
  };
  const catalog="/api/tutor/settings/official";
  const input={action:"inspectOcr",source:"model",pages:["测试材料"]};
  assert.deepEqual((await send(catalog,200)).dailyLimits,{"deepseek-flash":80,"gpt-6.2-sol":40});
  assert.equal(jar.size,0);
  for(const model of ["deepseek-flash","gpt-6.2-sol","deepseek-flash"]) {
    await send("/api/tutor/settings",200,{source:"basic",model});
    assert.equal((await send("/api/tutor/settings",200)).model,model);
    assert.equal((await send("/api/whyboard",200,input)).kind,"ocrCheck");
    await send("/api/tutor/settings",200,{source:"api"});
  }
  jar.clear();
  await send("/api/tutor/settings",200,{source:"basic",model:"gpt-6.2-sol"});
  await send("/api/whyboard",200,input);
  assert.equal(calls,4);
  assert.match(visitors[0],/^[a-f0-9]{64}$/);
  assert.equal(new Set(visitors.slice(0,3)).size,1);
  assert.notEqual(visitors[3],visitors[0]);
  const material={name:"框选图.png",text:"",image:cropUrl};
  const start={action:"start",source:"model",question:"配方要怎么做？"};
  const rejected=await send("/api/whyboard",413,{...start,materials:Array(4).fill(material)});
  assert.match(rejected.message,/附图/);
  assert.equal(visitors.length,4);
  const reply=await send("/api/whyboard",200,{action:"reading",source:"model",mode:"annotate",question:"识别原式",lines:[],cropPng});
  assert.equal(reply.latex,"x^2");
  assert.equal(imageCalls,1);
  try {
    const response=await http(base+"/api/whyboard",{method:"POST",headers:{origin:base,"content-type":"application/json",
      cookie:[...jar].map(([k,v])=>k+"="+v).join("; "),accept:"application/x-ndjson","x-whyboard-lesson":"split"},
      body:JSON.stringify({...start,materials:[material,{name:"该选区上一次问答.md",text:"文".repeat(15000)},
        {name:"伴读选区.md",text:"选".repeat(12000)}]}),signal:AbortSignal.timeout(10000)});
    const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();
    let events="";
    while(!events.includes("先配成完全平方")){
      const chunk=await reader.read();assert.ok(!chunk.done,events);events+=chunk.value;
    }
    assert.doesNotMatch(events,/fixture-only-|"type":"result"/);
    finishLecture.resolve();
    for(;;){const chunk=await reader.read();if(chunk.done)break;events+=chunk.value;}
    assert.deepEqual(JSON.parse(events.trim().split("\n").at(-1)).value.plan.suggestions,[]);
    assert.equal(calls,6);
    assert.equal(imageCalls,2);
    console.log("PASS: large crop in annotation and streaming lesson with 27k characters, oversized batch blocked locally");
    console.log("PASS: preview crossed Worker, SQLite DO and Next HTTP before upstream completion");
  }finally{finishLecture.resolve();}
  console.log("PASS: Next production / anonymous Worker / SQLite / mock providers / stable visitor across model and API switches");
  if(process.env.WHYBOARD_TEST_BROWSER==="1"){
    const {stdout}=await promisify(execFile)(process.execPath,[web+"/scripts/official-browser.mjs"],{
      env:{...process.env,WHYBOARD_URL:base},timeout:60000});
    console.log(stdout.trim());
    assert.equal(calls,6);
  }
} finally {
  server.closeAllConnections();
  server.close();
  await app.close();
  await mf.dispose();
}
