import { renderMaterialImage } from "../material-image";
import { studyImageSide, studyImageUrlLimit, type StudyMaterial } from "./attachments";

// Apply orientation and strip metadata for both explicitly selected and automatic image delivery.
async function prepareImage(file:File, signal:AbortSignal) {
  const canvas=document.createElement("canvas");
  try {
    await renderMaterialImage(file,canvas,studyImageSide);
    for (const quality of [undefined,.94,.84,.72]) {
      signal.throwIfAborted();
      const image=canvas.toDataURL(quality===undefined ? "image/png" : "image/jpeg",quality);
      if (image.startsWith("data:image/") && image.length<=studyImageUrlLimit) return image;
    }
    throw new Error("图片过大，请缩小或分成几张后再导入。");
  } finally { canvas.width=canvas.height=0; }
}

export class PhotoCheckError extends Error {}
type MaterialProgress=(phase:"ocr"|"checking"|"image")=>void;
const recognitionCache=new WeakMap<File,string>();

// Direct photos never enter OCR or the transcript inspection request. Cache only completed reads.
async function readPhotos(items:StudyMaterial[],signal:AbortSignal,progress?:MaterialProgress) {
  const result:StudyMaterial[]=[];
  for(const item of items){
    signal.throwIfAborted();
    if(!item.ocrFile || !item.photoMode){result.push(item);continue;}
    const file=item.ocrFile;
    if(item.photoMode==="direct"){result.push({...item,text:""});continue;}
    let text=recognitionCache.get(file);
    if(text===undefined){
      progress?.("ocr");
      const {importStudyMaterial}=await import("./import-material");
      try {
        text=(await importStudyMaterial(file,signal,()=>{})).text;
        signal.throwIfAborted();
        recognitionCache.set(file,text);
      } catch {
        signal.throwIfAborted();
        throw new PhotoCheckError(`未能识别「${item.name}」中的文字。图片尚未发给讲解模型。`);
      }
    }
    result.push({...item,text});
  }
  return result;
}

// Missing decisions, cancellations and network errors cannot authorize an upload.
export async function resolveStudyMaterials(selected:StudyMaterial[], signal:AbortSignal,progress?:MaterialProgress):Promise<StudyMaterial[]> {
  signal.throwIfAborted();
  const items=await readPhotos(selected,signal,progress);
  const transcripts=items.filter(item=>item.ocrFile && item.text);
  const failed=new Set<StudyMaterial>();
  if (transcripts.length) {
    progress?.("checking");
    let response:Response;
    try {
      response=await fetch("/api/whyboard",{method:"POST",cache:"no-store",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({action:"inspectOcr",source:"model",pages:transcripts.map(item=>item.text)}),
        signal:AbortSignal.any([signal,AbortSignal.timeout(35_000)])});
    } catch(error) {
      signal.throwIfAborted();
      if(error instanceof Error && error.name==="TimeoutError")throw new PhotoCheckError("核对文字超时，图片尚未发给讲解模型。");
      throw error;
    }
    const data=await response.json().catch(()=>null);
    signal.throwIfAborted();
    if (!response.ok || data?.kind!=="ocrCheck" || !Array.isArray(data.pages) || data.pages.length>transcripts.length ||
        new Set(data.pages).size!==data.pages.length ||
        !data.pages.every((n:unknown)=>typeof n==="number" && Number.isInteger(n) && n>=1 && n<=transcripts.length)) {
      if(selected.some(item=>item.photoMode) && (response.ok || data?.code==="ocr-check-invalid" || response.status===504)) {
        throw new PhotoCheckError("模型未能核对识别出的文字。图片和问题已保留，可以重试或直接发图。");
      }
      throw new Error(data?.message || "未能核对识别结果，请重试。");
    }
    for (const page of data.pages) failed.add(transcripts[page-1]);
  }
  const result:StudyMaterial[]=[];
  for (const item of items) {
    signal.throwIfAborted();
    const {name,text,ocrFile}=item;
    if(ocrFile && (item.photoMode==="direct" || !text || failed.has(item))){
      progress?.("image");
      result.push({name,text:"",image:await prepareImage(ocrFile,signal)});
    }else result.push({name,text});
  }
  return result;
}
