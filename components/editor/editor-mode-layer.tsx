"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { SectionLabel, WELL } from "@/components/ui/primitives";
import { EditSequenceEditor, type SequenceEditorCompanionActions } from "@/components/editor/edit-sequence-editor";
import { EditorLensPanels } from "@/components/editor/editor-lens-panels";
import { FilmEditor, type FilmEditorSlots } from "@/components/editor/film-editor";
import { StartCutAction } from "@/components/editor/start-cut-action";
import { TakeCompare } from "@/components/editor/take-compare";
import { FilmLanesPanel } from "@/components/editor/film-lanes";
import { ShotTakeStack } from "@/components/production/take-stack";
import { FilmPanelSketch } from "@/components/storyboard/film-panel-sketch";
import { currentEditSequence } from "@/lib/projects/edit-sequence-state";
import { shotNumber, shotNumberLabel } from "@/lib/projects/shot-number";
import type { DirectorEditSequenceContext } from "@/lib/director/edit-sequence-types";
import type { FilmEditorView, FilmTimelineLens } from "@/lib/projects/film-timeline";
import type { Character, Location, Project, Shot } from "@/lib/projects/types";
import { cn } from "@/lib/utils";


/**
 * EDITOR MODE (spec §1.3 and §6.3, P5): the film full screen, over the stage it was opened from. A layer, not a modal: the
 * page beneath keeps polling, so renders keep landing, and closing it (Esc, or Dock) returns to the same stage and shot.
 * Its main view is the whole film at every stage (`FilmEditor`, P10): the Cut panel, the monitor, the shot inspector and
 * the timeline, sketch, still and clip side by side, with Start the cut in its bar while the film has none. One press
 * away the lens leads it (P9, `EditorLensPanels`): "Lens", a Board, Still or Motion stage chip, or a pick in the film's
 * lanes (owner, 2026-11-22: the chips "do not do [anything]"; the lens now follows the pick). Still and Motion compare the
 * chosen shot's takes with their receipts, Board shows its sketch and words, and Edit is the cut (its tracks, Program, the
 * inspector and, beside Program, the shot's clip takes) or, before one exists, the film end to end; under every lens the
 * film as lanes. The Edit chip returns to the whole film. `view` is the workspace's, kept in the address with the lens.
 */
export function EditorModeLayer({ project, characters = [], locations = [], lens, view, shot, onLens, onClose, onSelectShot, onShotUpdated, onProjectUpdated, onOpenHelp, onOpenStage, staleSketchPanelIds,
  directorCompanion, directorCollapsed, onContextReader, reviewTarget, onCompanionActions, slots }: {
  project: Project; characters?: readonly Character[]; locations?: readonly Location[]; lens: FilmTimelineLens; view?: FilmEditorView; shot: Shot | null;
  onLens: (lens: FilmTimelineLens, view?: FilmEditorView) => void; onClose: () => void; onSelectShot: (shotId: string) => void;
  onShotUpdated: (shot: Shot) => void; onProjectUpdated: (project: Project) => void; onOpenHelp: () => void;
  /** P9: close Editor mode on a stage with this shot chosen (where a still or a clip is made). */
  onOpenStage?: (stage: "still" | "motion", shotId: string) => void;
  staleSketchPanelIds?: readonly string[];
  directorCompanion?: ReactNode; directorCollapsed?: boolean;
  onContextReader?: (reader: (() => DirectorEditSequenceContext | null) | null) => void;
  reviewTarget?: { id: number; context: DirectorEditSequenceContext | null } | null;
  onCompanionActions?: (actions: SequenceEditorCompanionActions | null) => void;
  /** Parts the film editor hosts in its own places (its take section, the film lanes): see `FilmEditorSlots`. */
  slots?: FilmEditorSlots;
}) {
  const root = useRef<HTMLElement | null>(null);
  /* The page under the layer does not scroll while it is open; it scrolls again, where it was, when the layer closes. */
  useEffect(() => {
    if (typeof document === "undefined" || !document.documentElement?.style) return;
    const style = document.documentElement.style, previous = style.overflow;
    style.overflow = "hidden";
    root.current?.focus?.();
    return () => { style.overflow = previous; };
  }, []);
  const sequence = currentEditSequence(project.editor);
  /* P9's parts in the whole film's own places: Compare (with its receipts, Pick and Use in the cut) in the inspector's take
     section, and the film's lanes as the timeline's Strip. */
  const hosted: FilmEditorSlots = slots ?? {
    takeSection: (context) => <TakeCompare key={`${context.shot.id}:${context.compareLens}`} project={project} shot={context.shot} lens={context.compareLens} command={context.command}
      onCommandDone={context.onCommandDone} onShotUpdated={onShotUpdated} onProjectUpdated={onProjectUpdated} newTake={context.newTake}
      onOpenStage={onOpenStage ? (stage) => onOpenStage(stage, context.shot.id) : undefined} />,
    lanes: (context) => <FilmLanesPanel project={project} shot={shot} lens={lens} staleSketchPanelIds={staleSketchPanelIds} onSelect={(shotId, next) => { onSelectShot(shotId); context.onOpenLens(next); }} />,
  };
  const panel = shot?.storyboardPanelId ? project.storyboardBoard?.panels.find(row => row.id === shot.storyboardPanelId) ?? null : null;
  const aside = <div className="zb-ed-lens flex h-full min-h-0 flex-col gap-3 overflow-y-auto p-3" data-editor-lens={lens}>
    <div className="min-w-0 space-y-0.5"><SectionLabel as="h3" className="text-accent">{lens === "board" ? "Board" : lens === "still" ? "Still" : lens === "motion" ? "Motion" : "Edit"} lens</SectionLabel>
      {shot && <p className="truncate text-sm font-semibold text-fg"><span className="mr-1.5 font-mono text-xs text-muted">{shotNumberLabel(shotNumber(shot, project.shots))}</span>{shot.label}</p>}
      {shot && <p className="truncate text-2xs text-muted">{[shot.sceneNumber ? `Scene ${shot.sceneNumber}` : null, `${shot.durationSeconds.toFixed(1)} s planned`].filter(Boolean).join(" · ")}</p>}</div>
    {!shot ? <p className="text-xs text-muted">Select a clip in the cut and its shot&apos;s {lens === "board" ? "sketch and words" : "takes"} appear here.</p>
      : lens === "board" ? <div className="space-y-2 text-xs" data-lens-board="">
        {/* The sketch, or the press that draws it where it is not drawn yet (issue #255): never a dead "No sketch drawn yet". */}
        {panel ? <FilmPanelSketch projectId={project.id} panel={panel} stale={(staleSketchPanelIds ?? []).includes(panel.id)} label={`${shot.label} sketch`}
          onBoardChanged={(board) => onProjectUpdated({ ...project, storyboardBoard: board })} />
          : <span className={cn(WELL, "relative block aspect-video overflow-hidden")}>
            <span className="absolute inset-0 grid place-items-center text-2xs text-muted">Not built from a board panel</span>
          </span>}
        {panel?.beat && <p className="font-medium text-fg">{panel.beat}</p>}
        {panel?.motion && <p className="text-muted">{panel.motion}</p>}
        <p className="text-2xs text-muted">The plan changes on Board, as a draft you accept; the cut never follows it by itself.</p>
      </div>
      : <ShotTakeStack key={`${shot.id}:${lens}`} project={project} shot={shot} lens={lens === "still" ? "still" : "motion"} onShotUpdated={onShotUpdated} className="zb-ed-takes" />}
  </div>;
  return <section ref={root} tabIndex={-1} aria-label="Editor mode" data-editor-mode={lens} className="zb-ed-layer fixed inset-0 z-[60] flex flex-col overscroll-contain outline-none">
    {/* THE ONE MOUNT POINT: the whole film (P10), which holds the lens and the film's lanes (P9) one press away, and the
        cut's own editor at the Edit lens once a cut exists. */}
    <FilmEditor project={project} characters={characters} locations={locations} lens={lens} view={view} shot={shot} onLens={onLens} onClose={onClose} onSelectShot={onSelectShot}
      onShotUpdated={onShotUpdated} onProjectUpdated={onProjectUpdated} onOpenHelp={onOpenHelp} slots={hosted}
      startCut={!sequence ? <StartCutAction project={project} onProjectUpdated={onProjectUpdated} onStarted={() => onLens("edit", "lens")} /> : null}
      lensView={<EditorLensPanels project={project} shot={shot} lens={lens} onLens={onLens} onSelectShot={onSelectShot} onShotUpdated={onShotUpdated} onProjectUpdated={onProjectUpdated}
        onOpenStage={onOpenStage} staleSketchPanelIds={staleSketchPanelIds} director={lens === "edit" && sequence ? undefined : directorCompanion}
        renderCut={lens === "edit" && sequence ? (onCutHandle) => <EditSequenceEditor key={project.id} project={project} onProjectUpdated={onProjectUpdated} layer aside={aside} onSelectShot={onSelectShot}
          directorCompanion={directorCompanion} directorCollapsed={directorCollapsed} onContextReader={onContextReader} reviewTarget={reviewTarget} onCompanionActions={onCompanionActions} onCutHandle={onCutHandle} /> : null} />} />
  </section>;
}
