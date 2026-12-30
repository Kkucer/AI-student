import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { guideFixture } from "./guide-fixture.mjs";
import { branches } from "./flow-fixture.mjs";

const base=new URL(process.env.WHYBOARD_URL || "http://127.0.0.1:3188");
assert.ok(["127.0.0.1","localhost","[::1]"].includes(base.hostname));
const shots=process.env.WHYBOARD_SHOTS;
if (shots) await mkdir(shots,{recursive:true});
const calls=[];
const sections=[{title:"从面积看平方",body:"边长为 $x+3$ 的正方形，可以分成两个正方形和两个长方形。"},
  {title:"从乘法看交叉项",body:"用分配律得到 $(x+3)^2=x^2+6x+9$。"}];
let incomplete=true;
let releaseQuiz;
const quizGate=new Promise(resolve=>{releaseQuiz=resolve;});
const gateway=createServer(async(req,res)=>{
  let raw="";
  for await(const piece of req) raw+=piece;
  const [system,user]=JSON.parse(raw).messages;
  const input=JSON.parse(user.content);
  const instructions=system.content;
  let value;
  if (instructions.includes("关键决策")) value=incomplete?{nodes:[]}:branches;
  else if (instructions.includes("本次讲解设计一次简短")) {
    await quizGate;
    value=guideFixture("read");
  }
  else if (input.current && input.candidates) value=instructions.includes("辅助信息") ?
    {subject:"数学",prerequisites:[],links:["平方公式"],suggestions:["为什么会有两个交叉项？"],connections:[]} : {connections:[]};
  else if (input.submitted && input.lesson) value={summary:"你说清了两个交叉项的来源。",passed:true,annotations:[],missing:[],prerequisiteMistakes:[]};
  else if (input.submitted) value={passed:true,feedback:"一次项确实来自两个长方形。",prerequisiteMistakes:[]};
  else if (input.lesson && input.text) value={conclusions:input.text.trim().split("\n").filter(Boolean),complete:false,feedback:"展开式正确，可以继续。",hasMistake:false,prerequisiteMistakes:[]};
  else if (input.lesson && !input.mode) value={message:"两个长方形的面积合起来是 $6x$。"};
  else {
    const guidedProof=input.question.includes("最速降线");
    const proof=input.mode==="derivation" || guidedProof;
    const mixed=instructions.includes("本次还需要同一问题的概念笔记");
    value={kind:proof?"derivation":"concept",title:"完全平方公式",subject:"数学",message:proof?"":"从面积理解平方。",
      answer:guidedProof?"由机械能守恒，速度为 $v=\\sqrt{2gy}$。因此需要最小化时间泛函。":proof?"先用分配律展开平方，再比较一次项的系数。":"",
      sections:proof && !mixed?[]:sections,prerequisites:[],links:["平方公式"],suggestions:["为什么会有两个交叉项？"]};
    if(instructions.includes("用 pages 返回"))value.pages=guidedProof?["derivation","nodes"]:["recall","concept","quiz"];
  }
  calls.push({input,instructions});
  res.writeHead(200,{"content-type":"application/json"});
  res.end(JSON.stringify({choices:[{message:{content:JSON.stringify(value)},finish_reason:"stop"}]}));
});
await new Promise(resolve=>gateway.listen(0,"127.0.0.1",resolve));
let browser,page;
const errors=[];
try {
  browser=await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.CHROME_PATH ||
    (process.platform==="darwin"?"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome":undefined)});
  page=await browser.newPage({baseURL:base.origin,viewport:{width:1440,height:900},reducedMotion:"reduce"});
  if (process.env.WHYBOARD_THEME==="light") await page.addInitScript(()=>localStorage.setItem("whyboard:theme","light"));
  page.setDefaultTimeout(7500);
  page.on("pageerror",e=>errors.push(e.message));
  page.on("console",m=>{if (m.type()==="error" && !/Failed to load resource/.test(m.text())) errors.push(m.text());});
  await page.route("**/*",route=>new URL(route.request().url()).origin===base.origin?route.continue():route.abort());
  async function connect(model="fixture") {
    const response=await page.request.put("/api/tutor/settings?temporary=1",{headers:{Origin:base.origin},data:{
      provider:"custom",providerName:"本机测试",baseUrl:"http://127.0.0.1:"+gateway.address().port+"/v1",
      protocol:"chat",model,apiKey:"test-only-flow-credential",
    }});
    assert.equal(response.status(),200);
  }
  await connect();
  const resumed=[];
  page.on("request",request=>{
    if (new URL(request.url()).pathname==="/api/whyboard" && request.method()==="POST") {
      const body=request.postDataJSON();
      if (body.action==="resume") resumed.push(body);
    }
  });
  const button=name=>page.getByRole("button",{name,exact:true});
  const mode=name=>page.getByRole("group",{name:"学习模式"}).getByRole("button",{name,exact:true});
  const input=page.getByLabel("学习问题",{exact:true});
  const target=name=>page.getByRole("checkbox",{name,exact:true});
  const adjust=()=>button("调整本次流程").click();
  const apply=()=>button("应用调整").click();
  const labelFor=name=>page.getByLabel("前往"+name+"的按钮文字",{exact:true});
  const templates=()=>page.evaluate(()=>localStorage.getItem("whyboard:learning-modes:v1"));
  const nav=page.getByRole("navigation",{name:"本页导航"});
  const hop=name=>nav.getByRole("button",{name,exact:true}).click();
  const active=kind=>page.locator('.wf-session[data-page="'+kind+'"]').waitFor();
  const exit=async()=>{
    await page.getByRole("link",{name:"返回学习",exact:true}).click();
    await input.waitFor();
  };
  async function capture(name,width=1366,height=870) {
    if(process.env.WHYBOARD_DESKTOP_ONLY==="1" && width<960)return;
    await page.setViewportSize({width,height});
    await page.evaluate(async()=>{await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));});
    const overflow=await page.evaluate(()=>{
      const problems=[];
      if (document.documentElement.scrollWidth>innerWidth+1) problems.push("document");
      for (const el of document.querySelectorAll(".wf-editor,.wf-editor-body,.wf-modes,.wf-modes button,.wf-nav,.wf-session button,.wf-current,.wf-branch,.wf-nodes,.wf-why,.wf-name,.wf-saved,.wf-builder,.wf-labels,.wf-link-label,.wf-link-preview,.wb-study-sheet,.wb-study-heading,.wb-study-content,.wb-study-feedback")) {
        if (!el.getClientRects().length) continue;
        const rect=el.getBoundingClientRect();
        if (rect.right>innerWidth+1 || rect.left< -1 || el.scrollWidth>el.clientWidth+2) problems.push(el.className+":"+el.innerText.slice(0,25));
      }
      return problems;
    });
    if (shots) await page.screenshot({path:resolve(shots,name+".png"),animations:"disabled"});
    assert.deepEqual(overflow,[],name);
  }
  async function taskLayout() {
    return page.locator(".wb-study-heading").evaluate(header=>{
      const title=header.querySelector("h1");
      const ask=header.querySelector(".cx-launch");
      const bounds=header.getBoundingClientRect();
      return {top:Math.round(bounds.top+scrollY),titleSize:getComputedStyle(title).fontSize,
        askHeight:ask.offsetHeight,askInset:Math.round(bounds.right-ask.getBoundingClientRect().right)};
    });
  }
  async function start(question) {
    await input.fill(question);
    await button("开始学习").click();
    await page.locator(".wf-session").waitFor();
  }
  async function discuss(kind,field,draft) {
    const question="能根据我正在写的内容给一点提示吗？";
    const before=calls.filter(({input})=>input.question===question).length;
    await button("问 AI").click();
    const composer=page.locator("#cx-question");
    await composer.fill(question);
    if(field) {
      await field.fill(draft);
      await page.locator(".cx-context").getByText(draft,{exact:true}).waitFor();
    }
    assert.equal(calls.filter(({input})=>input.question===question).length,before);
    await button("发送追问").click();
    await page.waitForFunction(()=>document.querySelector("#cx-question")?.value==="");
    const matches=calls.filter(({input})=>input.question===question);
    assert.equal(matches.length,before+1);
    const {input}=matches.at(-1);
    assert.equal(input.activity.page,kind);
    assert.equal(input.draft,draft);
    if (field) assert.equal(await field.inputValue(),draft);
    await capture("flow-ask-"+kind,kind==="nodes"?900:1280,840);
    assert.ok(await page.locator(".cx-chat-compose").evaluate(form=>{
      const field=form.querySelector(".cx-chat-field").getBoundingClientRect();
      return field.bottom<=Math.min(innerHeight,form.getBoundingClientRect().bottom)+1;
    }),"追问记录较长时，发送框应保持完整可见");
    await page.waitForFunction(()=>{
      const viewport=document.querySelector(".cx-chat-scroll");
      return viewport.scrollHeight-viewport.scrollTop-viewport.clientHeight<8;
    });
    await page.keyboard.press("Escape");
    return input.activity.focus;
  }
  await page.goto("/learn");
  await page.getByRole("link",{name:"本机测试"}).waitFor();
  await capture("modes-home");
  await capture("modes-small",320,680);
  await input.fill("用面积解释完全平方公式");
  await page.locator(".wf-more").click();
  await mode("自定义").click();
  await button("保存并使用").click();
  await page.getByRole("alert").getByText("请至少添加一个学习页面。").waitFor();
  await page.getByLabel("流程名称").fill("我的配方课");
  await button("添加公式推导").click();
  assert.equal(await page.getByRole("checkbox").count(),0);
  await button("添加概念理解").click();
  await button("上移概念理解").click();
  assert.equal(await target("公式推导").isChecked(),true);
  assert.equal(await target("小题练习").count(),0);
  await target("公式推导").uncheck();
  assert.equal(await button("保存并使用").isEnabled(),false);
  await button("恢复按顺序").click();
  for (const kind of ["自己复述","小题练习","关键节点"]) await button("添加"+kind).click();
  await button("设置概念理解的导航").click();
  await target("自己复述").check();
  await target("关键节点").check();
  await page.getByText("自定义按钮文字",{exact:true}).click();
  await labelFor("关键节点").fill("换条路看看");
  await button("移除关键节点").click();
  assert.equal(await target("关键节点").count(),0);
  assert.equal(await labelFor("关键节点").count(),0);
  await button("添加关键节点").click();
  await target("概念理解").check();
  await button("设置自己复述的导航").click();
  await target("概念理解").check();
  await button("设置小题练习的导航").click();
  await target("自己复述").check();
  await button("设置概念理解的导航").click();
  assert.equal(await target("关键节点").isChecked(),false);
  await capture("flow-editor");
  await capture("flow-editor-phone",390,844);
  await capture("flow-editor-small",320,680);
  await button("预览流程").click();
  const preview=page.getByRole("navigation",{name:"预览本页导航"});
  assert.deepEqual(await preview.getByRole("button").allTextContents(),["公式推导","自己复述"]);
  await preview.getByRole("button",{name:"自己复述"}).click();
  await preview.getByRole("button",{name:"概念理解"}).click();
  await capture("flow-preview-phone",390,780);
  await preview.getByRole("button",{name:"公式推导"}).click();
  assert.deepEqual(await preview.getByRole("button").allTextContents(),["自己复述"]);
  assert.equal(calls.length,0);
  await page.keyboard.press("Escape");
  await button("保存并使用").click();
  assert.ok(await page.locator('.wf-more').evaluate(el=>el===document.activeElement && getComputedStyle(el).outlineStyle==="none"));
  assert.equal(await input.inputValue(),"用面积解释完全平方公式");
  await capture("flow-saved-small",320,680);
  await page.reload();
  await button("编辑流程").waitFor();
  await capture("flow-saved");
  await start("如何用面积理解完全平方公式？");
  await active("concept");
  const historyUrl=page.url();
  await page.getByRole("article",{name:"概念介绍"}).waitFor();
  await page.locator(".wg-atlas-status").waitFor({state:"hidden"});
  assert.deepEqual(await nav.getByRole("button").allTextContents(),["公式推导","自己复述"]);
  assert.equal(await button("阅读介绍").count(),0);
  assert.equal(calls[0].input.mode,"derivation");
  await capture("flow-concept");
  await button("引用本段：从面积看平方").click();
  await page.getByLabel("关于这段文字的追问",{exact:true}).fill("长方形的面积呢？");
  await button("发送选段追问").click();
  await page.locator('.wi-result .markdown-view:not(.wi-question)').waitFor();
  assert.equal(calls.find(({input})=>input.question==="长方形的面积呢？").input.activity.page,"concept");
  await button("收起选段追问").click();
  await hop("公式推导");
  await active("derivation");
  await page.locator("textarea#wd-draft").fill("展开得到 x²+2ax+a²");
  await button("检查推导").click();
  await page.locator(".wd-quote").first().waitFor();
  await capture("flow-derivation");
  const layout=await taskLayout();
  assert.deepEqual(await nav.getByRole("button").allTextContents(),["自己复述"]);
  await hop("自己复述");
  await active("recall");
  await capture("flow-recall-phone",390,844);
  await capture("flow-recall");
  assert.deepEqual(await taskLayout(),layout);
  await button("源码模式").click();
  await discuss("recall",page.locator("#cx-recall-input"),"两个长方形各贡献一个交叉项。");
  const beforeExpiry=calls.length;
  await page.context().clearCookies();
  await hop("小题练习");
  await active("quiz");
  await page.getByRole("alert").filter({hasText:"请先在设置中连接模型"}).waitFor();
  assert.equal(await page.getByRole("dialog").count(),0);
  await button("重试").click();
  await page.getByRole("link",{name:"打开模型设置"}).waitFor();
  await connect("new-fixture");
  await button("重新检查").click();
  await button("恢复并继续").waitFor();
  await capture("flow-resume-phone",320,680);
  await button("暂不恢复").click();
  await page.getByRole("alert").filter({hasText:"已保留本地进度"}).waitFor();
  assert.equal(resumed.length,0);
  assert.equal(calls.length,beforeExpiry);
  await button("重试").click();
  await page.getByRole("dialog").getByText(/在线教案已过期/).waitFor();
  await button("恢复并继续").click();
  await page.getByText("正在准备小题…").waitFor();
  await page.waitForFunction(()=>Object.keys(sessionStorage).some(key=>key.startsWith("whyboard:live-lesson:")));
  assert.equal(resumed.length,1);
  assert.equal(resumed[0].model,"new-fixture");
  assert.equal(resumed[0].lesson.sections.length,2);
  assert.equal(resumed[0].lesson.steps.length,0);
  assert.doesNotMatch(JSON.stringify(resumed),/两个长方形各贡献|长方形的面积呢|展开得到 x²|test-only-flow|sessionId/);
  await hop("自己复述");
  await active("recall");
  releaseQuiz();
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem("whyboard:sessions:v1"))[0].plan.guide);
  await active("recall");
  await hop("小题练习");
  await page.locator(".wg-choices button").first().waitFor();
  assert.equal(calls.filter(call=>call.instructions.includes("本次讲解设计一次简短")).length,1);
  assert.equal(await page.locator(".cx-reading,.wd-sheet").count(),0);
  assert.equal(await button("回看讲解").count(),0);
  await capture("flow-quiz-phone",320,680);
  await capture("flow-quiz");
  assert.deepEqual(await taskLayout(),layout);
  await page.locator(".wg-choices button").nth(1).click();
  await page.locator(".wg-previous").waitFor();
  await hop("自己复述");
  assert.equal(await page.locator("#cx-recall-input").inputValue(),"两个长方形各贡献一个交叉项。");
  await page.reload();
  await button("完成").click();
  await page.getByText("复述通过",{exact:true}).waitFor();
  assert.equal(resumed.length,1);
  await capture("flow-feedback",390,844);
  await hop("小题练习");
  await page.locator(".wg-previous").waitFor();
  await button("用自己的话回答").click();
  assert.match(await discuss("quiz",page.getByLabel("你的回答",{exact:true}),"16"),/8x/);
  await page.context().clearCookies();
  await connect("third-fixture");
  await button("核对回答").click();
  await page.getByRole("dialog").getByText(/third-fixture/).waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await page.getByLabel("你的回答",{exact:true}).inputValue(),"16");
  assert.equal(resumed.length,1);
  await button("核对回答").click();
  await button("恢复并继续").click();
  await page.locator(".wg-skills").waitFor();
  assert.equal(resumed.length,2);
  assert.ok(resumed[1].lesson.guide);
  assert.equal(calls.filter(call=>call.instructions.includes("本次讲解设计一次简短")).length,1);
  await hop("关键节点");
  await page.getByRole("alert").filter({hasText:"关键节点"}).waitFor();
  incomplete=false;
  await button("重试").click();
  await page.locator(".wf-branch").waitFor();
  await capture("flow-nodes");
  const nodeArticle=page.getByRole("article",{name:"关键节点讲解"});
  assert.equal(await page.locator(".wf-outline").count(),0);
  assert.equal(await nodeArticle.locator(".cx-passage").count(),1);
  assert.equal(await page.getByText("补出完整的平方",{exact:true}).count(),0);
  const positions=await nodeArticle.locator(".wg-choices button").evaluateAll(els=>els.map(el=>el.getBoundingClientRect().top));
  assert.equal(positions.length,3);
  assert.equal(new Set(positions).size,1);
  await nodeArticle.locator("[data-equation-start]").first().click();
  await page.locator(".wi-prompts button").first().click();
  await page.locator(".wi-result").getByText(/两个长方形的面积/).waitFor();
  const nodeAsk=calls.findLast(({input})=>input.activity?.page==="nodes").input;
  assert.match(nodeAsk.activity.focus,/x\+3/);
  assert.equal(nodeAsk.quote,undefined);
  assert.equal(nodeAsk.selectedSectionId,undefined);
  await page.locator(".wi-collapse").click();
  await page.locator(".wg-choices button").first().click();
  await page.getByText(/这一项只算了/).waitFor();
  assert.match(await discuss("nodes"),/我选了 A.*这一项只算了/);
  await capture("flow-node-wrong",390,844);
  await page.reload();
  await page.getByText(/这一项只算了/).waitFor();
  await page.locator(".wg-choices button").nth(1).click();
  await nodeArticle.getByRole("heading",{name:"补出完整的平方"}).waitFor();
  assert.equal(await nodeArticle.locator(".cx-passage").count(),2);
  assert.match(await nodeArticle.locator(".cx-passage").first().innerText(),/两个长方形的面积分别是/);
  assert.equal(await button("下一节点").count(),0);
  await capture("flow-nodes-expanded");
  await page.reload();
  await nodeArticle.getByRole("heading",{name:"补出完整的平方"}).waitFor();
  await page.locator(".wg-choices button").nth(2).click();
  await page.locator(".wf-node-done").waitFor();
  assert.equal(await nodeArticle.locator(".wg-choices").count(),0);
  assert.equal(await nodeArticle.locator(".cx-passage").count(),2);
  await nodeArticle.locator("[data-equation-start]").last().click();
  await button("收起公式追问").click();
  await capture("flow-node-done",320,680);
  await hop("概念理解");
  await hop("公式推导");
  await page.locator(".wd-quote").first().waitFor();
  const priorTemplates=await templates();
  const beforeEdit=calls.length;
  await adjust();
  await target("关键节点").check();
  await page.getByText("自定义按钮文字",{exact:true}).click();
  const customLabel="换条思路，看看每一步为什么成立";
  await labelFor("关键节点").fill(customLabel);
  await capture("flow-edit-in-session");
  await button("预览流程").click();
  await preview.getByRole("button",{name:"公式推导"}).click();
  await preview.getByRole("button",{name:customLabel+"，前往关键节点"}).waitFor();
  await capture("flow-preview-label-small",320,680);
  await button("返回编辑").click();
  await apply();
  await nav.getByRole("button",{name:customLabel+"，前往关键节点"}).waitFor();
  await page.reload();
  await page.locator(".wd-quote").first().waitFor();
  await capture("flow-route-small",320,700);
  await capture("flow-route-wide",1280,800);
  await hop(customLabel+"，前往关键节点");
  await page.locator(".wf-node-done").waitFor();
  assert.equal(await templates(),priorTemplates);
  assert.equal(calls.length,beforeEdit);
  await hop("概念理解");
  await hop("公式推导");
  await exit();
  await button("新建").click();
  await page.getByLabel("流程名称").fill("只做题");
  await button("添加小题练习").click();
  await button("保存并使用").click();
  await start("先给我讲，再做题");
  await page.locator(".wg-choices button").first().waitFor();
  assert.equal(await nav.getByRole("button").count(),0);
  assert.equal(await page.getByText("看完整讲解",{exact:true}).count(),0);
  await exit();
  await button("编辑流程").click();
  await button("删除流程").click();
  await button("确认删除").click();
  await button("编辑流程").click();
  await button("移除公式推导").click();
  await button("保存并使用").click();
  await button("学习记录").click();
  await page.locator('.wb-learning-history a[href="'+new URL(historyUrl).pathname+new URL(historyUrl).search+'"]').click();
  await active("derivation");
  await page.locator(".wd-quote").first().waitFor();
  await exit();
  await page.context().clearCookies();
  await connect("presets");
  for (const [label,kind,selector] of [
    ["公式推导","derivation","#wd-draft"],["概念理解","concept",".cx-reading"],
    ["自己复述","recall","#cx-recall-input"],["小题练习","quiz",".wg-quiz"],["关键节点","nodes",".wf-branch"],
  ]) {
    await page.locator(".wf-more").click();
    await mode(label).click();
    const longFormula="$"+Array.from({length:16},(_,i)=>`(x+${i+1})^2`).join("+")+"$";
    await start(kind==="recall" ? `怎样展开 ${longFormula}？` : "完全平方公式"+label);
    await active(kind);
    await page.locator(selector).waitFor();
    assert.equal(await button("问 AI").count(),1);
    if(kind==="recall") {
      assert.equal(await page.locator(".cx-reading").count(),0);
      await page.locator(".wb-study-problem .katex").first().waitFor();
      await capture("flow-recall-math",320,680);
      assert.ok(await page.locator(".wb-study-problem .katex").first().evaluate(el=>el.scrollWidth>el.clientWidth));
      await capture("flow-recall-tablet",768,920);
    }
    if(kind==="derivation") {
      const added=()=>calls.filter(call=>call.input.lesson && call.input.mode==="concept");
      await page.locator("#wd-draft").fill("这是保留在推导页的草稿");
      await adjust();
      await button("添加自己复述").click();
      await target("公式推导").check();
      await apply();
      assert.equal(added().length,0);
      await hop("自己复述");
      await page.locator("#cx-recall-input").waitFor();
      assert.equal(added().length,1);
      assert.equal(added()[0].input.lesson.question,"完全平方公式公式推导");
      await button("源码模式").click();
      await page.locator("#cx-recall-input").fill("新增页面的复述草稿");
      await adjust();
      await button("移除自己复述").click();
      await page.getByText(/已移除当前页/).waitFor();
      await apply();
      await active("derivation");
      assert.equal(await page.locator("#wd-draft").inputValue(),"这是保留在推导页的草稿");
      await adjust();
      await button("添加自己复述").click();
      await target("公式推导").check();
      await apply();
      await hop("自己复述");
      await page.reload();
      assert.equal(await page.locator("#cx-recall-input").inputValue(),"新增页面的复述草稿");
      assert.equal(added().length,1);
      await button("完成").click();
      await page.getByText("复述通过",{exact:true}).waitFor();
      await hop("公式推导");
      await page.locator(".cx-launch").click();
      await page.locator("#cx-question").fill("为什么有交叉项？");
      await connect("another-proof-model");
      await button("发送追问").click();
      const resume=page.getByRole("dialog",{name:"继续这份学习"});
      await resume.getByText(/模型设置已切换/).waitFor();
      await page.keyboard.press("Escape");
      await resume.waitFor({state:"hidden"});
      assert.equal(await page.locator("#cx-question").inputValue(),"为什么有交叉项？");
      assert.equal(await page.locator(".cx-conversation").isVisible(),true);
      await button("发送追问").click();
      await button("恢复并继续").click();
      await page.locator('.cx-turn[data-role="assistant"]').waitFor();
      await button("收起追问").click();
    }
    if(kind==="concept") {
      await button("引用本段：从面积看平方").click();
      await button("在侧栏继续追问").click();
      await adjust();
      await page.keyboard.press("Escape");
      await page.locator(".wf-editor").waitFor({state:"hidden"});
      assert.equal(await page.locator(".cx-conversation").isVisible(),true);
      await button("回到原文下方").click();
      await button("收起选段追问").click();
      await adjust();
      await button("添加公式推导").click();
      assert.equal(await button("应用调整").isEnabled(),false);
      await target("概念理解").check();
      await button("设置概念理解的导航").click();
      await target("公式推导").check();
      await target("另存为新模板，下次使用").check();
      await page.getByLabel("流程名称").fill("我的配方课");
      assert.equal(await button("应用调整").isEnabled(),false);
      await page.getByLabel("流程名称").fill("学完就推");
      await capture("flow-copy-template",390,800);
      await apply();
      const saved=JSON.parse(await templates());
      assert.ok(saved.templates.some(item=>item.name==="我的配方课"));
      const copy=saved.templates.find(item=>item.id===saved.selected);
      assert.equal(copy.name,"学完就推");
      assert.deepEqual(Object.keys(copy).sort(),["id","name","pages"]);
      assert.deepEqual(copy.pages.map(item=>item.kind),["concept","recall","derivation"]);
      assert.doesNotMatch(JSON.stringify(copy),/完全平方|草稿|guide|progress|sessionId|supplement/);
      await hop("公式推导");
      await page.locator("#wd-draft").fill("新的演算步骤");
      await button("检查推导").click();
      await page.locator(".wd-quote").first().waitFor();
      await adjust();
      await button("应用并回起点").click();
      await active("concept");
      await hop("公式推导");
      await page.locator(".wd-quote").first().waitFor();
      assert.equal(calls.filter(call=>call.input.lesson && call.input.mode==="derivation").length,1);
    }
    await exit();
    if (kind==="concept") assert.equal(await page.getByLabel("我的学习流程").locator("option:checked").textContent(),"学完就推");
  }
  await page.locator(".wf-more").click();
  await mode("智能引导").click();
  await start("教我用变分法推导最速降线");
  await active("derivation");
  await page.getByRole("article",{name:"参考推导"}).waitFor();
  await page.getByText("生成用时",{exact:true}).click();
  assert.match(await page.locator(".wg-generation-time").innerText(),/模型服务一次返回了完整内容/);
  await page.getByText("生成用时",{exact:true}).click();
  assert.equal(await page.locator(".wd-findings,#wd-draft").count(),0);
  await page.locator(".wd-answer [data-equation-start]").first().click();
  await button("收起公式追问").click();
  await button("自主推导").click();
  await page.locator("#wd-draft").fill("设竖直向下为正方向");
  await button("查看参考推导").click();
  await button("回到我的推导").first().click();
  assert.equal(await page.locator("#wd-draft").inputValue(),"设竖直向下为正方向");
  await exit();
  await start("让我先回忆完全平方公式，再看概念并自测");
  await active("recall");
  assert.equal(await button("调整本次流程").count(),0);
  await hop("概念理解");
  await page.reload();
  await active("concept");
  await page.locator(".wl-lecture .wl-toolbar").waitFor();
  await capture("guided-mobile",360,780);
  await button("上一步").click();
  await active("recall");
  await hop("概念理解");
  await hop("小题练习");
  await page.locator(".wg-quiz").waitFor();
  await nav.getByRole("link",{name:"结束学习"}).waitFor();
  assert.deepEqual(errors,[]);
  console.log("五种模式、混合教案、导航命名、课中调整、补充讲解、教案恢复、草稿与答题进度、模板快照、节点选择及窄屏布局均通过。");
} catch(error) {
  if (page && !page.isClosed()) {
    console.error({errors,calls:calls.length,url:page.url(),text:(await page.locator("main").innerText()).slice(-600)});
    if (shots) await page.screenshot({path:resolve(shots,"flow-error.png")});
  }
  throw error;
} finally {
  releaseQuiz();
  await browser?.close();
  gateway.close();
}
