"use client";

import { useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { Button, SectionLabel } from "@/components/ui/primitives";
import { FE_ICON, sceneTone } from "@/components/editor/film-editor-parts";
import { FilmDraftReviewPanel, type FilmPlanDraftController } from "@/components/timeline/film-plan-draft";
import { FilmFollowPlanOffer, ShotOrderProposalPanel, type ShotOrderController } from "@/components/timeline/shot-order";
import type { FilmEditorTimelineView } from "@/components/editor/film-editor-timeline";
import {
  FILM_EDITOR_NO_PLAN_HOLD, filmEditorCuts, filmEditorDropWords, filmEditorHoldDraft, filmEditorMoveDraft, filmEditorOrderRequest, filmEditorSceneDraft,
  filmEditorSceneDrop, filmEditorShotDrop, filmEditorSnap, filmEditorSnapGrid, type FilmEditorLane, type FilmEditorModel, type FilmEditorRequest, type FilmEditorShot,
} from "@/lib/projects/film-editor-model";
import { filmDraftLines, filmDraftTiming, type FilmDraftStructure } from "@/lib/projects/film-plan-draft";
import type { ShotOrderOp } from "@/lib/director/reorder-proposal";
import type { Project } from "@/lib/projects/types";
import { cn } from "@/lib/utils";

/** A change proposed to built Shots with no plan (P3), held in the browser until the artist asks for its review. */
export interface FilmEditorPending {
  /** The whole film's Shot order the drags make, when they reorder; null when they do not. */
  readonly order: readonly string[] | null;
  /** Other operations (a blade's split), in the order made. */
  readonly extra: readonly ShotOrderOp[];
  readonly lines: readonly string[];
}

/** The pending change's operations, exactly as its Review sends them (`POST …/director/proposals`). */
export function filmEditorPendingOps(base: readonly string[], pending: FilmEditorPending | null): ShotOrderOp[] {
  if (!pending) return [];
  const order = pending.order ? filmEditorOrderRequest(base, pending.order) : null;
  return [...(order?.kind === "order" ? order.ops : []), ...pending.extra];
}

type Drag =
  | { readonly kind: "shot"; readonly key: string; readonly pointerId: number; readonly x0: number; readonly started: boolean; readonly grab: number; readonly at: number; readonly drop: { scene: number; index: number; emptied: boolean } | null }
  | { readonly kind: "scene"; readonly index: number; readonly pointerId: number; readonly x0: number; readonly started: boolean; readonly grab: number; readonly at: number; readonly drop: number | null }
  | { readonly kind: "trim"; readonly key: string; readonly side: "l" | "r"; readonly pointerId: number; readonly x0: number; readonly started: boolean; readonly seconds: number; readonly ghost: number; readonly label: string | null }
  | { readonly kind: "slip"; readonly key: string; readonly pointerId: number; readonly x0: number; readonly started: boolean; readonly by: number };

const lanesOf = (model: FilmEditorModel): FilmEditorLane[] => model.scenes.map((scene) => ({ key: scene.key, shots: scene.shots.map((shot) => ({ key: shot.key, seconds: shot.seconds })) }));
/** Each shot's and scene's start on a lane order. */
function laidOut(lanes: readonly FilmEditorLane[]): { shots: Map<string, number>; scenes: Map<string, { start: number; seconds: number }> } {
  const shots = new Map<string, number>(), scenes = new Map<string, { start: number; seconds: number }>();
  let at = 0;
  for (const lane of lanes) { const start = at; for (const shot of lane.shots) { shots.set(shot.key, at); at += shot.seconds; } scenes.set(lane.key, { start, seconds: at - start }); }
  return { shots, scenes };
}

/**
 * THE TIMELINE'S GESTURES, EACH A PROPOSAL (the prototype's "Proposed change · Review and accept"). A shot dragged within
 * or across scenes opens a gap with a labelled insert guide; a scene dragged by its title moves among its part of the
 * story; an edge changes a hold (snapped); dragging past a clip's own length shows Extend or Lead-in, and Alt+drag shows
 * Slip, each marked "Coming · needs a new lane" because no lane does it here. A release makes a request (`onRequest`):
 * a plan draft's operations, or a Shot order proposal's; nothing is sent until the artist accepts.
 */
export function useFilmEditorGestures({ model, fps, editable, structure, keyOf, bounds, beatSeconds, onRequest, onNote, onSelect, onSeekScene }: {
  model: FilmEditorModel;
  fps: number;
  /** The film's plan can take a draft (P2); otherwise its built Shots take a proposal (P3). */
  editable: boolean;
  structure: FilmDraftStructure | null;
  /** A slot's draft key on the plan as the draft stands. */
  keyOf: (shot: FilmEditorShot) => string | null;
  bounds: { readonly minFrames: number; readonly maxFrames: number };
  beatSeconds: number | null;
  onRequest: (request: FilmEditorRequest, line: string, order?: readonly string[]) => void;
  onNote: (note: string) => void;
  onSelect: (shot: FilmEditorShot) => void;
  /** A press on a scene's ribbon that was not a drag: the playhead goes to the scene's start. */
  onSeekScene: (index: number) => void;
}) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const live = useRef<Drag | null>(null);
  const suppress = useRef(false);
  const set = (next: Drag | null) => { live.current = next; setDrag(next); };
  const byKey = new Map(model.shots.map((shot) => [shot.key, shot]));
  const sceneTitle = (index: number) => model.scenes[index]?.title || `Scene ${index + 1}`;
  const media = (shot: FilmEditorShot) => shot.picture.kind === "clip" && shot.shot ? shot.shot.durationSeconds : null;

  /* The preview of a shot or scene drag: the others close up and open a gap at the drop. */
  function preview(current: Drag | null): { shots: Map<string, number>; scenes: Map<string, { start: number; seconds: number }> } | null {
    const lanes = lanesOf(model);
    if (current?.kind === "shot" && current.started && current.drop) {
      const moving = byKey.get(current.key)!;
      const left = lanes.map((lane) => ({ key: lane.key, shots: lane.shots.filter((shot) => shot.key !== current.key) }));
      left[current.drop.scene]?.shots.splice(current.drop.index, 0, { key: moving.key, seconds: moving.seconds });
      return laidOut(left);
    }
    if (current?.kind === "scene" && current.started && current.drop !== null) {
      const own = lanes[current.index], others = lanes.filter((_, at) => at !== current.index);
      others.splice(current.drop, 0, own);
      return laidOut(others);
    }
    if (current?.kind === "trim" && current.started) {
      const changed = lanes.map((lane) => ({ key: lane.key, shots: lane.shots.map((shot) => shot.key === current.key ? { ...shot, seconds: current.seconds + current.ghost } : shot) }));
      return laidOut(changed);
    }
    return null;
  }
  const shown = preview(drag);

  return (view: FilmEditorTimelineView) => {
    const total = model.totalSeconds;
    const grid = filmEditorSnapGrid(view.pps, beatSeconds, fps);
    const snapTo = (seconds: number, exclude: number | null) => filmEditorSnap(seconds, { grid, cuts: filmEditorCuts(model).filter((at) => exclude === null || Math.abs(at - exclude) > 1e-6), tolerance: 9 / view.pps });

    function move(event: ReactPointerEvent<HTMLElement>) {
      const current = live.current;
      if (!current || event.pointerId !== current.pointerId) return;
      const started = current.started || Math.abs(event.clientX - current.x0) >= 4;
      if (!started) return;
      const at = view.secondsAt(event.clientX);
      if (current.kind === "shot") {
        const shot = byKey.get(current.key)!;
        const start = Math.max(0, Math.min(total - shot.seconds, at - current.grab));
        set({ ...current, started: true, at: start, drop: filmEditorShotDrop(lanesOf(model), [current.key], start + shot.seconds / 2) });
      } else if (current.kind === "scene") {
        const scene = model.scenes[current.index];
        const start = Math.max(0, Math.min(total - scene.seconds, at - current.grab));
        set({ ...current, started: true, at: start, drop: filmEditorSceneDrop(lanesOf(model), scene.key, start + scene.seconds / 2) });
      } else if (current.kind === "trim") {
        const shot = byKey.get(current.key)!, end = shot.startSeconds + shot.seconds;
        const edge = current.side === "r" ? snapTo(at, end) : snapTo(at, shot.startSeconds);
        let seconds = current.side === "r" ? edge.seconds - shot.startSeconds : end - edge.seconds;
        seconds = Math.max(bounds.minFrames / fps, Math.min(bounds.maxFrames / fps, seconds));
        const own = media(shot), ghost = own !== null && seconds > own ? seconds - own : 0;
        set({ ...current, started: true, seconds: ghost ? own! : seconds, ghost, label: edge.label });
      } else set({ ...current, started: true, by: at - view.secondsAt(current.x0) });
    }
    function end(event: ReactPointerEvent<HTMLElement>, commit: boolean) {
      const current = live.current;
      if (!current || event.pointerId !== current.pointerId) return;
      set(null);
      if (!current.started || !commit) return;
      suppress.current = true;
      if (current.kind === "shot") commitShot(current);
      else if (current.kind === "scene") commitScene(current);
      else if (current.kind === "trim") commitTrim(current);
      else onNote("Slipping a take inside its shot needs a new lane in the film's plan, which has no in-point to slip. It is coming; nothing changed.");
    }
    function commitShot(current: Extract<Drag, { kind: "shot" }>) {
      const shot = byKey.get(current.key)!, drop = current.drop;
      if (!drop) return;
      if (drop.emptied) { onNote("A scene keeps at least one shot. To move every shot in a scene, drag the scene's title."); return; }
      const lanes = lanesOf(model), target = lanes[drop.scene];
      const before = target.shots.filter((row) => row.key !== shot.key)[drop.index - 1];
      const where = filmEditorDropWords(sceneTitle(drop.scene), before ? byKey.get(before.key)!.label : null);
      const line = `Shot ${shot.label}${shot.title ? ` “${shot.title}”` : ""} → ${where}`;
      if (editable) { onRequest(filmEditorMoveDraft(structure, keyOf(shot), model.scenes[drop.scene]?.sceneId ?? null, drop.index), line); return; }
      const order = model.shots.flatMap((row) => row.shot ? [row.shot.id] : []);
      if (!shot.shot) { onNote("Only a built shot moves without a plan."); return; }
      const left = lanes.map((lane) => ({ ...lane, shots: lane.shots.filter((row) => row.key !== shot.key) }));
      left[drop.scene].shots.splice(drop.index, 0, { key: shot.key, seconds: shot.seconds });
      const after = left.flatMap((lane) => lane.shots.map((row) => byKey.get(row.key)?.shot?.id).filter((id): id is string => !!id));
      const request = filmEditorOrderRequest(order, after);
      if (request.kind === "refused") return;
      onRequest(request, line, after);
    }
    function commitScene(current: Extract<Drag, { kind: "scene" }>) {
      if (current.drop === null) return;
      const scene = model.scenes[current.index], others = model.scenes.filter((_, at) => at !== current.index);
      const line = `Scene “${sceneTitle(current.index)}” → place ${current.drop + 1} of ${model.scenes.length}${others[current.drop] ? `, before “${others[current.drop].title}”` : ", at the end"}`;
      if (editable) { onRequest(filmEditorSceneDraft(structure, scene.sceneId, current.drop), line); return; }
      const lanes = lanesOf(model), own = lanes[current.index], rest = lanes.filter((_, at) => at !== current.index);
      rest.splice(current.drop, 0, own);
      const base = model.shots.flatMap((row) => row.shot ? [row.shot.id] : []);
      const after = rest.flatMap((lane) => lane.shots.map((row) => byKey.get(row.key)?.shot?.id).filter((id): id is string => !!id));
      const request = filmEditorOrderRequest(base, after);
      if (request.kind === "refused") return;
      onRequest(request, line, after);
    }
    function commitTrim(current: Extract<Drag, { kind: "trim" }>) {
      const shot = byKey.get(current.key)!;
      if (current.ghost > 0.05) {
        onNote(current.side === "r"
          ? "Dragging past the end of a take does not draw new frames, so nothing changed. To carry the take on, open its take stack and use “Make this shot longer”."
          : "A lead-in before a take's first frame needs a new lane and its package; it is coming, so nothing changed.");
        return;
      }
      if (Math.abs(current.seconds - shot.seconds) < 0.5 / fps) return;
      const line = `Shot ${shot.label}${shot.title ? ` “${shot.title}”` : ""} holds ${shot.seconds.toFixed(1)} → ${current.seconds.toFixed(1)} s; the shots after it ripple`;
      if (!editable) { onNote(FILM_EDITOR_NO_PLAN_HOLD); return; }
      onRequest(filmEditorHoldDraft(structure, keyOf(shot), current.seconds, bounds), line);
    }
    function press(kind: "shot" | "slip", shot: FilmEditorShot, event: ReactPointerEvent<HTMLElement>) {
      if (event.button !== 0) return;
      (event.currentTarget as HTMLElement | null)?.setPointerCapture?.(event.pointerId);
      suppress.current = false;
      set(kind === "slip" ? { kind: "slip", key: shot.key, pointerId: event.pointerId, x0: event.clientX, started: false, by: 0 }
        : { kind: "shot", key: shot.key, pointerId: event.pointerId, x0: event.clientX, started: false, grab: view.secondsAt(event.clientX) - shot.startSeconds, at: shot.startSeconds, drop: null });
    }
    const drop = drag?.kind === "shot" && drag.started ? drag.drop : null, sceneDrop = drag?.kind === "scene" && drag.started ? drag.drop : null;
    const guideAt = drop && shown ? (() => { const lane = lanesOf(model)[drop.scene]; const others = lane.shots.filter((row) => row.key !== (drag as { key: string }).key);
      const next = others[drop.index]; return next ? shown.shots.get(next.key) ?? 0 : (shown.scenes.get(lane.key)?.start ?? 0) + (shown.scenes.get(lane.key)?.seconds ?? 0) - (byKey.get((drag as { key: string }).key)?.seconds ?? 0); })()
      : sceneDrop !== null && shown ? shown.scenes.get(model.scenes[(drag as { index: number }).index].key)?.start ?? null : null;
    const guideWords = drop ? (drop.emptied ? "A scene keeps one shot" : (() => { const lane = lanesOf(model)[drop.scene]; const before = lane.shots.filter((row) => row.key !== (drag as { key: string }).key)[drop.index - 1];
      return filmEditorDropWords(sceneTitle(drop.scene), before ? byKey.get(before.key)!.label : null); })()) : sceneDrop !== null ? `Scene ${sceneDrop + 1} of ${model.scenes.length}` : null;
    const trimmed = drag?.kind === "trim" && drag.started ? drag : null, slipping = drag?.kind === "slip" && drag.started ? drag : null;
    const trimShot = trimmed ? byKey.get(trimmed.key) ?? null : null, slipShot = slipping ? byKey.get(slipping.key) ?? null : null;

    return {
      shotProps: (shot: FilmEditorShot) => ({
        onPointerDown: (event: ReactPointerEvent<HTMLElement>) => press(event.altKey ? "slip" : "shot", shot, event),
        onPointerMove: move,
        onPointerUp: (event: ReactPointerEvent<HTMLElement>) => end(event, true),
        onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => end(event, false),
        onClick: () => { if (suppress.current) { suppress.current = false; return; } onSelect(shot); },
      }),
      sceneProps: (index: number) => ({
        onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
          if (event.button !== 0) return;
          (event.currentTarget as HTMLElement | null)?.setPointerCapture?.(event.pointerId);
          suppress.current = false;
          set({ kind: "scene", index, pointerId: event.pointerId, x0: event.clientX, started: false, grab: view.secondsAt(event.clientX) - model.scenes[index].startSeconds, at: model.scenes[index].startSeconds, drop: null });
        },
        onPointerMove: move,
        onPointerUp: (event: ReactPointerEvent<HTMLElement>) => end(event, true),
        onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => end(event, false),
        onClick: () => { if (suppress.current) { suppress.current = false; return; } onSeekScene(index); },
      }),
      edgeProps: (shot: FilmEditorShot, side: "l" | "r") => ({
        title: editable ? `Drag to change ${shot.label}'s hold; the shots after it ripple${media(shot) !== null ? `, and past its clip's ${side === "r" ? "end for Extend" : "start for Lead-in"}` : ""}` : FILM_EDITOR_NO_PLAN_HOLD,
        onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
          if (event.button !== 0) return;
          event.stopPropagation();
          (event.currentTarget as HTMLElement | null)?.setPointerCapture?.(event.pointerId);
          set({ kind: "trim", key: shot.key, side, pointerId: event.pointerId, x0: event.clientX, started: false, seconds: shot.seconds, ghost: 0, label: null });
        },
        onPointerMove: move,
        onPointerUp: (event: ReactPointerEvent<HTMLElement>) => end(event, true),
        onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => end(event, false),
      }),
      layout: (shot: FilmEditorShot) => {
        if (drag?.kind === "shot" && drag.started && drag.key === shot.key) return { start: drag.at, seconds: shot.seconds };
        if (drag?.kind === "scene" && drag.started && shot.scene === drag.index) return { start: drag.at + (shot.startSeconds - model.scenes[drag.index].startSeconds), seconds: shot.seconds };
        if (trimmed?.key === shot.key) return { start: trimmed.side === "l" ? shot.startSeconds + shot.seconds - trimmed.seconds : shot.startSeconds, seconds: trimmed.seconds };
        const start = shown?.shots.get(shot.key);
        return start === undefined ? null : { start, seconds: shot.seconds };
      },
      sceneLayout: (index: number) => {
        const scene = model.scenes[index];
        if (drag?.kind === "scene" && drag.started && drag.index === index) return { start: drag.at, seconds: scene.seconds };
        return shown?.scenes.get(scene.key) ?? null;
      },
      className: (shot: FilmEditorShot) => cn(shot.placeholder?.draft?.changed && "zb-fe-clip-moved",
        ((drag?.kind === "shot" && drag.started && drag.key === shot.key) || (drag?.kind === "scene" && drag.started && drag.index === shot.scene)) && "zb-fe-clip-dragging z-30",
        trimmed?.key === shot.key && "zb-fe-clip-trimming z-20"),
      sceneClassName: (index: number) => cn(drag?.kind === "scene" && drag.started && drag.index === index && "zb-fe-scene-dragging z-30",
        model.scenes[index]?.shots.length > 0 && model.scenes[index].shots.every((shot) => shot.placeholder?.draft?.changed) && "zb-fe-scene-moved"),
      lane: <>
        {guideAt !== null && guideWords && <div aria-hidden data-film-insert="" className={cn("zb-fe-insert pointer-events-none absolute -top-1 bottom-0 z-[36] w-0.5 rounded-sm", drop?.emptied && "zb-fe-insert-blocked")}
          style={{ left: view.px(guideAt) - 1 }}><span className="zb-fe-insert-tag absolute bottom-full left-1/2 mb-1 -translate-x-1/2 whitespace-nowrap rounded-md px-2 py-[3px] text-[10.5px] font-bold">{guideWords}</span></div>}
        {trimmed && trimShot && <>
          {trimmed.ghost > 0.02 && <div aria-hidden data-film-ghost="extend" className="zb-fe-ghost pointer-events-none absolute inset-y-0 z-[25] flex items-center justify-center overflow-hidden rounded-lg"
            style={{ left: view.px(trimmed.side === "r" ? trimShot.startSeconds + trimmed.seconds : trimShot.startSeconds - trimmed.ghost), width: trimmed.ghost * view.pps }}>
            <span className="zb-fe-ghost-tag flex flex-col items-center gap-0.5 rounded-lg px-2 py-1 text-[10.5px] font-semibold">{`+${trimmed.ghost.toFixed(1)} s`}<em className="text-3xs font-semibold not-italic tracking-wide text-warm">Coming · needs a new lane</em></span></div>}
          <div aria-hidden data-film-trim-tip="" className="zb-fe-tip pointer-events-none absolute bottom-full z-[46] mb-1 -translate-x-1/2 whitespace-nowrap rounded-lg px-2 py-1 font-mono text-[10.5px] font-semibold"
            style={{ left: view.px(trimmed.side === "r" ? trimShot.startSeconds + trimmed.seconds : trimShot.startSeconds) }}>
            {`${trimmed.seconds.toFixed(1)} s (${trimmed.seconds >= trimShot.seconds ? "+" : "−"}${Math.abs(trimmed.seconds - trimShot.seconds).toFixed(1)})${trimmed.label ? ` · on ${trimmed.label.toLowerCase()}` : ""}`}
            {trimmed.ghost > 0.02 && <span className="mt-0.5 block text-brand-magenta">{`${trimmed.side === "r" ? "Extend" : "Lead-in"} +${trimmed.ghost.toFixed(1)} s · GPU · `}<em className="not-italic text-warm">Coming · needs a new lane</em></span>}
          </div>
        </>}
        {slipping && slipShot && <div aria-hidden data-film-ghost="slip" className="zb-fe-ghost pointer-events-none absolute inset-y-0 z-[25] flex items-center justify-center overflow-hidden rounded-lg"
          style={{ left: view.px(slipShot.startSeconds) + 1.5, width: Math.max(4, slipShot.seconds * view.pps - 3) }}>
          <span className="zb-fe-ghost-tag flex flex-col items-center gap-0.5 rounded-lg px-2 py-1 text-[10.5px] font-semibold">{`Slip ${slipping.by >= 0 ? "+" : "−"}${Math.abs(slipping.by).toFixed(2)} s`}<em className="text-3xs font-semibold not-italic tracking-wide text-warm">Coming · needs a new lane</em></span></div>}
      </>,
    };
  };
}

/** The accepted strip or the proposed one: a cell per shot, as wide as it runs, its scene's colour, moved ones marked. */
function Strip({ model, moved }: { model: FilmEditorModel; moved: (shot: FilmEditorShot) => boolean }) {
  return <div className="flex h-[30px] min-w-0 gap-0.5">{model.shots.map((shot) => <i key={shot.key} title={`${shot.label} · ${shot.title}`}
    className={cn("zb-fe-strip-cell relative grid min-w-0 basis-0 place-items-center overflow-hidden rounded-[3px] font-mono text-3xs font-bold not-italic", moved(shot) && "zb-fe-strip-moved z-[1]")}
    style={{ ...sceneTone(shot.scene), flexGrow: shot.seconds || 0.01 } as CSSProperties}>{shot.label}</i>)}</div>;
}

/**
 * THE PROPOSED CHANGE (the prototype's bar): what the gestures propose, said in one line (and how many more), with
 * Review (the accepted strip against the proposed one, every change, and the server's own reading), Refuse and Accept.
 * With a plan, the draft is the P2 draft: a change of order alone accepts from here, anything else from its Review. With
 * built Shots and no plan, Accept asks for the P3 Shot order proposal, whose card is the one press that writes.
 */
export function FilmEditorProposalBar({ project, mode, draft, order, pending, baseOrder, base, proposed, note, onClearNote, onRefusePending, onAcceptPending }: {
  project: Project;
  mode: "plan" | "shots";
  draft: FilmPlanDraftController;
  order: ShotOrderController;
  pending: FilmEditorPending | null;
  baseOrder: readonly string[];
  /** The film as accepted, and as proposed, for Review's two strips. */
  base: FilmEditorModel;
  proposed: FilmEditorModel;
  note: string | null;
  onClearNote: () => void;
  onRefusePending: () => void;
  onAcceptPending: () => void;
}) {
  const [review, setReview] = useState(false);
  const planLines = mode === "plan" && draft.before && draft.ops.length ? filmDraftLines(draft.before, draft.ops, draft.built) : [];
  const timing = mode === "plan" && draft.before && draft.after ? filmDraftTiming(draft.before, draft.after) : null;
  const lines: readonly string[] = mode === "plan" ? planLines : pending?.lines ?? [];
  const open = lines.length > 0;
  const ops = filmEditorPendingOps(baseOrder, pending);
  const refusals = timing?.refusals ?? [];
  const serverReview = mode === "plan" ? draft.review : null;
  const decided = order.view?.proposal.decision ?? null;
  const showOrder = !!order.view || !!order.note;
  const movedKeys = new Set(proposed.shots.filter((shot) => shot.placeholder?.draft?.changed).map((shot) => shot.key));
  const pendingMoved = new Set(pending?.order ? pending.order.filter((id, at) => baseOrder[at] !== id) : []);
  const moved = (shot: FilmEditorShot) => movedKeys.has(shot.key) || (!!shot.shot && pendingMoved.has(shot.shot.id));
  function accept() {
    if (mode === "plan") {
      if (draft.orderOnly && !refusals.length) void draft.accept("draft");
      else { setReview(true); void draft.openReview("draft"); }
    } else { setReview(true); onAcceptPending(); }
  }
  const after = mode === "plan" ? draft.accepted : null;
  if (!open && !note && !serverReview && !showOrder && !after) return <FollowPlan project={project} order={order} />;
  return <div className="pointer-events-none absolute inset-x-0 -top-1 z-[60] flex justify-center px-4">
    <div role="region" aria-label="Proposed change" data-film-proposal={open ? "open" : "idle"} className="pointer-events-auto relative flex max-w-[min(960px,100%)] flex-col">
      {review && open && <div data-film-review="" className="zb-fe-pop zb-fe-proposal absolute inset-x-0 bottom-full mb-2 max-h-[min(60vh,520px)] space-y-3 overflow-y-auto rounded-[14px] p-3.5 text-xs">
        <p className="text-[13px] font-semibold text-fg">Review the proposed change</p>
        <div className="grid grid-cols-[96px_minmax(0,1fr)] items-center gap-2.5"><SectionLabel as="span" className="text-3xs">Accepted</SectionLabel><Strip model={base} moved={() => false} /></div>
        <div className="grid grid-cols-[96px_minmax(0,1fr)] items-center gap-2.5"><SectionLabel as="span" className="text-3xs text-brand-magenta">Proposed</SectionLabel><Strip model={proposed} moved={moved} /></div>
        <ol className="list-decimal space-y-0.5 pl-5 leading-relaxed text-fg">{lines.map((line, at) => <li key={at}>{line}</li>)}</ol>
        {refusals.map((line) => <p key={line} className="text-warm">{line}</p>)}
        {mode === "shots" && ops.length > 0 && <p className="font-mono text-2xs text-muted" data-film-pending-ops="">{`Sends ${JSON.stringify(ops)}`}</p>}
        <p className="text-meta text-muted">Nothing renders when you accept. The storyline is magnetic: moving a shot never trims its neighbours.</p>
        {mode === "plan" && <FilmDraftReviewPanel draft={draft} />}
        {mode === "shots" && <ShotOrderProposalPanel order={order} />}
      </div>}
      <div className="zb-fe-proposal flex items-center gap-3 rounded-[14px] py-2 pl-3 pr-2">
        <span aria-hidden className="zb-fe-pp-icon grid size-[34px] shrink-0 place-items-center rounded-[10px]">{FE_ICON.swap}</span>
        <div className="min-w-0">
          <p className="text-2xs font-bold uppercase tracking-[0.2em] text-brand-magenta">{open ? "Proposed change · Review and accept" : after ? `Accepted · plan v${after.version}` : decided ? `Shot order ${decided.kind}` : "Proposed change"}</p>
          <p data-film-proposal-summary="" className="mt-0.5 max-w-[60ch] truncate text-[12.5px] text-fg" title={lines.join("\n")}>
            {open ? `${lines[0]}${lines.length > 1 ? ` · and ${lines.length - 1} more` : ""}` : note ?? (after ? "Every earlier version is kept." : order.note ?? (order.view && !decided ? "Read it below, then accept or refuse it there." : "Review the proposal."))}</p>
          {/* While a change is proposed, a press's answer (a refusal, a stopped render, why a slot has no takes) still shows. */}
          {open && note && <p role="status" data-film-proposal-note="" className="mt-0.5 max-w-[60ch] truncate text-2xs text-warm" title={note}>{note}</p>}
        </div>
        <div className="flex shrink-0 gap-1.5">
          {open && <Button size="sm" variant="ghost" aria-expanded={review} onClick={() => { const next = !review; setReview(next); if (next && mode === "plan") void draft.openReview("draft"); }}>Review</Button>}
          {open && mode === "plan" && <Button size="sm" variant="ghost" title="Undo the last change · ⌘Z" onClick={draft.undo}>Undo</Button>}
          {open && <Button size="sm" onClick={() => { setReview(false); if (mode === "plan") draft.discard(); else onRefusePending(); }}>Refuse</Button>}
          {open && <Button size="sm" variant="primary" disabled={draft.busy || order.asking} onClick={accept}>{mode === "shots" ? "Review and accept ▸" : draft.orderOnly && !refusals.length ? "Accept change" : "Review and accept ▸"}</Button>}
          {!open && after && draft.foundation.editable && draft.foundation.undoable && <Button size="sm" variant="subtle" onClick={() => { setReview(true); void draft.openReview("undo"); }}>Undo</Button>}
          {!open && (note || after || decided) && <Button size="sm" variant="ghost" aria-label="Dismiss" onClick={() => { onClearNote(); order.close(); }}>✕</Button>}
        </div>
      </div>
      {/* What opens here is what was asked for: a plan undo's review, or a Shot order proposal. A Film with a plan asks for
          one too (its Built Shots following the plan): keyed on the plan mode, this showed the plan's empty review and
          no Accept (owner, 2026-12-09). */}
      {!open && (serverReview?.mode === "undo" || showOrder) && <div className="zb-fe-proposal mt-2 max-h-[50vh] overflow-y-auto rounded-[14px] p-3 text-xs">
        {mode === "plan" && serverReview?.mode === "undo" && <FilmDraftReviewPanel draft={draft} />}
        {showOrder && <ShotOrderProposalPanel order={order} />}
      </div>}
    </div>
  </div>;
}

/** After a plan change, a Film's built Shots follow it through one P3 proposal (the Board's own offer). */
function FollowPlan({ project, order }: { project: Project; order: ShotOrderController }): ReactNode {
  return <div className="pointer-events-none absolute inset-x-0 -top-1 z-[60] flex justify-center px-4"><div className="pointer-events-auto max-w-[min(960px,100%)]"><FilmFollowPlanOffer project={project} order={order} floating /></div></div>;
}
