/**
 * THE FILM, DOCKED ON STILL AND MOTION (spec §1.3, P4). The Board's Strip (`filmTimeline`) read for the stage the artist
 * works a shot on: its scenes as ribbons and its shots as slots as long as they run, each with the picture that stage is
 * about (the still on Still, the clip's poster on Motion, the sketch or nothing before them). Still and Motion work on
 * built Shots, so the dock also carries every Shot the plan does not place (hand-added, or built from a board the plan
 * has since moved past) at the end, and with no plan and no board at all it is the Shots in their own order, each held
 * for its length. Nothing is hidden and nothing is decided: a projection of a projection, pure and client-safe.
 */
import { filmSlotPicture, type FilmSlotMark, type FilmSlotPicture, type FilmSlotSteps, type FilmTimeline, type FilmTimelineLens, type FilmTimelinePanel, type FilmTimelineShot } from "@/lib/projects/film-timeline";
import type { EditSequence } from "@/lib/projects/edit-sequence";
import { shotNumbers } from "@/lib/projects/shot-number";

export interface FilmDockRibbon {
  readonly index: number;
  /** The plan's or the board's scene number; null for the dock's own ribbons. */
  readonly number: number | null;
  readonly title: string;
  readonly startSeconds: number;
  readonly seconds: number;
  /** "plan": a scene of the plan or board; "unplaced": Shots the plan does not place; "film": Shots with no plan at all. */
  readonly kind: "plan" | "unplaced" | "film";
}

export interface FilmDockSlot<P extends FilmTimelinePanel = FilmTimelinePanel, S extends FilmTimelineShot = FilmTimelineShot> {
  readonly key: string;
  /** The shot's number in the film: its place on the plan, else its place among the Shots (`shotNumber`). */
  readonly number: number;
  readonly ribbon: number;
  readonly title: string;
  readonly startSeconds: number;
  readonly seconds: number;
  readonly shot: S | null;
  readonly panel: P | null;
  readonly steps: FilmSlotSteps;
  readonly picture: FilmSlotPicture;
}

export interface FilmDock<P extends FilmTimelinePanel = FilmTimelinePanel, S extends FilmTimelineShot = FilmTimelineShot> {
  readonly source: "plan" | "board" | "shots";
  readonly ribbons: readonly FilmDockRibbon[];
  readonly slots: readonly FilmDockSlot<P, S>[];
  readonly totalSeconds: number;
}

/** A Shot the plan does not hold is held on the dock for its own length (never under a second, so it can be chosen). */
const heldFor = (shot: FilmTimelineShot) => Number.isFinite(shot.durationSeconds) && shot.durationSeconds > 0 ? Math.max(1, shot.durationSeconds) : 1;

/** How far a Shot outside the plan has come, from its own record and the cut (the timeline's own marks, for the slots it does not hold). */
function shotSteps(shot: FilmTimelineShot, panel: FilmTimelinePanel | null, cut: ReadonlySet<string>): FilmSlotSteps {
  const working = shot.status === "queued" || shot.status === "rendering", failed = shot.status === "failed" || shot.stage === "failed";
  const mark = (done: boolean, live: boolean): FilmSlotMark => done ? "done" : working && live ? "working" : failed && live ? "failed" : "none";
  return {
    sketch: panel?.art ? "done" : "none",
    still: mark(!!shot.keyframe, true),
    clip: mark(!!shot.clip, !!shot.keyframe),
    cut: cut.has(shot.id) ? "done" : "none",
  };
}

export function filmDock<P extends FilmTimelinePanel, S extends FilmTimelineShot>(input: {
  readonly timeline: FilmTimeline<P, S> | null;
  readonly shots: readonly S[];
  readonly panels?: readonly P[];
  readonly lens: FilmTimelineLens;
  readonly sequence?: Pick<EditSequence, "sources" | "instances"> | null;
}): FilmDock<P, S> {
  const { timeline, lens } = input;
  const ordered = [...input.shots].sort((a, b) => a.index - b.index);
  /* With no plan the film is its Shots, numbered by their place (`shotNumber`), never by the stored key, which a reorder used to write from 0. */
  const numbers = shotNumbers(input.shots);
  const used = new Set((input.sequence?.instances ?? []).map((instance) => instance.sourceId));
  const cut = new Set((input.sequence?.sources ?? []).flatMap((source) => source.kind === "video" && source.shotId && used.has(source.id) ? [source.shotId] : []));
  const panelOf = (shot: S) => (shot.storyboardPanelId ? input.panels?.find((panel) => panel.id === shot.storyboardPanelId) : undefined) ?? null;

  const ribbons: FilmDockRibbon[] = [];
  const slots: FilmDockSlot<P, S>[] = [];
  if (timeline) {
    for (const ribbon of timeline.ribbons) {
      ribbons.push({ index: ribbons.length, number: ribbon.number, title: ribbon.title ?? `Scene ${ribbon.number}`, startSeconds: ribbon.startSeconds, seconds: ribbon.seconds, kind: "plan" });
      for (const slot of ribbon.slots) slots.push({ key: slot.key, number: slot.number, ribbon: ribbons.length - 1, title: slot.title || slot.shot?.label || "",
        startSeconds: slot.startSeconds, seconds: slot.seconds, shot: slot.shot, panel: slot.panel, steps: slot.steps, picture: filmSlotPicture(slot, lens) });
    }
  }
  const placed = new Set(slots.flatMap((slot) => slot.shot ? [slot.shot.id] : []));
  const rest = ordered.filter((shot) => !placed.has(shot.id));
  if (rest.length) {
    let at = timeline ? Math.max(timeline.totalSeconds, slots.reduce((end, slot) => Math.max(end, slot.startSeconds + slot.seconds), 0)) : 0;
    const start = at;
    const index = ribbons.length;
    for (const shot of rest) {
      const panel = panelOf(shot);
      const seconds = heldFor(shot);
      slots.push({ key: `shot:${shot.id}`, number: timeline ? slots.length + 1 : numbers.get(shot.id)!, ribbon: index, title: shot.label, startSeconds: at, seconds, shot, panel,
        steps: shotSteps(shot, panel, cut), picture: filmSlotPicture({ shot, panel }, lens) });
      at += seconds;
    }
    ribbons.push({ index, number: null, title: timeline ? "Not in the plan" : "The film", startSeconds: start, seconds: at - start, kind: timeline ? "unplaced" : "film" });
  }
  return {
    source: timeline ? timeline.source : "shots",
    ribbons,
    slots,
    totalSeconds: slots.reduce((end, slot) => Math.max(end, slot.startSeconds + slot.seconds), 0),
  };
}
