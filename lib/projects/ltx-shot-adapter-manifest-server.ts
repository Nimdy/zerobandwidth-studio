import "server-only";

import { readAdapter } from "@/lib/adapters/adapter-store";
import {
  assertCompiledModelManifest,
  composeAdapterModelManifest,
  type WorkflowAdapterResolver,
} from "@/lib/comfy/workflow-adapter-overlay";
import type { WorkflowAdapterSlot, WorkflowModelDependencyManifest } from "@/lib/comfy/workflow-catalog-types";
import type { LtxReferenceAdapterEvidence } from "@/lib/projects/run-evidence";

/** The registry, as the compile overlay reads it. */
function registryResolver(): WorkflowAdapterResolver {
  return (sha256) => {
    const adapter = readAdapter(sha256);
    return adapter ? { sha256: adapter.sha256, byteLength: adapter.byteLength, state: adapter.state, engineFamily: adapter.engineFamily } : null;
  };
}

/**
 * THE MANIFEST OF A SHOT RUN THAT LOADS A TRAINED ADAPTER (2026-11-20, #181 Phase 9).
 *
 * The guarded shot lane compiles through `buildLtxReference`, not `compileWorkflowPackage`, so it composes the adapter
 * overlay itself, with the overlay's own two functions (lib/comfy/workflow-adapter-overlay.ts): the package's pinned
 * rows plus ONE `subject-adapter` row resolved from the registry for the adapter the Run was ADMITTED with
 * (`currentInputs.adapter`), then the exact check of the source graph (without the adapter node) and of the compiled
 * graph (with it) against that manifest. The composed row must name exactly the frozen bytes: the same SHA-256, byte
 * length and locator; and the registry must still hold the adapter `available`, the only state the shot rule admits.
 * The worker re-hashes the file with every other model file before submission; the receipt accepts this manifest only
 * in this exact shape (`isAcceptedLtxRunModelManifest`).
 */
export function composeShotAdapterModelManifest(input: {
  readonly baseManifest: WorkflowModelDependencyManifest;
  readonly adapterSlots: readonly WorkflowAdapterSlot[];
  readonly sourceWorkflow: Record<string, unknown>;
  readonly workflow: Record<string, unknown>;
  readonly adapter: LtxReferenceAdapterEvidence;
  readonly resolve?: WorkflowAdapterResolver;
}): WorkflowModelDependencyManifest {
  if (input.adapterSlots.length !== 1) {
    throw new Error("The trained-adapter lane declares exactly one adapter slot; its catalog entry does not.");
  }
  const [slot] = input.adapterSlots;
  const resolve = input.resolve ?? registryResolver();
  const found = resolve(input.adapter.sha256);
  if (!found || found.state !== "available") {
    throw new Error(`The adapter ${input.adapter.sha256.slice(0, 12)} this Run was admitted with is ${found?.state ?? "no longer registered"}; only an available adapter renders a shot.`);
  }
  const composed = composeAdapterModelManifest({
    baseManifest: input.baseManifest,
    adapterSlots: input.adapterSlots,
    values: new Map([[slot.locatorSlotId, input.adapter.loraName]]),
    resolve,
  });
  const row = composed.artifacts.find((artifact) => artifact.uses.some((use) => use.nodeId === slot.nodeId));
  if (!row || row.sha256 !== input.adapter.sha256 || row.byteLength !== input.adapter.byteLength || row.locator !== `loras/${input.adapter.loraName}`) {
    throw new Error("The registered adapter's bytes differ from the ones this Run was admitted with. Queue a fresh Run.");
  }
  return assertCompiledModelManifest(composed, {
    sourceWorkflow: input.sourceWorkflow,
    workflow: input.workflow,
    adapterSlots: input.adapterSlots,
  });
}
