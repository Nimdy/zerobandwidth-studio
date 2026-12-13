"use client";

import { useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { Button, Heading, PANEL_1, PanelTitle, SectionLabel } from "@/components/ui/primitives";
import { Modal } from "@/components/ui/overlay";
import { Icon } from "@/components/ui/icon";
import { viewUrl } from "@/lib/api-client";
import type { ComfyRef } from "@/lib/projects/types";
import { ARTIST_STAGES } from "@/lib/projects/artist-workspace-stage";
import { FILM_PATH } from "@/lib/director/film-next-step";
import {
  HOME_CARD_POSTER_WIDTH,
  HOME_FRAME_WIDTH,
  HOME_HERO_POSTER_WIDTH,
  editedAgo,
  formatClock,
  homeStats,
  type HomeStat,
  type HomeStep,
  type ProjectHomeView,
} from "@/lib/projects/home/project-home";
import { cn } from "@/lib/utils";

/**
 * THE STUDIO HOME'S PIECES (owner, 2026-11-16: "make this … thing cutting edge... the one area that people will
 * be making an feeling alive"). A piece reads as a film in progress: its latest take plays as a living poster, its
 * shots run along a filmstrip, and the seven steps show where it is and what comes next. Every number is read from the
 * project (lib/projects/home/project-home.ts); nothing here fetches or writes.
 *
 * ONE LINK PER PIECE, AND NO CONTROL INSIDE IT (the audit's #13, 2026-09-26). The Continue link is stretched over its
 * card (an ::after covering the card), so the whole card opens the piece while Delete and Play final cut sit beside it
 * in the markup, raised above the stretch, never nested in it.
 *
 * Motion is CSS (app/globals.css, zb-home-*) and the living posters are muted loops; under prefers-reduced-motion the
 * drift, the pulse and the Ken Burns stop and no take plays by itself.
 */

/** The About page's primary call to action, shared by the home's New project and Continue. */
export const HOME_CTA = "focusable inline-flex items-center justify-center gap-2 rounded-full bg-accent px-5 py-2.5 text-sm font-semibold text-bg shadow-[0_10px_40px_-12px_var(--color-accent)] transition hover:brightness-110";

const GLASS_CHIP = "inline-flex items-center gap-1.5 rounded-full bg-bg/65 px-2.5 py-1 text-2xs font-semibold text-fg ring-1 ring-inset ring-white/10 backdrop-blur-md";

/* Six palettes for a piece with no pictures yet, chosen by its id so it keeps its colour. Static strings for Tailwind. */
const POSTER_TONES: readonly (readonly [string, string])[] = [
  ["from-accent/50", "from-brand-violet/45"],
  ["from-brand-magenta/45", "from-accent-soft/45"],
  ["from-warm/40", "from-brand-magenta/40"],
  ["from-good/35", "from-accent-soft/45"],
  ["from-brand-violet/50", "from-accent/35"],
  ["from-accent-soft/50", "from-warm/35"],
];

const subscribeMotion = (notify: () => void) => {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => {};
  const query = window.matchMedia("(prefers-reduced-motion: reduce)");
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
};
const motionReduced = () => typeof window === "undefined" || typeof window.matchMedia !== "function" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** True when the viewer asked for less motion, and on the server, so nothing autoplays before the browser has said. */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribeMotion, motionReduced, () => true);
}

function KindGlyph({ view, size = 13 }: { view: Pick<ProjectHomeView, "kind">; size?: number }) {
  return <Icon name={view.kind === "film" ? "film" : "music"} size={size} className="shrink-0" />;
}

/**
 * A TAKE THAT PLAYS AS THE POSTER: muted, looping, fading in over the still once it is actually playing. Mounted only
 * while it should play, so a card that is not hovered never downloads its clip.
 */
function LivingTake({ take }: { take: ComfyRef }) {
  const [playing, setPlaying] = useState(false);
  return (
    <video
      key={`${take.subfolder ?? ""}/${take.filename}`}
      data-living-take={take.filename}
      src={viewUrl(take)}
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

/** A piece with no pictures yet: its kind, its title and its logline as a poster, never a paragraph of its story. */
function TypographicPoster({ view, variant }: { view: ProjectHomeView; variant: "card" | "hero" }) {
  const [first, second] = POSTER_TONES[view.tone % POSTER_TONES.length];
  const initial = view.name.trim().charAt(0).toUpperCase() || "·";
  return (
    <div data-typographic-poster className="absolute inset-0 overflow-hidden bg-bg">
      <div aria-hidden="true" className={cn("zb-home-drift absolute -left-1/4 -top-1/3 h-[130%] w-[75%] rounded-full bg-radial to-transparent blur-2xl", first)} />
      <div aria-hidden="true" className={cn("zb-home-drift absolute -bottom-1/3 -right-1/4 h-[130%] w-[70%] rounded-full bg-radial to-transparent blur-2xl [animation-delay:-7s]", second)} />
      <div aria-hidden="true" className="absolute inset-0 bg-[linear-gradient(to_right,var(--color-line)_1px,transparent_1px),linear-gradient(to_bottom,var(--color-line)_1px,transparent_1px)] [background-size:32px_32px] opacity-25 [mask-image:radial-gradient(ellipse_at_center,black_15%,transparent_75%)]" />
      <span aria-hidden="true" className={cn("pointer-events-none absolute select-none font-semibold leading-none tracking-tighter text-fg/[0.06]", variant === "hero" ? "-bottom-[0.2em] right-[0.02em] text-[16rem] sm:text-[22rem]" : "-bottom-[0.2em] right-[0.02em] text-[10rem] sm:text-[12rem]")}>{initial}</span>
      {variant === "hero" ? (
        <div className="relative flex h-full flex-col justify-end gap-3 p-6 sm:p-9">
          <p className="flex items-center gap-2 text-2xs font-semibold uppercase tracking-[0.32em] text-accent"><KindGlyph view={view} size={12} /> {view.kindLabel} · no pictures yet</p>
          <p className="line-clamp-3 max-w-[28ch] text-2xl font-semibold leading-snug tracking-tight text-fg sm:text-3xl">
            {view.logline ? <>&ldquo;{view.logline}&rdquo;</> : "A blank page. The first frame appears here once a still is rendered."}
          </p>
        </div>
      ) : (
        <div className="relative flex h-full flex-col justify-end gap-1.5 p-5">
          <p className="text-2xs font-semibold uppercase tracking-[0.32em] text-accent">{view.kindLabel}</p>
          <p aria-hidden="true" className="line-clamp-2 text-2xl font-semibold leading-[1.05] tracking-tight text-fg">{view.name}</p>
          <p data-logline className="line-clamp-2 max-w-[44ch] text-sm leading-snug text-fg/75">{view.logline ?? "Not written yet."}</p>
        </div>
      )}
    </div>
  );
}

function PosterImage({ view, width, motion }: { view: ProjectHomeView; width: 960 | 1280; motion: "kenburns" | "hover" | null }) {
  if (!view.poster) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      data-poster={view.poster.source}
      src={viewUrl(view.poster.ref, { width })}
      alt={view.poster.alt}
      decoding="async"
      className={cn(
        "absolute inset-0 h-full w-full object-cover",
        view.poster.source === "board" ? "bg-panel-2" : null,
        motion === "kenburns" ? "zb-home-kenburns" : motion === "hover" ? "transition-transform duration-[1400ms] ease-out group-hover/card:scale-[1.05]" : null,
      )}
    />
  );
}

/** The shots along a strip of film: a frame per shot (or per board panel), numbered where nothing is drawn yet. */
function Filmstrip({ view, slots, max, blank = false }: { view: ProjectHomeView; slots: number; max: number; blank?: boolean }) {
  const { items, source } = view.frames;
  /* Every frame is one slot wide, so a two-shot piece shows two small frames rather than two giant ones and every
     card's strip is the same height. With nothing to show, a card keeps a strip of blank film (`blank`). */
  const count = Math.max(slots, Math.min(items.length, max));
  const width = { width: `calc((100% - ${(count - 1) * 4}px) / ${count})` };
  if (items.length === 0) {
    if (!blank) return null;
    return (
      <div className="zb-home-sprockets relative bg-bg/80 px-2 py-2.5">
        <div aria-hidden="true" className="flex gap-1">
          {Array.from({ length: count }, (_, index) => <span key={index} style={width} className="block aspect-video flex-none rounded-[3px] bg-panel-2/30 ring-1 ring-inset ring-line/60" />)}
        </div>
        <p className="absolute inset-0 grid place-items-center text-2xs font-semibold uppercase tracking-[0.25em] text-muted/80">No shots yet</p>
      </div>
    );
  }
  const overflow = items.length > max;
  const shown = overflow ? items.slice(0, max - 1) : items;
  const extra = items.length - shown.length;
  const done = items.filter((frame) => frame.ref).length;
  return (
    <div className="zb-home-sprockets bg-bg/80 px-2 py-2.5">
      <ol aria-label={source === "board" ? `Board: ${done} of ${items.length} panels drawn` : `Shots: ${done} of ${items.length} with a still`} className="flex gap-1">
        {shown.map((frame) => (
          <li key={frame.id} data-frame={frame.id} title={`${frame.number}. ${frame.label}`} style={width} className={cn("relative aspect-video flex-none overflow-hidden rounded-[3px] ring-1 ring-inset", frame.ref ? "ring-white/10" : "bg-panel-2/50 ring-line")}>
            {frame.ref ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={viewUrl(frame.ref, { width: HOME_FRAME_WIDTH as 320 })} alt={frame.alt} loading="lazy" decoding="async" className="h-full w-full object-cover" />
            ) : (
              <span aria-hidden="true" className="grid h-full place-items-center font-mono text-3xs text-muted/70">{frame.number}</span>
            )}
            {frame.moving && <span aria-hidden="true" title="Has a clip" className="absolute bottom-0.5 right-0.5 size-1.5 rounded-full bg-good shadow-[0_0_6px_var(--color-good)]" />}
            {frame.stale && <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-0.5 bg-warm" />}
          </li>
        ))}
        {extra > 0 && <li aria-label={`${extra} more`} style={width} className="grid aspect-video flex-none place-items-center rounded-[3px] bg-panel-2/50 font-mono text-3xs text-muted ring-1 ring-inset ring-line">+{extra}</li>}
      </ol>
    </div>
  );
}

/** The seven steps, as a path with the piece's place on it. */
/**
 * THE SEVEN STEPS AS A PATH (owner, 2026-11-19: "the line crosses into and overlaps areas it shouldn't"). Each step
 * draws the thread from the step before it, and that thread used to run centre to centre: drawn after the previous
 * dot, it struck through every tick and through the current step's number. It now stops short of both dots, so it
 * never meets a dot whatever paints first; the dots also sit above it in the path's own stacking context (isolate),
 * which keeps the path from layering over anything outside it.
 */
export function StepPath({ steps, label = "Where it is on the seven steps" }: { steps: readonly HomeStep[]; label?: string }) {
  return (
    <ol aria-label={label} className="isolate grid grid-cols-7">
      {steps.map((step, index) => {
        const done = step.state === "done";
        const current = step.state === "current";
        return (
          <li key={step.tab} data-step={step.tab} data-step-state={step.state} aria-current={current ? "step" : undefined} title={`${step.label} · ${step.plain}`} className="relative flex min-w-0 flex-col items-center gap-2.5 text-center">
            {index > 0 && <span aria-hidden="true" data-step-thread="" className={cn(
              "absolute top-3.5 h-0.5 -translate-y-1/2 rounded-full left-[calc(-50%+1.25rem)] right-[calc(50%+1.25rem)] sm:top-4 sm:left-[calc(-50%+1.375rem)] sm:right-[calc(50%+1.375rem)]",
              done ? "bg-linear-to-r from-accent to-brand-violet" : current ? "bg-linear-to-r from-brand-violet to-accent" : "bg-line-strong/60",
            )} />}
            <span aria-hidden="true" className={cn(
              "relative z-10 grid size-7 place-items-center rounded-full font-mono text-xs font-semibold sm:size-8",
              done ? "bg-accent text-bg" : current ? "zb-home-pulse bg-bg text-accent ring-2 ring-accent" : "bg-bg text-muted ring-1 ring-line-strong",
            )}>{done
              ? <svg viewBox="0 0 16 16" className="size-3.5 sm:size-4" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M3.5 8.5l3 3 6-7" /></svg>
              : index + 1}</span>
            <span className={cn("w-full truncate text-xs 2xl:text-sm", current ? "font-semibold text-accent" : done ? "font-medium text-fg/85 max-sm:sr-only" : "text-muted max-sm:sr-only")}>
              {step.label}<span className="sr-only">{done ? ", done" : current ? ", next" : ""}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** The seven steps as one thin bar, for a card. */
function StepMeter({ steps }: { steps: readonly HomeStep[] }) {
  return (
    <div aria-hidden="true" className="flex gap-1">
      {steps.map((step) => (
        <span key={step.tab} data-step={step.tab} data-step-state={step.state} title={`${step.label}${step.state === "done" ? " · done" : step.state === "current" ? " · next" : ""}`} className={cn(
          "h-1.5 flex-1 rounded-full",
          step.state === "done" ? "bg-linear-to-r from-accent to-brand-violet" : step.state === "current" ? "zb-home-shimmer bg-accent/45" : "bg-line",
        )} />
      ))}
    </div>
  );
}

function Stats({ stats, className }: { stats: readonly HomeStat[]; className?: string }) {
  return (
    <dl className={cn("grid gap-3", stats.length === 4 ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-3", className)}>
      {stats.map((stat) => (
        <div key={stat.label} data-stat={stat.label} className="min-w-0">
          <dt className="text-2xs font-semibold uppercase tracking-wider text-muted">{stat.label}</dt>
          <dd className="mt-0.5 truncate font-mono text-sm tabular-nums text-fg">
            {stat.value}{stat.of !== undefined && <span className="text-muted"> / {stat.of}</span>}
          </dd>
          {stat.fraction !== undefined && (
            <div aria-hidden="true" className="mt-1.5 h-1 overflow-hidden rounded-full bg-line/70">
              <div className="h-full rounded-full bg-linear-to-r from-accent to-brand-violet" style={{ width: `${Math.round(stat.fraction * 100)}%` }} />
            </div>
          )}
        </div>
      ))}
    </dl>
  );
}

/** Watch the exported cut: beside the piece's link, never inside it. */
function PlayCutButton({ view, onPlay, className }: { view: ProjectHomeView; onPlay: () => void; className?: string }) {
  if (!view.finalCut) return null;
  return (
    <button type="button" data-play-final-cut={view.id} aria-label={`Play the final cut of ${view.name}`} onClick={onPlay} className={cn("focusable z-10 transition hover:brightness-110", className)}>
      <span aria-hidden="true" className="grid size-6 place-items-center rounded-full bg-accent text-bg shadow-[0_0_18px_-2px_var(--color-accent)]">
        <svg viewBox="0 0 12 12" className="ml-0.5 size-2.5" fill="currentColor"><path d="M2 1.2v9.6L10.4 6z" /></svg>
      </span>
      <span>{view.finalCut.complete ? "Watch the finished film" : view.finalCut.kept ? "Watch the kept cut" : "Final cut ready"}</span>
    </button>
  );
}

/** Delete opens the typed-name confirmation; it is the link's neighbour, named for its piece. */
function DeleteButton({ view, onDelete, className, children }: { view: ProjectHomeView; onDelete: () => void; className?: string; children: React.ReactNode }) {
  return (
    <button type="button" aria-label={`Delete ${view.name}`} title={`Delete ${view.name}`} onClick={onDelete} className={cn("focusable z-10 transition-colors hover:text-danger", className)}>
      {children}
    </button>
  );
}

function ContinueLink({ view, className }: { view: ProjectHomeView; className: string }) {
  /* Stretched over its card by ::after, so the whole card opens the piece through this one link. */
  return (
    <Link href={view.href} data-continue={view.id} className={cn("after:absolute after:inset-0 after:z-0 after:content-['']", className)}>
      {view.cta} <span aria-hidden="true" className="transition-transform group-hover/card:translate-x-1 group-hover/hero:translate-x-1">→</span>
      <span className="sr-only">: {view.name}</span>
    </Link>
  );
}

/**
 * CONTINUE WHERE YOU LEFT OFF: the most recently edited piece, large. Its latest take plays as the poster (its latest
 * still, drifting, when there is no take or the viewer asked for less motion), lit from behind by its own picture.
 */
export function ContinueHero({ view, onPlay, onDelete }: { view: ProjectHomeView; onPlay: () => void; onDelete: () => void }) {
  const reduced = useReducedMotion();
  const living = !!view.take && !reduced;
  const stats: HomeStat[] = [{ label: "Shots", value: String(view.counts.shots) }, ...homeStats(view)];
  return (
    <section data-project-card={view.id} data-hero aria-labelledby={`hero-${view.id}`} className={cn(PANEL_1, "zb-home-rise group/hero relative isolate overflow-hidden has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-accent/70")}>
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
        {view.poster && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={viewUrl(view.poster.ref, { width: HOME_FRAME_WIDTH as 320 })} alt="" className="absolute inset-0 h-full w-full scale-125 object-cover opacity-40 blur-3xl saturate-150" />
        )}
        <div className="zb-home-drift absolute -left-1/4 -top-1/2 h-[140%] w-[70%] rounded-full bg-radial from-accent/30 to-transparent blur-3xl" />
        <div className="zb-home-drift absolute -bottom-1/2 -right-1/4 h-[140%] w-[70%] rounded-full bg-radial from-brand-magenta/25 to-transparent blur-3xl [animation-delay:-9s]" />
        <div className="absolute inset-0 bg-linear-to-b from-bg/20 via-bg/55 to-bg/85 lg:bg-linear-to-r" />
        <div className="absolute inset-0 bg-[linear-gradient(to_right,var(--color-line)_1px,transparent_1px),linear-gradient(to_bottom,var(--color-line)_1px,transparent_1px)] [background-size:48px_48px] opacity-20 [mask-image:radial-gradient(ellipse_at_70%_40%,black_5%,transparent_70%)]" />
      </div>

      <div className="grid gap-5 p-3 sm:p-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] lg:gap-10 lg:p-5">
        <div className="min-w-0 space-y-2">
          <div className="relative aspect-video overflow-hidden rounded-xl bg-bg shadow-[0_40px_90px_-40px_rgb(0_0_0/0.95)] ring-1 ring-white/10">
            {view.poster ? <PosterImage view={view} width={HOME_HERO_POSTER_WIDTH} motion={reduced ? null : "kenburns"} /> : !living && <TypographicPoster view={view} variant="hero" />}
            {living && view.take && <LivingTake take={view.take} />}
            {(view.poster || living) && <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-1/3 bg-linear-to-t from-bg/80 to-transparent" />}
            <div className="absolute left-3 top-3 flex flex-wrap gap-1.5 sm:left-4 sm:top-4">
              <span className={GLASS_CHIP}><KindGlyph view={view} size={12} /> {view.kindLabel}</span>
              {living && <span className={GLASS_CHIP}><span aria-hidden="true" className="zb-home-pulse size-1.5 rounded-full bg-danger" /> Latest take</span>}
              {view.poster?.stale && <span className={cn(GLASS_CHIP, "text-warm")}>Needs redraw</span>}
            </div>
            {view.frames.source === "board" && <span className={cn(GLASS_CHIP, "absolute bottom-3 right-3 sm:bottom-4 sm:right-4")}>Board · {view.counts.panels} {view.counts.panels === 1 ? "panel" : "panels"}</span>}
            {view.frames.source === "shots" && view.runtime.seconds > 0 && <span className={cn(GLASS_CHIP, "absolute bottom-3 right-3 font-mono tabular-nums sm:bottom-4 sm:right-4")}>{formatClock(view.runtime.seconds)}</span>}
            <PlayCutButton view={view} onPlay={onPlay} className={cn(GLASS_CHIP, "absolute bottom-3 left-3 py-1 pl-1 pr-3 text-xs sm:bottom-4 sm:left-4")} />
          </div>
          <div className="overflow-hidden rounded-lg"><Filmstrip view={view} slots={6} max={12} /></div>
        </div>

        <div className="flex min-w-0 flex-col justify-between gap-6 px-1 pb-2 sm:px-2 lg:py-3 lg:pr-4">
          <div className="min-w-0">
          <p className="flex items-center gap-2 text-meta font-semibold uppercase tracking-[0.3em] text-accent">
            <span aria-hidden="true" className="zb-home-pulse size-1.5 rounded-full bg-accent" />
            Continue where you left off
          </p>
          <div className="mt-4 min-w-0">
            <h2 id={`hero-${view.id}`} className="text-balance break-words text-3xl font-semibold leading-[1.05] tracking-tight sm:text-5xl">{view.name}</h2>
            <p className="mt-3 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
              <KindGlyph view={view} /> <span>{view.kindLabel}</span>
              {view.subtitle && <><span aria-hidden="true">·</span><span data-project-subtitle className="min-w-0 truncate">{view.subtitle}</span></>}
              <span aria-hidden="true">·</span>
              <span suppressHydrationWarning><span className="font-mono tabular-nums">{view.aspect}</span> · {editedAgo(view.updatedAt)}</span>
            </p>
            {view.logline && view.poster && <p data-logline className="mt-3 line-clamp-2 max-w-xl text-base leading-relaxed text-fg/80">{view.logline}</p>}
          </div>
          </div>

          <div className="space-y-5">
          <StepPath steps={view.steps} />

          <div className="border-l-2 border-accent/70 pl-4">
            <SectionLabel>Step {view.stepNumber} of {view.steps.length} · {view.stepName}</SectionLabel>
            <p className="mt-1 text-lg font-semibold tracking-tight text-fg">{view.nextLabel}</p>
            <p className="mt-0.5 text-sm leading-relaxed text-muted">{view.nextWords}</p>
          </div>
          </div>

          <div className="space-y-6">
          <Stats stats={stats} />

          <div className="flex flex-wrap items-center gap-3">
            <ContinueLink view={view} className={cn(HOME_CTA, "px-6 py-3 outline-none")} />
            <DeleteButton view={view} onDelete={onDelete} className="relative ml-auto inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-xs text-muted">
              <Icon name="trash" size={13} /> Delete
            </DeleteButton>
          </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/**
 * A PIECE IN THE LIBRARY: its poster (the latest take plays over it while it is hovered or focused), its filmstrip,
 * where it is on the seven steps and how much of it exists.
 */
export function ProjectCard({ view, index, onPlay, onDelete }: { view: ProjectHomeView; index: number; onPlay: () => void; onDelete: () => void }) {
  const reduced = useReducedMotion();
  const [hovered, setHovered] = useState(false);
  const living = hovered && !!view.take && !reduced;
  return (
    <li data-project-card={view.id} style={{ animationDelay: `${Math.min(index, 8) * 70}ms` }} className="zb-home-rise group/card relative min-w-0 transition-transform duration-300 hover:-translate-y-1 motion-reduce:hover:translate-y-0"
      onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)} onFocus={() => setHovered(true)} onBlur={() => setHovered(false)}>
      <article className={cn(PANEL_1, "relative flex h-full flex-col overflow-hidden transition duration-300 group-hover/card:border-accent/50 group-hover/card:shadow-[0_30px_60px_-36px_var(--color-accent)] has-[a:focus-visible]:border-accent has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-accent/60")}>
        <div className="relative aspect-video overflow-hidden bg-bg">
          {view.poster ? <PosterImage view={view} width={HOME_CARD_POSTER_WIDTH} motion={reduced ? null : "hover"} /> : !living && <TypographicPoster view={view} variant="card" />}
          {living && view.take && <LivingTake take={view.take} />}
          {(view.poster || living) && <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 bg-linear-to-t from-bg/85 to-transparent" />}
          <div className="absolute left-3 top-3 flex flex-wrap gap-1.5">
            <span className={GLASS_CHIP}><KindGlyph view={view} size={12} /> {view.kindLabel}</span>
            {view.poster?.stale && <span className={cn(GLASS_CHIP, "text-warm")}>Needs redraw</span>}
          </div>
          {view.frames.source === "board" && <span className={cn(GLASS_CHIP, "absolute bottom-3 right-3")}>Board · {view.counts.panels} {view.counts.panels === 1 ? "panel" : "panels"}</span>}
          {view.frames.source === "shots" && view.runtime.seconds > 0 && <span className={cn(GLASS_CHIP, "absolute bottom-3 right-3 font-mono tabular-nums")}>{formatClock(view.runtime.seconds)}</span>}
          <PlayCutButton view={view} onPlay={onPlay} className={cn(GLASS_CHIP, "absolute bottom-3 left-3 py-1 pl-1 pr-3")} />
          <DeleteButton view={view} onDelete={onDelete} className="absolute right-2.5 top-2.5 grid size-8 place-items-center rounded-full bg-bg/65 text-fg/80 ring-1 ring-inset ring-white/10 backdrop-blur-md [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/card:opacity-100 [@media(hover:hover)]:group-focus-within/card:opacity-100">
            <Icon name="trash" size={14} />
          </DeleteButton>
        </div>
        <Filmstrip view={view} slots={8} max={8} blank />

        <div className="flex flex-1 flex-col gap-4 p-4">
          <div className="min-w-0">
            <Heading as="h3" className="truncate">{view.name}</Heading>
            <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-muted">
              <span className="shrink-0">{view.kindLabel}</span>
              {view.subtitle && <><span aria-hidden="true">·</span><span data-project-subtitle className="min-w-0 truncate">{view.subtitle}</span></>}
            </p>
          </div>
          <div className="space-y-2">
            <div className="flex items-baseline justify-between gap-3">
              <span className={cn("text-xs font-semibold", view.status === "complete" || view.status === "kept" ? "text-good" : "text-accent")}>{view.nextLabel}</span>
              <span className="text-2xs text-muted">Step {view.stepNumber} of {view.steps.length} · {view.stepName}</span>
            </div>
            <StepMeter steps={view.steps} />
            <p data-next-words className="line-clamp-1 text-meta text-muted" title={view.nextWords}>{view.nextWords}</p>
          </div>
          <Stats stats={homeStats(view)} />
          <div className="mt-auto flex min-h-6 items-center justify-between gap-3 border-t border-line/60 pt-3">
            {/* The frame shape is a fact, not a status: every card carried an accent "16:9" pill (2026-09-26). */}
            <span className="text-meta text-muted" suppressHydrationWarning>
              <span className="font-mono tabular-nums">{view.aspect}</span> · {editedAgo(view.updatedAt)}
            </span>
            <ContinueLink view={view} className="text-xs font-semibold text-accent outline-none" />
          </div>
        </div>
      </article>
    </li>
  );
}

/** An empty studio: the door, and the seven steps a piece walks once it is through it. */
export function EmptyStudio() {
  const steps: HomeStep[] = ARTIST_STAGES.map((label, index) => ({
    tab: label.toLowerCase() as HomeStep["tab"],
    label,
    plain: FILM_PATH[index]?.name ?? label,
    state: index === 0 ? "current" : "todo",
  }));
  return (
    <section aria-labelledby="studio-empty" className={cn(PANEL_1, "zb-home-rise relative isolate overflow-hidden px-6 py-14 text-center sm:px-12 sm:py-20")}>
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10">
        <div className="zb-home-drift absolute -left-1/4 -top-1/2 h-[140%] w-[80%] rounded-full bg-radial from-accent/30 to-transparent blur-3xl" />
        <div className="zb-home-drift absolute -bottom-1/2 -right-1/4 h-[140%] w-[70%] rounded-full bg-radial from-brand-magenta/25 to-transparent blur-3xl [animation-delay:-9s]" />
      </div>
      <p className="text-meta font-semibold uppercase tracking-[0.3em] text-accent">Nothing here yet</p>
      <h2 id="studio-empty" className="mx-auto mt-4 max-w-3xl text-balance text-3xl font-semibold leading-tight tracking-tight sm:text-5xl">
        Every piece starts with an idea, a song, a drawing or a photograph.
      </h2>
      <div className="mt-9 flex justify-center">
        <Link href="/projects/new" className={cn(HOME_CTA, "px-6 py-3")}>Start a piece <span aria-hidden="true">→</span></Link>
      </div>
      <div className="mx-auto mt-12 max-w-2xl"><StepPath steps={steps} label="The seven steps every piece walks" /></div>
    </section>
  );
}

/** The exported cut, played in place. */
export function FinalCutPlayer({ view, onClose }: { view: ProjectHomeView; onClose: () => void }) {
  if (!view.finalCut) return null;
  return (
    <Modal open onClose={onClose} labelledBy="home-final-cut-title" className="max-w-5xl! overflow-hidden">
      <div className="flex items-center justify-between gap-3 px-5 py-3">
        <div className="min-w-0">
          <SectionLabel>{view.finalCut.complete ? "The finished film" : view.finalCut.kept ? "Final cut · kept" : "Final cut"}</SectionLabel>
          <PanelTitle as="h2" id="home-final-cut-title" className="truncate">{view.name}</PanelTitle>
        </div>
        <Button variant="ghost" size="sm" onClick={onClose}>Close</Button>
      </div>
      <video data-final-cut={view.id} src={viewUrl(view.finalCut.ref)} controls autoPlay playsInline className="block aspect-video w-full bg-black" />
    </Modal>
  );
}
