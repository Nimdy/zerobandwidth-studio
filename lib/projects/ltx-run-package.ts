import "server-only";

import {
  isLtxPackageId,
  LTX_TWO_STAGE_BF16_PACKAGE_ID,
  ltxPackageLane,
  resolveLtxModelWeights,
  resolveLtxPackageId,
  type LtxPackageId,
} from "@/lib/comfy/ltx-package-selection";
import { workflowPackagesHostRefusal } from "@/lib/system/hardware/workflow-hosts";
import { encodeProfileFor, encodeProfileOverride } from "@/lib/system/hardware/encode-profile";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";

/**
 * THE EXACT PACKAGE A CLIP RUN ON THIS MACHINE EXECUTES.
 *
 * Admission freezes it into the Run, compilation re-derives it and must agree,
 * and the style demo records it in the review it later matches the Run
 * against. Three callers, one answer: they all come here, so the DGX Spark's
 * CRF-12 master-encode revision — and the `COCKPIT_ENCODE_PROFILE=spark-master`
 * switch that opts the Spark into it — can never reach one of them and not
 * another. The resolution itself is `resolveLtxPackageId` with the machine and
 * its encode named; with the switch off, and always on the RTX 5090, that is
 * exactly the lane, as it always was.
 *
 * `admittedPackageId` is what compilation passes: the package the Run was
 * frozen with. When it is still the same LANE the live pins resolve to, the Run
 * keeps it, so a Run queued before a deploy or a flip of the switch renders the
 * revision it was admitted on instead of failing "conflicts with admitted
 * intent". A different lane is a producer's change mid-flight and is still
 * refused downstream, exactly as before.
 */
export function resolveRunLtxPackageId(input: {
  readonly shotPackageId?: string | null;
  readonly projectPackageId?: string | null;
  /** `Project.ltxModelWeights`: BF16 moves a two-stage shot onto the BF16 package (`ltxPackageForWeights`). */
  readonly projectWeights?: unknown;
  readonly admittedPackageId?: unknown;
}): LtxPackageId {
  const hardwareProfileId = currentRuntimePolicy().id;
  const live = resolveLtxPackageId({
    shotPackageId: input.shotPackageId,
    projectPackageId: input.projectPackageId,
    projectWeights: input.projectWeights,
    hardwareProfileId,
    masterEncode: encodeProfileFor(hardwareProfileId, encodeProfileOverride()).masterClip,
  });
  const admitted = input.admittedPackageId;
  return isLtxPackageId(admitted) && ltxPackageLane(admitted) === ltxPackageLane(live) ? admitted : live;
}

/**
 * Why this machine refuses a project's model weights, or null. INT8 runs everywhere; BF16's weights and its
 * unified-memory floor exist only on the DGX Spark (`workflow-hosts.json`), so a project is not set to BF16 where no
 * clip could render it. Asked when the weights are written; a stored BF16 project opened elsewhere is refused at
 * render admission instead, in the same words a pin gets, and is never rendered on INT8 in its place.
 */
export function ltxModelWeightsHostRefusal(weights: unknown): string | null {
  if (resolveLtxModelWeights(weights) !== "bf16") return null;
  const refusal = workflowPackagesHostRefusal("BF16 weights", [LTX_TWO_STAGE_BF16_PACKAGE_ID], currentRuntimePolicy().id);
  return refusal ? `${refusal} The project keeps its weights.` : null;
}
