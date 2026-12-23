import "server-only";
import { parseModelJson } from "../model-json";
import { isRecord } from "./validation";
import type { OnPreview, Preview } from "./stream";

// Only close containers for the ephemeral preview. The final response is always
// parsed from the original bytes and validated by the regular model protocol.
function partialObject(text:string){
  let source=text.trimStart().replace(/^<think>[\s\S]*?<\/think>\s*/i,"").replace(/^```(?:json)?\s*/i,"");
  if(!source.startsWith("{"))return;
  let quoted=false;
  const stack:string[]=[];
  for(let i=0;i<source.length;i++){
    const ch=source[i];
    if(quoted){
      if(ch==="\\"){
        if(i+1===source.length || /^\\u[\da-f]{0,3}$/i.test(source.slice(i,i+6))){
          source=source.slice(0,i);
          break;
        }
        i++;
      }else if(ch==='"')quoted=false;
    }else if(ch==='"')quoted=true;
    else if(ch==="{" || ch==="[")stack.push(ch==="{"?"}":"]");
    else if(ch==="}" || ch==="]"){
      if(stack.pop()!==ch)return;
      if(!stack.length)break;
    }
    if(stack.length>20)return;
  }
  try{
    const value=parseModelJson(source+(quoted?'"':"")+stack.reverse().join(""));
    if(isRecord(value))return value;
  }catch{ /* Waiting for the rest of a property or a JSON escape. */ }
}

function safeText(value:unknown,secrets:string[]){
  if(typeof value!=="string" || /!\[|<\s*\/?\s*(?:img|iframe|script|object|svg|video|audio|think)\b/i.test(value))return "";
  // A credential can straddle two provider frames. Hold a matching suffix until
  // it is known to be ordinary text. Never pass through unparsed provider JSON.
  let safe=value;
  for(const secret of secrets){
    if(!secret)continue;
    if(value.includes(secret))return "";
    const suffix=value.lastIndexOf(secret[0]);
    if(suffix<0)continue;
    for(let index=value.indexOf(secret[0],Math.max(0,value.length-secret.length));index>=0;index=value.indexOf(secret[0],index+1)){
      if(secret.startsWith(value.slice(index))){
        safe=safe.slice(0,index);
        break;
      }
    }
  }
  return safe.replace(/[\uD800-\uDBFF]$/,"");
}

/** Plain Markdown streaming for exam discussions. Never send provider reasoning. */
export function markdownCollector(secret:string,emit:OnPreview){
  let raw="";
  let last=0;
  return (delta:string)=>{
    if(raw.length>50000)return;
    raw+=delta;
    if(Date.now()-last<72)return;
    const body=safeText(raw.trimStart().replace(/^<think>[\s\S]*?<\/think>\s*/i,""),[secret]);
    if(!body || body.length>3000 || /^<[^>]*$/.test(body))return;
    last=Date.now();
    emit({title:"",body});
  };
}

export function previewCollector(lesson:boolean,secrets:string[],emit:OnPreview){
  let source="";
  let sent:Preview={title:"",body:""};
  let inspected=0;
  return (delta:string)=>{
    if(source.length>100_000)return;
    source+=delta;
    if(source.length>100_000)return;
    const now=Date.now();
    if((sent.body || source.length>1024) && now-inspected<72 && !/["\]]\s*\}\s*$/.test(delta))return;
    inspected=now;
    const value=partialObject(source);
    if(!value)return;
    const read=(item:unknown)=>safeText(item,secrets);
    const title=lesson ? read(value.title).slice(0,160) : "";
    const overview=lesson ? read(value.message) : "";
    let body="";
    if(!lesson)body=read(value.message);
    else if(value.kind==="concept" || (!value.answer && Array.isArray(value.sections) && value.sections.length)){
      const sections=Array.isArray(value.sections)?value.sections.filter(isRecord).slice(0,7):[];
      body=sections.map(section=>{
        const heading=read(section.title);
        return [heading && "## "+heading,read(section.body)].filter(Boolean).join("\n\n");
      }).join("\n\n");
    }else body=read(value.answer);
    if(overview)body=[overview,body].filter(Boolean).join("\n\n");
    if(!body.trim() || body.length>20000 || (body===sent.body && title===sent.title))return;
    sent={title,body};
    emit(sent);
  };
}
