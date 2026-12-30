import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import ts from "typescript";
import { chromium } from "playwright-core";

// Keep every model request in this process, including dynamic lesson preparation.
const require=createRequire(import.meta.url);
require.extensions[".ts"]=(loaded,filename)=>{
  const resolve=loaded.require.bind(loaded);
  loaded.require=name=>name==="server-only" ? {} : resolve(name);
  loaded._compile(ts.transpileModule(readFileSync(filename,"utf8"),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
  }).outputText,filename);
};
const {handleBoardPost}=require("../lib/whyboard/http.ts");
const {ModelBoard}=require("../lib/whyboard/model.ts");
const {handleAtlasImport}=require("../lib/knowledge-atlas/import-server.ts");
const {handleExamWork}=require("../lib/exam/work-server.ts");
const base=new URL(process.env.WHYBOARD_URL || "http://127.0.0.1:3188");
assert.ok(["localhost","127.0.0.1"].includes(base.hostname));
const browser=await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.CHROME_PATH ||
  (process.platform==="darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : undefined)});
const page=await browser.newPage({baseURL:base.origin,reducedMotion:"reduce"});
page.setDefaultTimeout(9000);
const button=name=>page.getByRole("button",{name,exact:true});
const errors=[],calls=[];
const topic={id:"p1",title:"三角形面积",subject:"数学",summary:"三角形面积是底乘高的一半。"};
let model="text-only";
const recognized=["代入公式可得：� =", null, "这张图的底边长度为 2。", "代入公式可得：� =", "代入公式可得：� =", null];
const load=async()=>({owner:"local-test",credential:{provider:"openai",model,apiKey:"unused-test-only"}});
async function invoke(_,query){
  calls.push(query);
  if(query.name==="whyboard_inspect_ocr" && query.input.pages.some(p=>p.text==="Prim 3 5 7"))return {issues:[{page:1,kind:"misread",quote:"图里未出现的引文"}]};
  if(query.name==="whyboard_inspect_ocr")return {issues:query.input.pages.filter(item=>item.text.includes("�")).map(({page})=>({page,kind:"missing_formula",quote:"� ="}))};
  if(query.name==="whyboard_compose_book")return {title:topic.title,subject:topic.subject,parts:[{title:topic.title,body:topic.summary,ids:query.input.lessons.map(item=>item.id)}]};
  if(query.name==="whyboard_start")return {kind:"derivation",title:"平行四边形",subject:topic.subject,
    answer:topic.summary,links:["面积"],suggestions:["怎样求高？"]};
  if(query.name==="whyboard_atlas_extract_image")return {visualEvidence:topic.summary,links:[],topics:[{...topic,mode:"concept",quote:topic.summary}]};
  if(query.name==="whyboard_atlas_import_compare")return {comparisons:query.input.candidates.map(({candidate})=>({candidate,matches:[]}))};
  if(query.name==="whyboard_exam_grading")return {grades:[{questionId:"q1",verdict:"correct",feedback:"图中面积正确。",issues:[]}]};
  if(query.name==="whyboard_atlas_compare")return {connections:[]};
  errors.push(query.name);
  throw new Error(query.name);
}
const board=new ModelBoard();
let hold;
page.on("pageerror",e=>errors.push(e.message));
await page.route("**/*",async route=>{
  const req=route.request(),url=new URL(req.url());
  if(url.origin!==base.origin)return route.abort();
  if(!url.pathname.startsWith("/api/"))return route.continue();
  if(url.pathname==="/api/tutor/settings")return route.fulfill({json:{scope:"local",configured:true,provider:"openai",model:"gpt-4o"}});
  if(url.pathname==="/api/material/recognize") {
    if(req.method()==="GET")return route.fulfill({json:{available:true}});
    const text=recognized.shift();
    if(text===null)return route.fulfill({status:422,json:{code:"no-content",message:"未识别出文字"}});
    return route.fulfill({json:{page:1,engine:"vision",text,formulas:[]}});
  }
  if(hold){const gate=hold;hold=undefined;gate.sent.resolve();await gate.release.promise;return route.abort();}
  const request=new Request(req.url(),{method:"POST",headers:{"Content-Type":"application/json",Origin:base.origin},body:req.postData()});
  let response;
  if(url.pathname==="/api/whyboard")response=await handleBoardPost(request,{board,loadSession:load,invoke});
  else if(url.pathname==="/api/atlas/import")response=await handleAtlasImport(request,{load,invoke});
  else if(url.pathname==="/api/exam-work")response=await handleExamWork(request,{load,grade:invoke});
  else {errors.push(url.pathname);return route.abort();}
  return route.fulfill({status:response.status,json:await response.json()});
});
const clean=async()=>assert.equal(await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage]).includes("data:image/")),false);
try {
  await page.goto("/learn");
  const picker=page.locator('.wb-composer input[type="file"]');
  await page.locator(".wb-status-dot[data-active=true]").waitFor();
  const [png,jpeg,webp]=await page.evaluate(()=>{
    const canvas=document.createElement("canvas"),c=canvas.getContext("2d");
    canvas.width=3000;canvas.height=300;
    c.fillStyle="black";c.font="100px serif";c.fillText("A = bh/2",60,130);
    const png=canvas.toDataURL(),webp=canvas.toDataURL("image/webp");
    canvas.width=1150;canvas.height=900;
    const pixels=c.createImageData(canvas.width,canvas.height);
    let seed=1703;
    for(let i=0;i<pixels.data.length;i++)pixels.data[i]=i%4===3 ? 255 : (seed=Math.imul(seed,1664525)+1013904223|0)>>>24;
    c.putImageData(pixels,0,0);
    return [png,canvas.toDataURL("image/jpeg",.94),webp];
  });
  const file=(name,url)=>({name,mimeType:url.slice(5,url.indexOf(";")),buffer:Buffer.from(url.split(",")[1],"base64")});
  await picker.setInputFiles([file("题目.png",png),{name:"条件.txt",mimeType:"text/plain",buffer:Buffer.from("底为 2") }]);
  await page.locator(".wb-attachment[data-status=ready]").nth(1).waitFor();
  const attach=(url,name,drop)=>page.locator("#wb-question-input").evaluate(async(el,{url,name,drop})=>{
    const blob=await (await fetch(url)).blob();
    const files=new DataTransfer();files.items.add(new File([blob],name,{type:blob.type}));
    el.dispatchEvent(drop ? new DragEvent("drop",{bubbles:true,cancelable:true,dataTransfer:files}) :
      new ClipboardEvent("paste",{bubbles:true,cancelable:true,clipboardData:files}));
  },{url,name,drop});
  await attach(webp,"移除.webp",true);
  await button("移除 移除.webp").click();
  await attach(jpeg,"粘贴.jpg",false);
  await page.locator(".wb-attachment-preview").nth(1).waitFor();
  await picker.setInputFiles(file("清晰.png",png));
  await page.locator(".wb-attachment-preview").nth(2).waitFor();
  assert.doesNotMatch(await page.locator(".wb-attachment-list").innerText(),/AI|OCR|看图/);
  await clean();
  assert.equal(calls.length,0);
  await button("开始学习").click();
  await page.getByText(/当前模型不支持看图/).waitFor();
  assert.deepEqual(calls.map(q=>q.name),["whyboard_inspect_ocr"]);
  assert.deepEqual(calls[0].input.pages,[{page:1,text:"代入公式可得：� ="},{page:2,text:"这张图的底边长度为 2。"}]);
  model="gpt-4o";
  const gate=hold={sent:Promise.withResolvers(),release:Promise.withResolvers()};
  await button("开始学习").click();
  await gate.sent.promise;
  await page.getByText(/正在核对识别出的文字/).waitFor();
  await button("停止生成").click();gate.release.resolve();
  await page.locator(".wb-attachment-preview").nth(1).waitFor();
  await button("开始学习").click();
  await page.waitForURL(/session=/);
  const lesson=calls.find(q=>q.name==="whyboard_start");
  assert.deepEqual(lesson.input.materials,[{name:"题目.png",imageNumber:1},{name:"条件.txt",text:"底为 2"},{name:"粘贴.jpg",imageNumber:2},{name:"清晰.png",text:"这张图的底边长度为 2。"}]);
  assert.equal(lesson.imageDataUrls.length,2);
  const bytes=Buffer.from(lesson.imageDataUrls[0].split(",")[1],"base64");
  assert.deepEqual([bytes.readUInt32BE(16),bytes.readUInt32BE(20)],[2400,240]);
  assert.ok(lesson.imageDataUrls[1].startsWith("data:image/jpeg;base64,"));
  await clean();
  await page.goto("/map");
  await button("导入学习资料").click();
  const upload=page.locator('#ka-import-panel input[type="file"]').first();
  for(let n=1;n<=2;n++){
    await upload.setInputFiles(file("几何.webp",webp));
    await page.locator(".ka-import-report").getByText(n===1 ? /新增：三角形面积/ : /匹配已有：三角形面积/).waitFor();
  }
  const records=await page.evaluate(()=>Object.values(localStorage).filter(value=>value.includes("几何.webp")));
  assert.equal(records.length,1);
  assert.equal(calls.filter(q=>q.name==="whyboard_atlas_extract_image").length,2);
  assert.ok(calls.filter(q=>q.name.includes("compare")).every(q=>!q.imageDataUrls));
  await clean();
  await page.evaluate(topic=>{
    const paper={id:"image",title:"公式练习",markdown:"## 第一题\n求面积",topics:[topic],repairs:{},createdAt:Date.now(),questions:[{id:"q1",label:"第一题",text:"求面积"}]};
    localStorage.setItem("whyboard:exam-paper:v1:image",JSON.stringify(paper));
  },topic);
  await page.goto("/exam");
  await button("往期考卷").click();
  await page.locator(".ex-history-row").click();
  await page.getByLabel("选择作答文件").setInputFiles(file("试卷.png",png));
  await button("提交作答").click();
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem("whyboard:exam-paper:v1:image")).submission);
  assert.equal(calls.at(-1).imageDataUrls.length,1);
  assert.ok(calls.filter(q=>q.name==="whyboard_inspect_ocr").every(q=>!q.imageDataUrls && !JSON.stringify(q.input).includes("data:image/")));
  assert.deepEqual(recognized,[]);
  await page.goto("/learn");
  await page.locator(".wb-status-dot[data-active=true]").waitFor();
  const question="为什么这样 prim 出来就是最小值";
  await page.locator("#wb-question-input").fill(question);
  recognized.push("Prim 3 5 7");
  const before=calls.length;
  await picker.setInputFiles(file("图论.png",png));
  const direct=page.getByLabel("直接发图给模型：图论.png");
  await direct.waitFor();
  assert.equal(await direct.isChecked(),false);
  assert.equal(recognized.length,1);
  await button("开始学习").click();
  await button("直接发送这张图").waitFor();
  assert.equal(await page.locator("#wb-question-input").inputValue(),question);
  assert.deepEqual(calls.slice(before).map(q=>q.name),["whyboard_inspect_ocr"]);
  assert.ok(!calls.at(-1).imageDataUrls);
  if(process.env.WHYBOARD_IMAGE_SHOT)await page.screenshot({path:process.env.WHYBOARD_IMAGE_SHOT,fullPage:true});
  await button("直接发送这张图").click();
  await page.waitForURL(/session=/);
  const retried=calls.slice(before).find(q=>q.name==="whyboard_start");
  assert.equal(retried.input.question,question);
  assert.equal(retried.imageDataUrls.length,1);
  assert.deepEqual(retried.input.materials,[{name:"图论.png",imageNumber:1}]);
  assert.equal(calls.slice(before).filter(q=>q.name==="whyboard_inspect_ocr").length,1);
  await page.goto("/learn");
  await page.locator(".wb-status-dot[data-active=true]").waitFor();
  recognized.push("仅核对这张图的文字", "不应读取");
  await picker.setInputFiles([file("图论.png",png),file("条件.png",png)]);
  await page.getByLabel("直接发图给模型：条件.png").waitFor();
  assert.equal(await direct.isChecked(),false);
  await direct.check();
  const mixed=calls.length;
  await button("开始学习").click();
  await page.waitForURL(/session=/);
  assert.deepEqual(recognized,["不应读取"]);
  assert.deepEqual(calls.slice(mixed).find(q=>q.name==="whyboard_inspect_ocr").input.pages,[{page:1,text:"仅核对这张图的文字"}]);
  assert.deepEqual(calls.slice(mixed).find(q=>q.name==="whyboard_start").input.materials,[{name:"图论.png",imageNumber:1},{name:"条件.png",text:"仅核对这张图的文字"}]);
  await page.goto("/learn");
  await page.locator(".wb-status-dot[data-active=true]").waitFor();
  await picker.setInputFiles(file("图论.png",png));
  await direct.check();
  const only=calls.length;
  await button("开始学习").click();
  await page.waitForURL(/session=/);
  assert.equal(calls[only].name,"whyboard_start");
  assert.equal(calls[only].imageDataUrls.length,1);
  assert.deepEqual(recognized,["不应读取"]);
  console.log("PASS Prim 截图核对失败后授权直发、同名新图不继承选择、混合附件逐图跳过 OCR 与核对");
  await page.goto("/library?view=organize");
  await page.getByLabel("选择图片或讲义").setInputFiles([file("私人题图.png",png),file("演算图.jpg",jpeg)]);
  const choices=page.getByLabel("直接发图给模型");
  await choices.nth(0).check();await choices.nth(1).check();
  await page.getByLabel("课程摘要或个人记录").fill("底边为 2");
  const prior=calls.length;model="text-only";
  await button("生成笔记").click();await page.getByText(/当前模型不支持看图/).waitFor();
  assert.equal(calls.length,prior);assert.ok(await choices.nth(1).isChecked());
  model="gpt-4o";await button("生成笔记").click();await button("保存为新笔记").waitFor();
  const result=calls.at(-1);
  assert.equal(result.name,"whyboard_compose_book");assert.equal(result.imageDataUrls.length,2);
  assert.match(result.imageDataUrls[0],/^data:image\/png/);assert.match(result.imageDataUrls[1],/^data:image\/jpeg/);
  assert.deepEqual(result.input.lessons.map(item=>item.id),["item-0","image-1","image-2"]);
  assert.doesNotMatch(JSON.stringify(result.input),/私人题图|演算图|data:image/);
  assert.deepEqual(recognized,["不应读取"]);
  console.log("PASS 整理笔记双图与文字混发、视觉模型校验、保留材料重试与匿名传图");
  await clean();
  assert.deepEqual(errors,[]);
  console.log("选图、拖放、粘贴、移除、取消与重试、按页核对、图谱去重、整卷看图及本地存储均通过，使用模拟 OCR 和模型。");
} catch(error){
  console.error(page.url(),(await page.locator("body").innerText()).slice(-700),errors,calls.map(q=>q.name));throw error;
} finally {await browser.close();}
