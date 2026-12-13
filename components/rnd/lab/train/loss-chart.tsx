"use client";

import { useEffect, useMemo, useRef } from "react";
import { discardedSteps, type TrainingEventRow, type TrainingSeriesRow } from "@/lib/training/training-live";
import { causalEma, inferStepClusters, trailingBand, type LossPoint, type SmoothingHalfLife } from "@/lib/training/training-smoothing";
import { useChartWidth } from "@/components/rnd/lab/viz/use-chart-width";
import { prepareCanvas, rgba, useChartTones, type ChartTones } from "@/components/rnd/lab/train/use-chart-tones";

/**
 * THE LOSS, HONESTLY (Training Studio §5.5). One canvas of FIXED height:
 *
 *   - every step's loss as a faint dot, always (ai-toolkit's own printed
 *     value, read from its bar's postfix by the supervisor);
 *   - over it a trailing, debiased, time-weighted EMA (never centred: a drawn
 *     point never moves when a later step lands; S cycles the half-life) and
 *     the trailing p10-p90 band;
 *   - a set of stills and clips gets one colour and one line per step-time
 *     cluster, INFERRED from the run's own step times and labelled so;
 *   - checkpoint verticals; the steps still to come shaded "not yet";
 *   - a resume drawn as a seam, the steps run and then discarded greyed and
 *     never joined to the line;
 *   - under it one tick per step's duration, a save or a preview drawn as a
 *     labelled gap, never as a slow step.
 *
 * Not drawn, and the footnote says so: gradient norm and per-sigma loss (not
 * logged).
 */

const LEFT = 36;
const RIGHT = 8;
const PLOT_TOP = 6;
const PLOT_H = 80;
const AXIS_H = 12;
const STRIP_TOP = PLOT_TOP + PLOT_H + AXIS_H + 4;
const STRIP_H = 16;
export const LOSS_CHART_HEIGHT = STRIP_TOP + STRIP_H;

const PAUSES = new Set(["save-start", "save-done", "optimizer-saved", "samples-start", "sample-done", "samples-done"]);

export interface LossChartProps {
  readonly series: readonly TrainingSeriesRow[];
  readonly events: readonly TrainingEventRow[];
  readonly maxSteps: number;
  readonly checkpointSteps: readonly number[];
  readonly halfLife: SmoothingHalfLife;
  readonly axis: "step" | "time";
  /** Replay: draw only what had happened by this instant. */
  readonly untilMs: number | null;
  /** The time axis's end (the estimate's finish, or now). */
  readonly endMs: number | null;
  readonly label: string;
}

interface Drawn {
  readonly row: TrainingSeriesRow;
  readonly ms: number;
  readonly discarded: boolean;
  readonly paused: boolean;
}

export function lossRows(series: readonly TrainingSeriesRow[], events: readonly TrainingEventRow[], untilMs: number | null): Drawn[] {
  const { discarded } = discardedSteps(series);
  const pauses = new Map<string, number[]>();
  for (const event of events) if (PAUSES.has(event.kind)) pauses.set(event.launchId, [...(pauses.get(event.launchId) ?? []), event.t]);
  return series
    .map((row) => ({ row, ms: Date.parse(row.at) }))
    .filter((entry) => Number.isFinite(entry.ms) && (untilMs === null || entry.ms <= untilMs))
    .map((entry) => ({
      ...entry,
      discarded: discarded.has(`${entry.row.launchId}:${entry.row.step}`),
      paused: entry.row.dt !== null && (pauses.get(entry.row.launchId) ?? []).some((t) => t > entry.row.t - (entry.row.dt ?? 0) && t <= entry.row.t),
    }));
}

function drawLoss(ctx: CanvasRenderingContext2D, width: number, props: LossChartProps, rows: readonly Drawn[], tones: ChartTones): void {
  const plotW = Math.max(1, width - LEFT - RIGHT);
  const kept = rows.filter((entry) => !entry.discarded && typeof entry.row.loss === "number");
  const losses = kept.map((entry) => entry.row.loss as number).sort((a, b) => a - b);
  const top = losses.length ? losses[Math.min(losses.length - 1, Math.floor(losses.length * 0.99))] * 1.1 : 1;
  const yMax = Math.max(0.05, top);
  const startMs = rows.length ? rows[0].ms : Date.now();
  const endMs = Math.max(props.endMs ?? 0, rows.length ? rows[rows.length - 1].ms : startMs + 1, startMs + 1);
  const x = (entry: { row: TrainingSeriesRow; ms: number }) => LEFT + (props.axis === "step"
    ? (entry.row.step / Math.max(1, props.maxSteps)) * plotW
    : ((entry.ms - startMs) / (endMs - startMs)) * plotW);
  const xStep = (step: number) => LEFT + (step / Math.max(1, props.maxSteps)) * plotW;
  const y = (loss: number) => PLOT_TOP + PLOT_H - (Math.min(yMax, Math.max(0, loss)) / yMax) * PLOT_H;
  ctx.font = "10px ui-sans-serif, system-ui, sans-serif";
  ctx.textBaseline = "middle";

  /* Gridlines and the scale. */
  for (let i = 0; i <= 4; i += 1) {
    const value = (yMax * i) / 4;
    const gy = Math.round(y(value)) + 0.5;
    ctx.strokeStyle = rgba(tones.line, 0.7);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(LEFT, gy);
    ctx.lineTo(LEFT + plotW, gy);
    ctx.stroke();
    ctx.fillStyle = rgba(tones.muted, 1);
    ctx.textAlign = "right";
    ctx.fillText(value.toFixed(value < 1 ? 2 : 1), LEFT - 4, gy);
  }

  /* "Not yet": the steps still to come (step axis). */
  const reached = kept.length ? Math.max(...kept.map((entry) => entry.row.step)) : 0;
  if (props.axis === "step" && reached < props.maxSteps) {
    ctx.fillStyle = rgba(tones.line, 0.28);
    ctx.fillRect(xStep(reached), PLOT_TOP, LEFT + plotW - xStep(reached), PLOT_H);
    ctx.fillStyle = rgba(tones.muted, 0.9);
    ctx.textAlign = "right";
    ctx.fillText("not yet", LEFT + plotW - 4, PLOT_TOP + 8);
  }

  /* Checkpoints. */
  ctx.setLineDash([2, 3]);
  for (const step of props.checkpointSteps) {
    const at = props.axis === "step" ? xStep(step) : (() => {
      const hit = kept.find((entry) => entry.row.step >= step);
      return hit ? x(hit) : null;
    })();
    if (at === null) continue;
    ctx.strokeStyle = rgba(tones.muted, 0.55);
    ctx.beginPath();
    ctx.moveTo(Math.round(at) + 0.5, PLOT_TOP);
    ctx.lineTo(Math.round(at) + 0.5, PLOT_TOP + PLOT_H);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  /* Resume seams. */
  const { seams } = discardedSteps(rows.map((entry) => entry.row));
  for (const seam of seams) {
    const sx = props.axis === "step" ? xStep(seam.fromStep) : LEFT + ((Date.parse(seam.at) - startMs) / (endMs - startMs)) * plotW;
    ctx.strokeStyle = rgba(tones.warm, 0.9);
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(sx, PLOT_TOP);
    ctx.lineTo(sx, PLOT_TOP + PLOT_H);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = rgba(tones.warm, 1);
    ctx.textAlign = "left";
    ctx.fillText(`resumed from ${seam.fromStep}`, sx + 3, PLOT_TOP + PLOT_H - 8);
  }

  /* Clusters by step time (inferred), then per cluster: band, raw dots, smoothed line. */
  const clusters = inferStepClusters(kept.map((entry) => (entry.row.dt !== null && !entry.paused ? entry.row.dt / (entry.row.covers ?? 1) : NaN)));
  const colours = [tones.accent, tones.violet];
  for (const group of clusters.split ? [0, 1] : [0]) {
    const members = kept.filter((_, index) => (clusters.split ? clusters.labels[index] === group : true));
    const points: LossPoint[] = members.map((entry) => ({ step: entry.row.step, loss: entry.row.loss as number }));
    if (!points.length) continue;
    const colour = colours[group];
    if (!clusters.split && points.length > 1) {
      const band = trailingBand(points, 50);
      ctx.beginPath();
      members.forEach((entry, index) => { const px = x(entry); const py = y(band[index].high); if (index === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py); });
      for (let index = members.length - 1; index >= 0; index -= 1) ctx.lineTo(x(members[index]), y(band[index].low));
      ctx.closePath();
      ctx.fillStyle = rgba(colour, 0.12);
      ctx.fill();
    }
    ctx.fillStyle = rgba(colour, 0.45);
    for (const entry of members) ctx.fillRect(x(entry) - 1, y(entry.row.loss as number) - 1, 2, 2);
    if (props.halfLife !== null && points.length > 1) {
      const smooth = causalEma(points, props.halfLife);
      ctx.strokeStyle = rgba(colour, 0.95);
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      members.forEach((entry, index) => { const px = x(entry); const py = y(smooth[index]); if (index === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py); });
      ctx.stroke();
      ctx.lineWidth = 1;
    }
  }
  /* The discarded steps: greyed, never joined. */
  ctx.fillStyle = rgba(tones.muted, 0.4);
  for (const entry of rows) if (entry.discarded && typeof entry.row.loss === "number") ctx.fillRect(x(entry) - 1, y(entry.row.loss) - 1, 2, 2);

  /* The x axis. */
  ctx.fillStyle = rgba(tones.muted, 1);
  ctx.textAlign = "center";
  const axisY = PLOT_TOP + PLOT_H + AXIS_H / 2 + 1;
  if (props.axis === "step") {
    const every = props.maxSteps >= 500 ? Math.round(props.maxSteps / 5) : Math.max(1, Math.round(props.maxSteps / 3));
    for (let step = 0; step <= props.maxSteps; step += every) ctx.fillText(String(step), Math.min(LEFT + plotW - 10, xStep(step)), axisY);
  } else {
    const hours = (endMs - startMs) / 3_600_000;
    for (let i = 0; i <= 4; i += 1) {
      const t = startMs + ((endMs - startMs) * i) / 4;
      ctx.fillText(`${((t - startMs) / 3_600_000).toFixed(hours < 2 ? 1 : 0)} h`, LEFT + (plotW * i) / 4, axisY);
    }
  }

  /* The step-time strip: one tick per step, pauses as labelled gaps. */
  const durations = kept.filter((entry) => entry.row.dt !== null && !entry.paused).map((entry) => (entry.row.dt as number) / (entry.row.covers ?? 1));
  const longest = durations.length ? Math.max(...durations) : 1;
  ctx.fillStyle = rgba(tones.muted, 1);
  ctx.textAlign = "right";
  ctx.fillText("s/step", LEFT - 4, STRIP_TOP + STRIP_H / 2);
  kept.forEach((entry, index) => {
    const px = x(entry);
    if (entry.paused) {
      ctx.fillStyle = rgba(tones.warm, 0.85);
      ctx.fillRect(px - 0.5, STRIP_TOP, 1.5, STRIP_H);
      return;
    }
    if (entry.row.dt === null) return;
    const h = Math.max(1, ((entry.row.dt / (entry.row.covers ?? 1)) / longest) * STRIP_H);
    ctx.fillStyle = rgba(clusters.split && clusters.labels[index] === 1 ? tones.violet : tones.accent, 0.6);
    ctx.fillRect(px - 0.5, STRIP_TOP + STRIP_H - h, 1, h);
  });
}

export function LossChart(props: LossChartProps) {
  const box = useRef<HTMLDivElement | null>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const width = useChartWidth(box, 480, 200, 2400);
  const tones = useChartTones();
  const rows = useMemo(() => lossRows(props.series, props.events, props.untilMs), [props.series, props.events, props.untilMs]);
  useEffect(() => {
    const ctx = prepareCanvas(canvas.current, width, LOSS_CHART_HEIGHT);
    if (ctx) drawLoss(ctx, width, props, rows, tones);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [width, rows, tones, props.halfLife, props.axis, props.maxSteps, props.checkpointSteps, props.endMs]);
  return (
    <div ref={box} className="relative min-w-0 overflow-hidden" style={{ height: LOSS_CHART_HEIGHT }}>
      <canvas ref={canvas} role="img" aria-label={props.label} className="block" style={{ width, height: LOSS_CHART_HEIGHT }} />
    </div>
  );
}

/** What the chart's legend says about the clusters, in words: the inference and its basis. */
export function lossClusterNote(series: readonly TrainingSeriesRow[], events: readonly TrainingEventRow[]): string {
  const rows = lossRows(series, events, null).filter((entry) => !entry.discarded && typeof entry.row.loss === "number");
  return inferStepClusters(rows.map((entry) => (entry.row.dt !== null && !entry.paused ? entry.row.dt / (entry.row.covers ?? 1) : NaN))).note;
}
