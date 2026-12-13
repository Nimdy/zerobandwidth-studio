"use client";

import { FILM_EDITOR_GLASS, FilmShotPicture, FilmStateChip, sceneTone } from "@/components/editor/film-editor-parts";
import type { FilmEditorSlotContext, FilmEditorSlots } from "@/components/editor/film-editor";
import { SectionLabel } from "@/components/ui/primitives";
import { FilmOutfitRow } from "@/components/director/film-still-step";
import { FilmEditorBoundWords, FilmEditorPlanShot, type FilmEditorShotList } from "@/components/editor/film-editor-words";
import type { FilmEditorModel, FilmEditorShot } from "@/lib/projects/film-editor-model";
import type { Character, Project } from "@/lib/projects/types";
import { cn } from "@/lib/utils";

/** The shot's cast, by name: the project's cast record, else the library's. */
export function filmEditorCastNames(project: Pick<Project, "castDescriptors">, characters: readonly Pick<Character, "id" | "name">[], ids: readonly string[] | undefined): string[] {
  return (ids ?? []).map((id) => project.castDescriptors?.[id]?.name ?? characters.find((row) => row.id === id)?.name ?? "Someone in the cast");
}

/**
 * THE SHOT INSPECTOR (the prototype's right panel): the selected slot's picture with its number and state, its scene,
 * title, length, place and cast, and what the GPU is doing for it.
 */
export function FilmEditorInspector({ project, model, selected, characters, context, slots, editable = false, planReading = false, shotList = null, onPlanAccepted, onProjectUpdated }: {
  project: Project;
  model: FilmEditorModel;
  selected: FilmEditorShot | null;
  characters: readonly Character[];
  context: FilmEditorSlotContext;
  slots: FilmEditorSlots;
  /** The film's plan can take a change (framing and camera are the plan's). */
  editable?: boolean;
  /** The plan has not been read yet. */
  planReading?: boolean;
  /** The accepted shot list that holds the selected shot. */
  shotList?: FilmEditorShotList | null;
  onPlanAccepted?: () => Promise<void> | void;
  onProjectUpdated?: (project: Project) => void;
}) {
  if (!selected) return <aside aria-label="Shot inspector" data-film-inspector="" className={cn(FILM_EDITOR_GLASS, "zb-fe-inspector grid min-h-0 place-items-center p-6 text-center")}>
    <div><p className="text-base font-semibold text-fg">Pick a shot</p><p className="mt-1 max-w-[30ch] text-xs text-muted">Choose a row in the film, or a slot on the timeline. Its framing, its words and its takes appear here.</p></div>
  </aside>;
  const scene = model.scenes[selected.scene] ?? null;
  const place = selected.placeholder?.placeName ?? scene?.places[0] ?? null;
  const cast = filmEditorCastNames(project, characters, selected.shot?.castMemberIds);
  const job = selected.job;
  const full = selected.shot ? project.shots.find((row) => row.id === selected.shot!.id) ?? null : null;
  return <aside aria-label="Shot inspector" data-film-inspector={selected.number} className={cn(FILM_EDITOR_GLASS, "zb-fe-inspector flex min-h-0 flex-col overflow-hidden")}>
    <div className="zb-fe-ins-scroll min-h-0 flex-1 overflow-y-auto px-3.5 pb-4 pt-3.5">
      <div className="zb-fe-ins-pic relative aspect-video overflow-hidden rounded-[10px]">
        <FilmShotPicture shot={selected} pictures={null} width={640} />
        <span className="zb-fe-num absolute left-2 top-2 rounded px-1.5 py-0.5 font-mono text-meta font-bold">{selected.label}</span>
        <FilmStateChip state={selected.state} className="absolute right-2 top-2" />
      </div>
      <SectionLabel as="p" className="zb-fe-eyebrow zb-fe-ins-scene mt-3" style={sceneTone(selected.scene)}>{`Scene ${selected.scene + 1}${scene?.title ? ` · ${scene.title}` : ""}`}</SectionLabel>
      <p className="mt-1 text-xl font-semibold tracking-tight text-fg" data-film-inspector-title="">{selected.title || "Untitled shot"}</p>
      <p className="mt-0.5 font-mono text-meta text-muted">{[`${selected.seconds.toFixed(1)} s`, place, cast.length ? cast.join(", ") : null].filter(Boolean).join(" · ")}</p>
      {job && <p data-film-inspector-job={job.status} className="mt-2 flex flex-wrap items-center gap-2 text-xs text-brand-magenta">
        {job.status === "running" ? `${job.stage === "clip" ? "Animating" : "Drawing its still"} on the GPU` : `Queued · ${job.stage === "clip" ? "a clip" : "a still"}${job.place > 1 ? ` · ${job.place} in line` : job.place === 1 ? " · next in line" : ""}`}
      </p>}
      {selected.stale.length > 0 && <div data-film-inspector-stale="" className="zb-fe-stale mt-3 rounded-xl px-3 py-2.5">
        <p className="text-[12.5px] font-semibold text-warm">Out of date</p>
        <ul className="mt-1 space-y-1 text-meta text-fg/85">{selected.stale.map((entry) => <li key={`${entry.layer}:${entry.reason}`}><span className="capitalize text-warm">{entry.layer}</span>: {entry.reason}</li>)}</ul>
      </div>}
      <FilmEditorPlanShot project={project} shot={selected} list={shotList} editable={editable} planReading={planReading} onAccepted={() => onPlanAccepted?.()} />
      {full && (full.castMemberIds ?? []).length === 1 && onProjectUpdated && <section className="zb-fe-ins-sec zb-fe-outfit mt-3.5 pt-3.5" aria-label="Outfit">
        <FilmOutfitRow project={project} characterId={full.castMemberIds![0]} characters={characters} onProjectUpdated={onProjectUpdated} />
        <p className="mt-1.5 text-meta text-muted">Set once for the film; the still step adds it as the last sentence of every still&apos;s words, shown before the press.</p>
      </section>}
      {full && onProjectUpdated && <FilmEditorBoundWords project={project} shot={full} onProjectUpdated={onProjectUpdated} />}
      {full && slots.takeSection && <section className="zb-fe-ins-sec mt-3.5 pt-3.5" aria-label="This shot's takes">{slots.takeSection({ ...context, shot: full })}</section>}
    </div>
  </aside>;
}
