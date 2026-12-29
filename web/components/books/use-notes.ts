"use client";

import { useEffect, useMemo, useState } from "react";
import { useConceptSessions } from "@/components/concept/store";
import { useSessions } from "@/components/why/library";
import { useLearningMemory } from "@/lib/learning-agent/memory";
import { noteCatalog } from "./store";

export function useNotes(){
  const sessions=useSessions();
  const concepts=useConceptSessions();
  const memory=useLearningMemory();
  const [version,refresh]=useState(0);
  useEffect(()=>{
    function changed(){refresh(v=>v+1);}
    window.addEventListener("storage",changed);
    return ()=>window.removeEventListener("storage",changed);
  },[]);
  return useMemo(()=>({version,...noteCatalog([...sessions,...concepts],memory)}),[concepts,sessions,memory,version]);
}
