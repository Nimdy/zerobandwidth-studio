import "server-only";

import { stableJsonSha256 } from "./template-parity";
import {
  WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION,
  type WorkflowAdapterSlot,
  type WorkflowDeclaredSlot,
  type WorkflowModelDependencyManifest,
} from "./workflow-catalog-types";
import {
  assertWorkflowModelManifestMatchesGraph,
  snapshotWorkflowModelDependencyManifest,
} from "./workflow-model-dependencies";

/**
 * THE ADAPTER OVERLAY: "base package plus one registered adapter"
 * (2026-09-28, #181 Phase 3; the owner's decision 7 in the trainer plan).
 *
 * A package's model manifest pins every byte its graph loads, and compile
 * checks the compiled graph against it EXACTLY: every model locator the graph
 * names is a manifest row, and no row names a locator the graph does not
 * (`assertWorkflowModelManifestMatchesGraph`). A trained LoRA cannot be a
 * plain Declared Slot on such a package, because a new `lora_name` is a
 * locator no manifest row pins; and one package per trained weight would be a
 * permanent catalog id and a hand-pinned hash per checkpoint.
 *
 * So an adapter-capable package DECLARES where an adapter goes
 * (`WorkflowAdapterSlot`: one LoraLoaderModelOnly, its locator slot and its
 * strength slot), and for each Run:
 *
 *  - the SOURCE graph is checked against the catalog manifest with the
 *    declared adapter node, and only it, left out (`graphWithoutAdapterNodes`),
 *    so an undeclared LoRA node anywhere else still fails exactly as before;
 *  - the Run's manifest is the catalog's plus ONE row per declared adapter,
 *    resolved from the value its locator slot binds (`cockpit/<sha256>
 *    .safetensors`) to the registry's byte length and SHA-256
 *    (`composeAdapterModelManifest`), with its own content hash recomputed;
 *  - the UNCHANGED exact check then runs on the compiled graph against that
 *    composed manifest, so a wrong byte length or digest, a locator the row
 *    does not name, or a second loader fails it; the worker re-hashes the
 *    adapter with every other model file before submission; and the receipt's
 *    `workflow-package` link records the composed manifest.
 *
 * The locator slot binds ComfyUI's own `lora_name`, never a registry id
 * turned into one elsewhere: the value a receipt records IS the file the
 * graph named, and its name is its digest.
 */

/** What the registry says about the bytes a locator names. */
export interface WorkflowAdapterResolution {
  readonly sha256: string;
  readonly byteLength: number;
  readonly state: string;
  readonly engineFamily: string;
}

export type WorkflowAdapterResolver = (sha256: string) => WorkflowAdapterResolution | null;

export class WorkflowAdapterOverlayError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkflowAdapterOverlayError";
  }
}

const LORA_NAME = /^cockpit\/([a-f0-9]{64})\.safetensors$/;

/** States in which an adapter's bytes may still be named by a compiled graph. Revoked never renders again. */
const COMPILABLE_STATES: ReadonlySet<string> = new Set(["candidate", "available", "retired"]);

/**
 * A copy of the graph without the declared adapter nodes, for the SOURCE
 * check only. Links to them stay dangling; the model check reads loader
 * literals, never links.
 */
export function graphWithoutAdapterNodes(
  graph: Readonly<Record<string, unknown>>,
  adapterSlots: readonly WorkflowAdapterSlot[],
): Record<string, unknown> {
  const skipped = new Set(adapterSlots.map((slot) => slot.nodeId));
  return Object.fromEntries(Object.entries(graph).filter(([nodeId]) => !skipped.has(nodeId)));
}

/**
 * Why a package's adapter declaration is not usable, or null. Checked by the
 * catalog for every entry that declares one, against its own slots, manifest
 * and source graph.
 */
export function adapterSlotsProblem(input: {
  readonly adapterSlots: readonly WorkflowAdapterSlot[];
  readonly declaredSlots: readonly WorkflowDeclaredSlot[];
  readonly modelManifest: WorkflowModelDependencyManifest | undefined;
  readonly graph?: Readonly<Record<string, unknown>>;
}): string | null {
  if (!input.modelManifest) return "an adapter slot composes onto a model manifest, and the package has none";
  const slots = new Map(input.declaredSlots.map((slot) => [slot.id, slot]));
  const roles = new Set(input.modelManifest.artifacts.map((artifact) => artifact.role));
  const usedNodes = new Set(input.modelManifest.artifacts.flatMap((artifact) => artifact.uses.map((use) => use.nodeId)));
  const seenNodes = new Set<string>();
  const seenRoles = new Set<string>();
  for (const adapter of input.adapterSlots) {
    if (!adapter || typeof adapter !== "object") return "every adapter slot must be an object";
    if (typeof adapter.role !== "string" || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(adapter.role)) return "an adapter slot needs a machine role";
    if (roles.has(adapter.role) || seenRoles.has(adapter.role)) return `adapter role ${adapter.role} is already a manifest role`;
    if (typeof adapter.nodeId !== "string" || adapter.nodeId.length === 0) return "an adapter slot needs its node id";
    if (usedNodes.has(adapter.nodeId) || seenNodes.has(adapter.nodeId)) return `node ${adapter.nodeId} already loads a pinned model`;
    if (adapter.classType !== "LoraLoaderModelOnly" || adapter.input !== "lora_name") return "an adapter slot is a LoraLoaderModelOnly's lora_name";
    if (typeof adapter.engineFamily !== "string" || adapter.engineFamily.length === 0) return "an adapter slot names its engine family";
    const locator = slots.get(adapter.locatorSlotId);
    if (!locator || locator.valueKind !== "text" || locator.path.join("\0") !== [adapter.nodeId, "inputs", "lora_name"].join("\0")) {
      return `adapter locator slot ${adapter.locatorSlotId} must be a text Declared Slot at ${adapter.nodeId}.inputs.lora_name`;
    }
    const strength = slots.get(adapter.strengthSlotId);
    if (!strength || strength.valueKind !== "number" || strength.path.join("\0") !== [adapter.nodeId, "inputs", "strength_model"].join("\0")) {
      return `adapter strength slot ${adapter.strengthSlotId} must be a number Declared Slot at ${adapter.nodeId}.inputs.strength_model`;
    }
    if (input.graph) {
      const node = input.graph[adapter.nodeId] as { class_type?: unknown } | undefined;
      if (!node || node.class_type !== "LoraLoaderModelOnly") return `node ${adapter.nodeId} is not a LoraLoaderModelOnly`;
    }
    seenNodes.add(adapter.nodeId);
    seenRoles.add(adapter.role);
  }
  return null;
}

/**
 * The Run's manifest: the catalog's rows, then one row per declared adapter
 * resolved from its bound locator. Refuses, by name, a locator that is not an
 * adapter's, one the registry does not hold, a revoked adapter, and one of
 * another engine family.
 */
export function composeAdapterModelManifest(input: {
  readonly baseManifest: WorkflowModelDependencyManifest;
  readonly adapterSlots: readonly WorkflowAdapterSlot[];
  /** The value each Declared Slot binds. */
  readonly values: ReadonlyMap<string, unknown>;
  readonly resolve: WorkflowAdapterResolver;
}): WorkflowModelDependencyManifest {
  if (input.adapterSlots.length === 0) return input.baseManifest;
  const rows = input.adapterSlots.map((adapter) => {
    const bound = input.values.get(adapter.locatorSlotId);
    const sha256 = typeof bound === "string" ? LORA_NAME.exec(bound)?.[1] ?? null : null;
    if (!sha256) {
      throw new WorkflowAdapterOverlayError(
        `Declared Slot ${adapter.locatorSlotId} binds ${JSON.stringify(bound)}, which is not a registered adapter's locator (cockpit/<sha256>.safetensors); this package renders only with one.`,
      );
    }
    const found = input.resolve(sha256);
    if (!found || found.sha256 !== sha256) {
      throw new WorkflowAdapterOverlayError(`No adapter ${sha256.slice(0, 12)} is registered; nothing loads an unregistered LoRA.`);
    }
    if (!COMPILABLE_STATES.has(found.state)) {
      throw new WorkflowAdapterOverlayError(`The adapter ${sha256.slice(0, 12)} is ${found.state}; it never renders again.`);
    }
    if (found.engineFamily !== adapter.engineFamily) {
      throw new WorkflowAdapterOverlayError(`The adapter ${sha256.slice(0, 12)} is a ${found.engineFamily} adapter; node ${adapter.nodeId} loads ${adapter.engineFamily} adapters.`);
    }
    if (!Number.isSafeInteger(found.byteLength) || found.byteLength <= 0) {
      throw new WorkflowAdapterOverlayError(`The adapter ${sha256.slice(0, 12)}'s registered byte length is malformed.`);
    }
    return Object.freeze({
      role: adapter.role,
      locator: `loras/${bound as string}`,
      byteLength: found.byteLength,
      sha256,
      uses: Object.freeze([Object.freeze({ nodeId: adapter.nodeId, classType: adapter.classType, input: adapter.input })]),
    });
  });
  const artifacts = [...input.baseManifest.artifacts, ...rows];
  const content = { version: WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION, artifacts };
  return snapshotWorkflowModelDependencyManifest({ ...content, manifestSha256: stableJsonSha256(content) });
}

/**
 * THE CHECK EVERY READER OF A COMPILATION RUNS (compile itself, the receipt's
 * preparation and the worker's runtime snapshot): the manifest against the
 * SOURCE graph, and the manifest against the CANDIDATE graph. With no adapter
 * slot it is exactly those two plain calls. With one, the source check leaves
 * out each declared adapter node and the one row naming it (exactly one row
 * per slot, carrying the slot's role and its single use, and no other row may
 * touch an adapter node), and the candidate check runs on the whole manifest
 * unchanged, so the adapter's row must name the file the compiled graph loads.
 */
export function assertCompiledModelManifest(
  manifestValue: unknown,
  graphs: {
    readonly sourceWorkflow: Record<string, unknown>;
    readonly workflow: Record<string, unknown>;
    readonly adapterSlots: readonly WorkflowAdapterSlot[];
  },
): WorkflowModelDependencyManifest {
  const manifest = snapshotWorkflowModelDependencyManifest(manifestValue);
  if (graphs.adapterSlots.length === 0) {
    assertWorkflowModelManifestMatchesGraph(manifest, graphs.sourceWorkflow);
  } else {
    const adapterNodes = new Set(graphs.adapterSlots.map((slot) => slot.nodeId));
    for (const slot of graphs.adapterSlots) {
      const rows = manifest.artifacts.filter((artifact) => artifact.uses.some((use) => use.nodeId === slot.nodeId));
      const [row] = rows;
      if (
        rows.length !== 1
        || row.role !== slot.role
        || row.uses.length !== 1
        || row.uses[0].classType !== slot.classType
        || row.uses[0].input !== slot.input
      ) {
        throw new WorkflowAdapterOverlayError(`The manifest must carry exactly one ${slot.role} row for adapter node ${slot.nodeId}.`);
      }
    }
    const baseRows = manifest.artifacts.filter((artifact) => !artifact.uses.some((use) => adapterNodes.has(use.nodeId)));
    const content = { version: WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION, artifacts: baseRows };
    assertWorkflowModelManifestMatchesGraph(
      { ...content, manifestSha256: stableJsonSha256(content) },
      graphWithoutAdapterNodes(graphs.sourceWorkflow, graphs.adapterSlots),
    );
  }
  assertWorkflowModelManifestMatchesGraph(manifest, graphs.workflow);
  return manifest;
}

/**
 * A compilation's `adapterSlots`, read strictly (absent is none): each an
 * object with exactly the declared fields, a LoraLoaderModelOnly's lora_name.
 */
export function parseCompiledAdapterSlots(value: unknown): readonly WorkflowAdapterSlot[] {
  if (value === undefined) return Object.freeze([]);
  const keys = ["role", "nodeId", "classType", "input", "locatorSlotId", "strengthSlotId", "engineFamily"].sort().join("\0");
  if (
    !Array.isArray(value)
    || value.some((entry) => entry === null || typeof entry !== "object" || Array.isArray(entry)
      || Object.keys(entry).sort().join("\0") !== keys
      || Object.values(entry).some((field) => typeof field !== "string" || field.length === 0)
      || (entry as WorkflowAdapterSlot).classType !== "LoraLoaderModelOnly"
      || (entry as WorkflowAdapterSlot).input !== "lora_name")
  ) {
    throw new WorkflowAdapterOverlayError("A compilation's adapter slots are malformed.");
  }
  return Object.freeze(value.map((entry) => Object.freeze({ ...(entry as WorkflowAdapterSlot) })));
}
