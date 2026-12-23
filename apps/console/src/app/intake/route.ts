import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/db/client";
import { currentUser } from "@/lib/auth";
import { PERSONA_COOKIE, findPersona } from "@/lib/personas";
import { SESSION_HOURS } from "@/lib/session";
import { audit } from "@/server/audit";

/**
 * Entry point from the client app's "Request a change" button: /intake?as=priya&screen=/admin/pricing&label=Pricing
 * Acts as that person (demo persona) and opens New request with the screen as context. Sign-in is still required;
 * the proxy sends visitors to /login and back here afterwards.
 */
export async function GET(request: NextRequest) {
  const user = await currentUser();
  const url = request.nextUrl;
  if (!user) {
    const login = new URL("/login", url);
    login.searchParams.set("next", url.pathname + url.search);
    return NextResponse.redirect(login);
  }

  const persona = findPersona(url.searchParams.get("as"));
  const screen = url.searchParams.get("screen") ?? "";
  const label = (url.searchParams.get("label") ?? "").slice(0, 60);
  const target = new URL("/requests/new", url);
  // Only a path inside the client app's staff portal is accepted as context.
  if (/^\/admin(\/[a-z0-9-]+)*$/.test(screen)) {
    target.searchParams.set("screen", screen);
    if (label) target.searchParams.set("label", label);
  }
  if (persona) {
    (await cookies()).set(PERSONA_COOKIE, persona.id, { httpOnly: true, sameSite: "lax", path: "/", maxAge: SESSION_HOURS * 3600 });
    await audit(await getDb(), user.name, "intake.from_client_app", undefined, { as: persona.id, screen });
  }
  return NextResponse.redirect(target);
}
