"use client";
import { useEffect, useRef, useState } from "react";
import { fetchStoryboardConceptPreview, fetchStoryboardDirectionsState, type StoryboardConceptPreviewProjection } from "@/lib/api-client";
import { livePercent, secondsSince, useSecondClock, type RunLiveTelemetry, type RunStatusView } from "@/components/run-live-status";
import type { DirectionsProgressStepV1, DirectionsProgressV1 } from "@/lib/projects/directions";
import type { StoryboardConceptV1, StoryboardDirectionOptionV1 } from "@/lib/projects/storyboard-board-types";
import { cn, formatClock } from "@/lib/utils";
import { panelSurface } from "@/components/ui/primitives";

/*
 * STATUS ON EVERY DIRECTION BLOCK (owner, 2026-09-15: "status windows on each
 * block like we do with the other rendering, we cannot leave the user
 * guessing"). A key frame tile, an option card, the frame window and the
 * writing of the set each say where their work is, from the durable records:
 * the concept lane's projection for a frame's Run and the directions
 * checkpoint for the brain. A reloaded page reads the same records.
 */

const RUN_POLL_MS = 2_000;
const WRITING_POLL_MS = 3_000;
const WATCH_POLL_MS = 10_000;

/** The concept lane's projection for each concept named, polled while any is named. */
export function useConceptRuns(projectId: string, conceptIds: readonly string[]): Readonly<Record<string, StoryboardConceptPreviewProjection>> {
  const key = [...new Set(conceptIds)].sort().join(",");
  const [runs, setRuns] = useState<Readonly<Record<string, StoryboardConceptPreviewProjection>>>({});
  useEffect(() => {
    if (!key) return;
    const ids = key.split(",");
    let live = true;
    const poll = async () => {
      const answers = await Promise.all(ids.map((id) => fetchStoryboardConceptPreview(projectId, id).catch(() => null)));
      if (!live) return;
      setRuns((current) => {
        const next = { ...current };
        answers.forEach((answer, index) => { if (answer) next[ids[index]] = answer; });
        return next;
      });
    };
    void poll();
    const timer = window.setInterval(() => void poll(), RUN_POLL_MS);
    return () => { live = false; window.clearInterval(timer); };
  }, [projectId, key]);
  return runs;
}

/** A frame's concept in flight on this page or in the ledger. */
export function directionFrameInFlight(concept: StoryboardConceptV1 | null, drawing: readonly string[]): boolean {
  return Boolean(concept && (concept.artRunId !== null || drawing.includes(concept.id)));
}

/**
 * Where one frame's Run is, or null when nothing is in flight and nothing
 * failed. A projection counts only while the frame is still in flight, so a
 * finished Run's last poll never shows as drawing.
 */
export function directionFrameRunView(
  concept: StoryboardConceptV1 | null,
  drawing: readonly string[],
  runs: Readonly<Record<string, StoryboardConceptPreviewProjection>>,
): RunStatusView | null {
  if (!concept) return null;
  const projection = runs[concept.id] ?? null;
  if (directionFrameInFlight(concept, drawing)) {
    if (projection?.phase === "rendering" || projection?.phase === "queued") {
      const run = projection.run ?? null;
      return {
        phase: projection.phase,
        runId: run?.id ?? projection.runId,
        since: projection.phase === "rendering" ? run?.startedAt ?? run?.createdAt ?? null : run?.createdAt ?? null,
        waiting: projection.waiting ?? null,
      };
    }
    if (projection?.phase === "failed") return { phase: "failed", runId: projection.runId, since: null, error: projection.error };
    /* Drawn since the board was read; a projection older than the board's concept (a redraw cleared it) is stale. */
    if (projection?.phase === "completed" && projection.concept.art && projection.concept.updatedAt >= concept.updatedAt) return null;
    return concept.artRunId !== null
      ? { phase: "queued", runId: concept.artRunId, since: null }
      : { phase: "next", runId: null, since: null };
  }
  return concept.renderError ? { phase: "failed", runId: null, since: null, error: concept.renderError } : null;
}

/** An option card's frames, one row each, while any is being drawn. */
export function DirectionDrawProgress({ option, concepts, drawing, runs, live, now }: {
  option: StoryboardDirectionOptionV1;
  concepts: readonly StoryboardConceptV1[];
  drawing: readonly string[];
  runs: Readonly<Record<string, StoryboardConceptPreviewProjection>>;
  live: RunLiveTelemetry | null;
  now: number;
}) {
  return <ConceptRunProgress label={`Direction ${option.letter} drawing status`} heading="Drawing key frames" concepts={concepts} drawing={drawing} runs={runs} live={live} now={now}
    rows={option.frames.map((frame) => ({ title: frame.title, conceptId: frame.conceptId }))} />;
}

/**
 * A set of concept pictures drawn one Run at a time, one row each, while any
 * is in flight: a direction's four key frames, a card's three candidates.
 */
export function ConceptRunProgress({ label, heading, rows: named, concepts, drawing, runs, live, now }: {
  label: string;
  heading: string;
  rows: readonly { readonly title: string; readonly conceptId: string | null }[];
  concepts: readonly StoryboardConceptV1[];
  drawing: readonly string[];
  runs: Readonly<Record<string, StoryboardConceptPreviewProjection>>;
  live: RunLiveTelemetry | null;
  now: number;
}) {
  const rows = named.map((entry, index) => {
    const concept = entry.conceptId ? concepts.find((candidate) => candidate.id === entry.conceptId) ?? null : null;
    return { frame: entry, index, concept, view: directionFrameRunView(concept, drawing, runs) };
  });
  const active = rows.filter((row) => row.view && row.view.phase !== "failed");
  if (active.length === 0) return null;
  const drawn = rows.filter((row) => row.concept?.art && !row.view).length;
  const rendering = rows.find((row) => row.view?.phase === "rendering") ?? null;
  const fraction = (drawn + (rendering ? (livePercent(live) ?? 0) / 100 : 0)) / rows.length;
  return (
    <section aria-label={label} className={cn(panelSurface(2, "selected"), "space-y-1.5 p-2 text-meta")}>
      <div className="flex items-center justify-between gap-2 font-medium text-accent">
        <span className="flex items-center gap-1.5"><span aria-hidden className="size-2 animate-pulse rounded-full bg-accent" />{heading} · {drawn} of {rows.length} drawn</span>
        {rendering?.view && <span className="font-mono text-muted">{formatClock(secondsSince(rendering.view.since, now))}</span>}
      </div>
      <div aria-hidden className="h-1.5 overflow-hidden rounded-full bg-panel-2">
        <div className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${Math.max(2, Math.round(fraction * 100))}%` }} />
      </div>
      <ol className="space-y-0.5">
        {rows.map((row) => {
          const view = row.view;
          const mark = view?.phase === "rendering" ? "●" : view?.phase === "queued" || view?.phase === "next" ? "○" : view?.phase === "failed" ? "✕" : row.concept?.art ? "✓" : "·";
          const words = view?.phase === "rendering"
            ? `drawing${livePercent(live) === null ? " · loading the model" : ` ${livePercent(live)}%`} · ${formatClock(secondsSince(view.since, now))}`
            : view?.phase === "queued"
              ? `waiting for the GPU${view.waiting?.ahead ? ` · ${view.waiting.ahead} ahead` : ""}${view.since ? ` · ${formatClock(secondsSince(view.since, now))}` : ""}`
              : view?.phase === "next"
                ? "next in line"
                : view?.phase === "failed"
                  ? view.error ?? "failed"
                  : row.concept?.art ? "drawn" : "not drawn";
          return (
            <li key={row.index} className={`flex gap-1.5 ${view?.phase === "rendering" ? "text-accent" : view?.phase === "failed" ? "text-danger" : "text-muted"}`}>
              <span aria-hidden className="w-3 shrink-0 text-center">{mark}</span>
              <span className="min-w-0 truncate"><span className="text-fg">{row.index + 1} · {row.frame.title}</span> · {words}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

const STEP_LABEL: Record<DirectionsProgressStepV1["id"], string> = {
  structures: "Three structures that differ",
  A: "Direction A, whole",
  B: "Direction B, whole",
  C: "Direction C, whole",
};

/**
 * The writing pass, call by call, polled from the server's checkpoint while
 * this page asked for it or the server says it is writing. `onFinished` runs
 * once when a pass seen writing is done, so a page that did not ask still
 * picks the new set up.
 */
export function DirectionsWritingProgress({ projectId, asked, watch = false, onFinished }: {
  projectId: string;
  /** This page's own request is in flight. */
  asked: boolean;
  /** Look now and then for a pass started elsewhere (another panel, another tab). */
  watch?: boolean;
  onFinished?: (progress: DirectionsProgressV1) => void;
}) {
  const [progress, setProgress] = useState<DirectionsProgressV1 | null>(null);
  const sawWriting = useRef(false);
  const finished = useRef(onFinished);
  finished.current = onFinished;
  const writing = progress?.status === "writing";
  const now = useSecondClock(asked || writing);
  /* When this page asked: a checkpoint from before then is the last pass, not this one. */
  const askedAt = useRef<number | null>(null);
  if (asked && askedAt.current === null) askedAt.current = Date.now();
  if (!asked) askedAt.current = null;
  useEffect(() => {
    let live = true;
    let timer: number | null = null;
    const poll = async () => {
      const state = await fetchStoryboardDirectionsState(projectId).catch(() => null);
      if (!live) return;
      const next = state?.progress ?? null;
      setProgress(next);
      if (next?.status === "writing") sawWriting.current = true;
      else if (sawWriting.current && next) {
        sawWriting.current = false;
        finished.current?.(next);
      }
      if (asked || next?.status === "writing") timer = window.setTimeout(() => void poll(), WRITING_POLL_MS);
      else if (watch) timer = window.setTimeout(() => void poll(), WATCH_POLL_MS);
    };
    void poll();
    return () => { live = false; if (timer !== null) window.clearTimeout(timer); };
  }, [projectId, asked, watch]);

  const earlier = asked && progress !== null && progress.status !== "writing" && askedAt.current !== null && Date.parse(progress.startedAt) < askedAt.current - 5_000;
  if (!progress || earlier || (!asked && progress.status !== "writing" && progress.status !== "lost")) {
    return asked ? <p role="status" className="text-xs text-muted">Writing Direction A, B and C · starting…</p> : null;
  }
  /* A finished pass stays quiet unless it failed or was lost; the set itself shows the result. */
  if (!asked && progress.status === "lost") {
    return <p role="alert" className="rounded-md border border-warm/40 bg-warm/10 px-3 py-2 text-xs text-warm">{progress.error}</p>;
  }
  const total = secondsSince(progress.startedAt, progress.finishedAt ? Date.parse(progress.finishedAt) : now);
  return (
    <section aria-label="Writing Direction A, B and C status" className={cn(panelSurface(2, "selected"), "space-y-1.5 p-3 text-xs")}>
      <div className="flex items-center justify-between gap-2 font-medium text-accent">
        <span className="flex items-center gap-2">{writing && <span aria-hidden className="size-2 animate-pulse rounded-full bg-accent" />}Writing Direction A, B and C on the local brain</span>
        <span className="font-mono text-muted">{formatClock(total)}</span>
      </div>
      <ol className="space-y-1">
        {progress.steps.map((step) => {
          const mark = step.status === "done" ? "✓" : step.status === "writing" ? "●" : step.status === "failed" ? "✕" : "○";
          const seconds = step.startedAt ? secondsSince(step.startedAt, step.finishedAt ? Date.parse(step.finishedAt) : now) : 0;
          const words = step.status === "done"
            ? `written · ${formatClock(seconds)}`
            : step.status === "writing"
              ? `${step.attempt > 1 ? `attempt ${step.attempt} · ` : ""}${step.pieces === 0 ? "reading the manifest" : `about ${step.pieces} tokens written`} · ${formatClock(seconds)}`
              : step.status === "failed" ? "stopped" : "waiting";
          return (
            <li key={step.id} className={`flex gap-2 ${step.status === "writing" ? "text-accent" : step.status === "failed" ? "text-danger" : step.status === "done" ? "text-fg" : "text-muted"}`}>
              <span aria-hidden className="w-3 shrink-0 text-center">{mark}</span>
              <span>{STEP_LABEL[step.id]} · {words}</span>
            </li>
          );
        })}
      </ol>
      {progress.error && progress.status !== "writing" && <p role="alert" className="text-danger">{progress.error}</p>}
      {writing && <p className="text-2xs text-muted">Each call streams from the brain one at a time. Safe to reload; the pass keeps writing and this window picks it up again.</p>}
    </section>
  );
}
