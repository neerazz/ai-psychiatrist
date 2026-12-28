import type { ClientMessage, ServerMessage } from "./types.js";

export class SessionSocket {
  private ws?: WebSocket;

  constructor(private onMessage: (m: ServerMessage) => void, private onClose: () => void) {}

  connect(credential: string): Promise<void> {
    const proto = location.protocol === "https:" ? "wss" : "ws";
    const url = `${proto}://${location.host}/ws`;
    this.ws = new WebSocket(url, ["session", credential]);
    return new Promise((resolve, reject) => {
      if (!this.ws) return reject(new Error("no socket"));
      this.ws.onopen = () => resolve();
      this.ws.onerror = () => reject(new Error("WebSocket connection failed"));
      this.ws.onclose = () => this.onClose();
      this.ws.onmessage = (ev) => {
        try {
          this.onMessage(JSON.parse(ev.data as string) as ServerMessage);
        } catch {
          /* ignore malformed */
        }
      };
    });
  }

  send(m: ClientMessage): void {
    this.ws?.send(JSON.stringify(m));
  }

  close(): void {
    this.ws?.close();
  }
}