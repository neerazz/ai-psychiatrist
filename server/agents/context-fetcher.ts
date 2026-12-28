import type { ContextProvenance, SessionOutcome } from "../session/types.js";
import type { TopicBucket } from "../session/topic-store.js";

export function topicLabels({ active, pending, resolved }: TopicBucket) {
  return { active, pending, resolved };
}

export interface SessionContext extends ContextProvenance { text: string }

export async function buildSessionContext(input: {
  outcomes: SessionOutcome[];
  topics: TopicBucket;
}): Promise<SessionContext> {
  return {
    text: JSON.stringify({
      summaries: input.outcomes.slice(-5).map(item => item?.summary).filter(s => typeof s === "string"),
      topics: topicLabels(input.topics),
    }),
    sources: ["local-sessions", "topic-bucket"],
    degraded: false,
    fetchedAt: new Date().toISOString(),
  };
}
