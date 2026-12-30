import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright-core";

// Run against an isolated build with fixture keys. No generation or API tests.
const base=new URL(process.env.WHYBOARD_URL);
assert.equal(base.hostname,"127.0.0.1");
const shots=process.env.WHYBOARD_SHOTS;
if(shots)await mkdir(shots,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",chromiumSandbox:true});
try{
  const context=await browser.newContext({baseURL:base.origin,reducedMotion:"reduce",viewport:{width:1320,height:920}});
  const errors=[];
  await context.route("**/*",route=>{
    const request=route.request(),url=new URL(request.url());
    if(url.origin===base.origin && (!url.pathname.startsWith("/api/") || url.pathname==="/api/tutor/settings" || url.pathname==="/api/tutor/settings/official"))return route.continue();
    if(request.method()==="POST")errors.push(url.pathname);
    return route.abort();
  });
  const page=await context.newPage(),learn=await context.newPage();
  page.on("pageerror",e=>errors.push(e.message));
  page.setDefaultTimeout(8000);learn.setDefaultTimeout(8000);
  const type=page.getByLabel("接入方式");
  const radio=name=>page.getByRole("radio",{name,exact:true});
  const click=name=>page.getByRole("button",{name,exact:true}).click();
  // Mirror the WebKit check in desktop/workbench/main.swift without triggering an update.
  const canRefresh=()=>page.evaluate(()=>{
    document.activeElement?.blur();
    return location.pathname==="/settings" && !document.querySelector(".wb-settings-form[data-edited=true],.wb-settings-form fieldset:disabled,.wb-settings-form :focus");
  });
  const shot=async name=>{
    await page.evaluate(()=>document.fonts.ready);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    if(shots)await page.screenshot({path:resolve(shots,name+".png"),animations:"disabled",fullPage:true});
  };
  await page.goto("/settings");await type.waitFor();
  assert.equal(await type.inputValue(),"basic");
  await radio("DeepSeek Flash").waitFor({state:"attached"});
  assert.match(await page.locator(".wb-plan").innerText(),/免登录/);
  assert.equal(await page.locator('.wb-plan input[type="password"],.wb-plan input[type="email"]').count(),0);
  assert.equal(await canRefresh(),true);
  assert.doesNotMatch(await page.locator(".wb-plan").innerText(),/DeepSeek 直连|xhyapi\.com|长篇材料建议分段提交|全站上限/);
  assert.ok(await radio("DeepSeek Flash").isChecked());
  assert.ok(await radio("GPT-6.2 Sol").isEnabled());
  assert.match(await radio("DeepSeek Flash").locator("..").innerText(),/每天 40 次/);
  assert.match(await radio("GPT-6.2 Sol").locator("..").innerText(),/每天 20 次/);
  await learn.goto("/learn");await learn.getByText("选择模型",{exact:true}).waitFor();
  await learn.getByLabel("学习问题",{exact:true}).fill("保留这道题");
  await type.selectOption("api");await page.getByLabel("供应商名称").fill("未保存的供应商");
  await page.getByLabel("API Key",{exact:true}).fill("draft-fixture");
  await type.selectOption("basic");await radio("GPT-6.2 Sol").check();
  await shot("official-choose");
  await click("使用 GPT-6.2 Sol");await learn.getByText("官方 · GPT-6.2 Sol").waitFor();
  assert.equal(await page.locator(".wb-settings-form").getAttribute("data-edited"),"true");
  assert.equal(await canRefresh(),false);
  await type.selectOption("api");await click("切回原连接");
  await page.getByLabel("供应商名称").waitFor();
  assert.equal(await page.getByLabel("供应商名称").inputValue(),"未保存的供应商");
  assert.equal(await page.getByLabel("API Key",{exact:true}).inputValue(),"draft-fixture");
  await type.selectOption("basic");await click("使用 DeepSeek Flash");
  await learn.getByText("官方 · DeepSeek Flash").waitFor();
  await page.reload();await page.getByText("正在使用 DeepSeek Flash").waitFor();
  assert.equal(await canRefresh(),true);
  await shot("official-deepseek");
  await radio("GPT-6.2 Sol").check();await click("切换到 GPT-6.2 Sol");
  await learn.getByText("官方 · GPT-6.2 Sol").waitFor();
  assert.equal(await learn.getByLabel("学习问题",{exact:true}).inputValue(),"保留这道题");
  await page.reload();await page.getByText("正在使用 GPT-6.2 Sol").waitFor();
  assert.equal(await canRefresh(),true);
  await radio("青墨").check();await page.setViewportSize({width:1024,height:768});await shot("official-gpt-dark");
  assert.deepEqual(errors,[]);console.log("PASS 官方模型切换、跨页同步、刷新恢复及草稿保护");
}finally{await browser.close();}
