import type { ComfyLife, MachineDeath } from "@/lib/system/machine-deaths";
import type { OomRecordSelftest } from "@/lib/system/oom-record";

/**
 * MACHINE MODE'S VIEW (pure, client-safe): what `GET /api/system/host-logs/deaths`
 * answers, and the report card's arithmetic.
 *
 * Every figure says which writer it came from:
 *
 *   journal     the kernel's and systemd's own lines, kept by the journal
 *               import (host_log import rows name the dump they came from)
 *   memwatch    the hand-run sampler's lines, dated on import
 *   ledger      the cockpit's Run rows (cockpit_jobs) and planning passes
 *   telemetry   a Run's telemetry context: MemAvailable read just before its
 *               submission and the lowest a status poll saw, and ComfyUI's
 *               launch flags
 *   flight      the Lab flight recorder's per-prompt records
 *   switches    the Cockpit's memory-mode switch journal
 *   this build  a floor or a reading rule this build's code computes now; not
 *               a record of what the build of a death's day enforced
 *
 * and every join says how it was made: by pid (the kernel's victim pid equals
 * the sampler's ComfyUI pid: exact), by time (a span covers the kill), or by
 * order (the kernel prints one invocation before each summary).
 */

export interface MachineImportFacts {
  readonly kind: "journal" | "memwatch";
  readonly sourceName: string;
  readonly importedAt: string;
  readonly firstAt: string | null;
  readonly lastAt: string | null;
  readonly rowsWritten: number;
  readonly linesDropped: number;
  readonly linesRefused: number;
  readonly contentSha256: string;
}

export interface MachineFloors {
  readonly profile: "dgx-spark";
  readonly ltxGib: number;
  readonly ltxBf16Gib: number;
  readonly zImageGib: number;
  readonly heavyLibraryGib: number;
  readonly hostGib: number;
  readonly hostWaitSeconds: number;
  readonly note: string;
}

export interface MachineRunTelemetry {
  readonly preSubmitMemAvailableMb: number | null;
  readonly minMemAvailableMb: number | null;
  readonly minMemFreeMb: number | null;
  readonly minSwapFreeMb: number | null;
  readonly memorySamples: number | null;
  readonly peaksAreBoxWide: boolean;
}

export type MachineAdmissionState =
  /** The Run's row records its submission to ComfyUI. */
  | "submitted"
  /** The guardian refused it: the Run's terminal kind, or (a lane that writes none) its refusal sentence in last_error, by exact phrase. */
  | "guardian-refused"
  /** Neither is recorded. */
  | "not-recorded";

/**
 * HOW EACH LANE RECORDS A GUARDIAN REFUSAL, read off the lanes' code
 * (2026-09-27): the Workflow Package worker settles a refused Run with the
 * terminal kind `guardian-refused` (lib/projects/workflow-package-job-server.ts);
 * the shot render worker writes no terminal kind, and fails a refused
 * render-stage (or historical render-chain) Run with the guardian's thrown
 * sentence as its last_error (lib/projects/render-job-server.ts, prepareEngine's
 * `heavyRefuseMessage` or the memory-policy refusal). Anything else is not
 * read here, and says so.
 */
export function guardianRefusalRecord(kind: string): string {
  if (kind === "workflow-package") return "a Workflow Package Run it refuses settles with the terminal kind guardian-refused instead";
  if (kind === "render-stage" || kind === "render-chain") return `a ${kind} Run it refuses fails instead, with the guardian's refusal sentence as its last_error (this lane writes no terminal kind; the sentence is found by exact phrase)`;
  return `how a ${kind} Run records a refusal is not read here: this view looks for the terminal kind guardian-refused and for the guardian's refusal sentence in last_error`;
}

export interface MachineRunView {
  readonly runId: string;
  readonly kind: string;
  readonly jobClass: string;
  readonly stage: string | null;
  readonly status: string;
  readonly engine: string | null;
  readonly packageId: string | null;
  readonly revisionId: string | null;
  readonly startedAt: string | null;
  /** finished_at, or the row's last update when it never finished. */
  readonly endedAt: string | null;
  readonly endBasis: "finished" | "last-update";
  readonly admission: {
    readonly state: MachineAdmissionState;
    readonly at: string | null;
    /** Which field of the Run's row says so. */
    readonly field: string;
    /** A refusal read from last_error: the guardian's sentence found there, by exact phrase (null otherwise). */
    readonly phrase: string | null;
  };
  readonly terminalKind: string | null;
  readonly telemetry: MachineRunTelemetry | null;
  /** ComfyUI's launch flags as the Run's telemetry recorded them. */
  readonly launchFlags: string | null;
  /** The memory mode: recorded by the guardian on the Run's result, or this build's reading of the recorded flags. */
  readonly memoryPolicy: { readonly id: string; readonly source: "result" | "flags" } | null;
  /** This build's load floor for the Run's load on the Spark profile. */
  readonly loadFloor: { readonly gib: number; readonly rule: string } | null;
}

export interface MachinePlanningView {
  readonly id: string;
  readonly stage: string;
  readonly status: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface MachineFlightSpan {
  readonly runId: string;
  readonly startAt: string;
  readonly endAt: string;
}

export interface MachineMemwatchPoint {
  readonly tMs: number;
  readonly memAvailableMb: number;
  readonly swapFreeMb: number;
  readonly comfyPid: number | null;
  readonly comfyRssMb: number | null;
  readonly comfySwapMb: number | null;
  readonly note: string | null;
  readonly source: string;
}

export interface MachineDeathMemwatch {
  readonly windowStartMs: number;
  readonly windowEndMs: number;
  readonly sources: readonly string[];
  readonly points: readonly MachineMemwatchPoint[];
  /** True when a sample's ComfyUI pid equals the kernel's victim pid (an exact join); null when no sample covers the window. */
  readonly pidMatch: boolean | null;
  /** The last sample before the kill that read the victim's RSS. */
  readonly lastReading: MachineMemwatchPoint | null;
}

export interface MachineDeathView extends MachineDeath {
  readonly runs: readonly MachineRunView[];
  readonly planning: readonly MachinePlanningView[];
  readonly flights: readonly MachineFlightSpan[];
  readonly memwatch: MachineDeathMemwatch;
}

export interface MachineSwitchView {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly reason: string;
  readonly jobId: string | null;
  readonly phase: string;
  readonly issuedAt: string;
  readonly closedAt: string | null;
}

export interface MachineLifeView extends ComfyLife {
  /** A memory-mode switch whose issue came just before this life's Stopping line (matched by time). */
  readonly switch: { readonly id: string; readonly from: string; readonly to: string; readonly reason: string; readonly leadSeconds: number } | null;
}

export interface MachineNearMissDot {
  readonly runId: string;
  readonly kind: string;
  readonly stage: string | null;
  readonly status: string;
  readonly preSubmitMb: number;
  readonly minMb: number;
  readonly minSwapFreeMb: number | null;
  /** The kernel death (1-based) whose kill this Run's span covers, by time. */
  readonly death: number | null;
}

export interface MachineRefusals {
  /** Runs whose terminal kind is guardian-refused. */
  readonly byKind: readonly { readonly runId: string; readonly at: string }[];
  /** Runs whose error holds one of the guardian's refusal sentences, found by exact phrase. */
  readonly byPhrase: readonly { readonly runId: string; readonly at: string; readonly phrase: string }[];
  readonly phrases: readonly string[];
  readonly runsOnLedger: number;
}

export interface MachineView {
  readonly generatedAt: string;
  readonly unit: string;
  readonly selftest: OomRecordSelftest;
  readonly imports: readonly MachineImportFacts[];
  readonly firstAt: string | null;
  readonly lastAt: string | null;
  readonly offsetMinutes: number | null;
  readonly unreadStamps: number;
  readonly lives: readonly MachineLifeView[];
  readonly deaths: readonly MachineDeathView[];
  readonly switches: readonly MachineSwitchView[];
  readonly floors: MachineFloors;
  readonly ledger: {
    readonly firstRunAt: string | null;
    readonly firstTelemetryReadingAt: string | null;
    readonly firstFlightAt: string | null;
    readonly lastFlightAt: string | null;
  };
  readonly refusals: MachineRefusals;
  readonly nearMisses: readonly MachineNearMissDot[];
}

/* ------------------------------------------------------------ report card */

export interface MachineReportRow {
  readonly death: number;
  readonly at: string;
  readonly unit: string | null;
  readonly comfy: boolean;
  /** What the records hold about what ran then. */
  readonly ran: "run" | "no-run" | "before-ledger" | "not-comfy";
  readonly runs: readonly string[];
  /** Admitted: the covering Runs' rows record a submission. */
  readonly admitted: number;
  /** Refused: by the terminal kind, or by the refusal sentence in last_error (exact phrase); `refusedByPhrase` of them the second way. */
  readonly refused: number;
  readonly refusedByPhrase: number;
  /** A covering Run's MemAvailable just before submission, in MiB (the lowest when several). */
  readonly preSubmitMb: number | null;
  readonly loadFloorGib: number | null;
  /** Was that reading at or above both this build's floors? Null when there is no reading. */
  readonly aboveFloors: boolean | null;
}

export interface MachineReportCard {
  readonly kills: number;
  readonly comfyKills: number;
  readonly rows: readonly MachineReportRow[];
  readonly withRun: number;
  readonly admittedDeaths: number;
  readonly beforeLedger: number;
  readonly noRun: number;
  readonly refusalsByKind: number;
  readonly refusalsByPhrase: number;
  readonly runsOnLedger: number;
  /** The Run that went lowest and whose span covers no kill: the closest call on record. */
  readonly closestSurvivor: MachineNearMissDot | null;
}

/**
 * The guardian's report card, from the records alone: for every kill, what
 * the ledger holds about the Runs whose spans cover it and whether their rows
 * record a submission (the guardian's check precedes every submission) or a
 * refusal (a Workflow Package Run's terminal kind guardian-refused, or a
 * render-stage Run's refusal sentence in last_error, by exact phrase:
 * guardianRefusalRecord), against the refusals on record. Nothing here says
 * the guardian should have refused anything.
 */
export function machineReportCard(view: Pick<MachineView, "deaths" | "floors" | "ledger" | "refusals" | "nearMisses">): MachineReportCard {
  const ledgerStart = view.ledger.firstRunAt ? Date.parse(view.ledger.firstRunAt) : null;
  const rows: MachineReportRow[] = view.deaths.map((death) => {
    const gpuRuns = death.runs.filter((run) => run.jobClass === "gpu");
    const admitted = gpuRuns.filter((run) => run.admission.state === "submitted").length;
    const refusedRuns = gpuRuns.filter((run) => run.admission.state === "guardian-refused");
    const refused = refusedRuns.length;
    const refusedByPhrase = refusedRuns.filter((run) => run.admission.phrase !== null).length;
    const readings = gpuRuns.flatMap((run) => (run.telemetry?.preSubmitMemAvailableMb ?? null) === null ? [] : [{ mb: run.telemetry!.preSubmitMemAvailableMb!, floor: run.loadFloor?.gib ?? null }]);
    const lowest = readings.length > 0 ? readings.reduce((a, b) => (b.mb < a.mb ? b : a)) : null;
    const ran: MachineReportRow["ran"] = !death.comfy
      ? "not-comfy"
      : gpuRuns.length > 0
        ? "run"
        : ledgerStart !== null && Date.parse(death.at) < ledgerStart
          ? "before-ledger"
          : ledgerStart === null ? "before-ledger" : "no-run";
    const floorGib = lowest?.floor ?? null;
    return {
      death: death.index,
      at: death.at,
      unit: death.unit,
      comfy: death.comfy,
      ran,
      runs: gpuRuns.map((run) => run.runId),
      admitted,
      refused,
      refusedByPhrase,
      preSubmitMb: lowest?.mb ?? null,
      loadFloorGib: floorGib,
      aboveFloors: lowest === null ? null : lowest.mb / 1024 >= view.floors.hostGib && (floorGib === null || lowest.mb / 1024 >= floorGib),
    };
  });
  const survivors = view.nearMisses.filter((dot) => dot.death === null);
  return {
    kills: view.deaths.length,
    comfyKills: view.deaths.filter((death) => death.comfy).length,
    rows,
    withRun: rows.filter((row) => row.ran === "run").length,
    admittedDeaths: rows.filter((row) => row.ran === "run" && row.admitted > 0).length,
    beforeLedger: rows.filter((row) => row.ran === "before-ledger").length,
    noRun: rows.filter((row) => row.ran === "no-run").length,
    refusalsByKind: view.refusals.byKind.length,
    refusalsByPhrase: view.refusals.byPhrase.length,
    runsOnLedger: view.refusals.runsOnLedger,
    closestSurvivor: survivors.length > 0 ? survivors.reduce((a, b) => (b.minMb < a.minMb ? b : a)) : null,
  };
}

/** "54.8 GiB" from KiB; "not in the record" for null. */
export function kibText(kb: number | null): string {
  if (kb === null) return "not in the record";
  const gib = kb / 1024 / 1024;
  if (gib >= 1) return `${gib.toFixed(1)} GiB`;
  const mib = kb / 1024;
  return mib >= 1 ? `${mib.toFixed(1)} MiB` : `${kb} kB`;
}

/** "106.7 GiB" from MiB; "not recorded" for null. */
export function mibText(mb: number | null): string {
  if (mb === null) return "not recorded";
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GiB` : `${mb} MiB`;
}
