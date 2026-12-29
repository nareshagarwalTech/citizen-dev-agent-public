import { describe, expect, it } from "vitest";
import { personaForRole, type Role } from "./personas";
import { BOARD_COLUMNS, REQUEST_STATUSES, afterStoryApproval, can, check, inQueue, nextStep, stagesFor, type Action, type RequestStatus } from "./workflow";

const as = (role: Role) => personaForRole(role);
const req = (status: RequestStatus, extra: Partial<{ requester: string; storyKey: string | null; hasStory: boolean; hasPr: boolean; deleted: boolean }> = {}) => ({
  status,
  requester: "Priya Shah",
  storyKey: "GH-1",
  hasStory: true,
  hasPr: true,
  ...extra,
});

describe("approval gates by risk", () => {
  it("sends low risk straight to Claude and medium/high to tech review", () => {
    expect(afterStoryApproval("low")).toBe("ready");
    expect(afterStoryApproval("medium")).toBe("tech_review");
    expect(afterStoryApproval("high")).toBe("tech_review");
  });

  it("only shows the tech review stage when the risk needs it", () => {
    expect(stagesFor("low").map((s) => s.id)).not.toContain("tech_review");
    expect(stagesFor("medium").map((s) => s.id)).toContain("tech_review");
    expect(stagesFor("high").map((s) => s.id)).toContain("tech_review");
  });
});

describe("who may do what", () => {
  const cases: Array<[Role, Action, RequestStatus, boolean]> = [
    ["product_owner", "approve_story", "story_review", true],
    ["requester", "approve_story", "story_review", false],
    ["tech_lead", "approve_story", "story_review", false],
    ["product_owner", "approve_story", "questions", false],
    ["tech_lead", "approve_plan", "tech_review", true],
    ["product_owner", "approve_plan", "tech_review", false],
    ["developer", "pass_code_review", "code_review", true],
    ["qa", "pass_code_review", "code_review", false],
    ["qa", "qa_signoff", "qa", true],
    ["requester", "qa_signoff", "qa", false],
    ["requester", "uat_accept", "uat", true],
    ["qa", "uat_accept", "uat", false],
    ["qa", "report_bug", "qa", true],
    ["requester", "report_bug", "uat", true],
    ["requester", "report_bug", "qa", false],
    ["developer", "report_bug", "code_review", false],
    ["tech_lead", "retry_build", "escalated", true],
    ["requester", "retry_build", "escalated", false],
    ["requester", "answer_build", "build_questions", true],
    ["tech_lead", "answer_build", "build_questions", true],
    ["qa", "answer_build", "build_questions", false],
    ["developer", "answer_build", "build_questions", false],
    ["requester", "answer_build", "escalated", false],
    ["requester", "answer", "questions", true],
    ["qa", "answer", "questions", false],
  ];
  it.each(cases)("%s %s at %s → %s", (role, action, status, allowed) => {
    expect(can(as(role), action, req(status))).toBe(allowed);
  });

  it("puts Claude's build questions in the requester's queue (the product owner's for customers)", () => {
    expect(inQueue(as("requester"), req("build_questions"))).toBe(true);
    expect(inQueue(as("product_owner"), req("build_questions", { requester: "Customer via help chat" }))).toBe(true);
    expect(can(as("product_owner"), "answer_build", req("build_questions", { requester: "Customer via help chat" }))).toBe(true);
  });

  it("enforces separation of duties: a product owner can't approve their own request", () => {
    const own = check(as("product_owner"), "approve_story", req("story_review", { requester: "Sam Rivera" }));
    expect(own.ok).toBe(false);
    expect(can(as("product_owner"), "send_back", req("story_review", { requester: "Sam Rivera" }))).toBe(true);
  });

  it("lets only the person who asked accept or revise the preview", () => {
    expect(can(as("requester"), "accept_preview", req("preview"))).toBe(true);
    expect(can(as("requester"), "revise_preview", req("preview"))).toBe(true);
    expect(check(as("product_owner"), "accept_preview", req("preview"))).toMatchObject({ ok: false, needs: "requester" });
    expect(can(as("requester"), "accept_preview", req("preview", { requester: "Someone else" }))).toBe(false);
    expect(can(as("product_owner"), "accept_preview", req("preview", { requester: "Customer via help chat" }))).toBe(true);
    expect(can(as("requester"), "accept_preview", req("story_review"))).toBe(false);
    expect(inQueue(as("requester"), req("preview"))).toBe(true);
  });

  it("lets a product owner who raised the request act as its requester", () => {
    // Sam turns customer feedback into a request (requester: Sam Rivera), so Sam owns its Preview and UAT.
    const mine = { requester: "Sam Rivera" };
    expect(can(as("product_owner"), "accept_preview", req("preview", mine))).toBe(true);
    expect(can(as("product_owner"), "revise_preview", req("preview", mine))).toBe(true);
    expect(can(as("product_owner"), "uat_accept", req("uat", mine))).toBe(true);
    expect(inQueue(as("product_owner"), req("preview", mine))).toBe(true);
    // Someone else's request still waits for them.
    expect(can(as("product_owner"), "accept_preview", req("preview"))).toBe(false);
  });

  it("says who is needed when the persona can't act", () => {
    expect(check(as("requester"), "approve_plan", req("tech_review"))).toMatchObject({ ok: false, needs: "tech_lead" });
    expect(check(as("developer"), "qa_signoff", req("qa"))).toMatchObject({ ok: false, needs: "qa" });
  });

  it("needs a pull request before bugs or code review", () => {
    expect(can(as("qa"), "report_bug", req("qa", { hasPr: false }))).toBe(false);
    expect(can(as("developer"), "pass_code_review", req("code_review", { hasPr: false }))).toBe(false);
  });
});

describe("queues", () => {
  it("puts each stage in its owner's queue", () => {
    expect(inQueue(as("product_owner"), req("story_review"))).toBe(true);
    expect(inQueue(as("tech_lead"), req("tech_review"))).toBe(true);
    expect(inQueue(as("developer"), req("code_review"))).toBe(true);
    expect(inQueue(as("developer"), req("ready_to_merge"))).toBe(true);
    expect(inQueue(as("qa"), req("qa"))).toBe(true);
    expect(inQueue(as("requester"), req("uat"))).toBe(true);
    expect(inQueue(as("requester"), req("story_review"))).toBe(false);
    expect(inQueue(as("requester"), req("uat", { requester: "Someone else" }))).toBe(false);
  });

  it("routes customer requests from the help chat to the product owner", () => {
    expect(inQueue(as("product_owner"), req("questions", { requester: "Customer via help chat" }))).toBe(true);
    expect(inQueue(as("requester"), req("questions", { requester: "Customer via help chat" }))).toBe(false);
    expect(inQueue(as("product_owner"), req("questions"))).toBe(false);
  });
});

describe("deleting, restoring and splitting", () => {
  const leo = { ...as("requester"), name: "Leo Martins" };

  it("lets the person who asked, the product owner or the admin delete at every stage", () => {
    for (const status of REQUEST_STATUSES) {
      for (const who of [as("requester"), as("product_owner"), as("admin")]) expect(can(who, "delete", req(status)), status).toBe(true);
      for (const who of [leo, as("tech_lead"), as("developer"), as("qa")]) expect(can(who, "delete", req(status)), status).toBe(false);
    }
  });

  it("allows nothing but a restore on a deleted story, and keeps it out of every queue", () => {
    const deleted = req("story_review", { deleted: true });
    for (const action of ["approve_story", "reject", "split", "redraft", "delete"] as const) expect(can(as("product_owner"), action, deleted), action).toBe(false);
    expect(can(as("product_owner"), "restore", deleted)).toBe(true);
    expect(can(leo, "restore", deleted)).toBe(false);
    expect(can(as("product_owner"), "restore", req("story_review"))).toBe(false);
    expect(inQueue(as("product_owner"), req("story_review"))).toBe(true);
    expect(inQueue(as("product_owner"), deleted)).toBe(false);
  });

  it("splits only before approval", () => {
    expect(can(as("product_owner"), "split", req("story_review"))).toBe(true);
    expect(can(as("product_owner"), "split", req("failed", { storyKey: null }))).toBe(true);
    for (const status of ["drafting", "tech_review", "building", "qa", "done", "failed"] as const) expect(can(as("product_owner"), "split", req(status))).toBe(false);
  });

  it("keeps discarded requests off the board", () => {
    expect(BOARD_COLUMNS.flatMap((c) => c.statuses)).not.toContain("discarded");
  });
});

describe("next step", () => {
  it("names who acts next and what to do, for every status", () => {
    for (const status of REQUEST_STATUSES) expect(nextStep(req(status)).todo).toBeTruthy();
    expect(nextStep(req("questions"))).toMatchObject({ who: "Priya Shah", role: "requester" });
    expect(nextStep(req("story_review"))).toMatchObject({ who: "Sam Rivera", todo: "Approve, send back or reject the story" });
    expect(nextStep(req("tech_review"))).toMatchObject({ who: "Alex Chen", role: "tech_lead" });
    expect(nextStep(req("building")).who).toBe("Claude");
  });

  it("sends customer requests to the product owner", () => {
    expect(nextStep(req("preview", { requester: "Customer via help chat" }))).toMatchObject({ who: "Sam Rivera" });
  });

  it("explains every board column", () => {
    for (const c of BOARD_COLUMNS) expect(c.guide.length).toBeGreaterThan(10);
  });
});

describe("next step and permissions agree", () => {
  // For every stage a person owns, the persona named as next step must be allowed to act, and the
  // waiting message must name the same role. A help-chat customer isn't a console user: the product owner stands in.
  const actionFor: Partial<Record<RequestStatus, Action>> = {
    questions: "answer",
    preview: "accept_preview",
    story_review: "approve_story",
    tech_review: "approve_plan",
    code_review: "pass_code_review",
    qa: "qa_signoff",
    uat: "uat_accept",
  };
  for (const requester of ["Priya Shah", "Customer via help chat"]) {
    for (const [status, action] of Object.entries(actionFor) as Array<[RequestStatus, Action]>) {
      it(`${status} for ${requester}`, () => {
        const r = req(status, { requester });
        const next = nextStep(r);
        expect(next.role).not.toBeNull();
        const nextPersona = personaForRole(next.role as Role);
        expect(can(nextPersona, action, r)).toBe(true);
        expect(inQueue(nextPersona, r)).toBe(true);
        const other = (["requester", "product_owner", "tech_lead", "developer", "qa"] as Role[]).find((role) => role !== next.role && !can(as(role), action, r))!;
        const v = check(as(other), action, r);
        if (!v.ok && v.needs) expect(v.needs).toBe(next.role);
      });
    }
  }
});

describe("sign-off in tech review", () => {
  const pending = { ...req("tech_review"), signoffPending: "Sam Rivera" };

  it("lets the tech lead ask for a sign-off, then waits for that person", () => {
    expect(can(as("tech_lead"), "request_signoff", req("tech_review"))).toBe(true);
    expect(check(as("tech_lead"), "approve_plan", pending)).toMatchObject({ ok: false, reason: "Waiting for Sam Rivera to sign off the plan." });
    expect(can(as("tech_lead"), "request_signoff", pending)).toBe(false);
    // The tech lead can still send it back while waiting.
    expect(can(as("tech_lead"), "request_changes", pending)).toBe(true);
  });

  it("lets only the person asked answer, and puts it in their queue", () => {
    expect(can(as("product_owner"), "give_signoff", pending)).toBe(true);
    expect(can(as("developer"), "give_signoff", pending)).toBe(false);
    expect(can(as("product_owner"), "give_signoff", req("tech_review"))).toBe(false);
    expect(inQueue(as("product_owner"), pending)).toBe(true);
    expect(inQueue(as("tech_lead"), pending)).toBe(false);
    expect(nextStep(pending)).toMatchObject({ who: "Sam Rivera", role: "product_owner" });
  });
});

describe("changes asked in code review", () => {
  it("lets a developer ask Claude to change a pull request in code review", () => {
    expect(can(as("developer"), "request_code_changes", req("code_review"))).toBe(true);
    expect(can(as("qa"), "request_code_changes", req("code_review"))).toBe(false);
    expect(can(as("developer"), "request_code_changes", req("qa"))).toBe(false);
    expect(can(as("developer"), "request_code_changes", req("code_review", { hasPr: false }))).toBe(false);
  });
});

describe("merging and re-running checks from the console", () => {
  it("lets only a developer merge, and only once everyone signed off", () => {
    expect(can(as("developer"), "merge", req("ready_to_merge"))).toBe(true);
    expect(can(as("tech_lead"), "merge", req("ready_to_merge"))).toBe(false);
    expect(can(as("developer"), "merge", req("uat"))).toBe(false);
    expect(can(as("developer"), "merge", req("ready_to_merge", { hasPr: false }))).toBe(false);
    expect(check(as("qa"), "merge", req("ready_to_merge"))).toMatchObject({ ok: false, needs: "developer" });
  });

  it("lets a developer or tech lead re-run checks while the pull request is open", () => {
    for (const status of ["code_review", "qa", "uat", "ready_to_merge"] as const) {
      expect(can(as("developer"), "rerun_checks", req(status))).toBe(true);
      expect(can(as("tech_lead"), "rerun_checks", req(status))).toBe(true);
    }
    expect(can(as("qa"), "rerun_checks", req("qa"))).toBe(false);
    expect(can(as("developer"), "rerun_checks", req("done"))).toBe(false);
    expect(can(as("developer"), "rerun_checks", req("building"))).toBe(false);
  });
});
