"use client";

import { useState } from "react";
import { Badge, Button, PANEL_2, SectionLabel } from "@/components/ui/primitives";
import { FilmPlanDraftReview } from "@/components/director/reorder-proposal-card";
import { acceptFilmPlanDraft, reviewFilmPlanDraft, type FilmPlanDraftStructure } from "@/lib/api-client";
import {
  applyFilmDraftOps, filmDraftBuiltKeys, filmDraftClock, filmDraftFoundation, filmDraftIsOrderOnly, filmDraftLines, filmDraftShotLabel, filmDraftTiming,
  type FilmDraftBase, type FilmDraftOp, type FilmDraftStructure,
} from "@/lib/projects/film-plan-draft";
import { filmPlanShotBounds } from "@/lib/director/film-plan-preview";
import type { FilmPlanReview } from "@/lib/projects/planning/film-structure-edit";
import { cn } from "@/lib/utils";

type Artifacts = Parameters<typeof filmDraftFoundation>[0];
type ReviewState = { readonly mode: "draft" | "undo"; readonly loading: boolean; readonly review: FilmPlanReview | null; readonly error: string | null };

/**
 * THE ARTIST'S PLAN DRAFT, IN THE BROWSER (spec §2.2, P2). Each gesture on the Strip or a card is one group of draft
 * operations; nothing is written. The draft is applied to the accepted plan it was made against, and the timeline draws
 * its "after". Review asks the server for the exact consequences (writing nothing); Accept sends the same operations
 * with the same base, and the server records every version or none. A refusal because the plan moved since is shown,
 * and the draft is redrawn against the plan that stands, for the artist to review again.
 */
export function useFilmPlanDraft({ projectId, artifacts, panels, shots, onAccepted }: {
  projectId: string;
  artifacts: Artifacts;
  panels: readonly { readonly id: string; readonly film?: unknown }[];
  shots: readonly { readonly storyboardPanelId?: string | null; readonly film?: { readonly shotId?: string } | null }[];
  /** After an accept (or an undo): read the plan and the board again. */
  onAccepted: () => Promise<void> | void;
}) {
  const foundation = filmDraftFoundation(artifacts);
  const built = filmDraftBuiltKeys(panels, shots);
  const [groups, setGroups] = useState<readonly (readonly FilmDraftOp[])[]>([]);
  const [undone, setUndone] = useState<readonly (readonly FilmDraftOp[])[]>([]);
  const [made, setMade] = useState<{ readonly base: FilmDraftBase; readonly version: number } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [review, setReview] = useState<ReviewState | null>(null);
  const [confirmed, setConfirmed] = useState<readonly string[]>([]);
  const [busy, setBusy] = useState(false);
  const [accepted, setAccepted] = useState<{ readonly version: number; readonly projection: string | null } | null>(null);
  const [redraw, setRedraw] = useState(false);

  const ops = groups.flat();
  const before = foundation.editable ? foundation.structure : null;
  const applied = before ? applyFilmDraftOps(before, ops, built) : null;
  const after = applied?.ok ? applied.structure : null;
  const moved = !!made && foundation.editable && made.base.scenes.artifactId !== foundation.base.scenes.artifactId;

  /** One gesture: applied now, or refused with its reason (nothing kept). */
  function add(group: readonly FilmDraftOp[]): boolean {
    if (!before || !group.length) return false;
    const next = applyFilmDraftOps(before, [...ops, ...group], built);
    if (!next.ok) { setNote(next.error); return false; }
    if (!made && foundation.editable) setMade({ base: foundation.base, version: foundation.version });
    setGroups([...groups, group]); setUndone([]); setNote(null); setReview(null); setAccepted(null);
    return true;
  }
  function undo() { if (!groups.length) return; setUndone([groups[groups.length - 1], ...undone]); setGroups(groups.slice(0, -1)); setNote(null); setReview(null); if (groups.length === 1) setMade(null); }
  function redo() { if (!undone.length) return; add(undone[0]); setUndone(undone.slice(1)); }
  function discard() { setGroups([]); setUndone([]); setMade(null); setNote(null); setReview(null); setConfirmed([]); setRedraw(false); }

  function structure(mode: "draft" | "undo"): FilmPlanDraftStructure | null {
    if (mode === "undo") return foundation.editable ? { base: foundation.base, undo: true } : null;
    if (!made || !ops.length) return null;
    /* Redrawn: after a stale refusal the artist's next Review is against the plan that stands, which the tray named. */
    if (redraw && foundation.editable) { setMade({ base: foundation.base, version: foundation.version }); setRedraw(false); return { base: foundation.base, ops }; }
    return { base: made.base, ops };
  }
  /** A 409 because the plan moved since the draft: nothing was applied; the draft stays, to be redrawn on the next Review. */
  function refused(message: string) {
    if (/changed since your draft|changed while this change/.test(message)) { setRedraw(true); void onAccepted(); }
    return message;
  }
  async function openReview(mode: "draft" | "undo", confirm: readonly string[] = confirmed) {
    const request = structure(mode);
    if (!request) return;
    setReview({ mode, loading: true, review: null, error: null });
    try { const answer = await reviewFilmPlanDraft(projectId, request, confirm); setReview({ mode, loading: false, review: answer.review, error: null }); }
    catch (error) { setReview({ mode, loading: false, review: null, error: refused(error instanceof Error ? error.message : String(error)) }); }
  }
  async function accept(mode: "draft" | "undo") {
    const request = structure(mode);
    if (!request || busy) return;
    setBusy(true);
    try {
      const answer = await acceptFilmPlanDraft(projectId, request, confirmed);
      setGroups([]); setUndone([]); setMade(null); setReview(null); setConfirmed([]); setNote(null);
      setAccepted({ version: answer.scenes.version, projection: answer.projection.status === "failed" ? answer.projection.error ?? "The board could not be written." : null });
      await onAccepted();
    } catch (error) {
      const message = refused(error instanceof Error ? error.message : String(error));
      if (review) setReview({ ...review, error: message }); else setNote(message);
    } finally { setBusy(false); }
  }

  return {
    foundation, built, before, after, ops, groups, undone, made, moved, note, review, confirmed, busy, accepted,
    error: applied && !applied.ok ? applied.error : null,
    orderOnly: filmDraftIsOrderOnly(ops),
    add, undo, redo, discard, openReview, accept,
    closeReview: () => setReview(null),
    confirm: (panelId: string, on: boolean) => { const next = on ? [...new Set([...confirmed, panelId])] : confirmed.filter((id) => id !== panelId); setConfirmed(next); if (review?.review) void openReview(review.mode, next); },
    clearNote: () => setNote(null),
    say: (message: string) => setNote(message),
  };
}

/* The keyboard's and the tools' moves (spec §5.1), as draft changes on the plan as the draft has it now. */
function placeOf(structure: FilmDraftStructure, key: string) {
  const sceneAt = structure.scenes.findIndex((scene) => scene.shots.some((shot) => shot.key === key));
  return sceneAt < 0 ? null : { sceneAt, scene: structure.scenes[sceneAt], index: structure.scenes[sceneAt].shots.findIndex((shot) => shot.key === key) };
}
/** One place earlier or later; past its scene's edge, into the neighbouring scene. */
export function draftMoveShot(draft: FilmPlanDraftController, key: string, by: -1 | 1): void {
  const structure = draft.after ?? draft.before, at = structure ? placeOf(structure, key) : null;
  if (!structure || !at) return;
  const target = at.index + by;
  if (target >= 0 && target < at.scene.shots.length) { draft.add([{ op: "move-shot", shot: key, scene: at.scene.id, index: target }]); return; }
  const next = structure.scenes[at.sceneAt + by];
  if (next) draft.add([{ op: "move-shot", shot: key, scene: next.id, index: by < 0 ? next.shots.length : 0 }]);
  else draft.say(`It is already at the ${by < 0 ? "start" : "end"} of the film.`);
}
/** To the start of the next scene, or the end of the one before. */
export function draftMoveShotToScene(draft: FilmPlanDraftController, key: string, by: -1 | 1): void {
  const structure = draft.after ?? draft.before, at = structure ? placeOf(structure, key) : null;
  const next = structure && at ? structure.scenes[at.sceneAt + by] : undefined;
  if (next) draft.add([{ op: "move-shot", shot: key, scene: next.id, index: by < 0 ? next.shots.length : 0 }]);
}
/** A scene one place earlier or later among its part of the story's scenes. */
export function draftMoveScene(draft: FilmPlanDraftController, sceneId: string, by: -1 | 1): void {
  const structure = draft.after ?? draft.before, scene = structure?.scenes.find((row) => row.id === sceneId);
  if (!structure || !scene) return;
  const siblings = structure.scenes.filter((row) => row.unitId === scene.unitId), index = siblings.indexOf(scene) + by;
  if (index < 0 || index >= siblings.length) { draft.say("A scene moves only among the scenes of its part of the story; your story's own order is kept."); return; }
  draft.add([{ op: "move-scene", scene: sceneId, index }]);
}
/** A dropped shot: before or after the shot it was dropped on, in that shot's scene. */
export function draftDropShot(draft: FilmPlanDraftController, key: string, onto: string, side: "before" | "after"): void {
  const structure = draft.after ?? draft.before, target = structure ? placeOf(structure, onto) : null, source = structure ? placeOf(structure, key) : null;
  if (!structure || !target || !source || key === onto) return;
  let index = target.index + (side === "after" ? 1 : 0);
  if (source.sceneAt === target.sceneAt && source.index < index) index -= 1;
  if (source.sceneAt === target.sceneAt && source.index === index) return;
  draft.add([{ op: "move-shot", shot: key, scene: target.scene.id, index }]);
}
/** A dropped scene: to the place of the scene it was dropped on, in its part of the story. */
export function draftDropScene(draft: FilmPlanDraftController, sceneId: string, onto: string): void {
  const structure = draft.after ?? draft.before, scene = structure?.scenes.find((row) => row.id === sceneId), target = structure?.scenes.find((row) => row.id === onto);
  if (!structure || !scene || !target || scene === target) return;
  if (scene.unitId !== target.unitId) { draft.say("A scene moves only among the scenes of its part of the story; your story's own order is kept."); return; }
  draft.add([{ op: "move-scene", scene: sceneId, index: structure.scenes.filter((row) => row.unitId === scene.unitId).indexOf(target) }]);
}
export type FilmPlanDraftController = ReturnType<typeof useFilmPlanDraft>;

/**
 * THE TRAY (spec §2.2): above the cards whenever a draft holds a change. What each change does, each scene whose length
 * moves and the film's, what stands between it and Accept, and the presses: Undo, Discard, Review & accept (and, for a
 * change of order alone, Accept from here). After an accept it offers Undo accept, which restores the earlier versions
 * as a new accept after its own Review.
 */
export function FilmDraftTray({ draft }: { draft: FilmPlanDraftController }) {
  const { foundation, before, after, ops, review } = draft;
  if (!foundation.editable || !before) return null;
  if (!ops.length && !draft.accepted && !draft.note && !(review?.mode === "undo")) return null;
  const timing = after ? filmDraftTiming(before, after) : null;
  const lines = ops.length ? filmDraftLines(before, ops, draft.built) : [];
  const clock = (frames: number) => filmDraftClock(frames, before.fps);
  const refusals = timing?.refusals ?? [];
  const reviewing = review !== null;
  return <section aria-label="Plan draft" data-film-draft="" className={cn(PANEL_2, "zb-draft-tray space-y-2 p-3 text-xs")}>
    {ops.length > 0 ? <>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <SectionLabel as="h3" className="text-warm">Draft</SectionLabel>
        <span className="font-semibold text-fg">{`${draft.groups.length} change${draft.groups.length === 1 ? "" : "s"} to the accepted plan (v${draft.made?.version ?? foundation.version})`}</span>
        <span className="text-muted">Nothing is written until you accept.</span>
        <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
          <Button size="xs" variant="ghost" title="Undo the last change · Ctrl+Z" onClick={draft.undo}>Undo</Button>
          <Button size="xs" variant="ghost" onClick={draft.discard}>Discard</Button>
          {draft.orderOnly && refusals.length === 0 && !reviewing && <Button size="xs" variant="subtle" disabled={draft.busy} title="A change of order alone · Ctrl+Enter" onClick={() => void draft.accept("draft")}>Accept this order</Button>}
          <Button size="xs" variant="primary" disabled={review?.mode === "draft" && (review.loading || !!review.review)} onClick={() => void draft.openReview("draft")}>Review &amp; accept <span aria-hidden>▸</span></Button>
        </div>
      </div>
      <ul aria-label="What the draft changes" className="max-h-28 space-y-1 overflow-y-auto pr-1 text-fg/85">{lines.map((line, at) => <li key={at} className="flex gap-2"><span aria-hidden className="text-warm">•</span><span>{line}</span></li>)}</ul>
      {timing && timing.targetFrames !== null && <p className="tabular-nums text-muted">Your target {clock(timing.targetFrames)} · the film would run {clock(timing.afterFrames)}{timing.afterFrames === timing.targetFrames ? ", on target" : ""}.</p>}
      {refusals.map((line) => <p key={line} className="text-warm">{line}</p>)}
      {draft.moved && <p className="text-warm">{`The accepted plan moved on since this draft was made (v${draft.made?.version} → v${foundation.version}). The strip shows the draft redrawn on it; Review it again before accepting.`}</p>}
    </> : draft.accepted ? <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <Badge tone="good">{`Plan v${draft.accepted.version} accepted`}</Badge>
      <span className="text-muted">Every earlier version is kept.</span>
      {draft.accepted.projection && <span className="text-danger">The board was not written again: {draft.accepted.projection} Accept the shot list on Advanced to write it.</span>}
      {foundation.undoable && <Button size="xs" variant="subtle" className="sm:ml-auto" onClick={() => void draft.openReview("undo")}>Undo accept</Button>}
    </div> : null}
    {draft.note && <p role="alert" className="text-danger">{draft.note}</p>}
    {draft.error && <p role="alert" className="text-danger">{draft.error}</p>}
    {review && <p className="text-muted">The Review is open below the film{review.mode === "undo" ? ": accepting it undoes the last plan change" : ""}.</p>}
  </section>;
}

/**
 * THE REVIEW, under the pinned strip (the tray stays pinned with the strip; the Review is long and scrolls with the page):
 * the server's reading of the draft or of the undo, and the one press that writes.
 */
export function FilmDraftReviewPanel({ draft }: { draft: FilmPlanDraftController }) {
  const { review } = draft;
  if (!review || !draft.foundation.editable) return null;
  return <FilmPlanDraftReview mode={review.mode} review={review.review} loading={review.loading} error={review.error} busy={draft.busy} confirmed={draft.confirmed}
    onConfirm={draft.confirm} onAccept={() => void draft.accept(review.mode)} onBack={draft.closeReview} />;
}

/**
 * THE CHOSEN SHOT'S PLAN TOOLS (spec §2.1, §2.4): under its card. Each press is a draft change, said in the tray. The
 * hold moves by a second; "keep the film's length" takes the difference from the next shot of its part of the story (or
 * the one before, for the last), so a film on its target stays on it. Every new hold is listed; nothing is balanced
 * unless the box is ticked.
 */
export function FilmSlotPlanTools({ draft, shotKey }: { draft: FilmPlanDraftController; shotKey: string }) {
  const [keep, setKeep] = useState(true);
  const structure = draft.after ?? draft.before;
  if (!structure || !draft.foundation.editable) return null;
  const scenes = structure.scenes, sceneAt = scenes.findIndex((scene) => scene.shots.some((shot) => shot.key === shotKey));
  if (sceneAt < 0) return null;
  const scene = scenes[sceneAt], index = scene.shots.findIndex((shot) => shot.key === shotKey), shot = scene.shots[index];
  const unit = scenes.filter((row) => row.unitId === scene.unitId).flatMap((row) => row.shots), place = unit.findIndex((row) => row.key === shotKey);
  const partner = unit[place + 1] ?? unit[place - 1] ?? null;
  const bounds = filmPlanShotBounds(structure.fps), step = structure.fps, label = filmDraftShotLabel(structure, shotKey);
  const seconds = (frames: number) => `${Math.round((frames / structure.fps) * 10) / 10} s`;
  function hold(delta: number) {
    const frames = Math.max(bounds.minFrames, Math.min(bounds.maxFrames, shot.frames + delta)), change = frames - shot.frames;
    if (!change) return;
    draft.add(keep && partner ? [{ op: "set-hold", shot: shotKey, frames }, { op: "set-hold", shot: partner.key, frames: partner.frames - change }] : [{ op: "set-hold", shot: shotKey, frames }]);
  }
  const move = (by: -1 | 1) => draftMoveShot(draft, shotKey, by);
  const built = draft.built.has(shotKey);
  return <div role="group" aria-label={`Plan ${label}`} className="zb-draft-tools space-y-1.5 rounded-md p-2">
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="text-3xs font-semibold uppercase tracking-wider text-muted">Plan</span>
      <Button size="xs" variant="ghost" title="Move it one place earlier · Alt+←" onClick={() => move(-1)}>← Earlier</Button>
      <Button size="xs" variant="ghost" title="Move it one place later · Alt+→" onClick={() => move(1)}>Later →</Button>
      <span className="ml-1 inline-flex items-center gap-1 tabular-nums">
        <Button size="xs" variant="ghost" aria-label={`Hold ${label} one second shorter`} onClick={() => hold(-step)}>−</Button>
        <span className="min-w-12 text-center text-fg">{seconds(shot.frames)}</span>
        <Button size="xs" variant="ghost" aria-label={`Hold ${label} one second longer`} onClick={() => hold(step)}>+</Button>
      </span>
      <label className="inline-flex items-center gap-1 text-2xs text-muted" title={partner ? `The difference comes from ${filmDraftShotLabel(structure, partner.key)}` : "No other shot in this part of the story"}>
        <input type="checkbox" checked={keep} disabled={!partner} onChange={(event) => setKeep(event.target.checked)} /> keep the film&apos;s length
      </label>
    </p>
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <Button size="xs" variant="ghost" onClick={() => draft.add([{ op: "duplicate-shot", shot: shotKey }])}>Copy</Button>
      <Button size="xs" variant="ghost" disabled={shot.frames < bounds.minFrames * 2} onClick={() => draft.add([{ op: "split-shot", shot: shotKey, frames: Math.round(shot.frames / 2) }])}>Split in two</Button>
      <Button size="xs" variant="ghost" disabled={index >= scene.shots.length - 1} onClick={() => draft.add([{ op: "merge-next", shot: shotKey }])}>Merge with next</Button>
      <Button size="xs" variant="ghost" title={built ? "Out of the plan; its built Shot then leaves the film for the Out of the film bin with one proposal, every still and clip kept" : undefined}
        onClick={() => draft.add([{ op: "remove-shot", shot: shotKey }])}>Remove from the film</Button>
    </p>
  </div>;
}
