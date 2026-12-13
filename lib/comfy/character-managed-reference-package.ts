import "server-only";

import {
  qwenImageEdit2511ManagedReferencePackage,
  type QwenImageEdit2511ManagedReferencePackageSelector,
} from "./qwen-image-edit-2511-official-full";
import {
  FLUX2_KLEIN_4B_EDIT_DECLARED_SLOTS,
  FLUX2_KLEIN_BASE_4B_EDIT_MODEL_MANIFEST,
  FLUX2_KLEIN_BASE_4B_EDIT_PACKAGE_ID,
  FLUX2_KLEIN_BASE_4B_EDIT_PACKAGE_REVISION,
  FLUX2_KLEIN_BASE_4B_EDIT_SOURCE_GRAPH_SHA256,
  FLUX2_KLEIN_BASE_4B_EDIT_SOURCE_SHA256,
} from "./flux2-klein-4b-edit";
import type { WorkflowModelDependencyManifest } from "./workflow-catalog-types";
import type {
  CharacterManagedReferenceEngine,
} from "@/lib/projects/character-managed-reference-recipe";
import type { WorkflowPackageEngine } from "@/lib/projects/workflow-package-job-contract";

/**
 * THE ONE PACKAGE A MANAGED CHARACTER VIEW SUBMITS (2026-09-28).
 *
 * Until the DGX Spark's klein set every managed view drew on Qwen-Image-Edit,
 * and nine call sites asked `qwenImageEdit2511ManagedReferencePackage` for the
 * package. They ask this instead: a definition that names no engine is a Qwen
 * definition and gets exactly the answer it always got (the 5090's lane is
 * the Qwen selector, unchanged); a klein definition gets the Spark's pinned
 * one-image klein base edit.
 *
 * `jobEngine` is the guardian's model family written on the Run: klein is a
 * small model, the `z-image` family, exactly as the artist still lane writes
 * it (`project-keyframe-artist-workflow-package-contract.ts`).
 *
 * `templateBakesRecipeSeed` says whether the pinned template's own seed value
 * is the Recipe's seed. The Qwen canvas fork was written with 424242 baked in
 * and the candidate server checks that as package evidence; the klein graph
 * is shared with the still lane and bakes 0, and its seed slot is always
 * bound, so the check does not apply to it (editing the template would move
 * the still lane's hash).
 */
export type CharacterManagedReferencePackage = Readonly<{
  engine: CharacterManagedReferenceEngine;
  jobEngine: Extract<WorkflowPackageEngine, "qwen-image-edit" | "z-image">;
  packageId: string;
  packageRevision: string;
  rawSourceSha256: string;
  sourceGraphSha256: string;
  modelManifestSha256: string;
  modelManifest: WorkflowModelDependencyManifest;
  slotPaths: Readonly<Record<string, readonly (string | number)[]>>;
  templateBakesRecipeSeed: boolean;
}>;

export type CharacterManagedReferencePackageSelector =
  QwenImageEdit2511ManagedReferencePackageSelector & Readonly<{
    readonly engine?: Exclude<CharacterManagedReferenceEngine, "qwen-image-edit">;
  }>;

function slotPathsFor(
  slots: readonly { readonly id: string; readonly path: readonly (string | number)[] }[],
): Readonly<Record<string, readonly (string | number)[]>> {
  return Object.freeze(Object.fromEntries(slots.map((slot) => [slot.id, slot.path])));
}

const FLUX2_KLEIN_BASE_4B_EDIT_MANAGED_REFERENCE_SLOT_PATHS = slotPathsFor(
  FLUX2_KLEIN_4B_EDIT_DECLARED_SLOTS,
);

export function characterManagedReferencePackage(
  definition: CharacterManagedReferencePackageSelector,
): CharacterManagedReferencePackage {
  if (definition.engine === "flux2-klein-base") {
    /*
     * One image, a declared canvas, nothing else: the shape the klein set
     * declares and the shape measured on the Spark. A klein definition that
     * asked for a second authority or no canvas would have no package, and is
     * refused here rather than silently compiled against the wrong graph.
     */
    if ((definition.supportingSourceRules?.length ?? 0) !== 0 || !definition.canvas) {
      throw new Error("The klein managed-reference package takes one image and a declared canvas.");
    }
    return Object.freeze({
      engine: "flux2-klein-base",
      jobEngine: "z-image",
      packageId: FLUX2_KLEIN_BASE_4B_EDIT_PACKAGE_ID,
      packageRevision: FLUX2_KLEIN_BASE_4B_EDIT_PACKAGE_REVISION,
      rawSourceSha256: FLUX2_KLEIN_BASE_4B_EDIT_SOURCE_SHA256,
      sourceGraphSha256: FLUX2_KLEIN_BASE_4B_EDIT_SOURCE_GRAPH_SHA256,
      modelManifestSha256: FLUX2_KLEIN_BASE_4B_EDIT_MODEL_MANIFEST.manifestSha256,
      modelManifest: FLUX2_KLEIN_BASE_4B_EDIT_MODEL_MANIFEST,
      slotPaths: FLUX2_KLEIN_BASE_4B_EDIT_MANAGED_REFERENCE_SLOT_PATHS,
      templateBakesRecipeSeed: false,
    });
  }
  const qwen = qwenImageEdit2511ManagedReferencePackage(definition);
  return Object.freeze({
    ...qwen,
    engine: "qwen-image-edit",
    jobEngine: "qwen-image-edit",
    templateBakesRecipeSeed: true,
  });
}
