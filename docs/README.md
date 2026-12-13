# Documentation

The map of the maintained documents. `AGENTS.md` at the repository root holds the
instructions for working in this repository and takes precedence over anything
here. In the private repository it is the Studio team's operating manual; a public
installation's `AGENTS.md` (and the `CLAUDE.md` that imports it) is the contributor
and coding-agent guide written in `docs/public/` and published at the root in their
place (see [Release records](#release-records)).

Reset on 2026-09-19. Fifty-three narrative documents — handoffs, audits,
diagnoses, one-off measurement notes, superseded plans — moved to
`archive/2026-09-19/` (private) in one go, because the sprawl had
started misleading the work: a stale line in the feature matrix was quoted back at
the owner as fact about his own testing, and a section still described a lane as
unreachable months after it was fixed. Later layers followed on 2026-11-22 and
2026-12-02; see [what moved on 2026-11-22](#what-moved-on-2026-11-22) and
[on 2026-12-02](#what-moved-on-2026-12-02).

## Start here

For a new developer or coding agent, in this order:

1. The repository [README](../README.md): what the Studio is, the hardware, how to run it.
2. `AGENTS.md` at the root: how to work in this repository (in a public installation, the contributor guide).
3. [CONTEXT.md](../CONTEXT.md): the domain language.
4. The rig document for the machine you are on (`RIG_DGX_SPARK.md` or `RIG_5090.md`, private), then the
   [feature matrix](FEATURE_MATRIX.md) for what is active, bounded or unavailable.
5. In the private repository, `COMPLETION_MATRIX.md`: its first **Baseline** paragraph is the current served build and
   its rollback; every **Previous baseline** below it is history.
6. The document for the area you are changing, from the tables below.

How the work runs today: Git and source editing on the WSL workstation; builds, tests and every execution on the DGX
Spark; `develop` is the single integration branch, merged to `main` for a deploy. The RTX 5090 lane is frozen and out of
scope. The Director's qualification work is closed. Riemann Lab is accepted and in maintenance and research use.
Public release and licensing are paused by the owner.

## In the app, and the API

| | |
| --- | --- |
| `/docs` (Tools → Docs) | The studio guide: the project flow stage by stage, Editor mode and its keys, Canvas, Signal, Styles, the Lab and the other tools. Kept honest by `tests/studio-guide-honesty.test.mjs`. |
| [API.md](API.md) | Every HTTP route and method with its description, grouped by area. Generated from the route source with the in-app `/docs/api` page by `node scripts/generate-api-reference.mjs write`; `tests/api-reference-current.test.mjs` fails when it falls behind. |

## Operating, rigs and install

| | |
| --- | --- |
| `RIG_5090.md` (private) | The owner's machine. Flags, what it cannot run, its own measured thresholds, and the rule that an agent never starts its stack. |
| `RIG_DGX_SPARK.md` (private) | The studio rig. Access, sync rules, flags, what only runs there, and why GPU time there is free to spend. |
| [CONTEXT.md](../CONTEXT.md) | The domain language the code, the UI and these documents share. At the repository root; linked from `AGENTS.md`. |
| [COMFYUI_SETUP.md](../COMFYUI_SETUP.md) | The 5090's WSL ComfyUI server: qualified host boundary, model profiles, launch flags and setup scripts. At the repository root. |
| [CLEAN_INSTALL_AND_RECOVERY.md](CLEAN_INSTALL_AND_RECOVERY.md) | Staged installation on a new host, model and credential handling, backup and restoration, and what is not yet verified. |
| [WORKSPACE_RESET.md](WORKSPACE_RESET.md) | Archiving the DGX app's workspace and starting fresh, reversibly: what moves, what stays, the write fence, restore and recovery. |
| `release/` (private) | Release-readiness reviews for the owner: `release/INSTALL_LIFECYCLE_REVIEW.md` traces a clean DGX Spark installation stage by stage (verdicts, corrections made, what still needs the owner) and holds the factory-reset test script. |
| `RELEASE_WORKFLOW.md` (private) | The two repositories (the private development repository and the official `zerobandwidth-studio`), the owner-approved release path from `main` to a reviewed pull request in the official repository, and how public reports map to private work. |

## Status and measurement

| | |
| --- | --- |
| `COMPLETION_MATRIX.md` (private) | How close the product is to V1: every capability's status from Not built to Release qualified, with evidence, the ranked V1 gaps, the owner's open decisions and the next units. Area detail in `completion-matrix/` (private). |
| [FEATURE_MATRIX.md](FEATURE_MATRIX.md) | What is active, bounded or unavailable, feature by feature. Pinned by tests. In the private repository it carries the Studio team's development history; a public installation's matrix is `docs/public/FEATURE_MATRIX.md`, published at this path in its place, and the same tests assert the code values against both. |
| [MEASURED_REFERENCE.md](MEASURED_REFERENCE.md) | Every number that cost GPU time, and the controls behind it. Pinned by tests. |
| `evidence/records/` (private) | Compact records of the development evidence (Spark result files, measurement tables, model inventory), kept after the Spark's evidence roots were cleared on 2026-12-02; what a cited Spark path still resolves to. Private. |
| [LTX_2_5_REFERENCE.md](LTX_2_5_REFERENCE.md) | Local LTX 2.5 capabilities and vendor/runtime facts, checked against the official documentation and the installed graphs. |
| [LTX_CONTROL_VOCABULARY.md](LTX_CONTROL_VOCABULARY.md) | The proven language, sorted into UI controls, warnings and forbidden tokens. MOSTLY SHIPPED — its own banner reconciles each section against the source. |

## Studio design

| | |
| --- | --- |
| [ARTIST_DIRECTOR_DESIGN.md](ARTIST_DIRECTOR_DESIGN.md) | The AI Director's design: planning stages, passes, looks, the phrase bank, the composer and the board checks. Code comments cite its sections. |
| [FILM_PLANNING.md](FILM_PLANNING.md) | Planning a film without a song (#191): the artist journey, live Director execution, source and hash ownership. |
| [DIRECTOR_CONVERSATIONAL_OPERATIONS.md](DIRECTOR_CONVERSATIONAL_OPERATIONS.md) | The owner requirement (2026-10-20) that Director conversation and Advanced controls act through the same validated handlers, and what each conversational operation binds. The requirement stands; the current operation catalogue is [DIRECTOR_CAPABILITIES.md](DIRECTOR_CAPABILITIES.md). |
| [DIRECTOR_ARCHITECTURE.md](DIRECTOR_ARCHITECTURE.md) | How the Director is built, from the code: its principles, a turn end to end (ledger, understanding, routing, records, the semantic reading, capability adapters, models, checks, cards and the press, outcome and delivery), its switches, observability and how to extend it. Public. |
| [DIRECTOR_CAPABILITIES.md](DIRECTOR_CAPABILITIES.md) | What the Director can do in a conversation, family by family, how each operation is reached (records answer, direct, card, typed confirmation, human only), what it does not do, and its known limits. Public. |
| `DIRECTOR_GLASS_BOX.md` (private) | The Studio team's operating guide to the Director Brain (`/director`): how to investigate one Director turn, the `director-turn-trace-v1` contract and its coverage, the read-only API, privacy, retention and measured overhead, with its development history. Its public counterpart is the Observability section of [DIRECTOR_ARCHITECTURE.md](DIRECTOR_ARCHITECTURE.md#observability). |
| `DIRECTOR_EVALUATIONS.md` (private) | The Director's evaluation ledger: every recorded evaluation figure (fresh sets, exposed reruns, sealed qualification sets, live checks, full-suite runs) transcribed from the matrix, the foundation and the semantic coverage with the line each was copied from, the qualification decisions, and the figures left out with why. The Director Brain's Maturity view charts it. |
| `DIRECTOR_FOUNDATION.md` (private) | The Studio team's resumable development checkpoint for the Director foundation: current status and lineage, baseline, development-release policy, design, status by round, deferred work and the next dependency. Its public counterpart is [DIRECTOR_ARCHITECTURE.md](DIRECTOR_ARCHITECTURE.md). |
| `DIRECTOR_SEMANTIC_COVERAGE.md` (private) | The Studio team's working matrix of the semantic Director's coverage, round by round, with live evidence. Its public counterpart is [DIRECTOR_CAPABILITIES.md](DIRECTOR_CAPABILITIES.md). |
| [EDITOR_V2.md](EDITOR_V2.md) | The Edit stage today: the one cut (`EditSequenceEditor`) on the Edit stage and in Editor mode, its tracks, trims, holds, dissolves, mixing and export, the pop-out monitor and the take stack's presses (one take of several shots among them), and the real-media acceptance tooling. The October 2026 editor's history is archived (`archive/2026-12-02/`). |
| [notes/director-request-head.md](notes/director-request-head.md) | Design note for the Director's request head (`lib/director/request-head.ts`): how one turn's scope, target, version and request clause are read once. Cited by the code and its test. |
| [TRAINING_COMPLETION.md](TRAINING_COMPLETION.md) | What a finished subject-LoRA Training Run does and does not mean, and the Run, Judge, Compare and Use decisions. |
| [LAB_EARLY_FACE_OBSERVATIONS.md](LAB_EARLY_FACE_OBSERVATIONS.md) | The Lab's optional early face measurements on the Observed two-stage lane, and their Stop policy. |
| [adr/](adr/) | Decision records: [artist direction owns the next image](adr/2026-09-08-artist-direction.md). |
| [research/](research/) | Prism attention research (#190): CPU research boundaries, the conditioning seam, the witness bridge and the capture history. Private research documents (excluded from any public tree, `ltx-research-private`) are listed in `research/LTX_RESEARCH_INDEX.md` (private). |
| [community-workflows/](community-workflows/) | A reading shelf of community and vendor LTX workflows, not a registry. Lab package code and a parity test read the dev-model graph; one provenance record pins an upstream workflow. |

## Research programs

| | |
| --- | --- |
| [riemann/13-closure-and-handoff.md](riemann/13-closure-and-handoff.md) | **Riemann Lab (`/rnd/riemann`), current state.** Built, served and accepted by the owner on 2026-12-02; now in maintenance and research use. What is served, the release disposition, the capability matrix (what a researcher can do through the UI, and what needs a developer), open items with their causes and the governed follow-ons. Read with [riemann/12-maintenance-boundaries.md](riemann/12-maintenance-boundaries.md). |
| [riemann/](riemann/) | The program's package: its [README](riemann/README.md), the normative `.zre` container and API contracts, the adaptive-pcm/v1 profile, the task ledger ([riemann/implementation-plan.json](riemann/implementation-plan.json), which owns every task's status and evidence) and the dated research records (`riemann/research/`), negative outcomes included. |
| [RIEMANN_ENGINE_PLAN.md](RIEMANN_ENGINE_PLAN.md) | The original blueprint (18 phases, 144 tasks, the v1 `.zre` container and API contracts, compression and cryptography research). Its contracts still hold; its status lines and plans are historical. |

## Forensics

| | |
| --- | --- |
| [FORENSICS_ROADMAP.md](FORENSICS_ROADMAP.md) | The current owner capability roadmap: accepted milestones and the F6–F15 sequence. Start here. |
| [FORENSICS_LAB.md](FORENSICS_LAB.md) | F1–F3 evidence acquisition, isolated inspection, lineage, receipts and export contracts. |
| [FORENSICS_QUALIFICATION.md](FORENSICS_QUALIFICATION.md) | Accepted F1–F3 measurements, regression evidence and limitations. |
| [FORENSICS_F4.md](FORENSICS_F4.md) | Static camera/scene geometry, the CPU reference solver, normalized artifacts and path analysis. |
| [FORENSICS_F4_QUALIFICATION.md](FORENSICS_F4_QUALIFICATION.md) | F4 gates, measured paths, exact receipts, viewer proof and local delivery evidence. |
| [FORENSICS_RECONSTRUCTION.md](FORENSICS_RECONSTRUCTION.md) | Photographic reconstruction: `photo-normalization/v1` and the separately versioned `scene-geometry-incremental/v1` (development capability, no F5 authority). |
| [FORENSICS_RECONSTRUCTION_EVALUATION.md](FORENSICS_RECONSTRUCTION_EVALUATION.md) | The reconstruction evaluation harness (`scripts/recon-eval/`): frozen plans, method adapters, metrics and the after-alignment / metric language rule. |
| [FORENSICS_RECONSTRUCTION_GPU_PROPOSAL_TUM.md](FORENSICS_RECONSTRUCTION_GPU_PROPOSAL_TUM.md) | Approved (2026-12-11) for exactly one run, not yet run (#18): one bounded TUM Gaussian Splatting run on incremental-mapper cameras, the pre-training review, prerequisites and stop conditions. |
| [FORENSICS_RECONSTRUCTION_DA3.md](FORENSICS_RECONSTRUCTION_DA3.md) | The isolated DA3-BASE learned-estimate provider (#18): pinned source and weights, import-closure licence table, the import guard and its purpose, saved artifacts, and the proof that the six absent checkpoint names cannot change a retained output. Not yet run on a photograph. |
| [FORENSICS_RECONSTRUCTION_DA3_GPU_PROPOSAL_TUM.md](FORENSICS_RECONSTRUCTION_DA3_GPU_PROPOSAL_TUM.md) | Approved (2026-12-11), not yet run: four DA3-BASE passes on the frozen TUM 16/8/4/2 subsets, scored against COLMAP; GPU requirements and stop conditions. |
| [FORENSICS_RECONSTRUCTION_DA3_INIT_GSPLAT_TUM.md](FORENSICS_RECONSTRUCTION_DA3_INIT_GSPLAT_TUM.md) | Method frozen and run (2026-12-11; results §11): Gaussian splats on TUM sparse8 and sparse4 initialized from the frozen DA3-BASE runs' dense geometry and cameras (`gaussian-reconstruction-da3-init/v1`), DA3-frame held-back localization, metrics, stop conditions and runbook. |
| [FORENSICS_RECONSTRUCTION_GPU_JOB.md](FORENSICS_RECONSTRUCTION_GPU_JOB.md) | The governed Gaussian reconstruction job (#18, option A): held-back localization, the frozen config registry and admission, typed terminations, separate evaluation sections, the smoke result and the activation runbook. Built, not activated; the TUM run has not happened. |
| [FORENSICS_F5.md](FORENSICS_F5.md) | F5 spatial reconstruction research: its EXPERIMENTAL / UNQUALIFIED disposition and preserved history. |
| [FORENSICS_F6_JPEG.md](FORENSICS_F6_JPEG.md) | The F6.1 descriptive JPEG compression and structure inspection contract. |
| [FORENSICS_INDEX_CANONICAL.md](FORENSICS_INDEX_CANONICAL.md) | The canonical qualification-index identity encoding shared by the Python service and TypeScript. |
| [FORENSICS_M3_INVESTIGATOR_WORKFLOW.md](FORENSICS_M3_INVESTIGATOR_WORKFLOW.md) | Investigator questions, findings and reports (M3). |
| [FORENSICS_LEGO_RESEARCH_SCENE.md](FORENSICS_LEGO_RESEARCH_SCENE.md) | The retained LEGO 30K research scene: artifact boundary, canonical execution, review entry, and the SYN-1/SYN-1b tracks. |
| [FORENSICS_BROWSER_WORKSPACE.md](FORENSICS_BROWSER_WORKSPACE.md) | The in-browser F5 LEGO viewer: why Spark 2.3.1 renders it, its research derivative and its boundary. |
| [FORENSICS_LEGO_L0_PROTOCOL.md](FORENSICS_LEGO_L0_PROTOCOL.md) | Draft L0 acquisition protocol for a physical LEGO scene (#18, deferred). Preparation only; nothing captured. |
| [FORENSICS_LEGO_L0_PROTOCOL_R2.md](FORENSICS_LEGO_L0_PROTOCOL_R2.md) | L0 revision R2 (draft): corrects where the 1024 px bound applies, JPEG capture (HEIC refused), and a dense handheld sweep beside the 16-photo tripod experiment as separate conditions. |

[`forensics/`](forensics/) holds the later instruments and programs:

- **Method contracts:** [F6.2 pixel domain](forensics/F6_2_PIXEL_METHOD.md),
  [F7.1 video timing](forensics/F7_1_VIDEO_TIMING_METHOD.md),
  [F7.2 video inspection](forensics/F7_2_VIDEO_INSPECTION_METHOD.md),
  [F7.3 visual continuity](forensics/F7_3_VISUAL_CONTINUITY_METHOD.md),
  [F7.4 long-video windows](forensics/F7_4_VIDEO_WINDOW_METHOD.md),
  [F8.1 capture residual](forensics/F8_1_CAPTURE_RESIDUAL_METHOD.md),
  [F10.1 audio inspection](forensics/F10_1_AUDIO_INSPECTION_METHOD.md) (with its
  [schema](forensics/F10_1_AUDIO_INSPECTION_SCHEMA.json)),
  [F10.2 late audio windows](forensics/F10_2_AUDIO_WINDOW_METHOD.md),
  [F13.1 known lineage](forensics/F13_1_KNOWN_LINEAGE_METHOD.md),
  [F14-B case report](forensics/F14_B_CASE_REPORT_METHOD.md).
- **Engineering deliveries:** [F8.1](forensics/F8_1_ENGINEERING_DELIVERY.md),
  [F10.1](forensics/F10_1_ENGINEERING_DELIVERY.md),
  [F13.1](forensics/F13_1_ENGINEERING_DELIVERY.md),
  [F14-B](forensics/F14_B_ENGINEERING_DELIVERY.md) and its
  [product polish](forensics/F14_B_PRODUCT_POLISH.md);
  [continuous delivery](forensics/CONTINUOUS_DELIVERY.md);
  [M3 owner acceptance](forensics/M3_OWNER_ACCEPTANCE.md) (historical; see the
  roadmap's acceptance scope of 2026-11-23) and the
  [owner review sheet](forensics/OWNER_REVIEW_CURRENT.md) prepared on 2026-11-23 and not yet run (its
  identities name that day's build; re-read them before starting).
- **F15 investigator beta:** [acceptance plan](forensics/F15_ACCEPTANCE_PLAN.md),
  [task specification](forensics/F15_TASK_SPECIFICATION.md),
  [evaluation guide](forensics/F15_EVALUATION_GUIDE.md),
  [owner dry-run scope](forensics/F15_OWNER_DRY_RUN_SCOPE.md),
  [owner task sheet](forensics/F15_OWNER_TASK_SHEET.md),
  [dry-run product corrections](forensics/F15_DRY_RUN_PRODUCT_CORRECTIONS.md); dated
  records: [baseline 2026-10-27](forensics/F15_BASELINE_20261027.json),
  [readiness 2026-10-30](forensics/F15_READINESS_20261030.md),
  [roots 2026-10-31](forensics/F15_ROOTS_20261031.md),
  [dry run 2026-11-04](forensics/F15_DRY_RUN_20261104.md).
- **Proposals:** [F8.1 capture residual repeatability](forensics/F8_1_CAPTURE_RESIDUAL_REPEATABILITY_PROPOSAL.md).
- **Repository:** [S1 gates (#62)](forensics/S1_REPOSITORY_GATES.md),
  [S2 test infrastructure (#51)](forensics/S2_TEST_INFRASTRUCTURE.md) and the
  [F5 research suite](../tests/research/README.md) (2026-11-23).
- **Data:** the [reference corpus](forensics/reference-corpus/README.md), the
  SYN-1 and SYN-1b preregistrations and input manifests (`forensics/syn1/`,
  `forensics/syn1b/`), and dated UI review captures (`forensics/reviews/`).

## Release records

**The release boundary (owner, 2026-12-01).** A public installation gives users the application, architecture,
documentation, observability tools, evaluation methodology and development frameworks, and none of the Studio team's
private development data, evaluation Films, conversation histories, traces, internal reports, generated assets or
machine-specific credentials. `DIRECTOR_EVALUATIONS.md`, `COMPLETION_MATRIX.md`, `DIRECTOR_FOUNDATION.md`,
`DIRECTOR_SEMANTIC_COVERAGE.md` and the root `AGENTS.md` and `CLAUDE.md` are private operating documents; no figure
derived from them is published without the owner's approval. A public installation carries public counterparts
instead: the contributor guide `docs/public/AGENTS.md` and `docs/public/CLAUDE.md`, published at the root in place of
the private ones (the policy's `publicReplacements`, which also publish the public feature matrix in place of the private one), [DIRECTOR_ARCHITECTURE.md](DIRECTOR_ARCHITECTURE.md) and
[DIRECTOR_CAPABILITIES.md](DIRECTOR_CAPABILITIES.md). The checks below enforce it for distributed files
(policy and scrub), databases and container definitions (the builder) and Git history (one fresh commit, re-checked by
the candidate's verifier).

| | |
| --- | --- |
| [public-release-tree-policy.json](public-release-tree-policy.json) | Policy v2: classifies every tracked path for a future public tree and records each class's licence or rights basis, the owner decisions it waits on and the tests excluded with what they read. Its `publicReplacements` publish a public file at a path whose private original it rejects (the contributor `AGENTS.md` and `CLAUDE.md`). `scripts/verify-public-release-tree.mjs` enforces the paths. Not a licence grant. |
| [public-release-provenance.json](public-release-provenance.json) | Source of truth for third-party lineage: every workflow template's upstream and licence, copied code fragments, LTX-derived fixtures and licence texts. `scripts/release-licence-inventory.mjs` turns it into the candidate's notices at release time only. The complete record stays private: a public tree carries, at this path, the public form the candidate builder generates (`publicProvenance`: the holder named in NOTICE and the licences the notices use). |
| [public-release-scrub.json](public-release-scrub.json) | Content rules for a public candidate (home folders, machine logins by digest, LAN addresses, credentials, contact addresses, owner quotes) and their exact exemptions. |
| `scripts/build-public-candidate.mjs` | Release-time only: copies a pinned commit's included blobs into a fresh one-commit repository, fails closed on any check, writes reports outside it, and never pushes or touches private history. |
| [release-acceptance-attestations.example.json](release-acceptance-attestations.example.json) | The shape of the operator attestations `scripts/record-release-acceptance.mjs` accepts for public-alpha acceptance. |
| `licensing-intent.json` (private) | Recorded licensing intent and the 2026-11-16 decision: AGPL-3.0-only for the original code ([LICENSE](../LICENSE), [LICENSING.md](../LICENSING.md)). The owner's licensing analysis stays private (2026-12-12); a public tree publishes only the licence, notice and attribution files. |
| [licenses/](licenses/) | Upstream licence texts retained beside the code that uses them. |
| `release/CODE_CLEANUP_REVIEW.md` (private) | The 2026-12-12 release-readiness code review: dead code, duplicated logic, dependencies, debugging residue, hardcoded development paths and stale documentation, with what was changed (one commit each), what was kept and why, and the items handed to the owner and the other release builders. |
| `migration/` (private) | The 2026-10-24 import from the earlier private engineering repository: its context, identity manifests and byte-exact copies of the README and release plan as they stood. Records, not instructions: their paths and links describe the trees they came from. |

## History kept at the top level on purpose

Two history documents stay beside the live ones, because moving them would change
what a check reads:

| | |
| --- | --- |
| [FORENSICS_F5_D1C.md](FORENSICS_F5_D1C.md) | The stopped F5 D1c run (2026-10-02). `tests/public-script-safety.test.mjs` pins its exact bytes at this path, and an archived copy is deliberately not exempt from the workstation-path scan. |
| `HANDOFF_2026-09-29.md` (private) | A session handoff that names Lab takes by id. The Lab delete dialog's evidence check (`lib/lab/lab-evidence-server.ts`) reads only top-level `docs/*.md`, so archiving it would drop those citations. |

## What moved on 2026-11-22

Twenty release, handoff and one-off records moved to
`archive/2026-11-22/` (private), because they record a finished task
rather than describe the tree:

- **RC1 release engineering, 2026-10-23:** the handoff, baseline, dependency
  review, installation and 5090 qualification plans, README draft, source review,
  test disposition and source manifest (`RC1_*`), plus the release repository's
  own root handoff (`RC1_HANDOFF_RELEASE_REPO.md`) and the 2026-10-24 migration
  plan (`RELEASE_PLAN.md`), both formerly at the repository root.
- **Session handoffs:** 2026-09-22, 2026-09-24 ("Yours to Give") and 2026-09-28.
- **One-off records:** the 2026-10-23 DGX performance qualification; the F5 V4-E0
  proposal (never executed); the LEGO capsule reconciliation, deployment closure
  and research validation records; and the F14-A analyst workspace acceptance
  record (2026-10-26), whose layout has since been regrouped into four stages
  and extended.

Their bytes are unchanged except relative links, re-pointed so they still resolve,
and two workstation paths in `RELEASE_PLAN.md` written as `~/` so the public-docs
path scan passes.

## What moved on 2026-12-02

A repository documentation review moved superseded text to `archive/2026-12-02/` (private), and corrected stale
statements in place:

- **`AGENTS-through-2026-12-01.md`:** `AGENTS.md` full text before the 2026-12-02 consolidation.
- **`EDITOR_V2_OCTOBER_2026_HISTORY.md`:** the October 2026 editor (tabs, five lanes, Tide clips) and its acceptance
  runs, cut from `EDITOR_V2.md` unchanged. That surface was replaced; none of its measurements applies to the
  current editor, and `EDITOR_V2.md` now describes only the editor in the code and its acceptance tooling.

No whole document moved. Documents that code, tests or the release policy read by path stayed where they are and carry a
status line instead: the Riemann blueprint and its kickoff prompt (now marked historical, with the closure and
handoff as the current state), the Director development records (read by the Director Brain's Maturity view) and
`HANDOFF_2026-09-29.md` (read by the Lab's evidence check). The archive's own index is `archive/README.md`.

## How to use these

**The tree wins.** Every one of these files is a description of the tree written
at a moment. When a document and the code disagree, the code is right and the
document is stale — fix it where it lives, in the same change, and say so.

**A recorded limitation is a measurement of one configuration on one date**, not a
standing constraint. Before declining to try something because a note says it
fails: name the CAUSE the note gives and check that cause still exists. A note
that records only a symptom constrains nothing.

**Numbers are per-rig.** The two rigs measured the same phenomenon at roughly
double the threshold. Never quote one machine's number for the other.

## Why the archive is not deleted

Every archived file is evidence of something that was measured, decided or broken,
and several record why a thing is the way it is. They are history, not
instructions — read them to understand a decision, never to learn current
behaviour. Some code comments still cite an archived file by its old `docs/` path;
look for it under `archive/2026-09-19/`, `archive/2026-11-22/` or `archive/2026-12-02/`; `archive/README.md`
lists what each layer holds.
