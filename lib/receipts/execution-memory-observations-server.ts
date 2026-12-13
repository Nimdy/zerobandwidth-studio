import "server-only";

import { readExistingCockpitDb, type ReadOnlySqliteDatabase } from "@/lib/server/sqlite-read-only";
import { labTrashColumns } from "@/lib/lab/lab-store";
import { readGenerationReceipt } from "@/lib/receipts/read";
import { EXECUTION_MEMORY_EVENT_PREFIX, executionMemoryEventKey } from "@/lib/receipts/execution-memory";
import { groupExecutionMemoryObservations, type ExecutionMemoryObservationRow, type PackageExecutionMemoryReport } from "@/lib/receipts/execution-memory-observations";

export const EXECUTION_MEMORY_PAGE_LIMIT = 50;
export interface PackageExecutionMemoryQuery {
  readonly packageId: string;
  readonly limit?: number;
  readonly asOfSequence?: number;
  readonly beforeSequence?: number;
}
interface Candidate {
  readonly runId: string;
  readonly eventKey: string;
  readonly sequence: number;
  readonly recordedFactsForRun: number;
}
interface CandidatePage {
  readonly asOfSequence: number;
  readonly candidates: readonly Candidate[];
  readonly hasMore: boolean;
}
export interface PackageExecutionMemoryDependencies {
  readonly scan: (input: Required<Pick<PackageExecutionMemoryQuery, "packageId" | "limit">> & PackageExecutionMemoryQuery) => CandidatePage | null;
  readonly readReceipt: typeof readGenerationReceipt;
  readonly now: () => Date;
}
function safeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
/** A memory query the validator refuses; its message is written for the person asking. */
export class PackageExecutionMemoryQueryError extends Error {
  constructor(message: string) { super(message); this.name = "PackageExecutionMemoryQueryError"; }
}
export function validatePackageExecutionMemoryQuery(input: PackageExecutionMemoryQuery): void {
  if (typeof input.packageId !== "string" || !input.packageId.trim() || input.packageId !== input.packageId.trim() || input.packageId.length > 256) throw new PackageExecutionMemoryQueryError("Package id must be nonempty text, at most 256 characters.");
  if (input.limit !== undefined && (!safeInteger(input.limit) || input.limit < 1 || input.limit > EXECUTION_MEMORY_PAGE_LIMIT)) throw new PackageExecutionMemoryQueryError(`Limit must be an integer from 1 to ${EXECUTION_MEMORY_PAGE_LIMIT}.`);
  if ((input.asOfSequence === undefined) !== (input.beforeSequence === undefined)
    || (input.asOfSequence !== undefined && (!safeInteger(input.asOfSequence) || !safeInteger(input.beforeSequence)
      || input.beforeSequence < 1 || input.beforeSequence > input.asOfSequence))) throw new PackageExecutionMemoryQueryError("Pagination needs valid asOf and before sequence values.");
}

/** Discovery is untrusted. Only the existing receipt reader can admit a candidate's facts. */
export function scanPackageExecutionMemoryCandidates(db: ReadOnlySqliteDatabase, input: PackageExecutionMemoryQuery): CandidatePage {
  validatePackageExecutionMemoryQuery(input);
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('cockpit_jobs', 'generation_receipt_events')").all() as { name: string }[];
  if (tables.length !== 2) throw new Error("Generation Receipt schema is unavailable; this read creates no schema.");
  const high = db.prepare("SELECT MAX(sequence) AS sequence FROM generation_receipt_events").get() as { sequence: number | null };
  const asOfSequence = input.asOfSequence ?? high.sequence ?? 0;
  const before = input.beforeSequence ?? null;
  const limit = input.limit ?? 25;
  const visible = labTrashColumns(db) ? ` AND NOT EXISTS (
    SELECT 1 FROM lab_runs AS lab WHERE lab.run_id = event.run_id
      AND (lab.trashed_at IS NOT NULL OR lab.purged_at IS NOT NULL))` : "";
  const rows = db.prepare(
    `SELECT event.run_id AS runId, event.event_key AS eventKey, event.sequence,
       (SELECT COUNT(*) FROM generation_receipt_events AS facts
        WHERE facts.run_id = event.run_id AND facts.link = 'measurements'
          AND substr(facts.event_key, 1, ?) = ? AND facts.sequence <= ?) AS recordedFactsForRun
     FROM generation_receipt_events AS event
     WHERE event.link = 'measurements' AND substr(event.event_key, 1, ?) = ?
       AND event.sequence <= ? AND (? IS NULL OR event.sequence < ?)
       AND EXISTS (SELECT 1 FROM generation_receipt_events AS package
         WHERE package.run_id = event.run_id AND package.link = 'workflow-package'
           AND package.state = 'present' AND package.sequence <= ?
           AND json_extract(package.payload_json, '$.packageId') = ?)${visible}
     ORDER BY event.sequence DESC LIMIT ?`,
  ).all(EXECUTION_MEMORY_EVENT_PREFIX.length, EXECUTION_MEMORY_EVENT_PREFIX, asOfSequence,
    EXECUTION_MEMORY_EVENT_PREFIX.length, EXECUTION_MEMORY_EVENT_PREFIX, asOfSequence, before, before,
    asOfSequence, input.packageId, limit + 1) as Candidate[];
  return { asOfSequence, candidates: rows.slice(0, limit), hasMore: rows.length > limit };
}
const DEFAULTS: PackageExecutionMemoryDependencies = {
  scan: (input) => readExistingCockpitDb((db) => scanPackageExecutionMemoryCandidates(db, input)),
  readReceipt: readGenerationReceipt,
  now: () => new Date(),
};

/** Historical receipt read: no current hardware, telemetry join, model probe, migration or write. */
export function readPackageExecutionMemory(input: PackageExecutionMemoryQuery, overrides: Partial<PackageExecutionMemoryDependencies> = {}): PackageExecutionMemoryReport {
  validatePackageExecutionMemoryQuery(input);
  const dependencies = { ...DEFAULTS, ...overrides };
  const limit = input.limit ?? 25;
  const empty: PackageExecutionMemoryReport = {
    version: 1, status: "unavailable", packageId: input.packageId, readAt: dependencies.now().toISOString(), reason: null, groups: [],
    scan: { limit, asOfSequence: input.asOfSequence ?? null, beforeSequence: input.beforeSequence ?? null, nextBeforeSequence: null,
      candidateEvents: 0, verifiedObservations: 0, distinctRunsRead: 0, excludedEvents: 0, unreadableEvents: 0, unreadableRuns: [] },
  };
  let page: CandidatePage | null;
  try { page = dependencies.scan({ ...input, limit }); }
  catch (error) { return { ...empty, reason: error instanceof Error ? error.message : "Receipt database could not be read." }; }
  if (!page) return { ...empty, reason: "The Cockpit database does not exist; no observation was created while reading." };
  const receipts = new Map<string, ReturnType<typeof readGenerationReceipt>>();
  const unreadable = new Map<string, string>();
  const rows: ExecutionMemoryObservationRow[] = [];
  let excludedEvents = 0;
  let unreadableEvents = 0;
  for (const candidate of page.candidates) {
    if (unreadable.has(candidate.runId)) { unreadableEvents += 1; continue; }
    let receipt = receipts.get(candidate.runId);
    if (!receipt) {
      try { receipt = dependencies.readReceipt(candidate.runId); }
      catch (error) { unreadable.set(candidate.runId, error instanceof Error ? error.message : "Receipt could not be read."); unreadableEvents += 1; continue; }
      receipts.set(candidate.runId, receipt);
    }
    if (receipt.status !== "available") {
      unreadable.set(candidate.runId, receipt.message ?? receipt.unavailableReason ?? "Receipt unavailable.");
      unreadableEvents += 1; continue;
    }
    const event = receipt.history.find((entry) => entry.sequence === candidate.sequence && entry.eventKey === candidate.eventKey);
    const observation = receipt.memoryObservations?.find((value) => executionMemoryEventKey(value) === candidate.eventKey);
    const packageBound = receipt.history.some((entry) => entry.link === "workflow-package" && entry.state === "present"
      && entry.sequence <= page!.asOfSequence && entry.payload !== null && typeof entry.payload === "object"
      && !Array.isArray(entry.payload) && entry.payload.packageId === input.packageId);
    if (!event || !observation || event.sequence > page.asOfSequence || !packageBound
      || (observation.workload.source === "receipt-bindings" && observation.workload.packageId !== input.packageId)) {
      excludedEvents += 1;
      continue;
    }
    rows.push({ eventId: event.eventId, eventKey: event.eventKey, sequence: event.sequence, recordedAt: event.recordedAt,
      runId: candidate.runId, runStatus: receipt.run?.status ?? null, recordedFactsForRun: candidate.recordedFactsForRun, observation });
  }
  return {
    ...empty, status: "available", reason: null, groups: groupExecutionMemoryObservations(rows),
    scan: { limit, asOfSequence: page.asOfSequence, beforeSequence: input.beforeSequence ?? null,
      nextBeforeSequence: page.hasMore ? page.candidates.at(-1)?.sequence ?? null : null,
      candidateEvents: page.candidates.length, verifiedObservations: rows.length,
      distinctRunsRead: new Set(page.candidates.map((row) => row.runId)).size, excludedEvents, unreadableEvents,
      unreadableRuns: [...unreadable].map(([runId, reason]) => ({ runId, reason })) },
  };
}
