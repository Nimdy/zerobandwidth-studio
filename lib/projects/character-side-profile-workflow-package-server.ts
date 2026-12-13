import "server-only";

/** Strict compatibility Adapter for guarded Character Side Run admission. */
import { compileWorkflowPackage } from "@/lib/comfy/workflow-package-server";
import { refToPath } from "@/lib/comfy/ffmpeg";
import {
  projectCharacterSideProfileCandidate,
} from "@/lib/projects/character-side-profile-candidate-server";
import { CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE } from "@/lib/projects/character-managed-reference-recipe";
import type {
  CharacterSideProfileRunAuthorizationProof,
} from "@/lib/projects/character-side-profile-run-authorization";
import {
  CharacterManagedReferenceWorkflowPackageAdmissionError,
  admitCharacterManagedReferenceWorkflowPackage,
} from "@/lib/projects/character-managed-reference-workflow-package-server";
import {
  activateWorkflowPackageJob,
  activeWorkflowPackageJobForResource,
  createWorkflowPackageJobAdmitting,
  failWorkflowPackageJobAdmission,
  getJob,
  type JobRecord,
} from "@/lib/projects/gpu-job-store";
import {
  discardUnregisteredWorkflowPackageRunInput,
  registerWorkflowPackageRunInputInCurrentTransaction,
  stageWorkflowPackageRunInput,
} from "@/lib/projects/workflow-package-run-inputs";
import { prepareWorkflowPackageGenerationReceipt } from "@/lib/receipts/workflow-package";

export interface CharacterSideProfileWorkflowPackageAdmissionResult {
  readonly runId: string;
  readonly status: JobRecord["status"];
  readonly characterId: string;
  readonly candidateId: string;
  readonly acceptanceId: string;
  readonly receiptPath: string;
}

export class CharacterSideProfileWorkflowPackageAdmissionError extends Error {
  readonly code:
    | "not-found"
    | "authorization-conflict"
    | "active-run"
    | "package-unavailable"
    | "input-unavailable"
    | "admission-held";
  readonly status: number;
  readonly runId: string | null;

  constructor(input: {
    code: CharacterSideProfileWorkflowPackageAdmissionError["code"];
    status: number;
    message: string;
    runId?: string | null;
    cause?: unknown;
  }) {
    super(
      input.message,
      input.cause === undefined ? undefined : { cause: input.cause },
    );
    this.name = "CharacterSideProfileWorkflowPackageAdmissionError";
    this.code = input.code;
    this.status = input.status;
    this.runId = input.runId ?? null;
  }
}

export interface CharacterSideProfileWorkflowPackageAdmissionDependencies {
  projectCandidate: typeof projectCharacterSideProfileCandidate;
  activeJob: typeof activeWorkflowPackageJobForResource;
  compile: typeof compileWorkflowPackage;
  stageInput: typeof stageWorkflowPackageRunInput;
  discardInput: typeof discardUnregisteredWorkflowPackageRunInput;
  createAdmitting: typeof createWorkflowPackageJobAdmitting;
  prepareReceipt: typeof prepareWorkflowPackageGenerationReceipt;
  registerInput: typeof registerWorkflowPackageRunInputInCurrentTransaction;
  activate: typeof activateWorkflowPackageJob;
  failAdmission: typeof failWorkflowPackageJobAdmission;
  getJob: typeof getJob;
  ensureWorker(): void;
  randomUuid(): string;
  sourcePath: typeof refToPath;
}

export async function admitCharacterSideProfileWorkflowPackage(input: {
  readonly characterId: string;
  readonly candidateId: string;
  readonly authorization: CharacterSideProfileRunAuthorizationProof;
}, dependencyOverrides: Partial<CharacterSideProfileWorkflowPackageAdmissionDependencies> = {}): Promise<CharacterSideProfileWorkflowPackageAdmissionResult> {
  try {
    const admitted = await admitCharacterManagedReferenceWorkflowPackage(
      CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
      input,
      dependencyOverrides,
    );
    return Object.freeze({
      runId: admitted.runId,
      status: admitted.status,
      characterId: admitted.characterId,
      candidateId: admitted.candidateId,
      acceptanceId: admitted.acceptanceId,
      receiptPath: admitted.receiptPath,
    });
  } catch (error) {
    if (
      error instanceof CharacterManagedReferenceWorkflowPackageAdmissionError
    ) {
      throw new CharacterSideProfileWorkflowPackageAdmissionError({
        code: error.code,
        status: error.status,
        message: error.message,
        runId: error.runId,
        cause: error.cause,
      });
    }
    throw error;
  }
}
