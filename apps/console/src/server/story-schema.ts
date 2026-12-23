import { z } from "zod";

export const storyQuestionSchema = z.object({
  question: z.string(),
  suggestedDefault: z.string(),
});
export type StoryQuestion = z.infer<typeof storyQuestionSchema>;

export const storyDraftSchema = z.object({
  title: z.string(),
  userStory: z.string(),
  background: z.string(),
  acceptanceCriteria: z.array(z.string()),
  outOfScope: z.array(z.string()),
  impactedModules: z.array(z.string()),
  kbReferences: z.array(z.string()),
  kbUpdatesNeeded: z.array(z.string()),
  riskTier: z.enum(["low", "medium", "high"]),
  riskReason: z.string(),
  testNotes: z.string(),
});
export type StoryDraft = z.infer<typeof storyDraftSchema>;

/** The story agent's verdict on the request itself: how big, how clear, and whether it should be split. */
export const storyAssessmentSchema = z.object({
  complexity: z
    .enum(["small", "medium", "large", "too_large"])
    .describe("small: one screen or rule, about a day. medium: a few files in one module. large: several screens or modules. too_large: should be split before building."),
  complexityReason: z.string().describe("One sentence: what makes it that size."),
  clarity: z.enum(["clear", "somewhat_vague", "vague"]).describe("How precisely the request says who needs what, where and why."),
  clarityReason: z.string().describe("One sentence: what is clear or what is missing."),
  verdict: z
    .enum(["ready", "clarify", "split"])
    .describe("ready: fine as one story. clarify: needs answers first. split: bundles several outcomes or is too_large, so it should become several stories."),
  suggestedSplit: z
    .array(z.object({ title: z.string(), request: z.string().describe("The smaller request, written as the requester would ask it, 1-2 sentences.") }))
    .describe("Only when verdict is split: 2-5 smaller requests, each shippable on its own, in delivery order. Otherwise empty."),
  suggestions: z.array(z.string()).describe("Up to 3 concrete tips to make the request better (name the screen, the user, the rule, the number). Empty if none."),
});
export type StoryAssessment = z.infer<typeof storyAssessmentSchema>;

/** What the story agent returns: either clarifying questions or a story. Structured output, validated. */
export const storyAgentOutputSchema = z.object({
  kind: z.enum(["questions", "story"]),
  questions: z.array(storyQuestionSchema),
  story: storyDraftSchema.nullable(),
  concerns: z.array(z.string()),
  assessment: storyAssessmentSchema,
});
export type StoryAgentOutput = z.infer<typeof storyAgentOutputSchema>;
