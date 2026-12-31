import type { ServerTiming, StudyPhase } from "@/lib/whyboard/stream";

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
  let sent:number|undefined,first:number|undefined,hint:number|undefined,retry:number|undefined;
  let response:number|undefined,reasoning:number|undefined,server:ServerTiming|undefined;
  let delivery:"stream"|"batch"|undefined;
  function summary(success:boolean,early:boolean){
    const end=performance.now();
    const details=[success ? `从提交到讲解就绪共用时 ${seconds(end-start)}` : `本次用时 ${seconds(end-start)}`];
    if(sent===undefined)return details.concat("资料处理尚未完成").join("。")+"。";
    if(sent-start>=100)details.push(`提交前处理资料用时 ${seconds(sent-start)}`);
    if(hint!==undefined)details.push(`提交后 ${seconds(hint-start)} 收到学习提示`);
    if(retry!==undefined)details.push(`首次请求用时 ${seconds(retry-sent)}，重新生成用时 ${seconds(end-retry)}`);
    const attempt=retry ?? sent;
    if(response!==undefined)details.push(`等待模型接口响应 ${seconds(response-attempt)}`);
    if(reasoning!==undefined)details.push(`请求后 ${seconds(reasoning-attempt)} 收到推理状态`);
    if(early && first!==undefined)details.push(`正文分段到达，提交后 ${seconds(first-start)} 收到首段`);
    else if(!success)details.push("未收到可展示的正文");
    else if(delivery==="batch")details.push("模型服务一次返回了完整内容");
    else if(delivery==="stream")details.push("已连接流式接口，页面在生成结束时才收到可展示的正文");
    else details.push("页面一次收到完整内容");
    if(server?.firstPreview!==undefined){
      details.push(`服务端在 ${seconds(server.firstPreview)} 发出正文首段`);
      if(!early && server.elapsed-server.firstPreview>1000)details.push("页面集中收到了分段内容，传输途中可能有缓冲");
    }
    return details.join("。")+"。";
  }
  return {
    sent(stage:GenerationStage){sent=performance.now();update(stage);},
    progress(phase:StudyPhase){
      if(phase==="retry"){first=response=reasoning=undefined;retry=performance.now();delivery=undefined;}
      if(phase==="batch" || phase==="stream"){delivery=phase;response??=performance.now();}
      if(phase==="reasoning")reasoning??=performance.now();
      if(phase!=="stream")update(phase);
    },
    measure(value:ServerTiming){server=value;},
    hint(){hint??=performance.now();},
    preview(){first??=performance.now();},
    failed(){return summary(false,first!==undefined);},
    finish(id:string,earlyPreview:boolean){
      latest={id,summary:summary(true,earlyPreview)};
    },
  };
}
