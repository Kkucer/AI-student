import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright-core";

const base = new URL(process.env.WHYBOARD_URL || "http://127.0.0.1:3188");
assert.ok(["127.0.0.1","localhost","[::1]"].includes(base.hostname));
const shots = process.env.WHYBOARD_SHOTS;
if (shots) await mkdir(shots,{recursive:true});
const browser = await chromium.launch({channel:"chrome",executablePath:process.env.CHROME_PATH});
const errors=[];
try {
  for(const [width,height] of [[1728,1000],[1440,900],[800,768],[640,480],[390,844],[320,650]]) {
    const page=await browser.newPage({baseURL:base.origin,viewport:{width,height},
      reducedMotion:width===800 ? "reduce" : "no-preference"});
    if(width===800 || width===390)await page.addInitScript(()=>localStorage.setItem("whyboard:theme","light"));
    page.setDefaultTimeout(8000);
    page.on("pageerror",e=>errors.push(e.message));
    const button=name=>page.getByRole("button",{name,exact:true});
    const settle=()=>page.evaluate(async()=>{
      await document.fonts.ready;
      await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
    });
    const shot=async name=>{
      if(shots)await page.screenshot({path:resolve(shots,`${name}-${width}.png`)});
    };
    async function checkTabs(header){
      await settle();
      const title=await page.locator(`${header} h1`).boundingBox();
      const tabs=await page.locator(`${header} nav`).boundingBox();
      assert.ok(tabs.y>title.y+title.height && Math.abs(tabs.x-title.x)<1,`${width} ${header}: tabs below title, aligned left`);
      const {flush,selected,expected}=await page.locator(`${header} nav`).evaluate(nav=>{
        const box=nav.getBoundingClientRect();
        let edge=box.left;
        const flush=[...nav.querySelectorAll('a')].every(link=>{
          const r=link.getBoundingClientRect(),start=edge;
          edge=r.right;
          return Math.abs(r.left-start)<0.5 && r.top===box.top && r.bottom===box.bottom;
        }) && Math.abs(edge-box.right)<0.5;
        const probe=document.createElement('span');
        probe.style.backgroundColor='var(--mode-selected)';
        document.body.append(probe);
        const expected=getComputedStyle(probe).backgroundColor;
        probe.remove();
        return {flush,selected:getComputedStyle(nav.querySelector('[aria-current]')).backgroundColor,expected};
      });
      assert.ok(flush,`${width} ${header}: tabs fill the switcher with no inset or gaps`);
      assert.equal(selected,expected,`${width} ${header}: same highlight as learning modes`);
    }
    // Sampling each frame catches a one-frame jump even when the final coordinates match.
    async function track(...selectors){
      await settle();
      await page.evaluate(selectors=>{
        const rects=()=>selectors.map(selector=>{
          const r=document.querySelector(selector)?.getBoundingClientRect();
          return r && (selector===".ka-stage, .rv-columns" ? [r.x,r.y,r.width] : [r.x,r.y,r.width,r.height]);
        });
        const initial=rects();
        window.moves=[];
        const sample=()=>{
          rects().forEach((box,i)=>{
            if(!box || !initial[i] || box.some((v,j)=>Math.abs(v-initial[i][j])>0.5)){
              if(window.moves.length<4)window.moves.push([selectors[i],initial[i],box]);
            }
          });
          window.frame=requestAnimationFrame(sample);
        };
        sample();
      },[".wb-brand",".wb-section-nav",...selectors]);
    }
    async function verify(label){
      await settle();
      const moves=await page.evaluate(()=>{
        cancelAnimationFrame(window.frame);
        if(document.documentElement.scrollWidth>innerWidth+1)window.moves.push("overflow");
        return window.moves;
      });
      assert.deepEqual(moves,[],`${width} ${label}: ${JSON.stringify(moves)}`);
    }
    await page.route("**/api/tutor/settings",route=>route.fulfill({json:{scope:"local",configured:true,provider:"deepseek",model:"mock"}}));
    await page.goto("/map");
    await page.locator(".ka-stage").waitFor();
    const tab=async mode=>{
      await page.locator(".ka-tool-nav a",{hasText:mode}).click();
      await page.locator(".ka-tool-nav [aria-current]",{hasText:mode}).waitFor();
      await settle();
    };
    for(const populated of [false,true]) {
      if(populated) {
        await page.evaluate(()=>{
          const topicId="layout-test", title="平方公式";
          const event={id:"layout-event",topicId,title,subject:"数学",kind:"learned",at:Date.now(),source:"model",
            atlas:{topicId,title,parentIds:[],relatedIds:[],dependentIds:[],mergedIds:[]}};
          localStorage.setItem("whyboard:memory:v1:event:"+JSON.stringify([topicId,event.id]),JSON.stringify(event));
          dispatchEvent(new Event("whyboard-learning-changed"));
          localStorage.setItem("whyboard:atlas-adjustments:v1",JSON.stringify({relations:[],removed:[{id:"other",title:"微分",subject:"数学",namesakes:[]}]}));
          dispatchEvent(new Event("whyboard-atlas-adjusted"));
        });
        await page.locator(".ka-hub").waitFor();
      }
      await checkTabs(".ka-header");
      if(populated){
        await shot("atlas");
        const actions=await page.locator('.ka-tools button:visible').evaluateAll(buttons=>buttons.map(el=>{
          const box=el.getBoundingClientRect();
          const style=getComputedStyle(el);
          return {top:box.top,round:parseFloat(style.borderRadius)>=box.height/2,border:style.borderColor};
        }));
        assert.equal(actions.length,3);
        assert.ok(actions.every(action=>action.round && action.top===actions[0].top),`${width} 图谱操作按钮圆角、同一行`);
        assert.ok(actions.every(action=>action.border==='rgba(0, 0, 0, 0)'),`${width} 图谱操作按钮无描边`);
      }
      await track("#ka-title",".ka-tool-nav",".ka-stage, .rv-columns");
      for(const mode of ["复习","考试","复习","浏览"])await tab(mode);
      await verify("图谱工具");
    }
    await tab("考试");
    await page.evaluate(()=>{
      const paper={id:"layout",title:"公式练习",markdown:"## 第一题\n求平方",topics:[],repairs:{},createdAt:Date.now(),
        questions:[{id:"q1",label:"第一题",text:"求平方"},{id:"q2",label:"第二题",text:"求导数"}]};
      localStorage.setItem("whyboard:exam-paper:v1:layout",JSON.stringify(paper));
      dispatchEvent(new Event("whyboard-exam-papers"));
    });
    await page.route("**/api/exam-work",route=>route.fulfill({json:{markdown:"先把相同的项写在一起。\n\n".repeat(60)}}));
    await button("往期考卷").click();
    await page.locator(".ex-history-row").click();
    await page.locator(".ex-chat").scrollIntoViewIfNeeded();
    await page.locator(".ex-chat-compose textarea").fill("第一步呢？");
    await track(".ex-chat",".ex-chat-compose");
    await button("发送问题").click();
    await page.locator('.ex-chat-turn[data-role="assistant"]').waitFor();
    await page.locator(".ex-chat select").selectOption("q2");
    await page.route("**/api/exam-work",route=>route.fulfill({status:503,json:{message:"连接暂时不可用，请稍后重试。"}}),{times:1});
    await page.locator(".ex-chat-compose textarea").fill("如何求 $x^2$ 的导数？");
    await page.locator(".ex-chat-form .katex").waitFor();
    await button("发送问题").click();
    await page.locator(".ex-chat-form [role=alert]").waitFor();
    await button("发送问题").click();
    await page.locator('.ex-chat-turn[data-role="assistant"]').waitFor();
    await verify("试题追问");
    await page.goto("/library");
    await page.locator(".bk-heading h1").waitFor();
    await checkTabs(".bk-heading");
    await shot("library");
    await track(".bk-heading h1",".bk-heading nav");
    for(const name of ["AI 整理笔记","全部笔记"]) {
      await page.locator(".bk-heading a",{hasText:name}).click();
      await page.locator(".bk-heading a[aria-current]",{hasText:name}).waitFor();
    }
    await verify("我的笔记");
    await page.goto("/learn");
    await page.locator('.wb-status-dot[data-active="true"]').waitFor();
    const input=page.locator("#wb-question-input");
    const entry=["#wb-question-title",".wf-compact",".wb-composer, .wt-sheet"];
    await track(...entry);
    await shot("question");
    await button("我给 AI 讲").click();
    await page.locator(".wt-pad").fill("第一步\n".repeat(30)+"$a^2+b^2$");
    await page.locator(".wt-formula").waitFor();
    await shot("teach");
    await button("直接讲解").click();
    await input.waitFor();
    await verify("讲稿和提问");
    await track(...entry,".wb-send");
    for (const name of ["智能引导","公式推导","自己复述","小题练习","关键节点","概念理解"]) {
      await page.locator(".wf-more").click();
      await button(name).click();
      await page.locator(".wf-description").waitFor();
      await settle();
    }
    await button("直接讲解").click();
    await input.fill("推导\n".repeat(40)+"$x^2$");
    await page.locator(".wb-math-preview .katex").first().waitFor();
    assert.ok(await input.evaluate(el=>el.scrollHeight>el.clientHeight));
    await input.fill("");
    await page.locator('.wb-composer input[type=file]').setInputFiles({name:"材料.txt",mimeType:"text/plain",buffer:Buffer.from("牛顿第二定律与动量定理")});
    await page.locator(".wb-attachment").waitFor();
    await page.locator(".wb-attachment-remove").click();
    await button("学习记录").click();
    await page.locator(".wb-learning-history").waitFor();
    await button("学习记录").click();
    await verify("切换模式、编辑、附件与历史记录");
    await page.close();
    console.log(`${width}×${height}: stable`);
  }
  assert.deepEqual(errors,[]);
} finally {await browser.close();}
