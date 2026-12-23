import type { StudyMaterial } from "./attachments";

/** The same limit applies to analysis and follow-up questions, so a long last line is never silently dropped. */
export const proofLimit = 24_000;
export const conclusionLimit = 24;
export const quoteLimit = 600;

export type Finding = { quote:string; start:number; end:number; file?:number };
export type ProofReading = { conclusions:string[]; complete:boolean };

// Do not promote "x=2" out of "x=20" or "x=2.5", or cut the name of a variable.
function findQuote(source:string,quote:string) {
  let offset=0;
  while (offset<source.length) {
    const start=source.indexOf(quote,offset);
    if (start<0) break;
    const end=start+quote.length;
    const left=source[start-1]??"";
    const right=source[end]??"";
    const joined=/^[\w\\]/.test(quote) && /[\w\\]/.test(left) ||
      /\w$/.test(quote) && /\w/.test(right) ||
      /^\d/.test(quote) && left==="." && /\d/.test(source[start-2]??"") ||
      /\d$/.test(quote) && right==="." && /\d/.test(source[end+1]??"");
    if (!joined) return start;
    offset=start+1;
  }
  return -1;
}

/** The model selects excerpts. Only original, locatable text can become a conclusion. */
export function locateFindings(quotes:readonly string[],text:string,materials:readonly StudyMaterial[]=[]):Finding[] {
  const sources=[text,...materials.map(material=>material.text)];
  const seen=new Set<string>();
  const found:Finding[]=[];
  for (const raw of quotes.slice(0,conclusionLimit)) {
    if (typeof raw!=="string" || raw.length>quoteLimit) continue;
    const quote=raw.trim();
    if (!quote || seen.has(quote) || /!\[|<\s*\/?\s*(?:img|iframe|script|object|svg|video|audio)\b/i.test(quote)) continue;
    const positions=sources.map(source=>findQuote(source,quote));
    const index=positions.findIndex(position=>position!==-1);
    if (index===-1) continue;
    const start=positions[index];
    const end=start+quote.length;
    const file=index===0 ? undefined : index-1;
    if (found.some(item=>item.file===file && start<item.end && end>item.start)) continue;
    seen.add(quote);
    found.push({quote,start,end,...(file!==undefined && {file})});
  }
  return found.sort((a,b)=>(a.file??-1)-(b.file??-1) || a.start-b.start);
}
