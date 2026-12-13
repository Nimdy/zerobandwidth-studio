import { CAST_POLICY_LIMIT } from "./cast-policy";
import { parseFilmPanelMetadata, type FilmPanelMetadataV1 } from "./film-board-types";
import { workflowPackageHosts, workflowPackagesHostRefusal } from "@/lib/system/hardware/workflow-hosts";
import type { ComfyRef } from "@/lib/projects/types";
import { HELD_FRAMING_PHRASE } from "@/lib/projects/presets";
import { LTX25_MEASURED_SAFE_SECONDS } from "@/lib/comfy/ltx-timing";
import { conditionedPromptOmitsPerson } from "@/lib/projects/project-keyframe-conditioned-policy";
import {
  parseStoryboardStyleContract,
  storyboardStyleContractIsEmpty,
  STORYBOARD_MONOCHROME_MEDIA,
  STORYBOARD_STYLE_CONTRACT_AUTHORED_FIELDS,
  storyboardStyleContractKeyframeLanguageParts,
  storyboardStyleContractSketchLanguageParts,
  type StoryboardStyleCandidate,
  type StoryboardStyleContractV1,
} from "@/lib/projects/storyboard-style-contract";

/* Re-exported so the media table's readers find the colour rule beside the table. */
export { STORYBOARD_MONOCHROME_MEDIA };

/**
 * The storyboard sketch board: panels, camera moves, and the arrows that draw
 * them. PLANNING ONLY in this phase — no Recipe, prompt composer or snapshot
 * reads any of it.
 *
 * ## Why this is its own record and not a field on Shot
 *
 * Because the obvious place is a trap. `Shot.cameraMove` already exists, is
 * browser-writable, and already carries a twelve-move vocabulary — and writing
 * a board arrow into it would silently disable keyframe rendering on every
 * directed shot. Both keyframe policies block on it
 * (`project-keyframe-plain-policy.ts`, `project-keyframe-conditioned-policy.ts`,
 * blocker id `camera-move`), and the conditioned lane is the ONLY Recipe family
 * that declares a character. It is also pinned `readonly cameraMove: null`
 * inside both hashed source snapshots, so every stored receipt asserts no camera
 * move was applied; 39 of 1,337 stored receipt events already carry that
 * assertion. Full account: `docs/STORYBOARD_CAMERA_MOVE_TRAP.md`.
 *
 * So the board owns its own camera field, and drawing an arrow can never change
 * what a Shot is allowed to render.
 *
 * ## No `server-only`, deliberately
 *
 * The board editor imports this module to draw arrows and render captions from
 * the same table the server validates against. A `server-only` fence here would
 * force a second copy of the vocabulary in the client, and two copies of a
 * vocabulary is how a caption and a drawing come to disagree. Keep this module
 * free of `node:` imports, sharp, and the filesystem — the precedent is
 * `lib/projects/storyboard.ts`, which is pure "so it can be unit-reasoned and
 * reused on both sides".
 */

export const STORYBOARD_BOARD_VERSION = 1 as const;

/**
 * RAISED 60 -> 240 on 2026-08-27, against the owner's own film rather than a
 * guess.
 *
 * 60 was picked cautiously with no data. The owner's reference run is 15 scenes
 * and 108 shots, with 13 in its largest scene -- so the original cap covered
 * barely half a real piece, and a producer would have hit it partway through
 * boarding and had to split the work for no reason.
 *
 * 240 is roughly twice that film with headroom. It is still a real bound: a
 * board is a planning artifact, and nothing here should be able to create
 * thousands of records by accident.
 */
export const STORYBOARD_MAX_PANELS = 240;
export const STORYBOARD_MAX_SUBJECT_ARROWS = 6;
export const STORYBOARD_MAX_BEAT_CHARS = 120;
export const STORYBOARD_MAX_SKETCH_PROMPT_CHARS = 2_000;
/**
 * THE MOTION LINE (#110). The manifest in `public/sample-storypack` carries an
 * "animation motion" column beside the visual action -- "Sub-bass pressure
 * expands the particle field" -- and until 2026-09-02 the importer dropped it,
 * because the board wrote clip text from the sketch prompt alone. One short
 * line: what moves during the hold, in the artist's words.
 */
export const STORYBOARD_MAX_MOTION_CHARS = 400;
/**
 * WHAT THE DIRECTOR'S PLANNING PASSES READ (#151). The treatment card, the
 * worlds and the casting room are each handed at most this many characters
 * of the treatment (or the brief, or the words typed), cut at a sentence so
 * the brain never reads half a word. A treatment may be longer -- the project
 * holds 20,000 -- so every pass that reads less than the whole RECORDS how
 * much it read, and the result shows it, instead of the cut staying silent.
 */
export const STORYBOARD_PLANNING_WORDS_MAX_CHARS = 6_000;
/**
 * THE BOARD WRITER'S CONCEPT. The generate route refuses a longer concept with
 * the limit named; the editors count against this same number rather than a
 * smaller one of their own.
 */
export const STORYBOARD_GENERATE_CONCEPT_MAX_CHARS = 6_000;

/**
 * HOW MUCH OF THE SOURCE A BRAIN PASS READ (#151): `readChars` of
 * `totalChars`, both counted after trimming. Recorded on what the pass wrote
 * so a card read from part of a treatment says so. Absent on records written
 * before this existed: how much those read was not recorded.
 */
export interface StoryboardSourceReadV1 {
  readonly readChars: number;
  readonly totalChars: number;
}

const countWords = (n: number) => n.toLocaleString("en-US");

/** "read 6,000 of 12,345 characters", "read all 3,200 characters", or null when nothing was recorded. */
export function storyboardSourceReadNote(read: StoryboardSourceReadV1 | null | undefined): string | null {
  if (!read || !Number.isFinite(read.readChars) || !Number.isFinite(read.totalChars) || read.totalChars <= 0) return null;
  return read.readChars < read.totalChars
    ? `read ${countWords(read.readChars)} of ${countWords(read.totalChars)} characters`
    : `read all ${countWords(read.totalChars)} characters`;
}

/** True when a recorded read stopped before the end of its source. */
export function storyboardSourceReadIsPartial(read: StoryboardSourceReadV1 | null | undefined): boolean {
  return Boolean(read && read.readChars < read.totalChars);
}
/**
 * THE SHEET'S RAIL AND STRIP (#110): the text around the panels on a printed
 * storyboard page. Synopsis and validation are paragraphs; mood, the scene
 * goal and the handoff are a line each. None of it reaches a render.
 */
export const STORYBOARD_SHEET_LIMITS = Object.freeze({
  synopsis: 600,
  mood: 160,
  sceneGoal: 320,
  validation: 600,
  handoff: 200,
} as const);
export type StoryboardSheetField = keyof typeof STORYBOARD_SHEET_LIMITS;
export const STORYBOARD_SHEET_FIELDS = Object.freeze(
  Object.keys(STORYBOARD_SHEET_LIMITS) as readonly StoryboardSheetField[],
);
/**
 * A scene band's SETTING -- where the scene is, as prompt words (#58).
 *
 * Capped well below a panel's own prompt because it is composed into EVERY
 * panel of the band, on both lanes, and a long one would spend the ceiling
 * that belongs to the producer's authored words. Enforced in the store on the
 * way in, and counted into the panel lane's derived ceiling on the way out.
 */
export const STORYBOARD_SCENE_SETTING_MAX_CHARS = 240;
export const STORYBOARD_MAX_ARROW_NOTE_CHARS = 60;
export const STORYBOARD_MAX_TITLE_CHARS = 120;

/*
 * HOW LONG A PANEL IS HELD, in seconds.
 *
 * The default is short on purpose. A storyboard panel is a beat, and a producer
 * timing a cut against music adjusts from something brisk rather than trimming
 * down from something long.
 *
 * The MAXIMUM is the measured take ceiling, not a round number:
 * `LTX25_MEASURED_SAFE_SECONDS` is 16.04, the longest take actually rendered on
 * this rig. Planning a hold the clip lane would refuse is a trap that only
 * surfaces at admission, long after the producer has timed the whole board
 * around it.
 */
export const STORYBOARD_DEFAULT_HOLD_SECONDS = 2;
/*
 * ONE SECOND, matching the SHOT floor rather than a board-flavoured guess.
 *
 * This was 0.25 for one revision and a live build returned 500: shot validation
 * refuses anything under 1s (`badDuration`), so a 0.75s hold planned fine, saved
 * fine, and then failed at build time with a stack trace instead of a refusal.
 *
 * Same principle as the ceiling above, at the other end. A board must not let a
 * producer time a cut that cannot be built -- discovering it at the build is
 * discovering it after every other panel has been timed to fit around it.
 */
export const STORYBOARD_MIN_HOLD_SECONDS = 1;

/**
 * THE SHORTEST FILM SHOT, AND ITS STILL START (owner, 2026-12-06: "NO SHOTS should ever be below 5.6 seconds"; "there is
 * always about .6 seconds before motion of a char... this is why we add .6 seconds to any shot"). A clip opens on about
 * 0.6 s of stillness before anything moves, so a Film clip is rendered `FILM_CLIP_LEAD_SECONDS` longer than the shot
 * plays and the cut starts it that far in (`film-clip-handle.ts`). The owner chose whole seconds on screen: a shot
 * plays 5 to 19 whole seconds (`FILM_MIN_SHOT_SECONDS`, `FILM_MAX_SHOT_SECONDS`), a 5.6 to 19.6 s take
 * (`FILM_MIN_TAKE_SECONDS`), under the model's 20 s. Every new Film timing, the Director's and the artist's own edits,
 * holds each shot to these; a timing stored before keeps reading against the technical floor above, so nothing already
 * accepted stops opening. In whole frames at a clock.
 */
export { FILM_CLIP_LEAD_SECONDS } from "./film-clip-handle";
export const FILM_MIN_SHOT_SECONDS = 5;
export const FILM_MAX_SHOT_SECONDS = 19;
export const FILM_MIN_TAKE_SECONDS = 5.6;
/** The shortest a Film shot plays, in frames: 5 s. */
export function filmMinTakeFrames(fps: number): number {
  return FILM_MIN_SHOT_SECONDS * fps;
}
/** The longest a Film shot plays, in frames: 19 s, a 19.6 s take with its still start. */
export function filmMaxShotFrames(fps: number): number {
  return FILM_MAX_SHOT_SECONDS * fps;
}

/**
 * The same ceiling every other z-image contract uses
 * (`item-workflow-package-contract.ts` ITEM_REFERENCE_MAX_SEED, and
 * `validate.ts` MAX_SEED). Restated rather than imported because both of those
 * live behind heavier modules and this one must stay client-safe.
 */
export const STORYBOARD_MAX_SEED = 2_147_483_647;

/**
 * THE PANEL RASTER IS THE PROJECT'S SHAPE, SCALED DOWN.
 *
 * A board plans a specific video, and that video's canvas is chosen in project
 * settings -- 1920x1088, 1088x1920 or 1440x1440 today. A panel drawn at some
 * other proportion is planning a picture the shot cannot reproduce, and the
 * cost is not aesthetic: `storyboardPictureClauses` composes the SAME placement
 * sentence into the sketch and the keyframe -- "the figure is at the right of
 * the frame, the space opening away to the left" -- so "the frame" must be one
 * shape or the sentence means two different pictures.
 *
 * THE PROJECT IS THE AUTHORITY, NOT THIS FILE. An earlier version hardcoded
 * 1184x880 and a later one hardcoded 1440x816; the second matched the default
 * canvas and was still wrong, because it silently assumed 16:9 for a producer
 * who had chosen portrait. The render resolutions are settled and measured --
 * every ASPECTS canvas is its own latent at the default budget -- so the board
 * constrains to them rather than proposing its own.
 *
 * WHY IT SCALES DOWN. A panel is a thinking tool at ~8s and the canvas is a
 * frame at 186s. `PANEL_TARGET_PIXELS` keeps a panel near 1.1 MP whatever the
 * canvas, so a portrait board costs the same as a landscape one.
 *
 * THE GRID IS /16, from `EmptySD3LatentImage`'s declared step -- NOT the /32
 * the clip latents need, which is why 816 is legal here and would not be there.
 * That divergence is deliberate and pinned by its own test.
 */
const PANEL_TARGET_PIXELS = 1_175_000;
const PANEL_GRID = 16;
/** Below this a panel stops being readable; above it stops being cheap. */
const PANEL_MIN_AXIS = 512;
const PANEL_MAX_AXIS = 2048;

export interface StoryboardPanelRaster {
  readonly width: number;
  readonly height: number;
}

/**
 * The panel raster for a project, derived from its canvas.
 *
 * Deterministic, because it lands inside the panel's source SHA: the same
 * project must always produce the same panel raster or every panel reports
 * stale forever.
 */
export function storyboardPanelRaster(
  project: { readonly width?: number; readonly height?: number } | null | undefined,
): StoryboardPanelRaster {
  const canvasWidth = Number.isFinite(project?.width) && (project?.width ?? 0) > 0
    ? project!.width!
    : 1920;
  const canvasHeight = Number.isFinite(project?.height) && (project?.height ?? 0) > 0
    ? project!.height!
    : 1088;
  const scale = Math.sqrt(PANEL_TARGET_PIXELS / (canvasWidth * canvasHeight));
  const snap = (value: number) => {
    const grid = Math.round((value * scale) / PANEL_GRID) * PANEL_GRID;
    return Math.min(PANEL_MAX_AXIS, Math.max(PANEL_MIN_AXIS, grid));
  };
  return Object.freeze({ width: snap(canvasWidth), height: snap(canvasHeight) });
}

/**
 * The DEFAULT panel raster, for the 16:9 canvas.
 *
 * Kept because arrow geometry needs a viewBox before a project is in hand and
 * because stored boards that predate the derivation composed against it. It is
 * no longer the authority -- `storyboardPanelRaster` is.
 */
export const STORYBOARD_PANEL_WIDTH = storyboardPanelRaster({ width: 1920, height: 1088 }).width;
export const STORYBOARD_PANEL_HEIGHT = storyboardPanelRaster({ width: 1920, height: 1088 }).height;

/**
 * The moves, transcribed from four of the owner's own storyboards rather
 * than invented — see `docs/STORYBOARD_ARROW_GRAMMAR.md`.
 *
 * Intensity is folded into the id instead of carried as a separate axis,
 * because the producer's captions decompose that way already: "slow tilt up",
 * "crane tilt up" and "tilt drift" are three moves they NAME, not one move at
 * three intensities. A second field would be a second thing to validate,
 * migrate and test, for no observed gain. Adding one later is free — this
 * record is not hashed.
 */
export type StoryboardCameraMoveId =
  | "static"
  | "static-sway"
  | "static-morph"
  | "push-in"
  | "descent-push-in"
  | "pull-back"
  | "crane-pull-back"
  | "pull-back-stops"
  | "lateral-tracking"
  | "tilt-up"
  | "crane-tilt-up"
  | "tilt-drift"
  | "micro-drift";

/** Normalised to the panel's own frame: 0,0 top-left, 1,1 bottom-right. */
export interface StoryboardPointV1 {
  readonly x: number;
  readonly y: number;
}

export interface StoryboardArrowV1 {
  readonly from: StoryboardPointV1;
  readonly to: StoryboardPointV1;
}

/**
 * RED in the producer's grammar: something INSIDE the frame moves, while the
 * camera may be perfectly still. Free-placed, because no enum can express "the
 * scrolls rise on the left" — which is exactly the case the blue vocabulary
 * cannot cover.
 */
export interface StoryboardSubjectArrowV1 extends StoryboardArrowV1 {
  readonly id: string;
  /** Caption-only. Never reaches a prompt. */
  readonly note: string;
}

/** Settled art for one panel. The bytes stay in ComfyUI output; this points at them. */
export interface StoryboardPanelArtV1 {
  readonly runId: string;
  readonly ref: ComfyRef;
  readonly width: number;
  readonly height: number;
  /** The source snapshot SHA this art was rendered from. */
  readonly sourceSha256: string;
  readonly settledAt: string;
}

/**
 * A WORLD CONCEPT ON THE BOARD (#118): the Director's design for the piece,
 * in the four blocks the image lane composes, with the one picture drawn
 * from it. Three of them sit on the table; the artist uses one as the look,
 * and may save one to the style library later, as a separate act. The
 * concept is NOT a panel: it is the world, not a shot in it.
 */
export interface StoryboardConceptArtV1 {
  readonly runId: string;
  readonly ref: ComfyRef;
  readonly width: number;
  readonly height: number;
  /** The source snapshot SHA this picture was rendered from. */
  readonly sourceSha256: string;
  readonly settledAt: string;
}

export interface StoryboardConceptV1 {
  readonly id: string;
  readonly title: string;
  readonly tags: readonly string[];
  readonly target: readonly string[];
  readonly design: string;
  readonly style: readonly string[];
  /** The Director's reasoning, kept so the artist can argue with it. */
  readonly thinking: string;
  readonly angle: string;
  /** The artist's words the concept was designed from. */
  readonly words: string;
  readonly seed: number;
  readonly art: StoryboardConceptArtV1 | null;
  readonly artRunId: string | null;
  readonly lastRunId: string | null;
  readonly renderError: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  /**
   * WHAT THIS CONCEPT IS A PICTURE OF (#130). Absent means a world, the
   * original use. A character or place concept is the PROOF of a casting
   * card, drawn on the same lane from the card's words under the locked look;
   * it never counts toward the world cap and never sits among the worlds on
   * the style table. A direction concept draws a #167 option's key frame; a
   * pitch concept proofs a Director pitch's key frame. Neither is a world.
   * Outside the concept's snapshot: the picture hashes the
   * four blocks and the seed, not what they are for.
   */
  readonly role?: "world" | "character" | "place" | "direction" | "pitch" | "film-pitch";
  /** The casting card this concept proves, when `role` is character or place. */
  readonly castingCardId?: string | null;
  /**
   * THE MODEL THAT DRAWS IT (2026-09-15). Absent is Z-Image Turbo, the lane's
   * original package, so every concept drawn before this is byte-identical.
   * FLUX.2 klein runs only where its weights are (the DGX Spark); the owner
   * sets which one draws a direction's frames there.
   */
  readonly engine?: StoryboardConceptEngine;
  /** The direction option and key frame (0-3) this concept draws, when `role` is direction (#167). */
  readonly directionOptionId?: string | null;
  readonly directionFrameIndex?: number | null;
  /**
   * THE DIRECTOR PITCH AND KEY FRAME (0-3) THIS PROOFS, when `role` is pitch
   * (design §4.8, S7; 2026-09-25). Outside the snapshot like every field of
   * what a concept is for: the picture hashes its four blocks and its seed.
   * The planning look carries no concept ids; a proof is found again by its
   * letter, frame and composed blocks (`pitchProofConcept`).
   */
  readonly pitchLetter?: "A" | "B" | "C" | null;
  readonly pitchFrameIndex?: number | null;
  /** How much of the source a designed world was read from (#151); absent before it was recorded. */
  readonly sourceRead?: StoryboardSourceReadV1;
  /**
   * PORTRAIT (#169, 2026-09-15): a character's full-body candidate is drawn
   * 768x1344, so the whole figure fills the height. Absent is the lane's
   * 1344x768, so every concept drawn before this keeps its snapshot and digest.
   * The raster is in the snapshot either way.
   */
  readonly raster?: "portrait";
}

/** The concept lane's two rasters: landscape for worlds, frames and places, portrait for a full figure. */
export function storyboardConceptRaster(concept: Pick<StoryboardConceptV1, "raster">): { readonly width: number; readonly height: number } {
  return concept.raster === "portrait"
    ? { width: STORYBOARD_CONCEPT_HEIGHT, height: STORYBOARD_CONCEPT_WIDTH }
    : { width: STORYBOARD_CONCEPT_WIDTH, height: STORYBOARD_CONCEPT_HEIGHT };
}

/** The models the concept lane can draw with; the first is the lane's original and the default wherever the second cannot run. */
export type StoryboardConceptEngine = "z-image-turbo" | "flux2-klein" | "flux2-klein-card";
export const STORYBOARD_CONCEPT_ENGINES: readonly { readonly id: StoryboardConceptEngine; readonly label: string; readonly packages: readonly string[] }[] = Object.freeze([
  Object.freeze({ id: "z-image-turbo" as const, label: "Z-Image Turbo", packages: Object.freeze(["z-image-turbo"]) }),
  Object.freeze({ id: "flux2-klein" as const, label: "FLUX.2 klein (quick draft)", packages: Object.freeze(["flux2-klein-4b"]) }),
  /* The quick draft drew every look's pictures, and each place's picture came from one, so the whole film looked like a draft (owner, 2026-12-05: "whatever model is being used for the board page is the wrong … model"). */
  Object.freeze({ id: "flux2-klein-card" as const, label: "FLUX.2 klein base · high quality", packages: Object.freeze(["flux2-klein-base-4b-card"]) }),
]);

export function isStoryboardConceptEngine(value: unknown): value is StoryboardConceptEngine {
  return STORYBOARD_CONCEPT_ENGINES.some((entry) => entry.id === value);
}

/** Why an engine cannot draw on this machine, in words, or null. */
export function storyboardConceptEngineHardwareRefusal(engine: StoryboardConceptEngine, hardwareProfileId: string | null | undefined): string | null {
  const entry = STORYBOARD_CONCEPT_ENGINES.find((candidate) => candidate.id === engine);
  return entry ? workflowPackagesHostRefusal(entry.label, entry.packages, hardwareProfileId) : null;
}

/** The engines this machine can draw a concept with. */
export function storyboardConceptEnginesOn(hardwareProfileId: string | null | undefined): readonly StoryboardConceptEngine[] {
  return STORYBOARD_CONCEPT_ENGINES.filter((entry) => storyboardConceptEngineHardwareRefusal(entry.id, hardwareProfileId) === null).map((entry) => entry.id);
}

/** klein base's high-quality settings where they run (owner, 2026-12-05), else the quick klein (2026-09-15: "if klein is working lets do that"), else Z-Image. */
export function storyboardConceptEngineDefault(hardwareProfileId: string | null | undefined): StoryboardConceptEngine {
  const here = storyboardConceptEnginesOn(hardwareProfileId);
  return here.includes("flux2-klein-card") ? "flux2-klein-card" : here.includes("flux2-klein") ? "flux2-klein" : "z-image-turbo";
}

/** A concept with no role, or the world role, is a world: the style table's and the world cap's. */
export function storyboardConceptIsWorld(concept: Pick<StoryboardConceptV1, "role">): boolean {
  return concept.role === undefined || concept.role === "world";
}

/** One of the four key frames on the treatment card: a title and the picture in words. */
export interface StoryboardTreatmentCardFrameV1 {
  readonly title: string;
  readonly picture: string;
}

/** One movement of the emotional arc; `seconds` is where it starts in the song, when the treatment times it. */
export interface StoryboardTreatmentCardBeatV1 {
  readonly movement: string;
  readonly emotion: string;
  readonly seconds: number | null;
}

/** A palette entry with its ROLE -- what the colour is for -- never a bare swatch. */
export interface StoryboardTreatmentCardColourV1 {
  /** Lower-case, six-digit, leading hash. */
  readonly hex: string;
  readonly role: string;
}

/**
 * THE TREATMENT CARD: the treatment read back by the Director as a logline,
 * four key frames, the emotional arc by movement and the palette with roles,
 * before any scene is written; the outline and panel writers are handed it as
 * context (`lib/projects/treatment-card.ts`). A planning record: not hashed
 * by any snapshot, and never a library entry.
 */
export interface StoryboardTreatmentCardV1 {
  readonly version: 1;
  readonly logline: string;
  readonly frames: readonly StoryboardTreatmentCardFrameV1[];
  readonly arc: readonly StoryboardTreatmentCardBeatV1[];
  readonly palette: readonly StoryboardTreatmentCardColourV1[];
  /** The Director's reasoning, kept so the artist can argue with it. */
  readonly thinking: string;
  /** sha256 of the words it was designed from, so a changed treatment shows as a stale card. */
  readonly sourceSha256: string;
  /** How much of the treatment the card was read from (#151); absent on cards written before it was recorded. */
  readonly sourceRead?: StoryboardSourceReadV1;
  readonly createdAt: string;
}

/**
 * DIRECTION A / B / C (#167): three whole designs for the piece, written by the
 * Director from the Project Bible before anything else is generated. Each is
 * a title and logline, a structure, the cast in the forms this direction uses,
 * a world (the look contract it would lock), a palette with roles, an emotion
 * arc timed to the piece, and four key frames drawn as mood images on the
 * concept lane. The artist chooses one; choosing writes the treatment card and
 * the look contract from it. A planning record: not hashed by any snapshot.
 */
export const STORYBOARD_DIRECTION_LETTERS = ["A", "B", "C"] as const;
export type StoryboardDirectionLetter = (typeof STORYBOARD_DIRECTION_LETTERS)[number];

export interface StoryboardDirectionFrameV1 {
  readonly title: string;
  /** What the frame is of, described by form and material, never by a name; absent on sets written before it was asked. */
  readonly subject?: string;
  readonly picture: string;
  /** The concept that draws it, once drawing was asked for. */
  readonly conceptId: string | null;
}

export interface StoryboardDirectionWorldV1 {
  readonly world: string;
  readonly staging: string;
  readonly light: string;
  readonly filmLook: string;
  readonly tags: string;
}

/** A movement of a direction's arc: its intensity (0-10) and the palette colour that carries it draw the arc panel; absent on older sets. */
export interface StoryboardDirectionBeatV1 extends StoryboardTreatmentCardBeatV1 {
  readonly intensity?: number | null;
  readonly hex?: string | null;
}

export interface StoryboardDirectionOptionV1 {
  readonly id: string;
  readonly letter: StoryboardDirectionLetter;
  readonly title: string;
  readonly logline: string;
  readonly structure: { readonly name: string; readonly meaning: string };
  readonly cast: readonly { readonly name: string; readonly form: string | null }[];
  readonly world: StoryboardDirectionWorldV1;
  readonly palette: readonly StoryboardTreatmentCardColourV1[];
  readonly arc: readonly StoryboardDirectionBeatV1[];
  readonly frames: readonly StoryboardDirectionFrameV1[];
  readonly thinking: string;
}

export interface StoryboardDirectionsV1 {
  readonly version: 1;
  readonly options: readonly StoryboardDirectionOptionV1[];
  /** The artist's note the set was written with (Change or Combine), or empty. */
  readonly note: string;
  /** sha256 over the Bible entries it was written from, so a re-read Bible shows the set as stale. */
  readonly bibleSha256: string;
  readonly createdAt: string;
  readonly chosenOptionId: string | null;
  readonly chosenAt: string | null;
}

/**
 * A CASTING CARD (#130): one person the piece names or one place it needs,
 * proposed by the Director under the locked look and read by the artist
 * before a proof is drawn or anything official is created. `proofConceptId`
 * points at the concept-lane picture once one is drawn; `officialId` at the
 * library character or location once the artist says "create it". A planning
 * record: not hashed by any snapshot.
 */
/**
 * A proof's design block: the description (at most 900 characters, the anatomy
 * and the colours) leads for a person or a being and the picture follows, so
 * when the cap cuts, it cuts the scene and never the figure.
 */
export const STORYBOARD_CASTING_PROOF_DESIGN_MAX_CHARS = 1_900;

export interface StoryboardCastingCardV1 {
  readonly id: string;
  readonly kind: "character" | "place";
  readonly name: string;
  readonly role: string;
  readonly description: string;
  readonly picture: string;
  readonly status: "proposed" | "kept" | "dropped";
  /**
   * The proof the card is made official from. A card from before #169 has
   * one proof and it is this; a designed card has candidates and this is the
   * one the artist picked, null until then.
   */
  readonly proofConceptId: string | null;
  readonly officialId: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  /**
   * DESIGNED IN CONVERSATION (#169, 2026-09-15). Every field is optional so a
   * card written before reads as it did.
   *
   * `subject` is what the picture is of, in words with no name in them (a
   * name is drawn as lettering): "a masculine wisp of cyan light".
   */
  readonly subject?: string;
  /** The form the chosen direction casts this character in, when the Bible gives one. */
  readonly form?: string | null;
  /** What the manifest says about this character or place, verbatim, when the Bible quotes it. */
  readonly bibleQuote?: string | null;
  /** Up to three candidate proofs, drawn side by side on their own seeds. */
  readonly candidateConceptIds?: readonly string[];
  /** The design talk: the artist's words and the Director's replies, oldest first, the last few kept. */
  readonly conversation?: readonly StoryboardCastingTurnV1[];
  /** For a card placed from the library: the Director's read of whether that record belongs in the chosen world. */
  readonly fitNote?: string | null;
}

export interface StoryboardCastingTurnV1 {
  readonly from: "artist" | "director";
  readonly text: string;
  readonly at: string;
}

/**
 * The label on a card the Director's accepted Presence put on the roster
 * (2026-09-25). Display only: the build and the stills cast a planned panel
 * from `plan.presence`, never from this word.
 */
export const DIRECTOR_PRESENCE_CAST_ROLE = "Cast by the Director in Presence.";

/**
 * A card of this kind and name on the board that is not dropped, by the name
 * trimmed and in any case, or null. The one reading of "a card of that name is
 * already on the board": the Director's Presence adds no library person beside
 * one (a redesign keeps the library's name and gives up the record's id), and
 * the roster reads the same rule to say why it did not.
 */
export function storyboardCastingCardNamed(
  casting: readonly StoryboardCastingCardV1[] | null | undefined,
  kind: StoryboardCastingCardV1["kind"],
  name: string,
): StoryboardCastingCardV1 | null {
  const wanted = name.trim().toLowerCase();
  if (!wanted) return null;
  return (casting ?? []).find((card) => card.kind === kind && card.status !== "dropped" && card.name.trim().toLowerCase() === wanted) ?? null;
}

/** How many candidates a designed card draws, and how much of the talk it keeps. */
export const STORYBOARD_CASTING_CANDIDATES = 3;
export const STORYBOARD_CASTING_TURNS_KEPT = 12;

/** The concept picture's raster: the style preview's, so a world and a look stay comparable. */
export const STORYBOARD_CONCEPT_WIDTH = 1344;
export const STORYBOARD_CONCEPT_HEIGHT = 768;
export const STORYBOARD_MAX_CONCEPTS = 6;

export interface StoryboardPanelV1 {
  readonly id: string;
  /** Dense, 0-based, unique within the board. */
  readonly order: number;
  /** Grouping only. Deliberately NOT tied to `shots.sceneNumber` in this phase. */
  readonly sceneNumber: number;
  /** Left of the caption pipe. */
  readonly beat: string;
  /** The producer's words for the sketch art. Composed before submission. */
  readonly sketchPrompt: string;
  /**
   * WHAT MOVES DURING THE HOLD, in the artist's words. Optional. Build folds it
   * into the shot's clip text after the visual action and before the camera
   * phrase, through the same composer that strips character names -- a name in
   * clip text is sung, since LTX 2.5 generates joint audio. It does not reach
   * the sketch: a still has no motion, so it sits outside the sketch source
   * snapshot and editing it never marks a sketch stale.
   */
  readonly motion?: string;
  readonly seed: number;
  readonly camera: StoryboardCameraMoveId;
  /**
   * WHAT THE CAMERA ENDS ON, named as something actually in THIS location.
   *
   * Optional, and only meaningful for a move that publishes a
   * `destinationTemplate` — the ones that take the frame off the subject. A
   * generic registry has one sentence per move for every location and
   * structurally cannot name this room, which is the cost §8as identified and
   * §8bo confirmed on two moves at two seeds.
   *
   * It is validated by `validateStoryboardCameraDestination` and DROPPED when it
   * fails, because a relational phrase is not merely weak: §8bo measured the
   * model resolving one by drawing a man standing in a hole cut in the ceiling.
   */
  readonly cameraDestination?: string;
  /*
   * HOW LONG THIS PANEL IS HELD. Planning data, and NOT in the source snapshot.
   *
   * The snapshot's own rule is "everything that changes the PIXELS, and nothing
   * that does not" -- which is why `beat`, `camera`, `order` and `sceneNumber`
   * are already out of it. A hold changes no pixel either, and putting it in
   * would mark every rendered panel stale on every timing tweak, which is
   * exactly the edit a producer makes most while cutting to music.
   *
   * It DOES carry into the built Shot's `durationSeconds`, which is where it
   * finally costs GPU time.
   *
   * Optional, like every board field added after the first boards were stored:
   * there is no board parser, so a required field would be a lie about records
   * already on disk.
   */
  readonly holdSeconds?: number;
  /*
   * HOW BIG THE SUBJECT IS. Optional, defaulting to "unset", which composes to
   * nothing -- so every panel stored before this existed keeps its exact prompt
   * and its exact digest.
   *
   * Unlike `holdSeconds`, this IS in the source snapshot's reach: it changes the
   * composed prompt, and therefore the pixels. Choosing a size marks the panel
   * for redrawing, which is correct.
   */
  readonly shotSize?: StoryboardShotSize;
  /**
   * NOBODY IS CAST IN THIS PANEL, whatever the scene band declares and whatever
   * its own words name.
   *
   * ONE BIT, and deliberately not a cast list. Cast had six writers when this
   * was written and has two since 2026-09-01 (#58) -- Build, from the band's
   * `sceneCast` united with the names in a panel's prose, and the cast strip,
   * both writing `shot.castMemberIds` -- and a per-panel LIST would add a third
   * implementation of "who inherits from whom". The failure that shape produces is the one this
   * project keeps paying for: two copies of a rule, and the one that drifts is
   * the one without a test.
   *
   * This subtracts and nothing else, which is exactly the case the framing
   * advisory names. A wide establishing shot is often the right picture: the
   * figure is 46 pixels, its identity cannot be read at all, and conditioning
   * it spends the ~24 GiB Qwen lane on a face nobody can resolve. Excluding the
   * cast keeps the shot and drops the cost -- the figure then renders from the
   * panel's own words, which at that size reads the same.
   *
   * NOT in the sketch source snapshot, so setting it re-renders nothing: a
   * sketch draws whatever the panel's words describe and has never known who
   * was cast. It changes the BUILT shot, and only at build time.
   *
   * Absent is the norm and stays absent on disk, so every stored panel is
   * byte-identical to one written before this existed.
   */
  readonly castExcluded?: true;
  /*
   * WHERE IN THE FRAME, and WHAT THE FACE IS DOING. The same contract as
   * `shotSize` above in every respect: optional, defaulting to "unset", which
   * composes to nothing, so every panel stored before these existed keeps its
   * exact prompt and its exact digest -- and, like `shotSize`, both ARE inside
   * the source snapshot's reach, because both change the composed prompt and
   * therefore the pixels. Choosing one marks the panel for redrawing.
   */
  readonly subjectPlacement?: StoryboardSubjectPlacement;
  readonly subjectPosture?: StoryboardSubjectPosture;
  readonly subjectArrows: readonly StoryboardSubjectArrowV1[];
  /**
   * WHAT THE DIRECTOR PLANNED FOR THIS PANEL (design §7.4), present only on a
   * panel a planning pass composed. A board with no planned panel is an
   * ARTIST board and is checked at the artist's severities (design §8.1).
   *
   * OUTSIDE EVERY HASH, like `holdSeconds`: the sketch source snapshot picks
   * its own fields (id, words, seed, the three axes) and the approval content
   * picks its own, so writing a plan moves no panel sha, no CAS token and no
   * approval. The composed words are what reach a model; this records what
   * they were composed FROM, so a check can hold the words to the intent.
   */
  readonly plan?: StoryboardPanelPlanV1;
  /**
   * Film-only exact editorial frames and unvoiced script; source-verified by the projection owner. On a Film board
   * `sceneNumber` is the story unit's band; the Director's scene is `film.directorSceneId` when the timing stores ids.
   */
  readonly film?: FilmPanelMetadataV1;
  /** Set only when a Run settles; null until then. */
  readonly art: StoryboardPanelArtV1 | null;
  /** The exact Run currently owning this panel's render slot. The CAS token. */
  readonly artRunId: string | null;
  /**
   * The last Run to hold the slot, whether it settled or failed.
   *
   * Without it `already-failed` cannot tell WHICH Run failed, so a retried
   * failure report from any Run at all reads as idempotent and a genuinely
   * stale one is swallowed. `item-store.ts` carries the same field as
   * `lastRenderRunId` for the same reason; dropping it here was caught by a test
   * asserting that only the owning Run may report its own failure.
   */
  readonly lastRunId: string | null;
  readonly renderError: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** Who a planned panel shows (design §7.2, §7.5). */
export type StoryboardPanelPresenceV1 =
  | { readonly kind: "none" }
  | { readonly kind: "anonymous"; readonly what: string }
  | { readonly kind: "cast"; readonly characterId: string; readonly wardrobe: "upper" | "full" | "hand" | "back" }
  | { readonly kind: "cast-distant"; readonly characterId: string }
  /** Film-only ordered group. Music plan parsers continue to refuse this branch. */
  | { readonly kind: "ensemble"; readonly members: readonly { readonly characterId: string; readonly wardrobe: "upper" | "full" | "hand" | "back" }[] };

/** A planned head direction (design §7.2); null when the panel declares none. */
export type StoryboardPlannedHead =
  | "profile-left" | "profile-right" | "three-quarter-left" | "three-quarter-right" | "from-behind" | "to-camera";

/** A planned frame (design §7.2), as the Shot Spec declared it. */
export type StoryboardPlannedFrame =
  | { readonly kind: "size"; readonly size: "wide" | "medium" | "close" | "detail" }
  | { readonly kind: "fill"; readonly subject: string; readonly viewpoint: "above" | "below" | "level" | "side" }
  | { readonly kind: "open"; readonly distance: "extreme-wide" | "wide" | "medium" }
  | { readonly kind: "overhead"; readonly subject: string };

/**
 * A planned panel's MOTION (design §7.7, S29): what the clip does, owned by the
 * plan. The build composes the clip words from it (`director-motion.ts`)
 * instead of prepending the sketch words, and a refresh holds the shot to it.
 */
export interface StoryboardPlannedMotionV1 {
  /** The subject's one action, by form and pronoun; null with nobody in shot. */
  readonly subject: string | null;
  /** What the world does, one line per measured layer at most. */
  readonly envStems: readonly string[];
  /** Travel toward or away from the destination (`DIRECTOR_MOTION_MOVES`). */
  readonly move: "push-in" | "pull-back";
  /** A piece of the place's furniture, named: where the view travels. */
  readonly destination: string | null;
  /** The measured layers playing under this panel's section. No layer, no environment line. */
  readonly layers?: readonly string[];
  /** Film world motion is declared by the scene, with no fabricated musical layers. */
  readonly basis?: "film";
  /**
   * A SET PIECE'S EVENT, as its bridge clip says it (the set-piece design,
   * 2026-09-26): one to three sentences in time order, ending on the landing's
   * state, with no camera, speed or music word. When the shot renders on the
   * bridge lane these are its WHOLE clip text (`directorMotionParts`); a
   * bridge the build refuses renders two-stage from the lines above. Optional
   * on read: absent on every panel planned before set pieces.
   */
  readonly event?: string;
}

/** The longest event line a plan stores. */
export const STORYBOARD_EVENT_MAX_CHARS = 1_200;

/**
 * THE LANES A PLAN MAY ASK FOR, one list for every reader: the Shot Spec, the
 * section plan and the store's plan validator. The build decides what a shot
 * renders on (`directorPanelLane` in `director-motion.ts`):
 *
 *   i2v          a hard cut with its own move, on the two-stage lane;
 *   bridge       the take ends on the NEXT panel's picture (§8at, §8bq);
 *   slow-motion  high-speed slow motion of the action (`ltx25-i2v-speed`,
 *                §8bk); named as the motion capability is;
 *   cinemagraph  recorded, never rendered, until H17 is measured.
 */
export const STORYBOARD_PLANNED_LANES = ["i2v", "cinemagraph", "bridge", "slow-motion"] as const;

/** The lane a planned shot asked for; the build decides what it renders on (`director-motion.ts`). */
export type StoryboardPlannedLane = (typeof STORYBOARD_PLANNED_LANES)[number];

/**
 * A LANDING (MEASURED_REFERENCE §8bw): a planned slot whose picture is the
 * PREVIOUS slot's picture with ONE change, reached by a bridge from that slot.
 * A bridge interpolates only what differs between its two pictures, so a
 * landing drawn separately arrives as a dissolve or a cut, and one EDITED from
 * the opening transforms in place across the whole take.
 *
 *   change  one sentence of picture words: what the opening has become ("A
 *           blinding white light now burns inside the lump of terracotta clay
 *           and shines out through deep splits across its surface.");
 *   keeps   the nouns of the opening that stay ("the wheel", "the shelves",
 *           "the window").
 *
 * The still binds `composeLandingInstruction` (`director-still.ts`) over the
 * previous shot's accepted still, and nothing else. Optional on read
 * everywhere: absent (or null) is every slot planned before landings existed.
 */
export interface StoryboardPlannedLandingV1 {
  readonly change: string;
  readonly keeps: readonly string[];
}

/** The longest landing change and keep a plan stores. */
export const STORYBOARD_LANDING_CHANGE_MAX_CHARS = 600;
export const STORYBOARD_LANDING_KEEP_MAX_CHARS = 120;
export const STORYBOARD_LANDING_MAX_KEEPS = 12;

/**
 * The landing a value describes when it is WELL FORMED, else null: a change of
 * picture words and at least one thing that stays, each within its length. A
 * landing with nothing kept composes "The  stay exactly as they are.", so it is
 * not one. Never throws; client-safe.
 */
export function storyboardPlannedLanding(value: unknown): StoryboardPlannedLandingV1 | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const change = raw.change;
  const keeps = raw.keeps;
  if (typeof change !== "string" || !change.trim() || change.length > STORYBOARD_LANDING_CHANGE_MAX_CHARS) return null;
  if (!Array.isArray(keeps) || keeps.length === 0 || keeps.length > STORYBOARD_LANDING_MAX_KEEPS) return null;
  if (keeps.some((keep) => typeof keep !== "string" || !keep.trim() || keep.length > STORYBOARD_LANDING_KEEP_MAX_CHARS)) return null;
  return { change, keeps: keeps as string[] };
}

/**
 * A planned panel's record of intent (design §7.4). Written by the planning
 * composer; read by the board checks, which hold the composed words to it.
 *
 * `composedSha256` is the sha of the `sketchPrompt` the composer wrote. When
 * the panel's words no longer hash to it, a person has edited them, and the
 * structured claims below (presence, head, placement, gaze) are no longer
 * checked against them: only the text rules apply (design §7.4, R7).
 */
export interface StoryboardPanelPlanV1 {
  readonly artifactId: string;
  readonly slot: number;
  readonly placeId: string | null;
  readonly facetId: string | null;
  readonly presence: StoryboardPanelPresenceV1;
  readonly composerVersion: string;
  readonly timing: "bars" | "frames";
  readonly composedSha256: string;
  /* The Shot Spec fields a check needs; absent means "not declared". */
  readonly head?: StoryboardPlannedHead | null;
  readonly placement?: "left" | "right" | "centre" | "unset";
  readonly gazeTarget?: string | null;
  readonly props?: readonly string[];
  /** This panel's hold crosses its section boundary on purpose (design T4, Q2). */
  readonly bridgesBoundary?: boolean;
  /**
   * How the composed words refer to who is in shot ("The man"), for the build:
   * the keyframe composer adds a person to a cast panel whose words name
   * nobody, and places an arrow's mover by name. A planned panel must do both
   * by FORM, never by name (R3), so the build reads this instead of the cast
   * member's name. Absent when nobody is in shot.
   */
  readonly referent?: string;
  /**
   * The panel fields a person changed after the Director wrote the panel,
   * stamped by `updateStoryboardPanel` (never by a browser). "sketchPrompt"
   * here means the words are the artist's (R7) even where the server cannot
   * hash them; any entry means a recompose would overwrite someone's work --
   * an arrow, a motion line, a hold -- and must be confirmed.
   */
  readonly artistEdits?: readonly string[];
  /* The Shot Spec's frame, motion and lane (design §7.2, §7.6, §7.7): what the still and the clip are composed from. */
  readonly frame?: StoryboardPlannedFrame;
  readonly motion?: StoryboardPlannedMotionV1;
  readonly lane?: StoryboardPlannedLane;
  /**
   * This slot is a LANDING (`StoryboardPlannedLandingV1`): its still is the
   * previous slot's still with this one change. Absent or null is a slot drawn
   * from its own words, as every slot was before.
   */
  readonly landing?: StoryboardPlannedLandingV1 | null;
}

/**
 * THE ARTIST'S WORDS, WITHOUT A HASH: the panel was planned and a person has
 * since edited its words through the store. Client-safe, so the browser and
 * the build agree on the common case; the server also compares the words'
 * sha with `composedSha256` (`storyboardPanelArtistEdited`), which catches an
 * edit through any other writer.
 */
export function storyboardPanelWordsMarkedEdited(panel: Pick<StoryboardPanelV1, "plan">): boolean {
  return (panel.plan?.artistEdits ?? []).includes("sketchPrompt");
}

/**
 * THE PLAN THE BUILD STILL TRUSTS: the panel's plan while its words are the
 * Director's, else null. A panel whose words a person edited is cast and
 * moved from its words like any hand panel (R7).
 *
 * ONE RULE FOR THE BUILD AND THE BOARD. `planStoryboardShots` casts and
 * composes the clip from this, and the board's arrows and captions read it
 * through `storyboardPanelMotionDisplay`, so what the board shows a planned
 * panel doing is what its clip is written to do. The two read different
 * fields before (2026-09-25): the build read `plan.motion`, and every arrow
 * and caption read `panel.camera`, which a Director panel keeps at "static"
 * by design, so a board whose clips all travel showed no camera at all.
 *
 * `handEditedPanelIds` is the server's hash check
 * (`storyboardHandEditedPanelIds`); without it only an edit the store
 * recorded (`plan.artistEdits`) demotes a plan, which is the common case.
 */
export function storyboardTrustedPanelPlan(
  panel: Pick<StoryboardPanelV1, "id" | "plan">,
  handEditedPanelIds: ReadonlySet<string> | readonly string[] = [],
): StoryboardPanelPlanV1 | null {
  if (!panel.plan || storyboardPanelWordsMarkedEdited(panel)) return null;
  const handEdited = Array.isArray(handEditedPanelIds)
    ? (handEditedPanelIds as readonly string[]).includes(panel.id)
    : (handEditedPanelIds as ReadonlySet<string>).has(panel.id);
  return handEdited ? null : panel.plan;
}

/**
 * A PANEL THAT IS NEVER SKETCHED: the Director planned it as a DERIVED LANDING
 * (MEASURED_REFERENCE §8bw), whose still is an edit of its opening's still and
 * never drawn from a sketch of its own (`bindDirectorStills`). A drawing of it
 * would bind nothing and cost a GPU pass, and waiting for one would hold the
 * board's "every panel is drawn" forever. The card shows the opening's drawing
 * and the change instead. A panel whose words a person edited is theirs again
 * and is sketched like any other. Client-safe.
 */
export function storyboardPanelIsDerivedLanding(
  panel: Pick<StoryboardPanelV1, "id" | "plan">,
  handEditedPanelIds: ReadonlySet<string> | readonly string[] = [],
): boolean {
  const plan = storyboardTrustedPanelPlan(panel, handEditedPanelIds);
  return !!plan && storyboardPlannedLanding(plan.landing) !== null;
}

/**
 * WHAT THE BOARD SHOWS FOR A DERIVED LANDING (the set-piece design,
 * 2026-09-26): its opening's panel -- the one its plan pairs it with, the
 * same shots artifact, the slot before -- whose drawing stands for it, and
 * the one change its still will be edited with. Null for any other panel, or
 * when the opening's panel is gone. Client-safe.
 */
export function storyboardLandingPreview(
  board: Pick<StoryboardBoardV1, "panels">,
  panel: Pick<StoryboardPanelV1, "id" | "plan">,
  handEditedPanelIds: ReadonlySet<string> | readonly string[] = [],
): { readonly opening: StoryboardPanelV1; readonly change: string } | null {
  if (!storyboardPanelIsDerivedLanding(panel, handEditedPanelIds)) return null;
  const plan = panel.plan!;
  const landing = storyboardPlannedLanding(plan.landing);
  const opening = board.panels.find((candidate) => candidate.id !== panel.id
    && candidate.plan?.artifactId === plan.artifactId && candidate.plan.slot === plan.slot - 1) ?? null;
  return opening && landing ? { opening, change: landing.change } : null;
}

const PLANNED_HEADS: readonly StoryboardPlannedHead[] = [
  "profile-left", "profile-right", "three-quarter-left", "three-quarter-right", "from-behind", "to-camera",
];

function plannedFrame(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const frame = value as Record<string, unknown>;
  const words = (entry: unknown) => typeof entry === "string" && entry.trim().length > 0 && entry.length <= 200;
  switch (frame.kind) {
    case "size": return ["wide", "medium", "close", "detail"].includes(frame.size as string);
    case "fill": return words(frame.subject) && ["above", "below", "level", "side"].includes(frame.viewpoint as string);
    case "open": return ["extreme-wide", "wide", "medium"].includes(frame.distance as string);
    case "overhead": return words(frame.subject);
    default: return false;
  }
}

function plannedMotion(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const motion = value as Record<string, unknown>;
  const words = (entry: unknown) => typeof entry === "string" && entry.trim().length > 0 && entry.length <= 400;
  const list = (entry: unknown, max: number) => Array.isArray(entry) && entry.length <= max && entry.every(words);
  return (motion.subject === null || words(motion.subject))
    && list(motion.envStems, 16)
    && ["push-in", "pull-back"].includes(motion.move as string)
    && (motion.destination === null || words(motion.destination))
    && (motion.basis === "film" ? motion.layers === undefined && (motion.envStems as unknown[]).length <= 2 && Array.from(motion.envStems as unknown[]).every(words) : motion.basis === undefined && list(motion.layers, 16))
    && (motion.event === undefined || (typeof motion.event === "string" && motion.event.trim().length > 0 && motion.event.length <= STORYBOARD_EVENT_MAX_CHARS));
}

/**
 * A plan a writer is about to store, checked: null when it is not one. The
 * store writes a plan only through `replaceStoryboardSection`, and only after
 * this; nothing a browser sends reaches it (`STORYBOARD_PANEL_EDIT_FIELDS`
 * does not list it). Never throws.
 */
export function parseStoryboardPanelPlan(value: unknown): StoryboardPanelPlanV1 | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const text = (entry: unknown, max = 200) => typeof entry === "string" && entry.trim().length > 0 && entry.length <= max;
  const nullableText = (entry: unknown) => entry === null || text(entry);
  if (!text(raw.artifactId) || !text(raw.composerVersion, 64) || !["bars", "frames"].includes(raw.timing as string)) return null;
  if (typeof raw.slot !== "number" || !Number.isInteger(raw.slot) || raw.slot < 0) return null;
  if (!nullableText(raw.placeId) || !nullableText(raw.facetId)) return null;
  if (typeof raw.composedSha256 !== "string" || !/^[0-9a-f]{64}$/.test(raw.composedSha256)) return null;
  const presence = raw.presence as Record<string, unknown> | null;
  if (!presence || typeof presence !== "object") return null;
  switch (presence.kind) {
    case "none":
      break;
    case "anonymous":
      if (!text(presence.what)) return null;
      break;
    case "cast":
      if (!text(presence.characterId) || !["upper", "full", "hand", "back"].includes(presence.wardrobe as string)) return null;
      break;
    case "cast-distant":
      if (!text(presence.characterId)) return null;
      break;
    case "ensemble": {
      if (raw.timing !== "frames" || !Array.isArray(presence.members) || presence.members.length !== CAST_POLICY_LIMIT.ensemble) return null;
      const members = Array.from(presence.members);
      if (members.some((member) => !member || typeof member !== "object" || !text(member.characterId) || !["upper", "full", "hand", "back"].includes(member.wardrobe))) return null;
      if (new Set(members.map((member) => member.characterId)).size !== members.length) return null;
      break;
    }
    default:
      return null;
  }
  if (raw.head !== undefined && raw.head !== null && !PLANNED_HEADS.includes(raw.head as StoryboardPlannedHead)) return null;
  if (raw.placement !== undefined && !["left", "right", "centre", "unset"].includes(raw.placement as string)) return null;
  if (raw.gazeTarget !== undefined && !nullableText(raw.gazeTarget)) return null;
  if (raw.props !== undefined && (!Array.isArray(raw.props) || raw.props.some((entry) => !text(entry, 64)))) return null;
  if (raw.bridgesBoundary !== undefined && typeof raw.bridgesBoundary !== "boolean") return null;
  if (raw.referent !== undefined && !text(raw.referent, 120)) return null;
  if (raw.artistEdits !== undefined && (!Array.isArray(raw.artistEdits) || raw.artistEdits.some((entry) => !text(entry, 64)))) return null;
  if (raw.frame !== undefined && !plannedFrame(raw.frame)) return null;
  if (raw.motion !== undefined && !plannedMotion(raw.motion)) return null;
  if (raw.motion && (raw.motion as { basis?: unknown }).basis === "film" && raw.timing !== "frames") return null;
  if (raw.lane !== undefined && !(STORYBOARD_PLANNED_LANES as readonly string[]).includes(raw.lane as string)) return null;
  if (raw.landing !== undefined && raw.landing !== null && !storyboardPlannedLanding(raw.landing)) return null;
  return raw as unknown as StoryboardPanelPlanV1;
}

/**
 * THE LAST MP4 RENDERED FROM THIS BOARD (#77's second pass, 2026-09-02): every
 * panel's sketch held for its hold, the project song underneath, cut to the
 * sum of the holds. A pointer at bytes in ComfyUI output, like panel art.
 * NOT A HASHED SURFACE: nothing about a panel's pixels depends on whether the
 * board was played, and the board is invisible to every source snapshot.
 */
export interface StoryboardAnimaticV1 {
  readonly ref: ComfyRef;
  readonly createdAt: string;
  /** The planned length: the sum of the holds at render time. */
  readonly seconds: number;
  readonly panelCount: number;
  /** Panels rendered as a blank card: no sketch yet, or the sketch file missing on disk. */
  readonly blankPanels: number;
  /** The song it was cut against, by name, or null when it was silent. */
  readonly song: string | null;
}

export interface StoryboardSheetV1 {
  /** A few lines saying what this piece is, before the panels. */
  readonly synopsis?: string;
  /** Words, separated however the artist likes: "Primordial · Vast · Curious". */
  readonly mood?: string;
  /** What these panels must achieve, in one or two sentences. */
  readonly sceneGoal?: string;
  /** The strip under the panels: what this piece establishes, checked against the story. */
  readonly validation?: string;
  /** What the last frame hands to whatever comes next. */
  readonly handoff?: string;
}

/** One BLOCK finding a person approved over, with the note they wrote (#175, rule A2). */
export interface StoryboardApprovalAcknowledgementV1 {
  readonly code: string;
  /** The panel the finding is about, or null for a board-wide rule. */
  readonly panelId: string | null;
  readonly note: string;
  /**
   * What the finding observed when it was acknowledged (P2: the names). The
   * acknowledgement answers THAT finding only; the same rule on the same panel
   * observing something else is open again. Optional so a record without it
   * still parses; it then answers only a finding that observes nothing.
   */
  readonly observed?: string | null;
  /** Which surface acknowledged it. Only ever "artist": a one-shot run never acknowledges. */
  readonly by: string;
}

/** The approval record: who gave it, and exactly what it approved (#175; design §10.4). */
export interface StoryboardBoardApprovalV1 {
  readonly at: string;
  /** "autopilot" is history: the retired one-shot lane wrote it (until 2026-11-23); the store writes only "artist". */
  readonly by: "artist" | "autopilot";
  /** Authority role and actual reviewer differ; absent on historical manual approvals. */
  readonly decisionSource?: { readonly actor: "human" | "agent"; readonly requestId: string; readonly userMessageId: string };
  /** `storyboardBoardContentSha256` of the board, and its song, at the moment of approval. */
  readonly contentSha256: string;
  /** Absent on historical music/hand boards. Film metadata requires its own approval content version. */
  readonly contentVersion?: "film-board@1";
  /** Stable sha of the findings list the approver was shown. */
  readonly findingsSnapshotSha256: string;
  readonly acknowledged: readonly StoryboardApprovalAcknowledgementV1[];
}

export interface StoryboardBoardV1 {
  readonly version: typeof STORYBOARD_BOARD_VERSION;
  readonly id: string;
  readonly title: string;
  readonly panels: readonly StoryboardPanelV1[];
  /*
   * OPTIONAL, and it has to stay that way. There is no board parser and no
   * migration machinery: `readDb` casts stored JSON straight to this type, so a
   * required field here would be a lie about every board already on disk and
   * `.trim()` on it would throw at read time. Absent parses to an empty
   * contract, which composes to nothing, which hashes byte-identically to
   * today -- that is the whole migration.
   */
  readonly styleContract?: StoryboardStyleContractV1 | null;
  /*
   * APPROVAL IS A RECORDED FACT, not a mood: the processor has to be able to run
   * later without re-asking, so "the producer said go" has to survive the click
   * that said it.
   *
   * There is no `approvedBy` because there is no `who` to record. This install
   * has no auth, no session user and no operator record; the one precedent
   * (the style-proof decision route) refuses any actor from the browser and
   * hardcodes a surface name. An invented actor field would be a lie in a
   * planning record.
   *
   * REVOCABLE, and optional for the same reason `styleContract` is: there is no
   * board parser, so every board already on disk has no approval key.
   *
   * Kept beside `approval` below for its existing readers. Every approval now
   * writes both, and the store's one write path clears both when the board's
   * content moves (see `storyboardApprovalState` and `writeDb`).
   */
  readonly approvedAt?: string | null;
  /*
   * WHAT WAS APPROVED, not only when (#175; design §10.4, rule A1).
   *
   * `approvedAt` alone approved nothing in particular: `e20174a7` was approved
   * seven hours before any of its 42 panels existed, and nothing ever cleared
   * it. `contentSha256` binds the approval to the board as it stood, and any
   * content-changing write clears it. `by` is which surface gave it -- the
   * artist's button or a one-shot run -- not a person: this install still has
   * no user to name. Only "artist" is written since 2026-11-23, when the
   * one-shot lane was retired; a stored "autopilot" still reads as its own.
   * `acknowledged` holds the BLOCK findings a person approved over, each with
   * the note they wrote; a machine never writes one.
   *
   * Absent on every board approved before this existed. Such a board stays
   * approved until its first content edit (A7), and is never rewritten on read.
   * In no hashed snapshot and no composed prompt.
   */
  readonly approval?: StoryboardBoardApprovalV1 | null;
  /*
   * Optional, like every board field added after the first boards were stored,
   * and defaulted at READ time by `storyboardBoardSketchFidelity` -- so moving
   * the default later moves every board that never had an opinion, and touches
   * none that did.
   */
  readonly sketchFidelity?: StoryboardSketchFidelity;
  /*
   * WHAT MEDIUM THE PANELS ARE DRAWN IN. Absent on every board written before
   * this existed, and defaulted at READ time exactly like `sketchFidelity`
   * above -- so an unopinionated board composes byte-for-byte what it composed
   * before, and moving the default later would move every board that never had
   * an opinion while touching none that did.
   */
  readonly sketchMedium?: StoryboardSketchMedium;
  /*
   * HOW FIGURES ARE DRAWN (#165, owner 2026-09-14: "these people in the
   * sketches need to be wisps... just like the example we are going off").
   * A per-piece choice beside the sketch style, never a house default: absent
   * reads as "people" and composes nothing, so every stored board draws
   * exactly what it drew.
   */
  readonly sketchFigures?: StoryboardSketchFigures;
  /*
   * WHICH ENGINE DRAWS THE PANELS (owner, 2026-09-04: "two options, quick
   * sketch and qwen sketch, cause some people might not want detailed").
   * Absent on every board written before this existed and defaulted at read
   * time to "quick", the z-image lane, so nothing stored moves. "reference"
   * is Qwen-Image-Edit with the board's own anchor sheet as Image 1, the style
   * authority, and the official character as Image 2 when the panel names one.
   */
  readonly sketchEngine?: StoryboardSketchEngine;
  /*
   * THE ANCHOR: one panel of the artist's own reference sheet, uploaded once,
   * hash-bound into every reference-engine sketch as its Image 1. Null or
   * absent means the reference engine cannot draw and says so.
   */
  readonly sketchAnchor?: StoryboardSketchAnchorV1 | null;
  /*
   * WHO IS IN EACH SCENE, keyed by scene number, set once for the whole band.
   *
   * Exists because name-matching alone is not reliable enough to plan a film
   * on. Measured 2026-08-27 across four generations of one concept explicitly
   * about a single performer: he was named in 5, 5, 2 and 7 panels of 9. The
   * model honours "most panels should feature them" between 22% and 78% of the
   * time, so a producer who wants a scene to be about somebody needs to be able
   * to SAY so rather than hope the prose did.
   *
   * PLANNING ONLY, and outside the panel source snapshot: it changes no sketch,
   * because the sketch draws whatever the panel's own words describe. What it
   * changes is the built Shot's cast and its KEYFRAME prompt.
   */
  readonly sceneCast?: Readonly<Record<string, readonly string[]>>;
  /**
   * WHERE EACH SCENE IS, said once for the band, as prompt words (#58).
   *
   * The other half of the scene band header. `sceneCast` says who; this says
   * where -- and it is words, never a location id, because #57 deleted id
   * binding on purpose and the render lane resolves nothing. A producer types
   * "the rooftop at dusk, wet gravel, the city below" once and every panel of
   * the band composes it, so they never write the place into nine prompts and
   * watch three of them drift.
   *
   * HASHED, unlike `sceneCast`, and deliberately so: the setting changes what a
   * sketch SHOWS, so it rides inside `composedPrompt`, which is already the
   * panel's source token. Changing a band's setting therefore marks that band's
   * sketches stale and they redraw on request -- the snapshot rule working as
   * written, since the pixels change. It is NOT a new snapshot key: an absent
   * setting composes to the exact bytes that existed before this field did, so
   * no stored panel staled when it shipped (the same argument the style
   * contract made on 2026-08-27).
   *
   * Because it is hashed it takes the same in-flight refusal the contract
   * takes: it cannot be saved while a panel of that band is sketching.
   *
   * Keyed by scene number as a string, like `sceneCast`, and pruned with it
   * when a band empties.
   */
  readonly sceneSetting?: Readonly<Record<string, string>>;
  /** See `StoryboardAnimaticV1`. Optional for the same reason every board field is: no parser, no migration. */
  readonly animatic?: StoryboardAnimaticV1 | null;
  /**
   * THE SHEET (#110): the rail and the strip around the panels when the board
   * prints as one page per nine panels, the way `public/sample-storypack`
   * shows it. Text only, none of it hashed, none of it reaching a render.
   */
  readonly sheet?: StoryboardSheetV1 | null;
  /**
   * THE WORLDS THE DIRECTOR DESIGNED (#118), replaced as a set each time the
   * artist asks again. Not hashed by any snapshot; the concept lane hashes
   * each concept's own four blocks and seed.
   */
  readonly concepts?: readonly StoryboardConceptV1[] | null;
  /** The treatment read back as a card (2026-09-02); replaced whole each time the Director is asked again. */
  readonly treatmentCard?: StoryboardTreatmentCardV1 | null;
  /** Direction A / B / C (#167): written before anything is generated; choosing one writes the card and the look. */
  readonly directions?: StoryboardDirectionsV1 | null;
  /** The casting cards (#130): people and places proposed under the locked look; replaced as a set when asked again. */
  readonly casting?: readonly StoryboardCastingCardV1[] | null;
  /** The Director's reasoning behind the current casting set. */
  readonly castingThinking?: string | null;
  /** How much of the treatment the current casting set was read from (#151). */
  readonly castingRead?: StoryboardSourceReadV1 | null;
  /*
   * THE THREE CREATIVE DIRECTIONS, kept (#80, pipeline stage 3).
   *
   * `proposeStoryboardStyleContracts` asks the brain for three style contracts
   * tailored to this piece's concept, each matched to a named look in the
   * catalog. They lived in `useState` inside the style editor and evaporated
   * when the panel closed, so the producer read three paragraphs, chose from
   * prose, and no other surface could ever show them -- which is why Compare
   * Looks went on comparing eight generic catalog looks instead of the three
   * written for this board.
   *
   * NOT A HASHED SURFACE. A panel's digest comes from its composed prompt,
   * which reads the ADOPTED contract; candidates sitting beside it change no
   * composition. Absent on every board written before this, and absent parses
   * to none, so nothing restages.
   */
  readonly styleCandidates?: readonly StoryboardStyleCandidate[];
  /*
   * STAGE 4, THE CONFIRMATION. Which direction the producer chose, and when.
   *
   * `approvedAt` records the storyboard confirm at stage 12 for exactly this
   * reason -- "the producer said go" has to survive the click that said it, so
   * a processor can run later without re-asking. The creative direction had no
   * equivalent: adopting set a draft and saving wrote a contract, and nothing
   * downstream could tell a chosen direction from a default.
   */
  readonly styleConfirmedAt?: string | null;
  readonly styleConfirmedCandidate?: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface StoryboardCameraMoveSpec {
  readonly id: StoryboardCameraMoveId;
  /** Caption text, right of the pipe. */
  readonly label: string;
  /**
   * Which layer of the producer's grammar this move belongs to. `camera` draws
   * blue arrows; `subject` names a move the camera does not make, where the red
   * arrows carry the meaning; `none` is a genuinely locked-off frame.
   */
  readonly layer: "camera" | "subject" | "none";
  /**
   * The blue arrows, DERIVED from the move rather than stored per panel.
   * Deriving them is what keeps the enum authoritative: a caption and its
   * drawing cannot disagree if only one of them is authored.
   */
  readonly arrows: readonly StoryboardArrowV1[];
  /**
   * The one sentence this move compiles to in a Shot's clip text.
   * `composeStoryboardMotionPrompt` closes the clip text with it; the SKETCH
   * composer never sees it, and a test holds that.
   *
   * It is written down now because the wording matters and is measured: AGENTS
   * .md records that a clause merely NAMING the camera moved the camera far
   * enough to evict a performer from frame. So these are deliberately plain,
   * and several are lifted verbatim from the shipped `CAMERA_PRESETS` so the two
   * vocabularies cannot drift apart in wording.
   *
   * `static` is null because a locked-off camera is a MARKER in the guided
   * contract (`GuidedStaticCameraField`), not a sentence.
   *
   * EVERY MOVING PHRASE SAYS WHEN THE MOVE STARTS AND HOW THE FRAME ENDS
   * (2026-09-02). The vendor's prompting guide, both the open-source and the
   * API copy: "specify how and when the camera moves; describing how subjects
   * appear after the movement helps the model complete the motion accurately".
   * The first wording stopped at "then holds", which names the end of the MOVE
   * and says nothing about the PICTURE it ends on, so a push-in over a small
   * figure was free to end anywhere. The after-state is generic on purpose:
   * "the subject", never a name (a name in clip text is sung), and no shot-size
   * word, because the start frame owns composition and the reference's section
   * 7 measured a framing word only ever zooming IN. A test asserts each moving
   * phrase carries its ending.
   */
  readonly clipPhrase: string | null;
  /**
   * The same sentence with a slot for a CONCRETE DESTINATION drawn from this
   * shot's own location, used instead of `clipPhrase` when a panel supplies one.
   *
   * MEASURED, and the mechanism is not what the first measurement said (§8bo).
   * §8as found that naming furniture the model can find in the picture produces
   * a directed move where an abstract relation does not, and that replicated on
   * two moves at two seeds: the concrete cell ended on the named chain-link
   * fence and pillar, the abstract cell left the camera where it started while
   * the subject walked out of frame.
   *
   * What did NOT replicate is §8as's explanation. It said an abstract relation
   * "falls back on the default pull-back"; no cell pulled back. Instead
   * "ending on WHAT STANDS ABOVE the opening frame" tilted up and DREW A MAN
   * STANDING IN AN APERTURE CUT INTO THE CEILING, at two independent seeds.
   * That is §8ag's law in a camera clause — the model ADDS rather than
   * TRANSFORMS, so it resolves the relation by rendering something that
   * satisfies it. Hence `validateStoryboardCameraDestination` REJECTS relational
   * phrasing rather than preferring concrete nouns: the failure is a surreal
   * figure in the middle of the shot, not a boring wrong move.
   *
   * NULL ON MOST MOVES, ON PURPOSE. A destination only means something for a
   * move that takes the frame OFF the subject. `push-in` and `pull-back` end on
   * the subject and its surroundings, they are already named in `clipPhrase`,
   * and §8ap measured them executing as written — so they get no slot and
   * nothing here can change a lane that already works.
   *
   * It does NOT solve magnitude. Every tilt in §8bo overshot until the subject
   * left frame whatever the wording. A destination buys WHAT the camera finds,
   * never HOW FAR it travels; that remains §8at's first-and-last-frame problem.
   */
  readonly destinationTemplate?: string | null;
}

/** A camera destination is one short noun phrase, not a sentence. */
export const STORYBOARD_MAX_CAMERA_DESTINATION_CHARS = 120;

/*
 * Each pattern below rejects a phrasing that a RENDER punished, and names the
 * section that measured it. Nothing here is style preference.
 */
const CAMERA_DESTINATION_RELATIONAL =
  /\b(?:what|whatever|whichever|where|wherever|who|whoever|whom|whomever)\b/i;
const CAMERA_DESTINATION_FRAME_SELF =
  /\b(?:frame|framing|shot|screen|off-?screen|viewport|the\s+opening)\b/i;
/** §8t: an equipment noun with no character present becomes the subject and is DRAWN. */
const CAMERA_DESTINATION_EQUIPMENT =
  /\b(?:camera|tripod|dolly|dollies|crane|gimbal|steadicam|lens|rig)\b/i;
/** §8ag: a TRANSFORMED COPY is rendered as an ADDITIONAL FIGURE. */
const CAMERA_DESTINATION_TRANSFORMED_COPY =
  /\b(?:reflection|reflections|mirror|mirrored|silhouette|silhouettes|shadow\s+of|image\s+of)\b/i;

/**
 * Is this destination safe to compose into a camera sentence?
 *
 * Returns a producer-facing reason, or null when the phrase is usable. It is a
 * REFUSAL and not a score, because §8bo measured the cost of letting a
 * relational phrase through: the model draws a figure that satisfies the
 * relation and stands there for the rest of the take.
 *
 * It cannot verify that a noun is actually IN the location — nothing here can,
 * short of looking at the plate — so it does the half that is decidable from
 * the text and leaves the other half to whoever wrote it.
 */
export function validateStoryboardCameraDestination(
  destination: string | null | undefined,
): string | null {
  if (destination == null) return null;
  const text = destination.trim();
  if (text.length === 0) return null;
  if (text.length > STORYBOARD_MAX_CAMERA_DESTINATION_CHARS) {
    return `A camera destination is at most ${STORYBOARD_MAX_CAMERA_DESTINATION_CHARS} characters; this is ${text.length}.`;
  }
  if (CAMERA_DESTINATION_RELATIONAL.test(text)) {
    return "Name the thing, not a relation to it. \u201cwhat stands above the opening frame\u201d was rendered as a man standing in a hole cut in the ceiling, at two seeds (MEASURED_REFERENCE \u00a78bo). Write what is actually in the location: \u201cthe concrete ceiling and the lamps burning above\u201d.";
  }
  if (CAMERA_DESTINATION_FRAME_SELF.test(text)) {
    return "A camera destination cannot refer to the frame or the shot itself; the model has no picture of those. Name something in the location instead.";
  }
  if (CAMERA_DESTINATION_EQUIPMENT.test(text)) {
    return "No camera equipment in a destination \u2014 an equipment noun gets DRAWN into the scene (MEASURED_REFERENCE \u00a78t). Name what the camera looks at, never the camera.";
  }
  if (CAMERA_DESTINATION_TRANSFORMED_COPY.test(text)) {
    return "A reflection, silhouette or mirror image is rendered as an ADDITIONAL FIGURE rather than a transformation (MEASURED_REFERENCE \u00a78ag). Name the thing itself.";
  }
  return null;
}

const CENTRE: StoryboardPointV1 = { x: 0.5, y: 0.5 };

/** An arrow from each edge midpoint toward the centre, `reach` of the way in. */
function inwardArrows(reach: number, yBias = 0): readonly StoryboardArrowV1[] {
  const edges: StoryboardPointV1[] = [
    { x: 0.5, y: 0.06 },
    { x: 0.94, y: 0.5 },
    { x: 0.5, y: 0.94 },
    { x: 0.06, y: 0.5 },
  ];
  return edges.map((from) => ({
    from,
    to: {
      x: from.x + (CENTRE.x - from.x) * reach,
      y: from.y + (CENTRE.y - from.y) * reach + yBias,
    },
  }));
}

/** An arrow from near the centre out toward each corner, `reach` of the way. */
function outwardArrows(reach: number): readonly StoryboardArrowV1[] {
  const corners: StoryboardPointV1[] = [
    { x: 0.06, y: 0.06 },
    { x: 0.94, y: 0.06 },
    { x: 0.94, y: 0.94 },
    { x: 0.06, y: 0.94 },
  ];
  return corners.map((corner) => ({
    from: { x: CENTRE.x + (corner.x - CENTRE.x) * (1 - reach), y: CENTRE.y + (corner.y - CENTRE.y) * (1 - reach) },
    to: corner,
  }));
}

/** One arrow up the middle of the frame, spanning `length` of its height. */
function verticalArrow(length: number): readonly StoryboardArrowV1[] {
  const half = length / 2;
  return [{ from: { x: 0.5, y: 0.5 + half }, to: { x: 0.5, y: 0.5 - half } }];
}

export const STORYBOARD_CAMERA_MOVES: readonly StoryboardCameraMoveSpec[] = Object.freeze([
  { id: "static", label: "static", layer: "none", arrows: [], clipPhrase: null },
  /*
   * ASKING FOR STILLNESS DOES NOT PRODUCE STILLNESS (§8r, §8v).
   *
   * "The camera holds its framing throughout" held across twenty-two clips
   * THREE TIMES IN TEN, and the other seven drifted up to ±50% in BOTH
   * directions — so it is not even a bias that could be compensated for. This
   * model is trained to move the camera; a phrase that names no move leaves it
   * to invent one.
   *
   * What DOES hold a framing is naming a small move and bounding it: the
   * handheld phrasing measured 0.97x, against a 0.43x-1.62x coin flip for the
   * sentence these two used to carry. `CAMERA_MOVES` in presets.ts was moved
   * onto it for the same reason; these are the last two places that still asked
   * for stillness directly.
   *
   * `static` itself stays null on purpose. A null emits NO camera sentence at
   * all, which is a different and better thing than asking for none.
   *
   * Note the reverse direction is unaffected: `storyboardCameraMoveFromText`
   * must still read "holds its framing" as static, because that is what a person
   * or the brain will write regardless of what we emit.
   */
  {
    id: "static-sway",
    label: "static sway",
    layer: "subject",
    arrows: [],
    clipPhrase: HELD_FRAMING_PHRASE,
  },
  {
    id: "static-morph",
    label: "static morph",
    layer: "subject",
    arrows: [],
    clipPhrase: HELD_FRAMING_PHRASE,
  },
  {
    id: "push-in",
    label: "slow push-in",
    layer: "camera",
    arrows: inwardArrows(0.25),
    clipPhrase: "The camera pushes in slowly from the first frame toward the subject and holds, the subject now larger and closer, filling more of the frame.",
  },
  {
    id: "descent-push-in",
    label: "descent push-in",
    layer: "camera",
    arrows: inwardArrows(0.25, 0.08),
    clipPhrase: "The camera pushes in slowly while descending, then holds, now lower and closer, the subject filling more of the frame and met nearer its own level.",
  },
  {
    id: "pull-back",
    label: "slow pull-back",
    layer: "camera",
    arrows: outwardArrows(0.34),
    clipPhrase: "The camera pulls back steadily from the first frame, opening the frame, and settles with the subject now smaller and its surroundings visible around it.",
  },
  {
    id: "crane-pull-back",
    label: "crane pull-back",
    layer: "camera",
    arrows: [...outwardArrows(0.34), ...verticalArrow(0.4)],
    clipPhrase: "The camera pulls back and rises steadily, opening the frame, and settles high and far back, the subject now small below and the whole place around it.",
  },
  {
    id: "pull-back-stops",
    label: "pull-back stops",
    layer: "camera",
    arrows: outwardArrows(0.15),
    clipPhrase: "The camera pulls back a short distance and stops, the subject now a little smaller with a little more of its surroundings in frame.",
  },
  {
    id: "lateral-tracking",
    label: "lateral tracking",
    layer: "camera",
    arrows: [{ from: { x: 0.12, y: 0.5 }, to: { x: 0.88, y: 0.5 } }],
    /*
     * "a part of the place that was out of frame at the start" is BOTH
     * relational and a reference to the frame itself, which is the pair
     * `validateStoryboardCameraDestination` refuses outright. §8bo's valid
     * same-seed pan pair is the direct evidence: the concrete cell ended on the
     * named fence and pillar, this shape left the camera unmoved while the
     * subject walked out.
     */
    clipPhrase: "The camera tracks sideways at a constant speed for the whole shot, new ground entering at the leading edge, the subject now off to one side.",
    destinationTemplate: "The view tracks sideways at a constant speed, new ground entering at the leading edge, ending on {destination}.",
  },
  {
    id: "tilt-up",
    label: "slow tilt up",
    layer: "camera",
    arrows: verticalArrow(0.5),
    /*
     * THIS SENTENCE IS THE ONE THAT HALLUCINATED (§8bo, 2026-09-22).
     * "ending on what stands above the opening frame" tilted the camera up and
     * then DREW A MAN STANDING IN AN APERTURE CUT INTO THE CONCRETE CEILING,
     * held for the rest of the take, at seed 70707 and again at 805581109. The
     * concrete phrasing produced no figure at either of two seeds. It was
     * shipped copy the whole time.
     *
     * The relational clause is therefore GONE. What replaces it states the
     * after-state against the SUBJECT — which is present and concrete — rather
     * than against a relation the model has to resolve by inventing something.
     * That keeps the vendor's "describe how subjects appear after the movement"
     * guidance, which `tests/storyboard-board-types.test.mjs` holds on the data,
     * WITHOUT handing the model a reference to satisfy. When the panel supplies
     * a concrete destination, `destinationTemplate` below is used instead and
     * that IS the measured-good form.
     */
    clipPhrase: "The camera tilts slowly upward and holds, the subject now lower in the frame.",
    destinationTemplate: "The view tilts upward from the subject, ending on {destination}.",
  },
  {
    id: "crane-tilt-up",
    label: "crane tilt up",
    layer: "camera",
    arrows: verticalArrow(0.8),
    /* Same relational clause as `tilt-up`, same removal, same reason (§8bo). */
    clipPhrase: "The camera rises and tilts upward, then holds, now higher and looking up, the subject lower in the frame.",
    destinationTemplate: "The view rises and tilts upward from the subject, ending high and looking up at {destination}.",
  },
  {
    id: "tilt-drift",
    label: "tilt drift",
    layer: "camera",
    arrows: verticalArrow(0.18),
    clipPhrase: "The camera drifts slightly upward and settles, the frame ending a little higher than it began.",
    destinationTemplate: "The view drifts slightly upward and settles, ending a little higher, on {destination}.",
  },
  {
    id: "micro-drift",
    label: "micro drift",
    layer: "camera",
    arrows: verticalArrow(0.08),
    clipPhrase: "The camera drifts almost imperceptibly and settles, the frame ending almost where it began.",
  },
] as const);

const MOVES_BY_ID: ReadonlyMap<string, StoryboardCameraMoveSpec> = new Map(
  STORYBOARD_CAMERA_MOVES.map((move) => [move.id, move]),
);

export function isStoryboardCameraMoveId(value: unknown): value is StoryboardCameraMoveId {
  return typeof value === "string" && MOVES_BY_ID.has(value);
}

/** The spec for a move. Unknown ids fall back to `static`, never to undefined. */
export function storyboardCameraMove(id: StoryboardCameraMoveId): StoryboardCameraMoveSpec {
  return MOVES_BY_ID.get(id) ?? STORYBOARD_CAMERA_MOVES[0];
}

/**
 * The caption, DERIVED from the panel rather than authored twice.
 *
 * The form is the producer's own, byte-for-byte: `#n <beat> | <move>`. Their
 * boards never mix the two halves, so neither does this.
 *
 * `camera` is the move the clip is actually written with, when that is not
 * the panel's own field: a Director panel keeps `camera: "static"` and plans
 * its travel in `plan.motion` (`storyboardPanelMotionDisplay`). A hand panel
 * passes nothing and its caption is exactly what it always was.
 */
export function storyboardPanelCaption(
  panel: Pick<StoryboardPanelV1, "order" | "beat" | "camera">,
  camera: StoryboardCameraMoveId = panel.camera,
): string {
  return `#${panel.order + 1} ${panel.beat.trim()} | ${storyboardCameraMove(camera).label}`;
}

/**
 * The text actually submitted for a panel's sketch art.
 *
 * THE PRODUCER'S WORDS SURVIVE BYTE-FOR-BYTE AS A PREFIX, the same guarantee
 * `composeSheetPrompt` gives on the sheet lane — and, like that one, the panel
 * must DISCLOSE that it composes. AGENTS.md records that telling a producer a
 * box was "the only text the lane submits" was false and had to be corrected.
 *
 * Exclusions are stated POSITIVELY ("a clean unlettered frame", never "no
 * text"), because z-image runs at cfg 1 where a negative is not weak but NOT
 * EVALUATED.
 *
 * NO CAMERA LANGUAGE. A sketch is a still, a camera clause buys nothing in one,
 * and AGENTS.md measured a clause merely naming the camera moving it far enough
 * to evict a performer from frame. The camera enum reaches this function's
 * output nowhere, and a test asserts it.
 */
/**
 * BUMPED 1 -> 2 on 2026-08-27, by the first real render.
 *
 * Version 1 opened with "Storyboard sketch:" and the model read that as an
 * instruction to draw a storyboard PAGE: it returned a large frame, a small
 * inset frame and an empty caption box, all inside ruled borders. Correct
 * reading of the words; wrong thing entirely. A panel is ONE frame, and the
 * board draws the borders and the caption itself.
 *
 * Version 3, 2026-08-27: FIVE PANELS SHARING ONE STYLE SENTENCE CAME BACK IN
 * FIVE DIFFERENT MEDIA -- a grey wash, a coloured architectural drawing with
 * green trees and a yellow platform edge, a photographic grey, a loose pencil,
 * and a line drawing with the paper edge showing. Thematically they cohered:
 * no people, overcast, wet, wide, patient. Visually they looked like five
 * different artists.
 *
 * The cause was a category error in the PROMPT, not in the model. The panels
 * carried the film's colour world -- "cold blue-grey daylight against one warm
 * sodium lamp" -- and the clause asked for monochrome graphite. The model split
 * the difference, differently each time.
 *
 * The fix is NOT to forbid colour words. A producer describing a shot will say
 * what colour the light is, and should. The fix is to make the MEDIUM dominate
 * whatever the subject says, explicitly, so a sketch is a sketch regardless of
 * how the scene is described. A storyboard sketch and a film look are two
 * layers, and only the first one belongs here.
 *
 * Bumping the version is the point of having one: the clause is inside the
 * source snapshot, so this is a visible divergence rather than a silent change
 * of output. Art already rendered under an earlier version stays valid and
 * keeps recording the SHA it was made from.
 */
export const STORYBOARD_SKETCH_STYLE_VERSION = 3 as const;

export const STORYBOARD_SKETCH_STYLE_CLAUSE =
  "Rendered entirely as a black and white graphite pencil drawing on white "
  + "paper: one single continuous scene filling the whole image edge to edge, "
  + "greyscale only, every colour described above drawn instead as a shade of "
  + "grey, loose confident pencil linework, clear silhouettes, plain surfaces and "
  + "blank paper wherever writing would sit.";

/**
 * The panel's own words, then the board's shared language, then the medium.
 *
 * THE ORDER IS LOAD-BEARING AT BOTH ENDS and neither end is a style choice:
 *
 *   The authored prompt stays FIRST and byte-for-byte, which is the same
 *   guarantee `composeSheetPrompt` gives a producer and which
 *   `tests/storyboard-board-types.test.mjs` pins with `startsWith`.
 *
 *   The style clause stays LAST because it says "every colour described above
 *   drawn instead as a shade of grey", and "above" is positional. A contract
 *   placed after it would sit outside that sentence's scope, which is exactly
 *   the five-different-media failure that version 3 was written to fix.
 *
 * So the board's contract goes in the MIDDLE -- inside the clause's reach,
 * behind the producer's own sentence.
 *
 * The contract is OPTIONAL, and an absent or empty one composes to the exact
 * bytes this function produced before it existed. That is deliberate: the
 * composed prompt is inside the panel's CAS token, so a byte-identical
 * composition is what lets this change ship without invalidating a single
 * already-rendered panel on any board that has not authored a contract.
 */
/**
 * THE ONE WAY to get a contract out of a stored board. Every site that hashes,
 * composes or previews a panel must go through this and no other path.
 *
 * Two reasons, both of them failure modes rather than tidiness:
 *
 * 1. Stored boards are UNVALIDATED. `readDb` casts JSON straight to
 *    `StoryboardBoardV1`, so a stored contract can be any shape at all --
 *    including field values long enough to push a composed prompt past the
 *    admission ceiling. Parsing here caps and trims every field the same way on
 *    every side.
 *
 * 2. An EMPTY contract must be indistinguishable from an ABSENT one. Both
 *    collapse to `null` here, so both compose to the exact bytes that existed
 *    before contracts did, and neither invalidates a rendered panel. If one
 *    site returned an empty object where another returned null, the composed
 *    prompts would still match -- but relying on that is how the two sides drift
 *    apart later. Collapse it once, here.
 */
/**
 * The cast a producer declared for one scene band, if any.
 *
 * Tolerant of stored junk for the same reason every other board reader is:
 * there is no board parser, so anything on disk can be any shape.
 */
export function storyboardSceneCast(
  board: Pick<StoryboardBoardV1, "sceneCast"> | null | undefined,
  sceneNumber: number,
): readonly string[] {
  const entry = board?.sceneCast?.[String(sceneNumber)];
  return Array.isArray(entry) ? entry.filter((id) => typeof id === "string" && id) : [];
}

/**
 * The setting a producer declared for one scene band, or "" when none.
 *
 * Trimmed and capped HERE as well as in the store, because this is what every
 * composer reads and a stored value longer than the cap (a hand-edited store,
 * an older build) must compose the same bytes at admission and at claim.
 */
export function storyboardSceneSetting(
  board: Pick<StoryboardBoardV1, "sceneSetting"> | null | undefined,
  sceneNumber: number,
): string {
  const map = board?.sceneSetting;
  /* A string indexed by "1" yields a character, so the map must be a real object first. */
  if (!map || typeof map !== "object" || Array.isArray(map)) return "";
  const entry = (map as Record<string, unknown>)[String(sceneNumber)];
  return typeof entry === "string"
    ? entry.trim().slice(0, STORYBOARD_SCENE_SETTING_MAX_CHARS).trim()
    : "";
}

/**
 * The setting as a clause, seam-stripped exactly as the authored words are, so
 * that "${authored}. ${setting}" never carries a ".." into a hashed prompt.
 * Empty when there is no setting, which is what keeps every older prompt
 * byte-identical.
 */
export function storyboardSceneSettingClause(sceneSetting: string | undefined): string {
  return (sceneSetting ?? "").trim().replace(/[.\s]+$/, "");
}

/**
 * HOW BIG THE SUBJECT IS IN FRAME. The other half of storyboard grammar.
 *
 * A board shipped with thirteen camera MOVES and no shot SIZE, and that gap
 * produced the defect this exists to fix. A board-level staging clause read
 * "wide on the architecture and waist-up on him, his face large" -- two
 * framings at once -- and the two lanes resolved the ambiguity differently:
 * z-image drew a wide side view for the sketch, Qwen composed a waist-up
 * frontal for the keyframe. Same words, same beat, two different shots, so the
 * storyboard predicted nothing.
 *
 * Size is per PANEL because that is what a storyboard is for. The board's
 * staging says what the piece looks like; the panel says what THIS shot is.
 *
 * EVERY PHRASE IS PHYSICAL. AGENTS.md section 9 measured this on the
 * two-reference lane: "close" is not an instruction and "waist-up, filling the
 * frame" is. Face size went 160/173px to 274/234px on that change alone.
 *
 * It reaches BOTH prompts identically, which is the whole point -- the sketch
 * and the keyframe must be told the same thing about framing or the board
 * cannot predict the shot.
 *
 * NOT a camera move, and it must never reach `Shot.cameraMove`: framing is
 * legitimate prompt text, a camera move is the field that blocks both keyframe
 * policies. See `docs/STORYBOARD_CAMERA_MOVE_TRAP.md`.
 */
/**
 * THE THREE PANEL AXES, and one set of machinery for all of them.
 *
 * A panel says three things about the picture that its two lanes must BOTH be
 * told, in the same words: how big the subject is (`shotSize`), where in the
 * frame it sits (`subjectPlacement`), and what the face is doing
 * (`subjectPosture`). Each is a small closed table of {id, label, clause}.
 *
 * WRITTEN ONCE rather than three times, because three copies of a six-line
 * lookup is precisely the arrangement AGENTS.md 8a describes: no scanner sees a
 * second copy, the tests pass because they test the good one, and `tsc` is
 * silent because both compile. `shotSize` was the first and its own lookup was
 * folded into this in the same commit that added the other two.
 *
 * EVERY CLAUSE DESCRIBES THE PICTURE AND NAMES THE SUBJECT. That is the one
 * measured law here (five renders, 2026-08-28, one panel, one seed): a clause
 * that NAMES the shot is ignored, and naming the subject beats naming a body
 * part. The `label` carries the shot-list word a producer picks by; only the
 * clause is physical.
 *
 * EVERY TABLE OPENS WITH `unset`, WHOSE CLAUSE IS EMPTY. That is what let all
 * three ship without staling a single stored panel: an unset axis composes to
 * nothing, so a panel that never chooses is byte-identical to before the axis
 * existed and its digest does not move.
 */
export interface StoryboardPictureChoice<Id extends string> {
  readonly id: Id;
  readonly label: string;
  readonly clause: string;
}

/** The clause for a choice, or "" for `unset` and for anything unrecognised. */
export function storyboardPictureClause<Id extends string>(
  table: readonly StoryboardPictureChoice<Id>[],
  id: Id | undefined,
): string {
  /*
   * An unrecognised id resolves to "" rather than throwing, so a stored panel
   * written by a newer build reads on an older one as a panel that made no
   * choice -- the same fail-open every retired package id in this codebase
   * takes, and the only behaviour that keeps a board legible across a rollback.
   */
  return table.find((entry) => entry.id === (id ?? "unset"))?.clause ?? "";
}

export function isStoryboardPictureChoice<Id extends string>(
  table: readonly StoryboardPictureChoice<Id>[],
  value: unknown,
): value is Id {
  return table.some((entry) => entry.id === value);
}

export type StoryboardShotSize =
  | "unset" | "wide" | "full" | "medium" | "close" | "detail";

export const STORYBOARD_SHOT_SIZES: readonly (StoryboardPictureChoice<StoryboardShotSize> & {
  /**
   * WHAT THE PICTURE LOOKS LIKE, never what the shot is called.
   *
   * Every one of these began "A close shot:", "A wide shot:" -- the way a shot
   * list is written -- and the sketch lane ignored them. Measured 2026-08-28 on
   * one panel, same seed, three renders: the labelled clause produced a
   * medium-wide whether it sat last in the prompt or first, and rewriting the
   * SAME framing physically ("head and shoulders fill the frame, seen from
   * close range, the depot soft behind him") produced a genuine close-up.
   * Position did nothing; wording did everything.
   *
   * Which is AGENTS.md section 9 arriving by a second route. It measured
   * exactly this on the two-hander keyframe: "close" is not an instruction and
   * "waist-up, filling the frame" is, worth 160/173px -> 274/234px of face on
   * the removal of positional staging alone. The label reads to the model as a
   * caption about the image rather than a description of it.
   *
   * The LABEL field keeps the shot-list word, because that is what a producer
   * picks by. Only the clause is physical.
   */
  readonly clause: string;
  /**
   * THE SAME FRAMING WITH NOBODY IN IT (2026-09-02). Every clause above
   * begins "The figure", so a piece that declares it has no people was
   * asking for one in every panel: the owner's nobody run-through drew a
   * small standing figure into its sketches AND its stills, at the centre
   * of the frame, on eleven of twelve shots. Cast is a project fact, so the
   * composers take it as one and pick this clause instead; a cast piece
   * composes byte-for-byte what it always did. Placement and posture are a
   * person's and compose to nothing without one. Each of these is no longer
   * than the longest figure clause, so the admission ceiling does not move.
   */
  readonly emptyClause: string;
})[] = Object.freeze([
  {
    id: "unset",
    label: "unset",
    /* Composes to nothing, so a board that never chooses is byte-identical to
     * before this existed and no rendered panel went stale for it. */
    clause: "",
    emptyClause: "",
  },
  {
    id: "wide",
    label: "wide",
    /*
     * NO ARCHITECTURE (#165). "The architecture" came from a depot board and
     * built walls into every wide panel of a piece set in a void, on both
     * engines; "ground and sky" put a horizon into a world with none. The
     * place is the panel's own words and the look's world; the framing only
     * says how big the subject is and how much of the place is in frame.
     */
    clause: "The figure is small in the frame, with the space around them filling "
      + "most of the picture.",
    emptyClause: "The whole place fills the picture, seen from a distance.",
  },
  {
    id: "full",
    label: "full",
    clause: "The figure fills most of the frame's height, seen head to toe.",
    emptyClause: "The whole of the place fills the frame's height, seen from a middle "
      + "distance, top to bottom.",
  },
  {
    id: "medium",
    label: "medium",
    clause: "The figure fills the frame from the waist up, the face large enough to "
      + "read clearly.",
    emptyClause: "The nearest forms fill the frame from a middle distance, their "
      + "detail large enough to read clearly.",
  },
  {
    id: "close",
    label: "close",
    /*
     * "the background soft behind them" is carried over from the render that
     * worked. Pushing the environment back is part of how a close-up reads, and
     * this lane will otherwise draw a whole depot in perfect focus behind a face.
     */
    clause: "The figure fills the frame from the shoulders up, seen from close range, "
      + "the face large and the background soft behind.",
    emptyClause: "One surface fills the frame, seen from close range, its detail large "
      + "and the background soft behind.",
  },
  {
    id: "detail",
    label: "detail",
    /* Positively phrased: "no full figure" is unread at cfg 1, and cropping in
     * tight enough is what actually excludes one. */
    clause: "The hands and the equipment fill the whole frame, seen from very close "
      + "range, cropped in tightly.",
    emptyClause: "A single feature fills the whole frame, seen from very close range, "
      + "cropped in tightly.",
  },
]);

/**
 * WHERE IN THE FRAME THE SUBJECT SITS.
 *
 * Deliberately a CLOSED TABLE of whole pictures rather than a free-text
 * staging box, and the reason is measured. AGENTS.md section 9: a prompt
 * reading "Zero is on the left behind a DJ controller with headphones around
 * his neck. Bandwidth is on the right at a microphone stand" made the lane
 * build THE EQUIPMENT-OPERATOR AND THE PERSON AS SEPARATE FIGURES -- two seeds,
 * same signature, once producing three principals from a two-person prompt,
 * with a WRONG FACE scoring 0.4445 beside the right one at 0.4640.
 *
 * So free positional staging is a known failure and this table must never grow
 * into one. Each entry places ONE subject and says what the rest of the frame
 * does; nothing here attaches a person to a prop.
 *
 * `together` is the exception and it is the measured-GOOD staging: 8a found
 * that separating two performers to avoid occlusion made both worse, because
 * it shrank every face (Bandwidth 0.3420 -> 0.2690, below the stranger floor).
 * Stage them close and large and accept the overlap.
 */
export type StoryboardSubjectPlacement =
  | "unset" | "centred" | "left" | "right" | "together";

export const STORYBOARD_SUBJECT_PLACEMENTS:
  readonly StoryboardPictureChoice<StoryboardSubjectPlacement>[] = Object.freeze([
    { id: "unset", label: "unset", clause: "" },
    {
      id: "centred",
      label: "centred",
      clause: "The figure is centred in the frame, the space falling away evenly on "
        + "either side.",
    },
    {
      id: "left",
      label: "left",
      clause: "The figure is at the left of the frame, the space opening away to the "
        + "right.",
    },
    {
      id: "right",
      label: "right",
      clause: "The figure is at the right of the frame, the space opening away to the "
        + "left.",
    },
    {
      id: "together",
      label: "together",
      /*
       * The two-hander's measured staging, stated as one picture rather than as
       * two positions -- which is the whole distinction section 9 turns on.
       */
      clause: "The two figures are shoulder to shoulder, close together and overlapping, "
        + "filling the frame between them.",
    },
  ]);

export function storyboardSubjectPlacementClause(
  placement: StoryboardSubjectPlacement | undefined,
): string {
  return storyboardPictureClause(STORYBOARD_SUBJECT_PLACEMENTS, placement);
}

export function isStoryboardSubjectPlacement(
  value: unknown,
): value is StoryboardSubjectPlacement {
  return isStoryboardPictureChoice(STORYBOARD_SUBJECT_PLACEMENTS, value);
}

/**
 * WHAT THE FACE IS DOING, and the axis with the most evidence behind it.
 *
 * This is the residual the shot-size work left named and unfixed: with framing
 * agreed, a sketch and its keyframe still differed because one looked down at
 * the keys and the other looked at camera.
 *
 * IT IS A TEXT FIELD BY MEASUREMENT, NOT BY CONVENIENCE. The obvious
 * alternative -- feed the sketch into the keyframe graph as a reference so the
 * pose carries -- is contradicted by the only direct datum on these weights:
 * `pose-presets.ts` records that Qwen-Image-Edit FOLLOWS a described pose and
 * IGNORES a pose figure fed as a second image (2026-07-09). Described pose is
 * the channel that works.
 *
 * AND POSE IS EXPENSIVE, WHICH IS WHY THE CHOICES CARRY A COST. Head pose is
 * one of the four documented identity confounds. Measured on four
 * single-character takes with anchors, lane and geometry all held
 * (`docs/SINGLE_CHARACTER_BASELINE_2026-08-27.md`):
 *
 *   head up, stage light      clip median 0.4815   16/16 above the floor
 *   head DOWN, side light     clip median 0.3184    5/16
 *
 * and on a shot directed to turn toward a window, `anchorFirst` 0.9456 fell to
 * `anchorLast` 0.0317 on a face that is unmistakably the right man in profile.
 * None of that is drift and none of it is a reason to refuse the choice -- it
 * is a reason to SAY so where the producer is choosing, which is what
 * `identityCost` is for.
 */
export type StoryboardSubjectPosture =
  | "unset" | "to-camera" | "three-quarter" | "profile" | "head-up" | "head-down" | "away";

export const STORYBOARD_SUBJECT_POSTURES: readonly (
  StoryboardPictureChoice<StoryboardSubjectPosture> & {
    /**
     * What this pose is known to cost an identity reading, so a producer picks
     * with the measurement in front of them rather than discovering it in a
     * score afterwards. Advisory only: every one of these is a legitimate shot.
     */
    readonly identityCost: null | string;
  }
)[] = Object.freeze([
  { id: "unset", label: "unset", clause: "", identityCost: null },
  {
    id: "to-camera",
    label: "to camera",
    clause: "The figure faces the camera, the face level and open to it.",
    identityCost: null,
  },
  {
    id: "three-quarter",
    label: "three-quarter",
    clause: "The figure is turned slightly away from the camera, the face at "
      + "three-quarters to it.",
    identityCost: null,
  },
  {
    id: "profile",
    label: "profile",
    clause: "The figure is turned to one side, the face seen in profile.",
    identityCost:
      "A face embedding compares terribly across a frontal-to-profile turn. Measured on "
      + "a shot directed to turn toward a window, identity opened at 0.9456 and ended at "
      + "0.0317 on unmistakably the right man. Read the opening score, not the ending one.",
  },
  {
    id: "head-up",
    label: "head up",
    clause: "The figure's head is raised, the face lifted and angled up into the light.",
    identityCost: null,
  },
  {
    id: "head-down",
    label: "head down",
    clause: "The figure's head is lowered, the face angled down toward their hands.",
    identityCost:
      "The head-down take in the single-character baseline read a 0.3184 median with 5 of "
      + "16 samples above the stranger floor, against 0.4815 and 16 of 16 for the head-up "
      + "one. It recovered within the take, so that is pose and not drift -- but expect a "
      + "low number and do not reshoot on it alone.",
  },
  {
    id: "away",
    label: "away",
    clause: "The figure is turned away from the camera, seen from behind.",
    identityCost:
      "No frontal face means no identity reading at all, not a low one. Fine as a shot, "
      + "and useless as evidence that the right person was rendered.",
  },
]);

export function storyboardSubjectPostureClause(
  posture: StoryboardSubjectPosture | undefined,
): string {
  return storyboardPictureClause(STORYBOARD_SUBJECT_POSTURES, posture);
}

export function isStoryboardSubjectPosture(
  value: unknown,
): value is StoryboardSubjectPosture {
  return isStoryboardPictureChoice(STORYBOARD_SUBJECT_POSTURES, value);
}

/** What a posture is known to cost an identity reading, or null. */
export function storyboardSubjectPostureIdentityCost(
  posture: StoryboardSubjectPosture | undefined,
): string | null {
  return STORYBOARD_SUBJECT_POSTURES
    .find((entry) => entry.id === (posture ?? "unset"))?.identityCost ?? null;
}

export function storyboardShotSizeClause(size: StoryboardShotSize | undefined): string {
  return storyboardPictureClause(STORYBOARD_SHOT_SIZES, size);
}

/** The same size with nobody in the frame; "" for `unset` and for anything unrecognised. */
export function storyboardShotSizeEmptyClause(size: StoryboardShotSize | undefined): string {
  return STORYBOARD_SHOT_SIZES.find((entry) => entry.id === size)?.emptyClause ?? "";
}

export function isStoryboardShotSize(value: unknown): value is StoryboardShotSize {
  return isStoryboardPictureChoice(STORYBOARD_SHOT_SIZES, value);
}

/**
 * ONE CLAMP for every hold anybody writes or reads.
 *
 * The bounds are not decorative. The floor is the SHOT floor: a hold under a
 * second passes board validation and then throws inside `addShot`, which once
 * left a project half-built behind a 500. The ceiling is
 * `LTX25_MEASURED_SAFE_SECONDS` -- the longest take actually rendered on this
 * rig -- so a board cannot be timed around a take the clip lane would refuse at
 * admission, long after every other panel was timed to fit it.
 *
 * Extracted because the same expression had appeared in four places -- the
 * read-time default, the generator's coercion, the fit-to-track scaler and the
 * editor's input -- and a rule with four copies is a rule waiting to disagree
 * with itself. See AGENTS.md 8a.
 *
 * Quarter-seconds: finer than a producer judges by eye, and it keeps stored
 * numbers readable rather than 3.7142857.
 */
export function clampStoryboardHold(seconds: number): number {
  if (!Number.isFinite(seconds)) return STORYBOARD_DEFAULT_HOLD_SECONDS;
  return Math.round(
    Math.min(LTX25_MEASURED_SAFE_SECONDS, Math.max(STORYBOARD_MIN_HOLD_SECONDS, seconds)) * 4,
  ) / 4;
}

/**
 * A panel's hold, defaulted and clamped, for every reader.
 *
 * Centralised because three surfaces need the same answer and would otherwise
 * each invent one: the animatic playing the board, the total-length readout the
 * producer times against, and the processor writing `Shot.durationSeconds`. A
 * disagreement between those three is a cut that plays differently from the one
 * that gets rendered.
 */
export function storyboardPanelHoldSeconds(
  panel: Pick<StoryboardPanelV1, "holdSeconds" | "film"> & { readonly plan?: Pick<StoryboardPanelPlanV1, "timing"> },
): number {
  if (panel.film !== undefined || panel.plan?.timing === "frames") {
    const film = parseFilmPanelMetadata(panel.film);
    // Invalid Film timing is not a two-second/quarter-second hand-board default. Admission/lint reports it.
    return film ? film.durationFrames / film.fps : Number.NaN;
  }
  const raw = panel.holdSeconds;
  if (typeof raw !== "number") return STORYBOARD_DEFAULT_HOLD_SECONDS;
  /*
   * A PLANNED HOLD IS BARS, AND IS USED AS STORED (design §5.7).
   *
   * The composer stores a Director panel's hold as its slot's bars times the
   * bar length, exactly, so a section's panels end on the section's measured
   * boundary. Rounding each to a quarter second here is what made the approved
   * hand board store 214.755 s and build 214.0 s (T3b): three quarters of a
   * second of drift by the last shot. Kept within the take bounds, never
   * rounded. Every panel without a plan -- every board a person made -- reads
   * exactly as it did.
   */
  if (panel.plan?.timing === "bars" && Number.isFinite(raw)) {
    return Math.min(LTX25_MEASURED_SAFE_SECONDS, Math.max(STORYBOARD_MIN_HOLD_SECONDS, raw));
  }
  return clampStoryboardHold(raw);
}

/**
 * Re-time a board to a target length by SCALING every hold, not flattening them.
 *
 * Flattening -- giving every panel `target / count` -- is the obvious version and
 * throws away the producer's work: the whole point of per-panel holds is that an
 * establishing frame earns eight seconds and a cut in a run earns two. Scaling
 * preserves those relationships and only changes the tempo.
 *
 * EXACT FIT IS NOT ALWAYS REACHABLE, and this reports rather than pretends. Every
 * hold is clamped to what a take can actually render (1s to the measured
 * ceiling), so a board of long holds asked to fit a short track will hit the
 * floor and stay longer than asked. The residual is returned so the producer is
 * told, instead of finding out when the last shot runs past the music.
 */
export function scaleStoryboardHolds(
  board: Pick<StoryboardBoardV1, "panels">,
  targetSeconds: number,
): {
  readonly holds: readonly { readonly panelId: string; readonly holdSeconds: number }[];
  readonly totalSeconds: number;
  readonly residualSeconds: number;
} {
  const current = storyboardBoardDurationSeconds(board);
  const ordered = [...board.panels].sort((a, b) => a.order - b.order);
  if (current <= 0 || targetSeconds <= 0 || ordered.length === 0) {
    return { holds: [], totalSeconds: current, residualSeconds: targetSeconds - current };
  }
  const factor = targetSeconds / current;
  const holds = ordered.map((panel) => ({
    panelId: panel.id,
    /* Quarter-seconds: finer than a producer can judge by eye, and it keeps the
     * stored numbers readable rather than 3.7142857. */
    holdSeconds: clampStoryboardHold(storyboardPanelHoldSeconds(panel) * factor),
  }));
  const totalSeconds = holds.reduce((sum, hold) => sum + hold.holdSeconds, 0);
  return { holds, totalSeconds, residualSeconds: targetSeconds - totalSeconds };
}

/** The board's running time, as the animatic would play it. */
export function storyboardBoardDurationSeconds(
  board: Pick<StoryboardBoardV1, "panels">,
): number {
  return board.panels.reduce((total, panel) => total + storyboardPanelHoldSeconds(panel), 0);
}

export interface StoryboardPanelClock {
  readonly panelId: string;
  readonly order: number;
  /** Seconds from the top of the board to this panel's first frame. */
  readonly startSeconds: number;
  /** Seconds from the top of the board to this panel's last frame. */
  readonly endSeconds: number;
}

/**
 * WHERE EACH PANEL SITS IN TIME (#110): the holds summed in board order, so a
 * panel can print "0:28 – 0:56" the way the sample sheet does. Pure, and the
 * same arithmetic the animatic cuts by, so the two cannot disagree.
 */
export function storyboardPanelClocks(
  board: Pick<StoryboardBoardV1, "panels">,
): readonly StoryboardPanelClock[] {
  let cursor = 0;
  return [...board.panels]
    .sort((a, b) => a.order - b.order)
    .map((panel) => {
      const startSeconds = cursor;
      cursor += storyboardPanelHoldSeconds(panel);
      return { panelId: panel.id, order: panel.order, startSeconds, endSeconds: cursor };
    });
}

/** m:ss, rounded down, the way a sheet prints a clock. */
export function storyboardClock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/**
 * HOW FINISHED THE DRAWING IS. A sketch-layer property, never a film one.
 *
 * The medium clause fixed the defect it was written for -- five panels came back
 * in five different media until it dominated the subject -- but it left the
 * panels reading as detailed black-and-white PHOTOGRAPHS rather than drawings.
 * Consistent, which was the goal, and consistently photo-like, which was not a
 * choice anyone made. Some boards want loose thumbnails that read at a glance;
 * others want the detail. That is a producer's call and now has a control.
 *
 * `drawn` COMPOSES TO NOTHING, deliberately. It is the default, so every board
 * that never expresses an opinion produces byte-identical prompts to before this
 * existed -- which is why no style version bump was needed and why not one
 * already-rendered panel went stale. The clause itself is unchanged; this only
 * ever ADDS a sentence.
 */
export type StoryboardSketchFidelity = "loose" | "drawn" | "rendered";

export const STORYBOARD_SKETCH_FIDELITIES: readonly {
  readonly id: StoryboardSketchFidelity;
  readonly label: string;
  readonly hint: string;
  /** Appended AFTER the medium clause, so the clause keeps its "above" scope. */
  readonly clause: string;
}[] = Object.freeze([
  {
    id: "loose",
    label: "loose",
    hint: "Gestural thumbnails. Reads at a glance, fastest to judge a cut from.",
    clause:
      "Drawn loosely and quickly, gestural strokes, only the largest shapes "
      + "resolved, wide areas of bare paper left open.",
  },
  {
    id: "drawn",
    label: "drawn",
    hint: "The default. Confident line work with hatching, in the board's own medium.",
    clause: "",
  },
  {
    id: "rendered",
    label: "rendered",
    hint: "Fully worked up. Slowest to read, closest to the finished frame.",
    clause:
      "Worked up in full, dense continuous tone, careful hatching throughout, "
      + "every surface resolved.",
  },
]);

/** The stored fidelity, defaulted. Anything unrecognised reads as the default. */
/*
 * HOW FIGURES ARE DRAWN IN A SKETCH (#165). People draw sketches in different
 * ways, and the same board can want its beings as the words describe them, as
 * the storyboard formula's proportional silhouettes, or as wisps of light like
 * the Zero and Bandwidth sheets. Said positively, every word: the quick lane
 * samples at CFG 1, where a negative is not read. Any choice but people also
 * frames by the head rather than the face.
 */
export type StoryboardSketchFigures = "people" | "silhouettes" | "wisps";

export const STORYBOARD_SKETCH_FIGURES: readonly {
  readonly id: StoryboardSketchFigures;
  readonly label: string;
  readonly hint: string;
  readonly clause: string;
}[] = Object.freeze([
  {
    id: "people",
    label: "as the words describe them",
    hint: "Figures are drawn however the panel's words describe them.",
    clause: "",
  },
  {
    id: "silhouettes",
    label: "as silhouettes",
    hint: "The storyboard formula: proportional silhouettes with body volume, read by posture and action rather than identity.",
    clause: "Every figure is a proportional silhouette with body volume, its head a smooth rounded shape, read by its posture and its action",
  },
  {
    id: "wisps",
    label: "as wisps",
    hint: "Beings of light, like the Zero and Bandwidth sheets: flowing filaments around a glowing core, a silhouette with body volume.",
    clause: "Every figure is a wisp: a being made of flowing filaments of light around a glowing core in its chest, a proportional silhouette with body volume, its head a smooth glow, fine streams of light trailing from its head and hands",
  },
]);

export function isStoryboardSketchFigures(value: unknown): value is StoryboardSketchFigures {
  return STORYBOARD_SKETCH_FIGURES.some((entry) => entry.id === value);
}

/** The board's figures, defaulted at read time; anything unrecognised reads as people, so nothing stored moves. */
export function storyboardBoardSketchFigures(
  board: Pick<StoryboardBoardV1, "sketchFigures"> | null | undefined,
): StoryboardSketchFigures {
  const stored = board?.sketchFigures;
  return isStoryboardSketchFigures(stored) ? stored : "people";
}

/** The board's medium, defaulted at read time. See `sketchMedium` on the board. */
export function storyboardBoardSketchMedium(
  board: Pick<StoryboardBoardV1, "sketchMedium"> | null | undefined,
): StoryboardSketchMedium {
  const stored = board?.sketchMedium;
  return isStoryboardSketchMedium(stored) ? stored : STORYBOARD_SKETCH_MEDIUM_DEFAULT;
}

/*
 * THE TWO SKETCH ENGINES (2026-09-04). Quick is the z-image lane as it has
 * always been: half a minute a panel, the medium clause carrying the style,
 * and it is the default so nothing stored moves. Reference is
 * Qwen-Image-Edit on the project-keyframe fork: the artist's own sheet panel
 * is Image 1 and the sole authority for medium, stroke, edge, contrast, bloom,
 * palette and density; the official character is Image 2 when the panel puts
 * him in frame. It exists because three rewrites of the flagship clause moved
 * z-image's design, depth and palette and never its finish, and the owner's
 * sheets are a finish: "or if this is a limitation to z-image then have the
 * qwen model generate the sketch, who cares if it takes a while".
 */
export type StoryboardSketchEngine = "quick" | "reference" | StoryboardWordsSketchEngine;

/*
 * THE COMPARISON ENGINES (#165, 2026-09-14). Z-Image Turbo and Qwen-Image-Edit
 * miss scale, count, placement and pose against the owner's own sheets, so
 * three more text-to-image models read the quick sketch's exact composed words
 * and draw the panel: FLUX.2 [klein] 4B distilled and base, and Z-Image Base
 * as the control. Only the model differs from quick, so the sheets compare the
 * models and nothing else. Their weights exist only on the DGX Spark, so they
 * are offered and admitted only there; the owner's comparison decides whether
 * any of them stays.
 */
export type StoryboardWordsSketchEngine = "flux2-klein" | "flux2-klein-base" | "z-image-base";

export const STORYBOARD_SKETCH_ENGINES: readonly {
  readonly id: StoryboardSketchEngine;
  readonly label: string;
  readonly hint: string;
  /**
   * The workflow packages this engine draws with. Which machines run them is
   * declared once, in lib/system/hardware/workflow-hosts.json; the engine
   * inherits it rather than naming a machine itself.
   */
  readonly packages: readonly string[];
}[] = Object.freeze([
  {
    id: "quick",
    label: "quick sketch",
    hint: "z-image, about half a minute a panel. The medium clause carries the style; good for a cut you only need to read.",
    packages: ["z-image-turbo"],
  },
  {
    id: "reference",
    label: "sketch from the reference sheet",
    hint: "Qwen-Image-Edit, minutes a panel. Your own sheet panel is Image 1 and the whole style; the official character is Image 2 when he is in frame.",
    packages: ["qwen-image-edit-2511-project-keyframe", "qwen-image-edit-2511-project-keyframe-two-reference"],
  },
  {
    id: "flux2-klein",
    label: "FLUX.2 klein",
    hint: "FLUX.2 [klein] 4B, distilled: 4 steps. Reads exactly the words the quick sketch reads. DGX Spark only, for the sketch comparison.",
    packages: ["flux2-klein-4b"],
  },
  {
    id: "flux2-klein-base",
    label: "FLUX.2 klein base",
    hint: "FLUX.2 [klein] 4B, base: 20 steps with real guidance. Reads exactly the words the quick sketch reads. DGX Spark only, for the sketch comparison.",
    packages: ["flux2-klein-base-4b"],
  },
  {
    id: "z-image-base",
    label: "Z-Image Base",
    hint: "Z-Image Base: 25 steps with real guidance, the model the quick sketch was distilled from. Reads exactly the quick sketch's words. DGX Spark only, for the sketch comparison.",
    packages: ["z-image-base"],
  },
]);

export const STORYBOARD_SKETCH_ENGINE_DEFAULT: StoryboardSketchEngine = "quick";

/**
 * THE ENGINE A NEW BOARD IS BORN WITH ON THIS MACHINE, or null for the
 * read-time default (2026-09-28). The shot still's `defaultStillEngineOn` rule,
 * for sketches: on the DGX Spark a board is created drawing with FLUX.2 klein
 * base, the model that draws the film's stills there, and never the RTX 5090's
 * words model by default (audit: every Spark panel since 2026-09-25 18:00 was
 * Z-Image Turbo, and 82 klein keyframes edit a Z-Image sketch as Image 1).
 * Written at creation, never read-time, so a board that already exists keeps
 * the engine its sketches and receipts were made with, and the 5090's boards
 * are byte-identical to before (null: nothing stored).
 */
export const STORYBOARD_SKETCH_ENGINE_BORN_ON_SPARK: StoryboardSketchEngine = "flux2-klein-base";

export function storyboardSketchEngineBornOn(
  hardwareProfileId: string | null | undefined,
): StoryboardSketchEngine | null {
  const born = STORYBOARD_SKETCH_ENGINES.find((entry) => entry.id === STORYBOARD_SKETCH_ENGINE_BORN_ON_SPARK);
  return born
    && born.packages.every((id) => workflowPackageHosts(id) !== null)
    && workflowPackagesHostRefusal(born.label, born.packages, hardwareProfileId) === null
    ? born.id
    : null;
}

export function isStoryboardSketchEngine(value: unknown): value is StoryboardSketchEngine {
  return STORYBOARD_SKETCH_ENGINES.some((entry) => entry.id === value);
}

export function isStoryboardWordsSketchEngine(value: unknown): value is StoryboardWordsSketchEngine {
  return value === "flux2-klein" || value === "flux2-klein-base" || value === "z-image-base";
}

/**
 * Why this machine cannot draw with the engine, or null when it can. The
 * server asks when the board's engine is saved, again before admission, and
 * again before the worker prepares the GPU; the picker asks only to decide what
 * to offer. An unknown machine is not a Spark.
 */
export function storyboardSketchEngineHardwareRefusal(
  engine: unknown,
  hardwareProfileId: string | null | undefined,
): string | null {
  const entry = STORYBOARD_SKETCH_ENGINES.find((candidate) => candidate.id === engine);
  if (!entry) return null;
  const refusal = workflowPackagesHostRefusal(entry.label, entry.packages, hardwareProfileId);
  if (!refusal) return null;
  /*
   * Name what THIS machine draws with (2026-09-28). It said "Choose the quick
   * sketch or the reference sheet" on every machine, which on the DGX Spark
   * recommended the very engine ("reference", Qwen) it had just refused.
   */
  const here = STORYBOARD_SKETCH_ENGINES
    .filter((candidate) => workflowPackagesHostRefusal(candidate.label, candidate.packages, hardwareProfileId) === null)
    .map((candidate) => candidate.label);
  return here.length > 0 ? `${refusal} Choose ${here.join(", ")}.` : refusal;
}

/** Whether an engine runs only on some machines, so a picker offers it only where the server says it runs. */
export function storyboardSketchEngineIsHostScoped(engine: StoryboardSketchEngine): boolean {
  return (STORYBOARD_SKETCH_ENGINES.find((entry) => entry.id === engine)?.packages ?? []).some((packageId) => workflowPackageHosts(packageId) !== null);
}

/** The engines this machine can draw with, in the picker's order. */
export function storyboardSketchEnginesOn(hardwareProfileId: string | null | undefined): readonly StoryboardSketchEngine[] {
  return STORYBOARD_SKETCH_ENGINES
    .filter((entry) => storyboardSketchEngineHardwareRefusal(entry.id, hardwareProfileId) === null)
    .map((entry) => entry.id);
}

/** The board's engine, defaulted at read time; anything unrecognised reads as quick. */
export function storyboardBoardSketchEngine(
  board: Pick<StoryboardBoardV1, "sketchEngine"> | null | undefined,
): StoryboardSketchEngine {
  const stored = board?.sketchEngine;
  return isStoryboardSketchEngine(stored) ? stored : STORYBOARD_SKETCH_ENGINE_DEFAULT;
}

/** The uploaded sheet panel the reference engine draws from: bytes in ComfyUI's input tree, named and bound by their hash. */
export interface StoryboardSketchAnchorV1 {
  readonly ref: { readonly filename: string; readonly subfolder: string; readonly type: "input" };
  readonly sha256: string;
  readonly byteLength: number;
  readonly width: number;
  readonly height: number;
  /** The file name the artist gave it, for the card. */
  readonly label: string;
  readonly uploadedAt: string;
}

const ANCHOR_SHA256 = /^[0-9a-f]{64}$/;

/** A stored anchor, or null when the record is not one; a bad record never reaches a sketch. */
export function parseStoryboardSketchAnchor(value: unknown): StoryboardSketchAnchorV1 | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const ref = raw.ref as Record<string, unknown> | undefined;
  if (
    !ref || typeof ref !== "object"
    || typeof ref.filename !== "string" || ref.filename.length === 0
    || typeof ref.subfolder !== "string"
    || ref.type !== "input"
    || typeof raw.sha256 !== "string" || !ANCHOR_SHA256.test(raw.sha256)
    || !Number.isSafeInteger(raw.byteLength) || (raw.byteLength as number) <= 0
    || !Number.isSafeInteger(raw.width) || (raw.width as number) <= 0
    || !Number.isSafeInteger(raw.height) || (raw.height as number) <= 0
    || typeof raw.label !== "string"
    || typeof raw.uploadedAt !== "string"
  ) return null;
  return Object.freeze({
    ref: Object.freeze({ filename: ref.filename, subfolder: ref.subfolder, type: "input" as const }),
    sha256: raw.sha256,
    byteLength: raw.byteLength as number,
    width: raw.width as number,
    height: raw.height as number,
    label: raw.label.slice(0, 120),
    uploadedAt: raw.uploadedAt,
  });
}

/** The board's anchor, or null. */
export function storyboardBoardSketchAnchor(
  board: Pick<StoryboardBoardV1, "sketchAnchor"> | null | undefined,
): StoryboardSketchAnchorV1 | null {
  return parseStoryboardSketchAnchor(board?.sketchAnchor);
}

/**
 * THE REFERENCE ENGINE'S INSTRUCTION. An edit model reads an instruction, not
 * a scene prompt: Image 1 is the whole style (the Style Proof invariant's own
 * words, which held on the Scene Builder), Image 2 is the character when the
 * panel names one, and the panel's words, the band's setting and the
 * contract's world, staging and light say what is in the frame. No medium
 * clause: the sheet IS the medium. No palette line: the sheet's colours rule.
 */
export function composeStoryboardReferenceSketchInstruction(input: {
  readonly panelWords: string;
  readonly styleContract: StoryboardStyleContractV1 | null;
  readonly sceneSetting: string;
  /** The official character the panel puts in frame, or null when nobody is. */
  readonly castName: string | null;
}): string {
  const contract = input.styleContract;
  const parts = [
    "Create one new storyboard panel: a completely new picture, never an edit of Image 1's layout.",
    "Use Image 1 as the sole visual authority for the rendering medium, the stroke, the line and edge treatment, the contrast, the bloom, the palette and the visual density; draw every form in exactly that hand.",
    input.castName
      ? `The character in the frame is the being in Image 2, ${input.castName}: the DESIGN comes from Image 2 alone, the crest, the eyes, the face, the core, the hands, the tail and its colours, kept exactly; only the drawing technique comes from Image 1, never Image 1's figure, its face or its pose.`
      : "Nobody is in the frame; the place alone.",
    /*
     * DEPTH, EVERY TIME (owner, 2026-09-04, on the first sheet sketch: "close
     * but missing background sketching and art, we need depth"). A figure on
     * a bare black ground is not a panel of the sheets; the world is drawn
     * around and behind it at three depths in the same hand.
     */
    "Draw the world around and behind the subject at three depths, the way Image 1's hand draws a place: hatched strokes of the setting close in, structures in the middle distance, a far haze of the finest strokes; never a bare black ground, never an empty frame edge.",
    `THE PANEL: ${input.panelWords.trim()}`,
    input.sceneSetting.trim() ? `WHERE: ${input.sceneSetting.trim()}` : "",
    contract?.world.trim() ? `THE WORLD: ${contract.world.trim()}` : "",
    contract?.staging.trim() ? `STAGING: ${contract.staging.trim()}` : "",
    contract?.light.trim() ? `LIGHT: ${contract.light.trim()}` : "",
    "One coherent image filling the whole frame; no text, lettering, captions, borders or document chrome.",
  ].filter((part) => part.length > 0);
  return parts.join(" ");
}

export function storyboardBoardSketchFidelity(
  board: Pick<StoryboardBoardV1, "sketchFidelity"> | null | undefined,
): StoryboardSketchFidelity {
  const stored = board?.sketchFidelity;
  return STORYBOARD_SKETCH_FIDELITIES.some((entry) => entry.id === stored)
    ? (stored as StoryboardSketchFidelity)
    : "drawn";
}

/*
 * IN THIS FILE rather than its own module, because the composer below and
 * `STORYBOARD_SKETCH_STYLE_CLAUSE` above are both here and a separate module
 * would import this file while this file imported it. Fidelity -- the precedent
 * this follows in every other respect -- lives here for the same reason.
 */
/**
 * WHAT MEDIUM A PANEL IS DRAWN IN.
 *
 * ## The measurement that made this a slot rather than a constant
 *
 * `STORYBOARD_SKETCH_STYLE_CLAUSE` forces black-and-white graphite. Its header
 * records why: five panels sharing one style sentence came back in five
 * different media -- a grey wash, a coloured architectural drawing, a
 * photographic grey, a loose pencil, a line drawing -- and version 3 was written
 * so the MEDIUM dominates whatever the subject says.
 *
 * That fix was the right SHAPE and it was never about colour. Its own comment
 * says so: *"The fix is NOT to forbid colour words... The fix is to make the
 * MEDIUM dominate."* Four of the five failures disagreed with each other INSIDE
 * monochrome, and after the fix shipped the panels still drifted photographic,
 * which is why the fidelity control had to be built. Hue was never the variable.
 *
 * **And version 3 does not hold on a self-luminous palette.** Five panels at
 * fixed seeds, 2026-08-28, board palette "cold cyan against deep violet": 5 of 5
 * came back as genuine graphite drawings WITH the luminous elements in cyan and
 * the city in violet. The clause says "greyscale only, every colour described
 * above drawn instead as a shade of grey" and it lost. The same five seeds under
 * a colour-illustration clause came back as one consistent medium, 5 of 5.
 *
 * So the shipped state was a hybrid nobody chose, and the lesson is not
 * "graphite dominates". It is that a FULLY SPECIFIED medium dominates -- and a
 * colour one is easier to hold than a monochrome one, because it is not fighting
 * every colour word in the prompt.
 *
 * ## Why this stales nothing
 *
 * `graphite` is the default and returns `STORYBOARD_SKETCH_STYLE_CLAUSE`
 * BYTE-FOR-BYTE. A board that expresses no opinion composes exactly what it
 * composed before this file existed, so every stored panel keeps its digest and
 * `STORYBOARD_SKETCH_STYLE_VERSION` stays at 3 -- it is the composition-RULE
 * version, and the rule has not changed. The medium's text rides inside
 * `composedPrompt`, which was already hashed, the same door the style contract
 * and the fidelity clause both use.
 *
 * Choosing a different medium restages that board's panels, which is
 * `staleSketchPanelIds` doing exactly its job.
 *
 * ## Why `graphite-spot-colour` exists
 *
 * Because the graphite arm produced it UNASKED, identically, on all five panels:
 * greyscale paper-and-pencil with colour reserved for the light. Nobody wrote a
 * clause for it and it is arguably the most storyboard-like thing this project
 * has made -- it keeps the sketch honest about being a sketch while carrying the
 * one channel a luminous world cannot lose. Written down so it can be chosen on
 * purpose instead of arrived at by a clause failing.
 */
export type StoryboardSketchMedium =
  | "graphite"
  | "graphite-spot-colour"
  | "luminous-line"
  | "colour-illustration"
  | "zb-filament"
  | "storyboard-pencil"
  | "ink-marker"
  | "blue-line-rough"
  | "charcoal-thumbnail";

/**
 * THE PENCIL BOARD'S IDIOM, in the grammar z-image reads: short treatment
 * tokens, the way the styles page speaks to it. Measured 2026-09-04 on one
 * panel and one seed: these tokens in the trailing slot with the film look
 * withheld drew the owner's sheets' hand (_00011_ to _00014_), where a
 * 90-word prose clause drew a framed neon poster (_00008_). Exported so the
 * pencil medium's clause can be pinned to exactly what was measured.
 */
export const STORYBOARD_PENCIL_SKETCH_IDIOM =
  "scratchboard engraving of light, white pencil hatching and cross-hatching on black "
  + "paper, long-exposure light-painting filaments, fine stipple starfield and drifting "
  + "motes, a faint cyan and gold glow along every stroke, dense linework at every depth";

export const STORYBOARD_SKETCH_MEDIA: readonly {
  readonly id: StoryboardSketchMedium;
  readonly label: string;
  readonly hint: string;
  readonly clause: string;
  /**
   * A FACELESS MEDIUM draws any figure as a silhouette, and the sketch
   * composer says "the head" where the framing clauses say "the face". The
   * sheet formula: identity arrives on the still, from the official
   * character on the conditioned lane, never on the sketch. Absent means the
   * framing composes byte-for-byte as it always did.
   */
  readonly faceless?: true;
}[] = Object.freeze([
  {
    id: "graphite",
    label: "graphite",
    hint: "The default. Pencil on white paper, no colour. Cheapest to read a cut from.",
    /*
     * THE EXISTING CONSTANT, referenced rather than retyped. A copy here would
     * be a second source of the one string whose byte-identity is the reason
     * this shipped without staling anything -- AGENTS.md 8a, and the test
     * asserts the identity rather than trusting this comment.
     */
    clause: STORYBOARD_SKETCH_STYLE_CLAUSE,
  },
  {
    id: "graphite-spot-colour",
    label: "graphite + spot colour",
    hint: "Pencil, with only the light in colour. What the graphite clause already "
      + "does on a luminous world, chosen rather than stumbled into.",
    clause:
      "Rendered as a black and white graphite pencil drawing on white paper with "
      + "spot colour: one single continuous scene filling the whole image edge to "
      + "edge, every surface and material drawn in shades of grey with loose "
      + "confident pencil linework, and colour used only for the light itself -- "
      + "glowing sources, lit edges and what they fall on, in the hues described "
      + "above. Clear silhouettes, plain surfaces and blank paper wherever writing "
      + "would sit.",
  },
  {
    id: "luminous-line",
    label: "luminous line",
    hint: "Glowing white and gold linework on black. Reads as the film rather than "
      + "as paper, and carries a self-luminous subject that graphite cannot.",
    /*
     * "suspended particles", not "drifting" -- a sketch is a STILL, and the
     * camera-language guard bans motion words in a sketch prompt for a measured
     * reason: a clause merely NAMING the camera moving was enough to evict a
     * performer from frame. "Drifting" is a motion verb even applied to
     * particles, and "suspended" is the same picture without one. The guard
     * caught this the moment this medium became the default.
     */
    /*
     * DRAWN FROM THE OWNER'S OWN REFERENCE BOARDS, which are luminous line art
     * on deep black rather than pencil on white paper. Graphite is a fine
     * planning medium for a photoreal human and actively lossy for a being made
     * of light: it deletes the exact channel that IS the character.
     *
     * Every form is described BY light, not by outline with light added, which
     * is what the reference boards actually do.
     */
    /*
     * LUMINANCE AND HUE ARE SEPARATED, and the first draft did not separate
     * them: it fixed the colour ("white and warm gold linework") and then
     * delegated it ("the palette above is carried in the colour of that
     * light"). Two hue instructions in one clause, resolved arbitrarily per
     * seed -- the same class of contradiction as a staging sentence that states
     * one occupancy while the panel states another.
     *
     * The reference boards are white AND gold AND cyan AND violet because the
     * BRIGHTEST cores read as white while everything else takes the palette. So
     * the clause says exactly that: hue from the palette, warm white reserved
     * for the cores.
     */
    clause:
      "Rendered entirely as luminous line art on deep black: one single "
      + "continuous scene filling the whole image edge to edge, drawn as fine "
      + "glowing energy linework on a black ground, every line lit in the "
      + "colours of the palette above with warm white at the brightest cores, "
      + "with light trails, suspended particles and soft bloom around the "
      + "brightest lines. Every form is described by light itself rather than "
      + "by an outline. Plain black wherever writing would sit.",
  },
  {
    id: "colour-illustration",
    label: "colour illustration",
    hint: "A painted night scene in the board's own palette. Shows the look, not "
      + "just the staging.",
    clause:
      "Rendered entirely as a digital colour concept painting: one single "
      + "continuous scene filling the whole image edge to edge, painted in full "
      + "colour in the palette described above, broad confident brushwork, soft "
      + "glowing light sources, clear silhouettes against simplified backgrounds, "
      + "plain surfaces wherever writing would sit.",
  },
  {
    id: "zb-filament",
    label: "Neon Steelwave filament",
    hint: "The flagship: the ZeroBandwidth Neon Steelwave grammar as an engraved "
      + "drawing of light, read off the Current Between Us sheets. Dense radial "
      + "linework and filaments on black, cyan, violet and magenta, cosmic depth.",
    /*
     * THE FLAGSHIP SKETCH STYLE (owner, 2026-09-04, on the sample pack in
     * public/sample-storypack/current-between-us): "these sketches should look
     * just like those sketches... the flagship of what this style and
     * zerobandwidth branding is", "also the coloring, the depth", and, on the
     * first cut of this clause, "not look like Tron... This is ZeroBandwidth
     * Neon Steelwave". The grammar is the house's own, written once already
     * as the Style Proof invariant in scene-builder-style-proof-contract.ts:
     * deep black or indigo negative space; electric cyan, violet, magenta and
     * restrained warm signal highlights; wireframe or particle-filament figure
     * construction; clean luminous edge language, crisp signal trails,
     * waveform, ring and pulse motifs; cinematic high contrast with controlled
     * bloom and no rainbow-neon soup. The TECHNIQUE is the sheets': every form
     * built from dense radial linework, stipple and hair-thin filaments on
     * near-black, monochrome early and tinted later, vast depth. The Tron read
     * came from a figure drawn as a suit of circuit traces; the construction
     * words here are particle-filament, never a suit. The DENSE FILL sentence
     * is the owner's next verdict on the same night: "it's close but it's
     * missing a lot of fill in the design to have depth; this is an artist
     * trick with LLM and video; those sketches need to be that detailed or
     * nothing else". The RGB flare is the owner's next word, on the proof they
     * approved: "everything should also have that subtle Super Mario lighting
     * effect like in its movies, the RGB glowing flare, faint but it's there".
     * Words chosen so the guard passes: no camera, no motion verb.
     */
    clause:
      "Rendered as an engraved drawing of light in the ZeroBandwidth Neon "
      + "Steelwave grammar: one single continuous scene filling the whole image "
      + "edge to edge on deep black or indigo negative space, every form built "
      + "from dense radial linework, stipple and hair-thin filaments of light, "
      + "any figure a translucent particle-filament construction of additive glow "
      + "with waveform lines across its surface and a few black-glass shards, "
      + "never a suit or circuit traces; electric cyan, violet and magenta with "
      + "restrained warm signal highlights on the brighter strokes, white at the "
      + "cores and the eyes, a faint RGB chromatic flare haloing the brightest edges "
      + "and cores, subtle, the way a film's lens catches a light; clean luminous "
      + "edge language, crisp signal trails, "
      + "waveform, ring and pulse motifs; cinematic high-contrast frame design "
      + "with controlled bloom, no rainbow-neon soup, no generic sci-fi concept "
      + "art, no fantasy magic glow, no painterly realism. Vast depth: foreground "
      + "strokes large and bright, the far distance a haze of the finest strokes, "
      + "suspended motes of light. DENSE FILL everywhere: every form packed with "
      + "layered inner detail, fine inner filaments, waveform lines and secondary "
      + "glyphs visible through the translucent surfaces, particle fields on three "
      + "planes of depth, nothing left as flat glow or empty silhouette, the "
      + "density of a finished illustration. The stroke texture stays visible "
      + "everywhere, the light drawn mark by mark. A drawing, never a photograph. "
      + "Plain black wherever writing would sit.",
  },
  {
    id: "storyboard-pencil",
    label: "pencil storyboard",
    hint: "White pencil and stipple on black, hatched depth: the medium measured on the "
      + "Current Between Us sheets. Monochrome; a figure is framed by the head, and the "
      + "face arrives on the still. A rendering treatment on the look draws in its own "
      + "idiom instead.",
    faceless: true,
    /*
     * THE SKETCH STYLE, FROM THE OWNER'S OWN FORMULA (2026-09-04). The full
     * reference brief for Current Between Us says how its sheets were made, and
     * it is a storyboard formula, not a finish to chase: "pencil/charcoal
     * storyboard style on a dark gray background (#24222D)... characters are
     * proportional silhouettes with body volume: no faces, no clothing
     * details, no hair specifics; you can read gender, posture and action,
     * but not identity... environments use hatching and cross-hatching for
     * depth and shadow, no textures... all lines light gray/white on that
     * dark background", with the blue and red arrows and the "#N action |
     * camera" label added by the sheet, which ours already draws. Five draws
     * on the Qwen reference engine chased the wrong target (an engraved
     * finish) before the owner pasted this; "Z-Image styles have to be
     * accepted, this is the best it can do", and this formula is one z-image
     * does well. It sidesteps identity on purpose: a silhouette never needs
     * the character's face, so no Image 2 and no drift; identity arrives on
     * the still, from the official headshot on the conditioned lane. The hex
     * is NOT quoted, and the sheet page paints it: the canvas is the sheet's,
     * drawn by the app, and the one draw that quoted it (_00008_) came back
     * with a grey matte around a picture-in-a-picture, the word "storyboard"
     * leaking into pixels. Monochrome by design, like graphite: the film look
     * never joins this clause.
     *
     * SAID POSITIVELY, EVERY WORD. z-image samples at cfg 1, where a negative
     * is not weak but unevaluated, so "no face", "never an illustration" and
     * "not a photograph" were spent text; the owner's verdict on _00008_ was
     * that the next draw "only needs three instructions, all positive: fill
     * the frame edge to edge, a faceless silhouette with body volume, the
     * world behind him the same hatched rings as the floor". The scaffold
     * below carries all three.
     *
     * THE CLAUSE IS THE MEASURED PROMPT, BYTE FOR BYTE. Every prose wording of
     * this medium lost: "faceless" (a ban in an adjective, unread at cfg 1),
     * "the head a smooth blank volume" (the owner on _00014_: "did not hold;
     * at cfg 1 it will keep drawing a nose"), the hatching-direction brief.
     * What drew the sheets' hand was the idiom above in the treatment slot's
     * grammar, so that is what the medium says -- the same string
     * `storyboardStyleSketchClause(STORYBOARD_PENCIL_SKETCH_IDIOM, true)`
     * composes, and a test pins the two equal. It lives on the MEDIUM rather
     * than in the board's treatment slot because that slot reaches the
     * keyframe too, and a still asked to be a scratchboard engraving is not a
     * still. No camera word, for the guard; "drifting motes" is the motes'
     * verb and was in the measured prompt.
     */
    clause:
      "Rendered entirely as scratchboard engraving of light, white pencil hatching and "
      + "cross-hatching on black paper, long-exposure light-painting filaments, fine "
      + "stipple starfield and drifting motes, a faint cyan and gold glow along every "
      + "stroke, dense linework at every depth: one single continuous scene filling the "
      + "whole image edge to edge, in the tones of the drawing alone, with clear "
      + "silhouettes, the place behind them hatched in the same hand as the ground, and "
      + "plain surfaces wherever writing would sit.",
  },
  /*
   * THREE MORE WAYS PEOPLE DRAW STORYBOARDS (#165, owner 2026-09-14: "people
   * draw sketches in different ways... what type of sketchboard style do you
   * want"). Monochrome like graphite, so the film look stays out and a hue
   * word is drawn as a shade. Said positively for the CFG 1 lane.
   */
  {
    id: "ink-marker",
    label: "ink and marker",
    hint: "The classic film storyboard: black ink line and flat grey marker tones on white. Strong shapes, fast to read.",
    clause:
      "Rendered as a classic film storyboard drawing: confident black ink linework with "
      + "flat grey marker tones on white paper, bold simple shapes, strong blocks of light "
      + "and dark, quick hatching in the shadows: one single continuous scene filling the "
      + "whole image edge to edge, greyscale only, every colour described above drawn "
      + "instead as a shade of grey, clear silhouettes and plain surfaces wherever writing "
      + "would sit.",
  },
  {
    id: "blue-line-rough",
    label: "blue-line rough",
    hint: "An animator's layout rough: light blue construction lines under dark pencil clean-up on white.",
    clause:
      "Rendered as an animation layout rough: light blue construction pencil lines and "
      + "gesture shapes under confident dark graphite clean-up lines on white paper, loose "
      + "energetic strokes, simple volumes: one single continuous scene filling the whole "
      + "image edge to edge, drawn in blue and grey pencil alone, every colour described "
      + "above drawn instead as a shade of grey, clear silhouettes and plain surfaces "
      + "wherever writing would sit.",
  },
  {
    id: "charcoal-thumbnail",
    label: "charcoal thumbnail",
    hint: "A quick mood thumbnail: soft charcoal values on toned grey paper, big shapes of light and dark.",
    clause:
      "Rendered as a quick charcoal thumbnail sketch: soft smudged charcoal values on "
      + "toned grey paper, big simple shapes of light and dark, a few confident edges, "
      + "minimal detail: one single continuous scene filling the whole image edge to edge, "
      + "greyscale only, every colour described above drawn instead as a shade of grey, "
      + "clear silhouettes and plain surfaces wherever writing would sit.",
  },
]);

/*
 * ONE SKETCH STYLE, AND IT CARRIES THE APPROVED LOOK (2026-08-31).
 *
 * This was `graphite`, which is the ONE medium of the four that deliberately
 * excludes `filmLook`. So on a default board the producer chose a look --
 * Signal Noir, electric cyan and signal violet on black -- and the composed
 * sketch prompt then read "every colour described above drawn instead as a
 * shade of grey". The approved colour reached the keyframe and was explicitly
 * thrown away before the sketch.
 *
 * The owner, naming the design error: "we only need one style of sketching that
 * encompasses the art style and color scheme approved ... there is no reason for
 * 8 different sketch styles, that was a misunderstanding." The look IS the art
 * style and the colour; the sketch renders it rather than being a second,
 * independent axis stacked on top.
 *
 * `luminous-line` is the one, and it is not an arbitrary pick: its own note
 * records that it was drawn from the OWNER'S REFERENCE BOARDS -- luminous line
 * art on deep black rather than pencil on white -- and that graphite "deletes
 * the exact channel that IS the character" for a being made of light. It is
 * also non-graphite, so `composeStoryboardSketchPrompt` carries `filmLook` into
 * every panel, which is the whole point.
 *
 * THE MEDIUM CLAUSE ITSELF STAYS, and that is not a contradiction. It exists
 * because of a measurement: five panels of one board, one style sentence, came
 * back in FIVE DIFFERENT MEDIA -- a grey wash, a coloured architectural drawing,
 * a photographic grey, a loose pencil, a line drawing with the paper edge
 * showing. A clause where the medium dominates is what stops that wandering.
 * What is removed is the MENU, not the clause.
 *
 * The other three stay in the type as stored-value parsers, so a board written
 * before today still loads and still composes exactly what it composed then.
 *
 * HASHED SURFACE, changed at the cheapest possible moment: the medium is inside
 * the composed prompt, which is the panel's CAS token, so this moves every
 * unsketched panel's source SHA. Verified before changing it that 0 panels on
 * 0 boards carry art, so nothing was invalidated.
 */
/*
 * THE DEFAULT IS THE PLAIN ONE, AND A DEFAULT MEDIUM IS A FREEZE (owner,
 * 2026-09-04, evening). On one day this slot held the filament drawing, then
 * the pencil storyboard, each because the piece in hand had just chosen it.
 * The owner on the second: "this piece chose it on purpose. The next one
 * should not inherit it by accident." A board with an adopted look draws in
 * that look's treatment regardless of this value; a board with none gets
 * graphite, the neutral pencil-on-white it always had, with the pencil
 * storyboard, the filament drawing and the rest on the menu beside it.
 * Every board on this rig stores its medium explicitly, so nothing stored
 * moves.
 */
export const STORYBOARD_SKETCH_MEDIUM_DEFAULT: StoryboardSketchMedium = "graphite";

/**
 * A sketch setting's value in the artist's words: its own menu label ("FLUX.2 klein base", "loose"), never its id
 * (wave 2 fix round, 2026-11-24: "graphite-spot-colour … flux2-klein-base" reached the accept sentence). Null for a
 * value the menu does not have, so a caller says what changed instead of printing an id.
 */
export function storyboardSketchSettingLabel(setting: "medium" | "engine" | "fidelity" | "figures", id: unknown): string | null {
  const list: readonly { readonly id: string; readonly label: string }[] = setting === "medium" ? STORYBOARD_SKETCH_MEDIA
    : setting === "engine" ? STORYBOARD_SKETCH_ENGINES : setting === "fidelity" ? STORYBOARD_SKETCH_FIDELITIES : STORYBOARD_SKETCH_FIGURES;
  return typeof id === "string" ? list.find((row) => row.id === id)?.label ?? null : null;
}
/** A style's sketch settings in one phrase of menu labels: "in graphite + spot colour, made with FLUX.2 klein base, loose detail". */
export function storyboardSketchSettingsWords(sketch: { readonly medium?: unknown; readonly engine?: unknown; readonly fidelity?: unknown } | null | undefined): string {
  const medium = storyboardSketchSettingLabel("medium", sketch?.medium), engine = storyboardSketchSettingLabel("engine", sketch?.engine), fidelity = storyboardSketchSettingLabel("fidelity", sketch?.fidelity);
  return `in ${medium ?? "the medium it chose"}, made with ${engine ?? "the sketch engine it chose"}${fidelity ? `, ${fidelity} detail` : ""}`;
}


/** The medium clause for a board, defaulting at READ time like fidelity does. */
export function storyboardSketchMediumClause(
  medium: StoryboardSketchMedium | undefined,
): string {
  return STORYBOARD_SKETCH_MEDIA
    .find((entry) => entry.id === (medium ?? STORYBOARD_SKETCH_MEDIUM_DEFAULT))
    ?.clause
    /*
     * An unrecognised stored value reads as the DEFAULT, not as empty. A panel
     * written by a newer build must still compose a medium on an older one --
     * composing none would silently return the five-media failure this whole
     * clause exists to prevent.
     *
     * DERIVED FROM THE DEFAULT, not written as one clause's constant. This read
     * `STORYBOARD_SKETCH_STYLE_CLAUSE`, which is specifically the GRAPHITE
     * clause -- correct only while graphite was the default, and a SECOND
     * definition of "the default" the moment it moved. The lookup above already
     * falls back to `STORYBOARD_SKETCH_MEDIUM_DEFAULT`; this arm did not, so an
     * unknown value composed graphite while an absent one composed the real
     * default. Two answers to one question (AGENTS.md 8a), caught by the
     * byte-identity test the day the default changed.
     */
    ?? STORYBOARD_SKETCH_MEDIA.find(
      (entry) => entry.id === STORYBOARD_SKETCH_MEDIUM_DEFAULT,
    )!.clause;
}

export function isStoryboardSketchMedium(value: unknown): value is StoryboardSketchMedium {
  return STORYBOARD_SKETCH_MEDIA.some((entry) => entry.id === value);
}

function storyboardSketchFidelityClause(fidelity: StoryboardSketchFidelity): string {
  return STORYBOARD_SKETCH_FIDELITIES.find((entry) => entry.id === fidelity)?.clause ?? "";
}

export function storyboardBoardStyleContract(
  board: Pick<StoryboardBoardV1, "styleContract"> | null | undefined,
): StoryboardStyleContractV1 | null {
  if (!board?.styleContract) return null;
  const parsed = parseStoryboardStyleContract(board.styleContract);
  return storyboardStyleContractIsEmpty(parsed) ? null : parsed;
}

/**
 * THE THREE AXES AS ONE ARGUMENT, so a caller passes the panel and not a
 * sequence of same-shaped enums.
 *
 * This was three positional parameters for one revision and it broke a call
 * site or a test on EVERY edit -- inserting `shotSize` before `castNames`
 * silently swapped two arguments once, and adding the other two axes did it
 * again. All three are optional strings from small closed sets, so nothing but
 * a type name distinguishes them in a positional list, and `tsc` catches the
 * swap only when the types happen to differ.
 *
 * As an object it is also additive: a fourth axis costs no call site.
 */
export interface StoryboardPanelPicture {
  readonly shotSize?: StoryboardShotSize;
  readonly subjectPlacement?: StoryboardSubjectPlacement;
  readonly subjectPosture?: StoryboardSubjectPosture;
}

/**
 * Whichever of the three panel axes were chosen, in one fixed order, each named
 * by the axis that contributed it. Both composers append these after stripping
 * the seam of what precedes them, each behind ". ".
 *
 * ONE FUNCTION FOR BOTH LANES, because "the two composers put the same clauses
 * in the same place" is not a property you get by writing the same three lines
 * twice -- that is the copy AGENTS.md 8a says no scanner can see, and the whole
 * defect this feature exists to fix was two lanes told different things about
 * framing.
 *
 * Coarsest first: how big the subject is, then where it sits, then what the
 * face is doing. Each clause's own trailing stop comes off at the seam, because
 * one of them is followed by the sketch lane's medium clause and `frame..` has
 * reached a receipted prompt once already.
 *
 * NOBODY: the piece has nobody in it, so the size clause describes the place
 * instead of a figure, and placement and posture, which are a person's,
 * compose to nothing.
 *
 * FACELESS (see `faceless` on the media table): the size clauses were worded
 * for a lane that draws a face -- "the face large enough to read clearly" --
 * and on the pencil storyboard that phrase is the portrait the owner keeps
 * seeing where a head-shaped silhouette belongs. The swap is on the composer's
 * own constant strings, never on authored words, on all three figure axes (the
 * posture "to-camera" names the face too), and the keyframe composer never asks
 * for it: the still is where the face arrives.
 */
function storyboardPictureClauseParts(
  picture: StoryboardPanelPicture,
  nobody: boolean,
  faceless: boolean,
): { readonly source: StoryboardPromptSegmentSource; readonly text: string }[] {
  const figure: [StoryboardPromptSegmentSource, string][] = [
    ["picture.shotSize", storyboardShotSizeClause(picture.shotSize)],
    ["picture.placement", storyboardSubjectPlacementClause(picture.subjectPlacement)],
    ["picture.posture", storyboardSubjectPostureClause(picture.subjectPosture)],
  ];
  const faced = figure.map(([source, clause]) => [source, faceless ? clause.replace(/\bthe face\b/g, "the head") : clause] as const);
  return (nobody
    ? [["picture.shotSize", storyboardShotSizeEmptyClause(picture.shotSize)] as const]
    : faced)
    .map(([source, clause]) => ({ source, text: clause.replace(/[.\s]+$/, "") }))
    .filter((part) => part.text.length > 0);
}

/*
 * PROMPT SEGMENTS (design §8.0): a composed prompt as the pieces that made it,
 * each named by the field that contributed its bytes. Joined, they ARE the
 * prompt -- each piece carries the seam in front of it -- and the composers
 * below return exactly that join, so the attribution a board check reports
 * cannot drift from the text a model reads.
 */
export type StoryboardPromptSegmentSource =
  | "panel.words"
  | "scene.setting"
  | "contract.tags"
  | "contract.world"
  | "contract.staging"
  | "contract.light"
  | "contract.filmLook"
  | "contract.styleTags"
  | "picture.shotSize"
  | "picture.placement"
  | "picture.posture"
  | "keyframe.cast"
  | "keyframe.arrow"
  | "figure"
  | "medium"
  | "fidelity"
  | "punctuation";

export interface StoryboardPromptSegment {
  readonly source: StoryboardPromptSegmentSource;
  /** The exact bytes this source contributed, including the seam before it. */
  readonly text: string;
}

/** The prompt the segments make. */
export function joinStoryboardPromptSegments(segments: readonly StoryboardPromptSegment[]): string {
  return segments.map((segment) => segment.text).join("");
}

/**
 * The two operations every composer here is built from, applied to pieces
 * instead of one string: append (with its seam), and strip the trailing stops
 * and spaces off the WHOLE text so far. The strip walks back across pieces,
 * because `x.replace(/[.\s]+$/, "")` on a joined string eats a trailing run
 * that can span a seam -- a film look typed as "..." takes the ". " before it
 * too -- and the join must stay byte-identical to that.
 */
class StoryboardSegmentBuilder {
  private readonly parts: { source: StoryboardPromptSegmentSource; text: string }[] = [];

  push(source: StoryboardPromptSegmentSource, text: string): void {
    if (text.length > 0) this.parts.push({ source, text });
  }

  isEmpty(): boolean {
    return this.parts.length === 0;
  }

  stripTrailing(): void {
    while (this.parts.length > 0) {
      const last = this.parts[this.parts.length - 1];
      const stripped = last.text.replace(/[.\s]+$/, "");
      if (stripped.length > 0) {
        last.text = stripped;
        return;
      }
      this.parts.pop();
    }
  }

  segments(): StoryboardPromptSegment[] {
    return this.parts.map((part) => ({ source: part.source, text: part.text }));
  }
}

/**
 * THE CLIP TEXT for a panel: what the subject does, then what the camera does.
 *
 * A CAMERA MOVE ALONE IS NOT A MOTION PROMPT. For one revision this was the
 * vocabulary's `clipPhrase` and nothing else, so a panel reading "Zero at the
 * console" with a push-in submitted exactly one sentence to the clip lane:
 * "The camera pushes in slowly toward the subject, then holds." No subject, no
 * action -- a move over nothing. AGENTS.md section 9 records that a take which
 * stops moving OUT-SCORES a take that acts, so clip text with no action in it
 * is not a neutral omission; it biases the lane toward the failure that reads
 * as success.
 *
 * NAMES COME OUT, and that asymmetry is the whole point of having a third
 * composer. The KEYFRAME prompt keeps them -- the conditioned Qwen lane binds
 * that text verbatim and needs it to put the person in frame. The MOTION prompt
 * cannot afford them: LTX 2.5 generates audio with video, and a name in clip
 * text is SUNG. Measured 2026-08-26, "Bandwidth sings into the microphone"
 * produced joint audio of her singing the word *bandwidth*.
 *
 * Identity is carried by the start frame, so a name buys nothing here anyway.
 * A two-hander loses the distinction between its two people in this text, and
 * that costs nothing for the same reason: the ablation in AGENTS.md 8a showed
 * the second reference SLOT doing that work, with prompt text alone rendering
 * a stranger at 0.0707.
 *
 * NO STYLE CONTRACT AND NO FRAMING CLAUSE, unlike the other two composers.
 * Both are already in the picture this clip starts from, and the framing clause
 * would actively fight a move -- "head and shoulders only" is false the moment
 * a pull-back opens the frame.
 */
/*
 * THE RED ARROWS, IN WORDS (2026-09-14). A red arrow says something inside the
 * frame moves, from where to where. Until now it reached nothing: Build dropped
 * it, so the clip was told the camera move and never the direction of the
 * movement the artist drew. These turn an arrow into frame-literal words.
 *
 * Frame-literal on purpose. A 2D arrow cannot say toward or away from the
 * camera, so the words name regions of the picture, not depth. Its note stays
 * caption-only: an arrow's words come from its geometry alone, and never name
 * who or what moves in clip text, where a name is sung.
 */
const FRAME_COLUMNS = ["left", "centre", "right"] as const;
const FRAME_ROWS = ["upper", "middle", "lower"] as const;

function frameBand(value: number): 0 | 1 | 2 {
  const clamped = Math.min(1, Math.max(0, value));
  return clamped < 1 / 3 ? 0 : clamped > 2 / 3 ? 2 : 1;
}

/** "the lower left of the frame", "the top of the frame", "the centre of the frame". */
export function storyboardFrameRegion(point: StoryboardPointV1): string {
  const column = FRAME_COLUMNS[frameBand(point.x)];
  const row = FRAME_ROWS[frameBand(point.y)];
  if (row === "middle") return column === "centre" ? "the centre of the frame" : `the ${column} of the frame`;
  if (column === "centre") return row === "upper" ? "the top of the frame" : "the bottom of the frame";
  return `the ${row} ${column} of the frame`;
}

/** The arrow's heading in eight frame directions: "the right", "the upper left", "the top of the frame". */
export function storyboardArrowHeading(arrow: StoryboardArrowV1): string {
  const dx = arrow.to.x - arrow.from.x;
  const dy = arrow.to.y - arrow.from.y;
  const octant = ((Math.round(Math.atan2(-dy, dx) / (Math.PI / 4)) % 8) + 8) % 8;
  return ["the right", "the upper right", "the top of the frame", "the upper left", "the left", "the lower left", "the bottom of the frame", "the lower right"][octant];
}

/** One sentence for the clip text: where the drawn movement runs. Empty for no arrows. */
export function storyboardSubjectArrowMotionSentence(arrows: readonly StoryboardArrowV1[]): string {
  const paths = arrows.map((arrow) => {
    const from = storyboardFrameRegion(arrow.from);
    const to = storyboardFrameRegion(arrow.to);
    return from === to
      ? `within ${from} toward ${storyboardArrowHeading(arrow)}`
      : `from ${from.replace(/ of the frame$/, "")} toward ${to.replace(/ of the frame$/, "")}`;
  });
  if (paths.length === 0) return "";
  const joined = paths.length === 1 ? paths[0] : `${paths.slice(0, -1).join(", ")} and ${paths[paths.length - 1]}`;
  return `Movement in the frame runs ${joined}.`;
}

/**
 * Where the one drawn mover stands in the FIRST frame, for the keyframe: the
 * still is the start of the take, so it starts where the arrow starts, turned
 * the way it will go. Only for a single arrow; two or more cannot be matched
 * to who moves without reading their notes, which never reach a prompt.
 */
export function storyboardSubjectArrowStartClause(arrows: readonly StoryboardArrowV1[], who: string): string {
  if (arrows.length !== 1 || who.trim().length === 0) return "";
  const arrow = arrows[0];
  return `At this first moment ${who.trim()} is at ${storyboardFrameRegion(arrow.from)}, turned toward ${storyboardArrowHeading(arrow)}`;
}

/**
 * WHAT THE GUIDED MOTION PANEL STARTS FROM, for a Shot built from a panel
 * (2026-09-14). The panel used to open at "Static camera" whatever the board
 * said, so accepting a guided prompt replaced Build's camera sentence with
 * "The camera remains static." It now starts from the same words Build wrote:
 * the action as the panel's words, motion line and arrows (names stripped,
 * because a name in clip text is sung), and the camera as the board move's own
 * sentence, or the static marker for a locked-off panel. A draft only: every
 * field stays the artist's to edit before a preview.
 */
export function storyboardGuidedMotionSeed(input: {
  readonly panel: Pick<StoryboardPanelV1, "sketchPrompt" | "camera" | "motion" | "subjectArrows">;
  readonly castNames: readonly string[];
}): { readonly action: string; readonly camera: { readonly mode: "text"; readonly text: string } | { readonly mode: "static" } } {
  const phrase = storyboardCameraMove(input.panel.camera).clipPhrase;
  return {
    action: composeStoryboardMotionPrompt(input.panel.sketchPrompt, "static", input.castNames, input.panel.motion ?? null, input.panel.subjectArrows ?? []),
    camera: phrase ? { mode: "text", text: phrase } : { mode: "static" },
  };
}

export function composeStoryboardMotionPrompt(
  sketchPrompt: string,
  camera: StoryboardCameraMoveId,
  castNames: readonly string[] = [],
  /**
   * The panel's own motion line (#110), folded in AFTER the visual action and
   * BEFORE the camera phrase, and through the same name stripping -- the
   * manifest column it comes from names people freely, and a name in clip
   * text is sung.
   */
  motion: string | null | undefined = null,
  /** The panel's red arrows, as one name-free direction sentence after the motion line (2026-09-14). */
  subjectArrows: readonly StoryboardArrowV1[] = [],
  /**
   * A CONCRETE destination drawn from this shot's own location (§8bo).
   *
   * Used only when the move publishes a `destinationTemplate` and the text
   * passes `validateStoryboardCameraDestination`. An invalid destination is
   * DROPPED rather than composed: the whole point of §8bo is that a relational
   * phrase is rendered as an object, so letting one through to "at least say
   * something" is the one outcome worse than saying nothing.
   */
  cameraDestination: string | null | undefined = null,
): string {
  const strip = (text: string): string => {
    let out = text.trim().replace(/[.\s]+$/, "");
    for (const name of castNames) {
      const trimmed = name.trim();
      if (trimmed.length === 0) continue;
      out = out.replace(
        new RegExp(`\\b${trimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "g"),
        "the figure",
      );
    }
    if (out.length > 0) out = out[0].toUpperCase() + out.slice(1);
    return out;
  };
  const sentences = [strip(sketchPrompt), strip(motion ?? "")].filter((text) => text.length > 0);
  const arrowSentence = storyboardSubjectArrowMotionSentence(subjectArrows);
  const move = storyboardCameraMove(camera);
  const destination = (cameraDestination ?? "").trim();
  const destinationUsable =
    destination.length > 0
    && !!move.destinationTemplate
    && validateStoryboardCameraDestination(destination) === null;
  const phrase = destinationUsable
    ? move.destinationTemplate!.replace("{destination}", destination.replace(/[.\s]+$/, ""))
    : move.clipPhrase;
  const closing = [arrowSentence, phrase ?? ""].filter((text) => text.length > 0).join(" ");
  if (sentences.length === 0) return closing;
  const body = sentences.map((text) => `${text}.`).join(" ");
  return closing ? `${body} ${closing}` : body;
}

/**
 * The same panel, composed for a REAL keyframe instead of a sketch.
 *
 * Two differences from `composeStoryboardSketchPrompt`, and both are the point:
 *
 *   the FILM LOOK is included, because a keyframe is a frame of the finished
 *   film and colour is what it is for;
 *
 *   the STYLE CLAUSE is absent, because there is no graphite medium to state.
 *
 * The producer's authored words still lead, byte-for-byte, exactly as they do on
 * the sketch. So one authored description plans in grey and shoots in colour,
 * and the producer never writes the scene twice.
 *
 * NOTHING ABOUT THE CAMERA IS HERE. A panel's move is planning data; it reaches
 * a render through the MOTION prompt and never through `Shot.cameraMove`, which
 * blocks both keyframe policies. See `docs/STORYBOARD_CAMERA_MOVE_TRAP.md`.
 */
export function composeStoryboardKeyframePrompt(
  ...args: Parameters<typeof composeStoryboardKeyframePromptSegments>
): string {
  return joinStoryboardPromptSegments(composeStoryboardKeyframePromptSegments(...args));
}

/** The keyframe prompt as the pieces that made it (design §8.0); joined, it is `composeStoryboardKeyframePrompt`. */
export function composeStoryboardKeyframePromptSegments(
  sketchPrompt: string,
  styleContract?: StoryboardStyleContractV1 | null,
  /*
   * THE SAME framing clause the sketch got, in the same place. That identity is
   * the whole reason a storyboard predicts anything: two lanes told different
   * things about framing will compose different shots, which is exactly what
   * happened before this existed.
   */
  /* The same three axes, in the same order, from the same object. */
  picture: StoryboardPanelPicture = {},
  /*
   * Names to put in frame when the producer's own words do not.
   *
   * The conditioned Qwen lane supplies WHO, not THAT THEY ARE THERE: it binds
   * this prompt verbatim, replacing the template's own default, and a prompt
   * that mentions nobody renders a correct and EMPTY scene from the one lane
   * whose purpose is putting a person in it (measured 2026-08-24).
   *
   * So when a producer has declared who is in a scene and the panel's prose
   * describes only the place, the names are ADDED. Nothing is added when the
   * prose already asks for a person: the producer's phrasing beats a generated
   * sentence, and this only fills a gap.
   */
  castNames: readonly string[] = [],
  /* The scene band's setting, in the SAME place the sketch composer puts it. */
  sceneSetting: string = "",
  /** The piece declares no people (`castPolicy: "none"`); the framing describes the place. See `emptyClause`. */
  nobody: boolean = false,
  /**
   * The panel's red arrows (2026-09-14). One arrow places its mover where the
   * take starts, turned the way it goes: the one cast member by name, or "the
   * moving figure" when several are cast. Nothing when nobody is cast, and
   * nothing for several arrows.
   */
  subjectArrows: readonly StoryboardArrowV1[] = [],
): StoryboardPromptSegment[] {
  const shared = styleContract
    ? storyboardStyleContractKeyframeLanguageParts(styleContract)
    : [];
  const authored = sketchPrompt.trim().replace(/[.\s]+$/, "");
  /*
   * ONLY THE NAMES THE PROSE DOES NOT ALREADY CARRY.
   *
   * `conditionedPromptOmitsPerson` answers a different question -- does this
   * text mention a PERSON -- and a proper name is deliberately not a person
   * word to it, because widening it to arbitrary names is how "an analog synth
   * altar standing on the sand" defeated its first version. So a panel reading
   * "Zero stands at a rail junction" is, correctly, a prompt with no person
   * word in it, and for one revision this composed "Zero in frame. Zero stands
   * at a rail junction" -- the name twice in ten words, into a lane that binds
   * the text verbatim at cfg 4.
   *
   * Filtering per name rather than skipping wholesale, so a two-hander whose
   * prose names one of the pair still gains the other.
   */
  const missing = castNames.filter(
    (name) => name.trim().length > 0
      && !new RegExp(`\\b${name.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i")
        .test(authored),
  );
  const out = new StoryboardSegmentBuilder();
  if (missing.length > 0 && conditionedPromptOmitsPerson(authored)) out.push("keyframe.cast", `${missing.join(" and ")} in frame. `);
  out.push("panel.words", authored);
  /* A panel with nobody cast moves things, not a figure, so there is nobody to place. */
  const start = nobody || castNames.length === 0 ? "" : storyboardSubjectArrowStartClause(subjectArrows, castNames.length === 1 ? castNames[0] : "the moving figure");
  if (start) out.push("keyframe.arrow", `. ${start}`);
  /*
   * THE SAME PLACE AS THE SKETCH, which is last. See the five-render table in
   * the sketch composer: position made no measurable difference there, so this
   * one keeps the order it has always had and both composers stay structurally
   * identical, which is the entire feature. A board cannot predict a shot if
   * its two lanes are told different things about how big the subject is.
   */
  const setting = storyboardSceneSettingClause(sceneSetting);
  if (setting) out.push("scene.setting", `. ${setting}`);
  for (const part of shared) out.push(`contract.${part.field}`, `. ${part.text}`);
  /*
   * THE TAG FIELDS ARE INSIDE `shared`, not placed here, and that is a reversal
   * worth recording because the first version of this change did place them.
   *
   * The style library measured its grammar in a LABELLED four-section prompt
   * ("[Tags]: ... [Style]: ...") where taxonomy leads the whole prompt and
   * treatment closes it. Transplanting those positions here would have put the
   * taxonomy in front of the producer's authored words, breaking the invariant
   * that "the producer's words lead both compositions, byte for byte" -- which
   * is tested, and which is what lets one authored description plan in grey and
   * shoot in colour.
   *
   * It would have broken it on an EXTRAPOLATION. This composer's own five-render
   * table, measured on this rig in this unlabelled prose shape, concludes
   * "POSITION DOES NOTHING AND WORDING DOES EVERYTHING". A labelled-section
   * finding does not carry over to a prose prompt for free, and where the two
   * disagree the measurement taken in the shape actually being composed wins.
   *
   * So the relative order survives -- taxonomy, then the world, then the
   * treatment -- and the absolute positions do not. See
   * `storyboardStyleContractKeyframeLanguage`.
   */
  /* `storyboardPictureClauses`, piecewise: strip the seam, append each chosen axis, close the sentence. */
  out.stripTrailing();
  for (const part of storyboardPictureClauseParts(picture, nobody, false)) out.push(part.source, `. ${part.text}`);
  out.push("punctuation", ".");
  return out.segments();
}

/*
 * THE SKETCH IDIOM, DERIVED FROM THE CHOSEN STYLE (#81).
 *
 * The medium clauses below are the engine's own statement of how a panel is
 * drawn, and until now one of them was stated on every board. That is exactly
 * what #81 was filed about: three creative directions for one piece came back
 * ending in a BYTE-IDENTICAL 90-word rendering clause, so three looks could
 * only ever differ in lighting and palette and every story card showed the same
 * glowing-outline figure. Fixing the medium to one value did not solve that --
 * it IS that. The medium won every arm.
 *
 * So when a style declares its own rendering treatment, that treatment states
 * the idiom and the medium clause is not composed at all. ONE rendering
 * instruction either way, which is the invariant that matters: two of them in
 * one prompt is the five-media failure recorded in `storyboard-style-contract`,
 * and it is why the treatment could not simply be appended.
 *
 * WHAT IS KEPT FROM THE MEDIA TABLE, because it is engine-level rather than
 * idiom: the single continuous scene, which stops the model returning a
 * contact sheet of panels, and the blank space where writing would sit, which
 * is the on-screen-caption leak. Only the idiom is the producer's.
 */
const DERIVED_SKETCH_PREFIX = "Rendered entirely as ";
const DERIVED_SKETCH_SUFFIX =
  ": one single continuous scene filling the whole image edge to edge, in the "
  + "colours of the palette above, with clear silhouettes, simplified backgrounds "
  + "and plain surfaces wherever writing would sit.";

/*
 * THE MONOCHROME SCAFFOLD (2026-09-04). On a monochrome medium the film look
 * is withheld from the sketch -- see STORYBOARD_MONOCHROME_MEDIA -- so the
 * colour scaffold would point at a palette that is not there, the dangling
 * reference that once returned a grey spot-colour sketch. This one points at
 * the drawing instead, and asks for the place behind a figure to be hatched
 * like the ground, which is the owner's third instruction on the pencil
 * board. The colour scaffold is byte-identical to before.
 */
const DERIVED_SKETCH_SUFFIX_MONOCHROME =
  ": one single continuous scene filling the whole image edge to edge, in the "
  + "tones of the drawing alone, with clear silhouettes, the place behind them "
  + "hatched in the same hand as the ground, and plain surfaces wherever writing "
  + "would sit.";

/** Measured off the strings, so re-wording the scaffold moves the ceiling with it. */
export const STORYBOARD_DERIVED_SKETCH_SCAFFOLD_CHARS =
  DERIVED_SKETCH_PREFIX.length
  + Math.max(DERIVED_SKETCH_SUFFIX.length, DERIVED_SKETCH_SUFFIX_MONOCHROME.length);

export function storyboardStyleSketchClause(
  styleTags: string | undefined,
  /** Whether the board's medium is one of STORYBOARD_MONOCHROME_MEDIA. */
  monochrome: boolean = false,
): string {
  const treatment = (styleTags ?? "").trim().replace(/[.\s]+$/, "");
  const suffix = monochrome ? DERIVED_SKETCH_SUFFIX_MONOCHROME : DERIVED_SKETCH_SUFFIX;
  return treatment ? `${DERIVED_SKETCH_PREFIX}${treatment}${suffix}` : "";
}

export function composeStoryboardSketchPrompt(
  ...args: Parameters<typeof composeStoryboardSketchPromptSegments>
): string {
  return joinStoryboardPromptSegments(composeStoryboardSketchPromptSegments(...args));
}

/**
 * The sketch prompt as the pieces that made it (design §8.0); joined, it is
 * `composeStoryboardSketchPrompt`, which every sketch source sha and CAS token
 * is computed from. A board check reads the pieces to say which field a word
 * came from.
 */
export function composeStoryboardSketchPromptSegments(
  sketchPrompt: string,
  styleContract?: StoryboardStyleContractV1 | null,
  fidelity: StoryboardSketchFidelity = "drawn",
  /*
   * The panel's own framing, and it goes LAST among the descriptive clauses on
   * purpose. A board-level staging clause can be ambiguous -- one real board
   * read "wide on the architecture and waist-up on him" -- and the panel is the
   * more specific instruction, so it must be the most recent one the model
   * reads before the medium clause.
   */
  /*
   * All three panel axes together, composed in the same place and the same
   * order the keyframe composer uses -- coarsest first: how big, then where,
   * then what the face is doing. Pass the panel itself.
   */
  picture: StoryboardPanelPicture = {},
  /*
   * THE BOARD'S MEDIUM. Defaulting to `graphite` here means every existing call
   * site composes the byte-identical prompt it always did, which is the whole
   * reason this could ship without staling a stored panel.
   */
  medium: StoryboardSketchMedium = STORYBOARD_SKETCH_MEDIUM_DEFAULT,
  /*
   * THE SCENE BAND'S SETTING (#58). Optional and empty by default for the same
   * reason the medium defaults: every existing call site composes the
   * byte-identical prompt it always did, which is what let this ship without
   * staling a stored panel. It sits AFTER the producer's authored words and
   * BEFORE the board's shared style language, on both lanes, in the same place
   * -- the same-words-same-place rule that makes a storyboard predict a shot.
   */
  sceneSetting: string = "",
  /**
   * THE PIECE DECLARES NO PEOPLE (`castPolicy: "none"`). The framing clause
   * then describes the place, not a figure -- see `emptyClause` on the shot
   * sizes. Inside the composed prompt, so inside the CAS token: the snapshot
   * REQUIRES it so the store and the stale reading cannot disagree.
   */
  nobody: boolean = false,
  /** HOW FIGURES ARE DRAWN (#165); people composes nothing, so every existing call is byte-identical. */
  figures: StoryboardSketchFigures = "people",
  /*
   * WHETHER A STYLE'S OWN TREATMENT MAY FILL THE MEDIUM SLOT (#81, below). True for every board, so every existing call
   * is byte-identical. A Film panel drawn from its words passes false (`film-sketch@1`, issue #255): a Film style's
   * treatment is film prose about rhythm and pacing ("The visual treatment follows a steady, observational rhythm,
   * ..."), not a drawing idiom, and in the medium slot it drew photographs 5 of 5 on Four Seasons take 7. The board's
   * own drawing medium then states the idiom.
   */
  styleTreatment: boolean = true,
): StoryboardPromptSegment[] {
  /*
   * THE PALETTE REACHES A COLOUR SKETCH, AND ONLY A COLOUR ONE.
   *
   * Both colour clauses say "the palette above is carried in..." and, until
   * now, NO hue word ever appeared above them: `filmLook` is withheld from the
   * sketch language, and `colour-in-sketch-layer` advises producers against hue
   * in the other three fields. So a colour medium was asked to paint a palette
   * that was not there -- a dangling reference, and the reason a spot-colour
   * sketch of a night scene came back entirely grey.
   *
   * On GRAPHITE it stays withheld, and that is measured rather than assumed:
   * a monochrome clause does not survive saturated colour language, which is
   * the five-media failure the medium clause exists to prevent.
   *
   * So the layer split is not deleted, it is made conditional on the medium --
   * exactly the shape `sketchFidelity` and the medium itself already use. The
   * graphite path composes byte-for-byte what it always did.
   */
  /*
   * THE MEDIUM'S COLOUR DECIDES THE PALETTE ON BOTH PATHS (2026-09-04).
   *
   * This used to read `derivedRendering ? true : medium !== "graphite"`: a
   * style's own treatment took the palette with it, because the derived clause
   * said "the colours of the palette above" and withholding the palette would
   * have left that phrase pointing at nothing. Measured on one panel and one
   * seed, that rule is what kept the Current Between Us sketches neon: the
   * pencil idiom in the treatment slot with the Neon Steelwave film look
   * composed beside it drew a glowing CGI figure (_00009_); the same prompt
   * with the film look withheld drew a pencil figure (_00010_). So the
   * scaffold now has a monochrome form that points at the drawing, and the
   * palette follows the medium's colour whether or not a treatment is set. A
   * colour medium under a treatment composes byte-for-byte what it did.
   */
  const monochrome = STORYBOARD_MONOCHROME_MEDIA.has(medium);
  const derivedRendering = styleTreatment ? storyboardStyleSketchClause(styleContract?.styleTags, monochrome) : "";
  const wantsPalette = !monochrome;
  const figureClause = STORYBOARD_SKETCH_FIGURES.find((entry) => entry.id === figures)?.clause ?? "";
  const faceless = STORYBOARD_SKETCH_MEDIA.find((entry) => entry.id === medium)?.faceless === true || figureClause.length > 0;
  const shared: { readonly field: "world" | "staging" | "light" | "filmLook"; readonly text: string }[] = styleContract
    ? [
      ...storyboardStyleContractSketchLanguageParts(styleContract),
      { field: "filmLook" as const, text: wantsPalette ? styleContract.filmLook.trim() : "" },
    ].filter((part) => part.text.length > 0)
    : [];
  /*
   * FIVE RENDERS OF ONE PANEL, one seed, 2026-08-28, varying the framing clause
   * two ways -- how it is worded, and whether it opens the prompt or closes it:
   *
   *   "A close shot: head and shoulders only ...", last      medium-wide
   *   "The head and shoulders fill the frame ...", last      CLOSE
   *   "The head and shoulders fill the frame ...", first     medium-close
   *   "The figure fills the frame from the shoulders up", first   CLOSE
   *   "The figure fills the frame from the shoulders up", last    CLOSE
   *
   * POSITION DOES NOTHING AND WORDING DOES EVERYTHING. The one failing cell is
   * the one that names the shot instead of describing the picture, which is
   * AGENTS.md section 9 arriving by a second route -- it measured the same
   * thing on the two-hander keyframe, where dropping shot-list staging for
   * "waist-up, filling the frame" took faces from 160/173px to 274/234px.
   *
   * So the clause stays LAST, where it always was and where the reasoning still
   * holds: a board-level staging clause can be ambiguous, the panel is the more
   * specific instruction, and it costs nothing to be the most recent framing
   * the model reads.
   *
   * The authored prompt and the contract each keep their own trailing stop
   * stripped before their seam, as they always did, and the framing clause now
   * does the same -- `storyboard.ts` learned at its own join that two ". "
   * seams in one string is how ".." reaches a hashed, receipted prompt.
   */
  const out = new StoryboardSegmentBuilder();
  out.push("panel.words", sketchPrompt.trim().replace(/[.\s]+$/, ""));
  const setting = storyboardSceneSettingClause(sceneSetting);
  if (setting) out.push("scene.setting", `. ${setting}`);
  for (const part of shared) out.push(`contract.${part.field}`, `. ${part.text}`);
  /* `storyboardPictureClauses`, piecewise: strip the seam, then append each chosen axis. */
  out.stripTrailing();
  for (const part of storyboardPictureClauseParts(picture, nobody, faceless)) out.push(part.source, `. ${part.text}`);
  /* After the framing, before the medium: what a figure in this frame is made of. A piece with nobody in it has none to describe. */
  /*
   * ONLY WHERE THE PANEL FRAMES A FIGURE. Driven on CODING REALITY, "Every
   * figure is a wisp" drew a wisp into the panels that were only a core, a
   * pulse and a field: stated positively, the clause reads as "there is a
   * figure". A panel frames a figure when its shot size is chosen.
   */
  const framesFigure = picture.shotSize !== undefined && picture.shotSize !== "unset";
  if (figureClause && !nobody && framesFigure) out.push("figure", `. ${figureClause}`);
  /*
   * AFTER the medium clause, so that clause keeps its "every colour described
   * above" scope intact, and empty on the default so this changed no existing
   * prompt by a single byte.
   */
  const finish = storyboardSketchFidelityClause(fidelity);
  /* A style's own treatment fills the medium slot; its words are the artist's, so they are named as the field they came from. */
  if (derivedRendering) out.push("contract.styleTags", `. ${derivedRendering}`);
  else out.push("medium", `. ${storyboardSketchMediumClause(medium)}`);
  if (finish) out.push("fidelity", ` ${finish}`);
  return out.segments();
}

/**
 * EVERYTHING THE BOARD STORES ABOUT ITS STYLE, in one place.
 *
 * The style editor holds three pieces of local state -- the contract draft, the
 * sketch finish and the sketch medium -- and each has to be read from the board
 * in three places: the initialiser, the resync when the board changes underneath,
 * and Revert. Three reads, three chances to cover two of the three, which is
 * exactly what happened. Revert reset only the contract, so changing Finish or
 * Medium left it ENABLED and doing nothing; and the resync did not exist at all,
 * so the style bake-off's adopted look was silently overwritten by the next
 * Save, marking every panel stale into the bargain.
 *
 * One function, so those three sites cannot drift apart, and a pure one, so the
 * agreement is testable without mounting a component.
 *
 * It lives here rather than in `storyboard-style-contract` because this module
 * already imports that one; the other direction would be a cycle.
 */
export function storyboardBoardStoredStyle(board: StoryboardBoardV1): {
  readonly contract: StoryboardStyleContractV1;
  readonly fidelity: StoryboardSketchFidelity;
  readonly medium: StoryboardSketchMedium;
} {
  return {
    contract: parseStoryboardStyleContract(board.styleContract),
    fidelity: storyboardBoardSketchFidelity(board),
    medium: storyboardBoardSketchMedium(board),
  };
}

/**
 * A stable signature of the above, for deciding whether the board's stored style
 * has actually MOVED.
 *
 * Keyed on the values, never on the board object, so an in-progress edit
 * survives every unrelated board change -- a panel render settling, a reorder,
 * an approval -- and is replaced only when the style itself changes underneath.
 */
export function storyboardStoredStyleSignature(board: StoryboardBoardV1): string {
  const stored = storyboardBoardStoredStyle(board);
  /*
   * OFF THE SHARED FIELD LIST, not a hand-written copy of it. Adopting a style
   * from the library must register as the stored style having MOVED, or the
   * editor keeps showing the previous draft and the next Save silently
   * overwrites the adoption -- the same three-reads drift this function was
   * extracted to end, arriving through a new field.
   */
  return JSON.stringify([
    ...STORYBOARD_STYLE_CONTRACT_AUTHORED_FIELDS.map((key) => stored.contract[key] ?? ""),
    stored.fidelity, stored.medium,
  ]);
}

/*
 * FROM WORDS TO THE BOARD'S VOCABULARY (#61). The Scene Builder's planner
 * writes free text for the camera ("The camera slowly pushes toward the
 * signal, then holds") and the framing ("wide cinematic frame"); a panel
 * carries a move id and a shot size. These match the words onto the board's
 * own tables so an adopted panel arrives with its arrow and its framing chip
 * already set, and fall back to "static" / unset rather than guessing.
 */
const CAMERA_WORDS: readonly (readonly [StoryboardCameraMoveId, RegExp])[] = [
  ["crane-tilt-up", /\bcranes?\b[^.]*\btilt(s|ing)?\s*up\b|\btilt(s|ing)?\s*up\b[^.]*\bcranes?\b/i],
  ["crane-pull-back", /\bcranes?\b[^.]*\b(pulls?|pulling|draws?)[-\s]*(back|out|away)\b|\b(pulls?|pulling)[-\s]*(back|out)\b[^.]*\bcranes?\b/i],
  ["descent-push-in", /\b(descend(s|ing)?|lower(s|ing)?|drops?)\b[^.]*\bpush(es|ing)?\s*(in|toward)|\bpush(es|ing)?\s*(in|toward)[^.]*\b(descend(s|ing)?|lower(s|ing)?)\b/i],
  ["pull-back-stops", /\b(pulls?|pulling|draws?)[-\s]*(back|out|away)\b[^.]*\b(stops?|halts?|settles?|holds?)\b/i],
  ["pull-back", /\b(pulls?|pulling|draws?|dollies|dolly)[-\s]*(back|out|away)\b|\breveal(s|ing)?\b/i],
  ["push-in", /\bpush(es|ing)?[-\s]*(in|toward|towards|closer)\b|\bdoll(y|ies)\s*in\b|\bmoves?\s*(in|closer)\b|\bcreep(s|ing)?\s*(in|closer)\b/i],
  ["tilt-up", /\btilt(s|ing)?\s*up\b|\brises?\b[^.]*\b(reveal|sky|ceiling|up)\b/i],
  ["tilt-drift", /\btilt(s|ing)?\b|\bdrift(s|ing)?\s*(up|down)\b/i],
  ["lateral-tracking", /\b(track(s|ing)?|lateral|sideways|alongside|pans?|panning|glides?|slides?)\b/i],
  ["micro-drift", /\b(drift(s|ing)?|floats?|sways?|breath(es|ing)?)\b/i],
];

/** The board's move whose words appear in a camera direction, else static. */
export function storyboardCameraMoveFromText(text: string | null | undefined): StoryboardCameraMoveId {
  const words = (text ?? "").trim();
  if (!words) return "static";
  if (/\b(static|locked|locked-off|holds? (its|the) framing|does not move|remains still|stays still|no camera move)\b/i.test(words)
    && !/\b(push|pull|track|tilt|crane|dolly|pan)/i.test(words)) return "static";
  for (const [id, pattern] of CAMERA_WORDS) if (pattern.test(words)) return id;
  return "static";
}

const SHOT_SIZE_WORDS: readonly (readonly [StoryboardShotSize, RegExp])[] = [
  ["detail", /\b(extreme close|macro|detail|insert)\b/i],
  ["close", /\bclose[-\s]?up|\bclose shot\b|\bhead and shoulders\b|\bportrait\b|\btight\b/i],
  ["medium", /\bmedium\b|\bmid[-\s]?shot\b|\bwaist[-\s]?up\b|\bhalf[-\s]?body\b/i],
  ["full", /\bfull[-\s]?(body|shot|length|figure)\b|\bhead to toe\b/i],
  ["wide", /\bwide\b|\bestablishing\b|\bpanoramic\b|\blong shot\b|\bvista\b/i],
];

/** The board's shot size whose words appear in a framing note, else undefined. */
export function storyboardShotSizeFromText(text: string | null | undefined): StoryboardShotSize | undefined {
  const words = (text ?? "").trim();
  if (!words) return undefined;
  for (const [id, pattern] of SHOT_SIZE_WORDS) if (pattern.test(words)) return id;
  return undefined;
}
