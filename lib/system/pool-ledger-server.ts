import "server-only";

import { readFileSync } from "node:fs";
import { readComfyPolicySwitches } from "@/lib/lab/comfy-runtime-policy-server";
import { listLabFlightTorchSpans, readLabFlightSeal, type LabFlightSealRecord } from "@/lib/lab/lab-flight-read-server";
import { readJobByIdReadOnly } from "@/lib/projects/workflow-package-job-read-store";
import type { JobRecord } from "@/lib/projects/gpu-job-store";
import { readExistingCockpitDb } from "@/lib/server/sqlite-read-only";
import { parseMeminfoBytes } from "@/lib/system/hardware/facts";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { listHostLogImports, readJournalEvents, readMemwatchSamples, type HostLogImportSummary, type MemwatchSampleRow } from "@/lib/system/host-log-import-server";
import { deriveMachineRecord, type ComfyLife } from "@/lib/system/machine-deaths";
import { machineFloors, runView } from "@/lib/system/machine-deaths-server";
import {
  POOL_HOLD_MS,
  poolLedgerSelftest,
  poolPinsFromLog,
  type PoolSelftest,
  type PoolSeries,
} from "@/lib/system/pool-ledger";
import { poolDrawnSelftest } from "@/lib/lab/viz/pool-chart";
import type {
  PoolHypothesisEvidence,
  PoolModeStats,
  PoolRunLane,
  PoolSealLog,
  PoolTotal,
  PoolView,
  PoolWindowChoice,
  PoolWindowData,
} from "@/lib/system/pool-view";
import { COMFY_UNIT } from "@/lib/system/services";

/**
 * THE POOL'S ONE READ (`GET /api/system/host-logs/pool?window=`): the
 * Spark's unified memory, by owner, over one window, built from records other
 * writers made. Nothing here writes, samples, runs a command or asks ComfyUI
 * anything; the one thing read live is MemTotal, which no record carries.
 *
 *   torch reserved / active   each flight seal's torch series
 *                             (listLabFlightTorchSpans, readLabFlightSeal)
 *   ComfyUI VmRSS, MemAvailable  the memwatch import (listHostLogImports,
 *                             readMemwatchSamples)
 *   model loads, sampler bars the seals' kept log lines (ComfyUI's words:
 *                             class names and numbers)
 *   Runs                      the ledger rows whose [started, finished] meet
 *                             the window (BY TIME), each read by
 *                             readJobByIdReadOnly and machine mode's runView
 *   planning passes           rows whose [created, last update] meet it
 *   lives, kills              the journal import, derived as Machine mode does
 *   switches                  readComfyPolicySwitches
 *   MemTotal                  /proc/meminfo on the host serving the page, and
 *                             only when that host is the DGX Spark: the
 *                             records are the Spark's, and a total from any
 *                             other machine would close them on a lie
 *
 * A window is one Run's span (20 s either side), or one whole memwatch log.
 * The default is the newest Run whose flight record kept a torch series (the
 * last render with a flight record).
 *
 * Privacy: machine records about the owner's box. Read only by the host-logs
 * routes (tests/machine-deaths.test.mjs holds the importers); no Run's words
 * enter the answer: ids, kinds, times, package ids, ComfyUI's class names and
 * numbers only.
 */

const RUN_MARGIN_MS = 20_000;
/** The most recent flight records offered as windows (every seal becomes one; older ones stay readable by id). */
const WINDOW_SEALS = 200;
const HYPOTHESIS_SEALS = 40;
const TE_CLASS = "LTXAVTEModel_";
const MIB = 1024 * 1024;

type MeminfoReader = () => string;
const procMeminfo: MeminfoReader = () => readFileSync("/proc/meminfo", "utf8");
let meminfoReader: MeminfoReader = procMeminfo;

/** Replace how /proc/meminfo is read; null restores the real file. A test seam; nothing in the product calls it. */
export function setPoolMeminfoReader(reader: MeminfoReader | null): void {
  meminfoReader = reader ?? procMeminfo;
}

function hostTotal(now: Date): PoolTotal {
  const profile = currentRuntimePolicy().id;
  if (profile !== "dgx-spark") {
    return { mb: null, source: null, readAt: null, detail: `This page is served by a host whose hardware profile is ${profile}, not the DGX Spark whose records these are, so there is no MemTotal to close the columns against. The counters are drawn; nothing is closed.` };
  }
  let bytes: number | null = null;
  try {
    bytes = parseMeminfoBytes(meminfoReader()).hostMemTotalBytes;
  } catch {
    bytes = null;
  }
  if (bytes === null || !(bytes > 0)) return { mb: null, source: null, readAt: now.toISOString(), detail: "MemTotal could not be read from /proc/meminfo on this host, so nothing is closed." };
  return {
    mb: bytes / MIB,
    source: "this-host-now",
    readAt: now.toISOString(),
    detail: "MemTotal as /proc/meminfo reads it on this host now (the DGX Spark profile). No record carries it; a kernel or firmware change since a window's day would move it.",
  };
}

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

/** GPU Runs whose [started, finished-or-last-update] meets [from, to] (ISO strings compare in time order). */
function gpuRunIdsMeeting(fromIso: string, toIso: string): string[] {
  try {
    const rows = readExistingCockpitDb((db) => db.prepare(
      `SELECT id FROM cockpit_jobs
        WHERE job_class = 'gpu' AND started_at IS NOT NULL AND started_at <= ?
          AND COALESCE(finished_at, updated_at) >= ?
        ORDER BY started_at`,
    ).all(toIso, fromIso)) as { id: string }[] | null;
    return (rows ?? []).map((row) => row.id);
  } catch {
    return [];
  }
}

function planningMeeting(fromIso: string, toIso: string): PoolWindowData["planning"] {
  try {
    const rows = readExistingCockpitDb((db) => db.prepare(
      `SELECT id, stage, status, created_at, updated_at FROM planning_jobs
        WHERE created_at <= ? AND updated_at >= ? ORDER BY created_at`,
    ).all(toIso, fromIso)) as { id: string; stage: string; status: string; created_at: string; updated_at: string }[] | null;
    return (rows ?? []).map((row) => ({ id: row.id, stage: row.stage, status: row.status, createdAt: row.created_at, updatedAt: row.updated_at }));
  } catch {
    return [];
  }
}

function runSpan(job: JobRecord): { startMs: number; endMs: number } | null {
  const start = job.startedAt ? Date.parse(job.startedAt) : Number.NaN;
  const end = Date.parse(job.finishedAt ?? job.updatedAt);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  return { startMs: start - RUN_MARGIN_MS, endMs: end + RUN_MARGIN_MS };
}

/** The instant a Run's MemAvailable-at-submission was read: just before its POST, so its submission time, from the field that records it. */
function readingTimeOf(job: JobRecord): { at: string | null; field: string | null } {
  const parity = object(job.result.templateParity);
  const submitting = text(parity?.submittingAt);
  if (submitting) return { at: submitting, field: "result.templateParity.submittingAt (the reading is taken just before the POST)" };
  const accepted = text(object(job.result.workflowPackageTelemetry)?.acceptedAt);
  if (accepted) return { at: accepted, field: "result.workflowPackageTelemetry.acceptedAt (ComfyUI accepted the prompt; the reading was taken just before the POST)" };
  return { at: null, field: null };
}

function lifeLabelAt(lives: readonly ComfyLife[], atMs: number): string | null {
  for (const life of lives) {
    const start = life.startedAt ? Date.parse(life.startedAt) : Number.NEGATIVE_INFINITY;
    const end = life.endedAt ? Date.parse(life.endedAt) : Number.POSITIVE_INFINITY;
    if (start <= atMs && atMs <= end) return life.label;
  }
  return null;
}

function memwatchSeries(source: string, samples: readonly MemwatchSampleRow[]): PoolSeries {
  return {
    writer: "memwatch",
    sourceName: source,
    counters: ["memAvailableMb", "comfyRssMb"],
    holdMs: POOL_HOLD_MS,
    points: samples.map((sample) => ({ tMs: sample.tMs, t1Ms: sample.tMs, samples: 1, values: { memAvailableMb: sample.memAvailableMb, comfyRssMb: sample.comfyRssMb } })),
  };
}

function torchSeries(promptId: string, seal: LabFlightSealRecord): PoolSeries | null {
  const buckets = seal.torch?.buckets ?? [];
  if (buckets.length === 0) return null;
  return {
    writer: "flight",
    sourceName: promptId,
    counters: ["torchReservedMb", "torchActiveMb"],
    holdMs: POOL_HOLD_MS,
    points: buckets.map((bucket) => ({ tMs: bucket.t0Ms, t1Ms: bucket.t1Ms, samples: bucket.samples, values: { torchReservedMb: bucket.reservedMaxMb, torchActiveMb: bucket.activeMaxMb } })),
  };
}

interface Sources {
  readonly spans: ReturnType<typeof listLabFlightTorchSpans>;
  readonly memwatch: readonly HostLogImportSummary[];
  readonly samples: Map<string, MemwatchSampleRow[]>;
}

function samplesOf(sources: Sources, name: string): MemwatchSampleRow[] {
  let rows = sources.samples.get(name);
  if (!rows) {
    rows = readMemwatchSamples(name);
    sources.samples.set(name, rows);
  }
  return rows;
}

function meets(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart <= bEnd && bStart <= aEnd;
}

function listWindows(sources: Sources): PoolWindowChoice[] {
  const byRun = new Map<string, PoolWindowChoice>();
  const choiceForRun = (runId: string, fallback: { startMs: number; endMs: number } | null): PoolWindowChoice | null => {
    const job = readJobByIdReadOnly(runId).job;
    const span = job ? runSpan(job) : fallback;
    if (!span) return null;
    const view = job ? runView(job) : null;
    return {
      id: `run:${runId}`,
      kind: "run",
      startAt: iso(span.startMs),
      endAt: iso(span.endMs),
      runId,
      runKind: job?.kind ?? null,
      stage: job?.stage ?? null,
      packageId: view?.packageId ?? null,
      status: job?.status ?? null,
      memoryMode: view?.memoryPolicy?.id ?? null,
      sourceName: null,
      torch: false,
      memwatch: false,
    };
  };
  for (const span of sources.spans.slice(-WINDOW_SEALS)) {
    const choice = byRun.get(span.promptId) ?? choiceForRun(span.promptId, { startMs: span.firstMs - RUN_MARGIN_MS, endMs: span.lastMs + RUN_MARGIN_MS });
    if (choice) byRun.set(span.promptId, { ...choice, torch: true });
  }
  for (const log of sources.memwatch) {
    if (!log.firstAt || !log.lastAt) continue;
    for (const runId of gpuRunIdsMeeting(log.firstAt, log.lastAt)) {
      const choice = byRun.get(runId) ?? choiceForRun(runId, null);
      if (choice) byRun.set(runId, { ...choice, memwatch: true });
    }
  }
  const logs: PoolWindowChoice[] = sources.memwatch.flatMap((log) => (log.firstAt && log.lastAt
    ? [{
      id: `log:${log.sourceName}`,
      kind: "log" as const,
      startAt: log.firstAt,
      endAt: log.lastAt,
      runId: null,
      runKind: null,
      stage: null,
      packageId: null,
      status: null,
      memoryMode: null,
      sourceName: log.sourceName,
      torch: sources.spans.some((span) => meets(span.firstMs, span.lastMs, Date.parse(log.firstAt!), Date.parse(log.lastAt!))),
      memwatch: true,
    }]
    : []));
  return [...byRun.values(), ...logs].sort((a, b) => b.startAt.localeCompare(a.startAt) || a.id.localeCompare(b.id));
}

function windowData(choice: PoolWindowChoice, sources: Sources, lives: readonly ComfyLife[], deaths: ReturnType<typeof deriveMachineRecord>["deaths"], totalMb: number | null): PoolWindowData {
  const startMs = Date.parse(choice.startAt);
  const endMs = Date.parse(choice.endAt);
  const series: PoolSeries[] = [];
  const logs: PoolSealLog[] = [];
  for (const span of sources.spans) {
    if (!meets(span.firstMs, span.lastMs, startMs, endMs)) continue;
    const seal = readLabFlightSeal(span.promptId);
    if (!seal) continue;
    const torch = torchSeries(span.promptId, seal);
    if (torch) series.push({ ...torch, points: torch.points.filter((point) => meets(point.tMs, point.t1Ms, startMs - POOL_HOLD_MS, endMs + POOL_HOLD_MS)) });
    logs.push({
      promptId: span.promptId,
      lines: seal.log.filter((line) => line.tMs >= startMs && line.tMs <= endMs).map((line) => ({ tMs: line.tMs, kind: line.kind, line: line.line })),
      basis: seal.logBasis,
    });
  }
  for (const log of sources.memwatch) {
    if (!log.firstAt || !log.lastAt || !meets(Date.parse(log.firstAt), Date.parse(log.lastAt), startMs, endMs)) continue;
    const rows = samplesOf(sources, log.sourceName).filter((sample) => sample.tMs >= startMs - POOL_HOLD_MS && sample.tMs <= endMs + POOL_HOLD_MS);
    if (rows.length > 0) series.push(memwatchSeries(log.sourceName, rows));
  }

  /* A single reading larger than MemTotal cannot have come from this machine as it is now: refuse the total for this window. */
  let totalRefusal: string | null = null;
  if (totalMb !== null) {
    for (const entry of series) {
      for (const point of entry.points) {
        for (const counter of entry.counters) {
          const value = point.values[counter];
          if (typeof value === "number" && value > totalMb) {
            totalRefusal ??= `${entry.sourceName} holds a reading of ${value.toLocaleString("en-US")} MiB (${counter}) at ${iso(point.tMs)}, more than this host's MemTotal (${Math.floor(totalMb).toLocaleString("en-US")} MiB): these records are not this host's as it is now, so nothing is closed against it.`;
          }
        }
      }
    }
  }

  const fromIso = iso(startMs);
  const toIso = iso(endMs);
  const runs: PoolRunLane[] = gpuRunIdsMeeting(fromIso, toIso)
    .map((id) => readJobByIdReadOnly(id).job)
    .filter((job): job is JobRecord => job !== null)
    .map((job) => {
      const reading = readingTimeOf(job);
      return { run: runView(job), readingAt: reading.at, readingField: reading.field };
    });
  return {
    id: choice.id,
    startMs,
    endMs,
    series,
    logs,
    runs,
    planning: planningMeeting(fromIso, toIso),
    lives: lives
      .filter((life) => meets(life.startedAt ? Date.parse(life.startedAt) : Number.NEGATIVE_INFINITY, life.endedAt ? Date.parse(life.endedAt) : Number.POSITIVE_INFINITY, startMs, endMs))
      .map((life) => ({ index: life.index, label: life.label, startedAt: life.startedAt, endedAt: life.endedAt, end: life.end })),
    kills: deaths
      .filter((death) => { const at = Date.parse(death.at); return at >= startMs && at <= endMs; })
      .map((death) => ({ index: death.index, at: death.at, comfy: death.comfy, comm: death.victim?.comm ?? null, pid: death.victim?.pid ?? death.summary?.pid ?? null })),
    switches: readComfyPolicySwitches()
      .filter((entry) => { const at = Date.parse(entry.issuedAt); return at >= startMs && at <= endMs; })
      .map((entry) => ({ id: entry.id, from: entry.from, to: entry.to, reason: entry.reason, issuedAt: entry.issuedAt, closedAt: entry.closedAt })),
    totalRefusal,
  };
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function hypothesisEvidence(sources: Sources, lives: readonly ComfyLife[], totalMb: number | null): PoolHypothesisEvidence {
  const recent = sources.spans.slice(-HYPOTHESIS_SEALS);
  const loads: number[] = [];
  const peaks: number[] = [];
  let teLoads = 0;
  for (const span of recent) {
    const seal = readLabFlightSeal(span.promptId);
    if (!seal) continue;
    const torch = torchSeries(span.promptId, seal);
    if (torch) {
      const peak = Math.max(...torch.points.map((point) => point.values.torchReservedMb ?? Number.NEGATIVE_INFINITY));
      if (Number.isFinite(peak)) peaks.push(peak);
    }
    for (const pin of poolPinsFromLog(seal.log, span.promptId)) {
      if (pin.kind !== "load" || pin.model !== TE_CLASS) continue;
      teLoads += 1;
      if (pin.mb !== null) loads.push(pin.mb);
    }
  }
  const byMode = new Map<string, { mode: string | null; rss: number[]; unattributed: number[]; open: number; maxOverlap: number | null; samples: number; sources: Set<string> }>();
  let lastMemwatch: number | null = null;
  for (const log of sources.memwatch) {
    for (const sample of samplesOf(sources, log.sourceName)) {
      lastMemwatch = Math.max(lastMemwatch ?? 0, sample.tMs);
      const mode = lifeLabelAt(lives, sample.tMs);
      const key = mode ?? "";
      let entry = byMode.get(key);
      if (!entry) {
        entry = { mode, rss: [], unattributed: [], open: 0, maxOverlap: null, samples: 0, sources: new Set() };
        byMode.set(key, entry);
      }
      entry.samples += 1;
      entry.sources.add(log.sourceName);
      if (sample.comfyRssMb === null) continue;
      entry.rss.push(sample.comfyRssMb);
      if (totalMb === null) continue;
      const residual = totalMb - sample.comfyRssMb - sample.memAvailableMb;
      if (residual < 0) {
        entry.open += 1;
        entry.maxOverlap = Math.max(entry.maxOverlap ?? 0, -residual);
      } else {
        entry.unattributed.push(residual);
      }
    }
  }
  const modes: PoolModeStats[] = [...byMode.values()].map((entry) => ({
    mode: entry.mode,
    samples: entry.samples,
    rssMedianMb: median(entry.rss),
    rssMaxMb: entry.rss.length > 0 ? Math.max(...entry.rss) : null,
    openSamples: entry.open,
    maxOverlapMb: entry.maxOverlap,
    unattributedMedianMb: median(entry.unattributed),
    sources: [...entry.sources].sort(),
  })).sort((a, b) => (a.mode ?? "~").localeCompare(b.mode ?? "~"));
  const both = sources.spans.some((span) => sources.memwatch.some((log) => log.firstAt && log.lastAt && meets(span.firstMs, span.lastMs, Date.parse(log.firstAt), Date.parse(log.lastAt))));
  return {
    sealsRead: recent.length,
    sealsOnRecord: sources.spans.length,
    teClass: TE_CLASS,
    teLoads,
    teLoadedMb: loads,
    torchReservedPeakMedianMb: median(peaks),
    torchPeaksRead: peaks.length,
    byMode: modes,
    bothInOneWindow: both,
    firstTorchAt: sources.spans.length > 0 ? iso(Math.min(...sources.spans.map((span) => span.firstMs))) : null,
    lastMemwatchAt: lastMemwatch === null ? null : iso(lastMemwatch),
  };
}

const UNRECORDED = Object.freeze([
  "The planner's and the helper brains' llama-servers, Next and its children: no sampler has read their resident size, so wherever MemAvailable was read they are inside the unattributed band.",
  "The page cache, split or whole: no record holds Cached or a per-file residency, so it is inside MemAvailable (the reclaimable part) and the unattributed band (the rest).",
  "The kernel's own memory, and CUDA memory outside torch's allocator: not read, inside the unattributed band.",
  "The torch series begins with the flight seals (2026-09-27 on this Spark); memwatch exists only for the windows it was run by hand in. Everywhere else the columns are empty.",
]);

/**
 * The ledger's known answers and the drawing's (lib/lab/viz/pool-chart.ts), as
 * one self-test: the page withholds its columns when either fails, so a
 * drawing that no longer hangs MemAvailable from MemTotal is never shown with
 * a legend that says it does.
 */
export function poolViewSelftest(): PoolSelftest {
  const ledger = poolLedgerSelftest();
  const drawing = poolDrawnSelftest();
  return { ok: ledger.ok && drawing.ok, checks: [...ledger.checks, ...drawing.checks] };
}

export function readPoolView(windowId: string | null, now: () => Date = () => new Date()): PoolView {
  const at = now();
  const total = hostTotal(at);
  const sources: Sources = { spans: listLabFlightTorchSpans(), memwatch: listHostLogImports("memwatch"), samples: new Map() };
  const derived = deriveMachineRecord(readJournalEvents(), { unit: COMFY_UNIT });
  const windows = listWindows(sources);
  const defaultWindow = windows.find((entry) => entry.kind === "run" && entry.torch) ?? windows[0] ?? null;
  const asked = windowId ? windows.find((entry) => entry.id === windowId) ?? null : defaultWindow;
  /* A window not on record falls back to the default, and says so. */
  const shown = asked ?? defaultWindow;
  const window = shown ? windowData(shown, sources, derived.lives, derived.deaths, total.mb) : null;
  return {
    generatedAt: at.toISOString(),
    selftest: poolViewSelftest(),
    total,
    floors: machineFloors(),
    offsetMinutes: derived.offsetMinutes,
    windows,
    defaultWindowId: defaultWindow?.id ?? null,
    window,
    windowRefusal: windowId && !asked ? `No window "${windowId}" is on record (a window is a Run with a torch series or a memwatch log beside it, run:<id>, or a whole memwatch log, log:<file>), so the default is shown.` : null,
    hypothesis: hypothesisEvidence(sources, derived.lives, total.mb),
    unrecorded: UNRECORDED,
  };
}
