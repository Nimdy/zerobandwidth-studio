import "server-only";
import { cockpitDb } from "@/lib/server/sqlite";

/**
 * Destructive project maintenance borrows the shared heavy-GPU slot so a
 * direct effect cannot retain a stale project/shot snapshot across deletion.
 * Job creation also checks this prefix in its own SQLite transaction, closing
 * the maintenance-claim -> render-job-insert race without involving a
 * best-effort ComfyUI queue read.
 */
export const MAINTENANCE_SLOT_OWNER_PREFIX = "maintenance:";
export const MAINTENANCE_IN_PROGRESS = "MAINTENANCE_IN_PROGRESS";

/** Must be called from the caller's SQLite transaction for an atomic verdict. */
export function assertNoDestructiveMaintenance(): void {
  const row = cockpitDb()
    .prepare(
      `SELECT 1 AS blocked
       FROM cockpit_kv
       WHERE key = 'ltx-slot'
         AND json_extract(value, '$.promptId') LIKE ?
       LIMIT 1`,
    )
    .get(`${MAINTENANCE_SLOT_OWNER_PREFIX}%`) as { blocked?: 1 } | undefined;
  if (row?.blocked === 1) throw new Error(MAINTENANCE_IN_PROGRESS);
}
