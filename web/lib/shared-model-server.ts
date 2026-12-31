import "server-only";
import { DesktopConnectionError, desktopFetch } from "./desktop-fetch-server";
import { applicationOrigin, privateResponse } from "./account-server";
import { personalAccess } from "./personal-model-server";
import { boundedStream, readBoundedBody } from "./bounded-body";
import { finishResponse } from "./response-tail";
import { sharedRequestError } from "./shared-study-limits";
import { isOfficialModel, type ModelCredential } from "./tutor-provider";
import { streamType } from "./whyboard/stream";
import { publicStudySite, cloudStudy } from "../whyboard.config";

const routes = new Set(["/api/whyboard", "/api/exam-paper", "/api/exam-work", "/api/atlas/import", "/api/learning-review"]);
const catalogPath = "/api/tutor/settings/official";
const unavailable = "官方线路暂未开放或无法连接，个人模型设置未更改。";
type SharedSource = {site:typeof publicStudySite;local:boolean};
type Catalog = {models:string[]; dailyLimits:Record<string,number>};

// Local Next.js must never become a paid relay, even if inherited legacy keys
// or a forged visitor header are present. Only the Worker build replaces these.
export const allowedSharedCredential: (credential:ModelCredential)=>boolean = () => false;
export const sharedRedactions: (credential:ModelCredential)=>string[] = () => [];
export const sendSharedCall: (credential:ModelCredential,endpoint:string,body:string,signal:AbortSignal)=>Promise<Response> = async () => {
  throw new Error("No local shared transport");
};

export function sharedSource(request:Request, local:boolean):SharedSource|null {
  if (process.env.WHYBOARD_DISABLE_OFFICIAL==="1" || process.env.WHYBOARD_RELAY_ONLY==="1" ||
      !(cloudStudy.enabled || process.env.WHYBOARD_ENABLE_CLOUD==="1")) return null;
  const origin=applicationOrigin(request);
  if ((!local && !origin.startsWith("https://")) || origin===publicStudySite) return null;
  // Study content may only go to the fixed Worker.
  if (process.env.WHYBOARD_SHARED_SITE!==undefined && process.env.WHYBOARD_SHARED_SITE!==publicStudySite) return null;
  return {site:publicStudySite,local};
}

// Separate from model selection and personal credentials. Switching models or
// connections never replaces the visitor token. Only its site-bound digest leaves Next.
export function cloudVisitor(request:Request,local:boolean,create=false){
  return personalAccess(request,applicationOrigin(request),local,undefined,"cloud-visitor",create);
}

export function basicPreference(request:Request, local:boolean, account?:string){
  const access=personalAccess(request,applicationOrigin(request),local,account,"cloud-basic-v1");
  const value=request.headers.get("cookie")?.split(";").map(part=>part.trim())
    .find(part=>part.startsWith(access.name+"="))?.slice(access.name.length+1);
  return {...access,model:value ? isOfficialModel(value) ? value : "" : undefined};
}
export function basicInfo(source:SharedSource|null){return source ? {basic:{site:source.site}} : {};}
export function sharedSettings(request:Request,scope:string,source:SharedSource|null,model:string) {
  const configured=!!source && isOfficialModel(model) && !!cloudVisitor(request,source.local).id;
  return privateResponse({scope,configured,shared:true,model,
    ...(model==="deepseek-flash" && {provider:"deepseek"}),...basicInfo(source),
    ...(source ? {sharedSite:source.site} : {reason:unavailable}),
    ...(source && !configured && {reason:"请重新选择官方模型。"})});
}

function studyFetch(path:string, options:{signal:AbortSignal;method?:"POST";headers?:Record<string,string>;body?:string}) {
  if(path!==catalogPath && !routes.has(path))throw new Error("Unknown study route");
  return desktopFetch(publicStudySite+path,process.env.WHYBOARD_STUDY_PROXY,options);
}

export async function officialCatalog(source:SharedSource,signal:AbortSignal):Promise<Catalog>{
  if(source.site!==publicStudySite)throw new Error();
  const response=await studyFetch(catalogPath,{
    signal:AbortSignal.any([signal,AbortSignal.timeout(8000)])});
  if(!response.ok){await response.body?.cancel();throw new Error();}
  const {models,dailyLimits}=JSON.parse((await readBoundedBody(response,32768,8000)).toString("utf8"));
  if(!Array.isArray(models) || !models.length || models.length>2 || new Set(models).size!==models.length ||
     !models.every(id=>isOfficialModel(id) && Number.isSafeInteger(dailyLimits?.[id]) && dailyLimits[id]>0 && dailyLimits[id]<=1000)) throw new Error();
  return {models,dailyLimits:Object.fromEntries(models.map(id=>[id,dailyLimits[id]]))};
}

// Keep incomplete UTF-8 and partial JSON rows private on a late disconnect.
function relayEvents(body:ReadableStream<Uint8Array>,signal:AbortSignal,deadline:AbortSignal){
  const reader=boundedStream(body,2097152,signal,()=>{}).getReader();
  const decoder=new TextDecoder("utf-8",{fatal:true}),encoder=new TextEncoder();
  let pending="",cancelled=false;
  return new ReadableStream<Uint8Array>({
    async pull(controller){
      try {
        for(;;){
          const {value,done}=await reader.read();
          if(cancelled)return;
          pending+=decoder.decode(value,{stream:!done});
          const end=pending.lastIndexOf("\n");
          if(end>=0){
            const rows=pending.slice(0,end+1);
            pending=pending.slice(end+1);
            const terminal=rows.split("\n").filter(Boolean).some(line=>{
              const {type}=JSON.parse(line);
              return type==="result" || type==="error";
            });
            controller.enqueue(encoder.encode(rows));
            if(terminal){controller.close();void finishResponse(reader,signal);}
            return;
          }
          if(done)throw new Error();
        }
      }catch{
        if(cancelled)return;
        void reader.cancel().catch(()=>{});
        const message=deadline.aborted ? "等待官方线路回复超时（WB-04），请稍后重试。" : "未能完整读取官方线路的回复（WB-05），请检查网络后重试。";
        controller.enqueue(encoder.encode(JSON.stringify({type:"error",status:deadline.aborted ? 504 : 503,message})+"\n"));
        controller.close();
      }
    },
    cancel(){cancelled=true;return reader.cancel();},
  });
}

export async function relayStudy(request:Request,source:SharedSource,input:unknown,model:string){
  const path=new URL(request.url).pathname;
  if (!routes.has(path) || request.method!=="POST" || source.site!==publicStudySite || !isOfficialModel(model))
    return privateResponse({message:"仅支持指定学习操作。"},403);
  const visitor=cloudVisitor(request,source.local).id;
  if(!visitor)return privateResponse({message:"访客标识已失效，请在设置中重新选择官方模型。"},409);
  const deadline=AbortSignal.timeout(150000);
  const signal=AbortSignal.any([request.signal,deadline]);
  const events=request.headers.get("accept")?.includes(streamType);
  const split=path==="/api/whyboard" && request.headers.get("x-whyboard-lesson")==="split";
  let received=false;
  try {
    const body=JSON.stringify(input);
    const message=sharedRequestError(path,input,Buffer.byteLength(body));
    if (message) return privateResponse({message},413);
    const response=await studyFetch(path,{
      method:"POST",
      headers:{"x-whyboard-guest":visitor,Accept:events ? streamType : "application/json",...(split && {"x-whyboard-lesson":"split"}),
        ...(split && request.headers.get("x-whyboard-agents")==="parallel" && {"x-whyboard-agents":"parallel"}),
        "Content-Type":"application/json","x-whyboard-model":model},
      body,signal,
    });
    received=true;
    const type=response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    if (type!=="application/json" && type!==streamType) {
      await response.body?.cancel().catch(()=>{});
      return privateResponse({message:response.status===524 || response.status===504 ? "官方线路等待模型回复超时（WB-04），请稍后重试。" :
        "官方线路返回了无法读取的响应（WB-03），请检查网络或稍后重试。"},502);
    }
    const init={status:response.status,headers:{
      "Content-Type":type+"; charset=utf-8","Cache-Control":"private, no-store, no-transform",
      "X-Content-Type-Options":"nosniff","X-Accel-Buffering":"no",
    }};
    if(events && response.ok && type===streamType && response.body){
      return new Response(relayEvents(response.body,signal,deadline),init);
    }
    const bytes=await readBoundedBody(response,2097152);
    if(!bytes.length)throw new Error();
    return new Response(bytes,init);
  } catch(error) {
    if(deadline.aborted)return privateResponse({message:"等待官方线路回复超时（WB-04），请稍后重试。"},504);
    if(error instanceof DesktopConnectionError)return privateResponse({message:"未能通过系统代理连接官方线路（WB-01）。请检查代理和网络连接。"},503);
    return privateResponse({message:received ? "未能完整读取官方线路的回复（WB-05），请检查网络后重试。" :
      "未收到官方线路的响应（WB-02），请检查网络和系统代理后重试。"},503);
  }
}
