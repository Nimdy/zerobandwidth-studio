import "server-only";

import {
  WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION,
  type WorkflowModelDependencyArtifact,
  type WorkflowModelDependencyManifest,
} from "./workflow-catalog-types";

/**
 * Repository-pinned API Fork for one conditioned project keyframe. It retains
 * the official-full Qwen Image Edit conditioning and sampler path while using
 * an explicit empty output raster instead of encoding the Source Artifact as
 * the sampler latent. It makes no Visual/API equivalence claim.
 */
export const QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID =
  "qwen-image-edit-2511-project-keyframe" as const;
export const QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_SOURCE_SHA256 =
  "a307513d15c8bf13ad681c6d7f4b78eeccccd9c4951ba786d5676fa7ad48f9e7";
export const QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_SOURCE_GRAPH_SHA256 =
  "bdf0190afc2d647c7a1eed0c15c7faafc21ca4eb6310d4f334b5693f534b4985";
export const QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_REVISION =
  `${QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID}@sha256:${QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_SOURCE_SHA256}` as const;

export const QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_VISUAL_UPSTREAM_REVISION =
  "a861fcde234d5cda3095087c509858fb001a6093";
export const QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_VISUAL_UPSTREAM_URL =
  `https://github.com/Comfy-Org/workflow_templates/blob/${QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_VISUAL_UPSTREAM_REVISION}/templates/image_qwen_image_edit_2511.json`;

/**
 * TWO-CHARACTER conditioned project keyframe (#69).
 *
 * The one-reference Recipe above declares exactly one character, which is why
 * `project-keyframe-conditioned-policy.ts` refuses a Shot resolving two cast
 * members with `cast-count`. That refusal is honest -- a Recipe that binds one
 * Source Artifact cannot carry two people -- but it made the only
 * image-conditioned lane unusable on the films it was built for: a storyboard
 * whose panels show two characters together is refused on nearly every panel.
 *
 * This is a fork of `qwen-image-edit-2511-official-full-two-reference` (the
 * character-library Recipe that separates identity from wardrobe), given the
 * explicit project raster that the one-reference project fork adds: node 12
 * becomes `EmptySD3LatentImage` instead of `VAEEncode`, so the output size is
 * the SHOT's raster rather than the first reference's. Node 8's prompt is
 * re-worded from identity+wardrobe to two characters.
 *
 * It binds TWO of the three image inputs the installed node exposes. A third
 * character is the same fork again -- `qwen-image-edit-2511-official-full-three-reference`
 * already proves that shape on the character-library side -- and stays unbuilt
 * until a real Shot needs it, rather than being declared speculatively.
 */
export const QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_PACKAGE_ID =
  "qwen-image-edit-2511-project-keyframe-two-reference" as const;
export const QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_SOURCE_SHA256 =
  "105fdebb42b943d2e23ce1be446a3a650dd6f98bcb4665e488a43055ddfa5933";
export const QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_SOURCE_GRAPH_SHA256 =
  "c290344da6e8a11f1eeec61197c6ce5ca673fa7ef764c016efc5bf6744ba64da";
export const QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_PACKAGE_REVISION =
  `${QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_PACKAGE_ID}@sha256:${QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_SOURCE_SHA256}` as const;

export const QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_SLOT_PATHS = Object.freeze({
  referenceImage: Object.freeze(["1", "inputs", "image"] as const),
  prompt: Object.freeze(["8", "inputs", "prompt"] as const),
  seed: Object.freeze(["13", "inputs", "seed"] as const),
  width: Object.freeze(["12", "inputs", "width"] as const),
  height: Object.freeze(["12", "inputs", "height"] as const),
  outputPrefix: Object.freeze(["15", "inputs", "filename_prefix"] as const),
});

/**
 * The two-reference fork's slots.
 *
 * Every path except `secondReferenceImage` is SHARED with the one-reference
 * package rather than re-typed, because both graphs descend from the same
 * official template and carry the same node ids -- and two hand-kept copies of
 * a node id is exactly how a slot map drifts out from under a graph. The shared
 * paths are asserted against BOTH template files by
 * `tests/workflow-catalog-qwen-project-keyframe.test.mjs`, so a future re-fork
 * that renumbers a node fails there instead of at submission.
 */
export const QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_SLOT_PATHS =
  Object.freeze({
    ...QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_SLOT_PATHS,
    secondReferenceImage: Object.freeze(["16", "inputs", "image"] as const),
  });

export const QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_MODEL_DEPENDENCIES:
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

const QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_MODEL_MANIFEST_CONTENT =
  Object.freeze({
    version: WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION,
    artifacts: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_MODEL_DEPENDENCIES,
  });

export const QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_MODEL_MANIFEST_SHA256 =
  "3cf4696a971f8575c85a16b099e2d411e2828f1b180a28e36b59b550d0551c8d";

export const QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_MODEL_MANIFEST:
  WorkflowModelDependencyManifest = Object.freeze({
    ...QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_MODEL_MANIFEST_CONTENT,
    manifestSha256:
      QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_MODEL_MANIFEST_SHA256,
  });

/**
 * The two-reference fork loads the same three models from the same three nodes,
 * so it shares this manifest rather than restating it. Verified by
 * `scripts/hash-workflow-package.mjs generate`, which produced the identical
 * `manifestSha256` for both templates.
 */
export const QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_MODEL_MANIFEST =
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_MODEL_MANIFEST;
