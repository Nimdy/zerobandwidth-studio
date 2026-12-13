import "server-only";

import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import type { WorkflowPackageBinding } from "@/lib/comfy/workflow-package-server";
import {
  WORKFLOW_PACKAGE_RUN_INPUT_NAMESPACE,
  planWorkflowPackageRunInputLocator,
  type WorkflowPackageRunInputLocatorPlan,
} from "@/lib/comfy/workflow-package-run-input-plan";
import { ltx25IcLoraPackageById } from "@/lib/comfy/ltx25-ic-lora-packages";
import {
  parseWorkflowPackageJobPayload,
  WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION,
  type WorkflowPackageJobPayload,
} from "@/lib/projects/workflow-package-job-contract";
import {
  CLIP_EFFECT_DRAFT_BLANK,
  CLIP_EFFECT_MAX_INSTRUCTION,
  CLIP_EFFECT_MAX_STRENGTH,
  CLIP_EFFECT_MIN_STRENGTH,
  clipEffect,
  clipEffectPackageIds,
  clipEffectRunPackageId,
  type ClipEffectId,
} from "@/lib/projects/clip-effects";
import { encodeProfileFor, encodeProfileOverride } from "@/lib/system/hardware/encode-profile";
import { CLIP_EFFECT_MIN_WINDOW_FRAMES } from "@/lib/projects/clip-effect-windows";

/**
 * THE CLIP EFFECT RUN CONTRACT (2026-09-14): one Creative Lab IC-LoRA applied
 * to one Shot's current clip, producing one candidate clip.
 *
 * The ledger already knows this shape. `ltx-clip-candidate` is a project and
 * Shot scoped resource with stage `clip` whose resource id is the candidate's
 * id, and the active-Shot triggers keep any other Run off the Shot while it
 * runs (lib/server/sqlite.ts). Its writer was deleted on 2026-08-23 because
 * LTX 2.5 needed no separate retake lane; the Creative Lab is the clip-to-clip
 * lane it was built for, so this is its writer again, not a new ledger shape.
 *
 * Everything the Run depends on is in the source snapshot and bound exactly:
 * the source clip by its bytes (staged as a Run-owned input named by its
 * SHA-256), the accepted instruction, the seed, the generation size, the
 * effect strength and the output prefix. The candidate id is the Run id.
 */

export const SHOT_CLIP_EFFECT_RESOURCE_TYPE = "ltx-clip-candidate";
export const SHOT_CLIP_EFFECT_RECIPE_ID = "shot-clip-effect";
export const SHOT_CLIP_EFFECT_RECIPE_VERSION = "1";
/**
 * VERSION 2 IS ONE WINDOW OF A LONG CLIP (2026-09-14). Its snapshot adds
 * `window` (its place in the clip and the whole clip's identity), its source
 * clip is the window's own cut, and its Run id is its own rather than the
 * candidate's, because every window of one candidate shares the candidate as
 * its ledger resource. Version 1 payloads are unchanged.
 */
export const SHOT_CLIP_EFFECT_WINDOW_RECIPE_VERSION = "2";
export const SHOT_CLIP_EFFECT_EVIDENCE_EPOCH = "generation-receipt-v1:shot-clip-effect:2026-09-14";
export const SHOT_CLIP_EFFECT_INPUT_ROLE = "source-video";
export const SHOT_CLIP_EFFECT_INPUT_ORDINAL = 0;
export const SHOT_CLIP_EFFECT_OUTPUT_ROLE = "generated-clip";
export const SHOT_CLIP_EFFECT_CANDIDATE_KIND = "clip-effect";

const SNAPSHOT_KEYS = [
  "projectId",
  "shotId",
  "candidateId",
  "effectId",
  "packageId",
  "sourceClip",
  "instruction",
  "seed",
  "shortSide",
  "loraStrength",
  "outputPrefix",
] as const;
const SOURCE_CLIP_KEYS = ["filename", "subfolder", "type", "clipRunId", "sha256", "byteLength", "extension"] as const;
const WINDOW_KEYS = ["index", "count", "startFrame", "frames", "overlapFrames", "clip"] as const;
const RUN_INPUT_SELECTOR = new RegExp(`^${WORKFLOW_PACKAGE_RUN_INPUT_NAMESPACE}/([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})/`);

/** The Run id a clip effect payload's source selector names, or null. */
export function shotClipEffectPayloadRunId(payload: WorkflowPackageJobPayload): string | null {
  const selector = payload.bindings.find((binding) => binding.slotId === "sourceVideo")?.value;
  return typeof selector === "string" ? RUN_INPUT_SELECTOR.exec(selector)?.[1] ?? null : null;
}
const BINDING_IDS = ["sourceVideo", "prompt", "seed", "shortSide", "loraStrength", "outputPrefix"] as const;

const SHA256 = /^[a-f0-9]{64}$/;
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SAFE_TOKEN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const OUTPUT_PREFIX = /^video\/[a-z0-9][a-z0-9-]{0,127}\/[a-z0-9][a-z0-9_-]{0,127}$/;
const VIDEO_EXTENSIONS = new Set(["mp4", "webm", "mov", "mkv", "m4v"]);

export interface ShotClipEffectSourceClip {
  readonly filename: string;
  readonly subfolder: string;
  readonly type: string;
  /** The Run that made the clip, when the Shot recorded one. */
  readonly clipRunId: string | null;
  readonly sha256: string;
  readonly byteLength: number;
  readonly extension: string;
}

/** Where a window sits in the shot's clip, and that whole clip's identity. */
export interface ShotClipEffectWindow {
  readonly index: number;
  readonly count: number;
  readonly startFrame: number;
  readonly frames: number;
  /** Frames this window shares with the one before it; zero for the first. */
  readonly overlapFrames: number;
  readonly clip: ShotClipEffectSourceClip;
}

export interface ShotClipEffectSourceSnapshot {
  readonly projectId: string;
  readonly shotId: string;
  readonly candidateId: string;
  readonly effectId: ClipEffectId;
  readonly packageId: string;
  readonly sourceClip: ShotClipEffectSourceClip;
  readonly instruction: string;
  readonly seed: number;
  readonly shortSide: number;
  readonly loraStrength: number;
  readonly outputPrefix: string;
  /** Present only on a version 2 window Run. */
  readonly window?: ShotClipEffectWindow;
}

export class ShotClipEffectContractError extends Error {
  readonly code: "invalid-request" | "invalid-source" | "invalid-payload";

  constructor(code: ShotClipEffectContractError["code"], message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ShotClipEffectContractError";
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

/** The request facts an artist chooses; every one is checked here, before anything is read from disk. */
export function assertShotClipEffectRequest(input: {
  readonly effectId: unknown;
  readonly instruction: unknown;
  readonly seed: unknown;
  readonly shortSide: unknown;
  readonly loraStrength: unknown;
}): { readonly effectId: ClipEffectId; readonly instruction: string; readonly seed: number; readonly shortSide: number; readonly loraStrength: number } {
  const effect = clipEffect(input.effectId);
  if (!effect) throw new ShotClipEffectContractError("invalid-request", "Choose one of the clip effects.");
  if (typeof input.instruction !== "string" || input.instruction.trim().length === 0) {
    throw new ShotClipEffectContractError("invalid-request", "The effect needs an instruction.");
  }
  if (input.instruction.length > CLIP_EFFECT_MAX_INSTRUCTION) {
    throw new ShotClipEffectContractError("invalid-request", `The instruction is limited to ${CLIP_EFFECT_MAX_INSTRUCTION} characters.`);
  }
  if (input.instruction.includes(CLIP_EFFECT_DRAFT_BLANK)) {
    throw new ShotClipEffectContractError("invalid-request", `Fill in ${CLIP_EFFECT_DRAFT_BLANK} in the instruction first: only you can say what belongs there.`);
  }
  if (!Number.isSafeInteger(input.seed) || (input.seed as number) < 0) {
    throw new ShotClipEffectContractError("invalid-request", "The seed must be a non-negative whole number.");
  }
  if (!Number.isSafeInteger(input.shortSide) || !effect.sizes.includes(input.shortSide as number)) {
    throw new ShotClipEffectContractError("invalid-request", `${effect.label} offers the sizes ${effect.sizes.join(", ")}.`);
  }
  if (
    typeof input.loraStrength !== "number"
    || !Number.isFinite(input.loraStrength)
    || input.loraStrength < CLIP_EFFECT_MIN_STRENGTH
    || input.loraStrength > CLIP_EFFECT_MAX_STRENGTH
  ) {
    throw new ShotClipEffectContractError("invalid-request", `The effect strength is between ${CLIP_EFFECT_MIN_STRENGTH} and ${CLIP_EFFECT_MAX_STRENGTH}.`);
  }
  return {
    effectId: effect.id,
    instruction: input.instruction,
    seed: input.seed as number,
    shortSide: input.shortSide as number,
    loraStrength: input.loraStrength,
  };
}

/*
 * THE MEASURED CEILING and its arithmetic live in clip-effect-windows.ts
 * (2026-09-26) so the R&D Lab's page can show the same pre-render line the
 * admission enforces; they are re-exported here unchanged for every existing
 * reader.
 */
export {
  SHOT_CLIP_EFFECT_MAX_LATENT_POSITIONS,
  SHOT_CLIP_EFFECT_MEASURED_MAX_LATENT_POSITIONS,
  shotClipEffectLatentPositions,
  shotClipEffectMaxFrames,
} from "@/lib/projects/clip-effect-windows";

/**
 * The package a NEW effect Run on this machine executes: the effect's CRF-12
 * master-encode revision on the DGX Spark when the switch opts it in
 * (COCKPIT_ENCODE_PROFILE=spark-master), its first graph everywhere else and by
 * default. The single-pass admission asks here once per Run. A WINDOWED
 * candidate asks here once, when it is admitted, and freezes the answer on its
 * record (`windows.packageId`): asking again per window let a restart with the
 * switch flipped join CRF-12 and CRF-23 windows into one clip.
 */
export function shotClipEffectRunPackageId(effectId: unknown, hardwareProfileId: string): string {
  const packageId = clipEffectRunPackageId(effectId, hardwareProfileId, encodeProfileFor(hardwareProfileId, encodeProfileOverride()).masterClip);
  if (!packageId) throw new ShotClipEffectContractError("invalid-request", "Choose one of the clip effects.");
  return packageId;
}

export function shotClipEffectOutputPrefix(projectSlug: string, shotSlug: string, effectId: ClipEffectId): string {
  const prefix = `video/${projectSlug}/${shotSlug}_ltx_effect_${effectId}`;
  if (!OUTPUT_PREFIX.test(prefix)) {
    throw new ShotClipEffectContractError("invalid-source", "The project or shot name is not safe for a ComfyUI output prefix.");
  }
  return prefix;
}

export function shotClipEffectInputExtension(filename: string): string {
  const extension = /\.([A-Za-z0-9]+)$/.exec(filename)?.[1]?.toLowerCase() ?? "";
  if (!VIDEO_EXTENSIONS.has(extension)) {
    throw new ShotClipEffectContractError("invalid-source", "The Shot's clip is not a video file an effect can read.");
  }
  return extension;
}

/** Validate and freeze a snapshot; the one constructor both admission and payload assertion use. */
function parseSourceClip(value: unknown): ShotClipEffectSourceClip | null {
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

function parseWindow(value: unknown): ShotClipEffectWindow | null {
  const window = record(value);
  if (!window || !exactKeys(window, WINDOW_KEYS)) return null;
  const { index, count, startFrame, frames, overlapFrames } = window as Record<string, number>;
  const clip = parseSourceClip(window.clip);
  if (
    !clip
    || ![index, count, startFrame, frames, overlapFrames].every((n) => Number.isSafeInteger(n) && n >= 0)
    || count < 2 || index >= count
    || frames < CLIP_EFFECT_MIN_WINDOW_FRAMES || (frames - 1) % 8 !== 0
    || overlapFrames >= frames
    || (index === 0) !== (overlapFrames === 0)
    || (index === 0) !== (startFrame === 0)
  ) return null;
  return Object.freeze({ index, count, startFrame, frames, overlapFrames, clip });
}

export function shotClipEffectSourceSnapshot(value: unknown): ShotClipEffectSourceSnapshot {
  const source = record(value);
  const effect = source ? clipEffect(source.effectId) : null;
  const windowed = source ? Object.hasOwn(source, "window") : false;
  const sourceClip = source ? parseSourceClip(source.sourceClip) : null;
  const window = windowed ? parseWindow(source!.window) : null;
  if (
    !source
    || !exactKeys(source, windowed ? [...SNAPSHOT_KEYS, "window"] : SNAPSHOT_KEYS)
    || (windowed && !window)
    || typeof source.projectId !== "string" || !SAFE_TOKEN.test(source.projectId)
    || typeof source.shotId !== "string" || !SAFE_TOKEN.test(source.shotId)
    || typeof source.candidateId !== "string" || !UUID_V4.test(source.candidateId)
    || !effect
    /* Either revision of THIS effect: its first graph, or its CRF-12 master encode (2026-09-26). */
    || typeof source.packageId !== "string"
    || !clipEffectPackageIds(effect).includes(source.packageId)
    || !sourceClip
    || typeof source.outputPrefix !== "string" || !OUTPUT_PREFIX.test(source.outputPrefix)
  ) {
    throw new ShotClipEffectContractError("invalid-payload", "The clip effect source snapshot is malformed.");
  }
  const request = assertShotClipEffectRequest({
    effectId: source.effectId,
    instruction: source.instruction,
    seed: source.seed,
    shortSide: source.shortSide,
    loraStrength: source.loraStrength,
  });
  return Object.freeze({
    projectId: source.projectId,
    shotId: source.shotId,
    candidateId: source.candidateId,
    effectId: request.effectId,
    packageId: source.packageId as string,
    sourceClip,
    instruction: request.instruction,
    seed: request.seed,
    shortSide: request.shortSide,
    loraStrength: request.loraStrength,
    outputPrefix: source.outputPrefix,
    ...(window ? { window } : {}),
  });
}

export function shotClipEffectSourceSha256(source: ShotClipEffectSourceSnapshot): string {
  return stableJsonSha256(source);
}

/** The Run-owned input locator for this Run's source clip. A version 1 Run's id is its candidate's. */
export function shotClipEffectRunInputPlan(source: ShotClipEffectSourceSnapshot, runId: string = source.candidateId): WorkflowPackageRunInputLocatorPlan {
  return planWorkflowPackageRunInputLocator({
    runId,
    role: SHOT_CLIP_EFFECT_INPUT_ROLE,
    ordinal: SHOT_CLIP_EFFECT_INPUT_ORDINAL,
    sha256: source.sourceClip.sha256,
    extension: source.sourceClip.extension,
  });
}

function bindingsFor(source: ShotClipEffectSourceSnapshot, runId: string): WorkflowPackageBinding[] {
  return [
    { slotId: "sourceVideo", value: shotClipEffectRunInputPlan(source, runId).selector },
    { slotId: "prompt", value: source.instruction },
    { slotId: "seed", value: source.seed },
    { slotId: "shortSide", value: source.shortSide },
    { slotId: "loraStrength", value: source.loraStrength },
    { slotId: "outputPrefix", value: source.outputPrefix },
  ];
}

export function createShotClipEffectPayload(sourceValue: ShotClipEffectSourceSnapshot, runId: string = sourceValue.candidateId): WorkflowPackageJobPayload {
  const source = shotClipEffectSourceSnapshot(sourceValue);
  /* The package the SNAPSHOT names, never the effect's current default: a Run
   * admitted at CRF 23 compiles and settles as CRF 23 after the default moved. */
  const pkg = ltx25IcLoraPackageById(source.packageId);
  if (!pkg || pkg.effectId !== source.effectId) throw new ShotClipEffectContractError("invalid-source", "That clip effect has no pinned Workflow Package.");
  return assertShotClipEffectPayload({
    contractVersion: WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION,
    modelManifest: pkg.modelManifest,
    evidenceEpoch: SHOT_CLIP_EFFECT_EVIDENCE_EPOCH,
    resource: {
      type: SHOT_CLIP_EFFECT_RESOURCE_TYPE,
      id: source.candidateId,
      sourceSnapshot: source,
      sourceSha256: shotClipEffectSourceSha256(source),
    },
    intent: {},
    recipe: { id: SHOT_CLIP_EFFECT_RECIPE_ID, version: source.window ? SHOT_CLIP_EFFECT_WINDOW_RECIPE_VERSION : SHOT_CLIP_EFFECT_RECIPE_VERSION },
    package: { artifactId: pkg.packageId, expectedRevisionId: pkg.revisionId },
    bindings: bindingsFor(source, runId),
    engine: "ltx",
    output: { role: SHOT_CLIP_EFFECT_OUTPUT_ROLE, mediaKind: "video", cardinality: "one" },
  });
}

/** Every fact of a stored payload re-derived from its snapshot; a payload that disagrees with itself never reaches the GPU. */
export function assertShotClipEffectPayload(value: unknown): WorkflowPackageJobPayload {
  let payload: WorkflowPackageJobPayload;
  try {
    payload = parseWorkflowPackageJobPayload(value);
  } catch (error) {
    throw new ShotClipEffectContractError("invalid-payload", "The clip effect Workflow Package payload is malformed.", { cause: error });
  }
  const source = shotClipEffectSourceSnapshot(payload.resource.sourceSnapshot);
  const pkg = ltx25IcLoraPackageById(source.packageId);
  if (
    !pkg
    || pkg.effectId !== source.effectId
    || payload.contractVersion !== WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION
    || payload.modelManifest.manifestSha256 !== pkg.modelManifest.manifestSha256
    || payload.evidenceEpoch !== SHOT_CLIP_EFFECT_EVIDENCE_EPOCH
    || payload.resource.type !== SHOT_CLIP_EFFECT_RESOURCE_TYPE
    || payload.resource.id !== source.candidateId
    || payload.recipe.id !== SHOT_CLIP_EFFECT_RECIPE_ID
    || payload.recipe.version !== (source.window ? SHOT_CLIP_EFFECT_WINDOW_RECIPE_VERSION : SHOT_CLIP_EFFECT_RECIPE_VERSION)
    || payload.package.artifactId !== pkg.packageId
    || payload.package.expectedRevisionId !== pkg.revisionId
    || payload.engine !== "ltx"
    || payload.output.role !== SHOT_CLIP_EFFECT_OUTPUT_ROLE
    || payload.output.mediaKind !== "video"
    || payload.output.cardinality !== "one"
  ) {
    throw new ShotClipEffectContractError("invalid-payload", "The clip effect Recipe, package, engine, or output identity is unsupported.");
  }
  if (shotClipEffectSourceSha256(source) !== payload.resource.sourceSha256) {
    throw new ShotClipEffectContractError("invalid-payload", "The clip effect source snapshot does not match its SHA-256.");
  }
  const intent = record(payload.intent);
  if (!intent || Object.keys(intent).length !== 0) {
    throw new ShotClipEffectContractError("invalid-payload", "A clip effect carries no intent: every input is in its source snapshot.");
  }
  /* THE RUN ID, read off the source selector: a version 1 Run is its candidate; a window Run has its own. */
  const runId = shotClipEffectPayloadRunId(payload);
  if (!runId || (!source.window && runId !== source.candidateId)) {
    throw new ShotClipEffectContractError("invalid-payload", "The clip effect source binding is not this Run's own input selector.");
  }
  const expected = bindingsFor(source, runId);
  if (
    payload.bindings.length !== BINDING_IDS.length
    || expected.some((binding) => {
      const bound = payload.bindings.filter((candidate) => candidate.slotId === binding.slotId);
      return bound.length !== 1 || bound[0].value !== binding.value;
    })
  ) {
    throw new ShotClipEffectContractError("invalid-payload", `A clip effect binds exactly ${BINDING_IDS.join(", ")}, each derived from its source snapshot.`);
  }
  return payload;
}
