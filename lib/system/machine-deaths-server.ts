import "server-only";

import { ltxPackageUsesSparkBf16Weights } from "@/lib/comfy/ltx-package-selection";
import { comfyMemoryPolicyFromArgv } from "@/lib/lab/comfy-runtime-policy";
import { readComfyPolicySwitches } from "@/lib/lab/comfy-runtime-policy-server";
import { labRunMinFreeBytesOverride } from "@/lib/lab/lab-admission-floors";
import { HOST_MEMORY_POLICY } from "@/lib/projects/model-residency";
import { readJobByIdReadOnly } from "@/lib/projects/workflow-package-job-read-store";
import { WORKFLOW_PACKAGE_GUARDIAN_REFUSED_KIND, workflowPackageTerminalKind } from "@/lib/projects/workflow-package-job-contract";
import type { JobRecord } from "@/lib/projects/gpu-job-store";
import { readGpuMemoryTelemetry } from "@/lib/qa/gpu-memory-telemetry";
import { readExistingCockpitDb } from "@/lib/server/sqlite-read-only";
import {
  SPARK_HEAVY_LIBRARY_MIN_FREE_BYTES,
  SPARK_LTX_BF16_MIN_FREE_BYTES,
  SPARK_LTX_MIN_FREE_BYTES,
  SPARK_ZIMAGE_MIN_FREE_BYTES,
} from "@/lib/system/hardware/profiles";
import { listHostLogImports, readJournalEvents, readMemwatchSamples, type HostLogImportSummary } from "@/lib/system/host-log-import-server";
import { deriveMachineRecord, spanCovers, switchForLife, type MachineDeath } from "@/lib/system/machine-deaths";
import type {
  MachineDeathMemwatch,
  MachineDeathView,
  MachineFlightSpan,
  MachineFloors,
  MachineImportFacts,
  MachineMemwatchPoint,
  MachineNearMissDot,
  MachinePlanningView,
  MachineRefusals,
  MachineRunView,
  MachineView,
} from "@/lib/system/machine-view";
import { oomRecordSelftest } from "@/lib/system/oom-record";
import { COMFY_UNIT } from "@/lib/system/services";

/**
 * MACHINE MODE'S ONE READ (`GET /api/system/host-logs/deaths`): the Eight
 * Deaths and the guardian's report card, built from records other writers
 * made. Nothing here writes, runs journalctl, reaches the Spark or asks
 * ComfyUI anything.
 *
 *   the journal's kept lines    readJournalEvents (the import's own reader)
 *   the memwatch samples        listHostLogImports + readMemwatchSamples, only
 *                               the sources whose span meets a death's window
 *   the Runs that were running  the ledger's rows whose [started, finished]
 *                               covers the kill (BY TIME; no Run records
 *                               ComfyUI's pid), each read by readJobByIdReadOnly
 *   what a Run read at admission its telemetry context (readGpuMemoryTelemetry)
 *   planning passes             rows whose [created, last update] covers it
 *   Lab flight records          records whose first and last event cover it
 *   the switch journal          readComfyPolicySwitches
 *   the floors                  the Spark profile's constants in this build
 *
 * Privacy: these are records about the owner's machine. This module is read
 * only by the host-logs routes (tests/machine-deaths.test.mjs holds the
 * importers), and a Run's prompts, its project's words and its graph are never
 * copied into the view: only ids, kinds, times, package ids and numbers.
 */

const MEMWATCH_BEFORE_MS = 12 * 60_000;
const MEMWATCH_AFTER_MS = 2 * 60_000;

/**
 * The guardian's refusal sentences, matched as exact phrases in a Run's error:
 * the engine floor's (lib/projects/model-residency.ts heavyRefuseMessage) and
 * the memory-mode requirement rows' shared ending (lib/lab/comfy-runtime-policy.ts).
 * A Workflow Package Run refused before the guardian-refused kind existed
 * needs them, and so does every render-stage Run: that lane writes no terminal
 * kind and fails a refused Run with the thrown sentence as its last_error
 * (lib/projects/render-job-server.ts; machine-view.ts guardianRefusalRecord).
 */
export const GUARDIAN_REFUSAL_PHRASES = Object.freeze([
  "Host memory is too tight for ",
  "GPU VRAM couldn't be freed for ",
  "Nothing was loaded",
]);

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

const GIB = 1024 ** 3;

export function machineFloors(): MachineFloors {
  return {
    profile: "dgx-spark",
    ltxGib: SPARK_LTX_MIN_FREE_BYTES / GIB,
    ltxBf16Gib: SPARK_LTX_BF16_MIN_FREE_BYTES / GIB,
    zImageGib: SPARK_ZIMAGE_MIN_FREE_BYTES / GIB,
    heavyLibraryGib: SPARK_HEAVY_LIBRARY_MIN_FREE_BYTES / GIB,
    hostGib: HOST_MEMORY_POLICY.minAvailableGb,
    hostWaitSeconds: Math.round(HOST_MEMORY_POLICY.waitMs / 1000),
    note: "The DGX Spark profile's floors as this build's code computes them (constants in lib/system/hardware/profiles.ts; the host floor from COCKPIT_RENDER_MIN_AVAILABLE_GB when set). They are not a record of what the build of a death's day enforced. A load under the engine floor is refused; under the host floor it waits, then proceeds with a warning.",
  };
}

function importFacts(row: HostLogImportSummary): MachineImportFacts {
  return {
    kind: row.kind,
    sourceName: row.sourceName,
    importedAt: row.importedAt,
    firstAt: row.firstAt,
    lastAt: row.lastAt,
    rowsWritten: row.rowsWritten,
    linesDropped: row.linesDropped,
    linesRefused: row.linesRefused,
    contentSha256: row.contentSha256,
  };
}

/** The package a Run bound, from where each lane records it (ids only). */
function packageOf(job: JobRecord): { packageId: string | null; revisionId: string | null; engine: string | null } {
  const payload = job.payload;
  const wp = object(payload.package);
  if (wp) {
    return { packageId: text(wp.artifactId), revisionId: text(wp.expectedRevisionId), engine: text(payload.engine) };
  }
  /* A shot's clip lane records it in its reference snapshot's queue intent; older rows at the payload's top. */
  const intent = object(object(payload.referenceSnapshot)?.intent) ?? object(payload.intent);
  const bound = object(object(object(intent?.runEvidence)?.currentInputs)?.workflowPackage);
  return {
    packageId: text(bound?.artifactId),
    revisionId: text(bound?.revisionId),
    engine: job.kind === "render-stage" && job.stage === "clip" ? "ltx" : job.kind === "render-stage" && job.stage === "keyframe" ? "z-image" : null,
  };
}

/** The first of the guardian's refusal sentences a Run's error holds, as an exact phrase; null when none does. */
function guardianRefusalPhraseIn(lastError: string | null): string | null {
  if (!lastError) return null;
  return GUARDIAN_REFUSAL_PHRASES.find((phrase) => lastError.includes(phrase)) ?? null;
}

function admissionOf(job: JobRecord): MachineRunView["admission"] {
  const terminal = workflowPackageTerminalKind(job.result);
  if (terminal === WORKFLOW_PACKAGE_GUARDIAN_REFUSED_KIND) return { state: "guardian-refused", at: job.finishedAt, field: "result.workflowPackageTerminalIntent.kind", phrase: null };
  const parity = object(job.result.templateParity);
  if (parity && parity.status === "submitted") {
    return { state: "submitted", at: text(parity.submittingAt), field: "result.templateParity (status submitted, submittingAt)", phrase: null };
  }
  const submission = object(job.result.workflowPackageSubmission);
  if (submission && submission.phase === "accepted" && text(submission.promptId)) {
    return { state: "submitted", at: null, field: "result.workflowPackageSubmission (phase accepted, with ComfyUI's prompt id)", phrase: null };
  }
  /*
   * A lane that writes no terminal kind (the render stage's clips and stills)
   * fails a refused Run with the guardian's sentence as its error. Read only
   * where no submission is recorded: the guardian's check comes before the
   * submission, so a Run whose row records one was admitted, whatever its
   * last error says.
   */
  const phrase = guardianRefusalPhraseIn(job.lastError);
  if (phrase !== null) return { state: "guardian-refused", at: job.finishedAt, field: "last_error (the guardian's refusal sentence, found by exact phrase)", phrase };
  return { state: "not-recorded", at: null, field: "no submission and no guardian refusal on the Run's row", phrase: null };
}

function loadFloorOf(job: JobRecord, packageId: string | null, engine: string | null): MachineRunView["loadFloor"] {
  if (engine === "ltx") {
    const override = job.kind === "workflow-package"
      ? labRunMinFreeBytesOverride({ contractVersion: job.payload.contractVersion, engine, modelManifest: job.payload.modelManifest })
      : undefined;
    if ((packageId && ltxPackageUsesSparkBf16Weights(packageId)) || override !== undefined) {
      return { gib: SPARK_LTX_BF16_MIN_FREE_BYTES / GIB, rule: "SPARK_LTX_BF16_MIN_FREE_BYTES, for a BF16 LTX load" };
    }
    return { gib: SPARK_LTX_MIN_FREE_BYTES / GIB, rule: "SPARK_LTX_MIN_FREE_BYTES, for an LTX load" };
  }
  if (engine === "z-image") return { gib: SPARK_ZIMAGE_MIN_FREE_BYTES / GIB, rule: "SPARK_ZIMAGE_MIN_FREE_BYTES" };
  if (engine === "qwen-image-edit") return { gib: SPARK_HEAVY_LIBRARY_MIN_FREE_BYTES / GIB, rule: "SPARK_HEAVY_LIBRARY_MIN_FREE_BYTES" };
  return null;
}

interface TelemetryRow {
  readonly context: Record<string, unknown> | null;
}

function telemetryFor(runId: string): TelemetryRow {
  try {
    const row = readExistingCockpitDb((db) => db.prepare(
      "SELECT context_json FROM telemetry_render_attempts WHERE job_id = ? OR id = ? LIMIT 1",
    ).get(runId, runId)) as { context_json?: string } | null | undefined;
    return { context: row?.context_json ? object(JSON.parse(row.context_json)) : null };
  } catch {
    return { context: null };
  }
}

export function runView(job: JobRecord): MachineRunView {
  const { packageId, revisionId, engine } = packageOf(job);
  const { context } = telemetryFor(job.id);
  const memory = readGpuMemoryTelemetry(context);
  const flags = text(object(context?.engine)?.argv);
  const recorded = object(job.result.comfyMemoryPolicy);
  const recordedId = text(recorded?.id);
  const fromFlags = flags ? comfyMemoryPolicyFromArgv(flags.split(/\s+/).filter(Boolean)).id : null;
  return {
    runId: job.id,
    kind: job.kind,
    jobClass: job.jobClass,
    stage: job.stage,
    status: job.status,
    engine,
    packageId,
    revisionId,
    startedAt: job.startedAt,
    endedAt: job.finishedAt ?? job.updatedAt,
    endBasis: job.finishedAt ? "finished" : "last-update",
    admission: admissionOf(job),
    terminalKind: workflowPackageTerminalKind(job.result),
    telemetry: memory
      ? {
        preSubmitMemAvailableMb: memory.preSubmitMemAvailableMb,
        minMemAvailableMb: memory.minMemAvailableMb,
        minMemFreeMb: memory.minMemFreeMb,
        minSwapFreeMb: memory.minSwapFreeMb,
        memorySamples: memory.memorySamples,
        peaksAreBoxWide: memory.peaksAreBoxWide,
      }
      : null,
    launchFlags: flags,
    memoryPolicy: recordedId ? { id: recordedId, source: "result" } : fromFlags && fromFlags !== "unknown" ? { id: fromFlags, source: "flags" } : null,
    loadFloor: loadFloorOf(job, packageId, engine),
  };
}

/** Run ids whose [started, finished-or-last-update] covers the instant (ISO strings compare in time order). */
function runIdsCovering(atIso: string): string[] {
  try {
    const rows = readExistingCockpitDb((db) => db.prepare(
      `SELECT id FROM cockpit_jobs
        WHERE started_at IS NOT NULL AND started_at <= ?
          AND COALESCE(finished_at, updated_at) >= ?
        ORDER BY started_at`,
    ).all(atIso, atIso)) as { id: string }[] | null;
    return (rows ?? []).map((row) => row.id);
  } catch {
    return [];
  }
}

function planningCovering(atIso: string): MachinePlanningView[] {
  try {
    const rows = readExistingCockpitDb((db) => db.prepare(
      `SELECT id, stage, status, created_at, updated_at FROM planning_jobs
        WHERE created_at <= ? AND updated_at >= ? ORDER BY created_at`,
    ).all(atIso, atIso)) as { id: string; stage: string; status: string; created_at: string; updated_at: string }[] | null;
    return (rows ?? []).map((row) => ({ id: row.id, stage: row.stage, status: row.status, createdAt: row.created_at, updatedAt: row.updated_at }));
  } catch {
    return [];
  }
}

function flightsCovering(atMs: number): MachineFlightSpan[] {
  try {
    const rows = readExistingCockpitDb((db) => db.prepare(
      `SELECT run_id, MIN(t_ms) AS first_ms, MAX(t_ms) AS last_ms FROM lab_run_flight_events
        GROUP BY run_id HAVING MIN(t_ms) <= ? AND MAX(t_ms) >= ?`,
    ).all(atMs, atMs)) as { run_id: string; first_ms: number; last_ms: number }[] | null;
    return (rows ?? []).map((row) => ({ runId: row.run_id, startAt: new Date(Number(row.first_ms)).toISOString(), endAt: new Date(Number(row.last_ms)).toISOString() }));
  } catch {
    return [];
  }
}

function ledgerFacts(): MachineView["ledger"] {
  try {
    return readExistingCockpitDb((db) => {
      const runs = db.prepare("SELECT MIN(created_at) AS first FROM cockpit_jobs").get() as { first: string | null } | undefined;
      const readings = db.prepare(
        "SELECT MIN(created_at) AS first FROM telemetry_render_attempts WHERE json_extract(context_json, '$.gpu.preSubmitMemAvailableMb') IS NOT NULL",
      ).get() as { first: string | null } | undefined;
      const flights = db.prepare("SELECT MIN(t_ms) AS first, MAX(t_ms) AS last FROM lab_run_flight_events").get() as { first: number | null; last: number | null } | undefined;
      return {
        firstRunAt: runs?.first ?? null,
        firstTelemetryReadingAt: readings?.first ?? null,
        firstFlightAt: flights?.first == null ? null : new Date(Number(flights.first)).toISOString(),
        lastFlightAt: flights?.last == null ? null : new Date(Number(flights.last)).toISOString(),
      };
    }) ?? { firstRunAt: null, firstTelemetryReadingAt: null, firstFlightAt: null, lastFlightAt: null };
  } catch {
    return { firstRunAt: null, firstTelemetryReadingAt: null, firstFlightAt: null, lastFlightAt: null };
  }
}

function refusalsOnRecord(): MachineRefusals {
  const empty: MachineRefusals = { byKind: [], byPhrase: [], phrases: GUARDIAN_REFUSAL_PHRASES, runsOnLedger: 0 };
  try {
    const read = readExistingCockpitDb((db) => {
      const count = db.prepare("SELECT COUNT(*) AS n FROM cockpit_jobs").get() as { n: number } | undefined;
      const byKind = db.prepare(
        "SELECT id, created_at FROM cockpit_jobs WHERE json_extract(result_json, '$.workflowPackageTerminalIntent.kind') = ? ORDER BY created_at",
      ).all(WORKFLOW_PACKAGE_GUARDIAN_REFUSED_KIND) as { id: string; created_at: string }[];
      /* The Runs whose error holds a refusal sentence; which of them count is decided below by the per-Run rule. */
      const counted = new Set(byKind.map((row) => row.id));
      const candidates: { id: string; created_at: string }[] = [];
      for (const phrase of GUARDIAN_REFUSAL_PHRASES) {
        const rows = db.prepare(
          "SELECT id, created_at FROM cockpit_jobs WHERE instr(COALESCE(last_error, ''), ?) > 0 ORDER BY created_at",
        ).all(phrase) as { id: string; created_at: string }[];
        for (const row of rows) {
          if (counted.has(row.id)) continue;
          counted.add(row.id);
          candidates.push(row);
        }
      }
      return {
        byKind: byKind.map((row) => ({ runId: row.id, at: row.created_at })),
        candidates,
        phrases: GUARDIAN_REFUSAL_PHRASES,
        runsOnLedger: Number(count?.n ?? 0),
      };
    });
    if (!read) return empty;
    /*
     * One entry per Run, under the first phrase its error holds, by the SAME
     * rule a kill's Run is read with (admissionOf): a Run whose row records a
     * submission was admitted, whatever its last error says.
     */
    const byPhrase = read.candidates
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .flatMap((row) => {
        const job = readJobByIdReadOnly(row.id).job;
        const admission = job ? admissionOf(job) : null;
        return admission?.state === "guardian-refused" && admission.phrase !== null ? [{ runId: row.id, at: row.created_at, phrase: admission.phrase }] : [];
      });
    return { byKind: read.byKind, byPhrase, phrases: read.phrases, runsOnLedger: read.runsOnLedger };
  } catch {
    return empty;
  }
}

function nearMissDots(deaths: readonly MachineDeath[]): MachineNearMissDot[] {
  try {
    const rows = readExistingCockpitDb((db) => db.prepare(
      `SELECT COALESCE(job_id, id) AS run_id, kind, stage, status, started_at, finished_at, updated_at,
              json_extract(context_json, '$.gpu') AS gpu
         FROM telemetry_render_attempts
        WHERE json_extract(context_json, '$.gpu.preSubmitMemAvailableMb') IS NOT NULL
          AND json_extract(context_json, '$.gpu.minMemAvailableMb') IS NOT NULL
        ORDER BY created_at`,
    ).all()) as { run_id: string; kind: string; stage: string | null; status: string; started_at: string | null; finished_at: string | null; updated_at: string; gpu: string }[] | null;
    return (rows ?? []).flatMap((row) => {
      let gpu: unknown = null;
      try {
        gpu = JSON.parse(row.gpu);
      } catch {
        return [];
      }
      const memory = readGpuMemoryTelemetry({ gpu });
      if (!memory || memory.preSubmitMemAvailableMb === null || memory.minMemAvailableMb === null) return [];
      const start = row.started_at ? Date.parse(row.started_at) : Number.NaN;
      const end = Date.parse(row.finished_at ?? row.updated_at);
      const death = Number.isFinite(start)
        ? deaths.find((entry) => spanCovers({ startMs: start, endMs: Number.isFinite(end) ? end : null }, Date.parse(entry.at)))?.index ?? null
        : null;
      return [{
        runId: row.run_id,
        kind: row.kind,
        stage: row.stage,
        status: row.status,
        preSubmitMb: memory.preSubmitMemAvailableMb,
        minMb: memory.minMemAvailableMb,
        minSwapFreeMb: memory.minSwapFreeMb,
        death,
      }];
    });
  } catch {
    return [];
  }
}

function memwatchFor(death: MachineDeath, sources: readonly HostLogImportSummary[], cache: Map<string, ReturnType<typeof readMemwatchSamples>>): MachineDeathMemwatch {
  const killMs = Date.parse(death.at);
  const windowStartMs = killMs - MEMWATCH_BEFORE_MS;
  const windowEndMs = killMs + MEMWATCH_AFTER_MS;
  const meeting = sources.filter((source) => source.firstAt && source.lastAt && Date.parse(source.firstAt) <= windowEndMs && Date.parse(source.lastAt) >= windowStartMs);
  const points: MachineMemwatchPoint[] = [];
  for (const source of meeting) {
    let samples = cache.get(source.sourceName);
    if (!samples) {
      samples = readMemwatchSamples(source.sourceName);
      cache.set(source.sourceName, samples);
    }
    for (const sample of samples) {
      if (sample.tMs < windowStartMs || sample.tMs > windowEndMs) continue;
      points.push({ tMs: sample.tMs, memAvailableMb: sample.memAvailableMb, swapFreeMb: sample.swapFreeMb, comfyPid: sample.comfyPid, comfyRssMb: sample.comfyRssMb, comfySwapMb: sample.comfySwapMb, note: sample.note, source: source.sourceName });
    }
  }
  points.sort((a, b) => a.tMs - b.tMs);
  const victimPid = death.victim?.pid ?? death.summary?.pid ?? null;
  const pidMatch = points.length === 0 ? null : victimPid !== null && points.some((point) => point.comfyPid === victimPid);
  const lastReading = [...points].reverse().find((point) => point.tMs <= killMs && point.comfyRssMb !== null && (victimPid === null || point.comfyPid === victimPid)) ?? null;
  return { windowStartMs, windowEndMs, sources: meeting.map((source) => source.sourceName), points, pidMatch, lastReading };
}

export function readMachineView(now: () => Date = () => new Date()): MachineView {
  const selftest = oomRecordSelftest();
  const journalImports = listHostLogImports("journal");
  const memwatchImports = listHostLogImports("memwatch");
  const derived = deriveMachineRecord(readJournalEvents(), { unit: COMFY_UNIT });
  const switches = readComfyPolicySwitches();
  const cache = new Map<string, ReturnType<typeof readMemwatchSamples>>();
  const deaths: MachineDeathView[] = derived.deaths.map((death) => {
    const runs = runIdsCovering(death.at)
      .map((id) => readJobByIdReadOnly(id).job)
      .filter((job): job is JobRecord => job !== null)
      .map(runView);
    return {
      ...death,
      runs,
      planning: planningCovering(death.at),
      flights: flightsCovering(Date.parse(death.at)),
      memwatch: memwatchFor(death, memwatchImports, cache),
    };
  });
  return {
    generatedAt: now().toISOString(),
    unit: COMFY_UNIT,
    selftest,
    imports: [...journalImports, ...memwatchImports].map(importFacts),
    firstAt: derived.firstAt,
    lastAt: derived.lastAt,
    offsetMinutes: derived.offsetMinutes,
    unreadStamps: derived.unreadStamps,
    lives: derived.lives.map((life) => {
      const match = switchForLife(life, switches);
      return { ...life, switch: match ? { id: match.entry.id, from: match.entry.from, to: match.entry.to, reason: match.entry.reason, leadSeconds: match.leadSeconds } : null };
    }),
    deaths,
    switches: switches.map((entry) => ({ id: entry.id, from: entry.from, to: entry.to, reason: entry.reason, jobId: entry.jobId, phase: entry.phase, issuedAt: entry.issuedAt, closedAt: entry.closedAt })),
    floors: machineFloors(),
    ledger: ledgerFacts(),
    refusals: refusalsOnRecord(),
    nearMisses: nearMissDots(derived.deaths),
  };
}
