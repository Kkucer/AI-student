import "server-only";
import { randomUUID } from "node:crypto";
import { mkdir, open } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { protectCredential, recoverCredential } from "./credential-protection-server";
import { desktopFetch } from "./desktop-fetch-server";
import { personalAccess, type PersonalAccess } from "./personal-model-server";
import { isModelId } from "./tutor-provider";

export const resource="https://api.openai.com/v1";
export const issuer="https://auth.openai.com";
export const permission="chatgpt.tokens.use.direct";
export class PlanError extends Error {
  constructor(message:string,readonly status=400){super(message);}
}
export type Tokens={access:string;refresh:string;identity:string;expires:number;scopes:string[]};
export type Registration={id:string;client:string;subject:string;email?:string;tokens?:Tokens;model?:string};
type State={host:string;accounts:Registration[];active?:string;welcomed?:boolean};
export function planAccess(request:Request,origin:string,create=false){
  return personalAccess(request,origin,true,undefined,"chatgpt",create);
}

// Separate from API keys. The decryption key stays in this WebView's HttpOnly cookie.
// An immediate transaction serializes rotating grants even across two local processes.
export async function withPlan<T>(access:PersonalAccess,run:(state:State)=>Promise<T>|T):Promise<T>{
  if(!access.id || !access.token)throw new PlanError("请允许本机 Cookie，然后重新授权。",401);
  const dir=join(homedir(),".whyboard","chatgpt");
  await mkdir(dir,{recursive:true,mode:0o700});
  const file=join(dir,access.id+".sqlite");
  await (await open(file,"a",0o600)).close();
  const {DatabaseSync}=await import("node:sqlite");
  const db=new DatabaseSync(file);
  const key=Buffer.from(access.token,"base64url"),aad=Buffer.from(access.id);
  try {
    const deadline=Date.now()+16_000;
    for(;;){
      try {db.exec("BEGIN IMMEDIATE");break;}
      catch(error){
        if((error as {errcode?:number}).errcode!==5 || Date.now()>deadline)throw error;
        await delay(50);
      }
    }
    db.exec("CREATE TABLE IF NOT EXISTS plan (id INTEGER PRIMARY KEY, value TEXT NOT NULL)");
    const row=db.prepare("SELECT value FROM plan WHERE id=1").get();
    const before=row ? recoverCredential(key,aad,row.value,2_000_000) : "";
    const state:State=before ? JSON.parse(before) : {host:`urn:uuid:${randomUUID()}`,accounts:[]};
    // A rotated token must persist even if a subsequent catalog call fails.
    try {return await run(state);}
    finally {
      const after=JSON.stringify(state);
      if(after!==before){
        const sealed=protectCredential(key,aad,after);
        if(sealed.length>2_000_000)throw new PlanError("本机保存的账号过多，请先断开不用的账号。");
        db.prepare("INSERT OR REPLACE INTO plan VALUES (1,?)").run(sealed);
      }
      db.exec("COMMIT");
    }
  } finally {db.close();}
}

export function accountFor(state:State,id:unknown){
  const account=state.accounts.find(a=>a.id===id);
  if(!account)throw new PlanError("请重新选择 ChatGPT 账号。");
  return account;
}
export function describePlan(state:State){
  return {active:state.active,accounts:state.accounts.map((a,index)=>({id:a.id,label:`${a.email || "ChatGPT"} · ${index+1}`,
    signedIn:!!a.tokens,enabled:!!a.tokens?.scopes.includes(permission),model:a.model}))};
}
export const signInAgain="ChatGPT 授权已失效，请到设置中重新登录。";
const noPermission="请在 ChatGPT 授权页允许 Whyboard 使用订阅额度。";
const terminal=new Set(["invalid_grant","invalid_refresh_token","token_expired","refresh_token_expired","refresh_token_invalidated","refresh_token_reused"]);
export const jwksUrl=issuer+"/.well-known/jwks.json";
const oauth=issuer+"/api/accounts/oauth/";
export async function planFetch(url:string,options:Parameters<typeof desktopFetch>[2]){
  if(url===oauth+"token" || url===oauth+"revoke" || url===jwksUrl)
    return desktopFetch(url,process.env.WHYBOARD_CHATGPT_AUTH_PROXY,options);
  if(url===resource+"/models" || url===resource+"/responses")
    return desktopFetch(url,process.env.WHYBOARD_CHATGPT_API_PROXY,options);
  throw new Error("Unexpected ChatGPT endpoint");
}
function form(path:"token"|"revoke",params:Record<string,string>){
  return planFetch(oauth+path,{method:"POST",body:new URLSearchParams(params),signal:AbortSignal.timeout(10_000)});
}
export async function exchange(client:string,grant:Record<string,string>,account?:Registration):Promise<Tokens>{
  const result=await form("token",{client_id:client,resource,...grant}).catch(()=>{
    throw new PlanError("无法连接 ChatGPT 授权服务，请检查网络和系统代理设置，重启工作台后重试。",503);
  });
  const data=await result.json().catch(()=>null);
  if(!result.ok){
    // Only translate known errors. OAuth responses can contain credentials or account details.
    const code=data?.error?.code ?? data?.error;
    if(account && terminal.has(code)){
      delete account.tokens;
      delete account.model;
      throw new PlanError(signInAgain,401);
    }
    if(code==="unsupported_country_region_territory")throw new PlanError("OpenAI 暂不支持当前网络所在的地区。请在支持的地区使用 ChatGPT 订阅。",403);
    if(code==="invalid_grant")throw new PlanError("本次 ChatGPT 授权码已过期或失效，请从 Whyboard 重新发起登录。",400);
    if(result.status===403)throw new PlanError("ChatGPT 拒绝了授权请求（403），请检查网络、账号和工作区权限。",403);
    if(result.status===429)throw new PlanError("ChatGPT 授权请求过于频繁，请稍后重试。",429);
    throw new PlanError(`ChatGPT ${account ? "续期" : "授权"}未完成（HTTP ${result.status}），请稍后重试。`,502);
  }
  // Keep only the ID token verified during sign-in as the reauthorization hint.
  const identity=account?.tokens?.identity ?? data?.id_token;
  if(data?.token_type?.toLowerCase()!=="bearer" || typeof identity!=="string" || !identity ||
    ![data.access_token,data.refresh_token].every(t=>typeof t==="string" && /^[!-~]{8,32768}$/.test(t)) ||
    !Number.isFinite(data.expires_in) || data.expires_in<=0)throw new PlanError("ChatGPT 返回的授权信息不完整，请重新登录。",502);
  return {identity,access:data.access_token,refresh:data.refresh_token,expires:Date.now()+data.expires_in*1000,
    scopes:typeof data.scope==="string" ? data.scope.split(/\s+/) : account?.tokens?.scopes ?? []};
}
async function bearer(account:Registration){
  if(!account.tokens)throw new PlanError(signInAgain,401);
  if(!account.tokens.scopes.includes(permission))throw new PlanError(noPermission,403);
  if(account.tokens.expires<Date.now()+60_000){
    account.tokens=await exchange(account.client,{grant_type:"refresh_token",refresh_token:account.tokens.refresh},account);
    if(!account.tokens.scopes.includes(permission))throw new PlanError(noPermission,403);
  }
  return account.tokens.access;
}

export async function disconnect(account:Registration){
  const tokens=account.tokens;
  delete account.tokens;
  delete account.model;
  if(!tokens)return true;
  for(let i=0;i<2;i++){
    if(i)await delay(500);
    const response=await form("revoke",{client_id:account.client,token:tokens.refresh,token_type_hint:"refresh_token"}).catch(()=>null);
    if(response?.status===200)return true;
    if(response && response.status<500)break;
  }
  return false;
}
export function planFailure(status:number){
  if(status===401)return signInAgain;
  if(status===403)return "此 ChatGPT 账号、工作区或所在地区暂时无法使用订阅授权。请检查套餐和授权范围。";
  if(status===429 || status===402)return "ChatGPT 用量受限，请在 ChatGPT 设置中管理用量，或稍后重试。";
  if(status===400 || status===404)return "ChatGPT 未接受此请求，请检查所选模型和输入类型。";
  return "暂时无法连接 ChatGPT，请稍后重试。";
}
export async function catalog(account:Registration){
  const token=await bearer(account);
  const res=await planFetch(resource+"/models",{headers:{Authorization:"Bearer "+token},signal:AbortSignal.timeout(10_000)});
  if(!res.ok){await res.body?.cancel();throw new PlanError(planFailure(res.status),res.status);}
  const data=await res.json();
  const models:{id:string;name:string}[]=[];
  if(Array.isArray(data?.models))for(const item of data.models){
    if(item?.visibility==="list" && isModelId(item.slug) && typeof item.display_name==="string")models.push({id:item.slug,name:item.display_name});
  }
  if(!models.length)throw new PlanError("此 ChatGPT 工作区没有可用模型，请检查订阅资格。",403);
  return models;
}

export async function selectedPlan(access:PersonalAccess,forStudy=false){
  if(!access.id)return;
  return withPlan(access,async state=>{
    if(!state.active)return;
    const account=accountFor(state,state.active);
    const configured=!!account.tokens?.scopes.includes(permission) && !!account.model;
    return {chatgpt:account.id,model:account.model,configured,apiKey:forStudy ? await bearer(account) : undefined};
  });
}
