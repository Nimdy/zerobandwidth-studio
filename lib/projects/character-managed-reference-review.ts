import "server-only";

import {
  generationReceiptArtifactBindingId,
  generationReceiptArtifactEventKey,
} from "@/lib/receipts/artifacts";
import { appendGenerationReceiptEvidence } from "@/lib/receipts/ledger";
import {
  readGenerationReceipt,
  readGenerationReceiptRunAuthority,
} from "@/lib/receipts/read";
import {
  GENERATION_RECEIPT_ARTIFACT_PAYLOAD_CONTRACT_VERSION,
  GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION,
  type GenerationReceiptEvent,
  type JsonValue,
} from "@/lib/receipts/types";
import {
  parseStoredCharacterManagedReferenceAcceptanceJson,
  parseStoredCharacterManagedReferenceCandidate,
} from "@/lib/projects/character-managed-reference-candidate-record";
import {
  characterManagedReferenceCandidateDefinition,
  readCharacterManagedReferenceOutputCandidate,
} from "@/lib/projects/character-managed-reference-candidate-store";
import type {
  CharacterManagedReferenceOutputCandidate,
} from "@/lib/projects/character-managed-reference-output-candidate";
import {
  deriveCharacterManagedReferenceHumanReviewVerdict,
  parseCharacterManagedReferenceHumanReviewInput,
  type CharacterManagedReferenceHumanReviewDisposition,
  type CharacterManagedReferenceHumanReviewInput,
  type CharacterManagedReferenceHumanReviewVerdict,
  type CharacterManagedReferenceReviewAnswers,
  type CharacterManagedReferenceReviewQuestionId,
  type CharacterManagedReferenceReviewResponse,
} from "@/lib/projects/character-managed-reference-review-contract";
import {
  characterManagedReferenceRecipeIsCatalogued,
  characterManagedReferenceSubject,
  type CharacterManagedReferenceRecipe,
} from "@/lib/projects/character-managed-reference-recipe";
import type {
  CharacterManagedReferenceHumanReviewEvidence,
} from "@/lib/projects/character-managed-reference-run-output";
import {
  characterManagedReferenceWorkflowPackageSourceSha256,
} from "@/lib/projects/character-managed-reference-workflow-package-contract";
import { readExactLocalArtifactBytes } from "@/lib/projects/local-artifact-identity";
import type { ComfyRef } from "@/lib/projects/types";

export interface CharacterManagedReferenceHumanReviewResult {
  readonly eventId: string;
  readonly eventKey: string;
  readonly inserted: boolean;
  readonly outputSha256: string;
  readonly verdict: CharacterManagedReferenceHumanReviewVerdict;
  readonly disposition: CharacterManagedReferenceHumanReviewDisposition;
}

export interface CharacterManagedReferenceHumanReviewDependencies<
  TDefinition extends CharacterManagedReferenceRecipe,
> {
  readOutputCandidate(
    runId: string,
  ): CharacterManagedReferenceOutputCandidate<TDefinition> | null;
  readonly readReceipt: typeof readGenerationReceipt;
  readonly readRunAuthority: typeof readGenerationReceiptRunAuthority;
  readonly readExactArtifact: typeof readExactLocalArtifactBytes;
  readonly appendEvidence: typeof appendGenerationReceiptEvidence;
}

export class CharacterManagedReferenceHumanReviewIntegrityError extends Error {
  readonly targetView: CharacterManagedReferenceRecipe["targetView"];

  constructor(input: {
    definition: CharacterManagedReferenceRecipe;
    message: string;
    cause?: unknown;
  }) {
    super(
      input.message,
      input.cause === undefined ? undefined : { cause: input.cause },
    );
    this.name = "CharacterManagedReferenceHumanReviewIntegrityError";
    this.targetView = input.definition.targetView;
  }
}

const REVIEW_PAYLOAD_KEYS = [
  "contractVersion",
  "contract",
  "reviewVersion",
  "artifactSha256",
  "verdict",
  "disposition",
  "actor",
  "humanAttestation",
  "reviewerId",
  "note",
  "binding",
  "outputReceipt",
  "answers",
  "authority",
  "claimBoundary",
] as const;
const REVIEW_BINDING_KEYS = [
  "characterId",
  "targetView",
  "candidateId",
  "candidateSha256",
  "acceptanceId",
  "acceptanceSha256",
  "runId",
  "outputCandidateSha256",
] as const;
const OUTPUT_RECEIPT_KEYS = ["eventId", "sha256", "byteLength"] as const;
const REVIEW_ANSWER_KEYS = ["id", "question", "response"] as const;
const AUTHORITY_KEYS = [
  "automatedVerdictAllowed",
  "characterMutationWritten",
  "adoptionWritten",
] as const;
const CLAIM_BOUNDARY_KEYS = ["reviewScope", "adoptionRequired"] as const;
const OUTPUT_PAYLOAD_KEYS = [
  "contractVersion",
  "bindingId",
  "role",
  "ordinal",
  "mediaKind",
  "producer",
  "derivedFrom",
  "artifactId",
  "sha256",
  "byteLength",
  "locator",
] as const;
const RESPONSE_SET = new Set<CharacterManagedReferenceReviewResponse>([
  "yes",
  "no",
  "unable",
]);

function exactDefinition<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
): TDefinition {
  // Live or retired, from the closed catalog: a review runs under the version
  // that made the Run (its epoch is per version), never under a definition
  // handed in from outside the catalog.
  if (!characterManagedReferenceRecipeIsCatalogued(definition)) {
    throw new Error(
      "Managed Character reference Human Review requires a Recipe definition from the closed catalog.",
    );
  }
  return definition;
}

/** The candidate's own version, when the input names a candidate the ledger knows. */
function ownDefinition<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
  value: unknown,
): TDefinition {
  const candidateId = (value as { candidateId?: unknown } | null)?.candidateId;
  if (typeof candidateId !== "string" || candidateId.length === 0) return definition;
  const own = characterManagedReferenceCandidateDefinition(definition, candidateId);
  return (own ?? definition) as TDefinition;
}

function subject(definition: CharacterManagedReferenceRecipe): string {
  return characterManagedReferenceSubject(definition);
}

function integrityError(
  definition: CharacterManagedReferenceRecipe,
  message: string,
  cause?: unknown,
): CharacterManagedReferenceHumanReviewIntegrityError {
  return new CharacterManagedReferenceHumanReviewIntegrityError({
    definition,
    message,
    cause,
  });
}

function defaultDependencies<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
): CharacterManagedReferenceHumanReviewDependencies<TDefinition> {
  return {
    readOutputCandidate: (runId) =>
      readCharacterManagedReferenceOutputCandidate(definition, runId),
    readReceipt: readGenerationReceipt,
    readRunAuthority: readGenerationReceiptRunAuthority,
    readExactArtifact: readExactLocalArtifactBytes,
    appendEvidence: appendGenerationReceiptEvidence,
  };
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function exactKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
): boolean {
  const actual = Object.keys(value).sort();
  const canonical = [...expected].sort();
  return actual.length === canonical.length
    && actual.every((key, index) => key === canonical[index]);
}

function sameRef(left: ComfyRef, right: unknown): boolean {
  const ref = record(right);
  return !!ref
    && exactKeys(ref, ["filename", "subfolder", "type"])
    && ref.filename === left.filename
    && ref.subfolder === left.subfolder
    && ref.type === left.type;
}

function outputBindingId(definition: CharacterManagedReferenceRecipe): string {
  return generationReceiptArtifactBindingId({
    link: "output-artifact",
    role: definition.artifacts.output.role,
    ordinal: definition.artifacts.output.ordinal,
  });
}

function outputEventKey(definition: CharacterManagedReferenceRecipe): string {
  return generationReceiptArtifactEventKey({
    bindingId: outputBindingId(definition),
    state: "present",
  });
}

function canonicalHumanReviewEventKey(
  definition: CharacterManagedReferenceRecipe,
  candidate: { readonly candidateId: string; readonly runId: string },
): string {
  return [
    `human-verdict:${definition.review.contractId.replace(/-human-review$/, "")}-v${definition.review.version}`,
    candidate.candidateId,
    candidate.runId,
  ].join(":");
}

interface ExactReviewAuthority<
  TDefinition extends CharacterManagedReferenceRecipe,
> {
  readonly candidate: CharacterManagedReferenceOutputCandidate<TDefinition>;
  readonly receiptEvent: GenerationReceiptEvent;
}

function assertWorkflowSource<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  candidate: CharacterManagedReferenceOutputCandidate<TDefinition>,
  resource: NonNullable<
    ReturnType<typeof readGenerationReceiptRunAuthority>
  >["workflowPackageResource"],
): void {
  const snapshot = record(resource?.sourceSnapshot);
  const sourceCandidate = snapshot
    && parseStoredCharacterManagedReferenceCandidate(
      definition,
      snapshot.candidate,
    );
  const sourceAcceptance = snapshot
    && parseStoredCharacterManagedReferenceAcceptanceJson(
      definition,
      JSON.stringify(snapshot.acceptance),
    );
  if (
    !resource
    || resource.type !== definition.resourceType
    || resource.id !== candidate.characterId
    || !snapshot
    || !exactKeys(snapshot, ["candidate", "acceptance"])
    || !sourceCandidate
    || !sourceAcceptance
    || sourceCandidate.id !== candidate.candidateId
    || sourceCandidate.candidateSha256 !== candidate.candidateSha256
    || sourceCandidate.characterId !== candidate.characterId
    || sourceAcceptance.id !== candidate.acceptanceId
    || sourceAcceptance.acceptanceSha256 !== candidate.acceptanceSha256
    || sourceAcceptance.candidateId !== candidate.candidateId
    || sourceAcceptance.candidateSha256 !== candidate.candidateSha256
    || characterManagedReferenceWorkflowPackageSourceSha256(definition, {
      candidate: sourceCandidate,
      acceptance: sourceAcceptance,
    }) !== resource.sourceSha256
  ) {
    throw integrityError(
      definition,
      `${subject(definition)} review Run resource does not match its immutable candidate authority.`,
    );
  }
}

function exactReviewAuthority<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  input: Pick<
    CharacterManagedReferenceHumanReviewInput<TDefinition>,
    "characterId" | "candidateId" | "runId" | "outputReceiptEventId" | "outputSha256"
  >,
  dependencies: CharacterManagedReferenceHumanReviewDependencies<TDefinition>,
): ExactReviewAuthority<TDefinition> {
  const candidate = dependencies.readOutputCandidate(input.runId);
  if (
    !candidate
    || candidate.targetView !== definition.targetView
    || candidate.runId !== input.runId
    || candidate.characterId !== input.characterId
    || candidate.candidateId !== input.candidateId
    || candidate.outputReceiptEventId !== input.outputReceiptEventId
    || candidate.artifact.sha256 !== input.outputSha256
  ) {
    throw integrityError(
      definition,
      `${subject(definition)} review does not match the exact settled output candidate.`,
    );
  }

  const receipt = dependencies.readReceipt(input.runId);
  const runAuthority = dependencies.readRunAuthority(input.runId);
  if (
    receipt.status !== "available"
    || receipt.evidenceEpoch !== definition.evidenceEpoch
    || receipt.run?.id !== input.runId
    || receipt.run.kind !== "workflow-package"
    || receipt.run.status !== "succeeded"
    || receipt.run.projectId !== "__library__"
    || receipt.run.shotId !== null
    || receipt.run.stage !== null
    || !runAuthority
    || runAuthority.id !== input.runId
    || runAuthority.kind !== "workflow-package"
    || runAuthority.projectId !== "__library__"
    || runAuthority.shotId !== null
    || runAuthority.stage !== null
    || receipt.links.intent.state !== "present"
    || receipt.links["workflow-package"].state !== "present"
    || receipt.links["declared-bindings"].state !== "present"
    || receipt.links["submitted-graph"].state !== "present"
    || receipt.links["executed-graph"].state !== "present"
    || receipt.links["output-artifact"].state !== "present"
  ) {
    throw integrityError(
      definition,
      `${subject(definition)} review requires one succeeded, fully receipted Workflow Package Run.`,
    );
  }
  assertWorkflowSource(definition, candidate, runAuthority.workflowPackageResource);

  const outputs = receipt.artifacts.outputs;
  const binding = outputs.length === 1 ? outputs[0] : null;
  const outputEvents = receipt.history.filter(
    (event) => event.link === "output-artifact"
      && event.eventKey !== "initial:output-artifact",
  );
  const event = outputEvents.length === 1 ? outputEvents[0] : null;
  const payload = record(event?.payload);
  const identity = binding?.identity;
  const bindingId = outputBindingId(definition);
  if (
    !binding
    || binding.contractVersion !== GENERATION_RECEIPT_ARTIFACT_PAYLOAD_CONTRACT_VERSION
    || binding.bindingId !== bindingId
    || binding.role !== definition.artifacts.output.role
    || binding.ordinal !== definition.artifacts.output.ordinal
    || binding.mediaKind !== definition.artifacts.output.mediaKind
    || binding.state !== "present"
    || !identity
    || binding.latestEvent.eventId !== candidate.outputReceiptEventId
    || !event
    || event.eventId !== candidate.outputReceiptEventId
    || event.eventKey !== outputEventKey(definition)
    || event.state !== "present"
    || receipt.links["output-artifact"].latestEvent?.eventId !== event.eventId
    || !payload
    || !exactKeys(payload, OUTPUT_PAYLOAD_KEYS)
    || payload.contractVersion !== GENERATION_RECEIPT_ARTIFACT_PAYLOAD_CONTRACT_VERSION
    || payload.bindingId !== bindingId
    || payload.role !== definition.artifacts.output.role
    || payload.ordinal !== definition.artifacts.output.ordinal
    || payload.mediaKind !== definition.artifacts.output.mediaKind
    || payload.artifactId !== `sha256:${candidate.artifact.sha256}`
    || payload.sha256 !== candidate.artifact.sha256
    || payload.byteLength !== candidate.artifact.byteLength
    || identity.artifactId !== `sha256:${candidate.artifact.sha256}`
    || identity.sha256 !== candidate.artifact.sha256
    || identity.byteLength !== candidate.artifact.byteLength
    || identity.mediaKind !== definition.artifacts.output.mediaKind
    || !sameRef(candidate.artifact.ref, payload.locator)
    || !sameRef(candidate.artifact.ref, identity.locator)
  ) {
    throw integrityError(
      definition,
      `${subject(definition)} review output is not the sole canonical present generated-image receipt binding.`,
    );
  }
  return { candidate, receiptEvent: event };
}

function reviewEventFor<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
  candidate: CharacterManagedReferenceOutputCandidate<TDefinition>,
  dependencies: CharacterManagedReferenceHumanReviewDependencies<TDefinition>,
): GenerationReceiptEvent | null {
  const receipt = dependencies.readReceipt(candidate.runId);
  if (receipt.status !== "available") {
    throw integrityError(
      definition,
      `${subject(definition)} Human Review receipt is unavailable.`,
    );
  }
  const eventKey = canonicalHumanReviewEventKey(definition, candidate);
  const events = receipt.history.filter(
    (event) => event.link === "human-verdict"
      && event.eventKey !== "initial:human-verdict",
  );
  if (events.some((event) => event.eventKey !== eventKey)) {
    throw integrityError(
      definition,
      `${subject(definition)} Run already has conflicting immutable Human Verdict evidence.`,
    );
  }
  if (events.length > 1) {
    throw integrityError(
      definition,
      `${subject(definition)} Run has duplicate immutable Human Verdict evidence.`,
    );
  }
  if (events.length === 0) {
    if (
      receipt.links["human-verdict"].state !== "not-run"
      || receipt.links["human-verdict"].latestEvent?.eventKey
        !== "initial:human-verdict"
    ) {
      throw integrityError(
        definition,
        `${subject(definition)} Run Human Verdict state is not canonical.`,
      );
    }
    return null;
  }
  if (
    receipt.links["human-verdict"].state !== "present"
    || receipt.links["human-verdict"].latestEvent?.eventId !== events[0].eventId
  ) {
    throw integrityError(
      definition,
      `${subject(definition)} Run Human Verdict projection disagrees with its immutable event.`,
    );
  }
  return events[0];
}

function parseReviewEvidence<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  event: GenerationReceiptEvent,
  candidate: CharacterManagedReferenceOutputCandidate<TDefinition>,
): CharacterManagedReferenceHumanReviewEvidence<TDefinition> {
  const payload = record(event.payload);
  const binding = record(payload?.binding);
  const outputReceipt = record(payload?.outputReceipt);
  const authority = record(payload?.authority);
  const claimBoundary = record(payload?.claimBoundary);
  if (
    !payload
    || !exactKeys(payload, REVIEW_PAYLOAD_KEYS)
    || payload.contractVersion !== GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION
    || payload.contract !== definition.review.contractId
    || payload.reviewVersion !== definition.review.version
    || payload.artifactSha256 !== candidate.artifact.sha256
    || !["human", "agent"].includes(String(payload.actor))
    || payload.humanAttestation !== (payload.actor === "human")
    || typeof payload.reviewerId !== "string"
    || payload.reviewerId.trim().length === 0
    || (payload.note !== null && typeof payload.note !== "string")
    || !binding
    || !exactKeys(binding, REVIEW_BINDING_KEYS)
    || binding.characterId !== candidate.characterId
    || binding.targetView !== definition.targetView
    || binding.candidateId !== candidate.candidateId
    || binding.candidateSha256 !== candidate.candidateSha256
    || binding.acceptanceId !== candidate.acceptanceId
    || binding.acceptanceSha256 !== candidate.acceptanceSha256
    || binding.runId !== candidate.runId
    || binding.outputCandidateSha256 !== candidate.outputCandidateSha256
    || !outputReceipt
    || !exactKeys(outputReceipt, OUTPUT_RECEIPT_KEYS)
    || outputReceipt.eventId !== candidate.outputReceiptEventId
    || outputReceipt.sha256 !== candidate.artifact.sha256
    || outputReceipt.byteLength !== candidate.artifact.byteLength
    || !authority
    || !exactKeys(authority, AUTHORITY_KEYS)
    || authority.automatedVerdictAllowed !== (payload.actor === "agent")
    || authority.characterMutationWritten !== false
    || authority.adoptionWritten !== false
    || !claimBoundary
    || !exactKeys(claimBoundary, CLAIM_BOUNDARY_KEYS)
    || claimBoundary.reviewScope !== "output-eligibility-only"
    || claimBoundary.adoptionRequired !== true
    || !Array.isArray(payload.answers)
    || payload.answers.length !== definition.review.questions.length
  ) {
    throw integrityError(
      definition,
      `${subject(definition)} Human Review evidence is malformed or cross-linked incorrectly.`,
    );
  }

  const answers: Record<string, CharacterManagedReferenceReviewResponse> = {};
  for (let index = 0; index < definition.review.questions.length; index += 1) {
    const question = definition.review.questions[index];
    const answer = record(payload.answers[index]);
    if (
      !answer
      || !exactKeys(answer, REVIEW_ANSWER_KEYS)
      || answer.id !== question.id
      || answer.question !== question.question
      || !RESPONSE_SET.has(answer.response as CharacterManagedReferenceReviewResponse)
    ) {
      throw integrityError(
        definition,
        `${subject(definition)} Human Review answers do not match the immutable six-question protocol.`,
      );
    }
    answers[question.id] = answer.response as CharacterManagedReferenceReviewResponse;
  }
  const frozenAnswers = Object.freeze(answers) as
    CharacterManagedReferenceReviewAnswers<TDefinition>;
  const derived = deriveCharacterManagedReferenceHumanReviewVerdict(
    definition,
    frozenAnswers,
  );
  const canonicalInput = parseCharacterManagedReferenceHumanReviewInput(
    definition,
    {
      characterId: candidate.characterId,
      candidateId: candidate.candidateId,
      runId: candidate.runId,
      outputReceiptEventId: candidate.outputReceiptEventId,
      outputSha256: candidate.artifact.sha256,
      ...(payload.actor === "agent" ? { actor: "agent" } : {}),
      humanAttestation: payload.actor === "human",
      reviewerId: payload.reviewerId,
      answers: frozenAnswers,
      verdict: payload.verdict,
      note: payload.note,
    },
  );
  if (
    !canonicalInput
    || payload.verdict !== derived.verdict
    || payload.disposition !== derived.disposition
  ) {
    throw integrityError(
      definition,
      `${subject(definition)} Human Review verdict does not follow its deterministic answers.`,
    );
  }

  return Object.freeze({
    ...(canonicalInput.actor === "agent" ? { actor: "agent" as const } : {}),
    version: definition.review.version,
    eventId: event.eventId,
    eventKey: event.eventKey,
    payloadSha256: event.payloadSha256,
    recordedAt: event.recordedAt,
    characterId: candidate.characterId,
    candidateId: candidate.candidateId,
    candidateSha256: candidate.candidateSha256,
    acceptanceId: candidate.acceptanceId,
    acceptanceSha256: candidate.acceptanceSha256,
    runId: candidate.runId,
    outputCandidateSha256: candidate.outputCandidateSha256,
    outputReceiptEventId: candidate.outputReceiptEventId,
    outputSha256: candidate.artifact.sha256,
    outputByteLength: candidate.artifact.byteLength,
    reviewerId: canonicalInput.reviewerId,
    answers: frozenAnswers,
    verdict: derived.verdict,
    disposition: derived.disposition,
    note: canonicalInput.note,
  });
}

/** Pure evidence projection; it never adopts or mutates Character state. */
export function readCharacterManagedReferenceHumanReview<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  runId: string,
  dependencyOverrides: Partial<
    CharacterManagedReferenceHumanReviewDependencies<TDefinition>
  > = {},
): CharacterManagedReferenceHumanReviewEvidence<TDefinition> | null {
  exactDefinition(definition);
  const dependencies = {
    ...defaultDependencies(definition),
    ...dependencyOverrides,
  };
  const candidate = dependencies.readOutputCandidate(runId);
  if (!candidate) return null;
  exactReviewAuthority(definition, {
    characterId: candidate.characterId,
    candidateId: candidate.candidateId,
    runId: candidate.runId,
    outputReceiptEventId: candidate.outputReceiptEventId,
    outputSha256: candidate.artifact.sha256,
  }, dependencies);
  const event = reviewEventFor(definition, candidate, dependencies);
  return event ? parseReviewEvidence(definition, event, candidate) : null;
}

/**
 * Append one exact-output, explicitly human verdict. Passing means only that
 * the candidate is eligible for a later explicit adoption command.
 */
export async function recordCharacterManagedReferenceHumanReview<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  value: CharacterManagedReferenceHumanReviewInput<TDefinition>,
  dependencyOverrides: Partial<
    CharacterManagedReferenceHumanReviewDependencies<TDefinition>
  > = {},
): Promise<CharacterManagedReferenceHumanReviewResult> {
  definition = ownDefinition(definition, value);
  exactDefinition(definition);
  const input = parseCharacterManagedReferenceHumanReviewInput(definition, value);
  if (!input) {
    throw integrityError(
      definition,
      `${subject(definition)} Human Review input is malformed, incomplete, or inconsistent.`,
    );
  }
  const dependencies = {
    ...defaultDependencies(definition),
    ...dependencyOverrides,
  };
  const exact = exactReviewAuthority(definition, input, dependencies);
  const existing = reviewEventFor(definition, exact.candidate, dependencies);
  const eventKey = canonicalHumanReviewEventKey(definition, exact.candidate);
  if (existing) {
    const prior = parseReviewEvidence(definition, existing, exact.candidate);
    if (
      (prior.actor ?? "human") !== (input.actor ?? "human")
      || prior.reviewerId !== input.reviewerId
      || prior.note !== input.note
      || prior.verdict !== input.verdict
      || definition.review.questions.some(
        ({ id }) => prior.answers[
          id as CharacterManagedReferenceReviewQuestionId<TDefinition>
        ] !== input.answers[
          id as CharacterManagedReferenceReviewQuestionId<TDefinition>
        ],
      )
    ) {
      throw integrityError(
        definition,
        `${subject(definition)} Run already has conflicting immutable Human Verdict evidence.`,
      );
    }
  }

  const current = await dependencies.readExactArtifact(
    exact.candidate.artifact.ref,
    {
      sha256: exact.candidate.artifact.sha256,
      byteLength: exact.candidate.artifact.byteLength,
    },
  );
  const derived = deriveCharacterManagedReferenceHumanReviewVerdict(
    definition,
    input.answers,
  );
  const answerPayload = definition.review.questions.map((question) => ({
    id: question.id,
    question: question.question,
    response: input.answers[
      question.id as CharacterManagedReferenceReviewQuestionId<TDefinition>
    ],
  }));
  const result = dependencies.appendEvidence({
    runId: exact.candidate.runId,
    evidenceEpoch: definition.evidenceEpoch,
    eventKey,
    link: "human-verdict",
    state: "present",
    payload: {
      contractVersion: GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION,
      contract: definition.review.contractId,
      reviewVersion: definition.review.version,
      artifactSha256: current.sha256,
      verdict: derived.verdict,
      disposition: derived.disposition,
      actor: input.actor ?? "human",
      humanAttestation: input.actor !== "agent",
      reviewerId: input.reviewerId,
      note: input.note,
      binding: {
        characterId: exact.candidate.characterId,
        targetView: exact.candidate.targetView,
        candidateId: exact.candidate.candidateId,
        candidateSha256: exact.candidate.candidateSha256,
        acceptanceId: exact.candidate.acceptanceId,
        acceptanceSha256: exact.candidate.acceptanceSha256,
        runId: exact.candidate.runId,
        outputCandidateSha256: exact.candidate.outputCandidateSha256,
      },
      outputReceipt: {
        eventId: exact.receiptEvent.eventId,
        sha256: current.sha256,
        byteLength: current.byteLength,
      },
      answers: answerPayload,
      authority: {
        automatedVerdictAllowed: input.actor === "agent",
        characterMutationWritten: false,
        adoptionWritten: false,
      },
      claimBoundary: {
        reviewScope: "output-eligibility-only",
        adoptionRequired: true,
      },
    } satisfies JsonValue,
  });

  parseReviewEvidence(definition, result.event, exact.candidate);
  return Object.freeze({
    eventId: result.event.eventId,
    eventKey,
    inserted: result.inserted,
    outputSha256: current.sha256,
    verdict: derived.verdict,
    disposition: derived.disposition,
  });
}
