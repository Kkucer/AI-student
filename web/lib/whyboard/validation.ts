import { readStudyFocus } from "../knowledge-atlas/study-focus";
import type { AtlasCandidate } from "../knowledge-atlas/placement";
import { attachmentCount, attachmentTextLimitForName, fileExtension, importKind, studyImageUrlLimit, type StudyMaterial } from "./attachments";
import type { BoardRequest, ChatTurn, StudyActivity, SupportField } from "./types";
import { proofLimit } from "./free-proof";

export class BoardError extends Error {
  constructor(readonly status: number, message: string, readonly code?: "lesson-expired" | "model-changed") { super(message); }
}
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
export function hasOnly(record: Record<string, unknown>, keys: string[]) {
  return Object.keys(record).every(key => keys.includes(key));
}
export function readable(value: unknown, max: number): value is string {
  if (typeof value !== "string" || value.length > max || !value.trim()) return false;
  return !Array.from(value).some(char => {
    const code = char.charCodeAt(0);
    return (code < 32 && code !== 9 && code !== 10 && code !== 13) || code === 127;
  });
}
const isId = (value: unknown): value is string => typeof value === "string" && /^[a-zA-Z0-9:_-]{1,100}$/.test(value);
function invalid(): never { throw new BoardError(400, "请求格式无效。请检查题目、步骤或输入长度。"); }
function readHistory(input: unknown): ChatTurn[] | undefined {
  if (input === undefined) return;
  if (!Array.isArray(input) || input.length > 8) return invalid();
  return input.map(item => {
    if (!isRecord(item) || !hasOnly(item, ["role", "content"]) || (item.role !== "assistant" && item.role !== "user") || !readable(item.content, 2000)) return invalid();
    return { role: item.role, content: item.content.trim() };
  });
}
export function readMaterials(input: unknown): StudyMaterial[] | undefined {
  if (input === undefined) return;
  if (!Array.isArray(input) || !input.length || input.length > attachmentCount) return invalid();
  return input.map(item => {
    if (!isRecord(item) || !readable(item.name, 160)) return invalid();
    if (item.image !== undefined) {
      if (!hasOnly(item,["name","text","image"]) || item.text !== "" || importKind(fileExtension(item.name)) !== "image" ||
          typeof item.image !== "string" || item.image.length > studyImageUrlLimit || !/^data:image\/(png|jpeg);base64,/.test(item.image)) return invalid();
      return { name:item.name.trim(), text:"", image:item.image };
    }
    if (!hasOnly(item, ["name", "text"]) || !readable(item.text, attachmentTextLimitForName(item.name))) return invalid();
    return { name: item.name.trim(), text: item.text.trim() };
  });
}

export function isSupportFields(value:unknown):value is SupportField[] {
  return Array.isArray(value) && value.length>0 && value.length<=5 && new Set(value).size===value.length &&
    value.every(field=>["subject","suggestions","links","prerequisites","connections"].includes(field));
}

export function readAtlasTopics(input: unknown): AtlasCandidate[] | undefined {
  if (input === undefined) return;
  if (!Array.isArray(input)) return invalid();
  const seen = new Set<string>();
  return input.map(item => {
    if (!isRecord(item) || !hasOnly(item, ["id", "title", "subject", "summary"]) ||
        !readable(item.id, 200) || !readable(item.title, 180) || !readable(item.subject, 80) ||
        (item.summary !== "" && !readable(item.summary, 180))) return invalid();
    const id = item.id.trim();
    if (seen.has(id)) return invalid();
    seen.add(id);
    return { id, title: item.title.trim(), subject: item.subject.trim(), summary: item.summary.trim() };
  });
}

export function parseBoardRequest(input: unknown): BoardRequest {
  if (!isRecord(input)) return invalid();
  const source = input.source === undefined ? "local" : input.source;
  if (source !== "local" && source !== "model") return invalid();
  if (input.memory !== undefined && input.memory !== "" && !readable(input.memory, 1200)) return invalid();
  const memory = typeof input.memory === "string" ? input.memory.trim() : "";
  const context = { source, ...(memory ? {memory} : {}) } as const;
  const allowed = (...keys: string[]) => hasOnly(input, ["action", "source", "memory", ...keys]);
  if (input.action==="inspectOcr") {
    const {pages}=input;
    if (source!=="model" || !hasOnly(input,["action","source","pages"]) || !Array.isArray(pages) || !pages.length ||
        pages.length>attachmentCount || !pages.every(page=>readable(page,24_000) && !/data:image\//i.test(page)) ||
        pages.join("").length>24_000) return invalid();
    return {action:"inspectOcr",source,pages};
  }
  if(input.action==="reading"){
    if(source!=="model")return invalid();
    const {mode,selections,question,quote,draft,history}=input;
    const fields=(...keys:string[])=>hasOnly(input,["action","source","mode",...keys]);
    if(mode==="annotate"){
      const {lines,cropPng,screen,topics}=input;
      if(topics!==undefined && (!Array.isArray(topics)||topics.length>150||!topics.every(s=>readable(s,220))||topics.join("").length>9000))return invalid();
      if(screen!==undefined && (screen!==true || cropPng!==undefined))return invalid();
      if(cropPng!==undefined && (typeof cropPng!=="string" || cropPng.length>760_000 || !cropPng.startsWith("iVBORw0KGgo")))return invalid();
      if(!fields("question","lines","history","cropPng","screen","topics") || !readable(question,6000) || !Array.isArray(lines) ||
         (!lines.length && !cropPng) || lines.length>120 || !lines.every(line=>readable(line,12_000)) || lines.join("\n").length>12_000)return invalid();
      return {action:"reading",source,mode,question,lines,history:readHistory(history),...(cropPng && {cropPng}),...(screen && {screen:true as const}),...(topics && {topics})};
    }
    if(mode==="note"){
      const {answer,topic,recent}=input;
      if(!fields("question","answer","topic","recent") || !readable(question,2000) || !readable(answer,2000) ||
        !(topic==="" || readable(topic,180)) || !Array.isArray(recent) || recent.length>10 ||
        !recent.every(item=>isRecord(item)&&hasOnly(item,["title","subject","excerpt"])&&readable(item.title,180)&&readable(item.subject,80)&&
          (item.excerpt==="" || readable(item.excerpt,700))))return invalid();
      return {action:"reading",source,mode,question,answer,topic,recent};
    }
    if(mode==="organize"){
      if(!fields("selections") || !Array.isArray(selections) || !selections.length || selections.length>32 ||
        !selections.every(s=>readable(s,36_000)) || selections.join("").length>36_000)return invalid();
      return {action:"reading",source,mode,selections};
    }
    if((mode!=="ask" && mode!=="hint" && mode!=="explain" && mode!=="feedback") ||
      !fields("question","quote",...(mode==="ask"?["history"]:mode==="feedback"?["draft"]:[])) ||
      !readable(question,6000) || (quote!=="" && !readable(quote,12_000)))return invalid();
    if(mode==="feedback"){
      if(!readable(draft,12_000))return invalid();
      return {action:"reading",source,mode,question,quote,draft};
    }
    return {action:"reading",source,mode,question,quote,history:readHistory(history)};
  }
  if(input.action==="chapter" || input.action==="composeBook"){
    const {book,title,lessons,divide,focus}=input;
    if(source!=="model" || !Array.isArray(lessons) || !lessons.length || lessons.length>16)return invalid();
    const seen=new Set<string>();
    let size=0;
    const materials=lessons.map(item=>{
      if(!isRecord(item) || !hasOnly(item,["id","title","text"]) || !isId(item.id) || seen.has(item.id) ||
        !readable(item.title,180) || !readable(item.text,36_000))return invalid();
      seen.add(item.id);size+=item.text.length;
      if(size>36_000)return invalid();
      return {id:item.id,title:item.title,text:item.text};
    });
    if(input.action==="composeBook"){
      if(!hasOnly(input,["action","source","divide","focus","lessons","target","materials"]) || (input.target!==undefined && input.target!=="markdown") || typeof divide!=="boolean" ||
        !(focus==="" || readable(focus,500)))return invalid();
      const photos=readMaterials(input.materials);
      if(photos && (input.target!=="markdown" || photos.some((photo,i)=>!photo.image || photo.name!==`image-${i+1}.png` ||
        !materials.some(item=>item.id===`image-${i+1}` && item.text===`附图 ${i+1}`))))return invalid();
      return {action:"composeBook",source,divide,focus,lessons:materials,...(photos && {materials:photos}),...(input.target==="markdown" && {target:"markdown" as const})};
    }
    if(!hasOnly(input,["action","source","book","title","lessons"]) || !readable(book,140) || !readable(title,140))return invalid();
    return {action:"chapter",source,book,title,lessons:materials};
  }
  if (input.action==="listen") {
    const {topic,text,previous,focus,recent}=input;
    if(source!=="model" || !hasOnly(input,["action","source","topic","text","previous","focus","recent"]) ||
      !readable(topic,180) || !readable(text,proofLimit) ||
      (recent!==undefined && (!readable(recent,1200) || !text.includes(recent))) ||
      (previous!==undefined && (!Array.isArray(previous) || previous.length>8 || !previous.every(q=>readable(q,480)))))return invalid();
    const snapshot={topic:topic.trim(),text,previous,recent};
    if(focus!==undefined) {
      if(!isRecord(focus) || !hasOnly(focus,["question","quote"]) || !readable(focus.question,480) || !readable(focus.quote,420))return invalid();
      return {action:"listen",source,...snapshot,focus:{quote:focus.quote,question:focus.question}};
    }
    return {action:"listen",source,...snapshot};
  }
  if (input.action === "resume") {
    if (source !== "model" || !hasOnly(input,["action","source","lesson","target","model"]) ||
        !isRecord(input.lesson) || !readable(input.target,2048) || !readable(input.model,160)) return invalid();
    return {action:"resume",source,lesson:input.lesson,target:input.target,model:input.model};
  }
  if (input.action === "start") {
    const mode = input.mode === undefined ? "auto" : input.mode;
    if (!allowed("question", "mode", "guided", "autoFlow", "hidePreview", "withConcept", "materials", "materialReference", "atlasTopics", "atlasTarget", "studyFocus") || !readable(input.question, 2000) || (mode !== "auto" && mode !== "concept" && mode !== "derivation")) return invalid();
    if(input.hidePreview!==undefined && (input.hidePreview!==true || source!=="model"))return invalid();
    if (input.autoFlow!==undefined && (typeof input.autoFlow!=="boolean" || source!=="model" || mode!=="auto" || input.guided)) return invalid();
    if (input.withConcept!==undefined && (typeof input.withConcept!=="boolean" || source!=="model" || mode!=="derivation" || input.guided)) return invalid();
    if (input.guided !== undefined && (typeof input.guided !== "boolean" || source !== "model")) return invalid();
    if ((input.materials !== undefined || input.materialReference !== undefined || input.atlasTopics !== undefined || input.atlasTarget !== undefined || input.studyFocus !== undefined) && source !== "model") return invalid();
    const materials = readMaterials(input.materials);
    if (input.materialReference !== undefined && !readable(input.materialReference, 6000)) return invalid();
    const materialReference = typeof input.materialReference === "string" ? input.materialReference.trim() : "";
    const atlasTopics = readAtlasTopics(input.atlasTopics);
    const atlasTarget = readable(input.atlasTarget, 200) && atlasTopics?.some(topic => topic.id === input.atlasTarget) ? input.atlasTarget : undefined;
    const studyFocus = readStudyFocus(input.studyFocus);
    if ((input.atlasTarget !== undefined && !atlasTarget) || (input.studyFocus !== undefined && (!studyFocus || !atlasTarget))) return invalid();
    return { action: "start", ...context, question: input.question.trim(), mode, ...(input.hidePreview && {hidePreview:true}), ...(input.autoFlow && {autoFlow:true}), ...(input.guided && {guided:true}), ...(input.withConcept && {withConcept:true}), materials, materialReference, atlasTopics, atlasTarget, studyFocus };
  }
  if (!isId(input.planId)) return invalid();
  const planId = input.planId;
  if (input.action === "prepare") {
    if (source !== "model" || !allowed("planId","stage","atlasTopics","atlasTarget","studyFocus","retryFields")) return invalid();
    const stage = input.stage === undefined ? "all" : input.stage;
    if (stage !== "all" && stage !== "guide" && stage !== "atlas" && stage !== "nodes" && stage!=="concept" && stage!=="derivation") return invalid();
    const atlasTopics = readAtlasTopics(input.atlasTopics);
    if ((stage === "atlas" || stage === "all") && !atlasTopics) return invalid();
    if (input.atlasTopics !== undefined && !atlasTopics) return invalid();
    const atlasTarget = readable(input.atlasTarget,200) && atlasTopics?.some(topic=>topic.id===input.atlasTarget) ? input.atlasTarget : undefined;
    const studyFocus = readStudyFocus(input.studyFocus);
    if ((input.atlasTarget!==undefined && !atlasTarget) || (input.studyFocus!==undefined && (!studyFocus || !atlasTarget))) return invalid();
    const {retryFields}=input;
    if (retryFields!==undefined && (stage!=="atlas" || !isSupportFields(retryFields) ||
        (!retryFields.includes("connections") && atlasTopics?.length))) return invalid();
    return {action:"prepare",...context,planId,stage,...(atlasTopics && {atlasTopics}),atlasTarget,studyFocus,...(retryFields && {retryFields})};
  }
  if(input.action==="integrate"){
    const {view,question,answer,quote}=input;
    if(source!=="model" || !hasOnly(input,["action","source","view","planId","question","answer","quote"]) ||
       (view!=="derivation" && view!=="concept") || !readable(question,2000) || !readable(answer,3000) ||
       (quote!==undefined && !readable(quote,6000)))return invalid();
    return {action:"integrate",source,planId,view,question,answer,quote};
  }
  if (input.action === "respond") {
    if (source !== "model" || !allowed("planId","key","text","prerequisites") || !readable(input.text, 1200) ||
        typeof input.key !== "string" || !/^(?:(?:main|retry)-[0-2]|practice)$/.test(input.key)) return invalid();
    return { action:"respond", ...context, planId, key:input.key, text:input.text.trim(), prerequisites:readAtlasTopics(input.prerequisites) };
  }
  if (input.action==="recognize") {
    if (source!=="model" || !allowed("planId","text","materials","review","style","prerequisites") ||
        (input.style!==undefined && (input.review!==true || (input.style!=="first" && input.style!=="hint" && input.style!=="strict" && input.style!=="compare"))) ||
        (input.review!==undefined && typeof input.review!=="boolean") || (!input.review && input.prerequisites!==undefined)) return invalid();
    const materials=readMaterials(input.materials);
    if (!input.review && materials?.some(item=>item.image)) return invalid();
    if (!readable(input.text,proofLimit) && !(input.text==="" && materials)) return invalid();
    return {action:"recognize",...context,source,planId,text:input.text,materials,review:input.review===true,style:input.style,
      prerequisites:readAtlasTopics(input.prerequisites)};
  }
  if (input.action === "check") {
    if (!allowed("planId", "stepId", "text", "prerequisites", "materials") || !isId(input.stepId)) return invalid();
    if (input.materials !== undefined && source !== "model") return invalid();
    const materials = readMaterials(input.materials);
    const text = readable(input.text, 2000) ? input.text.trim() : null;
    if (text === null && !(input.text === "" && materials)) return invalid();
    const prerequisites = readAtlasTopics(input.prerequisites);
    return { action: "check", ...context, planId, stepId: input.stepId, text: text ?? "", ...(materials && {materials}), ...(prerequisites && {prerequisites}) };
  }
  // Offsets in corrections index the exact editor content, including leading whitespace and emoji.
  if (input.action === "grade" && allowed("planId", "text", "prerequisites") && readable(input.text, 6000)) {
    const prerequisites = readAtlasTopics(input.prerequisites);
    return { action: "grade", ...context, planId, text: input.text, ...(prerequisites && {prerequisites}) };
  }
  if (!readable(input.question, 2000)) return invalid();
  const question = input.question.trim();
  const history = readHistory(input.history);
  let activity:StudyActivity|undefined;
  if (input.activity!==undefined) {
    const item=input.activity;
    if (!isRecord(item) || !hasOnly(item,["page","focus"]) ||
        (item.page!=="derivation" && item.page!=="concept" && item.page!=="recall" && item.page!=="quiz" && item.page!=="nodes" && item.page!=="guide") ||
        (item.focus!==undefined && !readable(item.focus,6000))) return invalid();
    activity={page:item.page,...(typeof item.focus==="string" && {focus:item.focus})};
  }
  if (input.materials!==undefined && (source!=="model" || !(activity?.page==="guide" || (input.action==="ask" && activity?.page==="derivation")))) return invalid();
  const materials=readMaterials(input.materials);
  const limit=activity?.page==="derivation" || activity?.page==="guide" ? proofLimit : activity?.page==="recall" ? 6000 : 2000;
  if (input.draft!==undefined && input.draft!=="" && !readable(input.draft,limit)) return invalid();
  const current={...(activity && {activity}),...(typeof input.draft==="string" && input.draft && {draft:input.draft}),...(materials && {materials})};
  if (input.action === "ask" && allowed("planId", "stepId", "question", "draft", "history", "quote","activity","materials")) {
    if ((input.stepId !== undefined && !isId(input.stepId)) || (input.quote !== undefined && !readable(input.quote,6000))) return invalid();
    return { action: "ask", ...context, ...current, planId, question, ...(isId(input.stepId) && {stepId: input.stepId}), ...(typeof input.quote === "string" && {quote:input.quote}), ...(history && {history}) };
  }
  if (input.action === "conceptAsk" && allowed("planId", "question", "sectionId", "quote", "history","activity","draft","materials")) {
    if ((input.sectionId !== undefined && !isId(input.sectionId)) || (input.quote !== undefined && !readable(input.quote, 6000))) return invalid();
    return { action: "conceptAsk", ...context, ...current, planId, question, ...(isId(input.sectionId) && {sectionId:input.sectionId}), ...(typeof input.quote === "string" && {quote:input.quote}), ...(history && {history}) };
  }
  return invalid();
}
