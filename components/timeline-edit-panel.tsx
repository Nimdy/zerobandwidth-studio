"use client";
import { useEffect, useRef, useState } from "react";
import { Button, CONTROL_SURFACE, PANEL_2 } from "@/components/ui/primitives";
import { readTimelineEditResponse } from "@/components/timeline-edit-conversion";
import { createWholeTakeTimelineEdit, parseTimelineEdit, timelineEditDurationFrames, timelineEditRetainedFrames, timelineEditHandleError, type TimelineEdit } from "@/lib/projects/timeline-edit";
import { snapToBeat } from "@/lib/projects/project-song";
import type { Project, Shot } from "@/lib/projects/types";
import { cn } from "@/lib/utils";

export function TimelineEditPanel({ projectId, shot, beatGrid, cutStart = 0, previousFrames = 0, onPreviewJoin, onProjectUpdated, onDraftChange, onPreviewFrame }: {
  projectId: string; shot: Shot; onProjectUpdated: (project: Project) => void;
  beatGrid?: { bpm: number; offsetSeconds: number }; cutStart?: number; previousFrames?: number;
  onPreviewJoin?: (side: "before" | "after") => void;
  onDraftChange: (edit: TimelineEdit | null) => void;
  onPreviewFrame: (edit: TimelineEdit, sourceFrame: number) => void;
}) {
  const [draft, setDraft] = useState<TimelineEdit | null>(null);
  const [expected, setExpected] = useState<string | null>(null);
  const [cursor, setCursor] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef(0);
  const inFlight = useRef(false);
  useEffect(() => () => { request.current++; }, []);

  async function load() {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setError(null);
    const turn = ++request.current;
    try {
      const result = await readTimelineEditResponse<{ edit: TimelineEdit; expected: string }>(await fetch(`/api/projects/${projectId}/shots/${shot.id}/timeline-edit`, { cache: "no-store" }));
      if (turn === request.current) {
        setDraft(result.edit); setExpected(result.expected); setCursor(result.edit.inFrame);
        onDraftChange(null); onPreviewFrame(result.edit, result.edit.inFrame);
      }
    } catch (cause) {
      if (turn === request.current) setError(cause instanceof Error ? cause.message : "Could not verify the selected take.");
    } finally {
      if (turn === request.current) { inFlight.current = false; setBusy(false); }
    }
  }

  function change(next: TimelineEdit) {
    if (!parseTimelineEdit(next)) { setError("Use whole frame numbers: 0 ≤ in < out ≤ source frames, with a nonnegative hold."); return; }
    setError(null); setDraft(next); onDraftChange(next);
  }

  function inspect(frame: number) {
    if (!draft || !Number.isSafeInteger(frame) || frame < 0 || frame >= draft.source.frameCount) return;
    setCursor(frame); onPreviewFrame(draft, frame);
  }

  function snapOut() {
    if (!draft || !beatGrid) return;
    const end = cutStart + timelineEditDurationFrames(draft) / draft.outputFps;
    /* The arithmetic lives beside the song now, so the planner that lays whole
     * shots on the grid and this button that trims one take cannot drift. */
    const beat = snapToBeat(beatGrid, end, "nearest");
    if (beat === null) return;
    const nativeOut = draft.inFrame + (beat - cutStart - draft.holdFrames / draft.outputFps)
      * draft.source.fpsNumerator / draft.source.fpsDenominator;
    const candidates = [Math.floor(nativeOut), Math.ceil(nativeOut)]
      .filter(outFrame => outFrame > draft.inFrame && outFrame <= draft.source.frameCount)
      .map(outFrame => ({ ...draft, outFrame }));
    candidates.sort((a, b) => Math.abs(cutStart + timelineEditDurationFrames(a) / a.outputFps - beat)
      - Math.abs(cutStart + timelineEditDurationFrames(b) / b.outputFps - beat));
    if (!candidates.length) { setError("That beat is outside the retained take. Move the out frame or adjust the hold first."); return; }
    change(candidates[0]);
  }

  function holdToBeat() {
    if (!draft || !beatGrid) return;
    const end = cutStart + timelineEditDurationFrames(draft) / draft.outputFps;
    /* FORWARD, always: a hold that snapped backwards would shorten the take. */
    const beat = snapToBeat(beatGrid, end, "next");
    if (beat === null) return;
    const retainedEnd = cutStart + timelineEditRetainedFrames(draft) / draft.outputFps;
    change({ ...draft, holdFrames: Math.max(0, Math.round((beat - retainedEnd) * draft.outputFps)) });
  }

  async function save() {
    if (!draft || !expected || inFlight.current) return;
    inFlight.current = true; setBusy(true); setError(null);
    const turn = ++request.current;
    try {
      const result = await readTimelineEditResponse<{ project: Project }>(await fetch(`/api/projects/${projectId}/shots/${shot.id}/timeline-edit`, {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ edit: draft, expected }),
      }));
      if (turn === request.current) {
        setDraft(null); setExpected(null); onDraftChange(null); onProjectUpdated(result.project);
      }
    } catch (cause) {
      if (turn === request.current) setError(cause instanceof Error ? cause.message : "Could not save this edit.");
    } finally {
      if (turn === request.current) { inFlight.current = false; setBusy(false); }
    }
  }

  const handleError = draft ? timelineEditHandleError(draft, previousFrames) : null;
  return <section aria-label="Selected take frame editor" className={cn(PANEL_2, "space-y-3 p-3 text-xs")}>
    <div className="font-semibold">{shot.label} · trim and hold</div>
    {!draft ? <Button disabled={busy || !shot.clip} onClick={load}>Edit trim and hold</Button> : <>
      <p className="text-muted">{draft.source.frameCount} source frames · {draft.source.fpsNumerator}/{draft.source.fpsDenominator} fps. Out is exclusive; a hold repeats frame {draft.outFrame - 1}. Clip audio is silent during the hold.</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="space-y-1">In frame
          <input className={cn(CONTROL_SURFACE, "w-full p-1")} aria-label="In frame" type="number" min={0} max={draft.outFrame - 1} step={1} value={draft.inFrame} disabled={busy} onChange={(event) => change({ ...draft, inFrame: Number(event.target.value) })} />
          <input className="w-full" aria-label="In frame handle" type="range" min={0} max={draft.outFrame - 1} step={1} value={draft.inFrame} disabled={busy} onChange={(event) => change({ ...draft, inFrame: Number(event.target.value) })} />
        </label>
        <label className="space-y-1">Out frame (exclusive)
          <input className={cn(CONTROL_SURFACE, "w-full p-1")} aria-label="Out frame (exclusive)" type="number" min={draft.inFrame + 1} max={draft.source.frameCount} step={1} value={draft.outFrame} disabled={busy} onChange={(event) => change({ ...draft, outFrame: Number(event.target.value) })} />
          <input className="w-full" aria-label="Out frame handle" type="range" min={draft.inFrame + 1} max={draft.source.frameCount} step={1} value={draft.outFrame} disabled={busy} onChange={(event) => change({ ...draft, outFrame: Number(event.target.value) })} />
        </label>
        <label className="space-y-1">Hold frames
          <input className={cn(CONTROL_SURFACE, "w-full p-1")} aria-label="Hold frames" type="number" min={0} step={1} value={draft.holdFrames} disabled={busy} onChange={(event) => change({ ...draft, holdFrames: Number(event.target.value) })} />
        </label>
      </div>
      {cutStart > 0 && <div className="space-y-2" aria-label="Incoming join">
        <div className="flex flex-wrap gap-3">
          <label>Video dissolve frames<input className={cn(CONTROL_SURFACE, "ml-2 w-20 p-1")} aria-label="Video dissolve frames" type="number" min={0} step={1} value={draft.videoOverlapFrames ?? 0} disabled={busy} onChange={event => change({ ...draft, videoOverlapFrames: Number(event.target.value) })} /></label>
          <label>Audio overlap frames<input className={cn(CONTROL_SURFACE, "ml-2 w-20 p-1")} aria-label="Audio overlap frames" type="number" min={0} step={1} value={draft.audioOverlapFrames ?? 0} disabled={busy} onChange={event => change({ ...draft, audioOverlapFrames: Number(event.target.value) })} /></label>
        </div>
        <p className="text-muted">Each overlap uses source frames before In and ends at this cut. Video and audio are independent. The cut length and playback speed stay unchanged.</p>
        {onPreviewJoin && <div className="flex gap-2"><Button disabled={busy || Boolean(handleError)} onClick={() => onPreviewJoin("before")}>Inspect previous end</Button><Button disabled={busy || Boolean(handleError)} onClick={() => onPreviewJoin("after")}>Inspect incoming start</Button></div>}
      </div>}
      {handleError && <p role="alert" className="text-danger">{handleError}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={busy || cursor <= 0} onClick={() => inspect(cursor - 1)}>Previous source frame</Button>
        <span>Source frame {cursor}</span>
        <Button disabled={busy || cursor >= draft.source.frameCount - 1} onClick={() => inspect(cursor + 1)}>Next source frame</Button>
        <input aria-label="Source frame" type="range" min={0} max={draft.source.frameCount - 1} step={1} value={cursor} disabled={busy} onChange={(event) => inspect(Number(event.target.value))} />
        <Button disabled={busy || cursor >= draft.outFrame} onClick={() => change({ ...draft, inFrame: cursor })}>Set in here</Button>
        <Button disabled={busy || cursor < draft.inFrame} onClick={() => change({ ...draft, outFrame: cursor + 1 })}>Set out after this frame</Button>
      </div>
      <p>Preview length: {(timelineEditDurationFrames(draft) / draft.outputFps).toFixed(3)} seconds · {timelineEditDurationFrames(draft)} output frames at {draft.outputFps} fps.</p>
      {beatGrid && <div className="flex flex-wrap items-center gap-2">
        <Button disabled={busy} onClick={snapOut}>Snap out to nearest beat</Button>
        <Button disabled={busy} onClick={holdToBeat}>Hold to next beat</Button>
        <span className="text-muted">Uses the saved song grid, rounded to the nearest available output frame.</span>
      </div>}
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} onClick={() => change(createWholeTakeTimelineEdit(draft.source, draft.outputFps))}>Reset whole take</Button>
        <Button variant="primary" disabled={busy || Boolean(handleError)} onClick={save}>Save trim and hold</Button>
        <Button disabled={busy} onClick={load}>Reload saved edit</Button>
        <Button disabled={busy} onClick={() => { setDraft(null); setExpected(null); setError(null); onDraftChange(null); }}>Cancel edits</Button>
      </div>
    </>}
    {error && <p role="alert" className="text-danger">{error}</p>}
  </section>;
}
