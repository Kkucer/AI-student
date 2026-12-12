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

test("长资料按段分批而不会遗漏后部，导入不会记为已学", () => {
  const {materialChunks,atlasImportChunkSize} = require("../lib/knowledge-atlas/import-protocol.ts");
  const prefix = "本节介绍变分法的背景与来源。\n".repeat(1600);
  const ending = "末尾的例子用虚位移推导平衡条件。";
  const chunks = [...materialChunks(prefix + ending)];
  assert.ok(chunks.length > 3);
  assert.ok(chunks.every(chunk=>chunk.length <= atlasImportChunkSize));
  assert.ok(chunks.at(-1).endsWith(ending));
  for (let i = 1; i < chunks.length; i++) assert.equal(chunks[i].slice(0,180),chunks[i-1].slice(-180));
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
