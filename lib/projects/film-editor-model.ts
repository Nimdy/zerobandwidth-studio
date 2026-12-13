/**
 * THE WHOLE-FILM EDITOR, READ (owner, 2026-11-19: "the proof of concept had alot more in the editor you shown in our
 * prototype"). Editor mode's main view at every stage, sketch, still and clip side by side: the film's scenes and
 * shots in order, each slot with the best picture it has reached (the clip, else the still, else the sketch), where its
 * GPU work stands in the ledger, which of its pictures are out of date, its takes, and each scene's GPU minutes.
 *
 * A PROJECTION OF PROJECTIONS, NOTHING MORE. The film's order and lengths are `filmDock`'s (the plan, else the board,
 * else the Shots), the pictures `filmSlotPicture`'s, the takes `takeStack`'s over each shot's Runs, the costs P4's
 * (`measuredRenderTime`, this machine's medians), the GPU spent this machine's telemetry rows for the shot, and the
 * out-of-date readings the existing ones: the board's stale sketches and stale from-sketch stills, a still drawn
 * before its words were bound, a clip made from an earlier still. It decides, writes and accepts nothing.
 *
 * The second half is the GESTURES' ARITHMETIC: where a dragged shot or scene lands, and the exact operations each
 * gesture becomes, a plan draft's (`FilmDraftOp`, P2) or a Shot order proposal's (`ShotOrderOp`, P3). Choosing between
 * them is the film's: a film with an editable plan changes the plan, and its built Shots follow it with one P3 proposal
 * afterwards; a film of built Shots with no plan proposes a new Shot order. Nothing here sends anything.
 *
 * Browser-safe and pure: tests/film-editor-model.test.mjs holds it.
 */
import { filmDock, type FilmDockRibbon } from "./film-dock";
import { filmSlotPicture, type FilmTimeline, type FilmTimelineLens } from "./film-timeline";
import { aboutTime, measuredRenderTime, type MeasuredRenderTime } from "./render-cost";
import { sameRef, takeStack, type TakeStackEntry, type TakeStackRun } from "./take-stack";
import { shotClipInSeconds } from "./film-clip-handle";
import type { FilmDraftOp, FilmDraftStructure } from "./film-plan-draft";
import { editActiveTrackIds, sampleEditSequence, type EditSequence, type EditSequencePlan } from "./edit-sequence";
import { editShotCutTake, editShotSoundLevel } from "./edit-sequence-updates";
import type { StoryboardPanelV1 } from "./storyboard-board-types";
import type { ComfyRef, Shot } from "./types";
import type { ViewRender } from "@/lib/telemetry/telemetry-view";
import type { FilmShotPlan, FilmPlanShotPlaceholder } from "@/lib/director/film-plan-preview";
import type { ShotOrderOp } from "@/lib/director/reorder-proposal";

/** Where a slot stands, as its chip says it: a word and a dot, never colour alone. */
export type FilmEditorState = "clip" | "rendering" | "queued" | "still" | "sketch" | "plan";
/** The counts the Cut panel shows, in the order it shows them. "plan" (nothing drawn yet) is shown only when it is not 0. */
export const FILM_EDITOR_STATES: readonly FilmEditorState[] = ["clip", "rendering", "queued", "still", "sketch", "plan"];
export const FILM_EDITOR_STATE_WORDS: Readonly<Record<FilmEditorState, string>> = {
  clip: "Clip", rendering: "Rendering", queued: "Queued", still: "Still", sketch: "Sketch", plan: "Planned",
};

type Panel = Pick<StoryboardPanelV1, "id" | "order" | "sceneNumber" | "beat" | "film" | "art" | "renderError"> & Partial<Pick<StoryboardPanelV1, "holdSeconds" | "plan">>;
type EditorShot = Pick<Shot, "id" | "index" | "label" | "keyframe" | "clip" | "status" | "durationSeconds" | "keyframeRunId" | "clipRunId" | "takes" | "updatedAt">
  & Partial<Pick<Shot, "stage" | "storyboardPanelId" | "film" | "stillDirection" | "castMemberIds" | "sceneNumber" | "motionPrompt" | "prompt" | "clipStartSeconds" | "clipLeads">>;

/** One row of the project's GPU ledger (`GET /api/projects/[id]/active-work`). */
export interface FilmEditorActiveWork {
  readonly shotId: string;
  readonly stage: string | null;
  readonly status: string;
  readonly runId: string;
}

export interface FilmEditorPicture {
  readonly kind: "clip" | "still" | "sketch" | "plan";
  /** The image to show: a still, a sketch, or a clip's opening still; null for a slot with nothing drawn. */
  readonly ref: ComfyRef | null;
  /** The clip itself, when the slot has one. */
  readonly video: ComfyRef | null;
}

export interface FilmEditorStale {
  readonly layer: "sketch" | "still" | "clip";
  readonly reason: string;
}

export interface FilmEditorJob {
  readonly stage: "still" | "clip";
  readonly status: "running" | "queued";
  readonly runId: string;
  /** Its place in this film's line: 0 for the one on the GPU, 1 for next… */
  readonly place: number;
}

export interface FilmEditorTakes {
  /** Which stack the slot counts: clips once the shot has one, else stills. */
  readonly kind: "still" | "clip";
  readonly total: number;
  /** The shot's own take's number in its stack (t1 is the first made), or null when it holds none. */
  readonly selected: number | null;
  /** Takes still in the ledger's line or on the GPU. */
  readonly live: number;
}

/**
 * A CLIP'S OWN SOUND (A1 · Clip sound): the take the monitor plays, named by the digest its clip Run recorded, which the
 * server's peaks are read by (`editMediaUrl(…, "peaks", shotId)`). `seconds` is the take's length as measured from its
 * file, when the Run recorded one; past it, in a hold, the monitor holds the last frame silently.
 */
export interface FilmEditorSound {
  readonly sha256: string;
  readonly shotId: string;
  readonly seconds: number | null;
}

export interface FilmEditorShot {
  readonly key: string;
  readonly number: number;
  /** "07": the shot's number as the film says it. */
  readonly label: string;
  readonly title: string;
  readonly scene: number;
  readonly startSeconds: number;
  readonly seconds: number;
  readonly shot: EditorShot | null;
  readonly panel: Panel | null;
  /** The Director's placeholder for the slot (its place, intention and production plan), when the plan holds it. */
  readonly placeholder: FilmPlanShotPlaceholder | null;
  readonly plan: FilmShotPlan | null;
  readonly planShotId: string | null;
  readonly unitId: string | null;
  readonly state: FilmEditorState;
  readonly job: FilmEditorJob | null;
  readonly picture: FilmEditorPicture;
  readonly stale: readonly FilmEditorStale[];
  readonly takes: FilmEditorTakes | null;
  /** The clip's sound, from the shot's selected take when its file is the clip; null with no clip, or before its Runs are read. */
  readonly sound: FilmEditorSound | null;
}

export interface FilmEditorSceneGpu {
  /** GPU seconds this machine's telemetry recorded for the scene's shots (measured, never estimated). */
  readonly spentSeconds: number;
  readonly spentRuns: number;
  /** Stills and clips the scene still needs. */
  readonly stillsLeft: number;
  readonly clipsLeft: number;
  /** About how long those take here, from this machine's medians; null when a median it needs was never measured. */
  readonly toFinishSeconds: number | null;
}

export interface FilmEditorScene {
  readonly key: string;
  readonly index: number;
  readonly number: number;
  readonly title: string;
  /** The places its shots happen in, as the plan names them. */
  readonly places: readonly string[];
  readonly startSeconds: number;
  readonly seconds: number;
  /** The plan's scene id (a Director scene), when the film has a plan. */
  readonly sceneId: string | null;
  readonly kind: FilmDockRibbon["kind"];
  readonly shots: readonly FilmEditorShot[];
  readonly gpu: FilmEditorSceneGpu;
  readonly rendering: number;
  readonly queued: number;
}

export interface FilmEditorModel {
  readonly source: "plan" | "board" | "shots";
  readonly scenes: readonly FilmEditorScene[];
  readonly shots: readonly FilmEditorShot[];
  readonly totalSeconds: number;
  readonly counts: Readonly<Record<FilmEditorState, number>>;
  /** The slot on the GPU now, and how many of this film's jobs wait behind it. */
  readonly running: FilmEditorShot | null;
  readonly queued: number;
  readonly measured: { readonly still: MeasuredRenderTime | null; readonly clip: MeasuredRenderTime | null } | null;
}

const two = (value: number) => String(value).padStart(2, "0");
const RUNNING = new Set(["running", "claimed"]);
const WAITING = new Set(["queued", "admitting"]);

function jobOf(work: readonly FilmEditorActiveWork[], shot: EditorShot | null): Omit<FilmEditorJob, "place"> | null {
  if (!shot) return null;
  const row = work.find((entry) => entry.shotId === shot.id && RUNNING.has(entry.status)) ?? work.find((entry) => entry.shotId === shot.id && WAITING.has(entry.status));
  if (row) return { stage: row.stage === "keyframe" || row.stage === "still" ? "still" : row.stage === "clip" || row.stage === "motion" ? "clip" : shot.keyframe ? "clip" : "still",
    status: RUNNING.has(row.status) ? "running" : "queued", runId: row.runId };
  /* Before the ledger answers, the shot's own record says it is in flight. */
  if (shot.status === "rendering" || shot.status === "queued") return { stage: shot.keyframe ? "clip" : "still", status: shot.status === "rendering" ? "running" : "queued", runId: "" };
  return null;
}

/** The out-of-date readings that already exist, said in the artist's words. */
function staleOf(shot: EditorShot | null, panel: Panel | null, input: { readonly sketch: ReadonlySet<string>; readonly still: ReadonlySet<string> }, stack: ReturnType<typeof takeStack> | null): FilmEditorStale[] {
  const out: FilmEditorStale[] = [];
  if (panel?.art && input.sketch.has(panel.id)) out.push({ layer: "sketch", reason: "The sketch no longer shows its panel's words: it would be drawn again." });
  if (shot?.keyframe && input.still.has(shot.id)) out.push({ layer: "still", reason: "The still was made from a sketch that has changed since." });
  const direction = shot?.stillDirection ?? null, drawn = stack?.selectedStill?.runId ? stack.selectedStill.at : null;
  if (shot?.keyframe && direction && drawn && Date.parse(direction.acceptedAt) > Date.parse(drawn)) out.push({ layer: "still", reason: "Its words were bound after this still was drawn." });
  if (shot?.clip && stack?.selectedClip?.fromEarlierStill) out.push({ layer: "clip", reason: "The clip was made from an earlier still than the one the shot holds now." });
  return out;
}

function takesOf(shot: EditorShot | null, stack: ReturnType<typeof takeStack> | null): FilmEditorTakes | null {
  if (!shot || !stack) return null;
  const kind = shot.clip || stack.clips.some((entry) => entry.mark !== "failed" && entry.mark !== "stopped") ? "clip" : "still";
  const rows: readonly TakeStackEntry[] = kind === "clip" ? stack.clips : stack.stills;
  const selected = kind === "clip" ? stack.selectedClip : stack.selectedStill;
  return { kind, total: rows.length, selected: selected?.number ?? null, live: rows.filter((entry) => entry.mark === "queued" || entry.mark === "rendering").length };
}

/**
 * The selected take's sound, only when its file is the clip the monitor plays (`shot.clip`): a Run the shot names whose
 * file is another, or a take with no recorded digest, gives none rather than another take's sound.
 */
function soundOf(shot: EditorShot | null, stack: ReturnType<typeof takeStack> | null): FilmEditorSound | null {
  const take = stack?.selectedClip ?? null;
  if (!shot?.clip || !take?.sha256 || !sameRef(take.ref, shot.clip)) return null;
  return { sha256: take.sha256, shotId: shot.id, seconds: take.seconds };
}

export function filmEditorModel(input: {
  readonly projectId: string;
  readonly timeline: FilmTimeline<Panel, EditorShot> | null;
  readonly shots: readonly EditorShot[];
  readonly panels?: readonly Panel[];
  readonly sequence?: Pick<EditSequence, "sources" | "instances"> | null;
  /** The project's GPU ledger; null until it is read (the shots' own status stands in). */
  readonly activeWork?: readonly FilmEditorActiveWork[] | null;
  /** The board's GET: sketches that no longer match their panel, and from-sketch stills whose sketch has changed. */
  readonly staleSketchPanelIds?: readonly string[];
  readonly staleStillShotIds?: readonly string[];
  /** Each shot's Runs (`GET …/shots/[id]/takes`), by shot id; a shot not read yet has no take count. */
  readonly runs?: Readonly<Record<string, readonly TakeStackRun[]>>;
  /** This machine's telemetry (`GET /api/telemetry`); null when it could not be read. */
  readonly renders?: readonly ViewRender[] | null;
}): FilmEditorModel {
  const lens: FilmTimelineLens = "board";
  const dock = filmDock({ timeline: input.timeline, shots: input.shots, panels: input.panels, lens, sequence: input.sequence });
  const work = input.activeWork ?? [];
  const stale = { sketch: new Set(input.staleSketchPanelIds ?? []), still: new Set(input.staleStillShotIds ?? []) };
  const renders = input.renders ?? null;
  const measured = renders ? { still: measuredRenderTime(renders, "still"), clip: measuredRenderTime(renders, "clip") } : null;
  const timelineSlots = input.timeline?.slots ?? [];

  const drafts = dock.slots.map((slot) => {
    const shot = slot.shot, runs = shot ? input.runs?.[shot.id] : undefined;
    const stack = shot && runs ? takeStack(shot, runs, { sequence: input.sequence }) : null;
    const job = jobOf(work, shot);
    const picture = filmSlotPicture(slot, lens);
    const state: FilmEditorState = job ? (job.status === "running" ? "rendering" : "queued")
      : picture.kind === "placeholder" ? "plan" : picture.kind;
    const own = timelineSlots.find((row) => row.key === slot.key) ?? null;
    return { slot, shot, stack, job, picture, state, own };
  });
  /* Each job's place in this film's line: the one on the GPU first, then the waiting in the ledger's order. */
  const line = [...work].filter((row) => RUNNING.has(row.status) || WAITING.has(row.status))
    .sort((a, b) => Number(RUNNING.has(b.status)) - Number(RUNNING.has(a.status)));
  const placeOf = (runId: string) => { const at = line.findIndex((row) => row.runId === runId); return at < 0 ? 0 : at; };

  const shots: FilmEditorShot[] = drafts.map(({ slot, shot, stack, job, picture, state, own }) => ({
    key: slot.key, number: slot.number, label: two(slot.number), title: slot.title || shot?.label || "",
    scene: slot.ribbon, startSeconds: slot.startSeconds, seconds: slot.seconds,
    shot, panel: slot.panel, placeholder: own?.placeholder ?? null, plan: own?.placeholder?.plan ?? null,
    planShotId: own?.planShotId ?? (shot?.film as { shotId?: string } | undefined)?.shotId ?? null, unitId: own?.unitId ?? null,
    state, job: job ? { ...job, place: job.runId ? placeOf(job.runId) : job.status === "running" ? 0 : 1 } : null,
    picture: { kind: picture.kind === "placeholder" ? "plan" : picture.kind, ref: picture.ref, video: picture.kind === "clip" ? shot?.clip ?? null : null },
    stale: staleOf(shot, slot.panel, stale, stack),
    takes: takesOf(shot, stack),
    sound: soundOf(shot, stack),
  }));

  const spentOf = (shotId: string) => (renders ?? []).filter((row) => row.projectId === input.projectId && row.shotId === shotId && row.seconds != null && Number.isFinite(row.seconds) && row.seconds > 0);
  const scenes: FilmEditorScene[] = dock.ribbons.map((ribbon) => {
    const own = shots.filter((shot) => shot.scene === ribbon.index);
    const plan = ribbon.kind === "plan" ? input.timeline?.ribbons[ribbon.index] ?? null : null;
    const spent = own.flatMap((shot) => shot.shot ? spentOf(shot.shot.id) : []);
    const stillsLeft = own.filter((shot) => !shot.shot?.keyframe).length, clipsLeft = own.filter((shot) => !shot.shot?.clip).length;
    const needs = (stillsLeft > 0 ? [measured?.still] : []).concat(clipsLeft > 0 ? [measured?.clip] : []);
    const toFinishSeconds = needs.every((row) => !!row) ? stillsLeft * (measured?.still?.seconds ?? 0) + clipsLeft * (measured?.clip?.seconds ?? 0) : null;
    return {
      key: plan?.id ?? `ribbon-${ribbon.index}`, index: ribbon.index, number: ribbon.number ?? ribbon.index + 1,
      title: plan?.title ?? ribbon.title, places: plan?.places ?? [], startSeconds: ribbon.startSeconds, seconds: ribbon.seconds,
      sceneId: plan?.id ?? null, kind: ribbon.kind, shots: own,
      gpu: { spentSeconds: spent.reduce((sum, row) => sum + (row.seconds as number), 0), spentRuns: spent.length, stillsLeft, clipsLeft, toFinishSeconds },
      rendering: own.filter((shot) => shot.state === "rendering").length, queued: own.filter((shot) => shot.state === "queued").length,
    };
  });

  const counts = Object.fromEntries(FILM_EDITOR_STATES.map((state) => [state, shots.filter((shot) => shot.state === state).length])) as Record<FilmEditorState, number>;
  const running = shots.find((shot) => shot.state === "rendering") ?? null;
  return { source: dock.source, scenes, shots, totalSeconds: dock.totalSeconds, counts, running, queued: shots.filter((shot) => shot.state === "queued").length, measured };
}

/* ─────────────────────────────── words ─────────────────────────────── */

/** "12", "<1": GPU minutes, rounded, for a scene header. */
export function filmEditorMinutes(seconds: number): string {
  if (!(seconds > 0)) return "0";
  const minutes = seconds / 60;
  return minutes < 1 ? "<1" : String(Math.round(minutes));
}

/** "0:18": minutes and seconds left. */
export function filmEditorClock(seconds: number): string {
  const safe = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(safe / 60)}:${two(safe % 60)}`;
}

/** "00:01:01:04": hours, minutes, seconds and frames at the film's clock. */
export function filmEditorTimecode(seconds: number, fps: number): string {
  const frames = Math.floor(Math.max(0, seconds) * fps + 1e-6), whole = Math.floor(frames / fps);
  return [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, whole % 60, frames % fps].map(two).join(":");
}

/** "02:04": seconds and frames inside a shot. */
export function filmEditorShortTimecode(seconds: number, fps: number): string {
  const frames = Math.floor(Math.max(0, seconds) * fps + 1e-6);
  return `${two(Math.floor(frames / fps))}:${two(frames % fps)}`;
}

/** "3:00": a length at whole seconds. */
export function filmEditorLength(seconds: number): string {
  const whole = Math.round(Math.max(0, seconds));
  return `${Math.floor(whole / 60)}:${two(whole % 60)}`;
}

/**
 * THE GPU CHIP'S LINE, read from the ledger: "Animating 09 · 42% · about 0:18 left · 2 queued", or "idle · nothing
 * queued". The percent is the sampler's (the relay's progress of the one job on the GPU); the time left is this
 * machine's median for the lane less what has passed since the job was seen starting, and is said as "about". Without
 * a median, no time is said.
 */
export function filmEditorGpuWords(model: Pick<FilmEditorModel, "running" | "queued" | "measured">, live: {
  readonly progress?: { readonly value: number; readonly max: number } | null;
  /** Seconds since the running job was first seen on the GPU, when known. */
  readonly elapsedSeconds?: number | null;
  /** Jobs waiting on this machine for any project (`GET /api/queue`); falls back to this film's. */
  readonly machineQueued?: number | null;
} = {}): string {
  const queued = live.machineQueued ?? model.queued;
  const waiting = queued > 0 ? `${queued} queued` : null;
  const job = model.running?.job;
  if (!model.running || !job) return queued > 0 ? `${queued} queued · waits for the GPU` : "idle · nothing queued";
  const verb = job.stage === "clip" ? "Animating" : "Drawing the still for";
  const fraction = live.progress && live.progress.max > 0 ? Math.max(0, Math.min(1, live.progress.value / live.progress.max)) : null;
  const median = (job.stage === "clip" ? model.measured?.clip : model.measured?.still)?.seconds ?? null;
  const left = median !== null && live.elapsedSeconds != null ? Math.max(0, median - live.elapsedSeconds) : null;
  return [`${verb} ${model.running.label}`, fraction !== null ? `${Math.floor(fraction * 100)}%` : null, left !== null ? `about ${filmEditorClock(left)} left` : null, waiting]
    .filter(Boolean).join(" · ");
}

/** A scene's GPU line for its header: what was measured, and about what is left. */
export function filmEditorSceneGpuWords(gpu: FilmEditorSceneGpu): { readonly spent: string; readonly left: string | null; readonly basis: string } {
  const spent = `${filmEditorMinutes(gpu.spentSeconds)} GPU min`;
  const work = [gpu.stillsLeft ? `${gpu.stillsLeft} still${gpu.stillsLeft === 1 ? "" : "s"}` : null, gpu.clipsLeft ? `${gpu.clipsLeft} clip${gpu.clipsLeft === 1 ? "" : "s"}` : null].filter(Boolean).join(" and ");
  const left = !work ? null : gpu.toFinishSeconds === null ? "time to finish not measured here yet" : `${aboutTime(gpu.toFinishSeconds).replace("about ", "≈")} to finish`;
  const basis = `${spent} measured: ${gpu.spentRuns} render${gpu.spentRuns === 1 ? "" : "s"} of its shots in this machine's telemetry (the last 200 renders).`
    + (work ? ` Still to make: ${work}${gpu.toFinishSeconds === null ? "; no median measured here for that lane yet, so no time is guessed." : `, ${aboutTime(gpu.toFinishSeconds)} at this machine's medians, an estimate.`}` : " Nothing left to make.");
  return { spent, left, basis };
}

/**
 * Where the monitor starts a slot's clip, in seconds into the take: past its lead when it was rendered with one, and
 * past the artist's slip (`shotClipInSeconds`), so the monitor plays what the cut plays; 0 with no clip.
 */
export function filmEditorClipInSeconds(shot: Pick<FilmEditorShot, "shot" | "picture">): number {
  return shot.shot && shot.picture.video ? shotClipInSeconds(shot.shot) : 0;
}

/**
 * WHERE A SLOT'S CLIP OVERLAPS ITS NEIGHBOURS (owner, 2026-12-09: "we should show how videos overlap ... when people move
 * videos around ... they need to understand where that motion starts"). A Film clip is rendered with a still lead-in
 * before its slot (0.6 s, plus any slip) and a spare tail after it; the cut plays only the slot. `lead` is the take's
 * seconds before the slot (hidden under the shot before), `tail` its seconds after (hidden under the shot after, never
 * negative: a take shorter than its slot holds its last frame instead). Both 0 with no clip; tail null when its length
 * is not known.
 */
export function filmEditorClipSpan(shot: Pick<FilmEditorShot, "shot" | "picture" | "sound">, slotSeconds: number): { readonly lead: number; readonly tail: number | null } {
  const lead = filmEditorClipInSeconds(shot), take = shot.sound?.seconds ?? null;
  return { lead, tail: take === null ? null : Math.max(0, Math.round((take - lead - slotSeconds) * 1e6) / 1e6) };
}
/** The slot's own words for its overlap, or null when its clip is exactly its slot. */
export function filmEditorClipSpanWords(span: { readonly lead: number; readonly tail: number | null }): string | null {
  const lead = span.lead > 0.04, tail = span.tail !== null && span.tail > 0.04;
  const before = `Its clip starts ${span.lead.toFixed(2)} s before the slot (the still moment before anything moves)`;
  if (lead && tail) return `${before} and runs ${span.tail!.toFixed(2)} s past it. Both are hidden under the shots beside it, so the slot opens already moving.`;
  if (lead) return `${before}. That part is hidden under the shot before, so the slot opens already moving.`;
  if (tail) return `Its clip runs ${span.tail!.toFixed(2)} s past the slot, hidden under the next shot.`;
  return null;
}

/** What the monitor says over a slot's picture: "Still · holds until it is animated". */
export function filmEditorMonitorNote(shot: Pick<FilmEditorShot, "state" | "job">): string | null {
  switch (shot.state) {
    case "rendering": return shot.job?.stage === "clip" ? "Animating on the GPU" : "Drawing its still on the GPU";
    case "queued": return shot.job && shot.job.place > 0 ? `Queued · ${shot.job.place === 1 ? "next" : `${shot.job.place} in line`} for the GPU` : "Queued · waits for the GPU";
    case "still": return "Still · holds until it is animated";
    case "sketch": return "Sketch · the board panel holds until a still exists";
    case "plan": return "Planned · nothing drawn yet";
    case "clip": return null;
  }
}

/**
 * WHAT THE MONITOR PLAYS OF THE SHOT'S OWN SOUND (owner decision A.3, 2026-11-23), as a volume 0 to 1. Before a cut the
 * clip plays with its sound, or muted while a song or voiceover is the film's sound (the bed is the clock). With a cut, at
 * the level the cut plays that shot's sound (`editShotSoundLevel`: the item's gain times its track's, 0 where the Mixer
 * silences it), under the bed when there is one, so a sound the cut starts muted plays muted and one kept at half plays at
 * half. A level above full (a track raised in the Mixer) plays at full: the monitor cannot play louder. A shot the cut
 * does not play keeps the before-the-cut rule, and the note says so; one whose take is not the shot's own says that too,
 * since the level is that take's. `sourceSeconds` is how far into the clip the playhead is.
 */
export function filmEditorMonitorSound(input: { readonly sequence: EditSequence | null; readonly shot: Pick<Shot, "id" | "clip" | "clipRunId"> | null;
  readonly bed: boolean; readonly sourceSeconds: number }): { readonly volume: number; readonly note: string | null } {
  const { sequence, shot, bed } = input;
  const before = { volume: bed ? 0 : 1, note: null };
  if (!sequence || !shot?.clip) return before;
  const take = editShotCutTake(sequence, shot.id);
  if (!take) return { ...before, note: "Not in the cut yet: its sound plays as the take has it" };
  const level = editShotSoundLevel(sequence, shot.id, input.sourceSeconds) ?? 0;
  const other = !sameRef(take.ref, shot.clip) || take.clipRunId !== (shot.clipRunId ?? null);
  return { volume: Math.max(0, Math.min(1, level)), note: other ? "The cut plays another take of this shot: this is that take's level" : null };
}

/** "Take 2 of 3 · the shot's", the take the monitor shows. */
export function filmEditorTakeWords(takes: FilmEditorTakes | null): string | null {
  if (!takes || !takes.total) return null;
  return takes.selected ? `Take ${takes.selected} of ${takes.total} · the shot's` : `${takes.total} take${takes.total === 1 ? "" : "s"} · none chosen`;
}

/**
 * THE CUT'S OWN SOUNDS (owner, 2026-12-09: "why is the audio song missing from the editor when its in the basic
 * editor"). A song added in the cut (Add sound, the radio shelf) is a sound clip on one of the cut's audio tracks, not the
 * project's song, so A2 said "No song" over a cut that had one. These are the cut's sound clips that belong to no shot,
 * where the cut puts them, each with why it is silent when it is (its track muted or soloed out, or a level of 0).
 */
export interface FilmEditorCutSound {
  readonly id: string;
  readonly name: string;
  readonly track: string;
  readonly ref: ComfyRef;
  readonly startSeconds: number;
  readonly seconds: number;
  readonly silent: string | null;
}
export function filmEditorCutSounds(plan: EditSequencePlan | null): readonly FilmEditorCutSound[] {
  if (!plan) return [];
  const tracks = plan.tracks.map((row) => row.track), active = editActiveTrackIds(tracks);
  return plan.tracks.filter((row) => row.track.kind === "audio").flatMap(({ track, entries }) => entries
    .filter((entry) => entry.source.kind === "audio" && entry.source.shotId === null)
    .map((entry) => ({ id: entry.instance.id, name: entry.source.label, track: track.label, ref: entry.source.ref,
      startSeconds: entry.startFrame / plan.fps, seconds: (entry.endFrame - entry.startFrame) / plan.fps,
      silent: track.muted ? `${track.label} is muted in the cut` : !active.has(track.id) ? "another sound track is soloed in the cut"
        : track.gain * entry.instance.gain <= 0 ? "at level 0 in the cut" : null })))
    .sort((a, b) => a.startSeconds - b.startSeconds || a.id.localeCompare(b.id));
}
/**
 * A LANE'S WHOLE TRACK, ON OR OFF (owner, 2026-12-09: "I should be able to hear the music track when I watch the video").
 * The cut mutes a whole track apart from each clip's own level: The Last Relay's A1 and A2 were both muted as tracks, so
 * Keep all could not be heard and the song never played, and Editor mode offered no press that reached either. These
 * are the tracks behind A1 (the audio tracks holding a take's own sound) and A2 (the tracks of the cut's own sounds), and
 * whether they are off; null when the lane has no track in the cut.
 */
export interface FilmEditorTrackSwitch { readonly trackIds: readonly string[]; readonly label: string; readonly muted: boolean }
export function filmEditorTrackSwitches(sequence: EditSequence | null): { readonly clip: FilmEditorTrackSwitch | null; readonly music: FilmEditorTrackSwitch | null } {
  if (!sequence) return { clip: null, music: null };
  const sources = new Map(sequence.sources.map((source) => [source.id, source]));
  const audio = sequence.tracks.filter((track) => track.kind === "audio").sort((a, b) => a.order - b.order);
  const holding = (test: (sourceKind: string, shotId: string | null) => boolean) => audio.filter((track) => sequence.instances.some((instance) => {
    const source = instance.trackId === track.id ? sources.get(instance.sourceId) : undefined;
    return !!source && test(source.kind, source.shotId);
  }));
  const of = (tracks: readonly EditSequence["tracks"][number][]): FilmEditorTrackSwitch | null => tracks.length
    ? { trackIds: tracks.map((track) => track.id), label: tracks.map((track) => track.label).join(", "), muted: tracks.every((track) => track.muted) } : null;
  return { clip: of(holding((kind) => kind === "video")), music: of(holding((kind, shotId) => kind === "audio" && shotId === null)) };
}
/** The cut's commands that turn a lane's tracks on or off: one `track-settings` each, sent as one edit. */
export function filmEditorTrackSwitchCommands(lane: FilmEditorTrackSwitch, on: boolean): readonly { readonly kind: "track-settings"; readonly trackId: string; readonly patch: { readonly muted: boolean } }[] {
  return lane.trackIds.map((trackId) => ({ kind: "track-settings" as const, trackId, patch: { muted: !on } }));
}
/** What of those sounds plays at a moment, and where in each and how loud: the cut's own sampler, so fades, mutes, solos and ducking match the cut. */
export function filmEditorCutSoundsAt(plan: EditSequencePlan | null, ids: ReadonlySet<string>, seconds: number): readonly { readonly id: string; readonly sourceSeconds: number; readonly gain: number }[] {
  if (!plan || !ids.size) return [];
  return sampleEditSequence(plan, seconds * plan.fps).audio.filter((layer) => ids.has(layer.instanceId))
    .map((layer) => ({ id: layer.instanceId, sourceSeconds: layer.sourceSeconds, gain: layer.gain }));
}

/* ─────────────────────────────── time ─────────────────────────────── */

/** The slot under the playhead: the last whose start the clock has reached. */
export function filmEditorShotAt(shots: readonly Pick<FilmEditorShot, "startSeconds">[], seconds: number): number {
  let at = shots.length ? 0 : -1;
  for (let index = 0; index < shots.length; index++) if (shots[index].startSeconds <= seconds + 1e-9) at = index;
  return at;
}

/** Every edit point: each slot's start and the film's end. */
export function filmEditorCuts(model: Pick<FilmEditorModel, "shots" | "totalSeconds">): number[] {
  return [...model.shots.map((shot) => shot.startSeconds), model.totalSeconds];
}

/**
 * THE SNAP GRID FOLLOWS THE ZOOM: beats when a beat is at least 12 px wide, then bars, then four bars; with no song,
 * frames, then seconds, then five seconds.
 */
export function filmEditorSnapGrid(pxPerSecond: number, beatSeconds: number | null, fps: number): { readonly seconds: number; readonly name: string } {
  if (beatSeconds && beatSeconds > 0) {
    if (beatSeconds * pxPerSecond >= 12) return { seconds: beatSeconds, name: "beats" };
    if (beatSeconds * 4 * pxPerSecond >= 12) return { seconds: beatSeconds * 4, name: "bars" };
    return { seconds: beatSeconds * 16, name: "4 bars" };
  }
  if (pxPerSecond / fps >= 12) return { seconds: 1 / fps, name: "frames" };
  if (pxPerSecond >= 12) return { seconds: 1, name: "seconds" };
  return { seconds: 5, name: "5 s" };
}

/** A time snapped to the grid and to the edit points within `tolerance` seconds, with what it snapped to. */
export function filmEditorSnap(seconds: number, input: { readonly grid: { readonly seconds: number; readonly name: string }; readonly cuts: readonly number[]; readonly tolerance: number; readonly playhead?: number | null }): { readonly seconds: number; readonly label: string | null } {
  let best: { seconds: number; label: string; distance: number } | null = null;
  const consider = (at: number, label: string, bias = 1) => { const distance = Math.abs(at - seconds) * bias; if (distance <= input.tolerance && (!best || distance < best.distance)) best = { seconds: at, label, distance }; };
  input.cuts.forEach((at, index) => consider(at, index === 0 ? "Start" : index === input.cuts.length - 1 ? "End" : "Cut"));
  if (input.playhead != null) consider(input.playhead, "Playhead");
  const unit = input.grid.seconds, name = input.grid.name === "beats" ? "Beat" : input.grid.name === "bars" || input.grid.name === "4 bars" ? "Bar" : input.grid.name === "frames" ? "Frame" : "Second";
  consider(Math.round(seconds / unit) * unit, name, 1.25);
  const found = best as { seconds: number; label: string } | null;
  return found ? { seconds: found.seconds, label: found.label } : { seconds, label: null };
}

/* ─────────────────────────────── gestures ─────────────────────────────── */

/** A scene as the drag arithmetic reads it: its shots in order, by key, with their lengths. */
export interface FilmEditorLane { readonly key: string; readonly shots: readonly { readonly key: string; readonly seconds: number }[] }

/**
 * WHERE A DRAGGED SHOT LANDS (a magnetic storyline: a drop inserts, it never trims a neighbour). The dragged shots leave
 * the film first; the drop lands in the scene whose time holds `centre` (the dragged group's middle), before the first
 * shot of that scene whose middle is past it. A scene with no shots left takes no drop: a scene keeps one shot.
 */
export function filmEditorShotDrop(lanes: readonly FilmEditorLane[], dragged: readonly string[], centre: number): { readonly scene: number; readonly index: number; readonly emptied: boolean } {
  const gone = new Set(dragged);
  const left = lanes.map((lane) => ({ key: lane.key, shots: lane.shots.filter((shot) => !gone.has(shot.key)) }));
  const emptied = left.some((lane, at) => lane.shots.length === 0 && lanes[at].shots.length > 0);
  let start = 0, scene = -1, index = 0;
  for (let at = 0; at < left.length; at++) {
    const length = left[at].shots.reduce((sum, shot) => sum + shot.seconds, 0);
    if (!left[at].shots.length) continue;
    scene = at;
    if (centre < start + length) {
      let clock = start;
      index = 0;
      for (const shot of left[at].shots) { if (clock + shot.seconds / 2 < centre) index++; clock += shot.seconds; }
      return { scene, index, emptied };
    }
    start += length;
  }
  return { scene: Math.max(0, scene), index: scene >= 0 ? left[scene].shots.length : 0, emptied };
}

/** Where a dragged scene lands among the others: before the first whose middle is past the dragged scene's middle. */
export function filmEditorSceneDrop(lanes: readonly FilmEditorLane[], dragged: string, centre: number): number {
  let start = 0, index = 0;
  for (const lane of lanes) {
    if (lane.key === dragged) continue;
    const length = lane.shots.reduce((sum, shot) => sum + shot.seconds, 0);
    if (start + length / 2 < centre) index++;
    start += length;
  }
  return index;
}

/** The insert guide's words: "Contact · after 09", "Threshold · first". */
export function filmEditorDropWords(sceneTitle: string, before: string | null): string {
  return `${sceneTitle} · ${before ? `after ${before}` : "first"}`;
}

/**
 * WHAT A GESTURE BECOMES. With an editable plan, a plan draft (P2): the operations the Board's own tools make, sent only
 * by Review and Accept. With built Shots and no plan, a Shot order proposal (P3): the whole new order, proposed only when
 * the artist asks for the review. Otherwise the reason it cannot be proposed here.
 */
export type FilmEditorRequest =
  | { readonly kind: "draft"; readonly ops: readonly FilmDraftOp[] }
  | { readonly kind: "order"; readonly ops: readonly ShotOrderOp[] }
  | { readonly kind: "refused"; readonly reason: string };

const NO_PLAN_HOLD = "A hold changes on the film's plan, and this film has no plan to change. A shot's own length is set on Still or Motion.";

/** A shot moved to `index` among the shots of scene `sceneId` (counted after it leaves its place): a plan draft's move. */
export function filmEditorMoveDraft(structure: FilmDraftStructure | null, key: string | null, sceneId: string | null, index: number): FilmEditorRequest {
  if (!structure || !key || !sceneId) return { kind: "refused", reason: "This shot has no place on the plan to move from." };
  if (!structure.scenes.some((scene) => scene.id === sceneId)) return { kind: "refused", reason: "That scene is not on the plan." };
  return { kind: "draft", ops: [{ op: "move-shot", shot: key, scene: sceneId, index }] };
}

/** A scene moved to `filmIndex` among the film's other scenes: a plan draft's move among its story unit's scenes, or why the story's order holds it. */
export function filmEditorSceneDraft(structure: FilmDraftStructure | null, sceneId: string | null, filmIndex: number): FilmEditorRequest {
  const scene = structure?.scenes.find((row) => row.id === sceneId);
  if (!structure || !scene || !sceneId) return { kind: "refused", reason: "This scene has no place on the plan to move from." };
  const others = structure.scenes.filter((row) => row.id !== sceneId);
  const siblings = others.flatMap((row, at) => row.unitId === scene.unitId ? [at] : []);
  if (!siblings.length) return { kind: "refused", reason: "It is the only scene of its part of the story, and your story's own order is kept." };
  const low = siblings[0], high = siblings[siblings.length - 1] + 1;
  if (filmIndex < low || filmIndex > high) return { kind: "refused", reason: "A scene moves only among the scenes of its part of the story; your story's own order is kept." };
  const index = filmIndex - low, now = structure.scenes.filter((row) => row.unitId === scene.unitId).indexOf(scene);
  if (index === now) return { kind: "refused", reason: "That puts the scene back where it was. Nothing to review." };
  return { kind: "draft", ops: [{ op: "move-scene", scene: sceneId, index }] };
}

/** A new hold for a shot, in the plan's frames, kept between 1 s and the longest take measured. */
export function filmEditorHoldDraft(structure: FilmDraftStructure | null, key: string | null, seconds: number, bounds: { readonly minFrames: number; readonly maxFrames: number }): FilmEditorRequest {
  if (!structure || !key) return { kind: "refused", reason: NO_PLAN_HOLD };
  const frames = Math.max(bounds.minFrames, Math.min(bounds.maxFrames, Math.round(seconds * structure.fps)));
  return { kind: "draft", ops: [{ op: "set-hold", shot: key, frames }] };
}

/** The blade at `offset` seconds into a shot: a plan draft's split, or a P3 split of a built Shot. Each side keeps a second. */
export function filmEditorSplit(input: { readonly structure: FilmDraftStructure | null; readonly key: string | null; readonly shotId: string | null; readonly seconds: number; readonly offset: number; readonly fps: number }): FilmEditorRequest {
  if (input.offset < 1 || input.seconds - input.offset < 1) return { kind: "refused", reason: "The blade needs at least a second on each side of the playhead. Move the playhead into the shot." };
  if (input.structure && input.key) return { kind: "draft", ops: [{ op: "split-shot", shot: input.key, frames: Math.round(input.offset * input.structure.fps) }] };
  if (input.shotId) return { kind: "order", ops: [{ op: "split", shot: input.shotId, seconds: Math.round(input.offset * 100) / 100 }] };
  return { kind: "refused", reason: "This slot has no built shot and no plan to split." };
}

/** The whole film order with `moving` (in their film order) placed at `index` of what is left: a P3 order. */
export function filmEditorOrder(order: readonly string[], moving: readonly string[], index: number): string[] {
  const gone = new Set(moving), left = order.filter((id) => !gone.has(id)), group = order.filter((id) => gone.has(id));
  const at = Math.max(0, Math.min(left.length, index));
  return [...left.slice(0, at), ...group, ...left.slice(at)];
}

/** A P3 proposal for a new order of the built Shots: one move when a single shot moved, else the whole order. */
export function filmEditorOrderRequest(before: readonly string[], after: readonly string[]): FilmEditorRequest {
  if (before.length !== after.length || before.every((id, at) => id === after[at])) return { kind: "refused", reason: "That puts the film back as it was. Nothing to review." };
  for (const id of after) {
    const index = after.indexOf(id), trial = filmEditorOrder(before, [id], index);
    if (trial.every((value, at) => value === after[at])) return { kind: "order", ops: [{ op: "move", shot: id, index }] };
  }
  return { kind: "order", ops: [{ op: "order", order: [...after] }] };
}

export { NO_PLAN_HOLD as FILM_EDITOR_NO_PLAN_HOLD };

/* ─────────────────────────────── the inspector's plan edits ─────────────────────────────── */

/** The plan's framings (`visual.frame` of kind size), as the artist reads them. A Film plan holds no other sizes. */
export const FILM_EDITOR_FRAMINGS = [
  { size: "wide", label: "Wide", words: "The person is small in the place, the floor and the space around them in frame." },
  { size: "medium", label: "Waist up", words: "From the waist up, the face large enough to read." },
  { size: "close", label: "Close-up", words: "From the shoulders up, the place soft behind." },
  { size: "detail", label: "Detail", words: "One thing fills the frame." },
] as const;
export type FilmEditorFraming = (typeof FILM_EDITOR_FRAMINGS)[number]["size"];
/** The plan's directed camera moves: the two this Film plan supports (`checkedVisual` refuses any other). */
export const FILM_EDITOR_MOVES = [{ move: "push-in", label: "Push in" }, { move: "pull-back", label: "Pull back" }] as const;
export type FilmEditorMove = (typeof FILM_EDITOR_MOVES)[number]["move"];

type JsonRecord = Record<string, unknown>;
const recordOf = (value: unknown): JsonRecord | null => value && typeof value === "object" && !Array.isArray(value) ? value as JsonRecord : null;

/** A shot's framing and camera as its accepted shot list holds them, or null when the list does not hold the shot. */
export function filmEditorShotVisual(content: unknown, planShotId: string): { readonly frame: JsonRecord; readonly move: string; readonly destination: string | null } | null {
  const shots = recordOf(recordOf(content)?.plan)?.shots;
  const row = Array.isArray(shots) ? shots.map(recordOf).find((shot) => shot?.id === planShotId) : null;
  const visual = recordOf(row?.visual), frame = recordOf(visual?.frame), motion = recordOf(visual?.motion);
  if (!visual || !frame || !motion) return null;
  return { frame, move: typeof motion.move === "string" ? motion.move : "", destination: typeof motion.destination === "string" ? motion.destination : null };
}

/**
 * THE SHOT LIST WITH ONE SHOT'S FRAMING OR CAMERA CHANGED: the accepted content, byte for byte, with only that shot's
 * `visual.frame` or `visual.motion.move` replaced. Its words are left as they are: the planning route recomposes what
 * code derives from them on the preview, and the artist reviews that before Accept. Null when the shot is not in it.
 */
export function filmEditorShotsWith(content: unknown, planShotId: string, change: { readonly framing?: FilmEditorFraming; readonly move?: FilmEditorMove }): unknown {
  const root = recordOf(content), plan = recordOf(root?.plan), shots = plan?.shots;
  if (!root || !plan || !Array.isArray(shots) || !shots.some((shot) => recordOf(shot)?.id === planShotId)) return null;
  return { ...root, plan: { ...plan, shots: shots.map((shot) => {
    const row = recordOf(shot);
    if (!row || row.id !== planShotId) return shot;
    const visual = recordOf(row.visual) ?? {}, motion = recordOf(visual.motion) ?? {};
    return { ...row, visual: { ...visual,
      ...(change.framing ? { frame: { kind: "size", size: change.framing } } : {}),
      ...(change.move ? { motion: { ...motion, move: change.move } } : {}) } };
  }) } };
}

/** The framing segment a recorded frame answers to, or null for a frame the four sizes do not name (an open or filled frame). */
export function filmEditorFramingOf(frame: JsonRecord | null | undefined): FilmEditorFraming | null {
  return frame?.kind === "size" && FILM_EDITOR_FRAMINGS.some((row) => row.size === frame.size) ? frame.size as FilmEditorFraming : null;
}
