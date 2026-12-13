"use client";
import { Button, Spinner } from "@/components/ui/primitives";
import { viewUrl } from "@/lib/api-client";
import { filmCastCandidatesNote, filmCastPickAction, type FilmCastStepView, type FilmNextAction } from "@/lib/director/film-next-step";
import { cn } from "@/lib/utils";

const VIEW_WORDS: Readonly<Record<string, string>> = { body: "Full Body", front: "Front", headshot: "Headshot", side: "Side", back: "Back" };

/**
 * THE CANDIDATES, SIDE BY SIDE, WITH THEIR CLIPS (owner, 2026-11-16: "generat a example of her in differnet poses and
 * video... so the user can create a new char and experience it"). One column per candidate: the drawing, its clip
 * when one was made, and the exact words each was drawn and moved with. Picking is the artist's own press on a
 * finished drawing; the presses beside it (bring them to life, draw again) carry their GPU budget in their label.
 * Shared by the Film next-step card and the Director's panel, so the two always show the same candidates.
 */
export function FilmCastGallery({ cast, disabled, onAction, source = true }: { cast: FilmCastStepView; disabled: boolean; onAction: (action: FilmNextAction) => void;
  /** False where the card already shows her photo beside the look (before anything is drawn). */
  source?: boolean }) {
  const variant = cast.variant;
  if (!variant) return null;
  return <section aria-label={`${variant.name} candidates`} className="space-y-3">
    {source && variant.source && <div className="flex items-center gap-3 text-xs text-muted">
      <img src={viewUrl(variant.source.ref, { width: 320 })} alt={`${variant.sourceName}'s ${VIEW_WORDS[variant.source.view] ?? variant.source.view} picture`} className="h-14 w-11 shrink-0 rounded object-cover" />
      <p className="min-w-0">Drawn from {variant.sourceName}&apos;s own {VIEW_WORDS[variant.source.view] ?? variant.source.view} picture, in look {variant.letter}&apos;s style: {variant.medium}. {variant.sourceName} is never changed.</p>
    </div>}
    {/* What these are, said once (owner, 2026-11-17: "I dont even know what … am I doing"). */}
    <p className="max-w-3xl text-xs leading-relaxed text-muted" data-cast-candidates-note="">{filmCastCandidatesNote(variant)}</p>
    <ol className="grid max-w-3xl grid-cols-1 gap-3 sm:grid-cols-3">
      {variant.candidates.map((candidate) => {
        const pick = filmCastPickAction(cast, candidate.index);
        const chosen = !!candidate.runId && candidate.runId === variant.selectedRunId;
        /* A frame takes a portrait's height only once there is something in it or on its way; before the first press
           it is a short slot, so three empty frames never push the card's button off the screen. */
        const filling = !!candidate.ref || candidate.status === "queued" || candidate.status === "rendering";
        return <li key={candidate.index} data-cast-candidate={candidate.index} className={cn("min-w-0 space-y-2 rounded-xl border p-2", chosen ? "border-accent shadow-[0_0_0_1px_var(--color-accent)]" : "border-line")}>
          <div className={cn("relative grid place-items-center overflow-hidden rounded-lg bg-line/30", filling ? "aspect-[3/4]" : "h-20")}>
            {candidate.ref
              ? <a href={viewUrl(candidate.ref)} target="_blank" rel="noreferrer" aria-label={`Open candidate ${candidate.index + 1} at full size`} className="block h-full w-full">
                <img src={viewUrl(candidate.ref, { width: 640 })} alt={`${variant.name}, candidate ${candidate.index + 1}: ${candidate.label}`} className="h-full w-full object-contain" />
              </a>
              : <p className="px-3 text-center text-xs text-muted">{candidate.status === "rendering" ? <><Spinner /> Drawing…</> : candidate.status === "queued" ? "Waiting its turn on the GPU" : candidate.status === "failed" ? `Didn't finish: ${candidate.error ?? "it stopped."}` : "Not drawn yet"}</p>}
          </div>
          <p className="text-xs font-semibold">Candidate {candidate.index + 1} · {candidate.label}{chosen ? <span className="font-normal text-accent"> · {variant.officialId ? "official" : "your pick"}</span> : null}</p>
          {candidate.clip && (candidate.clip.status === "completed"
            ? <video src={`/api/lab/runs/${candidate.clip.runId}/playable`} aria-label={`Candidate ${candidate.index + 1} brought to life`} controls loop muted playsInline preload="metadata" className="w-full rounded-lg bg-black" />
            : <p className="text-2xs text-muted">{candidate.clip.status === "failed" ? `The clip didn't finish: ${candidate.clip.error ?? "it stopped."}` : candidate.clip.status === "rendering" ? "Bringing to life…" : "Clip waiting its turn on the GPU"}</p>)}
          <details className="text-2xs text-muted"><summary className="focusable cursor-pointer">The exact words</summary>
            <p className="mt-1 leading-relaxed"><span className="font-semibold text-fg/80">Drawn with: </span>{candidate.instruction}</p>
            <p className="mt-1 leading-relaxed"><span className="font-semibold text-fg/80">Clip: </span>{candidate.motion}</p>
          </details>
          {pick && <Button size="sm" variant={chosen ? "subtle" : "primary"} className="w-full" disabled={disabled || chosen} onClick={() => onAction(pick)}>{chosen ? "Picked" : "Pick this one"}</Button>}
        </li>;
      })}
    </ol>
    {cast.more.length > 0 && <div className="flex flex-wrap items-center gap-2">
      {cast.more.map((entry) => <Button key={entry.label} size="sm" variant="subtle" disabled={disabled} onClick={() => onAction(entry.action)}>{entry.label}</Button>)}
    </div>}
  </section>;
}
