import "server-only";

import { createHash } from "node:crypto";

import { LTX25_I2V_SOURCE_SHA256 } from "@/lib/comfy/ltx25-i2v-package";
import { LTX25_INGREDIENTS_SOURCE_SHA256 } from "@/lib/comfy/ltx25-ingredients-package";
import { LTX25_INGREDIENTS_REFERENCE_ONLY_PACKAGE_REVISION } from "@/lib/comfy/ltx25-ingredients-reference-only-package";
import { LTX25_I2V_TWO_STAGE_SOURCE_SHA256 } from "@/lib/comfy/ltx25-i2v-two-stage-package";
import { LTX25_I2V_TWO_STAGE_BF16_SOURCE_SHA256 } from "@/lib/comfy/ltx25-i2v-two-stage-bf16-package";
import { LTX25_I2V_CINEMAGRAPH_SOURCE_SHA256 } from "@/lib/comfy/ltx25-i2v-cinemagraph-package";
import { LTX25_I2V_SPEED_SOURCE_SHA256 } from "@/lib/comfy/ltx25-i2v-speed-package";
import {
  LTX25_I2V_TWO_STAGE_ADAPTER_SOURCE_SHA256,
  LTX25_SHOT_ADAPTER_ENGINE_FAMILY,
  LTX25_SHOT_ADAPTER_ROLE,
} from "@/lib/comfy/ltx25-i2v-two-stage-adapter-package";
import { adapterLoraName, adapterTriggerProblem, promptCarriesTrigger } from "@/lib/adapters/adapter-registry";
import { LTX25_I2V_BRIDGE_SOURCE_SHA256 } from "@/lib/comfy/ltx25-i2v-bridge-package";
import { LTX25_A2V_SOURCE_SHA256 } from "@/lib/comfy/ltx25-a2v-package";
import { LTX25_I2V_TWO_STAGE_TEMPORAL_SOURCE_SHA256 } from "@/lib/comfy/ltx25-i2v-two-stage-temporal-package";
import { LTX25_MSR_SOURCE_SHA256 } from "@/lib/comfy/ltx25-msr-package";
import { LTX25_MSR_TWO_STAGE_SOURCE_SHA256 } from "@/lib/comfy/ltx25-msr-two-stage-package";
import { ltxPackageBindsAdapter, ltxPackageUsesMsrReferences, type LtxMasterEncodeRevisionId, type LtxPackageId } from "@/lib/comfy/ltx-package-selection";
import { ltx25MasterEncodeRevisionFor } from "@/lib/comfy/ltx25-master-encode-packages";
import { parseLtxMsrInputs, type LtxMsrInputsV1 } from "./ltx-msr-input-contract";
import {
  parsePromptAuthorshipEvidence,
  type PromptAuthorshipReceiptEvidence,
} from "@/lib/projects/prompt-authorship-evidence-server";
import { validatePromptText } from "@/lib/projects/prompt-text";
import { hasTraversal, MAX_SEED } from "@/lib/projects/validate";

export const LTX_REFERENCE_QUEUE_INTENT_CONTRACT =
  "ltx-reference-queue-intent" as const;
export const LTX_REFERENCE_QUEUE_INTENT_CONTRACT_VERSION = 1 as const;

export const LTX25_I2V_CANDIDATE_RECIPE = Object.freeze({
  identity: Object.freeze({
    id: "ltx25-i2v-reference",
    version: "1",
    workflowPackageRevisionId:
      `ltx25-i2v@sha256:${LTX25_I2V_SOURCE_SHA256}`,
  }),
  qualification: Object.freeze({
    kind: "candidate" as const,
    // A DISTINCT scope on purpose. Both lanes emit candidates, but evidence from
    // one must never read as evidence for the other: a 2.5 take is not a data
    // point about 2.3's qualification, and sharing a scope string is exactly how
    // that confusion would enter the ledger.
    scope: "ltx-2.5-i2v-candidate",
  }),
});

/**
 * Admission-side recipe per package.
 *
 * This was a single 2.3 constant, and once the COMPILE side became package-aware
 * the two halves of the handshake disagreed: admission recorded `ltx-i2v` while
 * compilation resolved the shot's package, and every 2.5 render died on "The LTX
 * preparation Recipe conflicts with admitted intent". Both sides must derive from
 * the same package or the check is comparing two different runs.
 */
export const LTX25_INGREDIENTS_CANDIDATE_RECIPE = Object.freeze({
  identity: Object.freeze({
    id: "ltx25-ingredients-reference",
    version: "1",
    workflowPackageRevisionId:
      `ltx25-ingredients@sha256:${LTX25_INGREDIENTS_SOURCE_SHA256}`,
  }),
  qualification: Object.freeze({
    kind: "candidate" as const,
    // Distinct from the i2v scope for the same reason i2v is distinct from 2.3:
    // an Ingredients take is not a data point about the plain 2.5 lane. Sharing
    // a scope string is precisely how that confusion enters the ledger.
    scope: "ltx-2.5-ingredients-candidate",
  }),
});

/**
 * The vendor's two-stage topology, as its own Recipe.
 *
 * Distinct scope for the same reason the other two are distinct: a two-stage take
 * loads a fifth model and samples a different ladder at a different resolution, so
 * it is not evidence about the single-stage lane. Comparing them is the point of
 * the package; sharing a scope string is how that comparison would stop being
 * deliberate.
 */
export const LTX25_I2V_TWO_STAGE_CANDIDATE_RECIPE = Object.freeze({
  identity: Object.freeze({
    id: "ltx25-i2v-two-stage-reference",
    version: "1",
    workflowPackageRevisionId:
      `ltx25-i2v-two-stage@sha256:${LTX25_I2V_TWO_STAGE_SOURCE_SHA256}`,
  }),
  qualification: Object.freeze({
    kind: "candidate" as const,
    scope: "ltx-2.5-i2v-two-stage-candidate",
  }),
});

/**
 * The two-stage topology plus the temporal upsampler, as its own Recipe (#75).
 *
 * Distinct scope because a take from it loads a sixth model and decodes twice
 * the frames: it is evidence about the temporal pass, not about the two-stage
 * lane it forks, and the comparison between the two is the point.
 */
export const LTX25_I2V_CINEMAGRAPH_CANDIDATE_RECIPE = Object.freeze({
  identity: Object.freeze({
    id: "ltx25-i2v-cinemagraph-reference",
    version: "1",
    workflowPackageRevisionId:
      `ltx25-i2v-cinemagraph@sha256:${LTX25_I2V_CINEMAGRAPH_SOURCE_SHA256}`,
  }),
  qualification: Object.freeze({
    kind: "candidate" as const,
    scope: "ltx-2.5-i2v-cinemagraph-candidate",
  }),
});

/*
 * THE SPEED LANE'S RECIPE, AND THE REGISTRY THAT NOTHING WAS WATCHING.
 *
 * Every other gate this repo runs passed on the speed lane with this entry
 * missing: npm test green, five scanners clean, hashes verified, `trace:slots`
 * reporting 13/13 slots routing and "selectable via motion resolver". The lane
 * was then pinned to a real shot and the batch refused it at ENQUEUE — "No LTX
 * candidate Recipe registered" — because freezing a Run needs a Recipe identity
 * and this map is where that lives. It cost one render to find and nothing else
 * would have found it.
 */
export const LTX25_I2V_SPEED_CANDIDATE_RECIPE = Object.freeze({
  identity: Object.freeze({
    id: "ltx25-i2v-speed-reference",
    version: "1",
    workflowPackageRevisionId:
      `ltx25-i2v-speed@sha256:${LTX25_I2V_SPEED_SOURCE_SHA256}`,
  }),
  qualification: Object.freeze({
    kind: "candidate" as const,
    scope: "ltx-2.5-i2v-speed-candidate",
  }),
});

/*
 * The shot lane with a trained adapter (2026-11-20, #181 Phase 9). Its own scope: a take with her adapter on both
 * guiders is not evidence about the plain two-stage lane, and comparing the two IS the measurement the owner will see
 * before the lane is relied on. Which adapter a Run loaded is in its current inputs (`adapter`), not here: the Recipe
 * is the graph, and the adapter is that Run's own input.
 */
export const LTX25_I2V_TWO_STAGE_ADAPTER_CANDIDATE_RECIPE = Object.freeze({
  identity: Object.freeze({
    id: "ltx25-i2v-two-stage-adapter-reference",
    version: "1",
    workflowPackageRevisionId:
      `ltx25-i2v-two-stage-adapter@sha256:${LTX25_I2V_TWO_STAGE_ADAPTER_SOURCE_SHA256}`,
  }),
  qualification: Object.freeze({
    kind: "candidate" as const,
    scope: "ltx-2.5-i2v-two-stage-adapter-candidate",
  }),
});

/*
 * The bridge lane's Recipe. Its own evidence epoch for the reason the two-stage
 * comment gives: a take conditioned on BOTH endpoints is not a data point about
 * a take conditioned on one, and merging their evidence would average away the
 * thing being measured.
 */
export const LTX25_I2V_BRIDGE_CANDIDATE_RECIPE = Object.freeze({
  identity: Object.freeze({
    id: "ltx25-i2v-bridge-reference",
    version: "1",
    workflowPackageRevisionId:
      `ltx25-i2v-bridge@sha256:${LTX25_I2V_BRIDGE_SOURCE_SHA256}`,
  }),
  qualification: Object.freeze({
    kind: "candidate" as const,
    scope: "ltx-2.5-i2v-bridge-candidate",
  }),
});

/*
 * The audio-to-video lane's Recipe. Its own evidence epoch, for the reason the
 * two-stage and bridge comments give: a take generated AGAINST a fixed piece of
 * music is not a data point about a take that invented its own audio, and
 * merging their evidence would average away the thing being measured.
 */
export const LTX25_A2V_CANDIDATE_RECIPE = Object.freeze({
  identity: Object.freeze({
    id: "ltx25-a2v-reference",
    version: "1",
    workflowPackageRevisionId:
      `ltx25-a2v@sha256:${LTX25_A2V_SOURCE_SHA256}`,
  }),
  qualification: Object.freeze({
    kind: "candidate" as const,
    scope: "ltx-2.5-a2v-candidate",
  }),
});

export const LTX25_I2V_TWO_STAGE_BF16_CANDIDATE_RECIPE = Object.freeze({
  identity: Object.freeze({
    id: "ltx25-i2v-two-stage-bf16-reference",
    version: "1",
    workflowPackageRevisionId:
      `ltx25-i2v-two-stage-bf16@sha256:${LTX25_I2V_TWO_STAGE_BF16_SOURCE_SHA256}`,
  }),
  qualification: Object.freeze({
    kind: "candidate" as const,
    scope: "ltx-2.5-i2v-two-stage-bf16-candidate",
  }),
});

export const LTX25_I2V_TWO_STAGE_TEMPORAL_CANDIDATE_RECIPE = Object.freeze({
  identity: Object.freeze({
    id: "ltx25-i2v-two-stage-temporal-reference",
    version: "1",
    workflowPackageRevisionId:
      `ltx25-i2v-two-stage-temporal@sha256:${LTX25_I2V_TWO_STAGE_TEMPORAL_SOURCE_SHA256}`,
  }),
  qualification: Object.freeze({
    kind: "candidate" as const,
    scope: "ltx-2.5-i2v-two-stage-temporal-candidate",
  }),
});

/**
 * Multi-subject reference identity, as its own Recipe.
 *
 * Its own scope for the same reason as the others, and more sharply: this lane
 * loads a THIRD-PARTY adapter and conditions on two extra images that live in
 * the latent for the whole take. A take from it is not evidence about any lane
 * that conditions frame 0 alone, and sharing a scope string is exactly how that
 * distinction would quietly disappear.
 */
export const LTX25_MSR_CANDIDATE_RECIPE = Object.freeze({
  identity: Object.freeze({
    id: "ltx25-msr-i2v-reference",
    version: "1",
    workflowPackageRevisionId: `ltx25-msr-i2v@sha256:${LTX25_MSR_SOURCE_SHA256}`,
  }),
  qualification: Object.freeze({
    kind: "candidate" as const,
    scope: "ltx-2.5-msr-multi-subject-candidate",
  }),
});

/** The same mechanism in the vendor two-stage topology; its own scope, because a
 * two-stage take loads a sixth model and samples a different ladder. */
export const LTX25_MSR_TWO_STAGE_CANDIDATE_RECIPE = Object.freeze({
  identity: Object.freeze({
    id: "ltx25-msr-two-stage-reference",
    version: "1",
    workflowPackageRevisionId:
      `ltx25-msr-two-stage@sha256:${LTX25_MSR_TWO_STAGE_SOURCE_SHA256}`,
  }),
  qualification: Object.freeze({
    kind: "candidate" as const,
    scope: "ltx-2.5-msr-two-stage-candidate",
  }),
});

export const LTX25_INGREDIENTS_REFERENCE_ONLY_CANDIDATE_RECIPE = Object.freeze({
  identity: Object.freeze({
    id: "ltx25-ingredients-reference-only",
    version: "1",
    workflowPackageRevisionId: LTX25_INGREDIENTS_REFERENCE_ONLY_PACKAGE_REVISION,
  }),
  qualification: Object.freeze({
    kind: "candidate" as const,
    scope: "ltx-2.5-ingredients-reference-only-candidate",
  }),
});

/**
 * The Spark master-encode revisions' Recipes, one per revision. Built from the
 * revision registry so each carries its OWN raw SHA and its OWN scope: a CRF-12
 * take's bytes are not a CRF-23 take's, and the probe that compares the two is
 * exactly the comparison a shared scope would quietly merge.
 */
function masterEncodeRecipe(packageId: LtxMasterEncodeRevisionId) {
  const revision = ltx25MasterEncodeRevisionFor(packageId);
  return Object.freeze({
    identity: Object.freeze({
      id: revision.recipeId,
      version: "1",
      workflowPackageRevisionId: `${revision.packageId}@sha256:${revision.sourceSha256}`,
    }),
    qualification: Object.freeze({
      kind: "candidate" as const,
      scope: revision.evidenceEpoch,
    }),
  });
}

const CANDIDATE_RECIPES = {
  "ltx25-i2v": LTX25_I2V_CANDIDATE_RECIPE,
  "ltx25-ingredients": LTX25_INGREDIENTS_CANDIDATE_RECIPE,
  "ltx25-ingredients-reference-only": LTX25_INGREDIENTS_REFERENCE_ONLY_CANDIDATE_RECIPE,
  "ltx25-i2v-two-stage": LTX25_I2V_TWO_STAGE_CANDIDATE_RECIPE,
  "ltx25-i2v-two-stage-bf16": LTX25_I2V_TWO_STAGE_BF16_CANDIDATE_RECIPE,
  "ltx25-i2v-cinemagraph": LTX25_I2V_CINEMAGRAPH_CANDIDATE_RECIPE,
  "ltx25-i2v-speed": LTX25_I2V_SPEED_CANDIDATE_RECIPE,
  "ltx25-i2v-two-stage-adapter": LTX25_I2V_TWO_STAGE_ADAPTER_CANDIDATE_RECIPE,
  "ltx25-i2v-bridge": LTX25_I2V_BRIDGE_CANDIDATE_RECIPE,
  "ltx25-a2v": LTX25_A2V_CANDIDATE_RECIPE,
  "ltx25-msr-i2v": LTX25_MSR_CANDIDATE_RECIPE,
  "ltx25-msr-two-stage": LTX25_MSR_TWO_STAGE_CANDIDATE_RECIPE,
  "ltx25-i2v-two-stage-temporal": LTX25_I2V_TWO_STAGE_TEMPORAL_CANDIDATE_RECIPE,
  "ltx25-i2v-two-stage-crf12": masterEncodeRecipe("ltx25-i2v-two-stage-crf12"),
  "ltx25-i2v-bridge-crf12": masterEncodeRecipe("ltx25-i2v-bridge-crf12"),
  "ltx25-i2v-speed-crf12": masterEncodeRecipe("ltx25-i2v-speed-crf12"),
  "ltx25-a2v-crf12": masterEncodeRecipe("ltx25-a2v-crf12"),
  "ltx25-i2v-cinemagraph-crf12": masterEncodeRecipe("ltx25-i2v-cinemagraph-crf12"),
  "ltx25-i2v-two-stage-temporal-crf12": masterEncodeRecipe("ltx25-i2v-two-stage-temporal-crf12"),
  "ltx25-i2v-two-stage-adapter-crf12": masterEncodeRecipe("ltx25-i2v-two-stage-adapter-crf12"),
} as const;

export type LtxRecipePackageId = keyof typeof CANDIDATE_RECIPES;

export function ltxCandidateRecipe(packageId: string) {
  const recipe = CANDIDATE_RECIPES[packageId as LtxRecipePackageId];
  if (!recipe) throw new Error(`No LTX candidate Recipe registered for "${packageId}".`);
  return recipe;
}

const SHA256 = /^[a-f0-9]{64}$/;
const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MACHINE_ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

export interface RecipeIdentity {
  readonly id: string;
  readonly version: string;
  readonly workflowPackageRevisionId: string;
}

export interface CandidateRecipeQualification {
  readonly kind: "candidate";
  readonly scope: string;
}

export interface WorkflowPackageIdentity {
  readonly artifactId: string;
  readonly revisionId: string;
}

export interface LtxReferenceBindings {
  /**
   * EXACTLY what the producer typed. `promptAuthorship.currentPromptSha256`
   * hashes this and nothing else — authorship means what the human wrote, and a
   * receipt in which the producer's own text appears nowhere would not be
   * evidence of authorship at all.
   */
  readonly prompt: string;
  /**
   * The text the graph actually receives, when the lane composes one.
   *
   * A reference-sheet package submits the adapter's documented two-part prompt,
   * assembled from the Shot's cast and location around the authored action. Both
   * are recorded because they answer different questions: `prompt` is what was
   * authored, `composedPrompt` is what was rendered. Absent means they are the
   * same string.
   */
  readonly composedPrompt?: string;
  readonly referenceImage: string;
  readonly seed: number;
  readonly outputPrefix: string;
}

export interface FrozenReferenceImageEvidence {
  readonly role: "frozen-reference-image";
  readonly locator: string;
  readonly sha256: string;
  readonly byteLength: number;
}

export interface LtxReferenceRunMetadata {
  readonly runId: string;
  readonly recordedAt: string;
  readonly projectId: string;
  readonly shotId: string;
}

/**
 * THE TRAINED ADAPTER A RUN LOADS (2026-11-20, #181 Phase 9), on the shot lane that binds one
 * (`ltxPackageBindsAdapter`): which registered bytes, at what strength, and the subject and trigger the registry held
 * for them when the Run was admitted. Frozen here because the registry is mutable (an adapter is retired, revoked, or
 * another is finalized), and the compile, the receipt and the drift check must all read the adapter this Run was
 * admitted with. `loraName` is exactly what the `adapter` slot binds, `cockpit/<sha256>.safetensors`.
 */
export interface LtxReferenceAdapterEvidence {
  readonly role: typeof LTX25_SHOT_ADAPTER_ROLE;
  readonly sha256: string;
  readonly byteLength: number;
  readonly loraName: string;
  readonly strength: number;
  readonly subject: string;
  readonly trigger: string;
  /** Only an `available` adapter is admitted on the shot lane (`filmShotAdapterLane`). */
  readonly state: "available";
  readonly engineFamily: typeof LTX25_SHOT_ADAPTER_ENGINE_FAMILY;
}

/** Exact queue inputs. Prompt authorship deliberately lives beside, not inside, this object. */
export interface LtxReferenceCurrentInputs {
  readonly workflowPackage: WorkflowPackageIdentity;
  readonly bindings: LtxReferenceBindings;
  readonly frozenReferenceImage: FrozenReferenceImageEvidence;
  readonly run: LtxReferenceRunMetadata;
  /** Absent on historical Runs; when present, both MSR slots have byte authority. */
  readonly msrInputs?: LtxMsrInputsV1;
  /** Present exactly when the package binds a trained adapter; absent on every other Run, so their evidence is unchanged. */
  readonly adapter?: LtxReferenceAdapterEvidence;
}

export interface LtxReferenceRunFacts {
  readonly recipeIdentity: RecipeIdentity;
  readonly recipeQualification: CandidateRecipeQualification;
  readonly promptAuthorship: PromptAuthorshipReceiptEvidence;
  readonly currentInputs: LtxReferenceCurrentInputs;
}

export const LTX_REFERENCE_CAUSAL_FACTORS = Object.freeze([
  "recipe",
  "prompt",
  "reference-image",
  "seed",
] as const);

export type LtxReferenceCausalFactor =
  (typeof LTX_REFERENCE_CAUSAL_FACTORS)[number];

export type LtxReferenceExperimentFactor =
  | LtxReferenceCausalFactor
  | "none";

export const LTX_REFERENCE_QUALIFICATION_CONTEXT_CONTRACT =
  "ltx-reference-qualification-arm" as const;
export const LTX_REFERENCE_QUALIFICATION_CONTEXT_VERSION = 1 as const;

export type LtxReferenceExperimentRole =
  | "baseline-control"
  | "replication-control"
  | "candidate"
  | "negative-control";

export interface LtxReferenceQualificationContext {
  readonly contract: typeof LTX_REFERENCE_QUALIFICATION_CONTEXT_CONTRACT;
  readonly version: typeof LTX_REFERENCE_QUALIFICATION_CONTEXT_VERSION;
  readonly experimentId: string;
  readonly protocolId: string;
  readonly planSha256: string;
  readonly modelDependencyManifestSha256: string;
  readonly gateId: string;
  readonly fixtureSha256: string;
  readonly armId: string;
  readonly armSha256: string;
}

export interface LtxReferenceChaosDiscipline {
  readonly kind: "chaos";
  readonly uncontrolledFactors: readonly LtxReferenceCausalFactor[];
  readonly causalClaim: false;
  readonly promotionClaim: false;
}

export interface LtxReferenceExperimentBaseline {
  readonly name: string;
  readonly receipt: {
    readonly runId: string;
    /** Verified GenerationReceiptEvent.eventId for the baseline intent. */
    readonly eventId: string;
  };
  readonly facts: LtxReferenceRunFacts;
}

export interface LtxReferenceExperimentDiscipline {
  readonly kind: "experiment";
  readonly candidateRunId: string;
  /** Null only for a versioned root baseline-control arm. */
  readonly baseline: LtxReferenceExperimentBaseline | null;
  readonly hypothesis: string;
  /** `none` is reserved for an exact fixed-seed replication control. */
  readonly controlledFactor: LtxReferenceExperimentFactor;
  readonly fixedSeed: number | null;
  readonly expectedObservation: string;
  readonly normalizedCausalDiff:
    | readonly []
    | readonly [LtxReferenceCausalFactor];
  /** Absent only on legacy Experiment receipts created before qualification roles. */
  readonly roleContractVersion?: typeof LTX_REFERENCE_QUALIFICATION_CONTEXT_VERSION;
  readonly role?: LtxReferenceExperimentRole;
  readonly qualification?: LtxReferenceQualificationContext;
}

export type LtxReferenceRunDiscipline =
  | LtxReferenceChaosDiscipline
  | LtxReferenceExperimentDiscipline;

/**
 * Receipt-complete current-Run facts plus a separate Run Discipline. The only
 * accepted qualification is the current pinned Candidate; this contract has no
 * structural representation for Proven, Unqualified, or Production.
 */
export interface LtxReferenceQueueIntentEvidence extends LtxReferenceRunFacts {
  readonly contract: typeof LTX_REFERENCE_QUEUE_INTENT_CONTRACT;
  readonly contractVersion: typeof LTX_REFERENCE_QUEUE_INTENT_CONTRACT_VERSION;
  readonly runDiscipline: LtxReferenceRunDiscipline;
}

/** Inputs are assembled only from the server's admitted Shot/job/artifact facts. */
export interface ServerOwnedLtxReferenceCurrentRun {
  /**
   * Which LTX package this Run is admitted against. MUST match what the compile
   * side resolves, or the preparation check rejects the Run as conflicting with
   * admitted intent. Optional for pre-2.5 callers, defaulting to the 2.3 lane.
   */
  readonly workflowPackageId?: string;
  readonly runId: string;
  readonly recordedAt: string;
  readonly projectId: string;
  readonly shotId: string;
  readonly prompt: string;
  /** Set only by a lane that composes its own prompt; see `LtxReferenceBindings`. */
  readonly composedPrompt?: string | null;
  readonly referenceImage: string;
  readonly seed: number;
  readonly outputPrefix: string;
  readonly frozenReferenceSha256: string;
  readonly frozenReferenceByteLength: number;
  readonly promptAuthorship: PromptAuthorshipReceiptEvidence;
  readonly msrInputs?: LtxMsrInputsV1;
  /** The trained adapter, for a package that binds one; required there and refused everywhere else. */
  readonly adapter?: LtxReferenceAdapterEvidence;
}

/**
 * The caller must have obtained `evidence` from an already-verified Generation
 * Receipt event and must supply that event's content hash. This module checks
 * every cross-link but intentionally does not pretend to resolve the ledger.
 */
export interface ReceiptAuthoritativeLtxReferenceBaseline {
  readonly name: string;
  readonly receiptRunId: string;
  readonly receiptEventId: string;
  readonly evidence: LtxReferenceQueueIntentEvidence;
}

export interface DurableLtxReferenceIntentContext {
  readonly expectedCurrentRunId: string;
}

export class LtxReferenceQueueIntentContractError extends Error {
  readonly code = "LTX_REFERENCE_QUEUE_INTENT_INVALID";

  constructor(message: string) {
    super(message);
    this.name = "LtxReferenceQueueIntentContractError";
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

function nonemptyText(value: unknown, maxLength = 2_000): value is string {
  return typeof value === "string"
    && value.length > 0
    && value.length <= maxLength
    && value.trim().length > 0
    && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value);
}

function canonicalTimestamp(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0) return false;
  const millis = Date.parse(value);
  return Number.isFinite(millis) && new Date(millis).toISOString() === value;
}

function safeRelativeLocator(value: unknown): value is string {
  return typeof value === "string"
    && value.length > 0
    && value.length <= 1_024
    && value === value.trim()
    && !/[\u0000-\u001f\u007f]/.test(value)
    && !value.includes("\\")
    && !hasTraversal(value)
    && value.split("/").every((segment) => segment.length > 0 && segment !== ".");
}

function safeOutputPrefix(value: unknown): value is string {
  return safeRelativeLocator(value);
}

function sha256Text(value: string): string {
  return createHash("sha256").update(value).digest("hex");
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

function jsonEqual(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left)
      && Array.isArray(right)
      && left.length === right.length
      && left.every((entry, index) => jsonEqual(entry, right[index]));
  }
  if (
    left === null
    || right === null
    || typeof left !== "object"
    || typeof right !== "object"
  ) return false;
  const leftRecord = left as Record<string, unknown>;
  const rightRecord = right as Record<string, unknown>;
  const leftKeys = Object.keys(leftRecord).sort();
  const rightKeys = Object.keys(rightRecord).sort();
  return leftKeys.length === rightKeys.length
    && leftKeys.every((key, index) =>
      key === rightKeys[index] && jsonEqual(leftRecord[key], rightRecord[key]));
}

function parseRecipeIdentity(value: unknown): RecipeIdentity | null {
  const candidate = record(value);
  if (
    !candidate
    || !hasExactKeys(candidate, ["id", "version", "workflowPackageRevisionId"])
    || typeof candidate.id !== "string"
    || !MACHINE_ID.test(candidate.id)
    || !nonemptyText(candidate.version, 64)
    || typeof candidate.workflowPackageRevisionId !== "string"
    || !/^([a-z][a-z0-9]*(?:-[a-z0-9]+)*)@sha256:[a-f0-9]{64}$/
      .test(candidate.workflowPackageRevisionId)
  ) return null;
  return {
    id: candidate.id,
    version: candidate.version,
    workflowPackageRevisionId: candidate.workflowPackageRevisionId,
  };
}

function parseCandidateQualification(value: unknown): CandidateRecipeQualification | null {
  const candidate = record(value);
  if (
    !candidate
    || !hasExactKeys(candidate, ["kind", "scope"])
    || candidate.kind !== "candidate"
    || !nonemptyText(candidate.scope, 200)
  ) return null;
  return { kind: "candidate", scope: candidate.scope };
}

function parseWorkflowPackage(
  value: unknown,
  recipe: RecipeIdentity,
): WorkflowPackageIdentity | null {
  const candidate = record(value);
  if (
    !candidate
    || !hasExactKeys(candidate, ["artifactId", "revisionId"])
    || typeof candidate.artifactId !== "string"
    || !MACHINE_ID.test(candidate.artifactId)
    || candidate.revisionId !== recipe.workflowPackageRevisionId
    || !candidate.revisionId.startsWith(`${candidate.artifactId}@sha256:`)
  ) return null;
  return {
    artifactId: candidate.artifactId,
    revisionId: candidate.revisionId,
  };
}

const BINDING_KEYS = ["prompt", "referenceImage", "seed", "outputPrefix"] as const;

function parseBindings(value: unknown): LtxReferenceBindings | null {
  const candidate = record(value);
  if (
    !candidate
    // Enumerated rather than loosened to a subset test, for the same reason the
    // durable snapshot enumerates its optional keys: an unrecognised key means a
    // writer this parser does not understand, and admitting it would let
    // unreviewed state into a Run.
    || !(
      hasExactKeys(candidate, BINDING_KEYS)
      || hasExactKeys(candidate, [...BINDING_KEYS, "composedPrompt"])
    )
    || validatePromptText(candidate.prompt, "executable") !== null
    || (candidate.composedPrompt !== undefined
      && validatePromptText(candidate.composedPrompt, "executable") !== null)
    || !safeRelativeLocator(candidate.referenceImage)
    || !Number.isInteger(candidate.seed)
    || (candidate.seed as number) < 0
    || (candidate.seed as number) > MAX_SEED
    || !safeOutputPrefix(candidate.outputPrefix)
  ) return null;
  return {
    prompt: candidate.prompt as string,
    ...(typeof candidate.composedPrompt === "string"
      ? { composedPrompt: candidate.composedPrompt }
      : {}),
    referenceImage: candidate.referenceImage,
    seed: candidate.seed as number,
    outputPrefix: candidate.outputPrefix,
  };
}

function parseFrozenReference(
  value: unknown,
  binding: string,
): FrozenReferenceImageEvidence | null {
  const candidate = record(value);
  if (
    !candidate
    || !hasExactKeys(candidate, ["role", "locator", "sha256", "byteLength"])
    || candidate.role !== "frozen-reference-image"
    || candidate.locator !== binding
    || !safeRelativeLocator(candidate.locator)
    || typeof candidate.sha256 !== "string"
    || !SHA256.test(candidate.sha256)
    || !Number.isSafeInteger(candidate.byteLength)
    || (candidate.byteLength as number) <= 0
  ) return null;
  return {
    role: "frozen-reference-image",
    locator: candidate.locator,
    sha256: candidate.sha256,
    byteLength: candidate.byteLength as number,
  };
}

function parseRunMetadata(value: unknown): LtxReferenceRunMetadata | null {
  const candidate = record(value);
  if (
    !candidate
    || !hasExactKeys(candidate, ["runId", "recordedAt", "projectId", "shotId"])
    || typeof candidate.runId !== "string"
    || !UUID_V4.test(candidate.runId)
    || !canonicalTimestamp(candidate.recordedAt)
    || !nonemptyText(candidate.projectId, 200)
    || !nonemptyText(candidate.shotId, 200)
  ) return null;
  return {
    runId: candidate.runId,
    recordedAt: candidate.recordedAt,
    projectId: candidate.projectId,
    shotId: candidate.shotId,
  };
}

/**
 * The adapter evidence, read strictly: every field, and nothing else; its `loraName` is its own SHA-256's locator; a
 * trigger the registry would accept. Null when any part is not.
 */
function parseAdapterEvidence(value: unknown): LtxReferenceAdapterEvidence | null {
  const candidate = record(value);
  if (
    !candidate
    || !hasExactKeys(candidate, ["role", "sha256", "byteLength", "loraName", "strength", "subject", "trigger", "state", "engineFamily"])
    || candidate.role !== LTX25_SHOT_ADAPTER_ROLE
    || typeof candidate.sha256 !== "string"
    || !SHA256.test(candidate.sha256)
    || !Number.isSafeInteger(candidate.byteLength)
    || (candidate.byteLength as number) <= 0
    || candidate.loraName !== adapterLoraName(candidate.sha256)
    || typeof candidate.strength !== "number"
    || !Number.isFinite(candidate.strength)
    || candidate.strength <= 0
    || candidate.strength > 2
    || !nonemptyText(candidate.subject, 80)
    || typeof candidate.trigger !== "string"
    || adapterTriggerProblem(candidate.trigger) !== null
    || candidate.state !== "available"
    || candidate.engineFamily !== LTX25_SHOT_ADAPTER_ENGINE_FAMILY
  ) return null;
  return {
    role: LTX25_SHOT_ADAPTER_ROLE,
    sha256: candidate.sha256,
    byteLength: candidate.byteLength as number,
    loraName: candidate.loraName,
    strength: candidate.strength,
    subject: candidate.subject as string,
    trigger: candidate.trigger,
    state: "available",
    engineFamily: LTX25_SHOT_ADAPTER_ENGINE_FAMILY,
  };
}

function parseRunFacts(value: unknown, pinCurrentRecipe: boolean): LtxReferenceRunFacts | null {
  const candidate = record(value);
  if (
    !candidate
    || !hasExactKeys(candidate, [
      "recipeIdentity",
      "recipeQualification",
      "promptAuthorship",
      "currentInputs",
    ])
  ) return null;
  const recipeIdentity = parseRecipeIdentity(candidate.recipeIdentity);
  const recipeQualification = parseCandidateQualification(candidate.recipeQualification);
  const promptAuthorship = parsePromptAuthorshipEvidence(candidate.promptAuthorship);
  const inputsValue = record(candidate.currentInputs);
  if (
    !recipeIdentity
    || !recipeQualification
    || !promptAuthorship
    || !inputsValue
    || !hasExactKeys(inputsValue, [
      "workflowPackage",
      "bindings",
      "frozenReferenceImage",
      "run",
      ...(Object.hasOwn(inputsValue, "msrInputs") ? ["msrInputs"] : []),
      ...(Object.hasOwn(inputsValue, "adapter") ? ["adapter"] : []),
    ])
  ) return null;
  if (
    pinCurrentRecipe
    && !Object.values(CANDIDATE_RECIPES).some((recipe) =>
      jsonEqual(recipeIdentity, recipe.identity)
      && jsonEqual(recipeQualification, recipe.qualification))
  ) return null;
  const workflowPackage = parseWorkflowPackage(
    inputsValue.workflowPackage,
    recipeIdentity,
  );
  const bindings = parseBindings(inputsValue.bindings);
  const run = parseRunMetadata(inputsValue.run);
  if (!workflowPackage || !bindings || !run) return null;
  if (workflowPackage.revisionId === LTX25_INGREDIENTS_REFERENCE_ONLY_PACKAGE_REVISION
    && bindings.composedPrompt !== undefined) return null;
  const hasMsrInputs = Object.hasOwn(inputsValue, "msrInputs");
  const msrInputs = hasMsrInputs ? parseLtxMsrInputs(inputsValue.msrInputs, run.runId) : null;
  if (hasMsrInputs && (!msrInputs || !ltxPackageUsesMsrReferences(workflowPackage.artifactId as LtxPackageId))) return null;
  /*
   * THE ADAPTER, exactly where the package binds one (2026-11-20): required on the shot adapter lane, refused on every
   * other, and the words the graph receives must carry its trigger as a word of their own. A Run admitted on the
   * adapter lane without an adapter would compile against the template's unbound name; one carrying an adapter on
   * another lane would claim a LoRA no node loads; and words without the trigger load an adapter taught to answer a
   * word it never hears (`adapterTriggerRefusal`). The composer puts the trigger in the words; nothing here adds it.
   */
  const hasAdapter = Object.hasOwn(inputsValue, "adapter");
  if (hasAdapter !== ltxPackageBindsAdapter(workflowPackage.artifactId)) return null;
  const adapter = hasAdapter ? parseAdapterEvidence(inputsValue.adapter) : null;
  if (hasAdapter && (!adapter || !promptCarriesTrigger(bindings.composedPrompt ?? bindings.prompt, adapter.trigger))) return null;
  const frozenReferenceImage = parseFrozenReference(
    inputsValue.frozenReferenceImage,
    bindings.referenceImage,
  );
  if (
    !frozenReferenceImage
    || promptAuthorship.projectId !== run.projectId
    || promptAuthorship.shotId !== run.shotId
    || promptAuthorship.currentPromptSha256 !== sha256Text(bindings.prompt)
  ) return null;
  return deepFreeze({
    recipeIdentity,
    recipeQualification,
    promptAuthorship,
    currentInputs: {
      workflowPackage,
      bindings,
      frozenReferenceImage,
      run,
      ...(msrInputs ? { msrInputs } : {}),
      ...(adapter ? { adapter } : {}),
    },
  });
}

function promptCausalSignature(facts: LtxReferenceRunFacts): unknown {
  const authorship = facts.promptAuthorship;
  if (authorship.kind === "exact") {
    return {
      kind: "exact",
      currentPromptSha256: authorship.currentPromptSha256,
    };
  }
  return {
    kind: "guided",
    currentPromptSha256: authorship.currentPromptSha256,
    profileId: authorship.candidate.profileId,
    compilerId: authorship.candidate.compilerId,
  };
}

function normalizedCausalDiff(
  baseline: LtxReferenceRunFacts,
  candidate: LtxReferenceRunFacts,
): LtxReferenceCausalFactor[] {
  const changed = new Set<LtxReferenceCausalFactor>();
  if (!jsonEqual(
    {
      recipeIdentity: baseline.recipeIdentity,
      workflowPackage: baseline.currentInputs.workflowPackage,
      /* The adapter's bytes and strength are weights the graph loads: part of the Recipe, not of the prompt. */
      adapter: adapterCausalSignature(baseline.currentInputs.adapter),
    },
    {
      recipeIdentity: candidate.recipeIdentity,
      workflowPackage: candidate.currentInputs.workflowPackage,
      adapter: adapterCausalSignature(candidate.currentInputs.adapter),
    },
  )) changed.add("recipe");
  if (
    baseline.currentInputs.bindings.prompt !== candidate.currentInputs.bindings.prompt
    // The SUBMITTED text is a causal factor even when the authored text is
    // identical: on a sheet lane the cast and location descriptions are part of
    // the prompt, so re-casting a Shot changes what the model reads without
    // touching a character the producer typed.
    || baseline.currentInputs.bindings.composedPrompt
      !== candidate.currentInputs.bindings.composedPrompt
    || !jsonEqual(promptCausalSignature(baseline), promptCausalSignature(candidate))
  ) changed.add("prompt");
  if (!jsonEqual(
    {
      sha256: baseline.currentInputs.frozenReferenceImage.sha256,
      byteLength: baseline.currentInputs.frozenReferenceImage.byteLength,
      msrSubjects: msrCausalSignature(baseline.currentInputs.msrInputs),
    },
    {
      sha256: candidate.currentInputs.frozenReferenceImage.sha256,
      byteLength: candidate.currentInputs.frozenReferenceImage.byteLength,
      msrSubjects: msrCausalSignature(candidate.currentInputs.msrInputs),
    },
  )) changed.add("reference-image");
  if (baseline.currentInputs.bindings.seed !== candidate.currentInputs.bindings.seed) {
    changed.add("seed");
  }
  return LTX_REFERENCE_CAUSAL_FACTORS.filter((factor) => changed.has(factor));
}

/** Which adapter bytes at what strength; null for a Run without one (so every historical Run compares as before). */
function adapterCausalSignature(adapter: LtxReferenceAdapterEvidence | undefined): unknown {
  return adapter ? { sha256: adapter.sha256, strength: adapter.strength } : null;
}

/** Run-local paths are metadata; ordered subject identity and bytes affect the image. */
function msrCausalSignature(inputs: LtxMsrInputsV1 | undefined): unknown {
  return inputs?.subjects.map(({ slot, characterId, identity }) => ({ slot, characterId, identity }));
}

function parseFactor(value: unknown): LtxReferenceCausalFactor | null {
  return typeof value === "string"
    && (LTX_REFERENCE_CAUSAL_FACTORS as readonly string[]).includes(value)
    ? (value as LtxReferenceCausalFactor)
    : null;
}

function parseExperimentRole(value: unknown): LtxReferenceExperimentRole | null {
  return value === "baseline-control"
    || value === "replication-control"
    || value === "candidate"
    || value === "negative-control"
    ? value
    : null;
}

function parseQualificationContext(
  value: unknown,
): LtxReferenceQualificationContext | null {
  const candidate = record(value);
  if (
    !candidate
    || !hasExactKeys(candidate, [
      "contract",
      "version",
      "experimentId",
      "protocolId",
      "planSha256",
      "modelDependencyManifestSha256",
      "gateId",
      "fixtureSha256",
      "armId",
      "armSha256",
    ])
    || candidate.contract !== LTX_REFERENCE_QUALIFICATION_CONTEXT_CONTRACT
    || candidate.version !== LTX_REFERENCE_QUALIFICATION_CONTEXT_VERSION
    || typeof candidate.experimentId !== "string"
    || !UUID_V4.test(candidate.experimentId)
    || !nonemptyText(candidate.protocolId, 200)
    || typeof candidate.planSha256 !== "string"
    || !SHA256.test(candidate.planSha256)
    || typeof candidate.modelDependencyManifestSha256 !== "string"
    || !SHA256.test(candidate.modelDependencyManifestSha256)
    || !nonemptyText(candidate.gateId, 200)
    || typeof candidate.fixtureSha256 !== "string"
    || !SHA256.test(candidate.fixtureSha256)
    || !nonemptyText(candidate.armId, 200)
    || typeof candidate.armSha256 !== "string"
    || !SHA256.test(candidate.armSha256)
  ) return null;
  return {
    contract: LTX_REFERENCE_QUALIFICATION_CONTEXT_CONTRACT,
    version: LTX_REFERENCE_QUALIFICATION_CONTEXT_VERSION,
    experimentId: candidate.experimentId,
    protocolId: candidate.protocolId,
    planSha256: candidate.planSha256,
    modelDependencyManifestSha256: candidate.modelDependencyManifestSha256,
    gateId: candidate.gateId,
    fixtureSha256: candidate.fixtureSha256,
    armId: candidate.armId,
    armSha256: candidate.armSha256,
  };
}

function parseChaos(value: unknown): LtxReferenceChaosDiscipline | null {
  const candidate = record(value);
  if (
    !candidate
    || !hasExactKeys(candidate, [
      "kind",
      "uncontrolledFactors",
      "causalClaim",
      "promotionClaim",
    ])
    || candidate.kind !== "chaos"
    || !Array.isArray(candidate.uncontrolledFactors)
    || candidate.causalClaim !== false
    || candidate.promotionClaim !== false
  ) return null;
  const factors = candidate.uncontrolledFactors.map(parseFactor);
  if (
    factors.some((factor) => factor === null)
    || factors.length < 2
    || new Set(factors).size !== factors.length
  ) return null;
  const requested = new Set(factors as LtxReferenceCausalFactor[]);
  return {
    kind: "chaos",
    uncontrolledFactors: LTX_REFERENCE_CAUSAL_FACTORS.filter((factor) =>
      requested.has(factor)),
    causalClaim: false,
    promotionClaim: false,
  };
}

function authoritativeBaseline(
  value: ReceiptAuthoritativeLtxReferenceBaseline | undefined,
): LtxReferenceExperimentBaseline | null {
  if (
    !value
    || !nonemptyText(value.name, 500)
    || !UUID_V4.test(value.receiptRunId)
    || !SHA256.test(value.receiptEventId)
  ) return null;
  const facts = parseRunFacts({
    recipeIdentity: value.evidence.recipeIdentity,
    recipeQualification: value.evidence.recipeQualification,
    promptAuthorship: value.evidence.promptAuthorship,
    currentInputs: value.evidence.currentInputs,
  }, false);
  if (!facts || facts.currentInputs.run.runId !== value.receiptRunId) return null;
  return deepFreeze({
    name: value.name,
    receipt: {
      runId: value.receiptRunId,
      eventId: value.receiptEventId,
    },
    facts,
  });
}

function parsePersistedExperimentBaseline(
  value: unknown,
): LtxReferenceExperimentBaseline | null {
  const candidate = record(value);
  if (
    !candidate
    || !hasExactKeys(candidate, ["name", "receipt", "facts"])
    || !nonemptyText(candidate.name, 500)
  ) return null;
  const receipt = record(candidate.receipt);
  const facts = parseRunFacts(candidate.facts, false);
  if (
    !receipt
    || !hasExactKeys(receipt, ["runId", "eventId"])
    || typeof receipt.runId !== "string"
    || !UUID_V4.test(receipt.runId)
    || typeof receipt.eventId !== "string"
    || !SHA256.test(receipt.eventId)
    || !facts
    || facts.currentInputs.run.runId !== receipt.runId
  ) return null;
  return deepFreeze({
    name: candidate.name,
    receipt: {
      runId: receipt.runId,
      eventId: receipt.eventId,
    },
    facts,
  });
}

function parseExperiment(
  value: unknown,
  currentFacts: LtxReferenceRunFacts,
): LtxReferenceExperimentDiscipline | null {
  const candidate = record(value);
  const legacyKeys = [
    "kind",
    "candidateRunId",
    "baseline",
    "hypothesis",
    "controlledFactor",
    "fixedSeed",
    "expectedObservation",
    "normalizedCausalDiff",
  ] as const;
  const roleKeys = [
    ...legacyKeys,
    "roleContractVersion",
    "role",
    "qualification",
  ] as const;
  const legacy = candidate ? hasExactKeys(candidate, legacyKeys) : false;
  const roleBound = candidate ? hasExactKeys(candidate, roleKeys) : false;
  if (
    !candidate
    || (!legacy && !roleBound)
    || candidate.kind !== "experiment"
    || candidate.candidateRunId !== currentFacts.currentInputs.run.runId
    || !nonemptyText(candidate.hypothesis)
    || !nonemptyText(candidate.expectedObservation)
  ) return null;
  const controlledFactor: LtxReferenceExperimentFactor | null =
    candidate.controlledFactor === "none"
      ? "none"
      : parseFactor(candidate.controlledFactor);
  const role = roleBound ? parseExperimentRole(candidate.role) : null;
  const qualification = roleBound
    ? parseQualificationContext(candidate.qualification)
    : null;
  if (
    !controlledFactor
    || (roleBound && (
      candidate.roleContractVersion !== LTX_REFERENCE_QUALIFICATION_CONTEXT_VERSION
      || !role
      || !qualification
    ))
  ) return null;
  const baseline = candidate.baseline === null
    ? null
    : parsePersistedExperimentBaseline(candidate.baseline);
  if (
    (legacy && !baseline)
    || (roleBound && role === "baseline-control" && baseline !== null)
    || (roleBound && role !== "baseline-control" && baseline === null)
    || (baseline && baseline.receipt.runId === candidate.candidateRunId)
  ) return null;

  const computedDiff = baseline
    ? normalizedCausalDiff(baseline.facts, currentFacts)
    : [];
  const expectedDiff: readonly LtxReferenceCausalFactor[] =
    controlledFactor === "none" ? [] : [controlledFactor];
  if (
    computedDiff.length !== expectedDiff.length
    || computedDiff.some((factor, index) => factor !== expectedDiff[index])
    || !Array.isArray(candidate.normalizedCausalDiff)
    || candidate.normalizedCausalDiff.length !== expectedDiff.length
    || candidate.normalizedCausalDiff.some(
      (factor, index) => factor !== expectedDiff[index],
    )
    || (role === "baseline-control" && controlledFactor !== "none")
    || (role === "replication-control" && controlledFactor !== "none")
    || ((role === "candidate" || role === "negative-control")
      && controlledFactor === "none")
  ) return null;

  let fixedSeed: number | null;
  if (controlledFactor === "seed") {
    if (candidate.fixedSeed !== null) return null;
    fixedSeed = null;
  } else {
    if (
      !Number.isInteger(candidate.fixedSeed)
      || (candidate.fixedSeed as number) < 0
      || (candidate.fixedSeed as number) > MAX_SEED
      || (baseline && baseline.facts.currentInputs.bindings.seed !== candidate.fixedSeed)
      || currentFacts.currentInputs.bindings.seed !== candidate.fixedSeed
    ) return null;
    fixedSeed = candidate.fixedSeed as number;
  }

  return {
    kind: "experiment",
    candidateRunId: candidate.candidateRunId,
    baseline,
    hypothesis: candidate.hypothesis,
    controlledFactor,
    fixedSeed,
    expectedObservation: candidate.expectedObservation,
    normalizedCausalDiff: controlledFactor === "none" ? [] : [controlledFactor],
    ...(roleBound && role && qualification
      ? {
          roleContractVersion: LTX_REFERENCE_QUALIFICATION_CONTEXT_VERSION,
          role,
          qualification,
        }
      : {}),
  };
}

/**
 * Recheck an admitted Experiment against baseline evidence the receipt reader
 * has independently resolved. This compares authority; it does not resolve it.
 */
export function ltxReferenceExperimentMatchesReceiptBaseline(
  evidence: LtxReferenceQueueIntentEvidence,
  authority: ReceiptAuthoritativeLtxReferenceBaseline,
): boolean {
  if (
    evidence.runDiscipline.kind !== "experiment"
    || evidence.runDiscipline.baseline === null
  ) return false;
  const expected = authoritativeBaseline(authority);
  return expected !== null
    && jsonEqual(evidence.runDiscipline.baseline, expected);
}

export function ltxReferenceExperimentRequiresBaseline(
  evidence: LtxReferenceQueueIntentEvidence,
): boolean {
  return evidence.runDiscipline.kind === "experiment"
    && evidence.runDiscipline.baseline !== null;
}

/** Build and validate the exact current facts before any discipline is attached. */
export function createServerOwnedLtxReferenceRunFacts(
  input: ServerOwnedLtxReferenceCurrentRun,
): LtxReferenceRunFacts {
  const recipe = ltxCandidateRecipe(input.workflowPackageId ?? "ltx25-i2v");
  const facts = parseRunFacts({
    recipeIdentity: recipe.identity,
    recipeQualification: recipe.qualification,
    promptAuthorship: input.promptAuthorship,
    currentInputs: {
      workflowPackage: {
        artifactId: input.workflowPackageId ?? "ltx25-i2v",
        revisionId: recipe.identity.workflowPackageRevisionId,
      },
      bindings: {
        prompt: input.prompt,
        ...(input.composedPrompt != null ? { composedPrompt: input.composedPrompt } : {}),
        referenceImage: input.referenceImage,
        seed: input.seed,
        outputPrefix: input.outputPrefix,
      },
      frozenReferenceImage: {
        role: "frozen-reference-image",
        locator: input.referenceImage,
        sha256: input.frozenReferenceSha256,
        byteLength: input.frozenReferenceByteLength,
      },
      run: {
        runId: input.runId,
        recordedAt: input.recordedAt,
        projectId: input.projectId,
        shotId: input.shotId,
      },
      ...(Object.hasOwn(input, "msrInputs") ? { msrInputs: input.msrInputs } : {}),
      ...(Object.hasOwn(input, "adapter") ? { adapter: input.adapter } : {}),
    },
  }, true);
  if (!facts) {
    throw new LtxReferenceQueueIntentContractError(
      "Server-owned LTX current Run inputs are malformed or disagree with prompt authorship evidence.",
    );
  }
  return facts;
}

/** Ordinary exploratory Run: exact facts, at least two named variables, no claims. */
export function createServerOwnedLtxReferenceChaosIntent(input: {
  readonly current: ServerOwnedLtxReferenceCurrentRun;
  /** Omit for ordinary exploration: all four causal factors remain uncontrolled. */
  readonly uncontrolledFactors?: readonly LtxReferenceCausalFactor[];
}): LtxReferenceQueueIntentEvidence {
  const facts = createServerOwnedLtxReferenceRunFacts(input.current);
  const uncontrolledFactors = input.uncontrolledFactors
    ?? LTX_REFERENCE_CAUSAL_FACTORS;
  const parsed = parseDurableLtxReferenceQueueIntentEvidence({
    contract: LTX_REFERENCE_QUEUE_INTENT_CONTRACT,
    contractVersion: LTX_REFERENCE_QUEUE_INTENT_CONTRACT_VERSION,
    ...facts,
    runDiscipline: {
      kind: "chaos",
      uncontrolledFactors,
      causalClaim: false,
      promotionClaim: false,
    },
  }, { expectedCurrentRunId: input.current.runId });
  if (!parsed) {
    throw new LtxReferenceQueueIntentContractError(
      "Chaos requires at least two unique canonical uncontrolled factors.",
    );
  }
  return parsed;
}

/**
 * Controlled Run builder. `baseline` is an authority assertion supplied by the
 * receipt reader; this function validates and persists its exact cross-links but
 * never claims to have resolved the ledger itself.
 */
export function createServerOwnedLtxReferenceExperimentIntent(input: {
  readonly current: ServerOwnedLtxReferenceCurrentRun;
  readonly baseline: ReceiptAuthoritativeLtxReferenceBaseline;
  readonly hypothesis: string;
  readonly controlledFactor: LtxReferenceCausalFactor;
  readonly expectedObservation: string;
}): LtxReferenceQueueIntentEvidence {
  const facts = createServerOwnedLtxReferenceRunFacts(input.current);
  const baseline = authoritativeBaseline(input.baseline);
  if (!baseline) {
    throw new LtxReferenceQueueIntentContractError(
      "Experiment baseline authority is malformed or not bound to its receipt Run.",
    );
  }
  const diff = normalizedCausalDiff(baseline.facts, facts);
  if (diff.length !== 1 || diff[0] !== input.controlledFactor) {
    throw new LtxReferenceQueueIntentContractError(
      `Experiment must change exactly ${input.controlledFactor}; observed ${diff.join(", ") || "no causal change"}.`,
    );
  }
  const fixedSeed = input.controlledFactor === "seed"
    ? null
    : facts.currentInputs.bindings.seed;
  const parsed = parseDurableLtxReferenceQueueIntentEvidence({
    contract: LTX_REFERENCE_QUEUE_INTENT_CONTRACT,
    contractVersion: LTX_REFERENCE_QUEUE_INTENT_CONTRACT_VERSION,
    ...facts,
    runDiscipline: {
      kind: "experiment",
      candidateRunId: facts.currentInputs.run.runId,
      baseline,
      hypothesis: input.hypothesis,
      controlledFactor: input.controlledFactor,
      fixedSeed,
      expectedObservation: input.expectedObservation,
      normalizedCausalDiff: [input.controlledFactor],
    },
  }, { expectedCurrentRunId: input.current.runId });
  if (!parsed || !ltxReferenceExperimentMatchesReceiptBaseline(parsed, input.baseline)) {
    throw new LtxReferenceQueueIntentContractError(
      "Experiment intent failed its durable authority or fixed-seed contract.",
    );
  }
  return parsed;
}

/**
 * Exact A/A control: two Runs intentionally differ only in Run-owned locators,
 * output prefix metadata, and timestamps. Input bytes, Recipe, prompt, and seed
 * remain identical, so the normalized causal diff is empty by construction.
 */
export function createServerOwnedLtxReferenceReplicationIntent(input: {
  readonly current: ServerOwnedLtxReferenceCurrentRun;
  readonly baseline: ReceiptAuthoritativeLtxReferenceBaseline;
  readonly hypothesis: string;
  readonly expectedObservation: string;
}): LtxReferenceQueueIntentEvidence {
  const facts = createServerOwnedLtxReferenceRunFacts(input.current);
  const baseline = authoritativeBaseline(input.baseline);
  if (!baseline) {
    throw new LtxReferenceQueueIntentContractError(
      "Replication baseline authority is malformed or not bound to its receipt Run.",
    );
  }
  const diff = normalizedCausalDiff(baseline.facts, facts);
  if (diff.length !== 0) {
    throw new LtxReferenceQueueIntentContractError(
      `Replication requires zero causal differences; observed ${diff.join(", ")}.`,
    );
  }
  const parsed = parseDurableLtxReferenceQueueIntentEvidence({
    contract: LTX_REFERENCE_QUEUE_INTENT_CONTRACT,
    contractVersion: LTX_REFERENCE_QUEUE_INTENT_CONTRACT_VERSION,
    ...facts,
    runDiscipline: {
      kind: "experiment",
      candidateRunId: facts.currentInputs.run.runId,
      baseline,
      hypothesis: input.hypothesis,
      controlledFactor: "none",
      fixedSeed: facts.currentInputs.bindings.seed,
      expectedObservation: input.expectedObservation,
      normalizedCausalDiff: [],
    },
  }, { expectedCurrentRunId: input.current.runId });
  if (!parsed || !ltxReferenceExperimentMatchesReceiptBaseline(parsed, input.baseline)) {
    throw new LtxReferenceQueueIntentContractError(
      "Replication intent failed its durable authority or fixed-seed contract.",
    );
  }
  return parsed;
}

/**
 * Role-bound qualification arm. Unlike the legacy Experiment builder, this can
 * represent a root baseline honestly and binds campaign/protocol/fixture/arm
 * hashes directly into the Run receipt. It remains Candidate evidence.
 */
export function createServerOwnedLtxReferenceQualificationArmIntent(input: {
  readonly current: ServerOwnedLtxReferenceCurrentRun;
  readonly role: LtxReferenceExperimentRole;
  readonly qualification: LtxReferenceQualificationContext;
  readonly baseline?: ReceiptAuthoritativeLtxReferenceBaseline;
  readonly hypothesis: string;
  readonly controlledFactor: LtxReferenceExperimentFactor;
  readonly expectedObservation: string;
}): LtxReferenceQueueIntentEvidence {
  const facts = createServerOwnedLtxReferenceRunFacts(input.current);
  const qualification = parseQualificationContext(input.qualification);
  if (!qualification) {
    throw new LtxReferenceQueueIntentContractError(
      "Qualification arm context is malformed.",
    );
  }
  const role = parseExperimentRole(input.role);
  const baseline = input.baseline
    ? authoritativeBaseline(input.baseline)
    : null;
  if (!role || (input.baseline && !baseline)) {
    throw new LtxReferenceQueueIntentContractError(
      "Qualification arm role or receipt baseline authority is malformed.",
    );
  }
  if (
    (role === "baseline-control" && baseline !== null)
    || (role !== "baseline-control" && baseline === null)
  ) {
    throw new LtxReferenceQueueIntentContractError(
      role === "baseline-control"
        ? "A baseline-control cannot name a parent baseline."
        : `${role} requires a receipt-authoritative parent baseline.`,
    );
  }
  const diff = baseline ? normalizedCausalDiff(baseline.facts, facts) : [];
  const expectedDiff = input.controlledFactor === "none"
    ? []
    : [input.controlledFactor];
  if (
    diff.length !== expectedDiff.length
    || diff.some((factor, index) => factor !== expectedDiff[index])
    || ((role === "baseline-control" || role === "replication-control")
      && input.controlledFactor !== "none")
    || ((role === "candidate" || role === "negative-control")
      && input.controlledFactor === "none")
  ) {
    throw new LtxReferenceQueueIntentContractError(
      `Qualification ${role} expected ${expectedDiff.join(", ") || "zero causal differences"}; observed ${diff.join(", ") || "zero causal differences"}.`,
    );
  }
  const fixedSeed = input.controlledFactor === "seed"
    ? null
    : facts.currentInputs.bindings.seed;
  const parsed = parseDurableLtxReferenceQueueIntentEvidence({
    contract: LTX_REFERENCE_QUEUE_INTENT_CONTRACT,
    contractVersion: LTX_REFERENCE_QUEUE_INTENT_CONTRACT_VERSION,
    ...facts,
    runDiscipline: {
      kind: "experiment",
      candidateRunId: facts.currentInputs.run.runId,
      baseline,
      hypothesis: input.hypothesis,
      controlledFactor: input.controlledFactor,
      fixedSeed,
      expectedObservation: input.expectedObservation,
      normalizedCausalDiff: expectedDiff,
      roleContractVersion: LTX_REFERENCE_QUALIFICATION_CONTEXT_VERSION,
      role,
      qualification,
    },
  }, { expectedCurrentRunId: input.current.runId });
  if (
    !parsed
    || (baseline !== null
      && input.baseline
      && !ltxReferenceExperimentMatchesReceiptBaseline(parsed, input.baseline))
  ) {
    throw new LtxReferenceQueueIntentContractError(
      "Qualification arm intent failed its role, authority, or fixed-seed contract.",
    );
  }
  return parsed;
}

/**
 * Strict synchronous parser for bytes already admitted into a durable job
 * snapshot. It is not a route-body or Experiment-creation parser. Experiment
 * creation must first pass `createServerOwnedLtxReferenceExperimentIntent`,
 * which requires receipt-authoritative baseline evidence; recovery replays that
 * persisted link and all causal checks without making the snapshot parser query
 * mutable/external state.
 */
export function parseDurableLtxReferenceQueueIntentEvidence(
  value: unknown,
  context: DurableLtxReferenceIntentContext,
): LtxReferenceQueueIntentEvidence | null {
  const candidate = record(value);
  if (
    !candidate
    || !hasExactKeys(candidate, [
      "contract",
      "contractVersion",
      "recipeIdentity",
      "recipeQualification",
      "promptAuthorship",
      "currentInputs",
      "runDiscipline",
    ])
    || candidate.contract !== LTX_REFERENCE_QUEUE_INTENT_CONTRACT
    || candidate.contractVersion !== LTX_REFERENCE_QUEUE_INTENT_CONTRACT_VERSION
    || !UUID_V4.test(context.expectedCurrentRunId)
  ) return null;
  const facts = parseRunFacts({
    recipeIdentity: candidate.recipeIdentity,
    recipeQualification: candidate.recipeQualification,
    promptAuthorship: candidate.promptAuthorship,
    currentInputs: candidate.currentInputs,
  }, true);
  if (!facts || facts.currentInputs.run.runId !== context.expectedCurrentRunId) {
    return null;
  }

  const disciplineValue = record(candidate.runDiscipline);
  if (!disciplineValue) return null;
  const runDiscipline = disciplineValue.kind === "chaos"
    ? parseChaos(disciplineValue)
    : disciplineValue.kind === "experiment"
      ? parseExperiment(disciplineValue, facts)
      : null;
  if (!runDiscipline) return null;

  return deepFreeze({
    contract: LTX_REFERENCE_QUEUE_INTENT_CONTRACT,
    contractVersion: LTX_REFERENCE_QUEUE_INTENT_CONTRACT_VERSION,
    ...facts,
    runDiscipline,
  });
}
