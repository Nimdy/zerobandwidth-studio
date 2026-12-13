import "server-only";
import { cockpitDb } from "@/lib/server/sqlite";
import type { Project } from "@/lib/projects/types";
import { readExistingDirectorLedger } from "./read-store";
import { directorAwarenessOf, directorAwarenessSha, expandDirectorAwareness, type DirectorAwareness, type DirectorAwarenessExpansion } from "./awareness";

/**
 * WHERE A TURN'S AWARENESS CONTRACT LIVES (awareness v1, review of 17f2fc57). Once, keyed by its sha, in its own
 * Director-ledger row (kind `director-awareness`, id `director-awareness:<sha>`), the way a place reading is kept
 * (`film-place-reading-server.ts`): inserted only if none holds the key, so a record is never rewritten; no evidence
 * marker, so the Director's glass-box feed does not list it; no new table or column. The turn's reading and its Room
 * Pass carry only the binding, so the transcript poll and the request rows stay the size they were.
 *
 * The audit read (`readDirectorAwarenessRecord`) is lazy and server-side: nothing reads it on a turn, a poll or a GET.
 * It checks the record against its sha and its project, and expands the references from their owners as they are now.
 */
export const DIRECTOR_AWARENESS_KIND = "director-awareness";
const SCHEMA = "director-awareness-record-v1";
const rowId = (sha256: string) => `${DIRECTOR_AWARENESS_KIND}:${sha256}`;

/** Record a contract once. A contract with the same sha is the same contract, so a second insert changes nothing. */
export function recordDirectorAwareness(awareness: DirectorAwareness, now: string = new Date().toISOString()): void {
  cockpitDb().prepare(`INSERT OR IGNORE INTO director_ledger (id, kind, project_id, title, thought, evidence_json, action_json, status, where_stage, created_at, updated_at)
    VALUES (?, ?, ?, ?, NULL, '[]', ?, 'executed', NULL, ?, ?)`)
    .run(rowId(awareness.sha256), DIRECTOR_AWARENESS_KIND, awareness.projectId, "What a Director turn knew", JSON.stringify({ schema: SCHEMA, contract: awareness }), now, now);
}

/**
 * THE AUDIT READ: the contract a binding names, checked (its own sha, this project), with its references expanded from
 * the project and the catalogues as they are now. Null when there is no such record, it belongs to another project, or
 * it does not hash to its key.
 */
export function readDirectorAwarenessRecord(sha256: string, project: Project): { readonly contract: DirectorAwareness; readonly expansion: DirectorAwarenessExpansion } | null {
  if (!/^[0-9a-f]{64}$/.test(sha256)) return null;
  const row = readExistingDirectorLedger(db => db.prepare("SELECT project_id, action_json FROM director_ledger WHERE id = ? AND kind = ?")
    .get(rowId(sha256), DIRECTOR_AWARENESS_KIND) as { project_id: string | null; action_json: string | null } | undefined);
  if (!row || row.project_id !== project.id) return null;
  let value: { schema?: unknown; contract?: unknown } | null = null;
  try { value = JSON.parse(row.action_json ?? "null"); } catch { return null; }
  const contract = value?.schema === SCHEMA ? directorAwarenessOf(value.contract) : null;
  if (!contract || contract.sha256 !== sha256 || directorAwarenessSha(contract) !== sha256 || contract.projectId !== project.id) return null;
  return { contract, expansion: expandDirectorAwareness(contract, { project }) };
}
