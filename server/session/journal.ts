import { lstat, mkdir, readdir, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

export function localDay(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export async function journalRoot() {
  const alias = join(homedir(), "journal");
  if (!(await lstat(alias)).isSymbolicLink()) throw new Error("~/journal must be a symlink");
  const target = await realpath(alias);
  const workspace = process.env.AGENTIC_AUTOMATION_ROOT;
  if (!workspace || !isAbsolute(workspace)) throw new Error("Set the absolute workspace for ~/journal");
  const expected = join(await realpath(workspace), "journal");
  if (target !== expected || !(await lstat(expected)).isDirectory()) throw new Error("Invalid journal target");
  return target;
}

async function directory(parent: string, name: string, create: boolean) {
  const path = join(parent, name);
  if (create) {
    try { await mkdir(path, { mode: 0o700 }); }
    catch (err) { if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err; }
  }
  if (!(await lstat(path)).isDirectory()) throw new Error("Unsafe journal directory");
  return path;
}

export async function sessions(day: string, create = true) {
  const date = new Date(`${day}T12:00:00`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || localDay(date) !== day) throw new Error("Invalid journal date");
  const month = day.slice(5, 7) + "-" + date.toLocaleString("en-US", { month: "long" });
  let path = await journalRoot();
  for (const part of [day.slice(0, 4), month, day, "psychiatrist", "sessions"]) {
    path = await directory(path, part, create);
  }
  return path;
}

export async function filePath(dir: string, file: string, create = false) {
  if (!/^[\w-]+\.json$/.test(file)) throw new Error("Invalid session filename");
  const path = join(dir, file);
  try {
    if (!(await lstat(path)).isFile()) throw new Error("Unsafe session file");
  } catch (err) {
    if (!create || (err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
  return path;
}

export async function detailDir(dir: string, create = false) {
  return directory(dir, "details", create);
}

// Search only calendar folders. Never descend into arbitrary journal content.
export async function history() {
  const dirs: string[] = [];
  async function walk(dir: string, level: number) {
    const pattern = [/^\d{4}$/, /^\d\d-[A-Za-z]+$/, /^\d{4}-\d\d-\d\d$/][level];
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() || !pattern?.test(entry.name)) continue;
      const path = join(dir, entry.name);
      if (level < 2) await walk(path, level + 1);
      else {
        try {
          const folder = await directory(path, "psychiatrist", false);
          dirs.push(await directory(folder, "sessions", false));
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
        }
      }
    }
  }
  await walk(await journalRoot(), 0);
  return dirs.sort();
}