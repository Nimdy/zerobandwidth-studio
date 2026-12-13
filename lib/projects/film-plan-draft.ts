/**
 * A DRAFT OF THE PLAN (spec §2.2, P2). The artist rearranges the film on the Board's Strip and Cards: a shot moves within
 * or between scenes, a scene moves within its part of the story, a hold changes, a shot is copied, split, merged or taken
 * out. None of it is written. Each gesture is one OPERATION in a list; the list applied to the accepted plan is the draft,
 * the timeline shows its "after", the tray says what it changes, and only Review's accept sends the list to the server,
 * which applies the very same operations to the very same accepted versions (or refuses, if they moved since).
 *
 * WHAT A DRAFT CAN CHANGE IS WHAT THE TIMING'S OWN READER ACCEPTS (code wins over the spec where they disagree):
 *   - story units (the treatment's source scenes) keep their order; the timing refuses any other (`compileFilmScenePlan`);
 *   - a Director scene moves only among its unit's scenes, and keeps at least one shot;
 *   - every hold stays a take that can render, 5.6 s to 20 s (`filmPlanShotBounds`; owner, 2026-12-06: no shot under 5.6 s);
 *   - a unit whose length is from the story keeps it: its holds must still add up to it;
 *   - with a target, the film's length must meet it before Accept (a Director-proposed unit's length simply follows its
 *     holds; nothing is scaled or balanced unless the artist asks, and every new hold is listed).
 * The server's compile is the authority; this module is the same arithmetic, read in the browser so the tray can say it.
 *
 * Browser-safe and pure: no store, no hashing. The shot a draft names is its STABLE KEY: the plan's shot id where the
 * unit's shot list is written, else the base address `<unit>#<slot>`, and `new-<n>` for a copy made by operation n.
 */
import { filmPlanShotBounds, type FilmPlanPreview, type FilmPlanScenePreview, type FilmPlanShotPlaceholder } from "@/lib/director/film-plan-preview";
import { filmDirectorSceneId, isFilmDirectorSceneId } from "./film-board-types";

export type FilmDraftOp =
  /** Moves a shot into a Director scene, at `index` among that scene's shots (counted after it leaves its place). */
  | { readonly op: "move-shot"; readonly shot: string; readonly scene: string; readonly index: number }
  /** Moves a Director scene to `index` among its story unit's scenes. */
  | { readonly op: "move-scene"; readonly scene: string; readonly index: number }
  | { readonly op: "set-hold"; readonly shot: string; readonly frames: number }
  /** A new shot right after it, with its words and no takes. */
  | { readonly op: "duplicate-shot"; readonly shot: string }
  /** The shot keeps its first `frames`; a copy right after it takes the rest. */
  | { readonly op: "split-shot"; readonly shot: string; readonly frames: number }
  /** The next shot of the same scene comes out of the film; its frames (and any line it speaks) join this one. */
  | { readonly op: "merge-next"; readonly shot: string }
  | { readonly op: "remove-shot"; readonly shot: string };
export const FILM_DRAFT_OPS = ["move-shot", "move-scene", "set-hold", "duplicate-shot", "split-shot", "merge-next", "remove-shot"] as const;
export const FILM_DRAFT_MAX_OPS = 200;

export interface FilmDraftShot {
  readonly key: string;
  /** The base shot whose words this one has: itself, or the shot a copy was made from. */
  readonly source: string;
  readonly copy: boolean;
  readonly frames: number;
  readonly placeId: string;
  readonly intention: string;
  readonly title: string | null;
  /** Shots merged into this one (`merge-next`), whose lines of dialogue it now speaks. */
  readonly absorbed: readonly string[];
}
export interface FilmDraftScene {
  readonly id: string;
  readonly unitId: string;
  /** Null on a unit the Director never divided (one scene, no title). */
  readonly title: string | null;
  readonly intention: string;
  readonly shots: readonly FilmDraftShot[];
}
export interface FilmDraftUnit {
  readonly unitId: string;
  readonly number: number;
  readonly timing: "declared" | "proposed";
  /** The unit's length as accepted, in frames. */
  readonly frames: number;
  /** The Director set scenes up inside it (`sequences`); undivided, it is one scene. */
  readonly divided: boolean;
  /** Its shot list is written, so its shots have ids and words. */
  readonly listed: boolean;
}
export interface FilmDraftStructure {
  readonly fps: number;
  readonly targetFrames: number | null;
  readonly units: readonly FilmDraftUnit[];
  readonly scenes: readonly FilmDraftScene[];
}

const record = (value: unknown): Record<string, unknown> | null => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const rows = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const whole = (value: unknown): number | null => typeof value === "number" && Number.isSafeInteger(value) ? value : null;
const words = (value: unknown): string => typeof value === "string" ? value : "";

/**
 * THE ACCEPTED PLAN, AS A DRAFT READS IT: the scene timing's content and each unit's shot list content (`film.shots`,
 * by unit). Null when the timing is not ready (an unresolved or off-target timing is the Director's to finish first).
 */
export function filmDraftStructure(scenesContent: unknown, shotsByUnit: ReadonlyMap<string, unknown>): FilmDraftStructure | null {
  const content = record(scenesContent), clock = record(content?.clock), fps = whole(clock?.fps);
  if (!content || !fps || fps < 1 || content.status !== "ready") return null;
  const units: FilmDraftUnit[] = [], scenes: FilmDraftScene[] = [];
  for (const [at, value] of rows(content.scenes).entries()) {
    const unit = record(value), unitId = words(unit?.sceneId), timing = record(unit?.timing), frames = whole(unit?.durationFrames);
    if (!unit || !unitId || (timing?.origin !== "declared" && timing?.origin !== "proposed") || frames === null) return null;
    const list = record(record(shotsByUnit.get(unitId))?.plan);
    const ids = new Map(rows(list?.shots).map(record).flatMap((shot) => shot && typeof shot.id === "string" && whole(shot.slot) !== null ? [[shot.slot as number, { id: shot.id, title: words(shot.title).trim() || null }] as const] : []));
    const slots = rows(unit.slots).map(record);
    const listed = !!list && ids.size === slots.length;
    const shots = slots.map((slot, index): FilmDraftShot => {
      const named = listed ? ids.get(index) : undefined, key = named?.id ?? `${unitId}#${index}`;
      return { key, source: key, copy: false, frames: whole(slot?.durationFrames) ?? 0, placeId: words(slot?.placeId), intention: words(slot?.intention), title: named?.title ?? null, absorbed: [] };
    });
    const sequences = rows(unit.sequences).map(record).filter((row): row is Record<string, unknown> => !!row);
    units.push({ unitId, number: whole(unit.sceneNumber) ?? at + 1, timing: timing.origin, frames, divided: sequences.length > 0, listed });
    if (!sequences.length) { if (shots.length) scenes.push({ id: filmDirectorSceneId(unitId, 1), unitId, title: null, intention: words(unit.intention), shots }); continue; }
    sequences.forEach((sequence, index) => {
      const first = whole(sequence.firstSlot) ?? 0, count = whole(sequence.slotCount) ?? 0;
      scenes.push({ id: isFilmDirectorSceneId(sequence.id) ? sequence.id : filmDirectorSceneId(unitId, index + 1), unitId,
        title: words(sequence.title) || null, intention: words(sequence.intention), shots: shots.slice(first, first + count) });
    });
  }
  return units.length ? { fps, targetFrames: whole(record(content.target)?.durationFrames), units, scenes } : null;
}

export type FilmDraftApplied = { readonly ok: true; readonly structure: FilmDraftStructure } | { readonly ok: false; readonly at: number; readonly error: string };

/** Where a shot is: its scene's index in the film and its own index in that scene. */
function locate(structure: FilmDraftStructure, key: string): { scene: number; index: number } | null {
  for (const [scene, row] of structure.scenes.entries()) { const index = row.shots.findIndex((shot) => shot.key === key); if (index >= 0) return { scene, index }; }
  return null;
}
/** "05" for the shot's place in the film now, or its title when it has no place. */
export function filmDraftShotLabel(structure: FilmDraftStructure, key: string): string {
  let number = 0;
  for (const scene of structure.scenes) for (const shot of scene.shots) { number++; if (shot.key === key) return String(number).padStart(2, "0"); }
  return "This shot";
}
function sceneNumber(structure: FilmDraftStructure, id: string): number { return structure.scenes.findIndex((scene) => scene.id === id) + 1; }

/**
 * ONE OPERATION ON A DRAFT, or why it cannot apply. `built`: the keys of shots with a built Shot. Since P3 a draft may
 * also take a built shot out of the plan (remove it, or merge it into the shot before): its Shot keeps every still, clip
 * and take, and leaves the film for the "Out of the film" bin with the Shot order proposal that follows the accept
 * (spec §2.4); the Review says so, and refuses a merge of two shots that both have clips.
 */
export function applyFilmDraftOp(structure: FilmDraftStructure, op: FilmDraftOp, at: number, built: ReadonlySet<string> = new Set()): FilmDraftApplied {
  const fail = (error: string): FilmDraftApplied => ({ ok: false, at, error });
  const bounds = filmPlanShotBounds(structure.fps), seconds = (frames: number) => `${Math.round((frames / structure.fps) * 100) / 100} s`;
  const scenes = structure.scenes.map((scene) => ({ ...scene, shots: [...scene.shots] }));
  const done = (): FilmDraftApplied => ({ ok: true, structure: { ...structure, scenes } });
  const unitOf = (id: string) => structure.units.find((unit) => unit.unitId === id)!;
  if (!op || typeof op !== "object" || !FILM_DRAFT_OPS.includes(op.op)) return fail("This change is not one a draft can make.");
  if (op.op === "move-scene") {
    const from = scenes.findIndex((scene) => scene.id === op.scene);
    if (from < 0) return fail("That scene is no longer in the plan.");
    const unit = scenes[from].unitId, siblings = scenes.filter((scene) => scene.unitId === unit);
    if (!Number.isSafeInteger(op.index) || op.index < 0 || op.index >= siblings.length) return fail("A scene moves only among the scenes of its part of the story; your story's own order is kept.");
    const [moved] = scenes.splice(from, 1), rest = scenes.filter((scene) => scene.unitId === unit);
    const anchor = op.index < rest.length ? scenes.indexOf(rest[op.index]) : scenes.indexOf(rest[rest.length - 1]) + 1;
    scenes.splice(anchor, 0, moved);
    return done();
  }
  const where = locate(structure, op.shot);
  if (!where) return fail("That shot is no longer in the plan.");
  const scene = scenes[where.scene], shot = scene.shots[where.index], label = filmDraftShotLabel(structure, shot.key);
  const unitShots = (unitId: string) => scenes.filter((row) => row.unitId === unitId).reduce((sum, row) => sum + row.shots.length, 0);
  if (op.op === "set-hold") {
    if (!Number.isSafeInteger(op.frames) || op.frames < bounds.minFrames || op.frames > bounds.maxFrames) return fail(`A shot holds ${seconds(bounds.minFrames)} to ${seconds(bounds.maxFrames)}: its clip is made 0.6 s longer for the still start, under the longest take the model renders.`);
    scene.shots[where.index] = { ...shot, frames: op.frames };
    return done();
  }
  if (op.op === "move-shot") {
    const target = scenes.findIndex((row) => row.id === op.scene);
    if (target < 0) return fail("That scene is no longer in the plan.");
    if (scene.shots.length === 1) return fail(`${label} is the only shot of Scene ${where.scene + 1}. Move the scene itself, or leave one shot in it.`);
    const into = scenes[target], from = unitOf(scene.unitId), to = unitOf(into.unitId);
    if (from.unitId !== to.unitId && from.listed !== to.listed) return fail(`${label} can move only between scenes whose shot lists are both written.`);
    if (from.unitId !== to.unitId && unitShots(to.unitId) >= 64) return fail("A part of the story holds at most 64 shots.");
    scene.shots.splice(where.index, 1);
    if (!Number.isSafeInteger(op.index) || op.index < 0 || op.index > into.shots.length) return fail("That is not a place in the scene.");
    into.shots.splice(op.index, 0, shot);
    return done();
  }
  if (op.op === "duplicate-shot" || op.op === "split-shot") {
    if (unitShots(scene.unitId) >= 64) return fail("A part of the story holds at most 64 shots.");
    const copy: FilmDraftShot = { ...shot, key: `new-${at}`, copy: true, absorbed: [] };
    if (op.op === "split-shot") {
      if (!Number.isSafeInteger(op.frames) || op.frames < bounds.minFrames || shot.frames - op.frames < bounds.minFrames) return fail(`Each half of a split holds at least ${seconds(bounds.minFrames)}; ${label} holds ${seconds(shot.frames)}.`);
      scene.shots[where.index] = { ...shot, frames: op.frames };
      scene.shots.splice(where.index + 1, 0, { ...copy, frames: shot.frames - op.frames });
    } else scene.shots.splice(where.index + 1, 0, copy);
    return done();
  }
  if (op.op === "merge-next") {
    const next = scene.shots[where.index + 1];
    if (!next) return fail(`${label} is the last shot of its scene; there is no next shot in it to merge.`);
    if (shot.frames + next.frames > bounds.maxFrames) return fail(`Together they would hold ${seconds(shot.frames + next.frames)}; a shot holds at most ${seconds(bounds.maxFrames)}.`);
    scene.shots[where.index] = { ...shot, frames: shot.frames + next.frames, absorbed: [...shot.absorbed, ...(next.copy ? [] : [next.key]), ...next.absorbed] };
    scene.shots.splice(where.index + 1, 1);
    return done();
  }
  /* remove-shot */
  if (scene.shots.length === 1) return fail(`${label} is the only shot of Scene ${where.scene + 1}; a scene keeps at least one.`);
  scene.shots.splice(where.index, 1);
  return done();
}

/** The whole list, in order; the first operation that cannot apply stops it. */
export function applyFilmDraftOps(structure: FilmDraftStructure, ops: readonly FilmDraftOp[], built: ReadonlySet<string> = new Set()): FilmDraftApplied {
  if (ops.length > FILM_DRAFT_MAX_OPS) return { ok: false, at: FILM_DRAFT_MAX_OPS, error: `A draft holds at most ${FILM_DRAFT_MAX_OPS} changes; accept or discard it first.` };
  let current = structure;
  for (const [at, op] of ops.entries()) {
    const next = applyFilmDraftOp(current, op, at, built);
    if (!next.ok) return next;
    current = next.structure;
  }
  return { ok: true, structure: current };
}

/* ------------------------------------------------------------------ reading a draft */

export interface FilmDraftSceneTiming { readonly id: string; readonly title: string | null; readonly before: number | null; readonly after: number | null; readonly numberBefore: number | null; readonly numberAfter: number | null }
export interface FilmDraftTiming {
  readonly scenes: readonly FilmDraftSceneTiming[];
  readonly beforeFrames: number;
  readonly afterFrames: number;
  readonly targetFrames: number | null;
  /** What stands between this draft and Accept in its timing, in the artist's words. */
  readonly refusals: readonly string[];
}
const total = (structure: FilmDraftStructure) => structure.scenes.reduce((sum, scene) => sum + scene.shots.reduce((inner, shot) => inner + shot.frames, 0), 0);
const sceneFrames = (scene: FilmDraftScene) => scene.shots.reduce((sum, shot) => sum + shot.frames, 0);

/** "0:24", "1:02.5": the clock at tenths when it is not a whole second. */
export function filmDraftClock(frames: number, fps: number): string {
  const tenths = Math.round((frames / fps) * 10), minutes = Math.floor(tenths / 600), rest = tenths - minutes * 600;
  return `${minutes}:${String(Math.floor(rest / 10)).padStart(2, "0")}${rest % 10 ? `.${rest % 10}` : ""}`;
}

/** Each scene's length before and after, the film's against its target, and the timing rules the draft breaks. */
export function filmDraftTiming(before: FilmDraftStructure, after: FilmDraftStructure): FilmDraftTiming {
  const clock = (frames: number) => filmDraftClock(frames, after.fps);
  const ids = [...new Set([...before.scenes.map((scene) => scene.id), ...after.scenes.map((scene) => scene.id)])];
  const scenes = ids.map((id): FilmDraftSceneTiming => {
    const a = before.scenes.find((scene) => scene.id === id), b = after.scenes.find((scene) => scene.id === id);
    return { id, title: (b ?? a)?.title ?? null, before: a ? sceneFrames(a) : null, after: b ? sceneFrames(b) : null,
      numberBefore: a ? sceneNumber(before, id) : null, numberAfter: b ? sceneNumber(after, id) : null };
  });
  const refusals: string[] = [];
  for (const unit of after.units) {
    if (unit.timing !== "declared") continue;
    const frames = after.scenes.filter((scene) => scene.unitId === unit.unitId).reduce((sum, scene) => sum + sceneFrames(scene), 0);
    if (frames !== unit.frames) refusals.push(`Part ${unit.number} of your story runs ${clock(unit.frames)}, a length your story sets; its shots now add up to ${clock(frames)}. Change a hold so they add up again, or change the length in your story on Brief.`);
  }
  const afterFrames = total(after);
  if (after.targetFrames !== null && afterFrames !== after.targetFrames) {
    const gap = afterFrames - after.targetFrames, by = Math.round((Math.abs(gap) / after.fps) * 100) / 100;
    refusals.push(`The film would run ${clock(afterFrames)}: ${by} s ${gap > 0 ? "over" : "short of"} your ${clock(after.targetFrames)}. Accept waits until the holds add up to it: change another hold to match, or tick "keep the film's length" on the shot's Plan row.`);
  }
  return { scenes, beforeFrames: total(before), afterFrames, targetFrames: after.targetFrames, refusals };
}

/** Where every shot of `before` and `after` stands: its number, its scene and its hold. */
export interface FilmDraftPlace { readonly number: number; readonly scene: string; readonly sceneNumber: number; readonly frames: number; readonly startFrame: number }
export function filmDraftPlaces(structure: FilmDraftStructure): ReadonlyMap<string, FilmDraftPlace> {
  const places = new Map<string, FilmDraftPlace>();
  let number = 0, start = 0;
  structure.scenes.forEach((scene, index) => { for (const shot of scene.shots) { places.set(shot.key, { number: ++number, scene: scene.id, sceneNumber: index + 1, frames: shot.frames, startFrame: start }); start += shot.frames; } });
  return places;
}

/**
 * THE TRAY'S LINES (spec §2.2): what each operation does, in the artist's words, numbered as the film stands before the
 * draft, then each scene whose length moves and the film's length. Every new hold is said; nothing is implied.
 */
export function filmDraftLines(before: FilmDraftStructure, ops: readonly FilmDraftOp[], built: ReadonlySet<string> = new Set()): string[] {
  const lines: string[] = [];
  const name = (structure: FilmDraftStructure, key: string) => {
    const place = filmDraftPlaces(structure).get(key), shot = structure.scenes.flatMap((scene) => scene.shots).find((row) => row.key === key);
    return `${place ? String(place.number).padStart(2, "0") : "A shot"}${shot?.title ? ` “${shot.title}”` : ""}`;
  };
  const sceneName = (structure: FilmDraftStructure, id: string) => { const n = sceneNumber(structure, id), scene = structure.scenes[n - 1]; return `Scene ${n}${scene?.title ? ` “${scene.title}”` : ""}`; };
  const seconds = (frames: number) => `${Math.round((frames / before.fps) * 10) / 10} s`;
  let current = before;
  for (const [at, op] of ops.entries()) {
    const next = applyFilmDraftOp(current, op, at, built);
    if (!next.ok) { lines.push(`Not applied: ${next.error}`); break; }
    if (op.op === "move-shot") {
      const from = filmDraftPlaces(current).get(op.shot)!, to = filmDraftPlaces(next.structure).get(op.shot)!;
      const scene = next.structure.scenes[to.sceneNumber - 1], neighbour = scene.shots[scene.shots.findIndex((shot) => shot.key === op.shot) - 1];
      lines.push(`${name(current, op.shot)} moves ${from.scene === to.scene ? `within ${sceneName(current, from.scene)}` : `from ${sceneName(current, from.scene)} to ${sceneName(current, to.scene)}`}, ${neighbour ? `after ${name(current, neighbour.key).split(" ")[0]}` : "to its start"}.`);
    } else if (op.op === "move-scene") {
      const to = sceneNumber(next.structure, op.scene);
      lines.push(`${sceneName(current, op.scene)} moves to scene ${to}.`);
    } else if (op.op === "set-hold") {
      const shot = current.scenes.flatMap((scene) => scene.shots).find((row) => row.key === op.shot)!;
      lines.push(`${name(current, op.shot)} holds ${seconds(op.frames)} (was ${seconds(shot.frames)}).`);
    } else if (op.op === "duplicate-shot") lines.push(`${name(current, op.shot)} is copied as a new shot right after it: its words, no takes.`);
    else if (op.op === "split-shot") {
      const shot = current.scenes.flatMap((scene) => scene.shots).find((row) => row.key === op.shot)!;
      lines.push(`${name(current, op.shot)} splits in two: ${seconds(op.frames)} and ${seconds(shot.frames - op.frames)}, the second a new shot with its words.`);
    } else if (op.op === "merge-next") {
      const where = locate(current, op.shot)!, row = current.scenes[where.scene].shots, nextShot = row[where.index + 1];
      lines.push(`${name(current, op.shot)} takes in ${name(current, nextShot.key)}: one shot of ${seconds(row[where.index].frames + nextShot.frames)}; the second's words leave the film${built.has(nextShot.key) ? ", and its built Shot follows into the Out of the film bin, media kept" : ""}.`);
    } else lines.push(`${name(current, op.shot)} comes out of the film${built.has(op.shot) ? "; its built Shot follows into the Out of the film bin, media kept" : ""}.`);
    current = next.structure;
  }
  const timing = filmDraftTiming(before, current), clock = (frames: number) => filmDraftClock(frames, before.fps);
  const moved = timing.scenes.filter((scene) => scene.before !== scene.after && scene.before !== null && scene.after !== null);
  const film = timing.beforeFrames === timing.afterFrames ? `film ${clock(timing.afterFrames)} (unchanged)` : `film ${clock(timing.beforeFrames)} → ${clock(timing.afterFrames)}`;
  lines.push([...moved.map((scene) => `Scene ${scene.numberAfter} ${clock(scene.before!)} → ${clock(scene.after!)}`), film].join(" · "));
  return lines;
}

/** A draft that only reorders: no hold, word, shot count or scene length changes. Such a draft may accept from the tray. */
export function filmDraftIsOrderOnly(ops: readonly FilmDraftOp[]): boolean {
  return ops.length > 0 && ops.every((op) => op.op === "move-shot" || op.op === "move-scene");
}

/**
 * FIT HOLDS TO THE SONG'S BARS (spec §1.4, "Fit holds to the song ▸": a plan draft that shows every new hold). Each cut
 * inside a part of the story moves to the nearest bar line that keeps every hold a take that can render; the part's
 * own length never changes, so neither does the film's. A cut no bar line can take stays where it is. Returns one
 * `set-hold` per hold that changes, for the tray to list.
 */
export function filmDraftFitToBars(structure: FilmDraftStructure, barSeconds: readonly number[]): { readonly ops: readonly FilmDraftOp[]; readonly kept: number } {
  const { fps } = structure, bounds = filmPlanShotBounds(fps);
  const bars = [...new Set(barSeconds.filter((time) => Number.isFinite(time) && time >= 0).map((time) => Math.round(time * fps)))].sort((a, b) => a - b);
  const ops: FilmDraftOp[] = [];
  let kept = 0, unitStart = 0;
  if (bars.length < 2) return { ops, kept };
  /* A cut moves only to a bar line within half a bar of it: the nearest line, never one bars away. */
  const gaps = bars.slice(1).map((bar, at) => bar - bars[at]).sort((a, b) => a - b), reach = gaps[Math.floor(gaps.length / 2)] / 2;
  for (const unit of structure.units) {
    const shots = structure.scenes.filter((scene) => scene.unitId === unit.unitId).flatMap((scene) => scene.shots);
    const end = unitStart + shots.reduce((sum, shot) => sum + shot.frames, 0);
    const cuts: number[] = [unitStart];
    let original = unitStart;
    for (let at = 0; at < shots.length - 1; at++) {
      original += shots[at].frames;
      const left = shots.length - 1 - at, prev = cuts[cuts.length - 1];
      const fits = (cut: number) => cut - prev >= bounds.minFrames && cut - prev <= bounds.maxFrames && end - cut >= left * bounds.minFrames && end - cut <= left * bounds.maxFrames;
      const candidates = bars.filter((bar) => bar > prev && bar < end && Math.abs(bar - original) <= reach && fits(bar)).sort((a, b) => Math.abs(a - original) - Math.abs(b - original) || a - b);
      const chosen = candidates[0] ?? (fits(original) ? original : null);
      if (chosen === null || chosen === original) kept++;
      cuts.push(chosen ?? original);
    }
    cuts.push(end);
    shots.forEach((shot, at) => { const frames = cuts[at + 1] - cuts[at]; if (frames !== shot.frames) ops.push({ op: "set-hold", shot: shot.key, frames }); });
    unitStart = end;
  }
  return { ops, kept };
}

/** A parsed operation list from a request body, or why it is not one. Every field is checked; nothing is coerced. */
export function parseFilmDraftOps(value: unknown): FilmDraftOp[] | string {
  if (!Array.isArray(value) || value.length < 1 || value.length > FILM_DRAFT_MAX_OPS) return `ops must be a list of 1-${FILM_DRAFT_MAX_OPS} changes.`;
  const key = (row: Record<string, unknown>, name: string) => typeof row[name] === "string" && (row[name] as string).length > 0 && (row[name] as string).length <= 300;
  const count = (row: Record<string, unknown>, name: string) => Number.isSafeInteger(row[name]) && (row[name] as number) >= 0;
  const out: FilmDraftOp[] = [];
  for (const [at, entry] of value.entries()) {
    const row = record(entry);
    const fields = (names: readonly string[]) => !!row && Object.keys(row).length === names.length && names.every((name) => Object.hasOwn(row, name));
    if (!row || !FILM_DRAFT_OPS.includes(row.op as typeof FILM_DRAFT_OPS[number])) return `ops[${at}] is not a change a draft can make.`;
    const op = row.op as FilmDraftOp["op"];
    const ok = op === "move-shot" ? fields(["op", "shot", "scene", "index"]) && key(row, "shot") && key(row, "scene") && count(row, "index")
      : op === "move-scene" ? fields(["op", "scene", "index"]) && key(row, "scene") && count(row, "index")
        : op === "set-hold" || op === "split-shot" ? fields(["op", "shot", "frames"]) && key(row, "shot") && count(row, "frames")
          : fields(["op", "shot"]) && key(row, "shot");
    if (!ok) return `ops[${at}] (${op}) has missing, extra or malformed fields.`;
    out.push(row as unknown as FilmDraftOp);
  }
  return out;
}

/* ------------------------------------------------------------------ the draft in the browser */

interface DraftArtifactRow {
  readonly id: string; readonly kind: string; readonly key: string; readonly version: number; readonly status: string;
  readonly stale?: boolean; readonly content: unknown; readonly contentSha?: string; readonly metrics?: unknown;
}
/** The accepted versions a draft is made against: what Review and accept send back as `base`. */
export interface FilmDraftBase {
  readonly scenes: { readonly artifactId: string; readonly contentSha: string };
  readonly shots: Readonly<Record<string, { readonly artifactId: string; readonly contentSha: string }>>;
}
export type FilmDraftFoundation =
  | { readonly editable: true; readonly base: FilmDraftBase; readonly version: number; readonly structure: FilmDraftStructure;
    /** The accepted timing came from a plan change, which Undo accept can reverse. */
    readonly undoable: boolean }
  | { readonly editable: false; readonly why: string };

/**
 * WHAT A DRAFT IS MADE AGAINST, read from the planning versions the Board already holds: the accepted, current scene
 * timing and every accepted, current shot list. Not editable (and why, in the artist's words) while the timing waits for
 * the artist, is out of date, or has a length still open.
 */
export function filmDraftFoundation(artifacts: readonly DraftArtifactRow[] | null | undefined): FilmDraftFoundation {
  const rows = artifacts ?? [];
  const scenes = rows.find((row) => row.kind === "film.scenes" && row.key === "" && row.status === "accepted");
  if (!scenes || !scenes.contentSha) return { editable: false, why: "Rearranging opens once you accept the scene timing." };
  if (scenes.stale) return { editable: false, why: "The accepted timing is out of date; bring it up to date before rearranging." };
  if (rows.some((row) => row.kind === "film.scenes" && row.key === "" && row.status === "draft" && !row.stale && row.version > scenes.version)) {
    return { editable: false, why: "A newer timing waits for you; accept or set it aside before rearranging." };
  }
  const lists = new Map<string, DraftArtifactRow>();
  for (const row of rows) if (row.kind === "film.shots" && row.status === "accepted" && !row.stale && row.contentSha) lists.set(row.key, row);
  const structure = filmDraftStructure(scenes.content, new Map([...lists].map(([unit, row]) => [unit, row.content])));
  if (!structure) return { editable: false, why: "The timing has a length still open or off its target; the Director finishes it first." };
  const shots = Object.fromEntries(structure.units.filter((unit) => lists.has(unit.unitId)).map((unit) => [unit.unitId, { artifactId: lists.get(unit.unitId)!.id, contentSha: lists.get(unit.unitId)!.contentSha! }]));
  const edit = record(record(scenes.metrics)?.structureEdit);
  return { editable: true, base: { scenes: { artifactId: scenes.id, contentSha: scenes.contentSha }, shots }, version: scenes.version, structure, undoable: !!record(edit?.base) };
}

/** The plan shot ids with a built Shot: a draft moves them but never takes one out of the film. */
export function filmDraftBuiltKeys(panels: readonly { readonly id: string; readonly film?: unknown }[], shots: readonly { readonly storyboardPanelId?: string | null; readonly film?: { readonly shotId?: string } | null }[]): Set<string> {
  const byPanel = new Map(panels.map((panel) => [panel.id, record(panel.film)?.shotId]));
  return new Set(shots.flatMap((shot) => [shot.storyboardPanelId ? byPanel.get(shot.storyboardPanelId) : undefined, shot.film?.shotId].filter((id): id is string => typeof id === "string" && !!id)));
}

/** The draft key of the shot a plan address names (its story unit and its slot there), on the given plan. */
export function filmDraftKeyAt(structure: FilmDraftStructure, unitId: string, slot: number): string | null {
  return structure.scenes.filter((scene) => scene.unitId === unitId).flatMap((scene) => scene.shots)[slot]?.key ?? null;
}

/**
 * THE TIMELINE'S "AFTER" (spec §2.2: "the timeline shows the after state, with a striped draft edge on the moved
 * slots"). The plan preview laid out as the draft has it: scenes in their new order, each shot at its new place and
 * hold, a copy shown with its source's placeholder. Every shot keeps the accepted plan's address and frames, so the
 * timeline still finds its panel, its sketch and its Shot; `draft` says what moved.
 */
export function filmPlanPreviewWithDraft(preview: FilmPlanPreview, before: FilmDraftStructure, after: FilmDraftStructure, ops: readonly FilmDraftOp[]): FilmPlanPreview {
  const fps = preview.fps, address = new Map<string, { unitId: string; slot: number }>();
  for (const unit of before.units) before.scenes.filter((scene) => scene.unitId === unit.unitId).flatMap((scene) => scene.shots).forEach((shot, slot) => address.set(shot.key, { unitId: unit.unitId, slot }));
  const placeholders = new Map(preview.scenes.flatMap((scene) => scene.shots.map((shot) => [`${shot.sceneId}\u0000${shot.slot}`, shot] as const)));
  const was = filmDraftPlaces(before), now = filmDraftPlaces(after), moved = filmDraftMovedKeys(ops, after);
  let start = 0;
  const scenes = after.scenes.flatMap((scene, index): FilmPlanScenePreview[] => {
    const base = preview.scenes.find((row) => row.id === scene.id);
    if (!base) return [];
    const sceneStart = start;
    const shots = scene.shots.flatMap((shot, at): FilmPlanShotPlaceholder[] => {
      const from = address.get(shot.copy ? shot.source : shot.key), placeholder = from ? placeholders.get(`${from.unitId}\u0000${from.slot}`) : undefined;
      if (!placeholder) return [];
      const seconds = shot.frames / fps, row: FilmPlanShotPlaceholder = { ...placeholder, number: at + 1, startSeconds: start / fps, seconds,
        draft: { key: shot.key, copy: shot.copy, changed: shot.copy || moved.has(shot.key) || was.get(shot.key)?.scene !== now.get(shot.key)?.scene || was.get(shot.key)?.frames !== shot.frames } };
      start += shot.frames;
      return [row];
    });
    return [{ ...base, number: index + 1, startSeconds: sceneStart / fps, seconds: (start - sceneStart) / fps, places: [...new Set(shots.map((shot) => shot.placeName))], shots }];
  });
  const total = start, target = after.targetFrames;
  return { ...preview, totalSeconds: total / fps, fit: target === null ? "no-target" : total === target ? "fits" : total < target ? "short" : "long",
    shotCount: scenes.reduce((sum, scene) => sum + scene.shots.length, 0), scenes };
}

/** The shots a draft's operations MOVED (a dragged shot, every shot of a dragged scene), not the ones that shifted along. */
export function filmDraftMovedKeys(ops: readonly FilmDraftOp[], after: FilmDraftStructure): Set<string> {
  const moved = new Set<string>();
  for (const op of ops) {
    if (op.op === "move-shot") moved.add(op.shot);
    if (op.op === "move-scene") for (const shot of after.scenes.find((scene) => scene.id === op.scene)?.shots ?? []) moved.add(shot.key);
  }
  return moved;
}
