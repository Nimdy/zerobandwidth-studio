/**
 * THE DATA VIEW'S STORAGE SECTION (P15-T06), as the page reads it: pure, browser-safe readings of GET
 * /api/riemann/storage and of POST /api/riemann/runs/[id]/cleanup. Nothing here fetches. Every number is the server's
 * own; a value it did not send is "not reported", never zero. Paths are the server's root-relative names
 * (`attempts/<attemptId>/output.zre`), never a host path.
 */
import { isCount, isSha256, isUuid } from "@/lib/riemann/contracts";

export interface StorageKindRow { readonly kind: string; readonly owner: string; readonly records: number; readonly objects: number; readonly byteLength: string }
export interface StorageFile { readonly path: string; readonly kind: "partial-output" | "staging"; readonly byteLength: string }
export interface StorageRetainedRun {
  readonly runId: string;
  readonly attemptId: string;
  readonly operation: string;
  readonly state: string;
  readonly reasonCode: string | null;
  readonly settledAt: string | null;
  readonly files: StorageFile[];
  readonly byteLength: string;
  readonly cleanups: number;
}
export interface StorageView {
  readonly measuredAt: string | null;
  readonly filesystem: { readonly availableBytes: string; readonly totalBytes: string } | null;
  readonly byKind: StorageKindRow[];
  readonly onDisk: { readonly objects: number; readonly byteLength: string } | null;
  readonly unrecorded: { readonly objects: number; readonly byteLength: string } | null;
  readonly uploads: { readonly stagingFiles: number; readonly byteLength: string } | null;
  readonly attempts: { readonly directories: number; readonly byteLength: string; readonly activeRuns: number; readonly withoutRecord: number } | null;
  readonly retained: StorageRetainedRun[];
  readonly retainedRuns: number;
  readonly retainedFiles: number;
  readonly retainedBytes: string | null;
  readonly truncated: boolean;
  readonly policy: string | null;
}

const obj = (value: unknown): Record<string, unknown> | null => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null);
const int = (value: unknown): number => (Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : 0);
const count = (value: unknown): string | null => (isCount(value) ? value : null);
const PATH = /^(?:attempts|artifacts|inputs)\/[A-Za-z0-9._/-]{1,200}$/;

function file(value: unknown): StorageFile | null {
  const f = obj(value);
  if (!f || typeof f.path !== "string" || !PATH.test(f.path) || f.path.includes("..") || !isCount(f.byteLength)) return null;
  if (f.kind !== "partial-output" && f.kind !== "staging") return null;
  return { path: f.path, kind: f.kind, byteLength: f.byteLength };
}

/** Reads `{storage}` (or a bare report); null when the body is not a riemann-storage-report/v1. */
export function parseStorageReport(body: unknown): StorageView | null {
  const outer = obj(body);
  const s = obj(outer?.storage) ?? outer;
  if (!s || s.schema !== "riemann-storage-report/v1") return null;
  const artifacts = obj(s.artifacts);
  const fsys = obj(s.filesystem);
  const pair = (v: unknown) => { const o = obj(v); const b = count(o?.byteLength); return o && b ? { objects: int(o.objects), byteLength: b } : null; };
  const uploads = obj(s.uploads);
  const attempts = obj(s.attempts);
  const retained = obj(s.retained);
  const runs = (Array.isArray(retained?.attempts) ? retained.attempts : []).flatMap((value): StorageRetainedRun[] => {
    const r = obj(value);
    if (!r || !isUuid(r.runId) || !isUuid(r.attemptId) || !isCount(r.byteLength)) return [];
    const files = (Array.isArray(r.files) ? r.files : []).map(file).filter((f): f is StorageFile => f !== null);
    if (files.length === 0) return [];
    return [{
      runId: r.runId, attemptId: r.attemptId, operation: typeof r.operation === "string" ? r.operation : "run", state: typeof r.state === "string" ? r.state : "settled",
      reasonCode: typeof r.reasonCode === "string" ? r.reasonCode : null, settledAt: typeof r.settledAt === "string" ? r.settledAt : null,
      files, byteLength: r.byteLength, cleanups: int(r.cleanups),
    }];
  });
  return {
    measuredAt: typeof s.measuredAt === "string" ? s.measuredAt : null,
    filesystem: fsys && isCount(fsys.availableBytes) && isCount(fsys.totalBytes) ? { availableBytes: fsys.availableBytes, totalBytes: fsys.totalBytes } : null,
    byKind: (Array.isArray(artifacts?.byKind) ? artifacts.byKind : []).flatMap((value): StorageKindRow[] => {
      const k = obj(value);
      return k && typeof k.kind === "string" && typeof k.owner === "string" && isCount(k.byteLength)
        ? [{ kind: k.kind, owner: k.owner, records: int(k.records), objects: int(k.objects), byteLength: k.byteLength }] : [];
    }),
    onDisk: pair(artifacts?.onDisk),
    unrecorded: pair(artifacts?.unrecorded),
    uploads: uploads && isCount(uploads.byteLength) ? { stagingFiles: int(uploads.stagingFiles), byteLength: uploads.byteLength } : null,
    attempts: attempts && isCount(attempts.byteLength) ? { directories: int(attempts.directories), byteLength: attempts.byteLength, activeRuns: int(attempts.activeRuns), withoutRecord: int(attempts.withoutRecord) } : null,
    retained: runs,
    retainedRuns: int(retained?.runs),
    retainedFiles: int(retained?.files),
    retainedBytes: count(retained?.byteLength),
    truncated: retained?.truncated === true,
    policy: typeof s.policy === "string" ? s.policy : null,
  };
}

export interface CleanupEntryView { readonly path: string; readonly kind: string; readonly byteLength: string; readonly sha256: string | null; readonly reason: string | null }
export interface CleanupView {
  readonly runId: string;
  readonly removed: CleanupEntryView[];
  readonly kept: CleanupEntryView[];
  readonly removedBytes: string;
  readonly recordId: string | null;
}

function entry(value: unknown): CleanupEntryView | null {
  const e = obj(value);
  if (!e || typeof e.path !== "string" || !PATH.test(e.path) || !isCount(e.byteLength)) return null;
  return { path: e.path, kind: typeof e.kind === "string" ? e.kind : "file", byteLength: e.byteLength, sha256: isSha256(e.sha256) ? e.sha256 : null, reason: typeof e.reason === "string" ? e.reason : null };
}

/** Reads `{cleanup}`; null when it is not a cleanup result. A removed entry without its SHA-256 is not accepted. */
export function parseCleanup(body: unknown): CleanupView | null {
  const c = obj(obj(body)?.cleanup);
  if (!c || !isUuid(c.runId) || !Array.isArray(c.removed) || !Array.isArray(c.kept) || !isCount(c.removedBytes)) return null;
  const removed = c.removed.map(entry);
  if (removed.some((e) => e === null || e.sha256 === null)) return null;
  const record = obj(c.record);
  return {
    runId: c.runId, removed: removed as CleanupEntryView[], kept: c.kept.map(entry).filter((e): e is CleanupEntryView => e !== null),
    removedBytes: c.removedBytes, recordId: record && isUuid(record.cleanupId) ? record.cleanupId : null,
  };
}

/** Words for a kept name's reason. */
export function keptReasonWords(reason: string | null): string {
  switch (reason) {
    case "hard_linked": return "kept: another link shares these bytes (it may be a published object)";
    case "not_regular_file": return "kept: not a regular file";
    case "changed_while_read": return "kept: it changed while it was read";
    case "unlink_failed": return "kept: the file system refused the removal";
    default: return reason ? `kept: ${reason}` : "kept";
  }
}
