import { scanCrisis } from "../agents/crisis-detector.js";
import { requiredInstruction } from "../agents/prompt-loader.js";
import OpenAI, { toFile } from "openai";
import { config } from "../config.js";
import type { Synthesis, Transcription, VoiceProvider } from "./provider.js";
import type { AffectSignals } from "../session/types.js";

// External SDK request shapes are cast where they vary by version. Verify live.
export class OpenAIVoice implements VoiceProvider {
  readonly name = "openai";
  private client = new OpenAI({ apiKey: config.voice.openai.apiKey });

  async transcribe(audio: Buffer, mimeType: string): Promise<Transcription> {
    const file = await toFile(audio, "audio.wav", { type: mimeType || "audio/wav" });
    const tr = await this.client.audio.transcriptions.create({
      model: config.voice.openai.sttModel,
      file,
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const transcript = (tr as any).text ?? "";
    if (scanCrisis(transcript).tier > 0) return { transcript };
    const audioAffect = await this.affect(audio).catch(() => undefined);
    return { transcript, audioAffect };
  }

  /** Best-effort vocal-tone read via an audio-capable chat model. */
  private async affect(audio: Buffer): Promise<AffectSignals | undefined> {
    const res = await this.client.chat.completions.create({
      model: "gpt-4o-audio-preview",
      modalities: ["text"],
      response_format: { type: "json_object" },
      messages: [
        {
          role: "user",
          content: [
            {
              type: "text",
              text: requiredInstruction("AFFECT_INSTRUCTION"),
            },
            { type: "input_audio", input_audio: { data: audio.toString("base64"), format: "wav" } },
          ],
        },
      ],
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const text = (res as any).choices?.[0]?.message?.content;
    if (!text || typeof text !== "string") return undefined;
    const p = JSON.parse(text) as Partial<AffectSignals>;
    return {
      emotions: p.emotions ?? {},
      energy: p.energy,
      pace: p.pace,
      hesitation: p.hesitation,
      note: p.note,
    };
  }

  async synthesize(text: string): Promise<Synthesis> {
    const speech = await this.client.audio.speech.create({
      model: config.voice.openai.ttsModel,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      voice: config.voice.openai.ttsVoice as any,
      input: text,

    });
    const audio = Buffer.from(await speech.arrayBuffer());
    return { audio, mimeType: "audio/mpeg" };
  }
}