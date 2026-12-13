"use client";
import { useEffect, useRef, useState } from "react";
import { Button, Heading, PANEL_1, Select, Textarea } from "@/components/ui/primitives";
import { previewStyleDemo, styleAssetUrl, type StyleDemoProjection, type StyleLibraryEntry } from "@/lib/api-client";
import { styleDemoRunIsActive, type StyleDemoReview, type StyleDemoRunProjection } from "@/lib/projects/style-demo-contract";
import { cn } from "@/lib/utils";

/** Review is local until the producer explicitly queues the displayed image and words. */
export function StyleDemoReviewPanel({ entry, state, onClose, onGenerate }: {
  entry: StyleLibraryEntry;
  state: StyleDemoProjection;
  onClose: () => void;
  onGenerate: (review: StyleDemoReview) => Promise<void>;
}) {
  const [openingId, setOpeningId] = useState(state.openings.some((opening) => opening.id === "proof") ? "proof" : "");
  const [motionPrompt, setMotionPrompt] = useState(entry.demo?.motionPrompt ?? entry.motionBias);
  const [review, setReview] = useState<StyleDemoReview | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestPending = useRef(false);
  const opening = state.openings.find((candidate) => candidate.id === openingId);
  const active = styleDemoRunIsActive(state.run);

  async function inspect() {
    if (requestPending.current || active || !opening || !motionPrompt.trim()) return;
    requestPending.current = true;
    setPending(true);
    setError(null);
    setReview(null);
    try {
      setReview(await previewStyleDemo(entry.id, openingId, motionPrompt));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not review this animation.");
    } finally {
      requestPending.current = false;
      setPending(false);
    }
  }

  async function generate() {
    if (requestPending.current || active || !review || review.motionPrompt !== motionPrompt || review.openingId !== openingId) return;
    requestPending.current = true;
    setPending(true);
    setError(null);
    try {
      await onGenerate(review);
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not start this animation.");
      // A refused review must be checked again before another explicit attempt.
      setReview(null);
    } finally {
      requestPending.current = false;
      setPending(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/85 p-4">
      <section role="dialog" aria-modal="true" aria-label={`Review ${entry.name} animation`} className={cn(PANEL_1, "max-h-full w-full max-w-4xl space-y-3 overflow-auto p-4")}>
        <Heading as="h2">Animate {entry.name}</Heading>
        <p className="text-sm text-muted">Image to video (I2V) · 16-second take · LTX 2.5 opening-image animation. The selected picture is the opening frame.</p>
        <label className="flex flex-col gap-1 text-sm">
          Opening image
          <Select aria-label="Animation opening image" value={openingId} disabled={pending || active} onChange={(event) => { setOpeningId(event.target.value); setReview(null); }}>
            <option value="" disabled>Choose an opening image</option>
            {state.openings.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.id === "proof" ? "Chosen library proof" : `Alternate render — ${candidate.id.slice("preview:".length)}`}</option>)}
          </Select>
        </label>
        {opening && (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img src={styleAssetUrl(opening.asset)} alt={`${entry.name} selected opening image`} className="max-h-[38vh] w-full rounded border border-line bg-black object-contain" />
        )}
        <label className="flex flex-col gap-1 text-sm">
          Exact motion instruction
          <Textarea aria-label="Exact animation motion instruction" rows={5} value={motionPrompt} disabled={pending || active} placeholder="Write the subject action, camera movement and treatment you want over this take." onChange={(event) => { setMotionPrompt(event.target.value); setReview(null); }} />
        </label>
        <p className="text-xs text-muted">Include character action and camera direction here. These exact words are submitted; no camera or environment text is added.</p>
        {entry.demo?.motionPrompt && <p className="text-xs text-muted">The previous demo’s instruction is loaded above for review and editing.</p>}
        {!entry.demo?.motionPrompt && entry.motionBias && <p className="text-xs text-muted">The saved motion note is loaded above for review and editing.</p>}
        {entry.demo?.motionPrompt && entry.motionBias && <div className="rounded border border-line p-2 text-xs text-muted">
          <p>Saved motion note — copy any part you want into the exact instruction above.</p>
          <pre className="whitespace-pre-wrap">{entry.motionBias}</pre>
        </div>}
        {review && <div className="space-y-1 rounded border border-line p-3 text-xs">
          <p>{review.width} × {review.height} at {review.outputFps} fps · {(review.frames / review.fps).toFixed(2)}s encoded</p>
          <pre className="whitespace-pre-wrap">{review.motionPrompt}</pre>
          <details>
            <summary className="cursor-pointer text-muted">Technical input details</summary>
            <p>Reviewed opening: {review.openingId} · {review.byteLength.toLocaleString()} bytes · seed {review.seed}</p>
            <p>Workflow: {review.packageId} · {review.renderBudgetId}</p>
            <p>Generation timing: {review.frames} frames at {review.fps} fps</p>
            <p className="break-all">Image SHA-256: {review.sha256}</p>
            <p className="break-all">Review SHA-256: {review.reviewSha256}</p>
          </details>
        </div>}
        {active && <p role="status" className="text-sm text-muted">Run {state.run?.runId} is {state.run?.phase}. Wait for this Run before starting another.</p>}
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <Button disabled={pending || active || !opening || !motionPrompt.trim()} onClick={() => void inspect()}>Review image and exact instruction</Button>
          <Button disabled={pending || active || !review} onClick={() => void generate()}>Render reviewed 16s animation</Button>
          <Button variant="ghost" disabled={pending} onClick={onClose}>Close animation review</Button>
        </div>
      </section>
    </div>
  );
}

export function StyleDemoRunStatus({ run, busy, onAdopt }: {
  run: StyleDemoRunProjection | null;
  busy: boolean;
  onAdopt: () => void;
}) {
  const [mediaError, setMediaError] = useState(false);
  const outputUrl = run?.output ? styleAssetUrl(run.output) : null;
  useEffect(() => { setMediaError(false); }, [run?.runId, outputUrl]);
  if (!run) return null;
  return <div className="space-y-1 rounded border border-line p-2 text-xs" role="status">
    <p>Animation: {run.phase}{run.adopted ? " · saved as demo" : ""}</p>
    {run.runId ? <a className="break-all text-accent underline" href={`/runs/${encodeURIComponent(run.runId)}`}>Run {run.runId}</a> : <p>No render Run has been admitted. Open animation review to prepare an explicit new attempt.</p>}
    {run.error && <p role="alert" className="text-danger">{run.error}</p>}
    {run.phase === "completed" && !run.adopted && <>
      {outputUrl ? <video src={outputUrl} aria-label="Completed animation for review" className="aspect-video w-full rounded bg-black" controls playsInline preload="metadata" onError={() => setMediaError(true)} /> : <p>The completed Run has no available clip to review.</p>}
      {mediaError && <p role="alert" className="text-danger">The completed clip could not load. Inspect its Run before using this demo.</p>}
      <p>Review the completed clip before using it as this style’s demo.</p>
      <Button size="sm" disabled={busy || !run.runId || !outputUrl || mediaError} onClick={onAdopt}>Use completed demo</Button>
    </>}
  </div>;
}
