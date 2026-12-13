import { FILM_FIX_NOTE_HEAD, withoutPlannerIds } from "./film-fix-note";
import { parseFilmVisualSpecV1, filmVisualCastIds, filmVisualCastPolicyError, parseFilmCastPolicySource, filmCastPolicySourceSha256, type FilmVisualSpecV1, type FilmCastPolicySourceV1 } from "./film-visual";
import { LTX25_MAX_SECONDS } from "@/lib/comfy/ltx-timing";
import { FILM_CLIP_LEAD_SECONDS, FILM_MAX_SHOT_SECONDS, FILM_MIN_SHOT_SECONDS, FILM_MIN_TAKE_SECONDS, STORYBOARD_MIN_HOLD_SECONDS, filmMaxShotFrames, filmMinTakeFrames } from "@/lib/projects/storyboard-board-types";
import { filmDirectorSceneId, isFilmDirectorSceneId } from "@/lib/projects/film-board-types";
import { planningReader as read, parseShotVisualSpecV1, type PlanningParse, type ShotVisualSpecV1, type PresenceV1 } from "./director-types";
import { parseFilmClockSource, parseFilmNotes, filmClockSourceSha256, filmSpanText } from "./film-sources";
import { filmSecondsToFrames, validateFilmFramePartition, filmFrameBoundaries, type FilmFrameConversion } from "./film-timing";
import { planningJsonValue, planningSha } from "./staleness";
import type { JsonValue } from "@/lib/receipts/types";
import type { FilmClockSourceV1, FilmNotesV1, FilmDialogueLineV1 } from "./film-types";
import type { FilmPitchV1 } from "./film-look-types";
import type { FilmDesignStyleV1, FilmPlaceV1, FilmPropsV1 } from "./film-design";
import { blockingSceneForSlot, filmShotVisualAnswer, filmShotVisualFromContinuity, parseFilmBlocking, readFilmShotContinuity } from "./film-blocking";
import type { FilmBlocking, FilmShotContinuityV1 } from "./film-continuity";

export interface FilmPlanMaterial {
  readonly notes: FilmNotesV1; readonly castPolicy: FilmCastPolicySourceV1; readonly clock: FilmClockSourceV1; readonly pitch: FilmPitchV1;
  readonly style: FilmDesignStyleV1; readonly presence: PresenceV1; readonly places: readonly FilmPlaceV1[]; readonly props: FilmPropsV1;
}
export interface FilmPlanIdentity { readonly sourceSha256: string; readonly clockSha256: string; readonly castPolicySha256: string }
export type FilmSceneTiming =
  | { readonly origin: "declared"; readonly conversion: FilmFrameConversion }
  | { readonly origin: "proposed"; readonly durationFrames: number; readonly reason: string }
  | { readonly origin: "unresolved"; readonly reason: string };
export interface FilmPlanSlotV1 {
  readonly slot: number; readonly startFrame: number; readonly durationFrames: number;
  readonly placeId: string; readonly intention: string;
}
/**
 * THE SCENES THE DIRECTOR SETS UP INSIDE A STORY UNIT (owner, 2026-11-17: "it should be setting up scenes and then
 * shots... scenes might have different locations, which should have different angles, looks"). A story written as one
 * continuous unit (no scene headings, so one source scene) is divided by the planner into consecutive scenes wherever
 * the place, time or dramatic purpose changes, each with a title and intention, then its shots. A grouping of the
 * source scene's slots in order; it moves no source text, dialogue or timing. Plans recorded before it have none.
 *
 * V2 SEQUENCES (spec §9.4, P1) store each scene's `id`, minted when the Director's proposal is compiled
 * (`filmDirectorSceneId`: the unit and the scene's place in it) and carried unchanged by every later reader and edit, so a
 * scene keeps its identity wherever an edit moves it. A timing recorded before stores none; `filmDirectorScenes` reads
 * the same id from it by the same rule, and its recorded bytes and hash never change. Within one unit every scene carries
 * its id or none does, and no two scenes of a timing share one.
 */
export interface FilmPlanSequenceV1 {
  /** v2: the scene's stored identity. Absent on a timing recorded before scene ids. */
  readonly id?: string;
  readonly title: string; readonly intention: string; readonly firstSlot: number; readonly slotCount: number;
}
export interface FilmPlannedSceneV1 extends FilmPlanIdentity {
  readonly sceneId: string; readonly sceneNumber: number; readonly startFrame: number | null;
  readonly durationFrames: number | null; readonly timing: FilmSceneTiming;
  readonly intention: string; readonly slots: readonly FilmPlanSlotV1[];
  readonly sequences?: readonly FilmPlanSequenceV1[];
}
export interface FilmScenePlanV1 extends FilmPlanIdentity {
  readonly version: 1; readonly clock: FilmClockSourceV1; readonly castPolicy: FilmCastPolicySourceV1;
  readonly target: FilmFrameConversion | null; readonly totalFrames: number | null;
  readonly status: "ready" | "unresolved" | "conflict"; readonly conflicts: readonly string[];
  readonly scenes: readonly FilmPlannedSceneV1[];
}
/** A script assignment is not audio, a Voice Library reference, or a measured speaking interval. */
export interface FilmPlannedDialogueV1 {
  readonly status: "unvoiced"; readonly line: FilmDialogueLineV1;
  readonly speakerBinding: { readonly origin: "unresolved"; readonly characterId: null }
    | { readonly origin: "artist"; readonly characterId: string };
}
export interface FilmPlannedShotV1 extends FilmPlanIdentity {
  readonly id: string; readonly sceneId: string; readonly slot: number; readonly title: string;
  readonly startFrame: number; readonly durationFrames: number;
  readonly visual: FilmVisualSpecV1;
  /** Each accepted line has exactly one owner in source order. Coverage is a reference, never another utterance. */
  readonly dialogue: readonly FilmPlannedDialogueV1[]; readonly coverageLineIds: readonly string[];
  /** Version 2 only: the shot's purpose, cut, set-up and each person's opening and closing state. Planning only. */
  readonly continuity?: FilmShotContinuityV1;
}
/**
 * A SHOT KEEPS ITS ID WHEREVER THE ARTIST MOVES IT (spec P2, plan drafts). A shot's id was always derived from its story
 * unit and its slot (`film-shot-<sha of identity, unit, slot>`), so moving a shot gave it another shot's id, and with the
 * id its sketch seed and its chosen wordings (the composer keys both on it): a reorder would have re-worded every shot
 * it moved. A shot list the artist rearranges therefore STORES its shots' ids (`shotIds: "stored"`): each shot carries
 * the id it had, a copied shot a freshly minted one, and every reader carries them unchanged. The Director's own shot
 * lists, and every list recorded before, store none and derive them exactly as before, byte for byte.
 */
/**
 * VERSION 2: A SHOT LIST PLANNED FROM ITS SCENE'S BLOCKING (2026-11-19, P1 of the Film as a narrative). Each shot carries
 * its continuity (ids and enums: purpose, cut, set-up, each person's opening and closing state), and code derives from it
 * the picture fields the planner no longer chooses: the placement (the computed screen side), the presence (who is in
 * frame), the part of the place (the set-up's) and the camera's destination. The list carries the blocking it was
 * planned from, whole, with its hash (`blockingSha256`), so every reader re-derives those fields exactly without a
 * second lookup; the blocking is also a recorded input of the stage, so a changed blocking puts the list out of date.
 * Version 1 lists read, compose and project byte for byte as before.
 */
export interface FilmShotPlanV1 extends FilmPlanIdentity {
  readonly version: 1 | 2; readonly scenePlanSha256: string; readonly sceneId: string;
  readonly fps: number; readonly startFrame: number; readonly durationFrames: number;
  /** Present only on a shot list whose shots' ids are stored rather than derived from their slots. */
  readonly shotIds?: "stored";
  /** Version 2 only. */
  readonly blockingSha256?: string;
  readonly blocking?: FilmBlocking;
  readonly shots: readonly FilmPlannedShotV1[];
}
const FILM_SHOT_ID = /^film-shot-[a-f0-9]{64}$/;
function guarded<T>(label: string, body: () => T): PlanningParse<T> {
  try { return { ok: true, value: body() }; } catch (error) { return { ok: false, error: `${label}: ${error instanceof Error ? error.message : "invalid declaration"}` }; }
}
function fail(path: string, message: string): never { return read.fail(path, message); }
function object(value: unknown, path: string, keys: readonly string[]): Record<string, unknown> {
  const row = read.object(value, path);
  const missing = keys.filter((key) => !Object.hasOwn(row, key));
  const unsupported = Object.keys(row).filter((key) => !keys.includes(key));
  if (missing.length || unsupported.length) fail(path, [
    ...(missing.length ? [`is missing required fields ${JSON.stringify(missing)}`] : []),
    ...(unsupported.length ? [`has unsupported fields ${JSON.stringify(unsupported)}`] : []),
  ].join("; "));
  return row;
}
function dense(value: unknown, path: string, max = 512): readonly unknown[] {
  if (!Array.isArray(value) || value.length > max) return fail(path, "is not a bounded array");
  for (let at = 0; at < value.length; at++) if (!Object.hasOwn(value, at)) fail(path, "has a missing entry");
  return value;
}
function integer(value: unknown, path: string, min = 0): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min) return fail(path, "must be a safe integer in range");
  return value;
}
function sha(value: unknown, path: string): string {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) return fail(path, "must be a SHA-256"); return value;
}
function string(value: unknown, path: string): string { return read.text(value, path, { max: 8000 }); }
function jsonEqual(a: unknown, b: unknown): boolean { return planningSha(planningJsonValue(a)) === planningSha(planningJsonValue(b)); }
function frozen<T>(value: T): T {
  if (value && typeof value === "object") { for (const child of Object.values(value)) frozen(child); Object.freeze(value); } return value;
}
function identity(notes: FilmNotesV1, clock: FilmClockSourceV1, castPolicy: FilmCastPolicySourceV1): FilmPlanIdentity { return { sourceSha256: notes.sourceSha256, clockSha256: filmClockSourceSha256(clock), castPolicySha256: filmCastPolicySourceSha256(castPolicy) }; }
/**
 * Take limits at the recorded project clock: the shortest hold and the longest take the rig renders
 * (`LTX25_MAX_SECONDS`, 20 s: the Spark drew one at 1920x1088 with sound, 481 frames, MEASURED_REFERENCE §8dw), a
 * technical ceiling. Every stored timing is read against these; a new Director proposal and an artist's draft are held to
 * `filmDirectorTakeFrameBounds`: 5 to 19 s on screen, a 5.6 to 19.6 s take with its 0.6 s still start.
 * Floor the upper decimal exactly, without changing a supplied hold.
 */
export function filmTakeFrameBounds(fps: number): { readonly minFrames: number; readonly maxFrames: number } {
  parseFilmClockSource({ version: 1, fps, targetDurationSeconds: null });
  const [whole, fraction = ""] = String(LTX25_MAX_SECONDS).split(".");
  const maxFrames = Number(BigInt(whole + fraction) * BigInt(fps) / (BigInt(10) ** BigInt(fraction.length)));
  return { minFrames: STORYBOARD_MIN_HOLD_SECONDS * fps, maxFrames };
}
/**
 * THE LONGEST TAKE OF A PERSON CROSSING THE FRAME OR LEAVING IT (MEASURED_REFERENCE §8cr, 2026-11-19). A 3:00 film timed
 * as twelve 15 s takes lost its one walking woman out of frame in seven of twelve clips: four by 5 s, the next at 8 s,
 * leaving up to 12 s of empty place. A walk across, an arrival or an exit is cut while it is still in frame, at most 6 s.
 * Until `film-scenes@5` this held EVERY Director shot, so a 45 s scene came back as eight equal 5.6 s shots (owner,
 * 2026-12-06: "all the shots are 5.6 ... we should have some ranges here"); the five that kept her in §8cr were holds and
 * walks along the lens with the camera, which may now run long. The words alone say which a shot is, so no check reads it.
 */
export const FILM_DIRECTOR_TAKE_SECONDS = 6;
/**
 * The Director's shot limits (`film-scenes@7`): 5 to 19 s on screen, its clip 0.6 s longer for the still start, so a 5.6
 * to 19.6 s take (owner, 2026-12-06: "NO SHOTS should ever be below 5.6 seconds"; "we add .6 seconds to any shot"),
 * under the technical take (`filmTakeFrameBounds`). How long each shot holds within them
 * is the action's: the prompt asks for a crossing at most `FILM_DIRECTOR_TAKE_SECONDS`, a hold longer, and
 * `directorVariety` refuses a scene whose shots all come back one length.
 */
export function filmDirectorTakeFrameBounds(fps: number): { readonly minFrames: number; readonly maxFrames: number } {
  return { minFrames: filmMinTakeFrames(fps), maxFrames: filmMaxShotFrames(fps) };
}
function conversion(value: unknown, fps: number): FilmFrameConversion {
  const raw = read.object(value, "conversion"), result = filmSecondsToFrames(raw.decimalSeconds as string, fps);
  if (!jsonEqual(raw, result)) fail("conversion", "does not match the exact single-rounding result"); return result;
}
function sceneTiming(value: unknown, fps: number): FilmSceneTiming {
  const row = read.object(value, "timing");
  if (row.origin === "declared") { object(row, "timing", ["origin", "conversion"]); return { origin: "declared", conversion: conversion(row.conversion, fps) }; }
  if (row.origin === "proposed") { object(row, "timing", ["origin", "durationFrames", "reason"]); return { origin: "proposed", durationFrames: integer(row.durationFrames, "timing.durationFrames", 1), reason: string(row.reason, "timing.reason") }; }
  object(row, "timing", ["origin", "reason"]); if (row.origin !== "unresolved") fail("timing.origin", "is unknown");
  return { origin: "unresolved", reason: string(row.reason, "timing.reason") };
}
type SequenceRow = { readonly id?: string; readonly title: string; readonly intention: string; readonly slotCount: number };
/** Consecutive scenes covering every slot of their source scene exactly once, in order. */
function sequenceRows(rows: readonly SequenceRow[] | undefined, slotTotal: number): FilmPlanSequenceV1[] | undefined {
  if (rows === undefined) return undefined;
  if (rows.length > 32) fail("sequences", "must set up at most 32 scenes");
  if (!rows.length) { if (slotTotal) fail("sequences", "must set up the scenes its shots belong to"); return []; }
  const stored = rows.filter((row) => row.id !== undefined).length;
  if (stored && stored !== rows.length) fail("sequences", "must all carry their scene ids, or none (a timing recorded before scene ids)");
  let first = 0;
  const out = rows.map((row) => {
    if (!Number.isSafeInteger(row.slotCount) || row.slotCount < 1) fail("sequences", "each scene needs at least one shot");
    if (row.id !== undefined && !isFilmDirectorSceneId(row.id)) fail("sequence.id", "is not a scene id");
    const sequence = { ...(row.id !== undefined ? { id: row.id } : {}), title: row.title, intention: row.intention, firstSlot: first, slotCount: row.slotCount };
    first += row.slotCount; return sequence;
  });
  if (first !== slotTotal) fail("sequences", "must cover every shot of the source scene exactly once, in order");
  return out;
}
/**
 * ONE OF THE DIRECTOR'S SCENES, read from a scene timing of either version (spec §9.4, P1): its id (stored on a v2
 * sequence, else derived by `filmDirectorSceneId` from its unit and its place there), the story unit it divides, and its
 * run of that unit's slots. A unit the Director never divided is one scene; a unit with no shots yet has none.
 */
export interface FilmDirectorSceneV1 {
  readonly id: string;
  /** The id is stored in the timing (v2), not derived from an earlier one. */
  readonly recorded: boolean;
  readonly unitSceneId: string; readonly unitNumber: number;
  /** Its place in the film, counted across every story unit from 1. */
  readonly number: number;
  readonly title: string | null; readonly intention: string;
  readonly firstSlot: number; readonly slotCount: number;
}
type DirectorSceneSource = { readonly scenes: readonly Pick<FilmPlannedSceneV1, "sceneId" | "sceneNumber" | "intention" | "slots" | "sequences">[] };
export function filmDirectorScenes(plan: DirectorSceneSource): readonly FilmDirectorSceneV1[] {
  const out: FilmDirectorSceneV1[] = [];
  for (const unit of plan.scenes) {
    const rows: readonly (Omit<FilmPlanSequenceV1, "title"> & { readonly title: string | null })[] = unit.sequences
      ?? (unit.slots.length ? [{ title: null, intention: unit.intention, firstSlot: 0, slotCount: unit.slots.length }] : []);
    rows.forEach((row, index) => out.push({ id: row.id ?? filmDirectorSceneId(unit.sceneId, index + 1), recorded: row.id !== undefined,
      unitSceneId: unit.sceneId, unitNumber: unit.sceneNumber, number: out.length + 1, title: row.title, intention: row.intention,
      firstSlot: row.firstSlot, slotCount: row.slotCount }));
  }
  return out;
}
/** The Director's scene a unit's slot sits in, or null when the timing holds no such slot. */
export function filmDirectorSceneOf(plan: DirectorSceneSource, unitSceneId: string, slot: number): FilmDirectorSceneV1 | null {
  return filmDirectorScenes(plan).find((scene) => scene.unitSceneId === unitSceneId && slot >= scene.firstSlot && slot < scene.firstSlot + scene.slotCount) ?? null;
}
function sequenceText(value: unknown, path: string, max: number): string {
  const text = string(value, path); if (!text.trim() || text.length > max) fail(path, `must be 1-${max} characters`); return text;
}
function sceneIdText(value: unknown, path: string): string {
  if (!isFilmDirectorSceneId(value)) fail(path, "is not a scene id"); return value;
}
/**
 * A SCENE'S SHOTS ARE NOT ONE LENGTH (owner, 2026-12-06: eight 5.6 s shots in every 45 s scene). Four or more shots that
 * all hold within one second of each other are refused, with what each kind of shot may hold. Only `compileFilmScenePlan`
 * asks this: an artist's partition and every stored timing are read against the technical limits alone, as before.
 */
function directorVariety(slots: readonly { readonly durationFrames: number }[], fps: number, at: number): void {
  if (slots.length < 4) return;
  const lengths = slots.map((slot) => slot.durationFrames), low = Math.min(...lengths), high = Math.max(...lengths);
  if (high - low >= fps) return;
  const seconds = (frames: number) => Number((frames / fps).toFixed(2));
  fail(`scenes[${at}]`, `gives all ${slots.length} of its shots about one length (${low} to ${high} frames, ${seconds(low)} to ${seconds(high)} s at ${fps} fps). Give each shot the length its action needs: a person crossing the frame, arriving or leaving at most ${FILM_DIRECTOR_TAKE_SECONDS * fps} frames, cut while still in frame; a hold on the place, or on someone standing, sitting, looking, or walking toward or away from the camera, longer, up to ${filmMaxShotFrames(fps)} frames.`);
}
/**
 * NO SHOT UNDER 5.6 SECONDS, WITH ITS STILL START (owner, 2026-12-06). A shot plays 5 to 19 s on screen; its clip is
 * rendered 0.6 s longer for the still moment before motion, which the cut skips: a 5.6 to 19.6 s take. A Director's
 * proposal with a shot outside that is refused with which shots and the bounds in frames; only `compileFilmScenePlan`
 * asks, so a stored timing still reads.
 */
function directorFloor(slots: readonly { readonly durationFrames: number }[], fps: number, at: number): void {
  const min = filmMinTakeFrames(fps), max = filmMaxShotFrames(fps);
  const long = slots.map((slot, index) => ({ index, frames: slot.durationFrames })).filter((slot) => slot.frames > max);
  if (long.length) fail(`scenes[${at}]`, `holds ${long.map((slot) => `shot ${slot.index + 1} ${slot.frames} frames`).join(", ")}: no shot plays longer than ${FILM_MAX_SHOT_SECONDS} s, ${max} frames at ${fps} fps (its clip is rendered ${FILM_CLIP_LEAD_SECONDS} s longer, under the model's 20 s). Shorten ${long.length === 1 ? "it" : "them"}, or give the scene more shots.`);
  /* A scene the story itself makes shorter than one shot is that one shot, as long as the scene: nothing shorter fits. */
  if (slots.length === 1) return;
  const short = slots.map((slot, index) => ({ index, frames: slot.durationFrames })).filter((slot) => slot.frames < min);
  if (!short.length) return;
  fail(`scenes[${at}]`, `holds ${short.map((slot) => `shot ${slot.index + 1} ${slot.frames} frames`).join(", ")}: no shot plays shorter than ${FILM_MIN_SHOT_SECONDS} s, ${min} frames at ${fps} fps (a ${FILM_MIN_TAKE_SECONDS} s take with its still start). Lengthen ${short.length === 1 ? "it" : "them"}, or give the scene fewer shots.`);
}
/**
 * WHOLE SECONDS ON SCREEN (owner, 2026-12-06, "5.6 7.6 8.6 10.6 16.6", chosen as whole seconds on screen plus the 0.6 s
 * still start). Every shot of a Director scene but its last plays a whole number of seconds; the last takes the frames the
 * scene's length leaves, so a length the story declares or the film's target still adds up exactly.
 */
function directorWhole(slots: readonly { readonly durationFrames: number }[], fps: number, at: number): void {
  const odd = slots.slice(0, -1).map((slot, index) => ({ index, frames: slot.durationFrames })).filter((slot) => slot.frames % fps !== 0);
  if (!odd.length) return;
  fail(`scenes[${at}]`, `holds ${odd.map((slot) => `shot ${slot.index + 1} ${slot.frames} frames (${Number((slot.frames / fps).toFixed(2))} s)`).join(", ")}: every shot but a scene's last plays whole seconds, a multiple of ${fps} frames at ${fps} fps; the last shot takes whatever frames the scene's length leaves.`);
}
/**
 * THE SUM, WITH ITS NUMBERS (Four Seasons takes 5 and 7, 2026-11-20/22). Take 7's scene timing failed outright: four of
 * its five answers were refused with "shot frame holds do not sum exactly to their scene duration", and each repair was
 * told only that, so a planner asked to mend an arithmetic slip was never told which scene, by how much or which way.
 * The Director's proposal is refused with those numbers; code still rewrites no hold.
 */
function directorSum(slots: readonly { readonly durationFrames: number }[], sceneFrames: number, at: number, sceneId: string): void {
  const total = slots.reduce((sum, slot) => sum + slot.durationFrames, 0), off = total - sceneFrames;
  if (!slots.length || off === 0) return;
  const frames = (n: number) => `${n} frame${n === 1 ? "" : "s"}`;
  fail(`scenes[${at}]`, `(${sceneId}) has ${slots.length} shot${slots.length === 1 ? "" : "s"} holding ${frames(total)} in all, but the scene is ${frames(sceneFrames)}: ${off > 0 ? "take" : "add"} ${frames(Math.abs(off))} ${off > 0 ? "from" : "to"} its shots so their holds sum to exactly ${sceneFrames}, or give the scene ${total} frames when its timing is proposed.`);
}
function planResult(clock: FilmClockSourceV1, castPolicy: FilmCastPolicySourceV1, id: FilmPlanIdentity, rows: readonly { sceneId: string; timing: FilmSceneTiming; intention: string; slots: readonly { durationFrames: number; placeId: string; intention: string }[]; sequences?: readonly SequenceRow[] }[], director = false): FilmScenePlanV1 {
  const bounds = filmTakeFrameBounds(clock.fps); let cursor: number | null = 0;
  const seen = new Set<string>();
  const scenes = rows.map((row, at): FilmPlannedSceneV1 => {
    if (seen.has(row.sceneId)) fail("scenes", "repeats a scene identity"); seen.add(row.sceneId);
    const durationFrames = row.timing.origin === "unresolved" ? null : row.timing.origin === "declared" ? row.timing.conversion.durationFrames : row.timing.durationFrames;
    if (durationFrames === null && row.slots.length) fail("slots", "cannot claim a partition for unresolved scene timing");
    if (director && durationFrames !== null) { directorFloor(row.slots, clock.fps, at); directorVariety(row.slots, clock.fps, at); directorSum(row.slots, durationFrames, at, row.sceneId); directorWhole(row.slots, clock.fps, at); }
    const frames = durationFrames === null ? [] : validateFilmFramePartition({ durationFrames, shotCount: row.slots.length, ...bounds }, row.slots.map((slot) => slot.durationFrames));
    const spans = filmFrameBoundaries(frames, clock.fps), startFrame = cursor;
    if (durationFrames === null || cursor === null) cursor = null;
    else cursor = integer(cursor + durationFrames, "timeline end", 1);
    const sequences = sequenceRows(row.sequences, row.slots.length);
    return { ...id, sceneId: row.sceneId, sceneNumber: at + 1, startFrame, durationFrames, timing: row.timing, intention: row.intention,
      slots: row.slots.map((slot, index) => ({ slot: index, startFrame: spans[index].startFrame, durationFrames: slot.durationFrames, placeId: slot.placeId, intention: slot.intention })),
      ...(sequences ? { sequences } : {}) };
  });
  const ids = filmDirectorScenes({ scenes }).map((scene) => scene.id);
  if (new Set(ids).size !== ids.length) fail("sequences", "repeats a scene id");
  const target = clock.targetDurationSeconds === null ? null : filmSecondsToFrames(String(clock.targetDurationSeconds), clock.fps);
  const conflicts = cursor !== null && target && cursor !== target.durationFrames ? [`Scene durations total ${cursor} frames; the explicit project target is ${target.durationFrames} frames. No duration was scaled.`] : [];
  return frozen({ version: 1, ...id, clock, castPolicy, target, totalFrames: cursor, status: cursor === null ? "unresolved" : conflicts.length ? "conflict" : "ready", conflicts, scenes });
}
/** Declaration reader verifies internal arithmetic. Recorded-source validation is a separate required step for downstream work. */
export function parseFilmScenePlanV1(value: unknown): PlanningParse<FilmScenePlanV1> {
  return guarded("The Film scene plan", () => {
    const raw = object(value, "plan", ["version", "sourceSha256", "clockSha256", "castPolicySha256", "clock", "castPolicy", "target", "totalFrames", "status", "conflicts", "scenes"]);
    if (raw.version !== 1) fail("plan.version", "must be 1");
    const clock = parseFilmClockSource(raw.clock), castPolicy = parseFilmCastPolicySource(raw.castPolicy), id = { castPolicySha256: sha(raw.castPolicySha256, "castPolicySha256"), sourceSha256: sha(raw.sourceSha256, "sourceSha256"), clockSha256: sha(raw.clockSha256, "clockSha256") };
    if (id.clockSha256 !== filmClockSourceSha256(clock)) fail("clockSha256", "does not bind this clock and target");
    if (id.castPolicySha256 !== filmCastPolicySourceSha256(castPolicy)) fail("castPolicySha256", "does not bind this cast policy");
    const rows = dense(raw.scenes, "scenes").map((value) => {
      const fields = ["sourceSha256", "clockSha256", "castPolicySha256", "sceneId", "sceneNumber", "startFrame", "durationFrames", "timing", "intention", "slots"];
      const row = object(value, "scene", Object.hasOwn(read.object(value, "scene"), "sequences") ? [...fields, "sequences"] : fields);
      const slots = dense(row.slots, "slots", 64).map((value) => { const slot = object(value, "slot", ["slot", "startFrame", "durationFrames", "placeId", "intention"]); return { durationFrames: integer(slot.durationFrames, "durationFrames", 1), placeId: string(slot.placeId, "placeId"), intention: string(slot.intention, "intention") }; });
      const sequences = row.sequences === undefined ? undefined : dense(row.sequences, "sequences", 32).map((value) => {
        const stored = Object.hasOwn(read.object(value, "sequence"), "id");
        const sequence = object(value, "sequence", stored ? ["id", "title", "intention", "firstSlot", "slotCount"] : ["title", "intention", "firstSlot", "slotCount"]);
        return { ...(stored ? { id: sceneIdText(sequence.id, "sequence.id") } : {}), title: sequenceText(sequence.title, "sequence.title", 80),
          intention: sequenceText(sequence.intention, "sequence.intention", 600), slotCount: integer(sequence.slotCount, "sequence.slotCount", 1) };
      });
      return { sceneId: string(row.sceneId, "sceneId"), timing: sceneTiming(row.timing, clock.fps), intention: string(row.intention, "intention"), slots, ...(sequences ? { sequences } : {}) };
    });
    if (!rows.length) fail("scenes", "must contain source scenes");
    const result = planResult(clock, castPolicy, id, rows); if (!jsonEqual(value, result)) fail("plan", "contains changed derived timing, lineage or conflict fields"); return result;
  });
}
/**
 * The model chooses an explicit frame partition; code never repairs a count, duration, missing scene or declared length.
 * Code mints each scene's id (v2 sequences); the model's proposal may not carry one. Every shot is at most the
 * Director's take (`filmDirectorTakeFrameBounds`: 5 to 19 s on screen, `film-scenes@7`), whole seconds but for a scene's last shot.
 */
export function compileFilmScenePlan(value: unknown, material: FilmPlanMaterial): PlanningParse<FilmScenePlanV1> {
  return compileScenes(value, material, false);
}
/**
 * THE ARTIST'S REARRANGED TIMING (spec P2): a proposal in the recorded shape, each Director scene carrying the id it
 * keeps (`sequence.id`), compiled by the same reader every stored timing is checked with. Nothing is minted here; a
 * caller that adds a scene mints its id, and the reader refuses a repeated one.
 */
export function recompileFilmScenePlan(value: unknown, material: FilmPlanMaterial): PlanningParse<FilmScenePlanV1> {
  const read = compileScenes(value, material, true);
  return read.ok ? read : { ok: false, error: withoutPlannerIds(read.error) };
}
/**
 * A SHOT SET WHERE ITS SCENE CANNOT BE (2026-12-04; Four Seasons take 7: "placeId is not an accepted place for this source
 * scene" named neither the scene nor a place that was allowed, to the artist or to the planner asked to mend it). The
 * refusal says the scene by its number and heading, every place it can be set in, and each shot that is elsewhere. Each
 * place carries its id for the planner's answer; what the artist reads drops the ids (`withoutPlannerIds`).
 *
 * The accepted place designs say where each place appears (take 5, 2026-11-21): a one-scene pitch that listed two of its
 * eight places had all eight designed for that scene (#224), and timing that still read the pitch's list refused every slot
 * at the other six. A design's scenes were checked against the pitch when it was accepted.
 */
function scenePlaces(material: FilmPlanMaterial, notes: FilmNotesV1, at: number, slots: readonly { readonly placeId: string }[]): void {
  const scene = notes.scenes[at], allowed = material.places.filter((place) => place.allowedSceneIds.includes(scene.id));
  const outside = slots.flatMap((slot, index) => allowed.some((place) => place.id === slot.placeId) ? [] : [{ shot: index + 1, placeId: slot.placeId }]);
  if (!outside.length) return;
  const named = (id: string, name: string) => `${name} (placeId "${id}")`;
  const listed = (items: readonly string[]) => items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
  const heading = scene.heading ? filmSpanText(notes.source, scene.heading).replace(/\s+/g, " ").trim().slice(0, 80) : "";
  const called = `Scene ${at + 1}${heading ? ` (“${heading}”)` : ""}`;
  const can = allowed.length ? `can only be set in ${listed(allowed.map((place) => named(place.id, place.name)))}` : "has no accepted place to be set in";
  const wrong = outside.map((row) => {
    const place = material.places.find((entry) => entry.id === row.placeId);
    return `shot ${row.shot} is set in ${place ? named(place.id, place.name) : named(row.placeId, "a place this film does not have")}`;
  });
  throw new Error(`${called} ${can}, but ${listed(wrong)}.`);
}
/** `recorded`: rebuilding a stored timing, whose scenes keep the ids they were recorded with, or none (an earlier timing). */
function compileScenes(value: unknown, material: FilmPlanMaterial, recorded: boolean): PlanningParse<FilmScenePlanV1> {
  return guarded("The Film scene proposal", () => {
    const notes = parseFilmNotes(material.notes), clock = parseFilmClockSource(material.clock), raw = object(value, "proposal", ["version", "scenes"]);
    if (raw.version !== 1) fail("version", "must be 1");
    const rows = dense(raw.scenes, "scenes"); if (rows.length !== notes.scenes.length || !rows.length) fail("scenes", "must cover every accepted source scene");
    const results = rows.map((value, at) => {
      const nested = Object.hasOwn(read.object(value, "scene"), "sequences");
      const row = object(value, "scene", ["sceneId", "timing", "intention", nested ? "sequences" : "slots"]), scene = notes.scenes[at];
      if (row.sceneId !== scene.id) fail("sceneId", "must retain the accepted source order and identity");
      const proposed = read.object(row.timing, "timing"); let timing: FilmSceneTiming;
      if (scene.duration) {
        object(proposed, "timing", ["origin"]); if (proposed.origin !== "declared") fail("timing", "cannot replace a declared source duration");
        timing = { origin: "declared", conversion: filmSecondsToFrames(filmSpanText(notes.source, scene.duration.value), clock.fps) };
      } else { timing = sceneTiming(proposed, clock.fps); if (timing.origin === "declared") fail("timing", "has no declared source duration"); }
      const readSlots = (value: unknown, path: string, max: number) => dense(value, path, max).map((value) => {
        const slot = object(value, "slot", ["durationFrames", "placeId", "intention"]), placeId = string(slot.placeId, "placeId");
        return { durationFrames: integer(slot.durationFrames, "durationFrames", 1), placeId, intention: string(slot.intention, "intention") };
      });
      if (!nested) {
        const slots = readSlots(row.slots, "slots", 64); scenePlaces(material, notes, at, slots);
        return { sceneId: scene.id, timing, intention: string(row.intention, "intention"), slots };
      }
      const groups = dense(row.sequences, "sequences", 32).map((value, index) => {
        const stored = recorded && Object.hasOwn(read.object(value, "sequence"), "id");
        const sequence = object(value, "sequence", stored ? ["id", "title", "intention", "slots"] : ["title", "intention", "slots"]);
        const id = stored ? sceneIdText(sequence.id, "sequence.id") : recorded ? undefined : filmDirectorSceneId(scene.id, index + 1);
        return { id, title: sequenceText(sequence.title, "sequence.title", 80), intention: sequenceText(sequence.intention, "sequence.intention", 600), slots: readSlots(sequence.slots, "sequence.slots", 64) };
      });
      const slots = groups.flatMap((group) => group.slots); if (slots.length > 64) fail("slots", "is not a bounded array");
      scenePlaces(material, notes, at, slots);
      return { sceneId: scene.id, timing, intention: string(row.intention, "intention"), slots,
        sequences: groups.map((group) => ({ ...(group.id !== undefined ? { id: group.id } : {}), title: group.title, intention: group.intention, slotCount: group.slots.length })) };
    });
    return planResult(clock, parseFilmCastPolicySource(material.castPolicy), identity(notes, clock, material.castPolicy), results, !recorded);
  });
}
export function validateFilmScenePlanSource(value: unknown, material: FilmPlanMaterial): PlanningParse<FilmScenePlanV1> {
  const parsed = parseFilmScenePlanV1(value); if (!parsed.ok) return parsed;
  const plan = parsed.value;
  const slotProposal = (slots: readonly FilmPlanSlotV1[]) => slots.map(({ durationFrames, placeId, intention }) => ({ durationFrames, placeId, intention }));
  const proposed = { version: 1, scenes: plan.scenes.map((scene) => ({ sceneId: scene.sceneId, timing: scene.timing.origin === "declared" ? { origin: "declared" } : scene.timing, intention: scene.intention,
    ...(scene.sequences ? { sequences: scene.sequences.map((sequence) => ({ ...(sequence.id !== undefined ? { id: sequence.id } : {}), title: sequence.title, intention: sequence.intention,
      slots: slotProposal(scene.slots.slice(sequence.firstSlot, sequence.firstSlot + sequence.slotCount)) })) }
      : { slots: slotProposal(scene.slots) }) })) };
  const rebuilt = compileScenes(proposed, material, true); if (!rebuilt.ok) return { ok: false, error: withoutPlannerIds(rebuilt.error) };
  return jsonEqual(plan, rebuilt.value) ? parsed : { ok: false, error: "The Film scene plan does not match its exact recorded words, clock or accepted design." };
}
function checkedVisual(value: unknown, material: FilmPlanMaterial, sceneId: string, placeId: string): FilmVisualSpecV1 {
  const raw = read.object(value, "visual");
  const allowed = ["placeId", "facetId", "presence", "frame", "placement", "head", "gazeTarget", "action", "props", "words", "motion", "endFraming", "lane"];
  if (Object.keys(raw).some((key) => !allowed.includes(key))) fail("visual", "contains unsupported music, timing, dialogue, event or landing fields");
  dense(raw.props, "visual.props", 8); dense(read.object(raw.motion, "motion").envStems, "motion.envStems", 64);
  const parsed = parseFilmVisualSpecV1(value); if (!parsed.ok) return fail("visual", parsed.error); const visual = parsed.value;
  if (visual.lane !== "i2v") fail("visual.lane", "this initial Film plan slice supports independent i2v shots only");
  const place = material.places.find((place) => place.id === placeId);
  if (visual.placeId !== placeId || !place || !place.allowedSceneIds.includes(sceneId)) fail("visual.placeId", "differs from the accepted scene slot");
  if (visual.facetId && !place.facets.some((facet) => facet.id === visual.facetId)) fail("visual.facetId", "is outside the recorded place");
  const castIds = filmVisualCastIds(visual), policyError = filmVisualCastPolicyError(visual, material.castPolicy);
  if (policyError) fail("visual.presence", policyError);
  if (castIds.some((id) => !material.presence.people.some((person) => person.characterId === id))) fail("visual.presence", "is not in the accepted Film presence");
  if (new Set(visual.props).size !== visual.props.length || visual.props.some((id) => !material.props.props.some((prop) => prop.id === id && prop.allowedPlaceIds.includes(placeId)))) fail("visual.props", "is duplicate or unavailable at this place");
  if (!["push-in", "pull-back"].includes(visual.motion.move)) fail("visual.motion.move", "must use a currently supported directed move");
  const destinations = [...place.furniture, ...material.props.props.filter((prop) => visual.props.includes(prop.id)).map((prop) => prop.phrase)];
  if (!visual.motion.destination || !destinations.includes(visual.motion.destination)) {
    const target = visual.motion.destination;
    const prop = material.props.props.find((candidate) => candidate.allowedPlaceIds.includes(placeId)
      && (candidate.id === target || candidate.phrase === target));
    const correction = prop
      ? `For prop ${JSON.stringify(prop.id)}, use the exact destination phrase ${JSON.stringify(prop.phrase)} and include ${JSON.stringify(prop.id)} in visual.props; current visual.props is ${JSON.stringify(visual.props)}.`
      : `Current legal destinations are ${JSON.stringify(destinations)}. A prop destination requires its full recorded phrase and its ID in visual.props; an ID alone is not a destination.`;
    fail("visual.motion.destination", `must name exact furniture or an assigned prop in the recorded place; received ${JSON.stringify(target)} at ${JSON.stringify(placeId)}. ${correction}`);
  }
  return visual;
}
/**
 * Exact source lines are copied by code; model answers contain IDs only and cannot grant speaker/audio authority.
 * A version-2 answer is compiled against its scene's accepted `blocking`, which the list then carries.
 */
export function compileFilmShotPlan(value: unknown, planValue: unknown, material: FilmPlanMaterial, blocking: unknown = null): PlanningParse<FilmShotPlanV1> {
  return compileShots(value, planValue, material, false, blocking);
}
/**
 * The artist's rearranged shot list (spec P2): each row carries the id its shot keeps (`shotIds: "stored"`). Only code
 * calls this, with ids it carried or minted; a model's answer is compiled by `compileFilmShotPlan`, which refuses an id.
 */
export function compileFilmShotPlanWithIds(value: unknown, planValue: unknown, material: FilmPlanMaterial, blocking: unknown = null): PlanningParse<FilmShotPlanV1> {
  return compileShots(value, planValue, material, true, blocking);
}
/** A stored shot as the answer it was compiled from (a version-2 shot without the picture fields code derived). */
export function filmShotProposalRow(shot: FilmPlannedShotV1, version: 1 | 2): Record<string, unknown> {
  return { slot: shot.slot, title: shot.title, visual: version === 2 ? filmShotVisualAnswer(shot.visual) : shot.visual, ...(version === 2 ? { continuity: shot.continuity } : {}),
    dialogueLineIds: shot.dialogue.map((line) => line.line.id), coverageLineIds: shot.coverageLineIds };
}
/** One page of a shot answer: the unit's slots `firstSlot` to `firstSlot + slotCount - 1`. */
export interface FilmShotWindow { readonly firstSlot: number; readonly slotCount: number }
/**
 * The shots of a whole list, or of one page of it (`window`), each compiled exactly the same way: its slot, its
 * continuity against its blocking scene, the picture code derives, the lines it owns and covers. What only the whole
 * unit can hold (every line owned once, in source order; a covered line owned somewhere) is the caller's.
 */
function compiledShotRows(value: unknown, planValue: unknown, material: FilmPlanMaterial, stored: boolean, blockingValue: unknown, window: FilmShotWindow | null) {
    const checked = validateFilmScenePlanSource(planValue, material); if (!checked.ok) return fail("scenePlan", checked.error); const plan = checked.value;
    if (plan.status !== "ready") fail("scenePlan", "has unresolved timing or an explicit target conflict");
    const raw = object(value, "shots", ["version", "sceneId", "shots"]); if (raw.version !== 1 && raw.version !== 2) fail("version", "must be 1 or 2");
    const v2 = raw.version === 2;
    if (window && !v2) fail("version", "must be 2: a page of a shot list is planned from its scene's accepted blocking");
    const scene = plan.scenes.find((scene) => scene.sceneId === raw.sceneId), sourceScene = material.notes.scenes.find((scene) => scene.id === raw.sceneId);
    if (!scene || !sourceScene || scene.startFrame === null || scene.durationFrames === null) return fail("sceneId", "is not a timed source scene");
    let blocking: FilmBlocking | null = null;
    if (v2) {
      if (blockingValue === null || blockingValue === undefined) fail("blocking", "is required: a version 2 shot list is planned from its scene's accepted blocking");
      const read = parseFilmBlocking(blockingValue, { unit: scene, directorScenes: filmDirectorScenes(plan), material });
      if (!read.ok) fail("blocking", read.error);
      blocking = read.value;
    }
    const rows = dense(raw.shots, "shots", 64), first = window?.firstSlot ?? 0;
    if (window && (!Number.isSafeInteger(first) || first < 0 || !Number.isSafeInteger(window.slotCount) || window.slotCount < 1 || first + window.slotCount > scene.slots.length)) fail("shots", "page is not a run of the unit's slots");
    if (!window && rows.length !== scene.slots.length) fail("shots", "must keep every accepted slot");
    if (window && rows.length !== window.slotCount) fail("shots", `must hold exactly this page's ${window.slotCount} slot${window.slotCount === 1 ? "" : "s"}, ${first} to ${first + window.slotCount - 1}, in order`);
    const id = identity(material.notes, plan.clock, material.castPolicy), owned: string[] = [], covered: string[] = [], ids = new Set<string>();
    const shots = rows.map((value, index): FilmPlannedShotV1 => {
      const at = first + index;
      try {
        const row = object(value, "shot", [...(stored ? ["id"] : []), "slot", "title", "visual", ...(v2 ? ["continuity"] : []), "dialogueLineIds", "coverageLineIds"]), slot = scene.slots[at];
        if (row.slot !== at) fail("slot", "must retain its recorded index");
        if (stored && (typeof row.id !== "string" || !FILM_SHOT_ID.test(row.id) || ids.has(row.id))) fail("id", "must be a distinct stored Film shot id");
        if (stored) ids.add(row.id as string);
        const lineIds = dense(row.dialogueLineIds, "dialogueLineIds", 4096).map((id) => string(id, "lineId"));
        const coverageLineIds = dense(row.coverageLineIds, "coverageLineIds", 4096).map((id) => string(id, "coverageLineId"));
        const dialogue = lineIds.map((lineId): FilmPlannedDialogueV1 => {
          const line = sourceScene.dialogue.find((line) => line.id === lineId); if (!line) return fail("lineId", "does not belong to this exact source scene");
          owned.push(lineId); return { status: "unvoiced", line, speakerBinding: { origin: "unresolved", characterId: null } };
        });
        if (new Set(coverageLineIds).size !== coverageLineIds.length || coverageLineIds.some((id) => lineIds.includes(id) || !sourceScene.dialogue.some((line) => line.id === id))) fail("coverageLineIds", "must reference distinct source lines owned by another shot");
        covered.push(...coverageLineIds);
        let visualValue: unknown = row.visual, continuity: FilmShotContinuityV1 | null = null;
        if (blocking) {
          const blocked = blockingSceneForSlot(blocking, at);
          continuity = readFilmShotContinuity(row.continuity, "continuity", blocked, material);
          visualValue = filmShotVisualFromContinuity(row.visual, "visual", continuity, blocked, material, slot.placeId);
        }
        return { ...id, id: stored ? row.id as string : `film-shot-${planningSha({ ...id, sceneId: scene.sceneId, slot: at })}`, sceneId: scene.sceneId, slot: at, title: string(row.title, "title"),
          startFrame: integer(scene.startFrame! + slot.startFrame, "shot startFrame"), durationFrames: slot.durationFrames,
          visual: checkedVisual(visualValue, material, scene.sceneId, slot.placeId), dialogue, coverageLineIds, ...(continuity ? { continuity } : {}) };
      } catch (error) {
        throw new Error(`${window ? `shots[${index}] (slot ${at})` : `shots[${at}]`}: ${error instanceof Error ? error.message : "invalid shot declaration"}`);
      }
    });
    return { plan, scene, sourceScene, blocking, id, shots, owned, covered };
}
function compileShots(value: unknown, planValue: unknown, material: FilmPlanMaterial, stored: boolean, blockingValue: unknown): PlanningParse<FilmShotPlanV1> {
  return guarded("The Film shots", () => {
    const { plan, scene, sourceScene, blocking, id, shots, owned, covered } = compiledShotRows(value, planValue, material, stored, blockingValue, null);
    if (!jsonEqual(owned, sourceScene.dialogue.map((line) => line.id))) fail("dialogueLineIds", "must assign every accepted line exactly once and in source order; omission or reordering needs a separate artist decision");
    if (covered.some((id) => !owned.includes(id))) fail("coverageLineIds", "references an unowned utterance");
    return frozen({ version: blocking ? 2 as const : 1 as const, ...id, scenePlanSha256: planningSha(planningJsonValue(plan)),
      ...(blocking ? { blockingSha256: planningSha(planningJsonValue(blocking)), blocking } : {}), sceneId: scene.sceneId, fps: plan.clock.fps,
      startFrame: scene.startFrame!, durationFrames: scene.durationFrames!, ...(stored ? { shotIds: "stored" as const } : {}), shots });
  });
}
/**
 * THE MOST SHOTS ONE CALL OF THE SHOT PASS WRITES (`film-shots@6`, 2026-11-19). On the Four Seasons film a 12-shot list
 * used 8.7-17.6k reasoning tokens and a 13-22k-character answer per call, against a 20,000-token budget for both, and one
 * call in three was cut. At 6 s takes the same 3:00 film is 32 shots in one story unit. Eight shots a page leaves the
 * worst measured rate (about 1.5k reasoning and 0.5k answer tokens a shot) about a fifth of the budget to spare.
 */
export const FILM_SHOTS_PAGE_SLOTS = 8;
/** A page of a unit's shot list: its place among the pages and its run of the unit's slots. */
export interface FilmShotsPage extends FilmShotWindow { readonly index: number; readonly count: number }
/**
 * The pages of one unit's shot pass, or null when it is one page (the whole list, as before `film-shots@6`). Pages break
 * between the Director's scenes, several small scenes sharing a page; a scene longer than a page is cut into nearly
 * equal runs of its slots. Every slot is on exactly one page, in order.
 */
export function filmShotsPages(plan: FilmScenePlanV1, sceneId: string, maxSlots = FILM_SHOTS_PAGE_SLOTS): readonly FilmShotsPage[] | null {
  const unit = plan.scenes.find((scene) => scene.sceneId === sceneId);
  if (!unit) throw new Error("The Film shot pages need their exact accepted source scene.");
  if (!Number.isSafeInteger(maxSlots) || maxSlots < 1) throw new Error("A Film shot page holds at least one shot.");
  if (unit.slots.length <= maxSlots) return null;
  const runs: FilmShotWindow[] = [];
  let open: FilmShotWindow | null = null;
  for (const scene of filmDirectorScenes(plan).filter((row) => row.unitSceneId === sceneId)) {
    if (scene.slotCount > maxSlots) {
      if (open) runs.push(open);
      open = null;
      const parts = Math.ceil(scene.slotCount / maxSlots);
      for (let k = 0, at = scene.firstSlot; k < parts; k += 1) {
        const slotCount = Math.floor(scene.slotCount / parts) + (k < scene.slotCount % parts ? 1 : 0);
        runs.push({ firstSlot: at, slotCount }); at += slotCount;
      }
    } else if (open && open.slotCount + scene.slotCount <= maxSlots) open = { firstSlot: open.firstSlot, slotCount: open.slotCount + scene.slotCount };
    else { if (open) runs.push(open); open = { firstSlot: scene.firstSlot, slotCount: scene.slotCount }; }
  }
  if (open) runs.push(open);
  let next = 0;
  for (const run of runs) { if (run.firstSlot !== next) throw new Error("The Film shot pages must cover every slot of the unit once, in order."); next += run.slotCount; }
  if (next !== unit.slots.length) throw new Error("The Film shot pages must cover every slot of the unit once, in order.");
  return runs.map((run, index) => ({ index, count: runs.length, ...run }));
}
/** The sentence a shot page's view of the list being revised carries: which slots it is shown, of how many. */
function filmShotsRevisionPart(first: number, last: number, shown: number, total: number): string {
  const slots = first === last ? `slot ${first}` : `slots ${first} to ${last}`;
  if (!shown) return `This page writes ${slots}, which the version being revised does not hold, so it is shown none of its ${total} shots.`;
  return `This page writes ${slots} only, so it is shown only ${shown === 1 ? "that shot" : `those ${shown}`} of the list's ${total} shots.`;
}
/** The slot a finding names by its path (`shots[i]…`), or null when it names no shot of the list. */
export function filmShotsFindingSlot(content: unknown, path: unknown): number | null {
  const shots = (content as { plan?: { shots?: readonly { slot?: unknown }[] } } | null)?.plan?.shots;
  const at = typeof path === "string" ? /^shots\[(\d+)\]/.exec(path)?.[1] : undefined;
  const slot = at === undefined || !Array.isArray(shots) ? undefined : shots[Number(at)]?.slot;
  return typeof slot === "number" ? slot : null;
}
/**
 * THE SLOTS A FIX MAY CHANGE: those the version's own block and gate findings name (`shots[i]…`), as slots. Null when
 * the request is not the Director's Fix, or names no shot, so the whole answer stands.
 */
export function filmShotsFixSlots(content: unknown, findings: readonly unknown[], guidance: string | null): ReadonlySet<number> | null {
  if (!guidance || !guidance.startsWith(FILM_FIX_NOTE_HEAD)) return null;
  const slots = new Set<number>();
  for (const finding of findings) {
    const row = finding as { severity?: unknown; path?: unknown } | null;
    const slot = row && (row.severity === "block" || row.severity === "gate") ? filmShotsFindingSlot(content, row.path) : null;
    if (slot !== null) slots.add(slot);
  }
  return slots.size ? slots : null;
}
/**
 * WHAT A SHOT PASS SHOWS OF THE LIST IT REVISES (a correction's base, 2026-11-20). Each recorded shot as the answer it
 * was compiled from (`filmShotProposalRow`), and on a paged pass only the page's own slots: a page is asked for its
 * slots alone, so it can keep only those, and the whole 36-shot list of Four Seasons take 2 sent to each of its pages
 * would put tens of KB in front of every one of them. A one-page pass sees every shot. The recorded proposal's other
 * fields (the composed preview, the scene's blocking, the source lines) are code's, derived again from the answer.
 *
 * A page of a FIX (`changing`: the slots it may change, 2026-12-04) also says which of its shots change and shows the
 * shot either side of it, as that version has it. The pages around it are no longer written in the same pass, so their
 * shots are the ones this page's must stay continuous with. A neighbour the same Fix is rewriting says so.
 */
export function filmShotsRevisionView(content: unknown, window: FilmShotWindow | null, changing: ReadonlySet<number> | null = null): { readonly content: JsonValue; readonly part: string | null } {
  const plan = read.object(read.object(content, "the list being revised").plan, "the list being revised's plan");
  const shots = dense(plan.shots, "the list being revised's shots", 64) as readonly FilmPlannedShotV1[];
  const version = plan.version === 2 ? 2 : 1;
  const range = window ? { first: window.firstSlot, last: window.firstSlot + window.slotCount - 1 } : null;
  const kept = range ? shots.filter((shot) => shot.slot >= range.first && shot.slot <= range.last) : shots;
  const around = range && changing ? shots.filter((shot) => shot.slot === range.first - 1 || shot.slot === range.last + 1) : [];
  const here = changing ? kept.filter((shot) => changing.has(shot.slot)).map((shot) => shot.slot) : [];
  return {
    /* Through JSON, as it is sent: an older recorded shot that lacks an answer field shows it absent, never refuses the view. */
    content: JSON.parse(JSON.stringify({ version, sceneId: plan.sceneId, shots: kept.map((shot) => filmShotProposalRow(shot, version)),
      ...(around.length ? { neighbours: around.map((shot) => ({ side: shot.slot < range!.first ? "before" : "after", beingRewritten: changing!.has(shot.slot), shot: filmShotProposalRow(shot, version) })) } : {}) })) as JsonValue,
    part: range ? [filmShotsRevisionPart(range.first, range.last, kept.length, shots.length),
      ...(here.length ? [`The checks found something to fix in slot${here.length === 1 ? "" : "s"} ${here.join(", ")}; return every other shot as it is shown.`] : []),
      ...(around.length ? ["neighbours are the shots just before and after this page, for continuity only: where they leave people, what they hold and the light. Never return them."] : [])].join(" ") : null,
  };
}
/**
 * ONE PAGE OF A VERSION-2 SHOT ANSWER (`film-shots@6`): the shots of `window`'s slots, each compiled exactly as the
 * whole list compiles it, so a page is refused and repaired on its own. Its lines are one run in source order, none
 * skipped or repeated. Whether the runs of all the pages make every line owned once, and every covered line owned, is
 * held by the whole list (`compileFilmShotPlan` on the joined answer).
 */
export function compileFilmShotPage(value: unknown, planValue: unknown, material: FilmPlanMaterial, blocking: unknown, window: FilmShotWindow): PlanningParse<readonly FilmPlannedShotV1[]> {
  return guarded("The Film shots", () => {
    const { sourceScene, shots, owned } = compiledShotRows(value, planValue, material, false, blocking, window);
    const order = owned.map((lineId) => sourceScene.dialogue.findIndex((line) => line.id === lineId));
    if (order.some((at, k) => k > 0 && at !== order[k - 1] + 1)) fail("dialogueLineIds", `own ${JSON.stringify(owned)} across this page; the lines one page owns follow one another in source order, none skipped or repeated, because every line has one owner and owners keep source order`);
    return frozen(shots);
  });
}
/** Full recorded-source reader: reconstruct all derived frame and quote fields before accepting the stored value. */
export function readFilmShotPlan(value: unknown, plan: FilmScenePlanV1, material: FilmPlanMaterial): PlanningParse<FilmShotPlanV1> {
  return guarded("The recorded Film shots", () => {
    const stored = !!value && typeof value === "object" && Object.hasOwn(value, "shotIds");
    const v2 = !!value && typeof value === "object" && (value as Record<string, unknown>).version === 2;
    const raw = object(value, "shots", ["version", "sourceSha256", "clockSha256", "castPolicySha256", "scenePlanSha256", ...(v2 ? ["blockingSha256", "blocking"] : []), "sceneId", "fps", "startFrame", "durationFrames", ...(stored ? ["shotIds"] : []), "shots"]);
    if (stored && raw.shotIds !== "stored") fail("shotIds", "must be \"stored\" when present");
    const bindings = new Map<string, FilmPlannedDialogueV1["speakerBinding"]>();
    const proposal = { version: raw.version, sceneId: raw.sceneId, shots: dense(raw.shots, "shots", 64).map((value) => {
      const row = object(value, "shot", ["sourceSha256", "clockSha256", "castPolicySha256", "id", "sceneId", "slot", "title", "startFrame", "durationFrames", "visual", ...(v2 ? ["continuity"] : []), "dialogue", "coverageLineIds"]);
      const dialogueLineIds = dense(row.dialogue, "dialogue", 4096).map((value) => {
        const line = object(value, "plannedDialogue", ["status", "line", "speakerBinding"]), sourceLine = read.object(line.line, "line"), binding = read.object(line.speakerBinding, "speakerBinding");
        const id = string(sourceLine.id, "lineId");
        if (binding.origin === "artist") { object(binding, "speakerBinding", ["origin", "characterId"]); const characterId = string(binding.characterId, "characterId");
          if (!material.presence.people.some((person) => person.characterId === characterId)) fail("speakerBinding", "names a character outside accepted Film presence");
          bindings.set(id, { origin: "artist", characterId });
        } else if (!jsonEqual(binding, { origin: "unresolved", characterId: null })) fail("speakerBinding", "must be unresolved or explicitly artist-owned");
        return id;
      });
      return { ...(stored ? { id: row.id } : {}), slot: row.slot, title: row.title, visual: v2 ? filmShotVisualAnswer(row.visual) : row.visual, ...(v2 ? { continuity: row.continuity } : {}),
        dialogueLineIds, coverageLineIds: row.coverageLineIds };
    }) };
    const compiled = compileShots(proposal, plan, material, stored, v2 ? raw.blocking : null); if (!compiled.ok) return fail("shots", compiled.error);
    const result = { ...compiled.value, shots: compiled.value.shots.map((shot) => ({ ...shot, dialogue: shot.dialogue.map((line) => ({ ...line, speakerBinding: bindings.get(line.line.id) ?? line.speakerBinding })) })) };
    if (!jsonEqual(raw, result)) fail("shots", "changed a source line, frame, identity, or derived field"); return frozen(result);
  });
}
/**
 * AN ARTIST'S EDIT OF A VERSION-2 LIST. What the artist owns -- titles, words, the motion lines, frame, props, each
 * shot's continuity, speaker bindings -- is compiled again against the scene's accepted `blocking`, so the picture
 * fields code derives (the side of frame, who is in the picture, the part of the place, the destination) follow an
 * edited continuity instead of being refused as stale copies. Everything else must be exactly what the compile gives:
 * a changed source line, frame, identity or blocking is refused, as `readFilmShotPlan` refuses it.
 */
export function recompileFilmShotPlanV2(value: unknown, plan: FilmScenePlanV1, material: FilmPlanMaterial, blocking: unknown): PlanningParse<FilmShotPlanV1> {
  return guarded("The edited Film shots", () => {
    const raw = read.object(value, "shots");
    if (raw.version !== 2) fail("version", "must be 2");
    const stored = Object.hasOwn(raw, "shotIds"), bindings = new Map<string, FilmPlannedDialogueV1["speakerBinding"]>();
    const rows = dense(raw.shots, "shots", 64).map((entry) => {
      const row = read.object(entry, "shot");
      const dialogueLineIds = dense(row.dialogue, "dialogue", 4096).map((line) => {
        const planned = read.object(line, "plannedDialogue"), id = string(read.object(planned.line, "line").id, "lineId"), binding = read.object(planned.speakerBinding, "speakerBinding");
        if (binding.origin === "artist") bindings.set(id, { origin: "artist", characterId: string(binding.characterId, "characterId") });
        return id;
      });
      return { ...(stored ? { id: row.id } : {}), slot: row.slot, title: row.title, visual: filmShotVisualAnswer(row.visual), continuity: row.continuity, dialogueLineIds, coverageLineIds: row.coverageLineIds };
    });
    const compiled = compileShots({ version: 2, sceneId: raw.sceneId, shots: rows }, plan, material, stored, blocking);
    if (!compiled.ok) return fail("shots", compiled.error);
    const bound = { ...compiled.value, shots: compiled.value.shots.map((shot) => ({ ...shot, dialogue: shot.dialogue.map((line) => ({ ...line, speakerBinding: bindings.get(line.line.id) ?? line.speakerBinding })) })) };
    const result = readFilmShotPlan(bound, plan, material); if (!result.ok) return fail("shots", result.error);
    /* The edit, with code's picture fields taken from the compile: anything else that differs was not the artist's to change. */
    const given = { ...raw, shots: dense(raw.shots, "shots", 64).map((entry, at) => {
      const row = read.object(entry, "shot"), visual = read.object(row.visual, "visual"), derived = result.value.shots[at]?.visual;
      return derived ? { ...row, visual: { ...visual, placeId: derived.placeId, facetId: derived.facetId, presence: derived.presence, placement: derived.placement,
        motion: { ...read.object(visual.motion, "visual.motion"), destination: derived.motion.destination } } } : row;
    }) };
    if (!jsonEqual(given, result.value)) fail("shots", "changed a source line, frame, identity, blocking or derived field");
    return result.value;
  });
}
/** Explicit artist operation only; never called by a generation parser. No audio is created or bound. */
export function bindFilmDialogueSpeaker(value: FilmShotPlanV1, lineId: string, characterId: string, plan: FilmScenePlanV1, material: FilmPlanMaterial): PlanningParse<FilmShotPlanV1> {
  const checked = readFilmShotPlan(value, plan, material); if (!checked.ok) return checked;
  if (!checked.value.shots.some((shot) => shot.dialogue.some((line) => line.line.id === lineId))) return { ok: false, error: "No owned source line has that ID." };
  const edited = { ...checked.value, shots: checked.value.shots.map((shot) => ({ ...shot, dialogue: shot.dialogue.map((line) => line.line.id === lineId ? { ...line, speakerBinding: { origin: "artist", characterId } } : line) })) };
  return readFilmShotPlan(edited, plan, material);
}
/** Keeps script metadata outside any future visual compiler input. Text-to-audio fit is unknown. */
export function filmShotVisualInput(shot: FilmPlannedShotV1): FilmVisualSpecV1 { return shot.visual; }
/**
 * THE DIRECTOR CARRIES A TAKE STRAIGHT ON (owner, 2026-12-06: "continue from a shot... AI director or manual"). A shot
 * whose cut is `continuous` from the shot before, on that shot's own set-up, is the same camera watching the same action
 * go on: its Shot is built to open on the last frame of the shot before (`continue-from-last-frame`), so the cut does not
 * show and it needs no still of its own. Every other cut changes the camera and cuts to a still of its own. Version 1
 * lists carry no continuity and never continue. The artist switches it either way on Still or Motion.
 */
export function filmShotContinuesPrevious(plan: { readonly shots?: unknown }, shotId: string): boolean {
  const shots = Array.isArray(plan.shots) ? plan.shots as readonly Partial<FilmPlannedShotV1>[] : [];
  const at = shots.findIndex((shot) => shot?.id === shotId);
  if (at <= 0) return false;
  const here = shots[at].continuity, before = shots[at - 1].continuity;
  return !!here && !!before && shots[at].sceneId === shots[at - 1].sceneId && here.cut === "continuous" && here.setupId === before.setupId;
}

/** A partial visual retake has no authority over timing, dialogue, speaker bindings or unaffected slots. */
export function reviseFilmShotSlots(value: FilmShotPlanV1, replacements: unknown, plan: FilmScenePlanV1, material: FilmPlanMaterial): PlanningParse<FilmShotPlanV1> {
  return guarded("The Film shot revision", () => {
    const checked = readFilmShotPlan(value, plan, material); if (!checked.ok) return fail("shots", checked.error);
    const edits = new Map<number, unknown>();
    for (const value of dense(replacements, "replacements", 64)) {
      const row = object(value, "replacement", ["slot", "visual"]), slot = integer(row.slot, "slot");
      if (slot >= checked.value.shots.length || edits.has(slot)) fail("slot", "is duplicate or outside the recorded plan"); edits.set(slot, row.visual);
    }
    const candidate = { ...checked.value, shots: checked.value.shots.map((shot) => edits.has(shot.slot) ? { ...shot, visual: checkedVisual(edits.get(shot.slot), material, shot.sceneId, shot.visual.placeId) } : shot) };
    const result = readFilmShotPlan(candidate, plan, material); if (!result.ok) return fail("revision", result.error); return result.value;
  });
}
