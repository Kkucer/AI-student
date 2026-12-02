import { after } from "next/server";
import { authClient, isSameOrigin, privateResponse } from "@/lib/account-server";
import { uuidPattern } from "@/lib/account-types";
import { isArenaLesson, type ArenaDuel } from "@/lib/arena";
import { arenaModel, selectArenaVariant } from "@/lib/arena-judge";
import { arenaService, runArenaTurn } from "@/lib/arena-worker";
import { readLimitedBytes } from "@/lib/github-server";

export const maxDuration = 45;

function message(text: string, status: number) { return privateResponse({ message: text }, status); }
function validId(value: unknown): value is string { return typeof value === "string" && uuidPattern.test(value); }
function arenaError(code: string) {
  if (code === "42501") return message("当前账户无法访问这场挑战。", 403);
  if (code === "40001") return message("云端讲解刚刚发生变动，请刷新同步再交卷。", 409);
  if (code === "23505" || code === "54000") return message("挑战状态已变化或在进行的挑战太多，请刷新。", 409);
  if (code.startsWith("22") || code.startsWith("23")) return message("挑战信息无效，请检查后再试。", 400);
  return message("学生擂台暂时不可用，请稍后重试。", 503);
}

async function auth() {
  const client = await authClient();
  if (!client) return { error: message("账户服务尚未配置。", 503) };
  const { error, data } = await client.auth.getUser();
  if (!data.user) return { error: message("请登录后查看擂台。", (error?.status ?? 0) >= 500 ? 503 : 401) };
  return { client, owner: data.user.id };
}

type UserClient = NonNullable<Awaited<ReturnType<typeof auth>>["client"]>;
async function readDuels(client: UserClient, group: string, focus?: string) {
  return client.rpc("read_study_duels", { p_group: group, ...(focus ? { p_focus: focus } : {}) });
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const group = params.get("group");
  const focus = params.get("focus");
  if (!validId(group)) return message("请选择小组。", 400);
  if (focus !== null && !validId(focus)) return message("挑战记录无效。", 400);
  const identity = await auth();
  if (identity.error) return identity.error;
  const { data, error } = await readDuels(identity.client, group, focus ?? undefined);
  return error ? arenaError(error.code) : privateResponse({ duels: data, enabled: !!arenaService(), online: !!arenaModel() });
}

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return message("请在工作台内操作。", 403);
  const identity = await auth();
  if (identity.error) return identity.error;
  let input;
  try { input = JSON.parse((await readLimitedBytes(request, 4096)).toString("utf8")); }
  catch { return message("挑战请求格式无效。", 400); }
  if (!input || typeof input !== "object") return message("挑战请求格式无效。", 400);
  if (input.expectedUser !== identity.owner) return message("账户已变更，请重新打开擂台。", 403);
  const service = arenaService();
  if (input.action === "create") {
    const { group, opponent, requestId, lesson, mode } = input;
    if (!validId(group) || !validId(opponent) || opponent === identity.owner || !validId(requestId) || !isArenaLesson(lesson) ||
      (mode !== "model" && mode !== "local")) return message("请选择有效的课程和同组对手。", 400);
    if (!service) return message("擂台结算服务尚未配置。", 503);
    const { data: existing, error: accessError } = await readDuels(identity.client, group);
    if (accessError) return arenaError(accessError.code);
    if (!(existing as ArenaDuel[]).some(duel => duel.id === requestId)) {
      const { data: membership, error } = await identity.client.rpc("read_study_groups", { p_group: group });
      if (error) return arenaError(error.code);
      if (!membership?.group?.members?.some((member: { id: string }) => member.id === opponent)) return arenaError("42501");
    }
    const model = arenaModel();
    if (mode === "model" && !model) return message("擂台的联网裁判暂不可用。", 503);
    try {
      const past = (existing as ArenaDuel[]).find(duel => duel.id === requestId);
      const variant = past?.variant ?? await selectArenaVariant(lesson, mode === "model" ? model : undefined);
      const { error } = await service.rpc("create_study_duel", {
        p_actor: identity.owner, p_group: group, p_opponent: opponent, p_request: requestId, p_lesson: lesson, p_variant: variant, p_mode: mode,
      });
      return error ? arenaError(error.code) : privateResponse({ group }, 201);
    } catch { return message("裁判暂时无法出题，请重试。", 503); }
  }

  if (!validId(input.duel) || !["accept", "decline", "submit"].includes(input.action)) return message("无效的挑战操作。", 400);
  if (input.action === "submit" && !service) return message("擂台结算服务尚未配置。", 503);
  const revision = input.revision;
  if (revision !== undefined && (!Number.isSafeInteger(revision) || revision < 0 || revision >= 2147483647)) return message("讲解版本无效，请重试。", 400);
  const { data: group, error } = await identity.client.rpc("plan_study_duel_turn", { p_duel: input.duel, p_action: input.action, p_revision: revision ?? null });
  if (error) return arenaError(error.code);
  if (input.action === "submit" && service) after(() => runArenaTurn(service, input.duel, identity.owner).catch(() => undefined));
  return privateResponse({ group }, input.action === "submit" ? 202 : 200);
}
