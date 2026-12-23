import { isRecord } from "./validation";

export const streamType="application/x-ndjson";
export type Preview={title:string;body:string};
export type OnPreview=(preview:Preview)=>void;
export type StudyEvent=
  | {type:"preview";value:Preview}
  | {type:"append";text:string}
  | {type:"result";value:object}
  | {type:"error";status:number;message:string;code?:string};

/** Only a final, validated result can reach the ordinary save path. */
export async function readStudyResponse(response:Response,preview?:OnPreview){
  if(!response.headers.get("content-type")?.includes(streamType) || !response.body){
    return {status:response.status,data:await response.json().catch(()=>null)};
  }
  const reader=response.body.getReader();
  const decoder=new TextDecoder();
  let pending="";
  let draft:Preview|undefined;
  try{
    for(;;){
      const {value,done}=await reader.read();
      pending+=decoder.decode(value,{stream:!done});
      const lines=pending.split("\n");
      pending=done ? "" : lines.pop()??"";
      for(const line of lines){
        if(!line)continue;
        const event:unknown=JSON.parse(line);
        if(!isRecord(event))throw new Error("生成中断，输入已保留。请重试。");
        if(event.type==="result" && isRecord(event.value))return {status:200,data:event.value};
        if(event.type==="error" && typeof event.status==="number")return {status:event.status,data:event};
        if(event.type==="preview" && isRecord(event.value)){
          const {title,body}=event.value;
          if(typeof title==="string" && typeof body==="string" && body.length<=20000){
            draft={title,body};
            preview?.(draft);
          }
        }else if(event.type==="append" && typeof event.text==="string" && draft){
          if(draft.body.length+event.text.length>20000)throw new Error("回复过长，请缩短问题后再试。");
          draft={title:draft.title,body:draft.body+event.text};
          preview?.(draft);
        }
      }
      if(done || pending.length>2_000_000)throw new Error("生成中断，输入已保留。请重试。");
    }
  }finally{
    await reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
}
