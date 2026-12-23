import path from "node:path";
import { fileURLToPath } from "node:url";
import { query, type SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { agentReportJsonSchema, agentReportSchema, type AgentReport, type RunEvent } from "./schemas.js";

export type AgentConfig = {
  repoDir: string;
  model: string;
  effort: "low" | "medium" | "high" | "xhigh" | "max";
  maxBudgetUsd: number;
  maxTurns: number;
  auditLogPath: string;
  /** Stop the agent if it sends nothing for this long (default 10 minutes). */
  idleTimeoutMs: number;
  emit: (event: RunEvent) => void;
};

export type AgentTurnResult = {
  report: AgentReport | null;
  rawResult: string;
  sessionId: string | null;
  costUsd: number;
  turns: number;
  errorSubtype: string | null;
  permissionDenials: number;
};

/** Tools the agent may use. Everything else is denied (permissionMode "dontAsk"); hooks narrow these further. */
const ALLOWED_TOOLS = ["Read", "Grep", "Glob", "Edit", "Write", "MultiEdit", "Bash", "Skill", "Agent", "Task", "TodoWrite"];

/**
 * Optional (CDA_KB_MCP=1): the knowledge base as an MCP server, so the agent searches it with the same hybrid
 * retrieval the console uses instead of grepping Markdown. Read-only tools only.
 */
const KB_MCP_TOOLS = ["mcp__abc-kb__search_kb", "mcp__abc-kb__get_doc", "mcp__abc-kb__list_docs"];

function kbMcpServers(repoDir: string) {
  if (process.env.CDA_KB_MCP !== "1") return undefined;
  const server = fileURLToPath(new URL("../../kb/src/mcp-server.ts", import.meta.url));
  return {
    "abc-kb": {
      type: "stdio" as const,
      command: "npx",
      args: ["tsx", server, "--kb", path.join(repoDir, "kb")],
      env: { PATH: process.env.PATH ?? "", ...(process.env.VOYAGE_API_KEY ? { VOYAGE_API_KEY: process.env.VOYAGE_API_KEY } : {}) },
    },
  };
}

/**
 * Only what the agent needs. Tokens for GitHub/Jira/the console stay in the orchestrator's process,
 * so nothing the agent runs can read or leak them.
 */
function agentEnv(auditLogPath: string): Record<string, string | undefined> {
  const pass = ["PATH", "HOME", "LANG", "TMPDIR", "CI", "ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL", "npm_config_cache"];
  const env: Record<string, string | undefined> = {};
  for (const key of pass) if (process.env[key] !== undefined) env[key] = process.env[key];
  env.CDA_AGENT_RUN = "1";
  env.CDA_AUDIT_LOG = auditLogPath;
  env.CLAUDE_AGENT_SDK_CLIENT_APP = "citizen-dev-agent/0.1.0";
  env.NEXT_TELEMETRY_DISABLED = "1";
  // Subagents run in the foreground so the orchestrator sees a definite end to every turn.
  env.CLAUDE_CODE_DISABLE_BACKGROUND_TASKS = "1";
  return env;
}

/** Runs one agent turn (a new session, or a follow-up in the same session). */
export async function runAgentTurn(
  prompt: string,
  config: AgentConfig,
  resumeSessionId?: string,
): Promise<AgentTurnResult> {
  let result: AgentTurnResult = {
    report: null,
    rawResult: "",
    sessionId: resumeSessionId ?? null,
    costUsd: 0,
    turns: 0,
    errorSubtype: null,
    permissionDenials: 0,
  };

  const stream = query({
    prompt,
    options: {
      cwd: config.repoDir,
      model: config.model,
      effort: config.effort,
      maxBudgetUsd: config.maxBudgetUsd,
      maxTurns: config.maxTurns,
      // Load the repo's CLAUDE.md, .claude/settings.json (permissions + hooks), skills and subagents, and nothing
      // from the machine's user settings, so a run behaves the same on a laptop and in CI.
      settingSources: ["project"],
      permissionMode: "dontAsk",
      allowedTools: kbMcpServers(config.repoDir) ? [...ALLOWED_TOOLS, ...KB_MCP_TOOLS] : ALLOWED_TOOLS,
      disallowedTools: ["WebFetch", "WebSearch"],
      ...(kbMcpServers(config.repoDir) ? { mcpServers: kbMcpServers(config.repoDir) } : {}),
      systemPrompt: { type: "preset", preset: "claude_code" },
      outputFormat: { type: "json_schema", schema: agentReportJsonSchema as Record<string, unknown> },
      env: agentEnv(config.auditLogPath),
      persistSession: true,
      ...(resumeSessionId ? { resume: resumeSessionId } : {}),
    },
  });

  // Watchdog: an agent that goes silent (stuck tool, background task that never settles) must not hang the run.
  let lastMessageAt = Date.now();
  let timedOut = false;
  const watchdog = setInterval(() => {
    if (Date.now() - lastMessageAt > config.idleTimeoutMs) {
      timedOut = true;
      stream.close();
    }
  }, 15_000);

  try {
    for await (const message of stream) {
      lastMessageAt = Date.now();
      handleMessage(message, config.emit);
      if (message.type === "system" && "session_id" in message && !result.sessionId) {
        result.sessionId = message.session_id;
      }
      if (message.type === "result") {
        result = {
          ...result,
          sessionId: message.session_id,
          costUsd: message.total_cost_usd,
          turns: message.num_turns,
          permissionDenials: message.permission_denials.length,
          errorSubtype: message.subtype === "success" ? null : message.subtype,
          rawResult: message.subtype === "success" ? message.result : message.errors.join("\n"),
        };
        if (message.subtype === "success") {
          const parsed = agentReportSchema.safeParse(message.structured_output);
          result.report = parsed.success ? parsed.data : null;
        }
        // The result is final. Close the session now: a backgrounded task can otherwise keep it open indefinitely.
        stream.close();
        break;
      }
    }
  } catch (error) {
    if (!timedOut) throw error;
  } finally {
    clearInterval(watchdog);
  }
  if (timedOut && !result.report) {
    result.errorSubtype = "idle_timeout";
    result.rawResult = `No activity from the agent for ${Math.round(config.idleTimeoutMs / 60_000)} minutes; the run was stopped.`;
  }
  return result;
}

function handleMessage(message: SDKMessage, emit: (event: RunEvent) => void) {
  if (message.type !== "assistant") return;
  const at = new Date().toISOString();
  const subagent = message.parent_tool_use_id !== null;
  for (const block of message.message.content) {
    if (block.type === "tool_use") {
      const input = block.input as Record<string, unknown>;
      const target =
        (input.file_path as string | undefined) ??
        (input.command as string | undefined) ??
        (input.pattern as string | undefined) ??
        (input.skill as string | undefined) ??
        (input.subagent_type as string | undefined) ??
        null;
      emit({ type: "tool", at, tool: block.name, target, subagent });
    } else if (block.type === "text" && block.text.trim() && !subagent) {
      emit({ type: "message", at, text: block.text.trim().slice(0, 2_000) });
    }
  }
}
