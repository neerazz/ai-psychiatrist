import type { SessionOutcome, Turn } from "../session/types.js";

/** Messages the browser sends to the server. */
export type ClientMessage =
  | { type: "start"; model?: string; includeHistory?: boolean; includeVoice?: boolean }
  | { type: "patient_text"; text: string } // browser-native STT path
  | { type: "patient_audio"; audio: string; mimeType: string } // base64 WAV, server-voice path
  | { type: "end" };

/** Messages the server sends to the browser. */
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
  | { type: "assistant_audio"; audio: string; mimeType: string } // base64
  | { type: "turn"; turn: Turn }
  | { type: "outcome"; outcome: SessionOutcome }
  | { type: "crisis"; message: string }
  | { type: "status"; message: string }
  | { type: "error"; message: string };