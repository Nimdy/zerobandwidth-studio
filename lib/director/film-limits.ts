import { LTX_MOTION_CAPABILITIES, ltxMotionCapabilitiesOn } from "@/lib/comfy/ltx-package-selection";
import { EDIT_BRIDGE_CONTINUITY } from "@/lib/projects/edit-ai-operations";
import { FILM_COMPOSER_VERSIONS } from "@/lib/projects/film-board-types";
import { FILM_COMPOSER_VERSION } from "@/lib/projects/planning/film-compose";
import { filmPlanningApplies } from "@/lib/projects/planning/film-sources";
import { DIRECTOR_MOTION_MOVES } from "@/lib/projects/planning/shots-types";
import type { Project } from "@/lib/projects/types";
import { DIRECTOR_CRAFT_FACT_CITATION, directorCraftClaimWords, directorCraftFacts } from "./craft-facts";
import { FILM_ADD_INSIDE_LABEL, filmAddInsideCost } from "./film-next-step";
import { DIRECTOR_NO_MODEL_SENTENCE, directorAskedSpans, directorOperationWithExample, directorUnsupportedOperationAsked, directorUnsupportedOperationsNamed } from "./operation-catalogue";

/**
 * WHAT A FILM DOES WITH A REQUEST IT CANNOT PLAN THE WAY IT IS ASKED (wave 2, 2026-11-23), answered from the owners
 * that decide it, with no model. The evaluation's K3 ("When she reaches the jetty I want a slow tilt up from her boots to
 * her face.") and K3b reached the 4B, which called the tilt "compelling and emotionally resonant" and invented a way to
 * get it, while the Film composer writes no camera move at all with anyone in frame and this rig has measured why.
 *
 * Each reply states what the Studio does and what it has measured; it neither chooses nor forbids a creative move.
 */

export interface DirectorFilmLimitAnswer {
  readonly text: string;
  /** What the reply was read from, for the turn's reading. */
  readonly sources: readonly { readonly kind: string; readonly id: string; readonly label: string }[];
}

/* Further openings for a span here: a request for a move is as much an ask as a question about one. */
const ALSO_ASKED = /\b(?:recommend|suggest|propose|give\s+me|add|use|let['’]?s)\b/gi;

/*
 * A CAMERA MOVE OR HOLD, IN CAMERA-ONLY FORMS: "a slow tilt", "a pan left", "a crane shot", "a dolly", "a zoom in",
 * "an orbit", "a push-in", "a pull-back", "a tracking shot", "a camera move"; "the camera tilts/pans/…"; "a static or
 * locked-off camera"; "hold the framing still". Never the bare noun "a still", and never a move of anything but the
 * camera ("she tilts her head", "a pan of bread", "she pulls back her hood").
 */
const CAMERA_FORMS = new RegExp([
  String.raw`\b(?:an?|the|slow|gentle|slight|small|smooth)\s+(?:(?:slow|gentle|slight|small|smooth)\s+)*(?:tilt(?:\s+(?:up|down))?|pan\s+(?:left|right|across|over)|crane\s+shot|dolly(?:\s+(?:in|out|shot))?|zoom\s+(?:in|out)|orbit|push[\s-]?in|pull[\s-]?back|tracking\s+shot|camera\s+move(?:ment)?)\b`,
  String.raw`\b(?:camera|view|shot)\s+(?:tilts|pans|cranes|zooms|orbits|tracks|pushes|pulls)\b`,
  String.raw`\b(?:static|locked[\s-]?off|steady)\s+camera\b`,
  String.raw`\b(?:hold|keep)\s+the\s+(?:camera|view|framing)\s+(?:still|steady)\b`,
].join("|"), "i");

/**
 * The camera words alone: a camera move or hold in a camera-only form, inside an asked span. For a reader with no project
 * in hand that runs only on a Film (the story parser's draft-reply branch, wave 2 corr-8, which declines these). Pure.
 */
export function directorCameraMoveAsked(text: string): boolean {
  return directorAskedSpans(text, ALSO_ASKED).some(span => CAMERA_FORMS.test(span));
}
/** A camera move or hold named anywhere, in its camera-only forms: a message that is itself a request needs no asked span. Pure. */
export function directorCameraMoveNamed(text: string): boolean {
  return CAMERA_FORMS.test(text);
}
/** True when a Film message asks for a camera move or hold in a camera-only form, inside an asked span. Pure. */
export function directorFilmCameraAsked(text: string, project: Pick<Project, "kind" | "song">): boolean {
  return filmPlanningApplies(project) && directorCameraMoveAsked(text);
}

/** The composer version from which a Film's clip words carry no camera move while anyone is in frame (§8dd, §8dg). */
const NO_CAMERA_WITH_PERSON = "film-panel@11";

/**
 * The fixed reply to a camera request on a Film, or null when the message is not one. Five clauses, each from its owner:
 * the composer's rule, the measured camera facts, this machine's Bridge and the Editor's "Land on…", the literal motion
 * preview, and the closing no-model sentence.
 *
 * IN THE ARTIST'S WORDS (plain names follow-up, 2026-11-24): the composer's version ids ("film-panel@11"), the register's
 * finding ids and the MEASURED_REFERENCE sections were printed in the reply. They are the reply's sources now, which the
 * conversation's "Sources and timing" shows; the reply says what the composer does and what was measured.
 */
export function directorFilmCameraAnswer(text: string, project: Pick<Project, "kind" | "song">, hardwareProfileId: string): DirectorFilmLimitAnswer | null {
  if (!directorFilmCameraAsked(text, project)) return null;
  const moves = DIRECTOR_MOTION_MOVES.join(" or a ");
  const current = FILM_COMPOSER_VERSIONS.indexOf(FILM_COMPOSER_VERSION) >= FILM_COMPOSER_VERSIONS.indexOf(NO_CAMERA_WITH_PERSON);
  const composer = current
    ? `On a Film, a clip's words carry no camera move while anyone is in frame: this Studio's Film composer writes them that way. With nobody in frame, the plan writes a ${moves}.`
    : `On a Film, the plan writes only a ${moves}: this Studio's Film composer writes them that way.`;
  const facts = directorCraftFacts("camera");
  const bridge = LTX_MOTION_CAPABILITIES.find(capability => capability.id === "bridge")!;
  const here = ltxMotionCapabilitiesOn(hardwareProfileId).includes("bridge");
  const lines = [
    "What this Studio does with a camera move on a Film, and what it has measured:",
    composer,
    `${DIRECTOR_CRAFT_FACT_CITATION[0].toUpperCase()}${DIRECTOR_CRAFT_FACT_CITATION.slice(1)}: ${facts.map(directorCraftClaimWords).join(" ")}`,
    `Where a take ends is set by a picture, not by words: ${bridge.label}. In the Editor, a clip's “Land on…” renders a new take that ends on the next shot's still in the same scene. ${EDIT_BRIDGE_CONTINUITY} ${here ? "This machine runs it." : "This machine does not run it."}`,
    `Once a Shot exists, you can preview your own action and framing words for it: ${directorOperationWithExample("preview-literal-motion")}.`,
    DIRECTOR_NO_MODEL_SENTENCE,
  ];
  return { text: lines.join("\n\n"), sources: [{ kind: "film-composer", id: FILM_COMPOSER_VERSION, label: `Film composer · ${FILM_COMPOSER_VERSION}` },
    ...(current && NO_CAMERA_WITH_PERSON !== FILM_COMPOSER_VERSION ? [{ kind: "film-composer", id: NO_CAMERA_WITH_PERSON, label: `Film composer · no camera move with anyone in frame since ${NO_CAMERA_WITH_PERSON}` }] : []),
    ...facts.map(fact => ({ kind: "rnd-finding", id: fact.finding, label: `R&D finding · ${fact.reference}` }))] };
}

/*
 * AN INSIDE SCENE, ASKED FOR (wave 2, cap-film-inside): "a scene inside the Stone Farmhouse, in its kitchen" (K2) and "a
 * kitchen scene inside the Stone Farmhouse" (K2b) inside an asked span. K2 was answered with the accepted-places record
 * and K2b by the 4B, which invented a new shot entry; a Film place is one picture with one setting, so an inside is a
 * place of its own, planned through the look (owner decision C, 2026-11-23; docs/FILM_PLANNING.md "Indoor scenes").
 */
const INSIDE_FORMS = new RegExp([
  String.raw`\b(?:a|the)\s+(?:scene|shot|moment)\s+(?:inside|indoors|in\s+(?:the|its|her|his|their)\s+(?:kitchen|living\s+room|bedroom|hallway|cellar|attic|room))\b`,
  String.raw`\b(?:kitchen|inside|interior|indoor)\s+(?:scene|shot)s?\b`,
].join("|"), "i");

/*
 * SEEING AN INSIDE SCENE AGAIN IS NOT ASKING FOR ONE (step-2 review leftover): "Can you show the interior scene again?" got
 * the indoor-planning reply. A span that asks to show, see, play, open or find a definite inside scene ("the interior
 * scene") refers to something already there; "a kitchen scene", "a scene inside the farmhouse" and "use the kitchen scene
 * from the story" still ask for one.
 */
const SEES_INSIDE = /\b(?:show|see|play|replay|view|watch|open|display|find|look\s+at)\b[^.!?]{0,30}\b(?:the|that|this|my|our|its)\s+(?:\w+\s+){0,2}(?:inside|interior|indoor|kitchen)\s+(?:scene|shot)s?\b/i;
/** The inside-scene words alone, inside an asked span; for a reader with no project that runs only on a Film (corr-8). Pure. */
export function directorInsideSceneAsked(text: string): boolean {
  return directorAskedSpans(text).some(span => INSIDE_FORMS.test(span) && !SEES_INSIDE.test(span));
}
/** True when a Film message asks for a scene inside a building, inside an asked span. Pure. */
export function directorFilmInsideAsked(text: string, project: Pick<Project, "kind" | "song">): boolean {
  return filmPlanningApplies(project) && directorInsideSceneAsked(text);
}

/** The fixed reply to an inside scene asked for on a Film, read from the indoor owners, or null. It reads no state. */
export function directorFilmInsideAnswer(text: string, project: Pick<Project, "kind" | "song">): DirectorFilmLimitAnswer | null {
  if (!directorFilmInsideAsked(text, project)) return null;
  const lines = [
    "How a scene inside a building is planned on a Film:",
    "Each Film place is one picture with one setting, outside or inside. An inside is a place of its own, with its own picture and setting interior, in its building's world, joined to the outside by a door the plan names.",
    "Before the look is chosen, say it in the story: the three looks then plan the inside as a place, and a look whose story goes inside with no inside place is held until it has one.",
    `After the look is chosen, when the scene timing or the shot list puts an inside moment at an outdoor place, its card offers “${FILM_ADD_INSIDE_LABEL}”. ${filmAddInsideCost("that place")}`,
    `The closest operations this conversation can start: ${directorOperationWithExample("revise-story")}, ${directorOperationWithExample("request-correction")}.`,
    DIRECTOR_NO_MODEL_SENTENCE,
  ];
  return { text: lines.join("\n\n"), sources: [{ kind: "film-planner-rule", id: "PITCH-INSIDE", label: "Film look · an inside needs its own place (film-look@7)" },
    { kind: "film-step", id: "add-inside", label: `Film card · ${FILM_ADD_INSIDE_LABEL}` }] };
}

/**
 * WHETHER ANOTHER FIXED ANSWER OWNS THIS REQUEST (fix round part 2, finding 5): an unsupported operation named or asked,
 * a closed ask, a camera move or an inside scene. A message that opens "Fix", "Correct" or "Revise" and is one of these
 * reaches that answer, never a planning correction or its "does not name the current question" refusal.
 */
export function directorRequestOwnedElsewhere(words: string): boolean {
  return directorUnsupportedOperationsNamed(words).length > 0 || !!directorUnsupportedOperationAsked(words)
    || directorCameraMoveAsked(words) || directorCameraMoveNamed(words) || directorInsideSceneAsked(words);
}
