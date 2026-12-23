/**
 * Demo personas. In the demo one sign-in can act as any of them (the "Acting as" switcher); in production the role
 * comes from the identity provider's groups and there is no switcher. All names are fictional.
 */
export type Role = "requester" | "product_owner" | "tech_lead" | "qa" | "developer" | "admin";

export type Persona = { id: string; name: string; role: Role; team: string };

export const ROLE_LABEL: Record<Role, string> = {
  requester: "Business requester",
  product_owner: "Product owner",
  tech_lead: "Tech lead",
  qa: "QA tester",
  developer: "Developer",
  admin: "Platform admin",
};

export const PERSONAS: readonly Persona[] = [
  { id: "priya", name: "Priya Shah", role: "requester", team: "Pricing Ops" },
  { id: "maya", name: "Maya Lopez", role: "requester", team: "Customer Support" },
  { id: "leo", name: "Leo Martins", role: "requester", team: "Operations" },
  { id: "ivy", name: "Ivy Chen", role: "requester", team: "Wholesale Sales" },
  { id: "sam", name: "Sam Rivera", role: "product_owner", team: "Product" },
  { id: "alex", name: "Alex Chen", role: "tech_lead", team: "Engineering" },
  { id: "taylor", name: "Taylor Brooks", role: "qa", team: "Quality" },
  { id: "dana", name: "Dana Okafor", role: "developer", team: "Engineering" },
  { id: "morgan", name: "Morgan Hale", role: "admin", team: "Platform" },
] as const;

export const DEFAULT_PERSONA_ID = "priya";
export const PERSONA_COOKIE = "cda_persona";

/** Exact match only (no default), for links that name a person. */
export function findPersona(id: string | undefined | null): Persona | undefined {
  return PERSONAS.find((p) => p.id === id);
}

export function personaById(id: string | undefined | null): Persona {
  return PERSONAS.find((p) => p.id === id) ?? PERSONAS.find((p) => p.id === DEFAULT_PERSONA_ID)!;
}

export function personaForRole(role: Role): Persona {
  return PERSONAS.find((p) => p.role === role)!;
}

/** Who owns a stage for this request: the actual requester for requester stages, else the role's persona. */
export function ownerOf(role: Role, requesterName: string): Persona {
  // A customer (feedback) or the board isn't a console user: the product owner acts for them.
  if (role === "requester") return PERSONAS.find((p) => p.name === requesterName) ?? personaForRole("product_owner");
  return personaForRole(role);
}

/** How the actor appears in timelines, the audit log and GitHub comments. */
export function actorLabel(p: Persona): string {
  return `${p.name} (${ROLE_LABEL[p.role]})`;
}
