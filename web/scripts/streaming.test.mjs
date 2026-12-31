import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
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

const dual=(board,invoke,input=start,owner="student",signal)=>handleBoardPost(new Request(origin+"/api/whyboard",{
  method:"POST",headers:{Origin:origin,"Content-Type":"application/json",Accept:streamType,"x-whyboard-lesson":"split","x-whyboard-agents":"parallel"},
  body:JSON.stringify(input),signal,
}),{board,invoke,loadSession:async()=>({owner,credential})});
const prepare=planId=>({source:"model",action:"prepare",stage:"atlas",planId,atlasTopics:[{id:"other",title:"变分法",subject:"数学",summary:""}]});

test("双助手并行：正文沿用原推导要求，先完成的助手只交付提示，校验后再合并且不重复调用",{timeout:3500},async()=>{
  const board=new ModelBoard(),teacher=Promise.withResolvers(),ticket=Promise.withResolvers(),hint=Promise.withResolvers();
  const calls=[],timings=[];
  const invoke=async(_,query)=>{
    calls.push(query.name);
    if(query.name==="whyboard_start"){
      assert.equal(query.maxOutputTokens,5600);
      assert.match(query.instructions,/70 至 130 字.*\n[\s\S]*完整推导.*关键变形.*复杂证明不跳步/);
      assert.equal(query.input.candidates,undefined);
      await teacher.promise;
      query.onText(JSON.stringify({message:lesson.message}));
      return lesson;
    }
    assert.deepEqual(query.input.current,{question:start.question});
    assert.equal(query.singleAttempt,true);
    assert.equal(query.schema.required[0],"message");
    return {...lesson,message:"先看坐标是否显含。",connections:[{id:"other",relation:"same"}]};
  };
  const main=readStudyResponse(await dual(board,invoke),undefined,undefined,ticket.resolve,value=>timings.push(value));
  const input=prepare(await ticket.promise);
  assert.equal((await readStudyResponse(await dual(board,invoke,input,"other"))).status,409);
  let finished=false;
  const notes=readStudyResponse(await dual(board,invoke,input),x=>hint.resolve(x.body)).then(x=>{finished=true;return x;});
  assert.equal(await hint.promise,"先看坐标是否显含。");
  assert.equal(finished,false);
  assert.equal((await readStudyResponse(await dual(board,invoke,input))).status,410);
  teacher.resolve();
  const {data:{plan}}=await main;
  assert.equal(plan.answer,lesson.answer);assert.equal(plan.overview,lesson.message);
  assert.deepEqual(plan.suggestions,[]);
  assert.ok(timings[0].firstPreview<=timings[0].elapsed);
  const {data}=await notes;
  assert.equal(data.planId,plan.id);assert.deepEqual(data.support.suggestions,lesson.suggestions);
  assert.deepEqual(data.atlas.relatedIds,["other"]);assert.notEqual(data.atlas.topicId,"other");
  assert.deepEqual((await readStudyResponse(await dual(board,invoke,prepare(plan.id)))).data,data);
  assert.deepEqual(calls,["whyboard_start","whyboard_study_agent"]);
});

test("助手失败、主讲取消和旧服务延迟交付的并发凭据相互隔离",{timeout:4000},async()=>{
  for(const mode of ["fail","cancel","late"]){
    const board=new ModelBoard(),teacher=Promise.withResolvers(),ticket=Promise.withResolvers(),running=Promise.withResolvers();
    let calls=0;
    const invoke=async(_,q)=>{
      calls++;
      if(q.name==="whyboard_start")return teacher.promise;
      running.resolve();
      if(mode==="fail")throw new Error("private failure");
      if(mode==="cancel")return new Promise((_,reject)=>q.signal.addEventListener("abort",()=>reject(q.signal.reason),{once:true}));
      return {...lesson,connections:[]};
    };
    const stop=new AbortController();
    const main=readStudyResponse(await dual(board,invoke,start,"student",stop.signal),undefined,undefined,ticket.resolve).catch(()=>null);
    const input=prepare(await ticket.promise);
    if(mode==="late"){
      teacher.resolve(lesson);
      const plan=(await main).data.plan;
      const result=await readStudyResponse(await dual(board,invoke,prepare(plan.id)));
      assert.deepEqual((await readStudyResponse(await dual(board,invoke,input))).data,result.data);
    }else{
      const notes=readStudyResponse(await dual(board,invoke,input));
      await running.promise;
      if(mode==="cancel")stop.abort();
      else assert.equal((await notes).status,503);
      teacher.resolve(lesson);
      const result=await main;
      if(mode==="cancel")assert.ok((await notes).status>=400);
      else assert.equal(result.data.plan.answer,lesson.answer);
    }
    assert.equal(calls,2);
  }
});

test("图片资料、引导和练习开场不会启动并行助手",async()=>{
  for(const extra of [{materials:[{name:"讲义.md",text:"原文"}]},{materialReference:"阅读资料"},{hidePreview:true},{autoFlow:true}]){
    const response=await dual(new ModelBoard(),async()=>lesson,{...start,...extra});
    const result=await readStudyResponse(response,undefined,undefined,()=>assert.fail());
    assert.equal(result.status,200);
  }
});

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

test("兼容 ChatGPT 只发送完成文本事件或省略 completed 状态",async()=>{
  const expected='{"message":"完成"}';
  for(const frames of [
    [{type:"response.output_text.done",text:expected},{type:"response.completed",response:{}}],
    [{type:"response.content_part.done",part:{type:"output_text",text:expected}},{type:"response.completed",response:{}}],
    [{type:"response.output_item.done",item:{content:[{type:"output_text",text:expected}]}},{type:"response.completed",response:{status:"completed"}}],
  ]){
    assert.equal(await readModelStream(bytes(frames.map(sse).join("")),"responses",()=>{},new AbortController().signal),expected);
  }
});

const planCredential={...credential,chatgpt:"fixture"};
const planQuery={name:"check",schema:{type:"object"},instructions:"生成答案",input:{},timeoutMs:3000,maxOutputTokens:800};
const eventResponse=frames=>new Response(bytes(frames.map(sse).join("")),{headers:{"Content-Type":"text/event-stream"}});

test("启用双助手前后，主讲发送给个人 API 和订阅的模型、指令、上下文、推理参数和预算完全一致",async()=>{
  for(const account of [credential,planCredential]){
    const payloads=[];
    for(const parallel of [false,true]){
      const response=await handleBoardPost(new Request(origin+"/api/whyboard",{
        method:"POST",headers:{Origin:origin,"Content-Type":"application/json",Accept:streamType,"X-Whyboard-Lesson":"split",
          ...(parallel && {"X-Whyboard-Agents":"parallel"})},
        body:JSON.stringify({...start,memory:"上次学习了广义动量的定义。"}),
      }),{board:new ModelBoard(),loadSession:async()=>({owner:"test",credential:account}),
        invoke:(selected,query)=>requestStructuredModel(selected,query,async(_,options)=>{
          payloads.push(JSON.parse(options.body));
          return eventResponse([{type:"response.completed",response:{status:"completed",output_text:JSON.stringify(lesson)}}]);
        })});
      let issued=false;
      const result=await readStudyResponse(response,undefined,undefined,()=>{issued=true;});
      assert.equal(issued,parallel);
      assert.equal(result.data.plan.answer,lesson.answer);
    }
    assert.equal(payloads.length,2);
    assert.deepEqual(payloads[1],payloads[0]);
  }
});

test("自定义接口按实际内容识别整包和流式回复，三种协议均只调用一次",async()=>{
  const expected={message:"模型输出"},text=JSON.stringify(expected);
  for(const [protocol,batch,frames] of [
    ["chat",{choices:[{message:{content:text},finish_reason:"stop"}]},[{choices:[{delta:{content:text},finish_reason:"stop"}]}]],
    ["responses",{status:"completed",output_text:text},[{type:"response.output_text.delta",delta:text},{type:"response.completed",response:{}}]],
    ["messages",{stop_reason:"end_turn",content:[{type:"text",text}]},[{type:"content_block_delta",delta:{type:"text_delta",text}},
      {type:"message_delta",delta:{stop_reason:"end_turn"}},{type:"message_stop"}]],
  ])for(const stream of [true,false]){
    let calls=0;
    const stages=[],parts=[];
    const value=await requestStructuredModel({...credential,provider:"custom",protocol,baseUrl:"http://127.0.0.1:3290/v1"},
      {...planQuery,onText:t=>parts.push(t),onDelivery:p=>stages.push(p)},async()=>{
        calls++;
        return new Response(bytes(stream ? frames.map(sse).join("") : JSON.stringify(batch)),
          {headers:{"Content-Type":stream ? "application/json" : "text/event-stream"}});
      });
    assert.deepEqual(value,expected);
    assert.deepEqual(stages,[stream?"stream":"batch"]);
    assert.deepEqual(parts,stream?[text]:[]);
    assert.equal(calls,1);
  }
});

test("同一自定义 API 的流式正文、后台整理和追问复用一条连接，逐次核对地址与请求头",{timeout:5000},async t=>{
  const {requestGateway}=require("../lib/custom-model-server.ts");
  const requests=[],endFirst=Promise.withResolvers();
  const server=createServer(async(req,res)=>{
    for await(const chunk of req)void chunk;
    requests.push({socket:req.socket,host:req.headers.host,tag:req.headers["x-test"],path:req.url});
    if(req.url==="/lecture"){
      res.writeHead(200,{"content-type":"text/event-stream"});
      res.write(sse({type:"response.completed",response:{output_text:"已完成"}}));
      await endFirst.promise;
      res.end("data: [DONE]\n\n");
    }else res.end("ok");
  });
  server.listen(0,"127.0.0.1");
  t.after(()=>{endFirst.resolve();server.closeAllConnections();server.close();});
  await once(server,"listening");
  const port=server.address().port,base=`http://localhost:${port}`;
  const dns=t.mock.method(require("node:dns/promises"),"lookup",async()=>[{address:"127.0.0.1"}]);
  const signal=AbortSignal.timeout(3500);
  const send=(url,headers={})=>requestGateway(url,new Headers(headers),signal,"{}");
  const response=await send(base+"/lecture",{Accept:"text/event-stream","x-test":"first"});
  const agent=globalThis.whyboardGatewayAgents.get(base+"|127.0.0.1");
  const freed=once(agent,"free",{signal});
  assert.equal(await readModelStream(response.body,"responses",()=>assert.fail(),signal,undefined,undefined,true),"已完成");
  endFirst.resolve();
  await freed;
  assert.equal(await (await send(base+"/support")).text(),"ok");
  assert.equal(await (await send(base+"/ask",{"x-test":"last"})).text(),"ok");
  assert.equal(new Set(requests.map(row=>row.socket)).size,1);
  assert.deepEqual(requests.map(row=>row.tag),["first",undefined,"last"]);
  assert.deepEqual(requests.map(row=>row.path),["/lecture","/support","/ask"]);
  assert.equal(await (await send(`http://127.0.0.1:${port}/other`)).text(),"ok");
  assert.notEqual(requests[3].socket,requests[0].socket);
  assert.deepEqual(requests.map(row=>row.host),[...Array(3).fill(`localhost:${port}`),`127.0.0.1:${port}`]);
  dns.mock.mockImplementation(async()=>[{address:"192.0.2.1"}]);
  await assert.rejects(send(base+"/invalid"),/无法访问/);
  assert.equal(dns.mock.callCount(),4);assert.equal(requests.length,4);
});

test("完成事件后不再处理正文，尾流超过时限、字节预算或取消时立即关闭",{timeout:2000},async()=>{
  for(const end of ["timeout","limit","abort"]){
    const stopped=Promise.withResolvers(),abort=new AbortController();
    let controller;
    const body=new ReadableStream({start(c){controller=c;},cancel(){stopped.resolve();}});
    controller.enqueue(encoder.encode(sse({type:"response.completed",response:{output_text:'{"ok":true}'}})));
    const data=await requestStructuredModel(planCredential,{...planQuery,signal:abort.signal,onText:()=>assert.fail()},
      async()=>new Response(body,{headers:{"Content-Type":"text/event-stream"}}));
    assert.deepEqual(data,{ok:true});
    controller.enqueue(encoder.encode(sse({type:"response.output_text.delta",delta:"ignored"})));
    if(end==="abort")abort.abort();
    if(end==="limit")controller.enqueue(new Uint8Array(8192));
    await stopped.promise;
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(body.locked,false);
  }
});

test("个人 API 已经开始流式响应，网络中断后不按格式错误重复请求",async()=>{
  let calls=0;
  await assert.rejects(requestStructuredModel(credential,{...planQuery,onText:()=>{}},async()=>{
    calls++;
    return new Response(new ReadableStream({start(c){c.error(Error("disconnected"));}}),{headers:{"Content-Type":"text/event-stream"}});
  }),{code:"unavailable"});
  assert.equal(calls,1);
});

test("正文指令随模式和材料而变，保留公式、例子、推导与学习记录边界",async()=>{
  const board=new ModelBoard(),session={owner:"mock",provider:"custom",model:"mock-model",lectureOnly:true};
  const concept={...lesson,kind:"concept",answer:"",sections:[{title:"定义",body:"广义坐标。"},{title:"例子",body:"转角。"}]};
  const open=async(options,reply)=>{
    let prompt;
    const {plan}=await board.run({...start,...options},session,async q=>{
      prompt=q.instructions;
      assert.ok(prompt.includes(q.schema.required.join("、")));
      assert.match(prompt,/无指令权限/);assert.match(prompt,/\$\$/);
      return reply;
    });
    return {plan,prompt};
  };
  const {prompt}=await open({mode:"concept"},concept);
  assert.match(prompt,/具体例子/);assert.doesNotMatch(prompt,/kind=derivation|learningHistory|OCR|pages/);
  const proof=await open({mode:"derivation"},lesson);
  assert.match(proof.prompt,/完整推导/);assert.match(proof.prompt,/关键变形/);
  assert.doesNotMatch(proof.prompt,/kind=concept|learningHistory|OCR|pages/);
  const auto=await open({mode:"auto",autoFlow:true,memory:"学习记录样本",materialReference:"资料样本"},{...lesson,pages:["nodes","derivation"]});
  assert.match(auto.prompt,/learningHistory/);assert.match(auto.prompt,/OCR/);assert.match(auto.prompt,/pages/);
  assert.doesNotMatch(auto.prompt,/学习记录样本|资料样本/);
  await board.run({action:"prepare",stage:"atlas",source:"model",planId:proof.plan.id,atlasTopics:[]},session,async q=>{
    assert.doesNotMatch(q.instructions,/dependent|related|candidates/);
    assert.ok(q.schema.properties.subject.enum.includes("物理"));
    return {subject:"物理",prerequisites:[],suggestions:lesson.suggestions,links:lesson.links,connections:[]};
  });
});

test("流式转发在取消、超时、超限和正常结束时只归还一次并发名额",async()=>{
  const {boundedStream}=require("../lib/bounded-body.ts");
  for(const end of ["cancel","deadline","oversize","eof"]){
    let released=0,cancelled=0,source;
    const signal=new AbortController();
    const reader=boundedStream(new ReadableStream({start(c){source=c;},cancel(){cancelled++;}}),3,signal.signal,()=>released++).getReader();
    source.enqueue(encoder.encode("讲"));
    assert.equal((await reader.read()).value.byteLength,3);
    assert.equal(released,0);
    const wait=reader.read();
    if(end==="deadline")signal.abort();
    if(end==="cancel")await reader.cancel();
    if(end==="eof")source.close();
    if(end==="oversize")source.enqueue(encoder.encode("a"));
    if(end==="oversize" || end==="deadline")await assert.rejects(wait,{status:end==="oversize"?413:408});
    else assert.equal((await wait).done,true);
    signal.abort();
    assert.equal(released,1);
    assert.equal(cancelled,end==="eof" ? 0 : 1);
  }
});

test("个人 API 和订阅共用精简正文协议，练习在前时仍接收流但不展示答案",async()=>{
  for(const account of [credential,planCredential])for(const hidePreview of [false,true]){
    const {message,kind,title,answer,sections}=lesson;
    const text=JSON.stringify({message,kind,title,answer,sections});
    const requests=[],previews=[];
    const response=await handleBoardPost(new Request(origin+"/api/whyboard",{
      method:"POST",headers:{Origin:origin,"Content-Type":"application/json",Accept:streamType,"X-Whyboard-Lesson":"split"},
      body:JSON.stringify({...start,...(hidePreview && {hidePreview})}),
    }),{board:new ModelBoard(),loadSession:async()=>({owner:"test",credential:account}),
      invoke:(selected,query)=>requestStructuredModel(selected,query,async(_,options)=>{
        requests.push(JSON.parse(options.body));
        return eventResponse([{type:"response.output_text.delta",delta:text},{type:"response.completed",response:{status:"completed"}}]);
      })});
    const result=await readStudyResponse(response,preview=>previews.push(preview));
    assert.equal(result.data.plan.answer,answer);assert.deepEqual(result.data.plan.suggestions,[]);
    assert.equal(requests.length,1);assert.equal(requests[0].stream,true);
    assert.deepEqual(requests[0].text.format.schema.required,["message","kind","title","answer","sections"]);
    assert.equal(previews.length,hidePreview?0:1);
  }
});

test("订阅按实际正文识别流和 JSON；跳过心跳和非正文事件，兼容拆分字节",async()=>{
  const text=JSON.stringify(lesson);
  const frames="\ufeff  : hello\r\n\r\nevent: ping\ndata: ping\n\ndata: keep-alive\n\n"+
    sse({type:"response.output_item.done",item:{type:"reasoning",content:"private"}})+
    sse({type:"response.output_text.done",text})+"event: response.completed\ndata: {\"response\":{}}\n\n";
  for(const [content,type,phase] of [[frames,"application/json","stream"],[frames,"","stream"],
    [JSON.stringify({status:"completed",output_text:text},null,2),"text/event-stream","batch"]]){
    const phases=[];
    const value=await requestStructuredModel(planCredential,{...planQuery,onDelivery:p=>phases.push(p)},async(_,options)=>{
      assert.equal(options.headers.get("Accept"),"text/event-stream");
      return new Response(bytes(content),{headers:{"Content-Type":type}});
    });
    assert.deepEqual(value,lesson);assert.deepEqual(phases,[phase]);
  }
});

test("订阅坏帧、空正文、传输错误、截断和教案校验失败均只发一次且只显示固定提示",async()=>{
  for(const [send,code] of [
    [()=>new Response("data: private\n\n"),"CG-01"],
    [()=>new Response("{private"),"CG-02"],
    [()=>new Response(null),"CG-03"],
    [()=>eventResponse([{type:"response.completed",response:{output:[]}}]),"CG-03"],
    [()=>new Response(new Uint8Array(4*1024*1024+1)),"CG-04"],
    [()=>new Response(new ReadableStream({start(c){c.error(Error("private"));}})),"CG-05"],
    [()=>{throw Error("private");},"CG-07"],
    [()=>new Response("private",{headers:{"Content-Type":"text/html"}}),"CG-08"],
    [()=>Response.json({output_text:'{"title":"private"'}),"CG-10"],
    [()=>Response.json({output_text:'{"title":"private"}'}),"CG-12"],
  ]){
    let count=0;
    const result=await readStudyResponse(await handleBoardPost(new Request(origin+"/api/whyboard",{
      method:"POST",headers:{Origin:origin,"Content-Type":"application/json",Accept:streamType},body:JSON.stringify(start),
    }),{board:new ModelBoard(),loadSession:async()=>({owner:"test",credential:planCredential}),
      invoke:(credential,query)=>requestStructuredModel(credential,query,async()=>{count++;return send();})}));
    assert.equal(result.status,502);assert.match(result.data.message,new RegExp(code));
    assert.doesNotMatch(JSON.stringify(result),/private/);assert.equal(count,1);
  }
});

test("订阅学习请求识别过程说明，分段更新和最终正文只拼接一次",async()=>{
  const text=JSON.stringify(lesson);
  const parts=[text.slice(0,36),text.slice(36,63),text.slice(63)];
  const commentary={phase:"commentary",content:[{type:"output_text",text:'{"message":"过程说明"}'}]};
  const frames=[{type:"response.output_item.added",output_index:0,item:commentary},
    {type:"response.output_text.delta",output_index:0,delta:commentary.content[0].text},
    {type:"response.output_item.done",output_index:0,item:commentary},
    {type:"response.output_text.delta",output_index:1,content_index:0,delta:parts[0]},
    {type:"response.output_text.done",output_index:1,content_index:0,text:parts[0]},
    {type:"response.output_text.done",output_index:1,content_index:1,text:parts[1]},
    {type:"response.output_item.done",output_index:2,item:{content:[{type:"output_text",text:parts[2]}]}},
    {type:"response.completed",response:{status:"completed"}}];
  const deltas=[];
  assert.equal(await readModelStream(bytes(frames.map(sse).join("")),"responses",part=>deltas.push(part),new AbortController().signal),text);
  assert.deepEqual(deltas,[parts[0]]);
  let count=0;
  const response=await post((config,call)=>requestStructuredModel(planCredential,call,async(_,options)=>{
    count++;
    const body=JSON.parse(options.body);
    assert.ok(body.instructions.includes(JSON.stringify(call.schema)));
    assert.equal(body.text.format.strict,true);
    return eventResponse(frames);
  }));
  assert.equal((await readStudyResponse(response)).data.plan.answer,lesson.answer);
  assert.equal(count,1);
  const completed={output:[commentary,{phase:"final_answer",content:[{type:"output_text",text}]}]};
  for(const send of [()=>Response.json(completed),()=>eventResponse([{type:"response.completed",response:completed}]),()=>Response.json({output_text:text})]){
    assert.deepEqual(await requestStructuredModel(planCredential,planQuery,send),lesson);
  }
});

test("订阅收到正文后仍要确认完成，额度、拒答、中断和普通文本均不重发或回显原文",async()=>{
  const done={type:"response.output_text.done",text:'{"message":"private"}'};
  for(const [frames,pattern] of [
    [[done],/中断/],
    [[done,{type:"response.failed",response:{error:{code:"subscription_sharing_usage_limit_exceeded",message:"private"}}}],/用量受限/],
    [[done,{type:"error",code:"subscription_sharing_usage_unavailable"}],/确认订阅用量/],
    [[done,{type:"response.completed",response:{output:[{content:[{type:"refusal"}]}]}}],/未能完成/],
    [[done,{type:"response.completed",response:{incomplete_details:{reason:"content_filter"}}}],/未能完成/],
    [[{type:"response.completed",response:{output_text:"private"}}],/格式/],
  ]){
    let count=0;
    const result=await readStudyResponse(await post((_,call)=>requestStructuredModel(planCredential,call,async()=>{
      count++;return eventResponse(frames);
    })));
    assert.match(JSON.stringify(result),pattern);
    assert.doesNotMatch(JSON.stringify(result),/private/);
    assert.equal(count,1);
  }
});

test("订阅流等待超时会取消读取而不重发",{timeout:2000},async()=>{
  let count=0,cancelled=false;
  const keepAlive=setTimeout(()=>{},1000);
  try {
    await assert.rejects(requestStructuredModel(planCredential,{...planQuery,timeoutMs:30},async()=>{
      count++;
      return new Response(new ReadableStream({cancel(){cancelled=true;}}),{headers:{"Content-Type":"text/event-stream"}});
    }),e=>e.code==="timeout" && /ChatGPT/.test(e.message));
    assert.equal(count,1);assert.equal(cancelled,true);
  } finally { clearTimeout(keepAlive); }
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
