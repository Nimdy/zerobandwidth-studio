/**
 * WHAT A PRESS COSTS, BEFORE IT IS PRESSED (spec §3: "GPU · 1 clip · 6.0 s · about 4 min"). The location views studio
 * said it first (`location-view-cost.ts`, owner 2026-11-18: "yeah it takes time make sure they know"); this is that
 * sentence for any press that draws stills or animates clips, with the time read from what this machine measured
 * (`GET /api/telemetry`, read through `telemetry-view.ts`), never assumed. Where nothing comparable has run here, it says
 * so instead of guessing. An estimate is said as one: "about". Pure and client-safe.
 */
import { median, type ViewRender } from "@/lib/telemetry/telemetry-view";

export type RenderPressMedium = "still" | "clip";

/** The telemetry kind of a shot's still Run: the project-keyframe Workflow Package (the Still stage's press). */
export const SHOT_STILL_RENDER_KIND = "workflow-package-project-keyframe";
/** A shot's clip Runs: the render stages and chains of the clip stage. */
const SHOT_CLIP_RENDER_KINDS = new Set(["render-stage", "render-chain"]);

export interface MeasuredRenderTime {
  /** The median of the finished Runs' seconds. */
  readonly seconds: number;
  /** How many finished Runs it is the median of. */
  readonly count: number;
}

/**
 * How long a shot's still, or a shot's clip, takes on this machine: the median of the finished Runs of that same lane
 * in the telemetry answer. Lab Runs, sketches and place pictures are other lanes with other times (a sketch takes four
 * seconds where a shot's still takes three minutes), so they never stand in. Null when none has finished here.
 */
export function measuredRenderTime(renders: readonly ViewRender[] | null | undefined, medium: RenderPressMedium): MeasuredRenderTime | null {
  const seconds = (renders ?? []).filter((render) => render.status === "succeeded" && render.seconds != null && Number.isFinite(render.seconds) && render.seconds > 0
    && (medium === "still" ? render.kind === SHOT_STILL_RENDER_KIND : render.stage === "clip" && SHOT_CLIP_RENDER_KINDS.has(render.kind)))
    .map((render) => render.seconds as number);
  const middle = median(seconds);
  return middle === null ? null : { seconds: middle, count: seconds.length };
}

/** "about 80 s" under a hundred seconds, else whole minutes rounded up: "about 6 min". */
export function aboutTime(seconds: number): string {
  const safe = Math.max(1, Math.round(seconds));
  return safe < 100 ? `about ${safe} s` : `about ${Math.ceil(safe / 60)} min`;
}

/** "4 stills" / "1 clip". */
export function renderCount(medium: RenderPressMedium, count: number): string {
  return `${count} ${medium}${count === 1 ? "" : "s"}`;
}

/** "next in line", "2nd in line", "3rd in line"… */
export function queuePlace(position: number): string {
  if (position <= 1) return "next in line";
  const tens = position % 100;
  const suffix = tens >= 11 && tens <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[position % 10] ?? "th";
  return `${position}${suffix} in line`;
}

export const UNMEASURED_TIME = "time not measured on this machine yet";

export interface RenderPressCost {
  /** "GPU · 1 clip · 6.0 s · about 4 min", or "… · time not measured on this machine yet". */
  readonly text: string;
  /** Where the time came from, for the chip's title. */
  readonly basis: string;
  readonly measured: boolean;
}

/**
 * The cost a press carries: the GPU, how many stills or clips, a clip's length, and about how long, from this machine's
 * measured median for the same lane. `lengthSeconds` is the clip's own length. `measured` undefined means the times have
 * not been read yet: the cost then names only what is known and says nothing about time.
 */
export function renderPressCost(input: { readonly medium: RenderPressMedium; readonly count: number; readonly measured: MeasuredRenderTime | null | undefined; readonly lengthSeconds?: number | null;
  /** A lane whose Runs this machine's telemetry cannot tell apart from a shot's clip (a clip effect, P7): no time is borrowed from another lane. */
  readonly unmeasuredLane?: string }): RenderPressCost {
  const count = Math.max(1, Math.floor(input.count));
  const length = input.medium === "clip" && input.lengthSeconds != null && Number.isFinite(input.lengthSeconds) && input.lengthSeconds > 0
    ? `${input.lengthSeconds.toFixed(1)} s` : null;
  if (input.unmeasuredLane) {
    return {
      text: ["GPU", renderCount(input.medium, count), length, UNMEASURED_TIME].filter(Boolean).join(" · "),
      basis: `No time is measured for ${input.unmeasuredLane} on this machine: a shot's ${input.medium} is another lane, so its time is not borrowed.`,
      measured: false,
    };
  }
  const measured = input.measured ?? null;
  const time = input.measured === undefined ? null : measured ? aboutTime(measured.seconds * count) : UNMEASURED_TIME;
  const lane = input.medium === "still" ? "shot still" : "shot clip";
  return {
    text: ["GPU", renderCount(input.medium, count), length, time].filter(Boolean).join(" · "),
    basis: input.measured === undefined ? "Reading this machine's render times."
      : measured
        ? `The median of the last ${measured.count} finished ${lane}${measured.count === 1 ? "" : "s"} on this machine, ${aboutTime(measured.seconds).replace("about ", "")} each${count > 1 ? `, times ${count}` : ""}. An estimate: the machine's queue and the take's length can change it.`
        : `No ${lane} has finished on this machine yet, so there is no time to go by.`,
    measured: measured !== null,
  };
}
