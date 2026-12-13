import "server-only";

import { readLabInputOrigins, type LabInputOrigin } from "@/lib/lab/lab-input-origins-store";
import { readLabRun, readLabRunIntent } from "@/lib/lab/lab-store";
import { readExistingCockpitDb } from "@/lib/server/sqlite-read-only";
import { readGenerationReceipt } from "@/lib/receipts/read";
import type { TrainingItemLineage } from "@/lib/training/training-contract";

/**
 * AN ITEM'S LINEAGE (Training Studio B10, issue #181): the chain of Lab Runs
 * behind a set item's bytes, derived ONCE when the item is added and stored
 * beside it, never in its digest or its caption.
 *
 * From the item's own take, each Run's FIRST image input (its intent's
 * `inputs[0]`, the picture it was conditioned on) is followed to the Run it
 * came from: a frame saved from a take (`lab_input_origins`, a "take-frame"
 * origin written by "Use this frame"), or a Lab Run's picture used whole
 * ("use this picture" copies the output into the input store under its own
 * SHA-256, so the input IS that Run's output). A Run whose first input came
 * from neither is the root. A t2v root drew its world from words; any other root moved or
 * edited a picture something else made (an upload, a character reference).
 * Each Run's seed is the one its receipt bound (the workflow-package source
 * snapshot), not the one the request asked for.
 *
 * Reads only: the Lab's rows, its input origins and the receipts. Nothing is
 * rendered, measured or written here.
 */

const MAX_HOPS = 12;

export function receiptSeed(runId: string): number | null {
  try {
    const receipt = readGenerationReceipt(runId) as unknown as {
      links?: Record<string, { latestEvent?: { payload?: { resource?: { sourceSnapshot?: { seed?: unknown } } } } }>;
    };
    const seed = receipt.links?.["workflow-package"]?.latestEvent?.payload?.resource?.sourceSnapshot?.seed;
    return typeof seed === "number" && Number.isInteger(seed) ? seed : null;
  } catch {
    return null;
  }
}

/** The finished Lab Run whose output has these bytes (a picture used whole as another Run's input), or null. */
function labRunWithOutput(sha256: string): string | null {
  try {
    const row = readExistingCockpitDb((db) => db.prepare(
      `SELECT id FROM cockpit_jobs
       WHERE resource_type = 'lab-run' AND status = 'succeeded'
         AND json_extract(result_json, '$.workflowPackageOutput.sha256') = ?
       ORDER BY created_at ASC LIMIT 1`,
    ).get(sha256)) as { id?: string } | null | undefined;
    return typeof row?.id === "string" ? row.id : null;
  } catch {
    return null;
  }
}

/** A klein edit in the chain: her region, or the world, was repainted by an image model, not drawn by LTX. */
export function isKlein(packageId: string): boolean {
  return /klein/i.test(packageId);
}

export function deriveTrainingItemLineage(takeRunId: string, now: Date = new Date()): TrainingItemLineage | null {
  const chain: { runId: string; mode: string; packageId: string; seed: number | null; frameToNext?: number }[] = [];
  const seen = new Set<string>();
  let current: string | null = takeRunId;
  let frameToNext: number | undefined;
  let complete = false;
  let rootHasImage = false;
  for (let hop = 0; current && hop < MAX_HOPS; hop += 1) {
    if (seen.has(current)) break;
    seen.add(current);
    const run = readLabRun(current);
    if (!run) break;
    chain.push({ runId: run.runId, mode: run.mode, packageId: run.packageId, seed: receiptSeed(run.runId), ...(frameToNext !== undefined ? { frameToNext } : {}) });
    const inputs: unknown = readLabRunIntent(current)?.inputs;
    const first: string | null = Array.isArray(inputs) && typeof inputs[0] === "string" ? inputs[0] : null;
    if (!first) {
      complete = true;
      break;
    }
    const origin: LabInputOrigin | undefined = readLabInputOrigins(first).map((row) => row.origin).find((entry) => entry.kind === "take-frame");
    if (origin && origin.kind === "take-frame") {
      frameToNext = origin.frame;
      current = origin.runId;
      continue;
    }
    const whole = labRunWithOutput(first);
    if (whole && whole !== current) {
      frameToNext = undefined;
      current = whole;
      continue;
    }
    // The first picture came from somewhere the Lab did not make: an upload or a character's reference.
    complete = true;
    rootHasImage = true;
    break;
  }
  if (!chain.length) return null;
  // Walked from the take back; each Run already carries the frame of it the next Run was given.
  const ordered = [...chain].reverse().map((entry) => Object.freeze(entry));
  const root = ordered[0];
  const rootRun = readLabRun(root.runId);
  const kleinInChain = ordered.some((entry) => isKlein(entry.packageId));
  const madeBy: TrainingItemLineage["madeBy"] = !complete ? "unknown"
    : kleinInChain || rootHasImage ? "ltx-carried"
    : root.mode === "t2v" ? "ltx-drawn"
    : "unknown";
  return Object.freeze({
    rootRunId: root.runId,
    rootPrompt: rootRun?.prompt ?? "",
    chain: Object.freeze(ordered),
    kleinInChain,
    madeBy,
    derivedAt: now.toISOString(),
  });
}
