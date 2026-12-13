"use client";

import { Fragment, useEffect, useRef } from "react";
import { optionTone, PINNED_1 } from "@/components/ui/primitives";
import type { ArtistStage } from "@/lib/projects/artist-workspace-stage";
import { cn } from "@/lib/utils";

export interface StagePathStep {
  readonly id: ArtistStage;
  readonly label: string;
  /** Read from the Director program, as the sidebar reads it: every step here is done, or its current step is here. */
  readonly status: "done" | "next" | null;
  /** A current Film planning key on this stage is stale or cannot read its inputs. */
  readonly attention: boolean;
  readonly title?: string;
}

const Check = ({ className = "size-3.5" }: { className?: string }) => <svg viewBox="0 0 16 16" className={className} fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round"><path d="M3.5 8.5l3 3 6-7" /></svg>;

/**
 * THE REEL (owner, 2026-11-16: "make this … thing cutting edge"). The seven stages as frames of one strip of
 * film, sprocket holes along both edges (`zb-ws-reel`), joined by the line already exposed: a done frame carries a
 * check, the frame the artist is on is lit, and the Director's next frame breathes. The strip's foot fills as the
 * steps are done. It moves the workspace only; it reads the same program the Director sidebar reads and decides
 * nothing.
 *
 * Each frame's words are its stage's name alone (and "Needs attention" when a stale Film planning key is on it): its
 * number is drawn from `data-step`, and its check is a picture, so assistive tech and every caller read "Look", not
 * "02 Look". On a phone the strip scrolls sideways under its edge fade and keeps the current frame in view; from md
 * every frame fits and the strip pins under the app header at a fixed height (--stage-nav-h), so held media sits
 * below it. It is the same reel on every stage, Edit included (owner, 2026-11-22: "it should all match"); the flat
 * dotted row Edit used to have is gone.
 *
 * FOLDED (owner, 2026-11-22: "we should be able to collapse this section anytime yeah? gives back more real estate"):
 * `compact` is the same seven frames, the same words, checks, lit frame and presses, drawn as one short row inside the
 * workspace's slim bar (components/workspace/workspace-bar.tsx). It is the artist's one choice, the same on every
 * stage; no stage draws it on its own. The bar is a container: a frame's name shows where the bar has room for it (the
 * frame the artist is on first), and is said to assistive tech where it does not.
 */
export function StagePath({ steps, stage, onOpen, compact = false, className }: {
  steps: readonly StagePathStep[];
  stage: ArtistStage;
  onOpen: (stage: ArtistStage) => void;
  /** The folded header's one-row form, inside the workspace bar. */
  compact?: boolean;
  className?: string;
}) {
  const navRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const nav = navRef.current;
    if (!nav || nav.scrollWidth <= nav.clientWidth) return;
    const current = nav.querySelector<HTMLElement>('[aria-current="step"]');
    if (current) nav.scrollTo({ left: current.offsetLeft - (nav.clientWidth - current.offsetWidth) / 2, behavior: "smooth" });
  }, [stage]);
  const done = steps.filter((step) => step.status === "done").length;

  if (compact) return <nav ref={navRef} aria-label="Production stages" data-done={done} data-compact=""
    className={cn("flex min-w-0 items-center py-1 max-md:scroll-fade-x", className)}>
    {steps.map((step, index) => {
      const on = stage === step.id;
      const tone = on ? optionTone(true) : step.status === "next" ? "text-accent hover:bg-panel-2/60" : optionTone(false);
      const node = on ? "border-accent bg-accent text-bg"
        : step.status === "done" ? "border-good/50 bg-good/15 text-good"
          : step.status === "next" ? "zb-ws-breathe border-accent text-accent"
            : "border-line-strong/60 text-muted";
      return <Fragment key={step.id}>
        {index > 0 && <span aria-hidden className={cn("h-px w-1 shrink-0 @min-[52rem]:w-2", steps[index - 1].status === "done" ? "bg-good/60" : "bg-line-strong/50")} />}
        <button type="button" aria-current={on ? "step" : undefined} data-status={step.status ?? undefined} title={step.title ? `${step.label} · ${step.title}` : step.label} onClick={() => onOpen(step.id)}
          className={cn("focusable relative flex h-8 shrink-0 items-center gap-1.5 rounded-md px-1 text-xs font-medium transition-colors @min-[52rem]:px-1.5", tone, on && "ring-1 ring-accent/50")}>
          <span className={cn("whitespace-nowrap", on ? "sr-only max-md:not-sr-only @min-[46rem]:not-sr-only" : "sr-only @min-[72rem]:not-sr-only")}>{step.label}</span>
          {step.attention && <><span className="sr-only">Needs attention</span><span aria-hidden className="absolute right-0 top-0.5 size-2 rounded-full bg-warm ring-2 ring-panel" /></>}
          <span aria-hidden data-step={String(index + 1).padStart(2, "0")}
            className={cn("order-first grid size-5 shrink-0 place-items-center rounded-full border font-mono text-2xs font-semibold", node, step.status !== "done" && "before:content-[attr(data-step)]")}>
            {step.status === "done" && <Check className="size-3" />}
          </span>
        </button>
      </Fragment>;
    })}
  </nav>;

  return <nav ref={navRef} aria-label="Production stages" data-done={done}
    className={cn(PINNED_1, "zb-ws-reel relative max-md:scroll-fade-x flex snap-x snap-mandatory items-center px-2 py-4 shadow-[0_14px_30px_-18px_rgb(0_0_0/0.9)] md:sticky md:top-(--header-h) md:z-30 md:h-(--stage-nav-h) md:snap-none md:py-0", className)}>
    {steps.map((step, index) => {
      const on = stage === step.id;
      const tone = on ? optionTone(true) : step.status === "next" ? "text-accent hover:bg-panel-2/60" : optionTone(false);
      const node = on ? "border-accent bg-accent text-bg"
        : step.status === "done" ? "border-good/50 bg-good/15 text-good"
          : step.status === "next" ? "zb-ws-breathe border-accent text-accent"
            : "border-line-strong/60 text-muted";
      return <Fragment key={step.id}>
        {index > 0 && <span aria-hidden className={cn("h-px w-2 shrink-0 md:w-3 xl:w-5", steps[index - 1].status === "done" ? "bg-linear-to-r from-good/70 to-accent/50" : "bg-line-strong/50")} />}
        <button type="button" aria-current={on ? "step" : undefined} data-status={step.status ?? undefined} title={step.title} onClick={() => onOpen(step.id)}
          className={cn("focusable relative flex w-[5.75rem] shrink-0 snap-center flex-col items-center justify-center gap-1 rounded-lg px-1.5 py-1.5 text-xs font-medium transition-colors md:w-auto md:min-w-0 md:flex-1 md:shrink md:flex-row md:gap-2 2xl:text-sm",
            tone, on && "ring-1 ring-accent/50 shadow-[0_0_28px_-10px_var(--color-accent)]")}>
          <span className="max-w-full truncate">{step.label}</span>
          {step.attention && <span className="absolute -top-2 right-1 rounded-full bg-warm px-1.5 text-3xs font-semibold uppercase tracking-wide text-bg">Needs attention</span>}
          <span aria-hidden data-step={String(index + 1).padStart(2, "0")}
            className={cn("order-first grid size-6 shrink-0 place-items-center rounded-full border font-mono text-2xs font-semibold", node, step.status !== "done" && "before:content-[attr(data-step)]")}>
            {step.status === "done" && <Check />}
          </span>
        </button>
      </Fragment>;
    })}
    <span aria-hidden className="pointer-events-none absolute inset-x-3 bottom-0 h-0.5 overflow-hidden rounded-full">
      <span className="block h-full rounded-full bg-linear-to-r from-accent via-brand-violet to-brand-magenta transition-[width] duration-500" style={{ width: `${Math.round((done / Math.max(1, steps.length)) * 100)}%` }} />
    </span>
  </nav>;
}
