import assert from "node:assert/strict";
import {createServer} from "node:http";
import {chromium} from "playwright-core";

// Isolated local Next build, local Responses fixture. Each gate opens only after the UI assertion.
const base=new URL(process.env.WHYBOARD_URL);
assert.equal(base.hostname,"127.0.0.1");
assert.notEqual(base.port,"3188");
const lesson={kind:"derivation",message:"寻找沿运动轨道不随时间变化的量。",title:"循环坐标",
  answer:"先用欧拉方程。\n\n所以广义动量守恒。",subject:"物理",sections:[],links:["守恒律"],prerequisites:[],suggestions:["坐标变换呢？"]};
const frame=value=>"data: "+JSON.stringify(value)+"\n\n";
const delta=text=>frame({type:"response.output_text.delta",delta:text});
const errors=[];
let scenario,release,attempt;
const gateway=createServer(async(req,res)=>{
  try{
    const chunks=[];
    for await(const chunk of req)chunks.push(chunk);
    const body=JSON.parse(Buffer.concat(chunks));
    assert.equal(req.url,"/v1/responses");
    assert.equal(body.stream,true);
    attempt++;
    const pages=scenario==="guided" ? ["derivation","quiz"] : scenario==="practice" ? ["recall","concept"] : undefined;
    const content=JSON.stringify(pages ? {pages,...lesson} : {message:lesson.message,...lesson});
    const output_text=scenario==="wrapped" ? JSON.stringify(content) : content;
    const response={status:"completed",output_text};
    if(scenario==="batch"){
      res.writeHead(200,{"Content-Type":"application/json"});res.flushHeaders();
      await release.promise;
      res.end(JSON.stringify(response));return;
    }
    res.writeHead(200,{"Content-Type":"text/event-stream"});
    if(scenario==="retry" && attempt===1){
      res.end(frame({type:"response.completed",response:{status:"completed",output_text:"{}"}}));return;
    }
    const cut=output_text.indexOf("轨道");
    if(scenario==="reasoning")res.write(frame({type:"response.reasoning_text.delta",delta:"不应显示的推理"}));
    else if(scenario!=="retry")res.write(delta(output_text.slice(0,cut)));
    await release.promise;
    if(!res.destroyed)res.end((scenario==="reasoning" ? "" : delta(scenario==="retry" ? output_text : output_text.slice(cut)))+frame({type:"response.completed",response}));
  }catch(error){errors.push(String(error));res.destroy();}
});
await new Promise(resolve=>gateway.listen(0,"127.0.0.1",resolve));
const browser=await chromium.launch({channel:"chrome",chromiumSandbox:true});
try{
  for(scenario of ["direct","guided","practice","reasoning","batch","retry","wrapped"]){
    release=Promise.withResolvers();attempt=0;
    const page=await browser.newPage({baseURL:base.origin,reducedMotion:"reduce"});
    page.setDefaultTimeout(6000);
    page.on("pageerror",error=>errors.push(error.message));
    await page.route("**/*",route=>{
      const req=route.request(),url=new URL(req.url());
      if(url.origin!==base.origin)return route.abort();
      if(url.pathname==="/api/whyboard" && req.postDataJSON().action!=="start")return route.abort();
      return route.continue();
    });
    const settings=await page.request.put("/api/tutor/settings?temporary=1",{headers:{Origin:base.origin},data:{
      provider:"custom",providerName:"模拟服务",model:"fixture",protocol:"responses",baseUrl:`http://127.0.0.1:${gateway.address().port}/v1`,apiKey:"fixture-test-only"}});
    assert.equal(settings.status(),200);
    await page.goto("/learn");await page.locator(".wb-status-dot[data-active=true]").waitFor();
    if(["guided","practice"].includes(scenario)){
      await page.locator(".wf-more").click();await page.getByRole("button",{name:"智能引导"}).click();
    }
    const input=page.getByLabel("学习问题",{exact:true});
    const question="循环坐标如何导出守恒量？";
    await input.fill(question);
    await page.getByRole("button",{name:"开始学习"}).click();
    const status={practice:/正在准备练习内容/,reasoning:/模型正在推理/,batch:/正在等待模型返回完整内容/,retry:/正在重新生成/}[scenario];
    if(status){
      await page.getByText(status).waitFor();
      assert.equal(await page.locator(".wb-live-lecture").count(),0);
      assert.doesNotMatch(await page.locator("main").innerText(),/寻找沿运动|不应显示的推理/);
    }else{
      await page.locator(".wb-live-lecture").getByText(/寻找沿运动/).waitFor();
      assert.equal(await page.locator(".wb-live-lecture h1").count(),0);
    }
    if(scenario==="practice"){
      await page.getByRole("button",{name:"停止生成"}).click();
      await page.locator(".wb-send:enabled").waitFor();
      assert.equal(await input.inputValue(),question);
      release.resolve();
    }else{
      release.resolve();
      await page.getByText("生成用时",{exact:true}).click();
      const summary=await page.locator(".wg-generation-time").innerText();
      assert.match(summary,({reasoning:/生成结束时/,batch:/一次返回/,retry:/一次重新生成/})[scenario] ?? /正文分段到达/);
      assert.equal(await page.locator(".wf-session[data-page=derivation]").count(),scenario==="guided" ? 1 : 0);
    }
    assert.equal(attempt,scenario==="retry" ? 2 : 1);
    await page.close();
    console.log("PASS",scenario);
  }
  assert.deepEqual(errors,[]);
}finally{
  release?.resolve();await browser.close();gateway.closeAllConnections();gateway.close();
}
