import "server-only";

import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import {
  projectKeyframeConditioningFacts,
  projectKeyframePlainEligibility,
} from "@/lib/projects/project-keyframe-plain-policy";
import { validatePromptText } from "@/lib/projects/prompt-text";
import { MAX_SHOT_SECONDS } from "@/lib/projects/presets";
import {
  readShotDirectionV1,
  type ShotDirectionV1,
} from "@/lib/projects/shot-direction";
import type {
  AcceptedPromptCandidatePointer,
  ComfyRef,
  Project,
  Shot,
} from "@/lib/projects/types";
import { badRef } from "@/lib/projects/validate";

export const PROJECT_KEYFRAME_WORKFLOW_PACKAGE_SOURCE_VERSION = 1 as const;

const SHA256 = /^[a-f0-9]{64}$/;
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const SHOT_STATUSES = new Set([
  "draft",
  "queued",
  "rendering",
  "completed",
  "failed",
  "approved",
]);
const SHOT_STAGES = new Set([
  "idle",
  "keyframe",
  "keyframe_ready",
  "clip",
  "done",
  "failed",
]);
const ENERGIES = new Set(["low", "medium", "high", "peak"]);
const NEGATIVE_PRESETS = new Set(["abstract", "performance", "custom"]);
const RENDER_MODES = new Set(["t2v", "i2v"]);
const SHOT_METHODS = new Set(["motion", "lipsync"]);
const MOTION_ENGINES = new Set(["wan", "ltx"]);
const RENDER_QUALITIES = new Set(["turbo", "draft", "balanced", "high", "max"]);
const LTX_AUDIO_MODES = new Set(["off", "generate"]);
const CONTINUITY_MODES = new Set(["off", "journey"]);

export interface ProjectKeyframePriorMedia {
  readonly keyframe: {
    readonly ref: ComfyRef | null;
    readonly runId: string | null;
  };
  readonly clip: {
    readonly ref: ComfyRef | null;
    readonly runId: string | null;
  };
  readonly output: ComfyRef | null;
  readonly keyframeSource: NonNullable<Shot["keyframeSource"]> | null;
  readonly originalClip: {
    readonly ref: ComfyRef | null;
    readonly runId: string | null;
  };
  readonly takes: readonly {
    readonly clip: ComfyRef;
    readonly clipRunId: string | null;
    readonly createdAt: string;
  }[];
  readonly qa: NonNullable<Shot["qa"]> | null;
  readonly enhancedClip: NonNullable<Shot["enhancedClip"]> | null;
  readonly joinQa: NonNullable<Shot["joinQa"]> | null;
}

export interface ProjectKeyframeClaimState {
  readonly status: Shot["status"];
  readonly stage: Shot["stage"];
  readonly promptId: string | null;
  readonly keyframePromptId: string | null;
  readonly error: string | null;
}

export interface ProjectKeyframeWorkflowPackageSourceSnapshot {
  readonly version: typeof PROJECT_KEYFRAME_WORKFLOW_PACKAGE_SOURCE_VERSION;
  readonly projectId: string;
  readonly shotId: string;
  /** Exact persisted bytes. No trim, prose rewrite, or composition is legal. */
  readonly rawPrompt: string;
  readonly promptAuthorshipPointer: AcceptedPromptCandidatePointer | null;
  readonly seed: number;
  readonly width: number;
  readonly height: number;
  /**
   * The conditioning facts of the Shot, exactly as they stood at admission.
   *
   * Everything here is a control the five-slot Recipe does NOT bind. Most are
   * structurally empty because the policy refuses them outright. Cast,
   * character authority and location are the three that may be POPULATED: on a
   * sheet-conditioned clip lane the reference sheet carries the person
   * (identity_anchor 0.6993 median over five runs, 2026-08-17, against 0.582
   * for the start-frame lane and a 0.343 stranger floor — 0.801 was the top of
   * that range and is RETRACTED as non-replayable, docs/LTX_2_5_REFERENCE.md:541),
   * so the keyframe is allowed to
   * be the composition rather than the identity. When they are populated they
   * hold the REAL library ids — a receipt that named a cast it did not have
   * would be worth less than no receipt.
   *
   * The key set is fixed at fourteen and must stay that way. This object is
   * inside the canonical source SHA, and every claim/adopt CAS recomputes that
   * SHA from live state; adding a key would re-hash every stored snapshot at
   * once and diverge every in-flight Run. For a Shot with no cast and no
   * location this serializes byte-identically to the pre-relaxation lane.
   */
  readonly eligibility: {
    readonly keyframeEngine: "z-image";
    readonly effectiveCastCharacterIds: readonly string[];
    readonly effectiveCharacterAuthority: string | null;
    readonly pose: null;
    readonly qwenReference: false;
    readonly ingredientsGuide: false;
    readonly loraBinding: null;
    readonly promptEnhance: false;
    readonly cameraMove: null;
    readonly designAssetIds: readonly [];
    /**
     * WIDENED 2026-08-18, in the same commit as the policy that admits them.
     *
     * This was `readonly []` — the type ASSERTED that a receipted plain keyframe
     * never had project items, and the parser enforced it by rejecting any
     * non-empty array. That was true while the policy blocked every shot
     * carrying one. Relaxing the policy without widening this would have made
     * the receipt claim there were no items on a render that had them, which is
     * the precise failure mode the snapshot exists to prevent.
     *
     * Legacy design assets are NOT widened beside it: they carry no library id,
     * cannot reach the sheet, and so still cannot appear on an admitted render.
     */
    readonly projectItemIds: readonly string[];
    readonly legacyProjectDesignAssetIds: readonly [];
    readonly effectiveLocation: string | null;
    readonly referenceImage: null;
  };
  /**
   * Visible authoring and runtime facts that this raw-prompt Recipe does not
   * bind. They are source-hashed and receipted, never composed into Prompt or
   * presented as graph controls.
   */
  readonly planningFacts: {
    readonly submission: "not-submitted";
    readonly shotIdentity: {
      readonly label: string;
      readonly section: string;
      readonly sceneNumber: number | null;
    };
    readonly mood: string;
    readonly colorWorld: string;
    readonly visualRule: string;
    readonly energy: Shot["energy"];
    readonly direction: ShotDirectionV1 | null;
    readonly timeline: {
      readonly durationSeconds: number;
      readonly fps: number;
      readonly audioStartSeconds: number | null;
      readonly audioEndSeconds: number | null;
    };
    readonly runtime: {
      readonly mode: Shot["mode"];
      readonly method: Shot["method"];
      readonly motionEngine: NonNullable<Shot["motionEngine"]> | null;
      readonly refineSeed: number;
      readonly shotRenderQuality: NonNullable<Shot["renderQuality"]> | null;
      readonly projectRenderQuality: Project["renderQuality"];
      readonly shotLtxAudio: NonNullable<Shot["ltxAudio"]> | null;
      readonly projectLtxAudioDefault: NonNullable<Project["ltxAudioDefault"]> | null;
      readonly projectContinuity: NonNullable<Project["continuity"]> | null;
      readonly legacyLtxProse: string | null;
      readonly legacyLtxProseSource: string | null;
    };
    readonly negativePolicy: {
      readonly useProjectNegative: boolean;
      readonly projectPreset: Project["negativePreset"];
      readonly projectCustomNegative: string;
      readonly shotOverride: string;
    };
  };
  /** Preserved so a failed replacement cannot erase what existed at admission. */
  readonly priorMedia: ProjectKeyframePriorMedia;
  /** Admission ownership mutates these fields; the canonical source SHA excludes them. */
  readonly claimState: ProjectKeyframeClaimState;
}

export class ProjectKeyframeWorkflowPackageSourceError extends Error {
  readonly code = "PROJECT_KEYFRAME_SOURCE_INVALID";

  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ProjectKeyframeWorkflowPackageSourceError";
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function exactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  const canonical = [...expected].sort();
  return actual.length === canonical.length
    && actual.every((key, index) => key === canonical[index]);
}

function nonemptyText(value: unknown, maxLength = 200): value is string {
  return typeof value === "string"
    && value.length > 0
    && value.length <= maxLength
    && !value.includes("\0");
}

function plainText(value: unknown): value is string {
  return typeof value === "string" && !value.includes("\0");
}

function nullablePlainText(value: unknown): value is string | null {
  return value === null || plainText(value);
}

function nullableMember(value: unknown, members: ReadonlySet<string>): boolean {
  return value === null || (typeof value === "string" && members.has(value));
}

function canonicalTimestamp(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0) return false;
  const millis = Date.parse(value);
  return Number.isFinite(millis) && new Date(millis).toISOString() === value;
}

function parsedAuthorshipPointer(
  value: unknown,
): AcceptedPromptCandidatePointer | null | undefined {
  if (value === null) return null;
  const pointer = record(value);
  if (
    !pointer
    || !exactKeys(pointer, [
      "version",
      "authorship",
      "candidateId",
      "candidateSha256",
      "acceptedPromptSha256",
      "acceptedAt",
    ])
    || pointer.version !== 1
    || pointer.authorship !== "guided"
    || !nonemptyText(pointer.candidateId)
    || !SHA256.test(pointer.candidateSha256 as string)
    || !SHA256.test(pointer.acceptedPromptSha256 as string)
    || !canonicalTimestamp(pointer.acceptedAt)
  ) {
    return undefined;
  }
  return {
    version: 1,
    authorship: "guided",
    candidateId: pointer.candidateId,
    candidateSha256: pointer.candidateSha256 as string,
    acceptedPromptSha256: pointer.acceptedPromptSha256 as string,
    acceptedAt: pointer.acceptedAt,
  };
}

function parsedRef(value: unknown): ComfyRef | null | undefined {
  if (value === null) return null;
  const ref = record(value);
  if (
    !ref
    || !exactKeys(ref, ["filename", "subfolder", "type"])
    || typeof ref.filename !== "string"
    || typeof ref.subfolder !== "string"
    || typeof ref.type !== "string"
    || !["input", "output", "temp"].includes(ref.type)
    || badRef(ref)
  ) {
    return undefined;
  }
  return {
    filename: ref.filename,
    subfolder: ref.subfolder,
    type: ref.type,
  };
}

/** A library id or nothing. Free text is never a library id. */
function nullableLibraryId(value: unknown): value is string | null {
  return value === null || (typeof value === "string" && SAFE_ID.test(value));
}

function nullableOwnerId(value: unknown): string | null | undefined {
  return value === null ? null : nonemptyText(value) ? value : undefined;
}

function plainJsonValue(value: unknown, seen = new Set<object>()): boolean {
  if (
    value === null
    || typeof value === "string"
    || typeof value === "boolean"
  ) return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "object" || seen.has(value)) return false;
  seen.add(value);
  const valid = Array.isArray(value)
    ? value.every((entry) => plainJsonValue(entry, seen))
    : Object.getPrototypeOf(value) === Object.prototype
      && Object.values(value as Record<string, unknown>).every(
        (entry) => plainJsonValue(entry, seen),
      );
  seen.delete(value);
  return valid;
}

function clonedJsonRecord<T>(value: unknown): T | null | undefined {
  if (value === null) return null;
  if (!record(value) || !plainJsonValue(value)) return undefined;
  return JSON.parse(JSON.stringify(value)) as T;
}

export function parsedPriorMedia(value: unknown): ProjectKeyframePriorMedia | null {
  const prior = record(value);
  const keyframe = record(prior?.keyframe);
  const clip = record(prior?.clip);
  const originalClip = record(prior?.originalClip);
  if (
    !prior
    || !exactKeys(prior, [
      "keyframe",
      "clip",
      "output",
      "keyframeSource",
      "originalClip",
      "takes",
      "qa",
      "enhancedClip",
      "joinQa",
    ])
    || !keyframe
    || !exactKeys(keyframe, ["ref", "runId"])
    || !clip
    || !exactKeys(clip, ["ref", "runId"])
    || !originalClip
    || !exactKeys(originalClip, ["ref", "runId"])
  ) return null;
  const keyframeRef = parsedRef(keyframe.ref);
  const keyframeRunId = nullableOwnerId(keyframe.runId);
  const clipRef = parsedRef(clip.ref);
  const clipRunId = nullableOwnerId(clip.runId);
  const output = parsedRef(prior.output);
  const originalClipRef = parsedRef(originalClip.ref);
  const originalClipRunId = nullableOwnerId(originalClip.runId);
  const keyframeSource = prior.keyframeSource === null
    ? null
    : prior.keyframeSource === "generated"
      || prior.keyframeSource === "handoff"
      || prior.keyframeSource === "handoff-reground"
      ? prior.keyframeSource
      : undefined;
  const takes = Array.isArray(prior.takes) && prior.takes.length <= 12
    ? prior.takes.map((value) => {
        const take = record(value);
        if (!take || !exactKeys(take, ["clip", "clipRunId", "createdAt"])) return null;
        const takeClip = parsedRef(take.clip);
        const takeRunId = nullableOwnerId(take.clipRunId);
        if (
          takeClip === null
          || takeClip === undefined
          || takeRunId === undefined
          || typeof take.createdAt !== "string"
          || take.createdAt.length === 0
          || take.createdAt.includes("\0")
        ) return null;
        return { clip: takeClip, clipRunId: takeRunId, createdAt: take.createdAt };
      })
    : null;
  const qa = clonedJsonRecord<NonNullable<Shot["qa"]>>(prior.qa);
  const enhanced = prior.enhancedClip === null ? null : record(prior.enhancedClip);
  const enhancedRef = enhanced ? parsedRef(enhanced.ref) : null;
  const enhancedClip = enhanced === null
    ? null
    : exactKeys(enhanced, ["ref", "fps", "createdAt"])
      && enhancedRef !== null
      && enhancedRef !== undefined
      && typeof enhanced.fps === "number"
      && Number.isFinite(enhanced.fps)
      && enhanced.fps >= 8
      && enhanced.fps <= 60
      && typeof enhanced.createdAt === "string"
      && enhanced.createdAt.length > 0
      ? {
          ref: enhancedRef,
          fps: enhanced.fps,
          createdAt: enhanced.createdAt,
        }
      : undefined;
  const join = prior.joinQa === null ? null : record(prior.joinQa);
  const joinQa = join === null
    ? null
    : exactKeys(join, ["pair", "ssim", "msad", "verdict", "at"])
      && typeof join.pair === "string"
      && join.pair.length <= 400
      && (join.ssim === null || (typeof join.ssim === "number" && Number.isFinite(join.ssim)))
      && (join.msad === null || (typeof join.msad === "number" && Number.isFinite(join.msad)))
      && (join.verdict === "continuous" || join.verdict === "suspect" || join.verdict === "broken")
      && typeof join.at === "string"
      && join.at.length > 0
      ? {
          pair: join.pair,
          ssim: join.ssim as number | null,
          msad: join.msad as number | null,
          verdict: join.verdict as "continuous" | "suspect" | "broken",
          at: join.at,
        }
      : undefined;
  if (
    keyframeRef === undefined
    || keyframeRunId === undefined
    || clipRef === undefined
    || clipRunId === undefined
    || output === undefined
    || originalClipRef === undefined
    || originalClipRunId === undefined
    || keyframeSource === undefined
    || takes === null
    || takes.some((take) => take === null)
    || qa === undefined
    || enhancedClip === undefined
    || joinQa === undefined
    || (keyframeRef === null && keyframeRunId !== null)
    || (clipRef === null && clipRunId !== null)
    || (originalClipRef === null && originalClipRunId !== null)
  ) return null;
  return {
    keyframe: { ref: keyframeRef, runId: keyframeRunId },
    clip: { ref: clipRef, runId: clipRunId },
    output,
    keyframeSource,
    originalClip: { ref: originalClipRef, runId: originalClipRunId },
    takes: takes as ProjectKeyframePriorMedia["takes"],
    qa,
    enhancedClip,
    joinQa,
  };
}

export function parsedClaimState(value: unknown): ProjectKeyframeClaimState | null {
  const state = record(value);
  if (
    !state
    || !exactKeys(state, [
      "status",
      "stage",
      "promptId",
      "keyframePromptId",
      "error",
    ])
    || !SHOT_STATUSES.has(state.status as string)
    || !SHOT_STAGES.has(state.stage as string)
  ) return null;
  const promptId = nullableOwnerId(state.promptId);
  const keyframePromptId = nullableOwnerId(state.keyframePromptId);
  const error = state.error === null
    ? null
    : typeof state.error === "string" && !state.error.includes("\0")
      ? state.error
      : undefined;
  if (promptId === undefined || keyframePromptId === undefined || error === undefined) {
    return null;
  }
  return {
    status: state.status as Shot["status"],
    stage: state.stage as Shot["stage"],
    promptId,
    keyframePromptId,
    error,
  };
}

function parsedEligibility(
  value: unknown,
): ProjectKeyframeWorkflowPackageSourceSnapshot["eligibility"] | null {
  const eligibility = record(value);
  if (
    !eligibility
    || !exactKeys(eligibility, [
      "keyframeEngine",
      "effectiveCastCharacterIds",
      "effectiveCharacterAuthority",
      "pose",
      "qwenReference",
      "ingredientsGuide",
      "loraBinding",
      "promptEnhance",
      "cameraMove",
      "designAssetIds",
      "projectItemIds",
      "legacyProjectDesignAssetIds",
      "effectiveLocation",
      "referenceImage",
    ])
    || eligibility.keyframeEngine !== "z-image"
    // Cast, authority and location are SHAPE-checked, not emptiness-checked:
    // a sheet-conditioned Shot legitimately carries them (see the type's note).
    // The closed set they used to prove is now proved by the id grammar — a
    // free-text authority or location has no id and cannot be recorded here.
    || !Array.isArray(eligibility.effectiveCastCharacterIds)
    || eligibility.effectiveCastCharacterIds.length > 24
    || !eligibility.effectiveCastCharacterIds.every(
      (id) => typeof id === "string" && SAFE_ID.test(id),
    )
    || !nullableLibraryId(eligibility.effectiveCharacterAuthority)
    || eligibility.pose !== null
    || eligibility.qwenReference !== false
    || eligibility.ingredientsGuide !== false
    || eligibility.loraBinding !== null
    || eligibility.promptEnhance !== false
    || eligibility.cameraMove !== null
    || !Array.isArray(eligibility.designAssetIds)
    || eligibility.designAssetIds.length !== 0
    || !Array.isArray(eligibility.projectItemIds)
    // Non-empty is now legal, but only as library ids. The id grammar is what
    // proves the fact is receiptable — the same test the cast, authority and
    // location relaxations use — so a free-text smuggle still fails to parse.
    || !eligibility.projectItemIds.every(
      (id: unknown) => typeof id === "string" && id.trim().length > 0,
    )
    || !Array.isArray(eligibility.legacyProjectDesignAssetIds)
    || eligibility.legacyProjectDesignAssetIds.length !== 0
    || !nullableLibraryId(eligibility.effectiveLocation)
    || eligibility.referenceImage !== null
  ) return null;
  return {
    keyframeEngine: "z-image",
    effectiveCastCharacterIds: [...(eligibility.effectiveCastCharacterIds as string[])],
    effectiveCharacterAuthority: eligibility.effectiveCharacterAuthority as string | null,
    pose: null,
    qwenReference: false,
    ingredientsGuide: false,
    loraBinding: null,
    promptEnhance: false,
    cameraMove: null,
    designAssetIds: [],
    projectItemIds: [...(eligibility.projectItemIds as readonly string[])],
    legacyProjectDesignAssetIds: [],
    effectiveLocation: eligibility.effectiveLocation as string | null,
    referenceImage: null,
  };
}

function parsedPlanningFacts(
  value: unknown,
): ProjectKeyframeWorkflowPackageSourceSnapshot["planningFacts"] | null {
  const facts = record(value);
  const shotIdentity = record(facts?.shotIdentity);
  const timeline = record(facts?.timeline);
  const runtime = record(facts?.runtime);
  const negative = record(facts?.negativePolicy);
  const direction = facts?.direction === null
    ? null
    : readShotDirectionV1(facts?.direction);
  const audioStart = timeline?.audioStartSeconds;
  const audioEnd = timeline?.audioEndSeconds;
  const validAudioTiming =
    (audioStart === null && audioEnd === null)
    || (
      typeof audioStart === "number"
      && Number.isFinite(audioStart)
      && audioStart >= 0
      && typeof audioEnd === "number"
      && Number.isFinite(audioEnd)
      && audioEnd > audioStart
    );
  if (
    !facts
    || !exactKeys(facts, [
      "submission",
      "shotIdentity",
      "mood",
      "colorWorld",
      "visualRule",
      "energy",
      "direction",
      "timeline",
      "runtime",
      "negativePolicy",
    ])
    || facts.submission !== "not-submitted"
    || !shotIdentity
    || !exactKeys(shotIdentity, ["label", "section", "sceneNumber"])
    || !plainText(shotIdentity.label)
    || !plainText(shotIdentity.section)
    || (
      shotIdentity.sceneNumber !== null
      && (
        !Number.isInteger(shotIdentity.sceneNumber)
        || (shotIdentity.sceneNumber as number) < 0
        || (shotIdentity.sceneNumber as number) > 999
      )
    )
    || !plainText(facts.mood)
    || !plainText(facts.colorWorld)
    || !plainText(facts.visualRule)
    || !ENERGIES.has(facts.energy as string)
    || (facts.direction !== null && direction === null)
    || !timeline
    || !exactKeys(timeline, [
      "durationSeconds",
      "fps",
      "audioStartSeconds",
      "audioEndSeconds",
    ])
    || typeof timeline.durationSeconds !== "number"
    || !Number.isFinite(timeline.durationSeconds)
    || timeline.durationSeconds < 1
    || timeline.durationSeconds > MAX_SHOT_SECONDS
    || !Number.isInteger(timeline.fps)
    || (timeline.fps as number) < 1
    || (timeline.fps as number) > 60
    || !validAudioTiming
    || !runtime
    || !exactKeys(runtime, [
      "mode",
      "method",
      "motionEngine",
      "refineSeed",
      "shotRenderQuality",
      "projectRenderQuality",
      "shotLtxAudio",
      "projectLtxAudioDefault",
      "projectContinuity",
      "legacyLtxProse",
      "legacyLtxProseSource",
    ])
    || !RENDER_MODES.has(runtime.mode as string)
    || !SHOT_METHODS.has(runtime.method as string)
    || !nullableMember(runtime.motionEngine, MOTION_ENGINES)
    || !Number.isSafeInteger(runtime.refineSeed)
    || (runtime.refineSeed as number) < 0
    || (runtime.refineSeed as number) > 2_147_483_647
    || !nullableMember(runtime.shotRenderQuality, RENDER_QUALITIES)
    || !RENDER_QUALITIES.has(runtime.projectRenderQuality as string)
    || !nullableMember(runtime.shotLtxAudio, LTX_AUDIO_MODES)
    || !nullableMember(runtime.projectLtxAudioDefault, LTX_AUDIO_MODES)
    || !nullableMember(runtime.projectContinuity, CONTINUITY_MODES)
    || !nullablePlainText(runtime.legacyLtxProse)
    || !nullablePlainText(runtime.legacyLtxProseSource)
    || !negative
    || !exactKeys(negative, [
      "useProjectNegative",
      "projectPreset",
      "projectCustomNegative",
      "shotOverride",
    ])
    || typeof negative.useProjectNegative !== "boolean"
    || !NEGATIVE_PRESETS.has(negative.projectPreset as string)
    || !plainText(negative.projectCustomNegative)
    || !plainText(negative.shotOverride)
  ) return null;
  return {
    submission: "not-submitted",
    shotIdentity: {
      label: shotIdentity.label as string,
      section: shotIdentity.section as string,
      sceneNumber: shotIdentity.sceneNumber as number | null,
    },
    mood: facts.mood as string,
    colorWorld: facts.colorWorld as string,
    visualRule: facts.visualRule as string,
    energy: facts.energy as Shot["energy"],
    direction,
    timeline: {
      durationSeconds: timeline.durationSeconds as number,
      fps: timeline.fps as number,
      audioStartSeconds: audioStart as number | null,
      audioEndSeconds: audioEnd as number | null,
    },
    runtime: {
      mode: runtime.mode as Shot["mode"],
      method: runtime.method as Shot["method"],
      motionEngine: runtime.motionEngine as NonNullable<Shot["motionEngine"]> | null,
      refineSeed: runtime.refineSeed as number,
      shotRenderQuality:
        runtime.shotRenderQuality as NonNullable<Shot["renderQuality"]> | null,
      projectRenderQuality: runtime.projectRenderQuality as Project["renderQuality"],
      shotLtxAudio: runtime.shotLtxAudio as NonNullable<Shot["ltxAudio"]> | null,
      projectLtxAudioDefault:
        runtime.projectLtxAudioDefault as NonNullable<Project["ltxAudioDefault"]> | null,
      projectContinuity:
        runtime.projectContinuity as NonNullable<Project["continuity"]> | null,
      legacyLtxProse: runtime.legacyLtxProse as string | null,
      legacyLtxProseSource: runtime.legacyLtxProseSource as string | null,
    },
    negativePolicy: {
      useProjectNegative: negative.useProjectNegative,
      projectPreset: negative.projectPreset as Project["negativePreset"],
      projectCustomNegative: negative.projectCustomNegative,
      shotOverride: negative.shotOverride,
    },
  };
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) {
      deepFreeze(child);
    }
  }
  return value;
}

/** Reconstruct one canonical, detached source snapshot or fail closed. */
export function parseProjectKeyframeWorkflowPackageSourceSnapshot(
  value: unknown,
): ProjectKeyframeWorkflowPackageSourceSnapshot {
  let detached: unknown;
  try {
    detached = structuredClone(value);
    stableJsonSha256(detached);
  } catch (error) {
    throw new ProjectKeyframeWorkflowPackageSourceError(
      "The project keyframe source snapshot must be detached plain JSON.",
      { cause: error },
    );
  }
  const source = record(detached);
  if (
    !source
    || !exactKeys(source, [
      "version",
      "projectId",
      "shotId",
      "rawPrompt",
      "promptAuthorshipPointer",
      "seed",
      "width",
      "height",
      "eligibility",
      "planningFacts",
      "priorMedia",
      "claimState",
    ])
    || source.version !== PROJECT_KEYFRAME_WORKFLOW_PACKAGE_SOURCE_VERSION
    || typeof source.projectId !== "string"
    || typeof source.shotId !== "string"
    || !SAFE_ID.test(source.projectId as string)
    || !SAFE_ID.test(source.shotId as string)
    || validatePromptText(source.rawPrompt, "executable") !== null
    || !Number.isSafeInteger(source.seed)
    || (source.seed as number) < 0
    || (source.seed as number) > 2_147_483_647
    || !Number.isSafeInteger(source.width)
    || !Number.isSafeInteger(source.height)
    || (source.width as number) < 256
    || (source.height as number) < 256
    || (source.width as number) > 2_048
    || (source.height as number) > 2_048
    || (source.width as number) % 32 !== 0
    || (source.height as number) % 32 !== 0
    || (source.width as number) * (source.height as number) > 2_097_152
  ) {
    throw new ProjectKeyframeWorkflowPackageSourceError(
      "The project keyframe source identity, exact prompt, seed, or dimensions are invalid.",
    );
  }
  const promptAuthorshipPointer = parsedAuthorshipPointer(source.promptAuthorshipPointer);
  const eligibility = parsedEligibility(source.eligibility);
  const planningFacts = parsedPlanningFacts(source.planningFacts);
  const priorMedia = parsedPriorMedia(source.priorMedia);
  const claimState = parsedClaimState(source.claimState);
  if (
    promptAuthorshipPointer === undefined
    || !eligibility
    || !planningFacts
    || !priorMedia
    || !claimState
  ) {
    throw new ProjectKeyframeWorkflowPackageSourceError(
      "The project keyframe authorship, eligibility, planning, prior-media, or claim facts are malformed.",
    );
  }
  return deepFreeze({
    version: PROJECT_KEYFRAME_WORKFLOW_PACKAGE_SOURCE_VERSION,
    projectId: source.projectId as string,
    shotId: source.shotId as string,
    rawPrompt: source.rawPrompt as string,
    promptAuthorshipPointer,
    seed: source.seed as number,
    width: source.width as number,
    height: source.height as number,
    eligibility,
    planningFacts,
    priorMedia,
    claimState,
  });
}

/**
 * Freeze the exact currently stored plain-Shot authority before Run admission.
 * Any conditioning/control the five-slot package cannot represent is rejected.
 */
export function createProjectKeyframeWorkflowPackageSourceSnapshot(
  project: Project,
  shot: Shot,
): ProjectKeyframeWorkflowPackageSourceSnapshot {
  const eligibility = projectKeyframePlainEligibility(project, shot);
  if (!eligibility.eligible) {
    throw new ProjectKeyframeWorkflowPackageSourceError(
      eligibility.blockers[0].message,
    );
  }
  /**
   * Read from the SAME function the gate read. Admitting on one answer and
   * receipting another is how a snapshot starts lying; here the two cannot
   * drift apart. On the sovereign start-frame lane the gate has already
   * refused any populated value, so these resolve to `[]`/`null` and the
   * emitted bytes are unchanged from before the relaxation.
   */
  return createProjectKeyframeWorkflowPackageSourceFacts(project, shot);
}

/**
 * THE FACTS WITHOUT THE PLAIN GATE (2026-09-04). The from-sketch lane wraps this
 * snapshot as its base and, from recipe v3, admits a CAST shot: the sketch as
 * Image 1 and the cast's Source Artifact as Image 2. The plain lane refuses a
 * cast shot at its gate above, so the sketch lane reads the facts here and
 * gates on its own policy. The shape is the same fourteen-key eligibility the
 * receipts already parse (the parser allows up to 24 cast ids), so no stored
 * record moves. One computation of the facts, two gates.
 */
export function createProjectKeyframeWorkflowPackageSourceFacts(
  project: Project,
  shot: Shot,
): ProjectKeyframeWorkflowPackageSourceSnapshot {
  const conditioning = projectKeyframeConditioningFacts(project, shot);

  return parseProjectKeyframeWorkflowPackageSourceSnapshot({
    version: PROJECT_KEYFRAME_WORKFLOW_PACKAGE_SOURCE_VERSION,
    projectId: project.id,
    shotId: shot.id,
    rawPrompt: shot.prompt,
    promptAuthorshipPointer: shot.promptAuthorship ?? null,
    seed: shot.seed,
    width: shot.width,
    height: shot.height,
    eligibility: {
      keyframeEngine: "z-image",
      effectiveCastCharacterIds: [...conditioning.castCharacterIds],
      effectiveCharacterAuthority: conditioning.characterAuthority.characterId,
      pose: null,
      qwenReference: false,
      ingredientsGuide: false,
      loraBinding: null,
      promptEnhance: false,
      cameraMove: null,
      designAssetIds: [],
      /*
       * CONSTANTS, and the key set is deliberately UNCHANGED (#57, 2026-08-19).
       *
       * These read the real ids while a Shot could carry items and a location.
       * It cannot: both lost their producer surface, their PATCH allowlist
       * entries and their policy blockers, so nothing can populate either field.
       *
       * The keys STAY rather than being removed, and this is the whole reason
       * this change needed no snapshot version. `designAssetIds` and
       * `legacyProjectDesignAssetIds` were already constants here; making the
       * other two constants keeps `eligibility` at its fourteen keys, so the
       * canonical source SHA is computed over the same shape it always was and
       * every stored receipt keeps parsing under one parser.
       *
       * It is also better evidence than silence. A receipt that ASSERTS no items,
       * no assets and no location were attached is a claim that is now both true
       * and unfalsifiable; a receipt that simply stopped mentioning them would
       * leave a reader unable to tell a clean render from an unrecorded one.
       */
      projectItemIds: [],
      legacyProjectDesignAssetIds: [],
      effectiveLocation: null,
      referenceImage: null,
    },
    planningFacts: {
      submission: "not-submitted",
      shotIdentity: {
        label: shot.label,
        section: shot.section,
        sceneNumber: shot.sceneNumber ?? null,
      },
      mood: project.mood,
      colorWorld: project.colorWorld,
      visualRule: project.visualRule,
      energy: shot.energy,
      direction: shot.direction ?? null,
      timeline: {
        durationSeconds: shot.durationSeconds,
        fps: shot.fps,
        audioStartSeconds: shot.audioStart,
        audioEndSeconds: shot.audioEnd,
      },
      runtime: {
        mode: shot.mode,
        method: shot.method,
        motionEngine: shot.motionEngine ?? null,
        refineSeed: shot.refineSeed,
        shotRenderQuality: shot.renderQuality ?? null,
        projectRenderQuality: project.renderQuality,
        shotLtxAudio: shot.ltxAudio ?? null,
        projectLtxAudioDefault: project.ltxAudioDefault ?? null,
        projectContinuity: project.continuity ?? null,
        legacyLtxProse: shot.ltxProse ?? null,
        legacyLtxProseSource: shot.ltxProseSource ?? null,
      },
      negativePolicy: {
        useProjectNegative: shot.useProjectNegative,
        projectPreset: project.negativePreset,
        projectCustomNegative: project.customNegative,
        shotOverride: shot.negativeOverride,
      },
    },
    ...projectKeyframeOwnershipFacts(shot),
  });
}

/** Shared media preservation and claim facts; no creative or motion policy is read. */
export function projectKeyframeOwnershipFacts(shot: Shot): { priorMedia: ProjectKeyframePriorMedia; claimState: ProjectKeyframeClaimState } {
  return {
    priorMedia: {
      keyframe: {
        ref: shot.keyframe ? { ...shot.keyframe } : null,
        runId: shot.keyframeRunId ?? null,
      },
      clip: {
        ref: shot.clip ? { ...shot.clip } : null,
        runId: shot.clipRunId ?? null,
      },
      output: shot.output ? { ...shot.output } : null,
      keyframeSource: shot.keyframeSource ?? null,
      originalClip: {
        ref: shot.originalClip ? { ...shot.originalClip } : null,
        runId: shot.originalClipRunId ?? null,
      },
      takes: (shot.takes ?? []).map((take) => ({
        clip: { ...take.clip },
        clipRunId: take.clipRunId ?? null,
        createdAt: take.createdAt,
      })),
      qa: shot.qa ? structuredClone(shot.qa) : null,
      enhancedClip: shot.enhancedClip
        ? {
            ref: { ...shot.enhancedClip.ref },
            fps: shot.enhancedClip.fps,
            createdAt: shot.enhancedClip.createdAt,
          }
        : null,
      joinQa: shot.joinQa ? { ...shot.joinQa } : null,
    },
    claimState: {
      status: shot.status,
      stage: shot.stage,
      promptId: shot.promptId,
      keyframePromptId: shot.keyframePromptId,
      error: shot.error,
    },
  };
}

/** Canonical source identity. Claim fields are intentionally not source facts. */
export function projectKeyframeWorkflowPackageSourceSha256(
  value: unknown,
): string {
  const snapshot = parseProjectKeyframeWorkflowPackageSourceSnapshot(value);
  const { claimState: _claimState, ...sourceFacts } = snapshot;
  return stableJsonSha256(sourceFacts);
}
