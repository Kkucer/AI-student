import { isSameOrigin, privateResponse } from "@/lib/account-server";
import { uuidPattern } from "@/lib/account-types";
import { validateBoardSelection } from "@/lib/board-selection";
import { bodyFailure, readBoundedJson } from "@/lib/bounded-body";
import { lessons } from "@/lib/lessons";
import { getHistoricalTopic, isStudentRole, type TutorTurn } from "@/lib/tutor";
import { runTutorRequest, tutorSession } from "@/lib/tutor-request";
import { isModelProvider } from "@/lib/tutor-provider";
import { getModelReply } from "@/lib/tutor-server";

export async function GET(request: Request) {
  try {
    const session = await tutorSession(request);
    return privateResponse({ modelEnabled: !!session, provider: session && (session.credential?.provider ?? "openai") });
  } catch {
    return privateResponse({ modelEnabled: false }, 503);
  }
}

type ScopedTutorTurn = TutorTurn & { expectedOwner: string | null };

function validTurn(input: unknown): input is ScopedTutorTurn {
  const turn = input as ScopedTutorTurn;
  return !!turn && typeof turn.requestId === "string" && uuidPattern.test(turn.requestId) &&
    lessons.some(lesson => lesson.id === turn.lessonId) && typeof turn.stepId === "string" && uuidPattern.test(turn.stepId) &&
    Number.isSafeInteger(turn.stepRevision) && turn.stepRevision > 0 && typeof turn.stepText === "string" && turn.stepText.length <= 6000 &&
    typeof turn.formula === "string" && turn.formula.length <= 2500 && typeof turn.explanation === "string" &&
    (!!turn.explanation.trim() || turn.sketch !== undefined) && turn.explanation.length <= 6000 && isStudentRole(turn.role) &&
    (turn.expectedOwner === null || typeof turn.expectedOwner === "string" && uuidPattern.test(turn.expectedOwner)) &&
    (turn.sketch === undefined || validateBoardSelection(turn.sketch)) &&
    (turn.provider === undefined || isModelProvider(turn.provider)) &&
    (turn.historyTopic === undefined || typeof turn.historyTopic === "string" && !!getHistoricalTopic(turn.historyTopic));
}

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return privateResponse({ message: "请在工作台内操作。" }, 403);
  let session: Awaited<ReturnType<typeof tutorSession>>;
  try { session = await tutorSession(request); } catch {
    return privateResponse({ message: "暂时无法读取模型配置。可先使用本地规则重试。" }, 503);
  }
  if (!session) return privateResponse({ message: "请在设置中配置并启用联网评估，或使用本地规则重试。" }, 503);

  let raw: string;
  let turn: unknown;
  try { ({ raw, value: turn } = await readBoundedJson(request, 52000)); }
  catch (error) { return bodyFailure(error, "讲解格式无效。", "讲解太长，请分成几步。"); }
  if (!validTurn(turn)) return privateResponse({ message: "讲解格式无效，或单步文字超出长度限制。" }, 400);
  if (session.owner.startsWith("account:") && session.owner !== "account:" + turn.expectedOwner) {
    return privateResponse({ message: "当前工作区已切换。请回到原账户再试。" }, 403);
  }
  if ((turn.provider ?? "openai") !== (session.credential?.provider ?? "openai")) {
    return privateResponse({ message: "这条讲解关联的服务商已切换。可用本地规则处理这条记录。" }, 409);
  }

  return runTutorRequest(session.owner, "lesson", turn.requestId, raw, () => getModelReply(turn, session.credential));
}
