import "server-only";

import {
  parseProjectKeyframeConditionedAdoptionCommand,
  type ProjectKeyframeConditionedAdoptionCommand,
} from "@/lib/projects/project-keyframe-conditioned-adoption-contract";
import {
  createProjectKeyframeConditionedAdoptionRecord,
  type ProjectKeyframeConditionedAdoptionRecord,
} from "@/lib/projects/project-keyframe-conditioned-adoption-record";
import {
  insertProjectKeyframeConditionedAdoptionWithinTransaction,
  readProjectKeyframeConditionedAdoptionFromDb,
  type ProjectKeyframeConditionedAdoptionSqliteDatabase,
} from "@/lib/projects/project-keyframe-conditioned-adoption-store";
import {
  readProjectKeyframeConditionedOutputCandidate,
} from "@/lib/projects/project-keyframe-conditioned-output-candidate-server";
import {
  readProjectKeyframeConditionedHumanReview,
} from "@/lib/projects/project-keyframe-conditioned-review";
import { readExactLocalArtifactBytes } from "@/lib/projects/local-artifact-identity";
import {
  commitReviewedProjectKeyframeConditionedOutput,
  getProject,
} from "@/lib/projects/store";
import type { Shot } from "@/lib/projects/types";
import { cockpitDb } from "@/lib/server/sqlite";

interface ProjectKeyframeConditionedAdoptionTransactionDatabase
  extends ProjectKeyframeConditionedAdoptionSqliteDatabase {
  exec(sql: string): void;
}

export interface ProjectKeyframeConditionedAdoptionDependencies {
  readonly readCandidate: typeof readProjectKeyframeConditionedOutputCandidate;
  readonly readReview: typeof readProjectKeyframeConditionedHumanReview;
  readonly readArtifact: typeof readExactLocalArtifactBytes;
  readonly getProject: typeof getProject;
  readonly commitShot: typeof commitReviewedProjectKeyframeConditionedOutput;
  readonly openDb: () => ProjectKeyframeConditionedAdoptionTransactionDatabase;
  readonly readAdoptionFromDb: typeof readProjectKeyframeConditionedAdoptionFromDb;
  readonly insertAdoption: typeof insertProjectKeyframeConditionedAdoptionWithinTransaction;
  readonly createRecord: typeof createProjectKeyframeConditionedAdoptionRecord;
  readonly now: () => string;
}

export type ProjectKeyframeConditionedAdoptionServiceErrorCode =
  | "malformed-command"
  | "evidence-not-found"
  | "evidence-mismatch"
  | "artifact-drift"
  | "review-not-approved"
  | "shot-not-found"
  | "shot-busy"
  | "shot-stale"
  | "source-diverged"
  | "adoption-integrity";

export class ProjectKeyframeConditionedAdoptionServiceError extends Error {
  readonly code: ProjectKeyframeConditionedAdoptionServiceErrorCode;
  readonly status: number;

  constructor(input: {
    code: ProjectKeyframeConditionedAdoptionServiceErrorCode;
    message: string;
    status?: number;
    cause?: unknown;
  }) {
    super(
      input.message,
      input.cause === undefined ? undefined : { cause: input.cause },
    );
    this.name = "ProjectKeyframeConditionedAdoptionServiceError";
    this.code = input.code;
    this.status = input.status ?? 409;
  }
}

export interface ProjectKeyframeConditionedAdoptionResult {
  readonly outcome: "adopted" | "already-adopted";
  readonly repaired: boolean;
  readonly adoption: ProjectKeyframeConditionedAdoptionRecord;
  readonly shot: Shot;
}

const DEFAULT_DEPENDENCIES: ProjectKeyframeConditionedAdoptionDependencies = {
  readCandidate: readProjectKeyframeConditionedOutputCandidate,
  readReview: readProjectKeyframeConditionedHumanReview,
  readArtifact: readExactLocalArtifactBytes,
  getProject,
  commitShot: commitReviewedProjectKeyframeConditionedOutput,
  openDb: () => cockpitDb(),
  readAdoptionFromDb: readProjectKeyframeConditionedAdoptionFromDb,
  insertAdoption: insertProjectKeyframeConditionedAdoptionWithinTransaction,
  createRecord: createProjectKeyframeConditionedAdoptionRecord,
  now: () => new Date().toISOString(),
};

function commandMatchesLineage(
  command: ProjectKeyframeConditionedAdoptionCommand,
  candidate: NonNullable<ReturnType<typeof readProjectKeyframeConditionedOutputCandidate>>,
  review: NonNullable<ReturnType<typeof readProjectKeyframeConditionedHumanReview>>,
): boolean {
  return command.projectId === candidate.projectId
    && command.shotId === candidate.shotId
    && command.runId === candidate.runId
    && command.sourceSha256 === candidate.resourceSourceSha256
    && command.outputCandidateSha256 === candidate.outputCandidateSha256
    && command.outputReceiptEventId === candidate.outputReceiptEventId
    && command.outputSha256 === candidate.artifact.sha256
    && command.outputByteLength === candidate.artifact.byteLength
    && command.projectId === review.projectId
    && command.shotId === review.shotId
    && command.runId === review.runId
    && command.sourceSha256 === review.sourceSha256
    && command.outputCandidateSha256 === review.outputCandidateSha256
    && command.outputReceiptEventId === review.outputReceiptEventId
    && command.outputSha256 === review.outputSha256
    && command.outputByteLength === review.outputByteLength
    && command.humanReviewEventId === review.eventId
    && command.humanReviewPayloadSha256 === review.payloadSha256;
}

function recordMatchesCommand(
  record: ProjectKeyframeConditionedAdoptionRecord,
  command: ProjectKeyframeConditionedAdoptionCommand,
): boolean {
  const stored = record.command;
  return stored.commandId === command.commandId
    && stored.commandSha256 === command.commandSha256
    && stored.projectId === command.projectId
    && stored.shotId === command.shotId
    && stored.runId === command.runId
    && stored.sourceSha256 === command.sourceSha256
    && stored.outputCandidateSha256 === command.outputCandidateSha256
    && stored.outputReceiptEventId === command.outputReceiptEventId
    && stored.outputSha256 === command.outputSha256
    && stored.outputByteLength === command.outputByteLength
    && stored.humanReviewEventId === command.humanReviewEventId
    && stored.humanReviewPayloadSha256 === command.humanReviewPayloadSha256
    && stored.adopterId === command.adopterId
    && stored.humanAdoptionAttestation === true;
}

async function currentShot(
  projectId: string,
  shotId: string,
  dependencies: ProjectKeyframeConditionedAdoptionDependencies,
): Promise<Shot> {
  const project = await dependencies.getProject(projectId);
  const shot = project?.shots.find((candidate) => candidate.id === shotId) ?? null;
  if (!shot) {
    throw new ProjectKeyframeConditionedAdoptionServiceError({
      code: "shot-not-found",
      status: 404,
      message: "The Shot named by this conditioned keyframe adoption no longer exists.",
    });
  }
  return shot;
}

/**
 * Explicit final adoption only. Candidate settlement and Human Review remain
 * non-mutating. The server reloads and cross-checks every immutable identity,
 * re-hashes the exact output bytes, then performs one source-bound Shot CAS.
 */
export async function adoptReviewedProjectKeyframeConditionedOutput(
  value: unknown,
  dependencyOverrides: Partial<ProjectKeyframeConditionedAdoptionDependencies> = {},
): Promise<ProjectKeyframeConditionedAdoptionResult> {
  const command = await parseProjectKeyframeConditionedAdoptionCommand(value);
  if (!command) {
    throw new ProjectKeyframeConditionedAdoptionServiceError({
      code: "malformed-command",
      status: 400,
      message: "Conditioned keyframe adoption requires one exact human-attested command.",
    });
  }
  const dependencies = { ...DEFAULT_DEPENDENCIES, ...dependencyOverrides };
  const scope = {
    projectId: command.projectId,
    shotId: command.shotId,
    runId: command.runId,
  };

  let candidate;
  let review;
  try {
    candidate = dependencies.readCandidate(scope);
    review = dependencies.readReview(scope);
  } catch (error) {
    throw new ProjectKeyframeConditionedAdoptionServiceError({
      code: "evidence-mismatch",
      message: "Conditioned keyframe adoption evidence could not be revalidated exactly.",
      cause: error,
    });
  }
  if (!candidate || !review) {
    throw new ProjectKeyframeConditionedAdoptionServiceError({
      code: "evidence-not-found",
      status: 404,
      message: "Conditioned keyframe adoption requires output Candidate and Human Review evidence.",
    });
  }
  if (!commandMatchesLineage(command, candidate, review)) {
    throw new ProjectKeyframeConditionedAdoptionServiceError({
      code: "evidence-mismatch",
      message: "Conditioned keyframe adoption command does not match its immutable evidence lineage.",
    });
  }
  if (review.verdict !== "pass" || review.disposition !== "approved") {
    throw new ProjectKeyframeConditionedAdoptionServiceError({
      code: "review-not-approved",
      message: "Conditioned keyframe adoption requires an explicitly approved passing Human Review.",
    });
  }

  try {
    await dependencies.readArtifact(candidate.artifact.ref, {
      sha256: candidate.artifact.sha256,
      byteLength: candidate.artifact.byteLength,
    });
  } catch (error) {
    throw new ProjectKeyframeConditionedAdoptionServiceError({
      code: "artifact-drift",
      message: "Conditioned keyframe output bytes no longer match their reviewed receipt identity.",
      cause: error,
    });
  }

  const db = dependencies.openDb();
  db.exec("BEGIN IMMEDIATE;");
  try {
    const existing = dependencies.readAdoptionFromDb(db, command.runId);
    if (existing) {
      if (!recordMatchesCommand(existing, command)) {
        throw new ProjectKeyframeConditionedAdoptionServiceError({
          code: "adoption-integrity",
          message: "This conditioned keyframe Run already names another immutable adoption.",
        });
      }
      const shot = await currentShot(command.projectId, command.shotId, dependencies);
      db.exec("COMMIT;");
      return Object.freeze({
        outcome: "already-adopted" as const,
        repaired: false,
        adoption: existing,
        shot,
      });
    }

    const committed = await dependencies.commitShot(
      command.projectId,
      command.shotId,
      command.runId,
      command.sourceSha256,
      candidate.artifact.ref,
    );
    if (!committed.shot || committed.outcome === "missing") {
      throw new ProjectKeyframeConditionedAdoptionServiceError({
        code: "shot-not-found",
        status: 404,
        message: "The Shot named by this conditioned keyframe adoption no longer exists.",
      });
    }
    if (committed.outcome === "busy") {
      throw new ProjectKeyframeConditionedAdoptionServiceError({
        code: "shot-busy",
        message: "The Shot has another active render and cannot adopt this keyframe.",
      });
    }
    if (committed.outcome === "diverged") {
      throw new ProjectKeyframeConditionedAdoptionServiceError({
        code: "source-diverged",
        message: "The Project or Shot changed after this conditioned keyframe Candidate was issued.",
      });
    }
    if (committed.outcome === "stale") {
      throw new ProjectKeyframeConditionedAdoptionServiceError({
        code: "shot-stale",
        message: "The conditioned keyframe Candidate is no longer adoptable for this Shot lifecycle.",
      });
    }

    const adoption = dependencies.createRecord({
      command,
      candidate,
      review,
      adoptedAt: dependencies.now(),
    });
    if (!recordMatchesCommand(adoption, command)) {
      throw new ProjectKeyframeConditionedAdoptionServiceError({
        code: "adoption-integrity",
        message: "Conditioned keyframe adoption record does not match its submitted command.",
      });
    }
    const persisted = dependencies.insertAdoption(db, adoption);
    if (persisted.recordSha256 !== adoption.recordSha256) {
      throw new ProjectKeyframeConditionedAdoptionServiceError({
        code: "adoption-integrity",
        message: "Conditioned keyframe adoption persistence changed immutable evidence.",
      });
    }
    db.exec("COMMIT;");
    return Object.freeze({
      outcome: committed.outcome,
      repaired: committed.outcome === "already-adopted",
      adoption: persisted,
      shot: committed.shot,
    });
  } catch (error) {
    try {
      db.exec("ROLLBACK;");
    } catch {
      /* Preserve the exact authority, drift, or persistence failure. */
    }
    throw error;
  }
}
