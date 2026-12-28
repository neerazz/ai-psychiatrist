// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { App } from "./App.js";
import { speak, playBase64Audio } from "./audio.js";

const send = vi.hoisted(() => vi.fn());
vi.mock("./audio.js", async original => {
  const audio = await original<typeof import("./audio.js")>();
  return {
    ...audio, speak: vi.fn(audio.speak), playBase64Audio: vi.fn(audio.playBase64Audio),
    browserSpeechSupported: () => true,
  };
});
const closeSocket = vi.fn();
let receive: (message: object) => void;
let disconnect: () => void;
let provider = "browser";
vi.mock("./ws.js", () => ({ SessionSocket: class {
  constructor(onMessage: typeof receive, onClose: typeof disconnect) {
    receive = onMessage;
    disconnect = onClose;
  }
  async connect() {}
  close = closeSocket;
  send(message: object) {
    send(message);
    if (!("type" in message) || message.type !== "start") return;
    receive({ type: "session", opening: "Hello", voiceProvider: provider });
    receive({ type: "assistant_audio", audio: "YQ==", mimeType: "audio/wav" });
  }
} }));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });
async function begin(opted: boolean, voice = "browser") {
  provider = voice;
  vi.stubGlobal("fetch", async () => ({ ok: true, json: async () => ({
    models: [{ provider: "openai", model: "demo", label: "Demo" }], voiceProvider: provider,
  }) }));
  const view = render(<App />);
  await screen.findByText("Demo");
  fireEvent.change(screen.getByLabelText(/Server session token/), { target: { value: "a".repeat(40) } });
  if (opted) fireEvent.click(screen.getByLabelText(/Enable voice/));
  fireEvent.click(screen.getByText("Begin session"));
  await waitFor(() => expect(send).toHaveBeenCalledWith(expect.objectContaining({ includeVoice: opted })));
  return view;
}

it.each([false, true])("gates browser speech and mic on session consent: %s", async opted => {
  await begin(opted);
  expect(speak).toHaveBeenCalledTimes(opted ? 1 : 0);
  expect(Boolean(screen.queryByText("Speak"))).toBe(opted);
  expect(playBase64Audio).not.toHaveBeenCalled();
});
it.each(["server", "send"])("closes on End failure (%s) and restarts without stale input or consent", async failure => {
  await begin(true);
  const stale = receive;
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "old draft" } });
  if (failure === "send") send.mockImplementationOnce(() => { throw new Error("send failed"); });
  fireEvent.click(screen.getByText("End session"));
  if (failure === "server") act(() => receive({ type: "error", message: "end failed" }));
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(closeSocket).toHaveBeenCalledOnce();
  expect(screen.getByRole("status").textContent).toMatch(/failed/i);
  expect((screen.getByText("Begin session") as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText(/Server session token/), { target: { value: "b".repeat(40) } });
  fireEvent.click(screen.getByText("Begin session"));
  expect((await screen.findByRole("textbox") as HTMLInputElement).value).toBe("");
  expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ type: "start", includeVoice: false, includeHistory: false }));
  act(() => stale({ type: "session", opening: "Late", voiceProvider: provider }));
  expect(screen.queryByText("Late")).toBeNull();
  expect(speak).toHaveBeenCalledOnce();
  act(() => receive({ type: "assistant_delta", text: "New reply" }));
  expect(screen.getByText("New reply")).toBeTruthy();
});

const stops = ["end", "pagehide", "unmount", "disconnect", "outcome"];
function stop(reason: string, unmount: () => void) {
  act(() => {
    if (reason === "end") fireEvent.click(screen.getByText("End session"));
    if (reason === "pagehide") window.dispatchEvent(new Event("pagehide"));
    if (reason === "unmount") unmount();
    if (reason === "disconnect") disconnect();
    if (reason === "outcome") receive({ type: "outcome", outcome: { summary: "Done", followUps: [] } });
    receive({ type: "session", opening: "Late", voiceProvider: provider });
    receive({ type: "turn", turn: { assistant: { utterance: "Late" }, topics: {
      active: [], pending: [], resolved: [], insights: [], emotionalArc: "",
    }, crisis: { tier: 0 } } });
    receive({ type: "assistant_audio", audio: "YQ==", mimeType: "audio/wav" });
  });
}

it.each(stops)("aborts recognition and cancels queued speech on %s", async reason => {
  const abort = vi.fn(), cancel = vi.fn(), enqueue = vi.fn();
  vi.stubGlobal("SpeechRecognition", class { start() {} abort = abort; });
  vi.stubGlobal("SpeechSynthesisUtterance", class {});
  vi.stubGlobal("speechSynthesis", { speak: enqueue, cancel });
  const { unmount } = await begin(true);
  fireEvent.click(screen.getByText("Speak"));
  expect(enqueue).toHaveBeenCalledTimes(1);
  cancel.mockClear();
  stop(reason, unmount);
  expect(abort).toHaveBeenCalled();
  expect(cancel).toHaveBeenCalled();
  expect(enqueue).toHaveBeenCalledTimes(1);
  enqueue.mock.calls[0]![0].onstart?.();
  expect(document.body.classList.contains("speaking")).toBe(false);
});

it.each(stops)("stops overlapping audio and rejects late replies on %s", async reason => {
  const pause = vi.fn(), revoke = vi.fn(), play = vi.fn(async () => {});
  vi.stubGlobal("URL", class extends URL { static createObjectURL = vi.fn(() => "blob:test"); static revokeObjectURL = revoke; });
  vi.stubGlobal("Audio", class { play = play; pause = pause; removeAttribute() {} load() {} });
  const trackStop = vi.fn();
  let grant!: () => void;
  const permission = new Promise<void>(resolve => { grant = resolve; });
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: async () => {
    await permission;
    return { getTracks: () => [{ stop: trackStop }] };
  } } });
  const { unmount } = await begin(true, "openai");
  fireEvent.click(screen.getByText("Speak"));
  act(() => receive({ type: "assistant_audio", audio: "YQ==", mimeType: "audio/wav" }));
  expect(play).toHaveBeenCalledTimes(2);
  stop(reason, unmount);
  await act(async () => { grant(); });
  expect(trackStop).toHaveBeenCalledTimes(1);
  expect(pause).toHaveBeenCalledTimes(2);
  expect(revoke).toHaveBeenCalledTimes(2);
  expect(play).toHaveBeenCalledTimes(2);
  expect(document.body.classList.contains("speaking")).toBe(false);
});
