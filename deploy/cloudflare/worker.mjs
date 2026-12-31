import { DurableObject } from "cloudflare:workers";
import { createHash } from "node:crypto";
import { policy, origin, catalogPath, fail } from "./policy.mjs";
import { Ledger } from "./ledger.mjs";
import { bindSession } from "./runtime.mjs";
import { boundedStream, readBoundedBody, BodyReadError } from "../../web/lib/bounded-body.ts";
import { sharedBodyLimit, sharedRequestError, sharedTextBytes } from "../../web/lib/shared-study-limits.ts";
import { handleBoardPost } from "../../web/lib/whyboard/http.ts";
import { handleExamPaper } from "../../web/lib/exam/paper-server.ts";
import { handleExamWork } from "../../web/lib/exam/work-server.ts";
import { handleAtlasImport } from "../../web/lib/knowledge-atlas/import-server.ts";
import { handleReview } from "../../web/lib/learning-agent/review-server.ts";

const routes=new Map([
  ["/api/whyboard",handleBoardPost], ["/api/exam-paper",handleExamPaper],
  ["/api/exam-work",handleExamWork], ["/api/atlas/import",handleAtlasImport],
  ["/api/learning-review",handleReview],
]);
const digest=/^[a-f0-9]{64}$/;

export default {
  async fetch(request,env) {
    try {
      const url=new URL(request.url), path=url.pathname, catalog=path===catalogPath;
      if (url.origin!==origin || url.search || (catalog ? request.method!=="GET" :
          !routes.has(path) || request.method!=="POST")) return fail(404);
      if (request.headers.has("authorization") || request.headers.has("x-whyboard-visitor") || request.headers.has("cookie") ||
          request.headers.has("x-study-uid") || request.headers.has("origin")) return fail(403);
      const caps=policy(env);
      if (!caps) return fail();
      const model=request.headers.get("x-whyboard-model");
      const maxBytes=sharedBodyLimit(path);
      if (!catalog) {
        if (!Object.hasOwn(caps.dailyLimits,model)) return fail(403);
        if (request.headers.get("content-type")?.split(";")[0].trim()!=="application/json" ||
            request.headers.has("content-encoding")) return fail(415);
        if (Number(request.headers.get("content-length"))>maxBytes) return fail(413);
      }
      const ip=request.headers.get("cf-connecting-ip");
      if (!ip || (await env.EDGE.limit({key:ip})).success!==true) return fail(429);
      if (catalog) return Response.json({models:Object.keys(caps.dailyLimits),dailyLimits:caps.dailyLimits},
        {headers:{"cache-control":"private, no-store"}});
      // A resettable quota identifier, never proof of a person's identity.
      const guest=request.headers.get("x-whyboard-guest");
      if (!guest || !digest.test(guest)) return fail(403);
      const uid=createHash("sha256").update("guest-v1|"+guest).digest("hex");
      const bytes=await readBoundedBody(request,maxBytes,10000);
      if (bytes.length>sharedTextBytes) {
        let input;
        try {input=JSON.parse(bytes.toString("utf8"));} catch {return fail(413);}
        if (sharedRequestError(path,input,bytes.length)) return fail(413);
      }
      const headers={"x-study-uid":uid,"x-whyboard-model":model,"content-type":"application/json",origin,
        ...(path==="/api/whyboard" && request.headers.get("x-whyboard-lesson")==="split" && {"x-whyboard-lesson":"split"}),
        ...(path==="/api/whyboard" && caps.concurrent>1 && caps.globalConcurrent>1 && request.headers.get("x-whyboard-agents")==="parallel" && {"x-whyboard-agents":"parallel"}),
        accept:request.headers.get("accept")?.includes("application/x-ndjson")?"application/x-ndjson":"application/json"};
      return await env.STUDY.getByName("whyboard-global-v1").fetch(origin+path,{
        method:"POST",headers,body:bytes,signal:request.signal,
      });
    } catch(error) {return fail(error instanceof BodyReadError && error.status===413 ? 413 : 503);}
  },
};

export class Study extends DurableObject {
  constructor(ctx,env) {
    super(ctx,env);
    this.ledger=new Ledger(ctx.storage);
  }
  async fetch(request) {
    const handler=routes.get(new URL(request.url).pathname);
    const uid=request.headers.get("x-study-uid"), model=request.headers.get("x-whyboard-model");
    let lease;
    try {
      const caps=policy(this.env);
      if (!caps || !handler || request.method!=="POST" || !digest.test(uid) ||
          !Object.hasOwn(caps.dailyLimits,model)) return fail();
      lease=this.ledger.admit("request",uid,model,caps);
      if (!lease) return fail(429);
      const deadline=AbortSignal.any([request.signal,AbortSignal.timeout(125000)]);
      const inner=new Request(request,{signal:deadline});
      bindSession(inner,{uid,model,caps,env:this.env,ledger:this.ledger,deadline});
      const response=await handler(inner);
      const init={status:response.status,headers:{
        "content-type":response.headers.get("content-type"),"cache-control":"private, no-store, no-transform",
        "x-content-type-options":"nosniff",
      }};
      // Only the domain handler's filtered events can leave the Durable Object.
      if(response.body && init.headers["content-type"]?.startsWith("application/x-ndjson")){
        const id=lease;
        const stream=boundedStream(response.body,2097152,deadline,()=>this.ledger.release(id));
        lease=undefined;
        return new Response(stream,init);
      }
      return new Response(await readBoundedBody(response,2097152,130000),init);
    } catch {return fail();}
    finally {if (lease) this.ledger.release(lease);}
  }
}
