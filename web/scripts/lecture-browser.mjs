import assert from "node:assert/strict";
import { chooseTheme } from "./choose-theme.mjs";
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
const configured=true;
const releaseListening=Promise.withResolvers();

const first=String.raw`$$
\frac{\mathrm d}{\mathrm dt}\frac{\partial L}{\partial\dot q}=\frac{\partial L}{\partial q}
$$`;
const second=String.raw`$$
p_q=\frac{\partial L}{\partial \dot q}
$$`;
const answer="如果拉格朗日量不显含某个广义坐标，那么相应的广义动量就守恒。\n\n### 从变分方程出发\n\n在固定端点、作用量取驻值时，每个独立的广义坐标 $q$ 都满足\n\n"+first+"\n\n等式左侧是一个量对时间的全导数。我们把这个量定义为广义动量。\n\n"+second+"\n\n### 循环坐标与对称性\n\n如果改变坐标不影响拉格朗日量，等式的右侧便恒为零。代入定义，可以直接得到守恒关系。\n\n$$\n\\dot p_q=0\n$$\n\n这个结论只要求坐标是循环的，不要求它的速度为零。";
const proof={kind:"derivation",title:"从欧拉–拉格朗日方程到动量守恒",message:"",subject:"物理",answer,sections:[],
  prerequisites:[{title:"广义坐标",body:"用相互独立的参数 $q_i$ 描述系统的位形。这里每个参数都对应一个变分方程。"},
    {title:"作用量",body:"沿一条路径对拉格朗日量做时间积分，得到作用量。"}],
  suggestions:["为什么要对速度求偏导？","能举一个角动量守恒的例子吗？"],links:["拉格朗日力学"]};
const concept={...proof,kind:"concept",title:"循环坐标",message:"坐标改变时，拉格朗日量的值不变。",answer:"",
  sections:[{title:"定义",body:"在给定的坐标系里，拉格朗日量不显含坐标 $q$。\n\n"+first},
    {title:"运动学意义",body:String.raw`对应的广义动量守恒。这里的守恒不要求坐标本身固定。定义 $p_i=\partial L/\partial \dot q_i$。

计算时可使用 $p_i=\partial L/\partial \dot q_i=\partial T/\partial \dot q_i-\partial V/\partial \dot q_i$`}]};
const services={
  board:new ModelBoard(),
  loadSession:async()=>({owner:"test",credential:{model:"test-only",provider:"openai",apiKey:"test-only-unused-key"}}),
  invoke:async(_credential,call)=>{
    calls.push(call);
    if(call.name==="whyboard_start")return call.input.question.includes("概念")?concept:proof;
    if(call.name==="whyboard_listen"){
      if(call.input.recent && call.input.focus && call.input.recent.includes("另一个例子"))
        return {decision:"quiet",reason:"none",quote:"",hint:"",question:"",summary:""};
      if(call.input.recent && !call.input.focus){
        await releaseListening.promise;
        return {decision:"ask",reason:"gap",question:"你能从这一步推出的是哪个方向的动量守恒？",hint:"先选定坐标。",quote:"动量守恒",summary:""};
      }
      if(call.input.focus)return {decision:"resolved",reason:"none",question:"",hint:"",quote:"因此广义动量守恒。",summary:"循环坐标令右端偏导为零，所以相应的广义动量恒定。"};
      if(call.input.text.includes("安静"))return {decision:"quiet",reason:"none",question:"",hint:"",quote:"",summary:""};
      return {decision:"ask",reason:"bridge",question:"如果 $L$ 不显含 $q$，等号左侧哪个量不再随时间变化？",
        hint:"先让方程右端的偏导数为零。",quote:first,summary:""};
    }
    if(call.name==="whyboard_chapter")return {title:"对称性与守恒量",introduction:"先识别循环坐标，再用变分方程导出守恒量。",order:call.input.lessons.toReversed().map((item,i)=>({id:item.id,lead:i?"从方程中找出不变的量。":"先了解广义坐标在问题中的作用。"})),summary:"先确认拉格朗日量的依赖关系，再判断守恒律。"};
    if(call.name==="whyboard_integrate")return {sectionId:"answer",paragraph:6,body:"计算这个偏导时，应固定广义速度 $\\dot q$，只变化坐标。"};
    if(call.name==="whyboard_guide")return guideFixture("read");
    if(call.name==="whyboard_ask" || call.name==="whyboard_concept_ask")
      return {message:"保持广义速度不变时，改变 $q$ 不影响 $L$，所以对该坐标的偏导为零。"};
    if(call.name==="whyboard_review_proof")return {hasMistake:false,conclusions:[],feedback:"请先区分偏导数与沿轨道的全导数。",complete:false,prerequisiteMistakes:[]};
    if(call.name==="whyboard_atlas_compare")return {connections:[]};
    throw new Error("Unexpected operation "+call.name);
  }
};
const context = await browser.newContext({baseURL:base.origin,viewport:{width:1440,height:900},reducedMotion:"reduce"});
const page = await context.newPage();
page.setDefaultTimeout(16_000);
page.on("pageerror",error=>errors.push(error.message));
page.on("console",m=>{if (m.type()==="error" && !/Failed to load resource/.test(m.text())) errors.push(m.text());});
await context.route("**/*",async route=>{
  const req=route.request();
  const url=new URL(req.url());
  if (url.origin!==base.origin) return route.abort();
  if (url.pathname==="/api/tutor/settings") return route.fulfill({json:{configured,scope:"local",...(configured && {provider:"openai",model:"test-only"})}});
  if (url.pathname==="/api/whyboard") {
    const body=req.postDataJSON();
    requests.push(body);
    const res=await handleBoardPost(new Request(req.url(),{method:"POST",headers:{"Content-Type":"application/json",Origin:base.origin},body:req.postData()}),services);
    const json=await res.json();
    if(!res.ok)console.log("request failed",body.action, res.status,json);
    return route.fulfill({status:res.status,json});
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

const capture=async(name,width=1366,height=858)=>{
  if(process.env.WHYBOARD_DESKTOP_ONLY==="1" && width<960)return;
  await page.setViewportSize({width,height});
  await page.evaluate(async()=>{await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));});
  if(shots)await page.screenshot({path:resolve(shots,name+".png"),caret:"initial",animations:"disabled"});
  const overflow=await page.evaluate(()=>[document.documentElement,...document.querySelectorAll(".wl-toolbar,.wg-body,.wd-sheet,.cx-conversation,.cx-chat-compose,.wb-md-editor")].filter(el=>el.scrollWidth>el.clientWidth+2).map(el=>el.className));
  assert.deepEqual(overflow,[],name);
};
const draft=page.locator("textarea#wd-draft");
const chat=page.locator("#cx-question");
const askTool=page.locator(".wl-toolbar .cx-launch");
async function checkAskTool(){
  assert.ok(await askTool.evaluate(el=>{
    const style=getComputedStyle(el);
    return style.backgroundColor==="rgba(0, 0, 0, 0)" && style.backgroundImage==="none" &&
      style.borderWidth==="0px" && style.boxShadow==="none" && el.clientHeight>=44;
  }),"问 AI keeps a transparent, borderless 44px target");
}
const quizRequests=()=>requests.filter(r=>r.action==="prepare" && r.stage==="guide");
try {
  await page.addInitScript(()=>{localStorage.setItem("whyboard:theme","light");});
  await page.goto("/learn");
  await page.locator('.wb-status-dot[data-active="true"]').waitFor();
  await capture("lecture-start");
  // A new browser may only have a self-authored script. It should reopen without a reload.
  await input.fill("临时保留的问题");
  await button("我给 AI 讲").click();
  await page.locator(".wt-pad").waitFor();
  assert.equal(await page.locator(".wt-mini").getByRole("textbox").count(),1);
  await page.getByRole("textbox",{name:"我的讲稿",exact:true}).fill("我先从对称性讲起。");
  await button("直接讲解").click();
  assert.equal(await input.inputValue(),"临时保留的问题");
  await button("学习记录").click();
  await page.locator(".wb-learning-history li button").filter({hasText:"临时保留的问题"}).click();
  await page.locator(".wt-pad").waitFor();
  assert.equal(await page.locator(".wt-pad").inputValue(),"我先从对称性讲起。");
  assert.equal(await page.locator(".wt-topic").innerText(),"临时保留的问题");
  await button("直接讲解").click();
  assert.equal(requests.length,0);
  await input.fill("为什么 $q$ 是循环坐标时能推出动量守恒？");
  await page.locator(".wb-math-preview .katex").waitFor();
  await button("开始学习").click();
  const article=page.getByRole("article",{name:"完整讲解"});
  await article.waitFor();
  const url=page.url();
  assert.ok(!url.includes("prepare"));
  const equations=article.locator("[data-number]");
  await equations.first().waitFor();
  assert.deepEqual(await equations.evaluateAll(els=>els.map(el=>el.dataset.number)),["1","2","3"]);
  assert.equal(quizRequests().length,0);
  await capture("lecture-reading");
  await checkAskTool();
  await askTool.hover();
  await checkAskTool();
  await page.mouse.move(0,0);
  await chooseTheme(page,"新年");
  await page.locator('.ny-snow').waitFor();
  await capture("lecture-newyear");
  await capture("lecture-newyear-mobile",390,844);
  await chooseTheme(page,"青墨");
  await capture("lecture-dark",1180,800);
  await chooseTheme(page,"暖纸");
  await capture("lecture-reading-mobile",390,844);
  await checkAskTool();
  await page.locator(".wl-prerequisites summary").first().click();
  await page.locator(".wl-prerequisites details[open] .katex").waitFor();
  await page.locator(".wl-prerequisites summary").first().click();
  await page.setViewportSize({width:1366,height:858});
  const originalY=(await equations.first().boundingBox()).y;
  await equations.first().click();
  await page.locator(".wi-prompts").waitFor();
  assert.equal(await page.locator(".wi-prompts button").count(),5);
  assert.equal(await chat.count(),0);
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  assert.ok(Math.abs(originalY-(await equations.first().boundingBox()).y)<4);
  await equations.nth(1).click({modifiers:["Shift"]});
  await button("在侧栏继续追问").click();
  await chat.waitFor();
  assert.equal(await page.locator(".wi-inline").count(),0);
  assert.equal(await page.locator(".cx-quote-preview .katex-display").count(),2);
  assert.equal(await article.locator("[data-quoted][data-number]").count(),2);
  await button("公式 (1) 至 (2)，定位原式").click();
  assert.ok((await equations.first().boundingBox()).y>115);
  await chat.fill("在这里为什么 $\\partial L/\\partial q$ 为零？");
  await page.locator(".cx-chat-compose .wb-math-preview .katex").waitFor();
  assert.ok(await page.locator(".cx-quote-preview .katex").first().evaluate(el=>el.offsetHeight<90));
  await capture("lecture-chat");
  await checkAskTool();
  await button("发送追问").click();
  await page.locator(".cx-turn[data-role=assistant]").waitFor();
  assert.equal(requests.find(r=>r.action==="ask").quote,answer.slice(answer.indexOf(first),answer.indexOf(second)+second.length));
  const addition=article.getByText(/计算这个偏导时/);
  assert.equal(calls.filter(r=>r.name==="whyboard_integrate").length,0);
  await button("融入讲义").click();
  await addition.waitFor();
  await button("已融入讲义 · 撤销").click();
  await addition.waitFor({state:"detached"});
  await button("恢复到讲义").click();
  await addition.waitFor();
  await page.locator(".cx-revisions > summary").click();
  await button("查看原文").click();
  await addition.waitFor({state:"detached"});
  await button("回到当前讲义").click();
  await addition.waitFor();
  await page.locator(".cx-revisions > summary").click();
  await addition.locator(".katex").click();
  const inlineField=page.getByLabel("关于这条公式的追问");
  await button("回到原式追问").click();
  await inlineField.fill("这里把什么当成常数？");
  await button("在侧栏继续追问").click();
  assert.equal(await chat.inputValue(),"这里把什么当成常数？");
  await button("发送追问").click();
  await page.locator(".cx-turn[data-role=assistant]").nth(1).waitFor();
  assert.equal(requests.filter(r=>r.action==="ask").at(-1).activity.focus,"$\\dot q$");
  const asksBeforeSwitch=requests.filter(r=>r.action==="ask").length;
  await chat.fill("还想问一个细节");
  await page.evaluate(()=>window.scrollTo(0,0));
  await button("回到原式追问").click();
  await inlineField.waitFor();
  assert.equal(await chat.count(),0);
  assert.equal(await inlineField.inputValue(),"还想问一个细节");
  assert.equal(await page.locator(".wi-question").innerText(),"这里把什么当成常数？");
  assert.equal(await addition.locator('.katex[aria-expanded="true"]').count(),1);
  await page.waitForFunction(()=>document.querySelector('.wi-inline')?.getBoundingClientRect().top<innerHeight);
  await button("在侧栏继续追问").click();
  assert.equal(await chat.inputValue(),"还想问一个细节");
  assert.equal(requests.filter(r=>r.action==="ask").length,asksBeforeSwitch);
  await chat.fill("");
  await button("收起追问").click();
  // Collapse a multi-screen reply without jumping past the next paragraph.
  await addition.locator(".katex").click();
  await button("回到原式追问").click();
  await page.locator(".wi-result").evaluate(el=>{el.style.minHeight="180vh";});
  const collapse=page.locator(".wi-footer").getByRole("button",{name:"收起",exact:true});
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  await collapse.evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
  const nextBlock=await page.locator(".wi-host").evaluateHandle(el=>el.nextElementSibling);
  const beforeCollapse=await nextBlock.evaluate(el=>el.getBoundingClientRect().top);
  assert.ok((await page.locator(".wi-inline .wi-row").boundingBox()).y<0);
  assert.ok(beforeCollapse>0 && beforeCollapse<page.viewportSize().height);
  await collapse.click();
  await inlineField.waitFor({state:"detached"});
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const afterCollapse=await nextBlock.evaluate(el=>el.getBoundingClientRect().top);
  assert.ok(Math.abs(afterCollapse-beforeCollapse)<2,JSON.stringify({beforeCollapse,afterCollapse,scroll:await page.evaluate(()=>window.scrollY)}));
  await nextBlock.dispose();
  await addition.locator(".katex").click();
  assert.equal(await page.locator(".wi-question").innerText(),"这里把什么当成常数？");
  await collapse.click();
  assert.equal(requests.filter(r=>r.action==="ask").length,asksBeforeSwitch);
  await button("自主推导").click();
  await draft.waitFor();
  await capture("paper-empty");
  const sheet=page.locator(".wl-paper");
  const originalWidth=(await sheet.boundingBox()).width;
  const originalScroll=await page.evaluate(()=>scrollY);
  const blank=sheet.locator(".wb-md-document");
  await blank.click({position:{x:60,y:220}});
  assert.ok(await draft.evaluate(el=>el===document.activeElement));
  assert.ok(await draft.evaluate(el=>getComputedStyle(el).borderTopWidth==="0px"));
  const work="固定 $q$ 和 $\\dot q$ 的区别\n\n$$p=\\frac{\\partial L}{\\partial\\dot q}$$";
  await draft.fill(work);
  await page.locator(".wb-md-compiled .katex").waitFor();
  assert.equal(await page.getByRole("switch",{name:"换行自动识别"}).isChecked(),false);
  await capture("lecture-paper");
  await button("收起讲解").click();
  await article.waitFor({state:"hidden"});
  assert.ok((await sheet.boundingBox()).width>originalWidth);
  await capture("paper-focused");
  const expand=button("展开讲解");
  assert.equal(await expand.getAttribute("aria-expanded"),"false");
  assert.ok(await expand.evaluate(el=>{
    const rect=el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2));
  }),"展开讲解 must remain reachable below the sticky toolbar");
  assert.ok(await draft.evaluate(el=>el===document.activeElement && el.selectionStart===el.value.length));
  await button("展开讲解").click();
  await article.waitFor();
  assert.ok(Math.abs((await page.evaluate(()=>scrollY))-originalScroll)<3);
  await page.locator(".wl-paper-heading h2").click();
  await page.locator(".wd-editor .wb-md-rest .katex").nth(2).waitFor();
  assert.equal(await page.locator(".wd-editor .wb-md-rest .katex").count(),3);
  const target=await page.locator(".wb-md-rest .katex").nth(1).boundingBox();
  await page.mouse.click(target.x+target.width/2,target.y+target.height/2);
  assert.equal(await draft.evaluate(el=>el.value.slice(el.selectionStart,el.selectionEnd)),"\\dot q");
  assert.equal(await draft.inputValue(),"$\\dot q$");
  await page.keyboard.insertText("\\dot q_i");
  assert.equal(await page.locator(".wb-md-compiled .katex").count(),2);
  assert.equal(await page.locator(".wb-md-compiled annotation").nth(1).textContent(),"\\dot q_i");
  await capture("lecture-formula-edit",390,844);
  await button("收起讲解").click();
  await capture("paper-focused-phone",390,844);
  await button("展开讲解").click();
  await button("编辑整段").click();
  assert.ok((await draft.inputValue()).includes("固定 $q$ 和 $\\dot q_i$ 的区别"));
  await draft.press("Control+z");
  assert.ok((await draft.inputValue()).includes("$\\dot q$"));
  assert.equal(requests.filter(r=>r.action==="recognize").length,0);
  await page.getByLabel("推导反馈方式").selectOption("compare");
  await button("检查推导").click();
  await page.locator(".wd-review").waitFor();
  assert.equal(calls.find(r=>r.name==="whyboard_review_proof").input.lesson.reference,answer);
  await button("带上推导问 AI").click();
  await chat.fill("我这里写对了吗？");
  await button("发送追问").click();
  await page.locator(".cx-turn[data-role=assistant]").nth(2).waitFor();
  assert.equal(requests.filter(r=>r.action==="ask").at(-1).draft,work);
  await button("收起追问").click();
  await button("收起推导").click();
  await capture("lecture-phone",320,680);
  assert.equal(quizRequests().length,0);
  await equations.first().click();
  await button("在侧栏继续追问").click();
  await chat.fill("先保留对这个公式的追问");
  await button("回到原式追问").click();
  assert.equal(await inlineField.inputValue(),"先保留对这个公式的追问");
  assert.equal(await equations.first().getAttribute("aria-expanded"),"true");
  await button("在侧栏继续追问").click();
  await button("练习").click();
  await page.locator(".wg-choices button").first().waitFor();
  assert.equal(quizRequests().length,1);
  assert.equal(await chat.count(),0);
  await page.locator(".wl-practice .cx-launch").click();
  assert.equal(await chat.count(),1);
  assert.equal(await chat.inputValue(),"");
  await chat.fill("练习中的草稿");
  await chat.press("Escape");
  await chat.waitFor({state:"detached"});
  await button("返回讲解").click();
  await chat.waitFor();
  assert.equal(await chat.inputValue(),"先保留对这个公式的追问");
  assert.equal(await page.locator(".cx-quote-preview .katex-display").count(),1);
  await button("移除引用").click();
  assert.equal(await button("回到原式追问").count(),0);
  await chat.fill("");
  await button("收起追问").click();
  await button("练习").click();
  await page.locator(".wg-choices button").first().waitFor();
  await page.locator(".wl-practice .cx-launch").click();
  assert.equal(await chat.inputValue(),"练习中的草稿");
  await button("收起追问").click();
  await button("返回讲解").click();
  assert.equal(quizRequests().length,1);
  await page.reload();
  await article.waitFor();
  await addition.waitFor();
  assert.equal(calls.filter(r=>r.name==="whyboard_integrate").length,1);
  await button("自主推导").click();
  await page.locator(".wd-editor .wb-md-rest .katex").first().waitFor();
  await chooseTheme(page,"夜雨");
  await capture("paper-rain",1180,800);
  assert.ok(await sheet.evaluate(el=>el.scrollHeight<=el.clientHeight+1),"a short review fits above the actions");
  await capture("paper-tablet",768,900);
  await capture("paper-phone",320,680);
  await chooseTheme(page,"暖纸");
  await page.setViewportSize({width:1366,height:858});
  await button("源码模式").click();
  const longLine="按定义代入广义动量，再比较等号两边。".repeat(36);
  await draft.fill(longLine);
  const narrowHeight=await draft.evaluate(el=>el.clientHeight);
  await button("收起讲解").click();
  await page.waitForFunction(h=>document.querySelector("#wd-draft").clientHeight<h,narrowHeight);
  await expand.click();
  await page.waitForFunction(h=>document.querySelector("#wd-draft").clientHeight===h,narrowHeight);
  assert.ok((await draft.boundingBox()).height<(await blank.boundingBox()).height);
  assert.equal(await draft.inputValue(),longLine);
  await draft.fill(work);
  await button("实时阅览").click();
  await button("收起讲解").click();
  await button("带上推导问 AI").click();
  await chat.waitFor();
  assert.ok(await sheet.isVisible() && !await article.isVisible());
  await expand.click();
  await chat.waitFor({state:"hidden"});
  assert.ok(await sheet.isVisible() && await article.isVisible());
  await button("收起推导").click();
  await link("返回提问").click();
  await input.fill("解释循环坐标的概念");
  await button("开始学习").click();
  await article.waitFor();
  const inline=page.locator(".cx-prose").nth(1).locator(".katex[data-equation-start]");
  await inline.nth(1).waitFor();
  await page.evaluate(async()=>{await document.fonts.ready;});
  assert.ok(await inline.first().evaluate(el=>el.clientWidth===el.scrollWidth && getComputedStyle(el).display==="inline-block"));
  const wide=inline.nth(1);
  await wide.evaluate(el=>{el.closest("p").style.width=el.querySelector(".katex-html").offsetWidth+40+"px";});
  await page.locator(".cx-prose [data-wide-math]").first().waitFor();
  assert.ok(await wide.evaluate(el=>{
    const line=el.closest("p").getBoundingClientRect(),box=el.getBoundingClientRect();
    return el.scrollWidth===el.clientWidth && Math.abs(line.left+line.right-box.left-box.right)<2;
  }));
  assert.ok(await wide.evaluate(el=>{
    el.closest("p").style.width="180px";
    el.scrollLeft=el.scrollWidth;
    return el.clientWidth<=180 && el.scrollLeft>0 && parseFloat(getComputedStyle(el).paddingBottom)>=10;
  }));
  await wide.evaluate(el=>el.closest("p").style.removeProperty("width"));
  await page.locator(".cx-prose").first().evaluate(root=>{
    const other=document.querySelectorAll(".cx-prose")[1];
    const range=document.createRange();
    range.setStart(root.querySelector("p").firstChild,0);
    range.setEnd(other.querySelector("p").firstChild,10);
    const s=getSelection();
    s.removeAllRanges();s.addRange(range);
  });
  await button("引用选中内容问 AI").click();
  await chat.fill("请把选中的几行连起来。");
  await button("回到原文下方").click();
  const selectedText=page.getByLabel("关于这段文字的追问");
  assert.equal(await selectedText.inputValue(),"请把选中的几行连起来。");
  assert.equal(await page.locator('.cx-prose').nth(1).locator('.wi-host').count(),1);
  await button("发送选段追问").click();
  await page.locator(".wi-result .katex").first().waitFor();
  const quote=requests.find(r=>r.action==="conceptAsk").quote;
  assert.ok(quote.includes(first) && quote.includes("对应的广义动量"));
  await capture("lecture-concept");
  await button("收起选段追问").click();
  await page.reload();
  await article.waitFor();
  const selectText=async()=>{
    await page.locator(".cx-prose").first().evaluate(root=>{
      const range=document.createRange();range.selectNodeContents(root.querySelector('p').firstChild);
      const s=getSelection();s.removeAllRanges();s.addRange(range);
    });
    await button("引用选中内容问 AI").click();
  };
  await selectText();
  await selectedText.fill("请解释这句话。");
  await capture("lecture-quoted-text-mobile",390,844);
  await button("在侧栏继续追问").click();
  assert.equal(await chat.inputValue(),"请解释这句话。");
  await chat.fill("");
  await button("收起追问").click();
  await equations.first().click();
  await button("回到原式追问").click();
  await button("收起公式追问").click();
  await selectText();
  await button("在侧栏继续追问").click();
  await button("收起追问").click();
  await link("返回提问").click();
  await button("我给 AI 讲").click();
  await button("新讲稿").click();
  const script=page.getByRole("textbox",{name:"我的讲稿",exact:true});
  const listens=()=>requests.filter(r=>r.action==="listen");
  const auto=page.getByRole("checkbox",{name:"停笔时追问"});
  assert.equal(await page.locator(".wt-mini").getByRole("textbox").count(),1);
  await script.fill("欧拉–拉格朗日方程");
  await script.press("Enter");
  const opening="固定两端点之后，我从变分法得到了下面这个方程。";
  await page.keyboard.insertText(opening);
  await script.press("Enter");
  await script.press("Enter");
  await page.keyboard.insertText(first);
  const initialScript="欧拉–拉格朗日方程\n"+opening+"\n\n"+first;
  assert.equal(await script.inputValue(),initialScript);
  await page.locator(".wt-formula .katex").waitFor();
  await button("编辑这条公式").click();
  assert.equal(await script.evaluate(el=>el.value.slice(el.selectionStart,el.selectionEnd)),first.slice(2,-2).trim());
  await script.press("Control+End");
  await script.evaluate(el=>el.setSelectionRange(el.value.length,el.value.length));
  const field=await script.elementHandle();
  const stillWriting=async()=>{
    assert.ok(await page.evaluate(input=>document.activeElement===input && input.selectionStart===input.value.length && input.selectionEnd===input.value.length,field));
    assert.equal(await page.locator(".wt-mini").getByRole("textbox").count(),1);
  };
  assert.equal(listens().length,0);
  await button("请 AI 听听").click();
  await page.locator(".wt-question").waitFor();
  assert.equal(listens().length,1);
  await stillWriting();
  assert.equal(await page.locator(".wt-question .wt-hint").count(),0);
  await page.keyboard.insertText("这一行可以撤销。");
  await script.press("ControlOrMeta+z");
  assert.equal(await script.inputValue(),initialScript);
  await capture("lecture-teach");
  await capture("lecture-teach-narrow",320,720);
  await page.setViewportSize({width:1366,height:858});
  await button("给个提示").click();
  await page.locator(".wt-question .wt-hint").waitFor();
  await button("收起追问").click();
  await page.locator(".wt-log summary").click();
  await button("放回旁边").click();
  await button("定位原句").click();
  assert.equal(await script.evaluate(el=>el.value.slice(el.selectionStart,el.selectionEnd)),first);
  await auto.check();
  await script.focus();
  await script.evaluate(el=>el.setSelectionRange(el.value.length,el.value.length));
  const waitForListen=()=>page.waitForRequest(r=>r.url().endsWith("/api/whyboard") && r.postDataJSON().action==="listen");
  const next=waitForListen();
  await page.keyboard.insertText("\n\n我继续讲另一个例子。");
  await next;
  await button("请 AI 听听").waitFor();
  await stillWriting();
  assert.equal(await page.locator(".wt-question").count(),1);
  assert.ok(listens()[1].recent.includes("另一个例子"));
  assert.equal(listens()[1].focus.quote,first);
  assert.equal(await script.inputValue(),initialScript+"\n\n我继续讲另一个例子。");
  await page.keyboard.insertText("\n\n右端为零，左侧是广义动量对时间的全导数，因此广义动量守恒。");
  await page.locator(".wt-feedback").waitFor();
  await stillWriting();
  assert.equal(await page.locator(".wt-question").count(),0);
  assert.equal(listens()[2].focus.quote,first);
  assert.ok(!listens()[2].recent.includes("另一个例子"));
  await auto.uncheck();
  if(!await page.locator(".wt-log").evaluate(el=>el.open))await page.locator(".wt-log summary").click();
  await button("加入复习").click();
  await button("已加入复习").waitFor();
  await button("新讲稿").click();
  await script.fill("安静。这一段已经讲清了，暂时没有新问题。");
  await button("请 AI 听听").click();
  await page.getByText("暂时没有需要追问的地方。").waitFor();
  assert.equal(await page.locator(".wt-question").count(),0);
  await capture("lecture-teach-phone",375,812);
  await auto.check();
  const before=await script.inputValue();
  const more="这里需要区分广义和线动量。如果某个坐标完全没有出现在拉格朗日量中，就可以判断动量守恒。";
  await script.fill(before+"\n\n"+more);
  await page.waitForTimeout(500);
  assert.equal(listens().length,4);
  await auto.uncheck();
  await auto.check();
  const reply=page.waitForRequest(r=>r.url().endsWith("/api/whyboard") && r.postDataJSON().action==="listen");
  await script.fill(before+"\n\n"+more+"\n\n"+more.replace("线动量","角动量"));
  const automatic=(await reply).postDataJSON();
  assert.ok(automatic.recent.includes("角动量") && !automatic.recent.includes("安静"));
  await button("停止").waitFor();
  await script.fill(before+"又有新的想法");
  releaseListening.resolve();
  await auto.uncheck();
  await page.waitForTimeout(220);
  assert.equal(await page.locator(".wt-question").count(),0);
  await page.reload();
  await button("我给 AI 讲").click();
  await script.waitFor();
  await page.getByLabel("切换讲稿").selectOption({label:"欧拉–拉格朗日方程"});
  await page.locator(".wt-log summary").click();
  await button("已加入复习").waitFor();
  assert.equal(listens().length,5);
  await button("直接讲解").click();
  await button("学习记录").click();
  await link("全部笔记").click();
  const lectureRow=page.locator(".bk-note-row",{hasText:"从欧拉"});
  const href=await lectureRow.getAttribute("href");
  const linkId=new URL(href,base).searchParams.get("note");
  assert.ok(linkId.startsWith("note:"));
  await lectureRow.click();
  await page.locator(".bk-single").waitFor();
  assert.match(await page.locator(".bk-single").innerText(),/计算这个偏导时/);
  await capture("note-reader",390,844);
  await link("全部笔记").click();
  await page.getByLabel("搜索笔记").waitFor();
  await capture("library-notes");
  await capture("library-notes-mobile",375,812);
  await page.getByLabel("搜索笔记").fill("从欧拉");
  assert.equal(await page.locator(".bk-note-row").count(),1);
  await link("AI 整理笔记").click();
  await page.getByRole("checkbox",{name:/从欧拉/}).check();
  await page.getByRole("checkbox",{name:/循环坐标/}).check();
  assert.ok(!await page.getByLabel(/包含我的推导/).isChecked());
  await capture("lecture-organize-mobile",390,844);
  await capture("lecture-organize");
  assert.equal(requests.filter(r=>r.action==="chapter" || r.action==="composeBook").length,0);
  await link("全部笔记").click();await lectureRow.click();await page.locator(".bk-single").waitFor();
  await page.emulateMedia({media:"print"});
  const pdf=await page.pdf({format:"A4",preferCSSPageSize:true});
  assert.ok(pdf.length>15000);
  assert.equal(await page.locator(".wb-header:visible").count(),0);
  assert.equal(await page.locator(".bk-control:visible").count(),0);
  await page.emulateMedia({media:"screen"});
  // Keep a live note open while another tab revises the source and adds a lesson under a merged topic.
  const peer=await context.newPage();
  await peer.goto("/learn?notes=1");
  await peer.waitForURL("**/library");
  const sessionId=await peer.evaluate(()=>{
    const [lesson]=JSON.parse(localStorage.getItem("whyboard:sessions:v1"));
    const key="whyboard:concept:notes:v1:"+lesson.sessionId;
    const notes=JSON.parse(localStorage.getItem(key));
    notes.revisions[0].changes.push(Date.now());
    localStorage.setItem(key,JSON.stringify(notes));
    return lesson.sessionId;
  });
  await page.locator(".bk-single").getByText(/计算这个偏导时/).waitFor({state:"detached"});
  await peer.evaluate(({sessionId,linkId})=>{
    const key="whyboard:concept:notes:v1:"+sessionId;
    const notes=JSON.parse(localStorage.getItem(key));
    notes.revisions[0].changes.push(Date.now());
    localStorage.setItem(key,JSON.stringify(notes));
    const sessions="whyboard:concept:sessions:v1";
    const rows=JSON.parse(localStorage.getItem(sessions));
    const plan={...rows[0].plan,id:"concept-model-new",title:"守恒量的例子",overview:"平移对称性对应线动量守恒。",
      sections:[{id:"s1",title:"例子",body:"自由质点沿直线做匀速运动。"}],
      atlas:{topicId:"atlas-symmetry",title:"对称性与守恒",mergedIds:[linkId.slice(5)],parentIds:[],dependentIds:[],relatedIds:[]}};
    localStorage.setItem(sessions,JSON.stringify([{sessionId:"second-study",plan,updated:Date.now()},...rows]));
  },{sessionId,linkId});
  await page.locator(".bk-single").getByText(/自由质点沿直线/).waitFor();
  assert.match(await page.locator(".bk-single").innerText(),/计算这个偏导时/);
  await peer.evaluate(sessionId=>{
    const old={id:"legacy",title:"旧教材",includeWork:false,chapters:[{id:"ch1",title:"未命名章节",items:[sessionId]}]};
    localStorage.setItem("whyboard:books:v1",JSON.stringify([old]));
  },sessionId);
  await page.goto("/learn?books=1");
  await page.waitForURL("**/library?view=organize");
  await link("全部笔记").click();
  await page.locator(".bk-note-row",{hasText:"旧教材"}).click();
  await page.locator(".bk-single").getByText(/计算这个偏导时/).waitFor();
  assert.match(await page.locator(".bk-single h2").first().innerText(),/从欧拉/);
  await peer.close();
  assert.deepEqual(errors,[]);
  console.log("Lecture, math, proof, optional quiz, listening, revisions, legacy notes and A4 export passed.");
} catch(error){
  if(shots)await page.screenshot({path:resolve(shots,"lecture-error.png"),caret:"initial"});
  console.error({errors,requests:requests.map(r=>r.action+(r.stage??"")),url:page.url()});
  throw error;
} finally{await browser.close();}
