import { toolStrategy } from "langchain";
import { z } from "zod";
import { loadAgentPrompt } from "../agents/prompt-loader.js";
import type { ModelOption } from "./runtime.js";
import { createRoleAgent, createStructuredRoleAgent } from "./runtime.js";

// ── Structured outputs per background agent ─────────────────────────

export const crisisReviewSchema = z.object({
  tier: z.number().int().min(0).max(3),
  concern: z.string(),
  safetyNote: z.string(),
});
export type CrisisReview = z.infer<typeof crisisReviewSchema>;

export const topicUpdateSchema = z.object({
  active: z.array(z.string()),
  pending: z.array(z.string()),
  resolved: z.array(z.string()),
  insights: z.array(z.string()),
  emotionalArc: z.string(),
});
export type TopicUpdate = z.infer<typeof topicUpdateSchema>;

export const sessionAnalysisSchema = z.object({
  primaryThemes: z.array(z.string()),
  mood: z.object({ start: z.string(), end: z.string() }),
  summary: z.string(),
  keyInsights: z.array(z.string()),
  followUps: z.array(z.string()),
  riskAssessment: z.string(),
});
export type SessionAnalysis = z.infer<typeof sessionAnalysisSchema>;

export const contextBriefSchema = z.object({
  summary: z.string(),
  continuity: z.array(z.string()),
  freshnessNote: z.string(),
});
export type ContextBrief = z.infer<typeof contextBriefSchema>;

// ── Message/result adapters ─────────────────────────────────────────

export function extractMessageText(message: unknown): string {
  if (!message || typeof message !== "object") return "";
  const record = message as Record<string, unknown>;
  if (typeof record.text === "string" && record.text) return record.text;
  if (typeof record.content === "string") return record.content;
  if (Array.isArray(record.content)) {
    return record.content
      .map((block) =>
        block && typeof block === "object" && (block as Record<string, unknown>).type === "text"
          ? String((block as Record<string, unknown>).text ?? "")
          : "",
      )
      .join("");
  }
  return "";
}

export function extractStructuredResponse<Schema extends z.ZodType>(
  result: unknown,
  schema: Schema,
): z.infer<Schema> {
  const structured =
    result && typeof result === "object"
      ? (result as Record<string, unknown>).structuredResponse
      : undefined;
  return schema.parse(structured);
}

// ── The five-agent team ─────────────────────────────────────────────

export interface AssistantTeam {
  model: ModelOption;
  prepareContext(rawContext: string): Promise<ContextBrief>;
  streamAssistant(userMessage: string, onDelta: (text: string) => void): Promise<string>;
  reviewCrisis(input: { utterance: string; recentDialogue: string }): Promise<CrisisReview>;
  trackTopics(input: {
    currentBucket: string;
    latestExchange: string;
  }): Promise<TopicUpdate>;
  analyzeSession(transcript: string): Promise<SessionAnalysis>;
}

export async function createAssistantTeam(model: ModelOption): Promise<AssistantTeam> {
  const [assistantPrompt, crisisPrompt, topicPrompt, contextPrompt, analystPrompt] =
    await Promise.all([
      loadAgentPrompt("assistant"),
      loadAgentPrompt("crisis-detector"),
      loadAgentPrompt("topic-tracker"),
      loadAgentPrompt("context-fetcher"),
      loadAgentPrompt("analyst"),
    ]);
  const assistant = createRoleAgent({
    name: "assistant",
    model,
    systemPrompt: assistantPrompt,
  });
  const crisisReviewer = createStructuredRoleAgent({
    name: "crisis-detector",
    model,
    systemPrompt: crisisPrompt,
    schema: toolStrategy(crisisReviewSchema),
  });
  const topicTracker = createStructuredRoleAgent({
    name: "topic-tracker",
    model,
    systemPrompt: topicPrompt,
    schema: toolStrategy(topicUpdateSchema),
  });
  const contextFetcher = createStructuredRoleAgent({
    name: "context-fetcher",
    model,
    systemPrompt: contextPrompt,
    schema: toolStrategy(contextBriefSchema),
  });
  const analyst = createStructuredRoleAgent({
    name: "analyst",
    model,
    systemPrompt: analystPrompt,
    schema: toolStrategy(sessionAnalysisSchema),
  });

  return {
    model,

    async prepareContext(rawContext) {
      const result = await contextFetcher.invoke({
        messages: [
          {
            role: "user",
            content: rawContext,
          },
        ],
      });
      return extractStructuredResponse(result, contextBriefSchema);
    },

    async streamAssistant(userMessage, onDelta) {
      let spoken = "";
      for await (const [, chunk] of await assistant.stream(
        { messages: [{ role: "user", content: userMessage }] },
        { streamMode: "messages", subgraphs: true },
      )) {
        const [message] = chunk as unknown as [unknown];
        const record = message as Record<string, unknown> | null;
        const hasToolCalls =
          Array.isArray(record?.tool_call_chunks) && record.tool_call_chunks.length > 0;
        const text = hasToolCalls ? "" : extractMessageText(message);
        if (text) {
          spoken += text;
          onDelta(text);
        }
      }
      return spoken.trim();
    },

    async reviewCrisis(input) {
      const result = await crisisReviewer.invoke({
        messages: [
          {
            role: "user",
            content: JSON.stringify(input),
          },
        ],
      });
      return extractStructuredResponse(result, crisisReviewSchema);
    },

    async trackTopics(input) {
      const result = await topicTracker.invoke({
        messages: [
          {
            role: "user",
            content: JSON.stringify(input),
          },
        ],
      });
      return extractStructuredResponse(result, topicUpdateSchema);
    },

    async analyzeSession(transcript) {
      const result = await analyst.invoke({
        messages: [
          {
            role: "user",
            content: transcript,
          },
        ],
      });
      return extractStructuredResponse(result, sessionAnalysisSchema);
    },
  };
}