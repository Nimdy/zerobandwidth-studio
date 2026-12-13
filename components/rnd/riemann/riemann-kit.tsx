"use client";
import * as React from "react";
import { cn } from "@/lib/utils";
import { SECTION_LABEL, buttonClass } from "@/components/ui/primitives";
import { summarizeRun, type RunRecord, type StatusTone } from "@/lib/riemann/ui/view-model";
import { DEFAULT_CHART_WIDTH } from "@/lib/riemann/ui/chart";

/**
 * The drawn width of an element in CSS pixels, kept current by a ResizeObserver. Charts lay themselves out at this
 * width (one SVG unit = one CSS pixel), so their text stays 11–12px at every page width instead of scaling with it.
 * Before measurement (server render, tests) it is DEFAULT_CHART_WIDTH.
 */
export function useMeasuredWidth<T extends Element>(fallback = DEFAULT_CHART_WIDTH): [React.RefObject<T | null>, number] {
  const ref = React.useRef<T | null>(null);
  const [width, setWidth] = React.useState(fallback);
  React.useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => { const next = Math.round(element.getBoundingClientRect().width); if (next > 0) setWidth((current) => (current === next ? current : next)); };
    measure();
    const Observer = (globalThis as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
    if (!Observer) return;
    const observer = new Observer(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

/**
 * The Riemann Lab's few shared pieces over the Studio primitives: a status chip whose meaning is in its WORDS (the
 * glyph and colour only repeat it), a fact list whose long values wrap instead of truncating, and a monospace block
 * for declarations and frozen requests that wraps rather than scrolling the page sideways.
 */

const TONE_TEXT: Readonly<Record<StatusTone, string>> = {
  waiting: "border-warm/40 text-warm",
  active: "border-accent/40 text-accent",
  stopping: "border-warm/50 text-warm",
  good: "border-good/40 text-good",
  bad: "border-danger/40 text-danger",
  neutral: "border-line text-muted",
};
const TONE_GLYPH: Readonly<Record<StatusTone, string>> = { waiting: "◌", active: "●", stopping: "■", good: "✓", bad: "✕", neutral: "–" };

export function StatusChip({ tone, children, className, live = false }: { tone: StatusTone; children: React.ReactNode; className?: string; live?: boolean }) {
  return (
    <span role={live ? "status" : undefined} className={cn("inline-flex max-w-full items-center gap-1.5 rounded-full border px-2 py-0.5 text-meta font-semibold", TONE_TEXT[tone], className)}>
      <span aria-hidden>{TONE_GLYPH[tone]}</span>
      <span className="min-w-0 break-words">{children}</span>
    </span>
  );
}

export interface FactRow { readonly label: React.ReactNode; readonly value: React.ReactNode; readonly mono?: boolean; readonly key?: string }

export function FactList({ rows, className }: { rows: readonly FactRow[]; className?: string }) {
  return (
    <dl className={cn("grid min-w-0 grid-cols-1 gap-x-3 gap-y-1.5 text-meta sm:grid-cols-[minmax(7rem,auto)_minmax(0,1fr)]", className)}>
      {rows.map((row, index) => (
        <React.Fragment key={row.key ?? index}>
          <dt className="font-semibold text-muted">{row.label}</dt>
          <dd className={cn("min-w-0 text-fg/90", row.mono ? "break-all font-mono" : "break-words")}>{row.value}</dd>
        </React.Fragment>
      ))}
    </dl>
  );
}

/**
 * Every sideways-scrolling table wrapper in the Lab. `relative` is load-bearing: an absolutely positioned descendant
 * (a `sr-only` caption or header label) is clipped by an `overflow-x: auto` box only when that box, or something
 * inside it, is its containing block. Without it the label's containing block is the page, so it sits at its static
 * position far to the right inside a wide table and widens the whole document (measured 2026-12-01: an sr-only
 * "Actions" header at right = 713 px pushed a 390 px page to scrollWidth 713).
 */
export const SCROLL_X = "relative max-w-full overflow-x-auto";

export function MonoBlock({ children, label, className }: { children: React.ReactNode; label?: string; className?: string }) {
  return (
    <pre aria-label={label} className={cn("min-w-0 whitespace-pre-wrap break-words rounded-md border border-line bg-bg/60 p-2.5 font-mono text-meta leading-relaxed text-fg/90", className)}>{children}</pre>
  );
}

export function Kicker({ children, className }: { children: React.ReactNode; className?: string }) {
  return <p className={cn(SECTION_LABEL, className)}>{children}</p>;
}

/** A control that cannot be used here, with its reason beside it rather than behind a tooltip. */
export function UnavailableAction({ label, reason, id }: { label: string; reason: string; id: string }) {
  return (
    <span className="inline-flex min-w-0 max-w-full flex-col items-start gap-1">
      <button type="button" disabled aria-describedby={`${id}-reason`} className="focusable inline-flex h-8 cursor-not-allowed items-center rounded-md border border-line bg-panel-2 px-3 text-xs font-medium text-fg opacity-50">{label}</button>
      <span id={`${id}-reason`} className="max-w-md break-words text-meta text-muted">Unavailable: {reason}</span>
    </span>
  );
}

export function ExternalLink({ href, children }: { href: string; children: React.ReactNode }) {
  return <a href={href} target="_blank" rel="noreferrer noopener" className="focusable break-all rounded text-accent underline-offset-2 hover:underline">{children}<span className="sr-only"> (opens in a new tab)</span></a>;
}

/**
 * One recorded run as a reader sees it: what ran (operation and codec), input → output bytes with the exact change,
 * its state and when. The run ID is secondary, whole and selectable for copying — never the headline.
 */
export function RunSummaryRow({ run, onOpen, current = false, openLabel = "Open" }: { run: RunRecord; onOpen: () => void; current?: boolean; openLabel?: string }) {
  const summary = summarizeRun(run);
  return (
    <li className={cn("min-w-0 rounded-lg border bg-panel-2/30 px-2.5 py-2", current ? "border-accent/60" : "border-line/70")}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <StatusChip tone={summary.state.tone}>{summary.state.label}</StatusChip>
        <span className="min-w-0 flex-1 break-words text-meta font-semibold text-fg">{summary.title}</span>
        <button type="button" aria-current={current ? "true" : undefined} aria-label={`${openLabel}: ${summary.title}, ${summary.when}`} onClick={onOpen} className={buttonClass("ghost", "xs")}>{openLabel}</button>
      </div>
      <p className="mt-1 break-words text-meta text-fg/85">{summary.detail}</p>
      <p className="mt-0.5 flex min-w-0 flex-wrap gap-x-2 text-meta text-muted"><span>{summary.when}</span><span className="min-w-0 select-all break-all font-mono" title="Run ID">{summary.runId}</span></p>
    </li>
  );
}
