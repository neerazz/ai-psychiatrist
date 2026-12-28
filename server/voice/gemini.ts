import { requiredInstruction } from "../agents/prompt-loader.js";
import { GoogleGenAI } from "@google/genai";
import { config } from "../config.js";
import { pcm16ToWav, sampleRateFromMime } from "./wav.js";
import type { Synthesis, Transcription, VoiceProvider } from "./provider.js";
import type { AffectSignals } from "../session/types.js";



// External SDK request shapes vary across @google/genai versions; the request
// objects are cast to keep this resilient. Verify on first live call.
export class GeminiVoice implements VoiceProvider {
  readonly name = "gemini";
  private ai = new GoogleGenAI({ apiKey: config.voice.gemini.apiKey });

  async transcribe(audio: Buffer, mimeType: string): Promise<Transcription> {
    const res = await this.ai.models.generateContent({
      model: config.voice.gemini.sttModel,
      contents: [
        {
          role: "user",
          parts: [
            { inlineData: { mimeType, data: audio.toString("base64") } },
            { text: requiredInstruction("TRANSCRIPTION_INSTRUCTION") },
          ],
        },
      ],
      config: { responseMimeType: "application/json" },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);

    const text = (res.text ?? "").trim();
    const parsed = JSON.parse(text || "{}") as {
      transcript?: string;
      emotions?: Record<string, number>;
      energy?: number;
      pace?: number;
      hesitation?: number;
      note?: string;
    };
    const audioAffect: AffectSignals = {
      emotions: parsed.emotions ?? {},
      energy: parsed.energy,
      pace: parsed.pace,
      hesitation: parsed.hesitation,
      note: parsed.note,
    };
    return { transcript: parsed.transcript ?? "", audioAffect };
  }

  async synthesize(text: string): Promise<Synthesis> {
    const res = await this.ai.models.generateContent({
      model: config.voice.gemini.ttsModel,
      contents: [{ role: "user", parts: [{ text }] }],
      config: {
        responseModalities: ["AUDIO"],
        speechConfig: {
          voiceConfig: { prebuiltVoiceConfig: { voiceName: config.voice.gemini.ttsVoice } },
        },
      },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const part: any = res.candidates?.[0]?.content?.parts?.[0];
    const data: string | undefined = part?.inlineData?.data;
    if (!data) throw new Error("Gemini TTS returned no audio.");
    const pcm = Buffer.from(data, "base64");
    const rate = sampleRateFromMime(part?.inlineData?.mimeType);
    return { audio: pcm16ToWav(pcm, rate), mimeType: "audio/wav" };
  }
}