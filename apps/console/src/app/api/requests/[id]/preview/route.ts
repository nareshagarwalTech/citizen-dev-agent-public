import { connection } from "next/server";
import { getDb } from "@/db/client";
import { currentUser } from "@/lib/auth";
import { previewStatus } from "@/server/live-preview";

/** The request page polls this to show the change running and to load each new version (signed-in users). */
export async function GET(request: Request, ctx: RouteContext<"/api/requests/[id]/preview">) {
  await connection();
  if (!(await currentUser())) return Response.json({ error: "unauthorized" }, { status: 401 });
  const status = await previewStatus(await getDb(), (await ctx.params).id, new URL(request.url).origin);
  return status ? Response.json(status, { headers: { "Cache-Control": "no-store" } }) : Response.json({ error: "not found" }, { status: 404 });
}
