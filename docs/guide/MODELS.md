# Models: what is needed, where it comes from, and its terms

ZeroBandwidth Studio downloads no model on its own while it runs. The installer's `--models` and `--ai` stages fetch
each model from a pinned revision, check its size and SHA-256, and **reuse a file that is already present with the
right bytes**. A file with different bytes is reported and never overwritten.

**Licences are each model's own.** ZeroBandwidth Studio does not license any model to you. Read each repository's
model card and licence before you download, and follow its terms for your use.

## Access: log in and accept the terms

Some repositories are **gated**. Before `--models`:

1. Create a *Read* token at https://huggingface.co/settings/tokens.
2. On the DGX, after the installer's `--comfy` stage, log in with the command-line tool that stage installed:

   ```sh
   ~/work/zb-studio/ComfyUI/venv/bin/hf auth login
   ~/work/zb-studio/ComfyUI/venv/bin/hf auth whoami
   ```

   Do not `pip install huggingface_hub` system-wide. Ubuntu 24.04 refuses it, and the Studio does not need it. The
   token is stored in `~/.cache/huggingface/token`. The installers read it there and never put it on a command line.
3. Signed in to huggingface.co as the same account, open each gated repository and accept its terms:
   - `Lightricks/LTX-2.5`
   - `Lightricks/LTX-2.5-22b-IC-LoRA-Ingredients`
   - `Lightricks/LTX-2.5-22b-IC-LoRA-Clean-Plate`
   - `Lightricks/LTX-2.5-22b-IC-LoRA-Colorization`
   - `Lightricks/LTX-2.5-22b-IC-LoRA-Day-To-Night`
   - `Lightricks/LTX-2.5-22b-IC-LoRA-Deblur`
   - `Lightricks/LTX-2.5-22b-IC-LoRA-Decompression`
   - `Lightricks/LTX-2.5-22b-IC-LoRA-Pixel-Spatial-Upscaler`
   - `Lightricks/LTX-2.5-22b-IC-LoRA-Water-Simulation`
   - `Lightricks/LTX-2.5-22b-LoRA-Cinemagraph`
   - `Lightricks/LTX-2.5-22b-LoRA-Slow-Motion-Control`

   Each one is at `https://huggingface.co/<name>`. The other repositories below are open.

If a download fails with **403**, or says `gated?`, that account has not accepted that repository's terms. Accept them
and run the stage again. Files already downloaded are kept.

## Required (DGX Spark)

Installed by `bash scripts/spark/setup-studio.sh --models`, except the Director's models, which `--ai` installs.

| Purpose | Source (Hugging Face) | Access | Size (about) |
| --- | --- | --- | --- |
| LTX 2.5 video: distilled transformer (INT8), Gemma text encoder (INT8), video and audio VAEs, latent upscalers, duration head | `Lightricks/LTX-2.5` | **Gated** | 41 GB |
| LTX 2.5 IC-LoRAs and LoRAs: Ingredients, Clean Plate, Colorization, Day-to-Night, Deblur, Decompression, Pixel Upscaler, Water Simulation, Cinemagraph | `Lightricks/LTX-2.5-22b-IC-LoRA-*`, `Lightricks/LTX-2.5-22b-LoRA-Cinemagraph` | **Gated** | 6 GB |
| Slow motion control | `Lightricks/LTX-2.5-22b-LoRA-Slow-Motion-Control` | **Gated** | 0.7 GB |
| Multiple-subject reference (MSR) | `LiconStudio/LTX-2.5-Multiple-Subject-Reference` | Open | 1.3 GB |
| Stills: FLUX.2 klein 4B (and base), Qwen3 4B text encoder, FLUX.2 VAE | `Comfy-Org/vae-text-encorder-for-flux-klein-4b` | Open | 24 GB |
| Z-Image (stills, sketches) and its VAE | `Comfy-Org/Z-Image-Turbo`, `Comfy-Org/z_image` | Open | 25 GB (shares the Qwen3 4B encoder above) |
| The Director: chat (Qwen3 4B Instruct), picture reader (Qwen3-VL 8B and projector), planner (Qwen3.6 35B-A3B), as GGUF | `unsloth/…-GGUF` repositories | Open | 31 GB |

Required in total: about **130 GB** (about 98 GB in `~/work/zb-studio/ComfyUI/models` and about 31 GB in
`~/cockpit-brain/models`).

Check what is installed without downloading anything. The first command re-reads about 63 GB to check the shared
set's hashes, so it takes a while:

```sh
cd ~/work/zb-studio/zerobandwidth-studio
COMFY_MODELS_DIR="$HOME/work/zb-studio/ComfyUI/models" bash ComfyUI/download-models.sh --core --verify-only
bash scripts/spark/fetch-models.sh --check
bash brain/setup.sh --verify
bash brain/setup-vlm.sh --verify
bash brain/setup-planner.sh --verify
```

## Optional groups

`bash scripts/spark/fetch-models.sh <group>` installs one group. `bash scripts/spark/fetch-models.sh --all` installs
every group. Run them from `~/work/zb-studio/zerobandwidth-studio`, after the login above.

| Group | Contents | Size (about) | Needed for |
| --- | --- | --- | --- |
| `ltx25-dev` | LTX 2.5 dev transformer (INT8) and the distilled LoRA | 30 GB | The Lab's LTX 2.5 Dev lanes; training (ai-toolkit) |
| `ltx25-dev-bf16` | LTX 2.5 dev transformer (BF16) | 42 GB | Training (ltx-trainer) |
| `ltx25-bf16` | Distilled transformer and Gemma encoder in BF16 | 68 GB | BF16 lanes; training (ltx-trainer) |
| `sketch-bakeoff` (its optional rows) | Qwen-Image 2512, its encoder and VAE | 30 GB | Comparison sketch engines |

All optional groups together: about **171 GB**. With the required models, about **300 GB**.

**Training** (`setup-studio.sh --trainers`) needs `ltx25-dev`, `ltx25-dev-bf16` and `ltx25-bf16`, about 141 GB. Without
them the trainers stage installs nothing and reports `SKIPPED trainers`
([INSTALL.md §4.8](../INSTALL.md#48-subject-training-optional)).

## Your own trained models

LoRAs you train in the Lab are yours. They stay in your ComfyUI `models/loras/cockpit/` folder and your trainer runs
folder. Back them up: they are not in any download list ([UPGRADING.md](UPGRADING.md#backups)).
