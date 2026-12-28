import { readFile, rename, writeFile } from "node:fs/promises";

export interface TopicBucket {
  version: 1;
  updatedAt: string | null;
  active: string[];
  pending: string[];
  resolved: string[];
  insights: string[];
  emotionalArc: string;
}

export type TopicBucketUpdate = Pick<
  TopicBucket,
  "active" | "pending" | "resolved" | "insights" | "emotionalArc"
>;

export function emptyTopicBucket(): TopicBucket {
  return {
    version: 1,
    updatedAt: null,
    active: [],
    pending: [],
    resolved: [],
    insights: [],
    emotionalArc: "",
  };
}

function unique(values: string[]): string[] {
  const seen = new Set<string>();
  return values
    .map((value) => value.trim())
    .filter((value) => {
      const key = value.toLowerCase();
      if (!value || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

function normalizeArc(value: string): string {
  const trimmed = value.trim();
  if (trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (Array.isArray(parsed)) {
        return parsed.filter((item): item is string => typeof item === "string").join(" ").trim();
      }
    } catch {
      /* keep raw text */
    }
  }
  return trimmed;
}

export function mergeTopicBucket(current: TopicBucket, update: TopicBucketUpdate): TopicBucket {
  const resolved = unique([...current.resolved, ...update.resolved]);
  const resolvedKeys = new Set(resolved.map((topic) => topic.toLowerCase()));
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    active: unique([...current.active, ...update.active]).filter(
      (topic) => !resolvedKeys.has(topic.toLowerCase()),
    ),
    pending: unique(update.pending).filter((topic) => !resolvedKeys.has(topic.toLowerCase())),
    resolved,
    insights: unique([...current.insights, ...update.insights]).slice(-20),
    emotionalArc: normalizeArc(update.emotionalArc) || current.emotionalArc,
  };
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isTopicBucket(value: unknown): value is TopicBucket {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return (
    record.version === 1 &&
    (record.updatedAt === null || typeof record.updatedAt === "string") &&
    isStringArray(record.active) &&
    isStringArray(record.pending) &&
    isStringArray(record.resolved) &&
    isStringArray(record.insights) &&
    typeof record.emotionalArc === "string"
  );
}

export class TopicStore {
  constructor(private readonly path: string) {}

  async read(): Promise<TopicBucket> {
    try {
      const parsed = JSON.parse(await readFile(this.path, "utf8")) as unknown;
      return isTopicBucket(parsed) ? parsed : emptyTopicBucket();
    } catch {
      return emptyTopicBucket();
    }
  }

  async write(bucket: TopicBucket): Promise<void> {
    const temp = `${this.path}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(temp, JSON.stringify(bucket, null, 2), { flag: "wx", mode: 0o600 });
    await rename(temp, this.path);
  }
}