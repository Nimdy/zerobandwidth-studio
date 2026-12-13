/**
 * RESEARCH-ONLY transform registry for the "transform + zstd" arm interface (P03-T04; P07; P13).
 *
 * These are NOT production codecs. Their ids live in the `research:` namespace, can never equal a production v1
 * codec id (raw/v1, zstd/v1), and a v1 container never records them: the research arm wraps a v1 container of the
 * TRANSFORMED bytes in a separate research envelope (artifacts.ts) whose every byte is counted. Every transform has an
 * exact inverse, and any side information it needs (adapter offsets, modular maps, the selector's choice) lives inside
 * the transformed bytes, so it is compressed and counted like everything else.
 *
 * Families (closed list, all registered below):
 *  - P07-T01/T02 reference transforms (basic-transforms.ts): byte_shuffle, delta_mod, xor_prev.
 *  - P07-T03/T04 sample pipeline on raw interleaved words (sample-transforms.ts): research:samples.v1/s<bits>c<ch>/...,
 *    with per-channel delta, integer LeGall 5/3 lifting, the per-block unit affine map over Z/2^k, byte planes.
 *  - P13 adapters (lib/riemann/adapters): research:wav.v1/..., research:safetensors.v1/..., research:ply.v1/...;
 *    unsupported files pass through opaque.
 *  - P07-T05 budgeted adaptive selection (adaptive.ts): research:adaptive.v1/pcm.
 *
 * This module is imported by the client (the Experiments view lists RESEARCH_TRANSFORM_IDS), so everything it reaches
 * is browser-safe; the adaptive selector's Zstd estimator is installed by the server-only arm builder.
 */
import { PRODUCTION_CODEC_IDS } from "../contracts.ts";
import { plyTransform } from "../adapters/ply.ts";
import { safetensorsTransform } from "../adapters/safetensors.ts";
import { wavTransform } from "../adapters/pcm-wav.ts";
import { adaptiveTransform } from "./adaptive.ts";
import { byteShuffle, deltaMod, xorPrev, type ResearchTransform } from "./basic-transforms.ts";
import { samplesTransform, type PipelineStages } from "./sample-transforms.ts";

export type { ResearchTransform } from "./basic-transforms.ts";

/** The pipeline variants offered for raw streams and for the PCM adapter (matched ablations of one another). */
export const SAMPLE_STAGE_VARIANTS: readonly PipelineStages[] = [
  { inter: "none", predictor: "none", levels: 1, layout: "planes" },
  { inter: "none", predictor: "delta", levels: 1, layout: "planes" },
  { inter: "none", predictor: "lift53", levels: 4, layout: "planes" },
  { inter: "none", predictor: "lift53", levels: 4, layout: "words" },
  { inter: "modmat", predictor: "none", levels: 1, layout: "planes" },
  { inter: "modmat", predictor: "delta", levels: 1, layout: "planes" },
];

const RAW_SAMPLE_FORMATS: readonly [2 | 4, number][] = [[2, 1], [2, 2], [4, 1]];

const TRANSFORMS: readonly ResearchTransform[] = [
  byteShuffle(2), byteShuffle(4), byteShuffle(8),
  deltaMod(2), deltaMod(4),
  xorPrev(4), xorPrev(8),
  ...RAW_SAMPLE_FORMATS.flatMap(([w, c]) => SAMPLE_STAGE_VARIANTS.map((s) => samplesTransform(w, c, s))),
  wavTransform(null),
  ...SAMPLE_STAGE_VARIANTS.map((s) => wavTransform(s)),
  safetensorsTransform("identity"), safetensorsTransform("planes"),
  plyTransform("identity"), plyTransform("fields"), plyTransform("fieldplanes"),
  adaptiveTransform(),
];

export const RESEARCH_TRANSFORM_IDS: readonly string[] = TRANSFORMS.map((t) => t.transformId);

// A research id that collided with a production codec id would be a format-boundary defect; refuse at load. So is a
// duplicate id, or one the research envelope (≤ 128 ASCII bytes) or the arm-id grammar could not carry.
for (const id of RESEARCH_TRANSFORM_IDS) {
  if (!id.startsWith("research:") || (PRODUCTION_CODEC_IDS as readonly string[]).includes(id) || id.length > 128 || !/^research:[a-z0-9_./]+$/.test(id)) {
    throw new Error(`research transform id ${id} escapes the research namespace`);
  }
}
if (new Set(RESEARCH_TRANSFORM_IDS).size !== RESEARCH_TRANSFORM_IDS.length) throw new Error("duplicate research transform id");

export function researchTransform(transformId: string): ResearchTransform | null {
  return TRANSFORMS.find((t) => t.transformId === transformId) ?? null;
}
