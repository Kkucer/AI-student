import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { createRequire } from "node:module";
import ts from "typescript";
import { chromium } from "playwright-core";
import { guideFixture } from "./guide-fixture.mjs";

const require=createRequire(import.meta.url);
require.extensions[".ts"]=(module,filename)=>{
  module._compile(ts.transpileModule(readFileSync(filename,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,filename);
};
const { EXAMPLES }=require("../lib/whyboard/examples.ts");
const { startLocal, checkLocal, askLocal }=require("../lib/whyboard/local.ts");
const { askLocalConcept, gradeLocal:gradeConcept }=require("../lib/whyboard/concepts.ts");
const { chooseDrill, gradeLocal:gradeReview }=require("../lib/learning-agent/drills.ts");
const { crossProductOrder }=require("../lib/whyboard/prerequisite-mistakes.ts");
const { topics }=require("../lib/knowledge-atlas/topics.ts");

// All sessions in this regression belong to an isolated browser context.
const base = new URL(process.env.WHYBOARD_URL || "http://127.0.0.1:3188");
if (!["127.0.0.1", "localhost", "[::1]"].includes(base.hostname)) throw new Error("请指定本机 Whyboard 地址。");
const saveTo = process.env.WHYBOARD_SHOTS;
if (saveTo) await mkdir(saveTo,{recursive:true});
const browser = await chromium.launch({
  executablePath:process.env.CHROME_PATH || (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : undefined),
  chromiumSandbox:true, headless:true, timeout:12_000,
});

try {
  const context = await browser.newContext({baseURL:base.origin,viewport:{width:1440,height:900},reducedMotion:"reduce"});
  const page = await context.newPage();
  let firstStart=true;
  const recognition=[];
  const questions=[];
  await page.route("**/api/tutor/settings",route=>route.fulfill({json:{scope:"local",configured:true,provider:"deepseek",model:"mock-study"}}));
  await page.route("**/api/whyboard",async route=>{
    const request=route.request().postDataJSON();
    assert.equal(request.source,"model");
    let output;
    if (request.action==="start") {
      assert.equal(request.mode,"auto");
      assert.equal(request.guided,undefined);
      assert.equal(request.atlasTopics,undefined);
      if (firstStart) firstStart=false;
      output=startLocal(request.question,request.mode,request.memory);
    } else if (request.action==="prepare") {
      output=request.stage==="atlas" ? {kind:"prepared",planId:request.planId,stage:"atlas",subject:"物理",
        atlas:{topicId:"angular-momentum",title:"角动量定理",parentIds:["momentum"],relatedIds:["cross-product"],dependentIds:[],mergedIds:[]}}
        : {kind:"prepared",planId:request.planId,stage:"guide",guide:guideFixture()};
    } else if (request.action==="recognize") {
      recognition.push(request);
      const wrong=request.text.includes("p\\times r");
      const verdict=wrong && checkLocal({...request,action:"check",stepId:startLocal(EXAMPLES[0].question).plan.steps[0].id});
      output={kind:"findings",conclusions:wrong?[]:request.text.split("\n").filter(Boolean),
        complete:request.text.includes("∫"),...(request.review && {hasMistake:wrong,
        feedback:wrong?verdict.message:"这个方向是对的。",prerequisiteMistakes:verdict.prerequisiteMistakes||[]})};
    } else if (request.action==="ask") {
      questions.push(request);
      output=askLocal(request);
    }
    else if (request.action==="grade") output=gradeConcept(request);
    else if (request.action==="conceptAsk") output=askLocalConcept(request);
    else output=askLocal(request);
    if (output.plan) {
      output={...output,plan:{...output.plan,source:"model"}};
    }
    await route.fulfill({json:output});
  });
  await page.route("**/api/learning-review",async route=>{
    const request=route.request().postDataJSON();
    assert.equal(request.source,"model");
    if(request.action==="question" && request.transfer){
      assert.ok(request.previous && request.reference);
      return route.fulfill({json:{key:"transfer-mock",focus:"叉积顺序",prompt:"交换两个力臂与力的叉积顺序，力矩方向是否改变？"}});
    }
    const output=request.action==="question"
      ? chooseDrill(request.topicId,{detail:request.focus,evidence:request.context,
        reviewPrompt:request.topicId==="cross-product" ? crossProductOrder.prompt : undefined})
      : gradeReview(request.topicId,request.key,request.answer);
    await route.fulfill({json:output});
  });
  const errors=[];
  page.on("console", message => {
    if (message.type()==="error" && /same key|hydration failed/i.test(message.text())) errors.push(message.text());
  });
  page.on("pageerror",error=>errors.push(error.message));
  const button = (name) => page.getByRole("button",{name,exact:true});
  async function checkWidth() {
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1), `${page.url()} 横向溢出`);
  }
  async function capture(name) {
    if (saveTo) {
      await page.evaluate(async()=>{ await document.fonts.ready; await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))); });
      await page.screenshot({path:resolve(saveTo,`${name}.png`),animations:"disabled"});
    }
  }
  async function viaMenu(name) {
    await page.getByRole("navigation",{name:"主导航"}).getByRole("link",{name,exact:true}).click();
  }

  await page.goto("/");
  assert.ok(await page.locator(".formula-glyph").count()>=8);
  assert.equal(await page.locator("canvas").count(),0);
  await page.getByRole("heading",{level:1}).waitFor();
  await page.getByRole("region",{name:"学习过程"}).waitFor();
  assert.equal(await page.locator('.wb-header-back').isVisible(),false);
  await page.emulateMedia({reducedMotion:"no-preference"});
  await page.waitForFunction(()=>document.querySelector('.formula-glyph')?.style.transform);
  await page.emulateMedia({reducedMotion:"reduce"});
  for(const [width,height] of [[1440,900],[1024,768],[820,1180],[768,1024],[390,844],[320,680]]) {
    await page.setViewportSize({width,height});
    await checkWidth();
    assert.ok(await page.locator('.wb-nav-row').evaluate(row=>{
      const rects=[...row.querySelectorAll('.wb-brand, .wb-header-back, nav a')].map(el=>el.getBoundingClientRect());
      return rects.every((r,i)=>r.left>=0 && r.right<=innerWidth && rects.slice(i+1).every(other=>
        r.right<=other.left || r.left>=other.right || r.bottom<=other.top || r.top>=other.bottom));
    }),`导航点击区域重叠：${width}px`);
    if(width===1440) await capture("desktop");
    if(width===390) await capture("mobile");
  }
  await page.setViewportSize({width:1440,height:900});
  await viaMenu("笔记");
  await page.getByLabel("搜索笔记").waitFor();
  const activeNav=page.locator('.wb-section-nav a[aria-current=page]');
  assert.equal(await activeNav.innerText(),"笔记");
  assert.equal(await activeNav.evaluate(el=>getComputedStyle(el).outlineStyle),"none");
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(()=>document.activeElement.getAttribute('href')),"/map");
  assert.notEqual(await page.evaluate(()=>getComputedStyle(document.activeElement).outlineStyle),"none");
  const noteSearch=page.getByLabel("搜索笔记");
  const searchOutline=()=>noteSearch.evaluate(el=>getComputedStyle(el).outlineStyle);
  await noteSearch.click();
  assert.equal(await searchOutline(),"none");
  await page.keyboard.type("xhy");
  assert.equal(await searchOutline(),"none");
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  assert.ok(await noteSearch.evaluate(el=>el===document.activeElement));
  assert.notEqual(await searchOutline(),"none");
  await page.getByRole("link",{name:"AI 整理笔记",exact:true}).click();
  await button("生成笔记").waitFor();
  assert.equal(await page.locator('.bk-heading [aria-current=page]').evaluate(el=>getComputedStyle(el).outlineStyle),"none");
  await viaMenu("学习");
  await page.getByRole("heading",{name:"今天想学什么？"}).waitFor();
  assert.equal(await button("选择例题").count(),0);
  assert.equal((await context.request.get(base.origin+"/learn/demo/angular-momentum")).status(),404);
  await page.goto("/map");
  await page.getByRole("heading",{name:"还没有知识点"}).waitFor();
  assert.equal(await page.locator(".ka-node").count(),0);
  await page.goto("/exam");
  await page.getByRole("heading",{name:"还没有可选的考试范围"}).waitFor();
  await page.goto("/learn");
  await button("更多方式").click();
  await button("智能引导").click();
  await page.getByLabel("学习问题",{exact:true}).fill(EXAMPLES[0].question);
  await button("开始学习").click();
  await button("进入关键问题").waitFor();
  await button("进入关键问题").click();
  await page.getByRole("link",{name:"打开演算纸",exact:true}).click();
  await page.locator(".wb-desk").waitFor();
  await page.locator("textarea#wd-draft").waitFor();
  await page.evaluate(()=>{
    const event={id:"fixture:torque",topicId:"torque",title:"力矩",subject:"物理",source:"model",kind:"opened",at:Date.now(),parentIds:["cross-product"]};
    localStorage.setItem("whyboard:memory:v1:event:"+JSON.stringify([event.topicId,event.id]),JSON.stringify(event));
    dispatchEvent(new Event("whyboard-learning-changed"));
  });
  assert.equal(await button("展开全图").count(),0);
  assert.equal(await page.getByText("消去速度与动量的叉积",{exact:true}).count(),0);
  await button("源码模式").click();
  const paper=page.locator("textarea#wd-draft");
  assert.equal(await page.locator(".wd-board textarea").count(),1);
  assert.equal(await page.locator(".wd-quote").count(),0);
  await paper.fill("$L_O=p\\times r$");
  await button("预览").click();
  await page.locator(".wd-preview .katex").first().waitFor();
  await button("继续书写").click();
  await button("检查推导").click();
  await page.locator(".wd-review").waitFor();
  assert.equal(await page.locator(".wd-quote").count(),0);
  assert.equal(recognition.length,1);
  const prerequisiteErrors = await page.evaluate(()=>Object.keys(localStorage)
    .filter(key=>key.startsWith("whyboard:memory:v1:event:"))
    .map(key=>JSON.parse(localStorage.getItem(key)))
    .filter(event=>event.id.startsWith("prerequisite:")));
  assert.deepEqual(prerequisiteErrors.map(event=>event.topicId),["cross-product"]);
  assert.match(prerequisiteErrors[0].detail,/角动量定理/);
  assert.match(prerequisiteErrors[0].evidence,/p.*times.*r/);
  assert.equal(prerequisiteErrors[0].stepNumber,undefined);
  await button("问 AI").click();
  await paper.fill("$L_z=xp_y-yp_x$");
  await page.locator("#cx-question").fill("我上次错在哪里？");
  await button("发送追问").click();
  await page.locator('.cx-turn[data-role="assistant"]').waitFor();
  assert.equal(questions.at(-1).draft,"$L_z=xp_y-yp_x$");
  assert.equal(questions.at(-1).activity.page,"derivation");
  assert.equal(recognition.length,1);
  const recalled = await page.locator('.cx-turn[data-role="assistant"]').innerText();
  assert.match(recalled, /叉积|叉乘/);
  assert.ok(!recalled.includes("没有这道题的具体错因"));
  await capture("angular-question");
  await page.keyboard.press("Escape");
  await paper.press("End");
  await paper.press("Enter");
  await page.locator(".wd-quote").first().waitFor();
  assert.equal(recognition.at(-1).review,false);
  await page.reload();
  await page.locator(".wd-quote").first().waitFor();
  for(const [i,text] of ["dL_z/dt=xF_y-yF_x","dL_O/dt=τ_O","ΔL_O=∫τ_Odt"].entries()) {
    await paper.fill(await paper.inputValue()+text);
    await paper.press("Enter");
    await page.waitForFunction(count=>document.querySelectorAll(".wd-quote").length===count,i+2);
  }
  assert.equal(recognition.length,5);
  await capture("angular-free");
  await button("查看参考推导").click();
  await page.locator(".wd-answer .katex").first().waitFor();
  await capture("angular-workspace");

  await viaMenu("学习");
  await page.getByLabel("学习问题",{exact:true}).fill("什么是角动量？");
  await button("开始学习").click();
  await button("进入关键问题").waitFor();
  await button("进入关键问题").click();
  await page.getByRole("link",{name:"打开复述笔记",exact:true}).click();
  await page.getByRole("article",{name:"完整讲解"}).waitFor();
  await capture("concept-reading");
  const passage=page.locator("[data-concept-body]").first();
  await passage.evaluate(el=>{
    const firstText=document.createTreeWalker(el,NodeFilter.SHOW_TEXT).nextNode();
    const range=document.createRange();range.selectNodeContents(firstText);
    const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);
  });
  await button("引用选中内容问 AI").click();
  await button("在侧栏继续追问").click();
  await page.getByRole("button",{name:"收起追问",exact:true}).waitFor();
  assert.ok((await page.locator(".cx-attachment .cx-quote-preview").textContent()).trim());
  await page.getByLabel("追问内容",{exact:true}).fill("举个具体的例子。");
  await button("发送追问").click();
  await page.locator('.cx-turn[data-role="assistant"]').waitFor();
  await page.keyboard.press("Escape");
  await button("自己复述").first().click();
  assert.equal(await page.getByRole("article",{name:"完整讲解"}).count(),0);
  await button("实时阅览").click();
  await page.locator("textarea#cx-recall-input").fill("角动量是标量。\n\n$p=mv$");
  await page.locator(".wb-md-compiled .katex").first().waitFor();
  await button("完成").click();
  await page.locator(".cx-marked-text mark").first().waitFor();
  await page.locator(".cx-marked-text .katex").waitFor();
  assert.ok((await page.locator(".cx-marked-text mark").first().textContent()).includes("角动量是标量"));
  await page.locator(".cx-marked-text mark").first().click();
  await page.locator(".cx-note:focus").first().waitFor();
  await capture("concept-feedback");
  await page.reload();
  await page.locator(".cx-marked-text mark").first().waitFor();

  // History opens the lesson; work=1 is the separate recall notebook.
  const notebookUrl=page.url();
  const lessonUrl=new URL(notebookUrl);
  lessonUrl.searchParams.delete("work");
  await page.getByRole("link",{name:"Whyboard 首页"}).click();
  const recent=page.getByRole("region",{name:"最近学习"});
  await recent.waitFor();
  assert.ok(await page.locator('.wb-header-back').isVisible());
  assert.ok(await recent.locator('a[href*="?session="]').count());
  const latest=recent.getByRole("link").first();
  assert.equal(await latest.evaluate(a=>a.href),lessonUrl.href);
  for(const [width,height] of [[1440,900],[390,844],[320,680]]) {
    await page.setViewportSize({width,height});
    await checkWidth();
    assert.ok(await latest.evaluate(a=>a.getBoundingClientRect().bottom<=innerHeight && a.querySelector('time').offsetWidth>0));
  }
  await latest.click();
  await page.getByRole("link",{name:"打开复述笔记",exact:true}).click();
  await page.waitForURL(notebookUrl);
  await page.locator(".cx-marked-text mark").first().waitFor();
  await page.setViewportSize({width:1440,height:900});

  // Exercise a populated personal graph with fixture records from this isolated browser only.
  await page.evaluate(rows=>{
    for (const topic of rows) {
      if (topic.id==="angular-momentum" || topic.id==="cross-product") continue;
      const event={id:"fixture:"+topic.id,topicId:topic.id,title:topic.title,subject:topic.subject,
        source:"model",kind:"opened",at:Date.now(),parentIds:topic.parentIds};
      localStorage.setItem("whyboard:memory:v1:event:"+JSON.stringify([event.topicId,event.id]),JSON.stringify(event));
    }
    dispatchEvent(new Event("whyboard-learning-changed"));
  },topics);
  await viaMenu("知识图谱");
  await page.getByRole("heading",{name:"知识图谱",exact:true}).waitFor();
  await page.locator('.ka-index-row[data-topic="angular-momentum"]').click();
  await page.locator('.ka-hub[data-topic="angular-momentum"]').waitFor();
  await page.locator('.ka-neighbor[data-topic="cross-product"]').waitFor();
  await page.locator('.ka-neighbor[data-topic="momentum"]').waitFor();
  const school=page.getByLabel("按学科筛选");
  await school.selectOption("数学");
  assert.equal(await page.locator('.ka-index-row[data-topic="angular-momentum"]').count(),0);
  await button("重置").click();
  await button("全图").click();
  const subjects=page.getByRole("combobox",{name:"跳转到学科"});
  await button("还原缩放").click();
  const bands=page.locator(".ka-band");
  assert.deepEqual(await bands.locator("h2").allTextContents(),["数学","物理"]);
  assert.ok((await bands.first().boundingBox()).y < (await bands.last().boundingBox()).y);
  const edge=page.locator('.ka-wire[data-cross-subject="true"]').and(page.locator(
    '[data-from="angular-momentum"][data-to="cross-product"], [data-from="cross-product"][data-to="angular-momentum"]'));
  assert.equal(await edge.count(),0);
  await page.locator('.ka-node[data-topic="vectors"]').click();
  assert.equal(await edge.count(),0);
  await page.locator('.ka-node[data-topic="angular-momentum"]').click();
  assert.equal(await edge.count(),1);
  assert.notEqual(await edge.evaluate(line=>getComputedStyle(line).strokeDasharray),"none");
  assert.ok(Number(await edge.evaluate(line=>getComputedStyle(line).opacity)) > .8);
  const canvas=page.locator("#ka-map-canvas");
  const nodeCount=await canvas.locator(".ka-node").count();
  const edgeCount=await canvas.locator(".ka-wire").count();
  await subjects.selectOption({label:"数学"});
  assert.equal(await canvas.evaluate(el=>el.scrollTop),0);
  await subjects.selectOption({label:"物理"});
  assert.ok(await canvas.evaluate(el=>{
    const band=el.querySelector('.ka-band[data-subject="物理"]');
    return el.scrollTop>0 && Math.abs(el.scrollTop-Math.min(band.offsetTop,el.scrollHeight-el.clientHeight))<=1;
  }));
  assert.equal(await canvas.locator(".ka-node").count(),nodeCount);
  assert.equal(await canvas.locator(".ka-wire").count(),edgeCount);
  assert.equal(await canvas.locator('.ka-node[data-topic="angular-momentum"]').getAttribute("aria-pressed"),"true");
  await canvas.evaluate(el=>el.scrollBy({top:-el.scrollHeight,behavior:"instant"}));
  assert.equal(await canvas.evaluate(el=>el.scrollTop),0);
  await subjects.selectOption({label:"图谱顶部"});
  await page.setViewportSize({width:1440,height:540});
  await page.evaluate(()=>window.scrollTo(0,document.querySelector("#ka-title").getBoundingClientRect().top+window.scrollY-28));
  await page.waitForFunction(()=>{
    const header=document.querySelector(".wb-header").getBoundingClientRect();
    const title=document.querySelector("#ka-title").getBoundingClientRect();
    const main=document.querySelector("#main-content");
    const y=Math.max(title.top+3,0);
    return window.scrollY>0 && y<header.bottom && Math.abs(main.getBoundingClientRect().top-header.bottom)<1
      && !main.contains(document.elementFromPoint(title.left+6,y));
  });
  assert.equal(await page.locator(".wb-header").evaluate(header=>getComputedStyle(header).backgroundColor),"rgba(0, 0, 0, 0)");
  await capture("knowledge-atlas-scroll");
  await page.setViewportSize({width:1440,height:900});
  await page.evaluate(()=>window.scrollTo(0,0));
  await page.waitForFunction(()=>window.scrollY===0 && getComputedStyle(document.querySelector("#main-content")).marginTop==="0px");
  await page.locator('.ka-node[data-topic="angular-momentum"][data-status="weak"]').waitFor();
  await page.locator('.ka-node[data-topic="cross-product"][data-status="weak"]').waitFor();
  await page.locator('.ka-node[data-topic="momentum"][data-status="unlearned"]').waitFor();
  await checkWidth();
  await page.locator('.ka-node[data-topic="cross-product"]').click();
  await page.getByRole("link",{name:"问答复习",exact:true}).click();
  await button("开始复习").click();
  assert.match(await page.locator(".rv-question > .markdown-view").innerText(),/交换前两个基矢/);
  await page.getByLabel("你的回答",{exact:true}).fill("z轴负方向");
  await button("核对回答").click();
  await page.locator('.rv-feedback[data-passed="true"]').waitFor();
  await viaMenu("知识图谱");
  await page.locator('.ka-index-row[data-topic="cross-product"][data-status="mastered"]').waitFor();
  await page.locator('.ka-index-row[data-topic="angular-momentum"]').click();
  await page.locator(".wb-topic-activity summary").click();
  await page.locator(".wb-topic-activity").getByText("查看了完整参考推导。",{exact:true}).waitFor();
  assert.match(await page.locator(".wb-topic-activity").innerText(),/查看了完整参考推导/);
  assert.match(await page.locator(".wb-topic-activity").innerText(),/叉积|叉乘/);
  assert.match(await page.locator(".wb-topic-activity").innerText(),/我上次错在哪里/);
  await page.locator(".wb-topic-activity summary").click();
  await capture("knowledge-atlas");
  await page.setViewportSize({width:390,height:844});
  await checkWidth();
  await page.evaluate(()=>window.scrollTo(0,0));
  await capture("knowledge-atlas-mobile");
  await page.locator('.ka-index-row[data-topic="angular-momentum"]').click();
  await page.getByRole("link",{name:"问答复习",exact:true}).click();
  await button("开始复习").click();
  assert.match(await page.locator(".rv-question > .markdown-view").innerText(),/标量.*向量|向量.*标量/);
  await page.getByLabel("你的回答",{exact:true}).fill("标量");
  await button("核对回答").click();
  await page.locator('.rv-feedback[data-passed="false"]').waitFor();
  await button("重新作答").click();
  await page.getByLabel("你的回答",{exact:true}).fill("矢量");
  await button("核对回答").click();
  await page.locator('.rv-feedback[data-passed="true"]').waitFor();
  await page.locator('.rv-schedule time').waitFor();
  await checkWidth();
  await capture("review-mobile");
  await button("换个情境练").click();
  await page.locator(".rv-question").getByText("迁移练习",{exact:true}).waitFor();
  assert.equal(await page.getByLabel("你的回答",{exact:true}).inputValue(),"");
  await page.getByLabel("你的回答",{exact:true}).fill("$L=r\\times p$");
  await page.locator(".rv-question .wb-math-preview .katex").waitFor();
  await checkWidth();
  await viaMenu("知识图谱");
  await page.locator('.ka-index-row[data-topic="angular-momentum"][data-status="learned"]').waitFor();
  await page.reload();
  await page.locator('.ka-index-row[data-topic="angular-momentum"][data-status="learned"]').waitFor();
  // Sample the actual pair of sliding browser snapshots while the live background stays in place.
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.evaluate(() => { window.__sky = document.querySelector(".formula-field"); });
  async function observeTravel(action, expectedSign, allowLiveArrival = false) {
    await page.evaluate(() => {
      window.__travel = [];
      let started = false;
      const stopAt = performance.now() + 6000;
      function sample() {
        const animations = document.getAnimations();
        const pair = animations.some(anim => anim.animationName === "wb-chapter-enter");
        const live = animations.some(anim => anim.id === "wb-chapter-arrival");
        if (pair || live) {
          started = true;
          const position = side => new DOMMatrix(getComputedStyle(document.documentElement, `::view-transition-${side}(wb-chapter)`).transform).m41;
          const liveX = new DOMMatrix(getComputedStyle(document.querySelector(".wb-route-sheet")).transform).m41;
          const clip = getComputedStyle(document.documentElement, "::view-transition").clipPath;
          window.__travel.push(pair ? [position("old"), position("new"), clip] : [null, liveX, null]);
        }
        if ((!started || pair || live) && performance.now() < stopAt) requestAnimationFrame(sample);
      }
      requestAnimationFrame(sample);
    });
    await action();
    await page.waitForFunction(() => window.__travel.length > 2, null, { timeout: 6500 });
    await page.waitForFunction(() => !document.getAnimations().some(anim => anim.animationName === "wb-chapter-enter" || anim.id === "wb-chapter-arrival"));
    const frames = await page.evaluate(() => window.__travel);
    for (const [, , clip] of frames) {
      if (clip) assert.match(clip, /polygon\(/, "原生转场应按视口裁切，避免快照变成空白");
    }
    assert.ok(frames.some(([oldX, newX]) => (oldX === null ? allowLiveArrival : -expectedSign * oldX > 8) && expectedSign * newX > 8), `横移方向有误 ${JSON.stringify(frames)}`);
    assert.ok(await page.evaluate(() => document.querySelector(".formula-field") === window.__sky));
  }
  await observeTravel(() => viaMenu("设置"), 1);
  await page.getByRole("heading",{name:"模型设置"}).waitFor();
  await capture("settings");
  await observeTravel(() => viaMenu("学习"), -1);
  await capture("study");
  await observeTravel(() => page.goBack(), 1, true);
  await observeTravel(() => page.goForward(), -1, true);
  async function swipe(horizontal) {
    await page.mouse.move(12,250);
    for (const delta of [40,40,30,14]) await page.mouse.wheel(horizontal*delta,2);
  }
  // Horizontal scrolling belongs to the active workspace. Use the section menu to travel.
  await swipe(1);
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.equal(new URL(page.url()).pathname,"/learn");
  await observeTravel(() => viaMenu("知识图谱"),1,true);
  assert.equal(new URL(page.url()).pathname,"/map");
  await observeTravel(() => viaMenu("学习"),-1,true);
  assert.equal(new URL(page.url()).pathname,"/learn");
  await page.getByRole("navigation", {name:"主导航"}).evaluate(nav => {
    nav.querySelector('a[href="/settings"]').click();
    nav.querySelector('a[href="/map"]').click();
  });
  await page.waitForURL("**/map");
  await page.waitForSelector('.ka-index-row[data-topic="angular-momentum"]');
  assert.ok(await page.evaluate(() => document.querySelector(".formula-field") === window.__sky));
  await page.waitForFunction(()=>!document.activeViewTransition &&
    !document.getAnimations().some(animation=>animation.id==="wb-chapter-arrival"));
  await button("全图").click();
  const diagram = page.locator(".ka-scroll");
  await button("还原缩放").click();
  await diagram.evaluate(canvas=>{
    canvas.scrollLeft=0;
    canvas.scrollIntoView({block:"start"});
  });
  const point=await diagram.evaluate(canvas=>{
    const rect=canvas.getBoundingClientRect();
    return {x:rect.left+36,y:rect.top+34};
  });
  assert.ok(await page.evaluate(({x,y})=>document.elementFromPoint(x,y)?.closest(".ka-scroll") instanceof Element,point));
  await page.mouse.move(point.x,point.y);
  await page.mouse.wheel(282,0);
  await page.waitForFunction(()=>(document.querySelector(".ka-scroll")?.scrollLeft ?? 0)>0);
  assert.equal(new URL(page.url()).pathname,"/map");

  await page.emulateMedia({ reducedMotion: "reduce" });
  await viaMenu("设置");
  await page.waitForURL("**/settings");
  assert.equal(await page.evaluate(()=>document.getAnimations().some(animation=>
    animation.id==="wb-chapter-arrival" || animation.animationName==="wb-chapter-enter")),false);
  await page.evaluate(()=>{
    localStorage.setItem("whyboard:exam-plan:v1","[]");
    localStorage.setItem("whyboard:exam-paper:v1:fixture","{}");
    localStorage.setItem("whyboard:writing-mode:v1","source");
    localStorage.setItem("whyboard:teach:v1:fixture","{}");
    localStorage.setItem("whyboard:books:v1","[]");
    localStorage.setItem("whyboard:markdown:v1:md:test",JSON.stringify({id:"md:test",remarks:[{text:"批注"}]}));
    localStorage.setItem("whyboard:reader-ready:v1",JSON.stringify({id:crypto.randomUUID(),concept:true,title:"伴读讲解"}));
    sessionStorage.setItem("whyboard:question-draft:v1","测试草稿");
    sessionStorage.setItem("whyboard:answer-draft:v1:mock:main-0","测试作答草稿");
  });
  await button("清空学习数据").click();
  await button("确认清空学习数据").click();
  await page.waitForURL("**/learn");
  assert.equal(await page.getByLabel("学习问题",{exact:true}).inputValue(),"");
  assert.equal(await page.evaluate(()=>Object.keys(sessionStorage).filter(key=>key.startsWith("whyboard:answer-draft:")).length),0);
  assert.deepEqual(await page.evaluate(()=>Object.keys(localStorage).filter(key=>key.startsWith("whyboard:")).sort()),
    ["whyboard:inquiry-position:v1","whyboard:learning-modes:v1","whyboard:writing-mode:v1"]);
  await viaMenu("知识图谱");
  await page.getByRole("navigation",{name:"图谱工具"}).getByRole("link",{name:"复习"}).click();
  await page.getByRole("heading",{name:"还没有待复习的知识点"}).waitFor();
  await viaMenu("知识图谱");
  await page.getByRole("heading",{name:"还没有知识点"}).waitFor();
  assert.deepEqual(errors,[]);
  console.log("通过常驻背景与导航、前进后退双向滑页、快速连点、减少动态效果、六种屏宽和完整学习复习流程的浏览器验证。");
} finally { await browser.close(); }
