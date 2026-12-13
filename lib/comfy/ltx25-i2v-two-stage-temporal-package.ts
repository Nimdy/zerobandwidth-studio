import {
  WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION,
  type WorkflowDeclaredArtifact,
  type WorkflowDeclaredSlot,
  type WorkflowModelDependencyArtifact,
  type WorkflowModelDependencyManifest,
} from "./workflow-catalog-types";
import {
  LTX25_I2V_TWO_STAGE_DECLARED_ARTIFACTS,
  LTX25_I2V_TWO_STAGE_DECLARED_SLOTS,
  LTX25_I2V_TWO_STAGE_MODEL_DEPENDENCIES,
  LTX25_I2V_TWO_STAGE_SLOT_PATHS,
  LTX25_I2V_TWO_STAGE_SOURCE_SLOT_VALUES,
} from "./ltx25-i2v-two-stage-package";

/**
 * LTX 2.5 image-to-video, TWO-STAGE plus the TEMPORAL upsampler — a candidate
 * lane that exists to be measured (#75).
 *
 * The vendor's temporal upscaler "doubles frame rate in the latent space,
 * allowing generation at 24fps to get 48fps output", and "understands the
 * motion structure of the generation itself, which is a much better result
 * than RIFE-style interpolation that guesses intermediate frames from pixels".
 * Motion Polish is that pixel-space guess (`minterpolate`, CPU, after the
 * fact). The weight has been on disk beside the spatial one since the model
 * set was installed, wired by nothing. This lane wires it.
 *
 * THE GRAPH is the pinned `ltx25-i2v-two-stage` bytes plus three nodes and two
 * rewired inputs, nothing else moved:
 *
 *   1113  LatentUpscaleModelLoader  ltx-2.5-latent-temporal-upscaler-x2
 *   1114  LTXVLatentUpsampler       samples = stage 2's separated VIDEO latent
 *                                   (1112 output 0), the same node pair the
 *                                   spatial pass uses between the stages
 *   1115  ComfyMathExpression       "a*2" over the generation fps (1011), so
 *                                   CreateVideo (1029) assembles the doubled
 *                                   frame count at the doubled rate and the
 *                                   take keeps its seconds
 *   1030  VAEDecodeTiled            samples -> 1114 instead of 1112
 *   1029  CreateVideo               fps     -> 1115 instead of 1011
 *
 * The audio latent is untouched: it is generated once in stage 1, carried
 * into stage 2, and decoded at the generation rate as before. Only the video
 * frames double. The vendor ships NO blueprint for this pass in this ComfyUI
 * build (`video_ltx2_5_{i2v,t2v,flf2v}` only), so there was nothing to
 * convert; the edit above is the whole divergence and is stated here so the
 * next reader does not have to diff 47 nodes to find it.
 *
 * THE SAME PRODUCER CONTRACT as the two-stage lane -- every slot, path and
 * literal is inherited, and the declared `fps` remains the GENERATION rate.
 * The output runs at twice it, which is the package's identity, not a slot.
 *
 * WHY A NEW PACKAGE. Template bytes feed the raw SHA, which feeds the receipt
 * revision that stored runs are re-read against; editing the two-stage
 * template would orphan its history. Improved graphs ship beside old pins.
 *
 * MEASURED 2026-09-02, matched against the parent through the governed route at
 * the default `upscaled-2x` budget, same keyframe and seed, 6 s takes, read
 * from `telemetry_render_attempts.context_json.gpu` and the decoded files:
 *
 *   two-stage            25,991 / 25,205 MB VRAM peak (two runs)   224 / 187 s
 *   two-stage + temporal 25,391 MB                                  207 s
 *                        1920x1088, 48 fps, 289 frames, 6.02 s, audio intact
 *
 * The vendor's warning that chaining the upscalers "significantly increases
 * VRAM" did not bite here: the upsampler works on the latent and the tiled
 * decode absorbs the doubled frames. Offered as a candidate the same day;
 * n=1, and whether the frames LOOK better than Motion Polish is a human
 * verdict on the kept takes, not a number this file can hold.
 *
 * All hashes below were produced by `scripts/hash-workflow-package.mjs generate`
 * with explicit roles and must never be hand-edited. Re-derive with:
 *
 *   node scripts/hash-workflow-package.mjs verify ltx25-i2v-two-stage-temporal
 */

/** Catalog id. Mirrors `LTX_TWO_STAGE_TEMPORAL_PACKAGE_ID`; the catalog reads it from here. */
export const LTX25_I2V_TWO_STAGE_TEMPORAL_PACKAGE_ID = "ltx25-i2v-two-stage-temporal" as const;

/** SHA-256 of the exact templates/ltx25-i2v-two-stage-temporal.json source bytes. */
export const LTX25_I2V_TWO_STAGE_TEMPORAL_SOURCE_SHA256 =
  "fcf37c42736065a4dc18b75189ac82680771030049fe46d04b9f0754905d4a23";

/** Stable structural SHA-256 of the parsed source graph. */
export const LTX25_I2V_TWO_STAGE_TEMPORAL_SOURCE_GRAPH_SHA256 =
  "4883707faf9bc57d509a51afa98df3e84915adda8f48933ee6ce5795fcbf17e5";

/**
 * Six artifacts: the two-stage lane's five plus the temporal upscaler. Array
 * order is load-bearing -- `manifestSha256` is computed over
 * `{version, artifacts}` with array order preserved, and the generator emits
 * the temporal weight right after the spatial one.
 */
export const LTX25_I2V_TWO_STAGE_TEMPORAL_MODEL_DEPENDENCIES:
  readonly WorkflowModelDependencyArtifact[] = Object.freeze([
    LTX25_I2V_TWO_STAGE_MODEL_DEPENDENCIES[0],
    LTX25_I2V_TWO_STAGE_MODEL_DEPENDENCIES[1],
    Object.freeze({
      role: "latent-temporal-upscaler" as const,
      locator:
        "latent_upscale_models/ltx-2.5-latent-temporal-upscaler-x2-bf16-1.0.safetensors",
      byteLength: 261_944_000,
      sha256: "2bc3300f2b3c3c1834d72164fbf13a3b9fd73e5a741e8a2c3f4035f89a75c3fe",
      uses: Object.freeze([
        Object.freeze({
          nodeId: "1113",
          classType: "LatentUpscaleModelLoader",
          input: "model_name",
        }),
      ]),
    }),
    LTX25_I2V_TWO_STAGE_MODEL_DEPENDENCIES[2],
    LTX25_I2V_TWO_STAGE_MODEL_DEPENDENCIES[3],
    LTX25_I2V_TWO_STAGE_MODEL_DEPENDENCIES[4],
  ]);

export const LTX25_I2V_TWO_STAGE_TEMPORAL_MODEL_MANIFEST_SHA256 =
  "f2ea3eb81107f6d9497d4987760e770231af079958f9b101512ef4bdd07773b2";

export const LTX25_I2V_TWO_STAGE_TEMPORAL_MODEL_MANIFEST: WorkflowModelDependencyManifest =
  Object.freeze({
    version: WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION,
    artifacts: LTX25_I2V_TWO_STAGE_TEMPORAL_MODEL_DEPENDENCIES,
    manifestSha256: LTX25_I2V_TWO_STAGE_TEMPORAL_MODEL_MANIFEST_SHA256,
  });

/**
 * Inherited verbatim: the added nodes bind no slot. The declared `fps` is the
 * generation rate (node 1014); the assembled video runs at twice it by the
 * graph's own arithmetic (node 1115), which is why the slot's description is
 * restated here rather than the roster changed.
 */
export const LTX25_I2V_TWO_STAGE_TEMPORAL_DECLARED_SLOTS: readonly WorkflowDeclaredSlot[] =
  Object.freeze(
    LTX25_I2V_TWO_STAGE_DECLARED_SLOTS.map((slot) =>
      slot.id === "fps"
        ? Object.freeze({
            ...slot,
            description:
              "GENERATION frame rate (blueprint 24). Drives conditioning, the frame-count expression and the audio; the assembled video runs at TWICE this, because the temporal upsampler doubles the latent frames over the same seconds (node 1115 = fps x 2 feeds CreateVideo).",
          })
        : slot,
    ),
  );

export const LTX25_I2V_TWO_STAGE_TEMPORAL_DECLARED_ARTIFACTS: readonly WorkflowDeclaredArtifact[] =
  Object.freeze(
    LTX25_I2V_TWO_STAGE_DECLARED_ARTIFACTS.map((artifact) =>
      artifact.id === "generated-clip"
        ? Object.freeze({
            ...artifact,
            description:
              "The joint audio/video take: 8-step distilled pass at half resolution, latent 2x spatial upscale, a 3-step refinement at full resolution, then a latent 2x TEMPORAL upscale before decode -- twice the frames at twice the frame rate, the same seconds, the audio untouched.",
          })
        : artifact,
    ),
  );

/** Same bound-slot literals as the two-stage lane: the added nodes carry no slot. */
export const LTX25_I2V_TWO_STAGE_TEMPORAL_SOURCE_SLOT_VALUES = LTX25_I2V_TWO_STAGE_SOURCE_SLOT_VALUES;

/** Same paths: every bound node keeps its id; 1113-1115 are additions. */
export const LTX25_I2V_TWO_STAGE_TEMPORAL_SLOT_PATHS = LTX25_I2V_TWO_STAGE_SLOT_PATHS;
