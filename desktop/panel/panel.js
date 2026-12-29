"use strict";
const $ = selector => document.querySelector(selector);
const native = (action, options={}) => window.webkit.messageHandlers.reader.postMessage({action,...options});
const request = payload => native("request",{payload});
const uid = () => crypto.randomUUID();
const esc = value => String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
const dialog=$("dialog"), sheet=$("#sheet"), main=$("main"), draft=$("#draft");
let data, doc, port, trusted, desktop, tab="chat", connected=false, daily={}, code="", noticeTimer, persistTimer;
const tabs={chat:"对话",question:"问题",note:"笔记"};
const pending=new Set();
const staged=new Map(); // Draft screenshots never go to disk.
let incoming=[];

function notice(message){
  const box=dialog.open ? $("#sheet [role=status]") : $("body > [role=status]");
  if(!box)return;
  box.textContent=message;box.hidden=false;
  clearTimeout(noticeTimer);
  noticeTimer=setTimeout(()=>box.hidden=true,3500);
}
function handle(action){return async event=>{
  try {await action(event);} catch(error){notice(error.message||String(error));}
};}
function math(root){
  if(!window.renderMathInElement)return;
  for(const node of root.querySelectorAll(".math"))renderMathInElement(node,{throwOnError:false,trust:false,maxExpand:200,maxSize:15,
    delimiters:[{left:"$$",right:"$$",display:true},{left:"$",right:"$",display:false},{left:"\\(",right:"\\)",display:false},{left:"\\[",right:"\\]",display:true}]});
}
function modal(title,html){
  sheet.onchange=null;
  sheet.innerHTML=`<div class="row"><h2>${esc(title)}</h2><button id="close">关闭</button></div>${html}<div role="status" hidden></div>`;
  $("#close").onclick=()=>dialog.close();
  if(!dialog.open)dialog.showModal();
  dialog.scrollTop=0;
  math(sheet);
}
dialog.onclose=()=>{if(incoming.length)drain();};
function busy(button,action){
  if(button.disabled)return;
  const title=button.textContent;button.disabled=true;button.textContent="处理中…";
  return Promise.resolve().then(action).finally(()=>{button.textContent=title;button.disabled=false;});
}
async function persist(){
  clearTimeout(persistTimer);
  persistTimer=undefined;
  if(!data)return;
  try{await native("save",{data});}
  catch(error){notice("本机保存失败，请检查磁盘空间。" );throw error;}
}
function schedule(){clearTimeout(persistTimer);persistTimer=setTimeout(handle(persist),200);}
function newDoc(info){
  const item={id:uid(),title:info.title,key:info.key||"",url:info.url||"",entries:[],draft:"",quote:"",loc:""};
  data.documents.unshift(item);return item;
}
function switchTo(item,info={}){
  if(doc!==item){tab="chat";doc=item;data.current=doc.id;}
  if(info.quote || info.image){
    doc.quote=info.quote||"";doc.loc=info.loc||"";tab="chat";
    if(info.image)staged.set(doc.id,info.image);else staged.delete(doc.id);
  }
  if(info.explicit && !info.quote)notice(info.image?"没有识别出文字，可手动补充或勾选保留原图。":"没有读到文字，可手动粘贴或框选。");
  if(!data.documents.includes(doc))data.documents.unshift(doc);
  compose();render();schedule();
  if(info.manual){tab="chat";render();$("#excerpt").hidden=false;$("#selection").focus();}
}
function documentPicker(info){
  const matches=info ? data.documents.filter(d=>d.title===info.title||d.original===info.title) : data.documents;
  const choices=info && matches.length ? matches : data.documents;
  modal(info?"确认资料":"切换资料",`
    ${info?`<p class="muted">无法确认「${esc(info.title)}」的地址。请选择要接续的记录，或新建一份资料。</p>`:""}
    <label>资料名称<input id="name" maxlength="240" placeholder="例如：概率论讲义" value="${esc(info?.title||"")}"></label>
    <label>网页链接（可选）<input id="url" type="url" placeholder="https://"></label>
    <div class="row"><button class="primary" id="create">新建资料</button><button id="file">选择本机文件</button>
    ${!info?'<button id="rename">重命名当前资料</button>':""}</div>
    <h3>本机资料</h3>${choices.map((d,i)=>`<button class="choice" data-doc="${i}">${esc(d.title)}<small>${d.entries.length} 条 · ${esc(d.url||d.entries.at(-1)?.text.slice(0,35)||"没有链接")}</small></button>`).join("")}
    <div class="row"><button id="permission">授权读取选文</button></div>`);
  function select(item,selected=info){
    dialog.close();switchTo(item,selected);native("document",{key:item.key});
  }
  $("#file").onclick=handle(async()=>{
    const attachment=info?{quote:info.quote||"",loc:info.loc||"",image:info.image||"",manual:!!info.manual}:{};
    if(await native("choose",{attachment}))dialog.close();
  });
  $("#permission").onclick=()=>native("permission");
  if($("#rename"))$("#rename").onclick=()=>{
    if(!$("#name").value.trim())return notice("请填写新的资料名称。");
    remember();doc.title=$("#name").value.trim();dialog.close();render();schedule();
  };
  $("#create").onclick=handle(()=>{
    const title=$("#name").value.trim();let url=$("#url").value.trim();
    if(!title)return notice("请填写资料名称。");
    if(url){const parsed=new URL(url);if(!["https:","http:"].includes(parsed.protocol))return notice("请输入网页链接。");parsed.username="";parsed.password="";url=parsed.href;}
    const page=url && /\.pdf$/i.test(new URL(url).pathname) && /[#&]page=(\d+)(?:&|$)/i.exec(new URL(url).hash);
    const key=page?url.split("#")[0]:url;
    const item=(key && data.documents.find(d=>d.key===key))||newDoc({title,key,url});
    if(info)item.original=info.title;
    const loc=page && Number(page[1])>0?`第 ${Number(page[1])} 页`:"";
    if(loc && !item.draft && !item.quote && !staged.has(item.id))item.loc=loc;
    select(item,info?{...info,loc:info.loc||loc}:undefined);
  });
  for(const button of sheet.querySelectorAll("[data-doc]"))button.onclick=()=>select(choices[button.dataset.doc]);
}
function compose(){
  draft.value=doc.draft;
  $("#selection").value=doc.quote;$("#location").value=doc.loc;
  const image=staged.get(doc.id);
  $("#image").hidden=$("#retain").hidden=!image;
  $("#image").src=image?"data:image/png;base64,"+image:"";
  $("#keep").checked=false;
  $("#excerpt").hidden=!doc.quote && !image && !doc.loc;
  preview();
}
function preview(){
  $("#preview").textContent=/\$|\\[([]/.test(draft.value)?draft.value:"";
  math($("#composer"));
}
function render(){
  $("#document span").textContent=doc.title;
  $("#document").title=doc.url||"切换资料";
  $("nav").innerHTML=Object.entries(tabs).map(([key,label])=>{
    const count=doc.entries.filter(e=>e.kind===key).length;
    return `<button data-tab="${key}" aria-pressed="${key===tab}">${label}${key!=="chat" && count?" "+count:""}</button>`;
  }).join("");
  for(const button of document.querySelectorAll("[data-tab]"))button.onclick=()=>{tab=button.dataset.tab;render();};
  $("#composer").hidden=tab!=="chat";
  $("#pair").textContent=connected?"已连接 Whyboard":code?`配对码 ${code}`:"连接 Whyboard";
  const items=doc.entries.filter(e=>e.kind===tab);
  if(tab!=="chat")items.reverse();
  if(!items.length){
    main.innerHTML=tab==="chat"?`<div class="empty"><h2>${doc.quote?"已引用原文":"从正在读的那一段开始"}</h2>
      <p>${doc.quote?"可以在下方校对引文、补充页码，再记下问题或自己的理解。":"点下方的「引用选文」或「框选」添加摘录。要让 AI 在文档上标注，点「回到原文」后按 <kbd>⌥ ⇧ S</kbd>。"}</p>
      <p>直接写下问题或笔记也可以。记录只保存在这台 Mac 上。</p>
      <button id="pick">选择资料</button>${trusted?"":'<button id="grant">授权读取选文</button>'}</div>`:
      `<div class="empty"><h2>还没有${tabs[tab]}</h2><button id="compose">${tab==="question"?"记下问题":"写笔记"}</button></div>`;
    if($("#pick"))$("#pick").onclick=()=>documentPicker();
    if($("#grant"))$("#grant").onclick=()=>native("permission");
    if($("#compose"))$("#compose").onclick=()=>{tab="chat";render();draft.focus();};
    return;
  }
  main.innerHTML=(tab==="question" && items.length>1?'<div class="row"><button id="batch">批量加入每日复习</button></div>':"")+items.map((entry,i)=>{
    const question=entry.kind==="question";
    return `<article data-item="${i}">
      ${entry.quote && tab==="chat" && entry.quote.length>100?`<details><summary>展开原文 · ${esc(entry.quote.slice(0,40))}…</summary><blockquote>${esc(entry.quote)}</blockquote></details>`:entry.quote?`<blockquote>${esc(entry.quote)}</blockquote>`:""}
      ${entry.image?`<img alt="保存的框选原图" src="data:image/png;base64,${entry.image}">`:""}
      <div class="math ${tab==="chat"?"user":""}">${esc(entry.text)}</div>
      ${tab==="chat"?`<small>AI 回复</small><div class="math">${esc(entry.ai)}</div>`:""}
      ${question?`<small class="${entry.resolved?"good":""}">${[entry.resolved?"已解决":"",entry.answer?"有个人解答":"",entry.ai?"有 AI 回复":"",daily[entry.id]?"已加入每日复习":""].filter(Boolean).join(" · ")}</small>`:""}
      <div class="row"><button data-act="source">${esc(entry.loc||"查看原文")}</button>
      ${question?'<button data-act="detail">查看问题</button><button data-act="review">每日复习</button>':""}
      ${tab==="chat"?'<button data-act="convert">存为问题</button>':""}
      <button data-act="edit">编辑</button><button data-act="delete">删除</button></div></article>`;
  }).join("");
  if($("#batch"))$("#batch").onclick=()=>review(items,true);
  for(const button of main.querySelectorAll("[data-act]"))button.onclick=handle(()=>{
    const entry=items[button.closest("article").dataset.item];
    switch(button.dataset.act){
      case "source":return source(entry);
      case "detail":return detail(entry);
      case "review":return review([entry]);
      case "convert":
        if(doc.entries.some(e=>e.from===entry.id))return notice("这轮对话已经存为问题。");
        doc.entries.push({...entry,id:uid(),kind:"question",from:entry.id});render();notice("已存为问题");return persist();
      case "edit":return edit(entry);
      case "delete":
        modal("删除本机记录？",`<p>${esc(entry.text)}</p><p class="muted">已在 Whyboard 保存的笔记和复习关联会保留。</p><button id="delete" class="danger">确认删除</button>`);
        $("#delete").onclick=handle(async()=>{doc.entries=doc.entries.filter(e=>e!==entry);await persist();dialog.close();render();});
    }
  });
  math(main);main.scrollTop=tab==="chat"?main.scrollHeight:0;
}
function source(entry){
  const url=readingLink(doc.url,entry.loc);
  modal("查看原文",`<p>${esc(doc.title)} ${esc(entry.loc)}</p><p class="muted">${esc(url)}</p>
    <blockquote>${esc(entry.quote||"未附引文")}</blockquote>${entry.image?`<img alt="原图" src="data:image/png;base64,${entry.image}">`:""}
    ${url?'<button id="reopen" class="primary">打开原文</button>':""}`);
  if($("#reopen"))$("#reopen").onclick=()=>{dialog.close();return native("open",{url,loc:entry.loc,quote:entry.quote});};
}
function edit(entry){
  modal("编辑"+tabs[entry.kind],`<textarea id="text" rows="5" aria-label="正文">${esc(entry.text)}</textarea>
    <label>页码或章节<input id="loc" value="${esc(entry.loc)}"></label>
    <textarea id="excerptEdit" rows="4" aria-label="引文">${esc(entry.quote)}</textarea><button id="update" class="primary">保存修改</button>`);
  $("#update").onclick=handle(async()=>{
    if(!$("#text").value.trim())return notice("请填写正文。");
    Object.assign(entry,{text:$("#text").value.trim(),quote:$("#excerptEdit").value,loc:$("#loc").value});
    await persist();dialog.close();render();
  });
}
function detail(entry){
  modal("问题",`<p class="math">${esc(entry.text)}</p><button id="source">${esc(doc.title)} ${esc(entry.loc)} · 查看原文</button>
    ${entry.quote?`<blockquote>${esc(entry.quote)}</blockquote>`:""}
    <h3>自己写解答</h3><textarea id="answer" rows="4" placeholder="随时离开，草稿自动保存在本机">${esc(entry.answer)}</textarea>
    <div id="formula"><div class="math"></div></div><div class="row"><button id="insert">插入公式</button><button id="saveAnswer">保存草稿</button><button data-mode="feedback">请 AI 看看</button></div>
    ${entry.ai?`<h3>AI 回复</h3><div class="math">${esc(entry.ai)}</div>`:""}
    <div class="row"><button data-mode="hint">只要提示</button><button data-mode="explain">请 AI 解释</button></div>
    <label><input type="checkbox" id="resolved" ${entry.resolved?"checked":""}>标记已解决</label>
    <button id="review">${daily[entry.id]?"从每日复习移除":"加入每日复习"}</button>`);
  const answer=$("#answer");
  const update=()=>{entry.answer=answer.value;$("#formula .math").textContent=/\$|\\[([]/.test(answer.value)?answer.value:"";math($("#formula"));schedule();};
  if(entry.answer)update();
  answer.oninput=update;
  $("#insert").onclick=()=>{const pos=answer.selectionStart;answer.setRangeText("$  $");answer.focus();answer.setSelectionRange(pos+2,pos+2);update();};
  $("#saveAnswer").onclick=handle(async()=>{await persist();render();notice("草稿已保存");});
  $("#source").onclick=()=>source(entry);
  $("#resolved").onchange=handle(async e=>{entry.resolved=e.target.checked;await persist();render();});
  $("#review").onclick=()=>review([entry]);
  for(const button of sheet.querySelectorAll("[data-mode]"))button.onclick=handle(()=>busy(button,async()=>{
    if(!connected)return pairing();
    const mode=button.dataset.mode;
    if(mode==="feedback" && !entry.answer.trim())return notice("请先写下自己的解答。");
    const input={mode,question:entry.text,quote:entry.quote};
    if(mode==="feedback")input.draft=entry.answer;
    const reply=await request({op:"model",request:input});
    entry.ai=[entry.ai,({feedback:"点评",hint:"提示",explain:"解释"})[mode]+"："+reply.message].filter(Boolean).join("\n\n");
    await persist();render();if(dialog.open && button.isConnected)detail(entry);
  }));
}
function makeEntry(kind){
  const keepImage=$("#keep").checked && staged.has(doc.id);
  const text=doc.draft.trim()||(kind==="note" && (doc.quote.trim()||keepImage)?"原文摘录":"");
  if(!text && kind==="note" && staged.has(doc.id))return notice("没有识别出文字。请写下笔记或勾选保留原图。");
  if(!text){draft.focus();notice(kind==="note"?"写下理解或附上摘录，再点写笔记。":"先写下想问的问题。");return;}
  const item={id:uid(),kind,text,quote:doc.quote,loc:doc.loc,answer:"",ai:"",resolved:false};
  if(keepImage)item.image=staged.get(doc.id);
  return item;
}
async function record(kind){
  const item=makeEntry(kind);if(!item)return;
  const owner=doc,original=doc.draft;
  if(kind==="chat"){
    if(!connected)return pairing();
    if(pending.has(owner))return;
    const history=owner.entries.filter(e=>e.kind==="chat").slice(-4).flatMap(e=>[
      {role:"user",content:[e.quote,e.text].filter(Boolean).join("\n").slice(-2000)}, {role:"assistant",content:e.ai.slice(0,2000)}]);
    pending.add(owner);
    try{item.ai=(await request({op:"model",request:{mode:"ask",question:item.text,quote:item.quote,history}})).message;}
    finally{pending.delete(owner);}
  }
  owner.entries.push(item);
  if(owner.draft===original && owner.quote===item.quote){
    owner.draft="";owner.loc="";owner.quote="";staged.delete(owner.id);
    if(doc===owner)compose();
  }
  await persist();render();
  if(kind!=="chat"){notice(kind==="note"?"笔记已保存":"已记录");await native("return");}
}

async function saveAnnotation(info){
  // A missing URL never joins a different excerpt on the strength of a title.
  const key=info.key || `excerpt:${info.session}`;
  const owner=data.documents.find(d=>d.key===key)||newDoc({...info,key});
  const kind=["question","note"].includes(info.kind)?info.kind:"chat";
  const entry={id:uid(),kind,text:info.text,quote:info.quote,loc:info.loc,answer:"",ai:kind==="chat"?info.ai:"",resolved:false};
  owner.entries.push(entry);
  if(!dialog.open){switchTo(owner);tab=kind;render();}
  try{await persist();}catch(error){owner.entries=owner.entries.filter(item=>item!==entry);render();throw error;}
  return true;
}

function pairing(){
  modal("连接 Whyboard",connected?`<p>${desktop?"已连接桌面工作台。退出工作台或点击下方按钮可断开连接。":"已连接本机浏览器。关闭配对标签页即可断开。"}</p>
    <div class="row"><button id="library">主题笔记</button><button id="daily">每日复习</button><button id="settings">模型设置</button><button id="disconnect">断开连接</button></div>`:
    `${desktop?'<p>请先打开桌面上的 Whyboard。伴读会使用工作台的模型设置，笔记和复习也保存在工作台里。</p>':`<p>先运行「启动.command」，再核对网页显示的本机端口。在浏览器中确认配对码。</p>
     <label>127.0.0.1 的端口<input id="port" type="number" min="1024" max="65535" value="${port}"></label>`}
     <p class="muted">只有主动提问、点评或整理时才请求模型。断开后不会自动补发。</p>
     <button class="primary" id="connect">${desktop?"连接工作台":"打开配对页"}</button>`);
  if(connected){
    $("#disconnect").onclick=()=>{native("disconnect");dialog.close();};
    for(const [id,path] of [["library","library"],["daily","map?view=review"],["settings","settings"]])$("#"+id).onclick=handle(()=>{dialog.close();return native("whyboard",{path});});
  }else $("#connect").onclick=handle(async()=>{if(!desktop)port=Number($("#port").value);await native("connect",{port});dialog.close();});
}
function exportEntry(entry,owner=doc){
  const {id,kind,text,quote,loc,answer,ai,resolved}=entry;
  return {id,kind,text,quote,loc,answer,ai,resolved,source:owner.title,link:/^https?:\/\//i.test(owner.url)?readingLink(owner.url,loc):""};
}
async function catalog(){
  const result=await request({op:"catalog"});daily=result.daily;render();return result.titles;
}
function titleField(titles,title){
  return `<label>知识点或已有主题<input id="topic" maxlength="140" list="titles" value="${esc(title)}"></label>
    <datalist id="titles">${titles.map(name=>`<option value="${esc(name)}"></option>`).join("")}</datalist>
    ${titles.length?`<select id="reuse" aria-label="选择已有主题"><option value="">合并到已有主题…</option>${titles.map(name=>`<option>${esc(name)}</option>`).join("")}</select>`:""}`;
}
function reuse(){if($("#reuse"))$("#reuse").onchange=e=>{if(e.target.value)$("#topic").value=e.target.value;};}
function review(entries,batch=false){
  if(!connected)return pairing();
  const records=entries.map(e=>exportEntry(e));
  handle(async()=>{
    const titles=await catalog();
    const prior=!batch && daily[entries[0].id];
    modal("每日复习",`<p class="muted">${prior?"已加入「"+esc(prior.title)+"」。移除后保留原始记录及主题笔记。":"确认归属后，只加入选中的问题及其引文、出处和已有解答。"}</p>
      ${batch?records.map((r,i)=>`<label><input type="checkbox" data-review="${i}">${esc(r.text)}</label>`).join(""):`<p>${esc(records[0].text)}</p>`}
      ${prior?'<button id="remove">从每日复习移除</button>':titleField(titles,doc.topic||"")+'<div class="row"><button class="primary" id="join">加入每日复习</button></div>'}`);
    reuse();
    if(prior)$("#remove").onclick=handle(async()=>{
      daily=(await request({op:"remove",id:entries[0].id})).daily;dialog.close();render();notice("已移除复习关联");
    });
    else $("#join").onclick=handle(async()=>{
      const title=$("#topic").value.trim(), selected=batch?Array.from(sheet.querySelectorAll("[data-review]:checked"),e=>records[e.dataset.review]):records;
      if(!title||!selected.length)return notice("请选择问题，并填写知识点。");
      daily=(await request({op:"join",title,records:selected})).daily;doc.topic=title;schedule();dialog.close();render();notice("已加入每日复习");
    });
  })();
}
function content(r){
  return [`${r.source} ${r.loc}`,r.quote && "原文摘录："+r.quote,(r.kind==="note"?"我的理解：":"我的问题：")+r.text,
    r.answer && "我的解答："+r.answer,r.ai && "AI 补充："+r.ai,r.resolved && "已解决"].filter(Boolean).join("\n");
}
function organize(){
  const records=[doc,...data.documents.filter(d=>d!==doc)].flatMap(owner=>owner.entries.map(entry=>exportEntry(entry,owner)));
  const own=doc.entries.length;
  const row=(r,i)=>`<div class="choice"><label><input type="checkbox" data-clip="${i}"><span>${esc(r.text)}<small>${esc(r.source)} ${esc(r.loc)}</small></span></label></div>`;
  modal("用 Whyboard 整理",`<p class="muted">勾选要整理的记录。只发送下方预览中的文字，图片和文件路径留在本机。</p>
    ${records.slice(0,own).map(row).join("")||"<p>当前资料还没有记录。</p>"}
    ${records.length>own?`<details><summary>其他资料</summary>${records.slice(own).map((r,i)=>row(r,i+own)).join("")}</details>`:""}
    <details><summary>添加课件或网页摘录</summary><input id="extraSource" placeholder="出处或网页链接"><textarea id="extra" placeholder="粘贴摘录"></textarea><button id="addExtra">添加到本次整理</button></details>
    <div id="extras"></div><h3>将发送给模型</h3><div id="outgoing"></div>
    <div class="row"><button id="generate" class="primary">生成笔记草稿</button></div>`);
  const selected=()=>Array.from(sheet.querySelectorAll("[data-clip]:checked"),e=>records[e.dataset.clip]);
  function update(){const checked=selected();$("#generate").disabled=!checked.length;$("#outgoing").innerHTML=checked.map(r=>`<p>${esc(content(r))}</p>`).join("")||'<p class="muted">还未选择记录</p>';}
  sheet.onchange=update;update();
  $("#addExtra").onclick=()=>{
    const source=$("#extraSource").value.trim(),quote=$("#extra").value.trim();if(!source||!quote)return notice("请填写出处和摘录。");
    const r={id:uid(),kind:"note",source,link:/^https?:\/\//i.test(source)?source:"",quote,text:"原文摘录",loc:"",answer:"",ai:"",resolved:false};
    $("#extras").insertAdjacentHTML("beforeend",row(r,records.length));records.push(r);$("#extras").lastElementChild.querySelector("input").checked=true;
    $("#extra").value="";$("#extraSource").value="";update();
  };
  $("#generate").onclick=handle(e=>busy(e.target,async()=>{
    const button=e.target;if(!connected)return pairing();
    const chosen=selected(),selections=chosen.map(content);
    if(selections.length>32||selections.join("").length>36000)return notice("每次最多整理 32 条、36000 字，请分批选择。");
    const [outline,titles]=await Promise.all([request({op:"model",request:{mode:"organize",selections}}),catalog()]);
    if(button.isConnected && dialog.open)editNote(outline,titles,chosen);
  }));
}
function editNote(outline,titles,records){
  const match=titles.find(name=>name===outline.title)||titles.find(name=>outline.concepts.includes(name));
  modal("主题笔记草稿",`${titleField(titles,outline.title)}${match?`<button id="match">建议合并到「${esc(match)}」</button>`:""}
    <label>学科<input id="subject" value="${esc(outline.subject)}"></label><label>相关知识点（AI 建议，可修改）<input id="concepts" value="${esc(outline.concepts.join("、"))}"></label>
    ${records.map((r,i)=>`<div class="choice"><p class="math">${esc(content(r))}</p><button data-drop="${i}">删去这段</button></div>`).join("")}
    <label><input type="checkbox" id="graph">关联知识图谱</label><button id="saveNote" class="primary">保存到主题笔记</button>`);
  reuse();if(match)$("#match").onclick=()=>$("#topic").value=match;
  const dropped=new Set();
  for(const b of sheet.querySelectorAll("[data-drop]"))b.onclick=()=>{dropped.add(+b.dataset.drop);b.parentElement.remove();};
  $("#saveNote").onclick=handle(e=>busy(e.target,async()=>{
    const title=$("#topic").value.trim(),subject=$("#subject").value.trim(),concepts=$("#concepts").value.trim(),selected=records.filter((_,i)=>!dropped.has(i));
    if(!title||!subject||!selected.length)return notice("请保留标题、学科和至少一段内容。");
    await request({op:"save",records:selected,title,subject,concepts,graph:$("#graph").checked});
    doc.topic=title;schedule();dialog.close();notice("已保存到主题笔记");
  }));
}

function drain(){
  while(doc && incoming.length && !dialog.open){
    const [name,info]=incoming.shift();
    if(name==="source"){
      if(!info.key){documentPicker(info);continue;}
      const existing=data.documents.find(d=>d.key===info.key);
      if(!existing && !info.quote && !info.image && !info.explicit && !info.chosen){
        // A passing foreground window must not build up a history of visited sites.
        doc={id:uid(),key:info.key,url:info.url,title:info.title,entries:[],draft:"",quote:"",loc:""};
        tab="chat";compose();render();continue;
      }
      switchTo(existing||newDoc(info),info);
    }else if(name==="page"){
      const item=data.documents.find(d=>d.key===info.key && d.quote===info.quote && !d.loc);
      if(item){item.loc=info.loc;if(doc===item)$("#location").value=item.loc;schedule();}
    }
  }
}
function remember(){
  if(!data.documents.includes(doc))data.documents.unshift(doc);
  data.current=doc.id;
}
window.readerEvent=(name,info)=>{
  if(name==="notice")return notice(info.message);
  if(name==="missing"){
    trusted=info.trusted;
    incoming.push(["source",{title:"未识别的资料",manual:true}]);drain();
    return notice(trusted?"选择资料后可粘贴原文。":"未获辅助功能权限。选择资料后可粘贴原文。");
  }
  if(name==="pair"){code=info.code;render();return;}
  if(name==="connection"){
    connected=info.connected;code="";daily={};
    if(doc)render();if(connected)handle(catalog)();return;
  }
  incoming.push([name,info]);drain();
};
async function start(){
  const loaded=await native("load");
  ({data,port,trusted,desktop}=loaded);
  doc=data.documents.find(d=>d.id===data.current)||data.documents[0]||newDoc({title:"随手记"});
  $("#document").onclick=()=>documentPicker();
  for(const [id,action] of [["collapse","toggle"],["quote","quote"],["capture","capture"]])$("#"+id).onclick=handle(()=>native(action));
  $("#paste").onclick=()=>{$("#excerpt").hidden=false;$("#selection").focus();};
  $("#clear").onclick=()=>{doc.quote="";doc.loc="";staged.delete(doc.id);compose();schedule();};
  $("#selection").oninput=e=>{remember();doc.quote=e.target.value;schedule();};
  $("#location").oninput=e=>{remember();doc.loc=e.target.value;schedule();};
  draft.oninput=()=>{remember();doc.draft=draft.value;preview();schedule();};
  draft.onkeydown=e=>{if(e.key==="Enter" && e.metaKey && !e.isComposing){e.preventDefault();$("#record").click();}};
  for(const [id,kind] of [["record","question"],["ask","chat"],["note","note"]])$("#"+id).onclick=handle(e=>busy(e.currentTarget,()=>{remember();return record(kind);}));
  $("#pair").onclick=pairing;$("#organize").onclick=organize;
  window.addEventListener("focus",()=>{if(connected)handle(catalog)();});
  window.addEventListener("blur",()=>{if(persistTimer)handle(persist)();});
  compose();render();drain();
  if(loaded.keys<3)notice("部分快捷键被占用，可从菜单栏打开伴读。");
}
start().catch(()=>{main.textContent="无法读取本机记录。请检查 ~/Library/Application Support/Whyboard Reader/records.json 文件和访问权限。未覆盖原文件。";$("#composer").hidden=true;});
