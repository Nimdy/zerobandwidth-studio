import "server-only";

import { randomUUID } from "node:crypto";
import { sha256Hex, stableJsonSha256 } from "@/lib/comfy/template-parity";
import {
  LTX_I2V_GUIDE_COMPILER_ID,
  LTX_I2V_GUIDE_PROFILE_ID,
  compileLtxI2vGuideV1,
  type LtxI2vGuideV1Fields,
  type LtxI2vPromptCandidate,
} from "@/lib/projects/prompt-authorship";
import type { LocalArtifactIdentity } from "@/lib/projects/local-artifact-identity";
import { validatePromptText } from "@/lib/projects/prompt-text";
import type { ComfyRef } from "@/lib/projects/types";
import { badRef } from "@/lib/projects/validate";

const SHA256 = /^[a-f0-9]{64}$/;

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function hasExactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  const keys = [...expected].sort();
  return actual.length === keys.length && actual.every((key, index) => key === keys[index]);
}

function nonemptyText(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && !value.includes("\0");
}

function isoTimestamp(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0) return false;
  const millis = Date.parse(value);
  return Number.isFinite(millis) && new Date(millis).toISOString() === value;
}

function parseRef(value: unknown): ComfyRef | null {
  const candidate = record(value);
  if (
    !candidate
    || !hasExactKeys(candidate, ["filename", "subfolder", "type"])
    || typeof candidate.filename !== "string"
    || typeof candidate.subfolder !== "string"
    || (candidate.type !== "input" && candidate.type !== "output")
    || badRef(candidate)
  ) {
    return null;
  }
  return {
    filename: candidate.filename,
    subfolder: candidate.subfolder,
    type: candidate.type,
  };
}

export function ltxI2vPromptCandidateSha256(
  candidate: Omit<LtxI2vPromptCandidate, "candidateSha256">,
): string {
  return stableJsonSha256(candidate);
}

export function createLtxI2vPromptCandidate(input: {
  projectId: string;
  shotId: string;
  shotRevision: string;
  sourcePrompt: string;
  sourceFields: LtxI2vGuideV1Fields;
  keyframe: ComfyRef;
  keyframeIdentity: LocalArtifactIdentity;
  id?: string;
  issuedAt?: string;
}): LtxI2vPromptCandidate {
  const compilation = compileLtxI2vGuideV1(input.sourceFields);
  if (!compilation.ok) {
    throw new Error(compilation.issues.map((issue) => issue.message).join(" "));
  }
  const keyframeRef = parseRef(input.keyframe);
  if (
    !nonemptyText(input.projectId)
    || !nonemptyText(input.shotId)
    || !isoTimestamp(input.shotRevision)
    || validatePromptText(input.sourcePrompt, "draft") !== null
    || !keyframeRef
    || !SHA256.test(input.keyframeIdentity.sha256)
    || !Number.isSafeInteger(input.keyframeIdentity.byteLength)
    || input.keyframeIdentity.byteLength <= 0
  ) {
    throw new Error("Prompt Candidate source evidence is malformed or incomplete.");
  }
  const id = input.id ?? randomUUID();
  const issuedAt = input.issuedAt ?? new Date().toISOString();
  if (!nonemptyText(id) || !isoTimestamp(issuedAt)) {
    throw new Error("Prompt Candidate identity is malformed.");
  }

  const material: Omit<LtxI2vPromptCandidate, "candidateSha256"> = {
    version: 1,
    id,
    projectId: input.projectId,
    shotId: input.shotId,
    shotRevision: input.shotRevision,
    profileId: LTX_I2V_GUIDE_PROFILE_ID,
    compilerId: LTX_I2V_GUIDE_COMPILER_ID,
    state: "candidate",
    authorship: "guided",
    sourcePrompt: input.sourcePrompt,
    sourcePromptSha256: sha256Hex(input.sourcePrompt),
    sourceFields: compilation.fields,
    sourceFieldsSha256: stableJsonSha256(compilation.fields),
    keyframe: {
      ref: keyframeRef,
      sha256: input.keyframeIdentity.sha256,
      byteLength: input.keyframeIdentity.byteLength,
    },
    exactPrompt: compilation.exactPrompt,
    exactPromptSha256: sha256Hex(compilation.exactPrompt),
    keyframePrompt: compilation.keyframePrompt,
    motionPrompt: compilation.motionPrompt,
    diff: {
      before: input.sourcePrompt,
      after: compilation.exactPrompt,
      changed: input.sourcePrompt !== compilation.exactPrompt,
    },
    issuedAt,
  };
  return {
    ...material,
    candidateSha256: ltxI2vPromptCandidateSha256(material),
  };
}

/** Parse and verify all immutable cross-links before trusting persisted bytes. */
export function parseLtxI2vPromptCandidate(value: unknown): LtxI2vPromptCandidate | null {
  const candidate = record(value);
  if (
    !candidate
    || !hasExactKeys(candidate, [
      "version",
      "id",
      "candidateSha256",
      "projectId",
      "shotId",
      "shotRevision",
      "profileId",
      "compilerId",
      "state",
      "authorship",
      "sourcePrompt",
      "sourcePromptSha256",
      "sourceFields",
      "sourceFieldsSha256",
      "keyframe",
      "exactPrompt",
      "exactPromptSha256",
      "keyframePrompt",
      "motionPrompt",
      "diff",
      "issuedAt",
    ])
    || candidate.version !== 1
    || !nonemptyText(candidate.id)
    || !SHA256.test(candidate.candidateSha256 as string)
    || !nonemptyText(candidate.projectId)
    || !nonemptyText(candidate.shotId)
    || !isoTimestamp(candidate.shotRevision)
    || candidate.profileId !== LTX_I2V_GUIDE_PROFILE_ID
    || candidate.compilerId !== LTX_I2V_GUIDE_COMPILER_ID
    || candidate.state !== "candidate"
    || candidate.authorship !== "guided"
    || validatePromptText(candidate.sourcePrompt, "draft") !== null
    || !SHA256.test(candidate.sourcePromptSha256 as string)
    || !SHA256.test(candidate.sourceFieldsSha256 as string)
    || validatePromptText(candidate.exactPrompt, "executable") !== null
    || !SHA256.test(candidate.exactPromptSha256 as string)
    // The halves may each be empty — a shot with no framing note and no
    // atmosphere note has an empty keyframe half, and that is legal. What is not
    // legal is a non-string.
    || typeof candidate.keyframePrompt !== "string"
    || typeof candidate.motionPrompt !== "string"
    || !isoTimestamp(candidate.issuedAt)
  ) {
    return null;
  }
  const compilation = compileLtxI2vGuideV1(candidate.sourceFields);
  const keyframe = record(candidate.keyframe);
  const keyframeRef = parseRef(keyframe?.ref);
  const diff = record(candidate.diff);
  if (
    !compilation.ok
    || !keyframe
    || !hasExactKeys(keyframe, ["ref", "sha256", "byteLength"])
    || !keyframeRef
    || !SHA256.test(keyframe.sha256 as string)
    || !Number.isSafeInteger(keyframe.byteLength)
    || (keyframe.byteLength as number) <= 0
    || !diff
    || !hasExactKeys(diff, ["before", "after", "changed"])
    || typeof diff.before !== "string"
    || typeof diff.after !== "string"
    || typeof diff.changed !== "boolean"
    || compilation.exactPrompt !== candidate.exactPrompt
    // Re-DERIVED, not trusted. The halves come from the same compiler run that
    // produced exactPrompt, so a stored record whose halves disagree with its
    // own fields is rejected rather than read.
    || compilation.keyframePrompt !== candidate.keyframePrompt
    || compilation.motionPrompt !== candidate.motionPrompt
    || sha256Hex(candidate.sourcePrompt as string) !== candidate.sourcePromptSha256
    || stableJsonSha256(compilation.fields) !== candidate.sourceFieldsSha256
    || sha256Hex(candidate.exactPrompt as string) !== candidate.exactPromptSha256
    || diff.before !== candidate.sourcePrompt
    || diff.after !== candidate.exactPrompt
    || diff.changed !== (candidate.sourcePrompt !== candidate.exactPrompt)
  ) {
    return null;
  }

  const material: Omit<LtxI2vPromptCandidate, "candidateSha256"> = {
    version: 1,
    id: candidate.id,
    projectId: candidate.projectId,
    shotId: candidate.shotId,
    shotRevision: candidate.shotRevision,
    profileId: LTX_I2V_GUIDE_PROFILE_ID,
    compilerId: LTX_I2V_GUIDE_COMPILER_ID,
    state: "candidate",
    authorship: "guided",
    sourcePrompt: candidate.sourcePrompt,
    sourcePromptSha256: candidate.sourcePromptSha256,
    sourceFields: compilation.fields,
    sourceFieldsSha256: candidate.sourceFieldsSha256,
    keyframe: {
      ref: keyframeRef,
      sha256: keyframe.sha256 as string,
      byteLength: keyframe.byteLength as number,
    },
    exactPrompt: candidate.exactPrompt,
    exactPromptSha256: candidate.exactPromptSha256,
    keyframePrompt: compilation.keyframePrompt,
    motionPrompt: compilation.motionPrompt,
    diff: {
      before: diff.before,
      after: diff.after,
      changed: diff.changed,
    },
    issuedAt: candidate.issuedAt,
  };
  if (ltxI2vPromptCandidateSha256(material) !== candidate.candidateSha256) return null;
  return { ...material, candidateSha256: candidate.candidateSha256 };
}
