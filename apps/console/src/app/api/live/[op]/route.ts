import { cookies } from "next/headers";
import { z } from "zod";
import { getDb } from "@/db/client";
import { currentUser } from "@/lib/auth";
import { PERSONA_COOKIE, personaById } from "@/lib/personas";
import { assertDailyBudget } from "@/server/daily-budget";
import { runLive, type LiveEvent } from "@/server/live";
import { UserError } from "@/server/requests";
import { LIVE_OPS } from "./ops";

// Drafting runs the story, reviewer and mockup agents.
export const maxDuration = 300;

/**
 * POST /api/live/<op>: runs one Claude operation and streams what happens as it happens, one JSON event per line
 * (steps, model output, Ask's answer tokens), ending with `done` or `error`. A plain HTTP stream works on Vercel's
 * functions, which can't hold WebSockets, and needs no extra service.
 */
export async function POST(request: Request, ctx: RouteContext<"/api/live/[op]">) {
  const { op } = await ctx.params;
  const run = LIVE_OPS[op];
  if (!run) return Response.json({ error: "Unknown operation" }, { status: 404 });
  // Same-origin only: the session cookie must not be usable from another site's form.
  const origin = request.headers.get("origin");
  if (origin && new URL(origin).host !== request.headers.get("host")) return Response.json({ error: "Forbidden" }, { status: 403 });
  const user = await currentUser();
  if (!user) return Response.json({ error: "Please sign in again." }, { status: 401 });
  const persona = personaById((await cookies()).get(PERSONA_COOKIE)?.value);
  const form = await request.formData();

  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const send = (event: LiveEvent) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        } catch {
          open = false; // the browser went away; the work still finishes and is saved
        }
      };
      try {
        const result = await runLive(send, async () => {
          // Every live operation runs an agent: check first, so a paused day changes nothing.
          await assertDailyBudget(await getDb());
          return run({ form, user, persona });
        });
        send({ type: "done", ...result });
      } catch (error) {
        send({ type: "error", message: userMessage(error) });
      } finally {
        if (open) controller.close();
      }
    },
  });
  return new Response(body, {
    headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store, no-transform", "x-accel-buffering": "no" },
  });
}

function userMessage(error: unknown): string {
  if (error instanceof UserError) return error.message;
  if (error instanceof z.ZodError) return error.issues[0]?.message ?? "Please check your input.";
  console.error(JSON.stringify({ level: "error", context: "live", message: String(error) }));
  return "Claude couldn't finish just now. Please try again.";
}
