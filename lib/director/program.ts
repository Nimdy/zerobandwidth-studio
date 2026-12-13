/**
 * THE DIRECTOR'S PROGRAM (#152): the one ordered walk the Director sidebar
 * shows on every stage of the artist workspace.
 *
 * Music/manual guidance uses the guided script's state (`guidedState`); Film planning reads the existing stage table and build-preview owners: every
 * `done`, count and ask is read from there, derived from the project's
 * artifacts and never stored. What this module owns is only the workspace's
 * view of it: the order the seven stages are worked in (Brief before Look, as
 * the workspace's own tabs read), which stage each step's work happens in,
 * and the sidebar's words, which name the stages the artist can see rather
 * than the retired Guided face's "table" and "workshop".
 *
 * Scripted, not agentic: nothing here acts. A step says what is next and
 * where; the stage editors and their routes do the work.
 *
 * ## TWO THINGS IN THIS REPO ARE CALLED "THE DIRECTOR". THIS IS THE PLANNER.
 *
 * Read this before reasoning about "what the Director does", because the two
 * are unrelated and conflating them has cost real time:
 *
 *   THE PLANNER (this file, `director-sidebar.tsx`, `use-planning-actions.ts`)
 *     The walk a producer follows to make a piece, and the thirty planning verbs
 *     behind it. It plans and it drafts. Its actions DO write -- directions,
 *     casting cards, boards, shots -- because a producer pressed them.
 *
 *   THE ADVISOR (`service.ts`, `authority.ts`, `capabilities.ts`, /api/director)
 *     A read-only flight check that reviews a project and narrates what it finds.
 *     It creates nothing. `DIRECTOR_AUTHORITY` describes it as advisor-only, its
 *     one mutation is a shot reorder the producer accepts, and /api/director/
 *     autonomy has no successful write branch at all.
 *
 * So "can the Director make a character?" has two answers depending on which one
 * is meant: the planner's casting action can, the advisor cannot and must not.
 * When a change here starts sounding like it needs the other one, it is probably
 * crossing a fence that was put there on purpose (see `authority.ts`).
 */

import type { PlanningStageRow } from "@/lib/api-client";
import { filmCardGoesToProduction } from "@/lib/director/film-walk";
import { filmClockSource, filmPlanningApplies } from "@/lib/projects/planning/film-sources";
import type { StoryboardShotPlanV1 } from "@/lib/projects/storyboard-shot-plan";
import { planningStageName, PLANNING_STATUS_WORDS } from "@/lib/projects/planning/planning-card-model";
import { storyboardChosenDirection } from "@/lib/projects/directions";
import { characterIdentityBound } from "@/lib/projects/character-source";
import { guidedState, type GuidedCost, type GuidedStage, type GuidedStageId, type GuidedView } from "@/lib/projects/guided-script";
import { PROJECT_CUT_WORDS, projectCutState, projectFilmCompletionNewerWords } from "@/lib/projects/project-cut-state";
import { shotKeyframeLane } from "@/lib/projects/render-queue-order";
import { projectTargetDurationSeconds } from "@/lib/projects/project-song";
import type { ArtistStage } from "@/lib/projects/artist-workspace-stage";
import type { Character, Project } from "@/lib/projects/types";

export interface DirectorStep {
  readonly id: GuidedStageId;
  readonly label: string;
  /** The workspace stage where this step's work is done. */
  readonly stage: ArtistStage;
  readonly done: boolean;
  readonly of: { readonly done: number; readonly total: number } | null;
  /** What the Director says about this step now, in workspace words. */
  readonly say: readonly string[];
  /** The one thing asked of the artist at this step. */
  readonly ask: string;
  readonly cost: GuidedCost;
}

export interface DirectorProgram {
  readonly steps: readonly DirectorStep[];
  /** The first step not done, in workspace order; null when the piece is finished. */
  readonly current: DirectorStep | null;
  readonly done: number;
  readonly total: number;
}

/** Workspace order. Every guided stage appears exactly once. */
export const DIRECTOR_STEP_ORDER: readonly { readonly id: GuidedStageId; readonly label: string; readonly stage: ArtistStage }[] = Object.freeze([
  { id: "song", label: "Type and length", stage: "brief" },
  { id: "brief", label: "Brief", stage: "brief" },
  { id: "style", label: "Direction", stage: "look" },
  { id: "refs", label: "People and places", stage: "references" },
  { id: "shots", label: "Board", stage: "board" },
  { id: "approve", label: "Approve and build", stage: "board" },
  { id: "stills", label: "Stills", stage: "still" },
  { id: "motion", label: "Motion", stage: "motion" },
  { id: "cut", label: "Edit and export", stage: "edit" },
]);

/**
 * Stages the Director never navigates away from: Still and Motion, whose editors hold unsaved work, and References, where a
 * place counts as ready at its first view while the artist is still picking and drawing more (owner, 2026-12-06: keeping
 * one spring view jumped to the Board with a view still drawing, "why cant I go back to where all the images where").
 * References says the next step there, with one press to go on.
 */
const EDITING_STAGES: ReadonlySet<ArtistStage> = new Set(["references", "still", "motion"]);

function count(n: number, one: string, many: string): string {
  return n === 1 ? `1 ${one}` : `${n} ${many}`;
}

function sayFor(step: GuidedStage, project: Project, characters: readonly Character[]): string[] {
  const board = project.storyboardBoard ?? null;
  const panels = board?.panels ?? [];
  const shots = project.shots;
  const refreshNeeded = step.options.some(option => option.id === "shots:refresh");
  const staleLine = refreshNeeded
    ? "Some Shots were built before the look or a camera changed. Refresh them from the board before making pictures."
    : null;
  switch (step.id) {
    case "song": {
      if (!step.done) return ["First, what this is: a music video timed to a song, or a visual piece with its own length. Every Shot is timed against it."];
      const seconds = Math.round(projectTargetDurationSeconds(project) ?? 0);
      if (project.kind === "visual") return [`A visual piece, ${seconds} seconds.`];
      return [project.song ? `A music video to ${project.song.name}.` : "A music video. The length is set; attach the song when you have it."];
    }
    case "brief":
      return step.done
        ? ["The brief is written. Everything after is built from it, so change it now rather than after the board."]
        : ["Write the piece in your own words: what it is, who is in it, where it happens, how it moves."];
    case "style": {
      const chosen = storyboardChosenDirection(board);
      const directions = board?.directions ?? null;
      if (step.done) {
        return chosen
          ? [`Direction ${chosen.letter}: ${chosen.title}. ${chosen.logline}`, "Every person, sketch and still is made inside it."]
          : [`The look is ${board?.styleConfirmedCandidate ?? "set"}, locked by hand. Every sketch uses it.`];
      }
      if (step.of) return [`${step.of.done} of ${count(step.of.total, "section", "sections")} of the manifest read. The directions are written from all of it.`];
      if (!directions) return ["Three whole directions come first, A, B and C, each with its structure, world, palette, arc and four key frames. You choose one before anything else is generated."];
      return [`${directions.options.map((option) => `${option.letter}: ${option.title}`).join(" · ")}. Draw their frames, then choose one.`];
    }
    case "refs": {
      const lines: string[] = [];
      const casting = (board?.casting ?? []).filter(entry => entry.status !== "dropped");
      const people = casting.filter(entry => entry.kind === "character");
      const official = (id: string | null) => characters.some(character => character.id === id && characterIdentityBound(character));
      const proposals = casting.filter(entry => entry.status === "proposed").length;
      if (project.castPolicy === "none") lines.push("Nobody appears, so there are no people to reference.");
      else if (people.length > 0 && step.of) {
        lines.push(`${step.of.done} of ${count(step.of.total, "person", "people")} the piece names ${step.of.done === 1 ? "is" : "are"} official with a confirmed source image.`);
        const missing = people.filter(entry => !official(entry.officialId)).map(entry => entry.name);
        if (missing.length > 0) lines.push(`Not made yet: ${missing.join(", ")}.`);
      } else if (step.of) {
        lines.push(`${count(step.of.done, "person is", "people are")} ready with a confirmed source image.`);
        if (board?.styleContract && casting.length === 0 && step.of.done > 0) {
          lines.push("That is the library, not this piece: nobody has read who the treatment names yet.");
        }
      }
      if (proposals > 0) lines.push(`${count(proposals, "proposal is", "proposals are")} waiting for your decision.`);
      const turnarounds = step.options.filter(option => option.id.startsWith("turnaround:make:")).length;
      if (turnarounds > 0) lines.push(`${count(turnarounds, "character still needs", "characters still need")} Full Body, Side or Back views.`);
      return lines;
    }
    case "shots":
      if (panels.length === 0) return ["Write the shot list: scenes and panels, each with a beat, a camera and a hold, timed to the piece."];
      return [step.of ? `${step.of.done} of ${count(step.of.total, "panel is", "panels are")} drawn.` : `${count(panels.length, "panel", "panels")} on the board.`];
    case "approve":
      if (step.done) return [`Approved and built: ${count(shots.length, "Shot", "Shots")}.`];
      return board?.approvedAt
        ? ["Approved. Build it and every panel becomes a Shot in its scene."]
        : ["Read the board as a whole. Approving locks the shot list; that decision is yours."];
    case "stills": {
      if (shots.length === 0) return ["Stills come after the board is built."];
      const keyed = shots.filter(shot => shot.keyframe).length;
      const needsReview = shots.filter(shot => !shot.keyframe && shotKeyframeLane(project, shot) === null).length;
      return [
        ...(staleLine ? [staleLine] : []),
        `${keyed} of ${count(shots.length, "Shot has", "Shots have")} a still.`,
        ...(needsReview > 0 ? [`${count(needsReview, "Shot needs", "Shots need")} its still direction reviewed and accepted first.`] : []),
      ];
    }
    case "motion": {
      if (shots.length === 0) return ["Motion comes after the stills."];
      const animated = shots.filter(shot => shot.clip).length;
      const kept = shots.filter(shot => shot.status === "approved").length;
      return [...(staleLine ? [staleLine] : []), `${animated} of ${count(shots.length, "Shot moves", "Shots move")}; ${count(kept, "take is", "takes are")} kept.`];
    }
    case "cut": {
      const cut = projectCutState(project), newer = cut === "complete" ? projectFilmCompletionNewerWords(project) : null;
      return cut === "master" ? ["Watch the cut against the song, then keep it or go back to a Shot."]
        : cut === "none" ? ["Review the takes in order, retake or reorder what needs it, and export the cut."]
          : [PROJECT_CUT_WORDS[cut].say, ...(newer ? [newer] : [])];
    }
  }
}

export function directorUsesFilmPlanning(project: Pick<Project, "kind" | "song">): boolean { return filmPlanningApplies(project); }

/*
 * A FILM WHOSE SHOTS EXIST AND WHICH NEVER ENTERED PLANNING IS AT ITS PRODUCTION STEP, AND THE CARD, THE PROGRAM AND
 * THE RECORDS SAY ONE (live Director evaluation, 2026-11-24, and its reviews). The owner's rule (2026-11-16, Bandwidth:
 * Deep Core, made before Film planning existed and told "Start the story breakdown" at its final cut): a Film made before
 * planning is not pulled back into planning. The card decides it in its own walk (`filmCardGoesToProduction`,
 * film-walk.ts) and this program's current step reads that same decision, so the two cannot disagree; the production
 * step itself approves and builds only a board there is.
 */
/**
 * THE PRODUCTION STEP OF A FILM WHOSE SHOTS EXIST: the first one still open of approve and build, stills, motion and the
 * cut, where approve and build is a step only while there is a board to approve (Shots made without one have nothing to
 * approve or build). Null when every one is done.
 */
export function filmProductionStepOf(steps: readonly DirectorStep[], project: Pick<Project, "storyboardBoard">): DirectorStep | null {
  const board = !!project.storyboardBoard?.panels.length;
  return steps.find(step => (step.id === "approve" ? board : step.id === "stills" || step.id === "motion" || step.id === "cut") && !step.done) ?? null;
}
export interface DirectorPlanningView extends GuidedView {
  readonly planningStages?: readonly PlanningStageRow[] | null;
  readonly planningError?: string | null;
  /** Read directly from the existing build-preview owner, never inferred from approvedAt. */
  readonly planningBuild?: { readonly approved: boolean; readonly builtPanelIds: readonly string[]; readonly plan: StoryboardShotPlanV1 } | null;
}
function filmProgram(project: Project, characters: readonly Character[], view: DirectorPlanningView): DirectorProgram {
  const rows = view?.planningStages ?? null;
  const guided = guidedState(project, characters, view);
  const byId = new Map(guided.stages.map(stage => [stage.id, stage]));
  const group = (id: GuidedStageId, label: string, stage: ArtistStage, names: readonly string[]): DirectorStep => {
    const matched = names.map(name => rows?.find(row => row.stage === name && row.applicable !== false));
    const keys = matched.flatMap(row => row?.keys.filter(key => !key.orphaned) ?? []);
    const current = (key: typeof keys[number]) => !!key.acceptedId && !key.stale && !key.inputsError;
    const done = matched.every(row => !!row && !row.keysError && row.keys.some(key => !key.orphaned) && row.keys.filter(key => !key.orphaned).every(current));
    const nextIndex = matched.findIndex(row => !row || row.keysError || !row.keys.some(key => !key.orphaned) || row.keys.filter(key => !key.orphaned).some(key => !current(key)));
    const nextName = planningStageName(names[Math.max(0,nextIndex)]);
    const say = view?.planningError ? [view.planningError] : rows === null ? ["Reading the current Film planning stages…"] : matched.flatMap((row,index) => {
      if (!row) return [`${planningStageName(names[index])}: current status unavailable.`];
      const live = row.keys.filter(key => !key.orphaned);
      return live.length ? live.map(key => `${planningStageName(row.stage)}${key.label ? ` · ${key.label}` : ""}: ${current(key) ? "accepted and current" : PLANNING_STATUS_WORDS[key.status].label}.`)
        : [`${planningStageName(row.stage)}: ${row.keysError ?? "waiting for its recorded inputs"}.`];
    });
    const changedAccepted = keys.some(key => !!key.acceptedId && key.stale);
    return { id, label, stage, done, of: keys.length ? { done: keys.filter(current).length, total: keys.length } : null,
      say, ask: done ? "The accepted versions and their history remain available for review."
        : changedAccepted ? "The accepted creative versions remain saved, but their inputs changed. Follow the current Director handoff to review the changed inputs."
        : `Let's review ${nextName} here. Tell me which direction you prefer or what you want changed; I will explain any blocking finding before applying a decision.`,
      cost: done ? "none" : "minutes" };
  };
  let clockError: string | null = null;
  try { filmClockSource(project); } catch (error) { clockError = error instanceof Error ? error.message : "The Film clock is invalid."; }
  const board = project.storyboardBoard;
  const built = new Set(view?.planningBuild?.builtPanelIds ?? []);
  const approvedAndBuilt = !!view?.planningBuild?.approved && !!board?.panels.length && board.panels.every(panel => built.has(panel.id));
  const late = (["stills", "motion", "cut"] as const).map(id => {
    const source = byId.get(id)!;
    return { id, label: DIRECTOR_STEP_ORDER.find(row => row.id === id)!.label, stage: DIRECTOR_STEP_ORDER.find(row => row.id === id)!.stage,
      done: source.done, of: source.of, say: id === "cut" && projectCutState(project) === "master" ? ["Watch the cut and review its actual timing, then keep it or return to a Shot."] : sayFor(source,project,characters), ask: source.ask, cost: source.cost };
  });
  const steps: DirectorStep[] = [
    { id: "song", label: "Film clock", stage: "brief", done: clockError === null, of: null, say: clockError ? [clockError] : [`${project.fps} fps; ${project.targetDurationSeconds == null ? "no target length set" : `${project.targetDurationSeconds} seconds requested`}. Scene timing keeps its explicit frame budgets.`], ask: clockError ? "Correct the Film frame rate or target length on Brief." : "Review the frame rate and optional target on Brief.", cost: "none" },
    group("brief", "Film notes", "brief", ["film-notes"]),
    group("style", "Film look and style", "look", ["film-look", "film-design-style"]),
    group("refs", "Film cast, places, props and angles", "references", ["film-design-presence", "film-design-place", "film-design-props", "film-design-angles"]),
    group("shots", "Film scene timing, blocking and shots", "board", ["film-scenes", "film-blocking", "film-shots"]),
    { id: "approve", label: "Approve and build", stage: "board", done: approvedAndBuilt, of: null,
      say: [approvedAndBuilt ? "The current board is approved and every panel has a built Shot. Saved production directions remain preserved." : "Review the recorded Film instructions and frame holds on Board. Approval and Build are explicit decisions; neither accepts future still images or speech."],
      ask: approvedAndBuilt ? "Continue reviewing the production stills and motion." : view?.planningBuild?.approved ? "Build the remaining board panels, or review the built Shots." : "Review and approve the current board, then Build.", cost: "none" }, ...late,
  ];
  /*
   * Where the card goes, the program goes: its production step (none left when every one is done) whenever the card's
   * own walk goes there, whatever step is open before it, the Film clock included; otherwise the first step not done.
   */
  const current = filmCardGoesToProduction(rows, project.shots.length > 0) ? filmProductionStepOf(steps, project) : steps.find(step => !step.done) ?? null;
  return Object.freeze({ steps: Object.freeze(steps), current, done: steps.filter(step => step.done).length, total: steps.length });
}

export function directorProgram(
  project: Project,
  characters: readonly Character[],
  /** The board's stale sketches and this machine's managed-view lane (`GuidedView`). */
  view: DirectorPlanningView,
): DirectorProgram {
  if (directorUsesFilmPlanning(project)) return filmProgram(project, characters, view);
  const guided = guidedState(project, characters, view);
  const byId = new Map(guided.stages.map(stage => [stage.id, stage]));
  const steps = DIRECTOR_STEP_ORDER.map(({ id, label, stage }): DirectorStep => {
    const source = byId.get(id);
    if (!source) throw new Error(`The guided script has no ${id} stage.`);
    return Object.freeze({ id, label, stage, done: source.done, of: source.of, say: Object.freeze(sayFor(source, project, characters)), ask: source.ask, cost: source.cost });
  });
  return Object.freeze({
    steps: Object.freeze(steps),
    current: steps.find(step => !step.done) ?? null,
    done: steps.filter(step => step.done).length,
    total: steps.length,
  });
}

/**
 * WHERE FOLLOWING THE DIRECTOR GOES NEXT, or null to stay. The workspace moves
 * only when the step the artist was working on has just been finished on that
 * step's own stage, and never away from an editor that can hold unsaved work.
 */
export function directorFollowTarget(
  previous: DirectorProgram | null,
  next: DirectorProgram,
  workspaceStage: ArtistStage,
): ArtistStage | null {
  const was = previous?.current ?? null;
  const now = next.current;
  if (!was || !now || was.id === now.id) return null;
  if (!next.steps.find(step => step.id === was.id)?.done) return null;
  if (workspaceStage !== was.stage || EDITING_STAGES.has(workspaceStage)) return null;
  return now.stage === workspaceStage ? null : now.stage;
}
