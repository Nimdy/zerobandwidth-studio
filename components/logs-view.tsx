"use client";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { GlassBox, type GlassBoxSnapshot } from "@/components/glass-box";
import { Badge, Button, CONTROL_SURFACE, Heading, PANEL_1, PageHeader, Panel, SectionLabel, Select, WELL, chipClass } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";
import { traceJobTitle, traceNowSentence, type TraceNowLine } from "@/lib/trace/topology";
import {
  JOB_STATUS_TONE,
  LOG_LEVELS,
  countLogLevels,
  exactTime,
  filterLogEvents,
  jobDuration,
  logLevelOf,
  logOriginLabel,
  logOriginOf,
  logOrigins,
  logPathTitles,
  nowLinesFromJobs,
  recentFailures,
  relativeTime,
  type LogEvent,
  type LogJob,
  type LogLevel,
} from "@/lib/trace/log-view-model";

/**
 * LOGS: THE STUDIO'S GLASS BOX (overhauled 2026-11-16). One page a newcomer can
 * read and an expert can diagnose from:
 *
 *  - the header says, in plain words, what is happening now and whether
 *    anything failed in the last hour (one press shows only the errors);
 *  - the pipeline map (components/glass-box.tsx) is the hero;
 *  - the event stream filters by level, by who wrote it and by any word or id,
 *    pauses, follows the newest while you are at the top, and opens each row to
 *    its exact time, ids, path and recorded detail;
 *  - the job ledger, the ComfyUI log and the store's write audit sit beside it.
 *
 * READ-ONLY (tests/logs-read-only.test.mjs): it polls GET /api/logs every four
 * seconds while live, and the map reads the trace. Nothing here writes.
 */

interface LogsPayload {
  events: LogEvent[];
  jobs: LogJob[];
  comfy: string[];
  writes: string[];
  trace?: unknown[];
}

const ALL_LEVELS: readonly LogLevel[] = LOG_LEVELS.map((level) => level.id);
const LEVEL_DOT: Record<LogLevel, string> = { error: "bg-danger", warn: "bg-warm", good: "bg-good", info: "bg-accent/70" };
const LEVEL_TEXT: Record<LogLevel, string> = { error: "text-danger", warn: "text-warm", good: "text-good", info: "text-accent" };
const NOW_DOT: Record<TraceNowLine["tone"], string> = { accent: "bg-accent", warm: "bg-warm", good: "bg-good", danger: "bg-danger" };
const SHOWN_AT_ONCE = 200;

function CorrelationIdentity({ jobId, promptId, receiptPath }: { jobId: string | null | undefined; promptId: string | null | undefined; receiptPath: string | null | undefined }) {
  if (!jobId && !promptId) return null;
  return (
    <span className="flex min-w-0 flex-wrap gap-x-3 gap-y-0.5 font-mono text-2xs">
      {jobId && receiptPath ? (
        <Link href={receiptPath} prefetch={false} className="focusable break-all text-accent underline decoration-accent/40 underline-offset-2" title="Open the immutable Generation Receipt for this exact durable Run">
          Run {jobId}
        </Link>
      ) : jobId ? (
        <span className="break-all text-muted" title="No immutable receipt is recorded for this durable job">job {jobId}</span>
      ) : null}
      {promptId && promptId !== jobId && <span className="break-all text-muted">ComfyUI prompt {promptId}</span>}
    </span>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0 break-words text-fg">{children}</dd>
    </>
  );
}

/** A trace receipt with no owner says "trace" or "unscoped" where a project would be; that is not a project. */
const hasProject = (event: LogEvent) => Boolean(event.projectId) || (!["trace", "unscoped", ""].includes(event.project) && event.project !== event.jobId);

function EventDetail({ event }: { event: LogEvent }) {
  const level = logLevelOf(event.level);
  const path = logPathTitles(event.path);
  return (
    <div className="space-y-2 pb-3 pl-6 pr-3 sm:pl-8">
      <dl className="grid grid-cols-[7rem_minmax(0,1fr)] gap-x-3 gap-y-1 text-meta">
        <Fact label="When">{exactTime(event.ts)} <span className="font-mono text-2xs text-muted">{event.ts}</span></Fact>
        <Fact label="Level"><span className={LEVEL_TEXT[level]}>{LOG_LEVELS.find((entry) => entry.id === level)?.one}</span></Fact>
        <Fact label="Written by">{logOriginLabel(logOriginOf(event))}{event.label ? <span className="ml-2 font-mono text-2xs text-muted">{event.label}</span> : null}</Fact>
        {event.kind && <Fact label="Area">{event.kind}</Fact>}
        {hasProject(event) && (
          <Fact label="Project">
            {event.projectId && event.projectId !== "__library__"
              ? <Link href={`/projects/${encodeURIComponent(event.projectId)}`} prefetch={false} className="focusable text-accent underline underline-offset-2">{event.project}</Link>
              : event.project}
          </Fact>
        )}
        {event.shotId && <Fact label="Shot"><span className="font-mono text-2xs">{event.shotId}</span></Fact>}
        {(event.jobId || event.promptId) && <Fact label="Ids"><CorrelationIdentity jobId={event.jobId} promptId={event.promptId} receiptPath={event.receiptPath} /></Fact>}
        {event.segmentIndex != null && <Fact label="Segment">{event.segmentIndex + 1}</Fact>}
        {path.length > 1 && <Fact label="Travelled">{path.join(" → ")}</Fact>}
      </dl>
      {event.detail && (
        <div>
          <SectionLabel>Recorded detail</SectionLabel>
          <pre className={cn(WELL, "mt-1 max-h-64 overflow-auto whitespace-pre-wrap break-words p-2 font-mono text-2xs text-fg/90")}>{JSON.stringify(event.detail, null, 2)}</pre>
        </div>
      )}
    </div>
  );
}

export function LogsView({ initial }: { initial: LogsPayload }) {
  const [data, setData] = useState<LogsPayload>(initial);
  const [live, setLive] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [levels, setLevels] = useState<readonly LogLevel[]>(ALL_LEVELS);
  const [origin, setOrigin] = useState("all");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [trace, setTrace] = useState<GlassBoxSnapshot | null>(null);
  const comfyRef = useRef<HTMLDivElement>(null);
  // Follow the tail only while the user is already at (or near) the bottom.
  const comfyStickRef = useRef(true);
  const eventsRef = useRef<HTMLOListElement>(null);
  // The newest events arrive at the top: follow them only while the reader is at the top.
  const followRef = useRef(true);

  useEffect(() => {
    if (!live) return;
    let alive = true;
    const tick = async () => {
      try {
        const response = await fetch("/api/logs", { cache: "no-store" });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const next = (await response.json()) as LogsPayload;
        if (alive) {
          setData(next);
          setError(null);
          setUpdatedAt(Date.now());
          setNowMs(Date.now());
        }
      } catch (cause) {
        if (alive) setError(`Logs could not refresh, so the page shows the last events it read. ${cause instanceof Error ? cause.message : "Connection failed."}`);
      }
    };
    void tick();
    const timer = setInterval(tick, 4000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [live]);

  useEffect(() => {
    const el = comfyRef.current;
    if (el && comfyStickRef.current) el.scrollTop = el.scrollHeight;
  }, [data.comfy]);

  useEffect(() => {
    const el = eventsRef.current;
    if (el && followRef.current) el.scrollTop = 0;
  }, [data.events]);

  const events = data.events ?? [];
  const jobs = data.jobs ?? [];
  const shown = useMemo(() => filterLogEvents(events, { levels, origin, query }), [events, levels, origin, query]);
  const counts = useMemo(() => countLogLevels(events, { origin, query }), [events, origin, query]);
  const origins = useMemo(() => logOrigins(events), [events]);
  const failures = recentFailures(events, jobs, nowMs);
  const nowLines = trace?.now ?? nowLinesFromJobs(jobs);
  const visible = showAll ? shown : shown.slice(0, SHOWN_AT_ONCE);
  /* A row's key outlives a refresh, so an opened row stays open as newer events arrive above it. A trace
     receipt has its own id; an activity line is keyed by its time and words (and which repeat it is). */
  const seenKeys = new Map<string, number>();
  const keyOf = (event: LogEvent) => {
    if (event.id) return event.id;
    const base = `${event.ts}|${event.project}|${event.message}`;
    const n = seenKeys.get(base) ?? 0;
    seenKeys.set(base, n + 1);
    return n ? `${base}|${n}` : base;
  };
  const filtered = levels.length !== ALL_LEVELS.length || origin !== "all" || query.trim() !== "";

  const toggleLevel = (id: LogLevel) => setLevels((current) => (current.includes(id) ? current.filter((level) => level !== id) : ALL_LEVELS.filter((level) => level === id || current.includes(level))));
  const clearFilters = () => { setLevels(ALL_LEVELS); setOrigin("all"); setQuery(""); };
  const showErrors = () => {
    setLevels(["error"]);
    setOrigin("all");
    setQuery("");
    if (typeof document !== "undefined") document.getElementById("log-events")?.scrollIntoView?.({ behavior: "smooth", block: "start" });
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Logs"
        blurb="What the studio is doing right now, and everything it did recently. Nothing on this page changes anything."
        actions={
          <>
            <span className={cn("inline-flex items-center gap-2 text-meta", live ? "text-good" : "text-muted")}>
              <span aria-hidden className={cn("size-2 rounded-full", live ? "bg-good motion-safe:animate-pulse" : "bg-line-strong")} />
              {live ? (updatedAt ? `Live · updated ${relativeTime(new Date(updatedAt).toISOString(), nowMs)}` : "Live") : "Paused"}
            </span>
            <Button size="sm" variant={live ? "subtle" : "primary"} aria-pressed={!live} onClick={() => setLive((value) => !value)}>
              {live ? "Pause updates" : "Resume updates"}
            </Button>
          </>
        }
      />

      {error && <p role="alert" className="text-sm text-warm">{error}</p>}

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Panel as="section" aria-labelledby="logs-now" className="min-w-0 p-4">
          <SectionLabel as="h2" id="logs-now">Right now</SectionLabel>
          <p className="mt-1 text-lg font-semibold tracking-tight text-fg" data-logs-now="">{traceNowSentence(nowLines)}</p>
          {nowLines.length > 1 && (
            <ul className="mt-2 space-y-1" aria-label="Also happening">
              {nowLines.slice(1).map((line) => (
                <li key={line.id} className="flex items-center gap-2 text-meta text-fg/90">
                  <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", NOW_DOT[line.tone])} />
                  {line.text}
                </li>
              ))}
            </ul>
          )}
          {nowLines.length === 0 && <p className="mt-1 text-meta text-muted">Nothing is rendering, training or planning. The map below still shows every part and its state.</p>}
        </Panel>
        <Panel as="section" aria-labelledby="logs-failures" tone={failures.count ? "danger" : "good"} className="min-w-0 p-4">
          <SectionLabel as="h2" id="logs-failures">Last hour</SectionLabel>
          {failures.count ? (
            <>
              <p className="mt-1 text-lg font-semibold tracking-tight text-danger" data-logs-failures={failures.count}>{failures.count === 1 ? "1 thing failed" : `${failures.count} things failed`}</p>
              {failures.latest && <p className="mt-1 line-clamp-2 text-meta text-fg/90" title={failures.latest.message}>{`Latest, ${relativeTime(failures.latest.ts, nowMs)}: ${failures.latest.message}`}</p>}
              <Button size="sm" variant="danger" className="mt-2" onClick={showErrors}>Show only errors</Button>
            </>
          ) : (
            <p className="mt-1 text-lg font-semibold tracking-tight text-good" data-logs-failures="0">Nothing failed</p>
          )}
        </Panel>
      </div>

      <GlassBox onSnapshot={setTrace} />

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Panel as="section" id="log-events" aria-labelledby="log-events-heading" className="flex min-w-0 scroll-mt-24 flex-col xl:min-h-[36rem]">
          <div className="space-y-3 border-b border-line px-4 py-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <Heading id="log-events-heading">Events</Heading>
              <p className="text-meta text-muted tabular-nums" aria-live="polite">
                {filtered ? `${shown.length.toLocaleString("en-US")} of ${events.length.toLocaleString("en-US")} match` : `${events.length.toLocaleString("en-US")} recent events, newest first`}
              </p>
            </div>
            <input
              type="search"
              aria-label="Search events"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search words, a project, a Run or prompt id…"
              className={cn(CONTROL_SURFACE, "focusable h-9 w-full px-3 text-sm text-fg placeholder:text-muted/70 hover:border-line-strong")}
            />
            <div className="flex flex-wrap items-center gap-2">
              <div role="group" aria-label="Show levels" className="flex flex-wrap gap-1.5">
                {LOG_LEVELS.map((level) => {
                  const on = levels.includes(level.id);
                  return (
                    <button key={level.id} type="button" aria-pressed={on} onClick={() => toggleLevel(level.id)} className={chipClass(on, "sm")}>
                      <span aria-hidden className={cn("size-2 rounded-full", LEVEL_DOT[level.id], !on && "opacity-40")} />
                      {level.label}
                      <span className="tabular-nums text-muted">{counts[level.id]}</span>
                    </button>
                  );
                })}
              </div>
              <Select aria-label="Who wrote it" size="sm" inline value={origin} onChange={(e) => setOrigin(e.target.value)} className="min-w-44 max-w-full">
                <option value="all">Everyone ({events.length})</option>
                {origins.map((entry) => <option key={entry.id} value={entry.id}>{entry.label} ({entry.count})</option>)}
              </Select>
              {filtered && <Button size="sm" variant="ghost" onClick={clearFilters}>Clear filters</Button>}
              {!live && <Badge tone="warm">Paused: new events wait until you resume</Badge>}
            </div>
          </div>
          {/* THE STREAM FILLS ITS COLUMN (owner, 2026-11-16: "it gets cut off halfway"). A fixed 40rem list left the
              panel half empty beside a taller right column. From xl the list is laid over the space under the panel's
              header, so the right column sets the height and the stream scrolls inside all of it; below xl it is as tall
              as the window allows between the header and the radio transport. */}
          <div className="relative min-h-0 flex-1">
          <ol
            ref={eventsRef}
            onScroll={(event) => { followRef.current = event.currentTarget.scrollTop < 40; }}
            aria-label="Events, newest first"
            className="max-h-[calc(100dvh_-_var(--header-h,4rem)_-_var(--transport-h,3.5rem)_-_6rem)] min-h-[20rem] divide-y divide-line/50 overflow-y-auto xl:absolute xl:inset-0 xl:max-h-none xl:min-h-0"
          >
            {visible.map((event) => {
              const key = keyOf(event);
              const level = logLevelOf(event.level);
              const isOpen = open === key;
              return (
                <li key={key} className={cn(level === "error" && "bg-danger/5", isOpen && "bg-panel-2/40")}>
                  <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : key)} className="focusable grid w-full grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 px-3 py-2 text-left hover:bg-panel-2/40 sm:px-4">
                    <span aria-hidden className={cn("mt-1.5 size-2 rounded-full", LEVEL_DOT[level])} />
                    <span className="min-w-0">
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-meta text-muted">
                        <span className="sr-only">{LOG_LEVELS.find((entry) => entry.id === level)?.one}: </span>
                        <time dateTime={event.ts} title={exactTime(event.ts)} className="tabular-nums">{relativeTime(event.ts, nowMs) || exactTime(event.ts)}</time>
                        <span aria-hidden>·</span>
                        <span>{logOriginLabel(logOriginOf(event))}</span>
                        {hasProject(event) && <><span aria-hidden>·</span><span className="max-w-[16rem] truncate">{event.project}</span></>}
                        {event.segmentIndex != null && <span className="rounded bg-panel-2 px-1.5 text-2xs">segment {event.segmentIndex + 1}</span>}
                        {event.receiptPath && <span className="rounded bg-accent/10 px-1.5 text-2xs text-accent">receipt</span>}
                      </span>
                      <span className={cn("mt-0.5 block text-sm leading-snug", level === "error" ? "font-medium text-danger" : "text-fg", !isOpen && "line-clamp-2")}>{event.message || event.label}</span>
                    </span>
                  </button>
                  {isOpen && <EventDetail event={event} />}
                </li>
              );
            })}
            {shown.length === 0 && (
              <li className="px-4 py-6 text-sm text-muted">
                {events.length === 0 ? "No events yet. They appear here as the studio works." : levels.length === 0 ? "Every level is switched off, so nothing is shown." : "No events match these filters."}
                {filtered && events.length > 0 && <Button size="xs" variant="ghost" className="ml-2" onClick={clearFilters}>Clear filters</Button>}
              </li>
            )}
          </ol>
          </div>
          {shown.length > visible.length && (
            <div className="border-t border-line px-4 py-2 text-meta text-muted">
              Showing the newest {visible.length} of {shown.length}.{" "}
              <Button size="xs" variant="ghost" onClick={() => setShowAll(true)}>Show all {shown.length}</Button>
            </div>
          )}
        </Panel>

        <div className="min-w-0 space-y-4">
          <Panel as="section" aria-labelledby="log-jobs-heading" className="min-w-0">
            <div className="border-b border-line px-4 py-3">
              <Heading id="log-jobs-heading">Jobs</Heading>
              <p className="mt-0.5 text-meta text-muted">The job ledger, newest first: what ran, how long it took and how it ended.</p>
            </div>
            <ul className="max-h-[26rem] divide-y divide-line/50 overflow-y-auto">
              {jobs.length === 0 && <li className="px-4 py-4 text-sm text-muted">No jobs on the ledger yet.</li>}
              {jobs.map((job) => (
                <li key={job.id} className={cn("px-4 py-2", job.status === "failed" && "bg-danger/5")}>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <Badge tone={JOB_STATUS_TONE[job.status] ?? "neutral"}>{job.status}</Badge>
                    <span className="text-sm font-medium text-fg">{traceJobTitle(job)}</span>
                    <span className="max-w-[14rem] truncate text-meta text-muted">{job.project}</span>
                    <span className="ml-auto flex items-center gap-2 text-meta tabular-nums text-muted">
                      {jobDuration(job.seconds) && <span title="How long it ran">{jobDuration(job.seconds)}</span>}
                      {job.attempts > 1 && <span className="text-warm" title="Attempts">try {job.attempts}</span>}
                      <time dateTime={job.createdAt} title={exactTime(job.createdAt)}>{relativeTime(job.createdAt, nowMs)}</time>
                    </span>
                  </div>
                  {job.error && <p className="mt-1 break-words text-meta text-danger">{job.error}</p>}
                  <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5">
                    <CorrelationIdentity jobId={job.id} promptId={null} receiptPath={job.receiptPath} />
                    {job.resourceType && <span className="break-all font-mono text-2xs text-muted">{`${job.resourceType}:${job.resourceId ?? "unrecorded"}`}</span>}
                    {job.shotId && <span className="break-all font-mono text-2xs text-muted">{`shot ${job.shotId}`}</span>}
                  </div>
                </li>
              ))}
            </ul>
          </Panel>

          <Panel as="section" aria-labelledby="log-comfy-heading" className="min-w-0">
            <div className="border-b border-line px-4 py-3">
              <Heading id="log-comfy-heading">ComfyUI log</Heading>
              <p className="mt-0.5 text-meta text-muted">The render engine’s own words, newest at the bottom. Lines with an error are red.</p>
            </div>
            <div
              ref={comfyRef}
              onScroll={(e) => {
                const el = e.currentTarget;
                comfyStickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 40;
              }}
              tabIndex={0}
              role="region"
              aria-label="ComfyUI log lines"
              className="focusable max-h-64 overflow-auto bg-bg/60 px-4 py-2 font-mono text-2xs leading-relaxed"
            >
              {(data.comfy ?? []).length === 0 && <p className="text-muted">ComfyUI’s log is empty or not readable from here.</p>}
              {(data.comfy ?? []).map((lineText, i) => (
                <div key={i} className={/error|traceback|failed/i.test(lineText) ? "text-danger" : "text-muted"}>{lineText}</div>
              ))}
            </div>
          </Panel>

          <details className={cn(PANEL_1, "group min-w-0")}>
            <summary className="focusable flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 [&::-webkit-details-marker]:hidden">
              <span>
                <span className="block text-sm font-semibold text-fg">Store write audit</span>
                <span className="block text-meta text-muted">The last {(data.writes ?? []).length} writes to the project store, for diagnosing a change you did not expect.</span>
              </span>
              <span aria-hidden className="text-muted transition-transform group-open:rotate-180">▾</span>
            </summary>
            <div className="max-h-48 overflow-auto border-t border-line px-4 py-2 font-mono text-2xs text-muted">
              {(data.writes ?? []).length === 0 && <p>No writes recorded.</p>}
              {(data.writes ?? []).slice().reverse().map((lineText, i) => <div key={i} className="break-all">{lineText}</div>)}
            </div>
          </details>
        </div>
      </div>
    </div>
  );
}
