export interface ModelOption {
  provider: string;
  model: string;
  label: string;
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
  patient: { transcript: string };
  assistant: { utterance: string };
  crisis: { tier: number; immediate: boolean; reason: string; safetyNote?: string };
  topics: TopicSnapshot;
}

export interface SessionOutcome {
  sessionId: string;
  durationMin: number;
  turnCount: number;
  primaryThemes: string[];
  mood: { start: string; end: string };
  summary: string;
  keyInsights?: string[];
  followUps: string[];
  riskAssessment?: string;
}

export type ClientMessage =
  | { type: "start"; model?: string; includeHistory?: boolean; includeVoice?: boolean }
  | { type: "patient_text"; text: string }
  | { type: "patient_audio"; audio: string; mimeType: string }
  | { type: "end" };

export type ServerMessage =
  | {
      type: "session";
      sessionId: string;
      opening: string;
      disclaimer: string;
      voiceProvider: string;
      model: string;
    }
  | { type: "patient_transcript"; text: string }
  | { type: "assistant_delta"; text: string }
  | { type: "assistant_audio"; audio: string; mimeType: string }
  | { type: "turn"; turn: Turn }
  | { type: "outcome"; outcome: SessionOutcome }
  | { type: "crisis"; message: string }
  | { type: "status"; message: string }
  | { type: "error"; message: string };