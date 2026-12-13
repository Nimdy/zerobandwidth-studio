/**
 * THE SOUNDTRACK NOBODY HEARD: the pure half (Visualize v2, #2). Client-safe.
 *
 * Every LTX 2.5 clip carries the sound the model made with its picture, and
 * the export plays the song instead. Film mode lays each shot's own track back
 * on its cut, on song time, and asks one question of it with
 * `lib/qa/av_sync.py`: does the picture's motion co-occur with a sound beyond
 * chance? This module is the arithmetic the page and the route share: where a
 * clip sits in the film (the export's own stretch rule), how far each cut is
 * from its beat, what a needle says, and the verdict line, written from the
 * data whatever it says.
 *
 * Nothing here says the model "listens". A needle says a motion envelope and
 * an onset envelope co-occur beyond chance, or that they do not.
 */

/* The event's key, instrument and names live in a leaf the GPU worker can import (soundtrack-event.ts). */
export {
  FILM_SOUNDTRACK_CLIP_MEASUREMENT,
  FILM_SOUNDTRACK_EVENT_KEY,
  FILM_SOUNDTRACK_INSTRUMENT,
  FILM_SOUNDTRACK_SPECTROGRAM_MEASUREMENT,
} from "@/lib/film/soundtrack-event";

/**
 * THE EXPORT'S OWN STRETCH RULE (lib/comfy/ffmpeg.ts, `stitchProject`): a clip
 * whose native length differs from its slot by more than this is retimed with
 * setpts to fill the slot; within it, the clip plays at its own speed and is
 * held on its last frame or trimmed to the slot. Held against the export's
 * source by tests/film-soundtrack-model.test.mjs.
 */
export const STITCH_STRETCH_TOLERANCE_SECONDS = 0.15;

export type FilmTrackState = "present" | "silent" | "no generated track";

export interface FilmTrackFacts {
  readonly state: FilmTrackState;
  readonly seconds?: number;
  readonly rmsDbfs?: number;
  readonly peakDbfs?: number;
  readonly perQuarterSecondDbfs?: readonly number[];
  readonly silentHeadSeconds?: number;
  readonly silentTailSeconds?: number;
  readonly stereoCorrelation?: number | null;
  readonly spectrum?: {
    readonly centroidHz: number;
    readonly rolloff85Hz: number;
    readonly bandSharesPercent: Readonly<Record<string, number>>;
  } | null;
  readonly onsets?: readonly number[];
  readonly onsetFrames?: readonly number[];
  readonly onsetsPerSecond?: number;
  readonly regularity?: number;
  readonly envelope?: readonly number[];
}

export interface FilmSpectrogramMeta {
  readonly width: number;
  readonly height: number;
  readonly pxPerSecond: number;
  readonly dbFloor: number;
  readonly dbCeiling: number;
  readonly fminHz: number;
  readonly fmaxHz: number;
}

/** What one clip's `measurements:soundtrack:v1` holds: its own facts, nothing about the song. */
export interface FilmClipMeasurement {
  readonly runId: string;
  readonly outputSha256: string;
  readonly recordedAt: string;
  readonly clip: { readonly frames: number; readonly fps: number; readonly width: number; readonly height: number };
  readonly motion: { readonly envelope: readonly (number | null)[] };
  readonly track: FilmTrackFacts;
  readonly spectrogram: (FilmSpectrogramMeta & { readonly sha256: string }) | null;
}

export interface FilmPlacement {
  /** Film seconds per clip second: 1 at native speed, slot/native when the export retimes it. */
  readonly ratio: number;
  readonly stretched: boolean;
  /** Seconds of the slot the clip does not fill at native speed (held on its last frame), or null when stretched. */
  readonly heldSeconds: number | null;
  /** Seconds of the clip the slot cuts off, or null when stretched. */
  readonly trimmedSeconds: number | null;
}

/** Where a clip's frames play in the film, by the export's own rule. */
export function filmPlacement(slotSeconds: number, clipSeconds: number): FilmPlacement {
  if (slotSeconds > 0.1 && clipSeconds > 0.1 && Math.abs(slotSeconds - clipSeconds) > STITCH_STRETCH_TOLERANCE_SECONDS) {
    return { ratio: slotSeconds / clipSeconds, stretched: true, heldSeconds: null, trimmedSeconds: null };
  }
  return {
    ratio: 1,
    stretched: false,
    heldSeconds: Math.max(0, slotSeconds - clipSeconds),
    trimmedSeconds: Math.max(0, clipSeconds - slotSeconds),
  };
}

export interface FilmCutOffsets {
  readonly cuts: number;
  readonly medianMs: number;
  readonly worstMs: number;
  readonly frameMs: number;
  /** Cuts no further from their nearest beat than one frame: the floor a cut on a frame grid can reach. */
  readonly withinFrame: number;
  /** Each cut (a shot's start after the first) as the export tiles it, and its distance to the nearest beat. */
  readonly perCut: readonly { readonly shotId: string; readonly at: number; readonly offsetMs: number }[];
}

function nearestDistance(sorted: readonly number[], at: number): number {
  let lo = 0;
  let hi = sorted.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] <= at) lo = mid; else hi = mid;
  }
  return Math.min(Math.abs(sorted[lo] - at), Math.abs(sorted[hi] - at));
}

/**
 * How far each cut lands from its nearest beat. A cut is where the export
 * puts it: the planned start rounded to its frame, exactly as `stitchProject`
 * tiles a song-driven cut. The first shot's start is not a cut.
 */
export function filmCutOffsets(
  shots: readonly { readonly shotId: string; readonly start: number }[],
  beats: readonly number[],
  fps: number,
): FilmCutOffsets | null {
  const sorted = [...beats].filter(Number.isFinite).sort((left, right) => left - right);
  if (sorted.length === 0 || shots.length < 2 || !(fps > 0)) return null;
  const perCut = shots.slice(1).map((shot) => {
    const at = Math.round(shot.start * fps) / fps;
    return { shotId: shot.shotId, at, offsetMs: nearestDistance(sorted, at) * 1000 };
  });
  const offsets = perCut.map((cut) => cut.offsetMs).sort((left, right) => left - right);
  const middle = offsets.length >> 1;
  const medianMs = offsets.length % 2 ? offsets[middle] : (offsets[middle - 1] + offsets[middle]) / 2;
  const frameMs = 1000 / fps;
  /* A thousandth of a millisecond of slack: a cut exactly one frame off reads one frame, not "over". */
  const withinFrame = offsets.filter((offset) => offset <= frameMs + 1e-3).length;
  return { cuts: perCut.length, medianMs, worstMs: offsets[offsets.length - 1], frameMs, withinFrame, perCut };
}

/* ------------------------------------------------------------ needles -- */

export interface FilmNullBand {
  readonly n: number;
  readonly p5: number | null;
  readonly p50: number | null;
  readonly p95: number | null;
  readonly percentile?: number | null;
}

/** One needle as av_sync.py placed it. */
export interface FilmNeedle {
  readonly r: number | null;
  readonly lag: number | null;
  readonly percentile: number | null;
  readonly binding: "other" | "near" | null;
  /** The binding null's band, the one drawn. */
  readonly null: FilmNullBand;
  readonly other: FilmNullBand;
  readonly near: FilmNullBand;
  readonly enoughDraws: boolean;
  readonly beyond: boolean;
  readonly nullKinds?: { readonly other: string; readonly near: string };
  readonly overlap?: {
    readonly onsets: number;
    readonly motionPeaks: number;
    readonly shared: number;
    readonly fraction: number | null;
    readonly sharedFrames: readonly number[];
    readonly motionPeakFrames: readonly number[];
  };
  readonly onsetFrames?: readonly number[];
  readonly againstKey?: string;
}

export type FilmNeedleSlot = FilmNeedle | { readonly state: string };

export function isFilmNeedle(slot: FilmNeedleSlot | null | undefined): slot is FilmNeedle {
  return Boolean(slot) && typeof (slot as FilmNeedle).beyond === "boolean";
}

export interface FilmSyncCounts {
  readonly measurable: number;
  readonly withTrack: number;
  readonly beyondSong: number;
  readonly beyondTrack: number;
  readonly beyondControl: number;
  readonly expectedByChanceSong: number;
  readonly expectedByChanceTrack: number;
}

export interface FilmSyncShot {
  readonly key: string;
  readonly frames: number;
  readonly song: FilmNeedleSlot;
  readonly track: FilmNeedleSlot;
  readonly control: FilmNeedleSlot;
}

export interface FilmSyncResult {
  readonly ok: true;
  readonly instrument: { readonly id: string; readonly version: string };
  readonly params: Readonly<Record<string, number>>;
  readonly shots: readonly FilmSyncShot[];
  readonly counts: FilmSyncCounts;
}

/**
 * THE CONTROL IS THE NULL'S OWN CHECK. Beyond chance about one shot in twenty
 * is what a working null gives a sound the shot was never made with; well
 * above that, the null is broken and no needle on the film should be read.
 */
export function controlTooOften(counts: FilmSyncCounts): boolean {
  const expected = counts.expectedByChanceTrack;
  return counts.withTrack > 0 && counts.beyondControl > Math.max(3, 2 * expected);
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

function ms(value: number): string {
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ms`;
}

/** The verdict, written by the data whatever it says. Each line is a sentence; none is a hardcoded conclusion. */
export function filmVerdictLines(input: {
  readonly offsets: FilmCutOffsets | null;
  readonly beatSource: string | null;
  readonly sync: FilmSyncCounts | null;
  readonly shots: number;
  readonly measuredClips: number;
}): string[] {
  const lines: string[] = [];
  const { offsets, sync } = input;
  lines.push(offsets
    ? `Cuts against the ${input.beatSource ?? "measured"} beats the cut follows: median ${ms(offsets.medianMs)}, worst ${ms(offsets.worstMs)} from the nearest; ${offsets.withinFrame} of ${plural(offsets.cuts, "cut", "cuts")} within one ${offsets.frameMs.toFixed(1)} ms frame.`
    : "Cuts against the beat: not measurable here (no beats, or fewer than two shots on song time).");
  if (!sync) {
    lines.push(`Motion beyond chance: not measured yet (${input.measuredClips} of ${input.shots} clips measured).`);
    return lines;
  }
  lines.push(
    `Motion beyond chance: ${sync.beyondSong} of ${sync.measurable} shots against the song, ${sync.beyondTrack} of ${sync.withTrack} against its own sound. `
    + `Chance alone puts about ${sync.expectedByChanceSong.toFixed(1)} and ${sync.expectedByChanceTrack.toFixed(1)} there; the control (another shot's sound) landed there ${sync.beyondControl} of ${sync.withTrack} times.`,
  );
  if (controlTooOften(sync)) {
    lines.push(`The control lands beyond chance ${sync.beyondControl} times where about ${sync.expectedByChanceTrack.toFixed(1)} is chance: the null is not holding on this film, so read no needle on it.`);
  }
  return lines;
}

/* ------------------------------------------------------------ the view -- */

export type FilmLane = "a2v" | "i2v";

export interface FilmCutView {
  readonly shotId: string;
  readonly index: number;
  readonly label: string;
  readonly packageId: string | null;
  /** `ltx25-a2v` heard the song (its track IS its slice); every other lane made its own sound from an empty audio latent. */
  readonly lane: FilmLane;
  readonly start: number;
  readonly end: number;
  readonly clip: { readonly url: string; readonly runId: string | null } | null;
  readonly edited: boolean;
  readonly measurement:
    | { readonly state: "measured"; readonly clipSeconds: number; readonly frames: number; readonly fps: number; readonly placement: FilmPlacement; readonly track: FilmTrackFacts; readonly spectrogram: FilmSpectrogramMeta | null; readonly recordedAt: string }
    | { readonly state: "not measured" | "no receipt" | "output changed"; readonly reason: string };
  readonly needles: { readonly song: FilmNeedleSlot; readonly track: FilmNeedleSlot; readonly control: FilmNeedleSlot } | null;
}

export interface FilmSectionView {
  readonly start: number;
  readonly end: number;
  readonly label: string;
  readonly energyLevel: string;
  readonly origin: "measured" | "artist";
}

export interface FilmRunnerStatus {
  readonly state: "idle" | "waiting" | "measuring" | "failed" | "done";
  readonly projectId: string | null;
  readonly detail: string;
  readonly done: number;
  readonly total: number;
  readonly updatedAt: string | null;
}

export interface FilmSoundtrackView {
  readonly projectId: string;
  readonly name: string;
  readonly fps: number;
  readonly durationSeconds: number;
  readonly song: {
    readonly url: string;
    readonly ref: { readonly filename: string; readonly subfolder: string; readonly type: string };
    readonly sha256: string | null;
    readonly durationSeconds: number;
    readonly beats: readonly number[];
    readonly beatSource: string | null;
    readonly sections: readonly FilmSectionView[];
    readonly spectrogram: FilmSpectrogramMeta | null;
  } | null;
  /** The exported film: the picture Film mode plays, always muted. */
  readonly picture: { readonly url: string; readonly createdAt: string; readonly clipCount: number } | null;
  readonly cuts: readonly FilmCutView[];
  readonly offsets: FilmCutOffsets | null;
  readonly sync: { readonly state: "measured"; readonly counts: FilmSyncCounts; readonly params: Readonly<Record<string, number>>; readonly inputSha256: string } | { readonly state: "not measured" | "stale"; readonly reason: string; readonly inputSha256: string | null };
  readonly verdict: readonly string[];
  readonly runner: FilmRunnerStatus;
}

/** The kinds the soundtrack route answers. */
export const FILM_SOUNDTRACK_KINDS = ["sync", "onsets", "spectrogram", "track"] as const;
export type FilmSoundtrackKind = (typeof FILM_SOUNDTRACK_KINDS)[number];

export function filmSoundtrackKind(value: unknown): FilmSoundtrackKind | null {
  return FILM_SOUNDTRACK_KINDS.includes(value as FilmSoundtrackKind) ? (value as FilmSoundtrackKind) : null;
}

/** One shot's envelopes for the drill-down (kind=onsets). */
export interface FilmShotOnsets {
  readonly shotId: string;
  readonly fps: number;
  readonly frames: number;
  readonly start: number;
  readonly placement: FilmPlacement;
  readonly motion: readonly (number | null)[];
  readonly track: { readonly state: FilmTrackState; readonly envelope: readonly number[]; readonly onsetFrames: readonly number[] } | null;
  readonly song: { readonly envelope: readonly number[]; readonly onsetFrames: readonly number[] } | null;
  readonly sharedPeaks: { readonly song: readonly number[]; readonly track: readonly number[] };
  readonly motionPeakFrames: readonly number[];
}
