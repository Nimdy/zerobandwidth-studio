"use client";
import * as React from "react";
import { Segmented, buttonClass } from "@/components/ui/primitives";
import { EmptyState, LoadingLine, Notice, WorkbenchPanel } from "@/components/ui/workbench";
import { cn } from "@/lib/utils";
import { FactList, Kicker, SCROLL_X, StatusChip, useMeasuredWidth } from "@/components/rnd/riemann/riemann-kit";
import { Cell, Eyebrow, HUE_VAR, Tag, TechDetails, type Hue } from "@/components/rnd/riemann/riemann-instruments";
import { useRawReports, useResultsIndex } from "@/components/rnd/riemann/use-riemann-results";
import { byteTickLabel, chartFrame, chooseAxis, estimateTextWidth, fitText, logTicks, msTickLabel, placeLabels, plotX, plotY, superscriptInt, type LabelBox } from "@/lib/riemann/ui/chart";
import { armLabel, parseBenchReport, trialsCsv, type ReportArmView, type ReportView } from "@/lib/riemann/ui/bench";
import { laneOutcome, laneTrialsCsv, parseLaneReport, recordsTable, type LaneReportView, type LaneTable } from "@/lib/riemann/ui/lane-report";
import { NOT_MEASURED, compareRows, isExperimentRun, summarizeRun, type CompareRow, type RunRecord } from "@/lib/riemann/ui/view-model";
import { defaultResult, executionVerdict, hypothesisVerdict, isMeaningful, resultTimeline, type ResultEntry } from "@/lib/riemann/ui/results";
import { arithCharts, compressionCharts, conseqCharts, primCharts, reportObject, shortArm, spectralCharts, type ArmPoint, type ArithCharts, type CompressionCharts, type ConseqCharts, type ForestRow, type PrimCharts, type SpectralCharts } from "@/lib/riemann/ui/report-charts";
import { H_CMP_2_RULE } from "@/lib/riemann/benchmarks/h-cmp-2";
import { HYPOTHESES } from "@/lib/riemann/research/hypotheses";
import { riemannHref } from "@/lib/riemann/ui/links";
import type { RiemannLabState, RunsState } from "@/components/rnd/riemann/use-riemann-lab";

/**
 * COMPARE: what every run found, and the most recent meaningful result drawn from its own report.
 *  - A RESULTS TIMELINE at the top (GET /api/riemann/results): completed runs and runs refused before starting on
 *    separate lanes; a refusal is never a result. Older servers without the route fall back to the recorded run list.
 *  - The most recent MEANINGFUL result opens by default (a completed experiment with a verified report, a recorded
 *    verdict preferred) — never an empty chart while results exist. The address's run, when it names one, wins.
 *  - PER-TYPE INSTRUMENTS from the report's own fields (lib/riemann/ui/report-charts.ts): compression (bytes per file
 *    with each file's H-CMP-2 (B) allowance, size against encode time with the Pareto frontier, encode/decode latency
 *    with p95 whiskers, the paired bootstrap forest), H-ARITH-1 widths, H-PRIM-1 times per band, H-SPEC-1 ζ ranks with
 *    a negative result explained from its numbers.
 *  - A VERDICT panel with EXECUTION and HYPOTHESIS apart, "read it carefully", Trace in Evidence and the report export.
 *  - The full report (tables, paired findings, failed trials; a lane report's verdict-first disclosures and paged raw
 *    trials with the CSV) and single pack runs (descriptive only) stay below.
 */

function TradeoffPlot({ rows, selectedId, onSelect }: { rows: readonly CompareRow[]; selectedId: string | null; onSelect: (runId: string) => void }) {
  const [ref, width] = useMeasuredWidth<HTMLDivElement>();
  const frame = chartFrame(width, { aspect: 0.42, minHeight: 240, maxHeight: 420, left: 64 });
  const points = rows.flatMap((row) => (row.point ? [{ row, bytes: Number(row.point.bytes), ms: Number(BigInt(row.point.encodeNanoseconds) / BigInt(1000)) / 1000 }] : []));
  const xAxis = chooseAxis(points.map((point) => point.ms), msTickLabel);
  const yAxis = chooseAxis(points.map((point) => point.bytes), byteTickLabel);
  const right = frame.width - frame.right;
  const bottom = frame.height - frame.bottom;
  const x = (value: number) => plotX(frame, xAxis.fraction(value));
  const y = (value: number) => plotY(frame, yAxis.fraction(value));
  return (
    <div ref={ref} className="min-w-0">
      <svg viewBox={`0 0 ${frame.width} ${frame.height}`} width="100%" height={frame.height} className="block" role="group"
        aria-label={points.length ? `Delivered bytes against encode time for ${points.length} measured pack runs, ${xAxis.kind} time axis and ${yAxis.kind} byte axis; the table lists the same values` : "Empty plot: no measured pack runs"}>
        {points.length > 0 && xAxis.ticks.map((tick) => (
          <g key={`x-${tick.value}`}>
            <line x1={x(tick.value)} x2={x(tick.value)} y1={frame.top} y2={bottom} stroke="var(--color-line)" strokeOpacity={0.5} />
            <text x={x(tick.value)} y={bottom + 16} fontSize={11} textAnchor="middle" fill="var(--color-muted)">{tick.label}</text>
          </g>
        ))}
        {points.length > 0 && yAxis.ticks.map((tick) => (
          <g key={`y-${tick.value}`}>
            <line x1={frame.left} x2={right} y1={y(tick.value)} y2={y(tick.value)} stroke="var(--color-line)" strokeOpacity={0.5} />
            <text x={frame.left - 8} y={y(tick.value) + 4} fontSize={11} textAnchor="end" fill="var(--color-muted)">{tick.label}</text>
          </g>
        ))}
        <line x1={frame.left} x2={right} y1={bottom} y2={bottom} stroke="var(--color-line-strong)" />
        <line x1={frame.left} x2={frame.left} y1={frame.top} y2={bottom} stroke="var(--color-line-strong)" />
        <text x={(frame.left + right) / 2} y={frame.height - 8} fontSize={12} textAnchor="middle" fill="var(--color-muted)">encode time{xAxis.kind === "log" ? " (log scale)" : ""}</text>
        <text x={16} y={(frame.top + bottom) / 2} fontSize={12} textAnchor="middle" fill="var(--color-muted)" transform={`rotate(-90 16 ${(frame.top + bottom) / 2})`}>delivered bytes{yAxis.kind === "log" ? " (log scale)" : ""}</text>
        {points.length === 0 ? (
          <>
            <text x={(frame.left + right) / 2} y={(frame.top + bottom) / 2 - 6} fontSize={14} textAnchor="middle" fill="var(--color-fg)">No measured pack runs yet</text>
            <text x={(frame.left + right) / 2} y={(frame.top + bottom) / 2 + 14} fontSize={12} textAnchor="middle" fill="var(--color-muted)">A point appears for each completed pack run with a measured encode time</text>
          </>
        ) : points.map((point) => {
          const cx = x(point.ms);
          const cy = y(point.bytes);
          const selected = point.row.runId === selectedId;
          const leftward = cx > frame.left + (right - frame.left) * 0.62;
          const select = () => onSelect(point.row.runId);
          return (
            <g key={point.row.runId} role="button" tabIndex={0} aria-pressed={selected} aria-label={`${point.row.method}: ${point.row.payloadBytes} delivered, encode ${point.row.encode}`}
              onClick={select} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); select(); } }} className="cursor-pointer outline-none [&:focus-visible>circle.ring]:stroke-accent">
              <circle className="ring" cx={cx} cy={cy} r={10} fill="transparent" stroke={selected ? "var(--color-accent)" : "transparent"} strokeWidth={2} />
              <circle cx={cx} cy={cy} r={5} fill={selected ? "var(--color-accent)" : "var(--color-fg)"} stroke="var(--color-bg)" strokeWidth={1.5} />
              <text x={leftward ? cx - 12 : cx + 12} y={cy + 4} fontSize={11} textAnchor={leftward ? "end" : "start"} fill="var(--color-muted)">{point.row.shortLabel}</text>
            </g>
          );
        })}
      </svg>
      {points.length > 0 && (xAxis.kind === "log" || yAxis.kind === "log") && <p className="px-1 pb-1 text-meta text-muted">Logarithmic where the runs span orders of magnitude. Byte ticks are decimal (1 MB = 10⁶ bytes); the table gives every value exactly.</p>}
    </div>
  );
}

function PackRuns({ runs, selectedId, onSelect, onOpen }: { runs: RunsState; selectedId: string | null; onSelect: (runId: string) => void; onOpen: (runId: string) => void }) {
  const rows = runs.phase === "ready" ? compareRows(runs.runs) : [];
  const selected = rows.find((row) => row.runId === selectedId) ?? null;
  return (
    <>
      <WorkbenchPanel id="riemann-tradeoff" title="Pack runs" meta={<StatusChip tone="neutral">{rows.length ? `${rows.length} completed ${rows.length === 1 ? "run" : "runs"}` : "No results"}</StatusChip>}>
        <p className="text-sm font-semibold text-fg">Delivered bytes against encode time</p>
        <p className="mb-2 text-meta text-muted">Each point is one pack run of one file: descriptive only. A comparison needs matched arms on one dataset revision — a benchmark, above.</p>
        <div className="rounded-lg border border-line bg-bg/40 p-1"><TradeoffPlot rows={rows} selectedId={selected?.runId ?? null} onSelect={onSelect} /></div>
      </WorkbenchPanel>
      <WorkbenchPanel id="riemann-trials" title="Recorded pack values">
        {runs.phase === "loading" ? <LoadingLine>Reading recorded runs.</LoadingLine> : runs.phase === "unreadable" ? <Notice tone="warning" title="Runs could not be read">{runs.reason}</Notice> : null}
        {rows.length === 0 ? (
          runs.phase === "ready" ? <EmptyState title="No completed pack run">A pack run from Exports appears here with its exact recorded values. Until then nothing is measured, so nothing is shown.</EmptyState> : null
        ) : (
          <div className={SCROLL_X}>
            <table className="w-full min-w-[46rem] text-left text-meta">
              <caption className="sr-only">Exact recorded values per completed pack run</caption>
              <thead>
                <tr className="text-muted">
                  <th scope="col" className="py-1 pr-3">Codec</th><th scope="col" className="py-1 pr-3">Original bytes</th><th scope="col" className="py-1 pr-3">Delivered bytes (.zre)</th>
                  <th scope="col" className="py-1 pr-3">Size change</th><th scope="col" className="py-1 pr-3">Encode</th><th scope="col" className="py-1 pr-3">Decode</th><th scope="col" className="py-1 pr-3">Exact recovery</th><th scope="col" className="py-1"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.runId} className={`border-t border-line/60 align-top ${row.runId === selected?.runId ? "bg-accent/5" : ""}`}>
                    <td className="py-1.5 pr-3"><span className="block font-semibold text-fg">{row.method}</span><span className="block text-muted">{row.when}</span></td>
                    <td className="py-1.5 pr-3">{row.originalBytes}</td><td className="py-1.5 pr-3">{row.payloadBytes}</td>
                    <td className="py-1.5 pr-3">{row.delta}</td><td className="py-1.5 pr-3">{row.encode}</td><td className="py-1.5 pr-3">{row.decode}</td><td className="py-1.5 pr-3">{row.recovery}</td>
                    <td className="py-1.5"><button type="button" aria-pressed={row.runId === selected?.runId} onClick={() => onSelect(row.runId)} className={buttonClass("ghost", "xs")}>Inspect</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </WorkbenchPanel>
      {selected && (
        <WorkbenchPanel id="riemann-pack-inspector" title="Selected pack run" actions={<button type="button" onClick={() => onOpen(selected.runId)} className={buttonClass("subtle", "xs")}>Open run →</button>}>
          <FactList rows={[
            { label: "Codec", value: selected.method },
            { label: "Original bytes", value: selected.originalBytes },
            { label: "Delivered bytes (.zre)", value: selected.payloadBytes },
            { label: "Size change", value: `${selected.delta} — ${selected.reduction}` },
            { label: "Encode / decode", value: `${selected.encode} / ${selected.decode}` },
            { label: "Exact recovery", value: selected.recovery },
            { label: "Input SHA-256", value: selected.inputSha256 ?? "Not reported", mono: Boolean(selected.inputSha256) },
            { label: "Frozen spec SHA-256", value: selected.specSha256 ?? "Not reported", mono: Boolean(selected.specSha256) },
            { label: "Run ID", value: selected.runId, mono: true },
            { label: "Recorded", value: selected.when },
          ]} />
        </WorkbenchPanel>
      )}
    </>
  );
}

function ArmFigures({ arm }: { arm: ReportArmView }) {
  if (!arm.complete) {
    return (
      <p className="break-words text-meta text-warm">
        Incomplete — no totals, timing or comparison. {arm.incompleteReasons.length ? `Reasons: ${arm.incompleteReasons.map((reason) => reason.replace(/_/g, " ")).join("; ")}.` : "No reason recorded."}
      </p>
    );
  }
  return null;
}

function ReportBody({ report, runId, lab, userDefined = false }: { report: ReportView; runId: string; lab: RiemannLabState; userDefined?: boolean }) {
  const [csvNote, setCsvNote] = React.useState<string | null>(null);
  const findings = report.arms.flatMap((arm) => arm.paired ? [arm.paired.sizeFinding, arm.paired.timeFinding] : []);
  const anyFinding = findings.some((sentence) => sentence.startsWith("On this dataset revision"));
  const download = async () => {
    let trials = report.trials;
    if (trials.length === 0) {
      setCsvNote("Reading the raw trials.");
      const page = await lab.loadAllTrials(runId);
      if (page.error) { setCsvNote(`The raw trials could not be read: ${page.error}`); return; }
      trials = page.trials;
    }
    saveCsv(trialsCsv(trials), `riemann-trials-${runId}.csv`);
    setCsvNote(`${trials.length} trial rows, built from the report's raw records.`);
  };
  const families = report.arms.filter((arm) => arm.perFamily.length > 0);
  return (
    <div className="space-y-3">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <StatusChip tone={anyFinding ? "active" : "neutral"}>{anyFinding ? "Findings on this dataset revision only" : "No conclusion"}</StatusChip>
        <StatusChip tone="neutral">{userDefined ? (report.purpose === "qualification" ? "User-defined · held-out evaluation" : "User-defined · development") : report.purpose === "qualification" ? "Qualification (held-out)" : `Purpose: ${report.purpose}`}</StatusChip>
        <span className="text-meta text-muted">{report.trialCount} trials · {report.outcomes}</span>
        <button type="button" onClick={() => { void download(); }} className={buttonClass("subtle", "xs", "ml-auto")}>Download raw trials (CSV)</button>
      </div>
      {csvNote && <p role="status" className="text-meta text-muted">{csvNote}</p>}
      {report.truncated && <Notice tone="warning" title="Stopped early">{report.truncated}</Notice>}
      <FactList rows={[
        { label: "Dataset manifest", value: report.manifestSha256, mono: true },
        { label: "Splits read", value: report.splits.length ? report.splits.join(", ").replace(/_/g, "-") : "Not reported" },
        ...(report.heldOut ? [{ label: "Held-out access", value: report.heldOut }] : []),
        { label: "Plan", value: `${report.plan.files} files × ${report.plan.arms} arms × ${report.plan.repetitions} timed repetitions (+${report.plan.warmup} warmup) = ${report.plan.plannedTrials} planned trials; seed ${report.plan.seed}` },
        { label: "Baseline", value: `${armLabel(report.baselineArmId)} (${report.baselineArmId}), named by the report's recipe` },
        { label: "Host", value: `${report.host}; contention ${report.contention}` },
        { label: "Timing scope", value: report.timingScope },
      ]} />
      <div className={SCROLL_X}>
        <table className="w-full min-w-[52rem] text-left text-meta">
          <caption className="sr-only">Per-arm complete bytes and timing on this dataset revision</caption>
          <thead>
            <tr className="text-muted">
              <th scope="col" className="py-1 pr-3">Arm</th><th scope="col" className="py-1 pr-3">Trials</th><th scope="col" className="py-1 pr-3">Input bytes</th><th scope="col" className="py-1 pr-3">Delivered bytes</th>
              <th scope="col" className="py-1 pr-3">Change</th><th scope="col" className="py-1 pr-3">Encode median / p95</th><th scope="col" className="py-1">Decode median / p95</th>
            </tr>
          </thead>
          <tbody>
            {report.arms.map((arm) => (
              <tr key={arm.armId} className="border-t border-line/60 align-top">
                <th scope="row" className="py-1.5 pr-3 text-left font-normal">
                  <span className="block font-semibold text-fg">{arm.label}</span>
                  <span className="block text-muted">{arm.baseline ? "Baseline" : arm.research ? "Research arm" : "Production arm"}{arm.complete ? "" : " · incomplete"}</span>
                </th>
                <td className="py-1.5 pr-3">{arm.trials}</td>
                {arm.complete ? (
                  <>
                    <td className="py-1.5 pr-3">{arm.inputBytes}</td><td className="py-1.5 pr-3">{arm.outputBytes}</td><td className="py-1.5 pr-3">{arm.delta}</td>
                    <td className="py-1.5 pr-3">{arm.encodeMedian} / {arm.encodeP95}</td><td className="py-1.5">{arm.decodeMedian} / {arm.decodeP95}{arm.tailNote && <span className="block text-muted">{arm.tailNote}</span>}</td>
                  </>
                ) : <td colSpan={5} className="py-1.5"><ArmFigures arm={arm} /></td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <section aria-labelledby="riemann-paired" className="space-y-1.5">
        <h3 id="riemann-paired" className="text-sm font-semibold text-fg">{`Paired with ${armLabel(report.baselineArmId)} (${report.confidence} bootstrap intervals over source groups)`}</h3>
        {report.arms.filter((arm) => arm.paired).length === 0 ? <p className="text-meta text-muted">No arm was paired with the baseline.</p> : (
          <ul className="space-y-1.5">
            {report.arms.filter((arm) => arm.paired).map((arm) => (
              <li key={arm.armId} className="min-w-0 rounded-md border border-line/70 bg-panel-2/30 p-2 text-meta">
                <p className="font-semibold text-fg">{arm.label}{arm.paired?.files ? ` · ${arm.paired.files} paired files` : ""}</p>
                <p className="mt-0.5 break-words text-fg/90">Size: {arm.paired?.sizeFinding}</p>
                <p className="break-words text-fg/90">Time: {arm.paired?.timeFinding}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
      {families.length > 0 && (
        <details className="rounded-md border border-line bg-panel-2/30">
          <summary className="focusable cursor-pointer rounded-md px-2.5 py-1.5 text-meta font-semibold text-fg">Per-family breakdown ({families.length} complete {families.length === 1 ? "arm" : "arms"})</summary>
          <div className={cn(SCROLL_X, "px-2.5 pb-2.5")}>
            <table className="w-full min-w-[40rem] text-left text-meta">
              <thead><tr className="text-muted"><th scope="col" className="py-1 pr-3">Arm</th><th scope="col" className="py-1 pr-3">Family</th><th scope="col" className="py-1 pr-3">Files</th><th scope="col" className="py-1 pr-3">Input bytes</th><th scope="col" className="py-1 pr-3">Delivered bytes</th><th scope="col" className="py-1">Change</th></tr></thead>
              <tbody>{families.flatMap((arm) => arm.perFamily.map((family) => (
                <tr key={`${arm.armId}/${family.family}`} className="border-t border-line/60 align-top"><td className="py-1 pr-3">{arm.label}</td><td className="py-1 pr-3">{family.family}</td><td className="py-1 pr-3">{family.files}</td><td className="py-1 pr-3">{family.inputBytes}</td><td className="py-1 pr-3">{family.outputBytes}</td><td className="py-1">{family.delta}</td></tr>
              )))}</tbody>
            </table>
          </div>
        </details>
      )}
      <section aria-labelledby="riemann-failed" className="space-y-1.5">
        <h3 id="riemann-failed" className="text-sm font-semibold text-fg">{`Failed, timed-out and cancelled trials (${report.failedTrials.length})`}</h3>
        {report.failedTrials.length === 0 ? <p className="text-meta text-muted">Every recorded trial finished ok with verified restoration.</p> : (
          <div className={SCROLL_X}>
            <table className="w-full min-w-[40rem] text-left text-meta">
              <thead><tr className="text-muted"><th scope="col" className="py-1 pr-3">#</th><th scope="col" className="py-1 pr-3">File</th><th scope="col" className="py-1 pr-3">Arm</th><th scope="col" className="py-1 pr-3">Phase</th><th scope="col" className="py-1 pr-3">Outcome</th><th scope="col" className="py-1">Reason</th></tr></thead>
              <tbody>{report.failedTrials.map((trial) => (
                <tr key={trial.trialIndex} className="border-t border-line/60 align-top"><td className="py-1 pr-3 font-mono">{trial.trialIndex}</td><td className="break-all py-1 pr-3 font-mono">{trial.fileId}</td><td className="py-1 pr-3">{trial.armId}</td><td className="py-1 pr-3">{trial.phase} #{trial.repetition}</td><td className="py-1 pr-3">{trial.outcome}</td><td className="break-words py-1">{trial.reason}</td></tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </section>
      {report.unavailableBaselines.length > 0 && <p className="text-meta text-muted">Not run here: {report.unavailableBaselines.map((entry) => `${entry.armId} (${entry.reason})`).join("; ")}. Not run is not a loss and not a zero.</p>}
      {report.limitations.length > 0 && (
        <div><Kicker>Limitations the report records</Kicker><ul className="mt-1 list-disc space-y-0.5 pl-4 text-meta text-muted">{report.limitations.map((item) => <li key={item}>{item}</li>)}</ul></div>
      )}
      <p className="text-meta text-muted">{report.claimNote}</p>
    </div>
  );
}

function saveCsv(text: string, name: string) {
  const blob = new Blob([text], { type: "text/csv;charset=utf-8" });
  const href = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(href), 0);
}

/**
 * A closed-by-default native disclosure: the detail behind a lane report's verdict. Its body stays mounted (so the raw
 * trials' first page is read once, a GET) but takes no room until the reader opens it.
 */
function Disclosure({ title, children }: { title: React.ReactNode; children: React.ReactNode }) {
  return (
    <details data-riemann-detail className="min-w-0 rounded-md border border-line bg-panel-2/30">
      <summary className="focusable cursor-pointer rounded-md px-2.5 py-1.5 text-meta font-semibold text-fg">{title}</summary>
      <div className="min-w-0 space-y-2 px-2.5 pb-2.5">{children}</div>
    </details>
  );
}

function DataTable({ table, heading = true }: { table: LaneTable; heading?: boolean }) {
  return (
    <section aria-labelledby={heading ? `riemann-${table.id}` : undefined} aria-label={heading ? undefined : table.title} className="min-w-0 space-y-1.5">
      {heading && <h3 id={`riemann-${table.id}`} className="text-sm font-semibold text-fg">{table.title}</h3>}
      {table.note && <p className="text-meta text-muted">{table.note}</p>}
      <div className={cn(SCROLL_X, "rounded-md border border-line/60")}>
        <table className="w-full text-left text-meta">
          <caption className="sr-only">{table.title}</caption>
          <thead><tr className="text-muted">{table.columns.map((column) => <th key={column} scope="col" className="whitespace-nowrap px-2 py-1">{column}</th>)}</tr></thead>
          <tbody>{table.rows.map((row, index) => (
            <tr key={index} className="border-t border-line/60 align-top">{row.map((value, column) => <td key={column} className="whitespace-nowrap px-2 py-1 text-fg/90">{value}</td>)}</tr>
          ))}</tbody>
        </table>
      </div>
    </section>
  );
}

const TRIAL_PAGE = 50;

/** The run's raw trial records, a page at a time (GET only), every field as recorded; the CSV holds all of them. */
function TrialPages({ runId, lab, expected }: { runId: string; lab: RiemannLabState; expected: number | null }) {
  const [cursors, setCursors] = React.useState<(number | null)[]>([null]);
  const [page, setPage] = React.useState<{ items: unknown[]; nextAfter: number | null; error: string | null } | null>(null);
  const [csvNote, setCsvNote] = React.useState<string | null>(null);
  const after = cursors[cursors.length - 1];
  const loadTrialsPage = lab.loadTrialsPage;
  React.useEffect(() => {
    let live = true;
    setPage(null);
    void loadTrialsPage(runId, after, TRIAL_PAGE).then((result) => { if (live) setPage(result); });
    return () => { live = false; };
  }, [runId, after, loadTrialsPage]);
  const download = async () => {
    setCsvNote("Reading every trial.");
    const all = await lab.loadAllTrials(runId);
    if (all.error) { setCsvNote(`The trials could not all be read: ${all.error}`); return; }
    saveCsv(laneTrialsCsv(all.trials), `riemann-trials-${runId}.csv`);
    setCsvNote(`${all.trials.length} trial rows, every field as recorded.`);
  };
  const table = page ? recordsTable(page.items) : null;
  const first = (cursors.length - 1) * TRIAL_PAGE + 1;
  return (
    <section aria-labelledby="riemann-lane-trials" className="min-w-0 space-y-1.5">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <h3 id="riemann-lane-trials" className="text-sm font-semibold text-fg">Raw trials{expected !== null ? ` (${expected} recorded)` : ""}</h3>
        <button type="button" onClick={() => { void download(); }} className={buttonClass("subtle", "xs", "ml-auto")}>Download raw trials (CSV)</button>
      </div>
      {csvNote && <p role="status" className="text-meta text-muted">{csvNote}</p>}
      {!page ? <LoadingLine>Reading trials.</LoadingLine>
        : page.error ? <Notice tone="warning" title="Trials could not be read">{page.error}</Notice>
          : page.items.length === 0 ? <p className="text-meta text-muted">{cursors.length > 1 ? "No further trials." : "The trial route returned no records for this run."}</p>
            : table && (
              <>
                <div className={cn(SCROLL_X, "rounded-md border border-line/60")}>
                  <table className="w-full text-left font-mono text-meta">
                    <caption className="sr-only">Raw trial records {first} to {first + page.items.length - 1}</caption>
                    <thead><tr className="font-sans text-muted">{table.columns.map((column) => <th key={column} scope="col" className="whitespace-nowrap px-2 py-1">{column}</th>)}</tr></thead>
                    <tbody>{table.rows.map((row, index) => (
                      <tr key={index} className="border-t border-line/60 align-top">{row.map((value, column) => <td key={column} className="whitespace-nowrap px-2 py-1 text-fg/90">{value}</td>)}</tr>
                    ))}</tbody>
                  </table>
                </div>
                <div className="flex min-w-0 flex-wrap items-center gap-2 text-meta text-muted">
                  <span>Trials {first}–{first + page.items.length - 1}</span>
                  {cursors.length > 1 && <button type="button" onClick={() => setCursors((current) => current.slice(0, -1))} className={buttonClass("ghost", "xs")}>← Previous page</button>}
                  {page.nextAfter !== null && <button type="button" onClick={() => setCursors((current) => [...current, page.nextAfter])} className={buttonClass("ghost", "xs")}>Next page →</button>}
                </div>
              </>
            )}
    </section>
  );
}

/**
 * A frozen-protocol lane's report, verdict first: the report's own result in one sentence, the facts that qualify it
 * and a compact summary table; then what it is not a claim of. Every detail table, the run record, the raw trials
 * (paged, with the CSV) and the claims and limitations stay one click away in closed disclosures. Nothing compared that
 * the report does not compare itself.
 */
function LaneReportBody({ report, runId, lab }: { report: LaneReportView; runId: string; lab: RiemannLabState }) {
  const outcome = laneOutcome(report.outcome);
  const verdict = report.verdict;
  const record = [
    ...report.headline.map(([label, value], index) => ({ key: `h${index}`, label, value })),
    ...(report.heldOutAccess ? [{ key: "held", label: "Held-out access", value: report.heldOutAccess }] : []),
    ...(report.trialsSha256 ? [{ key: "sha", label: "Trials SHA-256", value: report.trialsSha256, mono: true }] : []),
    { key: "schema", label: "Report schema", value: report.schema, mono: true },
  ];
  return (
    <div className="min-w-0 space-y-3">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <StatusChip tone={outcome.tone}>{outcome.label}</StatusChip>
        {report.hypothesisId && <StatusChip tone="neutral">{report.hypothesisId}</StatusChip>}
      </div>
      {report.banner && <Notice tone="info">{report.banner}</Notice>}
      {verdict ? (
        <section aria-labelledby="riemann-lane-verdict" data-riemann-verdict className="min-w-0 space-y-2 rounded-lg border border-line bg-panel-2/30 p-2.5">
          <Kicker>Verdict</Kicker>
          <h3 id="riemann-lane-verdict" className="break-words text-lg font-semibold tracking-tight text-fg">{verdict.headline}</h3>
          <FactList rows={verdict.facts.map(([label, value], index) => ({ key: `v${index}`, label, value }))} />
          {verdict.summary && <DataTable table={verdict.summary} />}
        </section>
      ) : <FactList rows={record} />}
      {report.hypothesisStatement && <p className="break-words text-meta text-fg/90">{report.hypothesisStatement}</p>}
      {report.notAClaimOf.length > 0 && (
        <div><Kicker>Not a claim of</Kicker><ul className="mt-1 list-disc space-y-0.5 pl-4 text-meta text-muted">{report.notAClaimOf.map((item) => <li key={item}>{item}</li>)}</ul></div>
      )}
      <div className="min-w-0 space-y-2">
        {verdict && <Disclosure title={`Run record (${record.length} fields)`}><FactList rows={record} /></Disclosure>}
        {report.tables.length === 0 ? <p className="text-meta text-muted">The report records no per-method or per-family table.</p>
          : report.tables.map((table) => <Disclosure key={table.id} title={`${table.title} (${table.rows.length} ${table.rows.length === 1 ? "row" : "rows"})`}><DataTable table={table} heading={false} /></Disclosure>)}
        <Disclosure title={`Raw trials${report.trialCount !== null ? ` (${report.trialCount} recorded)` : ""}, paged, with CSV`}><TrialPages key={runId} runId={runId} lab={lab} expected={report.trialCount} /></Disclosure>
        {(report.claims.length > 0 || report.limitations.length > 0) && (
          <Disclosure title="Claims and limitations the report records">
            {report.claims.length > 0 && <div><Kicker>Claims the report makes</Kicker><FactList className="mt-1" rows={report.claims.map(([label, value]) => ({ key: label, label, value }))} /></div>}
            {report.limitations.length > 0 && <div><Kicker>Limitations the report records</Kicker><ul className="mt-1 list-disc space-y-0.5 pl-4 text-meta text-muted">{report.limitations.map((item) => <li key={item}>{item}</li>)}</ul></div>}
          </Disclosure>
        )}
      </div>
    </div>
  );
}

// ── Instruments ───────────────────────────────────────────────────────────────────────────────────────────────────

const AXIS = "var(--color-muted)";
const GRID = "var(--color-line)";

/** The ticks whose centred labels fit inside [0, width] without touching a neighbour's (a narrow card drops some). */
function visibleTicks(ticks: readonly number[], at: (t: number) => number, label: (t: number) => string, width: number): Set<number> {
  const spots = placeLabels(ticks, (t) => { const w = estimateTextWidth(label(t), 10); return [{ x: at(t) - w / 2, y: 0, w, h: 10 }]; }, { minX: 0, maxX: width, minY: 0, maxY: 10 }, [], 4);
  return new Set(ticks.filter((_, i) => spots[i] !== null));
}

function axisText(x: number, y: number, text: string, anchor: "start" | "middle" | "end" = "middle") {
  return <text x={x} y={y} fontSize={10.5} textAnchor={anchor} fill={AXIS}>{text}</text>;
}

/** Bytes per file: baseline → candidate dumbbells on a log byte axis, each file's (B) allowance marked. */
function BytesPerFile({ charts, nameOf }: { charts: CompressionCharts; nameOf: (fileId: string, artifactId: string | null) => string }) {
  const [ref, width] = useMeasuredWidth<HTMLDivElement>(560);
  const files = charts.files;
  if (files.length === 0) return <p className="text-meta text-muted">The report records no per-file sizes for these arms.</p>;
  const left = Math.min(150, width * 0.3);
  const right = 54;
  const rowH = 24;
  const top = 22;
  const height = top + files.length * rowH + 34;
  const values = files.flatMap((f) => [f.baselineBytes, f.candidateBytes, f.baselineBytes + (f.allowanceBytes ?? 0)]);
  const ticks = logTicks(Math.min(...values), Math.max(...values));
  const lo = Math.log10(ticks[0]);
  const hi = Math.log10(ticks[ticks.length - 1]);
  const x = (v: number) => left + ((Math.log10(Math.max(1, v)) - lo) / Math.max(1e-9, hi - lo)) * (width - left - right);
  const shownTicks = visibleTicks(ticks, x, byteTickLabel, width);
  return (
    <div ref={ref} className="min-w-0">
      <svg viewBox={`0 0 ${width} ${height}`} width="100%" height={height} className="block" role="img"
        aria-label={`Complete artifact bytes per file for ${files.length} files: ${shortArm(charts.baselineArmId ?? "baseline")} and ${shortArm(charts.candidateArmId ?? "candidate")}, log scale`}>
        {ticks.map((t) => <g key={t}><line x1={x(t)} x2={x(t)} y1={top - 6} y2={height - 30} stroke={GRID} strokeOpacity={0.45} />{shownTicks.has(t) && axisText(x(t), height - 16, byteTickLabel(t))}</g>)}
        {axisText((left + width - right) / 2, height - 3, "complete artifact bytes (log scale)")}
        {axisText(width - 4, 12, "A / Z", "end")}
        {files.map((f, i) => {
          const y = top + i * rowH + rowH / 2;
          const ratio = f.candidateBytes / f.baselineBytes;
          return (
            <g key={f.fileId}>
              <text x={left - 8} y={y + 3.5} fontSize={10.5} textAnchor="end" fill="var(--color-fg)">{nameOf(f.fileId, f.artifactId)}</text>
              <line x1={x(f.baselineBytes)} x2={x(f.candidateBytes)} y1={y} y2={y} stroke="var(--color-good)" strokeWidth={2} strokeOpacity={0.8} />
              {f.allowanceBytes !== null && <line x1={x(f.baselineBytes + f.allowanceBytes)} x2={x(f.baselineBytes + f.allowanceBytes)} y1={y - 6} y2={y + 6} stroke="var(--color-danger)" strokeWidth={1.5} />}
              <circle cx={x(f.baselineBytes)} cy={y} r={4.5} fill="var(--color-warm)" />
              <circle cx={x(f.candidateBytes)} cy={y} r={4.5} fill="var(--color-accent)" />
              <text x={width - 4} y={y + 3.5} fontSize={10.5} textAnchor="end" fill={f.within === false ? "var(--color-danger)" : ratio <= 1 ? "var(--color-good)" : "var(--color-warm)"}>{ratio.toFixed(3)}</text>
            </g>
          );
        })}
      </svg>
      <p className="mt-1 flex flex-wrap gap-x-4 text-meta text-muted"><span><span className="text-warm">●</span> {shortArm(charts.baselineArmId ?? "baseline")} (baseline)</span><span><span className="text-accent">●</span> {shortArm(charts.candidateArmId ?? "candidate")}</span>{files.some((f) => f.allowanceBytes !== null) && <span><span className="text-danger">|</span> (B) allowance max(⌈Z/100⌉, 64)</span>}<span>{files.length} files</span></p>
    </div>
  );
}

/** Size fraction against median encode time for every complete arm, the Pareto frontier dashed. */
function ParetoPlot({ arms }: { arms: readonly ArmPoint[] }) {
  const [ref, width] = useMeasuredWidth<HTMLDivElement>(480);
  const frame = chartFrame(width, { aspect: 0.62, minHeight: 240, maxHeight: 320, left: 50 });
  if (arms.length === 0) return <p className="text-meta text-muted">No complete arm to plot.</p>;
  const xAxis = chooseAxis(arms.map((a) => a.encodeMedianNs / 1e6), msTickLabel, 4);
  const yAxis = chooseAxis(arms.map((a) => a.sizeFraction), (v) => v.toFixed(2), 1e9);
  const x = (ms: number) => plotX(frame, xAxis.fraction(ms));
  const y = (v: number) => plotY(frame, yAxis.fraction(v));
  const frontier = arms.filter((a) => a.onFrontier).sort((a, b) => a.encodeMedianNs - b.encodeMedianNs);
  const bottom = frame.height - frame.bottom;
  /* Labels never cover each other or leave the plot: the candidate and baseline are placed first, then the frontier;
     a label with no free spot is dropped (its point keeps its <title>). The 2026-12-01 live pass had "zstd L3" printed
     over "wav.v1/identity" and "adaptive.v1/pcm" cut at the right edge. */
  const captionFull = "Pareto frontier · smaller and faster is down-left";
  const caption = estimateTextWidth(captionFull) <= frame.width - frame.left - frame.right - 40 ? captionFull : "Pareto frontier (dashed)";
  const captionBox: LabelBox = { x: frame.width - frame.right - estimateTextWidth(caption), y: frame.top, w: estimateTextWidth(caption), h: 13 };
  const named = arms.filter((a) => a.onFrontier || a.baseline || a.candidate).sort((a, b) => Number(b.candidate) - Number(a.candidate) || Number(b.baseline) - Number(a.baseline));
  const points: LabelBox[] = arms.map((a) => ({ x: x(a.encodeMedianNs / 1e6) - 4, y: y(a.sizeFraction) - 4, w: 8, h: 8 }));
  const placed = placeLabels(named, (a) => {
    const cx = x(a.encodeMedianNs / 1e6); const cy = y(a.sizeFraction); const w = estimateTextWidth(a.label); const h = 12;
    return [{ x: cx + 8, y: cy - 17, w, h }, { x: cx + 8, y: cy + 4, w, h }, { x: cx - 8 - w, y: cy - 17, w, h }, { x: cx - 8 - w, y: cy + 4, w, h }, { x: cx - w / 2, y: cy - 22, w, h }, { x: cx - w / 2, y: cy + 9, w, h }];
  }, { minX: frame.left, maxX: frame.width - 2, minY: 0, maxY: bottom }, [captionBox, ...points]);
  const labelOf = new Map(named.map((a, i) => [a.armId, placed[i]]));
  return (
    <div ref={ref} className="min-w-0">
      <svg viewBox={`0 0 ${frame.width} ${frame.height}`} width="100%" height={frame.height} className="block" role="img" aria-label={`Size fraction against median encode time for ${arms.length} arms; ${frontier.length} on the Pareto frontier`}>
        {xAxis.ticks.map((t) => <g key={t.value}><line x1={x(t.value)} x2={x(t.value)} y1={frame.top} y2={bottom} stroke={GRID} strokeOpacity={0.45} />{axisText(x(t.value), bottom + 15, t.label)}</g>)}
        {yAxis.ticks.map((t) => <g key={t.value}><line x1={frame.left} x2={frame.width - frame.right} y1={y(t.value)} y2={y(t.value)} stroke={GRID} strokeOpacity={0.45} />{axisText(frame.left - 6, y(t.value) + 3.5, t.label, "end")}</g>)}
        {axisText((frame.left + frame.width - frame.right) / 2, frame.height - 6, `encode time, median per trial${xAxis.kind === "log" ? " (log)" : ""}`)}
        <text x={12} y={(frame.top + bottom) / 2} fontSize={10.5} textAnchor="middle" fill={AXIS} transform={`rotate(-90 12 ${(frame.top + bottom) / 2})`}>size fraction (output ÷ input)</text>
        <polyline points={frontier.map((a) => `${x(a.encodeMedianNs / 1e6)},${y(a.sizeFraction)}`).join(" ")} fill="none" stroke="var(--color-good)" strokeDasharray="4 3" />
        {arms.map((a) => {
          const cx = x(a.encodeMedianNs / 1e6);
          const cy = y(a.sizeFraction);
          const spot = labelOf.get(a.armId) ?? null;
          const fill = a.candidate ? "var(--color-accent)" : a.baseline ? "var(--color-warm)" : a.research ? "var(--color-brand-violet)" : "var(--color-good)";
          return (
            <g key={a.armId}>
              <title>{`${armLabel(a.armId)}: ${a.sizeFraction.toFixed(4)} of the input, encode median ${msTickLabel(a.encodeMedianNs / 1e6)}`}</title>
              <circle cx={cx} cy={cy} r={a.candidate || a.baseline ? 6 : 4} fill={fill} stroke="var(--color-bg)" strokeWidth={1.5} />
              {spot && <text x={spot.box.x} y={spot.box.y + 9.5} fontSize={10.5} fill={a.candidate || a.baseline ? "var(--color-fg)" : AXIS}>{a.label}</text>}
            </g>
          );
        })}
        <text x={frame.width - frame.right} y={frame.top + 10} fontSize={10.5} textAnchor="end" fill="var(--color-good)">{caption}</text>
      </svg>
    </div>
  );
}

/**
 * The width of a bar chart's label column: room for the longest label, within 80 px and 45% of the chart. Arm names run
 * to ~27 characters ("wav.v1/none/lift53x4/planes"); a fixed 150 px column cut them at the left edge ("vav.v1/…") in
 * the 2026-12-01 live pass. A label longer than the column still fits, cut with an ellipsis.
 */
function labelColumn(labels: readonly string[], width: number): number {
  const longest = Math.max(0, ...labels.map((label) => estimateTextWidth(label)));
  return Math.round(Math.max(80, Math.min(longest + 12, width * 0.45)));
}

/** Encode (cyan) and decode (violet) medians per arm with p95 whiskers, log time axis. */
function LatencyBars({ arms }: { arms: readonly ArmPoint[] }) {
  const [ref, width] = useMeasuredWidth<HTMLDivElement>(480);
  if (arms.length === 0) return <p className="text-meta text-muted">No complete arm was timed.</p>;
  const left = labelColumn(arms.map((r) => r.label), width);
  const right = 14;
  const rowH = 20;
  const top = 6;
  const height = top + arms.length * rowH + 30;
  const values = arms.flatMap((a) => [a.encodeMedianNs, a.encodeP95Ns, a.decodeMedianNs, a.decodeP95Ns].filter((v) => v > 0)).map((ns) => ns / 1e6);
  const ticks = logTicks(Math.min(...values), Math.max(...values));
  const lo = Math.log10(ticks[0]);
  const hi = Math.log10(ticks[ticks.length - 1]);
  const x = (ms: number) => left + ((Math.log10(Math.max(ticks[0], ms)) - lo) / Math.max(1e-9, hi - lo)) * (width - left - right);
  const samples = arms[0]?.samples ?? 0;
  const shownTicks = visibleTicks(ticks, x, msTickLabel, width);
  return (
    <div ref={ref} className="min-w-0">
      <svg viewBox={`0 0 ${width} ${height}`} width="100%" height={height} className="block" role="img" aria-label={`Encode and decode median time per arm with p95 whiskers, ${samples} timed samples per arm`}>
        {ticks.map((t) => <g key={t}><line x1={x(t)} x2={x(t)} y1={top} y2={height - 26} stroke={GRID} strokeOpacity={0.45} />{shownTicks.has(t) && axisText(x(t), height - 12, msTickLabel(t))}</g>)}
        {arms.map((a, i) => {
          const y = top + i * rowH;
          return (
            <g key={a.armId}>
              <text x={left - 6} y={y + 11} fontSize={10.5} textAnchor="end" fill={a.candidate || a.baseline ? "var(--color-fg)" : AXIS}><title>{armLabel(a.armId)}</title>{fitText(a.label, left - 10)}</text>
              <rect x={left} y={y + 2} width={Math.max(1, x(a.encodeMedianNs / 1e6) - left)} height={7} rx={2} fill="var(--color-accent)" />
              <line x1={x(a.encodeMedianNs / 1e6)} x2={x(a.encodeP95Ns / 1e6)} y1={y + 5.5} y2={y + 5.5} stroke="var(--color-accent)" strokeOpacity={0.6} />
              <rect x={left} y={y + 10} width={Math.max(1, x(a.decodeMedianNs / 1e6) - left)} height={6} rx={2} fill="var(--color-brand-violet)" />
              <line x1={x(a.decodeMedianNs / 1e6)} x2={x(a.decodeP95Ns / 1e6)} y1={y + 13} y2={y + 13} stroke="var(--color-brand-violet)" strokeOpacity={0.6} />
            </g>
          );
        })}
      </svg>
      <p className="text-meta text-muted"><span className="text-accent">■</span> encode median (whisker p95) · <span className="text-[#c4b5fd]">■</span> decode median · {samples} timed samples per arm{arms.some((a) => !a.tailReliable) ? " — tails not reliable (n < 100)" : ""}.</p>
    </div>
  );
}

/** Paired size ratio against the baseline with its bootstrap interval, one row per arm; 1 is the baseline. */
function ForestPlot({ rows, baseline, confidence, iterations }: { rows: readonly ForestRow[]; baseline: string | null; confidence: number | null; iterations: number | null }) {
  const [ref, width] = useMeasuredWidth<HTMLDivElement>(480);
  if (rows.length === 0) return <p className="text-meta text-muted">No arm has a computed paired interval.</p>;
  const left = labelColumn(rows.map((r) => r.label), width);
  const right = 14;
  const rowH = 18;
  const top = 18;
  const height = top + rows.length * rowH + 30;
  const values = rows.flatMap((r) => [r.low, r.high, 1]);
  const lo = Math.log2(Math.min(...values) * 0.95);
  const hi = Math.log2(Math.max(...values) * 1.05);
  const x = (v: number) => left + ((Math.log2(v) - lo) / Math.max(1e-9, hi - lo)) * (width - left - right);
  const ticks = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4].filter((t) => Math.log2(t) >= lo && Math.log2(t) <= hi);
  const shownTicks = visibleTicks([1, ...ticks.filter((t) => t !== 1)], x, (t) => `${t}×`, width); // 1× (the baseline) first
  return (
    <div ref={ref} className="min-w-0">
      <svg viewBox={`0 0 ${width} ${height}`} width="100%" height={height} className="block" role="img" aria-label={`Paired size ratio against ${baseline ?? "the baseline"} with ${confidence !== null ? `${Math.round(confidence * 100)}%` : "stated"} bootstrap intervals for ${rows.length} arms`}>
        {ticks.map((t) => <g key={t}><line x1={x(t)} x2={x(t)} y1={top} y2={height - 26} stroke={GRID} strokeOpacity={0.4} />{shownTicks.has(t) && axisText(x(t), height - 12, `${t}×`)}</g>)}
        <line x1={x(1)} x2={x(1)} y1={top - 6} y2={height - 26} stroke="var(--color-warm)" strokeDasharray="3 3" />
        {axisText(x(1) + 4, top - 8, `= ${baseline ? shortArm(baseline) : "baseline"}`, "start")}
        {rows.map((r, i) => {
          const y = top + i * rowH + rowH / 2;
          const color = r.candidate ? "var(--color-accent)" : r.high < 1 ? "var(--color-good)" : r.low > 1 ? "var(--color-danger)" : AXIS;
          return (
            <g key={r.armId}>
              <title>{`${armLabel(r.armId)}: ${r.estimate.toFixed(4)} [${r.low.toFixed(4)}, ${r.high.toFixed(4)}] over ${r.groups} source groups`}</title>
              <text x={left - 6} y={y + 3.5} fontSize={10.5} textAnchor="end" fill={r.candidate ? "var(--color-fg)" : AXIS}>{fitText(r.label, left - 10)}</text>
              <line x1={x(r.low)} x2={x(r.high)} y1={y} y2={y} stroke={color} strokeWidth={1.6} />
              <circle cx={x(r.estimate)} cy={y} r={r.candidate ? 5 : 3.5} fill={r.candidate ? color : "var(--color-fg)"} />
            </g>
          );
        })}
      </svg>
      <p className="text-meta text-muted">Geometric mean of per-file size ratios, {confidence !== null ? `${Math.round(confidence * 100)}%` : "stated"} paired bootstrap over {rows[0].groups} source groups{iterations ? ` (${iterations.toLocaleString("en-US")} iterations)` : ""}. Descriptive only: where a hypothesis has a frozen rule, the rule decides.</p>
    </div>
  );
}

function ArithPlot({ charts }: { charts: ArithCharts }) {
  const [ref, width] = useMeasuredWidth<HTMLDivElement>(480);
  if (charts.widths.length === 0) return <p className="text-meta text-muted">The report records no widths at decades.</p>;
  const frame = chartFrame(width, { aspect: 0.5, minHeight: 220, maxHeight: 300, left: 58 });
  /* Both axes in powers of ten (the y axis printed "1e-20 … 1e4" beside a 10⁰ … 10⁷ x axis until 2026-12-01). */
  const decade = (v: number) => `10${superscriptInt(Math.round(Math.log10(v)))}`;
  const xAxis = chooseAxis(charts.widths.map((w) => w.x), decade, 2);
  const ys = charts.widths.flatMap((w) => [w.candidate, ...(w.control !== null && w.control > 0 ? [w.control] : [])]);
  const yAxis = chooseAxis(ys, (v) => (Math.abs(Math.log10(v) - Math.round(Math.log10(v))) < 1e-9 ? decade(v) : v.toExponential(0).replace("e+", "e")), 2);
  const x = (v: number) => plotX(frame, xAxis.fraction(v));
  const y = (v: number) => plotY(frame, yAxis.fraction(v));
  const bottom = frame.height - frame.bottom;
  return (
    <div ref={ref} className="min-w-0">
      <svg viewBox={`0 0 ${frame.width} ${frame.height}`} width="100%" height={frame.height} className="block" role="img" aria-label="Enclosure width of the Schoenfeld interval and the exact control's width bound at each decade, log axes">
        {xAxis.ticks.map((t) => <g key={t.value}><line x1={x(t.value)} x2={x(t.value)} y1={frame.top} y2={bottom} stroke={GRID} strokeOpacity={0.4} />{axisText(x(t.value), bottom + 15, t.label)}</g>)}
        {yAxis.ticks.filter((_, i, all) => all.length < 8 || i % 3 === 0).map((t) => <g key={t.value}><line x1={frame.left} x2={frame.width - frame.right} y1={y(t.value)} y2={y(t.value)} stroke={GRID} strokeOpacity={0.4} />{axisText(frame.left - 6, y(t.value) + 3.5, t.label, "end")}</g>)}
        <polyline points={charts.widths.map((w) => `${x(w.x)},${y(w.candidate)}`).join(" ")} fill="none" stroke="var(--color-accent)" strokeWidth={2} />
        {charts.widths.map((w) => <circle key={w.x} cx={x(w.x)} cy={y(w.candidate)} r={3.5} fill="var(--color-accent)" />)}
        {charts.widths.some((w) => w.control !== null && w.control > 0) && <polyline points={charts.widths.filter((w) => w.control !== null && w.control > 0).map((w) => `${x(w.x)},${y(w.control as number)}`).join(" ")} fill="none" stroke="var(--color-warm)" strokeWidth={2} />}
        {axisText((frame.left + frame.width - frame.right) / 2, frame.height - 6, "x (log scale)")}
        <text x={frame.width - frame.right} y={frame.top + 10} fontSize={10.5} textAnchor="end" fill="var(--color-accent)">enclosure width 2B(x)</text>
        <text x={frame.width - frame.right} y={bottom - 6} fontSize={10.5} textAnchor="end" fill="var(--color-warm)">exact ψ control, width bound (64-bit)</text>
      </svg>
    </div>
  );
}

/**
 * P08 follow-ons: per group, how far toward the certified bound the search actually went (observed ÷ bound, log axis),
 * the largest as a dot and the mean as a tick; the bound itself is the line at 1. A ratio is a report display value.
 */
function ConseqPlot({ charts }: { charts: ConseqCharts }) {
  const [ref, width] = useMeasuredWidth<HTMLDivElement>(480);
  if (charts.groups.length === 0) return <p className="text-meta text-muted">The report records no groups.</p>;
  const groups = charts.groups;
  const rowH = 22;
  const labelW = Math.min(170, Math.max(96, Math.round(width * 0.3)));
  const frame = { left: labelW, right: 14, top: 18, height: 18 + groups.length * rowH + 30 };
  const values = [1, ...groups.flatMap((g) => [g.maxRatio, ...(g.meanRatio && g.meanRatio > 0 ? [g.meanRatio] : []), ...(g.controlRatio && g.controlRatio > 0 ? [g.controlRatio] : [])])];
  const lo = Math.floor(Math.log10(Math.min(...values)));
  const hi = Math.max(0, Math.ceil(Math.log10(Math.max(...values))));
  const span = Math.max(1, hi - lo);
  const x = (v: number) => frame.left + ((Math.log10(v) - lo) / span) * (width - frame.left - frame.right);
  const decade = (e: number) => `10${superscriptInt(e)}`;
  const ticks = Array.from({ length: span + 1 }, (_, i) => lo + i).filter((e, i, all) => all.length <= 8 || i % Math.ceil(all.length / 8) === 0 || e === 0);
  const bottom = frame.top + groups.length * rowH;
  return (
    <div ref={ref} className="min-w-0">
      <svg viewBox={`0 0 ${width} ${frame.height}`} width="100%" height={frame.height} className="block" role="img" aria-label={`Observed stop as a share of the certified bound for ${groups.length} groups, log axis; the bound is 1`}>
        {ticks.map((e) => <g key={e}><line x1={x(10 ** e)} x2={x(10 ** e)} y1={frame.top - 4} y2={bottom} stroke={GRID} strokeOpacity={e === 0 ? 0 : 0.35} />{axisText(x(10 ** e), bottom + 14, decade(e))}</g>)}
        <line x1={x(1)} x2={x(1)} y1={frame.top - 8} y2={bottom} stroke="var(--color-danger)" strokeWidth={1.5} />
        <text x={x(1) - 4} y={frame.top - 8} fontSize={10.5} textAnchor="end" fill="var(--color-danger)">certified bound</text>
        {groups.map((g, i) => {
          const cy = frame.top + i * rowH + rowH / 2;
          return (
            <g key={g.group}>
              <text x={frame.left - 8} y={cy + 3.5} fontSize={10.5} textAnchor="end" fill="var(--color-muted)">{fitText(g.group, labelW - 12, 10.5)}</text>
              <line x1={x(10 ** lo)} x2={x(g.maxRatio)} y1={cy} y2={cy} stroke={GRID} strokeOpacity={0.5} />
              {g.controlRatio && g.controlRatio > 0 && <rect x={x(g.controlRatio) - 3} y={cy - 3} width={6} height={6} fill="none" stroke="var(--color-warm)" strokeWidth={1.2}><title>{`${g.group}: largest ratio to the secondary bound ${g.controlRatio.toPrecision(3)}`}</title></rect>}
              {g.meanRatio && g.meanRatio > 0 && <line x1={x(g.meanRatio)} x2={x(g.meanRatio)} y1={cy - 6} y2={cy + 6} stroke="var(--color-accent)" strokeWidth={1.5} />}
              <circle cx={x(g.maxRatio)} cy={cy} r={4} fill={g.failures ? "var(--color-danger)" : "var(--color-accent)"}><title>{`${g.group}: ${g.instances.toLocaleString("en-US")} instances, largest ratio ${g.maxRatio.toPrecision(3)}${g.meanRatio ? `, mean ${g.meanRatio.toPrecision(3)}` : ""}`}</title></circle>
            </g>
          );
        })}
        {axisText((frame.left + width - frame.right) / 2, frame.height - 4, "observed ÷ certified bound (log scale)")}
      </svg>
      <p className="flex flex-wrap gap-x-4 text-meta text-muted">
        <span><span className="text-accent">●</span> largest · <span className="text-accent">|</span> mean</span>
        {charts.controlBoundLabel && <span><span className="text-warm">□</span> largest against {charts.controlBoundLabel}</span>}
        <span>Left of the line is inside the bound; the bound proves where the search must stop, it does not make it stop sooner.</span>
      </p>
    </div>
  );
}

const METHOD_HUES: readonly Hue[] = ["accent", "violet", "warm", "good", "danger"];

function PrimPlot({ charts }: { charts: PrimCharts }) {
  const [ref, width] = useMeasuredWidth<HTMLDivElement>(480);
  if (charts.series.length === 0) return <p className="text-meta text-muted">The report records no per-method times.</p>;
  const frame = chartFrame(width, { aspect: 0.5, minHeight: 220, maxHeight: 300, left: 58 });
  const bands = charts.bands.map((b) => b.band);
  const xMin = Math.min(...bands);
  const xMax = Math.max(...bands);
  const values = charts.series.flatMap((s) => s.points.flatMap((p) => [p.low, p.high])).map((ns) => ns / 1e6);
  const yAxis = chooseAxis(values, msTickLabel, 2);
  const x = (band: number) => plotX(frame, xMax === xMin ? 0.5 : (band - xMin) / (xMax - xMin));
  const y = (ms: number) => plotY(frame, yAxis.fraction(ms));
  const bottom = frame.height - frame.bottom;
  return (
    <div ref={ref} className="min-w-0">
      <svg viewBox={`0 0 ${frame.width} ${frame.height}`} width="100%" height={frame.height} className="block" role="img" aria-label={`Per-class median time range per method by bit length for ${charts.series.length} methods, log time axis`}>
        {bands.map((b) => <g key={b}><line x1={x(b)} x2={x(b)} y1={frame.top} y2={bottom} stroke={GRID} strokeOpacity={0.35} />{axisText(x(b), bottom + 15, String(b))}</g>)}
        {yAxis.ticks.map((t) => <g key={t.value}><line x1={frame.left} x2={frame.width - frame.right} y1={y(t.value)} y2={y(t.value)} stroke={GRID} strokeOpacity={0.4} />{axisText(frame.left - 6, y(t.value) + 3.5, t.label, "end")}</g>)}
        {charts.series.map((s, i) => {
          const color = HUE_VAR[METHOD_HUES[i % METHOD_HUES.length]];
          const upper = s.points.map((p) => `${x(p.band)},${y(p.high / 1e6)}`);
          const lower = [...s.points].reverse().map((p) => `${x(p.band)},${y(p.low / 1e6)}`);
          return <g key={s.method}><polygon points={[...upper, ...lower].join(" ")} fill={color} fillOpacity={0.22} stroke={color} strokeWidth={1.2} /></g>;
        })}
        {axisText((frame.left + frame.width - frame.right) / 2, frame.height - 6, "bit length of n")}
      </svg>
      <p className="flex flex-wrap gap-x-4 text-meta text-muted">{charts.series.map((s, i) => <span key={s.method}><span style={{ color: HUE_VAR[METHOD_HUES[i % METHOD_HUES.length]] }}>■</span> {s.method}</span>)}<span>band = range of the per-class medians (never a median of medians)</span></p>
    </div>
  );
}

const BASIS_HUES: Readonly<Record<string, string>> = { "raw-zstd": "var(--color-warm)", none: "#7c86b8", dct: "var(--color-good)", fourier: "#5b8cff", lpc: "var(--color-brand-violet)", random: "#8b93b8", zeta: "#ff6fa8" };

function SpectralPlot({ charts }: { charts: SpectralCharts }) {
  const [ref, width] = useMeasuredWidth<HTMLDivElement>();
  if (charts.families.length === 0) return <p className="text-meta text-muted">The report records no development selections.</p>;
  const narrow = width < 640;
  const left = narrow ? 92 : 140;
  const right = narrow ? 8 : 150;
  const rowH = 44;
  const top = 26;
  const height = top + charts.families.length * rowH + 30;
  const ratios = charts.families.flatMap((f) => f.bases.map((b) => b.ratio));
  const lo = Math.max(0, Math.floor(Math.min(...ratios) * 10) / 10 - 0.05);
  const hi = Math.max(1.05, Math.ceil(Math.max(...ratios) * 10) / 10 + 0.05);
  const x = (v: number) => left + ((v - lo) / (hi - lo)) * (width - left - right);
  const ticks: number[] = [];
  for (let t = Math.ceil(lo * 5) / 5; t <= hi; t += 0.2) ticks.push(Number(t.toFixed(1)));
  const bases = [...new Set(charts.families.flatMap((f) => f.bases.map((b) => b.basis)))];
  return (
    <div ref={ref} className="min-w-0">
      <p className="mb-1 flex flex-wrap gap-x-3 text-meta text-muted">{bases.map((basis) => <span key={basis}><span style={{ color: BASIS_HUES[basis] ?? AXIS }}>{basis === "zeta" ? "◆" : "●"}</span> {basis === "zeta" ? "ζ-ordinate basis" : basis}</span>)}</p>
      <svg viewBox={`0 0 ${width} ${height}`} width="100%" height={height} className="block" role="img" aria-label={`Development bytes ÷ input bytes for every basis per family; the ζ basis rank per family`}>
        {ticks.map((t) => <g key={t}><line x1={x(t)} x2={x(t)} y1={top - 8} y2={height - 26} stroke={t === 1 ? "var(--color-fg)" : GRID} strokeOpacity={t === 1 ? 0.5 : 0.35} strokeDasharray={t === 1 ? "3 3" : undefined} />{axisText(x(t), height - 12, t.toFixed(1))}</g>)}
        {axisText(x(1), top - 12, "no compression")}
        {charts.families.map((f, i) => {
          const y = top + i * rowH + rowH / 2;
          return (
            <g key={f.family}>
              {f.designedControl && <rect x={2} y={y - rowH / 2 + 2} width={width - 4} height={rowH - 4} rx={8} fill="rgba(44,239,199,0.06)" stroke="rgba(44,239,199,0.35)" />}
              <text x={left - 8} y={y - 1} fontSize={11} textAnchor="end" fill="var(--color-fg)">{f.family}</text>
              <text x={left - 8} y={y + 12} fontSize={9.5} textAnchor="end" fill={AXIS}>{f.designedControl ? "positive control" : "development"}</text>
              <line x1={left} x2={width - right} y1={y} y2={y} stroke={GRID} strokeOpacity={0.3} />
              {f.bases.filter((b) => b.basis !== "zeta").map((b) => <circle key={b.basis} cx={x(b.ratio)} cy={y} r={4} fill={BASIS_HUES[b.basis] ?? AXIS}><title>{`${b.basis}: ${b.ratio.toFixed(3)}`}</title></circle>)}
              {f.bases.filter((b) => b.basis === "zeta").map((b) => <rect key="zeta" x={x(b.ratio) - 5} y={y - 5} width={10} height={10} transform={`rotate(45 ${x(b.ratio)} ${y})`} fill={BASIS_HUES.zeta}><title>{`ζ basis: ${b.ratio.toFixed(3)}`}</title></rect>)}
              {!narrow && f.zetaRank !== null && <text x={width - right + 10} y={y - 1} fontSize={11} fontWeight={600} fill={f.zetaRank === 1 ? "var(--color-good)" : "#ff6fa8"}>ζ basis rank {f.zetaRank} of {f.basisCount}</text>}
              {!narrow && f.best && <text x={width - right + 10} y={y + 12} fontSize={9.5} fill={AXIS}>best: {f.best.basis} {f.best.ratio.toFixed(3)}</text>}
            </g>
          );
        })}
        {axisText((left + width - right) / 2, height - 1, "development stream bytes ÷ input bytes (lower is better)")}
      </svg>
      {narrow && <ul className="mt-1 space-y-0.5 text-meta text-muted">{charts.families.map((f) => <li key={f.family}>{f.family}: ζ rank {f.zetaRank ?? "—"} of {f.basisCount}{f.best ? ` · best ${f.best.basis} ${f.best.ratio.toFixed(3)}` : ""}</li>)}</ul>}
    </div>
  );
}

// ── Mini charts for the shelf ─────────────────────────────────────────────────────────────────────────────────────

function MiniChart({ body, lane }: { body: unknown; lane: string }) {
  const w = 220;
  const h = 70;
  if (/^H-CMP-/.test(lane)) {
    const c = compressionCharts(body, lane);
    const files = c?.files ?? [];
    if (!files.length) return null;
    const max = Math.max(1.05, ...files.map((f) => f.candidateBytes / f.baselineBytes));
    const bw = w / files.length;
    return <svg viewBox={`0 0 ${w} ${h}`} width="100%" height={h} aria-hidden className="block"><line x1={0} x2={w} y1={h - (1 / max) * (h - 4)} y2={h - (1 / max) * (h - 4)} stroke="var(--color-warm)" strokeDasharray="3 3" />{files.map((f, i) => { const r = f.candidateBytes / f.baselineBytes; return <rect key={f.fileId} x={i * bw + bw * 0.2} y={h - (r / max) * (h - 4)} width={bw * 0.6} height={(r / max) * (h - 4)} rx={2} fill={f.within === false ? "var(--color-danger)" : "var(--color-accent)"} />; })}</svg>;
  }
  if (lane === "H-SPEC-1") {
    const c = spectralCharts(body);
    const fam = c?.families ?? [];
    if (!fam.length) return null;
    const n = Math.max(...fam.map((f) => f.basisCount));
    return <svg viewBox={`0 0 ${w} ${h}`} width="100%" height={h} aria-hidden className="block">{fam.map((f, i) => { const xx = 10 + (i / Math.max(1, fam.length - 1)) * (w - 20); const yy = 6 + (((f.zetaRank ?? n) - 1) / Math.max(1, n - 1)) * (h - 12); return <g key={f.family}><line x1={xx} x2={xx} y1={4} y2={h - 4} stroke={GRID} strokeOpacity={0.4} /><rect x={xx - 4} y={yy - 4} width={8} height={8} transform={`rotate(45 ${xx} ${yy})`} fill={f.zetaRank === 1 ? "var(--color-good)" : "#ff6fa8"} /></g>; })}</svg>;
  }
  if (lane === "H-PRIM-1") {
    const c = primCharts(body);
    if (!c?.series.length) return null;
    const vals = c.series.flatMap((s) => s.points.map((p) => p.high)).filter((v) => v > 0);
    const lo = Math.log10(Math.min(...vals));
    const hi = Math.log10(Math.max(...vals));
    const bands = c.bands.map((b) => b.band);
    const bx = (b: number) => 4 + ((b - Math.min(...bands)) / Math.max(1, Math.max(...bands) - Math.min(...bands))) * (w - 8);
    return <svg viewBox={`0 0 ${w} ${h}`} width="100%" height={h} aria-hidden className="block">{c.series.map((s, i) => <polyline key={s.method} fill="none" stroke={HUE_VAR[METHOD_HUES[i % METHOD_HUES.length]]} strokeWidth={1.4} points={s.points.map((p) => `${bx(p.band)},${h - 4 - ((Math.log10(p.high) - lo) / Math.max(1e-9, hi - lo)) * (h - 8)}`).join(" ")} />)}</svg>;
  }
  if (lane === "H-ARITH-1") {
    const c = arithCharts(body);
    if (!c?.widths.length) return null;
    const vals = c.widths.flatMap((x) => [x.candidate, ...(x.control && x.control > 0 ? [x.control] : [])]);
    const lo = Math.log10(Math.min(...vals));
    const hi = Math.log10(Math.max(...vals));
    const px = (i: number) => 4 + (i / Math.max(1, c.widths.length - 1)) * (w - 8);
    const py = (v: number) => h - 4 - ((Math.log10(v) - lo) / Math.max(1e-9, hi - lo)) * (h - 8);
    return <svg viewBox={`0 0 ${w} ${h}`} width="100%" height={h} aria-hidden className="block"><polyline fill="none" stroke="var(--color-accent)" strokeWidth={1.6} points={c.widths.map((x, i) => `${px(i)},${py(x.candidate)}`).join(" ")} />{c.widths.some((x) => x.control && x.control > 0) && <polyline fill="none" stroke="var(--color-warm)" strokeWidth={1.6} points={c.widths.filter((x) => x.control && x.control > 0).map((x, i) => `${px(i)},${py(x.control as number)}`).join(" ")} />}</svg>;
  }
  const conseq = conseqCharts(body);
  if (conseq?.groups.length) {
    const lo = Math.min(0, ...conseq.groups.map((g) => Math.floor(Math.log10(g.maxRatio))));
    const px = (i: number) => 6 + (i / Math.max(1, conseq.groups.length - 1)) * (w - 12);
    const py = (v: number) => h - 4 - ((Math.log10(v) - lo) / Math.max(1, -lo)) * (h - 8);
    return <svg viewBox={`0 0 ${w} ${h}`} width="100%" height={h} aria-hidden className="block"><line x1={0} x2={w} y1={py(1)} y2={py(1)} stroke="var(--color-danger)" strokeDasharray="3 3" />{conseq.groups.map((g, i) => <circle key={g.group} cx={px(i)} cy={py(g.maxRatio)} r={2.6} fill={g.failures ? "var(--color-danger)" : "var(--color-accent)"} />)}</svg>;
  }
  return null;
}

// ── Selection ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** A run record as a results entry, for a server without GET /results: its state, no verdict read. */
function entryFromRun(run: RunRecord): ResultEntry {
  return {
    runId: run.runId, kind: isExperimentRun(run) ? "experiment" : run.operation ?? "run", lane: run.hypothesisId ?? (isExperimentRun(run) ? "H-CMP-1" : run.operation ?? "run"),
    hypothesisId: run.hypothesisId ?? null, purpose: null, executionState: run.state, hypothesisResult: null, hypothesisResultBasis: null, reportVerified: null,
    headline: [], completedAt: run.updatedAt ?? null, reason: run.reason ? { code: run.reason.code, message: run.reason.message } : null,
    userDefined: /^U-/.test(run.hypothesisId ?? ""), userCriterion: null,
  };
}

type Filter = "all" | "qualification" | "development" | "refused";

/** A run's purpose in words; a custom research run is user-defined and never called a qualification. */
function purposeWords(item: Pick<ResultEntry, "purpose" | "userDefined">): string {
  if (item.userDefined) return item.purpose === "qualification" ? "user-defined · held-out" : "user-defined";
  return item.purpose ?? "run";
}

function ResultsTimeline({ items, chosen, onRun, filter, onFilter }: { items: readonly ResultEntry[]; chosen: string | null; onRun: (runId: string) => void; filter: Filter; onFilter: (f: Filter) => void }) {
  const [ref, width] = useMeasuredWidth<HTMLDivElement>(900);
  const shown = items.filter((item) => filter === "all" ? true : filter === "refused" ? item.executionState !== "completed" : item.purpose === filter && !(filter === "qualification" && item.userDefined));
  const timeline = resultTimeline(shown);
  const completed = shown.filter((i) => i.executionState === "completed").length;
  const refused = shown.length - completed;
  const left = width < 560 ? 76 : 150;
  const right = 16;
  const plotW = Math.max(60, width - left - right);
  const height = 132;
  const laneY = { completed: 46, refused: 96 };
  /* Each completed run's label (its hypothesis and, when wide, its verdict) takes a free row above or below the lane;
     a label with no free spot falls back to its id alone, then to no label (the mark keeps its aria-label). The
     2026-12-01 live pass printed "H-ARITH-1", "H-SPEC-1 inconclusive" and "H-CMP-1 no verdict" over one another: the
     width was estimated from the id while the verdict was drawn after it. The chosen run is placed first. */
  const tickLabel = new Map(timeline.ticks.map((t) => [t.at, t.label]));
  const shownTimes = visibleTicks(timeline.ticks.map((t) => t.at), (at) => left + at * plotW, (at) => tickLabel.get(at) ?? "", width);
  const completedMarks = timeline.marks.filter((m) => m.lane === "completed");
  const order = [...completedMarks].sort((a, b) => Number(b.runId === chosen) - Number(a.runId === chosen) || a.at - b.at);
  const labelText = (m: (typeof completedMarks)[number]) => {
    const id = `${m.item.hypothesisId ?? m.item.lane}`;
    const verdict = width >= 900 ? hypothesisVerdict(m.item).label.toLowerCase() : "";
    return { id, verdict };
  };
  const rows = [laneY.completed - 24, laneY.completed + 16, laneY.completed - 38];
  const spots = placeLabels(order, (m) => {
    const cx = left + m.at * plotW;
    const { id, verdict } = labelText(m);
    const out: LabelBox[] = [];
    for (const text of verdict ? [`${id} ${verdict}`, id] : [id]) {
      const w = estimateTextWidth(text);
      for (const top of rows) out.push({ x: Math.min(cx - w / 2, width - 2 - w), y: top, w, h: 13 });
    }
    return out;
  }, { minX: left - 40, maxX: width, minY: 0, maxY: laneY.refused - 12 }, [{ x: 0, y: laneY.completed - 14, w: left - 44, h: 30 }]);
  const spotOf = new Map(order.map((m, i) => [m.runId, spots[i]]));
  return (
    <Cell id="riemann-results" title={`Results · this installation`} hue="accent"
      meta={<Segmented label="Show runs" value={filter} onChange={onFilter} options={[{ id: "all", label: "all" }, { id: "qualification", label: "qualification" }, { id: "development", label: "development" }, { id: "refused", label: "refused" }]} />}>
      <p className="text-sm font-semibold text-fg">{shown.length} {shown.length === 1 ? "run" : "runs"}: {completed} completed, {refused} refused or ended before a result — and what each one says about its hypothesis</p>
      <div ref={ref} className="mt-2 min-w-0">
        <svg viewBox={`0 0 ${width} ${height}`} width="100%" height={height} className="block" role="group" aria-label={`Results timeline: ${completed} completed runs and ${refused} refused, failed or cancelled runs on separate lanes${timeline.start ? `, ${timeline.start} to ${timeline.end}` : ""}`}>
          <text x={4} y={laneY.completed - 2} fontSize={12} fontWeight={650} fill="var(--color-fg)">Completed</text>
          <text x={4} y={laneY.completed + 12} fontSize={10} fill={AXIS}>{width < 560 ? "executed" : "executed · evidence verified"}</text>
          <text x={4} y={laneY.refused - 2} fontSize={12} fontWeight={650} fill="var(--color-danger)">Refused</text>
          <text x={4} y={laneY.refused + 12} fontSize={10} fill={AXIS}>{width < 560 ? "not results" : "never started · not results"}</text>
          <line x1={left} x2={left + plotW} y1={laneY.completed} y2={laneY.completed} stroke="var(--color-line-strong)" strokeOpacity={0.6} />
          <line x1={left} x2={left + plotW} y1={laneY.refused} y2={laneY.refused} stroke="var(--color-danger)" strokeOpacity={0.4} strokeDasharray="2 4" />
          {timeline.ticks.filter((t) => shownTimes.has(t.at)).map((t) => <text key={t.at} x={left + t.at * plotW} y={height - 4} fontSize={10} textAnchor="middle" fill={AXIS}>{t.label}</text>)}
          {timeline.clusters.map((c) => (
            <g key={c.from}>
              <rect x={left + c.from * plotW - 5} y={laneY.refused - 5} width={Math.max(10, (c.to - c.from) * plotW + 10)} height={10} rx={3} fill="none" stroke="var(--color-danger)" />
              {width >= 560 && <text x={left + c.to * plotW + 10} y={laneY.refused + 4} fontSize={10.5} fill="var(--color-danger)">{`${c.count} ${c.count === 1 ? "run" : "runs"} refused${c.reason ? `: ${c.reason.length > 90 ? `${c.reason.slice(0, 89)}…` : c.reason}` : ""}`}</text>}
            </g>
          ))}
          {completedMarks.map((m) => {
            const cx = left + m.at * plotW;
            const on = m.runId === chosen;
            const verdict = hypothesisVerdict(m.item);
            const { id: label, verdict: verdictText } = labelText(m);
            const spot = spotOf.get(m.runId) ?? null;
            const showVerdict = spot !== null && verdictText !== "" && spot.candidate < rows.length;
            const select = () => onRun(m.runId);
            return (
              <g key={m.runId} role="button" tabIndex={0} aria-pressed={on} aria-label={`${label}, ${purposeWords(m.item)}, ${verdict.label}${m.item.completedAt ? `, ${m.item.completedAt.slice(11, 16)} UTC` : ""}`}
                onClick={select} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); select(); } }} className="cursor-pointer outline-none [&:focus-visible>.ring]:stroke-accent">
                <circle className="ring" cx={cx} cy={laneY.completed} r={on ? 10 : 7} fill="transparent" stroke={on ? "var(--color-accent)" : "transparent"} strokeWidth={2} />
                <circle cx={cx} cy={laneY.completed} r={on ? 6.5 : 5} fill={on ? "var(--color-accent)" : "var(--color-bg)"} stroke="var(--color-accent)" strokeWidth={2} />
                {spot && (width >= 560 || on) && <text x={spot.box.x} y={spot.box.y + 10} fontSize={10.5} fontWeight={on ? 650 : 500} fill="var(--color-fg)">{label}{showVerdict && <tspan fill={verdict.tone === "good" ? "var(--color-good)" : verdict.tone === "bad" ? "var(--color-danger)" : verdict.tone === "waiting" ? "var(--color-warm)" : AXIS}>{` ${verdictText}`}</tspan>}</text>}
              </g>
            );
          })}
          {timeline.marks.filter((m) => m.lane === "refused").map((m) => <circle key={m.runId} cx={left + m.at * plotW} cy={laneY.refused} r={3} fill="var(--color-danger)"><title>{`${m.item.lane}: ${m.item.executionState}${m.item.reason ? ` — ${m.item.reason.code}` : ""}`}</title></circle>)}
        </svg>
        {timeline.unplaced > 0 && <p className="text-meta text-muted">{timeline.unplaced} active {timeline.unplaced === 1 ? "run is" : "runs are"} not placed until {timeline.unplaced === 1 ? "it ends" : "they end"}.</p>}
      </div>
    </Cell>
  );
}

function RunList({ runs, chosen, onRun }: { runs: readonly RunRecord[]; chosen: string | null; onRun: (runId: string) => void }) {
  return (
    <ul className="grid min-w-0 gap-1.5 lg:grid-cols-2">
      {runs.map((run) => {
        const s = summarizeRun(run);
        const on = run.runId === chosen;
        return (
          <li key={run.runId} className={`flex min-w-0 flex-wrap items-center gap-2 rounded-lg border px-2.5 py-1.5 ${on ? "border-accent/60 bg-accent/5" : "border-line/70 bg-panel-2/30"}`}>
            <StatusChip tone={s.state.tone}>{s.state.label}</StatusChip>
            <span className="min-w-0 flex-1 break-words text-meta font-semibold text-fg">{s.title}</span>
            <span className="text-meta text-muted">{s.when}</span>
            <button type="button" aria-current={on ? "true" : undefined} aria-label={`Show report: ${s.title}, ${s.when}`} onClick={() => onRun(run.runId)} className={buttonClass("ghost", "xs")}>Show report</button>
          </li>
        );
      })}
    </ul>
  );
}

function saveText(text: string, name: string, type: string) {
  const blob = new Blob([text], { type });
  const href = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(href), 0);
}

/** "Read it carefully": what the result is not, from the hypothesis record and the report's own numbers. */
function cautions(entry: ResultEntry, charts: CompressionCharts | null, limitations: readonly string[]): { lead: string[]; rest: string[] } {
  const h = HYPOTHESES.find((x) => x.hypothesisId === entry.hypothesisId);
  const lead: string[] = [];
  if (h) lead.push(...h.notAClaimOf.slice(0, 2).map((claim) => `Not a claim: ${claim}.`));
  if (charts) {
    const base = charts.arms.find((a) => a.baseline);
    const cand = charts.arms.find((a) => a.armId === charts.candidateArmId);
    if (base && cand && base.encodeMedianNs > 0) lead.push(`Encoding costs about ${(cand.encodeMedianNs / base.encodeMedianNs).toFixed(1)}× ${shortArm(base.armId)}'s median time here.`);
    if (charts.fileCount) lead.push(`${charts.fileCount} files on one host; nothing follows for other files or families.`);
  }
  if (entry.userDefined) lead.push("Your own hypothesis and criterion: a user-defined result, not a qualification of any frozen protocol, and it admits nothing.");
  else if (entry.purpose === "development") lead.push("A development run measures; it is not a qualification and decides nothing.");
  return { lead, rest: [...limitations] };
}

function laneTitle(entry: ResultEntry, compression: CompressionCharts | null, spectral: SpectralCharts | null, arith: ArithCharts | null, prim: PrimCharts | null, conseq: ConseqCharts | null = null): string {
  const id = entry.hypothesisId ?? entry.lane;
  if (compression) {
    const n = compression.fileCount || compression.files.length;
    return compression.candidateArmId === H_CMP_2_RULE.candidateArm
      ? `${id}: adaptive transform choice vs ${shortArm(compression.baselineArmId ?? "zstd/v1@3")} on ${n} ${entry.purpose === "qualification" ? "held-out " : ""}files`
      : `${id}: ${compression.arms.length} complete arms against ${shortArm(compression.baselineArmId ?? "the baseline")} on ${n} files`;
  }
  if (spectral) {
    const natural = spectral.families.filter((f) => !f.designedControl && f.zetaRank !== null);
    const best = natural.filter((f) => f.zetaRank === 1).length;
    return natural.length && best === 0 ? `${id}: a predictor built on ζ-zero frequencies loses to ordinary bases on every natural signal family` : `${id}: the ζ-ordinate basis is best on ${best} of ${natural.length} natural families`;
  }
  if (arith) return `${id}: Schoenfeld enclosures of ψ(x) — ${arith.contained ?? "?"} contained, ${arith.violated ?? 0} violated`;
  if (prim) return `${id}: Miller–Bach against established truth — ${prim.failures ?? "?"} disagreements in ${prim.trialsRun ?? "?"} trials`;
  if (conseq) {
    const top = conseq.groups.length ? Math.max(...conseq.groups.map((g) => g.maxRatio)) : null;
    return `${id}: ${conseq.failures ?? "?"} failures in ${(conseq.instances ?? 0).toLocaleString("en-US")} instances against ${conseq.boundLabel ?? "the certified bound"}${top !== null ? ` — the search went at most ${top < 0.001 ? top.toExponential(1) : top.toFixed(3)} of the way` : ""}`;
  }
  return `${id}: ${entry.kind}`;
}

function ResultInstruments({ entry, body, nameOf, lab }: { entry: ResultEntry; body: unknown; nameOf: (fileId: string, artifactId: string | null) => string; lab: RiemannLabState }) {
  const [mode, setMode] = React.useState<"baseline" | "arms" | "files">("baseline");
  const bench = parseBenchReport(body);
  const lane = bench ? null : parseLaneReport(body);
  const compression = compressionCharts(body, entry.hypothesisId);
  const spectral = lane ? spectralCharts(body) : null;
  const arith = lane && !spectral && entry.hypothesisId !== "H-PRIM-1" ? arithCharts(body) : null;
  const prim = lane && !spectral && !arith ? primCharts(body) : null;
  const conseq = lane && !spectral && !arith && !prim ? conseqCharts(body) : null;
  const negative = entry.hypothesisResult === "inconclusive" || entry.hypothesisResult === "not_supported";
  return (
    <div className="min-w-0 space-y-3">
      <div className="flex min-w-0 flex-wrap items-start gap-3">
        <div className="min-w-0 flex-[1_1_18rem]">
          <Eyebrow hue={negative ? "warm" : "accent"}>{negative ? "Negative result" : "Most recent meaningful result"} · {purposeWords(entry)} · run {entry.runId.slice(0, 8)}</Eyebrow>
          <h3 className="mt-1 break-words text-lg font-semibold leading-snug tracking-tight text-fg">{laneTitle(entry, compression, spectral, arith, prim, conseq)}</h3>
        </div>
        {compression && <Segmented label="Compression view" value={mode} onChange={setMode} options={[{ id: "baseline", label: "vs baseline" }, { id: "arms", label: `all ${compression.arms.length} arms` }, { id: "files", label: "per file" }]} />}
      </div>
      {spectral && negative && (
        <div className="rounded-lg border border-danger/40 bg-danger/5 p-3 text-meta text-fg/90">
          <span className="font-semibold text-danger">What the picture says. </span>{spectral.explanation.join(" ")}
        </div>
      )}
      {compression && (
        <div className="grid min-w-0 grid-cols-1 gap-3 2xl:grid-cols-2">
          {(mode === "baseline" || mode === "files") && <Cell title="Bytes per file" hue="accent" rail={false} meta={`${shortArm(compression.baselineArmId ?? "baseline")} → ${shortArm(compression.candidateArmId ?? "candidate")}`} className="bg-bg/30"><BytesPerFile charts={compression} nameOf={nameOf} /></Cell>}
          {(mode === "baseline" || mode === "arms") && <Cell title="Size against encode time" hue="good" rail={false} meta={`all ${compression.arms.length} complete arms`} className="bg-bg/30"><ParetoPlot arms={compression.arms} /></Cell>}
          {(mode === "baseline" || mode === "arms") && <Cell title="Encode / decode latency" hue="accent" rail={false} meta="per trial, in memory" className="bg-bg/30"><LatencyBars arms={compression.arms} /></Cell>}
          {(mode === "baseline" || mode === "arms") && <Cell title={`Paired size ratio vs ${shortArm(compression.baselineArmId ?? "baseline")}`} hue="violet" rail={false} meta="bootstrap interval" className="bg-bg/30"><ForestPlot rows={compression.forest} baseline={compression.baselineArmId} confidence={compression.confidence} iterations={compression.bootstrapIterations} /></Cell>}
          {compression.incomplete.length > 0 && <p className="text-meta text-warm 2xl:col-span-2">Not plotted (incomplete — no totals, timing or comparison): {compression.incomplete.map((a) => `${armLabel(a.armId)}${a.reasons.length ? ` (${a.reasons.join("; ").replace(/_/g, " ")})` : ""}`).join(", ")}.</p>}
        </div>
      )}
      {spectral && <Cell title="ζ basis among every basis, per family" hue="danger" rail={false} meta={`${spectral.developmentTrials ?? "?"} development trials · ${spectral.heldOutTrials ?? 0} held-out`} className="bg-bg/30"><SpectralPlot charts={spectral} /></Cell>}
      {arith && (
        <Cell title="Enclosure width against the exact control" hue="accent" rail={false} meta={`${arith.checkpointsRun ?? "?"} checkpoints`} className="bg-bg/30">
          <ArithPlot charts={arith} />
          <div className="mt-2 flex flex-wrap gap-1.5"><Tag hue="good">{(arith.contained ?? 0).toLocaleString("en-US")} contained</Tag><Tag hue={arith.violated ? "danger" : "neutral"}>{(arith.violated ?? 0).toLocaleString("en-US")} violated</Tag>{arith.outOfScope !== null && <Tag>{arith.outOfScope} out of scope</Tag>}{arith.firstFailure && <Tag hue="danger">first failure x = {arith.firstFailure}</Tag>}</div>
        </Cell>
      )}
      {prim && (
        <Cell title="Median time by bit length, per method" hue="violet" rail={false} meta={`${prim.trialsRun ?? "?"} trials`} className="bg-bg/30">
          <PrimPlot charts={prim} />
          <div className={cn(SCROLL_X, "mt-2")}>
            <ul className="flex min-w-0 flex-wrap gap-1.5" aria-label="Correctness per band">
              {prim.bands.map((b) => <li key={b.band}><Tag hue={b.incorrect ? "danger" : "good"}>{b.band} bits · {b.correct.toLocaleString("en-US")} correct · {b.incorrect} incorrect{b.refused ? ` · ${b.refused} refused` : ""}</Tag></li>)}
            </ul>
          </div>
        </Cell>
      )}
      {conseq && (
        <Cell title="Where the search stopped, against the certified bound" hue="accent" rail={false} meta={`${(conseq.instances ?? 0).toLocaleString("en-US")} instances`} className="bg-bg/30">
          <ConseqPlot charts={conseq} />
          <div className="mt-2 flex flex-wrap gap-1.5"><Tag hue={conseq.failures ? "danger" : "good"}>{conseq.failures ?? "?"} failures</Tag>{conseq.observedLabel && <Tag>{conseq.observedLabel}</Tag>}{conseq.boundLabel && <Tag>{conseq.boundLabel}</Tag>}</div>
        </Cell>
      )}
      <section aria-label="The full report" className="min-w-0 space-y-2 border-t border-line/60 pt-3">
        <Kicker>The full report</Kicker>
        {bench ? <ReportBody report={bench} runId={entry.runId} lab={lab} userDefined={entry.userDefined} /> : lane ? <LaneReportBody report={lane} runId={entry.runId} lab={lab} /> : <Notice tone="warning" title="The report could not be read">The report route answered with something that is not a Riemann report (no riemann-*-report schema).</Notice>}
      </section>
    </div>
  );
}

function VerdictPanel({ entry, body }: { entry: ResultEntry | null; body: unknown }) {
  if (!entry) {
    return (
      <aside aria-label="Verdict" className="min-w-0 rounded-xl border border-line/80 bg-panel/70 p-3.5">
        <Eyebrow>Verdict</Eyebrow>
        <p className="mt-1 text-sm font-semibold text-fg">No conclusion yet</p>
        <p className="mt-1 text-meta text-muted">A rejected or slower candidate stays visible, including all raw trials, resource peaks and failure reasons. Inconclusive is never shown as a near-pass, and a refused run is never a result.</p>
      </aside>
    );
  }
  const report = reportObject(body);
  const compression = compressionCharts(body, entry.hypothesisId);
  const lane = parseLaneReport(body);
  const bench = parseBenchReport(body);
  const execution = executionVerdict(entry);
  const verdict = hypothesisVerdict(entry);
  const limitations = bench?.limitations ?? lane?.limitations ?? [];
  const careful = cautions(entry, compression, limitations);
  // The frozen H-CMP-2 rule's panel belongs to the frozen lanes: a custom run naming the same arm decides nothing by it.
  const hc = entry.userDefined ? null : compression?.hcmp2 ?? null;
  const trials = Array.isArray(report?.trials) ? (report!.trials as Record<string, unknown>[]) : [];
  const restored = trials.filter((t) => t?.restorationVerified === true).length;
  const download = () => saveText(`${JSON.stringify(report ?? body, null, 2)}\n`, `riemann-report-${entry.runId}.json`, "application/json");
  return (
    <aside aria-label="Verdict" className="min-w-0 space-y-3 rounded-xl border border-line/80 bg-panel/70 p-3.5 shadow-[inset_0_2px_0_0_rgba(139,92,246,0.35)]">
      <Eyebrow>Verdict</Eyebrow>
      <div className="grid min-w-0 grid-cols-2 gap-2">
        <div className="min-w-0 rounded-lg border border-accent/40 bg-accent/5 p-2.5"><Eyebrow hue="accent">Execution</Eyebrow><p className="text-lg font-semibold text-fg">{execution.label}</p><p className="text-meta text-muted">{trials.length ? `${trials.filter((t) => t?.outcome === "ok").length.toLocaleString("en-US")} / ${trials.length.toLocaleString("en-US")} ok` : lane?.trialCount !== null && lane?.trialCount !== undefined ? `${lane.trialCount.toLocaleString("en-US")} trials` : execution.detail}</p></div>
        <div className="min-w-0 rounded-lg border border-brand-violet/50 bg-brand-violet/5 p-2.5"><Eyebrow hue="violet">{entry.userDefined ? "Your criterion" : "Hypothesis"}</Eyebrow><p className="text-lg font-semibold text-fg">{verdict.label}</p><p className="text-meta text-muted">{verdict.detail}</p></div>
      </div>
      {hc && (
        <ol className="space-y-2 text-meta">
          <li className="flex gap-2"><span className={`grid h-5 w-5 shrink-0 place-items-center rounded-full text-2xs font-bold ${hc.aggregate.holds ? "bg-good/20 text-good" : "bg-danger/20 text-danger"}`}>A</span><span className="min-w-0"><b className="text-fg">{hc.aggregate.candidateBytes.toLocaleString("en-US")} {hc.aggregate.holds ? "≤" : ">"} {(H_CMP_2_RULE.aggregateMaxPercent / 100).toFixed(2)} × {hc.aggregate.baselineBytes.toLocaleString("en-US")}</b><span className="block text-muted">aggregate ratio {hc.aggregate.ratio === null ? "not computed" : hc.aggregate.ratio.toFixed(3)}</span></span></li>
          <li className="flex gap-2"><span className={`grid h-5 w-5 shrink-0 place-items-center rounded-full text-2xs font-bold ${hc.worstCase.holds ? "bg-good/20 text-good" : "bg-danger/20 text-danger"}`}>B</span><span className="min-w-0"><b className="text-fg">{hc.files.filter((f) => f.withinWorstCase).length} of {hc.files.length} files within allowance</b><span className="block text-muted">{hc.worstCase.worstExcessBytes !== null ? `worst ${hc.worstCase.worstExcessBytes >= 0 ? "+" : "−"}${Math.abs(hc.worstCase.worstExcessBytes).toLocaleString("en-US")} B against its own allowance` : "no file evaluated"}</span></span></li>
          {restored > 0 && <li className="flex gap-2"><span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-accent/20 text-2xs font-bold text-accent">⟲</span><span className="min-w-0"><b className="text-fg">Byte-exact restoration ×{restored.toLocaleString("en-US")}</b><span className="block text-muted">SHA-256 and the independent decoder</span></span></li>}
        </ol>
      )}
      {!hc && lane?.verdict && (
        <div className="space-y-1 text-meta">
          <p className="font-semibold text-fg">{lane.verdict.headline}</p>
          <FactList rows={lane.verdict.facts.slice(0, 3).map(([label, value], index) => ({ key: `f${index}`, label, value }))} />
        </div>
      )}
      <div>
        <Eyebrow className="mb-1">Read it carefully</Eyebrow>
        <ul className="list-disc space-y-1 pl-4 text-meta text-fg/85">{careful.lead.map((line) => <li key={line} className="break-words">{line}</li>)}</ul>
        {careful.rest.length > 0 && (
          <details className="mt-2 min-w-0 border-t border-line/60 pt-2"><summary className="focusable cursor-pointer rounded text-meta text-muted hover:text-fg">Instrument limitations ({careful.rest.length})</summary><ul className="mt-1 list-disc space-y-0.5 pl-4 text-meta text-muted">{careful.rest.map((line) => <li key={line}>{line}</li>)}</ul></details>
        )}
      </div>
      <TechDetails title="Report identity">
        <p>run {entry.runId}</p>
        {typeof report?.schema === "string" && <p>schema {report.schema}</p>}
        {typeof report?.trialsSha256 === "string" && <p>trials sha-256 {report.trialsSha256}</p>}
        {bench && <p>manifest {bench.manifestSha256}</p>}
        {lane?.trialsSha256 && <p>trials sha-256 {lane.trialsSha256}</p>}
        <p className="font-sans">report verified now: {entry.reportVerified === null ? "not reported" : entry.reportVerified ? "yes" : "no"}{entry.hypothesisResultBasis ? ` · verdict basis: ${entry.hypothesisResultBasis}` : ""}</p>
      </TechDetails>
      <div className="flex flex-wrap gap-2">
        <a href={riemannHref({ view: "evidence", run: entry.runId })} className={buttonClass("primary", "sm")}>Trace in Evidence</a>
        <button type="button" onClick={download} className={buttonClass("subtle", "sm")}>Export report (JSON)</button>
      </div>
    </aside>
  );
}

function Shelf({ items, chosen, reports, onRun }: { items: readonly ResultEntry[]; chosen: string | null; reports: ReadonlyMap<string, { phase: string; value?: unknown }>; onRun: (runId: string) => void }) {
  if (items.length < 2) return null;
  return (
    <section aria-label="Other results" className="min-w-0">
      <ul className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 2xl:grid-cols-4">
        {items.map((item) => {
          const on = item.runId === chosen;
          const r = reports.get(item.runId);
          const verdict = hypothesisVerdict(item);
          const hue: Hue = verdict.tone === "good" ? "good" : verdict.tone === "bad" ? "danger" : verdict.tone === "waiting" ? "warm" : "neutral";
          const title = HYPOTHESES.find((h) => h.hypothesisId === item.hypothesisId)?.lane ?? item.lane;
          return (
            <li key={item.runId} className="min-w-0">
              <button type="button" aria-pressed={on} onClick={() => onRun(item.runId)} className={`focusable w-full min-w-0 rounded-xl border p-3 text-left ${on ? "border-accent/70 bg-accent/5" : "border-line/80 bg-panel/60 hover:border-line-strong"}`}>
                <span className="block text-meta font-semibold text-fg">{item.hypothesisId ?? item.lane} <span className="font-normal text-muted">· {title} · {purposeWords(item)}</span></span>
                <span className="mt-1 block min-h-[70px]">{r?.phase === "ready" ? <MiniChart body={r.value} lane={item.lane} /> : <span className="text-meta text-muted">{r?.phase === "unreadable" ? "report unreadable" : "reading the report"}</span>}</span>
                <span className="mt-1.5 flex flex-wrap gap-1"><Tag hue={hue}>{verdict.label}</Tag>{item.headline[0] && <Tag>{item.headline[0].label}: {Number.isSafeInteger(item.headline[0].value) ? item.headline[0].value.toLocaleString("en-US") : item.headline[0].value.toPrecision(3)}</Tag>}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function RiemannCompare({ runs, lab, runId, onRun, onOpen, onDesign }: {
  runs: RunsState;
  lab: RiemannLabState;
  runId: string | null;
  onRun: (runId: string) => void;
  onOpen: (runId: string) => void;
  onDesign: () => void;
}) {
  const [selectedPack, setSelectedPack] = React.useState<string | null>(null);
  const [filter, setFilter] = React.useState<Filter>("all");
  const runsKey = runs.phase === "ready" ? runs.runs.map((run) => `${run.runId}:${run.state}`).join("|") : runs.phase;
  const results = useResultsIndex(true, runsKey);
  const experimentRuns = runs.phase === "ready" ? runs.runs.filter(isExperimentRun) : [];
  /* The results index when the server has it; else the recorded runs, read as entries with no verdict. */
  const indexed = results.phase === "ready" && results.value.length > 0;
  const items: ResultEntry[] = indexed && results.phase === "ready" ? results.value : experimentRuns.map(entryFromRun);
  const named = runId && !(runs.phase === "ready" && runs.runs.some((run) => run.runId === runId && !isExperimentRun(run))) ? runId : null;
  const entry = defaultResult(items, named) ?? (named ? entryFromRun({ runId: named, state: "completed" } as RunRecord) : null);
  const chosenRun = runs.phase === "ready" ? runs.runs.find((run) => run.runId === entry?.runId) ?? null : null;
  const ready = entry !== null && (entry.executionState === "completed" || !chosenRun || chosenRun.state === "completed");
  /* The shelf: the latest completed experiment per hypothesis, each with its report for a mini chart. */
  const shelf: ResultEntry[] = [];
  for (const item of items) if (isMeaningful(item) && !shelf.some((s) => (s.hypothesisId ?? s.lane) === (item.hypothesisId ?? item.lane))) shelf.push(item);
  const want = [...new Set([...(entry && ready ? [entry.runId] : []), ...(indexed ? shelf.map((s) => s.runId) : [])])];
  const reports = useRawReports(want);
  const state = entry ? reports.get(entry.runId) : undefined;
  const body = state?.phase === "ready" ? state.value : null;
  const nameOf = (fileId: string, artifactId: string | null) => {
    const artifact = artifactId ? lab.inputs.find((a) => a.artifactId === artifactId) : null;
    return artifact?.label ? artifact.label.replace(/^hcmp2-/, "") : artifactId ? artifactId.slice(0, 8) : fileId.slice(-12);
  };
  const noExperiments = items.length === 0 && runs.phase !== "loading" && results.phase !== "loading";
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-3" data-riemann-compare>
      {indexed
        ? <ResultsTimeline items={items} chosen={entry?.runId ?? null} onRun={onRun} filter={filter} onFilter={setFilter} />
        : (
          <Cell id="riemann-results" title="Results · this installation" hue="accent" meta={results.phase === "unreadable" ? <span className="text-meta">results index unavailable — recorded runs shown</span> : undefined}>
            {runs.phase === "loading" || results.phase === "loading" ? <LoadingLine>Reading what the runs found.</LoadingLine>
              : noExperiments ? (
                <EmptyState title="No benchmark has run on this installation" action={<button type="button" onClick={onDesign} className={buttonClass("subtle", "sm")}>Design a compression experiment →</button>}>
                  A benchmark compares matched arms on one frozen dataset revision, and a frozen-protocol run tests one hypothesis on its own frozen grid. Its report — every trial, interval and failure — appears here. A fresh installation has none.
                </EmptyState>
              ) : <RunList runs={experimentRuns} chosen={entry?.runId ?? null} onRun={onRun} />}
          </Cell>
        )}

      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,360px)]">
        <section aria-label="Selected result" className="min-w-0 rounded-xl border border-line/80 bg-panel/70 p-3.5">
          {!entry ? <p className="text-meta text-muted">{noExperiments ? "Nothing to draw: no experiment has completed. Charts appear from a run's own report, never before." : "Choose a result above."}</p>
            : !ready ? <Notice tone="info" title="No report yet">This run is {chosenRun?.state ?? entry.executionState}; a report exists only once it completes.</Notice>
              : !state || state.phase === "loading" || state.phase === "idle" ? <LoadingLine>Reading the report.</LoadingLine>
                : state.phase === "unreadable" ? <Notice tone="warning" title="The report could not be read">{state.reason}</Notice>
                  : <ResultInstruments key={entry.runId} entry={entry} body={body} nameOf={nameOf} lab={lab} />}
        </section>
        <VerdictPanel entry={entry && ready && body ? entry : null} body={body} />
      </div>

      {indexed && <Shelf items={shelf} chosen={entry?.runId ?? null} reports={reports as ReadonlyMap<string, { phase: string; value?: unknown }>} onRun={onRun} />}

      <PackRuns runs={runs} selectedId={selectedPack} onSelect={setSelectedPack} onOpen={onOpen} />
      {!body && <p className="px-1 text-meta text-muted">{NOT_MEASURED} is shown wherever a value was not recorded; nothing is estimated or extrapolated.</p>}
    </div>
  );
}
