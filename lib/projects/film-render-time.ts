import { ltx25Frames } from "@/lib/comfy/ltx-timing";
import { shotClipRequestSeconds } from "./film-clip-handle";

/**
 * HOW LONG A CLIP TAKES TO RENDER, SAID BEFORE IT IS PRESSED (owner, 2026-12-06: "we also should have UI UX that says
 * yeah shots that are 5.6 seconds take x time shot 8 10 16 20 seconds take this time... this is to be expected").
 *
 * Wall times of single Image → Video takes on the DGX Spark, `ltx25-i2v-two-stage`, 1920x1088 at 24 fps with sound, each
 * admitted to an idle GPU and timed from start to finish, so each includes loading the models (MEASURED_REFERENCE §8dw,
 * §8dx). They are keyed by the clip's own length in frames, as the graph made it. They are that machine's measurements and
 * are said as such: another machine renders at its own speed, and nothing here is a promise or a limit. Between two
 * measured lengths the time is read on the straight line between them; past the last, on the line through the last two.
 */
export const FILM_CLIP_RENDER_MEASURED: readonly { readonly clipSeconds: number; readonly wallSeconds: number }[] = Object.freeze([
  { clipSeconds: 129 / 24, wallSeconds: 300 },
  { clipSeconds: 201 / 24, wallSeconds: 398 },
  { clipSeconds: 249 / 24, wallSeconds: 521 },
  { clipSeconds: 393 / 24, wallSeconds: 891 },
  { clipSeconds: 481 / 24, wallSeconds: 1378 },
]);

/** Where the times were measured, said beside them. */
export const FILM_CLIP_RENDER_MEASURED_ON = "on the DGX Spark";

/** The wall seconds a clip `clipSeconds` long is expected to take to render, read from the measured lengths. */
export function filmClipRenderSeconds(clipSeconds: number): number {
  const points = FILM_CLIP_RENDER_MEASURED;
  if (!(clipSeconds > 0)) return 0;
  let at = points.findIndex((point) => point.clipSeconds >= clipSeconds);
  if (at === 0) return points[0].wallSeconds * clipSeconds / points[0].clipSeconds;
  if (at < 0) at = points.length - 1;
  const a = points[at - 1], b = points[at];
  return a.wallSeconds + (b.wallSeconds - a.wallSeconds) * (clipSeconds - a.clipSeconds) / (b.clipSeconds - a.clipSeconds);
}

type ClipShot = Parameters<typeof shotClipRequestSeconds>[0];

/** The length of the clip a shot's render makes: what it asks for (still start, hold, overlap) on the graph's frame grid. */
export function filmShotClipSeconds(shot: ClipShot): number {
  if (!(shot.fps > 0)) return shot.durationSeconds;
  return ltx25Frames(shotClipRequestSeconds(shot), shot.fps) / shot.fps;
}

/** A render time in words: "about 5 min", "about 1 h 10 min". */
export function filmRenderTimeWords(wallSeconds: number): string {
  const minutes = Math.max(1, Math.round(wallSeconds / 60));
  if (minutes < 60) return `about ${minutes} min`;
  const hours = Math.floor(minutes / 60), rest = minutes % 60;
  return `about ${hours} h${rest ? ` ${rest} min` : ""}`;
}

const said = (value: number) => `${Number(value.toFixed(1))} s`;
/** "A" or "An" before a length said aloud: "an 8 s shot", "an 11 s shot", "an 18 s shot". */
const article = (value: number) => /^(?:8|11|18)(?:\.|$)/.test(String(Number(value.toFixed(1)))) ? "An" : "A";

/** The lengths the scale names, as seconds on screen: the shortest Film shot to the longest. */
const SCALE = [5, 8, 10, 16, 19];

/** The scale in one line, by seconds on screen: "a 5 s shot about 6 min, 8 s about 7 min, …, 19 s about 22 min". */
export function filmRenderTimeScale(fps = 24): string {
  return SCALE.map((play, at) => `${at === 0 ? "a " : ""}${play} s${at === 0 ? " shot" : ""} ${filmRenderTimeWords(filmClipRenderSeconds(filmShotClipSeconds({ durationSeconds: play, fps, film: true })))}`).join(", ");
}

/** One shot's clip: how long it plays, how long its clip is made, and about how long that takes, with the scale beside it. */
export function filmClipRenderLine(shot: ClipShot): string {
  const clip = filmShotClipSeconds(shot), longer = clip - shot.durationSeconds > 0.05;
  return `${article(shot.durationSeconds)} ${said(shot.durationSeconds)} shot${longer ? ` renders a ${said(clip)} clip (the still start and the overlap the cut skips) and` : ""} takes ${filmRenderTimeWords(filmClipRenderSeconds(clip))} ${FILM_CLIP_RENDER_MEASURED_ON}. Longer shots take longer: ${filmRenderTimeScale(shot.fps > 0 ? shot.fps : 24)}. That is expected.`;
}

/** A set of shots' clips, rendered one after another: about how long in all; null for none. */
export function filmClipsRenderLine(shots: readonly ClipShot[]): string | null {
  if (!shots.length) return null;
  const total = shots.reduce((sum, shot) => sum + filmClipRenderSeconds(filmShotClipSeconds(shot)), 0);
  return `${shots.length === 1 ? "This clip renders" : `These ${shots.length} clips render one at a time,`} in ${filmRenderTimeWords(total)} ${FILM_CLIP_RENDER_MEASURED_ON}: ${filmRenderTimeScale(shots[0].fps > 0 ? shots[0].fps : 24)}. That is expected.`;
}
