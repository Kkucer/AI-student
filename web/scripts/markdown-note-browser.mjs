import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { mkdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { zipSync } from "fflate";

const base=new URL(process.env.WHYBOARD_URL??"http://127.0.0.1:3298");
assert.ok(["localhost","127.0.0.1"].includes(base.hostname));
const localOCR=process.env.WHYBOARD_LOCAL_OCR==="1";
const shots=process.env.WHYBOARD_SHOTS;
if(shots)await mkdir(shots,{recursive:true});
const browser=await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.CHROME_PATH ||
  (process.platform==="darwin"?"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome":undefined)});
const page=await browser.newPage({baseURL:base.origin,reducedMotion:"reduce",acceptDownloads:true});
page.setDefaultTimeout(15_000);
const calls=[],errors=[];
let ocrPosts=0;
page.on("pageerror",e=>errors.push(e.message));
await page.route("**/*",async route=>{
  const req=route.request(),url=new URL(req.url());
  if(url.origin!==base.origin)return route.abort();
  if(!url.pathname.startsWith("/api/"))return route.continue();
  if(url.pathname==="/api/tutor/settings")return route.fulfill({json:{scope:"local",configured:true,provider:"openai",model:"test-only"}});
  if(url.pathname==="/api/material/recognize"){
    if(req.method()==="POST")ocrPosts++;
    if(localOCR)return route.continue();
    return route.fulfill({json:req.method()==="GET"?{available:true}:{page:1,engine:"vision",text:"Prim algorithm",formulas:[]}});
  }
  if(url.pathname!=="/api/whyboard")return route.abort();
  const input=req.postDataJSON();calls.push(input);
  const ids=input.lessons.map(x=>x.id);
  const title="割与最小生成树";
  const body="每一步选择跨割最轻边，已选顶点记作 $S$。";
  return route.fulfill({json:{kind:"book",title,subject:"计算机",topic:{name:"最小生成树",prerequisites:["割"]},parts:input.divide?[
    {title:"安全边",body,ids},{title:"交换论证",body:"在环上替换较重的边。",ids}
  ]:[{title,body,ids}]}});
});
const btn=name=>page.getByRole("button",{name,exact:true});
const link=name=>page.getByRole("link",{name,exact:true});
const field=name=>page.getByLabel(name,{exact:true});
async function capture(name,width=1280){
  await page.setViewportSize({width,height:844});
  await page.evaluate(async()=>{await document.fonts.ready;window.scrollTo({top:0,behavior:"instant"});await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));});
  if(shots)await page.screenshot({path:resolve(shots,name+".png"),fullPage:true,animations:"disabled"});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),name);
}
async function download(){
  const [file]=await Promise.all([page.waitForEvent("download"),btn("导出 Markdown").click()]);
  assert.match(file.suggestedFilename(),/\.md$/);
  return readFile(await file.path(),"utf8");
}
try{
  await page.goto("/library");
  const original=await page.evaluate(()=>{
    ["图论课堂笔记","未选记录","树的定义"].forEach((title,i)=>localStorage.setItem("whyboard:teach:v1:"+i,JSON.stringify({id:String(i),title,text:i?"不应该发送":"原始证明",prompts:[],updated:Date.now()-i*86400000})));
    localStorage.setItem("whyboard:markdown:v1:md:cut",JSON.stringify({id:"md:cut",updated:Date.now()-864000000,remarks:[],content:{title:"图的割",subject:"计算机",body:"不应该发送",topic:{name:"割",prerequisites:[]}}}));
    return localStorage.getItem("whyboard:teach:v1:0");
  });
  await page.reload();await page.locator(".bk-note-row").first().waitFor();
  await capture("library");await capture("library-mobile",375);
  await page.locator(".bk-note-row",{hasText:"图论课堂笔记"}).click();
  await btn("编辑笔记").click();await field("Markdown 正文").fill("我补充的证明");await btn("保存修改").click();
  await btn("查看原文").click();await page.getByText("原始证明",{exact:true}).waitFor();await btn("返回个人版本").click();
  await btn("添加批注").click();await field("批注内容").fill("未授权的个人批注");await btn("保存批注").click();
  await page.reload();await page.getByText("未授权的个人批注").waitFor();
  await link("全部笔记").click();await link("AI 整理笔记").click();
  const generate=btn("生成笔记");await generate.waitFor();
  assert.ok(await generate.isDisabled());assert.equal(await page.locator(".bk-list :checked").count(),0);
  await capture("organize-mobile",375);await capture("organize");
  await page.getByLabel(/图论课堂笔记/).check();await field("课程摘要或个人记录").fill("课堂强调先判断割的两侧。");
  const png=await page.evaluate(()=>{
    const canvas=document.createElement("canvas");canvas.width=950;canvas.height=200;
    const ctx=canvas.getContext("2d");ctx.fillStyle="white";ctx.fillRect(0,0,950,200);ctx.fillStyle="black";ctx.font="76px Arial";ctx.fillText("Prim algorithm",45,120);
    return canvas.toDataURL().split(",")[1];
  });
  const picker=field("选择图片或讲义");
  const sheet=await browser.newPage();
  await sheet.setContent("<h1>Lecture 5</h1><p>Cut property of minimum spanning trees</p>");
  const pdf=await sheet.pdf({format:"A4"});await sheet.close();
  const doc=zipSync({"word/document.xml":Buffer.from('<w:document xmlns:w="urn:word"><w:body><w:p><w:r><w:t>讲义中的交换论证</w:t></w:r></w:p></w:body></w:document>')});
  await picker.setInputFiles([{name:"私人截图.png",mimeType:"image/png",buffer:Buffer.from(png,"base64")},
    {name:"课堂.docx",mimeType:"application/vnd.openxmlformats-officedocument.wordprocessingml.document",buffer:Buffer.from(doc)},
    {name:"第五讲.pdf",mimeType:"application/pdf",buffer:pdf},
    {name:"大纲.md",mimeType:"text/markdown",buffer:Buffer.from("**最小生成树**")},
    {name:"空白.txt",mimeType:"text/plain",buffer:Buffer.from("")}]);
  await btn("移除 空白.txt").waitFor({timeout:90_000});assert.ok(await generate.isDisabled());await btn("移除 空白.txt").click();
  assert.equal(ocrPosts,0);await btn("提取文字").click();
  await page.locator("summary",{hasText:/私人截图.png · \d+ 字/}).waitFor();
  await page.locator("summary",{hasText:"私人截图.png"}).click();
  const ocr=field("核对 私人截图.png");assert.match(await ocr.inputValue(),/Prim/i);
  await ocr.fill("核对后的 Prim 算法");await field("让 AI 划分章节").check();await capture("imports");
  assert.equal(calls.length,0);await generate.click();await btn("保存为新笔记").waitFor();
  const input=calls[0];assert.equal(input.target,"markdown");assert.equal(input.lessons.length,6);
  const sent=JSON.stringify(input);
  for(const value of ["我补充的证明","课堂强调","核对后的 Prim","讲义中的交换论证","最小生成树","Cut property"])assert.ok(sent.includes(value),value);
  assert.doesNotMatch(sent,/未授权|不应该发送|原始证明|私人截图|data:image|teach-/);
  assert.match(await download(),/## 安全边[\s\S]*## 交换论证/);
  await btn("编辑正文").click();await field("笔记标题").fill("图论：选边");
  const body=field("Markdown 正文");await body.fill(await body.inputValue()+"\n\n复习要点");
  await btn("调整材料").click();assert.equal(await field("课程摘要或个人记录").inputValue(),"课堂强调先判断割的两侧。");
  await btn("查看上一稿").click();await btn("保存为新笔记").click();await page.locator(".bk-single h1",{hasText:"图论：选边"}).waitFor();
  await page.locator(".bn-body p").first().evaluate(el=>{
    const range=document.createRange();range.setStart(el.firstChild,0);range.setEnd(el.firstChild,10);
    const sel=getSelection();sel.removeAllRanges();sel.addRange(range);
  });
  await btn("批注选文").click();await field("批注内容").fill("这个结论需要证明。");await btn("保存批注").click();
  await btn("编辑批注").click();await field("批注内容").fill("记得用交换论证。");await btn("保存批注").click();
  await btn("编辑笔记").click();await body.fill(await body.inputValue()+"\n\n再次修改");await btn("保存修改").click();
  await page.reload();await page.getByText("再次修改").waitFor();await page.getByText("记得用交换论证。").waitFor();
  await capture("reader");await capture("reader-mobile",375);
  const exported=await download();assert.match(exported,/^# 图论：选边[\s\S]*\$S\$[\s\S]*复习要点[\s\S]*再次修改[\s\S]*## 我的批注[\s\S]*> 每一步选择[\s\S]*记得用交换论证/);
  await btn("删除批注").click();await btn("确认删除批注").click();await page.reload();await btn("添加批注").waitFor();
  assert.equal(await btn("编辑批注").count(),0);
  assert.equal(await page.evaluate(()=>localStorage.getItem("whyboard:teach:v1:0")),original);
  assert.equal(await page.evaluate(()=>localStorage.getItem("whyboard:books:v1")),null);
  assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(localStorage)),/data:image|私人截图|课堂强调先判断/);
  await link("全部笔记").click();await page.locator(".bk-note-row",{hasText:"图论：选边"}).waitFor();
  await btn("按学科学习").click();await page.locator(".bn-group h2",{hasText:"计算机"}).waitFor();
  await page.reload();await page.locator(".bn-group h2",{hasText:"计算机"}).waitFor();await capture("subject");
  assert.deepEqual(await page.locator(".bn-group").first().locator(".bk-note-row strong").allTextContents(),["图的割","图论：选边"]);
  await field("筛选学科").selectOption("计算机");assert.equal(await page.locator(".bn-group").count(),1);
  const related=page.locator(".bn-related");
  assert.deepEqual(await related.allTextContents(),["接着读图论：选边","先读图的割"]);
  await related.last().getByRole("link").click();await page.locator(".bk-single h1",{hasText:"图的割"}).waitFor();
  await link("全部笔记").click();await btn("最近更新").waitFor();
  assert.equal(calls.length,1);await btn("最近更新").click();
  await link("AI 整理笔记").click();await field("课程摘要或个人记录").fill("摘要");await generate.click();await btn("保存为新笔记").waitFor();
  assert.equal(calls.length,2);assert.equal(calls[1].divide,false);assert.doesNotMatch(await download(),/^## /m);
  await btn("调整材料").click();await field("课程摘要或个人记录").clear();
  const directFile={name:"私人板书.png",mimeType:"image/png",buffer:Buffer.from(png,"base64")};
  await picker.setInputFiles(directFile);
  const direct=field("直接发图给模型");await direct.waitFor();assert.ok(await btn("重新生成").isDisabled());
  await direct.check();await capture("direct");assert.equal(ocrPosts,1);assert.equal(calls.length,2);
  await btn("重新生成").click();await btn("保存为新笔记").waitFor();
  assert.equal(ocrPosts,1);assert.equal(calls.length,3);
  assert.equal(calls[2].lessons[0].id,"image-1");assert.match(calls[2].materials[0].image,/^data:image\/png/);
  assert.doesNotMatch(JSON.stringify(calls[2]),/私人板书|摘要|Prim algorithm/);
  await btn("调整材料").click();await direct.uncheck();await btn("提取文字").click();
  await page.locator("summary",{hasText:/私人板书.png · \d+ 字/}).waitFor();
  await picker.setInputFiles({...directFile,name:"第二张.png"});await direct.nth(1).check();
  await btn("重新生成").click();await btn("保存为新笔记").waitFor();
  assert.equal(ocrPosts,2);assert.equal(calls[3].materials.length,1);assert.match(calls[3].lessons[0].text,/Prim/i);
  assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(localStorage)),/data:image|私人板书|第二张/);
  assert.deepEqual(errors,[]);
  console.log(`PASS ${localOCR?"本机":"模拟"} OCR、PDF/Word/Markdown 导入、独立笔记、原文保护、选文批注、编辑、先修排序、刷新与 .md 文件核对`);
}catch(error){
  if(shots)await page.screenshot({path:resolve(shots,"failure.png"),fullPage:true});
  console.error({errors,url:page.url(),calls:calls.length});throw error;
}finally{await browser.close();}
