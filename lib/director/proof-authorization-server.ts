import type { StoryboardConceptEngine } from "@/lib/projects/storyboard-board-types";
import "server-only";
import { createHash } from "node:crypto";
import { readExistingDirectorLedger } from "@/lib/director/read-store";
import { writeLedger } from "@/lib/director/service";
import { cockpitDb } from "@/lib/server/sqlite";
import { getProject, getStoryboardBoard } from "@/lib/projects/store";
import { getPlanningArtifact, listPlanningArtifactVersions, planningTransaction, PlanningError } from "@/lib/projects/planning/artifact-store";
import { getPlanningJob } from "@/lib/projects/planning/job-store";
import { planningJsonValue, planningSha, type PlanningArtifact } from "@/lib/projects/planning/staleness";
import { planningFindings } from "@/lib/projects/planning/planning-card-model";
import { parseFilmLookV1 } from "@/lib/projects/planning/film-look-types";
import { FILM_LOOK_PICTURES_EACH, FILM_LOOK_PICTURES_MAX } from "@/lib/projects/planning/film-look-proofs";
import { filmCastableLibrary } from "@/lib/projects/planning/sources-server";
import { productionCastFindings } from "@/lib/projects/planning/look-types";
import { storyboardConceptSourceSha256, storyboardConceptSourceSnapshot } from "@/lib/projects/storyboard-concept-contract";
import { storyboardConceptEngineDefault, type StoryboardConceptV1 } from "@/lib/projects/storyboard-board-types";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { activeWorkflowPackageJobForResource, latestWorkflowPackageJobForResource, getJob, type JobRecord } from "@/lib/projects/gpu-job-store";
import { workflowPackageTerminalKind, WORKFLOW_PACKAGE_GUARDIAN_REFUSED_KIND } from "@/lib/projects/workflow-package-job-contract";
import type { DirectorConversationCommand, DirectorDecisionBinding, DirectorPitchLetter, DirectorProofAuthorizationReading } from "./conversation-types";
import { readDirectorExecutionBudget, appendDirectorExecutionBudgetIncrement, type DirectorExecutionBudgetReading, type DirectorExecutionBudgetIncrementInput } from "./execution-budget";

const KIND = "project-proof-authorization";
const SCHEMA = "director-proof-authorization-v1";
const ACTIVE = new Set(["authorized", "waiting-planner", "ready", "admitting", "running"]);
const now = () => new Date().toISOString();
type ProofCommand = Extract<DirectorConversationCommand, { kind: "authorize-proofs" | "cancel-proofs" }>;
interface Member {
  conceptId: string; letter: DirectorPitchLetter; frameIndex: number; sourceSha: string;
  runId: string | null; charged: boolean; admissionStartedAt: string | null; completed: boolean;
}
export interface DirectorProofAuthorization {
  schema: typeof SCHEMA; authorizationId: string; projectId: string; requestId: string; userMessageId: string;
  binding: DirectorDecisionBinding; letters: readonly DirectorPitchLetter[]; maxNewRuns: number;
  engine: StoryboardConceptEngine; authorizationSha: string;
  status: string; usedRuns: number; members: readonly Member[];
  artifactId: string | null; plannerJobId: string | null; error: string | null; createdAt: string; updatedAt: string;
  /**
   * How many of each look's key frames this draws, from the first. Absent on every authorization that draws them all,
   * which is every one recorded before 2026-12-04: it is in the identity only when present, so those still parse.
   */
  framesPerLook?: number;
}
const identitySha = (a: DirectorProofAuthorization) => planningSha(planningJsonValue({ projectId: a.projectId, requestId: a.requestId,
  userMessageId: a.userMessageId, binding: a.binding, letters: a.letters, maxNewRuns: a.maxNewRuns, engine: a.engine,
  ...(a.framesPerLook === undefined ? {} : { framesPerLook: a.framesPerLook }) }));
function parseAuthorization(value: unknown): DirectorProofAuthorization | null {
  if (!value || typeof value !== "object") return null;
  const a = value as DirectorProofAuthorization;
  if (a.schema !== SCHEMA || typeof a.authorizationId !== "string" || typeof a.projectId !== "string"
    || typeof a.userMessageId !== "string" || !a.binding || !Array.isArray(a.letters) || !a.letters.length
    || a.letters.some(letter => !["A", "B", "C"].includes(letter)) || new Set(a.letters).size !== a.letters.length
    || !Number.isSafeInteger(a.maxNewRuns) || a.maxNewRuns < 1 || a.maxNewRuns > 24
    || !Number.isSafeInteger(a.usedRuns) || a.usedRuns < 0
    || a.framesPerLook !== undefined && (!Number.isSafeInteger(a.framesPerLook) || a.framesPerLook < 1 || a.framesPerLook > 8)
    || !Array.isArray(a.members) || a.members.length > 24 || identitySha(a) !== a.authorizationSha) return null;
  if (a.usedRuns > proofBudget(a).effectiveMaxNewRuns) return null;
  return a;
}
function proofBudget(a: DirectorProofAuthorization): DirectorExecutionBudgetReading {
  return readDirectorExecutionBudget({ projectId:a.projectId,kind:"proofs",authorizationId:a.authorizationId,authorizationSha:a.authorizationSha,baseMaxNewRuns:a.maxNewRuns,usedRuns:a.usedRuns });
}
function readRecords(projectId?: string): DirectorProofAuthorization[] {
  const rows = readExistingDirectorLedger(db => db.prepare(
    `SELECT action_json FROM director_ledger WHERE kind = ?${projectId ? " AND project_id = ?" : ""} ORDER BY created_at`,
  ).all(KIND, ...(projectId ? [projectId] : [])) as { action_json: string | null }[]) ?? [];
  return rows.flatMap(row => { try { const a = parseAuthorization(JSON.parse(row.action_json ?? "null")); return a && (!projectId || a.projectId === projectId) ? [a] : []; } catch { return []; } });
}
function readRecord(id: string): DirectorProofAuthorization | null {
  return readRecords().find(row => row.authorizationId === id) ?? null;
}
/** The artist's own recorded turn in this project's conversation: what a grant that acts later must trace back to. */
export function directorArtistTurnRecorded(projectId: string, userMessageId: string): boolean {
  const row = readExistingDirectorLedger(db => db.prepare(
    "SELECT action_json FROM director_ledger WHERE id = ? AND project_id = ? AND kind = 'project-chat-user'",
  ).get(userMessageId, projectId) as { action_json: string } | undefined);
  if (!row) return false;
  try { const data = JSON.parse(row.action_json); return data.schema === "project-director-message-v1" && data.message?.role === "user" && data.message?.id === userMessageId; } catch { return false; }
}
const authorizedUser = (a: DirectorProofAuthorization): boolean => directorArtistTurnRecorded(a.projectId, a.userMessageId);
function saveRecord(next: DirectorProofAuthorization, previous?: DirectorProofAuthorization): boolean {
  if (identitySha(next) !== next.authorizationSha) throw new PlanningError("The recorded proof authorization changed.", 409);
  if (!previous) return planningTransaction(() => {
    if (cockpitDb().prepare("SELECT 1 FROM director_ledger WHERE id = ?").get(next.authorizationId)) return false;
    writeLedger({ id: next.authorizationId, kind: KIND, projectId: next.projectId,
      title: next.framesPerLook === undefined ? `Artist authorized ${next.letters.join("/")} concept proofs · at most ${next.maxNewRuns} new Runs`
        : `Artist asked for looks · ${next.framesPerLook} picture${next.framesPerLook === 1 ? "" : "s"} each for ${next.letters.join("/")} · at most ${next.maxNewRuns} new Runs`,
      thought: "Explicit bounded concept development; identity photographs are not conditioned at this stage.",
      action: next, status: "approved", where: "design", evidence: [`artist turn ${next.userMessageId}`, `planning artifact ${next.binding.artifactId}`, `authorization sha ${next.authorizationSha}`] });
    return true;
  });
  const changed = cockpitDb().prepare(
    "UPDATE director_ledger SET action_json = ?, status = ?, updated_at = ? WHERE id = ? AND project_id = ? AND kind = ? AND action_json = ?",
  ).run(JSON.stringify(next), ACTIVE.has(next.status) ? "approved" : next.status === "completed" ? "executed" : "resolved",
    next.updatedAt, next.authorizationId, next.projectId, KIND, JSON.stringify(previous));
  return changed.changes === 1;
}

/** Pure projection of the existing ledger. No admission, backfill or service start on GET. */
export function readDirectorProofAuthorizations(projectId: string): DirectorProofAuthorizationReading[] {
  return readRecords(projectId).map(a => ({ authorizationId: a.authorizationId, authorizationSha:a.authorizationSha,maxNewRuns: a.maxNewRuns,
    additionalNewRuns:proofBudget(a).additionalNewRuns,effectiveMaxNewRuns:proofBudget(a).effectiveMaxNewRuns,remainingNewRuns:proofBudget(a).remainingNewRuns,
    usedRuns: a.usedRuns, status: a.status, conceptIds: a.members.map(m => m.conceptId), error: a.error,
    ...(a.framesPerLook === undefined ? a.members.length ? { plannedImages: a.members.length } : {} : { framesPerLook: a.framesPerLook, plannedImages: a.members.length || a.letters.length * a.framesPerLook }),
    createdAt: a.createdAt, updatedAt: a.updatedAt, letters: a.letters, artifactId: a.artifactId,
    plannerJobId: a.plannerJobId, completedImages: a.members.filter(m => m.completed).length,
    reusedImages: a.members.filter(m => m.completed && !m.charged).length,
    activeRunIds: a.members.flatMap(m => {
      const job = m.runId ? getJob(m.runId) : activeWorkflowPackageJobForResource("storyboard-concept", m.conceptId);
      return sameRun(job, m, a.projectId) && ["admitting", "queued", "claimed", "running"].includes(job.status) ? [job.id] : [];
    }),
  }));
}
export interface DirectorProofDependencies {
  records(projectId?: string): DirectorProofAuthorization[];
  read(id: string): DirectorProofAuthorization | null;
  save(next: DirectorProofAuthorization, previous?: DirectorProofAuthorization): boolean;
  authorized(a: DirectorProofAuthorization): boolean;
  project: typeof getProject;
  board: typeof getStoryboardBoard;
  artifact: typeof getPlanningArtifact;
  versions: typeof listPlanningArtifactVersions;
  plannerJob: typeof getPlanningJob;
  validate(projectId: string, artifactId: string, letters: readonly DirectorPitchLetter[]): Promise<void>;
  prepare(projectId: string, artifactId: string, letter: DirectorPitchLetter, engine: DirectorProofAuthorization["engine"]): Promise<readonly string[]>;
  queuePitches(projectId: string): Promise<string>;
  active(conceptId: string): JobRecord | null;
  latest(conceptId: string): JobRecord | null;
  job: typeof getJob;
  admit(projectId: string, conceptId: string, stillAuthorized: () => boolean): Promise<string | null>;
  kill(jobId: string): Promise<unknown>;
  wake(): Promise<void>;
  budget(a:DirectorProofAuthorization):DirectorExecutionBudgetReading;
  increment:typeof appendDirectorExecutionBudgetIncrement;
}
const DEFAULTS: DirectorProofDependencies = {
  records: readRecords, read: readRecord, save: saveRecord, authorized: authorizedUser,
  project: getProject, board: getStoryboardBoard, artifact: getPlanningArtifact, versions: listPlanningArtifactVersions, plannerJob: getPlanningJob,
  validate: async (projectId, artifactId, letters) => {
    const project = await getProject(projectId), artifact = getPlanningArtifact(artifactId);
    if (!project || !artifact) throw new PlanningError("The proof source no longer exists.", 404);
    const look = parseFilmLookV1(artifact.content); if (!look.ok) throw new PlanningError(look.error, 422);
    const blocks = planningFindings(artifact.findings).filter(f => f.severity === "block");
    if (blocks.length) throw new PlanningError(`Concept proofs are held by ${blocks.length} blocking finding(s): ${blocks.map(f => f.message).join(" ")}`, 409);
    const cast = await filmCastableLibrary(project);
    const { prepareFilmLookProof } = await import("@/lib/projects/planning/film-look-proof-server");
    for (const letter of letters) {
      const pitch = look.value.pitches.find(p => p.letter === letter);
      if (!pitch) throw new PlanningError("A requested direction no longer exists.", 409);
      const problems = productionCastFindings(pitch, cast).findings.filter(f => f.severity === "block");
      if (problems.length) throw new PlanningError(problems.map(f => f.message).join(" "), 409);
      const prepared = await prepareFilmLookProof(project, artifactId, letter); prepared.assertCurrent();
    }
  },
  prepare: async (projectId, artifactId, letter, engine) => {
    const { prepareFilmPitchProofs } = await import("@/lib/projects/planning/film-look-proof-server");
    return (await prepareFilmPitchProofs(projectId, { artifactId, letter, engine, redraw: false })).body.conceptIds;
  },
  queuePitches: async projectId => {
    const { queuePlanningRun } = await import("@/lib/projects/planning/planning-route-server");
    const notes = listPlanningArtifactVersions(projectId, "film.notes", "").find(a => a.status === "accepted");
    const guidance = notes?.planningJobId ? getPlanningJob(notes.planningJobId)?.note : null;
    const queued = (await queuePlanningRun(projectId, "film-look", { key: "", ...(guidance ? { note: guidance } : {}) })).body, jobId = queued.planningJobId;
    /* Only a place design or a blocking waits for its pictures (wave 2 corr-9); the look never does, so this is said, never kept. */
    if (jobId === null) throw new PlanningError(`The Film directions are waiting: ${queued.waiting?.words ?? "their inputs are not read yet"}`, 409);
    return jobId;
  },
  active: id => activeWorkflowPackageJobForResource("storyboard-concept", id),
  latest: id => latestWorkflowPackageJobForResource("storyboard-concept", id), job: getJob,
  admit: async (projectId, conceptId, stillAuthorized) => {
    const { admitStoryboardConceptPreview } = await import("@/lib/projects/storyboard-concept-workflow-package-server");
    const { createWorkflowPackageJobAdmitting } = await import("@/lib/projects/gpu-job-store");
    const projection = await admitStoryboardConceptPreview({ projectId, conceptId }, {
      createAdmitting: input => {
        if (!stillAuthorized()) throw new PlanningError("Proof authorization was cancelled or superseded before admission.", 409);
        return createWorkflowPackageJobAdmitting(input);
      },
    });
    return projection.runId;
  },
  kill: async jobId => (await import("@/lib/projects/queue-admin")).killQueueItem({ jobId }),
  wake: async () => (await import("@/lib/projects/render-job-server")).ensureGpuJobWorker(),
  budget:proofBudget,increment:appendDirectorExecutionBudgetIncrement,
};
function sameArtifact(a: PlanningArtifact | null, binding: DirectorDecisionBinding): a is PlanningArtifact {
  return !!a && a.projectId === binding.projectId && a.id === binding.artifactId && a.version === binding.artifactVersion
    && a.contentSha === binding.contentSha && a.inputsSha === binding.inputsSha && ["draft", "accepted"].includes(a.status);
}
const changed = (a: DirectorProofAuthorization, patch: Partial<DirectorProofAuthorization>) => ({ ...a, ...patch, updatedAt: now() });
const sourceSha = (projectId: string, concept: StoryboardConceptV1) => storyboardConceptSourceSha256(storyboardConceptSourceSnapshot(projectId, concept));
function sameRun(job: JobRecord | null, member: Member, projectId: string): job is JobRecord {
  const resource = job?.payload?.resource as { id?: string; sourceSha256?: string; sourceSnapshot?: { projectId?: string } } | undefined;
  return !!job && job.kind === "workflow-package" && job.resourceType === "storyboard-concept" && job.resourceId === member.conceptId
    && resource?.id === member.conceptId && resource.sourceSha256 === member.sourceSha && resource.sourceSnapshot?.projectId === projectId;
}

/** An explicit increment resumes only the same exhausted, still-current target set. */
export async function extendDirectorProofBudget(input:Omit<DirectorExecutionBudgetIncrementInput,"kind">,overrides:Partial<DirectorProofDependencies>={}) {
  const deps={...DEFAULTS,...overrides},a=deps.read(input.authorizationId);
  if(!a||a.projectId!==input.projectId||a.authorizationSha!==input.authorizationSha) throw new PlanningError("The exact proof authorization source changed.",409);
  const replay=deps.budget(a).increments.find(row=>row.requestId===input.requestId);
  if(replay){if(replay.userMessageId!==input.userMessageId||replay.additionalNewRuns!==input.additionalNewRuns)throw new PlanningError("This request already records a different increment.",409);if(a.status!=="budget-exhausted")return {text:"This exact proof budget increment is already recorded.",authorizationId:a.authorizationId};}
  if(a.status!=="budget-exhausted"||!a.members.some(member=>!member.completed&&!member.charged))throw new PlanningError("Only an exhausted proof group with outstanding targets can resume; failed, refused and cancelled work stays stopped.",409);
  if(!deps.authorized(a)||!sameArtifact(deps.artifact(a.binding.artifactId),a.binding)||deps.versions(a.projectId,"film.look","").find(row=>["draft","accepted"].includes(row.status))?.id!==a.artifactId)throw new PlanningError("The authorized proof source is no longer current.",409);
  await deps.validate(a.projectId,a.artifactId!,a.letters);
  const board=await deps.board(a.projectId);
  if(a.members.some(member=>{const concept=board?.concepts?.find(row=>row.id===member.conceptId);return !concept||sourceSha(a.projectId,concept)!==member.sourceSha;}))throw new PlanningError("An authorized proof target changed; review a fresh scope.",409);
  deps.increment({...input,kind:"proofs"});
  if(!deps.save(changed(a,{status:"ready",error:null}),a))throw new PlanningError("The proof group changed while its increment was recorded. Reload the exact grant.",409);
  await deps.wake();
  return {text:`I recorded ${input.additionalNewRuns} additional new Runs for the same outstanding proof targets. Original limits and history are preserved.`,authorizationId:a.authorizationId};
}

/** End an active authorization: nothing more is admitted under it, its own planner pass and Runs stop, finished images stay. */
async function endAuthorization(a: DirectorProofAuthorization, why: string, deps: DirectorProofDependencies): Promise<void> {
  if (!deps.save(changed(a, { status: "cancelled", error: why }), a)) throw new PlanningError("The proof group changed; refresh before cancelling.", 409);
  const planner = a.plannerJobId ? deps.plannerJob(a.plannerJobId) : null;
  if (planner?.projectId === a.projectId && planner.stage === "film-look" && ["queued", "running"].includes(planner.status)) await deps.kill(planner.id);
  for (const m of a.members) { const job = m.runId ? deps.job(m.runId) : deps.active(m.conceptId); if (sameRun(job, m, a.projectId) && !["succeeded", "failed", "stopped"].includes(job.status)) await deps.kill(job.id); }
}

/** The looks an artist asks for; each is drawn as up to `FILM_LOOK_PICTURES_EACH` pictures. */
export const FILM_LOOK_PREVIEW_LETTERS = ["A", "B", "C"] as const satisfies readonly DirectorPitchLetter[];
export interface FilmLookPreviewRequest {
  readonly projectId: string; readonly requestId: string; readonly userMessageId: string;
  /** The accepted Film notes the looks are written from. */
  readonly notes: DirectorDecisionBinding;
  /** The queued or running pass that writes them. */
  readonly plannerJobId: string;
}
/**
 * ASKING FOR LOOKS ALSO DRAWS THEIR PICTURES (owner, 2026-12-04: a recorded exception to AGENTS.md section 4). The press
 * that asked for the looks is the artist's turn this traces to; the pictures wait for that planner pass and are then drawn
 * by the same worker, one at a time, like any authorized proof: A's first four key frames, B's, C's, twelve new images at most
 * ("I should have had 4 images", the same day, of a story told in four seasons and shown as one picture of spring).
 * An older authorization still active for this film is ended first, so it can never make the press fail. Asked again for a
 * pass that already has its pictures authorized, it answers that one.
 */
export async function authorizeFilmLookPreviews(input: FilmLookPreviewRequest, overrides: Partial<DirectorProofDependencies> = {}): Promise<{ readonly authorizationId: string }> {
  const deps = { ...DEFAULTS, ...overrides }, binding = input.notes;
  const id = "director-proofs-" + createHash("sha256").update(`${input.projectId}:${input.requestId}`).digest("hex");
  if (deps.read(id)) return { authorizationId: id };
  const notes = deps.artifact(binding.artifactId);
  if (binding.projectId !== input.projectId || binding.stage !== "film-notes" || !sameArtifact(notes, binding) || notes.status !== "accepted")
    throw new PlanningError("Your story notes changed before the pictures could be arranged. Ask for new looks again.", 409);
  const stamp = now(), a: DirectorProofAuthorization = { schema: SCHEMA, authorizationId: id, projectId: input.projectId, requestId: input.requestId,
    userMessageId: input.userMessageId, binding, letters: FILM_LOOK_PREVIEW_LETTERS, maxNewRuns: FILM_LOOK_PICTURES_MAX, framesPerLook: FILM_LOOK_PICTURES_EACH,
    engine: storyboardConceptEngineDefault(currentRuntimePolicy().id), authorizationSha: "", status: "waiting-planner", usedRuns: 0, members: [],
    artifactId: null, plannerJobId: input.plannerJobId, error: null, createdAt: stamp, updatedAt: stamp };
  a.authorizationSha = identitySha(a);
  if (!deps.authorized(a)) throw new PlanningError("Pictures are drawn only for looks you asked for yourself.", 409);
  for (const { authorizationId } of deps.records(input.projectId)) {
    /* Read again: the worker may have moved it on while the one before it was stopping. */
    const older = deps.read(authorizationId);
    if (!older || !ACTIVE.has(older.status)) continue;
    if (older.plannerJobId === input.plannerJobId && older.status === "waiting-planner") return { authorizationId };
    await endAuthorization(older, "You asked for new looks.", deps);
  }
  if (!deps.save(a)) throw new PlanningError("This request was already recorded. Refresh its status.", 409);
  await deps.wake();
  return { authorizationId: id };
}

/** Called only by the canonical project conversation after journaling the artist's exact turn. */
export async function executeDirectorProofCommand(input: {
  projectId: string; requestId: string; userMessageId: string; binding?: DirectorDecisionBinding; command: ProofCommand;
}, overrides: Partial<DirectorProofDependencies> = {}): Promise<{ text: string; authorizationId?: string; stopped?: boolean }> {
  const deps = { ...DEFAULTS, ...overrides };
  if (input.command.kind === "cancel-proofs") {
    const a = deps.read(input.command.authorizationId);
    if (!a || a.projectId !== input.projectId) throw new PlanningError("That proof authorization belongs to another project or no longer exists.", 404);
    if (!ACTIVE.has(a.status)) return { text: `This proof group is already ${a.status}.`, authorizationId: a.authorizationId, stopped: true };
    await endAuthorization(a, "Cancelled by the artist.", deps);
    return { text: "I stopped this authorized proof group. Completed images are preserved.", authorizationId: a.authorizationId, stopped: true };
  }
  const command = input.command, binding = command.binding;
  if (binding.projectId !== input.projectId || !sameArtifact(deps.artifact(binding.artifactId), binding)) throw new PlanningError("The displayed planning version changed. Review the current proposal first.", 409);
  if (!Number.isSafeInteger(command.maxNewRuns) || command.maxNewRuns < 1 || command.maxNewRuns > 24
    || !command.letters.length || new Set(command.letters).size !== command.letters.length || command.letters.some(l => !["A", "B", "C"].includes(l))) throw new PlanningError("Authorize named directions and a budget of 1–24 new concept Runs.", 400);
  if (!["film-notes", "film-look"].includes(binding.stage)) throw new PlanningError("This visual-development authorization needs Film Notes or Film Pitches.", 409);
  const id = "director-proofs-" + createHash("sha256").update(`${input.projectId}:${input.requestId}`).digest("hex");
  const prior = deps.read(id); if (prior) return { text: `Your proof authorization is recorded: ${prior.usedRuns}/${prior.maxNewRuns} of its new-image budget is committed.`, authorizationId: id };
  if (deps.records(input.projectId).some(a => ACTIVE.has(a.status))) throw new PlanningError("A visual-development authorization is already active for this project.", 409);
  const artifact = deps.artifact(binding.artifactId)!;
  if (binding.stage === "film-notes" && artifact.status !== "accepted") throw new PlanningError("Review and accept these exact Film Notes through the story gate first.", 409);
  if (binding.stage === "film-look") await deps.validate(input.projectId, binding.artifactId, command.letters);
  const stamp = now(); const a: DirectorProofAuthorization = { schema: SCHEMA, authorizationId: id, projectId: input.projectId,
    requestId: input.requestId, userMessageId: input.userMessageId, binding, letters: command.letters,
    maxNewRuns: command.maxNewRuns, engine: command.engine ?? storyboardConceptEngineDefault(currentRuntimePolicy().id), authorizationSha: "",
    status: "authorized", usedRuns: 0, members: [], artifactId: binding.stage === "film-look" ? binding.artifactId : null,
    plannerJobId: null, error: null, createdAt: stamp, updatedAt: stamp };
  a.authorizationSha = identitySha(a);
  if (!deps.authorized(a)) throw new PlanningError("An explicit artist turn is required to authorize GPU concept proofs.", 409);
  if (!deps.save(a)) throw new PlanningError("This authorization was already recorded. Refresh its status.", 409);
  if (binding.stage === "film-notes") {
    try {
      const current = deps.versions(input.projectId, "film.look", "").find(v => ["draft", "accepted"].includes(v.status));
      if (current) deps.save(changed(a, { artifactId: current.id }), a);
      else { const plannerJobId = await deps.queuePitches(input.projectId); deps.save(changed(a, { status: "waiting-planner", plannerJobId }), a); }
    } catch (error) { deps.save(changed(a, { status: "blocked", error: error instanceof Error ? error.message : String(error) }), a); throw error; }
  }
  await deps.wake();
  return { text: `I recorded your visual-development authorization: ${command.letters.join("/")} concept proofs, at most ${command.maxNewRuns} new GPU Runs. Matching existing images will be reused. These concepts do not bind approved character identity photographs.`, authorizationId: id };
}

/** One bounded successor, invoked by the existing GPU worker's admission reconciliation. No separate loop or timer. */
export async function advanceDirectorProofAuthorizations(
  stillOwnsWorker: () => boolean,
  overrides: Partial<DirectorProofDependencies> = {},
): Promise<void> {
  const deps = { ...DEFAULTS, ...overrides };
  const records = deps.records();
  /* One film's planner pass still running never holds back another film whose looks are ready. */
  const writing = (row: DirectorProofAuthorization) => { const job = row.plannerJobId ? deps.plannerJob(row.plannerJobId) : null; return !!job && ["queued", "running"].includes(job.status); };
  const a = records.find(row => ACTIVE.has(row.status) && row.status !== "waiting-planner")
    ?? records.find(row => row.status === "waiting-planner" && !writing(row));
  if (!a || !stillOwnsWorker()) return;
  const stop = (status: string, error: string) => { if (stillOwnsWorker()) deps.save(changed(a, { status, error }), a); };
  if (!deps.authorized(a)) { stop("blocked", "The recorded artist authorization is missing or invalid."); return; }
  try {
    const bound = deps.artifact(a.binding.artifactId);
    if (!sameArtifact(bound, a.binding)) { stop("blocked", "The authorized story or proposal changed; no further proof was admitted."); return; }
    const project = await deps.project(a.projectId); if (!project) { stop("blocked", "The project was removed."); return; }
    if (a.status === "waiting-planner") {
      const job = a.plannerJobId ? deps.plannerJob(a.plannerJobId) : null;
      if (!job || ["failed", "cancelled"].includes(job.status)) { stop("blocked", job?.error ?? "The authorized planning job is unavailable."); return; }
      if (job.status !== "done") return;
      if (!job.artifactId) { stop("blocked", "The planning job finished without a proposal."); return; }
      if (stillOwnsWorker()) deps.save(changed(a, { status: "authorized", artifactId: job.artifactId }), a); return;
    }
    if (!a.artifactId) { stop("blocked", "No exact Film Pitches artifact is bound."); return; }
    const current = deps.versions(a.projectId, "film.look", "").find(v => ["draft", "accepted"].includes(v.status));
    /* Choosing one of these looks records the same looks as a new version: their pictures are still the ones asked for. */
    if (a.framesPerLook !== undefined && current && current.id !== a.artifactId && current.metrics?.chosenFrom === a.artifactId) {
      if (stillOwnsWorker()) deps.save(changed(a, { artifactId: current.id }), a); return;
    }
    if (current?.id !== a.artifactId) { stop("blocked", "A newer proposal replaced the authorized version."); return; }
    await deps.validate(a.projectId, a.artifactId, a.letters);
    if (!stillOwnsWorker()) return;
    if (!a.members.length) {
      const members: Member[] = [];
      for (const letter of a.letters) {
        const ids = (await deps.prepare(a.projectId, a.artifactId, letter, a.engine)).slice(0, a.framesPerLook);
        const board = await deps.board(a.projectId);
        for (const [frameIndex, conceptId] of ids.entries()) {
          const concept = board?.concepts?.find(c => c.id === conceptId);
          if (!concept) throw new PlanningError("A prepared proof concept disappeared.", 409);
          members.push({ conceptId, letter, frameIndex, sourceSha: sourceSha(a.projectId, concept), runId: null, charged: false, admissionStartedAt: null, completed: false });
        }
      }
      if (members.length > 24) throw new PlanningError("The proposal exceeds this bounded concept phase.", 409);
      if (stillOwnsWorker()) deps.save(changed(a, { status: "ready", members }), a); return;
    }
    const board = await deps.board(a.projectId);
    for (const [index, member] of a.members.entries()) {
      if (member.completed) continue;
      const concept = board?.concepts?.find(c => c.id === member.conceptId);
      if (!concept || sourceSha(a.projectId, concept) !== member.sourceSha) { stop("blocked", "A concept's authorized inputs changed."); return; }
      const active = deps.active(member.conceptId), remembered = member.runId ? deps.job(member.runId) : null;
      const recovered = !member.runId && member.admissionStartedAt ? deps.latest(member.conceptId) : null;
      const job = remembered ?? active ?? (recovered && recovered.createdAt >= member.admissionStartedAt! ? recovered : null);
      const updateMember = (patch: Partial<Member>, extra: Partial<DirectorProofAuthorization> = {}) => {
        const members = a.members.map((m, at) => at === index ? { ...m, ...patch } : m);
        return changed(a, { members, ...extra });
      };
      if (job) {
        if (!sameRun(job, member, a.projectId)) { stop("blocked", "An existing Run has different proof inputs."); return; }
        if (["admitting", "queued", "claimed", "running"].includes(job.status)) {
          if (stillOwnsWorker() && member.runId !== job.id) deps.save(updateMember({ runId: job.id }, { status: "running" }), a);
          return;
        }
        if (job.status !== "succeeded") { stop(workflowPackageTerminalKind(job.result) === WORKFLOW_PACKAGE_GUARDIAN_REFUSED_KIND ? "guardian-refused" : "failed", job.lastError ?? "A proof Run stopped or failed. No successor was admitted."); return; }
      }
      if (concept.art?.sourceSha256 === member.sourceSha && (!job || concept.art.runId === job.id)) {
        if (stillOwnsWorker()) deps.save(updateMember({ completed: true, runId: concept.art.runId }, { status: "ready" }), a); return;
      }
      if (job) { stop("failed", "A completed Run has no matching adopted concept image."); return; }
      if (concept.renderError) { stop("failed", concept.renderError); return; }
      if (!member.charged) {
        if (a.usedRuns >= deps.budget(a).effectiveMaxNewRuns) { stop("budget-exhausted", "The authorized new-Run budget is exhausted; existing images are preserved."); return; }
        if (stillOwnsWorker()) deps.save(updateMember({ charged: true, admissionStartedAt: now() }, { usedRuns: a.usedRuns + 1, status: "admitting" }), a); return;
      }
      const permitted = () => stillOwnsWorker() && deps.read(a.authorizationId)?.status === "admitting"
        && planningSha(planningJsonValue(deps.read(a.authorizationId))) === planningSha(planningJsonValue(a)) && deps.authorized(a);
      if (!permitted()) return;
      const runId = await deps.admit(a.projectId, member.conceptId, permitted);
      if (!runId) throw new PlanningError("The admission returned no durable concept Run identity.", 409);
      if (permitted()) deps.save(updateMember({ runId }, { status: "running" }), a); return;
    }
    if (stillOwnsWorker()) deps.save(changed(a, { status: "completed", error: null }), a);
  } catch (error) { stop("blocked", error instanceof Error ? error.message : String(error)); }
}

/** Lets the same worker perform the next metadata step before declaring itself idle. */
export function directorProofWorkReady(): boolean {
  return readRecords().some(a => ACTIVE.has(a.status) && a.status !== "waiting-planner");
}

export function directorProofAwaitingPlanner(jobId: string): boolean {
  return readRecords().some(a => a.status === "waiting-planner" && a.plannerJobId === jobId);
}
