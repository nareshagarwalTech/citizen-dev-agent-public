/**
 * What the build agent may use and how much it may spend. The runner enforces these values and the console's agent
 * catalog shows them, so the two can't drift apart. Plain data only: the console imports this file.
 */

/** Tools the agent may use. Everything else is denied (permissionMode "dontAsk"); hooks narrow these further. */
export const ALLOWED_TOOLS = ["Read", "Grep", "Glob", "Edit", "Write", "MultiEdit", "Bash", "Skill", "Agent", "Task", "TodoWrite"];

/** Denied by name as well, so an allow rule in the app repo can't switch them on. */
export const DENIED_TOOLS = ["WebFetch", "WebSearch"];

/** Defaults for one run. The command line and CDA_MAX_BUDGET_USD can change them for a run. */
export const RUN_LIMITS = {
  model: "claude-sonnet-5-5",
  budgetUsd: 5,
  /** A fix attempt gets at least this much, so a run can end up to this far over its budget. */
  minFixBudgetUsd: 0.5,
  maxTurns: 120,
  maxFilesChanged: 20,
  maxFixAttempts: 2,
  /** Stop the agent if it sends nothing for this long. */
  idleMinutes: 10,
} as const;
