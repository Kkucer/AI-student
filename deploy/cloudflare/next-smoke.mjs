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
const web=fileURLToPath(new URL("../../web",import.meta.url));
if(readdirSync(web).some(name=>name.startsWith(".env")) || process.env.WHYBOARD_ISOLATED_TEST!=="1")
  throw Error("Only run in a clean test copy with an isolated HOME");
const config=JSON.parse(readFileSync(new URL("wrangler.jsonc",import.meta.url)));
let calls=0;
const visitors=[];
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
    return new Response(await res.text(),{status:res.status,headers:Object.fromEntries(res.headers)});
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
  assert.deepEqual((await send(catalog,200)).dailyLimits,{"deepseek-flash":40,"gpt-6.2-sol":20});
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
  console.log("PASS: Next production / anonymous Worker / SQLite / mock providers / stable visitor across model and API switches");
  if(process.env.WHYBOARD_TEST_BROWSER==="1"){
    const {stdout}=await promisify(execFile)(process.execPath,[web+"/scripts/official-browser.mjs"],{
      env:{...process.env,WHYBOARD_URL:base},timeout:60000});
    console.log(stdout.trim());
    assert.equal(calls,4);
  }
} finally {
  server.closeAllConnections();
  server.close();
  await app.close();
  await mf.dispose();
}
