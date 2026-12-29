import type { Guardrail } from "@/lib/agents";
import { readAppFile } from "./app-repo";

/** Which of the app repo's Claude hooks are in place, or null when the repo can't be read right now. */
export type AppHooks = Record<NonNullable<Guardrail["hook"]>, boolean> | null;

type HookSettings = { hooks?: Record<string, Array<{ matcher?: string; hooks?: Array<{ command?: string }> }>> };

/**
 * Reads the app repo's own settings, because the build agent loads its hooks from there and not from this repo: a hook
 * someone removed must not be listed as enforced. It checks that the hooks are switched on, not every rule in them;
 * the app repo's own tests do that.
 */
export async function appHooks(read: (path: string) => Promise<string> = readAppFile): Promise<AppHooks> {
  try {
    const [settings, policy] = await Promise.all([read(".claude/settings.json"), read(".claude/hooks/policy.mjs")]);
    const { hooks = {} } = JSON.parse(settings) as HookSettings;
    const runs = (event: string, script: string, tools: string[] = []) =>
      (hooks[event] ?? []).some((h) => {
        const matched = (h.matcher ?? "").split("|");
        return tools.every((t) => matched.includes(t)) && (h.hooks ?? []).some((x) => x.command?.includes(script));
      });
    return {
      PreToolUse: runs("PreToolUse", "guard.mjs", ["Edit", "Write", "Bash"]) && /PROTECTED_PATHS\s*=\s*\[/.test(policy) && /ALLOWED_COMMANDS\s*=\s*\[/.test(policy),
      Stop: runs("Stop", "stop-gate.mjs"),
    };
  } catch (error) {
    console.error(JSON.stringify({ level: "error", context: "agent-catalog.hooks", message: String(error).slice(0, 200) }));
    return null;
  }
}

/** A guardrail as it stands now: "unchecked" when it lives in the app repo and that couldn't be read. */
export type LiveGuardrail = Omit<Guardrail, "level"> & { level: Guardrail["level"] | "unchecked" };

export function liveGuardrails(guardrails: Guardrail[], hooks: AppHooks): LiveGuardrail[] {
  return guardrails.map((g) => (g.hook ? { ...g, level: !hooks ? "unchecked" : hooks[g.hook] ? "enforced" : "missing" } : g));
}
