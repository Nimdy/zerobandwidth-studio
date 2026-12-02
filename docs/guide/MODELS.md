# Models: what is needed, where it comes from, and its terms

ZeroBandwidth Studio downloads no model on its own at run time. The installer's `--models` and `--ai` stages fetch
each model from a pinned revision, check its size and SHA-256, and **reuse a file that is already present with the
right bytes**. A file with different bytes is reported and never overwritten.

**Licences are each model's own.** ZeroBandwidth Studio does not license any model to you. Read each repository's
model card and licence before you download, and follow its terms for your use. Some repositories are **gated**: sign
in to Hugging Face, accept the terms on the repository's page, then run `hf auth login` on the machine.

## Required (DGX Spark)

| Purpose | Source (Hugging Face) | Access | Size (about) |
| --- | --- | --- | --- |
| LTX 2.5 video: distilled transformer (INT8), Gemma text encoder (INT8), video and audio VAEs, latent upscalers, duration head | `Lightricks/LTX-2.5` | **Gated**: accept Lightricks' LTX-2 terms | about 41 GB |
| LTX 2.5 IC-LoRAs and LoRAs: Ingredients, Clean Plate, Colorization, Day-to-Night, Deblur, Decompression, Pixel Upscaler, Water Simulation, Cinemagraph | `Lightricks/LTX-2.5-22b-IC-LoRA-*`, `Lightricks/LTX-2.5-22b-LoRA-Cinemagraph` | **Gated** | about 6 GB |
| Slow motion control | `Lightricks/LTX-2.5-22b-LoRA-Slow-Motion-Control` | **Gated** | about 0.7 GB |
| Multiple-subject reference (MSR) | `LiconStudio/LTX-2.5-Multiple-Subject-Reference` | Open | about 1.3 GB |
| Stills on the DGX Spark: FLUX.2 klein 4B (and base), Qwen3 4B text encoder, FLUX.2 VAE | `Comfy-Org/vae-text-encorder-for-flux-klein-4b` | Open | about 24 GB |
| Z-Image (stills, sketches), with its encoder and VAE | `Comfy-Org/Z-Image-Turbo`, `Comfy-Org/z_image` | Open | about 25 GB (shares the Qwen3 4B encoder above) |
| The Director: chat (Qwen3 4B Instruct), vision critic (Qwen3-VL 8B and projector), planner (Qwen3.6 35B-A3B) as GGUF | `unsloth/…-GGUF` repositories | Open | about 31 GB |

Required in total, as installed on a DGX Spark: about **170 GB**.

## Optional groups

`bash scripts/spark/fetch-models.sh <group>` installs a group, or `--all` installs every one.

| Group | Contents | Needed for |
| --- | --- | --- |
| `ltx25-dev` | LTX 2.5 dev transformer (INT8), distilled LoRA | The Lab's LTX 2.5 Dev lanes; ai-toolkit training |
| `ltx25-dev-bf16` | LTX 2.5 dev transformer (BF16, 42 GB) | ltx-trainer training |
| `ltx25-bf16` | Distilled transformer and Gemma encoder in BF16 (68 GB) | BF16 lanes; ltx-trainer training |
| `sketch-bakeoff` (optional rows) | Qwen-Image 2512 and its encoder | Comparison sketch engines |

The RTX 5090 uses its own model set (`bash ComfyUI/download-models.sh --public-alpha`). It includes Qwen Image Edit for
stills, which the DGX Spark does not use.

## Your own trained models

LoRAs you train in the Lab are yours. They stay in your ComfyUI `models/loras/` folder and your trainer runs folder.
Back them up: they are not in any download list.

If a download fails with **403**, the repository is gated and your account has not accepted its terms. Accept them on
the website and run the stage again; files already downloaded are kept.
