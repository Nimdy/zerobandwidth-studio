"use client";
import { viewUrl } from "@/lib/api-client";
import { PanelTitle } from "@/components/ui/primitives";
import type { DirectorStillDirectionReview } from "@/lib/director/still-direction-types";
import { artistAuthoredInstruction } from "@/lib/projects/artist-still-direction";
import { applyAdvisories, COMPOSITION_RULES } from "@/lib/projects/prompt-advisories";

/** Read the same exact preview as Advanced; authorization remains in conversation. */
export function DirectorStillDirectionReviewCard({review,historical=false}:{review:DirectorStillDirectionReview;historical?:boolean}){
  return <section aria-label="Reviewed opening still instruction" className="mt-3 space-y-3 border-t border-line pt-3">
    <PanelTitle>Shot {review.shotNumber} · {review.label}</PanelTitle>
    {historical&&<p className="text-muted">Earlier recorded preview. Review the current exact sources before another decision.</p>}
    <p>{review.engine??"Recorded legacy preview"}{review.width&&review.height?` · ${review.width}×${review.height}`:""}{review.seed!==undefined?` · seed ${review.seed}`:""}</p>
    {review.proposal ? <div data-still-proposal="director" className="space-y-2">
      <p className="text-xs font-semibold uppercase tracking-wide text-accent">Proposed by the Director — not your words</p>
      <p className="text-muted">Current: <span className="whitespace-pre-wrap break-words">{review.proposal.previousInstruction}</span></p>
      <p className="whitespace-pre-wrap break-words text-fg">Proposed: {review.preview.direction.exactInstruction}</p>
      {review.proposal.changed.length>0&&<p>What changes: {review.proposal.changed.map(row=>`${row.asked} (${row.edit})`).join("; ")}</p>}
      {review.proposal.kept.length>0&&<p>What stays: {review.proposal.kept.map(row=>row.words?`${row.keep}: “${row.words}”`:`${row.keep}: carried by the pictures`).join("; ")}; the ordered images below are unchanged.</p>}
      <p className="text-muted">{review.proposal.check.verdict==="satisfies"?"Checked against your request (the words, not a picture).":"Not checked against your request; read it before you save."}</p>
      <ul className="list-disc pl-5 text-xs text-muted">{review.proposal.limitations.map(line=><li key={line}>{line}</li>)}</ul>
    </div> : review.replaces&&review.instructionOrigin==="artist-words" ? <div data-still-proposal="artist" className="space-y-2">
      <p className="text-xs font-semibold uppercase tracking-wide text-accent">Your exact words</p>
      <p className="text-muted">Current: <span className="whitespace-pre-wrap break-words">{review.replaces.previousInstruction}</span></p>
      <p className="whitespace-pre-wrap break-words text-fg">Yours: {review.preview.direction.exactInstruction}</p>
    </div> : <p className="whitespace-pre-wrap break-words text-fg">{review.preview.direction.exactInstruction}</p>}
    {applyAdvisories(artistAuthoredInstruction(review.preview.direction.exactInstruction), COMPOSITION_RULES).map(advisory => <p key={advisory.code} data-prompt-advisory={advisory.code} className="rounded border border-warm/40 bg-warm/5 px-2.5 py-2 text-xs text-warm">
      <span className="font-semibold">&ldquo;{advisory.match}&rdquo;</span> — {advisory.message}
    </p>)}
    <ol className="grid grid-cols-3 gap-2">
      {review.preview.direction.inputs.map((input,index)=><li key={`${index}:${input.sha256}`} className="min-w-0 rounded border border-line p-2">
        <a href={viewUrl(input.ref)} target="_blank" rel="noreferrer"><img src={viewUrl(input.ref, { width: 320 })} alt={`Ordered input ${index+1}: ${input.role}, ${input.origin.kind}`} className="max-h-44 w-full object-contain" /></a>
        <p>Input {index+1} · {review.orderedInputLabels?.[index]??input.origin.kind} · {input.role}</p>
        <details><summary className="cursor-pointer text-accent">Exact source</summary><p className="break-all font-mono">{input.sha256}</p><p>{input.ref.filename}</p></details>
      </li>)}
    </ol>
    <details><summary className="cursor-pointer text-accent">Preview identity</summary><p className="break-all font-mono">{review.preview.previewSha256}</p></details>
    {!historical&&<p>{review.proposal?"Save the Director's proposed words on their card, or tell the Director your own exact words instead.":review.replaces?"Save your exact words on their card.":"Tell the Director to save this exact opening still instruction."} Saving does not generate or approve an image.</p>}
  </section>;
}
