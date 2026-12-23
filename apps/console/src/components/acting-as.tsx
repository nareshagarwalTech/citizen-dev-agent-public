import { cookies } from "next/headers";
import { connection } from "next/server";
import { getEnv } from "@/lib/env";
import { PERSONA_COOKIE, PERSONAS, ROLE_LABEL, personaById } from "@/lib/personas";
import { SESSION_COOKIE, readSessionValue } from "@/lib/session";
import { ActingAsSelect } from "./acting-as-select";

/** Header control: who the signed-in person is acting as. Hidden on the sign-in page. */
export async function ActingAs() {
  await connection();
  const jar = await cookies();
  const user = await readSessionValue(getEnv().SESSION_SECRET, jar.get(SESSION_COOKIE)?.value);
  if (!user) return null;
  const persona = personaById(jar.get(PERSONA_COOKIE)?.value);
  return (
    <ActingAsSelect
      current={persona.id}
      options={PERSONAS.map((p) => ({ id: p.id, name: p.name, role: ROLE_LABEL[p.role], label: `${p.name} · ${ROLE_LABEL[p.role]}` }))}
    />
  );
}
