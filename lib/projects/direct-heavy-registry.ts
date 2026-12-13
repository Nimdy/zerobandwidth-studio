import "server-only";
import { randomUUID } from "node:crypto";
import { cockpitDb } from "@/lib/server/sqlite";

const PREFIX = "direct-heavy-watch:";

export interface DirectHeavyWatchRecord {
  ownerId: string;
  promptId: string;
  label: string;
  startedAt: string;
  /** External orchestrators own terminal settlement; recovery must only retain the mutex. */
  lifecycle?: "prompt" | "external";
  /**
   * `submitting` is written before `/prompt`. It closes the process-death gap
   * between Comfy accepting the deterministic id and the route installing its
   * terminal watcher. Legacy records omit this field and are treated as
   * accepted.
   */
  submission?: "submitting" | "accepted";
  /** Durable, non-destructive claim for exactly one cleanup attempt. */
  cleanupToken?: string;
  cleanupStartedAt?: string;
}

const keyFor = (ownerId: string) => `${PREFIX}${ownerId}`;

export function putDirectHeavyWatch(record: DirectHeavyWatchRecord): void {
  cockpitDb()
    .prepare(
      `INSERT INTO cockpit_kv (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .run(keyFor(record.ownerId), JSON.stringify(record), new Date().toISOString());
}

export function readDirectHeavyWatch(ownerId: string): DirectHeavyWatchRecord | null {
  const row = cockpitDb()
    .prepare("SELECT value FROM cockpit_kv WHERE key = ?")
    .get(keyFor(ownerId)) as { value?: string } | undefined;
  if (!row?.value) return null;
  try {
    const record = JSON.parse(row.value) as DirectHeavyWatchRecord;
    return record.ownerId === ownerId && record.promptId ? record : null;
  } catch {
    return null;
  }
}

const SLOT_KEY = "ltx-slot";

/**
 * Transfer the shared slot and its recovery cursor in one SQLite commit. A
 * process crash can therefore observe the old pair or the new pair, never a
 * cursor whose owner disagrees with the mutex.
 */
export function handoffDirectHeavyWatchSlot(input: {
  fromOwnerId: string;
  toOwnerId: string;
  promptId: string;
  label: string;
  nowMs: number;
  lifecycle: "prompt" | "external";
}): boolean {
  const db = cockpitDb();
  try {
    db.exec("BEGIN IMMEDIATE");
  } catch {
    return false;
  }
  try {
    const slotRow = db.prepare("SELECT value FROM cockpit_kv WHERE key = ?").get(SLOT_KEY) as
      | { value?: string }
      | undefined;
    if (!slotRow?.value) {
      db.exec("ROLLBACK");
      return false;
    }
    const slot = JSON.parse(slotRow.value) as { promptId?: string };
    if (slot.promptId !== input.fromOwnerId) {
      db.exec("ROLLBACK");
      return false;
    }

    const current = readDirectHeavyWatch(input.fromOwnerId);
    const record: DirectHeavyWatchRecord = {
      ownerId: input.toOwnerId,
      promptId: input.promptId,
      label: input.label,
      startedAt: current?.startedAt ?? new Date(input.nowMs).toISOString(),
      lifecycle: input.lifecycle,
      submission: input.lifecycle === "prompt" ? "submitting" : "accepted",
    };
    db.prepare(
      `INSERT INTO cockpit_kv (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    ).run(
      keyFor(input.toOwnerId),
      JSON.stringify(record),
      new Date(input.nowMs).toISOString(),
    );
    db.prepare(
      `UPDATE cockpit_kv
       SET value = json_set(value, '$.promptId', ?, '$.heartbeatAt', ?), updated_at = ?
       WHERE key = ? AND json_extract(value, '$.promptId') = ?`,
    ).run(
      input.toOwnerId,
      input.nowMs,
      new Date(input.nowMs).toISOString(),
      SLOT_KEY,
      input.fromOwnerId,
    );
    if (input.fromOwnerId !== input.toOwnerId) {
      db.prepare("DELETE FROM cockpit_kv WHERE key = ?").run(keyFor(input.fromOwnerId));
    }
    db.exec("COMMIT");
    return true;
  } catch (error) {
    try {
      db.exec("ROLLBACK");
    } catch {
      /* transaction already gone */
    }
    console.error("[direct-heavy-registry] atomic handoff failed:", error);
    return false;
  }
}

/**
 * Definitively reject a staged submission and release its slot in one commit.
 * Refuses accepted/external records; ambiguity must retain ownership.
 */
export function abortUnacceptedDirectHeavySubmission(ownerId: string): boolean {
  const db = cockpitDb();
  try {
    db.exec("BEGIN IMMEDIATE");
  } catch {
    return false;
  }
  try {
    const slotRow = db.prepare("SELECT value FROM cockpit_kv WHERE key = ?").get(SLOT_KEY) as
      | { value?: string }
      | undefined;
    const recordRow = db.prepare("SELECT value FROM cockpit_kv WHERE key = ?").get(keyFor(ownerId)) as
      | { value?: string }
      | undefined;
    const slot = slotRow?.value ? JSON.parse(slotRow.value) as { promptId?: string } : null;
    const record = recordRow?.value
      ? JSON.parse(recordRow.value) as DirectHeavyWatchRecord
      : null;
    if (
      slot?.promptId !== ownerId
      || record?.ownerId !== ownerId
      || record.submission !== "submitting"
      || record.lifecycle === "external"
    ) {
      db.exec("ROLLBACK");
      return false;
    }
    db.prepare("DELETE FROM cockpit_kv WHERE key = ?").run(keyFor(ownerId));
    db.prepare(
      `DELETE FROM cockpit_kv
       WHERE key = ? AND json_extract(value, '$.promptId') = ?`,
    ).run(SLOT_KEY, ownerId);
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

/** Persist the deterministic observation cursor before crossing `/prompt`. */

/** Mark the pre-POST cursor accepted without changing its recovery identity. */
export function acceptDirectHeavySubmission(ownerId: string): DirectHeavyWatchRecord | null {
  const current = readDirectHeavyWatch(ownerId);
  if (!current || current.lifecycle === "external") return null;
  const accepted: DirectHeavyWatchRecord = { ...current, submission: "accepted" };
  putDirectHeavyWatch(accepted);
  return accepted;
}

/** Move an external orchestrator's durable observation cursor before POST. */
export function updateDirectHeavyWatchPrompt(
  ownerId: string,
  promptId: string,
): boolean {
  const row = cockpitDb()
    .prepare("SELECT value FROM cockpit_kv WHERE key = ?")
    .get(keyFor(ownerId)) as { value?: string } | undefined;
  if (!row?.value) return false;
  try {
    const current = JSON.parse(row.value) as DirectHeavyWatchRecord;
    if (current.ownerId !== ownerId || current.lifecycle !== "external") return false;
    putDirectHeavyWatch({ ...current, promptId, submission: "submitting" });
    return true;
  } catch {
    return false;
  }
}

export function acceptExternalDirectHeavyWatchPrompt(
  ownerId: string,
  promptId: string,
): boolean {
  const current = readDirectHeavyWatch(ownerId);
  if (
    !current
    || current.lifecycle !== "external"
    || current.promptId !== promptId
  ) return false;
  putDirectHeavyWatch({ ...current, submission: "accepted" });
  return true;
}

export function readDirectHeavyWatches(): DirectHeavyWatchRecord[] {
  const rows = cockpitDb()
    .prepare("SELECT value FROM cockpit_kv WHERE key LIKE ?")
    .all(`${PREFIX}%`) as { value: string }[];
  const records: DirectHeavyWatchRecord[] = [];
  for (const row of rows) {
    try {
      const record = JSON.parse(row.value) as DirectHeavyWatchRecord;
      if (record.ownerId && record.promptId) records.push(record);
    } catch {
      /* malformed recovery record cannot authorize a release */
    }
  }
  return records;
}

/** Atomically win settlement for one watcher. */
export function takeDirectHeavyWatch(ownerId: string): DirectHeavyWatchRecord | null {
  const row = cockpitDb()
    .prepare("DELETE FROM cockpit_kv WHERE key = ? RETURNING value")
    .get(keyFor(ownerId)) as { value?: string } | undefined;
  if (!row?.value) return null;
  try {
    return JSON.parse(row.value) as DirectHeavyWatchRecord;
  } catch {
    return null;
  }
}

const CLEANUP_CLAIM_STALE_MS = 5 * 60 * 1000;

/** Claim cleanup without deleting recovery authority. */
export function claimDirectHeavySettlement(
  ownerId: string,
  nowMs = Date.now(),
): { record: DirectHeavyWatchRecord; token: string } | null {
  const db = cockpitDb();
  try {
    db.exec("BEGIN IMMEDIATE");
  } catch {
    return null;
  }
  try {
    const row = db.prepare("SELECT value FROM cockpit_kv WHERE key = ?").get(keyFor(ownerId)) as
      | { value?: string }
      | undefined;
    if (!row?.value) {
      db.exec("ROLLBACK");
      return null;
    }
    const record = JSON.parse(row.value) as DirectHeavyWatchRecord;
    const claimAt = record.cleanupStartedAt ? Date.parse(record.cleanupStartedAt) : Number.NaN;
    if (
      record.cleanupToken
      && Number.isFinite(claimAt)
      && nowMs - claimAt <= CLEANUP_CLAIM_STALE_MS
    ) {
      db.exec("ROLLBACK");
      return null;
    }
    const token = randomUUID();
    const claimed = {
      ...record,
      cleanupToken: token,
      cleanupStartedAt: new Date(nowMs).toISOString(),
    };
    db.prepare("UPDATE cockpit_kv SET value = ?, updated_at = ? WHERE key = ?").run(
      JSON.stringify(claimed),
      new Date(nowMs).toISOString(),
      keyFor(ownerId),
    );
    db.exec("COMMIT");
    return { record: claimed, token };
  } catch {
    try {
      db.exec("ROLLBACK");
    } catch {
      /* transaction already gone */
    }
    return null;
  }
}

export function abandonDirectHeavySettlement(ownerId: string, token: string): void {
  cockpitDb()
    .prepare(
      `UPDATE cockpit_kv
       SET value = json_remove(value, '$.cleanupToken', '$.cleanupStartedAt'), updated_at = ?
       WHERE key = ? AND json_extract(value, '$.cleanupToken') = ?`,
    )
    .run(new Date().toISOString(), keyFor(ownerId), token);
}

export function completeDirectHeavySettlement(ownerId: string, token: string): boolean {
  const result = cockpitDb()
    .prepare(
      `DELETE FROM cockpit_kv
       WHERE key = ? AND json_extract(value, '$.cleanupToken') = ?`,
    )
    .run(keyFor(ownerId), token);
  return result.changes === 1;
}
