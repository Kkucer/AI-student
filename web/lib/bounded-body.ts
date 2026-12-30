import "server-only";

export class BodyReadError extends Error {
  constructor(readonly status: 408 | 413) {
    super(status === 408 ? "接收请求超时，请重试。" : "请求内容超过大小限制。");
  }
}

/** Keep the byte limit and concurrency reservation until EOF, cancellation or deadline. */
export function boundedStream(body:ReadableStream<Uint8Array>,limit:number,signal:AbortSignal,release:()=>void){
  const reader=body.getReader();
  let size=0,closed=false;
  function finish(){
    if(closed)return;
    closed=true;
    signal.removeEventListener("abort",abort);
    void reader.cancel().catch(()=>{});
    release();
  }
  let sink:ReadableStreamDefaultController<Uint8Array>;
  function abort(){sink.error(new BodyReadError(408));finish();}
  return new ReadableStream<Uint8Array>({
    start(controller){
      sink=controller;
      if(signal.aborted)abort();
      else signal.addEventListener("abort",abort,{once:true});
    },
    async pull(controller){
      try {
        const part=await reader.read();
        if(closed)return;
        if(part.done){controller.close();finish();return;}
        size+=part.value.byteLength;
        if(size>limit)throw new BodyReadError(413);
        controller.enqueue(part.value);
      }catch(error){controller.error(error);finish();}
    },
    cancel:finish,
  });
}

export async function readBoundedBody(source: Request | Response, limit: number, timeoutMs = source instanceof Request ? 15_000 : undefined) {
  if (Number(source.headers.get("content-length")) > limit) {
    void source.body?.cancel().catch(() => {});
    throw new BodyReadError(413);
  }
  if (!source.body) return Buffer.alloc(0);
  const signal = source instanceof Request ? source.signal : undefined;
  signal?.throwIfAborted();
  const reader = source.body.getReader();
  const cancel = () => { void reader.cancel().catch(() => {}); };
  let timedOut = false;
  const timer = timeoutMs === undefined ? undefined : setTimeout(() => { timedOut = true; cancel(); }, timeoutMs);
  signal?.addEventListener("abort", cancel, { once: true });
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (timedOut) throw new BodyReadError(408);
      signal?.throwIfAborted();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > limit) {
        cancel();
        throw new BodyReadError(413);
      }
      chunks.push(part.value);
    }
    return Buffer.concat(chunks, size);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}

export async function readBoundedJson(request: Request, limit: number) {
  const raw = (await readBoundedBody(request, limit)).toString("utf-8");
  return { raw, value: JSON.parse(raw) as unknown };
}

export function bodyFailure(cause: unknown, invalid: string, oversized = "请求内容超过大小限制。") {
  const status = cause instanceof BodyReadError ? cause.status : 400;
  const message = status === 413 ? oversized : status === 408 ? "接收请求超时，请重试。" : invalid;
  return Response.json({ message }, { status, headers: { "Cache-Control": "private, no-store" } });
}
