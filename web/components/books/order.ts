import { buildAtlas, prerequisiteOrder } from "@/lib/knowledge-atlas/graph";
import { getTopic, standardSubject, standardTopic, subjectChoices, topics, type AtlasMemoryEntry } from "@/lib/knowledge-atlas/topics";
import type { AtlasAdjustments } from "@/lib/knowledge-atlas/adjustments";
import type { Source } from "./store";

// Match the names returned in the *same* generation request against this device's
// notebook. The model never receives the index. Existing graph links take priority.
function noteTopics(rows:Source[],base:AtlasMemoryEntry[]){
  const ids=new Map<string,string>();
  const key=(subject:string,name:string)=>subject+"\n"+(getTopic(name)?.title??name.normalize("NFKC").trim());
  for(const item of base){
    const canonical=standardTopic(item);
    ids.set(key(canonical?.subject??standardSubject(item.subject),item.title),canonical?.id??item.topicId);
  }
  const additions:AtlasMemoryEntry[]=[];
  const placements=new Map<string,string>();
  for(const row of rows){
    if(!row.topic)continue;
    const subject=standardSubject(row.subject),title=row.topic.name.trim();
    const name=key(subject,title);
    if(!ids.has(name)){
      const topicId="atlas-notebook-"+row.id;
      ids.set(name,topicId);
      additions.push({topicId,title,subject,status:"unlearned",lastAt:0,parentIds:row.topic.prerequisites});
    }
    placements.set(row.id,ids.get(name)!);
  }
  for(const entry of additions){
    entry.parentIds=entry.parentIds.flatMap(name=>ids.get(key(entry.subject!,name))??[]);
  }
  return {additions,placements};
}

// Supplement missing links with the local syllabus only for topics outside the user's graph.
// This graph is used for sorting alone: it never creates a note or a learning event.
export function bySubject(rows:Source[],memory:readonly AtlasMemoryEntry[],settings:AtlasAdjustments){
  const known=new Set(memory.map(m=>standardTopic(m)?.id??m.topicId));
  const extra=topics.filter(t=>!known.has(t.id)).map(t=>({...t,topicId:t.id,status:"unlearned" as const,lastAt:0}));
  const base=[...memory,...extra];
  const {additions,placements}=noteTopics(rows,base);
  const atlas=buildAtlas([...base,...additions],settings);
  const {rank,ordered}=prerequisiteOrder(atlas);
  const nodes=new Map(atlas.nodes.map(n=>[n.id,n]));
  for(const row of memory){
    const node=nodes.get(standardTopic(row)?.id??row.topicId);
    if(node)for(const alias of [row.topicId,...row.aliasIds??[]])nodes.set(alias,node);
  }
  const names=atlas.nodes.filter(n=>n.title.length>=2).sort((a,b)=>b.title.length-a.title.length);
  type Item={row:Source;depth:number;parents:string;before:Source[];after:Source[]};
  const groups=new Map<string,Item[]>();
  const notes=new Map<string,Item[]>();
  for(const row of rows){
    let subject=standardSubject(row.subject);
    const direct=nodes.get(row.topicId??placements.get(row.id)??"");
    const compatible=(s:string)=>subject==="其他" || subject===s;
    const exact=nodes.get(getTopic(row.title)?.id??"");
    const match=direct && compatible(direct.subject)?direct:exact && compatible(exact.subject)?exact:
      names.find(n=>compatible(n.subject) && row.title.includes(n.title));
    const refs=(row.sourceTopics??[]).flatMap(id=>nodes.get(id)??[]).filter(n=>compatible(n.subject));
    if(subject==="其他")subject=match?.subject??refs[0]?.subject??subject;
    const node=match??refs.sort((a,b)=>rank.get(b.id)!-rank.get(a.id)!)[0];
    const depth=node?rank.get(node.id)!:Infinity;
    const parents=node?.parentIds.map(id=>nodes.get(id)?.title).filter(Boolean).join("、")??"";
    const item:Item={row,depth,parents,before:[],after:[]};
    const group=groups.get(subject)??[];
    group.push(item);groups.set(subject,group);
    if(node){
      const sameTopic=notes.get(node.id)??[];
      sameTopic.push(item);notes.set(node.id,sameTopic);
    }
  }
  // Carry the nearest readable notes through gaps in the syllabus. A missing
  // intermediate topic shouldn't break a reading path or create an empty note.
  const nearest=new Map<string,Item[]>();
  for(const id of ordered){
    const prior=[...new Set(nodes.get(id)!.parentIds.flatMap(parent=>nearest.get(parent)??[]))];
    const current=notes.get(id);
    if(current)for(const item of current){
      item.before=prior.map(p=>p.row);
      for(const parent of prior)parent.after.push(item.row);
    }
    nearest.set(id,current??prior);
  }
  // Stable sort retains newest-first within each level, including the unplaced tail.
  return subjectChoices.flatMap(subject=>{
    const items=groups.get(subject);
    return items?[{subject,items:items.sort((a,b)=>a.depth-b.depth)}]:[];
  });
}
