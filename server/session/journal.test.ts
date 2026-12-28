import { it, expect, vi, afterEach } from "vitest";
afterEach(() => vi.unstubAllEnvs());
import { mkdtemp, rm, symlink, stat, realpath, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { sessions, history, filePath } from "./journal.js";
import { appendOutcome, recentOutcomes } from "./store.js";
import type { SessionOutcome } from "./types.js";
const env = vi.hoisted(() => ({ home: "" }));
vi.mock("node:os", async (original) => ({ ...await original<typeof import("node:os")>(), homedir: () => env.home }));
it("keeps dated writes in an isolated app journal", async () => {
  env.home = await mkdtemp(join(tmpdir(), "sandbox-"));
  try {
    vi.stubEnv('AGENTIC_AUTOMATION_ROOT', join(env.home, 'canonical'));
    await mkdir(join(env.home, "canonical/journal"), {recursive:true});
    await symlink("canonical/journal", join(env.home, "journal"));
    expect(await history()).toEqual([]);
    await expect(sessions("2000-02-31")).rejects.toThrow();
    const day = "2000-02-29";
    const dir = await sessions(day);
    expect(dir).toBe(join(await realpath(env.home), "canonical/journal/2000/02-February/2000-02-29/psychiatrist/sessions"));
    await expect(filePath(dir, "../x.json", true)).rejects.toThrow();
    await symlink(dir, join(dir, "link.json"));
    await expect(filePath(dir, "link.json")).rejects.toThrow();
    await Promise.all([1,2].map(n => appendOutcome({ date: day, turnCount: n } as SessionOutcome)));
    expect((await recentOutcomes()).map(x => x.turnCount)).toEqual([1,2]);
    expect((await stat(join(dir, "system-of-record.json"))).mode & 0o777).toBe(0o600);
    expect(await history()).toEqual([dir]);
  } finally { await rm(env.home, { recursive: true, force: true }); }
});
it("accepts only the journal root alias and refuses nested redirects", async () => {
  env.home = await mkdtemp(join(tmpdir(), "sandbox-"));
  try {
    const root = join(env.home, "target/journal");
    await mkdir(root, {recursive:true});
    vi.stubEnv('AGENTIC_AUTOMATION_ROOT', join(env.home, 'target'));
    await mkdir(join(env.home, 'other'));
    await symlink('other', join(env.home, 'journal'));
    await expect(sessions('2000-03-01')).rejects.toThrow();
    await expect(history()).rejects.toThrow();
    await expect(stat(join(env.home, 'other/2000'))).rejects.toThrow();
    await rm(join(env.home, 'journal'));
    await symlink(root, join(env.home, "journal"), "dir");
    expect(await sessions("2000-03-01")).toBe(join(await realpath(root), "2000/03-March/2000-03-01/psychiatrist/sessions"));
    await symlink(root, join(root, "2001"), "dir");
    await expect(sessions("2001-03-01")).rejects.toThrow();
  } finally { await rm(env.home, { recursive: true, force: true }); }
});
it.each(["missing", "directory", "broken", "file"])("rejects %s aliases without creating roots", async kind => {
  env.home = await mkdtemp(join(tmpdir(), "sandbox-"));
  try {
    const { readdir, writeFile } = await import("node:fs/promises");
    const alias = join(env.home, "journal");
    if (kind === "directory") await mkdir(alias);
    if (kind === "file") await writeFile(join(env.home, "target"), "");
    if (kind === "broken" || kind === "file") await symlink("target", alias);
    const before = await readdir(env.home);
    await expect(sessions("2000-02-29")).rejects.toThrow(/journal/);
    await expect(history()).rejects.toThrow(/journal/);
    expect(await readdir(env.home)).toEqual(before);
    if (kind === "directory") expect(await readdir(alias)).toEqual([]);
  } finally { await rm(env.home, { recursive: true, force: true }); }
});
