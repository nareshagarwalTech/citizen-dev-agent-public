/** Every security control in the system, grouped, with the file that implements it. Shown on /security. */
export type Control = { control: string; why: string; where: string };

export const CONTROL_GROUPS: Array<{ group: string; controls: Control[] }> = [
  {
    group: "Prompt injection and untrusted input",
    controls: [
      { control: "Input scanner before any model", why: "Runs on requests, chat, feedback, board issues, and the notes, answers and bug reports people add later. Flags instruction overrides, role switches, privilege changes, safeguard bypasses, exfiltration and hidden characters", where: "apps/console/src/server/input-scanner.ts" },
      { control: "Input is data, not instructions", why: "Requests, feedback and tool results are wrapped as data and the system prompts say so", where: "apps/console/src/server/story-agent.ts, ask-agent.ts, feedback-agent.ts" },
      { control: "Structured outputs only", why: "Agents return schema-validated JSON, so injected text can't become an action", where: "apps/console/src/server/*-schema.ts" },
      { control: "Model-generated HTML contained", why: "Mockups are sanitised (no scripts, handlers, frames, external URLs), get a strict CSP, and render in an iframe sandbox with no permissions", where: "apps/console/src/server/mockup.ts sanitizeMockupHtml()" },
      { control: "Red-team evals", why: "Known attacks re-run on every model or prompt change", where: "apps/console/src/evals/redteam.ts" },
    ],
  },
  {
    group: "Data protection",
    controls: [
      { control: "Personal data redacted", why: "Emails, phones, card numbers and SSN-like ids are removed before the model, the prompt cache and the database", where: "input-scanner.ts redactPii(), server/feedback.ts, server/ask-agent.ts" },
      { control: "Secrets refused", why: "Text containing keys or tokens is rejected and never stored", where: "input-scanner.ts hasSecret()" },
      { control: "Access-controlled retrieval", why: "Customers can only retrieve customer-facing knowledge; checked by a retrieval eval", where: "packages/kb visibleAudiences(), evals/retrieval.ts" },
      { control: "Citations allow-listed", why: "Only sections actually retrieved can be cited; invented references are dropped", where: "ask-agent.ts citedSources(), story-agent.ts" },
      { control: "Minimal public feed", why: "What's new exposes titles and names only, no request text, plans or costs", where: "app/api/shipped/route.ts" },
    ],
  },
  {
    group: "The build agent's limits",
    controls: [
      { control: "Tool allow-list", why: "Only file, search, allow-listed shell, skills and subagents", where: "packages/runner/src/limits.ts" },
      { control: "Pre-tool hooks", why: "Block edits to protected paths (auth, CI, migrations), secrets in code, web tools, download commands and new dependencies", where: "client repo .claude/hooks/policy.mjs (43 tests)" },
      { control: "Least-privilege credentials", why: "The agent gets only its model key; GitHub actions happen in the orchestrator with a fine-grained token", where: "packages/runner/src/agent.ts agentEnv()" },
      { control: "Budget and watchdog", why: "Per-run cost cap and an idle watchdog stop runaway runs", where: "packages/runner/src/agent.ts" },
    ],
  },
  {
    group: "People at the gates",
    controls: [
      { control: "Risk-tiered approvals", why: "Product owner for every story; tech lead approves Claude's plan for medium and high risk; high risk needs a note", where: "apps/console/src/lib/workflow.ts" },
      { control: "Separation of duties", why: "Nobody approves their own request", where: "workflow.ts check()" },
      { control: "High-risk gate in the runner", why: "No plan approval, no build: enforced again outside the console (it blocked GH-19)", where: "packages/runner/src/run.ts" },
      { control: "Independent checks, never merge", why: "The orchestrator re-runs every check; only a developer merges", where: "packages/runner/src/gates.ts" },
    ],
  },
  {
    group: "Identity, audit and abuse",
    controls: [
      { control: "Signed sessions", why: "HMAC-signed cookies; same-site redirects only after sign-in", where: "apps/console/src/lib/session.ts, login/actions.ts" },
      { control: "Audit trail", why: "Every decision, run, eval and sign-in with who, when and in which role", where: "audit_log, request_events tables" },
      { control: "Rate limits and daily cap", why: "The public feedback endpoint can't run up the model bill; it also needs the marketplace's shared key", where: "api/feedback/route.ts, lib/rate-limit.ts" },
      { control: "Signed webhooks and runner callbacks", why: "GitHub webhooks verified by HMAC; runner events need a bearer token", where: "api/webhooks/github, api/runs/[id]/events" },
    ],
  },
];
