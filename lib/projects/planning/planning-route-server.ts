import "server-only";
import { createStoryboardBoard, ensureStoryboardPitchProofs, getProject } from "@/lib/projects/store";
import { logActivity } from "@/lib/projects/activity";
import { replaceNamesWithPhrases } from "@/lib/projects/directions";
import { activeWorkflowPackageJobForResource } from "@/lib/projects/gpu-job-store";
import { validatePromptText } from "@/lib/projects/prompt-text";
import { STORYBOARD_CONCEPT_RESOURCE_TYPE } from "@/lib/projects/storyboard-concept-workflow-package-contract";
import {
  isStoryboardConceptEngine,
  storyboardConceptEngineDefault,
  storyboardConceptEngineHardwareRefusal,
  storyboardConceptEnginesOn,
  type StoryboardConceptEngine,
} from "@/lib/projects/storyboard-board-types";
import { worldConceptBlocks } from "@/lib/projects/world-concepts";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { PITCH_LETTERS, parseLookV1, pitchProofBlocks, type PitchLetter } from "@/lib/projects/planning/look-types";
import { planningCastLibrary } from "@/lib/projects/planning/sources-server";
import { DIRECTOR_KINDS, libraryNames } from "@/lib/projects/planning/stages/shared";
import type { Project } from "@/lib/projects/types";
import { directorStorySourceSha } from "@/lib/projects/director-story-source";
import type { JsonValue } from "@/lib/receipts/types";
import {
  PlanningError,
  acceptPlanningArtifact,
  acceptPlanningChoice,
  createArtistPlanningVersion,
  readPlanningArtistCommit,
  type PlanningArtistVersionCommit,
  acceptedPlanningContentShas,
  currentAcceptedPlanningArtifact,
  getPlanningArtifact,
  insertPlanningArtifactInTransaction,
  listPlanningArtifactVersions,
  listPlanningArtifactsOfKind,
  planningRevisionBase,
  planningTransaction,
  setPlanningArtifactLock,
} from "@/lib/projects/planning/artifact-store";
import { activePlanningJob, createPlanningJob, listPlanningJobs } from "@/lib/projects/planning/job-store";
import { latestPlanningExecutionMeta } from "@/lib/trace/runtime";
import { ensurePlanningRunner } from "@/lib/projects/planning/runner";
import { currentPlanningInputShas } from "@/lib/projects/planning/sources-server";
import { planningScopeProject } from "@/lib/projects/planning/read-scope";
import { describeMissingPlanningInputs } from "@/lib/projects/planning/sources";
import { filmPlaceReadingPlaceId, isFilmPlaceReadingRef } from "@/lib/projects/planning/film-place-reading";
import { filmPlaceReadingFailed, filmPlaceReadingRequest, filmPlaceReadingStates, filmPlaceReadingWords, filmUnitPlaceIds, requestFilmPlaceReadings } from "@/lib/projects/planning/film-place-reading-server";
import { filmPlaceInventoryKeySha, isFilmPlaceInventoryRef } from "@/lib/projects/planning/film-place-inventory";
import { filmPlaceInventoryFailed, filmPlaceInventoryNamesForPicture, filmPlaceInventoryRequest, filmPlaceInventoryStates, filmPlaceInventoryWords, requestFilmPlaceInventories } from "@/lib/projects/planning/film-place-inventory-server";
import { deferPlanningRun, deferredRunStillStands, deferredRunWhat, deferredRunWords, dropDeferredRunsForDecision, settleDeferredPlanningRun, waitingPlanningRun,
  type PlanningDeferredRunResume } from "@/lib/projects/planning/planning-deferred-run-server";
import { comparePlanningKeys, planningStageName } from "@/lib/projects/planning/planning-card-model";
import { currentFilmStageContext } from "@/lib/projects/planning/film-stage-kit";
import { filmPlanningSourceShas } from "@/lib/projects/planning/film-sources-server";
import { parseFilmLookV1 } from "@/lib/projects/planning/film-look-types";
import { filmLookStageDefinition } from "@/lib/projects/planning/stages/film-look";
import { filmPlaceDecisionInputs, filmPlaceStage, filmPresenceStage } from "@/lib/projects/planning/stages/film-design";
import { parseFilmPlaceV1, parseFilmPlaceProposal, parseFilmPresenceProposal } from "@/lib/projects/planning/film-design";
import { acceptedFilmPitch, filmPlaceLibraryLink, filmPresenceOpenNeedRefusal, verifyFilmLocationSelection, type FilmLocationSelection } from "@/lib/projects/planning/film-design-server";
import { filmLibraryCausedStaleness, filmLibraryOnlyStaleness } from "@/lib/projects/planning/film-library-carry-forward-server";
import { parseFilmDraftOps, type FilmDraftOp } from "@/lib/projects/film-plan-draft";
import { parseFilmPanelMetadata } from "@/lib/projects/film-board-types";
import { FILM_ARTIFACT_KINDS } from "@/lib/projects/planning/film-types";
import { filmDirectorScenes, validateFilmScenePlanSource, type FilmPlanMaterial } from "@/lib/projects/planning/film-plan";
import { filmOffRuleSentence, filmScenePlanOffRuleShots } from "@/lib/director/film-plan-preview";
import { parseFilmBlocking } from "@/lib/projects/planning/film-blocking";
import { recordedFilmPlanMaterial, FILM_SCENE_PLAN_REF } from "@/lib/projects/planning/film-plan-server";
import { readFilmShotContent } from "@/lib/projects/planning/film-shot-proposal";
import { readCurrentFilmShotProjection } from "@/lib/projects/planning/film-board-projection-server";
import { projectFilmPlanChange } from "@/lib/projects/planning/film-scenes-projection-server";
import { compileFilmPlanDraft, filmPlanStructure, reviewFilmPlanChange, type FilmPlanReview, type FilmPlanShotList, type FilmPlanState } from "@/lib/projects/planning/film-structure-edit";
import { isInternalFailure, refusalText } from "@/lib/server/refusal-text";
import { telemetryDeadLetter } from "@/lib/qa/intelligence";
import {
  planningPass,
  planningPassApplies,
  registeredPlanningPasses,
  type RegisteredPlanningPass,
} from "@/lib/projects/planning/registry";
import {
  describePlanningStaleReason,
  planningArtifactStaleness,
  planningCanonicalJson,
  planningInputsSha,
  planningJsonValue,
  planningSha,
  normalizePlanningNote,
  PlanningRefusalError,
  planningInputsWithBase,
  planningInputsWithGuidance,
  PLANNING_NOTE_MAX_CHARS,
  type PlanningArtifact,
  type PlanningJob,
  type PlanningStaleReason,
} from "@/lib/projects/planning/staleness";

/**
 * The planning routes' policy, refusals and wording, in one place (design
 * §3.2). The route files only delegate, like `song/reading/route.ts`.
 *
 * Every planning WRITE goes through these: queue a pass, record the artist's
 * edit, accept a version, lock one. None touches a shot, the card or
 * `cockpit_jobs`.
 */

const MAX_KEY_CHARS = 200;
/** An artist edit is a planning document, not media. */
const MAX_CONTENT_CHARS = 1_000_000;
const ARTIST = "artist";

export async function planningResponse(run: () => Promise<{ status?: number; body: unknown }>): Promise<Response> {
  try {
    const { status, body } = await run();
    return Response.json(body, { status: status ?? 200 });
  } catch (error) {
    if (error instanceof PlanningError) {
      return Response.json({ error: error.message }, { status: error.status });
    }
    /* Another typed refusal keeps its words at the 500 it always answered; an unexpected failure's text can name host
       paths, so it goes to the server log and the answer is a fixed sentence (P0 #18). */
    return Response.json({ error: refusalText(error, "The planning request failed.", "A planning request failed") }, { status: 500 });
  }
}

async function requireProject(projectId: string): Promise<Project> {
  // One project read per Director reading scope (`read-scope.ts`); a fresh read everywhere else.
  const project = await planningScopeProject(projectId, () => getProject(projectId));
  if (!project) throw new PlanningError("Project not found.", 404);
  return project;
}

function requireStage(stage: string): RegisteredPlanningPass {
  const pass = planningPass(stage);
  if (!pass || pass.internal) throw new PlanningError(`No planning stage named ${JSON.stringify(stage)}.`, 404);
  return pass;
}

function bodyObject(body: unknown): Record<string, unknown> {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    throw new PlanningError("The request body must be a JSON object.", 400);
  }
  return body as Record<string, unknown>;
}

function keyField(value: unknown, required: boolean): string {
  if (value === undefined && !required) return "";
  if (typeof value !== "string") throw new PlanningError("key must be a string.", 400);
  if (value.length > MAX_KEY_CHARS) throw new PlanningError(`key is longer than ${MAX_KEY_CHARS} characters.`, 400);
  return value;
}

function scopeLabel(kind: string, key: string): string {
  return key ? `${kind}:${key}` : kind;
}

/* ------------------------------------------------------------------ reads */

interface VersionView extends PlanningArtifact {
  readonly stale: boolean;
  readonly staleReasons: readonly PlanningStaleReason[];
}

function withStaleness(artifact: PlanningArtifact, accepted: ReadonlyMap<string, string>): VersionView {
  const { stale, reasons } = planningArtifactStaleness(artifact, accepted);
  return { ...artifact, stale, staleReasons: reasons };
}

interface JobView extends PlanningJob {
  /**
   * True when the job did not run the pass but linked a version that already
   * answered the same inputs (the no-duplicate rule). Derived: the artifact it
   * settled on was made by another job. A "run again" on unchanged inputs is
   * therefore visible as a link, not mistaken for a new take.
   */
  readonly linkedExisting: boolean;
  /** A running pass written in parts: the part it is on (0-based) and how many; absent otherwise. */
  readonly pages?: { readonly page: number; readonly pageCount: number };
}

function withLink(job: PlanningJob, artifactsById: ReadonlyMap<string, PlanningArtifact>): JobView {
  const artifact = job.artifactId ? artifactsById.get(job.artifactId) ?? getPlanningArtifact(job.artifactId) : null;
  const pages = job.status === "running" ? planningJobPages(latestPlanningExecutionMeta(job.id)) : null;
  return { ...job, linkedExisting: job.status === "done" && !!artifact && artifact.planningJobId !== job.id, ...(pages ? { pages } : {}) };
}
/** The part a running pass is on, from its newest execution meta; only a pass written in more than one part. */
export function planningJobPages(meta: Record<string, unknown> | null): { readonly page: number; readonly pageCount: number } | null {
  const page = meta?.page, pageCount = meta?.pageCount;
  return typeof page === "number" && typeof pageCount === "number" && Number.isSafeInteger(page) && Number.isSafeInteger(pageCount)
    && pageCount > 1 && page >= 0 && page < pageCount ? { page, pageCount } : null;
}

/**
 * ONE derived status per (stage, key), so no consumer re-derives it its own
 * way. First match wins:
 *   running / queued     a job is in flight for it
 *   stale                the accepted version's upstream moved (locked or not), and no newer draft answers it
 *   draft                a draft awaits the gate
 *   accepted             an accepted version, current
 *   failed               nothing to show, and the last job failed on the inputs it still has
 *   waiting-upstream     nothing yet, and an upstream is not accepted (or changed since a failed job)
 *   ready                nothing yet; it can run
 *
 * A CURRENT DRAFT ANSWERS AN OUT-OF-DATE ACCEPT (owner's film, 2026-11-18): the timing's version 3 went out of date
 * when the chamber and props changed, and the Director had already written version 4 from them. The key read "stale"
 * over the draft, so the reel said "Needs attention", the dock "out of date", its button "Update with a new take"
 * (which writes a fifth and leaves the fourth unread), and the conversation would queue a refresh beside it. A newer
 * draft written from the current inputs is the step in hand: the key reads "draft". The accepted version's own
 * `stale` and reasons still travel on the row. And a job that failed on inputs that have since gone out of date
 * reads "waiting-upstream": its failure was about inputs that no longer stand, and it can't run again until they do.
 */
export type PlanningKeyStatus =
  | "running" | "queued" | "stale" | "draft" | "accepted" | "failed" | "waiting-upstream" | "ready";

export function planningKeyStatus(input: {
  jobs: readonly Pick<PlanningJob, "status">[];
  current: unknown | null;
  stale: boolean;
  drafts: number;
  /** A draft newer than the accepted version, written from the inputs accepted now. */
  freshDraft?: boolean;
  missingInputs: readonly string[] | null;
  inputsError?: boolean;
}): PlanningKeyStatus {
  if (input.jobs.some((job) => job.status === "running")) return "running";
  if (input.jobs.some((job) => job.status === "queued")) return "queued";
  if (input.current && input.stale && !input.freshDraft) return "stale";
  if (input.drafts > 0) return "draft";
  if (input.current) return "accepted";
  const waiting = !!input.missingInputs?.length || !!input.inputsError;
  if (input.jobs[0]?.status === "failed" && !waiting) return "failed";
  if (waiting) return "waiting-upstream";
  return "ready";
}

async function missingInputsFor(pass: RegisteredPlanningPass, project: Project, key: string): Promise<{
  missing: string[] | null;
  error: string | null;
}> {
  try {
    const declared = await pass.inputs(project, key);
    const missing = Object.entries(declared).filter(([, sha]) => !sha).map(([ref]) => ref);
    if (!missing.length && pass.stage.startsWith("film-")) {
      try { await currentFilmStageContext(project, key, pass.stage, async () => declared); }
      catch (error) { return { missing, error: error instanceof Error ? error.message : String(error) }; }
    }
    return { missing, error: null };
  } catch (error) {
    return { missing: null, error: error instanceof Error ? error.message : String(error) };
  }
}

/** A keyed stage's keys now, or null for an unkeyed stage. A hook that throws lists none and says why. */
async function expectedKeys(pass: RegisteredPlanningPass, project: Project): Promise<{ keys: string[]; error: string | null } | null> {
  if (!pass.keys) return null;
  try {
    return { keys: [...new Set(await pass.keys(project))], error: null };
  } catch (error) {
    return { keys: [], error: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * The derived stage table: per registered stage and key, the accepted and
 * draft versions, the lock, whether the accepted version is stale and why,
 * finding counts, which upstream inputs are not accepted yet, and the jobs.
 * Everything here is computed from the rows on each read; nothing is stored.
 */
export async function readPlanningStageTable(projectId: string) {
  const project = await requireProject(projectId);
  const accepted = await currentPlanningInputShas(project);
  const jobs = listPlanningJobs(projectId, { limit: 500 });
  const stages = [];
  for (const pass of registeredPlanningPasses()) {
    if (pass.internal) continue;
    const artifacts = listPlanningArtifactsOfKind(projectId, pass.kind);
    const artifactsById = new Map(artifacts.map((artifact) => [artifact.id, artifact]));
    const stageJobs = jobs.filter((job) => job.stage === pass.stage);
    const applicable = planningPassApplies(pass, project);
    if (!applicable && !artifacts.length && !stageJobs.length) continue;
    // A keyed stage lists the keys its upstream names now (and any it has
    // history for); an unkeyed one always lists "", so a stage nobody has run
    // still shows what it waits on.
    const expected = applicable ? await expectedKeys(pass, project) : { keys: [] as string[], error: null };
    /* A film's places keep their story's order (spring, summer, fall, winter); every other stage lists its keys by number or as text. */
    const named = new Map((pass.keysInOrder ? expected?.keys ?? [] : []).map((key, at) => [key, at] as const)), place = (key: string) => named.get(key) ?? Number.MAX_SAFE_INTEGER;
    const keys = [...new Set([
      ...(expected ? expected.keys : [""]),
      ...artifacts.map((a) => a.key),
      ...stageJobs.map((j) => j.key),
    ])].sort((a, b) => place(a) - place(b) || comparePlanningKeys(a, b));
    const rows = [];
    for (const key of keys) {
      const versions = artifacts.filter((a) => a.key === key);
      const keyJobs = stageJobs.filter((j) => j.key === key);
      const listed = expected ? expected.keys.includes(key) : key === "";
      if (!listed && !versions.length && !keyJobs.length) continue;
      const current = versions.find((a) => a.status === "accepted") ?? null;
      const drafts = versions.filter((a) => a.status === "draft");
      const staleness = current ? planningArtifactStaleness(current, accepted) : { stale: false, reasons: [] };
      const inputs = await missingInputsFor(pass, project, key);
      const display = pass.describeKey?.(project,key);
      rows.push({
        key,
        ...(display ? { label: display.label, ...(display.sceneNumber !== undefined ? { sceneNumber: display.sceneNumber } : {}) } : {}),
        // Older drafts remain readable history; only a newer proposal asks for another review.
        status: planningKeyStatus({ jobs: keyJobs, current, stale: staleness.stale,
          drafts: drafts.filter(draft => !current || draft.version > current.version).length,
          freshDraft: staleness.stale && drafts.some(draft => !!current && draft.version > current.version && !planningArtifactStaleness(draft, accepted).stale),
          missingInputs: inputs.missing,
          inputsError: pass.stage.startsWith("film-") && inputs.error !== null }),
        acceptedId: current?.id ?? null,
        acceptedVersion: current?.version ?? null,
        acceptedOrigin: current?.origin ?? null,
        draftIds: drafts.map((d) => d.id),
        locked: current?.locked ?? false,
        stale: staleness.stale,
        staleReasons: staleness.reasons,
        staleSummary: staleness.reasons.map(describePlanningStaleReason),
        findingCounts: {
          accepted: current ? current.findings.length : 0,
          drafts: drafts.reduce((sum, d) => sum + d.findings.length, 0),
        },
        missingInputs: inputs.missing,
        missingSummary: inputs.missing ? describeMissingPlanningInputs(inputs.missing, { ...await filmPlaceReadingWords(project, inputs.missing), ...await filmPlaceInventoryWords(project, inputs.missing, key) }) : null,
        inputsError: inputs.error,
        /* A picture whose reading or listing failed: starting the step reads or lists it again, so the step offers that press. */
        missingRetry: inputs.missing ? (await filmPlaceReadingFailed(project, inputs.missing)) || (await filmPlaceInventoryFailed(project, inputs.missing, key)) : false,
        /* A keyed stage's key its upstream no longer names (a place dropped from the look): history, not a pass to run. */
        orphaned: expected ? !expected.keys.includes(key) : false,
        chosen: pass.choose && current ? pass.choose.chosen(current.content) : null,
        /*
         * WHY IT IS OUT OF DATE, FOR THE ARTIST'S UPDATE (2026-11-16): "library" when only a swap or removal in Your
         * world (or the look carried forward past it) moved it, and then whether Update carries the accepted version
         * forward keeping the artist's choices or runs the Director on just this key.
         */
        ...(staleness.stale ? libraryUpdate(pass.stage, staleness.reasons, accepted) : {}),
        ...carriedDraft(current, drafts),
        /*
         * A press kept until its pictures are read (wave 2 corr-9): the card says it waits and starts by itself, but only
         * while one of its pictures is actually still being listed or read (fix round part 2, finding 1). A kept row whose
         * pictures landed or failed is the reader's to settle; until it does, the card offers its presses as usual.
         */
        ...((waiting) => waiting && keptRunPending(waiting) ? { waitingRun: { for: waiting.waitingFor, requestedAt: waiting.requestedAt, words: waiting.words, placeNames: waiting.placeNames,
          what: deferredRunWhat(waiting) } } : {})(waitingPlanningRun(projectId, pass.stage, key)),
        jobs: keyJobs.map((job) => withLink(job, artifactsById)),
      });
    }
    if (pass.describeKey) rows.sort((a,b) => (a.sceneNumber ?? Infinity) - (b.sceneNumber ?? Infinity) || comparePlanningKeys(a.key,b.key));
    stages.push({
      stage: pass.stage,
      ...(pass.appliesTo ? { applicable } : {}),
      kind: pass.kind,
      passVersion: pass.passVersion,
      schemaVersion: pass.schemaVersion,
      order: pass.order ?? null,
      keyed: !!pass.keys,
      choosable: !!pass.choose,
      /* Accepting writes onto the board (the style, a section's shots): the card offers to write it again. */
      projects: !!pass.project,
      keysError: expected?.error ?? null,
      keys: rows,
    });
  }
  return { body: { projectId, stages } };
}

function libraryUpdate(stage: string, reasons: readonly PlanningStaleReason[], current: ReadonlyMap<string, string>) {
  if (!stage.startsWith("film-") || !filmLibraryCausedStaleness(reasons, current)) return { staleCause: "other" as const };
  return { staleCause: "library" as const, update: filmLibraryOnlyStaleness(stage, reasons, current) ? "carry-forward" as const : "pass" as const };
}

/** The newest draft carried forward from the accepted version by Update (`libraryCarryForward`): what it changed and, on the look, the letter to accept it with. */
function carriedDraft(current: PlanningArtifact | null, drafts: readonly PlanningArtifact[]) {
  const draft = drafts.filter((row) => (!current || row.version > current.version) && row.metrics.libraryCarryForward).sort((a, b) => b.version - a.version)[0];
  if (!draft) return {};
  const record = draft.metrics.libraryCarryForward as { fromVersion?: unknown; diff?: unknown };
  return { carriedForward: { draftId: draft.id, version: draft.version, fromVersion: typeof record.fromVersion === "number" ? record.fromVersion : null,
    choice: typeof draft.metrics.carriedChoice === "string" ? draft.metrics.carriedChoice : null,
    diff: Array.isArray(record.diff) ? record.diff.filter((line): line is string => typeof line === "string") : [] } };
}

/** Every version of one stage's (kind, key), newest first, with findings, metrics and staleness. */
export async function readPlanningStage(projectId: string, stage: string, key: string) {
  const project = await requireProject(projectId);
  const pass = requireStage(stage);
  const checkedKey = keyField(key, false);
  const accepted = await currentPlanningInputShas(project);
  const artifacts = listPlanningArtifactVersions(projectId, pass.kind, checkedKey);
  const versions = artifacts.map((a) => withStaleness(a, accepted));
  const artifactsById = new Map(artifacts.map((artifact) => [artifact.id, artifact]));
  const jobs: JobView[] = listPlanningJobs(projectId, { stage, key: checkedKey, limit: 50 }).map((job) => withLink(job, artifactsById));
  return { body: { projectId, stage, kind: pass.kind, key: checkedKey, versions, jobs } };
}

/* ----------------------------------------------------------------- writes */

/**
 * Queue one pass: 202 with the planning job id. Refused while an upstream
 * input has nothing accepted (a plan is never written from a missing
 * upstream), while the accepted version is locked (the pass's draft could
 * never replace it), and while the same (stage, key) is already queued or
 * running. `note` is frozen request guidance, hashed with this stage/key and
 * recorded in the pass's inputs and actual model prompt. It grants no approval.
 *
 * `baseArtifactId` names the recorded version this pass REVISES (a correction's
 * base, `planningBaseInput`): this project's own draft or accepted version of
 * this stage's kind and key. It is frozen on the job, recorded as an input with
 * its content sha, and put in front of the planner whole (or, on a paged
 * stage, each page's own part), under the pass's `revisionPassVersion`. Without
 * one, the pass, its inputs and its prompt are exactly what they were.
 */
/**
 * WHAT A RUN WAITS FOR, WHEN IT WAITS ONLY FOR ITS PICTURES (wave 2 corr-9): every missing input a listing still being
 * made for the picture this run binds, or a reading still being made for each place (queued or being read; not empty,
 * not unreadable). A picture whose listing or reading failed before the press has just been asked for again, so it is
 * on its way too, and the press is kept (fix round part 2, finding 2); if that retry fails, the reader drops the press
 * with why. Null otherwise, when the run is refused in words that promise nothing.
 */
async function pictureWait(project: Project, stage: string, key: string, missing: readonly string[], base: PlanningArtifact | null):
  Promise<{ readonly for: "listing" | "readings"; readonly keyShas: string[]; readonly placeIds: string[]; readonly placeNames: string[] } | null> {
  if (stage === "film-design-place" && missing.every(isFilmPlaceInventoryRef)) {
    const states = await filmPlaceInventoryStates(project, [key], base ?? null);
    const rows = missing.map((ref) => states.find((state) => state.keySha === filmPlaceInventoryKeySha(ref)));
    if (!rows.length || rows.some((row) => row?.state !== "listing")) return null;
    return { for: "listing", keyShas: rows.map((row) => row!.keySha), placeIds: [...new Set(rows.map((row) => row!.placeId))], placeNames: [...new Set(rows.map((row) => row!.name))] };
  }
  if (stage === "film-blocking" && missing.every(isFilmPlaceReadingRef)) {
    const states = await filmPlaceReadingStates(project, missing.flatMap((ref) => filmPlaceReadingPlaceId(ref) ?? []));
    const rows = missing.map((ref) => states.find((state) => state.placeId === filmPlaceReadingPlaceId(ref)));
    const reading = rows.flatMap((row) => row?.state === "reading" ? [row] : []);
    if (!rows.length || reading.length !== rows.length) return null;
    return { for: "readings", keyShas: reading.map((row) => row.want.keySha), placeIds: reading.map((row) => row.placeId), placeNames: reading.map((row) => row.name) };
  }
  return null;
}
/**
 * A resumed press that no longer stands is refused here, synchronously, and said in the activity log when this settled it
 * as dropped (an accept that dropped it first has already said so). Nothing is queued or kept.
 */
function keptPressStands(projectId: string, stage: string, kind: string, key: string, resume: PlanningDeferredRunResume): void {
  const refused = deferredRunStillStands(projectId, stage, key, resume.requestedAt, () => listPlanningArtifactVersions(projectId, kind, key), new Date().toISOString());
  if (!refused) return;
  if (refused.settled && refused.run) void logActivity(projectId, "planning", `Your earlier ${deferredRunWords(refused.run, planningStageName)} press was not started: ${refused.reason}.`);
  throw new PlanningError(`The ${refused.run ? deferredRunWhat(refused.run) : "press"} you asked for was not started: ${refused.reason}. Nothing was queued.`, 409);
}
/** Whether a kept run still waits on a picture being listed or read: one of its requests is still queued. */
function keptRunPending(run: { readonly waitingFor: "listing" | "readings"; readonly keyShas: readonly string[] }): boolean {
  return run.keyShas.some((keySha) => (run.waitingFor === "listing" ? filmPlaceInventoryRequest(keySha) : filmPlaceReadingRequest(keySha))?.status === "queued");
}

/** A run kept until its pictures are read (wave 2 corr-9): what it waits for, in the listing's or the reading's own words. */
export interface PlanningRunWaiting {
  readonly for: "listing" | "readings";
  readonly placeId: string | null;
  readonly placeName: string | null;
  readonly placeNames: readonly string[];
  readonly words: string;
}
/** A queued pass (`planningJobId`), or a run kept until its pictures are read (`planningJobId: null` and `waiting`). */
export interface PlanningRunQueued { readonly status: 202; readonly body: { readonly planningJobId: string | null; readonly waiting?: PlanningRunWaiting } }
/**
 * `resume`: the kept row this run starts (the reader's resume of a press kept for its pictures), by its identity. Right
 * before the owner creates the pass, or keeps the press again, it checks with no await between that the row still waits
 * under that identity and still stands (`deferredRunStillStands`), so an accept that landed meanwhile refuses it (fix
 * round 3, part 2 B); a press kept again keeps its identity, so the reconciliation can tell it from a new one (part 2 F).
 */
export async function queuePlanningRun(projectId: string, stage: string, rawBody: unknown, sourceExpected?: { readonly projectSourceSha: string }, resume?: PlanningDeferredRunResume): Promise<PlanningRunQueued> {
  const project = await requireProject(projectId);
  if (sourceExpected && directorStorySourceSha(project) !== sourceExpected.projectSourceSha) throw new PlanningError("The approved story source changed before planning admission. Read the current source before continuing.",409);
  const pass = requireStage(stage);
  if (!planningPassApplies(pass, project)) throw new PlanningError(`${stage} does not apply to this piece's current source. Its earlier versions remain readable.`, 409);
  const body = rawBody === undefined ? {} : bodyObject(rawBody);
  const key = keyField(body.key, false);
  if (body.fresh !== undefined && typeof body.fresh !== "boolean") throw new PlanningError("fresh must be true or false.", 400);
  /* A new take: the pass runs even when a version already answers these exact inputs (see `createPlanningJob`). */
  const fresh = body.fresh === true;
  let note: string | null;
  try { note = normalizePlanningNote(body.note); }
  catch (error) { throw new PlanningError(refusalText(error, "The note could not be read.", "Reading a planning note failed"), 400); }
  if (body.baseArtifactId !== undefined && (typeof body.baseArtifactId !== "string" || !body.baseArtifactId.trim() || body.baseArtifactId.length > MAX_KEY_CHARS)) {
    throw new PlanningError("baseArtifactId must name the recorded version being revised.", 400);
  }
  if (body.baseArtifactId !== undefined && !pass.revisionPassVersion) throw new PlanningError(`${stage} cannot revise a recorded version; run it without baseArtifactId.`, 400);

  const expected = await expectedKeys(pass, project);
  if (expected && !expected.keys.includes(key)) {
    throw new PlanningError(
      expected.keys.length
        ? `${stage} has no key ${JSON.stringify(key)} now; its upstream names ${expected.keys.map((k) => JSON.stringify(k)).join(", ")}.`
        : `${stage} has nothing to run for yet${expected.error ? `: ${expected.error}` : "; accept its upstream first"}.`,
      409,
    );
  }
  const current = currentAcceptedPlanningArtifact(projectId, pass.kind, key);
  if (current?.locked) {
    throw new PlanningError(
      `${scopeLabel(pass.kind, key)} version ${current.version} is locked. Unlock it before running this pass again.`,
      409,
    );
  }
  /* The version being revised: this project's, this stage's kind and key, as recorded, and still a draft or the accepted one. */
  const base = typeof body.baseArtifactId === "string" ? planningRevisionBase(projectId, pass.kind, key, body.baseArtifactId) : null;
  if (base && base.status !== "draft" && base.status !== "accepted") {
    throw new PlanningError(`${scopeLabel(pass.kind, key)} version ${base.version} was ${base.status}; revise a current version instead.`, 409);
  }
  /*
   * A BLOCKING STARTS FROM ITS PLACES' PICTURES, READ (film-blocking@2). Asking for it asks for each place's reading that
   * is not there yet, and once more for one that failed; the reader reads it in the background under the shared
   * reservation, and the blocking waits for it as a missing input, never from inside a planning pass.
   */
  if (stage === "film-blocking") await requestFilmPlaceReadings(project, filmUnitPlaceIds(project, key), { again: true });
  /*
   * A PLACE BOUND TO A LIBRARY PICTURE CHOOSES ITS FURNITURE FROM WHAT THAT PICTURE SHOWS (film-design-place@7). Asking
   * for the design asks for the listing of the picture this run binds (the one the version it revises keeps), and once
   * more for one that failed; the reader lists it in the background, and the design waits for it as a missing input.
   */
  if (stage === "film-design-place") await requestFilmPlaceInventories(project, [key], { again: true, base });
  const declared = await pass.inputs(project, key, base);
  const missing = Object.entries(declared).filter(([, sha]) => !sha).map(([ref]) => ref);
  if (missing.length) {
    const words = describeMissingPlanningInputs(missing, { ...await filmPlaceReadingWords(project, missing), ...await filmPlaceInventoryWords(project, missing, key, base) });
    /*
     * A RUN THAT WAITS ONLY FOR ITS PICTURES IS KEPT, NOT REFUSED (wave 2 corr-9). When every missing input is a listing
     * or a reading still to come (queued or being read), the exact run is kept for that stage and key, and the reader
     * starts it through this owner once its picture lands. An empty or unreadable picture refuses, promising nothing.
     */
    const waiting = await pictureWait(project, stage, key, missing, base);
    if (waiting) {
      /* A resumed press is kept again only while it still stands, checked with no await before the keep (part 2 B). */
      if (resume) {
        keptPressStands(projectId, stage, pass.kind, key, resume);
        deferPlanningRun({ projectId, stage, key, note, fresh, baseArtifactId: base?.id ?? null, waitingFor: waiting.for, keyShas: waiting.keyShas,
          placeNames: waiting.placeNames, words, requestedAt: resume.requestedAt });
        return { status: 202, body: { planningJobId: null, waiting: { for: waiting.for, placeId: waiting.placeIds[0] ?? null, placeName: waiting.placeNames[0] ?? null, placeNames: waiting.placeNames, words } } };
      }
      deferPlanningRun({ projectId, stage, key, note, fresh, baseArtifactId: base?.id ?? null, waitingFor: waiting.for, keyShas: waiting.keyShas,
        placeNames: waiting.placeNames, words, requestedAt: new Date().toISOString() });
      /* In the artist's words: the stage by its name and the places by theirs (fix round part 2, finding 10). */
      const places = waiting.placeNames.length <= 1 ? waiting.placeNames.join("") : `${waiting.placeNames.slice(0, -1).join(", ")} and ${waiting.placeNames.at(-1)}`;
      void logActivity(projectId, "planning", `Your ${planningStageName(stage)} press${places ? ` for ${places}` : ""}${base ? `, revising version ${base.version},` : ""} is kept until its pictures are read: ${words}`);
      return { status: 202, body: { planningJobId: null, waiting: { for: waiting.for, placeId: waiting.placeIds[0] ?? null, placeName: waiting.placeNames[0] ?? null, placeNames: waiting.placeNames, words } } };
    }
    /* Refused: nothing was queued or kept, so nothing is promised to start (fix round part 2, finding 2). */
    const ends = /[.…]$/.test(words) ? "" : ".";
    throw new PlanningError(missing.every(isFilmPlaceReadingRef) || missing.every(isFilmPlaceInventoryRef) ? `${words}${ends} Nothing was queued.` : `Accept the upstream first: ${words}.`, 409);
  }
  if (stage === "film-design-presence") {
    const open = filmPresenceOpenNeedRefusal(project);
    if (open) throw new PlanningError(open, 409);
  }
  if (stage.startsWith("film-")) {
    try { await currentFilmStageContext(project, key, stage, async () => declared); }
    catch (error) { throw new PlanningError(refusalText(error, "This Film stage's inputs could not be checked.", "Checking a Film stage's inputs failed"), 409); }
  }
  const inputsSha = planningInputsSha(planningInputsWithBase(planningInputsWithGuidance(Object.fromEntries(Object.entries(declared) as [string, string][]), stage, key, note), base));
  // Input resolution may await library/source owners. Recheck the approved
  // story immediately before synchronous admission, after those awaits.
  if (sourceExpected && directorStorySourceSha(await requireProject(projectId)) !== sourceExpected.projectSourceSha) throw new PlanningError("The approved story source changed before planning admission. Read the current source before continuing.",409);
  /* A resumed press still stands, checked with no await between this and the create (part 2 B). */
  if (resume) keptPressStands(projectId, stage, pass.kind, key, resume);
  let job: PlanningJob;
  try {
    job = createPlanningJob({ projectId, stage, key, inputsSha, passVersion: base ? pass.revisionPassVersion! : pass.passVersion, fresh, note, ...(base ? { baseArtifactId: base.id } : {}) });
  } catch (error) {
    // "Already queued or running" still wakes the runner: pressing run on a
    // job that looks stuck must never be the one action that cannot move it.
    ensurePlanningRunner();
    throw error;
  }
  /* A press kept for this stage and key is answered by this pass: it never starts a second one (wave 2 corr-9). */
  const kept = waitingPlanningRun(projectId, stage, key);
  if (kept) settleDeferredPlanningRun(kept, { status: "started", planningJobId: job.id }, new Date().toISOString());
  void logActivity(
    projectId,
    "planning",
    `Planning pass queued · ${stage}${key ? ` · ${key}` : ""}${fresh ? " · a new take" : ""}${base ? ` · revising v${base.version}` : ""}${note ? ` · note: ${note}` : ""}`,
  );
  ensurePlanningRunner();
  return { status: 202, body: { planningJobId: job.id } };
}

/* --------------------------------------------------------------- run them all */

/**
 * THE STAGES WHOSE KEYS ARE PLANNED APART FROM EACH OTHER, so their passes may all be queued at once (2026-12-04, #230 item
 * 5). No pass of one reads another key's answer; they still run one after another in the one planning runner. `after` is an
 * upstream such a pass reads without recording it: a place's words may not carry the accepted cast's names (`thingNames`),
 * so places are not queued together until the cast is accepted and current.
 */
export const PLANNING_RUN_ALL_STAGES: Readonly<Record<string, { readonly after?: { readonly kind: string; readonly words: string } }>> = Object.freeze({
  "film-design-place": { after: { kind: FILM_ARTIFACT_KINDS.presence, words: "the cast is not accepted yet" } },
  "film-blocking": {},
  "film-shots": {},
});
export interface PlanningRunAllRow { readonly key: string; readonly label: string }
export interface PlanningRunAllResult {
  /** Queued by this press, in the order they run. */
  readonly queued: readonly (PlanningRunAllRow & { readonly planningJobId: string })[];
  /** Kept until its picture is read; it starts by itself. */
  readonly kept: readonly (PlanningRunAllRow & { readonly words: string })[];
  /** Not queued, and what it waits on, in the artist's words. */
  readonly waiting: readonly (PlanningRunAllRow & { readonly words: string })[];
  /** Left alone: already queued or running, waiting for the artist's review, accepted, or the artist's own to refresh. */
  readonly active: readonly PlanningRunAllRow[];
  readonly review: readonly PlanningRunAllRow[];
  readonly accepted: readonly PlanningRunAllRow[];
}
/**
 * "RUN ALL PLACES", "RUN ALL SCENES": ONE PRESS FOR A STAGE'S REMAINING PASSES (2026-12-04, #230). Each key nothing answers
 * yet is queued through `queuePlanningRun`, so every admission rule is that owner's: an upstream not accepted, a picture
 * not read, a locked version or a pass already in flight queues nothing, and its reason is returned. Nothing is accepted,
 * and an accepted version (out of date or not), a draft waiting for review and a pass at work are never run again here.
 */
export async function queuePlanningStageRemaining(projectId: string, stage: string): Promise<{ readonly status: 202 | 200; readonly body: PlanningRunAllResult }> {
  const project = await requireProject(projectId), pass = requireStage(stage), rule = PLANNING_RUN_ALL_STAGES[stage];
  if (!rule || !pass.keys) throw new PlanningError(`${planningStageName(stage)} is not planned in separate parts; run it on its own.`, 400);
  if (!planningPassApplies(pass, project)) throw new PlanningError(`${stage} does not apply to this piece's current source. Its earlier versions remain readable.`, 409);
  const expected = await expectedKeys(pass, project);
  if (!expected?.keys.length) throw new PlanningError(`${planningStageName(stage)} has nothing to run for yet${expected?.error ? `: ${expected.error}` : "; accept its upstream first"}.`, 409);
  const accepted = await currentPlanningInputShas(project), places = acceptedFilmPitch(project)?.places ?? [];
  const before = rule.after ? currentAcceptedPlanningArtifact(projectId, rule.after.kind, "") : null;
  const held = rule.after && (!before || planningArtifactStaleness(before, accepted).stale) ? rule.after.words : null;
  const result = { queued: [] as PlanningRunAllResult["queued"][number][], kept: [] as PlanningRunAllResult["kept"][number][], waiting: [] as PlanningRunAllResult["waiting"][number][],
    active: [] as PlanningRunAllRow[], review: [] as PlanningRunAllRow[], accepted: [] as PlanningRunAllRow[] };
  for (const key of expected.keys) {
    const row = { key, label: pass.describeKey?.(project, key)?.label ?? places.find((place) => place.id === key)?.name ?? key };
    const kept = waitingPlanningRun(projectId, stage, key);
    /* Read at this key's turn, not once for all: an earlier press or the runner may have moved it meanwhile. */
    if (activePlanningJob(projectId, stage, key) || kept && keptRunPending(kept)) { result.active.push(row); continue; }
    const versions = listPlanningArtifactVersions(projectId, pass.kind, key);
    if (versions.some((version) => version.status === "accepted")) { result.accepted.push(row); continue; }
    if (versions.some((version) => version.status === "draft" && !planningArtifactStaleness(version, accepted).stale)) { result.review.push(row); continue; }
    if (held) { result.waiting.push({ ...row, words: held }); continue; }
    try {
      const { body } = await queuePlanningRun(projectId, stage, { key });
      if (body.planningJobId) result.queued.push({ ...row, planningJobId: body.planningJobId });
      else result.kept.push({ ...row, words: body.waiting?.words ?? "its pictures are being read first" });
    } catch (error) {
      if (!(error instanceof PlanningError)) throw error;
      /* Two presses at once: the other one queued it first, and the one admission refused this one. */
      if (activePlanningJob(projectId, stage, key)) result.active.push(row);
      else result.waiting.push({ ...row, words: error.message.replace(/^Accept the upstream first: /, "").replace(/ Nothing was queued\.$/, "").replace(/\.$/, "") });
    }
  }
  return { status: result.queued.length || result.kept.length ? 202 : 200, body: result };
}
/** The run route's one door: one pass, or with `{ all: true }` every pass of the stage that nothing answers yet. */
export async function postPlanningRun(projectId: string, stage: string, rawBody: unknown) {
  const body = rawBody === undefined ? {} : bodyObject(rawBody);
  if (body.all === undefined) return queuePlanningRun(projectId, stage, rawBody);
  if (body.all !== true || Object.keys(body).length > 1) throw new PlanningError("all must be true and sent on its own: a key, a note or a base belongs to one pass.", 400);
  return queuePlanningStageRemaining(projectId, stage);
}

/** The ids an accept confirms (board panels a person wrote that a projection may replace); absent is none. */
function confirmField(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > 256 || value.some((entry) => typeof entry !== "string" || !entry.trim() || entry.length > MAX_KEY_CHARS)) {
    throw new PlanningError("confirm must be a list of ids.", 400);
  }
  return [...new Set(value as string[])];
}

async function runProjection(pass: RegisteredPlanningPass, projectId: string, artifact: PlanningArtifact, confirm: readonly string[] = []) {
  if (!pass.project) return { status: "none" as const };
  try {
    const result = (await pass.project({ stage: pass.stage, projectId, artifact, confirm })) as { readonly writes?: unknown } | undefined;
    /* What it wrote, in plain words (wave 2 PT5): the Director's accept reply says it; the Advanced card ignores it. */
    return { status: "done" as const, writes: result && Array.isArray(result.writes) ? result.writes.filter((line): line is string => typeof line === "string" && !!line.trim()) : [] };
  } catch (error) {
    // The acceptance is committed and stands; the projection failing is said
    // out loud rather than rolled into a 500 that reads as "not accepted".
    return { status: "failed" as const, ...planningProjectionRefusal(error) };
  }
}
/**
 * A refused projection, as the artist reads it (wave 2 PT5; fix round part 2, finding 7): a projection's own refusal in
 * its own words, never an internal failure's text, and never a raw record ("film.design.place:hall: no-record", an id),
 * which stays in the log. `error` keeps the raw message for the record.
 */
export function planningProjectionRefusal(error: unknown): { readonly error: string; readonly refusal: string } {
  const message = error instanceof Error ? error.message : String(error);
  const raw = /\b[a-z]+(?:\.[a-z-]+)+:[\w-]+|\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-|:\s*[a-z]+(?:-[a-z]+)+\.?$/.test(message);
  if (raw) telemetryDeadLetter("planning.projection-refusal", error);
  const refusal = raw ? "The board write could not be completed."
    : isInternalFailure(error) ? refusalText(error, "The board write could not be completed.", "Writing an accepted planning version onto the board failed") : message;
  return { error: message, refusal };
}

/**
 * The artist's own version of a stage's content. Validated by the stage's
 * schema hook, recorded as an `artist-edit` version with the upstream inputs
 * it was written against. Existing callers explicitly save an accepted,
 * locked edit; Film Pitches may instead request a versioned draft.
 */
async function preparePlanningArtistEdit(projectId: string, stage: string, rawBody: unknown) {
  const project = await requireProject(projectId);
  const pass = requireStage(stage);
  if (!planningPassApplies(pass, project)) throw new PlanningError("This stage belongs to an earlier source mode. Its recorded history remains readable.", 409);
  const body = bodyObject(rawBody);
  if (body.mode !== undefined && body.mode !== "draft") throw new PlanningError("The edit mode must be draft when supplied.", 400);
  const draftOnly = body.mode === "draft";
  if (draftOnly && stage !== "film-look" && stage !== "film-design-place" && stage !== "film-design-presence") throw new PlanningError("Draft-only artist edits are supported for Film Pitches, the Film cast and Film places.", 400);
  const key = keyField(body.key, true);
  const confirm = confirmField(body.confirm);
  const baseArtifact = typeof body.baseArtifactId === "string" ? getPlanningArtifact(body.baseArtifactId) : null;
  if (body.baseArtifactId !== undefined && (!baseArtifact || baseArtifact.projectId !== projectId || baseArtifact.kind !== pass.kind || baseArtifact.key !== key)) throw new PlanningError("The exact edit base does not belong to this stage and key.", 422);
  if (draftOnly && (!baseArtifact || baseArtifact.status !== "draft")) throw new PlanningError("A draft edit needs the exact current unaccepted Film version.", 422);
  if (!("content" in body) || body.content === undefined) throw new PlanningError("content is required.", 400);
  let editInputs: Readonly<Record<string,string>> | undefined;
  let content;
  try {
    content = planningJsonValue(body.content, "content");
  } catch (error) {
    throw new PlanningError(refusalText(error, "content is not JSON.", "Reading a planning edit's content failed"), 400);
  }
  if (planningCanonicalJson(content).length > MAX_CONTENT_CHARS) {
    throw new PlanningError(`content is larger than ${MAX_CONTENT_CHARS} characters.`, 413);
  }
  const invalid = pass.validate?.(content) ?? null;
  if (invalid) throw new PlanningError(invalid, 422);
  /* What code derives from the artist's words is derived again from the edit, or the edit is refused saying why. */
  if (pass.artistEdit) {
    const squared = await pass.artistEdit({ projectId, project, key, content, artifact: baseArtifact });
    if ("error" in squared) throw new PlanningError(squared.error, 422);
    content = squared.content;
    editInputs = squared.inputs;
    const still = pass.validate?.(content) ?? null;
    if (still) throw new PlanningError(still, 422);
  }
  if (draftOnly && pass.choose && pass.choose.chosen(content) !== null) throw new PlanningError("A draft Film Pitch edit must keep chosen null; acceptance is a separate artist decision.", 422);
  if (!draftOnly && pass.choose && !pass.choose.chosen(content)) {
    throw new PlanningError(
      `An edited ${pass.kind} must name its choice (one of ${pass.choose.options(content).join(", ") || "its options"}); the passes after it read the chosen one.`,
      422,
    );
  }
  let locationSelection: FilmLocationSelection | null = null;
  if (stage === "film-design-place") {
    const place = parseFilmPlaceV1(content);
    if (!place.ok) throw new PlanningError(place.error, 422);
    if (body.locationSelection !== undefined) {
      if (!place.value.locationId || !baseArtifact) throw new PlanningError("A Canvas selection needs the exact place draft and locationId.", 422);
      const withoutLocation = (value: JsonValue) => {
        const { locationId: _locationId, ...rest } = value as { [key: string]: JsonValue };
        return rest;
      };
      if (planningSha(withoutLocation(content)) !== planningSha(withoutLocation(baseArtifact.content))) {
        throw new PlanningError("Selecting a Canvas location changes only locationId. Save any creative wording as a separate draft edit.", 422);
      }
    }
    if (place.value.locationId) {
      try { locationSelection = await verifyFilmLocationSelection(project, place.value.locationId, body.locationSelection !== undefined ? body.locationSelection : baseArtifact?.metrics.locationSelection); }
      catch (error) { throw new PlanningError(refusalText(error, "The Canvas location selection could not be verified.", "Verifying a Film place's location selection failed"), 409); }
    } else if (body.locationSelection !== undefined) throw new PlanningError("A Canvas selection requires locationId.", 422);
  } else if (body.locationSelection !== undefined) throw new PlanningError("Canvas location selection belongs to a Film place draft.", 400);
  const decidingArtifact = locationSelection && baseArtifact ? { ...baseArtifact, metrics: { ...baseArtifact.metrics, locationSelection: planningJsonValue(locationSelection) } } : baseArtifact;
  const refused = pass.guard ? await pass.guard({ projectId, project, key, content, artifact: decidingArtifact }) : null;
  if (refused) throw new PlanningError(refused, 422);

  return { project, pass, body, key, confirm, baseArtifact, content, editInputs, draftOnly, locationSelection };
}

/** Append a checked proposal. This path has no acceptance or projection call. */
async function saveFilmDraftEdit(prepared: Awaited<ReturnType<typeof preparePlanningArtistEdit>>) {
  const { project, pass, key, content, baseArtifact, locationSelection } = prepared;
  if (!baseArtifact) throw new PlanningError("The exact Film edit base is required.", 422);
  /*
   * A place edit is held to what a decision on a place is held to (film-design-place@7): the listing of a picture is
   * what a Director pass chose furniture from, recorded by that pass, never something the artist's own words wait for;
   * the edit keeps the listing its base recorded, and its bound picture's listing checks it (PLACE-PICTURE-FURNITURE).
   */
  const inputsOf = pass.stage === "film-design-place" ? filmPlaceDecisionInputs : async (project: Project, key: string) => pass.inputs(project, key);
  const context = await currentFilmStageContext(project, key, pass.stage, inputsOf, baseArtifact);
  // Reuse the stage's validators, but never persist their normalized value:
  // this edit records the artist's submitted JSON exactly.
  const findings = await (async () => {
    if (pass.stage === "film-look") {
      const parsed = parseFilmLookV1(content);
      if (!parsed.ok) throw new PlanningError(parsed.error, 422);
      return filmLookStageDefinition.check(parsed.value, await filmLookStageDefinition.gather(context)).findings;
    }
    /* THE CAST IN THE ARTIST'S OWN WORDS, AS A DRAFT (owner, 2026-11-17: "i keep trying to fix with director thrid try not
       working"). A correction reruns the whole pass, and three runs traded one flagged phrase for another. The artist's
       wording is checked by the cast's own checks and recorded as the next draft; accepting it stays a separate press. */
    if (pass.stage === "film-design-presence") {
      const parsed = parseFilmPresenceProposal(content);
      if (!parsed.ok) throw new PlanningError(parsed.error, 422);
      return filmPresenceStage.check(parsed.value, await filmPresenceStage.gather(context)).findings;
    }
    const material = await filmPlaceStage.gather(context);
    const parsed = parseFilmPlaceProposal(content, material.pitch, key, material.style!);
    if (!parsed.ok) throw new PlanningError(parsed.error, 422);
    /* The library place this edit binds, so the check reads the picture's own words (PLACE-PICTURE-TIME) and what the
       picture shows, when it has been listed (PLACE-PICTURE-FURNITURE). */
    const link = parsed.value.locationId ? await filmPlaceLibraryLink(project, parsed.value.locationId) : null;
    const bound = link?.place ?? null, boundNames = filmPlaceInventoryNamesForPicture(link?.selection.image?.sha256)?.map((row) => row.name) ?? null;
    return filmPlaceStage.check(parsed.value, { ...material, bound, boundNames, boundViewSettings: link?.viewSettings ?? null }).findings;
  })();
  /*
   * A Canvas selection changes only locationId (`preparePlanningArtistEdit`), so it cannot also change the furniture its
   * new picture does not show: that block is recorded on the draft, where a Fix (which keeps the chosen picture and
   * chooses from its listing) or the artist's next edit answers it, and acceptance still stands behind it. Any other
   * block refuses the edit, as before.
   */
  const selecting = prepared.body.locationSelection !== undefined;
  const blocks = findings.filter((finding) => finding.severity === "block" && !(selecting && finding.code === "PLACE-PICTURE-FURNITURE"));
  if (blocks.length) throw new PlanningError(blocks.map((finding) => finding.message).join(" "), 422);

  const freshProject = await requireProject(project.id);
  const checked = await currentFilmStageContext(freshProject, key, pass.stage, inputsOf, baseArtifact);
  if (locationSelection) {
    try { await verifyFilmLocationSelection(freshProject, locationSelection.locationId, locationSelection); }
    catch (error) { throw new PlanningError(refusalText(error, "The Canvas location selection could not be verified.", "Verifying a Film place's location selection failed"), 409); }
  }
  const current = await currentPlanningInputShas(freshProject);
  // Keep original request-guidance provenance as well as the current accepted
  // stage inputs. A manual edit has no invented model, job or Room Pass.
  const inputs = { ...baseArtifact.inputs, ...checked.inputs };
  const artifact = planningTransaction(() => {
    // The accepted leaves are SQLite-owned and fenced by this transaction.
    // Source/library reads above use their existing owners and staleness rules.
    const now = new Map(current);
    /* The look's parts (`planningLookPartsKey`) are read from content by sha and stay; every accepted leaf is read again. */
    for (const ref of now.keys()) if (!ref.startsWith("source.") && !ref.startsWith("\u0001")) now.delete(ref);
    for (const [ref, sha] of acceptedPlanningContentShas(project.id)) now.set(ref, sha);
    for (const [ref, sha] of filmPlanningSourceShas(freshProject)) now.set(ref, sha);
    const exact = getPlanningArtifact(baseArtifact.id);
    const head = listPlanningArtifactVersions(project.id, pass.kind, key).find((row) => row.status === "draft" || row.status === "accepted");
    if (!exact || exact.status !== "draft" || head?.id !== exact.id || exact.contentSha !== baseArtifact.contentSha
      || planningSha(exact.content) !== baseArtifact.contentSha || planningArtifactStaleness(exact, now).stale
      || Object.entries(inputs).some(([ref, sha]) => now.get(ref) !== sha)) {
      throw new PlanningError("The Film edit base or its source inputs changed. Reopen the current draft before saving.", 409);
    }
    return insertPlanningArtifactInTransaction({
      projectId: project.id, kind: pass.kind, key, schemaVersion: pass.schemaVersion,
      passVersion: "artist-edit", origin: "artist-edit", locked: false, inputs, content, findings,
      metrics: { editMode: "draft", editedFrom: exact.id, editedFromContentSha: exact.contentSha, editedFromVersion: exact.version,
        ...(locationSelection ? { locationSelection: planningJsonValue(locationSelection) } : {}),
        ...(pass.stage === "film-look" ? { conceptProofScope: "Concept references only; these photographs do not establish wardrobe, character identity, location geography or door continuity. Later production stages require their own qualification." } : {}) },
    }, "draft");
  });
  void logActivity(project.id, "planning", `Artist draft edit · ${pass.stage} · v${artifact.version}, awaiting review`);
  return { body: { artifact, projection: { status: "none" as const } } };
}

/**
 * Pure recomposition against the exact current edit base. No artifact, board, media, job or decision is written.
 * (The Film scene timing's plan draft has its own preview, `previewFilmPlanDraft`; the route sends a `structure` there.)
 */
export async function previewPlanningArtistEdit(projectId: string, stage: string, rawBody: unknown) {
  if (stage !== "film-shots") throw new PlanningError("Only Film shot edits and Film plan drafts have a recorded preview.", 404);
  const prepared = await preparePlanningArtistEdit(projectId, stage, rawBody);
  if (!prepared.baseArtifact) throw new PlanningError("The exact Film edit base is required.", 422);
  return { body: { baseArtifactId: prepared.baseArtifact.id, key: prepared.key, content: prepared.content } };
}

export async function savePlanningArtistEdit(projectId: string, stage: string, rawBody: unknown, commit?: PlanningArtistVersionCommit) {
  if (filmPlanDraftBody(rawBody)) throw new PlanningError("A plan draft is accepted through the Film scene timing's own plan-draft accept.", 400);
  if (commit) {
    if (stage !== "film-shots") throw new PlanningError("This source-bound conversational edit is limited to Film Shots.", 400);
    const raw = bodyObject(rawBody), key = keyField(raw.key, true);
    if (raw.mode !== undefined || raw.baseArtifactId !== commit.expectedBase.id) throw new PlanningError("The reviewed Film edit base or accepted-edit mode differs from its recorded approval.", 400);
    const owned = readPlanningArtistCommit(projectId, "film.shots", key, planningJsonValue(raw.content), commit);
    if (owned) {
      // Reconcile only the same accepted version's existing projection. Never
      // project an older receipt over a subsequent artist decision.
      const pass = requireStage(stage), current = currentAcceptedPlanningArtifact(projectId, pass.kind, key);
      const projection = current?.id === owned.id ? await runProjection(pass, projectId, owned, confirmField(raw.confirm)) : {status:"none" as const};
      return {body:{artifact:owned,projection,replayed:true}};
    }
  }
  const prepared = await preparePlanningArtistEdit(projectId, stage, rawBody);
  if (prepared.draftOnly) return saveFilmDraftEdit(prepared);
  const { project, pass, body, key, confirm, content, editInputs, locationSelection } = prepared;
  if (stage === "film-shots" && planningCanonicalJson(planningJsonValue(body.content)) !== planningCanonicalJson(content)) {
    throw new PlanningError("The edited Film instructions differ from their recorded preview. Preview the edit, review its exact instructions, then save that result.", 422);
  }
  // Record what it was written against where that exists, so the edit goes
  // stale like any other version when its upstream moves.
  const declared = await pass.inputs(project, key);
  const inputs = editInputs ?? Object.fromEntries(
    Object.entries(declared).filter((entry): entry is [string, string] => typeof entry[1] === "string" && !!entry[1]),
  );
  const artifact = createArtistPlanningVersion(
    {
      projectId,
      kind: pass.kind,
      key,
      schemaVersion: pass.schemaVersion,
      passVersion: "artist-edit",
      inputs,
      content,
      ...(locationSelection ? { metrics: { locationSelection: planningJsonValue(locationSelection) } } : {}),
    },
    commit?.operation.actor === "agent" ? "agent" : ARTIST,
    commit,
  );
  void logActivity(projectId, "planning", `Artist edit · ${stage}${key ? ` · ${key}` : ""} · v${artifact.version}, locked`);
  const projection = await runProjection(pass, projectId, artifact, confirm);
  return { body: { artifact, projection } };
}

/**
 * AN ACCEPT THE ARTIST HAS ALREADY DECIDED (owner, 2026-12-04: choosing a look also approves the visual style written from
 * it). `decision` is what the version records, traced to the artist's own turn; it covers the craft findings left after the
 * pass's retakes as a note does, and a cast block never. `stands` runs right before the accept commits, with no await
 * between, and throws when the decision no longer holds. Only `lib/director/look-continuation-server.ts` passes one.
 */
export interface PlanningAcceptAuthority { readonly decision: string; readonly stands: () => void }
const hasOpenFindings = (artifact: PlanningArtifact): boolean => artifact.findings.some((entry) =>
  !!entry && typeof entry === "object" && !Array.isArray(entry) && ["block", "gate"].includes(String((entry as { severity?: unknown }).severity)));

/**
 * The gate for one draft. On a stage whose artifact holds options (the look's
 * three pitches) the body names the `choice`, and the accepted version is the
 * content with that choice made (`acceptPlanningChoice`).
 */
export async function acceptPlanningStageArtifact(projectId: string, stage: string, rawBody: unknown, authority?: PlanningAcceptAuthority) {
  const project = await requireProject(projectId);
  const pass = requireStage(stage);
  if (!planningPassApplies(pass, project)) throw new PlanningError("This stage belongs to an earlier source mode. Its recorded history remains readable.", 409);
  const body = bodyObject(rawBody);
  if (typeof body.artifactId !== "string" || !body.artifactId.trim()) {
    throw new PlanningError("artifactId is required.", 400);
  }
  const confirm = confirmField(body.confirm);
  const acknowledge = authority?.decision ?? acknowledgeField(body.acknowledge);
  const source = getPlanningArtifact(body.artifactId);
  if (!source || source.projectId !== projectId || source.kind !== pass.kind) {
    throw new PlanningError(`No ${pass.kind} artifact ${body.artifactId} in this project.`, 404);
  }
  if (!pass.choose && body.choice !== undefined) throw new PlanningError(`${stage} has no options to choose among; send artifactId alone.`, 400);
  /* What becomes accepted: the draft, or the draft with the choice made. The gate reads exactly that. */
  const deciding = source.status !== "accepted" || (pass.choose && pass.choose.chosen(source.content) !== body.choice);
  /* No Film timing is accepted with a shot outside the rule (owner, 2026-12-06: 5 to 19 whole seconds on screen, a 5.6 s
     take at the shortest), whatever pass drafted it; a version already accepted stands. */
  const off = deciding && pass.kind === "film.scenes" ? filmScenePlanOffRuleShots(source.content) : [];
  if (off.length) throw new PlanningError(`${filmOffRuleSentence(off)} Ask the Director to time the shots again. Nothing was accepted.`, 409);
  if (deciding) await admitDecision(pass, project, source, body.choice, acknowledge);
  authority?.stands();
  const outcome = pass.choose
    ? acceptChoice(pass, projectId, body.artifactId, body.choice, acknowledge)
    : acceptPlanningArtifact(projectId, pass.kind, body.artifactId, {
      decidedBy: ARTIST,
      ...(acknowledge ? { decisionId: `${authority && !hasOpenFindings(source) ? "with-look" : "acknowledged"}: ${acknowledge.slice(0, MAX_ACK_RECORD_CHARS)}` } : {}),
    });
  /*
   * A RUN KEPT FOR ITS PICTURE NEVER STARTS AFTER THE ARTIST CHOSE (fix round part 2, finding 3; fix round 3, part 2 A):
   * accepting this stage and key drops every press kept for it, a fix, a new take or a refresh, right after the accept
   * commits and before the projection's awaits, and the answer says so in the artist's words (`droppedKept`).
   */
  const droppedKept = outcome.changed ? await dropDeferredRunsForDecision(projectId, stage, outcome.artifact.key, [source.id, outcome.artifact.id], "accepted", outcome.artifact.version) : null;
  if (outcome.changed) {
    void logActivity(
      projectId,
      "planning",
      `Accepted · ${stage}${outcome.artifact.key ? ` · ${outcome.artifact.key}` : ""} · v${outcome.artifact.version}${acknowledge ? ` · ${authority ? "" : "blocks acknowledged: "}${acknowledge}` : ""}`,
      "good",
    );
  }
  /*
   * WRITTEN ONTO THE BOARD AGAIN ON A SECOND ACCEPT. The accept commits first,
   * so a projection refused after it (a panel sketching, the board moved, a
   * hand panel unconfirmed) left an accepted version the board never received,
   * and accepting it again answered "unchanged" -- no way back but an edit that
   * locks the stage (review 2026-09-24). Every projection writes nothing when
   * the board already holds what it would write, so accepting the accepted
   * version again is the retry.
   */
  const projection = outcome.changed || outcome.artifact.status === "accepted"
    ? await runProjection(pass, projectId, outcome.artifact, confirm)
    : { status: "unchanged" as const };
  /*
   * An approval approves what it saw: a draft whose inputs are no longer the
   * accepted upstream is accepted stale, and the answer says so rather than
   * reading as a clean accept. (Refusing it is a gate policy for the slice
   * that adds `acknowledge`; this slice reports it.)
   */
  const { stale, reasons } = planningArtifactStaleness(outcome.artifact, await currentPlanningInputShas(project));
  return {
    body: {
      artifact: outcome.artifact,
      superseded: outcome.superseded,
      projection,
      droppedKept,
      stale,
      staleReasons: reasons,
      staleSummary: reasons.map(describePlanningStaleReason),
    },
  };
}

const MAX_ACK_RECORD_CHARS = 500;

/** The artist's note acknowledging a draft's open blocks; absent is none. */
function acknowledgeField(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new PlanningError("acknowledge must be the note you are accepting the blocks with.", 400);
  if (value.length > PLANNING_NOTE_MAX_CHARS) throw new PlanningError(`acknowledge is longer than ${PLANNING_NOTE_MAX_CHARS} characters.`, 400);
  return value.trim() || null;
}

/**
 * A DRAFT'S OPEN BLOCKS STAND BETWEEN IT AND ACCEPTANCE (design §8: "BLOCK:
 * approval and build refuse. A person may acknowledge with a recorded note").
 * A block that survived the pass's retakes used to be accepted with one click
 * (review 2026-09-24). Now:
 *   - a CAST block is never acknowledged: cast follows the look is the
 *     owner's rule, and the fix is the cast, not a note;
 *   - any other block needs the artist's note, recorded with the decision;
 *   - the stage's own guard runs on exactly what would be accepted.
 * On a look, only the chosen pitch's blocks (and the look-wide ones) count.
 */
async function admitDecision(
  pass: RegisteredPlanningPass,
  project: Project,
  source: PlanningArtifact,
  rawChoice: unknown,
  acknowledge: string | null,
): Promise<void> {
  const choiceIndex = pass.choose && typeof rawChoice === "string" ? pass.choose.options(source.content).indexOf(rawChoice) : -1;
  const blocks = (Array.isArray(source.findings) ? source.findings : []).filter((entry): entry is { code: string; severity: string; path?: string; message?: string } & JsonObject =>
    !!entry && typeof entry === "object" && !Array.isArray(entry) && (entry as { severity?: unknown }).severity === "block")
    .filter((finding) => {
      if (!pass.choose) return true;
      const path = typeof finding.path === "string" ? finding.path : "";
      const pitch = /^pitches\[(\d+)\]/.exec(path);
      return !pitch || Number(pitch[1]) === choiceIndex;
    });
  const cast = blocks.filter((finding) => finding.code === "CAST");
  if (cast.length) {
    throw new PlanningError(
      `Cast follows the look, and this version breaks it: ${cast.map((finding) => String(finding.message ?? "")).join(" ")} Edit the cast, run the pass again, or choose another pitch; this block cannot be acknowledged.`,
      409,
    );
  }
  if (blocks.length && !acknowledge) {
    throw new PlanningError(
      `This version has ${blocks.length} open block${blocks.length === 1 ? "" : "s"} (${[...new Set(blocks.map((finding) => finding.code))].join(", ")}). Accept it with a note saying why they stand, or run the pass again.`,
      409,
    );
  }
  if (pass.guard) {
    const content = pass.choose && typeof rawChoice === "string" && choiceIndex >= 0
      ? planningJsonValue(pass.choose.apply(source.content, rawChoice), "content")
      : source.content;
    const refused = await pass.guard({ projectId: project.id, project, key: source.key, content, artifact: source });
    if (refused) throw new PlanningError(refused, 409);
  }
}

type JsonObject = { readonly [key: string]: JsonValue };

function acceptChoice(pass: RegisteredPlanningPass, projectId: string, artifactId: string, rawChoice: unknown, acknowledge: string | null = null) {
  const choose = pass.choose!;
  const source = getPlanningArtifact(artifactId);
  if (!source || source.projectId !== projectId || source.kind !== pass.kind) {
    throw new PlanningError(`No ${pass.kind} artifact ${artifactId} in this project.`, 404);
  }
  const options = choose.options(source.content);
  if (typeof rawChoice !== "string" || !options.includes(rawChoice)) {
    throw new PlanningError(
      `Accepting ${pass.kind} is a choice: send choice as one of ${options.map((option) => JSON.stringify(option)).join(", ")}.`,
      rawChoice === undefined ? 400 : 422,
    );
  }
  const apply = (content: import("@/lib/receipts/types").JsonValue) => {
    const chosen = planningJsonValue(choose.apply(content, rawChoice), "content");
    const invalid = pass.validate?.(chosen) ?? null;
    if (invalid) throw new PlanningError(invalid, 422);
    return chosen;
  };
  return acceptPlanningChoice(projectId, pass.kind, artifactId, rawChoice, apply, choose.chosen, {
    decidedBy: ARTIST,
    ...(acknowledge ? { acknowledged: acknowledge.slice(0, MAX_ACK_RECORD_CHARS) } : {}),
  });
}

/* ----------------------------------------------------------- pitch proofs */

const LOOK_STAGE = "look";

function requireLookStage(stage: string): void {
  if (stage !== LOOK_STAGE && stage !== "film-look") throw new PlanningError(`${stage} has no proofs to draw; only the look's pitches do.`, 404);
}

/** The engines a pitch's proofs can be drawn with on this machine, and the one used when none is named. */
export async function readPitchProofEngines(projectId: string, stage: string, overrides: { readonly hardwareProfileId?: string } = {}) {
  await requireProject(projectId);
  requireLookStage(stage);
  const profile = overrides.hardwareProfileId ?? currentRuntimePolicy().id;
  return { body: { engines: storyboardConceptEnginesOn(profile), defaultEngine: storyboardConceptEngineDefault(profile) } };
}

/**
 * A PITCH'S FOUR KEY-FRAME PROOFS, READY FOR THE CONCEPT LANE (design §4.8,
 * S7). POST `{ artifactId, letter, engine?, redraw? }` on the look: the named
 * draft or accepted look's pitch, each key frame composed by the reduced
 * compiler (`pitchProofBlocks`), written onto the board as concepts. Nothing
 * is queued: each picture is admitted by the concept lane's own preview route,
 * one Run at a time, on the artist's button.
 *
 * REFUSED, NOT REWRITTEN. The words are the pitch's; the artist's edit of a
 * look bypasses the pass's lint, so the refusal sits here: a key frame whose
 * blocks carry a library character's name (a name is drawn as lettering,
 * measured 2026-09-15) or fail the prompt check is refused, naming the frame,
 * and nothing is written. An engine whose weights are not on this machine is
 * refused by name.
 */
export async function preparePitchProofs(
  projectId: string,
  stage: string,
  rawBody: unknown,
  overrides: { readonly hardwareProfileId?: string; readonly admitted?: (conceptId: string) => boolean } = {},
) {
  if(stage==="film-look")return (await import("./film-look-proof-server")).prepareFilmPitchProofs(projectId,rawBody,overrides);
  const project = await requireProject(projectId);
  requireLookStage(stage);
  if (!planningPassApplies(requireStage(stage), project)) throw new PlanningError("This look belongs to an earlier source mode. Its recorded proofs remain readable.", 409);
  const body = bodyObject(rawBody);
  if (typeof body.artifactId !== "string" || !body.artifactId.trim()) throw new PlanningError("artifactId is required.", 400);
  if (typeof body.letter !== "string" || !(PITCH_LETTERS as readonly string[]).includes(body.letter)) {
    throw new PlanningError(`letter must be one of ${PITCH_LETTERS.join(", ")}.`, 400);
  }
  const letter = body.letter as PitchLetter;
  if (body.engine !== undefined && !isStoryboardConceptEngine(body.engine)) throw new PlanningError("engine is not a model the concept lane draws with.", 400);
  if (body.redraw !== undefined && typeof body.redraw !== "boolean") throw new PlanningError("redraw must be true or false.", 400);

  const artifact = getPlanningArtifact(body.artifactId);
  if (!artifact || artifact.projectId !== projectId || artifact.kind !== DIRECTOR_KINDS.look || (artifact.status !== "draft" && artifact.status !== "accepted")) {
    throw new PlanningError(`No draft or accepted look ${body.artifactId} in this project.`, 404);
  }
  const look = parseLookV1(artifact.content);
  if (!look.ok) throw new PlanningError(look.error, 422);
  const pitch = look.value.pitches.find((candidate) => candidate.letter === letter);
  if (!pitch) throw new PlanningError(`This look has no pitch ${letter}.`, 404);

  const frames = pitch.keyFrames.map((_, frameIndex) => pitchProofBlocks(pitch, frameIndex));
  const names = libraryNames(await planningCastLibrary());
  for (const [frameIndex, blocks] of frames.entries()) {
    const where = `Pitch ${letter}'s key frame ${frameIndex + 1}, "${pitch.keyFrames[frameIndex].title}"`;
    const prompt = worldConceptBlocks(blocks);
    const named = replaceNamesWithPhrases(prompt, names.map((name) => ({ name, phrase: null }))).kept;
    if (named.length > 0) {
      throw new PlanningError(
        `${where}, names ${named.join(" and ")}. A name in a picture's words is drawn as lettering or a stranger; say the form instead ("the woman") in an edit of the look, then draw it.`,
        409,
      );
    }
    const invalid = validatePromptText(prompt, "executable");
    if (invalid) throw new PlanningError(`${where}: ${invalid}`, 409);
  }

  const profile = overrides.hardwareProfileId ?? currentRuntimePolicy().id;
  const engine: StoryboardConceptEngine = (body.engine as StoryboardConceptEngine | undefined) ?? storyboardConceptEngineDefault(profile);
  const refusal = storyboardConceptEngineHardwareRefusal(engine, profile);
  if (refusal) throw new PlanningError(refusal, 409);

  if (!project.storyboardBoard && !(await createStoryboardBoard(projectId, project.name))) throw new PlanningError("Project not found.", 404);
  /* Every key frame of every look a person can still see: a proof matching none of them is history. */
  const live = listPlanningArtifactVersions(projectId, DIRECTOR_KINDS.look, "")
    .filter((version) => version.status === "draft" || version.status === "accepted")
    .flatMap((version) => {
      const parsed = parseLookV1(version.content);
      return parsed.ok ? parsed.value.pitches : [];
    })
    .flatMap((candidate) => candidate.keyFrames.map((_, frameIndex) => ({ letter: candidate.letter, frameIndex, blocks: pitchProofBlocks(candidate, frameIndex) })));
  const admitted = overrides.admitted ?? ((conceptId: string) => activeWorkflowPackageJobForResource(STORYBOARD_CONCEPT_RESOURCE_TYPE, conceptId) !== null);
  const ensured = await ensureStoryboardPitchProofs(projectId, {
    letter,
    frames,
    words: pitch.logline,
    engine,
    redraw: body.redraw === true,
    admitted,
    live,
  });
  if (!ensured) throw new PlanningError("Project not found.", 404);
  return { body: { conceptIds: ensured.conceptIds, engine, board: ensured.board } };
}

export async function lockPlanningStage(projectId: string, stage: string, rawBody: unknown) {
  const project = await requireProject(projectId);
  const pass = requireStage(stage);
  if (!planningPassApplies(pass, project)) throw new PlanningError("This stage belongs to an earlier source mode. Its history remains readable.", 409);
  const body = bodyObject(rawBody);
  const key = keyField(body.key, true);
  if (typeof body.locked !== "boolean") throw new PlanningError("locked must be true or false.", 400);
  const artifact = setPlanningArtifactLock(projectId, pass.kind, key, body.locked);
  return { body: { artifact } };
}

/* ------------------------------------------------------------- plan drafts */

/**
 * THE ARTIST'S PLAN DRAFT, PREVIEWED AND ACCEPTED (spec §2.2, P2). PUT on the Film scene timing with a `structure`:
 *
 *   { structure: { base, ops } }          a draft: the artist's operations on the accepted plan;
 *   { structure: { base, undo: true } }   undo the plan change that made the accepted timing: its previous versions,
 *                                          restored exactly as a new accept (history is never deleted).
 *
 * `base` names the exact accepted versions the draft was made against: `{ scenes: {artifactId, contentSha}, shots:
 * {<unit>: {artifactId, contentSha}} }`, every unit whose shot list is accepted. With `previewOnly: true` nothing is
 * written and the answer is the Review: every shot before and after, the recomposed words, the consequences and the
 * refusals. Without it, the accept: one transaction records the new timing and every written shot list as accepted
 * artist edits (or nothing), then the board's sections are written again in the plan's order. `confirm` names the
 * hand-edited panels the Review listed.
 *
 * STALE IS REFUSED, NOT MERGED: when any base version is no longer the accepted one, both answer 409 and nothing is
 * written. Built Shots are never moved here; the Review says what the Shot order proposal will do.
 */
interface FilmPlanVersionRef { readonly artifactId: string; readonly contentSha: string }
interface FilmPlanDraftRequest {
  readonly base: { readonly scenes: FilmPlanVersionRef; readonly shots: Readonly<Record<string, FilmPlanVersionRef>> };
  readonly ops: readonly FilmDraftOp[] | null;
  readonly undo: boolean;
  readonly confirm: readonly string[];
}
/** A request body that carries a plan draft (`structure`): the route sends it to the plan-draft preview or accept. */
export function filmPlanDraftBody(rawBody: unknown): boolean {
  return !!rawBody && typeof rawBody === "object" && !Array.isArray(rawBody) && Object.hasOwn(rawBody, "structure");
}
function filmPlanVersionRef(value: unknown, path: string): FilmPlanVersionRef {
  const row = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  if (!row || Object.keys(row).length !== 2 || typeof row.artifactId !== "string" || !row.artifactId || row.artifactId.length > 300
    || typeof row.contentSha !== "string" || !/^[a-f0-9]{64}$/.test(row.contentSha)) throw new PlanningError(`${path} must be {artifactId, contentSha}.`, 400);
  return { artifactId: row.artifactId, contentSha: row.contentSha };
}
function filmPlanDraftRequest(rawBody: unknown): FilmPlanDraftRequest {
  const body = bodyObject(rawBody), extra = Object.keys(body).filter((key) => !["structure", "previewOnly", "confirm"].includes(key));
  if (extra.length) throw new PlanningError(`A plan draft has no ${extra.join(", ")}.`, 400);
  const structure = body.structure && typeof body.structure === "object" && !Array.isArray(body.structure) ? body.structure as Record<string, unknown> : null;
  const undo = structure?.undo === true;
  if (!structure || Object.keys(structure).length !== 2 || !Object.hasOwn(structure, "base") || (undo ? !Object.hasOwn(structure, "undo") : !Object.hasOwn(structure, "ops"))) {
    throw new PlanningError("structure must be {base, ops} or {base, undo: true}.", 400);
  }
  const base = structure.base && typeof structure.base === "object" && !Array.isArray(structure.base) ? structure.base as Record<string, unknown> : null;
  const shots = base?.shots && typeof base.shots === "object" && !Array.isArray(base.shots) ? base.shots as Record<string, unknown> : null;
  if (!base || Object.keys(base).length !== 2 || !shots || Object.keys(shots).length > 256) throw new PlanningError("structure.base must be {scenes, shots}.", 400);
  const ops = undo ? null : parseFilmDraftOps(structure.ops);
  if (typeof ops === "string") throw new PlanningError(ops, 400);
  return {
    base: { scenes: filmPlanVersionRef(base.scenes, "structure.base.scenes"),
      shots: Object.fromEntries(Object.entries(shots).map(([unit, ref]) => [keyField(unit, true), filmPlanVersionRef(ref, `structure.base.shots.${unit}`)])) },
    ops, undo, confirm: confirmField(body.confirm),
  };
}

interface FilmPlanNow {
  readonly project: Project;
  readonly scenes: PlanningArtifact;
  readonly inputs: Readonly<Record<string, string>>;
  readonly material: FilmPlanMaterial;
  readonly state: FilmPlanState;
  readonly shots: ReadonlyMap<string, PlanningArtifact>;
}
/** The accepted plan now, every part verified current, or why it cannot be rearranged. */
async function readFilmPlanNow(projectId: string): Promise<FilmPlanNow> {
  const project = await requireProject(projectId), pass = requireStage("film-scenes");
  if (!planningPassApplies(pass, project)) throw new PlanningError("This piece is not planned as a Film; its plan cannot be rearranged here.", 409);
  const scenes = currentAcceptedPlanningArtifact(projectId, pass.kind, "");
  if (!scenes) throw new PlanningError("Accept the scene timing before rearranging it.", 409);
  let context;
  try { context = await currentFilmStageContext(project, "", "film-scenes", async (row, key) => pass.inputs(row, key), scenes); }
  catch (error) { throw new PlanningError(`The accepted scene timing is out of date: ${refusalText(error, "its inputs could not be checked", "Checking the scene timing's inputs failed")}`, 409); }
  const material = recordedFilmPlanMaterial(context), read = validateFilmScenePlanSource(scenes.content, material);
  if (!read.ok) throw new PlanningError(read.error, 409);
  if (read.value.status !== "ready") throw new PlanningError("The scene timing has a length still open or off its target. Finish the timing before rearranging it.", 409);
  const current = await currentPlanningInputShas(project), lists = new Map<string, FilmPlanShotList>(), shots = new Map<string, PlanningArtifact>();
  for (const unit of read.value.scenes) {
    const row = currentAcceptedPlanningArtifact(projectId, FILM_ARTIFACT_KINDS.shots, unit.sceneId);
    if (!row) continue;
    try {
      readCurrentFilmShotProjection(project, row, current);
      const content = readFilmShotContent(row.content, read.value, material);
      if (!content.ok || !content.value.proposal) throw new PlanningRefusalError(content.ok ? "It has no recorded exact preview." : content.error);
      lists.set(unit.sceneId, { artifactId: row.id, proposal: content.value.proposal }); shots.set(unit.sceneId, row);
    } catch (error) {
      throw new PlanningError(`Part ${unit.sceneNumber} of your story has a shot list made for an earlier version of the plan (${refusalText(error, "it could not be read", "Reading a Film shot list for a plan change failed")}). Bring it up to date before rearranging.`, 409);
    }
  }
  return { project, scenes, inputs: context.inputs, material, state: { scenePlan: read.value, shots: lists }, shots };
}

/** STALE IS REFUSED, NOT MERGED (spec §2.2): every version the draft was made against must still be the accepted one. */
function assertFilmPlanBase(request: FilmPlanDraftRequest, now: FilmPlanNow): void {
  const was = (ref: FilmPlanVersionRef) => getPlanningArtifact(ref.artifactId)?.version ?? "?";
  if (request.base.scenes.artifactId !== now.scenes.id || request.base.scenes.contentSha !== now.scenes.contentSha) {
    throw new PlanningError(`The scene plan changed since your draft (v${was(request.base.scenes)} → v${now.scenes.version}). Nothing was applied.`, 409);
  }
  const units = new Set([...Object.keys(request.base.shots), ...now.shots.keys()]);
  for (const unit of units) {
    const ref = request.base.shots[unit], row = now.shots.get(unit);
    if (!ref || !row || ref.artifactId !== row.id || ref.contentSha !== row.contentSha) {
      const number = now.state.scenePlan.scenes.find((scene) => scene.sceneId === unit)?.sceneNumber;
      throw new PlanningError(`The shot list of part ${number ?? "?"} of your story changed since your draft (${ref ? `v${was(ref)}` : "none"} → ${row ? `v${row.version}` : "none"}). Nothing was applied.`, 409);
    }
  }
}

/** The plan shot ids with a built Shot: a draft may move them but never take one out of the film. */
function filmPlanBuiltKeys(project: Project): Set<string> {
  const panels = new Map((project.storyboardBoard?.panels ?? []).map((panel) => [panel.id, parseFilmPanelMetadata(panel.film)?.shotId]));
  return new Set(project.shots.flatMap((shot) => [shot.storyboardPanelId ? panels.get(shot.storyboardPanelId) : undefined, shot.film?.shotId].filter((id): id is string => !!id)));
}

interface FilmPlanTarget {
  readonly now: FilmPlanNow;
  readonly request: FilmPlanDraftRequest;
  readonly review: FilmPlanReview;
  /** What the accept records: the new timing and each written shot list, or the versions an undo restores. */
  readonly scenesContent: JsonValue | null;
  readonly shotsContent: ReadonlyMap<string, JsonValue>;
  readonly minted: Readonly<Record<string, string>>;
  /** For an undo: the versions it restores. */
  readonly restores: { readonly scenes: PlanningArtifact; readonly shots: ReadonlyMap<string, PlanningArtifact> } | null;
}
async function prepareFilmPlanChange(projectId: string, rawBody: unknown): Promise<FilmPlanTarget> {
  const request = filmPlanDraftRequest(rawBody), now = await readFilmPlanNow(projectId);
  assertFilmPlanBase(request, now);
  const before = filmPlanStructure(now.state);
  if (!before) throw new PlanningError("The accepted scene timing cannot be read as a plan to rearrange.", 409);
  const lists = [...now.state.shots.values()].map((list) => list.proposal);
  if (request.undo) {
    const restores = filmPlanUndoTarget(now);
    const scenePlan = validateFilmScenePlanSource(restores.scenes.content, now.material);
    if (!scenePlan.ok || scenePlan.value.status !== "ready") throw new PlanningError("The version before this change no longer reads against your current design, so it cannot be restored exactly. Its history stands.", 409);
    const restored = new Map<string, FilmPlanShotList>();
    for (const [unit, row] of restores.shots) {
      const read = readFilmShotContent(row.content, scenePlan.value, now.material);
      if (!read.ok || !read.value.proposal) throw new PlanningError("A shot list before this change no longer reads against your current design, so it cannot be restored exactly. Its history stands.", 409);
      restored.set(unit, { artifactId: row.id, proposal: read.value.proposal });
    }
    const after = filmPlanStructure({ scenePlan: scenePlan.value, shots: restored });
    const review = reviewFilmPlanChange({ project: now.project, before, after, beforeLists: lists, afterLists: [...restored.values()].map((list) => list.proposal), refusals: [], confirmed: request.confirm });
    return { now, request, review, scenesContent: restores.scenes.content, shotsContent: new Map([...restores.shots].map(([unit, row]) => [unit, row.content])), minted: {}, restores };
  }
  const compiled = compileFilmPlanDraft({ state: now.state, material: now.material, ops: request.ops!, built: filmPlanBuiltKeys(now.project) });
  if (!compiled.ok) {
    const review = reviewFilmPlanChange({ project: now.project, before, after: compiled.after, beforeLists: lists, afterLists: null, refusals: compiled.refusals, confirmed: request.confirm });
    return { now, request, review, scenesContent: null, shotsContent: new Map(), minted: {}, restores: null };
  }
  const { change } = compiled;
  const review = reviewFilmPlanChange({ project: now.project, before, after: change.after, beforeLists: lists, afterLists: change.shots.values(), refusals: [], confirmed: request.confirm });
  return { now, request, review, scenesContent: planningJsonValue(change.scenePlan), shotsContent: new Map([...change.shots].map(([unit, list]) => [unit, planningJsonValue(list)])), minted: change.minted, restores: null };
}

/** What an undo restores: the versions the accepted plan change replaced, read back exactly, or why not. */
function filmPlanUndoTarget(now: FilmPlanNow): { scenes: PlanningArtifact; shots: Map<string, PlanningArtifact> } {
  const record = now.scenes.metrics.structureEdit as { base?: { scenes?: { id?: unknown; contentSha?: unknown }; shots?: Record<string, { id?: unknown; contentSha?: unknown }> } } | undefined;
  const exact = (ref: { id?: unknown; contentSha?: unknown } | undefined, kind: string, key: string) => {
    const row = typeof ref?.id === "string" ? getPlanningArtifact(ref.id) : null;
    return row && row.projectId === now.project.id && row.kind === kind && row.key === key && row.contentSha === ref?.contentSha && planningSha(row.content) === row.contentSha ? row : null;
  };
  if (now.scenes.origin !== "artist-edit" || !record?.base?.scenes || !record.base.shots) throw new PlanningError("The accepted plan was not made by a plan change, so there is no change to undo.", 409);
  const scenes = exact(record.base.scenes, FILM_ARTIFACT_KINDS.scenes, "");
  if (!scenes) throw new PlanningError("The version before this change cannot be read exactly. Its history stands; nothing was undone.", 409);
  const shots = new Map<string, PlanningArtifact>();
  for (const [unit, ref] of Object.entries(record.base.shots)) {
    const row = exact(ref, FILM_ARTIFACT_KINDS.shots, unit);
    if (!row) throw new PlanningError("A shot list before this change cannot be read exactly. Its history stands; nothing was undone.", 409);
    shots.set(unit, row);
  }
  const written = [...now.shots].filter(([, row]) => (row.metrics.structureEdit as { scenesArtifactId?: unknown } | undefined)?.scenesArtifactId === now.scenes.id);
  if (written.length !== now.shots.size || shots.size !== now.shots.size || [...shots.keys()].some((unit) => !now.shots.has(unit))) {
    throw new PlanningError("A shot list was accepted after this change, so undoing it would not restore the plan exactly. Its history stands; nothing was undone.", 409);
  }
  return { scenes, shots };
}

export async function previewFilmPlanDraft(projectId: string, rawBody: unknown) {
  const target = await prepareFilmPlanChange(projectId, rawBody);
  return { body: { review: target.review, base: target.request.base, minted: target.minted } };
}

export async function acceptFilmPlanDraft(projectId: string, rawBody: unknown) {
  const target = await prepareFilmPlanChange(projectId, rawBody), { now, request, review } = target;
  if (review.refusals.length || !target.scenesContent) throw new PlanningError(review.refusals.join(" ") || "This plan change cannot be accepted.", 409);
  const unconfirmed = review.confirm.filter((row) => !request.confirm.includes(row.panelId));
  if (unconfirmed.length) throw new PlanningError(`Confirm the hand-edited panel${unconfirmed.length === 1 ? "" : "s"} first: ${unconfirmed.map((row) => row.label).join(", ")}. Nothing was applied.`, 409);
  const scenesPass = requireStage("film-scenes"), shotsPass = requireStage("film-shots");
  const shotInputs = new Map<string, Record<string, string>>();
  for (const [unit, content] of target.shotsContent) {
    const declared = await shotsPass.inputs(now.project, unit);
    /* A version-1 list never read a blocking, so it records none: a later blocking does not put it out of date. */
    const blocked = (content as { plan?: { version?: unknown } } | null)?.plan?.version === 2;
    shotInputs.set(unit, Object.fromEntries(Object.entries(declared).filter((entry): entry is [string, string] => typeof entry[1] === "string" && !!entry[1]
      && (blocked || !entry[0].startsWith(`${FILM_ARTIFACT_KINDS.blocking}:`)))));
  }
  const versions = (rows: ReadonlyMap<string, PlanningArtifact>) => Object.fromEntries([...rows].map(([unit, row]) => [unit, { id: row.id, version: row.version, contentSha: row.contentSha }]));
  /*
   * A BLOCKING THE CHANGE LEAVES AS IT WAS goes with the new timing: a unit whose Director scenes keep their slots and
   * places reads its accepted blocking exactly as before, so that blocking is recorded again, byte for byte, against the
   * new timing (its hash, and so every shot list that read it, is unchanged). One whose scenes moved is left as it is:
   * out of date until the Director blocks it again.
   */
  const newPlan = validateFilmScenePlanSource(target.scenesContent, now.material);
  const blockings = newPlan.ok ? newPlan.value.scenes.flatMap((unit) => {
    const row = currentAcceptedPlanningArtifact(projectId, FILM_ARTIFACT_KINDS.blocking, unit.sceneId);
    return row && parseFilmBlocking(row.content, { unit, directorScenes: filmDirectorScenes(newPlan.value), material: now.material }).ok && row.inputs[FILM_SCENE_PLAN_REF] === now.scenes.contentSha ? [row] : [];
  }) : [];
  const written = planningTransaction(() => {
    /* The guard again, inside the write lock: nothing accepted in between may be overwritten. */
    const scenesNow = currentAcceptedPlanningArtifact(projectId, FILM_ARTIFACT_KINDS.scenes, "");
    if (!scenesNow || scenesNow.id !== now.scenes.id || scenesNow.contentSha !== now.scenes.contentSha) throw new PlanningError("The scene plan changed while this change was being accepted. Nothing was applied.", 409);
    for (const [unit, row] of now.shots) {
      const current = currentAcceptedPlanningArtifact(projectId, FILM_ARTIFACT_KINDS.shots, unit);
      if (!current || current.id !== row.id || current.contentSha !== row.contentSha) throw new PlanningError("A shot list changed while this change was being accepted. Nothing was applied.", 409);
    }
    const record = { version: 1, kind: request.undo ? "undo" : "draft", base: { scenes: { id: now.scenes.id, version: now.scenes.version, contentSha: now.scenes.contentSha }, shots: versions(now.shots) },
      ...(request.undo ? { undoes: now.scenes.id, restores: { scenes: target.restores!.scenes.id, shots: Object.fromEntries([...target.restores!.shots].map(([unit, row]) => [unit, row.id])) } } : { ops: request.ops, minted: target.minted }) };
    const scenes = insertPlanningArtifactInTransaction({ projectId, kind: FILM_ARTIFACT_KINDS.scenes, key: "", schemaVersion: scenesPass.schemaVersion, passVersion: "artist-edit",
      origin: "artist-edit", locked: true, inputs: now.inputs, content: target.scenesContent, metrics: { structureEdit: planningJsonValue(record) } }, "accepted", { decidedBy: ARTIST, decisionId: request.undo ? `plan-undo:${now.scenes.id}` : "plan-draft" });
    const shots = [...target.shotsContent].map(([unit, content]) => {
      const was = now.shots.get(unit)!;
      return insertPlanningArtifactInTransaction({ projectId, kind: FILM_ARTIFACT_KINDS.shots, key: unit, schemaVersion: shotsPass.schemaVersion,
        passVersion: "artist-edit", origin: "artist-edit", locked: true, inputs: { ...shotInputs.get(unit)!, [FILM_SCENE_PLAN_REF]: scenes.contentSha }, content,
        metrics: { structureEdit: { scenesArtifactId: scenes.id, base: { id: was.id, version: was.version, contentSha: was.contentSha } } } }, "accepted", { decidedBy: ARTIST, decisionId: "plan-draft" });
    });
    for (const row of blockings) {
      const current = currentAcceptedPlanningArtifact(projectId, FILM_ARTIFACT_KINDS.blocking, row.key);
      if (!current || current.id !== row.id) continue;
      insertPlanningArtifactInTransaction({ projectId, kind: FILM_ARTIFACT_KINDS.blocking, key: row.key, schemaVersion: row.schemaVersion, passVersion: "artist-edit", origin: "artist-edit", locked: row.locked,
        inputs: { ...row.inputs, [FILM_SCENE_PLAN_REF]: scenes.contentSha }, content: row.content,
        metrics: { structureEdit: { scenesArtifactId: scenes.id, base: { id: row.id, version: row.version, contentSha: row.contentSha } } } }, "accepted", { decidedBy: ARTIST, decisionId: "plan-draft" });
    }
    return { scenes, shots };
  });
  void logActivity(projectId, "planning", `${request.undo ? "Plan change undone" : "Plan draft accepted"} · scene timing v${written.scenes.version}${written.shots.length ? ` · ${written.shots.length} shot list${written.shots.length === 1 ? "" : "s"}` : ""}`, "good");
  let projection: { status: "done" } | { status: "failed"; error: string };
  try { await projectFilmPlanChange(projectId, written.scenes, written.shots, request.confirm); projection = { status: "done" }; }
  catch (error) { projection = { status: "failed", error: error instanceof Error ? error.message : String(error) }; }
  return { body: { scenes: written.scenes, shots: written.shots, projection, review } };
}
