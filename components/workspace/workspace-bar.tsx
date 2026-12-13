"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, OVERLAY, PINNED_1 } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";

/** The fold's one glyph: a chevron that points where the header goes when pressed (up folds it, down opens it). */
export function HeadToggleIcon({ fold }: { fold: boolean }) {
  return <svg aria-hidden viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
    <path d={fold ? "M4 10l4-4 4 4" : "M4 6l4 4 4-4"} />
  </svg>;
}

/**
 * THE PROJECT HEADER, FOLDED (owner, 2026-11-22: "we should be able to collapse this section anytime yeah? gives back
 * more real estate if needed"). The hero and the reel as one slim bar, pinned where the reel pins and as tall as
 * --stage-nav-h (3rem while folded), so a held column below it sits under it as it sits under the reel. It carries the
 * project's title, the seven stages (the reel's own frames, compact), the header's actions and the way back to the
 * full header. Every control in it is the workspace's own, passed in, so each keeps its owner and its one meaning.
 *
 * It is one bar on every stage: nothing in it reads the stage. It is a container, and gives room by its own width,
 * not the window's (beside a wide Director it is far narrower than the screen). Below 84rem Add shot and Project
 * settings go under More; below 72rem the stages other than the one on show their numbers; below 52rem Editor mode is
 * its glyph; below 46rem the stage on shows its number too. Every name is still said to assistive tech and on hover.
 * At 1920 wide the whole row shows beside the Director at its default width; at 1280 the stage on keeps its name. On a
 * phone it is not pinned, and its title, actions and stages take a row each.
 */
export function WorkspaceBar({ heading, stepper, mode, more, trailing, progress, onExpand, animate }: {
  /** The page's <h1>, or the rename field in its place. */
  heading: ReactNode;
  /** The compact reel. */
  stepper: ReactNode;
  /** Director | Advanced. */
  mode: ReactNode;
  /** Inline where the bar has room, else under More. */
  more: ReactNode;
  /** Editor mode and the key list: always shown. */
  trailing: ReactNode;
  /** The share of the stages done, as the reel's foot fills. */
  progress: number;
  onExpand: () => void;
  /** Fade the bar in: the artist folded the header just now, not on a restore. */
  animate: boolean;
}) {
  const [open, setOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement | null>(null);
  /* A menu opened over the stage closes on its own choice, on Esc and on a press anywhere else. */
  useEffect(() => {
    if (!open || typeof document === "undefined") return;
    const away = (event: PointerEvent) => { if (!moreRef.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", escape); };
  }, [open]);

  return <header data-workspace-bar=""
    className={cn(PINNED_1, "@container relative z-30 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5 p-1.5 shadow-[0_14px_30px_-18px_rgb(0_0_0/0.9)] md:sticky md:top-(--header-h) md:h-(--stage-nav-h) md:flex-nowrap md:py-0 md:pl-3 md:pr-1.5", animate && "zb-ws-swap-in")}>
    <div className="flex min-w-0 flex-[1_1_8rem] items-center md:max-w-[18rem] md:flex-[0_1_auto]">{heading}</div>
    <span aria-hidden className="hidden h-5 w-px shrink-0 bg-line md:block" />
    {/* The title gives way first (it truncates, whole on hover); the stages keep their row. */}
    <div className="min-w-0 max-md:order-last max-md:basis-full md:shrink-0">{stepper}</div>
    <div className="flex shrink-0 flex-wrap items-center gap-1.5 max-md:order-3 max-md:basis-full md:ml-auto md:flex-nowrap">
      {mode}
      <div ref={moreRef} className="relative flex items-center">
        <Button variant="subtle" size="sm" className="@min-[84rem]:hidden" aria-label="More project actions" aria-expanded={open} aria-controls="workspace-bar-actions" onClick={() => setOpen(value => !value)}>More <span aria-hidden>▾</span></Button>
        <div id="workspace-bar-actions" className={cn(open ? cn(OVERLAY, "absolute right-0 top-full z-40 mt-1.5 flex w-52 flex-col items-stretch gap-1 p-1.5") : "hidden", "@min-[84rem]:static @min-[84rem]:z-auto @min-[84rem]:mt-0 @min-[84rem]:flex @min-[84rem]:w-auto @min-[84rem]:flex-row @min-[84rem]:items-center @min-[84rem]:gap-1.5 @min-[84rem]:border-0 @min-[84rem]:bg-transparent @min-[84rem]:p-0 @min-[84rem]:shadow-none")}
          onClick={event => { if ((event.target as HTMLElement).closest("button")) setOpen(false); }}>
          {more}
        </div>
      </div>
      {trailing}
    </div>
    <Button variant="ghost" size="sm" data-head-toggle="" className="shrink-0 max-md:order-2" aria-label="Expand the project header" aria-expanded={false} title="Show the full project header: its picture, facts and the stage reel (H)" onClick={onExpand}>
      <HeadToggleIcon fold={false} />
    </Button>
    <span aria-hidden className="pointer-events-none absolute inset-x-3 bottom-0 h-0.5 overflow-hidden rounded-full">
      <span className="block h-full rounded-full bg-linear-to-r from-accent via-brand-violet to-brand-magenta transition-[width] duration-500" style={{ width: `${Math.round(Math.min(1, Math.max(0, progress)) * 100)}%` }} />
    </span>
  </header>;
}
