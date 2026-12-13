/**
 * P07-T05 — budgeted per-file adaptive selection. RESEARCH ONLY (`research:adaptive.v1/pcm`), frozen for H-CMP-2 v1.
 *
 * The selector chooses ONE candidate per file from a closed, ordered set, using ONLY the file itself, and only a
 * bounded prefix of it:
 *  - Budget: it reads exactly one window, file[0, min(length, windowBytes)), through a SelectionBudget that refuses any
 *    read beyond windowBytes. The selection code is handed the budget, not the file, so it cannot read further.
 *  - Sample: if the window parses as an in-profile PCM WAV header (header-only mode, lib/riemann/adapters/pcm-wav.ts),
 *    the sample is the whole frames of sample data inside the window; otherwise it is the window itself and the
 *    WAV-only candidates are ineligible.
 *  - Estimate: each eligible candidate's transform is applied to the sample and the result compressed with the same
 *    Zstd level as the arm (one dictionary-free frame; a frame not smaller than its input counts as stored). Lowest
 *    estimate wins; ties go to the earlier candidate, so plain zstd wins every tie.
 *  - No learned parameters: the candidate list, its order, the tie rule, the window and the level are constants here,
 *    fixed before any H-CMP-2 measurement. Nothing is tuned on held-out data, and no historical decoder is selectable:
 *    every candidate is a transform registered in this module's closed list.
 *  - Cost: the arm times selection as its own "select" stage inside the encode window (arms.ts), so its cost is in the
 *    encode time.
 * Browser safety: this module is reachable from the client bundle through the transform registry (transforms.ts), so it
 * imports no Node module. The Zstd estimator is installed by the server-only arm builder (arms.ts installs the v1
 * container's compressChunk); without it, selection refuses instead of guessing.
 * Stream (counted: it is inside the transformed bytes): u8 version (1) | u8 candidate index | u32 LE sampled bytes |
 * the chosen candidate's stream (plain bytes for zstd). One method id per FILE; per-chunk selection is not built.
 */
import { wavTransform, wavWindowSamples, type WavView } from "../adapters/pcm-wav.ts";
import { byteShuffle, type ResearchTransform } from "./basic-transforms.ts";
import { forwardSamples, type PipelineStages } from "./sample-transforms.ts";
import { readU32, TransformStreamError, writeU32 } from "./words.ts";

export const ADAPTIVE_HEADER_BYTES = 6;
const ADAPTIVE_STREAM_VERSION = 1;

export class SelectionBudgetError extends Error {
  readonly reason = "selection_budget_exceeded";
  constructor(message: string) {
    super(message);
    this.name = "SelectionBudgetError";
  }
}

/** The only access the selector has to the file: reads inside [0, budgetBytes), counted. */
export class SelectionBudget {
  private consumedBytes = 0;
  private readonly input: Uint8Array;
  readonly budgetBytes: number;
  constructor(input: Uint8Array, budgetBytes: number) {
    this.input = input;
    this.budgetBytes = budgetBytes;
  }

  get totalLength(): number {
    return this.input.length;
  }

  get consumed(): number {
    return this.consumedBytes;
  }

  read(offset: number, length: number): Uint8Array {
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 0 || offset + length > this.input.length) {
      throw new SelectionBudgetError("The selection read is outside the file.");
    }
    if (offset + length > this.budgetBytes || this.consumedBytes + length > this.budgetBytes) {
      throw new SelectionBudgetError(`The selection tried to read beyond its ${this.budgetBytes}-byte budget.`);
    }
    this.consumedBytes += length;
    return this.input.subarray(offset, offset + length);
  }
}

interface Candidate {
  readonly name: "zstd" | "shuffle" | "delta" | "lifting" | "modular";
  /** null = no transform (plain Zstd of the file). */
  readonly transform: ResearchTransform | null;
  /** Non-null for the WAV-only candidates: the sample pipeline stages, used on the window's sample data. */
  readonly stages: PipelineStages | null;
}

const DELTA: PipelineStages = { inter: "none", predictor: "delta", levels: 1, layout: "planes" };
const LIFTING: PipelineStages = { inter: "none", predictor: "lift53", levels: 4, layout: "planes" };
const MODULAR: PipelineStages = { inter: "modmat", predictor: "delta", levels: 1, layout: "planes" };

const SHUFFLE = byteShuffle(2);

const CANDIDATES: readonly Candidate[] = [
  { name: "zstd", transform: null, stages: null },
  { name: "shuffle", transform: SHUFFLE, stages: null },
  { name: "delta", transform: wavTransform(DELTA), stages: DELTA },
  { name: "lifting", transform: wavTransform(LIFTING), stages: LIFTING },
  { name: "modular", transform: wavTransform(MODULAR), stages: MODULAR },
];

/** The frozen H-CMP-2 v1 selector configuration. */
export const ADAPTIVE_PCM_V1 = Object.freeze({
  transformId: "research:adaptive.v1/pcm",
  windowBytes: 262144,
  estimatorLevel: 3,
  candidates: CANDIDATES.map((c) => ({ name: c.name, transformId: c.transform ? c.transform.transformId : null })),
  tieRule: "lowest estimated bytes; ties go to the earlier candidate (zstd first)",
});

export interface Selection {
  readonly index: number;
  readonly name: string;
  readonly sampledBytes: number;
  readonly basis: "wav-samples" | "raw-window";
  /** Estimated compressed bytes per candidate (null = ineligible for this file). */
  readonly estimates: readonly (number | null)[];
}

type Compressor = (bytes: Uint8Array, level: number) => Uint8Array | null;
let compressor: Compressor | null = null;

/** Installs the Zstd frame compressor the estimates use (server side, once). */
export function installSelectionCompressor(fn: Compressor): void {
  compressor = fn;
}

function estimate(bytes: Uint8Array, level: number): number {
  if (bytes.length === 0) return 0;
  if (!compressor) throw new TransformStreamError("selection_estimator_unavailable", "No Zstd estimator is installed for adaptive selection.");
  const frame = compressor(bytes, level);
  return frame ? frame.length : bytes.length;
}

/**
 * The selection proper. It sees only the budget (never the file) and makes exactly one read.
 * `windowBytes` is a parameter so a test can prove the budget refuses a selector that asks for more than it is allowed.
 */
export function chooseWithinBudget(budget: SelectionBudget, windowBytes: number = ADAPTIVE_PCM_V1.windowBytes, level: number = ADAPTIVE_PCM_V1.estimatorLevel): Selection {
  const window = budget.read(0, Math.min(budget.totalLength, windowBytes));
  const wav: { view: WavView; samples: Uint8Array } | null = wavWindowSamples(window, budget.totalLength);
  const sample = wav ? wav.samples : window;
  const estimates = CANDIDATES.map((c) => {
    if (c.stages) return wav ? estimate(forwardSamples(sample, { width: wav.view.bytesPerSample, channels: wav.view.channels, ...c.stages }), level) : null;
    return estimate(c.transform ? c.transform.forward(sample) : sample, level);
  });
  let index = 0;
  for (let i = 1; i < estimates.length; i++) {
    const e = estimates[i];
    if (e !== null && e < (estimates[index] as number)) index = i;
  }
  return { index, name: CANDIDATES[index].name, sampledBytes: budget.consumed, basis: wav ? "wav-samples" : "raw-window", estimates };
}

export function selectPcm(input: Uint8Array): Selection {
  return chooseWithinBudget(new SelectionBudget(input, ADAPTIVE_PCM_V1.windowBytes));
}

function applySelection(input: Uint8Array, selection: Selection): Uint8Array {
  const c = CANDIDATES[selection.index];
  const body = c.transform ? c.transform.forward(input) : input;
  const out = new Uint8Array(ADAPTIVE_HEADER_BYTES + body.length);
  out[0] = ADAPTIVE_STREAM_VERSION;
  out[1] = selection.index;
  writeU32(out, 2, selection.sampledBytes);
  out.set(body, ADAPTIVE_HEADER_BYTES);
  return out;
}

export function adaptiveTransform(): ResearchTransform {
  return {
    transformId: ADAPTIVE_PCM_V1.transformId,
    description: `Per-file selection among ${CANDIDATES.map((c) => c.name).join(", ")} from a ${ADAPTIVE_PCM_V1.windowBytes}-byte prefix window (Zstd L${ADAPTIVE_PCM_V1.estimatorLevel} estimates); choice and sampled bytes recorded in a ${ADAPTIVE_HEADER_BYTES}-byte header.`,
    select: (input) => selectPcm(input),
    apply: (input, plan) => applySelection(input, plan as Selection),
    forward: (input) => applySelection(input, selectPcm(input)),
    inverse(stream) {
      if (stream.length < ADAPTIVE_HEADER_BYTES || stream[0] !== ADAPTIVE_STREAM_VERSION) throw new TransformStreamError("adaptive_header", "The adaptive stream header is invalid.");
      const index = stream[1];
      if (index >= CANDIDATES.length) throw new TransformStreamError("adaptive_candidate", "The adaptive stream names an unknown candidate.");
      if (readU32(stream, 2) > ADAPTIVE_PCM_V1.windowBytes) throw new TransformStreamError("adaptive_budget", "The recorded sample exceeds the selection budget.");
      const body = stream.subarray(ADAPTIVE_HEADER_BYTES);
      const c = CANDIDATES[index];
      return c.transform ? c.transform.inverse(body) : body.slice();
    },
  };
}

/** Which candidate a stream used (for reports). */
export function adaptiveChoice(stream: Uint8Array): { index: number; name: string; sampledBytes: number } | null {
  if (stream.length < ADAPTIVE_HEADER_BYTES || stream[0] !== ADAPTIVE_STREAM_VERSION || stream[1] >= CANDIDATES.length) return null;
  return { index: stream[1], name: CANDIDATES[stream[1]].name, sampledBytes: readU32(stream, 2) };
}
