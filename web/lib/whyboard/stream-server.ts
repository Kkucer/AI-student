import "server-only";
import { ModelProviderError } from "../tutor-provider-server";
import { BoardError } from "./validation";
import { streamType, type OnAgent, type OnPreview, type OnProgress, type StudyEvent } from "./stream";

export function failure(error:unknown):Extract<StudyEvent,{type:"error"}> {
  if (error instanceof BoardError) return {type:"error",status:error.status,message:error.message,code:error.code};
  if (error instanceof ModelProviderError) {
    const status=error.code==="rate-limit" ? 429 : error.code==="timeout" ? 504 : 502;
    return {type:"error",status,message:error.message};
  }
  return {type:"error",status:503,message:"暂时无法完成模型请求，请检查设置或稍后重试。"};
}

export function streamResponse(request:Request,execute:(signal:AbortSignal,preview:OnPreview,progress:OnProgress,agent:OnAgent)=>Promise<object>){
  const cancel=new AbortController();
  const signal=AbortSignal.any([request.signal,cancel.signal]);
  const encoder=new TextEncoder();
  const body=new ReadableStream<Uint8Array>({
    start(controller){
      let prior={title:"",body:""};
      const start=Date.now();
      let firstPreview:number|undefined;
      function send(event:StudyEvent){
        if(signal.aborted)return;
        if(event.type==="progress" && event.phase==="retry")firstPreview=undefined;
        if((event.type==="result" || event.type==="error") && request.headers.get("x-whyboard-lesson")==="split"){
          event.timing={elapsed:Date.now()-start,firstPreview};
        }
        // Most previews append to the last paragraph. Send only the new bytes.
        // A correction, reordered property or format retry uses a full snapshot.
        if(event.type==="preview"){
          const {value}=event;
          if(value.body)firstPreview??=Date.now()-start;
          if(prior.body && prior.title===value.title && value.body.startsWith(prior.body)){
            event={type:"append",text:value.body.slice(prior.body.length)};
          }
          prior=value;
        }
        controller.enqueue(encoder.encode(JSON.stringify(event)+"\n"));
      }
      void execute(signal,value=>send({type:"preview",value}),phase=>send({type:"progress",phase}),ticket=>send({type:"agent",ticket}))
        .then(value=>send({type:"result",value}),error=>send(failure(error)))
        .finally(()=>{if(!cancel.signal.aborted)controller.close();});
    },
    cancel(){cancel.abort();},
  });
  return new Response(body,{headers:{
    "Content-Type":streamType+"; charset=utf-8","Cache-Control":"private, no-store, no-transform",
    "X-Accel-Buffering":"no","X-Content-Type-Options":"nosniff",
  }});
}
