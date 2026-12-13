"use client";
import * as React from "react";
import { cn } from "@/lib/utils";
import { buttonClass } from "@/components/ui/primitives";
import { useMeasuredWidth } from "@/components/rnd/riemann/riemann-kit";
import { SKETCH_NOTE, type Guide } from "@/lib/riemann/ui/discover";
import type { RiemannLink } from "@/lib/riemann/ui/links";

/**
 * DISCOVER'S BUILDING BLOCKS. A guide reads top to bottom as an experiment: the question and why it matters, a live
 * sketch to play with (drawn in the browser, labelled so), the real run on this machine, what was measured here, and
 * what that does and does not show, with the way into the Advanced workstation and Evidence at the end. The plot is
 * plain SVG laid out at its measured width, so its text stays legible at every page width.
 */

export type Go = (next: Partial<RiemannLink>, mode?: "push" | "replace") => void;

export const MATH_FONT = "'STIX Two Math', 'Cambria Math', 'Latin Modern Math', C059, P052, Georgia, serif";

export function GuideFrame({ guide, index, total, children }: { guide: Guide; index: number; total: number; children: React.ReactNode }) {
  return (
    <article aria-labelledby={`discover-${guide.id}-title`} className="min-w-0 space-y-4">
      <header className="min-w-0 space-y-1.5">
        <p className="text-2xs font-bold uppercase tracking-[0.16em] text-accent">Question {index + 1} of {total}</p>
        <h3 id={`discover-${guide.id}-title`} className="break-words text-xl font-semibold tracking-tight text-fg">{guide.question}</h3>
        <p className="max-w-3xl text-sm leading-relaxed text-fg/80">{guide.why}</p>
      </header>
      {children}
    </article>
  );
}

/** One stage of a guide: a numbered heading and its content. */
export function Step({ n, title, hint, children, id }: { n: number; title: string; hint?: React.ReactNode; children: React.ReactNode; id?: string }) {
  return (
    <section id={id} aria-label={title} className="min-w-0 rounded-xl border border-line-strong/40 bg-gradient-to-b from-panel/70 to-bg/60 p-3.5 sm:p-4">
      <div className="mb-3 flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
        <span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-full border border-accent/50 text-2xs font-bold text-accent">{n}</span>
        <h4 className="text-sm font-semibold text-fg">{title}</h4>
        {hint && <p className="min-w-0 flex-[1_1_14rem] text-meta text-muted">{hint}</p>}
      </div>
      <div className="min-w-0 space-y-3">{children}</div>
    </section>
  );
}

/** The live sketch's label: always said, so a sketch can never be read as a recorded computation. */
export function SketchNote() {
  return (
    <p className="flex items-center gap-2 text-2xs text-muted">
      <span aria-hidden className="inline-block size-1.5 rounded-full bg-brand-violet" />{SKETCH_NOTE}
    </p>
  );
}

/** A labelled slider over explicit stops (so a log scale reads as round numbers), its value said in words beside it. */
export function StopSlider({ id, label, stops, value, onChange, format }: {
  id: string; label: string; stops: readonly number[]; value: number; onChange: (value: number) => void; format: (value: number) => string;
}) {
  const index = Math.max(0, stops.findIndex((stop) => stop >= value));
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
      <label htmlFor={id} className="text-meta font-semibold text-fg">{label}</label>
      <input id={id} type="range" min={0} max={stops.length - 1} step={1} value={index} aria-valuetext={format(stops[index])}
        onChange={(event) => onChange(stops[Number(event.currentTarget.value)] ?? stops[0])}
        className="focusable h-2 min-w-[10rem] flex-[1_1_14rem] cursor-pointer accent-[rgb(34,204,255)]" />
      <output htmlFor={id} className="min-w-[6rem] font-mono text-sm font-semibold tabular-nums text-fg">{format(stops[index])}</output>
    </div>
  );
}

/** A choice among a few named options, as a row of pressed buttons (radio semantics). */
export function Choice<T extends string | number>({ label, value, options, onChange, disabled = false }: {
  label: string; value: T; options: readonly { readonly id: T; readonly label: React.ReactNode; readonly disabled?: boolean; readonly title?: string }[]; onChange: (value: T) => void; disabled?: boolean;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex min-w-0 flex-wrap items-center gap-1.5">
      <span className="mr-1 text-meta font-semibold text-fg">{label}</span>
      {options.map((option) => {
        const on = option.id === value;
        return (
          <button key={String(option.id)} type="button" role="radio" aria-checked={on} disabled={disabled || option.disabled} title={option.title}
            onClick={() => onChange(option.id)}
            className={cn("focusable rounded-full border px-2.5 py-1 text-meta font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45",
              on ? "border-accent/60 bg-accent/10 text-fg" : "border-line text-muted hover:text-fg")}>{option.label}</button>
        );
      })}
    </div>
  );
}

export interface Series {
  readonly label: string;
  readonly points: readonly (readonly [number, number])[];
  readonly tone: "accent" | "warm" | "violet" | "good" | "muted";
  readonly dashed?: boolean;
  /** Draw as a staircase (each value held until the next x). */
  readonly step?: boolean;
}

const TONE_STROKE: Readonly<Record<Series["tone"], string>> = {
  accent: "rgb(34,204,255)", warm: "rgb(255,184,92)", violet: "rgb(167,139,250)", good: "rgb(44,239,199)", muted: "rgba(245,247,255,0.45)",
};

function ticks(lo: number, hi: number, n = 5): number[] {
  const span = hi - lo;
  if (!(span > 0)) return [lo];
  const raw = span / n; const p = Math.pow(10, Math.floor(Math.log10(raw))); const m = raw / p;
  const step = (m < 1.5 ? 1 : m < 3 ? 2 : m < 7 ? 5 : 10) * p;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(Number(v.toPrecision(10)));
  return out;
}

export function axisLabel(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e6) return `${Number((v / 1e6).toPrecision(3))}M`;
  if (a >= 1e4) return `${Number((v / 1e3).toPrecision(3))}k`;
  return String(Number(v.toPrecision(4)));
}

/**
 * A line plot in SVG at its measured width: series, an optional zero line, vertical marks (a zero's position, a
 * reference value) and dots on the x axis. Its accessible name says what it shows; the numbers that matter are also
 * written beside it in words.
 */
export function Plot({ label, series, x, y, height = 220, marks = [], dots = [], zeroLine = false, legend = true }: {
  label: string; series: readonly Series[];
  x: { readonly min: number; readonly max: number; readonly log?: boolean; readonly title: string };
  y: { readonly min: number; readonly max: number; readonly title: string };
  height?: number; marks?: readonly { readonly x: number; readonly label?: string; readonly tone?: Series["tone"] }[]; dots?: readonly number[]; zeroLine?: boolean; legend?: boolean;
}) {
  const [ref, width] = useMeasuredWidth<HTMLDivElement>();
  const L = 60; const R = 12; const T = 10; const B = 34;
  const w = Math.max(160, width); const pw = w - L - R; const ph = height - T - B;
  const lx = (v: number) => (x.log ? Math.log10(Math.max(v, 1e-12)) : v);
  const x0 = lx(x.min); const x1 = lx(x.max);
  const sx = (v: number) => L + ((lx(v) - x0) / (x1 - x0 || 1)) * pw;
  const sy = (v: number) => T + ((y.max - v) / (y.max - y.min || 1)) * ph;
  const clampY = (v: number) => Math.max(y.min - (y.max - y.min) * 0.05, Math.min(y.max + (y.max - y.min) * 0.05, v));
  const xt = x.log ? Array.from({ length: Math.floor(x1) - Math.ceil(x0) + 1 }, (_, i) => Math.pow(10, Math.ceil(x0) + i)) : ticks(x.min, x.max);
  const yt = ticks(y.min, y.max, 4);
  const path = (s: Series) => s.points.filter(([px, py]) => Number.isFinite(px) && Number.isFinite(py) && px >= x.min && px <= x.max).map(([px, py], i) => {
    const X = sx(px).toFixed(1); const Y = sy(clampY(py)).toFixed(1);
    if (i === 0) return `M${X},${Y}`;
    return s.step ? `H${X}V${Y}` : `L${X},${Y}`;
  }).join("");
  return (
    <figure className="min-w-0 space-y-1.5">
      <div ref={ref} className="min-w-0">
        <svg role="img" aria-label={label} width={w} height={height} viewBox={`0 0 ${w} ${height}`} className="block max-w-full text-muted">
          <rect x={L} y={T} width={pw} height={ph} fill="rgba(8,10,20,0.35)" stroke="rgba(245,247,255,0.08)" />
          {yt.map((v) => <g key={`y${v}`}><line x1={L} x2={L + pw} y1={sy(v)} y2={sy(v)} stroke="rgba(245,247,255,0.06)" /><text x={L - 6} y={sy(v) + 3.5} textAnchor="end" fontSize={11} fill="currentColor">{axisLabel(v)}</text></g>)}
          {xt.map((v) => <g key={`x${v}`}><line x1={sx(v)} x2={sx(v)} y1={T} y2={T + ph} stroke="rgba(245,247,255,0.06)" /><text x={sx(v)} y={T + ph + 14} textAnchor="middle" fontSize={11} fill="currentColor">{axisLabel(v)}</text></g>)}
          <text x={L + pw / 2} y={height - 4} textAnchor="middle" fontSize={11} fill="currentColor">{x.title}</text>
          <text x={11} y={T + ph / 2} textAnchor="middle" fontSize={11} fill="currentColor" transform={`rotate(-90 11 ${T + ph / 2})`}>{y.title}</text>
          {zeroLine && y.min < 0 && y.max > 0 && <line x1={L} x2={L + pw} y1={sy(0)} y2={sy(0)} stroke="rgba(245,247,255,0.35)" />}
          {marks.map((m, i) => m.x >= x.min && m.x <= x.max && (
            <g key={`m${i}`}><line x1={sx(m.x)} x2={sx(m.x)} y1={T} y2={T + ph} stroke={TONE_STROKE[m.tone ?? "muted"]} strokeDasharray="3 3" />{m.label && <text x={sx(m.x) + 4} y={T + 12} fontSize={11} fill={TONE_STROKE[m.tone ?? "muted"]}>{m.label}</text>}</g>
          ))}
          {series.map((s) => <path key={s.label} d={path(s)} fill="none" stroke={TONE_STROKE[s.tone]} strokeWidth={1.6} strokeDasharray={s.dashed ? "5 4" : undefined} />)}
          {dots.map((d, i) => d >= x.min && d <= x.max && <circle key={`d${i}`} cx={sx(d)} cy={zeroLine && y.min < 0 && y.max > 0 ? sy(0) : T + ph} r={3.2} fill={TONE_STROKE.good} />)}
        </svg>
      </div>
      {legend && series.length > 1 && (
        <figcaption className="flex flex-wrap gap-x-4 gap-y-1 text-2xs text-muted">
          {series.map((s) => <span key={s.label} className="inline-flex items-center gap-1.5"><svg aria-hidden width="18" height="6"><line x1="0" x2="18" y1="3" y2="3" stroke={TONE_STROKE[s.tone]} strokeWidth="2" strokeDasharray={s.dashed ? "4 3" : undefined} /></svg>{s.label}</span>)}
        </figcaption>
      )}
    </figure>
  );
}

/** What the result shows and what it does not, side by side. */
export function Meaning({ shows, not }: { shows: readonly React.ReactNode[]; not: readonly React.ReactNode[] }) {
  return (
    <div className="grid min-w-0 gap-3 md:grid-cols-2">
      <div className="min-w-0 rounded-lg border border-good/25 bg-good/[0.04] p-3">
        <p className="mb-1.5 text-2xs font-bold uppercase tracking-[0.14em] text-good">What this shows</p>
        <ul className="list-disc space-y-1 pl-4 text-meta leading-relaxed text-fg/85">{shows.map((item, i) => <li key={i}>{item}</li>)}</ul>
      </div>
      <div className="min-w-0 rounded-lg border border-warm/25 bg-warm/[0.04] p-3">
        <p className="mb-1.5 text-2xs font-bold uppercase tracking-[0.14em] text-warm">What it does not show</p>
        <ul className="list-disc space-y-1 pl-4 text-meta leading-relaxed text-fg/85">{not.map((item, i) => <li key={i}>{item}</li>)}</ul>
      </div>
    </div>
  );
}

/** The ways further in: the Advanced view that holds the same result, its Evidence, and the method in full. */
export function Deeper({ links, children }: { links: readonly { readonly label: string; readonly onClick: () => void; readonly primary?: boolean }[]; children?: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2 border-t border-line/60 pt-3">
      <span className="text-meta text-muted">Go deeper:</span>
      {links.map((link) => <button key={link.label} type="button" onClick={link.onClick} className={buttonClass(link.primary ? "primary" : "subtle", "sm")}>{link.label}</button>)}
      {children}
    </div>
  );
}

/** The state of something measured here: nothing yet (with what to press), being read, or unreadable. */
export function NothingYet({ children }: { children: React.ReactNode }) {
  return <p className="rounded-lg border border-dashed border-line-strong/50 bg-bg/40 px-3 py-2.5 text-meta text-muted">{children}</p>;
}

/** A sentence-sized fact with its number emphasised. */
export function Fact({ children }: { children: React.ReactNode }) {
  return <p className="text-sm leading-relaxed text-fg/85 [&_b]:font-semibold [&_b]:text-fg [&_b]:tabular-nums">{children}</p>;
}

/** The formula or method, for someone who wants it, behind a disclosure. */
export function Formula({ summary = "The mathematics", children }: { summary?: string; children: React.ReactNode }) {
  return (
    <details className="min-w-0 text-meta text-muted">
      <summary className="focusable w-fit cursor-pointer rounded-sm hover:text-fg">{summary}</summary>
      <div className="mt-2 space-y-1.5 border-l border-line pl-3 leading-relaxed text-fg/80">{children}</div>
    </details>
  );
}

export function MathText({ children }: { children: React.ReactNode }) {
  return <span className="italic" style={{ fontFamily: MATH_FONT }}>{children}</span>;
}

export const fmt = (n: number, digits = 0) => n.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: digits });
