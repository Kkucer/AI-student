import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import {test} from "node:test";
import ts from "typescript";

const require=createRequire(import.meta.url);
require.extensions[".ts"]=(loaded,filename)=>{
  const resolve=loaded.require.bind(loaded);
  loaded.require=name=>name.startsWith("@/") ? require("../"+name.slice(2)) : resolve(name);
  loaded._compile(ts.transpileModule(readFileSync(filename,"utf8"),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
  }).outputText,filename);
};
const values=new Map();
const storage={get length(){return values.size;},key:i=>[...values.keys()][i],
  getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)};
globalThis.window=Object.assign(new EventTarget(),{localStorage:storage});
Object.defineProperty(globalThis,"localStorage",{value:storage});
const {companionAction}=require("../lib/companion.ts");
const {readLearningMemory,recordLearning}=require("../lib/learning-agent/memory.ts");
const {recentNotes}=require("../components/books/use-notes.ts");
const {noteCatalog}=require("../components/books/store.ts");
const {bySubject}=require("../components/books/order.ts");
const {emptyAdjustments}=require("../lib/knowledge-atlas/adjustments.ts");

test("按先修深度排列已有笔记，保留本机关系调整、同层时间顺序和未关联笔记",()=>{
  const memory=["C","B","A"].map((id,i)=>({topicId:id,title:id,subject:"数学",parentIds:i===2?[]:[i===0?"B":"A"],lastAt:1,status:"learned"}));
  const rows=["C","B","A","md:1","md:2"].map((id,i)=>({id,title:id,topicId:i<3?id:undefined,updated:5-i,subject:"数学"}));
  rows.push({id:"md:3",title:"叉积的几何意义",subject:"整理笔记"},{id:"md:4",title:"向量",subject:"数学"});
  const order=(settings)=>bySubject(rows,memory,settings)[0].items.map(i=>i.row.id);
  assert.deepEqual(order(emptyAdjustments),["A","md:4","B","md:3","C","md:1","md:2"]);
  assert.deepEqual(order({removed:[],relations:[{from:"C",to:"B",kind:"prerequisite"}]}),["C","A","md:4","B","md:3","md:1","md:2"]);
  assert.deepEqual(order({removed:[{id:"B",title:"B",subject:"数学",namesakes:[]}],relations:[]}),["C","A","md:4","md:3","B","md:1","md:2"]);
  const other=bySubject([{...rows[0],subject:"物理"}],memory,emptyAdjustments)[0];
  assert.equal(other.subject,"物理");assert.equal(other.items[0].parents,"");
  assert.equal(rows[0].id,"C");
  const gaps=bySubject([rows[0],rows[2]],memory,emptyAdjustments)[0].items;
  assert.deepEqual(gaps[0].after,[rows[0]]);
  assert.deepEqual(gaps[1].before,[rows[2]]);
});

test("两份独立整理稿按核心概念关联，不引入不存在的先修笔记或跨学科同名条目",()=>{
  const note=(id,name,prerequisites,subject="计算机")=>({id,title:"课内整理 "+id,topic:{name,prerequisites},subject});
  const rows=[note("md:2","最小生成树",["割","未学主题"]),note("md:1","割",[]),note("md:3","割",[],"数学")];
  const groups=bySubject(rows,[],emptyAdjustments);
  assert.deepEqual(groups.map(g=>g.subject),["数学","计算机"]);
  assert.deepEqual(groups[1].items.map(i=>[i.row.id,i.depth,i.parents]),[["md:1",0,""],["md:2",1,"割"]]);
});
const storeKey="whyboard:companion:v1";
const read=()=>JSON.parse(storage.getItem(storeKey));
const call=(payload,signal=new AbortController().signal)=>companionAction(payload,signal);
const annotate={op:"model",request:{mode:"annotate",question:"这一步？",screen:true,lines:["无关屏幕文字"]}};
const turn=(answer="与循环坐标对应的广义动量守恒。")=>({op:"note",id:crypto.randomUUID(),question:"为什么守恒？",answer,topic:"循环坐标"});
const note={kind:"readingNote",match:0,title:"循环坐标",subject:"物理",heading:"守恒条件",body:"不显含坐标时广义动量守恒。"};
function mock(reply){
  globalThis.fetch=async(url,{body})=>{
    assert.equal(url,"/api/whyboard");
    return Response.json(await reply(JSON.parse(body)));
  };
}

test("同义追问、内置别名和无知识回答不重复写图谱，自动识别不会建立笔记或安排复习",async()=>{
  values.clear();
  let knowledge={match:0,title:"循环坐标",subject:"物理"};
  const calls=[];
  mock(input=>{calls.push(input);return {kind:"annotation",message:"回答",lines:[],style:"none",knowledge};});
  await call(annotate);
  knowledge={match:1,title:"可略坐标",subject:"物理"};
  assert.equal((await call(annotate)).topic,"循环坐标");
  assert.deepEqual(calls[1].topics,["物理 · 循环坐标"]);
  knowledge=undefined;await call(annotate);
  for(const title of ["线动量","动量"]){knowledge={match:0,title,subject:"物理"};await call(annotate);}
  const memory=readLearningMemory();
  assert.equal(memory.length,2);assert(memory.every(t=>t.events.length===1 && t.dueAt===null && t.memory===null));
  assert.equal(noteCatalog([],memory).rows.length,0);assert.equal(read(),null);
  assert(!JSON.stringify([...values]).includes("无关屏幕文字"));
});

test("先后两次保存串行归并、相同内容跳过、过期同名笔记独立保留",async()=>{
  values.clear();
  const first=turn(),second=turn("极坐标下角动量守恒。");
  const calls=[];
  mock(input=>{
    calls.push(input);
    if(!input.recent.length)return note;
    return {...note,match:1,heading:"例子",body:calls.length===2?second.answer:""};
  });
  const [created,added]=await Promise.all([call(first),call(second)]);
  assert(created.created && !added.created);assert.equal(calls[1].recent[0].excerpt,note.body);
  assert((await call(first)).duplicate);assert.equal(calls.length,2);
  assert((await call(turn())).duplicate);assert.equal(read().notes.length,1);
  assert.deepEqual(read().notes[0].parts.map(p=>p.body),[note.body,second.answer]);
  const old=read();old.notes[0].updated-=8*86400000;storage.setItem(storeKey,JSON.stringify(old));
  assert((await call(turn())).created);assert.deepEqual(calls.at(-1).recent,[]);
  assert.deepEqual(read().notes[1],old.notes[0]);assert.notEqual(read().notes[0].id,old.notes[0].id);
  assert.deepEqual(read().daily,{});assert.deepEqual(read().clips,{});
});

test("只匹配最近十篇，追加已有主题，忽略个人草稿与旧记录；断线后不写入",async()=>{
  values.clear();
  const now=Date.now();
  const notes=Array.from({length:11},(_,i)=>({id:"reader-"+i,title:"题目"+i,subject:"数学",concepts:"",ids:[],updated:now-10000-i}));
  const legacy={notes,clips:{},daily:{},reflections:{}};
  storage.setItem(storeKey,JSON.stringify(legacy));
  recordLearning({kind:"imported",source:"model",topicId:"atlas-example",title:"循环坐标",subject:"物理",evidence:"已有的定义"});
  mock(input=>{
    assert.equal(input.recent.length,10);assert.equal(input.recent.at(-1).title,"题目8");
    assert.match(input.recent[0].excerpt,/已有的定义/);
    assert.deepEqual(Object.keys(input).sort(),["action","answer","mode","question","recent","source","topic"]);
    return {...note,match:1};
  });
  await call(turn());
  const merged=recentNotes(read()).candidates[0];assert.equal(merged.id,"note:atlas-example");
  assert(merged.sections.some(s=>s.body==="已有的定义"));assert.equal(merged.sections.at(-1).body,note.body);
  const before=storage.getItem(storeKey),controller=new AbortController();
  mock(()=>{controller.abort();return note;});
  await assert.rejects(call(turn(),controller.signal));
  await assert.rejects(call({...turn(),cropPng:"禁止图片"}));
  assert.equal(storage.getItem(storeKey),before);
});

test("旧讲解的练习进度不刷新笔记日期；同一知识点再记笔记时保留旧版",async()=>{
  values.clear();
  const {keepProgress}=require("../components/why/library.ts");
  const plan={id:"old",title:"循环坐标",question:"什么是循环坐标？",subject:"物理",source:"model",suggestions:[],steps:[],answer:"旧笔记的原文"};
  const sessionId="older-lesson";
  storage.setItem("whyboard:sessions:v1",JSON.stringify([{sessionId,plan,completed:0,total:2,updated:Date.now()-8*86400000}]));
  keepProgress({detail:{sessionId,completed:1,total:2}});
  mock(input=>{assert.deepEqual(input.recent,[]);return note;});
  assert((await call(turn())).created);
  assert.notEqual(read().notes[0].id,plan.title);
  assert.equal(read().notes[0].topicId,plan.title);
  assert.equal(recentNotes(read()).candidates.length,1);
  assert(!JSON.stringify(recentNotes(read()).candidates).includes(plan.answer));
});

test("模型整理期间别的窗口修改笔记，保留修改并允许重试；不会重发旧问题或答题草稿",async()=>{
  values.clear();
  const id=crypto.randomUUID();
  const clip={id,kind:"question",text:"旧问题",source:"旧来源",quote:"原文片段",link:"",loc:"",answer:"个人解答",ai:"旧答案",resolved:false};
  await call({op:"save",records:[clip],title:"循环坐标",subject:"物理",graph:false,concepts:"力学"});
  const pending=turn();
  mock(input=>{
    assert(!/旧问题|旧来源|原文片段|个人解答|旧答案/.test(JSON.stringify(input)));
    const updated=read();updated.notes[0].updated-=1000;updated.notes[0].concepts="其他窗口的修改";
    storage.setItem(storeKey,JSON.stringify(updated));
    return {...note,match:1};
  });
  await assert.rejects(call(pending),/笔记已变化/);
  assert.equal(read().notes[0].parts,undefined);
  mock(()=>({...note,match:1}));
  await call(pending);
  assert.equal(read().notes[0].concepts,"其他窗口的修改");
  assert.deepEqual(read().clips[id],clip);
  assert.equal(read().notes[0].parts.length,1);
});
