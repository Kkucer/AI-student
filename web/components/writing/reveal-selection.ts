// setSelectionRange does not reliably scroll a textarea. Measure wrapping at its actual text width.
export function revealSelection(input:HTMLTextAreaElement,start:number) {
  if (input.scrollHeight<=input.clientHeight) return;
  const style=getComputedStyle(input);
  const mirror=document.createElement("div");
  Object.assign(mirror.style,{
    position:"fixed",visibility:"hidden",left:"0",top:"0",pointerEvents:"none",
    width:input.clientWidth+"px",boxSizing:"border-box",padding:style.padding,
    whiteSpace:style.whiteSpace,overflowWrap:style.overflowWrap,wordBreak:style.wordBreak,
    font:style.font,lineHeight:style.lineHeight,letterSpacing:style.letterSpacing,tabSize:style.tabSize,
  });
  const marker=document.createElement("span");
  marker.textContent=input.value[start] || "\u200b";
  mirror.append(input.value.slice(0,start),marker,input.value.slice(start+1));
  document.body.append(mirror);
  const top=marker.offsetTop;
  mirror.remove();
  input.scrollTop=Math.max(0,top-input.clientHeight/3);
}
