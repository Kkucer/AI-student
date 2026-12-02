import { applicationOrigin, authClient, isAccountServiceUnavailable, isSameOrigin, privateResponse } from "@/lib/account-server";
import { bodyFailure, readBoundedJson } from "@/lib/bounded-body";

export async function GET() {
  const client = await authClient();
  if (!client) return privateResponse({ enabled: false, account: null });
  const { data, error } = await client.auth.getUser();
  if (isAccountServiceUnavailable(error)) return privateResponse({ message: "暂时无法连接账户服务。" }, 503);
  return privateResponse({
    enabled: true,
    account: data.user ? { id: data.user.id, email: data.user.email ?? "" } : null,
  });
}

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return privateResponse({ message: "请在工作台内操作。" }, 403);
  const client = await authClient();
  if (!client) return privateResponse({ message: "账户服务尚未配置。" }, 503);
  let body: { action?: unknown; email?: unknown; password?: unknown } | null;
  try { body = (await readBoundedJson(request, 4096)).value as typeof body; }
  catch (error) { return bodyFailure(error, "账户操作格式无效。"); }
  if (!body || typeof body.action !== "string" || !["login", "register", "logout"].includes(body.action)) {
    return privateResponse({ message: "无法识别账户操作。" }, 400);
  }

  if (body.action === "logout") {
    const { error } = await client.auth.signOut({ scope: "local" });
    if (error) return privateResponse({ message: "退出失败，可以重试。" }, 503);
    return privateResponse({ enabled: true, account: null });
  }

  const email = typeof body.email === "string" ? body.email.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!email || email.length > 254 || password.length < 8 || password.length > 128) {
    return privateResponse({ message: "请填写邮箱和 8 至 128 位密码。" }, 400);
  }
  const result = body.action === "register"
    ? await client.auth.signUp({ email, password, options: { emailRedirectTo: new URL("/auth/confirm", applicationOrigin(request)).href } })
    : await client.auth.signInWithPassword({ email, password });
  if (result.error) {
    if (isAccountServiceUnavailable(result.error)) return privateResponse({ message: "暂时无法连接账户服务，请稍后重试。" }, 503);
    return privateResponse({
      message: body.action === "login" ? "登录失败，请检查邮箱、密码和邮箱验证状态。" : "注册失败，请检查信息后重试。",
    }, 400);
  }
  if (!result.data.session || !result.data.user) {
    return privateResponse({ enabled: true, account: null, message: "请检查邮箱，完成验证后再登录。" });
  }
  return privateResponse({ enabled: true, account: { id: result.data.user.id, email: result.data.user.email ?? "" } });
}
