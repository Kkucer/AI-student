import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Readable } from "node:stream";
import { EventEmitter } from "node:events";
import { gzipSync,deflateSync,brotliCompressSync,zstdCompressSync } from "node:zlib";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import ts from "typescript";

const require=createRequire(import.meta.url);
require.extensions[".ts"]=(loaded,filename)=>{
  const resolve=loaded.require.bind(loaded);
  loaded.require=name=>name==="server-only" ? {} : name.startsWith("@/lib/") ? require("../"+name.slice(2)) : resolve(name);
  loaded._compile(ts.transpileModule(readFileSync(filename,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,filename);
};
const {POST}=require("../app/api/tutor/settings/chatgpt/route.ts");
const {loadStudySession,getTutorSettings,saveTutorSettings,testTutorSettings,switchTutorSource}=require("../lib/tutor-credential-server.ts");
const {requestStructuredModel,requestModelText}=require("../lib/tutor-provider-server.ts");
const {withPlan,planAccess,permission,issuer,resource,exchange,planFetch,jwksUrl,catalog}=require("../lib/chatgpt-server.ts");
const origin="http://127.0.0.1:3521";
const request=(body,cookie="",source=origin)=>new Request(origin+"/api/tutor/settings/chatgpt",{method:"POST",headers:{origin:source,"content-type":"application/json",cookie},body:JSON.stringify(body)});

test("ChatGPT 仅本机同源可用，未授权时拒绝模型列表",async()=>{
  const local=request({action:"list"},"","http://localhost:3521");
  assert.equal((await POST(local)).status,403);
  const remote=request({action:"list"});remote.headers.set("x-forwarded-for","203.0.113.2");
  assert.equal((await POST(remote)).status,403);
  assert.equal((await POST(request({action:"models"}))).status,401);
});

function desktopProxies(t){
  for(const [key,value] of Object.entries({WHYBOARD_DESKTOP_ID:"test",WHYBOARD_STUDY_PROXY:"http://127.0.0.1:8000",
    WHYBOARD_CHATGPT_AUTH_PROXY:"http://127.0.0.1:8001",WHYBOARD_CHATGPT_API_PROXY:"http://127.0.0.1:8002"})){
    const old=process.env[key];process.env[key]=value;
    t.after(()=>{if(old===undefined)delete process.env[key];else process.env[key]=old;});
  }
}

test("桌面 ChatGPT 按域名使用系统代理，拒绝重定向和陌生地址，失败后不会重发",async t=>{
  desktopProxies(t);
  const proxied=[],direct=[];
  t.mock.method(globalThis,"fetch",async url=>{direct.push(url);throw Error("unexpected fetch");});
  t.mock.method(require("node:https"),"request",(url,opts,respond)=>{
    const req=new EventEmitter();
    req.end=body=>{
      proxied.push({url,body,headers:opts.headers,proxy:opts.agent.options.proxyEnv.HTTPS_PROXY});
      if(url.endsWith("/revoke"))return req.emit("error",Error("offline"));
      const data=url.endsWith("/models") ? {models:[{visibility:"list",slug:"test",display_name:"test"}]} :
        url.endsWith("/responses") ? {status:"completed",output:[{content:[{type:"output_text",text:"ok"}]}]} : {error:{code:"unsupported_country_region_territory",message:"private-value"}};
      const stream=Readable.from([Buffer.from(JSON.stringify(data))],{objectMode:false});
      stream.statusCode=url===jwksUrl ? 302 : url.endsWith("/token") ? 403 : 200;
      stream.headers={"content-type":"application/json"};respond(stream);
    };
    queueMicrotask(()=>req.emit("socket",{setTimeout(){}}));
    return req;
  });
  await assert.rejects(exchange("test",{code:"mock+code&test"}),e=>e.status===403 && /地区/.test(e.message) && !e.message.includes("private-value"));
  const options={signal:AbortSignal.timeout(2000)};
  await assert.rejects(planFetch(jwksUrl,options),/Unexpected HTTPS response/);
  await assert.rejects(planFetch(issuer+"/api/accounts/oauth/revoke",options),/offline/);
  await assert.rejects(planFetch(resource+"/models?redirect=1",options),/Unexpected ChatGPT endpoint/);
  const access="fixture-token";
  assert.deepEqual(await catalog({tokens:{access,expires:Date.now()+300000,scopes:[permission]}}),[{id:"test",name:"test"}]);
  assert.equal(await requestModelText({provider:"openai",chatgpt:"mock",apiKey:access,model:"test"},
    {instructions:"test",input:{},timeoutMs:2000,maxOutputTokens:80}),"ok");
  assert.deepEqual(proxied.map(p=>p.proxy.split(":").at(-1)),["8001","8001","8001","8002","8002"]);
  assert.deepEqual(direct,[]);
  assert.match(proxied[0].headers["content-type"],/^application\/x-www-form-urlencoded/);
  assert.equal(new URLSearchParams(proxied[0].body).get("code"),"mock+code&test");
  assert.equal(proxied[0].headers.authorization,undefined);
  assert.equal(proxied[3].headers.authorization,"Bearer "+access);
  assert.equal(proxied[4].headers.authorization,"Bearer "+access);
});

test("桌面代理只重建尚未发送 HTTP 请求的连接，发送后中断不重发",async t=>{
  desktopProxies(t);
  let attempts=0,sent=0,mode="recover";
  const reset=()=>Object.assign(Error("private"),{code:"ECONNRESET"});
  const agents=new Set();
  t.mock.method(require("node:https"),"request",(_,options,respond)=>{
    const req=new EventEmitter();agents.add(options.agent);
    req.end=()=>{
      sent++;
      if(mode==="after")return req.emit("error",reset());
      const body=Readable.from([Buffer.from("{}")],{objectMode:false});
      body.headers={};body.statusCode=200;respond(body);
    };
    queueMicrotask(()=>{
      if(++attempts===1 || mode==="before")req.emit("error",reset());
      else req.emit("socket",{setTimeout(ms){assert.equal(ms,0);}});
    });
    return req;
  });
  const send=()=>planFetch(resource+"/responses",{signal:AbortSignal.timeout(2000),method:"POST",body:"{}"});
  assert.deepEqual(await (await send()).json(),{});
  assert.deepEqual([attempts,sent],[2,1]);
  mode="after";await assert.rejects(send(),{code:"ECONNRESET"});assert.deepEqual([attempts,sent],[3,2]);
  mode="before";await assert.rejects(send(),{name:"DesktopConnectionError"});assert.deepEqual([attempts,sent],[5,2]);
  assert.equal(agents.size,1);assert.equal([...agents][0].keepAlive,true);
});

test("代理按响应编码解压分片数据，拒绝损坏的内容",async t=>{
  desktopProxies(t);
  const data=Buffer.from('data: {"type":"response.completed","response":{"output_text":"回答"}}\n\n');
  let codec,encoded;
  t.mock.method(require("node:https"),"request",(_,options,respond)=>{
    const req=new EventEmitter();req.end=()=>{
      const body=Readable.from([encoded.subarray(0,5),encoded.subarray(5)],{objectMode:false});
      body.headers={"content-encoding":codec,"content-type":"application/json"};body.statusCode=200;respond(body);
    };
    queueMicrotask(()=>req.emit("socket",{setTimeout(){}}));return req;
  });
  const send=()=>requestModelText({provider:"openai",chatgpt:"test",apiKey:"only-test",model:"test"},
    {instructions:"test",input:{},timeoutMs:2000,maxOutputTokens:80});
  for(const [name,encode] of Object.entries({gzip:gzipSync,br:brotliCompressSync,deflate:deflateSync,zstd:zstdCompressSync})){
    codec=name;encoded=encode(data);assert.equal(await send(),"回答");
  }
  codec="gzip";encoded=Buffer.from("private");await assert.rejects(send(),/CG-05/);
});

test("本机 ChatGPT 登录、订阅授权、续期、断开及 API 隔离",async t=>{
  const oldHome=process.env.HOME,home=mkdtempSync(join(tmpdir(),"whyboard-plan-"));
  process.env.HOME=home;
  const localFetch=globalThis.fetch;
  t.after(()=>{process.env.HOME=oldHome;globalThis.fetch=localFetch;rmSync(home,{recursive:true,force:true});});
  const {privateKey,publicKey}=await generateKeyPair("RS256");
  const jwk={...await exportJWK(publicKey),kid:"local-fixture",alg:"RS256"};
  const client="oaiapp_mock",token="test-only-"+"z".repeat(2200),apiKey="local-api-fixture";
  let auth,grant=false,refresh=0,exchanges=0,revocations=0,requests=0,subject="test",badNonce=false,expired=false,denied=false;
  globalThis.fetch=async(url,options)=>{
    const path=String(url);
    if(path==="https://whyboard-api.3946156470.workers.dev/api/tutor/settings/official"){
      assert.equal(options.headers,undefined);
      return Response.json({models:["deepseek-flash"],dailyLimits:{"deepseek-flash":40}});
    }
    if(path===issuer+"/.well-known/jwks.json")return Response.json({keys:[jwk]});
    if(path===issuer+"/api/accounts/oauth/token"){
      const body=options.body;
      assert.equal(body.get("client_id"),client);assert.equal(body.get("resource"),resource);
      if(body.get("grant_type")==="refresh_token"){
        if(expired)return Response.json({error:"invalid_grant"},{status:400});
        refresh++;assert.equal(body.get("refresh_token"),"refresh-mock");assert.equal(body.has("scope"),false);
        return Response.json({access_token:token+"2",refresh_token:"rotated-mock",expires_in:3600,token_type:"Bearer"});
      }
      exchanges++;
      if(denied)return Response.json({error:{code:"unsupported_country_region_territory",message:"private-value"}},{status:403});
      assert.equal(body.get("redirect_uri"),auth.get("redirect_uri"));
      assert.equal(createHash("sha256").update(body.get("code_verifier")).digest("base64url"),auth.get("code_challenge"));
      const identity=await new SignJWT({nonce:badNonce?"wrong":auth.get("nonce"),email:"student@example.test"})
        .setProtectedHeader({alg:"RS256",kid:jwk.kid}).setIssuer(issuer).setAudience(client).setSubject(subject).setIssuedAt().setExpirationTime("10m").sign(privateKey);
      return Response.json({id_token:identity,access_token:token,refresh_token:"refresh-mock",expires_in:3600,token_type:"Bearer",scope:grant?auth.get("scope"):"openid email"});
    }
    if(path===resource+"/models"){
      assert.equal(options.headers.Authorization,"Bearer "+token);
      return Response.json({models:[{visibility:"hide",slug:"hidden",display_name:"Hide"},{visibility:"list",slug:"gpt-6-test",display_name:"Test"}]});
    }
    if(path===issuer+"/api/accounts/oauth/revoke"){
      assert.equal(options.body.get("token"),"rotated-mock");revocations++;return new Response();
    }
    assert.equal(path,resource+"/responses");requests++;
    assert.equal(options.headers.get("authorization"),"Bearer "+token+"2");
    const body=JSON.parse(options.body);
    assert.equal(body.stream,true);assert.equal(body.store,false);assert.ok(Array.isArray(body.input));
    assert.equal(body.max_output_tokens,undefined);assert.equal(body.input[0].role,"user");
    if(requests===2)return new Response(null,{status:429});
    return new Response('data: {"type":"response.output_text.delta","delta":"{\\"ok\\":true}"}\n\ndata: {"type":"response.completed","response":{"status":"completed"}}\n\n',{headers:{"content-type":"text/event-stream"}});
  };
  const keyResponse=await saveTutorSettings(request({provider:"openai",model:"gpt-6-test",apiKey}));
  const init=await POST(request({action:"list"}));
  const cookie=[keyResponse,init].map(r=>r.headers.get("set-cookie").split(";")[0]).join("; ");
  const access=planAccess(request({},cookie),origin);
  const session=()=>loadStudySession(request({},cookie),{});
  const settings=async()=> (await getTutorSettings(request({},cookie))).json();
  async function run(action,id,model,status=200){
    const response=await POST(request({action,id,model},cookie));
    const data=await response.json();
    assert.equal(response.status,status,data.error);assert.doesNotMatch(JSON.stringify(data),/refresh-mock|test-only-|id_token|oaiapp_mock/);
    return data;
  }
  async function start(id){
    const login=await run("prepare",id);
    const redirect=await localFetch(login.url,{redirect:"manual"});
    const location=new URL(redirect.headers.get("location"));assert.equal(location.origin,issuer);
    auth=location.searchParams;
    assert.ok(auth.get("scope").includes(permission));assert.equal(auth.get("code_challenge_method"),"S256");
    return login.id;
  }
  const callback=(extra={code:"mock",client_id:client})=>localFetch(auth.get("redirect_uri")+"?"+new URLSearchParams({state:auth.get("state"),...extra}));
  const attempt=await start();
  assert.equal(auth.get("client_id"),"dynamic_agent_client");assert.equal(auth.get("agent_name_hint"),"Whyboard");
  const host=auth.get("ext_agent_host_id");assert.match(host,/^urn:uuid:/);
  assert.equal((await callback({state:"wrong"})).status,400);await callback({error:"access_denied"});
  await run("status",attempt,undefined,400);assert.equal(exchanges,0);
  denied=true;
  const blocked=await start();
  const page=await (await callback()).text();
  assert.match(page,/地区/);assert.doesNotMatch(page,/private-value/);
  assert.match((await run("status",blocked,undefined,400)).error,/地区/);
  assert.equal(exchanges,1);assert.equal((await run("list")).accounts.length,0);
  assert.equal((await session()).credential.apiKey,apiKey);
  denied=false;
  badNonce=true;const wrong=await start();await callback();await run("status",wrong,undefined,400);badNonce=false;
  assert.equal((await run("list")).accounts.length,0);
  const identity=await start();await callback();const id=(await run("status",identity)).account;
  assert.ok(id);assert.equal((await run("list")).accounts[0].enabled,false);
  await run("models",id,undefined,403);assert.equal((await session()).credential.apiKey,apiKey);
  grant=true;const consent=await start(id);assert.equal(auth.get("client_id"),client);assert.equal(auth.get("prompt"),"consent");
  assert.equal(auth.get("ext_agent_host_id"),host);assert.equal(auth.has("agent_name_hint"),false);
  await callback({code:"again"});assert.equal((await run("status",consent)).account,id);
  assert.deepEqual((await run("models",id)).models,[{id:"gpt-6-test",name:"Test"}]);
  await run("activate",id,"hidden",400);assert.equal((await session()).credential.apiKey,apiKey);
  assert.equal((await run("activate",id,"gpt-6-test")).welcome,true);
  await assert.rejects(testTutorSettings(request({},cookie),()=>assert.fail("不能测试旧 API 连接")),/切回原连接/);
  assert.equal((await run("activate",id,"gpt-6-test")).welcome,false);
  const {cloudStudy}=require("../whyboard.config.ts");
  const original=cloudStudy.enabled;
  cloudStudy.enabled=true;
  try {
    const selected=await switchTutorSource(request({source:"basic",model:"deepseek-flash"},cookie));
    const [preference,visitor]=selected.headers.getSetCookie().map(c=>c.split(";")[0]);
    const mixed=[cookie,preference,visitor].join("; ");
    const basic=await (await getTutorSettings(request({},mixed))).json();
    assert.ok(basic.shared && basic.configured && !basic.chatgpt);
    const restore=await POST(request({action:"activate",id,model:"gpt-6-test"},mixed));
    assert.equal(restore.status,200);
    assert.equal(restore.headers.get("set-cookie").split(";")[0],preference.split("=")[0]+"=");
    assert.equal((await (await getTutorSettings(request({},cookie+"; "+visitor))).json()).chatgpt,id);
    assert.equal(requests,0);
  } finally {cloudStudy.enabled=original;}
  subject="other";const changed=await start(id);await callback();await run("status",changed,undefined,400);
  assert.equal((await settings()).chatgpt,id);assert.doesNotMatch(JSON.stringify(await settings()),/test-only-|refresh-mock/);
  const db=join(home,".whyboard","chatgpt",access.id+".sqlite");
  assert.equal(statSync(db).mode&0o777,0o600);assert.doesNotMatch(readFileSync(db,"utf8"),/refresh-mock|test-only-|student@example/);
  await withPlan(access,state=>{state.accounts[0].tokens.expires=0;});
  const sessions=await Promise.all([session(),session(),session()]);assert.equal(refresh,1);
  const credential=sessions[0].credential;
  const query={instructions:"Return JSON",input:{task:"test"},timeoutMs:5000,maxOutputTokens:100};
  assert.deepEqual(await requestStructuredModel(credential,{...query,name:"check",schema:{type:"object"}}),{ok:true});
  await assert.rejects(requestModelText(credential,{...query,onText:()=>{}}),/ChatGPT 用量/);assert.equal(requests,2);
  assert.equal((await run("disconnect",id)).revoked,true);assert.equal(revocations,1);
  assert.equal((await settings()).configured,false);await assert.rejects(session(),/重新登录/);
  const again=await start(id);assert.equal(auth.get("client_id"),client);assert.equal(auth.has("id_token_hint"),false);
  subject="test";await callback();await run("status",again);
  assert.equal((await settings()).configured,false);
  await run("activate",id,"gpt-6-test");expired=true;
  await withPlan(access,state=>{state.accounts[0].tokens.expires=0;});
  await assert.rejects(session(),/重新登录/);assert.equal((await settings()).configured,false);
  await run("api");assert.equal((await session()).credential.apiKey,apiKey);
});
