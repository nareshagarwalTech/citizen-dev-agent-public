/**
 * Console session: a passcode exchanged for an HMAC-signed cookie. Web Crypto only, so it works in proxy.ts too.
 * The production design is SSO (OIDC) with roles: requester, product owner, tech lead, tester.
 */
export const SESSION_COOKIE = "cda_session";
export const SESSION_HOURS = 12;

async function hmac(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value));
  return Buffer.from(sig).toString("base64url");
}

/** Cookie value: `<name>|<expiresMs>.<signature>` */
export async function createSessionValue(secret: string, name: string): Promise<string> {
  const payload = `${encodeURIComponent(name)}|${Date.now() + SESSION_HOURS * 3_600_000}`;
  return `${payload}.${await hmac(secret, payload)}`;
}

export async function readSessionValue(secret: string, value: string | undefined): Promise<{ name: string } | null> {
  if (!value) return null;
  const dot = value.lastIndexOf(".");
  if (dot < 0) return null;
  const payload = value.slice(0, dot);
  const expected = await hmac(secret, payload);
  if (!constantTimeEqual(expected, value.slice(dot + 1))) return null;
  const [name, expires] = payload.split("|");
  if (!name || Number(expires) < Date.now()) return null;
  return { name: decodeURIComponent(name) };
}

export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
