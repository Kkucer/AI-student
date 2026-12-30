import Link from "next/link";
import type { ReactNode } from "react";
import "./atlas.css";
import "./library.css";

const tools={browse:"浏览",review:"复习",exam:"考试"};
export function AtlasLoading(){
  return <div className="ka-stage ka-empty" role="status"><p>正在读取学习记录…</p></div>;
}

export function AtlasHeader({view,topic,children}:{view:keyof typeof tools;topic?:string;children?:ReactNode}){
  return <header className="ka-header">
    <div><h1 id="ka-title">知识图谱</h1>
      <nav aria-label="图谱工具" className="ka-tool-nav wb-view-tabs">
        {Object.entries(tools).map(([key,label])=>{
          const params=new URLSearchParams();
          if(key!=="browse")params.set("view",key);
          if(topic)params.set("topic",topic);
          return <Link key={key} href={params.size ? "/map?"+params : "/map"} aria-current={view===key ? "page" : undefined}>{label}</Link>;
        })}
      </nav>
    </div>
    {children}
  </header>;
}
