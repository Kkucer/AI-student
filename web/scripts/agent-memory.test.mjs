import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import {test} from "node:test";
import ts from "typescript";

const require=createRequire(import.meta.url);
require.extensions[".ts"]=(module,filename)=>{
  const original=module.require.bind(module);
  module.require=name=>name==="server-only"?{}:original(name);
  module._compile(ts.transpileModule(readFileSync(filename,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,filename);
};
const {buildContext,foldMemory,legacyEvents}=require("../lib/learning-agent/state.ts");
const {retentionAt,reviewAt,reviewThreshold}=require("../lib/learning-agent/forgetting.ts");
const {learningEventPrefix,readEvents,recordLearning,recordLearningBatch,memoryContext}=require("../lib/learning-agent/memory.ts");
const {chooseDrill,gradeLocal,focusEvent}=require("../lib/learning-agent/drills.ts");
const {ReviewBoard,handleReview}=require("../lib/learning-agent/review-server.ts");
const {topics}=require("../lib/knowledge-atlas/topics.ts");
const {buildExamPlan,examFocus,examProfiles,reviewTopic}=require("../lib/exam/plan.ts");
const {handleExamPaper}=require("../lib/exam/paper-server.ts");
const {requestModelText}=require("../lib/tutor-provider-server.ts");
const start=Date.UTC(2026,1,10,12);
const origin="http://127.0.0.1:3188";
const base={topicId:"angular-momentum",title:"角动量定理",source:"local"};
const make=(id,kind,at,fields={})=>({...base,id,kind,at,...fields});

test("考前计划优先抽查具体错因，生成试卷时只携带所选知识点的学习情况",()=>{
  const mistake=make("weak-1","mistake",start,{detail:"先修公式次序弄反",stepTitle:"叉积次序"});
  const records=foldMemory([mistake,{...make("outside","learned",start),topicId:"momentum",title:"动量",detail:"不属于考试范围"}],start);
  const byId=new Map(records.map(topic=>[topic.topicId,topic]));
  const scope=topics.filter(topic=>["vectors","angular-momentum"].includes(topic.id));
  const plan=buildExamPlan(scope.map(topic=>reviewTopic(topic,byId.get(topic.id))));
  assert.deepEqual(plan.map(entry=>entry.topic.topicId),["angular-momentum","vectors"]);
  assert.match(plan[0].reason,/次序弄反/);
  const profiles=examProfiles(scope,byId);
  assert.deepEqual(profiles.map(profile=>profile.id),["vectors","angular-momentum"]);
  assert.equal(profiles[0].retentionPercent,null);
  assert.equal(profiles[1].status,"薄弱");
  assert.ok(Number.isFinite(profiles[1].retentionPercent));
  assert.ok(!JSON.stringify(profiles).includes("不属于考试范围"));

  const reviewed=foldMemory([mistake,make("reviewed","review-pass",start+1,{reviewOf:mistake.id,quality:"strong"})],start+2)[0];
  assert.equal(examFocus(reviewed).id,mistake.id);
});

test("可选考前预算优先安排未巩固错因和低保留率，并保留全量计划",()=>{
  const problem=make("weak-1","mistake",start,{detail:"叉乘次序弄反"});
  const weak=foldMemory([problem],start)[0];
  const template=topics.find(item=>item.id==="vectors");
  const stronger={...reviewTopic(template),topicId:"stronger",status:"due",retention:.62};
  const fading={...stronger,topicId:"fading",retention:.31};
  const scope=[stronger,weak,fading];
  assert.deepEqual(buildExamPlan(scope).map(item=>[item.topic.topicId,item.minutes]),
    [[weak.topicId,5],["fading",3],["stronger",3]]);
  const limited=buildExamPlan(scope,7);
  assert.deepEqual(limited.map(item=>[item.topic.topicId,item.minutes]),[[weak.topicId,5],["fading",2]]);
  assert.match(limited[0].reason,/叉乘次序弄反/);
  assert.match(limited[1].reason,/简短抽查/);
  assert.equal(buildExamPlan(scope,1)[0].minutes,1);
  assert.equal(buildExamPlan(scope,40).length,scope.length);
  assert.deepEqual(buildExamPlan(scope,0),[]);
});

test("模拟卷接口核对来源和范围，将全部所选主题发给模型并返回 Markdown",async()=>{
  const scope=examProfiles(topics,new Map());
  const makeRequest=(value,incoming=origin)=>new Request(origin+"/api/exam-paper",{
    method:"POST",headers:{Origin:incoming,"Content-Type":"application/json"},body:JSON.stringify(value),
  });
  const output="# 考前模拟卷\n\n## 填空题\n\n计算向量 \\(a=(1,0,0)\\) 的模。\n\n\\[\\|a\\|=\\sqrt{1^2}\\]";
  const normalized="# 考前模拟卷\n\n## 填空题\n\n计算向量 $a=(1,0,0)$ 的模。\n\n$$\n\\|a\\|=\\sqrt{1^2}\n$$";
  let calls=0;
  const deps={
    load:async()=>({owner:"exam-fixture",credential:{apiKey:"not-a-real-exam-key",model:"mock",provider:"openai"}}),
    invoke:async(credential,query)=>{
      calls++;
      assert.deepEqual(query.input.topics,scope);
      assert.deepEqual(query.input.questionTypes,["填空题"]);
      assert.match(query.instructions,/只出 questionTypes 中列出的题型/);
      assert.match(query.instructions,/每一个所选知识点/);
      return requestModelText(credential,query,async (_url,options)=>{
        const body=JSON.parse(options.body);
        assert.equal(body.text,undefined);
        const fence=String.fromCharCode(96).repeat(3);
        return Response.json({status:"completed",output:[{content:[{type:"output_text",text:fence+"markdown\n"+output+"\n"+fence}]}]});
      });
    },
  };
  assert.equal((await handleExamPaper(makeRequest({topics:scope},"https://other.example"),deps)).status,403);
  assert.equal((await handleExamPaper(makeRequest({topics:[]}),deps)).status,400);
  assert.equal((await handleExamPaper(makeRequest({topics:[scope[0],scope[0]]}),deps)).status,400);
  assert.equal((await handleExamPaper(makeRequest({topics:scope}),{...deps,load:async()=>null})).status,409);
  for (const questionTypes of [[],["辨识题"],["填空题","填空题"]]) {
    assert.equal((await handleExamPaper(makeRequest({topics:scope,questionTypes}),deps)).status,400);
  }
  const response=await handleExamPaper(makeRequest({topics:scope,questionTypes:["填空题"]}),deps);
  assert.equal(response.status,200);
  assert.equal(response.headers.get("cache-control"),"private, no-store");
  assert.deepEqual(await response.json(),{markdown:normalized});
  assert.equal(calls,1);
  const repaired=[];
  const recovered=await handleExamPaper(makeRequest({topics:scope}),{...deps,invoke:async(_auth,query)=>{
    repaired.push(query);
    return repaired.length===1 ? "这里没有试卷标题和题号。" : output;
  }});
  assert.deepEqual(await recovered.json(),{markdown:normalized});
  assert.equal(repaired.length,2);
  assert.match(repaired[1].instructions,/标题和题号/);
  const truncated=await handleExamPaper(makeRequest({topics:scope}),{...deps,invoke:(credential,query)=>
    requestModelText(credential,query,async()=>Response.json({status:"incomplete",incomplete_details:{reason:"max_output_tokens"}}))});
  assert.equal(truncated.status,502);
  assert.match((await truncated.json()).message,/长度限制/);
});

test("模拟卷规范公式围栏，保留代码和已有的美元符号公式",()=>{
  const {normalizeExamMath}=require("../lib/exam/paper-markdown.ts");
  const tick=String.fromCharCode(96);
  const math=String.raw`\(x\)`;
  const code=tick+math+tick;
  const fence="~~~latex\n"+math+"\n~~~";
  const inline="$y=2$";
  const source=[code,fence,inline,"1. 求 "+math, String.raw`   \[ z=1 \]`].join("\n\n");
  const expected=[code,fence,inline,"1. 求 $x$","   $$\n   z=1\n   $$"].join("\n\n");
  assert.equal(normalizeExamMath(source),expected);
});

test("格式化行内和独立公式，保留相邻正文、列表和代码",()=>{
  const {normalizeMarkdownMath}=require("../lib/markdown-math.ts");
  const source=[
    String.raw`比较 \(mv\) 与 \(\tfrac12 mv^2\)。`,
    String.raw`$$dW=\mathbf F\cdot d\mathbf r$$ 由 \[\mathbf F=m\frac{d\mathbf v}{dt}\] 得到结论。`,
    String.raw`1. 求 \[ x^2=1 \]`,
    String.raw`> \[ y=2 \]`,
    "~~~latex", String.raw`\[z=3\]`, "~~~~",
    String.raw`随后是 \(z=4\)。`,
  ].join("\n");
  const result=normalizeMarkdownMath(source);
  assert.match(result,/比较 \$mv\$ 与 \$\\tfrac12 mv\^2\$。/);
  assert.match(result,/\$\$\ndW=.*\n\$\$\n\n 由 \n\n\$\$\n\\mathbf F=.*\n\$\$\n\n 得到结论。/);
  assert.match(result,/1\. 求 \n\n   \$\$\n   x\^2=1\n   \$\$/);
  assert.match(result,/> \$\$\n> y=2\n> \$\$/);
  assert.match(result,/~~~latex\n\\\[z=3\\\]\n~~~~\n随后是 \$z=4\$。/);
  assert.equal(normalizeMarkdownMath(result),result);
  for (const opening of ["$$公式尚未闭合", "$$\n公式尚未闭合"]) {
    const unfinished=opening+"\n\n这里是正文。\n\n$$z=4$$\n\n后续正文。";
    assert.match(normalizeMarkdownMath(unfinished,true),/^\\\$\\\$\n?公式尚未闭合[\s\S]*\$\$\nz=4\n\$\$\n\n后续正文。$/);
  }
});

test("独立公式还原成对的转义换行，保留 LaTeX 命令、源码位置和代码",()=>{
  const {normalizeMarkdownMath,labelParts,mathRanges}=require("../lib/markdown-math.ts");
  const tex=String.raw`e^{i\theta}=\cos\theta+i\sin\theta,\quad x\ne y`;
  for(const nl of [String.raw`\n`,String.raw`\r\n`]){
    const formula="$$"+nl+tex+nl+"$$";
    const original="得到："+formula+"。";
    const pretty=normalizeMarkdownMath(original,true);
    assert.equal(pretty,"得到：\n\n$$\n"+tex+"\n$$\n\n。");
    assert.equal(normalizeMarkdownMath(pretty,true),pretty);
    assert.equal(labelParts(original)[1].text,tex);
    assert.deepEqual(mathRanges(original),[{start:3,end:3+formula.length,tex,display:true}]);
    assert.match(require("katex").renderToString(mathRanges(original)[0].tex,{throwOnError:true}),/katex-html/);
    const code="`"+formula+"`\n\n~~~\n"+formula+"\n~~~";
    assert.equal(normalizeMarkdownMath(code,true),code);
  }
  const commands=String.raw`\nabla f\ne 0,\quad \nu\neq n`;
  assert.equal(normalizeMarkdownMath("$$"+commands+"$$"),"$$\n"+commands+"\n$$");
});

test("自行完成复习将保留率设为 80%，保持薄弱状态及原来的错因",()=>{
  const mistake=make("prior-error","mistake",start,{detail:"叉积符号不对",stepId:"definition"});
  const completion=make("self","review-self-complete",start+3000);
  const before=foldMemory([mistake],start+3000)[0];
  const result=foldMemory([mistake,completion],start+3000)[0];
  assert.equal(result.status,"weak");
  assert.equal(result.memory.initial,.8);
  assert.equal(Math.round(result.retention*100),80);
  assert.equal(result.memory.strength,before.memory.strength);
  assert.equal(focusEvent(result).id,"prior-error");
  assert.equal(result.events.length,2);
  assert.equal(foldMemory([completion],start+3000)[0].status,"learned");
});

class StorageStub {
  data=new Map();
  get length(){return this.data.size;}
  key(index){return [...this.data.keys()][index]??null;}
  getItem(key){return this.data.get(key)??null;}
  setItem(key,value){this.data.set(key,value);}
}

test("旧会话仍可打开，已完成的旧会话也能重算遗忘曲线",()=>{
  const entry={sessionId:"keep",updated:start,completed:1,total:5,plan:{id:"angular-momentum",title:"角动量定理",source:"local",question:"在固定点推导角动量定理。"}};
  const store=new StorageStub();store.setItem("whyboard:sessions:v1",JSON.stringify([entry]));
  store.setItem("whyboard:desk:v1:keep",JSON.stringify({messages:[{role:"user",content:"为什么取同一固定点？"},{role:"assistant",content:"位矢与合外力矩要相对于同一点定义。"}]}));
  const old=readEvents(store);
  assert.equal(foldMemory(old,start)[0].status,"unlearned");
  assert.equal(old[0].sessionId,"keep");
  assert.match(buildContext(foldMemory(old,start),"angular-momentum"),/为什么取同一固定点/);
  const [done]=legacyEvents([{...entry,completed:5}]);
  const [topic] = foldMemory([done],start);
  assert.equal(topic.status,"learned");
  assert.equal(foldMemory([done],topic.dueAt)[0].status,"due");
  assert.ok(Math.abs(retentionAt(topic.memory,topic.dueAt)-reviewThreshold)<.000001);
});

test("不同学习表现改变同一条遗忘曲线的起点、强度与阈值跨越时间",()=>{
  const session = {sessionId:"desk",mode:"derivation",stepId:"torque-rate"};
  const step = make("step","step-pass",start+1000,session);
  const done = make("done","learned",start+2000,session);
  const [independent] = foldMemory([step,done],start+2000);
  const [guided] = foldMemory([make("hint","hint",start,{...session,hintAction:"method"}),step,done],start+2000);
  assert.ok(guided.retention < independent.retention);
  assert.ok(guided.memory.strength < independent.memory.strength);
  assert.ok(guided.dueAt < independent.dueAt);
  const [shown] = foldMemory([make("shown","hint",start,{...session,hintAction:"path"}),step,done],start+2000);
  assert.ok(shown.retention < guided.retention);
  assert.ok(shown.dueAt < guided.dueAt);
  assert.equal(independent.dueAt,reviewAt(independent.memory));
  assert.ok(retentionAt(independent.memory,independent.dueAt-60000)>reviewThreshold);
  assert.ok(retentionAt(independent.memory,independent.dueAt+60000)<reviewThreshold);

  const failure = make("fail","review-retry",independent.dueAt,{quality:"partial"});
  const [weak] = foldMemory([step,done,failure],failure.at);
  assert.equal(weak.status,"weak");
  assert.equal(weak.dueAt,failure.at);
  const [redo] = foldMemory([step,done,failure,make("redo","review-pass",failure.at+5000,{assisted:true})],failure.at+5000);
  const [recalled] = foldMemory([step,done,make("recall","review-pass",failure.at+5000,{quality:"strong"})],failure.at+5000);
  assert.equal(redo.status,"learned");
  assert.equal(recalled.status,"mastered");
  assert.ok(recalled.dueAt>redo.dueAt);
});

test("复习命中自己的提示步骤，独立通过一处后仍能针对其他未巩固处出题",()=>{
  const scope={sessionId:"desk",mode:"derivation"};
  const first=make("hint-force","hint",start,{...scope,stepId:"torque-rate",stepTitle:"变化率",stepNumber:4,hintAction:"path"});
  const other=make("hint-vector","hint",start+100,{...scope,stepId:"parallel",stepTitle:"平行",hintAction:"method"});
  const [topic]=foldMemory([first,other],start+100);
  assert.equal(chooseDrill(topic.topicId,focusEvent(topic)).key,"angular-momentum/parallel");
  const pass=make("recall-vector","review-pass",start+200,{...scope,stepId:other.stepId,reviewOf:other.id});
  const [next]=foldMemory([first,other,pass],start+200);
  assert.equal(chooseDrill(next.topicId,focusEvent(next)).key,"angular-momentum/torque-rate");
  assert.match(buildContext([next],next.topicId),/使用提示/);
});

test("同时记录的原句先于遗漏项，入口按别名与完整题面找到历史",()=>{
  const events=[make("concept-recall:session-a:5:0","mistake",start,{sessionId:"a",detail:"角动量的类型应修正",evidence:"角动量是标量"}),
    make("concept-recall:session-a:5:1","mistake",start+1,{sessionId:"a",detail:"还需补充参考点"}),make("q","question",start+12,{detail:"如果力矩为零？",evidence:"关于相同参考点守恒。"})];
  const memory=foldMemory(events,start+13);
  assert.equal(focusEvent(memory[0]).evidence,"角动量是标量");
  const text=buildContext(memory,undefined,"什么是角动量？");assert.match(text,/角动量是标量/);assert.match(text,/如果力矩为零/);assert.ok(text.length<=1200);
  assert.equal(buildContext(memory,undefined,"什么是细胞膜？"),"");
  assert.match(buildContext(memory,undefined,"我上次哪里出错了"),/角动量是标量/);
  assert.equal(chooseDrill("angular-momentum",focusEvent(memory[0])).key,"angular-momentum/vector");
  assert.equal(gradeLocal("angular-momentum","angular-momentum/vector","标量").passed,false);
  assert.equal(gradeLocal("angular-momentum","angular-momentum/vector","矢量").passed,true);
});

test("资料导入保存整批知识点后只刷新一次，重复导入不刷新",()=>{
  const browser=new EventTarget();
  const storage=new StorageStub();
  browser.localStorage=storage;
  const before=globalThis.window;
  globalThis.window=browser;
  const sizes=[];
  browser.addEventListener("whyboard-learning-changed",()=>sizes.push(readEvents(storage).length));
  try {
    const records=Array.from({length:88},(_,i)=>{
      const topicId=`atlas-batch-${i}`;
      const title=`导入知识点 ${i}`;
      return {id:"material-import",topicId,title,kind:"imported",source:"model",
        atlas:{topicId,title,parentIds:[],dependentIds:[],relatedIds:[],mergedIds:[]}};
    });
    recordLearningBatch(records);
    assert.deepEqual(sizes,[88]);
    recordLearningBatch(records);
    assert.deepEqual(sizes,[88]);
  } finally { if(before===undefined)delete globalThis.window;else globalThis.window=before; }
});

test("存储可跳过坏 JSON，独立的跨标签页写入合并，按稳定 id 去重",()=>{
  const browser=new EventTarget();const storage=new StorageStub();browser.localStorage=storage;
  const before=globalThis.window;globalThis.window=browser;
  try {
    storage.setItem(learningEventPrefix+"bad","{");
    const first={...base,id:"stage:proof-1",kind:"mistake",evidence:"L=p×r",detail:"叉积顺序"};
    recordLearning(first);recordLearning(first);
    const parallel=make("other-tab","question",Date.now(),{detail:"平行向量怎么办？"});
    storage.setItem(learningEventPrefix+JSON.stringify([base.topicId,parallel.id]),JSON.stringify(parallel));
    recordLearning({...base,id:"ask-one",kind:"question",detail:"如何判断正负？",stepId:"torque-rate"});
    recordLearning({...base,id:"ask-one",kind:"question",detail:"如何判断正负？",reviewAnswer:"用右手定则。"});
    const rows=readEvents(storage);assert.equal(rows.length,3);
    assert.equal(rows.find(row=>row.id==="ask-one").reviewAnswer,"用右手定则。");
    assert.equal(rows.find(row=>row.id==="ask-one").stepId,"torque-rate");
    assert.match(memoryContext("angular-momentum"),/L=p×r/);assert.match(memoryContext("angular-momentum"),/平行向量/);
    assert.ok([...storage.data.keys()].includes(learningEventPrefix+"bad"));
  } finally { if(before===undefined)delete globalThis.window;else globalThis.window=before; }
});

test("13 个内置知识点有具体问题，严格核对矢量、符号、特殊条件和数值",()=>{
  for (const topic of topics) assert.ok(chooseDrill(topic.id)?.prompt,topic.id);
  const pairs=[
    ["angular-momentum",{detail:"定义关于 O 的角动量",evidence:"L=p×r"},"L_O=r×p","L_O=p×r"],
    ["angular-momentum",{detail:"角冲量"},"ΔL=∫τdt","ΔL=τ"],
    ["geometric-series",{detail:"公比为一"},"S_n=n a_1","S_n=a_1/(1-q)"],
    ["simple-harmonic",{detail:"回复力"},"F=-kx","F=kx"],
    ["angular-frequency",{},"ω=2π/T","ω=π/T"],["momentum",{},"p=mv","p=v/m"],
    ["cross-product",{},"z轴正方向","z轴负方向"],["common-ratio",{},"-3","3"],
    ["vectors",{},"5 米","是 4 或 5"],["sequence",{},"9","9 或 8"],
    ["index-shift",{},"(1-q)S=1-q^n","(1-q)S=1+q^n"],
  ];
  for(const [id,focus,good,bad] of pairs){const drill=chooseDrill(id,focus); assert.equal(gradeLocal(id,drill.key,good).passed,true,`${id} ${good}`);assert.equal(gradeLocal(id,drill.key,bad).passed,false,`${id} ${bad}`);assert.equal(gradeLocal(id,drill.key,"我随便写很多字但没有数学内容。".repeat(12)).passed,false);}
  assert.equal(chooseDrill("未知主题"),null);
});

const post=(body,deps,back=origin)=>handleReview(new Request(origin+"/api/learning-review",{method:"POST",headers:{Origin:back,"Content-Type":"application/json"},body:JSON.stringify(body)}),deps);
const topicInput={action:"question",source:"local",topicId:"angular-momentum",title:"角动量定理",focus:"反向叉乘"};
test("停用的本地复习入口和未授权请求都不会读取模型凭证",async()=>{
  const deps={board:new ReviewBoard(),load:async()=>assert.fail("读取了联网凭证"),invoke:async()=>assert.fail("模型被调用")};
  assert.equal((await post(topicInput,deps)).status,422);
  assert.equal((await post({action:"answer",source:"local",topicId:"angular-momentum",key:"angular-momentum/definition",answer:"L=r×p"},deps)).status,422);
  assert.equal((await post({...topicInput,source:"model"},deps,"https://other.example")).status,403);
  assert.equal((await post({...topicInput,context:"x".repeat(1201)},deps)).status,400);
  assert.equal((await post({...topicInput,source:"model"},{...deps,load:async()=>null})).status,409);
});

test("在线结合具体错处出题，核对真实答案，拒绝串会话与不合规回复",async()=>{
  const board=new ReviewBoard();let owner="first", next;
  const calls=[];const deps={board,load:async()=>({owner,credential:{provider:"openai",model:"test",apiKey:"sk-test-review"}}),invoke:async(_credential,call)=>{calls.push(call);return next;}};
  next={prompt:"交换叉积的两个因子有何变化？",focus:"叉积顺序",reference:"方向反向，大小保持。"};
  const ask={...topicInput,source:"model",context:"曾写错 L=p×r",reference:"L=r×p"};
  const response=await post(ask,deps);assert.equal(response.status,200);
  const q=await response.json();assert.equal(q.reference,undefined);assert.match(calls[0].input.history,/L=p×r/);
  const answer={action:"answer",source:"model",topicId:ask.topicId,key:q.key,answer:"反向而等长"};
  next={passed:true,feedback:"正确说明了方向与大小。",quality:"strong"};
  const graded=await (await post(answer,deps)).json();
  assert.equal(graded.passed,true);assert.equal(graded.quality,"strong");assert.equal(calls[1].input.answer,answer.answer);
  owner="second";assert.equal((await post(answer,deps)).status,410);assert.equal(calls.length,2);
  next={prompt:"sk-test-review",focus:"x",reference:"xx"};assert.equal((await post(ask,deps)).status,502);
  next={prompt:0,focus:"x",reference:"xx"};assert.equal((await post(ask,deps)).status,502);
});

test("复习出题和判题可分别恢复一次，保留同一份作答和参考答案",async()=>{
  const calls=[];
  const responses=[{prompt:"缺字段"}, {prompt:"叉积交换两个因子会如何？",focus:"叉积次序",reference:"结果取相反数。"},
    {passed:"true",feedback:"格式错误"}, {passed:true,feedback:"方向和大小均正确。",quality:"strong"}];
  const deps={board:new ReviewBoard(),load:async()=>({owner:"review-recover",credential:{provider:"openai",model:"test",apiKey:"sk-test-review"}}),
    invoke:async(_auth,query)=>{calls.push(query);return responses.shift();}};
  const question=await (await post({...topicInput,source:"model"},deps)).json();
  assert.equal(question.prompt,"叉积交换两个因子会如何？");
  assert.equal(question.reference,undefined);
  const answer="次序交换，结果反向，大小相同。";
  const result=await (await post({action:"answer",source:"model",topicId:topicInput.topicId,key:question.key,answer},deps)).json();
  assert.equal(result.passed,true);
  assert.equal(result.reference,"结果取相反数。");
  assert.deepEqual(calls.map(call=>call.name),["whyboard_review_question","whyboard_review_question","whyboard_review_answer","whyboard_review_answer"]);
  assert.deepEqual(calls[2].input,calls[3].input);
  assert.equal(calls[3].input.answer,answer);
  assert.ok(calls.every(call=>call.singleAttempt && call.signal instanceof AbortSignal));
});

test("错题订正只解除同一试题的错因，保留其他试题和学习错因",()=>{
  const first=make("exam-q1","exam-mistake",start,{sessionId:"paper",stepId:"q1",evidence:"先叉后点"});
  const second=make("exam-q2","exam-mistake",start+1,{sessionId:"paper",stepId:"q2",evidence:"符号丢失"});
  const correction=make("correction-q2","exam-corrected",start+2,{reviewOf:second.id});
  const remaining=foldMemory([first,second,correction],start+3)[0];
  assert.equal(remaining.status,"weak");
  assert.equal(focusEvent(remaining)?.id,first.id);
  const corrected=make("correction-q1","exam-corrected",start+4,{reviewOf:first.id});
  assert.notEqual(foldMemory([first,second,correction,corrected],start+5)[0].status,"weak");
  const outside=make("study-mistake","mistake",start+3,{evidence:"先修概念"});
  const stillWeak=foldMemory([first,second,correction,outside,corrected],start+5)[0];
  assert.equal(stillWeak.status,"weak");
  assert.equal(focusEvent(stillWeak)?.id,outside.id);
});

test("第七题漏批时仅重试最后一批，前六题不重复请求",async()=>{
  const {handleExamWork}=require("../lib/exam/work-server.ts");
  const questions=Array.from({length:7},(_,i)=>({id:"q"+(i+1),label:"第 "+(i+1)+" 题",text:"求导。"}));
  const topics=[{id:"derivative",title:"求导",subject:"数学",summary:""}];
  const calls=[];
  const request=new Request(origin+"/api/exam-work",{method:"POST",headers:{Origin:origin,"Content-Type":"application/json"},
    body:JSON.stringify({action:"grade",answer:"第一题答案为 0。",questions,topics})});
  const reply=await handleExamWork(request,{
    load:async()=>({owner:"exam-batches",credential:{apiKey:"test-exam-token",model:"mock",provider:"openai"}}),
    grade:async(_auth,query)=>{
      const ids=query.input.questions.map(question=>question.id);
      calls.push(ids);
      assert.equal(query.signal,request.signal);
      assert.ok(query.singleAttempt);
      return {grades:calls.length===2 ? [] : ids.map(questionId=>({questionId,feedback:"已核对。",verdict:"correct",issues:[]}))};
    },
  });
  assert.equal(reply.status,200);
  assert.deepEqual(calls,[["q1","q2","q3","q4","q5","q6"],["q7"],["q7"]]);
  assert.deepEqual((await reply.json()).grades.map(row=>row.questionId),questions.map(q=>q.id));
});

test("整卷批改拒绝漏题并只记录考试范围内有原句的错因",async()=>{
  const {handleExamWork}=require("../lib/exam/work-server.ts");
  const {paperQuestions,paperStatus}=require("../lib/exam/paper.ts");
  const questions=paperQuestions("# 试卷\n\n## 解答题\n\n### 第 1 题\n\n求叉乘。\n\n## 填空题\n\n### 第 2 题\n\n填入动量。");
  assert.deepEqual(questions.map(item=>item.text),["求叉乘。","填入动量。"]);
  const topics=[{id:"cross-product",title:"叉乘",subject:"数学",summary:""}];
  const answer="第 1 题：叉乘次序不影响结果";
  const mark={topicId:"cross-product",quote:"叉乘次序不影响结果",feedback:"应互为相反数",reference:"比较 $a\\times b$ 和 $b\\times a$"};
  const rows=[{questionId:"q1",verdict:"incorrect",feedback:"看 \\(a\\times b\\) 的次序。",issues:[
    {...mark,quote:"伪造的原句"}, {...mark,topicId:"outside"}, mark,
  ]},{questionId:"q2",verdict:"unanswered",feedback:"未找到本题作答。",issues:[mark]}];
  const post=action=>new Request(origin+"/api/exam-work",{
    method:"POST",headers:{Origin:origin,"Content-Type":"application/json"},
    body:JSON.stringify({action,questions,topics,answer}),
  });
  const deps={
    load:async()=>({owner:"exam-grading",credential:{apiKey:"not-a-real-exam-key",model:"mock",provider:"openai"}}),
    grade:async()=>({grades:rows}),
    text:async()=>"",
  };
  const response=await handleExamWork(post("grade"),deps);
  assert.equal(response.status,200);
  const {grades}=await response.json();
  assert.deepEqual(grades[0].issues,[mark]);
  assert.equal(grades[0].feedback,"看 $a\\times b$ 的次序。");
  assert.deepEqual(grades[1].issues,[]);
  assert.equal((await handleExamWork(post("grade"),{...deps,grade:async()=>({grades:[rows[0],rows[0]]})})).status,502);
  const paper={questions,topics,repairs:{}};
  assert.equal(paperStatus(paper),"未提交");
  paper.submission={id:"a",answer,grades};
  assert.equal(paperStatus(paper),"有错题");
  paper.repairs={
    q1:{attempts:[{method:"variant",grade:{verdict:"correct"}}]},
    q2:{attempts:[{method:"original",grade:{verdict:"correct"}}]},
  };
  assert.equal(paperStatus(paper),"完成");
  const deepseek=await handleExamWork(post("grade"),{...deps,
    load:async()=>({owner:"exam-grading",credential:{apiKey:"not-a-real-exam-key",model:"mock",provider:"deepseek"}}),
    grade:async()=>assert.fail("应该用文本模式读取批改"),
    text:async()=>"~~~json\n"+JSON.stringify({grades:rows})+"\n~~~",
  });
  assert.equal(deepseek.status,200);
  assert.deepEqual(await deepseek.json(),{grades});
});

test("迁移练习只改变一个关键条件，避免重复出题并在批改中保留对应的错处",async()=>{
  const calls=[];
  const previous="在固定端点的条件下，边界项为何消失？";
  const prompt="若末端位置可自由变化，原来的端点项还能直接消去吗？";
  const deps={board:new ReviewBoard(),load:async()=>({owner:"switch-case",credential:{provider:"openai",model:"test",apiKey:"test-only-review"}}),
    invoke:async(_,call)=>{
      calls.push(call);
      if(call.name==="whyboard_review_answer")return {passed:false,feedback:"需要重新考察自由端。",quality:"partial",prerequisiteMistakes:[]};
      return {prompt:calls.length===1 ? previous.replace("？","?") : prompt,reference:"不一定，还需要自然边界条件。",focus:"边界项"};
    }};
  const input={action:"question",title:"变分法",topicId:"variation",source:"model",focus:"混淆了固定端点与自由端点",previous,transfer:true};
  for(const bad of [{transfer:"true"},{previous:"x".repeat(901)}])assert.equal((await post({...input,...bad},deps)).status,400);
  const result=await (await post(input,deps)).json();
  assert.equal(result.prompt,prompt);
  assert.equal(result.reference,undefined);
  assert.equal(calls.length,2);
  assert.equal(calls[0].input.priorWork,input.focus);
  assert.equal(calls[0].input.previous,previous);
  assert.match(calls[0].instructions,/新情境/);
  const checked=await (await post({action:"answer",source:"model",key:result.key,topicId:input.topicId,answer:"直接消去。"},deps)).json();
  assert.equal(checked.passed,false);
  assert.match(checked.reference,/自然边界/);
  assert.equal(calls.at(-1).input.question,prompt);
  assert.match(calls.at(-1).instructions,/方法与新情境/);
});
