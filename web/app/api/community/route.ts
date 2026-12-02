import { authClient, isSameOrigin, privateResponse } from "@/lib/account-server";
import { uuidPattern } from "@/lib/account-types";
import { groupActions, type GroupResponse } from "@/lib/study-groups";
import { readLimitedBytes } from "@/lib/github-server";

async function authenticate() {
  const client = await authClient();
  if (!client) return { failure: privateResponse({ message: "小组服务尚未配置。" }, 503) };
  const { data, error } = await client.auth.getUser();
  if (!data.user) return { failure: privateResponse({ message: "请先登录后进入学习小组。" }, (error?.status ?? 0) >= 500 ? 503 : 401) };
  return { client, owner: data.user.id };
}

type CommunityClient = NonNullable<Awaited<ReturnType<typeof authenticate>>["client"]>;

function refused(code: string) {
  if (code === "42501") return privateResponse({ message: "当前账号无法访问小组、执行这项操作或使用该邀请码。" }, 403);
  if (code === "23505") return privateResponse({ message: "这条记录已变化或已被处理，请刷新后再试。" }, 409);
  if (code.startsWith("22") || code.startsWith("23")) return privateResponse({ message: "请检查输入的内容、版本或邀请码。" }, 400);
  if (code === "54000") return privateResponse({ message: "小组或该条目的记录数量已达到上限。" }, 409);
  return privateResponse({ message: "暂时无法访问学习小组，请稍后重试。" }, 503);
}

async function read(client: CommunityClient, group: string | null, help?: string) {
  const { data, error } = await client.rpc("read_study_groups", { p_group: group });
  if (error) return refused(error.code);
  const response = data as GroupResponse;
  if (help && response.group && !response.group.help.some(item => item.id === help)) {
    const { data: item, error: itemError } = await client.rpc("read_study_help_item", { p_group: group, p_help: help });
    if (itemError) return refused(itemError.code);
    if (item) response.group.help.push(item);
  }
  return privateResponse(response);
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const group = params.get("group");
  const inbox = params.get("inbox");
  const help = params.get("help");
  if (group && !uuidPattern.test(group)) return refused("22023");
  if (help !== null && (!group || !uuidPattern.test(help))) return refused("22023");
  if (inbox !== null && (params.has("group") || (inbox !== "count" && inbox !== "items"))) return refused("22023");
  const auth = await authenticate();
  if (auth.failure) return auth.failure;
  if (inbox !== null) {
    const { data, error } = await auth.client.rpc("read_study_inbox", { p_include_items: inbox === "items" });
    return error ? refused(error.code) : privateResponse(data);
  }
  return read(auth.client, group, help ?? undefined);
}

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return refused("42501");
  let bytes: Buffer;
  try { bytes = await readLimitedBytes(request, 25000); } catch { return privateResponse({ message: "内容过长。请简化后重试。" }, 413); }
  let value;
  try { value = JSON.parse(bytes.toString("utf8")); } catch { return refused("22023"); }
  if (!value || typeof value.requestId !== "string" || !uuidPattern.test(value.requestId) ||
    (value.group !== null && (typeof value.group !== "string" || !uuidPattern.test(value.group))) ||
    !groupActions.includes(value.action) || !value.input || typeof value.input !== "object" || Array.isArray(value.input)) return refused("22023");
  const auth = await authenticate();
  if (auth.failure) return auth.failure;
  if (value.expectedUser !== undefined && value.expectedUser !== auth.owner) return refused("42501");
  const { data, error } = await auth.client.rpc("write_study_group", {
    p_group: value.group, p_request: value.requestId, p_action: value.action, p_input: value.input,
  });
  if (error) return refused(error.code);
  const help = (value.action === "help-note" || value.action === "accept") && typeof value.input.help === "string" &&
    uuidPattern.test(value.input.help) ? value.input.help : undefined;
  return read(auth.client, data, help);
}
