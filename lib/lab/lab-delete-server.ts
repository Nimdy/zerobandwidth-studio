import "server-only";
import { prismFacePurgeFiles, prismFaceCacheDirectory } from "@/lib/lab/prism-face-bundle-server";

import fs from "node:fs/promises";
import path from "node:path";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { OUTPUT_DIR } from "@/lib/comfy/comfy-io";
import { refToPath } from "@/lib/comfy/ffmpeg";
import { cockpitDb } from "@/lib/server/sqlite";
import { readExistingCockpitDb, readExistingCockpitDbAsync, type ReadOnlySqliteDatabase } from "@/lib/server/sqlite-read-only";
import { identifyLocalArtifact } from "@/lib/projects/local-artifact-identity";
import { resolveStoreDataDir } from "@/lib/projects/store-data-dir";
import {
  DestructiveMaintenanceBusyError,
  withLibraryDestructiveMaintenance,
} from "@/lib/projects/destructive-admission";
import type { ComfyRef } from "@/lib/projects/types";
import { labRunOutputOf, labTrashColumns } from "@/lib/lab/lab-store";
import { labPosterCacheDir, settleLabPosterDecodes } from "@/lib/lab/lab-poster-server";
import { labProxyRefFor, settleLabProxyWrites } from "@/lib/lab/lab-playable-server";
import { labPrismTapsRoot } from "@/lib/lab/lab-prism-taps-server";
import { locateLabInput } from "@/lib/lab/lab-inputs-server";
import { labEvidenceCitations, type LabEvidenceCitation } from "@/lib/lab/lab-evidence-server";

/**
 * DELETING A LAB TAKE, AND EVERYTHING THAT GOES WITH IT (owner, 2026-09-28:
 * "we need a delete function for the R&D lab so I can delete [things] and it
 * needs water fall to delete the telemetry and other data that goes with it").
 *
 * Two steps, the way a desktop's Trash works:
 *
 *  1. TRASH (`trashLabRuns`): the take leaves every listing, picker, count,
 *     facet, the Visualize chooser and the /runs index, and nothing is
 *     removed, so Restore puts it back exactly. It is curation, like a star,
 *     so it takes the curation path with a scoped check only: a take still
 *     rendering or settling is refused and pointed at the stop path.
 *
 *  2. DELETE PERMANENTLY / EMPTY TRASH (`purgeLabRuns`): the waterfall. Its
 *     files (the output, a 10-bit take's proxy, its cockpit-taps tensors, its
 *     poster sprites, frames saved from it) and its mutable rows (the flight
 *     record and seal with the torch allocator series, the trace events and
 *     prompt nodes, the render-attempt telemetry and its children, verdicts
 *     naming it, the origin rows of frames that go) are removed. It runs
 *     inside the library's global destructive-maintenance fence
 *     (`withLibraryDestructiveMaintenance`, AGENTS: "deletion uses its
 *     existing global maintenance checks"), so it is refused while anything
 *     renders, with the fence's own DESTRUCTIVE_MAINTENANCE_BUSY 409.
 *
 * WHAT A PURGE KEEPS, AND WHY (every item is named in the manifest's `keep`):
 *
 *  - The Run's ledger row, its Generation Receipt, its lineage edges and its
 *    staged-input lifecycle rows. All four are append-only IN THE DATABASE
 *    (triggers and foreign keys abort a DELETE whoever asks; see
 *    lib/server/sqlite.ts), and no code in this repository deletes receipt
 *    evidence. About 70 KB a take, against the hundreds of MB that go.
 *  - The take's `lab_runs` row, marked `purged_at`, with its star, tags and
 *    note cleared: the tombstone that says the files were deleted on purpose.
 *    A child's parent link, a shot's "its Run" link (/runs/<id>) and a
 *    verdict file that names it all still resolve to something that says so.
 *  - Shared things, counted before anything goes: a start picture in the Lab
 *    input store (other takes, Reproduce and ladders read it by digest; a
 *    take's start pictures stay even when that take goes in the same batch),
 *    a frame saved from this take, or the copy "Use as input" made of its
 *    output, that another take, a chain, a ladder, a Prompt-tab record or a
 *    Training Set item uses, a poster whose bytes a byte-identical
 *    reproduction shares, a file some project record names.
 *  - What other records own: a chain made from this take (its own files), a
 *    ladder's cell and base pointers (the ladder's durable cursor), the
 *    staged-input claim sidecar (its reclaimer's).
 *
 * A TRAINING SET'S TAKE IS NOT DELETED UNDER IT (review, 2026-09-28, on the
 * integration branch with subject training, #181): a Training Set item of a
 * take's clip or still re-reads the take's own output through its ledger row
 * when a Training Run starts, so a take an item (or a queued Training Run's
 * frozen manifest) binds is refused a permanent delete, naming the set, until
 * the artist marks that item dropped (a set has no remove; a dropped item is
 * never trained on). A saved frame an item binds is kept, with its origin,
 * like any other frame something uses. The training tables are read only
 * where the schema has them.
 *
 * WHAT A PURGE COULD NOT REMOVE IS NOT LOST: a file that stayed (a permission,
 * bytes that are not the receipt's, a crash between the rows and the files)
 * is still listed by the manifest of the deleted take, a second purge of it
 * sweeps what is left, and `listLabRunIdsWithLeftovers` finds every deleted
 * take that still has something on disk. A frame's or a copy's origin row
 * goes only once its file is gone, so the file can always be found again.
 *
 * THE EVIDENCE RULE: a take a committed parity verdict names, or a doc cites,
 * is never deleted silently and never made undeletable. The manifest lists
 * each citing line and the purge needs `confirmEvidence` naming exactly those
 * takes.
 *
 * THE PLAN IS THE ONE THE ARTIST SAW: the purge recomputes the manifest inside
 * the fence and refuses, with the fresh one, when its digest differs from the
 * one the dialog showed (the Upscale and V2V plans' rule).
 *
 * The manifest (`labDeleteManifest`) is a pure read: it never creates or
 * migrates the database and writes no file.
 */

export type LabDeleteAction = "trash" | "purge";
export type LabTakeState = "live" | "trashed" | "purged" | "missing";

export const LAB_DELETE_MAX_IDS = 500;
const RUN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const ACTIVE = new Set(["admitting", "queued", "claimed", "running"]);
/** The pack's own marker for a folder it wrote (comfy-nodes/cockpit-taps/taps.py SESSION_MARKER). */
export const LAB_TAPS_SESSION_MARKER = ".cockpit-taps-session";
/** Where a take can be stopped: the work queue's Stop (the system monitor), which is this route. Scripts read it from `stopPath`. */
export const LAB_STOP_PATH = 'POST /api/queue {"action":"kill","jobId":"<run id>"}';
/** Where the artist stops it: the Stop beside it in the work queue, under the status pill at the top of every page. */
export const LAB_STOP_WORDS = "Stop it in the work queue first (open the status pill at the top of the page)";

/* The telemetry tables that hang off a render attempt, children before the attempt (no FK cascades them). */
const TELEMETRY_CHILDREN = Object.freeze([
  { table: "telemetry_workflow_snapshots", shotColumn: false },
  { table: "telemetry_keyframe_reviews", shotColumn: true },
  { table: "telemetry_vlm_reviews", shotColumn: true },
  { table: "telemetry_clip_metrics", shotColumn: true },
  { table: "telemetry_preferences", shotColumn: true },
  { table: "telemetry_artifacts", shotColumn: true },
  { table: "telemetry_recommendations", shotColumn: false },
] as const);

export interface LabDeleteRows {
  /** The table the rows are in. */
  readonly store: string;
  readonly what: string;
  readonly count: number;
  /** The bytes of their text columns (the database's own size is not measured row by row). */
  readonly bytes: number;
}

export type LabDeleteFileKind = "output" | "proxy" | "taps" | "poster" | "frame" | "copy" | "early-observation";

export interface LabDeleteFile {
  readonly kind: LabDeleteFileKind;
  /** Where it is, relative to its root: `output/…`, `input/…` or `posters/…`. */
  readonly path: string;
  readonly bytes: number;
  /** A folder's file count (the taps); 1 for a file. */
  readonly files: number;
}

export interface LabDeleteKept {
  readonly store: string;
  readonly what: string;
  readonly why: string;
  readonly count?: number;
  readonly bytes?: number;
}

export interface LabDeleteRefusal {
  readonly code: "missing" | "purged" | "not-trashed" | "active" | "settling" | "window" | "ladder-running" | "chain-running" | "training";
  /** In the artist's words (the dialog prints it as it is). */
  readonly message: string;
  /** For a take still rendering: the route that stops it, for a script (the page names where the Stop is). */
  readonly stopPath?: string;
}

export interface LabDeleteTake {
  readonly runId: string;
  readonly state: LabTakeState;
  readonly trashedAt: string | null;
  readonly purgedAt: string | null;
  readonly mode: string | null;
  readonly packageId: string | null;
  readonly status: string | null;
  readonly createdAt: string | null;
  readonly refusal: LabDeleteRefusal | null;
  readonly remove: { readonly rows: readonly LabDeleteRows[]; readonly files: readonly LabDeleteFile[] };
  readonly keep: readonly LabDeleteKept[];
  readonly evidence: readonly LabEvidenceCitation[];
}

export interface LabDeleteManifest {
  readonly action: LabDeleteAction;
  readonly takes: readonly LabDeleteTake[];
  readonly totals: {
    readonly takes: number;
    readonly refused: number;
    readonly rows: number;
    readonly files: number;
    readonly bytes: number;
    readonly keptBytes: number;
    /** The takes the repository cites: a purge needs these named in `confirmEvidence`. */
    readonly cited: readonly string[];
  };
  /** What a purge must present (the digest of everything but the poster cache and sizes). */
  readonly manifestSha256: string;
  readonly generatedAt: string;
}

export class LabDeleteError extends Error {
  readonly status: number;
  readonly code: string;
  readonly detail: Readonly<Record<string, unknown>>;
  constructor(status: number, code: string, message: string, detail: Record<string, unknown> = {}) {
    super(message);
    this.name = "LabDeleteError";
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
  body(): Record<string, unknown> {
    return { error: this.message, code: this.code, ...this.detail };
  }
}

/** The ids a request names: Run ids, each once, at most 500. */
export function parseLabDeleteIds(value: unknown): string[] {
  const list = typeof value === "string" ? value.split(",") : value;
  if (!Array.isArray(list)) throw new LabDeleteError(400, "invalid-request", "Name the takes by their Run ids.");
  const ids = [...new Set(list.map((entry) => (typeof entry === "string" ? entry.trim().toLowerCase() : "")).filter(Boolean))];
  if (!ids.length) throw new LabDeleteError(400, "invalid-request", "Name at least one take.");
  if (ids.length > LAB_DELETE_MAX_IDS) throw new LabDeleteError(400, "invalid-request", `One request deletes at most ${LAB_DELETE_MAX_IDS} takes; ${ids.length} were named.`);
  const bad = ids.find((id) => !RUN_ID.test(id));
  if (bad) throw new LabDeleteError(400, "invalid-request", `\`${bad.slice(0, 40)}\` is not a Run id.`);
  return ids;
}

// ── reading one take's facts ────────────────────────────────────────────────

interface TakeRow {
  run_id: string;
  mode: string;
  package_id: string;
  created_at: string;
  settled_at: string | null;
  trashed_at: string | null;
  purged_at: string | null;
  status: string | null;
  result_json: string | null;
  inputs_json: string | null;
}

/* The reads run on the read-only handle for the manifest and on the writable one inside the purge's fence. */
type Db = Pick<ReadOnlySqliteDatabase, "prepare">;

const count = (db: Db, sql: string, ...params: unknown[]): { n: number; bytes: number } => {
  const row = db.prepare(sql).get(...params) as { n: number | null; bytes: number | null } | undefined;
  return { n: Number(row?.n ?? 0), bytes: Number(row?.bytes ?? 0) };
};

function tableExists(db: Db, table: string): boolean {
  return Boolean(db.prepare("SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = ?").get(table));
}

function rel(root: string, file: string, label: string): string {
  return `${label}/${path.relative(root, file).split(path.sep).join("/")}`;
}

async function statFile(file: string): Promise<{ bytes: number } | null> {
  try {
    const stat = await fs.lstat(file);
    return stat.isFile() ? { bytes: stat.size } : null;
  } catch {
    return null;
  }
}

async function folderSize(dir: string): Promise<{ bytes: number; files: number }> {
  let bytes = 0;
  let files = 0;
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      const inner = await folderSize(full);
      bytes += inner.bytes;
      files += inner.files;
    } else if (entry.isFile()) {
      bytes += (await fs.stat(full).catch(() => ({ size: 0 }))).size;
      files += 1;
    }
  }
  return { bytes, files };
}

/** The taps folder a purge may remove: a direct child named exactly the Run id, a real folder, carrying the pack's marker. */
export async function labTapsSession(runId: string): Promise<{ readonly dir: string; readonly removable: boolean; readonly why: string | null } | null> {
  const root = labPrismTapsRoot(OUTPUT_DIR);
  const dir = path.join(root, runId);
  let stat;
  try {
    stat = await fs.lstat(dir);
  } catch {
    return null;
  }
  if (stat.isSymbolicLink() || !stat.isDirectory()) return { dir, removable: false, why: "it is not a folder the taps pack wrote (a link, or not a folder)" };
  try {
    const marker = await fs.lstat(path.join(dir, LAB_TAPS_SESSION_MARKER));
    if (!marker.isFile()) return { dir, removable: false, why: "its session marker is not a plain file" };
  } catch {
    return { dir, removable: false, why: `it carries no ${LAB_TAPS_SESSION_MARKER} marker, so the taps pack did not write it` };
  }
  return { dir, removable: true, why: null };
}

/** The top-level JSON records beside the projects (db.json, ingredients-renders.json, the libraries). */
async function projectRecordTexts(): Promise<{ readonly name: string; readonly text: string }[]> {
  const dirs = new Set<string>();
  try {
    dirs.add(resolveStoreDataDir());
  } catch {
    /* no isolated store in this process: nothing to read */
  }
  const ingredients = process.env.NODE_TEST_CONTEXT && process.env.ZB_TEST_INGREDIENTS_DATA_DIR
    ? path.resolve(process.env.ZB_TEST_INGREDIENTS_DATA_DIR)
    : path.join(process.cwd(), "data");
  dirs.add(ingredients);
  const texts: { name: string; text: string }[] = [];
  for (const dir of dirs) {
    const names = await fs.readdir(dir).catch(() => [] as string[]);
    for (const name of names.filter((entry) => entry.endsWith(".json")).sort()) {
      const text = await fs.readFile(path.join(dir, name), "utf8").catch(() => null);
      if (text !== null) texts.push({ name, text });
    }
  }
  return texts;
}

function mentions(text: string, needle: string): number {
  let n = 0;
  for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + needle.length)) n += 1;
  return n;
}

/** What the Lab made FROM this take and put in its input store: a frame it saved, or the copy Use as input made. */
interface DerivedFact {
  readonly kind: "frame" | "copy";
  readonly sha256: string;
  readonly originKeys: readonly string[];
}

/** A Training Set item, or a queued or running Training Run's frozen manifest, that names this take or these bytes. */
interface TrainingUse {
  readonly setId: string;
  readonly setName: string | null;
  readonly subject: string;
  readonly position: number | null;
  /** The Training Run, when it is a Run's frozen manifest rather than the set's own item. */
  readonly trainingRunId: string | null;
}

function trainingUseWords(use: TrainingUse): string {
  const set = use.setName ? `the Training Set “${use.setName}” (${use.subject})` : `a Training Set of ${use.subject}`;
  if (use.trainingRunId) return `the Training Run ${use.trainingRunId.slice(0, 8)} of ${set}${use.position ? `, item ${use.position}` : ""}`;
  return `${set}${use.position ? `, item ${use.position}` : ""}`;
}

/*
 * SUBJECT TRAINING'S HOLD ON A TAKE (#181; the tables exist where that branch is merged). A take-clip or
 * take-still item re-reads the take's own output through `readLabRun` when a Training Run starts (its
 * `source.runId`); a take-frame item reads its saved frame from the input store (`source.inputSha256`, the
 * item's `bytes_sha256`). A queued or running Training Run's frozen manifest reads the same sources; a
 * stopped or failed one resumes from its own folder's copies, so it holds nothing here. An item the artist
 * marked DROPPED is never trained on (a set has no remove; dropping is how an item leaves it), so it holds
 * nothing either: its row stays as the set's record.
 */
const TRAINING_ACTIVE_RUN = "('queued', 'running')";

function trainingUsesOfTake(db: Db, runId: string): TrainingUse[] {
  const uses: TrainingUse[] = [];
  if (tableExists(db, "subject_training_set_items") && tableExists(db, "subject_training_sets")) {
    for (const item of db.prepare(
      `SELECT item.set_id, sets.name, sets.subject_name, item.position FROM subject_training_set_items AS item
         JOIN subject_training_sets AS sets ON sets.set_id = item.set_id
        WHERE item.kind IN ('take-clip', 'take-still') AND item.role <> 'dropped' AND json_extract(item.source_json, '$.runId') = ?
        ORDER BY sets.name, item.position`,
    ).all(runId) as { set_id: string; name: string; subject_name: string; position: number }[]) {
      uses.push({ setId: item.set_id, setName: item.name, subject: item.subject_name, position: Number(item.position), trainingRunId: null });
    }
  }
  if (tableExists(db, "subject_training_runs")) {
    for (const run of db.prepare(
      `SELECT run.run_id, run.set_id, run.subject_name, json_extract(item.value, '$.position') AS position
         FROM subject_training_runs AS run, json_each(run.manifest_json, '$.items') AS item
        WHERE run.status IN ${TRAINING_ACTIVE_RUN} AND json_extract(item.value, '$.role') <> 'dropped'
          AND json_extract(item.value, '$.kind') IN ('take-clip', 'take-still') AND json_extract(item.value, '$.source.runId') = ?`,
    ).all(runId) as { run_id: string; set_id: string; subject_name: string; position: number | null }[]) {
      uses.push({ setId: run.set_id, setName: null, subject: run.subject_name, position: run.position == null ? null : Number(run.position), trainingRunId: run.run_id });
    }
  }
  return uses;
}

/**
 * A set item or a queued/running Training Run that binds these bytes from the Lab's input store: a saved
 * frame (take-frame) or, since 2026-09-29, a copy of a character's Canvas picture (character-view, which
 * also keeps its copy by its character-reference origin), so the refusal names the Training Set.
 */
function trainingUsesOfBytes(db: Db, sha: string): TrainingUse[] {
  const uses: TrainingUse[] = [];
  if (tableExists(db, "subject_training_set_items") && tableExists(db, "subject_training_sets")) {
    for (const item of db.prepare(
      `SELECT item.set_id, sets.name, sets.subject_name, item.position FROM subject_training_set_items AS item
         JOIN subject_training_sets AS sets ON sets.set_id = item.set_id
        WHERE item.kind IN ('take-frame', 'character-view') AND item.role <> 'dropped' AND (item.bytes_sha256 = ? OR json_extract(item.source_json, '$.inputSha256') = ?)
        ORDER BY sets.name, item.position`,
    ).all(sha, sha) as { set_id: string; name: string; subject_name: string; position: number }[]) {
      uses.push({ setId: item.set_id, setName: item.name, subject: item.subject_name, position: Number(item.position), trainingRunId: null });
    }
  }
  if (tableExists(db, "subject_training_runs")) {
    for (const run of db.prepare(
      `SELECT run.run_id, run.set_id, run.subject_name, json_extract(item.value, '$.position') AS position
         FROM subject_training_runs AS run, json_each(run.manifest_json, '$.items') AS item
        WHERE run.status IN ${TRAINING_ACTIVE_RUN} AND json_extract(item.value, '$.role') <> 'dropped' AND json_extract(item.value, '$.kind') IN ('take-frame', 'character-view')
          AND (json_extract(item.value, '$.bytesSha256') = ? OR json_extract(item.value, '$.source.inputSha256') = ?)`,
    ).all(sha, sha) as { run_id: string; set_id: string; subject_name: string; position: number | null }[]) {
      uses.push({ setId: run.set_id, setName: null, subject: run.subject_name, position: run.position == null ? null : Number(run.position), trainingRunId: run.run_id });
    }
  }
  return uses;
}

interface Facts {
  readonly row: TakeRow | null;
  readonly output: ReturnType<typeof labRunOutputOf>;
  readonly inputs: readonly string[];
  readonly windowOf: string | null;
  readonly runningChains: readonly string[];
  readonly chainsFrom: readonly string[];
  readonly ladders: readonly { readonly ladderId: string; readonly state: string }[];
  readonly children: number;
  readonly rows: LabDeleteRows[];
  readonly attemptIds: readonly string[];
  readonly receipt: { n: number; bytes: number };
  readonly job: { n: number; bytes: number };
  readonly edges: number;
  readonly stagedInputs: number;
  readonly derived: readonly DerivedFact[];
  /** Training Set items (and queued Training Runs) that re-read this take's own output. */
  readonly training: readonly TrainingUse[];
  /** Training Runs of any state whose frozen manifest names this take: their records keep its id, and stay. */
  readonly trainingRecords: number;
}

function readFacts(db: Db, runId: string): Facts {
  const hasTrash = labTrashColumns(db);
  const row = db.prepare(
    `SELECT lab.run_id, lab.mode, lab.package_id, lab.created_at, lab.settled_at,
            ${hasTrash ? "lab.trashed_at, lab.purged_at" : "NULL AS trashed_at, NULL AS purged_at"},
            run.status, run.result_json, json_extract(run.payload_json, '$.intent.inputs') AS inputs_json
       FROM lab_runs AS lab LEFT JOIN cockpit_jobs AS run ON run.id = lab.run_id
      WHERE lab.run_id = ?`,
  ).get(runId) as TakeRow | undefined;
  const empty: Facts = {
    row: null, output: null, inputs: [], windowOf: null, runningChains: [], chainsFrom: [], ladders: [], children: 0, rows: [], attemptIds: [],
    receipt: { n: 0, bytes: 0 }, job: { n: 0, bytes: 0 }, edges: 0, stagedInputs: 0, derived: [], training: [], trainingRecords: 0,
  };
  if (!row) return empty;
  let result: unknown = {};
  try { result = JSON.parse(row.result_json ?? "{}"); } catch { result = {}; }
  let inputs: string[] = [];
  try {
    const parsed = JSON.parse(row.inputs_json ?? "[]") as unknown;
    if (Array.isArray(parsed)) inputs = parsed.filter((entry): entry is string => typeof entry === "string" && SHA256.test(entry));
  } catch { inputs = []; }

  const window = db.prepare(
    `SELECT chain.chain_id AS chain_id FROM lab_chains AS chain, json_each(chain.windows_json) AS w WHERE json_extract(w.value, '$.runId') = ? LIMIT 1`,
  ).get(runId) as { chain_id: string } | undefined;
  const chains = db.prepare(
    `SELECT chain_id, status FROM lab_chains WHERE json_extract(source_json, '$.origin.kind') = 'lab-run' AND json_extract(source_json, '$.origin.runId') = ?`,
  ).all(runId) as { chain_id: string; status: string }[];
  const ladders = db.prepare(
    `SELECT DISTINCT ladder.ladder_id, ladder.state FROM lab_ladders AS ladder
      WHERE EXISTS (SELECT 1 FROM lab_ladder_cells AS cell WHERE cell.ladder_id = ladder.ladder_id AND cell.run_id = ?)
         OR instr(ladder.spec_json, ?) > 0`,
  ).all(runId, runId) as { ladder_id: string; state: string }[];
  const children = count(db, `SELECT COUNT(*) AS n, 0 AS bytes FROM lab_runs WHERE parent_run_id = ?${hasTrash ? " AND purged_at IS NULL" : ""}`, runId).n;

  const rows: LabDeleteRows[] = [];
  const push = (store: string, what: string, measured: { n: number; bytes: number }) => {
    if (measured.n > 0) rows.push({ store, what, count: measured.n, bytes: measured.bytes });
  };
  push("lab_run_flight_events", "flight record (every ComfyUI message the take's prompt produced)",
    count(db, "SELECT COUNT(*) AS n, SUM(length(payload_json)) AS bytes FROM lab_run_flight_events WHERE run_id = ?", runId));
  push("lab_run_flight_seals", "flight seal (ComfyUI's history, its log lines and the torch allocator series)",
    count(db, "SELECT COUNT(*) AS n, SUM(length(history_json) + length(log_json) + length(COALESCE(torch_json, '')) + length(notes_json)) AS bytes FROM lab_run_flight_seals WHERE prompt_id = ?", runId));
  push("cockpit_trace_events", "trace events",
    count(db, "SELECT COUNT(*) AS n, SUM(length(message) + length(meta_json) + length(path_json)) AS bytes FROM cockpit_trace_events WHERE job_id = ? OR prompt_id = ?", runId, runId));
  push("cockpit_trace_prompt_nodes", "trace prompt nodes",
    count(db, "SELECT COUNT(*) AS n, SUM(length(class_type) + length(title)) AS bytes FROM cockpit_trace_prompt_nodes WHERE prompt_id = ?", runId));
  const attempts = tableExists(db, "telemetry_render_attempts")
    ? (db.prepare("SELECT id, length(COALESCE(prompt_raw, '')) + length(context_json) + length(artifact_keyframe_json) + length(artifact_clip_json) AS bytes FROM telemetry_render_attempts WHERE id = ? OR job_id = ? OR prompt_id = ?").all(runId, runId, runId) as { id: string; bytes: number }[])
    : [];
  const attemptIds = attempts.map((attempt) => attempt.id);
  for (const child of TELEMETRY_CHILDREN) {
    if (!tableExists(db, child.table)) continue;
    const marks = attemptIds.map(() => "?").join(", ");
    const where = [attemptIds.length ? `render_attempt_id IN (${marks})` : null, child.shotColumn ? "shot_id = ?" : null].filter(Boolean).join(" OR ");
    if (!where) continue;
    const params = [...attemptIds, ...(child.shotColumn ? [runId] : [])];
    const measured = count(db, `SELECT COUNT(*) AS n, 0 AS bytes FROM ${child.table} WHERE ${where}`, ...params);
    push(child.table, `telemetry: ${child.table.replace("telemetry_", "").replace(/_/g, " ")}`, measured);
  }
  push("telemetry_render_attempts", "telemetry: the render attempt", { n: attempts.length, bytes: attempts.reduce((sum, attempt) => sum + Number(attempt.bytes ?? 0), 0) });
  push("lab_verdicts", "Compare verdicts naming it",
    count(db, "SELECT COUNT(*) AS n, SUM(length(note)) AS bytes FROM lab_verdicts WHERE run_a = ? OR run_b = ?", runId, runId));

  /* Frames saved from it and copies Use as input made of it. An origin row outlives its file only while the file is still there. */
  const made = (db.prepare(
    "SELECT sha256, origin_key, kind FROM lab_input_origins WHERE kind IN ('take-frame', 'take-output') AND json_extract(origin_json, '$.runId') = ? ORDER BY kind, sha256, origin_key",
  ).all(runId) as { sha256: string; origin_key: string; kind: string }[]);
  const bySha = new Map<string, { kind: DerivedFact["kind"]; keys: string[] }>();
  for (const origin of made) {
    const kind = origin.kind === "take-output" ? "copy" : "frame";
    const key = `${kind}\u0000${origin.sha256}`;
    const held = bySha.get(key) ?? { kind, keys: [] };
    held.keys.push(origin.origin_key);
    bySha.set(key, held);
  }

  return {
    row,
    /* The ledger's record of its output, whatever its state: a deleted take's leftovers are found by it. */
    output: labRunOutputOf(result),
    inputs,
    windowOf: window?.chain_id ?? null,
    runningChains: chains.filter((chain) => chain.status === "running").map((chain) => chain.chain_id),
    chainsFrom: chains.map((chain) => chain.chain_id),
    ladders: ladders.map((ladder) => ({ ladderId: ladder.ladder_id, state: ladder.state })),
    children,
    rows,
    attemptIds,
    receipt: count(db, "SELECT COUNT(*) AS n, SUM(length(payload_json)) AS bytes FROM generation_receipt_events WHERE run_id = ?", runId),
    job: count(db, "SELECT COUNT(*) AS n, SUM(length(payload_json) + length(COALESCE(result_json, ''))) AS bytes FROM cockpit_jobs WHERE id = ?", runId),
    edges: count(db, "SELECT COUNT(*) AS n, 0 AS bytes FROM run_relationships WHERE parent_run_id = ? OR child_run_id = ?", runId, runId).n,
    stagedInputs: count(db, "SELECT COUNT(*) AS n, 0 AS bytes FROM workflow_package_run_inputs WHERE run_id = ?", runId).n,
    derived: [...bySha].map(([key, held]) => ({ kind: held.kind, sha256: key.split("\u0000")[1], originKeys: held.keys })),
    training: row.purged_at ? [] : trainingUsesOfTake(db, runId),
    trainingRecords: tableExists(db, "subject_training_runs")
      ? count(db, "SELECT COUNT(DISTINCT run.run_id) AS n, 0 AS bytes FROM subject_training_runs AS run, json_each(run.manifest_json, '$.items') AS item WHERE json_extract(item.value, '$.source.runId') = ?", runId).n
      : 0,
  };
}

function stateOf(row: TakeRow | null): LabTakeState {
  if (!row) return "missing";
  if (row.purged_at) return "purged";
  if (row.trashed_at) return "trashed";
  return "live";
}

/** A date as the artist reads it (the day, never the ISO clock). */
export function labDeleteDay(at: string): string {
  return at.slice(0, 10);
}

/**
 * Why this take cannot take this action now, in words, or null. A take deleted before is refused, unless
 * this is a purge and something of it is still on disk or in a table (`leftovers`): then the purge sweeps it.
 */
function refusalFor(action: LabDeleteAction, runId: string, facts: Facts, leftovers = false): LabDeleteRefusal | null {
  const short = runId.slice(0, 8);
  const row = facts.row;
  if (!row) return { code: "missing", message: `${short} is not a Lab take.` };
  if (row.purged_at && (action !== "purge" || !leftovers)) return { code: "purged", message: `${short} was already deleted permanently (${labDeleteDay(row.purged_at)}).` };
  if (facts.windowOf) {
    return { code: "window", message: `${short} is a window of the chain ${facts.windowOf.slice(0, 8)}; a window goes with its chain, never on its own.` };
  }
  if (row.status && ACTIVE.has(row.status)) {
    const doing = row.status === "running" ? "is still rendering" : "is waiting to render";
    return { code: "active", message: `${short} ${doing}. ${LAB_STOP_WORDS}; a take is never deleted while it runs.`, stopPath: LAB_STOP_PATH };
  }
  if (row.status === "succeeded" && !row.settled_at) {
    return { code: "settling", message: `${short} finished and is still being settled (its output and evidence are being written); try again in a moment.` };
  }
  if (action === "trash") return null;
  if (!row.trashed_at) return { code: "not-trashed", message: `${short} is not in the Trash. Delete moves a take to the Trash first; it is deleted permanently from there.` };
  const running = facts.ladders.filter((ladder) => ladder.state === "running" || ladder.state === "stopping");
  if (running.length) {
    return { code: "ladder-running", message: `${short} belongs to the ladder ${running[0].ladderId.slice(0, 8)}, which is ${running[0].state}; stop it (or let it finish) first.` };
  }
  if (facts.runningChains.length) {
    return { code: "chain-running", message: `The chain ${facts.runningChains[0].slice(0, 8)} is working from ${short}'s file; stop it (or let it finish) first.` };
  }
  if (facts.training.length) {
    const first = facts.training[0];
    const more = facts.training.length > 1 ? ` (and ${facts.training.length - 1} more)` : "";
    const undo = first.trainingRunId ? "let that Training Run finish, or stop it, first" : "mark that item dropped in the Training tab first (a dropped item is never trained on)";
    return { code: "training", message: `${short}'s file is ${trainingUseWords(first)}${more}, which trains from these exact bytes; ${undo}. It stays in the Trash.` };
  }
  return null;
}

interface SharedCounts {
  /** Other live-or-trashed takes whose output has these bytes (a byte-identical Reproduce). */
  readonly posterSharers: (sha: string) => readonly string[];
  /** Who else uses a stored input (by digest), in words, or []. */
  readonly inputUsers: (sha: string) => readonly string[];
  /** Other takes whose ledger row names this very output file. */
  readonly outputSharers: (ref: ComfyRef) => readonly string[];
}

function sharedCounts(db: Db, batch: ReadonlySet<string>, records: readonly { name: string; text: string }[]): SharedCounts {
  const hasTrash = labTrashColumns(db);
  const notPurged = hasTrash ? "AND lab.purged_at IS NULL" : "";
  const others = (ids: readonly string[]) => ids.filter((id) => !batch.has(id));
  return {
    posterSharers: (sha) => others((db.prepare(
      `SELECT lab.run_id FROM lab_runs AS lab JOIN cockpit_jobs AS run ON run.id = lab.run_id
        WHERE json_extract(run.result_json, '$.workflowPackageOutput.sha256') = ? ${notPurged}`,
    ).all(sha) as { run_id: string }[]).map((entry) => entry.run_id)).map((id) => `take ${id.slice(0, 8)}`),
    outputSharers: (ref) => others((db.prepare(
      `SELECT lab.run_id FROM lab_runs AS lab JOIN cockpit_jobs AS run ON run.id = lab.run_id
        WHERE json_extract(run.result_json, '$.workflowPackageOutput.ref.filename') = ?
          AND json_extract(run.result_json, '$.workflowPackageOutput.ref.subfolder') = ? ${notPurged}`,
    ).all(ref.filename, ref.subfolder ?? "") as { run_id: string }[]).map((entry) => entry.run_id)).map((id) => `take ${id.slice(0, 8)}`),
    inputUsers: (sha) => {
      const users: string[] = [];
      /* Another origin of the same bytes is another reason they are there (a frame or a copy of a take outside this batch, a character's reference). */
      const origins = (db.prepare("SELECT kind, origin_json FROM lab_input_origins WHERE sha256 = ?").all(sha) as { kind: string; origin_json: string }[])
        .filter((origin) => {
          if (origin.kind !== "take-frame" && origin.kind !== "take-output") return true;
          try { return !batch.has(String((JSON.parse(origin.origin_json) as { runId?: unknown }).runId)); } catch { return true; }
        });
      if (origins.length) users.push(`${origins.length} other origin${origins.length === 1 ? "" : "s"} (${[...new Set(origins.map((origin) => origin.kind))].join(", ")})`);
      /*
       * EVERY take whose start picture it is, INCLUDING a take in this same batch and one deleted before: a
       * take's own inputs always stay (its manifest says so, "the artist's own inputs stay"), so a frame of A
       * that B started from is never removed with A, whether B goes in the same delete, went before, or stays.
       */
      const starters = db.prepare(
        `SELECT run.id AS id, ${hasTrash ? "lab.purged_at" : "NULL"} AS purged_at FROM cockpit_jobs AS run
           LEFT JOIN lab_runs AS lab ON lab.run_id = run.id
          WHERE EXISTS (SELECT 1 FROM json_each(run.payload_json, '$.intent.inputs') AS i WHERE i.value = ?)
          ORDER BY run.created_at, run.id`,
      ).all(sha) as { id: string; purged_at: string | null }[];
      const runs = starters.filter((entry) => !entry.purged_at).map((entry) => entry.id);
      const gone = starters.filter((entry) => entry.purged_at).map((entry) => entry.id);
      const takes = (ids: readonly string[]) => (ids.length === 1 ? `take ${ids[0].slice(0, 8)}` : `${ids.length} takes (${ids.slice(0, 3).map((id) => id.slice(0, 8)).join(", ")}${ids.length > 3 ? ", …" : ""})`);
      if (runs.length) users.push(`the input of ${takes(runs)}`);
      if (gone.length) users.push(`the start picture of ${takes(gone)} deleted before, and a take's start pictures stay`);
      const chains = (db.prepare("SELECT chain_id FROM lab_chains WHERE instr(source_json, ?) > 0 OR instr(windows_json, ?) > 0").all(sha, sha) as { chain_id: string }[]);
      if (chains.length) users.push(`the chain ${chains[0].chain_id.slice(0, 8)}${chains.length > 1 ? ` and ${chains.length - 1} more` : ""}`);
      const ladders = (db.prepare("SELECT ladder_id FROM lab_ladders WHERE instr(spec_json, ?) > 0").all(sha) as { ladder_id: string }[]);
      if (ladders.length) users.push(`the ladder ${ladders[0].ladder_id.slice(0, 8)}`);
      const texts = tableExists(db, "lab_text_runs") ? count(db, "SELECT COUNT(*) AS n, 0 AS bytes FROM lab_text_runs WHERE instr(input_json, ?) > 0", sha).n : 0;
      if (texts) users.push(`${texts} Prompt-tab record${texts === 1 ? "" : "s"}`);
      const staged = count(db, "SELECT COUNT(*) AS n, 0 AS bytes FROM workflow_package_run_inputs WHERE artifact_sha256 = ? AND state NOT IN ('deleted', 'quarantined')", sha).n;
      if (staged) users.push(`${staged} staged Run input${staged === 1 ? "" : "s"} not yet reclaimed`);
      const named = records.filter((record) => record.text.includes(sha)).map((record) => record.name);
      if (named.length) users.push(`the project record${named.length === 1 ? "" : "s"} ${named.join(", ")}`);
      const training = trainingUsesOfBytes(db, sha);
      if (training.length) users.push(`bound into ${trainingUseWords(training[0])}${training.length > 1 ? ` and ${training.length - 1} more` : ""}, which trains from these exact bytes`);
      return users;
    },
  };
}

async function posterFiles(sha: string): Promise<{ file: string; bytes: number }[]> {
  let dir: string;
  try {
    dir = path.join(labPosterCacheDir(), sha.slice(0, 2));
  } catch {
    return [];
  }
  const names = await fs.readdir(dir).catch(() => [] as string[]);
  const found: { file: string; bytes: number }[] = [];
  for (const name of names.filter((entry) => entry.startsWith(`${sha}.`) && !entry.endsWith(".tmp")).sort()) {
    const stat = await statFile(path.join(dir, name));
    if (stat) found.push({ file: path.join(dir, name), bytes: stat.bytes });
  }
  return found;
}

function kb(bytes: number): string {
  return bytes >= 1_048_576 ? `${(bytes / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

interface PlannedTarget {
  readonly kind: LabDeleteFileKind;
  readonly file: string;
  readonly folder: boolean;
  /** A frame's or a copy's origin rows: removed once this file is gone (so a file that stays can be found again). */
  readonly origins?: readonly { readonly sha256: string; readonly originKey: string }[];
}

interface Planned {
  readonly take: LabDeleteTake;
  readonly facts: Facts;
  /** The absolute files a purge removes (taps as a folder). */
  readonly targets: readonly PlannedTarget[];
  /** Origin rows (sha, origin_key) whose file is not on disk any more: they go with the rows. */
  readonly originsGoing: readonly { readonly sha256: string; readonly originKey: string }[];
  /** Its poster sprites are its own (no other take made the same bytes), so every one of them goes. */
  readonly postersGo: boolean;
}

const DERIVED_WORDS: Readonly<Record<DerivedFact["kind"], (sha: string) => string>> = Object.freeze({
  frame: (sha: string) => `a frame saved from it (${sha.slice(0, 12)}) and where it came from`,
  copy: (sha: string) => `the copy of its output that Use as input made (${sha.slice(0, 12)}) and where it came from`,
});

async function planTake(
  db: Db,
  runId: string,
  action: LabDeleteAction,
  shared: SharedCounts,
  records: readonly { name: string; text: string }[],
  citations: readonly LabEvidenceCitation[],
): Promise<Planned> {
  const facts = readFacts(db, runId);
  const row = facts.row;
  const keep: LabDeleteKept[] = [];
  const files: LabDeleteFile[] = [];
  const targets: PlannedTarget[] = [];
  const originsGoing: { sha256: string; originKey: string }[] = [];
  const state = stateOf(row);
  let postersGo = false;

  /*
   * Every state reads the same things: a take deleted before is read for what it LEFT (its ledger row still
   * names its output, its origin rows still name a frame whose file stayed), so a second purge sweeps it.
   */
  if (row) {
    /* The output the ledger row names, and only it: a chain's files share the take's name prefix. */
    const output = facts.output;
    if (output) {
      const file = refToPath(output.ref);
      const stat = await statFile(file);
      const users = [
        ...shared.outputSharers(output.ref),
        ...records.filter((record) => record.text.includes(JSON.stringify(output.ref.filename))).map((record) => `the project record ${record.name}`),
      ];
      /* What a purge left is re-checked here: a file of that name holding other bytes is not the take's to remove. */
      const foreign = stat && state === "purged" && !users.length
        ? (await identifyLocalArtifact(output.ref).catch(() => null))?.sha256 !== output.sha256
        : false;
      if (stat && users.length) keep.push({ store: "file", what: `its output ${output.ref.filename}`, why: `${users.join(" and ")} name${users.length === 1 ? "s" : ""} this file`, bytes: stat.bytes });
      else if (stat && foreign) keep.push({ store: "file", what: `a file named like its output (${output.ref.filename})`, why: "its bytes are not the ones the take's receipt records, so it is not the take's file and stays", bytes: stat.bytes });
      else if (stat) {
        files.push({ kind: "output", path: rel(OUTPUT_DIR, file, "output"), bytes: stat.bytes, files: 1 });
        targets.push({ kind: "output", file, folder: false });
      }
      const proxy = refToPath(labProxyRefFor(output.ref));
      const proxyStat = await statFile(proxy);
      if (proxyStat) {
        files.push({ kind: "proxy", path: rel(OUTPUT_DIR, proxy, "output"), bytes: proxyStat.bytes, files: 1 });
        targets.push({ kind: "proxy", file: proxy, folder: false });
      }
      const posters = await posterFiles(output.sha256);
      const sharers = shared.posterSharers(output.sha256);
      postersGo = sharers.length === 0;
      if (posters.length && sharers.length) {
        keep.push({ store: "poster cache", what: `${posters.length} poster sprite${posters.length === 1 ? "" : "s"}`, why: `${sharers.join(", ")} made the same bytes and shows the same poster`, bytes: posters.reduce((sum, entry) => sum + entry.bytes, 0) });
      } else {
        for (const poster of posters) {
          files.push({ kind: "poster", path: rel(labPosterCacheDir(), poster.file, "posters"), bytes: poster.bytes, files: 1 });
          targets.push({ kind: "poster", file: poster.file, folder: false });
        }
      }
      /* The store holds the output's bytes and no origin says this take put them there: an upload, or a copy made before copies were recorded. */
      if (!facts.derived.some((entry) => entry.sha256 === output.sha256)) {
        const stored = await locateLabInput(output.sha256);
        if (stored) keep.push({ store: "lab input store", what: `a picture in the Lab input store with the same bytes as its output (${output.sha256.slice(0, 12)})`, why: "no record says this take put it there (an upload of the same bytes, or a Use as input made before copies were recorded), so it stays", bytes: stored.byteLength });
      }
    }
    for(const observation of await prismFacePurgeFiles(runId)) {
      files.push({kind:"early-observation",path:rel(prismFaceCacheDirectory(),observation.file,"early-observations"),bytes:observation.bytes,files:1});
      targets.push({kind:"early-observation",file:observation.file,folder:false});
    }
    const taps = await labTapsSession(runId);
    if (taps?.removable) {
      const size = await folderSize(taps.dir);
      files.push({ kind: "taps", path: rel(OUTPUT_DIR, taps.dir, "output"), bytes: size.bytes, files: size.files });
      targets.push({ kind: "taps", file: taps.dir, folder: true });
    } else if (taps) {
      keep.push({ store: "file", what: `the folder ${rel(OUTPUT_DIR, taps.dir, "output")}`, why: taps.why ?? "it is not a taps session" });
    }
    for (const derived of facts.derived) {
      const users = shared.inputUsers(derived.sha256);
      const located = await locateLabInput(derived.sha256);
      const origins = derived.originKeys.map((originKey) => ({ sha256: derived.sha256, originKey }));
      if (users.length) {
        keep.push({ store: "lab input store", what: DERIVED_WORDS[derived.kind](derived.sha256), why: `it is ${users.join("; ")}`, bytes: located?.byteLength });
        continue;
      }
      if (located) {
        const file = refToPath(located.ref);
        files.push({ kind: derived.kind, path: rel(OUTPUT_DIR, file, "output"), bytes: located.byteLength, files: 1 });
        targets.push({ kind: derived.kind, file, folder: false, origins });
      } else {
        originsGoing.push(...origins);
      }
    }
  }

  const rows = [...facts.rows];
  const originRows = originsGoing.length + targets.reduce((sum, target) => sum + (target.origins?.length ?? 0), 0);
  if (originRows) rows.push({ store: "lab_input_origins", what: "where the saved frames and copies came from", count: originRows, bytes: 0 });
  if (row) {
    keep.push({ store: "lab_runs", what: "the take's row, as a tombstone (its star, tags and note are cleared)", why: "it says the files were deleted on purpose, for the links and children that still name the take" });
    if (facts.job.n) keep.push({ store: "cockpit_jobs + generation_receipt_events", what: `the Run's ledger row and its Generation Receipt (${facts.receipt.n} event${facts.receipt.n === 1 ? "" : "s"})`, why: "append-only evidence: the database itself refuses to delete it", count: facts.job.n + facts.receipt.n, bytes: facts.job.bytes + facts.receipt.bytes });
    if (facts.edges) keep.push({ store: "run_relationships", what: `${facts.edges} lineage edge${facts.edges === 1 ? "" : "s"}`, why: "append-only evidence: the database itself refuses to delete it", count: facts.edges });
    if (facts.stagedInputs) keep.push({ store: "workflow_package_run_inputs", what: `${facts.stagedInputs} staged input record${facts.stagedInputs === 1 ? "" : "s"} and the claim note beside them`, why: "the Run-input reclaimer owns them and has already reclaimed the files it may", count: facts.stagedInputs });
    if (facts.inputs.length) keep.push({ store: "lab input store", what: `its ${facts.inputs.length} start picture${facts.inputs.length === 1 ? "" : "s"}`, why: "the artist's own inputs stay: other takes, Reproduce and ladders read them by digest" });
    if (facts.children) keep.push({ store: "lab_runs", what: `${facts.children} take${facts.children === 1 ? "" : "s"} made from it (variants, reproductions)`, why: "they stay, and say their parent was deleted", count: facts.children });
    if (facts.chainsFrom.length) keep.push({ store: "lab_chains", what: `${facts.chainsFrom.length === 1 ? "the chain" : `${facts.chainsFrom.length} chains`} made from it (${facts.chainsFrom.map((id) => id.slice(0, 8)).join(", ")})`, why: "a chain keeps its own files and says where it came from" });
    if (facts.ladders.length) keep.push({ store: "lab_ladders", what: `its place in ${facts.ladders.length === 1 ? "the ladder" : `${facts.ladders.length} ladders`} ${facts.ladders.map((ladder) => ladder.ladderId.slice(0, 8)).join(", ")}`, why: "a ladder's cells are its durable cursor; the cell shows the take as deleted" });
    if (facts.trainingRecords) keep.push({ store: "subject_training_runs", what: `the record of ${facts.trainingRecords} Training Run${facts.trainingRecords === 1 ? "" : "s"} that trained on it`, why: "a Training Run's frozen manifest is its evidence: it keeps the take's id and the SHA-256 of what it trained on", count: facts.trainingRecords });
    const named = records.map((record) => ({ name: record.name, n: mentions(record.text, runId) })).filter((entry) => entry.n > 0);
    if (named.length) keep.push({ store: "project records", what: `${named.map((entry) => `${entry.name} (${entry.n})`).join(", ")} name this take`, why: "a shot keeps its own copy of a still sent from the Lab and the note of where it came from; nothing in a project is rewritten" });
  }

  const leftovers = state === "purged" && (files.length > 0 || rows.length > 0);
  const refusal = refusalFor(action, runId, facts, leftovers);
  const take: LabDeleteTake = {
    runId,
    state,
    trashedAt: row?.trashed_at ?? null,
    purgedAt: row?.purged_at ?? null,
    mode: row?.mode ?? null,
    packageId: row?.package_id ?? null,
    status: row?.status ?? null,
    createdAt: row?.created_at ?? null,
    refusal,
    /* A take deleted before lists only what it left; with nothing left it is refused and lists nothing. */
    remove: { rows: !row || (state === "purged" && !leftovers) ? [] : rows, files: !row || (state === "purged" && !leftovers) ? [] : files },
    keep: state === "purged" && !leftovers ? [] : keep,
    evidence: citations,
  };
  return { take, facts, targets, originsGoing, postersGo };
}

/** The digest a purge must present: every decision, not the poster cache or any size. */
function manifestDigest(action: LabDeleteAction, takes: readonly LabDeleteTake[]): string {
  return stableJsonSha256({
    action,
    takes: takes.map((take) => ({
      runId: take.runId,
      state: take.state,
      refusal: take.refusal?.code ?? null,
      rows: take.remove.rows.map((entry) => [entry.store, entry.count]),
      files: take.remove.files.filter((file) => file.kind !== "poster").map((file) => file.path),
      keep: take.keep.map((entry) => `${entry.store}:${entry.what}`),
      evidence: take.evidence.map((entry) => `${entry.source}:${entry.line}`),
    })),
  });
}

function totalsOf(takes: readonly LabDeleteTake[]): LabDeleteManifest["totals"] {
  let rows = 0;
  let files = 0;
  let bytes = 0;
  let keptBytes = 0;
  for (const take of takes) {
    if (take.refusal) continue;
    for (const entry of take.remove.rows) { rows += entry.count; bytes += entry.bytes; }
    for (const file of take.remove.files) { files += file.files; bytes += file.bytes; }
    for (const entry of take.keep) keptBytes += entry.bytes ?? 0;
  }
  return {
    takes: takes.length,
    refused: takes.filter((take) => take.refusal).length,
    rows,
    files,
    bytes,
    keptBytes,
    cited: takes.filter((take) => take.evidence.length > 0 && !take.refusal).map((take) => take.runId),
  };
}

async function planAll(db: Db, ids: readonly string[], action: LabDeleteAction): Promise<{ manifest: LabDeleteManifest; planned: Planned[] }> {
  const records = await projectRecordTexts();
  const shared = sharedCounts(db, new Set(ids), records);
  const citations = labEvidenceCitations(ids);
  const planned: Planned[] = [];
  for (const runId of ids) planned.push(await planTake(db, runId, action, shared, records, citations.get(runId) ?? []));
  const takes = planned.map((entry) => entry.take);
  return {
    planned,
    manifest: { action, takes, totals: totalsOf(takes), manifestSha256: manifestDigest(action, takes), generatedAt: new Date().toISOString() },
  };
}

/** Every take in the Trash (not yet emptied), oldest first, at most 500. A read. */
export function listTrashedLabRunIds(): string[] {
  try {
    return (readExistingCockpitDb((db) => (labTrashColumns(db)
      ? db.prepare(`SELECT run_id FROM lab_runs WHERE trashed_at IS NOT NULL AND purged_at IS NULL ORDER BY trashed_at ASC, run_id ASC LIMIT ${LAB_DELETE_MAX_IDS}`).all()
      : [])) as { run_id: string }[] | null ?? []).map((row) => row.run_id);
  } catch (error) {
    if (error instanceof Error && /no such table/i.test(error.message)) return [];
    throw error;
  }
}

/**
 * `GET /api/lab/runs/delete-manifest`: what deleting these takes would remove and keep, and why, with the
 * digest a purge must present. A pure read: no database is created or migrated and no file is written.
 */
export async function labDeleteManifest(ids: readonly string[], action: LabDeleteAction): Promise<LabDeleteManifest> {
  let result: LabDeleteManifest | null;
  try {
    result = await readExistingCockpitDbAsync(async (db) => (tableExists(db, "lab_runs") ? (await planAll(db, ids, action)).manifest : null));
  } catch (error) {
    if (!(error instanceof Error && /no such table/i.test(error.message))) throw error;
    result = null;
  }
  if (result) return result;
  /* No database (or no Lab yet): every id is simply not a take. Nothing is created. */
  const takes = ids.map((runId): LabDeleteTake => ({
    runId, state: "missing", trashedAt: null, purgedAt: null, mode: null, packageId: null, status: null, createdAt: null,
    refusal: { code: "missing", message: `${runId.slice(0, 8)} is not a Lab take.` }, remove: { rows: [], files: [] }, keep: [], evidence: [],
  }));
  return { action, takes, totals: totalsOf(takes), manifestSha256: manifestDigest(action, takes), generatedAt: new Date().toISOString() };
}

// ── trash and restore: curation, with the scoped check ─────────────────────

export interface LabTrashResult {
  readonly op: "trash" | "restore";
  /** The takes this call moved. */
  readonly changed: readonly string[];
  /** The takes already where they were asked to go. */
  readonly unchanged: readonly string[];
  readonly at: string;
}

type WritableDb = ReturnType<typeof cockpitDb>;

function inTransaction<T>(db: WritableDb, body: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = body();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/**
 * Move takes to the Trash, or bring them back. All or nothing: a take that is still running or settling, a
 * chain's window, a deleted or unknown take refuses the whole call in words (409, nothing changed), so the
 * dialog's count is what happened. Trash and Restore change only `trashed_at`; nothing is removed, so a
 * restored take is exactly what it was.
 */
export function trashLabRuns(ids: readonly string[], op: "trash" | "restore", now: Date = new Date()): LabTrashResult {
  const db = cockpitDb();
  const at = now.toISOString();
  return inTransaction(db, () => {
    const refusals: { runId: string; refusal: LabDeleteRefusal }[] = [];
    const changed: string[] = [];
    const unchanged: string[] = [];
    for (const runId of ids) {
      const facts = readFacts(db, runId);
      const state = stateOf(facts.row);
      if (op === "restore") {
        if (state === "missing" || state === "purged") {
          refusals.push({ runId, refusal: state === "missing" ? { code: "missing", message: `${runId.slice(0, 8)} is not a Lab take.` } : { code: "purged", message: `${runId.slice(0, 8)} was deleted permanently; there is nothing left to restore.` } });
        } else if (state === "live") unchanged.push(runId);
        else changed.push(runId);
        continue;
      }
      const refusal = refusalFor("trash", runId, facts);
      if (refusal) refusals.push({ runId, refusal });
      else if (state === "trashed") unchanged.push(runId);
      else changed.push(runId);
    }
    if (refusals.length) {
      throw new LabDeleteError(409, "refused", refusals.length === 1 ? refusals[0].refusal.message : `${refusals.length} of the ${ids.length} takes cannot be ${op === "trash" ? "moved to the Trash" : "restored"} now; nothing was changed.`, { refusals });
    }
    const write = db.prepare(op === "trash"
      ? "UPDATE lab_runs SET trashed_at = ?, updated_at = ? WHERE run_id = ? AND trashed_at IS NULL AND purged_at IS NULL"
      : "UPDATE lab_runs SET trashed_at = NULL, updated_at = ? WHERE run_id = ? AND trashed_at IS NOT NULL AND purged_at IS NULL");
    for (const runId of changed) {
      if (op === "trash") write.run(at, at, runId);
      else write.run(at, runId);
    }
    return { op, changed, unchanged, at };
  });
}

// ── delete permanently: the waterfall, inside the global maintenance fence ──

export interface LabPurgeRequest {
  readonly ids: readonly string[];
  /** The digest of the manifest the dialog showed. */
  readonly manifestSha256: string;
  /** Exactly the takes the manifest said the repository cites. */
  readonly confirmEvidence: readonly string[];
}

export interface LabPurgeFileOutcome {
  readonly runId: string;
  readonly kind: LabDeleteFileKind;
  readonly path: string;
  readonly outcome: "removed" | "already-gone" | "kept";
  readonly bytes: number;
  readonly reason?: string;
}

export interface LabPurgeReport {
  readonly purged: readonly string[];
  readonly at: string;
  readonly rows: readonly { readonly store: string; readonly count: number }[];
  readonly files: readonly LabPurgeFileOutcome[];
  readonly bytesRemoved: number;
  readonly manifestSha256: string;
}

export interface LabPurgeDependencies {
  /** The global destructive-maintenance fence (a test passes the real one with its queue probe stubbed). */
  readonly fence: <T>(resourceId: string, label: string, action: () => Promise<T>) => Promise<T>;
  readonly now: () => Date;
}

const PURGE_DEFAULTS: LabPurgeDependencies = {
  fence: (resourceId, label, action) => withLibraryDestructiveMaintenance(resourceId, label, action),
  now: () => new Date(),
};

function deleteRows(db: WritableDb, planned: Planned): { store: string; count: number }[] {
  const runId = planned.take.runId;
  const removed: { store: string; count: number }[] = [];
  const run = (store: string, sql: string, ...params: unknown[]) => {
    const changes = Number(db.prepare(sql).run(...params).changes ?? 0);
    if (changes > 0) removed.push({ store, count: changes });
  };
  run("lab_run_flight_events", "DELETE FROM lab_run_flight_events WHERE run_id = ?", runId);
  run("lab_run_flight_seals", "DELETE FROM lab_run_flight_seals WHERE prompt_id = ?", runId);
  /* In the same transaction as the flight rows: the flight backfill re-copies any trace row it still finds. */
  run("cockpit_trace_events", "DELETE FROM cockpit_trace_events WHERE job_id = ? OR prompt_id = ?", runId, runId);
  run("cockpit_trace_prompt_nodes", "DELETE FROM cockpit_trace_prompt_nodes WHERE prompt_id = ?", runId);
  const attemptIds = (db.prepare("SELECT id FROM telemetry_render_attempts WHERE id = ? OR job_id = ? OR prompt_id = ?").all(runId, runId, runId) as { id: string }[]).map((row) => row.id);
  for (const child of TELEMETRY_CHILDREN) {
    const where = [attemptIds.length ? `render_attempt_id IN (${attemptIds.map(() => "?").join(", ")})` : null, child.shotColumn ? "shot_id = ?" : null].filter(Boolean).join(" OR ");
    if (where) run(child.table, `DELETE FROM ${child.table} WHERE ${where}`, ...attemptIds, ...(child.shotColumn ? [runId] : []));
  }
  if (attemptIds.length) run("telemetry_render_attempts", `DELETE FROM telemetry_render_attempts WHERE id IN (${attemptIds.map(() => "?").join(", ")})`, ...attemptIds);
  run("lab_verdicts", "DELETE FROM lab_verdicts WHERE run_a = ? OR run_b = ?", runId, runId);
  for (const origin of planned.originsGoing) run("lab_input_origins", "DELETE FROM lab_input_origins WHERE sha256 = ? AND origin_key = ?", origin.sha256, origin.originKey);
  return removed;
}

function safePosterDir(): string | null {
  try {
    return labPosterCacheDir();
  } catch {
    return null;
  }
}

/**
 * A taps session's files go first and its marker last: a removal that stops part way (a permission) leaves
 * the folder still marked as the pack's, so a later purge still recognises it and finishes the job. One
 * removed all at once could lose the marker first and leave a folder no purge would ever touch again.
 */
async function removeTapsSession(dir: string): Promise<void> {
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    if (entry.name === LAB_TAPS_SESSION_MARKER) continue;
    await fs.rm(path.join(dir, entry.name), { recursive: true, force: false });
  }
  await fs.rm(path.join(dir, LAB_TAPS_SESSION_MARKER), { force: true });
  await fs.rmdir(dir);
}

async function removeTarget(planned: Planned, target: Planned["targets"][number]): Promise<LabPurgeFileOutcome> {
  const runId = planned.take.runId;
  const listed = planned.take.remove.files.find((file) => file.kind === target.kind && (target.folder || target.file.endsWith(file.path.split("/").at(-1)!)));
  const label = listed?.path ?? path.basename(target.file);
  const bytes = listed?.bytes ?? 0;
  const gone = (): LabPurgeFileOutcome => ({ runId, kind: target.kind, path: label, outcome: "already-gone", bytes: 0 });
  try {
    if (target.kind === "taps") {
      const session = await labTapsSession(runId);
      if (!session) return gone();
      if (!session.removable) return { runId, kind: target.kind, path: label, outcome: "kept", bytes: 0, reason: session.why ?? undefined };
      await removeTapsSession(session.dir);
      return { runId, kind: target.kind, path: label, outcome: "removed", bytes };
    }
    const stat = await fs.lstat(target.file).catch(() => null);
    if (!stat) return gone();
    if (!stat.isFile()) return { runId, kind: target.kind, path: label, outcome: "kept", bytes: 0, reason: "it is not a plain file" };
    if (target.kind === "output" && planned.facts.output) {
      /* The bytes the receipt describes, and no others: a file of that name holding other bytes stays. */
      const identity = await identifyLocalArtifact(planned.facts.output.ref).catch(() => null);
      if (!identity || identity.sha256 !== planned.facts.output.sha256) {
        return { runId, kind: target.kind, path: label, outcome: "kept", bytes: 0, reason: "its bytes are not the ones the take's receipt records, so it is not the take's file" };
      }
    }
    if(target.kind === "early-observation" && !(await prismFacePurgeFiles(runId)).some(file=>file.file===target.file)) {
      return {runId,kind:target.kind,path:label,outcome:"kept",bytes:0,reason:"its bytes no longer prove this Run's early observation ownership"};
    }
    await fs.rm(target.file);
    return { runId, kind: target.kind, path: label, outcome: "removed", bytes: stat.size };
  } catch (error) {
    /* The system's words, with the machine's own folders said as the manifest says them (output/…, posters/…). */
    let said = error instanceof Error ? error.message : String(error);
    for (const [root, name] of [[OUTPUT_DIR, "output"], [safePosterDir(), "posters"], [prismFaceCacheDirectory(), "early-observations"]] as const) if (root) said = said.split(root).join(name);
    return { runId, kind: target.kind, path: label, outcome: "kept", bytes: 0, reason: `it could not be removed: ${said}` };
  }
}

/**
 * Delete takes from the Trash for good. Inside the global destructive-maintenance fence: the manifest is
 * recomputed there and must be the one the dialog showed; every take must be in the Trash and at rest; the
 * cited ones must be confirmed by name. Then, in ONE transaction, each take is marked purged (its star,
 * tags and note cleared) and its mutable rows go; then the in-flight posters and playable proxies of its
 * bytes settle; then its files go, each re-checked as it is removed, and a frame's or a copy's origin row
 * goes once its file has. A file that cannot go is reported (the dialog lists it with its reason), never
 * un-purges the take, and stays listed by the take's manifest, so a second purge of the same take sweeps
 * what is left; a take deleted before with nothing left is refused ("purged").
 */
export async function purgeLabRuns(request: LabPurgeRequest, overrides: Partial<LabPurgeDependencies> = {}): Promise<LabPurgeReport> {
  const d = { ...PURGE_DEFAULTS, ...overrides };
  const ids = parseLabDeleteIds(request.ids);
  if (typeof request.manifestSha256 !== "string" || !SHA256.test(request.manifestSha256)) {
    throw new LabDeleteError(400, "invalid-request", "A permanent delete carries the digest of the manifest the dialog showed (manifestSha256).");
  }
  if (!Array.isArray(request.confirmEvidence) || request.confirmEvidence.some((id) => typeof id !== "string")) {
    throw new LabDeleteError(400, "invalid-request", "confirmEvidence lists the cited takes the artist confirmed (an empty list when none is cited).");
  }
  return d.fence("lab-takes", "Delete Lab takes permanently", async () => {
    const db = cockpitDb();
    const { manifest, planned } = await planAll(db, ids, "purge");
    if (manifest.manifestSha256 !== request.manifestSha256) {
      throw new LabDeleteError(409, "manifest-drift", "What these takes hold changed since the dialog read it; read it again and confirm what it says now. Nothing was deleted.", { manifest });
    }
    const refused = manifest.takes.filter((take) => take.refusal);
    if (refused.length) {
      throw new LabDeleteError(409, "refused", refused.length === 1 ? refused[0].refusal!.message : `${refused.length} of the ${ids.length} takes cannot be deleted now; nothing was deleted.`, { refusals: refused.map((take) => ({ runId: take.runId, refusal: take.refusal })), manifest });
    }
    const cited = [...manifest.totals.cited].sort();
    const confirmed = [...new Set(request.confirmEvidence.map((id) => id.toLowerCase()))].sort();
    if (cited.join(",") !== confirmed.join(",")) {
      throw new LabDeleteError(409, "evidence-unconfirmed", cited.length
        ? `${cited.length === 1 ? "One take is" : `${cited.length} takes are`} cited as evidence (${cited.map((id) => id.slice(0, 8)).join(", ")}); confirm ${cited.length === 1 ? "it" : "them"} by name to delete. Nothing was deleted.`
        : "None of these takes is cited as evidence; confirmEvidence must be empty. Nothing was deleted.", { cited, manifest });
    }

    const at = d.now().toISOString();
    const rows = new Map<string, number>();
    const count = (store: string, n: number) => { if (n > 0) rows.set(store, (rows.get(store) ?? 0) + n); };
    inTransaction(db, () => {
      for (const entry of planned) {
        if (entry.take.state === "purged") {
          /* A second sweep of what a purge left: the take must still be the deleted one the manifest read. */
          const still = db.prepare("SELECT purged_at FROM lab_runs WHERE run_id = ?").get(entry.take.runId) as { purged_at: string | null } | undefined;
          if (!still?.purged_at) throw new LabDeleteError(409, "manifest-drift", `${entry.take.runId.slice(0, 8)} changed while it was being deleted; nothing was deleted.`);
        } else {
          const marked = Number(db.prepare(
            "UPDATE lab_runs SET purged_at = ?, starred = 0, tags_json = '[]', note = '', updated_at = ? WHERE run_id = ? AND trashed_at IS NOT NULL AND purged_at IS NULL",
          ).run(at, at, entry.take.runId).changes ?? 0);
          /* Restored (or deleted) by someone else since the manifest: the whole purge is refused, nothing changed. */
          if (marked !== 1) throw new LabDeleteError(409, "manifest-drift", `${entry.take.runId.slice(0, 8)} left the Trash while it was being deleted; nothing was deleted.`);
        }
        for (const removed of deleteRows(db, entry)) count(removed.store, removed.count);
      }
    });

    const files: LabPurgeFileOutcome[] = [];
    const dropOrigins = db.prepare("DELETE FROM lab_input_origins WHERE sha256 = ? AND origin_key = ?");
    for (const entry of planned) {
      const output = entry.facts.output;
      /* In-flight posters and proxies of these bytes land first, so the sweeps below find them. */
      if (output) {
        await settleLabPosterDecodes(output.sha256);
        await settleLabProxyWrites(output.ref, output.sha256);
      }
      for (const target of entry.targets) {
        if (target.kind === "poster") continue;
        const outcome = await removeTarget(entry, target);
        files.push(outcome);
        /* A frame's or a copy's origin goes only with its file: one that stayed can be found, and swept, again. */
        if (target.origins?.length && outcome.outcome !== "kept") {
          for (const origin of target.origins) count("lab_input_origins", Number(dropOrigins.run(origin.sha256, origin.originKey).changes ?? 0));
        }
      }
      if (output) {
        /* A proxy written while the purge waited (its player was open): swept too. */
        const proxy = refToPath(labProxyRefFor(output.ref));
        if (await statFile(proxy)) files.push(await removeTarget(entry, { kind: "proxy", file: proxy, folder: false }));
        /* The posters are listed again after the decodes settled: one that landed during the purge goes too. */
        if (entry.postersGo) {
          for (const poster of await posterFiles(output.sha256)) {
            files.push(await removeTarget(entry, { kind: "poster", file: poster.file, folder: false }));
          }
        }
      }
    }
    return {
      purged: planned.map((entry) => entry.take.runId),
      at,
      rows: [...rows].map(([store, n]) => ({ store, count: n })),
      files,
      bytesRemoved: files.filter((file) => file.outcome === "removed").reduce((sum, file) => sum + file.bytes, 0),
      manifestSha256: manifest.manifestSha256,
    };
  });
}

/**
 * Every take deleted permanently that still has something of it on disk or in a table (a file its purge
 * could not remove, or a purge cut short between its rows and its files), newest deletion first, at most
 * 500. The Trash offers to finish deleting them. A read: nothing is created, migrated or written.
 */
export async function listLabRunIdsWithLeftovers(): Promise<string[]> {
  try {
    return (await readExistingCockpitDbAsync(async (db) => {
      if (!tableExists(db, "lab_runs") || !labTrashColumns(db)) return [];
      const deleted = db.prepare(
        `SELECT lab.run_id, run.result_json FROM lab_runs AS lab LEFT JOIN cockpit_jobs AS run ON run.id = lab.run_id
          WHERE lab.purged_at IS NOT NULL ORDER BY lab.purged_at DESC, lab.run_id DESC LIMIT 5000`,
      ).all() as { run_id: string; result_json: string | null }[];
      if (!deleted.length) return [];
      /* A cheap look first (a stat or two each); only a take with something there is planned in full. */
      const withOrigins = new Set((db.prepare(
        "SELECT DISTINCT json_extract(origin_json, '$.runId') AS run_id FROM lab_input_origins WHERE kind IN ('take-frame', 'take-output')",
      ).all() as { run_id: string | null }[]).map((entry) => entry.run_id));
      const candidates: string[] = [];
      for (const entry of deleted) {
        let result: unknown = {};
        try { result = JSON.parse(entry.result_json ?? "{}"); } catch { result = {}; }
        const output = labRunOutputOf(result);
        const something = withOrigins.has(entry.run_id)
          || Boolean(await labTapsSession(entry.run_id))
          || (output ? Boolean(await statFile(refToPath(output.ref))) || Boolean(await statFile(refToPath(labProxyRefFor(output.ref)))) || (await posterFiles(output.sha256)).length > 0 : false);
        if (something) candidates.push(entry.run_id);
      }
      if (!candidates.length) return [];
      const { manifest } = await planAll(db, candidates.slice(0, LAB_DELETE_MAX_IDS), "purge");
      return manifest.takes.filter((take) => !take.refusal && take.state === "purged").map((take) => take.runId);
    })) ?? [];
  } catch (error) {
    if (error instanceof Error && /no such table/i.test(error.message)) return [];
    throw error;
  }
}

/** The 409 body of the fence's own refusal, in the project DELETE's shape. */
export function labDeleteBusyBody(error: DestructiveMaintenanceBusyError): Record<string, unknown> {
  return { error: error.message, code: error.code, activeShotIds: error.activeShotIds, activeJobs: error.activeJobs };
}
