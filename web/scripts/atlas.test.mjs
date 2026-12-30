import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
require.extensions[".ts"] = (module, file) => {
  const source = readFileSync(file, "utf8");
  module._compile(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, file);
};
const { getTopic, getAtlasTopic, topics } = require("../lib/knowledge-atlas/topics.ts");
const { buildAtlas, placeAtlas, nodeSize } = require("../lib/knowledge-atlas/graph.ts");
const { foldMemory, DAY } = require("../lib/learning-agent/state.ts");

const memory = (topicId, title, changes = {}) => ({ topicId, title, parentIds: [], source: "model", status: "learned", lastAt: 1, ...changes });

function assertLeftToRight(atlas) {
  const graph = placeAtlas(atlas);
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  assert.equal(nodes.size, atlas.nodes.length, "every topic is placed");
  for (const edge of graph.edges) {
    assert.ok(!edge.path.includes("NaN"));
    if (edge.kind === "prerequisite") assert.ok(nodes.get(edge.from).x + nodeSize.width < nodes.get(edge.to).x, `${edge.from} comes before ${edge.to}`);
  }
  for (const [index, first] of graph.nodes.entries()) {
    assert.ok(first.x >= 0 && first.y >= 0 && first.x + nodeSize.width <= graph.width && first.y + nodeSize.height <= graph.height);
    for (const second of graph.nodes.slice(index + 1)) {
      assert.ok(Math.abs(first.x - second.x) >= nodeSize.width || Math.abs(first.y - second.y) >= nodeSize.height, `${first.title} overlaps ${second.title}`);
    }
  }
  return graph;
}

test("目录中的每个节点都有明确的学习模式、题面和上游定义", () => {
  assert.deepEqual(topics.filter(node => node.mode === "derivation").map(node => node.id).sort(), ["angular-momentum", "geometric-series", "simple-harmonic"]);
  for (const topic of topics) {
    assert.strictEqual(getTopic(topic.title), topic);
    assert.strictEqual(getTopic(`concept:${topic.id}`), topic);
    assert.strictEqual(getTopic(`${topic.id}:1`), topic);
    assert.ok(topic.question && topic.summary && topic.source === "local");
    for (const id of [...topic.parentIds, ...topic.relatedIds]) assert.ok(getTopic(id));
  }
  assert.equal(getTopic("未收录的知识点"), undefined);
});

test("空白图谱没有预置题，学习产生的节点按学科分层", () => {
  assert.deepEqual(buildAtlas([]),{nodes:[],edges:[]});
  assert.equal(getAtlasTopic("angular-momentum",[]),undefined);
  const fixture=topics.map(topic=>memory(topic.id,topic.title,{
    subject:topic.subject,parentIds:topic.parentIds,relatedIds:topic.relatedIds,status:"unlearned",
  }));
  const atlas=buildAtlas(fixture);
  const placed=assertLeftToRight(atlas);
  assert.equal(Math.max(...placed.nodes.map(node=>node.rank)),3);
  assert.deepEqual(placed,placeAtlas(atlas));
  assert.deepEqual(placed.bands.map(band=>band.subject),["数学","物理"]);
  assert.ok(placed.bands[0].bottom<placed.bands[1].top);
  for (const node of placed.nodes) {
    const band=placed.bands.find(item=>item.subject===node.subject);
    assert.ok(node.y>=band.top && node.y+nodeSize.height<=band.bottom);
  }
  const connection=placed.edges.find(edge=>edge.from==="angular-momentum" && edge.to==="cross-product");
  assert.ok(connection.crossSubject);
  assert.equal(connection.kind,"related");
});

test("全图沿用排版时的主要先修路径，保留跨级和跨学科支线", () => {
  const atlas=buildAtlas([
    memory("a","起点",{subject:"数学"}),memory("b","中间步骤",{subject:"数学",parentIds:["a"]}),
    memory("c","结论",{subject:"数学",parentIds:["a","b"]}),memory("d","应用",{subject:"物理",parentIds:["c"]}),
  ]);
  const {edges}=placeAtlas(atlas,{packIsolated:true});
  assert.deepEqual(edges.filter(edge=>edge.primary).map(edge=>[edge.from,edge.to]),[["a","b"],["b","c"]]);
  assert.deepEqual(edges.filter(edge=>!edge.primary).map(edge=>[edge.from,edge.to]),[["a","c"],["c","d"]]);
});

test("已学、薄弱、到期、复习掌握从学习事件映射到同一张图", () => {
  const now = DAY * 100;
  const event = (topicId, kind, at) => ({ topicId, title: getTopic(topicId).title, kind, at, id: `${topicId}-${kind}`, source: "local" });
  const recorded = foldMemory([
    event("vectors", "learned", now), event("concept:cross-product", "mistake", now),
    event("torque", "learned", now - DAY * 2), event("momentum", "review-pass", now),
  ], now);
  const actual = Object.fromEntries(buildAtlas(recorded).nodes.map(node => [node.id, node.status]));
  assert.deepEqual([actual.vectors, actual["cross-product"], actual.torque, actual.momentum, actual.sequence], ["learned", "weak", "due", "mastered", undefined]);
});

test("历史记录的细分标签归入已有一级学科，未知标签进入其他", () => {
  const now=DAY*100;
  const events = [
    {topicId:"atlas-variation", title:"欧拉–拉格朗日方程", subject:"理论力学／变分法", kind:"mistake"},
    {topicId:"atlas-pendulum", title:"用拉格朗日方程求解双摆的运动", subject:"物理（变分法）", kind:"opened"},
    {topicId:"atlas-text", title:"古典文献校勘", subject:"文献学", kind:"opened"},
    {topicId:"atlas-algo", title:"二分查找", subject:"计算机科学/算法", kind:"opened"},
    {topicId:"atlas-gear", title:"齿轮设计", subject:"机械工程", kind:"opened"},
    {topicId:"atlas-other", title:"一项还未明确学科的主题", subject:"随手起的标签", kind:"opened"},
  ].map((event,index)=>({...event,id:"event-"+index,at:now,source:"model"}));
  const records=foldMemory(events,now);
  const graph=assertLeftToRight(buildAtlas(records));
  assert.deepEqual(graph.bands.map(band=>band.subject),["数学","物理","计算机","机械","语言文学","其他"]);
  const euler=graph.nodes.find(node=>node.id==="atlas-variation");
  assert.equal(euler.subject,"数学");
  assert.equal(euler.status,"weak");
  assert.equal(records.find(node=>node.topicId==="atlas-variation").subject,"数学");
  assert.equal(graph.nodes.find(node=>node.id==="atlas-pendulum").subject,"物理");
});

test("自定义题与仅作前提的节点能直接重开，重复名称和别名聚合为同一条边", () => {
  const data = [memory("model:kepler", "面积速度", {
    mode: "derivation", question: "推导有心力场中的面积速度", subject: "天体力学", parentIds: ["角动量定理", "concept:angular-momentum", "轨道要素"],
  })];
  const atlas = buildAtlas(data);
  const node = atlas.nodes.find(node => node.id === "model:kepler");
  assert.equal(node.status, "learned");
  assert.deepEqual(node.parentIds, ["angular-momentum", "轨道要素"]);
  assert.equal(getAtlasTopic(node.id, data).question, "推导有心力场中的面积速度");
  assert.equal(getAtlasTopic("面积速度", data).mode, "derivation");
  assert.equal(getAtlasTopic("轨道要素", data).source, "model");
  assert.equal(atlas.nodes.find(node => node.id === "轨道要素").status, "unlearned");
  assertLeftToRight(atlas);
});

test("循环和自引用的个人先修记录保留联系并终止，节点互不重叠", () => {
  const rows = [memory("p-a", "甲", { parentIds: ["乙", "p-a"] }), memory("p-b", "乙", { parentIds: ["丙"] }), memory("p-c", "丙", { parentIds: ["甲"] })];
  const atlas = buildAtlas(rows);
  const personal = atlas.edges.filter(edge => edge.from.startsWith("p-") && edge.to.startsWith("p-"));
  assert.equal(personal.filter(edge => edge.kind === "prerequisite").length, 2);
  assert.equal(personal.filter(edge => edge.kind === "related").length, 1);
  assertLeftToRight(atlas);
});

test("新学习路线复用历史节点，旧记录保留并重连到合并后的主题", () => {
  const now = DAY * 100;
  const events = [
    {id:"old-a",topicId:"area-a",title:"面积速度",source:"model",kind:"learned",at:now-3, parentIds:["角动量定理"]},
    {id:"old-b",topicId:"area-b",title:"面速度守恒",source:"model",kind:"mistake",at:now-2},
    {id:"old-c",topicId:"orbit",title:"椭圆轨道",source:"model",kind:"opened",at:now-1},
    {id:"old-d",topicId:"cross-product",title:"叉积",source:"model",kind:"opened",at:now-1},
    {id:"new",topicId:"area-a",title:"面积速度",source:"model",kind:"opened",at:now,
      atlas:{topicId:"area-a",title:"面积速度",mergedIds:["area-b"],parentIds:[],
        dependentIds:["orbit"],relatedIds:["cross-product"]}},
  ];
  const records = foldMemory(events,now);
  assert.equal(records.length,3);
  assert.equal(records.find(record=>record.topicId==="area-a").events.length,3);
  assert.equal(getAtlasTopic("area-b",records).id,"area-a");
  const atlas = buildAtlas(records);
  const area = atlas.nodes.find(node=>node.id==="area-a");
  assert.equal(area.status,"weak");
  assert.equal(atlas.nodes.some(node=>node.id==="area-b"),false);
  assert.ok(area.parentIds.includes("angular-momentum"));
  assert.ok(area.relatedIds.includes("cross-product"));
  assert.ok(atlas.edges.some(edge=>edge.from==="area-a" && edge.to==="orbit" && edge.kind==="prerequisite"));
  assertLeftToRight(atlas);
});

test("同一学科内的横向关联知识排在相关组附近，保留关联的类型", () => {
  const atlas = buildAtlas([
    memory("momentum", "动量", { subject: "物理" }),
    memory("separate-topic", "独立主题", { subject: "物理" }),
    memory("new-application", "动量的应用", { subject: "物理", relatedIds: ["momentum"] }),
  ]);
  const placed = assertLeftToRight(atlas);
  const positions = new Map(placed.nodes.map(node => [node.id, node]));
  assert.ok(positions.get("new-application").y < positions.get("separate-topic").y);
  assert.equal(positions.get("new-application").parentIds.length, 0);
  assert.ok(atlas.edges.some(edge => edge.kind === "related" && edge.from === "new-application" && edge.to === "momentum"));
});

test("学习记录形成的多层多分支图布局没有互相覆盖的节点", () => {
  const many = Array.from({ length: 96 }, (_, i) => memory(`p${i}`, `新题 ${i}`, {
    parentIds: i > 1 ? [`p${Math.floor((i - 1) / 2)}`, "动量"] : ["向量"],
  }));
  assertLeftToRight(buildAtlas(many));
});

test("图谱导入在本地跳过空白、纯页码标题和无法提供引文的片段，保留短公式", () => {
  const {prepareImportText,hasImportContent} = require("../lib/knowledge-atlas/import-selection.ts");
  const {passageBreak} = require("../lib/knowledge-atlas/import-protocol.ts");
  for (const text of ["", " \t\n", "---\n...", "## 第 1 页\n## 第 2 页（OCR）", "甲乙"+passageBreak+"丙丁"]) {
    assert.equal(hasImportContent(prepareImportText(text).text),false,text);
  }
  assert.ok(hasImportContent(prepareImportText("## 第 1 页\nF=ma").text));
});

test("图谱导入先压缩重复正文，保留首尾、公式块和独立引文", () => {
  const {prepareImportText} = require("../lib/knowledge-atlas/import-selection.ts");
  const {passageBreak} = require("../lib/knowledge-atlas/import-protocol.ts");
  const prefix = "本节介绍变分法的背景与来源。\n".repeat(2000);
  const math = "$$\na = b + c\na = b + c\n$$";
  const text = prefix + "## 第 2 页\n" + math + "\n末尾的例子用虚位移推导平衡条件。";
  const prepared = prepareImportText(text);
  assert.equal(prepared.sampled,false);
  assert.ok(prepared.text.length < 100);
  assert.equal(prepared.text.split("本节介绍").length,2);
  assert.ok(prepared.text.includes(math));
  for (const piece of prepared.text.split(passageBreak)) assert.ok(text.includes(piece));
  assert.equal(prepareImportText(math).text,math);
});

test("长文一次提炼，节选覆盖首尾和中间章节，导入不会记为已学", () => {
  const {prepareImportText} = require("../lib/knowledge-atlas/import-selection.ts");
  const {atlasImportTextLimit,passageBreak} = require("../lib/knowledge-atlas/import-protocol.ts");
  const prefix = "变分法的背景与来源。" + "例子📚".repeat(9000);
  const ending = "末尾的例子用虚位移推导平衡条件。";
  const source = prefix + "\n## 中段的变分原理\n" + "📚条件".repeat(9000) + ending;
  const {text,sampled} = prepareImportText(source);
  assert.ok(sampled && text.length <= atlasImportTextLimit);
  assert.ok(text.startsWith("变分法") && text.includes("中段的变分原理") && text.endsWith(ending));
  assert.ok(text.isWellFormed());
  for (const piece of text.split(passageBreak)) assert.ok(source.includes(piece));
  const {normalizeEvent} = require("../lib/learning-agent/state.ts");
  const novel = normalizeEvent({topicId:"atlas-variation",id:"import:variation",title:"虚位移",
    kind:"imported",source:"model",subject:"物理",at:2,summary:"满足约束的假想微小位移。",materialName:"讲义.pdf",evidence:ending});
  const memory = foldMemory([novel],2);
  assert.equal(memory[0].memory,null);
  assert.equal(memory[0].events[0].materialName,"讲义.pdf");
  const node = buildAtlas(memory).nodes[0];
  assert.equal(node.status,"unlearned");
  assert.equal(node.summary,"满足约束的假想微小位移。");
});

test("大图谱优先保留每个主题的同名、别名和跨学科关联，最多一批候选",()=>{
  const {importCandidates} = require("../lib/knowledge-atlas/import-selection.ts");
  const {atlasImportCandidateLimit} = require("../lib/knowledge-atlas/import-protocol.ts");
  const point = (title,subject="物理",summary="")=>({id:"atlas-"+title,title,subject,summary});
  const incoming = [point("动量"),point("矢量积","数学"),point("势能","物理","使用导数计算保守力"),point("数列","数学"),point("二叉树","计算机")];
  const noisy = Array.from({length:500},(_,i)=>point("动量例题"+i));
  const important = [point("动量"),point("叉积","数学"),point("势能"),point("导数","数学"),point("数列","数学"),point("二叉树","计算机")];
  const selected = importCandidates(incoming,[...noisy,...important]);
  assert.ok(selected.length <= atlasImportCandidateLimit);
  assert.equal(new Set(selected.map(item=>item.id)).size,selected.length);
  for(const item of important) assert.ok(selected.includes(item),item.title);
  assert.deepEqual(importCandidates(incoming,[]),[]);
  assert.deepEqual(importCandidates(incoming,[point("山水画","艺术")]),[]);
});

test("整理后同义记录共享一条时间线，归入详情的错因有独立状态，撤销恢复原节点",()=>{
  const now=DAY*100;
  const event=(id,title,kind,extra={})=>({topicId:id,title,kind,id:id+"-"+kind,source:"model",subject:"物理",at:now,...extra});
  const focused={id:"concept",label:"概念理解",mode:"concept"};
  const records=[
    event("atlas-u","势能","learned",{mode:"concept",studyFocus:focused}),
    event("atlas-u-alias","势能概念","learned",{at:now-1000,mode:"concept"}),
    event("atlas-radial","势能的径向变化率","mistake",{detail:"漏掉负号",reviewPrompt:"径向力与势能变化率的符号关系是什么？"}),
  ];
  const edits=[
    {from:"atlas-u-alias",to:"atlas-u",title:"势能",subject:"物理",kind:"merge",body:"",reason:"同一概念"},
    {from:"atlas-radial",to:"atlas-u",title:"势能",subject:"物理",kind:"property",body:"径向力与势能变化率的关系",reason:"势能的性质"},
  ];
  const [merged]=foldMemory(records,now,edits);
  assert.equal(merged.topicId,"atlas-u");
  assert.equal(merged.status,"weak");
  assert.equal(merged.tracks.find(track=>track.id==="concept")?.status,"learned");
  const detail=merged.movedDetails[0];
  assert.equal(merged.tracks.find(track=>track.id===detail.id)?.status,"weak");
  assert.equal(merged.events.find(item=>item.kind==="mistake").studyFocus.originalTopicId,"atlas-radial");
  const {focusEvent}=require("../lib/learning-agent/drills.ts");
  assert.match(focusEvent(merged).reviewPrompt,/径向力/);
  const passed=event("atlas-radial","势能的径向变化率","review-pass",{
    studyFocus:{...detail,originalTopicId:"atlas-radial"}, at:now+1000,reviewOf:"atlas-radial-mistake",
  });
  const [resolved]=foldMemory([...records,passed],now+1000,edits);
  assert.equal(resolved.tracks.find(track=>track.id===detail.id)?.status,"mastered");
  const undone=foldMemory([...records,passed],now+1000);
  assert.equal(undone.length,3);
  assert.ok(undone.find(item=>item.topicId==="atlas-radial").events.includes(passed));
});

const { readAdjustments, removeFromAtlas, purgeFromAtlas, removedMatcher, editRelations, relationsOf, wouldCycle } = require("../lib/knowledge-atlas/adjustments.ts");
const { startingPoint, atlasMatches, atlasWithContext, overviewScope, overviewAtlas } = require("../lib/knowledge-atlas/explore.ts");
const { labelParts, labelText } = require("../lib/markdown-math.ts");

test("标题解析只转换公式，保留代码、价格和转义美元符号", () => {
  const title = "$e$ 的函数极限 $\\lim_{z\\to0}(1+z)^{1/z}=e$";
  assert.deepEqual(labelParts(title), [
    {math:true,text:"e"}, {math:false,text:" 的函数极限 "}, {math:true,text:"\\lim_{z\\to0}(1+z)^{1/z}=e"},
  ]);
  const mixed = "成本 \\$12 和 $8，\x60$raw$\x60，\\(x^2\\) 或 \\[y\\] 或 $$z$$";
  assert.deepEqual(labelParts(mixed).filter(x=>x.math).map(x=>x.text),["x^2","y","z"]);
  assert.equal(labelText("价格 \\$12，单独的 $"),"价格 $12，单独的 $");
  assert.equal(labelText("$e$ 的极限"),"e 的极限");
  assert.equal(labelParts("未完成 $x^2")[0].math,false);
});

test("目录优先命中完整标题，保留别名与详情检索，全图过滤保留先修链",()=>{
  const graph=buildAtlas([
    memory("p1","某个概念",{subject:"物理"}),
    memory("p2","$e$ 的函数极限",{subject:"数学",parentIds:["p1"]}),
    memory("p3","函数极限",{subject:"数学",status:"weak",parentIds:["p2"]}),
    memory("p4","其他概念",{subject:"物理"}),
  ]);
  const text=new Map([["p4","过去的主题 例题"]]);
  assert.equal(startingPoint(graph),"p2");
  assert.equal(atlasMatches(graph,text,"函数极限","","all").best,"p3");
  assert.equal(atlasMatches(graph,text,"e 的函数极限","","all").best,"p2");
  assert.equal(atlasMatches(graph,text,"例题","物理","all").best,"p4");
  const {matches}=atlasMatches(graph,text,"","数学","weak");
  assert.deepEqual([...matches],["p3"]);
  const contextual=atlasWithContext(graph,matches);
  assert.deepEqual(contextual.nodes.map(n=>n.id),["p1","p2","p3"]);
  assertLeftToRight(contextual);
});

test("考试和知识图谱默认收起横向关联，选中后只显示直接关联，取消选择能还原主线",()=>{
  const atlas=buildAtlas([
    memory("a","前置"), memory("b","后续",{parentIds:["a"],relatedIds:["c"]}),
    memory("c","相关点",{relatedIds:["d"]}), memory("d","隔一层"), memory("e","独立主题"),
    memory("f","其他前置"), memory("g","其他后续",{parentIds:["f"],relatedIds:["b"]}),
  ]);
  const matches=new Set(atlas.nodes.map(n=>n.id));
  for (const exam of [false,true]) {
    const scope=overviewScope(atlas,matches,exam);
    const view=(...ids)=>overviewAtlas(scope,new Set(ids));
    const initial=view();
    assert.deepEqual(initial.nodes.map(n=>n.id),["a","b","e","f","g"]);
    assert.deepEqual(initial.edges.map(e=>e.kind),["prerequisite","prerequisite"]);
    assert.deepEqual(view("a"),initial);
    assert.deepEqual(view("b").nodes.map(n=>n.id),["a","b","e","f","g","c"]);
    assert.equal(view("b").edges.filter(e=>e.kind==="related").length,2);
    const both=view("b","c");
    assert.equal(both.edges.filter(e=>e.kind==="related").length,3);
    assert.equal(both.nodes.length,7);
    assert.deepEqual(view(),initial);
    const positions=graph=>placeAtlas(graph,{packIsolated:true}).nodes.filter(n=>scope.base.some(b=>b.id===n.id))
      .map(n=>[n.id,n.x,n.y]);
    assert.deepEqual(positions(view("b")),positions(initial));
    assert.deepEqual(positions(both),positions(initial));
    assert.equal(matches.size,7);
  }
});

test("纯关联组保留入口，隐藏的节点可单独搜索，考试的筛选范围与知识图谱的前置上下文互不干扰",()=>{
  const atlas=buildAtlas([
    memory("a","主题甲",{relatedIds:["b"]}), memory("b","主题乙",{relatedIds:["c"]}),
    memory("c","主题丙"), memory("d","主题丁",{parentIds:["e"]}), memory("e","主题戊"),
  ]);
  const all=new Set(atlas.nodes.map(n=>n.id));
  const scope=overviewScope(atlas,all,true);
  assert.deepEqual(scope.base.map(n=>n.id),["b","d","e"]);
  assert.deepEqual(overviewAtlas(scope,new Set(["c"])).nodes.map(n=>n.id),["b","d","e","c"]);
  const selected=new Set(["b","c","e"]);
  const ids=new Set(["c","d"]);
  const exam=overviewAtlas(overviewScope(atlas,ids,true),selected);
  assert.deepEqual(exam.nodes.map(n=>n.id),["c","d"]);
  assert.deepEqual(exam.edges,[]);
  assert.deepEqual(exam.nodes[1].parentIds,[]);
  assertLeftToRight(exam);
  const library=overviewAtlas(overviewScope(atlas,ids,false),selected);
  assert.deepEqual(library.nodes.map(n=>n.id),["c","d","e"]);
  assert.deepEqual(library.nodes[1].parentIds,["e"]);
  assertLeftToRight(library);
  assert.deepEqual([...selected],["b","c","e"]);
});

test("删除图谱节点同时断开前置、后续和双向关联，原始记录与恢复后的关系保持不变",()=>{
  const data=[
    memory("p1","前置"),
    memory("p2","应删除主题",{parentIds:["p1"],relatedIds:["p4"]}),
    memory("p3","后续",{parentIds:["p2"]}),
    memory("p4","相关"),
  ];
  const before=structuredClone(data);
  const graph=buildAtlas(data);
  const removed=removeFromAtlas(readAdjustments(null),graph.nodes[1],graph.nodes);
  const actual=buildAtlas(data,readAdjustments(JSON.stringify(removed)));
  assert.deepEqual(actual.nodes.map(n=>n.id),["p1","p3","p4"]);
  assert.ok(actual.nodes.every(n=>!n.parentIds.length && !n.relatedIds.length));
  assert.deepEqual(actual.edges,[]);
  assert.deepEqual(data,before);
  assert.deepEqual(buildAtlas(data,{...removed,removed:[]}),graph);
  assertLeftToRight(actual);
});

test("删除推断的前置节点，刷新和新增学习记录都不会把它重新加入",()=>{
  const rows=[memory("atlas-example","示例",{parentIds:["vectors"]})];
  const graph=buildAtlas(rows);
  const removed=removeFromAtlas(readAdjustments(null),graph.nodes.find(n=>n.id==="vectors"),graph.nodes);
  assert.equal(buildAtlas(rows,removed).nodes.length,1);
  const updated=buildAtlas([...rows,memory("vectors","向量")],removed);
  assert.equal(updated.nodes.length,1);
  assert.equal(updated.edges.length,0);
});

test("删除同名节点仅影响选中的知识点，避免 AI 换 ID 后原样重建",()=>{
  const rows=[
    memory("atlas-first","张量分析",{subject:"数学"}),
    memory("atlas-second","张量分析",{subject:"数学"}),
    memory("atlas-third","张量分析",{subject:"物理"}),
  ];
  const graph=buildAtlas(rows);
  const first=removeFromAtlas(readAdjustments(null),graph.nodes[0],graph.nodes);
  const sameTitle=memory("atlas-another","张量分析",{subject:"数学"});
  assert.deepEqual(buildAtlas([...rows,sameTitle],first).nodes.map(n=>n.id),["atlas-second","atlas-third"]);
  const others=buildAtlas(rows,first);
  const both=removeFromAtlas(first,others.nodes[0],others.nodes);
  assert.deepEqual(buildAtlas(rows,{...both,removed:both.removed.slice(0,1)}).nodes.map(n=>n.id),["atlas-first","atlas-third"]);
  assert.deepEqual(readAdjustments("{broken"),readAdjustments(null));
  assert.deepEqual(readAdjustments(JSON.stringify({removed:[null,1,{}],relations:[null,1,{}]})),readAdjustments(null));
});

test("永久删除只清理已删除节点和它的手动关联，升级旧存储、刷新和重新推断均不将它恢复",()=>{
  const rows=[memory("atlas-one","第一课",{parentIds:["vectors"]}),memory("atlas-two","第二课")];
  const before=structuredClone(rows);
  const {nodes}=buildAtlas(rows);
  const links=editRelations(readAdjustments(null),"atlas-one",new Map([["vectors","related"],["atlas-two","before"]]));
  const {removed,relations}=removeFromAtlas(links,nodes.find(n=>n.id==="vectors"),nodes);
  const legacy=readAdjustments(JSON.stringify({removed,relations}));
  assert.equal(purgeFromAtlas(legacy,["atlas-one"]),legacy);
  const saved=purgeFromAtlas(legacy,["vectors","vectors","atlas-one"]);
  assert.equal(saved.removed.length,0);
  assert.equal(saved.purged.length,1);
  assert.ok(!JSON.stringify(saved).includes("向量"));
  assert.deepEqual(saved.relations,[{from:"atlas-two",to:"atlas-one",kind:"prerequisite"}]);
  const reloaded=readAdjustments(JSON.stringify({...saved,removed,relations}));
  assert.deepEqual(reloaded,saved);
  assert.deepEqual(buildAtlas([...rows,memory("vectors","向量")],reloaded).nodes.map(n=>n.id),["atlas-one","atlas-two"]);
  assert.deepEqual(rows,before);
});

test("永久删除保留原有同名知识点，排除新 ID 的重复导入，清空后不能撤销",()=>{
  const rows=[memory("cat-a","张量分析",{subject:"数学"}),memory("cat-b","张量分析",{subject:"数学"}),memory("cat-c","张量分析",{subject:"物理"})];
  const {nodes}=buildAtlas(rows);
  const a=removeFromAtlas(readAdjustments(null),nodes[0],nodes);
  const both=removeFromAtlas(a,nodes[1],nodes.slice(1));
  const one=purgeFromAtlas(both,["cat-a"]);
  assert.deepEqual(one.removed.map(n=>n.id),["cat-b"]);
  const restored={...one,removed:[]};
  assert.deepEqual(buildAtlas(rows,restored).nodes.map(n=>n.id),["cat-b","cat-c"]);
  assert.equal(removedMatcher(restored)({id:"",title:" 张量分析 ",subject:"数学"}),true);
  const all=readAdjustments(JSON.stringify(purgeFromAtlas(both,["cat-a","cat-b"])));
  assert.deepEqual(all.removed,[]);
  assert.deepEqual(buildAtlas([...rows,{...rows[0],topicId:"new-id"}],all).nodes.map(n=>n.id),["cat-c"]);
  assert.deepEqual(readAdjustments(JSON.stringify({...all,purged:[null,{},1]})),readAdjustments(null));
});

test("手动覆盖 AI 连线，拒绝先修循环，并为恢复的节点保留人工纠正",()=>{
  const rows=[
    memory("a1","专题一"),
    memory("a2","专题二",{parentIds:["a1"]}),
    memory("a3","专题三",{parentIds:["a2"],relatedIds:["a4"]}),
    memory("a4","专题四"),
  ];
  const atlas=buildAtlas(rows);
  const proposed=relationsOf(atlas,"a3");
  proposed.set("a1","after");
  assert.equal(wouldCycle(atlas,"a3",proposed),true);
  proposed.set("a2","none");
  proposed.set("a4","before");
  assert.equal(wouldCycle(atlas,"a3",proposed),false);
  const settings=editRelations(readAdjustments(null),"a3",proposed);
  const updated=buildAtlas(rows,settings);
  assert.equal(relationsOf(updated,"a3").has("a2"),false);
  assert.equal(relationsOf(updated,"a3").get("a1"),"after");
  assert.equal(relationsOf(updated,"a3").get("a4"),"before");
  assert.equal(relationsOf(updated,"a4").get("a3"),"after");
  const deleted=removeFromAtlas(settings,updated.nodes[2],updated.nodes);
  assert.deepEqual(buildAtlas(rows,{...deleted,removed:[]}),updated);
  assertLeftToRight(updated);
});
test("全图按学科分行收纳孤立节点，不改变先修层级或添加连线",()=>{
  const rows=Array.from({length:17},(_,i)=>memory("single-"+i,"独立 "+i,{subject:i<11?"数学":"物理"}));
  const graph=buildAtlas(rows);
  const packed=placeAtlas(graph,{packIsolated:true});
  assert.equal(packed.edges.length,0);
  assert.equal(packed.nodes.length,17);
  assert.ok(packed.height<placeAtlas(graph).height/2);
  assert.equal(new Set(packed.nodes.map(node=>node.x)).size,3);
  for(const [i,node] of packed.nodes.entries()) {
    assert.equal(node.rank,0);
    const band=packed.bands.find(b=>b.subject===node.subject);
    assert.ok(node.y>=band.top && node.y+nodeSize.height<=band.bottom);
    for(const other of packed.nodes.slice(i+1)) {
      assert.ok(Math.abs(node.x-other.x)>=nodeSize.width || Math.abs(node.y-other.y)>=nodeSize.height);
    }
  }
});
