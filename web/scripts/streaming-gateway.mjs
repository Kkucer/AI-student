import assert from "node:assert/strict";
import {createServer} from "node:http";

// Use an anonymous, short-lived local cookie and our own provider. This test
// exercises the running Next route (including its response transform and flush).
const base=new URL(process.env.WHYBOARD_URL || "http://127.0.0.1:3197");
assert.equal(base.hostname,"127.0.0.1");
const key="stream-only-fixture-not-a-real-key";
const formula="$$\n\\frac{dp}{dt}=0\n$$";
const plan={kind:"derivation",title:"循环坐标",subject:"物理",message:"寻找沿运动轨道不随时间变化的量。",
  answer:"先用欧拉方程。\n\n"+formula+"\n\n所以广义动量守恒。",sections:[],links:["守恒律"],prerequisites:[],suggestions:["坐标变换呢？"]};
const calls=[];
const errors=[];
let gate;
let cancelled;
const stream=createServer(async(req,res)=>{
  try{
    assert.equal(req.url,"/v1/chat/completions");
    const pieces=[];
    for await(const part of req)pieces.push(part);
    const body=JSON.parse(Buffer.concat(pieces));
    const question=JSON.parse(body.messages[1].content);
    assert.equal(body.stream,true);
    assert.match(req.headers.accept,/text\/event-stream/);
    assert.equal(req.headers.authorization,"Bearer "+key);
    calls.push(question);
    const text=question.current ? JSON.stringify({message:"观察坐标。",subject:"物理",suggestions:plan.suggestions,links:plan.links,prerequisites:[]}) :
      question.message ? "先检查题目的端点条件，再做分部积分。" :
      JSON.stringify(question.lesson ? {message:"右侧偏导数为零，因此导出守恒律。"} : plan);
    const cut=text.indexOf(question.current?",":question.message?"，":question.lesson?"因此":"所以广义");
    assert.ok(cut>0);
    const frame=(content,finish_reason=null)=>"data: "+JSON.stringify({choices:[{index:0,delta:{content},finish_reason}]})+"\r\n\r\n";
    // The first gateway mislabels its SSE bytes. It must not buffer until EOF.
    res.writeHead(200,{"Content-Type":calls.length===1 ? "application/json" : "text/event-stream; charset=utf-8","Cache-Control":"no-cache"});
    const drop=cancelled,release=gate;
    res.on("close",()=>{if(!res.writableEnded)drop.resolve();});
    const sent=Buffer.from(frame(text.slice(0,cut)));
    res.write(sent.subarray(0,Math.floor(sent.length/2)));
    res.write(sent.subarray(Math.floor(sent.length/2)));
    await release.promise;
    if(!res.destroyed)res.end(frame(text.slice(cut),"stop")+"data: [DONE]\r\n\r\n");
  }catch(error){errors.push(String(error));res.writeHead(500);res.end();}
});
await new Promise(resolve=>stream.listen(0,"127.0.0.1",resolve));
const headers={"Content-Type":"application/json",Origin:base.origin};
const timeout=AbortSignal.timeout(16_000);
async function generate(input,expected,cancel=false){
  gate=Promise.withResolvers();
  cancelled=Promise.withResolvers();
  const stop=new AbortController();
  const exam=!!input.message;
  const res=await fetch(base.origin+(exam?"/api/exam-work":"/api/whyboard"),{
    method:"POST",headers:{...headers,Accept:"application/x-ndjson"},signal:AbortSignal.any([stop.signal,timeout]),body:JSON.stringify(input),
  });
  assert.equal(res.status,200);
  assert.match(res.headers.get("Content-Type"),/ndjson/);
  const reader=res.body.getReader();
  let buffer="",seen=false;
  const decoder=new TextDecoder();
  for(;;){
    const {done,value}=await reader.read();
    if(done)break;
    buffer+=decoder.decode(value,{stream:true});
    const lines=buffer.split("\n");buffer=lines.pop();
    for(const line of lines){
      assert.ok(!line.includes(key));
      const event=JSON.parse(line);
      if(event.type==="error")throw new Error(event.message);
      if(event.type==="preview" && !seen){
        assert.ok(event.value.body.includes(expected));
        seen=true;
        if(cancel){
          stop.abort();
          await reader.cancel().catch(()=>{});
          await Promise.race([cancelled.promise,new Promise((_,reject)=>setTimeout(()=>reject(new Error("model connection stayed open after Stop")),3500).unref())]);
          gate.resolve();
          return;
        }
        gate.resolve();
      }else if(event.type==="result"){
        assert.ok(seen);
        await reader.cancel();
        return event.value;
      }
    }
  }
  throw new Error("expected a final result");
}
try{
  const response=await fetch(base.origin+"/api/tutor/settings?temporary=1",{method:"PUT",headers,signal:timeout,body:JSON.stringify({
    provider:"custom",providerName:"独立流式测试",baseUrl:"http://127.0.0.1:"+stream.address().port+"/v1",protocol:"chat",model:"local-stream",apiKey:key,
  })});
  assert.equal(response.status,200);
  assert.equal((await response.json()).scope,"local");
  headers.Cookie=response.headers.getSetCookie().map(entry=>entry.split(";")[0]).join("; ");
  const start={source:"model",action:"start",question:"循环坐标如何导出守恒量？"};
  const lesson=await generate(start,formula);
  assert.equal(lesson.plan.answer,plan.answer);
  const ask={source:"model",action:"ask",question:"具体用了哪个条件？",planId:lesson.plan.id,quote:formula};
  const reply=await generate(ask,"右侧偏导数");
  assert.equal(reply.message,"右侧偏导数为零，因此导出守恒律。");
  assert.equal(calls.at(-1).quote,formula);
  await generate(ask,"右侧偏导数",true);
  const exam=await generate({action:"ask",questions:[{id:"q1",label:"第 1 题",text:"推导变分方程。"}],
    topics:[{id:"variation",title:"变分法",subject:"物理",summary:""}],message:"从哪里入手？"},"端点条件");
  assert.equal(exam.markdown,"先检查题目的端点条件，再做分部积分。");
  assert.deepEqual(errors,[]);
  assert.equal(calls.length,4);
  // Hold both upstream responses open. The real route must deliver the
  // teacher's preview and the independent helper hint before either completes.
  gate=Promise.withResolvers();
  async function* events(input){
    const response=await fetch(base.origin+"/api/whyboard",{method:"POST",signal:timeout,body:JSON.stringify(input),
      headers:{...headers,Accept:"application/x-ndjson","X-Whyboard-Lesson":"split","X-Whyboard-Agents":"parallel"}});
    assert.equal(response.status,200);
    let buffer="";
    for await(const part of response.body.pipeThrough(new TextDecoderStream())){
      const lines=(buffer+part).split("\n");buffer=lines.pop();
      for(const line of lines)if(line){
        const event=JSON.parse(line);
        assert.notEqual(event.type,"error",event.message);
        yield event;
      }
    }
  }
  const teacher=events(start);
  const {value:agent}=await teacher.next();
  assert.equal(agent.type,"agent");
  const helper=events({action:"prepare",stage:"atlas",planId:agent.ticket,source:"model",atlasTopics:[]});
  const nextPreview=async it=>{for(;;){const {done,value}=await it.next();assert.ok(!done);if(value.type==="preview")return value.value.body;}};
  const [body,hint]=await Promise.all([nextPreview(teacher),nextPreview(helper)]);
  assert.ok(body.includes(formula));assert.equal(hint,"观察坐标。");
  gate.resolve();
  const result=async it=>{for await(const event of it)if(event.type==="result")return event.value;};
  const [main,notes]=await Promise.all([result(teacher),result(helper)]);
  assert.equal(main.plan.id,notes.planId);assert.equal(main.plan.answer,plan.answer);
  assert.deepEqual(notes.support.suggestions,plan.suggestions);
  assert.equal(calls.length,6);assert.deepEqual(errors,[]);
  console.log("Verified real Next → local SSE gateway, mislabeled stream, cancellation and two independent previews before completion.");
}finally{
  gate?.resolve();
  if(headers.Cookie)await fetch(base.origin+"/api/tutor/settings",{method:"DELETE",headers,signal:AbortSignal.timeout(3500)}).catch(()=>{});
  stream.closeAllConnections();
  stream.close();
  if(errors.length)console.error(errors);
}
