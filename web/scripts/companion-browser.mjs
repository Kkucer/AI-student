import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { mkdir } from "node:fs/promises";

const base=new URL(process.env.WHYBOARD_URL||"http://127.0.0.1:3188");
assert.equal(base.hostname,"127.0.0.1");
const out=resolve("../desktop/build/test");
await mkdir(out,{recursive:true});
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"});
const link=spawn("../desktop/build/Smoke",["link",base.port],{stdio:["pipe","pipe","inherit"]});
const lines=createInterface({input:link.stdout})[Symbol.asyncIterator]();
async function next(){
  const timer=setTimeout(()=>link.kill(),20000);
  try{const line=await lines.next();assert(!line.done,"Swift link disconnected");return JSON.parse(line.value);}
  finally{clearTimeout(timer);}
}
let last=Promise.resolve();
function call(payload){
  return last=last.then(async()=>{
    link.stdin.write(JSON.stringify(payload)+"\n");
    const {value,error}=await next();assert.equal(error,"");return value;
  });
}
const btn=(page,name)=>page.getByRole("button",{name,exact:true});
const click=(page,name)=>btn(page,name).click();
try{
  const context=await browser.newContext({baseURL:base.origin,reducedMotion:"reduce",viewport:{width:1220,height:860}});
  const requests=[],errors=[];
  context.on("weberror",event=>errors.push(event.error().message));
  await context.route("**/api/whyboard",route=>{
    const body=route.request().postDataJSON();requests.push(body);
    return route.fulfill({json:body.mode==="organize"?{kind:"readingOutline",title:"缩放点积注意力",subject:"计算机",concepts:["标准差","方差"]}:{kind:"answer",message:`模拟 ${body.mode}：点积的标准差。`}});
  });
  const pair=await context.newPage();pair.setDefaultTimeout(9000);
  const first=await next();assert.equal(first.connected,false);
  const {url}=await next();assert.equal(new URL(url).origin,base.origin);
  await pair.goto(url);await pair.waitForLoadState("networkidle");
  await pair.screenshot({path:`${out}/pair.png`});
  await click(pair,"允许本次连接");
  await pair.getByText("已连接桌面伴读").waitFor();assert.equal((await next()).connected,true);
  console.log("PASS real Swift WebSocket + browser approval");
  let store={documents:[]},online=false;
  const panel=await context.newPage();panel.setDefaultTimeout(5000);
  await panel.setViewportSize({width:406,height:730});
  await panel.exposeFunction("readerNative",async msg=>{
    if(msg.action==="load")return {data:store,port:3188,trusted:true,keys:3};
    if(msg.action==="save")store=msg.data;
    if(msg.action==="request"){assert(online);return call(msg.payload);}
    return true;
  });
  await panel.addInitScript(()=>{window.webkit={messageHandlers:{reader:{postMessage:msg=>window.readerNative(msg)}}};});
  await panel.goto(pathToFileURL(resolve("../desktop/build/test/legacy-panel/index.html")).href);
  const event=(name,info)=>panel.evaluate(([name,info])=>window.readerEvent(name,info),[name,info]);
  const source={title:"Attention Is All You Need",key:"file:///test.pdf",url:"file:///test.pdf",quote:"QKᵀ / √dₖ",loc:"第 4 页"};
  const fields=["为什么除以 √dₖ？","有什么直观解释？","代码中的维度如何取？","我的理解：方差和标准差不同。"];
  await btn(panel,"对话").waitFor();
  for(const [index,text] of fields.entries()){
    await event("source",source);await panel.locator("#draft").fill(text);
    if(index===0)await panel.screenshot({path:`${out}/panel.png`});
    await click(panel,index===3?"写笔记":"记下问题");
    await panel.waitForFunction(()=>!document.querySelector("#record").disabled && !document.querySelector("#note").disabled);
  }
  await panel.reload();await click(panel,"问题 3");
  const article=text=>panel.locator("article").filter({hasText:text});
  await click(article(fields[0]),"查看问题");await panel.locator("#answer").fill("自己答：控制标准差。");
  await click(panel,"保存草稿");await click(panel,"关闭");
  assert.equal(requests.length,0);
  await event("source",{title:source.title,key:"https://example.org/feishu/another",url:"https://example.org/feishu/another"});
  assert.equal(await panel.locator("article").count(),0);
  await event("source",{...source,quote:""});await click(panel,"问题 3");
  console.log("PASS offline 3 questions + 1 note, personal draft, restart and same-title isolation; zero model requests");
  online=true;await event("connection",{connected:true});
  await click(article(fields[1]),"查看问题");await click(panel,"请 AI 解释");
  await panel.getByText(/模拟 explain/).waitFor();await click(panel,"关闭");
  await click(panel,"用 Whyboard 整理");
  for(const i of [0,2])await panel.locator(`[data-clip="${i}"]`).check();
  await click(panel,"生成笔记草稿");await btn(panel,"保存到主题笔记").waitFor({timeout:2500}).catch(async error=>{console.error(await panel.locator("dialog").innerText(),errors);throw error;});
  assert.equal(requests.at(-1).selections.length,2);
  assert(!JSON.stringify(requests.at(-1)).includes(fields[1]));assert(!JSON.stringify(requests.at(-1)).includes("file:///"));
  assert.equal(await panel.locator("#graph").isChecked(),false);
  await click(panel,"保存到主题笔记");await panel.locator("dialog").waitFor({state:"hidden"});
  const read=()=>pair.evaluate(()=>JSON.parse(localStorage.getItem("whyboard:companion:v1")));
  const initial=await read();assert.equal(Object.keys(initial.daily).length,0);assert.equal(initial.notes[0].ids.length,2);
  const saved=store.documents.find(d=>d.key===source.key).entries;
  assert.equal(saved[2].answer+saved[2].ai,"");assert.equal(saved[1].resolved,false);
  const web=await context.newPage();web.setDefaultTimeout(9000);
  await web.goto("/library");await web.getByText("缩放点积注意力",{exact:true}).first().click();
  await web.locator(".bk-document").waitFor();
  assert((await web.locator(".bk-document").innerText()).includes("第 4 页"));
  await web.screenshot({path:`${out}/notes.png`});
  console.log("PASS AI explanation separate; only two selected records in editable outline + real library; no automatic review");
  await click(article(fields[2]),"每日复习");await click(panel,"加入每日复习");
  await panel.locator("dialog").waitFor({state:"hidden"});
  assert.deepEqual(Object.keys((await read()).daily),[saved[2].id]);
  await web.goto("/map?view=review");await web.locator(".rv-queue li button").filter({hasText:"缩放点积注意力"}).click();
  const review=web.locator(".reading-review");await review.waitFor();
  const body=await review.innerText();assert(body.includes(fields[2])&&!body.includes(fields[0])&&!body.includes(fields[1]));
  await web.screenshot({path:`${out}/review.png`});
  await click(review,"跳过");await click(review,"重新查看");await review.locator("textarea").fill("复习草稿");await click(review,"保存解答");
  await click(review,"从每日复习移除");await review.waitFor({state:"hidden"});
  const final=await read();assert.equal(Object.keys(final.daily).length,0);assert.deepEqual(final.notes,initial.notes);
  assert.equal(final.reflections[saved[2].id].answer,"复习草稿");
  assert.equal(await pair.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith("whyboard:memory:v1:event:")).length),0);
  console.log("PASS only explicitly selected unanswered question in daily review; skip, answer, unlink, note retained; no memory/exam events");
  const payload={op:"save",title:initial.notes[0].title,subject:"计算机",concepts:"标准差",records:Object.values(initial.clips),graph:true};
  await call(payload);await call(payload);assert.equal((await read()).notes[0].ids.length,2);
  await web.goto("/library");await web.locator(".bk-note-row").filter({hasText:payload.title}).click();
  await web.getByText("复习这个知识点").waitFor();
  await web.locator(".reading-review input").first().check();
  const chosen=await read();assert.equal(Object.keys(chosen.daily).length,1);
  await web.locator(".reading-review input").first().uncheck();
  await web.setViewportSize({width:390,height:844});await web.screenshot({path:`${out}/mobile.png`});
  assert(await web.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await click(pair,"断开连接");assert.equal((await next()).connected,false);
  assert.deepEqual(errors,[]);console.log("PASS graph opt-in, repeated save dedup, note review controls, mobile layout, disconnect; no browser errors");
}finally{link.kill();await browser.close();}
