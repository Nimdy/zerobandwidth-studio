"use client";

import { useState } from "react";
import Link from "next/link";
import { viewUrl } from "@/lib/api-client";
import { aboutClock, type AboutFrame, type AboutTake } from "@/lib/about/about-studio-data";
import { cn } from "@/lib/utils";
import { useAboutReducedMotion } from "@/components/about/use-about-motion";

/**
 * THE ABOUT PAGE'S HERO IS MADE OF THE STUDIO'S OWN WORK (owner, 2026-11-16: "make it just cutting edge ... a flex
 * page"). Behind the title, rows of film carry the studio's real stills (and board drawings) past at a tilt, each row its
 * own speed and direction; beside it a monitor plays the latest real take. A fresh install has no pictures: the film is
 * blank, numbered frames in the studio's light, and the monitor shows a signal waiting for the first take.
 *
 * Decoration only, hidden from assistive technology except the monitor's caption and its one link. The rows run on CSS
 * (app/globals.css, zb-about-marquee) and stand still under prefers-reduced-motion, where the monitor shows the take's
 * still instead of playing it.
 */

const ROWS = 4;
const PER_ROW = 9;

/* Blank film for a studio with too few pictures: the brand's light in six tones, static strings for Tailwind. */
const BLANK_TONES = [
  "from-accent/35 via-accent-soft/15",
  "from-brand-violet/40 via-brand-magenta/10",
  "from-brand-magenta/35 via-brand-violet/10",
  "from-accent-soft/40 via-accent/10",
  "from-good/25 via-accent/10",
  "from-warm/25 via-brand-magenta/10",
] as const;

type WallTile = { readonly key: string; readonly frame: AboutFrame | null; readonly number: number };

/** Rows of tiles from the studio's pictures, each row starting further along so neighbours never line up. */
export function aboutWallRows(frames: readonly AboutFrame[], rows = ROWS, perRow = PER_ROW): WallTile[][] {
  /* Fewer than six pictures read as one picture repeated: blank frames fill the pool between them. */
  const pool: (AboutFrame | null)[] = frames.length >= 6
    ? [...frames]
    : Array.from({ length: Math.max(6, frames.length * 2) }, (_, index) => (index % 2 === 0 ? frames[index / 2] ?? null : null));
  return Array.from({ length: rows }, (_, row) => Array.from({ length: perRow }, (_, column) => {
    const at = (row * 3 + column * (row % 2 === 0 ? 1 : 2)) % pool.length;
    return { key: `${row}-${column}`, frame: pool[at], number: row * perRow + column + 1 };
  }));
}

function Tile({ tile }: { tile: WallTile }) {
  return (
    <div className="relative aspect-video w-[clamp(11rem,19vw,23rem)] shrink-0 overflow-hidden rounded-md bg-bg ring-1 ring-white/10">
      {tile.frame ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={viewUrl(tile.frame.ref, { width: 640 })} alt="" decoding="async" className="h-full w-full object-cover opacity-80 saturate-125" />
      ) : (
        <div className={cn("flex h-full w-full flex-col justify-between bg-linear-to-br to-transparent p-3", BLANK_TONES[tile.number % BLANK_TONES.length])}>
          <span className="font-mono text-3xs uppercase tracking-[0.3em] text-fg/40">Frame {String(tile.number).padStart(2, "0")}</span>
          <span className="h-px w-1/3 bg-linear-to-r from-fg/30 to-transparent" />
        </div>
      )}
    </div>
  );
}

/** The wall behind the hero: rows of film running past at a tilt, under scrims that keep the title readable. */
export function AboutWall({ frames }: { frames: readonly AboutFrame[] }) {
  const rows = aboutWallRows(frames);
  return (
    <div aria-hidden="true" data-about-wall={frames.length > 0 ? "stills" : "blank"} className="pointer-events-none absolute inset-0 -z-10 overflow-hidden bg-bg">
      <div className="zb-about-aurora absolute -left-1/4 -top-1/3 h-[120%] w-[70%] rounded-full bg-radial from-accent/25 to-transparent blur-3xl" />
      <div className="zb-about-aurora absolute -bottom-1/3 -right-1/4 h-[120%] w-[70%] rounded-full bg-radial from-brand-magenta/25 to-transparent blur-3xl [animation-delay:-9s]" />
      <div className="zb-about-wall absolute -inset-x-[30%] -inset-y-[20%] flex flex-col justify-center gap-4 sm:gap-6">
        {rows.map((row, index) => (
          <div key={index} className="zb-about-sprockets bg-black/55 py-4 shadow-[0_30px_80px_-30px_rgb(0_0_0/0.9)]">
            <div
              className="zb-about-marquee flex w-max gap-3"
              data-reverse={index % 2 === 1 ? "" : undefined}
              style={{ animationDuration: `${150 + index * 35}s` }}
            >
              {[...row, ...row].map((tile, at) => <Tile key={`${tile.key}-${at}`} tile={tile} />)}
            </div>
          </div>
        ))}
      </div>
      {/* Scrims: the title reads over any picture; the wall fades into the page below. */}
      <div className="absolute inset-0 bg-linear-to-b from-bg/75 via-bg/70 to-bg xl:bg-linear-to-r xl:from-bg xl:via-bg/80 xl:to-bg/25" />
      <div className="absolute inset-x-0 bottom-0 h-56 bg-linear-to-t from-bg to-transparent" />
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_70%_40%,transparent_30%,var(--color-bg)_95%)] opacity-70" />
      <div className="zb-about-grain absolute inset-0" />
    </div>
  );
}

/** A take that plays as the monitor's picture: muted, looping, fading in over its still once it is playing. */
function PlayingTake({ take, poster }: { take: AboutTake; poster: string | null }) {
  const [playing, setPlaying] = useState(false);
  return (
    <video
      key={`${take.clip.subfolder ?? ""}/${take.clip.filename}`}
      data-about-take={take.clip.filename}
      src={viewUrl(take.clip)}
      poster={poster ?? undefined}
      muted
      loop
      playsInline
      autoPlay
      preload="auto"
      aria-hidden="true"
      ref={(element) => { if (element) { element.muted = true; void element.play?.()?.catch?.(() => {}); } }}
      onPlaying={() => setPlaying(true)}
      className={cn("absolute inset-0 h-full w-full object-cover transition-opacity duration-700", playing ? "opacity-100" : "opacity-0")}
    />
  );
}

/** A small row of signal bars, the radio's pulse. Decorative. */
export function AboutSignalBars({ count = 28, className = "" }: { count?: number; className?: string }) {
  return (
    <div aria-hidden="true" className={cn("flex h-16 items-end gap-[3px]", className)}>
      {Array.from({ length: count }, (_, index) => (
        <span
          key={index}
          className="zb-about-bar w-1.5 rounded-full bg-linear-to-t from-accent via-brand-violet to-brand-magenta"
          style={{
            height: `${30 + ((index * 37) % 70)}%`,
            animationDelay: `${-((index * 173) % 1600)}ms`,
            opacity: 0.35 + ((index * 53) % 60) / 100,
          }}
        />
      ))}
    </div>
  );
}

/**
 * THE MONITOR: the latest real take, playing (its still under reduced motion), with where it comes from and a way to
 * the piece. With no take, the latest still; with nothing at all, a signal waiting for the first take and the door.
 */
export function AboutMonitor({ take, still }: { take: AboutTake | null; still: AboutFrame | null }) {
  const reduced = useAboutReducedMotion();
  const posterRef = take?.still ?? still?.ref ?? null;
  const poster = posterRef ? viewUrl(posterRef, { width: 1280 }) : null;
  const live = !!take && !reduced;
  return (
    <figure data-about-monitor={take ? "take" : still ? "still" : "signal"} className="zb-about-glass relative min-w-0 rounded-[1.75rem] p-2.5 sm:p-3">
      <div className="relative aspect-video overflow-hidden rounded-[1.25rem] bg-black ring-1 ring-white/10">
        {poster ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={poster} alt="" className="absolute inset-0 h-full w-full object-cover" />
        ) : (
          <div aria-hidden="true" className="absolute inset-0 grid place-items-center overflow-hidden bg-bg">
            <div className="absolute inset-0 bg-radial from-brand-violet/30 via-accent/10 to-transparent" />
            {[0, 1, 2].map((ring) => (
              <span key={ring} className="zb-about-ring absolute aspect-square h-[62%] rounded-full ring-1 ring-accent/40" style={{ animationDelay: `${ring * -1.2}s` }} />
            ))}
            <AboutSignalBars count={22} className="relative h-20" />
          </div>
        )}
        {live && take && <PlayingTake take={take} poster={poster} />}
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-linear-to-t from-black/80 via-transparent to-black/30" />
        <span className="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full bg-black/55 px-2.5 py-1 text-2xs font-semibold uppercase tracking-[0.2em] text-fg ring-1 ring-inset ring-white/10 backdrop-blur-md sm:left-4 sm:top-4">
          <span aria-hidden="true" className={cn("size-1.5 rounded-full", take ? "zb-about-pulse bg-danger" : "bg-accent")} />
          {take ? "Latest take" : still ? "Latest still" : "Waiting for the first take"}
        </span>
        {take && take.seconds > 0 && (
          <span className="absolute right-3 top-3 rounded-full bg-black/55 px-2.5 py-1 font-mono text-2xs tabular-nums text-fg/90 ring-1 ring-inset ring-white/10 backdrop-blur-md sm:right-4 sm:top-4">{aboutClock(take.seconds)}</span>
        )}
      </div>
      <figcaption className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-2 pb-1 pt-3 sm:px-3">
        {take ? (
          <>
            <span className="min-w-0">
              <span className="block truncate text-base font-semibold tracking-tight text-fg">{take.projectName}</span>
              <span className="block truncate text-meta text-muted">{take.shotLabel} · rendered on this machine</span>
            </span>
            <Link href={`/projects/${take.projectId}`} className="focusable inline-flex shrink-0 items-center gap-1.5 text-sm font-semibold text-accent hover:underline">
              Open the piece <span aria-hidden="true">→</span>
            </Link>
          </>
        ) : (
          <>
            <span className="min-w-0 text-sm text-muted">{still ? "No take yet. The latest still waits for its motion." : "Your first take plays here."}</span>
            <Link href="/projects/new" className="focusable inline-flex shrink-0 items-center gap-1.5 text-sm font-semibold text-accent hover:underline">
              Start a piece <span aria-hidden="true">→</span>
            </Link>
          </>
        )}
      </figcaption>
    </figure>
  );
}
