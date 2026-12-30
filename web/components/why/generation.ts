import type { StudyPhase } from "@/lib/whyboard/stream";

export const generationLabels={
  ocr:"正在识别图片中的文字…",
  checking:"正在核对识别出的文字…",
  image:"正在处理图片…",
  waiting:"正在等待模型返回正文…",
  planning:"正在安排学习顺序…",
  reasoning:"模型正在推理…",
  practice:"正在准备练习内容…",
  batch:"正在等待模型返回完整内容…",
  retry:"上次回复不完整或格式有误，正在重新生成…",
};
export type GenerationStage=keyof typeof generationLabels;

// Keep timings for the latest lesson in this tab only. No prompt, model output or account data.
let latest:{id:string;summary:string}|undefined;
export function generationSummary(id:string){
  return latest?.id===id ? latest.summary : undefined;
}
function seconds(ms:number){return ms<100 ? "不到 0.1 秒" : `${(ms/1000).toFixed(1)} 秒`;}

export function trackGeneration(update:(stage:GenerationStage)=>void){
  const start=performance.now();
  let sent=start,first:number|undefined;
  let delivery:"stream"|"batch"|undefined;
  let retried=false;
  return {
    sent(stage:GenerationStage){sent=performance.now();update(stage);},
    progress(phase:StudyPhase){
      if(phase==="retry"){first=undefined;retried=true;delivery=undefined;}
      if(phase==="batch" || phase==="stream")delivery=phase;
      if(phase!=="stream")update(phase);
    },
    preview(){first??=performance.now();},
    finish(id:string,earlyPreview:boolean){
      const end=performance.now();
      const details=[`从提交到讲解就绪共用时 ${seconds(end-start)}`];
      if(sent-start>=100)details.push(`提交前处理资料用时 ${seconds(sent-start)}`);
      if(earlyPreview && first!==undefined)details.push(`正文分段到达，提交后 ${seconds(first-start)} 收到首段`);
      else if(delivery==="batch")details.push("模型服务一次返回了完整内容");
      else if(delivery==="stream")details.push("已连接流式接口，页面在生成结束时才收到可展示的正文");
      else details.push("页面一次收到完整内容");
      if(retried)details.push("其中包含一次重新生成");
      latest={id,summary:details.join("。")+"。"};
    },
  };
}
