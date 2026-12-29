import { renderMaterialImage } from "../material-image";
import { studyImageSide, studyImageUrlLimit, type StudyMaterial } from "./attachments";

// Apply photo orientation, strip metadata and preserve the whole page. Only called for OCR failures.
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

// Send only transcripts for inspection. A missing decision, cancellation or network error cannot release pixels.
export async function resolveStudyMaterials(items:StudyMaterial[], signal:AbortSignal):Promise<StudyMaterial[]> {
  signal.throwIfAborted();
  const transcripts=items.filter(item=>item.ocrFile && item.text);
  const failed=new Set<StudyMaterial>();
  if (transcripts.length) {
    const response=await fetch("/api/whyboard",{method:"POST",cache:"no-store",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({action:"inspectOcr",source:"model",pages:transcripts.map(item=>item.text)}),
      signal:AbortSignal.any([signal,AbortSignal.timeout(35_000)])});
    const data=await response.json().catch(()=>null);
    if (!response.ok || data?.kind!=="ocrCheck" || !Array.isArray(data.pages) || data.pages.length>transcripts.length ||
        !data.pages.every((n:unknown)=>typeof n==="number" && Number.isInteger(n) && n>=1 && n<=transcripts.length)) {
      throw new Error(data?.message || "未能核对识别结果，请重试。");
    }
    for (const page of data.pages) failed.add(transcripts[page-1]);
  }
  const result:StudyMaterial[]=[];
  for (const item of items) {
    signal.throwIfAborted();
    const {name,text,ocrFile}=item;
    result.push(ocrFile && (!text || failed.has(item)) ? {name,text:"",image:await prepareImage(ocrFile,signal)} : {name,text});
  }
  return result;
}
