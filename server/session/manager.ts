import { randomUUID } from "node:crypto";
import { config } from "../config.js";
import { buildSessionContext, topicLabels, type SessionContext } from "../agents/context-fetcher.js";
import { scanCrisis, shouldRunAiCrisisReview } from "../agents/crisis-detector.js";
import {
  createAssistantTeam,
  type AssistantTeam,
} from "../deepagents/team.js";
import {
  listAvailableModels,
  modelSpec,
  resolveModelSelection,
  type ModelOption,
} from "../deepagents/runtime.js";
import { appendOutcome, recentOutcomes, writeDetail } from "./store.js";
import { filePath, history, localDay, sessions } from "./journal.js";
import {
  TopicStore,
  emptyTopicBucket,
  mergeTopicBucket,
  type TopicBucket,
} from "./topic-store.js";
import type {
  AffectSignals,
  CrisisAssessment,
  DetailRecord,
  RiskFlag,
  SessionOutcome,
  Turn,
} from "./types.js";

const DISCLAIMER =
  "Mind Space is an AI therapy companion, not a licensed clinician or medical care. " +
  "It cannot diagnose or advise medication changes. If you may act on thoughts of harming " +
  "yourself or someone else, call emergency services or call/text 988 in the US and Canada.";

const CRISIS_MESSAGE =
  "I’m really glad you said this. I can’t keep you safe by myself—please call emergency services " +
  "now or call/text 988 in the US or Canada, and move near a trusted person while you do that. Are you able to make that call?";

export function crisisMessage(scan: ReturnType<typeof scanCrisis>): string {
  return scan.thirdPartyOverdose
    ? "If someone may have overdosed, call emergency services now for them. Give their location and follow the dispatcher's instructions."
    : CRISIS_MESSAGE;
}

export interface CreatedSession {
  sessionId: string;
  openingLine: string;
  disclaimer: string;
  model: string;
  record: DetailRecord;
}

export interface SessionManagerDependencies {
  models: ModelOption[];
  createTeam(model: ModelOption): Promise<AssistantTeam>;
  buildContext(input: {
    outcomes: SessionOutcome[];
    topics: TopicBucket;
  }): Promise<SessionContext>;
  recentOutcomes(limit?: number): Promise<SessionOutcome[]>;
  writeDetail(record: DetailRecord): Promise<void>;
  appendOutcome(outcome: SessionOutcome): Promise<void>;
  readTopics(): Promise<TopicBucket>;
  writeTopics(topics: TopicBucket): Promise<void>;
  now(): Date;
  newId(): string;
  voiceProvider: string;
}

function dialogue(turns: Turn[]): string {
  if (turns.length === 0) return "No dialogue yet.";
  return turns
    .map((turn) => `User: ${turn.patient.transcript}\nAssistant: ${turn.assistant.utterance}`)
    .join("\n\n");
}

function topicSnapshot(bucket: TopicBucket) {
  return {
    active: bucket.active,
    pending: bucket.pending,
    resolved: bucket.resolved,
    insights: bucket.insights,
    emotionalArc: bucket.emotionalArc,
  };
}

function crisisFromScan(scan: ReturnType<typeof scanCrisis>): CrisisAssessment {
  return {
    tier: scan.tier,
    immediate: scan.immediate,
    reason: scan.reason,
    ...(scan.tier > 0 ? { safetyNote: scan.reason } : {}),
  };
}

function riskFlags(turns: Turn[]): RiskFlag[] {
  const maxTier = Math.max(0, ...turns.map((turn) => turn.crisis.tier));
  if (maxTier === 0) return [];
  return [
    {
      kind: "crisis",
      severity: maxTier >= 3 ? "high" : maxTier === 2 ? "moderate" : "low",
      rationale:
        [...turns].reverse().find((turn) => turn.crisis.tier === maxTier)?.crisis.reason ??
        "Risk signal",
    },
  ];
}

export function createSessionManager(deps: SessionManagerDependencies) {
  const active = new Map<
    string,
    { record: DetailRecord; team: AssistantTeam; topics: TopicBucket }
  >();

  async function createSession(input: { requestedModel?: string; includeHistory?: boolean; includeVoice?: boolean } = {}): Promise<CreatedSession> {
    const selected = resolveModelSelection(input.requestedModel, deps.models);
    const team = await deps.createTeam(selected);
    const [outcomes, priorTopics] = input.includeHistory === true
      ? await Promise.all([deps.recentOutcomes(5), deps.readTopics()])
      : [[], emptyTopicBucket()] as [SessionOutcome[], TopicBucket];
    const topics = { ...emptyTopicBucket(), ...topicLabels(priorTopics) };
    const rawContext = await deps.buildContext({ outcomes, topics });
    const prepared = await team.prepareContext(rawContext.text);
    const sessionId = deps.newId();
    const startedAt = deps.now().toISOString();
    const openingLine = outcomes.length === 0
      ? "I’m Assistant, an AI therapy companion—not a licensed clinician. What feels most important to talk about today?"
      : "I’m glad you’re back. What feels most present for you today?";

    const record: DetailRecord = {
      config: {
        sessionId,
        startedAt,
        voiceProvider: input.includeVoice === true ? deps.voiceProvider : "none",
        provider: selected.provider,
        model: selected.model,
        modelLabel: selected.label,
        disclaimer: DISCLAIMER,
      },
      brief: { ...prepared, openingLine },
      context: {
        sources: input.includeHistory === true ? rawContext.sources : [],
        degraded: rawContext.degraded,
        ...(rawContext.degradedReason ? { degradedReason: rawContext.degradedReason } : {}),
        fetchedAt: rawContext.fetchedAt,
      },
      topicSnapshot: topicSnapshot(topics),
      turns: [],
    };
    await deps.writeDetail(record);
    active.set(sessionId, { record, team, topics });
    return {
      sessionId,
      openingLine,
      disclaimer: DISCLAIMER,
      model: modelSpec(selected),
      record,
    };
  }

  function getSession(sessionId: string): DetailRecord | undefined {
    return active.get(sessionId)?.record;
  }

  async function processTurn(
    sessionId: string,
    patient: { transcript: string; affect?: AffectSignals },
    onAssistantDelta: (text: string) => void = () => undefined,
    onImmediate: (turn: Turn) => void = () => undefined,
  ): Promise<Turn> {
    const state = active.get(sessionId);
    if (!state) throw new Error(`Unknown or ended session: ${sessionId}`);
    const scan = scanCrisis(patient.transcript);

    const recentDialogue = dialogue(state.record.turns.slice(-8));
    let crisis = crisisFromScan(scan);
    if (shouldRunAiCrisisReview(scan)) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const review = await Promise.race([
          state.team.reviewCrisis({ utterance: patient.transcript, recentDialogue }),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error("Review timeout")), 5000);
          }),
        ]);
        crisis = {
          tier: Math.max(scan.tier, review.tier) as CrisisAssessment["tier"],
          immediate: review.tier === 3, reason: review.concern, safetyNote: review.safetyNote,
        };
      } catch {
        crisis = { tier: 3, immediate: true, reason: "Safety review unavailable; prioritize human help." };
      } finally {
        clearTimeout(timer);
      }
    }

    if (crisis.immediate) {
      const turn: Turn = {
        index: state.record.turns.length,
        at: deps.now().toISOString(),
        patient: { transcript: patient.transcript, audioAffect: patient.affect },
        assistant: { utterance: crisisMessage(scan) },
        crisis,
        topics: topicSnapshot(state.topics),
      };
      state.record.turns.push(turn);
      onImmediate(turn);
      await deps.writeDetail(state.record);
      return turn;
    }

    const prompt = JSON.stringify({ brief: state.record.brief, topics: state.topics, recentDialogue,
      transcript: patient.transcript, safety: crisis });
    const utterance = await state.team.streamAssistant(prompt, onAssistantDelta);

    const update = await state.team.trackTopics({
      currentBucket: JSON.stringify(state.topics),
      latestExchange: `User: ${patient.transcript}\nAssistant: ${utterance}`,
    });
    state.topics = mergeTopicBucket(state.topics, update);
    await deps.writeTopics(state.topics);

    const turn: Turn = {
      index: state.record.turns.length,
      at: deps.now().toISOString(),
      patient: { transcript: patient.transcript, audioAffect: patient.affect },
      assistant: { utterance },
      crisis,
      topics: topicSnapshot(state.topics),
    };
    state.record.turns.push(turn);
    state.record.topicSnapshot = topicSnapshot(state.topics);
    await deps.writeDetail(state.record);
    return turn;
  }

  async function endSession(sessionId: string): Promise<SessionOutcome> {
    const state = active.get(sessionId);
    if (!state) throw new Error(`Unknown or ended session: ${sessionId}`);
    const endedAt = deps.now().toISOString();
    const analysis = await state.team.analyzeSession(dialogue(state.record.turns));
    const outcome: SessionOutcome = {
      sessionId,
      date: localDay(new Date(state.record.config.startedAt)),
      durationMin: Math.max(
        0,
        Math.round((Date.parse(endedAt) - Date.parse(state.record.config.startedAt)) / 60_000),
      ),
      turnCount: state.record.turns.length,
      primaryThemes: analysis.primaryThemes,
      mood: analysis.mood,
      riskFlags: riskFlags(state.record.turns),
      summary: analysis.summary,
      keyInsights: analysis.keyInsights,
      followUps: analysis.followUps,
      riskAssessment: analysis.riskAssessment,
    };
    state.record.endedAt = endedAt;
    state.record.outcome = outcome;
    await deps.writeDetail(state.record);
    await deps.appendOutcome(outcome);
    active.delete(sessionId);
    return outcome;
  }

  const pending = new Map<string, Promise<void>>();
  function enqueue<T>(id: string, job: () => Promise<T>): Promise<T> {
    const result = (pending.get(id) ?? Promise.resolve()).then(job);
    const clear = () => { if (pending.get(id) === tail) pending.delete(id); };
    const tail: Promise<void> = result.then(clear, clear);
    pending.set(id, tail);
    return result;
  }
  return {
    createSession, getSession,
    processTurn: (...args: Parameters<typeof processTurn>) => enqueue(args[0], () => processTurn(...args)),
    endSession: (id: string) => enqueue(id, () => endSession(id)),
    discardSession: (id: string) => active.delete(id),
  };
}

async function readTopics() {
  for (const dir of (await history()).reverse()) {
    try {
      return await new TopicStore(await filePath(dir, "topic-bucket.json")).read();
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    }
  }
  return emptyTopicBucket();
}
const defaultManager = createSessionManager({
  models: listAvailableModels(),
  createTeam: createAssistantTeam,
  buildContext: ({ outcomes, topics }) => buildSessionContext({ outcomes, topics }),
  recentOutcomes,
  writeDetail,
  appendOutcome,
  readTopics,
  writeTopics: async (topics) => {
    const dir = await sessions(localDay(new Date()));
    await new TopicStore(await filePath(dir, "topic-bucket.json", true)).write(topics);
  },
  now: () => new Date(),
  newId: () => `${localDay(new Date())}-${randomUUID().slice(0, 8)}`,
  voiceProvider: config.voice.provider,
});

export const createSession = defaultManager.createSession;
export const getSession = defaultManager.getSession;
export const processTurn = defaultManager.processTurn;
export const endSession = defaultManager.endSession;
export const discardSession = defaultManager.discardSession;
export { DISCLAIMER, CRISIS_MESSAGE };