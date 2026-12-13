"use client";
import * as React from "react";
import { cn } from "@/lib/utils";
import { buttonClass } from "@/components/ui/primitives";
import { Notice } from "@/components/ui/workbench";
import { UnavailableAction, useMeasuredWidth } from "@/components/rnd/riemann/riemann-kit";
import { superscriptInt } from "@/lib/riemann/ui/chart";
import { ZETA_ZERO_ORDINATES } from "@/lib/riemann/sources/reference-data";
import {
  PHASE_LUT, domainImage, domainSample, dragRange, hardyAt, hardyMaxError, lowerBound, nearestZero, niceTicks, normalizedSpacings, panWindow,
  phaseSlot, sci, smoothZeroCount, subscript, tToPixel, zeroByIndex, zerosInRange, zoomWindow,
  type AtlasWindow, type DomainLayer, type HardyLayer, type HardyShortfall, type Zero, type ZeroList,
} from "@/lib/riemann/ui/atlas-layers";
import { describeRun, formatProgress, isComputationRun, newIdempotencyKey, type Availability } from "@/lib/riemann/ui/view-model";
import type { AtlasComputationRequest } from "@/lib/riemann/ui/atlas";
import type { RiemannLabState } from "@/components/rnd/riemann/use-riemann-lab";
import type { Load } from "@/components/rnd/riemann/use-riemann-atlas";

/**
 * THE ATLAS'S t-AXIS INSTRUMENTS, drawn by hand on canvas from the verified layers (no plotting library): the domain
 * colouring of ζ(σ + it) on the rotated strip (t across, σ up), Hardy's Z(t) on the same t axis, the zero navigator
 * over the whole computed zero list, and the −log|ζ| surface of the window. A canvas keeps a 10,000-zero navigator and
 * a 512 × 128 grid responsive: the grid is rasterised ONCE per layer into an offscreen image and every redraw only
 * crops and scales it; the cursor, the shared crosshair and a drag selection are painted on a separate overlay canvas,
 * so moving the pointer re-renders nothing else.
 *
 * Interactions: hover reads the grid cell under the cursor (its own value and error, never interpolated) and the
 * nearest computed zero; drag across any t-axis instrument selects a t-range and zooms to it; double-click or Home
 * returns to the default window; ←/→ pan, +/− zoom, PageUp/PageDown step through the zeros. Every window change is
 * written to the address (&t0=&t1=&s1=) so Back/Forward and a pasted link land on the same view.
 */

// ── Shared pieces ─────────────────────────────────────────────────────────────────────────────────────────────────

export interface AtlasToggles {
  readonly phase: boolean;
  readonly contours: boolean;
  readonly strip: boolean;
  readonly line: boolean;
  readonly zeros: boolean;
  readonly reference: boolean;
}
export const DEFAULT_TOGGLES: AtlasToggles = { phase: true, contours: true, strip: true, line: true, zeros: true, reference: true };

/** A tiny pointer bus: the t under the cursor on any t-axis instrument, so each draws the same crosshair without a React render. */
export interface HoverBus { t: number | null; source: string | null; readonly listeners: Set<() => void>; set(t: number | null, source: string | null): void }
export function createHoverBus(): HoverBus {
  const bus: HoverBus = { t: null, source: null, listeners: new Set(), set(t, source) { bus.t = t; bus.source = source; bus.listeners.forEach((fn) => fn()); } };
  return bus;
}

const FALLBACK = { fg: "#f5f7ff", muted: "#9aa6d8", line: "#272e63", accent: "#22ccff", violet: "#8b5cf6", magenta: "#c05cff", warm: "#e8c47f", good: "#2cefc7", danger: "#ff4f8b", bg: "#050821" };
export type Palette = typeof FALLBACK;
/** The Studio theme's colours, read at draw time so a theme switch redraws in its own palette. */
export function palette(): Palette {
  const doc = (globalThis as { document?: Document }).document;
  if (!doc || typeof getComputedStyle !== "function") return FALLBACK;
  const cs = getComputedStyle(doc.documentElement);
  const v = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback;
  return {
    fg: v("--color-fg", FALLBACK.fg), muted: v("--color-muted", FALLBACK.muted), line: v("--color-line", FALLBACK.line), accent: v("--color-accent", FALLBACK.accent),
    violet: v("--color-brand-violet", FALLBACK.violet), magenta: v("--color-brand-magenta", FALLBACK.magenta), warm: v("--color-warm", FALLBACK.warm),
    good: v("--color-good", FALLBACK.good), danger: v("--color-danger", FALLBACK.danger), bg: v("--color-bg", FALLBACK.bg),
  };
}

export const SANS = "11px ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
export const MATH_FAMILY = "'STIX Two Math', 'Cambria Math', 'Latin Modern Math', C059, P052, Georgia, serif";
export const MATH = `italic 12px ${MATH_FAMILY}`;

/** Size a canvas for the device pixel ratio and return its context with CSS-pixel coordinates, cleared. */
export function prepareCanvas(canvas: HTMLCanvasElement | null, width: number, height: number): CanvasRenderingContext2D | null {
  if (!canvas || typeof canvas.getContext !== "function") return null;
  const dpr = Math.min(2, (globalThis as { devicePixelRatio?: number }).devicePixelRatio || 1);
  const w = Math.max(1, Math.round(width * dpr)); const h = Math.max(1, Math.round(height * dpr));
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  return ctx;
}

export interface Frame { readonly w: number; readonly h: number; readonly L: number; readonly R: number; readonly T: number; readonly B: number }
export const plotWidth = (f: Frame) => Math.max(1, f.w - f.L - f.R);
export const plotHeight = (f: Frame) => Math.max(1, f.h - f.T - f.B);

/** Text with a dark halo, legible over the domain colouring. */
export function haloText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string, align: CanvasTextAlign = "left", font = SANS) {
  ctx.font = font; ctx.textAlign = align; ctx.textBaseline = "alphabetic";
  ctx.lineWidth = 3; ctx.strokeStyle = "rgba(5,8,33,0.9)"; ctx.strokeText(text, x, y);
  ctx.fillStyle = color; ctx.fillText(text, x, y);
}

/** Grid, axis lines, tick labels and titles of a plot frame. */
export function drawAxes(ctx: CanvasRenderingContext2D, f: Frame, p: Palette, x: { ticks: readonly number[]; at: (v: number) => number; label: (v: number) => string; title?: string },
  y: { ticks: readonly number[]; at: (v: number) => number; label: (v: number) => string; title?: string }, grid = true) {
  ctx.save();
  ctx.lineWidth = 1;
  if (grid) {
    ctx.strokeStyle = "rgba(74,85,180,0.16)";
    ctx.beginPath();
    for (const v of x.ticks) { const px = Math.round(x.at(v)) + 0.5; ctx.moveTo(px, f.T); ctx.lineTo(px, f.h - f.B); }
    for (const v of y.ticks) { const py = Math.round(y.at(v)) + 0.5; ctx.moveTo(f.L, py); ctx.lineTo(f.w - f.R, py); }
    ctx.stroke();
  }
  ctx.strokeStyle = "rgba(74,85,180,0.55)";
  ctx.beginPath(); ctx.moveTo(f.L + 0.5, f.T); ctx.lineTo(f.L + 0.5, f.h - f.B); ctx.lineTo(f.w - f.R, f.h - f.B + 0.5); ctx.stroke();
  ctx.fillStyle = p.muted; ctx.font = SANS;
  ctx.textAlign = "center"; ctx.textBaseline = "top";
  for (const v of x.ticks) ctx.fillText(x.label(v), x.at(v), f.h - f.B + 5);
  ctx.textAlign = "right"; ctx.textBaseline = "middle";
  for (const v of y.ticks) ctx.fillText(y.label(v), f.L - 6, y.at(v));
  if (x.title) { ctx.font = MATH; ctx.textAlign = "center"; ctx.textBaseline = "bottom"; ctx.fillText(x.title, f.L + plotWidth(f) / 2, f.h - 1); }
  if (y.title) { ctx.save(); ctx.translate(11, f.T + plotHeight(f) / 2); ctx.rotate(-Math.PI / 2); ctx.font = MATH; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(y.title, 0, 0); ctx.restore(); }
  ctx.restore();
}

export function axisNumber(v: number): string {
  return Math.abs(v) >= 1e4 ? v.toExponential(0) : String(Number(v.toPrecision(6)));
}

/** One instrument's frame: eyebrow, title, chips and actions in the header, then the plot. */
export function Stage({ id, eyebrow, title, chips, actions, children, className }: {
  id: string; eyebrow: React.ReactNode; title: React.ReactNode; chips?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode; className?: string;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className={cn("min-w-0 scroll-mt-24 overflow-hidden rounded-xl border border-line-strong/40 bg-gradient-to-b from-panel/80 to-bg/70", className)}>
      <header className="flex min-w-0 flex-wrap items-start gap-x-3 gap-y-2 px-3.5 pb-2 pt-2.5">
        <div className="min-w-0 flex-[1_1_16rem]">
          <p className="text-2xs font-bold uppercase tracking-[0.16em] text-muted">{eyebrow}</p>
          <h3 id={`${id}-title`} className="mt-0.5 break-words text-sm font-semibold text-fg">{title}</h3>
        </div>
        {chips && <div className="flex min-w-0 flex-wrap items-center gap-1.5">{chips}</div>}
        {actions && <div className="flex min-w-0 flex-wrap items-center gap-1.5">{actions}</div>}
      </header>
      {children}
    </section>
  );
}

/** A small tag in an instrument header (the chip's words carry the meaning). */
export function Tag({ tone = "neutral", children, title }: { tone?: "neutral" | "accent" | "good" | "warm" | "bad" | "violet"; children: React.ReactNode; title?: string }) {
  const tones = { neutral: "border-line text-muted", accent: "border-accent/45 bg-accent/5 text-accent", good: "border-good/40 bg-good/5 text-good", warm: "border-warm/40 bg-warm/5 text-warm", bad: "border-danger/45 bg-danger/5 text-danger", violet: "border-brand-violet/50 bg-brand-violet/10 text-[#b9a2ff]" };
  // The title's explanation is also read out (sr-only), so it is never available on hover alone.
  return <span title={title} className={cn("inline-flex min-h-5 max-w-full items-center rounded-full border px-2 text-2xs font-semibold", tones[tone])}>{children}{title && <span className="sr-only">{` (${title})`}</span>}</span>;
}

/**
 * A real Compute action for an instrument that has nothing computed for its window: the exact request is shown before
 * it is sent, it is sent once under its own Idempotency-Key (a resend after a lost response reuses the key), and while
 * the run is active its progress is shown in place. Never a placeholder plot.
 */
export function ComputeOffer({ id, label, built, availability, lab, kind, children, plain }: {
  id: string; label: string; built: { ok: true; request: AtlasComputationRequest } | { ok: false; problem: string }; availability: Availability; lab: RiemannLabState;
  kind: AtlasComputationRequest["kind"]; children?: React.ReactNode;
  /** Discover's ordinary words for the run; the exact request then sits in an "Exact request" disclosure beside them. */
  plain?: React.ReactNode;
}) {
  const [frozen, setFrozen] = React.useState<{ json: string; key: string } | null>(null);
  const watched = lab.watched?.run ?? null;
  const running = watched && isComputationRun(watched) && describeRun(watched).active ? watched : null;
  const mine = running && (running.computation ?? "zeta-zeros") === kind ? running : null;
  const busy = lab.computeSubmit.phase === "working" && lab.computeKind === kind;
  const send = () => {
    if (!built.ok) return;
    const json = JSON.stringify(built.request);
    const next = frozen && frozen.json === json ? frozen : { json, key: newIdempotencyKey() };
    setFrozen(next);
    void lab.compute(built.request, next.key);
  };
  const summary = built.ok ? describeRequest(built.request) : built.problem;
  return (
    <div className="min-w-0 space-y-2">
      {children}
      {mine ? (
        <div className="space-y-1.5">
          {/* Only the state is announced (it changes a few times a run); the progress beside it changes every poll. */}
          <span role="status" className="sr-only">{describeRun(mine).label}</span>
          <p className="text-meta font-semibold text-fg">{`${describeRun(mine).label}: ${formatProgress(mine)}`}</p>
          <Progress run={mine} />
        </div>
      ) : availability.available ? (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <button type="button" disabled={!built.ok || busy || Boolean(running)} aria-describedby={`${id}-request`} onClick={send} className={buttonClass("primary", "sm")}>{busy ? "Admitting…" : label}</button>
          <span id={`${id}-request`} className="min-w-0 flex-[1_1_14rem] break-words text-meta text-muted">{running && !mine ? <>Waits for the running computation to finish. {plain ?? summary}</> : plain ?? summary}</span>
        </div>
      ) : <UnavailableAction id={id} label={label} reason={availability.reason ?? "This computation is not offered on this host."} />}
      {plain && (
        <details className="group min-w-0 text-meta text-muted">
          <summary className="focusable w-fit cursor-pointer rounded-sm hover:text-fg">Exact request</summary>
          <p className="mt-1.5 break-words">{summary}</p>
          {built.ok && <pre aria-label="Exact computation request" className="mt-1.5 max-w-full overflow-x-auto rounded-md border border-line bg-bg/70 p-2 font-mono text-2xs text-fg/85">{`POST /api/riemann/computations\n\n${JSON.stringify(built.request, null, 2)}`}</pre>}
        </details>
      )}
      {lab.computeSubmit.phase === "failed" && lab.computeKind === kind && <Notice tone="error" title="Not admitted">{lab.computeSubmit.message}</Notice>}
    </div>
  );
}

function describeRequest(request: AtlasComputationRequest): string {
  switch (request.kind) {
    case "zeta-domain": return `One governed CPU run: ζ(σ + it) on a ${request.height} × ${request.width} grid, σ ∈ [${request.sigma[0]}, ${request.sigma[1]}], t ∈ [${request.t[0]}, ${request.t[1]}], each cell with its error statement.`;
    case "hardy-z": return `One governed CPU run: Z(t) at ${request.samples.toLocaleString("en-US")} samples on t ∈ [${request.t[0]}, ${request.t[1]}], sign changes refined and compared with N(T).`;
    case "prime-counting": return `One governed CPU run: π(x) exact, ψ(x) enclosed and the Schoenfeld band at ${request.samples} log-spaced x up to ${Number(request.xMax).toLocaleString("en-US")}.`;
    case "key-space-certificate": return `One governed CPU run: the exact injectivity certificate W(K) of ${request.setId}, its margin against p + 4 and its agreement with the recorded offline run.`;
    case "key-space-toy": return `One governed CPU run: every key of ${request.family} at p = ${request.p.toLocaleString("en-US")} placed on its class, colliding pairs compared with p + 4.`;
    default: return `One governed CPU run: the first ${Number(request.count).toLocaleString("en-US")} zeros on σ = ½, each counted against N(T).`;
  }
}

function Progress({ run }: { run: { processedBytes?: unknown; totalBytes?: unknown } }) {
  const done = typeof run.processedBytes === "string" ? Number(run.processedBytes) : NaN;
  const total = typeof run.totalBytes === "string" ? Number(run.totalBytes) : NaN;
  if (!(total > 0) || !Number.isFinite(done)) return null;
  const pct = Math.max(0, Math.min(100, (100 * done) / total));
  return <div className="h-1.5 w-full max-w-md overflow-hidden rounded-full bg-line" aria-hidden><div className="h-full rounded-full bg-accent transition-[width] motion-reduce:transition-none" style={{ width: `${pct}%` }} /></div>;
}

/** The empty instrument: what is missing, in words, and the computation that would fill it. */
export function EmptyInstrument({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mx-3.5 mb-3.5 min-w-0 space-y-2 rounded-lg border border-dashed border-line-strong/50 bg-bg/40 p-3">
      <p className="text-sm font-semibold text-fg">{title}</p>
      {children}
    </div>
  );
}

/** Pointer position within an element, in CSS pixels. */
function local(event: { clientX: number; clientY: number; currentTarget: Element }): { x: number; y: number } {
  const rect = event.currentTarget.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

/** Keyboard on a t-axis instrument: pan, zoom, reset and step through zeros. Returns true when handled. */
function windowKeys(key: string, shift: boolean, window: AtlasWindow, onWindow: (w: AtlasWindow) => void, onReset: () => void, onStep?: (delta: number) => void): boolean {
  const span = window.t1 - window.t0;
  if (key === "ArrowLeft" || key === "ArrowRight") { onWindow(panWindow(window, (key === "ArrowLeft" ? -1 : 1) * span * (shift ? 0.5 : 0.1))); return true; }
  if (key === "+" || key === "=") { onWindow(zoomWindow(window, (window.t0 + window.t1) / 2, 0.5)); return true; }
  if (key === "-" || key === "_") { onWindow(zoomWindow(window, (window.t0 + window.t1) / 2, 2)); return true; }
  if (key === "Home") { onReset(); return true; }
  if (onStep && (key === "PageUp" || key === "PageDown")) { onStep(key === "PageUp" ? -1 : 1); return true; }
  return false;
}

function useBus(bus: HoverBus, redraw: () => void) {
  const ref = React.useRef(redraw);
  ref.current = redraw;
  React.useEffect(() => {
    const fn = () => ref.current();
    bus.listeners.add(fn);
    return () => { bus.listeners.delete(fn); };
  }, [bus]);
}

/** The vertical crosshair at the bus's t, and a drag selection, on an overlay canvas. */
function drawOverlay(canvas: HTMLCanvasElement | null, f: Frame, window: AtlasWindow, bus: HoverBus, drag: { a: number; b: number } | null, extra?: (ctx: CanvasRenderingContext2D) => void) {
  const ctx = prepareCanvas(canvas, f.w, f.h);
  if (!ctx) return;
  const pw = plotWidth(f);
  if (bus.t !== null && bus.t >= window.t0 && bus.t <= window.t1) {
    const x = Math.round(f.L + tToPixel(bus.t, pw, window.t0, window.t1)) + 0.5;
    ctx.strokeStyle = "rgba(245,247,255,0.7)"; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x, f.T); ctx.lineTo(x, f.h - f.B); ctx.stroke();
  }
  if (drag) {
    const a = Math.max(f.L, Math.min(f.L + pw, Math.min(drag.a, drag.b))); const b = Math.max(f.L, Math.min(f.L + pw, Math.max(drag.a, drag.b)));
    ctx.fillStyle = "rgba(34,204,255,0.08)"; ctx.fillRect(a, f.T, b - a, plotHeight(f));
    ctx.setLineDash([3, 3]); ctx.strokeStyle = "rgba(34,204,255,0.85)"; ctx.strokeRect(a + 0.5, f.T + 0.5, b - a - 1, plotHeight(f) - 1); ctx.setLineDash([]);
    haloText(ctx, "selection · zoom ↗", b - 4, f.T + 13, "#22ccff", "right");
  }
  extra?.(ctx);
}

/** Pointer handling shared by the t-axis instruments: hover publishes t, a drag selects a range, a click picks. */
function useTDrag({ frame, window, bus, source, onWindow, onClickT, onHover, overlay, extra }: {
  frame: Frame; window: AtlasWindow; bus: HoverBus; source: string; onWindow: (w: AtlasWindow) => void; onClickT?: (t: number, y: number) => void;
  onHover?: (point: { x: number; y: number; t: number } | null) => void; overlay: React.RefObject<HTMLCanvasElement | null>; extra?: (ctx: CanvasRenderingContext2D) => void;
}) {
  const drag = React.useRef<{ a: number; b: number } | null>(null);
  const redraw = () => drawOverlay(overlay.current, frame, window, bus, drag.current, extra);
  useBus(bus, redraw);
  const pw = plotWidth(frame);
  const tAt = (x: number) => window.t0 + ((Math.max(frame.L, Math.min(frame.L + pw, x)) - frame.L) / pw) * (window.t1 - window.t0);
  return {
    redraw,
    onPointerDown: (event: React.PointerEvent<HTMLCanvasElement>) => {
      if (event.button !== 0) return;
      const { x } = local(event);
      drag.current = { a: x, b: x };
      event.currentTarget.setPointerCapture?.(event.pointerId);
    },
    onPointerMove: (event: React.PointerEvent<HTMLCanvasElement>) => {
      const { x, y } = local(event);
      if (drag.current) drag.current = { a: drag.current.a, b: x };
      const inside = x >= frame.L && x <= frame.L + pw && y >= frame.T && y <= frame.h - frame.B;
      bus.set(inside || drag.current ? tAt(x) : null, source);
      onHover?.(inside ? { x, y, t: tAt(x) } : null);
      if (drag.current) redraw();
    },
    onPointerUp: (event: React.PointerEvent<HTMLCanvasElement>) => {
      const current = drag.current;
      drag.current = null;
      if (!current) return;
      const range = dragRange(current.a - frame.L, current.b - frame.L, pw, window.t0, window.t1);
      if (range) onWindow({ t0: range[0], t1: range[1], s1: window.s1 });
      else if (onClickT) onClickT(tAt(current.a), local(event).y);
      redraw();
    },
    onPointerLeave: () => { if (!drag.current) { bus.set(null, null); onHover?.(null); } },
  };
}

// ── Domain colouring ──────────────────────────────────────────────────────────────────────────────────────────────

const REFERENCE = ZETA_ZERO_ORDINATES.values.map((row) => ({ index: row.index, t: Number(row.ordinate) }));

/** How finely the window is computed: the finest layer covering most of the window, and its rows inside it. */
export function domainCoverage(domains: readonly DomainLayer[], window: AtlasWindow): { layer: DomainLayer | null; rows: number; covered: number } {
  let best: DomainLayer | null = null; let rows = 0; let covered = 0;
  for (const layer of domains) {
    const a = Math.max(window.t0, layer.t[0]); const b = Math.min(window.t1, layer.t[1]);
    if (!(b > a)) continue;
    const share = (b - a) / (window.t1 - window.t0);
    const n = Math.floor(((b - a) / (layer.t[1] - layer.t[0])) * (layer.height - 1)) + 1;
    if (share > covered + 1e-9 || (Math.abs(share - covered) < 1e-9 && n > rows)) { best = layer; rows = n; covered = share; }
  }
  return { layer: best, rows, covered };
}

export function DomainPlot({ domains, window, defaultWindow, zeros, selected, toggles, bus, onWindow, onSelect }: {
  domains: readonly DomainLayer[]; window: AtlasWindow; defaultWindow: AtlasWindow; zeros: ZeroList | null; selected: number | null; toggles: AtlasToggles; bus: HoverBus;
  onWindow: (w: AtlasWindow) => void; onSelect: (index: number) => void;
}) {
  const [wrap, width] = useMeasuredWidth<HTMLDivElement>();
  const height = width < 640 ? 230 : 300;
  const frame: Frame = { w: width, h: height + 34, L: 44, R: 12, T: 6, B: 34 };
  const base = React.useRef<HTMLCanvasElement | null>(null);
  const over = React.useRef<HTMLCanvasElement | null>(null);
  const images = React.useRef(new Map<string, HTMLCanvasElement>());
  const [hover, setHover] = React.useState<{ x: number; y: number; t: number; sigma: number } | null>(null);
  const pw = plotWidth(frame); const ph = plotHeight(frame);
  const sy = (s: number) => frame.T + (1 - s / window.s1) * ph;
  const tx = (t: number) => frame.L + tToPixel(t, pw, window.t0, window.t1);

  React.useEffect(() => {
    const ctx = prepareCanvas(base.current, frame.w, frame.h);
    if (!ctx) return;
    const p = palette();
    // Uncovered ground: a quiet hatch, so "not computed" never reads as a value.
    ctx.save();
    ctx.beginPath(); ctx.rect(frame.L, frame.T, pw, ph); ctx.clip();
    ctx.fillStyle = "rgba(5,8,33,0.85)"; ctx.fillRect(frame.L, frame.T, pw, ph);
    ctx.strokeStyle = "rgba(74,85,180,0.18)"; ctx.lineWidth = 1; ctx.beginPath();
    for (let k = -ph; k < pw; k += 9) { ctx.moveTo(frame.L + k, frame.T + ph); ctx.lineTo(frame.L + k + ph, frame.T); }
    ctx.stroke();
    for (const layer of domains) {
      const a = Math.max(window.t0, layer.t[0]); const b = Math.min(window.t1, layer.t[1]);
      const s0 = Math.max(0, layer.sigma[0]); const s1 = Math.min(window.s1, layer.sigma[1]);
      if (!(b > a) || !(s1 > s0)) continue;
      const key = `${layer.runId}:${toggles.phase}:${toggles.contours}`;
      let image = images.current.get(key);
      if (!image) {
        const doc = (globalThis as { document?: Document }).document;
        if (!doc) continue;
        const raster = domainImage(layer, { phase: toggles.phase, contours: toggles.contours });
        image = doc.createElement("canvas");
        image.width = raster.width; image.height = raster.height;
        const ictx = image.getContext("2d");
        if (!ictx) continue;
        const data = ictx.createImageData(raster.width, raster.height);
        data.data.set(raster.data);
        ictx.putImageData(data, 0, 0);
        images.current.set(key, image);
      }
      const W = image.width; const H = image.height;
      const sx0 = ((a - layer.t[0]) / (layer.t[1] - layer.t[0])) * W; const sx1 = ((b - layer.t[0]) / (layer.t[1] - layer.t[0])) * W;
      const sy0 = ((layer.sigma[1] - s1) / (layer.sigma[1] - layer.sigma[0])) * H; const sy1 = ((layer.sigma[1] - s0) / (layer.sigma[1] - layer.sigma[0])) * H;
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(image, sx0, sy0, Math.max(0.01, sx1 - sx0), Math.max(0.01, sy1 - sy0), tx(a), sy(s1), tx(b) - tx(a), sy(s0) - sy(s1));
    }
    // The critical strip, its line and the pole.
    if (toggles.strip && window.s1 > 0) {
      ctx.strokeStyle = "rgba(255,255,255,0.55)"; ctx.lineWidth = 1;
      ctx.strokeRect(frame.L + 0.5, sy(Math.min(1, window.s1)) + 0.5, pw - 1, sy(0) - sy(Math.min(1, window.s1)) - 1);
      haloText(ctx, "critical strip 0 < σ < 1", frame.L + 6, sy(Math.min(1, window.s1)) - 5 < frame.T + 10 ? sy(Math.min(1, window.s1)) + 14 : sy(Math.min(1, window.s1)) - 5, p.fg);
    }
    if (toggles.line) {
      ctx.setLineDash([5, 4]); ctx.strokeStyle = p.accent; ctx.lineWidth = 1.3;
      ctx.beginPath(); ctx.moveTo(frame.L, sy(0.5)); ctx.lineTo(frame.L + pw, sy(0.5)); ctx.stroke(); ctx.setLineDash([]);
      haloText(ctx, "σ = ½", frame.L + pw - 6, sy(0.5) - 6, p.accent, "right", MATH);
    }
    if (window.t0 <= 0 && window.s1 >= 1) {
      ctx.strokeStyle = "#fff"; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(tx(0), sy(1), 5, 0, 2 * Math.PI); ctx.stroke();
      haloText(ctx, "pole s = 1", tx(0) + 9, sy(1) + 14, p.fg);
    }
    if (toggles.reference) {
      ctx.fillStyle = p.warm;
      for (const r of REFERENCE) if (r.t >= window.t0 && r.t <= window.t1) { ctx.beginPath(); ctx.arc(tx(r.t), sy(0.5), 1.9, 0, 2 * Math.PI); ctx.fill(); }
    }
    if (toggles.zeros && zeros) {
      const inView = zerosInRange(zeros, window.t0, window.t1);
      const dense = inView.length > pw / 6;
      for (const z of inView) {
        const sel = z.index === selected;
        ctx.beginPath(); ctx.arc(tx(z.t), sy(0.5), sel ? 7 : dense ? 2 : 4.2, 0, 2 * Math.PI);
        ctx.lineWidth = sel ? 2.2 : 1.4; ctx.strokeStyle = sel ? p.accent : "#fff"; ctx.stroke();
      }
      if (inView.length <= Math.min(40, pw / 26)) inView.forEach((z) => haloText(ctx, `ρ${subscript(z.index)}`, tx(z.t), sy(0.5) + (z.index % 2 ? 19 : -11), z.index === selected ? p.accent : p.fg, "center", MATH));
    }
    ctx.restore();
    const ticksT = niceTicks(window.t0, window.t1, width < 640 ? 4 : 10);
    const ticksS = window.s1 <= 1.6 ? [0, 0.5, 1, 1.5].filter((v) => v <= window.s1) : niceTicks(0, window.s1, 4).concat(0.5).sort((x, y) => x - y);
    drawAxes(ctx, frame, p, { ticks: ticksT, at: tx, label: axisNumber, title: "t = Im s" }, { ticks: ticksS, at: sy, label: (v) => (v === 0.5 ? "½" : axisNumber(v)), title: "σ = Re s" }, false);
  }, [domains, window.t0, window.t1, window.s1, zeros, selected, toggles, width, height]); // eslint-disable-line react-hooks/exhaustive-deps

  const nearest = (t: number) => (zeros ? nearestZero(zeros, t) : null);
  const drag = useTDrag({
    frame, window, bus, source: "domain", onWindow, overlay: over,
    onClickT: (t) => { const n = nearest(t); if (n && Math.abs(tToPixel(n.zero.t, pw, window.t0, window.t1) - tToPixel(t, pw, window.t0, window.t1)) <= 10) onSelect(n.zero.index); },
    onHover: (point) => setHover(point ? { ...point, sigma: Math.max(0, (1 - (point.y - frame.T) / ph) * window.s1) } : null),
  });
  React.useEffect(() => { drag.redraw(); }); // eslint-disable-line react-hooks/exhaustive-deps

  const coverage = domainCoverage(domains, window);
  const sample = hover && coverage.layer ? domainSample(domains.reduce<DomainLayer | null>((found, layer) => (hover.t >= layer.t[0] && hover.t <= layer.t[1] && hover.sigma >= layer.sigma[0] && hover.sigma <= layer.sigma[1] ? layer : found), null) ?? coverage.layer, hover.sigma, hover.t) : null;
  const near = hover ? nearest(hover.t) : null;
  return (
    <div ref={wrap} className="relative mx-1 mb-2 min-w-0" style={{ height: frame.h }}>
      <canvas ref={base} aria-hidden className="absolute inset-0" style={{ width: frame.w, height: frame.h }} />
      <canvas ref={over} role="img" tabIndex={0} aria-label={`Domain colouring of ζ(σ + it) for t from ${window.t0} to ${window.t1}, σ from 0 to ${window.s1}. Drag to select a t-range and zoom; arrow keys pan, plus and minus zoom, Home resets, Page Up and Page Down step through the zeros.`}
        className="focusable absolute inset-0 cursor-crosshair touch-none rounded-md" style={{ width: frame.w, height: frame.h }}
        onPointerDown={drag.onPointerDown} onPointerMove={drag.onPointerMove} onPointerUp={drag.onPointerUp} onPointerLeave={drag.onPointerLeave} onDoubleClick={() => onWindow(defaultWindow)} onKeyDown={(event) => { if (windowKeys(event.key, event.shiftKey, window, onWindow, () => onWindow(defaultWindow), (d) => { if (!zeros || selected === null) return; const z = zeroByIndex(zeros, selected + d); if (z) onSelect(z.index); })) event.preventDefault(); }} />
      {hover && (
        <div className="pointer-events-none absolute z-10 min-w-44 rounded-lg border border-accent/50 bg-bg/95 px-2.5 py-2 text-meta shadow-lg" style={{ left: Math.min(Math.max(0, hover.x + 14), Math.max(0, frame.w - 220)), top: 10 }}>
          <p className="text-sm italic text-fg" style={{ fontFamily: MATH_FAMILY }}>s = {(sample?.sigma ?? hover.sigma).toFixed(3)} + {(sample?.t ?? hover.t).toFixed(3)} i</p>
          {sample ? (
            <dl className="mt-1 grid grid-cols-[auto_auto] gap-x-4 gap-y-0.5 tabular-nums">
              <dt className="text-muted">|ζ(s)|</dt><dd className="text-right">{sample.abs === null ? "no value (pole)" : sci(sample.abs, 3)}</dd>
              <dt className="text-muted">arg ζ(s)</dt><dd className="text-right">{sample.arg === null || sample.abs === null || sample.abs < 1e-12 ? "undefined" : `${(sample.arg / Math.PI).toFixed(3)}π`}</dd>
              <dt className="text-muted">error bound</dt><dd className="text-right">{sample.err === null ? "—" : `≤ ${sci(sample.err, 2)}`}</dd>
              {near && <><dt className="text-muted">nearest zero</dt><dd className="text-right">ρ{subscript(near.zero.index)} · Δt = {near.dt.toFixed(3)}</dd></>}
            </dl>
          ) : <p className="mt-1 text-muted">Not computed here{near ? ` · nearest zero ρ${subscript(near.zero.index)}, Δt = ${near.dt.toFixed(3)}` : ""}</p>}
          <p className="mt-1 text-2xs text-muted">grid cell value · drag selects a t-range</p>
        </div>
      )}
    </div>
  );
}

// ── Hardy Z(t) ────────────────────────────────────────────────────────────────────────────────────────────────────

/** The layers covering any part of the window, and the share of the window they cover together. */
export function hardyCoverage(hardies: readonly HardyLayer[], window: AtlasWindow): { layers: HardyLayer[]; covered: number } {
  const layers = hardies.filter((h) => h.t[h.t.length - 1] > window.t0 && h.t[0] < window.t1);
  let covered = 0;
  const spans = layers.map((h) => [Math.max(window.t0, h.t[0]), Math.min(window.t1, h.t[h.t.length - 1])]).sort((a, b) => a[0] - b[0]);
  let end = -Infinity;
  for (const [a, b] of spans) { const from = Math.max(a, end); if (b > from) covered += b - from; end = Math.max(end, b); }
  return { layers, covered: covered / (window.t1 - window.t0) };
}

export function HardyPlot({ hardies, window, defaultWindow, zeros, selected, bus, onWindow, onSelect }: {
  hardies: readonly HardyLayer[]; window: AtlasWindow; defaultWindow: AtlasWindow; zeros: ZeroList | null; selected: number | null; bus: HoverBus;
  onWindow: (w: AtlasWindow) => void; onSelect: (index: number) => void;
}) {
  const [wrap, width] = useMeasuredWidth<HTMLDivElement>();
  const frame: Frame = { w: width, h: width < 640 ? 190 : 220, L: 44, R: 12, T: 10, B: 30 };
  const base = React.useRef<HTMLCanvasElement | null>(null);
  const over = React.useRef<HTMLCanvasElement | null>(null);
  const [hover, setHover] = React.useState<{ x: number; t: number } | null>(null);
  const pw = plotWidth(frame); const ph = plotHeight(frame);
  const tx = (t: number) => frame.L + tToPixel(t, pw, window.t0, window.t1);
  const { layers } = hardyCoverage(hardies, window);
  let top = 0;
  for (const h of layers) for (let i = Math.max(0, lowerBound(h.t, window.t0) - 1); i < h.t.length && h.t[i] <= window.t1 + 1e-9; i++) top = Math.max(top, Math.abs(h.z[i]));
  const ym = Math.max(1, Math.ceil(top));
  const yz = (z: number) => frame.T + ((ym - z) / (2 * ym)) * ph;

  React.useEffect(() => {
    const ctx = prepareCanvas(base.current, frame.w, frame.h);
    if (!ctx) return;
    const p = palette();
    drawAxes(ctx, frame, p, { ticks: niceTicks(window.t0, window.t1, width < 640 ? 4 : 10), at: tx, label: axisNumber, title: "t" }, { ticks: niceTicks(-ym, ym, 4), at: yz, label: axisNumber });
    ctx.save(); ctx.beginPath(); ctx.rect(frame.L, frame.T, pw, ph); ctx.clip();
    const y0 = yz(0);
    for (const h of layers) {
      const i0 = Math.max(0, lowerBound(h.t, window.t0) - 1); const i1 = Math.min(h.t.length - 1, lowerBound(h.t, window.t1));
      const step = Math.max(1, Math.floor((i1 - i0) / (pw * 3)));
      const path = new Path2D();
      for (let i = i0; i <= i1; i += step) { const x = tx(h.t[i]); const y = yz(h.z[i]); if (i === i0) path.moveTo(x, y); else path.lineTo(x, y); }
      const area = new Path2D(path); area.lineTo(tx(h.t[i1]), y0); area.lineTo(tx(h.t[i0]), y0); area.closePath();
      ctx.save(); ctx.beginPath(); ctx.rect(frame.L, frame.T, pw, y0 - frame.T); ctx.clip(); ctx.fillStyle = "rgba(34,204,255,0.16)"; ctx.fill(area); ctx.restore();
      ctx.save(); ctx.beginPath(); ctx.rect(frame.L, y0, pw, frame.T + ph - y0); ctx.clip(); ctx.fillStyle = "rgba(139,92,246,0.22)"; ctx.fill(area); ctx.restore();
      // The error band: drawn only where it is wider than half a pixel (the header says so when it is not).
      const errMax = hardyMaxError(h, window.t0, window.t1) ?? 0;
      if (errMax * (ph / (2 * ym)) >= 0.5) {
        ctx.fillStyle = "rgba(245,247,255,0.18)"; ctx.beginPath();
        for (let i = i0; i <= i1; i += step) ctx.lineTo(tx(h.t[i]), yz(h.z[i] + h.err[i]));
        for (let i = i1; i >= i0; i -= step) ctx.lineTo(tx(h.t[i]), yz(h.z[i] - h.err[i]));
        ctx.closePath(); ctx.fill();
      }
      ctx.strokeStyle = p.accent; ctx.lineWidth = 1.6; ctx.stroke(path);
    }
    ctx.strokeStyle = "rgba(245,247,255,0.35)"; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(frame.L, y0); ctx.lineTo(frame.L + pw, y0); ctx.stroke();
    // Sign changes the scan bracketed (diamonds; unseparated ones warm) and computed zeros it did not bracket (warm ticks).
    const brackets = layers.flatMap((h) => h.brackets).filter((b) => b.t >= window.t0 && b.t <= window.t1);
    const few = brackets.length <= Math.min(40, pw / 26);
    for (const b of brackets) {
      const z = zeros ? nearestZero(zeros, b.t) : null;
      const index = z && Math.abs(z.dt) < 1e-6 ? z.zero.index : null;
      const sel = index !== null && index === selected;
      const x = tx(b.t);
      ctx.beginPath(); ctx.moveTo(x, y0 - 5); ctx.lineTo(x + 5, y0); ctx.lineTo(x, y0 + 5); ctx.lineTo(x - 5, y0); ctx.closePath();
      ctx.fillStyle = sel ? p.accent : p.bg; ctx.fill(); ctx.lineWidth = 1.2; ctx.strokeStyle = b.separated ? (sel ? "#fff" : p.fg) : p.warm; ctx.stroke();
      if (few && index !== null) haloText(ctx, `ρ${subscript(index)}`, x, y0 + (index % 2 ? 20 : -9), sel ? p.accent : p.muted, "center", MATH);
    }
    if (zeros && layers.length) {
      for (const z of zerosInRange(zeros, window.t0, window.t1)) {
        if (!layers.some((h) => z.t >= h.t[0] && z.t <= h.t[h.t.length - 1])) continue;
        if (brackets.some((b) => Math.abs(b.t - z.t) < 1e-6)) continue;
        const x = tx(z.t); ctx.strokeStyle = p.warm; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(x, y0 - 8); ctx.lineTo(x, y0 + 8); ctx.stroke();
      }
    }
    ctx.restore();
    ctx.fillStyle = p.muted; ctx.font = SANS; ctx.textAlign = "left"; ctx.textBaseline = "top";
    ctx.fillText("Z(t) > 0", frame.L + 8, frame.T + 3); ctx.textBaseline = "bottom"; ctx.fillText("Z(t) < 0", frame.L + 8, frame.T + ph - 3);
  }, [hardies, window.t0, window.t1, zeros, selected, width]); // eslint-disable-line react-hooks/exhaustive-deps

  const drag = useTDrag({
    frame, window, bus, source: "hardy", onWindow, overlay: over,
    onClickT: (t) => { const n = zeros ? nearestZero(zeros, t) : null; if (n && Math.abs(tToPixel(n.zero.t, pw, window.t0, window.t1) - tToPixel(t, pw, window.t0, window.t1)) <= 10) onSelect(n.zero.index); },
    onHover: (point) => setHover(point ? { x: point.x, t: point.t } : null),
    extra: (ctx) => {
      if (bus.t === null || bus.t < window.t0 || bus.t > window.t1) return;
      const h = layers.find((layer) => bus.t! >= layer.t[0] && bus.t! <= layer.t[layer.t.length - 1]);
      const v = h ? hardyAt(h, bus.t) : null;
      if (v) { ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(tx(bus.t), yz(v.z), 3.5, 0, 2 * Math.PI); ctx.fill(); }
    },
  });
  React.useEffect(() => { drag.redraw(); }); // eslint-disable-line react-hooks/exhaustive-deps

  const at = hover ? layers.find((h) => hover.t >= h.t[0] && hover.t <= h.t[h.t.length - 1]) : null;
  const value = hover && at ? hardyAt(at, hover.t) : null;
  return (
    <div ref={wrap} className="relative mx-1 mb-2 min-w-0" style={{ height: frame.h }}>
      <canvas ref={base} aria-hidden className="absolute inset-0" style={{ width: frame.w, height: frame.h }} />
      <canvas ref={over} role="img" tabIndex={0} aria-label={`Hardy's Z(t) for t from ${window.t0} to ${window.t1}, sharing the domain plot's t axis. Drag to zoom; arrow keys pan.`}
        className="focusable absolute inset-0 cursor-crosshair touch-none rounded-md" style={{ width: frame.w, height: frame.h }}
        onPointerDown={drag.onPointerDown} onPointerMove={drag.onPointerMove} onPointerUp={drag.onPointerUp} onPointerLeave={drag.onPointerLeave} onDoubleClick={() => onWindow(defaultWindow)} onKeyDown={(event) => { if (windowKeys(event.key, event.shiftKey, window, onWindow, () => onWindow(defaultWindow))) event.preventDefault(); }} />
      {hover && (
        <div className="pointer-events-none absolute z-10 rounded-lg border border-accent/50 bg-bg/95 px-2.5 py-1.5 text-meta shadow-lg" style={{ left: Math.min(Math.max(0, hover.x + 12), Math.max(0, frame.w - 210)), top: 8 }}>
          {value && at ? (
            <>
              <p className="italic text-fg">Z({hover.t.toFixed(3)}) = {value.z.toFixed(5)}</p>
              <p className="text-muted">err. est. ≤ {sci(value.err, 2)} · {at.riemannSiegel[Math.min(at.t.length - 1, lowerBound(at.t, hover.t))] ? "Riemann–Siegel" : "Euler–Maclaurin"}</p>
            </>
          ) : <p className="text-muted">Z(t) not computed at t = {hover.t.toFixed(3)}</p>}
        </div>
      )}
    </div>
  );
}

/** The header facts of the Z(t) instrument: sign changes in view, the largest error estimate, and the scan's own count comparison. */
export function hardyChips(hardies: readonly HardyLayer[], window: AtlasWindow, shortfall: Load<HardyShortfall | null>): { count: number; err: number | null; shortfall: HardyShortfall | null } {
  const { layers } = hardyCoverage(hardies, window);
  const count = layers.flatMap((h) => h.brackets).filter((b) => b.t >= window.t0 && b.t <= window.t1).length;
  let err: number | null = null;
  for (const h of layers) { const e = hardyMaxError(h, window.t0, window.t1); if (e !== null) err = Math.max(err ?? 0, e); }
  return { count, err, shortfall: shortfall.phase === "ready" ? shortfall.value : null };
}

// ── Zero navigator ────────────────────────────────────────────────────────────────────────────────────────────────

export type NavigatorMode = "spacing" | "staircase" | "uncertainty";
export const NAVIGATOR_MODES: readonly { id: NavigatorMode; label: string }[] = [
  { id: "spacing", label: "normalized spacing" }, { id: "staircase", label: "N(T) staircase" }, { id: "uncertainty", label: "uncertainty" },
];

export function ZeroNavigator({ zeros, window, mode, selected, bus, onWindow, onSelect }: {
  zeros: ZeroList; window: AtlasWindow; mode: NavigatorMode; selected: number | null; bus: HoverBus; onWindow: (w: AtlasWindow) => void; onSelect: (index: number) => void;
}) {
  const [wrap, width] = useMeasuredWidth<HTMLDivElement>();
  const frame: Frame = { w: width, h: width < 640 ? 180 : 190, L: 48, R: 14, T: 18, B: 34 };
  const base = React.useRef<HTMLCanvasElement | null>(null);
  const over = React.useRef<HTMLCanvasElement | null>(null);
  const pw = plotWidth(frame); const ph = plotHeight(frame);
  const last = zeros.zeros.length ? zeros.zeros[zeros.zeros.length - 1].t : 100;
  const tMax = Math.max(niceTicks(0, Math.max(last, window.t1, 50), 8).slice(-1)[0] ?? last, last, window.t1);
  const full: AtlasWindow = { t0: 0, t1: tMax, s1: window.s1 };
  const tx = (t: number) => frame.L + tToPixel(t, pw, 0, tMax);
  const spacings = React.useMemo(() => normalizedSpacings(zeros), [zeros]);
  const yRange: [number, number] = mode === "spacing" ? [0, 3.2] : mode === "staircase" ? [0, Math.max(1, zeros.zeros.length) * 1.06] : (() => {
    const logs = zeros.zeros.flatMap((z) => (z.uncertainty && z.uncertainty > 0 ? [Math.log10(z.uncertainty)] : []));
    return logs.length ? [Math.floor(Math.min(...logs)), Math.ceil(Math.max(...logs))] : [-15, -5];
  })();
  const yv = (v: number) => frame.T + (1 - (v - yRange[0]) / (yRange[1] - yRange[0])) * ph;

  React.useEffect(() => {
    const ctx = prepareCanvas(base.current, frame.w, frame.h);
    if (!ctx) return;
    const p = palette();
    const decadeStep = Math.max(1, Math.ceil((yRange[1] - yRange[0]) / 4));
    const yTicks = mode === "spacing" ? [0, 1, 2, 3] : mode === "uncertainty" ? Array.from({ length: Math.floor((yRange[1] - yRange[0]) / decadeStep) + 1 }, (_, k) => yRange[0] + k * decadeStep) : niceTicks(yRange[0], yRange[1], 4);
    drawAxes(ctx, frame, p, { ticks: niceTicks(0, tMax, width < 640 ? 4 : 12), at: tx, label: axisNumber, title: "t" },
      { ticks: yTicks, at: yv, label: mode === "uncertainty" ? (v) => `10${superscriptInt(v)}` : axisNumber, title: mode === "spacing" ? "δₙ" : mode === "staircase" ? "N(t)" : "± est." });
    // The current window as the brush.
    const a = tx(window.t0); const b = tx(window.t1);
    ctx.fillStyle = "rgba(34,204,255,0.08)"; ctx.fillRect(a, frame.T - 6, Math.max(2, b - a), ph + 6);
    ctx.strokeStyle = "rgba(34,204,255,0.7)"; ctx.lineWidth = 1; ctx.strokeRect(a + 0.5, frame.T - 5.5, Math.max(2, b - a) - 1, ph + 5);
    haloText(ctx, `view ${axisNumber(window.t0)}–${axisNumber(window.t1)}`, Math.min(b + 5, frame.L + pw - 90), frame.T + 6, p.accent);
    if (mode === "spacing") {
      ctx.setLineDash([4, 4]); ctx.strokeStyle = "rgba(232,196,127,0.45)"; ctx.beginPath(); ctx.moveTo(frame.L, yv(1)); ctx.lineTo(frame.L + pw, yv(1)); ctx.stroke(); ctx.setLineDash([]);
      haloText(ctx, "mean spacing 1", frame.L + pw - 4, yv(1) - 4, p.warm, "right");
      ctx.fillStyle = "rgba(167,139,250,0.85)";
      for (const s of spacings) { if (s.index === selected) continue; ctx.fillRect(tx(s.t) - 1.2, yv(Math.min(3.2, s.delta)) - 1.2, 2.4, 2.4); }
      const sel = spacings.find((s) => s.index === selected);
      if (sel) { ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(tx(sel.t), yv(Math.min(3.2, sel.delta)), 3.2, 0, 2 * Math.PI); ctx.fill(); }
    } else if (mode === "staircase") {
      ctx.strokeStyle = p.accent; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.moveTo(tx(0), yv(0));
      let n = 0;
      for (const z of zeros.zeros) { ctx.lineTo(tx(z.t), yv(n)); n = z.index; ctx.lineTo(tx(z.t), yv(n)); }
      ctx.lineTo(tx(tMax), yv(n)); ctx.stroke();
      ctx.setLineDash([5, 4]); ctx.strokeStyle = p.warm; ctx.beginPath();
      for (let k = 0; k <= 200; k++) { const t = Math.max(1, (tMax * k) / 200); const v = smoothZeroCount(t); if (k === 0) ctx.moveTo(tx(t), yv(v)); else ctx.lineTo(tx(t), yv(v)); }
      ctx.stroke(); ctx.setLineDash([]);
      haloText(ctx, "θ(T)/π + 1 (smooth term, no S(T))", frame.L + pw - 4, frame.T + 12, p.warm, "right");
    } else {
      ctx.fillStyle = "rgba(34,204,255,0.75)";
      for (const z of zeros.zeros) if (z.uncertainty && z.uncertainty > 0) ctx.fillRect(tx(z.t) - 1.2, yv(Math.log10(z.uncertainty)) - 1.2, 2.4, 2.4);
      haloText(ctx, "estimated rounding uncertainty, not interval arithmetic", frame.L + pw - 4, frame.T + 12, p.muted, "right");
    }
    // The count checks, each a triangle at its height T.
    for (const c of zeros.countChecks) {
      if (c.T > tMax) continue;
      const x = tx(c.T);
      ctx.fillStyle = c.ok ? p.good : p.danger; ctx.beginPath(); ctx.moveTo(x - 4, frame.T + ph - 1); ctx.lineTo(x, frame.T + ph - 8); ctx.lineTo(x + 4, frame.T + ph - 1); ctx.closePath(); ctx.fill();
    }
  }, [zeros, window.t0, window.t1, mode, selected, width]); // eslint-disable-line react-hooks/exhaustive-deps

  const drag = useTDrag({
    frame, window: full, bus, source: "navigator", overlay: over,
    onWindow: (w) => onWindow({ t0: w.t0, t1: w.t1, s1: window.s1 }),
    onClickT: (t) => {
      const n = nearestZero(zeros, t);
      if (!n) return;
      onSelect(n.zero.index);
      if (n.zero.t < window.t0 || n.zero.t > window.t1) { const span = window.t1 - window.t0; onWindow({ t0: Math.max(0, n.zero.t - span / 2), t1: Math.max(0, n.zero.t - span / 2) + span, s1: window.s1 }); }
    },
  });
  React.useEffect(() => { drag.redraw(); }); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div ref={wrap} className="relative mx-1 mb-1 min-w-0" style={{ height: frame.h }}>
      <canvas ref={base} aria-hidden className="absolute inset-0" style={{ width: frame.w, height: frame.h }} />
      <canvas ref={over} role="img" tabIndex={0} aria-label={`Zero navigator over ${zeros.zeros.length} computed zeros up to t = ${last.toFixed(2)}. Drag to set the view's t-range; click a zero to select it; Page Up and Page Down step through the zeros.`}
        className="focusable absolute inset-0 cursor-crosshair touch-none rounded-md" style={{ width: frame.w, height: frame.h }}
        onPointerDown={drag.onPointerDown} onPointerMove={drag.onPointerMove} onPointerUp={drag.onPointerUp} onPointerLeave={drag.onPointerLeave} onKeyDown={(event) => { if (windowKeys(event.key, event.shiftKey, window, onWindow, () => onWindow({ t0: 0, t1: tMax, s1: window.s1 }), (d) => { if (selected === null) return; const z = zeroByIndex(zeros, selected + d); if (z) onSelect(z.index); })) event.preventDefault(); }} />
    </div>
  );
}

// ── Modulus surface ───────────────────────────────────────────────────────────────────────────────────────────────

/** −log₁₀|ζ| over the window from the domain layer covering it, as a lit oblique projection (painter's order, back to front). */
export function ModulusSurface({ domains, window, zeros }: { domains: readonly DomainLayer[]; window: AtlasWindow; zeros: ZeroList | null }) {
  const [wrap, width] = useMeasuredWidth<HTMLDivElement>();
  const height = width < 640 ? 260 : 360;
  const canvas = React.useRef<HTMLCanvasElement | null>(null);
  const { layer } = domainCoverage(domains, window);
  React.useEffect(() => {
    const ctx = prepareCanvas(canvas.current, width, height);
    if (!ctx || !layer) return;
    const p = palette();
    const t0 = Math.max(window.t0, layer.t[0]); const t1 = Math.min(window.t1, layer.t[1]);
    const s0 = Math.max(0, layer.sigma[0]); const s1 = Math.min(window.s1, layer.sigma[1]);
    if (!(t1 > t0) || !(s1 > s0)) return;
    const nx = Math.max(20, Math.min(width < 640 ? 110 : 240, Math.round(width / 4)));
    const ny = Math.max(10, Math.min(56, layer.width));
    const CLIP = 2.6; const FLOOR = -2;
    const vals = new Float64Array(nx * ny); const phases = new Int16Array(nx * ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const t = t0 + ((t1 - t0) * i) / (nx - 1); const s = s1 - ((s1 - s0) * j) / (ny - 1);
      const c = domainSample(layer, s, t);
      const k = j * nx + i;
      vals[k] = c && c.abs !== null ? Math.max(FLOOR, Math.min(CLIP, -Math.log10(Math.max(1e-300, c.abs)))) : NaN;
      phases[k] = c && c.arg !== null ? phaseSlot(c.arg) : -1;
    }
    const dx = width < 640 ? 2 : 6.5; const dy = 4.2; const sh = width < 640 ? 18 : 30;
    const ox = 36; const oy = height - 54; const sx = (width - 72 - dx * ny) / nx;
    const P = (i: number, j: number, v: number): [number, number] => [ox + i * sx + j * dx, oy - j * dy - v * sh];
    for (let j = ny - 2; j >= 0; j--) for (let i = 0; i < nx - 1; i++) {
      const a = vals[j * nx + i]; const b = vals[j * nx + i + 1]; const c = vals[(j + 1) * nx + i + 1]; const d = vals[(j + 1) * nx + i];
      if (!Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(c) || !Number.isFinite(d)) continue;
      const q = [P(i, j, a), P(i + 1, j, b), P(i + 1, j + 1, c), P(i, j + 1, d)];
      const slot = phases[j * nx + i]; const lum = 0.42 + 0.58 * Math.min(1, Math.max(0, ((a + b + c + d) / 4 - FLOOR) / (CLIP - FLOOR)));
      const r = slot < 0 ? 60 : PHASE_LUT[3 * slot]; const g = slot < 0 ? 60 : PHASE_LUT[3 * slot + 1]; const bl = slot < 0 ? 70 : PHASE_LUT[3 * slot + 2];
      ctx.fillStyle = `rgb(${Math.round(r * lum)},${Math.round(g * lum)},${Math.round(bl * lum)})`; ctx.strokeStyle = "rgba(5,8,33,0.35)"; ctx.lineWidth = 0.5;
      ctx.beginPath(); ctx.moveTo(q[0][0], q[0][1]); for (let k = 1; k < 4; k++) ctx.lineTo(q[k][0], q[k][1]); ctx.closePath(); ctx.fill(); ctx.stroke();
    }
    if (s1 >= 0.5 && s0 <= 0.5) {
      const jh = Math.round(((s1 - 0.5) / (s1 - s0)) * (ny - 1));
      const a0 = P(0, jh, CLIP + 0.4); const a1 = P(nx - 1, jh, CLIP + 0.4);
      ctx.setLineDash([5, 4]); ctx.strokeStyle = p.accent; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(a0[0], a0[1]); ctx.lineTo(a1[0], a1[1]); ctx.stroke(); ctx.setLineDash([]);
      const inView: readonly Zero[] = zeros ? zerosInRange(zeros, t0, t1) : [];
      if (inView.length <= 80) for (const z of inView) {
        const i = Math.round(((z.t - t0) / (t1 - t0)) * (nx - 1)); const v = vals[jh * nx + i];
        if (!Number.isFinite(v)) continue;
        const top = P(i, jh, CLIP + 0.4); const foot = P(i, jh, v);
        ctx.strokeStyle = "rgba(255,255,255,0.55)"; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(foot[0], foot[1]); ctx.lineTo(top[0], top[1]); ctx.stroke();
        ctx.fillStyle = p.bg; ctx.strokeStyle = "#fff"; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.arc(top[0], top[1], 4.2, 0, 2 * Math.PI); ctx.fill(); ctx.stroke();
      }
      haloText(ctx, `σ = ½ · ○ computed zeros`, a1[0] - 6, a1[1] - 10, p.accent, "right", MATH);
    }
    ctx.fillStyle = p.muted; ctx.font = SANS; ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
    const f0 = P(0, 0, FLOOR); const f1 = P(nx - 1, 0, FLOOR);
    ctx.fillText(`t = ${axisNumber(t0)}`, f0[0], Math.min(height - 18, f0[1] + 22)); ctx.textAlign = "right"; ctx.fillText(`t = ${axisNumber(t1)} →`, f1[0], Math.min(height - 18, f1[1] + 22));
    ctx.textAlign = "left"; ctx.fillText(`σ = ${axisNumber(s1)} (front) · σ = ${axisNumber(s0)} (back)`, f0[0], height - 4);
    ctx.textAlign = "right"; ctx.fillText("height = −log₁₀|ζ| clipped to [−2, 2.6] · hue = arg ζ", width - 8, height - 4);
  }, [layer, window.t0, window.t1, window.s1, zeros, width, height]);
  return (
    <div ref={wrap} className="mx-1 mb-2 min-w-0" style={{ height }}>
      <canvas ref={canvas} role="img" aria-label={`Surface of −log₁₀|ζ(σ + it)| over t from ${window.t0} to ${window.t1}, drawn from the computed domain grid; troughs of |ζ| are the peaks.`} style={{ width, height }} className="block" />
    </div>
  );
}

/** The navigator's footer: how many count checks agree, over which heights. */
export function countCheckLine(zeros: ZeroList): { agree: number; total: number; text: string } {
  const total = zeros.countChecks.length; const agree = zeros.countChecks.filter((c) => c.ok).length;
  if (!total) return { agree, total, text: "No N(T) count check was recorded for this run." };
  const ts = zeros.countChecks.map((c) => c.T);
  return { agree, total, text: `N(T) count check · ${agree} of ${total} agree (T = ${axisNumber(Math.min(...ts))} … ${axisNumber(Number(Math.max(...ts).toFixed(2)))})` };
}
