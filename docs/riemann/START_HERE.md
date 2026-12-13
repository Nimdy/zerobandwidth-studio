# Implementation kickoff — ZeroBandwidth Riemann Engine

> **History, not an instruction (2026-12-02).** This is the prompt the implementation was started with on 2026-12-01.
> The program has since closed and the owner accepted it; do not run this prompt again. The current state is
> [13-closure-and-handoff.md](13-closure-and-handoff.md), and new work follows
> [12-maintenance-boundaries.md](12-maintenance-boundaries.md).

Use this prompt in the agent working in the private development repository after the owner authorizes implementation. It is a complete kickoff, not a command to execute the plan during the documentation task.

---

Implement the ZeroBandwidth Riemann Engine blueprint in this repository. Start by reading `AGENTS.md`, the relevant current rig/security/domain documents, `docs/RIEMANN_ENGINE_PLAN.md`, and the contracts it links. Read `docs/riemann/implementation-plan.json` and `09-agent-execution-playbook.md`. Treat the actual checkout as current truth; the planning baseline was `946e28e19a337c72ad18ef999e9b00445bbcec8e`.

Deliver the complete authorized engineering scope, not another proposal or a scaffold. Work through all ready phase tasks, verify observable behavior, save evidence and continue without asking for permission at routine phase boundaries. Use small coherent commits and parallel agents on disjoint modules after the contracts are fixed. Keep a durable task/evidence ledger so execution can continue across context resets.

Build Riemann Lab at `/rnd/riemann` within the existing Studio. Reuse the existing HTTP mutation owners, SQLite ledger, worker, strict lease/generation fences, memory guardian, queue, source identities and UI theme. Do not create a new app, standalone scheduler, direct runtime-store writer, public service or replacement creative workflow. Do not revive retired unattended approval routes.

Pay particular attention to the repository integration findings: CPU heavy work currently needs scheduling `jobClass: gpu`, with separate truthful `executionClass: cpu|cuda`; adding a `JobKind` alone does not update fixed claim/recovery/busy predicates. Update every required predicate while preserving self-exclusion and queued-follower behavior. Lease expiry does not prove a child stopped. Job payloads are traced, so only nonsecret identity registry references may enter them; ephemeral authorization stays outside persisted and traced payloads. The Prism CPU wrapper is not a general sandbox. Both R&D workspace-switch owners need the sibling link.

First deliver the exact baseline: opaque file input, immutable source identity, raw/Zstd `.zre` format, bounded decoder, official pinned age `.zre.age` envelope, explicit public recipients, safe restoration, complete verification and a real UI/API/offline journey. Production v1 supports only the normative container's codec allowlist; LZ4 and transforms are research/comparison providers until an explicitly versioned extension is implemented and qualified.

Keep research rigorous. Record external RH/Dirichlet-GRH proof evidence separately from local checking, theorem derivation, algorithm correctness and measured performance. Assess existing conditional algorithms as well as new constructions. Use strong baselines, fixed corpora/splits, exact reconstruction, full overhead and finite budgets. Preserve negative results. Do not promise a speedup, invent effective constants, use a statistical test as a security proof or place a new cipher on a real export route.

Follow the machine ledger's hard/optional dependencies and capability gates. P00 full proof/indexing, optional adapters, arithmetic/spectral/cipher research and GPU acceleration cannot block independent baseline packaging. They still require an honest disposition and all ready authorized work. `resource_blocked`, `review_pending` and `not_run` are not passes. Core packaging requires `BASELINE_ENGINEERING` plus `PROGRAM_DISPOSITION`; individual performance and advanced-feature claims require their separate actual evidence.

Run builds, tests and heavy validation on the DGX under the current repository procedure. Preserve the protected 5090 lane, model locks, accepted media, forensic originals and existing scientific dispositions. Keep private data, keys, raw receipts, downloaded models and proof exports out of git. New source files must be tracked before an authorized scoped Spark sync. Never sync/restart over active work or lower a guardian floor to make a test run.

Validate exact bytes, hostile framing, validly encrypted malformed payloads, authentication completion, source drift, cancellation, duplicate requests, lease loss, parent death, disk exhaustion, restart recovery, historical readers and the real operator journey. Run the current required repo gates before claiming implementation works; do not alter expected failures or skip tests to manufacture success. A mock, syntax check or successful wrapper exit is not live functionality.

If a concrete blocker prevents one action, name its exact cause and continue every independent task. Ask only when an actual unresolved owner/access/authority decision is needed, and prepare the reviewable artifact first. Do not deploy live, publish, contact others, change protected hardware/security policy, create real private identities or perform destructive data changes without applicable authorization. Ordinary implementation already within this scope does not need repeated confirmation.

At each handoff save exact commit/tree, dirty-file ownership, task states, evidence locations, active jobs, limitations and the next ready task. At the end report code delivered, actual tests, measured improvements and losses, research outcomes, unsupported capabilities, source versus served build and remaining owner decisions. Separate integrated, demonstrated, research-qualified, human-accepted and publicly released status. Finish with concrete links and an execution record the next agent can follow without this conversation.

---

## First action after checkout

Read the existing instructions and the master plan, inspect actual source drift, and start `P00-T01`. Do not run any proposed `riemann` command until its corresponding implementation task has created and verified that command. All commands and paths in this blueprint are proposed unless explicitly identified as existing repository interfaces.
