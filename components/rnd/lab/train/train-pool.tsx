"use client";

import { useEffect, useMemo, useRef } from "react";
import { trainingPoolColumns, type TrainingPoolColumn } from "@/lib/training/training-pool-columns";
import type { TrainingEventRow, TrainingMemoryPoint, TrainingNvsmiPoint } from "@/lib/training/training-live";
import { G0_RATES, TRAINING_WATCHDOG_GIB } from "@/lib/training/training-rates";
import { useChartWidth } from "@/components/rnd/lab/viz/use-chart-width";
import { hatchFill, prepareCanvas, rgba, useChartTones, type ChartTones } from "@/components/rnd/lab/train/use-chart-tones";

/**
 * THE SPARK'S MEMORY WHILE IT TRAINS (Training Studio §5.6), in Machine mode's
 * Pool language (its stacking, its hatch for UNATTRIBUTED, MemAvailable hung
 * from MemTotal, floors measured down from MemTotal), over the columns
 * lib/training/training-pool-columns.ts builds from the supervisor's
 * memory.jsonl and nvsmi.jsonl. FIXED height.
 *
 *   stacked from 0   the trainer's CUDA memory (nvidia-smi, its own process group),
 *                    then UNATTRIBUTED (MemTotal − MemAvailable − that), hatched;
 *   hung from the top  MemAvailable;
 *   lines            the trainer's RSS (a line, never a band: on unified memory
 *                    it passes the pool drop, so a band would count twice), swap used;
 *   reference lines  the watchdog at 8 GiB free (the supervisor kills the trainer
 *                    below it) and G0's least MemAvailable at the run's bucket;
 *   shaded spans     the previews (their memory peak is unmeasured).
 */

const LEFT = 46;
const RIGHT = 8;
const TOP = 8;
const PLOT_H = 58;
const AXIS_H = 12;
export const POOL_HEIGHT = TOP + PLOT_H + AXIS_H;
const GIB = 1024;

export interface TrainPoolProps {
  readonly memory: readonly TrainingMemoryPoint[];
  readonly nvsmi: readonly TrainingNvsmiPoint[];
  readonly events: readonly TrainingEventRow[];
  readonly bucket: "x1" | "x49" | "x121";
  readonly untilMs: number | null;
  readonly label: string;
}

function drawPool(ctx: CanvasRenderingContext2D, width: number, columns: readonly TrainingPoolColumn[], props: TrainPoolProps, tones: ChartTones): void {
  const plotW = Math.max(1, width - LEFT - RIGHT);
  ctx.font = "10px ui-sans-serif, system-ui, sans-serif";
  ctx.textBaseline = "middle";
  const total = columns.find((column) => column.memTotalMiB !== null)?.memTotalMiB ?? 128 * GIB;
  const topMb = Math.ceil(total / (16 * GIB)) * 16 * GIB;
  const y = (mb: number) => TOP + PLOT_H - (Math.max(0, Math.min(topMb, mb)) / topMb) * PLOT_H;
  for (let mb = 0; mb <= topMb; mb += 32 * GIB) {
    const gy = Math.round(y(mb)) + 0.5;
    ctx.strokeStyle = rgba(tones.line, 0.7);
    ctx.beginPath();
    ctx.moveTo(LEFT, gy);
    ctx.lineTo(LEFT + plotW, gy);
    ctx.stroke();
    ctx.fillStyle = rgba(tones.muted, 1);
    ctx.textAlign = "right";
    ctx.fillText(mb === 0 ? "0" : `${mb / GIB} GiB`, LEFT - 4, gy);
  }
  if (!columns.length) {
    ctx.fillStyle = rgba(tones.muted, 1);
    ctx.textAlign = "center";
    ctx.fillText("no memory samples yet", LEFT + plotW / 2, TOP + PLOT_H / 2);
    return;
  }
  const startMs = columns[0].tMs;
  const endMs = Math.max(startMs + 1, columns[columns.length - 1].tMs);
  const x = (ms: number) => LEFT + ((ms - startMs) / (endMs - startMs)) * plotW;

  /* Preview spans, shaded: their memory peak is unmeasured. */
  const starts = props.events.filter((event) => event.kind === "samples-start");
  for (const start of starts) {
    const done = props.events.find((event) => event.kind === "samples-done" && event.launchId === start.launchId && event.step === start.step && event.seq > start.seq);
    const a = Date.parse(start.at);
    const b = done ? Date.parse(done.at) : endMs;
    if (!Number.isFinite(a) || a > endMs) continue;
    ctx.fillStyle = rgba(tones.magenta, 0.12);
    ctx.fillRect(x(a), TOP, Math.max(1, x(b) - x(a)), PLOT_H);
  }

  const w = plotW / columns.length;
  const hatch = hatchFill(ctx, tones.warm, 0.85);
  const overlap = hatchFill(ctx, tones.danger, 0.6);
  columns.forEach((column, index) => {
    const x0 = LEFT + index * w;
    const cw = Math.max(1, w + 0.35);
    const cuda = column.trainerCudaMiB ?? 0;
    if (cuda > 0) {
      ctx.fillStyle = rgba(tones.accent, 0.8);
      ctx.fillRect(x0, y(cuda), cw, y(0) - y(cuda));
    }
    if (column.unattributedMiB !== null && column.unattributedMiB > 0) {
      ctx.fillStyle = hatch;
      ctx.fillRect(x0, y(cuda + column.unattributedMiB), cw, y(cuda) - y(cuda + column.unattributedMiB));
    }
    if (column.memTotalMiB !== null && column.memAvailableMiB !== null) {
      const edge = column.memTotalMiB - column.memAvailableMiB;
      ctx.fillStyle = rgba(tones.good, 0.3);
      ctx.fillRect(x0, y(column.memTotalMiB), cw, y(edge) - y(column.memTotalMiB));
      ctx.fillStyle = rgba(tones.good, 0.95);
      ctx.fillRect(x0, y(edge) - 0.6, cw, 1.2);
    }
    if (column.state === "open" && column.overlapMiB !== null && column.memTotalMiB !== null && column.memAvailableMiB !== null) {
      const edge = column.memTotalMiB - column.memAvailableMiB;
      ctx.fillStyle = overlap;
      ctx.fillRect(x0, y(edge + column.overlapMiB), cw, y(edge) - y(edge + column.overlapMiB));
    }
  });
  const line = (pick: (column: TrainingPoolColumn) => number | null, colour: string, dash: number[] = []) => {
    ctx.strokeStyle = colour;
    ctx.lineWidth = 1.3;
    ctx.setLineDash(dash);
    ctx.beginPath();
    let open = false;
    columns.forEach((column, index) => {
      const value = pick(column);
      if (value === null) { open = false; return; }
      const px = LEFT + (index + 0.5) * w;
      if (!open) ctx.moveTo(px, y(value)); else ctx.lineTo(px, y(value));
      open = true;
    });
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineWidth = 1;
  };
  line((column) => column.rssMiB, rgba(tones.violet, 0.95), [5, 3]);
  line((column) => column.swapUsedMiB, rgba(tones.muted, 0.9));
  /* MemTotal, the watchdog and G0's least MemAvailable, measured down from MemTotal. */
  const refLine = (mb: number, colour: string, text: string, dash: number[], below = false, left = false) => {
    const gy = Math.round(y(mb)) + 0.5;
    ctx.strokeStyle = colour;
    ctx.setLineDash(dash);
    ctx.beginPath();
    ctx.moveTo(LEFT, gy);
    ctx.lineTo(LEFT + plotW, gy);
    ctx.stroke();
    ctx.setLineDash([]);
    /* A backdrop under the words, so a label reads over the bands it names. */
    const x = left ? LEFT + 3 : LEFT + plotW - 3;
    const width = ctx.measureText(text).width;
    ctx.fillStyle = rgba(tones.bg, 0.72);
    ctx.fillRect(left ? x - 2 : x - width - 2, gy + (below ? 7 : -7) - 6, width + 4, 12);
    ctx.fillStyle = colour;
    ctx.textAlign = left ? "left" : "right";
    ctx.fillText(text, x, gy + (below ? 7 : -7));
  };
  refLine(total, rgba(tones.fg, 0.9), `MemTotal ${(total / GIB).toFixed(1)} GiB`, [], true);
  refLine(total - TRAINING_WATCHDOG_GIB * GIB, rgba(tones.danger, 0.95), `watchdog: ${TRAINING_WATCHDOG_GIB} GiB free (the supervisor stops the trainer below it)`, [2, 3], true, true);
  const g0 = G0_RATES[props.bucket];
  refLine(total - g0.memAvailableMinGiB * GIB, rgba(tones.fg, 0.55), `G0 least available ${g0.memAvailableMinGiB} GiB (${g0.bucket})`, [1, 3], true);
  /* The time axis: hours from the first sample. */
  ctx.fillStyle = rgba(tones.muted, 1);
  ctx.textAlign = "center";
  const hours = (endMs - startMs) / 3_600_000;
  for (let i = 0; i <= 3; i += 1) {
    const t = startMs + ((endMs - startMs) * i) / 3;
    const words = hours < 10 / 60 ? `${Math.round((t - startMs) / 1000)} s` : hours < 1 ? `${Math.round((t - startMs) / 60_000)} m` : `${((t - startMs) / 3_600_000).toFixed(1)} h`;
    ctx.fillText(words, Math.max(LEFT + 10, Math.min(LEFT + plotW - 12, x(t))), TOP + PLOT_H + AXIS_H / 2 + 1);
  }
}

export function TrainPool(props: TrainPoolProps) {
  const box = useRef<HTMLDivElement | null>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const width = useChartWidth(box, 480, 200, 2400);
  const tones = useChartTones();
  const columns = useMemo(() => {
    const all = trainingPoolColumns(props.memory, props.nvsmi);
    return props.untilMs === null ? all : all.filter((column) => column.tMs <= props.untilMs!);
  }, [props.memory, props.nvsmi, props.untilMs]);
  useEffect(() => {
    const ctx = prepareCanvas(canvas.current, width, POOL_HEIGHT);
    if (ctx) drawPool(ctx, width, columns, props, tones);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [width, columns, tones, props.bucket, props.events]);
  return (
    <div ref={box} className="relative min-w-0 overflow-hidden" style={{ height: POOL_HEIGHT }}>
      <canvas ref={canvas} role="img" aria-label={props.label} className="block" style={{ width, height: POOL_HEIGHT }} />
    </div>
  );
}

/** The Pool's readout at its last column: the numbers the legend names, in GiB. */
export function poolReadout(memory: readonly TrainingMemoryPoint[], nvsmi: readonly TrainingNvsmiPoint[]): { readonly total: number | null; readonly available: number | null; readonly cuda: number | null; readonly unattributed: number | null; readonly rss: number | null; readonly swap: number | null; readonly leastAvailable: number | null } {
  const columns = trainingPoolColumns(memory, nvsmi);
  const last = columns[columns.length - 1];
  const gib = (value: number | null | undefined) => (typeof value === "number" ? value / GIB : null);
  let least: number | null = null;
  for (const column of columns) if (column.memAvailableMiB !== null && (least === null || column.memAvailableMiB < least)) least = column.memAvailableMiB;
  return { total: gib(last?.memTotalMiB), available: gib(last?.memAvailableMiB), cuda: gib(last?.trainerCudaMiB), unattributed: gib(last?.unattributedMiB), rss: gib(last?.rssMiB), swap: gib(last?.swapUsedMiB), leastAvailable: gib(least) };
}
