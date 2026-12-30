import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";

const base=new URL(process.env.WHYBOARD_URL || "http://127.0.0.1:3188");
assert.ok(["localhost","127.0.0.1"].includes(base.hostname));
const shots=process.env.WHYBOARD_SHOTS;
if(shots)await mkdir(shots,{recursive:true});
const browser=await chromium.launch({headless:true,chromiumSandbox:true,
  executablePath:process.env.CHROME_PATH || (process.platform==="darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : undefined)});
const page=await browser.newPage({baseURL:base.origin,reducedMotion:"reduce"});
page.setDefaultTimeout(10000);
const calls=[],errors=[];
const release=Promise.withResolvers();
page.on("pageerror",err=>errors.push(err.message));
await page.route("**/*",async route=>{
  const req=route.request(),url=new URL(req.url());
  if(url.origin!==base.origin)return route.abort();
  if(url.pathname==="/api/tutor/settings")return route.fulfill({json:{configured:true,scope:"local",provider:"openai",model:"test-only"}});
  if(url.pathname==="/api/whyboard"){
    const input=req.postDataJSON();calls.push(input);
    const ids=input.lessons.map(item=>item.id);
    if(calls.length===1)await release.promise;
    if(calls.length===2)return route.fulfill({status:502,json:{message:"模型暂时不可用"}});
    const title=input.divide?"最小生成树":"Prim 为什么能选最轻边";
    const body="把已选顶点记作 $S$。只有一端在 $S$ 内的边才跨越这个割。";
    return route.fulfill({json:{kind:"book",title,parts:input.divide?[
      {title:"割的定义",body,ids:[ids[0]]},{title:"交换论证",body:"加入选中的边后，沿环移除另一条跨割边，权重不会增加。",ids}
    ]:[{title,body,ids}]}});
  }
  if(url.pathname.startsWith("/api/"))return route.abort();
  return route.continue();
});
const button=name=>page.getByRole("button",{name,exact:true});
const link=name=>page.getByRole("link",{name,exact:true});
const books=()=>page.evaluate(()=>JSON.parse(localStorage.getItem("whyboard:books:v1")));
async function capture(name,width=1280){
  await page.setViewportSize({width,height:830});
  await page.evaluate(async()=>{await document.fonts.ready;window.scrollTo({top:0,behavior:"instant"});await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));});
  if(shots)await page.screenshot({path:resolve(shots,name+".png"),fullPage:true,animations:"disabled"});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),name);
}
try{
  await page.goto("/library");
  const originals=await page.evaluate(()=>{
    const seed=[["割的性质","轻边是安全边。"],["Prim 算法","每次添加一个新顶点。"],["无关笔记","这段不能被发送。"]];
    seed.forEach(([title,text],i)=>localStorage.setItem("whyboard:teach:v1:"+i,JSON.stringify({id:String(i),text,title,updated:5-i,prompts:[]})));
    localStorage.setItem("whyboard:books:v1",JSON.stringify([{title:"原有教材",id:"original",includeWork:false,chapters:[{id:"first",title:"读图",items:["teach-0"]}]}]));
    return seed.map((_,i)=>localStorage.getItem("whyboard:teach:v1:"+i));
  });
  await page.reload();
  await page.locator(".bk-note-row").first().waitFor();
  await capture("book-index",375);
  assert.equal(await link("个人教材").count(),0);
  assert.equal(await page.locator(".bk-heading nav a").count(),2);
  await page.locator(".bk-note-row",{hasText:"原有教材"}).click();
  await page.getByText("轻边是安全边。",{exact:true}).waitFor();
  await link("全部笔记").click();await link("AI 整理笔记").click();
  const generate=button("生成笔记"),split=page.getByLabel("让 AI 划分章节"),paste=page.getByLabel("课程摘要或个人记录");
  await generate.waitFor();assert.ok(await generate.isDisabled());assert.ok(!await split.isChecked());
  assert.equal(await link("AI 整理笔记").getAttribute("aria-current"),"page");
  await page.getByLabel(/割的性质/).check();
  await page.getByLabel("筛选笔记和讲稿").fill("Prim");
  assert.ok(await page.getByLabel(/割的性质/).isChecked());
  await page.getByLabel(/Prim 算法/).check();
  await page.getByLabel("筛选笔记和讲稿").clear();
  await capture("book-mobile",375);await capture("book-compose");
  await paste.fill("解释相同边权的情况");
  await button("指定整理重点").click();await page.getByLabel("整理重点",{exact:true}).fill("请用交换论证");
  await capture("book-extras");
  assert.equal(calls.length,0);
  await Promise.all([page.waitForRequest("**/api/whyboard"),generate.click()]);
  await button("停止整理").click();release.resolve();
  await generate.click();await page.getByRole("alert").waitFor();
  assert.equal(await paste.inputValue(),"解释相同边权的情况");
  await generate.click();
  const save=button("保存为新笔记");await save.waitFor();
  assert.equal(calls.length,3);
  assert.ok(calls.every(c=>c.action==="composeBook" && !c.divide && c.focus==="请用交换论证" && c.lessons.length===3 && !/无关笔记|不能被发送|teach-/.test(JSON.stringify(c))));
  assert.equal((await books()).length,1);
  assert.equal(await page.locator(".bk-toc,.bk-chapter").count(),0);
  await page.locator(".bk-document .katex").first().waitFor();
  await button("编辑正文").click();
  await page.getByLabel("Markdown 正文",{exact:true}).fill("手动修订的说明，保留公式 $S$。");
  await button("预览").click();await save.click();await button("编辑笔记").waitFor();
  await page.reload();await page.getByText(/手动修订的说明/).first().waitFor();
  assert.equal((await books()).length,1);
  assert.ok(!JSON.stringify(await books()).includes("解释相同边权的情况"));
  await link("全部笔记").click();await link("AI 整理笔记").click();
  await paste.fill("关于割的定义与交换论证的零散笔记".repeat(2500));
  assert.ok(await generate.isDisabled());
  await page.getByLabel(/允许节选/).check();assert.ok(await generate.isEnabled());
  await paste.fill("关于割的定义与交换论证的零散笔记");
  await split.check();await generate.click();await save.waitFor();
  assert.equal(calls.at(-1).lessons.length,1);assert.equal(calls.at(-1).divide,true);
  await button("编辑正文").click();const text=page.getByLabel("Markdown 正文");await text.fill((await text.inputValue()).replace("交换论证","用环来交换边"));
  await button("预览").click();await capture("book-preview");await capture("book-preview-mobile",375);
  await save.click();await button("编辑笔记").waitFor();await page.reload();
  assert.equal(await page.locator(".bk-document h2").nth(1).innerText(),"用环来交换边");
  await button("编辑笔记").click();await page.getByLabel("笔记标题").fill("图论笔记");await button("保存修改").click();
  await page.reload();await page.locator(".bk-document h1",{hasText:"图论笔记"}).waitFor();
  assert.equal((await books()).length,1);
  await page.goto("/library?view=books");await page.waitForURL("**/library?view=organize");
  await page.getByLabel(/割的性质/).waitFor();
  assert.equal(await page.locator(".bk-list input:checked").count(),0);
  assert.deepEqual(await page.evaluate(()=>[0,1,2].map(i=>localStorage.getItem("whyboard:teach:v1:"+i))),originals);
  await page.evaluate(()=>localStorage.removeItem("whyboard:books:v1"));
  await page.reload();await generate.waitFor();
  assert.ok(await generate.isDisabled());
  await page.evaluate(()=>{
    for(let i=3;i<17;i++)localStorage.setItem("whyboard:teach:v1:"+i,JSON.stringify({id:String(i),text:"内容",title:"示例"+i,updated:1,prompts:[]}));
  });
  await page.reload();
  const items=page.locator(".bk-list input[type=checkbox]");
  for(let i=0;i<16;i++)await items.nth(i).check();
  assert.ok(await items.nth(16).isDisabled());
  await paste.fill("第十七份");
  assert.ok(await generate.isDisabled());
  await items.first().uncheck();assert.ok(await generate.isEnabled());
  await page.evaluate(()=>{
    for(let i=0;i<17;i++)localStorage.removeItem("whyboard:teach:v1:"+i);
  });
  await page.reload();await paste.waitFor();
  await paste.fill("只有课堂速记");assert.ok(await generate.isEnabled());
  assert.equal(calls.length,4);
  assert.deepEqual(errors,[]);
  console.log("PASS 逐篇选材、取消与重试、单篇及分章、预览编辑、来源隔离、刷新保存和旧教材兼容");
}catch(error){
  if(shots)await page.screenshot({path:resolve(shots,"book-error.png"),fullPage:true});
  console.error({errors,url:page.url()});throw error;
}finally{release.resolve();await browser.close();}
