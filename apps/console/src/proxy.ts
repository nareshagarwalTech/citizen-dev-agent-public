import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, readSessionValue } from "./lib/session";

/**
 * Optimistic sign-in check for pages. API routes authenticate themselves (runner bearer token, Jira webhook secret,
 * marketplace feedback key), and every page/action re-checks with requireUser().
 */
export async function proxy(request: NextRequest) {
  const secret = process.env.SESSION_SECRET ?? "example-local-session-secret-change-me-000";
  const session = await readSessionValue(secret, request.cookies.get(SESSION_COOKIE)?.value);
  if (session) return NextResponse.next();
  const login = new URL("/login", request.url);
  login.searchParams.set("next", request.nextUrl.pathname + request.nextUrl.search);
  return NextResponse.redirect(login);
}

export const config = {
  matcher: ["/((?!login|api/|_next/|favicon.ico|icon.svg|apple-icon|app-icon-|manifest.webmanifest).*)"],
};
