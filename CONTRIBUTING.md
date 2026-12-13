# Contributing

Thank you for helping. This is the official repository of ZeroBandwidth Studio: releases, issues, discussions and the
roadmap live here.

## Contributions and the CLA

**External code contributions are closed until the project's Contributor License Agreement (CLA) is final.** The CLA
ships with the source as `CLA.md`. It is a draft pending legal review and is not in force, and no contribution has been
accepted under it. Until it is final:
- pull requests that contain code are not merged, and are closed with a pointer to this section;
- issues, discussions, bug reports, installation reports, ideas and research proposals are welcome, and need no CLA;
- if the documentation is wrong, open an issue that says where and what; a maintainer makes the change.

This page will say when the CLA is final and how to sign it.

## How the project is developed

The maintainers develop ZeroBandwidth Studio privately and publish **versioned releases** here as ordinary reviewed
changes. This repository's history, issues, discussions and roadmap are never replaced by a release.

Once contributions are open, a public contribution goes through four steps:
1. It is reviewed here.
2. If accepted, it is carried into development, with credit (`Co-authored-by`).
3. It arrives here with the next release.
4. The release notes name the issue or pull request it closes.

## How you can help now

- Ask and answer questions in [Discussions](https://github.com/Nimdy/zerobandwidth-studio/discussions).
- Help the Studio run on lower-end hardware. Try models, quantized weights and settings on your GPU, and post the
  results: the GPU and its memory, the settings, the time taken, what fit and what broke.
- Propose pipeline improvements for any stage (still, motion, edit, export): a workflow, a model or a setting, with
  the evidence that it helps.
- Propose ideas, including R&D and scientific research ideas.
- Give feedback on the [roadmap](ROADMAP.md) and the [documentation](docs/guide/README.md).
- Report bugs and installation problems (below).

## Reporting bugs and installation problems

Use the forms in [Issues → New issue](https://github.com/Nimdy/zerobandwidth-studio/issues/new/choose). They ask for the
release, your host and the exact steps. This release supports the NVIDIA DGX Spark on DGX OS only
([HARDWARE.md](docs/guide/HARDWARE.md)). For an installation problem, include the stage, its output, and the output of
`bash scripts/zb-ready.sh --check` and `bash scripts/spark/up-studio.sh --check`.
- Remove tokens, passwords and private paths before you paste logs.
- A security problem goes to the private process in [SECURITY.md](SECURITY.md), never to a public issue.

## Pull requests, once the CLA is final

- Discuss larger changes in an issue or discussion first.
- Keep a pull request focused on one change, and say how you tested it and on which host.
- Follow the project's principles:
  - The artist owns the creative words; never add hidden prompt text.
  - Heavy work goes through the existing worker and resource guardian.
  - Never weaken a safety, ownership or release check to make something pass.
  - Never commit private data, media, credentials or model weights.

**Continuous integration.** Pull requests run only on GitHub-hosted runners, with read-only permissions and no
secrets. No contributor code ever runs on maintainers' machines or reaches private resources.

## Conduct

Everyone taking part follows the [Code of Conduct](CODE_OF_CONDUCT.md).
