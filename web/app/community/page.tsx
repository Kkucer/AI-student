import { StudyCommunity } from "@/components/study-community";
import { getConcept } from "@/lib/knowledge";
import { uuidPattern } from "@/lib/account-types";

export const metadata = { title: "学习小组" };

export default async function CommunityPage({ searchParams }: {
  searchParams: Promise<{ group?: string; view?: string; concept?: string; reference?: string }>;
}) {
  const { group, view, concept, reference } = await searchParams;
  return <StudyCommunity inbox={view === "inbox"} preferred={typeof group === "string" && uuidPattern.test(group) ? group : undefined}
    initialReference={typeof reference === "string" && uuidPattern.test(reference) ? reference : undefined}
    initialView={view === "help" || view === "arena" ? view : "map"} concept={typeof concept === "string" && getConcept(concept) ? concept : undefined} />;
}
