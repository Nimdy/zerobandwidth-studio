import "server-only";
import { createHash } from "node:crypto";
import { cockpitDb } from "@/lib/server/sqlite";
import { runDirectorReview } from "@/lib/director/service";

/**
 * The Director's heartbeat: a self-driven observe loop, so
 * monitoring doesn't depend on a human clicking re-check (or a session
 * script curling every 5 minutes).
 *
 * - Adaptive cadence: ~90s while any render batch is active, ~10min idle.
 * - Change-detection: validators run every beat (cheap, deterministic), but
 *   ledger noise only happens when the findings SET actually changes.
 * - Findings only: the loop RECORDS what the validators observe. No project,
 *   render, training, or activation action is dispatched from it. Chat is where
 *   the brain speaks; a background loop narrating to nobody would just be
 *   ledger noise, and one that acted would be an unattended author.
 *
 * HMR/restart-safe singleton on globalThis. Recovery routes do not start this
 * loop from a GET: opening a status surface must remain a durable read.
 */

const ACTIVE_MS = 90_000;
const IDLE_MS = 600_000;
const HEARTBEAT_VERSION = 3;

interface HeartbeatState {
  version: number;
  timer: ReturnType<typeof setTimeout> | null;
  running: boolean;
  lastRunAt: string | null;
  lastChangeAt: string | null;
  lastFindingsHash: string | null;
  intervalMs: number;
}

function state(): HeartbeatState {
  const g = globalThis as typeof globalThis & { __directorHeartbeat?: HeartbeatState };
  if (!g.__directorHeartbeat || g.__directorHeartbeat.version !== HEARTBEAT_VERSION) {
    if (g.__directorHeartbeat?.timer) clearTimeout(g.__directorHeartbeat.timer);
    g.__directorHeartbeat = {
      version: HEARTBEAT_VERSION,
      timer: null,
      running: false,
      lastRunAt: null,
      lastChangeAt: null,
      lastFindingsHash: null,
      intervalMs: IDLE_MS,
    };
  }
  return g.__directorHeartbeat;
}

/**
 * Old heartbeat closures can survive a Next.js hot reload. Force both legacy
 * action switches off before starting the advisor heartbeat. This blocks stale
 * closures that have not passed their flag reads; only a user-owned Next.js
 * restart can fence an old closure already executing past those checks.
 */
function revokeLegacyAuthority(): void {
  try {
    const at = new Date().toISOString();
    const put = cockpitDb().prepare(
      `INSERT INTO cockpit_kv (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
       WHERE cockpit_kv.value != excluded.value`,
    );
    put.run("director_autonomy", "ask", at);
    put.run("training_auto_drive", "off", at);
  } catch {
    /* the advisor can still run without legacy kv cleanup */
  }
}

function batchActive(): boolean {
  try {
    const row = cockpitDb()
      .prepare(
        `SELECT COUNT(*) AS n FROM cockpit_jobs
         WHERE kind = 'render-batch' AND status IN ('queued','claimed','running')`,
      )
      .get() as { n: number };
    return row.n > 0;
  } catch {
    return false;
  }
}

async function beat(): Promise<void> {
  const st = state();
  if (st.running) return;
  st.running = true;
  try {
    const review = await runDirectorReview(null, { quiet: true });
    st.lastRunAt = new Date().toISOString();
    const findingsHash = createHash("sha256")
      .update(review.findings.map((f) => `${f.id}:${f.title}`).sort().join("|"))
      .digest("hex");

    if (findingsHash !== st.lastFindingsHash) {
      st.lastFindingsHash = findingsHash;
      st.lastChangeAt = st.lastRunAt;
    }
  } catch {
    /* a failed beat must never kill the loop */
  } finally {
    const st2 = state();
    st2.running = false;
    st2.intervalMs = batchActive() ? ACTIVE_MS : IDLE_MS;
    st2.timer = setTimeout(() => void beat(), st2.intervalMs);
  }
}

/** Idempotent: first caller starts the loop; later calls are no-ops. */
export function ensureDirectorHeartbeat(): void {
  revokeLegacyAuthority();
  const st = state();
  if (st.timer || st.running) return;
  st.intervalMs = batchActive() ? ACTIVE_MS : IDLE_MS;
  st.timer = setTimeout(() => void beat(), 3_000);
}

/**
 * The loop's real state.
 *
 * `paused` used to be the literal `true` while `active` was computed, so the
 * badge could report "monitoring paused" about a loop that was running. A status
 * function that cannot say otherwise is not a status function. Both fields are
 * derived from the same timer now, and `paused` is simply its negation — it
 * stays in the shape because callers render a reason when nothing is beating.
 */
export function heartbeatStatus(): {
  intervalMs: number;
  lastRunAt: string | null;
  lastChangeAt: string | null;
  active: boolean;
  paused: boolean;
  pausedReason: "not-started" | null;
} {
  const st = state();
  const active = Boolean(st.timer || st.running);
  return {
    intervalMs: st.intervalMs,
    lastRunAt: st.lastRunAt,
    lastChangeAt: st.lastChangeAt,
    active,
    paused: !active,
    // The only way to be inactive now is for server instrumentation not to have
    // run yet — there is no in-app pause control to attribute it to.
    pausedReason: active ? null : "not-started",
  };
}
