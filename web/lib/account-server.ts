import { createServerClient } from "@supabase/ssr";
import { isAuthRetryableFetchError, type AuthError } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";

export async function authClient() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return null;
  const store = await cookies();
  return createServerClient(url, key, {
    cookieOptions: { httpOnly: true, sameSite: "lax", secure: new URL(url).protocol === "https:" && process.env.NODE_ENV === "production" },
    cookies: {
      getAll: () => store.getAll(),
      setAll: entries => entries.forEach(({ name, value, options }) => store.set(name, value, options)),
    },
  });
}

export function privateResponse(body: object, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

export function isAccountServiceUnavailable(error: AuthError | null) {
  return error !== null && (isAuthRetryableFetchError(error) || (error.status ?? 0) >= 500);
}

export function applicationOrigin(request: Request) {
  if (process.env.APP_ORIGIN) return new URL(process.env.APP_ORIGIN).origin;
  const url = new URL(request.url);
  const host = request.headers.get("host");
  // Next can normalize the loopback host in Request.url to "localhost".
  if (host && /^(?:\[[0-9a-f:]+\]|[a-z0-9.-]+)(?::\d{1,5})?$/i.test(host)) url.host = host;
  return url.origin;
}

export function isSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  return origin === applicationOrigin(request) && request.headers.get("content-type")?.split(";")[0] === "application/json";
}
