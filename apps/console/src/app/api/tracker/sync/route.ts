import { connection } from "next/server";
import { getDb } from "@/db/client";
import { currentUser } from "@/lib/auth";
import { syncFromTracker } from "@/server/tracker-sync";

/** Poller endpoint for localhost demos (GitHub/Jira webhooks can't reach localhost). */
export async function POST() {
  await connection();
  if (!(await currentUser())) return Response.json({ error: "unauthorized" }, { status: 401 });
  try {
    return Response.json(await syncFromTracker(await getDb()));
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "sync failed" }, { status: 502 });
  }
}
