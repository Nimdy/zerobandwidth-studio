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
- **Generation Lab:** controlled LTX 2.5 experiments, comparisons and analysis. On a DGX Spark it also trains subject
  LoRAs.
- **Forensics Lab** (DGX Spark): evidence acquisition, isolated inspection, receipts and verifiable export.
- **Riemann Lab:** a workstation for the Riemann zeta function, with frozen and custom research protocols and
  exact-restore compression exports. It claims no proof of RH or GRH.
- **Signal Lab:** a small music engine with no samples and no GPU.

What is available, experimental, optional or unavailable is listed in [Capabilities](docs/guide/CAPABILITIES.md).

## Hardware

**NVIDIA DGX Spark** (primary, tested) or **NVIDIA RTX 5090** under WSL2 (its own policy, fewer features). Plan for
about 170 GB of required models, up to about 330 GB with optional groups, plus your own media. Details are in
[Hardware](docs/guide/HARDWARE.md) and [Models](docs/guide/MODELS.md); some models need their terms accepted on
Hugging Face.

## Install

```sh
bash scripts/zb-ready.sh                     # is this system ready? (sets up SSH for a split setup)
bash scripts/spark/setup-studio.sh --plan --all
```

Then follow the [installation guide](docs/INSTALL.md):
- staged installers and model reuse;
- the Director's GPU build and trainers;
- optional components, the first start, and upgrades with rollback.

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
- [Upgrades and backups](docs/guide/UPGRADING.md)
- [Troubleshooting and FAQ](docs/guide/TROUBLESHOOTING.md)
- [Releases](docs/releases/README.md) and the [changelog](CHANGELOG.md)

## Community

- [Discussions](https://github.com/Nimdy/zerobandwidth-studio/discussions): announcements, questions and support, ideas,
  showcase, R&D and scientific research, hardware and performance, developer discussions.
- [Issues](https://github.com/Nimdy/zerobandwidth-studio/issues/new/choose): bug reports, feature requests and
  installation problems, each with a form.
- [Roadmap](ROADMAP.md) and its [project board](https://github.com/users/Nimdy/projects/10).
- [Contributing](CONTRIBUTING.md), [Support](SUPPORT.md), [Code of Conduct](CODE_OF_CONDUCT.md).

Your projects, media, trained models and research data are yours. The application ships without anyone else's
projects, history or results.
