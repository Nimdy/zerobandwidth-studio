import "server-only";

import type { PlanningStageRow } from "@/lib/api-client";
import { filmAngleLocationIds } from "@/lib/director/film-angle-pictures";
import { filmCardPlaceViews, filmCardStep, type FilmNextStepView } from "@/lib/director/film-next-step";
import type { FilmPlaceViewsRow } from "@/lib/director/film-angle-pictures";
import { directorProgram, type DirectorPlanningView, type DirectorProgram } from "@/lib/director/program";
import { hostCharacterManagedReferenceEngine } from "@/lib/projects/character-managed-reference-host-server";
import { listCharacters } from "@/lib/projects/character-store";
import { readLocationAngles, type LocationAngleDependencies } from "@/lib/projects/location-angles-server";
import { filmPlanningApplies } from "@/lib/projects/planning/film-sources";
import { previewStoryboardBuild } from "@/lib/projects/storyboard-build-server";
import { storyboardStaleSketchPanelIds } from "@/lib/projects/storyboard-panel-workflow-package-server";
import type { Character, LocationAngleReading, Project } from "@/lib/projects/types";
import type { DirectorConversationSnapshot, DirectorDecisionQuestion } from "./conversation-types";

/**
 * THE FILM CARD'S STEP, READ ON THE SERVER (wave 2, FR1, 2026-11-23). The card's step was computed only in the browser
 * (`filmCardStep`, called by the card and by the Director panel's header), and the one server caller passed no
 * snapshot, so a records answer chose its "next" from the planning table on its own and named Film design style while
 * the card read "Step 1 of 7 · Story" (A5). This reads the same step from the same owners the page reads, read-only:
 *
 *   - the stages from the conversation reading (`readDirectorConversation` read `readPlanningStageTable`, the owner
 *     GET /planning serves the card);
 *   - the board's build preview (`previewStoryboardBuild`), only while the board exists, as the workspace reads it;
 *   - the Director program from the one helper the conversation's scripted guidance also calls;
 *   - each planned place's angle reading (`readLocationAngles`), never the GET angles route's pick sweep
 *     (`applyLocationAnglePicks`), which is that route's one write;
 *   - the step from `filmCardStep`, then again on the step's own tab, so its press is the one the card shows there
 *     (the GPU draw with its cost), not "Open References".
 *
 * No model, no job, no write. A failed read is a fixed sentence (the refusal-text convention), never the raw error.
 */

/** The program from its inputs: the call the conversation's scripted guidance and the film step share, so they cannot drift. */
export function directorProgramFromReads(project: Project, characters: readonly Character[], reads: {
  readonly staleSketchPanelIds: readonly string[];
  readonly planningStages: readonly PlanningStageRow[] | null;
  readonly planningBuild: DirectorPlanningView["planningBuild"];
  readonly planningError: string | null;
}): DirectorProgram {
  return directorProgram(project, characters, { staleSketchPanelIds: reads.staleSketchPanelIds, managedReferenceEngine: hostCharacterManagedReferenceEngine(),
    planningStages: reads.planningStages, planningBuild: reads.planningBuild, planningError: reads.planningError });
}

export interface DirectorFilmStepDependencies {
  readonly listCharacters: () => Promise<readonly Character[]>;
  readonly staleSketchPanelIds: (project: Project) => Promise<readonly string[]>;
  readonly planningBuild: typeof previewStoryboardBuild;
  /** One planned location's angle reading, as the card's shared reader gets it; null when it is missing. */
  readonly readAngles: (locationId: string, angles: Partial<LocationAngleDependencies>) => Promise<LocationAngleReading | null>;
  /** The location-angle owner's own dependencies, passed to its reader unchanged (tests name the store and the write spies). */
  readonly angles: Partial<LocationAngleDependencies>;
}

const DEFAULTS: DirectorFilmStepDependencies = {
  listCharacters,
  staleSketchPanelIds: (project) => storyboardStaleSketchPanelIds(project, project.storyboardBoard ?? null),
  planningBuild: previewStoryboardBuild,
  readAngles: (locationId, angles) => readLocationAngles(locationId, angles),
  angles: {},
};

export interface DirectorFilmStepReading {
  /** The card's step on its own tab; null when nothing could be read (see `error`) or the film has no step. */
  readonly step: FilmNextStepView | null;
  /** The Director's question open in this conversation, which the card may or may not be holding. */
  readonly question: DirectorDecisionQuestion | null;
  /** The Director program the step was read with (`directorProgramFromReads`). */
  readonly program: DirectorProgram | null;
  /** Each planned place's views as the card reads them (`filmCardPlaceViews`); null while unread. */
  readonly placeViews: readonly FilmPlaceViewsRow[] | null;
  readonly error: string | null;
  readonly readMs: number;
}

/** The fixed sentence a failed read becomes; the detail is in the server log. */
export const DIRECTOR_FILM_STEP_UNREAD = "This film's step could not be read just now; the card on its page shows it.";

function snapshotBelongs(project: Project, snapshot: DirectorConversationSnapshot): boolean {
  return !snapshot.state.artifacts.some(row => row.projectId !== project.id)
    && !snapshot.state.planningStages.some(row => row.keys.some(key => key.jobs.some(job => job.projectId !== project.id)))
    && (!snapshot.question || snapshot.question.binding.projectId === project.id)
    && (!snapshot.state.retrieval || snapshot.state.retrieval.projectId === project.id);
}

/** The card's own step for a Film, read the way the page reads it; null for a project that is not planned as a Film. */
export async function readDirectorFilmStep(project: Project, snapshot: DirectorConversationSnapshot | null | undefined,
  overrides: Partial<DirectorFilmStepDependencies> = {}): Promise<DirectorFilmStepReading | null> {
  if (!filmPlanningApplies(project) || !snapshot || !snapshotBelongs(project, snapshot)) return null;
  const started = performance.now(), deps = { ...DEFAULTS, ...overrides };
  const question = snapshot.question ?? null;
  try {
    const stages = snapshot.state.planningStages;
    const [characters, staleSketchPanelIds, preview] = await Promise.all([deps.listCharacters(), deps.staleSketchPanelIds(project),
      project.storyboardBoard ? deps.planningBuild(project.id) : Promise.resolve(null)]);
    const build: DirectorPlanningView["planningBuild"] = preview?.outcome === "ready"
      ? { approved: preview.approved, builtPanelIds: preview.builtPanelIds, plan: preview.plan } : null;
    const program = directorProgramFromReads(project, characters, { staleSketchPanelIds, planningStages: stages, planningBuild: build, planningError: snapshot.state.error ?? null });
    /* A failed read is null, as the card's shared reader records it. */
    const angleReadings = Object.fromEntries(await Promise.all(filmAngleLocationIds(snapshot.state.artifacts)
      .map(async (id) => [id, await deps.readAngles(id, deps.angles).catch(() => null)] as const)));
    const card = (tab: FilmNextStepView["tab"]) => filmCardStep({ project, snapshot, stages, program, tab, angleReadings, build });
    const first = card("brief");
    const step = first && first.tab !== "brief" ? card(first.tab) : first;
    return { step, question, program, placeViews: filmCardPlaceViews(snapshot, angleReadings), error: null, readMs: performance.now() - started };
  } catch (error) {
    console.error("Reading the film's step for the Director failed", error);
    return { step: null, question, program: null, placeViews: null, error: DIRECTOR_FILM_STEP_UNREAD, readMs: performance.now() - started };
  }
}
