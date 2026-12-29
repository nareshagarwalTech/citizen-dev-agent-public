/**
 * How each console agent calls the model. The agents read their settings from here and so does the agent catalog, so
 * the catalog shows what really runs. `model` names the setting in lib/env.ts that picks the model.
 */
export type ModelCall = { model: "STORY_MODEL" | "CHAT_MODEL"; effort: "low" | "medium" | "high"; maxTokens: number };

export const MODEL_CALLS = {
  ask: { model: "CHAT_MODEL", effort: "low", maxTokens: 1_500, maxRounds: 6, historyMessages: 10 },
  feedback: { model: "CHAT_MODEL", effort: "low", maxTokens: 600 },
  story: { model: "STORY_MODEL", effort: "medium", maxTokens: 8_000 },
  critic: { model: "CHAT_MODEL", effort: "low", maxTokens: 3_000 },
  mockup: { model: "STORY_MODEL", effort: "low", maxTokens: 16_000 },
  plan: { model: "STORY_MODEL", effort: "low", maxTokens: 6_000 },
  advice: { model: "CHAT_MODEL", effort: "low", maxTokens: 4_000 },
} as const satisfies Record<string, ModelCall & { maxRounds?: number; historyMessages?: number }>;
