# Contributing

Thank you for helping. This is the official repository of ZeroBandwidth Studio: releases, issues, discussions and the
roadmap live here.

## How the project is developed

The maintainers develop ZeroBandwidth Studio privately and publish **versioned releases** here as ordinary reviewed
changes. This repository's history, issues, discussions and roadmap are never replaced by a release.

A public contribution goes through four steps:
1. It is reviewed here.
2. If accepted, it is carried into development, with credit (`Co-authored-by`).
3. It arrives here with the next release.
4. The release notes name the issue or pull request it closes.

## Before the first source release

The source has not been published yet. Until it is, you can help by:
- asking and answering questions in [Discussions](https://github.com/Nimdy/zerobandwidth-studio/discussions);
- proposing ideas, including R&D and scientific research ideas, and sharing hardware and performance results;
- giving feedback on the [roadmap](ROADMAP.md) and the [documentation](docs/guide/README.md).

## Reporting bugs and installation problems

Use the forms in [Issues → New issue](https://github.com/Nimdy/zerobandwidth-studio/issues/new/choose). They ask for the
release, your host and the exact steps. For an installation problem, include the stage, its output, and the output of
`bash scripts/zb-ready.sh --check`.
- Remove tokens, passwords and private paths before you paste logs.
- A security problem goes to the private process in [SECURITY.md](SECURITY.md), never to a public issue.

## Pull requests

Once the source is published:
- Discuss larger changes in an issue or discussion first.
- Keep a pull request focused on one change, and say how you tested it and on which host.
- Follow the project's principles:
  - The artist owns the creative words; never add hidden prompt text.
  - Heavy work goes through the existing worker and resource guardian.
  - Never weaken a safety, ownership or release check to make something pass.
  - Never commit private data, media, credentials or model weights.
- Documentation fixes are welcome at any time.

**Continuous integration.** Pull requests run only on GitHub-hosted runners, with read-only permissions and no
secrets. No contributor code ever runs on maintainers' machines or reaches private resources.

**Licence of contributions.** The terms under which contributions are accepted will be published with the licence.
Until then, pull requests containing code cannot be merged.

## Conduct

Everyone taking part follows the [Code of Conduct](CODE_OF_CONDUCT.md).
