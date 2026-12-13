import { isStillEngine } from "./still-engine";
import { parseTimelineEdit, timelineEditMatchesTake } from "./timeline-edit";
import { voiceLineShapeError } from "./voice-line";
/**
 * Boundary validation shared by the API routes. Client-safe (no `server-only`).
 * Guards against values that would otherwise reach ComfyUI and produce cryptic
 * node errors, plus basic path-traversal defense for proxied media.
 */
import {
  LTX_RENDER_BUDGET_IDS,
  isLtxRenderBudgetId,
} from "./ltx-render-budget";
import { isLtxModelWeights, isLtxPackageId, LTX_MODEL_WEIGHTS } from "@/lib/comfy/ltx-package-selection";
import { PROJECT_BRIEF_MAX_CHARS, PROJECT_TREATMENT_MAX_CHARS, type CreateProjectInput, type ProjectPatch, type ShotPatch } from "./contracts";
import type { RenderStatus } from "./types";
import {
  MOTION_POLISH_RECIPE,
  isReceiptedMotionPolishPreview,
} from "./motion-polish-contract";
import { PROMPT_TEXT_MAX_LENGTH, validatePromptText } from "./prompt-text";
import { styleCatalogEntry } from "./style-catalog";
import { filmLibraryPicksShapeError } from "./planning/film-library";
const RENDER_QUALITY_TIERS = new Set(["turbo", "draft", "balanced", "high", "max"]);

import {
  ASPECTS,
  CAMERA_MOVES,
  MAX_SHOT_SECONDS,
  MAX_VIDEO_SECONDS,
  NEGATIVE_PRESETS,
  OFFERED_ASPECT_IDS,
  isOfferedAspect,
} from "./presets";

export const MAX_SEED = 2_147_483_647;
const ENERGIES = new Set(["low", "medium", "high", "peak"]);
const MODES = new Set(["t2v", "i2v"]);
const METHODS = new Set(["motion", "lipsync"]);

function badDim(n: number | undefined): boolean {
  return n !== undefined && (!Number.isInteger(n) || n <= 0 || n % 32 !== 0);
}
function badFps(n: number | undefined): boolean {
  return n !== undefined && (!Number.isInteger(n) || n < 1 || n > 60);
}
function badDuration(n: number | undefined): boolean {
  // Fractional seconds are valid: the scene-planner slices audio into
  // non-integer shot lengths (e.g. 7.5s) and the renderer handles them. The old
  // Number.isInteger rule rejected those with a misleading "1 and 10" error.
  //
  // Bounded by MAX_SHOT_SECONDS, not MAX_SCENE_SECONDS: the 10s scene cap is an
  // editorial planning preference from the WAN era, and using it here silently
  // governed what a producer could render. This gate REJECTS with a message
  // naming the bound — it is the one place a take length is refused, now that
  // ltx25TakeSeconds no longer clamps behind the producer's back.
  return n !== undefined && (!Number.isFinite(n) || n < 1 || n > MAX_SHOT_SECONDS);
}
function badSeed(n: number | undefined): boolean {
  return n !== undefined && (!Number.isInteger(n) || n < 0 || n > MAX_SEED);
}
function badRunId(value: unknown): boolean {
  return (
    value !== undefined &&
    value !== null &&
    (typeof value !== "string" || !value.trim() || value.length > 200)
  );
}

/** True if a path segment tries to escape its directory. */
export function hasTraversal(p: string): boolean {
  return (
    p.includes("..") ||
    p.startsWith("/") ||
    p.startsWith("\\") ||
    /^[a-zA-Z]:/.test(p)
  );
}

/** Drop empty/./.. segments so a subfolder can't escape ComfyUI's io dir. */
export function sanitizeSubfolder(subfolder: string): string {
  return subfolder
    .split(/[\\/]+/)
    .filter((seg) => seg && seg !== ".." && seg !== ".")
    .join("/");
}

/** Reduce a filename to its basename (no directory components). */
export function baseName(filename: string): string {
  const parts = filename.split(/[\\/]+/);
  return parts[parts.length - 1] || filename;
}

const STAGES = new Set([
  "idle",
  "keyframe",
  "keyframe_ready",
  "clip",
  "done",
  "failed",
]);

/**
 * Terminal decision for a polled reference/media render (character views, looks,
 * locations). Keeps a render from polling forever: "completed but the output ref
 * is invalid" and "lost" are both terminal, not pending.
 *
 * "lost" = ComfyUI returned unknown for a prompt it already accepted (queuePrompt
 * succeeded). A queued prompt reports "queued"/"rendering" even deep in the
 * queue, so a later "unknown" means the job is gone (ComfyUI restarted / history
 * cleared) — it will never finish, so give up instead of re-polling.
 */
export type RenderOutcome = "ok" | "invalid" | "failed" | "lost" | "pending";
export function renderOutcome(status: Pick<RenderStatus, "phase" | "output">): RenderOutcome {
  if (status.phase === "completed") return badRef(status.output) ? "invalid" : "ok";
  if (status.phase === "failed") return "failed";
  if (status.phase === "unknown") return "lost";
  return "pending"; // queued | rendering
}

/** A ComfyRef whose filename/subfolder could escape ComfyUI's io dirs. */
export function badRef(ref: unknown): boolean {
  if (ref === null || ref === undefined) return false;
  if (typeof ref !== "object") return true;
  const r = ref as { filename?: unknown; subfolder?: unknown };
  if (typeof r.filename !== "string" || !r.filename) return true;
  const sub = typeof r.subfolder === "string" ? r.subfolder : "";
  return hasTraversal(r.filename) || hasTraversal(sub);
}

/** Validate the small public shot-creation shape before any field is dereferenced. */
export function validateAddShotInput(input: unknown): string | null {
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    return "Shot input must be an object.";
  }
  const candidate = input as Record<string, unknown>;
  /*
   * The clip prompt is bounded by the SAME limit the Shot PATCH applies
   * (`PROMPT_TEXT_MAX_LENGTH`, #151). A creation cap of 2,000 beside an edit
   * cap of 8,000 refused at creation what the next edit accepts.
   */
  for (const [field, limit] of [["label", 200], ["section", 500], ["motionPrompt", PROMPT_TEXT_MAX_LENGTH]] as const) {
    const value = candidate[field];
    if (value === undefined) continue;
    const textError = validatePromptText(value, "draft");
    if (textError) return `${field}: ${textError}`;
    if ((value as string).length > limit) {
      return `${field} must be at most ${limit} characters.`;
    }
  }
  if (candidate.energy !== undefined && !ENERGIES.has(candidate.energy as string)) {
    return "Invalid energy value.";
  }
  if (
    candidate.sceneNumber !== undefined
    && (
      typeof candidate.sceneNumber !== "number"
      || !Number.isInteger(candidate.sceneNumber)
      || candidate.sceneNumber < 0
      || candidate.sceneNumber > 999
    )
  ) {
    return "sceneNumber must be a non-negative integer.";
  }
  const promptError = validatePromptText(candidate.prompt ?? "", "draft");
  if (promptError) return promptError;
  // Geometry and take length, by the SAME rules PATCH uses.
  //
  // These went unvalidated because `addShot` ignored them and took the project
  // defaults instead — so a caller could send durationSeconds: 6, receive 201,
  // and get an 8-second shot. Accepting a field and silently substituting
  // another value is worse than rejecting it: the 201 reads as confirmation.
  // Now they are validated here and honoured there.
  if (badDim(candidate.width as number | undefined)) {
    return "Width must be a positive multiple of 32.";
  }
  if (badDim(candidate.height as number | undefined)) {
    return "Height must be a positive multiple of 32.";
  }
  if (
    candidate.ltxPackageId !== undefined
    && candidate.ltxPackageId !== null
    && !isLtxPackageId(candidate.ltxPackageId)
  ) {
    return `Unknown render package "${String(candidate.ltxPackageId)}". A new pin must name a package that exists.`;
  }
  if (badFps(candidate.fps as number | undefined)) {
    return "FPS must be an integer between 1 and 60.";
  }
  if (badDuration(candidate.durationSeconds as number | undefined)) {
    return `Shot length must be between 1 and ${MAX_SHOT_SECONDS} seconds.`;
  }
  return null;
}

/**
 * THE VIDEO-ONLY SWITCH IS RETIRED (owner decision A, 2026-11-23). `Shot.ltxAudio` and `Project.ltxAudioDefault` were
 * validated, persisted and hashed into keyframe snapshots, and no compiler ever read them (LTX_2_5_REFERENCE §3b): a
 * setting that changed no render. Decision A keeps every clip's generated sound and moves the choice of whether it
 * belongs in the film to the cut, where a clip's sound is its A1 item's gain. So a new value of either field is refused
 * in these words, whatever it is; the fields, their stored values and every snapshot that recorded them stay readable.
 */
export const LTX_VIDEO_ONLY_RETIRED = "Video-only is retired: every clip keeps the sound LTX made. Mute a clip's sound in the cut, on A1.";

/** Validate a shot patch before it is stored. Returns an error string or null. */
export function validateShotPatch(patch: ShotPatch): string | null {
  if (patch.conditionedReferenceView !== undefined
    && patch.conditionedReferenceView !== "source"
    && patch.conditionedReferenceView !== "body") {
    return "conditionedReferenceView must be 'source' or 'body'.";
  }
  for (const [field, limit] of [
    ["label", 200],
    ["section", 500],
    ["negativeOverride", PROMPT_TEXT_MAX_LENGTH],
  ] as const) {
    const value = patch[field];
    if (value === undefined) continue;
    const textError = validatePromptText(value, "draft");
    if (textError) return `${field}: ${textError}`;
    if ((value as string).length > limit) return `${field} must be at most ${limit} characters.`;
  }
  if (patch.prompt !== undefined) {
    const promptError = validatePromptText(patch.prompt, "draft");
    if (promptError) return promptError;
  }
  if (patch.motionPrompt !== undefined && patch.motionPrompt !== null) {
    const promptError = validatePromptText(patch.motionPrompt, "draft");
    if (promptError) return `motionPrompt: ${promptError}`;
  }
  if (patch.energy !== undefined && !ENERGIES.has(patch.energy))
    return "Invalid energy value.";
  if (patch.mode !== undefined && !MODES.has(patch.mode))
    return "Invalid mode value.";
  if (patch.method !== undefined && !METHODS.has(patch.method))
    return "Invalid method value.";
  /*
   * `lipsync` is READABLE but no longer WRITABLE (2026-08-21).
   *
   * `METHODS` keeps the member because it is hashed into both keyframe
   * snapshots and a producer's stored Shot must still parse. But the lane it
   * names ran on WAN 2.2 S2V, deleted in ab87ed5, and admission refuses it at
   * `render-stage-server.ts:373` and `render-job-server.ts:3022`. Accepting the
   * patch therefore minted a shot that could never render, and the producer only
   * found out at render time.
   *
   * Found by probing this API on 2026-08-21: the PATCH returned 200. Same defect
   * class as the pose button deleted the same week - a control whose only effect
   * was to make a Shot un-renderable.
   */
  if (patch.method === "lipsync") {
    return "Lip-sync rendered on WAN S2V, which was deleted. Existing lip-sync shots stay readable, but a shot cannot be set to it: use motion.";
  }
  for (const field of ["useProjectNegative", "promptEnhance"] as const) {
    if (patch[field] !== undefined && typeof patch[field] !== "boolean") {
      return `${field} must be a boolean.`;
    }
  }
  if (
    patch.cameraMove !== undefined &&
    (typeof patch.cameraMove !== "string" || !CAMERA_MOVES.some((move) => move.id === patch.cameraMove))
  )
    return "Invalid cameraMove value.";
  /* Retired 2026-11-23 (owner decision A): refused whatever its value, never stored or silently dropped. */
  if (patch.ltxAudio !== undefined) return LTX_VIDEO_ONLY_RETIRED;
  if (patch.keepAmbience !== undefined && typeof patch.keepAmbience !== "boolean")
    return "keepAmbience must be a boolean.";
  if (patch.voiceLine !== undefined) {
    const lineError = voiceLineShapeError(patch.voiceLine);
    if (lineError) return lineError;
  }
  // "wan" stopped being accepted on 2026-08-19: its templates were deleted in
  // ab87ed5 and its selector removed from the Shot panel. A PATCH carrying it is
  // now refused rather than stored, so nothing can create a Shot pinned to a lane
  // that cannot render.
  if (
    patch.motionEngine !== undefined &&
    patch.motionEngine !== null &&
    patch.motionEngine !== "ltx"
  )
    return "motionEngine must be 'ltx' or null.";
  if (patch.stage !== undefined && !STAGES.has(patch.stage))
    return "Invalid pipeline stage.";
  // sceneNumber: a scene index (positive int), or null/0 to Ungroup. Guards a move-to-scene.
  if (
    patch.sceneNumber !== undefined &&
    patch.sceneNumber !== null &&
    (!Number.isInteger(patch.sceneNumber) || patch.sceneNumber < 0 || patch.sceneNumber > 999)
  )
    return "sceneNumber must be a non-negative integer (or null to ungroup).";
  if (badDim(patch.width)) return "Width must be a positive multiple of 32.";
  if (badDim(patch.height)) return "Height must be a positive multiple of 32.";
  if (badFps(patch.fps)) return "FPS must be an integer between 1 and 60.";
  if (badDuration(patch.durationSeconds))
    return `Duration must be between 1 and ${MAX_SHOT_SECONDS} seconds.`;
  /*
   * THE SLIP, bounded here only by what is arithmetically sane. The real bound
   * is the rendered clip's own length, and that is not known here — a shot can
   * be slipped before it has a take, and its take can be replaced afterwards by
   * one of a different length. So the export clamps against the media it
   * actually has, and this refuses only what could never be meant: a negative
   * in-point, or one past the longest take this studio can produce.
   */
  if (
    patch.clipStartSeconds !== undefined &&
    patch.clipStartSeconds !== null &&
    (typeof patch.clipStartSeconds !== "number" ||
      !Number.isFinite(patch.clipStartSeconds) ||
      patch.clipStartSeconds < 0 ||
      patch.clipStartSeconds > MAX_SHOT_SECONDS)
  )
    return `The take can be slipped between 0 and ${MAX_SHOT_SECONDS} seconds in (or null for none).`;
  /*
   * A dissolve is capped at four seconds because it is also a HANDLE: the shot
   * renders that much longer, and a handle approaching the take length would
   * double the GPU cost of the shot to buy a transition nobody asked for.
   */
  if (
    patch.transitionInSeconds !== undefined &&
    patch.transitionInSeconds !== null &&
    (typeof patch.transitionInSeconds !== "number" ||
      !Number.isFinite(patch.transitionInSeconds) ||
      patch.transitionInSeconds < 0 ||
      patch.transitionInSeconds > 4)
  )
    return "A soft cut must be between 0 and 4 seconds (or null for a hard cut).";
  /*
   * The speed knob is a DIVISOR: the graph computes `fps / speed`, so zero would
   * divide by zero and a negative would invert the conditioning rate. Above 1.0
   * asks the model for faster-than-real-time, which the Slow Motion Control
   * adapter was not trained for and which nothing here has rendered.
   */
  if (
    patch.ltxSpeed !== undefined &&
    patch.ltxSpeed !== null &&
    (typeof patch.ltxSpeed !== "number" ||
      !Number.isFinite(patch.ltxSpeed) ||
      patch.ltxSpeed <= 0 ||
      patch.ltxSpeed > 1)
  )
    return "Motion speed must be greater than 0 and at most 1 (1.0 real time, 0.2 five times slow).";
  if (badSeed(patch.seed)) return "Seed must be between 0 and 2147483647.";
  if (patch.motionSeed !== null && badSeed(patch.motionSeed)) return "Motion seed must be between 0 and 2147483647.";
  if (badSeed(patch.refineSeed))
    return "Refine seed must be between 0 and 2147483647.";
  // Media refs are used to build filesystem paths (promoteToInput) and proxy
  // URLs, so guard every one against path traversal.
  if (badRef(patch.referenceImage)) return "Invalid reference image path.";
  if (badRef(patch.keyframe)) return "Invalid keyframe path.";
  if (patch.ingredientsReferenceSheet != null) {
    const sheet = patch.ingredientsReferenceSheet;
    const validImageRef = (value: unknown): boolean => {
      if (!value || typeof value !== "object" || badRef(value)) return false;
      const image = value as Record<string, unknown>;
      return (image.type === "input" || image.type === "output")
        && typeof image.subfolder === "string";
    };
    if (sheet.version !== 1 || !validImageRef(sheet.ref)
      || typeof sheet.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(sheet.sha256)
      || !Number.isSafeInteger(sheet.byteLength) || sheet.byteLength <= 0
      || !Number.isSafeInteger(sheet.width) || sheet.width <= 0 || sheet.width % 32 !== 0
      || !Number.isSafeInteger(sheet.height) || sheet.height <= 0 || sheet.height % 32 !== 0
      || sheet.width * sheet.height > 80_000_000) return "Invalid reference sheet identity or canvas.";
    // 3 -> 6 on 2026-09-18 with the composer's second row: two characters need a
    // face and a body each. Widening a stored shape only makes previously valid
    // records valid, so no existing sheet changes meaning.
    if (sheet.panels !== undefined && (!Array.isArray(sheet.panels) || sheet.panels.length < 1
      || sheet.panels.length > 6 || sheet.panels.some(panel => !panel
        || typeof panel.label !== "string" || !panel.label.trim() || panel.label.length > 200
        || !validImageRef(panel.ref) || typeof panel.sha256 !== "string"
        || !/^[a-f0-9]{64}$/.test(panel.sha256)))) return "Invalid reference sheet panels.";
  }
  if (badRunId(patch.keyframeRunId)) return "Invalid keyframe run id.";
  for (const field of ["clipEdit", "originalClipEdit"] as const) {
    if (patch[field] != null && !parseTimelineEdit(patch[field])) return "Invalid timeline edit.";
  }
  if (badRef(patch.clip)) return "Invalid clip path.";
  if (badRunId(patch.clipRunId)) return "Invalid clip run id.";
  if (badRef(patch.originalClip)) return "Invalid original clip path.";
  if (badRunId(patch.originalClipRunId)) return "Invalid original clip run id.";
  if (patch.originalClip === null && patch.originalClipRunId != null) {
    return "An original clip Run id requires original clip bytes.";
  }
  if (badRef(patch.output)) return "Invalid output path.";
  if (badRef(patch.audio)) return "Invalid audio path.";
  if (patch.audioStart != null && (!Number.isFinite(patch.audioStart) || patch.audioStart < 0))
    return "Invalid audio start.";
  if (patch.audioEnd != null && (!Number.isFinite(patch.audioEnd) || patch.audioEnd < 0))
    return "Invalid audio end.";
  if (
    patch.renderQuality !== undefined &&
    patch.renderQuality !== null &&
    !RENDER_QUALITY_TIERS.has(patch.renderQuality)
  )
    return "renderQuality must be one of turbo/draft/balanced/high/max, or null (inherit).";
  if (
    patch.ltxRenderBudgetId !== undefined &&
    patch.ltxRenderBudgetId !== null &&
    !isLtxRenderBudgetId(patch.ltxRenderBudgetId)
  )
    return `ltxRenderBudgetId must be one of ${LTX_RENDER_BUDGET_IDS.join("/")}, or null (inherit).`;
  if (patch.pose !== undefined && patch.pose !== null) {
    const po = patch.pose;
    if (
      typeof po !== "object" ||
      typeof po.imageName !== "string" ||
      !po.imageName ||
      hasTraversal(po.imageName) ||
      typeof po.strength !== "number" ||
      po.strength < 0 ||
      po.strength > 1 ||
      typeof po.joints !== "object"
    )
      return "Invalid shot pose.";
  }
  if (patch.enhancedClip !== undefined && patch.enhancedClip !== null) {
    const ec = patch.enhancedClip;
    if (
      badRef(ec.ref)
      || !Number.isInteger(ec.fps)
      || ec.fps < 8
      || ec.fps > 60
      || typeof ec.createdAt !== "string"
      || !Number.isFinite(Date.parse(ec.createdAt))
    )
      return "Invalid enhanced clip.";
    if (Object.hasOwn(ec, "kind")) {
      if (!isReceiptedMotionPolishPreview(ec)) return "Invalid Motion Polish preview.";
      const sha = /^[a-f0-9]{64}$/;
      const sameRef = (left: typeof ec.ref, right: typeof ec.ref) =>
        left.filename === right.filename
        && left.subfolder === right.subfolder
        && left.type === right.type;
      const binding = ec.source.receiptBinding;
      if (
        ec.recipeRevisionId !== MOTION_POLISH_RECIPE.revisionId
        || badRunId(ec.runId)
        || badRef(ec.source.ref)
        || badRunId(ec.source.runId)
        || !sha.test(ec.source.sha256)
        || !Number.isSafeInteger(ec.source.byteLength)
        || ec.source.byteLength < 0
        || (binding !== null && (
          badRunId(binding.runId)
          || typeof binding.bindingId !== "string"
          || !binding.bindingId
          || binding.artifactId !== `sha256:${ec.source.sha256}`
        ))
        || badRef(ec.output.ref)
        || !sameRef(ec.ref, ec.output.ref)
        || !sha.test(ec.output.sha256)
        || !Number.isSafeInteger(ec.output.byteLength)
        || ec.output.byteLength < 0
        || !Number.isFinite(ec.output.durationSeconds)
        || ec.output.durationSeconds <= 0
        || !Number.isInteger(ec.output.width)
        || ec.output.width <= 0
        || !Number.isInteger(ec.output.height)
        || ec.output.height <= 0
        || ec.output.fps !== ec.fps
        || (ec.output.audioSha256 !== null && !sha.test(ec.output.audioSha256))
      ) return "Invalid Motion Polish preview evidence.";
    }
  }
  if (
    patch.takes !== undefined &&
    (!Array.isArray(patch.takes) ||
      patch.takes.length > 12 ||
      patch.takes.some(
        (t) =>
          !t ||
          badRef(t.clip) ||
          badRunId(t.clipRunId) ||
          (t.clipEdit != null && (!parseTimelineEdit(t.clipEdit) || !timelineEditMatchesTake(t.clipEdit, t.clip, t.clipRunId))) ||
          typeof t.createdAt !== "string",
      ))
  )
    return "Invalid takes history.";
  for (const field of ["ltxProse", "ltxProseSource"] as const) {
    const value = patch[field];
    if (value === undefined || value === null) continue;
    const textError = validatePromptText(value, "draft");
    if (textError) return `${field}: ${textError}`;
  }
  if (
    patch.keyframeSource !== undefined &&
    patch.keyframeSource !== "generated" &&
    patch.keyframeSource !== "handoff" &&
    patch.keyframeSource !== "handoff-reground"
  )
    return "Invalid keyframe source.";
  /*
   * An unknown package pin is refused on the WRITE path, while
   * `resolveLtxPackageId` stays generous on the READ path.
   *
   * That asymmetry is deliberate and is the same rule applied to `handoffSource`
   * and `method`: a stored pin naming a deleted package must still resolve (to
   * the default, as `ltx-package-selection.ts:127` explains), because refusing
   * to render over a stale string is a worse failure. But a NEW pin naming a
   * package that does not exist is a producer asking for a lane they will not
   * get, and silently rendering something else is the failure this repo cares
   * about most.
   *
   * Found by probing this API on 2026-08-21: PATCH `ltxPackageId: "ltx-i2v"` -
   * the deleted 2.3 package - returned 200, stored the string, and would have
   * rendered the default lane with no warning. `validateShotPatch` did not check
   * this field at all.
   */
  if (
    patch.ltxPackageId !== undefined
    && patch.ltxPackageId !== null
    && !isLtxPackageId(patch.ltxPackageId)
  ) {
    return `Unknown render package "${String(patch.ltxPackageId)}". Stored pins still resolve to the default lane, but a new pin must name a package that exists.`;
  }
  if (patch.stillEngine !== undefined && patch.stillEngine !== null && !isStillEngine(patch.stillEngine)) {
    return `Unknown still model "${String(patch.stillEngine)}". Clear it for the default, or choose a model this studio offers.`;
  }
  if (
    patch.boundaryMode !== undefined &&
    patch.boundaryMode !== null &&
    patch.boundaryMode !== "hard-cut" &&
    patch.boundaryMode !== "match-cut" &&
    patch.boundaryMode !== "continue-from-last-frame" &&
    patch.boundaryMode !== "extend-previous-clip"
  )
    return "Invalid shot boundary mode.";
  /*
   * `extend-previous-clip` stays in the union above as a STORED value, and is
   * refused here as a new one (2026-08-21).
   *
   * It was already refused, but in the WORKER at `render-stage-server.ts:164`,
   * which is after the lane has frozen and promoted an input PNG - so the
   * producer paid for a wasted admission to be told no. The Shot panel has shown
   * it as a disabled option for a while; the API had not caught up, and a probe
   * of this endpoint accepted it with a 200.
   */
  if (patch.boundaryMode === "extend-previous-clip") {
    return "True clip extension has no Workflow Package yet, so this cannot be set. Use 'Use previous final frame' for an invisible cut.";
  }
  /*
   * `joinQa` became CLEAR-ONLY on 2026-08-21, when join QA was deleted.
   *
   * The arm here used to validate a full record - pair, ssim, msad, verdict, at
   * - because `commitJoinQa` wrote one. Nothing writes one now, so the only
   * legitimate patch is `null`, which is how a shot reset clears a value stored
   * before the deletion.
   *
   * The FIELD stays on `Shot` and its snapshot parser is untouched. A producer's
   * receipt written while join QA existed still carries its verdict and must
   * still parse under the same parser - readers outlive writers, and that rule
   * is why this is a value narrowing and not a schema change. Nothing here
   * touches `projectKeyframeWorkflowPackageSourceSha256`.
   */
  if (patch.joinQa !== undefined && patch.joinQa !== null) {
    return "Join QA was removed; this field can only be cleared.";
  }
  if (
    patch.castMemberIds !== undefined &&
    (!Array.isArray(patch.castMemberIds) ||
      patch.castMemberIds.length > 24 ||
      patch.castMemberIds.some((id) => typeof id !== "string" || !id || id.length > 100))
  )
    return "Invalid cast member ids.";
  return null;
}

/** Validate a project patch before it is stored. */
export function validateProjectPatch(patch: ProjectPatch): string | null {
  /*
   * READ THROUGH A WIDER RECORD, because this validator serves BOTH paths and
   * they no longer accept the same fields.
   *
   * `mood`, `colorWorld` and `visualRule` left `PROJECT_EDIT_FIELDS` -- they
   * ride inside the keyframe source digest and editing one throws away a
   * settled keyframe -- so `ProjectPatch` no longer has them. `CreateProjectInput`
   * still does, and `validateCreateProjectInput` calls this function, so the
   * text checks must keep running for creation. A patch simply never carries
   * them now: `pickProjectEdit` drops any key not on the list before this runs.
   */
  const text = patch as Record<string, unknown>;
  for (const field of ["mood", "colorWorld", "visualRule", "customNegative"] as const) {
    const value = text[field];
    if (value === undefined) continue;
    const promptTextError = validatePromptText(value, "draft");
    if (promptTextError) return `${field}: ${promptTextError}`;
  }
  if (
    patch.name !== undefined &&
    (typeof patch.name !== "string" || !patch.name.trim() || patch.name.length > 120)
  )
    return "Project name must be 1-120 characters.";
  /*
   * SHAPE only. Whether this particular change is legal for this particular
   * project -- widening is always fine, narrowing must not strand cast that
   * already exists -- needs the project in hand, so it is enforced by the store
   * writer where the shots are.
   */
  if (
    patch.castPolicy !== undefined
    && !["none", "single", "ensemble"].includes(patch.castPolicy as string)
  ) {
    return "castPolicy must be \"none\", \"single\", or \"ensemble\".";
  }
  for (const [field, limit] of [["songTitle", 300], ["genre", 500]] as const) {
    const value = patch[field];
    if (value === undefined) continue;
    const textError = validatePromptText(value, "draft");
    if (textError) return `${field}: ${textError}`;
    if ((value as string).length > limit) return `${field} must be at most ${limit} characters.`;
  }
  if (
    patch.promptEnhance !== undefined &&
    typeof patch.promptEnhance !== "boolean"
  )
    return "promptEnhance must be a boolean.";
  if (
    patch.keyframeEngine !== undefined &&
    patch.keyframeEngine !== "z-image" &&
    patch.keyframeEngine !== "qwen-edit" &&
    patch.keyframeEngine !== "ingredients"
  )
    return "keyframeEngine must be z-image, qwen-edit, or ingredients.";
  if (patch.ltxAudioDefault !== undefined) return LTX_VIDEO_ONLY_RETIRED;
  if (
    patch.negativePreset !== undefined &&
    (typeof patch.negativePreset !== "string" || !(patch.negativePreset in NEGATIVE_PRESETS))
  )
    return "Invalid negative preset.";
  if (patch.aspect !== undefined && !isOfferedAspect(patch.aspect)) {
    /*
     * OFFERED, not merely known. `ASPECTS` still describes 9:16 and 1:1, and
     * both are still measured -- they are unshipped rather than broken. This
     * product renders 16:9 today, and a canvas reachable only through the API
     * while no surface offers it is a way to build a project nothing else
     * expects.
     */
    return `Invalid aspect ratio: this product renders at `
      + `${OFFERED_ASPECT_IDS.join(", ")} and other canvases are a future feature.`;
  }
  if (
    patch.ltxRenderBudgetId !== undefined &&
    patch.ltxRenderBudgetId !== null &&
    !isLtxRenderBudgetId(patch.ltxRenderBudgetId)
  )
    return `ltxRenderBudgetId must be one of ${LTX_RENDER_BUDGET_IDS.join("/")}.`;
  /* The model weights (owner, 2026-12-09): INT8 or BF16, or null for the INT8 default. Which machine runs BF16 is the route's question. */
  if (patch.ltxModelWeights !== undefined && patch.ltxModelWeights !== null && !isLtxModelWeights(patch.ltxModelWeights))
    return `ltxModelWeights must be one of ${LTX_MODEL_WEIGHTS.join("/")}, or null (INT8).`;
  if (patch.defaultMode !== undefined && !MODES.has(patch.defaultMode))
    return "Invalid default mode.";
  if (
    patch.renderQuality !== undefined &&
    !RENDER_QUALITY_TIERS.has(patch.renderQuality)
  )
    return "Invalid render quality.";
  if (badFps(patch.fps)) return "FPS must be an integer between 1 and 60.";
  if (badDuration(patch.defaultDurationSeconds))
    return `Default shot length must be between 1 and ${MAX_SHOT_SECONDS} seconds.`;
  if (
    patch.targetDurationSeconds !== undefined &&
    (typeof patch.targetDurationSeconds !== "number" ||
      !Number.isFinite(patch.targetDurationSeconds) ||
      patch.targetDurationSeconds < 10 ||
      patch.targetDurationSeconds > MAX_VIDEO_SECONDS)
  )
    return `Target length must be 10–${MAX_VIDEO_SECONDS} seconds (${MAX_VIDEO_SECONDS / 60} minutes max).`;
  if (patch.finalCutApproved !== undefined && typeof patch.finalCutApproved !== "boolean")
    return "finalCutApproved must be a boolean.";
  if (patch.directorCastsLibrary !== undefined && typeof patch.directorCastsLibrary !== "boolean")
    return "directorCastsLibrary must be true or false.";
  if (patch.filmLibrary !== undefined) {
    const shape = filmLibraryPicksShapeError(patch.filmLibrary);
    if (shape) return shape;
  }
  if (
    patch.brief !== undefined &&
    (typeof patch.brief !== "string" || patch.brief.length > PROJECT_BRIEF_MAX_CHARS)
  )
    return typeof patch.brief === "string"
      ? `The brief is ${patch.brief.length.toLocaleString("en-US")} characters; the limit is ${PROJECT_BRIEF_MAX_CHARS.toLocaleString("en-US")}. Shorten it, or move the long writing into the treatment.`
      : "The brief must be text.";
  if (
    patch.treatment !== undefined &&
    (typeof patch.treatment !== "string" || patch.treatment.length > PROJECT_TREATMENT_MAX_CHARS)
  )
    return typeof patch.treatment === "string"
      ? `The treatment is ${patch.treatment.length.toLocaleString("en-US")} characters; the limit is ${PROJECT_TREATMENT_MAX_CHARS.toLocaleString("en-US")}. Shorten it before saving; nothing was saved.`
      : "The treatment must be text.";
  if (patch.kind !== undefined && patch.kind !== "music-video" && patch.kind !== "visual")
    return "The video type must be music-video or visual.";
  if (
    patch.continuity !== undefined &&
    patch.continuity !== "off" &&
    patch.continuity !== "journey"
  )
    return 'continuity must be "off" or "journey".';
  return null;
}

/** Validate the complete public project-creation request before persistence. */
export function validateCreateProjectInput(input: unknown): string | null {
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    return "Project input must be an object.";
  }
  const candidate = input as Record<string, unknown>;
  if (typeof candidate.name !== "string") return "Project name must be text.";
  if (!candidate.name.trim() || candidate.name.length > 120) {
    return "Project name must be 1-120 characters.";
  }
  const nameTextError = validatePromptText(candidate.name, "draft");
  if (nameTextError) return `name: ${nameTextError}`;
  if (
    candidate.kind !== undefined &&
    candidate.kind !== "music-video" &&
    candidate.kind !== "visual"
  ) {
    return "Project kind must be music-video or visual.";
  }

  /*
   * THE LOOK, REFUSED HERE SO THE PRODUCER SEES WHY.
   *
   * `createProject` also throws on an unknown id, and that throw stays as the
   * last line of defence for callers that skip this validator. But the route
   * has no catch, so relying on it alone answered a stale catalog id with a
   * bare HTTP 500 and an EMPTY BODY -- the wizard renders `error` from the
   * response, so the producer got a failure with no sentence in it. Measured
   * against the running dev server, not reasoned about.
   */
  if (candidate.styleCatalogId !== undefined) {
    if (typeof candidate.styleCatalogId !== "string") return "The look must be a named entry.";
    if (candidate.styleCatalogId && !styleCatalogEntry(candidate.styleCatalogId)) {
      return `"${candidate.styleCatalogId}" is not a look this studio offers.`;
    }
  }

  const patchError = validateProjectPatch(candidate as ProjectPatch);
  if (patchError) return patchError;
  return null;
}
