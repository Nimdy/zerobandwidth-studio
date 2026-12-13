/**
 * THE BLOCKING, READ AND WRITTEN (`film.blocking`, keyed by story unit like its shot list). The Director's answer names
 * what is its own -- where each piece of furniture stands on the grid, the line, the side the camera keeps, the set-ups
 * and each person's path -- and code fills in what it owns: each blocking scene's Director scene, place, slots, library
 * location and time of day from the accepted timing and design, and each set-up's id. Every stored version is read by
 * compiling it again from those owned parts, so an edit cannot relabel a derived field.
 *
 * VERSION 2 (`film-blocking@2`, 2026-11-19, MEASURED_REFERENCE §8cu): where the furniture stands is code's too, derived
 * from the reading of each place's kept wide picture, and the Director chooses only the line, the views and the paths
 * among what that picture shows. Version-1 blockings are read exactly as before.
 *
 * Also the version-2 shot's reading: its continuity (ids and enums only) checked against its scene's blocking, and the
 * picture fields code derives from it (`filmShotVisualFromContinuity`): the placement from the computed screen side,
 * the presence from who is in frame, the part of the place from the set-up and the camera's destination from where
 * the lead ends up looking. Nothing here composes a word of render text.
 *
 * No runtime import of `film-plan.ts` (which imports this): the caller hands in the Director scenes it computed.
 */
import { CAST_POLICY_LIMIT } from "@/lib/projects/cast-policy";
import type { PlanningParse } from "./director-types";
import type { PlanningFinding } from "./planning-findings";
import type { FilmDirectorSceneV1, FilmPlanMaterial, FilmPlannedSceneV1 } from "./film-plan";
import type { FilmVisualSpecV1 } from "./film-visual";
import {
  FILM_BLOCKING_DEPTH, FILM_BLOCKING_X, FILM_CAMERA_SIDES, FILM_PASSAGE_VIEWS, FILM_SETUP_KINDS, FILM_SHOT_CUTS, FILM_SHOT_PURPOSES,
  blockingSceneOfSlot, continuityDestination, continuityPlacement, screenSide,
  type FilmBlocking, type FilmBlockingCastV1, type FilmBlockingSetupV1, type FilmBlockingV1, type FilmBlockingV2, type FilmBlockingZoneV1, type FilmCastStateV1,
  type FilmSceneBlockingV1, type FilmSceneBlockingV2, type FilmShotCastV1, type FilmShotContinuityV1,
} from "./film-continuity";
import { filmPlaceLayout, filmPlaceMeasureProblem, type FilmPlaceLayoutV1, type FilmPlaceMeasureV1 } from "./film-place-reading";
import { planningJsonValue, planningSha } from "./staleness";

export const FILM_BLOCKING_SETUPS_MAX = 6;
const LETTERS = "ABCDEF";

class BlockingError extends Error {}
function fail(path: string, message: string): never { throw new BlockingError(`${path} ${message}`); }
function guarded<T>(label: string, body: () => T): PlanningParse<T> {
  try { return { ok: true, value: body() }; } catch (error) { return { ok: false, error: `${label}: ${error instanceof Error ? error.message : "invalid declaration"}` }; }
}
function exact(value: unknown, path: string, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(path, "must be an object");
  const row = value as Record<string, unknown>;
  const missing = keys.filter((key) => !Object.hasOwn(row, key)), extra = Object.keys(row).filter((key) => !keys.includes(key));
  if (missing.length || extra.length) fail(path, [missing.length ? `is missing ${JSON.stringify(missing)}` : "", extra.length ? `has unsupported fields ${JSON.stringify(extra)}` : ""].filter(Boolean).join("; "));
  return row;
}
function array(value: unknown, path: string, max: number): readonly unknown[] {
  if (!Array.isArray(value)) fail(path, "must be a list");
  if (value.length > max) fail(path, `holds ${value.length}; the limit is ${max}`);
  return value;
}
function pick<T extends string | number | null>(value: unknown, path: string, values: readonly T[]): T {
  if (!values.includes(value as T)) fail(path, `must be one of ${values.map((entry) => JSON.stringify(entry)).join(", ")}; received ${JSON.stringify(value)}`);
  return value as T;
}
const same = (a: unknown, b: unknown) => planningSha(planningJsonValue(a)) === planningSha(planningJsonValue(b));

/* ------------------------------------------------------------------ the scenes a unit is blocked in */

/** One blocking scene's frame: a Director scene's run of slots in one place. */
export interface FilmBlockingRun { readonly directorSceneId: string; readonly title: string | null; readonly intention: string; readonly placeId: string; readonly firstSlot: number; readonly slotCount: number }

/** A unit's Director scenes, each split where its slots change place (most scenes are one place, so one run). */
export function filmBlockingRuns(directorScenes: readonly FilmDirectorSceneV1[], unit: Pick<FilmPlannedSceneV1, "sceneId" | "slots">): FilmBlockingRun[] {
  const runs: FilmBlockingRun[] = [];
  for (const scene of directorScenes.filter((row) => row.unitSceneId === unit.sceneId)) {
    for (let slot = scene.firstSlot; slot < scene.firstSlot + scene.slotCount; slot += 1) {
      const placeId = unit.slots[slot]?.placeId;
      if (placeId === undefined) fail("scenes", "names a slot the timing does not hold");
      const last = runs[runs.length - 1];
      if (last && last.directorSceneId === scene.id && last.placeId === placeId && last.firstSlot + last.slotCount === slot) runs[runs.length - 1] = { ...last, slotCount: last.slotCount + 1 };
      else runs.push({ directorSceneId: scene.id, title: scene.title, intention: scene.intention, placeId, firstSlot: slot, slotCount: 1 });
    }
  }
  return runs;
}

export interface FilmBlockingContext {
  readonly unit: Pick<FilmPlannedSceneV1, "sceneId" | "slots">;
  readonly directorScenes: readonly FilmDirectorSceneV1[];
  readonly material: Pick<FilmPlanMaterial, "places" | "presence" | "props">;
  /**
   * Version 2 only: each place's reading by place id, as the pass or the decision read it from its recorded inputs
   * (`source.film-place-reading:<placeId>`). A stored version-2 blocking read without it is read against the reading it
   * carries: the shot list holds that blocking by its hash.
   */
  readonly readings?: Readonly<Record<string, FilmPlaceMeasureV1>>;
  /**
   * `film-blocking@3`: the decoder asks every person of a new answer which way the view looks as they enter and leave
   * (`entryView`, `exitView`). The reader takes an entry with both or with neither, so an answer, a stored version-2
   * blocking and an artist's edit made before @3 all read exactly as before.
   */
  readonly entryExitViews?: boolean;
}

/* ------------------------------------------------------------------ compile */

/** The Director's answer for one blocking scene: everything but what code derives. */
function blockingScene(raw: unknown, path: string, run: FilmBlockingRun, number: number, material: FilmBlockingContext["material"]): FilmSceneBlockingV1 {
  const row = exact(raw, path, ["zones", "axis", "cameraSide", "setups", "cast"]);
  const place = material.places.find((entry) => entry.id === run.placeId);
  if (!place) fail(path, `is set in ${run.placeId}, which is not an accepted place`);
  if (!place.furniture.length) fail(path, `is set in ${place.name}, whose design names no furniture to stand by; add furniture to the place first`);
  if (new Set(place.furniture).size !== place.furniture.length) fail(path, `is set in ${place.name}, whose furniture repeats a name`);
  const zones = array(row.zones, `${path}.zones`, place.furniture.length).map((value, at): FilmBlockingZoneV1 => {
    const zone = exact(value, `${path}.zones[${at}]`, ["furniture", "x", "depth"]);
    return { furniture: pick(zone.furniture, `${path}.zones[${at}].furniture`, place.furniture), x: pick(zone.x, `${path}.zones[${at}].x`, FILM_BLOCKING_X), depth: pick(zone.depth, `${path}.zones[${at}].depth`, FILM_BLOCKING_DEPTH) };
  });
  const laid = zones.map((zone) => zone.furniture);
  if (new Set(laid).size !== laid.length || place.furniture.some((thing) => !laid.includes(thing)))
    fail(`${path}.zones`, `must lay each piece of ${place.name}'s furniture exactly once: ${JSON.stringify(place.furniture)}`);
  /* In the place's own order, so a stored blocking reads the same whatever order the answer used. */
  const ordered = place.furniture.map((thing) => zones.find((zone) => zone.furniture === thing)!);
  const people = material.presence.people.map((person) => person.characterId);
  const cast = array(row.cast, `${path}.cast`, people.length).map((value, at): FilmBlockingCastV1 => {
    const entry = exact(value, `${path}.cast[${at}]`, ["characterId", "entry", "path", "exit"]);
    const characterId = pick(entry.characterId, `${path}.cast[${at}].characterId`, people);
    let after = -1;
    const steps = array(entry.path, `${path}.cast[${at}].path`, run.slotCount).map((step, index) => {
      const s = exact(step, `${path}.cast[${at}].path[${index}]`, ["slot", "zone"]);
      const slot = pick(s.slot, `${path}.cast[${at}].path[${index}].slot`, Array.from({ length: run.slotCount }, (_, k) => run.firstSlot + k));
      if (slot <= after) fail(`${path}.cast[${at}].path`, "must name each shot once, in order");
      after = slot;
      return { slot, zone: pick(s.zone, `${path}.cast[${at}].path[${index}].zone`, place.furniture) };
    });
    return { characterId, entry: pick(entry.entry, `${path}.cast[${at}].entry`, place.furniture), path: steps, exit: pick(entry.exit, `${path}.cast[${at}].exit`, [null, ...place.furniture]) };
  });
  if (new Set(cast.map((entry) => entry.characterId)).size !== cast.length) fail(`${path}.cast`, "names a person twice");
  const axis = exact(row.axis, `${path}.axis`, ["a", "b"]);
  const ends = [...place.furniture, ...cast.map((entry) => entry.characterId)];
  const a = pick(axis.a, `${path}.axis.a`, ends), b = pick(axis.b, `${path}.axis.b`, ends);
  if (a === b) fail(`${path}.axis`, "needs two different ends");
  const facets = place.facets.map((facet) => facet.id);
  const setups = array(row.setups, `${path}.setups`, FILM_BLOCKING_SETUPS_MAX).map((value, at): FilmBlockingSetupV1 => {
    const setup = exact(value, `${path}.setups[${at}]`, ["kind", "from", "toward", "facetId"]);
    const kind = pick(setup.kind, `${path}.setups[${at}].kind`, FILM_SETUP_KINDS);
    const from = kind === "side" ? pick(setup.from, `${path}.setups[${at}].from`, ["left", "right"] as const) : pick(setup.from, `${path}.setups[${at}].from`, [null]);
    return { id: `${number}${LETTERS[at]}`, kind, from, toward: pick(setup.toward, `${path}.setups[${at}].toward`, place.furniture), facetId: pick(setup.facetId, `${path}.setups[${at}].facetId`, [null, ...facets]) };
  });
  if (!setups.length || setups[0].kind !== "wide" || setups.slice(1).some((setup) => setup.kind === "wide"))
    fail(`${path}.setups`, "must start with the scene's one wide set-up, then any side or closer set-ups");
  const keys = setups.map((setup) => `${setup.kind}|${setup.from}|${setup.toward}|${setup.facetId}`);
  if (new Set(keys).size !== keys.length) fail(`${path}.setups`, "repeats a set-up");
  return { directorSceneId: run.directorSceneId, placeId: run.placeId, locationId: place.locationId ?? null, timeOfDay: place.timeOfDay,
    firstSlot: run.firstSlot, slotCount: run.slotCount, zones: ordered, axis: { a, b }, cameraSide: pick(row.cameraSide, `${path}.cameraSide`, FILM_CAMERA_SIDES), setups, cast };
}

/** The Director's answer, `{version:1, sceneId, scenes:[...one per blocking scene...]}`, with code's fields filled in. */
export function compileFilmBlocking(answer: unknown, context: FilmBlockingContext): PlanningParse<FilmBlockingV1> {
  return guarded("The Film blocking", () => {
    const raw = exact(answer, "blocking", ["version", "sceneId", "scenes"]);
    if (raw.version !== 1) fail("version", "must be 1");
    if (raw.sceneId !== context.unit.sceneId) fail("sceneId", `must be ${JSON.stringify(context.unit.sceneId)}`);
    const runs = filmBlockingRuns(context.directorScenes, context.unit);
    if (!runs.length) fail("scenes", "has no timed shots to block");
    const scenes = array(raw.scenes, "scenes", runs.length);
    if (scenes.length !== runs.length) fail("scenes", `must block each of the ${runs.length} scene${runs.length === 1 ? "" : "s"} in order`);
    return { version: 1 as const, sceneId: context.unit.sceneId, scenes: scenes.map((value, at) => blockingScene(value, `scenes[${at}]`, runs[at], at + 1, context.material)) };
  });
}

/** The answer a stored blocking was compiled from: everything code did not derive. */
export function filmBlockingAnswer(value: FilmBlockingV1): unknown {
  return { version: value.version, sceneId: value.sceneId, scenes: value.scenes.map((scene) => ({ zones: scene.zones, axis: scene.axis, cameraSide: scene.cameraSide,
    setups: scene.setups.map(({ kind, from, toward, facetId }) => ({ kind, from, toward, facetId })), cast: scene.cast })) };
}

/** A stored blocking (accepted, edited by the artist, or carried in a shot list), compiled again and held to its bytes. */
export function parseFilmBlockingV1(value: unknown, context: FilmBlockingContext): PlanningParse<FilmBlockingV1> {
  return guarded("The recorded Film blocking", () => {
    const raw = exact(value, "blocking", ["version", "sceneId", "scenes"]);
    const scenes = array(raw.scenes, "scenes", 64).map((scene, at) => exact(scene, `scenes[${at}]`,
      ["directorSceneId", "placeId", "locationId", "timeOfDay", "firstSlot", "slotCount", "zones", "axis", "cameraSide", "setups", "cast"]));
    const answer = { version: raw.version, sceneId: raw.sceneId, scenes: scenes.map((scene) => ({ zones: scene.zones, axis: scene.axis, cameraSide: scene.cameraSide,
      setups: array(scene.setups, "setups", FILM_BLOCKING_SETUPS_MAX).map((setup, at) => { const row = exact(setup, `setups[${at}]`, ["id", "kind", "from", "toward", "facetId"]); return { kind: row.kind, from: row.from, toward: row.toward, facetId: row.facetId }; }),
      cast: scene.cast })) };
    const compiled = compileFilmBlocking(answer, context);
    if (!compiled.ok) fail("blocking", compiled.error.replace(/^The Film blocking: /, ""));
    if (!same(value, compiled.value)) fail("blocking", "changed a derived scene, place, slot, location, time of day or set-up id");
    return compiled.value;
  });
}

/* ------------------------------------------------------------------ version 2: the zones measured from the picture */

/**
 * `film-blocking@2` (2026-11-19, MEASURED_REFERENCE §8cu). The planner no longer lays the furniture: each place's zones
 * are derived in code from the reading of its kept wide picture (`film-place-reading.ts`), and the planner chooses the
 * line, the views and each person's entry, path and exit among the furniture that picture shows. The answer is shaped
 * so the decoder can hold every element exactly as the reader does (#134's lesson: a decoder looser than the reader
 * burns the 35B's retries): the wide is its own field, so it is first and only once; each person of the film has one
 * entry, null when not in the scene, so nobody is named twice; each path has one entry per shot of the scene, null
 * where they do not move, so its shots are in order and in the scene. Code turns that back into the stored shape every
 * version-1 reader already reads.
 */
const V2_SCENE_KEYS = Object.freeze(["axis", "cameraSide", "wide", "views", "cast"] as const);
const V2_STORED_SCENE_KEYS = Object.freeze(["directorSceneId", "placeId", "locationId", "timeOfDay", "firstSlot", "slotCount", "reading", "zones", "unseen", "axis", "cameraSide", "setups", "cast"] as const);
const listed = (items: readonly string[]) => items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
const slotsOf = (run: Pick<FilmBlockingRun, "firstSlot" | "slotCount">) => Array.from({ length: run.slotCount }, (_, k) => run.firstSlot + k);
function record(value: unknown, path: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(path, "must be an object");
  return value as Record<string, unknown>;
}
function tuple(value: unknown, path: string, length: number, what: string): readonly unknown[] {
  const list = array(value, path, length);
  if (list.length !== length) fail(path, `must hold exactly ${length} entr${length === 1 ? "y" : "ies"}: ${what}`);
  return list;
}

/** The place a blocking scene is set in, as its picture shows it, or a refusal saying why the scene cannot be blocked. */
export interface FilmMeasuredPlace { readonly place: FilmPlanMaterial["places"][number]; readonly measure: FilmPlaceMeasureV1; readonly layout: FilmPlaceLayoutV1; readonly seen: readonly string[] }
function measuredPlace(run: FilmBlockingRun, context: FilmBlockingContext, path: string): FilmMeasuredPlace {
  const place = context.material.places.find((entry) => entry.id === run.placeId);
  if (!place) fail(path, `is set in ${run.placeId}, which is not an accepted place`);
  if (!place.furniture.length) fail(path, `is set in ${place.name}, whose design names no furniture to stand by; add furniture to the place first`);
  if (new Set(place.furniture).size !== place.furniture.length) fail(path, `is set in ${place.name}, whose furniture repeats a name`);
  const measure = context.readings?.[place.id];
  if (!measure) fail(path, `is set in ${place.name}, whose picture has not been read: the blocking waits for where things stand in it`);
  const problem = filmPlaceMeasureProblem(measure, place.furniture);
  if (problem) fail(path, `is set in ${place.name}, whose reading ${problem}`);
  const layout = filmPlaceLayout(measure.marks);
  if (!layout.zones.length) fail(path, `is set in ${place.name}, whose picture shows none of its furniture (${listed(place.furniture)}), so nobody can be placed there`);
  return { place, measure, layout, seen: layout.zones.map((zone) => zone.furniture) };
}
/** Each blocking scene's place, measured, in order; a refusal names the first that cannot be blocked. */
export function filmMeasuredPlaces(context: FilmBlockingContext): PlanningParse<FilmMeasuredPlace[]> {
  return guarded("The Film blocking", () => filmBlockingRuns(context.directorScenes, context.unit).map((run, at) => measuredPlace(run, context, `scenes[${at}]`)));
}
const sameSetup = (a: Pick<FilmBlockingSetupV1, "kind" | "from" | "toward" | "facetId">, b: Pick<FilmBlockingSetupV1, "kind" | "from" | "toward" | "facetId">) =>
  a.kind === b.kind && a.from === b.from && a.toward === b.toward && a.facetId === b.facetId;

function blockingSceneV2(raw: unknown, path: string, run: FilmBlockingRun, number: number, context: FilmBlockingContext): FilmSceneBlockingV2 {
  const { place, measure, layout, seen } = measuredPlace(run, context, path);
  const row = exact(raw, path, V2_SCENE_KEYS);
  const people = context.material.presence.people.map((person) => person.characterId), slots = slotsOf(run);
  const cast = tuple(row.cast, `${path}.cast`, people.length, "one per person of the film, in its order, null for one not in this scene").flatMap((value, at): FilmBlockingCastV1[] => {
    if (value === null) return [];
    /* Which way the view looks as they come and go (`film-blocking@3`): both or neither. */
    const views = !!value && typeof value === "object" && (Object.hasOwn(value, "entryView") || Object.hasOwn(value, "exitView"));
    const entry = exact(value, `${path}.cast[${at}]`, views ? ["characterId", "entry", "entryView", "path", "exit", "exitView"] : ["characterId", "entry", "path", "exit"]);
    const characterId = pick(entry.characterId, `${path}.cast[${at}].characterId`, [people[at]]);
    const steps = tuple(entry.path, `${path}.cast[${at}].path`, slots.length, "one per shot of the scene, in order, null where they do not move").flatMap((step, k) => {
      if (step === null) return [];
      const s = exact(step, `${path}.cast[${at}].path[${k}]`, ["slot", "zone"]);
      return [{ slot: pick(s.slot, `${path}.cast[${at}].path[${k}].slot`, [slots[k]]), zone: pick(s.zone, `${path}.cast[${at}].path[${k}].zone`, seen) }];
    });
    return [{ characterId, entry: pick(entry.entry, `${path}.cast[${at}].entry`, seen), path: steps, exit: pick(entry.exit, `${path}.cast[${at}].exit`, [null, ...seen]),
      ...(views ? { entryView: pick(entry.entryView, `${path}.cast[${at}].entryView`, [null, ...FILM_PASSAGE_VIEWS]), exitView: pick(entry.exitView, `${path}.cast[${at}].exitView`, [null, ...FILM_PASSAGE_VIEWS]) } : {}) }];
  });
  /* Either end of the line may be anyone of the film, as the decoder allows; one not in this scene is a report, never a refusal. */
  const ends = [...seen, ...people];
  if (ends.length < 2) fail(`${path}.axis`, `needs two things to run between, and ${place.name}'s picture shows only ${listed(seen)}`);
  const axis = exact(row.axis, `${path}.axis`, ["a", "b"]);
  const a = pick(axis.a, `${path}.axis.a`, ends), b = pick(axis.b, `${path}.axis.b`, ends);
  if (a === b) fail(`${path}.axis`, "needs two different ends");
  const facets = [null, ...place.facets.map((facet) => facet.id)];
  const wide = exact(row.wide, `${path}.wide`, ["toward", "facetId"]);
  const views = array(row.views, `${path}.views`, FILM_BLOCKING_SETUPS_MAX - 1).map((value, at) => {
    const view = exact(value, `${path}.views[${at}]`, ["kind", "from", "toward", "facetId"]);
    const kind = pick(view.kind, `${path}.views[${at}].kind`, ["side", "closer"] as const);
    const from = kind === "side" ? pick(view.from, `${path}.views[${at}].from`, ["left", "right"] as const) : pick(view.from, `${path}.views[${at}].from`, [null]);
    return { kind, from, toward: pick(view.toward, `${path}.views[${at}].toward`, seen), facetId: pick(view.facetId, `${path}.views[${at}].facetId`, facets) };
  });
  /* The same view named twice is one view: the decoder cannot hold a list to distinct entries, so the later copy is dropped before the ids are given. */
  const setups = [{ kind: "wide" as const, from: null, toward: pick(wide.toward, `${path}.wide.toward`, seen), facetId: pick(wide.facetId, `${path}.wide.facetId`, facets) }, ...views]
    .filter((setup, at, all) => all.findIndex((other) => sameSetup(other, setup)) === at)
    .map((setup, at): FilmBlockingSetupV1 => ({ id: `${number}${LETTERS[at]}`, ...setup }));
  return { directorSceneId: run.directorSceneId, placeId: run.placeId, locationId: place.locationId ?? null, timeOfDay: place.timeOfDay,
    firstSlot: run.firstSlot, slotCount: run.slotCount,
    reading: { sha256: measure.sha256, pictureSha256: measure.pictureSha256, marks: measure.marks.map(({ furniture, box }) => ({ furniture, box: box ? [box[0], box[1], box[2], box[3]] as const : null })) },
    zones: layout.zones, unseen: layout.unseen, axis: { a, b }, cameraSide: pick(row.cameraSide, `${path}.cameraSide`, FILM_CAMERA_SIDES), setups, cast };
}

/** The Director's version-2 answer, `{version:2, sceneId, scenes:[{axis, cameraSide, wide, views, cast}]}`, with code's fields filled in. */
export function compileFilmBlockingV2(answer: unknown, context: FilmBlockingContext): PlanningParse<FilmBlockingV2> {
  return guarded("The Film blocking", () => {
    const raw = exact(answer, "blocking", ["version", "sceneId", "scenes"]);
    if (raw.version !== 2) fail("version", "must be 2");
    if (raw.sceneId !== context.unit.sceneId) fail("sceneId", `must be ${JSON.stringify(context.unit.sceneId)}`);
    const runs = filmBlockingRuns(context.directorScenes, context.unit);
    if (!runs.length) fail("scenes", "has no timed shots to block");
    const scenes = array(raw.scenes, "scenes", runs.length);
    if (scenes.length !== runs.length) fail("scenes", `must block each of the ${runs.length} scene${runs.length === 1 ? "" : "s"} in order`);
    return { version: 2 as const, sceneId: context.unit.sceneId, scenes: scenes.map((value, at) => blockingSceneV2(value, `scenes[${at}]`, runs[at], at + 1, context)) };
  });
}

/**
 * THE ANSWER A STORED OR EDITED VERSION-2 BLOCKING WAS COMPILED FROM: what the planner owns, back in the answer's shape.
 * A person outside the film, a person named twice, a path step outside the scene's shots, or set-ups that do not open
 * on the one wide cannot be held by that shape, so they are refused here, never dropped.
 */
export function filmBlockingAnswerV2(value: unknown, context: FilmBlockingContext): PlanningParse<unknown> {
  return guarded("The Film blocking", () => {
    const raw = record(value, "blocking");
    const runs = filmBlockingRuns(context.directorScenes, context.unit), people = context.material.presence.people.map((person) => person.characterId);
    return { version: raw.version, sceneId: raw.sceneId, scenes: array(raw.scenes, "scenes", 64).map((sceneValue, at) => {
      const scene = record(sceneValue, `scenes[${at}]`), slots = runs[at] ? slotsOf(runs[at]) : [];
      const setups = array(scene.setups, `scenes[${at}].setups`, FILM_BLOCKING_SETUPS_MAX).map((setup, k) => record(setup, `scenes[${at}].setups[${k}]`));
      if (!setups.length || setups[0].kind !== "wide" || setups.slice(1).some((setup) => setup.kind === "wide"))
        fail(`scenes[${at}].setups`, "must start with the scene's one wide set-up, then any side or closer set-ups");
      const cast = array(scene.cast, `scenes[${at}].cast`, people.length).map((entry, k) => record(entry, `scenes[${at}].cast[${k}]`));
      for (const [k, entry] of cast.entries()) if (!people.includes(entry.characterId as string)) fail(`scenes[${at}].cast[${k}].characterId`, `names ${JSON.stringify(entry.characterId)}, who is not in the film's cast`);
      if (new Set(cast.map((entry) => entry.characterId)).size !== cast.length) fail(`scenes[${at}].cast`, "names a person twice");
      return { axis: scene.axis, cameraSide: scene.cameraSide, wide: { toward: setups[0].toward, facetId: setups[0].facetId },
        views: setups.slice(1).map(({ kind, from, toward, facetId }) => ({ kind, from, toward, facetId })),
        cast: people.map((characterId) => {
          const entry = cast.find((row) => row.characterId === characterId);
          if (!entry) return null;
          const steps = array(entry.path, `scenes[${at}].cast.${characterId}.path`, Math.max(slots.length, 0)).map((step, k) => record(step, `scenes[${at}].cast.${characterId}.path[${k}]`));
          for (const step of steps) if (!slots.includes(step.slot as number)) fail(`scenes[${at}].cast.${characterId}.path`, `names shot ${JSON.stringify(step.slot)}, which is not one of this scene's shots`);
          if (new Set(steps.map((step) => step.slot)).size !== steps.length) fail(`scenes[${at}].cast.${characterId}.path`, "must name each shot once, in order");
          /* `film-blocking@3`'s view of the entry and the exit, when this version carries it. */
          const views = Object.hasOwn(entry, "entryView") || Object.hasOwn(entry, "exitView") ? { entryView: entry.entryView, exitView: entry.exitView } : {};
          return { characterId, entry: entry.entry, ...views, path: slots.map((slot) => { const step = steps.find((row) => row.slot === slot); return step ? { slot, zone: step.zone } : null; }), exit: entry.exit };
        }) };
    }) };
  });
}

/**
 * A stored version-2 blocking, compiled again and held to its bytes: against the decision's readings when it has them
 * (a changed picture or furniture is then refused), else against the reading each scene carries (one place, one reading).
 */
export function parseFilmBlockingV2(value: unknown, context: FilmBlockingContext): PlanningParse<FilmBlockingV2> {
  return guarded("The recorded Film blocking", () => {
    const raw = exact(value, "blocking", ["version", "sceneId", "scenes"]);
    if (raw.version !== 2) fail("version", "must be 2");
    const scenes = array(raw.scenes, "scenes", 64).map((scene, at) => exact(scene, `scenes[${at}]`, V2_STORED_SCENE_KEYS));
    for (const [at, scene] of scenes.entries()) array(scene.setups, `scenes[${at}].setups`, FILM_BLOCKING_SETUPS_MAX).forEach((setup, k) => exact(setup, `scenes[${at}].setups[${k}]`, ["id", "kind", "from", "toward", "facetId"]));
    let readings = context.readings;
    if (!readings) {
      const carried: Record<string, FilmPlaceMeasureV1> = {};
      for (const [at, scene] of scenes.entries()) {
        if (typeof scene.placeId !== "string") fail(`scenes[${at}].placeId`, "must be a place id");
        if (carried[scene.placeId] && !same(carried[scene.placeId], scene.reading)) fail(`scenes[${at}].reading`, "differs from another scene's reading of the same place");
        carried[scene.placeId] = scene.reading as FilmPlaceMeasureV1;
      }
      readings = carried;
    }
    const answer = filmBlockingAnswerV2(value, context);
    if (!answer.ok) fail("blocking", answer.error.replace(/^The Film blocking: /, ""));
    const compiled = compileFilmBlockingV2(answer.value, { ...context, readings });
    if (!compiled.ok) fail("blocking", compiled.error.replace(/^The Film blocking: /, ""));
    if (!same(value, compiled.value)) fail("blocking", "changed a derived scene, place, slot, location, time of day, set-up id, reading or zone");
    return compiled.value;
  });
}

/** A stored blocking of either version, read by its own version's reader; version 1 reads exactly as it always has. */
export function parseFilmBlocking(value: unknown, context: FilmBlockingContext): PlanningParse<FilmBlocking> {
  const version = value && typeof value === "object" && !Array.isArray(value) ? (value as { version?: unknown }).version : undefined;
  return version === 2 ? parseFilmBlockingV2(value, context) : parseFilmBlockingV1(value, context);
}

/**
 * WHAT THE ARTIST SHOULD KNOW ABOUT A MEASURED BLOCKING, as reports that never ask for a retake: furniture a place's
 * picture does not show (nobody is placed there), a mark the reader boxed more than once (the first box is the one
 * used, §8cu), and a line that runs to a person who is not in that scene (it holds no view to a side). One block: a
 * person seen again at a later place who has no exit from this one (BLOCK-EXIT).
 */
export function filmBlockingV2Findings(blocking: FilmBlockingV2, material: Pick<FilmPlanMaterial, "places">, ambiguous: Readonly<Record<string, readonly string[]>> = {}): PlanningFinding[] {
  const findings: PlanningFinding[] = [], told = new Set<string>();
  const name = (placeId: string) => material.places.find((place) => place.id === placeId)?.name ?? placeId;
  blocking.scenes.forEach((scene, at) => {
    if (!told.has(scene.placeId)) {
      told.add(scene.placeId);
      if (scene.unseen.length) findings.push({ code: "BLOCK-UNSEEN", severity: "report", path: `scenes[${at}].unseen`, match: scene.unseen[0],
        message: `${name(scene.placeId)}'s picture does not show ${listed(scene.unseen.map((thing) => `the ${thing}`))}, so nobody is placed there. To use ${scene.unseen.length === 1 ? "it" : "them"}, draw the picture again with ${scene.unseen.length === 1 ? "it" : "them"} in view, or take ${scene.unseen.length === 1 ? "it" : "them"} out of the place's furniture.` });
      for (const thing of ambiguous[scene.placeId] ?? []) findings.push({ code: "BLOCK-AMBIGUOUS", severity: "report", path: `scenes[${at}].reading`, match: thing,
        message: `In ${name(scene.placeId)}'s picture the reader boxed the ${thing} more than once; the blocking stands it where the reader's first box put it. Check the picture.` });
    }
    /* A PERSON WHO IS SEEN AGAIN ELSEWHERE LEAVES HERE (Four Seasons take 3, 2026-11-20: every place of a four-season
       walk came back with no exit, so the walk had no way out of any place, and film-shots@10's "a scene ends on its
       people leaving by their exit" had nothing to end on). */
    for (const row of scene.cast) {
      if (row.exit !== null) continue;
      const later = blocking.scenes.slice(at + 1).find((other) => other.placeId !== scene.placeId && other.cast.some((person) => person.characterId === row.characterId));
      if (later) findings.push({ code: "BLOCK-EXIT", severity: "block", path: `scenes[${at}].cast`, match: row.characterId,
        message: `In ${name(scene.placeId)}, someone who is seen again later at ${name(later.placeId)} has no exit. Give them the furniture they leave ${name(scene.placeId)} by, so the scene can end on them leaving.` });
    }
    const present = new Set(scene.cast.map((row) => row.characterId)), furniture = new Set(scene.zones.map((zone) => zone.furniture));
    for (const end of [scene.axis.a, scene.axis.b]) if (!furniture.has(end) && !present.has(end)) findings.push({ code: "BLOCK-LINE-ABSENT", severity: "report", path: `scenes[${at}].axis`, match: end,
      message: `Scene ${at + 1}'s line runs to a person who is not in that scene, so it keeps no view to one side. Run it between two pieces of furniture, or to someone in the scene.` });
  });
  return findings;
}

/* ------------------------------------------------------------------ the shot's continuity */

/** A version-2 answer's picture fields: the rest of the picture is derived from its continuity. */
export const FILM_V2_VISUAL_KEYS = Object.freeze(["frame", "head", "gazeTarget", "action", "props", "words", "motion", "lane"] as const);
export const FILM_V2_MOTION_KEYS = Object.freeze(["subject", "envStems", "move"] as const);

function castState(value: unknown, path: string, zones: readonly string[], faces: readonly string[], props: readonly string[], looks: readonly string[]): FilmCastStateV1 {
  const row = exact(value, path, ["zone", "facing", "holding", "eyeline"]);
  return { zone: pick(row.zone, `${path}.zone`, zones), facing: pick(row.facing, `${path}.facing`, [null, ...faces]),
    holding: pick(row.holding, `${path}.holding`, [null, ...props]), eyeline: pick(row.eyeline, `${path}.eyeline`, [null, ...looks]) };
}

/**
 * A shot's continuity, held to its scene's blocking: a set-up of that scene, zones of its place, people of the film's
 * cast (whether the scene's blocking has them is a FINDING, so a retake can fix the shot or the artist the blocking),
 * props allowed in its place. Ids and enums only.
 */
export function readFilmShotContinuity(value: unknown, path: string, scene: FilmSceneBlockingV1, material: Pick<FilmPlanMaterial, "presence" | "props">): FilmShotContinuityV1 {
  const row = exact(value, path, ["purpose", "cut", "setupId", "cast"]);
  const zones = scene.zones.map((zone) => zone.furniture);
  const people = material.presence.people.map((person) => person.characterId);
  const props = material.props.props.filter((prop) => prop.allowedPlaceIds.includes(scene.placeId)).map((prop) => prop.id);
  const setupId = pick(row.setupId, `${path}.setupId`, scene.setups.map((setup) => setup.id));
  const cast = array(row.cast, `${path}.cast`, people.length).map((value, at): FilmShotCastV1 => {
    const entry = exact(value, `${path}.cast[${at}]`, ["characterId", "inFrame", "start", "end"]);
    const characterId = pick(entry.characterId, `${path}.cast[${at}].characterId`, people);
    if (typeof entry.inFrame !== "boolean") fail(`${path}.cast[${at}].inFrame`, "must be true or false");
    const others = people.filter((id) => id !== characterId);
    return { characterId, inFrame: entry.inFrame,
      start: castState(entry.start, `${path}.cast[${at}].start`, zones, [...zones, ...others], props, [...zones, ...others, ...props]),
      end: castState(entry.end, `${path}.cast[${at}].end`, zones, [...zones, ...others], props, [...zones, ...others, ...props]) };
  });
  if (new Set(cast.map((entry) => entry.characterId)).size !== cast.length) fail(`${path}.cast`, "names a person twice");
  return { purpose: pick(row.purpose, `${path}.purpose`, FILM_SHOT_PURPOSES), cut: pick(row.cut, `${path}.cut`, FILM_SHOT_CUTS), setupId, cast };
}

/** The wardrobe view the frame shows of a person: the whole figure in a wide, the upper body otherwise. */
function wardrobeOf(frame: unknown): "upper" | "full" {
  const row = frame && typeof frame === "object" ? frame as Record<string, unknown> : {};
  return (row.kind === "size" && row.size === "wide") || (row.kind === "open" && (row.distance === "wide" || row.distance === "extreme-wide")) ? "full" : "upper";
}

/**
 * THE PICTURE A VERSION-2 SHOT IS COMPOSED FROM: the answer's own fields (frame, head, gaze, action, props, words, the
 * motion lines and the move) with code's (the slot's place, the set-up's part of it, who is in frame, the screen side
 * and the camera's destination). The result is read by the same picture reader as every version-1 shot.
 */
export function filmShotVisualFromContinuity(answer: unknown, path: string, continuity: FilmShotContinuityV1, scene: FilmSceneBlockingV1, material: Pick<FilmPlanMaterial, "props" | "castPolicy">, placeId: string): FilmVisualSpecV1 {
  const visual = exact(answer, path, FILM_V2_VISUAL_KEYS);
  const motion = exact(visual.motion, `${path}.motion`, FILM_V2_MOTION_KEYS);
  const setup = scene.setups.find((row) => row.id === continuity.setupId)!;
  const inFrame = continuity.cast.filter((row) => row.inFrame);
  const limit = CAST_POLICY_LIMIT[material.castPolicy.policy];
  if (inFrame.length > Math.max(limit, 0) || inFrame.length > 2)
    fail(`${path.replace(/visual$/, "continuity")}.cast`, `has ${inFrame.length} people in frame; this film's ${material.castPolicy.policy} cast policy allows ${Math.min(limit, 2)} per shot`);
  const wardrobe = wardrobeOf(visual.frame);
  const presence = inFrame.length === 0 ? { kind: "none" as const }
    : inFrame.length === 1 ? { kind: "cast" as const, characterId: inFrame[0].characterId, wardrobe }
    : { kind: "ensemble" as const, members: inFrame.map((row) => ({ characterId: row.characterId, wardrobe })) };
  const props = Array.isArray(visual.props) ? visual.props.filter((id): id is string => typeof id === "string") : [];
  return { placeId, facetId: setup.facetId, presence, frame: visual.frame, placement: continuityPlacement(continuity, scene), head: visual.head, gazeTarget: visual.gazeTarget,
    action: visual.action, props: visual.props, words: visual.words,
    motion: { subject: motion.subject, envStems: motion.envStems, move: motion.move, destination: continuityDestination(continuity, scene, material.props.props, props) },
    lane: visual.lane } as unknown as FilmVisualSpecV1;
}

/**
 * The answer a stored version-2 shot's picture was derived from: its own fields, without code's. Anything else the stored
 * picture held is dropped here, so the reader's byte comparison refuses it.
 */
export function filmShotVisualAnswer(visual: unknown): Record<string, unknown> {
  const row = visual && typeof visual === "object" && !Array.isArray(visual) ? visual as Record<string, unknown> : {};
  const motion = row.motion && typeof row.motion === "object" && !Array.isArray(row.motion) ? row.motion as Record<string, unknown> : {};
  return { frame: row.frame, head: row.head, gazeTarget: row.gazeTarget, action: row.action, props: row.props, words: row.words,
    motion: { subject: motion.subject, envStems: motion.envStems, move: motion.move }, lane: row.lane };
}

/** The blocking scene a slot is planned in, or a refusal naming the slot. */
export function blockingSceneForSlot(blocking: Pick<FilmBlockingV1, "scenes">, slot: number): FilmSceneBlockingV1 {
  const scene = blockingSceneOfSlot(blocking, slot);
  if (!scene) fail(`shots[${slot}]`, "is in no scene of the blocking");
  return scene;
}

/* ------------------------------------------------------------------ what the shot planner is told */

/** For each set-up, the third of the frame each zone falls in (computed), so the planner chooses a set-up that sees its people. */
export function filmSetupSightlines(blocking: Pick<FilmBlockingV1, "scenes">): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  for (const scene of blocking.scenes) for (const setup of scene.setups) {
    out[setup.id] = Object.fromEntries(scene.zones.map((zone) => [zone.furniture, screenSide(zone.furniture, setup, scene)]));
  }
  return out;
}

/* ------------------------------------------------------------------ generation shape */

/**
 * DECODER SHAPE FOR A VERSION-2 BLOCKING ANSWER, EXACTLY AS STRICT AS ITS READER, ELEMENT BY ELEMENT
 * (`compileFilmBlockingV2`): each scene a tuple entry for its own place; an axis from ordered pairs of two different
 * ends among the furniture its picture shows and the film's people; the wide's target and facet; at most five more
 * views, a side view from a wall and a closer view from none; one cast entry per person of the film (null, or that
 * person); one path entry per shot of the scene (null, or that shot and a shown piece of furniture). Nothing the
 * picture does not show is offered anywhere. A place that cannot be blocked (no reading, nothing shown, nothing for the
 * line to run between) throws the reader's own refusal: no answer to it could be read.
 *
 * History: `film-blocking@1`'s decoder (#134, 2026-11-19) first pooled every place's furniture and slots in one shared
 * item shape, and the first live 35B run spent three attempts and three repairs on refusals the decoder had allowed;
 * it became one exact shape per scene, still looser than its reader on the path's order, the wide first and one person
 * once. Version 2 shapes the answer so the decoder holds those too, and the version-1 decoder is retired with its pass.
 */
export function filmBlockingGenerationSchemaV2(context: FilmBlockingContext): Readonly<Record<string, unknown>> {
  const runs = filmBlockingRuns(context.directorScenes, context.unit);
  const measured = filmMeasuredPlaces(context);
  if (!measured.ok) throw new Error(measured.error);
  const people = context.material.presence.people.map((person) => person.characterId);
  const object = (properties: Record<string, unknown>) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });
  const values = (entries: readonly (string | number | null)[]) => ({ enum: entries });
  const nullOr = (schema: Record<string, unknown>) => ({ anyOf: [{ type: "null" }, schema] });
  const scene = (run: FilmBlockingRun, at: number) => {
    const { place, seen } = measured.value[at], slots = slotsOf(run), facets = [null, ...place.facets.map((facet) => facet.id)];
    const ends = [...seen, ...people];
    if (ends.length < 2) throw new Error(`The Film blocking: scenes[${at}].axis needs two things to run between, and ${place.name}'s picture shows only ${listed(seen)}`);
    const pairs = ends.flatMap((a) => ends.filter((b) => b !== a).map((b) => object({ a: { const: a }, b: { const: b } })));
    const view = { anyOf: [
      object({ kind: values(["side"]), from: values(["left", "right"]), toward: values(seen), facetId: values(facets) }),
      object({ kind: values(["closer"]), from: values([null]), toward: values(seen), facetId: values(facets) }),
    ] };
    /* `film-blocking@3`: which way the view looks as they come in and go out, asked of every person of a new answer. */
    const views = context.entryExitViews === true;
    const person = (characterId: string) => nullOr(object({ characterId: values([characterId]), entry: values(seen), ...(views ? { entryView: values([null, ...FILM_PASSAGE_VIEWS]) } : {}),
      path: { type: "array", prefixItems: slots.map((slot) => nullOr(object({ slot: values([slot]), zone: values(seen) }))) }, exit: values([null, ...seen]),
      ...(views ? { exitView: values([null, ...FILM_PASSAGE_VIEWS]) } : {}) }));
    return object({
      axis: { anyOf: pairs },
      cameraSide: values(FILM_CAMERA_SIDES),
      wide: object({ toward: values(seen), facetId: values(facets) }),
      views: { type: "array", maxItems: FILM_BLOCKING_SETUPS_MAX - 1, items: view },
      cast: { type: "array", prefixItems: people.map(person) },
    });
  };
  return object({ version: values([2]), sceneId: values([context.unit.sceneId]), scenes: { type: "array", prefixItems: runs.map(scene) } });
}

/** Decoder shape for a version-2 shot list's continuity block. */
export function filmContinuityGenerationSchema(blocking: Pick<FilmBlockingV1, "scenes">, material: Pick<FilmPlanMaterial, "presence" | "props">): Readonly<Record<string, unknown>> {
  const object = (properties: Record<string, unknown>) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });
  const values = (entries: readonly (string | number | null | boolean)[]) => ({ enum: entries });
  const zones = [...new Set(blocking.scenes.flatMap((scene) => scene.zones.map((zone) => zone.furniture)))];
  const people = material.presence.people.map((person) => person.characterId);
  const placeIds = new Set(blocking.scenes.map((scene) => scene.placeId));
  const props = material.props.props.filter((prop) => prop.allowedPlaceIds.some((id) => placeIds.has(id))).map((prop) => prop.id);
  const state = () => object({ zone: values(zones), facing: values([null, ...zones, ...people]), holding: values([null, ...props]), eyeline: values([null, ...zones, ...people, ...props]) });
  return object({ purpose: values(FILM_SHOT_PURPOSES), cut: values(FILM_SHOT_CUTS), setupId: values(blocking.scenes.flatMap((scene) => scene.setups.map((setup) => setup.id))),
    cast: { type: "array", maxItems: people.length, items: object({ characterId: values(people.length ? people : [null]), inFrame: { type: "boolean" }, start: state(), end: state() }) } });
}

export type { FilmBlocking, FilmBlockingV1, FilmBlockingV2, FilmSceneBlockingV1, FilmSceneBlockingV2, FilmShotContinuityV1 } from "./film-continuity";
