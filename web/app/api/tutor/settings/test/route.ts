import { privateResponse } from "@/lib/account-server";
import { testTutorSettings, tutorSettingsFailure } from "@/lib/tutor-credential-server";
import { ModelProviderError, testModelCredential } from "@/lib/tutor-provider-server";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try { return await testTutorSettings(request, credential=>testModelCredential(credential,fetch,request.signal)); }
  catch (error) {
    if (error instanceof ModelProviderError) {
      const status = error.code === "rate-limit" ? 429 : error.code === "timeout" ? 504
        : error.code === "unavailable" || error.code === "invalid-output" ? 502 : 422;
      const message=error.code==="invalid-output" ? "服务商已响应，但测试回复的格式无法用于学习。请检查接口格式，或选择支持 JSON 输出的模型。" :
        error.code==="truncated" ? "服务商已响应，但测试回复被截断。请检查模型的输出限制。" : error.message;
      return privateResponse({ error: message }, status);
    }
    return tutorSettingsFailure(error);
  }
}

