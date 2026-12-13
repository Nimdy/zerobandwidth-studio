# Riemann Engine blueprint

**Status: built, served and accepted by the owner (2026-12-02); in maintenance and research use only (research programme closed 2026-12-03).** Riemann Lab
(`/rnd/riemann`) is part of the Studio. Start with [the closure and handoff](13-closure-and-handoff.md): what is
served, the release disposition, the capability matrix, the open items with their causes and what maintenance may do.
Then [the maintenance boundaries](12-maintenance-boundaries.md). The [ledger](implementation-plan.json) owns every
task's status and evidence; status lines in the planning chapters below were written before implementation and are
historical.

The package was written as the plan: the [master blueprint](../RIEMANN_ENGINE_PLAN.md) with 18 phases and 144 primary
work items, the machine-readable dependency/status ledger, exact format/API contracts, repository integration guidance,
research protocols and release evidence requirements. Those contracts still define the format and the API; the
program itself is closed, and new work is a focused experiment, never another engineering cycle (doc 13 §8).

## Documents

| File | Purpose |
| --- | --- |
| [00-mathematical-foundation.md](00-mathematical-foundation.md) | Primary sources, proof scope, optional local replay and theorem-to-algorithm work |
| [01-repository-integration.md](01-repository-integration.md) | Current source seams, worker pitfalls, guardian constraints and navigation owners |
| [02-architecture-and-ownership.md](02-architecture-and-ownership.md) | Module map, job/storage ownership, states, budgets and eligibility |
| [03-compression-and-benchmarks.md](03-compression-and-benchmarks.md) | Codec candidates, domains, cost model, corpora and measured promotion |
| [04-security-and-encryption.md](04-security-and-encryption.md) | Established envelope, key handles, staged restoration and security scope |
| [05-container-format-v1.md](05-container-format-v1.md) | Normative `.zre` byte layout, strict decoder and compatibility |
| [06-api-and-data-contracts.md](06-api-and-data-contracts.md) | HTTP routes, immutable records, schema, errors and CLI boundaries |
| [07-ui-and-acceptance.md](07-ui-and-acceptance.md) | Screen-by-screen flows, result semantics, failure states and accessibility |
| [08-phase-work-packages.md](08-phase-work-packages.md) | All 144 primary tasks and their acceptance criteria |
| [09-agent-execution-playbook.md](09-agent-execution-playbook.md) | Autonomous execution, dependency gates, evidence and resumption |
| [10-qualification-and-decisions.md](10-qualification-and-decisions.md) | Fault matrix, performance claims, dispositions and release evidence |
| [11-profile-adaptive-pcm-v1.md](11-profile-adaptive-pcm-v1.md) | Normative format contract of the opt-in export profile `adaptive-pcm/v1` (H-CMP-2), its independent decoder, golden vectors and admission |
| [12-maintenance-boundaries.md](12-maintenance-boundaries.md) | What routine maintenance may not do: frozen codec identities, old decryptability (frozen `.zre.age`), no research promotion, no unattended work; each rule names its check (P17-T08) |
| [13-closure-and-handoff.md](13-closure-and-handoff.md) | **Current state. Read first.** Program closure (2026-12-01) and owner acceptance (2026-12-02): what is served, release disposition, verification results, rollback rehearsal, qualification bundle, open items with causes, governed follow-ons, capability matrix; research programme closure (2026-12-03, §10) |
| [START_HERE.md](START_HERE.md) | History: the kickoff prompt the implementation agent was given on 2026-12-01. Not an instruction now |
| [implementation-plan.json](implementation-plan.json) | Authoritative task IDs, status, hard/optional dependencies and release gates |
| [implementation-plan.schema.json](implementation-plan.schema.json) | Schema for the planning/task manifest |
| [planning-review.md](planning-review.md) | History: the source review and consistency checks behind the plan (before implementation) |
| `research/` | Dated research records: preregistrations, results, dispositions and development notes of each hypothesis and phase, negative outcomes included. Evidence, not instructions. Index of the 2026-12-02/03 research programme: `research/RESEARCH-PROGRAMME-CLOSURE-2026-12-03.md`. Kept in the private development repository; a public release does not include them. |

## Status ownership

The JSON ledger owns task status. Supporting MATH/CMP/SEC IDs in technical chapters identify detail, not a second completion board. The master plan defines document precedence. Existing `AGENTS.md` and current owner instructions retain their authority.

The baseline should remain useful when a research hypothesis loses. Its release gate is explicit and separate from optional proof replay, new arithmetic, spectral predictors, research cryptography, adapters and accelerators. Missing research evidence remains missing, even when independent engineering finishes.
