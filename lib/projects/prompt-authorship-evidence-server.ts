import "server-only";

import { sha256Hex } from "@/lib/comfy/template-parity";
import {
  projectPromptAuthorship,
  type LtxI2vPromptCandidate,
} from "@/lib/projects/prompt-authorship";
import { parseLtxI2vPromptCandidate } from "@/lib/projects/prompt-candidate-record";
import { validatePromptText } from "@/lib/projects/prompt-text";
import { readStoredLtxI2vPromptCandidate } from "@/lib/projects/store";
import type { AcceptedPromptCandidatePointer, Shot } from "@/lib/projects/types";

export const PROMPT_AUTHORSHIP_EVIDENCE_VERSION = 1 as const;

interface PromptAuthorshipEvidenceBase {
  readonly version: typeof PROMPT_AUTHORSHIP_EVIDENCE_VERSION;
  readonly projectId: string;
  readonly shotId: string;
  readonly currentPromptSha256: string;
}

export interface ExactPromptAuthorshipEvidence extends PromptAuthorshipEvidenceBase {
  readonly kind: "exact";
  readonly state: "exact";
}

export interface GuidedPromptAuthorshipEvidence extends PromptAuthorshipEvidenceBase {
  readonly kind: "guided";
  readonly state: "accepted-unmodified" | "modified-after-guidance";
  readonly acceptance: AcceptedPromptCandidatePointer;
  readonly candidate: LtxI2vPromptCandidate;
}

export type PromptAuthorshipReceiptEvidence =
  | ExactPromptAuthorshipEvidence
  | GuidedPromptAuthorshipEvidence;

const SHA256 = /^[a-f0-9]{64}$/;

export class PromptAuthorshipEvidenceError extends Error {
  readonly code = "PROMPT_AUTHORSHIP_EVIDENCE_INVALID";

  constructor(message: string) {
    super(message);
    this.name = "PromptAuthorshipEvidenceError";
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length
    && actual.every((key, index) => key === expected[index]);
}

function nonemptyText(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && !value.includes("\0");
}

function canonicalTimestamp(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0) return false;
  const millis = Date.parse(value);
  return Number.isFinite(millis) && new Date(millis).toISOString() === value;
}

function parseAcceptancePointer(value: unknown): AcceptedPromptCandidatePointer | null {
  const pointer = record(value);
  if (
    !pointer
    || !hasExactKeys(pointer, [
      "version",
      "authorship",
      "candidateId",
      "candidateSha256",
      "acceptedPromptSha256",
      "acceptedAt",
    ])
    || pointer.version !== 1
    || pointer.authorship !== "guided"
    || !nonemptyText(pointer.candidateId)
    || !SHA256.test(pointer.candidateSha256 as string)
    || !SHA256.test(pointer.acceptedPromptSha256 as string)
    || !canonicalTimestamp(pointer.acceptedAt)
  ) {
    return null;
  }
  return {
    version: 1,
    authorship: "guided",
    candidateId: pointer.candidateId,
    candidateSha256: pointer.candidateSha256 as string,
    acceptedPromptSha256: pointer.acceptedPromptSha256 as string,
    acceptedAt: pointer.acceptedAt,
  };
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) {
      deepFreeze(child);
    }
  }
  return value;
}

/**
 * Strict parser for durable recovery. It reconstructs canonical objects,
 * verifies every Guided hash/cross-link, and returns detached frozen evidence.
 */
export function parsePromptAuthorshipEvidence(
  value: unknown,
): PromptAuthorshipReceiptEvidence | null {
  const candidate = record(value);
  if (
    !candidate
    || candidate.version !== PROMPT_AUTHORSHIP_EVIDENCE_VERSION
    || !nonemptyText(candidate.projectId)
    || !nonemptyText(candidate.shotId)
    || !SHA256.test(candidate.currentPromptSha256 as string)
  ) {
    return null;
  }

  if (candidate.kind === "exact") {
    if (
      !hasExactKeys(candidate, [
        "version",
        "projectId",
        "shotId",
        "kind",
        "state",
        "currentPromptSha256",
      ])
      || candidate.state !== "exact"
    ) {
      return null;
    }
    return deepFreeze({
      version: PROMPT_AUTHORSHIP_EVIDENCE_VERSION,
      projectId: candidate.projectId,
      shotId: candidate.shotId,
      kind: "exact",
      state: "exact",
      currentPromptSha256: candidate.currentPromptSha256 as string,
    });
  }

  if (candidate.kind !== "guided") return null;
  if (
    !hasExactKeys(candidate, [
      "version",
      "projectId",
      "shotId",
      "kind",
      "state",
      "currentPromptSha256",
      "acceptance",
      "candidate",
    ])
    || (candidate.state !== "accepted-unmodified"
      && candidate.state !== "modified-after-guidance")
  ) {
    return null;
  }
  const acceptance = parseAcceptancePointer(candidate.acceptance);
  const immutableCandidate = parseLtxI2vPromptCandidate(candidate.candidate);
  if (
    !acceptance
    || !immutableCandidate
    || immutableCandidate.projectId !== candidate.projectId
    || immutableCandidate.shotId !== candidate.shotId
    || acceptance.candidateId !== immutableCandidate.id
    || acceptance.candidateSha256 !== immutableCandidate.candidateSha256
    || acceptance.acceptedPromptSha256 !== immutableCandidate.exactPromptSha256
  ) {
    return null;
  }
  const matchesAcceptedPrompt = candidate.currentPromptSha256
    === immutableCandidate.exactPromptSha256;
  if (
    (candidate.state === "accepted-unmodified" && !matchesAcceptedPrompt)
    || (candidate.state === "modified-after-guidance" && matchesAcceptedPrompt)
  ) {
    return null;
  }
  return deepFreeze({
    version: PROMPT_AUTHORSHIP_EVIDENCE_VERSION,
    projectId: candidate.projectId,
    shotId: candidate.shotId,
    kind: "guided",
    state: candidate.state,
    currentPromptSha256: candidate.currentPromptSha256 as string,
    acceptance,
    candidate: immutableCandidate,
  });
}

/**
 * Resolve receipt-complete evidence from an already-read Shot. The only store
 * read is the immutable candidate lookup; the mutable Shot is never re-read.
 */
export async function resolvePromptAuthorshipEvidence(
  projectId: string,
  shot: Pick<Shot, "id" | "prompt" | "promptAuthorship">,
): Promise<PromptAuthorshipReceiptEvidence> {
  if (
    !nonemptyText(projectId)
    || !nonemptyText(shot?.id)
    || validatePromptText(shot?.prompt, "draft") !== null
  ) {
    throw new PromptAuthorshipEvidenceError(
      "Prompt authorship evidence requires a valid project, Shot, and current exact prompt.",
    );
  }
  const currentPromptSha256 = sha256Hex(shot.prompt);
  if (shot.promptAuthorship === undefined || shot.promptAuthorship === null) {
    const exact = parsePromptAuthorshipEvidence({
      version: PROMPT_AUTHORSHIP_EVIDENCE_VERSION,
      projectId,
      shotId: shot.id,
      kind: "exact",
      state: "exact",
      currentPromptSha256,
    });
    if (!exact) {
      throw new PromptAuthorshipEvidenceError("Exact prompt authorship evidence is malformed.");
    }
    return exact;
  }

  const acceptance = parseAcceptancePointer(shot.promptAuthorship);
  if (!acceptance) {
    throw new PromptAuthorshipEvidenceError(
      "Guided prompt acceptance pointer is malformed; no Exact fallback was used.",
    );
  }
  const stored = await readStoredLtxI2vPromptCandidate(acceptance.candidateId);
  if (stored.outcome !== "found") {
    throw new PromptAuthorshipEvidenceError(
      stored.outcome === "missing"
        ? "Guided Prompt Candidate evidence is missing; no Exact fallback was used."
        : "Guided Prompt Candidate evidence is malformed; no Exact fallback was used.",
    );
  }
  const immutableCandidate = stored.candidate;
  if (
    immutableCandidate.projectId !== projectId
    || immutableCandidate.shotId !== shot.id
  ) {
    throw new PromptAuthorshipEvidenceError(
      "Guided Prompt Candidate project/Shot cross-link does not belong to this source.",
    );
  }
  const provenance = projectPromptAuthorship(shot, immutableCandidate);
  if (!provenance || provenance.authorship !== "guided") {
    throw new PromptAuthorshipEvidenceError(
      "Guided acceptance pointer and immutable candidate cross-links disagree; no Exact fallback was used.",
    );
  }
  const evidence = parsePromptAuthorshipEvidence({
    version: PROMPT_AUTHORSHIP_EVIDENCE_VERSION,
    projectId,
    shotId: shot.id,
    kind: "guided",
    state: provenance.state,
    currentPromptSha256,
    acceptance,
    candidate: immutableCandidate,
  });
  if (!evidence || evidence.kind !== "guided") {
    throw new PromptAuthorshipEvidenceError(
      "Guided prompt authorship evidence could not be reconstructed safely.",
    );
  }
  return evidence;
}
