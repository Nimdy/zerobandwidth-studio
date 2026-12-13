/**
 * THE FILM AS LANES (spec §6.3, P9): Editor mode's "THE FILM · Tracks". The dock's own reading of the film (`filmDock`,
 * itself the Board's strip, `filmTimeline`) drawn one row per stage: Board, Still, Clip and Cut, each shot a cell as long
 * as it runs, saying where that stage stands for it: done, missing, queued (with its place in the GPU's line) or on the
 * GPU now, failed, a sketch to redraw, or a cut that plays an earlier take than the shot's own.
 *
 * NOT A SECOND ORDER. The slots, ribbons and times are the dock's, which are the plan's (or the board's, or the shots'
 * own when there is no plan); this only reads each slot's shot, its Run in flight and the cut. The place in line is read
 * from the GPU ledger's own answer (`GET /api/queue`, oldest first, as the worker claims them; a job for the model already
 * loaded can go first, so it is said as a place, never as a promise), joined to the shot by its Run id (`GET …/active-work`).
 * The time is this machine's measured median for the same lane, else said to be unmeasured. Pure and client-safe.
 */
import { aboutTime, queuePlace, renderCount, UNMEASURED_TIME, type MeasuredRenderTime } from "@/lib/projects/render-cost";
import type { FilmDock, FilmDockSlot } from "@/lib/projects/film-dock";
import type { FilmSlotMark, FilmTimelinePanel, FilmTimelineShot } from "@/lib/projects/film-timeline";
import type { EditSequence } from "@/lib/projects/edit-sequence";
import type { ComfyRef } from "@/lib/projects/types";

export const FILM_LANE_STAGES = ["board", "still", "clip", "cut"] as const;
export type FilmLaneStage = (typeof FILM_LANE_STAGES)[number];
/** The lens a lane opens: its stage, seen in Editor mode. */
export const FILM_LANE_LENS = { board: "board", still: "still", clip: "motion", cut: "edit" } as const satisfies Record<FilmLaneStage, "board" | "still" | "motion" | "edit">;

export type FilmLaneState = "done" | "missing" | "queued" | "rendering" | "failed" | "redraw" | "older" | "unbuilt";

export interface FilmLaneCell {
  readonly stage: FilmLaneStage;
  readonly state: FilmLaneState;
  /** The cell in words, for its label and title: "still · 2nd in line", "clip · on the GPU", "in the cut". */
  readonly words: string;
  /** Its place in the GPU's line when queued (1 = next), else null. */
  readonly place: number | null;
  /** The picture the cell shows, when its stage has one. */
  readonly picture: ComfyRef | null;
}

export interface FilmLaneSlot<P extends FilmTimelinePanel = FilmTimelinePanel, S extends FilmTimelineShot = FilmTimelineShot> {
  readonly key: string;
  readonly number: number;
  readonly ribbon: number;
  readonly title: string;
  readonly startSeconds: number;
  readonly seconds: number;
  readonly shot: S | null;
  readonly cells: Readonly<Record<FilmLaneStage, FilmLaneCell>>;
  readonly dock: FilmDockSlot<P, S>;
}

/** One row of the GPU ledger, as `GET /api/queue` lists it. */
export interface FilmLaneQueueRow {
  readonly jobId?: string;
  readonly kind: string;
  readonly status: string;
  readonly createdAt?: string;
  readonly jobClass?: "gpu" | "cpu";
}
/** One of this project's Runs in flight, as `GET …/active-work` lists it. */
export interface FilmLaneActiveRun {
  readonly shotId: string;
  readonly stage: string | null;
  readonly status: string;
  readonly runId: string;
}

export interface FilmLanesGpu {
  /** This film's stills and clips waiting or on the GPU. */
  readonly stills: number;
  readonly clips: number;
  /** Other work on the GPU's line (another project's, the Lab's) that is not this film's. */
  readonly others: number;
  /** About how long this film's work in flight takes on this machine; null when not measured; undefined while unread. */
  readonly seconds: number | null | undefined;
  /** "GPU · 2 stills and 1 clip of this film in line · about 9 min · 3 other jobs on the GPU", or that nothing waits. */
  readonly line: string;
}

export interface FilmLanes<P extends FilmTimelinePanel = FilmTimelinePanel, S extends FilmTimelineShot = FilmTimelineShot> {
  readonly ribbons: FilmDock<P, S>["ribbons"];
  readonly slots: readonly FilmLaneSlot<P, S>[];
  readonly totalSeconds: number;
  readonly gpu: FilmLanesGpu;
  /** Per ribbon (by index): this film's stills and clips in flight there. */
  readonly ribbonGpu: readonly { readonly stills: number; readonly clips: number }[];
}

/** The rows the GPU's line is made of: not a planning pass (CPU) and not a Lab ladder or chain (whose Runs are rows of their own). */
const ON_THE_LINE = (row: FilmLaneQueueRow) => row.jobClass !== "cpu" && row.kind !== "planning pass" && row.kind !== "lab ladder" && row.kind !== "lab chain";
const RUNNING = new Set(["claimed", "running"]);

/** Each queued Run's place in the GPU's line: 1 for the next to be claimed, in the ledger's own oldest-first order. */
export function filmLanePlaces(queue: readonly FilmLaneQueueRow[] | null | undefined): ReadonlyMap<string, number> {
  const waiting = (queue ?? []).filter((row) => ON_THE_LINE(row) && !RUNNING.has(row.status) && row.jobId)
    .sort((a, b) => (a.createdAt ?? "").localeCompare(b.createdAt ?? ""));
  return new Map(waiting.map((row, index) => [row.jobId!, index + 1]));
}

/** The cut's video sources by shot, and whether it plays the shot's own take now. */
function cutPlays(sequence: Pick<EditSequence, "sources" | "instances"> | null | undefined, shot: FilmTimelineShot & { clipRunId?: string | null }): "own" | "older" | null {
  if (!sequence) return null;
  const used = new Set(sequence.instances.map((instance) => instance.sourceId));
  const sources = sequence.sources.filter((source) => source.kind === "video" && source.shotId === shot.id && used.has(source.id));
  if (!sources.length) return null;
  const own = shot.clip && sources.some((source) => source.ref.filename === shot.clip!.filename && (source.ref.subfolder ?? "") === (shot.clip!.subfolder ?? "")
    && (source.clipRunId ?? null) === (shot.clipRunId ?? null));
  return own ? "own" : "older";
}

const WORDS: Readonly<Record<FilmLaneStage, string>> = { board: "sketch", still: "still", clip: "clip", cut: "cut" };

export function filmLanes<P extends FilmTimelinePanel, S extends FilmTimelineShot & { clipRunId?: string | null; promptId?: string | null }>(input: {
  readonly dock: FilmDock<P, S>;
  readonly sequence?: Pick<EditSequence, "sources" | "instances"> | null;
  readonly queue?: readonly FilmLaneQueueRow[] | null;
  readonly active?: readonly FilmLaneActiveRun[] | null;
  /** This machine's measured still and clip times; undefined while unread, null for a lane none has finished on. */
  readonly measured?: { readonly still: MeasuredRenderTime | null; readonly clip: MeasuredRenderTime | null } | null;
}): FilmLanes<P, S> {
  const { dock, sequence } = input;
  const places = filmLanePlaces(input.queue);
  const activeByShot = new Map((input.active ?? []).map((row) => [row.shotId, row]));
  const ours = new Set<string>();
  const ribbonGpu = dock.ribbons.map(() => ({ stills: 0, clips: 0 }));
  let stills = 0, clips = 0;

  const slots = dock.slots.map((slot): FilmLaneSlot<P, S> => {
    const shot = slot.shot;
    const sketch = slot.panel?.art?.ref ?? null;
    const cell = (stage: FilmLaneStage, state: FilmLaneState, words: string, picture: ComfyRef | null = null, place: number | null = null): FilmLaneCell => ({ stage, state, words, place, picture });
    if (!shot) {
      const board = slot.steps.sketch === "done" || slot.steps.sketch === "redraw"
        ? cell("board", slot.steps.sketch === "redraw" ? "redraw" : "done", slot.steps.sketch === "redraw" ? "sketch · to redraw" : "sketch", sketch)
        : cell("board", "missing", "no sketch yet");
      const unbuilt = (stage: FilmLaneStage) => cell(stage, "unbuilt", `${WORDS[stage]} · not built yet: Board builds the shot`);
      return { key: slot.key, number: slot.number, ribbon: slot.ribbon, title: slot.title, startSeconds: slot.startSeconds, seconds: slot.seconds, shot, dock: slot,
        cells: { board, still: unbuilt("still"), clip: unbuilt("clip"), cut: unbuilt("cut") } };
    }
    /* The Run in flight for this shot: the ledger's own row, else the shot's own word for it. */
    const run = activeByShot.get(shot.id) ?? null;
    const runId = run?.runId ?? shot.promptId ?? null;
    const flying = run !== null || shot.status === "queued" || shot.status === "rendering";
    const onGpu = run ? RUNNING.has(run.status) : shot.status === "rendering";
    const stillStage = run ? run.stage !== "clip" : shot.stage === "keyframe" || !shot.keyframe;
    const place = !onGpu && runId ? places.get(runId) ?? null : null;
    if (flying && runId) ours.add(runId);
    if (flying) {
      const scene = ribbonGpu[slot.ribbon];
      if (stillStage) { stills++; if (scene) scene.stills++; } else { clips++; if (scene) scene.clips++; }
    }
    /* A new take over one the shot already holds keeps showing that one: it stays the shot's until the new one lands. */
    const live = (stage: "still" | "clip", kept: ComfyRef | null): FilmLaneCell | null => {
      if (!flying || (stage === "still") !== stillStage) return null;
      const over = kept ? ` (a new take; the shot keeps its ${WORDS[stage]} until it lands)` : "";
      return onGpu ? cell(stage, "rendering", `${WORDS[stage]} · on the GPU now${over}`, kept)
        : cell(stage, "queued", `${WORDS[stage]} · ${place ? queuePlace(place) : "queued"}${over}`, kept, place);
    };
    const mark = (step: FilmSlotMark, stage: "still" | "clip", done: string, picture: ComfyRef | null): FilmLaneCell =>
      live(stage, step === "done" ? picture : null) ?? (step === "done" ? cell(stage, "done", done, picture)
        : step === "failed" ? cell(stage, "failed", `${WORDS[stage]} · the last render failed`)
        : cell(stage, "missing", stage === "clip" && !shot.keyframe ? "clip · needs its still first" : `no ${WORDS[stage]} yet`));
    const board = slot.steps.sketch === "done" ? cell("board", "done", "sketch", sketch)
      : slot.steps.sketch === "redraw" ? cell("board", "redraw", "sketch · to redraw: its panel changed", sketch)
      : slot.steps.sketch === "failed" ? cell("board", "failed", "sketch · its drawing failed")
      : cell("board", "missing", slot.panel ? "no sketch yet" : "not drawn on the board");
    const plays = cutPlays(sequence, shot);
    const cut = plays === "own" ? cell("cut", "done", "in the cut · the shot's take", shot.keyframe)
      : plays === "older" ? cell("cut", "older", "in the cut · an earlier take than the shot's own", shot.keyframe)
      : cell("cut", "missing", sequence ? "not in the cut" : "no cut yet");
    return { key: slot.key, number: slot.number, ribbon: slot.ribbon, title: slot.title || shot.label, startSeconds: slot.startSeconds, seconds: slot.seconds, shot, dock: slot,
      cells: { board, still: mark(slot.steps.still, "still", "still", shot.keyframe), clip: mark(slot.steps.clip, "clip", "clip", shot.keyframe), cut } };
  });

  const others = (input.queue ?? []).filter((row) => ON_THE_LINE(row) && row.jobId && !ours.has(row.jobId)).length;
  const measured = input.measured;
  const seconds = measured === undefined ? undefined
    : (stills && !measured?.still) || (clips && !measured?.clip) ? null
    : (stills ? measured!.still!.seconds * stills : 0) + (clips ? measured!.clip!.seconds * clips : 0);
  const what = [stills ? renderCount("still", stills) : null, clips ? renderCount("clip", clips) : null].filter(Boolean).join(" and ");
  const line = stills + clips === 0
    ? `GPU · nothing of this film is in line${others ? ` · ${others} other job${others === 1 ? "" : "s"} on the GPU's line` : " · the line is empty"}`
    : ["GPU", `${what} of this film in line`, seconds === undefined ? null : seconds === null ? UNMEASURED_TIME : aboutTime(seconds),
      others ? `${others} other job${others === 1 ? "" : "s"} on the GPU's line` : null].filter(Boolean).join(" · ");
  return { ribbons: dock.ribbons, slots, totalSeconds: dock.totalSeconds, ribbonGpu, gpu: { stills, clips, others, seconds, line } };
}
