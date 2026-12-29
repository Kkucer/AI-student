import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { guideFixture } from "./guide-fixture.mjs";

const base=new URL(process.env.WHYBOARD_URL || "http://127.0.0.1:3188");
assert.ok(["127.0.0.1","localhost","[::1]"].includes(base.hostname));
const shots=process.env.WHYBOARD_SHOTS;
if (shots) await mkdir(shots,{recursive:true});
const plan={id:"model-free-desk",title:"质心系角动量定理",question:"在质心系里，为什么外力矩决定角动量的变化？",
  subject:"物理",source:"model",steps:[],suggestions:["怎样判断这一项是否为零？","我这里能直接对时间求导吗？"],
  answer:[
    "设第 $i$ 个质点的质量为 $m_i$，总质量为 $M$。在惯性系中，用 $\\vec r_c$ 表示质心的位置。把坐标原点平移到质心，坐标轴方向保持不变。",
    "$$\n\\vec r_c=\\frac{1}{M}\\sum_i m_i\\vec r_i,\\qquad \\vec r_i'=\\vec r_i-\\vec r_c\n$$",
    "由质心定义，$\\sum_i m_i\\vec r_i'=0$。对时间求导可得 $\\sum_i m_i\\vec v_i'=0$。用相对质心的位矢和速度定义角动量。",
    "$$\n\\vec L_c=\\sum_i\\vec r_i'\\times m_i\\vec v_i'\n$$",
    "对时间求导，速度与自身的叉积为零。质心加速度那一项的系数是 $\\sum_i m_i\\vec r_i'$，因此也为零。",
    "$$\n\\frac{\\mathrm d\\vec L_c}{\\mathrm dt}=\\sum_i\\vec r_i'\\times m_i(\\vec a_i-\\vec a_c)=\\sum_i\\vec r_i'\\times m_i\\vec a_i\n$$",
    "若内力成对等大反向且沿两质点连线，内力矩之和为零。因此角动量的变化率等于关于质心的总外力矩。",
    "$$\n\\frac{\\mathrm d\\vec L_c}{\\mathrm dt}=\\vec M_c^{\\text{外}}\n$$",
  ].join("\n\n")};
const previous={...plan,id:"model-old",steps:["a","b","c"].map(id=>({
  id,title:"旧步骤"+id,hint:"旧提示",result:"参考答案不能混进我的推导",conclusion:"$x=1$"}))};
const old={version:1,rootId:previous.id,plan:previous,mode:"hint",drafts:{c:"代回原式"},
  proofs:{a:{kind:"next",text:"选择质心作原点",message:"已通过"},b:{kind:"covered",text:"",message:"已包含"}},
  question:"我上次写到哪了？",messages:[{role:"assistant",content:"从质心的定义开始。"}],
  files:[{id:"sheet",name:"笔记.txt",text:"第一份笔记",status:"ready",scope:"c"}]};
const first="$\\sum_i m_i\\vec r_i'=0$";
const second="$\\sum_i m_i\\vec v_i'=0$";
const final="$\\frac{d\\vec L_c}{dt}=\\vec M_c$";
const fileQuote="$\\vec r_i'=\\vec r_i-\\vec r_c$";
const browser=await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.CHROME_PATH ||
  (process.platform==="darwin"?"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome":undefined)});
const page=await browser.newPage({baseURL:base.origin,viewport:{width:1440,height:900},reducedMotion:"reduce"});
page.setDefaultTimeout(8000);
const calls=[];
const errors=[];
const button=name=>page.getByRole("button",{name,exact:true});
const paper=page.getByRole("textbox",{name:"我的推导",exact:true});
const quotes=page.locator(".wd-quote");
const toggle=page.getByRole("switch",{name:"换行自动识别"});
const recognitions=()=>calls.filter(call=>call.action==="recognize");
const waitForCount=async count=>page.waitForFunction(n=>document.querySelectorAll(".wd-quote").length===n,count);
const waitForSelection=quote=>page.waitForFunction(expected=>{
  const field=document.querySelector("#wd-draft");
  return document.activeElement===field && field.value.slice(field.selectionStart,field.selectionEnd)===expected;
},quote);
const snapshot=async(name,width=1440,height=900)=>{
  await page.setViewportSize({width,height});
  await page.evaluate(async()=>{await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));});
  if (shots) await page.screenshot({path:resolve(shots,name+".png"),animations:"disabled"});
  const layout=await page.evaluate(()=>{
    const bad=[];
    if(document.documentElement.scrollWidth>innerWidth+1) bad.push("page");
    for(const element of document.querySelectorAll(".wd-header,.wd-sheet,.wb-study-heading,.wd-findings,.wg-body,.cx-conversation,.wb-study-actions,.wd-footer")) {
      if(element.scrollWidth>element.clientWidth+1) bad.push(element.className);
    }
    return bad;
  });
  assert.deepEqual(layout,[],name);
};
let gate;
function block() {
  const waiting=Promise.withResolvers();
  const arrived=Promise.withResolvers();
  gate={waiting,arrived};
  return {release:waiting.resolve,entered:arrived.promise};
}
let fail=false;
try {
  page.on("pageerror",error=>errors.push(error.message));
  await page.addInitScript(({plan,previous,old})=>{
    if (localStorage.getItem("whyboard:sessions:v1")) return;
    const record=(plan,sessionId)=>({plan,sessionId,updated:Date.now(),completed:0,total:1});
    localStorage.setItem("whyboard:sessions:v1",JSON.stringify([record(plan,"free"),{...record(previous,"legacy"),completed:3,total:3}]));
    localStorage.setItem("whyboard:desk:v1:legacy",JSON.stringify(old));
  },{plan,previous,old});
  await page.route("**/*",async route=>{
    const url=new URL(route.request().url());
    if (url.origin!==base.origin) return route.abort();
    if (url.pathname==="/api/tutor/settings") return route.fulfill({json:{configured:true,provider:"custom",model:"isolated-fixture"}});
    if (url.pathname==="/api/material/recognize") return route.fulfill({json:route.request().method()==="GET" ? {available:true} :
      {page:1,engine:"vision",text:"由此得到：= �",formulas:[]}});
    if (url.pathname.startsWith("/api/material/")) {errors.push("unexpected vision request");return route.abort();}
    if (url.pathname!=="/api/whyboard") return route.continue();
    const request=route.request().postDataJSON();
    calls.push(request);
    if(request.action==="inspectOcr") {
      assert.deepEqual(request.pages,["由此得到：= �"]);
      return route.fulfill({json:{kind:"ocrCheck",pages:[1]}});
    }
    if (request.action==="prepare") return route.fulfill({json:{kind:"prepared",planId:plan.id,stage:"guide",guide:guideFixture("read")}});
    if (request.action==="ask") return route.fulfill({json:{kind:"answer",message:"你可以从质心的定义出发，检查对时间求导后的式子。"}});
    if (request.action!=="recognize") {
      errors.push("unexpected request "+request.action);
      return route.abort();
    }
    if (gate) {
      const queued=gate;
      gate=undefined;
      queued.arrived.resolve();
      await queued.waiting.promise;
    }
    if (fail) return route.fulfill({status:502,json:{message:"本次识别中断，草稿已保留。"}});
    const known=[first,second,final].filter(quote=>request.text.includes(quote));
    const picked=request.review?known:known.slice(-1);
    if (request.materials?.some(item=>item.text.includes(fileQuote))) picked.push(fileQuote);
    return route.fulfill({json:{kind:"findings",conclusions:[...picked,...picked,"伪造结论"],
      complete:known.includes(final),...(request.review && {feedback:"质心定义的运用正确。",hasMistake:false})}});
  });
  await page.goto("/learn?session=free");
  await paper.waitFor();
  await snapshot("proof-empty");
  // Exercise full-document selections and long-range scrolling in source mode.
  await button("源码模式").click();
  assert.equal(await page.locator(".wd-board textarea").count(),1);
  assert.equal(await quotes.count(),0);
  assert.equal(await page.locator(".wd-answer").count(),0);
  await paper.fill(first);
  await page.waitForTimeout(470);
  assert.equal(calls.length,0);
  await page.waitForFunction(()=>{const input=document.getElementById("wd-draft");return input.selectionStart===input.value.length;});
  const delayed=block();
  await paper.press("Enter");
  await page.waitForRequest(request=>request.url().endsWith("/api/whyboard"));
  await delayed.entered;
  await paper.press("Enter");
  await paper.pressSequentially("再对时间求导");
  await paper.press("Enter");
  await page.keyboard.insertText(second);
  await paper.press("Enter");
  await page.keyboard.insertText("下面考虑外力矩");
  await page.waitForTimeout(500);
  assert.equal(recognitions().length,1);
  delayed.release();
  await waitForCount(2);
  assert.equal(recognitions().length,2);
  assert.equal(recognitions()[1].text,first+"\n\n再对时间求导\n"+second+"\n");
  assert.ok((await paper.inputValue()).endsWith("下面考虑外力矩"));
  await quotes.first().click();
  await waitForSelection(first);
  await snapshot("proof-two-findings");
  const stale=block();
  await paper.fill(first+"\n"+second+"\n"+final+"\n");
  await page.waitForRequest(request=>request.url().endsWith("/api/whyboard"));
  await stale.entered;
  await paper.fill("改用另一个参考点");
  stale.release();
  await page.waitForTimeout(520);
  assert.equal(await quotes.count(),0);
  assert.equal(await paper.inputValue(),"改用另一个参考点");
  assert.equal(recognitions().length,3);
  await toggle.uncheck();
  await paper.fill(first+"\n"+second);
  await paper.press("Enter");
  await page.waitForTimeout(470);
  assert.equal(recognitions().length,3);
  await paper.press("Control+Enter");
  await page.locator(".wd-review").waitFor();
  assert.equal(recognitions().length,4);
  assert.equal(recognitions().at(-1).review,true);
  await waitForCount(2);
  await paper.fill(first+"\n我想再核对这个条件");
  await waitForCount(1);
  await page.reload();
  await paper.waitFor();
  assert.equal(await toggle.isChecked(),false);
  assert.equal(await paper.inputValue(),first+"\n我想再核对这个条件");
  assert.equal(await quotes.count(),1);
  await toggle.check();
  fail=true;
  await paper.evaluate(el=>{el.focus();el.setSelectionRange(el.value.length,el.value.length);});
  await paper.press("Enter");
  await page.locator(".wd-notice").filter({hasText:"本次识别中断"}).waitFor();
  assert.equal(await quotes.count(),1);
  fail=false;
  await button("重新检查").click();
  await page.locator(".wd-review").waitFor();
  await page.locator(".wd-sheet input[type=file]").setInputFiles({name:"附加推导.txt",mimeType:"text/plain",buffer:Buffer.from(fileQuote)});
  await page.locator(".wb-attachment[data-status=ready]").waitFor();
  await page.locator(".wd-sheet input[type=file]").setInputFiles({name:"手写.png",mimeType:"image/png",
    buffer:Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=","base64")});
  await page.locator(".wb-attachment-preview").waitFor();
  const auto=page.waitForRequest(request=>request.url().endsWith("/api/whyboard"));
  await paper.fill(first+"\n继续推导");
  await paper.evaluate(el=>{el.focus();el.setSelectionRange(el.value.length,el.value.length);});
  await paper.press("Enter");
  assert.deepEqual((await auto).postDataJSON().materials,[{name:"附加推导.txt",text:fileQuote}]);
  await button("检查推导").click();
  await page.locator(".wd-file-quote .katex").first().waitFor();
  await page.locator(".wd-review").waitFor();
  assert.match(recognitions().at(-1).materials[1].image,/^data:image\/png/);
  await button("问 AI").click();
  await page.locator("#cx-question").fill("我可以这样继续吗？");
  await paper.fill(first+"\n"+second+"\n从这里开始对时间求导");
  await page.getByText("从这里开始对时间求导",{exact:true}).waitFor();
  await button("发送追问").click();
  await page.locator('.cx-turn[data-role=assistant]').waitFor();
  const question=calls.findLast(call=>call.action==="ask");
  assert.equal(question.draft,await paper.inputValue());
  assert.equal(question.activity.page,"derivation");
  assert.deepEqual(question.materials,recognitions().at(-1).materials);
  assert.equal(question.materials[1].name,"手写.png");
  assert.equal(await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage]).includes("data:image/")),false);
  await snapshot("proof-ask");
  await snapshot("proof-ask-tablet",820,986);
  await snapshot("proof-ask-mobile",390,844);
  await page.keyboard.press("Escape");
  await button("移除 附加推导.txt").click();
  await button("移除 手写.png").click();
  assert.equal(await page.locator(".wd-file-quote").count(),0);
  await page.setViewportSize({width:1440,height:900});
  const beforePreview=await paper.inputValue();
  await button("查看参考推导").click();
  await page.locator(".wd-answer .katex-display").first().waitFor();
  assert.equal(await page.locator(".wd-findings").count(),0);
  await page.locator(".wd-answer [data-number='1']").click();
  await page.locator(".wi-prompts button").first().click();
  await page.locator(".wi-result").getByText(/从质心的定义/).waitFor();
  const referenceAsk=calls.findLast(call=>call.action==="ask");
  assert.match(referenceAsk.quote,/vec r_c/);
  assert.equal(referenceAsk.draft,undefined);
  await button("在侧栏继续追问").click();
  await button("回到原式追问").click();
  await page.locator(".wi-collapse").click();
  await snapshot("proof-reference");
  await button("回到我的推导").first().click();
  assert.equal(await paper.inputValue(),beforePreview);
  await button("预览").click();
  await page.locator(".wd-preview .katex").first().waitFor();
  await button("继续书写").click();
  await paper.fill(first+"\n"+second+"\n"+final);
  await button("检查推导").click();
  await page.getByText("已推出结论",{exact:true}).waitFor();
  await waitForCount(3);
  await page.evaluate(()=>window.scrollTo(0,0));
  await snapshot("proof-complete");
  for (const width of [1024,768,390,320]) await snapshot("proof-"+width,width,width<400?780:920);
  await button("收起关键结论").click();
  assert.equal(await quotes.first().isVisible(),false);
  await button("展开关键结论").click();
  await quotes.last().click();
  await waitForSelection(final);
  await page.setViewportSize({width:1280,height:850});
  await toggle.uncheck();
  await paper.fill(first+"\n"+"继续展开乘积。\n".repeat(50)+final);
  await button("检查推导").click();
  await waitForCount(2);
  await paper.evaluate(el=>{el.scrollTop=el.scrollHeight;});
  await quotes.first().click();
  await waitForSelection(first);
  assert.ok(await paper.evaluate(el=>el.scrollTop<el.clientHeight),"应定位到第一行");
  await quotes.last().click();
  await waitForSelection(final);
  assert.ok(await paper.evaluate(el=>el.scrollHeight-el.scrollTop<=el.clientHeight+38),"应定位到最后一行");
  const beforeLegacy=calls.length;
  await page.goto("/learn?session=legacy");
  await paper.waitFor();
  assert.equal(await paper.inputValue(),"选择质心作原点\n代回原式");
  assert.doesNotMatch(await page.locator(".wd-board").innerText(),/旧提示|旧步骤|参考答案不能/);
  await button("问 AI").click();
  assert.equal(await page.locator("#cx-question").inputValue(),old.question);
  await page.getByText("从质心的定义开始。",{exact:true}).waitFor();
  await page.reload();
  await button("问 AI").click();
  assert.equal(await page.locator(".cx-turn").count(),1);
  assert.equal(await page.locator(".wb-attachment-name").innerText(),"笔记.txt");
  assert.equal(calls.length,beforeLegacy);
  const previousRecord=await page.evaluate(()=>JSON.parse(localStorage.getItem("whyboard:sessions:v1")).find(row=>row.sessionId==="legacy"));
  assert.deepEqual([previousRecord.completed,previousRecord.total],[3,3]);
  assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem("whyboard:desk:v1:legacy"))),old);
  await page.goto("/learn?session=free&prepare=1");
  await page.locator(".wg-body .katex-display").first().waitFor();
  await button("进入关键问题").waitFor();
  await snapshot("proof-reading",1512,986);
  await snapshot("proof-reading-small",390,844);
  assert.equal(await page.locator(".wg-body").evaluate(element=>getComputedStyle(element).backgroundColor.startsWith("rgb(")),true);
  await button("问 AI").click();
  await page.locator("#cx-question").fill("内力矩为什么抵消？");
  await button("发送追问").click();
  await page.waitForFunction(()=>document.querySelector("#cx-question")?.value==="");
  assert.equal(calls.at(-1).activity.page,"guide");
  assert.equal(calls.at(-1).draft,undefined);
  assert.equal(calls.at(-1).materials,undefined);
  assert.deepEqual(errors,[]);
  console.log("自由演算、并发换行、撤改、重试、附件、追问上下文、旧稿迁移、完整推导及移动端均通过。");
} catch (error) {
  console.error({url:page.url(),calls:calls.map(call=>call.action),errors});
  if (shots) await page.screenshot({path:resolve(shots,"proof-error.png")});
  throw error;
} finally {
  await browser.close();
}
