"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { labCompareStageHeight, labCompareStageWatch } from "@/lib/lab/lab-compare-view";

/**
 * A BOX THAT FITS THE WINDOW (Compare's and the take browser's rule,
 * lib/lab/lab-compare-view.ts): as tall as the window less everything above
 * it, measured where it actually starts on the page and again whenever
 * anything above it changes height, less the main column's bottom padding.
 * The caller applies `style` and a `stage-fit:h-(--train-fit-h)` class, so
 * below stage-fit the box is in the page's flow. `key` re-measures when what
 * the box holds changes shape (a run appearing, a set being made).
 */
export function useWindowFit<T extends HTMLElement>(key: unknown): { readonly ref: React.RefObject<T | null>; readonly style: CSSProperties } {
  const ref = useRef<T | null>(null);
  const [top, setTop] = useState<number | null>(null);
  useEffect(() => {
    const box = ref.current;
    const page = globalThis.window;
    if (!box || !page) return;
    const measure = () => {
      const next = Math.round(box.getBoundingClientRect().top + page.scrollY);
      setTop((current) => (current === next ? current : next));
    };
    measure();
    page.addEventListener("resize", measure);
    const observer = typeof globalThis.ResizeObserver === "function" ? new globalThis.ResizeObserver(measure) : null;
    if (observer) for (const element of labCompareStageWatch<Element>(box)) observer.observe(element);
    return () => { page.removeEventListener("resize", measure); observer?.disconnect(); };
  }, [key]);
  return { ref, style: { "--train-fit-h": labCompareStageHeight(top) } as CSSProperties };
}
