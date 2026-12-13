"use client";

import { useEffect, useMemo, useState } from "react";
import { parseColour } from "@/lib/lab/viz/film-score";

/**
 * The theme's colours for a canvas, read from the page's own tokens (no
 * colour literal lives outside the theme), re-read when the theme changes.
 * The same reading Machine mode's Pool chart does.
 */

export type Rgb = readonly [number, number, number];

export interface ChartTones {
  readonly bg: Rgb;
  readonly fg: Rgb;
  readonly muted: Rgb;
  readonly line: Rgb;
  readonly accent: Rgb;
  readonly good: Rgb;
  readonly warm: Rgb;
  readonly danger: Rgb;
  readonly violet: Rgb;
  readonly magenta: Rgb;
}

function readToken(name: string, fallback: string): Rgb {
  try {
    const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return parseColour(value) ?? parseColour(fallback) ?? [128, 128, 128];
  } catch {
    return parseColour(fallback) ?? [128, 128, 128];
  }
}

export const rgba = (colour: Rgb, alpha: number) => `rgba(${colour[0]}, ${colour[1]}, ${colour[2]}, ${alpha})`;

export function useChartTones(): ChartTones {
  const [stamp, setStamp] = useState(0);
  useEffect(() => {
    setStamp((value) => value + 1);
    if (typeof MutationObserver !== "function") return;
    const watch = new MutationObserver(() => setStamp((value) => value + 1));
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class", "style"] });
    return () => watch.disconnect();
  }, []);
  return useMemo(() => ({
    bg: readToken("--color-bg", "#050821"),
    fg: readToken("--color-fg", "#f5f7ff"),
    muted: readToken("--color-muted", "#9aa6d8"),
    line: readToken("--color-line", "#272e63"),
    accent: readToken("--color-accent", "#22ccff"),
    good: readToken("--color-good", "#2cefc7"),
    warm: readToken("--color-warm", "#e8c47f"),
    danger: readToken("--color-danger", "#ff4f8b"),
    violet: readToken("--color-brand-violet", "#8b5cf6"),
    magenta: readToken("--color-brand-magenta", "#e040a0"),
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [stamp]);
}

/** A striped fill for a band nobody's counter names (Machine mode's UNATTRIBUTED hatch). */
export function hatchFill(ctx: CanvasRenderingContext2D, colour: Rgb, alpha: number): CanvasPattern | string {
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
  t.stroke();
  return ctx.createPattern(tile, "repeat") ?? rgba(colour, alpha);
}

/** Size a canvas to its CSS box at the device's pixel ratio and hand back a context in CSS pixels. */
export function prepareCanvas(canvas: HTMLCanvasElement | null, width: number, height: number): CanvasRenderingContext2D | null {
  const ctx = canvas?.getContext("2d");
  if (!canvas || !ctx) return null;
  const dpr = Math.max(1, Math.min(3, globalThis.devicePixelRatio || 1));
  const w = Math.round(width * dpr);
  const h = Math.round(height * dpr);
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  return ctx;
}
