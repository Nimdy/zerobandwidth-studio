"use client";
import { viewUrl } from "@/lib/api-client";
import { PanelTitle } from "@/components/ui/primitives";
import type { DirectorCutReview, DirectorCutExport } from "@/lib/director/cut-types";

/** Existing selected takes and exports, reviewed in the project conversation. */
export function DirectorCutReviewCard({review,exported,historical=false}: {
  readonly review?: DirectorCutReview;
  readonly exported?: DirectorCutExport;
  readonly historical?: boolean;
}) {
  const previous = review?.exportSource.priorFinalCut;
  const movie = exported ?? previous;
  return <section aria-label="Cut review" className="mt-3 space-y-3 rounded-xl border border-accent/30 p-3 text-xs">
    {historical && <p className="text-muted">Earlier recorded cut · ask to see the current cut before another edit or export.</p>}
    {review && <>
      <PanelTitle>Cut review · {review.totalSeconds.toFixed(3)} seconds</PanelTitle>
      <p>{review.edits.length} selected takes · {review.mode.fps} fps · {review.enabled ? "Saved cut" : "Preview · not saved"}</p>
      <div className="space-y-2">{review.edits.map(take => <article key={take.shotId} aria-label={`Shot ${take.number} selected take`} className="rounded-lg border border-line p-2">
        <PanelTitle as="h4">{take.number} · {take.label}</PanelTitle>
        <p>Frames [{take.edit.inFrame}, {take.edit.outFrame}) of {take.edit.source.frameCount} · {take.edit.holdFrames} held frames</p>
        <details className="mt-1"><summary className="focusable cursor-pointer text-accent">Inspect source take</summary>
          <video controls preload="metadata" playsInline src={viewUrl(take.edit.source.ref)} className="mt-2 aspect-video w-full rounded bg-black" aria-label={`Shot ${take.number} source take`} />
          <p className="mt-1 text-muted">The player shows the complete original take. The cut uses the selected frame boundaries.</p>
          <p className="mt-1 break-all text-2xs text-muted">Run: {take.edit.source.clipRunId ?? "Uploaded take"}<br />SHA-256: {take.edit.source.sha256}<br />File: {take.edit.source.ref.subfolder}/{take.edit.source.ref.filename}</p>
        </details>
      </article>)}</div>
      {!historical && <p className="text-accent">{review.enabled ? "Tell me what to trim, or ask to export this exact cut for review." : "Tell me to use this exact cut, then review its saved timing before export."}</p>}
      <details><summary className="focusable cursor-pointer text-2xs text-accent">Recorded cut identity</summary>
        <p className="mt-1 break-all text-2xs text-muted">Project: {review.projectId}<br />Review: {review.messageId}<br />Source SHA-256: {review.sourceSha256}</p>
      </details>
    </>}
    {movie && <div aria-label="Recorded provisional movie" className="space-y-2">
      <PanelTitle>{exported ? "Export ready for review" : "Previous export"}</PanelTitle>
      {!exported && <p className="text-muted">This earlier export can differ from the current cut.</p>}
      <video controls preload="metadata" playsInline src={viewUrl(movie.ref)} className="aspect-video w-full rounded bg-black" aria-label="Play provisional film" />
      <a href={viewUrl(movie.ref)} target="_blank" rel="noreferrer" className="focusable text-accent">Open the playable movie</a>
      <p className="text-muted">{movie.clipCount} clips · provisional export · awaiting release review</p>
      {exported?.actor === "agent" && <p className="text-muted">Prepared by the simulated filmmaker. The owner’s personal film verdict remains pending.</p>}
    </div>}
  </section>;
}
