import "server-only";
import { cockpitDb } from "@/lib/server/sqlite";
import type { TakeReceiptHeadAngle, TakeReceiptReading, TakeReceiptVerdict, TakeRunStatus, TakeStackRun } from "@/lib/projects/take-stack";
import type { ComfyRef } from "@/lib/projects/types";

/**
 * ONE SHOT'S RUNS, AS TAKES (spec §3, P4). A read of rows that were always there: every still Run (the project-keyframe
 * Workflow Package Runs) and every clip Run (the render stages and chains) the ledger holds for this exact project and
 * shot, newest first, each with the output it wrote and the digest the worker recorded, and from its receipt the seed it
 * bound and the digest of its output artifact. Scoped by project AND shot, because a copied shot keeps its id.
 *
 * READ-ONLY. It writes nothing, settles nothing and reconciles nothing: only the durable worker settles a Run. A
 * payload or result that does not parse gives a take with fewer facts, never an error, because a history must not
 * break the panel it sits in. `take-stack.ts` joins these to the shot record.
 */

/** The newest Runs read for one shot. Beyond this the stack says nothing; the ledger keeps them. */
export const TAKE_STACK_RUN_LIMIT = 60;

interface Row {
  id: string;
  kind: string;
  status: string;
  stage: string | null;
  resource_type: string | null;
  payload_json: string;
  result_json: string;
  last_error: string | null;
  created_at: string;
  finished_at: string | null;
}

type Json = Record<string, unknown>;
const record = (value: unknown): Json => (value && typeof value === "object" && !Array.isArray(value) ? value as Json : {});
const text = (value: unknown): string | null => (typeof value === "string" && value.length > 0 ? value : null);
const integer = (value: unknown): number | null => (typeof value === "number" && Number.isSafeInteger(value) ? value : null);
const finite = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);
const sha = (value: unknown): string | null => (typeof value === "string" && /^[a-f0-9]{64}$/.test(value) ? value : null);
function parse(json: string | null | undefined): Json {
  try { return record(JSON.parse(json ?? "{}")); } catch { return {}; }
}
function ref(value: unknown): ComfyRef | null {
  const row = record(value);
  const filename = text(row.filename);
  if (!filename) return null;
  return { filename, subfolder: typeof row.subfolder === "string" ? row.subfolder : "", type: row.type === "input" ? "input" : row.type === "temp" ? "temp" : "output" };
}
const STATUSES = new Set<TakeRunStatus>(["admitting", "queued", "claimed", "running", "succeeded", "failed", "stopped"]);

/** A slot's bound value by name, from a receipt's declared bindings or a package payload's bindings. */
function boundSeed(slots: unknown, nameKey: "name" | "slotId", valueKey: "expected" | "value"): number | null {
  if (!Array.isArray(slots)) return null;
  const slot = slots.map(record).find((entry) => entry[nameKey] === "seed");
  return slot ? integer(slot[valueKey]) : null;
}

interface ReceiptFacts { seed: number | null; sha256: string | null; byteLength: number | null; output: ComfyRef | null }

/** The latest present declared bindings and output artifact of each Run's receipt. */
function receiptFacts(runIds: readonly string[]): Map<string, ReceiptFacts> {
  const facts = new Map<string, ReceiptFacts>();
  if (runIds.length === 0) return facts;
  let rows: { run_id: string; link: string; payload_json: string }[] = [];
  try {
    rows = cockpitDb().prepare(
      `SELECT run_id, link, payload_json FROM generation_receipt_events
        WHERE run_id IN (${runIds.map(() => "?").join(",")})
          AND state = 'present' AND link IN ('declared-bindings', 'output-artifact')
        ORDER BY sequence ASC`,
    ).all(...runIds) as typeof rows;
  } catch {
    return facts;
  }
  for (const row of rows) {
    const entry = facts.get(row.run_id) ?? { seed: null, sha256: null, byteLength: null, output: null };
    const payload = parse(row.payload_json);
    if (row.link === "declared-bindings") entry.seed = boundSeed(payload.slots, "name", "expected") ?? entry.seed;
    else if (row.link === "output-artifact") {
      entry.sha256 = sha(payload.sha256) ?? entry.sha256;
      entry.byteLength = integer(payload.byteLength) ?? entry.byteLength;
      entry.output = ref(payload.locator) ?? entry.output;
    }
    facts.set(row.run_id, entry);
  }
  return facts;
}

/**
 * The Run has a generation receipt: a present declared-bindings or output-artifact event, the same events that make a
 * take Run's `receipt` true here. For a Run the stack shows through something derived from it (a multi-shot piece).
 */
export function takeRunHasReceipt(runId: string): boolean {
  try {
    return cockpitDb().prepare(
      `SELECT 1 FROM generation_receipt_events
        WHERE run_id = ? AND state = 'present' AND link IN ('declared-bindings', 'output-artifact') LIMIT 1`,
    ).get(runId) !== undefined;
  } catch {
    return false;
  }
}

/** The shot's still and clip Runs, newest first, as takes. */
export function readShotTakeRuns(projectId: string, shotId: string, limit = TAKE_STACK_RUN_LIMIT): TakeStackRun[] {
  let rows: Row[] = [];
  try {
    rows = cockpitDb().prepare(
      `SELECT id, kind, status, stage, resource_type, payload_json, result_json, last_error, created_at, finished_at
         FROM cockpit_jobs
        WHERE project_id = ? AND shot_id = ?
          AND (
            (kind = 'workflow-package' AND resource_type = 'project-keyframe' AND stage = 'keyframe')
            OR (kind IN ('render-stage', 'render-chain') AND stage IN ('keyframe', 'clip'))
          )
        ORDER BY created_at DESC, rowid DESC
        LIMIT ?`,
    ).all(projectId, shotId, Math.max(1, Math.min(200, Math.floor(limit)))) as Row[];
  } catch {
    return [];
  }
  const receipts = receiptFacts(rows.map((row) => row.id));
  return rows.flatMap((row): TakeStackRun[] => {
    const status = STATUSES.has(row.status as TakeRunStatus) ? row.status as TakeRunStatus : null;
    if (!status) return [];
    const payload = parse(row.payload_json), result = parse(row.result_json);
    const receipt = receipts.get(row.id) ?? null;
    if (row.kind === "workflow-package") {
      const output = record(result.workflowPackageOutput);
      const admittedSeed = boundSeed(payload.bindings, "slotId", "value");
      return [{
        runId: row.id, kind: "still", status, createdAt: row.created_at, finishedAt: row.finished_at,
        output: ref(output.ref) ?? receipt?.output ?? null,
        sha256: sha(output.sha256) ?? receipt?.sha256 ?? null,
        byteLength: integer(output.byteLength) ?? receipt?.byteLength ?? null,
        seed: receipt?.seed ?? admittedSeed, admittedSeed,
        packageId: text(record(payload.package).artifactId),
        seconds: null, error: text(row.last_error), fromStillSha256: null, receipt: receipt !== null,
      }];
    }
    /* A render stage or chain: a clip, or (on old lanes) a still drawn by the render route. */
    const snapshot = record(payload.referenceSnapshot);
    const admittedSeed = integer(snapshot.seed) ?? integer(payload.sourceSeed);
    const artifact = record(result.outputArtifact);
    const workflowPackage = record(record(record(record(snapshot.intent).runEvidence).currentInputs).workflowPackage);
    return [{
      runId: row.id, kind: row.stage === "keyframe" ? "still" : "clip", status, createdAt: row.created_at, finishedAt: row.finished_at,
      output: ref(result.output) ?? ref(result.candidateOutput) ?? receipt?.output ?? null,
      sha256: sha(artifact.sha256) ?? receipt?.sha256 ?? null,
      byteLength: integer(artifact.byteLength) ?? receipt?.byteLength ?? null,
      seed: receipt?.seed ?? admittedSeed, admittedSeed,
      packageId: text(workflowPackage.artifactId),
      seconds: finite(record(result.outputProbe).durationSeconds),
      error: text(row.last_error),
      fromStillSha256: sha(record(snapshot.sourceKeyframeIdentity).sha256),
      receipt: receipt !== null,
    }];
  });
}

/**
 * WHAT THE COMPARED TAKES' RECEIPTS SAY (spec §3 "Compare", P9): for each named Run of this project and shot, the words
 * its receipt bound (the declared `prompt` slot, exactly), any head-angle reading a face instrument recorded in its
 * measurements, and the artist's verdict when one was recorded. Read only from the Run's own receipt events: nothing is
 * inferred, so a Run whose receipt holds none of these says so (null), and a Run of another shot is not read at all.
 */
/** At most this many Runs are read at once: Compare shows two, a contact sheet a few more. */
export const TAKE_RECEIPTS_MAX = 8;

/** The first head-angle reading in a measurements payload: a measurement whose value carries pitch or yaw deltas. */
function headAngleOf(payload: Json): TakeReceiptHeadAngle | null {
  const entries = Array.isArray(payload.measurements) ? payload.measurements.map(record) : [];
  for (const entry of entries) {
    const value = record(entry.value);
    const dPitchDeg = finite(value.dPitchDeg), dYawDeg = finite(value.dYawDeg);
    const crossAngle = typeof value.crossAngle === "boolean" ? value.crossAngle : null;
    if (dPitchDeg === null && dYawDeg === null && crossAngle === null) continue;
    return { instrument: text(entry.instrument) ?? text(entry.name), dPitchDeg, dYawDeg, crossAngle };
  }
  return null;
}

export function readTakeReceipts(projectId: string, shotId: string, runIds: readonly string[]): TakeReceiptReading[] {
  const wanted = [...new Set(runIds)].filter((id) => /^[A-Za-z0-9_-]{1,200}$/.test(id)).slice(0, TAKE_RECEIPTS_MAX);
  if (wanted.length === 0) return [];
  let owned: { id: string }[] = [];
  try {
    owned = cockpitDb().prepare(
      `SELECT id FROM cockpit_jobs WHERE project_id = ? AND shot_id = ? AND id IN (${wanted.map(() => "?").join(",")})`,
    ).all(projectId, shotId, ...wanted) as { id: string }[];
  } catch {
    return [];
  }
  const ids = wanted.filter((id) => owned.some((row) => row.id === id));
  if (ids.length === 0) return [];
  let rows: { run_id: string; link: string; payload_json: string; recorded_at: string }[] = [];
  try {
    rows = cockpitDb().prepare(
      `SELECT run_id, link, payload_json, recorded_at FROM generation_receipt_events
        WHERE run_id IN (${ids.map(() => "?").join(",")})
          AND state = 'present' AND link IN ('declared-bindings', 'measurements', 'human-verdict')
        ORDER BY sequence ASC`,
    ).all(...ids) as typeof rows;
  } catch {
    rows = [];
  }
  return ids.map((runId): TakeReceiptReading => {
    let words: string | null = null, headAngle: TakeReceiptHeadAngle | null = null, verdict: TakeReceiptVerdict | null = null;
    for (const row of rows) {
      if (row.run_id !== runId) continue;
      const payload = parse(row.payload_json);
      if (row.link === "declared-bindings") {
        const slot = Array.isArray(payload.slots) ? payload.slots.map(record).find((entry) => entry.name === "prompt") : undefined;
        if (slot && typeof slot.expected === "string") words = slot.expected;
      } else if (row.link === "measurements") {
        headAngle = headAngleOf(payload) ?? headAngle;
      } else if (row.link === "human-verdict" && text(payload.verdict)) {
        /* The latest recorded verdict stands: events are read in the order they were written. */
        verdict = { verdict: text(payload.verdict)!, actor: text(payload.actor), note: text(payload.note), recordedAt: row.recorded_at };
      }
    }
    return { runId, words, headAngle, verdict };
  });
}
