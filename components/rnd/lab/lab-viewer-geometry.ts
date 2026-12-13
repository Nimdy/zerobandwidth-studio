/**
 * THE LAB VIEWER'S GEOMETRY (owner, 2026-12-10: "you are missing alot of ux zoom zoom out"). Pure arithmetic, no DOM:
 * how a picture of `content` pixels sits in a pane of the viewer at a zoom, where a wipe's line falls on screen, and
 * which zoom the + and − buttons step to.
 *
 * A view is kept as a ZOOM and the picture point at the pane's middle, never as pixel offsets: the same view then
 * draws identically in a pane of any size, which is what keeps a source and its result aligned side by side (two
 * half-width panes, one view) and keeps a zoomed picture where it was when the window or the stage changes size.
 * "fit" and "fill" are kept as words and re-measured against the pane every time, so Fit stays fit through a resize.
 *
 * The cursor-anchored zoom is the Forensics viewer's own (`zoomAbout`): the picture point under the pointer stays
 * under it.
 */
import { zoomAbout } from "@/components/rnd/forensics/image-viewer-geometry";

export interface LabSize { readonly width: number; readonly height: number }

/** How the picture is sized: fit (all of it in view), fill (the pane covered), or an exact zoom (1 = one picture pixel per CSS pixel). */
export interface LabView {
  readonly mode: "fit" | "fill" | "zoom";
  /** The zoom when `mode` is "zoom"; ignored otherwise. */
  readonly scale: number;
  /** The picture point (in its own pixels) at the pane's middle, when `mode` is "zoom". */
  readonly cx: number;
  readonly cy: number;
}

/** Where the picture is drawn in a pane: its zoom and its top-left corner, in the pane's CSS pixels. */
export interface LabPlacement { readonly scale: number; readonly x: number; readonly y: number }

export const LAB_VIEW_FIT: LabView = Object.freeze({ mode: "fit", scale: 1, cx: 0, cy: 0 });
export const LAB_MIN_ZOOM = 0.05;
export const LAB_MAX_ZOOM = 16;
/** The zooms + and − step through, as an editor's viewer does: round percentages a person can read. */
export const LAB_ZOOM_STEPS: readonly number[] = Object.freeze([0.05, 0.1, 0.125, 0.25, 0.333, 0.5, 0.667, 0.75, 1, 1.5, 2, 3, 4, 6, 8, 12, 16]);

const clampZoom = (scale: number) => Math.min(LAB_MAX_ZOOM, Math.max(LAB_MIN_ZOOM, scale));
const usable = (size: LabSize) => size.width > 0 && size.height > 0;

/** The zoom at which the whole picture is in the pane (it may enlarge a small take: a viewer shows it as big as it fits). */
export function labFitScale(content: LabSize, pane: LabSize): number {
  if (!usable(content) || !usable(pane)) return 1;
  return Math.min(pane.width / content.width, pane.height / content.height);
}

/** The zoom at which the picture covers the pane, cropping the longer side. */
export function labFillScale(content: LabSize, pane: LabSize): number {
  if (!usable(content) || !usable(pane)) return 1;
  return Math.max(pane.width / content.width, pane.height / content.height);
}

/** The zoom a view draws at in this pane. */
export function labViewScale(view: LabView, content: LabSize, pane: LabSize): number {
  if (view.mode === "fit") return labFitScale(content, pane);
  if (view.mode === "fill") return labFillScale(content, pane);
  return clampZoom(view.scale);
}

/**
 * Where the picture is drawn. Fit and fill are centred. A zoomed picture is settled one axis at a time: along an axis
 * where it is smaller than the pane it sits in the middle (a 52% take in a wider stage has an even band each side,
 * never all of it on one), and along an axis where it overflows it pans only as far as its own edge (never off into
 * black). The wipe's two layers and both side-by-side panes are placed by this one rule, so they stay aligned.
 */
export function labPlace(view: LabView, content: LabSize, pane: LabSize): LabPlacement {
  const scale = labViewScale(view, content, pane);
  if (view.mode !== "zoom") {
    return { scale, x: (pane.width - content.width * scale) / 2, y: (pane.height - content.height * scale) / 2 };
  }
  return settle({ scale, x: pane.width / 2 - view.cx * scale, y: pane.height / 2 - view.cy * scale }, content, pane);
}

/** One axis: centred when the picture is shorter than the pane along it, else held between its two edges. */
function settleAxis(offset: number, picture: number, pane: number): number {
  if (picture <= pane) return (pane - picture) / 2;
  return Math.min(0, Math.max(pane - picture, offset));
}

function settle(placement: LabPlacement, content: LabSize, pane: LabSize): LabPlacement {
  return {
    scale: placement.scale,
    x: settleAxis(placement.x, content.width * placement.scale, pane.width),
    y: settleAxis(placement.y, content.height * placement.scale, pane.height),
  };
}

/** A placement back to a view: the picture point at the pane's middle, once the placement is settled (a drag past an edge leaves nothing to drag back through). */
function viewOf(placement: LabPlacement, content: LabSize, pane: LabSize): LabView {
  const settled = settle(placement, content, pane);
  const cx = (pane.width / 2 - settled.x) / settled.scale;
  const cy = (pane.height / 2 - settled.y) / settled.scale;
  return { mode: "zoom", scale: settled.scale, cx, cy };
}

/**
 * Zoom to `scale`, keeping the picture point under (px, py) in the pane where it is (the pane's middle when no point
 * is given: the buttons and the keys).
 */
export function labZoomAt(view: LabView, content: LabSize, pane: LabSize, scale: number, at?: { readonly x: number; readonly y: number }): LabView {
  const placed = labPlace(view, content, pane);
  const point = at ?? { x: pane.width / 2, y: pane.height / 2 };
  const next = zoomAbout(placed, clampZoom(scale), point.x, point.y);
  return viewOf({ scale: clampZoom(next.scale), x: next.x, y: next.y }, content, pane);
}

/** The next round zoom up (+1) or down (−1) from the one on screen. */
export function labZoomStep(current: number, direction: 1 | -1): number {
  const near = (step: number) => Math.abs(step - current) / current < 0.02;
  if (direction > 0) return LAB_ZOOM_STEPS.find((step) => step > current && !near(step)) ?? LAB_MAX_ZOOM;
  return [...LAB_ZOOM_STEPS].reverse().find((step) => step < current && !near(step)) ?? LAB_MIN_ZOOM;
}

/** Move the picture by (dx, dy) CSS pixels on screen: a drag, or Shift and the wheel. Fit and fill become that zoom, moved. */
export function labPan(view: LabView, content: LabSize, pane: LabSize, dx: number, dy: number): LabView {
  const placed = labPlace(view, content, pane);
  return viewOf({ scale: placed.scale, x: placed.x + dx, y: placed.y + dy }, content, pane);
}

/** The zoom a wheel's turn asks for: smooth, the Forensics viewer's rate (a notch of 100 is about 14%). */
export function labWheelScale(current: number, deltaY: number): number {
  return clampZoom(current * Math.exp(-deltaY * 0.0015));
}

/** The zoom as a person reads it: "100%", "33%", "1600%". */
export function labZoomText(scale: number): string {
  return `${Math.round(scale * 100)}%`;
}

/**
 * THE WIPE'S LINE is a place on the PICTURE (split percent of its width from the left), drawn where that falls on
 * screen: with the picture zoomed and panned the line moves with it, as the picture's own pixel does.
 */
export function labWipeLineX(split: number, placement: LabPlacement, content: LabSize): number {
  /* To a hundredth of a pixel: the line and the clip are drawn on the same number, never a float apart. */
  return Math.round((placement.x + (Math.min(100, Math.max(0, split)) / 100) * content.width * placement.scale) * 100) / 100;
}

/** The split (a whole percent of the picture) under a pane x: a press or a drag on the line. */
export function labSplitAt(x: number, placement: LabPlacement, content: LabSize): number {
  const width = content.width * placement.scale;
  if (!(width > 0)) return 50;
  return Math.round(Math.min(1, Math.max(0, (x - placement.x) / width)) * 100);
}

/** A zoom centred on a picture point (a wipe zooms on its line, so the line stays in the middle of the view). */
export function labCenteredView(scale: number, cx: number, cy: number): LabView {
  return { mode: "zoom", scale: clampZoom(scale), cx, cy };
}

/** The picture point at a pane's middle, wherever the view has put it. */
export function labViewCenter(view: LabView, content: LabSize, pane: LabSize): { readonly x: number; readonly y: number } {
  const placed = labPlace(view, content, pane);
  return { x: (pane.width / 2 - placed.x) / placed.scale, y: (pane.height / 2 - placed.y) / placed.scale };
}
