"use client";

import { useSyncExternalStore } from "react";

/**
 * THE LAB WORKBENCH'S ROOM, remembered in this browser (owner, 2026-12-10): whether the Draft and the Rail are folded
 * away (Theater folds both, so the stage has the width), how wide each is when open, and how big the rail's tiles are.
 * One store, read by the workbench (which lays the columns out) and by the viewer on its stage (whose Theater button
 * and T key fold them), so the two always agree without a prop threaded through every tool.
 *
 * Read after mount: the server renders the default room (both open, default widths, medium tiles), and the browser's
 * own choice replaces it on the first client render. Only the convenience is lost when storage is refused.
 */

export type LabRailSize = "s" | "m" | "l";

export interface LabLayout {
  readonly draftCollapsed: boolean;
  readonly railCollapsed: boolean;
  /** The Draft's and the Rail's width in CSS pixels when dragged; null is the workbench's own default. */
  readonly draftWidth: number | null;
  readonly railWidth: number | null;
  readonly railSize: LabRailSize;
}

export const LAB_LAYOUT_KEY = "zb.rnd.lab.layout";
export const LAB_DRAFT_WIDTH = Object.freeze({ min: 288, max: 560 });
export const LAB_RAIL_WIDTH = Object.freeze({ min: 200, max: 440 });
export const LAB_LAYOUT_DEFAULT: LabLayout = Object.freeze({ draftCollapsed: false, railCollapsed: false, draftWidth: null, railWidth: null, railSize: "m" });

const clampWidth = (value: unknown, range: { min: number; max: number }): number | null =>
  typeof value === "number" && Number.isFinite(value) ? Math.round(Math.min(range.max, Math.max(range.min, value))) : null;

/** A stored room, held to what the workbench can lay out (anything else is the default). */
export function parseLabLayout(text: string | null | undefined): LabLayout {
  if (!text) return LAB_LAYOUT_DEFAULT;
  try {
    const raw = JSON.parse(text) as Record<string, unknown>;
    return Object.freeze({
      draftCollapsed: raw.draftCollapsed === true,
      railCollapsed: raw.railCollapsed === true,
      draftWidth: clampWidth(raw.draftWidth, LAB_DRAFT_WIDTH),
      railWidth: clampWidth(raw.railWidth, LAB_RAIL_WIDTH),
      railSize: raw.railSize === "s" || raw.railSize === "l" ? raw.railSize : "m",
    });
  } catch {
    return LAB_LAYOUT_DEFAULT;
  }
}

let current: LabLayout | null = null;
const listeners = new Set<() => void>();

function read(): LabLayout {
  if (current) return current;
  try {
    current = parseLabLayout(globalThis.localStorage?.getItem(LAB_LAYOUT_KEY));
  } catch {
    current = LAB_LAYOUT_DEFAULT;
  }
  return current;
}

/** Change the room: kept for this page at once, and in this browser for the next visit. */
export function setLabLayout(change: Partial<LabLayout> | ((layout: LabLayout) => Partial<LabLayout>)): void {
  const before = read();
  const patch = typeof change === "function" ? change(before) : change;
  current = parseLabLayout(JSON.stringify({ ...before, ...patch }));
  try {
    globalThis.localStorage?.setItem(LAB_LAYOUT_KEY, JSON.stringify(current));
  } catch {
    /* only the convenience is lost */
  }
  for (const listener of listeners) listener();
}

/** Theater is both side columns folded: on when both are, and a press opens both again. */
export function labTheaterOn(layout: LabLayout): boolean {
  return layout.draftCollapsed && layout.railCollapsed;
}

export function toggleLabTheater(): void {
  setLabLayout((layout) => {
    const on = !labTheaterOn(layout);
    return { draftCollapsed: on, railCollapsed: on };
  });
}

/** Forget what this page holds (tests; another tab's change is read on the next mount). */
export function resetLabLayoutCache(): void {
  current = null;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useLabLayout(): LabLayout {
  return useSyncExternalStore(subscribe, read, () => LAB_LAYOUT_DEFAULT);
}
