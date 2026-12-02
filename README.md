# ZeroBandwidth Studio

**A local AI filmmaking studio and research workshop. Your machine, your models, your work.**

ZeroBandwidth Studio takes a piece from **brief → board → still → motion → edit → export** on your own hardware. It is
built on ComfyUI and LTX 2.5, with an AI Director that can plan alongside you. Every heavy operation goes through one
resource guardian, a durable job ledger and generation receipts. Nothing you make leaves your machine.

> **Status: pre-release.** This repository is the project's official home and community space. The first source
> release has not been published yet, and the licence will be announced with it. Until then, use
> [Discussions](../../discussions) for questions and ideas, and [Issues](../../issues) for the
> [roadmap](ROADMAP.md) items you care about.

## What it does

- **Studio.** One workspace per project: Brief, Look, References, Board, Still, Motion and Edit.
  - Before you accept a still, you review the exact instruction and the images that will make it. The queue adds no
    hidden prompt text.
  - LTX 2.5 animates the still you adopt.
  - Edit is a multitrack sequence editor. Export assembles the cut with the song, ambience and voiceover.
- **AI Director.** Plans a piece from a song or from the treatment alone. Conversation and the advanced controls act
  through the same validated operations, and anything that writes is shown to you first.
- **Director Brain.** Every Director turn is recorded as ordered events: what it read, the path it took, the checks
  on its answer and what reached you. You can replay and compare turns. It observes and changes nothing.
- **Generation Lab.** Controlled LTX 2.5 experiments and comparisons. On an NVIDIA DGX Spark it also trains subject
  LoRAs.
- **Forensics Lab** (DGX Spark). Evidence acquisition, isolated inspection, receipts and verifiable export.
- **Riemann Lab.** A research workstation for the Riemann zeta function and its consequences.
  - It runs frozen and custom research protocols, with your own hypotheses, data and registered operators.
  - It makes exact-restore compression and encryption exports.
  - It claims no proof of RH or GRH.
- **Signal Lab.** A small music engine with no samples and no GPU.

## Hardware

| Host | Status |
| --- | --- |
| NVIDIA DGX Spark (GB10, Ubuntu 24.04 aarch64) | The primary development and test host. Some lanes run only here. |
| NVIDIA RTX 5090 (Windows + WSL2, Ubuntu 24.04 x86_64) | Supported with its own 32 GB policy. Forensics Lab is DGX-only. |
| Other NVIDIA GPUs | A conservative generic profile until separately qualified. |

Models are large: plan for hundreds of gigabytes of weights. Some come from gated Hugging Face repositories whose
terms you accept on your own account.

## Security, before you install

ZeroBandwidth Studio is a **local, single-operator application with no login**. Whoever can reach its ports can read
and change everything in it.
- Keep it on `127.0.0.1`.
- Reach a remote machine only through an SSH tunnel.
- Never expose it to the Internet in any way.

See [SECURITY.md](SECURITY.md), which also explains how to report a vulnerability privately.

## Documentation

- [Installation](docs/INSTALL.md): prerequisites and the staged installer. It applies from the first source release.
- [Roadmap](ROADMAP.md): what is supported now and what is planned.
- [Changelog](CHANGELOG.md) and [release notes](docs/releases/).
- [Contributing](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md).

## Community

- **[Discussions](../../discussions):** announcements, questions and support, ideas, showcase, and R&D and scientific
  research.
- **[Issues](../../issues):** bug reports, feature requests and installation problems. Each has a form.
- **[Project roadmap](ROADMAP.md):** the public board.

Your projects, media, trained models and research data are yours. The application ships without anyone else's
projects, history or results, and everything you make with it stays on your machine.
