import assert from "node:assert/strict";
import { chooseTheme } from "./choose-theme.mjs";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright-core";

const base = new URL(process.env.WHYBOARD_URL || "http://127.0.0.1:3188");
assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(base.hostname));
const shots = process.env.WHYBOARD_SHOTS;
if (shots) await mkdir(shots, {recursive:true});
const browser = await chromium.launch({
  executablePath:process.env.CHROME_PATH || (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : undefined),
  chromiumSandbox:true, headless:true, timeout:12_000,
});
const formula = String.raw`$e$ 的函数极限 $\lim_{z\to0}(1+z)^{1/z}=e$`;
const samples = [
  ["vectors", "向量", "数学", "review-pass"],
  ["cross-product", "叉积", "数学", "learned"],
  ["derivative", "导数", "数学", "learned"],
  ["atlas-limits", "函数极限", "数学", "learned"],
  ["atlas-e", formula, "数学", "learned", ["atlas-limits"]],
  ["atlas-impulse", "冲量定理", "物理", "learned", ["momentum"]],
  ["momentum", "动量", "物理", "review-pass"],
  ["torque", "力矩", "物理", "learned"],
  ["angular-momentum", "角动量定理", "物理", "mistake", [], ["cross-product"]],
  ["atlas-conservation", "角动量守恒", "物理", "opened", ["angular-momentum"]],
  ["atlas-rotation", "刚体定轴转动", "物理", "learned", ["angular-momentum"]],
  ["atlas-trees", "二叉树", "计算机", "opened"],
  ["atlas-heap", "堆排序", "计算机", "opened", ["atlas-trees"]],
  ["atlas-single", "动态规划", "计算机", "opened"],
];
const prefix = "whyboard:memory:v1:event:";
try {
  const context = await browser.newContext({baseURL:base.origin, viewport:{width:1440,height:900},reducedMotion:"reduce"});
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type()==="error") errors.push(message.text().slice(0,280)); });
  page.setDefaultTimeout(9000);
  await page.route("**/api/tutor/settings", route => route.fulfill({json:{scope:"local",configured:true,provider:"deepseek",model:"mock-atlas"}}));
  const batches=[];
  await page.route("**/api/atlas/import", route=>{
    const data=route.request().postDataJSON();
    assert.equal(data.action,"reorganize");
    batches.push(data.candidates);
    return route.fulfill({json:{edits:[]}});
  });
  const shot = async name => {
    if (!shots) return;
    await page.evaluate(async () => { await document.fonts.ready; });
    await page.mouse.move(2,2);
    await page.screenshot({path:resolve(shots,name+".png"),animations:"disabled"});
  };
  const button = name => page.getByRole("button",{name,exact:true});
  const topic = id => page.locator(`.ka-index-row[data-topic="${id}"]`);
  const hub = id => page.locator(`.ka-hub[data-topic="${id}"]`);
  const checkOverflow = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  const seed = (rows, target=page) => target.evaluate(({rows,prefix}) => {
    const start = Date.now() - 36*3600*1000;
    for (const [index,[topicId,title,subject,kind,parentIds=[],relatedIds=[]]] of rows.entries()) {
      const event = {id:"fixture:"+topicId,topicId,title,subject,source:"model",kind,at:start+index,
        ...(topicId==="atlas-e" && {reviewPrompt:"极限如何定义自然常数？",reviewAnswer:"自然常数可以用这个极限定义。"}),
        parentIds,atlas:{topicId,title,parentIds,relatedIds,dependentIds:[],mergedIds:[]}};
      localStorage.setItem(prefix+JSON.stringify([topicId,event.id]),JSON.stringify(event));
    }
    dispatchEvent(new Event("whyboard-learning-changed"));
  },{rows,prefix});
  const snapshot = () => page.evaluate(prefix => Object.keys(localStorage).filter(key=>key.startsWith(prefix))
    .sort().map(key=>localStorage.getItem(key)),prefix);
  await page.goto("/map");
  await page.getByText("还没有知识点").waitFor();
  await button("导入学习资料").click();
  await page.locator("#ka-import-panel").waitFor();
  await page.keyboard.press("Escape");
  await page.locator("#ka-import-panel").waitFor({state:"hidden"});
  await seed(samples);
  const original = await snapshot();
  const relatedCards=page.locator('[data-kind="related"] .ka-neighbor');
  const ties=page.locator('.ka-wire[data-kind="related"]');
  await page.locator(".ka-hub").waitFor();
  assert.equal(await relatedCards.count(),0);
  assert.equal(await page.getByRole("heading",{name:"相关知识",exact:true}).count(),0);
  await topic("angular-momentum").hover();
  assert.equal(await relatedCards.count(),0);
  await topic("angular-momentum").click();
  await hub("angular-momentum").waitFor();
  await page.locator('.ka-neighbor[data-topic="cross-product"]').waitFor();
  assert.equal(await page.locator(".ka-neighbor").count(),6);
  await checkOverflow();
  await shot("atlas");
  await hub("angular-momentum").click();
  assert.equal(await relatedCards.count(),0);
  assert.equal(await page.locator(".ka-neighbor").count(),5);
  await shot("atlas-quiet");
  await topic("angular-momentum").click();
  await page.locator('.ka-neighbor[data-topic="momentum"]').click();
  await hub("momentum").waitFor();
  await button("上一个知识点").click();
  await hub("angular-momentum").waitFor();
  await button("下一个知识点").click();
  await hub("momentum").waitFor();
  await button("展开画布").click();
  assert.equal(await page.locator(".ka-directory").isVisible(),false);
  await page.keyboard.press("Escape");
  await page.locator(".ka-directory").waitFor();
  await button("重新整理").click();
  await page.getByRole("region",{name:"重新整理知识图谱"}).waitFor();
  await button("导入学习资料").click();
  assert.equal(await page.locator(".ka-tools section:visible").count(),1);
  await page.locator("#ka-title").click();
  await page.getByLabel("按学科筛选").selectOption("物理");
  assert.equal(await page.locator(".ka-index-row").count(),6);
  await page.getByLabel("按学习状态筛选").selectOption("weak");
  assert.equal(await page.locator(".ka-index-row").count(),1);
  await button("重置").click();
  await topic("angular-momentum").click();
  await button("全图").click();
  await page.locator(".ka-scroll").waitFor();
  await page.waitForFunction(()=>parseInt(document.querySelector('[aria-label="还原缩放"]').textContent,10) < 100);
  await shot("atlas-overview");
  assert.equal(await ties.count(),1);
  await page.locator('.ka-node[data-topic="angular-momentum"]').click();
  assert.equal(await ties.count(),0);
  const verifyWires=async selected=>{
    const [main,secondary]=await page.locator(".ka-lines").evaluate(svg=>["primary","secondary"].map(kind=>
      Number(getComputedStyle(svg.querySelector(`.ka-wires-${kind}:not([data-active])`)).opacity)));
    assert.ok(main>secondary && secondary>0);
    if(selected) assert.ok(main<=.13 && secondary<=.05);
    else assert.ok(main>=.25 && secondary>=.08);
    const wires=await page.locator(".ka-wire").evaluateAll(paths=>paths.map(path=>({
      from:path.dataset.from,to:path.dataset.to,muted:!path.parentElement.hasAttribute("data-active"),
      primary:path.parentElement.classList.contains("ka-wires-primary"),
      width:parseFloat(getComputedStyle(path).strokeWidth),opacity:Number(getComputedStyle(path.parentElement).opacity),
    })));
    assert.ok(wires.some(wire=>wire.muted));
    if(selected) assert.ok(wires.some(wire=>!wire.muted));
    for(const wire of wires){
      assert.equal(wire.muted,wire.from!==selected && wire.to!==selected);
      if(wire.muted) assert.equal(wire.opacity,wire.primary ? main : secondary);
      else if(wire.primary) assert.ok(wire.width>=2 && wire.opacity>=.9);
      else assert.ok(wire.width<2 && wire.opacity>.5 && wire.opacity<.9);
    }
    return [main,secondary];
  };
  assert.equal(await page.locator("html").getAttribute("data-palette"),"newyear");
  assert.equal((await verifyWires())[0],.3);
  await shot("atlas-overview-newyear");
  await chooseTheme(page,"青墨");
  const dark=await verifyWires();
  assert.equal(dark[0],.56);
  await page.locator('.ka-node[data-topic="angular-momentum"]').click();
  await verifyWires("angular-momentum");
  await page.keyboard.press("Escape");
  assert.deepEqual(await verifyWires(),dark);
  await chooseTheme(page,"暖纸");
  await page.locator('.ka-node[data-topic="atlas-trees"]').hover();
  const light=await verifyWires();
  assert.ok(light[0]<dark[0]);
  await shot("atlas-overview-light");
  await page.locator('.ka-node[data-topic="atlas-trees"]').click();
  assert.equal(await ties.count(),0);
  await verifyWires("atlas-trees");
  await shot("atlas-overview-light-selected");
  await page.locator('.ka-node[data-topic="cross-product"]').click();
  assert.equal(await ties.count(),1);
  await verifyWires("cross-product");
  await page.locator('.ka-node[data-topic="cross-product"]').click();
  assert.deepEqual(await verifyWires(),light);
  await chooseTheme(page,"青墨");
  await button("还原缩放").click();
  await button("缩小全图").click();
  assert.equal(await button("还原缩放").textContent(),"85%");
  await button("还原缩放").click();
  await button("适应宽度").click();
  await button("关系图").click();
  await topic("atlas-single").click();
  await page.getByText("还没有建立关联").waitFor();
  await shot("atlas-single");
  const search = page.getByRole("searchbox");
  await search.fill("不存在哪个知识点");
  await button("查看全部知识点").click();
  await search.fill("函数极限");
  await hub("atlas-limits").waitFor();
  await button("清除搜索").click();
  await topic("atlas-e").click();
  await hub("atlas-e").waitFor();
  assert.equal(await page.locator("#ka-topic-title .katex").count(),2);
  assert.equal(await topic("atlas-e").locator(".katex").count(),2);
  assert.doesNotMatch(await page.locator(".ka-stage").innerText(),/\$|\\lim/);
  await shot("atlas-formula");
  await page.getByRole("link",{name:"问答复习"}).click();
  await page.locator("#rv-topic-title .katex").first().waitFor();
  assert.equal(await page.locator("#rv-topic-title .katex").count(),2);
  assert.equal(await page.locator(".rv-topic-name .katex").count(),2);
  assert.doesNotMatch(await page.locator(".rv-columns").innerText(),/\$|\\lim/);
  await checkOverflow();
  await shot("review");
  await hub("atlas-e").waitFor();
  await button("抽概念").click();
  assert.doesNotMatch(await page.locator(".rv-concepts").innerText(),/自然常数可以用这个极限定义/);
  await button("查看解释").click();
  assert.match(await page.locator(".rv-concepts").innerText(),/自然常数可以用这个极限定义/);
  await button("看概念").click();
  assert.equal(await button("看概念").evaluate(el=>getComputedStyle(el).outlineStyle),"none");
  assert.ok(await page.evaluate(()=>{
    const [title,map,modes]=['#rv-topic-title','.rv-map','.rv-activities'].map(selector=>document.querySelector(selector).getBoundingClientRect());
    return title.height>0 && title.bottom<=map.top && map.bottom<=modes.top;
  }),"切换复习方式后知识点标题仍应位于关系图上方");
  await page.setViewportSize({width:375,height:812});
  await chooseTheme(page,"暖纸");
  await checkOverflow();
  await shot("review-mobile-light");
  await page.waitForFunction(()=>{
    const rect=document.querySelector('.rv-queue button[aria-pressed=true]')?.getBoundingClientRect();
    return rect && rect.right>0 && rect.left<innerWidth;
  });
  await chooseTheme(page,"青墨");
  await page.setViewportSize({width:1440,height:900});
  await page.locator('.rv-map .ka-neighbor[data-topic="atlas-limits"]').click();
  await hub("atlas-limits").waitFor();
  await page.getByRole("link",{name:"浏览",exact:true}).click();
  await hub("atlas-limits").waitFor();
  await page.getByRole("link",{name:"阅读笔记"}).click();
  await page.locator(".bk-single").waitFor();
  assert.deepEqual(await snapshot(),original,"viewing an existing formula must not edit stored learning events");
  await page.goto("/map?topic=angular-momentum");
  await hub("angular-momentum").waitFor();
  const dialog=page.getByRole("dialog");
  await button("删除节点").click();
  assert.match(await dialog.innerText(),/断开 6 条关联/);
  await shot("atlas-remove");
  await button("取消").click();
  assert.ok(await button("删除节点").evaluate(el=>el===document.activeElement && getComputedStyle(el).outlineStyle==="none"));
  await page.keyboard.press("Tab");
  assert.ok(await page.evaluate(()=>document.activeElement.matches(':focus-visible')));
  await hub("angular-momentum").waitFor();
  await button("删除节点").click();
  await button("确认删除").click();
  await topic("angular-momentum").waitFor({state:"detached"});
  assert.equal(await page.locator(".ka-index-row").count(),samples.length-1);
  await button("撤销").click();
  await hub("angular-momentum").waitFor();
  assert.equal(await page.locator(".ka-neighbor").count(),6);
  const peer=await context.newPage();
  peer.setDefaultTimeout(8000);
  await peer.route("**/api/tutor/settings", route=>route.fulfill({json:{configured:false}}));
  await peer.goto("/map?topic=atlas-e");
  await peer.getByRole("button",{name:"编辑关联"}).click();
  const examPeer=await context.newPage();
  examPeer.setDefaultTimeout(8000);
  examPeer.on("pageerror",error=>errors.push(error.message));
  await examPeer.route("**/api/tutor/settings",route=>route.fulfill({json:{configured:false}}));
  await examPeer.goto("/exam");
  const peerTopic=examPeer.locator('.ka-index-row[data-topic="atlas-e"]');
  await peerTopic.click();
  await examPeer.locator('.ka-index-row[data-topic="angular-momentum"]').click();
  await examPeer.getByText("已选 2",{exact:true}).waitFor();
  await examPeer.locator('.ka-wire[data-kind="related"]').waitFor();
  let releasePaper;
  const pausedPaper=new Promise(resolve=>{releasePaper=resolve;});
  await examPeer.route("**/api/exam-paper",async route=>{
    await pausedPaper;
    await route.fulfill({json:{markdown:"# 旧范围的试卷"}}).catch(()=>{});
  });
  const waiting=examPeer.waitForRequest("**/api/exam-paper");
  await examPeer.getByRole("button",{name:"生成考前模拟卷"}).click();
  await waiting;
  await topic("atlas-e").click();
  await button("删除节点").click();
  assert.equal(await dialog.locator(".katex").count(),2);
  await button("确认删除").click();
  await peer.getByRole("dialog").getByText(/已不在图谱中/).waitFor();
  await peer.keyboard.press("Escape");
  await peer.getByRole("button",{name:"恢复节点",exact:true}).waitFor();
  assert.equal(await peer.locator('.ka-index-row[data-topic="atlas-e"]').count(),0);
  await peerTopic.waitFor({state:"detached"});
  await examPeer.getByText("已选 1",{exact:true}).waitFor();
  await examPeer.getByRole("button",{name:"生成考前模拟卷"}).waitFor();
  releasePaper();
  assert.equal(await examPeer.locator(".ex-chosen li").count(),1);
  await page.reload();
  await button("已删除（1）").waitFor();
  assert.equal(await topic("atlas-e").count(),0);
  await button("重新整理").click();
  await button("分析现有图谱").click();
  await page.getByText("没有找到需要合并或归入详情的知识点。").waitFor();
  assert.ok(batches.length && !batches.flat().some(item=>item.id==="atlas-e"));
  await page.keyboard.press("Escape");
  await page.goto("/exam");
  await page.locator(".ka-node").first().waitFor();
  assert.equal(await page.locator('.ka-node[data-topic="atlas-e"]').count(),0);
  const node=id=>page.locator(`.ka-node[data-topic="${id}"]`);
  const selected=page.locator(".ex-chosen li");
  const checkbox=name=>page.getByRole("checkbox",{name,exact:true});
  await page.locator(".ka-directory").waitFor();
  assert.equal(await ties.count(),0);
  assert.equal(await selected.count(),0);
  assert.equal(await page.locator(".ka-index-row").count(),samples.length-1);
  assert.ok(await button("生成复习计划").isDisabled());
  await shot("exam-empty");
  await node("angular-momentum").focus();
  await page.keyboard.press("ArrowRight");
  assert.equal(await ties.count(),0);
  assert.equal(await selected.count(),0);
  const positions=()=>page.locator(".ka-node").evaluateAll(nodes=>Object.fromEntries(nodes.map(
    el=>[el.dataset.topic,[el.offsetLeft,el.offsetTop]])));
  const beforeCheck=await positions();
  await node("angular-momentum").click();
  assert.equal(await selected.count(),1);
  await verifyWires("angular-momentum");
  assert.equal(await ties.count(),1);
  assert.deepEqual(await positions(),beforeCheck);
  assert.equal(await node("cross-product").getAttribute("aria-checked"),"false");
  assert.equal(await topic("angular-momentum").getAttribute("aria-checked"),"true");
  await shot("exam-one");
  await button("关系图").click();
  await hub("angular-momentum").waitFor();
  assert.equal(await relatedCards.count(),1);
  await shot("exam-relations");
  await hub("angular-momentum").click();
  assert.equal(await selected.count(),0);
  assert.equal(await relatedCards.count(),0);
  assert.equal(await page.locator(".ka-legend").getByText("相关知识").count(),0);
  await shot("exam-quiet");
  await hub("angular-momentum").click();
  await button("全图").click();
  await button("展开画布").click();
  await page.keyboard.press("Escape");
  await button("还原缩放").click();
  await button("缩小全图").click();
  assert.equal(await button("还原缩放").textContent(),"85%");
  await button("适应宽度").click();
  await page.getByLabel("按学科筛选").selectOption("计算机");
  assert.equal(await page.locator(".ka-node").count(),3);
  await checkbox("全选计算机").click();
  assert.equal(await selected.count(),4);
  await checkbox("取消全选计算机").click();
  assert.equal(await selected.count(),1);
  await button("重置").click();
  await search.fill("函数极限");
  await checkbox("全选筛选结果").click();
  assert.equal(await selected.count(),2);
  await search.fill("图谱中肯定不存在的词");
  await page.getByText("没有找到匹配的知识点").waitFor();
  assert.equal(await selected.count(),2);
  assert.ok(await checkbox("全选筛选结果").isDisabled());
  await button("清除搜索").click();
  await topic("momentum").click();
  assert.equal(await selected.count(),3);
  await button("移除动量").click();
  assert.equal(await node("momentum").getAttribute("aria-checked"),"false");
  await button("清空选择").click();
  assert.equal(await selected.count(),0);
  assert.equal(await ties.count(),0);
  await page.goto("/review?topic=atlas-e");
  await page.locator("#rv-topic-title .katex").first().waitFor();
  await page.goto("/map");
  await button("已删除（1）").click();
  await button("恢复").click();
  await peer.locator('.ka-hub[data-topic="atlas-e"]').waitFor();
  await peer.close();
  await peerTopic.waitFor();
  assert.equal(await peerTopic.getAttribute("aria-checked"),"false");
  assert.equal(await examPeer.locator(".ex-chosen li").count(),1);
  await hub("atlas-e").waitFor();
  await topic("angular-momentum").click();
  await button("编辑关联").click();
  await dialog.getByLabel("向量的关联").selectOption("after");
  await dialog.getByRole("alert").waitFor();
  assert.ok(await dialog.getByRole("button",{name:/保存关联/}).isDisabled());
  await dialog.getByLabel("向量的关联").selectOption("none");
  await dialog.getByLabel("力矩的关联").selectOption("none");
  await dialog.getByLabel("叉积的关联").selectOption("before");
  await dialog.getByLabel("查找知识点").fill("动态规划");
  await dialog.getByLabel("动态规划的关联").selectOption("related");
  await dialog.getByLabel("查找知识点").fill("");
  await shot("atlas-edit");
  await dialog.getByRole("button",{name:/保存关联/}).click();
  await examPeer.locator('.ka-wire[data-from="cross-product"][data-to="angular-momentum"][data-kind="prerequisite"]').waitFor();
  await examPeer.locator('.ka-node[data-topic="atlas-single"][aria-checked="false"]').waitFor();
  assert.equal(await examPeer.locator('.ka-wire[data-from="torque"][data-to="angular-momentum"]').count(),0);
  assert.equal(await examPeer.locator(".ex-chosen li").count(),1);
  await examPeer.close();
  await page.goto("/map?topic=angular-momentum");
  await hub("angular-momentum").waitFor();
  assert.equal(await page.locator('.ka-neighbor[data-topic="torque"]').count(),0);
  await page.locator('[data-kind="before"] .ka-neighbor[data-topic="cross-product"]').waitFor();
  await page.locator('[data-kind="related"] .ka-neighbor[data-topic="atlas-single"]').waitFor();
  assert.deepEqual(await snapshot(),original);
  // Both pages use the adjusted atlas, including an AI link manually removed
  // from the tree and a new topic attached exclusively by a lateral connection.
  await page.goto("/exam");
  await node("angular-momentum").waitFor();
  assert.equal(await ties.count(),0);
  assert.equal(await node("atlas-single").count(),0);
  assert.equal(await page.locator('.ka-wire[data-from="torque"][data-to="angular-momentum"]').count(),0);
  assert.equal(await page.locator('.ka-wire[data-from="cross-product"][data-to="angular-momentum"]').count(),1);
  await topic("atlas-e").click();
  await node("angular-momentum").click();
  await node("atlas-single").waitFor();
  assert.equal(await selected.count(),2);
  assert.equal(await selected.locator(".katex").count(),2);
  assert.equal(await node("atlas-single").getAttribute("aria-checked"),"false");
  await shot("exam-selected");
  await button("往期考卷").click();
  await button("返回考试范围").click();
  assert.equal(await selected.count(),2);
  await node("angular-momentum").click();
  assert.equal(await node("atlas-single").count(),0);
  assert.equal(await ties.count(),0);
  await node("angular-momentum").click();
  await button("生成复习计划").click();
  await page.locator("#exam-plan").waitFor();
  assert.equal(await page.locator(".ex-queue li").count(),2);
  assert.equal(await page.locator(".ex-queue .katex").count(),2);
  const exams=[];
  await page.route("**/api/exam-paper",route=>{
    exams.push(route.request().postDataJSON());
    return route.fulfill({json:{markdown:"# 考前模拟卷\n\n## 解答题\n\n### 第 1 题\n\n说明角动量定理。"}});
  });
  await checkbox("证明题").check();
  await button("生成考前模拟卷").click();
  await button("返回考试范围").waitFor();
  assert.deepEqual(exams[0].topics.map(item=>item.id).sort(),["angular-momentum","atlas-e"].sort());
  assert.ok(exams[0].questionTypes.includes("证明题"));
  await button("返回考试范围").click();
  assert.equal(await selected.count(),2);
  for (const [width,height] of [[1280,800],[1024,700],[390,844]]) {
    await page.setViewportSize({width,height});
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    await checkOverflow();
    await shot("exam-"+width);
  }
  await page.setViewportSize({width:1440,height:900});
  await page.goto("/map?topic=angular-momentum");
  await hub("angular-momentum").waitFor();
  const dense = Array.from({length:18},(_,i)=>["atlas-dense-"+i,"专题 "+(i+1),"物理","opened",["angular-momentum"]]);
  await seed(dense);
  await button("下一组后续知识").waitFor();
  const nextNodes = page.locator('[data-kind="after"] .ka-neighbor');
  const first = await nextNodes.first().getAttribute("data-topic");
  await button("下一组后续知识").click();
  assert.notEqual(await nextNodes.first().getAttribute("data-topic"),first);
  await shot("atlas-dense");
  for (const [width,height] of [[1280,800],[1112,740],[1024,700],[820,700],[390,844]]) {
    await page.setViewportSize({width,height});
    await page.evaluate(() => new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    await checkOverflow();
    const rects = await page.locator(".ka-hub, .ka-branch-title, .ka-branch-card").evaluateAll(els=>els.map(el=>el.getBoundingClientRect().toJSON()));
    for (const [i,rect] of rects.entries()) {
      for (const other of rects.slice(i+1)) {
        assert.ok(rect.right<=other.left || other.right<=rect.left || rect.bottom<=other.top || other.bottom<=rect.top,`nodes overlap at ${width}px`);
      }
    }
    await shot("atlas-"+width);
  }
  // A long file and an atlas spanning multiple legacy batches still take one extraction and comparison.
  const introduction="力矩描述力对物体的转动作用。";
  const ending="转动惯量与质量分布以及选定的转轴有关。";
  const material=introduction+"\n"+"理论力学课程讲义（重复页眉）\n".repeat(2000)+
    Array.from({length:1500},(_,i)=>`第 ${i+1} 个例题讨论刚体的转动运动与受力分析。\n`).join("")+ending;
  const upload = {name:"刚体力学.md",mimeType:"text/markdown",buffer:Buffer.from(material)};
  const notice = {...upload,name:"考试通知.md",buffer:Buffer.from("下周三考动量定理，请准时参加。")};
  const requests=[];
  let hold=false;
  let release;
  const pause=new Promise(resolve=>{release=resolve;});
  await page.route("**/api/atlas/import",async route=>{
    const body=route.request().postDataJSON();
    requests.push(body);
    if(body.action==="extract" && body.name===notice.name) return route.fulfill({json:{topics:[],links:[]}});
    if(body.action==="extract") return route.fulfill({json:{topics:[
      {id:"p1",title:"力矩",subject:"物理",summary:introduction,quote:introduction,mode:"concept"},
      {id:"p2",title:"转动惯量",subject:"物理",summary:ending,quote:ending,mode:"concept"},
    ],links:[{from:"p1",to:"p2",kind:"related"}]}});
    if(hold) await pause;
    return route.fulfill({json:{comparisons:body.candidates.map(({id})=>({id,matches:id==="torque"?[{id:"p1",relation:"same"}]:[]}))}}).catch(()=>{});
  });
  await button("导入学习资料").click();
  const panel=page.locator("#ka-import-panel");
  const input=panel.locator('input[type="file"]').first();
  const initialCount=await page.locator(".ka-index-row").count();
  assert.ok(initialCount>24);
  const beforeSkip=await snapshot();
  await input.setInputFiles([{...upload,name:"空白.md",buffer:Buffer.alloc(0)},
    {...upload,name:"空格.md",buffer:Buffer.from(" \n \t")},
    {...upload,name:"页码.md",buffer:Buffer.from("## 第 1 页\n## 第 2 页")},notice]);
  await panel.getByText("已处理完毕，图谱未改动。").waitFor();
  await panel.getByText("已跳过 4 份未提炼出知识点的文件。").waitFor();
  assert.equal(await panel.locator("details").count(),0);
  assert.deepEqual(requests.map(item=>[item.action,item.name]),[["extract",notice.name]]);
  assert.deepEqual(await snapshot(),beforeSkip);
  requests.length=0;
  await input.setInputFiles(upload);
  await panel.getByText("新增：转动惯量").waitFor();
  await panel.getByText("匹配已有：力矩").waitFor();
  await panel.getByText(/1 份长文使用了原文节选/).waitFor();
  assert.deepEqual(requests.map(item=>item.action),["extract","compare"]);
  assert.ok(requests[0].text.length<=24000 && requests[0].text.startsWith(introduction) && requests[0].text.endsWith(ending));
  assert.equal(requests[0].text.split("重复页眉").length,2);
  assert.ok(requests[1].candidates.length<=12 && requests[1].candidates.some(item=>item.id==="torque"));
  assert.equal(await page.locator(".ka-index-row").count(),initialCount+1);
  const imported=(await snapshot()).map(row=>JSON.parse(row)).filter(item=>item.kind==="imported");
  assert.equal(imported.length,2);
  assert.ok(imported.some(item=>item.topicId==="torque" && item.evidence.includes(introduction)));
  assert.ok(imported.some(item=>item.evidence.includes(ending) && !item.evidence.includes("[…]")));
  console.log(`图谱导入：${material.length} → ${requests[0].text.length} 字符，${initialCount} → ${requests[1].candidates.length} 个候选，${requests.length} 次请求。`);
  await checkOverflow();
  await shot("atlas-import");
  const saved=await snapshot();
  hold=true;
  await input.setInputFiles({...upload,name:"停止导入.md"});
  await panel.getByText(/个候选知识点比对/).waitFor();
  await button("停止导入").click();
  await panel.getByText(/已停止/).waitFor();
  release();
  assert.deepEqual(await snapshot(),saved);
  hold=false;
  requests.length=0;
  await input.setInputFiles([notice,{...upload,name:"编码错误.md",buffer:Buffer.from([0xff,0xfe])},
    {...upload,name:"讲义.md",buffer:Buffer.from(introduction+ending)}]);
  await panel.getByText(/3 \/ 3 份文件已处理 · 已整理 2 个知识点/).waitFor();
  await panel.getByText("已跳过 1 份未提炼出知识点的文件。").waitFor();
  await panel.getByText("1 份文件有提示").click();
  await panel.getByText(/编码错误.md · 无法读取/).waitFor();
  assert.deepEqual(requests.map(item=>item.action),["extract","extract","compare"]);
  const added=(await snapshot()).filter(row=>!saved.includes(row)).map(row=>JSON.parse(row));
  assert.deepEqual(added.map(item=>item.materialName),["讲义.md","讲义.md"]);
  await checkOverflow();
  // A separate browser profile holds precisely one record for the empty/restore path.
  const solo=await browser.newPage({baseURL:base.origin,viewport:{width:1280,height:800},reducedMotion:"reduce"});
  solo.setDefaultTimeout(8000);
  await solo.route("**/api/tutor/settings", route=>route.fulfill({json:{configured:false}}));
  await solo.goto("/map");
  await solo.getByText("还没有知识点").waitFor();
  await seed([["atlas-last","最后一个知识点","数学","learned"]],solo);
  const action=name=>solo.getByRole("button",{name,exact:true});
  await action("删除节点").click();
  await solo.evaluate(()=>{
    const original=Storage.prototype.setItem;
    Storage.prototype.setItem=function(key, value) {
      if (key==="whyboard:atlas-adjustments:v1") throw new DOMException("no storage","QuotaExceededError");
      original.call(this,key,value);
    };
  });
  await action("确认删除").click();
  await solo.getByRole("dialog").getByText(/当前浏览器无法保存/).waitFor();
  assert.equal(await solo.locator(".ka-index-row").count(),1);
  await solo.reload();
  await action("删除节点").click();
  await action("确认删除").click();
  await solo.getByText("还没有知识点").waitFor();
  await solo.reload();
  await action("已删除（1）").click();
  await action("恢复").click();
  await solo.locator('.ka-hub[data-topic="atlas-last"]').waitFor();
  assert.equal(await solo.locator(".ka-index-row").count(),1);
  await action("删除节点").click();
  await action("确认删除").click();
  await action("已删除（1）").click();
  await action("永久删除").click();
  const confirm=action("确认永久删除");
  await confirm.waitFor();
  assert.ok(await action("取消").evaluate(button=>button===document.activeElement));
  await solo.keyboard.press("Escape");
  await action("恢复").waitFor();
  await action("永久删除").click();
  await solo.evaluate(()=>{
    const write=Storage.prototype.setItem;
    Storage.prototype.setItem=function(key,value) {
      if (key!=="whyboard:atlas-adjustments:v1") return write.call(this,key,value);
      Storage.prototype.setItem=write;
      throw new DOMException("no storage","QuotaExceededError");
    };
  });
  await confirm.click();
  await solo.getByRole("alert").filter({hasText:/当前浏览器无法保存/}).waitFor();
  assert.equal(await solo.evaluate(()=>JSON.parse(localStorage.getItem("whyboard:atlas-adjustments:v1")).removed.length),1);
  await confirm.click();
  await solo.getByText("已永久删除 1 个节点",{exact:true}).waitFor();
  assert.equal(await action("撤销").count(),0);
  await solo.reload();
  await solo.getByText("还没有知识点").waitFor();
  assert.equal(await action("已删除（1）").count(),0);
  await seed(samples.slice(0,2),solo);
  for(let i=0;i<2;i++) {
    await action("删除节点").click();
    await action("确认删除").click();
  }
  await solo.setViewportSize({width:340,height:720});
  await action("已删除（2）").click();
  assert.ok(await solo.locator(".ka-edit-list").evaluate(list=>list.scrollWidth<=list.clientWidth));
  const clear=action("清空已删除（2）");
  await clear.click();
  await action("取消").click();
  await clear.click();
  await solo.evaluate(()=>{
    const key="whyboard:atlas-adjustments:v1";
    const value=JSON.parse(localStorage.getItem(key));
    value.removed.reverse();
    localStorage.setItem(key,JSON.stringify(value));
    dispatchEvent(new StorageEvent("storage",{key}));
  });
  await solo.getByRole("alert").filter({hasText:/图谱已在其他页面更新/}).waitFor();
  assert.ok(await confirm.isDisabled());
  await action("取消").click();
  await clear.click();
  await confirm.click();
  await solo.getByText("已永久删除 2 个节点",{exact:true}).waitFor();
  await solo.reload();
  await solo.getByText("还没有知识点").waitFor();
  assert.equal(await solo.locator(".ka-removed").count(),0);
  assert.equal(await solo.evaluate(prefix=>Object.keys(localStorage).filter(key=>key.startsWith(prefix)).length,prefix),3);
  await solo.close();
  assert.deepEqual(errors,[]);
  console.log("通过图谱浏览、按选中展开关联、目录筛选、视图切换、密集分组、公式排版、删除恢复与编辑跨页同步、跨学科选点、考试计划和模拟出卷范围检查。");
} finally {
  await browser.close();
}
