import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import ts from 'typescript';

const require = createRequire(import.meta.url);
require.extensions['.ts'] = (module, filename) => {
  const original = module.require.bind(module);
  module.require = name => name === 'server-only' ? {} : original(name);
  const { outputText } = ts.transpileModule(readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  module._compile(outputText, filename);
};
const { handleBoardPost } = require('../lib/whyboard/http.ts');
const { ModelBoard } = require('../lib/whyboard/model.ts');
const { startLocal } = require('../lib/whyboard/local.ts');
const { EXAMPLES } = require('../lib/whyboard/examples.ts');

const origin = 'http://localhost:3000';
const owner = { owner: 'learner-A', credential: { provider: 'openai', model: 'test-model', apiKey: 'test-dedicated-value' } };
const local = { board: new ModelBoard(), loadSession: async () => assert.fail('本地模式不能读取账户配置'), invoke: async () => assert.fail('本地模式不能外发') };
const memory = '角动量定理｜薄弱\n曾写错：叉积次序有误；记录：L=p×r\n曾追问：参考点要固定吗？\n等比数列求和｜薄弱\n曾写错：跨主题私有片段';
const angular = 'concept:angular-momentum';
async function post(body, services = local) {
  const request = new Request(origin + '/api/whyboard', { method: 'POST', headers: { Origin: origin, 'Content-Type':'application/json' }, body: JSON.stringify(body) });
  const response = await handleBoardPost(request, services);
  return { status: response.status, data: await response.json() };
}
function modelService() {
  return { board: new ModelBoard(), loadSession: async () => owner, invoke: async () => assert.fail('未设置测试响应') };
}
const modelConcept = () => ({ kind:'concept', title:'圆的弧度', subject:'数学', message:'单位圆上的弧长给出圆心角的弧度数。',
  prerequisites:[{title:'圆心角', body:'顶点在圆心，两条边分别沿半径。'}],
  sections:[{title:'弧长与半径', body:'弧度数等于弧长除以半径。'},{title:'一周的弧度',body:'一周对应的弧长为半径的 $2\\pi$ 倍。'}],
  links:['三角函数'],suggestions:['半径改变时弧度数怎样变化？'],steps:[],answer:'' });
const modelDerivation = () => ({ kind:'derivation',title:'圆的弧度',subject:'数学',message:'',prerequisites:[],sections:[],links:['三角函数'],suggestions:['怎样求弧长？'],
  steps:[{title:'定义角度',hint:'将弧长除以半径。',result:'按定义求角度。',conclusion:'$t=s/r$'},{title:'移项',hint:'同乘半径。',result:'求得弧长。',conclusion:'$s=rt$'}],answer:'将弧度的定义式乘以半径。'});
const modelGrade = (annotations=[],missing=[]) => ({passed:!annotations.length && !missing.length,summary:'核对此处的定义。',annotations,missing});

const prerequisiteTitles = { vectors:'向量','cross-product':'叉积',momentum:'动量',torque:'力矩',derivative:'导数',
  'hookes-law':'胡克定律','angular-frequency':'角频率',sequence:'数列','common-ratio':'公比','index-shift':'错位相减' };

test('旧版教案的自动分类和手动模式仍可作为历史资料读取', async () => {
  for (const [id,title] of [...Object.entries(prerequisiteTitles), ...EXAMPLES.map(item => [item.id,item.title])]) {
    const data = startLocal(`什么是${title}？`,'concept');
    assert.equal(data.kind,'concept');
    assert.ok(data.message.trim());
    assert.equal(data.plan.id,`concept:${id}`);
    assert.equal(data.plan.source,'local');
    assert.ok(data.plan.sections.length>=2 && data.plan.sections.every(s=>s.id && s.body));
    assert.equal(new Set(data.plan.sections.map(s=>s.id)).size,data.plan.sections.length);
    assert.ok(data.plan.prerequisites.every(p=>data.plan.prerequisiteNotes.find(n=>n.title===p)?.body));
  }
  for (const q of ['角动量的物理意义','什么是角动量？','公比是什么','如何理解简谐振动']) {
    assert.equal(startLocal(q).kind,'concept',q);
  }
  assert.equal(startLocal(EXAMPLES[0].question,'concept').kind,'concept');
  assert.equal(startLocal('如何理解角动量？','derivation').kind,'derivation');
  assert.equal((await post({action:'start',mode:'concept',question:'什么是曲率张量'})).status,409);
  assert.equal((await post({action:'start',mode:'unknown',question:'角动量'})).status,400);
  assert.equal((await post({action:'start',mode:null,question:'角动量'})).status,400);
});

test('三条主线和两条分支只用子结论画进度并提供可执行提示', async () => {
  const plans=[];
  for (const e of EXAMPLES) plans.push(startLocal(e.question).plan);
  for (const [planId,stepId,text] of [['angular-momentum','definition','L_z=xp_y-yp_x'],['geometric-series','series','(1-q)a_k=a_k-a_{k+1}']]) {
    const {data} = await post({action:'check',planId,stepId,text});
    assert.equal(data.verdict,'branch'); plans.push(data.plan);
  }
  for (const plan of plans) {
    assert.ok(plan.links.length);
    for (const step of plan.steps) {
      assert.match(step.conclusion,/^\$[^$\n]+\$$/);
      assert.doesNotMatch(step.hint,/[?？]/);
    }
  }
});

test('选段必须来自服务端保存的段落，询问不同段落得到针对性解释', async () => {
  const {plan} = startLocal('角动量','concept');
  const req = {action:'conceptAsk',planId:plan.id,question:'这一段怎样理解？'};
  const answers = [];
  for (const s of plan.sections) {
    const {status,data} = await post({...req,sectionId:s.id,quote:s.body.slice(0,18)});
    assert.equal(status,200); assert.ok(data.message.includes(s.title)); answers.push(data.message);
  }
  assert.equal(new Set(answers).size,plan.sections.length);
  for (const extra of [{sectionId:'wrong'}, {quote:'编造的课文原句'}, {sectionId:'s1',quote:plan.sections[1].body}]) {
    assert.equal((await post({...req,...extra})).status,409);
  }
  assert.equal((await post({...req,planId:'model-id'})).status,404);
});

test('批阅保留输入空白和表情的 UTF-16 索引，遗漏只写入补充清单', async () => {
  const text=' \n🚲 角动量是标量。\n角动量是标量。';
  const grade=(await post({action:'grade',planId:angular,text})).data;
  assert.equal(grade.passed,false);
  assert.equal(grade.annotations.length,2);
  assert.deepEqual(grade.annotations.map(a=>a.start),[text.indexOf('角动量是标量'),text.lastIndexOf('角动量是标量')]);
  assert.ok(grade.annotations.every(mark=>mark.quote===text.slice(mark.start,mark.end) && mark.comment));
  assert.ok(grade.missing.length);
  const partial=await post({action:'grade',planId:angular,text:'关于固定点 O，角动量是位矢与动量的叉积。'});
  assert.equal(partial.data.passed,false); assert.equal(partial.data.annotations.length,0); assert.ok(partial.data.missing.length);
  const negated=await post({action:'grade',planId:angular,text:'“角动量是标量”的说法是错的。'});
  assert.deepEqual(negated.data.annotations,[]);
  const empty=await post({action:'grade',planId:angular,text:'  '}); assert.equal(empty.status,400);
  assert.equal((await post({action:'grade',planId:angular,text:'字'.repeat(6001)})).status,400);
});

test('三道主题的正确自由复述通过，具体误解被贴上原文批注', async () => {
  for (const [id,correct,wrong] of [
    ['angular-momentum','关于同一固定点的角动量是位矢和动量的叉积。角动量变化率等于合外力矩；合外力矩为零时角动量守恒。','角动量是标量。'],
    ['geometric-series','后一项是前一项乘同一个公比。同乘公比使两行错位，相减后消去中间项。若 q=1，总和是项数乘以首项。','公比为1时仍可以除以1-q。'],
    ['simple-harmonic','从平衡位置量位移，加速度大小与位移大小成正比且方向相反，位移随时间作余弦变化。平衡位置的速率最大，端点速度为零。','经过平衡位置时速度为零。'],
  ]) {
    const request={action:'grade',planId:`concept:${id}`};
    const passed=(await post({...request,text:correct})).data;
    assert.ok(passed.passed, JSON.stringify(passed)); assert.deepEqual(passed.annotations,[]);
    const retry=(await post({...request,text:wrong})).data;
    assert.ok(retry.annotations.length,wrong);
  }
});

test('学习历史有界，按主题召回一条错误记录并给出下一步', async () => {
  const started=startLocal(EXAMPLES[0].question,'auto',memory);
  assert.match(started.plan.suggestions[0],/上次/);
  for (const request of [{action:'ask',planId:'angular-momentum'},{action:'conceptAsk',planId:angular}]) {
    const req={...request,question:'我上次错在哪里？'};
    const {data} = await post({...req,memory});
    assert.match(data.message,/L=p×r/); assert.match(data.message,/左边/);
    assert.doesNotMatch(data.message,/跨主题私有片段|曾追问/);
    assert.match((await post(req)).data.message,/没有.*错因/);
    assert.equal((await post({...req,memory:'x'.repeat(1201)})).status,400);
  }
  const unrelated=await post({action:'conceptAsk',planId:'concept:simple-harmonic',question:'之前哪一步需要复习？',memory});
  assert.match(unrelated.data.message,/没有.*错因/);
});

test('模型自定义概念的教案、选段和批阅都使用同一凭证所属的教材', async () => {
  const service=modelService(); const calls=[];
  const responses=[modelConcept(),{message:'同一角度所对的弧长随半径成比例变化。'},modelGrade([{quote:'弧度等于半径',occurrence:1,comment:'应用弧长除以半径。'}])];
  service.invoke=async (_credential,call)=>{ calls.push(call); return responses.shift(); };
  const started=await post({action:'start',mode:'concept',question:'怎样理解弧度？',source:'model',memory},service);
  assert.equal(started.status,200); assert.equal(started.data.plan.source,'model');
  const {plan}=started.data;
  assert.deepEqual(plan.prerequisites,['圆心角']);
  const read={action:'conceptAsk',source:'model',planId:plan.id,sectionId:'s1',question:'为什么要除以半径？',quote:'弧长除以半径',memory,history:[{role:'user',content:'我记得是一个比值。'}]};
  assert.equal((await post({...read,quote:'当前教材没有这句话'},service)).status,409);
  assert.equal(calls.length,1);
  assert.equal((await post(read,service)).status,200);
  assert.equal(calls[1].input.selectedSectionId,'s1'); assert.equal(calls[1].input.quote,read.quote);
  assert.deepEqual(calls[1].input.history,read.history); assert.equal(calls[1].input.learningHistory.notes,memory);
  assert.ok(!calls[1].instructions.includes(memory));
  const text='  🌙 弧度等于半径。弧度等于半径。  ';
  const graded=await post({action:'grade',source:'model',planId:plan.id,text,memory},service);
  assert.equal(graded.status,200); assert.equal(calls[2].input.submitted,text);
  assert.equal(graded.data.annotations[0].start,text.lastIndexOf('弧度等于半径'));
  assert.equal((await post(read,{...service,loadSession:async()=>({...owner,owner:'learner-B'})})).status,410);
  assert.equal((await post({action:'check',source:'model',planId:plan.id,stepId:'s1',text:'x=2'},service)).status,409);
  assert.ok(calls.every(call=>!JSON.stringify(call).includes(owner.credential.apiKey)));
});

test('拒绝错位、虚构、交叠、越界或矛盾的模型批注，修正后可重试', async () => {
  const service=modelService();
  let response=modelConcept(); service.invoke=async()=>response;
  const {data:{plan}}=await post({action:'start',source:'model',mode:'concept',question:'弧度'},service);
  const text='  🌙 弧度等于半径。';
  const req={action:'grade',source:'model',planId:plan.id,text};
  const mark={quote:'弧度等于半径',occurrence:0,comment:'核对定义。'};
  for (const bad of [[{...mark,quote:'教材拼出的句子'}],[{...mark,start:0,end:4}],[{...mark,occurrence:4}],[{...mark,occurrence:-1}],[mark,{...mark,quote:'半径'}],[mark,mark]]) {
    response=modelGrade(bad);const {status,data}=await post(req,service);
    assert.equal(status,502,JSON.stringify(bad));assert.ok(data.message);assert.ok(!data.annotations);
  }
  response=modelGrade([{...mark,comment:'未说明半径需要为正。'}]);
  const omission=await post(req,service);
  assert.deepEqual(omission.data.annotations,[]);assert.deepEqual(omission.data.missing,['未说明半径需要为正。']);
  response=modelGrade([{...mark,quote:'🌙'.slice(1)}]);assert.equal((await post(req,service)).status,502);
  response={...modelGrade([mark]),passed:true};assert.equal((await post(req,service)).status,502);
  response=modelGrade([],['请说明弧长与半径的关系。']);
  const repaired=await post(req,service);assert.equal(repaired.status,200);assert.deepEqual(repaired.data.annotations,[]);
  response=modelGrade([mark]);assert.equal((await post(req,service)).status,200);
});

test('联网模式中纯历史回顾直接读取实际问题，两个模式均不产生额外模型请求',async()=>{
  const service=modelService();let count=0;let raw=modelConcept();
  service.invoke=async()=>{count++;return raw;};
  for (const [mode,startOutput,action] of [['concept',modelConcept(),'conceptAsk'],['derivation',modelDerivation(),'ask']]) {
    raw=startOutput;
    const {data:{plan}}=await post({action:'start',source:'model',mode,question:'圆的弧度'},service);
    const baseline=count;
    const question={action,source:'model',planId:plan.id,question:'之前哪一步需要复习？'};
    const recall=await post({...question,memory:'圆的弧度｜薄弱\n曾写错：把半径与弧长相乘；记录：角度=弧长×半径'},service);
    assert.equal(recall.status,200);assert.match(recall.data.message,/角度=弧长×半径/);assert.equal(count,baseline);
    assert.match((await post(question,service)).data.message,/没有.*错因/);assert.equal(count,baseline);
    raw={message:'圆心角是顶点在圆心的角。'};
    assert.equal((await post({...question,question:'给我一个不同的例子。'},service)).status,200);assert.equal(count,baseline+1);
  }
});

test('模型教案符合指定类别，拒绝缺少正文、陈述式提示或子结论的响应',async()=>{
  const service=modelService();
  for (const [mode,output] of [['concept',modelDerivation()],['derivation',modelConcept()],['concept',{...modelConcept(),sections:[]}],['derivation',{...modelDerivation(),steps:[{...modelDerivation().steps[0],hint:'该怎么做？'},modelDerivation().steps[1]]}],['derivation',{...modelDerivation(),steps:modelDerivation().steps.map(s=>({...s,conclusion:s.result}))}]]) {
    service.invoke=async()=>output;
    assert.equal((await post({action:'start',source:'model',mode,question:'弧度'},service)).status,502);
  }
});
