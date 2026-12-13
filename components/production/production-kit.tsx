"use client";
import type { ReactNode } from "react";
import { PanelTitle, PILL } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";
import type { Shot } from "@/lib/projects/types";
import { shotNumberLabel } from "@/lib/projects/shot-number";

/**
 * THE PRODUCTION ROOM'S PARTS (owner, 2026-11-16: "everything else in this application feel amazing except the one
 * area that people will be making an feeling alive"). Still, Motion and Edit share one language: the picture on a
 * screen, the film as a strip of frames, every shot's state in one word, and the direction as numbered steps.
 * Presentation only: nothing here reads, writes or renders, and every word a render binds stays where it was.
 */

/** Where a shot stands in the film, in one word: the strip's chip, the screen's chip and the tally all read this. */
export type ShotProductionKey = "empty" | "still" | "clip" | "kept" | "queued" | "rendering" | "failed";
export type ProductionTone = "muted" | "warm" | "accent" | "good" | "danger";
export interface ShotProductionState { key: ShotProductionKey; label: string; tone: ProductionTone; live: boolean }

/** The shot's state from its own record. Work in flight leads, then a failure, then the furthest step it reached. */
export function shotProductionState(shot: Pick<Shot, "status" | "stage" | "keyframe" | "clip">): ShotProductionState {
  if (shot.status === "rendering") return { key: "rendering", label: shot.stage === "clip" ? "Animating" : "Drawing", tone: "accent", live: true };
  if (shot.status === "queued") return { key: "queued", label: "Queued", tone: "warm", live: true };
  if (shot.status === "failed" || shot.stage === "failed") return { key: "failed", label: "Failed", tone: "danger", live: false };
  if (shot.clip && shot.status === "approved") return { key: "kept", label: "Kept", tone: "good", live: false };
  if (shot.clip) return { key: "clip", label: "Clip", tone: "accent", live: false };
  if (shot.keyframe) return { key: "still", label: "Still", tone: "warm", live: false };
  return { key: "empty", label: "No still", tone: "muted", live: false };
}

/** How far the whole film is: stills, clips and kept takes, out of its shots. */
export function filmTally(shots: readonly Pick<Shot, "status" | "stage" | "keyframe" | "clip">[]) {
  return {
    total: shots.length,
    stills: shots.filter((shot) => shot.keyframe).length,
    clips: shots.filter((shot) => shot.clip).length,
    kept: shots.filter((shot) => shot.clip && shot.status === "approved").length,
    live: shots.filter((shot) => shot.status === "queued" || shot.status === "rendering").length,
  };
}

const CHIP_TONE: Record<ProductionTone, string> = {
  muted: "border-line text-muted",
  warm: "border-warm/40 text-warm",
  accent: "border-accent/50 text-accent",
  good: "border-good/50 text-good",
  danger: "border-danger/50 text-danger",
};
const DOT_TONE: Record<ProductionTone, string> = {
  muted: "bg-muted",
  warm: "bg-warm",
  accent: "bg-accent",
  good: "bg-good",
  danger: "bg-danger",
};

/** A pulsing dot for work happening right now. It holds still under prefers-reduced-motion. */
export function LiveDot({ tone = "accent", className }: { tone?: ProductionTone; className?: string }) {
  return <span aria-hidden className={cn("zb-prod-pulse inline-block size-1.5 shrink-0 rounded-full", DOT_TONE[tone], className)} />;
}

/** The state in one word, on a dark chip that reads over any picture. */
export function StateChip({ state, className }: { state: ShotProductionState; className?: string }) {
  return (
    <span data-production-state={state.key} className={cn("inline-flex items-center gap-1.5 rounded-full border bg-black/70 px-2 py-0.5 text-2xs font-semibold uppercase tracking-wider backdrop-blur-sm", CHIP_TONE[state.tone], className)}>
      {state.live ? <LiveDot tone={state.tone} /> : <span aria-hidden className={cn("inline-block size-1.5 rounded-full", DOT_TONE[state.tone])} />}
      {state.label}
    </span>
  );
}

/** A meter for one count of the film: a label, n of total, and a thin bar. */
export function TallyMeter({ label, value, total, tone = "accent" }: { label: string; value: number; total: number; tone?: ProductionTone }) {
  const share = total > 0 ? Math.min(1, value / total) : 0;
  return (
    <span className="inline-flex min-w-0 items-center gap-2" title={`${label}: ${value} of ${total}`}>
      <span className="text-2xs font-semibold uppercase tracking-wider text-muted">{label}</span>
      <span className="font-mono text-xs text-fg">{value}<span className="text-muted">/{total}</span></span>
      <span aria-hidden className="relative hidden h-1 w-14 overflow-hidden rounded-full bg-line sm:inline-block">
        <span className={cn("absolute inset-y-0 left-0 rounded-full", DOT_TONE[value >= total && total > 0 ? "good" : tone])} style={{ width: `${share * 100}%` }} />
      </span>
    </span>
  );
}

/** The film's counts in one line: stills, clips and kept takes of its shots, and how many are live now. */
export function FilmTallyBar({ shots, className }: { shots: readonly Pick<Shot, "status" | "stage" | "keyframe" | "clip">[]; className?: string }) {
  const tally = filmTally(shots);
  return (
    <div data-film-tally="" className={cn("flex min-w-0 flex-wrap items-center gap-x-5 gap-y-2", className)}>
      <TallyMeter label="Stills" value={tally.stills} total={tally.total} tone="warm" />
      <TallyMeter label="Clips" value={tally.clips} total={tally.total} />
      <TallyMeter label="Kept" value={tally.kept} total={tally.total} tone="good" />
      {tally.live > 0 && <span className="inline-flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-wider text-accent"><LiveDot /> {tally.live} live</span>}
    </div>
  );
}

/**
 * A NUMBERED STEP of a direction composer (what guides it, the exact instruction, review, render), on a rail. `state`
 * lights the one to do now, ticks the ones done and dims the rest; it only describes the composer's own gates.
 */
export function ProductionStep({ n, title, state, hint, aside, children, className, last = false }: {
  n: number; title: string; state: "done" | "current" | "todo"; hint?: ReactNode; aside?: ReactNode; children?: ReactNode; className?: string; last?: boolean;
}) {
  return (
    <section data-production-step={n} data-step-state={state} className={cn("relative min-w-0 pl-11", className)}>
      {!last && <span aria-hidden className="absolute bottom-0 left-4 top-9 w-px bg-linear-to-b from-line-strong/70 to-transparent" />}
      <span aria-hidden className={cn(
        "absolute left-0 top-0 grid size-8 place-items-center font-mono text-xs font-semibold",
        state === "todo" ? cn(PILL, "text-muted") : state === "done" ? "rounded-full border border-good/50 bg-good/10 text-good" : "rounded-full border border-accent/70 bg-accent/10 text-accent shadow-[0_0_22px_-6px_var(--color-accent)]",
      )}>{state === "done" ? "✓" : String(n).padStart(2, "0")}</span>
      <div className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1">
        <PanelTitle as="h3" className={state === "todo" ? "text-muted" : undefined}>{title}</PanelTitle>
        {aside}
      </div>
      {hint && <p className="text-xs leading-relaxed text-muted">{hint}</p>}
      {children && <div className="mt-3 min-w-0 space-y-3">{children}</div>}
    </section>
  );
}

/**
 * A FACT ONE PRESS AWAY: a chip that opens to its whole text. Measurements, provenance and advisories live here so
 * the picture leads, and nothing measured is lost: the full words are in the page, under the chip, every time.
 */
export function EvidenceChip({ label, tone = "muted", children, className, testId }: {
  label: ReactNode; tone?: ProductionTone; children: ReactNode; className?: string; testId?: string;
}) {
  return (
    <details data-evidence-chip="" data-testid={testId} className={cn("group/chip min-w-0 open:basis-full", className)}>
      <summary className={cn("focusable inline-flex max-w-full cursor-pointer list-none items-center gap-1.5 rounded-full border bg-black/40 px-2.5 py-1 text-meta font-medium [&::-webkit-details-marker]:hidden", CHIP_TONE[tone])}>
        <span className="truncate">{label}</span><span aria-hidden className="text-2xs transition-transform group-open/chip:rotate-180">▾</span>
      </summary>
      <div className="mt-2 border-l-2 border-line pl-3 text-xs leading-relaxed text-muted">{children}</div>
    </details>
  );
}

/* The screen's light: a glow cast by its own shadow, so it never widens the page on a phone or puts a scrollbar under a
   held column (an element bleeding past the screen did both). Green once the take is kept, cyan while one renders. */
const SCREEN_LIGHT: Record<ShotProductionKey, string> = {
  empty: "shadow-[0_30px_80px_-40px_rgb(0_0_0/0.9)]",
  still: "shadow-[0_24px_70px_-34px_var(--color-accent)]",
  clip: "shadow-[0_24px_70px_-30px_var(--color-accent)]",
  kept: "shadow-[0_24px_70px_-30px_var(--color-good)]",
  queued: "shadow-[0_24px_70px_-34px_var(--color-warm)]",
  rendering: "shadow-[0_24px_80px_-26px_var(--color-accent)]",
  failed: "shadow-[0_24px_70px_-34px_var(--color-danger)]",
};

/**
 * THE SCREEN: the picture or the take, large, on black, with the shot's number, name and state laid over its top edge.
 * The overlay never takes a click, so a player's own controls stay usable.
 */
export function ProductionScreen({ number, label, state, aspect, children, footer, className, "data-testid": testId }: {
  /** The Shot's number as every surface shows it (`shotNumber`), never its stored order key. */
  number: number; label: string; state: ShotProductionState; aspect: number; children: ReactNode; footer?: ReactNode; className?: string; "data-testid"?: string;
}) {
  return (
    <figure data-production-screen="" data-testid={testId} className={cn("relative isolate m-0 min-w-0", className)}>
      <div className={cn("relative max-h-[72vh] overflow-hidden rounded-2xl bg-black ring-1 ring-line-strong/50", SCREEN_LIGHT[state.key])} style={{ aspectRatio: `${aspect}` }}>
        {children}
        <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-2 bg-linear-to-b from-black/75 via-black/30 to-transparent px-3 pb-8 pt-2.5">
          <span className="flex min-w-0 items-center gap-2">
            <span className="rounded-md bg-black/60 px-1.5 py-0.5 font-mono text-xs font-semibold text-accent ring-1 ring-accent/40">{shotNumberLabel(number)}</span>
            <span className="truncate text-sm font-semibold tracking-tight text-fg drop-shadow">{label}</span>
          </span>
          <StateChip state={state} />
        </div>
      </div>
      {footer && <figcaption className="mt-3 min-w-0">{footer}</figcaption>}
    </figure>
  );
}

/**
 * THE STILL BESIDE WHAT IT BECAME (owner, 2026-11-19, reviewing a 36-shot Film: "we need to see the still shot that was
 * created verse what was animated"). Each shot's still and its clip, side by side on a wide screen and stacked on a
 * narrow one, both at the shot's aspect, so the motion is judged against the picture it was made from. The clip plays
 * muted on a loop with its own controls. Shown only when the shot has both. The caption says "the still", not "its
 * opening frame": a still drawn again after the clip is not the one the clip started from, and the shot does not record
 * which was; the clip's Run does.
 */
export function StillClipPair({ shot, number, clip, still, aspect, className }: {
  shot: Pick<Shot, "label" | "durationSeconds">;
  /** The Shot's number as every surface shows it (`shotNumber`). */
  number: number;
  clip: { readonly src: string; readonly runHref?: string | null };
  still: { readonly src: string; readonly runHref?: string | null };
  aspect: number;
  className?: string;
}) {
  const frame = "relative overflow-hidden rounded-xl bg-black ring-1 ring-line-strong/50";
  return (
    <div data-still-clip-pair="" className={cn("grid min-w-0 gap-3 xl:grid-cols-2", className)}>
      <figure className="m-0 min-w-0 space-y-1.5">
        <div className={frame} style={{ aspectRatio: `${aspect}` }}>
          <img src={still.src} alt={`Shot ${number} · ${shot.label}: the still`} className="absolute inset-0 h-full w-full object-contain" />
        </div>
        <figcaption className="flex items-baseline justify-between gap-2 text-meta text-muted"><span><span className="font-semibold text-fg">The still</span> · the picture it was animated from</span>
          {still.runHref && <a href={still.runHref} className="focusable text-accent">its Run</a>}</figcaption>
      </figure>
      <figure className="m-0 min-w-0 space-y-1.5">
        <div className={frame} style={{ aspectRatio: `${aspect}` }}>
          <video key={clip.src} src={clip.src} poster={still.src} controls loop muted playsInline autoPlay preload="metadata"
            aria-label={`Shot ${number} · ${shot.label}: the clip`} className="absolute inset-0 h-full w-full object-contain" />
        </div>
        <figcaption className="flex items-baseline justify-between gap-2 text-meta text-muted"><span><span className="font-semibold text-fg">The clip it became</span> · {shot.durationSeconds} s, on a loop</span>
          {clip.runHref && <a href={clip.runHref} className="focusable text-accent">its Run</a>}</figcaption>
      </figure>
    </div>
  );
}
