import "server-only";
import { randomUUID } from "node:crypto";
import { cockpitDb } from "@/lib/server/sqlite";
import type { JsonValue } from "@/lib/receipts/types";
import {
  isContentSha,
  parsePlanningInputRef,
  planningCanonicalJson,
  planningInputRef,
  planningInputsSha,
  planningJsonValue,
  planningSha,
  type PlanningArtifact,
  type PlanningArtifactOrigin,
  type PlanningArtifactStatus,
  type PlanningInputs,
} from "@/lib/projects/planning/staleness";

/**
 * THE PLANNING ARTIFACT STORE (design §3.1): versioned, append-only planning
 * content in `planning_artifacts`.
 *
 * Content never changes after insert (a trigger enforces it); a new version is
 * a new row. What moves is `status` — draft -> accepted | rejected, accepted ->
 * superseded — and the artist's `locked` flag. At most one version per
 * (project, kind, key) is accepted, and accepting one supersedes the previous
 * one in the SAME transaction, so there is never a moment with two or with
 * none where there was one.
 */

export class PlanningError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "PlanningError";
    this.status = status;
  }
}

/**
 * The shared connection is inside SOMEONE ELSE'S transaction. Two modules
 * hold a BEGIN IMMEDIATE on `cockpitDb()` across awaits (the character and
 * project-keyframe adoption servers), so for that window a BEGIN here would
 * fail "cannot start a transaction within a transaction" -- and joining theirs
 * instead would let their rollback erase a planning write. This is a wait,
 * not a failure: a route answers 503 "try again", and the runner retries.
 */
export class PlanningStoreBusyError extends PlanningError {
  constructor() {
    super("The planning store is busy with another write; try again in a moment.", 503);
    this.name = "PlanningStoreBusyError";
  }
}

/** A store error that passes on its own: another transaction on the connection, or another process holding the file. */
export function isTransientPlanningStoreError(error: unknown): boolean {
  if (error instanceof PlanningStoreBusyError) return true;
  const message = error instanceof Error ? error.message : String(error);
  return /within a transaction|database is locked|SQLITE_BUSY/i.test(message);
}

/** One IMMEDIATE transaction. Synchronous on purpose: nothing awaits while it holds the write lock. */
export function planningTransaction<T>(fn: () => T): T {
  const db = cockpitDb();
  if ((db as { isTransaction?: boolean }).isTransaction === true) throw new PlanningStoreBusyError();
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

interface ArtifactRow {
  id: string;
  project_id: string;
  kind: string;
  key: string;
  version: number;
  schema_version: number;
  pass_version: string;
  inputs_json: string;
  inputs_sha: string;
  content_json: string;
  content_sha: string;
  findings_json: string;
  metrics_json: string;
  origin: string;
  model: string | null;
  room_pass_id: string | null;
  planning_job_id: string | null;
  status: string;
  locked: number;
  decided_by: string | null;
  decision_id: string | null;
  created_at: string;
  decided_at: string | null;
}

function rowToArtifact(row: ArtifactRow): PlanningArtifact {
  return {
    id: row.id,
    projectId: row.project_id,
    kind: row.kind,
    key: row.key,
    version: Number(row.version),
    schemaVersion: Number(row.schema_version),
    passVersion: row.pass_version,
    inputs: JSON.parse(row.inputs_json) as PlanningInputs,
    inputsSha: row.inputs_sha,
    content: JSON.parse(row.content_json) as JsonValue,
    contentSha: row.content_sha,
    findings: JSON.parse(row.findings_json) as JsonValue[],
    metrics: JSON.parse(row.metrics_json) as { [key: string]: JsonValue },
    origin: row.origin as PlanningArtifactOrigin,
    model: row.model,
    roomPassId: row.room_pass_id,
    planningJobId: row.planning_job_id,
    status: row.status as PlanningArtifactStatus,
    locked: Number(row.locked) === 1,
    decidedBy: row.decided_by,
    decisionId: row.decision_id,
    createdAt: row.created_at,
    decidedAt: row.decided_at,
  };
}

export function getPlanningArtifact(id: string): PlanningArtifact | null {
  const row = cockpitDb().prepare("SELECT * FROM planning_artifacts WHERE id = ?").get(id) as ArtifactRow | undefined;
  return row ? rowToArtifact(row) : null;
}

/**
 * THE EXACT RECORDED VERSION A PASS MAY REVISE (a correction's base, `planningBaseInput`): this project's own version of
 * this kind and key, whose content still reads as the sha it was recorded with. Refused, saying why, otherwise. Its
 * status is the admission's to judge; a pass already admitted revises the version it was admitted with.
 */
export function planningRevisionBase(projectId: string, kind: string, key: string, artifactId: string): PlanningArtifact {
  const artifact = getPlanningArtifact(artifactId);
  if (!artifact || artifact.projectId !== projectId || artifact.kind !== kind || artifact.key !== key) {
    throw new PlanningError("The version being revised does not belong to this stage and key.", 422);
  }
  if (planningSha(artifact.content) !== artifact.contentSha) {
    throw new PlanningError(`Version ${artifact.version} no longer reads as it was recorded; it cannot be revised.`, 409);
  }
  return artifact;
}

/** Every version of one (project, kind, key), newest first. */
export function listPlanningArtifactVersions(projectId: string, kind: string, key: string): PlanningArtifact[] {
  return (cockpitDb()
    .prepare(
      `SELECT * FROM planning_artifacts WHERE project_id = ? AND kind = ? AND key = ?
       ORDER BY version DESC`,
    )
    .all(projectId, kind, key) as ArtifactRow[]).map(rowToArtifact);
}

/** Every version of one kind in a project, all keys, newest first. */
export function listPlanningArtifactsOfKind(projectId: string, kind: string): PlanningArtifact[] {
  return (cockpitDb()
    .prepare(
      `SELECT * FROM planning_artifacts WHERE project_id = ? AND kind = ?
       ORDER BY key ASC, version DESC`,
    )
    .all(projectId, kind) as ArtifactRow[]).map(rowToArtifact);
}

/** Every version of every kind in a project, oldest first (read-only; the project archive and the cut's export read it). */
export function listProjectPlanningArtifacts(projectId: string): PlanningArtifact[] {
  return (cockpitDb()
    .prepare(`SELECT * FROM planning_artifacts WHERE project_id = ? ORDER BY kind ASC, key ASC, version ASC`)
    .all(projectId) as ArtifactRow[]).map(rowToArtifact);
}

export function currentAcceptedPlanningArtifact(projectId: string, kind: string, key: string): PlanningArtifact | null {
  const row = cockpitDb()
    .prepare(
      `SELECT * FROM planning_artifacts
       WHERE project_id = ? AND kind = ? AND key = ? AND status = 'accepted'`,
    )
    .get(projectId, kind, key) as ArtifactRow | undefined;
  return row ? rowToArtifact(row) : null;
}

/** The project's whole accepted set, `kind:key -> content_sha`: the one read staleness needs. */
export function acceptedPlanningContentShas(projectId: string): Map<string, string> {
  const rows = cockpitDb()
    .prepare(
      `SELECT kind, key, content_sha FROM planning_artifacts
       WHERE project_id = ? AND status = 'accepted'`,
    )
    .all(projectId) as { kind: string; key: string; content_sha: string }[];
  return new Map(rows.map((row) => [planningInputRef(row.kind, row.key), row.content_sha]));
}

/**
 * The input map a pass declares: for each `kind:key` it reads, the accepted
 * content sha, or null when nothing is accepted there yet (which refuses the
 * run). What a stage's `inputs()` hook is expected to return.
 */
export function acceptedPlanningInputShas(
  projectId: string,
  refs: readonly string[],
): Record<string, string | null> {
  const accepted = acceptedPlanningContentShas(projectId);
  const out: Record<string, string | null> = {};
  for (const ref of refs) {
    if (!parsePlanningInputRef(ref)) throw new Error(`Planning input ${JSON.stringify(ref)} is not "kind:key".`);
    out[ref] = accepted.get(ref) ?? null;
  }
  return out;
}

/** The artifact a recorded input names, found by its content sha (it may since have been superseded). */
export function planningArtifactByContent(projectId: string, ref: string, contentSha: string): PlanningArtifact | null {
  const parsed = parsePlanningInputRef(ref);
  if (!parsed) return null;
  const row = cockpitDb()
    .prepare(
      `SELECT * FROM planning_artifacts
       WHERE project_id = ? AND kind = ? AND key = ? AND content_sha = ?
         AND status IN ('accepted', 'superseded')
       ORDER BY version DESC LIMIT 1`,
    )
    .get(projectId, parsed.kind, parsed.key, contentSha) as ArtifactRow | undefined;
  return row ? rowToArtifact(row) : null;
}

/**
 * A live artifact already made from exactly these inputs by exactly this pass
 * version: a draft awaiting a decision, or the accepted one. The runner links
 * it instead of running again, so identical inputs never make a duplicate —
 * including after a restart that lost the job but not the write. A rejected or
 * superseded result is not reused: asking again after rejecting one is asking
 * for a different answer.
 */
export function reusablePlanningArtifact(
  projectId: string,
  kind: string,
  key: string,
  inputsSha: string,
  passVersion: string,
): PlanningArtifact | null {
  const row = cockpitDb()
    .prepare(
      `SELECT * FROM planning_artifacts
       WHERE project_id = ? AND kind = ? AND key = ? AND inputs_sha = ? AND pass_version = ?
         AND status IN ('draft', 'accepted')
       ORDER BY version DESC LIMIT 1`,
    )
    .get(projectId, kind, key, inputsSha, passVersion) as ArtifactRow | undefined;
  return row ? rowToArtifact(row) : null;
}

export interface NewPlanningArtifact {
  readonly projectId: string;
  readonly kind: string;
  readonly key: string;
  readonly schemaVersion: number;
  readonly passVersion: string;
  readonly inputs: PlanningInputs;
  readonly content: unknown;
  readonly findings?: readonly unknown[];
  readonly metrics?: Readonly<Record<string, unknown>>;
  readonly origin: PlanningArtifactOrigin;
  readonly model?: string | null;
  readonly roomPassId?: string | null;
  readonly planningJobId?: string | null;
  readonly locked?: boolean;
}

function checkedInputs(inputs: PlanningInputs): PlanningInputs {
  const out: Record<string, string> = {};
  for (const [ref, sha] of Object.entries(inputs)) {
    if (!parsePlanningInputRef(ref)) throw new Error(`Planning input ${JSON.stringify(ref)} is not "kind:key".`);
    if (!isContentSha(sha)) throw new Error(`Planning input ${ref} has no content sha.`);
    out[ref] = sha;
  }
  return out;
}

/**
 * Insert one version. MUST run inside `planningTransaction`: the runner
 * composes it with its own fenced job update so an artifact and the job that
 * made it commit together or not at all.
 */
export function insertPlanningArtifactInTransaction(
  input: NewPlanningArtifact,
  status: "draft" | "accepted",
  decision: { decidedBy: string; decisionId?: string | null } | null = null,
): PlanningArtifact {
  const db = cockpitDb();
  const content = planningJsonValue(input.content, "content");
  const findings = planningJsonValue(input.findings ?? [], "findings");
  const metrics = planningJsonValue(input.metrics ?? {}, "metrics");
  if (!Array.isArray(findings)) throw new Error("findings must be an array.");
  if (metrics === null || typeof metrics !== "object" || Array.isArray(metrics)) {
    throw new Error("metrics must be an object.");
  }
  const inputs = checkedInputs(input.inputs);
  planningInputRef(input.kind, input.key);
  const next = db
    .prepare(
      `SELECT COALESCE(MAX(version), 0) + 1 AS version FROM planning_artifacts
       WHERE project_id = ? AND kind = ? AND key = ?`,
    )
    .get(input.projectId, input.kind, input.key) as { version: number };
  const ts = new Date().toISOString();
  if (status === "accepted") {
    db.prepare(
      `UPDATE planning_artifacts SET status = 'superseded'
       WHERE project_id = ? AND kind = ? AND key = ? AND status = 'accepted'`,
    ).run(input.projectId, input.kind, input.key);
  }
  const id = randomUUID();
  db.prepare(
    `INSERT INTO planning_artifacts (
       id, project_id, kind, key, version, schema_version, pass_version,
       inputs_json, inputs_sha, content_json, content_sha, findings_json, metrics_json,
       origin, model, room_pass_id, planning_job_id, status, locked,
       decided_by, decision_id, created_at, decided_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.projectId,
    input.kind,
    input.key,
    Number(next.version),
    input.schemaVersion,
    input.passVersion,
    planningCanonicalJson({ ...inputs }),
    planningInputsSha(inputs),
    planningCanonicalJson(content),
    planningSha(content),
    planningCanonicalJson(findings),
    planningCanonicalJson(metrics),
    input.origin,
    input.model ?? null,
    input.roomPassId ?? null,
    input.planningJobId ?? null,
    status,
    input.locked ? 1 : 0,
    status === "accepted" ? decision?.decidedBy ?? null : null,
    status === "accepted" ? decision?.decisionId ?? null : null,
    ts,
    status === "accepted" ? ts : null,
  );
  return getPlanningArtifact(id)!;
}

/** Record a draft: a proposal awaiting the gate. */
export function createPlanningDraft(input: NewPlanningArtifact): PlanningArtifact {
  return planningTransaction(() => insertPlanningArtifactInTransaction(input, "draft"));
}

/**
 * Record the artist's own version and make it the accepted one, superseding
 * whatever was accepted — locked or not, because the lock exists to keep
 * MACHINES off the artist's work, and this is the artist. It is itself locked
 * unless the caller says otherwise (design §3.1: artist-edited and imported
 * artifacts are locked by default).
 */
/** Source-bound conversational use of the existing accepted artist-edit owner. */
export interface PlanningArtistVersionCommit {
  readonly expectedBase: { readonly id: string; readonly contentSha: string; readonly inputsSha: string };
  readonly operation: { readonly requestId: string; readonly userMessageId: string; readonly actor: "human" | "agent"; readonly previewSha256: string };
}

function artistCommitMetadata(commit: PlanningArtistVersionCommit) {
  const { expectedBase, operation } = commit;
  if (!expectedBase || !operation || typeof expectedBase.id !== "string" || !expectedBase.id || expectedBase.id.length > 300
    || !isContentSha(expectedBase.contentSha) || !isContentSha(expectedBase.inputsSha) || !isContentSha(operation.previewSha256)
    || typeof operation.requestId !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(operation.requestId)
    || typeof operation.userMessageId !== "string" || !operation.userMessageId || operation.userMessageId.length > 300
    || operation.actor !== "human" && operation.actor !== "agent") throw new PlanningError("The artist edit needs its exact source, recorded actor and stable conversation request.", 400);
  return { expectedBase, operation };
}

/** Acknowledging an existing commit is free recovery, never another accepted version. */
export function readPlanningArtistCommit(projectId: string, kind: string, key: string, content: JsonValue, commit: PlanningArtistVersionCommit): PlanningArtifact | null {
  const metadata = artistCommitMetadata(commit);
  if (kind !== "film.shots") throw new PlanningError("This conversational edit is limited to the exact Film Shot proposal.", 400);
  const owned = listPlanningArtifactVersions(projectId, kind, key).find(row => {
    const receipt = row.metrics.directorPictureEdit as { operation?: { requestId?: unknown } } | undefined;
    return receipt?.operation?.requestId === commit.operation.requestId;
  });
  if (owned && (owned.origin !== "artist-edit" || owned.contentSha !== planningSha(content)
    || planningCanonicalJson(planningJsonValue(owned.metrics.directorPictureEdit)) !== planningCanonicalJson(planningJsonValue(metadata)))) {
    throw new PlanningError("This conversation request already belongs to another exact artist edit. No second version was recorded.", 409);
  }
  return owned ?? null;
}

export function createArtistPlanningVersion(
  input: Omit<NewPlanningArtifact, "origin" | "locked"> & { origin?: "artist-edit" | "import"; locked?: boolean },
  decidedBy: string,
  commit?: PlanningArtistVersionCommit,
): PlanningArtifact {
  return planningTransaction(() => {
    if (commit) {
      const owned = readPlanningArtistCommit(input.projectId, input.kind, input.key, planningJsonValue(input.content), commit);
      if (owned) return owned;
      const current = currentAcceptedPlanningArtifact(input.projectId, input.kind, input.key);
      if (!current || current.id !== commit.expectedBase.id || current.contentSha !== commit.expectedBase.contentSha
        || current.inputsSha !== commit.expectedBase.inputsSha || planningSha(current.content) !== current.contentSha) {
        throw new PlanningError("The accepted Film Shot source changed after its picture edit was reviewed. Nothing was accepted or overwritten.", 409);
      }
      const accepted = acceptedPlanningContentShas(input.projectId);
      if (Object.entries(input.inputs).some(([ref, sha]) => !ref.startsWith("source.") && accepted.get(ref) !== sha)) {
        throw new PlanningError("An accepted planning input changed after picture review. No new version was recorded.", 409);
      }
      if (decidedBy !== (commit.operation.actor === "agent" ? "agent" : "artist") || input.origin === "import" || input.locked === false) {
        throw new PlanningError("The recorded picture approval actor or accepted-edit authority does not match this operation.", 400);
      }
    }
    return insertPlanningArtifactInTransaction(
      { ...input, origin: input.origin ?? "artist-edit", locked: input.locked ?? true,
        ...(commit ? {metrics:{...input.metrics,directorPictureEdit:artistCommitMetadata(commit)}} : {}) },
      "accepted",
      { decidedBy, ...(commit ? {decisionId:`director-picture-edit:${commit.operation.requestId}`} : {}) },
    );
  });
}

function requireArtifactOf(projectId: string, kind: string, artifactId: string): PlanningArtifact {
  const artifact = getPlanningArtifact(artifactId);
  if (!artifact || artifact.projectId !== projectId || artifact.kind !== kind) {
    throw new PlanningError(`No ${kind} artifact ${artifactId} in this project.`, 404);
  }
  return artifact;
}

/**
 * The gate: make a draft the accepted version, superseding the previous one
 * in the same transaction. Accepting the already-accepted version answers
 * without writing. Refused while a DIFFERENT accepted version is locked: the
 * artist unlocks first, so no press of this button can quietly replace a
 * version the artist pinned.
 */
export function acceptPlanningArtifact(
  projectId: string,
  kind: string,
  artifactId: string,
  decision: { decidedBy: string; decisionId?: string | null },
): { artifact: PlanningArtifact; superseded: PlanningArtifact | null; changed: boolean } {
  return planningTransaction(() => {
    const artifact = requireArtifactOf(projectId, kind, artifactId);
    if (artifact.status === "accepted") return { artifact, superseded: null, changed: false };
    if (artifact.status !== "draft") {
      throw new PlanningError(`Version ${artifact.version} is ${artifact.status}; only a draft can be accepted.`, 409);
    }
    const current = currentAcceptedPlanningArtifact(projectId, kind, artifact.key);
    if (current?.locked) {
      throw new PlanningError(
        `Version ${current.version} of ${kind}${artifact.key ? `:${artifact.key}` : ""} is locked. Unlock it before accepting another.`,
        409,
      );
    }
    const db = cockpitDb();
    if (current) {
      db.prepare("UPDATE planning_artifacts SET status = 'superseded' WHERE id = ? AND status = 'accepted'").run(current.id);
    }
    db.prepare(
      `UPDATE planning_artifacts SET status = 'accepted', decided_by = ?, decision_id = ?, decided_at = ?
       WHERE id = ? AND status = 'draft'`,
    ).run(decision.decidedBy, decision.decisionId ?? null, new Date().toISOString(), artifact.id);
    return {
      artifact: getPlanningArtifact(artifact.id)!,
      superseded: current ? getPlanningArtifact(current.id) : null,
      changed: true,
    };
  });
}

/**
 * THE ARTIST'S CHOICE AMONG OPTIONS (the look's three pitches, design §4.8).
 *
 * Content is append-only, so a choice is a NEW version: the chosen-from
 * version's content with the choice made (`apply`), its inputs, its findings
 * and its brain record, accepted at once in the same transaction that
 * supersedes the previous accepted version. Its pass version is the source's
 * with "#chosen", so pressing run again asks for NEW options instead of
 * linking the answer already chosen from.
 *
 * A draft chosen from is rejected in the same transaction, its decision id
 * naming the version that answered it: it has been decided, and leaving it a
 * draft would show the stage as still waiting. Any other version of the same
 * key may be chosen from again (the artist changing their mind without a
 * re-run); choosing what is already accepted writes nothing. Refused while a
 * different accepted version is locked, like any accept.
 */
export function acceptPlanningChoice(
  projectId: string,
  kind: string,
  artifactId: string,
  choice: string,
  apply: (content: JsonValue) => JsonValue,
  chosenOf: (content: JsonValue) => string | null,
  /** `acknowledged`: the artist's note accepting the chosen option's open blocks, kept in the new version's metrics. */
  decision: { decidedBy: string; acknowledged?: string },
): { artifact: PlanningArtifact; superseded: PlanningArtifact | null; changed: boolean } {
  return planningTransaction(() => {
    const source = requireArtifactOf(projectId, kind, artifactId);
    const current = currentAcceptedPlanningArtifact(projectId, kind, source.key);
    if (current && current.id === source.id && chosenOf(current.content) === choice) {
      return { artifact: current, superseded: null, changed: false };
    }
    if (current?.locked) {
      throw new PlanningError(
        `Version ${current.version} of ${kind}${source.key ? `:${source.key}` : ""} is locked. Unlock it before choosing another.`,
        409,
      );
    }
    const chosen = insertPlanningArtifactInTransaction(
      {
        projectId,
        kind,
        key: source.key,
        schemaVersion: source.schemaVersion,
        passVersion: source.passVersion.endsWith("#chosen") ? source.passVersion : `${source.passVersion}#chosen`,
        inputs: source.inputs,
        content: apply(source.content),
        findings: source.findings,
        metrics: { ...source.metrics, chosenFrom: source.id, choice, ...(decision.acknowledged ? { acknowledged: decision.acknowledged } : {}) },
        origin: source.origin,
        model: source.model,
        roomPassId: source.roomPassId,
        planningJobId: source.planningJobId,
      },
      "accepted",
      { decidedBy: decision.decidedBy, decisionId: `choice:${choice}` },
    );
    if (source.status === "draft") {
      cockpitDb().prepare(
        `UPDATE planning_artifacts SET status = 'rejected', decided_by = ?, decision_id = ?, decided_at = ?
         WHERE id = ? AND status = 'draft'`,
      ).run(decision.decidedBy, `chosen-as:${chosen.id}`, new Date().toISOString(), source.id);
    }
    return { artifact: chosen, superseded: current ? getPlanningArtifact(current.id) : null, changed: true };
  });
}

export function rejectPlanningArtifact(
  projectId: string,
  kind: string,
  artifactId: string,
  decision: { decidedBy: string; decisionId?: string | null },
): PlanningArtifact {
  return planningTransaction(() => {
    const artifact = requireArtifactOf(projectId, kind, artifactId);
    if (artifact.status === "rejected") return artifact;
    if (artifact.status !== "draft") {
      throw new PlanningError(`Version ${artifact.version} is ${artifact.status}; only a draft can be rejected.`, 409);
    }
    cockpitDb().prepare(
      `UPDATE planning_artifacts SET status = 'rejected', decided_by = ?, decision_id = ?, decided_at = ?
       WHERE id = ? AND status = 'draft'`,
    ).run(decision.decidedBy, decision.decisionId ?? null, new Date().toISOString(), artifact.id);
    return getPlanningArtifact(artifact.id)!;
  });
}

/** The artist's lock, on the accepted version of (kind, key). */
export function setPlanningArtifactLock(
  projectId: string,
  kind: string,
  key: string,
  locked: boolean,
): PlanningArtifact {
  return planningTransaction(() => {
    const current = currentAcceptedPlanningArtifact(projectId, kind, key);
    if (!current) {
      throw new PlanningError(`Nothing is accepted for ${kind}${key ? `:${key}` : ""} yet, so there is nothing to lock.`, 409);
    }
    cockpitDb().prepare("UPDATE planning_artifacts SET locked = ? WHERE id = ?").run(locked ? 1 : 0, current.id);
    return getPlanningArtifact(current.id)!;
  });
}
