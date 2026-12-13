/**
 * Request/patch shapes shared between the API layer, the store, and the
 * browser api-client. Kept free of `server-only` so client code can import
 * these types safely.
 */
import type {
  AspectId,
  NegativePresetId,
  Project,
  RenderMode,
  RenderQuality,
  Shot,
} from "./types";

/**
 * THE PROJECT'S OWN WRITING, BOUNDED IN ONE PLACE (#151). The project PATCH
 * refuses text past these limits with the limit named, and every editor shows
 * its count against the same number. Nothing shortens a brief or a treatment
 * to fit: an assistant that reads less than the whole says how much it read.
 */
export const PROJECT_BRIEF_MAX_CHARS = 4_000;
/*
 * THE WHOLE MANIFEST (#166, 2026-09-15). This was 20,000, so the owner's
 * 38,781-character production manifest could not be saved at all. The Project
 * Bible reads a treatment of any length section by section, so the limit only
 * guards the project file against a runaway paste.
 */
export const PROJECT_TREATMENT_MAX_CHARS = 200_000;

export interface CreateProjectInput {
  name: string;
  /** "music-video" (song-driven, default) or "visual" (silent — audio later). */
  kind?: "music-video" | "visual";
  /**
   * Whether the piece may hold people. Creation-time, because it is the one
   * answer on the door that refuses something — and because it must NOT be
   * derived from `kind`, which stores "visual" for both a film and a silent
   * visual piece.
   */
  castPolicy?: "none" | "single" | "ensemble";
  /** Target runtime in seconds (≤ MAX_VIDEO_SECONDS). */
  targetDurationSeconds?: number;
  songTitle?: string;
  genre?: string;
  mood?: string;
  colorWorld?: string;
  visualRule?: string;
  aspect?: AspectId;
  fps?: number;
  defaultDurationSeconds?: number;
  defaultMode?: RenderMode;
  negativePreset?: NegativePresetId;
  customNegative?: string;
  promptEnhance?: boolean;
  renderQuality?: RenderQuality;
  /** LTX render pixel budget (`LtxRenderBudgetId`), chosen at project setup. */
  ltxRenderBudgetId?: string;
  /** The model weights clips render with, "int8" or "bf16" (`Project.ltxModelWeights`); absent is INT8. BF16 runs on the DGX Spark only. */
  ltxModelWeights?: string;
  /**
   * The named look from `STYLE_CATALOG`, chosen at setup and locked. Resolved to
   * a full style contract on the way in and refused if unknown, so a typo
   * cannot create a project with no look while reporting success.
   */
  styleCatalogId?: string;
  /**
   * An override for the chosen look's `filmLook`, the ONE colour field that
   * renders: it grades every keyframe, and every sketch on a colour board.
   * Absent keeps the catalog entry's own wording, so a piece that changed
   * nothing stores exactly what the catalog says.
   */
  filmLook?: string;
  /** The producer's own description, kept verbatim as the project's brief. */
  brief?: string;
  /** `false`: the Director casts only characters made for this piece, never the existing library (`Project.directorCastsLibrary`). */
  directorCastsLibrary?: boolean;
}

/** Fields a client may patch on a project (never id/shots/timestamps). */
export const PROJECT_EDIT_FIELDS = [
  "name",
  "songTitle",
  "genre",
  /*
   * `mood`, `colorWorld` and `visualRule` ARE NOT PATCHABLE, and removing them
   * is the fix for a data-loss path rather than a tidy-up.
   *
   * They ride inside `planningFacts` on the keyframe SOURCE SNAPSHOT, so they
   * are part of the source digest -- and they bind NO slot, verified by walking
   * all 384 bindings across the 65 stored payloads, where the text appears zero
   * times. So editing one moves the source SHA for an identical rawPrompt,
   * seed, raster and frozen character authority.
   *
   * That digest is a live CAS gate, not just bookkeeping. Executed, with a
   * no-edit control: queue a conditioned keyframe, let it settle as a
   * reviewable candidate, edit ONLY the mood, then adopt -- the control adopts
   * and the treatment returns `diverged`, so the approved keyframe is never
   * adopted. Mid-render the same edit makes the worker discard a finished
   * ~190-second render as a terminal failure.
   *
   * THE FIX IS IMMUTABILITY, NOT UNHASHING. Keeping them in the receipt is
   * correct: it records what the producer said at setup, which is the same
   * argument #57 used to KEEP `projectItemIds` and `effectiveLocation` as
   * snapshot constants -- a receipt that keeps asserting something is better
   * evidence than one that falls silent. Unhashing them instead would change
   * the snapshot's shape and make 65 payloads, 65 receipts, 33 trace events and
   * 7 adoptions unreproducible, for a capability nothing offers: no UI writes
   * these three after creation, only `createProject` does.
   *
   * If an edit control is ever wanted, it has to warn that unadopted keyframes
   * will need re-adopting. That is a deliberate feature, not a field on a list.
   */
  "negativePreset",
  "customNegative",
  "aspect",
  "fps",
  "defaultDurationSeconds",
  "defaultMode",
  "promptEnhance",
  "renderQuality",
  "keyframeEngine",
  /* Retired 2026-11-23 (owner decision A): listed so a PATCH naming it is refused in words, never dropped silently. */
  "ltxAudioDefault",
  "continuity",
  "brief",
  "treatment",
  /* Video type (owner, 2026-09-03): the first guided answer, changeable from the face. */
  "kind",
  "targetDurationSeconds",
  "finalCutApproved",
  // Render resolution is changeable after setup, per the producer's ask that the
  // default be a setting "with the options to change that".
  "ltxRenderBudgetId",
  /* The model weights (owner, 2026-12-09): INT8 or BF16 (DGX Spark), changeable whenever nothing of this project renders. */
  "ltxModelWeights",
  /*
   * WIDEN-ONLY after creation, enforced in `validateProjectPatch`.
   *
   * It was creation-time only, which stranded every project made before the
   * "ensemble" answer existed: the cast refusal told a producer to "turn on an
   * ensemble cast for this piece" and there was nowhere to turn it on -- a
   * remedy naming a control that does not exist, which is the same defect the
   * `character-authority` blocker had.
   *
   * Widening is safe because nothing already stored becomes illegal. NARROWING
   * is refused when it would strand existing cast, for the reason the resolver
   * already gives: evidence that already exists is not invalidated by a rule
   * invented afterwards.
   */
  "castPolicy",
  /* Whether the Director casts from the library; a planning word (below). */
  "directorCastsLibrary",
  /* The film's explicit library picks (2026-11-16); a planning word (below). Each id must name a library record (`applyProjectEdit`). */
  "filmLibrary",
] as const satisfies readonly (keyof Project)[];

/**
 * PLANNING WORDS, NOT GENERATION PARAMETERS (2026-09-14). Every project edit
 * took the destructive fence and waited for the global heavy-work slot, so
 * saving the brief or the treatment while anything rendered anywhere came back
 * 409 ("A protected workload holds the shared heavy-work slot") -- the Director
 * lost the artist's words at the first step of onboarding. These fields reach
 * no render snapshot, slot or receipt; `kind` is not one of them, because it
 * derives the cast policy. `directorCastsLibrary` is: it changes only which
 * characters the Director's look and presence passes may cast, and no still or
 * clip reads it (it stales those passes through the words digest instead).
 * `filmLibrary` is too: the library places and characters the artist picked
 * for a film reach only the Film look's prompt and who the piece may cast
 * (`source.library-picks:`, `source.castable:`), never a render.
 */
export const PROJECT_PLANNING_EDIT_FIELDS = [
  "name",
  "songTitle",
  "genre",
  "brief",
  "treatment",
  "targetDurationSeconds",
  "directorCastsLibrary",
  "filmLibrary",
] as const satisfies readonly (typeof PROJECT_EDIT_FIELDS)[number][];

/** True when a project patch changes planning words only. */
export function projectPatchIsPlanningOnly(patch: object): boolean {
  const keys = Object.keys(patch);
  return keys.length > 0 && keys.every((key) => (PROJECT_PLANNING_EDIT_FIELDS as readonly string[]).includes(key));
}

export type ProjectPatch = Partial<
  Pick<Project, (typeof PROJECT_EDIT_FIELDS)[number]>
>;

/** Optional compare-and-set source for an explicit configuration change. */
export interface ProjectEditSource {
  readonly updatedAt: string;
  readonly storySourceSha: string;
  readonly directorCastsLibrary: boolean;
}

/** Keep only public-editable project keys and preserve every accepted value exactly. */
export function pickProjectEdit(body: Record<string, unknown>): ProjectPatch {
  const out: Record<string, unknown> = {};
  for (const key of PROJECT_EDIT_FIELDS) {
    if (Object.hasOwn(body, key)) out[key] = body[key];
  }
  return out as ProjectPatch;
}

export interface AddShotInput {
  label?: string;
  section?: string;
  energy?: Shot["energy"];
  prompt?: string;
  /**
   * The CLIP text, when the caller has one. Omitted → null, and
   * `resolvedLtxMotionPrompt` falls back to `prompt`.
   *
   * ADDED 2026-08-25, for the reason the geometry fields below were added: this
   * was missing from the input shape while `motionPrompt` was a real Shot field
   * and in the PATCH allowlist, so a caller could send it, get 201, and find the
   * field null. Nine shots were scripted that way and every clip rendered with
   * the KEYFRAME prompt instead -- which on this lane means the model was handed
   * "Preserve the exact person's identity and appearance from image 1", and the
   * joint-audio graph narrated it aloud. The producer found it by listening.
   *
   * The two prompts are separate on purpose and each must stand alone:
   * `prompt` is the keyframe text, `motionPrompt` is the clip text.
   */
  motionPrompt?: string;
  /** Scene (musical section) this shot joins, for By-Scene grouping. Omitted → ungrouped (scene 0). */
  sceneNumber?: number;
  /**
   * Take length and geometry, when the caller has an opinion. Omitted → the
   * project default.
   *
   * These were absent, which made the project default the only possible value —
   * and `addShot` applied it even when a caller sent something else, returning
   * 201 as though it had been accepted. A creation route that quietly rewrites
   * its input is worse than one that rejects it, because the success status
   * reads as confirmation. Validated by the same rules `ShotEdit` uses.
   */
  durationSeconds?: number;
  /** Planning provenance, set by the storyboard processor. Not producer-editable. */
  storyboardPanelId?: string;
  fps?: number;
  width?: number;
  height?: number;
  /**
   * The render package to pin at creation. ADDED 2026-09-02 for the reason the
   * geometry fields were: a caller could send it, get 201, and find the shot
   * unpinned -- which is how a measurement of the temporal lane rendered its
   * "temporal" take on the parent lane. Validated like the PATCH field: a name
   * that is not a registered package is refused, never stored.
   */
  ltxPackageId?: string | null;
}

/**
 * INTERNAL shot patch — the full field set, including render bookkeeping
 * (status/promptId/output/stage/keyframe/clip/audio…). Only server code (the
 * render + status routes, the store, the Director) may write these. Browsers
 * must NOT — they go through `ShotEdit` (below) or a dedicated command route.
 */
export type ShotPatch = Partial<
  Pick<
    Shot,
    | "label"
    | "section"
    | "energy"
    | "prompt"
    | "motionPrompt"
    | "conditionedReferenceView"
    | "useProjectNegative"
    | "negativeOverride"
    | "seed"
    | "motionSeed"
    | "refineSeed"
    | "durationSeconds"
    | "clipStartSeconds"
    | "transitionInSeconds"
    | "fps"
    | "width"
    | "height"
    | "mode"
    | "method"
    | "promptEnhance"
    | "cameraMove"
    | "boundaryMode"
    | "joinQa"
    | "referenceImage"
    | "status"
    | "promptId"
    | "output"
    | "error"
    | "stage"
    | "keyframe"
    | "keyframeRunId"
    | "keyframeOpening"
    | "ingredientsReferenceSheet"
    | "keyframeSketch"
    | "keyframeFromSketchInstructionSha256"
    | "clip"
    | "clipRunId"
    | "clipLanding"
    | "clipLeads"
    | "clipEdit"
    | "originalClip"
    | "originalClipRunId"
    | "originalClipEdit"
    | "audio"
    | "audioStart"
    | "audioEnd"
    | "keyframePromptId"
    | "castMemberIds"
    | "sceneNumber"
    | "renderQuality"
    | "motionEngine"
    | "ltxPackageId"
    | "stillEngine"
    | "ltxKeyframeStrength"
    | "ltxInputCompression"
    | "ltxSpeed"
    | "ltxRenderBudgetId"
    | "pose"
    | "qa"
    | "enhancedClip"
    | "takes"
    | "keyframeSource"
    | "ltxProse"
    | "ltxProseSource"
    | "ltxAudio"
    | "keepAmbience"
    | "voiceLine"
  >
>;

/**
 * PUBLIC shot edit — the config fields a browser may change directly. Render
 * state (status/stage/keyframe/clip/output/promptId/error/audio) is deliberately
 * excluded; those transition only via render/status routes or the dedicated
 * `approve` / `keyframe` command endpoints, so the browser can't fabricate an
 * impossible render state.
 */
export const SHOT_EDIT_FIELDS = [
  "label",
  "section",
  "energy",
  "prompt",
  "motionPrompt",
  "conditionedReferenceView",
  "useProjectNegative",
  "negativeOverride",
  "seed",
  // The clip's own seed (2026-12-01): Motion's new variation writes it, never the still's `seed`.
  "motionSeed",
  "refineSeed",
  "durationSeconds",
  // The slip: which frames of the rendered take play. Editorial, not
  // generative — it changes no render input and marks nothing stale.
  "clipStartSeconds",
  // The soft cut into this shot. Editorial, but it DOES change the rendered
  // length, because the dissolve needs a handle to eat.
  "transitionInSeconds",
  "fps",
  "width",
  "height",
  "mode",
  "method",
  // Per-shot quality override (draft/high/null=inherit) — user config.
  "renderQuality",
  "motionEngine",
  // Which LTX Workflow Package renders this shot — a producer choice between
  // qualified lanes, not a hidden setting. null/absent inherits the project default.
  "ltxPackageId",
  // Which model draws the next still (#165): null/absent is the machine default.
  "stillEngine",
  // LTX 2.5 craft dials — producer taste, template default when null.
  "ltxKeyframeStrength",
  "ltxInputCompression",
  // The Slow Motion Control lane's speed value; ignored by every other package.
  "ltxSpeed",
  // Per-shot render-resolution override; null/absent inherits the project budget.
  "ltxRenderBudgetId",
  // The brain's LTX prose is user-editable (re-translates on prompt change).
  "ltxProse",
  // The retired per-shot video-only switch (owner decision A, 2026-11-23). Kept in this list so a PATCH naming it reaches
  // the validator and is refused in words (`LTX_VIDEO_ONLY_RETIRED`) instead of being dropped silently.
  "ltxAudio",
  // Keep this clip's own joint audio under the project song — user config (#18).
  "keepAmbience",
  "promptEnhance",
  "cameraMove",
  "boundaryMode",
  "referenceImage",
  // Which Canvas assets a shot features — user config (ids only, woven into
  // the prompt server-side), so it's safe for the browser whitelist.
  // Per-shot CAST + location overrides (global-library ids only, resolved
  // server-side: shot → scene → project). Safe for the browser whitelist.
  "castMemberIds",
  // Which SCENE the shot belongs to (scenes are derived from this number; null/0 =
  // Ungrouped). Editable so a shot can be MOVED between scenes — without it there was
  // no way to assign an existing shot to a scene at all.
  "sceneNumber",
] as const;

export type ShotEdit = Partial<Pick<Shot, (typeof SHOT_EDIT_FIELDS)[number]>>;

/** Keep only public-editable keys from an arbitrary body (drops render state). */
export function pickShotEdit(body: Record<string, unknown>): ShotEdit {
  const out: Record<string, unknown> = {};
  for (const k of SHOT_EDIT_FIELDS) if (k in body) out[k] = body[k];
  return out as ShotEdit;
}
