# Roadmap

What ZeroBandwidth Studio supports today, and the work planned next. The [project board](../../projects) tracks the
same items. This is a direction, not a promise of dates.

## Supported now (first source release)

| Area | What works |
| --- | --- |
| Projects and Studio | Brief, look, references, board, still, motion and edit in one workspace per project. You review stills before accepting them, and LTX 2.5 animates the adopted still. |
| Editor | A multitrack sequence editor with export of the cut, song, ambience and voiceover. |
| AI Director | Planning from a song or a treatment, a conversation that proposes changes you confirm, and the Director Brain observability view. |
| Generation Lab | LTX 2.5 experiments and comparisons; subject LoRA training on DGX Spark. |
| Forensics Lab | Evidence acquisition, isolated inspection, receipts and verifiable exports (DGX Spark). |
| Riemann Lab | Zeta visualisation and computation, frozen and custom research protocols, `.zre` exact-restore compression and age encryption. |
| Resource safety | One GPU worker, a residency guardian, a durable job ledger and generation receipts for every heavy operation. |

## Planned

**Release and community**
- The first public source release, with its licence.
- Release notes and an installer verification guide for each release.
- Community issue triage and a public bug-fix cadence.

**Installation**
- Hardening the staged installer from first-user reports. For example, documenting optional components such as the
  GPU build of the Director's planner and the trainer installs.
- Clearer reporting of optional features that still need setup.

**Filmmaking**
- Camera moves controlled by an end frame rather than by words.
- Dressing places with objects in their pictures, and more LTX 2.5 capabilities (extend, retake) moving from the Lab
  into the Studio.

**AI Director**
- More reliable grounding in the project's own records.
- Model routing between the large planner and the small model.

**Hardware**
- Qualification beyond the DGX Spark and RTX 5090 profiles.

**Research**
- Community research protocols and registered operators for the Riemann Lab.

Have something to add? Open an idea in [Discussions](../../discussions) or a feature request in
[Issues](../../issues/new/choose).
