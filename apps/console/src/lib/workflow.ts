import { PERSONAS, type Persona, type Role } from "./personas";

/**
 * The delivery workflow: every stage has an owner role and a gate. Pure functions only, so the rules are unit-tested
 * and the same rules drive the buttons, the server actions and the board.
 */

export const REQUEST_STATUSES = [
  "drafting",
  "questions",
  "preview",
  "story_review",
  "tech_review",
  "ready",
  "building",
  "build_questions",
  "code_review",
  "qa",
  "uat",
  "ready_to_merge",
  "done",
  "escalated",
  "rejected",
  "failed",
  "discarded",
] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];
export type RiskTier = "low" | "medium" | "high";

/** Which gates a story passes, by risk tier. A client changes this table, not the code. */
export const APPROVAL_RULES: Record<RiskTier, { techReview: boolean; planNoteRequired: boolean }> = {
  low: { techReview: false, planNoteRequired: false },
  medium: { techReview: true, planNoteRequired: false },
  high: { techReview: true, planNoteRequired: true },
};

export type Stage = {
  id: string;
  label: string;
  owner: Role | "agent" | null;
  statuses: RequestStatus[];
  /** What happens at this stage and who has to do what, in plain words (shown under each board column). */
  guide: string;
};

const ALL_STAGES: Stage[] = [
  { id: "intake", label: "Story drafting", owner: "requester", statuses: ["drafting", "questions"], guide: "Claude turns the request into a story. If something is unclear, the requester answers Claude's questions." },
  { id: "preview", label: "Preview", owner: "requester", statuses: ["preview"], guide: "The requester checks a picture of the changed screen: looks right, or ask for changes." },
  { id: "story_review", label: "Story review", owner: "product_owner", statuses: ["story_review"], guide: "The product owner reads the story and approves it, sends it back with a question, or rejects it." },
  { id: "tech_review", label: "Tech review", owner: "tech_lead", statuses: ["tech_review"], guide: "Medium and high risk only. The tech lead checks Claude's plan: code areas, infra, security, data, complexity." },
  { id: "build", label: "Claude builds", owner: "agent", statuses: ["ready", "building", "build_questions"], guide: "Claude writes the code and tests and opens a pull request. If something in the story is open, Claude asks first and builds once it's answered." },
  { id: "code_review", label: "Code review", owner: "developer", statuses: ["code_review"], guide: "A developer reads the change here (or in GitHub) and sends it to QA." },
  { id: "qa", label: "QA", owner: "qa", statuses: ["qa"], guide: "QA tests the preview against each acceptance criterion, or reports a bug." },
  { id: "uat", label: "UAT", owner: "requester", statuses: ["uat"], guide: "The requester tries it on the preview and accepts it, or reports a bug." },
  { id: "merge", label: "Ready to merge", owner: "developer", statuses: ["ready_to_merge"], guide: "Everyone signed off. A developer merges the pull request from here." },
  { id: "done", label: "Done", owner: null, statuses: ["done"], guide: "Merged; the console shows the production deploy." },
];

/** Stages this request goes through (tech review only when its risk tier needs it). */
export function stagesFor(risk: RiskTier | undefined): Stage[] {
  return ALL_STAGES.filter((s) => s.id !== "tech_review" || !risk || APPROVAL_RULES[risk].techReview);
}

/** Board columns: every stage, plus one for work that needs a person. */
export const BOARD_COLUMNS: Stage[] = [
  ...ALL_STAGES,
  { id: "attention", label: "Needs a person", owner: null, statuses: ["escalated", "failed"], guide: "Claude stopped. A tech lead reads what happened and retries or takes it over." },
];

export function stageOf(status: RequestStatus): Stage | undefined {
  return BOARD_COLUMNS.find((s) => s.statuses.includes(status));
}

/** Where a story goes once the product owner approves it. */
export function afterStoryApproval(risk: RiskTier): RequestStatus {
  return APPROVAL_RULES[risk].techReview ? "tech_review" : "ready";
}

export type Action =
  | "submit"
  | "answer"
  | "accept_preview"
  | "revise_preview"
  | "redraft"
  | "approve_story"
  | "send_back"
  | "reject"
  | "approve_plan"
  | "request_changes"
  | "retry_build"
  | "answer_build"
  | "pass_code_review"
  | "report_bug"
  | "qa_signoff"
  | "uat_accept"
  | "delete"
  | "restore"
  | "split"
  | "request_signoff"
  | "give_signoff"
  | "request_code_changes"
  | "merge"
  | "rerun_checks";

type Subject = {
  status: RequestStatus;
  requester: string;
  storyKey: string | null;
  hasStory: boolean;
  hasPr: boolean;
  /** The person asked to sign off the plan in tech review, while they haven't answered. */
  signoffPending?: string | null;
  /** Deleted stories keep their status, but nothing can happen to them until someone restores them. */
  deleted?: boolean;
};

/** Who still has to answer a sign-off request, if anyone. */
export const pendingSignoff = (signoff: { to: string; answer?: unknown } | null | undefined): string | null =>
  signoff && !signoff.answer ? signoff.to : null;

/** Who may do what, at which stage. Returns a reason when not allowed, so the UI can say who is needed. */
export function check(persona: Persona, action: Action, r: Subject): { ok: true } | { ok: false; reason: string; needs?: Role } {
  const deny = (reason: string, needs?: Role) => ({ ok: false as const, reason, needs });
  const role = persona.role;
  const at = (...statuses: RequestStatus[]) => statuses.includes(r.status);
  // Customers (feedback) and the board aren't console users: the product owner stands in for them.
  const customer = !PERSONAS.some((p) => p.name === r.requester);
  // Whoever raised the request owns its requester stages, whatever their role (a product owner can raise one too).
  const raiser = persona.name === r.requester;
  const asker: Role = customer ? "product_owner" : "requester";

  if (r.deleted && action !== "restore") return deny("This story was deleted. Restore it first.");

  switch (action) {
    case "submit":
      return { ok: true };
    case "delete":
    case "restore":
      // At any stage: a deleted story can be restored. A build that is still running is checked on the server.
      if (action === "restore" && !r.deleted) return deny("This story isn't deleted.");
      if (raiser || role === "product_owner" || role === "admin") return { ok: true };
      return deny("The person who asked for it, the product owner or the platform admin can do this.", "product_owner");
    case "answer":
      if (!at("questions")) return deny("This request is not waiting for answers.");
      return role === "requester" || role === "product_owner" ? { ok: true } : deny("The requester or product owner answers Claude's questions.", asker);
    case "accept_preview":
    case "revise_preview":
      if (!at("preview")) return deny("There is no preview waiting for a decision.");
      // The person who asked decides whether the preview is what they meant (the product owner for customer requests).
      if (raiser) return { ok: true };
      if (role === "product_owner" && customer) return { ok: true };
      return deny(customer ? "Waiting for the product owner to check the preview for the customer." : "Waiting for the requester to check the preview.", asker);
    case "redraft":
      if (!at("questions", "story_review") && !(at("failed") && !r.storyKey)) return deny("The story can no longer be redrafted.");
      return role === "requester" || role === "product_owner" ? { ok: true } : deny("Only the requester or product owner can redraft.", "product_owner");
    case "approve_story":
    case "send_back":
    case "reject":
      if (!at("story_review") || !r.hasStory) return deny("Only a story in review can be approved, sent back or rejected.");
      if (role !== "product_owner") return deny("Waiting for the product owner.", "product_owner");
      if (action === "approve_story" && persona.name === r.requester) return deny("You can't approve your own request (separation of duties).");
      return { ok: true };
    case "approve_plan":
    case "request_changes":
    case "request_signoff":
      if (!at("tech_review")) return deny("Only a story in tech review has a plan to approve.");
      if (role !== "tech_lead") return deny("Waiting for the tech lead.", "tech_lead");
      if (r.signoffPending && action !== "request_changes") return deny(`Waiting for ${r.signoffPending} to sign off the plan.`);
      return { ok: true };
    case "give_signoff":
      if (!at("tech_review") || !r.signoffPending) return deny("Nobody has been asked to sign off this plan.");
      return persona.name === r.signoffPending ? { ok: true } : deny(`Waiting for ${r.signoffPending} to sign off the plan.`);
    case "request_code_changes":
      if (!at("code_review") || !r.hasPr) return deny("There is no pull request in code review.");
      return role === "developer" ? { ok: true } : deny("Waiting for a developer's code review.", "developer");
    case "answer_build":
      if (!at("build_questions")) return deny("Claude has no open questions on this build.");
      // The person who asked knows the business answer; the product owner answers for customers; the tech lead can too.
      if (raiser || role === "tech_lead" || (role === "product_owner" && customer)) return { ok: true };
      return deny(customer ? "Waiting for the product owner to answer Claude for the customer." : "Waiting for the requester to answer Claude.", asker);
    case "retry_build":
      if (!(at("escalated", "failed") && r.storyKey)) return deny("Only an approved story that stopped can be retried.");
      return role === "tech_lead" || role === "developer" ? { ok: true } : deny("A tech lead or developer decides whether to retry.", "tech_lead");
    case "pass_code_review":
      if (!at("code_review") || !r.hasPr) return deny("There is no pull request in code review.");
      return role === "developer" ? { ok: true } : deny("Waiting for a developer's code review.", "developer");
    case "qa_signoff":
      if (!at("qa")) return deny("This story is not in QA.");
      return role === "qa" ? { ok: true } : deny("Waiting for QA.", "qa");
    case "uat_accept":
      if (!at("uat")) return deny("This story is not in UAT.");
      if (role === "requester" || raiser || (role === "product_owner" && customer)) return { ok: true };
      return deny(customer ? "Waiting for the product owner to accept it for the customer." : "Waiting for the requester to accept it.", asker);
    case "split":
      // Until the product owner approves, nothing exists outside the console (no issue, no code), so it can be replaced.
      if (!at("questions", "preview", "story_review") && !(at("failed") && !r.storyKey)) {
        return deny("Only a story that isn't approved yet can be split.");
      }
      if (role === "product_owner" || raiser) return { ok: true };
      return deny("The requester or the product owner can do this.", "product_owner");
    case "merge":
      if (!at("ready_to_merge") || !r.hasPr) return deny("Only a pull request everyone has signed off (ready to merge) can be merged.");
      return role === "developer" ? { ok: true } : deny("A developer merges the pull request.", "developer");
    case "rerun_checks":
      if (!r.hasPr || !at("code_review", "qa", "uat", "ready_to_merge")) return deny("There is no open pull request to re-check.");
      return role === "developer" || role === "tech_lead" ? { ok: true } : deny("A developer or tech lead re-runs the checks.", "developer");
    case "report_bug":
      if (!r.hasPr || !r.storyKey) return deny("Bugs can be reported once Claude has opened a pull request.");
      if (at("qa")) return role === "qa" ? { ok: true } : deny("QA reports bugs at this stage.", "qa");
      if (at("uat")) return role === "requester" || raiser || (role === "product_owner" && customer) ? { ok: true } : deny("The requester reports bugs in UAT.", asker);
      return deny("Bugs are reported in QA or UAT.");
  }
}

export function can(persona: Persona, action: Action, r: Subject): boolean {
  return check(persona, action, r).ok;
}

/** What lands in a persona's queue: requests whose current stage they own. */
export function inQueue(persona: Persona, r: Subject): boolean {
  if (r.deleted) return false;
  // Someone asked to sign off a plan has it in their queue until they answer; the tech lead waits meanwhile.
  if (r.status === "tech_review" && r.signoffPending) return r.signoffPending === persona.name;
  // Requester stages belong to whoever raised the request, whatever their role.
  if ((r.status === "questions" || r.status === "preview" || r.status === "uat" || r.status === "build_questions") && r.requester === persona.name) return true;
  switch (persona.role) {
    case "requester":
      return (r.status === "questions" || r.status === "preview" || r.status === "uat") && r.requester === persona.name;
    case "product_owner":
      // The product owner answers for requests that came from customer feedback or the board.
      return (
        r.status === "story_review" ||
        ((r.status === "questions" || r.status === "preview" || r.status === "uat" || r.status === "build_questions") && !PERSONAS.some((p) => p.name === r.requester))
      );
    case "tech_lead":
      return r.status === "tech_review" || r.status === "escalated" || (r.status === "failed" && !!r.storyKey);
    case "qa":
      return r.status === "qa";
    case "developer":
      return r.status === "code_review" || r.status === "ready_to_merge";
    case "admin":
      // The platform admin runs the platform, not delivery stages.
      return false;
  }
}

/** The person (first persona with the role) who acts next on a request, and what they need to do, in plain words. */
export type NextStep = { who: string; role: Role | "agent" | null; todo: string };

const TODO: Record<RequestStatus, string> = {
  drafting: "Claude is writing the story",
  questions: "Answer Claude's questions",
  preview: "Check the screen preview",
  story_review: "Approve, send back or reject the story",
  tech_review: "Review Claude's technical plan",
  ready: "Claude is starting the build",
  building: "Claude is building it",
  build_questions: "Answer Claude's questions so it can build",
  code_review: "Review the pull request",
  qa: "Test it against the acceptance criteria",
  uat: "Try it and accept it",
  ready_to_merge: "Merge the pull request",
  done: "Nothing: shipped",
  escalated: "Read what stopped Claude, then retry",
  failed: "Read what failed, then retry",
  rejected: "Nothing: rejected",
  discarded: "Nothing: discarded",
};

export function nextStep(r: Pick<Subject, "status" | "requester" | "signoffPending">): NextStep {
  if (r.status === "tech_review" && r.signoffPending) {
    const p = PERSONAS.find((x) => x.name === r.signoffPending);
    return { who: r.signoffPending, role: p?.role ?? null, todo: "Sign off the plan, or decline with a reason" };
  }
  const byRole = (role: Role): NextStep => ({ who: PERSONAS.find((p) => p.role === role)!.name, role, todo: TODO[r.status] });
  const requesterIsPerson = PERSONAS.some((p) => p.name === r.requester);
  switch (r.status) {
    case "questions":
    case "preview":
      return requesterIsPerson ? { who: r.requester, role: "requester", todo: TODO[r.status] } : byRole("product_owner");
    case "uat":
    case "build_questions":
      return requesterIsPerson ? { who: r.requester, role: "requester", todo: TODO[r.status] } : byRole("product_owner");
    case "story_review":
      return byRole("product_owner");
    case "tech_review":
    case "escalated":
    case "failed":
      return byRole("tech_lead");
    case "code_review":
    case "ready_to_merge":
      return byRole("developer");
    case "qa":
      return byRole("qa");
    case "drafting":
    case "ready":
    case "building":
      return { who: "Claude", role: "agent", todo: TODO[r.status] };
    default:
      return { who: "", role: null, todo: TODO[r.status] };
  }
}

/** The GitHub issue label for each status after the issue exists (it is created at story approval). */
export const STATUS_LABEL: Partial<Record<RequestStatus, string>> = {
  tech_review: "status:tech-review",
  ready: "status:ready-for-agent",
  building: "status:in-progress",
  code_review: "status:in-review",
  qa: "status:qa",
  uat: "status:uat",
  ready_to_merge: "status:ready-to-merge",
};
