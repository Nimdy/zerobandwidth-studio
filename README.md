

<img width="1910" height="898" alt="image" src="https://github.com/user-attachments/assets/6231b8d5-c24f-44d7-b605-005dd6ab1542" />


https://github.com/user-attachments/assets/af5c9f86-d362-46d8-a8e5-4a1414a5f793




# ZeroBandwidth Studio

**A local AI filmmaking studio and research workshop. Your machine, your models, your work.**

[![Video: LTX 2.5](https://img.shields.io/badge/Video-LTX%202.5-6d28d9)](https://huggingface.co/Lightricks/LTX-2.5)
[![Engine: ComfyUI](https://img.shields.io/badge/Engine-ComfyUI-2563eb)](https://github.com/Comfy-Org/ComfyUI)
[![Stills: FLUX.2 klein](https://img.shields.io/badge/Stills-FLUX.2%20klein-0f766e)](https://huggingface.co/black-forest-labs/FLUX.2-klein-4B)
[![Sketches: Z-Image](https://img.shields.io/badge/Sketches-Z--Image-0f766e)](https://huggingface.co/Tongyi-MAI/Z-Image-Turbo)
[![Director: Qwen3](https://img.shields.io/badge/Director-Qwen3-b45309)](https://huggingface.co/Qwen)
[![Runs on: DGX Spark](https://img.shields.io/badge/Runs%20on-DGX%20Spark-4d7c0f)](docs/guide/HARDWARE.md)
[![Licence: AGPL-3.0-only](https://img.shields.io/badge/Licence-AGPL--3.0--only-374151)](LICENSING.md)

ZeroBandwidth Studio takes a piece from **brief → board → still → motion → edit → export** on your own NVIDIA hardware.
It is built on ComfyUI and LTX 2.5, with an AI Director that plans alongside you and never acts without your
confirmation. Every heavy operation goes through one resource guardian, a durable job ledger and generation receipts.
Nothing you make leaves your machine.

> **Status: first source release, [v0.1.0](docs/releases/v0.1.0.md)** (2026-12-13). The Studio's own code is
> licensed under `AGPL-3.0-only`; some parts and the models keep their own terms ([LICENSING.md](LICENSING.md)).
> Install a release tag, never an arbitrary commit. Join
> [Discussions](https://github.com/Nimdy/zerobandwidth-studio/discussions) and follow the [roadmap](ROADMAP.md).

## What it does

- **Studio:** one workspace per project: Brief, Look, References, Board, Still, Motion and Edit.
  - You preview the exact words and images before any still is drawn. Nothing hidden is added to your prompts.
  - LTX 2.5 animates the still you adopt.
  - The editor exports the cut with the song, ambience and voiceover.
- **AI Director:** plans a Film from a story or a song (scenes, looks, cast, places, board). It proposes changes in
  conversation, and anything that writes is shown to you first. The **Director Brain** records every turn.
- **Generation Lab:** controlled LTX 2.5 experiments, comparisons and analysis. It also trains subject LoRAs.
- **Forensics Lab:** evidence acquisition, isolated inspection, receipts and verifiable export.
- **Riemann Lab:** a workstation for the Riemann zeta function, with frozen and custom research protocols and
  exact-restore compression exports. It claims no proof of RH or GRH.
- **Signal Lab:** a small music engine with no samples and no GPU.

What is available, experimental, optional or unavailable is listed in [Capabilities](docs/guide/CAPABILITIES.md).

## Built with

| Job | Tool |
| --- | --- |
| Video, and the experimental sound generated with it | [LTX 2.5](https://huggingface.co/Lightricks/LTX-2.5) by Lightricks |
| Running the image and video models | [ComfyUI](https://github.com/Comfy-Org/ComfyUI) |
| Shot stills | [FLUX.2 klein 4B](https://huggingface.co/black-forest-labs/FLUX.2-klein-4B) by Black Forest Labs |
| Sketches, concept pictures and character portraits | [Z-Image Turbo](https://huggingface.co/Tongyi-MAI/Z-Image-Turbo) by Tongyi-MAI |
| AI Director: chat, reading pictures and planning | [Qwen3, Qwen3-VL and Qwen3.6](https://huggingface.co/Qwen), run locally with [llama.cpp](https://github.com/ggml-org/llama.cpp) |
| Editing and export | [FFmpeg](https://ffmpeg.org) |

[Models](docs/guide/MODELS.md) lists every model, its source and where to read its terms. ZeroBandwidth Studio is an
independent project. It is not affiliated with, sponsored by or endorsed by the makers of these tools; their names
belong to their owners ([TRADEMARKS.md](TRADEMARKS.md)).

## Hardware

This release supports the **NVIDIA DGX Spark** (GB10) running **NVIDIA DGX OS**. Other GPUs are not supported by this
release ([Hardware](docs/guide/HARDWARE.md)).

Plan for about 130 GB of required models, up to about 300 GB with the optional groups, plus your own media: keep at
least 500 GB free. Some models need their terms accepted on Hugging Face ([Models](docs/guide/MODELS.md)).

## Install

The [installation guide](docs/INSTALL.md) takes a clean DGX OS through every step. In outline:

1. Install the system packages and Node 22.22.2 with nvm.
2. Clone this repository into `~/work/zb-studio/zerobandwidth-studio` and check out a release tag.
3. Check the machine: `bash scripts/zb-ready.sh --check`.
4. Install in stages, logging in to Hugging Face after the first stage:

   ```sh
   bash scripts/spark/setup-studio.sh --plan
   bash scripts/spark/setup-studio.sh --comfy
   ~/work/zb-studio/ComfyUI/venv/bin/hf auth login
   bash scripts/spark/setup-studio.sh --qa --app --ai --models --trainers --build --services
   ```

5. Start it with `bash scripts/spark/up-studio.sh`, and open it through an SSH tunnel.

Nothing starts at boot: after a reboot, run `bash scripts/spark/up-studio.sh` again. Upgrades are one command with a
rollback, and uninstalling is a documented manual procedure ([Upgrades](docs/guide/UPGRADING.md)).

## Security

ZeroBandwidth Studio is a **local, single-operator application with no login**. Keep it on `127.0.0.1` and reach a
remote machine only through an SSH tunnel. Never expose it to the Internet. Read [SECURITY.md](SECURITY.md), which
also explains how to report a vulnerability privately.

## Documentation

[Documentation index](docs/guide/README.md):
- [Getting started](docs/guide/GETTING_STARTED.md)
- [Installation](docs/INSTALL.md)
- [Hardware](docs/guide/HARDWARE.md)
- [Models](docs/guide/MODELS.md)
- [Capabilities](docs/guide/CAPABILITIES.md)
- [Configuration, upgrades, backups and uninstalling](docs/guide/UPGRADING.md)
- [Troubleshooting and FAQ](docs/guide/TROUBLESHOOTING.md)
- [Releases](docs/releases/README.md) and the [changelog](CHANGELOG.md)

## Community

### Help wanted: better pipelines, more hardware

I have taken ZeroBandwidth Studio as far as I can on my own for this first public release. It runs on one machine, the
NVIDIA DGX Spark. If you like it, please help me make it better. The goal is a studio that also runs well on more
modest gear, and that is where help matters most:

- **Lower-end hardware.** Try models, quantized weights and settings on the GPU you have. Share what fits, what breaks,
  how long it takes and how much memory it needs. A configuration nobody has qualified is not supported yet; shared
  results are how it gets there.
- **Better pipelines.** Propose improvements to any stage (still, motion, edit, export): a workflow, a model, a
  setting. Bring the evidence: your hardware, your settings, and before-and-after results.
- **Research.** Bring R&D and scientific research ideas.

Post them in [Discussions](https://github.com/Nimdy/zerobandwidth-studio/discussions). Good results shape the
[roadmap](ROADMAP.md).

### Where to go

- [Discussions](https://github.com/Nimdy/zerobandwidth-studio/discussions): announcements, questions and support, ideas,
  showcase, R&D and scientific research, hardware and performance, developer discussions.
- [Issues](https://github.com/Nimdy/zerobandwidth-studio/issues/new/choose): bug reports, feature requests and
  installation problems, each with a form.
- [Roadmap](ROADMAP.md) and its [project board](https://github.com/users/Nimdy/projects/10).
- [Contributing](CONTRIBUTING.md), [Support](SUPPORT.md), [Code of Conduct](CODE_OF_CONDUCT.md). Issues, discussions
  and bug reports are welcome; external code contributions are closed until the Contributor License Agreement is
  final.

Your projects, media, trained models and research data are yours. The application ships without anyone else's
projects, history or results.
