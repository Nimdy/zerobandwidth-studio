import "server-only";
import { reserveProductionClipInCurrentTransaction, type DirectorClipAdmissionAuthorization } from "@/lib/director/execution-budget";
import { assertDirectorMotionTestSnapshot, type DirectorMotionTestProposal } from "@/lib/director/motion-render-proposal";
import { randomUUID } from "node:crypto";
import { types as utilTypes } from "node:util";
import { cockpitDb } from "@/lib/server/sqlite";
import { serverShuttingDown } from "@/lib/server/shutdown";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import {
  assertWorkflowModelDependencyVerificationMatchesManifest,
  parseWorkflowModelDependencyVerification,
  snapshotWorkflowModelDependencyManifest,
} from "@/lib/comfy/workflow-model-dependencies";
import { emitTrace } from "@/lib/trace/runtime";
import { updateRenderAttemptFromJob, telemetryDeadLetter } from "@/lib/qa/intelligence";
import type {
  RenderBatchMode,
  RenderBatchState,
} from "@/lib/projects/render-batch-plan";
import type { RenderLane } from "@/lib/projects/types";
import {
  parseLtxReferenceJobSnapshot,
  type LtxReferenceJobSnapshot,
} from "@/lib/projects/ltx-reference-snapshot";
import { assertNoDestructiveMaintenance } from "@/lib/projects/maintenance-lock";
import { GENERATION_RECEIPT_LINKS } from "@/lib/receipts/types";
import { startLtxReferenceGenerationReceipt } from "@/lib/receipts/ltx-reference";

export type JobKind =
  | "render-batch"
  | "render-stage"
  | "render-chain"
  | "audio-separation"
  | "motion-polish"
  | "character-description"
  | "scene-builder-analysis"
  | "scene-builder-shot-plan"
  | "workflow-package"
  /** A LoRA training attempt (issue #181): a trainer process outside ComfyUI, claimed by the one GPU worker. */
  | "training"
  /** CPU forensic analyses serialize through this worker because Spark RAM is shared. */
  | "forensic-analysis"
  /**
   * A Riemann Engine (ZRE) task: an owned child process outside ComfyUI, claimed by the one GPU worker. Its row is
   * `job_class='gpu'` to share the serialized unified-memory lane; what executes is its frozen spec's executionClass.
   */
  | "riemann-task";
export type JobClass = "gpu" | "cpu";
export type JobStatus =
  | "admitting"
  | "queued"
  | "claimed"
  | "running"
  | "succeeded"
  | "failed"
  | "stopped";

/** Compatibility owner for reusable-library Runs in the legacy project column. */
export const WORKFLOW_PACKAGE_LIBRARY_PROJECT_ID = "__library__";

export interface JobRecord {
  id: string;
  kind: JobKind;
  jobClass: JobClass;
  status: JobStatus;
  projectId: string;
  resourceType: string | null;
  resourceId: string | null;
  shotId: string | null;
  stage: "keyframe" | "clip" | null;
  parentId: string | null;
  mode: RenderBatchMode | null;
  payload: Record<string, unknown>;
  result: Record<string, unknown>;
  promptId: string | null;
  attempts: number;
  lastError: string | null;
  stopRequested: boolean;
  leaseOwner: string | null;
  leaseExpiresAt: string | null;
  workerGeneration: number | null;
  createdAt: string;
  updatedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

interface JobRow {
  id: string;
  kind: JobKind;
  job_class: JobClass;
  status: JobStatus;
  project_id: string;
  resource_type: string | null;
  resource_id: string | null;
  shot_id: string | null;
  stage: "keyframe" | "clip" | null;
  parent_id: string | null;
  mode: RenderBatchMode | null;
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

export interface AudioSeparationState {
  id: string;
  projectId: string;
  startedAt: string;
}

export interface RenderBatchJobState extends RenderBatchState {
  targetIds: string[];
}

function now(): string {
  return new Date().toISOString();
}

function addMs(ts: number, ms: number): string {
  return new Date(ts + ms).toISOString();
}

function json(value: unknown): string {
  return JSON.stringify(value ?? {});
}

function parseObject(value: string): Record<string, unknown> {
  const parsed = JSON.parse(value || "{}") as unknown;
  return parsed && typeof parsed === "object" && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : {};
}

function asSegmentRecords(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.filter(
        (v): v is Record<string, unknown> =>
          v !== null && typeof v === "object" && !Array.isArray(v),
      )
    : [];
}

function traceJobCreated(job: JobRecord): void {
  emitTrace({
    source: "ledger",
    kind: "job.created",
    message: `Created ${job.kind}${job.stage ? ` · ${job.stage}` : ""}`,
    projectId: job.projectId,
    shotId: job.shotId,
    jobId: job.id,
    parentId: job.parentId,
    path:
      job.kind === "audio-separation"
        ? ["next-api", "ledger", "audio-analyzer", "demucs"]
        : job.kind === "character-description"
          ? ["browser", "next-api", "ledger", "vlm", "character-store"]
        : job.kind === "scene-builder-analysis" || job.kind === "scene-builder-shot-plan"
          ? ["browser", "next-api", "ledger", "vlm", "scene-builder-store"]
        : job.kind === "render-batch"
          ? ["next-api", "ledger", "batch-planner"]
        : job.kind === "training"
          ? ["browser", "next-api", "ledger", "worker-lease"]
          : ["next-api", "ledger", "worker-lease"],
    meta: {
      kind: job.kind,
      stage: job.stage,
      mode: job.mode,
      resourceType: job.resourceType,
      resourceId: job.resourceId,
      payload: job.payload,
    },
  });
}

function traceJobMutation(previous: JobRecord, next: JobRecord): void {
  if (previous.stopRequested !== next.stopRequested && next.stopRequested) {
    emitTrace({
      source: "ledger",
      kind: "job.stop_requested",
      level: "warn",
      message: `Stop requested · ${next.kind}`,
      projectId: next.projectId,
      shotId: next.shotId,
      jobId: next.id,
      parentId: next.parentId,
      path: ["next-api", "ledger", "worker-lease", "gpu-worker"],
    });
  }

  if (previous.status !== next.status) {
    emitTrace({
      source: "ledger",
      kind: `job.${next.status}`,
      level:
        next.status === "succeeded"
          ? "good"
          : next.status === "failed"
            ? "error"
            : next.status === "stopped"
              ? "warn"
              : "info",
      message: `${next.kind} ${next.status}`,
      projectId: next.projectId,
      shotId: next.shotId,
      jobId: next.id,
      parentId: next.parentId,
      promptId: next.promptId,
      path: next.kind === "character-description"
        ? ["browser", "next-api", "ledger", "vlm", "character-store"]
        : next.kind === "scene-builder-analysis" || next.kind === "scene-builder-shot-plan"
          ? ["browser", "next-api", "ledger", "vlm", "scene-builder-store"]
        : undefined,
      meta: {
        kind: next.kind,
        stage: next.stage,
        attempts: next.attempts,
        error: next.lastError,
      },
    });
  }

  if (previous.promptId !== next.promptId && next.promptId) {
    emitTrace({
      source: "ledger",
      kind: "job.prompt",
      message: `Prompt attached · ${next.kind}`,
      projectId: next.projectId,
      shotId: next.shotId,
      jobId: next.id,
      parentId: next.parentId,
      promptId: next.promptId,
      path: ["gpu-worker", "model-residency", "comfy-queue"],
      meta: { kind: next.kind, stage: next.stage },
    });
  }

  const before = asSegmentRecords(previous.result.segments);
  const after = asSegmentRecords(next.result.segments);
  for (let i = 0; i < Math.max(before.length, after.length); i += 1) {
    const prev = before[i] ?? {};
    const cur = after[i] ?? {};
    const promptId = typeof cur.promptId === "string" ? cur.promptId : null;
    if (promptId && prev.promptId !== cur.promptId) {
      emitTrace({
        source: "ledger",
        kind: "chain.segment.queued",
        message: `Chain segment ${i + 1} queued`,
        projectId: next.projectId,
        shotId: next.shotId,
        jobId: next.id,
        parentId: next.parentId,
        promptId,
        segmentIndex: i,
        path: ["gpu-worker", "model-residency", "comfy-queue"],
      });
    }
    if (prev.done !== true && cur.done === true) {
      emitTrace({
        source: "ledger",
        kind: "chain.segment.done",
        level: "good",
        message: `Chain segment ${i + 1} complete`,
        projectId: next.projectId,
        shotId: next.shotId,
        jobId: next.id,
        parentId: next.parentId,
        promptId,
        segmentIndex: i,
        path: ["comfy-exec", "output", "continuity"],
        meta: { output: cur.output },
      });
    }
  }
}

function parseTargets(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

function rowToJob(row: JobRow): JobRecord {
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
    payload: parseObject(row.payload_json),
    result: parseObject(row.result_json),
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

function rowToBatch(row: JobRow): RenderBatchJobState {
  const payload = parseObject(row.payload_json);
  const result = parseObject(row.result_json);
  const active = row.status === "queued" || row.status === "claimed" || row.status === "running";
  return {
    id: row.id,
    projectId: row.project_id,
    mode: row.mode ?? "generate-all",
    phase:
      active && result.assembling === true
        ? "assembling"
        : active && row.stop_requested === 1
        ? "stopping"
        : row.status === "queued" || row.status === "claimed"
        ? "running"
        : row.status === "succeeded"
          ? "completed"
          : row.status === "failed"
            ? "failed"
            : row.status === "stopped"
              ? "stopped"
              : "running",
    currentShotId: typeof result.currentShotId === "string" ? result.currentShotId : null,
    currentStage:
      result.currentStage === "keyframe" || result.currentStage === "clip"
        ? result.currentStage
        : null,
    currentPromptId: typeof result.currentPromptId === "string" ? result.currentPromptId : null,
    done: typeof result.done === "number" ? result.done : 0,
    failed: typeof result.failed === "number" ? result.failed : 0,
    total: typeof result.total === "number" ? result.total : parseTargets(payload.targetIds).length,
    error: row.last_error,
    targetIds: parseTargets(payload.targetIds),
    startedAt: row.started_at ?? row.created_at,
    updatedAt: row.updated_at,
    finishedAt: row.finished_at,
  };
}

function rowToAudio(row: JobRow): AudioSeparationState {
  return {
    id: row.id,
    projectId: row.project_id,
    startedAt: row.started_at ?? row.created_at,
  };
}

function transaction<T>(fn: () => T): T {
  const db = cockpitDb();
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function isActiveJobConstraint(error: unknown): boolean {
  return error instanceof Error && (
    error.message.includes("UNIQUE constraint failed")
    // Receipt-bearing Runs are protected by a BEFORE INSERT trigger, which
    // intentionally fires before SQLite's partial unique index can report the
    // same active-owner collision.
    || error.message.includes("a Run with generation receipt evidence is append-only; replacement rejected")
    || error.message.includes("an active Workflow Package Run already owns this resource")
    || error.message.includes("an active Run already owns this Shot")
  );
}

function isWorkflowPackageRunIdConstraint(error: unknown, id: string): boolean {
  // Workflow-package and receipt replacement triggers intentionally run before
  // SQLite's primary-key diagnostic. After rollback, the exact existing row is
  // the authoritative distinction between Run-id replay and resource conflict.
  return isActiveJobConstraint(error) && rowById(id) !== null;
}

function rowById(id: string): JobRow | null {
  return (
    cockpitDb().prepare("SELECT * FROM cockpit_jobs WHERE id = ?").get(id) as JobRow | undefined
  ) ?? null;
}

export function getJob(id: string): JobRecord | null {
  const row = rowById(id);
  return row ? rowToJob(row) : null;
}

/** Includes terminal Runs so a lost HTTP response can recover its dedicated Shot. */
export function latestRenderStageJobForShot(projectId: string, shotId: string): JobRecord | null {
  const row = cockpitDb().prepare(
    "SELECT * FROM cockpit_jobs WHERE kind = 'render-stage' AND stage = 'clip' AND project_id = ? AND shot_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1",
  ).get(projectId, shotId) as JobRow | undefined;
  return row ? rowToJob(row) : null;
}

export function getRenderBatchJob(id: string): RenderBatchJobState | null {
  const row = rowById(id);
  return row?.kind === "render-batch" ? rowToBatch(row) : null;
}

export function latestRenderBatch(projectId: string): RenderBatchJobState | null {
  const row = cockpitDb()
    .prepare(
      "SELECT * FROM cockpit_jobs WHERE project_id = ? AND kind = 'render-batch' ORDER BY updated_at DESC LIMIT 1",
    )
    .get(projectId) as JobRow | undefined;
  return row ? rowToBatch(row) : null;
}

export function activeRenderBatch(exceptId?: string | null): RenderBatchJobState | null {
  const args: unknown[] = [];
  let sql =
    "SELECT * FROM cockpit_jobs WHERE kind = 'render-batch' AND status IN ('queued', 'claimed', 'running')";
  if (exceptId) {
    sql += " AND id != ?";
    args.push(exceptId);
  }
  sql += " ORDER BY updated_at DESC LIMIT 1";
  const row = cockpitDb().prepare(sql).get(...args) as JobRow | undefined;
  return row ? rowToBatch(row) : null;
}

export function activeAudioSeparation(): AudioSeparationState | null {
  const row = cockpitDb()
    .prepare(
      "SELECT * FROM cockpit_jobs WHERE kind = 'audio-separation' AND status IN ('queued', 'claimed', 'running') ORDER BY updated_at DESC LIMIT 1",
    )
    .get() as JobRow | undefined;
  return row ? rowToAudio(row) : null;
}

/** The GPU Run a worker currently holds on the card. */
export function activeGpuJob(): JobRecord | null {
  const row = cockpitDb()
    .prepare(
      "SELECT * FROM cockpit_jobs WHERE kind IN ('render-stage', 'render-chain', 'workflow-package', 'training', 'forensic-analysis', 'riemann-task') AND status IN ('claimed', 'running') ORDER BY updated_at DESC LIMIT 1",
    )
    .get() as JobRow | undefined;
  return row ? rowToJob(row) : null;
}

const WORKFLOW_PACKAGE_ACTIVE_STATUSES = "('admitting', 'queued', 'claimed', 'running')";

/** Exact active owner for one Workflow Package resource, including admission setup. */
export function activeWorkflowPackageJobForResource(
  resourceType: string,
  resourceId: string,
): JobRecord | null {
  if (resourceType === "project-keyframe") {
    throw new Error(
      "Project-keyframe Workflow Package queries require exact project + Shot scope.",
    );
  }
  const row = cockpitDb()
    .prepare(
      `SELECT * FROM cockpit_jobs
       WHERE kind = 'workflow-package'
         AND resource_type = ? AND resource_id = ?
         AND status IN ${WORKFLOW_PACKAGE_ACTIVE_STATUSES}
       ORDER BY created_at DESC LIMIT 1`,
    )
    .get(resourceType, resourceId) as JobRow | undefined;
  return row ? rowToJob(row) : null;
}

/** Most recent Run for one resource, whether active or terminal. */
export function latestWorkflowPackageJobForResource(
  resourceType: string,
  resourceId: string,
): JobRecord | null {
  if (resourceType === "project-keyframe") {
    throw new Error(
      "Project-keyframe Workflow Package queries require exact project + Shot scope.",
    );
  }
  const row = cockpitDb()
    .prepare(
      `SELECT * FROM cockpit_jobs
       WHERE kind = 'workflow-package'
         AND resource_type = ? AND resource_id = ?
       ORDER BY created_at DESC, rowid DESC LIMIT 1`,
    )
    .get(resourceType, resourceId) as JobRow | undefined;
  return row ? rowToJob(row) : null;
}

/**
 * EVERY settled Workflow Package Run for one resource, newest first.
 *
 * Beside `latestWorkflowPackageJobForResource` above rather than replacing it:
 * the admission path wants the newest and only the newest, and a history
 * surface wants all of them. Same guard as its neighbour -- project-keyframe is
 * refused because that resource type needs exact project and Shot scope, and a
 * copied Shot id would otherwise collide across projects.
 *
 * Exists because `StoryboardPanelV1.art` is SINGULAR. A re-render overwrites
 * it, so without this the only way to compare two sketches of one panel is to
 * have kept the first one open in a tab.
 */
export function settledWorkflowPackageJobsForResource(
  resourceType: string,
  resourceId: string,
): JobRecord[] {
  if (resourceType === "project-keyframe") {
    throw new Error(
      "Project-keyframe Workflow Package queries require exact project + Shot scope.",
    );
  }
  const rows = cockpitDb()
    .prepare(
      `SELECT * FROM cockpit_jobs
       WHERE kind = 'workflow-package'
         AND resource_type = ? AND resource_id = ?
         AND status = 'succeeded'
       ORDER BY COALESCE(finished_at, updated_at) DESC, rowid DESC`,
    )
    .all(resourceType, resourceId) as JobRow[];
  return rows.map(rowToJob);
}

export interface WorkflowPackageProjectResourceScope {
  readonly projectId: string;
  readonly shotId: string;
  readonly stage: string;
  readonly resourceType: string;
  readonly resourceId: string;
}

/** Exact active project-scoped package owner; copied Shot ids cannot collide. */
export function activeWorkflowPackageJobForProjectResource(
  scope: WorkflowPackageProjectResourceScope,
): JobRecord | null {
  const row = cockpitDb()
    .prepare(
      `SELECT * FROM cockpit_jobs
       WHERE kind = 'workflow-package'
         AND project_id = ? AND shot_id = ? AND stage = ?
         AND resource_type = ? AND resource_id = ?
         AND status IN ${WORKFLOW_PACKAGE_ACTIVE_STATUSES}
       ORDER BY created_at DESC, rowid DESC LIMIT 1`,
    )
    .get(
      scope.projectId,
      scope.shotId,
      scope.stage,
      scope.resourceType,
      scope.resourceId,
    ) as JobRow | undefined;
  return row ? rowToJob(row) : null;
}

/** Most recent terminal or active Run for one exact project-scoped resource. */
export function latestWorkflowPackageJobForProjectResource(
  scope: WorkflowPackageProjectResourceScope,
): JobRecord | null {
  const row = cockpitDb()
    .prepare(
      `SELECT * FROM cockpit_jobs
       WHERE kind = 'workflow-package'
         AND project_id = ? AND shot_id = ? AND stage = ?
         AND resource_type = ? AND resource_id = ?
       ORDER BY created_at DESC, rowid DESC LIMIT 1`,
    )
    .get(
      scope.projectId,
      scope.shotId,
      scope.stage,
      scope.resourceType,
      scope.resourceId,
    ) as JobRow | undefined;
  return row ? rowToJob(row) : null;
}

/** Every active Workflow Package Run across library and project resources. */
export function listActiveWorkflowPackageJobs(): JobRecord[] {
  return (cockpitDb()
    .prepare(
      `SELECT * FROM cockpit_jobs
       WHERE kind = 'workflow-package'
         AND status IN ${WORKFLOW_PACKAGE_ACTIVE_STATUSES}
       ORDER BY created_at ASC, rowid ASC`,
    )
    .all() as JobRow[]).map(rowToJob);
}

/**
 * The newest change to any row that can have loaded a model into ComfyUI:
 * every GPU-class row, and the still and clip renders and batches that drive
 * them (the planner guardian's `isStillOrClipRender` kinds). ISO, or null
 * when the ledger holds none. Any status counts, so a row that changed after
 * a ComfyUI restart, even one cancelled before it ran, reads as "ComfyUI may
 * hold something" (`comfyEmptySince`, lib/lab/comfy-runtime-policy.ts).
 */
export function latestGpuWorkUpdateAt(): string | null {
  const row = cockpitDb()
    .prepare(
      `SELECT MAX(updated_at) AS at FROM cockpit_jobs
       WHERE job_class = 'gpu' OR kind IN ('render-stage', 'render-chain', 'render-batch', 'workflow-package')`,
    )
    .get() as { at?: string | null } | undefined;
  return typeof row?.at === "string" ? row.at : null;
}

/** Every Forensics-worker job of one research resource type, newest first (a research contributor's own list; a case
 * never reads these: they carry no case attempt). */
export function listResearchForensicWorkerJobs(resourceType: ResearchForensicWorkerResource, limit = 200): JobRecord[] {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) throw new Error("Research job listing limit is out of range.");
  return (cockpitDb()
    .prepare("SELECT * FROM cockpit_jobs WHERE kind = 'forensic-analysis' AND resource_type = ? ORDER BY created_at DESC, rowid DESC LIMIT ?")
    .all(resourceType, limit) as JobRow[]).map(rowToJob);
}

/** Every non-terminal job in the ledger (for the queue panel). */
export function listActiveGpuJobs(): JobRecord[] {
  const rows = cockpitDb()
    .prepare(
      "SELECT * FROM cockpit_jobs WHERE status IN ('admitting', 'queued', 'claimed', 'running') ORDER BY created_at ASC",
    )
    .all() as JobRow[];
  return rows.map(rowToJob);
}

function assertPlainJson(value: unknown, label: string, seen: Set<object>): void {
  if (value === null || typeof value === "string" || typeof value === "boolean") return;
  if (typeof value === "number") {
    if (Number.isFinite(value)) return;
    throw new Error(`${label} must contain only finite JSON numbers.`);
  }
  if (typeof value !== "object") {
    throw new Error(`${label} must contain only plain JSON values.`);
  }
  if (utilTypes.isProxy(value)) throw new Error(`${label} must not contain Proxy objects.`);
  if (seen.has(value)) throw new Error(`${label} must not contain cycles.`);
  seen.add(value);
  if (Array.isArray(value)) {
    const keys = Object.keys(value);
    if (keys.length !== value.length || keys.some((key, index) => key !== String(index))) {
      throw new Error(`${label} arrays must use contiguous JSON indexes.`);
    }
    if (
      Reflect.ownKeys(value).some(
        (key) => typeof key !== "string" || (key !== "length" && !keys.includes(key)),
      )
    ) {
      throw new Error(`${label} arrays must not contain extra properties.`);
    }
    for (let index = 0; index < value.length; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
      if (!descriptor || descriptor.get || descriptor.set) {
        throw new Error(`${label}[${index}] must be a plain JSON data property.`);
      }
      assertPlainJson(descriptor.value, `${label}[${index}]`, seen);
    }
  } else {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      throw new Error(`${label} must contain only plain JSON objects.`);
    }
    for (const key of Reflect.ownKeys(value)) {
      if (typeof key !== "string") throw new Error(`${label} must not contain symbol keys.`);
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || descriptor.get || descriptor.set || !descriptor.enumerable) {
        throw new Error(`${label}.${key} must be a plain enumerable JSON data property.`);
      }
      assertPlainJson(descriptor.value, `${label}.${key}`, seen);
    }
  }
  seen.delete(value);
}

function snapshotJsonObject(
  value: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Workflow Package payload must be a plain JSON object.");
  }
  assertPlainJson(value, "Workflow Package payload", new Set<object>());
  return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
}

function workflowPackageResourceText(value: string, label: string): string {
  if (typeof value !== "string" || value.length === 0 || value !== value.trim()) {
    throw new Error(`${label} must be a non-empty, whitespace-trimmed string.`);
  }
  if (value.includes("\0")) throw new Error(`${label} must not contain NUL bytes.`);
  return value;
}

const CANONICAL_UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export interface WorkflowPackageJobIdentity {
  readonly id: string;
  readonly resourceType: string;
  readonly resourceId: string;
}

export interface LtxReferenceJobIdentity {
  readonly id: string;
  readonly projectId: string;
  readonly shotId: string;
}

const LTX_REFERENCE_SHOT_CLAIM_KEY = "ltxReferenceShotClaim";

function exactLtxReferenceShotClaim(
  job: JobRecord,
  identity: LtxReferenceJobIdentity,
): boolean {
  const value = job.result[LTX_REFERENCE_SHOT_CLAIM_KEY];
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const claim = value as Record<string, unknown>;
  return (
    claim.runId === identity.id
    && claim.projectId === identity.projectId
    && claim.shotId === identity.shotId
  );
}

export interface CreateWorkflowPackageJobInput {
  /**
   * Optional server-reserved Run id. This low-level store validates identity
   * shape only; callers must never populate it from request or user input.
   * Omit it to let the store generate a fresh UUID v4 internally.
   */
  readonly id?: string;
  /** Optional immutable failed-Run lineage for an explicit server-owned retry. */
  readonly parentId?: string;
  /** Omit all three fields for a reusable-library resource. */
  readonly projectId?: string;
  readonly shotId?: string;
  readonly stage?: NonNullable<JobRecord["stage"]>;
  readonly resourceType: string;
  readonly resourceId: string;
  /** Immutable compile/admission snapshot; mutable execution evidence belongs in result_json. */
  readonly payload: Readonly<Record<string, unknown>>;
  /**
   * Synchronous transaction seam for Generation Receipt initialization.
   * Receipt SAVEPOINTs compose with this caller-owned BEGIN IMMEDIATE. Any
   * exception rolls back both the Run and all receipt events.
   */
  readonly initialize?: (job: JobRecord) => void;
}

/**
 * Reserve one exact resource and, when declared, its project Shot before
 * receipt initialization/entity CAS.
 * `admitting` is durable and active, but the GPU worker can claim the Run only
 * after `activateWorkflowPackageJob` performs the exact transition to queued.
 */
export function createWorkflowPackageJobAdmitting(
  input: CreateWorkflowPackageJobInput,
): JobRecord {
  const reservedId = input.id;
  if (
    reservedId !== undefined
    && (typeof reservedId !== "string" || !CANONICAL_UUID_V4.test(reservedId))
  ) {
    throw new Error(
      "A server-reserved Workflow Package Run id must be a canonical UUID v4.",
    );
  }
  const projectId = input.projectId === undefined
    ? WORKFLOW_PACKAGE_LIBRARY_PROJECT_ID
    : workflowPackageResourceText(input.projectId, "projectId");
  const shotId = input.shotId === undefined
    ? null
    : workflowPackageResourceText(input.shotId, "shotId");
  const stage = input.stage ?? null;
  const resourceType = workflowPackageResourceText(input.resourceType, "resourceType");
  const resourceId = workflowPackageResourceText(input.resourceId, "resourceId");
  const parentId = input.parentId === undefined
    ? null
    : workflowPackageResourceText(input.parentId, "parentId");
  const payload = snapshotJsonObject(input.payload);
  if (
    input.initialize !== undefined
    && (
      typeof input.initialize !== "function"
      || utilTypes.isAsyncFunction(input.initialize)
      || utilTypes.isGeneratorFunction(input.initialize)
    )
  ) {
    throw new Error("Workflow Package initialization must be synchronous.");
  }
  try {
    const created = transaction(() => {
      assertNoDestructiveMaintenance();
      const ts = now();
      const id = reservedId ?? randomUUID();
      cockpitDb()
        .prepare(
          `INSERT INTO cockpit_jobs (
            id, kind, job_class, status, project_id, resource_type, resource_id,
            shot_id, stage, parent_id, payload_json, result_json, created_at, updated_at
          ) VALUES (?, 'workflow-package', 'gpu', 'admitting', ?, ?, ?, ?, ?, ?, ?, '{}', ?, ?)`,
        )
        .run(
          id,
          projectId,
          resourceType,
          resourceId,
          shotId,
          stage,
          parentId,
          json(payload),
          ts,
          ts,
        );
      const admitted = rowToJob(rowById(id)!);
      const initializationResult: unknown = input.initialize?.(admitted);
      if (
        initializationResult
        && (typeof initializationResult === "object" || typeof initializationResult === "function")
        && "then" in initializationResult
      ) {
        throw new Error("Workflow Package initialization must be synchronous.");
      }
      return admitted;
    });
    traceJobCreated(created);
    return created;
  } catch (error) {
    if (
      reservedId !== undefined
      && isWorkflowPackageRunIdConstraint(error, reservedId)
    ) {
      throw new Error("WORKFLOW_PACKAGE_RUN_ID_EXISTS");
    }
    if (isActiveJobConstraint(error)) throw new Error("ACTIVE_JOB_EXISTS");
    throw error;
  }
}

type WorkflowPackageAdmissionTerminalStatus = "failed" | "stopped";

function generationReceiptInitialized(runId: string): boolean {
  const rows = cockpitDb()
    .prepare(
      `SELECT event_key, link
       FROM generation_receipt_events
       WHERE run_id = ? AND event_key LIKE 'initial:%'`,
    )
    .all(runId) as Array<{ event_key: string; link: string }>;
  if (rows.length !== GENERATION_RECEIPT_LINKS.length) return false;
  const expected = new Set(GENERATION_RECEIPT_LINKS);
  return rows.every((row) => {
    const link = row.link as (typeof GENERATION_RECEIPT_LINKS)[number];
    return expected.delete(link) && row.event_key === `initial:${link}`;
  }) && expected.size === 0;
}

interface WorkflowPackageInitialInputEventRow {
  event_id: string;
  event_key: string;
  state: string;
  payload_json: string;
}

interface WorkflowPackageRunInputAdmissionRow {
  run_id: string;
  role: string;
  ordinal: number;
  media_kind: string;
  receipt_event_id: string;
  artifact_sha256: string;
  byte_length: number;
  filename: string;
  subfolder: string;
  state: string;
}

function objectRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

interface WorkflowPackageReceiptInputBinding {
  eventId: string;
  role: string;
  ordinal: number;
  bindingId: string;
  mediaKind: string;
  sha256: string;
  byteLength: number;
  filename: string;
  subfolder: string;
}

type WorkflowPackageDeclaredInputSet =
  | { kind: "legacy" }
  | { kind: "invalid" }
  | {
      kind: "exact";
      inputs: ReadonlyMap<string, string>;
    };

function workflowPackageDeclaredInputSet(runId: string): WorkflowPackageDeclaredInputSet {
  const event = cockpitDb().prepare(
    `SELECT state, payload_json
     FROM generation_receipt_events
     WHERE run_id = ? AND event_key = 'initial:workflow-package'
       AND link = 'workflow-package'`,
  ).get(runId) as { state: string; payload_json: string } | undefined;
  if (!event || event.state !== "present") return { kind: "legacy" };
  let payload: Record<string, unknown> | null = null;
  try {
    payload = objectRecord(JSON.parse(event.payload_json) as unknown);
  } catch {
    return { kind: "invalid" };
  }
  if (!payload || !Object.hasOwn(payload, "declaredArtifacts")) {
    return { kind: "legacy" };
  }
  if (!Array.isArray(payload.declaredArtifacts)) return { kind: "invalid" };
  const inputs = new Map<string, string>();
  for (const candidate of payload.declaredArtifacts) {
    const artifact = objectRecord(candidate);
    if (!artifact) return { kind: "invalid" };
    if (artifact.direction !== "input") continue;
    if (
      typeof artifact.id !== "string"
      || typeof artifact.mediaKind !== "string"
      || inputs.has(artifact.id)
    ) {
      return { kind: "invalid" };
    }
    // Historical single-input receipts predate structural slot ownership.
    // Preserve their established activation path; only current declarations
    // with explicit slots opt into the exact multi-role set contract.
    if (artifact.slotId === undefined) return { kind: "legacy" };
    if (artifact.cardinality !== "one" || typeof artifact.slotId !== "string") {
      return { kind: "invalid" };
    }
    inputs.set(artifact.id, artifact.mediaKind);
  }
  return { kind: "exact", inputs };
}

function workflowPackageReceiptInputBinding(
  event: WorkflowPackageInitialInputEventRow,
): WorkflowPackageReceiptInputBinding | null {
  let payload: Record<string, unknown> | null = null;
  try {
    payload = objectRecord(JSON.parse(event.payload_json) as unknown);
  } catch {
    return null;
  }
  const locator = objectRecord(payload?.locator);
  if (
    payload?.contractVersion !== 2
    || typeof payload.role !== "string"
    || !Number.isSafeInteger(payload.ordinal)
    || typeof payload.mediaKind !== "string"
    || typeof payload.sha256 !== "string"
    || !Number.isSafeInteger(payload.byteLength)
    || locator?.type !== "input"
    || typeof locator.filename !== "string"
    || typeof locator.subfolder !== "string"
  ) {
    return null;
  }
  const ordinal = payload.ordinal as number;
  const bindingId = `input:${payload.role}:${ordinal}`;
  if (
    payload.bindingId !== bindingId
    || payload.artifactId !== `sha256:${payload.sha256}`
    || (
      event.event_key !== "initial:input-artifact"
      && event.event_key !== `artifact:${bindingId}:present`
    )
  ) {
    return null;
  }
  return {
    eventId: event.event_id,
    role: payload.role,
    ordinal,
    bindingId,
    mediaKind: payload.mediaKind,
    sha256: payload.sha256,
    byteLength: payload.byteLength as number,
    filename: locator.filename,
    subfolder: locator.subfolder,
  };
}

/**
 * Activation is the first consumer of the receipt-bound input lease. A
 * zero-input package must say so explicitly and own no rows. A conditioned
 * package must already own one immutable `ready` row for every exact canonical
 * receipt-bound input event. Missing, legacy, extra, duplicate, or partially
 * registered input evidence is never claimable by the GPU worker.
 */
function workflowPackageRunInputsReadyForActivation(runId: string): boolean {
  const declared = workflowPackageDeclaredInputSet(runId);
  if (declared.kind === "invalid") return false;
  const events = cockpitDb().prepare(
    `SELECT event_id, event_key, state, payload_json
     FROM generation_receipt_events
     WHERE run_id = ? AND link = 'input-artifact'
     ORDER BY sequence`,
  ).all(runId) as WorkflowPackageInitialInputEventRow[];
  const rows = cockpitDb().prepare(
    `SELECT input.run_id, input.role, input.ordinal,
            json_extract(receipt.payload_json, '$.mediaKind') AS media_kind,
            input.receipt_event_id, input.artifact_sha256, input.byte_length,
            input.filename, input.subfolder, input.state
     FROM workflow_package_run_inputs AS input
     JOIN generation_receipt_events AS receipt
       ON receipt.event_id = input.receipt_event_id
     WHERE input.run_id = ? ORDER BY input.role, input.ordinal`,
  ).all(runId) as WorkflowPackageRunInputAdmissionRow[];
  const initial = events.filter((event) => event.event_key === "initial:input-artifact");
  if (initial.length !== 1) return false;
  if (initial[0].state === "not-applicable") {
    return events.length === 1
      && rows.length === 0
      && (declared.kind !== "exact" || declared.inputs.size === 0);
  }
  if (
    initial[0].state !== "present"
    || events.some((event) => event.state !== "present")
    || rows.length !== events.length
  ) {
    return false;
  }

  const bindings = events.map(workflowPackageReceiptInputBinding);
  if (bindings.some((binding) => binding === null)) return false;
  const exactBindings = bindings as WorkflowPackageReceiptInputBinding[];
  if (new Set(exactBindings.map((binding) => binding.bindingId)).size !== exactBindings.length) {
    return false;
  }
  const canonicalRoles = exactBindings.map((binding) => binding.role);
  const sortedRoles = [...canonicalRoles].sort();
  if (
    canonicalRoles.some(
      (role, index) => role !== sortedRoles[index],
    )
  ) {
    return false;
  }
  if (
    declared.kind === "exact"
    && (
      declared.inputs.size !== exactBindings.length
      || exactBindings.some((binding) =>
        binding.ordinal !== 0
        || declared.inputs.get(binding.role) !== binding.mediaKind
      )
    )
  ) {
    return false;
  }
  const rowsByEvent = new Map(rows.map((row) => [row.receipt_event_id, row]));
  return exactBindings.every((binding) => {
    const row = rowsByEvent.get(binding.eventId);
    return row?.run_id === runId
      && row.role === binding.role
      && row.ordinal === binding.ordinal
      && row.media_kind === binding.mediaKind
      && row.artifact_sha256 === binding.sha256
      && row.byte_length === binding.byteLength
      && row.filename === binding.filename
      && row.subfolder === binding.subfolder
      && row.state === "ready";
  });
}

function ltxReferenceInputIntegrityFailed(runId: string): boolean {
  return Boolean(
    cockpitDb()
      .prepare(
        `SELECT 1 FROM generation_receipt_events
         WHERE run_id = ? AND link = 'input-artifact' AND state = 'failed'
         LIMIT 1`,
      )
      .get(runId),
  );
}

function exactWorkflowPackageAdmissionTransition(
  identity: WorkflowPackageJobIdentity,
  nextStatus: "queued" | WorkflowPackageAdmissionTerminalStatus,
  error: string | null,
): JobRecord | null {
  const id = workflowPackageResourceText(identity.id, "id");
  const resourceType = workflowPackageResourceText(identity.resourceType, "resourceType");
  const resourceId = workflowPackageResourceText(identity.resourceId, "resourceId");
  const mutation = transaction(() => {
    const previous = getJob(id);
    if (
      !previous
      || previous.kind !== "workflow-package"
      || previous.status !== "admitting"
      || previous.resourceType !== resourceType
      || previous.resourceId !== resourceId
    ) {
      return null;
    }
    if (nextStatus === "queued") {
      if (
        previous.stopRequested
        || !generationReceiptInitialized(id)
        || !workflowPackageRunInputsReadyForActivation(id)
      ) {
        return null;
      }
    }
    const ts = now();
    const terminal = nextStatus === "failed" || nextStatus === "stopped";
    const changed = cockpitDb()
      .prepare(
        `UPDATE cockpit_jobs
         SET status = ?, last_error = ?, stop_requested = 0,
             finished_at = ?, updated_at = ?
         WHERE id = ? AND kind = 'workflow-package' AND status = 'admitting'
           AND resource_type = ? AND resource_id = ?
           AND (? <> 'queued' OR stop_requested = 0)`,
      )
      .run(
        nextStatus,
        error,
        terminal ? ts : null,
        ts,
        id,
        resourceType,
        resourceId,
        nextStatus,
      );
    if (changed.changes !== 1) return null;
    const updated = getJob(id);
    return updated ? { previous, updated } : null;
  });
  if (!mutation) return null;
  reportJobMutation(mutation.previous, mutation.updated);
  return mutation.updated;
}

/** Exact, one-way admission handoff. Replays or stale resource identities fail closed. */
export function activateWorkflowPackageJob(
  identity: WorkflowPackageJobIdentity,
): JobRecord | null {
  return exactWorkflowPackageAdmissionTransition(identity, "queued", null);
}

/** Persist admission failure without making the unprepared Run claimable. */
export function failWorkflowPackageJobAdmission(
  identity: WorkflowPackageJobIdentity,
  error: string,
): JobRecord | null {
  const reason = workflowPackageResourceText(error, "error");
  return exactWorkflowPackageAdmissionTransition(identity, "failed", reason);
}

/** Queue-admin cancellation before activation is terminal, never a stuck stop flag. */
export function stopWorkflowPackageJobAdmission(
  identity: WorkflowPackageJobIdentity,
): JobRecord | null {
  return exactWorkflowPackageAdmissionTransition(identity, "stopped", null);
}

export function createRenderBatchJob(
  projectId: string,
  mode: RenderBatchMode,
  targetIds: string[],
): RenderBatchJobState {
  try {
    const created = transaction(() => {
      assertNoDestructiveMaintenance();
      const ts = now();
      const id = randomUUID();
      cockpitDb()
        .prepare(
          `INSERT INTO cockpit_jobs (
            id, kind, job_class, status, project_id, mode, payload_json, result_json,
            created_at, updated_at
          ) VALUES (?, 'render-batch', 'cpu', 'running', ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          projectId,
          mode,
          json({ targetIds }),
          json({ done: 0, failed: 0, total: targetIds.length }),
          ts,
          ts,
        );
      return rowToBatch(rowById(id)!);
    });
    const job = getJob(created.id);
    if (job) traceJobCreated(job);
    return created;
  } catch (error) {
    if (isActiveJobConstraint(error)) {
      throw new Error("ACTIVE_JOB_EXISTS");
    }
    throw error;
  }
}

export interface CreateMotionPolishJobInput {
  /** Server-reserved so immutable output naming and the Run share one id. */
  readonly id: string;
  readonly projectId: string;
  readonly shotId: string;
  readonly payload: Readonly<Record<string, unknown>>;
  /** Receipt initialization composes atomically with the Run insertion. */
  readonly initialize: (job: JobRecord) => void;
}

/**
 * Create one route-owned CPU Motion Polish Run. The operation executes inline,
 * but its lifecycle belongs in the same durable Run ledger as GPU work.
 */
export function createMotionPolishJob(input: CreateMotionPolishJobInput): JobRecord {
  if (!CANONICAL_UUID_V4.test(input.id)) {
    throw new Error("A Motion Polish Run id must be a canonical UUID v4.");
  }
  const projectId = workflowPackageResourceText(input.projectId, "projectId");
  const shotId = workflowPackageResourceText(input.shotId, "shotId");
  const payload = snapshotJsonObject(input.payload);
  if (
    typeof input.initialize !== "function"
    || utilTypes.isAsyncFunction(input.initialize)
    || utilTypes.isGeneratorFunction(input.initialize)
  ) {
    throw new Error("Motion Polish receipt initialization must be synchronous.");
  }
  const created = transaction(() => {
    assertNoDestructiveMaintenance();
    const active = cockpitDb()
      .prepare(
        `SELECT id FROM cockpit_jobs
         WHERE kind = 'motion-polish' AND project_id = ? AND shot_id = ?
           AND status IN ('queued', 'claimed', 'running')
         LIMIT 1`,
      )
      .get(projectId, shotId) as { id?: string } | undefined;
    if (active) throw new Error("ACTIVE_JOB_EXISTS");
    const ts = now();
    cockpitDb()
      .prepare(
        `INSERT INTO cockpit_jobs (
          id, kind, job_class, status, project_id, shot_id,
          payload_json, result_json, created_at, updated_at, started_at
        ) VALUES (?, 'motion-polish', 'cpu', 'running', ?, ?, ?, '{}', ?, ?, ?)`,
      )
      .run(input.id, projectId, shotId, json(payload), ts, ts, ts);
    const job = rowToJob(rowById(input.id)!);
    const initializationResult: unknown = input.initialize(job);
    if (
      initializationResult
      && (typeof initializationResult === "object" || typeof initializationResult === "function")
      && "then" in initializationResult
    ) {
      throw new Error("Motion Polish receipt initialization must be synchronous.");
    }
    return job;
  });
  traceJobCreated(created);
  return created;
}

export function activeMotionPolishJob(
  projectId: string,
  shotId: string,
): JobRecord | null {
  const row = cockpitDb()
    .prepare(
      `SELECT * FROM cockpit_jobs
       WHERE kind = 'motion-polish' AND project_id = ? AND shot_id = ?
         AND status IN ('queued', 'claimed', 'running')
       ORDER BY created_at DESC LIMIT 1`,
    )
    .get(projectId, shotId) as JobRow | undefined;
  return row ? rowToJob(row) : null;
}

export interface CreateCharacterDescriptionJobInput {
  readonly id: string;
  readonly characterId: string;
  readonly characterName: string;
  readonly sourceArtifactSha256: string;
  readonly sourceByteLength: number;
  readonly overwrite: boolean;
}

/** Create one inline, route-owned CPU vision-inspection Run. */
export function createCharacterDescriptionJob(
  input: CreateCharacterDescriptionJobInput,
): JobRecord {
  if (!CANONICAL_UUID_V4.test(input.id)) {
    throw new Error("A character-description Run id must be a canonical UUID v4.");
  }
  const characterId = workflowPackageResourceText(input.characterId, "characterId");
  const characterName = workflowPackageResourceText(input.characterName, "characterName");
  if (!/^[0-9a-f]{64}$/.test(input.sourceArtifactSha256)) {
    throw new Error("Character description requires an exact source SHA-256.");
  }
  if (!Number.isSafeInteger(input.sourceByteLength) || input.sourceByteLength <= 0) {
    throw new Error("Character description requires a positive source byte length.");
  }
  const payload = snapshotJsonObject({
    operation: "character-source-description@1",
    characterName,
    sourceArtifactSha256: input.sourceArtifactSha256,
    sourceByteLength: input.sourceByteLength,
    overwrite: input.overwrite,
  });
  try {
    const created = transaction(() => {
      const active = cockpitDb()
        .prepare(
          `SELECT id FROM cockpit_jobs
           WHERE kind = 'character-description'
             AND resource_type = 'character' AND resource_id = ?
             AND status IN ('queued', 'claimed', 'running')
           LIMIT 1`,
        )
        .get(characterId) as { id?: string } | undefined;
      if (active) throw new Error("ACTIVE_JOB_EXISTS");
      const ts = now();
      cockpitDb()
        .prepare(
          `INSERT INTO cockpit_jobs (
             id, kind, job_class, status, project_id, resource_type, resource_id,
             payload_json, result_json, created_at, updated_at, started_at
           ) VALUES (?, 'character-description', 'cpu', 'running', ?, 'character', ?, ?, '{}', ?, ?, ?)`,
        )
        .run(
          input.id,
          WORKFLOW_PACKAGE_LIBRARY_PROJECT_ID,
          characterId,
          json(payload),
          ts,
          ts,
          ts,
        );
      return rowToJob(rowById(input.id)!);
    });
    traceJobCreated(created);
    return created;
  } catch (error) {
    if (error instanceof Error && error.message === "ACTIVE_JOB_EXISTS") throw error;
    if (isActiveJobConstraint(error)) throw new Error("ACTIVE_JOB_EXISTS");
    throw error;
  }
}

export function activeCharacterDescriptionJob(
  characterId: string,
): JobRecord | null {
  const row = cockpitDb()
    .prepare(
      `SELECT * FROM cockpit_jobs
       WHERE kind = 'character-description'
         AND resource_type = 'character' AND resource_id = ?
         AND status IN ('queued', 'claimed', 'running')
       ORDER BY created_at DESC LIMIT 1`,
    )
    .get(characterId) as JobRow | undefined;
  return row ? rowToJob(row) : null;
}

export interface CreateSceneBuilderAnalysisJobInput {
  readonly id: string;
  readonly projectId: string;
  readonly scope:
    | { readonly kind: "project" }
    | { readonly kind: "scene"; readonly sceneNumber: number; readonly start: number; readonly end: number };
  readonly sources: ReadonlyArray<{
    artifactId: string;
    originalName: string;
    declaredRole: string;
    extension: "png" | "jpg" | "webp";
    mediaType: "image/png" | "image/jpeg" | "image/webp";
    byteLength: number;
  }>;
}

/** Admit one durable Scene Builder Reference Pack analysis Run to the worker lane. */
export function createSceneBuilderAnalysisJob(
  input: CreateSceneBuilderAnalysisJobInput,
): JobRecord {
  if (!CANONICAL_UUID_V4.test(input.id)) {
    throw new Error("A Scene Builder analysis Run id must be a canonical UUID v4.");
  }
  const projectId = workflowPackageResourceText(input.projectId, "projectId");
  if (
    input.scope.kind === "scene"
    && (
      !Number.isSafeInteger(input.scope.sceneNumber)
      || input.scope.sceneNumber <= 0
      || !Number.isFinite(input.scope.start)
      || !Number.isFinite(input.scope.end)
      || input.scope.end <= input.scope.start
    )
  ) {
    throw new Error("Scene Builder analysis requires a positive Scene number.");
  }
  if (!input.sources.length || input.sources.some((source) => (
    !/^[0-9a-f]{64}$/.test(source.artifactId)
    || !Number.isSafeInteger(source.byteLength)
    || source.byteLength <= 0
  ))) {
    throw new Error("Scene Builder analysis requires exact non-empty source identities.");
  }
  const payload = snapshotJsonObject({
    operation: "scene-builder-reference-pack-analysis@1",
    scope: input.scope,
    sources: input.sources.map((source) => ({
      artifactId: source.artifactId,
      originalName: workflowPackageResourceText(source.originalName, "originalName"),
      declaredRole: workflowPackageResourceText(source.declaredRole, "declaredRole"),
      extension: workflowPackageResourceText(source.extension, "extension"),
      mediaType: workflowPackageResourceText(source.mediaType, "mediaType"),
      byteLength: source.byteLength,
    })),
  });
  try {
    const created = transaction(() => {
      const active = cockpitDb()
        .prepare(
          `SELECT id FROM cockpit_jobs
           WHERE kind = 'scene-builder-analysis' AND project_id = ?
             AND status IN ('queued', 'claimed', 'running')
           LIMIT 1`,
        )
        .get(projectId) as { id?: string } | undefined;
      if (active) throw new Error("ACTIVE_JOB_EXISTS");
      const ts = now();
      cockpitDb()
        .prepare(
          `INSERT INTO cockpit_jobs (
             id, kind, job_class, status, project_id, resource_type, resource_id,
             payload_json, result_json, created_at, updated_at, started_at
           ) VALUES (?, 'scene-builder-analysis', 'gpu', 'queued', ?, 'scene-builder-analysis', ?, ?, '{}', ?, ?, NULL)`,
        )
        .run(input.id, projectId, input.id, json(payload), ts, ts);
      return rowToJob(rowById(input.id)!);
    });
    traceJobCreated(created);
    return created;
  } catch (error) {
    if (error instanceof Error && error.message === "ACTIVE_JOB_EXISTS") throw error;
    if (isActiveJobConstraint(error)) throw new Error("ACTIVE_JOB_EXISTS");
    throw error;
  }
}

export function activeSceneBuilderAnalysisJob(projectId: string): JobRecord | null {
  const row = cockpitDb()
    .prepare(
      `SELECT * FROM cockpit_jobs
       WHERE kind = 'scene-builder-analysis' AND project_id = ?
         AND status IN ('queued', 'claimed', 'running')
       ORDER BY created_at DESC LIMIT 1`,
    )
    .get(projectId) as JobRow | undefined;
  return row ? rowToJob(row) : null;
}

export interface CreateSceneBuilderShotPlanJobInput {
  readonly id: string;
  readonly projectId: string;
  readonly sessionId: string;
  readonly sourceSetSha256: string;
  readonly styleConceptSha256: string;
  readonly styleProofRunId: string;
  readonly styleProofArtifactSha256: string;
  readonly sceneIds: string[];
  readonly scopeLabel: string;
}

/** Admit one durable Scene Builder semantic Shot planning Run to the worker lane. */
export function createSceneBuilderShotPlanJob(
  input: CreateSceneBuilderShotPlanJobInput,
): JobRecord {
  if (!CANONICAL_UUID_V4.test(input.id)) {
    throw new Error("A Scene Builder Shot planning Run id must be a canonical UUID v4.");
  }
  const projectId = workflowPackageResourceText(input.projectId, "projectId");
  const sessionId = workflowPackageResourceText(input.sessionId, "sessionId");
  const sceneIds = input.sceneIds.map((value) => workflowPackageResourceText(value, "sceneId"));
  if (!sceneIds.length || sceneIds.length > 64) throw new Error("Scene Builder Shot planning requires one or more selected Scenes.");
  const scopeLabel = workflowPackageResourceText(input.scopeLabel, "scopeLabel");
  for (const [label, value] of [
    ["sourceSetSha256", input.sourceSetSha256],
    ["styleConceptSha256", input.styleConceptSha256],
    ["styleProofArtifactSha256", input.styleProofArtifactSha256],
  ] as const) {
    if (!/^[0-9a-f]{64}$/.test(value)) throw new Error(`Scene Builder Shot planning requires exact ${label}.`);
  }
  if (!CANONICAL_UUID_V4.test(input.styleProofRunId)) {
    throw new Error("Scene Builder Shot planning requires the exact Style Proof Run id.");
  }
  const payload = snapshotJsonObject({
    operation: "scene-builder-shot-planning@1",
    sessionId,
    sourceSetSha256: input.sourceSetSha256,
    styleConceptSha256: input.styleConceptSha256,
    styleProofRunId: input.styleProofRunId,
    styleProofArtifactSha256: input.styleProofArtifactSha256,
    sceneIds,
    scopeLabel,
  });
  try {
    const created = transaction(() => {
      const active = cockpitDb()
        .prepare(
          `SELECT id FROM cockpit_jobs
           WHERE kind = 'scene-builder-shot-plan' AND project_id = ?
             AND resource_type = 'scene-builder-shot-plan' AND resource_id = ?
             AND status IN ('queued', 'claimed', 'running')
           LIMIT 1`,
        )
        .get(projectId, sessionId) as { id?: string } | undefined;
      if (active) throw new Error("ACTIVE_JOB_EXISTS");
      const ts = now();
      cockpitDb()
        .prepare(
          `INSERT INTO cockpit_jobs (
             id, kind, job_class, status, project_id, resource_type, resource_id,
             payload_json, result_json, created_at, updated_at, started_at
           ) VALUES (?, 'scene-builder-shot-plan', 'gpu', 'queued', ?, 'scene-builder-shot-plan', ?, ?, '{}', ?, ?, NULL)`,
        )
        .run(input.id, projectId, sessionId, json(payload), ts, ts);
      return rowToJob(rowById(input.id)!);
    });
    traceJobCreated(created);
    return created;
  } catch (error) {
    if (error instanceof Error && error.message === "ACTIVE_JOB_EXISTS") throw error;
    if (isActiveJobConstraint(error)) throw new Error("ACTIVE_JOB_EXISTS");
    throw error;
  }
}

export function activeSceneBuilderShotPlanJob(
  projectId: string,
  sessionId: string,
): JobRecord | null {
  const row = cockpitDb()
    .prepare(
      `SELECT * FROM cockpit_jobs
       WHERE kind = 'scene-builder-shot-plan' AND project_id = ?
         AND resource_type = 'scene-builder-shot-plan' AND resource_id = ?
         AND status IN ('queued', 'claimed', 'running')
       ORDER BY created_at DESC LIMIT 1`,
    )
    .get(projectId, sessionId) as JobRow | undefined;
  return row ? rowToJob(row) : null;
}

export function createRenderStageJob(input: {
  directorAuthorization?: DirectorClipAdmissionAuthorization & {readonly proposal:DirectorMotionTestProposal};
  /** Optional caller-reserved UUID used to freeze Run-owned input bytes first. */
  id?: string;
  projectId: string;
  shotId: string;
  stage: "keyframe" | "clip";
  /** Seed captured when this Run was admitted; absent only on legacy rows/tests. */
  sourceSeed?: number;
  parentId?: string | null;
  skipFree?: boolean;
  lane?: RenderLane;
  referenceSnapshot?: LtxReferenceJobSnapshot;
}): JobRecord {
  if (Object.hasOwn(input, "initialize")) {
    throw new Error(
      "LTX reference receipt initialization is store-owned and cannot be supplied by a caller.",
    );
  }
  const referenceSnapshotSupplied = input.referenceSnapshot !== undefined;
  if ((input.lane === "ltx-template-reference") !== referenceSnapshotSupplied) {
    throw new Error(
      "The LTX template reference lane and its durable reference snapshot must be created together.",
    );
  }
  const referenceSnapshot = referenceSnapshotSupplied
    ? parseLtxReferenceJobSnapshot(input.referenceSnapshot)
    : null;
  if (referenceSnapshotSupplied && !referenceSnapshot) {
    throw new Error("The durable LTX reference snapshot is malformed or unsupported.");
  }
  if (referenceSnapshot?.version === 2) {
    throw new Error(
      "LTX reference snapshot v2 is legacy recovery only; new admissions require version 3.",
    );
  }
  if (
    input.id !== undefined
    && !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.id)
  ) {
    throw new Error("A caller-reserved render job id must be a UUID v4.");
  }
  const referenceRun = referenceSnapshot?.version === 3
    ? referenceSnapshot.intent.runEvidence.currentInputs.run
    : null;
  if (referenceRun && input.id !== undefined && input.id !== referenceRun.runId) {
    throw new Error(
      "The durable LTX reference snapshot Run id must match the caller-reserved render job id.",
    );
  }
  if (
    referenceRun
    && (
      referenceRun.projectId !== input.projectId
      || referenceRun.shotId !== input.shotId
    )
  ) {
    throw new Error(
      "The durable LTX reference snapshot Run must own the admitted project and Shot.",
    );
  }
  if (
    referenceSnapshot?.version === 3
    && input.sourceSeed !== undefined
    && input.sourceSeed !== referenceSnapshot.seed
  ) {
    throw new Error("The LTX reference source seed conflicts with its durable snapshot.");
  }
  const authority=input.directorAuthorization;
  if(authority){
    if(input.stage!=="clip"||referenceSnapshot?.version!==3||authority.proposal.projectId!==input.projectId||authority.proposal.shotId!==input.shotId
      ||authority.proposal.sourceSha!==authority.sourceSha||authority.proposal.proposalSha!==authority.proposalSha)throw new Error("Director motion authorization must bind this exact guarded clip snapshot.");
    const {proposalSha,...proposalIdentity}=authority.proposal;
    if(stableJsonSha256(proposalIdentity)!==proposalSha||stableJsonSha256(authority.proposal.source)!==authority.sourceSha)throw new Error("The motion-test proposal identity is malformed.");
    assertDirectorMotionTestSnapshot(authority.proposal,referenceSnapshot);
  }
  const admittedJobId = referenceRun?.runId ?? input.id;
  const referenceAdmission = referenceSnapshot !== null;
  try {
    const created = transaction(() => {
      assertNoDestructiveMaintenance();
      const ts = now();
      const id = admittedJobId ?? randomUUID();
      cockpitDb()
        .prepare(
          `INSERT INTO cockpit_jobs (
            id, kind, job_class, status, project_id, shot_id, stage, parent_id,
            payload_json, result_json, created_at, updated_at
          ) VALUES (?, 'render-stage', 'gpu', ?, ?, ?, ?, ?, ?, '{}', ?, ?)`,
        )
        .run(
          id,
          referenceAdmission ? "admitting" : "queued",
          input.projectId,
          input.shotId,
          input.stage,
          input.parentId ?? null,
          json({
            stage: input.stage,
            ...(referenceSnapshot?.version === 3
              ? { sourceSeed: referenceSnapshot.seed }
              : input.sourceSeed === undefined
                ? {}
                : { sourceSeed: input.sourceSeed }),
            skipFree: input.skipFree === true,
            ...(authority ? {directorAuthorization:{authorizationId:authority.authorizationId,authorizationSha:authority.authorizationSha,requestId:authority.requestId,
              sourceSha:authority.sourceSha,proposalMessageId:authority.proposalMessageId,proposalSha:authority.proposalSha}} : {}),
            ...(input.lane ? { lane: input.lane } : {}),
            ...(referenceSnapshot
              ? { referenceSnapshot }
              : {}),
          }),
          ts,
          ts,
        );
      const admitted = rowToJob(rowById(id)!);
      if(authority){
        const reservation=reserveProductionClipInCurrentTransaction({...authority,projectId:input.projectId,shotId:input.shotId,runId:id});
        if(reservation.runId!==id)throw new Error(`This request already owns Run ${reservation.runId}; a duplicate Run cannot commit.`);
      }
      if (referenceSnapshot?.version === 3) {
        try {
          startLtxReferenceGenerationReceipt({
            job: admitted,
          });
        } catch (error) {
          throw new Error(
            `Could not initialize the guarded LTX Generation Receipt: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        }
      }
      return admitted;
    });
    traceJobCreated(created);
    return created;
  } catch (error) {
    if (isActiveJobConstraint(error)) {
      throw new Error("ACTIVE_JOB_EXISTS");
    }
    throw error;
  }
}

function exactLtxReferenceAdmissionTransition(
  identity: LtxReferenceJobIdentity,
  nextStatus: "queued" | "failed" | "stopped",
  error: string | null,
): JobRecord | null {
  const id = workflowPackageResourceText(identity.id, "id");
  const projectId = workflowPackageResourceText(identity.projectId, "projectId");
  const shotId = workflowPackageResourceText(identity.shotId, "shotId");
  const mutation = transaction(() => {
    const previous = getJob(id);
    const snapshot = previous?.payload.referenceSnapshot
      ? parseLtxReferenceJobSnapshot(previous.payload.referenceSnapshot, {
          expectedRunId: previous.id,
        })
      : null;
    if (
      !previous
      || previous.kind !== "render-stage"
      || previous.status !== "admitting"
      || previous.projectId !== projectId
      || previous.shotId !== shotId
      || previous.stage !== "clip"
      || previous.payload.lane !== "ltx-template-reference"
    ) {
      return null;
    }
    if (
      nextStatus === "queued"
      && (
        previous.stopRequested
        || !snapshot
        || !generationReceiptInitialized(id)
        || !exactLtxReferenceShotClaim(previous, { id, projectId, shotId })
        || ltxReferenceInputIntegrityFailed(id)
      )
    ) {
      return null;
    }
    const ts = now();
    const terminal = nextStatus === "failed" || nextStatus === "stopped";
    const changed = cockpitDb()
      .prepare(
        `UPDATE cockpit_jobs
         SET status = ?, last_error = ?, stop_requested = 0,
             finished_at = ?, updated_at = ?
         WHERE id = ? AND kind = 'render-stage' AND status = 'admitting'
           AND project_id = ? AND shot_id = ? AND stage = 'clip'
           AND json_extract(payload_json, '$.lane') = 'ltx-template-reference'
           AND (
             ? <> 'queued'
             OR (
               stop_requested = 0
               AND json_extract(result_json, '$.ltxReferenceShotClaim.runId') = id
               AND json_extract(result_json, '$.ltxReferenceShotClaim.projectId') = project_id
               AND json_extract(result_json, '$.ltxReferenceShotClaim.shotId') = shot_id
               AND NOT EXISTS (
                 SELECT 1 FROM generation_receipt_events
                 WHERE run_id = cockpit_jobs.id
                   AND link = 'input-artifact' AND state = 'failed'
               )
             )
           )`,
      )
      .run(
        nextStatus,
        error,
        terminal ? ts : null,
        ts,
        id,
        projectId,
        shotId,
        nextStatus,
      );
    if (changed.changes !== 1) return null;
    const updated = getJob(id);
    return updated ? { previous, updated } : null;
  });
  if (!mutation) return null;
  reportJobMutation(mutation.previous, mutation.updated);
  return mutation.updated;
}

/** Persist proof that db.json accepted this exact Run as the shot owner. */
export function recordLtxReferenceShotClaim(
  identity: LtxReferenceJobIdentity,
): JobRecord | null {
  const id = workflowPackageResourceText(identity.id, "id");
  const projectId = workflowPackageResourceText(identity.projectId, "projectId");
  const shotId = workflowPackageResourceText(identity.shotId, "shotId");
  const mutation = transaction(() => {
    const previous = getJob(id);
    if (
      !previous
      || previous.kind !== "render-stage"
      || previous.status !== "admitting"
      || previous.projectId !== projectId
      || previous.shotId !== shotId
      || previous.stage !== "clip"
      || previous.payload.lane !== "ltx-template-reference"
      || previous.stopRequested
      || !generationReceiptInitialized(id)
      || ltxReferenceInputIntegrityFailed(id)
    ) {
      return null;
    }
    const exactIdentity = { id, projectId, shotId };
    if (exactLtxReferenceShotClaim(previous, exactIdentity)) {
      return { previous, updated: previous, changed: false };
    }
    if (Object.hasOwn(previous.result, LTX_REFERENCE_SHOT_CLAIM_KEY)) return null;
    const ts = now();
    const result = {
      ...previous.result,
      [LTX_REFERENCE_SHOT_CLAIM_KEY]: {
        runId: id,
        projectId,
        shotId,
      },
    };
    const changed = cockpitDb()
      .prepare(
        `UPDATE cockpit_jobs
         SET result_json = ?, updated_at = ?
         WHERE id = ? AND kind = 'render-stage' AND status = 'admitting'
           AND project_id = ? AND shot_id = ? AND stage = 'clip'
           AND stop_requested = 0
           AND json_extract(payload_json, '$.lane') = 'ltx-template-reference'
           AND json_type(result_json, '$.ltxReferenceShotClaim') IS NULL
           AND NOT EXISTS (
             SELECT 1 FROM generation_receipt_events
             WHERE run_id = cockpit_jobs.id
               AND link = 'input-artifact' AND state = 'failed'
           )`,
      )
      .run(json(result), ts, id, projectId, shotId);
    if (changed.changes !== 1) return null;
    const updated = getJob(id);
    return updated ? { previous, updated, changed: true } : null;
  });
  if (!mutation) return null;
  if (mutation.changed) reportJobMutation(mutation.previous, mutation.updated);
  return mutation.updated;
}

/** Make one fully-receipted, shot-owned LTX reference admission worker-claimable. */
export function activateLtxReferenceJob(
  identity: LtxReferenceJobIdentity,
): JobRecord | null {
  return exactLtxReferenceAdmissionTransition(identity, "queued", null);
}

/** Terminalize an LTX reference admission without ever exposing it to a worker. */
export function failLtxReferenceJobAdmission(
  identity: LtxReferenceJobIdentity,
  error: string,
): JobRecord | null {
  const reason = workflowPackageResourceText(error, "error");
  return exactLtxReferenceAdmissionTransition(identity, "failed", reason);
}

/** Stop an LTX reference admission before activation. */
export function stopLtxReferenceJobAdmission(
  identity: LtxReferenceJobIdentity,
): JobRecord | null {
  return exactLtxReferenceAdmissionTransition(identity, "stopped", null);
}

/** Crash-recovery cursors for guarded LTX admissions that are not claimable yet. */
export function listAdmittingLtxReferenceJobs(): JobRecord[] {
  return (cockpitDb()
    .prepare(
      `SELECT * FROM cockpit_jobs
       WHERE kind = 'render-stage' AND status = 'admitting'
         AND stage = 'clip'
         AND json_extract(payload_json, '$.lane') = 'ltx-template-reference'
       ORDER BY created_at ASC, rowid ASC`,
    )
    .all() as JobRow[]).map(rowToJob);
}

/**
 * A chained lip-sync take: N sequential S2V segments, each seeded by the last
 * frame of the previous one, stitched into a single continuous clip. Claimed by
 * the GPU worker like a render-stage job; per-segment progress persists in
 * result_json so a restart resumes mid-chain (finished segments are kept, an
 * in-flight segment re-attaches by prompt id).
 */
/**
 * Insert a historical `render-chain` job row. THERE IS NO WORKER FOR ONE.
 *
 * The chain existed because 2.3's take was a fixed length: anything longer had
 * to be rendered in segments and concatenated. Its worker and both WAN
 * templates went in the 2.3 purge (2026-08-18), and `render-job-server` records
 * why keeping this reachable from production would have been "the worse half of
 * a migration" -- a row created, queued, and met by nothing that can run it.
 *
 * It survives ONLY so the ~60 sites that still READ `kind = 'render-chain'` can
 * be tested: the sqlite one-active-owner triggers, `gpuBusy`, startup
 * quarantine, trace labelling, the maintenance guard. Those readers are the
 * defence that stops a stored chain row entering the live queue, and deleting
 * their only writer would leave them untestable and looking dead -- which is how
 * they get deleted next, silently opening that path.
 *
 * Renamed from `createRenderChainJob` on 2026-08-30 so the store's public
 * surface can no longer be mistaken for a live one. `tests/ltx-recovery-lane`
 * asserts no production caller; 0 of 259 stored jobs are chains.
 */
export function insertHistoricalRenderChainJobForTests(input: {
  projectId: string;
  shotId: string;
  /** Seed captured when this Run was admitted; absent only on legacy rows/tests. */
  sourceSeed?: number;
  /** Owning render-batch Run, when the chain was admitted by a batch. */
  parentId?: string | null;
  /** Which model renders the segments (lip-sync S2V, motion TI2V, or LTX i2v). */
  engine: "lipsync" | "motion" | "ltx";
  /** Requested seconds the chain should cover. */
  targetSec: number;
  fps: number;
}): JobRecord {
  try {
    const created = transaction(() => {
      assertNoDestructiveMaintenance();
      const ts = now();
      const id = randomUUID();
      cockpitDb()
        .prepare(
          `INSERT INTO cockpit_jobs (
            id, kind, job_class, status, project_id, shot_id, stage,
            parent_id, payload_json, result_json, created_at, updated_at
          ) VALUES (?, 'render-chain', 'gpu', 'queued', ?, ?, 'clip', ?, ?, '{}', ?, ?)`,
        )
        .run(
          id,
          input.projectId,
          input.shotId,
          input.parentId ?? null,
          json({
            engine: input.engine,
            targetSec: input.targetSec,
            fps: input.fps,
            ...(input.sourceSeed === undefined
              ? {}
              : { sourceSeed: input.sourceSeed }),
          }),
          ts,
          ts,
        );
      return rowToJob(rowById(id)!);
    });
    traceJobCreated(created);
    return created;
  } catch (error) {
    if (isActiveJobConstraint(error)) {
      throw new Error("ACTIVE_JOB_EXISTS");
    }
    throw error;
  }
}

/* ------------------------------------------------------------ training */

export interface CreateTrainingJobInput {
  /** Server-reserved, so the Run and its launch files share one id. */
  readonly id: string;
  /** The Training Run (subject_training_runs.run_id) this attempt works on. */
  readonly runId: string;
  readonly payload: Readonly<Record<string, unknown>>;
  /** Writes composed atomically with the Run's insertion (the subject_training_runs row). */
  readonly initialize: (job: JobRecord) => void;
}

/**
 * Enqueue ONE training attempt (issue #181): a `training` Run on the GPU
 * ledger, queued for the one GPU worker to claim like any render. At most one
 * is admitting-to-running at a time across every set
 * (idx_cockpit_jobs_one_active_training); a second is refused with
 * ACTIVE_JOB_EXISTS. The only callers are the training routes' explicit start
 * and resume commands (lib/training/training-job-server.ts); nothing creates
 * one on its own (tests/training-authority.test.mjs).
 */
export function createTrainingJob(input: CreateTrainingJobInput): JobRecord {
  if (!CANONICAL_UUID_V4.test(input.id)) {
    throw new Error("A training Run id must be a canonical UUID v4.");
  }
  const runId = workflowPackageResourceText(input.runId, "runId");
  const payload = snapshotJsonObject(input.payload);
  if (
    typeof input.initialize !== "function"
    || utilTypes.isAsyncFunction(input.initialize)
    || utilTypes.isGeneratorFunction(input.initialize)
  ) {
    throw new Error("Training Run initialization must be synchronous.");
  }
  try {
    const created = transaction(() => {
      assertNoDestructiveMaintenance();
      const active = cockpitDb()
        .prepare(
          `SELECT id FROM cockpit_jobs
           WHERE kind = 'training' AND status IN ('admitting', 'queued', 'claimed', 'running')
           LIMIT 1`,
        )
        .get() as { id?: string } | undefined;
      if (active) throw new Error("ACTIVE_JOB_EXISTS");
      const ts = now();
      cockpitDb()
        .prepare(
          `INSERT INTO cockpit_jobs (
             id, kind, job_class, status, project_id, resource_type, resource_id,
             payload_json, result_json, created_at, updated_at
           ) VALUES (?, 'training', 'gpu', 'queued', ?, 'training-run', ?, ?, '{}', ?, ?)`,
        )
        .run(input.id, WORKFLOW_PACKAGE_LIBRARY_PROJECT_ID, runId, json(payload), ts, ts);
      const job = rowToJob(rowById(input.id)!);
      const initialized: unknown = input.initialize(job);
      if (initialized && (typeof initialized === "object" || typeof initialized === "function") && "then" in initialized) {
        throw new Error("Training Run initialization must be synchronous.");
      }
      return job;
    });
    traceJobCreated(created);
    return created;
  } catch (error) {
    if (error instanceof Error && error.message === "ACTIVE_JOB_EXISTS") throw error;
    if (isActiveJobConstraint(error)) throw new Error("ACTIVE_JOB_EXISTS");
    throw error;
  }
}

/** The training Run on the ledger (queued, claimed or running), or null. */
export function activeTrainingJob(): JobRecord | null {
  const row = cockpitDb()
    .prepare(
      `SELECT * FROM cockpit_jobs
       WHERE kind = 'training' AND status IN ('admitting', 'queued', 'claimed', 'running')
       ORDER BY created_at DESC LIMIT 1`,
    )
    .get() as JobRow | undefined;
  return row ? rowToJob(row) : null;
}

/** Every attempt at one Training Run, newest first. */
export function trainingJobsForRun(runId: string): JobRecord[] {
  return (cockpitDb()
    .prepare(
      `SELECT * FROM cockpit_jobs
       WHERE kind = 'training' AND resource_type = 'training-run' AND resource_id = ?
       ORDER BY created_at DESC, rowid DESC`,
    )
    .all(runId) as JobRow[]).map(rowToJob);
}

/** Research work the Forensics worker runs that is never a case attempt: a switched-on research contributor's own job
 * (lib/research/server-extensions.ts `RESEARCH_GPU_JOB_RUNNERS`; none in a public tree). */
export type ResearchForensicWorkerResource = "research-synthetic-splat";

/** One canonical Forensics worker job. Case callers atomically initialize their
 * attempt; research callers bind a new viewer session without inventing a case. */
export function createForensicAnalysisJob(input: {
  readonly id: string;
  readonly attemptId: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly initialize: (job: JobRecord) => void;
  /** Research navigation is a new job, never a historical case attempt; so is research training. */
  readonly resourceType?: "forensic-attempt" | "research-scene-view" | ResearchForensicWorkerResource;
}): JobRecord {
  if (!CANONICAL_UUID_V4.test(input.id) || !CANONICAL_UUID_V4.test(input.attemptId)) {
    throw new Error("Forensic job and attempt IDs must be canonical UUID v4.");
  }
  if (typeof input.initialize !== "function" || utilTypes.isAsyncFunction(input.initialize)) {
    throw new Error("Forensic admission initialization must be synchronous.");
  }
  const payload = snapshotJsonObject(input.payload);
  const savepoint = `forensic_job_${randomUUID().replaceAll("-", "")}`;
  const db = cockpitDb();
  db.exec(`SAVEPOINT ${savepoint}`);
  let created: JobRecord;
  try {
    created = (() => {
    assertNoDestructiveMaintenance();
    const ts = now();
    cockpitDb().prepare(`INSERT INTO cockpit_jobs (
      id, kind, job_class, status, project_id, resource_type, resource_id,
      payload_json, result_json, created_at, updated_at
    ) VALUES (?, 'forensic-analysis', 'gpu', 'queued', ?, ?, ?, ?, '{}', ?, ?)`)
      .run(input.id, WORKFLOW_PACKAGE_LIBRARY_PROJECT_ID, input.resourceType ?? "forensic-attempt", input.attemptId, json(payload), ts, ts);
    const job = rowToJob(rowById(input.id)!);
    const result: unknown = input.initialize(job);
    if (result && (typeof result === "object" || typeof result === "function") && "then" in result) {
      throw new Error("Forensic admission initialization must be synchronous.");
    }
    return job;
    })();
    db.exec(`RELEASE SAVEPOINT ${savepoint}`);
  } catch (error) {
    db.exec(`ROLLBACK TO SAVEPOINT ${savepoint}`);
    db.exec(`RELEASE SAVEPOINT ${savepoint}`);
    throw error;
  }
  traceJobCreated(created);
  return created;
}

/**
 * One Riemann Engine task (lib/riemann/job-server.ts). Same shape as `createForensicAnalysisJob`: a named SAVEPOINT,
 * so it nests in the caller's transaction, and a synchronous `initialize` that writes the run, attempt and
 * idempotency record in that same savepoint, so the four exist together or not at all.
 *
 * The payload is EXACTLY {version, runId, attemptId, specSha256}: `traceJobCreated` copies the whole payload into
 * tracing, so nothing else (no handle, path, recipient or key material) may ever ride here.
 */
export const RIEMANN_TASK_PAYLOAD_KEYS = Object.freeze(["attemptId", "runId", "specSha256", "version"] as const);
export function createRiemannTaskJob(input: {
  readonly id: string;
  readonly runId: string;
  readonly attemptId: string;
  readonly specSha256: string;
  readonly initialize: (job: JobRecord) => void;
}): JobRecord {
  if (!CANONICAL_UUID_V4.test(input.id) || !CANONICAL_UUID_V4.test(input.runId) || !CANONICAL_UUID_V4.test(input.attemptId)) {
    throw new Error("Riemann job, run and attempt IDs must be canonical UUID v4.");
  }
  if (!/^[0-9a-f]{64}$/.test(input.specSha256)) throw new Error("Riemann spec digest must be lowercase SHA-256 hex.");
  if (typeof input.initialize !== "function" || utilTypes.isAsyncFunction(input.initialize)) {
    throw new Error("Riemann admission initialization must be synchronous.");
  }
  const payload = { version: 1, runId: input.runId, attemptId: input.attemptId, specSha256: input.specSha256 };
  const savepoint = `riemann_job_${randomUUID().replaceAll("-", "")}`;
  const db = cockpitDb();
  db.exec(`SAVEPOINT ${savepoint}`);
  let created: JobRecord;
  try {
    assertNoDestructiveMaintenance();
    const ts = now();
    db.prepare(`INSERT INTO cockpit_jobs (
      id, kind, job_class, status, project_id, resource_type, resource_id,
      payload_json, result_json, created_at, updated_at
    ) VALUES (?, 'riemann-task', 'gpu', 'queued', ?, 'riemann-run', ?, ?, '{}', ?, ?)`)
      .run(input.id, WORKFLOW_PACKAGE_LIBRARY_PROJECT_ID, input.runId, json(payload), ts, ts);
    const job = rowToJob(rowById(input.id)!);
    const result: unknown = input.initialize(job);
    if (result && (typeof result === "object" || typeof result === "function") && "then" in result) {
      throw new Error("Riemann admission initialization must be synchronous.");
    }
    created = job;
    db.exec(`RELEASE SAVEPOINT ${savepoint}`);
  } catch (error) {
    db.exec(`ROLLBACK TO SAVEPOINT ${savepoint}`);
    db.exec(`RELEASE SAVEPOINT ${savepoint}`);
    throw error;
  }
  traceJobCreated(created);
  return created;
}

export const AUDIO_SEPARATION_ORPHAN_ERROR =
  "Stem separation was orphaned (server restarted mid-run).";

/**
 * Start an audio-separation job. Separation runs GPU Demucs inline in its route,
 * so the job carries a route-owned LEASE kept alive by heartbeats — a crash mid
 * -run lets the lease expire instead of wedging the GPU queue forever. Creation
 * also reaps any expired/legacy orphan and enforces a GLOBAL single-separation
 * mutex (one 32GB card), not just the per-project unique index.
 */
export function createAudioSeparationJob(
  projectId: string,
  lease: {
    owner: string;
    leaseMs: number;
    /** Durable ids let the shared GPU slot and ledger name the same operation. */
    id?: string;
    gpuLeaseOwner?: string;
  },
): AudioSeparationState | null {
  try {
    const created = transaction(() => {
      const db = cockpitDb();
      const nowMs = Date.now();
      const ts = new Date(nowMs).toISOString();
      // Reap orphans: an active separation whose lease expired (crashed route) or
      // was written by the pre-lease code (NULL lease — unowned by definition).
      db.prepare(
        `UPDATE cockpit_jobs
         SET status = 'failed', last_error = ?, finished_at = ?, updated_at = ?
         WHERE kind = 'audio-separation'
           AND status IN ('queued', 'claimed', 'running')
           AND (lease_expires_at IS NULL OR lease_expires_at <= ?)`,
      ).run(AUDIO_SEPARATION_ORPHAN_ERROR, ts, ts, ts);
      // Global mutex: one Demucs run at a time across ALL projects.
      const other = db
        .prepare(
          `SELECT id FROM cockpit_jobs
           WHERE kind = 'audio-separation' AND status IN ('queued', 'claimed', 'running')
           LIMIT 1`,
        )
        .get() as { id: string } | undefined;
      if (other) return null;
      const id = lease.id ?? randomUUID();
      const payload = lease.gpuLeaseOwner
        ? JSON.stringify({ gpuLeaseOwner: lease.gpuLeaseOwner })
        : "{}";
      db.prepare(
        `INSERT INTO cockpit_jobs (
          id, kind, job_class, status, project_id, payload_json, result_json,
          lease_owner, lease_expires_at, created_at, updated_at, started_at
        ) VALUES (?, 'audio-separation', 'gpu', 'running', ?, ?, '{}', ?, ?, ?, ?, ?)`,
      ).run(id, projectId, payload, lease.owner, addMs(nowMs, lease.leaseMs), ts, ts, ts);
      return rowToAudio(rowById(id)!);
    });
    if (created) {
      const job = getJob(created.id);
      if (job) traceJobCreated(job);
    }
    return created;
  } catch (error) {
    if (error instanceof Error && error.message.includes("UNIQUE constraint failed")) {
      return null;
    }
    throw error;
  }
}

/** Extend a route-owned separation lease. No-ops if the lease changed hands. */
export function heartbeatAudioSeparation(id: string, owner: string, leaseMs: number): void {
  const nowMs = Date.now();
  cockpitDb()
    .prepare(
      `UPDATE cockpit_jobs
       SET lease_expires_at = ?, updated_at = ?
       WHERE id = ? AND lease_owner = ? AND status IN ('queued', 'claimed', 'running')`,
    )
    .run(addMs(nowMs, leaseMs), new Date(nowMs).toISOString(), id, owner);
}

const TERMINAL_STATUSES: readonly JobStatus[] = ["succeeded", "failed", "stopped"];

export function isTerminalJobStatus(status: JobStatus): boolean {
  return TERMINAL_STATUSES.includes(status);
}

/** Writer identity for fenced updates — a stale worker's writes must be rejected. */
export interface JobWriteFence {
  owner: string;
  generation: number;
}

/**
 * Full durable worker identity for writes whose correctness depends on the
 * caller still owning a live job lease. `workerName` ties the generation on
 * the job row to the authoritative generation in `cockpit_worker_instances`.
 */
export interface StrictJobWriteFence extends JobWriteFence {
  workerName: string;
}

export type JobPatch = Partial<
  Pick<
    JobRecord,
    | "status"
    | "result"
    | "promptId"
    | "lastError"
    | "stopRequested"
    | "leaseOwner"
    | "leaseExpiresAt"
    | "workerGeneration"
    | "startedAt"
    | "finishedAt"
  >
>;

function nextJobValues(current: JobRecord, patch: JobPatch) {
  return {
    status: patch.status ?? current.status,
    result: patch.result ?? current.result,
    promptId: patch.promptId === undefined ? current.promptId : patch.promptId,
    lastError: patch.lastError === undefined ? current.lastError : patch.lastError,
    stopRequested: patch.stopRequested ?? current.stopRequested,
    leaseOwner: patch.leaseOwner === undefined ? current.leaseOwner : patch.leaseOwner,
    leaseExpiresAt:
      patch.leaseExpiresAt === undefined ? current.leaseExpiresAt : patch.leaseExpiresAt,
    workerGeneration:
      patch.workerGeneration === undefined ? current.workerGeneration : patch.workerGeneration,
    startedAt: patch.startedAt === undefined ? current.startedAt : patch.startedAt,
    finishedAt: patch.finishedAt === undefined ? current.finishedAt : patch.finishedAt,
  };
}

function reportJobMutation(previous: JobRecord, updated: JobRecord): void {
  traceJobMutation(previous, updated);
  try {
    updateRenderAttemptFromJob(updated);
  } catch (error) {
    /* advisory, never break the job ledger — but never vanish either */
    telemetryDeadLetter("gpu-job-store.updateRenderAttemptFromJob", error);
  }
}

export function updateJob(
  id: string,
  patch: JobPatch,
  fence?: JobWriteFence,
): JobRecord | null {
  const current = getJob(id);
  if (!current) return null;
  // The pre-queue state is changed only by the exact resource-bound admission
  // APIs above. A generic/stale writer cannot accidentally make an
  // unreceipted Workflow Package Run claimable or relabel its failure.
  if (
    current.status === "admitting"
    && (
      current.kind === "workflow-package"
      || (
        current.kind === "render-stage"
        && current.stage === "clip"
        && current.payload.lane === "ltx-template-reference"
      )
    )
    && patch.status !== undefined
    && patch.status !== "admitting"
  ) {
    return current;
  }
  if (
    current.status === "admitting"
    && current.kind === "render-stage"
    && current.stage === "clip"
    && current.payload.lane === "ltx-template-reference"
    && patch.result !== undefined
    && Object.hasOwn(patch.result, LTX_REFERENCE_SHOT_CLAIM_KEY)
  ) {
    return current;
  }
  // Terminal statuses are one-way: a late writer (route-side status poll, HMR
  // orphan) must never resurrect or re-label a finished job.
  if (
    patch.status &&
    patch.status !== current.status &&
    isTerminalJobStatus(current.status)
  ) {
    return current;
  }
  const next = nextJobValues(current, patch);
  // Optimistic status guard: the read-merge-write no-ops if the status moved
  // underneath us (e.g. worker marked 'stopped' while a route poll computed
  // 'succeeded'). Fenced writers additionally prove they still own the lease.
  let sql = `UPDATE cockpit_jobs
       SET status = ?, result_json = ?, prompt_id = ?, last_error = ?,
           stop_requested = CASE
             WHEN ? IN ('succeeded', 'failed', 'stopped') THEN 0
             ELSE MAX(stop_requested, ?)
           END,
           lease_owner = ?, lease_expires_at = ?, worker_generation = ?,
           started_at = ?, finished_at = ?, updated_at = ?
       WHERE id = ? AND status = ?`;
  const args: unknown[] = [
    next.status,
    json(next.result),
    next.promptId,
    next.lastError,
    next.status,
    next.stopRequested ? 1 : 0,
    next.leaseOwner,
    next.leaseExpiresAt,
    next.workerGeneration,
    next.startedAt,
    next.finishedAt,
    now(),
    id,
    current.status,
  ];
  if (fence) {
    sql += " AND lease_owner = ? AND worker_generation = ?";
    args.push(fence.owner, fence.generation);
  }
  /**
   * HONOUR THE CAS RESULT.
   *
   * This used to be `run(...)` with the result discarded, followed by
   * `return getJob(id)` — so a compare-and-swap that matched ZERO rows still
   * returned a truthy record and reported success. Every caller written as
   * `if (!updateJob(...)) return;` was therefore unguarded, and
   * `reportJobMutation` fired on a mutation that never happened, emitting a
   * `job.<status>` trace for a write nobody performed.
   *
   * Note this is `updateJob`, whose fence is OPTIONAL — the stricter sibling
   * `updateJobStrict` already checked `result.changes`. That asymmetry is what
   * made the bug easy to miss: the guarded path was correct, so the unguarded
   * one looked like it must be too.
   */
  const written = cockpitDb().prepare(sql).run(...args);
  if (written.changes !== 1) return null;
  const updated = getJob(id);
  if (updated) {
    reportJobMutation(current, updated);
  }
  return updated;
}

/**
 * True only while this exact worker incarnation owns a live, active lease.
 *
 * Checking the worker-instance row matters even when the job row still names
 * the caller: a hot reload/restart advances the authoritative generation and
 * immediately fences the prior process off before its lease timestamp lapses.
 */
export function ownsActiveJobLease(
  id: string,
  fence: StrictJobWriteFence,
): boolean {
  const ts = now();
  const row = cockpitDb()
    .prepare(
      `SELECT 1 AS owned
       FROM cockpit_jobs
       WHERE id = ?
         AND status IN ('claimed', 'running')
         AND lease_owner = ?
         AND worker_generation = ?
         AND lease_expires_at IS NOT NULL
         AND lease_expires_at > ?
         AND EXISTS (
           SELECT 1 FROM cockpit_worker_instances
           WHERE name = ? AND generation = ?
         )`,
    )
    .get(
      id,
      fence.owner,
      fence.generation,
      ts,
      fence.workerName,
      fence.generation,
    ) as { owned: 1 } | undefined;
  return row?.owned === 1;
}

/**
 * Atomically update a job only if the caller still owns its live durable
 * lease. Unlike `updateJob`, a failed SQL fence is observable as `null` and
 * cannot be mistaken for a successful write by re-reading the unchanged row.
 */
export function updateJobStrict(
  id: string,
  patch: JobPatch,
  fence: StrictJobWriteFence,
): JobRecord | null {
  const current = getJob(id);
  if (!current) return null;
  const next = nextJobValues(current, patch);
  const ts = now();
  const result = cockpitDb()
    .prepare(
      `UPDATE cockpit_jobs
       SET status = ?, result_json = ?, prompt_id = ?, last_error = ?,
           stop_requested = CASE
             WHEN ? IN ('succeeded', 'failed', 'stopped') THEN 0
             ELSE MAX(stop_requested, ?)
           END,
           lease_owner = ?, lease_expires_at = ?, worker_generation = ?,
           started_at = ?, finished_at = ?, updated_at = ?
       WHERE id = ?
         AND status = ?
         AND status IN ('claimed', 'running')
         AND lease_owner = ?
         AND worker_generation = ?
         AND lease_expires_at IS NOT NULL
         AND lease_expires_at > ?
         AND EXISTS (
           SELECT 1 FROM cockpit_worker_instances
           WHERE name = ? AND generation = ?
         )`,
    )
    .run(
      next.status,
      json(next.result),
      next.promptId,
      next.lastError,
      next.status,
      next.stopRequested ? 1 : 0,
      next.leaseOwner,
      next.leaseExpiresAt,
      next.workerGeneration,
      next.startedAt,
      next.finishedAt,
      ts,
      id,
      current.status,
      fence.owner,
      fence.generation,
      ts,
      fence.workerName,
      fence.generation,
    );
  if (result.changes !== 1) return null;

  const updated = getJob(id);
  if (!updated) return null;
  reportJobMutation(current, updated);
  return updated;
}

/**
 * Cross the Workflow Package submission boundary under one SQLite write
 * transaction. The durable `submitting` cursor and prompt id cannot become
 * visible unless every registered Run input becomes retained in that same
 * commit; a failed worker fence rolls both changes back.
 */
export function beginWorkflowPackageSubmissionStrict(
  id: string,
  submissionValue: Readonly<Record<string, unknown>>,
  resultPatchValue: Readonly<Record<string, unknown>>,
  fence: StrictJobWriteFence,
): JobRecord | null {
  const submission = snapshotJsonObject(submissionValue);
  const resultPatch = snapshotJsonObject(resultPatchValue);
  const candidateGraph = objectRecord(submission.candidateGraph);
  const hasModelVerification = Object.hasOwn(submission, "modelVerification");
  const modelVerification = hasModelVerification
    ? parseWorkflowModelDependencyVerification(submission.modelVerification)
    : null;
  const expectedSubmissionKeys = [
    "contractVersion",
    "phase",
    "promptId",
    "candidateGraphSha256",
    "candidateGraph",
    ...(hasModelVerification ? ["modelVerification"] : []),
  ].sort();
  const observedSubmissionKeys = Object.keys(submission).sort();
  if (
    submission.contractVersion !== 1
    || submission.phase !== "submitting"
    || submission.promptId !== id
    || typeof submission.candidateGraphSha256 !== "string"
    || !/^[a-f0-9]{64}$/.test(submission.candidateGraphSha256)
    || !candidateGraph
    || stableJsonSha256(candidateGraph) !== submission.candidateGraphSha256
    || observedSubmissionKeys.length !== expectedSubmissionKeys.length
    || observedSubmissionKeys.some(
      (key, index) => key !== expectedSubmissionKeys[index],
    )
    || (hasModelVerification && !modelVerification)
  ) {
    throw new Error("Workflow Package submission cursor is malformed.");
  }

  const mutation = transaction(() => {
    const previous = getJob(id);
    if (
      !previous
      || previous.kind !== "workflow-package"
      || (previous.status !== "claimed" && previous.status !== "running")
      || previous.leaseOwner !== fence.owner
      || previous.workerGeneration !== fence.generation
    ) return null;
    const existingSubmission = objectRecord(previous.result.workflowPackageSubmission);
    const existingCandidate = existingSubmission
      ? objectRecord(existingSubmission.candidateGraph)
      : null;
    if (
      existingSubmission
      && (
        existingSubmission.phase !== "submitting"
        || existingSubmission.promptId !== submission.promptId
        || existingSubmission.candidateGraphSha256 !== submission.candidateGraphSha256
        || !existingCandidate
        || stableJsonSha256(existingCandidate) !== submission.candidateGraphSha256
        || stableJsonSha256(existingSubmission.modelVerification ?? null)
          !== stableJsonSha256(modelVerification ?? null)
      )
    ) return null;

    const preparedPackages = cockpitDb().prepare(
      `SELECT payload_json
       FROM generation_receipt_events
       WHERE run_id = ? AND event_key = 'initial:workflow-package'
         AND link = 'workflow-package' AND state = 'present'`,
    ).all(id) as Array<{ payload_json: string }>;
    if (preparedPackages.length !== 1) return null;
    let preparedPackage: Record<string, unknown> | null = null;
    try {
      preparedPackage = objectRecord(
        JSON.parse(preparedPackages[0].payload_json) as unknown,
      );
    } catch {
      return null;
    }
    const hasModelManifest = Boolean(
      preparedPackage && Object.hasOwn(preparedPackage, "modelManifest"),
    );
    if (hasModelManifest) {
      try {
        const manifest = snapshotWorkflowModelDependencyManifest(
          preparedPackage!.modelManifest,
        );
        assertWorkflowModelDependencyVerificationMatchesManifest(
          modelVerification,
          manifest,
        );
      } catch (error) {
        throw new Error(
          "Workflow Package submission cursor model verification differs from its prepared model manifest.",
          { cause: error },
        );
      }
    } else if (hasModelVerification) {
      throw new Error(
        "Workflow Package submission cursor cannot claim model verification without a prepared model manifest.",
      );
    }

    const preparedCandidates = cockpitDb().prepare(
      `SELECT payload_json
       FROM generation_receipt_events
       WHERE run_id = ? AND event_key = 'initial:submitted-graph'
         AND link = 'submitted-graph' AND state = 'not-run'`,
    ).all(id) as Array<{ payload_json: string }>;
    if (preparedCandidates.length !== 1) return null;
    let preparedCandidate: Record<string, unknown> | null = null;
    try {
      preparedCandidate = objectRecord(
        JSON.parse(preparedCandidates[0].payload_json) as unknown,
      );
    } catch {
      return null;
    }
    const preparedGraph = objectRecord(preparedCandidate?.candidateGraph);
    if (
      preparedCandidate?.contractVersion !== 1
      || preparedCandidate.candidateGraphSha256 !== submission.candidateGraphSha256
      || !preparedGraph
      || stableJsonSha256(preparedGraph) !== submission.candidateGraphSha256
    ) return null;

    const ts = now();
    const ownsLiveFence = cockpitDb().prepare(
      `SELECT 1 AS owned
       FROM cockpit_jobs
       WHERE id = ? AND kind = 'workflow-package'
         AND status IN ('claimed', 'running')
         AND lease_owner = ? AND worker_generation = ?
         AND lease_expires_at IS NOT NULL AND lease_expires_at > ?
         AND EXISTS (
           SELECT 1 FROM cockpit_worker_instances
           WHERE name = ? AND generation = ?
         )`,
    ).get(
      id,
      fence.owner,
      fence.generation,
      ts,
      fence.workerName,
      fence.generation,
    ) as { owned?: 1 } | undefined;
    if (ownsLiveFence?.owned !== 1) return null;

    const invalidInput = cockpitDb().prepare(
      `SELECT 1 AS invalid
       FROM workflow_package_run_inputs
       WHERE run_id = ? AND state NOT IN ('ready', 'retained')
       LIMIT 1`,
    ).get(id) as { invalid?: 1 } | undefined;
    if (invalidInput?.invalid === 1) return null;
    const inputStates = cockpitDb().prepare(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN state = 'ready' THEN 1 ELSE 0 END) AS ready,
         SUM(CASE WHEN state = 'retained' THEN 1 ELSE 0 END) AS retained
       FROM workflow_package_run_inputs
       WHERE run_id = ?`,
    ).get(id) as { total: number; ready: number | null; retained: number | null };
    const ready = inputStates.ready ?? 0;
    const retained = inputStates.retained ?? 0;
    if (
      existingSubmission
        ? ready !== 0 || retained !== inputStates.total
        : retained !== 0 || ready !== inputStates.total
    ) return null;

    const nextResult = {
      ...previous.result,
      ...resultPatch,
      workflowPackageSubmission: submission,
    };
    const updatedJob = cockpitDb().prepare(
      `UPDATE cockpit_jobs
       SET result_json = ?, prompt_id = ?, updated_at = ?
       WHERE id = ? AND kind = 'workflow-package'
         AND status IN ('claimed', 'running')
         AND lease_owner = ? AND worker_generation = ?
         AND lease_expires_at IS NOT NULL AND lease_expires_at > ?
         AND EXISTS (
           SELECT 1 FROM cockpit_worker_instances
           WHERE name = ? AND generation = ?
         )`,
    ).run(
      json(nextResult),
      id,
      ts,
      id,
      fence.owner,
      fence.generation,
      ts,
      fence.workerName,
      fence.generation,
    );
    if (updatedJob.changes !== 1) {
      throw new Error("Workflow Package submission fence changed during commit.");
    }

    cockpitDb().prepare(
      `UPDATE workflow_package_run_inputs
       SET state = 'retained', retained_at = ?, updated_at = ?
       WHERE run_id = ? AND state = 'ready'`,
    ).run(ts, ts, id);
    const notRetained = cockpitDb().prepare(
      `SELECT 1 AS invalid
       FROM workflow_package_run_inputs
       WHERE run_id = ? AND state != 'retained'
       LIMIT 1`,
    ).get(id) as { invalid?: 1 } | undefined;
    if (notRetained?.invalid === 1) {
      throw new Error("Workflow Package Run inputs could not be retained atomically.");
    }

    const updated = getJob(id);
    if (!updated) throw new Error("Workflow Package submission commit disappeared.");
    return { previous, updated };
  });
  if (!mutation) return null;
  reportJobMutation(mutation.previous, mutation.updated);
  return mutation.updated;
}

/** Strict shallow result merge under the same live ownership proof. */
export function mergeJobResultStrict(
  id: string,
  patch: Record<string, unknown>,
  fence: StrictJobWriteFence,
): JobRecord | null {
  const current = getJob(id);
  if (!current) return null;
  return updateJobStrict(
    id,
    { result: { ...current.result, ...patch } },
    fence,
  );
}

/**
 * Shallow-merge durable result evidence without erasing receipts written by an
 * earlier phase of the same job (for example prepared template parity before
 * `/prompt`, followed by output/parity settlement after execution).
 */
export function mergeJobResult(
  id: string,
  patch: Record<string, unknown>,
  fence?: JobWriteFence,
): JobRecord | null {
  const current = getJob(id);
  if (!current) return null;
  return updateJob(id, { result: { ...current.result, ...patch } }, fence);
}

export function updateRenderBatchJob(
  id: string,
  patch: Partial<{
    status: JobStatus;
    currentShotId: string | null;
    currentStage: "keyframe" | "clip" | null;
    currentPromptId: string | null;
    assembling: boolean;
    done: number;
    failed: number;
    total: number;
    error: string | null;
    finishedAt: string | null;
    stopRequested: boolean;
  }>,
): RenderBatchJobState | null {
  const current = getRenderBatchJob(id);
  if (!current) return null;
  const currentJob = getJob(id);
  const result = {
    currentShotId:
      patch.currentShotId === undefined ? current.currentShotId : patch.currentShotId,
    currentStage:
      patch.currentStage === undefined ? current.currentStage : patch.currentStage,
    currentPromptId:
      patch.currentPromptId === undefined ? current.currentPromptId : patch.currentPromptId,
    assembling: patch.assembling ?? (current.phase === "assembling"),
    done: patch.done ?? current.done,
    failed: patch.failed ?? current.failed,
    total: patch.total ?? current.total,
  };
  updateJob(id, {
    ...(patch.status ? { status: patch.status } : {}),
    result,
    lastError: patch.error === undefined ? current.error : patch.error,
    finishedAt: patch.finishedAt === undefined ? current.finishedAt : patch.finishedAt,
    stopRequested: patch.stopRequested ?? currentJob?.stopRequested ?? false,
  });
  return getRenderBatchJob(id);
}

export function updateRenderBatchPhase(
  id: string,
  phase: "running" | "completed" | "failed" | "stopped",
  patch: Omit<Parameters<typeof updateRenderBatchJob>[1], "status"> = {},
): RenderBatchJobState | null {
  const status =
    phase === "completed"
      ? "succeeded"
      : phase === "failed"
        ? "failed"
        : phase === "stopped"
          ? "stopped"
          : "running";
  return updateRenderBatchJob(id, {
    ...patch,
    status,
    stopRequested: phase === "running" ? patch.stopRequested : false,
  });
}

export function requestStopRenderBatch(projectId: string): RenderBatchJobState | null {
  const row = cockpitDb()
    .prepare(
      `SELECT * FROM cockpit_jobs
       WHERE project_id = ? AND kind = 'render-batch' AND status IN ('queued', 'claimed', 'running')
       ORDER BY updated_at DESC LIMIT 1`,
    )
    .get(projectId) as JobRow | undefined;
  if (!row) return latestRenderBatch(projectId);
  return updateRenderBatchJob(row.id, { stopRequested: true });
}

export function requestStopJob(id: string): JobRecord | null {
  const current = getJob(id);
  if (current?.status === "admitting") {
    // Admission may already own a filesystem-backed entity. Keep the Run in
    // its recoverable phase until the server reconciler clears that exact CAS;
    // terminalizing here would orphan item.promptId forever after a crash.
    return updateJob(id, { stopRequested: true });
  }
  return updateJob(id, { stopRequested: true });
}

export function finishAudioSeparationJob(
  id: string,
  status: "succeeded" | "failed" = "succeeded",
  error: string | null = null,
): void {
  updateJob(id, {
    status,
    lastError: error,
    finishedAt: now(),
  });
}

export function bootWorkerGeneration(name: string): number {
  return transaction(() => {
    const db = cockpitDb();
    const ts = now();
    const row = db
      .prepare("SELECT generation FROM cockpit_worker_instances WHERE name = ?")
      .get(name) as { generation?: number } | undefined;
    const generation = (row?.generation ?? 0) + 1;
    db.prepare(
      `INSERT INTO cockpit_worker_instances (name, generation, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(name) DO UPDATE SET generation = excluded.generation, updated_at = excluded.updated_at`,
    ).run(name, generation, ts);
    return generation;
  });
}

/**
 * The authoritative row, with `updated_at` -- written on every bump by
 * `bootWorkerGeneration` and, until 2026-09-01, read by nobody. It answers
 * "when did the worker last take my code", which is what the System page
 * shows (#83).
 */
export function workerInstance(name: string): { generation: number; updatedAt: string | null } | null {
  const row = cockpitDb()
    .prepare("SELECT generation, updated_at FROM cockpit_worker_instances WHERE name = ?")
    .get(name) as { generation?: number; updated_at?: string | null } | undefined;
  if (!row || typeof row.generation !== "number") return null;
  return { generation: row.generation, updatedAt: row.updated_at ?? null };
}

export function currentWorkerGeneration(name: string): number {
  const row = cockpitDb()
    .prepare("SELECT generation FROM cockpit_worker_instances WHERE name = ?")
    .get(name) as { generation?: number } | undefined;
  return row?.generation ?? 0;
}

/**
 * THE MODEL A QUEUED GPU JOB WILL PUT ON THE CARD, from what admission wrote
 * (#84). `payload.engine` is the exact answer when present -- the Workflow
 * Package contracts write `z-image` / `qwen-image-edit` / `ltx`, the legacy
 * chain rows `motion` / `lipsync` -- and the indexed `stage` column is the
 * coarse one: clips are LTX, keyframes are image work. Qwen is returned as
 * itself: it is never the resident family (`EngineFamily` is z-image | ltx), so
 * it never wins an affinity pick, which is right -- it forces a real free
 * either way.
 */
export type GpuClaimFamily = "z-image" | "ltx" | "qwen-image-edit";

export function gpuJobEngineFamily(job: {
  stage: string | null;
  engine: unknown;
}): GpuClaimFamily | null {
  if (job.engine === "z-image" || job.engine === "ltx" || job.engine === "qwen-image-edit") return job.engine;
  if (typeof job.engine === "string") return null; // a legacy chain engine: motion / lipsync
  if (job.stage === "clip") return "ltx";
  if (job.stage === "keyframe") return "z-image";
  return null;
}

export interface GpuClaimCandidate {
  id: string;
  stage: string | null;
  engine: unknown;
}

/**
 * WHICH CLAIMABLE JOB GOES NEXT (#84). Candidates arrive in `created_at` order,
 * the FIFO that was the whole rule until 2026-09-02. With a resident engine
 * known, the oldest job that needs THAT engine goes first, so a queue fed by
 * more than one producer -- a second tab, the Board, a resumed batch -- still
 * drains grouped by model instead of alternating and paying a page-cache miss
 * (about 25s, measured in 682c3e8) per swap. With no preference, or no job
 * that wants the resident engine, it is the FIFO exactly as before.
 *
 * Pure and exported so the ordering is asserted directly; `claimNextGpuJob`
 * calls exactly this and the SQL stays a plain candidate list -- one rule.
 */
export function pickGpuClaim(
  candidates: readonly GpuClaimCandidate[],
  prefer: "z-image" | "ltx" | null,
): { id: string; skippedOlder: number } | null {
  if (!candidates.length) return null;
  if (prefer) {
    const index = candidates.findIndex((candidate) => gpuJobEngineFamily(candidate) === prefer);
    if (index > 0) return { id: candidates[index].id, skippedOlder: index };
    if (index === 0) return { id: candidates[0].id, skippedOlder: 0 };
  }
  return { id: candidates[0].id, skippedOlder: 0 };
}

export function claimNextGpuJob(input: {
  workerName: string;
  owner: string;
  generation: number;
  leaseMs: number;
  /**
   * The engine family already on the card (`residentEngine()`), so the claim
   * can prefer a job that reuses it. Absent or null: plain FIFO.
   */
  preferEngine?: "z-image" | "ltx" | null;
}): JobRecord | null {
  // A server that has been told to stop claims nothing it would not live to run;
  // the job stays queued for the next server (lib/server/shutdown.ts).
  if (serverShuttingDown()) return null;
  return transaction(() => {
    const db = cockpitDb();
    const nowMs = Date.now();
    const ts = new Date(nowMs).toISOString();
    const expires = addMs(nowMs, input.leaseMs);
    // Admission is a short durable ownership phase: it blocks a new GPU claim
    // while receipts/entity ownership are established, but can never itself be
    // selected below. Activation changes exactly one Run to queued.
    const admission = db
      .prepare(
        `SELECT id FROM cockpit_jobs
         WHERE kind = 'workflow-package' AND status = 'admitting'
         LIMIT 1`,
      )
      .get() as { id: string } | undefined;
    if (admission) return null;
    // Busy = an active gpu row with a still-VALID lease. A NULL lease must NOT
    // count as busy: every live claim/separation sets a lease, so NULL means a
    // legacy/orphaned row — treating it as busy wedged the queue forever.
    const busy = db
      .prepare(
        `SELECT id FROM cockpit_jobs
         WHERE job_class = 'gpu'
           AND status IN ('claimed', 'running')
           AND lease_expires_at > ?
         LIMIT 1`,
      )
      .get(ts) as { id: string } | undefined;
    if (busy) return null;
    /*
     * A TRAINING RUN THAT IS CLAIMED OR RUNNING OWNS THE CARD WHETHER OR NOT
     * ITS LEASE IS FRESH (issue #181). Its trainer is a process of its own, in
     * a scope of its own, and it keeps the whole GPU pool while Next restarts:
     * a lapsed lease means the worker that watched it died, not that the
     * trainer did. So while one is on the ledger, the only claim is that Run
     * itself (its runner re-attaches, or settles it), never the next job in
     * line, whatever the engine affinity would prefer.
     */
    const liveTraining = db
      .prepare(
        `SELECT id FROM cockpit_jobs
         WHERE kind IN ('training', 'forensic-analysis', 'riemann-task') AND status IN ('claimed', 'running')
         ORDER BY created_at ASC LIMIT 1`,
      )
      .get() as { id: string } | undefined;
    // Claimable = queued, or claimed/running whose lease expired OR is NULL
    // (orphan) — claiming an orphan lets the worker reap/re-attach it.
    //
    // ALL claimable rows, oldest first, then ONE pick in TypeScript
    // (`pickGpuClaim`) so the affinity rule has a single home. The list is a
    // handful of rows at most: a queue is what waits on one GPU.
    const candidates = db
      .prepare(
        `SELECT id, stage, payload_json FROM cockpit_jobs
         WHERE job_class = 'gpu'
           AND (
             status = 'queued'
             OR (status IN ('claimed', 'running') AND (lease_expires_at IS NULL OR lease_expires_at <= ?))
           )
         ORDER BY created_at ASC`,
      )
      .all(ts) as { id: string; stage: string | null; payload_json: string }[];
    const pick = pickGpuClaim(
      candidates.filter((candidate) => !liveTraining || candidate.id === liveTraining.id).map((candidate) => {
        let engine: unknown = undefined;
        try {
          const payload = JSON.parse(candidate.payload_json) as { engine?: unknown };
          engine = payload?.engine;
        } catch {
          engine = undefined;
        }
        return { id: candidate.id, stage: candidate.stage, engine };
      }),
      input.preferEngine ?? null,
    );
    if (!pick) return null;
    const row = db.prepare("SELECT * FROM cockpit_jobs WHERE id = ?").get(pick.id) as JobRow | undefined;
    if (!row) return null;
    if (pick.skippedOlder > 0) {
      emitTrace({
        source: "ledger",
        kind: "job.claim.affinity",
        message: `Claimed ${row.kind} for the resident ${input.preferEngine} ahead of ${pick.skippedOlder} older job(s) needing a model swap`,
        jobId: row.id,
        path: ["ledger", "gpu-worker", "model-residency"],
        meta: { preferred: input.preferEngine, skippedOlder: pick.skippedOlder, stage: row.stage },
      });
    }
    db.prepare(
      `UPDATE cockpit_jobs
       SET status = 'claimed', attempts = attempts + 1, lease_owner = ?,
           lease_expires_at = ?, worker_generation = ?, updated_at = ?
       WHERE id = ?
         AND (
           status = 'queued'
           OR (status IN ('claimed', 'running') AND (lease_expires_at IS NULL OR lease_expires_at <= ?))
         )`,
    ).run(input.owner, expires, input.generation, ts, row.id, ts);
    const claimed = getJob(row.id);
    if (claimed) {
      emitTrace({
        source: "ledger",
        kind: "job.claimed",
        message: `Claimed ${claimed.kind}`,
        projectId: claimed.projectId,
        shotId: claimed.shotId,
        jobId: claimed.id,
        parentId: claimed.parentId,
        path: ["ledger", "worker-lease", "gpu-worker"],
        meta: {
          owner: input.owner,
          generation: input.generation,
          leaseExpiresAt: expires,
        },
      });
    }
    return claimed;
  });
}

/**
 * Extend a worker's lease. Returns FALSE when the lease could not be extended —
 * the row moved, the fence is stale, or this worker generation was superseded.
 *
 * It used to return void, so a heartbeat that matched zero rows was
 * indistinguishable from one that worked. A worker whose lease had quietly
 * lapsed kept running against a job that a successor could re-claim underneath
 * it, and the only visible symptom was `attempts` climbing every lease period
 * with no error anywhere.
 */
export function heartbeatJob(
  id: string,
  workerName: string,
  owner: string,
  generation: number,
  leaseMs: number,
): boolean {
  const nowMs = Date.now();
  const written = cockpitDb()
    .prepare(
      `UPDATE cockpit_jobs
       SET lease_expires_at = ?, updated_at = ?
       WHERE id = ?
         AND lease_owner = ?
         AND worker_generation = ?
         AND status IN ('claimed', 'running')
         AND EXISTS (
           SELECT 1 FROM cockpit_worker_instances
           WHERE name = ? AND generation = ?
         )`,
    )
    .run(
      addMs(nowMs, leaseMs),
      new Date(nowMs).toISOString(),
      id,
      owner,
      generation,
      workerName,
      generation,
    );
  return written.changes === 1;
}
