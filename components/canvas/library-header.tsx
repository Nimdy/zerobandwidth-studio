import type { ReactNode } from "react";
import { Heading } from "@/components/ui/primitives";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";

/**
 * A CANVAS LIBRARY'S HEADER (2026-11-17, the Canvas Studio's branding pass). The tab above already names the library and
 * how many it holds, so the name is the section's heading for assistive tech only (owner, 2026-11-17: "it feels off
 * with all the spacing on top": a second title and count under the page's own read as a second header). What shows
 * is one line: the library's plain sentence, and its own tools at the right. The tools are passed in, so every
 * control stays in the library that owns it.
 */
export function CanvasLibraryHeader({ id, title, count, blurb, children }: {
  id: string;
  title: ReactNode;
  count?: number;
  blurb?: ReactNode;
  children?: ReactNode;
}) {
  const heading = <Heading as="h2" id={id} className="sr-only">{title}{count !== undefined ? ` · ${count}` : ""}</Heading>;
  if (!blurb && !children) return heading;
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
      {heading}
      {blurb && <p className="min-w-0 max-w-3xl flex-[1_1_20rem] text-sm leading-relaxed text-muted">{blurb}</p>}
      {children && <div className={cn("flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto", !blurb && "ml-auto")}>{children}</div>}
    </div>
  );
}

/** A library's search field with the studio home's glyph inside it; the field itself is the library's own. */
export function CanvasSearch({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div className={cn("relative min-w-0 flex-[1_1_12rem] sm:w-64 sm:flex-none", className)}>
      <Icon name="search" size={14} className="pointer-events-none absolute left-3 top-1/2 z-10 -translate-y-1/2 text-muted" />
      {children}
    </div>
  );
}

/** A small chip over a picture: the studio home's glass (dark ground, hairline, blur), for a type, a count or a state. */
export const CANVAS_GLASS_CHIP = "inline-flex max-w-full items-center gap-1.5 rounded-full bg-bg/70 px-2.5 py-1 text-2xs font-semibold text-fg ring-1 ring-inset ring-white/10 backdrop-blur-md";
