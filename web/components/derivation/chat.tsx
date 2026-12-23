"use client";

import { useEffect, type ReactNode } from "react";
import { StudyDiscussion } from "@/components/concept/discussion";
import { updateNotebook } from "@/components/concept/store";
import type { StudyMaterial } from "@/lib/whyboard/attachments";
import type { Plan } from "@/lib/whyboard/types";
import type { LegacyConversation } from "./state";

type Props={
  plan:Plan;
  sessionId:string;
  draft:string;
  materials:StudyMaterial[];
  focus:string;
  legacy?:LegacyConversation;
  children:(trigger:ReactNode)=>ReactNode;
};

/** Keep the previous step chat in the same per-lesson thread as every other learning page. */
export function ProofDiscussion({plan,sessionId,draft,materials,focus,legacy,children}:Props) {
  useEffect(()=>{
    if (!legacy || (!legacy.messages.length && !legacy.question)) return;
    updateNotebook(sessionId,notes=>{
      if (notes.messages.some(message=>message.id.startsWith("old-proof-"))) return notes;
      const old=legacy.messages.map((message,i)=>({id:"old-proof-"+i,role:message.role,
        content:message.attachment ? message.content+"\n\n"+message.attachment.text : message.content}));
      return {...notes,question:notes.question || legacy.question,messages:[...old,...notes.messages]};
    },true);
  },[legacy,sessionId]);

  return <StudyDiscussion plan={plan} sessionId={sessionId} work={{page:"derivation",draft,materials,focus}}>
    {children}
  </StudyDiscussion>;
}
