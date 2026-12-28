// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { App } from "./App.js";
import { speak, playBase64Audio } from "./audio.js";

const send = vi.hoisted(() => vi.fn());
vi.mock("./audio.js", async original => ({
  ...await original<typeof import("./audio.js")>(),
  browserSpeechSupported: () => true, speak: vi.fn(), playBase64Audio: vi.fn(),
}));
vi.mock("./ws.js", () => ({ SessionSocket: class {
  constructor(private receive: (m: object) => void) {}
  async connect() {}
  close() {}
  send(message: object) {
    send(message);
    this.receive({ type: "session", opening: "Hello", voiceProvider: "browser" });
    this.receive({ type: "assistant_audio", audio: "YQ==", mimeType: "audio/wav" });
  }
} }));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });
it.each([false, true])("gates browser speech and mic on session consent: %s", async opted => {
  vi.stubGlobal("fetch", async () => ({ ok: true, json: async () => ({
    models: [{ provider: "openai", model: "demo", label: "Demo" }], voiceProvider: "browser",
  }) }));
  render(<App />);
  await screen.findByText("Demo");
  fireEvent.change(screen.getByLabelText(/Server session token/), { target: { value: "a".repeat(40) } });
  if (opted) fireEvent.click(screen.getByLabelText(/Enable voice/));
  fireEvent.click(screen.getByText("Begin session"));
  await waitFor(() => expect(send).toHaveBeenCalledWith(expect.objectContaining({ includeVoice: opted })));
  expect(speak).toHaveBeenCalledTimes(opted ? 1 : 0);
  expect(Boolean(screen.queryByText("Speak"))).toBe(opted);
  expect(playBase64Audio).not.toHaveBeenCalled();
});
