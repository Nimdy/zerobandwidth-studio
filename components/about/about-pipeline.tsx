"use client";

import { useEffect, useRef, useState } from "react";
import { viewUrl } from "@/lib/api-client";
import { ABOUT_STEPS, type AboutStep, type AboutStepId } from "@/lib/about/about-pipeline";
import { aboutClock, type AboutStudioSnapshot } from "@/lib/about/about-studio-data";
import type { ComfyRef } from "@/lib/projects/types";
import { cn } from "@/lib/utils";

/**
 * HOW THE MAGIC WORKS, WITHOUT BLACK BOXES (owner, 2026-11-16). The eight steps a piece walks (lib/about/about-pipeline.ts),
 * each with what really happens, the model that does it, what goes in and what comes out, and where this studio has
 * already been through it, what it made there (its counts, its latest still and take).
 *
 * On a wide screen the steps run down the left and a panel beside them holds the step in view: the step nearest the
 * middle of the window as the page scrolls, or the one pressed. On a phone each step carries its own details and there
 * is no panel. The details are in every step's own markup either way (only hidden visually beside the panel), so
 * assistive technology reads them in order and the panel is a visual mirror of them.
 */

interface StepFacts {
  readonly line: string | null;
  readonly picture: ComfyRef | null;
}

/** What this studio has made at a step, from the snapshot. A step with nothing on the record says nothing. */
function stepFacts(step: AboutStepId, studio: AboutStudioSnapshot): StepFacts {
  const { totals } = studio;
  const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
  const still = studio.frames.find((frame) => frame.kind === "still")?.ref ?? null;
  const board = studio.frames.find((frame) => frame.kind === "board")?.ref ?? null;
  if (studio.source === "unavailable") return { line: null, picture: null };
  switch (step) {
    case "idea": return { line: totals.projects > 0 ? `${n(totals.projects, "piece", "pieces")} started in this studio` : null, picture: null };
    case "shots": return {
      line: totals.shots > 0 || totals.drawnPanels > 0
        ? [totals.shots > 0 && n(totals.shots, "shot", "shots"), totals.drawnPanels > 0 && n(totals.drawnPanels, "board sketch", "board sketches")].filter(Boolean).join(" · ") + " in this studio"
        : null,
      picture: board,
    };
    case "stills": return { line: totals.stills > 0 ? `${n(totals.stills, "still", "stills")} in this studio` : null, picture: still };
    case "motion": return {
      line: totals.clips > 0 ? `${n(totals.clips, "clip", "clips")} · ${aboutClock(totals.footageSeconds)} of footage in this studio` : null,
      picture: studio.latestTake?.still ?? null,
    };
    case "edit": return { line: totals.finalCuts > 0 ? `${n(totals.finalCuts, "final cut", "final cuts")} exported from this studio` : null, picture: null };
    default: return { line: null, picture: null };
  }
}

const number = (index: number) => String(index + 1).padStart(2, "0");

/** In, the model, out: the step's flow, with a light running along it. */
function Flow({ step, compact = false }: { step: AboutStep; compact?: boolean }) {
  const cell = (label: string, words: string, tone: "in" | "model" | "out") => (
    <div className={cn("min-w-0", compact ? "space-y-1" : "space-y-2")}>
      <dt className={cn("text-2xs font-semibold uppercase tracking-[0.3em]", tone === "model" ? "text-accent" : "text-muted")}>{label}</dt>
      <dd className={cn("leading-snug", compact ? "text-sm text-fg/85" : "text-base text-fg", tone === "model" && "font-semibold text-fg")}>{words}</dd>
    </div>
  );
  return (
    <dl className={cn("grid gap-4", compact ? "sm:grid-cols-3" : "xl:grid-cols-[minmax(0,1fr)_2.5rem_minmax(0,1.2fr)_2.5rem_minmax(0,1fr)] xl:items-start xl:gap-x-3")}>
      {cell("Goes in", step.takes, "in")}
      {!compact && <span aria-hidden="true" className="zb-about-flow mt-7 hidden h-px w-full bg-line-strong/60 xl:block" />}
      {cell("Does the work", step.model, "model")}
      {!compact && <span aria-hidden="true" className="zb-about-flow mt-7 hidden h-px w-full bg-line-strong/60 [animation-delay:-1.1s] xl:block" />}
      {cell("Comes out", step.makes, "out")}
    </dl>
  );
}

export function AboutPipeline({ studio }: { studio: AboutStudioSnapshot }) {
  const [active, setActive] = useState<AboutStepId>(ABOUT_STEPS[0].id);
  const list = useRef<HTMLOListElement | null>(null);

  /* The step nearest the middle of the window is the one in the panel, as the page scrolls. */
  useEffect(() => {
    const rows = list.current?.querySelectorAll<HTMLElement>("[data-about-step]");
    if (!rows?.length || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      const crossing = entries.filter((entry) => entry.isIntersecting).map((entry) => entry.target.getAttribute("data-about-step"));
      const step = ABOUT_STEPS.find((candidate) => crossing.includes(candidate.id));
      if (step) setActive(step.id);
    }, { rootMargin: "-45% 0px -50% 0px" });
    rows.forEach((row) => observer.observe(row));
    return () => observer.disconnect();
  }, []);

  /* Pressing a step shows it and brings it to the middle of the window, where the scroll keeps it. */
  const show = (id: AboutStepId) => {
    setActive(id);
    const smooth = typeof window !== "undefined" && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    list.current?.querySelector(`[data-about-step="${id}"]`)?.scrollIntoView?.({ block: "center", behavior: smooth ? "smooth" : "auto" });
  };

  const index = Math.max(0, ABOUT_STEPS.findIndex((step) => step.id === active));
  const current = ABOUT_STEPS[index];
  const facts = stepFacts(current.id, studio);
  return (
    <div className="grid gap-x-16 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <ol ref={list} aria-label="The eight steps, from an idea to a finished film" className="relative lg:pb-40">
        <span aria-hidden="true" className="absolute bottom-6 left-[1.35rem] top-6 w-px lg:bottom-46 bg-linear-to-b from-accent via-brand-violet to-brand-magenta opacity-50 sm:left-[1.6rem]" />
        {ABOUT_STEPS.map((step, at) => {
          const on = step.id === active;
          const own = stepFacts(step.id, studio);
          return (
            <li key={step.id} data-about-step={step.id} aria-current={on ? "step" : undefined} className="relative py-4 sm:py-6 lg:py-7">
              <button
                type="button"
                onClick={() => show(step.id)}
                className="focusable group flex w-full items-start gap-4 rounded-xl text-left sm:gap-6"
              >
                <span aria-hidden="true" className={cn(
                  "relative grid size-11 shrink-0 place-items-center rounded-full font-mono text-sm font-semibold transition duration-300 sm:size-13",
                  on ? "bg-accent text-bg shadow-[0_0_30px_-4px_var(--color-accent)]" : "bg-bg text-muted ring-1 ring-line-strong group-hover:text-accent group-hover:ring-accent/60",
                )}>{number(at)}</span>
                <span className="min-w-0 pt-1.5 sm:pt-2.5">
                  <span className={cn("block text-2xl font-semibold tracking-tight transition-colors duration-300 sm:text-3xl", on ? "text-fg" : "text-fg lg:text-fg/55 lg:group-hover:text-fg/85")}>{step.step}</span>
                  <span className={cn("mt-1 block text-sm transition-colors duration-300 sm:text-base", on ? "text-accent" : "text-muted")}>{step.line}</span>
                </span>
              </button>
              {/* The step's details: shown here on a phone, beside the list (the panel) on a wide screen. */}
              <div className="mt-4 space-y-4 pl-15 sm:pl-19 lg:sr-only">
                <p className="text-base leading-relaxed text-fg/85">{step.what}</p>
                <Flow step={step} compact />
                {own.line && <p className="text-meta font-semibold uppercase tracking-[0.2em] text-good">{own.line}</p>}
              </div>
            </li>
          );
        })}
      </ol>

      <div aria-hidden="true" className="hidden lg:block">
        <div className="sticky top-(--sticky-top) py-9">
          <div key={current.id} data-about-panel={current.id} className="zb-about-swap zb-about-glass relative overflow-hidden rounded-[2rem] p-8 xl:p-12">
            <div className="pointer-events-none absolute -right-10 -top-24 select-none font-semibold leading-none tracking-tighter text-fg/[0.04] [font-size:clamp(12rem,18vw,22rem)]">{number(index)}</div>
            <p className="font-mono text-sm text-accent">{number(index)} <span className="text-muted">/ {number(ABOUT_STEPS.length - 1)}</span></p>
            <p className="mt-4 text-5xl font-semibold leading-none tracking-tight text-fg xl:text-6xl">{current.step}</p>
            <p className="mt-5 max-w-2xl text-lg leading-relaxed text-fg/85 xl:text-xl">{current.what}</p>
            <div className="mt-10"><Flow step={current} /></div>
            {(facts.line || facts.picture) && (
              <div className="mt-10 flex items-center gap-5 border-t border-line/60 pt-8">
                {facts.picture && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={viewUrl(facts.picture, { width: 480 })} alt="" className="aspect-video w-44 shrink-0 rounded-lg object-cover ring-1 ring-white/10 xl:w-56" />
                )}
                {facts.line && <p className="text-meta font-semibold uppercase tracking-[0.25em] text-good">{facts.line}</p>}
              </div>
            )}
            <div className="mt-10 flex gap-1.5">
              {ABOUT_STEPS.map((step, at) => (
                <span key={step.id} className={cn("h-1 flex-1 rounded-full transition-colors duration-500", at < index ? "bg-accent/60" : at === index ? "bg-linear-to-r from-accent to-brand-violet" : "bg-line")} />
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
