import { privateResponse } from "@/lib/account-server";
import { testTutorSettings, tutorSettingsFailure } from "@/lib/tutor-credential-server";
import { ModelProviderError, testModelCredential } from "@/lib/tutor-provider-server";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try { return await testTutorSettings(request, testModelCredential); }
  catch (error) {
    if (error instanceof ModelProviderError) {
      const status = error.code === "rate-limit" ? 429 : error.code === "timeout" ? 504
        : error.code === "unavailable" || error.code === "invalid-output" ? 502 : 422;
      return privateResponse({ error: error.message }, status);
    }
    return tutorSettingsFailure(error);
  }
}

