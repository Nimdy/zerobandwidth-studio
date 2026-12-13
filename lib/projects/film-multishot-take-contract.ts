import "server-only";

import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import type { WorkflowPackageBinding } from "@/lib/comfy/workflow-package-server";
import {
  WORKFLOW_PACKAGE_RUN_INPUT_NAMESPACE,
  planWorkflowPackageRunInputLocator,
  type WorkflowPackageRunInputLocatorPlan,
} from "@/lib/comfy/workflow-package-run-input-plan";
import { LTX25_LAB_MULTISHOT_PACKAGES } from "@/lib/comfy/ltx25-lab-multishot-packages";
import {
  labMultishotImageRole,
  labMultishotImageSlotId,
  labMultishotResizeSlotId,
  labMultishotStage2SlotId,
  labMultishotStartSlotId,
  planLabMultishot,
} from "@/lib/lab/lab-multishot";
import {
  parseWorkflowPackageJobPayload,
  WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION,
  type WorkflowPackageJobPayload,
} from "@/lib/projects/workflow-package-job-contract";
import { SHOT_CLIP_EFFECT_RESOURCE_TYPE } from "@/lib/projects/shot-clip-effect-workflow-package-contract";

/**
 * THE FILM'S MULTI-SHOT TAKE RUN CONTRACT (2026-12-10): 2-4 shots of one Film scene drawn as ONE take on the multi-shot
 * package (the bridge with each shot's still written in place at the frame its shot begins, the graph §8ee measured),
 * then split into one candidate take per shot (lib/projects/film-multishot-take-server.ts).
 *
 * The ledger shape is the clip candidates' (`ltx-clip-candidate`: project and Shot scoped at the clip stage, keyed by the
 * Run id, the active-Shot triggers keeping every other Run off the FIRST shot while it runs), so the worker's one adapter
 * for that resource type reads this Recipe beside the effects', the longer take's and the retake's. Everything the Run
 * depends on is in the source snapshot and bound exactly: each still by its bytes (staged as a Run-owned input named by
 * its SHA-256), where each still lands, the take's size and length (re-planned from the snapshot, so a snapshot that
 * disagrees with the plan never compiles), the paragraph exactly as the artist approved it, the seed and the output
 * prefix. The pieces each shot gets are recorded here too, so the split reads them from the Run, never from the shots
 * as they stand later.
 *
 * Not a still-to-clip shot lane: no shot can pin these packages (tests/lab-package-not-shot-selectable.test.mjs), so
 * they are in none of the shot-lane registries; the Film reaches them only through this Recipe.
 */

export const FILM_MULTISHOT_TAKE_RESOURCE_TYPE = SHOT_CLIP_EFFECT_RESOURCE_TYPE;
export const FILM_MULTISHOT_TAKE_RECIPE_ID = "film-multishot-take";
export const FILM_MULTISHOT_TAKE_RECIPE_VERSION = "1";
export const FILM_MULTISHOT_TAKE_EVIDENCE_EPOCH = "generation-receipt-v1:film-multishot-take:2026-12-10";
export const FILM_MULTISHOT_TAKE_OUTPUT_ROLE = "generated-clip";
/** The whole take's record (the Run's own candidate, never used as a shot's take). */
export const FILM_MULTISHOT_TAKE_CANDIDATE_KIND = "multishot-take";
/** One shot's piece of a finished take: a candidate take on that shot. */
export const FILM_MULTISHOT_PIECE_CANDIDATE_KIND = "multishot-piece";
/** The vendor flf2v hold on every still (the bridge's and the Lab's, as §8ee ran it). */
export const FILM_MULTISHOT_KEYFRAME_STRENGTH = 0.8;
export const FILM_MULTISHOT_INPUT_COMPRESSION = 18;
export const FILM_MULTISHOT_MAX_WORDS = 4000;

const SNAPSHOT_KEYS = [
  "projectId", "shotId", "candidateId", "packageId", "shots", "paragraph", "seed",
  "width", "height", "fps", "frames", "durationSeconds", "outputPrefix",
] as const;
const SHOT_KEYS = ["shotId", "still", "startFrame", "inFrame", "outFrame"] as const;
const STILL_KEYS = ["filename", "subfolder", "type", "sha256", "byteLength", "extension"] as const;
const RUN_INPUT_SELECTOR = new RegExp(`^${WORKFLOW_PACKAGE_RUN_INPUT_NAMESPACE}/([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})/`);

const SHA256 = /^[a-f0-9]{64}$/;
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SAFE_TOKEN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const OUTPUT_PREFIX = /^video\/[a-z0-9][a-z0-9-]{0,127}\/[a-z0-9][a-z0-9_-]{0,127}$/;
const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp"]);

export interface FilmMultishotTakeStill {
  readonly filename: string;
  readonly subfolder: string;
  readonly type: "output" | "input";
  readonly sha256: string;
  readonly byteLength: number;
  readonly extension: string;
}

export interface FilmMultishotTakeShot {
  readonly shotId: string;
  readonly still: FilmMultishotTakeStill;
  readonly startFrame: number;
  readonly inFrame: number;
  readonly outFrame: number;
}

export interface FilmMultishotTakeSourceSnapshot {
  readonly projectId: string;
  /** The first shot: the Run is scoped to it. */
  readonly shotId: string;
  readonly candidateId: string;
  readonly packageId: string;
  readonly shots: readonly FilmMultishotTakeShot[];
  readonly paragraph: string;
  readonly seed: number;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly frames: number;
  readonly durationSeconds: number;
  readonly outputPrefix: string;
}

export class FilmMultishotTakeContractError extends Error {
  readonly code: "invalid-request" | "invalid-source" | "invalid-payload";
  constructor(code: FilmMultishotTakeContractError["code"], message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "FilmMultishotTakeContractError";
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

/** The multi-shot package for this many shots, as the catalog pins it. */
export function filmMultishotPackage(count: number) {
  return LTX25_LAB_MULTISHOT_PACKAGES.find((entry) => entry.packageId === `ltx25-lab-i2v-multishot-${count}`) ?? null;
}

export function filmMultishotRevisionId(count: number): string {
  const entry = filmMultishotPackage(count);
  if (!entry) throw new FilmMultishotTakeContractError("invalid-source", `There is no multi-shot package for ${count} shots.`);
  return `${entry.packageId}@sha256:${entry.sourceSha256}`;
}

/** The paragraph and seed the artist approved; checked before anything is read from disk. */
export function assertFilmMultishotTakeRequest(input: { readonly paragraph: unknown; readonly seed: unknown }): { readonly paragraph: string; readonly seed: number } {
  if (typeof input.paragraph !== "string" || input.paragraph.trim().length === 0) {
    throw new FilmMultishotTakeContractError("invalid-request", "Say what happens in the take: the paragraph is empty.");
  }
  if (input.paragraph.length > FILM_MULTISHOT_MAX_WORDS) {
    throw new FilmMultishotTakeContractError("invalid-request", `The paragraph is limited to ${FILM_MULTISHOT_MAX_WORDS} characters.`);
  }
  if (!Number.isSafeInteger(input.seed) || (input.seed as number) < 0) {
    throw new FilmMultishotTakeContractError("invalid-request", "The seed must be a non-negative whole number.");
  }
  return { paragraph: input.paragraph, seed: input.seed as number };
}

export function filmMultishotTakeOutputPrefix(projectSlug: string, shotSlug: string): string {
  const prefix = `video/${projectSlug}/${shotSlug}_ltx_multishot`;
  if (!OUTPUT_PREFIX.test(prefix)) {
    throw new FilmMultishotTakeContractError("invalid-source", "The project or shot name is not safe for a ComfyUI output prefix.");
  }
  return prefix;
}

export function filmMultishotStillExtension(filename: string): string {
  const extension = /\.([A-Za-z0-9]+)$/.exec(filename)?.[1]?.toLowerCase() ?? "";
  if (!IMAGE_EXTENSIONS.has(extension)) {
    throw new FilmMultishotTakeContractError("invalid-source", "A shot's still is not an image file the take can open on.");
  }
  return extension;
}

/** The still's longest side as the graph resizes it: the start picture's own rule, max(1536, width, height). */
export function filmMultishotReferenceLongestSide(width: number, height: number): number {
  return Math.max(1536, width, height);
}

function parseStill(value: unknown): FilmMultishotTakeStill | null {
  const still = record(value);
  if (
    !still
    || !exactKeys(still, STILL_KEYS)
    || typeof still.filename !== "string" || still.filename.length === 0 || still.filename.includes("/")
    || typeof still.subfolder !== "string"
    || (still.type !== "output" && still.type !== "input")
    || typeof still.sha256 !== "string" || !SHA256.test(still.sha256)
    || !Number.isSafeInteger(still.byteLength) || (still.byteLength as number) <= 0
    || typeof still.extension !== "string" || !IMAGE_EXTENSIONS.has(still.extension)
  ) return null;
  return Object.freeze({
    filename: still.filename,
    subfolder: still.subfolder,
    type: still.type,
    sha256: still.sha256,
    byteLength: still.byteLength as number,
    extension: still.extension,
  });
}

function parseShot(value: unknown): FilmMultishotTakeShot | null {
  const shot = record(value);
  const still = shot ? parseStill(shot.still) : null;
  if (
    !shot || !still || !exactKeys(shot, SHOT_KEYS)
    || typeof shot.shotId !== "string" || !SAFE_TOKEN.test(shot.shotId)
    || ![shot.startFrame, shot.inFrame, shot.outFrame].every((n) => Number.isSafeInteger(n) && (n as number) >= 0)
    || (shot.inFrame as number) >= (shot.outFrame as number)
  ) return null;
  return Object.freeze({ shotId: shot.shotId, still, startFrame: shot.startFrame as number, inFrame: shot.inFrame as number, outFrame: shot.outFrame as number });
}

/** Validate and freeze a snapshot; the one constructor both admission and payload assertion use. */
export function filmMultishotTakeSourceSnapshot(value: unknown): FilmMultishotTakeSourceSnapshot {
  const source = record(value);
  const shots = source && Array.isArray(source.shots) ? source.shots.map(parseShot) : null;
  if (
    !source
    || !exactKeys(source, SNAPSHOT_KEYS)
    || typeof source.projectId !== "string" || !SAFE_TOKEN.test(source.projectId)
    || typeof source.shotId !== "string" || !SAFE_TOKEN.test(source.shotId)
    || typeof source.candidateId !== "string" || !UUID_V4.test(source.candidateId)
    || !shots || shots.some((shot) => shot === null)
    || typeof source.packageId !== "string" || source.packageId !== filmMultishotPackage(shots.length)?.packageId
    || ![source.width, source.height, source.fps, source.frames].every((n) => Number.isSafeInteger(n) && (n as number) > 0)
    || typeof source.durationSeconds !== "number" || !Number.isFinite(source.durationSeconds) || source.durationSeconds <= 0
    || typeof source.outputPrefix !== "string" || !OUTPUT_PREFIX.test(source.outputPrefix)
  ) {
    throw new FilmMultishotTakeContractError("invalid-payload", "The multi-shot take's source snapshot is malformed.");
  }
  const parsed = shots as FilmMultishotTakeShot[];
  const request = assertFilmMultishotTakeRequest({ paragraph: source.paragraph, seed: source.seed });
  /* THE PLAN AGAIN, from the recorded numbers: every still on the grid and in order, the frame count the graph makes. */
  const planned = planLabMultishot(
    { durationSeconds: source.durationSeconds, fps: source.fps, startFrames: parsed.slice(1).map((shot) => shot.startFrame) },
    parsed.length,
  );
  if (
    "refusal" in planned
    || planned.frames !== source.frames
    || parsed[0].startFrame !== 0
    || parsed[0].shotId !== source.shotId
    || new Set(parsed.map((shot) => shot.shotId)).size !== parsed.length
    || parsed.some((shot, index) => shot.outFrame > (source.frames as number)
      || (index > 0 && shot.inFrame <= shot.startFrame)
      || (index > 0 && shot.inFrame < parsed[index - 1].outFrame))
  ) {
    throw new FilmMultishotTakeContractError("invalid-payload", "The multi-shot take's stills and pieces are not a plan the model's frame grid makes.");
  }
  return Object.freeze({
    projectId: source.projectId,
    shotId: source.shotId,
    candidateId: source.candidateId,
    packageId: source.packageId,
    shots: Object.freeze(parsed),
    paragraph: request.paragraph,
    seed: request.seed,
    width: source.width as number,
    height: source.height as number,
    fps: source.fps as number,
    frames: source.frames as number,
    durationSeconds: source.durationSeconds,
    outputPrefix: source.outputPrefix,
  });
}

export function filmMultishotTakeSourceSha256(source: FilmMultishotTakeSourceSnapshot): string {
  return stableJsonSha256(source);
}

/** The Run-owned input locator for shot k's still (k from 1); the Run id is the candidate's. */
export function filmMultishotTakeRunInputPlan(source: FilmMultishotTakeSourceSnapshot, shot: number): WorkflowPackageRunInputLocatorPlan {
  const still = source.shots[shot - 1].still;
  return planWorkflowPackageRunInputLocator({
    runId: source.candidateId,
    role: labMultishotImageRole(shot),
    ordinal: 0,
    sha256: still.sha256,
    extension: still.extension,
  });
}

function bindingsFor(source: FilmMultishotTakeSourceSnapshot): WorkflowPackageBinding[] {
  const longest = filmMultishotReferenceLongestSide(source.width, source.height);
  return [
    { slotId: "prompt", value: source.paragraph },
    { slotId: "negativePrompt", value: "" },
    { slotId: "referenceImage", value: filmMultishotTakeRunInputPlan(source, 1).selector },
    { slotId: "seed", value: source.seed },
    { slotId: "width", value: source.width },
    { slotId: "height", value: source.height },
    { slotId: "durationSeconds", value: source.durationSeconds },
    { slotId: "fps", value: source.fps },
    { slotId: "keyframeStrength", value: FILM_MULTISHOT_KEYFRAME_STRENGTH },
    { slotId: "inputCompression", value: FILM_MULTISHOT_INPUT_COMPRESSION },
    { slotId: "referenceLongestSide", value: longest },
    { slotId: "outputPrefix", value: source.outputPrefix },
    ...source.shots.slice(1).flatMap((shot, index): WorkflowPackageBinding[] => {
      const k = index + 2;
      return [
        { slotId: labMultishotImageSlotId(k), value: filmMultishotTakeRunInputPlan(source, k).selector },
        { slotId: labMultishotResizeSlotId(k), value: longest },
        { slotId: labMultishotStartSlotId(k), value: shot.startFrame },
        { slotId: labMultishotStage2SlotId(k), value: shot.startFrame },
      ];
    }),
  ];
}

/** Is this stored payload a multi-shot take's? Read before parsing, so the clip candidate adapter can choose its contract. */
export function isFilmMultishotTakePayload(value: unknown): boolean {
  return record(record(value)?.recipe)?.id === FILM_MULTISHOT_TAKE_RECIPE_ID;
}

export function createFilmMultishotTakePayload(sourceValue: FilmMultishotTakeSourceSnapshot): WorkflowPackageJobPayload {
  const source = filmMultishotTakeSourceSnapshot(sourceValue);
  const entry = filmMultishotPackage(source.shots.length)!;
  return assertFilmMultishotTakePayload({
    contractVersion: WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION,
    modelManifest: entry.modelManifest,
    evidenceEpoch: FILM_MULTISHOT_TAKE_EVIDENCE_EPOCH,
    resource: {
      type: FILM_MULTISHOT_TAKE_RESOURCE_TYPE,
      id: source.candidateId,
      sourceSnapshot: source,
      sourceSha256: filmMultishotTakeSourceSha256(source),
    },
    intent: {},
    recipe: { id: FILM_MULTISHOT_TAKE_RECIPE_ID, version: FILM_MULTISHOT_TAKE_RECIPE_VERSION },
    package: { artifactId: entry.packageId, expectedRevisionId: filmMultishotRevisionId(source.shots.length) },
    bindings: bindingsFor(source),
    engine: "ltx",
    output: { role: FILM_MULTISHOT_TAKE_OUTPUT_ROLE, mediaKind: "video", cardinality: "one" },
  });
}

/** Every fact of a stored payload re-derived from its snapshot; a payload that disagrees with itself never reaches the GPU. */
export function assertFilmMultishotTakePayload(value: unknown): WorkflowPackageJobPayload {
  let payload: WorkflowPackageJobPayload;
  try {
    payload = parseWorkflowPackageJobPayload(value);
  } catch (error) {
    throw new FilmMultishotTakeContractError("invalid-payload", "The multi-shot take's Workflow Package payload is malformed.", { cause: error });
  }
  const source = filmMultishotTakeSourceSnapshot(payload.resource.sourceSnapshot);
  const entry = filmMultishotPackage(source.shots.length)!;
  if (
    payload.contractVersion !== WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION
    || payload.modelManifest.manifestSha256 !== entry.modelManifest.manifestSha256
    || payload.evidenceEpoch !== FILM_MULTISHOT_TAKE_EVIDENCE_EPOCH
    || payload.resource.type !== FILM_MULTISHOT_TAKE_RESOURCE_TYPE
    || payload.resource.id !== source.candidateId
    || payload.recipe.id !== FILM_MULTISHOT_TAKE_RECIPE_ID
    || payload.recipe.version !== FILM_MULTISHOT_TAKE_RECIPE_VERSION
    || payload.package.artifactId !== entry.packageId
    || payload.package.expectedRevisionId !== filmMultishotRevisionId(source.shots.length)
    || payload.engine !== "ltx"
    || payload.output.role !== FILM_MULTISHOT_TAKE_OUTPUT_ROLE
    || payload.output.mediaKind !== "video"
    || payload.output.cardinality !== "one"
  ) {
    throw new FilmMultishotTakeContractError("invalid-payload", "The multi-shot take's Recipe, package, engine, or output identity is unsupported.");
  }
  if (filmMultishotTakeSourceSha256(source) !== payload.resource.sourceSha256) {
    throw new FilmMultishotTakeContractError("invalid-payload", "The multi-shot take's source snapshot does not match its SHA-256.");
  }
  const intent = record(payload.intent);
  if (!intent || Object.keys(intent).length !== 0) {
    throw new FilmMultishotTakeContractError("invalid-payload", "A multi-shot take carries no intent: every input is in its source snapshot.");
  }
  for (const binding of payload.bindings) {
    if (typeof binding.value !== "string" || !binding.value.startsWith(`${WORKFLOW_PACKAGE_RUN_INPUT_NAMESPACE}/`)) continue;
    if (RUN_INPUT_SELECTOR.exec(binding.value)?.[1] !== source.candidateId) {
      throw new FilmMultishotTakeContractError("invalid-payload", "A multi-shot take's still binding is not this Run's own input selector.");
    }
  }
  const expected = bindingsFor(source);
  if (
    payload.bindings.length !== expected.length
    || expected.some((binding) => {
      const bound = payload.bindings.filter((candidate) => candidate.slotId === binding.slotId);
      return bound.length !== 1 || bound[0].value !== binding.value;
    })
  ) {
    throw new FilmMultishotTakeContractError("invalid-payload", "A multi-shot take binds exactly its package's slots, each derived from its source snapshot.");
  }
  return payload;
}
