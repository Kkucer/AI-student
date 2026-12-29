// No user tabs or desktop pixels. Chrome supplies the selection and a cropped PNG;
// native AX and interactive screencapture still require a separate permission test.
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"});
try {
  const context=await browser.newContext({viewport:{width:920,height:630}});
  const web=await context.newPage();
  const url="https://example.org/reading#section-3";
  await web.route("https://example.org/reading",route=>route.fulfill({contentType:"text/html; charset=utf-8",body:`<!doctype html>
    <title>阅读测试</title><style>p {width:640px;padding:25px;font:40px Arial;background:white;white-space:nowrap}</style>
    <p>Whyboard reading selection</p><p>WHYBOARD 2026 文字识别</p>`}));
  await web.goto(url);
  const paragraph=web.locator("p").first();
  const bounds=await paragraph.boundingBox();
  await web.mouse.move(bounds.x+12,bounds.y+bounds.height/2);
  await web.mouse.down();
  await web.mouse.move(bounds.x+bounds.width-5,bounds.y+bounds.height/2,{steps:15});
  await web.mouse.up();
  const quote=await web.evaluate(()=>getSelection().toString().trim());
  assert.equal(quote,"Whyboard reading selection");
  const png=await web.locator("p").last().screenshot();
  const recognized=execFileSync("../desktop/build/Smoke",["crop"],{input:png,encoding:"utf8"}).trim();
  assert.match(recognized,/WHYBOARD\s*2026/i);
  console.log("PASS isolated Chrome drag selection and cropped PNG → Vision:",recognized);

  const panel=await context.newPage();
  panel.setDefaultTimeout(5000);
  let data={documents:[]};const opened=[];
  await panel.exposeFunction("readerNative",msg=>{
    if(msg.action==="load")return {data,trusted:false,desktop:true,keys:3,port:3188};
    if(msg.action==="save")data=msg.data;
    else if(msg.action==="open")opened.push(msg.url);
    else assert(["return","document"].includes(msg.action),msg.action);
    return true;
  });
  await panel.addInitScript(()=>{window.webkit={messageHandlers:{reader:{postMessage:msg=>window.readerNative(msg)}}};});
  await panel.goto(pathToFileURL(resolve("../desktop/build/test/legacy-panel/index.html")).href);
  await panel.locator("nav button").first().waitFor();
  const source={title:await web.title(),url:web.url(),key:web.url()};
  const deliver=info=>panel.evaluate(value=>window.readerEvent("source",value),info);
  const record=async()=>{
    await panel.locator("#note").click();
    await panel.waitForFunction(()=>!document.querySelector("#note").disabled);
  };
  await deliver({...source,quote});await record();
  await deliver({...source,quote:recognized,image:png.toString("base64")});
  assert.equal(await panel.locator("#keep").isChecked(),false);
  await record();
  await panel.reload();await panel.locator('[data-tab="note"]').click();
  await panel.locator("[data-act=source]").first().click();await panel.locator("#reopen").click();
  assert.deepEqual(opened,[url]);
  const entries=data.documents.find(d=>d.key===url).entries;
  assert.deepEqual(entries.map(e=>e.quote),[quote,recognized]);
  assert(!entries.some(e=>e.image));
  await deliver({title:source.title,quote:"地址不明确的另一份资料",key:"",url:""});
  await panel.locator("dialog[open] #create").waitFor();
  await panel.locator("#create").click();await record();
  assert.equal(data.documents.find(d=>d.key===url).entries.length,2);
  await panel.evaluate(()=>window.readerEvent("missing",{trusted:false}));
  await panel.locator("dialog[open] [data-doc]").first().click();
  assert(await panel.locator("#selection").isVisible());
  console.log("PASS panel bridge simulation: URL anchor, no implicit image save, same-title confirmation and permission fallback");
} finally {await browser.close();}
