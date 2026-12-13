import "server-only";
import { randomUUID } from "node:crypto";
import {
  claimLtxSlotGuarded,
  ltxSlotSnapshot,
  releaseLtxSlot,
  renewLtxSlot,
} from "@/lib/comfy/ltx-lock";
import { listIngredientsRenders } from "@/lib/projects/ingredients-store";
import { MAINTENANCE_SLOT_OWNER_PREFIX } from "@/lib/projects/maintenance-lock";
import { getProject } from "@/lib/projects/store";
import { cockpitDb } from "@/lib/server/sqlite";
import { readDirectHeavyWatches } from "@/lib/projects/direct-heavy-registry";
import {
  heavyJobKey,
  readHeavyJobs,
} from "@/lib/projects/heavy-library-registry";
import { inspectComfyQueueSafety } from "@/lib/projects/comfy-queue-safety";

// Workflow Package admission already owns a source snapshot/resource even
// though it is intentionally not worker-claimable yet.
const ACTIVE_JOB_STATUSES = "('admitting', 'queued', 'claimed', 'running')";

type MaintenanceScope =
  | { kind: "project"; projectId: string }
  | { kind: "shot"; projectId: string; shotId: string }
  | { kind: "library"; resourceId: string };

export interface ActiveMaintenanceJob {
  id: string;
  kind: string;
  status: string;
  resourceType: string | null;
  shotId: string | null;
  updatedAt: string;
}

export class DestructiveMaintenanceBusyError extends Error {
  readonly code = "DESTRUCTIVE_MAINTENANCE_BUSY";
  readonly projectId: string;
  readonly activeShotIds: string[];
  readonly activeJobs: ActiveMaintenanceJob[];

  constructor(
    projectId: string,
    message: string,
    activeShotIds: string[] = [],
    activeJobs: ActiveMaintenanceJob[] = [],
  ) {
    super(message);
    this.name = "DestructiveMaintenanceBusyError";
    this.projectId = projectId;
    this.activeShotIds = [...new Set(activeShotIds)];
    this.activeJobs = activeJobs;
  }
}

function rowToActiveJob(row: {
  id: string;
  kind: string;
  status: string;
  resource_type: string | null;
  shot_id: string | null;
  updated_at: string;
}): ActiveMaintenanceJob {
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    resourceType: row.resource_type,
    shotId: row.shot_id,
    updatedAt: row.updated_at,
  };
}

function activeJobs(scope: MaintenanceScope): ActiveMaintenanceJob[] {
  if (scope.kind === "library") {
    const rows = cockpitDb()
      .prepare(
        `SELECT id, kind, status, resource_type, shot_id, updated_at
         FROM cockpit_jobs
         WHERE status IN ${ACTIVE_JOB_STATUSES}`,
      )
      .all() as Parameters<typeof rowToActiveJob>[0][];
    return rows.map(rowToActiveJob);
  }
  if (scope.kind === "project") {
    const rows = cockpitDb()
      .prepare(
        `SELECT id, kind, status, resource_type, shot_id, updated_at
         FROM cockpit_jobs
         WHERE project_id = ? AND status IN ${ACTIVE_JOB_STATUSES}`,
      )
      .all(scope.projectId) as Parameters<typeof rowToActiveJob>[0][];
    return rows.map(rowToActiveJob);
  }
  // A parent batch can target this shot between child jobs, so it owns the
  // project's shot set even while no render-stage row names this shot.
  const rows = cockpitDb()
    .prepare(
      `SELECT id, kind, status, resource_type, shot_id, updated_at
       FROM cockpit_jobs
       WHERE project_id = ?
         AND status IN ${ACTIVE_JOB_STATUSES}
         AND (shot_id = ? OR kind = 'render-batch')`,
    )
    .all(scope.projectId, scope.shotId) as Parameters<typeof rowToActiveJob>[0][];
  return rows.map(rowToActiveJob);
}

function describeActiveJobs(rows: ActiveMaintenanceJob[]): string {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const label = row.status === "queued"
      ? `${row.kind} queued`
      : `${row.kind} ${row.status}`;
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([label, count]) => count === 1 ? label : `${count} ${label}`)
    .join(", ");
}

function jobBusyError(scope: MaintenanceScope, rows: ActiveMaintenanceJob[]): DestructiveMaintenanceBusyError {
  const activeShotIds = rows
    .map((row) => row.shotId)
    .filter((shotId): shotId is string => Boolean(shotId));
  if (scope.kind === "shot" && rows.some((row) => row.kind === "render-batch")) {
    activeShotIds.push(scope.shotId);
  }
  return new DestructiveMaintenanceBusyError(
    scope.kind === "library" ? scope.resourceId : scope.projectId,
    `Active generation work must settle before this destructive change: ${describeActiveJobs(rows)}.`,
    activeShotIds,
    rows,
  );
}

async function targetShotIds(scope: MaintenanceScope): Promise<Set<string>> {
  if (scope.kind === "library") return new Set();
  if (scope.kind === "shot") return new Set([scope.shotId]);
  const project = await getProject(scope.projectId);
  return new Set(project?.shots.map((shot) => shot.id) ?? []);
}

async function assertCrossStoreIdle(scope: MaintenanceScope): Promise<void> {
  const rows = activeJobs(scope);
  if (rows.length > 0) throw jobBusyError(scope, rows);

  const shotIds = await targetShotIds(scope);
  let renders: Awaited<ReturnType<typeof listIngredientsRenders>>;
  try {
    renders = await listIngredientsRenders();
  } catch {
    throw new DestructiveMaintenanceBusyError(
      scope.kind === "library" ? scope.resourceId : scope.projectId,
      "Effect-render ownership could not be verified; no destructive change was made.",
      [...shotIds],
    );
  }
  const activeEffects = renders.filter(
    (render) =>
      render.status === "rendering"
      && (scope.kind === "library"
        || (typeof render.shotId === "string" && shotIds.has(render.shotId))),
  );
  const activeEffectShotIds = activeEffects
    .map((render) => render.shotId)
    .filter((shotId): shotId is string => typeof shotId === "string");
  if (activeEffects.length > 0) {
    throw new DestructiveMaintenanceBusyError(
      scope.kind === "library" ? scope.resourceId : scope.projectId,
      "An effect or inpaint render must settle before this destructive change.",
      activeEffectShotIds,
    );
  }

  // The Ingredients read is asynchronous. Recheck the durable ledger after it
  // so a job admitted during that read cannot hide behind the earlier sample.
  const afterRead = activeJobs(scope);
  if (afterRead.length > 0) throw jobBusyError(scope, afterRead);
}

async function withMaintenance<T>(
  scope: MaintenanceScope,
  label: string,
  action: () => Promise<T>,
  options: {
    /** Test seam; production always performs a strict raw ComfyUI queue read. */
    inspectQueueSafety?: typeof inspectComfyQueueSafety;
  } = {},
): Promise<T> {
  // Durable watchers may survive a process generation while their SQLite slot
  // heartbeat appears stale. Renew those facts synchronously before a
  // destructive claimant is allowed to inspect/take the shared mutex.
  const nowMs = Date.now();
  for (const record of readDirectHeavyWatches()) {
    if (record.lifecycle === "external") {
      const slot = ltxSlotSnapshot();
      if (slot?.promptId !== record.ownerId) {
        throw new DestructiveMaintenanceBusyError(
          scope.kind === "library" ? scope.resourceId : scope.projectId,
          "Durable external-render ownership must be reconciled before this destructive change.",
        );
      }
      // Do not renew a process-local orchestrator from a different module or
      // process. Its own heartbeat proves liveness; recovery waits for grace.
      throw new DestructiveMaintenanceBusyError(
        scope.kind === "library" ? scope.resourceId : scope.projectId,
        "An external render orchestrator must settle before this destructive change.",
      );
    }
    if (!renewLtxSlot(record.ownerId, nowMs)) {
      throw new DestructiveMaintenanceBusyError(
        scope.kind === "library" ? scope.resourceId : scope.projectId,
        "Durable direct-render ownership must be reconciled before this destructive change.",
      );
    }
  }
  for (const job of Object.values(readHeavyJobs())) {
    if (!renewLtxSlot(heavyJobKey(job.kind, job.id), nowMs)) {
      throw new DestructiveMaintenanceBusyError(
        scope.kind === "library" ? scope.resourceId : scope.projectId,
        "Durable library-render ownership must be reconciled before this destructive change.",
      );
    }
  }
  const ownerId = `${MAINTENANCE_SLOT_OWNER_PREFIX}${randomUUID()}`;
  const scopeId = scope.kind === "library" ? scope.resourceId : scope.projectId;
  const initialRows = activeJobs(scope);
  if (initialRows.length > 0) throw jobBusyError(scope, initialRows);

  const claim = claimLtxSlotGuarded(ownerId, label, Date.now(), () => {
    const rows = activeJobs(scope);
    return rows.length > 0
      ? "Active generation work must settle before this destructive change."
      : null;
  });
  if (!claim.claimed) {
    throw new DestructiveMaintenanceBusyError(scopeId, claim.reason);
  }

  let leaseLost = false;
  const heartbeat = setInterval(() => {
    if (!renewLtxSlot(ownerId, Date.now())) leaseLost = true;
  }, 5_000);
  heartbeat.unref?.();
  try {
    // The cockpit ledger cannot see a graph queued manually on :8188. Sample
    // ComfyUI only AFTER winning the shared maintenance mutex and fail closed
    // on either a non-empty or unreadable queue. A manual submit after this
    // snapshot remains an unavoidable cross-system TOCTOU until ComfyUI offers
    // a shared admission primitive; this check closes the known pre-existing
    // manual-work race without pretending the two systems are transactional.
    const queueSafety = await (
      options.inspectQueueSafety ?? inspectComfyQueueSafety
    )();
    if (!queueSafety.safe) {
      throw new DestructiveMaintenanceBusyError(scopeId, queueSafety.reason);
    }
    await assertCrossStoreIdle(scope);
    if (leaseLost || !renewLtxSlot(ownerId, Date.now())) {
      throw new DestructiveMaintenanceBusyError(
        scopeId,
        "The maintenance reservation was lost; no destructive change was made.",
      );
    }
    return await action();
  } finally {
    clearInterval(heartbeat);
    releaseLtxSlot(ownerId);
  }
}

export function withProjectDestructiveMaintenance<T>(
  projectId: string,
  label: string,
  action: () => Promise<T>,
  options?: { inspectQueueSafety?: typeof inspectComfyQueueSafety },
): Promise<T> {
  return withMaintenance({ kind: "project", projectId }, label, action, options);
}

export function withShotDestructiveMaintenance<T>(
  projectId: string,
  shotId: string,
  label: string,
  action: () => Promise<T>,
  options?: { inspectQueueSafety?: typeof inspectComfyQueueSafety },
): Promise<T> {
  return withMaintenance({ kind: "shot", projectId, shotId }, label, action, options);
}

/**
 * Conservative global mutation fence for reusable source libraries. These
 * entities can feed any project, so their destructive/upload mutations wait
 * for every durable job/effect and hold the same heavy-GPU slot as direct
 * library renders.
 */
export function withLibraryDestructiveMaintenance<T>(
  resourceId: string,
  label: string,
  action: () => Promise<T>,
  options?: { inspectQueueSafety?: typeof inspectComfyQueueSafety },
): Promise<T> {
  return withMaintenance({ kind: "library", resourceId }, label, action, options);
}

/**
 * Configuration/source edits use the same atomic admission fence as deletes.
 * The aliases make that intent explicit at route call sites: a render must see
 * either the complete old configuration or the complete new configuration,
 * never a live mutation halfway through execution.
 */
export function withProjectSourceMutationMaintenance<T>(
  projectId: string,
  label: string,
  action: () => Promise<T>,
): Promise<T> {
  return withProjectDestructiveMaintenance(projectId, label, action);
}

/**
 * A SOURCE MUTATION IS NOT A DESTRUCTIVE ONE, and conflating them made the
 * product unusable while it rendered.
 *
 * Both of these delegated to the full destructive path, which CLAIMS THE GLOBAL
 * `ltx-slot`. That slot is held by whatever is rendering, anywhere, so every
 * edit route in the app -- shot, item, character, location, motion, prompt
 * candidate -- was refused for the whole duration of any render, with
 * `claimLtxSlotGuarded`'s own words: "A protected workload (...) holds the
 * shared heavy-work slot; one guarded task at a time."
 *
 * The producer-visible symptom was worse than "cannot edit". The Shot panel's
 * keyframe button PATCHes the shot before admitting the Run
 * (`shot-card.tsx`, to persist the draft and seed), so a 409 there meant the
 * admission never ran and NO job row was created. Queueing a second keyframe
 * looked broken while the API itself accepted it every time -- verified by
 * POSTing the admission directly during a render and getting 202 twice.
 *
 * WHAT THE DESTRUCTIVE MACHINERY IS ACTUALLY FOR: freeing GPU memory and
 * deleting files a render may hold. It renews durable watchers, takes the
 * shared mutex, probes ComfyUI's raw queue and asserts cross-store idle. A JSON
 * field edit frees nothing and deletes nothing, so none of that applies to it.
 *
 * WHAT STILL APPLIES, and is kept: the scoped active-job check. A shot whose own
 * render is in flight must not have its source edited, because the Run's frozen
 * snapshot would diverge from the record it was taken from. `activeJobs` is
 * already scoped correctly for that -- `shot_id = ? OR kind = 'render-batch'`
 * for a shot, and deliberately UNSCOPED for a library entity, whose bytes any
 * in-flight render may be binding. So editing a character during a render is
 * still refused, and editing a different shot is not.
 */
async function withSourceMutation<T>(
  scope: MaintenanceScope,
  action: () => Promise<T>,
): Promise<T> {
  const rows = activeJobs(scope);
  if (rows.length > 0) throw jobBusyError(scope, rows);
  return action();
}

/** Editorial metadata neither deletes media nor changes generation parameters.
 * Check only this project's admitted work; other projects keep using the GPU. */
export function withProjectTimelineMutationMaintenance<T>(projectId: string, action: () => Promise<T>): Promise<T> {
  return withSourceMutation({ kind: "project", projectId }, action);
}

export function withShotSourceMutationMaintenance<T>(
  projectId: string,
  shotId: string,
  label: string,
  action: () => Promise<T>,
): Promise<T> {
  void label;
  return withSourceMutation({ kind: "shot", projectId, shotId }, action);
}

export function withLibrarySourceMutationMaintenance<T>(
  resourceId: string,
  label: string,
  action: () => Promise<T>,
): Promise<T> {
  void label;
  return withSourceMutation({ kind: "library", resourceId }, action);
}

/**
 * A RENDER BATCH EDITS ONE OF ITS OWN SHOTS BETWEEN ITS CHILD JOBS.
 *
 * The shot fence counts an active render batch as owning every shot of its
 * project (`activeJobs`, `shot_id = ? OR kind = 'render-batch'`), so nobody
 * else edits a shot a batch may reach. The batch itself is that owner: it
 * binds a landing's still direction just before drawing the still, from the
 * opening still it drew moments earlier (§8bw), the way its keyframe gate
 * already writes a retake's seed. So this is the same scoped check with ONE
 * row set aside -- the batch's own, by id -- and every other active job still
 * refuses: a render of this very shot, or a batch that is not this one.
 * Nothing here takes the global slot; it is a JSON edit, like the rest.
 */
export function withRenderBatchShotSourceMutation<T>(
  batchId: string,
  projectId: string,
  shotId: string,
  action: () => Promise<T>,
): Promise<T> {
  const scope: MaintenanceScope = { kind: "shot", projectId, shotId };
  const rows = activeJobs(scope).filter((row) => !(row.id === batchId && row.kind === "render-batch"));
  if (rows.length > 0) return Promise.reject(jobBusyError(scope, rows));
  return action();
}
