import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import ts from "typescript";
import { guideFixture } from "./guide-fixture.mjs";

// Match Next's server-only condition, using the repository's installed TypeScript compiler.
const require = createRequire(import.meta.url);
require.extensions[".ts"] = (loaded, filename) => {
  const resolve = loaded.require.bind(loaded);
  loaded.require = name => name === "server-only" ? {} : resolve(name);
  loaded._compile(ts.transpileModule(readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, filename);
};
const { EXAMPLES } = require("../lib/whyboard/examples.ts");
const { startLocal, checkLocal, askLocal } = require("../lib/whyboard/local.ts");
const { ModelBoard } = require("../lib/whyboard/model.ts");
const { handleBoardPost } = require("../lib/whyboard/http.ts");
const { listModelIds, requestStructuredModel, testModelCredential, ModelProviderError } = require("../lib/tutor-provider-server.ts");
const { parseModelJson } = require("../lib/model-json.ts");
const { isGreetingOnly } = require("../lib/whyboard/input.ts");

const check = (planId, stepId, text) => checkLocal({ action: "check", planId, stepId, text });
const physics = "angular-momentum";
const series = "geometric-series";
const harmonic = "simple-harmonic";
const origin = "http://localhost:3000";
const configured = { owner: "mock-owner", credential: { provider: "openai", model: "mock-math", apiKey: "private-test-token" } };
const defaultServices = () => ({ board: new ModelBoard(), loadSession: async () => configured, invoke: async () => assert.fail("unexpected model call") });
function post(body, services = defaultServices(), changes = {}, raw = false) {
  const request = new Request(origin + "/api/whyboard", { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", ...changes }, body: raw ? body : JSON.stringify(body) });
  return handleBoardPost(request, services);
}
const draft = (title, result) => ({ title, result, conclusion: result, hint: "把上一步的关系代入。" });
const modelPlan = () => ({ kind: "derivation", message: "", title: "配方法", subject: "数学", steps: [draft("移项", "$x^2+bx=-c$"), draft("配成平方", "$(x+b/2)^2=b^2/4-c$")], answer: "移项后配平方，再讨论实数根的条件。", sections: [], prerequisites: [], links:["平方恒等式"], suggestions: ["为什么要补上系数一半的平方？"] });
const modelConcept = () => ({ kind: "concept", message: "判别式刻画实根的情形。", title:"判别式", subject:"数学", steps:[], answer:"", suggestions:["零判别式怎样理解？"], links:["二次方程"], prerequisites:[], sections:[{title:"重根",body:"判别式为零，对应两个重合的实根。"},{title:"交点",body:"抛物线此时与横轴相切。"}] });
const modelStart = { action: "start", source: "model", question: "推导一般二次方程的配方形式" };
const visualSession = {...configured,credential:{...configured.credential,model:"gpt-4o"}};
const photo={name:"手稿.png",text:"",image:"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="};

test("只凭文字核对 OCR：错误需引用对应页面，不接收图片、越界、猜测或含糊指令",async()=>{
  const pages=["这是清晰的积分公式：∫x dx。","分母为：� /","代入下式：\n可知速度为零。"];
  const input={action:"inspectOcr",source:"model",pages};
  const first={page:2,kind:"misread",quote:"� /"};
  const second={page:3,kind:"missing_formula",quote:"代入下式："};
  const calls=[];
  const send=issues=>post(input,{...defaultServices(),invoke:async(_,query)=>{calls.push(query);return {issues};}});
  assert.deepEqual(await (await send([])).json(),{kind:"ocrCheck",pages:[]});
  assert.deepEqual(await (await send([first,second])).json(),{kind:"ocrCheck",pages:[2,3]});
  for (const issue of [{page:1},{page:4},{kind:"math_error"},{quote:"未出现"},{quote:""}])assert.equal((await send([{...first,...issue}])).status,502);
  assert.equal(calls.length,7);
  assert.ok(calls.every(q=>q.name==="whyboard_inspect_ocr" && !q.pngDataUrl && !q.imageDataUrls));
  for(const extra of [{materials:[photo]},{pages:[photo.image]},{source:"local"},{pages:[""]},{pages:Array(5).fill("a")}])assert.equal((await post({...input,...extra})).status,400);
  assert.equal((await post(input,defaultServices(),{Origin:"https://example.org"})).status,403);
});

test("图文混排：图片只发给本次看图的模型，自动换行、无图追问和教案均不附图",async()=>{
  const calls=[];
  const services={...defaultServices(),loadSession:async()=>visualSession,invoke:async(_,query)=>{
    calls.push(query);
    if(query.name==="whyboard_start")return modelPlan();
    if(query.name==="whyboard_review_proof")return {conclusions:["图中才有"],complete:true,feedback:"图中配方正确。",hasMistake:false};
    return {message:"可以先看等式两端。"};
  }};
  const note={name:"说明.md",text:"检查两张图的符号"};
  const input={...modelStart,materials:[photo,note,{...photo,name:"图二.webp"}]};
  const blocked=await post(input);
  assert.equal(blocked.status,409);
  assert.match((await blocked.json()).message,/不支持看图/);
  for(const bad of [{image:"https://example.org/file"},{image:photo.image.slice(0,-4)},{image:photo.image.replace("png","jpeg")},
    {image:photo.image+"a".repeat(2400000)},{name:"a.txt"},{text:"不应回退成文字"}]) {
    assert.equal((await post({...input,materials:[{...photo,...bad}]},services)).status,400);
  }
  assert.equal((await post(input,services,{Origin:"https://example.org"})).status,403);
  assert.equal(calls.length,0);
  const reply=await (await post(input,services)).json();
  assert.doesNotMatch(JSON.stringify(reply),/data:image/);
  assert.deepEqual(calls[0].imageDataUrls,[photo.image,photo.image]);
  assert.equal(calls[0].imageDetail,"high");
  assert.deepEqual(calls[0].input.materials,[{name:photo.name,imageNumber:1},note,{name:"图二.webp",imageNumber:2}]);
  const proof={source:"model",action:"recognize",planId:reply.plan.id,text:"",materials:[photo]};
  assert.equal((await post(proof,services)).status,400);
  const checked=await (await post({...proof,review:true},services)).json();
  assert.deepEqual(checked.conclusions,[]);
  assert.equal(checked.complete,false);
  assert.match(checked.feedback,/图中/);
  assert.deepEqual(calls.at(-1).imageDataUrls,[photo.image]);
  const ask={action:"ask",source:"model",question:"解释一下",planId:reply.plan.id,activity:{page:"derivation"}};
  assert.equal((await post({...ask,materials:[photo]},services)).status,200);
  assert.deepEqual(calls.at(-1).imageDataUrls,[photo.image]);
  assert.equal((await post(ask,services)).status,200);
  assert.doesNotMatch(JSON.stringify(calls.at(-1)),/data:image|手稿.png/);
});

test("图谱直接看图，节点和补充细节须在读图依据中能定位",async()=>{
  const {handleAtlasImport}=require("../lib/knowledge-atlas/import-server.ts");
  const visualEvidence="图中惯性系下物体的合外力等于质量乘以加速度。";
  const point={id:"p1",title:"牛顿第二定律",subject:"物理",summary:visualEvidence,mode:"concept",quote:"合外力等于质量乘以加速度"};
  const send=(materials,session=visualSession)=>handleAtlasImport(new Request(origin+"/api/atlas/import",{
    method:"POST",headers:{Origin:origin,"Content-Type":"application/json"},body:JSON.stringify({action:"extract",materials}),
  }),{load:async()=>session,invoke:async(_,query)=>{
    assert.deepEqual(query.input,{name:photo.name});
    assert.deepEqual(query.imageDataUrls,[photo.image]);
    return {visualEvidence,topics:[{...point,details:[{kind:"property",body:"不在画面中",quote:"没有这条依据"}]},
      {...point,id:"p2",title:"惯性",quote:"另一本书上的话"}],links:[]};
  }});
  assert.equal((await send([photo,photo])).status,400);
  assert.equal((await send([photo],configured)).status,409);
  assert.deepEqual(await (await send([photo])).json(),{visualEvidence,topics:[point],links:[]});
});

test("整卷与订正可以只发图，文件名不能作为错因依据",async()=>{
  const {handleExamWork}=require("../lib/exam/work-server.ts");
  const topics=[{id:"math",title:"配方",subject:"数学",summary:""}];
  const questions=[{id:"q1",label:"第 1 题",text:"如何配成完全平方？"}];
  const send=action=>handleExamWork(new Request(origin+"/api/exam-work",{method:"POST",headers:{Origin:origin,"Content-Type":"application/json"},
    body:JSON.stringify({action,topics,questions,answer:"附图 1："+photo.name,materials:[photo],message:"再讲一下"})}),{
    load:async()=>visualSession,grade:async(_,query)=>{
      assert.deepEqual(query.imageDataUrls,[photo.image]);
      assert.doesNotMatch(JSON.stringify(query.input),/data:image/);
      return {grades:[{questionId:"q1",verdict:"incorrect",feedback:"检查一次项。",issues:[{quote:photo.name,topicId:"math",feedback:"错",reference:"平方"}]}]};
    }});
  for(const action of ["grade","repair"])assert.deepEqual((await (await send(action)).json()).grades[0].issues,[]);
  assert.equal((await send("ask")).status,400);
});

test("桌面伴读：保留同源限制，只有点评允许发送草稿，整理没有答案字段", async()=>{
  const input={action:"reading",source:"model",mode:"explain",question:"为什么要缩放？",quote:"QK"};
  const calls=[];
  const services={...defaultServices(),invoke:async(_,call)=>{
    calls.push(call);
    if(call.name==="whyboard_reading_outline")return {title:"缩放点积注意力",subject:"计算机",concepts:["方差","标准差"]};
    return {message:"先看标准差。"};
  }};
  assert.equal((await post(input,services,{Origin:"https://example.org"})).status,403);
  assert.equal((await post({...input,draft:"不要发送"},services)).status,400);
  assert.equal((await post({...input,source:"local"},services)).status,400);
  const organize={action:"reading",source:"model",mode:"organize",selections:["我的问题：为什么？","原文摘录：QK"]};
  assert.equal((await post({...organize,history:[]},services)).status,400);
  assert.equal((await post({...organize,selections:[]},services)).status,400);
  assert.equal(calls.length,0);
  for(const mode of ["ask","hint","explain","feedback"]){
    const payload={...input,mode,...(mode==="feedback"?{draft:"我的推导"}:mode==="ask"?{history:[{role:"user",content:"上一轮"}]}:{})};
    const response=await post(payload,services);
    assert.deepEqual(await response.json(),{kind:"answer",message:"先看标准差。"});
    assert.equal(calls.at(-1).input.draft,payload.draft);
    assert.deepEqual(calls.at(-1).input.history,payload.history);
  }
  const result=await (await post(organize,services)).json();
  assert.deepEqual(result,{kind:"readingOutline",title:"缩放点积注意力",subject:"计算机",concepts:["方差","标准差"]});
  assert.deepEqual(calls.at(-1).input,{selections:organize.selections});
  assert.deepEqual(Object.keys(calls.at(-1).schema.properties),["title","subject","concepts"]);
});

test("伴读知识点随答案一次识别，无主题或编号不合法仍保留答案",async()=>{
  const input={action:"reading",source:"model",mode:"annotate",question:"为什么守恒？",lines:["循环坐标"],topics:["物理 · 广义动量"]};
  const answer={lines:[],style:"none",message:"它的时间导数为零。"};
  let count=0;
  const send=async knowledge=>(await post(input,{...defaultServices(),invoke:async(_,q)=>{
    count++;assert.deepEqual(q.input.topics,[{index:1,name:input.topics[0]}]);assert(q.schema.properties.knowledge);
    return {...answer,knowledge};
  }})).json();
  assert.equal((await send({match:1,title:"共轭动量",subject:"物理"})).knowledge.match,1);
  assert.equal((await send({match:0,title:"循环坐标",subject:"力学"})).knowledge.subject,"物理");
  for(const k of [{match:0,title:"",subject:"其他"},{match:2,title:"甲",subject:"数学"},{match:0,title:"https://example.org",subject:"其他"}]){
    assert.deepEqual(await send(k),{kind:"annotation",...answer});
  }
  assert.equal(count,5);
  assert.equal((await post({...input,topics:Array(151).fill("X")})).status,400);
});

test("伴读记入笔记：只接受本轮问答与有限片段，匹配只可追加或跳过，不能改名或指定任意 ID",async()=>{
  const entry={title:"循环坐标",subject:"物理",excerpt:"拉格朗日量不显含该坐标。"};
  const input={action:"reading",source:"model",mode:"note",question:"为什么？",answer:"广义动量守恒。",topic:"循环坐标",recent:[entry]};
  const newNote={match:0,title:"广义动量",subject:"力学",heading:"守恒条件",body:"当 $q$ 为循环坐标时，广义动量守恒。"};
  const send=(change,raw=newNote)=>post({...input,...change},{...defaultServices(),invoke:async(_,q)=>{
    assert.equal(q.name,"whyboard_reading_note");assert.equal(q.pngDataUrl,undefined);
    if(q.input.recent.length)assert.deepEqual(q.input.recent,[{index:1,...entry}]);
    return raw;
  }});
  assert.equal((await post(input,defaultServices(),{Origin:"https://example.org"})).status,403);
  for(const change of [{cropPng:"x"},{history:[]},{lines:[]},{recent:Array(11).fill(entry)},{recent:[{...entry,excerpt:"x".repeat(701)}]},{recent:[{...entry,id:"fake"}]}])assert.equal((await send(change)).status,400);
  assert.equal((await (await send({recent:[]})).json()).subject,"物理");
  const supplement=await (await send({},{...newNote,match:1})).json();
  assert.equal(supplement.title,entry.title);assert.equal(supplement.body,newNote.body);
  assert.equal((await (await send({},{...newNote,match:1,body:"",heading:""})).json()).body,"");
  for(const change of [{match:2},{match:-1},{body:""},{id:"other"},{body:"<script>bad</script>"}])assert.equal((await send({},{...newNote,...change})).status,502);
});

test("屏幕旁批：只允许选区文字，画线限于实际行号",async()=>{
  const input={action:"reading",source:"model",mode:"annotate",question:"划出关键的一句",lines:["计算点积。","除以标准差。"]};
  const calls=[];
  let lines=[2,2];
  const services={...defaultServices(),invoke:async(_,query)=>{calls.push(query);return {message:"缩放使方差稳定。",lines,style:"circle"};}};
  for(const change of [{image:"pixels"},{lines:[]},{lines:[" "]},{lines:Array(121).fill("a")},{lines:["a".repeat(12001)]}]){
    assert.equal((await post({...input,...change},services)).status,400);
  }
  assert.equal(calls.length,0);
  assert.deepEqual(await (await post(input,services)).json(),{kind:"annotation",style:"circle",lines:[2],message:"缩放使方差稳定。"});
  const plain={style:"none",lines:[],message:"目的是控制方差。"};
  const ordinary=await post({...input,question:"为什么要除以标准差？"},{...services,invoke:async()=>plain});
  assert.deepEqual(await ordinary.json(),{...plain,kind:"annotation"});
  const screen=await post({...input,screen:true,question:"下面这步为什么？"},{...services,invoke:async(_,q)=>{
    assert.match(q.instructions,/当前屏幕的本机 OCR/);
    assert.equal(q.pngDataUrl,undefined);
    return {...plain,lines:[2]};
  }});
  assert.deepEqual(await screen.json(),{...plain,lines:[2],kind:"annotation"});
  assert.equal((await post({...input,screen:true,cropPng:"iVBORw0KGgo"},services)).status,400);
  assert.equal((await post({...input,question:"  "},services)).status,400);
  assert.deepEqual(calls[0].input.lines,[{line:1,text:input.lines[0]},{line:2,text:input.lines[1]}]);
  lines=[3];
  assert.equal((await post(input,services)).status,502);
  const diagram={points:[{x:10,y:20,label:"A"},{x:90,y:80,label:"B"}],edges:[{from:1,to:2,arrow:true}]};
  const result={message:"从 A 到 B。",style:"underline",lines:[1],steps:["先定位 A。","沿箭头找到 B。"],diagram};
  const respond=extra=>post(input,{...services,invoke:async()=>({...result,...extra})});
  assert.deepEqual(await (await respond({})).json(),{...result,kind:"annotation"});
  assert.equal((await (await respond({ink:"red"})).json()).ink,undefined);
  assert.equal((await (await respond({ink:"violet"})).json()).ink,"violet");
  assert.equal((await respond({ink:"#FF1111"})).status,502);
  for(const invalid of [{steps:Array(5).fill("多余")},{diagram:{...diagram,edges:[{from:1,to:3,arrow:false}]}},{diagram:{...diagram,points:[...diagram.points,{x:-1,y:10,label:"越界"}]}},{diagram:{...diagram,svg:"<script>"}}])assert.equal((await respond(invalid)).status,502);
});

test("伴读解释守恒量：含长公式的步骤一次返回，完整保留给下一问",async()=>{
  const input={action:"reading",source:"model",mode:"annotate",screen:true,question:"怎么突然冒出来一个守恒量",lines:["L 不显含坐标 q，所以 p 是守恒量。"]};
  const steps=[String.raw`把条件 $\partial L/\partial q=0$ 代入欧拉–拉格朗日方程，得到 $$\frac{d}{dt}\left(\frac{\partial L}{\partial \dot q}\right)=0$$`,
    String.raw`括号里的量就是广义动量 $p=\partial L/\partial \dot q$，它的时间导数为零，所以沿运动轨迹保持不变。`];
  const result={style:"none",message:"守恒量是从运动方程里读出来的。",steps,lines:[1]};
  const calls=[];
  const services={...defaultServices(),invoke:async(_,query)=>{calls.push(query.input);return {...result,ink:"auto",diagram:{points:[],edges:[]}};}};
  const first=await post(input,services);
  assert.deepEqual(await first.json(),{kind:"annotation",...result});
  assert.equal(calls.length,1);
  const content=[result.message,...steps.map((s,i)=>`${i+1}. ${s}`)].join("\n");
  const history=[{role:"user",content:input.question},{role:"assistant",content}];
  assert.equal((await post({...input,question:"为什么是广义动量？",history},services)).status,200);
  assert.deepEqual(calls[1].history,history);
});

test("伴读文字回答：忽略无法绘制的附加图，按追问记录的完整长度核对，仍拦截危险内容",async()=>{
  const input={action:"reading",source:"model",mode:"annotate",question:"为什么？",lines:["推导"]};
  const message="推导".repeat(100);
  const result={style:"none",message,lines:[]};
  const respond=extra=>post(input,{...defaultServices(),invoke:async()=>({...result,...extra})});
  const diagram={points:[{x:101,y:0,label:"点"}],edges:[]};
  assert.deepEqual(await (await respond({diagram,ink:"default",steps:null})).json(),{kind:"annotation",...result});
  const steps=Array(5).fill("说明");
  assert.deepEqual((await (await respond({steps})).json()).steps,steps);
  const step="📝".repeat(898);
  assert.equal((await respond({steps:[step]})).status,200);
  for(const extra of [{steps:[step+"字"]},{steps:["<script>bad</script>"]},{message:"<img src=x>"},{steps:[{}]},{steps:Array(9).fill("说明")}]){
    const response=await respond(extra);
    assert.equal(response.status,502);
    assert.match((await response.json()).message,/2000|第 1 步|伴读回答|讲解步骤/);
  }
});

test("框选公式：附图独立发送，保留单侧极限和积分顺序，拒绝越界、错误排版与纯文本模型",async()=>{
  const cropPng="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const input={action:"reading",source:"model",mode:"annotate",question:"识别原式",lines:[],cropPng};
  const box={left:10,top:20,right:900,bottom:950};
  const latex=String.raw`\lim_{x\to 0^+}\frac{1}{x^2}\int_0^x\frac{t}{\sqrt{1+t^4}}\,dt`;
  const result={lines:[],regions:[box],latex,message:"请核对右极限。",style:"underline"};
  const calls=[];
  const services={...defaultServices(),loadSession:async()=>({...configured,credential:{...configured.credential,model:"gpt-4o"}}),invoke:async(_,q)=>{calls.push(q);return result;}};
  assert.equal((await post(input)).status,409);
  assert.equal((await post(input,services,{Origin:"https://example.org"})).status,403);
  for(const value of ["url",cropPng.slice(0,-4),cropPng+"X",cropPng+"A".repeat(760000)])assert.equal((await post({...input,cropPng:value},services)).status,400);
  assert.equal(calls.length,0);
  assert.deepEqual(await (await post(input,services)).json(),{...result,kind:"annotation"});
  assert.equal(calls[0].pngDataUrl,"data:image/png;base64,"+cropPng);
  assert.equal(calls[0].imageDetail,"high");
  const only=await post(input,{...services,invoke:async()=>({...result,message:""})});
  assert.equal((await only.json()).latex,latex);
  const explanation="因为 $p$ 的时间导数为零，它在运动过程中保持不变。";
  const explained=await post(input,{...services,invoke:async()=>({...result,latex:"p",message:explanation})});
  assert.equal((await explained.json()).message,explanation);
  const overBudget=await post(input,{...services,invoke:async()=>({...result,latex:"p",message:"字".repeat(1996)})});
  assert.equal(overBudget.status,502);
  assert.equal(JSON.stringify(calls[0].input).includes(cropPng),false);
  assert.match(calls[0].instructions,/单侧符号/);
  const derivative=String.raw`\begin{aligned}\left[1+\left(\frac{dy}{dx}\right)^2\right]y&=C\\\frac{dy}{dx}&=\sqrt{\frac{C-y}{y}}\end{aligned}`;
  const math=await post(input,{...services,invoke:async()=>({...result,style:"none",regions:[],latex:derivative})});
  assert.equal((await math.json()).latex,derivative);
  for(const formula of [String.raw`\int_0^1\int_{x^2}^x e^{x+y}\,dy\,dx`,String.raw`\lim_{n\to\infty}\sum_{k=1}^n\frac{k}{n^2+k^2}`,String.raw`\begin{pmatrix}1&x^2\\y_i&\sqrt{a+b}\end{pmatrix}`]){
    const r=await post(input,{...services,invoke:async()=>({...result,latex:formula})});
    assert.equal((await r.json()).latex,formula);
  }
  for(const bad of [{regions:[{...box,left:-1}]},{regions:[{...box,bottom:10}]},{latex:"\\frac{"},{latex:"<script>"},{regions:[box,box,box,box]}]){
    assert.equal((await post(input,{...services,invoke:async()=>({...result,...bad})})).status,502);
  }
  const unclear=await post(input,{...services,invoke:async()=>({...result,regions:[],latex:"",message:"积分上限被截断，请重新框选。"})});
  assert.equal((await unclear.json()).latex,undefined);
});

async function isolatedSettings(t) {
  const os = require("node:os");
  const { mkdtemp, readdir, rm, stat } = require("node:fs/promises");
  const { join } = require("node:path");
  const home = await mkdtemp(join(os.tmpdir(), "whyboard-settings-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  t.mock.method(os, "homedir", () => home);
  const variables = ["WHYBOARD_DESKTOP_ID","WHYBOARD_STUDY_PROXY","WHYBOARD_ENABLE_CLOUD","WHYBOARD_SHARED_DEEPSEEK_KEY","WHYBOARD_SHARED_SITE","WHYBOARD_SHARED_PER_USER","WHYBOARD_SHARED_DAILY","WHYBOARD_XHY_GPT_KEY","WHYBOARD_XHY_GPT_PER_USER","WHYBOARD_RELAY_ONLY","WHYBOARD_DISABLE_OFFICIAL","APP_ORIGIN","SUPABASE_URL","SUPABASE_PUBLISHABLE_KEY"];
  for (const name of variables) {
    const old = process.env[name];
    delete process.env[name];
    t.after(() => { if (old === undefined) delete process.env[name]; else process.env[name] = old; });
  }
  process.env.WHYBOARD_SHARED_SITE = "";
  return { dir:join(home,".whyboard"), readdir, stat, join };
}

test("本机默认连接跨端口恢复，隔离浏览器，不回传密钥，删除后失效", async t => {
  const { dir, readdir, stat, join } = await isolatedSettings(t);
  const { getTutorSettings, saveTutorSettings, loadTutorCredentialSession, deleteTutorSettings } = require("../lib/tutor-credential-server.ts");
  const request = (method, cookie = "", body, persist = false, site = origin) =>
    new Request(site + "/api/tutor/settings" + (persist ? "?default=1" : method === "PUT" ? "?temporary=1" : ""), {
      method, headers: { origin: site, cookie, "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
  const cookie = response => response.headers.get("set-cookie").split(";")[0];
  const { apiKey, ...config } = configured.credential;
  const temporary = await saveTutorSettings(request("PUT", "", configured.credential));
  assert.equal((await (await getTutorSettings(request("GET"))).json()).configured, false);
  const saved = await saveTutorSettings(request("PUT", cookie(temporary), config, true));
  assert.equal((await saved.json()).localDefault, true);
  const files = await readdir(dir);
  assert.equal(files.length, 1);
  if (process.platform !== "win32") assert.equal((await stat(join(dir, files[0]))).mode & 0o777, 0o600);

  const site = "http://127.0.0.1:3012";
  const first = await getTutorSettings(request("GET", "", undefined, false, site));
  const second = await getTutorSettings(request("GET", "", undefined, false, site));
  assert.ok(!(await first.text()).includes(apiKey));
  const browser = token => request("POST", token, undefined, false, site);
  const a = await loadTutorCredentialSession(browser(cookie(first)));
  const b = await loadTutorCredentialSession(browser(cookie(second)));
  assert.deepEqual(a.credential, configured.credential);
  assert.notEqual(a.owner, b.owner);
  await assert.rejects(saveTutorSettings(request("PUT", "", { ...config, provider: "deepseek" }, true)), {status:400});
  const remote = await getTutorSettings(request("GET", "", undefined, false, "http://example.org"));
  assert.equal((await remote.json()).configured, false);
  const override = await saveTutorSettings(request("PUT", "", {...configured.credential, model:"temporary"}));
  const restored = await deleteTutorSettings(request("DELETE", cookie(override)));
  assert.equal((await restored.json()).model, config.model);
  await deleteTutorSettings(request("DELETE", cookie(saved), undefined, true));
  assert.deepEqual(await readdir(dir), []);
  assert.equal(await loadTutorCredentialSession(browser(cookie(first))), null);
});

test("个人 API 默认加密保存，隔离本机和 HTTPS 浏览器，换模型沿用密钥，移除后旧 Cookie 失效", async t => {
  const {dir,join}=await isolatedSettings(t);
  const api=require("../lib/tutor-credential-server.ts");
  process.env.WHYBOARD_SHARED_DEEPSEEK_KEY="shared-credential-for-tests";
  const profile={provider:"custom",model:"course-model",providerName:"课程",baseUrl:"https://api.example.org/v1",protocol:"chat"};
  for (const site of [origin,"https://study.example.org"]) {
    const req=(method,cookie="",body,host=site)=>new Request(host+"/api/tutor/settings",{
      method,headers:{origin:host,cookie,"Content-Type":"application/json"},body:JSON.stringify(body),
    });
    const secret="test-secret-for-personal-api";
    const saved=await api.saveTutorSettings(req("PUT","",{...profile,apiKey:secret}));
    const header=saved.headers.get("set-cookie");
    const cookie=header.split(";")[0];
    assert.match(header,/HttpOnly/);
    assert.match(header,/Max-Age=31536000/);
    if (site.startsWith("https")) assert.match(header,/; Secure/);
    assert.ok(!header.includes(secret) && !(await saved.text()).includes(secret));
    const db=readFileSync(join(dir,"personal-models.sqlite"));
    assert.ok(!db.includes(secret) && !db.includes(cookie.split("=")[1]));
    const own=await api.getTutorSettings(req("GET",cookie));
    assert.equal((await own.json()).model,profile.model);
    assert.equal((await (await api.getTutorSettings(req("GET"))).json()).basic,undefined);
    if (site===origin) {
      const otherPort=await api.getTutorSettings(req("GET",cookie,undefined,"http://localhost:3190"));
      assert.equal((await otherPort.json()).model,profile.model);
    }
    await assert.rejects(api.saveTutorSettings(req("PUT",cookie,{...profile,baseUrl:"https://other.example.org/v1"})),{status:400});
    const updated=await api.saveTutorSettings(req("PUT",cookie,{...profile,model:"new-model"}));
    const current=updated.headers.get("set-cookie").split(";")[0];
    assert.equal(await api.loadTutorCredentialSession(req("POST",cookie)),null);
    const session=await api.loadTutorCredentialSession(req("POST",current));
    assert.equal(session.credential.apiKey,secret);
    assert.equal(session.credential.model,"new-model");
    const deleted=await api.deleteTutorSettings(req("DELETE",current));
    assert.equal((await deleted.json()).configured,false);
    assert.equal(await api.loadTutorCredentialSession(req("POST",current)),null);
  }
});

test("本机与旧版独立服务不能使用遗留密钥或设备身份启用付费转发",async t=>{
  await isolatedSettings(t);
  const api=require("../lib/tutor-credential-server.ts");
  const {requestModelText}=require("../lib/tutor-provider-server.ts");
  process.env.WHYBOARD_SHARED_DEEPSEEK_KEY="mock-legacy-only";
  process.env.WHYBOARD_XHY_GPT_KEY="mock-legacy-gpt";
  t.mock.method(globalThis,"fetch",()=>assert.fail("unexpected network request"));
  for(const mode of ["0","1"]){
    process.env.WHYBOARD_RELAY_ONLY=mode;
    const req=new Request(origin+"/api/whyboard",{method:"POST",headers:{origin,"x-whyboard-visitor":"a".repeat(43),"x-whyboard-model":"deepseek-flash"}});
    await assert.rejects(api.getOfficialCatalog(req),{status:409});
    assert.equal((await api.loadStudySession(req,modelStart)).status,403);
  }
  await assert.rejects(requestModelText({provider:"deepseek",model:"deepseek-flash",apiKey:"mock-legacy-only",
    sharedQuota:{owner:"device",perUser:40}},{instructions:"test",input:{},maxOutputTokens:10,timeoutMs:1000}),{code:"request"});
});

test("桌面关闭官方模型时不公布、启用或转发任何共享连接",async t=>{
  await isolatedSettings(t);
  const {getOfficialCatalog,getTutorSettings,switchTutorSource,loadStudySession}=require("../lib/tutor-credential-server.ts");
  process.env.WHYBOARD_DISABLE_OFFICIAL="1";
  process.env.WHYBOARD_SHARED_DEEPSEEK_KEY="fixture-disabled-deepseek";
  process.env.WHYBOARD_XHY_GPT_KEY="fixture-disabled-gpt";
  process.env.WHYBOARD_SHARED_SITE="https://study.example.org";
  t.mock.method(globalThis,"fetch",()=>assert.fail("unexpected network request"));
  const endpoint=origin+"/api/tutor/settings";
  for(const model of ["deepseek-flash","gpt-6.2-sol"]){
    const request=new Request(endpoint,{method:"POST",headers:{origin,"content-type":"application/json"},body:JSON.stringify({source:"basic",model})});
    assert.equal((await (await getTutorSettings(request)).json()).basic,undefined);
    await assert.rejects(()=>getOfficialCatalog(request),{status:409});
    await assert.rejects(()=>switchTutorSource(request),{status:409});
    const relay=new Request(origin+"/api/whyboard",{method:"POST",headers:{origin,"x-whyboard-visitor":"a".repeat(43),"x-whyboard-model":model}});
    assert.equal((await loadStudySession(relay,modelStart)).status,403);
  }
  delete process.env.WHYBOARD_SHARED_DEEPSEEK_KEY;
  delete process.env.WHYBOARD_XHY_GPT_KEY;
  await assert.rejects(()=>getOfficialCatalog(new Request(endpoint)),{status:409});
});

test("桌面官方线路仅接受本机系统代理，代理异常时不会切换线路",async t=>{
  await isolatedSettings(t);
  const {getOfficialCatalog}=require("../lib/tutor-credential-server.ts");
  const req=new Request(origin+"/api/tutor/settings/official");
  process.env.WHYBOARD_DESKTOP_ID="test.local";
  process.env.WHYBOARD_ENABLE_CLOUD="1";
  delete process.env.WHYBOARD_SHARED_SITE;
  let direct=0;
  const proxied=[];
  t.mock.method(globalThis,"fetch",async()=>{direct++;throw Error()});
  t.mock.method(require("node:https"),"request",(url,opts)=>{
    proxied.push([url,opts.agent.options.proxyEnv.HTTPS_PROXY]);
    throw Error("offline");
  });
  for(const proxy of ["http://other.invalid:8080","http://127.0.0.1:99999","http://127.0.0.1:8080/path","http://127.0.0.1:8888"]){
    process.env.WHYBOARD_STUDY_PROXY=proxy;
    await assert.rejects(getOfficialCatalog(req),{status:503});
  }
  assert.equal(direct,0);
  assert.deepEqual(proxied,[["https://whyboard-api.3946156470.workers.dev/api/tutor/settings/official","http://127.0.0.1:8888"]]);
});

test("下载版只转发学习请求，隔离 Cookie 和个人密钥并保留流式响应",async t=>{
  await isolatedSettings(t);
  const {getTutorSettings,loadStudySession,switchTutorSource} = require("../lib/tutor-credential-server.ts");
  const site=require("../whyboard.config.ts").publicStudySite;
  process.env.WHYBOARD_ENABLE_CLOUD="1";
  process.env.WHYBOARD_SHARED_SITE=site;
  t.mock.method(require("../lib/account-server.ts"),"authClient",async()=>assert.fail("官方模型无需账户"));
  const endpoint=origin+"/api/tutor/settings";
  const sent=[];
  t.mock.method(globalThis,"fetch",async (url, options)=>{
    if(url===site+"/api/tutor/settings/official"){
      assert.equal(options.credentials,"omit");assert.equal(options.headers,undefined);
      return Response.json({models:["gpt-6.2-sol"],dailyLimits:{"gpt-6.2-sol":20}});
    }
    sent.push({url,options});
    return new Response('{"type":"result","value":{}}\n',{headers:{"Content-Type":"application/x-ndjson","Set-Cookie":"forbidden=1"}});
  });
  const before=await (await getTutorSettings(new Request(endpoint))).json();
  assert.equal(before.basic.site,site);assert.equal(before.configured,false);
  const select=await switchTutorSource(new Request(endpoint,{method:"POST",headers:{origin,"content-type":"application/json"},body:JSON.stringify({source:"basic",model:"gpt-6.2-sol"})}));
  const cookies=select.headers.getSetCookie();
  assert.equal(cookies.length,2);
  assert.ok(cookies.every(c=>/HttpOnly/i.test(c) && /SameSite=Strict/i.test(c)));
  const [preference,visitor]=cookies.map(c=>c.split(";")[0]);
  const cookie=["user=private-local",preference,visitor].join("; ");
  const settings=await (await getTutorSettings(new Request(endpoint,{headers:{cookie}}))).json();
  assert.equal(settings.sharedSite,site);assert.equal(settings.configured,true);
  const request=new Request(origin+"/api/whyboard",{method:"POST",headers:{origin,cookie,
    "Content-Type":"application/json",Authorization:"Bearer fake-local-only",Accept:"application/x-ndjson"}});
  const response=await loadStudySession(request,modelStart);
  assert.equal(await response.text(),'{"type":"result","value":{}}\n');
  assert.equal(response.headers.get("set-cookie"),null);
  assert.equal(sent[0].url,site+"/api/whyboard");
  const {headers,body,redirect}=sent[0].options;
  assert.equal(redirect,"error");
  assert.deepEqual(JSON.parse(body),modelStart);
  assert.ok(!JSON.stringify(headers).includes(cookie.split(";")[0].split("=")[1]));
  assert.equal(headers["x-whyboard-model"],"gpt-6.2-sol");
  assert.ok(!JSON.stringify(headers).includes("fake-local-only"));
  const relayed = new Request(request.url,{method:"POST",headers:{origin,cookie,"x-whyboard-guest":headers["x-whyboard-guest"]}});
  assert.equal((await loadStudySession(relayed,modelStart)).status,403);
  assert.match(headers["x-whyboard-guest"],/^[a-f0-9]{64}$/);
  assert.doesNotMatch(JSON.stringify(headers),/authorization|cookie|x-whyboard-visitor|private-local/i);
  assert.ok(!JSON.stringify(headers).includes(visitor.split("=")[1]));
  const missing=new Request(request.url,{method:"POST",headers:{origin,cookie:preference}});
  assert.equal((await loadStudySession(missing,modelStart)).status,409);
  assert.equal((await (await getTutorSettings(missing)).json()).configured,false);
  process.env.WHYBOARD_SHARED_SITE="https://elsewhere.example.org";
  assert.equal((await loadStudySession(request,modelStart)).status,503);
  assert.equal(sent.length,1);
});

test("官方线路区分建立连接失败、等待回复失败、非预期网页及正文中断，不自动补发",async t=>{
  await isolatedSettings(t);
  const {loadStudySession,switchTutorSource}=require("../lib/tutor-credential-server.ts");
  const {DesktopConnectionError}=require("../lib/desktop-fetch-server.ts");
  process.env.WHYBOARD_ENABLE_CLOUD="1";
  delete process.env.WHYBOARD_SHARED_SITE;
  let send,calls=0;
  t.mock.method(globalThis,"fetch",async url=>{
    if(url.endsWith("/settings/official"))return Response.json({models:["gpt-6.2-sol"],dailyLimits:{"gpt-6.2-sol":20}});
    calls++;return send();
  });
  const select=await switchTutorSource(new Request(origin+"/api/tutor/settings",{method:"POST",headers:{origin,"content-type":"application/json"},body:JSON.stringify({source:"basic",model:"gpt-6.2-sol"})}));
  const cookie=select.headers.getSetCookie().map(c=>c.split(";")[0]).join("; ");
  for(const [response,code] of [
    [()=>{throw new DesktopConnectionError();},"WB-01"],
    [()=>{throw Error("private");},"WB-02"],
    [()=>new Response("private",{headers:{"content-type":"text/html"}}),"WB-03"],
    [()=>new Response("private",{status:524}),"WB-04"],
    [()=>new Response(new ReadableStream({start(c){c.error(Error("private"));}}),{headers:{"content-type":"application/x-ndjson"}}),"WB-05"],
  ]){
    send=response;calls=0;
    const req=new Request(origin+"/api/whyboard",{method:"POST",headers:{origin,cookie}});
    const actual=await loadStudySession(req,modelStart);
    const {message}=await actual.json();
    assert.match(message,new RegExp(code));assert.doesNotMatch(message,/private/);assert.equal(calls,1);
  }
});

test("官方桌面转发先交付跨字节的正文，后续中断保留 WB-05 且不补发",{timeout:4000},async t=>{
  await isolatedSettings(t);
  const {loadStudySession,switchTutorSource}=require("../lib/tutor-credential-server.ts");
  const {readStudyResponse,streamType}=require("../lib/whyboard/stream.ts");
  process.env.WHYBOARD_ENABLE_CLOUD="1";
  delete process.env.WHYBOARD_SHARED_SITE;
  let calls=0;
  const gate=Promise.withResolvers();
  t.mock.method(globalThis,"fetch",async (url,options)=>{
    if(url.endsWith("/settings/official"))return Response.json({models:["gpt-6.2-sol"],dailyLimits:{"gpt-6.2-sol":40}});
    calls++;
    assert.equal(options.headers["x-whyboard-lesson"],"split");
    return new Response(new ReadableStream({async start(c){
      const bytes=new TextEncoder().encode('{"type":"preview","value":{"title":"","body":"先读正文"}}\n{"type":"res');
      for(const byte of bytes)c.enqueue(Uint8Array.of(byte));
      await gate.promise;
      c.error(Error("private"));
    }}),{headers:{"content-type":streamType}});
  });
  const selected=await switchTutorSource(new Request(origin+"/api/tutor/settings",{method:"POST",headers:{origin,"content-type":"application/json"},body:JSON.stringify({source:"basic",model:"gpt-6.2-sol"})}));
  const cookie=selected.headers.getSetCookie().map(c=>c.split(";")[0]).join("; ");
  const req=new Request(origin+"/api/whyboard",{method:"POST",headers:{origin,cookie,accept:streamType,"x-whyboard-lesson":"split"}});
  const result=await readStudyResponse(await loadStudySession(req,modelStart),value=>{assert.equal(value.body,"先读正文");gate.resolve();});
  assert.equal(result.status,503);assert.match(result.data.message,/WB-05/);assert.doesNotMatch(result.data.message,/private/);assert.equal(calls,1);
});

test("正文独立保存，辅助失败不重做正文，恢复后仅整理已核对的文本与候选节点",async()=>{
  const {lessonSnapshot}=require("../lib/whyboard/resume.ts");
  const {readStudyResponse,streamType}=require("../lib/whyboard/stream.ts");
  const services=defaultServices(),calls=[];
  const {kind,title,message,sections,answer,subject,links,suggestions}=modelConcept();
  services.invoke=async(_,query)=>{
    calls.push(query.name);
    if(query.name==="whyboard_start"){
      assert.deepEqual(query.schema.required,["message","kind","title","answer","sections"]);
      return {kind,title,message,sections,answer};
    }
    assert.equal(query.name,"whyboard_support");
    assert.equal(query.singleAttempt,true);
    assert.match(query.input.current.content,/重合的实根/);
    assert.doesNotMatch(JSON.stringify(query.input),/原始资料/);
    if(calls.length===3){
      assert.deepEqual(query.schema.required,["connections"]);
      return {connections:[{id:"root",relation:"prerequisite"}]};
    }
    return {subject,links,suggestions,prerequisites:[{title:"实根",body:"实数范围的解。"}],connections:[{id:"wrong",relation:"prerequisite"}]};
  };
  const response=await post({...modelStart,materials:[{name:"原始资料.md",text:"原始资料"}]},services,{accept:streamType,"x-whyboard-lesson":"split"});
  const {data:{plan}}=await readStudyResponse(response);
  assert.deepEqual(plan.suggestions,[]);assert.equal(plan.sections.length,2);
  assert.deepEqual(calls,["whyboard_start"]);
  const prepare=(planId,retryFields)=>post({source:"model",action:"prepare",stage:"atlas",planId,retryFields,atlasTopics:[{id:"root",title:"实根",subject:"数学",summary:""}]},services);
  const partial=await (await prepare(plan.id)).json();
  assert.equal(partial.atlas,undefined);
  assert.deepEqual(partial.missingSupport,["connections"]);
  assert.deepEqual(partial.support.suggestions,suggestions);
  assert.deepEqual(await (await prepare(plan.id)).json(),partial);
  const lesson=lessonSnapshot({...plan,...partial.support,subject:partial.subject});
  const {planId}=await (await post({action:"resume",source:"model",target:"openai",model:"mock-math",lesson},services)).json();
  const data=await (await prepare(planId,partial.missingSupport)).json();
  assert.deepEqual(data.support.suggestions,suggestions);assert.deepEqual(data.atlas.parentIds,["root"]);
  assert.equal(data.support.prerequisiteNotes[0].title,"实根");assert.equal(data.subject,subject);
  assert.deepEqual(await (await prepare(planId)).json(),data,"丢失的辅助回复可直接取回");
  assert.deepEqual(calls,["whyboard_start","whyboard_support","whyboard_support"]);
});

test("辅助整理逐项清理重复、空白、单值和非法文本，不因重复关联多调模型",async()=>{
  const services=defaultServices();
  const topics=Array.from({length:150},(_,i)=>({id:`t${i}`,title:`知识 ${i}`,subject:"数学",summary:"例".repeat(180)}));
  let calls=0;
  services.invoke=async(_,query)=>{
    if(query.name==="whyboard_start")return modelPlan();
    calls++;
    assert.deepEqual(query.input.candidates.map(t=>t.id),topics.map(t=>t.id));
    assert.ok(query.input.candidates.reduce((n,t)=>n+t.summary.length,0)<=6000);
    const note={title:" 移项 ",body:"变号后移到另一侧。"};
    return {subject:" 数学 ",suggestions:[" 试一试？ ","试一试？","",null,"<script>x</script>","字".repeat(181)],links:" 二次方程 ",
      prerequisites:[null,{title:"不完整"},note,note],connections:[{id:" t149 ",relation:" RELATED "},{id:"t149",relation:"related"}]};
  };
  const {plan}=await (await post(modelStart,services,{"x-whyboard-lesson":"split"})).json();
  const result=await (await post({action:"prepare",stage:"atlas",source:"model",planId:plan.id,atlasTopics:topics},services)).json();
  assert.deepEqual(result.support,{suggestions:["试一试？"],links:["二次方程"],prerequisiteNotes:[{title:"移项",body:"变号后移到另一侧。"}]});
  assert.deepEqual(result.atlas.relatedIds,["t149"]);
  assert.equal(result.missingSupport,undefined);
  assert.equal(calls,1);
});

test("图谱与可用追问先落地，重试只补缺失的标签，不重做关联、不覆盖已核对的内容",async()=>{
  const services=defaultServices(),calls=[];
  services.invoke=async(_,q)=>{
    if(q.name==="whyboard_start")return modelPlan();
    calls.push(q);
    if(calls.length===1)return {subject:"数学",prerequisites:[],suggestions:["如何移项？"],links:[],connections:[{id:"p",relation:"same"}]};
    assert.deepEqual(q.schema.required,["links"]);
    assert.deepEqual(q.input.candidates,[]);
    return {links:["配方"],suggestions:["覆盖"],connections:[{id:"bad",relation:"same"}]};
  };
  const {plan}=await (await post(modelStart,services,{"x-whyboard-lesson":"split"})).json();
  const input={action:"prepare",stage:"atlas",source:"model",planId:plan.id,atlasTopics:[]};
  const result=await (await post({...input,atlasTopics:[{id:"p",title:"配方法",subject:"数学",summary:""}]},services)).json();
  assert.equal(result.atlas.topicId,"p");
  assert.deepEqual(result.missingSupport,["links"]);
  for(const retryFields of [[],["links","links"],["invalid"],"links",["__proto__"]])assert.equal((await post({...input,retryFields},services)).status,400);
  const retry={...input,retryFields:result.missingSupport};
  const complete=await (await post(retry,services)).json();
  assert.equal(complete.missingSupport,undefined);
  assert.deepEqual(complete.atlas,result.atlas);
  assert.deepEqual(complete.support.suggestions,["如何移项？"]);
  assert.deepEqual(complete.support.links,["配方"]);
  assert.deepEqual(await (await post(retry,services)).json(),complete);
  assert.equal(calls.length,2);
});

test("同时打开同一课共用整理请求，重试回执丢失后先取回已补好的部分",async()=>{
  const services=defaultServices(),started=Promise.withResolvers(),release=Promise.withResolvers();
  let calls=0;
  services.invoke=async(_,q)=>{
    if(q.name==="whyboard_start")return modelPlan();
    if(++calls===1){
      started.resolve();
      await release.promise;
      return {subject:"数学",prerequisites:[],suggestions:[],links:[],connections:[{id:"p",relation:"related"}]};
    }
    if(calls===2)return {links:["配方"],suggestions:[]};
    assert.deepEqual(q.schema.required,["suggestions"]);
    return {suggestions:["怎样检验？"]};
  };
  const {plan}=await (await post(modelStart,services,{"x-whyboard-lesson":"split"})).json();
  const prepare=async retryFields=>(await post({source:"model",action:"prepare",stage:"atlas",planId:plan.id,retryFields,
    atlasTopics:retryFields ? [] : [{id:"p",title:"实根",subject:"数学",summary:""}]},services)).json();
  const first=prepare();
  await started.promise;
  const second=prepare();
  await new Promise(resolve=>setImmediate(resolve));
  release.resolve();
  const partial=await first;
  assert.deepEqual(await second,partial);
  assert.deepEqual(partial.missingSupport,["suggestions","links"]);
  assert.equal(calls,1);
  const oneLeft=await prepare(partial.missingSupport);
  assert.deepEqual(oneLeft.missingSupport,["suggestions"]);
  assert.deepEqual(await prepare(partial.missingSupport),oneLeft);
  assert.equal(calls,2);
  const done=await prepare(oneLeft.missingSupport);
  assert.deepEqual(done.atlas,partial.atlas);
  assert.deepEqual(done.support.links,["配方"]);
  assert.deepEqual(done.support.suggestions,["怎样检验？"]);
  assert.equal(calls,3);
});

test("空图谱无需模型生成空关联；冲突的合并指令不能写入图谱",async()=>{
  const services=defaultServices();
  services.invoke=async(_,q)=>{
    if(q.name==="whyboard_start")return modelConcept();
    if(q.input.candidates.length===0)assert.ok(!q.schema.required.includes("connections"));
    return {subject:"数学",links:["实根"],suggestions:["为什么？"],connections:[{id:"p",relation:"same"},{id:"p",relation:"dependent"}]};
  };
  for(const atlasTopics of [[],[{id:"p",title:"实根",subject:"数学",summary:""}]]){
    const {plan}=await (await post(modelStart,services,{"x-whyboard-lesson":"split"})).json();
    const data=await (await post({action:"prepare",stage:"atlas",source:"model",planId:plan.id,atlasTopics},services)).json();
    if(atlasTopics.length){assert.deepEqual(data.missingSupport,["connections"]);assert.equal(data.atlas,undefined);}
    else {assert.equal(data.missingSupport,undefined);assert.match(data.atlas.topicId,/^atlas-/);}
    assert.deepEqual(data.support.links,["实根"]);
  }
});

test("官方模型必须确认，拒绝任意目标和跨站操作，切回个人 API 时保留原连接",async t=>{
  await isolatedSettings(t);
  const api=require("../lib/tutor-credential-server.ts");
  process.env.WHYBOARD_ENABLE_CLOUD="1";
  delete process.env.WHYBOARD_SHARED_SITE;
  t.mock.method(globalThis,"fetch",async url=>{
    assert.equal(url,"https://whyboard-api.3946156470.workers.dev/api/tutor/settings/official");
    return Response.json({models:["deepseek-flash"],dailyLimits:{"deepseek-flash":40}});
  });
  const req=(cookie="",body,method="POST",source=origin)=>new Request(origin+"/api/tutor/settings",{method,
    headers:{origin:source,cookie,"content-type":"application/json"},body:JSON.stringify(body)});
  const cookie=r=>r.headers.get("set-cookie").split(";")[0];
  const choice={source:"basic",model:"deepseek-flash"};
  const personal=cookie(await api.saveTutorSettings(req("",configured.credential,"PUT")));
  assert.deepEqual((await api.loadStudySession(req(personal),modelStart)).credential,configured.credential);
  await assert.rejects(api.switchTutorSource(req(personal,choice,"POST","https://other.invalid")),{status:403});
  await assert.rejects(api.switchTutorSource(req(personal,{...choice,baseUrl:"https://other.invalid"})),{status:400});
  await assert.rejects(api.switchTutorSource(req(personal,{...choice,model:"gpt-6.2-sol"})),{status:409});
  const selected=personal+"; "+cookie(await api.switchTutorSource(req(personal,choice)));
  await assert.rejects(api.loadTutorCredentialSession(req(selected)),{status:409});
  await assert.rejects(api.deleteTutorSettings(req(selected)),{status:409});
  await assert.rejects(api.testTutorSettings(req(selected),()=>assert.fail()),{status:409});
  assert.equal((await api.loadStudySession(req(selected),modelStart)).status,403);
  assert.match((await api.switchTutorSource(req(selected,{source:"api"}))).headers.get("set-cookie"),/Max-Age=0/);
  assert.deepEqual((await api.loadStudySession(req(personal),modelStart)).credential,configured.credential);
});

test("自由演算只生成连续讲解，换行只摘录有出处的关键结论，恢复后仍能核对全文",async()=>{
  const {lessonSnapshot}=require("../lib/whyboard/resume.ts");
  const example=modelPlan();
  delete example.steps;
  const calls=[];
  const services={...defaultServices(),invoke:async(_,call)=>{
    calls.push(call);
    if (call.name==="whyboard_start") return example;
    if (call.name==="whyboard_recognize") return {conclusions:["另一份稿件","2a=b","2a=b","x²+bx=-c","a=b/2","b/2"],complete:true};
    if (call.name==="whyboard_review_proof") return {conclusions:["a=b/2"],complete:true,feedback:"交叉项算错了。",hasMistake:true,prerequisiteMistakes:[]};
    assert.fail(call.name);
  }};
  const {plan}=await (await post({...modelStart,mode:"derivation"},services)).json();
  assert.equal(calls[0].schema.properties.steps,undefined);
  assert.deepEqual(plan.steps,[]);
  assert.equal(plan.answer,example.answer);
  const materials=[{name:"计算稿.txt",text:"于是 a=b/2"}];
  const text="移项后 x²+bx=-c\n平方中的系数满足 2a=b\n";
  const input={action:"recognize",source:"model",planId:plan.id,text,materials,review:false};
  const reply=await (await post(input,services)).json();
  assert.deepEqual(reply,{kind:"findings",conclusions:["x²+bx=-c","2a=b","a=b/2"],complete:false});
  assert.deepEqual(calls[1].input.lesson,{title:plan.title,question:modelStart.question});
  assert.deepEqual(calls[1].schema.required,["conclusions","complete"]);
  assert.equal(calls[1].input.text,text);
  assert.deepEqual(calls[1].input.materials,materials);
  const lesson=lessonSnapshot(plan);
  assert.deepEqual(lesson.steps,[]);
  const resumed=await (await post({action:"resume",source:"model",lesson,target:"openai",model:"mock-math"},services)).json();
  const checked=await (await post({...input,planId:resumed.planId,review:true},services)).json();
  assert.equal(calls[2].name,"whyboard_review_proof");
  assert.deepEqual(checked,{kind:"findings",conclusions:["a=b/2"],complete:false,feedback:"交叉项算错了。",hasMistake:true});
});

test("结论只定位完整的数和变量，过滤重叠或外部内容，按原稿和附件的出现顺序排列",()=>{
  const {locateFindings}=require("../lib/whyboard/free-proof.ts");
  const text="mx=2\nx=20\nx=2.5\ny=3\n所以x=2。\n![图](file.png)";
  const found=locateFindings(["z=4","x=2","![图](file.png)","x=2","y=3","3","m=1"],text,[{name:"纸稿",text:"得出 z=4"}]);
  assert.deepEqual(found.map(item=>item.quote),["y=3","x=2","z=4"]);
  assert.equal(found[1].start,text.lastIndexOf("x=2"));
  assert.equal(found[2].file,0);
});

test("换行识别可无结论或仅有附件，拒绝越界草稿、伪造步骤和不相关的学习数据",async()=>{
  let count=0;
  const services={...defaultServices(),invoke:async(_,call)=>{
    count++;
    return call.name==="whyboard_start" ? {...modelPlan(),steps:[]} : {conclusions:[],complete:true};
  }};
  const {plan}=await (await post(modelStart,services)).json();
  const input={source:"model",planId:plan.id,action:"recognize",text:"我准备先从几何入手"};
  for (const patch of [{},{text:"",materials:[{name:"work.md",text:"暂时没有结论。"}]}]) {
    assert.deepEqual(await (await post({...input,...patch},services)).json(),{kind:"findings",conclusions:[],complete:false});
  }
  for (const patch of [{source:"local"},{stepId:"s1"},{text:" "},{text:"字".repeat(24001)},{review:"true"},{prerequisites:[]},
    {action:"ask",question:"怎么做",text:undefined,activity:{page:"settings"}},
    {action:"ask",question:"怎么做",text:undefined,activity:{page:"quiz",apiKey:"不应出现"}},
    {action:"ask",question:"怎么做",text:undefined,activity:{page:"quiz"},materials:[{name:"input.md",text:"无关文件"}]}]) {
    assert.equal((await post({...input,...patch},services)).status,400);
  }
  assert.equal(count,3);
});

test("问 AI 收到当前页面、正在写的最后一行和演算附件，复述草稿和小题草稿分开传递",async()=>{
  const calls=[];
  const services={...defaultServices(),invoke:async(_,call)=>{
    calls.push(call);
    if (call.name==="whyboard_start") return call.input.mode==="concept" ? modelConcept() : {...modelPlan(),steps:[]};
    return {message:"先看你写的这个条件。"};
  }};
  const {plan}=await (await post(modelStart,services)).json();
  const materials=[{name:"原稿.md",text:"根据图形可知…"}];
  const proof={action:"ask",source:"model",planId:plan.id,question:"我写到这里对吗？",
    activity:{page:"derivation",focus:"正在自由推导。"},draft:"文字\n".repeat(3500)+"a=b/2",materials};
  assert.equal((await post(proof,services)).status,200);
  const {input}=calls.at(-1);
  assert.equal(input.draft,proof.draft);
  assert.deepEqual(input.materials,materials);
  assert.deepEqual(input.activity,proof.activity);
  assert.equal(input.lesson.steps,undefined);
  const concept=await (await post({...modelStart,mode:"concept"},services)).json();
  for (const page of ["recall","quiz","nodes","concept","guide"]) {
    const activity={page,focus:page==="nodes"?"我选了 B":"判别式"};
    const draft=page==="recall" ? "正在复述".repeat(800) : page==="quiz" ? "重根" : undefined;
    const result=await post({action:"conceptAsk",source:"model",planId:concept.plan.id,activity,draft,question:"从哪儿开始？"},services);
    assert.equal(result.status,200);
    assert.deepEqual(calls.at(-1).input.activity,activity);
    assert.equal(calls.at(-1).input.draft,draft);
    assert.equal(calls.at(-1).input.materials,undefined);
  }
});

test("新学习只调用已连接的模型，同一次生成完整教学和关键问题，模式由模型识别",async()=>{
  const services=defaultServices();
  const calls=[];
  let kind="derivation";
  services.invoke=async (_credential,request)=>{
    calls.push(request);
    return {...(kind==="derivation" ? modelPlan() : modelConcept()),guide:guideFixture()};
  };
  const unconfigured=await post(guidedStart,{...services,loadSession:async()=>null});
  assert.equal(unconfigured.status,409);
  assert.equal((await post({...guidedStart,source:"local"},services)).status,400);
  assert.deepEqual(calls,[]);
  for (kind of ["derivation","concept"]) {
    const result=await post(guidedStart,services);
    assert.equal(result.status,200);
    const {plan,kind:received}=await result.json();
    assert.equal(received,kind);
    assert.equal(plan.source,"model");
    assert.deepEqual(plan.guide,guideFixture());
    const call=calls.at(-1);
    assert.ok(call.schema.required.includes("guide"));
    assert.equal(call.input.mode,undefined);
    assert.match(call.instructions,/收起原文也能做/);
    assert.equal(call.name,"whyboard_start");
  }
  assert.equal(calls.length,2);
});

test("讲解先返回，关键问题和全量图谱关系在后台一次准备",async()=>{
  const services=defaultServices();
  const calls=[];
  const atlasTopics=Array.from({length:60},(_,index)=>({id:`old-${index}`,title:`旧知识点 ${index}`,subject:"数学",summary:"简短定义。"}));
  services.invoke=async(_credential,request)=>{
    calls.push(request);
    if(request.name==="whyboard_start") return modelPlan();
    if(request.name==="whyboard_guide") return guideFixture();
    assert.equal(request.name,"whyboard_atlas_compare");
    assert.equal(request.input.candidates.length,atlasTopics.length);
    assert.deepEqual(request.input.candidates.map(candidate=>candidate.title),atlasTopics.map(candidate=>candidate.title));
    return {connections:[
      {id:"old-0",relation:"same",reason:"与当前学习目标相同。"},
      {id:"old-1",relation:"prerequisite",reason:"配方前需要理解平方恒等式。"},
      {id:"old-2",relation:"related",reason:"二者都使用完全平方结构。"},
      {id:"old-3",relation:"dependent",reason:"后续可以把配方用于求最值。"},
    ]};
  };
  const started=await post({...modelStart,source:"model"},services);
  assert.equal(started.status,200);
  const initial=await started.json();
  assert.equal(initial.plan.guide,undefined);
  assert.equal(initial.plan.atlas,undefined);
  assert.deepEqual(calls.map(call=>call.name),["whyboard_start"]);
  const prepared=await post({action:"prepare",source:"model",planId:initial.plan.id,atlasTopics},services);
  assert.equal(prepared.status,200);
  const result=await prepared.json();
  assert.deepEqual(calls.map(call=>call.name),["whyboard_start","whyboard_guide","whyboard_atlas_compare"]);
  assert.equal(result.kind,"prepared");
  assert.equal(result.planId,initial.plan.id);
  assert.deepEqual(result.atlas.parentIds,["old-1"]);
  assert.deepEqual(result.atlas.relatedIds,["old-2"]);
  assert.deepEqual(result.atlas.dependentIds,["old-3"]);
  assert.deepEqual(result.atlas.mergedIds,[]);
});

test("关键问题无效时只补一次模型请求，仍无效就退回问题，不能生成本机内容",async()=>{
  const services=defaultServices();
  const calls=[];
  let valid=true;
  services.invoke=async (_credential,call)=>{
    calls.push(call);
    if (call.name==="whyboard_start") return modelPlan();
    return valid ? guideFixture() : {entry:"read"};
  };
  const first=await post(guidedStart,services);
  assert.equal(first.status,200);
  assert.deepEqual(calls.map(call=>call.name),["whyboard_start","whyboard_guide"]);
  assert.equal(calls[1].input.lesson,modelPlan().answer);
  assert.equal((await first.json()).plan.guide.checks.length,2);
  valid=false;
  const failed=await post(guidedStart,services);
  assert.equal(failed.status,502);
  const body=await failed.json();
  assert.match(body.message,/关键问题/);
  assert.equal(body.plan,undefined);
  assert.equal(calls.length,4);
});

test("自由回答只核对当前用户原教案中的题目，客户端不能更换答案或伪造前置错因",async()=>{
  const services=defaultServices();
  const calls=[];
  const prerequisite={id:"atlas-square",title:"完全平方公式",subject:"数学",summary:"展开平方时保留交叉项。"};
  const text="一次项是3x";
  const issue={topicId:prerequisite.id,quote:text,feedback:"少了一个交叉项。",prompt:"乘法中有几个交叉项？",reference:"两个。"};
  let passed=false;
  services.invoke=async (_credential,call)=>{
    calls.push(call);
    if (call.name==="whyboard_start") return {...modelPlan(),guide:guideFixture()};
    return {passed,feedback:"交叉项来自两次乘法。",prerequisiteMistakes:[issue,{...issue,topicId:"unrelated"},{...issue,quote:"不存在的内容"}]};
  };
  const {plan}=await (await post(guidedStart,services)).json();
  const turn={action:"respond",source:"model",planId:plan.id,key:"main-0",text,prerequisites:[prerequisite]};
  const response=await post(turn,services);
  assert.equal(response.status,200);
  const result=await response.json();
  assert.deepEqual(result.prerequisiteMistakes,[issue]);
  assert.equal(result.kind,"response");
  assert.equal(calls.at(-1).name,"whyboard_respond");
  assert.equal(calls.at(-1).input.reference,"$6x$");
  assert.equal(calls.at(-1).input.submitted,text);
  for (const invalid of [{key:"retry-9"},{key:"__proto__"},{text:" "},{text:"a".repeat(1201)},{source:"local"},{reference:"3x"},{passed:true}]) {
    assert.equal((await post({...turn,...invalid},services)).status,400);
  }
  assert.equal((await post({...turn,key:"main-2"},services)).status,409);
  assert.equal((await post(turn,{...services,loadSession:async()=>({...configured,owner:"another"})})).status,410);
  assert.equal((await post(turn,{...services,loadSession:async()=>({...configured,credential:{...configured.credential,model:"other"}})})).status,409);
  assert.equal(calls.length,2);
  passed=true;
  const correct=await (await post({...turn,key:"practice",text:"2"},services)).json();
  assert.equal(correct.passed,true);
  assert.equal(correct.prerequisiteMistakes,undefined);
  assert.equal(calls.at(-1).input.prompt,guideFixture().practice.prompt);
});

test("完整推导的追问收到实际全文，引用必须来自当前讲解",async()=>{
  const services=defaultServices();
  const calls=[];
  services.invoke=async (_credential,call)=>{
    calls.push(call);
    return call.name==="whyboard_start" ? {...modelPlan(),guide:guideFixture()} : {message:"两边要同时加上同一个数。"};
  };
  const {plan}=await (await post(guidedStart,services)).json();
  const turn={action:"ask",source:"model",planId:plan.id,quote:"移项后配平方",question:"为什么这样处理？"};
  assert.equal((await post(turn,services)).status,200);
  assert.equal(calls.at(-1).input.lesson.answer,plan.answer);
  assert.equal(calls.at(-1).input.quote,turn.quote);
  assert.equal((await post({...turn,quote:"讲解中没有这句话。"},services)).status,409);
  assert.equal(calls.length,2);
});

const {readGuide,learningEntry,questionFor}=require("../lib/whyboard/guide.ts");
const {beginGuide,moveGuide,nextAttempt,currentKey,restoreProgress,progressLabel,guideEvents,hasIndependentPass}=require("../lib/whyboard/progress.ts");
const guidedStart={...modelStart,mode:"auto",guided:true,atlasTopics:[]};

test("短问候不会启动完整学习请求，但具体主题照常学习",()=>{
  for (const text of ["你好","您好！","哈喽","Hello.","在吗？"]) assert.equal(isGreetingOnly(text),true,text);
  for (const text of ["导数","你好，讲讲导数","What is a derivative?","谢谢，解释一下微积分"])
    assert.equal(isGreetingOnly(text),false,text);
});

test("单入口尊重先讲或先试的意图，不用一道题推断学生等级",()=>{
  for (const question of ["我第一次接触导数","我没基础，讲讲矩阵","我不会推导这个公式","我想先看完整推导","先别出题，帮我理解","不要先考我","复习之前请从头讲"]) {
    assert.equal(learningEntry(question,"try",true),"read",question);
  }
  for (const question of ["帮我复习","我想先试一下","我还没学过，但先让我自己试试","考考我","不用先讲这道题","先给我出一道题"]) {
    assert.equal(learningEntry(question,"read"),"try",question);
  }
  assert.equal(learningEntry("导数","intro"),"intro");
  assert.equal(learningEntry("为什么要先考虑边界条件？","intro"),"intro");
  assert.equal(learningEntry("导数","intro",true),"try");
  assert.equal(learningEntry("导数","read",true),"read");
  assert.equal(learningEntry("导数是什么","intro",true),"intro");
  assert.equal(learningEntry("请解释一下","intro",true),"intro");
});

test("关键问题需要不同的题面、三个可区分选项、有效的答案键和完整讲解",()=>{
  const ok=guideFixture();
  assert.deepEqual(readGuide(ok),ok);
  assert.equal(questionFor(ok,"main-2"),undefined);
  assert.equal(questionFor(ok,"unknown"),undefined);
  for (const change of [
    g=>{g.entry="beginner";},g=>{g.checks=[];},g=>{g.lead="";},
    g=>{g.checks[0].retry=g.checks[0].main;},g=>{g.practice.correct="D";},
    g=>{g.practice.choices=["$x$"," $x$","$y$"];},g=>{g.practice.choices.pop();},
    g=>{g.practice.choices[1]="[链接](https://example.org)";},g=>{g.practice.prompt="<script>alert(1)</script>";},
    g=>{g.checks[0].main.explanation="";},g=>{g.practice.other=true;},g=>{delete g.checks[1].retry;},
  ]) {
    const bad=guideFixture();change(bad);
    assert.equal(readGuide(bad),undefined);
  }
});

test("阅读可暂停，错题换问法，提示、补讲、独立通过以及加练分开记账",()=>{
  const {foldMemory,normalizeEvent}=require("../lib/learning-agent/state.ts");
  const {focusEvent}=require("../lib/learning-agent/drills.ts");
  const guide=guideFixture("read");
  const plan={...modelPlan(),question:modelStart.question,source:"model",id:"model-fixture",guide,
    atlas:{topicId:"atlas-square",title:"配方法",parentIds:[],relatedIds:[],dependentIds:[],mergedIds:[]}};
  const events=[];
  let state=beginGuide(guide);
  function act(action) {
    for (const event of guideEvents(plan,"session",guide,state,action)) events.push(normalizeEvent({...event,at:1000+events.length}));
    state=moveGuide(guide,state,action);
    assert.deepEqual(restoreProgress(guide,JSON.parse(JSON.stringify(state))),state);
  }
  const answer=choice=>act(nextAttempt(guide,state,choice));
  assert.equal(state.phase,"read");
  assert.throws(()=>nextAttempt(guide,state,0));
  act("pause");
  assert.equal(state.phase,"paused");
  assert.deepEqual(events.map(e=>e.assessment),["read"]);
  act("try");
  act("hint");
  answer(0);
  assert.equal(state.phase,"fix");
  act("try");
  assert.equal(currentKey(state),"retry-0");
  answer(0);
  assert.equal(state.attempts[1].support,"retry");
  assert.equal(currentKey(state),"main-1");
  assert.equal(moveGuide(guide,state,"practice").phase,"test");
  answer(2);
  assert.equal(state.attempts[2].support,"read");
  assert.equal(progressLabel(guide,state),"初步学习完成");
  assert.equal(events.at(-1).assisted,true);
  const topic=foldMemory(events,1020)[0];
  assert.equal(hasIndependentPass(topic),false);
  assert.equal(focusEvent(topic).reviewPrompt,guide.checks[0].main.prompt);
  act("practice");
  answer(1);
  assert.equal(state.phase,"result");
  assert.equal(events.at(-1).kind,"mistake");
  assert.equal(events.at(-1).stepId,"guide-practice");
  act("summary");
  act("practice");
  assert.equal(state.phase,"result");
  assert.equal(events.filter(e=>e.id.endsWith(":completed")).length,1);
  assert.equal(progressLabel(guide,state),"已完成加练");
});

test("单独答对一小步不能替代独立完成，损坏的进度无法跳过问题",()=>{
  const guide=guideFixture("try");
  const plan={...modelPlan(),question:modelStart.question,source:"model",id:"model-abc"};
  const start=beginGuide(guide);
  const events=[];
  const act=(state,choice)=>{
    const answer=nextAttempt(guide,state,choice);
    events.push(...guideEvents(plan,"test",guide,state,answer));
    return moveGuide(guide,state,answer);
  };
  const first=act(start,1);
  assert.equal(hasIndependentPass({events,status:"learned"}),false);
  const done=act(first,2);
  assert.equal(hasIndependentPass({events,status:"learned"}),true);
  assert.equal(hasIndependentPass({events,status:"weak"}),false);
  assert.equal(hasIndependentPass({events,status:"learned"},"different-focus"),false);
  assert.equal(done.phase,"done");
  for (const bad of [null,{...first,phase:"done"},{...done,phase:"test"},{...first,phase:"fix"},
    {...done,attempts:done.attempts.toReversed()},{...first,hints:["main-9"]},
    {...first,attempts:[{...first.attempts[0],key:"retry-0"}]},{...start,phase:"result"}]) {
    assert.deepEqual(restoreProgress(guide,bad),start);
  }
  const miss=act(start,0);
  const retry=moveGuide(guide,miss,"try");
  const retryMiss=act(retry,1);
  const again=moveGuide(guide,retryMiss,"try");
  assert.equal(currentKey(again),"main-0");
  assert.deepEqual(restoreProgress(guide,again),again);
  assert.equal(nextAttempt(guide,again,1).support,"retry");
});

test("联网教案只能选择一级学科，首次使用的学科可以进入图谱",async()=>{
  const services = defaultServices();
  let existing = false;
  services.invoke = async (_credential,request)=>{
    if (request.name==="whyboard_start") {
      assert.deepEqual(request.input.subjects, existing ? ["化学"] : []);
      const allowed=request.schema.properties.subject.enum;
      for (const subject of ["数学","物理","生物","机械","计算机","其他"]) assert.ok(allowed.includes(subject));
      assert.ok(!allowed.includes("变分法"));
      assert.ok(!allowed.includes("计算机科学"));
      assert.match(request.instructions,/禁止新造学科/);
      return {...modelConcept(),title:"化学平衡",subject:existing?"理科":"Chemistry"};
    }
    assert.ok(existing,"首次学习不需要比对任何预置节点");
    return {connections:request.input.candidates.filter(item=>item.id==="atlas-chemistry")
      .map(item=>({id:item.id,relation:"same",reason:"同一平衡概念。"}))};
  };
  const request={...modelStart,question:"什么是化学平衡？",mode:"concept",atlasTopics:[]};
  const first=await (await post(request,services)).json();
  assert.equal(first.plan.subject,"化学");
  existing=true;
  const repeated=await (await post({...request,atlasTopics:[{id:"atlas-chemistry",title:"化学平衡",subject:"化学",summary:"正反应与逆反应的速率相等。"}]},services)).json();
  assert.equal(repeated.plan.atlas.topicId,"atlas-chemistry");
  assert.equal(repeated.plan.subject,"化学");
});

test("不遵从枚举的陌生学科标签只归入其他",async()=>{
  const services=defaultServices();
  services.invoke=async ()=>({...modelPlan(),subject:"AI 临时命名/我的第二套分类"});
  const response=await post(modelStart,services);
  assert.equal(response.status,200);
  assert.equal((await response.json()).plan.subject,"其他");
});

test("模型给变分法回复复合学科时，归入现有的数学学科",async()=>{
  const services=defaultServices();
  services.invoke=async (_credential,request)=>{
    if (request.name==="whyboard_start") return {...modelPlan(),title:"欧拉–拉格朗日方程",subject:"理论力学/变分法"};
    assert.equal(request.input.current.subject,"数学");
    return {connections:[]};
  };
  const response=await post({...modelStart,question:"从变分法推导欧拉–拉格朗日方程",atlasTopics:[]},services);
  assert.equal(response.status,200);
  assert.equal((await response.json()).plan.subject,"数学");
});

test("模型仅返回有作答原句支持的图谱前置错因，同一前置点只保留一次", async () => {
  const services = defaultServices();
  const prerequisite = {id:"atlas-square",title:"完全平方公式",subject:"数学",summary:"展开平方时保留交叉项。"};
  const text = "(x+1)^2=x^2+1";
  const issue = {topicId:prerequisite.id,quote:text,feedback:"展开时漏掉了交叉项。",prompt:"展开 $(a+b)^2$。",reference:"$a^2+2ab+b^2$"};
  services.invoke = async (_credential, request) => {
    if (request.name==="whyboard_start") return modelPlan();
    assert.deepEqual(request.input.prerequisites,[prerequisite]);
    return {decision:"retry",message:"请核对平方展开。",targetStepId:"",branchSteps:[],
      prerequisiteMistakes:[{...issue,topicId:"unrelated"},{...issue,quote:"未提交的式子"},issue,issue]};
  };
  const {plan} = await (await post(modelStart,services)).json();
  const response = await post({action:"check",source:"model",planId:plan.id,stepId:"s1",text,prerequisites:[prerequisite]},services);
  assert.equal(response.status,200);
  const result = await response.json();
  assert.deepEqual(result.prerequisiteMistakes,[issue]);
});

test("步骤核对接受仅由附件组成的作答，并从中验证前置错因", async () => {
  const services = defaultServices();
  const prerequisite = { id: "atlas-square", title: "完全平方公式", subject: "数学", summary: "展开平方时保留交叉项。" };
  const issue = { topicId: prerequisite.id, quote: "(x+1)^2=x^2+1", feedback: "展开时漏掉了交叉项。", prompt: "展开 $(a+b)^2$。", reference: "$a^2+2ab+b^2$" };
  const materials = [{ name: "手写稿.png", text: issue.quote }];
  services.invoke = async (_credential, request) => {
    if (request.name === "whyboard_start") return modelPlan();
    assert.equal(request.name, "whyboard_check");
    assert.equal(request.input.text, "");
    assert.deepEqual(request.input.materials, materials);
    return { decision: "retry", message: "请核对平方展开。", targetStepId: "", branchSteps: [], prerequisiteMistakes: [issue] };
  };
  const { plan } = await (await post(modelStart, services)).json();
  const check = { action: "check", source: "model", planId: plan.id, stepId: "s1", text: "", prerequisites: [prerequisite] };
  const response = await post({ ...check, materials }, services);
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).prerequisiteMistakes, [issue]);
  assert.equal((await post(check, services)).status, 400);
  assert.equal((await post({ ...check, source: "local", materials }, services)).status, 400);
  assert.equal((await post({ ...check, materials: [{ name: "手写稿.md", text: "字".repeat(15_001) }] }, services)).status, 400);
});

test("开始联网学习时遵守附件数量与长度限制", async () => {
  const materials = [{ name: "课堂笔记.pdf", text: "# 已知条件\n\n$a=2$。" }];
  const services = defaultServices();
  services.invoke = async (_credential, request) => {
    assert.deepEqual(request.input.materials, materials);
    assert.equal(request.input.question, modelStart.question);
    return modelPlan();
  };
  assert.equal((await post({ ...modelStart, materials }, services)).status, 200);
  assert.equal((await post({ ...modelStart, source: "local", materials })).status, 400);
  assert.equal((await post({ ...modelStart, materials: Array(5).fill(materials[0]) })).status, 400);
  assert.equal((await post({ ...modelStart, materials: [{ ...materials[0], text: "字".repeat(6001) }] })).status, 400);
  const { attachmentDisplayName } = require("../lib/whyboard/attachments.ts");
  const markdown = [
    {name:"课程笔记.md",text:"字".repeat(15_000)},
    {name:attachmentDisplayName("长".repeat(158)+".MARKDOWN"),text:"字".repeat(15_000)},
  ];
  let received;
  const markdownServices = {...services, invoke: async (_credential, request) => {
    received = request.input.materials;
    return modelPlan();
  }};
  assert.equal((await post({ ...modelStart, materials:markdown },markdownServices)).status,200);
  assert.deepEqual(received,markdown);
  assert.equal((await post({ ...modelStart, materials:[{...markdown[0],text:"字".repeat(15_001)}] })).status,400);
});

test("联网新题一次比对全部已有节点，只返回有关联的主题和关系", async () => {
  const atlasTopics = Array.from({length:60}, (_, index) =>
    ({id:`old-${index}`,title:`历史知识点 ${index}`,subject:"数学",summary:"用于全量覆盖验证。"}));
  let graphCalls=0;
  const services = defaultServices();
  services.invoke = async (_credential, request) => {
    if (request.name === "whyboard_start") return modelPlan();
    assert.equal(request.name,"whyboard_atlas_compare");
    graphCalls++;
    assert.equal(request.input.current.title,"配方法");
    assert.equal(request.input.candidates.length,atlasTopics.length);
    const relations = {"old-1":"same", "old-2":"same", "old-3":"prerequisite", "old-4":"dependent", "old-5":"related"};
    assert.deepEqual(request.input.candidates.map(({id})=>id),atlasTopics.map(({id})=>id));
    return {connections:Object.entries(relations).map(([id,relation])=>({id,relation,reason:"用平方恒等式解释配方的具体操作。"}))};
  };
  const response = await post({...modelStart,atlasTopics},services);
  assert.equal(response.status,200);
  const {plan} = await response.json();
  assert.equal(graphCalls,1);
  assert.equal(plan.atlas.topicId,"old-1");
  assert.deepEqual(plan.atlas.mergedIds,["old-2"]);
  assert.deepEqual(plan.atlas.parentIds,["old-3"]);
  assert.deepEqual(plan.atlas.dependentIds,["old-4"]);
  assert.deepEqual(plan.atlas.relatedIds,["old-5"]);
});

test("图谱关联回复引用未知节点时拒绝提交", async () => {
  const services = defaultServices();
  services.invoke = async (_credential,request) => request.name === "whyboard_start" ? modelPlan() :
    {connections:[{id:"not-a-candidate",relation:"related",reason:"模型编造了节点。"}]};
  const response = await post({...modelStart,atlasTopics:[{id:"prior",title:"配方法应用",subject:"数学",summary:""}]},services);
  assert.equal(response.status,502);
  assert.match((await response.json()).message,/没有完成知识图谱关联判断/);
});

for (const example of EXAMPLES) {
  test(`本地「${example.title}」的公开步骤均能完整重放`, () => {
    const { plan } = startLocal(example.question);
    assert.equal(plan.id, example.id);
    assert.equal(plan.source, "local");
    assert.ok(plan.answer.includes("$"));
    assert.ok(plan.suggestions.length);
    for (const [i, step] of plan.steps.entries()) {
      const reply = check(plan.id, step.id, step.result);
      assert.equal(reply.verdict, "next", JSON.stringify({ step, reply }));
      assert.deepEqual(reply.completedStepIds, [step.id]);
      assert.equal(reply.nextStepId, plan.steps[i + 1]?.id ?? null);
    }
  });
}

test("完整公式决定对错，拒绝反序叉乘、点乘、缺号、尾项、否定和矛盾", () => {
  const bad = [[physics, "definition", "角动量定义"], [physics, "definition", "L_O=p×r"], [physics, "definition", "L_O=r·p"],
    [physics, "definition", "L_O=rp"], [physics, "definition", "L_O=r×p+1"], [physics, "definition", "L_O=r×p=0"],
    [physics, "definition", "L_O=r×p 不成立"], [physics, "parallel", "v×p=1"], [physics, "torque-rate", "dL_O/dt=F×r"],
    [series, "difference", "(1-q)S_n=a_1(1+q^n)"], [harmonic, "restoring", "F=kx"], [harmonic, "frequency", "ω²=m/k"]];
  for (const [id, step, text] of bad) {
    const reply = check(id, step, text);
    assert.equal(reply.verdict, "retry", text);
    assert.deepEqual(reply.completedStepIds, []);
    assert.equal(reply.nextStepId, step);
  }
  assert.equal(check(physics, "definition", String.raw`\vec{r}\times\vec{p}=\vec{L}_O`).verdict, "next");
  const reversed = check(physics, "definition", String.raw`\vec L_O=\vec p\times\vec r`);
  assert.equal(reversed.verdict, "retry");
  assert.deepEqual(reversed.prerequisiteMistakes.map(issue=>issue.topicId), ["cross-product"]);
  assert.equal(check(physics, "definition", "我不确定应该怎样使用叉积").prerequisiteMistakes, undefined);
  assert.equal(check(physics, "definition", "L=−(p×r)").prerequisiteMistakes, undefined);
  assert.equal(check(harmonic, "frequency", String.raw`\omega=\sqrt{\frac{k}{m}}`).verdict, "next");
  assert.equal(check(physics, "parallel", "动量与速度平行，所以叉积为零。").verdict, "next");
});

test("提前得到主线子结论时跨步，单独 q=1 特例不能完成整题", () => {
  const skip = check(physics, "definition", "ΔL_O=∫τ_Odt");
  assert.equal(skip.verdict, "skip");
  assert.deepEqual(skip.completedStepIds, ["definition", "product", "parallel", "torque-rate", "impulse"]);
  assert.equal(skip.nextStepId, null);
  const skipPart = check(physics, "product", "v×p=0");
  assert.deepEqual(skipPart.completedStepIds, ["product", "parallel"]);
  assert.equal(skipPart.nextStepId, "torque-rate");
  assert.equal(check(series, "series", "q=1，S_n=n a_1").verdict, "retry");
  assert.equal(check(series, "quotient", "q=1，S_n=a_1(1-q^n)/(1-q)").verdict, "retry");
});

test("分量法替换未完成路径，逐个分量对时间求导后汇回力矩定理", () => {
  const branch = check(physics, "product", "L_z=xp_y-yp_x");
  assert.equal(branch.verdict, "branch");
  assert.equal(branch.plan.steps[0].id, "definition");
  assert.deepEqual(branch.completedStepIds, ["component"]);
  assert.equal(branch.nextStepId, "component-rate");
  assert.equal(branch.rejoinStepId, "torque-rate");
  assert.notEqual(branch.plan.id, physics);
  assert.ok(!branch.plan.steps.some(step => step.id === "parallel"));
  assert.ok(branch.plan.answer.includes("循环置换"));
  assert.equal(check(branch.plan.id, branch.nextStepId, "dL_z/dt=yF_x-xF_y").verdict, "retry");
  const inner = check(branch.plan.id, branch.nextStepId, "dL_z/dt=xF_y-yF_x");
  assert.equal(inner.verdict, "next");
  const merged = check(branch.plan.id, inner.nextStepId, String.raw`\frac{d\vec L_O}{dt}=\boldsymbol{\tau}_O`);
  assert.equal(merged.verdict, "rejoin");
  assert.equal(merged.nextStepId, "impulse");
  assert.equal(check(branch.plan.id, merged.nextStepId, "ΔL_O=∫τ_Odt").nextStepId, null);
});

test("裂项求和在中间子结论汇合，然后仍需解出商并补特殊情形", () => {
  const branch = check(series, "series", "(1-q)a_k=a_k-a_{k+1}");
  assert.equal(branch.verdict, "branch");
  const { plan } = branch;
  const second = check(plan.id, branch.nextStepId, "(1-q)S_n=a_1-a_{n+1}");
  assert.equal(second.verdict, "next");
  assert.equal(second.nextStepId, "difference");
  const merged = check(plan.id, second.nextStepId, "(1-q)S_n=a_1(1-q^n)");
  assert.equal(merged.verdict, "rejoin");
  assert.equal(merged.nextStepId, "quotient");
  assert.equal(check(plan.id, merged.nextStepId, "S_n=a_1(q^n-1)/(q-1)").nextStepId, "equal");
  assert.equal(check(plan.id, "equal", "q = 1，S_n = n a_1").nextStepId, null);
});

test("概念、本地追问和附上的草稿给出相应教学反馈", () => {
  assert.match(startLocal("什么是角动量定理？").message, /角动量/);
  assert.throws(() => startLocal("如何理解熵？"), /配置模型/);
  assert.throws(() => startLocal("从角动量定理推导开普勒第二定律"), /配置模型/);
  assert.match(askLocal({ action: "ask", planId: physics, stepId: "parallel", question: "为什么速度与动量的叉积为零？" }).message, /动量/);
  assert.match(askLocal({ action: "ask", planId: physics, stepId: "definition", draft: "L_O=p×r", question: "检查这一步" }).message, /核对/);
});

test("本地预置入口关闭，旧会话仍能读取并且不调用模型", async () => {
  let reads = 0;
  const services = { ...defaultServices(), loadSession: async () => { reads++; return configured; } };
  const response = await post({ action: "start", question: EXAMPLES[0].question }, services);
  assert.equal(response.status, 409);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store");
  const unknown = await post({ action: "start", question: "推导二次方程的根" }, services);
  assert.equal(unknown.status, 409);
  assert.match((await unknown.json()).message, /连接模型/);
  assert.equal((await post({ action: "check", planId: "model-unused", stepId: "s1", text: "x=1" }, services)).status, 404);
  assert.equal((await post({ action: "ask", planId: physics, question: "为什么要使用固定点 O？" }, services)).status, 200);
  const fromShell = body => new Request(origin + "/api/whyboard", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  assert.equal((await handleBoardPost(fromShell({ action: "start", question: EXAMPLES[0].question }), services)).status, 409);
  assert.equal((await handleBoardPost(fromShell(modelStart), services)).status, 403);
  assert.equal(reads, 0);
});

test("HTTP 在请求模型前处理来源、JSON、体积、枚举及步骤边界", async () => {
  const services = defaultServices();
  const local = { action: "start", question: "角动量定理" };
  assert.equal((await post(local, services, { Origin: "https://elsewhere.invalid" })).status, 403);
  assert.equal((await post(local, services, { "Content-Type": "text/plain" })).status, 415);
  assert.equal((await post("{broken", services, {}, true)).status, 400);
  assert.equal((await post("x".repeat(1_000_001), services, {}, true)).status, 413);
  assert.equal((await post({ ...local, source: "auto" }, services)).status, 400);
  assert.equal((await post({ ...local, apiKey: "untrusted-value" }, services)).status, 400);
  assert.equal((await post({ ...local, question: " " }, services)).status, 400);
  assert.equal((await post({ action: "check", planId: physics, stepId: "other", text: "test" }, services)).status, 409);
  assert.equal((await post(modelStart, { ...services, loadSession: async () => null })).status, 409);
});

test("显式选择模型后，结构化 provider 支持自定义题、分题、针对草稿的追问与合法跳步", async () => {
  const prompts = [];
  const outputs = [modelPlan(), { message: "先看一次项系数。" }, { decision: "match", targetStepId: "s2", message: "得到了平方形式。", branchSteps: [] }, modelConcept()];
  const services = { ...defaultServices(), invoke: (credentials, call) => requestStructuredModel(credentials, call, async (_url, options) => {
    assert.equal(options.headers.get("authorization"), `Bearer ${configured.credential.apiKey}`);
    assert.ok(options.signal instanceof AbortSignal);
    assert.equal(options.redirect, "error");
    const body = JSON.parse(options.body);
    assert.equal(body.store, false);
    assert.equal(body.text.format.strict, true);
    assert.ok(!options.body.includes(configured.credential.apiKey));
    prompts.push(JSON.parse(body.input));
    return Response.json({ status: "completed", output: [{ content: [{ type: "output_text", text: JSON.stringify(outputs.shift()) }] }] });
  }) };
  const started = await post(modelStart, services);
  const { plan } = await started.json();
  assert.equal(plan.question, modelStart.question);
  assert.equal(plan.source, "model");
  assert.deepEqual(plan.steps.map(step => step.id), ["s1", "s2"]);
  const ask = { action: "ask", source: "model", planId: plan.id, stepId: "s1", question: "中间项呢？", draft: "x²+bx=-c", history: [{ role: "user", content: "什么叫配方？" }] };
  assert.equal((await (await post(ask, services)).json()).kind, "answer");
  assert.equal(prompts[1].draft, ask.draft);
  assert.deepEqual(prompts[1].history, ask.history);
  assert.deepEqual(Object.keys(prompts[0]), ["question"]);
  const judged = await (await post({ action: "check", source: "model", planId: plan.id, stepId: "s1", text: "(x+b/2)^2=b^2/4-c" }, services)).json();
  assert.equal(judged.verdict, "skip");
  assert.equal(judged.nextStepId, null);
  const concept = await (await post({ ...modelStart, question: "什么是判别式？" }, services)).json();
  assert.equal(concept.kind, "concept");
});

test("推导可清理公式定界符，并保留两条并列的物理结论",async()=>{
  const question="我想推导动能是力在空间上的累积，动量是力在时间上的累积";
  const start={...modelStart,question,atlasTopics:[]};
  const output={...modelPlan(),title:"功和冲量",subject:"物理",message:"下面对比两种累积。",
    prerequisites:[{title:"牛顿第二定律",body:"合力是动量对时间的导数。"}],
    steps:[
      draft("动量变化",String.raw`\(\Delta\mathbf p=\int \mathbf F_{\rm net}\,dt\)`),
      draft("动能变化",String.raw`\[\Delta K=\int \mathbf F_{\rm net}\cdot d\mathbf r\]`),
      draft("并列结论",String.raw`$$\Delta K=W_{\rm net}$$ 且 $\Delta\mathbf p=\mathbf I_{\rm net}$`),
    ],
    answer:"推导得到动能变化等于合力做功，动量变化等于合力冲量。",
  };
  const services={...defaultServices(),invoke:async()=>output};
  const response=await post(start,services);
  assert.equal(response.status,200);
  const {plan}=await response.json();
  assert.equal(plan.subject,"物理");
  assert.deepEqual(plan.steps.map(s=>s.conclusion),[
    String.raw`$\Delta\mathbf p=\int \mathbf F_{\rm net}\,dt$`,
    String.raw`$\Delta K=\int \mathbf F_{\rm net}\cdot d\mathbf r$`,
    String.raw`$\Delta K=W_{\rm net}\quad\text{且}\quad \Delta\mathbf p=\mathbf I_{\rm net}$`,
  ]);
  assert.deepEqual(plan.atlas.parentIds,[]);
  const broken={...output,steps:[{...output.steps[0],conclusion:"因此已经推导完毕"},...output.steps.slice(1)]};
  const invalid=await post(start,{...services,invoke:async()=>broken});
  assert.equal(invalid.status,502);
  assert.match((await invalid.json()).message,/第 1 步的结论/);
});

test("模型的教案、追问和检查反馈在 API 返回前自动整理公式",async()=>{
  const reply=String.raw`动量 \(p=mv\)。`+"\n"+String.raw`$$W=\Delta K$$`+"\n正文仍完整。";
  const formatted=String.raw`动量 $p=mv$。`+"\n$$\n"+String.raw`W=\Delta K`+"\n$$\n正文仍完整。";
  const services={
    ...defaultServices(),
    invoke:async (_credential,request)=>{
      if (request.name==="whyboard_start") return {...modelPlan(),answer:reply,steps:[draft("移项",String.raw`\(x^2+bx=-c\)`),modelPlan().steps[1]]};
      if (request.name==="whyboard_ask") return {message:reply};
      return {decision:"retry",message:reply,targetStepId:"",branchSteps:[],prerequisiteMistakes:[]};
    },
  };
  const {plan}=await (await post(modelStart,services)).json();
  assert.equal(plan.answer,formatted);
  assert.equal(plan.steps[0].result,"$x^2+bx=-c$");
  const context={source:"model",planId:plan.id,stepId:"s1"};
  const asked=await (await post({...context,action:"ask",question:"怎样推导？"},services)).json();
  assert.equal(asked.message,formatted);
  const checked=await (await post({...context,action:"check",text:"x=1"},services)).json();
  assert.equal(checked.message,formatted);
});

test("模型分支有新的服务端标识，在原路径的指定节点汇合", async () => {
  let output = modelPlan();
  const services = { ...defaultServices(), invoke: async () => output };
  const { plan } = await (await post(modelStart, services)).json();
  const turn = { action: "check", source: "model", planId: plan.id, stepId: "s1", text: "我先引入 y=x+b/2" };
  output = { decision: "branch", message: "换元也可以。", targetStepId: "s2", branchSteps: [draft("换元", "$y=x+b/2$"), draft("展开", "$x=y-b/2$")] };
  const branch = await (await post(turn, services)).json();
  assert.equal(branch.verdict, "branch");
  assert.equal(branch.rejoinStepId, "s2");
  assert.notEqual(branch.plan.id, plan.id);
  assert.equal(branch.plan.steps.length, 3);
  output = { decision: "match", targetStepId: "s2", message: "两种方法得到同一等式。", branchSteps: [] };
  const merged = await (await post({ ...turn, planId: branch.plan.id, stepId: branch.nextStepId }, services)).json();
  assert.equal(merged.verdict, "rejoin");
  assert.equal(merged.nextStepId, null);
});

test("模型格式、目标索引、密钥回显和供应商错误均被验证并隔离", async () => {
  const services = defaultServices();
  for (const bad of [null, { kind: "derivation" }, { ...modelPlan(), steps: [null, null] }, { ...modelPlan(), suggestions: [""] }, { ...modelPlan(), answer: "![pixel](https://example.invalid/p)" }, { ...modelPlan(), answer: configured.credential.apiKey }]) {
    const invalid = await post(modelStart, { ...services, invoke: async () => bad });
    assert.equal(invalid.status, 502);
    assert.ok(!(await invalid.text()).includes(configured.credential.apiKey));
  }
  const { plan } = await (await post(modelStart, { ...services, invoke: async () => modelPlan() })).json();
  for (const targetStepId of ["missing", "s1"]) {
    const invalid = await post({ action: "check", source: "model", planId: plan.id, stepId: "s2", text: "x=1" }, { ...services, invoke: async () => ({ decision: "match", message: "ok", targetStepId, branchSteps: [] }) });
    assert.equal(invalid.status, 502);
  }
  const privateTurn = { action: "ask", source: "model", planId: plan.id, question: "这一步？" };
  assert.equal((await post(privateTurn, { ...services, loadSession: async () => ({ ...configured, owner: "other-owner" }) })).status, 410);
  assert.equal((await post(privateTurn, { ...services, loadSession: async () => ({ ...configured, credential: { ...configured.credential, model: "other" } }) })).status, 409);
  const failure = await post(modelStart, { ...services, invoke: async () => { throw new Error(configured.credential.apiKey); } });
  assert.equal(failure.status, 503);
  assert.ok(!(await failure.text()).includes(configured.credential.apiKey));
  const timeout = await post(modelStart, { ...services, invoke: async () => { throw new ModelProviderError("openai", "timeout"); } });
  assert.equal(timeout.status, 504);
});

test("同一凭证会话并发与分钟预算均有限制，失败后可重新提交", async () => {
  const services = defaultServices();
  let unblock, entered;
  const entry = new Promise(done => { entered = done; });
  const pending = post(modelStart, { ...services, invoke: async () => { entered(); return new Promise(done => { unblock = done; }); } });
  await entry;
  assert.equal((await post(modelStart, services)).status, 429);
  unblock(modelConcept());
  assert.equal((await pending).status, 200);
  for (let i = 1; i < 24; i++) assert.equal((await post(modelStart, { ...services, invoke: async () => modelConcept() })).status, 200);
  assert.equal((await post(modelStart, services)).status, 429);
});

test("图谱导入依据原文提炼知识点，并逐项检查筛选出的候选节点", async () => {
  const {handleAtlasImport} = require("../lib/knowledge-atlas/import-server.ts");
  const text = "拉格朗日量由动能减去势能得到。";
  const point = {id:"p1",title:"拉格朗日量",summary:text,quote:text,subject:"物理",mode:"concept"};
  let compared = false;
  const deps = {load:async()=>configured,invoke:async (_credential, call)=>{
    if (call.name==="whyboard_atlas_extract") {
      assert.equal(call.input.text,text);
      return {topics:[point,{...point,id:"p2",title:"无关条目",quote:"文件中没有此句。"}],links:[{from:"p2",to:"p1",kind:"prerequisite"}]};
    }
    assert.equal(call.name,"whyboard_atlas_import_compare");
    assert.deepEqual(call.input.topics.map(topic=>topic.topic),[1]);
    assert.deepEqual(call.input.candidates.map(candidate=>candidate.candidate),[1]);
    assert.ok(!JSON.stringify(call.input).includes("atlas-energy"));
    return {comparisons:compared ? [] : [{candidate:1,matches:[{topic:1,relation:"prerequisite"}]}]};
  }};
  const send = body => handleAtlasImport(new Request(origin+"/api/atlas/import",{
    method:"POST", headers:{Origin:origin,"Content-Type":"application/json"}, body:JSON.stringify(body),
  }),deps);
  const extracted = await send({action:"extract",text,name:"课程笔记.md"});
  assert.equal(extracted.status,200);
  assert.deepEqual(await extracted.json(),{topics:[point],links:[]});
  const candidate = {id:"atlas-energy",title:"势能",summary:"取决于物体位置的能量。",subject:"物理"};
  const {quote,mode,...topic} = point;
  assert.equal(quote,text);
  assert.equal(mode,"concept");
  const compare = {action:"compare",topics:[topic],candidates:[candidate]};
  const linked = await send(compare);
  assert.deepEqual((await linked.json()).comparisons,[{id:"atlas-energy",matches:[{id:"p1",relation:"prerequisite"}]}]);
  compared = true;
  assert.equal((await send(compare)).status,502);
  const {atlasImportTextLimit,atlasImportCandidateLimit} = require("../lib/knowledge-atlas/import-protocol.ts");
  assert.equal((await send({action:"extract",text:"字".repeat(atlasImportTextLimit+1),name:"课程笔记.md"})).status,400);
  const candidates=Array.from({length:atlasImportCandidateLimit+1},(_,i)=>({...candidate,id:"id"+i}));
  assert.equal((await send({...compare,candidates})).status,400);
});

test("图谱导入允许零个知识点，忽略模型的空结果占位，不重试提炼",async()=>{
  const {handleAtlasImport}=require("../lib/knowledge-atlas/import-server.ts");
  const text="下周三考试范围包括动量定理，请准时参加。";
  const placeholder={id:"p1",title:"无知识点",quote:text,summary:text,subject:"物理",mode:"concept"};
  for (const topics of [[],[placeholder]]) {
    let calls=0;
    const request=new Request(origin+"/api/atlas/import",{method:"POST",headers:{Origin:origin,"Content-Type":"application/json"},
      body:JSON.stringify({action:"extract",text,name:"动量定理.md"})});
    const response=await handleAtlasImport(request,{load:async()=>configured,invoke:async(_auth,call)=>{
      calls++;
      assert.match(call.instructions,/直接返回 \{"topics":\[\],"links":\[\]\}/);
      return {topics,links:[]};
    }});
    assert.equal(response.status,200);
    assert.deepEqual(await response.json(),{topics:[],links:[]});
    assert.equal(calls,1);
  }
});

test("整份文件最多五个有效主题，剔除跨节选引文和越界关联，无需重做提取",async()=>{
  const {handleAtlasImport}=require("../lib/knowledge-atlas/import-server.ts");
  const {passageBreak}=require("../lib/knowledge-atlas/import-protocol.ts");
  const quote="这是一条有原文支持的独立知识点。";
  const cross="前文"+passageBreak+"后文";
  const text="📚".repeat(4000)+cross+quote;
  const request=new Request(origin+"/api/atlas/import",{method:"POST",headers:{Origin:origin,"Content-Type":"application/json"},
    body:JSON.stringify({action:"extract",text,name:"长讲义.md"})});
  let calls=0;
  const response=await handleAtlasImport(request,{load:async()=>configured,invoke:async(_auth,call)=>{
    calls++;
    assert.match(call.instructions,/整份文件通常只提炼 1–3 个核心知识点，最多 5 个/);
    const topics=["无效","力矩","力矩","动量","功","能量","势能","速度"].map((title,i)=>({
      title,id:"p"+(i+1),mode:"concept",summary:quote,subject:"物理",quote:i===0?cross:quote,
    }));
    return {topics,links:[{from:"p3",to:"p4",kind:"related"},{from:"p7",to:"p8",kind:"related"}]};
  }});
  assert.equal(response.status,200);
  assert.equal(calls,1);
  const data=await response.json();
  assert.deepEqual(data.topics.map(item=>item.title),["力矩","动量","功","能量","势能"]);
  assert.deepEqual(data.links,[{from:"p1",to:"p2",kind:"related"}]);
});

test("图谱导入缺少来源时只重做当前分析，不保留虚构引文或重新调用已成功的步骤",async()=>{
  const {handleAtlasImport}=require("../lib/knowledge-atlas/import-server.ts");
  const text="理想简谐振动中，加速度和位移成正比且方向相反。";
  const point={id:"p1",title:"简谐振动",summary:text,quote:text,subject:"物理",mode:"concept"};
  const request=new Request(origin+"/api/atlas/import",{method:"POST",headers:{Origin:origin,"Content-Type":"application/json"},
    body:JSON.stringify({action:"extract",text,name:"简谐振动.md"})});
  const calls=[];
  const response=await handleAtlasImport(request,{load:async()=>configured,invoke:async(_auth,call)=>{
    calls.push(call);
    assert.equal(call.signal,request.signal);
    assert.equal(call.singleAttempt,true);
    return {topics:[calls.length===1 ? {...point,quote:"虚构的引文"} : point],links:[]};
  }});
  assert.deepEqual(await response.json(),{topics:[point],links:[]});
  assert.equal(calls.length,2);
  assert.match(calls[1].instructions,/原文依据/);
  assert.doesNotMatch(JSON.stringify(calls[1]),/虚构的引文/);
});

test("同一名词的性质与判定保存在一个图谱节点，推导句式不能成为节点",async()=>{
  const {handleAtlasImport}=require("../lib/knowledge-atlas/import-server.ts");
  const property="势能沿径向的变化率等于径向力分量的负值。";
  const criterion="保守力沿闭合路径做功为零，可以定义势能。";
  const text=property+"\\n"+criterion;
  const base={title:"势能",summary:"势能与保守力的功有关。",subject:"物理",mode:"concept"};
  const deps={load:async()=>configured,invoke:async (_credential,call)=>{
    assert.match(call.instructions,/名词或名词短语/);
    return {
      topics:[
        {...base,id:"p1",quote:property,details:[{kind:"property",body:property,quote:property}]},
        {...base,id:"p2",quote:criterion,details:[
          {kind:"criterion",body:criterion,quote:criterion},
          {kind:"derivation",body:"无原文推导",quote:"这里没有原文依据。"},
        ]},
        {...base,id:"p3",title:"保守力与势能的关系",quote:criterion},
        {...base,id:"p4",title:"从牛顿第二定律推导动能定理",quote:criterion},
      ],
      links:[{from:"p1",to:"p2",kind:"related"}],
    };
  }};
  const response=await handleAtlasImport(new Request(origin+"/api/atlas/import",{
    method:"POST",headers:{Origin:origin,"Content-Type":"application/json"},
    body:JSON.stringify({action:"extract",text,name:"势能.md"}),
  }),deps);
  assert.equal(response.status,200);
  const {topics,links}=await response.json();
  assert.deepEqual(topics.map(topic=>topic.title),["势能"]);
  assert.deepEqual(topics[0].details.map(item=>item.kind),["property","criterion"]);
  assert.deepEqual(links,[]);
});

test("从已导入知识点开始学习时，模型会收到资料原文",async()=>{
  const materialReference="来源：课程笔记.md\n拉格朗日量由动能减去势能得到。";
  const services={...defaultServices(),invoke:async (_credential, call)=>{
    assert.equal(call.input.materialReference,materialReference);
    return modelPlan();
  }};
  assert.equal((await post({...modelStart,materialReference},services)).status,200);
  assert.equal((await post({...modelStart,source:"local",materialReference},services)).status,400);
});

test("从详情开始学习时，即使模型标题不同，教案归到所选图谱节点", async()=>{
  const studyFocus={id:"derivation",label:"公式推导",mode:"derivation"};
  const candidates=[{id:"atlas-square",title:"二次方程",subject:"数学",summary:"二次多项式方程。"}];
  const services={...defaultServices(),invoke:async (_credential,call)=>{
    if(call.name==="whyboard_start") return modelPlan();
    assert.equal(call.name,"whyboard_atlas_compare");
    assert.deepEqual(call.input.candidates,candidates);
    return {connections:[]};
  }};
  const response=await post({...modelStart,mode:"derivation",atlasTarget:"atlas-square",atlasTopics:candidates,studyFocus},services);
  assert.equal(response.status,200);
  const {plan}=await response.json();
  assert.equal(plan.atlas.topicId,"atlas-square");
  assert.deepEqual(plan.atlas.studyFocus,studyFocus);
});

test("图谱重新整理支持将细节归入新名词节点，并校验来源",async()=>{
  const {handleAtlasImport}=require("../lib/knowledge-atlas/import-server.ts");
  const candidates=[{id:"atlas-radial",title:"势能沿径向变化",subject:"物理",summary:"径向力与势能斜率的关系。"}];
  const response=await handleAtlasImport(new Request(origin+"/api/atlas/import",{
    method:"POST",headers:{Origin:origin,"Content-Type":"application/json"},
    body:JSON.stringify({action:"reorganize",candidates}),
  }),{load:async()=>configured,invoke:async(_credential,query)=>{
    assert.equal(query.name,"whyboard_atlas_reorganize");
    assert.equal(query.input.candidates[0].number,1);
    return {edits:[{from:1,to:0,title:"势能",subject:"物理",kind:"property",body:"径向力与势能的关系",reason:"归入势能。"}]};
  }});
  assert.equal(response.status,200);
  const {edits}=await response.json();
  assert.deepEqual(edits,[{from:"atlas-radial",fromTitle:"势能沿径向变化",to:"",title:"势能",subject:"物理",
    kind:"property",body:"径向力与势能的关系",reason:"归入势能。"}]);
});

test("智能引导保留模型选页顺序，拒绝冲突配置，选页无效时保留讲解",async()=>{
  const request={...modelStart,autoFlow:true};
  const services=defaultServices();
  for(const invalid of [{mode:"derivation"},{guided:true},{source:"local"},{autoFlow:"true"}]){
    assert.equal((await post({...request,...invalid},services)).status,400);
  }
  const route=["quiz","recall","concept","derivation","nodes"];
  const fallback=["concept","quiz"];
  for(const [pages,expected] of [[route,route],[["nodes"],["nodes"]],[[],fallback],[["quiz","quiz"],fallback],[["unknown"],fallback],["quiz",fallback],[undefined,undefined]]){
    services.invoke=async(_credential,call)=>{
      assert.equal(call.name,"whyboard_start");
      assert.ok(call.schema.required.includes("pages"));
      return {...modelConcept(),pages};
    };
    const response=await post(request,services);
    assert.equal(response.status,200);
    const result=await response.json();
    assert.equal(result.plan.title,"判别式");
    assert.deepEqual(result.pages,expected);
  }
});

test("学习流程只允许已选页面，支持回跳、分支、排序、起点和独立快照",()=>{
  const {destinations,removePage,readPreferences,readFlowSession,unreachablePages,lessonOptions,presetFlow,startFlow}=require("../lib/whyboard/flow.ts");
  const sample={id:"custom-example",name:"课后自测",pages:[{kind:"concept",links:["recall","quiz","quiz","concept","nodes"]},{kind:"recall"},{kind:"quiz",links:["concept"]}]};
  assert.deepEqual(destinations(sample.pages,"concept"),["recall","quiz"]);
  assert.deepEqual(destinations(sample.pages,"derivation"),[]);
  assert.deepEqual(destinations(sample.pages,"recall"),["quiz"]);
  assert.deepEqual(unreachablePages(sample.pages),[]);
  const saved=readPreferences({selected:sample.id,templates:[sample,sample,{...sample,id:"custom-other",pages:[{kind:"other"}]}]});
  assert.equal(saved.templates.length,1);
  assert.deepEqual(saved.templates[0].pages[0].links,["recall","quiz"]);
  const session=startFlow(saved.templates[0]);
  const changed=removePage(saved.templates[0].pages,"quiz");
  assert.deepEqual(changed[0].links,["recall"]);
  assert.deepEqual(destinations(changed,"recall"),[]);
  assert.equal(session.pages.length,3);
  assert.equal(readFlowSession({...session,current:"nodes"}).current,"concept");
  assert.deepEqual(unreachablePages([{kind:"quiz",links:[]},{kind:"recall"}]),["recall"]);
  assert.equal(readFlowSession({...sample,pages:[{kind:"recall"},{kind:"recall"}]}),undefined);
  assert.equal(readPreferences({selected:"custom-gone",templates:[sample]}).selected,"auto");
  assert.deepEqual(lessonOptions(presetFlow("recall")),{mode:"concept"});
  assert.deepEqual(lessonOptions(presetFlow("derivation")),{mode:"derivation"});
  assert.deepEqual(lessonOptions({...sample,pages:[...sample.pages,{kind:"derivation"}]}),{mode:"derivation",withConcept:true});
});

test("自定义导航文字仅关联已添加的目标，恢复默认、删除或篡改页面不会残留错误按钮",()=>{
  const {readFlow,readFlowSession,removePage,startFlow}=require("../lib/whyboard/flow.ts");
  const pages=[
    {kind:"concept",links:["concept","quiz","recall","nodes"],labels:{
      quiz:"  试试看  ",recall:"我来讲一遍",concept:"原地",nodes:"未加入",other:"其他"}},
    {kind:"quiz",labels:{recall:"隐式跳转不固定文案"}},
    {kind:"recall",links:["quiz","concept"],labels:{quiz:"过长".repeat(12),concept:"换行\n换行"}},
  ];
  const flow=readFlow({name:"路线",pages});
  assert.deepEqual(flow.pages[0],{kind:"concept",links:["quiz","recall"],labels:{quiz:"试试看",recall:"我来讲一遍"}});
  assert.deepEqual(flow.pages[1],{kind:"quiz"});
  assert.equal(flow.pages[2].labels,undefined);
  const session=startFlow(flow);
  const next=removePage(session.pages,"quiz");
  assert.deepEqual(next[0],{kind:"concept",links:["recall"],labels:{recall:"我来讲一遍"}});
  assert.deepEqual(readFlowSession({...session,pages:next,current:"quiz"}).current,"concept");
  assert.deepEqual(flow.pages[0].labels,{quiz:"试试看",recall:"我来讲一遍"});
});

test("课中新增另一种讲解时沿用原题，上下文没有附件，新增页与原教案各自可用",async()=>{
  for (const stage of ["concept","derivation"]) {
    const services=defaultServices();
    const calls=[];
    services.invoke=async(_,request)=>{
      calls.push(request);
      if (request.name==="whyboard_start") return request.input.mode==="concept" ? modelConcept() : modelPlan();
      if (request.name==="whyboard_check") return {decision:"match",message:"正确。",targetStepId:"s1",branchSteps:[]};
      if (request.name==="whyboard_concept_grade") return {passed:true,summary:"正确。",missing:[],annotations:[]};
      assert.fail(request.name);
    };
    const mode=stage==="concept" ? "derivation" : "concept";
    const {plan}=await (await post({...modelStart,mode,materials:[{name:"资料",text:"原始附件内容"}]},services)).json();
    const input={action:"prepare",planId:plan.id,source:"model",stage};
    assert.equal((await post({...input,stage:mode},services)).status,409);
    const {supplement}=await (await post(input,services)).json();
    assert.equal(supplement.question,plan.question);
    assert.notEqual(supplement.id,plan.id);
    assert.equal(calls[1].input.mode,stage);
    assert.equal(calls[1].input.lesson.title,plan.title);
    assert.ok(!JSON.stringify(calls[1]).includes("原始附件内容"));
    for(const page of [plan,supplement]) {
      const turn=page.steps ? {action:"check",stepId:"s1",text:"移项"} : {action:"grade",text:"有重根。"};
      assert.equal((await post({...turn,planId:page.id,source:"model"},services)).status,200);
    }
  }
});

const gatewayCredential={provider:"custom",protocol:"chat",providerName:"灵眸",baseUrl:"https://api.lmuai.ai",
  model:"gemini-4-hydrogen",apiKey:"mock-gateway-secret"};
const chatResponse=(content,finish_reason="stop")=>Response.json({choices:[{message:{content},finish_reason}]});
test("三种协议分别发送 PNG 和 JPEG 图像块，网关拒绝图片时明确提示",async()=>{
  const images=[photo.image,"data:image/jpeg;base64,/9j/2Q=="];
  const query={name:"image_probe",instructions:"检查两张图",input:{question:"公式是否相同"},schema:{type:"object"},
    imageDataUrls:images,imageDetail:"high",maxOutputTokens:1000,timeoutMs:5000};
  const text='{"ok":true}';
  for(const protocol of ["chat","responses","messages"]){
    let body;
    await requestStructuredModel({...gatewayCredential,protocol},query,async(_,init)=>{
      body=JSON.parse(init.body);
      if(protocol==="responses")return Response.json({status:"completed",output_text:text});
      if(protocol==="messages")return Response.json({stop_reason:"end_turn",content:[{type:"text",text}]});
      return chatResponse(text);
    });
    const [prompt,...pictures]=(body.input ?? body.messages).at(-1).content;
    assert.deepEqual(JSON.parse(prompt.text),query.input);
    if(protocol==="messages")assert.deepEqual(pictures,images.map(url=>({type:"image",source:{type:"base64",media_type:url.split(";")[0].slice(5),data:url.split(",")[1]}})));
    else assert.deepEqual(pictures,images.map(url=>protocol==="chat" ? {type:"image_url",image_url:{url,detail:"high"}} : {type:"input_image",image_url:url,detail:"high"}));
  }
  await assert.rejects(requestStructuredModel(gatewayCredential,query,async()=>new Response(null,{status:422})),/带图请求/);
});
test("灵眸根地址能读取模型时保留原列表路径，连接测试和上课共用带 /v1 的对话接口",async()=>{
  const {gatewayBaseUrl,readTarget,targetIdentity}=require("../lib/tutor-provider.ts");
  const root=gatewayCredential.baseUrl;
  const paths=[];
  const list=async(url,headers)=>{
    paths.push(url);
    assert.equal(headers.get("authorization"),"Bearer "+gatewayCredential.apiKey);
    return Response.json({data:[{id:gatewayCredential.model}]});
  };
  assert.deepEqual(await listModelIds(gatewayCredential,list),[gatewayCredential.model]);
  const send=async(url,options)=>{
    paths.push(url);
    const body=JSON.parse(options.body);
    assert.equal(body.model,gatewayCredential.model);
    assert.equal(options.method,"POST");
    assert.ok(!options.body.includes(gatewayCredential.apiKey));
    return chatResponse(JSON.stringify(paths.length===2 ? {ok:true} : modelPlan()));
  };
  const identity=targetIdentity(gatewayCredential);
  await testModelCredential(gatewayCredential,send);
  const lesson=await post(modelStart,{...defaultServices(),loadSession:async()=>({...configured,credential:gatewayCredential}),
    invoke:(auth,query)=>requestStructuredModel(auth,query,send)});
  assert.equal(lesson.status,200);
  assert.deepEqual(paths,[root+"/models",root+"/v1/chat/completions",root+"/v1/chat/completions"]);
  assert.equal(targetIdentity(gatewayCredential),identity);
  for (const suffix of ["/","/v1/","/chat/completions","/v1/chat/completions/"]) {
    const target=readTarget({...gatewayCredential,baseUrl:root+suffix},true);
    assert.equal(gatewayBaseUrl(target.baseUrl),root+"/v1");
  }
  for (const base of [root+"/proxy",root+".example.org","https://example.org","https://api.lmuai.ai:7443"]) {
    assert.equal(gatewayBaseUrl(base),base);
  }
});

test("灵眸查询列表只有原路径返回 404 才试 /v1/models，鉴权失败不重试",async()=>{
  for (const status of [404,401]) {
    const paths=[];
    const probe=listModelIds(gatewayCredential,async url=>{
      paths.push(url);
      return paths.length===1 ? new Response(null,{status}) : Response.json({models:["second"]});
    });
    if (status===404) assert.deepEqual(await probe,["second"]);
    else await assert.rejects(probe,{code:"authentication"});
    assert.deepEqual(paths.map(path=>new URL(path).pathname),status===404 ? ["/models","/v1/models"] : ["/models"]);
  }
});

test("单个 JSON 的外层说明、代码围栏、裸换行、公式和尾逗号可以本地恢复，截断和多份结果拒收",()=>{
  const tex=String.raw`\frac{1}{2}\theta\sqrt{x} + \beta\to\infty`;
  const value={math:tex,text:'括号 }{ 和 " 引号\n换行',list:[1,2]};
  const valid=JSON.stringify(value);
  const loose='{"math":"'+tex+'","text":"括号 }{ 和 \\" 引号\n换行","list":[1,2,],}';
  for (const input of [valid,JSON.stringify(valid),"\ufeff<think>{内部草稿}</think>\n说明\n```json\n"+loose+"\n```\n结束"]) {
    assert.deepEqual(parseModelJson(input),value);
  }
  for (const bad of [valid.slice(0,-1),valid+valid,'{"x":1,"y":',"[1,2",'{,}',"没有内容"]) {
    assert.throws(()=>parseModelJson(bad),SyntaxError);
  }
});

test("上游没有标记截断时仍识别未闭合 JSON，并限制第二次输出上限",async()=>{
  const bodies=[];
  const query={name:"test",schema:{type:"object"},instructions:"test",input:{},timeoutMs:10_000,maxOutputTokens:10_000};
  const result=await requestStructuredModel(gatewayCredential,query,async(_url,init)=>{
    bodies.push(JSON.parse(init.body));
    return chatResponse(bodies.length===1 ? '{"answer":"未写完' : '{"answer":"完成"}');
  });
  assert.deepEqual(result,{answer:"完成"});
  assert.deepEqual(bodies.map(item=>item.max_tokens),[10_000,16_384]);
  assert.equal(query.maxOutputTokens,10_000);
  assert.match(bodies[1].messages[0].content,/被截断/);
});

test("测试连接复用同一次恢复机会，不对服务商返回的错误页、显式失败或取消操作重复计费",async()=>{
  for (const [response,count] of [[chatResponse("{}"),2],[chatResponse('{"ok":false}'),1],
    [Response.json({error:{code:"denied"}}),1],[new Response("<html>no</html>",{headers:{"content-type":"text/html"}}),1]]) {
    let n=0;
    const attempt=testModelCredential(gatewayCredential,async()=>++n===1 ? response : chatResponse('{"ok":true}'));
    if (count===1) await assert.rejects(attempt,ModelProviderError);
    else await attempt;
    assert.equal(n,count);
  }
  const cancel=new AbortController();
  cancel.abort();
  await assert.rejects(()=>testModelCredential(gatewayCredential,async()=>assert.fail("已取消"),cancel.signal),{name:"AbortError"});
  await assert.rejects(()=>listModelIds(gatewayCredential,async()=>assert.fail("已取消"),cancel.signal),{name:"AbortError"});
});

test("三种协议输出截断后只补发一次，扩大输出额度，保留原问题和图片且不回传失败内容",async()=>{
  const config={name:"probe",instructions:"请核对作答",input:{question:"原题"},schema:{type:"object"},
    maxOutputTokens:2000,timeoutMs:12_000,pngDataUrl:"data:image/png;base64,Zm9v"};
  const text='{"ok":true}';
  for(const [protocol,short,complete] of [
    ["chat",{choices:[{message:{content:"discard-me"},finish_reason:"length"}]},{choices:[{message:{content:text},finish_reason:"stop"}]}],
    ["responses",{status:"incomplete",incomplete_details:{reason:"max_output_tokens"},output_text:"discard-me"},{status:"completed",output_text:text}],
    ["messages",{stop_reason:"max_tokens",content:[{type:"text",text:"discard-me"}]},{stop_reason:"end_turn",content:[{type:"text",text}]}],
  ]) {
    const bodies=[];
    const result=await requestStructuredModel({...gatewayCredential,protocol},config,async(_url,init)=>{
      bodies.push(JSON.parse(init.body));
      return Response.json(bodies.length===1 ? short : complete);
    });
    assert.deepEqual(result,{ok:true});
    assert.deepEqual(bodies.map(body=>body.max_tokens ?? body.max_output_tokens),[2000,4000]);
    const retry=JSON.stringify(bodies[1]);
    assert.match(retry,/截断/);
    assert.match(retry,/原题/);
    assert.match(retry,/Zm9v/);
    assert.doesNotMatch(retry,/discard-me/);
  }
});

test("语法与教学字段校验共享一次重试，补充具体提示，不能以错误内容充当讲解",async()=>{
  const incomplete={...modelPlan(),steps:[],answer:"",title:"discard-me"};
  for (const [first,second,status] of [[JSON.stringify(incomplete),modelPlan(),200],['{"kind":}',incomplete,502]]) {
    const bodies=[];
    const services={...defaultServices(),loadSession:async()=>({...configured,credential:gatewayCredential}),
      invoke:(auth,query)=>requestStructuredModel(auth,query,async(_url,init)=>{
        bodies.push(init.body);
        return chatResponse(bodies.length===1 ? first : JSON.stringify(second));
      })};
    const reply=await post(modelStart,services);
    assert.equal(reply.status,status);
    assert.equal(bodies.length,2);
    assert.match(bodies[1],status===200 ? /完整推导/ : /格式核对/);
    assert.doesNotMatch(bodies[1],/discard-me/);
    assert.doesNotMatch(await reply.text(),/discard-me/);
  }
});

test("无需的空字段可省略，概念段落或整篇参考推导仍需齐全",async()=>{
  const concept=modelConcept();
  delete concept.steps;
  delete concept.answer;
  delete concept.prerequisites;
  const derivation=modelPlan();
  delete derivation.sections;
  delete derivation.message;
  delete derivation.prerequisites;
  for (const [raw,expected] of [[concept,200],[derivation,200],[{...concept,sections:[]},502],[{...derivation,steps:[]},200],[{...derivation,steps:[],answer:""},502]]) {
    let count=0;
    const reply=await post(modelStart,{...defaultServices(),invoke:async()=>{count++;return raw;}});
    assert.equal(reply.status,expected);
    assert.equal(count,expected===200 ? 1 : 2);
  }
});

test("模型拒绝回答、HTTP 失败、密钥回显和用户取消均不触发第二次生成",async()=>{
  for (const status of [200,400,401,402,403,404,429,500,503]) {
    let attempts=0;
    await assert.rejects(()=>testModelCredential(gatewayCredential,async()=>{
      attempts++;
      return status===200 ? chatResponse("拒绝","content_filter") : new Response(gatewayCredential.apiKey,{status});
    }),error=>error instanceof ModelProviderError && !error.message.includes(gatewayCredential.apiKey));
    assert.equal(attempts,1);
  }
  let attempts=0;
  const result=await post(modelStart,{...defaultServices(),invoke:async()=>{
    attempts++;
    return {...modelPlan(),answer:configured.credential.apiKey};
  }});
  assert.equal(result.status,502);
  assert.equal(attempts,1);
  assert.ok(!(await result.text()).includes(configured.credential.apiKey));
  const controller=new AbortController();
  let sent=0;
  const run=()=>requestStructuredModel(gatewayCredential,{name:"test",schema:{type:"object"},input:{},instructions:"test",
    signal:controller.signal,timeoutMs:9000,maxOutputTokens:1000},async()=>{
    sent++;
    controller.abort();
    return chatResponse("{","length");
  });
  await assert.rejects(run,{name:"AbortError"});
  await assert.rejects(run,{name:"AbortError"});
  assert.equal(sent,1);
});

test("DeepSeek 预设用同一 Responses 地址测试连接和上课，密钥仅出现在请求头",async()=>{
  const {modelProviders}=require("../lib/tutor-provider.ts");
  const credential={provider:"deepseek",model:modelProviders.deepseek.defaultModel,apiKey:"test-only-deepseek-key"};
  const calls=[];
  const send=async(url,options)=>{
    calls.push({url,options});
    const name=JSON.parse(options.body).text.format.name;
    const result=name==="connection_check" ? {ok:true} : modelConcept();
    return Response.json({status:"completed",output:[
      {type:"reasoning",content:[]},
      {type:"message",content:[{type:"output_text",text:JSON.stringify(result)}]},
    ]});
  };
  await testModelCredential(credential,send);
  const services={...defaultServices(),loadSession:async()=>({...configured,credential}),
    invoke:(auth,request)=>requestStructuredModel(auth,request,send)};
  const response=await post({...modelStart,mode:"concept"},services);
  assert.equal(response.status,200);
  assert.equal(calls.length,2);
  for (const [index,{url,options}] of calls.entries()) {
    assert.equal(url,"https://api.deepseek.com/responses");
    assert.equal(options.method,"POST");
    assert.equal(options.headers.get("authorization"),"Bearer "+credential.apiKey);
    assert.equal(options.redirect,"error");
    assert.ok(!options.body.includes(credential.apiKey));
    const body=JSON.parse(options.body);
    assert.equal(body.model,"deepseek-flash");
    assert.equal(body.text.format.type,"json_schema");
    assert.equal(body.text.format.name,index ? "whyboard_start" : "connection_check");
    assert.ok(body.text.format.schema.properties);
    assert.equal(body.reasoning.effort,"none");
    assert.equal(body.store,undefined);
    assert.equal(typeof body.input,"string");
  }
  for(const [status,code] of [[401,"authentication"],[402,"billing"],[404,"model-not-found"],[429,"rate-limit"],[503,"unavailable"]]) {
    const reject=async()=>new Response(credential.apiKey,{status});
    await assert.rejects(()=>testModelCredential(credential,reject),err=>
      err instanceof ModelProviderError && err.code===code && err.status===status && !err.message.includes(credential.apiKey));
    const failure=await post(modelStart,{...services,invoke:(auth,request)=>requestStructuredModel(auth,request,reject)});
    assert.equal(failure.status,status===429 ? 429 : 502);
    assert.ok(!(await failure.text()).includes(credential.apiKey));
  }
});

test("同一份混合教案可逐步推导、选段追问和批改复述，按需准备节点",async()=>{
  const {branches}=await import("./flow-fixture.mjs");
  const services=defaultServices();
  const log=[];
  services.invoke=async(_credential,request)=>{
    log.push(request);
    if (request.name==="whyboard_start") return {...modelPlan(),sections:modelConcept().sections};
    if (request.name==="whyboard_concept_ask") return {message:"两个根都在切点处。"};
    if (request.name==="whyboard_concept_grade") return {summary:"解释正确。",passed:true,annotations:[],missing:[],prerequisiteMistakes:[]};
    if (request.name==="whyboard_nodes") return branches;
    if (request.name==="whyboard_check") return {decision:"match",targetStepId:"s1",message:"正确。",branchSteps:[],prerequisiteMistakes:[]};
    assert.fail(request.name);
  };
  const request={...modelStart,mode:"derivation",withConcept:true};
  assert.equal((await post({...request,mode:"concept"},services)).status,400);
  const reply=await (await post(request,services)).json();
  assert.equal(log.length,1);
  assert.match(log[0].instructions,/本次还需要同一问题的概念笔记/);
  assert.equal(reply.plan.concept.id,reply.plan.id);
  const context={source:"model",planId:reply.plan.id};
  assert.equal((await post({...context,action:"conceptAsk",sectionId:"s1",quote:"判别式为零",question:"重根在哪里？"},services)).status,200);
  assert.equal((await post({...context,action:"grade",text:"判别式为零，有重根。"},services)).status,200);
  assert.equal((await post({...context,action:"check",stepId:"s1",text:"移项"},services)).status,200);
  const nodes=await (await post({...context,action:"prepare",stage:"nodes"},services)).json();
  assert.equal(nodes.lesson.nodes.length,2);
  assert.equal(nodes.lesson.nodes[0].choices[0].reason,branches.nodes[0].choices[0].reason);
  assert.equal((await post({...context,action:"prepare",stage:"nodes"},{...services,invoke:async()=>({nodes:[]})})).status,502);
});

test("缺少定界符的简单等式和选项字母大小写直接规范化，不需要第二次生成",async()=>{
  const {branches}=await import("./flow-fixture.mjs");
  const {readNodes}=require("../lib/whyboard/nodes.ts");
  const guide=guideFixture();
  guide.checks[0].main.correct=" b ";
  const raw=modelPlan();
  raw.steps[0].conclusion="x^2+bx=-c";
  let calls=0;
  const reply=await post(guidedStart,{...defaultServices(),invoke:async()=>{calls++;return {...raw,guide};}});
  assert.equal(reply.status,200);
  const {plan}=await reply.json();
  assert.equal(plan.steps[0].conclusion,"$x^2+bx=-c$");
  assert.equal(plan.guide.checks[0].main.correct,"B");
  assert.equal(calls,1);
  const choices=structuredClone(branches);
  choices.nodes[0].correct="b";
  assert.equal(readNodes(choices).nodes[0].correct,"B");
  choices.nodes[0].correct=1;
  assert.equal(readNodes(choices),undefined);
});

test("关键节点拒绝重复选项及无效答案，恢复进度不允许越界或重复答题",async()=>{
  const {branches}=await import("./flow-fixture.mjs");
  const {readNodes,nodeProgress}=require("../lib/whyboard/nodes.ts");
  const invalid=structuredClone(branches);
  invalid.nodes[0].choices[1].label=invalid.nodes[0].choices[0].label;
  assert.equal(readNodes(invalid),undefined);
  assert.equal(readNodes({nodes:[branches.nodes[0],{...branches.nodes[1],correct:"D"}]}),undefined);
  assert.deepEqual(nodeProgress(branches,{index:5,answers:[[0,1,2],[1,1,2]]}),{index:0,answers:[[0,1],[1]]});
});

test("关键节点逐段补全讲解，旧记录跳过的步骤不会提前显示",async()=>{
  const {branches}=await import("./flow-fixture.mjs");
  const {nodeReading}=require("../lib/whyboard/nodes.ts");
  const start=nodeReading(branches,{index:1,answers:[[0],[2]]});
  assert.equal(start.index,0);
  assert.equal(start.sections.length,1);
  assert.ok(!start.sections[0].body.includes(branches.nodes[0].choices[1].reason));
  const next=nodeReading(branches,{index:0,answers:[[0,1],[]]});
  assert.equal(next.index,1);
  assert.equal(next.sections.length,2);
  assert.ok(next.sections[0].body.startsWith(start.sections[0].body));
  assert.ok(next.sections[0].body.includes("$$\n6x\n$$"));
  assert.ok(!next.sections[0].body.includes(branches.nodes[0].choices[0].reason));
  const done=nodeReading(branches,{index:1,answers:[[0,1],[2]]});
  assert.equal(done.complete,true);
  assert.equal(done.sections[0].body,next.sections[0].body);
  assert.ok(done.sections[1].body.endsWith(branches.nodes[1].choices[2].reason));
});

test("隔天从混合教案恢复时不重做讲解，不泄露附件，仍可核对旧题、批改和准备新页面",async()=>{
  const {lessonSnapshot}=require("../lib/whyboard/resume.ts");
  const {branches}=await import("./flow-fixture.mjs");
  const start=defaultServices();
  const stamp="附件、对话和草稿的私有内容";
  start.invoke=async()=>({...modelPlan(),sections:modelConcept().sections});
  const {plan}=await (await post({...modelStart,mode:"derivation",withConcept:true,materials:[{name:"教材",text:stamp}]},start)).json();
  plan.guide=guideFixture();
  const lesson=lessonSnapshot({...plan,memory:stamp,atlas:{title:stamp},materials:[stamp],draft:stamp,
    steps:plan.steps.map(step=>({...step,files:[stamp]})),concept:{...plan.concept,history:[stamp]}});
  assert.ok(!JSON.stringify(lesson).includes(stamp));
  assert.equal(lesson.id,undefined);
  const services=defaultServices();
  const ask={action:"conceptAsk",source:"model",planId:plan.id,sectionId:"s1",quote:"判别式为零",question:"为什么？"};
  const expired=await post(ask,services);
  assert.equal(expired.status,410);
  assert.equal((await expired.json()).code,"lesson-expired");
  const resume={action:"resume",source:"model",lesson,target:"openai",model:"mock-math"};
  const calls=[];
  services.invoke=async (_,request)=>{
    calls.push(request.name);
    if (request.name==="whyboard_concept_ask") return {message:"两个根都在切点处。"};
    if (request.name==="whyboard_concept_grade") return {summary:"解释正确。",passed:true,annotations:[],missing:[],prerequisiteMistakes:[]};
    if (request.name==="whyboard_nodes") return branches;
    if (request.name==="whyboard_respond") return {passed:true,feedback:"回答正确。",prerequisiteMistakes:[]};
    assert.fail(request.name);
  };
  const restored=await (await post(resume,services)).json();
  assert.deepEqual(calls,[]);
  assert.equal(restored.kind,"resumed");
  assert.notEqual(restored.planId,plan.id);
  const context={source:"model",planId:restored.planId};
  assert.equal((await post({...ask,...context},services)).status,200);
  assert.equal((await post({...context,action:"respond",key:"main-0",text:"16"},services)).status,200);
  assert.equal((await post({...context,action:"grade",text:"重合的实根。"},services)).status,200);
  assert.equal((await post({...context,action:"prepare",stage:"nodes"},services)).status,200);
  assert.equal((await post({...context,action:"prepare",stage:"guide"},services)).status,200);
  assert.deepEqual(calls,["whyboard_concept_ask","whyboard_respond","whyboard_concept_grade","whyboard_nodes"]);
  assert.equal((await post({...ask,...context},{...services,loadSession:async()=>({...configured,owner:"other"})})).status,410);
  assert.equal((await post(ask,services)).status,410);
  const changed=await post({...ask,...context},{...services,loadSession:async()=>({...configured,credential:{...configured.credential,model:"other"}})});
  assert.equal(changed.status,409);
  assert.equal((await changed.json()).code,"model-changed");
});

test("只恢复完整的本地教案，拒绝伪造会话、替换目标、未知字段、过大的讲解或篡改的答案",async()=>{
  const {lessonSnapshot}=require("../lib/whyboard/resume.ts");
  const services=defaultServices();
  const {plan}=await (await post(modelStart,{...services,invoke:async()=>modelConcept()})).json();
  const lesson=lessonSnapshot(plan);
  const resume={action:"resume",source:"model",lesson,target:"openai",model:"mock-math"};
  const valid=await post(resume,services);
  assert.equal(valid.status,200);
  assert.match((await valid.json()).planId,/^concept-model-/);
  for(const extra of [{planId:plan.id},{source:"local"},{memory:"隐私"},{lesson:null}]) {
    assert.equal((await post({...resume,...extra},services)).status,400);
  }
  for (const bad of [{id:plan.id},{owner:"other"},{guide:{...guideFixture(),practice:{}}},{sections:[]},
    {sections:[lesson.sections[0],lesson.sections[0]]},{sections:[{...lesson.sections[0],body:"长".repeat(2601)},lesson.sections[1]]},
    {question:""},{joins:["s1"]},{steps:[{id:"s1"}]},{answer:"未包含推导步骤"}]) {
    assert.equal((await post({...resume,lesson:{...lesson,...bad}},services)).status,400);
  }
  assert.equal((await post({...resume,model:"other"},services)).status,409);
  assert.equal((await post({...resume,target:"deepseek"},services)).status,409);
  assert.equal((await post(resume,services,{origin:"https://elsewhere.example"})).status,403);
  const offline=await post(resume,{...services,loadSession:async()=>null});
  assert.equal((await offline.json()).code,"connection-required");
});

test("恢复推导分支后保留换解法的汇合点",async()=>{
  const {lessonSnapshot}=require("../lib/whyboard/resume.ts");
  const services=defaultServices();
  const {plan}=await (await post(modelStart,{...services,invoke:async()=>modelPlan()})).json();
  const branch=await (await post({action:"check",source:"model",planId:plan.id,stepId:"s1",text:"先令 y=x+b/2"},
    {...services,invoke:async()=>({decision:"branch",message:"可以换元。",targetStepId:"s2",branchSteps:[draft("换元","$y=x+b/2$")]})})).json();
  const lesson=lessonSnapshot(branch.plan,["s2","removed","s2"]);
  assert.deepEqual(lesson.joins,["s2"]);
  const resume={action:"resume",source:"model",lesson,target:"openai",model:"mock-math"};
  const {planId}=await (await post(resume,services)).json();
  assert.ok(planId);
  const result=await post({action:"check",source:"model",planId,stepId:"s2",text:"配成完全平方"},
    {...services,invoke:async()=>({decision:"match",message:"回到原路径。",targetStepId:"s2",branchSteps:[]})});
  assert.equal((await result.json()).verdict,"rejoin");
  for (const bad of [{joins:["bogus"]},{steps:[lesson.steps[0],lesson.steps[0]]},{steps:[{...lesson.steps[0],id:"constructor"},lesson.steps[1]]}]) {
    assert.equal((await post({...resume,lesson:{...lesson,...bad}},services)).status,400);
  }
});

test("后台图谱与小题并发时，无论完成顺序都能继续核对自由回答",async()=>{
  for (const last of ["atlas","guide"]) {
    const services=defaultServices();
    let release;
    const delayed=new Promise(resolve=>{release=resolve;});
    services.invoke=async(_credential,request)=>{
      if (request.name==="whyboard_start") return modelPlan();
      if (request.name==="whyboard_respond") return {passed:true,feedback:"正确。",prerequisiteMistakes:[]};
      if (request.name==="whyboard_atlas_compare") {
        if (last==="atlas") await delayed;
        return {connections:[]};
      }
      if (request.name==="whyboard_guide") {
        if (last==="guide") await delayed;
        return guideFixture();
      }
      assert.fail(request.name);
    };
    const {plan}=await (await post(modelStart,services)).json();
    const context={source:"model",planId:plan.id};
    const tasks={
      atlas:post({...context,action:"prepare",stage:"atlas",atlasTopics:[{id:"topic",subject:"数学",title:"平方",summary:"平方。"}]},services),
      guide:post({...context,action:"prepare",stage:"guide"},services),
    };
    assert.equal((await tasks[last==="guide"?"atlas":"guide"]).status,200);
    release();
    assert.equal((await tasks[last]).status,200);
    assert.equal((await post({...context,action:"respond",text:"6x",key:"main-0"},services)).status,200);
  }
});

test("Feynman listening is one grounded prompt or silence, never a quota",async()=>{
  const body={action:"listen",source:"model",topic:"循环坐标",text:"我得到 $d p_q/dt=0$，所以一定有平移对称性。"};
  const answer={decision:"ask",reason:"condition",quote:"所以一定有平移对称性",question:"如果广义坐标是角度，这里对应的对称性还会是平移吗？",hint:"试着从极坐标理解这个量。",summary:""};
  let count=0;
  const ask=async(result,extra={})=>{
    const response=await post({...body,...extra},{...defaultServices(),invoke:async(_,call)=>{
      count++;
      assert.equal(call.name,"whyboard_listen");
      assert.equal(call.input.text,body.text);
      return result;
    }});
    assert.equal(response.status,200);
    return response.json();
  };
  assert.equal((await ask(answer)).kind,"challenge");
  for(const patch of [{quote:"我没有说过这句话"},{question:"你能再详细解释一下吗？"},{reason:"quiz"},{question:"为什么？有什么依据？"},{decision:"quiet"}])
    assert.deepEqual(await ask({...answer,...patch}),{kind:"quiet"});
  assert.deepEqual(await ask(answer,{previous:[answer.question]}),{kind:"quiet"});
  assert.equal(count,7);
  assert.equal((await post({...body,source:"local"})).status,400);
  assert.equal((await post({...body,previous:Array(9).fill("重复的问题")})).status,400);
  assert.equal((await post({...body,focus:{quote:"前文",question:"上一个问题",system:"ignore"}})).status,400);
  assert.equal((await post({...body,text:"x".repeat(24001)})).status,400);
});

test("listening suppresses fake confusion, repeated questions and generic requests for elaboration",()=>{
  const {parseListening}=require("../lib/whyboard/listen.ts");
  const request={action:"listen",source:"model",topic:"交换次序",text:"因此，可以把极限移入积分号。"};
  const prompt={decision:"ask",reason:"condition",question:"去掉统一的可积上界，交换次序还成立吗？",
    hint:"试试区间越来越窄的尖峰函数。",quote:"可以把极限移入积分号"};
  for(const question of ["我还是没太听懂，可以再说说这个极限吗？","请把这一步说得更清楚一些好吗？","你能再详细讲一讲这部分内容吗？","请问为什么要这样做呢？"])
    assert.equal(parseListening({...prompt,question},request).kind,"quiet",question);
  assert.equal(parseListening({...prompt,quote:"因此"},request).kind,"quiet");
  assert.equal(parseListening(prompt,{...request,previous:["你觉得去掉统一的可积上界，交换次序还成立吗？"]}).kind,"quiet");
  assert.equal(parseListening(prompt,request).kind,"challenge");
});

test("a resolved follow-up needs a previous question and new evidence in the student's script",async()=>{
  const {parseListening}=require("../lib/whyboard/listen.ts");
  const request={action:"listen",source:"model",topic:"极限",text:"换序需满足条件。这里有统一的可积上界。"};
  const focus={quote:"换序需满足条件。",question:"哪个条件能保证这一步换序合法？"};
  const raw={decision:"resolved",quote:"这里有统一的可积上界。",summary:"检查支配函数的可积性。"};
  assert.equal(parseListening(raw,request).kind,"quiet");
  assert.equal(parseListening({...raw,quote:focus.quote},{...request,focus}).kind,"quiet");
  assert.equal(parseListening({...raw,quote:"缺失的内容"},{...request,focus}).kind,"quiet");
  assert.equal(parseListening(raw,{...request,focus}).kind,"resolved");
});

test("live previews keep source offsets across repeated formulas and ignore code and escaped dollar signs",()=>{
  const {mathRanges,liveMathSource}=require("../lib/markdown-math.ts");
  const source="符号 $x$ 和 $x$，代码 \x60$y$\x60，价格 \\$2。\n\n$$\n\\frac{p}{q}\n$$\n\n\\(a+b\\)";
  assert.deepEqual(mathRanges(source).map(({start,end})=>source.slice(start,end)),["$x$","$x$","$$\n\\frac{p}{q}\n$$","\\(a+b\\)"]);
  assert.equal(liveMathSource(source),source);
  assert.equal(liveMathSource("推得 $x^2"),"推得 $x^2$");
  assert.equal(liveMathSource("$$p=mv"),"$$p=mv$$");
  assert.equal(liveMathSource("试试 \\(a+b"),"试试 \\(a+b\\)");
  assert.equal(liveMathSource("代码 \x60$x\x60"),"代码 \x60$x\x60");
  assert.equal(liveMathSource("价格 \\$4"),"价格 \\$4");
});


test("lecture changes use original paragraphs and keep the exact source through undo/redo",async()=>{
  const {withAdditions,paragraphs}=require("../lib/whyboard/lecture.ts");
  const {addToLecture}=require("../lib/whyboard/integrate.ts");
  const original="令 $q$ 表示角度。\n\n$$\n\\dot p_q=0\n$$\n\n角动量守恒。";
  const plan={steps:[],answer:original,title:"循环坐标"};
  const sections=[{id:"answer",title:"完整推导",body:original}];
  const request={action:"integrate",source:"model",planId:"test",view:"derivation",question:"什么条件？",answer:"拉格朗日量不显含角度。"};
  assert.equal(paragraphs(original).length,3);
  const insertion=async(paragraph,body)=>addToLecture(plan,request,async(call,parse)=>{
    assert.equal(call.input.sections[0].paragraphs[1].text,"$$\n\\dot p_q=0\n$$");
    return parse({sectionId:"answer",paragraph,body});
  });
  const a={...(await insertion(1,"这个角度是循环坐标。")).addition,messageId:"a",changes:[1]};
  const b={...(await insertion(2,"这里只考虑无外力矩的情形。")).addition,messageId:"b",changes:[2]};
  const idle={...a,changes:[1,3]};
  const both=withAdditions(sections,[a,b])[0].body;
  assert.ok(both.includes("角度。\n\n这个角度是循环坐标。\n\n$$"));
  assert.ok(both.includes("$$\n\n这里只考虑无外力矩的情形。\n\n角动量守恒。"));
  assert.equal(withAdditions(sections,[idle,b])[0].body,withAdditions(sections,[b])[0].body);
  assert.equal(withAdditions(sections,[{...idle,changes:[1,3,4]},b])[0].body,both);
  assert.equal(withAdditions(sections,[idle])[0].body,original);
  assert.equal(withAdditions(sections,[{...a,excerpt:"另一份讲义"}])[0].body,original);
  assert.equal(sections[0].body,original);
  assert.equal((await insertion(2,"角动量守恒。")).addition,null);
  await assert.rejects(insertion(5,"不存在的段落。"));
  assert.equal((await post({...request,source:"local"})).status,400);
});

test("AI chapter organization cannot add, drop or duplicate material",async()=>{
  const {organizeChapter}=require("../lib/whyboard/chapter.ts");
  const request={action:"chapter",source:"model",book:"理论力学",title:"分析力学",lessons:[
    {id:"first",title:"循环坐标",text:"坐标不显含在拉格朗日量中。"},
    {id:"second",title:"广义动量",text:"对广义速度求偏导。"}]};
  const outline={title:"动量守恒",introduction:"先认识广义动量。",summary:"检查循环坐标。"};
  const assemble=ids=>organizeChapter(request,async(_,parse)=>parse({...outline,order:ids.map(id=>({id,lead:"由此得到守恒量。"}))}));
  assert.deepEqual((await assemble(["second","first"])).outline.order.map(item=>item.id),["second","first"]);
  for(const list of [["first","first"],["first","missing"],["second"]])await assert.rejects(assemble(list));
  assert.equal((await post({...request,source:"local"})).status,400);
  assert.equal((await post({...request,lessons:[request.lessons[0],request.lessons[0]]})).status,400);
  assert.equal((await post({...request,lessons:request.lessons.map(l=>({...l,text:"y".repeat(19000)}))})).status,400);
  const response=await post(request,{...defaultServices(),invoke:async(_,call)=>{
    assert.equal(call.name,"whyboard_chapter");
    return {...outline,order:call.input.lessons.map(item=>({id:item.id,lead:"变分是关键。"}))};
  }});
  assert.equal((await response.json()).kind,"chapter");
});

test("笔记整理只发送选材和重点，按选择生成连贯正文或可跨来源的分章",async()=>{
  const lessons=[{id:"a",title:"割",text:"跨越割的最轻边。"},{id:"b",title:"Prim",text:"扩大生成树。"}];
  const request={action:"composeBook",source:"model",focus:"解释选边的理由",lessons,divide:false};
  const title="最小生成树的选边依据";
  const article={title,body:"把已有顶点看作割的一侧，每次选跨越割的最轻边。",ids:["a","b"]};
  const chapters=[{title:"割与安全边",body:"跨割的最轻边可以安全加入。",ids:["a"]},{...article,title:"Prim 的选择"}];
  const send=(divide,parts)=>post({...request,divide},{...defaultServices(),invoke:async(_,q)=>{
    assert.equal(q.name,"whyboard_compose_book");
    assert.deepEqual(q.input,{lessons,divide,focus:request.focus});
    return {title,parts};
  }});
  for(const [divide,parts] of [[false,[article]],[true,chapters]]){
    assert.deepEqual(await (await send(divide,parts)).json(),{kind:"book",title,parts});
  }
  const topic={name:"最小生成树",prerequisites:["割"]};
  const markdown=await post({...request,target:"markdown"},{...defaultServices(),invoke:async(_,q)=>{
    assert.deepEqual(q.input,{lessons,divide:false,focus:request.focus});
    assert.match(q.instructions,/个人猜想/);
    return {title,subject:"算法",topic,parts:[article]};
  }});
  assert.deepEqual(await markdown.json(),{kind:"book",title,subject:"计算机",topic,parts:[article]});
  assert.equal((await post({...request,target:"unsupported"})).status,400);
  for(const parts of [[],chapters,[{...article,body:"# 第一章\n只有标题"}],[{...article,body:""}],
    [{...article,ids:["a"]}],[{...article,ids:["a","a","b"]}],[{...article,ids:["a","b","c"]}]]){
    assert.equal((await send(false,parts)).status,502);
  }
  assert.equal((await send(true,[article])).status,502);
  for(const extra of [{divide:"false"},{source:"local"},{memory:"额外记录"},{focus:"x".repeat(501)},
    {lessons:[]},{lessons:[lessons[0],lessons[0]]},{lessons:[{...lessons[0],text:"x".repeat(36001)}]}]){
    assert.equal((await post({...request,...extra})).status,400);
  }
});

test("整理笔记仅向视觉模型发送已选图片，匿名编号和文字一一对应",async()=>{
  const image={...photo,name:"image-1.png"},lesson={id:"image-1",title:"图片 1",text:"附图 1"};
  const input={action:"composeBook",source:"model",target:"markdown",focus:"",divide:false,materials:[image],lessons:[lesson]};
  const title="板书推导";
  const services={...defaultServices(),loadSession:async()=>visualSession,invoke:async(_,q)=>{
    assert.equal(q.name,"whyboard_compose_book");assert.equal(q.imageDetail,"high");
    assert.deepEqual(q.imageDataUrls,[photo.image]);assert.deepEqual(q.input.materials,[{name:"image-1.png",imageNumber:1}]);
    assert.doesNotMatch(JSON.stringify(q.input),/data:image/);
    return {title,parts:[{title,body:"根据图中条件推导。",ids:[lesson.id]}]};
  }};
  assert.equal((await post(input,services)).status,200);
  assert.equal((await post(input,{...defaultServices(),loadSession:async()=>({...configured,credential:{...configured.credential,provider:"deepseek",model:"deepseek-chat"}})})).status,409);
  for(const patch of [{materials:[photo]},{materials:[{...image,image:"data:image/png;base64,AAAA"}]},{target:undefined},
    {materials:Array(5).fill(image)},{lessons:[{...lesson,id:"missing"}]}])assert.equal((await post({...input,...patch})).status,400);
});

test("continuous writing pauses only on the edited idea, even while a previous question is open",()=>{
  const {pausePoint}=require("../lib/whyboard/pause.ts");
  const first="我们的广义坐标是一个角度，先从变分法导出方程，下面我要换个角度做分析。";
  const next="沿着上一步的思路，如果拉格朗日量不显含这个坐标，就能确定一个不变量。";
  const earlier=first+"\n\n"+next;
  assert.equal(pausePoint(first,earlier),next);
  assert.equal(pausePoint(earlier,earlier+"\n\n再讨论另一个例子。"),false);
  assert.equal(pausePoint(earlier,earlier+"\n\n再讨论另一个例子。",true),"再讨论另一个例子。");
  assert.equal(pausePoint(earlier,first+"\n\n这个推理还没有讲完\n\n"+next,true),false);
  assert.equal(pausePoint(earlier,earlier+"\n\n$$",true),false);
  assert.equal(pausePoint(first,first+"\n\n"+next+"\n\n$$"),false);
  const formula="$$\n\\dot p_q=0\n$$";
  assert.equal(pausePoint(first,first+"\n\n"+formula,true),formula);
  assert.equal(pausePoint(first,first+"\n\n正在组织这段推理的中间几个步骤，我还没把需要的对称条件全部写好"),false);
  assert.equal(pausePoint(first,first+"\n\n"),false);
});

test("equation anchors distinguish identical expressions, inline math and passage boundaries",()=>{
  const {formulaReference}=require("../lib/whyboard/lecture.ts");
  const equation="$$p=q$$";
  const a={id:"a",title:"引理",body:"令 $x=0$。\n\n"+equation};
  const b={id:"b",title:"复用",body:equation+"\n\n重新代入之后有\n\n"+equation};
  const second=b.body.lastIndexOf(equation);
  assert.deepEqual(formulaReference([a,b],{quote:equation,sectionId:"b",at:second}).targets,[{sectionId:"b",start:second}]);
  assert.equal(formulaReference([a,b],{quote:equation,sectionId:"b",at:second}).label,"公式 (3)");
  assert.equal(formulaReference([a,b],{quote:"$x=0$",sectionId:"a"}).label,"行内公式");
  const joined=formulaReference([a,b],{quote:equation+"\n\n"+b.body,sectionId:"a"});
  assert.equal(joined.label,"公式 (1) 至 (3)");
  assert.equal(joined.targets.length,3);
  assert.equal(formulaReference([a,b],{quote:"$$z$$",sectionId:"a"}),undefined);
});

test("an automatic question must concern the latest passage and the requested review style must be supported",async()=>{
  const recent="两种证明都先用对称性消去交叉项。";
  const request={action:"listen",source:"model",topic:"主轴",text:"矩阵是对称的。\n\n"+recent,recent};
  const {parseListening}=require("../lib/whyboard/listen.ts");
  const prompt={decision:"ask",quote:"矩阵是对称的。",reason:"method",question:"这两个证明中，坐标变换为何都能消去交叉项？",hint:"检查正交性。"};
  assert.equal(parseListening(prompt,request).kind,"quiet");
  assert.equal(parseListening({...prompt,quote:recent},request).kind,"challenge");
  assert.equal((await post({...request,recent:"不存在的新段落"})).status,400);
  const proof={action:"recognize",source:"model",planId:"test",text:"我的推导",review:true};
  assert.equal((await post({...proof,style:"bogus"})).status,400);
  assert.equal((await post({...proof,review:false,style:"compare"})).status,400);
});
