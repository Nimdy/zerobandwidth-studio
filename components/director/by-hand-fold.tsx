"use client";
import type { ReactNode } from "react";
import { PANEL_1 } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";

/**
 * THE SHOT'S OWN CONTROLS, WITHOUT THE DIRECTOR, UNDER ONE FOLD (owner, 2026-12-07, of Motion: "I do not see a by hand option").
 * While the Director leads Still or Motion, the shot's own editor (every picture, word, model, length and setting) waits
 * closed under the stage's step, so the page opens on the film and its one press. The fold says "By hand" as a mark, not as
 * grey small print, and the step's "Change it by hand" opens it. `marker` names the fold for those presses to find.
 */
export function ByHandFold({ marker, summary, children }: { marker: "data-still-hand-controls" | "data-motion-hand-controls" | "data-edit-hand-controls"; summary: string; children: ReactNode }) {
  return <details {...{ [marker]: "" }} className={cn(PANEL_1, "group px-4 py-3")}>
    <summary className="focusable flex cursor-pointer list-none items-center gap-3 text-sm [&::-webkit-details-marker]:hidden">
      <span className="shrink-0 rounded-full bg-accent/12 px-2.5 py-0.5 text-xs font-semibold text-accent ring-1 ring-accent/40">By hand</span>
      <span className="min-w-0 flex-1 text-fg/85 group-hover:text-fg">{summary}</span>
      <span aria-hidden className="shrink-0 text-lg leading-none text-muted transition group-open:rotate-90">›</span>
    </summary>
    <div className="mt-3">{children}</div>
  </details>;
}
