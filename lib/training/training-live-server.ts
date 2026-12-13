import "server-only";

import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { listActiveGpuJobs, trainingJobsForRun, type JobRecord } from "@/lib/projects/gpu-job-store";
import { readExistingCockpitDb } from "@/lib/server/sqlite-read-only";
import { trainerBackend, trainersDir } from "@/lib/training/trainer-backends";
import { bucketForFrames } from "@/lib/training/training-rates";
import { nextCheckpoint, trainingEstimate, type TrainingEstimate } from "@/lib/training/training-eta";
import { trainingContinuation } from "@/lib/training/training-continuation";
import {
  doneSteps,
  medianStillSeconds,
  rowHeldPause,
  memoryPoints,
  nvsmiPoints,
  replayBucketMs,
  stepDurations,
  type RawMemoryRow,
  type RawNvsmiRow,
  type TrainingActivity,
  type TrainingEventRow,
  type TrainingMemoryPoint,
  type TrainingNvsmiPoint,
  type TrainingSampleRow,
  type TrainingSeriesRow,
} from "@/lib/training/training-live";
import { trainingNarration, trainingNow, type TrainingNarration, type TrainingNow } from "@/lib/training/training-narration";
import { RUN_FILES, readJsonlFrom, readLogFrom, readRunJson } from "@/lib/training/training-run-files";
import { readTrainingRun, type TrainingRunRow } from "@/lib/training/training-run-store";

/**
 * THE LIVE READ OF A TRAINING RUN (Training Studio B14, B17, B24; issue #181):
 * `GET /api/training/runs/[runId]/live`. Everything the Run stop draws, from
 * the records only: the run row and its attempts on the ledger, and the files
 * the supervisor appended in the run folder (series, events, memory,
 * nvidia-smi, samples, train.log, progress.json).
 *
 * A READ. It opens files read-only and runs SELECTs; it never ingests,
 * settles, hashes a checkpoint or writes a row (the GPU worker's runner does
 * those, in its poll loop). It is polled every 2 s while the page is visible,
 * so it answers 304 to an unchanged ETag.
 *
 * CURSORS ARE BYTE OFFSETS into the append-only files, one per stream, handed
 * back as `cursors` and sent again on the next poll (`?series=&events=&
 * memory=&nvsmi=&samples=&log=`). Not steps or times: a resume re-runs steps
 * an earlier launch already reached (both are kept: the earlier ones were run
 * and discarded), and every launch's `t` starts again at 0, so neither a step
 * nor a time can say what a client has already seen; a byte offset can. A
 * cursor of 0 (the first poll) returns the whole stream, the memory and
 * nvidia-smi series at 1 Hz for their last 30 minutes and in 10 s buckets
 * before that (the least MemAvailable and the most trainer memory per bucket,
 * never an average); `?full=1` returns the whole run near 4,000 points, for
 * Replay.
 *
 * What it adds, and labels: the state now and one sentence of what and why
 * (lib/training/training-narration.ts), the estimate with its arithmetic
 * (lib/training/training-eta.ts, `label: "estimate"`), the waits in the queue
 * by the Lab's own medians, and the cost of each Stop.
 */

export const LIVE_RAW_WINDOW_MS = 30 * 60_000;
export const LIVE_BUCKET_MS = 10_000;

export interface TrainingLiveCursors {
  readonly series: number;
  readonly events: number;
  readonly memory: number;
  readonly nvsmi: number;
  readonly samples: number;
  readonly log: number;
}

export const ZERO_CURSORS: TrainingLiveCursors = Object.freeze({ series: 0, events: 0, memory: 0, nvsmi: 0, samples: 0, log: 0 });

export function parseLiveQuery(params: URLSearchParams): { readonly cursors: TrainingLiveCursors; readonly full: boolean } {
  const cursor = (key: keyof TrainingLiveCursors) => {
    const value = Number(params.get(key) ?? 0);
    return Number.isSafeInteger(value) && value >= 0 ? value : 0;
  };
  return {
    cursors: { series: cursor("series"), events: cursor("events"), memory: cursor("memory"), nvsmi: cursor("nvsmi"), samples: cursor("samples"), log: cursor("log") },
    full: params.get("full") === "1",
  };
}

export interface TrainingLiveAttempt {
  readonly jobId: string;
  readonly launchId: string | null;
  readonly mode: string;
  readonly status: string;
  readonly createdAt: string;
  readonly startedAt: string | null;
  readonly endedAt: string | null;
  readonly outcome: string | null;
  readonly outcomeSentence: string | null;
  /** The step the launch started at and the last it reached, from its own series lines (else its progress file). */
  readonly startStep: number | null;
  readonly lastStep: number | null;
}

export interface TrainingLiveCheckpoint {
  readonly step: number | null;
  readonly file: string;
  /** Hashed and key-checked by the Cockpit (the runner's poll loop, or the settle); null until then. */
  readonly sha256: string | null;
  readonly bytes: number | null;
  readonly keys: number | null;
  readonly loraModules: number | null;
  readonly rank: number | null;
  readonly keysMatchReference: boolean | null;
  /** Its optimizer landed too (a stop at this checkpoint keeps it), per the supervisor or the Cockpit's inspection. */
  readonly complete: boolean;
  /** The adapter registry's candidate for it, or why the import refused it (the runner's import, B16); null until imported. */
  readonly adapter: { readonly sha256: string; readonly state: string } | { readonly refused: { readonly code: string; readonly message: string } } | null;
}

export interface TrainingLiveQueueRow {
  readonly jobId: string;
  readonly kind: string;
  readonly label: string;
  readonly status: string;
  readonly queuedAt: string;
  /** The median seconds of this package's finished Lab Runs, or null (not a Lab Run, or none finished). */
  readonly estimateS: number | null;
  readonly basis: string | null;
}

export interface TrainingLiveView {
  readonly run: {
    readonly runId: string;
    readonly status: string;
    readonly subjectName: string;
    readonly trigger: string;
    readonly setDigest: string;
    readonly recipe: { readonly id: string; readonly label: string; readonly steps: number; readonly checkpointEvery: number; readonly clipFrames: number | null; readonly rank: number };
    readonly launchId: string | null;
    readonly phase: string | null;
    readonly step: number | null;
    readonly maxSteps: number;
    readonly startStep: number | null;
    readonly stopRequest: { readonly mode: string } | null;
    readonly previewPlan: TrainingRunRow["previewPlan"];
    readonly previewPlanDigest: string | null;
    readonly attempts: readonly TrainingLiveAttempt[];
  };
  readonly series: readonly TrainingSeriesRow[];
  readonly events: readonly TrainingEventRow[];
  readonly memory: readonly TrainingMemoryPoint[];
  readonly nvsmi: readonly TrainingNvsmiPoint[];
  readonly samples: readonly TrainingSampleRow[];
  readonly checkpoints: readonly TrainingLiveCheckpoint[];
  readonly queue: { readonly ahead: readonly TrainingLiveQueueRow[]; readonly behind: readonly TrainingLiveQueueRow[] };
  readonly log: { readonly lines: readonly string[]; readonly nextByte: number; readonly lastLineAgoS: number | null; readonly lastLineAt: string | null };
  readonly activity: TrainingActivity | null;
  readonly now: TrainingNow;
  readonly narration: TrainingNarration;
  readonly eta: TrainingEstimate | null;
  readonly stops: {
    /** Stop after the next checkpoint: its step, and the estimate to it and its previews. */
    readonly atCheckpoint: { readonly step: number; readonly estimate: TrainingEstimate } | null;
    /** Stop now: the steps since the last checkpoint are lost, and the seconds this run measured them take. */
    readonly now: { readonly lastCheckpoint: number | null; readonly fromStep: number; readonly toStep: number; readonly steps: number; readonly seconds: number } | null;
  };
  readonly cursors: TrainingLiveCursors;
  /** What each part is, for the page's provenance tags. */
  readonly provenance: Readonly<Record<string, string>>;
  readonly etag: string;
}

const LIVE_STATUSES = ["admitting", "queued", "claimed", "running"];

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function launchIdOf(job: JobRecord | null | undefined): string | null {
  const launch = record(job?.result.launch);
  return typeof launch.launchId === "string" ? launch.launchId : null;
}

async function statKey(file: string): Promise<string> {
  try {
    const stat = await fs.stat(file);
    return `${stat.size}:${stat.mtimeMs}`;
  } catch {
    return "-";
  }
}

/** The median seconds of each package's last finished Lab Runs (the queue's waits), by the ledger's own times. */
function labMedians(packageIds: readonly string[]): ReadonlyMap<string, { readonly seconds: number; readonly runs: number }> {
  const out = new Map<string, { seconds: number; runs: number }>();
  if (!packageIds.length) return out;
  try {
    const rows = readExistingCockpitDb((db) => db.prepare(
      `SELECT lab.package_id AS packageId, (julianday(job.finished_at) - julianday(job.started_at)) * 86400.0 AS seconds
       FROM lab_runs lab JOIN cockpit_jobs job ON job.id = lab.run_id
       WHERE job.status = 'succeeded' AND job.started_at IS NOT NULL AND job.finished_at IS NOT NULL
         AND lab.package_id IN (${packageIds.map(() => "?").join(", ")})
       ORDER BY job.finished_at DESC LIMIT 2000`,
    ).all(...packageIds)) as { packageId: string; seconds: number }[] | null;
    const by = new Map<string, number[]>();
    for (const row of rows ?? []) {
      const list = by.get(row.packageId) ?? [];
      if (list.length < 50 && row.seconds > 0) list.push(row.seconds);
      by.set(row.packageId, list);
    }
    for (const [packageId, values] of by) {
      if (!values.length) continue;
      const sorted = [...values].sort((a, b) => a - b);
      const mid = sorted.length >> 1;
      out.set(packageId, { seconds: Math.round(sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2), runs: sorted.length });
    }
  } catch {
    /* no lab tables yet: no estimates */
  }
  return out;
}

function labPackageOf(job: JobRecord): { readonly packageId: string; readonly mode: string } | null {
  if (job.resourceType !== "lab-run" || !job.resourceId) return null;
  try {
    const row = readExistingCockpitDb((db) => db.prepare("SELECT package_id AS packageId, mode FROM lab_runs WHERE run_id = ?").get(job.resourceId)) as { packageId?: string; mode?: string } | null | undefined;
    return row?.packageId ? { packageId: row.packageId, mode: row.mode ?? "" } : null;
  } catch {
    return null;
  }
}

function queueFor(trainingJob: JobRecord | null): TrainingLiveView["queue"] {
  if (!trainingJob) return { ahead: [], behind: [] };
  const active = listActiveGpuJobs().filter((job) => job.jobClass === "gpu" && job.id !== trainingJob.id);
  const packages = new Map(active.map((job) => [job.id, labPackageOf(job)]));
  const medians = labMedians([...new Set([...packages.values()].filter(Boolean).map((entry) => entry!.packageId))]);
  const row = (job: JobRecord): TrainingLiveQueueRow => {
    const lab = packages.get(job.id) ?? null;
    const median = lab ? medians.get(lab.packageId) : undefined;
    return {
      jobId: job.id,
      kind: job.kind,
      label: lab ? `Lab ${lab.mode} · ${lab.packageId}` : `${job.kind}${job.stage ? ` ${job.stage}` : ""}`,
      status: job.status,
      queuedAt: job.createdAt,
      estimateS: median ? median.seconds : null,
      basis: median ? `lab medians (the median of ${median.runs} finished ${lab!.packageId} Run${median.runs === 1 ? "" : "s"})` : null,
    };
  };
  const trainingQueued = trainingJob.status === "queued" || trainingJob.status === "admitting";
  return {
    // While training waits, what holds the card or was queued before it runs first; once it runs, nothing is ahead.
    ahead: trainingQueued ? active.filter((job) => job.status !== "queued" || job.createdAt < trainingJob.createdAt).map(row) : [],
    behind: active.filter((job) => job.status === "queued" && job.createdAt >= trainingJob.createdAt).map(row),
  };
}

function checkpointsFor(run: TrainingRunRow, live: JobRecord | null, progress: Record<string, unknown> | null): TrainingLiveCheckpoint[] {
  const out = new Map<string, TrainingLiveCheckpoint>();
  const put = (file: string, fields: Partial<TrainingLiveCheckpoint>) => {
    const step = /_(\d{9})\.safetensors$/.exec(file)?.[1];
    const prior = out.get(file) ?? { step: step ? Number(step) : null, file, sha256: null, bytes: null, keys: null, loraModules: null, rank: null, keysMatchReference: null, complete: false, adapter: null };
    const merged = { ...prior, ...Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined && value !== null)) } as TrainingLiveCheckpoint;
    out.set(file, { ...merged, complete: prior.complete || merged.complete });
  };
  const inspected = (entry: Record<string, unknown>) => {
    const ranks = record(entry.ranks);
    const rankKeys = Object.keys(ranks);
    return {
      sha256: typeof entry.sha256 === "string" ? entry.sha256 : null,
      bytes: typeof entry.byteLength === "number" ? entry.byteLength : typeof entry.bytes === "number" ? entry.bytes : null,
      keys: typeof entry.keys === "number" ? entry.keys : null,
      loraModules: typeof entry.loraModules === "number" ? entry.loraModules : null,
      rank: rankKeys.length === 1 ? Number(rankKeys[0]) : null,
      keysMatchReference: typeof entry.keysMatchReference === "boolean" ? entry.keysMatchReference : null,
      complete: true,
      adapter: adapterOf(entry.adapter),
    };
  };
  // Settled attempts: the Cockpit's own inspection of every checkpoint on disk.
  for (const entry of Array.isArray(run.record.checkpoints) ? run.record.checkpoints as Record<string, unknown>[] : []) {
    if (typeof entry.file === "string") put(entry.file, inspected(entry));
  }
  // The live attempt: what the runner's poll loop has hashed so far, then what the supervisor has seen land.
  for (const entry of Array.isArray(live?.result.checkpointsLive) ? live!.result.checkpointsLive as Record<string, unknown>[] : []) {
    if (typeof entry.file === "string") put(entry.file, inspected(entry));
  }
  for (const entry of Array.isArray(progress?.checkpoints) ? progress!.checkpoints as Record<string, unknown>[] : []) {
    const file = path.basename(String(entry.path ?? entry.file ?? ""));
    if (file) put(file, { complete: entry.complete === true });
  }
  return [...out.values()].sort((a, b) => (a.step ?? Number.MAX_SAFE_INTEGER) - (b.step ?? Number.MAX_SAFE_INTEGER));
}

function adapterOf(value: unknown): TrainingLiveCheckpoint["adapter"] {
  const entry = record(value);
  if (typeof entry.sha256 === "string" && typeof entry.state === "string") return { sha256: entry.sha256, state: entry.state };
  const refused = record(entry.refused);
  if (typeof refused.code === "string" && typeof refused.message === "string") return { refused: { code: refused.code, message: refused.message } };
  return null;
}

function attemptsFor(jobs: readonly JobRecord[], series: readonly TrainingSeriesRow[], progressByLaunch: ReadonlyMap<string, Record<string, unknown>>): TrainingLiveAttempt[] {
  return [...jobs].reverse().map((job) => {
    const launchId = launchIdOf(job);
    const own = launchId ? series.filter((row) => row.launchId === launchId) : [];
    const progress = launchId ? progressByLaunch.get(launchId) : undefined;
    const first = own[0];
    return {
      jobId: job.id,
      launchId,
      mode: typeof job.payload.mode === "string" ? job.payload.mode : "start",
      status: job.status,
      createdAt: job.createdAt,
      startedAt: job.startedAt,
      endedAt: job.finishedAt,
      outcome: typeof job.result.outcome === "string" ? job.result.outcome : null,
      outcomeSentence: typeof job.result.outcomeSentence === "string" ? job.result.outcomeSentence : job.lastError,
      startStep: first ? first.step - (first.covers ?? 1) : typeof progress?.startStep === "number" ? progress.startStep : null,
      lastStep: own.length ? own[own.length - 1].step : typeof progress?.step === "number" ? progress.step : null,
    };
  });
}

/** The run's live view, or null when there is no such run. `ifNoneMatch` equal to the etag: `notModified`. */
export async function readTrainingLive(runId: string, input: { readonly cursors: TrainingLiveCursors; readonly full: boolean; readonly nowMs: number; readonly ifNoneMatch?: string | null }): Promise<{ readonly view: TrainingLiveView; readonly notModified: boolean } | null> {
  const run = readTrainingRun(runId);
  if (!run) return null;
  const jobs = trainingJobsForRun(runId);
  const live = jobs.find((job) => LIVE_STATUSES.includes(job.status)) ?? null;
  const latest = live ?? jobs[0] ?? null;
  const launchId = launchIdOf(latest);
  const dir = run.runDir;
  const file = (name: string) => path.join(dir, name);

  // The ETag: what the answer depends on, read before the answer is built.
  const keys = await Promise.all([RUN_FILES.series, RUN_FILES.events, RUN_FILES.memory, RUN_FILES.nvsmi, RUN_FILES.samples, RUN_FILES.log, RUN_FILES.progress].map((name) => statKey(file(name))));
  const etag = `"${createHash("sha1").update(JSON.stringify([input.cursors, input.full, run.status, run.updatedAt, jobs.map((job) => [job.id, job.status, job.updatedAt]), keys, Math.floor(input.nowMs / 60_000)])).digest("hex")}"`;

  const progressRaw = await readRunJson(dir, RUN_FILES.progress);
  const progress = progressRaw && launchId && progressRaw.launchId === launchId ? progressRaw : null;
  const progressByLaunch = new Map<string, Record<string, unknown>>();
  if (progressRaw && typeof progressRaw.launchId === "string") progressByLaunch.set(progressRaw.launchId, progressRaw);
  for (const job of jobs) {
    const id = launchIdOf(job);
    if (id && !progressByLaunch.has(id)) {
      const archived = await readRunJson(path.join(dir, "attempts", id.replace(/[^A-Za-z0-9_-]/g, "_")), RUN_FILES.progress);
      if (archived) progressByLaunch.set(id, archived);
    }
  }

  // Whole streams for the arithmetic, then only what is past each cursor for the answer.
  const seriesAll = await readJsonlFrom<TrainingSeriesRow>(file(RUN_FILES.series));
  const eventsAll = await readJsonlFrom<TrainingEventRow>(file(RUN_FILES.events));
  const samplesAll = await readJsonlFrom<TrainingSampleRow>(file(RUN_FILES.samples));
  const fromCursor = async <T>(name: string, cursor: number) => (cursor > 0 ? readJsonlFrom<T>(file(name), cursor) : null);
  const series = (await fromCursor<TrainingSeriesRow>(RUN_FILES.series, input.cursors.series)) ?? seriesAll;
  const events = (await fromCursor<TrainingEventRow>(RUN_FILES.events, input.cursors.events)) ?? eventsAll;
  const samples = (await fromCursor<TrainingSampleRow>(RUN_FILES.samples, input.cursors.samples)) ?? samplesAll;
  const memoryRaw = await readJsonlFrom<RawMemoryRow>(file(RUN_FILES.memory), input.cursors.memory);
  const nvsmiRaw = await readJsonlFrom<RawNvsmiRow>(file(RUN_FILES.nvsmi), input.cursors.nvsmi);
  const firstPoll = input.cursors.memory === 0 || memoryRaw.reset;
  const bucket = input.full
    ? { rawWindowMs: 0, bucketMs: replayBucketMs(memoryRaw.rows[0]?.at, memoryRaw.rows[memoryRaw.rows.length - 1]?.at) }
    : firstPoll ? { rawWindowMs: LIVE_RAW_WINDOW_MS, bucketMs: LIVE_BUCKET_MS } : { rawWindowMs: Number.MAX_SAFE_INTEGER, bucketMs: LIVE_BUCKET_MS };
  const nvBucket = input.full
    ? { rawWindowMs: 0, bucketMs: replayBucketMs(nvsmiRaw.rows[0]?.at, nvsmiRaw.rows[nvsmiRaw.rows.length - 1]?.at) }
    : input.cursors.nvsmi === 0 || nvsmiRaw.reset ? { rawWindowMs: LIVE_RAW_WINDOW_MS, bucketMs: LIVE_BUCKET_MS } : { rawWindowMs: Number.MAX_SAFE_INTEGER, bucketMs: LIVE_BUCKET_MS };
  const log = await readLogFrom(file(RUN_FILES.log), input.cursors.log, input.nowMs);
  const logStat = await fs.stat(file(RUN_FILES.log)).catch(() => null);

  const launchEvents = launchId ? eventsAll.rows.filter((event) => event.launchId === launchId) : [];
  const launchSeries = launchId ? seriesAll.rows.filter((row) => row.launchId === launchId) : [];
  const activity = progress && progress.activity && typeof progress.activity === "object" ? progress.activity as TrainingActivity : null;
  const checkpoints = checkpointsFor(run, live, progress);
  /*
   * A RESUME trains on from the last checkpoint the run kept, and until its own trainer says where it starts (its
   * first step, or ai-toolkit's "Found step N"), it is queued or loading from exactly there: so it starts at that
   * checkpoint, not at 0 (a resume never draws step 0, never re-samples its start, never saves it again).
   */
  const kept = checkpoints.filter((checkpoint) => checkpoint.complete && typeof checkpoint.step === "number").map((checkpoint) => checkpoint.step as number);
  const resumeFrom = live && live.payload.mode === "resume" && kept.length ? Math.max(...kept) : null;
  const startStep = typeof progress?.startStep === "number" ? progress.startStep : launchSeries[0] ? launchSeries[0].step - (launchSeries[0].covers ?? 1) : resumeFrom;
  const step = launchSeries.length ? launchSeries[launchSeries.length - 1].step : typeof progress?.step === "number" ? progress.step : resumeFrom !== null ? startStep : null;
  // The inherited cursor plans remaining work before restoration is reported. It is never child progress.
  let inheritedEstimateStart: number | null = null;
  if (live?.payload.mode === "extend" && startStep === null) {
    try {
      const continuation = trainingContinuation(run.record.continuation);
      if (continuation && continuation.parentRunId !== run.runId && continuation.parentSetDigest === run.setDigest && continuation.targetSteps === run.recipe.steps) {
        inheritedEstimateStart = continuation.pair.nextStep;
      }
    } catch { /* Invalid lineage is not an estimate input; the recorded trainer cursor still owns progress. */ }
  }
  const stopMode = live?.stopRequested ? (readStopModeFromKv(live.id) ?? "checkpoint") : null;
  const settled = !live ? jobs[0] ?? null : null;
  const now = trainingNow({
    runStatus: live?.stopRequested ? "stopping" : run.status,
    jobStatus: live?.status ?? null,
    jobPhase: typeof live?.result.phase === "string" ? live.result.phase : null,
    activity,
    step,
    maxSteps: run.recipe.steps,
    stopMode,
    outcome: settled && typeof settled.result.outcome === "string" ? settled.result.outcome : null,
    outcomeSentence: settled ? (typeof settled.result.outcomeSentence === "string" ? settled.result.outcomeSentence : settled.lastError) : null,
    events: launchEvents,
  });

  const train = run.manifest.items.filter((item) => item.role === "train");
  const clips = train.filter((item) => item.kind === "take-clip").length;
  const durations = launchId ? stepDurations(seriesAll.rows, eventsAll.rows, launchId) : [];
  const ownRate = durations.length >= 20 ? durations.slice(-100).reduce((sum, value) => sum + value, 0) / Math.min(100, durations.length) : null;
  const narration = trainingNarration(now, {
    refusedResume: now.kind === "refused" && settled?.payload.mode === "resume",
    subjectName: run.subjectName,
    trainItems: train.length,
    rank: run.recipe.rank,
    bucket: bucketForFrames(clips && run.recipe.clipFrames ? run.recipe.clipFrames : run.recipe.stillFrames),
    sPerStep: ownRate,
    backend: run.recipe.backend,
  });

  let eta: TrainingEstimate | null = null;
  let atCheckpoint: TrainingLiveView["stops"]["atCheckpoint"] = null;
  let stopNow: TrainingLiveView["stops"]["now"] = null;
  if (live) {
    const done = doneSteps(launchEvents);
    const spawned = launchEvents.find((event) => event.kind === "spawned");
    const estimateStartStep = startStep ?? inheritedEstimateStart ?? 0;
    // The supervisor initializes progress.step to zero before any child step, including while restoring/caching.
    const estimateStep = live.payload.mode === "extend" && launchSeries.length === 0 && step === 0
      ? estimateStartStep : step ?? inheritedEstimateStart ?? 0;
    const base = {
      recipe: run.recipe,
      mix: { stills: train.length - clips, clips },
      plan: run.previewPlan,
      step: estimateStep,
      launchStartStep: estimateStartStep,
      beforeFirstStep: launchSeries.length === 0,
      sinceSpawnS: spawned ? Math.max(0, (input.nowMs - Date.parse(spawned.at)) / 1000) : null,
      stepDurations: durations,
      medianStillS: medianStillSeconds(samplesAll.rows),
      sampled: done.sampled,
      saved: done.saved,
      inProgress: activity?.kind === "previewing" && typeof activity.step === "number" ? { step: activity.step, drawn: activity.k ?? 0 } : null,
      nowMs: input.nowMs,
    };
    eta = trainingEstimate(base);
    if (inheritedEstimateStart !== null) eta = Object.freeze({
      ...eta,
      basisWords: `${eta.basisWords}. Frozen continuation estimates from update ${inheritedEstimateStart}; this is not observed child progress.`,
    });
    const next = nextCheckpoint(base.step, run.recipe, { saved: done.saved, launchStartStep: base.launchStartStep });
    if (next < run.recipe.steps) atCheckpoint = { step: next, estimate: trainingEstimate({ ...base, target: { step: next, includePreviews: true } }) };
    const savedSteps = [...done.saved].filter((value) => value <= (step ?? 0));
    const lastCheckpoint = savedSteps.length ? Math.max(...savedSteps) : null;
    const lost = launchSeries.filter((row) => row.step > (lastCheckpoint ?? startStep ?? 0));
    if (lost.length) {
      stopNow = {
        lastCheckpoint,
        fromStep: lost[0].step,
        toStep: lost[lost.length - 1].step,
        steps: lost.length,
        /* The training those steps took: an interval that held the last checkpoint's save or its previews counts only
           its step (those previews are kept), measured as the run's own median step, never as a slow step. */
        seconds: Math.round(lost.reduce((sum, row) => sum + (rowHeldPause(row, launchEvents) ? medianOf(durations) ?? 0 : row.dt ?? 0), 0)),
      };
    }
  }

  const view: TrainingLiveView = {
    run: {
      runId: run.runId,
      status: live?.stopRequested ? "stopping" : run.status,
      subjectName: run.subjectName,
      trigger: run.trigger,
      setDigest: run.setDigest,
      recipe: { id: run.recipe.id, label: run.recipe.label, steps: run.recipe.steps, checkpointEvery: run.recipe.checkpointEvery, clipFrames: run.recipe.clipFrames, rank: run.recipe.rank },
      launchId,
      phase: typeof latest?.result.phase === "string" ? latest.result.phase : null,
      step,
      maxSteps: run.recipe.steps,
      startStep,
      stopRequest: stopMode ? { mode: stopMode } : null,
      previewPlan: run.previewPlan,
      previewPlanDigest: run.previewPlanDigest,
      attempts: attemptsFor(jobs, seriesAll.rows, progressByLaunch),
    },
    series: series.rows,
    events: events.rows,
    memory: memoryPoints(memoryRaw.rows, bucket),
    nvsmi: nvsmiPoints(nvsmiRaw.rows, nvBucket),
    samples: samples.rows,
    checkpoints,
    queue: queueFor(live),
    log: { lines: log.lines, nextByte: log.nextByte, lastLineAgoS: log.lastLineAgoS, lastLineAt: logStat ? new Date(logStat.mtimeMs).toISOString() : null },
    activity,
    now,
    narration,
    eta,
    stops: { atCheckpoint, now: stopNow },
    cursors: {
      series: series.nextByte,
      events: events.nextByte,
      memory: memoryRaw.nextByte,
      nvsmi: nvsmiRaw.nextByte,
      samples: samples.nextByte,
      log: log.nextByte,
    },
    provenance: {
      series: "training: the loss and lr ai-toolkit printed at each step",
      events: "training: ai-toolkit's own lines and the supervisor's",
      memory: "training: /proc/meminfo and the trainer group's resident memory, 1 Hz (older: 10 s buckets, least available, most resident)",
      nvsmi: "training: nvidia-smi's used memory for the trainer's processes, 1 Hz",
      samples: "preview: drawn by the trainer's own sampler inside the run; not a Lab take; not judged",
      eta: "estimate: arithmetic from named measured inputs; never a measurement",
      queue: "estimate: the median of each package's finished Lab Runs",
    },
    etag,
  };
  return { view, notModified: Boolean(input.ifNoneMatch && input.ifNoneMatch === etag) };
}

function medianOf(values: readonly number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function readStopModeFromKv(jobId: string): "checkpoint" | "now" | null {
  try {
    const row = readExistingCockpitDb((db) => db.prepare("SELECT value FROM cockpit_kv WHERE key = ?").get(`training.stop-mode:${jobId}`)) as { value?: string } | null | undefined;
    return row?.value === "now" ? "now" : row?.value === "checkpoint" ? "checkpoint" : null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------ B15: one preview's bytes */

const SAMPLE_FILE = /^\d+__\d{9}_\d+\.(png|jpg|jpeg|webp|mp4)$/;
const CONTENT_TYPES: Readonly<Record<string, string>> = Object.freeze({ png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", mp4: "video/mp4" });

/** Where ai-toolkit's sampler writes this run's previews: its save root's samples folder. */
export function trainingSamplesDir(run: TrainingRunRow): string | null {
  const backend = trainerBackend(run.backendId);
  if (!backend || backend.status !== "built") return null;
  const config = backend.config({ install: backend.install(trainersDir()), recipe: run.recipe, runDir: run.runDir, stillsDir: null, clipsDir: null, previewPlan: run.previewPlan });
  return path.join(config.checkpointDir, "samples");
}

/**
 * A preview's bytes by the SHA-256 samples.jsonl recorded for it, re-hashed
 * now: "conflict" when the file no longer holds those bytes, so a changed
 * file is never served under its old name.
 */
export async function readTrainingSample(runId: string, sha256: string): Promise<
  | { readonly status: "ok"; readonly bytes: Buffer; readonly contentType: string; readonly row: TrainingSampleRow }
  | { readonly status: "missing" | "conflict"; readonly message: string }
> {
  if (!/^[0-9a-f]{64}$/.test(sha256)) return { status: "missing", message: "A preview is named by its SHA-256." };
  const run = readTrainingRun(runId);
  if (!run) return { status: "missing", message: "No such training run." };
  const rows = await readJsonlFrom<TrainingSampleRow>(path.join(run.runDir, RUN_FILES.samples));
  const row = rows.rows.find((entry) => entry.sha256 === sha256 && typeof entry.file === "string" && SAMPLE_FILE.test(entry.file));
  if (!row) return { status: "missing", message: "This run recorded no preview with that SHA-256." };
  const folder = trainingSamplesDir(run);
  if (!folder) return { status: "missing", message: "This run's trainer is not built here." };
  const bytes = await fs.readFile(path.join(folder, row.file)).catch(() => null);
  if (!bytes) return { status: "missing", message: `The preview ${row.file} is not on disk.` };
  const actual = createHash("sha256").update(bytes).digest("hex");
  if (actual !== sha256) return { status: "conflict", message: `The preview ${row.file} no longer holds the bytes the run recorded (${sha256.slice(0, 12)}; now ${actual.slice(0, 12)}).` };
  const extension = row.file.split(".").pop() ?? "";
  return { status: "ok", bytes, contentType: CONTENT_TYPES[extension] ?? "application/octet-stream", row };
}
