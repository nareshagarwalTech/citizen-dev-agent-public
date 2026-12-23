import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getEnv } from "./env";
import { PERSONA_COOKIE, personaById, type Persona } from "./personas";
import { SESSION_COOKIE, SESSION_HOURS, constantTimeEqual, createSessionValue, readSessionValue } from "./session";

export async function currentUser(): Promise<{ name: string } | null> {
  return readSessionValue(getEnv().SESSION_SECRET, (await cookies()).get(SESSION_COOKIE)?.value);
}

/** Every page and Server Action that changes state calls this (proxy.ts is only an optimistic check). */
export async function requireUser(): Promise<{ name: string }> {
  const user = await currentUser();
  if (!user) redirect("/login");
  return user;
}

/**
 * The signed-in person plus the persona they are acting as. Demo only: any signed-in user may switch persona.
 * In production the role comes from SSO groups and this cookie is not used.
 */
export async function requireActor(): Promise<{ user: { name: string }; persona: Persona }> {
  const user = await requireUser();
  const persona = personaById((await cookies()).get(PERSONA_COOKIE)?.value);
  return { user, persona };
}

export async function setPersona(id: string): Promise<Persona> {
  const persona = personaById(id);
  (await cookies()).set(PERSONA_COOKIE, persona.id, { httpOnly: true, sameSite: "lax", path: "/", maxAge: SESSION_HOURS * 3600 });
  return persona;
}

export async function signIn(name: string, passcode: string): Promise<boolean> {
  const env = getEnv();
  if (!constantTimeEqual(passcode, env.CONSOLE_PASSCODE)) return false;
  (await cookies()).set(SESSION_COOKIE, await createSessionValue(env.SESSION_SECRET, name), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production" && process.env.CDA_INSECURE_COOKIES !== "1",
    path: "/",
    maxAge: SESSION_HOURS * 3600,
  });
  return true;
}

export async function signOut() {
  (await cookies()).delete(SESSION_COOKIE);
}
