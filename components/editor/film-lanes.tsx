"use client";

import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { Segmented, SectionLabel } from "@/components/ui/primitives";
import { useDirectorConversation } from "@/components/director/use-director-conversation";
import { useMeasuredRenderTimes } from "@/components/production/render-cost-chip";
import { viewUrl } from "@/lib/api-client";
import { COMFY_EVENTS_URL } from "@/lib/comfy/events-url";
import { filmPlanClock, filmPlanPreview, filmPlanSeconds } from "@/lib/director/film-plan-preview";
import { directorUsesFilmPlanning } from "@/lib/director/program";
import { currentEditSequence } from "@/lib/projects/edit-sequence-state";
import { filmDock } from "@/lib/projects/film-dock";
import { FILM_LANE_LENS, FILM_LANE_STAGES, filmLanes, type FilmLaneActiveRun, type FilmLaneCell, type FilmLaneQueueRow, type FilmLaneSlot, type FilmLaneStage, type FilmLanes } from "@/lib/projects/film-lanes";
import { FILM_SLOT_STEPS, filmTimeline, filmTimelineRuler, type FilmTimelineLens } from "@/lib/projects/film-timeline";
import { renderCount } from "@/lib/projects/render-cost";
import type { StoryboardPanelV1 } from "@/lib/projects/storyboard-board-types";
import type { Project, Shot } from "@/lib/projects/types";
import { cn } from "@/lib/utils";

export type FilmLanesDensity = "strip" | "tracks";
type Lanes = FilmLanes<StoryboardPanelV1, Shot>;
type Slot = FilmLaneSlot<StoryboardPanelV1, Shot>;

/* The GPU's line is read again this often while the lanes are on screen: two GETs, the ledger's and this project's. */
const GPU_POLL_MS = 4000;

/** The GPU ledger's line (`GET /api/queue`) and this project's Runs in flight (`GET …/active-work`), read while mounted. */
function useGpuLine(projectId: string): { readonly queue: readonly FilmLaneQueueRow[] | null; readonly active: readonly FilmLaneActiveRun[] | null } {
  const [line, setLine] = useState<{ queue: readonly FilmLaneQueueRow[] | null; active: readonly FilmLaneActiveRun[] | null }>({ queue: null, active: null });
  useEffect(() => {
    let live = true;
    const read = async () => {
      try {
        const [queue, active] = await Promise.all([
          fetch("/api/queue", { cache: "no-store" }).then(async (response) => response.ok ? ((await response.json()) as { items?: FilmLaneQueueRow[] }).items ?? [] : null),
          fetch(`/api/projects/${encodeURIComponent(projectId)}/active-work`, { cache: "no-store" }).then(async (response) => response.ok ? ((await response.json()) as { shots?: FilmLaneActiveRun[] }).shots ?? [] : null),
        ]);
        if (live) setLine({ queue, active });
      } catch { /* unread is not empty: the lanes keep the shots' own words for their state */ }
    };
    void read();
    const timer = setInterval(() => void read(), GPU_POLL_MS);
    return () => { live = false; clearInterval(timer); };
  }, [projectId]);
  return line;
}

/**
 * The sampler's steps of the render on the GPU now, from the relay, opened only while one of this film's shots is the one
 * rendering: the relay carries that render's steps and no other's, so a queued shot never shows another's progress.
 */
function useSamplerSteps(active: boolean): { readonly value: number; readonly max: number } | null {
  const [steps, setSteps] = useState<{ value: number; max: number } | null>(null);
  useEffect(() => {
    if (!active || typeof EventSource === "undefined") { setSteps(null); return; }
    const source = new EventSource(COMFY_EVENTS_URL);
    source.onmessage = (event) => {
      try {
        const message = JSON.parse(event.data) as { type?: string; data?: { value?: number; max?: number } };
        if (message.type === "progress" && message.data?.max) setSteps({ value: message.data.value ?? 0, max: message.data.max });
      } catch { /* a frame that does not parse moves nothing */ }
    };
    return () => source.close();
  }, [active]);
  return steps;
}

/**
 * THE FILM AS LANES, FOR ANY HOST (P9): given the project, the chosen shot and the lens, it reads the film the dock reads
 * (the plan, the board and the shots), the cut, the GPU's line and this machine's measured times, and draws them. Editor
 * mode mounts it under its lens; another surface can mount it the same way. Choosing a cell hands back its shot and lens.
 */
export function FilmLanesPanel({ project, shot, lens, onSelect, staleSketchPanelIds, density: controlled, onDensity, compact = false }: {
  project: Project;
  shot: Shot | null;
  lens: FilmTimelineLens;
  onSelect: (shotId: string, lens: FilmTimelineLens) => void;
  /** Sketches that no longer match their panel (the server's set): their Board cells say "redraw". */
  staleSketchPanelIds?: readonly string[];
  density?: FilmLanesDensity;
  onDensity?: (density: FilmLanesDensity) => void;
  compact?: boolean;
}) {
  const [own, setOwn] = useState<FilmLanesDensity>("tracks");
  const density = controlled ?? own;
  const conversation = useDirectorConversation(project.id, directorUsesFilmPlanning(project));
  const artifacts = conversation.snapshot?.state?.artifacts;
  const sequence = currentEditSequence(project.editor);
  const gpu = useGpuLine(project.id);
  const measured = useMeasuredRenderTimes();
  const lanes = useMemo(() => {
    const panels = project.storyboardBoard?.panels ?? [];
    const timeline = filmTimeline({ preview: filmPlanPreview({ artifacts }), panels, shots: project.shots, sequence, staleSketchPanelIds });
    const dock = filmDock({ timeline, shots: project.shots, panels, lens, sequence });
    return filmLanes({ dock, sequence, queue: gpu.queue, active: gpu.active, measured });
  }, [artifacts, project.storyboardBoard?.panels, project.shots, sequence, staleSketchPanelIds, lens, gpu, measured]);
  const sampler = useSamplerSteps(project.shots.some((row) => row.status === "rendering"));
  return <EditorFilmLanes lanes={lanes} density={density} onDensity={(next) => { setOwn(next); onDensity?.(next); }} lens={lens} selectedShotId={shot?.id ?? null}
    onSelect={onSelect} sampler={sampler} compact={compact} />;
}

/* A long film scrolls sideways rather than crushing its cells: no second is drawn narrower than this. */
const MIN_PX_PER_SECOND = 7;
const LABEL: Readonly<Record<FilmLaneStage, string>> = { board: "Board", still: "Still", clip: "Clip", cut: "Cut" };
const MARK: Readonly<Record<FilmLaneStage, string>> = { board: "▫", still: "■", clip: "●", cut: "▶" };
const sceneColor = (index: number, kind: string): CSSProperties => ({ "--sc": kind === "plan" ? `var(--zb-ft-scene-${(index % 5) + 1})` : "var(--color-line-strong)" }) as CSSProperties;
const two = (value: number) => String(value).padStart(2, "0");
const pct = (span: number, seconds: number) => `${(Math.max(0, Math.min(span, seconds)) / span) * 100}%`;

/**
 * THE FILM, IN EDITOR MODE (spec §6.3, P9): "THE FILM · Strip [Tracks]" at every lens. Tracks: the scenes, then one row
 * per stage (Board, Still, Clip, Cut), each shot a cell as long as it runs, saying where that stage stands for it; a queued
 * cell says its place in the GPU's line, the cell on the GPU fills with the sampler's steps. Strip: one row of the lens's
 * pictures, each with its four marks (sketch ▸ still ▸ clip ▸ in the cut). Choosing a cell chooses its shot and the lens of
 * its row; the strip keeps the lens. Above them the GPU's line for this film and for the chosen shot's scene, with this
 * machine's measured time. It reads the lanes (`filmLanes`) and writes nothing.
 */
export function EditorFilmLanes({ lanes, density, onDensity, lens, selectedShotId, onSelect, sampler, compact = false }: {
  lanes: Lanes;
  density: FilmLanesDensity;
  onDensity: (density: FilmLanesDensity) => void;
  lens: FilmTimelineLens;
  selectedShotId: string | null;
  onSelect: (shotId: string, lens: FilmTimelineLens) => void;
  /** The sampler's steps of the render on the GPU now (the relay is that render's), when one of this film's shots is it. */
  sampler: { readonly value: number; readonly max: number } | null;
  /** The cut's own tracks fill Editor mode below: the strip is one short row. */
  compact?: boolean;
}) {
  const span = Math.max(lanes.totalSeconds, 1);
  const selected = lanes.slots.find((slot) => slot.shot?.id === selectedShotId) ?? null;
  const scene = selected ? lanes.ribbons[selected.ribbon] ?? null : null;
  const sceneGpu = selected ? lanes.ribbonGpu[selected.ribbon] : null;
  const sceneWords = scene && sceneGpu ? `${scene.number !== null ? `Scene ${scene.number}` : scene.title} GPU: ${sceneGpu.stills + sceneGpu.clips === 0 ? "nothing in line"
    : [sceneGpu.stills ? renderCount("still", sceneGpu.stills) : null, sceneGpu.clips ? renderCount("clip", sceneGpu.clips) : null].filter(Boolean).join(" and ") + " in line"}` : null;
  const plans = lanes.ribbons.filter((ribbon) => ribbon.kind === "plan").length;
  const width = { width: `max(100%, calc(var(--edm-label) + ${Math.ceil(span * MIN_PX_PER_SECOND)}px))` };
  const marks = filmTimelineRuler(span);
  const laneLens = (stage: FilmLaneStage) => FILM_LANE_LENS[stage] === lens;
  return (
    <section aria-label="The film, by stage" data-editor-lanes={density} data-lanes-compact={compact ? "" : undefined} className="zb-edm-lanes flex min-h-0 min-w-0 flex-col rounded-xl">
      <header className="flex min-h-9 min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5">
        <SectionLabel as="h3" className="shrink-0 text-accent">The film</SectionLabel>
        <Segmented label="The film's density" size="xs" value={density} onChange={onDensity}
          options={[{ id: "strip", label: "Strip", title: "One row: each shot's picture at this lens, with its four marks" }, { id: "tracks", label: "Tracks", title: "A row per stage: Board, Still, Clip and Cut" }]} />
        <span className="shrink-0 font-mono text-2xs tabular-nums text-muted">{plans ? `${plans} scene${plans === 1 ? "" : "s"} · ` : ""}{lanes.slots.length} shot{lanes.slots.length === 1 ? "" : "s"} · {filmPlanClock(lanes.totalSeconds)}</span>
        <span aria-hidden className="h-4 border-l border-line" />
        <p data-gpu-line="" className={cn("min-w-0 flex-1 truncate text-2xs", lanes.gpu.stills + lanes.gpu.clips ? "text-brand-magenta" : "text-muted")}
          title={`${lanes.gpu.line}. The place in line is the ledger's own order, oldest first; a job for the model already loaded can go first. Times are this machine's measured medians.`}>{lanes.gpu.line}</p>
        {sceneWords && <span data-scene-gpu="" className="shrink-0 text-2xs text-muted">{sceneWords}</span>}
      </header>
      <div className="zb-ft-strip min-h-0 min-w-0 flex-1 overflow-x-auto overflow-y-hidden px-2 pb-2 [--edm-label:4.75rem]">
        <div className="relative" style={width}>
          {/* The ruler and the scenes ride above every density. */}
          <div className="flex h-4">
            <span className="sticky left-0 z-[2] w-(--edm-label) shrink-0 bg-panel" />
            <div aria-hidden className="relative min-w-0 flex-1">
              {marks.map((at) => <span key={at} className="absolute inset-y-0 border-l border-line/70 pl-1 font-mono text-3xs leading-4 text-muted" style={{ left: pct(span, at) }}>{filmPlanClock(at)}</span>)}
            </div>
          </div>
          <div className="flex h-5">
            <span className="sticky left-0 z-[2] flex w-(--edm-label) shrink-0 items-center bg-panel text-3xs font-semibold uppercase tracking-wider text-muted">Scenes</span>
            <div className="relative min-w-0 flex-1">
              {lanes.ribbons.map((ribbon) => <span key={ribbon.index} data-lane-ribbon={ribbon.number ?? ribbon.kind}
                title={`${ribbon.number !== null ? `Scene ${ribbon.number} · ` : ""}${ribbon.title} · ${filmPlanClock(ribbon.seconds)}`}
                className={cn("zb-ft-ribbon @container absolute inset-y-0 flex min-w-0 items-center gap-1.5 overflow-hidden rounded-md pl-2.5 pr-1.5 text-2xs font-semibold text-fg/90", ribbon.kind !== "plan" && "zb-dock-aside")}
                style={{ left: pct(span, ribbon.startSeconds), width: `calc(${pct(span, ribbon.seconds)} - 3px)`, ...sceneColor(ribbon.index, ribbon.kind) }}>
                {ribbon.number !== null && <span className="shrink-0 font-mono text-3xs text-(--sc)">{two(ribbon.number)}</span>}
                <span className="hidden min-w-0 truncate @min-[3.5rem]:inline">{ribbon.title}</span>
                <span className="ml-auto hidden shrink-0 font-mono text-3xs font-normal text-muted @min-[9rem]:inline">{filmPlanClock(ribbon.seconds)}</span>
              </span>)}
            </div>
          </div>
          {density === "tracks"
            ? FILM_LANE_STAGES.map((stage) => <div key={stage} role="group" aria-label={`${LABEL[stage]} lane`} data-lane={stage} className="mt-1 flex h-9">
              <span className={cn("sticky left-0 z-[2] flex w-(--edm-label) shrink-0 items-center gap-1.5 bg-panel pr-2 text-2xs font-semibold", laneLens(stage) ? "text-accent" : "text-muted")}
                title={`${LABEL[stage]}: choose a cell to open that shot at the ${FILM_LANE_LENS[stage]} lens`}>
                <span aria-hidden className={cn("w-3 text-center", laneLens(stage) ? "text-accent" : "text-muted/70")}>{MARK[stage]}</span>{LABEL[stage]}
              </span>
              <div className="relative min-w-0 flex-1">
                {lanes.slots.map((slot) => <LaneCell key={slot.key} slot={slot} cell={slot.cells[stage]} span={span} selected={slot.shot?.id === selectedShotId}
                  sampler={sampler} onChoose={slot.shot ? () => onSelect(slot.shot!.id, FILM_LANE_LENS[stage]) : null} />)}
              </div>
            </div>)
            : <div role="group" aria-label="Shots in film order" data-lane="strip" className={cn("mt-1 flex", compact ? "h-12" : "h-[4.5rem]")}>
              <span className="sticky left-0 z-[2] flex w-(--edm-label) shrink-0 items-center bg-panel text-2xs font-semibold text-muted">Shots</span>
              <div className="relative min-w-0 flex-1">
                {lanes.slots.map((slot) => <StripFrame key={slot.key} slot={slot} span={span} lens={lens} selected={slot.shot?.id === selectedShotId}
                  onChoose={slot.shot ? () => onSelect(slot.shot!.id, lens) : null} />)}
              </div>
            </div>}
        </div>
      </div>
    </section>
  );
}

const STATE_WORD: Readonly<Record<FilmLaneCell["state"], string>> = { done: "", missing: "—", queued: "◌", rendering: "◌", failed: "✕", redraw: "redraw", older: "earlier", unbuilt: "" };

/** One stage's cell of one shot: its picture when done, else its state in a glyph and (where the cell is wide enough) a word. */
function LaneCell({ slot, cell, span, selected, sampler, onChoose }: {
  slot: Slot; cell: FilmLaneCell; span: number; selected: boolean; sampler: { value: number; max: number } | null; onChoose: (() => void) | null;
}) {
  const share = cell.state === "rendering" && sampler && sampler.max > 0 ? Math.min(1, sampler.value / sampler.max) : null;
  const label = `${two(slot.number)} ${slot.title} · ${filmPlanSeconds(slot.seconds)} · ${cell.words}${share !== null ? ` · step ${sampler!.value}/${sampler!.max}` : ""}`;
  const place = cell.state === "queued" && cell.place ? cell.place === 1 ? "next" : `${cell.place}${cell.place === 2 ? "nd" : cell.place === 3 ? "rd" : "th"}` : null;
  const inner = <>
    {cell.picture && <span aria-hidden className={cn("absolute inset-0 bg-cover bg-center", cell.stage === "board" && "opacity-80 saturate-50", (cell.state === "queued" || cell.state === "rendering") && "opacity-45")}
      style={{ backgroundImage: `url(${viewUrl(cell.picture, { width: 320 })})` }} />}
    {share !== null && <span aria-hidden className="zb-edm-progress absolute inset-y-0 left-0" style={{ width: `${Math.round(share * 100)}%` }} />}
    {(cell.state === "rendering" || cell.state === "queued") && <span aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden"><span className="zb-prod-scan absolute inset-y-0 -left-1/2 w-1/2 bg-linear-to-r from-transparent via-brand-magenta/30 to-transparent" /></span>}
    {cell.stage === "board" && <span className="absolute left-1 top-0.5 font-mono text-3xs font-bold leading-4 text-fg/90 [text-shadow:0_1px_2px_rgb(0_0_0/0.9)]">{two(slot.number)}</span>}
    <span className="absolute inset-x-1 bottom-0.5 flex min-w-0 items-center gap-1 text-3xs leading-4">
      {STATE_WORD[cell.state] && <span aria-hidden className={cn("shrink-0", cell.state === "rendering" || cell.state === "queued" ? "text-brand-magenta" : cell.state === "failed" ? "text-danger" : cell.state === "missing" || cell.state === "unbuilt" ? "text-muted" : "text-warm")}>{STATE_WORD[cell.state]}</span>}
      {/* Narrow cells say it short ("2nd", "GPU"); wider ones in words. */}
      <span className="min-w-0 truncate font-medium text-fg/90 @min-[4.5rem]:hidden">{cell.state === "queued" ? place ?? "" : cell.state === "rendering" ? share !== null ? `${Math.round(share * 100)}%` : "GPU" : ""}</span>
      <span className="hidden min-w-0 truncate text-fg/85 @min-[4.5rem]:inline">{cell.state === "queued" ? place ? `${place} in line` : "queued"
        : cell.state === "rendering" ? share !== null ? `${Math.round(share * 100)}% · on the GPU` : "on the GPU"
        : cell.state === "failed" ? "failed" : cell.state === "unbuilt" ? "not built" : ""}</span>
    </span>
  </>;
  const className = cn("zb-edm-cell @container absolute inset-y-0 block overflow-hidden rounded-md text-left", selected && "zb-edm-cell-on");
  const style = { left: pct(span, slot.startSeconds), width: `calc(${pct(span, slot.seconds)} - 3px)` };
  return onChoose
    ? <button type="button" onClick={onChoose} aria-pressed={selected} aria-label={label} title={label} data-lane-cell={cell.stage} data-cell-state={cell.state} data-cell-shot={slot.shot?.id}
      className={cn("focusable", className)} style={style}>{inner}</button>
    : <span aria-label={label} title={label} data-lane-cell={cell.stage} data-cell-state={cell.state} className={className} style={style}>{inner}</span>;
}

const STEP_TONE: Readonly<Record<(typeof FILM_SLOT_STEPS)[number], string>> = { sketch: "bg-fg/75", still: "bg-warm", clip: "bg-brand-magenta", cut: "bg-good" };

/** One frame of the strip: the lens's picture repeated along it, its number and length, and its way to the cut. */
function StripFrame({ slot, span, lens, selected, onChoose }: { slot: Slot; span: number; lens: FilmTimelineLens; selected: boolean; onChoose: (() => void) | null }) {
  const picture = slot.dock.picture;
  const steps = slot.dock.steps;
  const label = `${two(slot.number)} ${slot.title} · ${filmPlanSeconds(slot.seconds)} · ${FILM_SLOT_STEPS.map((step) => `${step} ${steps[step] === "done" ? "done" : steps[step] === "working" ? "on the GPU" : steps[step] === "failed" ? "failed" : "not yet"}`).join(" · ")}`;
  const inner = <>
    {picture.ref ? <span aria-hidden className={cn("absolute inset-0 block bg-repeat-x", picture.kind === "sketch" && "opacity-75 saturate-50")} style={{ backgroundImage: `url(${viewUrl(picture.ref, { width: 320 })})`, backgroundSize: "auto 100%" }} />
      : <span className="absolute inset-0 grid place-items-center px-1 text-center text-3xs uppercase tracking-wider text-muted">{slot.shot ? lens === "motion" || lens === "edit" ? "no clip" : "no still" : "not built"}</span>}
    <span aria-hidden className="pointer-events-none absolute inset-0 bg-linear-to-b from-black/40 via-transparent to-black/70" />
    <span className="absolute left-1 top-0.5 font-mono text-3xs font-bold leading-4 text-accent">{two(slot.number)}</span>
    <span className="absolute bottom-2 right-1 hidden font-mono text-3xs leading-4 text-fg @min-[3.5rem]:block">{filmPlanSeconds(slot.seconds).replace(" s", "s")}</span>
    <span aria-hidden className="absolute inset-x-1 bottom-0.5 flex gap-px">
      {FILM_SLOT_STEPS.map((step) => <span key={step} data-step={step} data-mark={steps[step]} className={cn("h-1 flex-1 rounded-full", steps[step] === "done" ? STEP_TONE[step] : steps[step] === "working" ? cn(STEP_TONE[step], "zb-prod-pulse") : steps[step] === "failed" ? "bg-danger" : "bg-white/15")} />)}
    </span>
  </>;
  const className = cn("zb-edm-cell @container absolute inset-y-0 block overflow-hidden rounded-md bg-black text-left", selected && "zb-edm-cell-on");
  const style = { left: pct(span, slot.startSeconds), width: `calc(${pct(span, slot.seconds)} - 3px)` };
  return onChoose
    ? <button type="button" onClick={onChoose} aria-pressed={selected} aria-label={label} title={label} data-strip-shot={slot.shot?.id} className={cn("focusable", className)} style={style}>{inner}</button>
    : <span aria-label={label} title={label} className={cn(className, "border border-dashed border-line")} style={style}>{inner}</span>;
}
