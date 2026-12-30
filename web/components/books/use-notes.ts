"use client";

import { useEffect, useMemo, useState } from "react";
import { readConceptSessions, useConceptSessions } from "@/components/concept/store";
import { readSessions, useSessions } from "@/components/why/library";
import { readLearningMemory, useLearningMemory } from "@/lib/learning-agent/memory";
import { clipText, useCompanion } from "@/lib/companion";
import { noteCatalog, noteId, type Source } from "./store";
import { personalChange, personalNotes } from "./personal";

export function useNotes(){
  const sessions=useSessions();
  const concepts=useConceptSessions();
  const memory=useLearningMemory();
  const reading=useCompanion();
  const [version,refresh]=useState(0);
  useEffect(()=>{
    function changed(){refresh(v=>v+1);}
    window.addEventListener("storage",changed);
    window.addEventListener(personalChange,changed);
    return ()=>{window.removeEventListener("storage",changed);window.removeEventListener(personalChange,changed);};
  },[]);
  return useMemo(()=>({version,...personalNotes(withReading(noteCatalog([...sessions,...concepts],memory),reading))}),[concepts,sessions,memory,version,reading]);
}

function withReading({rows,byId}:ReturnType<typeof noteCatalog>,reading:ReturnType<typeof useCompanion>){
    for(const item of [...reading.notes].reverse()){
      const id=noteId(item.id);
      const original=byId.get(id);
      const note:Source=original??{id,title:item.title,subject:item.subject,topicId:item.topicId,sections:[],work:[]};
      note.updated=Math.max(note.updated??0,item.updated??0);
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
      for(const part of item.parts??[])note.sections.push({id:"reader:"+part.id,title:part.heading,body:part.body});
      if(!original){rows.unshift(note);byId.set(id,note);}
      else if(item.parts?.length && rows.includes(note)){rows.splice(rows.indexOf(note),1);rows.unshift(note);}
    }
    // Independent editions keep stable links even when a topic has an older notebook.
    for(const row of rows)if(row.topicId && !byId.has(noteId(row.topicId)))byId.set(noteId(row.topicId),row);
    return {rows,byId};
}

export function recentNotes(reading:ReturnType<typeof useCompanion>){
  const catalog=noteCatalog([...readSessions(),...readConceptSessions()],readLearningMemory());
  const {rows,byId}=withReading(catalog,reading);
  const now=Date.now();
  const candidates=rows.filter(row=>row.id.startsWith("note:") && row.updated && row.updated>=now-7*86400000 && row.updated<=now)
    .sort((a,b)=>b.updated!-a.updated!).slice(0,10);
  return {candidates,hasTopic:(topicId:string)=>byId.has(noteId(topicId))};
}
