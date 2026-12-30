import "server-only";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { createRemoteJWKSet, customFetch, jwtVerify } from "jose";
import { accountFor, exchange, issuer, jwksUrl, permission, PlanError, planFetch, resource, withPlan } from "./chatgpt-server";
import type { PersonalAccess } from "./personal-model-server";

const keys=createRemoteJWKSet(new URL(jwksUrl),{timeoutDuration:10_000,
  [customFetch]:async (_url,{headers,signal})=>{
    const res=await planFetch(jwksUrl,{headers,signal}).catch(()=>null);
    if(!res?.ok){
      await res?.body?.cancel();
      throw new PlanError("无法获取 ChatGPT 登录验证公钥，请检查网络后重新登录。",503);
    }
    return res;
  },
});
const random=()=>randomBytes(32).toString("base64url");
type Attempt={id:string;close:()=>void;account?:string;error?:string};
const shared=globalThis as typeof globalThis & {whyboardSignIns?:Map<string,Attempt>};
const attempts=shared.whyboardSignIns ??= new Map<string,Attempt>();

export function loginStatus(access:PersonalAccess,id:unknown,cancel=false){
  const attempt=attempts.get(access.id!);
  if(!attempt || attempt.id!==id)throw new PlanError("授权已过期，请重新登录。",409);
  if(cancel || attempt.account || attempt.error){attempt.close();attempts.delete(access.id!);}
  if(attempt.error && !cancel)throw new PlanError(attempt.error);
  return {account:attempt.account};
}

// A separate loopback listener lets the system browser return to the WebView
// without sharing its cookies, exposing a token to JS, or logging callback URLs.
export async function prepareLogin(access:PersonalAccess,accountId?:string){
  const owner=access.id!;
  const {host,account}=await withPlan(access,state=>({host:state.host,account:accountId ? accountFor(state,accountId) : undefined}));
  attempts.get(owner)?.close();
  if(!attempts.has(owner) && attempts.size>=16)throw new PlanError("同时登录的账号过多，请稍后重试。",429);
  const state=random(),nonce=random(),verifier=random(),id=random();
  let origin="",started=false,used=false,closed=false;
  const attempt:Attempt={id,close(){closed=true;server.close();clearTimeout(timer);}};
  const server=createServer(async(req,res)=>{
    res.setHeader("Cache-Control","no-store");
    res.setHeader("Referrer-Policy","no-referrer");
    res.setHeader("Content-Security-Policy","default-src 'none'; frame-ancestors 'none'");
    res.setHeader("Content-Type","text/plain; charset=utf-8");
    res.setHeader("Connection","close");
    const reject=()=>{res.writeHead(400);res.end("无效或过期的授权请求。请返回 Whyboard 重试。");};
    if(closed || used || req.method!=="GET" || `http://${req.headers.host}`!==origin || !req.url?.startsWith("/"))return reject();
    const redirect_uri=origin+"/auth/callback";
    if(req.url===`/start/${id}` && !started){
      started=true;
      const params=new URLSearchParams({response_type:"code",state,nonce,redirect_uri,resource,ext_agent_host_id:host,
        client_id:account?.client ?? "dynamic_agent_client",scope:`openid profile email offline_access resource.invoke ${permission}`,
        code_challenge_method:"S256",code_challenge:createHash("sha256").update(verifier).digest("base64url")});
      if(!account)params.set("agent_name_hint","Whyboard");
      if(account?.tokens){
        params.set("id_token_hint",account.tokens.identity);
        if(!account.tokens.scopes.includes(permission))params.set("prompt","consent");
      }
      res.writeHead(302,{Location:`${issuer}/api/accounts/authorize?${params}`});res.end();return;
    }
    if(!started || !req.url.startsWith("/auth/callback?"))return reject();
    const params=new URLSearchParams(req.url.slice(req.url.indexOf("?")+1));
    if(params.get("state")!==state || params.getAll("state").length!==1 || (params.has("iss") && params.get("iss")!==issuer))return reject();
    used=true;
    try {
      if(params.has("error"))throw new PlanError(params.get("error")==="access_denied" ? "已取消 ChatGPT 授权。" : "ChatGPT 未完成授权，请检查账号权限。");
      const code=params.get("code"),client=params.get("client_id") ?? account?.client;
      if(!code || !client || !/^[\w.-]{1,256}$/.test(client) || client==="dynamic_agent_client" || (account && client!==account.client)){
        throw new PlanError("ChatGPT 注册信息不匹配，请重新授权。");
      }
      const tokens=await exchange(client,{code,code_verifier:verifier,grant_type:"authorization_code",redirect_uri});
      const {payload}=await jwtVerify(tokens.identity,keys,{issuer,audience:client,algorithms:["RS256"],requiredClaims:["sub","exp","iat","nonce"]});
      const subject=payload.sub;
      const requireParty=payload.azp!==undefined || (Array.isArray(payload.aud) && payload.aud.length>1);
      if(typeof subject!=="string" || !subject.trim() || payload.nonce!==nonce || (account && subject!==account.subject) ||
        (requireParty && payload.azp!==client) || !payload.iat || payload.iat>Date.now()/1000+5)throw new PlanError("ChatGPT 账号验证未通过，请重新登录。");
      attempt.account=await withPlan(access,store=>{
        if(closed || attempts.get(owner)!==attempt)throw new PlanError("授权已取消。");
        const previous=store.accounts.find(a=>a.client===client);
        if(previous && (previous.subject!==subject || previous.id!==accountId))throw new PlanError("请从已保存的账号重新登录。");
        const next=previous ?? {id:randomUUID(),client,subject};
        if(!previous)store.accounts.push(next);
        Object.assign(next,{tokens,email:typeof payload.email==="string" ? payload.email : undefined});
        return next.id;
      });
      res.end(tokens.scopes.includes(permission) ? "登录成功。请返回 Whyboard 选择模型并启用 ChatGPT 订阅。" : "已登录，但尚未允许使用订阅额度。请返回 Whyboard 重新授权。");
    }catch(error){
      attempt.error=error instanceof PlanError ? error.message : "无法验证 ChatGPT 登录，请检查网络和系统时间后重试。";
      res.end(attempt.error+" 请返回 Whyboard。");
    }finally{server.close();}
  });
  server.unref();
  await new Promise<void>((resolve,reject)=>server.once("error",reject).listen(0,"127.0.0.1",resolve));
  const address=server.address();
  if(!address || typeof address==="string"){server.close();throw new Error();}
  origin=`http://127.0.0.1:${address.port}`;
  const timer=setTimeout(()=>{attempt.close();if(attempts.get(owner)===attempt)attempts.delete(owner);},600_000).unref();
  attempts.set(owner,attempt);
  return {id,url:`${origin}/start/${id}`};
}
