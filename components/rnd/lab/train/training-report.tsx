"use client";

import { useEffect, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { TrainingLossBucket, TrainingReport as Report } from "@/lib/training/training-report";
import { labVerdictLabel } from "@/lib/lab/lab-verdicts";
import { trainingVerdictWords } from "@/lib/training/training-use";
import { fmtDuration } from "@/lib/training/training-studio-status";
import { TrainCard } from "@/components/rnd/lab/train/train-ui";
import { ReportPreviews } from "@/components/rnd/lab/train/report-previews";

/**
 * HOW THIS TRAINING WENT: the workshop at the foot of Judge (2026-11-15, owner: "this is a workshop that area should
 * look sexy and have metrics and other notes of something... new users will use this [and] have to enjoy it... and
 * advanced users will know what to do and what information they are seeking"). One screen, top to bottom:
 *
 *  - the run in a row of tiles: steps, seconds per step, the loss with its sparkline, the lowest free memory, the
 *    set, the save points kept and the pairs judged. A value the run did not record says "not recorded";
 *  - the trainer's sketches as one matrix, scene by save point (report-previews.tsx), each opening large;
 *  - "Reading this" in plain words for a first visit, and "Your notes": the verdicts and notes already given;
 *  - every recorded fact the report used to stack card on card (hashes, per-attempt loss, timing and memory, the
 *    set's face inspection, receipts, what was not measured) in ONE closed "Every recorded fact" below.
 *
 * Nothing here scores likeness or invents a number: every tile is a field of GET /api/training/runs/[id]/report.
 */

const fmt = (n: number | null, places = 2) => n === null ? "not recorded" : n.toLocaleString("en-US", { maximumFractionDigits: places });
const plural = (n: number, word: string) => `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;
const present = <T,>(values: readonly (T | null)[]): T[] => values.filter((value): value is T => value !== null);

/** Finished and interrupted Runs use the same recorded facts; navigation never retains another Run's report. */
export function TrainingReport({ runId, refreshKey = "", judgingSha = null }: {
  readonly runId: string;
  readonly refreshKey?: string;
  /** The save point Judge has open, marked on the previews; without it, the one the report's evaluation read. */
  readonly judgingSha?: string | null;
}) {
  const [result, setResult] = useState<{ id: string; refreshKey: string; report: Report | null; error: string | null } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    let current = true;
    fetch(`/api/training/runs/${runId}/report`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error ?? `Report read failed (${response.status}).`);
        if (body.run?.id !== runId) throw new Error("The report belongs to a different Run.");
        if (current) setResult({ id: runId, refreshKey, report: body as Report, error: null });
      })
      .catch((cause: unknown) => { if (current) setResult({ id: runId, refreshKey, report: null, error: cause instanceof Error ? cause.message : String(cause) }); });
    return () => { current = false; controller.abort(); };
  }, [runId, refreshKey]);
  const shown = result?.id === runId && result.refreshKey === refreshKey ? result : null;
  const report = shown?.report;
  if (!report) return <p className="text-meta text-muted" role="status">{shown?.error ?? "Reading this Run’s recorded report…"}</p>;
  const judgingStep = judgingSha ? report.checkpoints.find((c) => c.sha256 === judgingSha)?.step ?? null : report.evaluation.checkpoint?.step ?? null;
  return <div className="min-w-0 space-y-3" data-training-report={runId}>
    <TrainCard title={`${report.run.subjectName} · how this training went`} tag="training" right={<a className="focusable text-meta text-accent underline" href={`${report.links.report}?download=1`} download>Download JSON</a>}>
      <p className="text-meta text-fg">{`${report.run.status} · ${report.run.recipeId} · ${report.attempts.length} recorded attempt${report.attempts.length === 1 ? "" : "s"}`}</p>
      <ReportTiles report={report} />
    </TrainCard>
    <ReportPreviews report={report} judgingStep={judgingStep} />
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 2xl:grid-cols-3">
      <ReadingThis report={report} />
      <YourNotes report={report} />
      {report.continuation && <TrainCard title="Continuation lineage" tag="training" className="lg:col-span-2 2xl:col-span-1">
        {report.continuation.status === "recorded" ? <>
          <p className="text-meta text-fg">{report.continuation.inheritedUpdates.toLocaleString("en-US")} inherited updates + {report.continuation.additionalRequested.toLocaleString("en-US")} requested → {report.continuation.cumulativeTarget.toLocaleString("en-US")} cumulative target.</p>
          <p className="text-meta text-muted">{report.continuation.meaning}</p>
          <p className="text-2xs text-muted">Optimizer provenance: {report.continuation.optimizerProvenance}. This is not an uninterrupted-run equivalence claim.</p>
          <a href={report.continuation.parentReportUrl} className="text-meta text-accent underline" target="_blank" rel="noreferrer">Read parent report</a>
        </> : <p className="text-meta text-warm">{report.continuation.reason}</p>}
      </TrainCard>}
    </div>
    <EveryRecordedFact report={report} runId={runId} />
  </div>;
}

/* ------------------------------------------------------------------ the tiles */

function StatTile({ name, label, value, detail, wide, children }: { name: string; label: string; value: string | null; detail?: string | null; wide?: boolean; children?: ReactNode }) {
  return (
    <div data-report-tile={name} className={cn("flex min-w-0 gap-3 rounded-lg border border-line bg-bg/40 px-3 py-2", wide && "col-span-2")}>
      <div className="min-w-0 shrink-0">
        <p className="truncate text-2xs font-semibold uppercase tracking-wider text-muted">{label}</p>
        {value === null
          ? <p className="mt-1 text-meta text-muted">not recorded</p>
          : <p className="mt-0.5 truncate text-lg font-semibold leading-tight tabular-nums text-fg" title={value}>{value}</p>}
        {detail && <p className="mt-0.5 truncate text-2xs text-muted" title={detail}>{detail}</p>}
      </div>
      {children}
    </div>
  );
}

function ReportTiles({ report }: { report: Report }) {
  const { attempts, checkpoint, checkpoints, dataset, evaluation } = report;
  const target = typeof report.run.recipe?.steps === "number" ? report.run.recipe.steps : null;
  const done = present(attempts.map((a) => a.steps));
  const timed = present(attempts.map((a) => a.elapsedSeconds));
  const wall = timed.length ? `${fmtDuration(timed.reduce((a, b) => a + b, 0))} on the clock${timed.length < attempts.length ? ` (${timed.length} of ${attempts.length} attempts timed)` : ""}` : "wall time not recorded";
  const paced = attempts.findLast((a) => a.timing.medianStepSeconds !== null) ?? null;
  const fitted = attempts.reduce<(typeof attempts)[number] | null>((best, a) => a.loss.count > (best?.loss.count ?? 0) ? a : best, null);
  const lowest = attempts.reduce<(typeof attempts)[number] | null>((low, a) => a.memory.minAvailableGiB !== null && (low === null || a.memory.minAvailableGiB < low.memory.minAvailableGiB!) ? a : low, null);
  const continued = report.continuation?.status === "recorded";
  const curve = report.loss.curve;
  return (
    <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-8" data-report-tiles="">
      <StatTile name="steps" label={continued ? "Steps (cumulative)" : "Steps"} value={done.length ? `${fmt(Math.max(...done), 0)} / ${fmt(target, 0)}` : null} detail={done.length ? wall : `of ${fmt(target, 0)} · ${wall}`} />
      <StatTile name="pace" label="Seconds per step" value={paced ? `${fmt(paced.timing.medianStepSeconds, 2)} s` : null} detail={paced ? `median · load ${paced.timing.loadSeconds === null ? "not recorded" : fmtDuration(paced.timing.loadSeconds)}` : null} />
      <StatTile name="loss" label="Training loss" wide
        value={fitted && fitted.loss.firstWindowMean !== null ? `${fmt(fitted.loss.firstWindowMean, 4)} → ${fmt(fitted.loss.lastWindowMean, 4)}` : null}
        detail={fitted && fitted.loss.windowSize ? `means of the first and last ${plural(fitted.loss.windowSize, "step")}${attempts.length > 1 ? ` · attempt ${attempts.indexOf(fitted) + 1}` : ""}` : null}>
        <LossSparkline curve={curve} />
      </StatTile>
      <StatTile name="memory" label="Lowest free memory" value={lowest ? `${fmt(lowest.memory.minAvailableGiB, 1)} GiB` : null} detail={lowest ? (lowest.memory.startAvailableGiB !== null ? `of ${fmt(lowest.memory.startAvailableGiB, 0)} GiB free at the start` : "sampled about once a second") : null} />
      <StatTile name="set" label="The set" value={`${dataset.train} train`} detail={`${dataset.heldOut} held out · trigger ${report.run.trigger ?? "not recorded"}`} />
      <StatTile name="saves" label="Save points kept" value={String(checkpoints.length)} detail={checkpoint ? `${checkpoint.final ? "final file" : "latest"} at step ${fmt(checkpoint.step, 0)}` : "no checkpoint file recorded"} />
      <StatTile name="judged" label="Pairs you judged" value={evaluation.coverage ? String(evaluation.coverage.judgedPairs) : null} detail={evaluation.coverage ? `${plural(evaluation.coverage.completedTakes, "take")} made${typeof evaluation.checkpoint?.step === "number" ? ` at step ${fmt(evaluation.checkpoint.step, 0)}` : ""}` : "Judge's record was not read"} />
    </div>
  );
}

/**
 * The loss sparkline: one recessive 2px line, no axes or grid, the bucket means of report.loss.curve. Hover names the
 * steps a point covers and its mean; the words wear text colours, only the line wears the accent.
 */
function LossSparkline({ curve }: { curve: readonly TrainingLossBucket[] }) {
  const [hover, setHover] = useState<number | null>(null);
  if (curve.length < 2) return null;
  const W = 240, H = 40, PAD = 4;
  const losses = curve.map((p) => p.loss);
  const low = Math.min(...losses), span = Math.max(...losses) - low || 1;
  const first = curve[0], last = curve[curve.length - 1];
  const steps = last.step - first.step || 1;
  const x = (p: TrainingLossBucket) => ((p.step - first.step) / steps) * W;
  const y = (p: TrainingLossBucket) => PAD + (1 - (p.loss - low) / span) * (H - 2 * PAD);
  const path = curve.map((p, i) => `${i ? "L" : "M"}${x(p).toFixed(1)},${y(p).toFixed(1)}`).join("");
  const point = (event: ReactPointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const step = first.step + ((event.clientX - box.left) / Math.max(1, box.width)) * steps;
    let nearest = 0;
    curve.forEach((p, i) => { if (Math.abs(p.step - step) < Math.abs(curve[nearest].step - step)) nearest = i; });
    setHover(nearest);
  };
  const at = hover !== null ? curve[hover] ?? null : null;
  const label = `Training loss from step ${first.fromStep} to ${last.toStep}, the mean of ${curve.length} equal step ranges: ${fmt(first.loss, 4)} at the start, ${fmt(last.loss, 4)} at the end.`;
  return (
    <div className="relative min-w-0 flex-1 self-stretch" data-report-loss-curve={curve.length}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={label} className="block h-9 w-full cursor-crosshair text-accent" onPointerMove={point} onPointerLeave={() => setHover(null)}>
        <path d={path} fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        {at && <line x1={x(at)} x2={x(at)} y1={0} y2={H} stroke="currentColor" strokeOpacity={0.35} strokeWidth={1} vectorEffect="non-scaling-stroke" />}
      </svg>
      {at && <span aria-hidden className="pointer-events-none absolute h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent ring-2 ring-panel" style={{ left: `${(x(at) / W) * 100}%`, top: `${(y(at) / H) * 2.25}rem` }} />}
      <p className="truncate text-2xs tabular-nums text-muted">
        {at ? `step${at.fromStep === at.toStep ? ` ${fmt(at.fromStep, 0)}` : `s ${fmt(at.fromStep, 0)}–${fmt(at.toStep, 0)}`} · mean ${fmt(at.loss, 4)}` : `steps ${fmt(first.fromStep, 0)}–${fmt(last.toStep, 0)} · ${curve.length} means`}
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------ the notes */

function ReadingThis({ report }: { report: Report }) {
  const plan = report.previews.plan;
  const who = report.run.subjectName;
  return (
    <TrainCard title="Reading this" data-report-reading="">
      <ul className="list-disc space-y-1 pl-4 text-meta leading-relaxed text-fg/90">
        <li>{`The previews are the trainer's quick sketches${plan ? ` (${plan.width}×${plan.height}, ${plan.steps} steps each)` : ""}: the same words and seed at every save point. Use them to see when ${who} starts to appear, not to choose.`}</li>
        <li>Judge&apos;s takes above are the real test: finished Text → Video takes, and only your eyes decide.</li>
        <li>{`Loss measures how closely the model fits the training pictures, not whether it looks like ${who}.`}</li>
        <li>The last save point is not always the best: later steps learn the set&apos;s clothes and backdrop as much as the face.</li>
      </ul>
    </TrainCard>
  );
}

function YourNotes({ report }: { report: Report }) {
  const verdicts = [...report.evaluation.judgments].sort((a, b) => String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")));
  const step = report.evaluation.checkpoint?.step ?? null;
  const strengths = new Map((report.evaluation.takes ?? []).map((take) => [take.runId, take.strength] as const));
  return (
    <TrainCard title="Your notes" data-report-notes="" right={step !== null ? <span className="text-2xs tabular-nums text-muted">{`step ${fmt(step, 0)}`}</span> : undefined}>
      {verdicts.length ? (
        <ul className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
          {verdicts.map((verdict) => (
            <li key={verdict.verdictId} data-report-verdict={verdict.verdictId} className="rounded-md border border-line bg-bg/40 px-2.5 py-1.5 text-meta">
              <p className="font-semibold text-fg" title={labVerdictLabel(verdict)}>{trainingVerdictWords(verdict, strengths) ?? labVerdictLabel(verdict)}</p>
              {verdict.note && <p className="mt-0.5 whitespace-pre-wrap break-words text-fg/85">{verdict.note}</p>}
              <p className="mt-0.5 font-mono text-2xs text-muted">{`A ${verdict.runA.slice(0, 8)} · B ${verdict.runB.slice(0, 8)}${verdict.createdAt ? ` · ${verdict.createdAt.slice(0, 16).replace("T", " ")}` : ""}`}</p>
            </li>
          ))}
        </ul>
      ) : <p className="text-meta text-muted">No verdicts yet. Compare takes in Judge above: what you say there, and your note, is kept here.</p>}
    </TrainCard>
  );
}

/* ------------------------------------------------------------------ every recorded fact */

function EveryRecordedFact({ report, runId }: { report: Report; runId: string }) {
  const checkpoint = report.checkpoint;
  return (
    <details className="rounded-lg border border-line bg-panel/40 px-2.5 py-2" data-report-advanced="">
      <summary className="focusable cursor-pointer text-2xs font-semibold uppercase tracking-wider text-fg/85">Every recorded fact <span className="font-normal normal-case tracking-normal text-muted">· checkpoint hashes, loss, timing and memory per attempt, the set&apos;s face inspection, receipts and what was not measured</span></summary>
      <div className="mt-2 grid grid-cols-1 gap-3 xl:grid-cols-2">
        <TrainCard title="Checkpoint and selection" tag="training">
          {checkpoint ? <>
            <p className="text-meta text-fg">Step {fmt(checkpoint.step, 0)} · {checkpoint.final ? "final file" : "latest recorded checkpoint"} · {checkpoint.adapter?.state ?? "not registered"}</p>
            <p className="break-all font-mono text-2xs text-muted">{checkpoint.sha256 ?? "Hash not recorded"}</p>
            <p className="text-meta text-muted">{fmt(checkpoint.byteLength, 0)} bytes · {fmt(checkpoint.keys, 0)} keys · key compatibility {checkpoint.keysMatchReference === null ? "unknown" : checkpoint.keysMatchReference ? "matched" : "different"}. Key compatibility does not measure likeness.</p>
            <p className="text-meta text-muted">Step source: {checkpoint.stepSource}. Availability reason: {checkpoint.adapter?.reason ?? "not recorded"}.</p>
          </> : <p className="text-meta text-muted">No checkpoint recorded.</p>}
          <div className="mt-2 overflow-x-auto"><table className="w-full text-left text-2xs"><thead><tr><th>Step</th><th>SHA-256</th><th>Registry state</th></tr></thead><tbody>{report.checkpoints.map((c, i) => <tr key={`${c.sha256}-${i}`}><td>{fmt(c.step, 0)}</td><td>{c.adapterUrl ? <a className="text-accent underline" href={c.adapterUrl} target="_blank" rel="noreferrer">{c.sha256?.slice(0, 16)}…</a> : "unrecorded"}</td><td>{c.adapter?.state ?? "not registered"}</td></tr>)}</tbody></table></div>
        </TrainCard>
        <TrainCard title="Loss, timing and memory" tag="training">
          <p className="text-meta text-muted">{report.loss.meaning}</p>
          {report.attempts.map((a, i) => <div key={a.jobId ?? i} className="mt-2 border-t border-line pt-2 text-meta">
            <p className="text-fg">Attempt {i + 1} · {a.outcome ?? "outcome not recorded"} · {fmt(a.steps, 0)} {report.continuation?.status === "recorded" ? "cumulative steps" : "steps"} · elapsed {fmt(a.elapsedSeconds, 1)} s</p>
            <p className="text-muted">Loss {fmt(a.loss.first, 4)} → {fmt(a.loss.last, 4)} ({a.loss.count} samples). First/last {a.loss.windowSize} means {fmt(a.loss.firstWindowMean, 4)} → {fmt(a.loss.lastWindowMean, 4)}.</p>
            <p className="text-muted">Load {fmt(a.timing.loadSeconds, 1)} s · median step {fmt(a.timing.medianStepSeconds, 2)} s.</p>
            <p className="text-muted">Available pool start/min/end: {fmt(a.memory.startAvailableGiB)} / {fmt(a.memory.minAvailableGiB)} / {fmt(a.memory.finalAvailableGiB)} GiB. Pool drop {fmt(a.memory.poolDropGiB)} · trainer RSS peak {fmt(a.memory.trainerRssPeakGiB)} · swap change {fmt(a.memory.swapUsedDeltaGiB)} GiB ({fmt(a.memory.recordedSamples, 0)} samples).</p>
          </div>)}
          <p className="mt-2 text-2xs text-muted">{report.memory.unit}. {report.memory.limits}</p>
          <a className="text-meta text-accent underline" href={report.links.live} target="_blank" rel="noreferrer">Full recorded telemetry JSON</a>
        </TrainCard>
        <TrainCard title="Dataset and face inspection" tag="training">
          <p className="text-meta text-fg">{report.dataset.train} train · {report.dataset.heldOut} held-out images/items · {report.dataset.dropped} dropped · {report.dataset.sourceRuns.length} recorded source Runs</p>
          <p className="break-all font-mono text-2xs text-muted">Set {report.dataset.digest}</p>
          <p className="text-meta text-muted">Inspection at Start: {report.dataset.frozenAudit.status}. Detected faces: {fmt(report.dataset.frozenAudit.detectedFaces, 0)}; measured items: {fmt(report.dataset.frozenAudit.measuredItems, 0)}.</p>
          <p className="text-meta text-muted">{report.dataset.frozenAudit.meaning}</p>
          <a className="text-meta text-accent underline" href={report.dataset.latestInspectionUrl} target="_blank" rel="noreferrer">Read separate latest set inspection</a>
          <div className="mt-1 flex flex-wrap gap-2">{report.dataset.sourceRuns.map((source, i) => <a key={source.runId} className="text-2xs text-accent underline" href={source.receiptUrl} target="_blank" rel="noreferrer">Source {i + 1} receipt</a>)}</div>
        </TrainCard>
        <TrainCard title="Evaluation and what was not measured" tag="training">
          <p className="text-meta text-muted">{report.evaluation.reason}</p>
          {report.evaluation.coverage && <p className="text-meta text-muted">{report.evaluation.coverage.completedTakes} completed checkpoint takes · {report.evaluation.coverage.distinctSeeds} seeds · {report.evaluation.coverage.controlledStrengthPairs} controlled strength pairs · {report.evaluation.coverage.judgedPairs} artist-judged pairs.</p>}
          <p className="mt-1 text-2xs text-muted">Unrecorded metrics: {report.evaluation.missingMetrics.join(", ")}.</p>
          <p className="mt-1 text-2xs text-muted">{`${report.loss.recordedPoints.toLocaleString("en-US")} recorded loss points; the tile's line is the mean of ${report.loss.curve.length} equal step ranges of them.`}</p>
          <p className="mt-1 break-all font-mono text-2xs text-muted">Run {runId}</p>
        </TrainCard>
      </div>
    </details>
  );
}
