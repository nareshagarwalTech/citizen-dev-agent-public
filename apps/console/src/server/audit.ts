import type { Db } from "@/db/client";
import { auditLog } from "@/db/schema";

export async function audit(db: Db, actor: string, action: string, target?: string, detail?: Record<string, unknown>) {
  await db.insert(auditLog).values({ actor, action, target, detail });
}
