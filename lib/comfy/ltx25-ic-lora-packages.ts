import {
  WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION,
  type WorkflowDeclaredArtifact,
  type WorkflowDeclaredSlot,
  type WorkflowModelDependencyArtifact,
  type WorkflowModelDependencyManifest,
} from "./workflow-catalog-types";

/**
 * THE LTX 2.5 CREATIVE LAB IC-LORAS (2026-09-14): seven clip-to-clip effects
 * (Deblur, Decompression, Colorization, Day-To-Night, Clean-Plate,
 * Water-Simulation and the x2 Pixel-Spatial-Upscaler), one API graph each.
 *
 * Every graph is Lightricks' official `LTX-2.5_V2V_ICLoRA_Single_Stage_Distilled`
 * workflow, which each model card names as the ComfyUI route, with its own
 * settings: the source clip's frames resized so the shorter side is the
 * generation size, the width, height, length and frame rate read off the clip,
 * the clip attached as the IC-LoRA guide for the whole denoise, the clip's own
 * audio encoded and frozen (noise mask 0) so it passes through, the distilled
 * transformer at 8 fixed sigmas with CFG 1, the guide frames cropped out and a
 * tiled decode. The optional start image and the prompt enhancer are off in
 * the official graph and absent here. The LoRA file is the only difference
 * between the seven graphs; the x2 upscaler's loader reports its reference
 * downscale factor of 2 to the guide, so the same wiring serves it and its
 * generation size is the output size.
 *
 * THE WEIGHTS ARE THE INT8 ONES, not the official graph's BF16 files
 * (2026-09-14). The first live Deblur on the Spark was OOM-killed loading the
 * 42 GB BF16 transformer beside the 25 GB BF16 Gemma under `--gpu-only`, and
 * no BF16 clip render had ever finished there. Every clip the Spark has
 * rendered used the INT8 transformer and INT8 Gemma that `ltx25-i2v-two-stage`
 * pins, so these graphs load exactly those bytes. The LoRAs are installed only
 * on the DGX Spark, so all seven are declared DGX-only in
 * `lib/system/hardware/workflow-hosts.json`.
 *
 *   node scripts/hash-workflow-package.mjs verify ltx25-ic-lora-deblur
 */

/* The model cards link the workflow on `master`; this is the commit that last changed it (blob 2e9fe4cb, read 2026-09-14). */
export const LTX25_IC_LORA_UPSTREAM_REVISION = "b9446f5972d33ebeda7d970eb89b80b687db7626";
export const LTX25_IC_LORA_UPSTREAM_URL =
  `https://github.com/Lightricks/ComfyUI-LTXVideo/blob/${LTX25_IC_LORA_UPSTREAM_REVISION}/example_workflows/2.5/LTX-2.5_V2V_ICLoRA_Single_Stage_Distilled.json`;

const TRANSFORMER: WorkflowModelDependencyArtifact = Object.freeze({
  role: "ltx-transformer" as const,
  locator: "diffusion_models/ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors",
  byteLength: 21_504_034_224,
  sha256: "c4279eeff115cbeaca494bd2183e7d768c38fe85a184dc6afbb7159157c44334",
  uses: Object.freeze([Object.freeze({ nodeId: "3010", classType: "UNETLoader", input: "unet_name" })]),
});

const TEXT_ENCODER: WorkflowModelDependencyArtifact = Object.freeze({
  role: "text-encoder" as const,
  locator: "text_encoders/gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors",
  byteLength: 15_372_969_374,
  sha256: "6ce688a0aa98a5fa36a9f1e6c3f42152a498cc2b53ee8c15674c64244f91487f",
  uses: Object.freeze([Object.freeze({ nodeId: "3014", classType: "CLIPLoader", input: "clip_name" })]),
});

const AUDIO_VAE: WorkflowModelDependencyArtifact = Object.freeze({
  role: "audio-vae" as const,
  locator: "vae/ltx-2.5-audio-vae-bf16.safetensors",
  byteLength: 364_866_540,
  sha256: "c52733d37f6a7fb7949c3dc0fb468c6cb2169e4d836983a73babb9f0d54837a5",
  uses: Object.freeze([Object.freeze({ nodeId: "3013", classType: "VAELoader", input: "vae_name" })]),
});

const VIDEO_VAE: WorkflowModelDependencyArtifact = Object.freeze({
  role: "video-vae" as const,
  locator: "vae/ltx-2.5-video-vae-bf16.safetensors",
  byteLength: 1_472_223_346,
  sha256: "847e14ca7f3355debca0cea4eaa24ac0fbcdf0061da054ac89ca638a869ddba3",
  uses: Object.freeze([Object.freeze({ nodeId: "3012", classType: "VAELoader", input: "vae_name" })]),
});

function manifest(lora: { locator: string; byteLength: number; sha256: string }, manifestSha256: string): WorkflowModelDependencyManifest {
  return Object.freeze({
    version: WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION,
    artifacts: Object.freeze([
      TRANSFORMER,
      Object.freeze({
        role: "ic-lora" as const,
        locator: lora.locator,
        byteLength: lora.byteLength,
        sha256: lora.sha256,
        uses: Object.freeze([Object.freeze({ nodeId: "3011", classType: "LTXICLoRALoaderModelOnly", input: "lora_name" })]),
      }),
      TEXT_ENCODER,
      AUDIO_VAE,
      VIDEO_VAE,
    ]),
    manifestSha256,
  });
}

export const LTX25_IC_LORA_DEBLUR_SOURCE_SHA256 =
  "a1e35aceb746cee37e0ebf7a97e36d421d143f7d1a0389d4eb844ecdfb946c64";
export const LTX25_IC_LORA_DEBLUR_MODEL_MANIFEST_SHA256 =
  "ab38fc547e59379c217c9371217caf0749d196f13b70d309670e2cd145057e30";

export const LTX25_IC_LORA_DECOMPRESSION_SOURCE_SHA256 =
  "d3c25f1c74003c742e5f49934374ef6001af2043d8bad5dc8c7ddf45af3a1450";
export const LTX25_IC_LORA_DECOMPRESSION_MODEL_MANIFEST_SHA256 =
  "c46980d821f6b4cfb3a7710f246f4b02df737a1d7de0460abd0f440226b13f8e";

export const LTX25_IC_LORA_COLORIZATION_SOURCE_SHA256 =
  "92badfdb7958203089b885aa39d0684414cb58ed1a8abaccceb93632580d03c3";
export const LTX25_IC_LORA_COLORIZATION_MODEL_MANIFEST_SHA256 =
  "ae0a123949a5e3bef184b0e8862895d2dd7115bae6e32693aabdb57dcfa38c21";

export const LTX25_IC_LORA_DAY_TO_NIGHT_SOURCE_SHA256 =
  "d7616047fbf7f494334555ac5b876c8a2a2595a8b41422163fb7cf188df167d6";
export const LTX25_IC_LORA_DAY_TO_NIGHT_MODEL_MANIFEST_SHA256 =
  "bc7b170ee029e4245ea53d2ed7f99f04405d9510db1d1ae8bcab01848aea30e8";

export const LTX25_IC_LORA_CLEAN_PLATE_SOURCE_SHA256 =
  "451224e24d4d96c007a0cefd554d48847b834f68fce3654b316f58e8742a8d3d";
export const LTX25_IC_LORA_CLEAN_PLATE_MODEL_MANIFEST_SHA256 =
  "7d308d7ac83c044c16cf4886f86a5783d621037ab4d763fd733e672c52e16432";

export const LTX25_IC_LORA_WATER_SIMULATION_SOURCE_SHA256 =
  "047b2a308e1f645ee78c30963545b5be7e6257acb0b23d264f8ab3a8aa3d8ff7";
export const LTX25_IC_LORA_WATER_SIMULATION_MODEL_MANIFEST_SHA256 =
  "d2daf2e07978ddb169e6c139f080749a3c4c21473b076cae037509c08b1fa475";

export const LTX25_IC_LORA_PIXEL_UPSCALER_X2_SOURCE_SHA256 =
  "cbc8a2834e2a0b570a4a5b1c62a8a8c41739446d9f134e4805944a375b73d87a";
export const LTX25_IC_LORA_PIXEL_UPSCALER_X2_MODEL_MANIFEST_SHA256 =
  "ae63813d0ff2b6cdd527ae624d76f892f28f4c515661e0e08d14607ebb0e3c90";

/*
 * THE SPARK MASTER-ENCODE REVISIONS (2026-09-26). Each effect graph ends in
 * `CreateVideo(bit_depth 8) -> SaveVideo(codec auto)`, which leaves x264 at its
 * CRF-23 default — and so undoes the LOSSLESS window cut the Cockpit already
 * makes (shot-clip-effect-media.ts, `-qp 0`) before the CRF-12 window join ever
 * sees it. Each revision is its effect's template with only SaveVideo's codec
 * changed to `h264` / `re-encode` / `crf 12`: same nodes, same LoRA, same slots,
 * same manifest. See lib/comfy/ltx25-master-encode-packages.ts for why CRF 12
 * and never CRF 0.
 */
export const LTX25_IC_LORA_DEBLUR_CRF12_SOURCE_SHA256 =
  "7831112ce7517d1bc696bb97b9c30e0d0429ca02c2b0ed4e06a26d7c9ef8c10a";
export const LTX25_IC_LORA_DECOMPRESSION_CRF12_SOURCE_SHA256 =
  "1b2a5d9e9768f7298a940381976ddfff5cc40e4a19d66c6b89c5ea8f62d541d1";
export const LTX25_IC_LORA_COLORIZATION_CRF12_SOURCE_SHA256 =
  "d8a7798fe2fadeab34bce1a2be85422b86a9c1449ae06f16c019b3febb031cb7";
export const LTX25_IC_LORA_DAY_TO_NIGHT_CRF12_SOURCE_SHA256 =
  "87c2feecf832a838900c2e90d88484f18c6f185b0a8a41a4cbe2354e1339f19f";
export const LTX25_IC_LORA_CLEAN_PLATE_CRF12_SOURCE_SHA256 =
  "6c5bd2583d858c6fb7becead94ddab7c177a8cede061c186247f7b25a82e0467";
export const LTX25_IC_LORA_WATER_SIMULATION_CRF12_SOURCE_SHA256 =
  "e717bb1137a47c5c0c1ca58937941076732d54f91ed11be21dd11336e31ad114";
export const LTX25_IC_LORA_PIXEL_UPSCALER_X2_CRF12_SOURCE_SHA256 =
  "0313c2a88f3e88e73cc6c21c2713ada76c7167a4b712841a944ca99f03aa0370";

/** How an effect package saves its clip; see `LtxMasterEncode` in ltx-package-selection. */
export type Ltx25IcLoraMasterEncode = "codec-default" | "crf12";

export interface Ltx25IcLoraPackage {
  readonly effectId: string;
  readonly packageId: string;
  readonly displayName: string;
  readonly relativePath: string;
  readonly sourceSha256: string;
  readonly revisionId: string;
  readonly modelManifest: WorkflowModelDependencyManifest;
  readonly masterEncode: Ltx25IcLoraMasterEncode;
}

function pkg(effectId: string, displayName: string, sourceSha256: string, lora: { locator: string; byteLength: number; sha256: string }, manifestSha256: string): Ltx25IcLoraPackage {
  const packageId = `ltx25-ic-lora-${effectId}`;
  return Object.freeze({
    effectId,
    packageId,
    displayName,
    relativePath: `${packageId}.json`,
    sourceSha256,
    revisionId: `${packageId}@sha256:${sourceSha256}`,
    modelManifest: manifest(lora, manifestSha256),
    masterEncode: "codec-default" as const,
  });
}

/** The CRF-12 revision of an effect package: its own id, template and bytes; the parent's manifest. */
function crf12(parent: Ltx25IcLoraPackage, sourceSha256: string): Ltx25IcLoraPackage {
  const packageId = `${parent.packageId}-crf12`;
  return Object.freeze({
    effectId: parent.effectId,
    packageId,
    displayName: parent.displayName.replace(/ \(Spark\)$/, ", CRF 12 master (Spark)"),
    relativePath: `${packageId}.json`,
    sourceSha256,
    revisionId: `${packageId}@sha256:${sourceSha256}`,
    modelManifest: parent.modelManifest,
    masterEncode: "crf12" as const,
  });
}

/** One package per Creative Lab IC-LoRA, in the collection's order of use. */
export const LTX25_IC_LORA_PACKAGES: readonly Ltx25IcLoraPackage[] = Object.freeze([
  pkg("deblur", "LTX 2.5 IC-LoRA Deblur (Spark)", LTX25_IC_LORA_DEBLUR_SOURCE_SHA256, {
    locator: "loras/ltx-2.5-22b-ic-lora-deblur-0.9.safetensors",
    byteLength: 906_080_571,
    sha256: "62dce32f671429c0ca98fdba997cabb9925fcfe79bbf788c5aa62a3a4c4a5a93",
  }, LTX25_IC_LORA_DEBLUR_MODEL_MANIFEST_SHA256),
  pkg("decompression", "LTX 2.5 IC-LoRA Decompression (Spark)", LTX25_IC_LORA_DECOMPRESSION_SOURCE_SHA256, {
    locator: "loras/ltx-2.5-22b-ic-lora-decompression-0.9.safetensors",
    byteLength: 906_080_571,
    sha256: "dd42b8fb53e2fb004bc36479ce4f1ea977ec5ba2160aba51e0fbfdcce00db0b1",
  }, LTX25_IC_LORA_DECOMPRESSION_MODEL_MANIFEST_SHA256),
  pkg("colorization", "LTX 2.5 IC-LoRA Colorization (Spark)", LTX25_IC_LORA_COLORIZATION_SOURCE_SHA256, {
    locator: "loras/ltx-2.5-22b-ic-lora-colorization-0.9.safetensors",
    byteLength: 906_080_571,
    sha256: "0fe109f249778531442ddca35251e1eed0e44c98a7d7f4344e353b878ed98b6f",
  }, LTX25_IC_LORA_COLORIZATION_MODEL_MANIFEST_SHA256),
  pkg("day-to-night", "LTX 2.5 IC-LoRA Day-To-Night (Spark)", LTX25_IC_LORA_DAY_TO_NIGHT_SOURCE_SHA256, {
    locator: "loras/ltx-2.5-22b-ic-lora-day-to-night-0.9.safetensors",
    byteLength: 327_318_440,
    sha256: "2212838ea446628a07eddb57734427b2150e9cf159b19360cda28365a30b275b",
  }, LTX25_IC_LORA_DAY_TO_NIGHT_MODEL_MANIFEST_SHA256),
  pkg("clean-plate", "LTX 2.5 IC-LoRA Clean-Plate (Spark)", LTX25_IC_LORA_CLEAN_PLATE_SOURCE_SHA256, {
    locator: "loras/ltx-2.5-22b-ic-lora-clean-plate-1.0.safetensors",
    byteLength: 327_318_439,
    sha256: "27f4f7ba552d3bf7273dd817291123a5934f17e7698ca9cd8945b079a5358393",
  }, LTX25_IC_LORA_CLEAN_PLATE_MODEL_MANIFEST_SHA256),
  pkg("water-simulation", "LTX 2.5 IC-LoRA Water-Simulation (Spark)", LTX25_IC_LORA_WATER_SIMULATION_SOURCE_SHA256, {
    locator: "loras/ltx-2.5-22b-ic-lora-water-simulation-0.9.safetensors",
    byteLength: 906_080_568,
    sha256: "58c244d24a4381858749e66fae9fd1b91aec6b546f83f3f81a7a10b4934a7857",
  }, LTX25_IC_LORA_WATER_SIMULATION_MODEL_MANIFEST_SHA256),
  pkg("pixel-upscaler-x2", "LTX 2.5 IC-LoRA Pixel-Spatial-Upscaler x2 (Spark)", LTX25_IC_LORA_PIXEL_UPSCALER_X2_SOURCE_SHA256, {
    locator: "loras/ltx-2.5-22b-ic-lora-pixel-spatial-upscaler-x2-1.0.safetensors",
    byteLength: 327_322_640,
    sha256: "984851b769ea2bcb4c9e0a239a7676239e42c6a6001ddc69943b41ff0b283c1d",
  }, LTX25_IC_LORA_PIXEL_UPSCALER_X2_MODEL_MANIFEST_SHA256),
]);

const CRF12_SOURCE_SHA256_BY_EFFECT: Readonly<Record<string, string>> = Object.freeze({
  deblur: LTX25_IC_LORA_DEBLUR_CRF12_SOURCE_SHA256,
  decompression: LTX25_IC_LORA_DECOMPRESSION_CRF12_SOURCE_SHA256,
  colorization: LTX25_IC_LORA_COLORIZATION_CRF12_SOURCE_SHA256,
  "day-to-night": LTX25_IC_LORA_DAY_TO_NIGHT_CRF12_SOURCE_SHA256,
  "clean-plate": LTX25_IC_LORA_CLEAN_PLATE_CRF12_SOURCE_SHA256,
  "water-simulation": LTX25_IC_LORA_WATER_SIMULATION_CRF12_SOURCE_SHA256,
  "pixel-upscaler-x2": LTX25_IC_LORA_PIXEL_UPSCALER_X2_CRF12_SOURCE_SHA256,
});

/** One CRF-12 master-encode revision per effect, in the same order. */
export const LTX25_IC_LORA_MASTER_ENCODE_PACKAGES: readonly Ltx25IcLoraPackage[] = Object.freeze(
  LTX25_IC_LORA_PACKAGES.map((parent) => crf12(parent, CRF12_SOURCE_SHA256_BY_EFFECT[parent.effectId])),
);

/**
 * The package an effect's NEW Run executes at this encode. Existing Runs are
 * read by `ltx25IcLoraPackageById`, never through this, so a Run admitted at
 * CRF 23 keeps its own package after the default moved.
 */
export function ltx25IcLoraPackageFor(effectId: string, masterEncode: Ltx25IcLoraMasterEncode = "codec-default"): Ltx25IcLoraPackage | null {
  const table = masterEncode === "crf12" ? LTX25_IC_LORA_MASTER_ENCODE_PACKAGES : LTX25_IC_LORA_PACKAGES;
  return table.find((entry) => entry.effectId === effectId) ?? null;
}

/** Any effect package, either revision, by its exact id: the reader for snapshots and payloads. */
export function ltx25IcLoraPackageById(packageId: unknown): Ltx25IcLoraPackage | null {
  return [...LTX25_IC_LORA_PACKAGES, ...LTX25_IC_LORA_MASTER_ENCODE_PACKAGES].find((entry) => entry.packageId === packageId) ?? null;
}

/** All seven graphs share node ids, so they share one slot table. */
export const LTX25_IC_LORA_DECLARED_SLOTS: readonly WorkflowDeclaredSlot[] = Object.freeze([
  Object.freeze({
    id: "sourceVideo",
    label: "Source clip",
    path: Object.freeze(["3001", "inputs", "file"]),
    valueKind: "text" as const,
    description: "Exact ComfyUI input selector for the hash-bound source clip the effect regenerates.",
  }),
  Object.freeze({
    id: "prompt",
    label: "Instruction",
    path: Object.freeze(["3020", "inputs", "text"]),
    valueKind: "text" as const,
    description: "Exact accepted instruction, written in the effect's trained Reference/Edited convention.",
  }),
  Object.freeze({
    id: "seed",
    label: "Seed",
    path: Object.freeze(["3040", "inputs", "noise_seed"]),
    valueKind: "integer" as const,
    description: "Safe integer noise seed supplied to RandomNoise.",
  }),
  Object.freeze({
    id: "shortSide",
    label: "Generation size",
    path: Object.freeze(["3003", "inputs", "resize_type.shorter_size"]),
    valueKind: "integer" as const,
    description: "The shorter side, in pixels, the clip's frames are resized to; the output keeps the clip's aspect ratio at this size.",
  }),
  Object.freeze({
    id: "loraStrength",
    label: "Effect strength",
    path: Object.freeze(["3011", "inputs", "strength_model"]),
    valueKind: "number" as const,
    description: "IC-LoRA model strength; the model cards recommend 1.0.",
  }),
  Object.freeze({
    id: "outputPrefix",
    label: "Output prefix",
    path: Object.freeze(["9", "inputs", "filename_prefix"]),
    valueKind: "text" as const,
    description: "ComfyUI filename prefix for the generated clip.",
  }),
]);

export const LTX25_IC_LORA_DECLARED_ARTIFACTS: readonly WorkflowDeclaredArtifact[] = Object.freeze([
  Object.freeze({
    id: "source-video",
    direction: "input" as const,
    mediaKind: "video",
    cardinality: "one" as const,
    slotId: "sourceVideo",
    description: "Hash-bound source clip: its frames are the IC-LoRA guide and its audio passes through frozen.",
  }),
  Object.freeze({
    id: "generated-clip",
    direction: "output" as const,
    mediaKind: "video",
    cardinality: "one" as const,
    description: "One regenerated clip with the source clip's length, frame rate and audio.",
  }),
]);
