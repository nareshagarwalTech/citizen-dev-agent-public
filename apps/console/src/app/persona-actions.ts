"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/db/client";
import { requireUser, setPersona } from "@/lib/auth";
import { actorLabel } from "@/lib/personas";
import { audit } from "@/server/audit";

/** Demo only: switch which persona the signed-in person acts as. Recorded in the audit log. */
export async function switchPersonaAction(formData: FormData): Promise<void> {
  const user = await requireUser();
  const persona = await setPersona(String(formData.get("persona") ?? ""));
  await audit(await getDb(), user.name, "persona.switch", undefined, { actingAs: actorLabel(persona) });
  revalidatePath("/", "layout");
}
