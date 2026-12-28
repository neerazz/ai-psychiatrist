// Mic capture → 16-bit PCM WAV (so Gemini/OpenAI get a format they accept),
// plus thin wrappers over the browser's Web Speech API for the fallback path.

function floatToPcm16(float32: Float32Array): Int16Array {
  const out = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]!));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

function encodeWav(chunks: Float32Array[], sampleRate: number): ArrayBuffer {
  const length = chunks.reduce((n, c) => n + c.length, 0);
  const merged = new Float32Array(length);
  let off = 0;
  for (const c of chunks) {
    merged.set(c, off);
    off += c.length;
  }
  const pcm = floatToPcm16(merged);
  const buf = new ArrayBuffer(44 + pcm.length * 2);
  const view = new DataView(buf);
  const writeStr = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(o + i, s.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + pcm.length * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, pcm.length * 2, true);
  let p = 44;
  for (let i = 0; i < pcm.length; i++, p += 2) view.setInt16(p, pcm[i]!, true);
  return buf;
}

export class MicRecorder {
  private ctx?: AudioContext;
  private stream?: MediaStream;
  private node?: ScriptProcessorNode;
  private source?: MediaStreamAudioSourceNode;
  private sink?: GainNode;
  private chunks: Float32Array[] = [];
  private sampleRate = 44100;

  private generation = 0;

  async start(): Promise<void> {
    this.cancel();
    const generation = this.generation;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (generation !== this.generation) {
      stream.getTracks().forEach(track => track.stop());
      throw new Error("Capture cancelled");
    }
    this.stream = stream;
    try {
      this.ctx = new AudioContext();
      this.sampleRate = this.ctx.sampleRate;
      this.source = this.ctx.createMediaStreamSource(this.stream);
      this.node = this.ctx.createScriptProcessor(4096, 1, 1);
      this.chunks = [];
      this.node.onaudioprocess = (e) => {
        this.chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
      };
      // Route through a muted gain so processing fires without echoing to speakers.
      this.sink = this.ctx.createGain();
      this.sink.gain.value = 0;
      this.source.connect(this.node);
      this.node.connect(this.sink);
      this.sink.connect(this.ctx.destination);
    } catch (error) {
      this.cancel();
      throw error;
    }
  }

  cancel(): void {
    this.generation++;
    this.stream?.getTracks().forEach(track => track.stop());
    this.stream = undefined;
    if (this.node) this.node.onaudioprocess = null;
    this.node?.disconnect();
    this.source?.disconnect();
    this.sink?.disconnect();
    this.node = this.source = this.sink = undefined;
    this.chunks = [];
    void this.ctx?.close().catch(() => undefined);
    this.ctx = undefined;
  }

  async stop(): Promise<Blob> {
    const chunks = this.chunks;
    this.cancel();
    return new Blob([encodeWav(chunks, this.sampleRate)], { type: "audio/wav" });
  }
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onloadend = () => resolve((r.result as string).split(",")[1] ?? "");
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
}

export function playBase64Audio(b64: string, mimeType: string, signal: AbortSignal): void {
  if (signal.aborted) return;
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: mimeType }));
  const audio = new Audio(url);
  let finished = false;
  const done = () => {
    if (finished) return;
    finished = true;
    signal.removeEventListener("abort", stop);
    audio.onended = audio.onerror = null;
    URL.revokeObjectURL(url);
    document.body.classList.remove("speaking");
  };
  const stop = () => {
    audio.pause();
    done();
    audio.removeAttribute("src");
    audio.load();
  };
  signal.addEventListener("abort", stop, { once: true });
  audio.onended = done;
  audio.onerror = done;
  document.body.classList.add("speaking");
  void audio.play().catch(done);
}

// ── Browser-native fallback (Web Speech API) ────────────────────────
/* eslint-disable @typescript-eslint/no-explicit-any */
export function browserSpeechSupported(): boolean {
  return !!((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
}

export function recognizeOnce(signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const Ctor = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!Ctor) return reject(new Error("SpeechRecognition unsupported"));
    const rec = new Ctor();
    rec.lang = "en-US";
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (e: any) => resolve(e.results[0][0].transcript as string);
    rec.onerror = (e: any) => reject(new Error(e.error || "recognition error"));
    const abort = () => {
      rec.onresult = null;
      rec.abort();
      reject(new Error("Capture cancelled"));
    };
    signal.addEventListener("abort", abort, { once: true });
    rec.onend = () => {
      signal.removeEventListener("abort", abort);
      reject(new Error("No speech detected"));
    };
    rec.start();
  });
}

export function speak(text: string, signal: AbortSignal): void {
  if (signal.aborted) return;
  try {
    const u = new SpeechSynthesisUtterance(text);
    u.rate = 0.98;
    u.pitch = 1;
    u.onstart = () => {
      if (!signal.aborted) document.body.classList.add("speaking");
    };
    u.onend = u.onerror = () => {
      if (!signal.aborted) document.body.classList.remove("speaking");
    };
    window.speechSynthesis.speak(u);
  } catch {
    /* TTS unavailable */
  }
}
/* eslint-enable @typescript-eslint/no-explicit-any */
