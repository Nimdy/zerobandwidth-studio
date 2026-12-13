/**
 * WHERE THEY WERE, WHERE THEY ARE NOW AND WHERE THEY WILL BE (owner, 2026-11-19, looking at a 17-shot Film planned by
 * one `film-shots@4` call: "it reads like a music video ... char placement is important"). Nothing carried a shot's
 * state into the next: the character flipped between the left and the right third almost every shot, because the
 * style's variety quotas reached the shot planner and nothing knew where anyone stood.
 *
 * This module is the Director's BLOCKING and the chain of shot states, in code:
 *
 *   BLOCKING   per Director scene: the place's furniture laid on a coarse grid as seen from its wide (x -2..2 from the
 *              left wall to the right, depth 0..2 from the front to the back), the line the camera keeps to one side
 *              of, the set-ups (the wide, a side view from beside one wall, a closer view of one thing: the angle
 *              vocabulary the location angles were measured with), and where each person enters, moves and leaves.
 *   SIDE       which third of the frame a zone falls in from a set-up is COMPUTED (`screenSide`). A small language
 *              model is never asked to tell left from right; it names a zone and a set-up, and geometry does the rest.
 *   FINDINGS   `continuityFindings` reads a shot list's states against the blocking and against each other: a jump in
 *              position, a crossed line, a jump cut, a close shot before the place is shown, a person who is not there,
 *              a change of the time of day, a prop that appears in a hand, a zone the still's words never name.
 *
 * PLANNING ONLY. Zones, the line, states, purpose and cut never enter render text. What reaches a picture does so
 * through the composer's existing fields (the placement a screen side becomes, the camera's destination), which the
 * still preview shows before anything is accepted.
 *
 * Pure and client-safe: no store, no hash, no model. The planning card computes the same findings the stage's check
 * raised, from the recorded plan alone.
 */
import type { PlanningFinding } from "./planning-findings";
import type { FilmPlaceMeasureV1 } from "./film-place-reading";
import { FILM_PLACE_THING_KINDS, filmPlaceInventoryNameKey } from "./film-place-inventory";
import { filmFurnitureWords, filmPassagesBetween, type FilmPassagePlace } from "./film-interiors";

/* ------------------------------------------------------------------ vocabulary */

export const FILM_BLOCKING_X = Object.freeze([-2, -1, 0, 1, 2] as const);
export const FILM_BLOCKING_DEPTH = Object.freeze([0, 1, 2] as const);
/** The location angles' measured vocabulary (`location-angles.ts`) with the wide itself. No reverse: it draws another room. */
export const FILM_SETUP_KINDS = Object.freeze(["wide", "side", "closer"] as const);
export type FilmSetupKind = typeof FILM_SETUP_KINDS[number];
/** Which side of the line the cameras keep: the side the wide is on ("near"), or the other. */
export const FILM_CAMERA_SIDES = Object.freeze(["near", "far"] as const);
export type FilmCameraSide = typeof FILM_CAMERA_SIDES[number];
export const FILM_SHOT_PURPOSES = Object.freeze(["establish", "action", "reaction", "insert", "pov"] as const);
export type FilmShotPurpose = typeof FILM_SHOT_PURPOSES[number];
export const FILM_SHOT_CUTS = Object.freeze(["scene-start", "continuous", "match-on-action", "eyeline", "cut-in", "cut-out", "reaction", "time-cut"] as const);
export type FilmShotCut = typeof FILM_SHOT_CUTS[number];
export type FilmScreenSide = "left" | "centre" | "right" | "off";

/* ------------------------------------------------------------------ the blocking */

/** One piece of the place's furniture, laid on the grid as the wide sees it. Its id is the furniture phrase itself. */
export interface FilmBlockingZoneV1 { readonly furniture: string; readonly x: number; readonly depth: number }
export interface FilmBlockingSetupV1 {
  /** Code's: the blocking scene's number and a letter, "1A", "1B", "2A". */
  readonly id: string;
  readonly kind: FilmSetupKind;
  /** A side set-up's wall; null for the wide and a closer view. */
  readonly from: "left" | "right" | null;
  /** The zone this set-up looks toward. */
  readonly toward: string;
  /** The place's facet this set-up shows, or null for its main view. */
  readonly facetId: string | null;
}
/** By the end of shot `slot` (the story unit's slot), the person is at `zone`. */
export interface FilmBlockingPathStepV1 { readonly slot: number; readonly zone: string }
export interface FilmBlockingCastV1 {
  readonly characterId: string;
  readonly entry: string;
  readonly path: readonly FilmBlockingPathStepV1[];
  /** Where the person leaves by, or null when they stay to the end of the scene. */
  readonly exit: string | null;
  /**
   * WHICH WAY THE VIEW LOOKS AS THEY COME IN, AND AS THEY GO (`film-blocking@3`, owner decision C, 2026-11-23: "where
   * the camera is located"): "toward" the furniture they enter by (or leave by), so they come toward the view (or are
   * seen going from a view that looks at it); "away" from it, the view looking into the place from beside it, so they
   * walk away from the view; null when they do not enter (or leave) in view. MEASURED_REFERENCE §8dm found a plan's
   * direction words read relative to the lens, so this is recorded for the planning and its next measurement only: no
   * composer reads it, and nothing of it reaches a still's or a clip's words. Absent on every blocking made before @3.
   */
  readonly entryView?: FilmPassageView | null;
  readonly exitView?: FilmPassageView | null;
}
export const FILM_PASSAGE_VIEWS = Object.freeze(["toward", "away"] as const);
export type FilmPassageView = typeof FILM_PASSAGE_VIEWS[number];
/**
 * ONE DIRECTOR SCENE'S BLOCKING IN ONE PLACE. A scene the timing set in one place has one; a scene that is one continuous
 * move between places has one per place, in order. Code derives the scene, the place, its slots, its library location
 * and its time of day from the accepted timing and design; the Director lays out the rest.
 */
export interface FilmSceneBlockingV1 {
  readonly directorSceneId: string;
  readonly placeId: string;
  readonly locationId: string | null;
  readonly timeOfDay: string;
  readonly firstSlot: number;
  readonly slotCount: number;
  readonly zones: readonly FilmBlockingZoneV1[];
  /** The line: two zones, two people, or one of each. */
  readonly axis: { readonly a: string; readonly b: string };
  readonly cameraSide: FilmCameraSide;
  readonly setups: readonly FilmBlockingSetupV1[];
  readonly cast: readonly FilmBlockingCastV1[];
}
/** The `film.blocking` artifact: one story unit's blocking, keyed like its shot list. */
export interface FilmBlockingV1 { readonly version: 1; readonly sceneId: string; readonly scenes: readonly FilmSceneBlockingV1[] }
/**
 * VERSION 2 (`film-blocking@2`, 2026-11-19, MEASURED_REFERENCE §8cu): THE ZONES ARE MEASURED, NOT INVENTED. Each scene
 * carries the reading of its place's kept wide picture (a box per piece of furniture) and code derives its zones from
 * it (`film-place-reading.ts`): only the furniture the picture shows has a zone, and the rest is listed as unseen,
 * where nobody can stand. Everything else reads as version 1 does, so every geometry and continuity check below runs
 * on the derived zones unchanged.
 */
export interface FilmSceneBlockingV2 extends FilmSceneBlockingV1 {
  /** Code's: the reading the zones were derived from. */
  readonly reading: FilmPlaceMeasureV1;
  /** Code's: the place's furniture its picture does not show, in the place's order. */
  readonly unseen: readonly string[];
}
export interface FilmBlockingV2 { readonly version: 2; readonly sceneId: string; readonly scenes: readonly FilmSceneBlockingV2[] }
/** A stored blocking of either version; every reader of its scenes reads both. */
export type FilmBlocking = FilmBlockingV1 | FilmBlockingV2;

/* ------------------------------------------------------------------ what the picture shows */

/**
 * WHAT A PLACE'S PICTURE SHOWS, AS ITS LISTING NAMES IT (`film-place-inventory@1`, issue #254, MEASURED_REFERENCE §8dh):
 * the picture the listing read, and the names it gives (`filmPlaceInventoryNames`), the words a place designed at
 * `film-design-place@7` chose its furniture from. Supplied per place only for a place whose accepted design recorded a
 * listing (`filmPlaceListings`, server side); planning only, like everything here.
 */
export interface FilmPlaceListingV1 { readonly pictureSha256: string; readonly names: readonly string[] }

/**
 * WHAT A BLOCKING SCENE'S PICTURE SHOWS AND LACKS (CONT-UNSEEN; Four Seasons take 7, 2026-11-22, §8dh). The place reading
 * boxes whatever the planner named that could be there: take 7's jetty named a "fixed bench" its picture does not have,
 * the reading boxed it on the jetty's railing, so its unseen list was empty, CONT-UNSEEN never fired, and six stills drew
 * a bench. The listing says what the picture shows, so it decides when there is one of the very picture this scene's
 * reading read: a piece of the place's furniture is seen when the listing gives its name (case and spacing aside, the
 * comparison PLACE-PICTURE-FURNITURE makes), and unseen otherwise, boxed or not; a piece the listing names stays seen when
 * the reading could not box it, since naming it draws nothing the picture lacks. `shown` is every name the listing gives,
 * which the words are read without. With no listing, a listing of another picture or a blocking measured from no picture,
 * the reading's zones and unseen list stand, exactly as before.
 *
 * The four kinds of thing a place can hold are kept apart (owner, 2026-11-23): what the source picture shows (the
 * listing); what the artist approved adding to the world; generated pictures that contain those additions; and what
 * nobody has verified. Nothing records the second or third kind yet, so here everything the listing does not name is
 * unseen.
 */
export function continuitySceneFurniture(scene: FilmSceneBlockingV1, listing?: FilmPlaceListingV1 | null): { readonly seen: readonly string[]; readonly unseen: readonly string[]; readonly shown: readonly string[] | null } {
  const reading = "reading" in scene ? (scene as FilmSceneBlockingV2).reading : null;
  const unseen = "unseen" in scene ? (scene as FilmSceneBlockingV2).unseen : [];
  const seen = scene.zones.map((zone) => zone.furniture);
  if (!listing || !reading || listing.pictureSha256 !== reading.pictureSha256) return { seen, unseen, shown: null };
  const names = new Set(listing.names.map(filmPlaceInventoryNameKey));
  const furniture = [...new Set(reading.marks.map((mark) => mark.furniture))];
  return { seen: furniture.filter((thing) => names.has(filmPlaceInventoryNameKey(thing))), unseen: furniture.filter((thing) => !names.has(filmPlaceInventoryNameKey(thing))), shown: [...listing.names] };
}

/* ------------------------------------------------------------------ a shot's states */

/** What a person is doing at one end of a shot: where they stand, what they face, hold and look at (ids, or null). */
export interface FilmCastStateV1 { readonly zone: string; readonly facing: string | null; readonly holding: string | null; readonly eyeline: string | null }
export interface FilmShotCastV1 { readonly characterId: string; readonly inFrame: boolean; readonly start: FilmCastStateV1; readonly end: FilmCastStateV1 }
export interface FilmShotContinuityV1 {
  readonly purpose: FilmShotPurpose;
  readonly cut: FilmShotCut;
  readonly setupId: string;
  readonly cast: readonly FilmShotCastV1[];
}

/* ------------------------------------------------------------------ geometry */

/**
 * THE GRID, UNPROJECTED. A zone's x is where the WIDE sees it across the frame and its depth how far back it stands, so
 * the world is the wide's view frustum: the wide stands at the origin looking up the room, a zone stands at distance
 * depth + 2, and its lateral offset grows with distance so the wide sees x = -1 and x = 1 in the left and right thirds and
 * x = 0 in the centre at every depth. Coarse on purpose: it answers which third and which side of a line, nothing finer.
 */
const NEAR = 2;
const WIDE_TAN = 0.7;
const LATERAL = 0.4 * WIDE_TAN;
const TAN: Readonly<Record<FilmSetupKind, number>> = { wide: WIDE_TAN, side: WIDE_TAN, closer: 0.47 };
type Point = { readonly x: number; readonly y: number };
type Camera = { readonly at: Point; readonly dir: Point; readonly tan: number };

function zonePoint(zone: FilmBlockingZoneV1): Point {
  const y = zone.depth + NEAR;
  return { x: LATERAL * zone.x * y, y };
}
function unit(v: Point): Point { const length = Math.hypot(v.x, v.y) || 1; return { x: v.x / length, y: v.y / length }; }
function rotate(v: Point, radians: number): Point { const c = Math.cos(radians), s = Math.sin(radians); return { x: v.x * c - v.y * s, y: v.x * s + v.y * c }; }

/**
 * Where a set-up's camera stands and looks. The wide: at the origin, straight up the room. A side view: beside the
 * named wall at the front of the room, looking diagonally across the floor toward its target, which sits in the far
 * third, exactly as the side angle's measured wording asks ("standing close to the left wall ... which now sits in the
 * right third"). A closer view: on the wide's line to its target, a step away, the target centred.
 */
function setupCamera(setup: Pick<FilmBlockingSetupV1, "kind" | "from" | "toward">, zones: readonly FilmBlockingZoneV1[]): Camera | null {
  const target = zones.find((zone) => zone.furniture === setup.toward);
  if (!target) return null;
  const t = zonePoint(target);
  if (setup.kind === "wide") return { at: { x: 0, y: 0 }, dir: { x: 0, y: 1 }, tan: TAN.wide };
  if (setup.kind === "closer") {
    const toward = unit(t);
    return { at: { x: t.x - toward.x * 1.2, y: t.y - toward.y * 1.2 }, dir: toward, tan: TAN.closer };
  }
  const left = setup.from !== "right";
  const at = { x: (left ? -1 : 1) * LATERAL * 2 * NEAR * 1.15, y: NEAR * 0.8 };
  const bearing = unit({ x: t.x - at.x, y: t.y - at.y });
  /* Turn the view away from the target so it lands at the far third: u = +-0.5. Positive radians turn toward the left wall. */
  const offset = Math.atan(0.5 * TAN.side);
  return { at, dir: rotate(bearing, left ? offset : -offset), tan: TAN.side };
}

/** Screen-horizontal position in [-1, 1] across the frame, or null when the point is behind or beside the lens. */
function screenU(camera: Camera, point: Point): number | null {
  const v = { x: point.x - camera.at.x, y: point.y - camera.at.y };
  const ahead = v.x * camera.dir.x + v.y * camera.dir.y;
  if (ahead <= 0.05) return null;
  const right = camera.dir.y * v.x - camera.dir.x * v.y;
  const u = right / ahead / camera.tan;
  return Math.abs(u) > 1 ? null : u;
}

function thirdOf(u: number | null): FilmScreenSide {
  if (u === null) return "off";
  return u < -1 / 3 ? "left" : u > 1 / 3 ? "right" : "centre";
}

/**
 * WHICH THIRD OF THE FRAME A ZONE FALLS IN FROM A SET-UP, or "off" when the set-up does not see it. Computed, never
 * asked: the composer's placement for a person in that zone is this side.
 */
export function screenSide(zoneId: string, setup: Pick<FilmBlockingSetupV1, "kind" | "from" | "toward">, layout: { readonly zones: readonly FilmBlockingZoneV1[] }): FilmScreenSide {
  const zone = layout.zones.find((entry) => entry.furniture === zoneId);
  const camera = setupCamera(setup, layout.zones);
  if (!zone || !camera) return "off";
  return thirdOf(screenU(camera, zonePoint(zone)));
}

/**
 * WHERE A ZONE STANDS IN A SET-UP'S VIEW, FOR DRAWING (owner, 2026-11-19: "sketches ... that showed how the char was to
 * move"): the third of the frame it falls in, exactly as `screenSide` computes it, and how far it stands from the lens
 * along the view, so the Board's plan frame can draw a person's move across a shot or toward and away from the camera.
 * Null when the set-up does not see it. Drawing only: nothing composed for a render reads it.
 */
export function zoneInView(zoneId: string, setup: Pick<FilmBlockingSetupV1, "kind" | "from" | "toward">, layout: { readonly zones: readonly FilmBlockingZoneV1[] }): { readonly side: Exclude<FilmScreenSide, "off">; readonly distance: number } | null {
  const zone = layout.zones.find((entry) => entry.furniture === zoneId);
  const camera = setupCamera(setup, layout.zones);
  if (!zone || !camera) return null;
  const point = zonePoint(zone);
  const side = thirdOf(screenU(camera, point));
  return side === "off" ? null : { side, distance: (point.x - camera.at.x) * camera.dir.x + (point.y - camera.at.y) * camera.dir.y };
}

/** Which side of the line a point is on: 1, -1, or 0 on the line itself. */
function sideOfLine(a: Point, b: Point, p: Point): number {
  const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
  return Math.abs(cross) < 1e-9 ? 0 : Math.sign(cross);
}

/** Where an end of the line stands: a zone, or a person at the zone they are known to be in. */
function linePoint(id: string, zones: readonly FilmBlockingZoneV1[], where: (characterId: string) => string | null): Point | null {
  const direct = zones.find((zone) => zone.furniture === id);
  if (direct) return zonePoint(direct);
  const zone = where(id);
  const placed = zone ? zones.find((entry) => entry.furniture === zone) : null;
  return placed ? zonePoint(placed) : null;
}

/**
 * WHETHER A SET-UP CROSSES THE LINE: its camera stands on the other side of the axis from the side the scene keeps.
 * `where` says which zone a person on the line is in now (their entry zone when nothing later is known).
 */
export function setupCrossesLine(scene: Pick<FilmSceneBlockingV1, "zones" | "axis" | "cameraSide">, setup: Pick<FilmBlockingSetupV1, "kind" | "from" | "toward">,
  where: (characterId: string) => string | null = () => null): boolean {
  const a = linePoint(scene.axis.a, scene.zones, where), b = linePoint(scene.axis.b, scene.zones, where);
  const camera = setupCamera(setup, scene.zones);
  if (!a || !b || !camera || (a.x === b.x && a.y === b.y)) return false;
  const wide = sideOfLine(a, b, { x: 0, y: 0 });
  if (wide === 0) return false;
  const kept = scene.cameraSide === "near" ? wide : -wide;
  const here = sideOfLine(a, b, camera.at);
  return here !== 0 && here !== kept;
}

/* ------------------------------------------------------------------ derived fields */

/** The blocking scene a unit slot sits in, or null. */
export function blockingSceneOfSlot(blocking: Pick<FilmBlockingV1, "scenes">, slot: number): FilmSceneBlockingV1 | null {
  return blocking.scenes.find((scene) => slot >= scene.firstSlot && slot < scene.firstSlot + scene.slotCount) ?? null;
}
export function blockingSetup(blocking: Pick<FilmBlockingV1, "scenes">, setupId: string): FilmBlockingSetupV1 | null {
  for (const scene of blocking.scenes) { const setup = scene.setups.find((row) => row.id === setupId); if (setup) return setup; }
  return null;
}

/** The composer's placement for a single person in frame: the third their opening zone falls in; "unset" when unseen. */
export function continuityPlacement(continuity: FilmShotContinuityV1, scene: FilmSceneBlockingV1): "left" | "right" | "centre" | "unset" {
  const inFrame = continuity.cast.filter((row) => row.inFrame);
  const setup = scene.setups.find((row) => row.id === continuity.setupId);
  if (inFrame.length !== 1 || !setup) return "unset";
  const side = screenSide(inFrame[0].start.zone, setup, scene);
  return side === "off" ? "unset" : side;
}

/**
 * WHAT A PERSON IN FRAME HAS THEIR BACK TO US FOR, at the start of a shot (film-panel@6, MEASURED_REFERENCE §8cy): the
 * furniture they face, else the zone they walk to, when it lies along the set-up's view beyond where they stand (within
 * 60 degrees of it), or the furniture they stand at and face. Null when nothing says so, so a person the plan does not
 * turn keeps the frontal view the model gives unasked. A still that drew her facing the lens while her plan walked her
 * away, toward the bridge, the cabin or deeper into the meadow, made the clip walk her the other way; "seen from behind"
 * turned both shots it was tried on.
 */
export function continuityFacesAwayToward(continuity: FilmShotContinuityV1, scene: Pick<FilmSceneBlockingV1, "zones" | "setups">): string | null {
  const inFrame = continuity.cast.filter((row) => row.inFrame);
  const setup = scene.setups.find((row) => row.id === continuity.setupId);
  if (inFrame.length !== 1 || !setup) return null;
  const { start, end } = inFrame[0];
  const zoneOf = (id: string | null) => (id ? scene.zones.find((zone) => zone.furniture === id) ?? null : null);
  const here = zoneOf(start.zone), faced = zoneOf(start.facing), toward = faced ?? (end.zone !== start.zone ? zoneOf(end.zone) : null);
  const camera = setupCamera(setup, scene.zones);
  if (!here || !toward || !camera || screenU(camera, zonePoint(here)) === null) return null;
  if (toward.furniture === here.furniture) return faced ? toward.furniture : null;
  const a = zonePoint(here), b = zonePoint(toward);
  const along = unit({ x: b.x - a.x, y: b.y - a.y });
  return along.x * camera.dir.x + along.y * camera.dir.y > 0.5 ? toward.furniture : null;
}

/**
 * WHERE THE CAMERA'S MOVE ENDS: what the first person in frame ends up looking at (a zone's furniture, or an assigned
 * prop's phrase), else the zone they end in; with nobody in frame, the thing the set-up looks toward. Always a phrase
 * the place or an assigned prop records, so the move ends on something the model can find.
 */
export function continuityDestination(continuity: FilmShotContinuityV1, scene: FilmSceneBlockingV1, props: readonly { readonly id: string; readonly phrase: string }[], assigned: readonly string[]): string | null {
  const zoneOf = (id: string | null) => (id && scene.zones.some((zone) => zone.furniture === id) ? id : null);
  const lead = continuity.cast.find((row) => row.inFrame);
  if (lead) {
    const eyeline = lead.end.eyeline;
    const zone = zoneOf(eyeline);
    if (zone) return zone;
    const prop = eyeline && assigned.includes(eyeline) ? props.find((row) => row.id === eyeline) : null;
    if (prop) return prop.phrase;
    return zoneOf(lead.end.zone);
  }
  return scene.setups.find((row) => row.id === continuity.setupId)?.toward ?? null;
}

/* ------------------------------------------------------------------ findings */

export interface ContinuityShotInput {
  readonly slot: number;
  readonly title?: string;
  readonly visual: {
    readonly placeId: string;
    readonly frame: { readonly kind: string; readonly size?: string; readonly distance?: string };
    readonly props: readonly string[];
    readonly words: string;
    readonly motion: { readonly subject: string | null; readonly envStems: readonly string[]; readonly destination: string | null };
  };
  readonly continuity: FilmShotContinuityV1;
}
export interface ContinuityOptions {
  /** The composed still instruction per slot, which the picture is drawn from. Without it, the shot's own words. */
  readonly stills?: Readonly<Record<number, string>>;
  /** The film's cast ids, so a faced or looked-at id is read as a person; without it, everyone the blocking and the shots list. */
  readonly castIds?: readonly string[];
  /**
   * Each cast person's name by id, for the findings' words (owner's film, 2026-11-19: the card read "2374ec7a-… starts at
   * 'wooden railings'"). The findings are read by the artist, and sent back to the Director only as the artist's
   * correction; an id without a name reads as its id.
   */
  readonly names?: Readonly<Record<string, string>>;
  /** Each place's designed furniture by place id, shown in its picture or not (PLACE-DESCRIBED). Without it, no such check. */
  readonly placeFurniture?: Readonly<Record<string, readonly string[]>>;
  /** The cast's forms ("a woman", "an old fisherman"), read as people in the words beside the pronouns. */
  readonly personForms?: readonly string[];
  /**
   * Each place's listing by place id, for a place whose accepted design recorded one (CONT-UNSEEN,
   * `continuitySceneFurniture`). Without it, a place's unseen furniture is its reading's alone, as before.
   */
  readonly placeListings?: Readonly<Record<string, FilmPlaceListingV1>>;
}

function plainText(text: string): string {
  return text.toLowerCase().replace(/['’]/g, "").replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
}
/** Words that name the feet or what is on them: a medium or close still that says them is drawn head to toe (CONT-FRAME-BODY). */
const FEET_WORDS = /\b(?:her|his|their)\s+(?:bare\s+)?(?:soles?|feet|foot|toes|boots?|shoes?|sneakers|sandals)\b/i;
/** How the feet move: "trampling", "footsteps", "her steps", "with steady, deliberate steps"; never "the stone steps". Take 4
    shot 26, planned waist up, said "trampling the fresh snow with steady, deliberate steps" and came back head to toe; with
    "She climbs the path through the fresh snow." it came back waist up, at both seeds (CONT-FRAME-BODY). */
const STEP_WORDS = /\b(?:trampl(?:e|es|ed|ing)|footsteps?|strides?|(?:her|his|their)\s+steps|with\s+(?:[a-z]+,?\s+){0,3}steps)\b/i;
/** CONT-FRAME-BODY's words: the first that names the feet or what is on them, else the first about how they step; null when none. */
export function frameBodyWordIn(text: string): string | null {
  return (text.match(FEET_WORDS) ?? text.match(STEP_WORDS))?.[0] ?? null;
}
/**
 * CONT-UNSEEN's names: each of `unseen` (a place's furniture its picture lacks) that the words name, once `seen` (the
 * furniture the picture shows) is masked out of them, longest name first, so "the lamp post" seen does not name "post".
 */
export function unseenThingsNamed(words: string, seen: readonly string[], unseen: readonly string[]): string[] {
  const shown = seen.map(plainText).filter(Boolean).sort((a, b) => b.length - a.length);
  const rest = shown.reduce((left, name) => left.replace(new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "g"), " "), plainText(words));
  return unseen.filter((thing) => shotTextNames(rest, thing));
}
/* Before a thing's name: "a", "the", "two", "her". A singular name with none is not read as a thing. */
const THING_DETERMINER = /(?:^| )(?:a|an|the|one|two|three|four|some|another|its|her|his|their|this|that|these|those) $/;
/* The words between it and the name ("a flat granite slab"): up to three, none of them a word that cannot stand there. */
const THING_MODIFIERS = /(?:^| )((?:(?!(?:of|at|on|in|to|by|and|or|as|is|are|with|from|near|past|into|onto|over|under|beside|behind|toward|towards|along|across|through|a|an|the|one|two|three|four|some|another|its|her|his|their|this|that|these|those)\b)[a-z]+,? ){0,3})$/;
/* "a wall of fog" is no wall; "a wall of stone" is one, and "the gate of the farm" is a gate. */
const THING_OF_NO_MATTER = /^ of (?!(?:the|a|an|stones?|granite|slate|marble|rocks?|bricks?|concrete|wood|timber|oak|pine|planks|logs|iron|steel)\b)/;
/**
 * CONT-UNLISTED's names: each fixed thing the words put in the place (`FILM_PLACE_THING_KINDS`) that nothing in `shown`
 * accounts for, as the words name it, its modifiers kept ("stone slab"), once each. `apart` is taken out of the words
 * first: what another check already speaks of.
 */
export function thingsNotListed(words: string, shown: readonly string[], apart: readonly string[] = []): string[] {
  const listed = plainText(shown.join(" , "));
  const text = apart.map(plainText).filter(Boolean).sort((a, b) => b.length - a.length)
    .reduce((left, name) => left.replace(new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "g"), ";"), plainText(words));
  const found: { readonly at: number; readonly name: string }[] = [];
  for (const kind of FILM_PLACE_THING_KINDS) {
    if (new RegExp(`\\b(?:${kind.shownBy})\\b`).test(listed)) continue;
    for (const match of text.matchAll(new RegExp(`\\b(?:${kind.named})\\b`, "g"))) {
      const before = text.slice(0, match.index), modifiers = THING_MODIFIERS.exec(before)?.[1] ?? "";
      const lead = before.slice(0, before.length - modifiers.length), determined = THING_DETERMINER.test(lead);
      if (!determined && !match[0].endsWith("s")) continue;
      if (/\b(?:like|as) (?:a|an|the) $/.test(lead) || THING_OF_NO_MATTER.test(text.slice(match.index + match[0].length))) continue;
      found.push({ at: match.index, name: `${determined ? modifiers : ""}${match[0]}` });
    }
  }
  return [...new Set(found.sort((a, b) => a.at - b.at).map((row) => row.name))];
}
/**
 * What each word rule of the continuity says outside a shot list, for the Lab's Word check (lib/projects/word-risks.ts):
 * the findings' own messages name a shot and its planned size. The severity is `continuityFindings`'.
 */
export const CONTINUITY_WORD_RULES = Object.freeze({
  "CONT-FRAME-BODY": Object.freeze({
    severity: "block" as const,
    reason: "In a medium or close still, words about the feet, what is on them or how they step make the still show the whole person, head to toe. Say only what a waist-up or shoulders-up frame shows.",
    measuredRef: "MEASURED_REFERENCE §8cs; Four Seasons take 4 shot 14, 2026-11-20: \"meets her soles\" came back head to toe, knee-up without it, at both seeds",
  }),
  "PLACE-DESCRIBED": Object.freeze({
    severity: "gate" as const,
    reason: "With someone in the picture, a sentence that describes the place on its own redraws what it says: the still is an edit of the place's picture, which already shows the place (in testing, a gate and a stone wall in a meadow that has none). Name the thing in a sentence about the person, keep any light or time of day in that sentence, or leave the sentence out.",
    measuredRef: "MEASURED_REFERENCE §8de; Four Seasons take 5, 2026-11-21: 15 of 36 stills; without those sentences the picture's own furniture came back 6 of 6 in the Lab",
  }),
  "CONT-UNSEEN": Object.freeze({
    severity: "block" as const,
    reason: "The place's picture does not show this, and a still is an edit of that picture (a clip starts from the still), so a name the picture lacks is drawn in. Name only what the picture shows.",
    measuredRef: "Four Seasons take 6, 2026-11-21: shots 18 and 19 named fallen trunks, mossy boulders and exposed roots the maple forest's picture lacks",
  }),
});
export type ContinuityWordRuleCode = keyof typeof CONTINUITY_WORD_RULES;
/** A gaze: a looking verb and where it goes. A still seen from behind that says one draws a second person (CONT-BACK-GAZE). */
/** A person in a sentence of still words: a pronoun, a person noun, or (added per call) the last word of a cast form. */
const PERSON_WORDS = ["she", "her", "hers", "herself", "he", "him", "his", "himself", "they", "them", "their", "theirs", "themselves",
  "woman", "women", "man", "men", "girl", "boy", "person", "people", "child", "children", "both"];
/** The sentences of a piece of still words, each trimmed. */
export function stillWordsSentences(words: string): string[] {
  return words.split(/(?<=[.!?])\s+|\n+/).map((sentence) => sentence.trim()).filter(Boolean);
}
/** Where a sentence first names a person, or -1. `personForms` are the cast's forms; their last word reads as a person. */
export function personNamedAt(sentence: string, personForms: readonly string[] = []): number {
  const nouns = [...PERSON_WORDS, ...personForms.map((form) => form.trim().split(/\s+/).pop()!.toLowerCase()).filter(Boolean)];
  return sentence.search(new RegExp(`\\b(?:${nouns.map((noun) => noun.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\b`, "i"));
}
/**
 * A sentence of still words that describes the place on its own: it names a piece of the place's furniture and no person.
 * Returns that furniture (the first named), or null.
 */
export function placeOnlySentenceNames(sentence: string, furniture: readonly string[], personForms: readonly string[] = []): string | null {
  if (personNamedAt(sentence, personForms) >= 0) return null;
  return furniture.find((name) => shotTextNames(sentence, name)) ?? null;
}
const GAZE_WORDS = /\b(?:gaz(?:e|es|ed|ing)|star(?:e|es|ed|ing)|look(?:s|ed|ing)?|watch(?:es|ed|ing)?|glanc(?:e|es|ed|ing)|peer(?:s|ed|ing)?)(?:\s+(?:up|out|back|down|over|across))?\s+(?:at|toward|towards|into|across)\b/i;

/** Whether a text names a phrase whole, case and a leading article aside (the DESTINATION rule's reading). */
export function shotTextNames(text: string, phrase: string): boolean {
  const needle = plainText(phrase).replace(/^(the|a|an) /, "");
  if (!needle) return false;
  return new RegExp(`(?<![\\p{L}\\p{N}])${needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "u").test(plainText(text));
}

/* The four times of day a still can show, and the words that name each. */
const TIMES: readonly { readonly time: string; readonly words: readonly string[] }[] = [
  { time: "dawn", words: ["dawn", "sunrise", "daybreak"] },
  { time: "day", words: ["morning", "noon", "midday", "afternoon", "daylight", "daytime"] },
  { time: "dusk", words: ["dusk", "sunset", "twilight", "evening"] },
  { time: "night", words: ["night", "midnight", "nighttime", "moonlight"] },
];
function timesNamed(text: string): string[] {
  return TIMES.filter((row) => row.words.some((word) => shotTextNames(text, word))).map((row) => row.time);
}
/*
 * A WORD THAT ALSO NAMES ITS NEIGHBOUR (Four Seasons take 2, 2026-11-19: "the cool morning air" in a dawn scene was
 * refused as naming the day, three shots running, through the Director's fix). A morning is at dawn as well as in the
 * day; a place set in the morning still reads as day.
 */
const ALSO_NAMES: Readonly<Record<string, readonly string[]>> = { morning: ["dawn"] };
/** The times a shot's words name that its scene's time does not allow, in the table's order. */
function timesOutOfPlace(text: string, placeTimes: readonly string[]): string[] {
  const wrong = new Set<string>();
  for (const row of TIMES) for (const word of row.words) {
    if (!shotTextNames(text, word) || placeTimes.includes(row.time) || (ALSO_NAMES[word] ?? []).some((time) => placeTimes.includes(time))) continue;
    wrong.add(row.time);
  }
  return TIMES.map((row) => row.time).filter((time) => wrong.has(time));
}

/**
 * A PLACE KEEPS ITS PICTURE'S TIME OF DAY (Four Seasons take 5, 2026-11-21). A reused library location's picture was
 * drawn from its description, and a still keeps that picture's light. Take 5's Snowy Hill was designed "late afternoon"
 * on the library's Snowy Hill Cabin, whose description opens "The evening sky rests above a white valley" and whose
 * picture is blue dusk; the blocking carried "late afternoon", the shot list wrote "cold late afternoon light", and
 * stills 28, 29 and 34 came back in daylight beside the dusk ones. Take 4's mountain cabin ("night" on the same evening
 * picture) jumped between night, day and dusk. Of the sixteen places those two takes designed, these two disagreed.
 *
 * A gate when the place's time names no time the picture's own description names (a word that also names its
 * neighbour, "morning", counts for both). Nothing is said when either names no time at all: a picture's description
 * that never says when is not evidence of when.
 */
/** The times of day a library picture's own description names, in the table's order (dusk for "the warm evening air"). */
export function filmPictureTimes(description: string): string[] {
  return [...new Set(pictureTimeWords(description).map((entry) => entry.time))];
}
function pictureTimeWords(description: string): { readonly time: string; readonly word: string }[] {
  return TIMES.flatMap((row) => row.words.filter((word) => shotTextNames(description, word)).map((word) => ({ time: row.time, word })));
}
export function filmPlacePictureTimeFinding(place: { readonly timeOfDay: string }, picture: { readonly name: string; readonly description: string } | null | undefined): PlanningFinding | null {
  if (!picture) return null;
  const words = pictureTimeWords(picture.description);
  if (!words.length) return null;
  const shown = [...new Set(words.flatMap((entry) => [entry.time, ...(ALSO_NAMES[entry.word] ?? [])]))];
  const said = timesNamed(place.timeOfDay);
  if (!said.length || timesOutOfPlace(place.timeOfDay, shown).length < said.length) return null;
  const pictureTimes = [...new Set(words.map((entry) => entry.time))];
  return { code: "PLACE-PICTURE-TIME", severity: "gate", path: "timeOfDay", match: place.timeOfDay,
    message: `${picture.name}'s picture is set at ${pictureTimes.join(" and ")} (its description says "${words[0].word}"), but this place says "${place.timeOfDay}". A still keeps its picture's light, so its shots would come back at ${pictureTimes.join(" and ")} beside words that say otherwise. Set the time of day to what the picture shows, or choose another location.` };
}
function sizeOf(frame: ContinuityShotInput["visual"]["frame"]): "wide" | "medium" | "close" | "other" {
  if (frame.kind === "open") return frame.distance === "medium" ? "medium" : "wide";
  if (frame.kind === "size") return frame.size === "wide" ? "wide" : frame.size === "medium" ? "medium" : frame.size === "close" || frame.size === "detail" ? "close" : "other";
  return "other";
}
const frameKey = (frame: ContinuityShotInput["visual"]["frame"]) => `${frame.kind}:${frame.size ?? frame.distance ?? ""}`;
const sameState = (a: FilmCastStateV1, b: FilmCastStateV1) => a.zone === b.zone && a.facing === b.facing && a.holding === b.holding && a.eyeline === b.eyeline;
const quoted = (text: string) => `"${text}"`;

/*
 * A POSITION IS FIXED IN THE CONTINUITY, NEVER BY RENAMING THE FURNITURE (Four Seasons take 6, 2026-11-21). The CONT-STATE
 * messages said where the blocking had her and where the shot put her, and not what to change. The Fix kept every zone
 * and rewrote the still words instead: "the weathered lamp post" became "the post", "dry earth" "the ground", "near end
 * of a wooden jetty" "the timber structure", "pair of wooden benches" "the seating area". The blocks stayed, and the
 * still words lost the exact furniture names film-shots@13 asks for. Each message now names the field and the value,
 * and says the words stay.
 */
const CONT_STATE_FIX = "Change the continuity, not the still words (keep every furniture name in them as it is):";

/**
 * THE CHAIN OF STATES, READ. Every finding is a block the Director's repair or retake answers, except a time of day the
 * accepted scene timing itself changes (its places differ), which only the timing can change: that one is reported.
 * Shots are read in slot order; a person's state carries from the shot that last showed or listed them, starting at the
 * zone the blocking has them enter by.
 */
export function continuityFindings(plan: { readonly shots: readonly ContinuityShotInput[] }, blocking: Pick<FilmBlockingV1, "scenes">, options: ContinuityOptions = {}): PlanningFinding[] {
  const findings: PlanningFinding[] = [];
  const add = (code: string, at: number, field: string, message: string, match?: string, severity: PlanningFinding["severity"] = "block") =>
    findings.push({ code, severity, path: `shots[${at}]${field}`, message, ...(match !== undefined ? { match } : {}) });
  const shots = [...plan.shots].sort((a, b) => a.slot - b.slot);
  let previous: { readonly shot: ContinuityShotInput; readonly scene: FilmSceneBlockingV1 } | null = null;
  let established = false;
  const known = new Map<string, { scene: string; state: FilmCastStateV1 }>();
  const reportedTimes = new Set<string>();
  const people = new Set(options.castIds ?? [...blocking.scenes.flatMap((scene) => scene.cast.map((row) => row.characterId)), ...plan.shots.flatMap((shot) => shot.continuity.cast.map((row) => row.characterId))]);
  const isPerson = (id: string) => people.has(id);
  /* A person by name, and every shot by its number: the artist reads these on the card (2026-11-19). */
  const who = (id: string) => options.names?.[id] ?? id;

  shots.forEach((shot) => {
    const at = shot.slot, c = shot.continuity;
    const scene = blockingSceneOfSlot(blocking, shot.slot);
    if (!scene) return;
    const setup = scene.setups.find((row) => row.id === c.setupId) ?? null;
    const sceneKey = `${scene.directorSceneId}|${scene.placeId}`;
    const newScene = !previous || `${previous.scene.directorSceneId}|${previous.scene.placeId}` !== sceneKey;
    const present = new Set(scene.cast.map((row) => row.characterId));
    const where = (characterId: string) => c.cast.find((row) => row.characterId === characterId)?.start.zone
      ?? (known.get(characterId)?.scene === sceneKey ? known.get(characterId)!.state.zone : null)
      ?? scene.cast.find((row) => row.characterId === characterId)?.entry ?? null;

    if (!setup) {
      add("CONT-SETUP", at, ".continuity.setupId", `Set-up ${quoted(c.setupId)} is not one of this scene's set-ups (${scene.setups.map((row) => row.id).join(", ")}).`, c.setupId);
      previous = { shot, scene }; return;
    }

    /* A PERSON WHO IS NOT THERE: listed, faced or looked at, but not in this scene's blocking; or in frame where the set-up does not look. */
    for (const row of c.cast) {
      if (!present.has(row.characterId)) add("CONT-PRESENT", at, ".continuity.cast", `Shot ${at + 1} lists ${who(row.characterId)}, who is not in this scene's blocking. Add them to the blocking, or leave them out of the shot.`, row.characterId);
      else if (row.inFrame && screenSide(row.start.zone, setup, scene) === "off") add("CONT-PRESENT", at, ".continuity.cast", `In shot ${at + 1}, ${who(row.characterId)} is in frame at ${quoted(row.start.zone)}, which set-up ${setup.id} (${setup.kind}${setup.from ? ` from the ${setup.from}` : ""}, toward ${quoted(setup.toward)}) does not see. Choose a set-up that sees that zone, or take them out of frame.`, row.start.zone);
      for (const [label, target] of [["faces", row.start.facing], ["faces", row.end.facing], ["looks at", row.start.eyeline], ["looks at", row.end.eyeline]] as const) {
        if (target && isPerson(target) && !present.has(target)) add("CONT-PRESENT", at, ".continuity.cast", `In shot ${at + 1}, ${who(row.characterId)} ${label} ${who(target)}, who is not in this scene.`, target);
      }
    }

    /* A CROSSED LINE. */
    if (setupCrossesLine(scene, setup, where)) add("CONT-LINE", at, ".continuity.setupId", `In shot ${at + 1}, set-up ${setup.id} stands on the other side of the line between ${quoted(scene.axis.a)} and ${quoted(scene.axis.b)} from the side this scene keeps (${scene.cameraSide}), so left and right swap on the cut. Choose a set-up on the kept side.`, setup.id);

    /* A CLOSE SHOT BEFORE THE PLACE IS SHOWN. */
    if (newScene && (!previous || previous.scene.placeId !== scene.placeId)) established = false;
    const size = sizeOf(shot.visual.frame);
    if (c.purpose === "establish" || setup.kind === "wide" || size === "wide") established = true;
    else if (size === "close" && !established) add("CONT-ESTABLISH", at, ".visual.frame", `Shot ${at + 1} is a close shot in a place the film has not shown yet. Show the place first: open the scene on its wide, or make shot ${at + 1} establish it.`);

    /* THE SAME SHOT AGAIN: one set-up, one size, nothing changed. */
    if (previous && !newScene) {
      const before = previous.shot;
      const unchanged = c.cast.length === before.continuity.cast.length && c.cast.every((row) => {
        const prior = before.continuity.cast.find((entry) => entry.characterId === row.characterId);
        return !!prior && prior.inFrame === row.inFrame && sameState(prior.end, row.start) && sameState(row.start, row.end);
      });
      if (before.continuity.setupId === c.setupId && frameKey(before.visual.frame) === frameKey(shot.visual.frame) && unchanged)
        add("CONT-JUMP", at, ".continuity.setupId", `Shot ${at + 1} repeats shot ${before.slot + 1}'s set-up ${setup.id} and size with nothing changed between them: a jump cut. Change the set-up or the size, or let something happen.`, setup.id);
    }

    /* POSITION AND PROPS CARRY FROM WHERE EACH PERSON WAS LAST. */
    for (const row of c.cast) {
      if (!present.has(row.characterId)) continue;
      const blocked = scene.cast.find((entry) => entry.characterId === row.characterId)!;
      const last = known.get(row.characterId)?.scene === sceneKey ? known.get(row.characterId)!.state : { zone: blocked.entry, facing: null, holding: null, eyeline: null };
      const carried = known.get(row.characterId)?.scene === sceneKey;
      if (c.cut !== "time-cut" && row.start.zone !== last.zone)
        add("CONT-STATE", at, ".continuity.cast", `In shot ${at + 1}, ${who(row.characterId)} starts at ${quoted(row.start.zone)} but ${carried ? "the shot before left them" : "the blocking has them enter"} at ${quoted(last.zone)}, and no shot shows the move. ${CONT_STATE_FIX} set shot ${at + 1}'s start.zone to ${quoted(last.zone)}${row.end.zone !== last.zone ? ` so the shot itself shows the move to ${quoted(row.end.zone)}` : ""}, or set its cut to "time-cut".`, row.start.zone);
      if (c.cut !== "time-cut" && row.start.holding !== null && row.start.holding !== last.holding && (carried || last.holding !== null))
        add("CONT-PROP", at, ".continuity.cast", `In shot ${at + 1}, ${who(row.characterId)} starts holding ${row.start.holding} with no shot showing the pick-up. Start with empty hands and pick it up in shot ${at + 1}, or show the pick-up before.`, row.start.holding);
      for (const held of [row.start.holding, row.end.holding]) if (row.inFrame && held && !shot.visual.props.includes(held))
        add("CONT-PROP", at, ".visual.props", `In shot ${at + 1}, ${who(row.characterId)} holds ${held} in frame, but the shot does not assign that prop, so the still never draws it. Add it to visual.props.`, held);
      const step = blocked.path.find((entry) => entry.slot === shot.slot);
      if (step && row.end.zone !== step.zone)
        add("CONT-STATE", at, ".continuity.cast", `The blocking has ${who(row.characterId)} at ${quoted(step.zone)} by the end of shot ${at + 1}; shot ${at + 1} ends them at ${quoted(row.end.zone)}. ${CONT_STATE_FIX} set shot ${at + 1}'s end.zone to ${quoted(step.zone)}, where the accepted blocking puts them, and end its motion there.`, row.end.zone);
      known.set(row.characterId, { scene: sceneKey, state: row.end });
    }
    /* A path step at a slot whose shot does not list the person at all. */
    for (const blocked of scene.cast) {
      if (c.cast.some((row) => row.characterId === blocked.characterId)) continue;
      const step = blocked.path.find((entry) => entry.slot === shot.slot);
      if (step) add("CONT-STATE", at, ".continuity.cast", `The blocking has ${who(blocked.characterId)} move to ${quoted(step.zone)} in shot ${at + 1}, but the shot does not list them. List them (in frame or not) with that move.`, blocked.characterId);
    }

    /* THE TIME OF DAY HOLDS INSIDE A SCENE. */
    const placeTimes = timesNamed(scene.timeOfDay);
    const wrong = placeTimes.length ? timesOutOfPlace([shot.visual.words, shot.visual.motion.subject ?? "", ...shot.visual.motion.envStems].join(" "), placeTimes) : [];
    if (wrong.length) add("CONT-TIME", at, ".visual.words", `Shot ${at + 1}'s words name ${wrong.join(" and ")}, but the scene happens at ${quoted(scene.timeOfDay)}. Keep the time of day of the scene.`, wrong[0]);
    const sameDirector = blocking.scenes.filter((row) => row.directorSceneId === scene.directorSceneId);
    const times = [...new Set(sameDirector.map((row) => timesNamed(row.timeOfDay).join("+")).filter(Boolean))];
    if (times.length > 1 && !reportedTimes.has(scene.directorSceneId)) {
      reportedTimes.add(scene.directorSceneId);
      add("CONT-TIME", at, ".visual.placeId", `This scene moves between places set at different times of day (${sameDirector.map((row) => quoted(row.timeOfDay)).join(", ")}). Only the scene timing can change that: split the scene there, or keep its places at one time.`, scene.timeOfDay, "report");
    }

    /* THE STILL MUST NAME WHAT IT SHOWS: the set-up's target and where each person in frame stands.
       UNLESS THE PICTURE ALREADY SHOWS IT (owner's decision on engineering's recommendation, 2026-11-20). A measured
       blocking (`film-blocking@2`) gives a zone only to furniture its place's picture shows, and a Film still is an edit
       of that picture (`film-panel@4`), so the furniture is already in Image 1 and the picture keeps it unnamed (§8cv:
       words describing a place are what rebuild it differently). Forcing the name did not converge: take 3's CONT-NAMED
       stuck at 9, and take 4's went 23 of 30 blocks, then 17 after two Fix rounds, each Fix moving her and the check
       then asking for the new spot's name. So there it is a report the artist sees, never sent to a Fix; on a blocking
       whose zones are words (`film-blocking@1`) it stays a block. The destination keeps its own rule. */
    const text = options.stills?.[shot.slot] ?? shot.visual.words;
    const pictured = "reading" in scene && !!(scene as FilmSceneBlockingV2).reading;
    /* What this place's picture shows and lacks: its reading's, or its listing's when its design recorded one (#254). A zone
       its listing lacks is not asked to be named here: "the place's picture shows it" would be false, and CONT-UNSEEN asks
       for it to be taken out. Without a listing no zone is unseen, so this reads exactly as before. */
    const place = continuitySceneFurniture(scene, options.placeListings?.[scene.placeId]);
    const visible = [...new Set([setup.toward, ...c.cast.filter((row) => row.inFrame).map((row) => row.start.zone)])].filter((zone) => zone !== shot.visual.motion.destination);
    for (const zone of visible) if (scene.zones.some((entry) => entry.furniture === zone) && !place.unseen.includes(zone) && !shotTextNames(text, zone))
      add("CONT-NAMED", at, ".visual.words", pictured
        ? `Shot ${at + 1} shows ${quoted(zone)} (${zone === setup.toward ? `set-up ${setup.id} looks toward it` : "someone in frame stands there"}) without naming it. The place's picture shows it and the still is drawn from that picture, so it stays; name it in exactly these words only if you want to draw attention to it.`
        : `Shot ${at + 1} shows ${quoted(zone)} (${zone === setup.toward ? `set-up ${setup.id} looks toward it` : "someone in frame stands there"}), but its still's words never name it, so the model draws the place without it or invents one. Name it in visual.words in exactly these words: ${quoted(zone)}. Another word for it (a synonym, "the span" for "stone bridge") does not name it.`,
        zone, pictured ? "report" : "block");

    /* ANOTHER PLACE'S FURNITURE IS NOT HERE (Four Seasons take 4, 2026-11-20): a Fix wrote the farmhouse's "heavy wooden door"
       and "weathered stone step" into a meadow shot, and its still would draw a farmhouse door in the meadow. A piece of
       furniture that only another place of this blocking holds may not be named in this shot's still words. */
    /* Take 5 (2026-11-21) found two false blocks: "heavy wooden door" (the farmhouse's) holds "wooden door" (the cabin's),
       so this place's own furniture is masked out of the words first, longest name first; and two places drawn from one
       library location (Snowy Hill and Cabin, both Snowy Hill Cabin) show each other's furniture, so they are not elsewhere. */
    const here = new Set(scene.zones.map((entry) => entry.furniture));
    const own = [...here].map(plainText).filter(Boolean).sort((a, b) => b.length - a.length);
    const masked = own.reduce((rest, name) => rest.replace(new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "g"), " "), plainText(text));
    const sameLocation = (other: FilmSceneBlockingV1) => scene.locationId !== null && other.locationId === scene.locationId;
    const elsewhere = blocking.scenes.filter((other) => other.placeId !== scene.placeId && !sameLocation(other)).flatMap((other) => other.zones.map((entry) => ({ furniture: entry.furniture, placeId: other.placeId })));
    for (const zone of [...new Map(elsewhere.map((row) => [row.furniture, row])).values()])
      if (!here.has(zone.furniture) && shotTextNames(masked, zone.furniture))
        add("CONT-ELSEWHERE", at, ".visual.words", `Shot ${at + 1}'s still words name ${quoted(zone.furniture)}, which is in another place of this film, not here, so its still would draw it into this place. Take it out of visual.words.`, zone.furniture);

    /* WHAT THE PICTURE DOES NOT SHOW IS NOT NAMED EITHER (Four Seasons take 6, 2026-11-21). The place reading lists the
       place's furniture its picture lacks (`unseen`), and the blocking places nobody there; but shot 18's words had "fallen
       trunk sections and clustered mossy boulders pass in the foreground" and shot 19 "exposed roots", all three unseen in
       the maple forest's picture. A still is an edit of that picture and a clip starts from the still, so a name the
       picture lacks is drawn in. Read on the still words and the clip's words, the place's own seen furniture masked first.
       TAKE 7 (2026-11-22, §8dh): the reading boxed the jetty's "fixed bench" on its railing, so nothing was unseen and six
       stills drew a bench. With a listing of the picture (#254) the listing decides what is unseen (`continuitySceneFurniture`),
       and every name it gives is masked too, except a name inside the unseen thing itself ("bench" does not hide "flat
       granite bench"). */
    const { unseen, shown } = place;
    const fields = [{ field: ".visual.words", text: shot.visual.words }, ...(shot.visual.motion.subject ? [{ field: ".visual.motion.subject", text: shot.visual.motion.subject }] : []),
      ...shot.visual.motion.envStems.map((text, index) => ({ field: `.visual.motion.envStems[${index}]`, text }))];
    if (unseen.length) {
      const seen = place.seen;
      for (const { field, text: words } of fields) {
        const named = shown
          ? unseen.filter((thing) => unseenThingsNamed(words, [...seen, ...shown].filter((name) => !shotTextNames(thing, name)), [thing]).length > 0)
          : unseenThingsNamed(words, seen, unseen);
        for (const thing of named)
          add("CONT-UNSEEN", at, field, `Shot ${at + 1}'s ${field === ".visual.words" ? "still words name" : "clip words name"} ${quoted(thing)}, which this place's picture does not show, so ${field === ".visual.words" ? "its still" : "its clip"} would draw it in. Take it out, and name only what the picture shows.`, thing, CONTINUITY_WORD_RULES["CONT-UNSEEN"].severity);
      }
    }

    /* A THING THE LISTING DOES NOT NAME (issue #254). CONT-UNSEEN reads only the furniture the place was designed with; a
       shot's words can name a thing nobody designed ("a stone slab", "a dock"), and a still that names what its picture
       lacks draws it in (take 7's foreground dock, §8dh). Where this very picture has a listing, each fixed thing the words
       name that nothing in it accounts for is said, once per shot. A REPORT, NEVER A BLOCK, A RETAKE OR A FIX: the listing
       is the vision model's reading, which omits and misnames things (§8dh), and the artist may mean to add the thing:
       accepting the list with its words as they are keeps it. A thing the shot assigns as a prop is the artist's, and the
       place's own name says what it has ("maple-forest-bridge"). With no listing, nothing is said. */
    if (shown) {
      const said = new Set<string>();
      for (const { field, text: words } of fields) for (const thing of thingsNotListed(words, [...shown, scene.placeId, ...shot.visual.props], unseen)) {
        if (said.has(thing)) continue;
        said.add(thing);
        const still = field === ".visual.words";
        add("CONT-UNLISTED", at, field, `Shot ${at + 1}'s ${still ? "still" : "clip"} words name ${quoted(thing)}, which is not in the listing of this place's picture. The listing can miss a thing or call it something else, so look at the picture: if it is not there, the ${still ? "still" : "clip"} may draw one in. To add it on purpose, keep the words as they are.`, thing, "report");
      }
    }

    /* THE PICTURE SHOWS THE PLACE; A SENTENCE DESCRIBING IT REDRAWS IT (Four Seasons take 5, 2026-11-21; §8de). 15 of 36
       stills had a sentence about the place's furniture with nobody in it ("The place opens at a mossy gate where the earth
       meets the sky"), and the still, an edit of the place's picture, drew what it described: a gate and a stone wall into a
       meadow that has none, a cairn, a boardwalk over a lakeside path, at both seeds. Reproduced in the Lab with only those
       sentences gone, the picture's own furniture came back 6 of 6; the one shot whose sentence also carried "at twilight"
       lost its dusk until that went into her sentence. So with someone in frame, the furniture goes in a sentence about the
       person, and the light with it. A gate: the Director's Fix rewrites the sentence, and the artist may accept it. */
    const furniture = options.placeFurniture?.[scene.placeId] ?? [];
    if (furniture.length && c.cast.some((row) => row.inFrame)) for (const sentence of stillWordsSentences(shot.visual.words)) {
      const named = placeOnlySentenceNames(sentence, furniture, options.personForms);
      if (named) add("PLACE-DESCRIBED", at, ".visual.words", `Shot ${at + 1}'s words describe the place on its own: ${quoted(sentence)}. The still is an edit of the place's picture, which already shows the place, and a sentence that describes it redraws what it says: in testing, a gate and a stone wall in a meadow that has none, a cairn, a boardwalk. Name ${quoted(named)} in a sentence about the person (where they stand or what they look at), keep any light or time of day in that sentence, or leave the sentence out.`, sentence, CONTINUITY_WORD_RULES["PLACE-DESCRIBED"].severity);
    }

    /* A MEDIUM OR CLOSE STILL NAMES ONLY WHAT ITS FRAME SHOWS (Four Seasons take 4, 2026-11-20; §8cs). Shot 14 was planned
       waist up and its words said "the cool damp wood meets her soles": the still came back head to toe and barefoot.
       Reproduced pixel for pixel in the Lab and changed only there, with that clause gone it came back knee-up in jeans,
       at both seeds. Words that name her feet or what is on them ask the model to show them, and it frames the whole
       person to do it, as an outfit naming the boots did (§8cs). */
    if (size === "medium" || size === "close") {
      const feet = frameBodyWordIn(text);
      if (feet) add("CONT-FRAME-BODY", at, ".visual.words", `Shot ${at + 1} is a ${size} shot, but its still's words name ${quoted(feet)}, and words about the feet, what is on them or how they step make the still show the whole person, head to toe. Say only what a ${size === "medium" ? "waist-up" : "shoulders-up"} frame shows: leave the feet, the footwear and the stepping out of visual.words.`, feet, CONTINUITY_WORD_RULES["CONT-FRAME-BODY"].severity);
    }

    /* A BACK VIEW HAS NO GAZE (Four Seasons take 4, 2026-11-20; §8cz). Shot 27's still was "seen from behind" and its words
       said "gazing up at the lit window": it drew her twice, one from behind and one in profile looking up. Reproduced in the
       Lab, the same words drew her twice at one seed of two; "her head turned up toward the lit window" drew one woman and
       kept the place at both. A gaze asks for a face that the back view leaves out, and the model draws a second person to
       show it. Take 4's other back views with a gaze (shot 11 "looking out toward the far tree line", shot 31) came out
       as one woman, so this is a report the artist reads, not a block a Fix must chase. */
    const away = continuityFacesAwayToward(c, scene);
    const gaze = away ? text.match(GAZE_WORDS) : null;
    const seen = c.cast.find((row) => row.inFrame);
    if (gaze && seen) add("CONT-BACK-GAZE", at, ".visual.words", `Shot ${at + 1} shows ${who(seen.characterId)} from behind, toward ${quoted(away!)}, but its still's words give her a gaze (${quoted(gaze[0])}), which asks for the face the back view hides. In testing this drew her twice at one seed of two. If it does, say where the head turns instead, for example "head turned toward ${away}".`, gaze[0], "report");

    previous = { shot, scene };
  });

  /* Where each person leaves by: the last shot that lists them in the scene ends them at the exit. */
  for (const scene of blocking.scenes) {
    for (const blocked of scene.cast) {
      if (!blocked.exit) continue;
      const last = [...shots].reverse().find((shot) => shot.slot >= scene.firstSlot && shot.slot < scene.firstSlot + scene.slotCount && shot.continuity.cast.some((row) => row.characterId === blocked.characterId));
      const row = last?.continuity.cast.find((entry) => entry.characterId === blocked.characterId);
      if (last && row && row.end.zone !== blocked.exit)
        add("CONT-STATE", last.slot, ".continuity.cast", `The blocking has ${who(blocked.characterId)} leave by ${quoted(blocked.exit)}; the last shot of them in this scene, shot ${last.slot + 1}, ends them at ${quoted(row.end.zone)}. ${CONT_STATE_FIX} set shot ${last.slot + 1}'s end.zone to ${quoted(blocked.exit)}, the way out the accepted blocking gives them, and end its motion there.`, row.end.zone);
    }
  }
  return findings;
}

/**
 * A BLOCKING THAT USES FURNITURE ITS PICTURE'S LISTING LACKS (#254), for the blocking stage's check. The zones are code's,
 * from the reading, and the reading boxes what the picture could plausibly hold (§8dh), so a scene can still have a zone
 * for a piece its listing does not name, as take 7's jetty had for its "fixed bench". Each such piece the scene stands
 * someone at, enters or leaves by, runs the line to or points a view at is reported once: a shot there either names it,
 * which CONT-UNSEEN blocks, or shows a person at something the picture lacks. A report, never a Fix: the zones and what
 * the planner is told of them are the reading's (film-blocking@2), and only a place designed from the picture's listing,
 * or the artist, can take the piece out. Empty without listings, so a blocking reads exactly as before.
 */
export function blockingUnseenFindings(blocking: Pick<FilmBlockingV1, "scenes">, listings: Readonly<Record<string, FilmPlaceListingV1>> = {}, placeNames: Readonly<Record<string, string>> = {}): PlanningFinding[] {
  return blocking.scenes.flatMap((scene, at) => {
    const { unseen } = continuitySceneFurniture(scene, listings[scene.placeId]);
    const zones = new Set(scene.zones.map((zone) => zone.furniture));
    const used = [scene.axis.a, scene.axis.b, ...scene.setups.map((setup) => setup.toward), ...scene.cast.flatMap((row) => [row.entry, ...row.path.map((step) => step.zone), ...(row.exit ? [row.exit] : [])])];
    const place = placeNames[scene.placeId] ?? scene.placeId;
    return unseen.filter((thing) => zones.has(thing) && used.includes(thing)).map((thing) => ({ code: "CONT-UNSEEN", severity: "report" as const, path: `scenes[${at}].zones`, match: thing,
      message: `The reading of ${place}'s picture placed ${quoted(thing)}, but the list of what that picture shows does not name it, so a still that names it draws one in. This blocking uses it (where someone stands, the line or a view). Keep it out of the shots' words, or bind ${place} to a picture that shows it.` }));
  });
}

/** A set-up in the blocking that crosses its own scene's line, for the blocking stage's check. */
export function blockingLineFindings(blocking: Pick<FilmBlockingV1, "scenes">): PlanningFinding[] {
  return blocking.scenes.flatMap((scene, at) => scene.setups.flatMap((setup, index) => {
    const where = (characterId: string) => scene.cast.find((row) => row.characterId === characterId)?.entry ?? null;
    return setupCrossesLine(scene, setup, where) ? [{ code: "CONT-LINE", severity: "block" as const, path: `scenes[${at}].setups[${index}]`, match: setup.id,
      message: `Set-up ${setup.id} stands on the other side of the line between "${scene.axis.a}" and "${scene.axis.b}" from the side this scene keeps (${scene.cameraSide}). Choose a set-up on the kept side, or another line.` }] : [];
  }));
}

/**
 * THROUGH THE DOOR, NOT AROUND IT (`film-blocking@3`, owner decision C, 2026-11-23: "A character can approach a building,
 * enter it, continue through its established interior, and leave without the story or visual environment unexpectedly
 * changing"). One Director scene that moves between places is blocked as one part per place, each person with an entry
 * and an exit; nothing tied the exit in the first to the entry in the next, so the outside's last shot and the inside's
 * first could leave and arrive anywhere. Where the places' designs record a passage between them (`film-design-place@8`):
 *
 *   BLOCK-PASSAGE  a block: a person who goes from one part into the next leaves the first by other furniture than its
 *                  passage into the next place, or comes into the next by other than its passage back. Only furniture the
 *                  place's picture shows can be stood at, so a passage the picture does not show is a report instead: the
 *                  planner could not answer it.
 *   BLOCK-ARRIVAL  a report: nothing in the next place looks toward the furniture they come through, so the arrival
 *                  is not seen coming through it (unless their entryView says the view looks away from it).
 *   BLOCK-HOP      a report: one Director scene moves between places no passage joins: a cut, not a walk through.
 *
 * Read only between consecutive parts of one Director scene (a move through a passage is one continuous move, the
 * timing's rule); parts of different scenes are a cut in time. A blocking of places with no passages raises nothing,
 * so every recorded blocking reads as before.
 */
export function blockingPassageFindings(blocking: Pick<FilmBlockingV1, "scenes">, places: readonly FilmPassagePlace[]): PlanningFinding[] {
  const findings: PlanningFinding[] = [];
  const name = (placeId: string) => places.find((place) => place.id === placeId)?.name ?? placeId;
  blocking.scenes.forEach((scene, at) => {
    const next = blocking.scenes[at + 1];
    if (!next || next.directorSceneId !== scene.directorSceneId || next.placeId === scene.placeId) return;
    const between = filmPassagesBetween(places, scene.placeId, next.placeId);
    const moving = scene.cast.filter((row) => next.cast.some((other) => other.characterId === row.characterId));
    if (!moving.length) return;
    if (!between.out.length && !between.in.length) {
      findings.push({ code: "BLOCK-HOP", severity: "report", path: `scenes[${at + 1}]`, match: `${scene.placeId} > ${next.placeId}`,
        message: `This scene goes from ${name(scene.placeId)} to ${name(next.placeId)}, and no passage leads from one into the other, so it plays as a cut, not a walk through a door. Give one of the places the furniture that leads into the other, or let the timing split the scene there.` });
      return;
    }
    const seenHere = new Set(scene.zones.map((zone) => zone.furniture)), seenNext = new Set(next.zones.map((zone) => zone.furniture));
    for (const row of moving) {
      const arriving = next.cast.find((other) => other.characterId === row.characterId)!;
      const ways = (things: readonly string[]) => things.map((thing) => quoted(thing)).join(" or ");
      if (between.out.length && row.exit !== null && !between.out.includes(row.exit)) {
        const shown = between.out.filter((thing) => seenHere.has(thing));
        findings.push({ code: "BLOCK-PASSAGE", severity: shown.length ? "block" : "report", path: `scenes[${at}].cast`, match: row.exit,
          message: shown.length
            ? `In ${name(scene.placeId)}, someone who goes on into ${name(next.placeId)} leaves by ${quoted(row.exit)}, but the way into ${name(next.placeId)} is ${ways(shown)}. Give them ${shown.length === 1 ? "that" : "one of those"} as their exit, so they go through it into ${name(next.placeId)}.`
            : `In ${name(scene.placeId)}, the way into ${name(next.placeId)} is ${ways(between.out)}, which its picture does not show, so nobody can be blocked through it. Draw the picture with it in view, or give the scene a place whose picture shows it.` });
      }
      if (between.in.length && !between.in.includes(arriving.entry)) {
        const shown = between.in.filter((thing) => seenNext.has(thing));
        findings.push({ code: "BLOCK-PASSAGE", severity: shown.length ? "block" : "report", path: `scenes[${at + 1}].cast`, match: arriving.entry,
          message: shown.length
            ? `In ${name(next.placeId)}, someone who comes in from ${name(scene.placeId)} enters by ${quoted(arriving.entry)}, but the way in from ${name(scene.placeId)} is ${ways(shown)}. Give them ${shown.length === 1 ? "that" : "one of those"} as their entry, so they come through it from ${name(scene.placeId)}.`
            : `In ${name(next.placeId)}, the way in from ${name(scene.placeId)} is ${ways(between.in)}, which its picture does not show, so nobody can be blocked through it. Draw the picture with it in view, or give the scene a place whose picture shows it.` });
      }
      const door = between.in.includes(arriving.entry) ? arriving.entry : null;
      if (door && arriving.entryView !== "away" && !next.setups.some((setup) => setup.toward === door)) {
        findings.push({ code: "BLOCK-ARRIVAL", severity: "report", path: `scenes[${at + 1}].setups`, match: door,
          message: `In ${name(next.placeId)}, nothing looks toward ${filmFurnitureWords(door)} that someone comes in through from ${name(scene.placeId)}, so the arrival is not seen coming through it. Give the scene a view toward ${quoted(door)}, and open it there.` });
      }
    }
  });
  return findings;
}
