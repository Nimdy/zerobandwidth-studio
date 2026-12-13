import "server-only";

import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import type { WorkflowPackageBinding } from "@/lib/comfy/workflow-package-server";
import {
  WORKFLOW_PACKAGE_RUN_INPUT_NAMESPACE,
  planWorkflowPackageRunInputLocator,
  type WorkflowPackageRunInputLocatorPlan,
} from "@/lib/comfy/workflow-package-run-input-plan";
import {
  LTX25_RETAKE_BIT_DEPTH,
  LTX25_RETAKE_MASTER_SAVE_CRF,
  LTX25_RETAKE_MODE,
  LTX25_RETAKE_MODEL_MANIFEST,
  LTX25_RETAKE_PACKAGE_ID,
  LTX25_RETAKE_REVISION_ID,
  LTX25_RETAKE_SAMPLER,
  LTX25_RETAKE_SAVE_CRF,
} from "@/lib/comfy/ltx25-retake-package";
import {
  parseWorkflowPackageJobPayload,
  WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION,
  type WorkflowPackageJobPayload,
} from "@/lib/projects/workflow-package-job-contract";
import { SHOT_CLIP_EFFECT_RESOURCE_TYPE } from "@/lib/projects/shot-clip-effect-workflow-package-contract";
import { SHOT_RETAKE_MAX_WORDS, planShotRetake, type ShotRetakeIntent } from "@/lib/projects/shot-retake-take";

/**
 * THE SHOT RETAKE RUN CONTRACT (2026-12-08): one stretch of the shot's current clip redrawn, pictures only, producing
 * one candidate clip (the clip's own length, its pictures outside the stretch held, its own sound) beside the shot.
 *
 * The ledger shape is the longer take's and the clip effects' (`ltx-clip-candidate`: project and Shot scoped at the
 * clip stage, the candidate keyed by the Run id, the active-Shot triggers keeping every other Run off the Shot while it
 * runs), so the worker's one adapter for that resource type reads this Recipe beside theirs
 * (lib/projects/workflow-package-resource-adapter.ts dispatches on `recipe.id`). Everything the Run depends on is in
 * the source snapshot and bound exactly: the clip by its bytes (staged as a Run-owned input named by its SHA-256), the
 * clip's counted frames, size and rate, the intent, the stretch in seconds and in frames (re-planned from those facts,
 * so a snapshot that disagrees with the plan never compiles), the words, the seed, the save's CRF and the output
 * prefix. The mode (pictures only) and the sampler are the lane's, bound on every Run and never taken from a request.
 */

export const SHOT_RETAKE_TAKE_RESOURCE_TYPE = SHOT_CLIP_EFFECT_RESOURCE_TYPE;
export const SHOT_RETAKE_TAKE_RECIPE_ID = "shot-retake-take";
export const SHOT_RETAKE_TAKE_RECIPE_VERSION = "1";
export const SHOT_RETAKE_TAKE_EVIDENCE_EPOCH = "generation-receipt-v1:shot-retake-take:2026-12-08";
export const SHOT_RETAKE_TAKE_INPUT_ROLE = "source-video";
export const SHOT_RETAKE_TAKE_INPUT_ORDINAL = 0;
export const SHOT_RETAKE_TAKE_OUTPUT_ROLE = "generated-clip";
export const SHOT_RETAKE_TAKE_CANDIDATE_KIND = "retake-stretch";

const SNAPSHOT_KEYS = [
  "projectId", "shotId", "candidateId", "packageId", "sourceClip", "clip",
  "intent", "startSeconds", "endSeconds", "stretchFrames", "instruction", "seed", "saveCrf", "outputPrefix",
] as const;
const SOURCE_CLIP_KEYS = ["filename", "subfolder", "type", "clipRunId", "sha256", "byteLength", "extension"] as const;
const CLIP_KEYS = ["width", "height", "frames", "fps"] as const;
const STRETCH_FRAME_KEYS = ["first", "last"] as const;
const BINDING_IDS = ["sourceVideo", "prompt", "seed", "startSeconds", "endSeconds", "retakeMode", "sampler", "saveCrf", "bitDepth", "outputPrefix"] as const;
const RUN_INPUT_SELECTOR = new RegExp(`^${WORKFLOW_PACKAGE_RUN_INPUT_NAMESPACE}/([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})/`);

const SHA256 = /^[a-f0-9]{64}$/;
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SAFE_TOKEN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const OUTPUT_PREFIX = /^video\/[a-z0-9][a-z0-9-]{0,127}\/[a-z0-9][a-z0-9_-]{0,127}$/;
const VIDEO_EXTENSIONS = new Set(["mp4", "webm", "mov", "mkv", "m4v"]);
const SAVE_CRFS = new Set<number>([LTX25_RETAKE_SAVE_CRF, LTX25_RETAKE_MASTER_SAVE_CRF]);

export interface ShotRetakeTakeSourceClip {
  readonly filename: string;
  readonly subfolder: string;
  readonly type: string;
  readonly clipRunId: string | null;
  readonly sha256: string;
  readonly byteLength: number;
  readonly extension: string;
}

export interface ShotRetakeTakeSourceSnapshot {
  readonly projectId: string;
  readonly shotId: string;
  readonly candidateId: string;
  readonly packageId: typeof LTX25_RETAKE_PACKAGE_ID;
  readonly sourceClip: ShotRetakeTakeSourceClip;
  /** The clip as counted at admission: its size, frames and rate. */
  readonly clip: { readonly width: number; readonly height: number; readonly frames: number; readonly fps: number };
  readonly intent: ShotRetakeIntent;
  readonly startSeconds: number;
  readonly endSeconds: number;
  /** The picture frames the mask redraws, inclusive: the plan's, recorded so the receipt says them. */
  readonly stretchFrames: { readonly first: number; readonly last: number };
  readonly instruction: string;
  readonly seed: number;
  readonly saveCrf: number;
  readonly outputPrefix: string;
}

export class ShotRetakeTakeContractError extends Error {
  readonly code: "invalid-request" | "invalid-source" | "invalid-payload";
  constructor(code: ShotRetakeTakeContractError["code"], message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ShotRetakeTakeContractError";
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

/** The words and seed of the request; checked before anything is read from disk. The stretch is the plan's to check. */
export function assertShotRetakeTakeRequest(input: { readonly instruction: unknown; readonly seed: unknown }): { readonly instruction: string; readonly seed: number } {
  if (typeof input.instruction !== "string" || input.instruction.trim().length === 0) {
    throw new ShotRetakeTakeContractError("invalid-request", "Say what happens in the stretch.");
  }
  if (input.instruction.length > SHOT_RETAKE_MAX_WORDS) {
    throw new ShotRetakeTakeContractError("invalid-request", `The words are limited to ${SHOT_RETAKE_MAX_WORDS} characters.`);
  }
  if (!Number.isSafeInteger(input.seed) || (input.seed as number) < 0) {
    throw new ShotRetakeTakeContractError("invalid-request", "The seed must be a non-negative whole number.");
  }
  return { instruction: input.instruction, seed: input.seed as number };
}

export function shotRetakeTakeOutputPrefix(projectSlug: string, shotSlug: string): string {
  const prefix = `video/${projectSlug}/${shotSlug}_ltx_retake`;
  if (!OUTPUT_PREFIX.test(prefix)) {
    throw new ShotRetakeTakeContractError("invalid-source", "The project or shot name is not safe for a ComfyUI output prefix.");
  }
  return prefix;
}

export function shotRetakeTakeInputExtension(filename: string): string {
  const extension = /\.([A-Za-z0-9]+)$/.exec(filename)?.[1]?.toLowerCase() ?? "";
  if (!VIDEO_EXTENSIONS.has(extension)) {
    throw new ShotRetakeTakeContractError("invalid-source", "The shot's clip is not a video file a stretch of which can be retaken.");
  }
  return extension;
}

/** The save's CRF on this machine: the master encode where the switch asks for it, the codec default everywhere else. */
export function shotRetakeTakeSaveCrf(masterClip: "codec-default" | "crf12"): number {
  return masterClip === "crf12" ? LTX25_RETAKE_MASTER_SAVE_CRF : LTX25_RETAKE_SAVE_CRF;
}

function parseSourceClip(value: unknown): ShotRetakeTakeSourceClip | null {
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

function parseClipFacts(value: unknown): ShotRetakeTakeSourceSnapshot["clip"] | null {
  const clip = record(value);
  if (!clip || !exactKeys(clip, CLIP_KEYS)) return null;
  const { width, height, frames, fps } = clip as Record<string, unknown>;
  if (![width, height, frames].every((n) => Number.isSafeInteger(n) && (n as number) > 0)) return null;
  if (typeof fps !== "number" || !Number.isFinite(fps) || fps <= 0) return null;
  return Object.freeze({ width: width as number, height: height as number, frames: frames as number, fps });
}

function parseStretchFrames(value: unknown): ShotRetakeTakeSourceSnapshot["stretchFrames"] | null {
  const frames = record(value);
  if (!frames || !exactKeys(frames, STRETCH_FRAME_KEYS)) return null;
  if (!Number.isSafeInteger(frames.first) || !Number.isSafeInteger(frames.last)) return null;
  return Object.freeze({ first: frames.first as number, last: frames.last as number });
}

/** Validate and freeze a snapshot; the one constructor both admission and payload assertion use. */
export function shotRetakeTakeSourceSnapshot(value: unknown): ShotRetakeTakeSourceSnapshot {
  const source = record(value);
  const sourceClip = source ? parseSourceClip(source.sourceClip) : null;
  const clip = source ? parseClipFacts(source.clip) : null;
  const stretchFrames = source ? parseStretchFrames(source.stretchFrames) : null;
  if (
    !source
    || !exactKeys(source, SNAPSHOT_KEYS)
    || typeof source.projectId !== "string" || !SAFE_TOKEN.test(source.projectId)
    || typeof source.shotId !== "string" || !SAFE_TOKEN.test(source.shotId)
    || typeof source.candidateId !== "string" || !UUID_V4.test(source.candidateId)
    || source.packageId !== LTX25_RETAKE_PACKAGE_ID
    || !sourceClip
    || !clip
    || !stretchFrames
    || (source.intent !== "fix" && source.intent !== "end")
    || typeof source.startSeconds !== "number" || typeof source.endSeconds !== "number"
    || typeof source.saveCrf !== "number" || !SAVE_CRFS.has(source.saveCrf)
    || typeof source.outputPrefix !== "string" || !OUTPUT_PREFIX.test(source.outputPrefix)
  ) {
    throw new ShotRetakeTakeContractError("invalid-payload", "The retake's source snapshot is malformed.");
  }
  const request = assertShotRetakeTakeRequest({ instruction: source.instruction, seed: source.seed });
  /* THE PLAN AGAIN, from the recorded clip: the stretch must be one the door admits, and its frames the ones it redraws. */
  const planned = planShotRetake({ ...clip, hasAudio: true }, { intent: source.intent, startSeconds: source.startSeconds, endSeconds: source.endSeconds });
  if (
    "refusal" in planned
    || planned.stretch.startSeconds !== source.startSeconds
    || planned.stretch.endSeconds !== source.endSeconds
    || planned.stretch.firstFrame !== stretchFrames.first
    || planned.stretch.lastFrame !== stretchFrames.last
  ) {
    throw new ShotRetakeTakeContractError("invalid-payload", "The retake's stretch is not this clip's plan.");
  }
  return Object.freeze({
    projectId: source.projectId,
    shotId: source.shotId,
    candidateId: source.candidateId,
    packageId: LTX25_RETAKE_PACKAGE_ID,
    sourceClip,
    clip,
    intent: planned.stretch.intent,
    startSeconds: source.startSeconds,
    endSeconds: source.endSeconds,
    stretchFrames,
    instruction: request.instruction,
    seed: request.seed,
    saveCrf: source.saveCrf,
    outputPrefix: source.outputPrefix,
  });
}

export function shotRetakeTakeSourceSha256(source: ShotRetakeTakeSourceSnapshot): string {
  return stableJsonSha256(source);
}

/** The Run-owned input locator for this Run's source clip; the Run id is the candidate's. */
export function shotRetakeTakeRunInputPlan(source: ShotRetakeTakeSourceSnapshot): WorkflowPackageRunInputLocatorPlan {
  return planWorkflowPackageRunInputLocator({
    runId: source.candidateId,
    role: SHOT_RETAKE_TAKE_INPUT_ROLE,
    ordinal: SHOT_RETAKE_TAKE_INPUT_ORDINAL,
    sha256: source.sourceClip.sha256,
    extension: source.sourceClip.extension,
  });
}

function bindingsFor(source: ShotRetakeTakeSourceSnapshot): WorkflowPackageBinding[] {
  return [
    { slotId: "sourceVideo", value: shotRetakeTakeRunInputPlan(source).selector },
    { slotId: "prompt", value: source.instruction },
    { slotId: "seed", value: source.seed },
    { slotId: "startSeconds", value: source.startSeconds },
    { slotId: "endSeconds", value: source.endSeconds },
    /* PICTURES ONLY, on every Run: the sound modes are not ready (lib/comfy/ltx25-retake-package.ts). */
    { slotId: "retakeMode", value: LTX25_RETAKE_MODE },
    { slotId: "sampler", value: LTX25_RETAKE_SAMPLER },
    { slotId: "saveCrf", value: source.saveCrf },
    { slotId: "bitDepth", value: LTX25_RETAKE_BIT_DEPTH },
    { slotId: "outputPrefix", value: source.outputPrefix },
  ];
}

/** Is this stored payload a shot retake's? Read before parsing, so the clip candidate adapter can choose its contract. */
export function isShotRetakeTakePayload(value: unknown): boolean {
  return record(record(value)?.recipe)?.id === SHOT_RETAKE_TAKE_RECIPE_ID;
}

export function createShotRetakeTakePayload(sourceValue: ShotRetakeTakeSourceSnapshot): WorkflowPackageJobPayload {
  const source = shotRetakeTakeSourceSnapshot(sourceValue);
  return assertShotRetakeTakePayload({
    contractVersion: WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION,
    modelManifest: LTX25_RETAKE_MODEL_MANIFEST,
    evidenceEpoch: SHOT_RETAKE_TAKE_EVIDENCE_EPOCH,
    resource: {
      type: SHOT_RETAKE_TAKE_RESOURCE_TYPE,
      id: source.candidateId,
      sourceSnapshot: source,
      sourceSha256: shotRetakeTakeSourceSha256(source),
    },
    intent: {},
    recipe: { id: SHOT_RETAKE_TAKE_RECIPE_ID, version: SHOT_RETAKE_TAKE_RECIPE_VERSION },
    package: { artifactId: LTX25_RETAKE_PACKAGE_ID, expectedRevisionId: LTX25_RETAKE_REVISION_ID },
    bindings: bindingsFor(source),
    engine: "ltx",
    output: { role: SHOT_RETAKE_TAKE_OUTPUT_ROLE, mediaKind: "video", cardinality: "one" },
  });
}

/** Every fact of a stored payload re-derived from its snapshot; a payload that disagrees with itself never reaches the GPU. */
export function assertShotRetakeTakePayload(value: unknown): WorkflowPackageJobPayload {
  let payload: WorkflowPackageJobPayload;
  try {
    payload = parseWorkflowPackageJobPayload(value);
  } catch (error) {
    throw new ShotRetakeTakeContractError("invalid-payload", "The retake's Workflow Package payload is malformed.", { cause: error });
  }
  const source = shotRetakeTakeSourceSnapshot(payload.resource.sourceSnapshot);
  if (
    payload.contractVersion !== WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION
    || payload.modelManifest.manifestSha256 !== LTX25_RETAKE_MODEL_MANIFEST.manifestSha256
    || payload.evidenceEpoch !== SHOT_RETAKE_TAKE_EVIDENCE_EPOCH
    || payload.resource.type !== SHOT_RETAKE_TAKE_RESOURCE_TYPE
    || payload.resource.id !== source.candidateId
    || payload.recipe.id !== SHOT_RETAKE_TAKE_RECIPE_ID
    || payload.recipe.version !== SHOT_RETAKE_TAKE_RECIPE_VERSION
    || payload.package.artifactId !== LTX25_RETAKE_PACKAGE_ID
    || payload.package.expectedRevisionId !== LTX25_RETAKE_REVISION_ID
    || payload.engine !== "ltx"
    || payload.output.role !== SHOT_RETAKE_TAKE_OUTPUT_ROLE
    || payload.output.mediaKind !== "video"
    || payload.output.cardinality !== "one"
  ) {
    throw new ShotRetakeTakeContractError("invalid-payload", "The retake's Recipe, package, engine, or output identity is unsupported.");
  }
  if (shotRetakeTakeSourceSha256(source) !== payload.resource.sourceSha256) {
    throw new ShotRetakeTakeContractError("invalid-payload", "The retake's source snapshot does not match its SHA-256.");
  }
  const intent = record(payload.intent);
  if (!intent || Object.keys(intent).length !== 0) {
    throw new ShotRetakeTakeContractError("invalid-payload", "A retake carries no intent: every input is in its source snapshot.");
  }
  const selector = payload.bindings.find((binding) => binding.slotId === "sourceVideo")?.value;
  const runId = typeof selector === "string" ? RUN_INPUT_SELECTOR.exec(selector)?.[1] ?? null : null;
  if (runId !== source.candidateId) {
    throw new ShotRetakeTakeContractError("invalid-payload", "The retake's source binding is not this Run's own input selector.");
  }
  const expected = bindingsFor(source);
  if (
    payload.bindings.length !== BINDING_IDS.length
    || expected.some((binding) => {
      const bound = payload.bindings.filter((candidate) => candidate.slotId === binding.slotId);
      return bound.length !== 1 || bound[0].value !== binding.value;
    })
  ) {
    throw new ShotRetakeTakeContractError("invalid-payload", `A retake binds exactly ${BINDING_IDS.join(", ")}, each derived from its source snapshot.`);
  }
  return payload;
}
