import "server-only";
import { shotClipRequestSeconds } from "@/lib/projects/film-clip-handle";

import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { LTX25_INGREDIENTS_REFERENCE_ONLY_PACKAGE_REVISION } from "@/lib/comfy/ltx25-ingredients-reference-only-package";
import { resolveLtxTargetPixels } from "./ltx-render-budget";
import { resolveNegative } from "./presets";
import type { ComfyRef, Project, Shot, ShotMethod } from "@/lib/projects/types";
import { validatePromptText } from "@/lib/projects/prompt-text";
import { badRef, hasTraversal } from "@/lib/projects/validate";
import { ltxReferenceOutputPrefix } from "@/lib/projects/ltx-reference-contract";
import { parseLtxMsrInputs, type LtxMsrInputsV1 } from "./ltx-msr-input-contract";
import { msrCastReferences } from "./ingredients-plan";
import {
  parseDurableLtxReferenceQueueIntentEvidence,
  type LtxReferenceQueueIntentEvidence,
} from "@/lib/projects/run-evidence";
import { filmShotRecordedAdapter, type FilmShotAdapterV1 } from "@/lib/projects/film-adapter-lane";
import { readAdapter } from "@/lib/adapters/adapter-store";
import type { AdapterState } from "@/lib/adapters/adapter-registry";
import { motionSeedOf } from "./shot-seeds";

/** The registry's state for an adapter's bytes now, or null when it holds none: what the drift check reads by default. */
function registryAdapterState(sha256: string): AdapterState | null {
  return readAdapter(sha256)?.state ?? null;
}

export const LTX_REFERENCE_SNAPSHOT_VERSION = 3 as const;
export const LTX_REFERENCE_LEGACY_SNAPSHOT_VERSION = 2 as const;

export interface LtxReferenceSourceIdentity {
  readonly sha256: string;
  readonly byteLength: number;
}

/**
 * THE SLICE OF THE SONG THIS RUN RENDERED AGAINST (`ltx25-a2v`).
 *
 * ONE nested key rather than three flat ones, and that is a performance
 * decision as much as a tidiness one: `OPTIONAL_V3_KEYS` is accepted by a
 * brute-force powerset, so every flat optional key DOUBLES the combinations
 * every parse walks, and `referenceSnapshot(job)` is called about nine times
 * per settlement tick. `msrInputs` set the precedent by packing five fields
 * per subject behind one entry.
 *
 * The song is frozen to an input copy at admission for exactly the reason the
 * keyframe is: `Project.song` is server-set at any time and is deliberately in
 * no hashed source snapshot, because until this lane existed no render read it.
 * Now one does, so the bytes have to stop moving — and `identity` records WHICH
 * song, so a Run whose project later swaps tracks still says what it heard.
 */
export interface LtxReferenceAudioSlice {
  /** The song, promoted into ComfyUI's input tree at admission. */
  readonly frozenSong: ComfyRef;
  /** SHA-256 and length of those exact bytes. */
  readonly identity: LtxReferenceSourceIdentity;
  /**
   * Where in the song this take begins, in seconds. The END is not stored: the
   * graph derives the trim length from the frame count, so a stored end would
   * be a second number that could disagree with the one that rendered.
   */
  readonly startSeconds: number;
  /**
   * WHEN THE AUDIO IS A LINE, not the song (2026-09-29, MEASURED_REFERENCE
   * §8ck): which Voice Library sample, by the SHA-256 of the sample itself,
   * and where in the take it starts. `frozenSong` then holds the composed
   * track (the line placed at `offsetSeconds` and padded past the take) and
   * `startSeconds` is 0. Absent on every song Run, so their snapshots are
   * byte-identical to before.
   */
  readonly line?: LtxReferenceVoiceLine;
}

export interface LtxReferenceVoiceLine {
  readonly voiceId: string;
  readonly sha256: string;
  readonly offsetSeconds: number;
}

/**
 * WHICH PICTURE A BRIDGE WAS TOLD TO LAND ON, as the project held it (#172).
 *
 * `frozenEndKeyframe` is an input COPY, so it keeps rendering the right bytes
 * however the project moves; it cannot say whether those bytes still open the
 * next shot. This records the successor's id and its LIVE keyframe locator at
 * admission, so `ltxReferenceSnapshotDivergence` can see a landing still that
 * was retaken, cleared or deleted after the bridge was queued: that take would
 * end on a picture the cut no longer holds.
 */
export interface LtxReferenceBridgeEndSource {
  readonly shotId: string;
  readonly keyframe: ComfyRef;
}

export type LtxReferenceSourceAuthority =
  | {
      readonly kind: "shot-reference-sheet";
    }
  | {
      readonly kind: "shot-keyframe";
    }
  | {
      readonly kind: "previous-final-frame";
      readonly prevShotId: string;
      readonly handoffSource: "handoff" | "handoff-reground";
      /**
       * The predecessor clip the handoff frame was extracted from.
       *
       * The handoff frame itself is re-extracted into a temp input on every
       * attempt, so comparing its ref would report drift on every retry. What
       * actually has to be stable is the clip it came from: if the shot in front
       * has been re-rendered since admission, this Run is conditioned on a frame
       * that no longer exists in the cut, and that IS drift.
       */
      readonly prevClip: ComfyRef;
    };

export interface LtxReferenceAdmissionState {
  readonly status: Shot["status"];
  readonly stage: Shot["stage"];
  readonly promptId: string | null;
  readonly error: string | null;
  readonly clip: ComfyRef | null;
  readonly clipRunId: string | null;
  readonly output: ComfyRef | null;
  readonly takes: readonly {
    readonly clip: ComfyRef;
    readonly clipRunId: string | null;
    readonly createdAt: string;
  }[];
  readonly originalClip: ComfyRef | null;
  readonly originalClipRunId: string | null;
  readonly enhancedClip: {
    readonly ref: ComfyRef;
    readonly fps: number;
    readonly createdAt: string;
  } | null;
  readonly keyframePromptId: string | null;
}

interface LtxReferenceJobSnapshotBase {
  /**
   * r11: the Run's seed came from the artist's authorized Director proposal (a new variation's own seed, or the reproduced
   * take's), not from the Shot. Absent on every other Run. Only then may `seed` differ from the Shot's seed without being
   * read as drift; the Shot's own seed is never changed by it.
   */
  directorSeed?: { readonly choice: "reproduce" | "variation"; readonly seed: number };
  /**
   * EXACTLY what the producer wrote. Never the text a sheet lane submits.
   *
   * `ltxReferenceSnapshotDivergence` compares this against
   * `resolvedLtxMotionPrompt(shot)`, and prompt AUTHORSHIP hashes the shot's own
   * prompt, so overwriting this with a composed string would make every
   * sheet-conditioned Run report drift the moment it was admitted.
   */
  rawPrompt: string;
  /**
   * The text actually BOUND to the graph, when the lane composes one.
   *
   * Historical composed-sheet packages may carry this field. The reference-only
   * package always uses exact rawPrompt and rejects this field. Historically the
   * adapter's documented prompt is two-part (`Reference sheet: …` /
   * `Generated video: …`) and is assembled from the Shot's cast and location.
   * Frozen here at admission for the same reason as the negative prompt and the
   * pixel budget: the receipt reconstructs expected bindings independently and
   * may not read live project state, and the descriptors this is composed from
   * are mutable library snapshots.
   *
   * Absent means the raw prompt is what was submitted — which is every Run
   * admitted before this field existed, including the seven Ingredients Runs
   * whose measurements predate the prompt channel being connected at all.
   */
  composedPrompt?: string;
  /**
   * Expected MSR input filenames, in cast order. New byte-bound Runs mirror
   * their Run-specific `msrInputs`; historical records carry filenames alone.
   *
   * Frozen here for exactly the reason `composedPrompt` above is: the receipt
   * reconstructs expected bindings INDEPENDENTLY and may not read live project
   * state, and these names are derived from `castDescriptors`, which are mutable
   * library snapshots. Without them the receipt calls the same slot helper with
   * no value and the Run dies with "requires slot msrReference1, but no value
   * was supplied" -- a real failure at submit time, on a lane that had otherwise
   * passed every guard.
   *
   * Absent on every lane that does not condition on subject references, and on
   * every Run admitted before this field existed.
   */
  msrReferenceNames?: readonly string[];
  seed: number;
  /** Mutable source locator the producer selected when admitting the Run. */
  sourceKeyframe: ComfyRef;
  /** Immutable input copy created before the durable Run is admitted. */
  frozenKeyframe: ComfyRef;
  /**
   * The frame the take must END on, frozen the same way (#172).
   *
   * OPTIONAL, and optional on READ, because it arrived after v3 rows existed: a
   * required key added to a hashed snapshot inside a version stops every earlier
   * Run decoding and holds the queue forever. Absent means the ordinary
   * one-endpoint lanes, which is all of them but `ltx25-i2v-bridge`.
   *
   * It is the NEXT shot's keyframe (`journeySuccessor`), promoted to an input
   * copy at admission for exactly the reason `frozenKeyframe` is: the bytes the
   * render conditions on must not move under it, and the receipt reconstructs
   * the locator from here rather than from live project state.
   */
  frozenEndKeyframe?: ComfyRef;
  /**
   * The successor shot and its live keyframe locator the end frame was frozen
   * from. OPTIONAL on read for the same reason as `frozenEndKeyframe`: every
   * bridge Run admitted before it existed has an end frame and no source, and
   * must still decode. Present only beside `frozenEndKeyframe`.
   */
  bridgeEndSource?: LtxReferenceBridgeEndSource;
  /**
   * The frozen song slice, for the audio-to-video lane.
   *
   * OPTIONAL, and optional on READ, for the reason `frozenEndKeyframe` is: a
   * required key added to a hashed snapshot inside a version stops every
   * earlier Run decoding and holds the queue forever. Absent means every lane
   * but `ltx25-a2v`.
   */
  audioSlice?: LtxReferenceAudioSlice;
  /** Identity of the image bytes frozen for LTX. The legacy field names also store an explicit reference-only sheet. */
  sourceKeyframeIdentity: LtxReferenceSourceIdentity;
  /**
   * Explicit authority for the frozen bytes. Legacy v3 rows may omit this; new
   * rows keep keyframe-vs-handoff visible without adding another storage path.
   */
  sourceAuthority?: LtxReferenceSourceAuthority;
  /** Preserved media/ownership state protected only during the admission CAS. */
  admissionState: LtxReferenceAdmissionState;
  /**
   * Resolved negative prompt, frozen at admission.
   *
   * Recorded rather than re-resolved for the same reason as the pixel budget:
   * the receipt reconstructs the expected bindings independently, so reading
   * live project state would make a producer editing the project negative
   * mid-flight fail a correct Run. Absent on rows admitted before the slot was
   * bound — those genuinely submitted an empty negative, so absent means "".
   */
  negativePrompt?: string;
  /**
   * Keyframe conditioning dials, frozen at admission. Absent means the producer
   * set none and the blueprint's own values apply.
   */
  craft?: {
    keyframeStrength?: number | null;
    inputCompression?: number | null;
  };
  outputPrefix: string;
  method: ShotMethod;
  motionEngine: Shot["motionEngine"];
  timeline: {
    width: number;
    height: number;
    fps: number;
    requestedDurationSeconds: number;
    /**
     * The pixel budget this Run was ADMITTED against.
     *
     * Recorded rather than re-resolved, because the receipt reconstructs the
     * expected geometry independently and must reach the same answer as the
     * render did. If it read live project state instead, changing the project's
     * render budget after a Run was queued would make the receipt compute a
     * different size than was rendered and fail a correct Run. Absent on rows
     * admitted before the setting existed; those resolve to the default, which
     * is the budget they were rendered at.
     */
    targetPixels?: number;
  };
}

/** Legacy rows remain readable only so an already-admitted Run can recover. */
export interface LtxReferenceJobSnapshotV2 extends LtxReferenceJobSnapshotBase {
  version: typeof LTX_REFERENCE_LEGACY_SNAPSHOT_VERSION;
  msrInputs?: never;
}

/** Durable enqueue-time inputs and intent authority for every new LTX Run. */
export interface LtxReferenceJobSnapshotV3 extends LtxReferenceJobSnapshotBase {
  version: typeof LTX_REFERENCE_SNAPSHOT_VERSION;
  /** Versioned subject byte authority; absence retains historical hashes exactly. */
  msrInputs?: LtxMsrInputsV1;
  intent: {
    runEvidence: LtxReferenceQueueIntentEvidence;
  };
}

export type LtxReferenceJobSnapshot =
  | LtxReferenceJobSnapshotV2
  | LtxReferenceJobSnapshotV3;

function copyRef(ref: ComfyRef | null | undefined): ComfyRef | null {
  return ref ? { ...ref } : null;
}

export function ltxReferenceAdmissionState(shot: Shot): LtxReferenceAdmissionState {
  return {
    status: shot.status,
    stage: shot.stage,
    promptId: shot.promptId,
    error: shot.error,
    clip: copyRef(shot.clip),
    clipRunId: shot.clipRunId ?? null,
    output: copyRef(shot.output),
    takes: (shot.takes ?? []).map((take) => ({
      clip: { ...take.clip },
      clipRunId: take.clipRunId ?? null,
      createdAt: take.createdAt,
    })),
    originalClip: copyRef(shot.originalClip),
    originalClipRunId: shot.originalClipRunId ?? null,
    enhancedClip: shot.enhancedClip
      ? {
          ref: { ...shot.enhancedClip.ref },
          fps: shot.enhancedClip.fps,
          createdAt: shot.enhancedClip.createdAt,
        }
      : null,
    keyframePromptId: shot.keyframePromptId,
  };
}

/** Legacy Shots share one prompt; separated Shots give LTX its exact motion text. */
export function resolvedLtxMotionPrompt(
  shot: Pick<Shot, "prompt" | "motionPrompt">,
): string {
  return shot.motionPrompt?.trim() ? shot.motionPrompt : shot.prompt;
}

export function createLtxReferenceJobSnapshot(
  project: Pick<Project, "id" | "slug" | "ltxRenderBudgetId" | "negativePreset" | "customNegative">,
  shot: Shot,
  sourceKeyframeIdentity: LtxReferenceSourceIdentity,
  frozenKeyframe: ComfyRef,
  runEvidence: LtxReferenceQueueIntentEvidence,
  sourceAuthority: LtxReferenceSourceAuthority = { kind: "shot-keyframe" },
  /**
   * The artifact this Run is conditioned on, as resolved by the caller.
   *
   * This used to read `shot.keyframe` directly, which made a continuation shot
   * impossible to snapshot: its reference is the PREVIOUS shot's final frame and
   * it has no keyframe of its own, so the guard rejected the one case
   * `sourceAuthority` exists to describe. The caller already resolves this ref
   * (and derives both the identity and the frozen copy from it) — reading the
   * shot again was the snapshot disagreeing with its own inputs.
   *
   * Defaults to the shot's keyframe so existing callers are unchanged.
   */
  sourceRef: ComfyRef | null = sourceAuthority.kind === "shot-reference-sheet"
    ? shot.ingredientsReferenceSheet?.ref ?? null : shot.keyframe,
  /**
   * The composed prompt this Run submits, for a sheet-conditioned lane.
   *
   * Passed in rather than derived here so it is computed ONCE per admission and
   * the same string reaches both the Run evidence bindings and this snapshot.
   * The parser below rejects any disagreement between them.
   */
  composedPrompt: string | null = null,
  /**
   * MSR subject-reference input names, computed ONCE per admission for the same
   * reason `composedPrompt` is: both the Run bindings and this snapshot must
   * carry the identical strings, and the receipt reconstructs from here.
   */
  msrReferenceNames: readonly string[] | null = null,
  /**
   * The frozen END frame, for the bridge lane. Passed in rather than derived
   * because the promotion happens at admission beside the opening frame's, and
   * both must reach the snapshot as the same immutable locators the worker binds.
   */
  frozenEndKeyframe: ComfyRef | null = null,
  /**
   * The frozen song and its start, for the audio lane. Passed in rather than
   * read from `project.song` here, because the promotion and the overrun check
   * both happen at admission and this must record what they actually froze.
   */
  audioSlice: LtxReferenceAudioSlice | null = null,
  /**
   * Which shot the end frame came from, and that shot's live keyframe locator,
   * for the bridge lane. Passed in beside `frozenEndKeyframe` because admission
   * resolves the successor once and both must name the same picture.
   */
  bridgeEndSource: LtxReferenceBridgeEndSource | null = null,
): LtxReferenceJobSnapshotV3 {
  if (bridgeEndSource && !frozenEndKeyframe) {
    throw new Error("The LTX reference snapshot names a bridge landing but froze no end frame.");
  }
  if (!sourceRef || badRef(sourceRef)) {
    throw new Error("The LTX reference snapshot requires a valid source keyframe.");
  }
  if (sourceRef.type !== "input" && sourceRef.type !== "output") {
    throw new Error("The LTX reference snapshot source keyframe must be input or output media.");
  }
  if (frozenKeyframe.type !== "input" || badRef(frozenKeyframe)) {
    throw new Error("The LTX reference snapshot requires a valid frozen input keyframe.");
  }
  if (
    runEvidence.currentInputs.run.projectId !== project.id
    || runEvidence.currentInputs.run.shotId !== shot.id
  ) {
    throw new Error("The LTX reference Run evidence does not own this project and Shot.");
  }
  const msrInputs = runEvidence.currentInputs.msrInputs;
  const derivedMsrNames = msrInputs?.subjects.map(subject => subject.frozen.filename);
  if (derivedMsrNames && msrReferenceNames !== null
    && (msrReferenceNames.length !== derivedMsrNames.length
      || msrReferenceNames.some((name, index) => name !== derivedMsrNames[index]))) {
    throw new Error("The MSR reference names disagree with the frozen subject inputs.");
  }
  const effectiveMsrNames = derivedMsrNames ?? msrReferenceNames;
  const snapshot: LtxReferenceJobSnapshotV3 = {
    version: LTX_REFERENCE_SNAPSHOT_VERSION,
    rawPrompt: resolvedLtxMotionPrompt(shot),
    ...(composedPrompt !== null ? { composedPrompt } : {}),
    ...(effectiveMsrNames && effectiveMsrNames.length > 0 ? { msrReferenceNames: effectiveMsrNames } : {}),
    ...(msrInputs ? { msrInputs } : {}),
    /* The clip's own seed (2026-12-01), else the Shot's `seed` as before. */
    seed: motionSeedOf(shot),
    sourceKeyframe: { ...sourceRef },
    frozenKeyframe: { ...frozenKeyframe },
    ...(frozenEndKeyframe ? { frozenEndKeyframe: { ...frozenEndKeyframe } } : {}),
    ...(bridgeEndSource
      ? { bridgeEndSource: { shotId: bridgeEndSource.shotId, keyframe: { ...bridgeEndSource.keyframe } } }
      : {}),
    ...(audioSlice
      ? { audioSlice: {
          frozenSong: { ...audioSlice.frozenSong },
          identity: { ...audioSlice.identity },
          startSeconds: audioSlice.startSeconds,
          ...(audioSlice.line ? { line: { ...audioSlice.line } } : {}),
        } }
      : {}),
    sourceKeyframeIdentity: { ...sourceKeyframeIdentity },
    sourceAuthority: { ...sourceAuthority },
    admissionState: ltxReferenceAdmissionState(shot),
    // Frozen at admission for the same reason as the pixel budget: the receipt
    // reconstructs the expected bindings independently and must reach the same
    // answer the render used.
    negativePrompt: shot.useProjectNegative
      ? resolveNegative(project.negativePreset, project.customNegative)
      : shot.negativeOverride,
    ...(sourceAuthority.kind !== "shot-reference-sheet"
      && (shot.ltxKeyframeStrength != null || shot.ltxInputCompression != null
        || shot.ltxSpeed != null)
      ? {
        craft: {
          ...(shot.ltxKeyframeStrength != null
            ? { keyframeStrength: shot.ltxKeyframeStrength }
            : {}),
          ...(shot.ltxInputCompression != null
            ? { inputCompression: shot.ltxInputCompression }
            : {}),
          ...(shot.ltxSpeed != null ? { speed: shot.ltxSpeed } : {}),
        },
      }
      : {}),
    outputPrefix: ltxReferenceOutputPrefix(project, shot),
    method: shot.method,
    motionEngine: shot.motionEngine ?? null,
    timeline: {
      width: shot.width,
      height: shot.height,
      fps: shot.fps,
      /* A Film shot's clip is asked for its slot plus a handle the cut covers (`film-clip-handle`). */
      requestedDurationSeconds: shotClipRequestSeconds(shot),
      targetPixels: resolveLtxTargetPixels({
        pinnedBudgetId: shot.ltxRenderBudgetId,
        projectBudgetId: project.ltxRenderBudgetId,
      }),
    },
    intent: { runEvidence },
  };
  const validated = parseLtxReferenceJobSnapshot(snapshot, {
    expectedRunId: runEvidence.currentInputs.run.runId,
  });
  if (!validated || validated.version !== LTX_REFERENCE_SNAPSHOT_VERSION) {
    throw new Error("The LTX reference snapshot contains unsafe or unsupported durable inputs.");
  }
  return validated;
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function safeOutputPrefix(value: unknown): value is string {
  if (
    typeof value !== "string"
    || !value
    || value !== value.trim()
    || value.includes("\\")
    || hasTraversal(value)
  ) {
    return false;
  }
  return value.split("/").every((segment) => segment.length > 0 && segment !== ".");
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length
    && actual.every((key, index) => key === expected[index]);
}

function refLocator(ref: ComfyRef): string {
  return ref.subfolder ? `${ref.subfolder}/${ref.filename}` : ref.filename;
}

function optionalText(value: unknown): value is string | null {
  return value === null || (typeof value === "string" && value.length > 0 && !value.includes("\0"));
}

/**
 * The audio lane's frozen slice, or `undefined` when the stored value is not a
 * valid one. `undefined` is REJECTION and `null` is ABSENCE, exactly as
 * `optionalMediaRef` distinguishes them — a malformed slice must not be read as
 * "this Run had no song", because that would silently turn an audio Run into a
 * lane refusal instead of a parse failure.
 */
function optionalAudioSlice(value: unknown): LtxReferenceAudioSlice | null | undefined {
  if (value === null) return null;
  const candidate = record(value);
  if (!candidate) return undefined;
  const frozenSong = optionalMediaRef(candidate.frozenSong);
  const identity = record(candidate.identity);
  if (
    !frozenSong
    || frozenSong.type !== "input"
    || !identity
    || typeof identity.sha256 !== "string"
    || !/^[a-f0-9]{64}$/.test(identity.sha256)
    || typeof identity.byteLength !== "number"
    || !Number.isSafeInteger(identity.byteLength)
    || identity.byteLength <= 0
    || typeof candidate.startSeconds !== "number"
    || !Number.isFinite(candidate.startSeconds)
    /* Negative is not "a bit before": TrimAudioDuration reads a negative
     * start_index as counting BACK FROM THE END of the file. */
    || candidate.startSeconds < 0
  ) {
    return undefined;
  }
  let line: LtxReferenceVoiceLine | undefined;
  if (candidate.line !== undefined) {
    const raw = record(candidate.line);
    if (
      !raw
      || Object.keys(raw).sort().join(",") !== "offsetSeconds,sha256,voiceId"
      || typeof raw.voiceId !== "string"
      || !raw.voiceId
      || typeof raw.sha256 !== "string"
      || !/^[a-f0-9]{64}$/.test(raw.sha256)
      || typeof raw.offsetSeconds !== "number"
      || !Number.isFinite(raw.offsetSeconds)
      || raw.offsetSeconds < 0
      /* A line's track starts at its own top: the offset is inside the composed file. */
      || candidate.startSeconds !== 0
    ) {
      return undefined;
    }
    line = { voiceId: raw.voiceId, sha256: raw.sha256, offsetSeconds: raw.offsetSeconds };
  }
  return {
    frozenSong,
    identity: { sha256: identity.sha256, byteLength: identity.byteLength },
    startSeconds: candidate.startSeconds,
    ...(line ? { line } : {}),
  };
}

/**
 * The bridge's landing source, or `undefined` when the stored value is not a
 * valid one. As with the audio slice, a present-but-malformed value REJECTS
 * the snapshot rather than parsing as absent: absent would silently switch
 * off the check that this take still lands on the cut's picture.
 */
function optionalBridgeEndSource(value: unknown): LtxReferenceBridgeEndSource | undefined {
  const candidate = record(value);
  if (
    !candidate
    || !hasExactKeys(candidate, ["shotId", "keyframe"])
    || typeof candidate.shotId !== "string"
    || candidate.shotId.length === 0
    || candidate.shotId.includes("\0")
  ) {
    return undefined;
  }
  const keyframe = optionalMediaRef(candidate.keyframe);
  if (!keyframe) return undefined;
  return { shotId: candidate.shotId, keyframe };
}

function optionalMediaRef(value: unknown): ComfyRef | null | undefined {
  if (value === null) return null;
  const candidate = record(value);
  if (
    !candidate
    || typeof candidate.filename !== "string"
    || typeof candidate.subfolder !== "string"
    || (candidate.type !== "input" && candidate.type !== "output")
    || badRef(candidate)
  ) {
    return undefined;
  }
  return {
    filename: candidate.filename,
    subfolder: candidate.subfolder,
    type: candidate.type,
  };
}

function parseSourceAuthority(value: unknown): LtxReferenceSourceAuthority | null {
  const candidate = record(value);
  if (!candidate || typeof candidate.kind !== "string") return null;
  if (candidate.kind === "shot-keyframe" && hasExactKeys(candidate, ["kind"])) {
    return { kind: "shot-keyframe" };
  }
  if (candidate.kind === "shot-reference-sheet" && hasExactKeys(candidate, ["kind"])) {
    return { kind: "shot-reference-sheet" };
  }
  if (
    candidate.kind === "previous-final-frame"
    && hasExactKeys(candidate, ["kind", "prevShotId", "handoffSource", "prevClip"])
    && typeof candidate.prevShotId === "string"
    && candidate.prevShotId.length > 0
    && !candidate.prevShotId.includes("\0")
    && (
      candidate.handoffSource === "handoff"
      || candidate.handoffSource === "handoff-reground"
    )
  ) {
    const prevClip = optionalMediaRef(candidate.prevClip);
    if (!prevClip) return null;
    return {
      kind: "previous-final-frame",
      prevShotId: candidate.prevShotId,
      handoffSource: candidate.handoffSource,
      prevClip,
    };
  }
  return null;
}

function parseAdmissionState(value: unknown): LtxReferenceAdmissionState | null {
  const candidate = record(value);
  if (!candidate || !Array.isArray(candidate.takes)) return null;
  const clip = optionalMediaRef(candidate.clip);
  const output = optionalMediaRef(candidate.output);
  const originalClip = optionalMediaRef(candidate.originalClip);
  if (clip === undefined || output === undefined || originalClip === undefined) return null;
  if (
    !["draft", "queued", "rendering", "completed", "failed", "approved"]
      .includes(candidate.status as string)
    || !["idle", "keyframe", "keyframe_ready", "clip", "done", "failed"]
      .includes(candidate.stage as string)
    || !optionalText(candidate.promptId)
    || !(candidate.error === null || typeof candidate.error === "string")
    || !optionalText(candidate.clipRunId)
    || !optionalText(candidate.originalClipRunId)
    || !optionalText(candidate.keyframePromptId)
  ) {
    return null;
  }
  const takes: Array<LtxReferenceAdmissionState["takes"][number]> = [];
  for (const value of candidate.takes) {
    const take = record(value);
    const takeClip = optionalMediaRef(take?.clip);
    if (
      !take
      || !takeClip
      || !optionalText(take.clipRunId)
      || typeof take.createdAt !== "string"
      || take.createdAt.length === 0
    ) {
      return null;
    }
    takes.push({
      clip: takeClip,
      clipRunId: take.clipRunId,
      createdAt: take.createdAt,
    });
  }
  const enhanced = candidate.enhancedClip === null
    ? null
    : record(candidate.enhancedClip);
  if (candidate.enhancedClip !== null && !enhanced) return null;
  const enhancedRef = enhanced ? optionalMediaRef(enhanced.ref) : null;
  if (
    enhanced
    && (
      !enhancedRef
      || typeof enhanced.fps !== "number"
      || !Number.isFinite(enhanced.fps)
      || enhanced.fps <= 0
      || typeof enhanced.createdAt !== "string"
      || enhanced.createdAt.length === 0
    )
  ) {
    return null;
  }
  return {
    status: candidate.status as Shot["status"],
    stage: candidate.stage as Shot["stage"],
    promptId: candidate.promptId,
    error: candidate.error as string | null,
    clip,
    clipRunId: candidate.clipRunId,
    output,
    takes,
    originalClip,
    originalClipRunId: candidate.originalClipRunId,
    enhancedClip: enhanced && enhancedRef
      ? {
          ref: enhancedRef,
          fps: enhanced.fps as number,
          createdAt: enhanced.createdAt as string,
        }
      : null,
    keyframePromptId: candidate.keyframePromptId,
  };
}

export interface ParseLtxReferenceJobSnapshotOptions {
  /** Owning durable job id when the caller has already read the Run row. */
  expectedRunId?: string;
}

/** Fail-closed parser for the untyped durable job payload boundary. */
export function parseLtxReferenceJobSnapshot(
  value: unknown,
  options: ParseLtxReferenceJobSnapshotOptions = {},
): LtxReferenceJobSnapshot | null {
  const candidate = record(value);
  if (!candidate) return null;
  const keyframe = record(candidate.sourceKeyframe);
  const frozenKeyframe = record(candidate.frozenKeyframe);
  /*
   * Optional on read: every Run recorded before #172 has no end frame at all.
   * `optionalMediaRef` is the file's own helper — it validates shape, type and
   * traversal, which a hand-rolled string check does not.
   */
  const parsedEndKeyframe = candidate.frozenEndKeyframe === undefined
    ? null
    : optionalMediaRef(candidate.frozenEndKeyframe) ?? null;
  /* Optional on read, like the end frame: no Run before this lane has one. A
   * PRESENT-BUT-MALFORMED slice rejects the snapshot rather than parsing as
   * absent, which is why the `undefined` case is checked separately below. */
  const parsedAudioSlice = candidate.audioSlice === undefined
    ? null
    : optionalAudioSlice(candidate.audioSlice);
  if (parsedAudioSlice === undefined) return null;
  /* Optional on read: no bridge Run admitted before it existed carries one. It
   * names where the end frame came from, so it never stands without one. */
  const parsedBridgeEndSource = candidate.bridgeEndSource === undefined
    ? null
    : optionalBridgeEndSource(candidate.bridgeEndSource);
  if (parsedBridgeEndSource === undefined) return null;
  if (parsedBridgeEndSource && !parsedEndKeyframe) return null;
  const keyframeIdentity = record(candidate.sourceKeyframeIdentity);
  const sourceAuthority = candidate.sourceAuthority === undefined
    ? null
    : parseSourceAuthority(candidate.sourceAuthority);
  const admissionState = parseAdmissionState(candidate.admissionState);
  const timeline = record(candidate.timeline);
  const version = candidate.version;
  if (
    (version !== LTX_REFERENCE_LEGACY_SNAPSHOT_VERSION
      && version !== LTX_REFERENCE_SNAPSHOT_VERSION)
    || typeof candidate.rawPrompt !== "string"
    || validatePromptText(candidate.rawPrompt, "executable") !== null
    || (candidate.msrReferenceNames !== undefined
      && (!Array.isArray(candidate.msrReferenceNames)
        || candidate.msrReferenceNames.some((v: unknown) => typeof v !== "string" || !v)))
    || (candidate.composedPrompt !== undefined
      && (typeof candidate.composedPrompt !== "string"
        || validatePromptText(candidate.composedPrompt, "executable") !== null))
    || typeof candidate.seed !== "number"
    || !Number.isInteger(candidate.seed)
    || candidate.seed < 0
    || candidate.seed > 2_147_483_647
    || !safeOutputPrefix(candidate.outputPrefix)
    || candidate.method !== "motion"
    || !keyframe
    || typeof keyframe.filename !== "string"
    || typeof keyframe.subfolder !== "string"
    || (keyframe.type !== "input" && keyframe.type !== "output")
    || badRef(keyframe)
    || !frozenKeyframe
    || typeof frozenKeyframe.filename !== "string"
    || typeof frozenKeyframe.subfolder !== "string"
    || frozenKeyframe.type !== "input"
    || badRef(frozenKeyframe)
    || !keyframeIdentity
    || typeof keyframeIdentity.sha256 !== "string"
    || !/^[a-f0-9]{64}$/.test(keyframeIdentity.sha256)
    || !Number.isSafeInteger(keyframeIdentity.byteLength)
    || (keyframeIdentity.byteLength as number) <= 0
    || (candidate.sourceAuthority !== undefined && !sourceAuthority)
    || !admissionState
    || (candidate.motionEngine !== null
      && candidate.motionEngine !== "wan"
      && candidate.motionEngine !== "ltx")
    || !timeline
    || ![timeline.width, timeline.height, timeline.fps, timeline.requestedDurationSeconds]
      .every((part) => typeof part === "number" && Number.isFinite(part) && part > 0)
  ) {
    return null;
  }

  const rawCraft = record(candidate.craft);
  const craft = rawCraft
    ? {
      ...(typeof rawCraft.keyframeStrength === "number"
        ? { keyframeStrength: rawCraft.keyframeStrength }
        : {}),
      ...(typeof rawCraft.inputCompression === "number"
        ? { inputCompression: rawCraft.inputCompression }
        : {}),
      // Optional on read, like its two siblings. A key added to a hashed
      // snapshot within a version MUST be optional here or every Run recorded
      // before it existed stops decoding and holds the queue forever.
      ...(typeof rawCraft.speed === "number" ? { speed: rawCraft.speed } : {}),
    }
    : null;

  const common = {
    rawPrompt: candidate.rawPrompt as string,
    ...(Array.isArray(candidate.msrReferenceNames)
      ? { msrReferenceNames: candidate.msrReferenceNames.map(String) }
      : {}),
    ...(typeof candidate.composedPrompt === "string"
      ? { composedPrompt: candidate.composedPrompt }
      : {}),
    seed: candidate.seed as number,
    ...(directorSeedOf(candidate.directorSeed, candidate.seed) ? { directorSeed: directorSeedOf(candidate.directorSeed, candidate.seed)! } : {}),
    sourceKeyframe: {
      filename: keyframe.filename,
      subfolder: keyframe.subfolder,
      type: keyframe.type as "input" | "output",
    },
    frozenKeyframe: {
      filename: frozenKeyframe.filename,
      subfolder: frozenKeyframe.subfolder,
      type: "input",
    },
    /*
     * Carried through the parse ONLY when the stored row has it. An absent end
     * frame is the ordinary case — every lane but the bridge, and every Run
     * recorded before #172 — and must parse cleanly rather than fail.
     */
    ...(parsedEndKeyframe ? { frozenEndKeyframe: parsedEndKeyframe } : {}),
    ...(parsedBridgeEndSource ? { bridgeEndSource: parsedBridgeEndSource } : {}),
    ...(parsedAudioSlice ? { audioSlice: parsedAudioSlice } : {}),
    sourceKeyframeIdentity: {
      sha256: keyframeIdentity.sha256,
      byteLength: keyframeIdentity.byteLength as number,
    },
    ...(sourceAuthority ? { sourceAuthority } : {}),
    admissionState,
    // Absent on rows admitted before the negative slot was bound. Those Runs
    // genuinely submitted an empty negative, so absent legitimately means "".
    ...(typeof candidate.negativePrompt === "string"
      ? { negativePrompt: candidate.negativePrompt }
      : {}),
    ...(craft ? { craft } : {}),
    outputPrefix: candidate.outputPrefix as string,
    method: candidate.method as ShotMethod,
    motionEngine: candidate.motionEngine as Shot["motionEngine"],
    timeline: {
      width: timeline.width as number,
      height: timeline.height as number,
      fps: timeline.fps as number,
      requestedDurationSeconds: timeline.requestedDurationSeconds as number,
      ...(typeof timeline.targetPixels === "number"
        ? { targetPixels: timeline.targetPixels }
        : {}),
    },
  };

  if (version === LTX_REFERENCE_LEGACY_SNAPSHOT_VERSION) {
    if (Object.hasOwn(candidate, "msrInputs") || sourceAuthority?.kind === "shot-reference-sheet") return null;
    return {
      version: LTX_REFERENCE_LEGACY_SNAPSHOT_VERSION,
      ...common,
    };
  }

  const v3Keys = [
    "version",
    "rawPrompt",
    "seed",
    "sourceKeyframe",
    "frozenKeyframe",
    "sourceKeyframeIdentity",
    "admissionState",
    "outputPrefix",
    "method",
    "motionEngine",
    "timeline",
    "intent",
  ];
  /**
   * Exact-key matching, deliberately: an unrecognised key means a writer this
   * parser does not understand, and admitting it would let unreviewed state into
   * a Run. The optional keys below may each be present or absent; every
   * required key must be present and nothing unlisted may appear, rather than
   * loosening the check to a subset test.
   */
  /*
   * ADD NEW OPTIONAL KEYS HERE, not just to the interface. `msrReferenceNames`
   * was declared, written by the builder and read by the receipt, and every one
   * of those was correct -- but the snapshot still failed to parse with "unsafe
   * or unsupported durable inputs", because this list did not name it and
   * exact-key matching then rejected the whole object. The guard was right; the
   * omission was mine.
   */
  const OPTIONAL_V3_KEYS = [
    /* r11: the seed of an authorized Director proposal (a new variation's own); parsed only when it equals `seed`. */
    "directorSeed",
    "sourceAuthority",
    "negativePrompt",
    "craft",
    "composedPrompt",
    "msrReferenceNames",
    "msrInputs",
    /*
     * The bridge's closing frame (#172). ADDING THE KEY TO THE TYPE AND THE
     * PARSE IS NOT ENOUGH — this list is what exact-key matching accepts, and a
     * snapshot carrying a key absent from it is rejected WHOLE, with a message
     * ("unsafe or unsupported durable inputs") that names nothing. Exactly the
     * omission the comment above records, made again by the same route: I added
     * the field in three places and not in the one that decides.
     */
    "frozenEndKeyframe",
    /*
     * The audio lane's frozen song slice. ONE key holding three fields (chosen
     * while the check below was still a powerset), so this list keeps being
     * the single thing to remember, which is what the two comments above are
     * both about.
     */
    "audioSlice",
    /*
     * Which shot the bridge's end frame came from, and that shot's live
     * keyframe at admission, so a retaken landing still stales the take. One
     * key holding both; `tests/ltx-reference-snapshot.test.mjs` round-trips
     * it, which is what fails when this line is missing.
     */
    "bridgeEndSource",
  ];
  /*
   * EXACT KEYS, CHECKED IN ONE PASS. This enumerated the powerset of
   * OPTIONAL_V3_KEYS and compared each against the snapshot's keys: 2^n sorted
   * comparisons on every parse, about nine parses per settlement tick, and a
   * cap on n kept only for that cost. The two-sided test below accepts exactly
   * the same objects -- every required key present, every other key a listed
   * optional one; the lists are disjoint and an object's keys are unique, so
   * "required plus some subset of optional" is precisely that -- and costs one
   * pass. It is not the loosened subset test the comment above refuses: a
   * missing required key and an unlisted key are both still refused.
   */
  const knownV3Keys = new Set([...v3Keys, ...OPTIONAL_V3_KEYS]);
  const accepted = v3Keys.every((key) => Object.hasOwn(candidate, key))
    && Object.keys(candidate).every((key) => knownV3Keys.has(key));
  if (!accepted) return null;
  const intent = record(candidate.intent);
  const rawRunEvidence = intent?.runEvidence;
  const rawRun = record(record(rawRunEvidence)?.currentInputs)?.run;
  const nestedRunId = record(rawRun)?.runId;
  if (
    !intent
    || !hasExactKeys(intent, ["runEvidence"])
    || typeof nestedRunId !== "string"
    || (options.expectedRunId !== undefined && options.expectedRunId !== nestedRunId)
  ) return null;
  const runEvidence = parseDurableLtxReferenceQueueIntentEvidence(rawRunEvidence, {
    expectedCurrentRunId: options.expectedRunId ?? nestedRunId,
  });
  if (!runEvidence) return null;
  const referenceOnly = runEvidence.recipeIdentity.workflowPackageRevisionId
    === LTX25_INGREDIENTS_REFERENCE_ONLY_PACKAGE_REVISION;
  if (referenceOnly !== (sourceAuthority?.kind === "shot-reference-sheet")) return null;
  if (referenceOnly && ["composedPrompt", "craft", "msrReferenceNames", "msrInputs"]
    .some(key => Object.hasOwn(candidate, key))) return null;
  const hasMsrInputs = Object.hasOwn(candidate, "msrInputs");
  const msrInputs = hasMsrInputs ? parseLtxMsrInputs(candidate.msrInputs, nestedRunId) : null;
  if (hasMsrInputs !== Object.hasOwn(runEvidence.currentInputs, "msrInputs")
    || (hasMsrInputs && (!msrInputs
      || stableJsonSha256(msrInputs) !== stableJsonSha256(runEvidence.currentInputs.msrInputs)
      || common.msrReferenceNames?.length !== msrInputs.subjects.length
      || msrInputs.subjects.some((subject, index) => common.msrReferenceNames?.[index] !== subject.frozen.filename)))) return null;
  const bindings = runEvidence.currentInputs.bindings;
  const artifact = runEvidence.currentInputs.frozenReferenceImage;
  const run = runEvidence.currentInputs.run;
  if (
    // `prompt` is the AUTHORED text on both sides; `composedPrompt` is what the
    // graph receives. They are checked separately and must agree exactly,
    // including on absence — a snapshot claiming a composed prompt its own Run
    // evidence does not carry would submit text the receipt cannot reconstruct.
    bindings.prompt !== common.rawPrompt
    || bindings.composedPrompt !== common.composedPrompt
    || bindings.seed !== common.seed
    || bindings.referenceImage !== refLocator(common.frozenKeyframe)
    || bindings.outputPrefix !== common.outputPrefix
    || artifact.locator !== bindings.referenceImage
    || artifact.sha256 !== common.sourceKeyframeIdentity.sha256
    || artifact.byteLength !== common.sourceKeyframeIdentity.byteLength
    || runEvidence.promptAuthorship.projectId !== run.projectId
    || runEvidence.promptAuthorship.shotId !== run.shotId
  ) return null;
  return {
    version: LTX_REFERENCE_SNAPSHOT_VERSION,
    ...common,
    ...(msrInputs ? { msrInputs } : {}),
    intent: { runEvidence },
  };
}

export function ltxReferenceSourceIdentityMatches(
  snapshot: LtxReferenceJobSnapshot,
  observed: LtxReferenceSourceIdentity,
): boolean {
  return (
    observed.sha256 === snapshot.sourceKeyframeIdentity.sha256
    && observed.byteLength === snapshot.sourceKeyframeIdentity.byteLength
  );
}

function sameRef(left: ComfyRef | null, right: ComfyRef): boolean {
  return (
    left?.filename === right.filename
    && left.subfolder === right.subfolder
    && left.type === right.type
  );
}

/** Every field whose enqueue-time meaning must still match before execution/adoption. */
export function ltxReferenceSnapshotDivergence(
  snapshot: LtxReferenceJobSnapshot,
  /**
   * `shots` is optional and every existing caller already passes a full Project,
   * so they supply it for free. It is needed only for continuation shots, whose
   * drift anchor is the predecessor's clip rather than anything on this shot.
   */
  project: Pick<Project, "id" | "slug"> & { shots?: readonly Shot[] },
  shot: Pick<
    Shot,
    | "id"
    | "label"
    | "prompt"
    | "motionPrompt"
    | "seed"
    | "motionSeed"
    | "keyframe"
    | "ingredientsReferenceSheet"
    | "method"
    | "motionEngine"
    | "width"
    | "height"
    | "fps"
    | "durationSeconds"
    | "promptAuthorship"
  > & { readonly film?: unknown },
  /**
   * The adapter registry's state for a SHA-256 now. Read only for a Run admitted with a trained adapter; the default
   * reads the registry (a sync read), and a test passes its own.
   */
  adapterState: (sha256: string) => AdapterState | null = registryAdapterState,
): string[] {
  const changed: string[] = [];
  if (resolvedLtxMotionPrompt(shot) !== snapshot.rawPrompt) changed.push("raw prompt");
  if (motionSeedOf(shot) !== snapshot.seed && snapshot.directorSeed?.seed !== snapshot.seed) changed.push("seed");
  // Which artifact must still match depends on what conditioned the Run. For a
  // continuation shot the handoff frame is re-extracted every attempt, so its
  // ref is expected to differ; the stable fact is the predecessor's clip.
  const handoff =
    snapshot.sourceAuthority?.kind === "previous-final-frame" ? snapshot.sourceAuthority : null;
  if (snapshot.sourceAuthority?.kind === "shot-reference-sheet") {
    const sheet = shot.ingredientsReferenceSheet;
    if (!sheet || !sameRef(sheet.ref, snapshot.sourceKeyframe)) changed.push("source reference sheet");
    if (!sheet || sheet.sha256 !== snapshot.sourceKeyframeIdentity.sha256
      || sheet.byteLength !== snapshot.sourceKeyframeIdentity.byteLength) changed.push("reference sheet identity");
  } else if (handoff) {
    // Without the project's shots this cannot be checked. Reporting drift here
    // would be reporting "I was not given the means to look", which is how the
    // first version of this made every continuation Run fail admission.
    if (project.shots) {
      const prev = project.shots.find((candidate) => candidate.id === handoff.prevShotId);
      if (!sameRef(prev?.clip ?? null, handoff.prevClip)) {
        changed.push("previous shot clip");
      }
    }
  } else if (!sameRef(shot.keyframe, snapshot.sourceKeyframe)) {
    changed.push("source keyframe");
  }
  /*
   * THE LANDING, for a bridge. Its end frame is a frozen copy, so the take
   * still renders what it was told to; what can move is the successor's own
   * keyframe, and a take ending on a picture the next shot no longer opens on
   * is the one failure a bridge exists to prevent. Like the handoff above,
   * checked only when the caller can look: without the shots it is
   * unverifiable, not drifted.
   */
  const landing = snapshot.bridgeEndSource;
  if (landing && project.shots) {
    const successor = project.shots.find((candidate) => candidate.id === landing.shotId);
    if (!sameRef(successor?.keyframe ?? null, landing.keyframe)) changed.push("bridge end keyframe");
  }
  if (ltxReferenceOutputPrefix(project, shot) !== snapshot.outputPrefix) {
    changed.push("output prefix");
  }
  if (shot.method !== snapshot.method) changed.push("method");
  if ((shot.motionEngine ?? null) !== snapshot.motionEngine) changed.push("motion engine");
  if (shot.width !== snapshot.timeline.width) changed.push("timeline width");
  if (shot.height !== snapshot.timeline.height) changed.push("timeline height");
  if (shot.fps !== snapshot.timeline.fps) changed.push("timeline fps");
  if (shotClipRequestSeconds(shot) !== snapshot.timeline.requestedDurationSeconds) {
    changed.push("timeline duration");
  }
  if (snapshot.version === LTX_REFERENCE_SNAPSHOT_VERSION) {
    const evidence = snapshot.intent.runEvidence;
    if (
      evidence.currentInputs.run.projectId !== project.id
      || evidence.currentInputs.run.shotId !== shot.id
    ) {
      changed.push("Run ownership");
    }
    // Authorship is no longer VOIDED by the presence of a motion prompt.
    //
    // It used to read `motionPrompt ? null : promptAuthorship`, which meant a
    // separated-stage shot could never carry guided authorship — so the guided
    // panel was hidden on exactly the shots that came from a storyboard, and the
    // camera grammar was unreachable where it matters most. Acceptance now writes
    // back to whichever field the lane submits, so authorship describes that
    // field either way.
    const currentAuthorship = shot.promptAuthorship ?? null;
    if (
      (evidence.promptAuthorship.kind === "exact" && currentAuthorship !== null)
      || (
        evidence.promptAuthorship.kind === "guided"
        && stableJsonSha256(currentAuthorship)
          !== stableJsonSha256(evidence.promptAuthorship.acceptance)
      )
    ) {
      changed.push("prompt authorship");
    }
    /*
     * THE TRAINED ADAPTER (2026-11-20, #181 Phase 9). A Run admitted with an adapter renders those bytes, and its words
     * name the person by that adapter's trigger. So the shot must still record the SAME adapter for its words (a board
     * refresh to another adapter, or to none, is a change of adapter), and the registry must still hold it
     * `available`: a retired or revoked adapter renders no new take, and a queued Run on one is stale, not rendered.
     */
    const admitted = evidence.currentInputs.adapter;
    if (admitted) {
      const recorded: FilmShotAdapterV1 | null = filmShotRecordedAdapter(shot as { readonly film?: { readonly draftInstructions?: { readonly adapter?: FilmShotAdapterV1 } } | null });
      if (!recorded || recorded.sha256 !== admitted.sha256 || recorded.strength !== admitted.strength || recorded.trigger !== admitted.trigger) {
        changed.push("trained adapter");
      } else {
        const state = adapterState(admitted.sha256);
        if (state !== "available") changed.push(`trained adapter (${state ?? "no longer registered"})`);
      }
    }
  }
  return changed;
}

/** Admission-only comparison includes the prior take state the Run must preserve. */
export function ltxReferenceAdmissionDivergence(
  snapshot: LtxReferenceJobSnapshot,
  project: Project,
  shot: Shot,
): string[] {
  const changed = ltxReferenceSnapshotDivergence(snapshot, project, shot);
  if (snapshot.msrInputs) {
    // Freeze awaits file IO before the store's admission CAS. Re-check the
    // selected cast here, under that lock, so an intervening edit cannot claim
    // a different cast with these bytes. Execution deliberately never does this:
    // an admitted Run owns its frozen subjects, independent of later edits.
    const current = msrCastReferences(project, shot);
    const admitted = snapshot.msrInputs.subjects;
    if (current.length !== admitted.length || current.some((entry, index) => {
      const subject = admitted[index];
      /*
       * Against the artifact this slot actually binds (2026-09-15): the frozen
       * motion reference when the cast snapshot carries one, else the Source
       * Artifact. Comparing a bound motion reference against the source's
       * digest made every composed Run read as an intervening edit.
       */
      const source = entry.descriptor?.sourceArtifact;
      const bound = entry.motionReference
        ? { sha256: entry.motionReference.sha256, byteLength: entry.motionReference.byteLength }
        : source != null
          ? { sha256: source.artifactSha256, byteLength: source.byteLength }
          : null;
      return entry.characterId !== subject.characterId
        || !sameRef(entry.ref, subject.source)
        || (bound != null && (bound.sha256 !== subject.identity.sha256
          || bound.byteLength !== subject.identity.byteLength));
    })) changed.push("MSR cast sources");
  }
  if (
    JSON.stringify(ltxReferenceAdmissionState(shot))
    !== JSON.stringify(snapshot.admissionState)
  ) {
    changed.push("preserved take state");
  }
  /*
   * The line is read and composed before the store's admission CAS, like the
   * MSR subjects above, so a line changed or removed in between must not be
   * claimed with the old track. Execution does not re-check: an admitted Run
   * owns the line it froze.
   */
  const admittedLine = snapshot.audioSlice?.line ?? null;
  const liveLine = shot.voiceLine ?? null;
  if (snapshot.audioSlice && (admittedLine || liveLine)) {
    if (!admittedLine || !liveLine
      || admittedLine.voiceId !== liveLine.voiceId
      || admittedLine.offsetSeconds !== liveLine.offsetSeconds) {
      changed.push("the shot's line");
    }
  }
  return changed;
}

/** A snapshot's Director seed, only when well formed and equal to the snapshot's own seed (r11). */
function directorSeedOf(value: unknown, seed: unknown): { readonly choice: "reproduce" | "variation"; readonly seed: number } | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  return (row.choice === "reproduce" || row.choice === "variation") && Number.isInteger(row.seed) && row.seed === seed ? { choice: row.choice, seed: row.seed as number } : null;
}
