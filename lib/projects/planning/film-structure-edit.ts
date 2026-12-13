/**
 * A PLAN DRAFT, COMPILED (spec §2.2-2.4, P2). The artist's operation list (`film-plan-draft.ts`) applied to the accepted
 * scene timing and every unit's accepted shot list gives a NEW timing and NEW shot lists, each read back by the very
 * readers every stored version is checked with: `recompileFilmScenePlan` for the timing, `compileFilmShotPlanWithIds`
 * and `createFilmShotProposal` for each shot list, which recompose every shot's exact words. Nothing here writes; the
 * planning route records what this returns as one accepted artist edit of every artifact, or nothing.
 *
 * A SHOT KEEPS ITS ID, so a moved shot keeps its words and its sketch seed byte for byte (the composer keys both on the
 * id): only its place, its hold and its frames change. A copy (duplicate, split) gets a freshly minted id, hashed from
 * the shot it copies, the shot list version it was made against and the operation that made it, so no copy can take an
 * id a Shot or panel still carries. A Director scene keeps its id too: an earlier timing's derived ids are written into
 * the new version (they land in the stored plan only now, when it is rewritten).
 *
 * THE REVIEW reads the change against the project: every shot's place, scene, frames and hold before and after, the exact
 * recomposed text where it moves, and the consequences (spec §2.2), each marked out of date and kept, never cleared: a
 * built Shot's place (which the Shot order proposal, not this draft, will change), a built Shot leaving the plan (its Shot
 * follows into the "Out of the film" bin with that proposal, P3; its panel's removal is confirmed here like a hand-edited
 * one, and two merged shots that both have clips are refused), a clip whose length no longer meets
 * its hold, a kept bridge whose landing is no longer next, a landing still edited from a shot no longer before it, the
 * sketches, the board's approval; and what refuses: a panel being sketched, a panel edited by hand and not confirmed.
 */
import { applyFilmDraftOps, filmDraftPlaces, filmDraftStructure, filmDraftTiming, type FilmDraftOp, type FilmDraftScene, type FilmDraftStructure } from "@/lib/projects/film-plan-draft";
import { parseFilmPanelMetadata } from "@/lib/projects/film-board-types";
import type { Project, Shot } from "@/lib/projects/types";
import { storyboardPanelArtistTouched } from "./compose-panel";
import { compileFilmShotPlanWithIds, readFilmShotPlan, recompileFilmScenePlan, type FilmPlanMaterial, type FilmPlannedDialogueV1, type FilmScenePlanV1, type FilmShotPlanV1 } from "./film-plan";
import { filmShotVisualAnswer } from "./film-blocking";
import { createFilmShotProposal, filmPreviewContextOf, type FilmShotProposalV1 } from "./film-shot-proposal";
import { planningJsonValue, planningSha } from "./staleness";

/** One unit's accepted shot list, as the draft was made against it. */
export interface FilmPlanShotList { readonly artifactId: string; readonly proposal: FilmShotProposalV1 }
export interface FilmPlanState { readonly scenePlan: FilmScenePlanV1; readonly shots: ReadonlyMap<string, FilmPlanShotList> }
export interface FilmPlanChange {
  readonly scenePlan: FilmScenePlanV1;
  /** Every unit whose shot list is written, recomposed against the new timing. */
  readonly shots: ReadonlyMap<string, FilmShotProposalV1>;
  readonly before: FilmDraftStructure;
  /** The new plan, its copies under their minted ids. */
  readonly after: FilmDraftStructure;
  /** A copy's draft key (`new-<n>`) to the id it was minted as. */
  readonly minted: Readonly<Record<string, string>>;
}
export type FilmPlanCompiled = { readonly ok: true; readonly change: FilmPlanChange } | { readonly ok: false; readonly refusals: readonly string[]; readonly before: FilmDraftStructure | null; readonly after: FilmDraftStructure | null };

/** The draft's view of a plan: its timing and each unit's shot list. */
export function filmPlanStructure(state: FilmPlanState): FilmDraftStructure | null {
  return filmDraftStructure(state.scenePlan, new Map([...state.shots].map(([unit, list]) => [unit, list.proposal])));
}

/** A copy's id: never a derived slot id, never another copy's, whatever the history of the shot list. */
function mintShotId(scenePlan: FilmScenePlanV1, unitId: string, copyOf: string, baseArtifactId: string, key: string): string {
  return `film-shot-${planningSha(planningJsonValue({ sourceSha256: scenePlan.sourceSha256, clockSha256: scenePlan.clockSha256, castPolicySha256: scenePlan.castPolicySha256,
    sceneId: unitId, copyOf, shotList: baseArtifactId, draft: key }))}`;
}
const problem = (error: string) => error.replace(/^The Film (scene proposal|shots|recorded Film shots): /, "");

/**
 * The draft applied and compiled. `built`: the keys of shots with a built Shot (a draft never takes one out of the film).
 * Refusals are in the artist's words: what stands between the draft and its accept.
 */
export function compileFilmPlanDraft(input: { readonly state: FilmPlanState; readonly material: FilmPlanMaterial; readonly ops: readonly FilmDraftOp[]; readonly built?: ReadonlySet<string> }): FilmPlanCompiled {
  const { state, material } = input;
  const before = filmPlanStructure(state);
  if (!before) return { ok: false, refusals: ["The accepted scene timing has a length still open or off its target. Finish the timing before rearranging it."], before: null, after: null };
  const applied = applyFilmDraftOps(before, input.ops, input.built);
  if (!applied.ok) return { ok: false, refusals: [`Change ${applied.at + 1}: ${applied.error}`], before, after: null };
  const draft = applied.structure, timing = filmDraftTiming(before, draft);
  if (timing.refusals.length) return { ok: false, refusals: timing.refusals, before, after: draft };

  /* The new timing, in the recorded shape: units in the story's order, each Director scene under the id it keeps. */
  const slotRows = (scene: FilmDraftScene) => scene.shots.map((shot) => ({ durationFrames: shot.frames, placeId: shot.placeId, intention: shot.intention }));
  const proposal = { version: 1, scenes: state.scenePlan.scenes.map((unit) => {
    const scenes = draft.scenes.filter((scene) => scene.unitId === unit.sceneId), frames = scenes.reduce((sum, scene) => sum + scene.shots.reduce((inner, shot) => inner + shot.frames, 0), 0);
    const timing = unit.timing.origin === "declared" ? { origin: "declared" } : unit.timing.origin === "proposed" ? { origin: "proposed", durationFrames: frames, reason: unit.timing.reason } : unit.timing;
    return unit.sequences
      ? { sceneId: unit.sceneId, timing, intention: unit.intention, sequences: scenes.map((scene) => ({ id: scene.id, title: scene.title, intention: scene.intention, slots: slotRows(scene) })) }
      : { sceneId: unit.sceneId, timing, intention: unit.intention, slots: scenes.flatMap(slotRows) };
  }) };
  const compiled = recompileFilmScenePlan(proposal, material);
  if (!compiled.ok) return { ok: false, refusals: [problem(compiled.error)], before, after: draft };
  const scenePlan = compiled.value;
  if (scenePlan.status !== "ready") return { ok: false, refusals: [scenePlan.conflicts.join(" ") || "The new timing does not resolve every length."], before, after: draft };

  /* Each written shot list again, in its new order: every shot under the id it keeps, a copy under a minted one. */
  const baseShots = new Map<string, { readonly shot: FilmShotPlanV1["shots"][number]; readonly list: FilmPlanShotList }>();
  for (const list of state.shots.values()) for (const shot of list.proposal.plan.shots) baseShots.set(shot.id, { shot, list });
  const minted: Record<string, string> = {}, shots = new Map<string, FilmShotProposalV1>(), refusals: string[] = [];
  for (const unit of scenePlan.scenes) {
    const list = state.shots.get(unit.sceneId);
    if (!list) continue;
    const order = draft.scenes.filter((scene) => scene.unitId === unit.sceneId).flatMap((scene) => scene.shots);
    const bindings = new Map<string, FilmPlannedDialogueV1["speakerBinding"]>();
    if (order.some((entry) => !baseShots.has(entry.source) || entry.absorbed.some((key) => !baseShots.has(key)))) { refusals.push(`Part ${unit.sceneNumber} of your story: a shot of the draft names no accepted shot.`); continue; }
    /* A list planned from a blocking (version 2) is rewritten as one, against that same blocking, and never mixed with older shots. */
    const version = list.proposal.plan.version === 2 ? 2 : 1;
    if (order.some((entry) => (baseShots.get(entry.source)!.list.proposal.plan.version === 2 ? 2 : 1) !== version)) {
      refusals.push(`Part ${unit.sceneNumber} of your story: shots planned from a blocking and shots planned before it cannot share one part of the story.`); continue;
    }
    const rows = order.map((entry, slot) => {
      const base = baseShots.get(entry.source)!;
      const id = entry.copy ? (minted[entry.key] = mintShotId(scenePlan, unit.sceneId, entry.source, list.artifactId, entry.key)) : entry.key;
      const speaking = [...(entry.copy ? [] : [base.shot]), ...entry.absorbed.map((key) => baseShots.get(key)!.shot)];
      for (const shot of speaking) for (const line of shot.dialogue) bindings.set(line.line.id, line.speakerBinding);
      const owned = speaking.flatMap((shot) => shot.dialogue.map((line) => line.line.id));
      const coverage = entry.copy ? [] : [...new Set(speaking.flatMap((shot) => shot.coverageLineIds))].filter((line) => !owned.includes(line));
      return { id, slot, title: base.shot.title, visual: version === 2 ? filmShotVisualAnswer(base.shot.visual) : base.shot.visual,
        ...(version === 2 ? { continuity: base.shot.continuity } : {}), dialogueLineIds: owned, coverageLineIds: coverage };
    });
    const plan = compileFilmShotPlanWithIds({ version, sceneId: unit.sceneId, shots: rows }, scenePlan, material, version === 2 ? list.proposal.plan.blocking : null);
    if (!plan.ok) { refusals.push(shotRefusal(plan.error)); continue; }
    const bound = readFilmShotPlan({ ...plan.value, shots: plan.value.shots.map((shot) => ({ ...shot, dialogue: shot.dialogue.map((line) => ({ ...line, speakerBinding: bindings.get(line.line.id) ?? line.speakerBinding })) })) }, scenePlan, material);
    if (!bound.ok) { refusals.push(problem(bound.error)); continue; }
    const preview = list.proposal.preview;
    const made = createFilmShotProposal(bound.value, scenePlan, material, filmPreviewContextOf(preview));
    if (!made.ok) { refusals.push(`Part ${unit.sceneNumber} of your story: ${problem(made.error)}`); continue; }
    shots.set(unit.sceneId, made.value);
  }
  if (refusals.length) return { ok: false, refusals, before, after: draft };
  const after: FilmDraftStructure = { ...draft, scenes: draft.scenes.map((scene) => ({ ...scene, shots: scene.shots.map((shot) => minted[shot.key] ? { ...shot, key: minted[shot.key] } : shot) })) };
  return { ok: true, change: { scenePlan, shots, before, after, minted } };
}

/** The shot list's own refusal, said about the draft: a line of dialogue out of the story's order, or dropped. */
function shotRefusal(error: string): string {
  if (/^The Film shots: blocking /.test(error)) return "This part of your story is blocked shot by shot: where everyone stands is planned for its shots as they are. Rearranging them needs the blocking planned again; ask the Director to block it again, or keep its shots where they are.";
  if (/dialogueLineIds/.test(error)) return "A line of dialogue would be spoken out of your story's order, or by no shot. Each line keeps its place: move the shots that speak them in their order, and keep the shot that speaks a line in the film.";
  if (/placeId/.test(error)) return "A shot would move into a part of the story its place does not belong to.";
  return problem(error);
}

/* ------------------------------------------------------------------ the review */

export interface FilmPlanRowPlace { readonly number: number; readonly sceneId: string; readonly sceneNumber: number; readonly sceneTitle: string | null; readonly startFrame: number; readonly frames: number; readonly timing: "declared" | "proposed" }
export interface FilmPlanRowText { readonly field: "sketch" | "still" | "motion" | "seed"; readonly before: string | null; readonly after: string | null }
export interface FilmPlanRow {
  readonly key: string;
  readonly title: string | null;
  /** The shot a new one copies. */
  readonly copyOf: string | null;
  readonly before: FilmPlanRowPlace | null;
  readonly after: FilmPlanRowPlace | null;
  /** Each recomposed field that changes (all of them, for a new shot). Empty: its words and seed are byte for byte the same. */
  readonly text: readonly FilmPlanRowText[];
}
export type FilmPlanConsequenceKind = "built" | "clip" | "bridge" | "landing" | "sketch" | "new" | "removed" | "approval" | "hand-edited" | "busy";
export interface FilmPlanConsequence { readonly kind: FilmPlanConsequenceKind; readonly key: string | null; readonly text: string }
export interface FilmPlanReview {
  readonly fps: number;
  readonly beforeFrames: number;
  readonly afterFrames: number | null;
  readonly targetFrames: number | null;
  readonly scenes: readonly { readonly id: string; readonly title: string | null; readonly numberBefore: number | null; readonly numberAfter: number | null; readonly before: number | null; readonly after: number | null }[];
  readonly rows: readonly FilmPlanRow[];
  readonly consequences: readonly FilmPlanConsequence[];
  /** What stands between this change and its accept. Empty: it can be accepted. */
  readonly refusals: readonly string[];
  /** Panels the accept replaces (edited by hand) or removes (with a built Shot): the accept must name each one in `confirm`. */
  readonly confirm: readonly { readonly panelId: string; readonly label: string }[];
  /** No words, holds, shots or scene lengths change: the order alone. */
  readonly orderOnly: boolean;
}

type Texts = ReadonlyMap<string, { readonly sketch: string; readonly still: string; readonly motion: string; readonly seed: number }>;
function textsOf(lists: Iterable<FilmShotProposalV1>): Texts {
  const out = new Map<string, { sketch: string; still: string; motion: string; seed: number }>();
  for (const list of lists) for (const shot of list.preview.shots) out.set(shot.shotId, { sketch: shot.sketchPrompt, still: shot.stillInstruction, motion: shot.motionInstruction, seed: shot.seed });
  return out;
}
const unitTiming = (structure: FilmDraftStructure, unitId: string) => structure.units.find((unit) => unit.unitId === unitId)?.timing ?? "proposed";

function rowPlaces(structure: FilmDraftStructure): Map<string, FilmPlanRowPlace & { readonly title: string | null; readonly copyOf: string | null }> {
  const places = filmDraftPlaces(structure), out = new Map<string, FilmPlanRowPlace & { title: string | null; copyOf: string | null }>();
  for (const scene of structure.scenes) for (const shot of scene.shots) {
    const place = places.get(shot.key)!;
    out.set(shot.key, { number: place.number, sceneId: scene.id, sceneNumber: place.sceneNumber, sceneTitle: scene.title, startFrame: place.startFrame, frames: shot.frames,
      timing: unitTiming(structure, scene.unitId), title: shot.title, copyOf: shot.copy ? shot.source : null });
  }
  return out;
}

/**
 * EVERY SHOT BEFORE AND AFTER, with its consequences (spec §2.2). `before` and `after` are two plans of one film (the
 * accepted one and the draft's, or the accepted one and the version an undo restores); `texts` their recomposed words.
 */
export function reviewFilmPlanChange(input: {
  readonly project: Pick<Project, "shots" | "storyboardBoard">;
  readonly before: FilmDraftStructure;
  readonly after: FilmDraftStructure | null;
  readonly beforeLists: Iterable<FilmShotProposalV1>;
  readonly afterLists: Iterable<FilmShotProposalV1> | null;
  readonly refusals: readonly string[];
  readonly confirmed?: readonly string[];
}): FilmPlanReview {
  const { project, before, after } = input, fps = before.fps, board = project.storyboardBoard ?? null;
  const seconds = (frames: number) => `${Math.round((frames / fps) * 10) / 10} s`, nth = (n: number) => String(n).padStart(2, "0");
  const was = rowPlaces(before), now = after ? rowPlaces(after) : new Map<string, ReturnType<typeof rowPlaces> extends Map<string, infer V> ? V : never>();
  const textBefore = textsOf(input.beforeLists), textAfter = input.afterLists ? textsOf(input.afterLists) : new Map() as Texts;
  const keys = [...new Set([...now.keys(), ...was.keys()])];
  const rows: FilmPlanRow[] = keys.map((key) => {
    const a = was.get(key) ?? null, b = now.get(key) ?? null, source = b?.copyOf ?? key;
    const then = textBefore.get(a ? key : source), next = textAfter.get(key);
    const text: FilmPlanRowText[] = [];
    if (b && next && after) {
      for (const field of ["sketch", "still", "motion"] as const) if (!a || then?.[field] !== next[field]) text.push({ field, before: a ? then?.[field] ?? null : null, after: next[field] });
      if (!a || then?.seed !== next.seed) text.push({ field: "seed", before: a && then ? String(then.seed) : null, after: String(next.seed) });
    }
    const place = (row: typeof a) => row ? { number: row.number, sceneId: row.sceneId, sceneNumber: row.sceneNumber, sceneTitle: row.sceneTitle, startFrame: row.startFrame, frames: row.frames, timing: row.timing } : null;
    return { key, title: (b ?? a)?.title ?? null, copyOf: b?.copyOf ?? null, before: place(a), after: place(b), text };
  }).sort((x, y) => (x.after?.number ?? Infinity) - (y.after?.number ?? Infinity) || (x.before?.number ?? 0) - (y.before?.number ?? 0));

  /* The board and the built Shots, joined on the plan's shot id the way the timeline joins them. */
  const panels = board?.panels ?? [];
  const panelOf = new Map(panels.flatMap((panel) => { const film = parseFilmPanelMetadata(panel.film); return film ? [[film.shotId, panel] as const] : []; }));
  const shotOf = new Map<string, Shot>();
  for (const shot of project.shots) {
    const key = (shot.storyboardPanelId ? [...panelOf].find(([, panel]) => panel.id === shot.storyboardPanelId)?.[0] : undefined) ?? shot.film?.shotId;
    if (key && was.has(key) && !shotOf.has(key)) shotOf.set(key, shot);
  }
  const keyOfShot = new Map([...shotOf].map(([key, shot]) => [shot.id, key]));
  const orderBefore = before.scenes.flatMap((scene) => scene.shots.map((shot) => shot.key)), orderAfter = after ? after.scenes.flatMap((scene) => scene.shots.map((shot) => shot.key)) : [];
  const consequences: FilmPlanConsequence[] = [], refusals = [...input.refusals], confirm: { panelId: string; label: string }[] = [];
  const name = (key: string) => { const row = was.get(key) ?? now.get(key); return `${row ? nth(row.number) : "A shot"}${row?.title ? ` “${row.title}”` : ""}`; };
  if (after) for (const row of rows) {
    const panel = panelOf.get(row.key), built = shotOf.get(row.key);
    if (!row.before && row.after) { consequences.push({ kind: "new", key: row.key, text: row.copyOf
      ? `A new shot at ${nth(row.after.number)}, with the words of ${name(row.copyOf)}: no sketch, no still, no clip. Build adds its Shot.`
      : `${name(row.key)} comes back into the plan at ${nth(row.after.number)}, with its words. Build adds its Shot if it has none.` }); continue; }
    if (row.before && !row.after) {
      consequences.push({ kind: "removed", key: row.key, text: `${name(row.key)} comes out of the plan${panel ? ", and its panel off the board; its sketch stays in the project's files" : ""}.` });
      if (built) {
        /* The shot it merged into, if it merged: two clips cannot become one (a dissolve is made on Edit instead). */
        const into = after.scenes.flatMap((scene) => scene.shots).find((shot) => shot.absorbed.includes(row.key));
        const keeper = into ? shotOf.get(into.key) : undefined;
        if (built.clip && keeper?.clip) refusals.push(`${name(into!.key)} and ${name(row.key)} both have clips. Merging them would keep one clip for both; make a dissolve between them on Edit instead.`);
        consequences.push({ kind: "built", key: row.key, text: `${name(row.key)} is built. Its Shot keeps every still, clip and take, and leaves the film for the Out of the film bin with the Shot order proposal that follows this accept, where Put back returns it.` });
        if (panel) {
          confirm.push({ panelId: panel.id, label: name(row.key) });
          consequences.push({ kind: "built", key: row.key, text: `${name(row.key)}'s panel has a built Shot. Accepting takes the panel off the board${input.confirmed?.includes(panel.id) ? "; you confirmed it" : "; confirm it below"}.` });
        }
      }
      continue;
    }
    if (!row.before || !row.after) continue;
    const moved = row.before.number !== row.after.number || row.before.sceneId !== row.after.sceneId, held = row.before.frames !== row.after.frames, reworded = row.text.length > 0;
    if (panel?.art && (moved || held || reworded)) consequences.push({ kind: "sketch", key: row.key, text: reworded
      ? `${name(row.key)}: its sketch is kept and reads "redraw", because its words or seed change. Nothing redraws until you ask.`
      : moved ? `${name(row.key)}: its sketch moves with it, unchanged.` : `${name(row.key)}: its sketch is kept, unchanged (a hold is not part of the drawing).` });
    if (!built) continue;
    if (row.before.number !== row.after.number) consequences.push({ kind: "built", key: row.key, text: `${name(row.key)} is built. Its Shot keeps its place on Still, Motion and Edit; the Shot order proposal will move it from ${nth(row.before.number)} to ${nth(row.after.number)}. Until then the refresh reports the new order and moves nothing.` });
    else if (row.before.sceneId !== row.after.sceneId) consequences.push({ kind: "built", key: row.key, text: `${name(row.key)} is built and keeps its place; it now sits in scene ${row.after.sceneNumber}${row.after.sceneTitle ? ` “${row.after.sceneTitle}”` : ""}. Its refresh from the board brings the new scene to its Shot.` });
    if (held) consequences.push({ kind: "clip", key: row.key, text: built.clip
      ? `${name(row.key)}'s clip was made for ${seconds(row.before.frames)}; the new hold is ${seconds(row.after.frames)}. The clip is kept and reads out of date; its still is kept. A new take at the new hold is made on Motion.`
      : `${name(row.key)} is built for ${seconds(row.before.frames)}; the new hold is ${seconds(row.after.frames)}. Its refresh brings the new hold to its next take${built.keyframe ? "; its still is kept" : ""}.` });
    if (reworded) consequences.push({ kind: "built", key: row.key, text: `${name(row.key)}'s built Shot keeps the words it was built with until you refresh it from the board.` });
  }
  if (after) for (const shot of project.shots) {
    const key = keyOfShot.get(shot.id);
    if (!key) continue;
    const from = orderBefore.indexOf(key), at = orderAfter.indexOf(key);
    if (at < 0) continue;
    const landing = shot.clipLanding && shot.clipLanding.clipRunId === shot.clipRunId ? keyOfShot.get(shot.clipLanding.shotId) : undefined;
    if (landing && orderBefore[from + 1] === landing && orderAfter[at + 1] !== landing) consequences.push({ kind: "bridge", key, text: `${name(key)}'s bridge clip lands on ${name(landing)}, which would no longer follow it. The bridge is kept and reads "landing changed".` });
    const opening = shot.keyframeOpening && shot.keyframeOpening.keyframeRunId === shot.keyframeRunId ? keyOfShot.get(shot.keyframeOpening.shotId) : undefined;
    if (opening && orderBefore[from - 1] === opening && orderAfter[at - 1] !== opening) consequences.push({ kind: "landing", key, text: `${name(key)}'s still was edited from ${name(opening)}'s, which would no longer come right before it. The still is kept and reads out of date.` });
  }
  /* The sections this accept writes again: every unit whose shot list is written. What a section write refuses is said now. */
  if (after && board) {
    const units = new Set(after.units.filter((unit) => unit.listed).map((unit) => unit.number));
    const touched = panels.filter((panel) => parseFilmPanelMetadata(panel.film) && units.has(panel.sceneNumber));
    const busy = touched.filter((panel) => panel.artRunId !== null);
    if (busy.length) refusals.push(`${busy.length === 1 ? "A panel is" : `${busy.length} panels are`} being sketched right now (${busy.map((panel) => `panel ${panel.order + 1}`).join(", ")}). Wait for ${busy.length === 1 ? "it" : "them"} to finish, then accept.`);
    const confirmed = new Set(input.confirmed ?? []);
    for (const panel of touched.filter((row) => storyboardPanelArtistTouched(row))) {
      const film = parseFilmPanelMetadata(panel.film), label = film ? name(film.shotId) : `Panel ${panel.order + 1}`;
      if (!confirm.some((row) => row.panelId === panel.id)) confirm.push({ panelId: panel.id, label });
      consequences.push({ kind: "hand-edited", key: film?.shotId ?? null, text: `${label}'s panel was edited by hand. Accepting writes the plan's words back over it${confirmed.has(panel.id) ? "; you confirmed it" : "; confirm it below"}.` });
    }
    if (board.approval || board.approvedAt) consequences.push({ kind: "approval", key: null, text: "The board's approval goes out of date with its new panels: approve it again before the next Build." });
  }
  const timing = after ? filmDraftTiming(before, after) : null;
  const orderOnly = !!after && rows.every((row) => !!row.before && !!row.after && row.before.frames === row.after.frames && row.text.length === 0);
  return {
    fps, beforeFrames: timing?.beforeFrames ?? before.scenes.reduce((sum, scene) => sum + scene.shots.reduce((inner, shot) => inner + shot.frames, 0), 0),
    afterFrames: timing?.afterFrames ?? null, targetFrames: before.targetFrames,
    scenes: timing?.scenes ?? [], rows, consequences, refusals, confirm, orderOnly,
  };
}
