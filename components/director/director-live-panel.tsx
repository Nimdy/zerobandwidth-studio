"use client";

import { useEffect, useRef, useState } from "react";
import { Badge, Button, PanelTitle, Spinner } from "@/components/ui/primitives";
import { Modal } from "@/components/ui/overlay";
import { DirectorReadDisclosure } from "@/components/director-chat";
import { AnswerForming, ThinkingSteps, ThinkingToggle, ThoughtStream, useThinkingOpen } from "@/components/director/director-thinking";
import { usePlanningExecution } from "@/components/director/use-planning-execution";
import { DirectorAtWork, type DirectorAtWorkView } from "@/components/director/director-at-work";
import { directorAvatarForPass, directorCharsPerSecond } from "@/lib/director/director-avatar-state";
import { FILM_STAGE_WORDS } from "@/lib/director/film-next-step";
import { readLookProgress, readProvisionalLook } from "@/components/workspace/use-look-live";
import { usePlanningTable, type PlanningTableReading } from "@/components/director/use-planning-table";
import {
  fetchPlanningStage,
  getDirectorRead,
  stopPlanningJob,
  type DirectorReadCall,
  type PlanningExecutionProgress,
  type PlanningExecutionTraceReceipt,
  type PlanningJobView,
  type PlanningStageRow,
  type PlanningVersionView,
} from "@/lib/api-client";
import { planningTimeline, type PlanningTimelineRow } from "@/lib/director/thinking-timeline";
import { directorFixLoopRoundWords, type DirectorFixLoopReading } from "@/lib/director/fix-loop";
import { directorPlanningPlansPiece, planningCardStageOf, planningStageName } from "@/lib/projects/planning/planning-card-model";
import type { ArtistStage } from "@/lib/projects/artist-workspace-stage";
import type { Project } from "@/lib/projects/types";

const PHASE_WORDS: Record<PlanningExecutionProgress["phase"], string> = {
  preparing: "Preparing inputs", reading: "Reading inputs", thinking: "Thinking", writing: "Writing a draft",
  validating: "Checking the draft", retrying: "Revising the draft", settling: "Saving the draft",
  complete: "Draft ready", failed: "Failed", cancelled: "Stopped",
};

const count = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/** Historical/malformed trace rows cannot masquerade as this job's current activity. */
export function readPlanningExecutionProgress(receipt: PlanningExecutionTraceReceipt, job: PlanningJobView): PlanningExecutionProgress | null {
  const value = receipt.meta;
  if (value.version !== 1 || value.provisional !== true || value.stage !== job.stage || value.key !== job.key
    || typeof value.phase !== "string" || !Object.hasOwn(PHASE_WORDS, value.phase)
    || typeof value.updatedAt !== "string" || !Number.isFinite(Date.parse(value.updatedAt))
    || typeof value.answerPreview !== "string" || value.answerPreview.length > 6_000 || typeof value.answerPreviewTruncated !== "boolean"
    || typeof value.repair !== "boolean" || !(value.model === null || typeof value.model === "string")
    || !(value.roomPassId === null || typeof value.roomPassId === "string")
    || ![value.calls, value.retakes, value.answerPieces, value.thinkingPieces, value.answerChars].every(count)
    || ![value.page, value.pageCount, value.callIndex, value.attempt].every(entry => entry === null || count(entry))) return null;
  if (value.jobAttempt !== undefined && (!count(value.jobAttempt) || (value.jobAttempt as number) < 1)) return null;
  for (const name of ["validationError", "retryReason"] as const) {
    if (value[name] !== undefined && value[name] !== null && typeof value[name] !== "string") return null;
  }
  /* The live thoughts: the newest window only, never more than the stage kit publishes. */
  if (value.thinkingPreview !== undefined && (typeof value.thinkingPreview !== "string" || value.thinkingPreview.length > 4_000)) return null;
  if (value.thinkingChars !== undefined && !count(value.thinkingChars)) return null;
  if (value.maxAttempts !== undefined && !count(value.maxAttempts)) return null;
  if (value.provisionalPitches !== undefined && !Array.isArray(value.provisionalPitches)) return null;
  if (value.findings !== undefined) {
    if (!value.findings || typeof value.findings !== "object") return null;
    const findings = value.findings as Record<string, unknown>;
    if (![findings.block, findings.gate, findings.report].every(count)) return null;
  }
  return value as unknown as PlanningExecutionProgress;
}

/** How many of one execution's rows the step timeline keeps in this page: well past a ten-minute pass at one row per two seconds. */
const TIMELINE_ROWS_KEPT = 1_500;

/** What the step timeline needs from a row: its phase, counts and closed looks' letters and titles, never its answer or thoughts. */
function timelineRow(receipt: PlanningExecutionTraceReceipt, progress: PlanningExecutionProgress): PlanningTimelineRow {
  return { ts: receipt.ts, progress: { ...progress, answerPreview: "", thinkingPreview: "",
    ...(progress.provisionalPitches ? { provisionalPitches: progress.provisionalPitches.map(pitch => ({ ...pitch, logline: "", palette: [], places: [], keyFrameTitles: [] })) } : {}) } };
}

/** One existing durable job, active first; a completed pass remains visible for review. */
export function latestPlanningJob(stages: readonly PlanningStageRow[] | null): PlanningJobView | null {
  const jobs = (stages ?? []).flatMap(stage => stage.keys.flatMap(key => key.jobs));
  const newest = (rows: readonly PlanningJobView[]) => [...rows].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0] ?? null;
  return newest(jobs.filter(job => job.status === "running")) ?? newest(jobs.filter(job => job.status === "queued")) ?? newest(jobs);
}

function elapsed(from: string, now: number): string {
  const seconds = Math.max(0, Math.floor((now - Date.parse(from)) / 1_000));
  if (!Number.isFinite(seconds)) return "unknown";
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

const counted = (value: number, noun: string, plural = `${noun}s`) => `${value} ${value === 1 ? noun : plural}`;

/** A view of the existing planner, never an admission, acceptance or execution owner. */
export function DirectorLivePanel({ project, planningTable, onNavigate, onProgress, variant = "panel", compact = false, bare = false, fixLoop = null }: {
  project: Project;
  /** A Fix press still fixing (the conversation's `state.fixLoop`): its round is said on the live block while that round's pass works. */
  fixLoop?: DirectorFixLoopReading | null;
  /**
   * "panel": the planner's strip (its one line, Stop, Details and the thinking one press away) with the live block under it
   * while a pass works. "block": the live block alone, with its own Stop and Details, for the step card and the Now strip
   * (owner, 2026-12-06: the glass box is standard wherever the artist waits on the Director). Both read the same record.
   */
  variant?: "panel" | "block";
  /** The live block's narrow variant. */
  compact?: boolean;
  /** The block without its own Stop and Details, where its host already has them (the Now strip). */
  bare?: boolean;
  planningTable?: PlanningTableReading;
  onNavigate?: (stage: ArtistStage) => void;
  /** Where the looks being written are, in a few words, for the Director's Now strip; null when the pass does not say. */
  onProgress?: (words: string | null) => void;
}) {
  const ownTable = usePlanningTable(project.id, directorPlanningPlansPiece(project) && !planningTable, "");
  const table = planningTable ?? ownTable;
  const job = latestPlanningJob(table.stages);
  const live = usePlanningExecution(project.id, job);
  const scope = JSON.stringify([project.id, job?.id ?? null]);
  const currentScope = useRef(scope); currentScope.current = scope;
  const mounted = useRef(true);
  const stopFlight = useRef<string | null>(null);
  const [stopState, setStopState] = useState<{ scope: string; pending: boolean; requested: boolean; error: string | null } | null>(null);
  const [final, setFinal] = useState<{ scope: string; artifact: PlanningVersionView; calls: readonly DirectorReadCall[] } | null>(null);
  const [now, setNow] = useState<number | null>(null);
  const [detailsScope, setDetailsScope] = useState<string | null>(null);
  const [thinkingOpen, toggleThinking] = useThinkingOpen();
  /*
   * The steps need every row of this execution, and a trace read carries only the newest rows (160 per snapshot,
   * about five minutes of a pass at one row per two seconds). Rows seen in this page are kept here, per job and
   * recovery attempt, slimmed to what the steps read; a new scope starts empty, so nothing crosses a navigation.
   */
  const seenRows = useRef<{ scope: string; rows: Map<string, PlanningTimelineRow> }>({ scope: "", rows: new Map() });
  const active = job?.status === "queued" || job?.status === "running";
  const looks = active && job!.stage === "film-look" && live.receipts.length ? readLookProgress(live.receipts, job!) : null, written = looks ? readProvisionalLook(live.receipts, job!).pitches?.length ?? 0 : 0;
  const progressWords = !looks ? null : looks.again ? `Writing them again${written ? `, ${written} of 3 done` : ""}` : looks.stage === "checking" ? "Checking them" : `${written} of 3 written`;
  useEffect(() => { onProgress?.(progressWords); }, [progressWords, onProgress]);

  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  useEffect(() => {
    setNow(Date.now());
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [scope, active]);

  useEffect(() => {
    if (!job?.artifactId || job.status !== "done") return;
    let alive = true;
    void fetchPlanningStage(project.id, job.stage, job.key).then(async result => {
      const artifact = result.versions.find(version => version.id === job.artifactId);
      if (!artifact || !alive || currentScope.current !== scope) return;
      const calls = artifact.roomPassId ? await getDirectorRead(project.id, artifact.roomPassId).catch(() => []) : [];
      if (alive && currentScope.current === scope) setFinal({ scope, artifact, calls });
    }).catch(() => { /* The durable job still reports completion; the normal planning card reads its draft. */ });
    return () => { alive = false; };
  }, [project.id, job?.id, job?.artifactId, job?.stage, job?.key, job?.status, scope]);

  async function stop() {
    if (!mounted.current || !job || !active || currentScope.current !== scope || stopFlight.current === scope) return;
    stopFlight.current = scope;
    setStopState({ scope, pending: true, requested: false, error: null });
    try {
      const result = await stopPlanningJob(job.id);
      if (!mounted.current || currentScope.current !== scope) return;
      setStopState({ scope, pending: false, requested: result.killed, error: result.killed ? null : "No active pass was stopped. Refreshing its status." });
      await table.refresh();
      await live.refresh();
    } catch (error) {
      if (mounted.current && currentScope.current === scope) setStopState({ scope, pending: false, requested: false,
        error: error instanceof Error ? error.message : "The stop request did not reach the studio." });
    } finally {
      if (stopFlight.current === scope) stopFlight.current = null;
    }
  }

  if (!directorPlanningPlansPiece(project)) return null;
  if (!job) return variant === "block" ? null : <section aria-label="Planner activity" className="shrink-0 border-b border-line px-3 py-2">
    <p className="text-xs text-muted">{table.error ? "Planner status could not be read." : table.stages === null ? "Reading planner status…" : "Planner idle"}</p>
    {table.error && <p role="alert" className="mt-1 text-xs text-danger">{table.error}</p>}
  </section>;

  const recordedProgress = live.receipts.map(receipt => readPlanningExecutionProgress(receipt, job)).find(value => value !== null) ?? null;
  const matchesExecution = recordedProgress && (recordedProgress.jobAttempt === job.attempts || (recordedProgress.jobAttempt === undefined && job.attempts <= 1));
  const progress = matchesExecution ? recordedProgress : null;
  const recovering = job.status === "running" && job.attempts > 1 && !matchesExecution;
  const finished = final?.scope === scope ? final : null;
  const lastCall = finished?.calls.at(-1);
  const model = progress?.model ?? finished?.artifact.model ?? lastCall?.model ?? null;
  const stopping = stopState?.scope === scope ? stopState : null;
  const accepted = table.stages?.find(row => row.stage === job.stage)?.keys.find(row => row.key === job.key)?.acceptedId === job.artifactId && !!job.artifactId;
  const terminalObservation = progress && ["complete", "failed", "cancelled"].includes(progress.phase);
  const phase = job.status === "queued" ? "Queued" : job.status === "done" ? accepted ? "Accepted proposal" : "Draft ready" : job.status === "failed" ? "Failed"
    : job.status === "cancelled" ? "Stopped" : recovering ? "Recovering planner activity" : terminalObservation ? "Updating job status" : progress ? PHASE_WORDS[progress.phase] : "Planner is running";
  const terminalTime = job.status === "done" || job.status === "failed" || job.status === "cancelled" ? Date.parse(job.updatedAt) : now;
  const findings = progress?.findings;
  const target = planningCardStageOf(job.stage);
  const metrics = finished?.artifact.metrics;
  const roomPassId = progress?.roomPassId ?? finished?.artifact.roomPassId ?? null;
  const detailsOpen = detailsScope === scope;
  const error = stopping?.error ?? table.error ?? live.error;
  const duration = terminalTime === null ? "—" : elapsed(job.createdAt, terminalTime);
  const heartbeat = job.heartbeatAt && now !== null ? elapsed(job.heartbeatAt, now) : null;
  const stopControl = active && <Button variant="subtle" size="xs" disabled={!!stopping?.pending || !!stopping?.requested} onClick={() => void stop()}>
    {stopping?.pending ? "Requesting stop…" : stopping?.requested ? "Stop requested" : "Stop pass"}
  </Button>;

  /* This execution's rows, as far as this page has seen them, become the steps; the durable job settles the last one. */
  const execution = `${scope}#${job.attempts}`;
  if (seenRows.current.scope !== execution) seenRows.current = { scope: execution, rows: new Map() };
  for (const receipt of live.receipts) {
    const row = readPlanningExecutionProgress(receipt, job);
    if (!row || !(row.jobAttempt === job.attempts || (row.jobAttempt === undefined && job.attempts <= 1)) || seenRows.current.rows.has(receipt.id)) continue;
    seenRows.current.rows.set(receipt.id, timelineRow(receipt, row));
    if (seenRows.current.rows.size > TIMELINE_ROWS_KEPT) {
      const oldest = [...seenRows.current.rows].reduce((a, b) => (Date.parse(b[1].ts) < Date.parse(a[1].ts) ? b : a));
      seenRows.current.rows.delete(oldest[0]);
    }
  }
  const timeline = planningTimeline([...seenRows.current.rows.values()], job);
  const working = job.status === "running" && !!progress && !recovering && !terminalObservation;
  /* While it works, the one line is the step in progress; otherwise the job's own status, as before. */
  const summary = working ? timeline.steps.at(-1)?.label ?? phase : phase;
  const stepNow = terminalTime ?? Date.parse(job.updatedAt);
  const thoughts = progress?.thinkingPreview ? progress.thinkingPreview : null;
  const bodyId = `planner-thinking-${job.id}`;
  /*
   * THE GLASS BOX, OPEN WHILE IT WORKS (owner, 2026-12-06: "show what is happening ... standard where we have waiting
   * promises"). While a pass is queued or running, the live block says it: the avatar in the state of the work, the step
   * and its clock, the model, the counts and how fast it writes, and the words streaming. Its rate is read from this
   * execution's rows, never a timer of its own.
   */
  const rate = directorCharsPerSecond(live.receipts.flatMap(receipt => {
    const row = readPlanningExecutionProgress(receipt, job);
    return row && (row.jobAttempt === job.attempts || (row.jobAttempt === undefined && job.attempts <= 1)) ? [{ ts: receipt.ts, chars: (row.thinkingChars ?? 0) + row.answerChars }] : [];
  }));
  /* "Fixing round 2 of up to 4", while that round's own pass is the one at work (owner, 2026-12-06). */
  const fixRound = fixLoop?.rounds.at(-1)?.planningJobId === job.id ? directorFixLoopRoundWords(fixLoop) : null;
  const stepWords = job.status === "queued" ? "Waiting for its turn" : recovering ? "Recovering planner activity" : summary;
  const atWork: DirectorAtWorkView = {
    state: directorAvatarForPass(progress?.phase ?? null, job.status),
    title: (FILM_STAGE_WORDS[job.stage]?.working ?? planningStageName(job.stage)).replace(/…$/, ""),
    step: fixRound ? `${fixRound} · ${stepWords}` : stepWords,
    elapsed: duration === "—" ? null : duration,
    model,
    /* A pass that has recorded no thinking says nothing about it, rather than "0 thought". */
    thinkingChars: progress && (progress.thinkingChars || thoughts) ? Math.max(progress.thinkingChars ?? 0, thoughts?.length ?? 0) : null,
    answerChars: progress ? progress.answerChars : null,
    rate,
    thoughts, thoughtsRolled: (progress?.thinkingChars ?? 0) > (thoughts?.length ?? 0),
    answer: progress?.answerPreview || null, answerTruncated: !!progress?.answerPreviewTruncated,
    live: working,
    note: live.connection === "reconnecting" ? "Stream reconnecting; status and saved activity keep refreshing." : null,
  };
  const detailsButton = <Button variant="ghost" size="xs" aria-expanded={detailsOpen} aria-label="Planner details" onClick={() => setDetailsScope(scope)}>Details</Button>;
  const block = active ? <DirectorAtWork view={atWork} compact={compact || variant === "panel"} actions={variant === "block" && !bare ? <>{!detailsOpen && stopControl}{detailsButton}</> : undefined} /> : null;
  if (variant === "block" && !block) return null;

  return <section aria-label={variant === "block" ? "Director live" : "Planner activity"} className={variant === "block" ? "min-w-0" : "shrink-0 border-b border-line px-3 py-2"}>
    {variant === "panel" && <div className="flex min-w-0 items-center gap-2 text-xs">
      <ThinkingToggle open={thinkingOpen} onToggle={toggleThinking} live={job.status === "running"} controls={bodyId} summary={`${planningStageName(job.stage)} · ${summary}`}>
        {stopping?.error ? "Stop failed · " : error ? "Reconnecting · " : ""}{summary}{job.status === "done" && !accepted ? " · review required" : job.status === "cancelled" ? " · unapproved" : ""}
      </ThinkingToggle>
      <span className="shrink-0 tabular-nums text-muted" title="Elapsed">{duration}</span>
      {active && <span className="shrink-0 tabular-nums text-muted" title={heartbeat ? `Job heartbeat ${heartbeat} ago.` : "Waiting for the first job heartbeat."}>HB {heartbeat ?? "—"}</span>}
      {!detailsOpen && stopControl}
      {detailsButton}
    </div>}
    {variant === "panel" ? block && <div className="mt-2">{block}</div> : block}
    {/* The steps so far stay one press away; while it works, its words stream in the block above, so they are not said twice. */}
    {variant === "panel" && thinkingOpen && <div id={bodyId} role="group" aria-label="The Director's thinking" className="mt-2 max-h-[50dvh] min-w-0 space-y-3 overflow-y-auto pb-1">
      <p className="truncate text-2xs font-semibold uppercase tracking-wider text-muted">{planningStageName(job.stage)}{job.key ? ` · ${job.key}` : ""}</p>
      <ThinkingSteps steps={timeline.steps} now={stepNow} partial={timeline.partial} label="What the Director has done so far" />
      {recovering && <p className="text-meta text-muted">Waiting for activity from the current execution.</p>}
      {!active && thoughts && <ThoughtStream text={thoughts} chars={Math.max(progress?.thinkingChars ?? 0, thoughts.length)} live={false} />}
      {!active && progress?.answerPreview && <AnswerForming text={progress.answerPreview} label="The last answer written · unvalidated and unapproved"
        note={progress.answerPreviewTruncated ? "The live preview stops at 6,000 characters; the finished draft keeps the whole answer." : null} />}
    </div>}
    {error && <span role="alert" className="sr-only">{error}</span>}
    {detailsOpen && <Modal open onClose={() => setDetailsScope(null)} className="max-w-3xl!" labelledBy="planner-details-title">
      <div className="flex max-h-[85dvh] min-h-0 flex-col">
        <header className="flex shrink-0 items-center gap-2 border-b border-line px-4 py-3">
          <PanelTitle as="h2" id="planner-details-title" className="min-w-0 flex-1">Planner details</PanelTitle>
          {stopControl}<Button size="xs" onClick={() => setDetailsScope(null)}>Close planner details</Button>
        </header>
        <div className="min-h-0 space-y-3 overflow-y-auto p-4">
          <div className="flex items-center justify-between gap-2">
            <PanelTitle>{planningStageName(job.stage)}{job.key ? ` · ${job.key}` : ""}</PanelTitle>
            <span role="status"><Badge tone={job.status === "failed" ? "warm" : active ? "accent" : "muted"}>{active && <Spinner />}{phase}</Badge></span>
          </div>
          <p className="break-words text-xs text-muted">{model ? `Planner · ${model}` : "Planner · model not yet reported"}</p>
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
            <span>Elapsed {duration}</span>
            {progress?.page !== null && progress?.page !== undefined && <span>Page {progress.page + 1}{progress.pageCount ? ` of ${progress.pageCount}` : ""}</span>}
            {progress?.attempt !== null && progress?.attempt !== undefined && <span>Attempt {progress.attempt}{progress.repair ? " · format repair" : ""}</span>}
            {progress && <span>{counted(progress.calls, "call")} · {counted(progress.retakes, "retry", "retries")}</span>}
            {!progress && metrics && <span>{counted(typeof metrics.calls === "number" ? metrics.calls : finished?.calls.length ?? 0, "call")} · {counted(typeof metrics.retakes === "number" ? metrics.retakes : 0, "retry", "retries")}</span>}
          </div>
          {active && <p className="text-xs text-muted">
            {job.heartbeatAt && now !== null ? `Job heartbeat ${elapsed(job.heartbeatAt, now)} ago.` : "Waiting for the first job heartbeat."}
            {live.connection === "reconnecting" && " Stream reconnecting; status and saved activity keep refreshing."}
          </p>}
          {recovering && <p className="text-xs text-muted">Waiting for activity from the current execution. Saved history remains available.</p>}
          {progress && <p className="text-xs text-muted">Thinking updates {progress.thinkingPieces.toLocaleString()} · answer updates {progress.answerPieces.toLocaleString()} · {progress.answerChars.toLocaleString()} answer characters</p>}
          {progress?.retryReason && <p className="text-xs text-muted">Retry: {progress.retryReason}</p>}
          {progress?.validationError && <p className="text-xs text-danger">Draft check: {progress.validationError}</p>}
          {findings && <p className="text-xs text-muted">Checks: {findings.block} blocking · {findings.gate} review gates · {findings.report} notes</p>}
          {recordedProgress?.answerPreview && <details className="text-xs">
            <summary className="focusable cursor-pointer text-muted">{matchesExecution ? "Provisional answer · unvalidated and unapproved" : recordedProgress.jobAttempt === undefined ? "Saved provisional answer · execution unconfirmed · unapproved" : "Saved provisional answer · earlier execution · unapproved"}</summary>
            <pre className="mt-2 whitespace-pre-wrap break-words rounded-md bg-panel-2 p-2 font-sans text-muted">{recordedProgress.answerPreview}</pre>
            {recordedProgress.answerPreviewTruncated && <p className="mt-1 text-muted">Live preview is limited; the completed draft retains the full answer.</p>}
          </details>}
          {job.status === "done" && <p className="text-xs text-muted">{accepted ? "Artist acceptance is recorded." : "Finished proposal · artist review and approval are still required."}</p>}
          {job.status === "cancelled" && <p className="text-xs text-muted">Stopped. Any partial answer above remains unapproved.</p>}
          {job.error && <p role="alert" className="text-xs text-danger">{job.error}</p>}
          {(live.error || table.error || stopping?.error) && <p role="alert" className="text-xs text-danger">{stopping?.error ?? table.error ?? live.error}</p>}
          <div className="text-xs text-muted">
            <p className="mt-1 break-all">Job ID · {job.id}</p>
            {roomPassId && <p className="break-all">Room Pass ID · {roomPassId}</p>}
          </div>
          {roomPassId && <DirectorReadDisclosure key={`${project.id}:${roomPassId}`} projectId={project.id} passId={roomPassId} label="Planner execution record" />}
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="ghost" size="xs" onClick={() => { void table.refresh(); void live.refresh(); }}>Refresh status</Button>
            {job.status === "done" && target && onNavigate && <Button variant="ghost" size="xs" onClick={() => { setDetailsScope(null); onNavigate(target); }}>Review draft</Button>}
          </div>
        </div>
      </div>
    </Modal>}
  </section>;
}
