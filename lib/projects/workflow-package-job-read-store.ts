import "server-only";

import type {
  JobRecord,
  JobStatus,
  WorkflowPackageProjectResourceScope,
} from "@/lib/projects/gpu-job-store";
import {
  readExistingCockpitDb,
  type ReadOnlySqliteDatabase,
} from "@/lib/server/sqlite-read-only";

interface JobRow {
  id: string;
  kind: JobRecord["kind"];
  job_class: "gpu" | "cpu";
  status: JobStatus;
  project_id: string;
  resource_type: string | null;
  resource_id: string | null;
  shot_id: string | null;
  stage: "keyframe" | "clip" | null;
  parent_id: string | null;
  mode: JobRecord["mode"];
  payload_json: string;
  result_json: string;
  prompt_id: string | null;
  attempts: number;
  last_error: string | null;
  stop_requested: 0 | 1;
  lease_owner: string | null;
  lease_expires_at: string | null;
  worker_generation: number | null;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  finished_at: string | null;
}

export type WorkflowPackageJobReadScope = WorkflowPackageProjectResourceScope;

export interface WorkflowPackageLibraryResourceReadScope {
  readonly resourceType: string;
  readonly resourceId: string;
}

export interface WorkflowPackageJobReadProjection {
  readonly active: JobRecord | null;
  readonly latest: JobRecord | null;
  /** A GET-visible capability failure; callers must hold instead of guessing. */
  readonly error: string | null;
}

export interface JobByIdReadProjection {
  readonly job: JobRecord | null;
  /** A GET-visible capability failure; callers must hold instead of guessing. */
  readonly error: string | null;
}

const EMPTY_PROJECTION: WorkflowPackageJobReadProjection = Object.freeze({
  active: null,
  latest: null,
  error: null,
});

const EMPTY_JOB_BY_ID: JobByIdReadProjection = Object.freeze({
  job: null,
  error: null,
});

interface ParsedObject {
  readonly value: Record<string, unknown>;
  readonly error: string | null;
}

function parseObject(value: string, column: "payload_json" | "result_json"): ParsedObject {
  try {
    const parsed = JSON.parse(value || "{}") as unknown;
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
      return { value: parsed as Record<string, unknown>, error: null };
    }
  } catch {
    // The immutable row is projected below as opaque evidence. GET never
    // repairs or rewrites historical JSON.
  }
  return {
    value: {},
    error: `The durable Workflow Package Run ${column} is not a JSON object.`,
  };
}

function rowToJob(row: JobRow): JobRecord {
  const payload = parseObject(row.payload_json, "payload_json");
  const result = parseObject(row.result_json, "result_json");
  const readError = [payload.error, result.error].filter(Boolean).join(" ");
  const opaque = readError
    ? { workflowPackageReadError: readError }
    : null;
  return {
    id: row.id,
    kind: row.kind,
    jobClass: row.job_class,
    status: row.status,
    projectId: row.project_id,
    resourceType: row.resource_type,
    resourceId: row.resource_id,
    shotId: row.shot_id,
    stage: row.stage,
    parentId: row.parent_id,
    mode: row.mode,
    // A malformed result also invalidates the projected payload on purpose:
    // the server's existing payload contract then holds this exact Run before
    // it can be presented as queued/running/succeeded evidence.
    payload: opaque ?? payload.value,
    result: opaque ?? result.value,
    promptId: row.prompt_id,
    attempts: row.attempts,
    lastError: row.last_error,
    stopRequested: row.stop_requested === 1,
    leaseOwner: row.lease_owner,
    leaseExpiresAt: row.lease_expires_at,
    workerGeneration: row.worker_generation,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
  };
}

function tableExists(db: ReadOnlySqliteDatabase): boolean {
  return Boolean(db.prepare(
    "SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'cockpit_jobs' LIMIT 1",
  ).get());
}

const REQUIRED_JOB_COLUMNS = [
  "id",
  "kind",
  "job_class",
  "status",
  "project_id",
  "resource_type",
  "resource_id",
  "shot_id",
  "stage",
  "parent_id",
  "mode",
  "payload_json",
  "result_json",
  "prompt_id",
  "attempts",
  "last_error",
  "stop_requested",
  "lease_owner",
  "lease_expires_at",
  "worker_generation",
  "created_at",
  "updated_at",
  "started_at",
  "finished_at",
] as const;

function missingRequiredColumns(db: ReadOnlySqliteDatabase): string[] {
  const present = new Set(
    db.prepare("PRAGMA table_info('cockpit_jobs')")
      .all()
      .map((row) => (
        row !== null
        && typeof row === "object"
        && typeof (row as { name?: unknown }).name === "string"
          ? (row as { name: string }).name
          : ""
      )),
  );
  return REQUIRED_JOB_COLUMNS.filter((column) => !present.has(column));
}

function schemaCapabilityError(db: ReadOnlySqliteDatabase): string | null {
  const missingColumns = missingRequiredColumns(db);
  return missingColumns.length > 0
    ? "Cockpit Run projection requires an explicit schema migration; "
      + `cockpit_jobs is missing: ${missingColumns.join(", ")}. GET made no changes.`
    : null;
}

/**
 * Read one existing durable Run without opening the writable singleton. This
 * is the status-route identity probe for every job kind, so a GET never has to
 * migrate SQLite merely to learn whether a Run is a Workflow Package.
 */
export function readJobByIdReadOnly(id: string): JobByIdReadProjection {
  return readExistingCockpitDb((db) => {
    if (!tableExists(db)) return EMPTY_JOB_BY_ID;
    const error = schemaCapabilityError(db);
    if (error) return { job: null, error };
    const row = db.prepare(
      "SELECT * FROM cockpit_jobs WHERE id = ? LIMIT 1",
    ).get(id) as JobRow | undefined;
    return { job: row ? rowToJob(row) : null, error: null };
  }) ?? EMPTY_JOB_BY_ID;
}

/** One batched observation for the project display; no schema initialization. */
export function readActiveRenderJobsForProjectReadOnly(projectId: string): {
  readonly jobs: readonly JobRecord[];
  readonly error: string | null;
} {
  return readExistingCockpitDb((db) => {
    if (!tableExists(db)) return { jobs: [], error: null };
    const error = schemaCapabilityError(db);
    if (error) return { jobs: [], error };
    const rows = db.prepare(
      `SELECT * FROM cockpit_jobs WHERE project_id = ? AND job_class = 'gpu'
       AND kind IN ('render-stage', 'render-chain', 'workflow-package')
       AND status IN ('admitting', 'queued', 'claimed', 'running')`,
    ).all(projectId) as JobRow[];
    return { jobs: rows.map(rowToJob), error: null };
  }) ?? { jobs: [], error: null };
}

/**
 * Read the exact active/latest Workflow Package Runs for a durable owner.
 * This is the GET read model: it never initializes or migrates Cockpit SQLite.
 */
export function readWorkflowPackageJobsForScope(
  scope: WorkflowPackageJobReadScope,
): WorkflowPackageJobReadProjection {
  return readExistingCockpitDb((db) => {
    if (!tableExists(db)) return EMPTY_PROJECTION;
    const error = schemaCapabilityError(db);
    if (error) {
      return {
        active: null,
        latest: null,
        error,
      };
    }

    const values = [
      scope.projectId,
      scope.shotId,
      scope.stage,
      scope.resourceType,
      scope.resourceId,
    ];
    const exactScope = `kind = 'workflow-package'
      AND project_id = ?
      AND shot_id IS ?
      AND stage IS ?
      AND resource_type = ?
      AND resource_id = ?`;
    const active = db.prepare(
      `SELECT * FROM cockpit_jobs
       WHERE ${exactScope}
         AND status IN ('admitting', 'queued', 'claimed', 'running')
       ORDER BY created_at DESC, rowid DESC LIMIT 1`,
    ).get(...values) as JobRow | undefined;
    const latest = db.prepare(
      `SELECT * FROM cockpit_jobs
       WHERE ${exactScope}
       ORDER BY created_at DESC, rowid DESC LIMIT 1`,
    ).get(...values) as JobRow | undefined;
    return {
      active: active ? rowToJob(active) : null,
      latest: latest ? rowToJob(latest) : null,
      error: null,
    };
  }) ?? EMPTY_PROJECTION;
}

/**
 * Read the active/latest Workflow Package Run for one reusable-library
 * resource without opening the writable SQLite singleton. Library resources
 * intentionally have no Shot or stage identity.
 */
export function readWorkflowPackageJobsForLibraryResource(
  scope: WorkflowPackageLibraryResourceReadScope,
): WorkflowPackageJobReadProjection {
  return readExistingCockpitDb((db) => {
    if (!tableExists(db)) return EMPTY_PROJECTION;
    const error = schemaCapabilityError(db);
    if (error) {
      return { active: null, latest: null, error };
    }
    const values = [scope.resourceType, scope.resourceId];
    const exactScope = `kind = 'workflow-package'
      AND project_id = '__library__'
      AND shot_id IS NULL
      AND stage IS NULL
      AND resource_type = ?
      AND resource_id = ?`;
    const active = db.prepare(
      `SELECT * FROM cockpit_jobs
       WHERE ${exactScope}
         AND status IN ('admitting', 'queued', 'claimed', 'running')
       ORDER BY created_at DESC, rowid DESC LIMIT 1`,
    ).get(...values) as JobRow | undefined;
    const latest = db.prepare(
      `SELECT * FROM cockpit_jobs
       WHERE ${exactScope}
       ORDER BY created_at DESC, rowid DESC LIMIT 1`,
    ).get(...values) as JobRow | undefined;
    return {
      active: active ? rowToJob(active) : null,
      latest: latest ? rowToJob(latest) : null,
      error: null,
    };
  }) ?? EMPTY_PROJECTION;
}

/**
 * Every Run this project owns, in any status, with when it last changed: the Director's refusal digest compares it
 * before and after a command, so a Run admitted and then refused or stopped is never read as "nothing was written"
 * (`lib/director/command-evidence.ts`). Read-only; null when the ledger cannot be read.
 */
export function readProjectJobStatesReadOnly(projectId: string): readonly { readonly id: string; readonly status: string; readonly updatedAt: string }[] | null {
  return readExistingCockpitDb((db) => {
    if (!tableExists(db)) return [];
    if (schemaCapabilityError(db)) return null;
    const rows = db.prepare("SELECT id, status, updated_at FROM cockpit_jobs WHERE project_id = ? ORDER BY id").all(projectId) as { id: string; status: string; updated_at: string }[];
    return rows.map(row => ({ id: row.id, status: row.status, updatedAt: row.updated_at }));
  }) ?? [];
}
