/**
 * THE OPERATIONS FOR THE QUESTION'S AREA, BY NAME, AND WHERE THEY ARE DONE (director context fixes, 2026-11-24).
 *
 * The capabilities section names the operation families on every turn, and every operation by name only when the
 * message asks outright what can be done (`directorOperationCatalogueText`): naming them all on every turn changed the
 * first section of the pack, and with it the prompt prefix the Spark's 4B keeps, and did not fit a 40-Shot Film's
 * budget. So most questions read families alone. Blind grades of the live evaluation found the cost: on "Make the jetty
 * scene longer", "Change only the ending …", the continuity and fix-plan questions and the warm-ending and dawn
 * suggestions (P1-O-longer, P1-O-ending, P1-X-*, P1-C-*) the model had no operation name to give, and invented ones
 * ("add shot", "rebalance film"), or sent the artist nowhere; with the names but nothing saying where each is done it
 * sent location pictures to character references (C19-B, C19-C, L062).
 *
 * This reads the AREA a question is about from its words (the story, the length, the places, the people, the look,
 * the stills, the motion, the shot list, the cut, quality), and names that area's operations, read from the catalogue
 * (name, family, its own example phrasing and what must be shown first), with where in the app the area's work is,
 * read from that work's own owner: a planning stage's card and tab (`FILM_STAGE_WORDS`), the place-views step
 * (`FILM_PLACE_VIEWS_STEP`), a workspace tab (`ARTIST_STAGES`). An area whose place no owner records says none. A
 * question that names no area reads the current step's operations, labelled as such and as no route for what was asked;
 * a question about something no operation does reads none. The section stands after the project records,
 * so the prompt before it is unchanged from turn to turn. Pure: description only; nothing here parses a command or
 * starts one.
 */
import { ARTIST_STAGES, type ArtistStage } from "@/lib/projects/artist-workspace-stage";
import { filmPlanningApplies } from "@/lib/projects/planning/film-sources";
import type { Project } from "@/lib/projects/types";
import { DIRECTOR_OPERATIONS, directorOperationName, directorUnsupportedOperationTopics, type DirectorOperationKind } from "./operation-catalogue";
import { FILM_PLACE_VIEWS_STEP, FILM_STAGE_WORDS } from "./film-next-step";
import { DIRECTOR_CURRENT_STEP_OPERATIONS_LABEL } from "./pack-labels";
import type { DirectorCapabilityArea } from "./fact-claims";

export type DirectorOperationAreaId = "story" | "length" | "places" | "people" | "look" | "notes" | "stills" | "motion" | "shot-list" | "cut" | "sound" | "quality";

/** Where an area's work is in the app: a Film planning stage's card (and its tab), or a workspace tab. */
export type DirectorAreaPlace = { readonly stage: string; readonly note?: string } | { readonly tab: ArtistStage; readonly note?: string };

export interface DirectorOperationArea {
  readonly id: DirectorOperationAreaId;
  /** The area in the artist's words. */
  readonly words: string;
  /** The artist's words that ask about it, only where they mean it (a word with a common other meaning, only in context). */
  readonly pattern: RegExp | readonly RegExp[];
  readonly kinds: readonly DirectorOperationKind[];
  readonly where: readonly DirectorAreaPlace[];
}

const ASSET_KINDS: readonly DirectorOperationKind[] = ["prepare-assets", "authorize-asset-candidates", "pick-asset-candidate", "make-asset-official"];

/*
 * In the order a tie is broken. Every kind is the catalogue's own (`satisfies` below keeps it so).
 *
 * A WORD WITH A COMMON OTHER MEANING COUNTS ONLY IN CONTEXT (review of f4be472a): "the look on her face" is not the film's
 * look, "the walk takes too long" is not a take, "push the ending later" is not a push-in, "the camera angle" is not a
 * location view, "what setting for the light" is not a place, and "the final shot" is not the cut. So look, take, push,
 * angle, setting and final appear below only inside the phrases that mean the area ("the film's look", "look and feel",
 * "retake", "push in", "location angles", "the setting of the story", "final cut"), and a single "shot" is a Shot, not the
 * shot list.
 */
export const DIRECTOR_OPERATION_AREAS: readonly DirectorOperationArea[] = Object.freeze([
  { id: "story", words: "the story", kinds: ["propose-story", "revise-story", "adopt-story", "start-film-planning"], where: [{ tab: "brief" }],
    pattern: /\b(?:stor(?:y|ies)|brief|treatment|plot|narrative|ending|beginning|outline|draft)\b|\bwalks?\s+back\b/i },
  { id: "length", words: "how long the film and its scenes run", kinds: ["request-correction", "configure-film-intake", "revise-story"],
    where: [{ tab: "brief", note: "the film's target length" }, { stage: "film-scenes" }],
    pattern: /\b(?:longer|shorter|lengthen|shorten|length|duration|runtime|run(?:ning)?\s+time|timing|pac(?:e|ing)|how\s+long|too\s+(?:long|short|slow|fast|quick)|seconds?|minutes?)\b/i },
  { id: "places", words: "the film's places and their pictures", kinds: ["select-location", "create-location", "accept-planning", "request-correction", ...ASSET_KINDS],
    where: [{ stage: "film-design-place" }, { stage: FILM_PLACE_VIEWS_STEP.stage, note: "each place's picture and its views are drawn" }],
    pattern: /\b(?:places?|locations?|(?:place|location)\s+(?:views?|angles?)|views?\s+of\s+(?:the|a|each)\s+(?:place|location)s?|rooms?|inside|interior|indoors?|background|backdrop|scenery|(?:the|its|a)\s+setting\s+(?:of|for)\s+(?:the|this|my|our)\s+(?:story|film|scene|piece))\b/i },
  { id: "people", words: "the people in the film",
    kinds: ["inspect-character-references", "prepare-character-reference", "authorize-character-reference", "review-character-reference", "adopt-character-reference",
      "carry-forward-asset-cast", ...ASSET_KINDS, "draw-asset-variant", "pick-asset-variant", "make-asset-variant-official"],
    where: [{ stage: "film-design-presence" }],
    pattern: /\b(?:characters?|cast|people|person|actors?|faces?|identity|expression|outfit|wardrobe|costumes?|clothes|clothing|wear(?:s|ing)?|wore|coats?|jackets?|dress(?:es)?|shirts?|sweaters?|hats?|boots|shoes|scarf|hair(?:style)?)\b/i },
  { id: "look", words: "the film's look", kinds: ["choose-pitch", "authorize-proofs", "cancel-proofs", "accept-planning", "request-correction"],
    where: [{ stage: "film-look" }, { stage: "film-design-style" }],
    /* The look as the film's: "three looks", "look and feel", "the film's look", "the look of the film", "look B" (its letter, in capitals). */
    pattern: [/\b(?:three\s+looks|look\s+and\s+feel|(?:the|this|my|our)\s+(?:film|piece|movie)['’]s\s+look|the\s+look\s+of\s+(?:the|this|my|our)\s+(?:film|piece|movie)|pitch(?:es)?|visual\s+style|style|palette)\b/i,
      /\b[Ll]ooks?\s+[ABC]\b/] },
  { id: "notes", words: "Film notes, the story read into scenes", kinds: ["accept-notes", "continue-text-planning", "request-correction", "start-film-planning"],
    where: [{ stage: "film-notes" }], pattern: /\b(?:film\s+notes|scene\s+notes|story\s+breakdown)\b/i },
  { id: "stills", words: "the opening stills, their light and framing",
    kinds: ["preview-still-direction", "save-still-direction", "authorize-production-stills", "render-authorized-still", "record-image-verdict", "edit-board-panel-words"],
    where: [{ tab: "still" }],
    pattern: /\b(?:stills?|images?|pictures?|frames?|framing|composition|camera\s+angles?|viewpoint|point\s+of\s+view|close-?ups?|wide\s+shots?|light(?:s|ing)?|lit|warm(?:er|th)?|cool(?:er)?|colou?rs?|dark(?:er|ness)?|bright(?:er|ness)?|dim(?:mer)?|exposure|shadows?|sunlight|glow(?:ing)?)\b/i },
  { id: "motion", words: "how each Shot moves", kinds: ["preview-literal-motion", "save-motion-candidate", "authorize-production-clip", "record-clip-verdict"],
    where: [{ tab: "motion" }],
    pattern: /\b(?:camera(?!\s+angles?\b)|motion|moves?|movement|moving|animat(?:e|ed|es|ing|ion)|clips?|retakes?|(?:clip|video|motion)\s+takes?|tilt(?:s|ing)?|pan(?:s|ning)?|push(?:es|ing)?[\s-]+in|pull(?:s|ing)?[\s-]+back|zoom(?:s|ing)?|dolly|crane|tracking)\b/i },
  { id: "shot-list", words: "the shot list and its continuity",
    kinds: ["request-correction", "review-board-production", "approve-build-board-production", "edit-board-panel-words", "authorize-board-panel-sketch"],
    where: [{ stage: "film-scenes" }, { stage: "film-blocking" }, { stage: "film-shots" }],
    pattern: /\b(?:shots|shot\s+list|board|panels?|sketch(?:es)?|continuity|order(?:ed)?|reorder|blocking|scenes?|(?:a|an|the|my|our)\s+(?:ordered\s+)?plan)\b/i },
  { id: "cut", words: "the cut and finishing the film", kinds: ["review-cut", "enable-exact-cut", "trim-exact-take", "export-exact-cut", "apply-edit-sequence-review"],
    where: [{ tab: "edit" }],
    pattern: /\b(?:the\s+cut|final\s+cut|edit(?:or|ing)?|export(?:s|ed|ing)?|trim(?:s|med|ming)?|timeline|mark(?:ing)?\b[^.?!]{0,30}\bcomplete|(?:complete|finish)\s+(?:the|this|my|our)\s+(?:film|piece|movie)|(?:film|piece|movie)\s+(?:is\s+)?(?:complete|finished|done))\b/i },
  /* A Shot's clip carries its own sound into the cut, and the Editor sets its level, mutes or fades it (`edit-sequence-request.ts`).
     Before this area a question about sound read no area, so the model had no operation to give and said the Studio cannot, or
     took "sound" for lip-sync (C5 c5-13, c5-15). Music made from nothing is the catalogue's unsupported operation, not this one. */
  { id: "sound", words: "the sound of a clip in the cut (its level, mute and fade)", kinds: ["review-cut", "apply-edit-sequence-review"],
    where: [{ tab: "edit", note: "each clip's level, mute and fade" }],
    pattern: /\b(?:sound|audio|volume|loud(?:er)?|quiet(?:er)?|mute[ds]?|unmute|silen(?:t|ce)|level|fade[sd]?)\b/i },
  /* The quality review is shown in this conversation (`components/director/quality-review.tsx`), on no tab of its own. */
  { id: "quality", words: "checking the film's quality", kinds: ["review-project-quality", "request-correction"], where: [],
    pattern: /\b(?:quality|problems?|defects?|weak(?:est|er)?|wrong|mistakes?|glitch(?:es)?|broken)\b/i },
] satisfies readonly DirectorOperationArea[]);

/* A Film's planning and asset operations are a Film's: on another piece only the operations its own work has are named. */
function areaKinds(area: DirectorOperationArea, film: boolean): readonly DirectorOperationKind[] {
  return area.kinds.filter(kind => film || DIRECTOR_OPERATIONS[kind].family !== "planning" && DIRECTOR_OPERATIONS[kind].family !== "assets");
}

/** At most this many areas are named for one question: the ones it asks about first. */
export const DIRECTOR_OPERATION_AREAS_PER_QUESTION = 3;

/** The workspace tab a step is worked on, from the program (`DirectorProgram.current.stage`). */
type CurrentStage = ArtistStage | null | undefined;

function firstAt(pattern: DirectorOperationArea["pattern"], text: string): number {
  const patterns: readonly RegExp[] = pattern instanceof RegExp ? [pattern] : pattern;
  return Math.min(...patterns.map(row => text.search(row)).map(at => at < 0 ? Infinity : at));
}

/** The areas a question's own words ask about, in the order it names them, at most three. Pure. */
export function directorOperationAreas(message: string): readonly DirectorOperationArea[] {
  return DIRECTOR_OPERATION_AREAS.flatMap(area => { const at = firstAt(area.pattern, message); return at < Infinity ? [{ area, at }] : []; })
    .sort((left, right) => left.at - right.at).map(row => row.area).slice(0, DIRECTOR_OPERATION_AREAS_PER_QUESTION);
}

/**
 * THE CURRENT STEP'S AREA, FOR A QUESTION THAT NAMES NONE (review of f4be472a). Its operations are not a route for what
 * was asked, and the section says so. A question about something no operation does (music, lip-sync: the catalogue's
 * unsupported operations, by their topic) gets none: the catalogue's own refusal is what answers it. Pure.
 */
export function directorCurrentStepArea(message: string, current: CurrentStage, film: boolean): DirectorOperationArea | null {
  if (!current || directorUnsupportedOperationTopics(message).length) return null;
  return DIRECTOR_OPERATION_AREAS.find(area => area.where.some(place => tabOf(place, film) === current)) ?? null;
}

function tabOf(place: DirectorAreaPlace, film: boolean): ArtistStage | null {
  if ("tab" in place) return place.tab;
  return film ? FILM_STAGE_WORDS[place.stage]?.tab ?? null : null;
}
const tabWords = (tab: ArtistStage) => `the ${ARTIST_STAGES.find(label => label.toLowerCase() === tab)} tab`;

/**
 * Where an area's work is, in the app's own words: each tab once, with the Film card steps on it ("the References tab:
 * Places; Locations plan, where each place's picture and its views are drawn"). A planning stage is a Film's only; an
 * area whose owners record no place says none. Pure.
 */
export function directorAreaWhere(area: DirectorOperationArea, film: boolean): string | null {
  const tabs = new Map<ArtistStage, string[]>();
  for (const place of area.where) {
    const tab = tabOf(place, film);
    if (!tab) continue;
    const parts = tabs.get(tab) ?? [];
    const name = "stage" in place ? FILM_STAGE_WORDS[place.stage]?.name ?? null : null;
    const words = [name, place.note ? (name ? `where ${place.note}` : place.note) : null].filter(Boolean).join(", ");
    if (words) parts.push(words);
    tabs.set(tab, parts);
  }
  if (!tabs.size) return null;
  return [...tabs.entries()].map(([tab, parts]) => `${tabWords(tab)}${parts.length ? ` (${parts.join("; ")})` : ""}`).join(" and ");
}

/** An operation by name, with its own example phrasing and what must be shown first, as the catalogue records them. */
function operationWords(kind: DirectorOperationKind, named: Set<DirectorOperationKind>): string {
  const operation = DIRECTOR_OPERATIONS[kind];
  /* Named once with its phrasing; a second area that shares it names it alone. */
  if (!operation.example || named.has(kind)) return directorOperationName(kind);
  named.add(kind);
  return `${directorOperationName(kind)} ("${operation.example}"${operation.needs ? `, once ${operation.needs} is shown` : ""})`;
}

/**
 * THE SECTION: the areas a question asks about, each with its operations by name and where its work is in the app, as
 * a lead and one row per area (the pack carries as many rows as its budget leaves room for, first area first, and says
 * how many it left out). Empty when no area applies. Pure.
 */
export function directorOperationAreaRows(input: { readonly message: string; readonly project: Pick<Project, "kind" | "song">; readonly current: CurrentStage }): { readonly lead: string; readonly rows: readonly string[] } | null {
  const film = filmPlanningApplies(input.project);
  const own = (area: DirectorOperationArea) => ({ area, kinds: areaKinds(area, film) });
  const asked = directorOperationAreas(input.message).map(own).filter(row => row.kinds.length);
  const step = asked.length ? null : directorCurrentStepArea(input.message, input.current, film);
  const areas = asked.length ? asked : step ? [own(step)].filter(row => row.kinds.length) : [];
  if (!areas.length) return null;
  const named = new Set<DirectorOperationKind>();
  const starts = `Each starts from the artist's own words in this conversation (a phrasing is shown where one exists) or from a press shown here${film ? " or on the Film card" : ""}, once what it needs is shown.`;
  return {
    lead: asked.length ? `The Director starts none of these. ${starts}`
      : `No operation here matches what this question asks. ${DIRECTOR_CURRENT_STEP_OPERATIONS_LABEL} follow for reference only, not as the way to do what was asked. The Director starts none of them. ${starts}`,
    rows: areas.map(({ area, kinds }) => {
      const where = directorAreaWhere(area, film);
      const label = asked.length ? `${area.words[0].toUpperCase()}${area.words.slice(1)}` : `${DIRECTOR_CURRENT_STEP_OPERATIONS_LABEL} (${area.words})`;
      return `- ${label}${where ? `, worked on ${where}` : ""}: ${kinds.map(kind => operationWords(kind, named)).join("; ")}.`;
    }),
  };
}

/** The whole section's lines: the lead, then every area. Pure. */
export function directorOperationAreaLines(input: Parameters<typeof directorOperationAreaRows>[0]): string[] {
  const section = directorOperationAreaRows(input);
  return section ? [section.lead, ...section.rows] : [];
}

/**
 * WHAT THIS PIECE'S STUDIO CAN DO, BY AREA, FOR THE ANSWER CHECK (Director grounding B, 2026-11-24): every area with at
 * least one operation for this piece, with its own words, the words that name it and where its work is done with which
 * operations. `fact-claims.ts` withholds a reply that says the Studio cannot do one of these (capability-denial). Read from
 * the catalogue's areas, never a second list. Pure.
 */
export function directorAvailableOperationAreas(project: Pick<Project, "kind" | "song">): readonly DirectorCapabilityArea[] {
  const film = filmPlanningApplies(project);
  return DIRECTOR_OPERATION_AREAS.flatMap(area => {
    const kinds = areaKinds(area, film);
    if (!kinds.length) return [];
    const where = directorAreaWhere(area, film), operations = kinds.map(directorOperationName).join(", ");
    return [{ id: area.id, words: area.words, pattern: area.pattern, where: where ? `worked on ${where}, with ${operations}` : `with ${operations}` }];
  });
}
