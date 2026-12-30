import "server-only";
import { lookup } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { Readable } from "node:stream";
import { BlockList, isIP } from "node:net";
import { isLoopbackHost } from "./tutor-provider";

// Resolve the custom gateway once. Connect to that address while retaining the original
// Host header and TLS identity. A public hostname must never resolve to a local service.
const reserved = new BlockList();
for (const cidr of [
  "0.0.0.0/8","10.0.0.0/8","100.64.0.0/10","127.0.0.0/8","169.254.0.0/16",
  "172.16.0.0/12","192.0.0.0/24","192.0.2.0/24","192.88.99.0/24","192.168.0.0/16",
  "198.18.0.0/15","198.51.100.0/24","203.0.113.0/24","224.0.0.0/3",
]) {
  const [ip,length]=cidr.split("/");
  reserved.addSubnet(ip,Number(length));
}
reserved.addSubnet("2001::",23,"ipv6");
reserved.addSubnet("2001:db8::",32,"ipv6");
reserved.addSubnet("2002::",16,"ipv6");
reserved.addSubnet("3fff::",20,"ipv6");

export function isPublicAddress(address:string) {
  const version=isIP(address);
  if (version===4) return !reserved.check(address);
  return version===6 && /^[23]/.test(address) && !reserved.check(address,"ipv6");
}
export function allowedModelHost(hostname:string, local:boolean) {
  if (isLoopbackHost(hostname)) return local;
  const name=hostname.replace(/^\[|\]$/g,"");
  if (isIP(name)) return isPublicAddress(name);
  return name.includes(".") && !/(?:^|\.)(?:localhost|local|internal)\.?$/i.test(name);
}

export async function requestGateway(endpoint:string, headers:Headers, signal:AbortSignal, body?:string,onBuffered?:()=>void):Promise<Response> {
  const url=new URL(endpoint);
  const local=isLoopbackHost(url.hostname);
  const host=url.hostname.replace(/^\[|\]$/g,"");
  if (!allowedModelHost(url.hostname,true) || (url.protocol!=="https:" && !(local && url.protocol==="http:"))) {
    throw new Error("无效的 API 地址。");
  }
  const addresses=isIP(host) ? [host] : (await lookup(host,{all:true,order:"ipv4first"})).map(item=>item.address);
  const address=addresses.find(ip=>local ? ip==="127.0.0.1" || ip==="::1" : isPublicAddress(ip));
  if (!address) throw new Error("API 地址无法访问。");
  signal.throwIfAborted();
  const send=url.protocol==="https:" ? httpsRequest : httpRequest;
  return new Promise((resolve,reject)=>{
    const request=send({
      hostname:address,port:url.port || undefined,path:url.pathname,method:body===undefined?"GET":"POST",agent:false,signal,
      ...(url.protocol==="https:" && !isIP(host) ? {servername:host} : {}),
      headers:{...Object.fromEntries(headers),host:url.host,...(body!==undefined && {"content-length":Buffer.byteLength(body)})},
    },response=>{
      const status=response.statusCode ?? 502;
      // Never forward credentials on redirects or include upstream error bodies in the UI.
      if (status<200 || status>=300) {
        response.destroy();
        resolve(new Response(null,{status}));
        return;
      }
      const contentType=response.headers["content-type"] ?? "";
      if(headers.get("Accept")?.includes("text/event-stream") && /^text\/event-stream\b/i.test(contentType)){
        // Keep the pinned connection and forward only the stream, never gateway headers.
        const stream=Readable.toWeb(response) as ReadableStream<Uint8Array>;
        resolve(new Response(stream,{headers:{"Content-Type":"text/event-stream"}}));
        return;
      }
      onBuffered?.();
      const chunks: Buffer[]=[];
      let bytes=0;
      response.on("error",reject);
      response.on("data",(chunk:Buffer)=>{
        bytes+=chunk.length;
        if (bytes>4*1024*1024) response.destroy(new Error("模型回复过长。"));
        else chunks.push(chunk);
      });
      response.on("end",()=>resolve(new Response(Buffer.concat(chunks).toString("utf8"))));
    });
    request.on("error",reject);
    request.end(body);
  });
}
