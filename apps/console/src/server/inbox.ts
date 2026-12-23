import "server-only";
import { cookies } from "next/headers";
import { cache } from "react";
import { getDb } from "@/db/client";
import { getEnv } from "@/lib/env";
import { PERSONA_COOKIE, personaById, type Persona } from "@/lib/personas";
import { SESSION_COOKIE, readSessionValue } from "@/lib/session";
import { inQueue, nextStep } from "@/lib/workflow";
import { groupCounts } from "./feedback";
import { listRequests, subject } from "./requests";

/** The signed-in person's acting persona, or null when signed out (the sign-in page). Once per render. */
export const currentPersona = cache(async (): Promise<Persona | null> => {
  const jar = await cookies();
  const user = await readSessionValue(getEnv().SESSION_SECRET, jar.get(SESSION_COOKIE)?.value);
  return user ? personaById(jar.get(PERSONA_COOKIE)?.value) : null;
});

export type InboxItem = { id: string; key: string | null; title: string; todo: string; since: string };
export type Inbox = { items: InboxItem[]; feedback: number };

/** What is waiting for this persona: requests at a stage they own, plus open feedback groups for the product owner. */
export const inboxFor = cache(async (persona: Persona): Promise<Inbox> => {
  const db = await getDb();
  const [rows, counts] = await Promise.all([listRequests(db), persona.role === "product_owner" ? groupCounts(db) : Promise.resolve(null)]);
  const items = rows
    .filter((r) => inQueue(persona, subject(r)))
    .sort((a, b) => a.updatedAt.getTime() - b.updatedAt.getTime())
    .map((r) => ({ id: r.id, key: r.storyKey, title: r.story?.title ?? r.text.replace(/\s+/g, " ").slice(0, 90), todo: nextStep(subject(r)).todo, since: r.updatedAt.toISOString() }));
  return { items, feedback: counts?.open ?? 0 };
});
