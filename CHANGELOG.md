# Changelog

All notable changes to ZeroBandwidth Studio are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).
Each release also has detailed notes in [docs/releases/](docs/releases/).

## [Unreleased]

## [0.1.1] - 2026-12-16

A maintenance release ([release notes](docs/releases/v0.1.1.md)).

### Changed
- Clip effects (Creative Lab, the editor and the Lab's Video → Video) start at the clip's own size and say the size
  that comes back, when it will be softer, and about how long a size takes.
- New Project says the size a film is made at.
- The CPU checks on GitHub run as parallel jobs.

### Fixed
- A clip effect could come back blurry, because it started at the effect's small training size and not the clip's own.

### Security
- Next.js 16.4.3 → 16.4.5, which fixes seven moderate advisories, and semver 7.8.6.

## [0.1.0] - 2026-12-13

The first source release ([release notes](docs/releases/v0.1.0.md)).

### Added
- The source of ZeroBandwidth Studio under `AGPL-3.0-only`, with parts under their own licences
  ([LICENSING.md](LICENSING.md)): the Studio, the AI Director and Director Brain, and the Generation, Forensics, Riemann
  and Signal Labs, for the NVIDIA DGX Spark on DGX OS.
- Help wanted: better pipelines and lower-end hardware (README, CONTRIBUTING).
- The repository's community setup: README, roadmap, contribution guide, code of conduct, security policy, issue
  forms, discussions and project board.
- User documentation for the first release:
  - [getting started](docs/guide/GETTING_STARTED.md);
  - [installation](docs/INSTALL.md) with the readiness checker;
  - [hardware](docs/guide/HARDWARE.md) and [models](docs/guide/MODELS.md);
  - [capabilities](docs/guide/CAPABILITIES.md);
  - [upgrades and backups](docs/guide/UPGRADING.md);
  - [troubleshooting and FAQ](docs/guide/TROUBLESHOOTING.md);
  - [support](SUPPORT.md) and [releases](docs/releases/README.md).

### Changed
- Installation documentation, rewritten for a new user on a clean NVIDIA DGX OS:
  - the steps run in a working order;
  - every stage states its expected result and what to do when it refuses;
  - Hugging Face login uses the command-line tool the ComfyUI stage installs;
  - logout (linger), reboot and shutdown are documented;
  - an upgrade can run on the DGX itself;
  - a manual uninstall procedure is documented;
  - model sizes are corrected.
- Supported hardware for the first release: the NVIDIA DGX Spark on DGX OS. The guide pages, the issue forms and the
  pull request template say so.
- Contributing: external code contributions are closed until the Contributor License Agreement is final; issues,
  discussions and bug reports are welcome.

<!--
Template for a release (newest first):

## [X.Y.Z] - YYYY-MM-DD
### Added
### Changed
### Fixed
### Security
### Removed
### Known limitations
-->
