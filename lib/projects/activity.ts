import "server-only";
import { promises as fs } from "node:fs";
import { resolveStoreDataDir } from "@/lib/projects/store-data-dir";
import path from "node:path";
import { emitTrace } from "@/lib/trace/runtime";

/**
 * Per-project activity feed (staged step log). Append-only JSONL under
 * data/activity/<projectId>.jsonl — kept out of db.json so it never bloats the
 * main store. Best-effort: logging never throws into the caller.
 */
// Project-store tests deliberately redirect db.json into a disposable data
// directory. Keep the append-only sidecar in that same sandbox; otherwise a
// perfectly isolated render test still writes fake project ids into the real
// operator activity ledger.
/*
 * THE GUARDED RESOLVER. Migrated 2026-08-23.
 *
 * This inlined the two-variable condition and fell through to the real data
 * directory when only ZB_TEST_PROJECT_DATA_DIR was set. That is the exact
 * failure store-data-dir.ts was written for on 2026-08-18: a probe asked for
 * isolation, did not get it, and wrote into the producer's library without a
 * word. Three stores were fixed then; nine modules, including this one, kept
 * the silent fallback.
 *
 * Same condition, same behaviour in both real cases. The difference is that
 * asking for isolation and not getting it now THROWS.
 */
const DATA_DIR = resolveStoreDataDir();
const ACTIVITY_DIR = path.join(DATA_DIR, "activity");

export type ActivityLevel = "info" | "good" | "warn" | "error";

export interface ActivityEvent {
  ts: string;
  kind: string; // "render" | "audio" | "scene" | "project" | ...
  message: string;
  level: ActivityLevel;
  /** Provenance: lets the UI jump from an event to its shot card. */
  shotId?: string;
}

function fileFor(projectId: string): string {
  const safe = projectId.replace(/[^a-zA-Z0-9-]/g, "");
  return path.join(ACTIVITY_DIR, `${safe}.jsonl`);
}

/** Append an event. Fire-and-forget — swallows all errors. */
export async function logActivity(
  projectId: string,
  kind: string,
  message: string,
  level: ActivityLevel = "info",
  shotId?: string,
): Promise<void> {
  try {
    await fs.mkdir(ACTIVITY_DIR, { recursive: true });
    const ev: ActivityEvent = {
      ts: new Date().toISOString(),
      kind,
      message,
      level,
      ...(shotId ? { shotId } : {}),
    };
    await fs.appendFile(fileFor(projectId), JSON.stringify(ev) + "\n", "utf8");
    emitTrace({
      source: "activity",
      kind,
      level,
      message,
      projectId,
      shotId,
    });
  } catch {
    /* logging must never break a request */
  }
}

/** Read the most recent events (newest first). */
export async function readActivity(
  projectId: string,
  limit = 200,
): Promise<ActivityEvent[]> {
  try {
    const raw = await fs.readFile(fileFor(projectId), "utf8");
    const lines = raw.split("\n").filter(Boolean);
    const events: ActivityEvent[] = [];
    for (const line of lines.slice(-limit)) {
      try {
        events.push(JSON.parse(line) as ActivityEvent);
      } catch {
        /* skip corrupt line */
      }
    }
    return events.reverse();
  } catch {
    return [];
  }
}
