import { createConceptSession, isConceptPlan, isNotebookTemporary } from "@/components/concept/store";
import { isPlan } from "@/components/derivation/state";
import { createSession, isTemporarySession } from "./library";
import { publishLesson } from "./reader-notice";
import { readStudyResponse, streamType } from "@/lib/whyboard/stream";

type Selection={question:string;quote:string;cropPng?:string;previousTurn?:string};

// Runs in the paired view. Only the completed lecture is shared with the workbench.
export async function generateReaderLesson({question,quote,cropPng,previousTurn}:Selection,connection:AbortSignal){
  const signal=AbortSignal.any([connection,AbortSignal.timeout(185_000)]);
  const materials=[];
  if(quote)materials.push({name:"伴读选区.md",text:quote});
  if(cropPng)materials.push({name:"框选图.png",text:"",image:"data:image/png;base64,"+cropPng});
  if(previousTurn)materials.push({name:"该选区上一次问答.md",text:previousTurn});
  const response=await fetch("/api/whyboard",{method:"POST",headers:{"Content-Type":"application/json",Accept:streamType,"X-Whyboard-Lesson":"split"},signal,
    body:JSON.stringify({action:"start",source:"model",mode:"auto",question,materials})});
  const {data,status}=await readStudyResponse(response);
  signal.throwIfAborted();
  if(status>=400)throw new Error(data?.message || "生成失败，请稍后重试。");
  const plan=data?.plan;
  if(plan?.source!=="model")throw new Error("未收到讲解，请重试。");
  // Defer association until the saved lesson opens. Keep companion candidates title-only.
  plan.atlas={topicId:"pending-reader-"+plan.id,title:plan.title,parentIds:[],dependentIds:[],relatedIds:[],mergedIds:[]};
  let id:string,concept:boolean;
  if(data.kind==="concept" && isConceptPlan(plan)){
    id=createConceptSession(plan,undefined,true);concept=true;
  }else if(data.kind==="derivation" && isPlan(plan)){
    id=createSession(plan,undefined,true);concept=false;
  }else throw new Error("讲解不完整，请重试。");
  if(concept ? isNotebookTemporary(id) : isTemporarySession())throw new Error("讲解未保存，请先释放 Whyboard 存储空间。");
  publishLesson({id,concept,title:plan.title});
  return {saved:true};
}
