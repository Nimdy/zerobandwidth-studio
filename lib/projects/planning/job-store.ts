import "server-only";
import { randomUUID } from "node:crypto";
import { cockpitDb } from "@/lib/server/sqlite";
import { serverShuttingDown } from "@/lib/server/shutdown";
import { readExistingCockpitDb } from "@/lib/server/sqlite-read-only";
import { PlanningError, planningTransaction } from "@/lib/projects/planning/artifact-store";
import { normalizePlanningNote, planningBaseInput, planningGuidanceInput, type PlanningJob, type PlanningJobStatus } from "@/lib/projects/planning/staleness";

/**
 * THE PLANNING JOB TABLE (design §3.1, owner decision D13): a CPU queue of
 * its own, outside `cockpit_jobs`.
 *
 * Not a GPU claim loop and not a second one: nothing here reserves the card,
 * takes the heavy-work lock or enters the destructive-admission fences, which
 * read `cockpit_jobs` only. That is the point — a plan runs for hours, and
 * those fences would refuse every character, location and song edit for all
 * of them. `/api/queue` lists these rows so a person still sees them before
 * a sync.
 *
 * Liveness is the runner's heartbeat, not the brain's stream: at `-np 1` a
 * request queued behind another sends nothing for minutes, and that silence
 * is not death.
 */

interface JobRow {
  id: string;
  project_id: string;
  stage: string;
  key: string;
  inputs_sha: string;
  pass_version: string;
  status: string;
  runner_id: string | null;
  heartbeat_at: string | null;
  attempts: number;
  artifact_id: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
  fresh?: number | null;
  note?: string | null;
  base_artifact_id?: string | null;
}

function rowToJob(row: JobRow): PlanningJob {
  return {
    id: row.id,
    projectId: row.project_id,
    stage: row.stage,
    key: row.key,
    inputsSha: row.inputs_sha,
    passVersion: row.pass_version,
    status: row.status as PlanningJobStatus,
    runnerId: row.runner_id,
    heartbeatAt: row.heartbeat_at,
    attempts: Number(row.attempts),
    artifactId: row.artifact_id,
    error: row.error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    fresh: Number(row.fresh ?? 0) === 1,
    note: normalizePlanningNote(row.note),
    baseArtifactId: row.base_artifact_id ?? null,
  };
}

export function getPlanningJob(id: string): PlanningJob | null {
  const row = cockpitDb().prepare("SELECT * FROM planning_jobs WHERE id = ?").get(id) as JobRow | undefined;
  return row ? rowToJob(row) : null;
}

/** Newest first. */
export function listPlanningJobs(
  projectId: string,
  filter: { stage?: string; key?: string; limit?: number } = {},
): PlanningJob[] {
  const where = ["project_id = ?"];
  const values: unknown[] = [projectId];
  if (filter.stage !== undefined) {
    where.push("stage = ?");
    values.push(filter.stage);
  }
  if (filter.key !== undefined) {
    where.push("key = ?");
    values.push(filter.key);
  }
  values.push(Math.max(1, Math.min(filter.limit ?? 50, 500)));
  return (cockpitDb()
    .prepare(`SELECT * FROM planning_jobs WHERE ${where.join(" AND ")} ORDER BY created_at DESC, rowid DESC LIMIT ?`)
    .all(...values) as JobRow[]).map(rowToJob);
}

/** All immutable request sources, including failed/cancelled jobs; never the UI's 500-row window. */
export function planningGuidanceSourceShas(projectId: string): ReadonlyMap<string, string> {
  const sources = new Map<string, string>();
  const rows = cockpitDb().prepare("SELECT stage, key, note FROM planning_jobs WHERE project_id = ? AND note IS NOT NULL")
    .all(projectId) as { stage: string; key: string; note: string }[];
  for (const row of rows) {
    const guidance = planningGuidanceInput(row.stage, row.key, row.note);
    if (guidance) sources.set(guidance.ref, guidance.sha);
  }
  return sources;
}

/**
 * Every version a correction of this project revised, as its recorded input (`planningBaseInput`) -> that version's
 * content sha. Like guidance, immutable history: a recorded version's content never changes, so a revision is never
 * stale on its base, and the resolver reads every job, never the UI's 500-row window.
 */
export function planningBaseSourceShas(projectId: string): ReadonlyMap<string, string> {
  const sources = new Map<string, string>();
  const rows = cockpitDb().prepare(
    `SELECT DISTINCT artifact.id AS id, artifact.content_sha AS content_sha FROM planning_jobs AS job
     JOIN planning_artifacts AS artifact ON artifact.id = job.base_artifact_id AND artifact.project_id = job.project_id
     WHERE job.project_id = ? AND job.base_artifact_id IS NOT NULL`,
  ).all(projectId) as { id: string; content_sha: string }[];
  for (const row of rows) {
    const input = planningBaseInput({ id: row.id, contentSha: row.content_sha });
    if (input) sources.set(input.ref, input.sha);
  }
  return sources;
}

/** Queued and running jobs across every project, oldest first: what `/api/queue` shows. */
export function listActivePlanningJobs(): PlanningJob[] {
  return (cockpitDb()
    .prepare(`SELECT * FROM planning_jobs WHERE status IN ('queued', 'running') ORDER BY created_at ASC, rowid ASC`)
    .all() as JobRow[]).map(rowToJob);
}

/** GET projection of every active project pass, including internal specialist jobs. */
export function readActivePlanningJobsForProjectReadOnly(projectId: string): { readonly jobs: readonly PlanningJob[]; readonly error: string | null } {
  try {
    const jobs = readExistingCockpitDb(db => (db.prepare(
      "SELECT * FROM planning_jobs WHERE project_id = ? AND status IN ('queued', 'running') ORDER BY created_at ASC, rowid ASC",
    ).all(projectId) as unknown as JobRow[]).map(rowToJob));
    return jobs === null ? {jobs:[],error:"The existing planning job ledger is unavailable."} : {jobs,error:null};
  } catch (error) {
    return {jobs:[],error:error instanceof Error ? error.message : "The existing planning job ledger could not be read."};
  }
}

export function activePlanningJob(projectId: string, stage: string, key: string): PlanningJob | null {
  const row = cockpitDb()
    .prepare(
      `SELECT * FROM planning_jobs
       WHERE project_id = ? AND stage = ? AND key = ? AND status IN ('queued', 'running')`,
    )
    .get(projectId, stage, key) as JobRow | undefined;
  return row ? rowToJob(row) : null;
}

/** Queue one pass. Refused while the same (project, stage, key) is already queued or running. */
export function createPlanningJob(input: {
  projectId: string;
  stage: string;
  key: string;
  inputsSha: string;
  passVersion: string;
  /** A new take: run even when a version already answers these inputs (the runner skips its reuse link). */
  fresh?: boolean;
  /** Frozen at admission. Later activity or another request never changes this job's prompt. */
  note?: string | null;
  /** The recorded version this pass revises, checked by the caller (`queuePlanningRun`); frozen at admission like the note. */
  baseArtifactId?: string | null;
  /** Internal one-completion requests observe their original job, including terminal rows. */
  reuseExisting?: boolean;
}): PlanningJob {
  const note = normalizePlanningNote(input.note);
  return planningTransaction(() => {
    if (input.reuseExisting) {
      const existing = listPlanningJobs(input.projectId, { stage: input.stage, key: input.key, limit: 1 })[0];
      if (existing) return existing;
    }
    const active = activePlanningJob(input.projectId, input.stage, input.key);
    if (active) {
      throw new PlanningError(
        `${input.stage}${input.key ? ` (${input.key})` : ""} is already ${active.status} as planning job ${active.id}.`,
        409,
      );
    }
    const id = randomUUID();
    const ts = new Date().toISOString();
    cockpitDb().prepare(
      `INSERT INTO planning_jobs (
         id, project_id, stage, key, inputs_sha, pass_version, status, attempts, created_at, updated_at, fresh, note, base_artifact_id
       ) VALUES (?, ?, ?, ?, ?, ?, 'queued', 0, ?, ?, ?, ?, ?)`,
    ).run(id, input.projectId, input.stage, input.key, input.inputsSha, input.passVersion, ts, ts, input.fresh ? 1 : 0, note, input.baseArtifactId ?? null);
    return getPlanningJob(id)!;
  });
}

/**
 * Stop one job from the queue. A queued job never starts; a running one is
 * marked cancelled at once, and the runner's fenced write then finds it no
 * longer running and discards whatever the pass returns.
 */
export function cancelPlanningJob(id: string): PlanningJob | null {
  return planningTransaction(() => {
    const job = getPlanningJob(id);
    if (!job) return null;
    if (job.status !== "queued" && job.status !== "running") return job;
    cockpitDb().prepare(
      `UPDATE planning_jobs SET status = 'cancelled', error = ?, updated_at = ?
       WHERE id = ? AND status IN ('queued', 'running')`,
    ).run("Cancelled from the work queue.", new Date().toISOString(), id);
    return getPlanningJob(id);
  });
}

/* ------------------------------------------------------------------------ *
 * The runner's own transitions. Every write after the claim is FENCED on
 * (id, runner_id, status = 'running'), so a runner that lost its job — to a
 * cancel, or to a restart that re-queued it for another runner — cannot write.
 * ------------------------------------------------------------------------ */

/**
 * Put back running jobs whose runner stopped heartbeating (Next was killed or
 * restarted mid-pass). A job that has already been started `maxAttempts` times
 * fails instead of looping forever on a pass that takes the process down.
 */
export function requeueExpiredPlanningJobs(
  expiredBefore: string,
  maxAttempts: number,
): { requeued: string[]; failed: string[] } {
  return planningTransaction(() =>
    requeueRunningRows(
      cockpitDb()
        .prepare(
          `SELECT id, attempts FROM planning_jobs
           WHERE status = 'running' AND (heartbeat_at IS NULL OR heartbeat_at < ?)`,
        )
        .all(expiredBefore) as { id: string; attempts: number }[],
      maxAttempts,
    ));
}

/**
 * Put back jobs THIS runner still marks running although it is running
 * nothing: a settle that threw (the store refused the write twice) left the
 * row behind. Its heartbeat is fresh, so the expiry above would not see it
 * for a minute, and `liveForeign` skips the runner's own id -- without this
 * the job sat 'running' with nothing scheduled to finish it, and the run
 * button answered 409 (review, 2026-09-24). Only called between jobs, when
 * the runner holds none.
 */
export function requeueOwnOrphanedPlanningJobs(
  runnerId: string,
  maxAttempts: number,
): { requeued: string[]; failed: string[] } {
  return planningTransaction(() =>
    requeueRunningRows(
      cockpitDb()
        .prepare(`SELECT id, attempts FROM planning_jobs WHERE status = 'running' AND runner_id = ?`)
        .all(runnerId) as { id: string; attempts: number }[],
      maxAttempts,
    ));
}

function requeueRunningRows(
  rows: readonly { id: string; attempts: number }[],
  maxAttempts: number,
): { requeued: string[]; failed: string[] } {
  const db = cockpitDb();
  const ts = new Date().toISOString();
  const requeued: string[] = [];
  const failed: string[] = [];
  for (const row of rows) {
    if (Number(row.attempts) >= maxAttempts) {
      db.prepare(
        `UPDATE planning_jobs SET status = 'failed', error = ?, runner_id = NULL, updated_at = ?
         WHERE id = ? AND status = 'running'`,
      ).run(
        `The runner stopped during this pass ${row.attempts} times; not retried again.`,
        ts,
        row.id,
      );
      failed.push(row.id);
    } else {
      db.prepare(
        `UPDATE planning_jobs SET status = 'queued', runner_id = NULL, heartbeat_at = NULL, updated_at = ?
         WHERE id = ? AND status = 'running'`,
      ).run(ts, row.id);
      requeued.push(row.id);
    }
  }
  return { requeued, failed };
}

/** A job another runner is still heartbeating. */
export function liveForeignPlanningJob(runnerId: string, freshAfter: string): PlanningJob | null {
  const row = cockpitDb()
    .prepare(
      `SELECT * FROM planning_jobs
       WHERE status = 'running' AND runner_id IS NOT ? AND heartbeat_at >= ?
       ORDER BY created_at ASC LIMIT 1`,
    )
    .get(runnerId, freshAfter) as JobRow | undefined;
  return row ? rowToJob(row) : null;
}

/**
 * Take the oldest queued job whose stage is registered in this process.
 *
 * ONE PASS AT A TIME, ACROSS PROCESSES TOO: the check for a job another
 * runner is still heartbeating is made INSIDE this IMMEDIATE transaction, so
 * two processes cannot both see none and each claim one. When there is one,
 * nothing is claimed and it is returned as `foreign`.
 *
 * A job whose stage has not registered is left queued, untouched and
 * unattempted: after a restart the runner can drain before a lazily loaded
 * stage module has run, and failing the job then turned "a sync costs one
 * pass, which resumes" into "a sync fails every queued pass" (review,
 * 2026-09-24). The registry wakes the runner when the stage arrives.
 */
export function claimNextPlanningJob(
  runnerId: string,
  scope: { readonly stages: readonly string[]; readonly foreignFreshAfter: string },
): { job: PlanningJob | null; foreign: PlanningJob | null } {
  // Stopping: the pass stays queued and the next server's runner claims it (lib/server/shutdown.ts).
  if (serverShuttingDown()) return { job: null, foreign: null };
  return planningTransaction(() => {
    const db = cockpitDb();
    const foreign = liveForeignPlanningJob(runnerId, scope.foreignFreshAfter);
    if (foreign) return { job: null, foreign };
    if (!scope.stages.length) return { job: null, foreign: null };
    const next = db
      .prepare(
        `SELECT id FROM planning_jobs
         WHERE status = 'queued' AND stage IN (${scope.stages.map(() => "?").join(", ")})
         ORDER BY created_at ASC, rowid ASC LIMIT 1`,
      )
      .get(...scope.stages) as { id: string } | undefined;
    if (!next) return { job: null, foreign: null };
    const ts = new Date().toISOString();
    db.prepare(
      `UPDATE planning_jobs
       SET status = 'running', runner_id = ?, heartbeat_at = ?, attempts = attempts + 1, error = NULL, updated_at = ?
       WHERE id = ? AND status = 'queued'`,
    ).run(runnerId, ts, ts, next.id);
    return { job: getPlanningJob(next.id), foreign: null };
  });
}

/**
 * Give a claimed job back to the queue without counting the attempt: its
 * stage unregistered between the claim and the run (a hot reload). Fenced
 * like every runner write.
 */
export function releasePlanningJob(id: string, runnerId: string): boolean {
  return planningTransaction(() =>
    cockpitDb()
      .prepare(
        `UPDATE planning_jobs
         SET status = 'queued', runner_id = NULL, heartbeat_at = NULL, attempts = max(attempts - 1, 0), updated_at = ?
         WHERE id = ? AND runner_id = ? AND status = 'running'`,
      )
      .run(new Date().toISOString(), id, runnerId).changes === 1);
}

export function heartbeatPlanningJob(id: string, runnerId: string): boolean {
  const ts = new Date().toISOString();
  return cockpitDb()
    .prepare(
      `UPDATE planning_jobs SET heartbeat_at = ?, updated_at = ?
       WHERE id = ? AND runner_id = ? AND status = 'running'`,
    )
    .run(ts, ts, id, runnerId).changes === 1;
}

/** Record what the pass is actually being run with (inputs are re-read when it starts, not when it was queued). */
export function noteRunningPlanningJobInputs(
  id: string,
  runnerId: string,
  inputsSha: string,
  passVersion: string,
): boolean {
  return cockpitDb()
    .prepare(
      `UPDATE planning_jobs SET inputs_sha = ?, pass_version = ?, updated_at = ?
       WHERE id = ? AND runner_id = ? AND status = 'running'`,
    )
    .run(inputsSha, passVersion, new Date().toISOString(), id, runnerId).changes === 1;
}

/**
 * Settle a job this runner holds. For use INSIDE `planningTransaction`, so the
 * artifact insert and this update commit together; returns false (and the
 * caller rolls back) when the runner no longer holds the job.
 */
export function settlePlanningJobInTransaction(
  id: string,
  runnerId: string,
  outcome: { status: "done"; artifactId: string } | { status: "failed"; error: string },
): boolean {
  const ts = new Date().toISOString();
  return cockpitDb()
    .prepare(
      `UPDATE planning_jobs SET status = ?, artifact_id = ?, error = ?, updated_at = ?
       WHERE id = ? AND runner_id = ? AND status = 'running'`,
    )
    .run(
      outcome.status,
      outcome.status === "done" ? outcome.artifactId : null,
      outcome.status === "failed" ? outcome.error : null,
      ts,
      id,
      runnerId,
    ).changes === 1;
}
