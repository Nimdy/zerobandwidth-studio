import { LabRunContractError } from "./lab-run-contract-error";
import { planWorkflowPackageRunInputLocator } from "@/lib/comfy/workflow-package-run-input-plan";
import { labDerivedSlotValues } from "./lab-modes";
import { isLabAttentionPackageId, parseLabAttentionSelections } from "./lab-attention-slots";
import type { LabRunSourceSnapshot } from "./lab-run-contract";
import type { LabPackageBinding } from "./lab-package-bindings";
import type { WorkflowPackageBinding } from "@/lib/comfy/workflow-package-server";

export function labRunOutputPrefix(runId: string, mediaKind: string): string {
  return mediaKind === "video" ? `video/lab/${runId}` : `lab/${runId}`;
}

/** Where each ordered input is staged for this Run, and the selector its slot binds. */
export function labRunInputPlans(source: LabRunSourceSnapshot, binding: LabPackageBinding) {
  if (source.inputs.length !== binding.inputCount) {
    throw new LabRunContractError(
      "invalid-source",
      `${binding.packageId} conditions on ${binding.inputCount} input(s); this Run carries ${source.inputs.length}.`,
    );
  }
  return source.inputs.map((input, index) => ({
    ...planWorkflowPackageRunInputLocator({
      runId: source.runId,
      role: binding.inputs[index].role,
      ordinal: 0,
      sha256: input.sha256,
      extension: input.extension,
    }),
    slotId: binding.inputs[index].slotId,
    mediaKind: binding.inputs[index].mediaKind,
  }));
}

/** Exact source binding owner, with no adapter-registry or model-manifest reads. */
export function labRunBindings(source: LabRunSourceSnapshot, binding: LabPackageBinding): WorkflowPackageBinding[] {
  if (isLabAttentionPackageId(source.packageId)) parseLabAttentionSelections(source.prompt, source.slotValues);
  const plans = labRunInputPlans(source, binding);
  if (source.negativePrompt !== null && !binding.hasNegativeSlot) {
    throw new LabRunContractError("invalid-source", `${binding.packageId} has no negative slot; a negative would bind nowhere.`);
  }
  /*
   * DERIVED SLOTS are recomputed here from the artist's values at every
   * boundary, never stored, with the expression the production lane uses
   * (the keyframe resize is max(1536, width, height)), so a House Lab Run
   * compiles the graph a shot would. Bound only where the package declares one.
   */
  const declaredIds = binding.declaredSlots.map((slot) => slot.id);
  const derived = labDerivedSlotValues(source.mode, source.slotValues, declaredIds);
  const setByHand = Object.keys(derived).filter((id) => Object.hasOwn(source.slotValues, id));
  if (setByHand.length > 0) {
    throw new LabRunContractError("invalid-source", `${setByHand.join(", ")} is derived from the render size and cannot be set.`);
  }
  const values = new Map<string, unknown>([
    ["prompt", source.prompt],
    ["seed", source.seed],
    ["outputPrefix", labRunOutputPrefix(source.runId, binding.output.mediaKind)],
    ...(binding.hasNegativeSlot ? [["negativePrompt", source.negativePrompt ?? ""] as [string, unknown]] : []),
    ...Object.entries(source.slotValues),
    ...Object.entries(derived),
    ...plans.map((plan) => [plan.slotId, plan.selector] as [string, unknown]),
  ]);
  const bindings: WorkflowPackageBinding[] = binding.declaredSlots.map((slot) => {
    if (!values.has(slot.id)) {
      throw new LabRunContractError("invalid-source", `${binding.packageId} declares ${slot.id}, and the Lab has no value for it.`);
    }
    return { slotId: slot.id, value: values.get(slot.id) };
  });
  const declared = new Set(binding.declaredSlots.map((slot) => slot.id));
  const stray = [...values.keys()].filter((key) => !declared.has(key));
  if (stray.length > 0) {
    throw new LabRunContractError("invalid-source", `${binding.packageId} declares no slot for ${stray.join(", ")}.`);
  }
  return bindings;
}
