import type {
  GenerationReceiptArtifactBindingProjection,
  GenerationReceiptProjection,
  JsonValue,
} from "@/lib/receipts/types";
import { generationReceiptArtifactMedia } from "@/lib/receipts/media";

/**
 * THE RECIPE CARD, READ BACK FROM WHAT RAN.
 *
 * Owner: "OH I LIKE THAT, how do we reproduce that". The answer has to be
 * what actually executed, not what the form asked for: the QA gate elsewhere
 * in this product has silently re-rolled seeds (MEASURED_REFERENCE §8bl), so
 * a card built from the request would state a seed that never rendered.
 *
 * So this is a PURE FUNCTION OF THE GENERATION RECEIPT (`GET
 * /api/receipts/<runId>`), plus the one piece of runtime evidence the receipt
 * does not carry: the ComfyUI memory policy the guardian read when the model
 * loaded (`result.comfyMemoryPolicy`). The graph facts come from the EXECUTED
 * graph ComfyUI reported, falling back to the submitted one only while the
 * Run has not executed, and every literal input of every node is listed, so
 * a sampler setting, a fixed stage-2 seed or a resize method cannot hide
 * behind a summary.
 *
 * Client-safe: no I/O.
 */

export interface LabRecipeNodeFact {
  readonly nodeId: string;
  readonly classType: string;
  /** The node's literal inputs (links to other nodes are omitted). */
  readonly literals: Readonly<Record<string, JsonValue>>;
}

export interface LabRecipeArtifact {
  readonly role: string | null;
  readonly sha256: string;
  readonly byteLength: number;
  readonly mediaKind: string;
  readonly src: string | null;
}

export interface LabRecipe {
  readonly runId: string;
  readonly available: boolean;
  readonly status: string | null;
  readonly createdAt: string | null;
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
  readonly wallSeconds: number | null;
  readonly packageId: string | null;
  readonly revisionId: string | null;
  /** The exact text the prompt slot received. */
  readonly prompt: string | null;
  /** Every Declared Slot, the value bound to it, and (when the receipt records it) the graph path it reached. */
  readonly bindings: readonly { readonly slot: string; readonly value: JsonValue; readonly path?: readonly (string | number)[] }[];
  /** Which graph the node facts were read from. */
  readonly graphSource: "executed" | "submitted" | null;
  /** Every noise seed any node carried, including seeds the recipe does not bind (a fixed stage-2 seed). */
  readonly seeds: readonly { readonly nodeId: string; readonly classType: string; readonly field: string; readonly value: JsonValue }[];
  readonly weights: readonly LabRecipeNodeFact[];
  readonly sampling: readonly LabRecipeNodeFact[];
  readonly conditioning: readonly LabRecipeNodeFact[];
  readonly output: readonly LabRecipeNodeFact[];
  readonly other: readonly LabRecipeNodeFact[];
  readonly inputs: readonly LabRecipeArtifact[];
  readonly outputs: readonly LabRecipeArtifact[];
  readonly memoryPolicy: Readonly<Record<string, unknown>> | null;
  readonly lastError: string | null;
}

const SEED_FIELDS = new Set(["seed", "noise_seed"]);
const WEIGHTS = /Loader|LoadCheckpoint/;
/* `Guidance`: the dev (guided) packages' STG node (LTXVSpatioTemporalGuidance) is sampling-time guidance, so its scale reads under Sampling. */
const SAMPLING = /Sampler|Scheduler|Sigmas|Guider|Guidance|Noise|ModelSampling|CFG/;
const OUTPUT = /^Save|^CreateVideo|^VHS_VideoCombine/;
const CONDITIONING = /TextEncode|Conditioning|ReferenceLatent|ImgToVideo|Preprocess|ImageScale|LoadImage|Latent|Guide/;

function object(value: unknown): Record<string, JsonValue> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, JsonValue>
    : null;
}

function isLink(value: JsonValue): boolean {
  return Array.isArray(value) && value.length === 2 && typeof value[0] === "string" && typeof value[1] === "number";
}

function graphFacts(graph: Record<string, JsonValue>): LabRecipeNodeFact[] {
  return Object.entries(graph)
    .flatMap(([nodeId, node]) => {
      const entry = object(node);
      const classType = entry && typeof entry.class_type === "string" ? entry.class_type : null;
      if (!classType) return [];
      const inputs = object(entry!.inputs) ?? {};
      const literals: Record<string, JsonValue> = {};
      for (const [key, value] of Object.entries(inputs)) {
        if (!isLink(value)) literals[key] = value;
      }
      return [{ nodeId, classType, literals: Object.freeze(literals) }];
    })
    .sort((left, right) => left.nodeId.localeCompare(right.nodeId, "en", { numeric: true }));
}

function artifacts(bindings: readonly GenerationReceiptArtifactBindingProjection[]): LabRecipeArtifact[] {
  return bindings.flatMap((binding) => {
    if (binding.state !== "present" || !binding.identity) return [];
    return [{
      role: binding.role,
      sha256: binding.identity.sha256,
      byteLength: binding.identity.byteLength,
      mediaKind: binding.identity.mediaKind,
      src: generationReceiptArtifactMedia(binding)?.src ?? null,
    }];
  });
}

function seconds(from: string | null, to: string | null): number | null {
  if (!from || !to) return null;
  const value = (Date.parse(to) - Date.parse(from)) / 1000;
  return Number.isFinite(value) && value >= 0 ? value : null;
}

export function labRecipeFromReceipt(
  receipt: GenerationReceiptProjection,
  runtime: { readonly comfyMemoryPolicy?: unknown } = {},
): LabRecipe {
  const run = receipt.run;
  const packagePayload = object(receipt.links["workflow-package"]?.latestEvent?.payload);
  const bindingsPayload = object(receipt.links["declared-bindings"]?.latestEvent?.payload);
  const slots = Array.isArray(bindingsPayload?.slots) ? bindingsPayload!.slots : [];
  const bindings = slots.flatMap((slot) => {
    const entry = object(slot);
    if (!entry || typeof entry.name !== "string") return [];
    const path = Array.isArray(entry.path) && entry.path.every((segment) => typeof segment === "string" || typeof segment === "number")
      ? Object.freeze([...(entry.path as (string | number)[])])
      : null;
    return [{ slot: entry.name, value: entry.expected ?? null, ...(path ? { path } : {}) }];
  });
  const executed = receipt.links["executed-graph"];
  const submitted = receipt.links["submitted-graph"];
  const executedGraph = executed?.state === "present" ? object(object(executed.latestEvent?.payload)?.graph) : null;
  const submittedGraph = object(object(submitted?.latestEvent?.payload)?.graph)
    ?? object(object(submitted?.latestEvent?.payload)?.candidateGraph);
  const graph = executedGraph ?? submittedGraph;
  const facts = graph ? graphFacts(graph) : [];
  const seeds = facts.flatMap((fact) =>
    Object.entries(fact.literals)
      .filter(([field]) => SEED_FIELDS.has(field))
      .map(([field, value]) => ({ nodeId: fact.nodeId, classType: fact.classType, field, value })));
  const bucket = (fact: LabRecipeNodeFact): "weights" | "sampling" | "output" | "conditioning" | "other" =>
    WEIGHTS.test(fact.classType) ? "weights"
      : OUTPUT.test(fact.classType) ? "output"
        : SAMPLING.test(fact.classType) ? "sampling"
          : CONDITIONING.test(fact.classType) ? "conditioning"
            : "other";
  const policy = object(runtime.comfyMemoryPolicy);
  const prompt = bindings.find((binding) => binding.slot === "prompt")?.value;
  return Object.freeze({
    runId: receipt.runId,
    available: receipt.status === "available",
    status: run?.status ?? null,
    createdAt: run?.createdAt ?? null,
    startedAt: run?.startedAt ?? null,
    finishedAt: run?.finishedAt ?? null,
    wallSeconds: seconds(run?.startedAt ?? null, run?.finishedAt ?? null),
    packageId: typeof packagePayload?.packageId === "string" ? packagePayload.packageId : null,
    revisionId: typeof packagePayload?.revisionId === "string" ? packagePayload.revisionId : null,
    prompt: typeof prompt === "string" ? prompt : null,
    bindings: Object.freeze(bindings),
    graphSource: executedGraph ? "executed" : submittedGraph ? "submitted" : null,
    seeds: Object.freeze(seeds),
    weights: Object.freeze(facts.filter((fact) => bucket(fact) === "weights")),
    sampling: Object.freeze(facts.filter((fact) => bucket(fact) === "sampling")),
    conditioning: Object.freeze(facts.filter((fact) => bucket(fact) === "conditioning")),
    output: Object.freeze(facts.filter((fact) => bucket(fact) === "output")),
    other: Object.freeze(facts.filter((fact) => bucket(fact) === "other")),
    inputs: Object.freeze(artifacts(receipt.artifacts.inputs)),
    outputs: Object.freeze(artifacts(receipt.artifacts.outputs)),
    memoryPolicy: policy ? Object.freeze({ ...policy }) : null,
    lastError: run?.lastError ?? null,
  });
}
