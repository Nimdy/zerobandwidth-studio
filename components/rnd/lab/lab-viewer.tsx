"use client";

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { ACCENT_WASH } from "@/components/ui/primitives";
import { LAB_SPEEDS, type LabTransportControl } from "@/components/rnd/lab/lab-transport";
import { labTheaterOn, toggleLabTheater, useLabLayout } from "@/components/rnd/lab/use-lab-layout";
import {
  LAB_VIEW_FIT,
  labCenteredView,
  labViewCenter,
  labPan,
  labPlace,
  labSplitAt,
  labViewScale,
  labWheelScale,
  labWipeLineX,
  labZoomAt,
  labZoomStep,
  labZoomText,
  type LabSize,
  type LabView,
} from "@/components/rnd/lab/lab-viewer-geometry";

/**
 * THE LAB VIEWER (owner, 2026-12-10, paraphrased: it is missing a lot of basic viewer tools, zoom in, zoom out and the rest). The
 * one picture the Lab's video workbench shows a take or a job in, written once for the Run's take (take-frames.tsx,
 * and a still in video-result.tsx) and the Video → Video and Upscale wipe (chain-card.tsx), as an editor's viewer is:
 *
 *   ZOOM     − and + step through round zooms with the zoom read out between them; Fit (all of it), Fill (the frame
 *            covered), 1:1 (one picture pixel per screen pixel) and 2:1; the wheel over the picture zooms about the
 *            pointer, Shift and the wheel pan; a drag pans; a double-click goes 1:1 at that point, and back to Fit.
 *   COMPARE  with a source to compare (a job's source, a take's parent): Wipe (the line drags on the picture), Side by
 *            side, the result alone or the source alone, and Flip between those two. Both are drawn from ONE view at
 *            the result's size, so at every zoom a pixel of one is the same place in the other.
 *   ROOM     Full screen (the picture, its tools and its bar fill the screen; Esc leaves), and on the workbench Theater
 *            (the Draft and the Rail fold away, the stage takes the width; remembered).
 *   OVER     Guides (thirds, title safe and action safe, drawn on the picture so they zoom with it) and Info (size,
 *            rate, frame, zoom).
 *   KEYS     only while the focus is in the viewer, and never while a field in it takes the key: the ? button lists
 *            them (LAB_VIEWER_KEYS).
 *
 * Browser layout and the players only: nothing here makes a request, and the picture is never re-encoded or captured.
 * Playback is the caller's transport (the Lab's one clock); this hands it the keys.
 */

export type LabCompareMode = "wipe" | "side" | "result" | "source";

export interface LabViewerLayer {
  readonly className: string;
  readonly style?: CSSProperties;
}

/** Every key the viewer answers, in the order the ? panel lists them. */
export const LAB_VIEWER_KEYS: readonly { readonly keys: string; readonly does: string; readonly group: "play" | "view" | "compare" }[] = Object.freeze([
  { keys: "Space · K", does: "Play / pause", group: "play" },
  { keys: "J · L", does: "Back / on one second", group: "play" },
  { keys: "← → · , .", does: "Back / on one frame", group: "play" },
  { keys: "Home · End", does: "First / last frame", group: "play" },
  { keys: "< >", does: "Slower / faster", group: "play" },
  { keys: "M", does: "Sound on / off", group: "play" },
  { keys: "+ −", does: "Zoom in / out", group: "view" },
  { keys: "0", does: "Fit", group: "view" },
  { keys: "1 · 2", does: "1:1 · 2:1", group: "view" },
  { keys: "Wheel", does: "Zoom about the pointer (Shift: pan)", group: "view" },
  { keys: "Drag · Double-click", does: "Pan · 1:1 here / Fit", group: "view" },
  { keys: "F", does: "Full screen", group: "view" },
  { keys: "T", does: "Theater (fold the Draft and the Rail)", group: "view" },
  { keys: "G · I", does: "Guides · Info", group: "view" },
  { keys: "C", does: "Next compare view", group: "compare" },
  { keys: "\\", does: "Flip result / source", group: "compare" },
  { keys: "?", does: "This list", group: "compare" },
]);

const COMPARE_ORDER: readonly LabCompareMode[] = ["wipe", "side", "result", "source"];

/** A key typed into a field (or a button's own Space and Enter) belongs to it, never to the viewer. */
export function labViewerKeyIsTyping(target: EventTarget | null, key: string): boolean {
  const element = target as { tagName?: string; isContentEditable?: boolean; type?: string } | null;
  const tag = String(element?.tagName ?? "").toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (element?.isContentEditable) return true;
  if ((tag === "BUTTON" || tag === "A" || tag === "SUMMARY") && (key === " " || key === "Enter")) return true;
  return false;
}

const useMeasureEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** Pixels between the line (or the pane's edge) and a SOURCE or RESULT tag. */
const TAG_GAP = 10;
/** A screen position to a hundredth of a pixel: what is drawn, and what a test or a harness reads back. */
const hundredth = (value: number) => Math.round(value * 100) / 100 + 0;

function Icon({ d, className }: { d: string; className?: string }) {
  return <svg aria-hidden viewBox="0 0 16 16" className={cn("h-3.5 w-3.5 fill-none stroke-current", className)} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>;
}

const tool = "focusable inline-flex h-7 items-center justify-center gap-1 rounded-md px-2 text-meta transition-colors";
const toolIdle = "text-muted hover:bg-panel-2 hover:text-fg";
const toolOn = ACCENT_WASH;

export function LabViewer({
  label,
  width,
  height,
  result,
  source = null,
  resultName = "Result",
  sourceName = "Source",
  defaultCompare = "wipe",
  transport = null,
  bar = null,
  fitHeight,
  stageMedia = false,
  className,
  viewportClassName,
}: {
  /** What the viewer shows, for a screen reader ("The take", "Source and result"). */
  label: string;
  /** The result's own size in pixels: the picture box every layer is drawn at. */
  width: number;
  height: number;
  result: (layer: LabViewerLayer) => ReactNode;
  /** A picture to compare with, drawn at the result's size; none, and the compare tools are not offered. */
  source?: ((layer: LabViewerLayer) => ReactNode) | null;
  resultName?: string;
  sourceName?: string;
  defaultCompare?: LabCompareMode;
  /** The Lab transport driving the players: the play keys act on it. */
  transport?: LabTransportControl | null;
  /** The transport's bar, drawn under the picture inside the viewer (so full screen keeps it). */
  bar?: ReactNode;
  /** A CSS height the picture stays within (the workbench stage's media height). */
  fitHeight?: string;
  /** The viewer is on the workbench stage: from xl it fills the stage (the picture takes the room its tools, transport and the actions under it leave), so the stage never scrolls. */
  stageMedia?: boolean;
  className?: string;
  viewportClassName?: string;
}) {
  const content: LabSize = { width: width > 0 ? width : 1920, height: height > 0 ? height : 1080 };
  const root = useRef<HTMLDivElement | null>(null);
  const viewport = useRef<HTMLDivElement | null>(null);
  const [box, setBox] = useState<LabSize>({ width: 0, height: 0 });
  const [view, setView] = useState<LabView>(LAB_VIEW_FIT);
  const [compare, setCompare] = useState<LabCompareMode>(source ? defaultCompare : "result");
  const [split, setSplit] = useState(50);
  const [guides, setGuides] = useState(false);
  const [info, setInfo] = useState(false);
  const [keysOpen, setKeysOpen] = useState(false);
  const [full, setFull] = useState(false);
  const [inWorkbench, setInWorkbench] = useState(false);
  const [panning, setPanning] = useState(false);
  const layout = useLabLayout();
  const drag = useRef<{ id: number; x: number; y: number; moved: boolean } | null>(null);
  const wiping = useRef<number | null>(null);

  const mode: LabCompareMode = source ? compare : "result";
  /*
   * The compared picture is loaded once a view shows it (a take opens on itself alone: its parent is not fetched until
   * the artist compares), and then kept, so a flip back and forth is instant.
   */
  const [sourceShown, setSourceShown] = useState(mode !== "result");
  useEffect(() => { if (mode !== "result") setSourceShown(true); }, [mode]);
  const side = mode === "side";
  /* Each pane's size: the whole viewport, or half of it side by side. Unmeasured (a server render), the picture's own. */
  const measured = box.width > 0 && box.height > 0;
  const pane: LabSize = measured ? { width: side ? Math.max(1, (box.width - 2) / 2) : box.width, height: box.height } : content;
  const placed = labPlace(view, content, pane);
  const scale = labViewScale(view, content, pane);
  const live = useRef({ view, content, pane, side, box, mode, split });
  live.current = { view, content, pane, side, box, mode, split };

  /* The viewport's size, measured before paint and again whenever it changes (a resize, Theater, full screen). */
  useMeasureEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const measure = () => {
      const width = element.clientWidth ?? 0;
      const height = element.clientHeight ?? 0;
      setBox((current) => (current.width === width && current.height === height ? current : { width, height }));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element as Element);
    return () => observer.disconnect();
  }, []);

  /* Theater is offered only on the workbench, where there are columns to fold. */
  useEffect(() => {
    setInWorkbench(Boolean(root.current?.closest?.("[data-lab-workbench]")));
  }, []);

  /* Full screen is the browser's: followed, never assumed (Esc leaves it without a press here). */
  useEffect(() => {
    if (typeof document === "undefined") return;
    const follow = () => setFull(document.fullscreenElement === root.current && root.current !== null);
    document.addEventListener("fullscreenchange", follow);
    return () => document.removeEventListener("fullscreenchange", follow);
  }, []);

  /* A new picture opens at Fit. */
  useEffect(() => { setView(LAB_VIEW_FIT); }, [content.width, content.height]);

  /* Which pane a viewport point is in, and the point in that pane. */
  const inPane = (x: number, y: number) => {
    const { side: sbs, box: whole } = live.current;
    if (sbs && x > whole.width / 2) return { x: x - whole.width / 2 - 1, y };
    return { x, y };
  };
  const pointOf = (event: { clientX: number; clientY: number }) => {
    const rect = viewport.current?.getBoundingClientRect?.();
    return rect ? inPane(event.clientX - rect.left, event.clientY - rect.top) : null;
  };

  /*
   * The buttons and keys zoom about the middle of the view, and in a wipe about its LINE, centred: a 4K frame at 1:1 is
   * wider than the stage, and the line is what is being judged (2026-09-26: 1:1 opened on the divider). The wheel and a
   * double-click zoom about the pointer.
   */
  const zoomTo = (next: number, at?: { x: number; y: number }) => setView((current) => {
    const { content: picture, pane: room, mode: showing, split: line } = live.current;
    if (at || showing !== "wipe") return labZoomAt(current, picture, room, next, at);
    return labCenteredView(next, (line / 100) * picture.width, labViewCenter(current, picture, room).y);
  });
  const zoomStep = (direction: 1 | -1) => zoomTo(labZoomStep(labViewScale(live.current.view, live.current.content, live.current.pane), direction));
  const fit = () => setView(LAB_VIEW_FIT);
  const fill = () => setView({ ...LAB_VIEW_FIT, mode: "fill" });

  /* The wheel zooms about the pointer (Shift and the wheel pan): a listener that may cancel the page's scroll, which React's own wheel handler may not. */
  useEffect(() => {
    const element = viewport.current;
    if (!element || typeof element.addEventListener !== "function") return;
    const wheel = (event: WheelEvent) => {
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1;
      event.preventDefault();
      const { view: now, content: picture, pane: room } = live.current;
      if (event.shiftKey) {
        const dx = -(event.deltaX || event.deltaY) * unit;
        setView(labPan(now, picture, room, dx, 0));
        return;
      }
      const at = pointOf(event);
      setView(labZoomAt(now, picture, room, labWheelScale(labViewScale(now, picture, room), event.deltaY * unit), at ?? undefined));
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, []);

  /* A drag on the picture pans it; a press without a move only focuses the viewer (its keys then work). */
  const pressPicture = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    root.current?.focus?.({ preventScroll: true });
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };
  const movePicture = (event: ReactPointerEvent<HTMLDivElement>) => {
    const held = drag.current;
    if (!held || held.id !== event.pointerId) return;
    const dx = event.clientX - held.x;
    const dy = event.clientY - held.y;
    if (!held.moved && Math.hypot(dx, dy) < 3) return;
    if (!held.moved) setPanning(true);
    held.moved = true;
    held.x = event.clientX;
    held.y = event.clientY;
    setView((current) => labPan(current, live.current.content, live.current.pane, dx, dy));
  };
  const releasePicture = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (drag.current?.id !== event.pointerId) return;
    drag.current = null;
    setPanning(false);
    event.currentTarget.releasePointerCapture?.(event.pointerId);
  };
  const doubleClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    const at = pointOf(event);
    if (view.mode === "fit") zoomTo(1, at ?? undefined);
    else fit();
  };

  /* The wipe's line: a place on the picture, dragged on screen (whole percents, as the range moves it). */
  const lineX = labWipeLineX(split, placed, content);
  const wipeAt = (clientX: number) => {
    const rect = viewport.current?.getBoundingClientRect?.();
    if (!rect) return;
    setSplit(labSplitAt(clientX - rect.left, placed, content));
  };
  const pressLine = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    wiping.current = event.pointerId;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    wipeAt(event.clientX);
  };
  const moveLine = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (wiping.current === event.pointerId) wipeAt(event.clientX);
  };
  const releaseLine = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (wiping.current !== event.pointerId) return;
    wiping.current = null;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
  };
  const stepSplit = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    const by = event.key === "ArrowRight" || event.key === "ArrowUp" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowDown" ? -1 : 0;
    if (by === 0) return;
    event.preventDefault();
    setSplit((current) => Math.min(100, Math.max(0, Math.round(current) + by * (event.shiftKey ? 10 : 1))));
  };

  const toggleFull = () => {
    if (typeof document === "undefined") return;
    if (document.fullscreenElement) void Promise.resolve(document.exitFullscreen?.()).catch(() => undefined);
    else void Promise.resolve(root.current?.requestFullscreen?.()).catch(() => undefined);
  };
  const flip = () => setCompare((current) => (current === "source" ? "result" : "source"));
  const cycle = () => setCompare((current) => COMPARE_ORDER[(COMPARE_ORDER.indexOf(current) + 1) % COMPARE_ORDER.length]);
  const speedStep = (direction: 1 | -1) => {
    if (!transport) return;
    const at = LAB_SPEEDS.indexOf(transport.rate);
    const next = LAB_SPEEDS[Math.max(0, Math.min(LAB_SPEEDS.length - 1, (at < 0 ? LAB_SPEEDS.indexOf(1) : at) + direction))];
    transport.setRate(next);
  };
  const jump = (seconds: number) => {
    if (!transport) return;
    const wasPlaying = transport.playing;
    const now = transport.moment().seconds;
    transport.seek(Math.max(0, Math.min(transport.duration || Infinity, now + seconds)));
    if (wasPlaying) transport.play();
  };

  /* The keys: only from inside the viewer, never from a field, never with Ctrl, Cmd or Alt (the browser's own). */
  const onKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (labViewerKeyIsTyping(event.target, event.key)) return;
    const key = event.key;
    const lower = key.length === 1 ? key.toLowerCase() : key;
    /* A key the viewer takes goes no further: the Runs browser around an inspector's viewer listens for its own keys on the window. */
    const act = (work: () => void) => { event.preventDefault(); event.stopPropagation(); work(); };
    if (transport) {
      if (key === " " || lower === "k") return act(transport.toggle);
      if (lower === "j") return act(() => jump(-1));
      if (lower === "l") return act(() => jump(1));
      if (key === "ArrowLeft" || key === ",") return act(() => transport.step(-1));
      if (key === "ArrowRight" || key === ".") return act(() => transport.step(1));
      if (key === "Home") return act(() => transport.seek(0));
      if (key === "End") return act(() => (transport.frameTotal !== null ? transport.seekFrame(transport.frameTotal - 1) : transport.seek(transport.duration)));
      if (key === "<") return act(() => speedStep(-1));
      if (key === ">") return act(() => speedStep(1));
      if (lower === "m") return act(() => transport.setMuted(!transport.muted));
    }
    if (key === "+" || key === "=") return act(() => zoomStep(1));
    if (key === "-" || key === "_") return act(() => zoomStep(-1));
    if (key === "0") return act(fit);
    if (key === "1") return act(() => zoomTo(1));
    if (key === "2") return act(() => zoomTo(2));
    if (lower === "f") return act(toggleFull);
    if (lower === "t" && inWorkbench) return act(toggleLabTheater);
    if (lower === "g") return act(() => setGuides((on) => !on));
    if (lower === "i") return act(() => setInfo((on) => !on));
    if (key === "?") return act(() => setKeysOpen((open) => !open));
    if (key === "Escape" && keysOpen) return act(() => setKeysOpen(false));
    if (source && lower === "c") return act(cycle);
    if (source && key === "\\") return act(flip);
  };

  /* Each pane: where it sits in the viewport, and the picture in it at the one view. */
  const contentStyle: CSSProperties = {
    width: content.width,
    height: content.height,
    transform: `translate(${hundredth(placed.x)}px, ${hundredth(placed.y)}px) scale(${Number(placed.scale.toFixed(6))})`,
    transformOrigin: "0 0",
    imageRendering: placed.scale >= 2 ? "pixelated" : undefined,
  };
  const paneStyle = (which: "result" | "source"): CSSProperties => {
    if (side) return which === "source" ? { left: 0, top: 0, bottom: 0, width: pane.width } : { right: 0, top: 0, bottom: 0, width: pane.width };
    const hidden = (mode === "result" && which === "source") || (mode === "source" && which === "result");
    const clip = mode === "wipe" && which === "result" ? { clipPath: `inset(0 0 0 ${Math.max(0, Math.min(box.width || content.width, lineX))}px)` } : {};
    return { inset: 0, visibility: hidden ? "hidden" : undefined, ...clip };
  };
  const layer: LabViewerLayer = { className: "absolute inset-0 h-full w-full object-fill" };
  const theater = labTheaterOn(layout);
  const visibleWidth = box.width || content.width;
  const lineInView = lineX >= 0 && lineX <= visibleWidth;
  const tag = "pointer-events-none absolute top-2 z-20 whitespace-nowrap rounded bg-black/65 px-1.5 py-0.5 text-2xs font-semibold uppercase tracking-wider text-fg";
  const frameText = transport?.frame !== null && transport?.frame !== undefined && transport.frameTotal !== null ? `frame ${transport.frame} / ${transport.frameTotal - 1}` : null;

  const compareButton = (value: LabCompareMode, words: string) => (
    <button key={value} type="button" role="radio" aria-checked={mode === value} data-lab-viewer-compare-mode={value} onClick={() => setCompare(value)} className={cn(tool, "h-6 px-2", mode === value ? toolOn : toolIdle)}>{words}</button>
  );
  const sizeButton = (words: string, title: string, on: boolean, press: () => void) => (
    <button type="button" aria-pressed={on} title={title} onClick={press} className={cn(tool, "h-6 px-1.5 font-mono text-2xs", on ? toolOn : toolIdle)}>{words}</button>
  );
  const near = (target: number) => view.mode === "zoom" && Math.abs(scale - target) < 1e-3;
  /* Thirds, action safe (93%, dashed) and title safe (90%), drawn on the picture so they zoom and pan with it; a line stays one screen pixel. */
  const guideLayer = guides ? (
    <svg data-lab-viewer-guides="" aria-hidden viewBox={`0 0 ${content.width} ${content.height}`} preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full">
      <g stroke="rgba(255,255,255,0.55)" strokeWidth="1" fill="none">
        {[1, 2].map((third) => <line key={`v${third}`} x1={(content.width * third) / 3} x2={(content.width * third) / 3} y1={0} y2={content.height} vectorEffect="non-scaling-stroke" />)}
        {[1, 2].map((third) => <line key={`h${third}`} y1={(content.height * third) / 3} y2={(content.height * third) / 3} x1={0} x2={content.width} vectorEffect="non-scaling-stroke" />)}
      </g>
      <rect x={content.width * 0.035} y={content.height * 0.035} width={content.width * 0.93} height={content.height * 0.93} fill="none" stroke="rgba(255,214,102,0.55)" strokeDasharray="6 5" vectorEffect="non-scaling-stroke" />
      <rect x={content.width * 0.05} y={content.height * 0.05} width={content.width * 0.9} height={content.height * 0.9} fill="none" stroke="rgba(255,214,102,0.85)" vectorEffect="non-scaling-stroke" />
    </svg>
  ) : null;
  /* A press on one of the viewer's buttons gives the focus back to the viewer, so Space plays rather than pressing the button again (a key press keeps it on the button). */
  const refocus = (event: ReactMouseEvent<HTMLDivElement>) => {
    const target = event.target as { closest?: (selector: string) => unknown } | null;
    if (event.detail > 0 && target?.closest?.("button")) root.current?.focus?.({ preventScroll: true });
  };

  return (
    <div
      ref={root}
      tabIndex={0}
      role="group"
      aria-label={`${label}: viewer (press ? for its keys)`}
      data-lab-viewer=""
      data-lab-viewer-full={full ? "" : undefined}
      onKeyDown={onKey}
      onClick={refocus}
      className={cn(
        "relative min-w-0 rounded-lg outline-none focus-visible:ring-1 focus-visible:ring-accent/60",
        full ? "flex h-full w-full flex-col gap-1.5 bg-black p-3" : stageMedia ? "space-y-1.5 xl:flex xl:min-h-0 xl:flex-1 xl:flex-col xl:gap-1.5 xl:space-y-0" : "space-y-1.5",
        className,
      )}
    >
      {/* THE VIEWER'S TOOLS: compare on the left, zoom and the room on the right; one line, wrapping on a narrow stage. */}
      <div data-lab-viewer-tools="" className="@container flex flex-wrap items-center gap-x-2 gap-y-1">
        {source && (
          <div role="radiogroup" aria-label="Compare" className="flex items-center gap-0.5 rounded-lg border border-line bg-panel/70 p-0.5">
            {compareButton("wipe", "Wipe")}
            {compareButton("side", "Side by side")}
            {compareButton("result", resultName)}
            {compareButton("source", sourceName)}
            <button type="button" aria-label="Flip" title={`Flip between ${resultName.toLowerCase()} and ${sourceName.toLowerCase()} (\\)`} onClick={flip} className={cn(tool, "h-6 px-1.5", toolIdle)}>
              <Icon d="M3 5h9m0 0-2-2m2 2-2 2M13 11H4m0 0 2-2m-2 2 2 2" />
              <span className="hidden @[56rem]:inline">Flip</span>
            </button>
          </div>
        )}
        {source && mode === "wipe" && (
          <span className="inline-flex items-center gap-1.5 text-2xs text-muted">
            <span data-wipe-legend="source" className="hidden font-semibold uppercase tracking-wider text-fg/80 @[64rem]:inline">{`${sourceName} ◂`}</span>
            <input aria-label={`Wipe between the ${sourceName.toLowerCase()} and the ${resultName.toLowerCase()}`} aria-valuetext={`${Math.round(split)}% ${sourceName.toLowerCase()}, ${Math.round(100 - split)}% ${resultName.toLowerCase()}`} type="range" min={0} max={100} step={1} value={split} onChange={(event) => setSplit(Number(event.target.value))} onKeyDown={stepSplit} className="focusable w-20 accent-[var(--color-accent)] @[64rem]:w-32" />
            <span data-wipe-legend="result" className="hidden font-semibold uppercase tracking-wider text-fg/80 @[64rem]:inline">{`▸ ${resultName}`}</span>
          </span>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-1">
          <div className="flex items-center gap-0.5 rounded-lg border border-line bg-panel/70 p-0.5">
            <button type="button" aria-label="Zoom out" title="Zoom out (−)" onClick={() => zoomStep(-1)} className={cn(tool, "h-6 w-6 px-0", toolIdle)}><Icon d="M3.5 8h9" /></button>
            <output aria-label="Zoom" aria-live="off" data-lab-viewer-zoom={scale.toFixed(4)} className="min-w-[3.25rem] text-center font-mono text-2xs tabular-nums text-fg">{labZoomText(scale)}</output>
            <button type="button" aria-label="Zoom in" title="Zoom in (+)" onClick={() => zoomStep(1)} className={cn(tool, "h-6 w-6 px-0", toolIdle)}><Icon d="M3.5 8h9M8 3.5v9" /></button>
          </div>
          <div className="flex items-center gap-0.5 rounded-lg border border-line bg-panel/70 p-0.5">
            {sizeButton("Fit", "All of the picture in view (0)", view.mode === "fit", fit)}
            {sizeButton("Fill", "The frame covered, the long side cropped", view.mode === "fill", fill)}
            {sizeButton("1:1", "One picture pixel per screen pixel (1)", near(1), () => zoomTo(1))}
            {sizeButton("2:1", "Twice the picture's own size (2)", near(2), () => zoomTo(2))}
          </div>
          <div className="flex items-center gap-0.5 rounded-lg border border-line bg-panel/70 p-0.5">
            <button type="button" aria-label="Guides" aria-pressed={guides} title="Thirds, title safe and action safe (G)" onClick={() => setGuides((on) => !on)} className={cn(tool, "h-6 w-7 px-0", guides ? toolOn : toolIdle)}><Icon d="M6 2v12M10 2v12M2 6h12M2 10h12" /></button>
            <button type="button" aria-label="Info" aria-pressed={info} title="Size, rate, frame and zoom on the picture (I)" onClick={() => setInfo((on) => !on)} className={cn(tool, "h-6 w-7 px-0", info ? toolOn : toolIdle)}><Icon d="M8 7v4.5M8 4.6v.1M8 14.5a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13Z" /></button>
            {inWorkbench && (
              <button type="button" aria-label="Theater" aria-pressed={theater} title={theater ? "Bring back the Draft and the Rail (T)" : "Fold the Draft and the Rail away: the stage takes the width (T)"} onClick={toggleLabTheater} className={cn(tool, "h-6 w-7 px-0", theater ? toolOn : toolIdle)}><Icon d="M1.5 4h13v8h-13zM4.5 4v8M11.5 4v8" /></button>
            )}
            <button type="button" aria-label={full ? "Leave full screen" : "Full screen"} aria-pressed={full} title={full ? "Leave full screen (F or Esc)" : "Full screen (F)"} onClick={toggleFull} className={cn(tool, "h-6 w-7 px-0", full ? toolOn : toolIdle)}>
              <Icon d={full ? "M6 2v4H2M10 2v4h4M6 14v-4H2M10 14v-4h4" : "M2 6V2h4M14 6V2h-4M2 10v4h4M14 10v4h-4"} />
            </button>
            <button type="button" aria-label="Keys" aria-expanded={keysOpen} title="The viewer's keys (?)" onClick={() => setKeysOpen((open) => !open)} className={cn(tool, "h-6 w-7 px-0 font-semibold", keysOpen ? toolOn : toolIdle)}>?</button>
          </div>
        </div>
      </div>

      {/* THE PICTURE: one or two panes, each drawing the picture at the one view. */}
      <div
        ref={viewport}
        data-lab-viewer-viewport=""
        data-lab-stage-media={stageMedia && !full ? "" : undefined}
        data-lab-viewer-compare={mode}
        onPointerDown={pressPicture}
        onPointerMove={movePicture}
        onPointerUp={releasePicture}
        onPointerCancel={releasePicture}
        onDoubleClick={doubleClick}
        className={cn(
          "relative w-full select-none overflow-hidden rounded-md border border-line bg-black touch-none",
          panning ? "cursor-grabbing" : "cursor-grab",
          full ? "min-h-0 flex-1" : cn("aspect-(--lab-aspect)", fitHeight && "max-h-(--lab-fit-h)", viewportClassName, stageMedia && "xl:aspect-auto xl:max-h-none xl:min-h-32 xl:flex-1"),
        )}
        style={full ? undefined : ({ "--lab-aspect": `${content.width} / ${content.height}`, ...(fitHeight ? { "--lab-fit-h": fitHeight } : {}) } as CSSProperties)}
      >
        {source && (sourceShown || mode !== "result") && (
          <div data-lab-viewer-pane="source" className="absolute overflow-hidden" style={paneStyle("source")}>
            <div data-lab-viewer-content="" className="absolute left-0 top-0" style={contentStyle}>{source(layer)}{guideLayer}</div>
          </div>
        )}
        <div data-lab-viewer-pane="result" className="absolute overflow-hidden" style={paneStyle("result")}>
          <div data-lab-viewer-content="" className="absolute left-0 top-0" style={contentStyle}>
            {result(layer)}
            {guideLayer}
          </div>
        </div>

        {side && <span aria-hidden className="pointer-events-none absolute inset-y-0 left-1/2 z-10 w-0.5 -translate-x-1/2 bg-line-strong" />}

        {/* SOURCE and RESULT are drawn over the viewport, never on the picture: beside the line in a wipe (held to the edge when it is out of view), on each pane side by side. */}
        {source && mode === "wipe" && (
          <div data-wipe-tags="" className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
            <span data-wipe-tag="source" className={tag} style={{ right: Math.max(TAG_GAP, visibleWidth - lineX + TAG_GAP) }}>{sourceName}</span>
            <span data-wipe-tag="result" className={tag} style={{ left: Math.max(TAG_GAP, lineX + TAG_GAP) }}>{resultName}</span>
          </div>
        )}
        {source && mode !== "wipe" && (
          <div data-wipe-tags="" className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
            {(side || mode === "source") && <span data-wipe-tag="source" className={tag} style={{ left: TAG_GAP }}>{sourceName}</span>}
            {(side || mode === "result") && <span data-wipe-tag="result" className={tag} style={side ? { left: pane.width + 2 + TAG_GAP } : { left: TAG_GAP }}>{resultName}</span>}
          </div>
        )}
        {source && mode === "wipe" && lineInView && (
          <div
            aria-hidden
            data-wipe-divider=""
            title="Drag to move the wipe"
            className="absolute inset-y-0 z-10 w-8 -translate-x-1/2 cursor-ew-resize touch-none"
            style={{ left: lineX }}
            onPointerDown={pressLine} onPointerMove={moveLine} onPointerUp={releaseLine} onPointerCancel={releaseLine}
            onDoubleClick={(event) => event.stopPropagation()}
          >
            <span className="absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 bg-accent shadow-[0_0_0_1px_rgba(0,0,0,0.45)]" />
            <span className="absolute left-1/2 top-1/2 flex h-7 w-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-accent bg-black/70 text-accent">
              <svg viewBox="0 0 16 16" className="h-3.5 w-3.5 fill-current"><path d="M6 3.5 1.5 8 6 12.5zM10 3.5v9L14.5 8z" /></svg>
            </span>
          </div>
        )}

        {info && (
          <p data-lab-viewer-info="" className="pointer-events-none absolute bottom-2 left-2 z-20 rounded bg-black/70 px-2 py-1 font-mono text-2xs tabular-nums text-fg/90">
            {[`${content.width}×${content.height}`, transport?.fps ? `${Number(transport.fps.toFixed(3))} fps` : null, frameText, labZoomText(scale), transport && transport.rate !== 1 ? `${transport.rate}×` : null].filter(Boolean).join(" · ")}
          </p>
        )}
        {view.mode !== "fit" && (
          <button type="button" onPointerDown={(event) => event.stopPropagation()} onClick={fit} className="absolute bottom-2 right-2 z-20 rounded-md bg-black/70 px-2 py-0.5 text-2xs text-fg/90 hover:bg-black/90 focusable">
            {`${labZoomText(scale)} · back to Fit`}
          </button>
        )}
        {keysOpen && (
          <div data-lab-viewer-keys="" role="dialog" aria-label="The viewer's keys" onPointerDown={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()} className="absolute right-2 top-2 z-30 max-h-[calc(100%-1rem)] w-[22rem] max-w-[calc(100%-1rem)] cursor-default overflow-y-auto rounded-lg border border-line-strong bg-panel/95 p-3 shadow-xl backdrop-blur">
            <div className="mb-2 flex items-center justify-between">
              <p className="text-meta font-semibold text-fg">Keys, with the viewer focused</p>
              <button type="button" aria-label="Close the keys" onClick={() => setKeysOpen(false)} className={cn(tool, "h-6 w-6 px-0", toolIdle)}>×</button>
            </div>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-2xs">
              {LAB_VIEWER_KEYS.filter((entry) => (entry.group !== "play" || transport) && (entry.group !== "compare" || source || entry.keys === "?") && (entry.keys !== "T" || inWorkbench)).map((entry) => (
                <div key={entry.keys} className="contents">
                  <dt><kbd className="rounded border border-line bg-bg px-1 font-mono text-fg">{entry.keys}</kbd></dt>
                  <dd className="text-muted">{entry.does}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-2 text-3xs leading-relaxed text-muted">Click the picture to focus the viewer. Keys never act while you type in a field.</p>
          </div>
        )}
      </div>

      {bar && <div data-lab-viewer-bar="">{bar}</div>}
    </div>
  );
}
