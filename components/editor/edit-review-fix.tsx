"use client";

import { useState } from "react";
import { Button, PANEL_2, PanelTitle, Spinner } from "@/components/ui/primitives";
import { ShotTakeStack } from "@/components/production/take-stack";
import { RenderCostChip } from "@/components/production/render-cost-chip";
import { ShotExtendTake } from "@/components/shot-extend-take";
import { ShotRetakeTake } from "@/components/shot-retake-take";
import { patchShot, renderAllShots } from "@/lib/api-client";
import { editNewTakeRequests } from "@/lib/projects/edit-ai-operations";
import type { Project, Shot } from "@/lib/projects/types";
import { shotNumber } from "@/lib/projects/shot-number";
import { cn, randomSeed } from "@/lib/utils";

/**
 * REVIEW AND FIX (owner, 2026-12-08: "the editor step should be focused on retakes ... and then the editor mode should be
 * the main edit"): beside the Director's player, the shot under the playhead and the ways to mend it, each a new take
 * beside the one the cut plays. New take is the whole shot again on a fresh clip seed; Takes lists every take it has had
 * (Use this take makes one the shot's own); Make this shot longer carries it on past its last frame; Retake a stretch
 * redraws a bad stretch (a hand, a face) or the ending, pictures only, where this machine runs it. Nothing here edits the cut: a take that lands is offered by the bar above ("Newer
 * take"), so the artist puts it in with one undoable press. Trimming, tracks and titles are Editor mode.
 */
export function EditReviewFix({ project, shot, disabled = false, onProjectUpdated, onOpenMotion, onOpenEditor }: {
  project: Project;
  shot: Shot;
  disabled?: boolean;
  onProjectUpdated: (project: Project) => void;
  onOpenMotion?: (shotId: string) => void;
  onOpenEditor?: () => void;
}) {
  const [pressing, setPressing] = useState(false);
  const [takesOpen, setTakesOpen] = useState(false);
  const [note, setNote] = useState<{ readonly tone: "good" | "danger"; readonly text: string } | null>(null);
  const rendering = shot.status === "queued" || shot.status === "rendering" || !!shot.promptId;
  const number = shotNumber(shot, project.shots), name = `Shot ${number}`;
  const onShotUpdated = (next: Shot) => onProjectUpdated({ ...project, shots: project.shots.map((row) => row.id === next.id ? next : row) });

  async function newTake() {
    if (pressing || rendering || !shot.keyframe) return;
    setPressing(true); setNote(null);
    try {
      for (const request of editNewTakeRequests(shot.id, randomSeed())) {
        if (request.kind === "patch-shot") { const result = await patchShot(project.id, request.shotId, request.body as Parameters<typeof patchShot>[2]); if (result.project) onProjectUpdated(result.project); }
        else { const result = await renderAllShots(project.id, request.phase, request.shotIds); if (result.project) onProjectUpdated(result.project); if (result.refused.length) throw new Error(result.refused.map((entry) => entry.reason).join(" ")); }
      }
      setNote({ tone: "good", text: `A new take of ${name} is queued. When it lands, the bar above offers to put it in your cut; until then the cut plays this one.` });
    } catch (cause) { setNote({ tone: "danger", text: cause instanceof Error ? cause.message : "Nothing was queued." }); }
    finally { setPressing(false); }
  }

  return <aside data-review-fix={shot.id} aria-label={`Fix ${name}`} className={cn(PANEL_2, "flex min-h-0 w-[min(380px,34vw)] shrink-0 flex-col gap-3 overflow-y-auto p-3 text-sm")}>
    <div className="space-y-1">
      <PanelTitle as="h3" className="text-base">{`Fix ${name}`}</PanelTitle>
      <p className="truncate text-xs text-muted" title={shot.label}>{shot.label}</p>
      <p className="text-xs leading-relaxed text-fg/80">Watch it through: the right person all the way, hands that hold their shape, the move it meant. Each fix below is a new take beside this one; your cut changes only when you put one in.</p>
    </div>
    {rendering && <p role="status" className="flex items-center gap-2 text-xs text-accent"><Spinner /> {`A take of ${name} is on the GPU or in line.`}</p>}
    {shot.clip && <ShotRetakeTake projectId={project.id} shot={shot} number={number} disabled={disabled || rendering} onShotUpdated={onShotUpdated} watch />}
    <div data-review-new-take="" className="space-y-1.5 rounded-lg border border-line p-2.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0"><p className="font-semibold text-fg">New take</p>
          <p className="text-xs text-muted">The whole shot again from its still and words, on a fresh seed.</p></div>
        <RenderCostChip medium="clip" lengthSeconds={shot.durationSeconds} className="shrink-0" />
      </div>
      <Button size="sm" disabled={disabled || pressing || rendering || !shot.keyframe} title={!shot.keyframe ? `${name} has no still to animate.` : undefined} onClick={() => void newTake()}>
        {pressing ? <Spinner /> : null}{`New take of ${name} · GPU`}</Button>
    </div>
    {shot.clip && <ShotExtendTake projectId={project.id} shot={shot} disabled={disabled || rendering} onShotUpdated={onShotUpdated} />}
    <div className="space-y-2">
      <Button size="sm" variant="ghost" aria-expanded={takesOpen} onClick={() => setTakesOpen((value) => !value)}>{`${takesOpen ? "Hide" : "Show"} ${name}'s takes`}</Button>
      {takesOpen && <ShotTakeStack key={shot.id} project={project} shot={shot} lens="motion" onShotUpdated={onShotUpdated} />}
    </div>
    {note && <p role="status" className={note.tone === "good" ? "text-xs text-good" : "text-xs text-danger"}>{note.text}</p>}
    <div className="mt-auto flex flex-wrap gap-2 border-t border-line pt-3">
      {onOpenMotion && <Button size="sm" variant="ghost" title="The shot's own Motion room: its words, its length and every setting" onClick={() => onOpenMotion(shot.id)}>Change its words on Motion</Button>}
      {onOpenEditor && <Button size="sm" variant="ghost" title="The same cut full screen, with its tracks: trim, move, fade, titles and sound" onClick={onOpenEditor}>Open in Editor mode</Button>}
    </div>
  </aside>;
}
