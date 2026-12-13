

<img width="1910" height="898" alt="image" src="https://github.com/user-attachments/assets/6231b8d5-c24f-44d7-b605-005dd6ab1542" />


https://github.com/user-attachments/assets/af5c9f86-d362-46d8-a8e5-4a1414a5f793




# ZeroBandwidth Studio

**A local AI filmmaking studio and research workshop. Your machine, your models, your work.**

ZeroBandwidth Studio takes a piece from **brief → board → still → motion → edit → export** on your own NVIDIA hardware.
It is built on ComfyUI and LTX 2.5, with an AI Director that plans alongside you and never acts without your
confirmation. Every heavy operation goes through one resource guardian, a durable job ledger and generation receipts.
Nothing you make leaves your machine.

> **Status: pre-release.** This is the project's official home. The first source release has not been published yet,
> and its licence will be announced with it. The documentation below describes that release. Until then, join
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
