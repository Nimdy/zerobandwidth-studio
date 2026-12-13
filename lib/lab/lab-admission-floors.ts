import { SPARK_LTX_BF16_MIN_FREE_BYTES } from "@/lib/system/hardware/profiles";
import { comfyMemoryPolicyRequiredBy, type ManifestLike } from "@/lib/lab/comfy-runtime-policy";
import { WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION } from "@/lib/projects/workflow-package-job-contract";

/**
 * THE MEMORY FLOOR A LAB RUN IS ADMITTED AGAINST, from one rule.
 *
 * The guardian loads an engine only when its headroom (MemAvailable on the
 * Spark) is at or above that engine's floor: the profile's own
 * (`SPARK_LTX_MIN_FREE_BYTES`, 24 GiB, for LTX) unless the Run's preparation
 * overrides it. A Lab Run overrides it for the load that needs ComfyUI's d0
 * memory policy (the BF16 set, ~65 GiB of weights), to
 * `SPARK_LTX_BF16_MIN_FREE_BYTES` (32 GiB).
 *
 * That override used to be written inline in the Lab adapter's
 * `enginePreparation`. It lives here so the adapter and the Visualize tab's
 * memory level read the SAME function: the line the page draws is the line
 * the guardian enforces, and moving the rule moves both
 * (tests/lab-bench-model.test.mjs drives the adapter and this together).
 */

export interface LabFloorPayloadLike {
  readonly contractVersion?: unknown;
  readonly engine: string;
  readonly modelManifest?: unknown;
}

/** The engine floor a Lab Run's preparation overrides the profile's with, or undefined for the profile's own. */
export function labRunMinFreeBytesOverride(payload: LabFloorPayloadLike): number | undefined {
  if (payload.contractVersion !== WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION) return undefined;
  return comfyMemoryPolicyRequiredBy(payload.engine, payload.modelManifest as ManifestLike) !== null
    ? SPARK_LTX_BF16_MIN_FREE_BYTES
    : undefined;
}

/** Why the override applies, in the requirement row's own name; null when the profile's floor applies. */
export function labRunMinFreeBytesRule(payload: LabFloorPayloadLike): string | null {
  if (payload.contractVersion !== WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION) return null;
  const need = comfyMemoryPolicyRequiredBy(payload.engine, payload.modelManifest as ManifestLike);
  return need ? `${need.label}: needs ComfyUI's ${need.policy} memory policy, admitted with SPARK_LTX_BF16_MIN_FREE_BYTES` : null;
}
