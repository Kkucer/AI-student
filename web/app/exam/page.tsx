import { ExamDesk } from "@/components/exam-desk";
import { uuidPattern } from "@/lib/account-types";

export default async function ExamPage({ searchParams }: {
  searchParams: Promise<{ hours?: string | string[]; target?: string | string[]; course?: string | string[] }>;
}) {
  const query = await searchParams;
  const hours = Number(query.hours);
  const target = Number(query.target);
  const course = typeof query.course === "string" && uuidPattern.test(query.course) ? query.course : "work-energy";
  const valid = Number.isFinite(hours) && hours >= 0.1 && hours <= 168 && Number.isInteger(target) && target >= 1 && target <= 100;
  return <ExamDesk key={course + ":" + (valid ? hours + "-" + target : "new")} course={course}
    hours={valid ? hours : 2} target={valid ? target : 85} submitted={valid} />;
}
