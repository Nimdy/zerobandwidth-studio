"use client";

import { useEffect, useState } from "react";
import { Button, overlaySurface, PanelTitle, Segmented, SectionLabel } from "@/components/ui/primitives";
import { directorConversationRequestId as editSequenceId } from "@/components/director/use-director-conversation";
import { fetchShotTakeRuns } from "@/lib/api-client";
import { editAiTakeKind } from "@/lib/projects/edit-ai-operations";
import type { EditFit, EditSequence, EditSequencePlan } from "@/lib/projects/edit-sequence";
import type { EditSourceCandidate } from "@/lib/projects/edit-sequence-state";
import { editNewClipSound, editPlanMoved, editPlanMovedBatch, editTakeSwapSoundWords, editTakeUpdateBatch, editTakeUpdates } from "@/lib/projects/edit-sequence-updates";
import type { Project } from "@/lib/projects/types";
import type { EditCommandsOwner } from "@/components/editor/edit-sequence-inspector";
import { cn } from "@/lib/utils";

/** Where an inserted shot's sound goes, as a new cut places it (`editNewClipSound`). */
const insertSoundWords = (shot: Parameters<typeof editNewClipSound>[0], hasAudio: boolean) => {
  if (!hasAudio) return " Its take has no sound.";
  const sound = editNewClipSound(shot);
  return sound.dialogue ? " Its line plays on A5 · Dialogue." : sound.gain ? " Its sound plays on A1, kept by the shot's own choice." : " Its sound comes in on A1, muted until you keep it.";
};

/**
 * "NEWER TAKE" AND "PLAN MOVED" (spec §3 "Pick" and §4.1, P5). A new take or a plan change never edits the cut: this line
 * says what has moved since the cut was made, and its review lists every change with a box to keep or leave it. One press
 * applies the chosen changes as one command batch: one request, one history entry, one undo. A take the batch needs that
 * the sequence has not frozen yet is imported by the same request (a swap) or, for a new shot whose length must be read
 * from its frozen take first, by its own import before (it changes nothing in the cut).
 */
export function EditSequenceUpdates({ project, sequence, plan, candidates, busy, onCommands, onImport }: {
  project: Project; sequence: EditSequence; plan: EditSequencePlan; candidates: readonly EditSourceCandidate[]; busy: boolean;
  onCommands: EditCommandsOwner;
  onImport: (sourceKey: string) => Promise<boolean>;
}) {
  const takes = editTakeUpdates(project.shots, sequence, candidates);
  const moved = editPlanMoved(project.shots, sequence, plan, candidates);
  const [open, setOpen] = useState(false);
  const [skipTakes, setSkipTakes] = useState<readonly string[]>([]);
  const [fit, setFit] = useState<EditFit>("ripple");
  const [reorder, setReorder] = useState(true);
  const [skipInserts, setSkipInserts] = useState<readonly string[]>([]);
  const [lifts, setLifts] = useState<readonly string[]>([]);
  const [failure, setFailure] = useState<string | null>(null);
  /* P7: what each newer take IS (a bridge, slow motion, an effect), read from its Run's package when the review opens. */
  const [kinds, setKinds] = useState<Readonly<Record<string, string | null>>>({});
  const asked = takes.flatMap(row => row.to.takeRunId ? [`${row.shotId}:${row.to.takeRunId}`] : []).join("|");
  useEffect(() => {
    if (!open || !asked) return;
    let live = true;
    for (const key of asked.split("|")) {
      const [shotId, runId] = key.split(":");
      if (runId in kinds) continue;
      void fetchShotTakeRuns(project.id, shotId)
        .then(runs => { if (live) setKinds(current => ({ ...current, [runId]: editAiTakeKind(runs.find(run => run.runId === runId)?.packageId) })); })
        .catch(() => { /* A label only: the review works without it. */ });
    }
    return () => { live = false; };
  }, [open, asked, project.id]);
  const planCount = moved.missing.length + (moved.reorder ? 1 : 0) + moved.gone.length;
  if (!takes.length && !planCount) return null;
  const toggle = (list: readonly string[], id: string) => list.includes(id) ? list.filter(row => row !== id) : [...list, id];
  const chosenTakes = takes.filter(row => !skipTakes.includes(row.instanceId));
  const inserts = moved.missing.filter(row => !skipInserts.includes(row.shot.id));
  const toImport = inserts.filter(row => !row.imported);
  const planChanges = (reorder && moved.reorder ? 1 : 0) + inserts.length + lifts.length;
  const words = [
    takes.length ? `${takes.length === 1 ? `Newer take: ${takes[0].shotNumber}` : `Newer takes: ${takes.length} shots`}` : null,
    moved.missing.length ? `Plan moved: ${moved.missing.length} new shot${moved.missing.length === 1 ? "" : "s"}${moved.missing[0].afterLabel ? ` after ${moved.missing[0].afterLabel}` : " at the start"}` : null,
    moved.reorder ? "the plan's order differs" : null,
    moved.gone.length ? `${moved.gone.length} shot${moved.gone.length === 1 ? "" : "s"} gone from the project` : null,
  ].filter(Boolean).join(" · ");

  async function applyTakes() {
    setFailure(null);
    const batch = editTakeUpdateBatch(sequence, chosenTakes, fit, editSequenceId), sound = editTakeSwapSoundWords(batch.sound);
    if (await onCommands(batch.commands, `${chosenTakes.length === 1 ? `Use ${chosenTakes[0].shotNumber}'s take` : `Use ${chosenTakes.length} shots' takes`}${sound ? `; ${sound}` : ""}`, batch.imports)) setOpen(false);
  }
  async function applyPlan() {
    setFailure(null);
    if (toImport.length) {
      for (const row of toImport) if (!await onImport(row.candidate.key)) { setFailure(`${row.shot.label}'s take could not be imported. Nothing in the cut changed.`); return; }
      return;
    }
    try {
      const commands = editPlanMovedBatch(sequence, moved, { reorder: reorder && !!moved.reorder, insert: inserts.map(row => row.shot.id), lift: lifts }, editSequenceId);
      if (!commands.length) return;
      if (await onCommands(commands, "Follow the plan")) { setOpen(false); setLifts([]); }
    } catch (cause) { setFailure(cause instanceof Error ? cause.message : "These changes could not be applied together."); }
  }

  return <div className="relative min-w-0" data-cut-updates="">
    <button type="button" aria-expanded={open} aria-controls="cut-updates-review" onClick={() => setOpen(value => !value)}
      className="zb-ed-update focusable flex min-w-0 max-w-xl items-center gap-2 rounded-full px-3 py-1 text-2xs font-medium">
      <span aria-hidden className="zb-ed-update-dot size-1.5 shrink-0 rounded-full" />
      <span className="truncate">{words}</span>
      <span className="shrink-0 font-semibold">Review update ▸</span>
    </button>
    {open && <section id="cut-updates-review" role="dialog" aria-label="Review the update to the cut" className={cn(overlaySurface(), "zb-ft-pop absolute left-0 top-full z-50 mt-2 w-[min(36rem,80vw)] space-y-4 p-4 text-xs")}>
      <div className="flex items-start justify-between gap-3"><div><PanelTitle as="h3">The cut, against the plan and the takes</PanelTitle>
        <p className="mt-1 text-2xs text-muted">Nothing changes until you apply. Each apply is one entry in the cut's history: one undo.</p></div>
        <Button size="xs" variant="ghost" aria-label="Close the update review" onClick={() => setOpen(false)}>✕</Button></div>
      {takes.length > 0 && <div className="space-y-2" data-update-takes="">
        <SectionLabel as="h4">The shots' own takes</SectionLabel>
        <ul className="space-y-1.5">{takes.map(row => <li key={row.instanceId}><label className="flex items-start gap-2">
          <input type="checkbox" aria-label={`Use ${row.shotLabel}'s take`} checked={!skipTakes.includes(row.instanceId)} onChange={() => setSkipTakes(list => toggle(list, row.instanceId))} className="mt-0.5" />
          <span className="min-w-0"><span className="font-medium text-fg">{row.shotNumber} {row.shotLabel}</span>
            <span className="block truncate text-2xs text-muted">The cut plays {row.from.label}{row.from.clipRunId ? ` (Run ${row.from.clipRunId.slice(0, 8)})` : " (no receipt)"} · the shot's take is {row.to.takeRunId ? `Run ${row.to.takeRunId.slice(0, 8)}` : row.to.wholeTake ? "its piece of one take of several shots, played whole" : "a take with no Run behind it"}{row.to.takeRunId && kinds[row.to.takeRunId] ? `, ${kinds[row.to.takeRunId]}` : ""}{row.imported ? "" : " · imported by this edit"}</span></span>
        </label></li>)}</ul>
        <p className="text-2xs text-muted" data-update-takes-sound="">A new take&apos;s sound comes in muted until you keep it: this cut has not heard it. A take that speaks its shot&apos;s line plays on A5 · Dialogue.</p>
        <Segmented label="When a take's length differs" size="xs" value={fit} onChange={setFit} options={[{ id: "ripple", label: "Ripple the cut" }, { id: "keep-length", label: "Keep each length" }]} />
        <Button size="sm" variant="primary" disabled={busy || !chosenTakes.length} onClick={() => void applyTakes()}>Use {chosenTakes.length} take{chosenTakes.length === 1 ? "" : "s"} in the cut</Button>
      </div>}
      {planCount > 0 && <div className="space-y-2" data-update-plan="">
        <SectionLabel as="h4">The plan</SectionLabel>
        <ul className="space-y-1.5">
          {moved.reorder && <li><label className="flex items-start gap-2"><input type="checkbox" aria-label="Play the shots in the plan's order" checked={reorder} onChange={() => setReorder(value => !value)} className="mt-0.5" />
            <span>Play the shots in the plan's order <span className="block text-2xs text-muted">The clips move to their places; dissolves at moved cuts become cuts.</span></span></label></li>}
          {moved.missing.map(row => <li key={row.shot.id}><label className="flex items-start gap-2"><input type="checkbox" aria-label={`Insert ${row.shot.label}`} checked={!skipInserts.includes(row.shot.id)} onChange={() => setSkipInserts(list => toggle(list, row.shot.id))} className="mt-0.5" />
            <span>Insert {row.shotNumber} {row.shot.label} {row.afterLabel ? `after ${row.afterLabel}` : "at the start"}<span className="block text-2xs text-muted">Its selected take, whole; what follows moves on.{row.imported ? "" : " Its take is imported first."}{insertSoundWords(row.shot, row.imported?.hasAudio ?? true)}</span></span></label></li>)}
          {moved.gone.map(row => <li key={row.instanceId}><label className="flex items-start gap-2"><input type="checkbox" aria-label={`Lift ${row.label}`} checked={lifts.includes(row.instanceId)} onChange={() => setLifts(list => toggle(list, row.instanceId))} className="mt-0.5" />
            <span>Lift {row.label} <span className="block text-2xs text-muted">Its shot is no longer in the project. Left in the cut unless you tick it; its media is kept either way.</span></span></label></li>)}
        </ul>
        <Button size="sm" variant="primary" disabled={busy || !planChanges} onClick={() => void applyPlan()}>
          {toImport.length ? `Import ${toImport.length} take${toImport.length === 1 ? "" : "s"} first` : `Apply ${planChanges} change${planChanges === 1 ? "" : "s"}`}</Button>
        {toImport.length > 0 && <p className="text-2xs text-muted">Importing freezes each take's exact bytes into the sequence. Nothing in the cut changes until you apply.</p>}
      </div>}
      {failure && <p role="alert" className="text-2xs text-danger">{failure}</p>}
    </section>}
  </div>;
}
