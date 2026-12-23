import { createHmac } from "node:crypto";
import { connection } from "next/server";
import { getDb } from "@/db/client";
import { getEnv } from "@/lib/env";
import { constantTimeEqual } from "@/lib/session";
import { syncFromTracker } from "@/server/tracker-sync";

/**
 * GitHub webhook for the app repo (events: Issues, Issue comments). Verified with X-Hub-Signature-256.
 * The payload is not trusted: an `issues` event only triggers a sync, which re-reads issues through the API.
 */
export async function POST(request: Request) {
  await connection();
  const secret = getEnv().GITHUB_WEBHOOK_SECRET;
  const body = await request.text();
  const signature = request.headers.get("x-hub-signature-256") ?? "";
  const expected = secret ? `sha256=${createHmac("sha256", secret).update(body).digest("hex")}` : "";
  if (!secret || !constantTimeEqual(signature, expected)) return Response.json({ error: "unauthorized" }, { status: 401 });

  const event = request.headers.get("x-github-event");
  if (event === "ping") return Response.json({ ok: true });
  if (event !== "issues") return Response.json({ ignored: event });
  return Response.json(await syncFromTracker(await getDb()));
}
