"use client";

import { FILM_EDITOR_GLASS, FilmStateChip, sceneTone } from "@/components/editor/film-editor-parts";
import { SectionLabel } from "@/components/ui/primitives";
import { viewUrl } from "@/lib/api-client";
import { FILM_EDITOR_STATES, FILM_EDITOR_STATE_WORDS, filmEditorLength, filmEditorSceneGpuWords, type FilmEditorModel, type FilmEditorShot } from "@/lib/projects/film-editor-model";
import type { Project } from "@/lib/projects/types";
import { cn } from "@/lib/utils";

/**
 * THE FILM, AS A LIST (the prototype's left panel). Its title, scenes and shots and length, a colour per scene, and how
 * many shots stand at each state; then each scene with its length, its place and its GPU minutes (measured from this
 * machine's telemetry, the rest an estimate from its medians, each said as which it is), and under it its shots with
 * their picture, number, title, length, state and OUT OF DATE where a reading says so. Choosing a row chooses the shot.
 */
export function FilmEditorOutline({ project, model, selected, proposed, onChoose }: {
  project: Project;
  model: FilmEditorModel;
  selected: FilmEditorShot | null;
  /** A change is proposed: the list is the proposed film. */
  proposed: boolean;
  onChoose: (shot: FilmEditorShot) => void;
}) {
  const states = FILM_EDITOR_STATES.filter((state) => state !== "plan" || model.counts.plan > 0);
  const tally = states.map((state) => `${model.counts[state]} ${FILM_EDITOR_STATE_WORDS[state].toLowerCase()}`).join(", ");
  return <aside aria-label="The film: scenes and shots" data-film-outline="" className={cn(FILM_EDITOR_GLASS, "zb-fe-outline flex min-h-0 flex-col overflow-hidden")}>
    <header className="zb-fe-ol-head shrink-0 px-4 pb-3 pt-4">
      <SectionLabel as="p" className="zb-fe-eyebrow text-accent">The film</SectionLabel>
      <p className="mt-1.5 truncate text-xl font-semibold tracking-tight text-fg" title={project.name}>{project.name}</p>
      <p className="mb-2.5 mt-0.5 font-mono text-meta text-muted">{`${model.scenes.length} scene${model.scenes.length === 1 ? "" : "s"} · ${model.shots.length} shot${model.shots.length === 1 ? "" : "s"} · ${filmEditorLength(model.totalSeconds)}`}{proposed && <span className="text-brand-magenta"> · proposed</span>}</p>
      <div role="img" aria-label={`Scenes by length: ${model.scenes.map((scene) => `${scene.title} ${filmEditorLength(scene.seconds)}`).join(", ")}`} className="zb-fe-tally flex h-1.5 gap-0.5 overflow-hidden rounded-full">
        {model.scenes.map((scene) => <i key={scene.key} style={{ ...sceneTone(scene.index), flexGrow: scene.seconds || 1 }} className="zb-fe-tally-scene block min-w-0.5" />)}
      </div>
      <p aria-label={tally} className="mt-2 flex flex-wrap gap-x-2.5 gap-y-1 text-meta text-muted">
        {states.map((state) => <span key={state} data-film-count={state} className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <span aria-hidden data-film-state={state} className="zb-fe-sdot inline-block size-[7px] shrink-0 rounded-full" /><b className="font-mono text-fg">{model.counts[state]}</b>{FILM_EDITOR_STATE_WORDS[state].toLowerCase()}</span>)}
      </p>
    </header>
    <ol className="zb-fe-ol-scenes min-h-0 flex-1 overflow-y-auto px-2 pb-3 pt-1">
      {model.scenes.map((scene) => {
        const gpu = filmEditorSceneGpuWords(scene.gpu);
        return <li key={scene.key} data-film-outline-scene={scene.index + 1} className="mt-2" style={sceneTone(scene.index)}>
          <div className="flex items-center gap-2 rounded-lg px-2 py-1.5">
            <span aria-hidden className="zb-fe-ol-bar w-[3px] self-stretch rounded-sm" />
            <b className="min-w-0 truncate text-[12.5px] font-semibold text-fg">{`${String(scene.index + 1).padStart(2, "0")} · ${scene.title}`}</b>
            <span className="ml-auto whitespace-nowrap font-mono text-meta text-muted">{filmEditorLength(scene.seconds)}</span>
          </div>
          <p className="flex flex-wrap gap-x-1.5 pb-1 pl-[19px] pr-2 text-meta text-muted" title={gpu.basis}>
            {scene.places.length > 0 && <><span>{scene.places.join(", ")}</span><span aria-hidden>·</span></>}
            <span className="font-mono text-brand-magenta" data-film-scene-gpu="">{gpu.spent}</span>
            {gpu.left && <><span aria-hidden>·</span><span className="font-mono" data-film-scene-left="">{gpu.left}</span></>}
            {(scene.rendering > 0 || scene.queued > 0) && <span className="font-mono text-accent">{[scene.rendering ? "rendering" : null, scene.queued ? `${scene.queued} queued` : null].filter(Boolean).join(" · ")}</span>}
          </p>
          <ol className="zb-fe-ol-shots ml-[9px] pl-[11px]">
            {scene.shots.map((row) => <li key={row.key}>
              <button type="button" data-film-outline-shot={row.number} aria-current={selected?.key === row.key ? "true" : undefined} onClick={() => onChoose(row)}
                className="zb-fe-ol-shot focusable grid w-full grid-cols-[52px_minmax(0,1fr)_auto] items-center gap-2 rounded-lg px-1.5 py-[5px] text-left">
                <span className="zb-fe-thumb relative block aspect-video w-[52px] overflow-hidden rounded-sm">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {row.picture.ref ? <img src={viewUrl(row.picture.ref, { width: 320 })} alt="" className={cn("absolute inset-0 h-full w-full object-cover", row.picture.kind === "sketch" && "zb-fe-sketch")} /> : null}
                </span>
                <span className="flex min-w-0 flex-col text-xs">
                  <span className="font-mono text-2xs font-semibold text-accent">{row.label}</span>
                  <b className="truncate font-medium text-fg">{row.title || "Untitled shot"}</b>
                  <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-meta text-muted">
                    <span aria-hidden data-film-state={row.state} className="zb-fe-sdot inline-block size-[7px] shrink-0 rounded-full" />
                    {row.state === "rendering" ? (row.job?.stage === "clip" ? "Animating" : "Drawing") : FILM_EDITOR_STATE_WORDS[row.state]}
                    {row.stale.length > 0 && <span data-film-stale="" title={row.stale.map((entry) => entry.reason).join(" ")} className="zb-fe-tag-stale rounded px-1 py-0.5 text-3xs font-bold uppercase tracking-[0.1em]">Out of date</span>}
                    {row.placeholder?.draft?.changed && <span className="zb-fe-tag-moved rounded px-1 py-0.5 text-3xs font-bold uppercase tracking-[0.1em]">changed</span>}
                  </span>
                </span>
                <span className="font-mono text-meta text-muted">{`${row.seconds.toFixed(1)}s`}</span>
              </button>
            </li>)}
          </ol>
        </li>;
      })}
      {model.shots.length === 0 && <li className="px-3 py-6 text-center text-xs text-muted">Your scenes and shots appear here once you accept the timing on Board.</li>}
    </ol>
  </aside>;
}
