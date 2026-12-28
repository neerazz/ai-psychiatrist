// Core domain types for the five-agent Mind Space session.

export interface AffectSignals {
  emotions: Record<string, number>;
  energy?: number;
  pace?: number;
  hesitation?: number;
  note?: string;
}

export interface RiskFlag {
  kind: "self_harm" | "harm_to_others" | "crisis" | "medical" | "other";
  severity: "low" | "moderate" | "high";
  rationale: string;
}

export interface CrisisAssessment {
  tier: 0 | 1 | 2 | 3;
  immediate: boolean;
  reason: string;
  safetyNote?: string;
}

export interface TopicSnapshot {
  active: string[];
  pending: string[];
  resolved: string[];
  insights: string[];
  emotionalArc: string;
}

export interface Turn {
  index: number;
  at: string;
  patient: {
    transcript: string;
    audioAffect?: AffectSignals;
  };
  assistant: {
    utterance: string;
  };
  crisis: CrisisAssessment;
  topics: TopicSnapshot;
}

export interface PreSessionBrief {
  summary: string;
  continuity: string[];
  freshnessNote: string;
  openingLine: string;
}

export interface ContextProvenance {
  sources: Array<"local-sessions" | "topic-bucket">;
  degraded: boolean;
  degradedReason?: string;
  fetchedAt: string;
}

export interface SessionConfig {
  sessionId: string;
  startedAt: string;
  voiceProvider: string;
  provider: string;
  model: string;
  modelLabel: string;
  disclaimer: string;
}

export interface DetailRecord {
  config: SessionConfig;
  brief: PreSessionBrief;
  context: ContextProvenance;
  topicSnapshot: TopicSnapshot;
  turns: Turn[];
  endedAt?: string;
  outcome?: SessionOutcome;
}

export interface SessionOutcome {
  sessionId: string;
  date: string;
  durationMin: number;
  turnCount: number;
  primaryThemes: string[];
  mood: { start: string; end: string };
  riskFlags: RiskFlag[];
  summary: string;
  keyInsights?: string[];
  followUps: string[];
  riskAssessment?: string;
}