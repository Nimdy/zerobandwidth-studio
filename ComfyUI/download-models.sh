#!/usr/bin/env bash
# Download or verify the selected locked model profile in the WSL install's OWN
# models dir (~/ComfyUI/models) — self-contained, no dependency on
# any Windows/Comfy-Desktop shared folder. Idempotent: an existing file is accepted
# only when its byte length and SHA-256 match this checked-in lock. URLs were
# HEAD-verified 2026-07-06; the hashes below were measured from the locally
# installed artifacts on 2026-07-15. That locks the observed bytes; it does not
# by itself prove upstream provenance or model quality.
#
#   ./ComfyUI/download-models.sh              public-alpha dependencies (default)
#   ./ComfyUI/download-models.sh --public-alpha  same profile, explicitly
#   ./ComfyUI/download-models.sh --full       every preserved locked artifact
#   ./ComfyUI/download-models.sh --core       legacy reduced profile (not alpha-qualified)
#   ./ComfyUI/download-models.sh --verify-only  verify local bytes; never use the network
#
# Both model downloaders share scripts/huggingface-credentials.py:
# HF_TOKEN > literal repo .env.local > HF_TOKEN_PATH > HF_HOME/token >
# XDG_CACHE_HOME/huggingface/token (default ~/.cache/huggingface/token).
# --verify-only never reads credentials. Authentication is not license acceptance.
# Get a token at https://huggingface.co/settings/tokens (a "Read" token is enough).
# Z-Image (z_image_turbo_bf16, qwen_3_4b, ae) is ungated. Its old source,
# Comfy-Org/z_image_ComfyUI, answers 404 even to an authorized token (2026-11-05);
# Comfy-Org/Z-Image-Turbo serves the identical bytes (same sha256 and length, checked
# by HEAD), so those rows now pin that repository at 6fc90a3b1b65.
# Lightricks/LTX-2.5 rows pin 49b093a3 (2026-11-06). The Gemma 4 12B int8 text encoder
# is the one file that differs from the earlier ce298b12 pin: the vendor replaced it on
# 2026-08-17, and the replacement (15372969374 bytes, sha256 6ce688a0...) is the
# identity every LTX package model manifest in lib/comfy already requires. The other
# seven rows were checked byte-identical at 49b093a3 by authenticated HEAD.
# The token only authenticates; you must ALSO click Agree on each gated repo while
# signed in as that account:
#   - LTX 2.5     → https://huggingface.co/Lightricks/LTX-2.5
#   - the Ingredients IC-LoRA → Lightricks/LTX-2.5-22b-IC-LoRA-Ingredients.
#     MOVED OFF 2.3 ON 2026-09-18. The 2.3-trained adapter was kept deliberately
#     while it was the only one published, and was run on the 2.5 transformer.
#     Lightricks have since released the 2.5 adapter: same 960 tensors, identical
#     key names and shapes, so it is a drop-in. The 2.3 file is the last 2.3
#     artifact this install needed, and nothing needs it now.
#     NOTE the bundled node pack still ships an example workflow under
#     example_workflows/2.5/ that names the 2.3 file. That example is stale, not
#     a statement that 2.3 is correct for 2.5.
# Ungated (gemma, qwen-edit) need no token.
# IC-LoRA repos + files verified via HF API 2026-07-07; LTX 2.5 gating 2026-08-14.
#
# TRIMMED 2026-08-18. Twenty-two rows were removed with their local files, and
# 136.5 GB came back: both LTX 2.3 base checkpoints, the 2.3 distilled LoRAs, the
# 2.3 spatial upscaler, every 2.3 IC-LoRA EXCEPT ingredients, the Gemma 3 text
# encoder those 2.3 graphs used, both WAN diffusion models with their VAEs and
# umt5 encoder, the WAN speed LoRA, wav2vec2 (WAN speech-to-video), SAM3, and the
# Z-Image pose ControlNet. LTX 2.3 is deleted from this product and WAN, SAM3 and
# pose control are paused with no 2.5 graphs; nothing the app renders through
# loaded any of them. Verified per file against the four live templates before
# deletion, not inferred from the names.
#
# `ltx-2.3-22b-dev-fp8` had been marked PUBLIC-ALPHA-REQUIRED, which had been
# false since 2.3 was deleted — a 27 GB download the installer demanded and the
# product never used.
#
# Public alpha admits twelve declared dependencies: three Z-Image files, three
# Qwen Character files, and the six the LTX 2.5 clip lane loads — the distilled
# transformer, the Gemma 4 text encoder, both VAEs, the spatial upscaler, and the
# Ingredients IC-LoRA. Full preserves the sixteen locked artifacts remaining after
# the 2026-08-18 trim. Core is a legacy, reduced compatibility profile and does
# not qualify a public-alpha install.
#
# CORRECTED 2026-08-18 with the trim: every LTX 2.5 file had been flagged OUTSIDE
# public alpha while Qwen was inside, which dated from when 2.3 was the clip lane.
# A fresh public-alpha install would have fetched Qwen and skipped the models the
# product renders every clip through — verified by running --verify-only and
# watching the whole 2.5 lane report "skip (outside public alpha)".
set -uo pipefail

MODELS="${COMFY_MODELS_DIR:-$HOME/ComfyUI/models}"
MODEL_PROFILE="public-alpha"
PROFILE_WAS_EXPLICIT=0
VERIFY_ONLY=0
for argument in "$@"; do
  case "$argument" in
    --public-alpha|--full|--core)
      if [ "$PROFILE_WAS_EXPLICIT" = "1" ]; then
        echo "Choose exactly one model profile: --public-alpha, --full, or --core." >&2
        exit 2
      fi
      MODEL_PROFILE="${argument#--}"
      PROFILE_WAS_EXPLICIT=1
      ;;
    --verify-only) VERIFY_ONLY=1 ;;
    *) echo "Unknown argument: $argument (expected one model profile and/or --verify-only)." >&2; exit 2 ;;
  esac
done
REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"
CREDENTIAL_HELPER="$REPO_DIR/scripts/huggingface-credentials.py"
HF=""
# Never trace credentials or read them for offline verification.
set +x
if [ "$VERIFY_ONLY" = 0 ]; then
  HF="$(python3 "$CREDENTIAL_HELPER" --repo-dir "$REPO_DIR")" || exit 1
  export HF_TOKEN="$HF"
fi
download_model() {
  local diagnostic result=0
  diagnostic="$(umask 077; mktemp "${TMPDIR:-/tmp}/zb-model-curl.XXXXXX")" || return 1
  if [ -n "$HF" ]; then
    curl --config - "$@" < <(python3 "$CREDENTIAL_HELPER" --curl-config) >"$diagnostic" 2>&1 || result=$?
  else
    curl "$@" >"$diagnostic" 2>&1 || result=$?
  fi
  python3 "$CREDENTIAL_HELPER" --redact < "$diagnostic" >&2 || result=1
  rm -f -- "$diagnostic"
  return "$result"
}
say() { printf "\n\033[36m▸ %s\033[0m\n" "$*"; }
sha256_file() {
  # Full verification reads well over 100 GiB. Keep it below interactive and
  # render I/O on the qualified Linux/WSL host, with a portable fallback.
  if command -v ionice >/dev/null 2>&1 && command -v nice >/dev/null 2>&1; then
    ionice -c3 nice -n 19 sha256sum -- "$1" 2>/dev/null && return
  fi
  sha256sum -- "$1"
}

# subpath | url | gated(0/1) | legacy-core-optional(0/1) |
# public-alpha-required(0/1) | expected bytes | expected SHA-256
#
# The SHA-256 is authoritative. The four remaining ungated rows use immutable
# Hugging Face commits independently verified on 2026-07-15: both the `main` alias
# and pinned URL returned the same x-repo-commit, x-linked-size and x-linked-etag
# matching this lock. Twelve gated rows remain on `resolve/main` until an
# authorized HF token can prove the same metadata; their local byte locks still
# fail closed. Never infer a repository revision from the file hash.
MANIFEST=$(cat <<'EOF'
diffusion_models/z_image_turbo_bf16.safetensors|https://huggingface.co/Comfy-Org/Z-Image-Turbo/resolve/6fc90a3b1b653e935a0d175e260736de25b84df5/split_files/diffusion_models/z_image_turbo_bf16.safetensors|0|0|1|12309866400|2407613050b809ffdff18a4ac99af83ea6b95443ecebdf80e064a79c825574a6
text_encoders/qwen_3_4b.safetensors|https://huggingface.co/Comfy-Org/Z-Image-Turbo/resolve/6fc90a3b1b653e935a0d175e260736de25b84df5/split_files/text_encoders/qwen_3_4b.safetensors|0|0|1|8044982048|6c671498573ac2f7a5501502ccce8d2b08ea6ca2f661c458e708f36b36edfc5a
vae/ae.safetensors|https://huggingface.co/Comfy-Org/Z-Image-Turbo/resolve/6fc90a3b1b653e935a0d175e260736de25b84df5/split_files/vae/ae.safetensors|0|0|1|335304388|afc8e28272cd15db3919bacdb6918ce9c1ed22e96cb12c4d5ed0fba823529e38
loras/ltx-2.5-22b-ic-lora-ingredients-0.9.safetensors|https://huggingface.co/Lightricks/LTX-2.5-22b-IC-LoRA-Ingredients/resolve/main/ltx-2.5-22b-ic-lora-ingredients-0.9.safetensors|1|0|1|1308787472|ff873a5beada3c579a8137c7c53343916f78bcc9a529ba910143073fe8715e95
diffusion_models/qwen_image_edit_2511_fp8mixed.safetensors|https://huggingface.co/Comfy-Org/Qwen-Image-Edit_ComfyUI/resolve/e9e85de74a8f48c1e3e2656617626348675a2f21/split_files/diffusion_models/qwen_image_edit_2511_fp8mixed.safetensors|0|1|1|20533762817|c9fdc158e46d3b61ef75f21ae866ca2fe808bf4a53643120d1c1e87c19280a4e
text_encoders/qwen_2.5_vl_7b_fp8_scaled.safetensors|https://huggingface.co/Comfy-Org/Qwen-Image_ComfyUI/resolve/46839d338df81ce625d5fae27d7e370314c0fbc9/split_files/text_encoders/qwen_2.5_vl_7b_fp8_scaled.safetensors|0|1|1|9384670680|cb5636d852a0ea6a9075ab1bef496c0db7aef13c02350571e388aea959c5c0b4
vae/qwen_image_vae.safetensors|https://huggingface.co/Comfy-Org/Qwen-Image_ComfyUI/resolve/46839d338df81ce625d5fae27d7e370314c0fbc9/split_files/vae/qwen_image_vae.safetensors|0|1|1|253806246|a70580f0213e67967ee9c95f05bb400e8fb08307e017a924bf3441223e023d1f
diffusion_models/ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors|https://huggingface.co/Lightricks/LTX-2.5/resolve/49b093a39c19169a8a81721dcc541e07e945232f/diffusion_models/ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors|1|0|1|21504034224|c4279eeff115cbeaca494bd2183e7d768c38fe85a184dc6afbb7159157c44334
text_encoders/gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors|https://huggingface.co/Lightricks/LTX-2.5/resolve/49b093a39c19169a8a81721dcc541e07e945232f/text_encoders/gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors|1|0|1|15372969374|6ce688a0aa98a5fa36a9f1e6c3f42152a498cc2b53ee8c15674c64244f91487f
vae/ltx-2.5-video-vae-conv-bf16.safetensors|https://huggingface.co/Lightricks/LTX-2.5/resolve/49b093a39c19169a8a81721dcc541e07e945232f/vae/ltx-2.5-video-vae-conv-bf16.safetensors|1|0|0|1452269922|685b06ee3d9b2039647698fc4ea33175112462fc374e2777312c907897dfce8d
vae/ltx-2.5-video-vae-bf16.safetensors|https://huggingface.co/Lightricks/LTX-2.5/resolve/49b093a39c19169a8a81721dcc541e07e945232f/vae/ltx-2.5-video-vae-bf16.safetensors|1|0|1|1472223346|847e14ca7f3355debca0cea4eaa24ac0fbcdf0061da054ac89ca638a869ddba3
vae/ltx-2.5-audio-vae-bf16.safetensors|https://huggingface.co/Lightricks/LTX-2.5/resolve/49b093a39c19169a8a81721dcc541e07e945232f/vae/ltx-2.5-audio-vae-bf16.safetensors|1|0|1|364866540|c52733d37f6a7fb7949c3dc0fb468c6cb2169e4d836983a73babb9f0d54837a5
latent_upscale_models/ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0.safetensors|https://huggingface.co/Lightricks/LTX-2.5/resolve/49b093a39c19169a8a81721dcc541e07e945232f/latent_upscale_models/ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0.safetensors|1|0|1|995778752|eb5a71fe4068ee87ccdb1c3aa635e547ca76bd2d30ae20ae889f2c325c0677e8
latent_upscale_models/ltx-2.5-latent-temporal-upscaler-x2-bf16-1.0.safetensors|https://huggingface.co/Lightricks/LTX-2.5/resolve/49b093a39c19169a8a81721dcc541e07e945232f/latent_upscale_models/ltx-2.5-latent-temporal-upscaler-x2-bf16-1.0.safetensors|1|0|0|261944000|2bc3300f2b3c3c1834d72164fbf13a3b9fd73e5a741e8a2c3f4035f89a75c3fe
model_patches/ltx-2.5-duration-head-bf16.safetensors|https://huggingface.co/Lightricks/LTX-2.5/resolve/49b093a39c19169a8a81721dcc541e07e945232f/model_patches/ltx-2.5-duration-head-bf16.safetensors|1|0|0|3843690|2ec71e4206ed365d015f00c05a48caccfb0ee862986809d06ae376c09f5d9190
text_encoders/gemma4_e2b_it_bf16.safetensors|https://huggingface.co/Comfy-Org/gemma-4/resolve/30fa69cbd0868b551dbb7741c45975f0c4b724df/text_encoders/gemma4_e2b_it_bf16.safetensors|0|1|0|10278774160|dcc3c8d27be2db2ef38b78d564ebfa1e92eb24665ed2751f2983275f03a067c8
loras/LTX-2.5-Licon-MSR-V1.safetensors|https://huggingface.co/LiconStudio/LTX-2.5-Multiple-Subject-Reference/resolve/013109bb28a2e13f9643e2c238d5d6efb4371f99/LTX-2.5-Licon-MSR-V1.safetensors|0|1|0|1308840536|d45cedd720e5819ccbe200a4b0ae01f7ae0e0d2966d700a24ebd4c7739515d4f
loras/ltx-2.5-22b-lora-slow-motion-control-1.0.safetensors|https://huggingface.co/Lightricks/LTX-2.5-22b-LoRA-Slow-Motion-Control/resolve/c7a014b985023874de6000fc791b959dbd46a0a8/ltx-2.5-22b-lora-slow-motion-control-1.0.safetensors|1|1|0|654474448|59d2b02bec69cdaf7d06ae297b9408c6a210919de0020938fa455e8df49cfad3
EOF
)

if [ -n "${MODEL_ARTIFACT_MANIFEST_FILE:-}" ]; then
  if ! MANIFEST=$(cat -- "$MODEL_ARTIFACT_MANIFEST_FILE"); then
    echo "Cannot read MODEL_ARTIFACT_MANIFEST_FILE: $MODEL_ARTIFACT_MANIFEST_FILE" >&2
    exit 2
  fi
fi

fail=0
say "$([ "$VERIFY_ONLY" = "1" ] && echo "Verifying" || echo "Downloading") $MODEL_PROFILE models → $MODELS  (SHA-256 locked)"
while IFS='|' read -r sub url gated legacy_optional alpha_required expected_bytes expected_sha extra; do
  [ -z "$sub" ] && continue
  if [ -n "${extra:-}" ] \
    || ! [[ "$gated" =~ ^[01]$ && "$legacy_optional" =~ ^[01]$ && "$alpha_required" =~ ^[01]$ ]] \
    || ! [[ "$expected_bytes" =~ ^[1-9][0-9]*$ ]] \
    || ! [[ "$expected_sha" =~ ^[a-f0-9]{64}$ ]]; then
    echo "  ✗ INVALID LOCK ROW: $sub"; fail=1; continue
  fi
  if [ "$MODEL_PROFILE" = "public-alpha" ] && [ "$alpha_required" = "0" ]; then
    echo "  ⤵ skip (outside public alpha): $sub"
    continue
  fi
  if [ "$MODEL_PROFILE" = "core" ] && [ "$legacy_optional" = "1" ]; then
    echo "  ⤵ skip (legacy core optional): $sub"
    continue
  fi
  dest="$MODELS/$sub"
  if [ -f "$dest" ]; then
    actual_bytes=$(stat -c%s "$dest" 2>/dev/null || echo 0)
    if [ "$actual_bytes" != "$expected_bytes" ]; then
      echo "  ✗ BYTE-LENGTH DRIFT: $sub (expected $expected_bytes, found $actual_bytes; existing file left untouched)"
      fail=1; continue
    fi
    actual_sha=$(sha256_file "$dest" 2>/dev/null | awk '{print $1}')
    if [ "$actual_sha" = "$expected_sha" ]; then
      echo "  ✓ verified: $sub"; continue
    fi
    echo "  ✗ SHA-256 DRIFT: $sub (expected $expected_sha, found ${actual_sha:-unreadable}; existing file left untouched)"
    fail=1; continue
  fi
  if [ "$VERIFY_ONLY" = "1" ]; then
    echo "  ✗ MISSING: $sub"
    fail=1; continue
  fi
  if [ "$gated" = "1" ] && [ -z "$HF" ]; then
    echo "  ✗ GATED, no HF_TOKEN: $sub"
    echo "      → export HF_TOKEN, set it in .env.local, or use hf auth login; accept the repo's"
    echo "        license at huggingface.co while signed in, then re-run."
    fail=1; continue
  fi
  mkdir -p "$(dirname "$dest")"
  partial="$dest.partial"
  echo "  ⤓ $sub  ($(awk "BEGIN{printf \"%.1f\", $expected_bytes/1073741824}")GB)"
  if download_model -fL --retry 3 -C - -o "$partial" "$url"; then
    actual_bytes=$(stat -c%s "$partial" 2>/dev/null || echo 0)
    actual_sha=$(sha256_file "$partial" 2>/dev/null | awk '{print $1}')
    if [ "$actual_bytes" = "$expected_bytes" ] && [ "$actual_sha" = "$expected_sha" ]; then
      mv -- "$partial" "$dest"
      echo "    ✓ downloaded and SHA-256 verified"
    else
      echo "    ✗ ARTIFACT MISMATCH: expected $expected_bytes bytes / $expected_sha; received $actual_bytes bytes / ${actual_sha:-unreadable}"
      rm -f -- "$partial"
      fail=1
    fi
  else
    echo "    ✗ FAILED: $sub (partial download retained for an explicit retry)"; fail=1
  fi
done <<< "$MANIFEST"

if [ "$fail" = "0" ]; then say "All models present ✓"; else say "Some models missing — see ✗ above"; fi
exit $fail
