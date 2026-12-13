/**
 * Model-profile policy mirrored from ComfyUI/download-models.sh.
 *
 * These filename-exact sets are deliberately duplicated across the shell and
 * JavaScript boundaries, then mechanically compared with the downloader
 * manifest by tests. That makes an accidental profile drift a build failure —
 * and it did its job on 2026-08-18, failing the moment the installer manifest
 * was trimmed and this copy had not been.
 *
 * Regenerated with that trim. The public-alpha set now carries the six LTX 2.5
 * files the clip lane actually loads, which it never had: every 2.5 file had been
 * flagged OUTSIDE public alpha while the deleted 2.3 base was flagged inside, so
 * a fresh install fetched 27 GB the product never used and skipped the models it
 * renders every clip through.
 */

export const PUBLIC_ALPHA_MODEL_BASENAMES = new Set([
  "z_image_turbo_bf16.safetensors",
  "qwen_3_4b.safetensors",
  "ae.safetensors",
  "ltx-2.5-22b-ic-lora-ingredients-0.9.safetensors",
  "qwen_image_edit_2511_fp8mixed.safetensors",
  "qwen_2.5_vl_7b_fp8_scaled.safetensors",
  "qwen_image_vae.safetensors",
  "ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors",
  "gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors",
  "ltx-2.5-video-vae-bf16.safetensors",
  "ltx-2.5-audio-vae-bf16.safetensors",
  "ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0.safetensors",
]);

/** Exact files intentionally omitted by the legacy download --core profile. */
export const CORE_OMITTED_MODEL_BASENAMES = new Set([
  /* Slow Motion Control: full profile only until the dual-fps speed lane exists (2026-09-21). */
  "ltx-2.5-22b-lora-slow-motion-control-1.0.safetensors",
  "LTX-2.5-Licon-MSR-V1.safetensors",
  "qwen_image_edit_2511_fp8mixed.safetensors",
  "qwen_2.5_vl_7b_fp8_scaled.safetensors",
  "qwen_image_vae.safetensors",
  "gemma4_e2b_it_bf16.safetensors",
]);

/** Every basename in the 16-row checked-in downloader lock. */
export const LOCKED_MODEL_BASENAMES = new Set([
  /* The LTX 2.5 multi-subject-reference adapter (LiconStudio, 2026-08-14): the two-wisp lane's weight, preserved in the full profile until that lane is built and qualified (2026-09-03). */
  "LTX-2.5-Licon-MSR-V1.safetensors",
  /*
   * Slow Motion Control (Lightricks, added 2026-09-21). The ONE official LTX 2.5
   * LoRA this install was missing, found by diffing Hugging Face's
   * base_model:adapter:Lightricks/LTX-2.5 listing against models/loras rather
   * than against our own templates — which is the check nobody had run.
   *
   * It matters more than an extra effect: it turns PHYSICAL MOTION SPEED into a
   * value, and a quantity is the one thing this model reliably ignores in prose
   * (§8r/§8v direction-not-magnitude, §8bi order-not-timing). Its card is
   * explicit that it needs dual-fps wiring — motion_fps = frame_rate / speed,
   * playback held at 24 — and that "with a generic loader that ignores the speed
   * value you get a plain LoRA and none of the intended motion control". Our
   * graph drives conditioning, CreateVideo and the frame-count expression from
   * ONE fps, so the lane is a build, not a load.
   *
   * Full profile only until that lane exists, exactly as the MSR adapter above.
   */
  "ltx-2.5-22b-lora-slow-motion-control-1.0.safetensors",
  "z_image_turbo_bf16.safetensors",
  "qwen_3_4b.safetensors",
  "ae.safetensors",
  "ltx-2.5-22b-ic-lora-ingredients-0.9.safetensors",
  "qwen_image_edit_2511_fp8mixed.safetensors",
  "qwen_2.5_vl_7b_fp8_scaled.safetensors",
  "qwen_image_vae.safetensors",
  "ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors",
  "gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors",
  "ltx-2.5-video-vae-conv-bf16.safetensors",
  "ltx-2.5-video-vae-bf16.safetensors",
  "ltx-2.5-audio-vae-bf16.safetensors",
  "ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0.safetensors",
  "ltx-2.5-latent-temporal-upscaler-x2-bf16-1.0.safetensors",
  "ltx-2.5-duration-head-bf16.safetensors",
  "gemma4_e2b_it_bf16.safetensors",
]);

export const MODEL_PROFILES = new Set(["public-alpha", "full", "core"]);

export function missingModelDisposition(modelBasename, profile) {
  if (!MODEL_PROFILES.has(profile)) {
    throw new Error(`Unknown model profile: ${profile}`);
  }

  if (profile === "full") {
    return { level: "fail", reason: "required-by-full-profile" };
  }

  if (profile === "core") {
    if (CORE_OMITTED_MODEL_BASENAMES.has(modelBasename)) {
      return { level: "warn", reason: "omitted-by-legacy-core-profile" };
    }
    return { level: "fail", reason: "required-by-legacy-core-profile" };
  }

  if (PUBLIC_ALPHA_MODEL_BASENAMES.has(modelBasename)) {
    return { level: "fail", reason: "required-by-public-alpha-profile" };
  }
  if (LOCKED_MODEL_BASENAMES.has(modelBasename)) {
    return { level: "warn", reason: "outside-public-alpha-profile" };
  }

  // A newly referenced template model is not optional merely because nobody
  // classified it yet. Fail closed until the manifest declares its profile.
  return { level: "fail", reason: "unclassified-model" };
}
