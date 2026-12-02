# Roadmap

What ZeroBandwidth Studio supports, what is ready for the first release, and what is planned. The
[project board](https://github.com/users/Nimdy/projects/10) tracks the same items as issues. This is a direction, not a
promise of dates.

## Supported in the first source release

Every item below exists and has been tested on a DGX Spark. Statuses and limits are listed in
[Capabilities](docs/guide/CAPABILITIES.md).

| Area | What works |
| --- | --- |
| Projects and Studio | Brief, Look, References, Board, Still, Motion and Edit in one workspace per project. Stills are reviewed before they are drawn, and LTX 2.5 animates the adopted still. |
| Editor | A multitrack cut, with export of picture, song, ambience and voiceover. |
| AI Director | Film planning from a story or a song, a conversation that proposes changes you confirm, and the Director Brain. |
| Generation Lab | LTX 2.5 experiments, comparisons and analysis; subject LoRA training on a DGX Spark. |
| Forensics Lab | Evidence acquisition, isolated inspection, receipts and verifiable exports (DGX Spark). |
| Riemann Lab | Zeta computation, frozen and custom research protocols, `.zre` exact-restore exports, optional encryption and Lean checks. |
| Installation | A readiness checker with SSH setup, staged installers that reuse models already downloaded, the Director's GPU build, a trainer installer, slot-based upgrades with rollback. |

## Ready for the first release

These were tracked as installer work and are now done in development. They ship with the first release:
- **Optional components documented and installable** ([#3](https://github.com/Nimdy/zerobandwidth-studio/issues/3)):
  - a trainer installer;
  - the Director's CUDA build;
  - the Forensics, Voice and Riemann provider steps.
- **First-run readiness report** ([#4](https://github.com/Nimdy/zerobandwidth-studio/issues/4)):
  - `scripts/zb-ready.sh` reports what is ready and what is missing;
  - Doctor, the System page and Capabilities report per feature what still needs setup.

## Planned

**Release and community**
- The first public source release, with its licence ([#1](https://github.com/Nimdy/zerobandwidth-studio/issues/1)).
- Release notes and an installation check for every release
  ([#2](https://github.com/Nimdy/zerobandwidth-studio/issues/2)).

**Filmmaking**
- Camera moves controlled by an end frame ([#5](https://github.com/Nimdy/zerobandwidth-studio/issues/5)).
- Dressing places with objects ([#6](https://github.com/Nimdy/zerobandwidth-studio/issues/6)).
- LTX 2.5 Extend and Retake as Studio operations ([#7](https://github.com/Nimdy/zerobandwidth-studio/issues/7)).

**AI Director**
- Grounding in the project's own records ([#8](https://github.com/Nimdy/zerobandwidth-studio/issues/8)).
- Model routing ([#9](https://github.com/Nimdy/zerobandwidth-studio/issues/9)).

**Hardware:** qualification beyond the DGX Spark and RTX 5090
([#10](https://github.com/Nimdy/zerobandwidth-studio/issues/10)).

**Research:** community research protocols for the Riemann Lab
([#11](https://github.com/Nimdy/zerobandwidth-studio/issues/11)).

Have an idea? Open it in [Discussions](https://github.com/Nimdy/zerobandwidth-studio/discussions) or as a
[feature request](https://github.com/Nimdy/zerobandwidth-studio/issues/new/choose).
