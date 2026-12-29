import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { createRequire } from "node:module";
import ts from "typescript";
import { chromium } from "playwright-core";
import { guideFixture } from "./guide-fixture.mjs";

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
const base = new URL(process.env.WHYBOARD_URL || "http://127.0.0.1:3188");
assert.ok(["localhost","127.0.0.1","[::1]"].includes(base.hostname));
const shots = process.env.WHYBOARD_SHOTS;
if (shots) await mkdir(shots,{recursive:true});
const browser = await chromium.launch({
  executablePath:process.env.CHROME_PATH || (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : undefined),
  chromiumSandbox:true,headless:true,timeout:12_000,
});
const requests = [], calls = [], errors = [];
let configured=false, invalid=false, responseError=false;
const lesson = {
  kind:"derivation", title:"二次式的配方", message:"", subject:"数学",
  steps:[
    {title:"找出交叉项",hint:"把两个相同的括号乘开。",result:"交叉项是 $2ax$。",conclusion:"$(x+a)^2=x^2+2ax+a^2$"},
    {title:"匹配系数",hint:"比较一次项。",result:"令 $2a=b$，得到 $a=b/2$。",conclusion:"$x^2+bx=(x+b/2)^2-b^2/4$"},
  ],
  answer:"把二次式写成一个平方加一个常数，就很容易看出最小值。先从乘法开始。\n\n$$\n(x+a)^2=x^2+2ax+a^2\n$$\n\n中间出现了两次 $ax$，因为两个括号都能提供一个 $x$，另一个括号提供 $a$。\n\n要把 $x^2+bx$ 写成这种形式，令 $2a=b$，也就是 $a=b/2$。补上一个平方后还要减回去，才能让式子的值不变。\n\n$$\nx^2+bx=\\left(x+\\frac{b}{2}\\right)^2-\\frac{b^2}{4}\n$$\n\n例如 $x^2+8x=(x+4)^2-16$。平方至少为零，所以这个二次式的最小值是 $-16$。",
  sections:[],prerequisites:[],suggestions:["为什么加完还要减？"],links:["平方公式"],
};
const concept = {...lesson,kind:"concept",title:"完全平方公式",message:"完全平方可以写成两个相同因式的乘积。",steps:[],answer:"",
  prerequisites:[{title:"分配律",body:"括号外的因子要和括号内的每一项相乘。"}],
  sections:[{title:"从面积看交叉项",body:"把边长为 $x+3$ 的正方形分成四块，其中有两个长为 $x$、宽为 $3$ 的长方形。"},
    {title:"从乘法看平方",body:"用分配律把两个相同的因式相乘，得到 $(x+3)^2=x^2+6x+9$。"}]};
const services = {
  board:new ModelBoard(),
  loadSession:async()=>configured ? {owner:"test",credential:{model:"test-only",provider:"openai",apiKey:"test-only-unused-key"}} : null,
  invoke:async(_credential,call)=>{
    calls.push(call);
    if (call.name==="whyboard_start") {
      const plan=call.input.question.includes("概念") ? concept : lesson;
      return plan;
    }
    if (call.name==="whyboard_guide") {
      if (invalid) return {};
      const question=call.input.question || "";
      const entry=/第一次|从头|看不懂/.test(question) ? "read" : /复习|自测|先试/.test(question) ? "try" : "intro";
      return guideFixture(entry);
    }
    if (call.name==="whyboard_ask" || call.name==="whyboard_concept_ask") return {message:"两个括号都能贡献一个交叉项。"};
    if (call.name==="whyboard_respond") return responseError ? {} : {passed:call.input.submitted.includes("16"),feedback:"要补的是括号中常数的平方，即 $4^2=16$。",prerequisiteMistakes:[]};
    if (call.name==="whyboard_atlas_compare") return {connections:call.input.candidates.filter(c=>c.title===call.input.current.title)
      .map(c=>({id:c.id,relation:"same",reason:"根据学习目标比对。"}))};
    throw new Error("Unexpected provider operation "+call.name);
  },
};
const page = await browser.newPage({baseURL:base.origin,viewport:{width:1440,height:900},reducedMotion:"reduce"});
page.setDefaultTimeout(8_000);
page.on("pageerror",error=>errors.push(error.message));
page.on("console",m=>{if (m.type()==="error" && !/Failed to load resource/.test(m.text())) errors.push(m.text());});
await page.route("**/*",async route=>{
  const req=route.request();
  const url=new URL(req.url());
  if (url.origin!==base.origin) return route.abort();
  if (url.pathname==="/api/tutor/settings") return route.fulfill({json:{configured,scope:"local",...(configured && {provider:"openai",model:"test-only"})}});
  if (url.pathname==="/api/whyboard") {
    const body=req.postDataJSON();
    requests.push(body);
    const res=await handleBoardPost(new Request(req.url(),{method:"POST",headers:{"Content-Type":"application/json",Origin:base.origin},body:req.postData()}),services);
    return route.fulfill({status:res.status,json:await res.json()});
  }
  if (url.pathname.startsWith("/api/")) {
    errors.push("Unexpected endpoint "+url.pathname);
    return route.abort();
  }
  return route.continue();
});
const button = name=>page.getByRole("button",{name,exact:true});
const link = name=>page.getByRole("link",{name,exact:true});
const input = page.getByLabel("学习问题",{exact:true});
const stage = phase=>page.locator('.wg-stage[data-phase="'+phase+'"]').waitFor();
async function waitForAtlasTarget() {
  const deadline=Date.now()+8_000;
  while(Date.now()<deadline) {
    const request=requests.findLast(item=>item.action==="prepare"&&item.stage==="atlas"&&item.atlasTarget);
    if(request) return request;
    await new Promise(resolve=>setTimeout(resolve,20));
  }
  return undefined;
}
const events = ()=>page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith("whyboard:memory:v1:event:")).map(k=>JSON.parse(localStorage.getItem(k))));
async function widthCheck() {
  const failures=await page.evaluate(()=>{
    const overflow=[];
    if (document.documentElement.scrollWidth>innerWidth+1) overflow.push("page");
    for (const el of document.querySelectorAll(".wg-stage,.wg-page,.wg-stage button,.wg-answer-row,.wg-stage .cx-reading,.wb-composer,.wb-composer-tools,.wb-learning-history")) {
      if (!el.getClientRects().length) continue;
      const r=el.getBoundingClientRect();
      if (r.left< -1 || r.right>innerWidth+1 || el.scrollWidth>el.clientWidth+2) overflow.push(el.className);
    }
    return overflow;
  });
  assert.deepEqual(failures,[]);
}
async function capture(name,width=1440,height=900) {
  await page.setViewportSize({width,height});
  await page.evaluate(async()=>{await document.fonts.ready;await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));});
  await widthCheck();
  if (shots) await page.screenshot({caret:"initial",path:resolve(shots,name+".png"),animations:"disabled"});
}
async function start(question,phase) {
  await input.fill(question);
  await button("开始学习").click();
  await button("进入关键问题").waitFor();
  assert.deepEqual([requests[0].source,requests[0].mode,requests[0].guided], ["model","auto",undefined]);
  assert.equal(requests[0].atlasTopics,undefined);
  assert.equal(requests[1].action,"prepare");
  assert.equal(requests[1].stage,"guide");
  await button("进入关键问题").click();
  await stage(phase);
  assert.equal(calls.find(c=>c.name==="whyboard_start").input.mode,undefined);
}
const choose = i=>page.locator(".wg-choices button").nth(i).click();
try {
  await page.goto("/");
  await page.getByRole("heading",{name:/从看懂，\s*到自己会用。/}).waitFor();
  assert.equal(await page.getByRole("textbox").count(),0);
  assert.match(await page.locator("main").innerText(),/思考留给你，繁琐交给 AI/);
  await capture("home-dashboard");
  await capture("home-dashboard-mobile",390,844);
  await link("学习").click();
  await link("连接模型").waitFor();
  assert.equal(await page.getByRole("textbox").count(),1);
  await capture("guide-start");
  await capture("guide-start-mobile",390,844);
  await input.fill("我第一次学，想从头看二次式的配方。");
  await input.press("Enter");
  await page.getByRole("alert").getByText(/连接模型/).waitFor();
  assert.deepEqual(requests,[]);
  await link("模型设置").click();
  await page.getByRole("heading",{name:"模型设置"}).waitFor();
  configured=true;
  await page.goto("/learn");
  await input.waitFor();
  await page.locator('.wb-status-dot[data-active="true"]').waitFor();
  assert.match(await input.inputValue(),/我第一次学/);
  await button("更多方式").click();
  await button("智能引导").click();
  invalid=true;
  await button("开始学习").click();
  await page.locator(".wg-reading-layout").waitFor();
  await page.locator(".wg-preparing[role=alert]").getByText(/关键问题/).waitFor();
  assert.equal((await events()).length,0);
  invalid=false;
  await page.locator(".wg-preparing").getByRole("button",{name:"重试",exact:true}).click();
  await button("进入关键问题").waitFor();
  assert.equal(requests.filter(request=>request.action==="start").length,1);
  assert.equal(requests.filter(request=>request.action==="prepare"&&request.stage==="guide").length,2,JSON.stringify(requests.map(({action,stage,planId})=>({action,stage,planId}))));
  assert.ok(requests.filter(request=>request.action==="prepare"&&request.stage==="guide").every(request=>request.atlasTopics===undefined));
  await button("进入关键问题").click();
  await stage("read");
  const firstURL=page.url();
  const article=page.getByRole("article",{name:"完整讲解"});
  await article.locator(".katex-display").first().waitFor();
  assert.equal(await article.locator(".katex-display").count(),2);
  assert.equal(await page.locator(".wg-choices").count(),0);
  await capture("guide-reading");
  await capture("guide-reading-mobile",390,844);
  assert.equal(await button("问 AI").evaluate(el=>getComputedStyle(el).position),"static");
  await button("引用本段：完整推导").click();
  await button("在侧栏继续追问").click();
  await page.getByLabel("追问内容",{exact:true}).fill("为什么有两个交叉项？");
  await button("发送追问").click();
  await page.locator('.cx-turn[data-role="assistant"]').waitFor();
  assert.ok(requests.at(-1).quote.length>10);
  assert.equal(requests.at(-1).action,"ask");
  await capture("guide-ask-mobile",390,844);
  await page.keyboard.press("Escape");
  await button("先到这里").click();
  await stage("paused");
  assert.equal((await events()).filter(e=>e.kind==="step-pass" || e.id.endsWith(":completed")).length,0);
  await page.reload();
  await stage("paused");
  await link("返回提问").click();
  await button("学习记录").click();
  await page.getByRole("link",{name:/二次式的配方.*已读讲解/}).click();
  await stage("paused");
  assert.equal(page.url(),firstURL);
  await button("现在试试").click();
  await stage("test");
  assert.equal(await article.count(),0);
  await capture("guide-question");
  await capture("guide-question-mobile",390,844);
  await button("给点提示").click();
  await capture("guide-hint",320,680);
  await page.reload();
  await page.locator(".wg-hint").waitFor();
  await choose(0);
  await stage("fix");
  await capture("guide-fix",390,844);
  await page.reload();
  await stage("fix");
  await button("换个例子试试").click();
  await page.locator(".wg-prompt").getByText(/一共能乘出/).waitFor();
  await choose(0);
  await page.locator(".wg-previous").waitFor();
  assert.equal((await events()).filter(e=>e.kind==="step-pass" && e.assisted).length,1);
  await button("用自己的话回答").click();
  await page.getByLabel("你的回答",{exact:true}).fill("我觉得应该是16");
  await button("回看讲解").click();
  await article.waitFor();
  await button("合上讲解，继续试试").click();
  await page.getByLabel("你的回答",{exact:true}).waitFor();
  await page.reload();
  assert.equal(await page.getByLabel("你的回答",{exact:true}).inputValue(),"我觉得应该是16");
  responseError=true;
  await button("核对回答").click();
  await page.locator(".wg-quiz").getByRole("alert").waitFor();
  assert.equal(await page.getByLabel("你的回答",{exact:true}).inputValue(),"我觉得应该是16");
  await capture("guide-answer",390,844);
  responseError=false;
  await button("核对回答").click();
  await stage("done");
  assert.equal(requests.at(-1).key,"main-1");
  assert.equal(calls.at(-1).input.reference,"$16$");
  assert.match(await page.locator(".wg-skills").innerText(),/补讲后答对/);
  assert.match(await page.locator(".wg-skills").innerText(),/看过讲解后答对/);
  assert.equal(await page.evaluate(()=>Object.keys(sessionStorage).filter(k=>k.startsWith("whyboard:answer-draft:")).length),0);
  await page.locator(".wg-attempts summary").first().click();
  assert.equal(await page.locator(".wg-attempt:visible").count(),2);
  await page.locator(".wg-attempts summary").first().click();
  await capture("guide-finished");
  await capture("guide-finished-mobile",390,844);
  await button("再练一题").click();
  await stage("practice");
  await button("结束加练").click();
  await button("再练一题").click();
  await choose(1);
  await stage("result");
  const answers=await events();
  assert.equal(answers.filter(e=>e.kind==="mistake").length,2);
  assert.equal(answers.filter(e=>e.id.endsWith(":completed")).length,1);
  assert.equal(answers.find(e=>e.kind==="mistake" && e.stepId==="guide-practice").reviewPrompt,guideFixture().practice.prompt);
  await page.reload();
  await stage("result");
  await capture("guide-practice",320,680);
  await button("返回学习小结").click();
  await button("查看加练结果").click();
  await link("学到这里").click();
  await input.waitFor();
  assert.equal(await input.inputValue(),"");
  await start("完全平方公式的概念","intro");
  await capture("guide-intro");
  await capture("guide-intro-mobile",390,844);
  await button("看完整讲解").click();
  await article.waitFor();
  assert.equal(await article.locator(".cx-passage").count(),2);
  await page.locator(".wl-prerequisites summary").click();
  await capture("guide-concept",390,844);
  await button("合上讲解，试一步").click();
  await stage("test");
  await button("回看讲解").click();
  await article.waitFor();
  await link("返回学习").click();
  await start("复习一下完全平方公式的概念","test");
  await choose(1);
  await page.locator(".wg-previous").waitFor();
  await choose(2);
  await stage("done");
  assert.equal(await page.getByText("独立答对",{exact:true}).count(),2);
  await link("学到这里").click();
  await button("学习记录").click();
  await capture("guide-history",320,680);
  await page.goto("/map");
  await page.locator(".ka-index-row").first().click();
  await link("学习这个知识点").click();
  await input.waitFor();
  const label=await input.inputValue();
  assert.ok(label.length);
  await button("开始学习").click();
  await button("进入关键问题").waitFor();
  const topicPreparation=await waitForAtlasTarget();
  assert.ok(topicPreparation?.atlasTarget);
  await button("进入关键问题").click();
  await link("返回学习").click();
  await page.locator('input[type="file"]').setInputFiles({name:"notes.md",mimeType:"text/markdown",buffer:Buffer.from("用配方法看最小值。")});
  await page.locator(".wb-attachment-name").waitFor();
  await button("开始学习").click();
  await button("进入关键问题").waitFor();
  assert.match(requests.filter(request=>request.action==="start").at(-1).materials[0].text,/用配方法/);
  await button("进入关键问题").click();
  await link("返回学习").click();
  await start("如何理解二次式的配方？","intro");
  await button("我先试试").click();
  await stage("test");
  await button("我还不会，先看讲解").click();
  await article.waitFor();
  await link("打开演算纸").click();
  await button("源码模式").click();
  await page.locator("textarea#wd-draft").fill("保留原来的演算");
  await button("返回学习").click();
  await article.waitFor();
  await link("打开演算纸").click();
  assert.equal(await page.locator("textarea#wd-draft").inputValue(),"保留原来的演算");
  await button("返回学习").click();
  await article.waitFor();
  await page.evaluate(()=>{
    for (const [key,sessionId] of [["whyboard:sessions:v1","old-proof"],["whyboard:concept:sessions:v1","old-notes"]]) {
      const rows=JSON.parse(localStorage.getItem(key));
      const old=structuredClone(rows[0]);
      delete old.plan.guide;
      delete old.progress;
      old.sessionId=sessionId;
      localStorage.setItem(key,JSON.stringify([old,...rows]));
    }
  });
  configured=false;
  const count=requests.length;
  await page.goto("/learn?session=old-proof");
  await page.locator("textarea#wd-draft").waitFor();
  await button("返回学习").click();
  await input.waitFor();
  await page.goto("/learn?concept=old-notes");
  await article.waitFor();
  await link("返回提问").click();
  await input.waitFor();
  await page.goto(firstURL);
  await stage("result");
  await button("回看讲解").click();
  await article.waitFor();
  assert.equal(requests.length,count);
  await page.goto("/learn?session=missing");
  await page.getByText("找不到这份学习记录",{exact:true}).waitFor();
  assert.deepEqual(errors,[]);
  console.log("通过单输入框、断线保留、讲解与追问、刷新续学、补讲与再试、自由回答、加练、知识图谱及附件验证。");
} catch (error) {
  console.error({url:page.url(),errors,request:requests.at(-1)?.action,model:calls.at(-1)?.name});
  console.error((await page.locator("main").innerText()).slice(-480));
  if (shots) await page.screenshot({path:resolve(shots,"guide-error.png")});
  throw error;
} finally {
  await browser.close();
}
