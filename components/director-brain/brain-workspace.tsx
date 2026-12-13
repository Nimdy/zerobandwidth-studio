"use client";
import * as React from "react";
import { cn } from "@/lib/utils";
import { optionTone, overlaySurface, PANEL_1 } from "@/components/ui/primitives";

/**
 * THE BRAIN'S INSPECTION WORKSPACE (2026-12-01 redesign): a centre pane between optional left and right panes, each side
 * independently resizable (drag, or the arrow keys on its separator) and collapsible to a labelled rail, with the whole
 * workspace able to go full screen. It fills the window between the page's head and the radio transport, so each pane
 * scrolls on its own and nothing hides under the header or the transport.
 *
 * Widths and collapsed sides are a browser preference, kept the way the artist workspace keeps the Director sidebar's
 * (`localStorage`, read after mount, every access in try/catch; memory only when storage is refused). When the window
 * is too narrow for the preferred widths the sides give up width down to their minimums first, then the left side folds
 * to its rail (still one press away), then the right: content never disappears, it is one press away.
 *
 * Below `lg` (1024px) it is not a squeezed desktop: one pane at a time, chosen from a tab bar, in the page's own flow.
 */

export interface BrainWorkspaceSide {
  readonly label: string;
  /** Preferred width in px, and its bounds. */
  readonly initial: number;
  readonly min: number;
  readonly max: number;
  readonly content: React.ReactNode;
  /** A short count or state beside the rail's label when collapsed ("12 turns"). */
  readonly railNote?: string;
}
interface Stored { left?: number; right?: number; leftCollapsed?: boolean; rightCollapsed?: boolean }
const HANDLE = 10, RAIL = 40;

function readStored(key: string): Stored {
  try {
    const raw = window.localStorage.getItem(key), value: unknown = raw ? JSON.parse(raw) : null;
    if (!value || typeof value !== "object") return {};
    const v = value as Record<string, unknown>, num = (x: unknown) => typeof x === "number" && Number.isFinite(x) ? x : undefined;
    return { left: num(v.left), right: num(v.right), leftCollapsed: v.leftCollapsed === true, rightCollapsed: v.rightCollapsed === true };
  } catch { return {}; }
}
function writeStored(key: string, value: Stored) {
  try { window.localStorage.setItem(key, JSON.stringify(value)); } catch { /* memory only */ }
}

/** Whether the window is at least `lg` wide. Wide until the browser says otherwise (the server renders the desktop). */
export function useBrainWide(): boolean {
  const [wide, setWide] = React.useState(true);
  React.useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const query = window.matchMedia("(min-width: 1024px)");
    const update = () => setWide(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return wide;
}

/** The height that fills the window from this element's top to the page's end (which clears the radio transport). */
export function useBrainFitHeight(ref: React.RefObject<HTMLElement | null>, enabled: boolean, min = 560): number | null {
  const [height, setHeight] = React.useState<number | null>(null);
  React.useEffect(() => {
    if (!enabled || typeof window === "undefined") { setHeight(null); return; }
    const measure = () => {
      const el = ref.current;
      if (!el) return;
      const root = getComputedStyle(document.documentElement);
      const rem = parseFloat(root.fontSize) || 16;
      const pageEnd = parseFloat(root.getPropertyValue("--page-end")) * rem || 64;
      if (typeof el.getBoundingClientRect !== "function") return;
      const top = el.getBoundingClientRect().top + window.scrollY;
      setHeight(Math.max(min, Math.floor(window.innerHeight - top - pageEnd)));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(document.body);
    window.addEventListener("resize", measure);
    return () => { observer.disconnect(); window.removeEventListener("resize", measure); };
  }, [ref, enabled, min]);
  return height;
}

function Separator({ label, value, min, max, collapsed, onResize, onToggle, onReset, side }: {
  label: string; value: number; min: number; max: number; collapsed: boolean; side: "left" | "right";
  onResize: (next: number, commit: boolean) => void; onToggle: () => void; onReset: () => void;
}) {
  const start = React.useRef<{ id: number; x: number; width: number } | null>(null);
  const [dragging, setDragging] = React.useState(false);
  const sign = side === "left" ? 1 : -1;
  return (
    <div role="separator" aria-orientation="vertical" aria-label={`Resize ${label}`} aria-valuenow={collapsed ? min : Math.round(value)} aria-valuetext={collapsed ? `${label} folded` : `${Math.round(value)} pixels`} aria-valuemin={min} aria-valuemax={max}
      tabIndex={0} data-brain-separator={side}
      onPointerDown={(event) => { if (collapsed) return; event.currentTarget.setPointerCapture(event.pointerId); start.current = { id: event.pointerId, x: event.clientX, width: value }; setDragging(true); }}
      onPointerMove={(event) => { const at = start.current; if (at?.id === event.pointerId) onResize(at.width + sign * (event.clientX - at.x), false); }}
      onPointerUp={(event) => { const at = start.current; if (at?.id === event.pointerId) { onResize(at.width + sign * (event.clientX - at.x), true); start.current = null; setDragging(false); } }}
      onPointerCancel={() => { const at = start.current; if (at) onResize(at.width, true); start.current = null; setDragging(false); }}
      onDoubleClick={onReset}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onToggle(); return; }
        if (collapsed) return;
        const step = event.shiftKey ? 96 : 24;
        if (event.key === "ArrowLeft") { event.preventDefault(); onResize(value - sign * step, true); }
        if (event.key === "ArrowRight") { event.preventDefault(); onResize(value + sign * step, true); }
        if (event.key === "Home") { event.preventDefault(); onResize(min, true); }
        if (event.key === "End") { event.preventDefault(); onResize(max, true); }
      }}
      className={cn("focusable group relative flex shrink-0 touch-none select-none items-center justify-center", collapsed ? "cursor-default" : "cursor-col-resize")}
      style={{ width: HANDLE }}>
      <span aria-hidden className={cn("h-full w-px transition-colors", dragging ? "bg-accent" : "bg-line/80 group-hover:bg-line-strong group-focus-visible:bg-accent")} />
      <span aria-hidden className={cn("absolute top-1/2 h-8 w-1 -translate-y-1/2 rounded-full transition-colors", dragging ? "bg-accent" : "bg-line-strong/50 group-hover:bg-line-strong")} />
    </div>
  );
}

function Rail({ label, note, side, onOpen }: { label: string; note?: string; side: "left" | "right"; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} aria-label={`Show ${label}`} aria-expanded={false} data-brain-rail={side}
      className="focusable flex h-full shrink-0 flex-col items-center gap-2 border-line/70 py-3 text-muted hover:bg-panel-2/50 hover:text-fg" style={{ width: RAIL }}>
      <span aria-hidden className="text-sm">{side === "left" ? "»" : "«"}</span>
      <span className="text-xs font-semibold [writing-mode:vertical-rl]">{label}{note ? ` · ${note}` : ""}</span>
    </button>
  );
}

export function BrainWorkspace({ storageKey, left, right, center, centerLabel, centerMin = 460, narrow, onNarrow, className, ariaLabel }: {
  storageKey: string;
  left?: BrainWorkspaceSide | null;
  right?: BrainWorkspaceSide | null;
  center: React.ReactNode;
  centerLabel: string;
  centerMin?: number;
  /** Below lg: which pane shows (controlled), and the setter; uncontrolled when omitted. */
  narrow?: "left" | "center" | "right";
  onNarrow?: (pane: "left" | "center" | "right") => void;
  className?: string;
  ariaLabel: string;
}) {
  const wide = useBrainWide();
  const frame = React.useRef<HTMLDivElement>(null);
  const [full, setFull] = React.useState(false);
  const height = useBrainFitHeight(frame, wide && !full);
  const key = `zb-brain-layout-v1:${storageKey}`;
  const [prefs, setPrefs] = React.useState<Stored>({});
  const [loaded, setLoaded] = React.useState(false);
  const [width, setWidth] = React.useState(0);
  /* A drag's width while the pointer moves (written to the preference on release), and the side opened last this visit
     (a narrow window folds the OTHER side first, so a press on a folded rail always opens it). Neither is stored. */
  const [dragging, setDragging] = React.useState<{ readonly side: "left" | "right"; readonly width: number } | null>(null);
  const [opened, setOpened] = React.useState<"left" | "right" | null>(null);
  const [ownNarrow, setOwnNarrow] = React.useState<"left" | "center" | "right">("center");
  const shown = narrow ?? ownNarrow;
  const choose = (pane: "left" | "center" | "right") => { if (onNarrow) onNarrow(pane); else setOwnNarrow(pane); };

  React.useEffect(() => { setPrefs(readStored(key)); setLoaded(true); }, [key]);
  React.useEffect(() => { if (loaded) writeStored(key, prefs); }, [key, prefs, loaded]);
  React.useEffect(() => {
    const el = frame.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, [wide]);
  React.useEffect(() => {
    if (!full) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setFull(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [full]);

  /* What fits: the preferred widths, shrunk toward their minimums, then the left and then the right folded to a rail. */
  /* With no stored preference a side starts at its preferred width, scaled down on a smaller window (22% and 30% of the
     workspace) so the centre keeps the room: 1280 wide opens with the centre at about half, not squeezed to its minimum. */
  const preferred = (side: BrainWorkspaceSide, share: number) => width > 0 ? Math.min(side.initial, Math.round(width * share)) : side.initial;
  const clamp = (side: BrainWorkspaceSide, value: number | undefined, share: number) => Math.min(side.max, Math.max(side.min, value ?? preferred(side, share)));
  let leftW = left ? clamp(left, dragging?.side === "left" ? dragging.width : prefs.left, 0.22) : 0, rightW = right ? clamp(right, dragging?.side === "right" ? dragging.width : prefs.right, right && left ? 0.3 : 0.36) : 0;
  let leftFold = !!left && !!prefs.leftCollapsed, rightFold = !!right && !!prefs.rightCollapsed;
  const forcedFold = { left: false, right: false };
  if (width > 0) {
    const room = () => width - centerMin - (left ? (leftFold ? RAIL : leftW + HANDLE) : 0) - (right ? (rightFold ? RAIL : rightW + HANDLE) : 0);
    let over = -room();
    if (over > 0 && left && !leftFold) { const give = Math.min(over, leftW - left.min); leftW -= give; over -= give; }
    if (over > 0 && right && !rightFold) { const give = Math.min(over, rightW - right.min); rightW -= give; over -= give; }
    const order: ("left" | "right")[] = opened === "left" ? ["right", "left"] : ["left", "right"];
    for (const side of order) {
      if (over <= 0) break;
      if (side === "left" && left && !leftFold) { leftFold = true; forcedFold.left = true; over = -room(); }
      if (side === "right" && right && !rightFold) { rightFold = true; forcedFold.right = true; over = -room(); }
    }
  }
  const setSide = (side: "left" | "right", value: number, commit: boolean) => {
    if (!commit) { setDragging({ side, width: value }); return; }
    setDragging(null);
    setPrefs(now => ({ ...now, [side]: Math.round(value) }));
  };
  const toggle = (side: "left" | "right") => setPrefs(now => side === "left" ? { ...now, leftCollapsed: !(leftFold) } : { ...now, rightCollapsed: !(rightFold) });
  const open = (side: "left" | "right") => {
    /* Opening a side the window had folded: the other side gives way rather than the press doing nothing. */
    setOpened(side);
    setPrefs(now => side === "left" ? { ...now, leftCollapsed: false } : { ...now, rightCollapsed: false });
  };

  if (!wide) {
    const tabs = [left && { id: "left" as const, label: left.label }, { id: "center" as const, label: centerLabel }, right && { id: "right" as const, label: right.label }].filter(Boolean) as { id: "left" | "center" | "right"; label: string }[];
    return (
      <div className={cn("min-w-0 space-y-3", className)} aria-label={ariaLabel} role="region">
        {tabs.length > 1 && (
          <div role="tablist" aria-label={`${ariaLabel}: panes`} className={cn(overlaySurface(), "sticky top-[calc(var(--header-h)_+_0.25rem)] z-20 flex gap-1 p-1")}>
            {tabs.map(tab => (
              <button key={tab.id} type="button" role="tab" aria-selected={shown === tab.id} onClick={() => choose(tab.id)} data-brain-narrow-tab={tab.id}
                className={cn("focusable flex-1 rounded-md px-3 py-2 text-sm font-semibold", optionTone(shown === tab.id))}>{tab.label}</button>
            ))}
          </div>
        )}
        <div className={cn(PANEL_1, "min-w-0")} data-brain-pane={shown}>
          {shown === "left" && left ? left.content : shown === "right" && right ? right.content : center}
        </div>
      </div>
    );
  }

  return (
    <div className={cn(full ? "fixed inset-0 z-[88] bg-bg p-3" : "min-w-0", className)} data-brain-fullscreen={full ? "on" : undefined}>
      <div ref={frame} role="region" aria-label={ariaLabel}
        className={cn(PANEL_1, "relative flex min-w-0 overflow-hidden")}
        style={{ height: full ? "100%" : height ?? undefined, minHeight: full ? undefined : 560 }}>
        {left && (leftFold
          ? <Rail label={left.label} note={left.railNote} side="left" onOpen={() => open("left")} />
          : <div className="flex min-h-0 shrink-0 flex-col overflow-hidden" style={{ width: leftW }} data-brain-pane="left">{left.content}</div>)}
        {left && <Separator label={left.label} side="left" value={leftW} min={left.min} max={left.max} collapsed={leftFold}
          onResize={(next, commit) => setSide("left", Math.min(left.max, Math.max(left.min, next)), commit)} onToggle={() => leftFold ? open("left") : toggle("left")} onReset={() => setPrefs(now => ({ ...now, left: undefined, leftCollapsed: false }))} />}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" data-brain-pane="center">
          <div className="flex items-center justify-end gap-1 border-b border-line/50 px-2 py-1 text-xs text-muted">
            {left && <button type="button" className="focusable rounded px-2 py-1 hover:bg-panel-2/60 hover:text-fg" aria-pressed={!leftFold} onClick={() => leftFold ? open("left") : toggle("left")}>{leftFold ? `Show ${left.label}` : `Hide ${left.label}`}</button>}
            {right && <button type="button" className="focusable rounded px-2 py-1 hover:bg-panel-2/60 hover:text-fg" aria-pressed={!rightFold} onClick={() => rightFold ? open("right") : toggle("right")}>{rightFold ? `Show ${right.label}` : `Hide ${right.label}`}</button>}
            <button type="button" className="focusable rounded px-2 py-1 hover:bg-panel-2/60 hover:text-fg" aria-pressed={full} onClick={() => setFull(on => !on)} data-brain-fullscreen-toggle="">
              {full ? "Exit full screen (Esc)" : "Full screen"}
            </button>
          </div>
          <div className="min-h-0 min-w-0 flex-1 overflow-hidden">{center}</div>
        </div>
        {right && <Separator label={right.label} side="right" value={rightW} min={right.min} max={right.max} collapsed={rightFold}
          onResize={(next, commit) => setSide("right", Math.min(right.max, Math.max(right.min, next)), commit)} onToggle={() => rightFold ? open("right") : toggle("right")} onReset={() => setPrefs(now => ({ ...now, right: undefined, rightCollapsed: false }))} />}
        {right && (rightFold
          ? <Rail label={right.label} note={right.railNote} side="right" onOpen={() => open("right")} />
          : <div className="flex min-h-0 shrink-0 flex-col overflow-hidden" style={{ width: rightW }} data-brain-pane="right">{right.content}</div>)}
      </div>
    </div>
  );
}

/** A pane's scrolling body under its fixed bar. */
export function BrainPaneScroll({ children, className, ...rest }: { children: React.ReactNode; className?: string } & React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain [scrollbar-gutter:stable]", className)} {...rest}>{children}</div>;
}
