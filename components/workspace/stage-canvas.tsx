"use client";

import type { ReactNode } from "react";
import { Heading } from "@/components/ui/primitives";
import { FILM_PATH } from "@/lib/director/film-next-step";
import type { ArtistStage } from "@/lib/projects/artist-workspace-stage";

/** What each planning stage is for, in the artist's words: one title and one sentence, never a procedure. */
export const STAGE_CANVAS_WORDS: Readonly<Partial<Record<ArtistStage, { readonly title: string; readonly blurb: string }>>> = Object.freeze({
  brief: { title: "What the film is", blurb: "Your story, how long it runs and what it sounds like. Every shot answers to it." },
  look: { title: "How it looks", blurb: "Whole directions for the film, side by side. Choose the one that feels like yours; nothing is chosen for you." },
  references: { title: "Who and where", blurb: "Who is in the film and where it happens. The Director writes each one for your look; you read it, accept it, and pick the pictures." },
  board: { title: "The shot list", blurb: "Every shot in order and timed. Approving the board and building its shots are your presses." },
});

/**
 * ONE PLANNING STAGE, COMPOSED (owner, 2026-11-16: "make this … thing cutting edge"). Brief, Look, References
 * and Board each open on the same frame: the step's number and name on the reel, what the stage is for in one
 * sentence, and under it the stage's own work laid out as one surface, the next step first where the Director leads.
 * Not a box: the panels inside it are the boxes, so it adds no third level. Its light is decoration and stops under
 * reduced motion.
 */
export function StageCanvas({ stage, aside, compact = false, children }: { stage: ArtistStage; aside?: ReactNode; compact?: boolean; children: ReactNode }) {
  const words = STAGE_CANVAS_WORDS[stage];
  const index = FILM_PATH.findIndex((row) => row.tab === stage);
  if (!words || index < 0) return <>{children}</>;
  return <section aria-labelledby={`stage-canvas-${stage}`} data-stage-canvas={stage} className={compact ? "relative isolate min-w-0 space-y-3" : "relative isolate min-w-0 space-y-5"}>
    <div aria-hidden className="pointer-events-none absolute -left-10 -top-16 -z-10 h-72 w-[min(42rem,90%)] overflow-hidden">
      <div className="zb-ws-glow absolute inset-0 rounded-full bg-radial from-accent/12 via-brand-violet/8 to-transparent blur-3xl" />
    </div>
    {/* Compact where the stage's own work must fit one screen (Film Look): the step, its name and its sentence on one line. */}
    {compact ? <header className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
      <p className="text-meta font-semibold uppercase tracking-[0.3em] text-accent"><span className="font-mono">{String(index + 1).padStart(2, "0")}</span> · {FILM_PATH[index].name}</p>
      <Heading as="h2" id={`stage-canvas-${stage}`}>{words.title}</Heading>
      <p className="hidden min-w-0 flex-1 truncate text-sm text-muted lg:block" title={words.blurb}>{words.blurb}</p>
      {aside}
    </header> : <header className="flex min-w-0 flex-wrap items-end justify-between gap-x-6 gap-y-2">
      <div className="min-w-0 max-w-3xl space-y-1">
        <p className="text-meta font-semibold uppercase tracking-[0.3em] text-accent"><span className="font-mono">{String(index + 1).padStart(2, "0")}</span> · {FILM_PATH[index].name}</p>
        <Heading as="h2" id={`stage-canvas-${stage}`}>{words.title}</Heading>
        <p className="text-sm leading-relaxed text-muted">{words.blurb}</p>
      </div>
      {aside}
    </header>}
    {children}
  </section>;
}
