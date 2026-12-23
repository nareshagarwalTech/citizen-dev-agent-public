import { connection } from "next/server";
import { inboxFor, currentPersona } from "@/server/inbox";
import { BellMenu } from "./bell-menu";
import { NavLinks, StaticNavLinks } from "./nav-links";

/** The sidebar menu for the acting persona's role, with counts of what's waiting. Server-rendered into the shell. */
export async function RoleNav() {
  await connection();
  const persona = await currentPersona();
  if (!persona) return <StaticNavLinks />;
  const inbox = await inboxFor(persona);
  return <NavLinks role={persona.role} counts={{ queue: inbox.items.length, feedback: inbox.feedback }} />;
}

/** The notification bell for the acting persona. */
export async function RoleBell({ align }: { align?: "left" | "right" }) {
  await connection();
  const persona = await currentPersona();
  if (!persona) return null;
  return <BellMenu inbox={await inboxFor(persona)} name={persona.name.split(" ")[0]} align={align} />;
}
