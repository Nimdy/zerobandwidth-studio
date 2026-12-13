# Agent execution playbook

Status: future implementation instructions for this blueprint. The present planning commit does not itself authorize live deployment, publication, private-key creation, source deletion or unbounded campaigns. Apply current owner instructions and `AGENTS.md` first. Use the [start prompt](START_HERE.md) as the implementation kickoff when that work is authorized.

## 1. One kickoff, durable continuation

Execute the plan as a sustained engineering task. Do not stop after producing a scaffold, a prettier plan or a set of TODOs. Once implementation is authorized, resolve routine choices from the fixed contracts, work each ready item, verify it and continue. Do not ask “shall I continue?” at phase boundaries.

The program is larger than one model context. A single kickoff means persistent execution with checkpointed state, not a false promise that every experiment or independent security review can be completed in one uninterrupted response. The machine task ledger and evidence records are the source of continuation; a context reset is not a reason to redo completed work.

## 2. Preflight

Read root `AGENTS.md`, `CONTEXT.md`, `SECURITY.md`, both rig docs, the current relevant completion matrix and open issue context, then this master/contract set. Verify repository origin, branch, HEAD and dirty/staged work. Compare the actual tree with planning baseline `946e28e19a337c72ad18ef999e9b00445bbcec8e`; stale paths or worker assumptions must be reconciled explicitly.

Create a scoped worktree/branch if needed, preserving all existing work. Check the actual job ledger before source mutations that could affect a live worker. The editable source checkout and the DGX deployed copy are distinct. Use the current source-promotion and slot/rollback procedure only when the applicable task authorizes it. A GitHub planning branch has no implication for the live build.

Pin the environment from the repository, not the user's generic preferred stack. The planning source uses npm 10.9.7 and Node 22.22.2; future source changes may supersede those pins. Builds, tests and heavy CPU/GPU validation run natively on DGX per current instructions. The protected 5090 lane is not an extra required campaign.

## 3. Readiness and release gates

`implementation-plan.json` is the authoritative task/status ledger. The work-package Markdown is its readable rendering. Each task has its own dependencies, and each phase has hard phase prerequisites, hard task prerequisites, optional inputs and entry gates. A task is ready only when its hard dependencies have actually satisfied their acceptance.

Optional research inputs do not block core packaging. The machine ledger defines these gates:

| Gate | Meaning |
| --- | --- |
| `BASELINE_ENGINEERING` | Foundation needed by the baseline, P01–P06, baseline UI polish and core correctness/security/operational qualification passed |
| `BASELINE_PERFORMANCE` | Actual frozen measurements support the specific performance claims being made; absence leaves performance unqualified |
| `FORENSICS_WRAPPER` | Existing sealed bundle round-trips and its trusted verifier still passes |
| `STUDIO_CACHE` | Exact restoration plus measured complete cache/load economics for the declared scope |
| `DOMAIN_ADAPTERS` | Evaluated separately per data family and preservation boundary |
| `ACCELERATION` | Reference parity and measured benefit for the exact native/GPU provider and host |
| `PROGRAM_DISPOSITION` | Every requested lane has an honest result or precise remaining blocker/task |

P17 core packaging requires `BASELINE_ENGINEERING` and `PROGRAM_DISPOSITION`. It does not require a mathematical discovery, all domains, a CUDA win or a new cipher. Do all ready authorized research and integration work; do not use the baseline gate as an excuse to abandon feasible tasks.

`resource_blocked`, `review_pending` and `not_run` never mean passed. A supported negative result can close a finite research question; an experiment never run cannot. A disposition record lets independent engineering finish while preserving that distinction. P00's optional full proof/indexing work similarly cannot prevent baseline contracts from being implemented after source scope is known.

## 4. Working unit

For every task:

1. Name its ID, current acceptance criterion and owning files. Read the actual implementation seam before editing.
2. Implement the complete behavior in a small coherent change. Avoid test-only stubs, hardcoded benchmark numbers, unreachable exports and a UI button backed by an unimplemented handler.
3. Exercise the observable boundary that could fail. For authority, parsing and byte-integrity changes, include a meaningful negative regression and demonstrate that removing the guard makes it fail when appropriate.
4. Record source revision, exact commands, actual results, corpus/provider identities and limitations. A syntax check is not a smoke test; a mock is not live evidence.
5. Update task status and the phase evidence pointer. Commit scoped verified work under existing authorization; preserve unrelated staged files. Continue to the next ready task.

Keep the program's tests focused on real risks. Do not add tests asserting that prose contains a reassuring sentence or that a registry repeats an implementation constant. Do not expand testing indefinitely after the scoped risk and required repo gates are resolved.

## 5. Parallel work

After contracts freeze, assign disjoint source owners: one agent for format/provider code, one for API/store/worker integration, one for UI/inspection, with a lead handling shared contracts and integration. Mathematical source analysis and benchmark design can run independently. Avoid concurrent edits to shared worker files, central migrations, type registries or generated API docs.

Parallel code review does not authorize parallel heavy jobs. One existing owner serializes resource use on Spark. Never give a research process a different lock simply to let it run beside a render. Provider development in separate worktrees can be merged before an exact combined-tree validation; individually green branches are not evidence that the combination works.

## 6. Evidence and task states

Use `planned`, `ready`, `in_progress`, `passed`, `complete_no_useful_candidate`, `failed`, `resource_blocked`, `review_pending` and `cancelled` with the meaning in the ledger/schema. A task whose acceptance explicitly allows no construction/candidate can close with a reasoned negative result. It must link the actual analysis or finite experiment; it cannot be a shortcut around work.

Keep implementation status, research outcome and product qualification as separate dimensions. A baseline codec can be engineering-complete while having no speed advantage. A mathematically valid result can have no application relevance. A research primitive can be implemented and remain unsuitable for real encryption.

Evidence points to the current repository's retained qualification roots. Keep private corpora, raw production receipts, keys, model weights and large proof exports outside git. Track small synthetic fixtures, schemas, sanitized manifests and code. Record content hashes and access handles without leaking private host paths into public reports.

On each completed phase or context handoff, save:

- Branch and exact commit/tree; local dirty files and who owns them.
- Completed task IDs and their evidence, plus failed/blocked IDs with precise causes.
- Current source versus served build where runtime work occurred.
- Running job/attempt IDs, child ownership and whether any action is safe to interrupt.
- Artifact/decoder/provider versions and remaining compatibility obligations.
- Next ready task and the shortest command/work sequence to resume it.

Do not insert fake hashes or timestamps to make a schema look complete. Use null with `not_run` or a missing-field reason where the contract permits it.

## 7. Research budgets and stopping

Use the frozen hypothesis and preregistered finite budget. Start with reference arithmetic and small fixtures; broaden only after correctness and a concrete signal justify it. Include all costs: fitting, tables, metadata, encryption, transfer, restore and verification. If the candidate loses to a simple shuffle/delta baseline, record that result rather than removing the baseline.

A source unavailable for local proof replay blocks the claim of local checking; it does not invalidate the external report or block ordinary codecs. A theorem with no effective constants produces `constant_unknown`. A spectral model with no held-out gain produces a negative result. A cryptographic object with no defensible hardness argument stays research-only. Neither visual randomness nor unit-test count is a security proof.

No task requires solving a new open problem to mark engineering complete. Do not keep spending compute indefinitely to satisfy an aspirational target. A new hypothesis or budget becomes a new experiment version; preserve the old result.

## 8. Required implementation verification

Use the current `AGENTS.md` commands on the DGX native test environment. At planning time the required set is:

```sh
npm test
npm run test:research
npx tsc --noEmit
node scripts/scan-ui-controls.mjs
node scripts/scan-module-reachability.mjs
node scripts/scan-comfy-submitters.mjs
node scripts/scan-test-skips.mjs
node scripts/scan-ui-api-calls.mjs
node scripts/hash-workflow-package.mjs verify
git diff --check
```

The research suite's recorded failures remain failures and are named. Do not change its expected-failure file to obtain a green run. Provision test interpreters and source copies using the current rig procedure. Run control/slot traces when changes touch the corresponding producer control/package boundaries. Do not start the owner's workstation stack.

Add the new feature's exact round-trip, hostile parser, validly encrypted malformed payload, wrong-key/finalization, idempotency/lease, process-death, disk-full, reconnect and historical-reader checks. Run the actual baseline UI/API/offline-recovery journey on isolated data. Benchmark qualification uses frozen data and raw trial records, not the unit-test runtime.

## 9. Real blockers and authority

Continue ordinary authorized work without repeat confirmation. Pause only the affected action for a concrete blocker: missing access, unavailable private identity, unavailable required source/data, a guardian refusal, unexplained source/build drift, active work that a mutation would disrupt, missing rollback, destructive data migration, a new real-world publication/contact action or an ungranted live deployment action. Prepare everything safely reviewable before asking for a decision. Name the exact repository instruction or access boundary that applies and the consequence; do not invent a blanket safety approval process.

Do not stop the entire project because one optional lane is blocked. Record the blocker and continue every independent ready task. Do not bypass a control, lower memory floors, fabricate a key, contact a third party, mutate accepted media or expose a port to eliminate the blocker.

## 10. Final handoff

The final implementation report leads with the outcome and provides links to commits/PRs, the filled ledger, actual tests, measured wins/losses, exported synthetic verification artifacts, unsupported capabilities and the next exact action. Separate code integrated, engineering demonstrated, research qualified, product accepted and publicly released.

If live activation is the only remaining step, provide the exact candidate source/build, current/target slots, queue/drift checks, backup identity and rollback plan so any required owner decision is concrete. Never describe an unserved branch as deployed.

The planning task itself ends with the complete blueprint in GitHub and planning-only validation. It must not run this future implementation playbook against live Studio merely because the document contains commands.
