import { isSameOrigin, privateResponse } from "@/lib/account-server";
import { uuidPattern } from "@/lib/account-types";
import { bodyFailure, readBoundedJson } from "@/lib/bounded-body";
import { isModelProvider } from "@/lib/tutor-provider";
import { getAgentResult, validAgentTurn, type AgentTurn } from "@/lib/tutor-agent-server";
import { runTutorRequest, tutorSession } from "@/lib/tutor-request";

type ScopedTurn = AgentTurn & { expectedOwner: string | null };

function validTurn(input: unknown): input is ScopedTurn {
  const turn = input as ScopedTurn;
  return validAgentTurn(turn) && uuidPattern.test(turn.requestId) &&
    (turn.expectedOwner === null || typeof turn.expectedOwner === "string" && uuidPattern.test(turn.expectedOwner)) &&
    (turn.provider === undefined || isModelProvider(turn.provider));
}

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return privateResponse({ message: "请在工作台内操作。" }, 403);
  let session: Awaited<ReturnType<typeof tutorSession>>;
  try { session = await tutorSession(request); } catch {
    return privateResponse({ message: "暂时无法读取模型配置。可先使用本地规则。" }, 503);
  }
  if (!session) return privateResponse({ message: "请在设置中配置并启用联网评估，或使用本地规则。" }, 503);

  let raw: string;
  let turn: unknown;
  try { ({ raw, value: turn } = await readBoundedJson(request, 40000)); }
  catch (error) { return bodyFailure(error, "指令格式无效。", "指令或笔记太长。"); }
  if (!validTurn(turn)) return privateResponse({ message: "指令格式无效，或超出长度限制。" }, 400);
  if (session.owner.startsWith("account:") && session.owner !== "account:" + turn.expectedOwner) {
    return privateResponse({ message: "当前工作区已切换。请回到原账户再试。" }, 403);
  }
  if ((turn.provider ?? "openai") !== (session.credential?.provider ?? "openai")) {
    return privateResponse({ message: "服务商已切换，请改用本地规则。" }, 409);
  }
  return runTutorRequest(session.owner, "agent", turn.requestId, raw, () => getAgentResult(turn, session.credential),
    "Agent 未完成，可以重试或改用本地规则。");
}
