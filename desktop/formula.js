// All content is data. KaTeX runs locally with trusted commands disabled.
const options = {trust:false, throwOnError:true, strict:'error', maxExpand:300, maxSize:12};
function drawDiagram(host, {points, edges}) {
  function node(tag, attrs, parent) {
    const el=document.createElementNS('http://www.w3.org/2000/svg',tag);
    for(const [name,value] of Object.entries(attrs)) el.setAttribute(name,value);
    parent.append(el);
    return el;
  }
  const svg=node('svg',{class:'diagram',viewBox:'0 0 400 194',fill:'currentColor','aria-label':'示意图'},host);
  const pts=points.map(p=>({x:48+p.x*3.04,y:173-p.y*1.52,label:p.label}));
  for(const {from,to,arrow} of edges){
    const a=pts[from-1],b=pts[to-1];
    const angle=Math.atan2(b.y-a.y,b.x-a.x);
    let d=`M${a.x} ${a.y} L${b.x} ${b.y}`;
    if(arrow) for(const delta of [-.42,.42]) d+=` M${b.x} ${b.y} l${-10*Math.cos(angle+delta)} ${-10*Math.sin(angle+delta)}`;
    node('path',{d,fill:'none',stroke:'currentColor','stroke-width':1.8,'stroke-linecap':'round'},svg);
  }
  for(const {x,y,label} of pts) if(label){
    node('circle',{cx:x,cy:y,r:3},svg);
    node('text',{x:Math.max(65,Math.min(335,x)),y:y+(y>96?18:-7),'text-anchor':'middle'},svg).textContent=label;
  }
}

// Only pair steps explicitly tied to their source rows. Nested environments,
// continuations and unnumbered explanations keep their original alignment.
function matchedRows(source,steps) {
  if(!source || !steps?.length) return;
  const body=source.trim().match(/^\\begin\{aligned\}([\s\S]+)\\end\{aligned\}$/)?.[1];
  if(!body || /\\(?:begin|end)\{|\\&/.test(body)) return;
  const rows=body.split(/\\\\(?:\[[^\]]*\])?/).map(row=>row.trim());
  if(rows.length!==steps.length+1 || !steps.every((s,i)=>s.startsWith(`第${i+2}行：`))) return;
  if(rows.some(row=>!row || row.split('&').length>2 || /^[&=+\-]/.test(row))) return;
  const equations=document.createElement('div');
  equations.className='derivation';
  for(const row of rows){
    const line=document.createElement('div');
    const math=document.createElement('div');
    try { katex.render(row.replace('&',''),math,{...options,displayMode:true}); }
    catch { return; }
    line.append(math);
    equations.append(line);
  }
  return equations;
}

// KaTeX emits both accessibility markup and visual glyphs. Treat a formula
// as a single unit, even if the drag begins in a fraction or superscript.
function answerQuote() {
  const selection=window.getSelection();
  const range=selection.rangeCount && !selection.isCollapsed ? selection.getRangeAt(0) : null;
  function read(node) {
    if(range && !range.intersectsNode(node)) return '';
    if(node.nodeType===Node.TEXT_NODE) {
      const start=node===range?.startContainer ? range.startOffset : 0;
      const end=node===range?.endContainer ? range.endOffset : node.length;
      return node.data.slice(start,end);
    }
    if(node.matches('h2,blockquote,svg')) return '';
    if(node.matches('.katex')) {
      const tex=node.dataset.source ?? node.querySelector('annotation[encoding="application/x-tex"]')?.textContent;
      const delimiter=node.closest('.katex-display') ? '$$' : '$';
      return tex ? delimiter+tex+delimiter : '';
    }
    const text=Array.from(node.childNodes,read).join('');
    return text && node.matches('p,li,div') && !text.endsWith('\n') ? text+'\n' : text;
  }
  const quote=read(document.querySelector('main')).trim();
  if(quote) selection.removeAllRanges();
  return quote;
}

async function displayAnswer({source,question,answer,message,steps,diagram,quote,compact}) {
  const host=document.querySelector('main');
  host.classList.toggle('preview',!!compact);
  window.getSelection().removeAllRanges();
  host.replaceChildren();
  function text(tag,value,parent=host) {
    if(!value) return;
    const el=document.createElement(tag);
    el.textContent=value;
    parent.append(el);
    // A Unicode glyph or space in a reply can use KaTeX's text fallback.
    // Rejecting that warning would show the entire formula with its dollar signs.
    renderMathInElement(el,{...options,
      strict: code => code==='unicodeTextInMathMode' || code==='unknownSymbol' ? 'ignore' : 'error',
      // Match web/lib/markdown-math.ts. Never replace \n inside TeX commands.
      preProcess(math) {
        if(!this.displayMode) return math;
        const wrapped=/^\s*(?:\\r)?\\n([\s\S]+?)(?<!\\)(?:\\r)?\\n\s*$/.exec(math);
        return wrapped?.[1].trim() || math;
      },
      delimiters:[
        {left:'$$',right:'$$',display:true},{left:'\\[',right:'\\]',display:true},
        {left:'\\(',right:'\\)',display:false},{left:'$',right:'$',display:false}
      ]
    });
    for(const math of el.querySelectorAll(':scope > .katex')){
      const next=math.nextSibling;
      if(next?.nodeType!==Node.TEXT_NODE || !/^[，。；：！？、）]/.test(next.data)) continue;
      const unit=document.createElement('span');
      unit.className='math-ending';
      math.before(unit);
      unit.append(math,next.data[0]);
      next.deleteData(0,1);
    }
  }
  text('h2',question);
  text('p',answer);
  const rows=matchedRows(source,steps);
  if(rows){
    host.append(rows);
    text('p',message,rows.children[0]);
    steps.forEach((step,i)=>text('p',step.slice(4),rows.children[i+1]));
  }else if(source){
    const original=document.createElement('div');
    original.className='original';
    host.append(original);
    // Leave space between separate equations without altering the copied LaTeX.
    const spaced=/^\\begin\{(?:aligned|gathered)\}/.test(source) && !source.slice(1).includes('\\begin{')
      ? source.replace(/\\\\(?!\s*\[)/g,'\\\\[7pt]') : source;
    try {
      katex.render(spaced,original,{...options,displayMode:true});
      original.querySelector('.katex').dataset.source=source;
    }
    catch { original.textContent=source; }
  }
  if(!rows) text('p',message);
  if(!rows && steps?.length){
    const list=document.createElement('ol');
    host.append(list);
    for(const step of steps) text('li',step,list);
  }
  if(diagram) drawDiagram(host,diagram);
  text('blockquote',quote);
  host.getBoundingClientRect();
  await document.fonts.ready;
  if(compact) {
    for(const math of host.querySelectorAll('.katex')) {
      const height=math.getBoundingClientRect().height;
      if(height>28) math.style.fontSize=`${28/height}em`;
    }
    return 32;
  }
  if(rows && Array.from(rows.querySelectorAll('.katex-display')).some(line=>line.scrollWidth>line.clientWidth)) rows.classList.add('stacked');
  for(const math of host.querySelectorAll('.katex-display > .katex')) {
    const line=math.parentElement;
    const width=line.clientWidth;
    math.style.width='max-content';
    const natural=math.getBoundingClientRect().width;
    math.style.width='';
    if(width && natural>width) {
      const ratio=(width-2)/natural;
      if(ratio<.8) {
        // Prefer breaks at relation/operator boundaries for a long derivation.
        math.style.whiteSpace='normal';
        if(math.scrollWidth<=width) continue;
      }
      math.style.fontSize=`${ratio}em`;
    }
  }
  window.scrollTo(0,0);
  return Math.ceil(host.getBoundingClientRect().height);
}
