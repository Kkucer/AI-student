"use client";

import { useEffect, useMemo, useState } from "react";
import { useConceptSessions } from "@/components/concept/store";
import { useSessions } from "@/components/why/library";
import { useLearningMemory } from "@/lib/learning-agent/memory";
import { clipText, useCompanion } from "@/lib/companion";
import { noteCatalog, noteId, type Source } from "./store";

export function useNotes(){
  const sessions=useSessions();
  const concepts=useConceptSessions();
  const memory=useLearningMemory();
  const reading=useCompanion();
  const [version,refresh]=useState(0);
  useEffect(()=>{
    function changed(){refresh(v=>v+1);}
    window.addEventListener("storage",changed);
    return ()=>window.removeEventListener("storage",changed);
  },[]);
  return useMemo(()=>{
    const {rows,byId}=noteCatalog([...sessions,...concepts],memory);
    for(const item of [...reading.notes].reverse()){
      const id=noteId(item.id);
      const original=byId.get(id);
      const note:Source=original??{id,title:item.title,subject:item.subject,sections:[],work:[]};
      if(item.concepts)note.sections.push({id:"concepts:"+id,title:"相关知识点",body:item.concepts});
      for(const key of item.ids){
        const clip=reading.clips[key];
        if(!clip)continue;
        const title=clip.kind==="question"?`我记下的问题${clip.resolved?" · 已解决":""}`:clip.kind==="chat"?"伴读对话":"伴读笔记";
        note.sections.push({id:"clip:"+key,title,body:clipText(clip),sourceUrl:clip.link});
        const reflection=reading.reflections[key];
        if(reflection?.answer)note.sections.push({id:"reflect:"+key,title:"复习时的解答",body:reflection.answer});
        if(reflection?.ai)note.sections.push({id:"reply:"+key,title:"复习时的 AI 解释",body:reflection.ai});
      }
      if(!original){rows.unshift(note);byId.set(id,note);}
    }
    return {version,rows,byId};
  },[concepts,sessions,memory,version,reading]);
}
