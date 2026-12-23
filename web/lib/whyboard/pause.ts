import { mathRanges, streamingMarkdown } from "../markdown-math";

/** Wait for a pause after a complete idea. A new delimiter or an IME update alone is not a prompt. */
export function pausePoint(before:string,after:string,following=false){
  let start=0,end=0;
  while(start<before.length && start<after.length && before[start]===after[start])start++;
  while(end<before.length-start && end<after.length-start && before[before.length-1-end]===after[after.length-1-end])end++;
  const point=after.length-end;
  // A precise answer to an earlier question may be a single equation.
  if(after.slice(start,point).trim().length<(following ? 6 : 28))return false;
  // Check where the actual edit ends. Punctuation in a later, untouched paragraph is irrelevant.
  const edited=after.slice(0,point);
  const text=edited.trimEnd();
  if(text.length<30 || streamingMarkdown(text)!==text)return false;
  // A blank line after an unfinished connection isn't an invitation to interrupt.
  if(/(?:可得|所以|那么|于是|下式|因此|因为|这意味着|再代入|即|也就是|例如|由此|接下来|等于|假设|考虑|[=+*/→⇒：:,，、])(?:[。.])?$/.test(text))return false;
  const blank=point===after.length && /\n\s*\n$/.test(edited);
  if(/(?:\$\$|\\\])$/.test(text)){
    const last=mathRanges(text).at(-1);
    if(!last?.display || last.end!==text.length)return false;
  }else if(!blank && !/[。！？.!?]$/.test(text))return false;
  const separator=text.lastIndexOf("\n\n");
  const recent=text.slice(Math.max(0,text.length-1200,separator<0 ? 0 : separator+2)).trim();
  return recent.length>=6 ? recent : false;
}
