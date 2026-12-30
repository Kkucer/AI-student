// Some gateways write a final SSE/NDJSON event just before the HTTP terminator.
// Let the socket return to its pool without delaying the verified result. Never
// parse the tail or wait indefinitely for an upstream that keeps writing.
export async function finishResponse(reader:ReadableStreamDefaultReader<Uint8Array>,signal:AbortSignal,remaining=8192){
  const cancel=()=>{void reader.cancel().catch(()=>{});};
  const timer=setTimeout(cancel,150);
  signal.addEventListener("abort",cancel,{once:true});
  try {
    let budget=Math.min(remaining,8192);
    // Also bound the number of reads in case a stream emits empty chunks.
    for(let i=0;i<64 && !signal.aborted && budget>0;i++){
      const {value,done}=await reader.read();
      if(done)return;
      budget-=value.byteLength;
    }
    cancel();
  } catch { /* No further output is valid after a terminal event. */ }
  finally {
    clearTimeout(timer);
    signal.removeEventListener("abort",cancel);
    reader.releaseLock();
  }
}
