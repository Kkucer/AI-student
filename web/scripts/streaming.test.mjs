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
const {handleBoardPost}=require("../lib/whyboard/http.ts");
const {ModelBoard}=require("../lib/whyboard/model.ts");
const {readStudyResponse,streamType}=require("../lib/whyboard/stream.ts");
const {previewCollector}=require("../lib/whyboard/preview-server.ts");
const {readModelStream}=require("../lib/provider-sse.ts");
const {requestStructuredModel}=require("../lib/tutor-provider-server.ts");
const {streamingMarkdown}=require("../lib/markdown-math.ts");
const origin="http://localhost:3000";
const credential={provider:"openai",model:"test-model",apiKey:"private-transport-key"};
const lesson={kind:"derivation",title:"循环坐标",message:"坐标没有显式出现时，对应的广义动量守恒。",answer:"由变分方程得\n\n$$\n\\dot p=0\n$$\n\n所以广义动量守恒。",
  sections:[],subject:"物理",suggestions:["为什么不要求速度为零？"],prerequisites:[],links:["广义动量"]};
const start={source:"model",action:"start",question:"如何从循环坐标推出守恒量？"};
const post=(invoke,body=start,board=new ModelBoard())=>handleBoardPost(new Request(origin+"/api/whyboard",{
  method:"POST",headers:{Origin:origin,"Content-Type":"application/json",Accept:streamType},body:JSON.stringify(body),
}),{board,invoke,loadSession:async()=>({owner:"test",credential})});
const encoder=new TextEncoder();
const bytes=string=>new ReadableStream({start(controller){
  for(const byte of encoder.encode(string))controller.enqueue(Uint8Array.of(byte));
  controller.close();
}});
const sse=data=>": ping\r\nevent: test\r\ndata: "+JSON.stringify(data)+"\r\n\r\n";

test("直接讲解先发速览，智能引导先确认阅读页；首段无需等到标题、正文和图谱完成",{timeout:3500},async()=>{
  for(const first of [undefined,"derivation","concept"]){
    const gate=Promise.withResolvers();
    const pages=first ? [first,"quiz"] : undefined;
    const plan=first==="concept" ? {...lesson,pages,kind:first,answer:"",sections:[{title:"定义",body:"循环坐标的含义。"},{title:"结论",body:lesson.answer}]} : pages ? {...lesson,pages} : lesson;
    let requests=0;
    const response=await post(async(_,query)=>{
      requests++;
      const prefix=first ? ["pages","kind","message"] : ["message"];
      assert.deepEqual(query.schema.required.slice(0,prefix.length),prefix);
      assert.ok(query.instructions.includes(prefix.join("、")));
      query.onText((first ? `{"pages":["${first}","quiz"],"kind":"${first}",` : "{")+'"message":"坐标没有');
      await gate.promise;
      return plan;
    },{...start,autoFlow:!!first});
    const result=await readStudyResponse(response,preview=>{
      assert.deepEqual(preview,{title:"",body:"坐标没有"});
      gate.resolve();
    });
    assert.equal(result.earlyPreview,true);
    assert.equal(result.data.plan.title,lesson.title);
    assert.equal(requests,1);
  }
});

test("中转将讲解再次编码为字符串时，跨分片转义仍能先读速览，保留引导选页与内容过滤",()=>{
  const wrapped=first=>JSON.stringify(JSON.stringify({pages:[first],kind:"derivation",message:'坐标“q”与 $\\theta$ 的关系',title:lesson.title}));
  for(const split of ['“q”','\\\\\\\\theta']){
    const text=wrapped("derivation");
    const cut=text.indexOf(split)+1;
    assert.ok(cut>1);
    const previews=[];
    const collect=previewCollector(true,[],value=>previews.push(value),{onPractice:()=>assert.fail()});
    collect(text.slice(0,cut));
    assert.match(previews[0].body,/^坐标/);
    collect(text.slice(cut));
    assert.equal(previews.at(-1).body,'坐标“q”与 $\\theta$ 的关系');
  }
  const unicode=wrapped("derivation").replace("坐标","坐\\u6807");
  const cut=unicode.indexOf("6807")+2;
  const drafts=[];
  const collect=previewCollector(true,[],value=>drafts.push(value));
  collect(unicode.slice(0,cut));
  assert.equal(drafts[0].body,"坐");
  collect(unicode.slice(cut));
  assert.match(drafts.at(-1).body,/^坐标/);
  let practice=false;
  previewCollector(true,[],()=>assert.fail(),{onPractice:()=>{practice=true;}})(wrapped("quiz").slice(0,-2));
  assert.equal(practice,true);
  previewCollector(true,["坐标"],()=>assert.fail())(wrapped("derivation"));
});

test("引导选页未完成、选页冲突、练习在前和独立演算时不发标题或解答预览",async()=>{
  for(const pages of [["nodes"],["quiz","derivation"],["recall"],["concept"],["derivation","derivation"],undefined]){
    const raw={...lesson,pages};
    const response=await post(async(_,query)=>{
      query.onText(JSON.stringify(lesson).slice(0,-1));
      if(pages){
        query.onText(',"pages":["'+pages[0]+'"');
        query.onText(JSON.stringify(pages).slice(JSON.stringify(pages[0]).length+1)+'}');
      }
      return raw;
    },{...start,autoFlow:true});
    const progress=[];
    const result=await readStudyResponse(response,()=>assert.fail("提前展示了解答"),phase=>progress.push(phase));
    assert.equal(result.status,200);
    if(["nodes","quiz","recall"].includes(pages?.[0]))assert.deepEqual(progress,["practice"]);
  }
  const response=await post(async(_,query)=>{
    assert.equal(query.onText,undefined);
    assert.equal(query.input.hidePreview,undefined);
    return lesson;
  },{...start,mode:"derivation",hidePreview:true});
  assert.equal((await readStudyResponse(response,()=>assert.fail())).status,200);
  assert.equal((await post(()=>assert.fail(),{...start,hidePreview:"yes"})).status,400);
});

test("只传递推理状态，区分流式接口最后一次返回与收到多段正文",async()=>{
  const output_text=JSON.stringify(lesson);
  const frames=[{type:"response.reasoning_text.delta",delta:"不显示的推理"},{type:"response.reasoning_text.delta",delta:"其他"},
    {type:"response.completed",response:{status:"completed",output_text}}];
  const response=await post((config,query)=>requestStructuredModel(config,query,async()=>new Response(bytes(frames.map(sse).join("")),{headers:{"Content-Type":"text/event-stream"}})));
  const stages=[];
  const result=await readStudyResponse(response,()=>assert.fail(),stage=>stages.push(stage));
  assert.deepEqual(stages,["stream","reasoning"]);
  assert.equal(result.earlyPreview,false);
  assert.equal(result.data.plan.answer,lesson.answer);
  assert.doesNotMatch(JSON.stringify(result),/不显示的推理/);
  const combined=[{type:"preview",value:{title:"",body:"刚收到"}},{type:"result",value:lesson}].map(v=>JSON.stringify(v)+"\n").join("");
  assert.equal((await readStudyResponse(new Response(combined,{headers:{"Content-Type":streamType}}))).earlyPreview,false);
});

test("正文比模型结束信号先到达，三种学习请求仍然只提交各自的最终结构", {timeout:3500},async()=>{
  const board=new ModelBoard();
  for(const kind of ["derivation","concept"]){
    const plan=kind==="derivation" ? lesson : {...lesson,kind,answer:"",sections:[{title:"定义",body:"坐标不显含在拉格朗日量中。"},{title:"推论",body:lesson.answer}]};
    const gate=Promise.withResolvers();
    const response=await post(async(_,call)=>{
      call.onText(JSON.stringify(plan).slice(0,-2));
      await gate.promise;
      return plan;
    },start,board);
    assert.match(response.headers.get("Content-Type"),/ndjson/);
    const received=[];
    const complete=await readStudyResponse(response,draft=>{received.push(draft);gate.resolve();});
    assert.equal(complete.status,200);
    assert.equal(complete.data.plan.overview,lesson.message);
    assert.equal(received[0].title,lesson.title);
    assert.match(received[0].body,/广义动量守恒/);
    if(kind==="concept")assert.match(received[0].body,/## 推论/);
    const id=complete.data.plan.id;
    const action=kind==="derivation" ? "ask" : "conceptAsk";
    const asks=await post(async(_,call)=>{
      call.onText('{"message":"速度可以');
      call.onText('非零。"}');
      return {message:"速度可以非零。"};
    },{action,planId:id,question:"速度要为零吗？",source:"model"},board);
    const fragments=[];
    const {data}=await readStudyResponse(asks,value=>fragments.push(value.body));
    assert.deepEqual(fragments,["速度可以","速度可以非零。"]);
    assert.equal(data.message,"速度可以非零。");
  }
});

test("gateway SSE decodes split UTF-8 and CRLF for chat, Responses and Messages, skipping reasoning",async()=>{
  const expected='{"message":"你好"}';
  for(const [protocol,parts] of [
    ["chat",[{choices:[{delta:{reasoning_content:"private"}}]},{choices:[{delta:{content:expected},finish_reason:"stop"}]}]],
    ["responses",[{type:"response.reasoning_text.delta",delta:"private"},{type:"response.output_text.delta",delta:expected},
      {type:"response.completed",response:{status:"completed",output_text:expected}}]],
    ["messages",[{type:"content_block_delta",delta:{type:"thinking_delta",text:"private"}},
      {type:"content_block_delta",delta:{type:"text_delta",text:expected}},{type:"message_delta",delta:{stop_reason:"end_turn"}},{type:"message_stop"}]]
  ]){
    const deltas=[];
    const result=await readModelStream(bytes(parts.map(sse).join("")),protocol,x=>deltas.push(x),new AbortController().signal);
    assert.equal(result,expected);
    assert.deepEqual(deltas,[expected]);
  }
});

test("a real provider stream passes through the route and never exposes the JSON envelope",async()=>{
  const body=JSON.stringify(lesson);
  const stream=[body.slice(0,95),body.slice(95)].map(delta=>sse({type:"response.output_text.delta",delta})).join("")+
    sse({type:"response.completed",response:{status:"completed",output_text:body}});
  const response=await post((config,call)=>requestStructuredModel(config,call,async(_,options)=>{
    assert.equal(JSON.parse(options.body).stream,true);
    return new Response(bytes(stream),{headers:{"Content-Type":"text/event-stream; charset=utf-8"}});
  }));
  const drafts=[];
  const {data}=await readStudyResponse(response,value=>drafts.push(value));
  assert.equal(data.plan.answer,lesson.answer);
  assert.ok(drafts.length>=2);
  assert.ok(drafts.every(value=>!value.body.includes('"kind"') && !value.body.includes("undefined")));
});

test("格式重试重新开始，密钥片段、错误详情和未完成的内容不得成为最终记录",async()=>{
  let attempt=0;
  const previews=[];
  const blocked=await post(async(_,call)=>{
    if(attempt++===0){call.onText('{"kind":"derivation","answer":"错误版本"}');return {};}
    call.onText('{"kind":"derivation","answer":"一段话 private-trans');
    call.onText('port-key"}');
    return {...lesson,answer:credential.apiKey};
  });
  const stages=[];
  const result=await readStudyResponse(blocked,draft=>previews.push(draft.body),stage=>stages.push(stage));
  assert.deepEqual(stages,["retry"]);
  assert.deepEqual(previews,["错误版本","","一段话 "]);
  assert.equal(result.status,502);
  assert.ok(!JSON.stringify(result).includes("private"));
  const failed=await post(async()=>{throw new Error("do not expose upstream errors");});
  assert.doesNotMatch(await failed.text(),/upstream errors/);
  const partial=new Response('{"type":"preview","value":{"body":"内容","title":""}}\n',{headers:{"content-type":streamType}});
  await assert.rejects(()=>readStudyResponse(partial),/中断/);
});

test("abort cancels the provider even if it is waiting for more bytes and releases the board slot", {timeout:4000},async()=>{
  const board=new ModelBoard();
  const cancelled=Promise.withResolvers();
  const response=await post(async(_,call)=>{
    const stalled=new ReadableStream({start(c){
      c.enqueue(encoder.encode(sse({choices:[{delta:{content:'{"answer":"生成中'}}]})));
    },cancel(){cancelled.resolve();}});
    await readModelStream(stalled,"chat",call.onText,call.signal);
    assert.fail();
  },start,board);
  const reader=response.body.getReader();
  await reader.read();
  await reader.cancel();
  await cancelled.promise;
  await new Promise(resolve=>setImmediate(resolve));
  const next=await readStudyResponse(await post(async()=>lesson,start,board));
  assert.equal(next.status,200);
});

test("试题追问的流式文本隐藏思考内容，批改与出题沿用原协议",async()=>{
  const {handleExamWork}=require("../lib/exam/work-server.ts");
  const request=action=>new Request(origin+"/api/exam-work",{method:"POST",
    headers:{"Content-Type":"application/json",Origin:origin,Accept:streamType},body:JSON.stringify({
      action,message:"第一步怎么做？",questions:[{id:"q1",text:"推导变分方程。",label:"第 1 题"}],
      topics:[{id:"math",title:"变分法",subject:"数学",summary:""}],
    })});
  const deps={load:async()=>({owner:"exam-stream",credential}),text:async(_,query)=>{
    query.onText("<think>不能展示");
    query.onText("</think>先写出条件。");
    return "<think>不能展示</think>先写出条件。";
  }};
  const drafts=[];
  const done=await readStudyResponse(await handleExamWork(request("ask"),deps),value=>drafts.push(value.body));
  assert.deepEqual(drafts,["先写出条件。"]);
  assert.deepEqual(done.data,{markdown:"先写出条件。"});
  const variant=await handleExamWork(request("variant"),{...deps,text:async(_,q)=>{assert.equal(q.onText,undefined);return "变式题目";}});
  assert.deepEqual(await variant.json(),{markdown:"变式题目"});
});

test("不支持流式的网关只在开启流式被拒时回退，拒答或输出截断不能当作成功",async()=>{
  const flags=[];
  const response=await post((config,call)=>requestStructuredModel(config,call,async(_,options)=>{
    flags.push(!!JSON.parse(options.body).stream);
    if(flags.length===1)return new Response(null,{status:415});
    return Response.json({status:"completed",output:[{content:[{type:"output_text",text:JSON.stringify(lesson)}]}]});
  }));
  const stages=[];
  assert.equal((await readStudyResponse(response,undefined,stage=>stages.push(stage))).status,200);
  assert.deepEqual(stages,["batch"]);
  assert.deepEqual(flags,[true,false]);
  for(const [protocol,part,reason] of [
    ["chat",{choices:[{delta:{content:"{}"}}]},"interrupted"],
    ["responses",{type:"response.incomplete",response:{incomplete_details:{reason:"max_output_tokens"}}},"truncated"],
    ["chat",{choices:[{delta:{refusal:"no"}}]},"refusal"],
    ["messages",{type:"error",error:{message:"hidden"}},"failed"],
  ])await assert.rejects(()=>readModelStream(bytes(sse(part)),protocol,()=>{},new AbortController().signal),{reason});
});

test("流式预览只渲染完整公式，JSON 转义、代码和中文字符分片后可还原",async()=>{
  assert.equal(streamingMarkdown("正文 $x$，再取 $\\sqrt{"),"正文 $x$，再取 ");
  assert.equal(streamingMarkdown("正文\n\n$$\n\\frac{1}"),"正文\n\n");
  assert.equal(streamingMarkdown("此前 \\$5，\\(a+b"),"此前 \\$5，");
  assert.equal(streamingMarkdown("完整\n\n$$\n\\frac{1}{2}\n$$"),"完整\n\n$$\n\\frac{1}{2}\n$$");
  const drafts=[];
  const collect=previewCollector(false,[],v=>drafts.push(v.body));
  collect('<think>不能展示</think>{"message":"讲解\\u79');
  collect('ef分\\n$\\\\frac{1}{2}$"}');
  assert.deepEqual(drafts,["讲解","讲解积分\n$\\frac{1}{2}$"]);
  const value={title:"汉字",body:"讲解"};
  const response=new Response(bytes([JSON.stringify({type:"preview",value}),JSON.stringify({type:"result",value}),""].join("\n")),
    {headers:{"content-type":streamType}});
  assert.deepEqual((await readStudyResponse(response,entry=>assert.deepEqual(entry,value))).data,value);
});
