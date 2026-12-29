"use client";

import { ChevronDown, ArrowDown, ArrowLeft, ArrowRight, ArrowUp, BookOpen, Check, Eye, GitBranch, ListChecks, NotebookPen, Pencil, Plus, RotateCcw, Route, Sigma, Sparkles, Speech, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { showModal } from "@/components/why/modal";
import {
  destinations, isPageKind, labelLimit, linkedPage, pageDescriptions, pageKinds, pageNames, readFlow, readPreferences, removePage, unreachablePages,
  type FlowPage, type FlowSession, type FlowTemplate, type ModePreferences, type PageKind,
} from "@/lib/whyboard/flow";

const preferenceKey="whyboard:learning-modes:v1";
const changed="whyboard-modes-changed";
const initial:ModePreferences={selected:"auto",templates:[]};
let cached=initial;
let previous:string|null=null;
let temporary=false;

function snapshot() {
  if (temporary) return cached;
  try {
    const raw=localStorage.getItem(preferenceKey);
    if (raw!==previous) {
      cached=raw ? readPreferences(JSON.parse(raw)) : initial;
      previous=raw;
    }
  } catch { return cached; }
  return cached;
}
function subscribe(notify:()=>void) {
  const remote=(e:StorageEvent)=>{if (e.key===preferenceKey || e.key===null) notify();};
  window.addEventListener("storage",remote);
  window.addEventListener(changed,notify);
  return ()=>{window.removeEventListener("storage",remote);window.removeEventListener(changed,notify);};
}
export const useModes=()=>useSyncExternalStore(subscribe,snapshot,()=>initial);
function saveModes(value:ModePreferences) {
  cached=value;
  try {
    const raw=JSON.stringify(value);
    localStorage.setItem(preferenceKey,raw);
    previous=raw;
    temporary=false;
  } catch { temporary=true; }
  window.dispatchEvent(new Event(changed));
}

const icons={auto:Sparkles,derivation:Sigma,concept:BookOpen,recall:NotebookPen,quiz:ListChecks,nodes:GitBranch};
export function PageIcon({kind,size=17}:{kind:PageKind|"auto";size?:number}) {
  const Icon=icons[kind];
  return <Icon size={size} strokeWidth={1.75} aria-hidden="true"/>;
}
export function ModePicker({modes,disabled,teaching=false,onTeach,children}:{modes:ModePreferences;disabled:boolean;teaching?:boolean;onTeach?:(active:boolean)=>void;children:ReactNode}) {
  const {selected,templates}=modes;
  const [editing,setEditing]=useState<FlowTemplate | "new" | null>(null);
  const [more,setMore]=useState(false);
  const options=useRef<HTMLDivElement>(null);
  const trigger=useRef<HTMLButtonElement>(null);
  function closeMenu(){
    if(more)trigger.current?.focus({preventScroll:true});
    setMore(false);
  }
  useEffect(()=>{
    if(!more) return;
    const dismiss=(event:PointerEvent)=>{if(!options.current?.contains(event.target as Node))setMore(false);};
    document.addEventListener("pointerdown",dismiss);
    return ()=>document.removeEventListener("pointerdown",dismiss);
  },[more]);
  const custom=templates.find(item=>item.id===selected);
  const select=(id:string)=>{if(id!=="auto")closeMenu();else setMore(false);onTeach?.(false);saveModes({selected:id,templates});};
  const current=selected==="guided" ? "智能引导" : isPageKind(selected) ? pageNames[selected] : custom ? "自定义" : "更多方式";
  return <>
    <div className="wf-modes wf-options wf-compact" role="group" aria-label="学习模式" ref={options}
      onKeyDown={event=>{if(event.key==="Escape" && more)closeMenu();}}
      onBlur={event=>{if(event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setMore(false);}}>
      <button type="button" aria-pressed={!teaching && selected==="auto"} disabled={disabled} onClick={()=>select("auto")}>
        <BookOpen size={17} aria-hidden="true"/>直接讲解
      </button>
      {onTeach && <button type="button" aria-pressed={teaching} onClick={()=>{setMore(false);onTeach(true);}} disabled={disabled}>
        <Speech size={17} aria-hidden="true"/>我给 AI 讲
      </button>}
      <button ref={trigger} className="wf-more" type="button" aria-expanded={more} aria-controls="wf-other" aria-pressed={!teaching && selected!=="auto"} disabled={disabled}
        onClick={()=>setMore(!more)}>{teaching?"更多方式":current}<ChevronDown size={15} aria-hidden="true"/></button>
      {more && <div id="wf-other" className="wf-other">
        <button type="button" aria-pressed={selected==="guided"} disabled={disabled} onClick={()=>select("guided")}>
          <PageIcon kind="auto"/>智能引导
        </button>
        {pageKinds.map(kind=><button key={kind} type="button" aria-pressed={kind===selected}
          disabled={disabled} onClick={()=>select(kind)} title={pageDescriptions[kind]}>
          <PageIcon kind={kind}/>{pageNames[kind]}
        </button>)}
        <button className="wf-custom" type="button" aria-pressed={!!custom} disabled={disabled}
          onClick={()=>{if(templates.length && !custom)select(templates[0].id);else {closeMenu();onTeach?.(false);setEditing(custom ?? "new");}}}>
          <Route size={17} aria-hidden="true"/>自定义
        </button>
      </div>}
    </div>
    {children}
    {!teaching && selected==="guided" && <p className="wf-description">AI 会根据你的问题和学习记录，选择适合的页面并安排顺序。</p>}
    {teaching ? null : custom ? <div className="wf-saved">
      <select aria-label="我的学习流程" disabled={disabled} value={custom.id} onChange={event=>select(event.target.value)}>
        {templates.map(template=><option value={template.id} key={template.id}>{template.name}</option>)}
      </select>
      <button type="button" onClick={()=>setEditing(custom)} disabled={disabled}><Pencil size={15} aria-hidden="true"/>编辑流程</button>
      <button type="button" onClick={()=>setEditing("new")} disabled={disabled}><Plus size={16} aria-hidden="true"/>新建</button>
      <span>从{pageNames[custom.pages[0].kind]}开始，共 {custom.pages.length} 页</span>
    </div> : isPageKind(selected) && <p className="wf-description">{pageDescriptions[selected]}</p>}
    {temporary && <p className="wf-description" role="status">浏览器存储不可用，模式设置只在本次打开期间有效。</p>}
    {editing && <FlowEditor template={editing==="new"?undefined:editing} close={()=>setEditing(null)}/>}
  </>;
}

type EditorProps={
  template?:FlowTemplate;
  session?:{flow:FlowSession;apply:(pages:FlowPage[],current:PageKind,name?:string)=>void};
  close:()=>void;
};
export function FlowEditor({template,session,close}:EditorProps) {
  const {templates}=useModes();
  const initial=session?.flow ?? template;
  const [copy,setCopy]=useState(false);
  const [name,setName]=useState(template?.name ?? "");
  const [pages,setPages]=useState<FlowPage[]>(initial?.pages ?? []);
  const [selected,setSelected]=useState<PageKind | null>(session?.flow.current ?? pages[0]?.kind ?? null);
  const [confirm,setConfirm]=useState(false);
  const [tried,setTried]=useState(false);
  const [preview,setPreview]=useState(false);
  const navPanel=useRef<HTMLElement>(null);
  const previewButton=useRef<HTMLButtonElement>(null);
  const page=pages.find(item=>item.kind===selected);
  const links=page ? destinations(pages,page.kind) : [];
  const unreachable=unreachablePages(pages);
  const duplicate=(!session || copy) && templates.some(item=>item.id!==template?.id && item.name===name.trim());
  const retainsCurrent=session && pages.some(item=>item.kind===session.flow.current);
  function add(kind:PageKind) {
    setPages([...pages,{kind}]);
    setSelected(kind);
  }
  function remove(kind:PageKind) {
    const next=removePage(pages,kind);
    setPages(next);
    if (kind===selected) setSelected(next[0]?.kind ?? null);
  }
  function move(index:number,delta:number) {
    const next=pages.slice();
    const [item]=next.splice(index,1);
    next.splice(index+delta,0,item);
    setPages(next);
    setSelected(item.kind);
  }
  function updateLinks(targets?:PageKind[]) {
    setPages(pages.map(item=>item.kind===selected ? targets ? linkedPage(item,targets) : {kind:item.kind} : item));
  }
  function updateLabel(target:PageKind,value:string) {
    setPages(pages.map(item=>item.kind===selected ?
      {...item,links,labels:{...item.labels,[target]:value}} : item));
  }
  function select(kind:PageKind) {
    setSelected(kind);
    if (window.matchMedia("(max-width: 700px)").matches) {
      requestAnimationFrame(()=>navPanel.current?.scrollIntoView({block:"nearest"}));
    }
  }
  function endPreview() {
    setPreview(false);
    requestAnimationFrame(()=>previewButton.current?.focus({preventScroll:true}));
  }
  function save(fromStart=false) {
    setTried(true);
    if (!pages.length || unreachable.length || duplicate) return;
    const value=readFlow({pages,name:session && !copy ? session.flow.name : name.trim() || uniqueName(templates)});
    if (!value) return;
    if (!session || copy) {
      const updated={...value,id:template?.id ?? "custom-"+crypto.randomUUID()};
      saveModes({selected:updated.id,templates:[updated,...templates.filter(item=>item.id!==updated.id)]});
    }
    if (session) {
      session.apply(value.pages,!fromStart && retainsCurrent ? session.flow.current : value.pages[0].kind,copy ? value.name : undefined);
    }
    close();
  }
  function discard() {
    const rest=templates.filter(item=>item.id!==template?.id);
    saveModes({selected:rest[0]?.id ?? "auto",templates:rest});
    close();
  }
  return <dialog className="wf-editor" ref={showModal} aria-labelledby="wf-editor-heading" onCancel={event=>{event.preventDefault();if (preview) endPreview(); else close();}}>
    <div className="wf-editor-head">
      <h2 id="wf-editor-heading">{preview?"预览流程":session?"调整本次流程":template?"编辑学习流程":"设计学习流程"}</h2>
      {!preview && pages.length>0 && !confirm && <button type="button" className="wf-preview-toggle" ref={previewButton} onClick={()=>setPreview(true)}>
        <Eye size={16} aria-hidden="true"/>预览流程
      </button>}
      <button type="button" className="wf-icon" aria-label="关闭流程编辑器" onClick={close}><X size={21}/></button>
    </div>
    {preview ? <FlowPreview pages={pages} onBack={endPreview}/> : <>
    <div className="wf-editor-body">
      {session && <>
        <p className="wf-scope">调整只影响这次学习，原模板和作答都会保留。首次打开新增页面时，可能会调用当前模型。</p>
        <label className="wf-copy"><input type="checkbox" checked={copy} onChange={event=>setCopy(event.target.checked)}/>
          另存为新模板，下次使用</label>
      </>}
      {(!session || copy) &&
        <label className="wf-name">流程名称<input value={name} onChange={event=>setName(event.target.value)} maxLength={32}
          placeholder={uniqueName(templates)} aria-invalid={duplicate}/></label>}
      {duplicate && <p role="alert" className="wf-warning">已保存过同名流程，请换个名字。</p>}
      <h3>添加页面</h3>
      <div className="wf-palette">{pageKinds.map(kind=>{
        const added=pages.some(item=>item.kind===kind);
        return <button type="button" key={kind} disabled={added} title={pageDescriptions[kind]} onClick={()=>add(kind)} aria-label={(added?"已添加":"添加")+pageNames[kind]}>
          <PageIcon kind={kind}/>{pageNames[kind]}{added?<Check size={15}/>:<Plus size={15}/>}
        </button>;
      })}</div>
      <div className="wf-builder">
        <section aria-label="页面顺序">
          <h3>页面顺序{session && <small className="wf-order-note">第一项是起点</small>}</h3>
          {pages.length ? <ol className="wf-pages">{pages.map((item,i)=>{
            const label=pageNames[item.kind];
            return <li key={item.kind} data-selected={selected===item.kind}>
              <button type="button" className="wf-select-page" aria-label={"设置"+label+"的导航"} aria-pressed={selected===item.kind} onClick={()=>select(item.kind)}>
                <span>{i+1}</span>{label}{session?.flow.current===item.kind ? <small className="wf-here">当前</small> :
                  !i && <small>起点</small>}
              </button>
              <button type="button" className="wf-icon" aria-label={"上移"+label} disabled={i===0} onClick={()=>move(i,-1)}><ArrowUp size={16}/></button>
              <button type="button" className="wf-icon" aria-label={"下移"+label} disabled={i===pages.length-1} onClick={()=>move(i,1)}><ArrowDown size={16}/></button>
              <button type="button" className="wf-icon" aria-label={"移除"+label} onClick={()=>remove(item.kind)}><X size={16}/></button>
            </li>;
          })}</ol> : <div className="wf-blank">
            <p>先从上方添加想用的页面。第一项就是起点。</p>
            <button type="button" className="wb-inline-action" onClick={()=>{
              setPages([{kind:"concept"},{kind:"recall"},{kind:"quiz"}]);setSelected("concept");
            }}>试用「先读、复述、再练习」</button>
          </div>}
        </section>
        <section className="wf-links" aria-label="页面导航" ref={navPanel}>
          <h3>{page ? <>从「{pageNames[page.kind]}」前往</> : "页面导航"}</h3>
          {!page || pages.length<2 ? <p>添加两页以上，就能选下一步去哪里，也可以回到前面。</p> : <>
            <div className="wf-targets">{pages.filter(item=>item!==page).map(({kind})=><label key={kind}>
              <input type="checkbox" checked={links.includes(kind)}
                onChange={event=>updateLinks(event.target.checked ? [...links,kind] : links.filter(target=>target!==kind))}/>
              <PageIcon kind={kind}/>{pageNames[kind]}
            </label>)}</div>
            <p>{page.links===undefined?"默认按顺序前进。勾选其他页面可添加分支。":"已单独设置本页，不随顺序改变。"}
              {page.links!==undefined && <button type="button" className="wb-inline-action" onClick={()=>updateLinks()}>恢复按顺序</button>}</p>
            {links.length>0 && <details className="wf-labels" key={page.kind}>
              <summary>自定义按钮文字</summary>
              <p>留空时显示页面名。命名后会固定本页的跳转目标。</p>
              {links.map(kind=><label key={kind}><span>{pageNames[kind]}</span>
                <input type="text" maxLength={labelLimit} value={page.labels?.[kind] ?? ""}
                  aria-label={"前往"+pageNames[kind]+"的按钮文字"} placeholder={pageNames[kind]}
                  onChange={event=>updateLabel(kind,event.target.value)}/>
              </label>)}
            </details>}
          </>}
          {page && <div className="wf-link-preview" aria-label="导航预览">
            <span>{pageNames[page.kind]}</span><ArrowRight size={16} aria-hidden="true"/>
            <strong>{links.map(kind=>page.labels?.[kind]?.trim() || pageNames[kind]).join("、") || "结束学习"}</strong>
          </div>}
        </section>
      </div>
      {!!unreachable.length && <p className="wf-warning" role="alert">从起点还到不了{unreachable.map(kind=>"「"+pageNames[kind]+"」").join("、")}。请选择前面的页面，勾选对应导航。</p>}
      {session && !!pages.length && !retainsCurrent && <p className="wf-warning" role="status">已移除当前页，应用后会从「{pageNames[pages[0].kind]}」继续。</p>}
      {tried && !pages.length && <p role="alert" className="wf-warning">请至少添加一个学习页面。</p>}
    </div>
    <div className="wf-editor-foot">
      {confirm ? <>
        <span>删除这个流程？已开始的学习不受影响。</span>
        <button type="button" className="wb-quiet-button" onClick={()=>setConfirm(false)}>取消</button>
        <button type="button" className="wb-button" onClick={discard}>确认删除</button>
      </> : <>
        {template && <button type="button" className="wf-delete" onClick={()=>setConfirm(true)}><Trash2 size={15}/>删除流程</button>}
        {session && retainsCurrent && pages[0]?.kind!==session.flow.current &&
          <button type="button" className="wf-preview-toggle" disabled={!!unreachable.length} onClick={()=>save(true)}>应用并回起点</button>}
        <button type="button" className="wb-quiet-button" onClick={close}>取消</button>
        <button type="button" className="wb-button" onClick={()=>save()} disabled={duplicate || !!unreachable.length}>{session?"应用调整":"保存并使用"}<Check size={17}/></button>
      </>}
    </div>
    </>}
  </dialog>;
}

export function PageLinks({pages,current,onVisit}:{pages:FlowPage[];current:PageKind;onVisit:(kind:PageKind)=>void}) {
  const labels=pages.find(item=>item.kind===current)?.labels;
  return destinations(pages,current).map(kind=>{
    const label=labels?.[kind]?.trim();
    const name=pageNames[kind];
    return <button type="button" key={kind} onClick={()=>onVisit(kind)}
      aria-label={label ? label+"，前往"+name : undefined}>
      <PageIcon kind={kind}/>{label ? <span className="wf-link-label">{label}<small>{name}</small></span> : name}
      <ArrowRight size={15} aria-hidden="true"/>
    </button>;
  });
}

function FlowPreview({pages,onBack}:{pages:FlowPage[];onBack:()=>void}) {
  const [trail,setTrail]=useState([pages[0].kind]);
  const current=trail.at(-1)!;
  const targets=destinations(pages,current);
  const heading=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{heading.current?.focus({preventScroll:true});},[current]);
  return <>
    <div className="wf-editor-body wf-preview">
      <p>从起点试走各条路线。预览不调用模型，也不会产生学习记录。</p>
      <ol aria-label="走过的页面">{trail.slice(-5).map((kind,i)=>
        <li key={i}>{i>0 && <ArrowRight size={14} aria-hidden="true"/>}{pageNames[kind]}</li>)}</ol>
      <h3 ref={heading} tabIndex={-1}><PageIcon kind={current} size={24}/>{pageNames[current]}</h3>
      <p>{pageDescriptions[current]}</p>
      <nav className="wf-nav" aria-label="预览本页导航">
        {targets.length ? <PageLinks pages={pages} current={current} onVisit={kind=>setTrail([...trail.slice(-4),kind])}/> :
          <span>本页是终点，可以结束学习。</span>}
      </nav>
    </div>
    <div className="wf-editor-foot">
      <button type="button" className="wf-preview-toggle" onClick={()=>setTrail([pages[0].kind])}><RotateCcw size={15} aria-hidden="true"/>从头预览</button>
      <button type="button" className="wb-button" onClick={onBack}><ArrowLeft size={16} aria-hidden="true"/>返回编辑</button>
    </div>
  </>;
}

function uniqueName(templates:FlowTemplate[]) {
  let i=1;
  while (templates.some(item=>item.name==="我的流程 "+i)) i++;
  return "我的流程 "+i;
}
