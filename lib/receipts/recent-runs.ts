import "server-only";

import { readExistingCockpitDb } from "@/lib/server/sqlite-read-only";
import { labTrashColumns } from "@/lib/lab/lab-store";

/**
 * THE RUNS INDEX: the newest Runs that carry a Generation Receipt, newest
 * first, so a receipt is reachable without already knowing its id.
 *
 * A pure read of an existing database: no schema is applied and a missing
 * database is an empty list (AGENTS invariant 6, "read routes are durable
 * reads"). Only Runs with at least one receipt event are listed, because the
 * page each row links to is a receipt and a Run without one has nothing to
 * show there. A Lab take the artist deleted (in the Trash, or deleted for
 * good) is not listed; its receipt stays readable by its link.
 */

export interface RecentRunRow {
  readonly id: string;
  readonly kind: string;
  readonly status: string;
  readonly projectId: string;
  readonly resourceType: string | null;
  readonly resourceId: string | null;
  readonly stage: string | null;
  readonly packageId: string | null;
  readonly createdAt: string;
  readonly finishedAt: string | null;
}

export function readRecentReceiptedRuns(limit = 80): readonly RecentRunRow[] {
  const bounded = Math.max(1, Math.min(500, Math.floor(limit)));
  try {
    const rows = readExistingCockpitDb((db) => db.prepare(
      `SELECT run.id, run.kind, run.status, run.project_id, run.resource_type, run.resource_id,
              run.stage, run.created_at, run.finished_at,
              json_extract(run.payload_json, '$.package.artifactId') AS package_id
         FROM cockpit_jobs AS run
        WHERE EXISTS (SELECT 1 FROM generation_receipt_events AS event WHERE event.run_id = run.id)${labTrashColumns(db) ? `
          AND NOT EXISTS (SELECT 1 FROM lab_runs AS lab WHERE lab.run_id = run.id AND (lab.trashed_at IS NOT NULL OR lab.purged_at IS NOT NULL))` : ""}
        ORDER BY run.created_at DESC
        LIMIT ?`,
    ).all(bounded)) ?? [];
    return (rows as Record<string, unknown>[]).map((row) => ({
      id: String(row.id),
      kind: String(row.kind),
      status: String(row.status),
      projectId: String(row.project_id),
      resourceType: typeof row.resource_type === "string" ? row.resource_type : null,
      resourceId: typeof row.resource_id === "string" ? row.resource_id : null,
      stage: typeof row.stage === "string" ? row.stage : null,
      packageId: typeof row.package_id === "string" ? row.package_id : null,
      createdAt: String(row.created_at),
      finishedAt: typeof row.finished_at === "string" ? row.finished_at : null,
    }));
  } catch {
    /* A database from before the receipt tables existed has no receipted Runs. */
    return [];
  }
}
