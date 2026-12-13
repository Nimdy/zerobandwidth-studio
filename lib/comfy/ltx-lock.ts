import "server-only";
import { cockpitDb } from "@/lib/server/sqlite";

/**
 * The "one heavy GPU render at a time" slot. ComfyUI already serializes GPU
 * EXECUTION (one prompt at a time), so this isn't about concurrency safety —
 * it's about VRAM discipline + honesty: an LTX 22B render peaks ~97% VRAM and
 * `prepareEngine("ltx")` frees/reloads the model, so letting a second heavy
 * request run its prep (memory frees, model loads, SAM3 passes) while one is
 * in flight interleaves residency changes the user can't see.
 *
 * Backed by cockpit.db (cockpit_kv "ltx-slot"), NOT module memory: dev
 * re-evaluates server modules (this repo stashes the sqlite handle on
 * globalThis for exactly that reason), so an in-process `let` silently forks
 * per module instance — three concurrent inpaints once all "claimed" it
 * successfully. SQLite (WAL + busy_timeout, BEGIN IMMEDIATE claims) makes the
 * claim atomic across module instances, processes, and dev restarts.
 *
 * Recovery: a crashed render's claim expires after STALE_MS; ltxInFlight
 * clears it on read. Reads fail open (a broken DB never wedges a poller);
 * claims fail CLOSED (better to refuse a render than stack two heavies).
 */
export interface LtxInFlight {
  promptId: string;
  label: string;
  startedAt: number;
  /** Refreshed by the owner while prep/render/cleanup is still alive. */
  heartbeatAt?: number;
}

export type LtxSlotClaimResult =
  | { claimed: true; lease: LtxInFlight }
  | { claimed: false; reason: string; holder?: LtxInFlight };

const KEY = "ltx-slot";
/** If an owner stops heartbeating for this long, assume it is dead. */
const STALE_MS = 20 * 60 * 1000;

function liveAt(cur: LtxInFlight, nowMs: number): boolean {
  const lastSeenAt = cur.heartbeatAt ?? cur.startedAt;
  return Boolean(cur?.promptId && Number.isFinite(lastSeenAt) && nowMs - lastSeenAt <= STALE_MS);
}

/** Raw slot fact for recovery code that must inspect, not auto-expire, ownership. */
export function ltxSlotSnapshot(): LtxInFlight | null {
  try {
    const row = cockpitDb()
      .prepare("SELECT value FROM cockpit_kv WHERE key = ?")
      .get(KEY) as { value?: string } | undefined;
    return row?.value ? JSON.parse(row.value) as LtxInFlight : null;
  } catch {
    return null;
  }
}

/** The in-flight heavy render, or null. Auto-clears a stale entry. */
export function ltxInFlight(nowMs: number): LtxInFlight | null {
  try {
    const db = cockpitDb();
    const row = db.prepare("SELECT value FROM cockpit_kv WHERE key = ?").get(KEY) as
      | { value?: string }
      | undefined;
    if (!row?.value) return null;
    const cur = JSON.parse(row.value) as LtxInFlight;
    if (!liveAt(cur, nowMs)) {
      // Compare-and-delete: a claimant may replace this stale value between
      // our SELECT and DELETE. Never erase a fresh successor's reservation.
      db.prepare("DELETE FROM cockpit_kv WHERE key = ? AND value = ?").run(KEY, row.value);
      return null;
    }
    return cur;
  } catch {
    return null; // fail-open read — never wedge a status poller on a DB hiccup
  }
}

/**
 * Atomically claim the heavy-render slot and run an optional admission guard
 * in the same BEGIN IMMEDIATE transaction. This closes the old
 * `gpuBusy() -> prepare -> queue -> claim` race: no other direct caller can
 * pass its ledger check before this reservation is visible.
 *
 * A current owner may claim again to renew its heartbeat. That is required for
 * a restarted worker to resume the same durable job without waiting for its
 * own lease to expire.
 */
export function claimLtxSlotGuarded(
  promptId: string,
  label: string,
  nowMs: number,
  guard?: () => string | null,
  renewExistingOwner = false,
  /** Atomic, caller-fenced handoff from a prior owner of the same durable job. */
  replaceExisting?: (holder: LtxInFlight) => boolean,
): LtxSlotClaimResult {
  const db = cockpitDb();
  try {
    db.exec("BEGIN IMMEDIATE");
  } catch {
    return { claimed: false, reason: "The GPU admission ledger is busy. Try again." };
  }
  try {
    const row = db.prepare("SELECT value FROM cockpit_kv WHERE key = ?").get(KEY) as
      | { value?: string }
      | undefined;
    if (row?.value) {
      const cur = JSON.parse(row.value) as LtxInFlight;
      if (
        liveAt(cur, nowMs) &&
        (cur.promptId !== promptId || !renewExistingOwner) &&
        !replaceExisting?.(cur)
      ) {
        db.exec("ROLLBACK");
        return {
          claimed: false,
          reason: `A protected workload (${cur.label}) holds the shared heavy-work slot; one guarded task at a time. Try again when it finishes.`,
          holder: cur,
        };
      }
      if (liveAt(cur, nowMs) && cur.promptId === promptId && renewExistingOwner) {
        const renewed = { ...cur, label, heartbeatAt: nowMs };
        db.prepare("UPDATE cockpit_kv SET value = ?, updated_at = ? WHERE key = ?").run(
          JSON.stringify(renewed),
          new Date(nowMs).toISOString(),
          KEY,
        );
        db.exec("COMMIT");
        return { claimed: true, lease: renewed };
      }
    }

    const blockedReason = guard?.() ?? null;
    if (blockedReason) {
      db.exec("ROLLBACK");
      return { claimed: false, reason: blockedReason };
    }

    const lease: LtxInFlight = { promptId, label, startedAt: nowMs, heartbeatAt: nowMs };
    db.prepare(
      `INSERT INTO cockpit_kv (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    ).run(KEY, JSON.stringify(lease), new Date(nowMs).toISOString());
    db.exec("COMMIT");
    return { claimed: true, lease };
  } catch (e) {
    try {
      db.exec("ROLLBACK");
    } catch {
      /* transaction already gone */
    }
    console.error("[ltx-lock] claim failed:", e);
    return { claimed: false, reason: "GPU admission could not be verified. Try again." };
  }
}

/** Try to claim the heavy-render slot. Returns false if one is already held. */
export function claimLtxSlot(promptId: string, label: string, nowMs: number): boolean {
  return claimLtxSlotGuarded(promptId, label, nowMs).claimed;
}

/** Refresh a live owner's stale deadline without changing its start time. */
export function renewLtxSlot(promptId: string, nowMs: number): boolean {
  try {
    const result = cockpitDb()
      .prepare(
        `UPDATE cockpit_kv
         SET value = json_set(value, '$.heartbeatAt', ?), updated_at = ?
         WHERE key = ? AND json_extract(value, '$.promptId') = ?`,
      )
      .run(nowMs, new Date(nowMs).toISOString(), KEY, promptId);
    return result.changes === 1;
  } catch (e) {
    console.error("[ltx-lock] renew failed:", e);
    return false;
  }
}

/** Mark this promptId's render finished, freeing the slot (no-op if not current). */
export function releaseLtxSlot(promptId: string): void {
  try {
    cockpitDb()
      .prepare(`DELETE FROM cockpit_kv WHERE key = ? AND json_extract(value, '$.promptId') = ?`)
      .run(KEY, promptId);
  } catch (e) {
    console.error("[ltx-lock] release failed:", e);
  }
}

/**
 * Rename the held slot from a synthetic prep id to the real ComfyUI prompt id —
 * for routes that must hold the slot THROUGH a multi-step prep (e.g. SAM3 track
 * → LTX queue) so nothing else loads a model mid-sequence. No-op unless the
 * prep id currently holds the slot; keeps the original startedAt (the stale
 * timer covers the whole operation, not just the final render).
 */
export function reclaimLtxSlot(
  fromPromptId: string,
  toPromptId: string,
  nowMs = Date.now(),
): boolean {
  try {
    const result = cockpitDb()
      .prepare(
        `UPDATE cockpit_kv
         SET value = json_set(value, '$.promptId', ?, '$.heartbeatAt', ?), updated_at = ?
         WHERE key = ? AND json_extract(value, '$.promptId') = ?`,
      )
      .run(toPromptId, nowMs, new Date(nowMs).toISOString(), KEY, fromPromptId);
    return result.changes === 1;
  } catch (e) {
    console.error("[ltx-lock] reclaim failed:", e);
    return false;
  }
}
