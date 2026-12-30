import type { ApiProtocol } from "./tutor-provider";

export class StreamFailure extends Error {
  constructor(readonly reason:"refusal"|"truncated"|"failed"|"interrupted") {
    super(reason);
  }
}

// SSE frames can span reads, including the middle of a UTF-8 character or CRLF.
async function* events(body:ReadableStream<Uint8Array>,signal:AbortSignal) {
  const reader=body.getReader();
  const abort=()=>{void reader.cancel().catch(()=>{});};
  signal.addEventListener("abort",abort,{once:true});
  const decoder=new TextDecoder();
  let pending="";
  let size=0;
  try {
    signal.throwIfAborted();
    while(true){
      const {value,done}=await reader.read();
      size+=value?.byteLength ?? 0;
      if(size>4*1024*1024)throw new StreamFailure("failed");
      pending+=decoder.decode(value,{stream:!done});
      const frames=pending.split(/\r?\n\r?\n/);
      pending=done ? "" : frames.pop() ?? "";
      for(const frame of frames){
        const data=frame.split(/\r?\n/).filter(line=>line.startsWith("data:"))
          .map(line=>line.slice(5).trimStart()).join("\n");
        if(data.trim())yield data;
      }
      if(done)break;
    }
  } finally {
    signal.removeEventListener("abort",abort);
    await reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
}

type Block={type?:string;text?:string};
type Frame={
  type?:string; error?:unknown;
  choices?:Array<{index?:number;finish_reason?:string;delta?:{content?:string;refusal?:string;reasoning_content?:string}}>;
  delta?:string|{type?:string;text?:string;stop_reason?:string};
  content_block?:Block;
  response?:{
    status?:string;output_text?:string;output?:{content?:Block[]}[];
    incomplete_details?:{reason?:string};
  };
};

/** Emit just the model's visible text, ignoring reasoning, usage and tool events. */
export async function readModelStream(body:ReadableStream<Uint8Array>,protocol:ApiProtocol,
  onText:(part:string)=>void,signal:AbortSignal,onReasoning?:()=>void){
  let output="";
  let finished=false;
  let messageEnd=false;
  function append(text?:string){
    if(!text || typeof text!=="string")return;
    output+=text;
    onText(text);
  }
  for await(const data of events(body,signal)){
    signal.throwIfAborted();
    if(data.trim()==="[DONE]"){
      if(protocol==="chat")finished=true;
      break;
    }
    const frame:Frame=JSON.parse(data);
    if(frame.error || frame.type==="error" || frame.type==="response.failed")throw new StreamFailure("failed");
    // At most one status change. Reasoning itself never reaches the preview.
    if(!output && onReasoning && (frame.type==="response.reasoning_text.delta" || frame.type==="response.reasoning_summary_text.delta" ||
      frame.choices?.[0]?.delta?.reasoning_content || (frame.type==="content_block_delta" && typeof frame.delta==="object" && frame.delta?.type==="thinking_delta"))){
      onReasoning();
      onReasoning=undefined;
    }
    if(protocol==="chat"){
      const choice=frame.choices?.find(item=>(item.index??0)===0);
      if(!choice)continue;
      if(choice.finish_reason==="length")throw new StreamFailure("truncated");
      if(choice.delta?.refusal || (choice.finish_reason && choice.finish_reason!=="stop"))throw new StreamFailure("refusal");
      append(choice.delta?.content);
      if(choice.finish_reason==="stop")finished=true;
    }else if(protocol==="messages"){
      if(frame.type==="content_block_start" && frame.content_block?.type==="text")append(frame.content_block.text);
      if(typeof frame.delta==="object" && frame.delta){
        if(frame.type==="content_block_delta" && frame.delta.type==="text_delta")append(frame.delta.text);
        if(frame.type==="message_delta"){
          if(frame.delta.stop_reason==="max_tokens")throw new StreamFailure("truncated");
          if(frame.delta.stop_reason==="refusal")throw new StreamFailure("refusal");
          messageEnd=frame.delta.stop_reason==="end_turn";
        }
      }
      if(frame.type==="message_stop" && messageEnd)finished=true;
    }else{
      if(frame.type==="response.output_text.delta" && typeof frame.delta==="string")append(frame.delta);
      if(frame.type==="response.incomplete"){
        throw new StreamFailure(frame.response?.incomplete_details?.reason==="max_output_tokens"?"truncated":"refusal");
      }
      if(frame.type==="response.refusal.delta" || frame.type==="response.refusal.done")throw new StreamFailure("refusal");
      if(frame.type==="response.completed" && frame.response?.status==="completed"){
        const blocks=frame.response.output?.flatMap(item=>item.content??[])??[];
        if(blocks.some(item=>item.type==="refusal"))throw new StreamFailure("refusal");
        const final=frame.response.output_text || blocks.filter(item=>item.type==="output_text").map(item=>item.text).join("");
        if(final)output=final;
        finished=true;
      }
    }
    if(finished)break;
  }
  signal.throwIfAborted();
  if(!finished || !output.trim())throw new StreamFailure("interrupted");
  return output;
}
