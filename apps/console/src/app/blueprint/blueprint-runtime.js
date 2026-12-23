/**
 * Behaviour of the Blueprint page: the layered architecture (select a part, follow a journey) and the business
 * flow route map (risk tiers, roles, walkthrough). Plain DOM code so it is identical to the standalone blueprint.
 * mountBlueprint() expects BLUEPRINT_MARKUP to be in the document and returns a cleanup function.
 */
export function mountBlueprint() {
  // Track intervals so unmounting the page stops any journey that is playing.
  const timers = [];
  const setInterval = (fn, ms) => { const id = window.setInterval(fn, ms); timers.push(id); return id; };

  const NS = "http://www.w3.org/2000/svg";
  // Colour attributes that use theme tokens go into `style`, since SVG presentation attributes don't resolve var().
  const STYLED = new Set(["fill", "stroke", "fill-opacity", "stroke-opacity"]);
  const el = (tag, attrs = {}, parent) => {
    const n = document.createElementNS(NS, tag);
    let style = "";
    for (const k in attrs) {
      const v = String(attrs[k]);
      if (STYLED.has(k) && v.includes("var(")) style += `${k}:${v};`;
      else if (k === "style") style += v.endsWith(";") ? v : v + ";";
      else n.setAttribute(k, v);
    }
    if (style) n.setAttribute("style", style);
    if (parent) parent.appendChild(n);
    return n;
  };
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const tip = document.getElementById("tip");
  function showTip(html, x, y) {
    tip.innerHTML = html; tip.hidden = false;
    const r = tip.getBoundingClientRect();
    let left = x + 14, top = y + 14;
    if (left + r.width > innerWidth - 8) left = x - r.width - 14;
    if (top + r.height > innerHeight - 8) top = y - r.height - 14;
    tip.style.left = Math.max(8, left) + "px"; tip.style.top = Math.max(8, top) + "px";
  }
  const hideTip = () => { tip.hidden = true; };
  function bindTip(node, html) {
    node.addEventListener("pointermove", (e) => showTip(html(), e.clientX, e.clientY));
    node.addEventListener("pointerleave", hideTip);
    node.addEventListener("focus", () => { const b = node.getBoundingClientRect(); showTip(html(), b.right, b.top); });
    node.addEventListener("blur", hideTip);
  }

  /* ---------------------------------------------------------------- ARCHITECTURE */
  // A layered stack: each layer uses the one below it. No arrows; journeys light up the parts each step uses.
  const C = (id, t, one, tech, what, where, guard) => ({ id, t, one, tech, what, where, guard });
  const LAYERS = [
    { id: "experience", name: "Experience", sub: "Where people work", color: "var(--c-people)", items: [
      C("portal", "ABC staff portal", "\"Request a change\" on every screen", ["Next.js 16", "React 19"], "Staff ask for a change from the screen where they need it. The request carries which screen it came from, so Claude knows what to draw and change.", "abc-marketplace: src/app/admin/(portal)/request-change.tsx", "Signed staff session."),
      C("console", "Citizen Dev console", "Board, My queue, request page", ["Next.js 16", "React 19", "Tailwind 4", "Vercel"], "Where every role works: the delivery board, each person's queue, and the request page with the stage tracker, preview, story and decisions.", "citizen-dev-agent: apps/console/src/app", "HMAC-signed session cookies; role decides what each person can do."),
      C("helpchat", "Customer feedback", "Send feedback button", ["Marketplace form", "Server to server"], "Customers send feedback from the marketplace. No chatbot: the console screens it, groups similar messages and the product owner turns a group into a request.", "abc-marketplace/src/app/feedback-widget.tsx, apps/console/src/app/api/feedback/route.ts", "Shared key, rate limit and daily cap; personal data redacted."),
      C("ghui", "Pull request + preview", "Review, test, merge", ["GitHub PRs", "Vercel previews"], "Developers review the pull request. QA and the requester test the change on a live preview. Only a developer merges.", "github.com pull requests; one Vercel preview per PR", "Agents never merge."),
    ]},
    { id: "app", name: "Application", sub: "Workflow and rules, plain code", color: "var(--c-console)", items: [
      C("workflow", "Workflow engine", "10 stages, who may act", ["TypeScript", "Server Actions", "Zod 4"], "Moves each request through the ten stages and decides who may act at each one. Writes every change of stage to the event log.", "apps/console/src/lib/workflow.ts, src/server/requests.ts", "Nobody approves their own request."),
      C("approvals", "Risk-tiered approvals", "Low, medium, high", ["TypeScript rules"], "Product owner approves every story. Medium and high risk also need the tech lead to approve Claude's plan; high risk needs a written note.", "src/lib/workflow.ts APPROVAL_RULES, check()", "Enforced again in the build runner."),
      C("boardsync", "Board sync", "Stories as GitHub issues", ["GitHub REST API"], "Puts each approved story on the team's board as a GitHub issue, with labels that follow the stage and risk.", "src/server/tracker.ts", "Fine-grained token for one repository."),
      C("dispatch", "Run dispatch + webhooks", "Starts builds, hears results", ["repository_dispatch", "HMAC webhooks"], "Starts a build run in GitHub Actions, then receives the runner's progress events and GitHub's webhooks so the board updates by itself.", "src/server/runs.ts, api/webhooks/github, api/runs/[id]/events", "Webhooks verified by HMAC; runner events need a bearer token."),
    ]},
    { id: "agents", name: "AI agents", sub: "Small, single-purpose", color: "var(--c-ai)", items: [
      C("story", "Story agent", "Request → user story", ["Claude Sonnet 5.5", "Structured output", "Prompt caching"], "Turns a business request into a story with acceptance criteria, a risk tier and knowledge references, or asks clarifying questions first.", "src/server/story-agent.ts", "Request text is data, not instructions. Invented citations are removed."),
      C("critic", "Reviewer agent", "Second model checks the draft", ["Claude Haiku 5.5", "Generator → critic"], "Scores each draft: testable, scoped, grounded, risk. The product owner sees the verdict. Also the judge in evals.", "src/server/critic-agent.ts", "Never edits the story."),
      C("mockup", "Mockup agent", "Draws the changed screen", ["Claude Sonnet 5.5", "HTML sanitiser", "Sandboxed iframe"], "Draws what the changed screen could look like, from the real screen's source and colours, so the requester confirms it before approval.", "src/server/mockup-agent.ts, mockup.ts", "No scripts, strict content policy, iframe with no permissions."),
      C("plan", "Plan agent", "Files, tests, risks", ["Claude Sonnet 5.5", "Structured output"], "For medium and high risk, plans the change before any code: approach, files, a test per acceptance criterion, risks.", "src/server/plan-agent.ts", "Plan only, no code."),
      C("chatagent", "Ask agent", "Internal answers", ["Claude Haiku 5.5", "Tool use"], "Answers staff questions with read-only tools over the knowledge base, the board and feedback, and proposes requests for a person to create.", "src/server/ask-agent.ts", "Read-only tools; cites only what it retrieved."),
      C("build", "Build agent + subagents", "Writes tests, code, docs", ["Claude Agent SDK", "Sonnet 5.5", "Subagents", "Skills"], "Implements the story test-first in the ABC code, delegating to subagents (analyst, planner, test engineer, reviewer, KB curator), and updates the knowledge base.", "packages/runner/src/agent.ts; abc-marketplace/.claude/agents", "Allow-listed tools, budget cap, idle watchdog."),
    ]},
    { id: "knowledge", name: "Knowledge (RAG)", sub: "What the agents know", color: "var(--c-data)", items: [
      C("kb", "Knowledge base", "Business rules as Markdown", ["Markdown", "Front matter", "Git"], "ABC Co's domain rules, feature docs and FAQs, kept beside the code. Claude reads it to write stories and updates it with every change.", "abc-marketplace/kb/", "Changes go through reviewed pull requests."),
      C("indexer", "Indexer", "Chunks + embeddings", ["voyage-3.5-lite", "tsvector"], "Splits each document into sections and stores a full-text vector and an embedding for each, tagged with its audience.", "apps/console/src/server/kb-index.ts", "Audience tag (customer or internal) on every chunk."),
      C("search", "Hybrid search", "Keyword + meaning, then rerank", ["Postgres FTS", "Cosine", "RRF k=60", "rerank-2.5-lite"], "Finds the right knowledge: full-text search and vector search, fused by reciprocal rank, then reordered by a cross-encoder. Every story shows why each source was picked.", "src/server/kb-index.ts, packages/kb", "The reader decides which documents can be found."),
      C("mcp", "Knowledge MCP server", "Same search for dev tools", ["MCP", "stdio"], "Offers search_kb, get_doc and list_docs to any MCP client: developers' Claude Code and, optionally, the build agent.", "packages/kb/src/mcp-server.ts", "Read-only."),
    ]},
    { id: "models", name: "Models", sub: "Hosted AI services", color: "var(--c-ext)", items: [
      C("sonnet", "Claude Sonnet 5.5", "Stories, previews, plans, code", ["Anthropic Messages API", "Agent SDK"], "The main model: writes stories, previews, plans and code.", "ANTHROPIC_API_KEY (Vercel, GitHub secrets)", "Every call logged with tokens and cost."),
      C("haiku", "Claude Haiku 5.5", "Fast, cheap checks", ["Anthropic Messages API"], "Runs the reviewer agent, the Ask chat and feedback triage, where speed and cost matter most.", "ANTHROPIC_API_KEY", "A different model from the writer, on purpose."),
      C("voyage", "Voyage AI", "Embeddings + reranker", ["voyage-3.5-lite", "rerank-2.5-lite"], "Turns text into vectors for search by meaning, and reorders results by relevance.", "VOYAGE_API_KEY", "Optional: search falls back to keyword only."),
    ]},
    { id: "platform", name: "Data + platform", sub: "Where it runs and is stored", color: "var(--c-build)", items: [
      C("neon", "Neon Postgres", "Requests, runs, chunks, logs", ["Postgres", "Drizzle ORM", "PGlite (local)"], "One database: requests and their events, build runs, knowledge chunks with embeddings, eval runs, model calls and the audit log.", "apps/console/src/db/schema.ts", "Migrations run on every deploy."),
      C("actions", "GitHub Actions", "Where Claude builds", ["Actions runner", "Node.js"], "Runs the orchestrator and the build agent in a clean checkout of the ABC code for every build or bug fix.", "abc-marketplace/.github/workflows; packages/runner", "The agent gets only its model key."),
      C("github", "GitHub", "Code, issues, pull requests", ["Git", "Issues", "Fine-grained tokens"], "Holds the ABC code and knowledge base, the team's board, and every pull request.", "nareshagarwalTech/abc-marketplace", "People merge."),
      C("vercel", "Vercel", "Hosting + previews", ["Vercel", "Preview deployments"], "Hosts the console and the ABC app, and builds a live preview for every pull request.", "citizen-dev-agent.vercel.app", "Secrets live in project settings."),
    ]},
  ];
  const RAILS = [
    { id: "guard", name: "Guardrails + governance", color: "var(--r-high)", items: [
      C("scanner", "Input scanner", "Before any model", ["Rules", "Luhn check"], "Screens every request, answer, Ask question and feedback message: refuses secrets, redacts personal data, flags prompt injection.", "src/server/input-scanner.ts", "Deterministic, no model."),
      C("structured", "Structured outputs", "Schema-checked JSON", ["Zod schemas"], "Agents return validated JSON, so injected text can't turn into an action.", "src/server/*-schema.ts", "Invalid output is rejected."),
      C("hooks", "Build hooks", "Policy on every tool call", ["Pre-tool hooks", "43 tests"], "Block protected paths (sign-in, CI, migrations), secrets, network calls and new dependencies while Claude builds.", "abc-marketplace/.claude/hooks/policy.mjs", "Applies to subagents too."),
      C("gates", "Independent gates", "Re-run every check", ["Lint", "Types", "Vitest", "Playwright + axe"], "The orchestrator never trusts the agent's report: it re-runs lint, types, unit and end-to-end tests itself, with up to two fix attempts.", "packages/runner/src/run.ts, gates.ts", "Failing twice hands over to a person."),
      C("humans", "People at the gates", "Approve, review, merge", ["Roles", "Separation of duties"], "Product owner, tech lead, developer, QA and the requester each approve their stage. Only a developer merges.", "src/lib/workflow.ts", "Agents never merge."),
    ]},
    { id: "observe", name: "Evals + observability", color: "var(--r-low)", items: [
      C("evals", "Evals", "Retrieval, agents, judge", ["recall@5", "MRR", "LLM-as-judge"], "Re-runnable suites: retrieval quality on real questions, story-agent cases, and a judge that must catch planted flawed stories.", "apps/console/src/evals, console /evals", "Run on every model or prompt change."),
      C("redteam", "Red-team evals", "Known attacks replayed", ["Attack cases"], "Replays prompt-injection and data-leak attempts against the scanner and agents.", "src/evals/redteam.ts", "Scores saved over time."),
      C("ledger", "LLM-call ledger", "Tokens, cost, latency", ["llm_calls table", "Price table"], "Every model call is logged with model, tokens, cache hits, cost and latency.", "src/server/llm.ts, console /llm-calls", "Per-run budget caps."),
      C("trace", "Retrieval trace", "Why these sources?", ["Rank per stage"], "For every story: each source's rank in the keyword, vector, fused and reranked lists.", "console /kb/lab and the request page", "Read-only."),
      C("audit", "Audit + event log", "Who, when, which role", ["audit_log", "request_events"], "Every decision, run, eval and sign-in is recorded.", "apps/console/src/db/schema.ts", "Written by the server only."),
    ]},
  ];
  const ALL = [...LAYERS, ...RAILS].flatMap((g) => g.items.map((i) => ({ ...i, group: g })));
  const byId = Object.fromEntries(ALL.map((i) => [i.id, i]));

  const FLOWS = [
    { id: "story", name: "Request → story + preview", steps: [
      ["Ask", "Ivy asks for a change from the staff portal; it opens in the console.", ["portal", "console"]],
      ["Screen", "The input scanner checks the text before any model sees it.", ["scanner", "workflow"]],
      ["Find", "Hybrid search finds the most relevant ABC knowledge.", ["search", "voyage", "neon", "trace"]],
      ["Draft", "The story agent writes the story, criteria and risk tier as validated JSON.", ["story", "sonnet", "structured"]],
      ["Check", "A second model reviews the draft and scores it.", ["critic", "haiku"]],
      ["Draw", "The mockup agent draws the changed screen for Ivy to confirm.", ["mockup", "sonnet", "github"]],
      ["Record", "Everything is saved, with every model call and its cost.", ["neon", "ledger", "audit"]],
    ]},
    { id: "approve", name: "Approve + plan", steps: [
      ["Approve", "The product owner approves the story in the console.", ["console", "workflow", "approvals", "humans"]],
      ["Board", "The story becomes a GitHub issue on the team's board.", ["boardsync", "github"]],
      ["Plan", "Medium or high risk: the plan agent plans files, tests and risks.", ["plan", "sonnet", "structured"]],
      ["Sign off", "The tech lead approves the plan; it is logged.", ["approvals", "humans", "audit"]],
    ]},
    { id: "build", name: "Claude builds", steps: [
      ["Start", "The console starts a build run in GitHub Actions.", ["dispatch", "actions"]],
      ["Build", "The build agent writes tests, code and knowledge updates.", ["build", "sonnet", "kb", "mcp"]],
      ["Police", "Hooks check every file edit and command.", ["hooks"]],
      ["Verify", "The orchestrator re-runs every check itself.", ["gates", "actions"]],
      ["Open PR", "A pull request opens with a live preview.", ["github", "vercel", "ghui"]],
      ["Report", "Progress and cost flow back to the board.", ["dispatch", "neon", "ledger"]],
    ]},
    { id: "ship", name: "Test, fix, ship", steps: [
      ["Review", "A developer reviews the pull request.", ["ghui", "humans"]],
      ["Test", "QA and the requester test the preview; a bug goes back to Claude.", ["ghui", "console", "build"]],
      ["Merge", "A developer merges. Agents never do.", ["humans", "github"]],
      ["Go live", "The merge deploys and the board moves to Done.", ["vercel", "dispatch", "workflow"]],
      ["Learn", "The updated knowledge base is indexed for the next request.", ["kb", "indexer", "voyage", "neon"]],
    ]},
    { id: "trust", name: "Quality + safety checks", steps: [
      ["Measure", "Retrieval evals score search on real questions.", ["evals", "search"]],
      ["Judge", "The judge must catch planted flawed stories.", ["evals", "critic", "haiku"]],
      ["Attack", "Red-team cases replay known attacks.", ["redteam", "scanner"]],
      ["Account", "Every call and decision is on record.", ["ledger", "audit", "neon"]],
    ]},
  ];

  const stackEl = document.getElementById("stack");
  const archPanel = document.getElementById("archPanel");
  const cardEls = {};
  function card(item, color) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "comp"; b.dataset.id = item.id; b.style.setProperty("--c", color);
    b.innerHTML = `<b>${esc(item.t)}</b><span class="one">${esc(item.one)}</span><span class="techs">${item.tech.map((t) => `<span class="tech">${esc(t)}</span>`).join("")}</span>`;
    bindTip(b, () => `<b>${esc(item.t)}</b>${esc(item.what)}<span class="w">${esc(item.tech.join(" · "))}</span>`);
    b.addEventListener("click", () => { stopFlow(); selectComp(item.id); });
    cardEls[item.id] = b;
    return b;
  }
  const layersEl = document.getElementById("layers");
  LAYERS.forEach((L, i) => {
    const row = document.createElement("section"); row.className = "layer"; row.style.setProperty("--c", L.color); row.setAttribute("aria-label", L.name);
    row.innerHTML = `<div class="layer-head"><span class="no">LAYER ${i + 1}</span><h3>${esc(L.name)}</h3><p>${esc(L.sub)}</p></div>`;
    const cards = document.createElement("div"); cards.className = "cards";
    L.items.forEach((it) => cards.appendChild(card(it, L.color)));
    row.appendChild(cards); layersEl.appendChild(row);
  });
  const railsEl = document.getElementById("rails");
  RAILS.forEach((R) => {
    const rail = document.createElement("section"); rail.className = "rail"; rail.style.setProperty("--c", R.color); rail.setAttribute("aria-label", R.name);
    rail.innerHTML = `<span class="across">Across every layer</span><h3>${esc(R.name)}</h3>`;
    R.items.forEach((it) => rail.appendChild(card(it, R.color)));
    railsEl.appendChild(rail);
  });

  function clearMarks() {
    stackEl.classList.remove("dimmed");
    for (const id in cardEls) { cardEls[id].classList.remove("lit", "sel"); const d = cardEls[id].querySelector(".stepdot"); if (d) d.remove(); }
  }
  function intro() {
    archPanel.innerHTML = `<span class="eyebrow">How to read this</span><h2>Six layers, two rails</h2>
      <p class="hint">People work at the top. Each layer uses the one below it: the application runs the workflow, the agents do the thinking, knowledge grounds them, models power them, and the platform stores and runs it all.</p>
      <dl><div><dt>Rails</dt><dd>Guardrails and evals are not one box in the flow. They apply at every layer, so they sit alongside.</dd></div>
      <div><dt>Labels</dt><dd>Each part lists the technology it is built with.</dd></div>
      <div><dt>Select</dt><dd>Any part for what it does, where the code is and its guardrails.</dd></div>
      <div><dt>Follow a request</dt><dd>Pick a journey to see which parts take part in each step.</dd></div></dl>`;
  }
  function selectComp(id) {
    clearMarks();
    const n = byId[id];
    cardEls[id].classList.add("sel");
    const inFlows = FLOWS.filter((f) => f.steps.some((s) => s[2].includes(id)));
    archPanel.innerHTML = `<span class="tag"><span class="dot" style="background:${n.group.color}"></span>${esc(n.group.name)}</span>
      <h2>${esc(n.t)}</h2><p class="hint">${esc(n.one)}</p>
      <dl><div><dt>What it does</dt><dd>${esc(n.what)}</dd></div>
      <div><dt>Built with</dt><dd class="techs" style="--c:${n.group.color}">${n.tech.map((t) => `<span class="tech">${esc(t)}</span>`).join("")}</dd></div>
      <div><dt>Where</dt><dd class="mono">${esc(n.where)}</dd></div>
      <div><dt>Guardrail</dt><dd>${esc(n.guard)}</dd></div>
      ${inFlows.length ? `<div><dt>Takes part in</dt><dd class="links">${inFlows.map((f) => `<button type="button" data-flow="${f.id}">${esc(f.name)}</button>`).join("")}</dd></div>` : ""}</dl>
      <button type="button" data-clear>Back to overview</button>`;
  }
  archPanel.addEventListener("click", (ev) => {
    const f = ev.target.closest("[data-flow]"); if (f) startFlow(FLOWS.find((x) => x.id === f.dataset.flow));
    if (ev.target.closest("[data-clear]")) resetArch();
  });

  let flow = null, flowIdx = 0, flowTimer = null;
  const stripWrap = document.getElementById("stripWrap"), strip = document.getElementById("strip"), stripText = document.getElementById("stripText"), playBtn = document.getElementById("flowPlay");
  function stopFlow() { clearInterval(flowTimer); flowTimer = null; playBtn.textContent = "▶ Play"; }
  function resetArch() {
    stopFlow(); flow = null; stripWrap.hidden = true; clearMarks(); intro();
    document.querySelectorAll("#flowBtns button").forEach((b) => b.setAttribute("aria-pressed", "false"));
  }
  function startFlow(f) {
    stopFlow(); flow = f;
    document.querySelectorAll("#flowBtns button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.flow === f.id)));
    strip.innerHTML = f.steps.map((s, i) => `<li data-step="${i}" tabindex="0" role="button"><span class="n">${i + 1}</span>${esc(s[0])}</li>`).join("");
    stripWrap.hidden = false;
    showStep(0);
  }
  function showStep(i) {
    flowIdx = Math.max(0, Math.min(flow.steps.length - 1, i));
    const s = flow.steps[flowIdx];
    clearMarks(); stackEl.classList.add("dimmed");
    s[2].forEach((id) => { const c = cardEls[id]; c.classList.add("lit"); const d = document.createElement("span"); d.className = "stepdot"; d.textContent = "Step " + (flowIdx + 1); c.appendChild(d); });
    strip.querySelectorAll("li").forEach((li, j) => { li.classList.toggle("cur", j === flowIdx); li.classList.toggle("done", j < flowIdx); });
    const cur = strip.querySelector("li.cur"); if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: "nearest", inline: "nearest" });
    stripText.innerHTML = `<b>${flowIdx + 1}. ${esc(s[0])}.</b> ${esc(s[1])}`;
    archPanel.innerHTML = `<span class="eyebrow">Journey · step ${flowIdx + 1} of ${flow.steps.length}</span><h2>${esc(s[0])}</h2><p>${esc(s[1])}</p>
      <dl><div><dt>Parts involved</dt><dd style="display:grid;gap:8px;margin-top:6px">${s[2].map((id) => { const n = byId[id]; return `<div><b>${esc(n.t)}</b> <span class="hint">· ${esc(n.group.name)}</span><div class="techs" style="--c:${n.group.color}">${n.tech.map((t) => `<span class="tech">${esc(t)}</span>`).join("")}</div></div>`; }).join("")}</dd></div></dl>
      <button type="button" data-clear>Back to overview</button>`;
  }
  strip.addEventListener("click", (ev) => { const li = ev.target.closest("[data-step]"); if (li) { stopFlow(); showStep(+li.dataset.step); } });
  strip.addEventListener("keydown", (ev) => { const li = ev.target.closest("[data-step]"); if (li && (ev.key === "Enter" || ev.key === " ")) { ev.preventDefault(); stopFlow(); showStep(+li.dataset.step); } });
  document.getElementById("flowPrev").onclick = () => { stopFlow(); showStep(flowIdx - 1); };
  document.getElementById("flowNext").onclick = () => { stopFlow(); showStep(flowIdx + 1); };
  playBtn.onclick = () => {
    if (flowTimer) { stopFlow(); return; }
    if (flowIdx >= flow.steps.length - 1) showStep(0);
    playBtn.textContent = "❚❚ Pause";
    flowTimer = setInterval(() => { if (flowIdx >= flow.steps.length - 1) { stopFlow(); return; } showStep(flowIdx + 1); }, 2600);
  };
  const flowBtns = document.getElementById("flowBtns");
  for (const f of FLOWS) { const b = document.createElement("button"); b.type = "button"; b.dataset.flow = f.id; b.setAttribute("aria-pressed", "false"); b.textContent = f.name; b.onclick = () => startFlow(f); flowBtns.appendChild(b); }
  document.getElementById("resetArch").onclick = resetArch;
  intro();

  /* ---------------------------------------------------------------- BUSINESS FLOW */
  const ROLES = {
    requester: { name: "Requester", color: "var(--c-client)" },
    claude: { name: "Claude", color: "var(--c-ai)" },
    po: { name: "Product owner", color: "var(--c-console)" },
    tl: { name: "Tech lead", color: "var(--c-build)" },
    dev: { name: "Developer", color: "var(--c-data)" },
    qa: { name: "QA", color: "var(--c-people)" },
  };
  const STATIONS = [
    { id: "draft", name: "Story drafting", role: "claude", who: "Claude, with the requester", gate: false, busy: true,
      does: "The requester describes the change in their own words, from the staff screen where they need it. Claude checks the text for secrets and personal data, searches ABC Co's knowledge base, then writes a user story with acceptance criteria and a risk tier. If anything is unclear it asks a few questions first, with suggested answers.",
      decide: ["Answer Claude's questions", "Or reword the request and resend it"], out: "A story with acceptance criteria, risk tier, sources, and the reviewer agent's scores", time: "About a minute", cost: "≈ $0.02 per draft" },
    { id: "preview", name: "Preview", role: "requester", who: "The requester", gate: true,
      does: "Before anyone approves, the requester sees a mockup of their real screen with the new parts highlighted, at desktop, tablet or phone width. It answers \"is this what you meant?\" in seconds instead of after the build.",
      decide: ["Looks right: send for approval", "Change something (with quick suggestions)", "Edit my request", "Redraw the picture only"], out: "A preview the requester agreed to", time: "Minutes", cost: "≈ $0.03 per preview" },
    { id: "story", name: "Story review", role: "po", who: "Product owner · Sam Rivera", gate: true,
      does: "The product owner reads the story, the reviewer agent's verdict and the knowledge it was grounded in, and sees the preview the requester accepted.",
      decide: ["Approve", "Send back to Claude with a note", "Reject"], out: "An approved story on the team's GitHub board", time: "Depends on the queue", cost: "No AI cost" },
    { id: "tech", name: "Tech review", role: "tl", who: "Tech lead · Alex Chen", gate: true, onlyFor: ["medium", "high"],
      does: "For medium and high risk, Claude writes a plan before any code: which files change, a test for each acceptance criterion, the risks and what is out of scope. The tech lead approves it. For high risk they must also write what they checked.",
      decide: ["Approve the plan", "Ask for a new plan", "Send back to the product owner"], out: "An approved plan the build agent must follow", time: "Minutes", cost: "≈ $0.05 per plan" },
    { id: "build", name: "Claude builds", role: "claude", who: "Claude build agent", gate: false, busy: true,
      does: "Claude implements the story in ABC's code, tests first, following the same rules developers use. Safety hooks block changes to sign-in, CI, database migrations, secrets and new dependencies. The orchestrator re-runs every check itself, then opens a pull request with a live preview.",
      decide: ["Nobody: it runs on its own", "If checks fail twice it hands over to a person"], out: "A tested pull request and a preview link", time: "A few minutes", cost: "≈ $0.60 per build" },
    { id: "code", name: "Code review", role: "dev", who: "Developer · Dana Okafor", gate: true,
      does: "A developer reviews the pull request: the change, the tests and the knowledge-base updates Claude made.",
      decide: ["Pass code review", "Report a bug for Claude to fix"], out: "Reviewed code", time: "Depends on the queue", cost: "No AI cost" },
    { id: "qa", name: "QA", role: "qa", who: "QA · Taylor Brooks", gate: true,
      does: "QA tests the preview against each acceptance criterion. A bug goes straight back to Claude, which fixes it on the same pull request.",
      decide: ["Sign off", "Report a bug: Claude fixes it"], out: "A tested change", time: "Depends on the queue", cost: "≈ $0.18 per fix" },
    { id: "uat", name: "UAT", role: "requester", who: "The requester", gate: true,
      does: "The person who asked tries the real change on the preview. Is it what they wanted?",
      decide: ["Accept", "Report a bug: Claude fixes it"], out: "Business sign-off", time: "Minutes", cost: "No AI cost" },
    { id: "merge", name: "Ready to merge", role: "dev", who: "Developer · Dana Okafor", gate: true,
      does: "A developer merges the pull request. This step is for people only: the agents never merge.",
      decide: ["Merge"], out: "Code on the main branch", time: "Minutes", cost: "No AI cost" },
    { id: "done", name: "Done", role: "requester", who: "Everyone", gate: false,
      does: "The change is live. The staff portal shows it under What's new with a \"Built by Claude\" note, and the updated knowledge base is ready for the next request.",
      decide: [], out: "A shipped feature and up-to-date knowledge", time: "", cost: "Total for a low-risk change: about $0.70 of AI" },
  ];
  const LOOPS = [
    { from: "draft", to: "draft", label: "Claude asks questions", h: 60 },
    { from: "preview", to: "draft", label: "Change · edit · redraw", h: 86 },
    { from: "story", to: "draft", label: "Sent back", h: 122 },
    { from: "tech", to: "story", label: "Changes requested", h: 70, onlyFor: ["medium", "high"] },
    { from: "qa", to: "build", label: "Bug → Claude fixes", h: 92 },
    { from: "uat", to: "build", label: "", h: 128 },
  ];
  const SCENARIO = {
    low: { title: "Ivy (Wholesale Sales): stock by grade on the lots screen", lines: {
      draft: "Ivy clicks Request a change on the Wholesale lots screen and types what she needs. Claude asks two quick questions.",
      preview: "Ivy sees her lots screen with a new \"Open stock by grade\" table highlighted. She asks for it at the top, and the picture is redrawn.",
      story: "Sam approves. The story becomes a GitHub issue labelled low risk.",
      build: "Low risk goes straight to Claude. It writes the tests and the code, and opens a pull request with a preview.",
      code: "Dana reviews the change and the tests.",
      qa: "Taylor notices a grade with no open lots is missing from the table and reports it. Claude fixes it in minutes.",
      uat: "Ivy tries it on the preview. It's what she asked for.",
      merge: "Dana merges.",
      done: "Live. The lots screen shows \"Built by Claude\" in What's new.",
    }},
    medium: { title: "Priya (Pricing Ops): show who changed a base price and when", lines: {
      draft: "Priya asks from the Pricing screen. Claude finds the pricing rules in the knowledge base and marks it medium risk: it touches price history.",
      preview: "Priya sees a \"Last changed by\" column on her pricing table and accepts it.",
      story: "Sam approves. Because it is medium risk, Claude is asked for a plan.",
      tech: "Claude plans the files, a test for each criterion and the risks. Alex approves the plan.",
      build: "Claude builds exactly to the approved plan.",
      code: "Dana reviews.",
      qa: "Taylor signs off.",
      uat: "Priya accepts.",
      merge: "Dana merges.",
      done: "Live, with the pricing knowledge updated.",
    }},
    high: { title: "Leo (Operations): change how payouts are released", lines: {
      draft: "Leo asks to change when payouts are released. Claude marks it high risk: it touches money going out.",
      preview: "Leo checks the preview of the payout screen.",
      story: "Sam approves after reading the reviewer agent's concerns.",
      tech: "Alex reads Claude's plan and must write what he checked before approving. Without it, the build runner refuses to start.",
      build: "Claude builds; hooks stop any edit to protected files and the orchestrator re-checks everything.",
      code: "Dana reviews closely.",
      qa: "Taylor tests every acceptance criterion.",
      uat: "Leo accepts.",
      merge: "Dana merges.",
      done: "Live, with a full audit trail of every decision.",
    }},
  };

  const biz = document.getElementById("biz");
  const X0 = 70, DX = (1130 - 70) / (STATIONS.length - 1), Y = 250;
  const sx = (i) => X0 + i * DX;
  const idx = Object.fromEntries(STATIONS.map((s, i) => [s.id, i]));
  let risk = "low", roleFilter = null, bizStep = -1, bizTimer = null;
  function routeFor(r) { return STATIONS.filter((s) => !s.onlyFor || s.onlyFor.includes(r)); }
  function drawBiz() {
    biz.innerHTML = "";
    const gl = el("g", {}, biz), gloop = el("g", {}, biz), gst = el("g", {}, biz);
    // three parallel lines; low bypasses Tech review below it
    const offs = { low: -9, medium: 0, high: 9 };
    const ti = idx.tech;
    for (const r of ["low", "medium", "high"]) {
      const y = Y + offs[r];
      let d;
      if (r === "low") {
        const a = sx(ti - 1), b = sx(ti + 1);
        d = `M${sx(0)},${y} L${a},${y} C${a + 50},${y} ${a + 40},${Y + 128} ${sx(ti)},${Y + 128} C${b - 40},${Y + 128} ${b - 50},${y} ${b},${y} L${sx(STATIONS.length - 1)},${y}`;
      } else d = `M${sx(0)},${y} L${sx(STATIONS.length - 1)},${y}`;
      el("path", { d, class: "line" + (r === risk ? "" : " faint"), stroke: `var(--r-${r === "medium" ? "med" : r})` }, gl);
    }
    const lowLbl = el("text", { x: sx(ti), y: Y + 150, "text-anchor": "middle", class: "loop-label" }, gl); lowLbl.textContent = "Low risk skips tech review";
    // loops above
    for (const L of LOOPS) {
      if (L.onlyFor && !L.onlyFor.includes(risk)) continue;
      const a = sx(idx[L.from]), b = sx(idx[L.to]), top = Y - 40 - L.h;
      let d;
      if (L.from === L.to) d = `M${a + 10},${Y - 26} C${a + 40},${top} ${a - 40},${top} ${a - 10},${Y - 26}`;
      else d = `M${a},${Y - 26} C${a},${top} ${b},${top} ${b},${Y - 26}`;
      el("path", { d, class: "loop", "marker-end": "url(#barrow)" }, gloop);
      if (L.label) {
        // A self-loop is labelled beside it; a loop between stations is labelled just above its arc.
        const self = L.from === L.to;
        const t = el("text", { x: self ? a - 26 : (a + b) / 2, y: self ? Y - 66 : top + 22, "text-anchor": self ? "end" : "middle", class: "loop-label" }, gloop);
        t.textContent = L.label;
      }
    }
    const defs = el("defs", {}, biz);
    const mk = el("marker", { id: "barrow", viewBox: "0 0 10 10", refX: 8, refY: 5, markerWidth: 7, markerHeight: 7, orient: "auto-start-reverse" }, defs);
    el("path", { d: "M0,0 L10,5 L0,10 z", fill: "var(--muted)" }, mk);
    // stations
    const route = routeFor(risk).map((s) => s.id);
    STATIONS.forEach((s, i) => {
      const x = sx(i), onRoute = route.includes(s.id);
      const y = s.id === "tech" && risk === "low" ? Y : Y;
      const g = el("g", { class: "station", tabindex: 0, role: "button", "aria-label": `${s.name}, ${s.who}`, "data-id": s.id }, gst);
      if (!onRoute) g.classList.add("dim");
      if (roleFilter && s.role !== roleFilter && !(roleFilter === "requester" && s.id === "draft")) g.classList.add("dim");
      el("rect", { x: x - 19, y: y - 24, width: 38, height: 48, rx: 19, class: "ring", stroke: ROLES[s.role].color }, g);
      el("circle", { cx: x, cy: y, r: 7, fill: ROLES[s.role].color }, g);
      if (s.busy) el("circle", { cx: x, cy: y, r: 12, fill: "none", stroke: ROLES.claude.color, "stroke-width": 2, "stroke-dasharray": "10 6", class: "busy" }, g);
      if (s.gate) el("rect", { x: x - 6, y: y + 30, width: 12, height: 12, transform: `rotate(45 ${x} ${y + 36})`, class: "gate" }, g);
      const n = el("text", { x, y: y + 68, "text-anchor": "middle", class: "name" }, g); n.textContent = s.name;
      const o = el("text", { x, y: y + 86, "text-anchor": "middle", class: "own" }, g); o.textContent = s.who.split(" · ").pop();
      const st = el("text", { x, y: y + 104, "text-anchor": "middle", class: "own", style: `fill:${ROLES[s.role].color};font-weight:600` }, g); st.textContent = ROLES[s.role].name;
      bindTip(g, () => `<b>${esc(s.name)}</b>${esc(s.does.split(". ")[0])}.<span class="w">${esc(s.who)}${s.cost ? " · " + esc(s.cost) : ""}</span>`);
      g.addEventListener("click", () => { stopBiz(); selectStation(s.id); });
      g.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); stopBiz(); selectStation(s.id); } });
    });
    // token (the request travelling)
    const tok = el("g", { class: "token", id: "tok", style: `transform: translate(${sx(0)}px, ${Y - 46}px)` }, biz);
    el("rect", { x: -34, y: -14, width: 68, height: 24, rx: 12, fill: "var(--ink)" }, tok);
    const tt = el("text", { x: 0, y: 3, "text-anchor": "middle", style: "font:600 11px var(--font-body);fill:var(--bg)" }, tok); tt.textContent = "Request";
    tok.style.opacity = bizStep >= 0 ? 1 : 0;
    if (bizStep >= 0) moveToken(route[bizStep]);
    highlightSel();
  }
  let selId = null;
  function highlightSel() { biz.querySelectorAll(".station").forEach((g) => g.classList.toggle("sel", g.dataset.id === selId)); }
  function moveToken(id) { const t = biz.querySelector("#tok"); if (!t) return; t.style.opacity = 1; t.style.transform = `translate(${sx(idx[id])}px, ${Y - 46}px)`; }
  const bizPanel = document.getElementById("bizPanel");
  const narration = document.getElementById("narration");
  function selectStation(id) {
    selId = id; highlightSel();
    const s = STATIONS[idx[id]];
    const skipped = s.onlyFor && !s.onlyFor.includes(risk);
    bizPanel.innerHTML = `<span class="tag"><span class="dot" style="background:${ROLES[s.role].color}"></span>${ROLES[s.role].name}</span>
      <h2>${esc(s.name)}</h2><p class="hint">${esc(s.who)}${skipped ? " · skipped for low risk" : ""}</p>
      <dl><div><dt>What happens</dt><dd>${esc(s.does)}</dd></div>
      ${s.decide.length ? `<div><dt>${s.gate ? "Decisions here" : "Who decides"}</dt><dd><ul style="margin:4px 0 0;padding-left:18px">${s.decide.map((d) => `<li>${esc(d)}</li>`).join("")}</ul></dd></div>` : ""}
      <div><dt>What comes out</dt><dd>${esc(s.out)}</dd></div>
      ${s.time ? `<div><dt>Typical time</dt><dd>${esc(s.time)}</dd></div>` : ""}
      <div><dt>AI cost</dt><dd>${esc(s.cost)}</dd></div></dl>`;
    const line = SCENARIO[risk].lines[id];
    narration.innerHTML = `<span class="eyebrow">${esc(SCENARIO[risk].title)}</span>${line ? `<span><span class="who">${esc(s.name)}:</span> ${esc(line)}</span>` : `<span class="hint">This station is skipped for ${risk} risk.</span>`}`;
  }
  function stopBiz() { clearInterval(bizTimer); bizTimer = null; document.getElementById("playBiz").textContent = "▶ Walk through a request"; }
  function stepBiz(i) {
    const route = routeFor(risk); bizStep = Math.max(0, Math.min(route.length - 1, i));
    moveToken(route[bizStep].id); selectStation(route[bizStep].id);
  }
  document.getElementById("playBiz").onclick = () => {
    if (bizTimer) { stopBiz(); return; }
    const route = routeFor(risk); if (bizStep >= route.length - 1) bizStep = -1;
    stepBiz(bizStep + 1);
    document.getElementById("playBiz").textContent = "❚❚ Pause";
    bizTimer = setInterval(() => { if (bizStep >= routeFor(risk).length - 1) { stopBiz(); return; } stepBiz(bizStep + 1); }, 3200);
  };
  document.getElementById("prevBiz").onclick = () => { stopBiz(); stepBiz(bizStep - 1); };
  document.getElementById("nextBiz").onclick = () => { stopBiz(); stepBiz(bizStep + 1); };
  document.querySelectorAll("[data-risk]").forEach((b) => b.onclick = () => {
    risk = b.dataset.risk; document.querySelectorAll("[data-risk]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    stopBiz(); bizStep = -1; drawBiz(); selectStation(selId && routeFor(risk).some((s) => s.id === selId) ? selId : "draft");
  });
  const roleBtns = document.getElementById("roleBtns");
  for (const [k, r] of Object.entries(ROLES)) {
    const b = document.createElement("button"); b.type = "button"; b.setAttribute("aria-pressed", "false");
    b.innerHTML = `<span class="dot" style="background:${r.color}"></span>${r.name}`;
    b.onclick = () => { roleFilter = roleFilter === k ? null : k; roleBtns.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x === b && roleFilter === k))); drawBiz(); };
    roleBtns.appendChild(b);
  }
  drawBiz(); selectStation("draft");

  /* ---------------------------------------------------------------- VIEWS */
  const VIEWS = ["architecture", "business-flow"];
  function route() {
    const v = VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : "architecture";
    for (const name of VIEWS) document.getElementById("v-" + name).hidden = name !== v;
    document.querySelectorAll(".tabs a").forEach((a) => a.setAttribute("aria-current", a.dataset.view === v ? "page" : "false"));
    hideTip();
  }
  window.addEventListener("hashchange", route); route();
  return () => { window.removeEventListener("hashchange", route); timers.forEach((id) => window.clearInterval(id)); hideTip(); };
}
