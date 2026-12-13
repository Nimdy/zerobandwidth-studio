/**
 * THE TELEMETRY PAGE, AS A STORY (owner, 2026-11-17: "a completely overhaul and redesign of the telemetry page").
 *
 * Pure presentation over the GET /api/telemetry payload: what the machine rendered, how long it took, what had to be
 * redone, and where each dot on a chart sits. Nothing here reads a database, writes anything or decides a verdict; it
 * arranges what the route already answered, against the clock it is given, so the page and its tests agree.
 *
 * Two facts about the payload shape what this says:
 * - `renders` is the NEWEST N attempts (the route's default 200), so "since" is the oldest one in the answer and a
 *   count is never claimed for time the answer does not reach (`capped`, `weekPartial`).
 * - A Workflow Package attempt records its stage as "keyframe" even when LTX rendered a video (the Lab's i2v and t2v
 *   Runs), so `renderMedium` reads a clip from the stage OR from a video engine, and the page says that it does.
 */

export interface ViewRender {
  readonly id: string;
  readonly kind: string;
  readonly stage: string | null;
  readonly status: string;
  readonly shotId: string | null;
  readonly projectId: string | null;
  readonly shotLabel?: string | null;
  readonly projectName?: string | null;
  readonly engine?: string | null;
  readonly seconds: number | null;
  readonly at: string;
  readonly error: string | null;
}

export interface ViewMediaRef {
  readonly filename: string;
  readonly subfolder: string;
  readonly type: string;
  /** Set by GET /api/telemetry when the file is gone from this host (lib/telemetry/media-availability-server.ts). */
  readonly available?: false;
}

/** The record names a picture whose file has since been deleted: show the unavailable placeholder, request nothing. */
export const mediaDeleted = (ref: { readonly available?: false } | null | undefined): boolean => ref?.available === false;

/** The route's default window: GET /api/telemetry answers the newest 200 renders. */
export const RENDER_WINDOW = 200;
/** A second of a clip whose picture changes less than this, on average, between frames reads as near-still
 *  (lib/qa/inspect_clip.py counts a full second under it as a dead second). */
export const NEAR_STILL_MOTION = 0.5;

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

// ── Words ───────────────────────────────────────────────────────────────────

/** A duration in plain words: "45 s", "2.6 min", "14 min", "4.3 h" (a number never wraps away from its unit). */
export function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return "—";
  if (seconds === 0) return "0\u00a0s";
  if (seconds < 1) return "under 1\u00a0s";
  if (seconds < 90) return `${Math.round(seconds)}\u00a0s`;
  const minutes = seconds / 60;
  if (minutes < 90) return `${minutes < 10 ? minutes.toFixed(1) : Math.round(minutes)}\u00a0min`;
  const hours = minutes / 60;
  return `${hours < 10 ? hours.toFixed(1) : Math.round(hours)}\u00a0h`;
}

export const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;

const time = (iso: string) => {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
};

/** Local midnight of the day holding `ms`. */
export function localDayStart(ms: number): number {
  const day = new Date(ms);
  day.setHours(0, 0, 0, 0);
  return day.getTime();
}

const dayShift = (dayStart: number, days: number) => {
  const day = new Date(dayStart);
  day.setDate(day.getDate() + days);
  return day.getTime();
};

const WEEKDAY_DAY = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric" });
const WEEKDAY_DATE = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short" });
const CLOCK = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });

/** "Thu 12 Nov". */
export const dateWords = (ms: number) => WEEKDAY_DATE.format(ms);
/** "03:37", the viewer's clock. */
export const clockWords = (at: string | number) => {
  const ms = typeof at === "number" ? at : time(at);
  return ms === null ? String(at) : CLOCK.format(ms);
};

/** "Today", "Yesterday", or "Sun 15 Nov". */
export function dayWords(ms: number, now: number): string {
  const today = localDayStart(now);
  const day = localDayStart(ms);
  if (day === today) return "Today";
  if (day === dayShift(today, -1)) return "Yesterday";
  return dateWords(ms);
}

/** "just now", "12 min ago", "5 h ago", "3 days ago". */
export function agoWords(iso: string, now: number): string {
  const ms = time(iso);
  if (ms === null) return iso;
  const seconds = Math.max(0, (now - ms) / 1000);
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`;
  if (seconds < 86_400) return `${Math.round(seconds / 3600)} h ago`;
  const days = Math.round(seconds / 86_400);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

// ── What a render is ────────────────────────────────────────────────────────

export type RenderMedium = "still" | "clip";

/** A clip by its stage, or by an engine that only makes video (LTX, Wan); every other render is a still. */
export function renderMedium(render: Pick<ViewRender, "stage" | "engine">): RenderMedium {
  if (render.stage === "clip") return "clip";
  const engine = (render.engine ?? "").trim().toLowerCase();
  return /^(ltx|wan)/.test(engine) ? "clip" : "still";
}

/** Failed or stopped: work that did not finish. */
export const renderTroubled = (status: string) => status === "failed" || status === "stopped";

/** What a person would call the take: its shot or Run label, else its kind. */
export const renderName = (render: Pick<ViewRender, "shotLabel" | "kind">) => render.shotLabel?.trim() || render.kind;

export function median(values: readonly number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// ── Engines: color follows the engine, never its rank ────────────────────────

export interface SeriesStyle {
  readonly key: string;
  readonly label: string;
  /** A CSS color: the studio's series token, with its validated hex as the fallback. */
  readonly color: string;
}

/*
 * Three named slots (a scatter compares every pair of dots, and three is as many hues as stay apart for every reader:
 * validated against the panel surface, all pairs, by the dataviz validator). Every other engine is "Other", in the
 * recessive gray, and the tooltip still names it.
 */
const ENGINE_SLOTS: readonly SeriesStyle[] = [
  { key: "z-image", label: "z-image", color: "var(--zb-tel-series-1, #0d9fd2)" },
  { key: "ltx", label: "ltx", color: "var(--zb-tel-series-2, #8b5cf6)" },
  { key: "ltx-template-reference", label: "ltx-template-reference", color: "var(--zb-tel-series-3, #e06a5a)" },
];
export const OTHER_SERIES: SeriesStyle = { key: "other", label: "Other engines", color: "var(--zb-tel-series-other, #7c84ad)" };

export function engineSeries(engine: string | null | undefined): SeriesStyle {
  const name = (engine ?? "").trim();
  return ENGINE_SLOTS.find((slot) => slot.key === name) ?? OTHER_SERIES;
}

// ── The headline ─────────────────────────────────────────────────────────────

export interface TypicalTime {
  readonly median: number;
  readonly count: number;
  readonly fastest: number;
  readonly slowest: number;
}

export interface DayBucket {
  readonly start: number;
  readonly label: string;
  readonly renders: number;
  readonly stillMedian: number | null;
  readonly clipMedian: number | null;
}

export interface TelemetryHeadline {
  readonly count: number;
  readonly stills: number;
  readonly clips: number;
  /** The oldest render in the answer, or null when there is none. */
  readonly since: number | null;
  /** The answer holds the whole window, so older renders exist beyond it. */
  readonly capped: boolean;
  /** Seconds of rendering the answer records. */
  readonly seconds: number;
  readonly today: number;
  readonly week: number;
  /** The window starts inside the last seven days and is capped: the week's count is a floor. */
  readonly weekPartial: boolean;
  readonly running: number;
  /** Failed or stopped in the window. */
  readonly troubled: number;
  readonly still: TypicalTime | null;
  readonly clip: TypicalTime | null;
  /** Subjects (a shot, a place, a concept) rendered more than once as the same kind (still or clip) in the window. */
  readonly rerendered: { readonly shots: number; readonly of: number };
  /** The last seven days, oldest first. */
  readonly days: readonly DayBucket[];
}

function typical(values: readonly number[]): TypicalTime | null {
  const middle = median(values);
  if (middle === null) return null;
  return { median: middle, count: values.length, fastest: Math.min(...values), slowest: Math.max(...values) };
}

export function telemetryHeadline(renders: readonly ViewRender[], now: number, windowSize = RENDER_WINDOW): TelemetryHeadline {
  const dated = renders.map((render) => ({ render, at: time(render.at) })).filter((entry): entry is { render: ViewRender; at: number } => entry.at !== null);
  const since = dated.length ? Math.min(...dated.map((entry) => entry.at)) : null;
  const capped = renders.length >= windowSize;
  const today = localDayStart(now);
  const weekStart = dayShift(today, -6);
  const finished = (medium: RenderMedium) => renders
    .filter((render) => render.status === "succeeded" && render.seconds != null && Number.isFinite(render.seconds) && renderMedium(render) === medium)
    .map((render) => render.seconds as number);
  /* A Lab Run is its own subject (its shot id is its own id), so it can never be "rendered again". */
  const subjects = renders.filter((render) => render.shotId && render.shotId !== render.id);
  const takes = new Map<string, number>();
  for (const render of subjects) {
    const key = `${render.shotId}:${renderMedium(render)}`;
    takes.set(key, (takes.get(key) ?? 0) + 1);
  }
  const shots = new Set(subjects.map((render) => render.shotId));
  const rerenderedShots = new Set([...takes].filter(([, count]) => count > 1).map(([key]) => key.split(":")[0]));
  const days: DayBucket[] = Array.from({ length: 7 }, (_, index) => {
    const start = dayShift(today, index - 6);
    const end = dayShift(start, 1);
    const inDay = dated.filter((entry) => entry.at >= start && entry.at < end).map((entry) => entry.render);
    const seconds = (medium: RenderMedium) => inDay
      .filter((render) => render.status === "succeeded" && render.seconds != null && renderMedium(render) === medium)
      .map((render) => render.seconds as number);
    return { start, label: WEEKDAY_DAY.format(start), renders: inDay.length, stillMedian: median(seconds("still")), clipMedian: median(seconds("clip")) };
  });
  return {
    count: renders.length,
    stills: renders.filter((render) => renderMedium(render) === "still").length,
    clips: renders.filter((render) => renderMedium(render) === "clip").length,
    since,
    capped,
    seconds: renders.reduce((total, render) => total + (render.seconds != null && Number.isFinite(render.seconds) ? render.seconds : 0), 0),
    today: dated.filter((entry) => entry.at >= today).length,
    week: dated.filter((entry) => entry.at >= weekStart).length,
    weekPartial: capped && since !== null && since > weekStart,
    running: renders.filter((render) => render.status === "running").length,
    troubled: renders.filter((render) => renderTroubled(render.status)).length,
    still: typical(finished("still")),
    clip: typical(finished("clip")),
    rerendered: { shots: rerenderedShots.size, of: shots.size },
    days,
  };
}

// ── The render-time chart ────────────────────────────────────────────────────

export interface AxisTick {
  /** 0..1 along the axis (x from the left, y from the bottom). */
  readonly at: number;
  readonly label: string;
}

export interface TimelinePoint {
  readonly id: string;
  readonly at: number;
  readonly seconds: number;
  /** 0..1 from the left. */
  readonly x: number;
  /** 0..1 from the bottom; 1 when the render is beyond the scale. */
  readonly y: number;
  readonly beyond: boolean;
  readonly series: SeriesStyle;
  readonly engine: string;
  readonly stage: string | null;
  readonly name: string;
  readonly project: string | null;
  readonly status: string;
  readonly troubled: boolean;
}

export interface TimelineFacet {
  readonly medium: RenderMedium;
  readonly points: readonly TimelinePoint[];
  readonly yTicks: readonly AxisTick[];
  readonly yMax: number;
  readonly median: number | null;
  /** 0..1 from the bottom, or null. */
  readonly medianAt: number | null;
  readonly beyond: number;
}

export interface TimelineModel {
  readonly start: number;
  readonly end: number;
  readonly xTicks: readonly AxisTick[];
  readonly facets: readonly TimelineFacet[];
  /** Every series drawn, in slot order, with its count. */
  readonly series: readonly (SeriesStyle & { readonly count: number; readonly engines: readonly string[] })[];
  /** Renders with no time yet (running, queued). */
  readonly pending: number;
  readonly troubled: number;
}

const DURATION_STEPS = [5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 14_400];

export const durationTickLabel = (seconds: number) => seconds === 0 ? "0" : seconds < 60 ? `${seconds} s` : seconds % 3600 === 0 ? `${seconds / 3600} h` : `${seconds / 60} min`;

/**
 * A duration axis that a single outlier cannot flatten: the scale reaches every render up to two and a half times the
 * 95th percentile, and a render beyond that (a run that sat for an hour) is drawn at the top edge, marked, with its
 * real time in the tooltip and the table.
 */
export function durationScale(values: readonly number[]): { readonly max: number; readonly ticks: readonly number[] } {
  if (!values.length) return { max: 60, ticks: [0, 30, 60] };
  const sorted = [...values].sort((a, b) => a - b);
  const top = sorted[sorted.length - 1];
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
  const ordinary = sorted.filter((value) => value <= p95 * 2.5);
  const cap = Math.max(1, ordinary.length ? ordinary[ordinary.length - 1] : top);
  const step = DURATION_STEPS.find((candidate) => cap / candidate <= 5) ?? Math.ceil(cap / 5 / 3600) * 3600;
  const max = Math.max(step, Math.ceil(cap / step) * step);
  const ticks: number[] = [];
  for (let value = 0; value <= max + 1e-9; value += step) ticks.push(value);
  return { max, ticks };
}

function timeTicks(start: number, end: number): AxisTick[] {
  const span = end - start;
  if (span <= 0) return [];
  const ticks: AxisTick[] = [];
  if (span < 36 * HOUR_MS) {
    const step = span < 8 * HOUR_MS ? 2 * HOUR_MS : 6 * HOUR_MS;
    const first = new Date(start);
    first.setMinutes(0, 0, 0);
    for (let at = first.getTime(); at <= end; at += HOUR_MS) {
      if (at < start || new Date(at).getHours() % (step / HOUR_MS) !== 0) continue;
      ticks.push({ at: (at - start) / span, label: CLOCK.format(at) });
    }
    return ticks;
  }
  const days: number[] = [];
  for (let at = dayShift(localDayStart(start), 1); at <= end; at = dayShift(at, 1)) days.push(at);
  const every = Math.max(1, Math.ceil(days.length / 8));
  days.forEach((at, index) => {
    if (index % every === 0) ticks.push({ at: (at - start) / span, label: WEEKDAY_DAY.format(at) });
  });
  return ticks;
}

export function renderTimeline(renders: readonly ViewRender[], now: number): TimelineModel {
  const timed = renders
    .map((render) => ({ render, at: time(render.at) }))
    .filter((entry): entry is { render: ViewRender; at: number } => entry.at !== null && entry.render.seconds != null && Number.isFinite(entry.render.seconds));
  const pending = renders.filter((render) => render.seconds == null).length;
  if (!timed.length) return { start: now - DAY_MS, end: now, xTicks: [], facets: [], series: [], pending, troubled: 0 };
  const end = Math.max(now, ...timed.map((entry) => entry.at));
  const start = Math.min(end - HOUR_MS, ...timed.map((entry) => entry.at));
  const span = end - start;
  const facets: TimelineFacet[] = (["still", "clip"] as const).flatMap((medium) => {
    const mine = timed.filter((entry) => renderMedium(entry.render) === medium);
    if (!mine.length) return [];
    const { max, ticks } = durationScale(mine.map((entry) => entry.render.seconds as number));
    const finished = mine.filter((entry) => entry.render.status === "succeeded").map((entry) => entry.render.seconds as number);
    const middle = median(finished);
    const points: TimelinePoint[] = mine
      .sort((a, b) => a.at - b.at)
      .map(({ render, at }) => {
        const seconds = render.seconds as number;
        const engine = (render.engine ?? "").trim() || "unknown";
        return {
          id: render.id,
          at,
          seconds,
          x: (at - start) / span,
          y: Math.min(1, seconds / max),
          beyond: seconds > max,
          series: engineSeries(engine),
          engine,
          stage: render.stage,
          name: renderName(render),
          project: render.projectName ?? null,
          status: render.status,
          troubled: renderTroubled(render.status),
        };
      });
    return [{
      medium,
      points,
      yTicks: ticks.map((value) => ({ at: value / max, label: durationTickLabel(value) })),
      yMax: max,
      median: middle,
      medianAt: middle === null ? null : Math.min(1, middle / max),
      beyond: points.filter((point) => point.beyond).length,
    }];
  });
  const all = facets.flatMap((facet) => facet.points);
  const slots = [...ENGINE_SLOTS, OTHER_SERIES];
  const series = slots
    .map((slot) => {
      const mine = all.filter((point) => point.series.key === slot.key);
      return { ...slot, count: mine.length, engines: [...new Set(mine.map((point) => point.engine))] };
    })
    .filter((entry) => entry.count > 0);
  return { start, end, xTicks: timeTicks(start, end), facets, series, pending, troubled: all.filter((point) => point.troubled).length };
}

/** The point nearest a pointer, in the plot's own pixels (so a dense burst picks what is under the finger). */
export function nearestPoint(points: readonly TimelinePoint[], fx: number, fy: number, width: number, height: number, reach = 28): number | null {
  let best: number | null = null;
  let bestDistance = reach * reach;
  points.forEach((point, index) => {
    const dx = (point.x - fx) * width;
    const dy = (point.y - fy) * height;
    const distance = dx * dx + dy * dy;
    if (distance <= bestDistance) {
      best = index;
      bestDistance = distance;
    }
  });
  return best;
}

// ── Quality checks ──────────────────────────────────────────────────────────

export interface GateDecision {
  readonly id: string;
  readonly pass: boolean;
  readonly retake: boolean;
  readonly score: number | null;
  readonly attempt: number | null;
  readonly reasons: readonly string[];
  readonly shotId: string | null;
  readonly at: string;
}

export interface GateView {
  readonly total: number;
  readonly firstTime: number;
  readonly onRetake: number;
  readonly failed: number;
  /** Verdicts that are neither pass nor fail. */
  readonly other: number;
  readonly decisions: readonly GateDecision[];
}

export function gateView(gate: { total: number; pass: number; fail: number; savedByRetake: number; recent: readonly Record<string, unknown>[] }): GateView {
  const firstTime = Math.max(0, gate.pass - gate.savedByRetake);
  return {
    total: gate.total,
    firstTime,
    onRetake: gate.savedByRetake,
    failed: gate.fail,
    other: Math.max(0, gate.total - gate.pass - gate.fail),
    decisions: gate.recent.slice(-60).map((row, index) => {
      const attempt = row.attempt == null ? null : Number(row.attempt);
      const score = Number(row.score);
      return {
        id: typeof row.id === "string" ? row.id : `decision-${index}`,
        pass: row.verdict === "pass",
        retake: Number(row.attempt) > 0,
        score: Number.isFinite(score) ? score : null,
        attempt: attempt !== null && Number.isFinite(attempt) ? attempt : null,
        reasons: Array.isArray(row.reasons) ? row.reasons.filter((reason): reason is string => typeof reason === "string") : [],
        shotId: typeof row.shotId === "string" ? row.shotId : null,
        at: typeof row.at === "string" ? row.at : "",
      };
    }),
  };
}

/** The critic's 1–10 scores, one bin per whole score (a score rounds to its bin). */
export const criticBin = (score: number) => Math.min(9, Math.max(0, Math.round(score) - 1));

export function criticBins(scores: readonly number[]): readonly number[] {
  const bins = new Array<number>(10).fill(0);
  for (const score of scores) if (Number.isFinite(score)) bins[criticBin(score)] += 1;
  return bins;
}

/** The Shot of the newest review whose score lands in `bin`, or null. */
export function newestReviewShot(recent: readonly Record<string, unknown>[], bin: number): string | null {
  const hit = [...recent].reverse().find((review) => criticBin(Number(review.score)) === bin);
  return typeof hit?.shotId === "string" ? hit.shotId : null;
}

// ── How each clip moves ─────────────────────────────────────────────────────

export interface MotionRow {
  readonly id: string;
  readonly shotId: string | null;
  readonly name: string;
  readonly take: number | null;
  readonly at: string;
  readonly seconds: number | null;
  readonly perSecond: readonly number[];
  readonly mean: number | null;
  readonly deadSeconds: number;
  readonly engine: string | null;
}

/** "her-look_ltx_reference_00001_.mp4" -> { name: "her look", take: 1 }. */
export function clipFileWords(filename: string | null | undefined): { name: string | null; take: number | null } {
  if (!filename) return { name: null, take: null };
  const base = filename.replace(/^.*\//, "").replace(/\.[a-z0-9]+$/i, "");
  const counter = base.match(/_(\d{3,6})_?$/);
  const stem = base.replace(/_(\d{3,6})_?$/, "").replace(/_(ltx|wan)(_[a-z0-9]+)*$/i, "").replace(/[-_]+/g, " ").trim();
  return { name: stem || null, take: counter ? Number(counter[1]) : null };
}

const MOTION_STEPS = [1, 2, 3, 4, 5, 6, 8, 10, 15, 20, 30, 40, 60, 80, 120, 160, 255];

export function motionRows(clips: readonly Record<string, unknown>[], names: ReadonlyMap<string, string>, limit = 12): { readonly rows: readonly MotionRow[]; readonly scaleMax: number } {
  const rows = clips.slice(-limit).reverse().map((clip, index): MotionRow => {
    const shotId = typeof clip.shotId === "string" ? clip.shotId : null;
    const file = clipFileWords(typeof clip.clip === "string" ? clip.clip : null);
    const perSecond = Array.isArray(clip.perSecondMotion) ? clip.perSecondMotion.map(Number).filter(Number.isFinite) : [];
    const mean = Number(clip.motionMean);
    const seconds = Number(clip.seconds);
    return {
      id: typeof clip.id === "string" ? clip.id : `clip-${index}`,
      shotId,
      name: (shotId && names.get(shotId)) || (typeof clip.label === "string" && clip.label.trim()) || file.name || "Untitled take",
      take: file.take,
      at: typeof clip.at === "string" ? clip.at : "",
      seconds: Number.isFinite(seconds) ? seconds : null,
      perSecond,
      mean: clip.motionMean != null && Number.isFinite(mean) ? mean : null,
      deadSeconds: Number(clip.deadSeconds) || 0,
      engine: typeof clip.engine === "string" ? clip.engine : null,
    };
  });
  const top = Math.max(0, ...rows.flatMap((row) => row.perSecond));
  return { rows, scaleMax: MOTION_STEPS.find((step) => step >= top) ?? Math.ceil(top) };
}

// ── Names and pictures a take already carries ────────────────────────────────

/** Shot id -> the label a person gave it, from the renders and case files the answer holds. */
export function shotNames(renders: readonly ViewRender[], cases: readonly { shotId: string | null; shotLabel: string | null }[]): Map<string, string> {
  const names = new Map<string, string>();
  for (const entry of [...renders, ...cases]) {
    const label = entry.shotLabel?.trim();
    if (entry.shotId && label && !names.has(entry.shotId)) names.set(entry.shotId, label);
  }
  return names;
}

/** Shot id -> the picture its newest case file already carries. */
export function shotPictures(cases: readonly { shotId: string | null; keyframeRef: ViewMediaRef | null }[]): Map<string, ViewMediaRef> {
  const pictures = new Map<string, ViewMediaRef>();
  for (const entry of cases) if (entry.shotId && entry.keyframeRef && !pictures.has(entry.shotId)) pictures.set(entry.shotId, entry.keyframeRef);
  return pictures;
}

export const isVideoFile = (filename: string | null | undefined) => /\.(mp4|webm|mov|mkv)$/i.test(filename ?? "");

/** The view route's URL for a picture; a still is asked for at thumbnail width, a video whole. */
export function pictureUrl(ref: ViewMediaRef | null | undefined, width?: 320 | 480 | 640): string | null {
  if (!ref?.filename || mediaDeleted(ref)) return null;
  const params = new URLSearchParams({ filename: ref.filename, subfolder: ref.subfolder, type: ref.type });
  if (width && !isVideoFile(ref.filename)) params.set("w", String(width));
  return `/api/comfy/view?${params}`;
}

// ── Case files as a timeline ────────────────────────────────────────────────

/** Items newest first, grouped by the viewer's day ("Today", "Yesterday", "Sun 15 Nov"); undated items last. */
export function dayGroups<T extends { readonly at: string }>(items: readonly T[], now: number): { key: string; label: string; items: T[] }[] {
  const groups = new Map<string, { key: string; label: string; items: T[] }>();
  const ordered = [...items].sort((a, b) => (time(b.at) ?? -Infinity) - (time(a.at) ?? -Infinity));
  for (const item of ordered) {
    const ms = time(item.at);
    const key = ms === null ? "undated" : String(localDayStart(ms));
    const group = groups.get(key) ?? { key, label: ms === null ? "Undated" : dayWords(ms, now), items: [] };
    group.items.push(item);
    groups.set(key, group);
  }
  return [...groups.values()];
}
