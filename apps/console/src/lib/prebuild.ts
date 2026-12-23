import type { RiskTier } from "@/lib/workflow";
import { APPROVAL_RULES } from "@/lib/workflow";

/**
 * The checks run before Claude starts a build: shown on the button that starts it (story approval for low risk, plan
 * approval, retry) and enforced on the server. "bad" blocks the build; "warn" is shown but lets it start, because
 * Claude can still ask; "ok" passed.
 */
export type PrebuildTone = "ok" | "warn" | "bad";
export type PrebuildCheck = { key: string; label: string; tone: PrebuildTone; detail: string };

/** What starts the build: the product owner approving a low-risk story, the tech lead approving the plan, or a retry. */
export type BuildTrigger = "approve_story" | "approve_plan" | "retry";

export type ClaudeAnswer = { by: string; text: string; at: string };

export type PrebuildInput = {
  trigger: BuildTrigger;
  story: {
    title: string;
    userStory: string;
    background: string;
    testNotes?: string;
    acceptanceCriteria: string[];
    riskTier: RiskTier;
  } | null;
  storyKey: string | null;
  hasPlan: boolean;
  planApprovedBy: string | null;
  /** Every answer people gave to what stopped Claude, oldest first. They go to every later build. */
  answers: ClaudeAnswer[];
  /** The answer typed with this retry, if any. */
  answerNow?: string;
  /** The last build, when it stopped: whether Claude stopped to ask something, and when. */
  lastStop: { question: boolean; at: string; text: string | null } | null;
  /** Builds of this request still queued or running. */
  activeBuilds: number;
  /** Builds in a row that stopped without a pull request, newest backwards. */
  stoppedInARow: number;
  spentUsd: number;
  buildCount: number;
  runner: { mode: "local" | "github"; configured: boolean; repo: string };
  budgetUsd: number;
};

const OPEN_POINT =
  /\b(TBD|TBC|to be (?:confirmed|decided|agreed)|must be confirmed|needs? (?:to be )?confirm(?:ed|ation)|not (?:yet )?decided|unclear|open question)\b/i;
const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const DAY_MONTH = new RegExp(`\\b(?:${MONTH}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?|\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH})\\b`, "i");
const YEAR = /\b(?:19|20)\d{2}\b/;
const YEARLY = /\b(every|each) year\b|\bannual(?:ly)?\b|\byearly\b|\brecurr/i;

function snippet(text: string, match: RegExpMatchArray): string {
  const at = match.index ?? 0;
  const start = Math.max(0, text.lastIndexOf(".", at) + 1, at - 80);
  const end = Math.min(text.length, at + match[0].length + 60);
  return `${start > 0 ? "…" : ""}${text.slice(start, end).replace(/\s+/g, " ").trim()}${end < text.length ? "…" : ""}`;
}

export function prebuildChecks(i: PrebuildInput): PrebuildCheck[] {
  const out: PrebuildCheck[] = [];
  const s = i.story;
  const answered = [...i.answers.map((a) => a.text), i.answerNow ?? ""].filter((t) => t.trim()).join("\n");

  // 1. A story with acceptance criteria: Claude writes one test per criterion.
  const criteria = s?.acceptanceCriteria.filter((c) => c.trim().length >= 10) ?? [];
  out.push(
    !s
      ? { key: "story", label: "A written story", tone: "bad", detail: "There is no story yet. Claude drafts it from the request." }
      : criteria.length
        ? { key: "story", label: "Story with acceptance criteria", tone: "ok", detail: `${criteria.length} acceptance ${criteria.length === 1 ? "criterion" : "criteria"}: Claude writes a test for each.` }
        : { key: "story", label: "Story with acceptance criteria", tone: "bad", detail: "The story has no acceptance criteria, so nothing says when it's done. Send it back to add them." },
  );

  // 2. The product owner approved it.
  out.push(
    i.trigger === "approve_story"
      ? { key: "approved", label: "Product owner's approval", tone: "ok", detail: "Given when you press the button." }
      : i.storyKey
        ? { key: "approved", label: "Product owner's approval", tone: "ok", detail: `Approved as ${i.storyKey}.` }
        : { key: "approved", label: "Product owner's approval", tone: "bad", detail: "The story isn't approved yet." },
  );

  // 3. The tech lead approved the plan, when the risk tier asks for one.
  if (s) {
    const needsPlan = APPROVAL_RULES[s.riskTier].techReview;
    out.push(
      !needsPlan
        ? { key: "plan", label: "Technical plan", tone: "ok", detail: `${s.riskTier} risk: no tech review needed. Claude plans as it builds.` }
        : i.trigger === "approve_plan"
          ? i.hasPlan
            ? { key: "plan", label: "Tech lead's plan approval", tone: "ok", detail: "Given when you press the button." }
            : { key: "plan", label: "Tech lead's plan approval", tone: "bad", detail: "There is no plan to approve. Ask Claude for one." }
          : i.planApprovedBy
            ? { key: "plan", label: "Tech lead's plan approval", tone: "ok", detail: `Approved by ${i.planApprovedBy}; the plan goes to Claude with the story.` }
            : { key: "plan", label: "Tech lead's plan approval", tone: "bad", detail: `${s.riskTier} risk needs an approved plan first.` },
    );
  }

  // 4. Nothing in the story left open: Claude stops to ask rather than guess.
  if (s) {
    const text = [s.userStory, s.background, s.testNotes ?? "", ...s.acceptanceCriteria].join("\n");
    const open = text.match(OPEN_POINT);
    out.push(
      !open
        ? { key: "open_points", label: "Nothing left to confirm", tone: "ok", detail: "The story has no TBD or “to be confirmed” points." }
        : answered
          ? { key: "open_points", label: "Nothing left to confirm", tone: "ok", detail: `The story says “${snippet(text, open)}”; the answers below go to Claude with it.` }
          : { key: "open_points", label: "Nothing left to confirm", tone: "warn", detail: `The story says “${snippet(text, open)}”. Claude will probably stop to ask. Settle it in the story, or answer it below.` },
    );

    // 5. Dates say which year (or that they repeat every year): "Nov 28" alone is a different instant every year.
    const date = text.match(DAY_MONTH);
    if (date) {
      const settled = YEAR.test(text) || YEARLY.test(text) || YEAR.test(answered) || YEARLY.test(answered);
      out.push(
        settled
          ? { key: "dates", label: "Dates say which year", tone: "ok", detail: "Every date has a year, or the story or an answer says it repeats yearly." }
          : { key: "dates", label: "Dates say which year", tone: "warn", detail: `“${date[0]}” has no year and the story doesn't say it repeats yearly. Claude will stop to ask which year.` },
      );
    }
  }

  // 6. Claude's last question is answered: retrying without an answer stops on the same question.
  if (i.trigger === "retry" && i.lastStop?.question) {
    const since = i.answers.some((a) => a.at >= i.lastStop!.at);
    out.push(
      since || i.answerNow?.trim()
        ? { key: "question", label: "Claude's question answered", tone: "ok", detail: "Your answer goes to Claude with the story, and to every later build." }
        : { key: "question", label: "Claude's question answered", tone: "bad", detail: "The last build stopped to ask a question. Answer it below, or the new build stops on the same question." },
    );
  }

  // 7. One build at a time per request.
  out.push(
    i.activeBuilds
      ? { key: "one_build", label: "No other build running", tone: "bad", detail: "A build of this request is still running. Wait for it to finish." }
      : { key: "one_build", label: "No other build running", tone: "ok", detail: "Nothing else is building this request." },
  );

  // 8. Somewhere to build.
  out.push(
    i.runner.mode === "github"
      ? i.runner.configured
        ? { key: "runner", label: "Build runner ready", tone: "ok", detail: `GitHub Actions on ${i.runner.repo}.` }
        : { key: "runner", label: "Build runner ready", tone: "bad", detail: "GitHub Actions needs the console's GitHub token (AGENT_GH_TOKEN)." }
      : { key: "runner", label: "Build runner ready", tone: "ok", detail: "The local runner on this machine." },
  );

  // 9. The cost so far, and a nudge when retries keep stopping.
  const spent = i.buildCount ? ` So far: ${i.buildCount} ${i.buildCount === 1 ? "build" : "builds"}, $${i.spentUsd.toFixed(2)}.` : "";
  out.push(
    i.stoppedInARow >= 3
      ? { key: "budget", label: "Budget", tone: "warn", detail: `The last ${i.stoppedInARow} builds stopped without a pull request. Change the story before spending more.${spent}` }
      : { key: "budget", label: "Budget", tone: "ok", detail: `A build stops at $${i.budgetUsd.toFixed(2)}.${spent}` },
  );

  return out;
}

export const blocking = (checks: PrebuildCheck[]) => checks.filter((c) => c.tone === "bad");

/** Whether a stopped build stopped to ask a question (the runner's status, or the stop text for older runs). */
export function stoppedToAsk(agentStatus: string | null | undefined, stopText: string | null | undefined): boolean {
  if (agentStatus) return agentStatus === "needs_clarification";
  return !!stopText && (/\?/.test(stopText) || /\bplease confirm\b|\bconfirm (the|whether|which)\b/i.test(stopText));
}
