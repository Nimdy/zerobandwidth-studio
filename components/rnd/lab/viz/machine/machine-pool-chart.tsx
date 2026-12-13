"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { parseColour } from "@/lib/lab/viz/film-score";
import { lifeToken } from "@/lib/lab/viz/machine-lifeline";
import { machineTime, type MachineClock } from "@/lib/lab/viz/machine-format";
import {
  POOL_CHART,
  POOL_CHART_HEIGHT,
  POOL_AXIS_TOP,
  POOL_LANES_TOP,
  POOL_PLOT_BOTTOM,
  POOL_SEGMENT_STYLE,
  POOL_STATE_STYLE,
  POOL_STRIP_TOP,
  poolAvailableEdgeMb,
  poolAxes,
  poolDrawnBands,
  poolScaleTopMb,
  poolTicks,
  poolTimeTicks,
  type PoolAxes,
} from "@/lib/lab/viz/pool-chart";
import { poolPixelPicks, type PoolColumn, type PoolPin, type PoolSegmentId } from "@/lib/system/pool-ledger";
import type { PoolKillMark, PoolLifeLane, PoolRunLane, PoolSwitchMark } from "@/lib/system/pool-view";
import { useChartWidth } from "@/components/rnd/lab/viz/use-chart-width";

/**
 * THE POOL, DRAWN: one column per second on one canvas of FIXED height
 * (lib/lab/viz/pool-chart.ts): the owners stacked up from 0 by the ledger's
 * partition, MemAvailable hung down from the MemTotal line (poolDrawnBands),
 * and in an ACCOUNTING OPEN second the stretch both claim hatched,
 * translucent, over the two. Above it ComfyUI's own log lines as pins; on it
 * MemTotal, the guardian's floors as this build computes them and each Run's
 * MemAvailable at submission, all measured down from MemTotal like
 * MemAvailable's lower edge; under it the closure strip (did the second add
 * up?), the Runs and ComfyUI's lives.
 *
 * More seconds than pixels: each pixel shows ONE of its seconds (an open one
 * first, else the one with the least MemAvailable), never an average.
 * Hovering moves the readout's second; the drawing never changes size.
 */

type Rgb = readonly [number, number, number];

export interface PoolChartTones {
  readonly fg: Rgb;
  readonly muted: Rgb;
  readonly line: Rgb;
  readonly lineStrong: Rgb;
  readonly danger: Rgb;
  readonly warm: Rgb;
  readonly accent: Rgb;
  readonly good: Rgb;
  readonly byToken: (token: string) => Rgb;
}

function readToken(name: string, fallback: string): Rgb {
  try {
    const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return parseColour(value) ?? parseColour(fallback) ?? [128, 128, 128];
  } catch {
    return parseColour(fallback) ?? [128, 128, 128];
  }
}

function useTones(): PoolChartTones {
  const [stamp, setStamp] = useState(0);
  useEffect(() => {
    if (typeof MutationObserver !== "function") return;
    const watch = new MutationObserver(() => setStamp((value) => value + 1));
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class", "style"] });
    return () => watch.disconnect();
  }, []);
  return useMemo(() => {
    const cache = new Map<string, Rgb>();
    const byToken = (token: string) => {
      let value = cache.get(token);
      if (!value) {
        value = readToken(token, "#808080");
        cache.set(token, value);
      }
      return value;
    };
    return {
      fg: readToken("--color-fg", "#f5f7ff"),
      muted: readToken("--color-muted", "#9aa6d8"),
      line: readToken("--color-line", "#272e63"),
      lineStrong: readToken("--color-line-strong", "#4a55b4"),
      danger: readToken("--color-danger", "#ff4f8b"),
      warm: readToken("--color-warm", "#e8c47f"),
      accent: readToken("--color-accent", "#22ccff"),
      good: readToken("--color-good", "#2cefc7"),
      byToken,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stamp]);
}

const rgba = (colour: Rgb, alpha: number) => `rgba(${colour[0]}, ${colour[1]}, ${colour[2]}, ${alpha})`;

/** The overlap's hatch strength: its lines at this alpha, its ground at 0.28 of it, so the bands beneath it stay visible. */
export const POOL_OVERLAP_ALPHA = 0.6;

function hatch(ctx: CanvasRenderingContext2D, colour: Rgb, alpha: number, cross = false): CanvasPattern | string {
  if (typeof document === "undefined") return rgba(colour, alpha);
  const tile = document.createElement("canvas");
  tile.width = 8;
  tile.height = 8;
  const t = tile.getContext("2d");
  if (!t) return rgba(colour, alpha);
  t.fillStyle = rgba(colour, alpha * 0.28);
  t.fillRect(0, 0, 8, 8);
  t.strokeStyle = rgba(colour, alpha);
  t.lineWidth = 1.4;
  t.beginPath();
  t.moveTo(-2, 10);
  t.lineTo(10, -2);
  if (cross) {
    t.moveTo(-2, -2);
    t.lineTo(10, 10);
  }
  t.stroke();
  return ctx.createPattern(tile, "repeat") ?? rgba(colour, alpha);
}

export interface PoolChartProps {
  readonly columns: readonly PoolColumn[];
  readonly startMs: number;
  readonly endMs: number;
  readonly totalMb: number | null;
  readonly hostFloorGib: number;
  readonly runs: readonly PoolRunLane[];
  readonly lives: readonly PoolLifeLane[];
  readonly kills: readonly PoolKillMark[];
  readonly switches: readonly PoolSwitchMark[];
  readonly pins: readonly PoolPin[];
  readonly clock: MachineClock;
  readonly cursor: number;
  readonly onHover: (index: number | null) => void;
  readonly label: string;
}

/** Draws the whole chart on a 2D context (exported so a test can draw on a recording context and read where each band landed). */
export function drawPoolChart(ctx: CanvasRenderingContext2D, axes: PoolAxes, props: PoolChartProps, tones: PoolChartTones): void {
  const { columns, totalMb } = props;
  ctx.clearRect(0, 0, axes.width, POOL_CHART_HEIGHT);
  ctx.font = "10px ui-sans-serif, system-ui, sans-serif";
  ctx.textBaseline = "middle";

  /* Gridlines and the scale. */
  for (const tick of poolTicks(axes.topMb)) {
    const y = Math.round(axes.y(tick.mb)) + 0.5;
    ctx.strokeStyle = rgba(tones.line, 0.8);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(axes.plotLeft, y);
    ctx.lineTo(axes.plotRight, y);
    ctx.stroke();
    ctx.fillStyle = rgba(tones.muted, 1);
    ctx.textAlign = "right";
    ctx.fillText(tick.label, axes.plotLeft - 6, y);
  }

  /* The columns: every band at the height it was read (poolDrawnBands). */
  const fills = new Map<PoolSegmentId, CanvasPattern | string>();
  const fillFor = (id: PoolSegmentId) => {
    let fill = fills.get(id);
    if (!fill) {
      const style = POOL_SEGMENT_STYLE[id];
      const colour = tones.byToken(style.token);
      fill = style.hatch ? hatch(ctx, colour, style.alpha) : rgba(colour, style.alpha);
      fills.set(id, fill);
    }
    return fill;
  };
  /* Translucent: both bands the overlap sits over show through it. */
  const overlapFill = hatch(ctx, tones.danger, POOL_OVERLAP_ALPHA, true);
  const edgeFill = rgba(tones.good, 0.95);
  const n = columns.length;
  const pixels = Math.max(1, Math.floor(axes.plotWidth));
  const plan: { index: number; x0: number; w: number }[] = [];
  if (n <= pixels) {
    const w = axes.plotWidth / Math.max(1, n);
    for (let index = 0; index < n; index += 1) plan.push({ index, x0: axes.plotLeft + index * w, w });
  } else {
    poolPixelPicks(columns, pixels).forEach((index, px) => { if (index >= 0) plan.push({ index, x0: axes.plotLeft + px, w: 1 }); });
  }
  for (const { index, x0, w } of plan) {
    const column = columns[index];
    for (const band of poolDrawnBands(column, totalMb)) {
      const top = axes.y(band.toMb);
      const bottom = axes.y(band.fromMb);
      if (bottom - top <= 0) continue;
      ctx.fillStyle = band.id === "overlap" ? overlapFill : fillFor(band.id);
      ctx.fillRect(x0, top, w + 0.35, bottom - top);
    }
    /* MemAvailable's lower edge, what the floors below are read against. */
    const edge = poolAvailableEdgeMb(column, totalMb);
    if (edge !== null) {
      ctx.fillStyle = edgeFill;
      ctx.fillRect(x0, axes.y(edge) - 0.6, w + 0.35, 1.2);
    }
  }

  /* MemTotal, the floors (this build), and each Run's readings (telemetry). */
  const rightLabel = (y: number, text: string, colour: Rgb, above = true) => {
    ctx.fillStyle = rgba(colour, 1);
    ctx.textAlign = "right";
    ctx.fillText(text, axes.plotRight - 2, y + (above ? -7 : 7));
  };
  if (totalMb !== null) {
    const y = Math.round(axes.y(totalMb)) + 0.5;
    ctx.strokeStyle = rgba(tones.fg, 0.9);
    ctx.lineWidth = 1.5;
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(axes.plotLeft, y);
    ctx.lineTo(axes.plotRight, y);
    ctx.stroke();
    rightLabel(y, `MemTotal ${(totalMb / 1024).toFixed(1)} GiB`, tones.fg);
    const hostY = Math.round(axes.y(totalMb - props.hostFloorGib * 1024)) + 0.5;
    ctx.strokeStyle = rgba(tones.danger, 0.85);
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    ctx.moveTo(axes.plotLeft, hostY);
    ctx.lineTo(axes.plotRight, hostY);
    ctx.stroke();
    rightLabel(hostY, `host floor ${props.hostFloorGib} GiB free`, tones.danger, false);
    const floorsDrawn = new Set<string>();
    const floorLabels: { x: number; y: number; w: number }[] = [];
    for (const lane of props.runs) {
      const floor = lane.run.loadFloor?.gib;
      const start = lane.run.startedAt ? Date.parse(lane.run.startedAt) : null;
      const end = lane.run.endedAt ? Date.parse(lane.run.endedAt) : null;
      if (floor !== undefined && start !== null && end !== null) {
        const y = Math.round(axes.y(totalMb - floor * 1024)) + 0.5;
        ctx.strokeStyle = rgba(tones.warm, 0.95);
        ctx.setLineDash([5, 3]);
        ctx.beginPath();
        ctx.moveTo(axes.x(start), y);
        ctx.lineTo(axes.x(end), y);
        ctx.stroke();
        const key = `${floor}`;
        if (!floorsDrawn.has(key)) {
          floorsDrawn.add(key);
          const label = `load floor ${floor} GiB`;
          const width = ctx.measureText(label).width;
          const x0 = Math.max(axes.plotLeft + 3, Math.min(axes.plotRight - width - 3, axes.x(start) + 3));
          const clear = (x: number, ty: number) => x + width <= axes.plotRight - 3 && !floorLabels.some((box) => Math.abs(box.y - ty) < 13 && x < box.x + box.w + 8 && box.x < x + width + 8);
          /* Below the line, above it, or below it past the labels already there; left out when none is clear. */
          const pastOthers = floorLabels.reduce((right, box) => Math.max(right, box.x + box.w + 10), x0);
          const spot = [{ x: x0, y: y + 7 }, { x: x0, y: y - 7 }, { x: pastOthers, y: y + 7 }].find((candidate) => clear(candidate.x, candidate.y));
          if (spot !== undefined) {
            floorLabels.push({ x: spot.x, y: spot.y, w: width });
            ctx.fillStyle = rgba(tones.warm, 1);
            ctx.textAlign = "left";
            ctx.fillText(label, spot.x, spot.y);
          }
        }
      }
      const pre = lane.run.telemetry?.preSubmitMemAvailableMb ?? null;
      const min = lane.run.telemetry?.minMemAvailableMb ?? null;
      if (min !== null && start !== null && end !== null) {
        const y = Math.round(axes.y(totalMb - min)) + 0.5;
        ctx.strokeStyle = rgba(tones.fg, 0.7);
        ctx.setLineDash([1, 3]);
        ctx.beginPath();
        ctx.moveTo(axes.x(start), y);
        ctx.lineTo(axes.x(end), y);
        ctx.stroke();
      }
      if (pre !== null && lane.readingAt) {
        const x = axes.x(Date.parse(lane.readingAt));
        const y = axes.y(totalMb - pre);
        ctx.setLineDash([]);
        ctx.fillStyle = rgba(tones.fg, 1);
        ctx.strokeStyle = rgba(tones.accent, 1);
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(x, y, 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
    ctx.setLineDash([]);
  }

  /* ComfyUI's own lines, as pins above the plot. */
  let lastLabelRight = Number.NEGATIVE_INFINITY;
  for (const pin of props.pins) {
    const x = Math.round(axes.x(pin.tMs)) + 0.5;
    const colour = pin.kind === "load" ? tones.accent : pin.kind === "sampler" ? tones.good : tones.muted;
    ctx.strokeStyle = rgba(colour, 0.9);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, POOL_CHART.pinTop + 12);
    ctx.lineTo(x, POOL_CHART.plotTop);
    ctx.stroke();
    ctx.fillStyle = rgba(colour, 1);
    ctx.beginPath();
    ctx.moveTo(x - 3, POOL_CHART.pinTop + 12);
    ctx.lineTo(x + 3, POOL_CHART.pinTop + 12);
    ctx.lineTo(x, POOL_CHART.pinTop + 17);
    ctx.fill();
    const text = pin.kind === "load" ? (pin.model ?? "load") : pin.kind === "sampler" ? (pin.steps ?? "sampler") : pin.kind === "executed" ? "done" : pin.kind === "unload" ? "unload" : "unloaded";
    const width = ctx.measureText(text).width;
    const left = x - width / 2;
    if (left > lastLabelRight + 4 && left > axes.plotLeft - 10 && left + width < axes.width) {
      ctx.textAlign = "center";
      ctx.fillText(text, x, POOL_CHART.pinTop + 5);
      lastLabelRight = left + width;
    }
  }

  /* The closure strip. */
  for (const { index, x0, w } of plan) {
    const style = POOL_STATE_STYLE[columns[index].state];
    ctx.fillStyle = rgba(tones.byToken(style.token), style.alpha);
    ctx.fillRect(x0, POOL_STRIP_TOP, w + 0.35, POOL_CHART.stripHeight);
  }

  /* Lanes: the Runs, then ComfyUI's lives with kills and switches. */
  const laneY = (lane: number) => POOL_LANES_TOP + lane * (POOL_CHART.laneHeight + 3);
  ctx.textAlign = "right";
  ctx.fillStyle = rgba(tones.muted, 1);
  ctx.fillText("Runs", axes.plotLeft - 6, laneY(0) + POOL_CHART.laneHeight / 2);
  ctx.fillText("ComfyUI", axes.plotLeft - 6, laneY(1) + POOL_CHART.laneHeight / 2);
  for (const lane of props.runs) {
    if (!lane.run.startedAt || !lane.run.endedAt) continue;
    const x0 = axes.x(Date.parse(lane.run.startedAt));
    const x1 = Math.max(x0 + 2, axes.x(Date.parse(lane.run.endedAt)));
    ctx.fillStyle = rgba(tones.byToken("--color-accent-soft"), 0.55);
    ctx.fillRect(x0, laneY(0), x1 - x0, POOL_CHART.laneHeight);
    const label = lane.run.packageId ?? lane.run.kind;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x0, laneY(0), x1 - x0, POOL_CHART.laneHeight);
    ctx.clip();
    ctx.fillStyle = rgba(tones.fg, 0.95);
    ctx.textAlign = "left";
    ctx.fillText(label, x0 + 3, laneY(0) + POOL_CHART.laneHeight / 2);
    ctx.restore();
  }
  for (const life of props.lives) {
    const x0 = axes.x(life.startedAt ? Date.parse(life.startedAt) : axes.startMs);
    const x1 = Math.max(x0 + 2, axes.x(life.endedAt ? Date.parse(life.endedAt) : axes.endMs));
    const colour = tones.byToken(lifeToken(life.label));
    ctx.fillStyle = rgba(colour, 0.45);
    ctx.fillRect(x0, laneY(1), x1 - x0, POOL_CHART.laneHeight);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x0, laneY(1), x1 - x0, POOL_CHART.laneHeight);
    ctx.clip();
    ctx.fillStyle = rgba(tones.fg, 0.95);
    ctx.textAlign = "left";
    ctx.fillText(`life ${life.index + 1} · ${life.label ?? "no label"}`, x0 + 3, laneY(1) + POOL_CHART.laneHeight / 2);
    ctx.restore();
  }
  for (const entry of props.switches) {
    const x = axes.x(Date.parse(entry.issuedAt));
    const y = laneY(1) + POOL_CHART.laneHeight / 2;
    ctx.fillStyle = rgba(tones.byToken("--color-brand-magenta"), 1);
    ctx.beginPath();
    ctx.moveTo(x, y - 5);
    ctx.lineTo(x + 5, y);
    ctx.lineTo(x, y + 5);
    ctx.lineTo(x - 5, y);
    ctx.fill();
  }
  for (const kill of props.kills) {
    const x = axes.x(Date.parse(kill.at));
    ctx.strokeStyle = rgba(tones.danger, 1);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x, POOL_CHART.plotTop);
    ctx.lineTo(x, laneY(1) + POOL_CHART.laneHeight);
    ctx.stroke();
    ctx.fillStyle = rgba(tones.danger, 1);
    ctx.textAlign = "left";
    ctx.fillText(`kill ${kill.index}`, x + 3, POOL_CHART.plotTop + 8);
  }

  /* Time along the bottom, in the journal's own offset. */
  ctx.fillStyle = rgba(tones.muted, 1);
  ctx.textAlign = "center";
  for (const t of poolTimeTicks(axes.startMs, axes.endMs, axes.plotWidth)) {
    const x = axes.x(t);
    ctx.fillText(machineTime(t, props.clock), x, POOL_AXIS_TOP + POOL_CHART.axisHeight / 2);
  }
}

export function PoolChart(props: PoolChartProps) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const width = useChartWidth(boxRef, 1100, 300, 4000);
  const tones = useTones();
  const axes = useMemo(
    () => poolAxes(width, props.startMs, props.endMs, poolScaleTopMb(props.columns, props.totalMb)),
    [width, props.startMs, props.endMs, props.columns, props.totalMb],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const dpr = Math.max(1, Math.min(3, globalThis.devicePixelRatio || 1));
    const w = Math.round(width * dpr);
    const h = Math.round(POOL_CHART_HEIGHT * dpr);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawPoolChart(ctx, axes, props, tones);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [axes, tones, props.columns, props.runs, props.lives, props.kills, props.switches, props.pins, props.totalMb, props.hostFloorGib, props.clock, width]);

  const cursorX = props.cursor >= 0 && props.columns.length > 0
    ? axes.plotLeft + ((props.cursor + 0.5) / props.columns.length) * axes.plotWidth
    : null;

  return (
    <div ref={boxRef} className="relative min-w-0 overflow-hidden" style={{ height: POOL_CHART_HEIGHT }}>
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={props.label}
        className="block"
        style={{ width, height: POOL_CHART_HEIGHT }}
        onPointerMove={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          const x = event.clientX - rect.left;
          if (x < axes.plotLeft || x > axes.plotRight) return;
          props.onHover(axes.columnAt(x, props.columns.length));
        }}
        onPointerLeave={() => props.onHover(null)}
      />
      {cursorX !== null && (
        <div
          aria-hidden
          className="pointer-events-none absolute w-px"
          style={{ left: cursorX, top: POOL_CHART.plotTop - 4, height: POOL_PLOT_BOTTOM - POOL_CHART.plotTop + 4 + POOL_CHART.stripGap + POOL_CHART.stripHeight, background: "var(--color-fg)", opacity: 0.8 }}
        />
      )}
    </div>
  );
}
