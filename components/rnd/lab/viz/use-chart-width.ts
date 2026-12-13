"use client";

import { useEffect, useState, type RefObject } from "react";

/**
 * A CHART DRAWN IN CSS PIXELS. An SVG whose viewBox is a fixed width scales
 * its text with the box: the Descent's 8-unit labels rendered at about 5 px
 * on a 390 px phone (review, 2026-09-27). The Visualize charts lay out in the
 * width they are actually given instead, so a 10 px label is 10 px at every
 * width. Before the first measurement (and where ResizeObserver is missing)
 * the fallback width is used.
 */
export function useChartWidth(ref: RefObject<HTMLElement | null>, fallback: number, min: number, max: number): number {
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver !== "function") return;
    const measure = () => {
      const measured = Math.round(element.getBoundingClientRect().width);
      if (measured > 0) setWidth(Math.max(min, Math.min(max, measured)));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, min, max]);
  return width;
}
