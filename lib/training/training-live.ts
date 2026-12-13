/**
 * A TRAINING RUN AS IT HAPPENS: the rows the supervisor appends and the pure
 * readings the Studio takes of them (Training Studio B1-B4, B14, issue #181).
 * Client-safe: no fetch, no server import.
 *
 * Every row here was written by the trainer supervisor from ai-toolkit's own
 * output (scripts/trainer/trainer_supervisor.py): series.jsonl (a step and the
 * loss/lr ai-toolkit printed), events.jsonl (what it was doing), samples.jsonl
 * (the previews its sampler wrote, hashed), memory.jsonl and nvsmi.jsonl.
 * Nothing in this module invents a value; it only selects, groups and counts.
 */

export interface TrainingSeriesRow {
  readonly launchId: string;
  /** Seconds since that launch's supervisor started. */
  readonly t: number;
  readonly at: string;
  readonly step: number;
  readonly loss: number | null;
  readonly lr: number | null;
  /** Seconds since the step before in the same launch; null for a launch's first step. */
  readonly dt: number | null;
  /** More than one step between two bar lines (tqdm skipped a redraw). */
  readonly covers?: number;
}

export type TrainingEventKind =
  | "spawned" | "load-transformer" | "load-text-encoder" | "load-vaes" | "lora-network"
  | "cache-latents" | "cache-text" | "te-unload" | "first-step" | "resume-found"
  | "preprocess-start" | "preprocess-done"
  | "save-start" | "save-done" | "optimizer-saved"
  | "samples-start" | "sample-done" | "samples-done"
  | "stop-requested" | "stop-waits-previews" | "stop-after-previews" | "stop-sent" | "watchdog" | "exit";

export interface TrainingEventRow {
  readonly launchId: string;
  readonly seq: number;
  readonly t: number;
  readonly at: string;
  readonly kind: TrainingEventKind | string;
  readonly step?: number;
  readonly detail?: Readonly<Record<string, unknown>>;
}

export interface TrainingSampleRow {
  /** The launch that drew it; null when a later launch found it on disk unrecorded (then foundBy names that launch). */
  readonly launchId: string | null;
  readonly step: number;
  readonly index: number;
  readonly file: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly width: number | null;
  readonly height: number | null;
  readonly frames: number | null;
  readonly renderS: number | null;
  readonly renderBasis: "bar" | "file-seen" | null;
  readonly t: number;
  readonly at: string;
  readonly foundBy?: string;
}

export interface TrainingMemoryPoint {
  readonly at: string;
  readonly launchId: string | null;
  readonly memTotalMiB: number | null;
  readonly memAvailableMiB: number | null;
  readonly swapFreeMiB: number | null;
  readonly swapTotalMiB: number | null;
  readonly rssMiB: number | null;
  /** More than one sample stands for this point (older than the raw window): least MemAvailable, most RSS. */
  readonly samples: number;
}

export interface TrainingNvsmiPoint {
  readonly at: string;
  readonly launchId: string | null;
  readonly trainerUsedMiB: number | null;
  readonly gpuUtilPct: number | null;
  readonly gpuTempC: number | null;
  readonly gpuPowerW: number | null;
  readonly error: string | null;
  readonly samples: number;
}

/** What the trainer is doing, from its own lines (progress.json `activity`). */
export interface TrainingActivity {
  readonly kind: "loading" | "caching" | "previewing" | "training" | "saving";
  readonly step: number | null;
  readonly k: number | null;
  readonly n: number | null;
  readonly t: number;
}

const PAUSE_KINDS = new Set(["save-start", "save-done", "optimizer-saved", "samples-start", "sample-done", "samples-done"]);

/**
 * The seconds each step took in ONE launch, with every step whose interval
 * held a save or a preview left out (those are pauses, drawn as gaps, never
 * as a slow step), and a launch's first step left out (its dt is null: the
 * warm-up). Oldest first.
 */
export function stepDurations(series: readonly TrainingSeriesRow[], events: readonly TrainingEventRow[], launchId: string): number[] {
  const pauses = events.filter((event) => event.launchId === launchId && PAUSE_KINDS.has(event.kind)).map((event) => event.t);
  const out: number[] = [];
  for (const row of series) {
    if (row.launchId !== launchId || row.dt === null || !(row.dt > 0)) continue;
    const from = row.t - row.dt;
    if (pauses.some((t) => t > from && t <= row.t)) continue;
    out.push(row.covers && row.covers > 1 ? row.dt / row.covers : row.dt);
  }
  return out;
}

/**
 * Did this series row's interval hold a save or a preview (its dt is then a
 * pause plus a step, never a step)? The same test stepDurations applies.
 */
export function rowHeldPause(row: TrainingSeriesRow, events: readonly TrainingEventRow[]): boolean {
  if (row.dt === null) return false;
  const from = row.t - row.dt;
  return events.some((event) => event.launchId === row.launchId && PAUSE_KINDS.has(event.kind) && event.t > from && event.t <= row.t);
}

/** The steps whose previews finished, and whose checkpoints landed, per the events. */
export function doneSteps(events: readonly TrainingEventRow[]): { readonly sampled: ReadonlySet<number>; readonly saved: ReadonlySet<number> } {
  const sampled = new Set<number>();
  const saved = new Set<number>();
  for (const event of events) {
    if (typeof event.step !== "number") continue;
    if (event.kind === "samples-done") sampled.add(event.step);
    if (event.kind === "optimizer-saved") saved.add(event.step);
  }
  return { sampled, saved };
}

/** The median of this run's own preview stills (renderS read from the sampler's bar), or null before the first. */
export function medianStillSeconds(samples: readonly TrainingSampleRow[]): number | null {
  const values = samples.map((row) => row.renderS).filter((value): value is number => typeof value === "number" && value > 0).sort((a, b) => a - b);
  if (!values.length) return null;
  const mid = values.length >> 1;
  return values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
}

/**
 * Seams and discarded steps: a launch that resumed from checkpoint R after an
 * earlier launch reached step L > R ran steps R+1..L once and threw them away
 * (ai-toolkit saves nothing on interrupt). Each earlier launch's rows past the
 * next launch's start are "discarded"; they stay, drawn greyed, never joined.
 */
export function discardedSteps(series: readonly TrainingSeriesRow[]): { readonly seams: readonly { readonly launchId: string; readonly fromStep: number; readonly at: string }[]; readonly discarded: ReadonlySet<string> } {
  const launches: { id: string; first: TrainingSeriesRow }[] = [];
  for (const row of series) if (!launches.some((launch) => launch.id === row.launchId)) launches.push({ id: row.launchId, first: row });
  const discarded = new Set<string>();
  const seams: { launchId: string; fromStep: number; at: string }[] = [];
  launches.forEach((launch, index) => {
    if (index === 0) return;
    const resumedFrom = launch.first.step - (launch.first.covers ?? 1);
    seams.push({ launchId: launch.id, fromStep: resumedFrom, at: launch.first.at });
    for (const row of series) {
      const earlier = launches.findIndex((entry) => entry.id === row.launchId);
      if (earlier >= 0 && earlier < index && row.step > resumedFrom) discarded.add(`${row.launchId}:${row.step}`);
    }
  });
  return { seams: Object.freeze(seams), discarded };
}

/* ------------------------------------------------------------ memory and nvidia-smi, bucketed */

/** A memory.jsonl line as the supervisor writes it (bytes). */
export interface RawMemoryRow {
  readonly t?: number;
  readonly at?: string;
  readonly launchId?: string;
  readonly memAvailable?: number | null;
  readonly swapFree?: number | null;
  readonly rss?: number | null;
  readonly memTotal?: number | null;
  readonly swapTotal?: number | null;
}

/** An nvsmi.jsonl line as the supervisor writes it. */
export interface RawNvsmiRow {
  readonly t?: number;
  readonly at?: string;
  readonly launchId?: string;
  readonly trainerUsedMiB?: number | null;
  readonly gpuUtilPct?: number | null;
  readonly gpuTempC?: number | null;
  readonly gpuPowerW?: number | null;
  readonly error?: string | null;
}

export interface BucketOptions {
  /** Rows newer than this many ms before the last row stay one point each. */
  readonly rawWindowMs: number;
  /** Older rows are merged into buckets this long. */
  readonly bucketMs: number;
}

const MIB = 1024 * 1024;

function mib(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? Math.round((value / MIB) * 10) / 10 : null;
}

function minOf(a: number | null, b: number | null): number | null {
  return a === null ? b : b === null ? a : Math.min(a, b);
}

function maxOf(a: number | null, b: number | null): number | null {
  return a === null ? b : b === null ? a : Math.max(a, b);
}

function bucketed<R extends { at?: string }, P extends { at: string; samples: number }>(
  rows: readonly R[],
  options: BucketOptions,
  point: (row: R, at: string) => P,
  merge: (into: P, row: R) => P,
): P[] {
  const timed = rows.map((row) => ({ row, ms: typeof row.at === "string" ? Date.parse(row.at) : NaN })).filter((entry) => Number.isFinite(entry.ms));
  if (!timed.length) return [];
  const endMs = timed[timed.length - 1].ms;
  const out: P[] = [];
  let open: { key: number; point: P } | null = null;
  for (const { row, ms } of timed) {
    if (ms >= endMs - options.rawWindowMs) {
      if (open) {
        out.push(open.point);
        open = null;
      }
      out.push(point(row, row.at as string));
      continue;
    }
    const key = Math.floor(ms / options.bucketMs);
    if (open && open.key === key) {
      open.point = merge(open.point, row);
    } else {
      if (open) out.push(open.point);
      open = { key, point: point(row, new Date(key * options.bucketMs).toISOString()) };
    }
  }
  if (open) out.push(open.point);
  return out;
}

/**
 * memory.jsonl as points in MiB: every sample of the last `rawWindowMs`, and
 * older ones merged per bucket keeping the LEAST MemAvailable and swap free
 * and the MOST resident memory, never an average, so a dip that happened is
 * never smoothed away.
 */
export function memoryPoints(rows: readonly RawMemoryRow[], options: BucketOptions): TrainingMemoryPoint[] {
  return bucketed<RawMemoryRow, TrainingMemoryPoint>(rows, options, (row, at) => ({
    at,
    launchId: row.launchId ?? null,
    memTotalMiB: mib(row.memTotal),
    memAvailableMiB: mib(row.memAvailable),
    swapFreeMiB: mib(row.swapFree),
    swapTotalMiB: mib(row.swapTotal),
    rssMiB: mib(row.rss),
    samples: 1,
  }), (into, row) => ({
    ...into,
    memTotalMiB: maxOf(into.memTotalMiB, mib(row.memTotal)),
    memAvailableMiB: minOf(into.memAvailableMiB, mib(row.memAvailable)),
    swapFreeMiB: minOf(into.swapFreeMiB, mib(row.swapFree)),
    swapTotalMiB: maxOf(into.swapTotalMiB, mib(row.swapTotal)),
    rssMiB: maxOf(into.rssMiB, mib(row.rss)),
    samples: into.samples + 1,
  }));
}

/** nvsmi.jsonl as points: older samples merged per bucket keeping the MOST trainer memory, use, heat and power. */
export function nvsmiPoints(rows: readonly RawNvsmiRow[], options: BucketOptions): TrainingNvsmiPoint[] {
  const value = (entry: number | null | undefined) => (typeof entry === "number" && Number.isFinite(entry) ? entry : null);
  return bucketed<RawNvsmiRow, TrainingNvsmiPoint>(rows, options, (row, at) => ({
    at,
    launchId: row.launchId ?? null,
    trainerUsedMiB: value(row.trainerUsedMiB),
    gpuUtilPct: value(row.gpuUtilPct),
    gpuTempC: value(row.gpuTempC),
    gpuPowerW: value(row.gpuPowerW),
    error: row.error ?? null,
    samples: 1,
  }), (into, row) => ({
    ...into,
    trainerUsedMiB: maxOf(into.trainerUsedMiB, value(row.trainerUsedMiB)),
    gpuUtilPct: maxOf(into.gpuUtilPct, value(row.gpuUtilPct)),
    gpuTempC: maxOf(into.gpuTempC, value(row.gpuTempC)),
    gpuPowerW: maxOf(into.gpuPowerW, value(row.gpuPowerW)),
    error: into.error ?? row.error ?? null,
    samples: into.samples + 1,
  }));
}

/** The bucket that keeps a whole run near `points` points (Replay): never finer than 10 s. */
export function replayBucketMs(firstAt: string | undefined, lastAt: string | undefined, points = 4000): number {
  const span = (lastAt ? Date.parse(lastAt) : NaN) - (firstAt ? Date.parse(firstAt) : NaN);
  return Number.isFinite(span) && span > 0 ? Math.max(10_000, Math.ceil(span / points)) : 10_000;
}
