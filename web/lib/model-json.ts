/** Incomplete containers can also arrive without an explicit provider stop reason. */
export class IncompleteModelJson extends SyntaxError {}

/** Recover presentation-only differences without inventing missing answers or closing truncated JSON. */
export function parseModelJson(text:string):unknown {
  const content=text.trim().replace(/^<think>[\s\S]*?<\/think>\s*/i,"");
  if (content.startsWith('"')) {
    // Some compatible gateways serialize the whole JSON object as a string.
    const decoded:unknown=JSON.parse(content);
    if (typeof decoded==="string" && /^[\[{]/.test(decoded.trim())) return parseContainer(decoded);
    return decoded;
  }
  return parseContainer(content);
}

const mathEscape=/^\\(?:frac|forall|begin|beta|binom|boxed|bar|big|boldsymbol|bmod|bot|backslash|rightarrow|right|rangle|rho|rm|mathrm|root|ref|neq|ne|nabla|nu|not|neg|newcommand|nonumber|norm|times|theta|text|textbf|textrm|tfrac|tan|tau|to|top|tilde|triangle|vec|underline|uparrow)\b/;
function parseContainer(text:string):unknown {
  const start=text.search(/[\[{]/);
  if (start<0 || text.length>4*1024*1024) throw new SyntaxError();
  let depth=0;
  let quoted=false;
  let end=-1;
  let from=start;
  const parts:string[]=[];
  function replace(at:number,replacement:string) {
    parts.push(text.slice(from,at),replacement);
    from=at+1;
  }
  for (let i=start;i<text.length;i++) {
    const ch=text[i];
    if (quoted) {
      if (ch==='"') quoted=false;
      else if (ch==="\\") {
        const next=text[i+1];
        // Unescaped LaTeX can be valid JSON too, e.g. \frac or \theta decodes as a control character.
        if (next && (!/["\\/bfnrtu]/.test(next) || mathEscape.test(text.slice(i,i+24)))) replace(i,"\\\\");
        else i++;
      } else if (ch==="\n" || ch==="\r" || ch==="\t") replace(i,JSON.stringify(ch).slice(1,-1));
      continue;
    }
    if (ch==='"') quoted=true;
    else if (ch==="{" || ch==="[") depth++;
    else if (ch==="}" || ch==="]") {
      if (--depth===0) {end=i+1;break;}
    } else if (ch===",") {
      let next=i+1;
      while (next<text.length && /\s/.test(text[next])) next++;
      if (text[next]==="}" || text[next]==="]") {
        let prev=i-1;
        while (prev>=start && /\s/.test(text[prev])) prev--;
        if (!"[{,".includes(text[prev])) replace(i,"");
      }
    }
  }
  if (end<0) throw new IncompleteModelJson();
  if (/[{}\[\]]/.test(text.slice(end))) throw new SyntaxError();
  parts.push(text.slice(from,end));
  return JSON.parse(parts.join(""));
}
