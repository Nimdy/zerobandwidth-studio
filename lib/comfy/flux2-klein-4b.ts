import {
  WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION,
  type WorkflowDeclaredArtifact,
  type WorkflowDeclaredSlot,
  type WorkflowModelDependencyArtifact,
  type WorkflowModelDependencyManifest,
} from "./workflow-catalog-types";

/**
 * FLUX.2 [klein] 4B text-to-image, distilled and base (#165). Two API graphs
 * written from the official ComfyUI template `image_flux2_klein_text_to_image`
 * with its own sampler settings: the distilled model at 4 steps, CFG 1 and a
 * zeroed negative; the base model at 20 steps, CFG 5 and an empty negative.
 * Core nodes only; no prompt text lives in either graph. Width and height are
 * one PrimitiveInt each because the latent and the scheduler both read them.
 *
 * DGX Spark only while the sketch comparison runs: both are listed in
 * `lib/system/hardware/workflow-hosts.json`, so the 5090's doctor never
 * asks for their weights.
 *
 *   node scripts/hash-workflow-package.mjs verify flux2-klein-4b
 *   node scripts/hash-workflow-package.mjs verify flux2-klein-base-4b
 */

export const FLUX2_KLEIN_UPSTREAM_REVISION = "8f6709b8f6ef808b0eccc47eff28ada4a58adbbe";
export const FLUX2_KLEIN_UPSTREAM_URL =
  `https://github.com/Comfy-Org/workflow_templates/blob/${FLUX2_KLEIN_UPSTREAM_REVISION}/templates/image_flux2_klein_text_to_image.json`;

const TEXT_ENCODER = Object.freeze({
  role: "text-encoder" as const,
  locator: "text_encoders/qwen_3_4b.safetensors",
  byteLength: 8_044_982_048,
  sha256: "6c671498573ac2f7a5501502ccce8d2b08ea6ca2f661c458e708f36b36edfc5a",
  uses: Object.freeze([Object.freeze({ nodeId: "71", classType: "CLIPLoader", input: "clip_name" })]),
});

/* klein's own VAE. Comfy-Org also ships a flux2-dev VAE under the same file name with different bytes; the hash is what binds. */
const VAE = Object.freeze({
  role: "vae" as const,
  locator: "vae/flux2-vae.safetensors",
  byteLength: 336_211_292,
  sha256: "868fe7b343cc8f3a19dbcfcafbc3d5f888802be3f89bd81b65b3621a066ce8f3",
  uses: Object.freeze([Object.freeze({ nodeId: "72", classType: "VAELoader", input: "vae_name" })]),
});

function diffusionModel(locator: string, sha256: string): WorkflowModelDependencyArtifact {
  return Object.freeze({
    role: "diffusion-model" as const,
    locator,
    byteLength: 7_751_105_712,
    sha256,
    uses: Object.freeze([Object.freeze({ nodeId: "70", classType: "UNETLoader", input: "unet_name" })]),
  });
}

export const FLUX2_KLEIN_4B_PACKAGE_ID = "flux2-klein-4b";
export const FLUX2_KLEIN_4B_SOURCE_SHA256 =
  "89fd1f9500b792bd6c57eee65b768b14eda96e842a1e6cf0c792716afdc914a1";
export const FLUX2_KLEIN_4B_PACKAGE_REVISION = `${FLUX2_KLEIN_4B_PACKAGE_ID}@sha256:${FLUX2_KLEIN_4B_SOURCE_SHA256}`;
export const FLUX2_KLEIN_4B_MODEL_MANIFEST_SHA256 =
  "c2ac0e350146c7daf5dc54741ee1c0d601729f71cb77a2198340d02ebf3f9580";
export const FLUX2_KLEIN_4B_MODEL_MANIFEST: WorkflowModelDependencyManifest = Object.freeze({
  version: WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION,
  artifacts: Object.freeze([
    diffusionModel("diffusion_models/flux-2-klein-4b.safetensors", "ec3d4e733a771f61c052fb4856c48b336c55eaf2c65487c2a1faeb9bbda7a343"),
    TEXT_ENCODER,
    VAE,
  ]),
  manifestSha256: FLUX2_KLEIN_4B_MODEL_MANIFEST_SHA256,
});

export const FLUX2_KLEIN_BASE_4B_PACKAGE_ID = "flux2-klein-base-4b";
export const FLUX2_KLEIN_BASE_4B_SOURCE_SHA256 =
  "48bbb443ef48ba3f5900e4b8d91939a52ec4f63e7a78d318a222d49df82746bc";
export const FLUX2_KLEIN_BASE_4B_PACKAGE_REVISION = `${FLUX2_KLEIN_BASE_4B_PACKAGE_ID}@sha256:${FLUX2_KLEIN_BASE_4B_SOURCE_SHA256}`;
export const FLUX2_KLEIN_BASE_4B_MODEL_MANIFEST_SHA256 =
  "a6ed92da3269d0099585a91a6f1d373580ca1db9f68ca398d4e8e7bebaa19508";
export const FLUX2_KLEIN_BASE_4B_MODEL_MANIFEST: WorkflowModelDependencyManifest = Object.freeze({
  version: WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION,
  artifacts: Object.freeze([
    diffusionModel("diffusion_models/flux-2-klein-base-4b.safetensors", "9c5fed22b76baea749d88fc2abe3ad53245e7b21a0d353a762665eea00043b92"),
    TEXT_ENCODER,
    VAE,
  ]),
  manifestSha256: FLUX2_KLEIN_BASE_4B_MODEL_MANIFEST_SHA256,
});

/*
 * THE MODEL CARD'S SETTINGS, AS A NEW PACKAGE BESIDE THE PINNED ONE (2026-09-26).
 *
 * The 20 steps and CFG 5 above came from Comfy-Org's template, never from a
 * measurement. The FLUX.2-klein-base-4B model card's own diffusers example is
 * `num_inference_steps=50, guidance_scale=4.0`. On a non-distilled model that
 * `guidance_scale` is classifier-free guidance, which is the formula
 * CFGGuider's `cfg` applies, so 4 is carried over as cfg 4; that the two agree
 * one for one is read from the formula, not yet from a render (the lab plan
 * lists it as its own arm). This graph is byte-derived from
 * `flux2-klein-base-4b.json` with exactly those two values changed (plus the
 * SaveImage prefix default, which the outputPrefix slot overwrites, and two
 * titles). Same nodes, same weights, so the same manifest and slot table.
 *
 * A SEPARATE PACKAGE, NOT AN EDIT: the still engine is hashed into the artist
 * source snapshot, so an accepted shot born on `flux2-klein-base` must keep
 * drawing the 20/5 graph it was accepted against. The still engine that
 * selects this one is `flux2-klein-base-card` (lib/projects/still-engine.ts),
 * offered on the DGX Spark and not the default until the owner has seen the
 * side-by-side.
 */
export const FLUX2_KLEIN_BASE_4B_CARD_PACKAGE_ID = "flux2-klein-base-4b-card";
export const FLUX2_KLEIN_BASE_4B_CARD_SOURCE_SHA256 =
  "aa426efab62e6773cb7592945b4b3688e088ba1e8fa41396f73dbf3d31071040";
export const FLUX2_KLEIN_BASE_4B_CARD_PACKAGE_REVISION = `${FLUX2_KLEIN_BASE_4B_CARD_PACKAGE_ID}@sha256:${FLUX2_KLEIN_BASE_4B_CARD_SOURCE_SHA256}`;
export const FLUX2_KLEIN_BASE_4B_CARD_MODEL_MANIFEST = FLUX2_KLEIN_BASE_4B_MODEL_MANIFEST;

/** Both graphs share node ids, so they share one slot table. */
export const FLUX2_KLEIN_4B_DECLARED_SLOTS: readonly WorkflowDeclaredSlot[] = Object.freeze([
  Object.freeze({
    id: "prompt",
    label: "Prompt",
    path: Object.freeze(["74", "inputs", "text"]),
    valueKind: "text" as const,
    description: "Exact prompt text supplied to FLUX.2 klein.",
  }),
  Object.freeze({
    id: "seed",
    label: "Seed",
    path: Object.freeze(["73", "inputs", "noise_seed"]),
    valueKind: "integer" as const,
    description: "Safe integer noise seed supplied to RandomNoise.",
  }),
  Object.freeze({
    id: "width",
    label: "Width",
    path: Object.freeze(["68", "inputs", "value"]),
    valueKind: "integer" as const,
    description: "Output width in pixels, read by the latent and the scheduler.",
  }),
  Object.freeze({
    id: "height",
    label: "Height",
    path: Object.freeze(["69", "inputs", "value"]),
    valueKind: "integer" as const,
    description: "Output height in pixels, read by the latent and the scheduler.",
  }),
  Object.freeze({
    id: "outputPrefix",
    label: "Output prefix",
    path: Object.freeze(["9", "inputs", "filename_prefix"]),
    valueKind: "text" as const,
    description: "ComfyUI filename prefix for the generated image.",
  }),
]);

export const FLUX2_KLEIN_4B_DECLARED_ARTIFACTS: readonly WorkflowDeclaredArtifact[] = Object.freeze([
  Object.freeze({
    id: "generated-image",
    direction: "output" as const,
    mediaKind: "image",
    cardinality: "one" as const,
    description: "Generated image emitted by the workflow.",
  }),
]);
