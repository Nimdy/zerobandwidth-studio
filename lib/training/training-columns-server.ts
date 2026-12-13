import "server-only";

import { readGenerationReceipt } from "@/lib/receipts/read";
import { readLabRun, type LabRunListing } from "@/lib/lab/lab-store";
import { readExistingCockpitDb } from "@/lib/server/sqlite-read-only";
import { isKlein, receiptSeed } from "@/lib/training/training-lineage-server";

/**
 * THE STRIP'S LAB COLUMNS AND THE BEFORE REEL'S ARMS, DERIVED (Training
 * Studio §5.2, §6.2; issue #181). A read of the Lab's own records: nothing
 * about them is stored on a set or a run, and nothing here renders.
 *
 *   Before  for one preview cell (its words and seed): the newest finished
 *           Lab t2v Run whose bound words are byte-equal to the cell's and
 *           whose RECEIPT seed is the cell's seed (the seed that rendered,
 *           never the one asked for);
 *   Route   today's route from that Before take: its newest finished Image ->
 *           Video descendant with a klein edit in its chain (Save frame ->
 *           Put a character in -> Image -> Video);
 *   arms    for a before-reel take (arm A, words only): the Lab Runs that
 *           took one of its frames (or its picture whole) as their first
 *           picture (the edits, B), and the Image -> Video Runs that took an
 *           edit's frame or picture (B i2v).
 *
 * A descendant is found forward, one generation at a time: a take's saved
 * frames (lab_input_origins, "take-frame") and its output's own SHA-256 are
 * the pictures it handed on; a Run whose intent's first input is one of them
 * is its child.
 */

export interface ColumnTake {
  readonly runId: string;
  readonly mode: string;
  readonly packageId: string;
  /** The seed its receipt bound, or null when the receipt could not be read. */
  readonly seed: number | null;
  readonly prompt: string;
  readonly createdAt: string;
  readonly output: LabRunListing["output"];
  /** The frame of its parent it was given, when it took a saved frame. */
  readonly fromFrame: number | null;
}

const MAX_CANDIDATES = 40;

function take(run: LabRunListing, fromFrame: number | null = null): ColumnTake {
  return Object.freeze({ runId: run.runId, mode: run.mode, packageId: run.packageId, seed: receiptSeed(run.runId), prompt: run.prompt, createdAt: run.createdAt, output: run.output, fromFrame });
}

/** A Before is the original plain two-stage baseline, never a newer adapted or observed experiment.
 * Require its immutable source, not a package-name substring or the mutable requested intent.
 * This is a reference take, not a claim of matched geometry/model parity with trainer previews. */
function unadaptedBefore(runId: string, cell: { readonly prompt: string; readonly seed: number }): boolean {
  try {
    const receipt = readGenerationReceipt(runId);
    if (receipt.status !== "available" || receipt.links["workflow-package"]?.state !== "present") return false;
    const payload = receipt.links["workflow-package"]?.latestEvent?.payload as Record<string, unknown> | undefined;
    const resource = payload?.resource as { sourceSnapshot?: Record<string, unknown> } | undefined;
    const source = resource?.sourceSnapshot;
    const slots = source?.slotValues;
    return source?.runId === runId && source.mode === "t2v" && source.packageId === "ltx25-lab-t2v-two-stage"
      && source.prompt === cell.prompt && source.seed === cell.seed
      && typeof slots === "object" && slots !== null && !Array.isArray(slots)
      && !Object.keys(slots).some((key) => /adapter|lora/i.test(key))
      && source.earlyFaceObservation === undefined;
  } catch { return false; }
}

/** The newest finished t2v take on exactly these words whose receipt bound this seed, or null. */
export function beforeTake(cell: { readonly prompt: string; readonly seed: number }): ColumnTake | null {
  let ids: string[] = [];
  try {
    const rows = readExistingCockpitDb((db) => db.prepare(
      `SELECT lab.run_id AS runId FROM lab_runs AS lab JOIN cockpit_jobs AS run ON run.id = lab.run_id
       WHERE lab.mode = 't2v' AND run.status = 'succeeded' AND lab.prompt = ?
       ORDER BY lab.created_at DESC LIMIT ${MAX_CANDIDATES}`,
    ).all(cell.prompt)) as { runId: string }[] | null;
    ids = (rows ?? []).map((row) => row.runId);
  } catch {
    return null;
  }
  for (const id of ids) {
    if (receiptSeed(id) !== cell.seed || !unadaptedBefore(id, cell)) continue;
    const run = readLabRun(id);
    if (run) return take(run);
  }
  return null;
}

/** The pictures a take handed on: its saved frames (with their frame numbers) and its output whole. */
function handedOn(runId: string): { readonly sha256: string; readonly frame: number | null }[] {
  const out: { sha256: string; frame: number | null }[] = [];
  try {
    const rows = readExistingCockpitDb((db) => db.prepare(
      `SELECT sha256, json_extract(origin_json, '$.frame') AS frame FROM lab_input_origins
       WHERE kind = 'take-frame' AND json_extract(origin_json, '$.runId') = ?`,
    ).all(runId)) as { sha256: string; frame: number | null }[] | null;
    for (const row of rows ?? []) out.push({ sha256: row.sha256, frame: typeof row.frame === "number" ? row.frame : null });
  } catch {
    /* no origins table: no saved frames */
  }
  const run = readLabRun(runId);
  if (run?.output?.sha256) out.push({ sha256: run.output.sha256, frame: null });
  return out;
}

/** The finished Lab Runs whose first picture is one of these, oldest first. */
function childrenOf(pictures: readonly { readonly sha256: string; readonly frame: number | null }[]): ColumnTake[] {
  if (!pictures.length) return [];
  /* The same bytes both saved as a frame and used whole: the saved frame names which frame it was. */
  const frameOf = new Map<string, number | null>();
  for (const picture of pictures) if (frameOf.get(picture.sha256) == null) frameOf.set(picture.sha256, picture.frame);
  try {
    const rows = readExistingCockpitDb((db) => db.prepare(
      `SELECT id, json_extract(payload_json, '$.intent.inputs[0]') AS first FROM cockpit_jobs
       WHERE resource_type = 'lab-run' AND status = 'succeeded'
         AND json_extract(payload_json, '$.intent.inputs[0]') IN (${pictures.map(() => "?").join(", ")})
       ORDER BY created_at ASC LIMIT 200`,
    ).all(...pictures.map((picture) => picture.sha256))) as { id: string; first: string }[] | null;
    return (rows ?? []).flatMap((row) => {
      const run = readLabRun(row.id);
      return run ? [take(run, frameOf.get(row.first) ?? null)] : [];
    });
  } catch {
    return [];
  }
}

export interface ReelArms {
  readonly a: ColumnTake | null;
  /** The edits of A's frames or picture (B), oldest first. */
  readonly edits: readonly ColumnTake[];
  /** Image -> Video of each edit (B i2v), keyed by the edit's run id, oldest first. */
  readonly i2v: Readonly<Record<string, readonly ColumnTake[]>>;
}

export function reelArms(runId: string): ReelArms {
  const root = readLabRun(runId);
  if (!root) return { a: null, edits: [], i2v: {} };
  const edits = childrenOf(handedOn(runId)).filter((child) => child.mode !== "i2v" && child.mode !== "t2v");
  const i2v: Record<string, readonly ColumnTake[]> = {};
  for (const edit of edits) i2v[edit.runId] = childrenOf(handedOn(edit.runId)).filter((child) => child.mode === "i2v");
  return Object.freeze({ a: take(root), edits: Object.freeze(edits), i2v: Object.freeze(i2v) });
}

/** Today's route from a Before take: its newest Image -> Video descendant with a klein edit between. */
export function routeTake(beforeRunId: string): ColumnTake | null {
  const arms = reelArms(beforeRunId);
  const candidates = arms.edits.filter((edit) => isKlein(edit.packageId)).flatMap((edit) => arms.i2v[edit.runId] ?? []);
  return candidates.length ? candidates[candidates.length - 1] : null;
}

export interface TrainingColumns {
  readonly cells: readonly { readonly before: ColumnTake | null; readonly route: ColumnTake | null }[];
  readonly reels: Readonly<Record<string, ReelArms>>;
}

export function trainingColumns(input: { readonly cells: readonly { readonly prompt: string; readonly seed: number }[]; readonly reelRunIds: readonly string[] }): TrainingColumns {
  const cells = input.cells.map((cell) => {
    const before = beforeTake(cell);
    return { before, route: before ? routeTake(before.runId) : null };
  });
  const reels: Record<string, ReelArms> = {};
  for (const id of input.reelRunIds) reels[id] = reelArms(id);
  return Object.freeze({ cells: Object.freeze(cells), reels: Object.freeze(reels) });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Read `cells=` (base64url JSON [{prompt, seed}], at most 8) and `reels=` (at most 16 run ids), or say why not. */
export function parseColumnsQuery(params: URLSearchParams): { readonly cells: { prompt: string; seed: number }[]; readonly reelRunIds: string[]; readonly refusal: string | null } {
  let cells: { prompt: string; seed: number }[] = [];
  const raw = params.get("cells");
  if (raw) {
    try {
      const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as unknown;
      if (!Array.isArray(parsed) || parsed.length > 8 || parsed.some((cell) => !cell || typeof cell.prompt !== "string" || !Number.isInteger(cell.seed))) {
        return { cells: [], reelRunIds: [], refusal: "cells= is at most 8 {prompt, seed} cells, as base64url JSON." };
      }
      cells = parsed.map((cell) => ({ prompt: cell.prompt as string, seed: cell.seed as number }));
    } catch {
      return { cells: [], reelRunIds: [], refusal: "cells= is not base64url JSON." };
    }
  }
  const reelRunIds = (params.get("reels") ?? "").split(",").map((id) => id.trim()).filter(Boolean);
  if (reelRunIds.length > 16 || reelRunIds.some((id) => !UUID.test(id))) return { cells: [], reelRunIds: [], refusal: "reels= is at most 16 Lab Run ids." };
  return { cells, reelRunIds, refusal: null };
}
