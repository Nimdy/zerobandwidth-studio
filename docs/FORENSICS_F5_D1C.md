# F5 D1c — stopped at evidence adoption (2026-10-02)

D1c's generalized numerical gate passed all 23 cases. The first atomic training
process then completed 1,000 steps, but Cockpit rejected its result because the
service manifest mixed historical v1 and D1c admission authorities. The sealed
receipt is **failed**, with zero adopted outputs. Every successor was stopped.
No deterministic training or held-out render ran. Neither three-run group can be
evaluated under `forensic-spatial-repeatability/v1`.

This document records a separate experiment. Existing v1, D1 and D1b documents,
fixtures, datasets, cameras, policies, artifacts and receipts remain unchanged.
The frame-11 visibility defect remains D2.

| Requested result | Observation |
| --- | --- |
| Generalized reducer | Separate AOT collector retains native pixel arithmetic and warp contributions in unique intersection/warp/component slots, with active-write bits. Stable CSR handles current intersections; one reducer per Gaussian/component sums original intersection order, then warps 0–7, using binary32 nearest-even addition and signed FTZ. |
| Native semantics validation | All 23 gates passed: initialization, archived step 500 and archived step 1,000 at all seven training views, plus zero-intersection and multiple-batch stress cases. Three fixed-input trials per case were exact for defined forward outputs, partials, write masks and reductions. CPU serial reductions matched exactly. |
| Three atomic runs | Run 1: service completed; Cockpit receipt failed; raw evidence remains unadopted. Runs 2 and 3: not run after the stop. |
| Three deterministic runs | None run after the stop. |
| Policy verdicts | Both groups unevaluable because three complete validated train/render/evaluation/consistency chains are absent. No new threshold or substitute verdict was introduced. |
| Residual-region IoU | No D1c held-out evaluations or pairwise IoU results. |
| Frame-11 P95 | No D1c measurement. Its existing visibility defect and historical findings remain unchanged. |
| Training trajectories | No eligible pair exists for atomic/atomic, deterministic/deterministic or atomic/deterministic comparison. Raw run-1 checkpoints and observations are retained as unadopted evidence. |
| Runtime/resource cost | Raw atomic observations are below; deterministic cost and the comparative ratio are unmeasured. |
| Full-duration improvement | Undetermined. Passing the generalization gate does not establish full-training repeatability. |
| Sufficiency of atomic ordering | Not established for the original full-duration instability by this stopped D1c experiment. Earlier D1/D1b conclusions remain unchanged. |
| Next decision | Separately approve an authority-envelope correction, a real producer/consumer regression with both historical and D1c admissions present, and a newly frozen D1c rerun. Preserve this failed attempt and all gate results. Keep numerical code, recipe and policies unchanged. |

The independent gate audit verified 344 isolated tile/warp comparisons and 184
whole-image warp comparisons. All 21 archived state/view cases had distinct
visibility and intersection signatures. The empty case had zero intersections;
the clustered case had 4,096 intersections in its fullest tile, ten active
original batches and 23,012 writes from later batches. The largest native/control
absolute difference was `3.0517578125e-5`. Every component passed its prospectively
defined exact-integer floating-point bound; the maximum observed fraction of its
own pair bound was `0.5549183408519398`. These bounded checks do not establish
universal compiled-contribution equality or reconstruction accuracy.

The [diagnostic CUDA source](../forensics-server/spatial_d1c_native.cu) and
[scientific wrapper](../forensics-server/spatial_d1c.py) leave the production
gsplat binary unchanged. The original 9,096-byte local arithmetic region is
byte-identical; AOT source, compiler inputs, binary, disassembly and governed
CPU-only build/import evidence are retained. No compiler or JIT was granted to
the GPU jobs. Native forward, projection backward, loss, initialization, Adam,
constraints, sampled views and checkpoints at 500/1,000 remain frozen.

The failure writer is [server.py](../forensics-server/server.py), lines 234–238:
the ordinary scene envelope inserts `sceneExecutionAdmission`, then overlays
`d1cContext` while retaining that historical field. The guard in
[execution-server.ts](../lib/forensics/execution-server.ts), line 992, requires
that field to be absent or null on D1c results. Both D1c scope and host match.
Replaying the unchanged manifest fails twice; omitting only the historical field
in a private in-memory diagnostic makes manifest parsing pass. Original bytes
were not edited, no receipt was repaired and no adoption or recovery was tried.
This isolates the observed parser rejection; it does not establish that all
subsequent adoption checks would pass.

Raw, **unadopted** atomic run 1 contains exact archived initialization for all five
families, the frozen 1,000-view sequence, finite retained tensors, 16 diagnostic
snapshots, and parameter/Adam/RNG checkpoints at 500 and 1,000. Its recorded final
count is 4,096 and final loss is `0.19208291172981262`. These are source
observations, not an accepted campaign result or a repeatability verdict.

| Raw unadopted resource observation | Value |
| --- | ---: |
| Instrumented training/report duration | 81.134 s |
| Included observation timer | 56.368 s |
| Governed command duration | 93.335 s |
| Torch peak allocated / reserved | 40,638,464 / 50,331,648 bytes |
| Cgroup peak RAM / tasks | 3,271,876,608 bytes / 7 tasks |
| Final ordinary / candidate scratch observations | 40,604,464 / 8,181,207 bytes |
| Source outputs | 39 files; 41,511,032 bytes |
| Whole-device GPU polling | 45 samples; 0–3%, sample mean 1.31% |

The GPU samples are whole-device observations, not process-attributed utilization.
GB10 uses unified memory; Torch allocator peaks are not a separate VRAM cap.
Scratch figures are retained final observations, not an inferred peak. All
resource limits held, the command exited 0, no guardian intervention occurred,
and process, cgroup and device context settled. Observation scopes account for 56.368 s of the 81.134 s recorded duration;
those scopes include synchronization, so pure overhead is not isolated. No
uninstrumented performance ratio is inferred.

Before execution: 7,539 npm tests and 234 spatial Python tests passed with zero
failures/skips; bare TypeScript, five scanners, package hashes and diff checks
passed. CPU rehearsals and targeted guard mutations passed. Those checks missed
the real service's coexisting historical admission; the actual full-scene
producer/consumer boundary failed. D1c is therefore stopped, not qualified.

The private evidence archive is
`/home/user/.local/share/zerobandwidth/qualification/forensics-f5-d1c-20261002`.
It retains the freeze, all gate receipts/tensors, failed receipt, 39 hash-verified
unadopted outputs, independent audits, source snapshots and checks.

- Freeze SHA256: `75eb93960b1945e2abf0da2b124452314b332573a8287f86819d3f1c0fb9ea77`.
- Gate case: `b4de2f65-3104-44b8-807d-812d44a32878`.
- Failed atomic attempt: `44a24d0c-a19b-4c56-9a5f-a96fd2f9409b`.
- Failed receipt SHA256: `9fef1dd43ddb2fd3695ff163228844fc9e0f9036f87a50f801658c916041403f`.
- Gate audit SHA256: `b3e285de26ab5c7a628e0af03918657da3d0dfa1a554acc2183629bf2a312f9a`.

No numerical or envelope repair was made after the stop. No v2, fixture repair,
D2, D3, push or merge occurred. Accuracy, fixture validity, iteration sufficiency
and Gaussian-capacity sufficiency remain separate questions.
