import { isSameOrigin, privateResponse } from "@/lib/account-server";
import { uuidPattern } from "@/lib/account-types";
import { readLimitedBytes } from "@/lib/github-server";
import type { MaterialPracticeTurn } from "@/lib/material-practice";
import { diagnosticQuestionLength, diagnosticQuoteLength } from "@/lib/material-diagnosis";
import { gradeMaterialTurn } from "@/lib/material-tutor-server";
import { isStudentRole } from "@/lib/tutor";
import { isModelProvider } from "@/lib/tutor-provider";
import { runTutorRequest, tutorSession } from "@/lib/tutor-request";

function validText(value: unknown, max: number, min = 0): value is string {
  return typeof value === "string" && value.length <= max && value.trim().length >= min;
}

function validTurn(value: unknown): value is MaterialPracticeTurn & { expectedOwner: string | null } {
  const turn = value as MaterialPracticeTurn & { expectedOwner: string | null };
  return !!turn && validText(turn.requestId, 36) && uuidPattern.test(turn.requestId) && validText(turn.stepId, 36) &&
    uuidPattern.test(turn.stepId) && Number.isSafeInteger(turn.revision) && turn.revision > 0 &&
    validText(turn.title, 150, 1) && validText(turn.source, 4600, 4) && validText(turn.criterion, 2500, 1) &&
    validText(turn.explanation, 6000, 1) && validText(turn.formula, 2500) && validText(turn.previous, 6000) &&
    Array.isArray(turn.blocks) && turn.blocks.length <= 3 && turn.blocks.every(id => validText(id, 100, 1)) &&
    isStudentRole(turn.role) && (turn.provider === undefined || isModelProvider(turn.provider)) &&
    (turn.diagnostic === undefined || !!turn.diagnostic && validText(turn.diagnostic.question, diagnosticQuestionLength, 6) &&
      validText(turn.diagnostic.sourceQuote, diagnosticQuoteLength, 4) && turn.source.includes(turn.diagnostic.sourceQuote)) &&
    (turn.expectedOwner === null || validText(turn.expectedOwner, 36) && uuidPattern.test(turn.expectedOwner));
}

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return privateResponse({ message: "请在工作台内操作。" }, 403);
  let raw: string;
  let value: unknown;
  try {
    raw = (await readLimitedBytes(request, 80000)).toString("utf8");
    value = JSON.parse(raw);
  } catch { return privateResponse({ message: "讲义评估内容无效或超出长度限制。" }, 400); }
  if (!validTurn(value)) return privateResponse({ message: "请检查讲解、考察点和原文摘录。" }, 400);
  let session;
  try { session = await tutorSession(request); }
  catch { return privateResponse({ message: "模型配置暂时无法读取。" }, 503); }
  if (!session) return privateResponse({ message: "请在设置中配置并启用联网评估。" }, 503);
  if (session.owner.startsWith("account:") && session.owner !== "account:" + value.expectedOwner) {
    return privateResponse({ message: "工作区已切换。请重新打开讲义。" }, 403);
  }
  if ((value.provider ?? "openai") !== (session.credential?.provider ?? "openai")) {
    return privateResponse({ message: "服务商已切换。可以改用本地引导，或为新服务商重新提交。" }, 409);
  }
  return runTutorRequest(session.owner, "material", value.requestId, raw, () => gradeMaterialTurn(value, session.credential));
}
