"use client";

import { useState } from "react";
import { GuidedPlanningResults } from "@/components/guided/guided-table";
import { PanelRevisionReview } from "@/components/director/panel-revision-review";
import type { usePlanningActions } from "@/components/director/use-planning-actions";
import type { ArtistStage } from "@/lib/projects/artist-workspace-stage";
import { guidedState } from "@/lib/projects/guided-script";
import { storyboardConceptIsWorld, type StoryboardConceptV1 } from "@/lib/projects/storyboard-board-types";
import type { StylePick } from "@/lib/projects/style-picks";
import type { Character, Location, Project } from "@/lib/projects/types";
import type { CharacterManagedReferenceEngine } from "@/lib/projects/character-managed-reference-recipe";
import { Panel, PanelTitle } from "@/components/ui/primitives";

type Planning = ReturnType<typeof usePlanningActions>;
const STEP_FOR_STAGE: Partial<Record<ArtistStage, "style" | "refs" | "shots">> = { look: "style", references: "refs", board: "shots" };

/**
 * WHAT THE DIRECTOR PROPOSED, ON THE STAGE IT BELONGS TO (#156): the looks on
 * Look, the people and places on References, the treatment card on Board. The
 * sidebar drafts; this is where the artist reads the proposals whole and
 * accepts one. Every button calls the shared planning actions.
 */
export function DirectorProposals({ project, characters, locations, staleSketchPanelIds, managedReferenceEngine, planning, stage }: {
  project: Project;
  characters: readonly Character[];
  locations: readonly Location[];
  staleSketchPanelIds: readonly string[];
  /** This machine's managed-view engine (2026-09-28). */
  managedReferenceEngine: CharacterManagedReferenceEngine;
  planning: Planning;
  stage: ArtistStage;
}) {
  const [busy, setBusy] = useState(false);
  const [notes, setNotes] = useState<readonly string[]>([]);
  const stepId = STEP_FOR_STAGE[stage];
  const board = project.storyboardBoard ?? null;
  const hasProposals = stepId === "style"
    ? Boolean(planning.styleCards || board?.treatmentCard || (board?.concepts ?? []).some(storyboardConceptIsWorld))
    /* The people and places are designed on References itself (#169); the proposals panel no longer repeats them there. */
    : stepId === "refs" ? false
      : stepId === "shots" ? Boolean(board?.treatmentCard || planning.revision) : false;
  if (!stepId || !hasProposals) return null;
  const guided = guidedState(project, characters, { staleSketchPanelIds, managedReferenceEngine }).stages.find(entry => entry.id === stepId);
  if (!guided) return null;

  async function act(work: () => Promise<readonly string[]>) {
    if (busy) return;
    setBusy(true);
    try { setNotes(await work()); }
    catch (e) { setNotes([e instanceof Error ? e.message : "That did not work."]); }
    finally { setBusy(false); }
  }
  const { actions } = planning;
  const castingLine = (outcome: Awaited<ReturnType<typeof actions.drawProof>>, done: string): readonly string[] =>
    outcome.kind === "busy" ? ["That card is already on its way."]
      : outcome.kind === "already-drawing" ? ["That proof is already being drawn."]
        : outcome.kind === "failed" ? [outcome.message]
          : outcome.kind === "created" ? [outcome.outcome === "already-official" ? `${outcome.name} is already official.` : `${outcome.name} is official now.`]
            : [done];

  return <Panel as="section" tone="selected" aria-label="The Director's proposals" className="space-y-2 p-4">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <PanelTitle as="h2">The Director&apos;s proposals</PanelTitle>
      <p className="text-xs text-muted">Nothing here is used until you choose it.</p>
    </div>
    {notes.length > 0 && <div role="status" className="space-y-1 text-xs text-muted">{notes.map((line, index) => <p key={index}>{line}</p>)}</div>}
    {stepId === "shots" && planning.revision && <PanelRevisionReview projectId={project.id} {...planning.revision} onBoardChanged={planning.setBoard}
      onDone={summary => { planning.actions.clearRevision(); setNotes([summary.discarded ? "Discarded; the panels keep their words." : `${summary.applied === 1 ? "1 panel" : `${summary.applied} panels`} changed${summary.refused > 0 ? `; ${summary.refused} kept their words` : ""}.`]); }} />}
    <GuidedPlanningResults stage={guided} project={project} characters={characters} locations={locations}
      busy={busy} styleCards={planning.styleCards} drawing={planning.drawing} castingPending={planning.castingPending}
      onLockStyle={(pick: StylePick) => act(async () => [`${await actions.lockStyle(pick)} is the project look. Review each still's treatment in Still.`])}
      onLockConcept={(concept: StoryboardConceptV1) => act(async () => { const locked = await actions.lockConcept(concept); return [`${locked.title} is the project look.`, ...(locked.redrawn ? ["Sketches drawn before this look are redrawn with the rest."] : [])]; })}
      onDrawConcepts={() => act(async () => { const result = await actions.drawConcepts(); return result ? [result.failures.length < result.total ? "The looks are drawn." : "None of the looks came back.", ...result.failures] : []; })}
      onDrawProof={(cardId: string) => act(async () => castingLine(await actions.drawProof(cardId), "The proof is on its card. Draw it again for another, or create it officially."))}
      onCreateOfficial={(cardId: string) => act(async () => castingLine(await actions.createOfficial(cardId), ""))}
      onSaveConcept={(concept: StoryboardConceptV1) => act(async () => { const saved = await actions.saveConcept(concept); return [saved.pictureError ? `${saved.title} is in your library, but its picture did not attach: ${saved.pictureError}.` : `${saved.title} is in your library.`]; })} />
  </Panel>;
}
