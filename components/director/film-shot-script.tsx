"use client";
import type { FilmPanelMetadataV1 } from "@/lib/projects/film-board-types";

/** Script evidence stays separate from VoiceLine/audio and from render instructions. */
export function FilmShotScript({ film, names = {} }: { film: FilmPanelMetadataV1; names?: Readonly<Record<string,{readonly name:string}>> }) {
  return <section aria-label="Film script and timing" className="min-w-0 space-y-2 rounded border border-line p-3 text-xs">
    <p>{film.durationFrames} planned frames at {film.fps} fps · start frame {film.startFrame}. Build preserves this timing and leaves still instructions for your image review. Generated clips can differ in length; review actual clip timing on Edit.</p>
    {film.dialogue.map((row) => <div className="space-y-1" key={row.line.id}>
      <p className="text-warm">Unvoiced script line · recording needed · {row.line.speakerText ?? "speaker cue unresolved"}</p>
      <blockquote className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{row.line.text}</blockquote>
      <p className="text-muted">{row.speakerBinding.origin === "artist" ? `Speaker identity chosen by you: ${names[row.speakerBinding.characterId]?.name ?? row.speakerBinding.characterId}.` : "Speaker identity is unresolved."} The script does not attach audio or establish a measured speaking interval.</p>
    </div>)}
    {film.coverageLineIds.length > 0 && <p className="text-muted">This shot also covers {film.coverageLineIds.length} script lines assigned elsewhere. No repeated utterance is added.</p>}
  </section>;
}
