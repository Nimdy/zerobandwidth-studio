"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { filmSpectrogramRamp, parseColour } from "@/lib/lab/viz/film-score";
import { paintArrival, type ArrivalTones } from "@/lib/lab/viz/arrival-paint";
import type { FilmArrivalSamples } from "@/lib/lab/viz/film-client";

/**
 * AN ARRIVAL MAP ON A CANVAS, painted to a playhead frame: arrived pixels in
 * the colour of WHEN they arrived (the theme's accent, early, through green
 * and amber to magenta, late), pending pixels of the edit dim, pixels that
 * never arrived hatched, and everything outside the edit grey. The canvas is
 * the map's own size, scaled by CSS: one sample, one canvas pixel.
 */

function token(name: string, fallback: string): string {
  try {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
  } catch {
    return fallback;
  }
}

function rgb(name: string, fallback: string): [number, number, number] {
  return parseColour(token(name, fallback)) ?? parseColour(fallback) ?? [128, 128, 128];
}

function mix(a: readonly number[], b: readonly number[], share: number): [number, number, number] {
  return [0, 1, 2].map((channel) => Math.round(a[channel] * (1 - share) + b[channel] * share)) as [number, number, number];
}

/** The map's colours from the theme, read again whenever the theme changes. */
export function useArrivalTones(): ArrivalTones {
  const [stamp, setStamp] = useState(0);
  useEffect(() => {
    if (typeof MutationObserver !== "function") return;
    const watch = new MutationObserver(() => setStamp((value) => value + 1));
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class", "style"] });
    return () => watch.disconnect();
  }, []);
  return useMemo(() => {
    const bg = rgb("--color-bg", "#050821");
    const muted = rgb("--color-muted", "#9aa6d8");
    return {
      ramp: filmSpectrogramRamp([token("--color-accent", "#22ccff"), token("--color-good", "#2cefc7"), token("--color-warm", "#e8c47f"), token("--color-brand-magenta", "#c05cff")]),
      /* Waiting: the edit's own tone, a blue that is plainly not grey; outside: a darker grey. */
      pending: mix(bg, rgb("--color-line-strong", "#4a55b4"), 0.6),
      outside: mix(bg, muted, 0.2),
      hatchA: rgb("--color-line-strong", "#4a55b4"),
      hatchB: bg,
    };
  }, [stamp]);
}

/** The ramp as a CSS gradient for the legend (the same four theme tokens). */
export const ARRIVAL_RAMP_CSS = "linear-gradient(90deg, var(--color-accent), var(--color-good), var(--color-warm), var(--color-brand-magenta))";

export function ArrivalMapCanvas({ map, frame, label, className }: { map: FilmArrivalSamples; frame: number; label: string; className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const tones = useArrivalTones();
  const imageRef = useRef<ImageData | null>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    if (canvas.width !== map.width || canvas.height !== map.height) {
      canvas.width = map.width;
      canvas.height = map.height;
      imageRef.current = null;
    }
    const image = imageRef.current ?? ctx.createImageData(map.width, map.height);
    imageRef.current = image;
    paintArrival(map.samples, map.width, map.frames, frame, tones, image.data);
    ctx.putImageData(image, 0, 0);
  }, [map, frame, tones]);
  return <canvas ref={canvasRef} role="img" aria-label={label} className={className} style={{ aspectRatio: `${map.width} / ${map.height}` }} />;
}
