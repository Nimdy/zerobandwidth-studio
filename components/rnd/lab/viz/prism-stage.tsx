"use client";

import { useEffect, useRef, type CSSProperties, type MutableRefObject } from "react";
import { parseColor } from "@/lib/lab/viz/gl";
import type { PrismReadout } from "@/lib/lab/viz/prism-view";
import type { VizStageApi } from "@/components/rnd/lab/viz/viz-stage";
import type { PrismPlane, PrismPlanes } from "@/components/rnd/lab/viz/use-prism-data";

/**
 * THE PRISM ON THE STAGE: v1's picture box, the same fit and the same shape,
 * holding four pictures of one latent frame at one step, each on the token
 * grid the model worked on (one cell per token, never smoothed):
 *
 *   the real guess           |  the arm's guess             (depictions)
 *   the change, per token    |  the change over the real guess
 *
 * The two guesses side by side are depictions (ComfyUI's LTXAV latent2rgb
 * table), never a decode. The change is the route's token map on one ramp.
 * The box is the stage's own (data-stage-fit), so switching between the
 * Block and the Prism never moves or resizes the column; the canvas is sized
 * from its box and nothing in the box is sized from the canvas. Each
 * quadrant's name is drawn INTO the canvas, so a saved frame or loop says
 * which picture is which (the page's own text does not travel with a file).
 *
 * So is everything that comes and goes with the selection: latent frame 0's
 * caveat is a band across the two guesses, and a step that cannot be read
 * says why in its quadrants, wrapped. Neither is a row of the held column: a
 * row that appears only at frame 0 or on a read error took its height from the
 * fit box, the one row that gives, and the picture shrank and grew with the
 * selection (review of b761dcea: 745.6x422.5 to 693.5x393.0 at 1440x900).
 */

export interface PrismQuadrantLabels {
  readonly real: string;
  readonly arm: string;
  readonly map: string;
  readonly overlay: string;
  /** Drawn across the two guesses when set (latent frame 0's caveat). */
  readonly caveat?: string | null;
}

const QUADRANTS = ["real", "arm", "map", "overlay"] as const;
type Quadrant = (typeof QUADRANTS)[number];

function themeColor(name: string, fallback: readonly [number, number, number]): string {
  let value: string | null = null;
  try { value = getComputedStyle(document.documentElement).getPropertyValue(name); } catch { value = null; }
  const [r, g, b] = parseColor(value, fallback);
  return `rgb(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)})`;
}

/** Words into lines no wider than `width` at the context's current font. */
function wrapLines(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    const next = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(next).width > width) { lines.push(line); line = word; } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

/** The rectangle a plane of this shape fills inside a cell, centred, its own proportions kept. */
function contain(plane: { width: number; height: number }, x: number, y: number, width: number, height: number) {
  const scale = Math.min(width / plane.width, height / plane.height);
  const w = plane.width * scale;
  const h = plane.height * scale;
  return { x: x + (width - w) / 2, y: y + (height - h) / 2, w, h };
}

export function drawPrismPicture(
  canvas: HTMLCanvasElement,
  planes: PrismPlanes | null,
  cssWidth: number,
  cssHeight: number,
  scale: number,
  status: string,
  labels: PrismQuadrantLabels | null = null,
): void {
  const dpr = Math.min(2, globalThis.devicePixelRatio || 1) * scale;
  const width = Math.max(1, Math.round(cssWidth * dpr));
  const height = Math.max(1, Math.round(cssHeight * dpr));
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.fillStyle = themeColor("--color-bg", [0.02, 0.03, 0.13]);
  ctx.fillRect(0, 0, width, height);
  const gutter = Math.max(1, Math.round(2 * dpr));
  const cellW = (width - gutter) / 2;
  const cellH = (height - gutter) / 2;
  const cells: Record<Quadrant, { x: number; y: number }> = {
    real: { x: 0, y: 0 },
    arm: { x: cellW + gutter, y: 0 },
    map: { x: 0, y: cellH + gutter },
    overlay: { x: cellW + gutter, y: cellH + gutter },
  };
  ctx.fillStyle = themeColor("--color-line", [0.15, 0.18, 0.39]);
  ctx.fillRect(Math.floor(cellW), 0, gutter, height);
  ctx.fillRect(0, Math.floor(cellH), width, gutter);
  ctx.imageSmoothingEnabled = false;
  for (const quadrant of QUADRANTS) {
    const plane: PrismPlane | null = planes?.[quadrant] ?? null;
    const cell = cells[quadrant];
    if (!plane) {
      /* The status, wrapped to the cell: "reading…", or why this step cannot be read. */
      const font = Math.round(11 * dpr);
      ctx.fillStyle = themeColor("--color-muted", [0.6, 0.65, 0.85]);
      ctx.font = `${font}px ui-monospace, SFMono-Regular, Menlo, monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const lines = wrapLines(ctx, status, cellW - 16 * dpr).slice(0, Math.max(1, Math.floor((cellH - 8 * dpr) / (font * 1.3))));
      lines.forEach((line, n) => ctx.fillText(line, cell.x + cellW / 2, cell.y + cellH / 2 + (n - (lines.length - 1) / 2) * font * 1.3, cellW - 8 * dpr));
      continue;
    }
    const source = document.createElement("canvas");
    source.width = plane.width;
    source.height = plane.height;
    const sourceCtx = source.getContext("2d");
    if (!sourceCtx) continue;
    sourceCtx.putImageData(new ImageData(new Uint8ClampedArray(plane.data), plane.width, plane.height), 0, 0);
    const box = contain(plane, cell.x, cell.y, cellW, cellH);
    ctx.drawImage(source, 0, 0, plane.width, plane.height, box.x, box.y, box.w, box.h);
  }
  if (!labels) return;
  const size = Math.max(9, Math.round(10.5 * dpr));
  if (labels.caveat) {
    /* A band along the foot of the two guesses: what their colours at this latent frame are not. */
    ctx.font = `${size}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    const pad = Math.round(4 * dpr);
    const lines = wrapLines(ctx, labels.caveat, width - 4 * pad).slice(0, 3);
    const band = lines.length * size * 1.3 + 2 * pad;
    ctx.globalAlpha = 0.82;
    ctx.fillStyle = themeColor("--color-bg", [0.02, 0.03, 0.13]);
    ctx.fillRect(0, cellH - band, width, band);
    ctx.globalAlpha = 1;
    ctx.fillStyle = themeColor("--color-warm", [1, 0.72, 0.36]);
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    lines.forEach((line, n) => ctx.fillText(line, 2 * pad, cellH - band + pad + n * size * 1.3, width - 4 * pad));
  }
  ctx.font = `${size}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  const pad = Math.round(3 * dpr);
  for (const quadrant of QUADRANTS) {
    const cell = cells[quadrant];
    const text = labels[quadrant];
    const room = cellW - 4 * pad;
    const width = Math.min(room, ctx.measureText(text).width);
    ctx.globalAlpha = 0.8;
    ctx.fillStyle = themeColor("--color-bg", [0.02, 0.03, 0.13]);
    ctx.fillRect(cell.x + pad, cell.y + pad, width + 2 * pad, size + 2 * pad);
    ctx.globalAlpha = 1;
    ctx.fillStyle = themeColor("--color-fg", [0.96, 0.97, 1]);
    ctx.fillText(text, cell.x + 2 * pad, cell.y + 2 * pad, room);
  }
}

export function PrismStage({
  planes,
  aspect,
  labels,
  readout,
  status,
  apiRef,
}: {
  planes: PrismPlanes | null;
  /** The stage's own shape (stageAspect of the take), so the box is v1's box. */
  aspect: number;
  labels: PrismQuadrantLabels;
  readout: PrismReadout;
  /** What an empty quadrant says while its tensors are read (or why they cannot be). */
  status: string;
  apiRef: MutableRefObject<VizStageApi | null>;
}) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const mirrorsRef = useRef(new Set<(source: HTMLCanvasElement) => void>());
  const mirrorTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  useEffect(() => () => { if (mirrorTimerRef.current) clearInterval(mirrorTimerRef.current); }, []);
  const drawRef = useRef<(scale?: number) => void>(() => undefined);
  const readoutRef = useRef(readout);
  readoutRef.current = readout;
  const labelsRef = useRef(labels);
  labelsRef.current = labels;
  const labelKey = `${labels.real}|${labels.arm}|${labels.map}|${labels.overlay}|${labels.caveat ?? ""}`;

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;
    const draw = (scale = 1) => {
      drawPrismPicture(canvas, planes, Math.max(1, wrap.clientWidth), Math.max(1, wrap.clientHeight), scale, status, labelsRef.current);
      if (scale === 1) for (const mirror of mirrorsRef.current) mirror(canvas);
    };
    drawRef.current = draw;
    draw();
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(() => draw()) : null;
    observer?.observe(wrap);
    return () => observer?.disconnect();
  }, [planes, status, labelKey]);

  apiRef.current = {
    snapshot(scale: number) {
      const canvas = canvasRef.current;
      if (!canvas) return null;
      drawRef.current(scale);
      const copy = document.createElement("canvas");
      copy.width = canvas.width;
      copy.height = canvas.height;
      copy.getContext("2d")?.drawImage(canvas, 0, 0);
      drawRef.current(1);
      return copy;
    },
    mirror(target) {
      /*
       * A recording needs frames at a steady rate: the Prism redraws only when its step changes, and a canvas
       * captured from a stream that is painted twice a step records late or not at all (a first loop held only
       * "reading" frames). While anything mirrors it, the picture is copied out thirty times a second.
       */
      mirrorsRef.current.add(target);
      const canvas = canvasRef.current;
      if (canvas) target(canvas);
      mirrorTimerRef.current ??= setInterval(() => {
        const current = canvasRef.current;
        if (current) for (const mirror of mirrorsRef.current) mirror(current);
      }, 1000 / 30);
      return () => {
        mirrorsRef.current.delete(target);
        if (mirrorsRef.current.size === 0 && mirrorTimerRef.current) { clearInterval(mirrorTimerRef.current); mirrorTimerRef.current = null; }
      };
    },
    canvasSize() {
      const canvas = canvasRef.current;
      return canvas ? { width: canvas.width, height: canvas.height } : null;
    },
    readout() {
      return readoutRef.current;
    },
  };

  const shape = { "--stage-aspect": String(aspect) } as CSSProperties;
  return (
    <div data-stage data-prism-stage className="flex flex-col gap-2 stage-fit:contents" style={shape}>
      {/* The same fit box as the Block's (viz-stage.tsx): at stage-fit it is the one row that gives. */}
      <div data-stage-fit className="stage-fit:h-[calc((100cqw_-_2px)/var(--stage-aspect)_+_2px)] stage-fit:min-h-[10rem] stage-fit:[container-type:size]">
        <div className="relative overflow-hidden rounded-lg border border-line bg-bg stage-fit:mx-auto stage-fit:w-[min(100cqw,calc((100cqh_-_2px)*var(--stage-aspect)_+_2px))]">
          <div ref={wrapRef} className="relative aspect-(--stage-aspect) w-full">
            <canvas ref={canvasRef} aria-hidden="true" className="absolute inset-0 block h-full w-full" />
            <ul className="sr-only">
              <li>Top left: {labels.real}</li>
              <li>Top right: {labels.arm}</li>
              <li>Bottom left: {labels.map}</li>
              <li>Bottom right: {labels.overlay}</li>
              {labels.caveat && <li>{labels.caveat}</li>}
              {!planes && <li>{status}</li>}
            </ul>
          </div>
        </div>
      </div>
      {/* One line each where the stage is held: a longer arm name or σ never takes a line from the picture. */}
      <div className="space-y-0.5 font-mono text-2xs leading-snug [overflow-wrap:anywhere]">
        <p title={readout.beat} className="font-semibold text-fg stage-fit:truncate">{readout.beat}</p>
        <p title={readout.clock} className="text-muted stage-fit:truncate">{readout.clock}</p>
      </div>
    </div>
  );
}
