import {hasFilmBoardPanels} from "./film-board-types";
import { storyboardUndrawnRefusal } from "./storyboard-undrawn";
import { filmShotOrderDrift, filmShotsFollowPlan, type FilmShotOrderDrift, type FilmShotsFollowPlan } from "./film-shot-order";
import {prepareFilmBoardProjection} from "./planning/film-board-projection-server";
import { getPlanningArtifact } from "./planning/artifact-store";
import { filmShotContinuesPrevious } from "./planning/film-plan";
import { CAST_POLICY_LIMIT, projectCastPolicy } from "@/lib/projects/cast-policy";
import { addShot, getProject, updateShot } from "@/lib/projects/store";
import { DestructiveMaintenanceBusyError, withShotSourceMutationMaintenance } from "@/lib/projects/destructive-admission";
import { validateAddShotInput } from "@/lib/projects/validate";
import { getCharacter, listCharacters } from "@/lib/projects/character-store";
import { verifiedCharacterSource } from "@/lib/projects/character-source-server";
import {
  planStoryboardShots,
  type StoryboardShotPlanV1,
  staleStoryboardShots,
} from "@/lib/projects/storyboard-shot-plan";
import type { Project, Shot } from "@/lib/projects/types";
import {
  storyboardBoardContentSha256,
  storyboardApprovalState,
  storyboardBuildRefusals,
  storyboardFindingsSnapshotSha256,
  type StoryboardApprovalState,
} from "@/lib/projects/board-approval";
import type { StoryboardBoardFinding } from "@/lib/projects/board-lint";
import { storyboardBoardFindingsNow } from "@/lib/projects/board-lint-context-server";
import { recordStoryboardBoardFindingsForProject } from "@/lib/projects/board-findings-store";
import { storyboardHandEditedPanelIds } from "@/lib/projects/planning/compose-panel";
import type { ShotPatch } from "@/lib/projects/contracts";

/**
 * THE PROCESSOR: an approved board becomes a project's Shots.
 *
 * It orchestrates and does not write directly, which is the point. Every write
 * goes through a store function that already exists and is already correct:
 *
 *   `addShot`   builds one validated Shot. It knows, among other things, that
 *               an ABSENT motionPrompt must be stored as null rather than "" --
 *               `resolvedLtxMotionPrompt` reads null as "fall back to the
 *               keyframe prompt" and "" as "the producer chose silence", and
 *               nine shots once rendered with the keyframe prompt because a
 *               caller got that wrong.
 *
 *   `updateShot` applies cast. It is used INSTEAD of writing `castMemberIds`
 *               directly because casting an id is only half the write: without
 *               `project.castDescriptors[id].sourceArtifact`, frozen through
 *               `getCharacter` + `verifiedCharacterSource`, the conditioned lane
 *               refuses and `composeShotPrompt` weaves only the NAME -- the
 *               measured "Bandwidth and Zero rendered a zbw logotype, no
 *               people" failure. `updateShot` does all of that, plus the
 *               policy assert.
 *
 * A DEFECT FOUND WHILE BUILDING THIS, and deliberately not inherited:
 * `createShotsFromStoryboard` passes `castMemberIds` into `makeShot`, and
 * `makeShot` neither declares it in its parameter type nor sets it in its
 * return literal, so the cast is SILENTLY DROPPED. The spread at the call site
 * (`...(sb.castMemberIds?.length ? { castMemberIds: [...] } : {})`) is what
 * hides it from excess-property checking. It is not fixed here because fixing
 * `makeShot` alone would produce Shots carrying cast ids with no descriptor
 * snapshot, which is the "half the write" failure above -- a different and
 * worse bug. It is reported instead.
 */

export type StoryboardBuildOutcome =
  | {readonly outcome:"build-interrupted";readonly shots:readonly Shot[];readonly panelId:string;readonly message:string}
  | {
      readonly outcome: "built";
      readonly shots: readonly Shot[];
      readonly plan: StoryboardShotPlanV1;
      /* What the checks reported and did not refuse (a legacy board's P2, any T3b). */
      readonly findings: readonly StoryboardBoardFinding[];
    }
  | { readonly outcome: "no-project" }
  | { readonly outcome: "no-board" }
  | {
      readonly outcome: "not-approved";
      /* An approval exists but no longer matches what it approved, so the refusal can say so. */
      readonly stale?: boolean;
    }
  | {
      /*
       * BLOCK findings stand between this approval and a build (#175). On a
       * current approval, any BLOCK it did not acknowledge; on a legacy one,
       * only the structural rules (see `storyboardBuildRefusals`).
       */
      readonly outcome: "blocked";
      readonly refusals: readonly StoryboardBoardFinding[];
      readonly findings: readonly StoryboardBoardFinding[];
    }
  | { readonly outcome: "empty-board" }
  /* A panel with no sketch, or one still being drawn (owner, 2026-12-08); `message` names them. */
  | { readonly outcome: "undrawn"; readonly message: string }
  | {
      /*
       * Every panel on this board already has a Shot. NOT "this project already
       * has shots" -- the processor is panel-scoped and adds only the panels it
       * has not built, which is the whole point of `storyboardPanelId`.
       *
       * `panelCount` is the board's panels; `projectShotCount` is what the
       * project actually holds, and the two differ whenever a producer also has
       * hand-made shots -- exactly the case the per-panel idempotence exists to
       * support. The refusal used to report the PANEL count as the shot count.
       */
      readonly outcome: "already-built";
      readonly panelCount: number;
      readonly projectShotCount: number;
    }
  | {
      readonly outcome: "invalid-shot";
      readonly panelId: string;
      readonly message: string;
    }
  | {
      readonly outcome: "cast-policy";
      readonly policy: string;
      readonly limit: number;
      readonly requested: number;
    }
  | {
      /*
       * A planned cast member the conditioned lane cannot use. Refused BEFORE
       * anything is written, because the write that would discover it is
       * `updateShot`, inside the loop, after earlier Shots exist.
       */
      readonly outcome: "cast-unusable";
      readonly characterId: string;
      readonly characterName: string;
      readonly message: string;
    };

/**
 * Everything that must be true before a single record is written.
 *
 * Checked up front and refused whole. A processor that wrote four Shots and
 * then discovered the fifth could not be cast would leave a half-built project
 * that looks finished, which is the failure mode AGENTS.md rule 6 is about.
 */
type Preflight =
  | { readonly ok: true; readonly remaining: StoryboardShotPlanV1["shots"] }
  | {
      readonly ok: false;
      readonly refusal: Extract<
        StoryboardBuildOutcome,
        {
          outcome:
            | "cast-policy" | "already-built" | "empty-board" | "invalid-shot" | "cast-unusable";
        }
      >;
    };

/**
 * The panels this project has already turned into Shots.
 *
 * One definition, read by `preflight` (which refuses on it) and by
 * `previewStoryboardBuild` (which must stop promising them). Two copies would
 * let the preview promise a panel the build then refuses, which is the exact
 * state that shipped.
 *
 * A Shot in the "Out of the film" bin (P3) still counts: its panel was built,
 * and Build never makes a second Shot of it. Put back brings the first one back.
 */
function builtPanelIdsOf(project: Project): string[] {
  return [...project.shots, ...(project.outOfFilm ?? []).map((row) => row.shot)]
    .map((shot) => shot.storyboardPanelId)
    .filter((id): id is string => typeof id === "string" && id.length > 0);
}

async function preflight(project: Project, plan: StoryboardShotPlanV1): Promise<Preflight> {
  /*
   * IDEMPOTENCE, NOW PRECISE. Shots carry the panel they were built from, so
   * "has this panel already been built?" is answerable and the refusal narrows
   * from the whole project to the individual panel.
   *
   * That matters for two real cases the coarse version refused outright: a
   * producer with one hand-made Shot could never build a board into that
   * project, and adding a scene to an already-built board meant deleting every
   * Shot first.
   */
  const built = new Set(builtPanelIdsOf(project));
  const remaining = plan.shots.filter((planned) => !built.has(planned.panelId));
  if (plan.shots.length === 0) return { ok: false, refusal: { outcome: "empty-board" } };
  if (remaining.length === 0) {
    return {
      ok: false,
      refusal: {
        outcome: "already-built",
        panelCount: plan.shots.length,
        projectShotCount: project.shots.length,
      },
    };
  }

  /*
   * EVERY planned shot is validated with the SAME validator `addShot` uses,
   * before a single one is written.
   *
   * Found the hard way 2026-08-27: a panel hold of 0.75s passed board
   * validation, and `addShot` then threw on it (shot durations must be at least
   * 1s). The loop had already written the first shot, so the build left a
   * half-built project behind a 500 -- the exact failure `preflight` exists to
   * prevent, arriving from inside the loop instead of before it.
   *
   * The hold floor now matches the shot floor, so that specific throw cannot
   * recur. This closes the CLASS: any future divergence between what the board
   * accepts and what a Shot accepts is refused whole, with the validator's own
   * message, and writes nothing.
   */
  for (const planned of remaining) {
    const invalid = validateAddShotInput({
      label: planned.beat || `Panel ${planned.order + 1}`,
      sceneNumber: planned.sceneNumber,
      storyboardPanelId: planned.panelId,
      /* The plan's seed, so the shot is reproducible against the panel. */
      seed: planned.seed,
      durationSeconds: planned.durationSeconds,
      prompt: planned.prompt,
      ...(planned.motionPrompt ? { motionPrompt: planned.motionPrompt } : {}),
    });
    if (invalid) {
      return {
        ok: false,
        refusal: { outcome: "invalid-shot", panelId: planned.panelId, message: invalid },
      };
    }
  }

  const requested = Math.max(0, ...remaining.map((shot) => shot.castMemberIds.length));
  const policy = projectCastPolicy(project);
  const limit = CAST_POLICY_LIMIT[policy];
  if (requested > limit) {
    /*
     * Refused here rather than letting `updateShot` throw per-shot, so the
     * producer is told BEFORE anything is written and the fix is one project
     * setting rather than a half-built project to clean up.
     */
    return { ok: false, refusal: { outcome: "cast-policy", policy, limit, requested } };
  }

  /*
   * EVERY PLANNED CAST MEMBER MUST BE USABLE, checked with the SAME verifier
   * the write path uses.
   *
   * `updateShot` freezes descriptors through `freezeCastDescriptors`, which
   * calls `verifiedCharacterSource` and THROWS -- on a deleted character, on
   * one with no selected Source Artifact, or on one whose bytes have moved.
   * That throw happens inside the write loop, after earlier Shots exist, and
   * the route has no try/catch: a 500, a half-built project, and the failing
   * panel written WITHOUT its cast.
   *
   * Which is exactly what this function's own comment above promises cannot
   * happen. The promise was true for holds and false for cast, because the
   * plan only ever carried `{id, name}` -- `listCharacters()` is mapped down
   * before it reaches the planner, so the field the conditioned lane blocks on
   * was discarded before anything could check it.
   *
   * Verified here rather than trusted, and refused whole with the verifier's
   * own words.
   */
  const castIds = [...new Set(remaining.flatMap((shot) => shot.castMemberIds))];
  for (const id of castIds) {
    const character = await getCharacter(id);
    if (!character) {
      return {
        ok: false,
        refusal: {
          outcome: "cast-unusable",
          characterId: id,
          characterName: id,
          message: "This character is no longer in the library. Re-cast the scene before building.",
        },
      };
    }
    try {
      await verifiedCharacterSource(character);
    } catch (cause) {
      return {
        ok: false,
        refusal: {
          outcome: "cast-unusable",
          characterId: id,
          characterName: character.name,
          message: cause instanceof Error
            ? cause.message
            : "This character has no usable Source Artifact.",
        },
      };
    }
  }

  return { ok: true, remaining };
}

/**
 * Plan the build without writing anything.
 *
 * This is what the preview reads. It deliberately runs the same `planStoryboardShots`
 * the build runs, so what a producer approves is what they get.
 */
export async function previewStoryboardBuild(
  projectId: string,
): Promise<
  | {
      readonly outcome: "ready";
      readonly plan: StoryboardShotPlanV1;
      readonly approved: boolean;
      /*
       * WHICH PANELS ALREADY HAVE A SHOT, so the preview can stop promising
       * them. Added 2026-08-30.
       *
       * "What each shot will be" listed every panel with the board's CURRENT
       * text and badged the full count, which reads as a promise -- and on a
       * fully built board pressing Build then returned a 409. Worse, the text
       * shown was the panel's edited wording, which never reaches the built
       * shot by any route: nothing re-syncs a Shot from its panel. So the
       * surface whose whole purpose is "what you read is what you get" was
       * showing text that would never be rendered.
       *
       * Computed with the same `storyboardPanelId` set `preflight` refuses on,
       * so the preview and the refusal cannot disagree about what is built.
       */
      readonly builtPanelIds: readonly string[];
      /* The approval by the one validity rule, so the surface never reads raw `approvedAt`. */
      readonly approval: StoryboardApprovalState;
      /* Every deterministic finding, and those that would refuse a build now (#175). */
      readonly findings: readonly StoryboardBoardFinding[];
      readonly buildRefusals: readonly StoryboardBoardFinding[];
      /*
       * WHAT AN APPROVAL OF THIS PREVIEW BINDS TO (Completion Matrix P0 #5, 2026-11-27): the board's content sha and
       * the sha of exactly these findings, read from the same project in the same call. The build panel sends both
       * back with its Approve press, and the store refuses the approval when either no longer matches, so a press
       * approves the board the artist was shown and never a later one.
       */
      readonly review: { readonly contentSha256: string; readonly findingsSha256: string };
    }
  | { readonly outcome: "no-project" }
  | { readonly outcome: "no-board" }
  | { readonly outcome: "invalid-film-plan"; readonly message: string }
> {
  const project = await getProject(projectId);
  if (!project) return { outcome: "no-project" };
  const board = project.storyboardBoard;
  if (!board) return { outcome: "no-board" };
  if (hasFilmBoardPanels(board)) {
    try { await prepareFilmBoardProjection(project); }
    catch (error) { return {outcome:"invalid-film-plan",message:error instanceof Error ? error.message : "The Film board cannot be verified."}; }
  }
  const characters = await listCharacters();
  const plan = planStoryboardShots({
    board,
    characters: characters.map((character) => ({ id: character.id, name: character.name })),
    // The same limit `preflight` refuses on, so the board's advisory and the
    // build's refusal cannot disagree about what this piece allows.
    castLimit: CAST_POLICY_LIMIT[projectCastPolicy(project)],
    handEditedPanelIds: storyboardHandEditedPanelIds(board.panels),
    /* Each bridge is judged against the shot it will land on: the next by index in its scene, the order admission reads. */
    shots: project.shots,
  });
  const approval = storyboardApprovalState(project);
  /* The same checks the approval and the build judge by; library names add only W22, which refuses nothing. */
  const findings = storyboardBoardFindingsNow(project, { libraryNames: characters.map((character) => character.name) });
  const contentSha256 = storyboardBoardContentSha256(project);
  if (!contentSha256) return { outcome: "no-board" };
  return {
    outcome: "ready",
    plan,
    approved: approval.approved,
    // The same set `preflight` refuses on, so the two cannot disagree.
    builtPanelIds: builtPanelIdsOf(project),
    approval,
    findings,
    // The same rule the build refuses on, so the preview cannot promise a build it will refuse.
    buildRefusals: approval.approved ? storyboardBuildRefusals(findings, project) : [],
    review: { contentSha256, findingsSha256: storyboardFindingsSnapshotSha256(findings) },
  };
}

/**
 * Build it.
 *
 * NO SKETCH IS WRITTEN ANYWHERE. `addShot` produces a Shot with `keyframe: null`
 * and this function never sets one, so a built Shot shows nothing to animate
 * from until a real keyframe is rendered. That is not a new guard: the clip lane
 * already refuses a Shot with no keyframe, which is the whole of the owner's
 * "shown but not allowed to animate" rule, satisfied by not breaking it.
 */
export async function buildProjectFromStoryboardBoard(
  projectId: string,
): Promise<StoryboardBuildOutcome> {
  const project = await getProject(projectId);
  if (!project) return { outcome: "no-project" };
  const board = project.storyboardBoard;
  if (!board) return { outcome: "no-board" };
  /*
   * APPROVED BY THE ONE RULE (#175): a legacy `approvedAt` (A7), or a record
   * whose content sha is the board's sha now. The store clears an approval on
   * any content edit; this also refuses one a song swap or a composer change
   * left behind.
   */
  const approvalState = storyboardApprovalState(project);
  if (!approvalState.approved) return { outcome: "not-approved", stale: approvalState.stale };
  /*
   * An empty board keeps its own plain refusal. Checked before the findings,
   * or T3 would report "0 s against the song" for a board with nothing on it.
   */
  if (board.panels.length === 0) return { outcome: "empty-board" };
  /* An approval recorded before every panel had to be drawn does not build an undrawn board either. */
  const undrawn = storyboardUndrawnRefusal(board.panels, "built");
  if (undrawn) return { outcome: "undrawn", message: undrawn };
  if (hasFilmBoardPanels(board)) {
    try { await prepareFilmBoardProjection(project); }
    catch (error) { return {outcome:"invalid-shot",panelId:board.panels[0]?.id ?? "",message:error instanceof Error ? error.message : "The Film board is stale."}; }
  }
  const filmBoardSha = hasFilmBoardPanels(board) ? storyboardBoardContentSha256(project) : null;
  const characters = await listCharacters();
  const findings = storyboardBoardFindingsNow(project, { libraryNames: characters.map((character) => character.name) });
  /* What the build judged this content by, recorded whether it goes ahead or not. */
  recordStoryboardBoardFindingsForProject(project, findings);
  const refusals = storyboardBuildRefusals(findings, project);
  if (refusals.length > 0) return { outcome: "blocked", refusals, findings };

  const plan = planStoryboardShots({
    board,
    characters: characters.map((character) => ({ id: character.id, name: character.name })),
    // The same limit `preflight` refuses on, so the board's advisory and the
    // build's refusal cannot disagree about what this piece allows.
    castLimit: CAST_POLICY_LIMIT[projectCastPolicy(project)],
    handEditedPanelIds: storyboardHandEditedPanelIds(board.panels),
    /* Each bridge is judged against the shot it will land on: the next by index in its scene, the order admission reads. */
    shots: project.shots,
  });

  const checked = await preflight(project, plan);
  if (!checked.ok) return checked.refusal;

  const built: Shot[] = [];
  /*
   * Only the panels not already built. A board that gained a scene since its
   * last build adds just that scene, rather than refusing because the project
   * has shots.
   */
  for (const planned of checked.remaining) {
    let shot: Shot | null;
    try { shot = await addShot(projectId, {
      label: planned.beat || `Panel ${planned.order + 1}`,
      sceneNumber: planned.sceneNumber,
      /*
       * The panel this Shot came from. It is what makes a rebuild skip panels
       * already built instead of refusing any project that has shots, and what
       * lets a keyframe-less Shot show its sketch.
       */
      storyboardPanelId: planned.panelId,
      durationSeconds: planned.durationSeconds,
      prompt: planned.prompt,
      /*
       * Passed only when there is one. `addShot` stores an absent motionPrompt
       * as null, which means "fall back to the keyframe prompt"; passing "" here
       * would mean "the producer chose silence" and is a different intent.
       */
      ...(planned.motionPrompt ? { motionPrompt: planned.motionPrompt } : {}),
    }, planned.film && filmBoardSha ? {filmBoard:{contentSha256:filmBoardSha,panelId:planned.panelId}} : {});
    } catch (error) {
      if (!planned.film) throw error;
      const message = error instanceof Error ? error.message : "The Film Shot could not be written.";
      return built.length ? {outcome:"build-interrupted",shots:built,panelId:planned.panelId,message} : {outcome:"invalid-shot",panelId:planned.panelId,message};
    }
    if (!shot) return { outcome: "no-project" };
    if (planned.film) {
      /* The Director's continuous cut on the same camera: the Shot opens on the last frame of the one before (`filmShotContinuesPrevious`). */
      if (filmShotContinuesPrevious(getPlanningArtifact(planned.film.artifactId)?.content as { readonly shots?: unknown } ?? {}, planned.film.shotId)) {
        shot = (await updateShot(projectId, shot.id, { boundaryMode: "continue-from-last-frame" })) ?? shot;
      }
      built.push(shot); continue;
    }

    /*
     * A SECOND WRITE, on purpose, carrying two things `addShot` will not take.
     *
     * CAST, because `updateShot` freezes the descriptor snapshot the conditioned
     * lane requires, and duplicating that here is how the two would drift apart.
     *
     * SEED, because `addShot` mints its own with `randomSeed()` and silently
     * ignores any passed in -- which it did for one revision here, while the
     * preflight validated a seed that then went nowhere. Caught by reading the
     * built shots rather than the code: a panel seeded 555001 produced a shot
     * seeded 1566914247. The panel's seed is the shot's seed so that changing
     * one thing on a board and rebuilding shows what that thing did, instead of
     * that thing plus a new sample of the model.
     *
     * `refineSeed` is deliberately left as `addShot` set it. It is a DIFFERENT
     * sample by design, and pinning it to the panel would tie two draws that
     * exist to be independent.
     */
    const patched = await updateShot(projectId, shot.id, {
      seed: planned.seed,
      /*
       * ALWAYS WRITTEN, INCLUDING EMPTY, and the empty case is the whole point.
       *
       * This was spread in only when non-empty, so a panel the board decided
       * has nobody in it stored `castMemberIds: undefined` -- and
       * `shotCastCharacterIds` reads undefined as INHERIT, falling through to
       * the scene character and then to `project.character`. On a project with
       * a lead, every panel boarded deliberately empty silently acquired them,
       * routed to the conditioned Qwen lane, and put a person into a frame the
       * producer drew without one.
       *
       * The planner already distinguishes the two: it computes the cast from
       * the scene band and the prose, and an empty result MEANS nobody rather
       * than "not decided". Discarding that turned a decision back into a
       * default.
       *
       * Latent rather than observed only because the one live project has no
       * lead. An empty array is the honest write.
       */
      castMemberIds: [...planned.castMemberIds],
      /* The lane a Director panel planned (design §7.7); absent for every other panel, which inherits the project's. */
      ...(planned.ltxPackageId !== undefined ? { ltxPackageId: planned.ltxPackageId } : {}),
    });
    built.push(patched ?? shot);
  }

  return { outcome: "built", shots: built, plan, findings };
}

export type StoryboardRefreshOutcome =
  | { readonly outcome: "no-project" }
  | { readonly outcome: "no-board" }
  | { readonly outcome: "invalid-film-plan"; readonly message: string }
  | {
    readonly outcome: "refreshed";
    /** Shots rewritten to follow their panel. */
    readonly refreshed: readonly Shot[];
    /** Built shots already in line with their panel. */
    readonly unchanged: number;
    /** Shots that needed the refresh and could not take it now, in the policy's words. */
    readonly refused: readonly { readonly shotId: string; readonly label: string; readonly reason: string }[];
    readonly plan: StoryboardShotPlanV1;
    /**
     * A Film board's Shots against the plan's order (spec §9.4, P1): whether they play in it, and the order that would
     * fix them. PROPOSED, NEVER APPLIED: a refresh writes words, frames, cast and seed, and moves no Shot. Null on a
     * board that is not a Film board, or with no Shot built from one of its panels.
     */
    readonly order: FilmShotOrderDrift | null;
    /**
     * What else stands between a Film's built Shots and its plan (P3): Shots whose plan shot left the plan, and plan
     * addresses older than their panels'. The refresh route offers the fix as ONE Shot order proposal ("follow-plan")
     * for the artist to review; the refresh itself still moves nothing.
     */
    readonly follow: FilmShotsFollowPlan | null;
  };

/**
 * REFRESH THE BUILT SHOTS FROM THE BOARD (2026-09-02).
 *
 * The build adds shots for panels that have none and never touches a shot
 * again, so a look locked after the build, or a camera changed on a panel
 * whose shot exists, reached nothing. The owner met both on the first
 * run-through. This runs the SAME plan the build runs and writes, through
 * the same `updateShot`, only the fields that differ
 * (`storyboardShotRefreshPatch`): prompt, motion prompt, duration, cast.
 * Never the seed, never a keyframe, never a clip: a still already rendered
 * stays as it is, and the readiness dot says the prompt has moved.
 *
 * Each write goes through the shot's source-mutation maintenance, the same
 * scoped check the edit route takes: a shot mid-render is refused by name
 * and the rest are written. `shotIds` narrows it to a few shots -- the
 * motion table refreshes one shot after its panel's camera changes.
 */
export async function refreshProjectShotsFromStoryboardBoard(
  projectId: string,
  input: { readonly shotIds?: readonly string[] } = {},
): Promise<StoryboardRefreshOutcome> {
  const project = await getProject(projectId);
  if (!project) return { outcome: "no-project" };
  const board = project.storyboardBoard;
  if (!board) return { outcome: "no-board" };

  if (hasFilmBoardPanels(board)) {
    try { await prepareFilmBoardProjection(project); }
    catch (error) { return {outcome:"invalid-film-plan",message:error instanceof Error ? error.message : "The Film board cannot be verified."}; }
  }
  const filmBoardSha = hasFilmBoardPanels(board) ? storyboardBoardContentSha256(project) : null;
  const characters = await listCharacters();
  const plan = planStoryboardShots({
    board,
    characters: characters.map((character) => ({ id: character.id, name: character.name })),
    castLimit: CAST_POLICY_LIMIT[projectCastPolicy(project)],
    handEditedPanelIds: storyboardHandEditedPanelIds(board.panels),
    /* Each bridge is judged against the shot it will land on: the next by index in its scene, the order admission reads. */
    shots: project.shots,
  });
  const wanted = input.shotIds ? new Set(input.shotIds) : null;
  const built = project.shots.filter((shot) => shot.storyboardPanelId && (!wanted || wanted.has(shot.id)));
  const stale = staleStoryboardShots(built, plan);

  const refreshed: Shot[] = [];
  const refused: { shotId: string; label: string; reason: string }[] = [];
  for (const { shot, patch } of stale) {
    const label = shot.label || `Shot ${shot.index}`;
    /*
     * ONLY THE KEYS THE PATCH HAS. A present-but-undefined key is a write to
     * `updateShot`: the first cut passed `castMemberIds: undefined` for a
     * prompt-only patch, which erased the build's empty cast, so the very
     * next refresh found every shot stale again and wrote it back. The
     * sandbox test's idempotence check is what caught it.
     */
    const write: ShotPatch = {};
    if (patch.prompt !== undefined) write.prompt = patch.prompt;
    if (patch.motionPrompt !== undefined) write.motionPrompt = patch.motionPrompt;
    if (patch.durationSeconds !== undefined) write.durationSeconds = patch.durationSeconds;
    if (patch.castMemberIds !== undefined) write.castMemberIds = [...patch.castMemberIds];
    if (patch.ltxPackageId !== undefined) write.ltxPackageId = patch.ltxPackageId;
    if (patch.fps !== undefined) write.fps = patch.fps;
    if (patch.seed !== undefined) write.seed = patch.seed;
    const planned = plan.shots.find(row => row.panelId === shot.storyboardPanelId);
    /* The plan's seed is the still's and the clip's (2026-12-01). A Film refresh restores both in the store; any other
       refresh that writes the seed says so here, or the store would keep the clip on its earlier seed. */
    if (patch.seed !== undefined && !(planned?.film && filmBoardSha)) write.motionSeed = null;
    try {
      const written = await withShotSourceMutationMaintenance(
        projectId,
        shot.id,
        "Refresh the shot from its panel",
        () => updateShot(projectId, shot.id, write, planned?.film && filmBoardSha ? {filmBoard:{contentSha256:filmBoardSha,panelId:planned.panelId,shotUpdatedAt:shot.updatedAt}} : {}),
      );
      if (written) refreshed.push(written);
      else refused.push({ shotId: shot.id, label, reason: "the shot is gone" });
    } catch (error) {
      if (error instanceof DestructiveMaintenanceBusyError) {
        refused.push({ shotId: shot.id, label, reason: "is rendering; refresh it when the render settles" });
      } else {
        refused.push({ shotId: shot.id, label, reason: error instanceof Error ? error.message : "could not be refreshed" });
      }
    }
  }
  /* Read after the writes, which move no Shot: the order the artist would review is the order that stands. */
  const after = filmBoardSha ? await getProject(projectId) : null;
  const order = after?.storyboardBoard ? filmShotOrderDrift(after.storyboardBoard.panels, after.shots) : null;
  const follow = after?.storyboardBoard ? filmShotsFollowPlan(after.storyboardBoard.panels, after.shots) : null;
  return { outcome: "refreshed", refreshed, unchanged: built.length - stale.length, refused, plan, order, follow };
}
