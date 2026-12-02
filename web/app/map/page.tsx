import { Suspense } from "react";
import { KnowledgeMap } from "@/components/knowledge-map";

export default function MapPage() {
  return <Suspense fallback={<main id="main-content" className="atlas-page"><h1>总知识地图</h1></main>}><KnowledgeMap /></Suspense>;
}
