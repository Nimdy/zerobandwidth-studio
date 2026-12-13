"use client";
import * as React from "react";
import { cn } from "@/lib/utils";
import { PanelTitle } from "@/components/ui/primitives";

/**
 * THE DIRECTOR BRAIN'S VISUAL LANGUAGE (2026-12-01 redesign). One small kit every Brain view draws with, so the five
 * views read as one instrument rather than five debug pages.
 *
 *   - Type: running text is text-sm (14px) and never smaller than text-xs (12px); the 10px caps label (BRAIN_LABEL) only
 *     names a section or a column, it never carries a sentence. Values that are identifiers (shas, ids, modules) are mono
 *     and break anywhere, so they wrap instead of being cut.
 *   - Hierarchy comes from spacing, weight and a hairline, not from boxes: the workspace frame is the one bordered
 *     surface; inside it a section is a heading and its content, a sub-part is a left rule or a divider. Never a third
 *     nested border.
 *   - Status is a glyph AND a word AND a tone, never colour alone.
 *   - No text is clamped, ellipsised or hidden behind a hover. Long material is organised (disclosure, a scrolling pane,
 *     full-screen inspection) and always reachable; a value the capture did not keep says so where it would be.
 */

export const BRAIN_LABEL = "text-2xs font-semibold uppercase tracking-[0.08em] text-muted";
export const BRAIN_MONO = "font-mono text-xs break-all";
export type BrainKitTone = "good" | "accent" | "warm" | "danger" | "violet" | "muted";
export const BRAIN_KIT_TEXT: Readonly<Record<BrainKitTone, string>> = {
  good: "text-good", accent: "text-accent", warm: "text-warm", danger: "text-danger", violet: "text-brand-violet", muted: "text-muted",
};
const STATUS_SURFACE: Readonly<Record<BrainKitTone, string>> = {
  good: "border-good/35 bg-good/10 text-good",
  accent: "border-accent/35 bg-accent/10 text-accent",
  warm: "border-warm/35 bg-warm/10 text-warm",
  danger: "border-danger/40 bg-danger/10 text-danger",
  violet: "border-brand-violet/45 bg-brand-violet/10 text-[color-mix(in_srgb,var(--color-brand-violet)_55%,var(--color-fg))]",
  muted: "border-line bg-panel-2/60 text-muted",
};
export type BrainGlyph = "check" | "cross" | "dot" | "ring" | "dash" | "bar" | "clock" | "slash" | "question" | "arrow" | "delta" | "dots" | "lock" | "card" | "none";
const GLYPH: Readonly<Record<BrainGlyph, string>> = {
  check: "✓", cross: "✕", dot: "●", ring: "○", dash: "–", bar: "▍", clock: "◷", slash: "⊘", question: "?", arrow: "↷", delta: "Δ", dots: "⋯", lock: "⛉", card: "▭", none: "",
};

/** A status: glyph, word and tone together. `size` md for a heading's status, sm (default) inline. */
export function BrainStatus({ tone, glyph = "none", children, size = "sm", className, title, ...rest }: {
  tone: BrainKitTone; glyph?: BrainGlyph; children: React.ReactNode; size?: "sm" | "md"; className?: string; title?: string;
} & Omit<React.HTMLAttributes<HTMLSpanElement>, "title">) {
  return (
    <span title={title} className={cn("inline-flex max-w-full shrink-0 items-center gap-1.5 rounded-full border font-medium leading-tight",
      size === "md" ? "px-2.5 py-1 text-xs" : "px-2 py-0.5 text-xs", STATUS_SURFACE[tone], className)} {...rest}>
      {glyph !== "none" && <span aria-hidden className="text-2xs leading-none">{GLYPH[glyph]}</span>}
      <span className="whitespace-normal break-words">{children}</span>
    </span>
  );
}

/** A pane's or a view's title bar: the title, one line of what it is, and its actions. Not a box: a hairline below. */
export function BrainBar({ title, sub, actions, id, as = "h2", className, children }: {
  title: React.ReactNode; sub?: React.ReactNode; actions?: React.ReactNode; id?: string; as?: "h2" | "h3"; className?: string; children?: React.ReactNode;
}) {
  return (
    <div className={cn("flex flex-wrap items-start justify-between gap-x-4 gap-y-2 border-b border-line/70 px-4 py-3", className)}>
      <div className="min-w-0 flex-[1_1_14rem]">
        <PanelTitle as={as} id={id} className="text-base text-fg">{title}</PanelTitle>
        {sub && <div className="mt-0.5 text-xs leading-5 text-muted">{sub}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-1.5">{actions}</div>}
      {children && <div className="w-full">{children}</div>}
    </div>
  );
}

/** A section inside a pane: a small heading and its content, spaced, unboxed. */
export function BrainSection({ title, sub, actions, children, className, id, ...rest }: {
  title?: React.ReactNode; sub?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode; className?: string; id?: string;
} & Omit<React.HTMLAttributes<HTMLElement>, "title">) {
  return (
    <section aria-labelledby={id && title ? `${id}-title` : undefined} className={cn("min-w-0 space-y-2.5", className)} {...rest}>
      {(title || actions) && (
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          {title && <PanelTitle as="h3" id={id ? `${id}-title` : undefined} className="text-fg">{title}</PanelTitle>}
          {actions && <div className="flex flex-wrap items-center gap-1.5">{actions}</div>}
        </div>
      )}
      {sub && <p className="-mt-1.5 text-xs leading-5 text-muted">{sub}</p>}
      {children}
    </section>
  );
}

/** Facts as a two-column list: the name muted and small, the value at reading size, wrapping (identifiers break anywhere). */
export function BrainFacts({ rows, className, wide = false }: {
  rows: readonly ({ readonly k: React.ReactNode; readonly v: React.ReactNode; readonly mono?: boolean; readonly key?: string } | null | false)[];
  className?: string; wide?: boolean;
}) {
  return (
    <dl className={cn("grid gap-x-4 gap-y-2", wide ? "grid-cols-[minmax(8rem,max-content)_minmax(0,1fr)]" : "grid-cols-[minmax(6rem,max-content)_minmax(0,1fr)]", className)}>
      {rows.filter((row): row is { k: React.ReactNode; v: React.ReactNode; mono?: boolean; key?: string } => !!row).map((row, index) => (
        <React.Fragment key={row.key ?? index}>
          <dt className="pt-px text-xs text-muted">{row.k}</dt>
          <dd className={cn("min-w-0 text-sm leading-6 text-fg", row.mono ? "font-mono text-xs leading-6 break-all" : "break-words")}>{row.v}</dd>
        </React.Fragment>
      ))}
    </dl>
  );
}

/** One number with what it counts. Only for counts the records hold: never a score. */
export function BrainStat({ label, value, sub, tone, className }: { label: React.ReactNode; value: React.ReactNode; sub?: React.ReactNode; tone?: BrainKitTone; className?: string }) {
  return (
    <div className={cn("min-w-0", className)}>
      <div className={cn("text-2xl font-semibold tabular-nums leading-tight tracking-tight", tone ? BRAIN_KIT_TEXT[tone] : "text-fg")}>{value}</div>
      <div className="mt-0.5 text-xs leading-5 text-muted">{label}</div>
      {sub && <div className="mt-1 text-xs leading-5 text-muted">{sub}</div>}
    </div>
  );
}

/** A disclosure: its summary is a full sentence (never "…"), its body already in the page. */
export function BrainDisclosure({ summary, children, defaultOpen = false, className, bodyClassName, ...rest }: {
  summary: React.ReactNode; children: React.ReactNode; defaultOpen?: boolean; className?: string; bodyClassName?: string;
} & Omit<React.DetailsHTMLAttributes<HTMLDetailsElement>, "open">) {
  return (
    <details open={defaultOpen || undefined} className={cn("group/disc min-w-0", className)} {...rest}>
      <summary className="focusable flex cursor-pointer list-none items-start gap-2 rounded-md py-1 text-sm text-accent hover:text-fg [&::-webkit-details-marker]:hidden">
        <span aria-hidden className="mt-px inline-block w-3 shrink-0 text-xs transition-transform group-open/disc:rotate-90">▸</span>
        <span className="min-w-0 break-words">{summary}</span>
      </summary>
      <div className={cn("mt-1.5 pl-5", bodyClassName)}>{children}</div>
    </details>
  );
}

/** A quiet note: an empty state, a limit, a reason something is not shown. */
export function BrainNote({ tone = "muted", children, className, ...rest }: { tone?: BrainKitTone; children: React.ReactNode; className?: string } & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn("border-l-2 py-1 pl-3 text-sm leading-6", tone === "muted" ? "border-line-strong/60 text-muted" : tone === "warm" ? "border-warm/60 text-warm"
      : tone === "danger" ? "border-danger/60 text-danger" : tone === "good" ? "border-good/60 text-fg" : tone === "violet" ? "border-brand-violet/60 text-fg" : "border-accent/60 text-fg", className)} {...rest}>
      {children}
    </div>
  );
}

/** Words someone wrote, set apart by who wrote them: the artist, the server, a model. Whole, wrapped, never cut. */
export type BrainVoice = "artist" | "server" | "model" | "mixed" | "withheld";
const VOICE: Readonly<Record<BrainVoice, { readonly rule: string; readonly label: string }>> = {
  artist: { rule: "border-accent/70", label: "text-accent" },
  server: { rule: "border-warm/70", label: "text-warm" },
  model: { rule: "border-brand-violet/80", label: "text-[color-mix(in_srgb,var(--color-brand-violet)_55%,var(--color-fg))]" },
  mixed: { rule: "border-line-strong", label: "text-fg" },
  withheld: { rule: "border-line-strong/60 border-dashed", label: "text-muted" },
};
export function BrainVoiceBlock({ voice, who, meta, children, className, ...rest }: {
  voice: BrainVoice; who: React.ReactNode; meta?: React.ReactNode; children: React.ReactNode; className?: string;
} & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn("min-w-0 border-l-2 pl-3", VOICE[voice].rule, className)} {...rest}>
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className={cn("text-xs font-semibold", VOICE[voice].label)}>{who}</span>
        {meta && <span className="text-xs text-muted">{meta}</span>}
      </div>
      <div className={cn("mt-1 whitespace-pre-wrap break-words text-sm leading-6", voice === "withheld" ? "italic text-muted" : "text-fg")}>{children}</div>
    </div>
  );
}

/** A thin rule between parts of a pane. */
export const BRAIN_DIVIDE = "border-t border-line/60";
