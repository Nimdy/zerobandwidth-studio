import "server-only";

import {
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_MODEL_MANIFEST,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_PACKAGE_ID,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_PACKAGE_REVISION,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_REVISION,
} from "@/lib/comfy/qwen-image-edit-2511-project-keyframe";
import { sha256Hex, stableJsonSha256 } from "@/lib/comfy/template-parity";
import type { WorkflowPackageBinding } from "@/lib/comfy/workflow-package-server";
import {
  planWorkflowPackageRunInputLocator,
  type WorkflowPackageRunInputLocatorPlan,
} from "@/lib/comfy/workflow-package-run-input-plan";
import {
  WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION,
  parseWorkflowPackageJobPayload,
  type WorkflowPackageJobPayload,
} from "@/lib/projects/workflow-package-job-contract";
import {
  parsePromptAuthorshipEvidence,
  type PromptAuthorshipReceiptEvidence,
} from "@/lib/projects/prompt-authorship-evidence-server";
import {
  PROJECT_KEYFRAME_MAX_SEED,
  PROJECT_KEYFRAME_OUTPUT_ROLE,
  PROJECT_KEYFRAME_RESOURCE_TYPE,
  projectKeyframeOutputPrefix,
} from "@/lib/projects/project-keyframe-workflow-package-contract";
import {
  createProjectKeyframeWorkflowPackageSourceFacts,
  parseProjectKeyframeWorkflowPackageSourceSnapshot,
  ProjectKeyframeWorkflowPackageSourceError,
  type ProjectKeyframeWorkflowPackageSourceSnapshot,
} from "@/lib/projects/project-keyframe-workflow-package-snapshot";
import { characterManagedReferenceSubjectDescription } from "@/lib/projects/character-managed-reference-recipe";
import {
  storyboardStillFinishClause,
  type StoryboardStillFinishId,
} from "@/lib/projects/storyboard-style-contract";
import { projectKeyframeSketchCast, projectKeyframeSketchEligibility } from "@/lib/projects/project-keyframe-sketch-policy";
import { validatePromptText } from "@/lib/projects/prompt-text";
import type { ComfyRef, Project, Shot } from "@/lib/projects/types";
import { storyboardBoardStyleContract } from "@/lib/projects/storyboard-board-types";

/**
 * THE STILL FROM THE SKETCH: the Qwen edit package with the panel's sketch in
 * its reference slot (2026-09-03). See `project-keyframe-sketch-policy` for
 * why it exists.
 *
 * ITS OWN SNAPSHOT, ITS OWN HASH. The plain lane's snapshot has a key set
 * fixed at fourteen and says so: adding a key there re-hashes every stored
 * snapshot and diverges every in-flight Run. So this lane wraps the plain
 * snapshot as `base` and adds what it binds beyond it: the panel and the
 * exact sketch on it, as STORE FACTS (the art's ref, run id and source hash),
 * so the store's claim and adopt can re-derive this hash from live state
 * without touching a file. The sketch's BYTES are bound separately: their
 * SHA-256 is the Run input's identity, verified when the bytes are staged
 * and again by the worker, and it rides in the intent so the receipt names
 * it. A redrawn sketch changes the art's run id, the hash diverges, and the
 * Run is refused as stale rather than made from a picture nobody approved.
 */
export const PROJECT_KEYFRAME_SKETCH_RECIPE_ID = "project-keyframe-from-sketch" as const;
/*
 * VERSION 2 (2026-09-04): THE LANE BINDS ITS OWN EDIT INSTRUCTION.
 *
 * Version 1 bound the shot's keyframe prompt raw, and the first still from a
 * sketch (run cb93eaf0, shot 3d2d0e73) showed what that text does on an edit
 * model: `composeStoryboardKeyframePrompt` drops the medium clause and adds
 * the film look, which is right for a still made from words and wrong for a
 * still made from a drawing. Qwen kept the pose and replaced the hand: the
 * wireframe-construction paragraph and "no painterly realism" put a glowing
 * CGI mannequin over the approved pencil sketch, and the shot-size clause
 * asked for a shoulders-up frame of a full-body drawing. The owner: "that
 * function exists to throw the drawing away."
 *
 * So the snapshot now carries `instruction`, composed by
 * `composeProjectKeyframeFromSketchInstruction` from the panel's own words,
 * the treatment card's palette by role, the contract's light and taxonomy:
 * keep this drawing's line, hatch, silhouette and pose; put the palette in
 * the light. No film-look prose, no framing clause. The producer's raw
 * prompt still rides in `base` with its authorship evidence; the receipt
 * shows both the words the producer owns and the text the lane bound.
 *
 * A version 1 record stays readable and keeps binding the raw prompt, so the
 * one still already made verifies as what it was.
 */
/*
 * VERSION 3 (2026-09-04, later the same day): THE CAST RIDES AS IMAGE 2.
 *
 * The first two stills from a sketch had nobody in the reference slot but
 * the sketch, and Qwen invented a man with white hair over real water. The
 * owner: "when qwen generates an image it needs to have the char in it...
 * we create keyframes with qwen chars and locations all the time; this
 * shouldn't be any different." So a cast shot no longer falls to the
 * character lane and loses its drawing: the snapshot carries
 * `castReference`, the frozen descriptor's Source Artifact by hash, the
 * payload picks the two-reference project-keyframe fork the reference sketch
 * engine already draws on, and binds it as `second-source-image` on the
 * `secondReferenceImage` slot; the instruction says the being in the
 * drawing is the one in Image 2 and names the world, so the rings are light
 * and never water. An uncast shot composes a v3 record with `castReference`
 * null, one reference, six slots, as before.
 */
export const PROJECT_KEYFRAME_SKETCH_RECIPE_VERSION = "3" as const;
export const PROJECT_KEYFRAME_SKETCH_RECIPE_VERSIONS = ["1", "2", "3", "4", "5"] as const;
/** The cast's Run input: the package's declared second input id, never a name of our own. */
export const PROJECT_KEYFRAME_SKETCH_CAST_RUN_INPUT_ROLE = "second-source-image" as const;
export const PROJECT_KEYFRAME_SKETCH_CAST_RUN_INPUT_ORDINAL = 0 as const;
export const PROJECT_KEYFRAME_SKETCH_EVIDENCE_EPOCH =
  "generation-receipt-v1:project-keyframe-from-sketch:2026-09-03" as const;
/*
 * VERSION 5 (2026-09-05, 04:50): THE WORDS DECIDE THE BODY. Version 4 put the
 * artist's words on the still, and five stills measured what "keep Image 1's
 * forms" does against them: the pencil sketch is a faceless HUMAN silhouette
 * by the medium's design, so the drawing has legs, and four stills out of
 * five kept them (or a human face) with the words present and the adopted
 * Full Body as Image 2. Same keys as version 4; the instruction gains one
 * sentence after the words: where the drawing's silhouette and the words
 * disagree about the subject's own body, the words decide, at the drawing's
 * pose, place and scale. A version 4 record reads and binds what it stored.
 */
export const PROJECT_KEYFRAME_SKETCH_SOURCE_VERSION = 5 as const;
export type ProjectKeyframeSketchSourceVersion = 1 | 2 | 3 | 4 | 5;
function isSketchSourceVersion(value: unknown): value is ProjectKeyframeSketchSourceVersion {
  return value === 1 || value === 2 || value === 3 || value === 4 || value === 5;
}
const INPUT_EXTENSION = /^(png|jpg|jpeg|webp)$/;
const CAST_REFERENCE_KEYS = ["characterId", "name", "view", "sha256", "byteLength", "extension"] as const;
/*
 * A V3 RECORD WRITTEN BEFORE `view` EXISTED (2026-09-04, 23:08 to 23:52) has
 * no such key, and it must still read: the last of those runs (b098df36) sat
 * held for an hour, re-claimed by every worker generation, because the
 * exact-key check refused its own stored record, and it blocked the whole
 * queue behind it. A key added to a snapshot WITHIN a version is optional on
 * read and hashed exactly as stored; creation always writes it.
 */
const CAST_REFERENCE_KEYS_BEFORE_VIEW = ["characterId", "name", "sha256", "byteLength", "extension"] as const;
const CAST_VIEWS = ["headshot", "front", "body", "side", "back"] as const;
export type ProjectKeyframeSketchCastView = (typeof CAST_VIEWS)[number];

/** The cast member frozen into the still's source: who, which view of them, and the exact bytes Image 2 must be. */
export interface ProjectKeyframeSketchCastReference {
  readonly characterId: string;
  readonly name: string;
  readonly view?: ProjectKeyframeSketchCastView;
  readonly sha256: string;
  readonly byteLength: number;
  readonly extension: string;
}

/**
 * THE EDIT INSTRUCTION the from-sketch lane binds, in place of the keyframe
 * prose. Image 1 is the drawing; the words say what to keep (everything) and
 * where the colour goes (the light). The palette is the treatment card's, by
 * role, because that is the one structured statement of the piece's colours
 * that carries no rendering prose; the film look's paragraph is what restaged
 * the first still and is deliberately absent.
 *
 * IDIOM-NEUTRAL, on the owner's word (2026-09-04 evening). The first wording
 * said "its line, its hatching, its silhouettes ... every stroke stays a
 * stroke", which is pencil talking: a cel or gouache sketch finished with
 * that text would come back hatched whether the producer wanted it or not.
 * The lane's invariant is composition, pose, framing and forms; hatching and
 * silhouettes live on the sketch medium and the treatment slot, where they
 * earned their panel.
 */
export function composeProjectKeyframeFromSketchInstruction(input: {
  readonly panelWords: string;
  readonly palette: readonly { readonly hex: string; readonly role: string }[];
  readonly light: string;
  readonly tags: string;
  /** The look's world, so the drawing's forms are read as what they are (rings of light, never water). */
  readonly world?: string;
  /** The look's still finish (#135). Absent / unset composes no extra clause. */
  readonly finish?: StoryboardStillFinishId | null;
  /** The cast member in Image 2, by name and by which view of them Image 2 shows; null or absent when the shot is uncast. */
  readonly cast?: { readonly name: string; readonly view?: ProjectKeyframeSketchCastView; readonly description?: string | null } | null;
}): string {
  const stop = (text: string) => text.trim().replace(/[.\s]+$/, "");
  const palette = input.palette
    .filter((entry) => typeof entry?.hex === "string" && entry.hex.trim() && typeof entry?.role === "string" && entry.role.trim())
    .map((entry) => `${entry.hex.trim()} for ${stop(entry.role)}`);
  const castName = input.cast ? stop(input.cast.name) : "";
  const castView = input.cast?.view === "side" ? " Image 2 shows this being in profile."
    : input.cast?.view === "back" ? " Image 2 shows this being from behind."
      : input.cast?.view === "body" ? " Image 2 shows this being full length, facing the camera."
        : input.cast ? " Image 2 shows this being in a close portrait." : "";
  const finishClause = storyboardStillFinishClause(input.finish ?? undefined);
  return [
    finishClause
      ? `Finish this drawing as one frame of the film, as: ${finishClause}.`
      : "Finish this drawing as one frame of the film.",
    "Keep everything in Image 1 exactly where it is: its composition, its pose, its framing and its forms; the picture is already decided.",
    /*
     * IMAGE 2 IS WHO (v3) AND HOW THE BEING IS DRAWN (#135). Face, head and
     * crest, core, hands, tail, construction, colours, and the way the being
     * itself is drawn come from Image 2, at Image 1's pose and scale. The
     * word "style" alone, measured on the proving piece 2026-09-06, pulled
     * Image 2's WHITE STUDIO PLATE into stills 2–4 (Zero's Full Body sits on
     * a cyclorama; the Ocean's ring field is never Image 2 on this lane).
     * Image 1 keeps the world. Same keys, same package, same slots.
     *
     * The design words stay generic on purpose: the sheet's anatomy is IN
     * Image 2. "The crown" was the first wording, meant as the top of the
     * head, and the first still (run cb6506d2) wore a literal gold crown: a
     * word an edit model reads as an object is an object.
     */
    input.cast
      ? `The being in Image 1's drawing is the one in Image 2${castName ? `, ${castName}` : ""}: take the face, the head and its crest, the core, the hands, the tail, the body's construction, its colours and the way the being itself is drawn from Image 2 exactly, at Image 1's pose, place and scale.${castView} Image 1 keeps the world: its void, rings, field and light. Image 2 is only the being.`
      : "",
    /*
     * THE SUBJECT IN THE ARTIST'S WORDS (v4). What neither the drawing nor
     * Image 2 shows is built from these words, not from the model's human
     * habit: the same lead the view recipes use, so one idiom reaches the
     * model from every lane.
     */
    /*
     * THE WORDS DECIDE THE BODY MATERIAL, NOT THE POSE (v5, scoped 2026-09-06).
     * Five v4 stills measured that "keep Image 1's forms" handed the pencil
     * sketch's human legs to the still. The deciding sentence was written for
     * body material and then ate composition: a rear-silhouette sketch became
     * a front-facing still. Pose, place, scale and facing stay Image 1's.
     */
    input.cast && characterManagedReferenceSubjectDescription(input.cast.description)
      ? `The subject, in the artist's words: ${stop(characterManagedReferenceSubjectDescription(input.cast.description) ?? "")}. Where these words and the drawing disagree about what the subject's own body is made of and how it ends, the words decide: build the body as they describe it. They do not change the drawing's pose, place, scale or which way it faces.`
      : "",
    stop(input.world ?? "") ? `THE WORLD: ${stop(input.world ?? "")}.` : "",
    palette.length
      ? `Put the palette into the light of the picture and nowhere else: ${palette.join("; ")}.`
      : "Put the colour into the light of the picture and nowhere else.",
    stop(input.light) ? `${stop(input.light)}.` : "",
    stop(input.tags) ? `${stop(input.tags)}.` : "",
    stop(input.panelWords) ? `THE SHOT: ${stop(input.panelWords)}.` : "",
    "One coherent image filling the whole frame; no text, lettering, captions, borders or document chrome.",
  ].filter((part) => part.length > 0).join(" ");
}

/** The text the prompt slot binds for a source of any version: the raw prompt on v1, the lane's instruction since v2. */
export function projectKeyframeSketchBoundPrompt(source: ProjectKeyframeSketchSourceSnapshot): string {
  return source.version >= 2 ? source.instruction as string : source.base.rawPrompt;
}

/** The Recipe version a source of this shape is executed and receipted under. */
export function projectKeyframeSketchRecipeVersionOf(source: ProjectKeyframeSketchSourceSnapshot): (typeof PROJECT_KEYFRAME_SKETCH_RECIPE_VERSIONS)[number] {
  return source.version === 5 ? "5" : source.version === 4 ? "4" : source.version === 3 ? "3" : source.version === 2 ? "2" : "1";
}

/** The package a source draws on: the two-reference fork when a cast member rides as Image 2, the one-reference fork otherwise. */
export function projectKeyframeSketchPackageFor(source: ProjectKeyframeSketchSourceSnapshot): { readonly artifactId: string; readonly expectedRevisionId: string } {
  return source.castReference
    ? { artifactId: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_PACKAGE_ID, expectedRevisionId: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_PACKAGE_REVISION }
    : { artifactId: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID, expectedRevisionId: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_REVISION };
}
/** The package declares its one input as "source-image" (slot referenceImage); the receipt matches the role by that id. */
export const PROJECT_KEYFRAME_SKETCH_RUN_INPUT_ROLE = "source-image" as const;
export const PROJECT_KEYFRAME_SKETCH_RUN_INPUT_ORDINAL = 0 as const;

export interface ProjectKeyframeSketchArt {
  readonly filename: string;
  readonly subfolder: string;
  readonly type: "output";
  readonly runId: string | null;
  readonly sourceSha256: string;
}

export interface ProjectKeyframeSketchSourceSnapshot {
  readonly version: ProjectKeyframeSketchSourceVersion;
  readonly kind: "from-sketch";
  readonly projectId: string;
  readonly shotId: string;
  readonly base: ProjectKeyframeWorkflowPackageSourceSnapshot;
  readonly panelId: string;
  readonly sketch: ProjectKeyframeSketchArt;
  /** Since version 2: the lane's own edit instruction, bound to the prompt slot. A version 1 record has no such key and bound `base.rawPrompt`. */
  readonly instruction?: string;
  /** Since version 3: the cast member frozen as Image 2, or null on an uncast shot. Absent on a version 1 or 2 record. */
  readonly castReference?: ProjectKeyframeSketchCastReference | null;
  /**
   * Since version 4 (2026-09-05): the cast member's own description, frozen
   * from the project's cast descriptor, as the instruction carries it, or null
   * on an uncast shot or a record with no words. The view recipes learned it
   * first (#134): the parts an image cannot show come from the artist's words
   * or from the model's human habit, and every still so far kept the sketch's
   * human legs because nothing said "a tail of cyan ribbons, no feet".
   */
  readonly castDescription?: string | null;
}

export interface ProjectKeyframeSketchArtifact {
  readonly sha256: string;
  readonly byteLength: number;
}

export class ProjectKeyframeSketchWorkflowPackageContractError extends Error {
  readonly code: "invalid-source" | "invalid-payload" | "invalid-bindings";
  constructor(code: ProjectKeyframeSketchWorkflowPackageContractError["code"], message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ProjectKeyframeSketchWorkflowPackageContractError";
    this.code = code;
  }
}

const SHA256 = /^[a-f0-9]{64}$/;

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function exactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  const canonical = [...expected].sort();
  return actual.length === canonical.length && actual.every((key, index) => key === canonical[index]);
}

function invalidSource(message: string): never {
  throw new ProjectKeyframeSketchWorkflowPackageContractError("invalid-source", message);
}

export function parseProjectKeyframeSketchSourceSnapshot(value: unknown): ProjectKeyframeSketchSourceSnapshot {
  const raw = record(value) ?? invalidSource("The sketch keyframe source must be an object.");
  if (!exactKeys(raw, raw.version === 4 || raw.version === 5
    ? ["version", "kind", "projectId", "shotId", "base", "panelId", "sketch", "instruction", "castReference", "castDescription"]
    : raw.version === 3
    ? ["version", "kind", "projectId", "shotId", "base", "panelId", "sketch", "instruction", "castReference"]
    : raw.version === 2
      ? ["version", "kind", "projectId", "shotId", "base", "panelId", "sketch", "instruction"]
      : ["version", "kind", "projectId", "shotId", "base", "panelId", "sketch"])) {
    invalidSource("The sketch keyframe source carries unexpected keys.");
  }
  if (!isSketchSourceVersion(raw.version) || raw.kind !== "from-sketch") {
    invalidSource("The sketch keyframe source version or kind is unsupported.");
  }
  let base: ProjectKeyframeWorkflowPackageSourceSnapshot;
  try {
    base = parseProjectKeyframeWorkflowPackageSourceSnapshot(raw.base);
  } catch (error) {
    throw new ProjectKeyframeSketchWorkflowPackageContractError("invalid-source", "The sketch keyframe's base source is invalid.", { cause: error });
  }
  if (raw.projectId !== base.projectId || raw.shotId !== base.shotId) {
    invalidSource("The sketch keyframe source disagrees with its base about the project or the shot.");
  }
  if (typeof raw.panelId !== "string" || raw.panelId.length === 0) invalidSource("The sketch keyframe source names no panel.");
  const sketch = record(raw.sketch) ?? invalidSource("The sketch keyframe source names no sketch.");
  if (!exactKeys(sketch, ["filename", "subfolder", "type", "runId", "sourceSha256"])) invalidSource("The sketch keyframe's sketch carries unexpected keys.");
  if (
    typeof sketch.filename !== "string" || sketch.filename.length === 0
    || typeof sketch.subfolder !== "string"
    || sketch.type !== "output"
    || (sketch.runId !== null && (typeof sketch.runId !== "string" || sketch.runId.length === 0))
    || typeof sketch.sourceSha256 !== "string" || !SHA256.test(sketch.sourceSha256)
  ) invalidSource("The sketch keyframe's sketch is not a complete stored art reference.");
  if (raw.version >= 2 && (typeof raw.instruction !== "string" || validatePromptText(raw.instruction, "executable") !== null)) {
    invalidSource("The sketch keyframe source carries no executable edit instruction.");
  }
  let castDescription: string | null | undefined;
  if (raw.version >= 4) {
    if (raw.castDescription !== null && (typeof raw.castDescription !== "string" || raw.castDescription !== characterManagedReferenceSubjectDescription(raw.castDescription))) {
      invalidSource("The sketch keyframe's cast description is not stored as the instruction carries it.");
    }
    if (raw.castDescription !== null && raw.castReference === null) invalidSource("The sketch keyframe carries a cast description with no cast.");
    castDescription = raw.castDescription as string | null;
  }
  let castReference: ProjectKeyframeSketchCastReference | null = null;
  if (raw.version >= 3 && raw.castReference !== null) {
    const cast = record(raw.castReference) ?? invalidSource("The sketch keyframe's cast reference must be an object or null.");
    const hasView = Object.hasOwn(cast, "view");
    if (!exactKeys(cast, hasView ? [...CAST_REFERENCE_KEYS] : [...CAST_REFERENCE_KEYS_BEFORE_VIEW])) invalidSource("The sketch keyframe's cast reference carries unexpected keys.");
    if (
      typeof cast.characterId !== "string" || cast.characterId.length === 0
      || typeof cast.name !== "string"
      || (hasView && !(CAST_VIEWS as readonly string[]).includes(cast.view as string))
      || typeof cast.sha256 !== "string" || !SHA256.test(cast.sha256)
      || !Number.isSafeInteger(cast.byteLength) || (cast.byteLength as number) <= 0
      || typeof cast.extension !== "string" || !INPUT_EXTENSION.test(cast.extension)
    ) invalidSource("The sketch keyframe's cast reference is not a complete hash-bound Source Artifact.");
    castReference = Object.freeze({
      characterId: cast.characterId, name: cast.name,
      ...(hasView ? { view: cast.view as ProjectKeyframeSketchCastView } : {}),
      sha256: cast.sha256, byteLength: cast.byteLength as number, extension: cast.extension,
    });
  }
  return Object.freeze({
    version: raw.version,
    kind: "from-sketch",
    projectId: base.projectId,
    shotId: base.shotId,
    base,
    panelId: raw.panelId,
    ...(raw.version >= 2 ? { instruction: raw.instruction as string } : {}),
    ...(raw.version >= 3 ? { castReference } : {}),
    ...(raw.version >= 4 ? { castDescription } : {}),
    sketch: Object.freeze({
      filename: sketch.filename,
      subfolder: sketch.subfolder,
      type: "output",
      runId: sketch.runId as string | null,
      sourceSha256: sketch.sourceSha256,
    }),
  });
}

/**
 * From live store state only. Throws the plain lane's source error when the
 * shot is not eligible, with the sketch policy's words, so the store's CAS
 * re-derivation reads "diverged" for a shot that lost its sketch.
 */
export function createProjectKeyframeSketchSourceSnapshot(project: Project, shot: Shot): ProjectKeyframeSketchSourceSnapshot {
  const eligibility = projectKeyframeSketchEligibility(project, shot);
  if (!eligibility.eligible || !eligibility.panel?.art) {
    throw new ProjectKeyframeWorkflowPackageSourceError(eligibility.blockers[0]?.message ?? "The shot has no sketch to make its still from.");
  }
  /*
   * THE FACTS, NOT THE PLAIN GATE (v3): the plain lane refuses a cast shot and
   * this lane welcomes one, so the base is the shared facts and the gate is
   * the sketch policy above, which has already run.
   */
  const base = createProjectKeyframeWorkflowPackageSourceFacts(project, shot);
  const art = eligibility.panel.art;
  const board = project.storyboardBoard ?? null;
  const contract = board ? storyboardBoardStyleContract(board) : null;
  const cast = projectKeyframeSketchCast(project, shot);
  const castReference: ProjectKeyframeSketchCastReference | null = cast
    ? {
      characterId: cast.characterId,
      name: cast.name,
      view: cast.view,
      sha256: cast.sha256,
      byteLength: cast.byteLength,
      extension: ((/\.([a-z0-9]+)$/i.exec(cast.ref.filename)?.[1] ?? "png").toLowerCase()),
    }
    : null;
  const castDescription = cast ? characterManagedReferenceSubjectDescription(cast.description) : null;
  const instruction = composeProjectKeyframeFromSketchInstruction({
    panelWords: eligibility.panel.sketchPrompt,
    palette: board?.treatmentCard?.palette ?? [],
    light: contract?.light ?? "",
    tags: contract?.tags ?? "",
    world: contract?.world ?? "",
    finish: contract?.finish,
    cast: cast ? { name: cast.name, view: cast.view, description: castDescription } : null,
  });
  return parseProjectKeyframeSketchSourceSnapshot({
    version: PROJECT_KEYFRAME_SKETCH_SOURCE_VERSION,
    kind: "from-sketch",
    projectId: base.projectId,
    shotId: base.shotId,
    base,
    panelId: eligibility.panel.id,
    instruction,
    castReference,
    castDescription,
    sketch: {
      filename: art.ref.filename,
      subfolder: art.ref.subfolder ?? "",
      type: "output",
      runId: art.runId ?? null,
      sourceSha256: art.sourceSha256,
    },
  });
}

/** The CAS token: the base's source facts (never its claim state) plus the panel and the exact sketch. */
export function projectKeyframeSketchWorkflowPackageSourceSha256(value: unknown): string {
  const source = parseProjectKeyframeSketchSourceSnapshot(value);
  const { claimState: _claimState, ...baseFacts } = source.base;
  return stableJsonSha256({ ...source, base: baseFacts });
}

/**
 * SHA of the instruction a from-sketch still would bind now. Not the full
 * source SHA: that includes priorMedia.keyframe, which becomes the still
 * itself at adopt and would mark every still stale on landing.
 */
export function projectKeyframeSketchCurrentInstructionSha256(project: Project, shot: Shot): string | null {
  try {
    const source = createProjectKeyframeSketchSourceSnapshot(project, shot);
    const text = source.version >= 2 ? source.instruction ?? "" : source.base.rawPrompt;
    return sha256Hex(text);
  } catch {
    return null;
  }
}

/**
 * An adopted from-sketch still whose stored instruction SHA is not the live
 * composer. Legacy stills with no stored SHA are not marked: we cannot know.
 * A shot that lost its sketch (current is null) is stale.
 */
export function fromSketchStillIsStale(project: Project, shot: Shot): boolean {
  if (!shot.keyframe || !shot.keyframeSketch) return false;
  const stored = shot.keyframeFromSketchInstructionSha256;
  if (typeof stored !== "string" || !/^[a-f0-9]{64}$/.test(stored)) return false;
  const current = projectKeyframeSketchCurrentInstructionSha256(project, shot);
  return current !== stored;
}

export function staleFromSketchStillShotIds(project: Project): readonly string[] {
  return project.shots.filter((shot) => fromSketchStillIsStale(project, shot)).map((shot) => shot.id);
}

export function projectKeyframeSketchRef(source: ProjectKeyframeSketchSourceSnapshot): ComfyRef {
  return { filename: source.sketch.filename, subfolder: source.sketch.subfolder, type: "output" };
}

function sketchExtension(source: ProjectKeyframeSketchSourceSnapshot): string {
  const match = /\.([a-z0-9]+)$/i.exec(source.sketch.filename);
  return (match?.[1] ?? "png").toLowerCase();
}

export function projectKeyframeSketchRunInputPlan(input: {
  readonly runId: string;
  readonly source: ProjectKeyframeSketchSourceSnapshot;
  readonly artifact: ProjectKeyframeSketchArtifact;
}): WorkflowPackageRunInputLocatorPlan {
  try {
    return planWorkflowPackageRunInputLocator({
      runId: input.runId,
      role: PROJECT_KEYFRAME_SKETCH_RUN_INPUT_ROLE,
      ordinal: PROJECT_KEYFRAME_SKETCH_RUN_INPUT_ORDINAL,
      sha256: input.artifact.sha256,
      extension: sketchExtension(input.source),
    });
  } catch (error) {
    throw new ProjectKeyframeSketchWorkflowPackageContractError("invalid-bindings", "The sketch keyframe cannot derive its Run input selector from the sketch's hash.", { cause: error });
  }
}

/** The cast's Run input plan, or null on an uncast source: the second declared input, derived from the frozen artifact's hash. */
export function projectKeyframeSketchCastRunInputPlan(input: {
  readonly runId: string;
  readonly source: ProjectKeyframeSketchSourceSnapshot;
}): WorkflowPackageRunInputLocatorPlan | null {
  const cast = input.source.castReference;
  if (!cast) return null;
  try {
    return planWorkflowPackageRunInputLocator({
      runId: input.runId,
      role: PROJECT_KEYFRAME_SKETCH_CAST_RUN_INPUT_ROLE,
      ordinal: PROJECT_KEYFRAME_SKETCH_CAST_RUN_INPUT_ORDINAL,
      sha256: cast.sha256,
      extension: cast.extension,
    });
  } catch (error) {
    throw new ProjectKeyframeSketchWorkflowPackageContractError("invalid-bindings", "The sketch keyframe cannot derive its cast Run input selector from the cast's hash.", { cause: error });
  }
}

function promptAuthorshipMatchesSource(evidence: PromptAuthorshipReceiptEvidence, source: ProjectKeyframeSketchSourceSnapshot): boolean {
  const base = source.base;
  if (evidence.projectId !== base.projectId || evidence.shotId !== base.shotId || evidence.currentPromptSha256 !== sha256Hex(base.rawPrompt)) return false;
  if (evidence.kind === "exact") return base.promptAuthorshipPointer === null;
  return base.promptAuthorshipPointer !== null && stableJsonSha256(evidence.acceptance) === stableJsonSha256(base.promptAuthorshipPointer);
}

function parseArtifact(value: unknown): ProjectKeyframeSketchArtifact | null {
  const raw = record(value);
  if (!raw || !exactKeys(raw, ["sha256", "byteLength"])) return null;
  if (typeof raw.sha256 !== "string" || !SHA256.test(raw.sha256)) return null;
  if (!Number.isSafeInteger(raw.byteLength) || (raw.byteLength as number) <= 0) return null;
  return Object.freeze({ sha256: raw.sha256, byteLength: raw.byteLength as number });
}

function bindingMap(bindings: readonly WorkflowPackageBinding[]): Map<string, unknown> {
  return new Map(bindings.map((binding) => [binding.slotId, binding.value]));
}

export function createProjectKeyframeSketchWorkflowPackagePayload(input: {
  readonly runId: string;
  readonly source: ProjectKeyframeSketchSourceSnapshot;
  readonly promptAuthorship: PromptAuthorshipReceiptEvidence;
  readonly artifact: ProjectKeyframeSketchArtifact;
}): WorkflowPackageJobPayload {
  const source = parseProjectKeyframeSketchSourceSnapshot(input.source);
  const promptAuthorship = parsePromptAuthorshipEvidence(input.promptAuthorship);
  if (!promptAuthorship || !promptAuthorshipMatchesSource(promptAuthorship, source)) {
    throw new ProjectKeyframeSketchWorkflowPackageContractError("invalid-payload", "The sketch keyframe prompt authorship does not own the exact source prompt.");
  }
  const artifact = parseArtifact(input.artifact);
  if (!artifact) throw new ProjectKeyframeSketchWorkflowPackageContractError("invalid-payload", "The sketch's byte identity is incomplete.");
  const runInput = projectKeyframeSketchRunInputPlan({ runId: input.runId, source, artifact });
  const castInput = projectKeyframeSketchCastRunInputPlan({ runId: input.runId, source });
  const scope = { projectId: source.projectId, shotId: source.shotId };
  return assertProjectKeyframeSketchWorkflowPackagePayload({
    contractVersion: WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION,
    evidenceEpoch: PROJECT_KEYFRAME_SKETCH_EVIDENCE_EPOCH,
    resource: {
      type: PROJECT_KEYFRAME_RESOURCE_TYPE,
      id: source.shotId,
      sourceSnapshot: source,
      sourceSha256: projectKeyframeSketchWorkflowPackageSourceSha256(source),
    },
    intent: {
      projectId: source.projectId,
      shotId: source.shotId,
      panelId: source.panelId,
      sketchArtifact: artifact,
      request: {},
      promptAuthorship,
    },
    recipe: { id: PROJECT_KEYFRAME_SKETCH_RECIPE_ID, version: projectKeyframeSketchRecipeVersionOf(source) },
    package: projectKeyframeSketchPackageFor(source),
    bindings: [
      { slotId: "referenceImage", value: runInput.selector },
      ...(castInput ? [{ slotId: "secondReferenceImage", value: castInput.selector }] : []),
      { slotId: "prompt", value: projectKeyframeSketchBoundPrompt(source) },
      { slotId: "seed", value: source.base.seed },
      { slotId: "width", value: source.base.width },
      { slotId: "height", value: source.base.height },
      { slotId: "outputPrefix", value: projectKeyframeOutputPrefix(scope) },
    ],
    engine: "qwen-image-edit",
    output: { role: PROJECT_KEYFRAME_OUTPUT_ROLE, mediaKind: "image", cardinality: "one" },
    modelManifest: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_MODEL_MANIFEST,
  }, { runId: input.runId, ...scope });
}

export function assertProjectKeyframeSketchWorkflowPackagePayload(
  value: unknown,
  expectedScope?: { readonly runId?: string; readonly projectId: string; readonly shotId: string },
): WorkflowPackageJobPayload {
  const payload = parseWorkflowPackageJobPayload(value);
  const invalid = (message: string): never => { throw new ProjectKeyframeSketchWorkflowPackageContractError("invalid-payload", message); };
  if (payload.recipe.id !== PROJECT_KEYFRAME_SKETCH_RECIPE_ID || !(PROJECT_KEYFRAME_SKETCH_RECIPE_VERSIONS as readonly string[]).includes(payload.recipe.version)) invalid("The Recipe is not the sketch keyframe Recipe.");
  if (payload.evidenceEpoch !== PROJECT_KEYFRAME_SKETCH_EVIDENCE_EPOCH) invalid("The sketch keyframe evidence epoch is unsupported.");
  if (
    !([QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID, QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_PACKAGE_ID] as readonly string[]).includes(payload.package.artifactId)
    || !([QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_REVISION, QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_PACKAGE_REVISION] as readonly string[]).includes(payload.package.expectedRevisionId)
    || payload.engine !== "qwen-image-edit"
    || payload.output.role !== PROJECT_KEYFRAME_OUTPUT_ROLE
    || payload.output.mediaKind !== "image"
    || payload.output.cardinality !== "one"
  ) invalid("The sketch keyframe package, engine or output identity is unsupported.");
  if (
    payload.contractVersion !== WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION
    || stableJsonSha256(payload.modelManifest) !== stableJsonSha256(QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_MODEL_MANIFEST)
  ) invalid("The sketch keyframe model manifest is not the pinned Qwen project keyframe manifest.");
  if (payload.resource.type !== PROJECT_KEYFRAME_RESOURCE_TYPE) invalid("The sketch keyframe resource type is not project-keyframe.");
  const source = parseProjectKeyframeSketchSourceSnapshot(payload.resource.sourceSnapshot);
  if (payload.recipe.version !== projectKeyframeSketchRecipeVersionOf(source)) invalid("The sketch keyframe Recipe version does not match its source's shape.");
  const expectedPackage = projectKeyframeSketchPackageFor(source);
  if (payload.package.artifactId !== expectedPackage.artifactId || payload.package.expectedRevisionId !== expectedPackage.expectedRevisionId) {
    invalid("The sketch keyframe package does not match its source: a cast still draws on the two-reference fork, an uncast one on the one-reference fork.");
  }
  if (payload.resource.id !== source.shotId) invalid("The sketch keyframe resource id is not the shot.");
  if (payload.resource.sourceSha256 !== projectKeyframeSketchWorkflowPackageSourceSha256(source)) invalid("The sketch keyframe source hash does not match its snapshot.");
  if (expectedScope && (expectedScope.projectId !== source.projectId || expectedScope.shotId !== source.shotId)) invalid("The sketch keyframe payload is outside the expected scope.");

  const intent = record(payload.intent) ?? invalid("The sketch keyframe intent is missing.");
  if (!exactKeys(intent, ["projectId", "shotId", "panelId", "sketchArtifact", "request", "promptAuthorship"])) invalid("The sketch keyframe intent carries unexpected keys.");
  const request = record(intent.request);
  const promptAuthorship = parsePromptAuthorshipEvidence(intent.promptAuthorship);
  const artifact = parseArtifact(intent.sketchArtifact);
  if (
    intent.projectId !== source.projectId || intent.shotId !== source.shotId || intent.panelId !== source.panelId
    || !request || !exactKeys(request, [])
    || !promptAuthorship || !promptAuthorshipMatchesSource(promptAuthorship, source)
    || !artifact
  ) invalid("The sketch keyframe intent, authorship, sketch bytes or cross-links are invalid.");

  if (!artifact) throw new ProjectKeyframeSketchWorkflowPackageContractError("invalid-payload", "The sketch keyframe intent has no sketch bytes.");
  const boundArtifact: ProjectKeyframeSketchArtifact = artifact;
  const values = bindingMap(payload.bindings);
  const slots = ["referenceImage", ...(source.castReference ? ["secondReferenceImage"] : []), "prompt", "seed", "width", "height", "outputPrefix"];
  if (payload.bindings.length !== slots.length || !slots.every((slot) => values.has(slot))) {
    throw new ProjectKeyframeSketchWorkflowPackageContractError("invalid-bindings", source.castReference
      ? "The sketch keyframe with a cast binds exactly seven slots: the sketch, the cast, the prompt, the seed, the size and the prefix."
      : "The sketch keyframe binds exactly six slots.");
  }
  const runId = expectedScope?.runId ?? (typeof values.get("referenceImage") === "string" ? null : null);
  if (runId) {
    const expected = projectKeyframeSketchRunInputPlan({ runId, source, artifact: boundArtifact });
    if (values.get("referenceImage") !== expected.selector) {
      throw new ProjectKeyframeSketchWorkflowPackageContractError("invalid-bindings", "The sketch keyframe referenceImage must be the Run input selector derived from the sketch's hash.");
    }
    const expectedCast = projectKeyframeSketchCastRunInputPlan({ runId, source });
    if (expectedCast && values.get("secondReferenceImage") !== expectedCast.selector) {
      throw new ProjectKeyframeSketchWorkflowPackageContractError("invalid-bindings", "The sketch keyframe secondReferenceImage must be the Run input selector derived from the cast's hash.");
    }
  } else if (typeof values.get("referenceImage") !== "string" || (values.get("referenceImage") as string).length === 0
    || (source.castReference && (typeof values.get("secondReferenceImage") !== "string" || (values.get("secondReferenceImage") as string).length === 0))) {
    throw new ProjectKeyframeSketchWorkflowPackageContractError("invalid-bindings", "The sketch keyframe reference selector is missing.");
  }
  const seed = values.get("seed");
  if (
    values.get("prompt") !== projectKeyframeSketchBoundPrompt(source)
    || validatePromptText(values.get("prompt"), "executable") !== null
    || seed !== source.base.seed || !Number.isSafeInteger(seed) || (seed as number) < 0 || (seed as number) > PROJECT_KEYFRAME_MAX_SEED
    || values.get("width") !== source.base.width || values.get("height") !== source.base.height
    || values.get("outputPrefix") !== projectKeyframeOutputPrefix({ projectId: source.projectId, shotId: source.shotId })
  ) {
    throw new ProjectKeyframeSketchWorkflowPackageContractError("invalid-bindings", "The sketch keyframe bindings differ from the exact immutable Shot source.");
  }
  return payload;
}

export function projectKeyframeSketchWorkflowPackageSource(payload: WorkflowPackageJobPayload): ProjectKeyframeSketchSourceSnapshot {
  return parseProjectKeyframeSketchSourceSnapshot(assertProjectKeyframeSketchWorkflowPackagePayload(payload).resource.sourceSnapshot);
}

export function projectKeyframeSketchArtifactOf(payload: WorkflowPackageJobPayload): ProjectKeyframeSketchArtifact {
  const intent = record(assertProjectKeyframeSketchWorkflowPackagePayload(payload).intent);
  const artifact = parseArtifact(intent?.sketchArtifact);
  if (!artifact) throw new ProjectKeyframeSketchWorkflowPackageContractError("invalid-payload", "The sketch keyframe intent has no sketch bytes.");
  return artifact;
}

export function assertProjectKeyframeSketchWorkflowPackageRunIdentity(
  payload: WorkflowPackageJobPayload,
  run: { readonly projectId: string; readonly shotId: string | null; readonly stage: string | null; readonly resourceType: string; readonly resourceId: string },
): void {
  const source = projectKeyframeSketchWorkflowPackageSource(payload);
  if (
    run.projectId !== source.projectId || run.shotId !== source.shotId
    || run.resourceType !== PROJECT_KEYFRAME_RESOURCE_TYPE || run.resourceId !== source.shotId || run.stage !== "keyframe"
  ) {
    throw new Error("Sketch project-keyframe indexed Run identity disagrees with its immutable source.");
  }
}
