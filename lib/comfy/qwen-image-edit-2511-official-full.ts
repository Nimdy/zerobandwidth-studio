import "server-only";

import {
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_REVISION,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_SLOT_PATHS,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_SOURCE_GRAPH_SHA256,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_SOURCE_SHA256,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_PACKAGE_ID,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_PACKAGE_REVISION,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_SLOT_PATHS,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_SOURCE_GRAPH_SHA256,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_SOURCE_SHA256,
} from "./qwen-image-edit-2511-project-keyframe";

import {
  WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION,
  type WorkflowModelDependencyArtifact,
  type WorkflowModelDependencyManifest,
} from "./workflow-catalog-types";

/**
 * Repository-pinned API Fork derived from the default, non-Lightning branch of
 * Comfy-Org's official Qwen-Image-Edit-2511 Visual Workflow. It is not an
 * automatic Visual-to-API conversion and does not claim editor equivalence.
 */
export const QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID =
  "qwen-image-edit-2511-official-full" as const;
export const QWEN_IMAGE_EDIT_2511_FULL_SOURCE_SHA256 =
  "14aafed3e72330601e904423bba13afaa2201d91a6a80767172b5cb65897a55a";
export const QWEN_IMAGE_EDIT_2511_FULL_SOURCE_GRAPH_SHA256 =
  "1660b128df07f336d9e8bb6b6326123304e4f73f9274a97d763044f89c573fc9";
export const QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_REVISION =
  `${QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID}@sha256:${QWEN_IMAGE_EDIT_2511_FULL_SOURCE_SHA256}` as const;

/**
 * Repository-pinned two-reference Fork for Recipes that must separate identity
 * authority from wardrobe/body authority. The installed official Qwen node
 * exposes image1, image2, and image3; this package deliberately binds two.
 */
export const QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_PACKAGE_ID =
  "qwen-image-edit-2511-official-full-two-reference" as const;
export const QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_SOURCE_SHA256 =
  "badce7e8a099156878bddf192fbdbbc5a8913dead8ca58671346066ae897aad1";
export const QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_SOURCE_GRAPH_SHA256 =
  "59c4875754e3738a56b72f6a2ebb647a5a50a2a94be68b5dd20a993568b6bfcc";
export const QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_PACKAGE_REVISION =
  `${QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_PACKAGE_ID}@sha256:${QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_SOURCE_SHA256}` as const;

/**
 * Repository-pinned three-reference Fork for a rear-view Recipe that must keep
 * identity, rear orientation, and high-detail wardrobe/footwear as separate
 * immutable authorities.
 */
export const QWEN_IMAGE_EDIT_2511_THREE_REFERENCE_PACKAGE_ID =
  "qwen-image-edit-2511-official-full-three-reference" as const;
export const QWEN_IMAGE_EDIT_2511_THREE_REFERENCE_SOURCE_SHA256 =
  "d8a35ed05449a76129477ece8e98b6eb5d52f82bf944cd2ee71d41224b486a48";
export const QWEN_IMAGE_EDIT_2511_THREE_REFERENCE_SOURCE_GRAPH_SHA256 =
  "17646217c3b7af50739573b6518aa1f5b78078c5cb5b72e1eb7c88de4607e846";
export const QWEN_IMAGE_EDIT_2511_THREE_REFERENCE_PACKAGE_REVISION =
  `${QWEN_IMAGE_EDIT_2511_THREE_REFERENCE_PACKAGE_ID}@sha256:${QWEN_IMAGE_EDIT_2511_THREE_REFERENCE_SOURCE_SHA256}` as const;

export const QWEN_IMAGE_EDIT_2511_VISUAL_UPSTREAM_REVISION =
  "a861fcde234d5cda3095087c509858fb001a6093";
export const QWEN_IMAGE_EDIT_2511_VISUAL_UPSTREAM_SHA256 =
  "d561a38c15bd7d08758a5e6773d467142244d5b83fc5d3aecdf6d8df9fe881b6";
export const QWEN_IMAGE_EDIT_2511_VISUAL_UPSTREAM_URL =
  `https://github.com/Comfy-Org/workflow_templates/blob/${QWEN_IMAGE_EDIT_2511_VISUAL_UPSTREAM_REVISION}/templates/image_qwen_image_edit_2511.json`;

export const QWEN_IMAGE_EDIT_2511_FULL_SLOT_PATHS = Object.freeze({
  referenceImage: Object.freeze(["1", "inputs", "image"] as const),
  prompt: Object.freeze(["8", "inputs", "prompt"] as const),
  seed: Object.freeze(["13", "inputs", "seed"] as const),
  outputPrefix: Object.freeze(["15", "inputs", "filename_prefix"] as const),
});

export const QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_SLOT_PATHS = Object.freeze({
  referenceImage: Object.freeze(["1", "inputs", "image"] as const),
  wardrobeImage: Object.freeze(["16", "inputs", "image"] as const),
  prompt: Object.freeze(["8", "inputs", "prompt"] as const),
  seed: Object.freeze(["13", "inputs", "seed"] as const),
  outputPrefix: Object.freeze(["15", "inputs", "filename_prefix"] as const),
});

export const QWEN_IMAGE_EDIT_2511_THREE_REFERENCE_SLOT_PATHS = Object.freeze({
  referenceImage: Object.freeze(["1", "inputs", "image"] as const),
  rearViewImage: Object.freeze(["16", "inputs", "image"] as const),
  wardrobeImage: Object.freeze(["18", "inputs", "image"] as const),
  prompt: Object.freeze(["8", "inputs", "prompt"] as const),
  seed: Object.freeze(["13", "inputs", "seed"] as const),
  outputPrefix: Object.freeze(["15", "inputs", "filename_prefix"] as const),
});

export const QWEN_IMAGE_EDIT_2511_FULL_MODEL_DEPENDENCIES:
  readonly WorkflowModelDependencyArtifact[] = Object.freeze([
    Object.freeze({
      role: "diffusion-model" as const,
      locator: "diffusion_models/qwen_image_edit_2511_fp8mixed.safetensors",
      byteLength: 20_533_762_817,
      sha256: "c9fdc158e46d3b61ef75f21ae866ca2fe808bf4a53643120d1c1e87c19280a4e",
      uses: Object.freeze([
        Object.freeze({
          nodeId: "3",
          classType: "UNETLoader",
          input: "unet_name",
        }),
      ]),
    }),
    Object.freeze({
      role: "text-encoder" as const,
      locator: "text_encoders/qwen_2.5_vl_7b_fp8_scaled.safetensors",
      byteLength: 9_384_670_680,
      sha256: "cb5636d852a0ea6a9075ab1bef496c0db7aef13c02350571e388aea959c5c0b4",
      uses: Object.freeze([
        Object.freeze({
          nodeId: "4",
          classType: "CLIPLoader",
          input: "clip_name",
        }),
      ]),
    }),
    Object.freeze({
      role: "vae" as const,
      locator: "vae/qwen_image_vae.safetensors",
      byteLength: 253_806_246,
      sha256: "a70580f0213e67967ee9c95f05bb400e8fb08307e017a924bf3441223e023d1f",
      uses: Object.freeze([
        Object.freeze({
          nodeId: "5",
          classType: "VAELoader",
          input: "vae_name",
        }),
      ]),
    }),
  ]);

const QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_CONTENT = Object.freeze({
  version: WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION,
  artifacts: QWEN_IMAGE_EDIT_2511_FULL_MODEL_DEPENDENCIES,
});

/**
 * Evidence identity for the measured local model bytes qualified with this
 * Fork. It is deliberately not an execution claim until the compiler, Run,
 * receipt, and worker bind and verify this manifest before promotion.
 */
export const QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256 =
  "3cf4696a971f8575c85a16b099e2d411e2828f1b180a28e36b59b550d0551c8d";

export const QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST:
  WorkflowModelDependencyManifest = Object.freeze({
    ...QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_CONTENT,
    manifestSha256: QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256,
  });

export type QwenImageEdit2511ManagedReferencePackage = Readonly<{
  packageId:
    | typeof QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID
    | typeof QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_PACKAGE_ID
    | typeof QWEN_IMAGE_EDIT_2511_THREE_REFERENCE_PACKAGE_ID
    | typeof QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID
    | typeof QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_PACKAGE_ID;
  packageRevision:
    | typeof QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_REVISION
    | typeof QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_PACKAGE_REVISION
    | typeof QWEN_IMAGE_EDIT_2511_THREE_REFERENCE_PACKAGE_REVISION
    | typeof QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_REVISION
    | typeof QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_PACKAGE_REVISION;
  rawSourceSha256:
    | typeof QWEN_IMAGE_EDIT_2511_FULL_SOURCE_SHA256
    | typeof QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_SOURCE_SHA256
    | typeof QWEN_IMAGE_EDIT_2511_THREE_REFERENCE_SOURCE_SHA256
    | typeof QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_SOURCE_SHA256
    | typeof QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_SOURCE_SHA256;
  sourceGraphSha256:
    | typeof QWEN_IMAGE_EDIT_2511_FULL_SOURCE_GRAPH_SHA256
    | typeof QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_SOURCE_GRAPH_SHA256
    | typeof QWEN_IMAGE_EDIT_2511_THREE_REFERENCE_SOURCE_GRAPH_SHA256
    | typeof QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_SOURCE_GRAPH_SHA256
    | typeof QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_SOURCE_GRAPH_SHA256;
  modelManifestSha256: typeof QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256;
  modelManifest: typeof QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST;
  slotPaths:
    | typeof QWEN_IMAGE_EDIT_2511_FULL_SLOT_PATHS
    | typeof QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_SLOT_PATHS
    | typeof QWEN_IMAGE_EDIT_2511_THREE_REFERENCE_SLOT_PATHS
    | typeof QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_SLOT_PATHS
    | typeof QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_WARDROBE_SLOT_PATHS;
}>;

/**
 * The two-reference project-keyframe fork's slots under the managed-reference
 * name: `secondReferenceImage` (node 16) is the Recipe's wardrobe authority, so
 * it is also exposed as `wardrobeImage`, the key the two-reference
 * official-full package uses for the same node.
 */
const QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_WARDROBE_SLOT_PATHS = Object.freeze({
  ...QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_SLOT_PATHS,
  wardrobeImage: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_SLOT_PATHS.secondReferenceImage,
});

/** What a managed Recipe declares that decides its package: how many supporting authorities it binds, and whether it declares an output canvas. */
export type QwenImageEdit2511ManagedReferencePackageSelector = Readonly<{
  readonly supportingSourceRules?: readonly unknown[];
  readonly canvas?: Readonly<{ readonly width: number; readonly height: number }>;
}>;

/**
 * Closed package selection for managed Character Recipes. This is deliberately
 * keyed by a contract fact instead of a target-view string so callers cannot
 * silently infer when a second authority is optional.
 */
export function qwenImageEdit2511ManagedReferencePackage(
  definition: QwenImageEdit2511ManagedReferencePackageSelector,
): QwenImageEdit2511ManagedReferencePackage {
  const supportingAuthorityCount = definition.supportingSourceRules?.length ?? 0;
  if (definition.canvas) {
    /*
     * A DECLARED CANVAS (registry 15, 2026-09-05). The official-full graph
     * encodes Image 1 as the sampler latent, so a managed view came out at
     * whatever ~1.05 MP Kontext bucket Image 1's aspect selected (880x1184 for
     * a portrait), and a full-length view put the face at ~90 px. The
     * project-keyframe fork is the same conditioning and sampler path with an
     * EmptySD3LatentImage at a declared width and height (node 12), the shape
     * the Aug 26 project keyframe and the Sep 2 still from a sketch already
     * run at 1920x1088; its model manifest is byte-identical to this one. A
     * canvas needs that fork. One supporting authority (the wardrobe Image 2)
     * resolves to the fork's two-reference sibling; more than one has no
     * package and is refused here.
     */
    if (supportingAuthorityCount === 1) {
      return Object.freeze({
        packageId: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_PACKAGE_ID,
        packageRevision: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_PACKAGE_REVISION,
        rawSourceSha256: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_SOURCE_SHA256,
        sourceGraphSha256: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_SOURCE_GRAPH_SHA256,
        modelManifestSha256: QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256,
        modelManifest: QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST,
        slotPaths: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_WARDROBE_SLOT_PATHS,
      });
    }
    if (supportingAuthorityCount !== 0) {
      throw new Error("No Qwen managed-reference package declares an output canvas beside supporting authorities.");
    }
    return Object.freeze({
      packageId: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID,
      packageRevision: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_REVISION,
      rawSourceSha256: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_SOURCE_SHA256,
      sourceGraphSha256: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_SOURCE_GRAPH_SHA256,
      modelManifestSha256: QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256,
      modelManifest: QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST,
      slotPaths: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_SLOT_PATHS,
    });
  }
  if (supportingAuthorityCount === 2) {
    return Object.freeze({
      packageId: QWEN_IMAGE_EDIT_2511_THREE_REFERENCE_PACKAGE_ID,
      packageRevision: QWEN_IMAGE_EDIT_2511_THREE_REFERENCE_PACKAGE_REVISION,
      rawSourceSha256: QWEN_IMAGE_EDIT_2511_THREE_REFERENCE_SOURCE_SHA256,
      sourceGraphSha256:
        QWEN_IMAGE_EDIT_2511_THREE_REFERENCE_SOURCE_GRAPH_SHA256,
      modelManifestSha256:
        QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256,
      modelManifest: QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST,
      slotPaths: QWEN_IMAGE_EDIT_2511_THREE_REFERENCE_SLOT_PATHS,
    });
  }
  if (supportingAuthorityCount === 1) {
    return Object.freeze({
        packageId: QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_PACKAGE_ID,
        packageRevision: QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_PACKAGE_REVISION,
        rawSourceSha256: QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_SOURCE_SHA256,
        sourceGraphSha256:
          QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_SOURCE_GRAPH_SHA256,
        modelManifestSha256:
          QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256,
        modelManifest: QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST,
        slotPaths: QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_SLOT_PATHS,
      });
  }
  if (supportingAuthorityCount === 0) {
    return Object.freeze({
        packageId: QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID,
        packageRevision: QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_REVISION,
        rawSourceSha256: QWEN_IMAGE_EDIT_2511_FULL_SOURCE_SHA256,
        sourceGraphSha256: QWEN_IMAGE_EDIT_2511_FULL_SOURCE_GRAPH_SHA256,
        modelManifestSha256:
          QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256,
        modelManifest: QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST,
        slotPaths: QWEN_IMAGE_EDIT_2511_FULL_SLOT_PATHS,
      });
  }
  throw new Error(
    `Qwen managed-reference packages support zero, one, or two supporting authorities; received ${supportingAuthorityCount}.`,
  );
}
