"use client";

import type { ReactNode } from "react";
import { Icon } from "@/components/ui/icon";
import { isVideoFile, mediaDeleted, pictureUrl, type ViewMediaRef } from "@/lib/telemetry/telemetry-view";
import { cn } from "@/lib/utils";

/**
 * THE TELEMETRY PAGE'S OWN PARTS (2026-11-17): a section's surface and head (an eyebrow, the question it answers, one
 * plain sentence), and the disclosure that keeps engineering detail one click away rather than deleted. The page's
 * header, charts and case files are made of these.
 */

/** A section of the page: the studio's panel, a little deeper, with the glass's top light. */
export const TELEMETRY_SECTION = "min-w-0 rounded-2xl border border-line/80 bg-panel/60 p-4 shadow-[inset_0_1px_0_rgb(255_255_255/0.04)] sm:p-6";

export function SectionHead({ id, eyebrow, title, blurb, aside }: { id: string; eyebrow: string; title: ReactNode; blurb?: ReactNode; aside?: ReactNode }) {
  return (
    <header className="flex min-w-0 flex-wrap items-end justify-between gap-x-6 gap-y-2">
      <div className="min-w-0 flex-[1_1_20rem]">
        <p className="flex items-center gap-2.5 text-meta font-semibold uppercase tracking-[0.3em] text-accent">
          <span aria-hidden className="h-px w-6 bg-linear-to-r from-accent to-transparent" />{eyebrow}
        </p>
        <h2 id={id} className="mt-1.5 text-xl font-semibold tracking-tight text-fg sm:text-2xl">{title}</h2>
        {blurb && <p className="mt-1 max-w-3xl text-sm leading-relaxed text-muted">{blurb}</p>}
      </div>
      {aside && <div className="min-w-0 text-xs text-muted">{aside}</div>}
    </header>
  );
}

/** Engineering detail behind a native disclosure, its caret turning as it opens. */
export function Disclosure({ summary, children, className, tone = "muted" }: { summary: ReactNode; children: ReactNode; className?: string; tone?: "muted" | "warm" | "danger" }) {
  const ink = tone === "warm" ? "text-warm/90 hover:text-warm" : tone === "danger" ? "text-danger/90 hover:text-danger" : "text-muted hover:text-fg";
  return (
    <details className={cn("zb-tel-disclosure min-w-0", className)}>
      <summary className={cn("focusable inline-flex cursor-pointer select-none items-center gap-1.5 rounded-md text-xs font-semibold", ink)}>
        <span aria-hidden className="zb-tel-caret inline-block">›</span>{summary}
      </summary>
      <div className="mt-3 min-w-0">{children}</div>
    </details>
  );
}

/**
 * A take's picture at thumbnail size: the still, or the video's opening frame; a film mark when the take has none.
 * Decorative: it always sits beside the take's name, so it carries no words of its own (a lazy picture still loading
 * would otherwise show its alt text in the frame). `label` names it for a tooltip.
 */
export function MediaThumb({ picture, label, className }: { picture: ViewMediaRef | null; label: string; className?: string }) {
  const url = pictureUrl(picture, 320);
  const frame = cn("aspect-video w-full rounded-md bg-bg object-cover ring-1 ring-inset ring-line", className);
  if (mediaDeleted(picture)) return <MediaUnavailable label={label} className={frame} />;
  if (!url) return <span aria-hidden className={cn("grid place-items-center text-muted/70", frame)}><Icon name="film" size={16} /></span>;
  return isVideoFile(picture?.filename)
    ? <video src={`${url}#t=0.1`} preload="metadata" muted playsInline aria-hidden title={label} className={frame} />
    : <img src={url} alt="" title={label} loading="lazy" className={frame} />;
}

/** The placeholder for a recorded picture whose file was deleted: the record stays, the media is gone. */
export function MediaUnavailable({ label, className }: { label?: string; className?: string }) {
  return (
    <span data-media-unavailable="" title={label ? `${label}: media deleted` : "Media deleted"}
      className={cn("grid place-items-center rounded-md bg-bg text-center text-3xs leading-tight text-muted/70 ring-1 ring-inset ring-line", className)}>
      media deleted
    </span>
  );
}
