import { privateResponse } from "@/lib/account-server";
import { testTutorSettings, tutorSettingsFailure } from "@/lib/tutor-credential-server";
import { listModelIds, ModelProviderError } from "@/lib/tutor-provider-server";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try { return await testTutorSettings(request,credential=>listModelIds(credential,undefined,request.signal),true); }
  catch (error) {
    if (error instanceof ModelProviderError) {
      const message=error.code==="authentication" || error.code==="rate-limit" ? error.message :
        "无法获取模型列表。请核对 API 地址，或直接填写模型 ID。";
      return privateResponse({error:message},error.code==="rate-limit" ? 429 : 502);
    }
    return tutorSettingsFailure(error);
  }
}
