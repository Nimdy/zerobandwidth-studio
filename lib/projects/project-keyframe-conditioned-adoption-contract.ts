/**
 * Client-safe command contract for the explicit conditioned project-keyframe
 * adoption boundary. The proof contains immutable identities only. It grants
 * no storage, receipt, rerun, or Shot-mutation authority by itself.
 */
export const PROJECT_KEYFRAME_CONDITIONED_ADOPTION_COMMAND_VERSION = 1 as const;

export const PROJECT_KEYFRAME_CONDITIONED_ADOPTION_COMMAND_ID_PREFIX =
  "project-keyframe-conditioned-adoption@sha256:" as const;

export interface ProjectKeyframeConditionedAdoptionProof {
  readonly version: typeof PROJECT_KEYFRAME_CONDITIONED_ADOPTION_COMMAND_VERSION;
  readonly projectId: string;
  readonly shotId: string;
  readonly runId: string;
  readonly sourceSha256: string;
  readonly outputCandidateSha256: string;
  readonly outputReceiptEventId: string;
  readonly outputSha256: string;
  readonly outputByteLength: number;
  readonly humanReviewEventId: string;
  readonly humanReviewPayloadSha256: string;
  readonly humanAdoptionAttestation: true;
  readonly adopterId: string;
}

export interface ProjectKeyframeConditionedAdoptionCommand
  extends ProjectKeyframeConditionedAdoptionProof {
  readonly commandId: string;
  readonly commandSha256: string;
}

export class ProjectKeyframeConditionedAdoptionContractError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ProjectKeyframeConditionedAdoptionContractError";
  }
}

const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const SAFE_SCOPE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const CONTROL_CHARACTER = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const PROOF_KEYS = Object.freeze([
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
] as const);
const COMMAND_KEYS = Object.freeze([
  ...PROOF_KEYS,
  "commandId",
  "commandSha256",
] as const);

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function hasExactKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
): boolean {
  const actual = Object.keys(value).sort();
  const canonical = [...expected].sort();
  return actual.length === canonical.length
    && actual.every((key, index) => key === canonical[index]);
}

function plainText(value: unknown, maxLength = 200): value is string {
  return typeof value === "string"
    && value.length > 0
    && value.length <= maxLength
    && value === value.trim()
    && !CONTROL_CHARACTER.test(value);
}

function freezeProof(input: {
  readonly projectId: string;
  readonly shotId: string;
  readonly runId: string;
  readonly sourceSha256: string;
  readonly outputCandidateSha256: string;
  readonly outputReceiptEventId: string;
  readonly outputSha256: string;
  readonly outputByteLength: number;
  readonly humanReviewEventId: string;
  readonly humanReviewPayloadSha256: string;
  readonly adopterId: string;
}): ProjectKeyframeConditionedAdoptionProof {
  // Property order is intentional: JSON.stringify of this primitive-only
  // snapshot is the canonical byte sequence hashed by the command builder.
  return Object.freeze({
    version: PROJECT_KEYFRAME_CONDITIONED_ADOPTION_COMMAND_VERSION,
    projectId: input.projectId,
    shotId: input.shotId,
    runId: input.runId,
    sourceSha256: input.sourceSha256,
    outputCandidateSha256: input.outputCandidateSha256,
    outputReceiptEventId: input.outputReceiptEventId,
    outputSha256: input.outputSha256,
    outputByteLength: input.outputByteLength,
    humanReviewEventId: input.humanReviewEventId,
    humanReviewPayloadSha256: input.humanReviewPayloadSha256,
    humanAdoptionAttestation: true,
    adopterId: input.adopterId,
  });
}

/** Exact-key parser; unknown controls and caller-owned locators fail closed. */
export function parseProjectKeyframeConditionedAdoptionProof(
  value: unknown,
): ProjectKeyframeConditionedAdoptionProof | null {
  const proof = record(value);
  if (
    !proof
    || !hasExactKeys(proof, PROOF_KEYS)
    || proof.version !== PROJECT_KEYFRAME_CONDITIONED_ADOPTION_COMMAND_VERSION
    || typeof proof.projectId !== "string"
    || !SAFE_SCOPE_ID.test(proof.projectId)
    || typeof proof.shotId !== "string"
    || !SAFE_SCOPE_ID.test(proof.shotId)
    || typeof proof.runId !== "string"
    || !UUID_V4.test(proof.runId)
    || ![
      proof.sourceSha256,
      proof.outputCandidateSha256,
      proof.outputReceiptEventId,
      proof.outputSha256,
      proof.humanReviewEventId,
      proof.humanReviewPayloadSha256,
    ].every((digest) => typeof digest === "string" && SHA256.test(digest))
    || !Number.isSafeInteger(proof.outputByteLength)
    || (proof.outputByteLength as number) <= 0
    || proof.humanAdoptionAttestation !== true
    || !plainText(proof.adopterId)
  ) return null;

  return freezeProof({
    projectId: proof.projectId,
    shotId: proof.shotId,
    runId: proof.runId,
    sourceSha256: proof.sourceSha256 as string,
    outputCandidateSha256: proof.outputCandidateSha256 as string,
    outputReceiptEventId: proof.outputReceiptEventId as string,
    outputSha256: proof.outputSha256 as string,
    outputByteLength: proof.outputByteLength as number,
    humanReviewEventId: proof.humanReviewEventId as string,
    humanReviewPayloadSha256: proof.humanReviewPayloadSha256 as string,
    adopterId: proof.adopterId,
  });
}

/** Canonical primitive-only snapshot used to derive command identity. */
export function projectKeyframeConditionedAdoptionProof(
  value: ProjectKeyframeConditionedAdoptionProof,
): ProjectKeyframeConditionedAdoptionProof {
  const parsed = parseProjectKeyframeConditionedAdoptionProof(value);
  if (!parsed) {
    throw new ProjectKeyframeConditionedAdoptionContractError(
      "The conditioned project-keyframe adoption proof is malformed or contains unsupported authority.",
    );
  }
  return parsed;
}

export function canonicalProjectKeyframeConditionedAdoptionProofJson(
  value: ProjectKeyframeConditionedAdoptionProof,
): string {
  return JSON.stringify(projectKeyframeConditionedAdoptionProof(value));
}

async function sha256Hex(value: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new ProjectKeyframeConditionedAdoptionContractError(
      "Web Crypto SHA-256 is unavailable for conditioned project-keyframe adoption.",
    );
  }
  const digest = await subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Derive one content-addressed command from the exact normalized proof. Two
 * objects with the same values but different insertion order receive the same
 * command hash and id.
 */
export async function createProjectKeyframeConditionedAdoptionCommand(
  value: ProjectKeyframeConditionedAdoptionProof,
): Promise<ProjectKeyframeConditionedAdoptionCommand> {
  const proof = projectKeyframeConditionedAdoptionProof(value);
  const commandSha256 = await sha256Hex(JSON.stringify(proof));
  return Object.freeze({
    ...proof,
    commandId:
      `${PROJECT_KEYFRAME_CONDITIONED_ADOPTION_COMMAND_ID_PREFIX}${commandSha256}`,
    commandSha256,
  });
}

/** Exact-key parser that also recomputes and verifies deterministic identity. */
export async function parseProjectKeyframeConditionedAdoptionCommand(
  value: unknown,
): Promise<ProjectKeyframeConditionedAdoptionCommand | null> {
  const command = record(value);
  if (
    !command
    || !hasExactKeys(command, COMMAND_KEYS)
    || typeof command.commandSha256 !== "string"
    || !SHA256.test(command.commandSha256)
    || typeof command.commandId !== "string"
  ) return null;

  const proofValue = Object.fromEntries(
    PROOF_KEYS.map((key) => [key, command[key]]),
  );
  const proof = parseProjectKeyframeConditionedAdoptionProof(proofValue);
  if (!proof) return null;
  const expected = await createProjectKeyframeConditionedAdoptionCommand(proof);
  return command.commandSha256 === expected.commandSha256
    && command.commandId === expected.commandId
    ? expected
    : null;
}

export async function projectKeyframeConditionedAdoptionCommand(
  value: unknown,
): Promise<ProjectKeyframeConditionedAdoptionCommand> {
  const parsed = await parseProjectKeyframeConditionedAdoptionCommand(value);
  if (!parsed) {
    throw new ProjectKeyframeConditionedAdoptionContractError(
      "The conditioned project-keyframe adoption command identity is malformed or inconsistent.",
    );
  }
  return parsed;
}
