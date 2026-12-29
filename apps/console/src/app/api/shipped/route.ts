import { and, desc, eq, isNull } from "drizzle-orm";
import { connection } from "next/server";
import { getDb } from "@/db/client";
import { requests } from "@/db/schema";

/**
 * Read-only feed of what Claude shipped (merged stories), for the client app's "What's new" page.
 * Public by design and deliberately minimal: titles, people (demo personas), dates and modules; no request text,
 * plans, costs or internal notes. A real deployment would put this behind a service token.
 */
export async function GET() {
  await connection();
  const rows = await (await getDb())
    .select()
    .from(requests)
    .where(and(eq(requests.status, "done"), isNull(requests.deletedAt)))
    .orderBy(desc(requests.mergedAt))
    .limit(50);
  return Response.json(
    rows.map((r) => ({
      key: r.storyKey,
      title: r.story?.title ?? r.text.slice(0, 120),
      risk: r.story?.riskTier ?? null,
      modules: r.story?.impactedModules ?? [],
      requestedBy: r.requester,
      approvedBy: r.approvedBy,
      planApprovedBy: r.planApprovedBy,
      mergedAt: r.mergedAt,
      pullRequest: r.prUrl,
    })),
    { headers: { "Cache-Control": "public, max-age=60" } },
  );
}
