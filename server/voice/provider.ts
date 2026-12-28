import { config } from "../config.js";
import type { AffectSignals } from "../session/types.js";

export interface Transcription {
  transcript: string;
  audioAffect?: AffectSignals;
}

export interface Synthesis {
  audio: Buffer;
  mimeType: string;
}

/**
 * The voice I/O layer. Cognition stays on Claude; this only does speech.
 * Implemented by Gemini and OpenAI. `browser` mode returns null (the frontend
 * handles STT/TTS via the Web Speech API and sends transcripts directly).
 */
export interface VoiceProvider {
  readonly name: string;
  /** audio is 16-bit PCM WAV (audio/wav) captured by the frontend. */
  transcribe(audio: Buffer, mimeType: string): Promise<Transcription>;
  synthesize(text: string): Promise<Synthesis>;
}

let cached: VoiceProvider | null | undefined;

/** Returns the configured provider, or null when in browser/none mode. */
export async function getVoiceProvider(): Promise<VoiceProvider | null> {
  if (cached !== undefined) return cached;

  switch (config.voice.provider) {
    case "gemini": {
      if (!config.voice.gemini.apiKey) {
        throw new Error("VOICE_PROVIDER=gemini but GEMINI_API_KEY is not set.");
      }
      const { GeminiVoice } = await import("./gemini.js");
      cached = new GeminiVoice();
      break;
    }
    case "openai": {
      if (!config.voice.openai.apiKey) {
        throw new Error("VOICE_PROVIDER=openai but OPENAI_API_KEY is not set.");
      }
      const { OpenAIVoice } = await import("./openai.js");
      cached = new OpenAIVoice();
      break;
    }
    case "browser":
    default:
      cached = null;
      break;
  }
  return cached;
}