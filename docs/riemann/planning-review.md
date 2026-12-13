# Planning review and evidence scope

## Delivery scope

This is a documentation and implementation-specification change for the private development repository. The inspected source baseline is `946e28e19a337c72ad18ef999e9b00445bbcec8e` on `main`. The plan defines 18 phases and 144 primary tasks; every task begins `planned`, with no implementation or benchmark evidence attached.

No Studio feature, database migration, model change, build, test suite, render, benchmark, local RH proof replay, service restart or live deployment was executed while preparing the blueprint. The source baseline is not a claim about the currently served DGX build.

## Repository sources inspected

The review read root `AGENTS.md` in full and consulted `README.md`, `CONTEXT.md`, `SECURITY.md`, both rig documents, the current completion matrix, documentation map, runtime manifest and release-tree policy. It inspected the R&D page/layout and both workspace navigation owners, hardware profiles, forensic export/storage/archive contracts, browser-origin integration pattern, worker/store/queue/shared-memory owners and the Prism CPU wrapper. Full worker/store/residency sources were checked for the narrow integration findings after initial excerpts.

The resulting plan records these concrete findings:

- CPU forensic work uses the existing shared job lane with `job_class='gpu'`; class and actual execution hardware need separate fields.
- The new kind must enter fixed active/claim/recovery/shared-memory predicates, not just a TypeScript union.
- A live external child can outlast its lease; recovery must reconcile it before another launch.
- Existing forensic CPU limits and the protected 5090 lane cannot be widened as a shortcut for a large proof checker.
- The Prism CPU wrapper supplies specific ownership behavior, not a general-purpose sandbox.
- Job payload tracing rules out private key bytes or ephemeral authorization handles in durable payloads.
- The two R&D workspace switches both need the sibling link.
- Existing forensic upload/derived limits cannot be globally increased to accommodate model archives.
- A sealed forensic export is wrapped as one immutable byte stream, preserving its original verifier and limitations.

The corresponding exact source paths and baseline permalink pattern are in [the integration review](01-repository-integration.md).

## Research sources inspected

The mathematical review used the primary Lean FRO/Mathlib statement, community formal source and MIT checking record, alongside the announcement and original algorithm papers. It distinguished navigation/reconstruction sites from primary verification. Compression and encryption decisions reference the primary format/implementation documentation listed in their chapters.

These source reads support the planning choices and reported external status. They do not constitute local proof verification, provider installation, a cryptographic audit or a measured computational improvement.

## Contradictions resolved during review

1. **Research blocking release:** the task graph now distinguishes hard dependencies, optional inputs and capability gates. Core packaging uses `BASELINE_ENGINEERING` plus `PROGRAM_DISPOSITION`; blocked research stays blocked without stranding a correct baseline.
2. **Overbroad v1 format:** the normative payload is one opaque file with raw/Zstd chunks, no dictionary/transform/index and strict EOF. LZ4 and structured predictors are benchmark/research providers until a reviewed format extension.
3. **Encryption versus new cipher:** v1 wraps the payload using the pinned official age provider. A novel primitive remains in P10 research and cannot become a normal export option through a registry flag.
4. **Partial verification:** the initial encrypted product profile requires an explicitly selected recovery recipient and full local decrypt/decode before completion. Ephemeral identity authorization is not persisted or traced. Tests use synthetic identities.
5. **Resource accounting:** total expanded payload and transport overhead have distinct bounds, and admission includes simultaneously live compressed, encrypted and restoration files.
6. **State ambiguity:** API RunState is separate from execution stage; stopping is derived from stopRequested until child termination. Receipt names distinguish byte recovery, envelope authentication and sender signature.
7. **Performance promises:** earlier conversational target numbers are not measurements. Complete delivered bytes and actual end-to-end operations determine claims on a frozen scope.

## Planning checks

The planning validator checks JSON Schema validity, 18 unique phase IDs and 144 unique task IDs, references and dependency acyclicity, baseline independence from optional research, agreement between the JSON ledger and readable work packages, relative documentation targets, and whitespace in added content. Final check results are recorded in the pull request description; no runtime result is implied.

All new content is under `docs/` with `.md` or `.json` extensions, which the inspected release-tree policy classifies as repository documentation. Only discovery/status links are added to existing documentation. Existing V1 acceptance rows and historical evidence remain unchanged.
