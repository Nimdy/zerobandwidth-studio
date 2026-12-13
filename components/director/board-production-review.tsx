"use client";
import { PanelTitle } from "@/components/ui/primitives";
import { viewUrl } from "@/lib/api-client";
import type { DirectorBoardProductionReview } from "@/lib/director/board-production-types";

/** Existing Board and worker evidence, with every decision made in conversation. */
export function DirectorBoardProductionReviewCard({ review, historical = false }: { readonly review: DirectorBoardProductionReview; readonly historical?: boolean }) {
  return <section aria-label="Board production review" className="mt-3 space-y-3 rounded-xl border border-accent/30 p-3 text-xs">
    <PanelTitle>Storyboard · {review.panels.length} panels</PanelTitle>
    {historical && <p className="text-muted">Earlier recorded review. Show the current Board before another decision.</p>}
    <p>{review.approved ? "This exact Board gate was current when read." : "Board proposal; approval and building remain separate from image generation."} Sketches are concept material and do not establish character fidelity or approve production stills.</p>
    {review.buildError && <p role="alert" className="text-warm">Build is blocked: {review.buildError}</p>}
    {review.panels.map(panel => <article key={panel.panelId} aria-label={`Panel ${panel.number}: ${panel.label}`} className="space-y-2 rounded-lg border border-line p-2">
      <PanelTitle as="h4">{panel.number} · {panel.label} · Scene {panel.sceneNumber}</PanelTitle>
      <p>{panel.seconds}s · {panel.built ? "Production Shot built" : "Production Shot not built"} · {panel.phase}{panel.image && !panel.current ? " · earlier image; source changed" : ""}</p>
      {panel.error && <p role="alert" className="text-warm">{panel.error}</p>}
      {panel.image && <a href={viewUrl(panel.image)} target="_blank" rel="noreferrer" aria-label={`Inspect panel ${panel.number} at full resolution`}><img src={viewUrl(panel.image, { width: 640 })} alt={`Recorded sketch for panel ${panel.number}: ${panel.label}`} className="max-h-80 w-full rounded object-contain" /></a>}
      <p className="whitespace-pre-wrap break-words">{panel.instruction}</p>
      {panel.motion && <p className="whitespace-pre-wrap break-words text-muted">Movement: {panel.motion}</p>}
      <p className="break-all text-2xs text-muted">Engine: {panel.engine} · Seed: {panel.seed}<br />Panel: {panel.panelId}<br />Panel SHA-256: {panel.panelSha256}<br />Sketch source SHA-256: {panel.sourceSha256 ?? "Unavailable"}<br />Image Run: {panel.runId ?? "None"}</p>
      {panel.job && <p role="status" className="break-all text-muted">Worker Run {panel.job.id}: {panel.job.status}{panel.job.startedAt ? ` · started ${panel.job.startedAt}` : ` · queued ${panel.job.createdAt}`}{panel.job.finishedAt ? ` · finished ${panel.job.finishedAt}` : ""}. Each authorized request covers one image; no variants or retries.</p>}
    </article>)}
    {!!review.findings.length && <div className="space-y-2 border-t border-line pt-2" aria-label="Exact Board findings">
      <PanelTitle as="h4">Review findings</PanelTitle>
      {review.findings.map((finding, index) => <p key={`${finding.code}:${index}`} className={finding.severity === "block" ? "text-warm" : "text-muted"}>{finding.severity} {finding.code}: {finding.message}</p>)}
    </div>}
    <p className="break-all text-2xs text-muted">Review: {review.messageId}<br />Board SHA-256: {review.contentSha256}<br />Findings SHA-256: {review.findingsSha256}</p>
    {!historical && <p className="text-accent">Tell the Director the exact quoted picture words to change, approve this exact Board and build its Shots, or authorize one pending panel sketch: it offers that decision as a card, and nothing runs until you press it. No image or motion is authorized by this review.</p>}
  </section>;
}

/** Read-only output of the existing Film shot editor; Save is a separate chat decision. */
export function DirectorBoardPictureEditReviewCard({ review, historical = false }: { readonly review: import("@/lib/director/board-production-types").DirectorBoardPictureEditReview; readonly historical?: boolean }) {
  const rows = [["Source picture words", "words"], ["Compiled sketch", "sketchPrompt"], ["Compiled opening still", "stillInstruction"], ["Compiled motion", "motionInstruction"]] as const;
  return <section aria-label="Exact Board picture-change preview" className="mt-3 space-y-3 rounded-xl border border-accent/30 p-3 text-xs">
    <PanelTitle>Panel {review.panelNumber} · picture change to review</PanelTitle>
    {historical && <p className="text-muted">Earlier recorded picture-change preview. Show the current Board before another decision.</p>}
    <p>This preview has saved no artifact or image. Accepting it explicitly saves an accepted, locked Film Shots version and projects its Board section through the existing manual editor. Earlier versions remain preserved.</p>
    {review.frame && <p>Explicit framing change: open wide framing.</p>}
    {review.omittedProp && <p>Explicitly omit this Shot&apos;s recorded prop detail: {review.omittedProp.phrase}.</p>}
    {rows.map(([label, field]) => <div key={field} className="space-y-2 border-t border-line pt-2">
      <PanelTitle as="h4">{label}</PanelTitle>
      <div className="grid grid-cols-2 gap-3"><div className="min-w-0"><p className="text-muted">Original</p><p className="whitespace-pre-wrap break-words">{review.original[field]}</p></div><div className="min-w-0"><p className="text-accent">Proposed</p><p className="whitespace-pre-wrap break-words">{review.proposed[field]}</p></div></div>
    </div>)}
    <p className="break-all text-2xs text-muted">Base Film Shots: {review.expectedBase.id}<br />Base content SHA-256: {review.expectedBase.contentSha}<br />Preview SHA-256: {review.previewSha256}</p>
    {!historical && <p className="text-accent">If these exact changes are right, tell the Director: Accept this exact picture change. It offers the acceptance as a card, and nothing is accepted until you press it. This accepts text for production; it generates and visually approves no image.</p>}
  </section>;
}
