import type { ApiProtocol } from "./tutor-provider";
import { finishResponse } from "./response-tail";

export class StreamFailure extends Error {
  constructor(readonly reason:"refusal"|"truncated"|"failed"|"interrupted"|"usage-limit"|"usage-unavailable"|"bad-event"|"bad-json"|"empty"|"oversized") {
    super(reason);
  }
}

// SSE frames can span reads, including the middle of a UTF-8 character or CRLF.
async function* events(body:ReadableStream<Uint8Array>,signal:AbortSignal,detect?: (kind:"batch"|"stream")=>void,completed?:()=>boolean) {
  const reader=body.getReader();
  const abort=()=>{void reader.cancel().catch(()=>{});};
  signal.addEventListener("abort",abort,{once:true});
  const decoder=new TextDecoder("utf-8",{fatal:!!detect});
  let pending="";
  let size=0;
  let format:"batch"|"stream"|undefined=detect ? undefined : "stream";
  try {
    signal.throwIfAborted();
    while(true){
      const {value,done}=await reader.read();
      size+=value?.byteLength ?? 0;
      if(size>4*1024*1024)throw new StreamFailure("oversized");
      try {pending+=decoder.decode(value,{stream:!done});}
      catch {throw new StreamFailure(format==="batch" ? "bad-json" : "bad-event");}
      // Subscription and compatible gateways may omit or mislabel the media
      // type. Read the original bytes once, including split UTF-8 characters.
      if(!format){
        pending=pending.trimStart();
        if(!pending && !done)continue;
        if(!pending)throw new StreamFailure("empty");
        format=pending.startsWith("{") ? "batch" : "stream";
        detect?.(format);
      }
      if(format==="batch"){
        if(!done)continue;
        yield {data:pending,buffered:true,event:""};
        break;
      }
      const frames=pending.split(/\r?\n\r?\n/);
      pending=done ? "" : frames.pop() ?? "";
      for(const frame of frames){
        const lines=frame.split(/\r?\n/);
        const event=lines.find(line=>line.startsWith("event:"))?.slice(6).trim() ?? "";
        const data=lines.filter(line=>line.startsWith("data:"))
          .map(line=>line.slice(5).trimStart()).join("\n");
        if(/^(?:ping|keep-?alive|heartbeat)$/i.test(data.trim()) && (!event || /^(?:ping|keep-?alive|heartbeat)$/i.test(event)))continue;
        if(data.trim())yield {data,buffered:false,event};
      }
      if(done)break;
    }
  } finally {
    signal.removeEventListener("abort",abort);
    if(format==="stream" && completed?.() && !signal.aborted){
      void finishResponse(reader,signal,4*1024*1024-size);
    }else{
      await reader.cancel().catch(()=>{});
      reader.releaseLock();
    }
  }
}

type Block={type?:string;text?:string};
type Item={type?:string;phase?:string;content?:Block[]};
type ResponseOutput={
  status?:string;output_text?:string;output?:Item[];error?:{code?:string};
  incomplete_details?:{reason?:string};
};
type Frame={
  type?:string; error?:{code?:string};code?:string;
  choices?:Array<{index?:number;finish_reason?:string;delta?:{content?:string;refusal?:string;reasoning_content?:string}}>;
  delta?:string|{type?:string;text?:string;stop_reason?:string};
  content_block?:Block;
  part?:Block;
  text?:string;
  output_index?:number;content_index?:number;item?:Item;
  response?:ResponseOutput;
};

function failed(code?:string):never {
  if(code==="subscription_sharing_usage_limit_exceeded")throw new StreamFailure("usage-limit");
  if(code==="subscription_sharing_usage_unavailable")throw new StreamFailure("usage-unavailable");
  throw new StreamFailure("failed");
}

function itemText(item:Item){
  if(!item || (item.type && item.type!=="message"))return "";
  const blocks=Array.isArray(item.content) ? item.content : [];
  if(blocks.some(block=>block?.type==="refusal"))throw new StreamFailure("refusal");
  return blocks.filter(block=>block?.type==="output_text" && typeof block.text==="string").map(block=>block.text).join("");
}

// A commentary message may contain examples or braces unrelated to the final JSON.
export function responseText(response:ResponseOutput){
  if(response.error || response.status==="failed")failed(response.error?.code);
  if(response.incomplete_details || response.status==="incomplete")
    throw new StreamFailure(response.incomplete_details?.reason==="max_output_tokens" ? "truncated" : "refusal");
  if(response.status!==undefined && response.status!=="completed")throw new StreamFailure("interrupted");
  const items=Array.isArray(response.output) ? response.output : [];
  const text=items.filter(item=>item?.phase!=="commentary").map(itemText).join("");
  if(text.trim() || items.some(item=>item?.phase==="commentary"))return text;
  return typeof response.output_text==="string" ? response.output_text : "";
}

function combine(parts:Map<number,string>){
  return Array.from(parts).sort(([a],[b])=>a-b).map(([,text])=>text).join("");
}

/** Emit just the model's visible text, ignoring reasoning, usage and tool events. */
export async function readModelStream(body:ReadableStream<Uint8Array>,protocol:ApiProtocol,
  onText:(part:string)=>void,signal:AbortSignal,onReasoning?:()=>void,detect?: (kind:"batch"|"stream")=>void,reuse=false,
  readBatch?:(value:unknown)=>string){
  let output="";
  let finished=false;
  let messageEnd=false;
  const messages=new Map<number,Map<number,string>>();
  const commentary=new Set<number>();
  function append(text?:string){
    if(!text || typeof text!=="string")return;
    output+=text;
    onText(text);
  }
  for await(const {data,buffered,event} of events(body,signal,detect,reuse ? ()=>finished : undefined)){
    signal.throwIfAborted();
    if(data.trim()==="[DONE]"){
      if(protocol==="chat")finished=true;
      break;
    }
    let frame:Frame;
    try {
      frame=JSON.parse(data);
      if(!frame || typeof frame!=="object" || Array.isArray(frame) || (frame.type!==undefined && typeof frame.type!=="string"))throw new SyntaxError();
    }catch{throw new StreamFailure(buffered ? "bad-json" : "bad-event");}
    if(!frame.type && event)frame.type=event;
    if(frame.error || frame.type==="error" || frame.type==="response.failed")failed(frame.response?.error?.code ?? frame.error?.code ?? frame.code);
    if(buffered && !frame.type?.startsWith("response.")){
      output=readBatch ? readBatch(frame) : responseText(frame as ResponseOutput);
      finished=true;
      break;
    }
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
      const index=frame.output_index ?? 0;
      const part=frame.content_index ?? 0;
      if(frame.item?.phase==="commentary"){
        commentary.add(index);
        messages.delete(index);
      }
      // Text, content parts and messages finish independently. Replace only
      // the corresponding partial data; none of these events commits a response.
      if(!commentary.has(index)){
        if(frame.type==="response.content_part.done" && frame.part?.type==="refusal")throw new StreamFailure("refusal");
        if(frame.type==="response.output_text.delta" || frame.type==="response.output_text.done" ||
          (frame.type==="response.content_part.done" && frame.part?.type==="output_text")){
          const parts=messages.get(index) ?? new Map<number,string>();
          const text=frame.type==="response.content_part.done" ? frame.part?.text : frame.text;
          if(frame.type==="response.output_text.delta" && typeof frame.delta==="string"){
            parts.set(part,(parts.get(part) ?? "")+frame.delta);
            append(frame.delta);
          }else if(typeof text==="string" && text)parts.set(part,text);
          messages.set(index,parts);
        }
        if(frame.type==="response.output_item.done" && frame.item){
          const final=itemText(frame.item);
          if(final)messages.set(index,new Map([[0,final]]));
        }
      }
      if(frame.type==="response.incomplete"){
        throw new StreamFailure(frame.response?.incomplete_details?.reason==="max_output_tokens"?"truncated":"refusal");
      }
      if(frame.type==="response.refusal.delta" || frame.type==="response.refusal.done")throw new StreamFailure("refusal");
      if(frame.type==="response.completed" && frame.response){
        const final=responseText(frame.response);
        if(Array.isArray(frame.response.output))frame.response.output.forEach((item,index)=>{
          if(item?.phase==="commentary")messages.delete(index);
        });
        output=final.trim() ? final : combine(new Map(Array.from(messages,([k,parts])=>[k,combine(parts)])));
        finished=true;
      }
    }
    if(finished)break;
  }
  signal.throwIfAborted();
  if(!finished)throw new StreamFailure("interrupted");
  if(!output.trim())throw new StreamFailure("empty");
  return output;
}
