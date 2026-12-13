import {
  WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION,
  type WorkflowDeclaredArtifact,
  type WorkflowDeclaredSlot,
  type WorkflowModelDependencyManifest,
} from "./workflow-catalog-types";

/**
 * Z-Image Base text-to-image (#165), the control arm of the sketch comparison:
 * the model Z-Image Turbo was distilled from, with real CFG. Written from the
 * official ComfyUI template `image_z_image` with its own settings (25 steps,
 * CFG 4, res_multistep, simple, AuraFlow shift 3) and an empty negative, so no
 * negative text is hidden in the graph. Shares Z-Image Turbo's text encoder
 * and VAE bytes.
 *
 * DGX Spark only while the comparison runs; listed in
 * `lib/system/hardware/workflow-hosts.json`.
 *
 *   node scripts/hash-workflow-package.mjs verify z-image-base
 */

export const Z_IMAGE_BASE_UPSTREAM_REVISION = "d11b69157009227ad2a7d3a927a1eb68a3d5f281";
export const Z_IMAGE_BASE_UPSTREAM_URL =
  `https://github.com/Comfy-Org/workflow_templates/blob/${Z_IMAGE_BASE_UPSTREAM_REVISION}/templates/image_z_image.json`;

export const Z_IMAGE_BASE_PACKAGE_ID = "z-image-base";
export const Z_IMAGE_BASE_SOURCE_SHA256 =
  "92fb6fa28d7f28a09df02e13ab28da5607b9b0957f81ab13197579b96c3b7523";
export const Z_IMAGE_BASE_PACKAGE_REVISION = `${Z_IMAGE_BASE_PACKAGE_ID}@sha256:${Z_IMAGE_BASE_SOURCE_SHA256}`;
export const Z_IMAGE_BASE_MODEL_MANIFEST_SHA256 =
  "7f7b6089e2de1a60062f86ee65e38e46096e1b9cc22959dceef7643b1a3d78e1";

export const Z_IMAGE_BASE_MODEL_MANIFEST: WorkflowModelDependencyManifest = Object.freeze({
  version: WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION,
  artifacts: Object.freeze([
    Object.freeze({
      role: "diffusion-model" as const,
      locator: "diffusion_models/z_image_bf16.safetensors",
      byteLength: 12_309_866_400,
      sha256: "996a67d3ff666946b1c25cbc16d1b1918b6cc0ac166309e23fe3b3d830263dee",
      uses: Object.freeze([Object.freeze({ nodeId: "66", classType: "UNETLoader", input: "unet_name" })]),
    }),
    Object.freeze({
      role: "text-encoder" as const,
      locator: "text_encoders/qwen_3_4b.safetensors",
      byteLength: 8_044_982_048,
      sha256: "6c671498573ac2f7a5501502ccce8d2b08ea6ca2f661c458e708f36b36edfc5a",
      uses: Object.freeze([Object.freeze({ nodeId: "62", classType: "CLIPLoader", input: "clip_name" })]),
    }),
    Object.freeze({
      role: "vae" as const,
      locator: "vae/ae.safetensors",
      byteLength: 335_304_388,
      sha256: "afc8e28272cd15db3919bacdb6918ce9c1ed22e96cb12c4d5ed0fba823529e38",
      uses: Object.freeze([Object.freeze({ nodeId: "63", classType: "VAELoader", input: "vae_name" })]),
    }),
  ]),
  manifestSha256: Z_IMAGE_BASE_MODEL_MANIFEST_SHA256,
});

export const Z_IMAGE_BASE_DECLARED_SLOTS: readonly WorkflowDeclaredSlot[] = Object.freeze([
  Object.freeze({
    id: "prompt",
    label: "Prompt",
    path: Object.freeze(["67", "inputs", "text"]),
    valueKind: "text" as const,
    description: "Exact prompt text supplied to Z-Image Base.",
  }),
  Object.freeze({
    id: "seed",
    label: "Seed",
    path: Object.freeze(["69", "inputs", "seed"]),
    valueKind: "integer" as const,
    description: "Safe integer noise seed supplied to the sampler.",
  }),
  Object.freeze({
    id: "width",
    label: "Width",
    path: Object.freeze(["68", "inputs", "width"]),
    valueKind: "integer" as const,
    description: "Output width in pixels.",
  }),
  Object.freeze({
    id: "height",
    label: "Height",
    path: Object.freeze(["68", "inputs", "height"]),
    valueKind: "integer" as const,
    description: "Output height in pixels.",
  }),
  Object.freeze({
    id: "outputPrefix",
    label: "Output prefix",
    path: Object.freeze(["9", "inputs", "filename_prefix"]),
    valueKind: "text" as const,
    description: "ComfyUI filename prefix for the generated image.",
  }),
]);

export const Z_IMAGE_BASE_DECLARED_ARTIFACTS: readonly WorkflowDeclaredArtifact[] = Object.freeze([
  Object.freeze({
    id: "generated-image",
    direction: "output" as const,
    mediaKind: "image",
    cardinality: "one" as const,
    description: "Generated image emitted by the workflow.",
  }),
]);
