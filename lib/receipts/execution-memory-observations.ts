import { canonicalReceiptJson, type JsonValue } from "@/lib/receipts/types";
import type { ExecutionMemoryPayload } from "@/lib/receipts/execution-memory";

/** Receipt facts only. Display grouping is not an estimate of required memory. */
export interface ExecutionMemoryObservationRow {
  readonly eventId: string;
  readonly eventKey: string;
  readonly sequence: number;
  readonly recordedAt: string;
  readonly runId: string;
  readonly runStatus: string | null;
  readonly recordedFactsForRun: number;
  readonly observation: ExecutionMemoryPayload;
}
export interface ExecutionMemoryObservationGroup {
  readonly id: string;
  readonly completeRecordedConfiguration: boolean;
  readonly unknownFields: readonly string[];
  readonly distinctRuns: number;
  /** Counts observations, not independent trials or artist passes. */
  readonly outcomes: Readonly<Record<ExecutionMemoryPayload["outcome"], number>>;
  readonly rows: readonly ExecutionMemoryObservationRow[];
}
export interface PackageExecutionMemoryReport {
  readonly version: 1;
  readonly status: "available" | "unavailable";
  readonly packageId: string;
  readonly readAt: string;
  readonly reason: string | null;
  readonly groups: readonly ExecutionMemoryObservationGroup[];
  readonly scan: {
    readonly limit: number;
    readonly asOfSequence: number | null;
    readonly beforeSequence: number | null;
    readonly nextBeforeSequence: number | null;
    readonly candidateEvents: number;
    readonly verifiedObservations: number;
    readonly distinctRunsRead: number;
    readonly excludedEvents: number;
    readonly unreadableEvents: number;
    readonly unreadableRuns: readonly { readonly runId: string; readonly reason: string }[];
  };
}

/** Exact recorded bytes/argv/versions and bound slots; observation time is not configuration. */
function configuration(row: ExecutionMemoryObservationRow) {
  const p = row.observation;
  const { observedAtMs: _observedAt, ...rig } = p.rig;
  return {
    contractVersion: p.contractVersion,
    packageId: p.workload.packageId, revisionId: p.workload.revisionId,
    modelManifestSha256: p.workload.modelManifestSha256,
    rig, bound: p.workload.bound,
    collectorId: p.coverage.collectorId, collectorVersion: p.coverage.collectorVersion,
    clockAlignment: p.coverage.clockAlignment, attribution: p.coverage.attribution,
    rounding: Object.fromEntries(Object.entries(p.metrics).map(([key, metric]) => [key, metric.rounding])),
  };
}
function unknownConfigurationFields(p: ExecutionMemoryPayload): string[] {
  const missing: string[] = [];
  if (p.workload.source !== "receipt-bindings") missing.push("workload bindings");
  for (const key of ["packageId", "revisionId", "modelManifestSha256"] as const) if (p.workload[key] === null) missing.push(key);
  if (p.rig.source === "unavailable") missing.push("rig observation");
  for (const [key, value] of Object.entries(p.rig)) {
    if (key === "observedAtMs" || key === "source") continue;
    if (value === null || value === "unknown") missing.push(`rig.${key}`);
  }
  for (const [key, value] of Object.entries(p.workload.bound)) if (value === null) missing.push(`bound.${key}`);
  if (p.executedGraphSha256 !== p.submittedGraphSha256) missing.push("submitted/executed graph parity");
  if (p.coverage.attribution !== "execution-window") missing.push("execution window");
  for (const [key, metric] of Object.entries(p.metrics)) if (metric.rounding === "unknown") missing.push(`${key} precision`);
  return missing;
}

/**
 * Different facts for one Run remain different rows. A null fact cannot prove
 * two rigs/configurations equal, so incomplete provenance is kept per event.
 * No extrema are averaged, summed, promoted to floors, or selected as "latest truth".
 */
export function groupExecutionMemoryObservations(rows: readonly ExecutionMemoryObservationRow[]): readonly ExecutionMemoryObservationGroup[] {
  const groups = new Map<string, { unknownFields: string[]; rows: ExecutionMemoryObservationRow[] }>();
  const seen = new Set<string>();
  for (const row of [...rows].sort((a, b) => b.sequence - a.sequence || a.eventId.localeCompare(b.eventId))) {
    if (seen.has(row.eventId)) continue;
    seen.add(row.eventId);
    const unknownFields = unknownConfigurationFields(row.observation);
    const key = unknownFields.length ? `uncompared:${row.eventId}` : canonicalReceiptJson(configuration(row) as unknown as JsonValue);
    const group = groups.get(key) ?? { unknownFields, rows: [] };
    group.rows.push(row);
    groups.set(key, group);
  }
  return [...groups.values()].map((group) => ({
    id: group.rows[0].eventId,
    completeRecordedConfiguration: group.unknownFields.length === 0,
    unknownFields: group.unknownFields,
    distinctRuns: new Set(group.rows.map((row) => row.runId)).size,
    outcomes: group.rows.reduce((counts, row) => {
      counts[row.observation.outcome] += 1;
      return counts;
    }, { succeeded: 0, failed: 0, interrupted: 0, unknown: 0 }),
    rows: group.rows,
  }));
}

/** GiB means 2^30 bytes; null and a measured zero have different labels. */
export function executionMemoryGib(value: number | null): string {
  return value === null ? "unrecorded" : `${(value / 2 ** 30).toFixed(3)} GiB`;
}
