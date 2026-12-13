"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { PAGE_TITLE } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";
import {
  agoWords,
  dateWords,
  formatDuration,
  plural,
  type DayBucket,
  type TelemetryHeadline,
} from "@/lib/telemetry/telemetry-view";

/**
 * THE TELEMETRY PAGE'S HEADER AND HEADLINE (owner, 2026-11-17: "cutting edge look and feel and amazing UX").
 *
 * The header is the studio's: the crumb as an eyebrow, the title with its gradient word, one plain sentence, and a
 * calm live chip on the header's glass. The headline says in words what the machine has been doing, leads with one
 * figure, and carries five stat tiles (today, a typical still, a typical clip, what had to be redone, GPU time), each
 * with its trend. Every number is the route's answer arranged by lib/telemetry/telemetry-view.ts; nothing here
 * fetches or writes. Numbers roll up the first time they come into view and glide when a poll changes them; under
 * prefers-reduced-motion, or where the browser cannot watch the page, they simply are their value.
 */

const GRADIENT_WORD = "bg-linear-to-r from-accent via-brand-violet to-brand-magenta bg-clip-text text-transparent";

export interface TelemetryLive {
  /** "reading" before the first answer; "live" while polls answer; "stale" after a failed poll. */
  readonly state: "reading" | "live" | "stale";
  readonly running: number;
  readonly lastRenderAt: string | null;
  readonly now: number;
}

/** The page's header: where it is, what it is, and whether the machine is working right now. */
export function TelemetryHero({ live }: { live: TelemetryLive }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-10 gap-y-4">
      <div className="min-w-0 flex-[1_1_22rem]">
        <p className="flex min-w-0 flex-wrap items-center gap-x-2 text-meta font-semibold uppercase tracking-[0.3em]">
          <Link href="/projects" className="focusable text-accent hover:underline">Projects</Link>
          <span aria-hidden className="text-muted/60">›</span>
          <span className="text-fg/70">Telemetry</span>
        </p>
        <h1 className={cn(PAGE_TITLE, "mt-2")}>
          What the <span className={GRADIENT_WORD}>machine</span> has been doing
        </h1>
        <p className="mt-1 max-w-3xl text-sm leading-relaxed text-muted">
          Every render this studio ran: how long it took, what had to be redone, and the case file behind each one.{" "}
          <span className="text-fg">Looking here never changes a take.</span>
        </p>
      </div>
      <LiveChip live={live} />
    </header>
  );
}

function LiveChip({ live }: { live: TelemetryLive }) {
  const rendering = live.state !== "reading" && live.running > 0;
  const tone = live.state === "stale" ? "warm" : rendering ? "accent" : live.state === "live" ? "good" : "muted";
  const DOT: Record<typeof tone, string> = { warm: "bg-warm", accent: "bg-accent", good: "bg-good", muted: "bg-muted" };
  const words = live.state === "reading"
    ? "Reading the machine's records…"
    : live.state === "stale"
      ? "Showing the last answer"
      : rendering
        ? `Rendering now · ${plural(live.running, "take")}`
        : live.lastRenderAt
          ? `Idle · last render ${agoWords(live.lastRenderAt, live.now)}`
          : "Idle";
  return (
    <p data-telemetry-live={live.state} className="zb-hdr-chip inline-flex min-w-0 max-w-full items-center gap-2.5 rounded-full px-3.5 py-2 text-xs text-fg/90">
      <span aria-hidden className="relative inline-flex size-2 shrink-0">
        {(rendering || live.state === "live") && <span className={cn("zb-about-ring absolute inset-0 rounded-full", DOT[tone])} />}
        <span className={cn("relative size-2 rounded-full", DOT[tone], rendering && "zb-about-pulse")} />
      </span>
      <span className="truncate">{words}</span>
      {live.state !== "reading" && <span className="hidden shrink-0 text-muted sm:inline">· updates every 5 s</span>}
    </p>
  );
}

// ── Numbers that roll ───────────────────────────────────────────────────────

const reducedMotion = () => typeof window === "undefined" || typeof window.matchMedia !== "function" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * A NUMBER THAT ROLLS UP the first time it comes into view (as the About page's do), and glides from its old value
 * when a poll changes it. Assistive technology reads the final value, never a rolling one.
 */
export function Rolling({ value, format }: { value: number; format: (value: number) => string }) {
  const ref = useRef<HTMLSpanElement | null>(null);
  const shownRef = useRef<number | null>(null);
  const [shown, setShown] = useState(value);
  useEffect(() => {
    const element = ref.current;
    const from = shownRef.current;
    const settle = () => { shownRef.current = value; setShown(value); };
    if (!element || !Number.isFinite(value) || value <= 0 || typeof requestAnimationFrame === "undefined" || typeof IntersectionObserver === "undefined" || reducedMotion()) {
      settle();
      return;
    }
    let frame = 0;
    const run = (start: number, duration: number) => {
      const begin = performance.now();
      const tick = (now: number) => {
        const t = Math.min(1, (now - begin) / duration);
        const next = t >= 1 ? value : start + (value - start) * (1 - Math.pow(2, -10 * t));
        shownRef.current = next;
        setShown(next);
        if (t < 1) frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    };
    if (from !== null) {
      if (from !== value) run(from, 650);
      return () => cancelAnimationFrame(frame);
    }
    setShown(0);
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      run(0, 1400);
    }, { threshold: 0.3 });
    observer.observe(element);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [value]);
  return (
    <>
      <span ref={ref} aria-hidden="true">{format(shown)}</span>
      <span className="sr-only">{format(value)}</span>
    </>
  );
}

const count = (value: number) => Math.round(value).toLocaleString("en-US");

// ── A tile's trend ──────────────────────────────────────────────────────────

/**
 * Seven days as a 2px line in the recessive ink, today's point in the accent. Each day is a hover target that names
 * its value; a day with nothing breaks the line.
 */
function DayTrend({ days, pick, words, name }: { days: readonly DayBucket[]; pick: (day: DayBucket) => number | null; words: (value: number) => string; name: string }) {
  const values = days.map(pick);
  const known = values.filter((value): value is number => value !== null);
  if (known.length < 2 || !known.some((value) => value > 0)) return <p className="h-8 text-2xs leading-8 text-muted/80">The trend starts after two days of renders.</p>;
  const W = 140, H = 32, PAD = 4;
  const top = Math.max(...known) || 1;
  const x = (index: number) => (days.length === 1 ? W / 2 : (index / (days.length - 1)) * W);
  const y = (value: number) => PAD + (1 - value / top) * (H - 2 * PAD);
  let path = "";
  values.forEach((value, index) => {
    if (value === null) return;
    path += `${index > 0 && values[index - 1] !== null ? "L" : "M"}${x(index).toFixed(1)},${y(value).toFixed(1)}`;
  });
  const last = values.length - 1;
  const summary = days.map((day, index) => `${day.label}: ${values[index] === null ? "none" : words(values[index] as number)}`).join("; ");
  return (
    <div className="relative h-8 min-w-0" data-telemetry-trend={name}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`${name}, the last seven days. ${summary}.`} className="block h-8 w-full overflow-visible text-muted/60">
        <path d={path} fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      </svg>
      {values.map((value, index) => value === null ? null : (
        <span key={days[index].start} aria-hidden
          className={cn("pointer-events-none absolute size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-panel", index === last ? "size-2 bg-accent" : "bg-muted/70")}
          style={{ left: `${(x(index) / W) * 100}%`, top: `${(y(value) / H) * 100}%` }} />
      ))}
      <div aria-hidden className="absolute inset-0 grid" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}>
        {days.map((day, index) => (
          <span key={day.start} title={`${day.label}: ${values[index] === null ? "none" : words(values[index] as number)}`} className="cursor-default" />
        ))}
      </div>
    </div>
  );
}

// ── The headline ─────────────────────────────────────────────────────────────

interface Intelligence {
  readonly attempts: number;
  readonly failed: number;
  readonly stopped: number;
  readonly gpuSeconds: number;
  readonly wastedSeconds: number;
}

interface GateCounts {
  readonly total: number;
  readonly retakes: number;
  readonly savedByRetake: number;
}

function Tile({ label, value, note, trend, className }: { label: string; value: ReactNode; note: ReactNode; trend?: ReactNode; className?: string }) {
  return (
    <div data-telemetry-tile={label} className={cn("zb-home-rise group relative flex min-w-0 flex-col gap-2 px-4 py-5 sm:px-5", className)}>
      <span aria-hidden className="absolute inset-x-4 top-0 h-px bg-linear-to-r from-accent/70 via-brand-violet/40 to-transparent sm:inset-x-5" />
      <dt className="text-meta font-semibold uppercase tracking-[0.25em] text-muted">{label}</dt>
      <dd className="flex min-w-0 flex-1 flex-col gap-2">
        <span className="block min-w-0 truncate text-3xl font-semibold leading-none tracking-tight text-fg sm:text-4xl">{value}</span>
        {trend && <span className="block">{trend}</span>}
        <span className="block text-meta leading-snug text-muted">{note}</span>
      </dd>
    </div>
  );
}

function Emphasis({ children }: { children: ReactNode }) {
  return <strong className="font-semibold text-fg">{children}</strong>;
}

/**
 * WHAT THE MACHINE HAS BEEN DOING, in one paragraph, one figure and five tiles. The renders are the route's newest
 * window, so "since" is the oldest one it holds, and a count that cannot see the whole week says so.
 */
export function TelemetryHeadline({ headline: h, intelligence, gate, topReason }: {
  headline: TelemetryHeadline;
  intelligence: Intelligence;
  gate: GateCounts;
  topReason: string | null;
}) {
  const since = h.since === null ? null : dateWords(h.since);
  const lost = intelligence.failed + intelligence.stopped;
  const wastedShare = intelligence.gpuSeconds > 0 ? Math.min(1, intelligence.wastedSeconds / intelligence.gpuSeconds) : 0;
  return (
    <section aria-labelledby="telemetry-headline" className="relative isolate overflow-hidden rounded-2xl border border-line/80 bg-panel/60 shadow-[inset_0_1px_0_rgb(255_255_255/0.05),0_30px_80px_-50px_rgb(0_0_0/0.95)]">
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
        <div className="zb-ws-glow absolute -left-1/4 -top-1/2 h-[150%] w-[60%] rounded-full bg-radial from-accent/20 to-transparent blur-3xl" />
        <div className="zb-ws-glow absolute -bottom-1/2 -right-1/4 h-[150%] w-[55%] rounded-full bg-radial from-brand-magenta/15 to-transparent blur-3xl [animation-delay:-7s]" />
        <div className="absolute inset-x-0 bottom-0 h-px bg-linear-to-r from-accent via-brand-violet to-brand-magenta opacity-50" />
      </div>
      <div className="grid min-w-0 grid-cols-1 gap-x-10 gap-y-5 px-4 pb-6 pt-6 sm:px-8 sm:pt-8 xl:grid-cols-[minmax(0,auto)_minmax(0,1fr)] xl:items-end">
        <div className="min-w-0">
          <p className="flex items-center gap-3 text-meta font-semibold uppercase tracking-[0.35em] text-accent">
            <span aria-hidden className="h-px w-8 bg-linear-to-r from-accent to-transparent" />
            {since ? `Since ${since}` : "No renders yet"}
          </p>
          <p id="telemetry-headline" className="mt-3 flex min-w-0 items-baseline gap-3">
            <span className="bg-linear-to-br from-fg via-fg to-accent bg-clip-text text-6xl font-semibold leading-none tracking-tighter text-transparent sm:text-7xl 2xl:text-8xl">
              <Rolling value={h.count} format={count} />
            </span>
            <span className="text-lg font-semibold text-fg/80 sm:text-xl">{h.count === 1 ? "render" : "renders"}</span>
          </p>
        </div>
        <div className="min-w-0 max-w-4xl space-y-2">
          {h.count === 0 ? (
            <p className="text-lg leading-relaxed text-muted sm:text-xl">
              Nothing has rendered yet. The first still or clip you make shows up here, with how long it took, the engine
              that made it, and its case file.
            </p>
          ) : (
            <p className="text-lg leading-relaxed text-muted sm:text-xl">
              Since <Emphasis>{since}</Emphasis> the machine has rendered <Emphasis>{plural(h.count, "take")}</Emphasis>:{" "}
              {plural(h.stills, "still")} and {plural(h.clips, "clip")}, in <Emphasis>{formatDuration(h.seconds)}</Emphasis> of
              GPU time. {h.today > 0 ? <><Emphasis>{h.today.toLocaleString("en-US")}</Emphasis> of them today. </> : "None of them today. "}
              {h.troubled > 0
                ? <span className="text-warm"><span aria-hidden>⚠ </span>{plural(h.troubled, "render")} failed or stopped.</span>
                : "None of them failed."}
            </p>
          )}
          {h.capped && (
            <p className="text-meta text-muted/80">
              This page reads the newest {h.count.toLocaleString("en-US")} renders. Older ones stay in the database, and the
              totals for GPU time below count every recorded attempt.
            </p>
          )}
        </div>
      </div>
      <dl className="grid grid-cols-2 border-t border-line/60 sm:grid-cols-3 xl:grid-cols-5">
        <Tile
          label="Today"
          value={<Rolling value={h.today} format={count} />}
          trend={<DayTrend days={h.days} pick={(day) => day.renders} words={(value) => plural(value, "render")} name="Renders per day" />}
          note={<>{h.weekPartial ? "At least " : ""}{h.week.toLocaleString("en-US")} in the last seven days</>}
        />
        <Tile
          label="Typical still"
          value={h.still ? <Rolling value={h.still.median} format={formatDuration} /> : "—"}
          trend={<DayTrend days={h.days} pick={(day) => day.stillMedian} words={formatDuration} name="Typical still per day" />}
          note={h.still ? <>Median of {plural(h.still.count, "still")} · {formatDuration(h.still.fastest)} to {formatDuration(h.still.slowest)}</> : "No still has finished in this window."}
        />
        <Tile
          label="Typical clip"
          value={h.clip ? <Rolling value={h.clip.median} format={formatDuration} /> : "—"}
          trend={<DayTrend days={h.days} pick={(day) => day.clipMedian} words={formatDuration} name="Typical clip per day" />}
          note={h.clip ? <>Median of {plural(h.clip.count, "clip")} · {formatDuration(h.clip.fastest)} to {formatDuration(h.clip.slowest)}</> : "No clip has finished in this window."}
        />
        {gate.total > 0 ? (
          <Tile
            label="Retaken"
            value={<Rolling value={Math.round((gate.retakes / gate.total) * 100)} format={(value) => `${Math.round(value)}%`} />}
            note={<>{gate.retakes.toLocaleString("en-US")} of {plural(gate.total, "checked still")} went to a retake; {gate.savedByRetake.toLocaleString("en-US")} passed on one.{topReason ? <> Most often: <span className="text-fg/85">{topReason}</span></> : null}</>}
          />
        ) : (
          <Tile
            label="Rendered again"
            value={<Rolling value={h.rerendered.shots} format={count} />}
            note={h.rerendered.of === 0
              ? "Nothing in this window has been rendered twice yet."
              : <>of {plural(h.rerendered.of, "shot, place or concept", "shots, places and concepts")} took more than one render. No quality check recorded a reason.</>}
          />
        )}
        <Tile
          label="GPU time"
          className="col-span-2 sm:col-span-1"
          value={<Rolling value={intelligence.gpuSeconds} format={formatDuration} />}
          trend={
            <span role="meter" aria-label="Share of GPU time lost to failed or stopped renders" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(wastedShare * 100)}
              className="mt-3 block h-1.5 w-full overflow-hidden rounded-full bg-accent/15">
              <span className="zb-tel-grow-x block h-full rounded-full bg-warm" style={{ width: `${Math.max(wastedShare > 0 ? 1 : 0, wastedShare * 100)}%` }} />
            </span>
          }
          note={<>Across {plural(intelligence.attempts, "recorded attempt")}. {lost > 0
            ? <>{formatDuration(intelligence.wastedSeconds)} went to {plural(lost, "render")} that failed or {lost === 1 ? "was" : "were"} stopped.</>
            : "None was lost to a failed render."}</>}
        />
      </dl>
    </section>
  );
}
