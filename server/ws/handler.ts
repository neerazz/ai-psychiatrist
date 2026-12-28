import { timingSafeEqual } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import { z } from "zod";
import { scanCrisis } from "../agents/crisis-detector.js";
import { crisisMessage } from "../session/manager.js";
import { getVoiceProvider } from "../voice/provider.js";
import { createSession, endSession, processTurn, discardSession } from "../session/manager.js";
import type { AffectSignals } from "../session/types.js";
import type { ClientMessage, ServerMessage } from "./protocol.js";

export function authorized(headers: IncomingHttpHeaders, port: number, credential: string): boolean {
  const host = headers.host;
  if (![port, 5173].some(n => host === `localhost:${n}` || host === `127.0.0.1:${n}`)) return false;
  if (headers.origin !== `http://${host}` || !/^[\w-]{32,128}$/.test(credential)) return false;
  const match = /^session,\s*([\w-]{32,128})$/.exec(headers["sec-websocket-protocol"] ?? "");
  return !!match?.[1] && match[1].length === credential.length &&
    timingSafeEqual(Buffer.from(match[1]), Buffer.from(credential));
}

const incoming = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("start"), model: z.string().min(1).max(256).optional(), includeHistory: z.boolean().optional(), includeVoice: z.boolean().optional() }),
  z.strictObject({ type: z.literal("patient_text"), text: z.string().trim().min(1).max(16000) }),
  z.strictObject({ type: z.literal("patient_audio"), audio: z.base64().min(1), mimeType: z.literal("audio/wav") }),
  z.strictObject({ type: z.literal("end") }),
]);

// Minimal socket shape (avoids a hard dependency on @types/ws).
interface Sock {
  send(data: string): void;
  on(event: "message", cb: (data: Buffer) => void): void;
  on(event: "close", cb: () => void): void;
}

/** Drives one browser session over a WebSocket. */
export function handleConnection(
  socket: Sock,
  voice = getVoiceProvider(),
  manager = { createSession, endSession, processTurn, discardSession },
): void {
  let sessionId: string | null = null;
  let closed = false;
  let voiceEnabled = false;
  let audioGeneration = 0;

  const send = (m: ServerMessage): void => {
    if (closed) return;
    try {
      socket.send(JSON.stringify(m));
    } catch {
      /* socket closed */
    }
  };

  async function speak(text: string) {
    if (!voiceEnabled) return;
    const generation = ++audioGeneration;
    try {
      const provider = await voice;
      if (!provider || closed) return;
      const synth = await provider.synthesize(text);
      if (generation === audioGeneration) {
        send({ type: "assistant_audio", audio: synth.audio.toString("base64"), mimeType: synth.mimeType });
      }
    } catch { /* Speech is optional; text has already been delivered. */ }
  }

  async function runTurn(id: string, transcript: string, affect?: AffectSignals) {
    const turn = await manager.processTurn(id, { transcript, affect },
      text => send({ type: "assistant_delta", text }),
      urgent => {
        send({ type: "turn", turn: urgent });
        void speak(urgent.assistant.utterance);
      });
    if (!turn.crisis.immediate) {
      send({ type: "turn", turn });
      void speak(turn.assistant.utterance);
    }
  }

  async function dispatch(msg: ClientMessage) {
    if (closed) return;
    try {
      switch (msg.type) {
        case "start": {
          if (sessionId) return send({ type: "error", message: "Session already active." });
          send({ type: "status", message: "Preparing your session…" });
          const s = await manager.createSession({ requestedModel: msg.model, includeHistory: msg.includeHistory, includeVoice: msg.includeVoice });
          if (closed) { manager.discardSession(s.sessionId); return; }
          sessionId = s.sessionId;
          voiceEnabled = msg.includeVoice === true;
          const provider = voiceEnabled ? await voice : null;
          send({
            type: "session",
            sessionId: s.sessionId,
            opening: s.openingLine,
            disclaimer: s.disclaimer,
            voiceProvider: voiceEnabled ? (provider?.name ?? "browser") : "none",
            model: s.model,
          });
          void speak(s.openingLine);
          break;
        }

        case "patient_audio": {
          if (!sessionId) return send({ type: "error", message: "No active session." });
          const provider = voiceEnabled ? await voice : null;
          if (!provider) {
            return send({
              type: "error",
              message: "Server voice is not configured; send patient_text instead.",
            });
          }
          const audio = Buffer.from(msg.audio, "base64");
          const { transcript, audioAffect } = await provider.transcribe(audio, msg.mimeType);
          if (closed) return;
          send({ type: "patient_transcript", text: transcript });
          if (transcript.trim()) await runTurn(sessionId, transcript, audioAffect);
          break;
        }

        case "patient_text": {
          if (!sessionId) return send({ type: "error", message: "No active session." });
          if (msg.text.trim()) await runTurn(sessionId, msg.text, undefined);
          break;
        }

        case "end": {
          if (!sessionId) return send({ type: "error", message: "No active session." });
          send({ type: "status", message: "Wrapping up the session…" });
          const outcome = await manager.endSession(sessionId);
          send({ type: "outcome", outcome });
          audioGeneration++;
          voiceEnabled = false;
          sessionId = null;
          break;
        }
      }
    } catch (err) {
      send({ type: "error", message: "Session operation failed. Check provider and role configuration." });
    }
  }

  let queue = Promise.resolve();
  let pending = 0;
  socket.on("message", raw => {
    let msg: ClientMessage;
    try { msg = incoming.parse(JSON.parse(raw.toString())); }
    catch { return send({ type: "error", message: "Malformed message." }); }
    // A slow previous turn must not delay visible emergency guidance.
    const scan = msg.type === "patient_text" ? scanCrisis(msg.text) : undefined;
    if (scan?.immediate) {
      audioGeneration++;
      send({ type: "crisis", message: crisisMessage(scan) });
    }
    if (pending >= 8) return send({ type: "error", message: "Too many pending requests." });
    pending++;
    queue = queue.then(() => dispatch(msg)).finally(() => { pending--; });
  });
  socket.on("close", () => {
    closed = true;
    if (sessionId) manager.discardSession(sessionId);
  });
}