import type { BookReply } from "./types";
import { hasOnly, isRecord, readable } from "./validation";

// A single source can inform several chapters. Every selected source must be accounted for.
export function isBookDraft(value:unknown,divide:boolean,ids:string[]):value is BookReply {
  if(!isRecord(value) || value.kind!=="book" || !hasOnly(value,["kind","title","parts"]) || !readable(value.title,140) ||
    !Array.isArray(value.parts) || (divide ? value.parts.length<2 || value.parts.length>8 : value.parts.length!==1))return false;
  const used=new Set<string>(),titles=new Set<string>(),bodies=new Set<string>();
  for(const part of value.parts){
    if(!isRecord(part) || !hasOnly(part,["title","body","ids"]) || !readable(part.title,140) || !readable(part.body,24_000) ||
      titles.has(part.title.trim()) || bodies.has(part.body.trim()) || !Array.isArray(part.ids) || !part.ids.length ||
      part.ids.length>ids.length || new Set(part.ids).size!==part.ids.length)return false;
    if(!divide && /^\s*(?:#{1,6}\s+|第[一二三四五六七八九十\d]+章)/mu.test(part.body))return false;
    for(const id of part.ids){
      if(!ids.includes(id))return false;
      used.add(id);
    }
    titles.add(part.title.trim());bodies.add(part.body.trim());
  }
  return used.size===ids.length;
}
