"use client";

import type { CSSProperties, ReactNode } from "react";
import { PANEL_1 } from "@/components/ui/primitives";
import { PlaceholderArt, type FilmPlanPictures } from "@/components/director/film-plan-board";
import { viewUrl } from "@/lib/api-client";
import { FILM_EDITOR_STATE_WORDS, type FilmEditorShot, type FilmEditorState } from "@/lib/projects/film-editor-model";
import { cn } from "@/lib/utils";

/**
 * THE WHOLE-FILM EDITOR'S SHARED PARTS: its glass surface (the shared PANEL_1 with the prototype's paint over it), its
 * icons, the state chip every picture wears (a dot and a word, never colour alone) and a slot's picture. Presentation
 * only: nothing here reads a route or writes.
 */
export const FILM_EDITOR_GLASS = cn(PANEL_1, "zb-fe-glass");

/** Each scene's colour (`--sc`): the strip's five categorical hues, none of them the playhead's cyan or motion's magenta. */
export const sceneTone = (index: number): CSSProperties => ({ "--sc": `var(--zb-ft-scene-${(index % 5) + 1})` }) as CSSProperties;

const svg = (path: ReactNode, strokeWidth = 1.8) => <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden className="size-4 shrink-0">{path}</svg>;
export const FE_ICON = {
  play: <svg viewBox="0 0 16 16" aria-hidden className="size-[18px]"><path d="M5 3.2v9.6L13 8z" fill="currentColor" /></svg>,
  pause: <svg viewBox="0 0 16 16" aria-hidden className="size-[18px]"><rect x="4" y="3" width="3" height="10" rx="1" fill="currentColor" /><rect x="9" y="3" width="3" height="10" rx="1" fill="currentColor" /></svg>,
  start: svg(<path d="M3.5 3v10M12.5 3.5v9L5.5 8z" />),
  end: svg(<path d="M12.5 3v10M3.5 3.5v9l7-4.5z" />),
  previous: svg(<path d="M3 3v10M13 4 8 8l5 4M9 4 4.5 8" />),
  next: svg(<path d="M13 3v10M3 4l5 4-5 4M7 4l4.5 4" />),
  back: svg(<path d="M10 3.5 5.5 8l4.5 4.5" />),
  forward: svg(<path d="M6 3.5 10.5 8 6 12.5" />),
  blade: svg(<><circle cx="4.5" cy="12" r="2" /><circle cx="11.5" cy="12" r="2" /><path d="M5.8 10.4 12 2M10.2 10.4 4 2" /></>),
  guides: svg(<><rect x="1.5" y="3" width="13" height="10" rx="1.5" /><path d="M6 3v10M10 3v10M1.5 6.3h13M1.5 9.7h13" /></>),
  magnet: svg(<path d="M3.5 2.5v5.5a4.5 4.5 0 0 0 9 0V2.5M3.5 5h2.5M10 5h2.5" />),
  plus: svg(<path d="M8 3v10M3 8h10" />),
  minus: svg(<path d="M3 8h10" />),
  stack: svg(<><rect x="1.5" y="5.5" width="10" height="8" rx="1.5" /><path d="M4.5 3h8a2 2 0 0 1 2 2v6" /></>),
  warn: svg(<path d="M8 2 14.5 13.5h-13z M8 6.5v3.2M8 11.8v.01" />),
  arrow: svg(<path d="M2 8h11M9.5 4.5 13 8l-3.5 3.5" />),
  close: svg(<path d="M4 4l8 8M12 4l-8 8" />),
  keys: svg(<><rect x="1.5" y="4" width="13" height="8.5" rx="2" /><path d="M4 7h.01M6.5 7h.01M9 7h.01M11.5 7h.01M5 10h6" /></>, 1.6),
  scenes: svg(<><rect x="1.5" y="4" width="13" height="8" rx="2" /><path d="M5.5 4v8M10.5 4v8" /></>, 1.6),
  music: svg(<><path d="M6 12V3l7-1.5V10" /><circle cx="4" cy="12" r="2" /><circle cx="11" cy="10" r="2" /></>),
  bridge: svg(<path d="M1.5 11.5c3-6 10-6 13 0M4 8.6v4M8 7.2v5.4M12 8.6v4" />),
  swap: svg(<path d="M2 5h9M8 2l3 3-3 3M14 11H5M8 8l-3 3 3 3" />, 1.7),
  export: svg(<path d="M8 10V2M5 5l3-3 3 3M3 10v3h10v-3" />),
  pin: svg(<path d="M6 1.8h4l-.6 4.2 2.3 2.2H4.3L6.6 6z M8 8.2v6" />),
  sound: svg(<path d="M2 6h2.5L8 3v10L4.5 10H2z M10.5 5.5a3.5 3.5 0 0 1 0 5M12.5 3.5a6.3 6.3 0 0 1 0 9" />, 1.6),
  soundOff: svg(<path d="M2 6h2.5L8 3v10L4.5 10H2z M10.5 6l4 4M14.5 6l-4 4" />, 1.6),
  listen: svg(<path d="M3 10.5V8a5 5 0 0 1 10 0v2.5 M2.5 10h2.5v4H2.5z M11 10h2.5v4H11z" />, 1.5),
};

/** THE STATE CHIP on a picture (`StateChip`'s language): a dot and a word; queued is a ring, live work pulses. */
export function FilmStateChip({ state, label, className }: { state: FilmEditorState; label?: string; className?: string }) {
  return <span data-film-state={state} className={cn("zb-fe-chip inline-flex h-[18px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-[7px] text-3xs font-bold uppercase tracking-[0.12em]", className)}>
    <i aria-hidden className="zb-fe-chip-dot size-1.5 shrink-0 rounded-full" /><span className="zb-fe-chip-word">{label ?? FILM_EDITOR_STATE_WORDS[state]}</span>
  </span>;
}

/** A slot's picture: the still or the sketch as an image (a clip shows its opening still), else the plan's placeholder art. */
export function FilmShotPicture({ shot, pictures, width = 320, className }: { shot: FilmEditorShot; pictures: FilmPlanPictures | null; width?: 320 | 480 | 640 | 960 | 1280; className?: string }) {
  const ref = shot.picture.ref;
  if (ref) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={viewUrl(ref, { width })} alt="" draggable={false} className={cn("absolute inset-0 h-full w-full object-cover", shot.picture.kind === "sketch" && "zb-fe-sketch", className)} />;
  }
  if (shot.placeholder && pictures) return <span className={cn("absolute inset-0 overflow-hidden", className)}><PlaceholderArt plan={shot.plan} place={pictures.picture(shot.placeholder)} face={pictures.face} /></span>;
  return <span className={cn("zb-fe-blank absolute inset-0 grid place-items-center text-3xs uppercase tracking-wider", className)}>Nothing drawn yet</span>;
}
