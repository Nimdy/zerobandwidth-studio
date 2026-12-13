import "server-only";

import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import type { WorkflowPackageBinding } from "@/lib/comfy/workflow-package-server";
import {
  WORKFLOW_PACKAGE_RUN_INPUT_NAMESPACE,
  planWorkflowPackageRunInputLocator,
  type WorkflowPackageRunInputLocatorPlan,
} from "@/lib/comfy/workflow-package-run-input-plan";
import {
  LTX25_EXTEND_BIT_DEPTH,
  LTX25_EXTEND_MASTER_SAVE_CRF,
  LTX25_EXTEND_MODEL_MANIFEST,
  LTX25_EXTEND_PACKAGE_ID,
  LTX25_EXTEND_REVISION_ID,
  LTX25_EXTEND_SAMPLER,
  LTX25_EXTEND_SAVE_CRF,
} from "@/lib/comfy/ltx25-extend-package";
import {
  parseWorkflowPackageJobPayload,
  WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION,
  type WorkflowPackageJobPayload,
} from "@/lib/projects/workflow-package-job-contract";
import { SHOT_CLIP_EFFECT_RESOURCE_TYPE } from "@/lib/projects/shot-clip-effect-workflow-package-contract";
import { SHOT_EXTEND_MAX_WORDS, planShotExtend } from "@/lib/projects/shot-extend-take";

/**
 * THE LONGER-TAKE RUN CONTRACT (2026-12-06): the shot's current clip carried on past its last frame, producing one
 * candidate clip (the clip's own frames and sound, then the new seconds) beside the shot.
 *
 * The ledger shape is the clip effects' (`ltx-clip-candidate`: project and Shot scoped at the clip stage, the candidate
 * keyed by the Run id, the active-Shot triggers keeping every other Run off the Shot while it runs), so the worker's one
 * adapter for that resource type reads this Recipe beside the effects' (lib/projects/workflow-package-resource-adapter.ts
 * dispatches on `recipe.id`). Everything the Run depends on is in the source snapshot and bound exactly: the clip by its
 * bytes (staged as a Run-owned input named by its SHA-256), the clip's counted frames, size and rate, the seconds added
 * and the context read (re-planned from those facts, so a snapshot that disagrees with the plan never compiles), the
 * artist's words as typed, the seed, the save's CRF and the output prefix.
 */

export const SHOT_EXTEND_TAKE_RESOURCE_TYPE = SHOT_CLIP_EFFECT_RESOURCE_TYPE;
export const SHOT_EXTEND_TAKE_RECIPE_ID = "shot-extend-take";
export const SHOT_EXTEND_TAKE_RECIPE_VERSION = "1";
export const SHOT_EXTEND_TAKE_EVIDENCE_EPOCH = "generation-receipt-v1:shot-extend-take:2026-12-06";
export const SHOT_EXTEND_TAKE_INPUT_ROLE = "source-video";
export const SHOT_EXTEND_TAKE_INPUT_ORDINAL = 0;
export const SHOT_EXTEND_TAKE_OUTPUT_ROLE = "generated-clip";
export const SHOT_EXTEND_TAKE_CANDIDATE_KIND = "extend-take";

const SNAPSHOT_KEYS = [
  "projectId", "shotId", "candidateId", "packageId", "sourceClip", "clip",
  "contextSeconds", "extendSeconds", "instruction", "seed", "saveCrf", "outputPrefix",
] as const;
const SOURCE_CLIP_KEYS = ["filename", "subfolder", "type", "clipRunId", "sha256", "byteLength", "extension"] as const;
const CLIP_KEYS = ["width", "height", "frames", "fps"] as const;
const BINDING_IDS = ["sourceVideo", "prompt", "seed", "contextSeconds", "extendSeconds", "sampler", "saveCrf", "bitDepth", "outputPrefix"] as const;
const RUN_INPUT_SELECTOR = new RegExp(`^${WORKFLOW_PACKAGE_RUN_INPUT_NAMESPACE}/([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})/`);

const SHA256 = /^[a-f0-9]{64}$/;
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SAFE_TOKEN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const OUTPUT_PREFIX = /^video\/[a-z0-9][a-z0-9-]{0,127}\/[a-z0-9][a-z0-9_-]{0,127}$/;
const VIDEO_EXTENSIONS = new Set(["mp4", "webm", "mov", "mkv", "m4v"]);
const SAVE_CRFS = new Set<number>([LTX25_EXTEND_SAVE_CRF, LTX25_EXTEND_MASTER_SAVE_CRF]);

export interface ShotExtendTakeSourceClip {
  readonly filename: string;
  readonly subfolder: string;
  readonly type: string;
  readonly clipRunId: string | null;
  readonly sha256: string;
  readonly byteLength: number;
  readonly extension: string;
}

export interface ShotExtendTakeSourceSnapshot {
  readonly projectId: string;
  readonly shotId: string;
  readonly candidateId: string;
  readonly packageId: typeof LTX25_EXTEND_PACKAGE_ID;
  readonly sourceClip: ShotExtendTakeSourceClip;
  /** The clip as counted at admission: its size, frames and rate. */
  readonly clip: { readonly width: number; readonly height: number; readonly frames: number; readonly fps: number };
  readonly contextSeconds: number;
  readonly extendSeconds: number;
  readonly instruction: string;
  readonly seed: number;
  readonly saveCrf: number;
  readonly outputPrefix: string;
}

export class ShotExtendTakeContractError extends Error {
  readonly code: "invalid-request" | "invalid-source" | "invalid-payload";
  constructor(code: ShotExtendTakeContractError["code"], message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ShotExtendTakeContractError";
    this.code = code;
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value);
  return actual.length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

/** The words and seed the artist chose; checked before anything is read from disk. The seconds are the plan's to check. */
export function assertShotExtendTakeRequest(input: { readonly instruction: unknown; readonly seed: unknown }): { readonly instruction: string; readonly seed: number } {
  if (typeof input.instruction !== "string" || input.instruction.trim().length === 0) {
    throw new ShotExtendTakeContractError("invalid-request", "Say what happens in the new seconds.");
  }
  if (input.instruction.length > SHOT_EXTEND_MAX_WORDS) {
    throw new ShotExtendTakeContractError("invalid-request", `The words are limited to ${SHOT_EXTEND_MAX_WORDS} characters.`);
  }
  if (!Number.isSafeInteger(input.seed) || (input.seed as number) < 0) {
    throw new ShotExtendTakeContractError("invalid-request", "The seed must be a non-negative whole number.");
  }
  return { instruction: input.instruction, seed: input.seed as number };
}

export function shotExtendTakeOutputPrefix(projectSlug: string, shotSlug: string): string {
  const prefix = `video/${projectSlug}/${shotSlug}_ltx_extend`;
  if (!OUTPUT_PREFIX.test(prefix)) {
    throw new ShotExtendTakeContractError("invalid-source", "The project or shot name is not safe for a ComfyUI output prefix.");
  }
  return prefix;
}

export function shotExtendTakeInputExtension(filename: string): string {
  const extension = /\.([A-Za-z0-9]+)$/.exec(filename)?.[1]?.toLowerCase() ?? "";
  if (!VIDEO_EXTENSIONS.has(extension)) {
    throw new ShotExtendTakeContractError("invalid-source", "The shot's clip is not a video file that can be carried on.");
  }
  return extension;
}

/** The save's CRF on this machine: the master encode where the switch asks for it, the codec default everywhere else. */
export function shotExtendTakeSaveCrf(masterClip: "codec-default" | "crf12"): number {
  return masterClip === "crf12" ? LTX25_EXTEND_MASTER_SAVE_CRF : LTX25_EXTEND_SAVE_CRF;
}

function parseSourceClip(value: unknown): ShotExtendTakeSourceClip | null {
  const clip = record(value);
  if (
    !clip
    || !exactKeys(clip, SOURCE_CLIP_KEYS)
    || typeof clip.filename !== "string" || clip.filename.length === 0 || clip.filename.includes("/")
    || typeof clip.subfolder !== "string"
    || clip.type !== "output"
    || !(clip.clipRunId === null || (typeof clip.clipRunId === "string" && clip.clipRunId.length > 0))
    || typeof clip.sha256 !== "string" || !SHA256.test(clip.sha256)
    || !Number.isSafeInteger(clip.byteLength) || (clip.byteLength as number) <= 0
    || typeof clip.extension !== "string" || !VIDEO_EXTENSIONS.has(clip.extension)
  ) return null;
  return Object.freeze({
    filename: clip.filename,
    subfolder: clip.subfolder,
    type: "output",
    clipRunId: clip.clipRunId as string | null,
    sha256: clip.sha256,
    byteLength: clip.byteLength as number,
    extension: clip.extension,
  });
}

function parseClipFacts(value: unknown): ShotExtendTakeSourceSnapshot["clip"] | null {
  const clip = record(value);
  if (!clip || !exactKeys(clip, CLIP_KEYS)) return null;
  const { width, height, frames, fps } = clip as Record<string, unknown>;
  if (![width, height, frames].every((n) => Number.isSafeInteger(n) && (n as number) > 0)) return null;
  if (typeof fps !== "number" || !Number.isFinite(fps) || fps <= 0) return null;
  return Object.freeze({ width: width as number, height: height as number, frames: frames as number, fps });
}

/** Validate and freeze a snapshot; the one constructor both admission and payload assertion use. */
export function shotExtendTakeSourceSnapshot(value: unknown): ShotExtendTakeSourceSnapshot {
  const source = record(value);
  const sourceClip = source ? parseSourceClip(source.sourceClip) : null;
  const clip = source ? parseClipFacts(source.clip) : null;
  if (
    !source
    || !exactKeys(source, SNAPSHOT_KEYS)
    || typeof source.projectId !== "string" || !SAFE_TOKEN.test(source.projectId)
    || typeof source.shotId !== "string" || !SAFE_TOKEN.test(source.shotId)
    || typeof source.candidateId !== "string" || !UUID_V4.test(source.candidateId)
    || source.packageId !== LTX25_EXTEND_PACKAGE_ID
    || !sourceClip
    || !clip
    || typeof source.contextSeconds !== "number" || typeof source.extendSeconds !== "number"
    || typeof source.saveCrf !== "number" || !SAVE_CRFS.has(source.saveCrf)
    || typeof source.outputPrefix !== "string" || !OUTPUT_PREFIX.test(source.outputPrefix)
  ) {
    throw new ShotExtendTakeContractError("invalid-payload", "The longer take's source snapshot is malformed.");
  }
  const request = assertShotExtendTakeRequest({ instruction: source.instruction, seed: source.seed });
  /* THE PLAN AGAIN, from the recorded clip: the seconds must be an offered length and the context the one read beside it. */
  const planned = planShotExtend({ ...clip, hasAudio: true }, source.extendSeconds);
  if ("refusal" in planned || planned.option.contextSeconds !== source.contextSeconds) {
    throw new ShotExtendTakeContractError("invalid-payload", "The longer take's seconds and context are not this clip's plan.");
  }
  return Object.freeze({
    projectId: source.projectId,
    shotId: source.shotId,
    candidateId: source.candidateId,
    packageId: LTX25_EXTEND_PACKAGE_ID,
    sourceClip,
    clip,
    contextSeconds: source.contextSeconds,
    extendSeconds: source.extendSeconds,
    instruction: request.instruction,
    seed: request.seed,
    saveCrf: source.saveCrf,
    outputPrefix: source.outputPrefix,
  });
}

export function shotExtendTakeSourceSha256(source: ShotExtendTakeSourceSnapshot): string {
  return stableJsonSha256(source);
}

/** The Run-owned input locator for this Run's source clip; the Run id is the candidate's. */
export function shotExtendTakeRunInputPlan(source: ShotExtendTakeSourceSnapshot): WorkflowPackageRunInputLocatorPlan {
  return planWorkflowPackageRunInputLocator({
    runId: source.candidateId,
    role: SHOT_EXTEND_TAKE_INPUT_ROLE,
    ordinal: SHOT_EXTEND_TAKE_INPUT_ORDINAL,
    sha256: source.sourceClip.sha256,
    extension: source.sourceClip.extension,
  });
}

function bindingsFor(source: ShotExtendTakeSourceSnapshot): WorkflowPackageBinding[] {
  return [
    { slotId: "sourceVideo", value: shotExtendTakeRunInputPlan(source).selector },
    { slotId: "prompt", value: source.instruction },
    { slotId: "seed", value: source.seed },
    { slotId: "contextSeconds", value: source.contextSeconds },
    { slotId: "extendSeconds", value: source.extendSeconds },
    { slotId: "sampler", value: LTX25_EXTEND_SAMPLER },
    { slotId: "saveCrf", value: source.saveCrf },
    { slotId: "bitDepth", value: LTX25_EXTEND_BIT_DEPTH },
    { slotId: "outputPrefix", value: source.outputPrefix },
  ];
}

/** Is this stored payload a longer take's? Read before parsing, so the clip candidate adapter can choose its contract. */
export function isShotExtendTakePayload(value: unknown): boolean {
  return record(record(value)?.recipe)?.id === SHOT_EXTEND_TAKE_RECIPE_ID;
}

export function createShotExtendTakePayload(sourceValue: ShotExtendTakeSourceSnapshot): WorkflowPackageJobPayload {
  const source = shotExtendTakeSourceSnapshot(sourceValue);
  return assertShotExtendTakePayload({
    contractVersion: WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION,
    modelManifest: LTX25_EXTEND_MODEL_MANIFEST,
    evidenceEpoch: SHOT_EXTEND_TAKE_EVIDENCE_EPOCH,
    resource: {
      type: SHOT_EXTEND_TAKE_RESOURCE_TYPE,
      id: source.candidateId,
      sourceSnapshot: source,
      sourceSha256: shotExtendTakeSourceSha256(source),
    },
    intent: {},
    recipe: { id: SHOT_EXTEND_TAKE_RECIPE_ID, version: SHOT_EXTEND_TAKE_RECIPE_VERSION },
    package: { artifactId: LTX25_EXTEND_PACKAGE_ID, expectedRevisionId: LTX25_EXTEND_REVISION_ID },
    bindings: bindingsFor(source),
    engine: "ltx",
    output: { role: SHOT_EXTEND_TAKE_OUTPUT_ROLE, mediaKind: "video", cardinality: "one" },
  });
}

/** Every fact of a stored payload re-derived from its snapshot; a payload that disagrees with itself never reaches the GPU. */
export function assertShotExtendTakePayload(value: unknown): WorkflowPackageJobPayload {
  let payload: WorkflowPackageJobPayload;
  try {
    payload = parseWorkflowPackageJobPayload(value);
  } catch (error) {
    throw new ShotExtendTakeContractError("invalid-payload", "The longer take's Workflow Package payload is malformed.", { cause: error });
  }
  const source = shotExtendTakeSourceSnapshot(payload.resource.sourceSnapshot);
  if (
    payload.contractVersion !== WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION
    || payload.modelManifest.manifestSha256 !== LTX25_EXTEND_MODEL_MANIFEST.manifestSha256
    || payload.evidenceEpoch !== SHOT_EXTEND_TAKE_EVIDENCE_EPOCH
    || payload.resource.type !== SHOT_EXTEND_TAKE_RESOURCE_TYPE
    || payload.resource.id !== source.candidateId
    || payload.recipe.id !== SHOT_EXTEND_TAKE_RECIPE_ID
    || payload.recipe.version !== SHOT_EXTEND_TAKE_RECIPE_VERSION
    || payload.package.artifactId !== LTX25_EXTEND_PACKAGE_ID
    || payload.package.expectedRevisionId !== LTX25_EXTEND_REVISION_ID
    || payload.engine !== "ltx"
    || payload.output.role !== SHOT_EXTEND_TAKE_OUTPUT_ROLE
    || payload.output.mediaKind !== "video"
    || payload.output.cardinality !== "one"
  ) {
    throw new ShotExtendTakeContractError("invalid-payload", "The longer take's Recipe, package, engine, or output identity is unsupported.");
  }
  if (shotExtendTakeSourceSha256(source) !== payload.resource.sourceSha256) {
    throw new ShotExtendTakeContractError("invalid-payload", "The longer take's source snapshot does not match its SHA-256.");
  }
  const intent = record(payload.intent);
  if (!intent || Object.keys(intent).length !== 0) {
    throw new ShotExtendTakeContractError("invalid-payload", "A longer take carries no intent: every input is in its source snapshot.");
  }
  const selector = payload.bindings.find((binding) => binding.slotId === "sourceVideo")?.value;
  const runId = typeof selector === "string" ? RUN_INPUT_SELECTOR.exec(selector)?.[1] ?? null : null;
  if (runId !== source.candidateId) {
    throw new ShotExtendTakeContractError("invalid-payload", "The longer take's source binding is not this Run's own input selector.");
  }
  const expected = bindingsFor(source);
  if (
    payload.bindings.length !== BINDING_IDS.length
    || expected.some((binding) => {
      const bound = payload.bindings.filter((candidate) => candidate.slotId === binding.slotId);
      return bound.length !== 1 || bound[0].value !== binding.value;
    })
  ) {
    throw new ShotExtendTakeContractError("invalid-payload", `A longer take binds exactly ${BINDING_IDS.join(", ")}, each derived from its source snapshot.`);
  }
  return payload;
}
