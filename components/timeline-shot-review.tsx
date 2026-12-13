"use client";
import { useRef, useState } from "react";
import { Button, CONTROL_SURFACE, PANEL_1, Select } from "@/components/ui/primitives";
import { approveShot, fetchProject, patchShot, renderStage, restoreShotTake, viewUrl } from "@/lib/api-client";
import { cn, randomSeed } from "@/lib/utils";
import type { Project, Shot } from "@/lib/projects/types";
import { shotNumber } from "@/lib/projects/shot-number";
import { motionSeedOf } from "@/lib/projects/shot-seeds";

/** Timeline craft actions use the Shot's existing mutation and guarded admission. */
export function TimelineShotReview({ project, shot, onProjectUpdated, onOpenShot }: {
  project: Project;
  shot: Shot;
  onProjectUpdated: (project: Project) => void;
  onOpenShot?: (shotId: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previewStamp, setPreviewStamp] = useState<string | null>(null);
  const [slip, setSlip] = useState(shot.clipStartSeconds ?? 0);
  const [dissolve, setDissolve] = useState(shot.transitionInSeconds ?? 0);
  const submitting = useRef(false);
  const inFlight = shot.status === "queued" || shot.status === "rendering";
  const previous = shot.takes?.find((take) => take.createdAt === previewStamp) ?? null;

  async function retake() {
    if (submitting.current || inFlight) return;
    submitting.current = true;
    setBusy(true);
    setError(null);
    try {
      const drawn = randomSeed();
      const current = motionSeedOf(shot);
      const motionSeed = drawn === current ? (drawn + 1) % 2_147_483_647 : drawn;
      // Do not resend a stale card's prompt, package, geometry or source fields.
      // Persisting the seed first is the same sequence the Shot card uses; a retake writes the clip's own seed, never the still's.
      await patchShot(project.id, shot.id, { motionSeed });
      await renderStage(project.id, shot.id, "clip", false, "ltx-template-reference");
      onProjectUpdated(await fetchProject(project.id));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not start the retake.");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  /**
   * SLIP: start this take further in, without moving the cut.
   *
   * A generated take often does not settle immediately, and a retake costs
   * minutes and re-rolls everything. This costs nothing and keeps the shot
   * exactly where the beat cut put it — the slot, the index and the length are
   * all untouched, so only WHICH FRAMES PLAY changes.
   *
   * It is a plain Shot PATCH: the slip is editorial and reaches no render
   * input, so nothing is marked stale and no take is discarded.
   */
  async function saveSlip(seconds: number) {
    if (submitting.current || inFlight) return;
    submitting.current = true;
    setBusy(true);
    setError(null);
    try {
      await patchShot(project.id, shot.id, { clipStartSeconds: seconds > 0 ? seconds : null });
      onProjectUpdated(await fetchProject(project.id));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the start point.");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  /**
   * SOFT CUT INTO THIS SHOT — and it changes what gets RENDERED, which is why
   * it is here beside the take rather than on an export panel.
   *
   * A dissolve overlaps two clips, so the film would SHORTEN by its length and
   * every later cut would slide off the beat. The fix is that this shot carries
   * the handle: it is rendered `transitionInSeconds` longer than its slot and
   * the dissolve ends exactly on the planned cut. So setting this on a shot
   * that already has a take means that take has no handle to give — the export
   * clamps the dissolve to whatever overrun exists, usually nothing. The panel
   * says so rather than letting a producer find out at the export.
   */
  async function saveDissolve(seconds: number) {
    if (submitting.current || inFlight) return;
    submitting.current = true;
    setBusy(true);
    setError(null);
    try {
      await patchShot(project.id, shot.id, { transitionInSeconds: seconds > 0 ? seconds : null });
      onProjectUpdated(await fetchProject(project.id));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the soft cut.");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  async function useTake() {
    if (!previous || submitting.current || inFlight) return;
    submitting.current = true;
    setBusy(true);
    setError(null);
    try {
      await restoreShotTake(project.id, shot.id, previous.createdAt);
      onProjectUpdated(await fetchProject(project.id));
      setPreviewStamp(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not use that take.");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  async function keepTake() {
    if (!shot.clip || shot.status === "approved" || submitting.current || inFlight) return;
    submitting.current = true;
    setBusy(true);
    setError(null);
    try {
      await approveShot(project.id, shot);
      onProjectUpdated(await fetchProject(project.id));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not keep the take.");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <div className={cn(PANEL_1, "space-y-3 p-3")}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-auto text-sm font-medium">#{shotNumber(shot, project.shots)} · {shot.label}</span>
        <Button size="sm" disabled={busy || inFlight || !shot.clip} onClick={retake}>
          {busy ? "Saving…" : inFlight ? "Take in progress" : "Retake · a few minutes"}
        </Button>
        <Button size="sm" variant="primary" disabled={busy || inFlight || !shot.clip || shot.status === "approved"} onClick={keepTake}>
          {shot.status === "approved" ? "Take kept" : "Keep current take"}
        </Button>
        {onOpenShot && <Button size="sm" variant="subtle" onClick={() => onOpenShot(shot.id)}>Edit still direction</Button>}
      </div>
      <p className="text-xs text-muted">Retake creates a new variation using the saved instructions, opening still and settings. The current take stays available while it renders.</p>
      {shot.clip && !project.timelineEditMode && (
        <div className="flex flex-wrap items-end gap-2 text-xs" aria-label="Start this take further in">
          <label>
            Start this take
            <input
              className={cn(CONTROL_SURFACE, "ml-1 w-20 p-1")}
              aria-label="Start this take (seconds in)"
              type="number"
              min={0}
              max={shot.durationSeconds}
              step="0.1"
              value={slip}
              disabled={busy || inFlight}
              onChange={(event) => setSlip(Number(event.target.value))}
            />
            <span className="ml-1">seconds in</span>
          </label>
          <Button size="sm" variant="subtle" disabled={busy || inFlight || slip === (shot.clipStartSeconds ?? 0)} onClick={() => saveSlip(slip)}>
            Save start point
          </Button>
          {(shot.clipStartSeconds ?? 0) > 0 && (
            <Button size="sm" variant="subtle" disabled={busy || inFlight} onClick={() => { setSlip(0); saveSlip(0); }}>
              Play from the beginning
            </Button>
          )}
          <span className="text-muted">
            Skips the first seconds of the rendered take when a move needs a moment to settle.
            The cut does not move — this shot keeps its place and its length.
            {shot.clip
              ? " This take was rendered at its slot length, so skipping into it leaves less than the slot needs and the export SLOWS the rest to fill it — measured at 1.59× on a 2s skip. Re-render the shot after saving to give it the extra seconds."
              : " This shot will be rendered that much longer so the rest still plays at normal speed."}
          </span>
        </div>
      )}
      {!!shot.takes?.length && (
        <div className="flex flex-wrap items-center gap-2" aria-label="Take history">
          <Button size="sm" variant="subtle" onClick={() => setPreviewStamp(null)} aria-pressed={!previous}>Current take</Button>
          {[...shot.takes].reverse().map((take, index) => (
            <Button key={take.createdAt} size="sm" variant="subtle" onClick={() => setPreviewStamp(take.createdAt)} aria-pressed={previous?.createdAt === take.createdAt} title={new Date(take.createdAt).toLocaleString()}>
              Previous take {index + 1}
            </Button>
          ))}
        </div>
      )}
      {previous && (
        <div className="space-y-2">
          <video key={previous.createdAt} src={viewUrl(previous.clip)} controls playsInline className="max-h-80 w-full rounded-md bg-black object-contain" />
          <div className="flex items-center gap-3">
            <Button size="sm" disabled={busy || inFlight} onClick={useTake}>Use this take</Button>
            <span className="text-xs text-muted">The current take moves into history.</span>
            {previous.clipRunId && <a href={`/runs/${encodeURIComponent(previous.clipRunId)}`} className="focusable text-xs text-accent">Inspect Run ↗</a>}
          </div>
        </div>
      )}
      {shotNumber(shot, project.shots) > 1 && !project.timelineEditMode && (
        <div className="flex flex-wrap items-end gap-2 text-xs" aria-label="Soft cut into this shot">
          <label>
            Dissolve in over
            <Select
              size="sm" inline className="ml-1"
              aria-label="Dissolve into this shot (seconds)"
              value={dissolve}
              disabled={busy || inFlight}
              onChange={(event) => setDissolve(Number(event.target.value))}
            >
              <option value={0}>a hard cut</option>
              <option value={0.25}>0.25s</option>
              <option value={0.5}>0.5s</option>
              <option value={1}>1s</option>
              <option value={2}>2s</option>
            </Select>
          </label>
          <Button size="sm" variant="subtle" disabled={busy || inFlight || dissolve === (shot.transitionInSeconds ?? 0)} onClick={() => saveDissolve(dissolve)}>
            Save the cut
          </Button>
          <span className="text-muted">
            The dissolve ends on this shot&rsquo;s cut, so the beat does not move.
            {shot.clip
              ? " This take is already rendered at its slot length, so it has no extra frames for a dissolve to use — re-render it after saving, or the export will shorten the dissolve to fit."
              : " This shot will be rendered that much longer to give the dissolve something to use."}
          </span>
        </div>
      )}
      {error && <p role="alert" className="text-xs text-danger">{error}</p>}
    </div>
  );
}
