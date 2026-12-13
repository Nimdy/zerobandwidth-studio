/**
 * WHAT THE LOGS PAGE SHOWS, AND HOW IT FILTERS (2026-11-16). Client-safe and
 * pure: the page's words for levels and writers, the filter over the loaded
 * events, the counts beside each filter, and the header's "what failed
 * recently". Nothing here fetches; the page reads GET /api/logs and the trace
 * snapshot and hands their rows in.
 */
import {
  TRACE_NODES,
  canonicalTracePath,
  traceJobTitle,
  traceNowLinesForJobs,
  type TraceLevel,
  type TraceNowLine,
} from "@/lib/trace/topology";

export type LogLevel = TraceLevel;

/** One row of GET /api/logs `events`. */
export interface LogEvent {
  readonly ts: string;
  readonly project: string;
  readonly kind: string;
  readonly message: string;
  readonly level: string;
  readonly shotId?: string;
  readonly source?: "activity" | "trace";
  readonly jobId?: string | null;
  readonly promptId?: string | null;
  readonly segmentIndex?: number | null;
  readonly receiptPath?: string | null;
  readonly id?: string;
  readonly origin?: string;
  readonly label?: string;
  readonly projectId?: string | null;
  readonly path?: readonly string[];
  readonly detail?: Record<string, unknown>;
}

/** One row of GET /api/logs `jobs`. */
export interface LogJob {
  readonly id: string;
  readonly kind: string;
  readonly status: string;
  readonly stage: string | null;
  readonly attempts: number;
  readonly error: string | null;
  readonly project: string;
  readonly projectId: string | null;
  readonly shotId: string | null;
  readonly resourceType: string | null;
  readonly resourceId: string | null;
  readonly receiptPath: string | null;
  readonly createdAt: string;
  readonly seconds: number | null;
}

/** Most serious first: the order the filters are offered in. */
export const LOG_LEVELS: readonly { readonly id: LogLevel; readonly label: string; readonly one: string }[] = Object.freeze([
  { id: "error", label: "Errors", one: "Error" },
  { id: "warn", label: "Warnings", one: "Warning" },
  { id: "good", label: "Done", one: "Done" },
  { id: "info", label: "Info", one: "Info" },
]);

export function logLevelOf(level: string | null | undefined): LogLevel {
  return level === "error" || level === "warn" || level === "good" ? level : "info";
}

/** Who wrote an event: "activity" for a project's activity log, else the trace receipt's source. */
export function logOriginOf(event: Pick<LogEvent, "origin" | "source">): string {
  return event.origin?.trim() || (event.source === "trace" ? "trace" : "activity");
}

const ORIGIN_LABELS: Readonly<Record<string, string>> = Object.freeze({
  activity: "Project activity",
  ledger: "Job ledger",
  comfy: "ComfyUI",
  model: "Models and memory",
  planning: "Director planning",
  room: "Writers' room",
  director: "Director",
  "render-stage": "Render setup",
  export: "Export",
  "motion-polish": "Motion polish",
  "scene-builder": "Scene Builder",
  trace: "Trace bridge",
  transport: "ComfyUI connection",
  system: "System",
  lab: "R&D Lab",
});

export function logOriginLabel(origin: string): string {
  return ORIGIN_LABELS[origin] ?? origin.replace(/[-_.]+/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

export interface LogFilter {
  /** The levels shown; empty shows nothing, which the page says. */
  readonly levels: readonly LogLevel[];
  /** "all", or one writer (see logOriginOf). */
  readonly origin: string;
  readonly query: string;
}

/** Every word a person might search an event by: what it says, where, who wrote it, and its ids. */
function haystack(event: LogEvent): string {
  return [
    event.message, event.project, event.kind, event.label, logOriginLabel(logOriginOf(event)),
    event.jobId, event.promptId, event.shotId, event.projectId,
  ].filter(Boolean).join(" ").toLowerCase();
}

export function filterLogEvents(events: readonly LogEvent[], filter: LogFilter): LogEvent[] {
  const levels = new Set(filter.levels);
  const words = filter.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return events.filter((event) => {
    if (!levels.has(logLevelOf(event.level))) return false;
    if (filter.origin !== "all" && logOriginOf(event) !== filter.origin) return false;
    if (words.length === 0) return true;
    const text = haystack(event);
    return words.every((word) => text.includes(word));
  });
}

/** How many events of each level the other two filters leave, for the count beside each level. */
export function countLogLevels(events: readonly LogEvent[], filter: Omit<LogFilter, "levels">): Record<LogLevel, number> {
  const counts: Record<LogLevel, number> = { error: 0, warn: 0, good: 0, info: 0 };
  for (const event of filterLogEvents(events, { ...filter, levels: ["error", "warn", "good", "info"] })) counts[logLevelOf(event.level)] += 1;
  return counts;
}

/** The writers present in the loaded events, most frequent first. */
export function logOrigins(events: readonly LogEvent[]): { id: string; label: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const event of events) counts.set(logOriginOf(event), (counts.get(logOriginOf(event)) ?? 0) + 1);
  return [...counts].map(([id, count]) => ({ id, label: logOriginLabel(id), count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

/** "just now", "42s ago", "3 min ago", "2 h ago", "5 d ago"; "" for an unreadable time. */
export function relativeTime(ts: string, nowMs: number): string {
  const at = Date.parse(ts);
  if (!Number.isFinite(at)) return "";
  const s = Math.round((nowMs - at) / 1000);
  if (s < 10) return "just now";
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86_400)} d ago`;
}

/** The exact time in the reader's own clock, to the second. */
export function exactTime(ts: string): string {
  const at = new Date(ts);
  if (Number.isNaN(at.getTime())) return ts;
  return at.toLocaleString([], { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
}

export interface RecentFailures {
  readonly count: number;
  readonly latest: { readonly message: string; readonly ts: string } | null;
}

/** Errors in the event stream and failed jobs within the window (an hour by default). A failed job and its own error event count once. */
export function recentFailures(events: readonly LogEvent[], jobs: readonly LogJob[], nowMs: number, windowMs = 60 * 60 * 1000): RecentFailures {
  const since = nowMs - windowMs;
  const within = (ts: string) => { const at = Date.parse(ts); return Number.isFinite(at) && at >= since; };
  const errors = events.filter((event) => logLevelOf(event.level) === "error" && within(event.ts));
  const counted = new Set(errors.map((event) => event.jobId).filter((id): id is string => Boolean(id)));
  const failedJobs = jobs.filter((job) => job.status === "failed" && within(job.createdAt) && !counted.has(job.id));
  const failedById = new Map(jobs.filter((job) => job.status === "failed").map((job) => [job.id, job]));
  const plain = (job: LogJob) => `${traceJobTitle(job)}${job.project && !["trace", "unscoped", "library"].includes(job.project) ? ` for ${job.project}` : ""} failed${job.error ? `: ${job.error}` : ""}`;
  const latest = [
    /* An error the ledger's own job explains is said the way the job list says it ("Clip for Night Drive failed: …"). */
    ...errors.map((event) => { const job = event.jobId ? failedById.get(event.jobId) : undefined; return { message: job ? plain(job) : event.message, ts: event.ts }; }),
    ...failedJobs.map((job) => ({ message: plain(job), ts: job.createdAt })),
  ].sort((a, b) => (a.ts < b.ts ? 1 : -1))[0] ?? null;
  return { count: errors.length + failedJobs.length, latest };
}

/** The header's lines from the ledger rows alone, before the first trace snapshot arrives. */
export function nowLinesFromJobs(jobs: readonly LogJob[]): TraceNowLine[] {
  return traceNowLinesForJobs(jobs.map((job) => ({ id: job.id, kind: job.kind, stage: job.stage, resourceType: job.resourceType, status: job.status })));
}

const TITLES = new Map(TRACE_NODES.map((node) => [node.id, node.title]));

/** A recorded path in the parts' plain names ("Studio server → Job ledger → Worker lease"). */
export function logPathTitles(path: readonly string[] | undefined): string[] {
  return path ? canonicalTracePath(path).map((id) => TITLES.get(id) ?? id) : [];
}

export const JOB_STATUS_TONE: Readonly<Record<string, "good" | "danger" | "warm" | "accent" | "neutral">> = Object.freeze({
  succeeded: "good",
  failed: "danger",
  stopped: "warm",
  running: "accent",
  claimed: "accent",
  admitting: "neutral",
  queued: "neutral",
});

export function jobDuration(seconds: number | null): string | null {
  if (seconds == null) return null;
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
  return `${Math.floor(seconds / 3600)}h ${Math.round((seconds % 3600) / 60)}m`;
}
