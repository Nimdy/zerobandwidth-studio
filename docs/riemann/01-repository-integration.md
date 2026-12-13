# Repository integration review — Riemann Engine

Reviewed source: the private development repository at `946e28e19a337c72ad18ef999e9b00445bbcec8e`. This is a source-based implementation plan, not a claim that any runtime integration has been built or tested. Inspection covered the complete worker, store and guardian definitions at this revision.

## 1. Placement and ownership

Add **Riemann Lab** at `/rnd/riemann` as a sibling of Generation Lab and Forensics Lab. Keep the existing `Tools → R&D` primary navigation entry. `activeNavHref` already selects `/rnd` for descendants. Do not add a competing creative room or insert codec controls into the generation tool tabs.

`lib/riemann` owns contracts, canonical manifests, algorithm registry, run records, admission, execution adapter, result validation, and artifact access. Pure format/verification code must be importable without Next.js, SQLite, `server-only`, ComfyUI, or a browser. Server adapters call that core. The application owns runtime mutations through HTTP routes; the standalone verifier owns only files explicitly supplied by its operator.

### Concrete seam table

| Existing file | Observed behavior | Required integration |
| --- | --- | --- |
| `app/rnd/layout.tsx` | Parent wrapper delegates workspace headers to children | Add a sibling layout/page without moving Generation Lab's header |
| `components/rnd/workspace-nav.tsx` | Treats every non-forensics path as Generation Lab | Replace the two-way Boolean with exact/descendant selection for three workspaces |
| `components/rnd/lab/lab-shell.tsx` | Has its own inline Generation/Forensics switch | Add Riemann to that switch too, preferably through a shared workspace definition |
| `components/nav-links.tsx` | Longest matching href lights one nav item | Preserve `/rnd`; test the new descendant and similarly prefixed nonroutes |
| `lib/projects/gpu-job-store.ts` | Defines kinds, admission, lease fencing, claim selection | Add `riemann-task`, transactional admission and recovery ownership |
| `lib/projects/gpu-busy.ts` | Names forensic CPU work explicitly in shared-memory blocking | Extend all direct, worker and maintenance predicates consistently |
| `lib/projects/render-job-server.ts` | Dispatches external forensic/training work before shot processing | Add an early Riemann dispatch and return; reuse the existing host |
| `lib/projects/gpu-worker-host.ts` | HMR-safe singleton and generation supersession | Reuse unchanged unless a demonstrated defect requires a scoped fix |
| `lib/projects/queue-admin.ts` | Generic job listing, kind labels and stop requests | Add truthful Riemann labels/details; retain stopping until terminal settlement |
| `lib/projects/model-residency.ts` | Existing bounded forensic CPU admission is narrowly capped | Add a named Riemann requirement through the same guardian owner; preserve forensic/5090 policy |
| `lib/server/sqlite.ts` | Central migrations and process-global schema revision | Add versioned Riemann tables/indexes and bump the current revision once |
| `lib/agent/jobs.ts` | Artifact lookup assumes generation receipts and Comfy media | Keep Riemann artifact routes separate or add an explicit typed dispatch; no fake media receipt |
| `app/api/forensics/exports/route.ts`, `lib/forensics/export.ts` | Existing sealed bundle export with explicit original inclusion | Consume an immutable completed export as input; do not rewrite forensic evidence or receipts |
| `proxy.ts`, `lib/server/browser-origin.ts` | Shared Host/origin rule; special handling for raw bodies | Register raw Riemann upload routes and apply the same refusal before reading |

Source reference for each row is the corresponding path at the reviewed commit `946e28e19a337c72ad18ef999e9b00445bbcec8e` of the private development repository.

## 2. The critical queue compatibility decision

The ledger's `jobClass` name is misleading for CPU experiments. `createForensicAnalysisJob` currently inserts **`job_class='gpu'`** so CPU work is serialized with GPU work that spends Spark's unified memory. `claimNextGpuJob` selects only that class. `runGpuWorkerIteration` also decides whether work remains by looking for that class. Simply adding `riemann-task` with `jobClass='cpu'` would leave it unclaimed.

For the initial implementation, preserve this established compatibility behavior: Riemann tasks needing the shared heavy reservation use `jobClass='gpu'`, with an explicit immutable `executionClass: 'cpu' | 'cuda'` in their validated specification. UI text must use the latter when describing what executes. Document that the former chooses a serialization lane. A broad job-class redesign is outside the initial feature and would need its own migration and regression coverage.

Add the new kind to **every relevant ownership predicate**, not just the TypeScript union:

- `activeGpuJob()` has a fixed kind list and currently omits any future Riemann task.
- `claimNextGpuJob()` has a recovery-owner query named `liveTraining` covering only `training` and `forensic-analysis`. Its purpose is to reclaim a possibly still-running external child before starting another job after a lease expires. Include Riemann's external execution in that protection.
- `gpu-busy.ts` has a `forensicBusy` SQL helper used by `gpuBusy`, direct heavy admission, maintenance admission and worker heavy admission. Generalize the shared-memory task predicate or add an equivalent Riemann branch at all four call sites.
- Preserve the existing distinction between direct callers and the worker: queued heavy tasks block a new direct submission, while the worker's reservation excludes its own ID and **does not wait behind queued followers**. Otherwise two queued jobs can deadlock.
- Keep the shared lease through prepare, external execution, output validation and terminal settlement. Do not release it merely because Next lost contact with a child.

The existing affinity scheduler can prefer resident generation engines over older other jobs. Initially expose that waiting reason; measure potential starvation before changing its policy. Do not falsify a Riemann `engine` value to acquire priority.

### Admission and execution contract

Use one transaction/savepoint to create the frozen Riemann run, idempotency record and ledger job. Store a canonical specification hash in both records. Same idempotency key plus same request returns the same run; a different request conflicts. Inputs are immutable artifact identities, never unchecked user paths. A malformed or missing spec cannot reach process launch.

Dispatch through `runGpuJob` before its shot/chain branches. The Riemann executor receives the existing strict worker fence and uses `ownsActiveJobLease`, heartbeat and strict writes. Persist launch intent before spawning or contacting an external runner. Give the child a durable attempt identity and explicit process-owner semantics. After a restart, reattach, observe or cancel the same attempt; never infer absence from a lost acknowledgment and launch another copy.

`traceJobCreated` includes the whole job payload in tracing. **Encryption secrets and ephemeral identity authorization handles must never enter that payload.** Pass a scoped handle through the host-side resolver and persist only a nonsecret identity registry reference. The reference alone cannot authorize key use after the handle expires. Keep private key bytes, passphrases, sensitive argv and decoded plaintext out of ledger results, traces, errors and receipts. Redaction must cover failure paths as well as normal logging.

Cancellation means a stop was requested, not that the process is already dead. Poll the ledger request, stop at a bounded checkpoint, terminate the process group when required by the declared policy, confirm terminal state, and then settle the job. A queued task may settle without launching. An ambiguous child remains an explicit unresolved owner until reconciled. Generic queue sweeps must not clear its ownership to make the queue appear idle.

## 3. Resource admission must remain specific

`prepareForensicCpuAnalysis` is not an unlimited CPU-work utility. At the reviewed revision it is DGX-only, caps declared RAM at 8 GiB, scratch at 16 GiB, threads at four and duration at 1,800 seconds. It releases the planner with a forensic workload label, checks memory and disk, and deliberately does not restart/free ComfyUI or use swap as admission evidence.

Do not widen those limits for the new feature. Define a named Riemann requirement and wire it through the existing guardian, shared reservation and planner policy. Small codec experiments can have bounded initial budgets. A full RH checker requiring much larger resources is a separately offered profile with availability/refusal evidence; it must not silently borrow a training requirement or trigger on page load. The protected RTX 5090 profile remains unchanged until its own qualification task.

`lib/server/bounded_cpu.py` is a Prism-specific Python owner wrapper: Linux parent-death protection, a stable owned file lock, and `runpy`. It is **not** a general memory/time/output sandbox, and its hash is pinned in `cpu-ownership-contract.ts`. Do not repurpose that identity for Rust/age/Lean executables. A Riemann child runner needs explicit executable pinning, argv arrays, process-group ownership, RAM/CPU/disk/wall-time enforcement, read/write boundaries and termination observations. CPU inference ownership and heavy shared-memory admission are separate checks.

## 4. Routes and offline boundary

Use a narrow route family with contracts shared with the CLI. The complete request/response definitions in [API and data contracts](06-api-and-data-contracts.md) are authoritative:

| Route family | Behavior |
| --- | --- |
| `GET /api/riemann/capabilities` | Installed algorithms/tools, exact versions, host qualification and unavailable reasons; starts nothing |
| `POST /api/riemann/uploads` and `PUT /api/riemann/uploads/[id]/bytes` | Create a bounded upload reservation, then stream its body with an explicit origin check before reading; publish an input only after size/hash verification |
| `POST /api/riemann/inputs/resolve` | Resolve an existing immutable artifact/export ID through its current owner; never accept a host path |
| `POST /api/riemann/runs` | Validate immutable operation spec and idempotently admit one task; return 202 and run/job IDs |
| `GET /api/riemann/runs` and `/runs/[id]` | Paginated metadata/status/receipt references; no unbounded log or payload response |
| `POST /api/riemann/runs/[id]/cancel` | Record the stop request; return the resulting observed state |
| `GET /api/riemann/artifacts/[id]` | Resolve a recorded immutable artifact, revalidate identity and stream it with bounded range behavior |
| `GET /api/riemann/provenance` | Source/algorithm evidence states with external/local verification distinguished |

Apply the repository's Host/origin policy and bounded content types. Existing local-tool access is intentional; adding encryption does not add user accounts or authenticate callers. Do not describe the guardian as access control. Preserve `SECURITY.md`'s one-operator loopback/SSH assumptions.

Managed CLI operations submit through those routes and poll the same ledger. They do not write `data/`, call ComfyUI directly, or create a second scheduler. The **offline** verifier has no application connection and reads a supplied single-file container with explicit resource limits. It validates outer framing, advisory-name syntax, sizes, hashes and authenticated envelope status as supported by its mode. The opaque payload may itself be an archive, but this decoder neither inspects nor extracts its members. It never executes an embedded verifier. An offline `restore` operation writes the one restored file to an explicitly chosen new destination under path/symlink/size limits; it cannot write into Studio's runtime roots. Subsequent Studio import uses HTTP.

For a forensic export, operate on the completed bundle bytes as an opaque source. The decrypted/decompressed result must match the original export digest before its own verifier is invoked. Encryption of that package cannot retroactively establish acquisition authenticity, a trusted timestamp or forensic correctness.

## 5. UI flows and honest states

Use Studio's existing tokens, breadcrumbs, help pattern, queue drawer and compact work area. Inspect at 1920×1080 and a narrower window. The host label reflects the executing host, not the browser machine.

Concrete workflows below map into the six views defined in [UI and acceptance](07-ui-and-acceptance.md); they are not a second tab naming scheme:

| Workflow | Main flow | Required end state |
| --- | --- | --- |
| **Pack** | Select immutable input → inspect bytes/type → choose approved preset → optional recipients → review exact operation → queue | Receipt shows input/output hashes, sizes, timing scope, algorithm versions and download |
| **Open & verify** | Upload bundle → bounded inspection → choose key source if needed → verify → optionally recover to a new artifact | Separate envelope authentication, byte integrity and round-trip result; explicit failures |
| **Benchmarks** | Choose corpus/split → baseline/candidate → resource budget → run → compare | Per-file and aggregate results, uncertainty, failures and total overhead included |
| **Experiments** | Select candidate → inspect hypothesis/source card → configure bounded parameters → run controls | Candidate, baseline and ablation outcomes; no automatic promotion |
| **Mathematics** | Browse source registry → theorem/lemma card → verification stages | External report and local replay states shown independently |
| **History** | Filter runs → inspect frozen spec/receipt → duplicate as new run or cancel active run | Old receipts immutable; rerun obtains new attempt identity |

Never prefill results with the earlier speculative 2× or 10–30% figures. Before measurement show **Not measured**. A ratio of 1.0 is a real measured result and must not be the placeholder. Tag algorithms as **Established baseline**, **RH-inspired experiment**, **Proof-derived candidate**, or **Admitted implementation** only when the corresponding evidence exists.

Every screen needs empty, loading, disconnected, unsupported-host, budget-refused, queue-waiting, running, stopping, failed, completed and partial-evidence states where applicable. `completed` maps to ledger `succeeded`; stopping is a display of a pending stop request, not a new ledger status. Loading is not empty. A disconnected Comfy probe cannot mean the GPU is free. A cancelled benchmark keeps completed samples, marks the suite incomplete, and does not calculate a qualifying aggregate from the favorable subset. An authentication failure cannot offer recovered content as verified.

Keyboard navigation, accessible names, status text not encoded by color alone, copyable receipt IDs, and bounded progressive log rendering belong to the initial implementation. Tool/version hashes belong in expandable details; the primary flow explains the choice and its effect on the user's files.

## 6. Acceptance checks that resolve actual risks

Focused integration coverage must demonstrate: new CPU execution is actually claimable; concurrent direct renders are refused while it owns the pool; queued followers cannot deadlock it; expired external-child leases reclaim the same owner; superseded workers cannot commit; duplicate admissions produce one attempt; cancel waits for terminal confirmation; payload/error traces contain no key material or authorization handles; upload origin/size checks run before buffering; malicious advisory names cannot select an output path; malformed containers cannot publish a restored file; the Riemann page is reachable from both existing workspace switches.

Follow `AGENTS.md` for the native DGX implementation gate, frozen research expectations, scans and exact source/build identity. Planning-only documentation does not justify running app builds or production experiments. Future code validation must preserve unrelated work, accepted media and old receipts; deployment/service restarts require their applicable existing authorization and slot/rollback procedure.

The feature is complete when the specified operations, ownership and verification paths work with honest outcomes. A faster new codec or a useful theorem-derived algorithm is a separate research result and cannot be required as a fabricated completion badge.

## 7. Reconciliation against the current tree (2026-12-01, main 6b6122d6)

Source re-read at `6b6122d6`; nothing below was built or tested. Since `946e28e1` only five seam files changed: `components/nav-links.tsx` (a Director link), `lib/projects/render-job-server.ts` (seeds, size refusal, planner restore at the idle point), `lib/server/sqlite.ts` (revision `2026112501`, `director_turn_traces`), `lib/projects/planner-residency.ts` and the new `lib/projects/planner-restore-obligation.ts` (PR #349). Every other file in §1 is byte-unchanged. Line numbers are current.

### Seam table at 6b6122d6

| Seam (file:line) | State now | Integration requirement |
| --- | --- | --- |
| `app/rnd/layout.tsx:8-10` | Plain wrapper. `app/rnd/forensics/layout.tsx:82-84` is the only layout that renders `RndWorkspaceNav` | Add `app/rnd/riemann/layout.tsx` that renders the shared workspace row, as the Forensics layout does, plus `page.tsx` |
| `components/rnd/workspace-nav.tsx:7` | `startsWith("/rnd/forensics")` Boolean. It has no segment boundary, so `/rnd/forensicsx` also lights Forensics | Replace it with one shared list `[/rnd, /rnd/forensics, /rnd/riemann]` and the `activeNavHref` rule (`path === href \|\| path.startsWith(href + "/")`, longest match). `/rnd/riemannx` then resolves to `/rnd` and never lights Riemann |
| `components/rnd/lab/lab-shell.tsx:390-395, 408` | Second inline switch: a Generation `<span aria-current>` and one `<Link href="/rnd/forensics">` inside the breadcrumb | Render the siblings from the same shared list. `tests/lab-shell.test.mjs:300` asserts the exact trail `Generation Lab Forensics Lab / …` and must change with it |
| `components/nav-links.tsx:53-55` | `activeNavHref` is unchanged and already lights `/rnd` for `/rnd/riemann` | Add no new main-nav entry. Coverage is `tests/producer-navigation.test.mjs:72-74` (only `/docs/api`, `/docs-extra`); no test covers `RndWorkspaceNav` today |
| `lib/projects/gpu-job-store.ts:29-42` | `JobKind` union | Add `"riemann-task"` |
| `gpu-job-store.ts:148-182` `traceJobCreated` | Emits the whole `payload` in `meta` | The Riemann payload holds ids and hashes only. Its trace path can use the default `["next-api","ledger","worker-lease"]` |
| `gpu-job-store.ts:449-456` `activeGpuJob` | `kind IN ('render-stage','render-chain','workflow-package','training','forensic-analysis')` | Add `'riemann-task'` |
| `gpu-job-store.ts:2065-2108` `createForensicAnalysisJob` | Inserts `job_class='gpu'`, `status='queued'`, `project_id='__library__'`, a `resource_type` and `resource_id=attemptId`, with payload `{version, experimentId, attemptId, specSha256, application}`. It runs inside a named SAVEPOINT, so it nests in the caller's transaction, and initialization is synchronous | Copy this pattern into `createRiemannTaskJob`: the run, the idempotency record and the job are created in `initialize` under the same savepoint. Do not copy `createTrainingJob`'s `transaction()` (`:361`, `BEGIN IMMEDIATE`), which cannot nest |
| `gpu-job-store.ts:2909-3050` `claimNextGpuJob` | Busy rows `:2943-2951` and candidates `:2975-2984` filter `job_class='gpu'`. The live-external-child owner is still named `liveTraining` (`:2961-2967`, `kind IN ('training','forensic-analysis')`) | Add `'riemann-task'` to `liveTraining`'s list. `pickGpuClaim` (`:2896`) gives a Riemann row no engine family, so a resident-engine job can be claimed ahead of it. Show that waiting reason |
| `gpu-job-store.ts:2362` `ownsActiveJobLease`, `:2398` `updateJobStrict`, `:2692` `mergeJobResultStrict`, `:3053` `heartbeatJob`, `:2794` `requestStopJob` | All kind-agnostic. `updateJob`/`updateJobStrict` reset `stop_requested` on a terminal status | Use them unchanged |
| `lib/server/sqlite.ts:457-458`, `:4106-4108` | `idx_forensic_one_active_experiment` (unique `resource_id` per active forensic job) and `idx_cockpit_jobs_one_active_training` | Add an equivalent partial unique index for `kind='riemann-task'` on its run id |
| `lib/projects/gpu-busy.ts:129-136` `forensicBusy` | Queued counts for direct callers. The worker form excludes its own id and counts only claimed/running jobs | Add a `riemannBusy(exceptJobId?)` with the same shape and add it at all four call sites: `gpuBusy` `:215`, `reserveDirectHeavyGpu` `:399`, `reserveHeavyGpuForMaintenance` `:570`, `reserveHeavyGpuForWorker` `:608` (the worker form, so it never waits behind queued followers). Maintenance's `anyActiveGpuClassRow` (`:531-541`, `job_class='gpu'`) already covers it |
| `lib/projects/render-job-server.ts:2840-2911` `runGpuJob` | The forensic dispatch is first (`:2847-2853`), training is at `:2881-2892`. Any unregistered kind reaching `:2913-2925` is failed with "No worker is registered for GPU job kind" | Add `if (job.kind === "riemann-task")` beside `:2847` and pass `{workerName, owner, generation, leaseMs: LEASE_MS, heartbeatMs: HEARTBEAT_MS}` (`:230-232`, 30 s and 5 s) |
| `render-job-server.ts:2707-2709`, `:2733`; `:2492` | The worker treats any `jobClass === "gpu"` row as pending work and asks for the planner back only when idle. `ensureGpuJobWorker()` wakes the worker | Riemann admission calls `ensureGpuJobWorker()` after a new (not replayed) admission, as `lib/forensics/execution-server.ts:231` does |
| `lib/forensics/execution-server.ts:1375-1712` | The child is an external forensic service reached by RPC. The launch intent `result.forensicLaunch` is merged at `:1554` before `execute` (`:1557`). Re-entry treats that marker as "may be running" (`:1492`, `ForensicUnresolved` at `:1573`). On loss it keeps the shared lease and records `phase: "service-state-unresolved"` (`:1698-1702`). Stop is `action: "cancel"` followed by status polling (`:1568`) | This is the pattern to mirror for write-ahead, reattach and unresolved state |
| `lib/projects/queue-admin.ts:129-146`, `:151-160`, `:297-317` | Ternary kind labels. `killQueueItem` falls through to a generic `requestStopJob` | Add a "Riemann task" label and a run label. The sweep (`app/api/queue/route.ts:34-41`) touches only shots and batches, so Riemann rows are never swept |
| `lib/trace/topology.ts:195-222`, `lib/trace/snapshot.ts:314` | Not in §1. A missing kind falls back to `gpu-worker`/raw kind and is counted as a "render", not "compute" | Add Riemann cases to both, so its rows are labelled correctly |
| `lib/projects/model-residency.ts:2495-2569` `prepareForensicCpuAnalysis` | DGX-only (`:2537`). Caps `ramBytes` 64 MiB to 8 GiB, scratch 1 MiB to 16 GiB, threads 1 to 4, timeout 1 to 1,800 s (`:2539-2543`), plus 8 GiB host and 1 GiB scratch reserves. Planner label `"forensic-analysis"` (`:2546`) | Add a separate `prepareRiemannTask` and `requirementId: "bounded-riemann-<profile>-v1"`. Never call the forensic function |
| `lib/projects/planner-residency.ts:608`, `:650`, `:728`; `planner-restore-obligation.ts:124` | `PlannerReleaseRender.workload` is `still\|clip\|training\|forensic-analysis\|idle-reclaim`. A real release writes a durable obligation (`markPlannerRestore` `:1736-1745`) except for `idle-reclaim` and `forensic-analysis`, which call `clearPlannerRestoreObligation()` with no expected record. That deletes an obligation another process wrote for a still or clip. `already-down` returns before marking (`:693`) | Add `"riemann-task"` to the union, give it a `what` label, and have it mark a restore like `training`, never clear one. Add a regression next to `tests/planner-restore-after-renders.test.mjs:129-134`. No current test names `forensic-analysis` here |
| `lib/server/sqlite.ts:198`, `:218-231`, `:4988-5027` | `SQLITE_RUNTIME_SCHEMA_REVISION = 2026112501`. `migrate` runs `applySchema` and `applyForensicSchema` in one `BEGIN IMMEDIATE`. A cached HMR connection migrates only when the constant differs | Add `CREATE TABLE/INDEX IF NOT EXISTS` (and `ALTER … ADD COLUMN` in try/catch) and bump the constant once, with a dated comment line. No test pins the value. The migration tests assert `revision > legacy`. `director_turn_traces` was added without its own bump |
| `proxy.ts:47`, `lib/server/browser-origin.ts:321+`, `:269` | One literal matcher plus `UNPROXIED_BODY_ROUTES`. `tests/browser-origin-proxy.test.mjs` (b)-(d) hold the matcher, the list and the route tree to one another | A raw `PUT /api/riemann/uploads/[id]/bytes` needs a list entry (`methods: { PUT: ["application/octet-stream"] }`), an anchored matcher exclusion, and `refuseBrowserRequest(request, { bodyTypes })` as the first statement of every handler in that file. JSON routes stay proxied (10 MiB cap) |
| `lib/forensics/export.ts:13-14`, `:205-209`, `:213-226`; `sqlite.ts:446-456` | Export identity is `forensic_exports(id, case_id, receipt_id, archive_sha256, byte_length, include_originals)`, immutable by trigger. The file is `forensicRoots().exports/<id>.tar`, capped at 4 GiB. `readExportBundle(id)` streams it verified against the recorded SHA-256 | Resolve by export id through `getForensicExport`/`readExportBundle` only. Never take a path or read the exports root directly |
| `lib/agent/jobs.ts:78-105` | `agentJobStatus` and `cancelAgentJob` are kind-agnostic: any job id resolves, and its artifact is `null` without a Generation Receipt | No change needed. Riemann artifacts stay on `/api/riemann/artifacts/[id]` |
| `lib/server/bounded_cpu.py`; `lib/server/cpu-ownership-contract.ts:2`; `lib/server/cockpit-python.ts:53-68` | Prism-only. The SHA pin constant is in the contract, and enforcement (`prismCpuArgs`) is in `cockpit-python.ts` | Do not reuse it |
| `lib/training/trainer-process-server.ts:133-260` | Closest owned-child precedent: `systemd-run --user --scope --collect --unit=…`, `detached`, pid plus `/proc` start ticks, process-group SIGKILL (`:248`). It is hard-wired to `trainer_supervisor.py` and guarded by `scanTrainerSpawns` | Copy the pattern into a Riemann-specific launcher. Do not call it. `processIdentityOf`/`processIdentityAlive` (`planner-restore-obligation.ts:72-81`) give pid, start-tick and boot-id identity. RSS, disk and wall-time enforcement must come from scope properties (`MemoryMax`, `CPUQuota`, `TasksMax`; see `scripts/forensics-evaluation/evaluation.py:907`) or rlimits |
| `scripts/spark/studio-ensure.sh:120-132`, `:323-340`; `scripts/spark/activate-next-slot.py:414-423`; `scripts/workspace-reset/host.mjs:286-306` | Deploy guards read `/api/system` `busy` (`gpuBusy`), `/api/queue` rows and `training_live` (on-disk `supervisor.pid`). Slot activation and reset require an empty `/api/queue` | Riemann rows are seen while Next is up. A child in its own scope is invisible to these guards while Next is down unless an on-disk liveness record and check like `training_live` is added |
| `lib/system/services.ts:221` | Refuses to stop the forensic service while `forensic-analysis` rows are active | Add the same guard if a Riemann provider runs as a service |

### Stale or incomplete blueprint statements

1. §1 table: "`workspace-nav.tsx` treats every non-forensics path as Generation Lab" is true, but its test has no segment boundary (`/rnd/forensicsx` lights Forensics). The shared definition must fix this. The R&D row is rendered only by `app/rnd/forensics/layout.tsx`, not by `app/rnd/layout.tsx`.
2. §1 table and §6: "reachable from both existing workspace switches" now also means updating `tests/lab-shell.test.mjs:300`, which pins the two-sibling trail text. The command palette (`components/command-palette.tsx:103`) has a Forensics entry and no Riemann one.
3. §2: "`gpu-busy.ts` … four call sites" is still exact (`:215, :399, :570, :608`). The recovery query is still named `liveTraining` (`gpu-job-store.ts:2961`).
4. §2: "Dispatch through `runGpuJob` before its shot/chain branches" is incomplete. It must also come before `:2913`, which fails any unrecognised GPU-class kind.
5. §3: "releases the planner with a forensic workload label" now has a side effect the blueprint omits. Since `6dc71bbd` (r11), and durably since PR #349, that label clears the shared restore obligation. Riemann must use its own label that marks a restore. Whether the forensic clear is itself a defect is a separate question for the owner.
6. §3: "its hash is pinned in `cpu-ownership-contract.ts`" is right about the constant, but the check runs in `lib/server/cockpit-python.ts` (`prismCpuArgs`).
7. §1 table: the seam table omits `lib/projects/planner-residency.ts`, `lib/projects/planner-restore-obligation.ts`, `lib/trace/topology.ts`, `lib/trace/snapshot.ts`, `lib/system/services.ts` and the Spark deploy guards above. All of them branch on job kind or queue idleness.
8. §2 lists no unique active-row index. Both comparable lanes have one (`sqlite.ts:457`, `:4106`).
9. Because a Riemann row is `job_class='gpu'`, `isGpuWork` (`planner-residency.ts:363-365`) blocks a planner start while one is queued, and `latestGpuWorkUpdateAt` (`gpu-job-store.ts:610-618`) counts it as possible ComfyUI activity. This is intended serialization, but the UI must say so.
