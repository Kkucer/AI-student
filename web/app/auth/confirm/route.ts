import { NextResponse } from "next/server";
import { applicationOrigin, authClient, isAccountServiceUnavailable } from "@/lib/account-server";

export async function GET(request: Request) {
  const source = new URL(request.url);
  const destination = new URL("/settings", applicationOrigin(request));
  const client = await authClient();
  const token = source.searchParams.get("token_hash");
  const code = source.searchParams.get("code");
  const result = client && (token
    ? await client.auth.verifyOtp({ token_hash: token, type: "email" })
    : code ? await client.auth.exchangeCodeForSession(code) : null);
  if ((token || code) && (!client || (result && isAccountServiceUnavailable(result.error)))) {
    destination.searchParams.set("confirmation", "unavailable");
  } else if (!result || result.error) {
    destination.searchParams.set("confirmation", "failed");
  }
  return NextResponse.redirect(destination, { headers: { "Cache-Control": "private, no-store" } });
}
