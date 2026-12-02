import { authClient, isAccountServiceUnavailable, isSameOrigin, privateResponse } from "@/lib/account-server";
import { isWorkspaceParts, maxWorkspaceBytes, uuidPattern } from "@/lib/account-types";
import { bodyFailure, readBoundedJson } from "@/lib/bounded-body";

async function authorize(expected: string | null) {
  const client = await authClient();
  if (!client) return { failure: privateResponse({ message: "同步服务尚未配置。" }, 503) };
  const { data, error } = await client.auth.getUser();
  if (isAccountServiceUnavailable(error)) return { failure: privateResponse({ message: "账户服务暂时不可用。" }, 503) };
  if (!data.user) return { failure: privateResponse({ message: "登录已失效。" }, 401) };
  if (!expected || data.user.id !== expected) return { failure: privateResponse({ message: "当前账户无权访问该工作区。" }, 403) };
  return { client, user: data.user.id };
}

export async function GET(request: Request) {
  const expected = new URL(request.url).searchParams.get("owner");
  const auth = await authorize(expected);
  if (auth.failure) return auth.failure;
  const { data, error } = await auth.client.rpc("read_learning_workspace", { p_expected_user: auth.user });
  return error ? privateResponse({ message: "无法读取云端记录。" }, error.code === "42501" ? 403 : 503) : privateResponse(data);
}

export async function PUT(request: Request) {
  if (!isSameOrigin(request)) return privateResponse({ message: "请在工作台内操作。" }, 403);
  const auth = await authorize(new URL(request.url).searchParams.get("owner"));
  if (auth.failure) return auth.failure;
  let body: { requestId?: unknown; baseRevision?: unknown; parts?: unknown; importHash?: unknown } | null;
  try { body = (await readBoundedJson(request, maxWorkspaceBytes + 1024)).value as typeof body; }
  catch (error) { return bodyFailure(error, "同步格式无效。", "记录超过同步大小限制。"); }
  if (!body || typeof body.requestId !== "string" || !uuidPattern.test(body.requestId) ||
    typeof body.baseRevision !== "number" || !Number.isInteger(body.baseRevision) || body.baseRevision < 0 || body.baseRevision >= 2147483647 || !isWorkspaceParts(body.parts) ||
    (body.importHash !== undefined && (typeof body.importHash !== "string" || !/^[0-9a-f]{64}$/.test(body.importHash)))) {
    return privateResponse({ message: "同步格式无效。" }, 400);
  }

  const { data, error } = await auth.client.rpc("write_learning_workspace", {
    p_expected_user: auth.user, p_base_revision: body.baseRevision, p_request_id: body.requestId,
    p_parts: body.parts, p_import_hash: body.importHash ?? null,
  });
  if (error) return privateResponse({ message: "未能保存云端记录。" }, error.code === "42501" ? 403 : error.code === "22023" ? 400 : 503);
  return privateResponse(data, data.kind === "conflict" ? 409 : 200);
}
