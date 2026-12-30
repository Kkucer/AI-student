import "server-only";
import { Agent, request as httpsRequest } from "node:https";
import { pipeline, Readable } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate, createZstdDecompress } from "node:zlib";

type Options={signal:AbortSignal;method?:"GET"|"POST";headers?:HeadersInit;body?:string|URLSearchParams};

export class DesktopConnectionError extends Error {
  constructor(){super("System proxy connection failed");this.name="DesktopConnectionError";}
}

// Next can load the catalog and study routes in separate module instances. Pool
// only sockets for the same fixed origin and local proxy, never request headers.
const runtime=globalThis as typeof globalThis & {whyboardDesktopAgents?:Map<string,Agent>};
const connectMs=12_000;
function proxyAgent(url:string,proxy:string){
  const agents=runtime.whyboardDesktopAgents ??= new Map<string,Agent>();
  const key=new URL(url).origin+"|"+proxy;
  let agent=agents.get(key);
  if(!agent){
    agent=new Agent({keepAlive:true,maxFreeSockets:2,timeout:connectMs,proxyEnv:{HTTPS_PROXY:proxy,NODE_ENV:process.env.NODE_ENV}});
    agents.set(key,agent);
  }
  return agent;
}

// Node's HTTPS transport, unlike fetch, hands us the encoded bytes even when
// an intermediary disregards Accept-Encoding: identity. Keep decoding streaming.
function decodedBody(source:Readable,encoding?:string){
  const codec=encoding?.trim().toLowerCase();
  if(!codec || codec==="identity")return source;
  const decoder=codec==="gzip" ? createGunzip() : codec==="br" ? createBrotliDecompress() :
    codec==="deflate" ? createInflate() : codec==="zstd" ? createZstdDecompress() : null;
  if(!decoder)throw new Error("Unsupported HTTPS response encoding");
  // Pipeline propagates both a broken socket and cancellation of the reader.
  pipeline(source,decoder,()=>{});
  return decoder;
}

// Only callers with fixed destinations use this transport. Never change the
// global dispatcher or resend a code, refresh token or model request on failure.
export async function desktopFetch(url:string,proxy:string|undefined,options:Options){
  options.signal.throwIfAborted();
  if(!process.env.WHYBOARD_DESKTOP_ID || !proxy)
    return fetch(url,{...options,cache:"no-store",redirect:"error",credentials:"omit"});
  const port=/^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):([1-9]\d{0,4})$/.exec(proxy)?.[1];
  if(!port || Number(port)>65535)throw new Error("Invalid local HTTPS proxy");
  const headers=new Headers(options.headers);
  headers.set("Accept-Encoding","identity");
  if(options.body instanceof URLSearchParams)headers.set("Content-Type","application/x-www-form-urlencoded;charset=UTF-8");
  const body=options.body?.toString();
  if(body!==undefined)headers.set("Content-Length",String(Buffer.byteLength(body)));
  const agent=proxyAgent(url,proxy);
  const deadline=Date.now()+connectMs;
  const reset=Symbol("tunnel reset before HTTP");
  const connect=()=>new Promise<Response>((resolve,reject)=>{
    let assigned=false;
    const req=httpsRequest(url,{agent,method:options.method,signal:options.signal,headers:Object.fromEntries(headers)},res=>{
      clearTimeout(timer);
      const status=res.statusCode ?? 0;
      if(status<200 || status===204 || status===205 || (status>=300 && status<400) || status>599){
        res.destroy();reject(new Error("Unexpected HTTPS response"));return;
      }
      try {
        const stream=decodedBody(res,res.headers["content-encoding"]);
        resolve(new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>,{status,
          headers:{"Content-Type":res.headers["content-type"] ?? ""}}));
      }catch(error){res.destroy();reject(error);}
    });
    // With proxyEnv Node assigns the socket only after CONNECT and verified TLS.
    // Do not queue the HTTP request until then. Never retry once assigned, even
    // when a reused socket closes before the first response byte arrives.
    const timer=setTimeout(()=>{reject(new DesktopConnectionError());req.destroy();},Math.max(0,deadline-Date.now()));
    const abort=()=>{clearTimeout(timer);reject(options.signal.reason);};
    options.signal.addEventListener("abort",abort,{once:true});
    req.once("socket",socket=>{
      assigned=true;
      clearTimeout(timer);
      if(req.destroyed || options.signal.aborted)return;
      socket.setTimeout(0);
      req.end(body);
    });
    req.once("error",(error:NodeJS.ErrnoException)=>{
      clearTimeout(timer);
      reject(assigned ? error : error.code==="ECONNRESET" ? reset : new DesktopConnectionError());
    });
    req.once("close",()=>{clearTimeout(timer);options.signal.removeEventListener("abort",abort);});
  });
  for(let attempt=0;;attempt++){
    options.signal.throwIfAborted();
    try {return await connect();}
    catch(error){
      if(error!==reset)throw error;
      if(attempt || Date.now()>=deadline)throw new DesktopConnectionError();
    }
  }
}
