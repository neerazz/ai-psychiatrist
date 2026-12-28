import { readFile, rename, writeFile } from "node:fs/promises";
import { detailDir, filePath, history, localDay, sessions } from "./journal.js";
import type { DetailRecord, SessionOutcome } from "./types.js";

// Serialize writes to the system-of-record so concurrent session ends
// can't clobber each other's append.
let sorLock: Promise<unknown> = Promise.resolve();

/** Atomic write: write to a temp file then rename over the target. */
async function atomicWriteJson(path: string, data: unknown): Promise<void> {
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmp, JSON.stringify(data, null, 2), { flag: "wx", mode: 0o600 });
  await rename(tmp, path);
}

export async function writeDetail(record: DetailRecord): Promise<void> {
  const dir = await sessions(localDay(new Date(record.config.startedAt)));
  await atomicWriteJson(await filePath(await detailDir(dir, true), `${record.config.sessionId}.json`, true), record);
}

export async function readDetail(sessionId: string): Promise<DetailRecord | null> {
  for (const dir of (await history()).reverse()) {
    try {
      const path = await filePath(await detailDir(dir), `${sessionId}.json`);
      return JSON.parse(await readFile(path, "utf8")) as DetailRecord;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    }
  }
  return null;
}

export async function readSystemOfRecord(): Promise<SessionOutcome[]> {
  const all: SessionOutcome[] = [];
  for (const dir of await history()) all.push(...await readDay(dir));
  return all;
}

async function readDay(dir: string): Promise<SessionOutcome[]> {
  try {
    const raw = await readFile(await filePath(dir, "system-of-record.json"), "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SessionOutcome[]) : [];
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
}

/** Append one outcome to the append-only system-of-record (serialized). */
export async function appendOutcome(outcome: SessionOutcome): Promise<void> {
  const run = sorLock.then(async () => {
    const dir = await sessions(outcome.date);
    const all = await readDay(dir);
    all.push(outcome);
    await atomicWriteJson(await filePath(dir, "system-of-record.json", true), all);
  });
  // Keep the chain alive even if this write throws.
  sorLock = run.catch(() => undefined);
  return run;
}

/** Recent prior outcomes, newest last — used to seed a session's context. */
export async function recentOutcomes(limit = 5): Promise<SessionOutcome[]> {
  const all = await readSystemOfRecord();
  return all.slice(-limit);
}