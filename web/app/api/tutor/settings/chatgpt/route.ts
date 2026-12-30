import { applicationOrigin, isSameOrigin, privateResponse } from "@/lib/account-server";
import { readBoundedJson } from "@/lib/bounded-body";
import { credentialLoopback } from "@/lib/credential-protection-server";
import { personalCookie } from "@/lib/personal-model-server";
import { basicPreference } from "@/lib/shared-model-server";
import { accountFor, catalog, describePlan, disconnect, planAccess, PlanError, withPlan } from "@/lib/chatgpt-server";
import { loginStatus, prepareLogin } from "@/lib/chatgpt-login-server";

export const runtime="nodejs";

export async function POST(request:Request){
  const origin=applicationOrigin(request),site=request.headers.get("sec-fetch-site");
  if(!credentialLoopback(request,origin,true) || !isSameOrigin(request) || (site && site!=="same-origin")){
    return privateResponse({error:"请在本机 Whyboard 设置中连接 ChatGPT。"},403);
  }
  try {
    const input=await readBoundedJson(request,1024).catch(()=>null);
    if(!input?.value || typeof input.value!=="object")throw new PlanError("无效的授权操作。");
    const {action,id,model}=input.value as Record<string,unknown>;
    const access=planAccess(request,origin,action==="list");
    if(!access.id)throw new PlanError("请允许本机 Cookie 后重新进入设置。",401);
    if(action==="prepare")return privateResponse(await prepareLogin(access,typeof id==="string" ? id : undefined));
    if(action==="status" || action==="cancel")return privateResponse(loginStatus(access,id,action==="cancel"));
    const result=await withPlan(access,async state=>{
      if(action==="list")return describePlan(state);
      if(action==="api"){delete state.active;return describePlan(state);}
      const account=accountFor(state,id);
      if(action==="disconnect")return {revoked:await disconnect(account)};
      if(action==="models")return {models:await catalog(account)};
      if(action==="activate"){
        if(typeof model!=="string" || !(await catalog(account)).some(m=>m.id===model))throw new PlanError("请重新选择可用的 ChatGPT 模型。");
        account.model=model;state.active=account.id;
        const welcome=!state.welcomed;state.welcomed=true;
        return {welcome};
      }
      throw new PlanError("未知的授权操作。");
    });
    const response=privateResponse(result);
    if(action==="list")personalCookie(response,access,access.token);
    if(action==="activate" || action==="api")personalCookie(response,basicPreference(request,true));
    return response;
  }catch(error){
    return error instanceof PlanError ? privateResponse({error:error.message},error.status) : privateResponse({error:"暂时无法连接 ChatGPT，请检查网络和本机存储后重试。"},503);
  }
}
