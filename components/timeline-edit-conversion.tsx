"use client";
import { useEffect, useRef, useState } from "react";
import { Button, PANEL_2 } from "@/components/ui/primitives";
import type { Project } from "@/lib/projects/types";
import type { TimelineEdit, TimelineEditMode } from "@/lib/projects/timeline-edit";
import { cn } from "@/lib/utils";

interface ConversionPreview {
  projectId: string;
  expected: string;
  mode: TimelineEditMode;
  edits: { shotId: string; edit: TimelineEdit }[];
  totalSeconds: number;
  previousSeconds: number;
}

export async function readTimelineEditResponse<T>(response: Response): Promise<T> {
  const body = await response.json();
  if (!response.ok) throw new Error(body.error ?? body.message ?? `Timeline request failed (${response.status}).`);
  return body as T;
}

export function TimelineEditConversion({ project, onProjectUpdated }: {
  project: Project; onProjectUpdated: (project: Project) => void;
}) {
  const [preview, setPreview] = useState<ConversionPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef(0);
  const inFlight = useRef(false);
  useEffect(() => () => { request.current++; }, [project.id]);

  async function prepare() {
    if (inFlight.current) return;
    inFlight.current = true;
    const turn = ++request.current;
    setBusy(true); setError(null);
    try {
      const result = await readTimelineEditResponse<ConversionPreview>(await fetch(`/api/projects/${project.id}/timeline-edit`, { cache: "no-store" }));
      if (request.current === turn) setPreview(result);
    } catch (cause) {
      if (request.current === turn) setError(cause instanceof Error ? cause.message : "Could not verify these takes.");
    } finally {
      if (request.current === turn) { inFlight.current = false; setBusy(false); }
    }
  }

  async function apply() {
    if (!preview || inFlight.current) return;
    inFlight.current = true;
    const turn = ++request.current;
    setBusy(true); setError(null);
    try {
      const result = await readTimelineEditResponse<{ project: Project }>(await fetch(`/api/projects/${project.id}/timeline-edit`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "enable", expected: preview.expected, edits: preview.edits }),
      }));
      if (request.current === turn) { setPreview(null); onProjectUpdated(result.project); }
    } catch (cause) {
      if (request.current === turn) setError(cause instanceof Error ? cause.message : "Could not save frame editing.");
    } finally {
      if (request.current === turn) { inFlight.current = false; setBusy(false); }
    }
  }

  return <section aria-label="Timeline editing mode" className={cn(PANEL_2, "space-y-2 p-3 text-xs")}>
    <div className="font-semibold">{project.timelineEditMode ? "Frame editing" : "Trim and hold frames"}</div>
    <p className="text-muted">{project.timelineEditMode
      ? "Trims and holds travel with each take. Later shots follow contiguously. Verify current takes after replacing media."
      : "Preview a cut made from the current whole takes before enabling frame edits. Later shots will follow each trim or hold."}</p>
    <Button disabled={busy || project.shots.length === 0 || project.shots.some(shot => !shot.clip)} onClick={prepare}>
      {project.timelineEditMode ? "Verify current takes" : "Preview frame editing"}
    </Button>
    {project.shots.some(shot => !shot.clip) && <p className="text-muted">Every shot needs a selected clip before the cut can be verified.</p>}
    {preview && <div className="space-y-2 border-t border-line pt-2">
      <p>Cut length: {preview.previousSeconds.toFixed(3)} → {preview.totalSeconds.toFixed(3)} seconds · {preview.mode.fps} fps.</p>
      <p className="text-muted">Review the new contiguous timing. Existing valid edits are retained; other takes start with their whole source.</p>
      <ul>{preview.edits.map(({ shotId, edit }) => <li key={shotId}>
        {project.shots.find(shot => shot.id === shotId)?.label ?? shotId}: source frames {edit.inFrame}–{edit.outFrame - 1}, hold {edit.holdFrames} frames
      </li>)}</ul>
      <div className="flex gap-2">
        <Button variant="primary" disabled={busy} onClick={apply}>{project.timelineEditMode ? "Save verified takes" : "Use frame editing"}</Button>
        <Button disabled={busy} onClick={() => { setPreview(null); setError(null); }}>Cancel conversion</Button>
      </div>
    </div>}
    {error && <p role="alert" className="text-danger">{error}</p>}
  </section>;
}
