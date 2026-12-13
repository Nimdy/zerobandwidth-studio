import "server-only";

import {
  WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION,
  type WorkflowModelDependencyArtifact,
  type WorkflowModelDependencyManifest,
} from "./workflow-catalog-types";

export const Z_IMAGE_TURBO_MODEL_DEPENDENCIES:
  readonly WorkflowModelDependencyArtifact[] = Object.freeze([
    Object.freeze({
      role: "diffusion-model" as const,
      locator: "diffusion_models/z_image_turbo_bf16.safetensors",
      byteLength: 12_309_866_400,
      sha256: "2407613050b809ffdff18a4ac99af83ea6b95443ecebdf80e064a79c825574a6",
      uses: Object.freeze([
        Object.freeze({
          nodeId: "57:28",
          classType: "UNETLoader",
          input: "unet_name",
        }),
      ]),
    }),
    Object.freeze({
      role: "text-encoder" as const,
      locator: "text_encoders/qwen_3_4b.safetensors",
      byteLength: 8_044_982_048,
      sha256: "6c671498573ac2f7a5501502ccce8d2b08ea6ca2f661c458e708f36b36edfc5a",
      uses: Object.freeze([
        Object.freeze({
          nodeId: "57:30",
          classType: "CLIPLoader",
          input: "clip_name",
        }),
      ]),
    }),
    Object.freeze({
      role: "vae" as const,
      locator: "vae/ae.safetensors",
      byteLength: 335_304_388,
      sha256: "afc8e28272cd15db3919bacdb6918ce9c1ed22e96cb12c4d5ed0fba823529e38",
      uses: Object.freeze([
        Object.freeze({
          nodeId: "57:29",
          classType: "VAELoader",
          input: "vae_name",
        }),
      ]),
    }),
  ]);

/**
 * THE WORKFLOW PACKAGE'S REVISION, one place.
 *
 * Every z-image library lane pins this so a Run refuses to execute against a
 * package that changed under it. It was a literal repeated in the item,
 * location and storyboard-panel contracts -- three copies of one rule, which
 * AGENTS.md section 2 names as invisible to every scanner: the tests pass
 * because they test one copy, and `tsc` is silent because all three compile.
 * A fourth lane made it worth ending rather than continuing.
 *
 * The value is unchanged; only its address is.
 */
export const Z_IMAGE_TURBO_PACKAGE_ID = "z-image-turbo";
export const Z_IMAGE_TURBO_PACKAGE_SHA256 =
  "3574754a502ca891c59a6eee51e029ef3eabe83c74516b31de57f7fab6f366c4";
export const Z_IMAGE_TURBO_PACKAGE_REVISION =
  `${Z_IMAGE_TURBO_PACKAGE_ID}@sha256:${Z_IMAGE_TURBO_PACKAGE_SHA256}`;

export const Z_IMAGE_TURBO_MODEL_MANIFEST_SHA256 =
  "d4538916e210f11a82ca7cdf472019fbacc77c2b06fe571ddb39be4665a8422d";

export const Z_IMAGE_TURBO_MODEL_MANIFEST:
  WorkflowModelDependencyManifest = Object.freeze({
    version: WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION,
    artifacts: Z_IMAGE_TURBO_MODEL_DEPENDENCIES,
    manifestSha256: Z_IMAGE_TURBO_MODEL_MANIFEST_SHA256,
  });
