import { useEffect, useRef, useState } from "react";
import {
  MicRecorder,
  blobToBase64,
  browserSpeechSupported,
  playBase64Audio,
  recognizeOnce,
  speak,
} from "./audio.js";
import { Conversation, type ConversationMessage } from "./components/Conversation.js";
import { CrisisPanel } from "./components/CrisisPanel.js";
import { ModelSelector, modelValue } from "./components/ModelSelector.js";
import { TopicDrawer } from "./components/TopicDrawer.js";
import { SessionSocket } from "./ws.js";
import type { ModelOption, ServerMessage, SessionOutcome, TopicSnapshot } from "./types.js";

const EMPTY_TOPICS: TopicSnapshot = {
  active: [],
  pending: [],
  resolved: [],
  insights: [],
  emotionalArc: "",
};

let nextMessageId = 0;
function messageId(prefix: string): string {
  nextMessageId += 1;
  return `${prefix}-${nextMessageId}`;
}

export function App() {
  const [credential, setCredential] = useState("");
  const [includeVoice, setIncludeVoice] = useState(false);
  const [voiceProvider, setVoiceProvider] = useState("");
  const [includeHistory, setIncludeHistory] = useState(false);
  const [ending, setEnding] = useState(false);
  const capture = useRef<AbortController | null>(null);
  const [models, setModels] = useState<ModelOption[]>([]);
  const [selectedModel, setSelectedModel] = useState("");
  const [active, setActive] = useState(false);
  const [starting, setStarting] = useState(false);
  const [messages, setMessages] = useState<ConversationMessage[]>([]);
  const [topics, setTopics] = useState<TopicSnapshot>(EMPTY_TOPICS);
  const [crisisTier, setCrisisTier] = useState(0);
  const [status, setStatus] = useState("Loading models…");
  const [disclaimer, setDisclaimer] = useState(
    "Mind Space is an AI therapy companion, not a licensed clinician or medical care.",
  );
  const [text, setText] = useState("");
  const [recording, setRecording] = useState(false);
  const [outcome, setOutcome] = useState<SessionOutcome | null>(null);
  const socketRef = useRef<SessionSocket | null>(null);
  const playback = useRef<AbortController | null>(null);
  const providerRef = useRef("none");
  const recorderRef = useRef(new MicRecorder());

  function stopCapture() {
    capture.current?.abort();
    capture.current = null;
    recorderRef.current.cancel();
    setRecording(false);
    document.body.classList.remove("listening");
  }

  function stopMedia() {
    playback.current?.abort();
    playback.current = null;
    if (providerRef.current === "browser") window.speechSynthesis?.cancel();
    providerRef.current = "none";
    document.body.classList.remove("speaking");
    stopCapture();
  }

  function exitSession() {
    const socket = socketRef.current;
    socketRef.current = null;
    stopMedia();
    socket?.close();
    setActive(false);
    setStarting(false);
    setEnding(false);
  }

  useEffect(() => {
    window.addEventListener("pagehide", exitSession);
    let live = true;
    void fetch("/api/models")
      .then(async (response) => {
        if (!response.ok) throw new Error(`Model request failed (${response.status})`);
        return (await response.json()) as { models: ModelOption[]; voiceProvider: string };
      })
      .then(({ models: available, voiceProvider }) => {
        if (!live) return;
        setVoiceProvider(voiceProvider);
        setModels(available);
        setSelectedModel(available[0] ? modelValue(available[0]) : "");
        setStatus(available.length ? "" : "No model provider is configured.");
      })
      .catch((error: Error) => {
        if (live) setStatus(error.message);
      });
    return () => {
      live = false;
      window.removeEventListener("pagehide", exitSession);
      exitSession();
    };
  }, []);

  function settleStreamingMessage(finalText: string): void {
    setMessages((current) => {
      const last = current.at(-1);
      if (last?.id === "assistant-stream") {
        return [...current.slice(0, -1), { ...last, id: messageId("assistant"), text: finalText }];
      }
      return [...current, { id: messageId("assistant"), role: "assistant", text: finalText }];
    });
  }

  function handleServerMessage(message: ServerMessage): void {
    // End keeps the socket open for the outcome, but revokes voice immediately.
    const signal = playback.current?.signal;
    switch (message.type) {
      case "session":
        if (!signal) return;
        providerRef.current = includeVoice && message.voiceProvider === voiceProvider ? voiceProvider : "none";
        setDisclaimer(message.disclaimer);
        setMessages([{ id: messageId("assistant"), role: "assistant", text: message.opening }]);
        setActive(true);
        setStarting(false);
        setStatus("");
        if (providerRef.current === "browser") speak(message.opening, signal);
        break;
      case "patient_transcript":
        setMessages((current) => [
          ...current,
          { id: messageId("user"), role: "user", text: message.text },
        ]);
        break;
      case "assistant_delta":
        if (!signal) return;
        document.body.classList.add("speaking");
        setMessages((current) => {
          const last = current.at(-1);
          if (last?.id === "assistant-stream") {
            return [...current.slice(0, -1), { ...last, text: last.text + message.text }];
          }
          return [
            ...current,
            { id: "assistant-stream", role: "assistant", text: message.text },
          ];
        });
        break;
      case "assistant_audio":
        if (signal && ["openai", "gemini"].includes(providerRef.current)) {
          playBase64Audio(message.audio, message.mimeType, signal);
        }
        break;
      case "crisis":
        setCrisisTier(3);
        setStatus(message.message);
        break;
      case "turn":
        if (!signal) return;
        document.body.classList.remove("speaking", "listening");
        settleStreamingMessage(message.turn.assistant.utterance);
        setTopics(message.turn.topics);
        setCrisisTier(previous => previous === 3 ? 3 : message.turn.crisis.tier);
        setStatus("");
        if (providerRef.current === "browser") speak(message.turn.assistant.utterance, signal);
        break;
      case "outcome":
        exitSession();
        setOutcome(message.outcome);
        setStatus("Session ended.");
        break;
      case "status":
        setStatus(message.message);
        break;
      case "error":
        if (!signal) exitSession();
        setStatus(`Error: ${message.message}`);
        setStarting(false);
        break;
    }
  }

  async function startSession(): Promise<void> {
    if (!selectedModel || starting) return;
    if (socketRef.current) exitSession();
    playback.current = new AbortController();
    setStarting(true);
    setOutcome(null);
    setCrisisTier(0);
    setTopics(EMPTY_TOPICS);
    setMessages([]);
    setText("");
    setStatus("Preparing your session…");
    const socket = new SessionSocket(message => {
      if (socketRef.current === socket) handleServerMessage(message);
    }, () => {
      if (socketRef.current !== socket) return;
      socketRef.current = null;
      stopMedia();
      setActive(false);
      setStarting(false);
      setEnding(false);
      setStatus("Disconnected. Check the session token and server.");
    });
    socketRef.current = socket;
    try {
      await socket.connect(credential);
      if (socketRef.current !== socket) return;
      socket.send({ type: "start", model: selectedModel, includeHistory, includeVoice });
      setIncludeVoice(false);
      setCredential("");
      setIncludeHistory(false);
    } catch (error) {
      if (socketRef.current !== socket) return;
      exitSession();
      setStatus((error as Error).message);
    }
  }

  function sendPatientText(value: string): void {
    const clean = value.trim();
    if (!clean || !socketRef.current || !playback.current) return;
    setMessages((current) => [
      ...current,
      { id: messageId("user"), role: "user", text: clean },
    ]);
    socketRef.current.send({ type: "patient_text", text: clean });
    setText("");
    setStatus("Assistant is listening…");
  }

  async function useMicrophone(): Promise<void> {
    if (!active || ending || providerRef.current === "none") return;
    const controller = capture.current ?? new AbortController();
    const { signal } = controller;
    if (capture.current && !recording) return;
    capture.current = controller;
    try {
      if (providerRef.current === "browser") {
        setStatus("Listening…");
        document.body.classList.add("listening");
        const transcript = await recognizeOnce(signal);
        if (!signal.aborted) sendPatientText(transcript);
      } else if (!recording) {
        await recorderRef.current.start();
        if (signal.aborted) return;
        setRecording(true);
        document.body.classList.add("listening");
        setStatus("Listening… click again to send.");
        return;
      } else {
        setRecording(false);
        document.body.classList.remove("listening");
        setStatus("Transcribing…");
        const audio = await blobToBase64(await recorderRef.current.stop());
        if (!signal.aborted) socketRef.current?.send({ type: "patient_audio", audio, mimeType: "audio/wav" });
      }
    } catch (error) {
      if (!signal.aborted) setStatus(`Microphone: ${(error as Error).message}`);
    }
    if (!signal.aborted) stopCapture();
  }

  function endSession(): void {
    stopMedia();
    setEnding(true);
    setStatus("Wrapping up…");
    try {
      socketRef.current?.send({ type: "end" });
    } catch {
      exitSession();
      setStatus("End request failed. Disconnected.");
    }
  }

  const micAvailable = providerRef.current !== "none" && (providerRef.current !== "browser" || browserSpeechSupported());

  return (
    <main className="app-shell">
      <header className="topbar">
        <div>
          <span className="eyebrow">Mind Space</span>
          <h1>AI <em>Companion</em></h1>
        </div>
        <ModelSelector
          models={models}
          value={selectedModel}
          onChange={setSelectedModel}
          disabled={active || starting}
        />
      </header>

      <section className="presence" aria-hidden="true">
        <div className="orb" />
        <span>{active ? "Assistant is with you" : "A quiet place to talk"}</span>
      </section>

      <p className="disclaimer">{disclaimer}</p>
      <CrisisPanel tier={crisisTier} />

      <div className="workspace">
        <section className="session-card">
          <Conversation messages={messages} />
          <div className="status" role="status" aria-live="polite">{status}</div>

          {!active && <div>
            <p>Sessions are saved in plain text under ~/journal. Messages go to the selected model. Speech may use a separate cloud provider.</p>
            <label>Server session token (SESSION_TOKEN)
              <input type="password" autoComplete="off" disabled={starting} value={credential}
                onChange={event => setCredential(event.target.value)} />
            </label>
            <label><input type="checkbox" checked={includeVoice} disabled={starting || !voiceProvider}
              onChange={event => setIncludeVoice(event.target.checked)} />
              Enable voice for this session ({voiceProvider}). Replies will play aloud. Microphone audio and reply text may go to a cloud service, even in browser mode.
            </label>
            <label><input type="checkbox" checked={includeHistory} disabled={starting}
              onChange={event => setIncludeHistory(event.target.checked)} />
              Share up to five previous session summaries and the latest topics with the selected model for this session.
            </label>
          </div>}
          {!active ? (
            <button
              className="primary-action"
              type="button"
              disabled={!selectedModel || starting || !/^[\w-]{32,128}$/.test(credential)}
              onClick={() => void startSession()}
            >
              {starting ? "Preparing…" : "Begin session"}
            </button>
          ) : (
            <fieldset disabled={ending} className="composer">
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  sendPatientText(text);
                }}
              >
                <label className="sr-only" htmlFor="message">What’s on your mind?</label>
                <input
                  id="message"
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                  placeholder="What’s on your mind?"
                  autoComplete="off"
                />
                <button type="submit" disabled={!text.trim()}>Send</button>
              </form>
              <div className="session-actions">
                {micAvailable ? (
                  <button
                    className={recording ? "mic recording" : "mic"}
                    type="button"
                    onClick={() => void useMicrophone()}
                    aria-pressed={recording}
                  >
                    {recording ? "Stop & send" : "Speak"}
                  </button>
                ) : null}
                <button className="end-session" type="button" onClick={endSession}>End session</button>
              </div>
            </fieldset>
          )}
        </section>
        <TopicDrawer topics={topics} />
      </div>

      {outcome ? (
        <section className="outcome" aria-labelledby="summary-title">
          <span className="eyebrow">Session reflection</span>
          <h2 id="summary-title">What we held today</h2>
          <p>{outcome.summary}</p>
          {outcome.followUps.length ? (
            <div>
              <h3>Carry forward</h3>
              <ul>{outcome.followUps.map((item) => <li key={item}>{item}</li>)}</ul>
            </div>
          ) : null}
        </section>
      ) : null}
    </main>
  );
}
