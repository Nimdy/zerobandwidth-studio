"use client";
import { useEffect } from "react";

/** The app header, which every pinned element sits under. */
export const APP_HEADER_SELECTOR = "body > header";

/**
 * THE HEADER'S REAL HEIGHT, never a constant (2026-09-27). `--header-h` was 59px, the header's
 * height when it is one row, and on the Spark it is 100px from 1280 to about 1579px wide (1366,
 * 1440 and 1536 laptops): the right-hand cluster wraps and ConnectionStatus drops to a second
 * line. The stage tabs pinned at 59px then sat 41 of their 52px under the header, and the Director
 * and the Production rail lost their top 29px. The header's height depends on its content, so it
 * is measured: this writes its border-box height onto <html> whenever it changes, and everything
 * pinned under it reads `--header-h` (and `--sticky-top`, which is computed from it). The value in
 * globals.css is only the first paint, before this runs.
 */
export function HeaderHeight() {
  useEffect(() => {
    const header = document.querySelector<HTMLElement>(APP_HEADER_SELECTOR);
    if (!header || typeof ResizeObserver !== "function") return;
    const root = document.documentElement;
    /* Border box, not the observer's content box: the header's padding and bottom border are part of what covers the page. */
    const write = () => root.style.setProperty("--header-h", `${header.getBoundingClientRect().height}px`);
    write();
    const observer = new ResizeObserver(write);
    observer.observe(header);
    return () => {
      observer.disconnect();
      root.style.removeProperty("--header-h");
    };
  }, []);
  return null;
}
