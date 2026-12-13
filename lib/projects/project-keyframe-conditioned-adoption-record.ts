import "server-only";

import {
  PROJECT_KEYFRAME_CONDITIONED_ADOPTION_COMMAND_ID_PREFIX,
  PROJECT_KEYFRAME_CONDITIONED_ADOPTION_COMMAND_VERSION,
  canonicalProjectKeyframeConditionedAdoptionProofJson,
  parseProjectKeyframeConditionedAdoptionProof,
  type ProjectKeyframeConditionedAdoptionCommand,
} from "@/lib/projects/project-keyframe-conditioned-adoption-contract";
import type { ProjectKeyframeConditionedOutputCandidate } from "@/lib/projects/project-keyframe-conditioned-output-candidate";
import type { ProjectKeyframeConditionedHumanReviewEvidence } from "@/lib/projects/project-keyframe-conditioned-review";
import { sha256Hex, stableJsonSha256 } from "@/lib/comfy/template-parity";
import type { ComfyRef } from "@/lib/projects/types";
import { badRef } from "@/lib/projects/validate";

export const PROJECT_KEYFRAME_CONDITIONED_ADOPTION_RECORD_VERSION = 1 as const;

export interface ProjectKeyframeConditionedAdoptionRecord {
  readonly version: typeof PROJECT_KEYFRAME_CONDITIONED_ADOPTION_RECORD_VERSION;
  readonly recordSha256: string;
  readonly command: ProjectKeyframeConditionedAdoptionCommand;
  readonly output: Readonly<{
    ref: ComfyRef;
    sha256: string;
    byteLength: number;
  }>;
  readonly adoptedAt: string;
}

export class ProjectKeyframeConditionedAdoptionRecordError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ProjectKeyframeConditionedAdoptionRecordError";
  }
}

const SHA256 = /^[0-9a-f]{64}$/;
const ROOT_KEYS = ["version", "recordSha256", "command", "output", "adoptedAt"] as const;
const COMMAND_KEYS = [
  "version",
  "projectId",
  "shotId",
  "runId",
  "sourceSha256",
  "outputCandidateSha256",
  "outputReceiptEventId",
  "outputSha256",
  "outputByteLength",
  "humanReviewEventId",
  "humanReviewPayloadSha256",
  "humanAdoptionAttestation",
  "adopterId",
  "commandId",
  "commandSha256",
] as const;

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function exactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  const canonical = [...expected].sort();
  return actual.length === canonical.length
    && actual.every((key, index) => key === canonical[index]);
}

function exactOutputRef(value: unknown): ComfyRef | null {
  const ref = record(value);
  if (
    !ref
    || !exactKeys(ref, ["filename", "subfolder", "type"])
    || typeof ref.filename !== "string"
    || typeof ref.subfolder !== "string"
    || ref.type !== "output"
  ) return null;
  const result: ComfyRef = {
    filename: ref.filename,
    subfolder: ref.subfolder,
    type: "output",
  };
  return badRef(result) ? null : result;
}

function parseCommandSync(value: unknown): ProjectKeyframeConditionedAdoptionCommand | null {
  const command = record(value);
  if (
    !command
    || !exactKeys(command, COMMAND_KEYS)
    || typeof command.commandId !== "string"
    || typeof command.commandSha256 !== "string"
    || !SHA256.test(command.commandSha256)
  ) return null;
  const proofValue = Object.fromEntries(
    COMMAND_KEYS
      .filter((key) => key !== "commandId" && key !== "commandSha256")
      .map((key) => [key, command[key]]),
  );
  const proof = parseProjectKeyframeConditionedAdoptionProof(proofValue);
  if (!proof) return null;
  const commandSha256 = sha256Hex(
    canonicalProjectKeyframeConditionedAdoptionProofJson(proof),
  );
  const commandId =
    `${PROJECT_KEYFRAME_CONDITIONED_ADOPTION_COMMAND_ID_PREFIX}${commandSha256}`;
  if (
    command.commandSha256 !== commandSha256
    || command.commandId !== commandId
  ) return null;
  return Object.freeze({
    ...proof,
    commandId,
    commandSha256,
  });
}

function parseMaterial(value: unknown): Omit<
  ProjectKeyframeConditionedAdoptionRecord,
  "recordSha256"
> | null {
  const candidate = record(value);
  const command = parseCommandSync(candidate?.command);
  const output = record(candidate?.output);
  const ref = exactOutputRef(output?.ref);
  if (
    !candidate
    || !exactKeys(candidate, ROOT_KEYS.filter((key) => key !== "recordSha256"))
    || candidate.version !== PROJECT_KEYFRAME_CONDITIONED_ADOPTION_RECORD_VERSION
    || !command
    || !output
    || !exactKeys(output, ["ref", "sha256", "byteLength"])
    || !ref
    || output.sha256 !== command.outputSha256
    || output.byteLength !== command.outputByteLength
    || typeof candidate.adoptedAt !== "string"
    || !Number.isFinite(Date.parse(candidate.adoptedAt))
    || new Date(Date.parse(candidate.adoptedAt)).toISOString() !== candidate.adoptedAt
  ) return null;
  return Object.freeze({
    version: PROJECT_KEYFRAME_CONDITIONED_ADOPTION_RECORD_VERSION,
    command,
    output: Object.freeze({
      ref: Object.freeze(ref),
      sha256: command.outputSha256,
      byteLength: command.outputByteLength,
    }),
    adoptedAt: candidate.adoptedAt,
  });
}

export function createProjectKeyframeConditionedAdoptionRecord(input: {
  readonly command: ProjectKeyframeConditionedAdoptionCommand;
  readonly candidate: ProjectKeyframeConditionedOutputCandidate;
  readonly review: ProjectKeyframeConditionedHumanReviewEvidence;
  readonly adoptedAt: string;
}): ProjectKeyframeConditionedAdoptionRecord {
  const command = parseCommandSync(input.command);
  const { candidate, review } = input;
  if (
    !command
    || command.version !== PROJECT_KEYFRAME_CONDITIONED_ADOPTION_COMMAND_VERSION
    || command.projectId !== candidate.projectId
    || command.shotId !== candidate.shotId
    || command.runId !== candidate.runId
    || command.sourceSha256 !== candidate.resourceSourceSha256
    || command.outputCandidateSha256 !== candidate.outputCandidateSha256
    || command.outputReceiptEventId !== candidate.outputReceiptEventId
    || command.outputSha256 !== candidate.artifact.sha256
    || command.outputByteLength !== candidate.artifact.byteLength
    || command.projectId !== review.projectId
    || command.shotId !== review.shotId
    || command.runId !== review.runId
    || command.sourceSha256 !== review.sourceSha256
    || command.outputCandidateSha256 !== review.outputCandidateSha256
    || command.outputReceiptEventId !== review.outputReceiptEventId
    || command.outputSha256 !== review.outputSha256
    || command.outputByteLength !== review.outputByteLength
    || command.humanReviewEventId !== review.eventId
    || command.humanReviewPayloadSha256 !== review.payloadSha256
    || review.verdict !== "pass"
    || review.disposition !== "approved"
  ) {
    throw new ProjectKeyframeConditionedAdoptionRecordError(
      "Reviewed conditioned keyframe adoption requires one exact passing output lineage.",
    );
  }
  const material = parseMaterial({
    version: PROJECT_KEYFRAME_CONDITIONED_ADOPTION_RECORD_VERSION,
    command,
    output: {
      ref: candidate.artifact.ref,
      sha256: candidate.artifact.sha256,
      byteLength: candidate.artifact.byteLength,
    },
    adoptedAt: input.adoptedAt,
  });
  if (!material) {
    throw new ProjectKeyframeConditionedAdoptionRecordError(
      "Reviewed conditioned keyframe adoption record material is malformed.",
    );
  }
  return Object.freeze({
    ...material,
    recordSha256: stableJsonSha256(material),
  });
}

export function parseStoredProjectKeyframeConditionedAdoptionRecordJson(
  json: string,
): ProjectKeyframeConditionedAdoptionRecord | null {
  let value: unknown;
  try {
    value = JSON.parse(json) as unknown;
  } catch {
    return null;
  }
  const candidate = record(value);
  if (
    !candidate
    || !exactKeys(candidate, ROOT_KEYS)
    || typeof candidate.recordSha256 !== "string"
    || !SHA256.test(candidate.recordSha256)
  ) return null;
  const materialValue = Object.fromEntries(
    ROOT_KEYS
      .filter((key) => key !== "recordSha256")
      .map((key) => [key, candidate[key]]),
  );
  const material = parseMaterial(materialValue);
  if (!material || stableJsonSha256(material) !== candidate.recordSha256) {
    return null;
  }
  return Object.freeze({
    ...material,
    recordSha256: candidate.recordSha256,
  });
}
