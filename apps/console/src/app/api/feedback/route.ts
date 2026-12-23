import { after, connection } from "next/server";
import { getDb } from "@/db/client";
import { getEnv } from "@/lib/env";
import { allowRate } from "@/lib/rate-limit";
import { constantTimeEqual } from "@/lib/session";
import { audit } from "@/server/audit";
import { feedbackToday, fileFeedback, receiveFeedback } from "@/server/feedback";
import { UserError } from "@/server/requests";

/**
 * Customer feedback from the marketplace server (never from browsers directly): it must carry the shared
 * FEEDBACK_TOKEN. Rate limited per customer and capped per day. Tagging and grouping run after the response,
 * so the customer isn't kept waiting on a model call.
 */
export async function POST(request: Request) {
  await connection();
  const env = getEnv();
  const auth = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!env.FEEDBACK_TOKEN) return Response.json({ error: "Feedback is not enabled." }, { status: 503 });
  if (!constantTimeEqual(auth, env.FEEDBACK_TOKEN)) return Response.json({ error: "Not allowed." }, { status: 401 });

  // The marketplace passes the customer's IP; limit each customer, then everyone together.
  const customer = request.headers.get("x-customer-ip")?.slice(0, 64) || "unknown";
  if (!allowRate(`feedback:${customer}`, 5, 10 * 60_000)) {
    return Response.json({ error: "You've sent a lot of feedback just now. Please try again in a few minutes." }, { status: 429 });
  }
  const body = await request.json().catch(() => null);
  try {
    const db = await getDb();
    if ((await feedbackToday(db)) >= env.FEEDBACK_DAILY_LIMIT) {
      return Response.json({ error: "We can't take more feedback today. Please try again tomorrow." }, { status: 429 });
    }
    const item = await receiveFeedback(db, body ?? {});
    const injection = item.flags.filter((f) => f.kind === "injection");
    if (injection.length) await audit(db, "marketplace", "feedback.flagged", item.id, { rules: injection.map((f) => f.rule) });
    after(async () => {
      try {
        await fileFeedback(db, item);
      } catch (error) {
        console.error(JSON.stringify({ level: "error", context: "feedback.file", message: String(error) }));
      }
    });
    return Response.json({ ok: true });
  } catch (error) {
    if (error instanceof UserError) return Response.json({ error: error.message }, { status: 400 });
    if (error && typeof error === "object" && "issues" in error) return Response.json({ error: "Please write at least a sentence." }, { status: 400 });
    console.error(JSON.stringify({ level: "error", context: "feedback", message: String(error) }));
    return Response.json({ error: "Feedback couldn't be saved right now." }, { status: 502 });
  }
}
