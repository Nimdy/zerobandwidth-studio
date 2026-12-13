"use client";

import type { ReactNode } from "react";

/**
 * THE DETAIL OVERLAY'S PARTS (2026-11-12, owner: the Canvas character picture's overlay "is the one we
 * should use ... we have alot of information to show and a user would love that experience"). The picture
 * large on the left with round ‹ › on it and "n / N · ← →" under it, what it is in a column on the right.
 * The Canvas Studio's reference detail (components/cast/reference-pack.tsx) and the Lab's Quick look
 * (components/rnd/lab/take-browser/take-quick-look.tsx) draw with these, so the two read as one thing.
 */

/** The two columns: the media, and a fixed-width column of facts and actions. */
export const DETAIL_OVERLAY_COLUMNS = "lg:grid-cols-[minmax(0,1fr)_280px]";

/**
 * The same two columns with a wider column of facts, for an overlay that has more to say than a take's few lines: the
 * Canvas character card (2026-11-16, owner: "it needs to have more data"). A character's pictures are portraits, so
 * the picture is bound by the overlay's height and the extra width costs it nothing at 1920×1080.
 */
export const DETAIL_OVERLAY_COLUMNS_WIDE = "lg:grid-cols-[minmax(0,1fr)_384px]";

/** A round ‹ or › over the left or right edge of the media. */
export function DetailNavButton({ label, side, onClick, children }: { label: string; side: "left" | "right"; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={`focusable absolute ${side}-2 top-1/2 z-10 grid h-10 w-10 -translate-y-1/2 place-items-center rounded-full border border-line bg-black/75 text-xl text-fg hover:border-accent hover:text-accent`}
    >
      {children}
    </button>
  );
}

/**
 * "3 / 4 · ← →" at the foot of the media; without a known position, the keys alone. `noun` names what is
 * counted ("take 3 / 4"), where another count shares the screen (a clip's "frame 89 / 120" under it).
 */
export function DetailCounter({ index, total, noun }: { index: number | null; total: number | null; noun?: string }) {
  return (
    <span className="pointer-events-none absolute bottom-2 left-1/2 z-10 -translate-x-1/2 rounded-full border border-line bg-black/80 px-2.5 py-0.5 font-mono text-2xs text-muted">
      {index !== null && total !== null ? `${noun ? `${noun} ` : ""}${index + 1} / ${total} · ← →` : "← →"}
    </span>
  );
}
