import { connection } from "next/server";
import { getDb } from "@/db/client";
import { getEnv } from "@/lib/env";
import { constantTimeEqual } from "@/lib/session";
import { syncFromTracker } from "@/server/tracker-sync";

/**
 * Jira Cloud webhook (issue created/updated): `<console>/api/webhooks/jira?secret=<JIRA_WEBHOOK_SECRET>`.
 * The payload is not trusted: it only triggers a sync, which re-reads the issues from Jira's API.
 */
export async function POST(request: Request) {
  await connection();
  const secret = getEnv().JIRA_WEBHOOK_SECRET;
  const given = new URL(request.url).searchParams.get("secret") ?? "";
  if (!secret || !constantTimeEqual(given, secret)) return Response.json({ error: "unauthorized" }, { status: 401 });
  return Response.json(await syncFromTracker(await getDb()));
}
