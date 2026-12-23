import { Fold } from "@/components/fold";
import { ChangeTip } from "@/components/change-tip";
import { GENERATED } from "@/lib/scorecards";
import { when } from "@/components/status";
import type { CiFailure, PrFile, ProductionDeploy } from "@/server/github";
import { rerunChecksAction } from "../actions";
import { DecisionForm } from "./forms";

/** Files at or under this many changed lines start open; bigger ones and generated files start closed. */
const OPEN_LIMIT = 200;
/** A pull request with more files than this starts with every file closed: the groups' counts are the overview. */
const OPEN_FILES_LIMIT = 6;

/** What a changed file is, so the diff reads as code, then its tests, then docs, not one long list. */
export function fileKind(path: string): "code" | "tests" | "docs" | "other" | "generated" {
  if (GENERATED.test(path)) return "generated";
  if (/(^|\/)(e2e|tests?|__tests__)\/|\.(test|spec)\.[cm]?[jt]sx?$/.test(path)) return "tests";
  if (/^kb\/|\.mdx?$/.test(path)) return "docs";
  if (/^src\//.test(path)) return "code";
  return "other";
}
const KIND_LABEL = { code: "Code", tests: "Tests", docs: "Docs and knowledge base", other: "Config and other", generated: "Generated" } as const;

/** The pull request's changes, grouped by kind, file by file, so a reviewer reads the code here instead of in GitHub. */
export function DiffView({ files, prUrl }: { files: PrFile[]; prUrl: string }) {
  if (!files.length) return null;
  const groups = (Object.keys(KIND_LABEL) as Array<keyof typeof KIND_LABEL>)
    .map((kind) => ({ kind, files: files.filter((f) => fileKind(f.path) === kind) }))
    .filter((g) => g.files.length);
  const small = files.length <= OPEN_FILES_LIMIT;
  const lines = (fs: PrFile[]) => {
    const add = fs.reduce((n, f) => n + f.additions, 0);
    const del = fs.reduce((n, f) => n + f.deletions, 0);
    return (
      <span className="font-mono tabular-nums">
        <span className="text-ok">+{add}</span> <span className="text-danger">-{del}</span>
      </span>
    );
  };
  return (
    <Fold
      id="diff"
      open
      testId="diff-view"
      label="Changes in this pull request"
      title={
        <>
          The change <span className="font-normal text-muted">· {files.length} files</span> <ChangeTip k="diff" />
        </>
      }
      hint={`${groups.map((g) => `${g.files.length} ${KIND_LABEL[g.kind].toLowerCase()}`).join(" · ")}. ${small ? "" : "Open a file to see its lines."}`}
      aside={
        <a href={`${prUrl}/files`} className="text-brand hover:underline">
          Comment on GitHub
        </a>
      }
    >
      {groups.map((g) => (
        <section key={g.kind} className="space-y-1.5" aria-label={KIND_LABEL[g.kind]} data-kind={g.kind}>
          <h4 className="flex items-center justify-between gap-2 text-xs font-semibold uppercase tracking-wide text-muted">
            <span>
              {KIND_LABEL[g.kind]} · {g.files.length} {g.files.length === 1 ? "file" : "files"}
            </span>
            {lines(g.files)}
          </h4>
          {g.files.map((f) => (
            <FileDiff key={f.path} file={f} generated={g.kind === "generated"} startOpen={small} />
          ))}
        </section>
      ))}
    </Fold>
  );
}

function FileDiff({ file, generated, startOpen }: { file: PrFile; generated: boolean; startOpen: boolean }) {
  const changed = file.additions + file.deletions;
  const open = startOpen && !generated && changed <= OPEN_LIMIT && !!file.patch;
  return (
    <details className="rounded-md border border-line" open={open || undefined}>
      <summary className="flex cursor-pointer flex-wrap items-center gap-2 px-3 py-2">
        <span className="min-w-0 flex-1 truncate font-mono text-xs">{file.path}</span>
        {file.status !== "modified" ? <span className="pill text-xs">{file.status}</span> : null}
        {generated ? <span className="pill text-xs text-muted">generated</span> : null}
        <span className="font-mono text-xs tabular-nums">
          <span className="text-ok">+{file.additions}</span> <span className="text-danger">-{file.deletions}</span>
        </span>
      </summary>
      {file.patch ? (
        <pre className="overflow-x-auto border-t border-line text-xs leading-5">
          {file.patch.split("\n").map((line, i) => (
            <span key={i} className={`block px-3 ${lineClass(line)}`}>
              {line || " "}
            </span>
          ))}
        </pre>
      ) : (
        <p className="border-t border-line px-3 py-2 text-xs text-muted">GitHub shows no text diff for this file (binary, renamed or too large).</p>
      )}
    </details>
  );
}

function lineClass(line: string): string {
  if (line.startsWith("@@")) return "bg-brand/10 text-muted";
  if (line.startsWith("+")) return "bg-ok/10";
  if (line.startsWith("-")) return "bg-danger/10";
  return "";
}

/** Why CI failed, from the failed jobs' own output, and a button to run them again. */
export function CiFailures({ id, failures, canRerun }: { id: string; failures: CiFailure[]; canRerun: boolean }) {
  if (!failures.length) return null;
  return (
    <section role="alert" className="space-y-3 rounded-md border border-danger/50 p-3 text-sm" data-testid="ci-failures">
      <h3 className="font-medium text-danger">Why CI failed</h3>
      {failures.map((f) => (
        <div key={f.url} className="space-y-1">
          <p>
            <span className="font-medium">{f.job}</span>
            <span className="text-muted"> ({f.workflow})</span>
            {f.steps.length ? <span> failed at: {f.steps.join(", ")}</span> : null}.{" "}
            <a href={f.url} className="text-brand hover:underline">
              Full log
            </a>
          </p>
          {f.log.length ? <pre className="max-h-72 overflow-auto rounded border border-line bg-black/5 p-2 text-xs leading-5">{f.log.join("\n")}</pre> : null}
        </div>
      ))}
      <p className="text-xs text-muted">
        A real failure needs a code change: ask Claude to fix it in code review. A flaky one (a timeout, a network blip) passes when run again.
      </p>
      {canRerun ? <DecisionForm id={id} action={rerunChecksAction} label="Re-run the failed checks" pendingLabel="Asking GitHub…" /> : null}
    </section>
  );
}

/** The failed preview build's errors, or how to see them. */
export function PreviewErrors({ url, errors }: { url: string | null; errors: string[] | null }) {
  return (
    <div className="space-y-1 rounded-md border border-danger/50 p-3 text-sm" data-testid="preview-errors">
      <p className="font-medium text-danger">Why the preview build failed</p>
      {errors?.length ? (
        <pre className="max-h-72 overflow-auto rounded border border-line bg-black/5 p-2 text-xs leading-5">{errors.join("\n")}</pre>
      ) : (
        <p className="text-muted">
          Vercel keeps the build log.{url ? " " : ""}
          {url ? (
            <a href={url} className="text-brand hover:underline">
              Open it
            </a>
          ) : null}
          {" "}(the console shows the errors here once it has a Vercel token, VERCEL_TOKEN).
        </p>
      )}
      <p className="text-xs text-muted">Vercel builds again on the next push to the branch: ask Claude to fix it, or push a fix.</p>
    </div>
  );
}

const DEPLOY_TEXT: Record<ProductionDeploy["state"], { text: string; tone: string }> = {
  live: { text: "Live in production", tone: "text-ok" },
  deploying: { text: "Deploying to production…", tone: "text-warn" },
  failed: { text: "The production deploy failed", tone: "text-danger" },
  unknown: { text: "No production deploy reported for the merge commit", tone: "text-muted" },
};

/** Where the merged change is: the production deploy Vercel reports on the merge commit. */
export function ProductionStatus({ deploy }: { deploy: ProductionDeploy | null }) {
  if (!deploy) return <p className="text-sm text-muted">Production deploy: unknown (GitHub can&apos;t be read).</p>;
  if (!deploy.readable)
    return (
      <div className="rounded-md border border-line p-3 text-sm" data-testid="production-deploy">
        <p className="text-muted">
          Production deploy: the console can&apos;t read it yet. Its GitHub token needs &quot;Commit statuses: read&quot; on the repository.{" "}
          <a href={deploy.commitUrl} className="text-brand hover:underline">
            See the deploy on the merge commit ({deploy.sha.slice(0, 7)})
          </a>
        </p>
      </div>
    );
  const t = DEPLOY_TEXT[deploy.state];
  return (
    <div className="rounded-md border border-line p-3 text-sm" data-testid="production-deploy">
      <p>
        <span className={`font-medium ${t.tone}`}>{t.text}</span>
        {deploy.at ? <span className="text-muted"> · {when(new Date(deploy.at))}</span> : null}
        <span className="font-mono text-xs text-muted"> · {deploy.sha.slice(0, 7)}</span>
      </p>
      {deploy.url ? (
        <a href={deploy.url} className="text-brand hover:underline">
          {deploy.state === "failed" ? "Open the deploy log" : "Open the deploy in Vercel"}
        </a>
      ) : null}
      {deploy.state === "failed" ? <p className="mt-1 text-xs text-muted">Production still runs the previous deploy. Fix forward with a new request, or redeploy in Vercel.</p> : null}
    </div>
  );
}
