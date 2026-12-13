import "server-only";
import { randomUUID } from "node:crypto";
import { cockpitDb } from "@/lib/server/sqlite";

/**
 * Durable registry of in-flight HEAVY library renders (Qwen-Image-Edit grounding, ~29GB)
 * that still owe a terminal VRAM free. Stored as a single JSON blob in `cockpit_kv` (same
 * home as the resident-engine marker) so it survives a dev-server restart — the in-memory
 * flag it replaces did not. The watcher (`heavy-library-watcher`) layers the poll loop +
 * the free on top; this file is just the persistence + the atomic "claim the free" hand-off.
 */

const KV_KEY = "heavy-library-jobs";

export interface HeavyJob {
  kind: string;
  id: string;
  label: string;
  promptIds: string[];
  /** ISO — the watchdog age is measured from here (survives a restart via sqlite). */
  startedAt: string;
  cleanupToken?: string;
  cleanupStartedAt?: string;
}

export const heavyJobKey = (kind: string, id: string) => `library:${kind}:${id}`;

function readHeavyJobsFrom(db: ReturnType<typeof cockpitDb>): Record<string, HeavyJob> {
  const row = db
    .prepare("SELECT value FROM cockpit_kv WHERE key = ?")
    .get(KV_KEY) as { value?: string } | undefined;
  if (!row?.value) return {};
  try {
    const parsed = JSON.parse(row.value) as Record<string, HeavyJob>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function readHeavyJobs(): Record<string, HeavyJob> {
  return readHeavyJobsFrom(cockpitDb());
}

function writeHeavyJobs(
  db: ReturnType<typeof cockpitDb>,
  jobs: Record<string, HeavyJob>,
): void {
  if (Object.keys(jobs).length === 0) {
    db.prepare("DELETE FROM cockpit_kv WHERE key = ?").run(KV_KEY);
    return;
  }
  db.prepare(
    `INSERT INTO cockpit_kv (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(KV_KEY, JSON.stringify(jobs), new Date().toISOString());
}

/** Record (or replace) a heavy job under its jobKey. */
export function putHeavyJob(job: HeavyJob): void {
  const db = cockpitDb();
  db.exec("BEGIN IMMEDIATE");
  try {
    const jobs = readHeavyJobsFrom(db);
    jobs[heavyJobKey(job.kind, job.id)] = job;
    writeHeavyJobs(db, jobs);
    db.exec("COMMIT");
  } catch (error) {
    try {
      db.exec("ROLLBACK");
    } catch {
      /* transaction already gone */
    }
    throw error;
  }
}

/**
 * Atomically remove one job by jobKey, returning it (or null if already gone).
 * `BEGIN IMMEDIATE` serializes HMR/process instances, not just promises inside
 * one module. Exactly one watcher/GET wins the take and therefore the `/free`.
 */
export function takeHeavyJob(jobKey: string): HeavyJob | null {
  const db = cockpitDb();
  try {
    db.exec("BEGIN IMMEDIATE");
  } catch {
    return null; // failure to win the SQLite write lock is not settlement authority
  }
  try {
    const jobs = readHeavyJobsFrom(db);
    const job = jobs[jobKey];
    if (!job) {
      db.exec("ROLLBACK");
      return null;
    }
    delete jobs[jobKey];
    writeHeavyJobs(db, jobs);
    db.exec("COMMIT");
    return job;
  } catch (error) {
    try {
      db.exec("ROLLBACK");
    } catch {
      /* transaction already gone */
    }
    console.error("[heavy-library-registry] atomic take failed:", error);
    return null;
  }
}

const CLEANUP_CLAIM_STALE_MS = 5 * 60 * 1000;

/** Win cleanup while retaining the durable record until `/free` succeeds. */
export function claimHeavyJobSettlement(
  jobKey: string,
  nowMs = Date.now(),
): { job: HeavyJob; token: string } | null {
  const db = cockpitDb();
  try {
    db.exec("BEGIN IMMEDIATE");
  } catch {
    return null;
  }
  try {
    const jobs = readHeavyJobsFrom(db);
    const job = jobs[jobKey];
    if (!job) {
      db.exec("ROLLBACK");
      return null;
    }
    const claimAt = job.cleanupStartedAt ? Date.parse(job.cleanupStartedAt) : Number.NaN;
    if (
      job.cleanupToken
      && Number.isFinite(claimAt)
      && nowMs - claimAt <= CLEANUP_CLAIM_STALE_MS
    ) {
      db.exec("ROLLBACK");
      return null;
    }
    const token = randomUUID();
    const claimed = {
      ...job,
      cleanupToken: token,
      cleanupStartedAt: new Date(nowMs).toISOString(),
    };
    jobs[jobKey] = claimed;
    writeHeavyJobs(db, jobs);
    db.exec("COMMIT");
    return { job: claimed, token };
  } catch {
    try {
      db.exec("ROLLBACK");
    } catch {
      /* transaction already gone */
    }
    return null;
  }
}

export function abandonHeavyJobSettlement(jobKey: string, token: string): void {
  const db = cockpitDb();
  db.exec("BEGIN IMMEDIATE");
  try {
    const jobs = readHeavyJobsFrom(db);
    const job = jobs[jobKey];
    if (job?.cleanupToken === token) {
      const { cleanupToken: _token, cleanupStartedAt: _started, ...rest } = job;
      jobs[jobKey] = rest;
      writeHeavyJobs(db, jobs);
    }
    db.exec("COMMIT");
  } catch (error) {
    try {
      db.exec("ROLLBACK");
    } catch {
      /* transaction already gone */
    }
    throw error;
  }
}

export function completeHeavyJobSettlement(jobKey: string, token: string): boolean {
  const db = cockpitDb();
  try {
    db.exec("BEGIN IMMEDIATE");
  } catch {
    return false;
  }
  try {
    const jobs = readHeavyJobsFrom(db);
    const job = jobs[jobKey];
    if (job?.cleanupToken !== token) {
      db.exec("ROLLBACK");
      return false;
    }
    delete jobs[jobKey];
    writeHeavyJobs(db, jobs);
    db.exec("COMMIT");
    return true;
  } catch {
    try {
      db.exec("ROLLBACK");
    } catch {
      /* transaction already gone */
    }
    return false;
  }
}
