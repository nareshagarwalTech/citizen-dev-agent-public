import { ChangeTip } from "@/components/change-tip";
import {
  CircleCheck,
  Cloud,
  Database,
  Gauge,
  HelpCircle,
  Lightbulb,
  Package,
  RotateCcw,
  ShieldAlert,
  Split,
  type LucideIcon,
} from "lucide-react";
import { InfoTip } from "@/components/info-tip";
import { HELP } from "@/lib/metric-help";
import type { TechImpact } from "@/server/plan-schema";
import type { StoryAssessment } from "@/server/story-schema";

const COMPLEXITY: Record<StoryAssessment["complexity"], { label: string; tone: string }> = {
  small: { label: "Small", tone: "border-ok/40 bg-ok/5 text-ok" },
  medium: { label: "Medium", tone: "border-brand/40 bg-brand/5 text-brand" },
  large: { label: "Large", tone: "border-warn/40 bg-warn/5 text-warn" },
  too_large: { label: "Too large", tone: "border-danger/40 bg-danger/5 text-danger" },
};
const CLARITY: Record<StoryAssessment["clarity"], { label: string; tone: string }> = {
  clear: { label: "Clear", tone: "border-ok/40 bg-ok/5 text-ok" },
  somewhat_vague: { label: "A bit vague", tone: "border-warn/40 bg-warn/5 text-warn" },
  vague: { label: "Vague", tone: "border-danger/40 bg-danger/5 text-danger" },
};
const VERDICT: Record<StoryAssessment["verdict"], { icon: LucideIcon; text: string; tone: string }> = {
  ready: { icon: CircleCheck, text: "Good to go as one story.", tone: "text-ok" },
  clarify: { icon: HelpCircle, text: "Needs a few answers before it can be a story.", tone: "text-warn" },
  split: { icon: Split, text: "Too much for one story: Claude suggests splitting it.", tone: "text-danger" },
};

/** Claude's read on the request: size, clarity, whether to split, and tips. Refreshed on every redraft. */
export function AssessmentCard({ a, splitAction }: { a: StoryAssessment; splitAction?: React.ReactNode }) {
  const v = VERDICT[a.verdict];
  return (
    <section className="card space-y-3 text-sm" aria-labelledby="assessment-title" data-testid="assessment">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="assessment-title" className="font-medium">
          Claude&apos;s assessment of the request
        </h2>
        <ChangeTip k="story" />
        <span className="inline-flex items-center gap-1">
          <span className={`pill ${COMPLEXITY[a.complexity].tone}`}>Complexity: {COMPLEXITY[a.complexity].label}</span>
          <InfoTip help={HELP.complexity} why={a.complexityReason} />
        </span>
        <span className="inline-flex items-center gap-1">
          <span className={`pill ${CLARITY[a.clarity].tone}`}>Clarity: {CLARITY[a.clarity].label}</span>
          <InfoTip help={HELP.clarity} why={a.clarityReason} />
        </span>
      </div>
      <p className={`flex items-center gap-2 font-medium ${v.tone}`}>
        <v.icon size={16} aria-hidden="true" /> {v.text}
        <InfoTip help={HELP.verdict} />
      </p>
      <dl className="grid gap-2 sm:grid-cols-2">
        <div>
          <dt className="text-xs font-medium text-muted">Why this size</dt>
          <dd>{a.complexityReason}</dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-muted">Clarity</dt>
          <dd>{a.clarityReason}</dd>
        </div>
      </dl>
      {a.verdict === "split" && a.suggestedSplit.length ? (
        <div className="space-y-2 rounded-md border border-line p-3">
          <p className="font-medium">Suggested smaller stories, in delivery order</p>
          <ol className="list-decimal space-y-1 pl-5">
            {a.suggestedSplit.map((p) => (
              <li key={p.title}>
                <span className="font-medium">{p.title}</span> <span className="text-muted">- {p.request}</span>
              </li>
            ))}
          </ol>
          {splitAction}
        </div>
      ) : null}
      {a.suggestions.length ? (
        <div>
          <p className="flex items-center gap-1.5 text-xs font-medium text-muted">
            <Lightbulb size={13} aria-hidden="true" /> Tips to make the request better
          </p>
          <ul className="mt-1 list-disc pl-5">
            {a.suggestions.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

const AREA_LABEL: Record<TechImpact["areas"][number]["area"], string> = {
  frontend: "Frontend (screens)",
  backend_api: "Backend / API",
  database: "Database",
  infrastructure: "Infrastructure",
  security_auth: "Security / auth",
  integrations: "Integrations",
  background_jobs: "Background jobs",
  tests_ci: "Tests / CI",
  docs_kb: "Docs / knowledge base",
};

function Flag({ icon: Icon, label, f }: { icon: LucideIcon; label: string; f: TechImpact["infrastructure"] }) {
  return (
    <div className={`rounded-md border p-2.5 ${f.changed ? "border-warn/50 bg-warn/5" : "border-line"}`}>
      <p className="flex items-center gap-1.5 font-medium">
        <Icon size={15} className={f.changed ? "text-warn" : "text-muted"} aria-hidden="true" />
        {label}: <span className={f.changed ? "text-warn" : "text-ok"}>{f.changed ? "Yes" : "No"}</span>
      </p>
      <p className="mt-1 text-muted">{f.detail}</p>
    </div>
  );
}

/** Every technical aspect of the plan in one place: areas, infra, security, data, dependencies, effort, rollback. */
export function ImpactSection({ i }: { i: TechImpact }) {
  const tone = i.complexity === "high" ? "text-danger" : i.complexity === "medium" ? "text-warn" : "text-ok";
  return (
    <section className="space-y-3" aria-labelledby="impact-title" data-testid="tech-impact">
      <h3 id="impact-title" className="font-medium">
        Technical impact
      </h3>
      <div className="grid gap-2 sm:grid-cols-3">
        <Flag icon={Cloud} label="Infrastructure change" f={i.infrastructure} />
        <Flag icon={ShieldAlert} label="Security change" f={i.security} />
        <Flag icon={Database} label="Data / database change" f={i.data} />
      </div>
      <div>
        <p className="mb-1 text-xs font-medium text-muted">Areas of code</p>
        <ul className="space-y-1">
          {i.areas.map((a) => (
            <li key={`${a.area}-${a.what}`}>
              <span className="pill mr-1.5">{AREA_LABEL[a.area]}</span>
              {a.what}
            </li>
          ))}
        </ul>
      </div>
      <dl className="grid gap-2 sm:grid-cols-3">
        <div>
          <dt className="flex items-center gap-1 text-xs font-medium text-muted">
            <Gauge size={13} aria-hidden="true" /> Complexity
          </dt>
          <dd>
            <span className={`font-medium capitalize ${tone}`}>{i.complexity}</span> - {i.complexityReason}
          </dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-muted">Effort</dt>
          <dd>{i.effort}</dd>
        </div>
        <div>
          <dt className="flex items-center gap-1 text-xs font-medium text-muted">
            <RotateCcw size={13} aria-hidden="true" /> Rollback
          </dt>
          <dd>{i.rollback}</dd>
        </div>
      </dl>
      <div>
        <p className="flex items-center gap-1 text-xs font-medium text-muted">
          <Package size={13} aria-hidden="true" /> New dependencies
        </p>
        <p>{i.dependencies.length ? i.dependencies.join("; ") : "None"}</p>
      </div>
      <div className="rounded-md border border-brand/30 bg-brand/5 p-3">
        <p className="font-medium">What the tech lead should check</p>
        <ul className="mt-1 list-disc pl-5">
          {i.reviewChecklist.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
      </div>
    </section>
  );
}
