import { getDb } from "@/db/client";
import { currentUser } from "@/lib/auth";
import { listThreads, threadMessages } from "@/server/ask-agent";

/** GET /api/ask[?t=<thread>]: the signed-in user's conversations, and one conversation's messages. Read-only. */
export async function GET(request: Request) {
  const user = await currentUser();
  if (!user) return Response.json({ error: "Please sign in again." }, { status: 401 });
  const t = new URL(request.url).searchParams.get("t");
  const threadId = t && /^[0-9a-f-]{36}$/i.test(t) ? t : null;
  const db = await getDb();
  const [threads, messages] = await Promise.all([listThreads(db, user.name), threadId ? threadMessages(db, user.name, threadId) : Promise.resolve([])]);
  return Response.json(
    { threads: threads.map((th) => ({ id: th.id, title: th.title })), messages: messages ?? [], missing: messages === null },
    { headers: { "cache-control": "no-store" } },
  );
}
