"use client";
import { useEffect, useState } from "react";
import { PanelTitle } from "@/components/ui/primitives";
import { viewUrl } from "@/lib/api-client";
import type { DirectorCharacterReferenceReading } from "@/lib/director/character-reference-types";

/** The same managed-reference evidence as Advanced, presented inside the conversation. */
export function DirectorCharacterReferenceReview({ reading }: { reading: DirectorCharacterReferenceReading }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  if (!reading.characters.length && !reading.error) return null;
  const historical = reading.historicalSource === true;
  const records = <>
    {reading.error && <p role={historical ? undefined : "alert"} className={historical ? "text-muted" : "text-warm"}>{reading.error}</p>}
    {reading.characters.map(person => <div key={person.characterId} className="space-y-2 rounded-lg border border-line p-2">
      <PanelTitle as="h4">{person.name}</PanelTitle>
      <p>{person.castable ? "Castable selected identity" : "Selected identity is not castable"} · {!person.required.length ? "Reviewed complete-form source; no additional managed view required" : person.managedViewsReady ? "Requested references reviewed and confirmed" : "Reference onboarding incomplete"}</p>
      {!!person.missing.length && <p className="text-muted">Still needed: {person.missing.map(view => view === "headshot" ? "Headshot" : "Full Body / complete form").join(" and ")}.</p>}
      <p className="text-2xs text-muted">The selected complete-figure source remains the identity. A managed view does not replace it.</p>
      {!person.required.length && !person.baselineInventoryReady && <p className="text-2xs text-muted">Optional managed Headshot / Full Body inventory is incomplete. No additional view is claimed as generated.</p>}
      <p className="break-all text-2xs text-muted">Reviewed source SHA-256: {person.sourceSha256}{person.sourceRunId ? <><br />Source Run: {person.sourceRunId}</> : null}</p>
      {person.views.filter(view => person.required.includes(view.targetView) || view.preview || view.adopted || view.reusedSource).map(view => {
        const label = view.targetView === "headshot" ? "Headshot" : "Full Body / complete form";
        const rejected = view.output?.review?.verdict === "fail";
        const elapsed = view.run ? Math.max(0, Math.floor(((view.run.finishedAt ? Date.parse(view.run.finishedAt) : now) - Date.parse(view.run.startedAt ?? view.run.createdAt)) / 1000)) : null;
        return <div key={view.targetView} className="space-y-2 rounded border border-line p-2" aria-label={`${person.name} ${label}`}>
          <div className="flex items-center justify-between gap-2"><strong>{label}</strong><span>{view.reusedSource ? "Reused reviewed source" : view.adopted ? "Adopted" : rejected ? "Rejected" : view.output ? "Ready for image review" : view.run?.status ?? (view.preview ? "Instructions to review" : "Not prepared")}</span></div>
          {view.reusedSource && <>
            <p>Active inventory: the exact reviewed original complete-figure image, reused without generation.</p>
            <a href={viewUrl(view.reusedSource.sourceRef)} target="_blank" rel="noreferrer" aria-label={`Inspect ${person.name} reused Full Body source at full resolution`}><img src={viewUrl(view.reusedSource.sourceRef, { width: 640 })} alt={`${person.name} original complete-figure source reused as Full Body`} className="max-h-80 w-full rounded object-contain" /></a>
            <p className="break-all text-2xs text-muted">Original source Run: {view.reusedSource.sourceRunId}<br />Reused image SHA-256: {view.reusedSource.sourceSha256}<br />{view.reusedSource.actor === "agent" ? "Simulated filmmaker review · owner personal review remains separate" : "Artist review"} · zero new image Runs</p>
            {view.output && <p className="text-muted">Preserved prior generated candidate: {rejected ? "rejected" : "not selected by this reuse"}. It is separate from the active reused inventory.</p>}
          </>}
          {view.error && <p role="alert" className="text-warm">{view.error}</p>}
          {view.preview && <details><summary className="focusable cursor-pointer text-muted">Exact instructions and source</summary>
            <p className="mt-2 whitespace-pre-wrap leading-relaxed">{view.preview.candidate.intent.exactPrompt}</p>
            <p className="mt-2 break-all text-2xs text-muted">Source SHA-256: {view.preview.candidate.sourceArtifact.artifactSha256}<br />Instruction SHA-256: {view.preview.candidate.intent.exactPromptSha256}</p>
          </details>}
          {view.run && <p role="status">{view.run.status} · {elapsed}s elapsed · 1/1 authorized image Run committed · 0 remaining · no variants or retries</p>}
          {view.run?.error && <p className="text-warm">{view.run.error}</p>}
          {view.output && <>
            <a href={view.output.output.href} target="_blank" rel="noreferrer" aria-label={`Inspect ${person.name} ${label} at full resolution`}><img src={view.output.output.href} alt={`${person.name} ${label} from the exact reserved Run`} className="max-h-80 w-full rounded object-contain" /></a>
            <p className="break-all text-2xs text-muted">Run: {view.output.runId}<br />Image SHA-256: {view.output.outputReceipt.sha256}</p>
            {view.actor === "agent" && <p className="text-muted">Simulated filmmaker review · owner personal review remains separate</p>}
            {!view.reusedSource && <>
            {!view.adopted && <details open><summary className="focusable cursor-pointer">Image checks before adoption</summary><ul className="mt-2 space-y-1 pl-4 list-disc">
              {view.output.humanReviewProtocol.questions.map(question => <li key={question.id}>{question.question}</li>)}
            </ul><p className="mt-2 text-muted">{historical ? "These are the recorded checks for an earlier source. The output and its review remain preserved in history."
              : rejected ? "This output is rejected and has not been adopted. Its Run and original selected identity are preserved. You can prepare revised exact instructions in chat; generation needs separate approval." : "Tell the Director your findings. If every displayed check passes, you can say so and explicitly ask to adopt this exact image."}</p></details>}
            </>}
          </>}
          {!historical && view.preview && !view.run && <p className="text-muted">Review these instructions, then approve them in chat and authorize exactly one new image for {person.name}&apos;s {label}.</p>}
        </div>;
      })}
    </div>)}
  </>;
  return <section aria-label={historical ? "Earlier character reference history" : "Character reference onboarding"} className="space-y-3 rounded-xl border border-accent/30 p-3 text-xs">
    <PanelTitle>{historical ? "Earlier character references" : "Character references"}</PanelTitle>
    {historical ? <>
      <p>This reference phase belongs to an earlier project source. Its original source note and records remain available in history.</p>
      <details><summary className="focusable cursor-pointer text-muted">Recorded character-reference source and history</summary><div className="mt-2 space-y-3">{records}</div></details>
    </> : records}
  </section>;
}
