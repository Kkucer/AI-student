import assert from "node:assert/strict";
import { chooseTheme } from "./choose-theme.mjs";
import { readFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { createRequire } from "node:module";
import ts from "typescript";
import { chromium } from "playwright-core";
import { createServer } from "node:http";

// Exercise the real request validation, model protocol, session lookup and atlas comparison.
// Only the credential store and the provider are replaced. Never use the browser profile or project keys.
const require = createRequire(import.meta.url);
require.extensions[".ts"] = (loaded, filename) => {
  const load = loaded.require.bind(loaded);
  loaded.require = name => name === "server-only" ? {} : load(name);
  loaded._compile(ts.transpileModule(readFileSync(filename,"utf8"), {
    compilerOptions: {module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
  }).outputText,filename);
};
const {handleBoardPost} = require("../lib/whyboard/http.ts");
const {ModelBoard} = require("../lib/whyboard/model.ts");
const {ModelProviderError} = require("../lib/tutor-provider-server.ts");
const base = new URL(process.env.WHYBOARD_URL || "http://127.0.0.1:3197");
assert.ok(["localhost","127.0.0.1","[::1]"].includes(base.hostname));
const shots = process.env.WHYBOARD_SHOTS;
if (shots) await mkdir(shots,{recursive:true});
const browser = await chromium.launch({
  executablePath:process.env.CHROME_PATH || (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : undefined),
  chromiumSandbox:true,headless:true,timeout:12_000,
});
const first=String.raw`$$
\frac{\mathrm d}{\mathrm dt}\frac{\partial L}{\partial\dot q}=\frac{\partial L}{\partial q}
$$`;
const second=String.raw`$$
p_q=\frac{\partial L}{\partial \dot q}
$$`;
const answer="如果拉格朗日量不显含某个广义坐标，那么相应的广义动量就守恒。\n\n### 从变分方程出发\n\n在固定端点、作用量取驻值时，每个独立的广义坐标 $q$ 都满足\n\n"+first+"\n\n等式左侧是一个量对时间的全导数。我们把这个量定义为广义动量。\n\n"+second+"\n\n### 循环坐标与对称性\n\n如果改变坐标不影响拉格朗日量，等式的右侧便恒为零。代入定义，可以直接得到守恒关系。\n\n$$\n\\dot p_q=0\n$$\n\n这个结论只要求坐标是循环的，不要求它的速度为零。";
const proof={kind:"derivation",title:"从欧拉–拉格朗日方程到动量守恒",message:"这里要找的是一个时间导数为零的量。",subject:"物理",answer,sections:[],
  prerequisites:[{title:"广义坐标",body:"用相互独立的参数 $q_i$ 描述系统的位形。这里每个参数都对应一个变分方程。"},
    {title:"作用量",body:"沿一条路径对拉格朗日量做时间积分，得到作用量。"}],
  suggestions:["为什么要对速度求偏导？","能举一个角动量守恒的例子吗？"],links:["拉格朗日力学"]};

const requests=[],errors=[];
const atlasReady=Promise.withResolvers();
const buttons=["这一步怎么得到的？","为什么要做这个变换？","每一项的物理意义是什么？","如果改变假设会怎样？","有没有更简单的推导方法？"];
let gate=Promise.withResolvers();
let cancelled=0;
let hold=true;
let supportCalls=0;
let partial=false,repairs=0;
let parallel=false,failTeacher=false,agents=0,lectures=0;
const intro=Promise.withResolvers(),notesReady=Promise.withResolvers();
const hint="先观察拉格朗日量中有没有显式出现这个坐标。";
const services={
  board:new ModelBoard(),loadSession:async()=>({owner:"test",credential:{model:"test-only",provider:"openai",apiKey:"test-only-unused-key"}}),
  invoke:async(_,call)=>{
    if(call.name==="whyboard_study_agent"){
      agents++;
      assert.deepEqual(Object.keys(call.input.current),["question"]);
      call.onText(JSON.stringify({message:hint}));
      await notesReady.promise;
      const {subject,prerequisites,suggestions,links}=proof;
      return {message:hint,subject,prerequisites,suggestions,links,connections:[]};
    }
    if(call.name==="whyboard_support"){
      supportCalls++;
      assert.equal(call.input.current.content,proof.answer);
      const {subject,prerequisites,suggestions,links}=proof;
      if(partial){
        if(!call.schema.required.includes("subject")){
          assert.deepEqual(call.schema.required,["links"]);
          assert.deepEqual(call.input.candidates,[]);
          if(++repairs===1)throw new ModelProviderError("openai","timeout");
          return {links};
        }
        return {subject,prerequisites,suggestions,links:[],connections:[]};
      }
      return {subject,prerequisites,suggestions,links,connections:[]};
    }
    const lesson=call.name==="whyboard_start";
    if(lesson && parallel){
      lectures++;
      call.onDelivery("stream");
      call.onDelivery("reasoning");
      await intro.promise;
      if(failTeacher)throw new ModelProviderError("openai","timeout");
    }
    assert.equal(typeof call.onText,"function");
    if(lesson)assert.deepEqual(call.schema.required,["message","kind","title","answer","sections"]);
    const result=lesson ? {message:proof.message,kind:proof.kind,title:proof.title,answer,sections:[]} : {message:"在固定端点下，先对 $L$ 取一阶变分，再对速度项分部积分。"};
    const raw=JSON.stringify(result);
    const at=lesson ? raw.indexOf("等式左侧") : raw.indexOf("再对");
    assert.ok(at>0);
    call.onText(raw.slice(0,at));
    if(hold)await Promise.race([gate.promise,new Promise((_,reject)=>call.signal.addEventListener("abort",()=>{
      cancelled++;
      reject(call.signal.reason);
    },{once:true}))]);
    call.signal.throwIfAborted();
    call.onText(raw.slice(at));
    return result;
  }
};
// A real chunked response. Only the mock API is served on this ephemeral port.
const api=createServer(async(req,res)=>{
  try{
    res.setHeader("Access-Control-Allow-Origin",base.origin);
    res.setHeader("Access-Control-Allow-Headers","Accept, Content-Type, X-Whyboard-Lesson, X-Whyboard-Agents");
    if(req.method==="OPTIONS"){res.writeHead(204);res.end();return;}
    assert.equal(req.url,"/api/whyboard");
    const parts=[];
    for await(const chunk of req)parts.push(chunk);
    const body=Buffer.concat(parts).toString();
    const input=JSON.parse(body);
    requests.push(input);
    if(input.action==="prepare" && input.stage==="atlas")await atlasReady.promise;
    const abort=new AbortController();
    res.on("close",()=>{if(!res.writableEnded)abort.abort();});
    const response=await handleBoardPost(new Request(base.origin+req.url,{method:"POST",headers:{Origin:base.origin,"Content-Type":"application/json",accept:req.headers.accept,"x-whyboard-lesson":req.headers["x-whyboard-lesson"]??"",
      ...(parallel && {"x-whyboard-agents":req.headers["x-whyboard-agents"]??""})},body,signal:abort.signal}),services);
    res.writeHead(response.status,Object.fromEntries(response.headers));
    for await(const chunk of response.body)res.write(chunk);
    res.end();
  }catch(e){errors.push(String(e));res.destroy();}
});
await new Promise(resolve=>api.listen(0,"127.0.0.1",resolve));
const mock="http://127.0.0.1:"+api.address().port;
const context=await browser.newContext({baseURL:base.origin,viewport:{width:1366,height:858},reducedMotion:"reduce"});
const page=await context.newPage();
page.setDefaultTimeout(6500);
page.on("pageerror",err=>errors.push(err.message));
page.on("console",message=>{if(message.type()==="error" && !message.text().includes("Failed to load resource"))errors.push(message.text().slice(0,220));});
await context.addInitScript(origin=>{
  localStorage.setItem("whyboard:theme","light");
  const send=window.fetch;
  window.fetch=(url,options)=>send(url==="/api/whyboard" ? origin+url : url,options);
},mock);
let slowReader=false;
await context.route("**/*",async route=>{
  const url=new URL(route.request().url());
  if(url.origin===mock)return route.continue();
  if(url.origin!==base.origin)return route.abort();
  if(slowReader && route.request().resourceType()==="script")await new Promise(resolve=>setTimeout(resolve,450));
  if(url.pathname==="/api/tutor/settings")return route.fulfill({json:{configured:true,scope:"local",provider:"openai",model:"test-only"}});
  if(url.pathname.startsWith("/api/")){errors.push(url.pathname);return route.abort();}
  return route.continue();
});
const button=name=>page.getByRole("button",{name,exact:true});
const input=page.getByLabel("学习问题",{exact:true});
const desktop=process.env.WHYBOARD_DESKTOP_ONLY==="1";
const shotsAt=async(name,width=1366,height=858)=>{
  if(desktop && width<960)return;
  await page.setViewportSize({width,height});
  await page.evaluate(async()=>{await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));});
  if(shots)await page.screenshot({path:resolve(shots,name+".png"),animations:"disabled"});
  const overflow=await page.evaluate(()=>[document.documentElement,...document.querySelectorAll(".wb-live-lecture,.wi-row,.wi-inline,.wi-host,.wg-body,.wi-compose,.cx-conversation,.wi-prompts,.wi-result")].filter(el=>el.scrollWidth>el.clientWidth+2).map(el=>el.className));
  assert.deepEqual(overflow,[],name);
};
const expectCancel=async count=>{
  const until=Date.now()+2200;
  while(cancelled<count && Date.now()<until)await new Promise(resolve=>setTimeout(resolve,20));
  assert.equal(cancelled,count,"server should stop before the mock model is allowed to finish");
};
const holdNext=()=>{gate=Promise.withResolvers();hold=true;};
const release=()=>{hold=false;gate.resolve();};
const askCount=()=>requests.filter(item=>item.action==="ask").length;
try{
  await page.goto("/learn");
  await page.locator('.wb-status-dot[data-active="true"]').waitFor();
  const question="如何从欧拉–拉格朗日方程导出广义动量守恒？";
  await input.fill(question);
  await button("开始学习").click();
  const preview=page.locator(".wb-live-lecture");
  await preview.locator(".katex-display").waitFor();
  await shotsAt("stream-preview");
  assert.ok(!(await preview.innerText()).includes('"kind"'));
  assert.equal(await page.locator(".wl-lecture").count(),0);
  await button("停止生成").click();
  await input.waitFor();
  assert.equal(await input.inputValue(),question);
  await expectCancel(1);
  assert.equal(await button("学习记录").count(),0);
  holdNext();
  await button("开始学习").click();
  await preview.waitFor();
  const previewTitle=await preview.locator("h1").boundingBox();
  const previewPaper=await preview.locator("article").boundingBox();
  slowReader=true;
  await page.evaluate(()=>{
    window.lostPreview=false;
    function sample(){
      if(!document.querySelector(".wb-live-lecture h1, .wg-reader-heading h1"))window.lostPreview=true;
      window.readingFrame=requestAnimationFrame(sample);
    }
    sample();
  });
  release();
  const formula=page.locator(".wl-lecture [data-number='1']");
  await formula.waitFor();
  slowReader=false;
  assert.equal(await page.evaluate(()=>{
    cancelAnimationFrame(window.readingFrame);
    return window.lostPreview;
  }),false,"加载讲义期间应保留预览");
  const status=page.locator("#wb-page-status .wg-atlas-status");
  await status.waitFor();
  const saved=()=>page.evaluate(()=>JSON.parse(localStorage.getItem("whyboard:sessions:v1"))[0].plan);
  assert.equal((await saved()).answer,answer);
  assert.deepEqual((await saved()).suggestions,[]);
  assert.equal(supportCalls,0);
  const heading=page.locator(".wg-reader-heading h1");
  const beforeAtlas=await heading.boundingBox();
  if(!desktop){
    await page.setViewportSize({width:320,height:650});
    assert.ok(await status.evaluate(el=>{
      const box=el.getBoundingClientRect();
      const back=document.querySelector(".wb-header-back") ?? document.querySelector(".wb-brand");
      const other=back.getBoundingClientRect();
      return (box.left>=other.right || box.top>=other.bottom) && box.right<=innerWidth;
    }),"图谱进度应与返回按钮分开");
    await page.setViewportSize({width:1366,height:858});
  }
  const other=await context.newPage();
  other.setDefaultTimeout(6500);
  const otherStatus=other.locator("#wb-page-status .wg-atlas-status");
  await other.goto(page.url());
  await otherStatus.waitFor();
  assert.equal(requests.filter(r=>r.action==="prepare" && r.stage==="atlas").length,1);
  atlasReady.resolve();
  await status.waitFor({state:"detached"});
  await otherStatus.waitFor({state:"detached"});
  assert.equal(supportCalls,1);
  assert.deepEqual((await saved()).suggestions,proof.suggestions);
  assert.equal((await saved()).subject,"物理");
  assert.deepEqual(await heading.boundingBox(),beforeAtlas,"后台图谱整理完成时讲义标题应保持原位");
  for(const [selector,initial] of [[".wg-body",previewPaper],[".wg-reader-heading h1",previewTitle]]) {
    const box=await page.locator(selector).boundingBox();
    assert.ok(Math.abs(box.x-initial.x)<1 && Math.abs(box.y-initial.y)<1,`${selector}: ${JSON.stringify({initial,box})}`);
  }
  const menu=page.getByLabel("讲解深度");
  await page.getByText("生成用时",{exact:true}).click();
  assert.match(await page.locator(".wg-generation-time").innerText(),/正文分段到达.*收到首段/);
  await page.getByText("生成用时",{exact:true}).click();
  await menu.selectOption("1");
  await page.getByText("这里要找的是一个时间导数为零的量。",{exact:true}).waitFor();
  assert.equal(askCount(),0);
  await menu.selectOption("0");
  await formula.focus();
  await formula.press("Enter");
  const box=page.locator(".wi-inline");
  await box.waitFor();
  assert.equal(await page.locator(".cx-conversation").count(),0);
  for(const text of buttons)assert.equal(await button(text).count(),1);
  assert.ok(await box.evaluate(el=>el.closest("[data-inquiry]").previousElementSibling.matches("[data-number='1']") ||
    !!el.closest("[data-inquiry]").previousElementSibling.querySelector("[data-number='1']")));
  await shotsAt("inquiry-choices");
  await page.keyboard.press("Escape");
  await box.waitFor({state:"detached"});
  await formula.click();
  holdNext();
  await button(buttons[0]).click();
  await box.locator(".wb-stream-text .katex").waitFor();
  assert.equal(requests.filter(item=>item.action==="ask").at(-1).quote,first);
  await shotsAt("inquiry-streaming");
  release();
  await box.getByText(/分部积分/).waitFor();
  await shotsAt("inquiry-answer");
  if(!desktop)await page.setViewportSize({width:360,height:780});
  await box.evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
  await shotsAt("inquiry-narrow",360,780);
  await button("收起公式追问").click();
  await formula.click();
  await box.getByText(/分部积分/).waitFor();
  assert.equal(askCount(),1);
  await button("换个问法").click();
  await button(buttons[0]).click();
  assert.equal(askCount(),1);
  const own=page.getByLabel("关于这条公式的追问");
  const text="如何处理边界项 $q$？";
  await own.fill(text);
  await box.locator(".wb-math-preview .katex").waitFor();
  holdNext();
  await own.press("Enter");
  await box.locator(".wb-stream-text").waitFor();
  await button("停止生成").click();
  assert.equal(await own.inputValue(),text);
  await expectCancel(2);
  release();
  await own.press("Enter");
  await box.locator(".wi-history").waitFor();
  assert.equal(askCount(),3);
  const last=requests.filter(r=>r.action==="ask").at(-1);
  assert.equal(last.history.length,2);
  assert.equal(last.question,text);
  await page.setViewportSize({width:1280,height:850});
  await button("在侧栏继续追问").click();
  const side=page.getByLabel("追问内容");
  await side.fill("继续说明约束。");
  const fieldPosition=()=>side.evaluate(el=>Math.round(el.getBoundingClientRect().bottom));
  const initialPosition=await fieldPosition();
  holdNext();
  await button("发送追问").click();
  await page.locator(".cx-turn .wb-stream-text .katex").waitFor();
  assert.equal(await fieldPosition(),initialPosition,"追问流式响应期间输入框应停留在原位");
  await button("停止生成").click();
  await button("发送追问").waitFor();
  assert.equal(await side.inputValue(),"继续说明约束。");
  await expectCancel(3);
  assert.equal(askCount(),4,"stop must not submit the draft again");
  assert.equal(await page.locator(".cx-turn[data-role=assistant]").count(),2);
  release();
  await button("发送追问").click();
  await page.locator(".cx-turn[data-role=assistant]").nth(2).waitFor();
  assert.equal(await fieldPosition(),initialPosition,"停止、重试和完成回答后输入框应停留在原位");
  await button("收起追问").click();
  await menu.selectOption("3");
  await page.locator(".wi-supplement").getByText(/分部积分/).waitFor();
  const count=askCount();
  await menu.selectOption("0");
  await menu.selectOption("3");
  await page.locator(".wi-supplement").getByText(/分部积分/).waitFor();
  assert.equal(askCount(),count);
  assert.equal(await page.locator(".cx-prose [data-number]").count(),3);
  await page.reload();
  await formula.click();
  await button("回到原式追问").click();
  await box.locator(".wi-history").waitFor();
  assert.equal(askCount(),count);
  await button("收起公式追问").click();
  const toggle=button("交互示例");
  const plots=page.locator(".wv-figure");
  await toggle.click();
  await page.getByRole("slider",{name:"路径扰动 c"}).press("Home");
  await plots.getByText(/作用量 S = 1.117/).waitFor();
  await shotsAt("plot-variation");
  await button("收起示例").click();
  assert.equal(askCount(),count);
  await page.getByRole("link",{name:"返回提问"}).click();
  await input.fill("特征向量、逐点收敛、相空间和高斯面的几何直觉");
  await button("开始学习").click();
  await toggle.click();
  const selector=page.getByLabel("选择交互示例");
  await page.getByRole("slider",{name:"向量角度"}).press("Home");
  await plots.getByText(/特征方向/).waitFor();
  await shotsAt("plot-matrix");
  await selector.selectOption({label:"逐点收敛与一致收敛"});
  await page.getByRole("slider",{name:"区间右端 a"}).press("Home");
  await plots.getByText(/最坏误差/).waitFor();
  await plots.evaluate(el=>el.scrollIntoView({block:"center"}));
  await shotsAt("plot-convergence",375,812);
  await selector.selectOption({label:"简谐振子的相轨迹"});
  await page.getByRole("slider",{name:"相位 θ"}).press("End");
  await plots.getByText("q = 1",{exact:true}).waitFor();
  await shotsAt("plot-phase",375,812);
  await selector.selectOption({label:"高斯面与电通量"});
  const slider=page.getByRole("slider",{name:"电荷位置 x/R"});
  await slider.press("End");
  await plots.getByText(/穿出/).waitFor();
  for(let i=0;i<14;i++)await slider.press("ArrowLeft");
  await plots.getByText(/先把它稍向内/).waitFor();
  await shotsAt("plot-flux",375,812);
  await chooseTheme(page,"青墨");
  await shotsAt("plot-dark",1152,816);
  assert.equal(await page.locator(".katex-error").count(),0);
  assert.equal(askCount(),count,"plots are entirely local");
  await status.waitFor({state:"detached"});
  partial=true;
  await page.goto("/learn");
  await input.fill("如何理解守恒量？");
  await button("开始学习").click();
  await status.getByText("标签缺失").waitFor();
  const incomplete=await saved();
  assert.deepEqual(incomplete.suggestions,proof.suggestions);
  assert.deepEqual(incomplete.missingSupport,["links"]);
  assert.ok(!incomplete.atlas.topicId.startsWith("pending-"));
  const callsBefore=supportCalls;
  await page.evaluate(()=>{
    const id=JSON.parse(localStorage.getItem("whyboard:sessions:v1"))[0].sessionId;
    localStorage.removeItem("whyboard:atlas-error:v1:"+id);
  });
  await page.reload();
  await status.getByText("标签缺失").waitFor();
  await other.goto(page.url());
  await otherStatus.getByText("标签缺失").waitFor();
  assert.equal(supportCalls,callsBefore);
  await status.getByRole("button",{name:"重试"}).click();
  await status.getByText("整理超时").waitFor();
  await otherStatus.getByText("整理超时").waitFor();
  await page.reload();
  await status.getByText("整理超时").waitFor();
  assert.equal(supportCalls,callsBefore+1);
  await shotsAt("support-timeout",320,650);
  assert.equal(await status.locator("button").evaluate(el=>getComputedStyle(el).color===getComputedStyle(el.parentElement).color),true);
  await status.getByRole("button",{name:"重试"}).click();
  await status.waitFor({state:"detached"});
  await otherStatus.waitFor({state:"detached"});
  await other.close();
  const repaired=await saved();
  assert.deepEqual(repaired.atlas,incomplete.atlas);
  assert.deepEqual(repaired.links,proof.links);
  assert.deepEqual(repaired.prerequisiteNotes,incomplete.prerequisiteNotes);
  assert.equal(repaired.answer,answer);
  assert.equal(repaired.missingSupport,undefined);
  assert.equal(supportCalls,callsBefore+2);
  parallel=true;
  await page.goto("/learn");
  await input.fill(question);
  const prior=requests.length;
  holdNext();
  await button("开始学习").click();
  await page.locator(".wb-study-hint").filter({hasText:hint}).waitFor();
  assert.equal(await preview.count(),0);
  await shotsAt("agent-hint",375,812);
  intro.resolve();
  await preview.locator(".katex-display").waitFor();
  assert.equal(await page.locator(".wb-study-hint").count(),0);
  release();
  await formula.waitFor();
  await status.waitFor();
  assert.equal((await saved()).answer,answer);
  await page.getByText("生成用时",{exact:true}).click();
  assert.match(await page.locator(".wg-generation-time").innerText(),/收到学习提示.*等待模型接口响应.*推理状态.*收到首段.*服务端/);
  notesReady.resolve();
  await status.waitFor({state:"detached"});
  assert.deepEqual((await saved()).suggestions,proof.suggestions);
  assert.ok(!JSON.stringify(await saved()).includes(hint));
  assert.deepEqual(requests.slice(prior).map(r=>r.action),["start","prepare"]);
  assert.equal(agents,1);assert.equal(lectures,1);
  failTeacher=true;
  await page.goto("/learn");
  await input.fill(question);
  await button("开始学习").click();
  await page.locator(".wb-generation-diagnostic summary").click();
  assert.match(await page.locator(".wb-generation-diagnostic").innerText(),/未收到可展示的正文/);
  assert.equal(await input.inputValue(),question);
  assert.equal(supportCalls,callsBefore+2);
  assert.deepEqual(errors,[]);
  assert.equal(cancelled,3);
  console.log("Verified streaming, cancellation, formula chips, custom inputs, local cache, context and restored questions.");
}catch(error){
  if(shots)await page.screenshot({path:resolve(shots,"stream-error.png")});
  console.error({errors,cancelled,actions:requests.map(item=>item.action)});
  throw error;
}finally{
  intro.resolve();notesReady.resolve();
  atlasReady.resolve();
  release();
  await browser.close();
  api.closeAllConnections();
  api.close();
}
