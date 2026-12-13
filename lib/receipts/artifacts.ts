import "server-only";

import { assertGenerationReceiptPayloadContract } from "@/lib/receipts/contracts";
import { cockpitDb } from "@/lib/server/sqlite";
import {
  appendGenerationReceiptEvidence,
  type AppendGenerationReceiptEvidenceResult,
} from "@/lib/receipts/ledger";
import { readGenerationReceipt } from "@/lib/receipts/read";
import {
  GENERATION_RECEIPT_ARTIFACT_PAYLOAD_CONTRACT_VERSION,
  type GenerationReceiptArtifactBindingProjection,
  type GenerationReceiptArtifactDerivationEvidence,
  type GenerationReceiptArtifactDirection,
  type GenerationReceiptArtifactLink,
  type GenerationReceiptArtifactProducerEvidence,
  type GenerationReceiptJsonObject,
  type GenerationReceiptState,
  type JsonValue,
} from "@/lib/receipts/types";

type UnavailableArtifactState = Exclude<GenerationReceiptState, "present">;

interface AppendArtifactBindingBase {
  runId: string;
  evidenceEpoch: string;
  link: GenerationReceiptArtifactLink;
  role: string;
  ordinal: number;
  /** Snapshotted for every state; never recovered from current package metadata. */
  mediaKind: string;
  producer: GenerationReceiptArtifactProducerEvidence;
  derivedFrom: GenerationReceiptArtifactDerivationEvidence;
  recordedAt?: string;
}

export type AppendGenerationReceiptArtifactInput = AppendArtifactBindingBase & (
  | {
      state: "present";
      artifact: {
        sha256: string;
        byteLength: number;
        locator: GenerationReceiptJsonObject;
      };
    }
  | {
      state: UnavailableArtifactState;
      reason: string;
      evidence?: JsonValue;
    }
);

function artifactDirection(link: GenerationReceiptArtifactLink): GenerationReceiptArtifactDirection {
  return link === "input-artifact" ? "input" : "output";
}

/** Stable identity for one role/cardinality position inside one Run. */
export function generationReceiptArtifactBindingId(input: {
  link: GenerationReceiptArtifactLink;
  role: string;
  ordinal: number;
}): string {
  return `${artifactDirection(input.link)}:${input.role}:${String(input.ordinal)}`;
}

/** A retry of the same semantic state is idempotent; a new state appends. */
export function generationReceiptArtifactEventKey(input: {
  bindingId: string;
  state: GenerationReceiptState;
}): string {
  return `artifact:${input.bindingId}:${input.state}`;
}

function artifactBindings(
  runId: string,
): GenerationReceiptArtifactBindingProjection[] {
  const receipt = readGenerationReceipt(runId);
  if (receipt.status !== "available") {
    throw new Error(
      `Artifact relationship Run ${runId} has no available Generation Receipt (${receipt.status}).`,
    );
  }
  return [...receipt.artifacts.inputs, ...receipt.artifacts.outputs];
}

function resolvePresentBinding(input: {
  runId: string;
  bindingId: string;
  artifactId?: string;
  relationship: "producer" | "derivedFrom";
}): GenerationReceiptArtifactBindingProjection {
  const binding = artifactBindings(input.runId).find(
    (candidate) => candidate.bindingId === input.bindingId,
  );
  if (!binding) {
    throw new Error(
      `Artifact ${input.relationship} reference ${input.runId}/${input.bindingId} does not exist.`,
    );
  }
  if (binding.state !== "present" || !binding.identity) {
    throw new Error(
      `Artifact ${input.relationship} reference ${input.runId}/${input.bindingId} is not present.`,
    );
  }
  if (input.artifactId && binding.identity.artifactId !== input.artifactId) {
    throw new Error(
      `Artifact ${input.relationship} reference ${input.runId}/${input.bindingId} has different bytes.`,
    );
  }
  return binding;
}

function assertBindingLifecycle(
  input: AppendGenerationReceiptArtifactInput,
  bindingId: string,
): void {
  const existing = artifactBindings(input.runId).find(
    (candidate) => candidate.bindingId === bindingId,
  );
  if (!existing) return;
  if (
    existing.direction !== artifactDirection(input.link)
    || existing.role !== input.role
    || existing.ordinal !== input.ordinal
    || existing.mediaKind !== input.mediaKind
  ) {
    throw new Error(`Artifact binding ${bindingId} changed its immutable binding metadata.`);
  }
  if (
    (existing.state === "present" || existing.state === "failed")
    && existing.state !== input.state
  ) {
    throw new Error(
      `Artifact binding ${bindingId} is already terminal (${existing.state}); append a new Run for new evidence.`,
    );
  }
}

function assertRelationshipsResolve(
  input: AppendGenerationReceiptArtifactInput,
  bindingId: string,
  artifactId: string | null,
): void {
  if (input.producer.state === "present") {
    const selfProducedOutput =
      input.link === "output-artifact"
      && input.producer.runId === input.runId
      && input.producer.bindingId === bindingId;
    if (!selfProducedOutput) {
      const producer = resolvePresentBinding({
        runId: input.producer.runId,
        bindingId: input.producer.bindingId,
        relationship: "producer",
      });
      if (producer.direction !== "output") {
        throw new Error("Artifact producer evidence must resolve to an output binding.");
      }
      if (artifactId && producer.identity?.artifactId !== artifactId) {
        throw new Error("Artifact producer evidence resolves to different exact bytes.");
      }
    }
  }

  if (input.derivedFrom.state === "present") {
    for (const reference of input.derivedFrom.artifacts) {
      resolvePresentBinding({
        ...reference,
        relationship: "derivedFrom",
      });
    }
  }
}

/**
 * Append one mechanically role-bound artifact fact through the immutable v1
 * event ledger. Relationship targets are resolved before the append; their
 * receipt facts are immutable, so a successful check cannot later drift.
 */
export function appendGenerationReceiptArtifact(
  input: AppendGenerationReceiptArtifactInput,
): AppendGenerationReceiptEvidenceResult {
  const bindingId = generationReceiptArtifactBindingId(input);
  const base = {
    contractVersion: GENERATION_RECEIPT_ARTIFACT_PAYLOAD_CONTRACT_VERSION,
    bindingId,
    role: input.role,
    ordinal: input.ordinal,
    mediaKind: input.mediaKind,
    producer: input.producer,
    derivedFrom: input.derivedFrom,
  };
  const identity = input.state === "present"
    ? {
        artifactId: `sha256:${input.artifact.sha256}`,
        sha256: input.artifact.sha256,
        byteLength: input.artifact.byteLength,
        locator: input.artifact.locator,
      }
    : null;
  const payload = input.state === "present"
    ? { ...base, ...identity }
    : {
      ...base,
      reason: input.reason,
      ...(input.evidence === undefined ? {} : { evidence: input.evidence }),
    } as JsonValue;

  // Validate before relationship reads as well as inside the ledger append.
  assertGenerationReceiptPayloadContract(input.link, input.state, payload, {
    runId: input.runId,
  });
  const db = cockpitDb();
  db.exec("SAVEPOINT append_generation_receipt_artifact");
  try {
    // Reserve SQLite writer order before the lifecycle read. A competing
    // process must observe this append after the lock is released rather than
    // validating against the same stale pre-terminal binding state.
    db.exec("UPDATE generation_receipt_events SET sequence = sequence WHERE 0;");
    assertBindingLifecycle(input, bindingId);
    assertRelationshipsResolve(input, bindingId, identity?.artifactId ?? null);
    const result = appendGenerationReceiptEvidence({
      runId: input.runId,
      evidenceEpoch: input.evidenceEpoch,
      eventKey: generationReceiptArtifactEventKey({ bindingId, state: input.state }),
      link: input.link,
      state: input.state,
      payload,
      recordedAt: input.recordedAt,
    });
    db.exec("RELEASE SAVEPOINT append_generation_receipt_artifact");
    return result;
  } catch (error) {
    db.exec("ROLLBACK TO SAVEPOINT append_generation_receipt_artifact");
    db.exec("RELEASE SAVEPOINT append_generation_receipt_artifact");
    throw error;
  }
}
