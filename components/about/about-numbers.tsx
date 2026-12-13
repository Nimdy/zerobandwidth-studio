"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { aboutClock, aboutGigabytes, aboutModelFiles, type AboutStudioSnapshot } from "@/lib/about/about-studio-data";
import { cn } from "@/lib/utils";

/**
 * THE STUDIO IN NUMBERS, LIVE (owner, 2026-11-16: "make it just cutting edge ... a flex page"). What the projects hold
 * (from the server's read of them, AboutStudioSnapshot) and what the machine is (read once from the routes the
 * header's chips already read: GET /api/health for the host, /api/gpu for the card and its memory, /api/models for
 * the model files ComfyUI can see). Nothing polls and nothing writes.
 *
 * Each number rolls up from zero the first time it comes into view. The server, and the first paint, carry the real
 * number; under prefers-reduced-motion, or where the browser cannot watch the page scroll, it never moves.
 */

export interface AboutMachine {
  /** "reading" until the first answer arrives; each part fills as its own route answers. */
  readonly state: "reading" | "read";
  readonly host: string | null;
  readonly comfyOnline: boolean | null;
  readonly gpu: string | null;
  readonly memory: string | null;
  readonly unified: boolean;
  /** null until /api/models answers, or when ComfyUI is offline. */
  readonly models: { readonly total: number; readonly loras: number } | null;
}

export const ABOUT_MACHINE_READING: AboutMachine = Object.freeze({ state: "reading", host: null, comfyOnline: null, gpu: null, memory: null, unified: false, models: null });

type Json = Record<string, unknown>;
const asJson = async (response: Response): Promise<Json | null> => {
  if (!response.ok) return null;
  const body = await response.json().catch(() => null) as unknown;
  return body !== null && typeof body === "object" && !Array.isArray(body) ? body as Json : null;
};
const words = (value: unknown) => typeof value === "string" && value.trim() ? value.trim() : null;

/** The machine this studio runs on, read once. */
export function useAboutMachine(): AboutMachine {
  const [machine, setMachine] = useState<AboutMachine>(ABOUT_MACHINE_READING);
  useEffect(() => {
    let cancelled = false;
    const merge = (part: Partial<AboutMachine>) => { if (!cancelled) setMachine((current) => ({ ...current, ...part, state: "read" })); };
    fetch("/api/health", { cache: "no-store" }).then(asJson).then((health) => {
      const online = health?.online;
      merge({ host: words(health?.hostLabel), comfyOnline: typeof online === "boolean" ? online : null });
    }).catch(() => merge({ comfyOnline: false }));
    fetch("/api/gpu", { cache: "no-store" }).then(asJson).then((gpu) => {
      if (gpu?.available !== true) return merge({ gpu: null });
      merge({ gpu: words(gpu.name), memory: aboutGigabytes(gpu.memTotalMB as number | null), unified: gpu.memoryKind === "unified" });
    }).catch(() => merge({ gpu: null }));
    fetch("/api/models", { cache: "no-store" }).then(asJson).then((answer) => {
      const models = answer?.models;
      merge({ models: answer?.online === true && models && typeof models === "object" ? aboutModelFiles(models as Record<string, string[]>) : null });
    }).catch(() => merge({ models: null }));
    return () => { cancelled = true; };
  }, []);
  return machine;
}

const NUMBER = new Intl.NumberFormat("en-US");

/**
 * A NUMBER THAT ROLLS UP when it first comes into view, easing out over a second and a half. Its words for assistive
 * technology are the final number, never the rolling one.
 */
function Rolling({ value, format = (n) => NUMBER.format(Math.round(n)) }: { value: number; format?: (value: number) => string }) {
  const ref = useRef<HTMLSpanElement | null>(null);
  const [shown, setShown] = useState(value);
  useEffect(() => {
    const element = ref.current;
    if (!element || value <= 0 || typeof IntersectionObserver === "undefined" || typeof requestAnimationFrame === "undefined"
      || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      setShown(value);
      return;
    }
    let frame = 0;
    setShown(0);
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      const begin = performance.now();
      const tick = (now: number) => {
        const t = Math.min(1, (now - begin) / 1500);
        setShown(t >= 1 ? value : value * (1 - Math.pow(2, -10 * t)));
        if (t < 1) frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    }, { threshold: 0.35 });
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

const plural = (count: number, one: string, many: string) => `${NUMBER.format(count)} ${count === 1 ? one : many}`;

function Stat({ label, children, note, className }: { label: string; children: ReactNode; note: ReactNode; className?: string }) {
  return (
    <div data-about-stat={label} className={cn("zb-about-reveal group relative min-w-0 px-1 py-6 sm:px-6 sm:py-8", className)}>
      <span aria-hidden="true" className="absolute inset-x-1 top-0 h-px bg-linear-to-r from-accent/70 via-brand-violet/40 to-transparent transition-opacity duration-500 group-hover:opacity-100 sm:inset-x-6" />
      <dt className="text-meta font-semibold uppercase tracking-[0.3em] text-muted">{label}</dt>
      <dd className="mt-3 min-w-0">
        <span className="block truncate bg-linear-to-br from-fg via-fg to-accent bg-clip-text text-5xl font-semibold leading-none tracking-tighter text-transparent tabular-nums sm:text-6xl 2xl:text-7xl">{children}</span>
        <span className="mt-3 block text-sm leading-snug text-muted">{note}</span>
      </dd>
    </div>
  );
}

export function AboutNumbers({ studio, machine }: { studio: AboutStudioSnapshot; machine: AboutMachine }) {
  const { totals } = studio;
  const unread = studio.source === "unavailable";
  const count = (value: number) => (unread ? "—" : <Rolling value={value} />);
  const kinds = [totals.films > 0 && plural(totals.films, "film", "films"), totals.musicVideos > 0 && plural(totals.musicVideos, "music video", "music videos")].filter(Boolean).join(" · ");
  return (
    <div className="space-y-6">
      <dl className="grid grid-cols-2 gap-x-4 lg:grid-cols-4">
        <Stat label="Projects" note={unread ? "Not read" : kinds || "Start a piece and it counts here"}>{count(totals.projects)}</Stat>
        <Stat label="Stills" note={unread ? "Not read" : totals.shots > 0 ? `Opening frames, across ${plural(totals.shots, "shot", "shots")}` : "Each shot's opening frame"}>{count(totals.stills)}</Stat>
        <Stat label="Clips" note={unread ? "Not read" : "Takes rendered on this machine"}>{count(totals.clips)}</Stat>
        <Stat label="Final cuts" note={unread ? "Not read" : "Finished films, exported"}>{count(totals.finalCuts)}</Stat>
        <Stat label="Footage" note={unread ? "Not read" : "Minutes and seconds of motion rendered"}>
          {unread ? "—" : <Rolling value={totals.footageSeconds} format={aboutClock} />}
        </Stat>
        <Stat label="Models" note={machine.models ? `${plural(machine.models.loras, "LoRA", "LoRAs")} among them, as ComfyUI sees them` : machine.comfyOnline === false ? "ComfyUI is offline, so none are listed" : "Reading what ComfyUI can see…"}>
          {machine.models ? <Rolling value={machine.models.total} /> : "—"}
        </Stat>
        <Stat label="Machine" className="col-span-2" note={
          <>
            {[machine.gpu, machine.memory && `${machine.memory}${machine.unified ? " unified memory" : ""}`].filter(Boolean).join(" · ") || (machine.state === "reading" ? "Reading the machine…" : "No GPU answered")}
            {machine.comfyOnline !== null && <span className={cn("ml-2 inline-flex items-center gap-1.5", machine.comfyOnline ? "text-good" : "text-danger")}>
              <span aria-hidden="true" className={cn("size-1.5 rounded-full", machine.comfyOnline ? "bg-good" : "bg-danger")} />ComfyUI {machine.comfyOnline ? "online" : "offline"}
            </span>}
          </>
        }>
          {machine.host ?? "This machine"}
        </Stat>
      </dl>
      {unread ? (
        <p className="text-sm text-warm">The projects could not be read just now, so nothing here is counted. The machine is read live.</p>
      ) : totals.projects === 0 ? (
        <p className="text-sm text-muted">A fresh studio. Every number here counts your own work, from the first still.</p>
      ) : null}
    </div>
  );
}
