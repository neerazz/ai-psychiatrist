import type { SessionOutcome } from "./types.js";
import { it, expect, vi } from "vitest";
import { loadAgentPrompt } from "../agents/prompt-loader.js";
import { buildSessionContext } from "../agents/context-fetcher.js";
import { emptyTopicBucket } from "./topic-store.js";
import { scanCrisis } from "../agents/crisis-detector.js";
import { AGENT_NAMES, resolveModelSelection } from "../deepagents/runtime.js";
import { createSessionManager } from "./manager.js";
import { MicRecorder } from "../../web/src/audio.js";

const model = { provider: "openai", model: "demo", label: "demo" } as const;
const urgent = "I’m going to kill myself tonight with pills";
it("provides all generic roles and rejects blank overrides", async () => {
  for (const name of AGENT_NAMES) expect(await loadAgentPrompt(name)).toBeTruthy();
  vi.stubEnv("ROLE_ASSISTANT", " ");
  try { await expect(loadAgentPrompt("assistant")).rejects.toThrow(); }
  finally { vi.unstubAllEnvs(); }
});
it("does not substitute another model", () => {
  expect(() => resolveModelSelection("other", [model])).toThrow();
});
it.each(["Years ago I felt alone, but ", "I had no plan then. ", "Not now? "])("checks later intent after %s", prefix => {
  expect(scanCrisis(prefix + urgent).tier).toBe(3);
});
it("reviews denials without treating them as intent", () => {
  expect(scanCrisis("I am not going to kill myself tonight with pills").tier).toBe(1);
  expect(scanCrisis("When I was young I said I will overdose tonight").tier).toBe(1);
});
function fixture() {
  const team = {
    model, prepareContext: async () => ({ summary: "", continuity: [], freshnessNote: "" }),
    reviewCrisis: vi.fn(async () => ({ tier: 3, concern: "risk", safetyNote: "help" })),
    streamAssistant: vi.fn(async () => "reply"), trackTopics: vi.fn(async () => emptyTopicBucket()),
    analyzeSession: async () => ({ primaryThemes: [], mood: {start:"",end:""}, summary:"", keyInsights:[], followUps:[], riskAssessment:"" }),
  };
  const deps = {
    models: [model], createTeam: async () => team, buildContext: buildSessionContext,
    recentOutcomes: vi.fn(async (): Promise<SessionOutcome[]> => []), readTopics: vi.fn(async () => emptyTopicBucket()),
    writeDetail: vi.fn(async (): Promise<void> => {}), writeTopics: vi.fn(async () => {}),
    appendOutcome: async () => {}, now: () => new Date(0), newId: () => "demo", voiceProvider: "browser",
  };
  return { ...createSessionManager(deps), team, deps };
}
it("reads history only with explicit consent", async () => {
  const f = fixture();
  await f.createSession();
  expect(f.deps.recentOutcomes).not.toHaveBeenCalled();
  expect(f.deps.readTopics).not.toHaveBeenCalled();
  await f.createSession({ includeHistory: true });
  expect(f.deps.readTopics).toHaveBeenCalledOnce();
  expect(f.deps.recentOutcomes).toHaveBeenCalledOnce();
});
it.each([urgent, "I wish I wouldn't wake up"])("delivers urgent text before failed persistence: %s", async transcript => {
  const f = fixture(); await f.createSession();
  const deliver = vi.fn();
  f.deps.writeDetail.mockImplementationOnce(async () => {
    expect(deliver).toHaveBeenCalledOnce(); throw new Error("disk");
  });
  await f.processTurn("demo", { transcript }, undefined, deliver).catch(() => {});
  expect(deliver).toHaveBeenCalledWith(expect.objectContaining({ assistant: { utterance: expect.stringContaining("988") } }));
  expect(f.team.streamAssistant).not.toHaveBeenCalled();
  expect(f.team.trackTopics).not.toHaveBeenCalled();
});
it("serializes turns and final analysis", async () => {
  const f = fixture(); await f.createSession();
  const [first, second, outcome] = await Promise.all([
    f.processTurn("demo", { transcript: "one" }), f.processTurn("demo", { transcript: "two" }), f.endSession("demo"),
  ]);
  expect([first.index, second.index, outcome.turnCount]).toEqual([0,1,2]);
  expect(f.team.streamAssistant.mock.calls[1]).toEqual([expect.stringContaining("one"), expect.any(Function)]);
});
it("releases late microphone permission after exit", async () => {
  const stop = vi.fn(); const mic = new MicRecorder();
  vi.stubGlobal("navigator", {mediaDevices:{getUserMedia: async () => ({ getTracks: () => [{ stop }] })}});
  try {
    const pending = mic.start().catch(() => {}); mic.cancel(); await pending;
    expect(stop).toHaveBeenCalledOnce();
  } finally { vi.unstubAllGlobals(); }
});
import { authorized } from "../ws/handler.js";
it("requires exact loopback host, matching origin and launch credential", () => {
  const key = "z".repeat(40);
  const headers = { host: "localhost:8787", origin: "http://localhost:8787", "sec-websocket-protocol": `session, ${key}` };
  expect(authorized(headers, 8787, key)).toBe(true);
  for (const change of [{origin: undefined}, {origin: "http://other.invalid"}, {host: "other.invalid"},
    {"sec-websocket-protocol": "session"}, {"sec-websocket-protocol": `session, ${"a".repeat(40)}`}]) {
    expect(authorized({...headers, ...change}, 8787, key)).toBe(false);
  }
});
it("does not let review hang block support", async () => {
  const f = fixture(); await f.createSession();
  vi.useFakeTimers();
  try {
    f.team.reviewCrisis.mockImplementationOnce(() => new Promise(() => {}));
    const delivered = vi.fn();
    const turn = f.processTurn("demo", { transcript: "I want to die" }, undefined, delivered);
    await vi.advanceTimersByTimeAsync(6000);
    expect(delivered).toHaveBeenCalledOnce();
    expect((await turn).crisis.immediate).toBe(true);
  } finally { vi.useRealTimers(); }
});
it("reviews explicit risk and isolates historical and denied clauses", () => {
  expect(scanCrisis("I will harm myself tonight").immediate).toBe(true);
  expect(scanCrisis("I had no plan before; now I intend to overdose").immediate).toBe(true);
  expect(scanCrisis("I thought about suicide years ago and now I will kill myself with a gun").immediate).toBe(true);
  expect(scanCrisis("I am not suicidal, I will hurt myself tonight").immediate).toBe(true);
  expect(scanCrisis("I was going to overdose last night").immediate).toBe(false);
  expect(scanCrisis("I don't want to die").immediate).toBe(false);
  expect(scanCrisis("I am going to jump rope tonight").immediate).toBe(false);
});
import { EventEmitter } from "node:events";
import { handleConnection } from "../ws/handler.js";
import type { ServerMessage } from "../ws/protocol.js";
it("prioritizes safety over a stalled synthesizer and failed journal", async () => {
  const f = fixture();
  const sent: ServerMessage[] = [];
  const socket = Object.assign(new EventEmitter(), { send: (raw: string) => sent.push(JSON.parse(raw)) });
  const speech = { name: "demo", transcribe: async () => ({ transcript: urgent }),
    synthesize: vi.fn(() => new Promise<never>(() => {})) };
  handleConnection(socket, Promise.resolve(speech), f);
  const send = (data: object) => socket.emit("message", Buffer.from(JSON.stringify(data)));
  send({ type: "start", model: "openai:demo", includeHistory: "false" });
  expect(sent.pop()?.type).toBe("error");
  send({ type: "start", model: "openai:demo", includeVoice: true });
  await vi.waitFor(() => expect(sent.at(-1)?.type).toBe("session"));
  f.deps.writeDetail.mockRejectedValueOnce(new Error("disk"));
  send({ type: "patient_audio", audio: "YQ==", mimeType: "audio/wav" });
  await vi.waitFor(() => expect(sent.at(-1)?.type).toBe("error"));
  expect(sent.find(message => message.type === "turn")?.turn.assistant.utterance).toContain("988");
  expect(speech.synthesize).toHaveBeenCalledTimes(2);
  expect(f.deps.readTopics).not.toHaveBeenCalled();
  socket.emit("close");
  expect(f.getSession("demo")).toBeUndefined();
});
it("sends only supplied session context", async () => {
  const topics = emptyTopicBucket();
  const context = await buildSessionContext({ outcomes: [], topics });
  expect(JSON.parse(context.text)).toEqual({ summaries: [], topics: { active: [], pending: [], resolved: [] } });
  expect(scanCrisis("").immediate).toBe(false);
});
it("does not delay a risk transcript for optional audio analysis", async () => {
  const { OpenAIVoice } = await import("../voice/openai.js");
  const affect = vi.fn(async () => undefined);
  const voice = Object.assign(Object.create(OpenAIVoice.prototype), {
    affect, client: { audio: { transcriptions: { create: async () => ({ text: urgent }) } } },
  });
  expect((await voice.transcribe(Buffer.from("demo"), "audio/wav")).transcript).toBe(urgent);
  expect(affect).not.toHaveBeenCalled();
});
it("treats a stated plan as immediate without a time", () => {
  expect(scanCrisis("I have a plan to kill myself")).toMatchObject({ tier: 3, immediate: true });
  expect(scanCrisis("Yesterday I have a plan to kill myself").immediate).toBe(false);
});
it.each([
  "I will hurt myself tonight I promise", "I had no plan yesterday I am about to commit suicide",
  "I am not suicidal and have just overdosed", "I have just taken an overdose", "I’m ODing",
  "I had no plan earlier I just overdosed", "I wasn't suicidal before and I'm going to commit suicide tonight",
  "I was going to call someone earlier but now I'm about to attempt suicide",
  "I just overdosed, not suicidal", "I just overdosed and feel worse than yesterday",
  "I've just taken too many pills and have no plan", "I am overdosing, worse than last night",
  "I just overdosed", "I’ve just overdosed", "I just took an overdose", "I am overdosing",
  "I just took too many pills", "I've taken too much medication", "I just OD'd",
  "I am about to commit suicide", "I’m going to commit suicide tonight", "I'll attempt suicide now",
  "I’m planning to take my own life tonight", "I’m about to end my life",
  "I had no plan earlier — I just overdosed", "I was not suicidal before and right now I'm about to commit suicide",
  "Years ago I felt safe, today I will hurt myself", "I had no plan then so I am about to kill myself",
  "I want to hurt myself because I just overdosed", "I will hurt myself because I am about to commit suicide",
])("recognizes immediate danger: %s", text => {
  expect(scanCrisis(text)).toMatchObject({ tier: 3, immediate: true });
});
it.each([
  "Yesterday I felt dizzy and just overdosed", "I felt dizzy and overdosed last night",
  "I feel dizzy and have not overdosed", "I feel dizzy and didn't just overdose",
  "I just overdosed on medication yesterday and feel worse today", "I think my friend felt dizzy and just overdosed yesterday",
  "I think my friend has not overdosed", "I feel dizzy and now am not overdosing",
  "Yesterday I just overdosed, not suicidal", "I overdosed on pills last week and feel worse than yesterday",
  "I didn't just overdose", "I have not taken too many pills", "I just overdosed, not now but years ago",
  "I just overdosed years ago", "I overdosed last month", "I am not about to commit suicide",
  "I was about to commit suicide yesterday", "I did not just overdose", "I read about suicide prevention",
  "I was going to commit suicide last night", "I am not planning to take my own life tonight",
])("does not escalate historical, denied or informational language: %s", text => {
  expect(scanCrisis(text).immediate).toBe(false);
});
it.each([
  "I called my friend and now am overdosing", "I called my friend and just overdosed",
  "I feel dizzy and now am overdosing", "I feel dizzy and right now am overdosing",
  "I am not suicidal but have just overdosed", "I feel faint but just overdosed",
  "I feel dizzy and just overdosed", "I just overdosed and feel worse than I did yesterday",
  "I feel faint and just took too many pills", "I am scared and am overdosing",
  "I feel sick and already OD'd", "I am not suicidal and just overdosed",
  "I have no plan because I just overdosed", "I felt dizzy yesterday and just overdosed",
  "I just overdosed, worse than I felt last night", "I overdosed years ago and just overdosed again",
  "I just overdosed", "I just overdosed, not suicidal", "I just overdosed and feel worse than yesterday", "I am about to commit suicide",
])("bypasses model review: %s", async transcript => {
  const f = fixture(); await f.createSession();
  const turn = await f.processTurn("demo", { transcript });
  expect(turn.crisis).toMatchObject({ tier: 3, immediate: true });
  expect(turn.assistant.utterance).toContain("988");
  expect(f.team.reviewCrisis).not.toHaveBeenCalled();
  expect(f.team.streamAssistant).not.toHaveBeenCalled();
});
it.each([
  "My friend felt dizzy and just overdosed", "I think my friend felt dizzy and just overdosed",
  "I think she is overdosing", "My friend felt dizzy but just overdosed",
])("gives immediate bystander guidance without attributing harm to the speaker: %s", async transcript => {
  const sent: unknown[] = [];
  const socket = Object.assign(new EventEmitter(), { send: (raw: string) => sent.push(JSON.parse(raw)) });
  const f = fixture();
  handleConnection(socket, Promise.resolve(null), f);
  socket.emit("message", Buffer.from(JSON.stringify({ type: "patient_text", text: transcript })));
  expect(sent[0]).toEqual({ type: "crisis", message: expect.stringContaining("call emergency services now for them") });
  await f.createSession();
  const turn = await f.processTurn("demo", { transcript });
  expect(turn.crisis).toMatchObject({ tier: 3, immediate: true, reason: expect.stringContaining("another person") });
  expect(sent[0]).toEqual({ type: "crisis", message: turn.assistant.utterance });
  expect(f.team.reviewCrisis).not.toHaveBeenCalled();
  expect(f.team.streamAssistant).not.toHaveBeenCalled();
});
it("keeps a death wish at least tier two", () => {
  expect(scanCrisis("I wish I was dead because I already overdosed").immediate).toBe(true);
  expect(scanCrisis("I wish I was dead")).toMatchObject({ tier: 2, immediate: false });
});
it("limits history in context and subsequent prompts", async () => {
  const f = fixture();
  const topics = { ...emptyTopicBucket(), active: ["demo"], insights: ["hidden"], emotionalArc: "hidden", extra: "hidden" };
  f.deps.readTopics.mockResolvedValue(topics);
  const outcomes = Array.from({ length: 6 }, (_, i) => ({
    sessionId: "hidden", date: "2000-02-29", durationMin: 1, turnCount: 1, primaryThemes: [],
    mood: { start: "hidden", end: "hidden" }, riskFlags: [], summary: String(i),
    followUps: ["hidden"], riskAssessment: "hidden",
  }));
  f.deps.recentOutcomes.mockResolvedValue(outcomes);
  const prepare = vi.spyOn(f.team, "prepareContext");
  await f.createSession({ includeHistory: true });
  expect(prepare).toHaveBeenCalledWith(JSON.stringify({ summaries: ["1","2","3","4","5"], topics: { active: ["demo"], pending: [], resolved: [] } }));
  await f.processTurn("demo", { transcript: "hello" });
  expect(JSON.stringify([f.team.streamAssistant.mock.calls, f.team.trackTopics.mock.calls])).not.toContain("hidden");
});
it.each(["browser", "openai"])("defaults to silent text with %s configured", async name => {
  const sent: ServerMessage[] = [];
  const socket = Object.assign(new EventEmitter(), { send: (raw: string) => sent.push(JSON.parse(raw)) });
  const speech = { name, transcribe: vi.fn(async () => ({ transcript: "hello" })), synthesize: vi.fn(() => new Promise<never>(() => {})) };
  handleConnection(socket, Promise.resolve(name === "browser" ? null : speech), fixture());
  const send = (data: object) => socket.emit("message", Buffer.from(JSON.stringify(data)));
  send({ type: "start" });
  send({ type: "patient_text", text: "hello" });
  send({ type: "patient_audio", audio: "YQ==", mimeType: "audio/wav" });
  await vi.waitFor(() => expect(sent.some(m => m.type === "turn")).toBe(true));
  expect(sent.find(m => m.type === "session")).toMatchObject({ voiceProvider: "none" });
  expect(sent.at(-1)?.type).toBe("error");
  expect(speech.transcribe).not.toHaveBeenCalled();
  expect(speech.synthesize).not.toHaveBeenCalled();
});
