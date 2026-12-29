import { StartCards } from "@/components/start-cards";
import { PageHeader } from "@/components/page-header";
import { count, inArray, isNotNull, sql } from "drizzle-orm";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { ArrowRight, Hand, KanbanSquare, MessageCircleQuestion, MessageSquareText, Split, Trash2 } from "lucide-react";
import { STAGE_ICON, StageIcon, StatusIcon } from "@/components/stage-icon";
import { money, RiskPill } from "@/components/status";
import { HELP, helpText, kpiHelp } from "@/lib/metric-help";
import { getDb } from "@/db/client";
import { requestEvents, requests, runs, type RequestRow } from "@/db/schema";
import { requireActor } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import { ROLE_LABEL, type Persona } from "@/lib/personas";
import { duration, stageKpis, type StageKpi, type StageMove } from "@/lib/stage-metrics";
import { BOARD_COLUMNS, inQueue, nextStep } from "@/lib/workflow";
import { listGapGroups } from "@/server/chat-gaps";
import { groupCounts } from "@/server/feedback";
import { listRequests, refreshMerge, subject } from "@/server/requests";
import { ACTIVE_RUN_STATUSES, refreshActionsRun } from "@/server/runs";
import { BoardPoller } from "./board-poller";
import { TrackPrForm } from "./track-pr-form";

export default function BoardPage() {
  return (
    <div className="space-y-6">
      <PageHeader icon={KanbanSquare} section="Work" title="Delivery board">
        Every request, from a business idea to merged code. Highlighted cards are waiting for you.
      </PageHeader>
      <StartCards />
      <Suspense fallback={<p className="text-muted">Loading…</p>}>
        <Board />
      </Suspense>
    </div>
  );
}

async function Board() {
  await connection();
  const { persona } = await requireActor();
  const db = await getDb();
  await refreshInFlight(db);
  const rows = await listRequests(db);
  const openGaps = (await listGapGroups(db)).filter((g) => g.status === "open");
  const feedbackOpen = (await groupCounts(db)).open;
  const [{ buildCost }] = await db.select({ buildCost: sql<number>`coalesce(sum(${runs.costUsd}), 0)::float` }).from(runs);
  // Every request, deleted ones too: deleting a story doesn't take back what it cost.
  const [{ storyCost }] = await db.select({ storyCost: sql<number>`coalesce(sum(${requests.storyCostUsd} + ${requests.planCostUsd}), 0)::float` }).from(requests);
  const [{ deleted }] = await db.select({ deleted: count() }).from(requests).where(isNotNull(requests.deletedAt));
  const moves = (await db
    .select({ requestId: requestEvents.requestId, at: requestEvents.at, toStatus: requestEvents.toStatus })
    .from(requestEvents)
    .where(isNotNull(requestEvents.toStatus))) as StageMove[];
  const kpis = stageKpis(rows, moves, rightNow());
  const { TRACKER, GITHUB_REPO } = getEnv();

  return (
    <>
      {TRACKER === "local" ? (
        <p className="text-xs text-muted">No board connected; stories get local keys.</p>
      ) : (
        <BoardPoller name={TRACKER === "github" ? `GitHub Issues (${GITHUB_REPO})` : "the Jira board"} />
      )}
      {openGaps.length ? (
        <Link
          href="/kb#unanswered"
          className="flex flex-wrap items-center gap-2 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-sm hover:bg-warn/15"
          data-testid="gap-banner"
        >
          <MessageCircleQuestion size={16} className="text-warn" aria-hidden="true" />
          <span>
            <strong>
              {openGaps.length} {openGaps.length === 1 ? "question" : "questions"}
            </strong>{" "}
            Ask couldn&apos;t answer from the knowledge base, most asked: <q>{openGaps[0].question}</q>
          </span>
          <span className="ml-auto inline-flex items-center gap-1 text-brand">
            Review <ArrowRight size={14} aria-hidden="true" />
          </span>
        </Link>
      ) : null}
      {feedbackOpen ? (
        <Link
          href="/feedback"
          className="flex flex-wrap items-center gap-2 rounded-lg border border-brand/30 bg-brand/5 px-3 py-2 text-sm hover:bg-brand/10"
          data-testid="feedback-banner"
        >
          <MessageSquareText size={16} className="text-brand" aria-hidden="true" />
          <span>
            <strong>
              {feedbackOpen} customer feedback {feedbackOpen === 1 ? "theme" : "themes"}
            </strong>{" "}
            waiting for the product owner to decide
          </span>
          <span className="ml-auto inline-flex items-center gap-1 text-brand">
            Review <ArrowRight size={14} aria-hidden="true" />
          </span>
        </Link>
      ) : null}
      <Kpis rows={rows} persona={persona} aiCost={storyCost + buildCost} />
      {/* Phones: stages stack and empty ones are hidden. From md up: columns that scroll sideways. */}
      <div className="flex flex-col gap-3 pb-3 md:flex-row md:overflow-x-auto" role="list" aria-label="Stages">
        {BOARD_COLUMNS.map((col) => {
          const cards = rows.filter((r) => col.statuses.includes(r.status));
          return (
            <section key={col.id} role="listitem" aria-label={col.label} className={`rounded-xl border border-line bg-foreground/[0.02] p-2 md:block md:w-60 md:shrink-0 ${cards.length ? "" : "hidden"}`}>
              <header className="mb-2 space-y-1 px-1">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="flex items-center gap-1.5 text-sm font-medium">
                    <span className="inline-flex size-6 items-center justify-center rounded-md bg-brand/10 text-brand">
                      <StageIcon icon={STAGE_ICON[col.id]} busy={cards.some((c) => BUSY.has(c.status))} size={14} />
                    </span>
                    {col.label}
                  </h2>
                  <span className="pill tabular-nums" aria-label={`${cards.length} requests`}>
                    {cards.length}
                  </span>
                </div>
                <p className="text-[11px] font-medium text-muted">
                  {col.owner === "agent" ? "Done by Claude" : col.owner ? `Owner: ${ROLE_LABEL[col.owner]}` : "\u00a0"}
                </p>
                <p className="hidden text-[11px] leading-snug text-muted md:block" data-testid="stage-guide">
                  {col.guide}
                </p>
                {kpis[col.id] && col.id !== "intake" && col.id !== "done" && col.id !== "attention" ? <StageNumbers k={kpis[col.id]} stage={col.id} /> : null}
              </header>
              <ul className="space-y-2">
                {cards.map((r) => (
                  <li key={r.id}>
                    <Card r={r} mine={inQueue(persona, subject(r))} />
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
      <TrackPrForm />
      {deleted ? (
        <Link href="/deleted" className="inline-flex min-h-11 items-center gap-1.5 text-sm text-muted hover:text-foreground">
          <Trash2 size={15} aria-hidden="true" /> Deleted stories ({deleted})
        </Link>
      ) : null}
    </>
  );
}

const BUSY = new Set(["drafting", "ready", "building"]);


/** The current time (outside components: reading the clock is impure). */
function rightNow(): Date {
  return new Date();
}

/** The time `days` ago, in ms (outside components: reading the clock is impure). */
function daysAgo(days: number): number {
  return new Date().getTime() - days * 86_400_000;
}

/** Time in the current stage, e.g. "just now", "5h in stage", "3d in stage". */
function stageAge(since: Date): string {
  const hours = Math.max(0, Math.round((new Date().getTime() - since.getTime()) / 3_600_000));
  return hours < 1 ? "just now" : `${hours < 48 ? `${hours}h` : `${Math.round(hours / 24)}d`} in stage`;
}

function Card({ r, mine }: { r: RequestRow; mine: boolean }) {
  const next = nextStep(subject(r));
  const a = r.assessment;
  const impact = r.status === "tech_review" ? r.plan?.impact : undefined;
  return (
    <Link
      href={`/requests/${r.id}`}
      className={`card-link block rounded-xl border bg-surface p-3 text-sm shadow-[0_1px_2px_rgb(16_24_40/0.04)] ${mine ? "border-brand ring-2 ring-brand/25" : "border-line"}`}
    >
      <span className="flex flex-wrap items-center gap-1 text-xs text-muted">
        {r.storyKey ? <span className="font-mono">{r.storyKey}</span> : null}
        {r.story ? <RiskPill tier={r.story.riskTier} why={r.story.riskReason} /> : null}
        {r.splitPart ? (
          <span className="pill border-brand/40 text-brand" title={`Part ${r.splitPart.index} of ${r.splitPart.of} of a request that was split: ${r.splitPart.title}`}>
            Part {r.splitPart.index}/{r.splitPart.of}
          </span>
        ) : null}
        {a?.verdict === "split" ? (
          <span className="pill gap-1 border-danger/40 text-danger" title={helpText(HELP.verdict, a.complexityReason)}>
            <Split size={11} aria-hidden="true" /> Split suggested
          </span>
        ) : a?.clarity === "vague" ? (
          <span className="pill border-warn/40 text-warn" title={helpText(HELP.clarity, a.clarityReason)}>
            Vague
          </span>
        ) : null}
        {impact?.infrastructure.changed ? <span className="pill border-warn/40 text-warn" title={`Claude's plan changes infrastructure: ${impact.infrastructure.detail}`}>Infra</span> : null}
        {impact?.security.changed ? <span className="pill border-warn/40 text-warn" title={`Claude's plan touches sign-in or permissions: ${impact.security.detail}`}>Security</span> : null}
        {impact?.data.changed ? <span className="pill border-warn/40 text-warn" title={`Claude's plan changes stored data or the schema: ${impact.data.detail}`}>Data</span> : null}
      </span>
      {/* Before there is a story, the request's first paragraph (notes added by the console come after a blank line). */}
      <span className="mt-1 line-clamp-3 font-medium leading-snug">{r.story?.title ?? r.text.split("\n\n")[0]}</span>
      <span className="mt-1 flex flex-wrap justify-between gap-x-2 text-xs text-muted">
        <span className="truncate">From {r.requester}</span>
        <span className="tabular-nums" title={"Time in this stage: since the request last changed status.\nAI: what Claude has cost on this request so far (drafting the story, the reviewer agent, the mockup and the plan; build runs are counted separately)."}>
          {stageAge(r.updatedAt)} · AI {money(r.storyCostUsd + r.planCostUsd)}
        </span>
      </span>
      <span className="mt-2 block border-t border-line pt-1.5 text-xs">
        <span className={`flex items-start gap-1.5 ${BUSY.has(r.status) ? "text-brand" : mine ? "text-brand" : "text-foreground"}`}>
          <StatusIcon status={r.status} size={12} />
          <span>
            {mine ? (
              <strong className="inline-flex items-center gap-1">
                <Hand size={12} aria-hidden="true" /> You:
              </strong>
            ) : next.who && next.who !== "Claude" ? (
              <strong>{next.who}:</strong>
            ) : null}{" "}
            {next.todo}
            {mine ? <ArrowRight size={12} className="ml-1 inline" aria-hidden="true" /> : null}
          </span>
        </span>
      </span>
    </Link>
  );
}

/** Three lines under each column: is anything stuck, how long this stage usually takes, and is work passing first time. */
function StageNumbers({ k, stage }: { k: StageKpi; stage: string }) {
  const over = k.overTarget > 0;
  const rate = k.passRate === null ? null : Math.round(k.passRate * 100);
  return (
    <dl className="hidden space-y-0.5 rounded-md md:block border border-line bg-surface px-2 py-1.5 text-[11px] leading-snug" data-testid="stage-kpis">
      <div className="flex justify-between gap-2" title={helpText(kpiHelp("waiting", stage))}>
        <dt className="text-muted">Oldest wait</dt>
        <dd className={`tabular-nums ${over ? "font-semibold text-danger" : ""}`}>
          {k.oldestHours === null ? "none" : duration(k.oldestHours)}
          {k.targetHours && k.oldestHours !== null ? <span className="text-muted"> / {duration(k.targetHours)} target</span> : null}
          {over ? <span> · {k.overTarget} late</span> : null}
        </dd>
      </div>
      <div className="flex justify-between gap-2" title={helpText(kpiHelp("usually", stage))}>
        <dt className="text-muted">Usually takes</dt>
        <dd className="tabular-nums">{k.medianHours === null ? "no data yet" : duration(k.medianHours)}</dd>
      </div>
      {k.passLabel ? (
        <div className="flex justify-between gap-2" title={helpText(kpiHelp("passRate", stage))}>
          <dt className="text-muted">{k.passLabel}</dt>
          <dd className={`tabular-nums ${rate !== null && rate < 60 ? "font-semibold text-warn" : ""}`}>
            {rate === null ? "—" : `${rate}%`}
            {k.passSample ? <span className="text-muted"> of {k.passSample}</span> : null}
          </dd>
        </div>
      ) : null}
    </dl>
  );
}

/** Six plain numbers with a line each on what they mean, so anyone can read the board's health at a glance. */
function Kpis({ rows, persona, aiCost }: { rows: RequestRow[]; persona: Persona; aiCost: number }) {
  const closed = new Set(["done", "rejected", "discarded"]);
  const open = rows.filter((r) => !closed.has(r.status));
  const mine = rows.filter((r) => inQueue(persona, subject(r)));
  const withClaude = rows.filter((r) => BUSY.has(r.status));
  const stuck = rows.filter((r) => r.status === "escalated" || r.status === "failed");
  const shipped = rows.filter((r) => r.status === "done");
  const monthAgo = daysAgo(30);
  const shippedRecent = shipped.filter((r) => (r.mergedAt ?? r.updatedAt).getTime() >= monthAgo).length;
  const cycle = shipped.filter((r) => r.mergedAt).map((r) => (r.mergedAt!.getTime() - r.createdAt.getTime()) / 86_400_000);
  const avgDays = cycle.length ? cycle.reduce((a, b) => a + b, 0) / cycle.length : null;

  const tiles: Array<{ label: string; value: string; hint: string; tone?: string; href?: string }> = [
    { label: "Waiting on you", value: String(mine.length), hint: `Requests where ${persona.name.split(" ")[0]} has the next step`, tone: mine.length ? "text-brand" : undefined, href: "/queue" },
    { label: "In progress", value: String(open.length), hint: "Open requests, from drafting to ready to merge" },
    { label: "Claude working", value: String(withClaude.length), hint: "Being drafted or built right now" },
    { label: "Need a person", value: String(stuck.length), hint: "Claude stopped and a tech lead must decide", tone: stuck.length ? "text-danger" : undefined },
    { label: "Shipped (30 days)", value: String(shippedRecent), hint: avgDays === null ? "Merged requests" : `Avg ${avgDays < 1 ? "under a day" : `${avgDays.toFixed(1)} days`} from request to merged` },
    { label: "AI cost so far", value: money(aiCost), hint: "Story, plan and build runs, all requests" },
  ];
  return (
    <section aria-label="Board at a glance" className="grid grid-cols-3 gap-2 lg:grid-cols-6" data-testid="kpis">
      {tiles.map((t) => {
        const body = (
          <>
            <span className="block text-xs font-medium text-muted">{t.label}</span>
            <span className={`block text-2xl font-semibold tabular-nums ${t.tone ?? ""}`}>{t.value}</span>
            <span className="hidden text-[11px] leading-snug text-muted sm:block">{t.hint}</span>
          </>
        );
        return t.href ? (
          <Link key={t.label} href={t.href} className="card-link rounded-lg border border-line bg-surface p-3">
            {body}
          </Link>
        ) : (
          <div key={t.label} className="rounded-lg border border-line bg-surface p-3">
            {body}
          </div>
        );
      })}
    </section>
  );
}

/** Builds in GitHub Actions and merges in GitHub can't call the console, so the board checks them when it loads. */
async function refreshInFlight(db: Awaited<ReturnType<typeof getDb>>) {
  const active = await db.select({ id: runs.id }).from(runs).where(inArray(runs.status, ACTIVE_RUN_STATUSES));
  await Promise.all(active.map((r) => refreshActionsRun(db, r.id).catch(() => undefined)));
  const rows = await listRequests(db);
  await Promise.all(rows.filter((r) => r.prUrl).map((r) => refreshMerge(db, r).catch(() => r)));
}
