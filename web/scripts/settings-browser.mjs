import assert from "node:assert/strict";
import { chooseTheme } from "./choose-theme.mjs";
import { createServer } from "node:http";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { guideFixture } from "./guide-fixture.mjs";

// No saved credentials or remote providers. A temporary gateway
// exercises Next's actual cookies, settings, connection test and learning endpoints.
const base=new URL(process.env.WHYBOARD_URL ?? "http://127.0.0.1:3188");
assert.ok(["127.0.0.1","localhost","[::1]"].includes(base.hostname));
const shots=process.env.WHYBOARD_SHOTS;
if(shots) await mkdir(shots,{recursive:true});
const calls=[];
const key="isolated-settings-test-123";
let providerFailure=0;
let malformedCheck=false;
let interruptLesson=false;
let badGuide=false;
const gateway=createServer(async (req,res)=>{
  if (req.method==="GET") {
    calls.push({path:req.url,auth:req.headers.authorization});
    if (req.url==="/gateway/v1/manual/models") {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200,{"content-type":"application/json"});
    res.end(JSON.stringify({data:[{id:"organization/model-v3:free"},{id:"organization/another-model"},{id:key}]}));
    return;
  }
  let body="";
  for await (const chunk of req) body+=chunk;
  const payload=JSON.parse(body);
  const chat=req.url.endsWith("/chat/completions");
  const messages=req.url.endsWith("/messages");
  const instruction=chat ? payload.messages[0].content : messages ? payload.system : payload.instructions;
  const input=JSON.parse(chat ? payload.messages[1].content : messages ? payload.messages[0].content : payload.input[0].content[0].text);
  calls.push({path:req.url,auth:req.headers.authorization,apiKey:req.headers["x-api-key"],payload,input,instruction});
  if (providerFailure) {
    res.writeHead(providerFailure,{"content-type":"application/json"});
    res.end(JSON.stringify({error:key}));
    return;
  }
  const guide=instruction.includes("为本次讲解设计一次简短的回想和应用");
  if (chat && ((interruptLesson && !guide) || (badGuide && guide))) {
    if (guide) badGuide=false;
    else interruptLesson=false;
    res.writeHead(200,{"content-type":"application/json"});
    res.end(JSON.stringify({choices:[{message:{content:guide ? '{"entry":"read"}' : '{"kind":'},finish_reason:guide?"stop":"length"}]}));
    return;
  }
  const value=input.check==="connection" ? (malformedCheck ? {} : {ok:true}) :
    input.current && input.candidates ? {connections:[],...(instruction.includes("辅助信息") ?
      {subject:"数学",prerequisites:[],links:["平方公式"],suggestions:["为什么有两项？"]} : {})} : {
    ...(guide ? guideFixture() : {pages:["quiz","concept"],kind:"concept",title:"完全平方公式",subject:"数学",message:"乘积中有两个交叉项。",
      prerequisites:[],steps:[],answer:"",links:["平方公式"],suggestions:["为什么有两项？"],
      sections:[{title:"定义",body:"两个相同因式的乘积是平方。"},{title:"展开",body:"利用分配律展开两个括号。"}]}),
  };
  const text=JSON.stringify(value);
  res.writeHead(200,{"content-type":"application/json"});
  res.end(JSON.stringify(chat ? {choices:[{message:{role:"assistant",content:text},finish_reason:"stop"}]}
    : messages ? {stop_reason:"end_turn",content:[{type:"text",text}]}
    : {status:"completed",output:[{content:[{type:"output_text",text}]}]}));
});
await new Promise(resolve=>gateway.listen(0,"127.0.0.1",resolve));
const address="http://127.0.0.1:"+gateway.address().port+"/gateway/v1";
let browser;
try {
  browser=await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.CHROME_PATH ||
    (process.platform==="darwin"?"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome":undefined)});
  const context=await browser.newContext({baseURL:base.origin,viewport:{width:1320,height:940},reducedMotion:"reduce"});
  const page=await context.newPage();
  page.setDefaultTimeout(9000);
  const errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  await page.route("**/*",route=>new URL(route.request().url()).origin===base.origin ? route.continue() : route.abort());
  const button=name=>page.getByRole("button",{name,exact:true});
  const field=name=>name==="接口格式" ? page.getByRole("combobox",{name:"接口格式",exact:true}) : page.getByLabel(name,{exact:true});
  const settings=async()=>{
    const response=await page.request.get("/api/tutor/settings");
    const value=await response.json();
    assert.equal(value.scope,"local");
    assert.ok(!JSON.stringify(value).includes(key));
    return value;
  };
  async function assertNoPersonal(){
    const current = await settings();
    assert.ok(!current.configured || current.shared);
  }
  async function capture(name,width,height){
    await page.setViewportSize({width,height});
    await page.evaluate(async()=>{
      window.scrollTo({top:0,behavior:"instant"});
      await document.fonts.ready;
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    });
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1 &&
      [...document.querySelectorAll('input,select,.wb-settings-form button')].every(el=>el.getBoundingClientRect().right<=innerWidth)));
    if(shots)await page.screenshot({path:resolve(shots,name+".png"),animations:"disabled",fullPage:true});
  }
  await page.goto("/settings");
  await assertNoPersonal();
  await field("供应商名称").waitFor();
  assert.equal(await field("供应商名称").isEnabled(),true);
  await page.emulateMedia({reducedMotion:"no-preference"});
  assert.equal(await page.getByRole("switch").count(),1,"普通浏览器不提供桌面进程控制");
  assert.equal(await page.getByRole("radio").count(),8);
  const pause=page.getByRole("switch",{name:"暂停动画"});
  await pause.check();
  const papers=new Set();
  const selectedColours=new Set();
  const learn=await context.newPage();
  await learn.route("**/api/tutor/settings",route=>route.fulfill({json:{configured:true,scope:"local",provider:"openai",model:"test"}}));
  await learn.goto("/learn");
  await learn.locator('.wb-status-dot[data-active="true"]').waitFor();
  await learn.getByLabel("学习问题",{exact:true}).fill("为什么会出现两个交叉项？");
  const modes=learn.getByRole("group",{name:"学习模式"});
  const direct=modes.getByRole("button",{name:"直接讲解"});
  const teach=modes.getByRole("button",{name:"我给 AI 讲"});
  const more=modes.locator(".wf-more");
  const backgroundOpacity=target=>target.locator('.wb-atmosphere').evaluate(el=>getComputedStyle(el,'::after').opacity);
  const entryOpacities=new Set();
  async function checkColour(element,expected,property="backgroundColor") {
    const [actual,wanted]=await element.evaluate((el,{expected,property})=>{
      const probe=document.createElement("span");
      probe.style.backgroundColor=expected;
      document.body.append(probe);
      const result=[getComputedStyle(el)[property],getComputedStyle(probe).backgroundColor];
      probe.remove();
      return result;
    },{expected,property});
    assert.equal(actual,wanted,`${element} ${property}: ${actual} ≠ ${expected} (${wanted})`);
    return actual;
  }
  for(const [name,width] of [["青墨",1440],["暖纸",1024],["松林",768],["晴空",390],["暮霞",320],["薄荷",720],["夜雨",1280],["新年",1320]]) {
    const option=page.getByRole("radio",{name,exact:true});
    await option.check();
    const id=await option.inputValue();
    const colours=await page.evaluate(()=>{
      const root=getComputedStyle(document.documentElement),sample=getComputedStyle(document.querySelector("[name=theme]:checked + .wb-swatch"));
      return [root,sample].map(style=>["--paper","--scene-text","--scene-action"].map(key=>style.getPropertyValue(key).trim()));
    });
    assert.deepEqual(colours[0],colours[1]);papers.add(colours[0][0]);
    await capture(`preferences-${id}`,width,884);
    await learn.waitForFunction(id=>document.documentElement.dataset.palette===id,id);
    await checkColour(learn.locator('.wb-status-dot[data-active="true"]'),id==="newyear" ? "#80551e" : "var(--scene-accent)");
    const contrast=await learn.evaluate(()=>{
      const sample=document.createElement("div");
      sample.className="wb-form-feedback success";
      document.body.append(sample);
      const ctx=document.createElement("canvas").getContext("2d");
      function luminance(color){
        ctx.fillStyle=color;ctx.fillRect(0,0,1,1);
        const [r,g,b]=Array.from(ctx.getImageData(0,0,1,1).data,n=>n/255).map(c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4);
        return .2126*r+.7152*g+.0722*b;
      }
      const style=getComputedStyle(sample),a=luminance(style.color),b=luminance(style.backgroundColor);
      sample.remove();return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
    });
    assert.ok(contrast>=4.5,`${name} 成功提示对比度为 ${contrast}`);
    entryOpacities.add(await backgroundOpacity(learn));
    if(id==="newyear") {
      await learn.locator('.wb-newyear .ny-dragon').waitFor();
      assert.equal(await learn.locator('.ny-lamp,.ny-firework,.ny-sparks').count(),0);
      assert.equal(await learn.evaluate(()=>document.documentElement.dataset.theme),'light');
      await learn.locator('.ny-snow i').first().waitFor();
      assert.ok(await learn.locator('.ny-snow i').first().evaluate(el=>el.offsetTop>0),"暂停后保留静态雪景");
      assert.equal(await learn.locator('.wb-newyear').evaluate(el=>el.getAnimations({subtree:true}).length),0);
    } else assert.equal(await learn.locator('.wb-newyear').count(),0);
    if(id==="rain") {
      assert.notEqual(await learn.locator('.wb-composer').evaluate(el=>getComputedStyle(el).borderColor),"rgba(0, 0, 0, 0)");
      await learn.locator('.wb-rain .rain-near').waitFor();
      assert.equal(await learn.locator('.wb-rain').evaluate(el=>el.getAnimations({subtree:true}).length),0);
      assert.ok(await learn.locator('.formula-layers').isHidden());
      assert.match(await learn.locator('.formula-light').evaluate(el=>getComputedStyle(el).backgroundImage),/rain-lake\.webp/);
      await pause.uncheck();
      await page.waitForFunction(()=>document.querySelector('.rain-far').getAnimations().some(a=>a.playState==='running'));
      await page.emulateMedia({reducedMotion:'reduce'});
      await page.waitForFunction(()=>document.querySelector('.wb-rain').getAnimations({subtree:true}).length===0);
      await pause.check();
      await page.emulateMedia({reducedMotion:'no-preference'});
    } else assert.equal(await learn.locator('.wb-rain').count(),0);
    await learn.mouse.move(0,0);
    selectedColours.add(await checkColour(direct,"var(--mode-selected)"));
    await checkColour(direct,"transparent","borderColor");
    await checkColour(direct,"var(--ink)","color");
    await checkColour(modes,"color-mix(in srgb,var(--paper) 76%,transparent)");
    const send=learn.locator(".wb-send");
    await checkColour(send,colours[1][2]);
    if(shots)await learn.screenshot({path:resolve(shots,`learn-${id}.png`)});
    await send.hover();
    await checkColour(send,"var(--scene-action-hover)");
    await direct.hover();
    await learn.mouse.down();
    await checkColour(direct,"var(--mode-selected)");
    await learn.mouse.up();
    await teach.click();
    await learn.locator(id==="newyear" ? '.ny-snow' : id==="rain" ? '.rain-lake' : '.formula-layers').waitFor();
    if(id==="newyear" && shots)await learn.screenshot({path:resolve(shots,'teach-newyear.png')});
    await checkColour(teach,"var(--mode-selected)");
    await checkColour(teach,"transparent","borderColor");
    await direct.click();
    await more.hover();
    await checkColour(more,"var(--scene-hover)");
    await more.click();
    await checkColour(modes.locator(".wf-other"),"light-dark(var(--paper),var(--scene-surface))");
    await modes.locator(".wf-custom").hover();
    await checkColour(modes.locator(".wf-custom"),"var(--scene-hover)");
    if(shots)await learn.screenshot({path:resolve(shots,`menu-${id}.png`)});
    await modes.getByRole("button",{name:"智能引导"}).click();
    await checkColour(more,"var(--mode-selected)");
    await checkColour(more,"transparent","borderColor");
    await more.click();
    await checkColour(modes.locator('.wf-other'),"var(--line)","borderColor");
    await checkColour(modes.locator('.wf-other [aria-pressed=true]'),"light-dark(transparent,var(--scene-edge))","borderColor");
    await checkColour(modes.locator('.wf-other [aria-pressed=true]'),"var(--mode-selected)");
    await direct.click();
  }
  await learn.reload();
  await checkColour(direct,"var(--mode-selected)");
  await learn.locator('.ny-dragon').waitFor();
  assert.equal(entryOpacities.size,1,"各主题使用相同的学习页背景遮罩");
  for(const route of ['library','map','review','exam','settings']) {
    await learn.goto('/'+route);
    for(const layer of ['.ny-dragon','.ny-hills','.ny-snow']) await learn.locator(layer).waitFor();
    assert.ok(entryOpacities.has(await backgroundOpacity(learn)),`${route} 应沿用内页背景遮罩`);
    if(shots)await learn.screenshot({path:resolve(shots,`${route}-newyear.png`)});
  }
  await learn.close();
  assert.equal(selectedColours.size,8,"八个主题的学习模式选中背景应各自跟随主题");
  assert.equal(papers.size,8);
  await page.reload();
  await field("供应商名称").waitFor();
  assert.ok(await page.getByRole("radio",{name:"新年"}).isChecked() && await pause.isChecked());
  await pause.uncheck();
  await page.waitForFunction(()=>document.querySelector('.ny-snow i').getAnimations().some(a=>a.animationName==='ny-snowfall' && a.playState==='running'));
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.waitForFunction(()=>document.querySelector('.wb-newyear').getAnimations({subtree:true}).length===0);
  assert.ok(await page.locator('.ny-snow i').first().evaluate(el=>el.offsetTop>0));
  await pause.check();
  await page.emulateMedia({reducedMotion:"no-preference"});
  const drift=()=>page.locator(".formula-glyph").first().evaluate(el=>el.style.transform);
  const still=await drift();
  await chooseTheme(page,"青墨");
  await page.locator('.wb-newyear').waitFor({state:'detached'});
  assert.equal(await drift(),still,"跨标签切换主题时，背景仍应暂停");
  await pause.uncheck();
  await page.waitForFunction(before=>document.querySelector(".formula-glyph").style.transform!==before,still);
  await page.emulateMedia({reducedMotion:"reduce"});
  await capture("settings-writable",1320,940);
  // Reproduce the screenshot with synthetic credentials. Never contact the live gateway.
  await field("接口格式").selectOption("chat");
  await field("API 地址").fill("https://api.lmuai.ai");
  await field("API Key").fill(key);
  await field("供应商名称").fill("灵眸");
  await field("模型 ID").fill("gemini-4-hydrogen");
  assert.equal(await field("API Key").inputValue(),key);
  assert.equal(await page.locator(".wb-endpoint code").textContent(),"https://api.lmuai.ai/v1/chat/completions");
  await page.getByText(/已补齐 \/v1/).waitFor();
  await capture("settings-lmuai",1230,920);
  await field("API 地址").fill("https://api.lmuai.ai/v1/chat/completions/");
  assert.equal(await page.locator(".wb-endpoint code").textContent(),"https://api.lmuai.ai/v1/chat/completions");
  await field("接口格式").selectOption("responses");
  await field("接口格式").selectOption("chat");
  assert.equal(await field("API Key").inputValue(),key);
  assert.equal(await field("模型 ID").inputValue(),"gemini-4-hydrogen");
  await button("DeepSeek").click();
  assert.equal(await field("API Key").inputValue(),key);
  await page.getByRole("checkbox",{name:/允许在新地址/}).waitFor();
  await field("API Key").fill("");
  assert.equal(await field("供应商名称").inputValue(),"DeepSeek");
  assert.equal(await field("模型 ID").inputValue(),"deepseek-flash");
  assert.equal(await field("接口格式").inputValue(),"responses");
  await field("API Key").fill(key);
  // Reproduce a lost local service, then retry against Next with the same input.
  await page.route("**/api/tutor/settings",route=>route.abort("connectionrefused"),{times:1});
  await button("保存连接").click();
  await page.getByRole("alert").filter({hasText:"启动.command"}).waitFor();
  assert.equal(await field("API Key").inputValue(),key);
  await assertNoPersonal();
  await page.route("**/api/tutor/settings",route=>route.fulfill({status:503,contentType:"text/html",body:"<html>offline</html>"}),{times:1});
  await button("保存连接").click();
  await page.getByRole("alert").filter({hasText:"设置服务没有返回有效结果"}).waitFor();
  assert.equal(await field("API Key").inputValue(),key);
  // A stalled settings request must be cancellable, and the key must still be editable after timeout.
  await page.evaluate(()=>{
    const native=window.setTimeout;
    window.setTimeout=(fn,ms,...args)=>native(fn,ms===12000 ? 80 : ms,...args);
  });
  await page.route("**/api/tutor/settings",async route=>{
    await new Promise(resolve=>setTimeout(resolve,220));
    await route.abort().catch(()=>{});
  },{times:1});
  await button("保存连接").click();
  await page.getByRole("alert").filter({hasText:"设置服务响应超时"}).waitFor();
  assert.equal(await field("API Key").inputValue(),key);
  await page.reload();
  await button("DeepSeek").click();
  await field("API Key").fill(key);
  // A successful PUT is insufficient if a blocked cookie prevents subsequent requests.
  await page.route("**/api/tutor/settings",route=>route.fulfill({json:{scope:"local",configured:true,provider:"deepseek",model:"deepseek-flash"}}),{times:1});
  await button("保存连接").click();
  await page.getByRole("alert").filter({hasText:"Cookie"}).waitFor();
  assert.equal(await field("API Key").inputValue(),key);
  await button("保存连接").click();
  await page.getByRole("status").filter({hasText:/连接已保存/}).waitFor();
  assert.equal((await settings()).provider,"deepseek");
  assert.equal(await field("API Key").inputValue(),"");
  await page.reload();
  await field("供应商名称").waitFor();
  assert.equal(await field("模型 ID").inputValue(),"deepseek-flash");
  await button("移除个人连接").click();
  await page.getByRole("status").filter({hasText:/连接已移除/}).waitFor();
  await button("DeepSeek").click();
  await field("供应商名称").fill("自定义供应商");
  await field("模型 ID").fill("");
  await field("API 地址").fill(address+"/chat/completions/");
  assert.equal(await field("接口格式").inputValue(),"chat");
  await field("API Key").fill(key);
  await button("获取模型").click();
  const picker=page.getByRole("combobox",{name:"可用模型",exact:true});
  await picker.waitFor();
  assert.equal(calls[0].path,"/gateway/v1/models");
  assert.equal(calls[0].auth,"Bearer "+key);
  assert.equal(await picker.locator("option").count(),3);
  await picker.selectOption("organization/model-v3:free");
  assert.equal(await picker.inputValue(),"organization/model-v3:free");
  assert.equal(await field("模型 ID").inputValue(),"organization/model-v3:free");
  await field("供应商名称").fill("改个名字");
  await field("API 地址").fill(address);
  assert.equal(await picker.locator("option").count(),3);
  await field("供应商名称").fill("自定义供应商");
  assert.equal(await field("API Key").inputValue(),key);
  assert.equal(await field("模型 ID").inputValue(),"organization/model-v3:free");
  providerFailure=404;
  await button("测试连接").click();
  await page.getByRole("alert").filter({hasText:/模型测试失败.*404/}).waitFor();
  await page.getByText(/已获取 2 个模型/).waitFor();
  assert.equal(await field("API Key").inputValue(),key);
  await capture("settings-list-ok-test-404",390,844);
  providerFailure=0;
  malformedCheck=true;
  const beforeMalformed=calls.length;
  await button("测试连接").click();
  await page.getByRole("alert").filter({hasText:/服务商已响应.*回复的格式/}).waitFor();
  assert.equal(calls.length,beforeMalformed+2);
  assert.equal(await picker.inputValue(),"organization/model-v3:free");
  assert.equal(await field("API Key").inputValue(),key);
  malformedCheck=false;
  await button("测试连接").click();
  await page.getByText(/连接测试通过/).waitFor();
  await assertNoPersonal();
  assert.equal(calls.at(-1).path,"/gateway/v1/chat/completions");
  assert.equal(calls.at(-1).auth,"Bearer "+key);
  await button("保存连接").click();
  await page.getByRole("status").filter({hasText:/连接已保存/}).waitFor();
  assert.equal(await field("API Key").inputValue(),"");
  const saved=await settings();
  assert.equal(saved.providerName,"自定义供应商");
  assert.equal(saved.baseUrl,address);
  assert.equal(saved.model,"organization/model-v3:free");
  for (const [status,feedback] of [[401,"未授权"],[402,"余额或额度不足"],[429,"限制了调用频率"]]) {
    providerFailure=status;
    await button("测试连接").click();
    const problem=page.getByRole("alert").filter({hasText:feedback});
    await problem.waitFor();
    assert.ok(!(await problem.innerText()).includes(key));
    assert.equal((await settings()).configured,true);
    assert.equal(await field("API Key").inputValue(),"");
  }
  providerFailure=0;
  await page.reload();
  await field("供应商名称").waitFor();
  assert.equal(await field("供应商名称").inputValue(),saved.providerName);
  assert.equal(await field("模型 ID").inputValue(),saved.model);
  assert.equal(await field("API 地址").inputValue(),address);
  assert.equal(await field("API Key").inputValue(),"");
  await capture("settings-custom",1320,940);
  await capture("settings-custom-mobile",390,844);
  await button("获取模型").click();
  await picker.waitFor();
  await capture("settings-small",320,680);
  await field("模型 ID").fill("organization/another-model");
  await button("保存连接").click();
  await page.getByRole("status").filter({hasText:/连接已保存/}).waitFor();
  await page.goto("/learn");
  await page.getByRole("link",{name:saved.providerName,exact:true}).waitFor();
  await button("更多方式").click();
  await button("智能引导").click();
  await page.getByLabel("学习问题",{exact:true}).fill("我想学完全平方公式");
  providerFailure=402;
  await button("开始学习").click();
  await page.getByRole("alert").filter({hasText:"余额或额度不足"}).waitFor();
  assert.equal(await page.getByLabel("学习问题",{exact:true}).inputValue(),"我想学完全平方公式");
  assert.ok(!(await page.locator("body").innerText()).includes(key));
  providerFailure=0;
  const beforeRecovery=calls.length;
  interruptLesson=true;
  badGuide=true;
  await button("开始学习").click();
  await page.locator(".wg-quiz").waitFor();
  await chooseTheme(page,"夜雨");
  await page.locator('.rain-lake').waitFor();
  if(shots)await page.screenshot({path:resolve(shots,'guide-rain.png')});
  await chooseTheme(page,"新年");
  await page.locator('.ny-snow').waitFor();
  if(shots)await page.screenshot({path:resolve(shots,'guide-newyear.png')});
  const firstStudyCall=calls.filter(call=>call.input?.question==="我想学完全平方公式").at(-1);
  const recovered=calls.slice(beforeRecovery).filter(call=>call.input?.question==="我想学完全平方公式");
  assert.equal(recovered.length,4);
  assert.ok(recovered[1].payload.max_tokens>recovered[0].payload.max_tokens);
  assert.match(recovered[1].instruction,/被截断/);
  assert.match(recovered[3].instruction,/格式核对/);
  assert.ok(firstStudyCall);
  assert.equal(firstStudyCall.payload.model,"organization/another-model");
  assert.equal(firstStudyCall.path,"/gateway/v1/chat/completions");
  assert.equal(calls.at(-1).path,"/gateway/v1/chat/completions");
  assert.ok(await page.evaluate(()=>!JSON.stringify(localStorage).includes("isolated-settings-test")));
  await page.goto("/settings");
  for(const protocol of ["messages","responses"]){
    await field("接口格式").selectOption(protocol);
    if(protocol==="messages"){
      await button("测试连接").click();
      await page.getByRole("alert").filter({hasText:/API Key/}).waitFor();
      await field("API Key").fill(key);
    }
    assert.equal(await field("API Key").inputValue(),key);
    await button("测试连接").click();
    await page.getByText(/连接测试通过/).waitFor();
    const call=calls.at(-1);
    assert.equal(call.path,"/gateway/v1/"+protocol);
    assert.equal(protocol==="messages"?call.apiKey:call.auth,protocol==="messages"?key:"Bearer "+key);
  }
  assert.equal((await settings()).protocol,"chat");
  await field("接口格式").selectOption("chat");
  const beforeChange=calls.length;
  await field("API 地址").fill(address+"/other");
  for(const operation of ["获取模型","测试连接","保存连接"]) {
    await button(operation).click();
    await page.getByRole("alert").filter({hasText:/地址已更换/}).waitFor();
  }
  assert.equal(calls.length,beforeChange);
  assert.equal(await field("API Key").inputValue(),key);
  const confirm=page.getByRole("checkbox",{name:/允许在新地址/});
  await confirm.check();
  await capture("settings-key-change",320,760);
  assert.equal((await settings()).baseUrl,address);
  await field("API 地址").fill(address+"/manual");
  assert.equal(await confirm.isChecked(),false);
  await field("模型 ID").fill("gateway/custom-model");
  await confirm.check();
  await button("获取模型").click();
  await page.getByRole("alert").filter({hasText:/直接填写模型 ID/}).waitFor();
  assert.equal(await field("模型 ID").inputValue(),"gateway/custom-model");
  await button("保存连接").click();
  await page.getByRole("status").filter({hasText:/连接已保存/}).waitFor();
  const manual=await settings();
  assert.equal(manual.baseUrl,address+"/manual");
  assert.equal(manual.model,"gateway/custom-model");
  await page.evaluate(()=>localStorage.clear());
  await page.goto("/learn");
  await page.getByRole("link",{name:manual.providerName,exact:true}).waitFor();
  // Clearing storage above restores the direct-reading default.
  await button("更多方式").click();
  await button("智能引导").click();
  await page.getByLabel("学习问题",{exact:true}).fill("我想学完全平方公式");
  await button("开始学习").click();
  await page.locator(".wg-quiz").waitFor();
  const manualStudyCall=calls.filter(call=>call.input?.question==="我想学完全平方公式").at(-1);
  assert.ok(manualStudyCall);
  assert.equal(manualStudyCall.path,"/gateway/v1/manual/chat/completions");
  assert.equal(manualStudyCall.payload.model,"gateway/custom-model");
  await page.goto("/settings");
  await button("移除个人连接").click();
  await page.getByRole("status").filter({hasText:/连接已移除/}).waitFor();
  await assertNoPersonal();
  assert.deepEqual(errors,[]);
  console.log("设置表单、灵眸路径、三种协议、跨地址授权、列表成功后对话 404、截断与格式自动恢复均通过。");
} finally {
  await browser?.close();
  gateway.close();
}
