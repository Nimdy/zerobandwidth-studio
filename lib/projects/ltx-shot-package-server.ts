import "server-only";

import { readWorkflowCatalogSource } from "@/lib/comfy/workflow-catalog";
import {
  LTX_PACKAGE_ID,
  LTX_PACKAGE_IDS,
  ltxPackageRetirementReason,
  type LtxPackageId,
} from "@/lib/comfy/ltx-package-selection";
import {
  ltxShotCapabilityAudit,
  type LtxShotWorkflowPackage,
  type LtxShotWorkflowPackages,
} from "@/lib/projects/ltx-shot-configuration";

/**
 * Read and hash-verify one exact package before serializing metadata to the client.
 *
 * Verification is per package and never shared. A page that renders 2.5 shots
 * must prove 2.5's bytes; inheriting 2.3's verification would make the panel's
 * revision id — the thing a producer would quote in a bug report — a fiction.
 */
async function readOne(packageId: LtxPackageId): Promise<LtxShotWorkflowPackage> {
  try {
    const source = await readWorkflowCatalogSource(packageId);
    if (
      source.manifest.id !== packageId ||
      (source.manifest.operationalStatus !== "sovereign"
        && !(source.manifest.operationalStatus === "retired" && ltxPackageRetirementReason(packageId))) ||
      source.manifest.format !== "api" ||
      source.manifest.artifactRole !== "execution"
    ) {
      throw new Error("The catalog entry is not an active or retained historical API execution artifact.");
    }
    return {
      state: "verified",
      id: packageId,
      displayName: source.manifest.displayName,
      revisionId: `${source.manifest.id}@sha256:${source.rawSha256}`,
      rawSha256: source.rawSha256,
      declaredSlots: source.manifest.declaredSlots.map((slot) => ({
        ...slot,
        path: [...slot.path],
      })),
      capabilityAudit: ltxShotCapabilityAudit(packageId),
    };
  } catch (error) {
    return {
      state: "unavailable",
      id: packageId,
      message: `The pinned ${packageId} Workflow Package could not be verified: ${
        error instanceof Error ? error.message : "unknown catalog error"
      }`,
    };
  }
}

/**
 * Verify every routable LTX package.
 *
 * This used to read `ltx-i2v` alone, and the shot panel rendered whatever it
 * returned. That is why every shot's panel kept describing a fixed-size, fixed-length
 * 2.3 take after 2.5 became the default lane: the client had no 2.5 metadata to
 * show, so the picker was cosmetic in the panel exactly as it had been in the
 * compiler. Resolving both here lets the panel follow the shot's actual package,
 * and one package failing verification disables only its own lane.
 */

/** Verify the sovereign LTX package before serializing metadata to the client. */
export async function readLtxShotWorkflowPackage(): Promise<LtxShotWorkflowPackage> {
  return readOne(LTX_PACKAGE_ID);
}

/**
 * Verify all routable LTX packages, so the panel can follow the shot's own pin.
 *
 * The doc block above described this function for some time while the only
 * reader returned the sovereign package unconditionally, and `LtxShotWorkflowPackages`
 * sat with zero references — the parked half of a fix that was never landed. The
 * consequence was not cosmetic: an ingredients-pinned shot rendered ltx25-i2v's
 * displayName, revision hash, graph facts, capability audit AND slot list, so the
 * producer read one Recipe's identity over another Recipe's render.
 *
 * Verified independently and in parallel: one package failing verification
 * disables only its own lane rather than blanking the panel for every shot.
 */
export async function readLtxShotWorkflowPackages(): Promise<LtxShotWorkflowPackages> {
  const entries = await Promise.all(
    LTX_PACKAGE_IDS.map(async (id) => [id, await readOne(id)] as const),
  );
  return Object.fromEntries(entries) as LtxShotWorkflowPackages;
}
