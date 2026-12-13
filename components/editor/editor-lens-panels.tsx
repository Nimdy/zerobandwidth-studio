"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Button, PANEL_2, SectionLabel, WELL } from "@/components/ui/primitives";
import { FilmLanesPanel, type FilmLanesDensity } from "@/components/editor/film-lanes";
import { TakeCompare, type CompareCommand, type CompareNewTake } from "@/components/editor/take-compare";
import { EditAiOperations, type EditAiOperationAsk } from "@/components/editor/edit-ai-operations";
import { FilmPanelSketch } from "@/components/storyboard/film-panel-sketch";
import { useCutPost } from "@/components/editor/use-cut-post";
import type { EditCutHandle } from "@/components/editor/edit-sequence-editor";
import { viewUrl } from "@/lib/api-client";
import { planEditSequence } from "@/lib/projects/edit-sequence";
import { currentEditSequence } from "@/lib/projects/edit-sequence-state";
import { cutInstanceOfShot, cutMatchFrame } from "@/lib/projects/take-compare";
import { shortcutFor, shortcutTyping, type ShortcutAction } from "@/lib/projects/workspace-shortcuts";
import type { FilmTimelineLens } from "@/lib/projects/film-timeline";
import type { Project, Shot } from "@/lib/projects/types";
import { shotNumber, shotNumberLabel, shotNumbers } from "@/lib/projects/shot-number";
import { cn } from "@/lib/utils";


/**
 * EDITOR MODE'S LENS, AND THE FILM UNDER IT (spec §6.3, P9). One mount point in the layer: on Still and Motion the chosen
 * shot's takes in Compare with their receipts; on Board its sketch and words; on Edit the cut (the layer's own editor,
 * handed in) or, before a cut exists, the film's pictures end to end and what the cut waits for. Under every lens the film
 * as lanes, Board, Still, Clip and Cut, and the GPU's line; a cell chooses its shot and lens.
 *
 * Its keys come from the one table: `[` `]` step the take in front, C cycles Compare's view (and opens Compare from Board
 * or Edit), G opens P7's New take… popover on the shot's clip in the cut (its cost and words inside; no key renders), and
 * F matches the cut's playhead: the shot under it, its take in front, at that moment. M has no row: the cut has no markers.
 */
export function EditorLensPanels({ project, shot, lens, onLens, onSelectShot, onShotUpdated, onProjectUpdated, onOpenStage, staleSketchPanelIds, director, renderCut }: {
  project: Project;
  shot: Shot | null;
  lens: FilmTimelineLens;
  onLens: (lens: FilmTimelineLens) => void;
  onSelectShot: (shotId: string) => void;
  onShotUpdated: (shot: Shot) => void;
  onProjectUpdated: (project: Project) => void;
  /** Close Editor mode on a stage, the shot chosen there. */
  onOpenStage?: (stage: "still" | "motion", shotId: string) => void;
  staleSketchPanelIds?: readonly string[];
  /** The Director, docked at the layer's edge while the cut's own editor is not on screen. */
  director?: ReactNode;
  /** The cut's editor, at the Edit lens once a cut exists; it takes Editor mode's hold for F and G. */
  renderCut?: ((onCutHandle: (handle: EditCutHandle | null) => void) => ReactNode) | null;
}) {
  const sequence = currentEditSequence(project.editor);
  const plan = useMemo(() => { try { return sequence ? planEditSequence(sequence) : null; } catch { return null; } }, [sequence]);
  const [command, setCommand] = useState<CompareCommand | null>(null);
  const [aiAsk, setAiAsk] = useState<EditAiOperationAsk | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [density, setDensity] = useState<FilmLanesDensity>("tracks");
  const [cutDensity, setCutDensity] = useState<FilmLanesDensity>("strip");
  const stamp = useRef(0);
  const cutHandle = useRef<EditCutHandle | null>(null);
  const holdCut = useCallback((handle: EditCutHandle | null) => { cutHandle.current = handle; }, []);
  const cut = useCutPost(project.id, onProjectUpdated);
  const compareLens = lens === "still" || lens === "motion";
  const cutOnScreen = !!renderCut;
  useEffect(() => { setNotice(null); }, [shot?.id, lens]);

  const instance = sequence && plan && shot ? cutInstanceOfShot(sequence, plan, shot.id) : null;
  const newTakeRefusal = !shot ? "Choose a shot first." : !sequence ? "New take… starts from the shot's clip in the cut, and there is no cut yet: a new clip is made on Motion."
    : !instance ? "The cut does not play this shot, so New take… has no clip of it to start from: a new clip is made on Motion." : null;
  const openNewTake = () => { if (instance) setAiAsk({ op: "new-take", instanceId: instance, at: ++stamp.current }); };
  const newTake: CompareNewTake = newTakeRefusal ? { refusal: newTakeRefusal } : { open: openNewTake };

  /* The keys of this lens, from the one table; the workspace answers the lens keys, Esc and the rest. */
  const keyActions = useRef<Partial<Record<ShortcutAction, () => void>>>({});
  keyActions.current = (() => {
    const compareOr = (action: "take-previous" | "take-next" | "compare") => () => {
      if (!shot) { setNotice("Choose a shot in the lanes below first."); return; }
      if (compareLens) setCommand({ action, at: ++stamp.current });
      else onLens(shot.clip ? "motion" : "still");
    };
    return {
      "take-previous": compareOr("take-previous"),
      "take-next": compareOr("take-next"),
      compare: compareOr("compare"),
      "new-take": () => {
        if (!shot) { setNotice("Choose a shot in the lanes below first."); return; }
        if (cutOnScreen && cutHandle.current) { if (!cutHandle.current.newTake(shot.id)) setNotice(newTakeRefusal ?? "The cut does not play this shot."); return; }
        if (newTakeRefusal) setNotice(newTakeRefusal); else openNewTake();
      },
      "match-frame": () => {
        if (!sequence || !plan) { setNotice("Match frame reads the cut's playhead, and there is no cut yet."); return; }
        const frame = cutHandle.current?.frame() ?? savedPlayhead(project.id);
        const match = cutMatchFrame(sequence, plan, frame);
        if (!match) { setNotice("No shot's clip lies under the cut's playhead."); return; }
        onSelectShot(match.shotId);
        onLens("motion");
        setCommand({ action: "match", at: ++stamp.current, match });
      },
    };
  })();
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.addEventListener !== "function") return;
    const target = window;
    function onKey(event: KeyboardEvent) {
      if (event.defaultPrevented || shortcutTyping(event.target)) return;
      const hit = shortcutFor(event, ["layer"]), run = hit ? keyActions.current[hit.action] : undefined;
      if (!run) return;
      event.preventDefault(); run();
    }
    target.addEventListener("keydown", onKey);
    return () => target.removeEventListener("keydown", onKey);
  }, []);

  const lanes = (compact: boolean) => <FilmLanesPanel project={project} shot={shot} lens={lens} staleSketchPanelIds={staleSketchPanelIds} compact={compact}
    density={compact ? cutDensity : density} onDensity={compact ? setCutDensity : setDensity}
    onSelect={(shotId, next) => { onSelectShot(shotId); if (next !== lens) onLens(next); }} />;
  const notes = notice && <p role="status" data-editor-notice="" className="shrink-0 truncate px-1 text-2xs text-warm" title={notice}>{notice}</p>;
  if (renderCut) return <div data-editor-panels="cut" className="flex h-full min-h-0 flex-col gap-2">
    {notes}
    <div className="shrink-0">{lanes(cutDensity === "strip")}</div>
    <div className="min-h-0 flex-1">{renderCut(holdCut)}</div>
  </div>;

  return <div data-editor-panels={lens} className="flex h-full min-h-0 gap-3">
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
      {notes}
      <div className="min-h-0 flex-1">
        {!shot ? <div className={cn(PANEL_2, "grid h-full place-items-center p-6 text-center text-sm text-muted")}>Choose a shot in the lanes below.</div>
          : compareLens ? <TakeCompare key={`${shot.id}:${lens}`} project={project} shot={shot} lens={lens} command={command} onCommandDone={(at) => setCommand((current) => current?.at === at ? null : current)}
            onShotUpdated={onShotUpdated} onProjectUpdated={onProjectUpdated} newTake={newTake} onOpenStage={onOpenStage ? (stage) => onOpenStage(stage, shot.id) : undefined} />
          : lens === "board" ? <BoardLens project={project} shot={shot} onOpenStage={onOpenStage} staleSketchPanelIds={staleSketchPanelIds} onProjectUpdated={onProjectUpdated} />
          : <BeforeTheCut project={project} onSelect={(shotId) => { onSelectShot(shotId); onLens("motion"); }} />}
      </div>
      <div className="shrink-0">{lanes(false)}</div>
    </div>
    {director && <div className="zb-edm-director min-h-0 shrink-0">{director}</div>}
    {sequence && plan && <EditAiOperations project={project} sequence={sequence} plan={plan} ask={aiAsk} busy={cut.busy} onClose={() => setAiAsk(null)} onProjectUpdated={onProjectUpdated}
      onCommands={async (commands, label, imports) => (await cut.send(() => ({ action: "commands", label, commands, ...(imports?.length ? { imports: [...imports] } : {}) }))).ok} />}
  </div>;
}

/** The cut's playhead as its editor last saved it in this browser (its view preferences), else the first frame. */
function savedPlayhead(projectId: string): number {
  try {
    const value = JSON.parse(window.localStorage.getItem(`zb-sequence-view:${projectId}`) ?? "null") as { frame?: unknown } | null;
    return typeof value?.frame === "number" && Number.isSafeInteger(value.frame) && value.frame >= 0 ? value.frame : 0;
  } catch { return 0; }
}

/**
 * Board's lens: the shot's sketch and its words. The plan changes on Board, as a draft the artist accepts; the sketch is
 * drawn here when it is not yet (issue #255), through the panel's own render route, never a dead "No sketch drawn yet".
 */
function BoardLens({ project, shot, onOpenStage, staleSketchPanelIds = [], onProjectUpdated }: { project: Project; shot: Shot; onOpenStage?: (stage: "still" | "motion", shotId: string) => void;
  staleSketchPanelIds?: readonly string[]; onProjectUpdated: (project: Project) => void }) {
  const panel = shot.storyboardPanelId ? project.storyboardBoard?.panels.find((row) => row.id === shot.storyboardPanelId) ?? null : null;
  return <section aria-label="This shot on the board" data-lens-board="" className={cn(PANEL_2, "grid h-full min-h-0 gap-4 overflow-y-auto p-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]")}>
    {panel ? <FilmPanelSketch projectId={project.id} panel={panel} stale={staleSketchPanelIds.includes(panel.id)} label={`${shot.label} sketch`}
      onBoardChanged={(board) => onProjectUpdated({ ...project, storyboardBoard: board })} className="min-w-0" />
      : <span className={cn(WELL, "relative block aspect-video min-h-0 overflow-hidden bg-black xl:aspect-auto")}>
        <span className="absolute inset-0 grid place-items-center text-xs text-muted">Not built from a board panel</span>
      </span>}
    <div className="min-w-0 space-y-3 text-sm">
      <div><SectionLabel as="h3" className="text-accent">Board</SectionLabel>
        <p className="mt-1 text-lg font-semibold text-fg"><span className="mr-2 font-mono text-sm text-muted">{shotNumberLabel(shotNumber(shot, project.shots))}</span>{shot.label}</p>
        <p className="text-xs text-muted">{[shot.sceneNumber ? `Scene ${shot.sceneNumber}` : null, `${shot.durationSeconds.toFixed(1)} s planned`].filter(Boolean).join(" · ")}</p></div>
      {panel?.beat && <p className="text-fg/90">{panel.beat}</p>}
      {panel?.motion && <p className="text-muted">{panel.motion}</p>}
      {shot.keyframe && <figure className="space-y-1"><figcaption className="text-2xs text-muted">Its still now</figcaption>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={viewUrl(shot.keyframe, { width: 640 })} alt="" className="aspect-video w-full rounded-md object-cover" /></figure>}
      <p className="text-2xs text-muted">The plan changes on Board, as a draft you accept; the cut never follows it by itself.</p>
      {onOpenStage && <Button size="sm" onClick={() => onOpenStage(shot.keyframe ? "motion" : "still", shot.id)}>Open {shot.label} on {shot.keyframe ? "Motion" : "Still"} ↗</Button>}
    </div>
  </section>;
}

/** Edit's lens before a cut exists: the plan's shots end to end, each with its picture, and what the cut waits for. */
function BeforeTheCut({ project, onSelect }: { project: Project; onSelect: (shotId: string) => void }) {
  const ordered = [...project.shots].sort((a, b) => a.index - b.index);
  const numbers = shotNumbers(project.shots), tag = (shot: Shot) => shotNumberLabel(numbers.get(shot.id) ?? shot.index);
  const withClips = ordered.filter((shot) => shot.clip).length, withStills = ordered.filter((shot) => shot.keyframe).length;
  return <section aria-label="Before the cut" data-cut-empty="" className={cn(PANEL_2, "zb-ed-start flex h-full min-h-0 flex-col gap-4 overflow-y-auto p-5 text-xs")}>
    <div className="flex min-w-0 flex-wrap items-end gap-x-6 gap-y-2">
      <div className="min-w-0 space-y-1"><SectionLabel as="h3" className="text-accent">Edit · before the cut</SectionLabel>
        <p className="max-w-3xl text-sm text-fg/90">The cut will be these shots end to end, each as long as it is planned. It starts from the bar above once clips exist; until then each picture here is the shot&apos;s still or sketch.</p></div>
      <p className="font-mono text-2xs text-muted">{withStills} of {ordered.length} with a still · {withClips} with a clip</p>
    </div>
    <ol aria-label="The plan's shots, in order" className="grid min-w-0 grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] gap-2">
      {ordered.map((shot) => {
        const sketch = shot.storyboardPanelId ? project.storyboardBoard?.panels.find((panel) => panel.id === shot.storyboardPanelId)?.art?.ref ?? null : null, picture = shot.keyframe ?? sketch;
        return <li key={shot.id} className="min-w-0">
          <button type="button" data-start-shot={shot.clip ? "clip" : "none"} onClick={() => onSelect(shot.id)} title={`${tag(shot)} ${shot.label} · ${shot.durationSeconds.toFixed(1)} s · ${shot.clip ? "has a clip" : shot.keyframe ? "a still, no clip yet" : "no still yet"}`}
            className={cn("zb-ed-start-shot focusable relative block aspect-video w-full overflow-hidden rounded-md bg-black text-left", !shot.clip && "opacity-85")}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {picture && <img src={viewUrl(picture, { width: 320 })} alt="" className={cn("absolute inset-0 h-full w-full object-cover", !shot.keyframe && "opacity-60 grayscale")} />}
            <span className="absolute left-1 top-1 rounded bg-black/75 px-1 font-mono text-3xs font-bold text-fg">{tag(shot)}</span>
            <span className={cn("absolute right-1 top-1 rounded bg-black/75 px-1 text-3xs", shot.clip ? "text-brand-magenta" : "text-muted")}>{shot.clip ? "● clip" : shot.keyframe ? "still" : sketch ? "sketch" : "—"}</span>
            <span className="absolute inset-x-1 bottom-1 flex min-w-0 items-center gap-2 rounded bg-black/70 px-1.5 text-2xs text-fg"><span className="min-w-0 flex-1 truncate">{shot.label}</span><span className="shrink-0 font-mono text-3xs text-muted">{shot.durationSeconds.toFixed(1)} s</span></span>
          </button>
        </li>;
      })}
    </ol>
    <p className="text-2xs text-muted">{withClips === 0 ? "No shot has a clip yet. Choose a shot to see its takes; a clip is made on Motion from its still, with its cost shown before the press." : `${withClips} of ${ordered.length} shots have a clip. Start the cut empty and insert them, or make the rest first to start from the plan.`}</p>
  </section>;
}
