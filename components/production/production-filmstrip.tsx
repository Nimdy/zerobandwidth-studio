"use client";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { SectionLabel, WELL } from "@/components/ui/primitives";
import { FilmTallyBar, shotProductionState, StateChip } from "@/components/production/production-kit";
import { useDirectorConversation } from "@/components/director/use-director-conversation";
import { directorUsesFilmPlanning } from "@/lib/director/program";
import { viewUrl } from "@/lib/api-client";
import { filmPlanClock, filmPlanPreview, filmPlanSeconds } from "@/lib/director/film-plan-preview";
import { currentEditSequence } from "@/lib/projects/edit-sequence-state";
import { filmDock, type FilmDockSlot } from "@/lib/projects/film-dock";
import { FILM_SLOT_STEPS, filmTimeline, type FilmSlotSteps } from "@/lib/projects/film-timeline";
import type { StoryboardPanelV1 } from "@/lib/projects/storyboard-board-types";
import type { Project, Shot } from "@/lib/projects/types";
import { cn } from "@/lib/utils";

type Slot = FilmDockSlot<StoryboardPanelV1, Shot>;

/* A long film scrolls sideways rather than crushing its frames: no second is drawn narrower than this. */
const MIN_PX_PER_SECOND = 6;
const COLLAPSED_KEY = "zb-dock-collapsed";
/* Each scene's colour, the Board strip's own five (`--zb-ft-scene-n`); the dock's own ribbons are neutral. */
const sceneColor = (index: number, kind: string): CSSProperties => ({ "--sc": kind === "plan" ? `var(--zb-ft-scene-${(index % 5) + 1})` : "var(--color-line-strong)" }) as CSSProperties;
const STEP_TONE: Readonly<Record<keyof FilmSlotSteps, string>> = { sketch: "bg-fg/75", still: "bg-warm", clip: "bg-brand-magenta", cut: "bg-good" };
const STEP_WORDS: Readonly<Record<keyof FilmSlotSteps, string>> = { sketch: "sketch", still: "still", clip: "clip", cut: "in the cut" };

function readCollapsed(): boolean {
  try { return typeof window !== "undefined" && window.localStorage.getItem(COLLAPSED_KEY) === "1"; } catch { return false; }
}

/**
 * THE FILM, DOCKED (spec §1.3 and P4; it was the filmstrip, owner 2026-11-16: "make this … thing cutting edge").
 * On Still and Motion the Board's Strip sits under the stage's step card: the scenes as ribbons, every shot a frame as
 * long as it runs with the picture this stage is about in it (the still on Still, the clip on Motion, the sketch before
 * either), its state in one word, how far it has come (sketch ▸ still ▸ clip ▸ in the cut), and a frame being drawn or
 * animated says so live. Choosing a frame opens that shot on the stage: the dock's one action, and it writes nothing.
 * It folds to one line, remembered in this browser only.
 */
export function ProductionFilmstrip({ project, selectedShotId, onSelect, lens = "still" }: {
  project: Project;
  selectedShotId: string | null;
  onSelect: (shotId: string) => void;
  /** Which picture each frame shows: the still (Still, References) or the clip (Motion). */
  lens?: "still" | "motion";
}) {
  /* Only a Film has a Director plan to read. Elsewhere the dock owns no conversation subscription (a Still or Motion page
     of any other project kept one stream: its render's progress). On a Film it shares the panel's one subscription. */
  const conversation = useDirectorConversation(project.id, directorUsesFilmPlanning(project));
  const preview = filmPlanPreview({ artifacts: conversation.snapshot?.state?.artifacts });
  const panels = project.storyboardBoard?.panels ?? [];
  const sequence = currentEditSequence(project.editor);
  const timeline = filmTimeline({ preview, panels, shots: project.shots, sequence });
  const dock = filmDock({ timeline, shots: project.shots, panels, lens, sequence });
  const span = Math.max(dock.totalSeconds, 1);
  const pct = (seconds: number) => `${(Math.max(0, Math.min(span, seconds)) / span) * 100}%`;
  const selected = dock.slots.find((slot) => slot.shot?.id === selectedShotId) ?? null;

  const [collapsed, setCollapsed] = useState(readCollapsed);
  function fold(next: boolean) {
    setCollapsed(next);
    try { window.localStorage.setItem(COLLAPSED_KEY, next ? "1" : "0"); } catch { /* the fold is a convenience; it holds for this visit */ }
  }
  /* The chosen frame stays in view: choosing a shot elsewhere scrolls the strip to it. */
  const stripRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const strip = stripRef.current;
    if (!strip || !selectedShotId || collapsed) return;
    if (!/^[\w-]+$/.test(selectedShotId)) return;
    strip.querySelector(`[data-dock-shot="${selectedShotId}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [selectedShotId, collapsed]);

  const sceneCount = dock.ribbons.filter((ribbon) => ribbon.kind === "plan").length;
  return (
    <nav aria-label="The film, docked" data-production-filmstrip="" data-dock-lens={lens} data-dock-source={dock.source} data-dock-collapsed={collapsed ? "" : undefined}
      className={cn("zb-dock relative isolate min-w-0 overflow-hidden rounded-xl border border-line", collapsed ? "h-10" : null)}>
      <header className="flex h-[2.375rem] min-w-0 items-center gap-x-4 px-3">
        <SectionLabel as="span" className="shrink-0 text-accent">The film</SectionLabel>
        <span className="hidden shrink-0 font-mono text-2xs tabular-nums text-muted sm:inline">
          {sceneCount > 0 ? `${sceneCount} scene${sceneCount === 1 ? "" : "s"} · ` : ""}{dock.slots.length} shot{dock.slots.length === 1 ? "" : "s"} · {filmPlanClock(dock.totalSeconds)}
        </span>
        {collapsed
          ? <span aria-hidden className="relative h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-line/60">
            {dock.slots.map((slot) => <span key={slot.key} className={cn("absolute inset-y-0 border-r border-black/70", slot.shot?.id === selectedShotId ? "bg-accent" : "bg-(--sc) opacity-70")}
              style={{ left: pct(slot.startSeconds), width: pct(slot.seconds), ...sceneColor(slot.ribbon, dock.ribbons[slot.ribbon]?.kind ?? "plan") }} />)}
          </span>
          : <FilmTallyBar shots={project.shots} className="hidden min-w-0 flex-1 md:flex" />}
        <span className="ml-auto hidden shrink-0 text-2xs text-muted lg:inline">{lens === "motion" ? "Showing each shot's clip" : "Showing each shot's still"}</span>
        <button type="button" aria-expanded={!collapsed} aria-controls="zb-dock-strip" onClick={() => fold(!collapsed)}
          title={collapsed ? "Show the film's frames" : "Fold the film to one line"}
          className="focusable ml-auto grid size-7 shrink-0 place-items-center rounded-md text-muted ring-1 ring-line hover:text-fg hover:ring-line-strong lg:ml-0">
          <span aria-hidden className={cn("text-xs leading-none transition-transform", collapsed ? "rotate-180" : null)}>▾</span>
          <span className="sr-only">{collapsed ? "Show the film's frames" : "Fold the film"}</span>
        </button>
      </header>
      {!collapsed && <div id="zb-dock-strip" ref={stripRef} className="zb-ft-strip min-w-0 overflow-x-auto px-3 pb-2">
        <div className="relative" style={{ width: `max(100%, ${Math.ceil(span * MIN_PX_PER_SECOND)}px)` }}>
          <div className="relative h-4">
            {dock.ribbons.map((ribbon) => <span key={ribbon.index} data-dock-ribbon={ribbon.number ?? ribbon.kind}
              title={`${ribbon.number !== null ? `Scene ${ribbon.number} · ` : ""}${ribbon.title} · ${filmPlanClock(ribbon.seconds)}`}
              className={cn("zb-ft-ribbon @container absolute inset-y-0 flex min-w-0 items-center gap-1.5 overflow-hidden rounded-md pl-2.5 pr-1.5 text-2xs font-semibold text-fg/90",
                ribbon.kind !== "plan" && "zb-dock-aside")}
              style={{ left: pct(ribbon.startSeconds), width: `calc(${pct(ribbon.seconds)} - 3px)`, ...sceneColor(ribbon.index, ribbon.kind) }}>
              {ribbon.number !== null && <span className="shrink-0 font-mono text-3xs text-(--sc)">{String(ribbon.number).padStart(2, "0")}</span>}
              <span className="hidden min-w-0 truncate @min-[3.5rem]:inline">{ribbon.title}</span>
              <span className="ml-auto hidden shrink-0 font-mono text-3xs font-normal text-muted @min-[9rem]:inline">{filmPlanClock(ribbon.seconds)}</span>
            </span>)}
          </div>
          <ol aria-label="Shots in film order" className="relative mt-1 h-[4.25rem]">
            {dock.slots.map((slot) => <li key={slot.key} className="absolute inset-y-0 pr-[3px]"
              style={{ left: pct(slot.startSeconds), width: pct(slot.seconds), ...sceneColor(slot.ribbon, dock.ribbons[slot.ribbon]?.kind ?? "plan") }}>
              {slot.shot
                ? <DockFrame slot={slot} shot={slot.shot} lens={lens} selected={slot.key === selected?.key} onChoose={() => onSelect(slot.shot!.id)} />
                : <UnbuiltFrame slot={slot} />}
            </li>)}
          </ol>
        </div>
      </div>}
    </nav>
  );
}

/** One frame: the stage's picture repeated along it, as a film runs; its number, state, length and way to the cut. */
function DockFrame({ slot, shot, lens, selected, onChoose }: { slot: Slot; shot: Shot; lens: "still" | "motion"; selected: boolean; onChoose: () => void }) {
  const state = shotProductionState(shot);
  const steps = FILM_SLOT_STEPS.map((step) => `${STEP_WORDS[step]} ${slot.steps[step] === "done" ? "done" : slot.steps[step] === "working" ? "on the GPU" : slot.steps[step] === "failed" ? "failed" : "not yet"}`).join(" · ");
  const picture = slot.picture;
  const empty = !picture.ref;
  return (
    <button type="button" onClick={onChoose} aria-pressed={selected} data-dock-shot={shot.id}
      aria-label={`Shot ${slot.number}, ${shot.label}, ${filmPlanSeconds(slot.seconds)}, ${state.label}. ${steps}`}
      title={`${String(slot.number).padStart(2, "0")} · ${shot.label} · ${filmPlanSeconds(slot.seconds)} · ${state.label}\n${steps}`}
      className={cn("focusable group @container relative block h-full w-full overflow-hidden rounded-lg bg-black text-left transition",
        selected ? "z-[1] ring-2 ring-accent shadow-[0_0_22px_-4px_var(--color-accent)]" : "ring-1 ring-white/10 hover:ring-line-strong")}>
      {empty
        ? <span data-dock-picture="none" className="absolute inset-0 grid place-items-center bg-linear-to-br from-panel-2 to-bg px-1 text-center text-3xs uppercase tracking-wider text-muted">
          {lens === "motion" && shot.keyframe ? "No clip yet" : "No still yet"}</span>
        : <span data-dock-picture={picture.kind} className={cn("absolute inset-0 block bg-repeat-x", picture.kind === "sketch" && "opacity-75 saturate-50")}
          style={{ backgroundImage: `url(${viewUrl(picture.ref!, { width: 320 })})`, backgroundSize: "auto 100%" }} />}
      {state.live && <span aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden"><span className="zb-prod-scan absolute inset-y-0 -left-1/2 w-1/2 bg-linear-to-r from-transparent via-accent/35 to-transparent" /></span>}
      <span aria-hidden className="pointer-events-none absolute inset-0 bg-linear-to-b from-black/45 via-transparent to-black/75" />
      <span aria-hidden className="zb-prod-sprockets pointer-events-none absolute inset-x-0 top-0 h-2.5 bg-black/60" />
      <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-0.5 bg-(--sc)" />
      <span className="absolute left-1 top-3 rounded bg-black/70 px-1 font-mono text-3xs font-bold leading-4 text-accent">{String(slot.number).padStart(2, "0")}</span>
      <span className="absolute right-1 top-3 hidden @min-[6.5rem]:block"><StateChip state={state} className="px-1.5 py-0 text-3xs" /></span>
      {lens === "motion" && shot.clip && <span aria-hidden className="absolute left-7 top-3 grid size-4 place-items-center rounded-full bg-black/70 text-[8px] text-fg ring-1 ring-brand-magenta/70">▶</span>}
      <span className="absolute bottom-2.5 left-1 right-9 hidden truncate text-3xs font-medium leading-4 text-fg/90 @min-[7rem]:block">{shot.label}</span>
      <span className="absolute bottom-2.5 right-1 hidden rounded bg-black/70 px-1 font-mono text-3xs leading-4 text-fg @min-[3.5rem]:block">{filmPlanSeconds(slot.seconds).replace(" s", "s")}</span>
      <span aria-hidden className="absolute inset-x-1 bottom-1 flex gap-px">
        {FILM_SLOT_STEPS.map((step) => <span key={step} data-step={step} data-mark={slot.steps[step]}
          className={cn("h-1 flex-1 rounded-full", slot.steps[step] === "done" ? STEP_TONE[step] : slot.steps[step] === "working" ? cn(STEP_TONE[step], "zb-prod-pulse") : slot.steps[step] === "failed" ? "bg-danger" : "bg-white/15")} />)}
      </span>
    </button>
  );
}

/** A planned shot not built yet: its time on the film, and nothing to open on this stage until Board builds it. */
function UnbuiltFrame({ slot }: { slot: Slot }) {
  return (
    <span data-dock-unbuilt="" title={`${String(slot.number).padStart(2, "0")} · ${slot.title || `Shot ${slot.number}`} · not built yet: Board builds it`}
      className={cn(WELL, "relative block h-full w-full overflow-hidden rounded-lg border-dashed")}>
      {slot.picture.ref && <span className="absolute inset-0 block bg-repeat-x opacity-30 grayscale" style={{ backgroundImage: `url(${viewUrl(slot.picture.ref, { width: 320 })})`, backgroundSize: "auto 100%" }} />}
      <span className="absolute left-1 top-3 font-mono text-3xs text-muted">{String(slot.number).padStart(2, "0")}</span>
      <span className="absolute inset-x-1 bottom-1.5 truncate text-3xs uppercase tracking-wider text-muted">not built</span>
    </span>
  );
}
