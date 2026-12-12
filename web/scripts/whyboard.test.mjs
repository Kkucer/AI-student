import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import ts from "typescript";

// Match Next's server-only condition, using the repository's installed TypeScript compiler.
const require = createRequire(import.meta.url);
require.extensions[".ts"] = (loaded, filename) => {
  const resolve = loaded.require.bind(loaded);
  loaded.require = name => name === "server-only" ? {} : resolve(name);
  loaded._compile(ts.transpileModule(readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, filename);
};
const { EXAMPLES } = require("../lib/whyboard/examples.ts");
const { startLocal, checkLocal, askLocal } = require("../lib/whyboard/local.ts");
const { ModelBoard } = require("../lib/whyboard/model.ts");
const { handleBoardPost } = require("../lib/whyboard/http.ts");
const { requestStructuredModel, ModelProviderError } = require("../lib/tutor-provider-server.ts");

const check = (planId, stepId, text) => checkLocal({ action: "check", planId, stepId, text });
const physics = "angular-momentum";
const series = "geometric-series";
const harmonic = "simple-harmonic";
const origin = "http://localhost:3000";
const configured = { owner: "mock-owner", credential: { provider: "openai", model: "mock-math", apiKey: "private-test-token" } };
const defaultServices = () => ({ board: new ModelBoard(), loadSession: async () => configured, invoke: async () => assert.fail("unexpected model call") });
function post(body, services = defaultServices(), changes = {}, raw = false) {
  const request = new Request(origin + "/api/whyboard", { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", ...changes }, body: raw ? body : JSON.stringify(body) });
  return handleBoardPost(request, services);
}
const draft = (title, result) => ({ title, result, conclusion: result, hint: "把上一步的关系代入。" });
const modelPlan = () => ({ kind: "derivation", message: "", title: "配方法", subject: "数学", steps: [draft("移项", "$x^2+bx=-c$"), draft("配成平方", "$(x+b/2)^2=b^2/4-c$")], answer: "移项后配平方，再讨论实数根的条件。", sections: [], prerequisites: [], links:["平方恒等式"], suggestions: ["为什么要补上系数一半的平方？"] });
const modelConcept = () => ({ kind: "concept", message: "判别式刻画实根的情形。", title:"判别式", subject:"数学", steps:[], answer:"", suggestions:["零判别式怎样理解？"], links:["二次方程"], prerequisites:[], sections:[{title:"重根",body:"判别式为零，对应两个重合的实根。"},{title:"交点",body:"抛物线此时与横轴相切。"}] });
const modelStart = { action: "start", source: "model", question: "推导一般二次方程的配方形式" };

test("联网教案只能选择一级学科，首次使用的学科可以进入图谱",async()=>{
  const services = defaultServices();
  let existing = false;
  services.invoke = async (_credential,request)=>{
    if (request.name==="whyboard_start") {
      assert.deepEqual(request.input.subjects, existing ? ["化学"] : []);
      const allowed=request.schema.properties.subject.enum;
      for (const subject of ["数学","物理","生物","机械","计算机","其他"]) assert.ok(allowed.includes(subject));
      assert.ok(!allowed.includes("变分法"));
      assert.ok(!allowed.includes("计算机科学"));
      assert.match(request.instructions,/禁止新造学科/);
      return {...modelConcept(),title:"化学平衡",subject:existing?"理科":"Chemistry"};
    }
    assert.ok(existing,"首次学习不需要比对任何预置节点");
    return {decisions:request.input.candidates.map(item=>({id:item.id,relation:item.id==="atlas-chemistry"?"same":"none",
      reason:item.id==="atlas-chemistry"?"同一平衡概念。":""}))};
  };
  const request={...modelStart,question:"什么是化学平衡？",mode:"concept",atlasTopics:[]};
  const first=await (await post(request,services)).json();
  assert.equal(first.plan.subject,"化学");
  existing=true;
  const repeated=await (await post({...request,atlasTopics:[{id:"atlas-chemistry",title:"化学平衡",subject:"化学",summary:"正反应与逆反应的速率相等。"}]},services)).json();
  assert.equal(repeated.plan.atlas.topicId,"atlas-chemistry");
  assert.equal(repeated.plan.subject,"化学");
});

test("不遵从枚举的陌生学科标签只归入其他",async()=>{
  const services=defaultServices();
  services.invoke=async ()=>({...modelPlan(),subject:"AI 临时命名/我的第二套分类"});
  const response=await post(modelStart,services);
  assert.equal(response.status,200);
  assert.equal((await response.json()).plan.subject,"其他");
});

test("模型给变分法回复复合学科时，归入现有的数学学科",async()=>{
  const services=defaultServices();
  services.invoke=async (_credential,request)=>{
    if (request.name==="whyboard_start") return {...modelPlan(),title:"欧拉–拉格朗日方程",subject:"理论力学/变分法"};
    assert.equal(request.input.current.subject,"数学");
    return {decisions:request.input.candidates.map(item=>({id:item.id,relation:"none",reason:""}))};
  };
  const response=await post({...modelStart,question:"从变分法推导欧拉–拉格朗日方程",atlasTopics:[]},services);
  assert.equal(response.status,200);
  assert.equal((await response.json()).plan.subject,"数学");
});

test("模型仅返回有作答原句支持的图谱前置错因，同一前置点只保留一次", async () => {
  const services = defaultServices();
  const prerequisite = {id:"atlas-square",title:"完全平方公式",subject:"数学",summary:"展开平方时保留交叉项。"};
  const text = "(x+1)^2=x^2+1";
  const issue = {topicId:prerequisite.id,quote:text,feedback:"展开时漏掉了交叉项。",prompt:"展开 $(a+b)^2$。",reference:"$a^2+2ab+b^2$"};
  services.invoke = async (_credential, request) => {
    if (request.name==="whyboard_start") return modelPlan();
    assert.deepEqual(request.input.prerequisites,[prerequisite]);
    return {decision:"retry",message:"请核对平方展开。",targetStepId:"",branchSteps:[],
      prerequisiteMistakes:[{...issue,topicId:"unrelated"},{...issue,quote:"未提交的式子"},issue,issue]};
  };
  const {plan} = await (await post(modelStart,services)).json();
  const response = await post({action:"check",source:"model",planId:plan.id,stepId:"s1",text,prerequisites:[prerequisite]},services);
  assert.equal(response.status,200);
  const result = await response.json();
  assert.deepEqual(result.prerequisiteMistakes,[issue]);
});

test("步骤核对接受仅由附件组成的作答，并从中验证前置错因", async () => {
  const services = defaultServices();
  const prerequisite = { id: "atlas-square", title: "完全平方公式", subject: "数学", summary: "展开平方时保留交叉项。" };
  const issue = { topicId: prerequisite.id, quote: "(x+1)^2=x^2+1", feedback: "展开时漏掉了交叉项。", prompt: "展开 $(a+b)^2$。", reference: "$a^2+2ab+b^2$" };
  const materials = [{ name: "手写稿.png", text: issue.quote }];
  services.invoke = async (_credential, request) => {
    if (request.name === "whyboard_start") return modelPlan();
    assert.equal(request.name, "whyboard_check");
    assert.equal(request.input.text, "");
    assert.deepEqual(request.input.materials, materials);
    return { decision: "retry", message: "请核对平方展开。", targetStepId: "", branchSteps: [], prerequisiteMistakes: [issue] };
  };
  const { plan } = await (await post(modelStart, services)).json();
  const check = { action: "check", source: "model", planId: plan.id, stepId: "s1", text: "", prerequisites: [prerequisite] };
  const response = await post({ ...check, materials }, services);
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).prerequisiteMistakes, [issue]);
  assert.equal((await post(check, services)).status, 400);
  assert.equal((await post({ ...check, source: "local", materials }, services)).status, 400);
  assert.equal((await post({ ...check, materials: [{ name: "手写稿.md", text: "字".repeat(15_001) }] }, services)).status, 400);
});

test("开始联网学习时遵守附件数量与长度限制", async () => {
  const materials = [{ name: "课堂笔记.pdf", text: "# 已知条件\n\n$a=2$。" }];
  const services = defaultServices();
  services.invoke = async (_credential, request) => {
    assert.deepEqual(request.input.materials, materials);
    assert.equal(request.input.question, modelStart.question);
    return modelPlan();
  };
  assert.equal((await post({ ...modelStart, materials }, services)).status, 200);
  assert.equal((await post({ ...modelStart, source: "local", materials })).status, 400);
  assert.equal((await post({ ...modelStart, materials: Array(5).fill(materials[0]) })).status, 400);
  assert.equal((await post({ ...modelStart, materials: [{ ...materials[0], text: "字".repeat(6001) }] })).status, 400);
  const { attachmentDisplayName } = require("../lib/whyboard/attachments.ts");
  const markdown = [
    {name:"课程笔记.md",text:"字".repeat(15_000)},
    {name:attachmentDisplayName("长".repeat(158)+".MARKDOWN"),text:"字".repeat(15_000)},
  ];
  let received;
  const markdownServices = {...services, invoke: async (_credential, request) => {
    received = request.input.materials;
    return modelPlan();
  }};
  assert.equal((await post({ ...modelStart, materials:markdown },markdownServices)).status,200);
  assert.deepEqual(received,markdown);
  assert.equal((await post({ ...modelStart, materials:[{...markdown[0],text:"字".repeat(15_001)}] })).status,400);
});

test("联网新题逐项比对所有已有节点，再复用主题并返回前置、应用和相关关系", async () => {
  const atlasTopics = Array.from({length:60}, (_, index) =>
    ({id:`old-${index}`,title:`历史知识点 ${index}`,subject:"数学",summary:"用于全量覆盖验证。"}));
  const seen = new Set();
  const services = defaultServices();
  services.invoke = async (_credential, request) => {
    if (request.name === "whyboard_start") return modelPlan();
    assert.equal(request.name,"whyboard_atlas_compare");
    assert.equal(request.input.current.title,"配方法");
    const relations = {"old-1":"same", "old-2":"same", "old-3":"prerequisite", "old-4":"dependent", "old-5":"related"};
    return {decisions:request.input.candidates.map(({id})=>{
      assert.equal(seen.has(id),false);
      seen.add(id);
      return {id,relation:relations[id] ?? "none",reason:relations[id] ? "用平方恒等式解释配方的具体操作。" : ""};
    })};
  };
  const response = await post({...modelStart,atlasTopics},services);
  assert.equal(response.status,200);
  const {plan} = await response.json();
  assert.equal(seen.size,atlasTopics.length);
  assert.equal(plan.atlas.topicId,"old-1");
  assert.deepEqual(plan.atlas.mergedIds,["old-2"]);
  assert.deepEqual(plan.atlas.parentIds,["old-3"]);
  assert.deepEqual(plan.atlas.dependentIds,["old-4"]);
  assert.deepEqual(plan.atlas.relatedIds,["old-5"]);
});

test("缺少任何节点的比对结论时，不提交新图谱节点", async () => {
  const services = defaultServices();
  services.invoke = async (_credential,request) => request.name === "whyboard_start" ? modelPlan() : {decisions:[]};
  const response = await post({...modelStart,atlasTopics:[{id:"prior",title:"配方法应用",subject:"数学",summary:""}]},services);
  assert.equal(response.status,502);
  assert.match((await response.json()).message,/没有完成逐项图谱比对/);
});

for (const example of EXAMPLES) {
  test(`本地「${example.title}」的公开步骤均能完整重放`, () => {
    const { plan } = startLocal(example.question);
    assert.equal(plan.id, example.id);
    assert.equal(plan.source, "local");
    assert.ok(plan.answer.includes("$"));
    assert.ok(plan.suggestions.length);
    for (const [i, step] of plan.steps.entries()) {
      const reply = check(plan.id, step.id, step.result);
      assert.equal(reply.verdict, "next", JSON.stringify({ step, reply }));
      assert.deepEqual(reply.completedStepIds, [step.id]);
      assert.equal(reply.nextStepId, plan.steps[i + 1]?.id ?? null);
    }
  });
}

test("完整公式决定对错，拒绝反序叉乘、点乘、缺号、尾项、否定和矛盾", () => {
  const bad = [[physics, "definition", "角动量定义"], [physics, "definition", "L_O=p×r"], [physics, "definition", "L_O=r·p"],
    [physics, "definition", "L_O=rp"], [physics, "definition", "L_O=r×p+1"], [physics, "definition", "L_O=r×p=0"],
    [physics, "definition", "L_O=r×p 不成立"], [physics, "parallel", "v×p=1"], [physics, "torque-rate", "dL_O/dt=F×r"],
    [series, "difference", "(1-q)S_n=a_1(1+q^n)"], [harmonic, "restoring", "F=kx"], [harmonic, "frequency", "ω²=m/k"]];
  for (const [id, step, text] of bad) {
    const reply = check(id, step, text);
    assert.equal(reply.verdict, "retry", text);
    assert.deepEqual(reply.completedStepIds, []);
    assert.equal(reply.nextStepId, step);
  }
  assert.equal(check(physics, "definition", String.raw`\vec{r}\times\vec{p}=\vec{L}_O`).verdict, "next");
  const reversed = check(physics, "definition", String.raw`\vec L_O=\vec p\times\vec r`);
  assert.equal(reversed.verdict, "retry");
  assert.deepEqual(reversed.prerequisiteMistakes.map(issue=>issue.topicId), ["cross-product"]);
  assert.equal(check(physics, "definition", "我不确定应该怎样使用叉积").prerequisiteMistakes, undefined);
  assert.equal(check(physics, "definition", "L=−(p×r)").prerequisiteMistakes, undefined);
  assert.equal(check(harmonic, "frequency", String.raw`\omega=\sqrt{\frac{k}{m}}`).verdict, "next");
  assert.equal(check(physics, "parallel", "动量与速度平行，所以叉积为零。").verdict, "next");
});

test("提前得到主线子结论时跨步，单独 q=1 特例不能完成整题", () => {
  const skip = check(physics, "definition", "ΔL_O=∫τ_Odt");
  assert.equal(skip.verdict, "skip");
  assert.deepEqual(skip.completedStepIds, ["definition", "product", "parallel", "torque-rate", "impulse"]);
  assert.equal(skip.nextStepId, null);
  const skipPart = check(physics, "product", "v×p=0");
  assert.deepEqual(skipPart.completedStepIds, ["product", "parallel"]);
  assert.equal(skipPart.nextStepId, "torque-rate");
  assert.equal(check(series, "series", "q=1，S_n=n a_1").verdict, "retry");
  assert.equal(check(series, "quotient", "q=1，S_n=a_1(1-q^n)/(1-q)").verdict, "retry");
});

test("分量法替换未完成路径，逐个分量对时间求导后汇回力矩定理", () => {
  const branch = check(physics, "product", "L_z=xp_y-yp_x");
  assert.equal(branch.verdict, "branch");
  assert.equal(branch.plan.steps[0].id, "definition");
  assert.deepEqual(branch.completedStepIds, ["component"]);
  assert.equal(branch.nextStepId, "component-rate");
  assert.equal(branch.rejoinStepId, "torque-rate");
  assert.notEqual(branch.plan.id, physics);
  assert.ok(!branch.plan.steps.some(step => step.id === "parallel"));
  assert.ok(branch.plan.answer.includes("循环置换"));
  assert.equal(check(branch.plan.id, branch.nextStepId, "dL_z/dt=yF_x-xF_y").verdict, "retry");
  const inner = check(branch.plan.id, branch.nextStepId, "dL_z/dt=xF_y-yF_x");
  assert.equal(inner.verdict, "next");
  const merged = check(branch.plan.id, inner.nextStepId, String.raw`\frac{d\vec L_O}{dt}=\boldsymbol{\tau}_O`);
  assert.equal(merged.verdict, "rejoin");
  assert.equal(merged.nextStepId, "impulse");
  assert.equal(check(branch.plan.id, merged.nextStepId, "ΔL_O=∫τ_Odt").nextStepId, null);
});

test("裂项求和在中间子结论汇合，然后仍需解出商并补特殊情形", () => {
  const branch = check(series, "series", "(1-q)a_k=a_k-a_{k+1}");
  assert.equal(branch.verdict, "branch");
  const { plan } = branch;
  const second = check(plan.id, branch.nextStepId, "(1-q)S_n=a_1-a_{n+1}");
  assert.equal(second.verdict, "next");
  assert.equal(second.nextStepId, "difference");
  const merged = check(plan.id, second.nextStepId, "(1-q)S_n=a_1(1-q^n)");
  assert.equal(merged.verdict, "rejoin");
  assert.equal(merged.nextStepId, "quotient");
  assert.equal(check(plan.id, merged.nextStepId, "S_n=a_1(q^n-1)/(q-1)").nextStepId, "equal");
  assert.equal(check(plan.id, "equal", "q = 1，S_n = n a_1").nextStepId, null);
});

test("概念、本地追问和附上的草稿给出相应教学反馈", () => {
  assert.match(startLocal("什么是角动量定理？").message, /角动量/);
  assert.throws(() => startLocal("如何理解熵？"), /配置模型/);
  assert.throws(() => startLocal("从角动量定理推导开普勒第二定律"), /配置模型/);
  assert.match(askLocal({ action: "ask", planId: physics, stepId: "parallel", question: "为什么速度与动量的叉积为零？" }).message, /动量/);
  assert.match(askLocal({ action: "ask", planId: physics, stepId: "definition", draft: "L_O=p×r", question: "检查这一步" }).message, /核对/);
});

test("本地预置入口关闭，旧会话仍能读取并且不调用模型", async () => {
  let reads = 0;
  const services = { ...defaultServices(), loadSession: async () => { reads++; return configured; } };
  const response = await post({ action: "start", question: EXAMPLES[0].question }, services);
  assert.equal(response.status, 409);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store");
  const unknown = await post({ action: "start", question: "推导二次方程的根" }, services);
  assert.equal(unknown.status, 409);
  assert.match((await unknown.json()).message, /连接模型/);
  assert.equal((await post({ action: "check", planId: "model-unused", stepId: "s1", text: "x=1" }, services)).status, 404);
  assert.equal((await post({ action: "ask", planId: physics, question: "为什么要使用固定点 O？" }, services)).status, 200);
  const fromShell = body => new Request(origin + "/api/whyboard", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  assert.equal((await handleBoardPost(fromShell({ action: "start", question: EXAMPLES[0].question }), services)).status, 409);
  assert.equal((await handleBoardPost(fromShell(modelStart), services)).status, 403);
  assert.equal(reads, 0);
});

test("HTTP 在请求模型前处理来源、JSON、体积、枚举及步骤边界", async () => {
  const services = defaultServices();
  const local = { action: "start", question: "角动量定理" };
  assert.equal((await post(local, services, { Origin: "https://elsewhere.invalid" })).status, 403);
  assert.equal((await post(local, services, { "Content-Type": "text/plain" })).status, 415);
  assert.equal((await post("{broken", services, {}, true)).status, 400);
  assert.equal((await post("x".repeat(1_000_001), services, {}, true)).status, 413);
  assert.equal((await post({ ...local, source: "auto" }, services)).status, 400);
  assert.equal((await post({ ...local, apiKey: "untrusted-value" }, services)).status, 400);
  assert.equal((await post({ ...local, question: " " }, services)).status, 400);
  assert.equal((await post({ action: "check", planId: physics, stepId: "other", text: "test" }, services)).status, 409);
  assert.equal((await post(modelStart, { ...services, loadSession: async () => null })).status, 409);
});

test("显式选择模型后，结构化 provider 支持自定义题、分题、针对草稿的追问与合法跳步", async () => {
  const prompts = [];
  const outputs = [modelPlan(), { message: "先看一次项系数。" }, { decision: "match", targetStepId: "s2", message: "得到了平方形式。", branchSteps: [] }, modelConcept()];
  const services = { ...defaultServices(), invoke: (credentials, call) => requestStructuredModel(credentials, call, async (_url, options) => {
    assert.equal(options.headers.get("authorization"), `Bearer ${configured.credential.apiKey}`);
    assert.ok(options.signal instanceof AbortSignal);
    assert.equal(options.redirect, "error");
    const body = JSON.parse(options.body);
    assert.equal(body.store, false);
    assert.equal(body.text.format.strict, true);
    assert.ok(!options.body.includes(configured.credential.apiKey));
    prompts.push(JSON.parse(body.input));
    return Response.json({ status: "completed", output: [{ content: [{ type: "output_text", text: JSON.stringify(outputs.shift()) }] }] });
  }) };
  const started = await post(modelStart, services);
  const { plan } = await started.json();
  assert.equal(plan.question, modelStart.question);
  assert.equal(plan.source, "model");
  assert.deepEqual(plan.steps.map(step => step.id), ["s1", "s2"]);
  const ask = { action: "ask", source: "model", planId: plan.id, stepId: "s1", question: "中间项呢？", draft: "x²+bx=-c", history: [{ role: "user", content: "什么叫配方？" }] };
  assert.equal((await (await post(ask, services)).json()).kind, "answer");
  assert.equal(prompts[1].draft, ask.draft);
  assert.deepEqual(prompts[1].history, ask.history);
  assert.deepEqual(Object.keys(prompts[0]), ["question"]);
  const judged = await (await post({ action: "check", source: "model", planId: plan.id, stepId: "s1", text: "(x+b/2)^2=b^2/4-c" }, services)).json();
  assert.equal(judged.verdict, "skip");
  assert.equal(judged.nextStepId, null);
  const concept = await (await post({ ...modelStart, question: "什么是判别式？" }, services)).json();
  assert.equal(concept.kind, "concept");
});

test("推导可清理公式定界符，并保留两条并列的物理结论",async()=>{
  const question="我想推导动能是力在空间上的累积，动量是力在时间上的累积";
  const start={...modelStart,question,atlasTopics:[]};
  const output={...modelPlan(),title:"功和冲量",subject:"物理",message:"下面对比两种累积。",
    prerequisites:[{title:"牛顿第二定律",body:"合力是动量对时间的导数。"}],
    steps:[
      draft("动量变化",String.raw`\(\Delta\mathbf p=\int \mathbf F_{\rm net}\,dt\)`),
      draft("动能变化",String.raw`\[\Delta K=\int \mathbf F_{\rm net}\cdot d\mathbf r\]`),
      draft("并列结论",String.raw`$$\Delta K=W_{\rm net}$$ 且 $\Delta\mathbf p=\mathbf I_{\rm net}$`),
    ],
    answer:"推导得到动能变化等于合力做功，动量变化等于合力冲量。",
  };
  const services={...defaultServices(),invoke:async()=>output};
  const response=await post(start,services);
  assert.equal(response.status,200);
  const {plan}=await response.json();
  assert.equal(plan.subject,"物理");
  assert.deepEqual(plan.steps.map(s=>s.conclusion),[
    String.raw`$\Delta\mathbf p=\int \mathbf F_{\rm net}\,dt$`,
    String.raw`$\Delta K=\int \mathbf F_{\rm net}\cdot d\mathbf r$`,
    String.raw`$\Delta K=W_{\rm net}\quad\text{且}\quad \Delta\mathbf p=\mathbf I_{\rm net}$`,
  ]);
  assert.deepEqual(plan.atlas.parentIds,[]);
  const broken={...output,steps:[{...output.steps[0],conclusion:"因此已经推导完毕"},...output.steps.slice(1)]};
  const invalid=await post(start,{...services,invoke:async()=>broken});
  assert.equal(invalid.status,502);
  assert.match((await invalid.json()).message,/第 1 步的结论/);
});

test("模型的教案、追问和检查反馈在 API 返回前自动整理公式",async()=>{
  const reply=String.raw`动量 \(p=mv\)。`+"\n"+String.raw`$$W=\Delta K$$`+"\n正文仍完整。";
  const formatted=String.raw`动量 $p=mv$。`+"\n$$\n"+String.raw`W=\Delta K`+"\n$$\n正文仍完整。";
  const services={
    ...defaultServices(),
    invoke:async (_credential,request)=>{
      if (request.name==="whyboard_start") return {...modelPlan(),answer:reply,steps:[draft("移项",String.raw`\(x^2+bx=-c\)`),modelPlan().steps[1]]};
      if (request.name==="whyboard_ask") return {message:reply};
      return {decision:"retry",message:reply,targetStepId:"",branchSteps:[],prerequisiteMistakes:[]};
    },
  };
  const {plan}=await (await post(modelStart,services)).json();
  assert.equal(plan.answer,formatted);
  assert.equal(plan.steps[0].result,"$x^2+bx=-c$");
  const context={source:"model",planId:plan.id,stepId:"s1"};
  const asked=await (await post({...context,action:"ask",question:"怎样推导？"},services)).json();
  assert.equal(asked.message,formatted);
  const checked=await (await post({...context,action:"check",text:"x=1"},services)).json();
  assert.equal(checked.message,formatted);
});

test("模型分支有新的服务端标识，在原路径的指定节点汇合", async () => {
  let output = modelPlan();
  const services = { ...defaultServices(), invoke: async () => output };
  const { plan } = await (await post(modelStart, services)).json();
  const turn = { action: "check", source: "model", planId: plan.id, stepId: "s1", text: "我先引入 y=x+b/2" };
  output = { decision: "branch", message: "换元也可以。", targetStepId: "s2", branchSteps: [draft("换元", "$y=x+b/2$"), draft("展开", "$x=y-b/2$")] };
  const branch = await (await post(turn, services)).json();
  assert.equal(branch.verdict, "branch");
  assert.equal(branch.rejoinStepId, "s2");
  assert.notEqual(branch.plan.id, plan.id);
  assert.equal(branch.plan.steps.length, 3);
  output = { decision: "match", targetStepId: "s2", message: "两种方法得到同一等式。", branchSteps: [] };
  const merged = await (await post({ ...turn, planId: branch.plan.id, stepId: branch.nextStepId }, services)).json();
  assert.equal(merged.verdict, "rejoin");
  assert.equal(merged.nextStepId, null);
});

test("模型格式、目标索引、密钥回显和供应商错误均被验证并隔离", async () => {
  const services = defaultServices();
  for (const bad of [null, { kind: "derivation" }, { ...modelPlan(), steps: [null, null] }, { ...modelPlan(), suggestions: [""] }, { ...modelPlan(), answer: "![pixel](https://example.invalid/p)" }, { ...modelPlan(), answer: configured.credential.apiKey }]) {
    const invalid = await post(modelStart, { ...services, invoke: async () => bad });
    assert.equal(invalid.status, 502);
    assert.ok(!(await invalid.text()).includes(configured.credential.apiKey));
  }
  const { plan } = await (await post(modelStart, { ...services, invoke: async () => modelPlan() })).json();
  for (const targetStepId of ["missing", "s1"]) {
    const invalid = await post({ action: "check", source: "model", planId: plan.id, stepId: "s2", text: "x=1" }, { ...services, invoke: async () => ({ decision: "match", message: "ok", targetStepId, branchSteps: [] }) });
    assert.equal(invalid.status, 502);
  }
  const privateTurn = { action: "ask", source: "model", planId: plan.id, question: "这一步？" };
  assert.equal((await post(privateTurn, { ...services, loadSession: async () => ({ ...configured, owner: "other-owner" }) })).status, 410);
  assert.equal((await post(privateTurn, { ...services, loadSession: async () => ({ ...configured, credential: { ...configured.credential, model: "other" } }) })).status, 409);
  const failure = await post(modelStart, { ...services, invoke: async () => { throw new Error(configured.credential.apiKey); } });
  assert.equal(failure.status, 503);
  assert.ok(!(await failure.text()).includes(configured.credential.apiKey));
  const timeout = await post(modelStart, { ...services, invoke: async () => { throw new ModelProviderError("openai", "timeout"); } });
  assert.equal(timeout.status, 504);
});

test("同一凭证会话并发与分钟预算均有限制，失败后可重新提交", async () => {
  const services = defaultServices();
  let unblock, entered;
  const entry = new Promise(done => { entered = done; });
  const pending = post(modelStart, { ...services, invoke: async () => { entered(); return new Promise(done => { unblock = done; }); } });
  await entry;
  assert.equal((await post(modelStart, services)).status, 429);
  unblock(modelConcept());
  assert.equal((await pending).status, 200);
  for (let i = 1; i < 24; i++) assert.equal((await post(modelStart, { ...services, invoke: async () => modelConcept() })).status, 200);
  assert.equal((await post(modelStart, services)).status, 429);
});

test("图谱导入依据原文提炼知识点，并逐项检查已有节点", async () => {
  const {handleAtlasImport} = require("../lib/knowledge-atlas/import-server.ts");
  const text = "拉格朗日量由动能减去势能得到。";
  const point = {id:"p1",title:"拉格朗日量",summary:text,quote:text,subject:"物理",mode:"concept"};
  let compared = false;
  const deps = {load:async()=>configured,invoke:async (_credential, call)=>{
    if (call.name==="whyboard_atlas_extract") {
      assert.equal(call.input.text,text);
      return {topics:[point,{...point,id:"p2",title:"无关条目",quote:"文件中没有此句。"}],links:[{from:"p2",to:"p1",kind:"prerequisite"}]};
    }
    assert.equal(call.name,"whyboard_atlas_import_compare");
    assert.deepEqual(call.input.topics.map(topic=>topic.topic),[1]);
    assert.deepEqual(call.input.candidates.map(candidate=>candidate.candidate),[1]);
    assert.ok(!JSON.stringify(call.input).includes("atlas-energy"));
    return {comparisons:compared ? [] : [{candidate:1,matches:[{topic:1,relation:"prerequisite"}]}]};
  }};
  const send = body => handleAtlasImport(new Request(origin+"/api/atlas/import",{
    method:"POST", headers:{Origin:origin,"Content-Type":"application/json"}, body:JSON.stringify(body),
  }),deps);
  const extracted = await send({action:"extract",text,name:"课程笔记.md"});
  assert.equal(extracted.status,200);
  assert.deepEqual(await extracted.json(),{topics:[point],links:[]});
  const candidate = {id:"atlas-energy",title:"势能",summary:"取决于物体位置的能量。",subject:"物理"};
  const {quote,mode,...topic} = point;
  assert.equal(quote,text);
  assert.equal(mode,"concept");
  const compare = {action:"compare",topics:[topic],candidates:[candidate]};
  const linked = await send(compare);
  assert.deepEqual((await linked.json()).comparisons,[{id:"atlas-energy",matches:[{id:"p1",relation:"prerequisite"}]}]);
  compared = true;
  assert.equal((await send(compare)).status,502);
  assert.equal((await send({action:"extract",text:"字".repeat(6001),name:"课程笔记.md"})).status,400);
});

test("同一名词的性质与判定保存在一个图谱节点，推导句式不能成为节点",async()=>{
  const {handleAtlasImport}=require("../lib/knowledge-atlas/import-server.ts");
  const property="势能沿径向的变化率等于径向力分量的负值。";
  const criterion="保守力沿闭合路径做功为零，可以定义势能。";
  const text=property+"\\n"+criterion;
  const base={title:"势能",summary:"势能与保守力的功有关。",subject:"物理",mode:"concept"};
  const deps={load:async()=>configured,invoke:async (_credential,call)=>{
    assert.match(call.instructions,/名词或名词短语/);
    return {
      topics:[
        {...base,id:"p1",quote:property,details:[{kind:"property",body:property,quote:property}]},
        {...base,id:"p2",quote:criterion,details:[
          {kind:"criterion",body:criterion,quote:criterion},
          {kind:"derivation",body:"无原文推导",quote:"这里没有原文依据。"},
        ]},
        {...base,id:"p3",title:"保守力与势能的关系",quote:criterion},
        {...base,id:"p4",title:"从牛顿第二定律推导动能定理",quote:criterion},
      ],
      links:[{from:"p1",to:"p2",kind:"related"}],
    };
  }};
  const response=await handleAtlasImport(new Request(origin+"/api/atlas/import",{
    method:"POST",headers:{Origin:origin,"Content-Type":"application/json"},
    body:JSON.stringify({action:"extract",text,name:"势能.md"}),
  }),deps);
  assert.equal(response.status,200);
  const {topics,links}=await response.json();
  assert.deepEqual(topics.map(topic=>topic.title),["势能"]);
  assert.deepEqual(topics[0].details.map(item=>item.kind),["property","criterion"]);
  assert.deepEqual(links,[]);
});

test("从已导入知识点开始学习时，模型会收到资料原文",async()=>{
  const materialReference="来源：课程笔记.md\n拉格朗日量由动能减去势能得到。";
  const services={...defaultServices(),invoke:async (_credential, call)=>{
    assert.equal(call.input.materialReference,materialReference);
    return modelPlan();
  }};
  assert.equal((await post({...modelStart,materialReference},services)).status,200);
  assert.equal((await post({...modelStart,source:"local",materialReference},services)).status,400);
});

test("从详情开始学习时，即使模型标题不同，教案归到所选图谱节点", async()=>{
  const studyFocus={id:"derivation",label:"公式推导",mode:"derivation"};
  const candidates=[{id:"atlas-square",title:"二次方程",subject:"数学",summary:"二次多项式方程。"}];
  const services={...defaultServices(),invoke:async (_credential,call)=>{
    if(call.name==="whyboard_start") return modelPlan();
    assert.equal(call.name,"whyboard_atlas_compare");
    assert.deepEqual(call.input.candidates,candidates);
    return {decisions:[{id:"atlas-square",relation:"none",reason:""}]};
  }};
  const response=await post({...modelStart,mode:"derivation",atlasTarget:"atlas-square",atlasTopics:candidates,studyFocus},services);
  assert.equal(response.status,200);
  const {plan}=await response.json();
  assert.equal(plan.atlas.topicId,"atlas-square");
  assert.deepEqual(plan.atlas.studyFocus,studyFocus);
});

test("图谱重新整理支持将细节归入新名词节点，并校验来源",async()=>{
  const {handleAtlasImport}=require("../lib/knowledge-atlas/import-server.ts");
  const candidates=[{id:"atlas-radial",title:"势能沿径向变化",subject:"物理",summary:"径向力与势能斜率的关系。"}];
  const response=await handleAtlasImport(new Request(origin+"/api/atlas/import",{
    method:"POST",headers:{Origin:origin,"Content-Type":"application/json"},
    body:JSON.stringify({action:"reorganize",candidates}),
  }),{load:async()=>configured,invoke:async(_credential,query)=>{
    assert.equal(query.name,"whyboard_atlas_reorganize");
    assert.equal(query.input.candidates[0].number,1);
    return {edits:[{from:1,to:0,title:"势能",subject:"物理",kind:"property",body:"径向力与势能的关系",reason:"归入势能。"}]};
  }});
  assert.equal(response.status,200);
  const {edits}=await response.json();
  assert.deepEqual(edits,[{from:"atlas-radial",fromTitle:"势能沿径向变化",to:"",title:"势能",subject:"物理",
    kind:"property",body:"径向力与势能的关系",reason:"归入势能。"}]);
});
