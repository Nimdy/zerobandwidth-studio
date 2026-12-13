"use client";

import { cn } from "@/lib/utils";
import { labMediaUrl } from "@/lib/lab/lab-view";
import type { TrainingSetSummary } from "@/lib/training/training-contract";
import type { TrainStop } from "@/lib/training/train-link";
import { fmtClock, fmtSteps } from "@/lib/training/training-studio-status";
import { subjectBar, subjectWords } from "@/lib/training/training-subject";
import { TRAIN_STOP_NAMES, TRAIN_STOP_NUMBER } from "@/lib/training/training-next-step";
import { Button } from "@/components/ui/primitives";
import type { Character, TrainingRunSummary } from "@/components/rnd/lab/train/use-train-data";

/**
 * THE STUDIO'S HOME (Training Studio §5.1): one explainer line, then a card
 * per library character with its headshot, its form, a state line read from
 * the records (its sets and runs), and ONE next action, which only opens a
 * stop. Places, items and looks: later, with the reasons.
 *
 * The card of the subject whose run is queued or training reads that run's
 * live step and its estimated finish (the status line above reads the same
 * run), so the home says at a glance what the GPU is doing and for whom. A
 * subject with no set shows ITS OWN bar (lib/training/training-subject.ts):
 * a measurement made on another subject is never printed on its card.
 */

/** The five steps, one short phrase each, as the home lists them before anyone is chosen. */
const HOME_ROAD: readonly { readonly stop: TrainStop; readonly words: string }[] = Object.freeze([
  { stop: "brief", words: "a made-up trigger word and two test scenes" },
  { stop: "set", words: "the pictures to learn from, each with its caption" },
  { stop: "run", words: "start a run and watch them appear at each save point" },
  { stop: "judge", words: "try save points in real takes; your eyes decide" },
  { stop: "use", words: "mark the best one available: Text → Video's Who's in it then lists them by name" },
]);

/** The one run queued or training, as the live read has it: whose, its state, its step and its estimated finish. */
export interface TrainHomeLive {
  readonly runId: string;
  readonly subjectId: string;
  readonly state: string;
  readonly step: number | null;
  readonly maxSteps: number;
  readonly finishAt: string | null;
}

export function TrainHome({ characters, sets, runs, hostRefusal, live, onChoose, onOpenTool }: {
  characters: readonly Character[] | null;
  sets: readonly TrainingSetSummary[] | null;
  runs: readonly TrainingRunSummary[] | null;
  hostRefusal: string | null;
  live: TrainHomeLive | null;
  onChoose: (characterId: string, stop: TrainStop) => void;
  onOpenTool: (tab: "t2v") => void;
}) {
  return (
    <div className="space-y-3">
      <p className="max-w-4xl text-sm leading-relaxed text-fg">
        Teach LTX who someone is, in five steps. Pick who below; each step says what it is for and what comes next.
      </p>
      {/* The whole road before the first click (owner, 2026-11-15: "not sure what and why I am selecting"): finalizing in Use is what puts a character in Who's in it by name. */}
      <ol data-train-road="" aria-label="The five steps" className="flex max-w-6xl flex-wrap gap-x-4 gap-y-1 text-meta text-muted">
        {HOME_ROAD.map((entry) => (
          <li key={entry.stop} className="min-w-0"><span className="mr-1 font-semibold text-fg">{`${TRAIN_STOP_NUMBER[entry.stop]} ${TRAIN_STOP_NAMES[entry.stop]}`}</span>{entry.words}</li>
        ))}
      </ol>
      {hostRefusal && <p className="text-meta text-warm">{`${hostRefusal} Sets, briefs and finished runs still read here.`}</p>}
      <div className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {(characters ?? []).map((character) => {
          const own = (sets ?? []).filter((set) => set.subjectId === character.id);
          const ownRuns = (runs ?? []).filter((entry) => entry.run.subjectId === character.id);
          const newestSet = own[0] ?? null;
          const newestRun = [...ownRuns].sort((a, b) => b.run.createdAt.localeCompare(a.run.createdAt))[0] ?? null;
          const faceless = character.castForm?.embodiment === "light-being";
          const words = subjectWords(character.castForm?.pronoun);
          const headshot = character.views?.headshot ?? character.views?.body ?? null;
          const liveRun = live && live.subjectId === character.id ? ownRuns.find((entry) => entry.run.runId === live.runId) ?? null : null;
          const stateLine = liveRun && live
            ? `${live.state.toLowerCase()}${live.step !== null ? ` · step ${fmtSteps(live.step)} of ${fmtSteps(live.maxSteps)}` : ""}${live.finishAt ? ` · done ≈${fmtClock(live.finishAt)} (estimate)` : ""} · ${liveRun.run.recipe.label}`
            : newestRun
              ? `${newestRun.status === "succeeded" ? "finished" : newestRun.status} · ${newestRun.run.recipe.label} · ${ownRuns.length} run${ownRuns.length === 1 ? "" : "s"}`
              : newestSet
                ? `a set of ${newestSet.counts.train} train, ${newestSet.counts["held-out"]} held out · trigger ${newestSet.trigger} · no run yet`
                : `no set yet · ${subjectBar(character).home}`;
          const next: { label: string; stop: TrainStop } = liveRun ? { label: "Open the run", stop: "run" } : newestRun ? { label: "Open the run", stop: "run" } : newestSet ? { label: newestSet.counts.train ? "Open the set" : "Build the set", stop: "set" } : { label: `Write ${words.possessive} brief`, stop: "brief" };
          return (
            <article key={character.id} data-train-subject={character.id} className="flex min-w-0 gap-3 rounded-lg border border-line bg-panel/60 p-3">
              <div className="h-20 w-20 shrink-0 overflow-hidden rounded-md bg-bg ring-1 ring-inset ring-line">
                {headshot ? (
                  /* eslint-disable-next-line @next/next/no-img-element -- the library's own adopted view, served by the ComfyUI view route */
                  <img src={labMediaUrl({ filename: headshot.filename, subfolder: headshot.subfolder ?? "", type: (headshot.type as "output" | "input" | undefined) ?? "input" }, 320)} alt={`${character.name}'s headshot`} className="h-full w-full object-cover" />
                ) : (
                  <span className="flex h-full items-center justify-center text-2xs text-muted">no view</span>
                )}
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <h3 className="truncate text-sm font-semibold text-fg">{character.name}</h3>
                <p className="truncate text-meta text-muted">{character.castForm ? `${character.castForm.form} · ${character.castForm.pronoun}` : "form not recorded"}</p>
                <p className={cn("line-clamp-2 text-meta", liveRun ? "tabular-nums text-accent" : "text-fg/85")} title={stateLine} data-train-card-state>{stateLine}</p>
                {faceless && <p className="line-clamp-2 text-meta text-muted">Judged by eye only: no instrument here can score a faceless being.</p>}
                <Button size="xs" variant={newestRun ? "subtle" : "primary"} onClick={() => onChoose(character.id, next.stop)}>{next.label}</Button>
              </div>
            </article>
          );
        })}
        {characters && characters.length === 0 && (
          <div className="rounded-lg border border-dashed border-line p-4 text-meta text-muted sm:col-span-2 xl:col-span-4">
            The library has no character yet. Make one in the Canvas, then come back to teach LTX who they are.
            <Button size="xs" variant="ghost" className="ml-2" onClick={() => onOpenTool("t2v")}>Open Text → Video</Button>
          </div>
        )}
      </div>
      <p className="max-w-4xl text-meta leading-relaxed text-muted">
        Places, items and looks: later. A place adapter can turn every shot into the same room; no items exist yet; a look adapter holds a found look, it does not find one.
      </p>
    </div>
  );
}
