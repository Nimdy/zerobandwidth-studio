"use client";
import * as React from "react";
import { cn } from "@/lib/utils";
import { useMeasuredWidth } from "@/components/rnd/riemann/riemann-kit";
import { envelopeColumns, envelopeSeconds, histogramHeights, type PreviewByteStats, type PreviewView, type PreviewWaveform } from "@/lib/riemann/ui/preview";
import { linearTicks } from "@/lib/riemann/ui/chart";

/**
 * THE WORKBENCH'S SHARED INSTRUMENTS: the visual language the Data, Experiments, Compare and Exports views share — a
 * cell (numbered, titled, its own hue), small tags, a meter, and the plots drawn from a bounded artifact preview (the
 * waveform envelope, its row sparkline and the byte histogram). Every plot is laid out in CSS pixels at its measured
 * width (useMeasuredWidth), has axes with units, and says what it could not read rather than drawing it.
 */

export type Hue = "accent" | "violet" | "warm" | "good" | "danger" | "neutral";

export const HUE_VAR: Readonly<Record<Hue, string>> = {
  accent: "var(--color-accent)", violet: "var(--color-brand-violet)", warm: "var(--color-warm)", good: "var(--color-good)", danger: "var(--color-danger)", neutral: "var(--color-muted)",
};
const TAG: Readonly<Record<Hue, string>> = {
  accent: "border-accent/45 bg-accent/10 text-accent",
  violet: "border-brand-violet/50 bg-brand-violet/10 text-[#c4b5fd]",
  warm: "border-warm/50 bg-warm/10 text-warm",
  good: "border-good/45 bg-good/10 text-good",
  danger: "border-danger/45 bg-danger/10 text-danger",
  neutral: "border-line bg-bg/40 text-muted",
};
const RAIL: Readonly<Record<Hue, string>> = {
  accent: "before:bg-accent", violet: "before:bg-brand-violet", warm: "before:bg-warm", good: "before:bg-good", danger: "before:bg-danger", neutral: "before:bg-line-strong",
};

/** A small rounded tag whose meaning is in its words; the hue only repeats it. */
export function Tag({ hue = "neutral", children, className, title }: { hue?: Hue; children: React.ReactNode; className?: string; title?: string }) {
  return <span title={title} className={cn("inline-flex max-w-full items-center rounded-md border px-1.5 py-0.5 text-meta font-semibold leading-tight", TAG[hue], className)}><span className="min-w-0 break-words">{children}</span>{title && <span className="sr-only">{` (${title})`}</span>}</span>;
}

/** The uppercase tracked label over an instrument ("DATA LANDSCAPE"). */
export function Eyebrow({ children, className, hue }: { children: React.ReactNode; className?: string; hue?: Hue }) {
  return <p className={cn("text-[10.5px] font-semibold uppercase tracking-[0.16em]", hue === "accent" ? "text-accent" : hue === "violet" ? "text-[#c4b5fd]" : hue === "warm" ? "text-warm" : hue === "good" ? "text-good" : "text-muted", className)}>{children}</p>;
}

/**
 * One instrument cell: a hue rail on the left edge, an optional step number, an eyebrow title and a right-aligned
 * meta line. Cells are deliberately not identical cards: each view gives them its own content and proportions.
 */
export function Cell({ id, number, title, meta, hue = "accent", className, children, as: Tag_ = "section", rail = true }: {
  id?: string; number?: string; title: React.ReactNode; meta?: React.ReactNode; hue?: Hue; className?: string; children: React.ReactNode; as?: "section" | "div" | "article"; rail?: boolean;
}) {
  const headingId = id ? `${id}-title` : undefined;
  return (
    <Tag_ id={id} aria-labelledby={headingId} className={cn("relative min-w-0 rounded-xl border border-line/80 bg-panel/70 p-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.03)] sm:p-3.5",
      rail && "before:absolute before:inset-y-3 before:left-0 before:w-[2px] before:rounded-full before:content-['']", rail && RAIL[hue], className)}>
      <div className="mb-2 flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
        <h3 id={headingId} className="flex min-w-0 items-baseline gap-2 text-meta font-semibold uppercase tracking-[0.16em]">
          {number && <span className="font-mono text-muted">{number}</span>}
          <span className={hue === "violet" ? "text-[#c4b5fd]" : hue === "warm" ? "text-warm" : hue === "good" ? "text-good" : hue === "danger" ? "text-danger" : hue === "neutral" ? "text-muted" : "text-accent"}>{title}</span>
        </h3>
        {meta && <div className="ml-auto min-w-0 text-meta text-muted">{meta}</div>}
      </div>
      {children}
    </Tag_>
  );
}

/** A horizontal meter: value of max, with an optional threshold mark. Text carries the numbers; the bar repeats them. */
export function Meter({ label, value, max, threshold, hue = "accent", valueText, note }: { label: React.ReactNode; value: number | null; max: number; threshold?: number; hue?: Hue; valueText: React.ReactNode; note?: React.ReactNode }) {
  const fraction = value === null || !(max > 0) ? 0 : Math.max(0, Math.min(1, value / max));
  return (
    <div className="min-w-0">
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 text-meta"><span className="min-w-0 text-fg/85">{label}</span><span className="font-semibold tabular-nums text-fg">{valueText}</span></div>
      <div className="relative mt-1 h-2 rounded-full bg-bg/80" aria-hidden>
        <div className="h-2 rounded-full" style={{ width: `${(fraction * 100).toFixed(2)}%`, background: value === null ? "transparent" : `linear-gradient(90deg, ${HUE_VAR[hue]}, ${hue === "accent" ? "var(--color-accent-soft)" : HUE_VAR[hue]})` }} />
        {threshold !== undefined && max > 0 && <span className="absolute -top-1 h-4 w-[2px] rounded bg-fg" style={{ left: `${Math.min(100, (threshold / max) * 100).toFixed(2)}%` }} />}
      </div>
      {note && <p className="mt-0.5 text-meta text-muted">{note}</p>}
    </div>
  );
}

/** Identifiers, hashes and manifests, closed by default (the view's "technical inspector"). */
export function TechDetails({ title = "Hashes and identifiers", children, className }: { title?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <details className={cn("min-w-0 border-t border-line/60 pt-2", className)}>
      <summary className="focusable cursor-pointer rounded text-meta text-muted hover:text-fg">{title}</summary>
      <div className="mt-2 min-w-0 space-y-1 break-all font-mono text-meta leading-relaxed text-fg/80">{children}</div>
    </details>
  );
}

// ── Preview plots ─────────────────────────────────────────────────────────────────────────────────────────────────

const CHANNEL_FILL = ["rgba(34,204,255,0.55)", "rgba(167,139,250,0.55)", "rgba(44,239,199,0.5)", "rgba(232,196,127,0.5)"];

/** A tiny row sparkline: channel 0's envelope for audio, else the byte histogram's log profile. Decorative; the row says the numbers. */
export function MiniWave({ preview, width = 72, height = 22, hue = "accent" }: { preview: PreviewView | null; width?: number; height?: number; hue?: Hue }) {
  if (!preview) return <svg width={width} height={height} aria-hidden className="block"><line x1={0} x2={width} y1={height / 2} y2={height / 2} stroke="var(--color-line)" strokeDasharray="2 3" /></svg>;
  if (preview.waveform && preview.waveform.envelope[0]?.length) {
    const cols = envelopeColumns(preview.waveform.envelope[0], width / 2);
    const y = (v: number) => height / 2 - (v * (height - 2)) / 2;
    const up = cols.map((c) => `${(c.x * width).toFixed(1)},${y(c.max).toFixed(1)}`);
    const down = cols.map((c) => `${(c.x * width).toFixed(1)},${y(c.min).toFixed(1)}`).reverse();
    return <svg width={width} height={height} aria-hidden className="block"><polygon points={[...up, ...down].join(" ")} fill={HUE_VAR[hue]} opacity={0.8} /></svg>;
  }
  const heights = histogramHeights(preview.byteStats.histogram);
  const bins = 36;
  const pts = Array.from({ length: bins }, (_, i) => {
    const slice = heights.slice(Math.floor((i * 256) / bins), Math.floor(((i + 1) * 256) / bins));
    const v = slice.length ? Math.max(...slice) : 0;
    return `${((i / (bins - 1)) * width).toFixed(1)},${(height - 1 - v * (height - 3)).toFixed(1)}`;
  });
  return <svg width={width} height={height} aria-hidden className="block"><polyline points={pts.join(" ")} fill="none" stroke={HUE_VAR[hue]} strokeWidth={1.2} /></svg>;
}

function timeLabel(seconds: number): string {
  if (seconds === 0) return "0 s";
  if (seconds < 1) return `${(seconds * 1000).toFixed(0)} ms`;
  return `${Number(seconds.toPrecision(3))} s`;
}

/** The selected source's waveform: per channel a min/max envelope in full-scale units, on the time the read covers. */
export function WaveformPlot({ waveform, complete, compact = false }: { waveform: PreviewWaveform; complete: boolean; compact?: boolean }) {
  const [ref, width] = useMeasuredWidth<HTMLDivElement>();
  const lane = compact ? 56 : width < 560 ? 84 : 112;
  const left = 34;
  const right = 10;
  const top = 18;
  const gap = 10;
  const bottom = 26;
  const channels = waveform.envelope.length;
  const height = top + channels * lane + (channels - 1) * gap + bottom;
  const plotW = Math.max(40, width - left - right);
  const seconds = envelopeSeconds(waveform);
  const covered = seconds.covered ?? 0;
  const ticks = covered > 0 ? linearTicks(0, covered, Math.max(3, Math.floor(plotW / 90))).filter((t) => t >= 0 && t <= covered + 1e-9) : [];
  const names = channels === 2 ? ["L", "R"] : channels === 1 ? ["M"] : waveform.envelope.map((_, i) => `${i + 1}`);
  return (
    <div ref={ref} className="min-w-0">
      <svg viewBox={`0 0 ${width} ${height}`} width="100%" height={height} className="block" role="img"
        aria-label={`Waveform envelope, ${channels} ${channels === 1 ? "channel" : "channels"}, ${covered > 0 ? `${covered.toFixed(3)} s drawn` : "duration not reported"}${complete ? "" : " (the read bound)"}; minimum and maximum per column in full-scale units.`}>
        <text x={width - right} y={11} fontSize={10.5} textAnchor="end" fill="var(--color-muted)">envelope (min / max per column) · full scale ±1{complete ? "" : " · read bound only"}</text>
        {waveform.envelope.map((channel, c) => {
          const y0 = top + c * (lane + gap);
          const y = (v: number) => y0 + lane / 2 - (v * lane) / 2;
          const cols = envelopeColumns(channel, plotW / 1.5);
          const up = cols.map((col) => `${(left + col.x * plotW).toFixed(1)},${y(col.max).toFixed(1)}`);
          const down = cols.map((col) => `${(left + col.x * plotW).toFixed(1)},${y(col.min).toFixed(1)}`).reverse();
          return (
            <g key={c}>
              <rect x={left} y={y0} width={plotW} height={lane} rx={6} fill="rgba(5,8,33,0.5)" />
              <line x1={left} x2={left + plotW} y1={y(0)} y2={y(0)} stroke="var(--color-line-strong)" strokeOpacity={0.5} />
              {cols.length > 0 && <polygon points={[...up, ...down].join(" ")} fill={CHANNEL_FILL[c % CHANNEL_FILL.length]} />}
              <text x={left - 8} y={y0 + 12} fontSize={11} fontWeight={600} textAnchor="end" fill="var(--color-fg)">{names[c]}</text>
              <text x={left - 8} y={y(1) + 22} fontSize={10} textAnchor="end" fill="var(--color-muted)">+1</text>
              <text x={left - 8} y={y(-1) - 2} fontSize={10} textAnchor="end" fill="var(--color-muted)">−1</text>
            </g>
          );
        })}
        <line x1={left} x2={left + plotW} y1={height - bottom + 2} y2={height - bottom + 2} stroke="var(--color-line-strong)" />
        {ticks.map((t) => {
          const x = left + (t / covered) * plotW;
          return <g key={t}><line x1={x} x2={x} y1={height - bottom + 2} y2={height - bottom + 6} stroke="var(--color-line-strong)" /><text x={x} y={height - 8} fontSize={10.5} textAnchor="middle" fill="var(--color-muted)">{timeLabel(t)}</text></g>;
        })}
      </svg>
    </div>
  );
}

/** The 256-value byte histogram on a log count axis, of the bytes the preview read. */
export function ByteHistogram({ stats, hue = "accent", height = 150 }: { stats: PreviewByteStats; hue?: Hue; height?: number }) {
  const [ref, width] = useMeasuredWidth<HTMLDivElement>(320);
  const left = 40;
  const right = 8;
  const top = 6;
  const bottom = 22;
  const plotW = Math.max(40, width - left - right);
  const plotH = height - top - bottom;
  const max = Math.max(1, ...stats.histogram);
  const heights = histogramHeights(stats.histogram);
  const decades: number[] = [];
  for (let d = 1; d <= max * 10; d *= 10) decades.push(d);
  const yOf = (count: number) => top + plotH - (Math.log10(count + 1) / Math.log10(max + 1)) * plotH;
  const bw = plotW / 256;
  const label = (d: number) => (d >= 1e4 ? `10${["⁰", "¹", "²", "³", "⁴", "⁵", "⁶", "⁷", "⁸", "⁹"][Math.round(Math.log10(d))] ?? ""}` : d.toLocaleString("en-US"));
  return (
    <div ref={ref} className="min-w-0">
      <svg viewBox={`0 0 ${width} ${height}`} width="100%" height={height} className="block" role="img" aria-label={`Byte histogram: 256 byte values, log count axis, largest bin ${max.toLocaleString("en-US")} bytes.`}>
        {decades.filter((d) => d <= max * 1.01 || d === 1).map((d) => (
          <g key={d}><line x1={left} x2={left + plotW} y1={yOf(d)} y2={yOf(d)} stroke="var(--color-line)" strokeOpacity={0.45} /><text x={left - 5} y={yOf(d) + 3.5} fontSize={9.5} textAnchor="end" fill="var(--color-muted)">{label(d)}</text></g>
        ))}
        {heights.map((h, i) => h > 0 && <rect key={i} x={left + i * bw} y={top + plotH - h * plotH} width={Math.max(0.6, bw - 0.25)} height={h * plotH} fill={HUE_VAR[hue]} opacity={0.82} />)}
        {[0, 64, 128, 192, 255].map((b) => <text key={b} x={left + (b + 0.5) * bw} y={height - 6} fontSize={9.5} textAnchor="middle" fill="var(--color-muted)">0x{b.toString(16).padStart(2, "0")}</text>)}
      </svg>
    </div>
  );
}

/** The bounded-read sentence every preview instrument carries. */
export function SampleNote({ preview, className }: { preview: PreviewView; className?: string }) {
  const read = preview.sample.complete ? null : `Preview of the first ${(Number(preview.sample.bytesRead) / 1048576).toFixed(0)} MiB only`;
  return read ? <p className={cn("text-meta text-warm", className)}>{read}: every instrument here describes those bytes, not the whole file.</p> : null;
}
