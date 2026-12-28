import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const moduleParent = resolve(__dirname, "..");
const ROOT = existsSync(resolve(moduleParent, "package.json"))
  ? moduleParent
  : resolve(moduleParent, "..");

export type VoiceProviderName = "gemini" | "openai" | "browser";

function env(name: string, fallback = ""): string {
  return process.env[name]?.trim() || fallback;
}

function defaultVoiceProvider(): VoiceProviderName {
  const explicit = env("VOICE_PROVIDER") as VoiceProviderName | "";
  if (explicit) return explicit;
  return "browser";
}

export const config = {
  root: ROOT,
  port: Number(env("PORT", "8787")),

  anthropic: {
    apiKey: env("ANTHROPIC_API_KEY"),
    model: env("ANTHROPIC_MODEL", "claude-sonnet-5"),
  },

  models: {
    openai: env("OPENAI_MODEL", "gpt-5.6-terra"),
    gemini: env("GEMINI_MODEL", "gemini-3.7-flash"),
  },

  voice: {
    provider: defaultVoiceProvider(),
    gemini: {
      apiKey: env("GEMINI_API_KEY"),
      sttModel: env("GEMINI_STT_MODEL", "gemini-3.7-flash"),
      ttsModel: env("GEMINI_TTS_MODEL", "gemini-3.1-flash-tts-preview"),
      ttsVoice: env("GEMINI_TTS_VOICE", "Kore"),
    },
    openai: {
      apiKey: env("OPENAI_API_KEY"),
      sttModel: env("OPENAI_STT_MODEL", "gpt-transcribe"),
      ttsModel: env("OPENAI_TTS_MODEL", "gpt-4o-mini-tts"),
      ttsVoice: env("OPENAI_TTS_VOICE", "sage"),
    },
  },

  paths: {
    webDist: resolve(ROOT, "web", "dist"),
  },
} as const;

export function assertAgentsConfigured(): void {
  if (!config.anthropic.apiKey && !config.voice.openai.apiKey && !config.voice.gemini.apiKey) {
    throw new Error(
      "No Deep Agents model is configured. Set ANTHROPIC_API_KEY, OPENAI_API_KEY, " +
        "or GEMINI_API_KEY in the environment.",
    );
  }
}