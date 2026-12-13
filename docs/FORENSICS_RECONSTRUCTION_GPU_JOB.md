# Forensics: the governed Gaussian reconstruction job (#18)

**Status: ACTIVATED on the DGX Spark 2026-12-11 (§8b): both governed in-app smokes passed; the four DA3-BASE TUM
runs are done ([proposal §10](FORENSICS_RECONSTRUCTION_DA3_GPU_PROPOSAL_TUM.md#10-results-dgx-spark-2026-12-11)); the
one approved Gaussian training on TUM completed 2026-12-11 ([proposal §11](FORENSICS_RECONSTRUCTION_GPU_PROPOSAL_TUM.md#11-execution-record-2026-12-11)).** Branch `recon/governed-gpu-job-20261211`. Owner decision 2026-12-10: option A, a permanent photographic reconstruction capability
that runs on the existing GPU worker, native Forensics service, resource guardian, job ledger and cancellation, with no
new scheduler or execution architecture. The run it exists for is specified in
[FORENSICS_RECONSTRUCTION_GPU_PROPOSAL_TUM.md](FORENSICS_RECONSTRUCTION_GPU_PROPOSAL_TUM.md). Its output is a
**RESEARCH_RECONSTRUCTION, UNQUALIFIED**, at the incremental model's relative scale; F5 stays EXPERIMENTAL / UNQUALIFIED
([FORENSICS_F5.md](FORENSICS_F5.md)). DA3-BASE runs on the same path as its own analyzer, `learned-geometry` (§6,
activated 2026-12-11).

## 1. Two analyzers on the existing path

| Analyzer | Kind | Inputs (sealed receipts) | Output |
|---|---|---|---|
| `scene-geometry-localize` (`scene-geometry-localize/v1`) | CPU, 2 GiB, 4 threads, 30 min | one `scene-geometry-incremental/v1` receipt + the held-back `photo-normalization/v1` receipts | `localization.json` (`forensic-localization/v1`) |
| `gaussian-reconstruction` (`gaussian-reconstruction/v1`) | GPU, 16 GiB host, 8 GiB device, 2 threads, 3 h | the incremental model + its localization receipt | `reconstruction-report.json`, `gaussians.ply`, `heldout-renders.npz`, `evaluation.json` |

Both are posted as ordinary forensic experiments (`POST /api/forensics/experiments`); nothing else starts them.

- **Next** admits through `admitForensicExperiment` / `runForensicAnalysisJob` (`lib/forensics/execution-server.ts`):
  one `cockpit_jobs` ledger row, the heavy-work lease (`reserveHeavyGpuForWorker`) and the residency guardian
  (`prepareForensicGpuAnalysis`, under its own named requirement `bounded-forensic-reconstruction-gpu-v1`, which never
  widens an existing tuple). A guardian refusal stops the job; it is not retried.
- **Native**: Service.dispatch → Runner → `run_gpu_command` → the candidate GSplat child
  (`spatial_candidate_driver.run_candidate_command`), the path `research-scene-render` already uses: one sibling
  systemd scope `zb-forensics-gpu-<attempt>.scope`, Landlock and seccomp, three exact CUDA device nodes, the 8 GiB host
  floor sampled every 0.25 s, cancellation and the hard timeout as scope stop + exact kill, and exact settlement.
- **Progress**: the child appends `progress` rows (step, Gaussians, loss, elapsed) to its write-only telemetry file;
  the service's status for a running reconstruction carries the newest row as `progress`, and Next surfaces it as
  `reconstructionProgress`.
- **Workspace**: `GET /api/forensics/reconstruction/<receiptId>?caseId=<case>` returns the closed
  `forensic-reconstruction-scene/v1` descriptor (PLY link, every camera, registration failures, hashes, labels) the
  existing 3D workspace reads. The PLY is a derived artifact (role `other`) with lineage to every input. The case
  reconstruction workspace draws it over the incremental reconstruction it was trained from, as its own "appearance"
  standing, after re-checking case, descent, SHA-256 and length ([FORENSICS_BROWSER_WORKSPACE.md](FORENSICS_BROWSER_WORKSPACE.md),
  "Trained splat").

## 2. What is frozen

- **Registry** `forensics-server/reconstruction-configs.json`: configurations `3dgs-tum-640x480-30k/v1` (the TUM run:
  30,000 steps, seed 42, native 640×480, SH degree 3, gsplat 1.6 DefaultStrategy, densify 500–15,000 every 100) and
  `3dgs-smoke-synthetic-200/v1` (200 steps at 160×120, the smoke), and criteria `reconstruction-evaluation/v1`.
  Reals are decimal strings; a request names `configId` + `configSha256` + `criteriaId` + `criteriaSha256`
  (`GET /api/forensics/analyzers` lists them as default parameters). An undeclared id or hash is refused.
  A second recipe, `gaussian-reconstruction-da3-init/v1` (configuration `3dgs-tum-640x480-30k-da3init/v1`, criteria
  `reconstruction-evaluation-da3init/v1`, each paired only with the other), trains from a sealed DA3-BASE
  `learned-geometry` run and its `scene-geometry-localize-da3/v1` localization; the admission names both recipes.
  Method and runbook: [FORENSICS_RECONSTRUCTION_DA3_INIT_GSPLAT_TUM.md](FORENSICS_RECONSTRUCTION_DA3_INIT_GSPLAT_TUM.md).
- **Admission** `forensic-reconstruction-admission/v1`, constructed by the service (`admit-reconstruction`), binds the
  implementation hash, the eleven reconstruction source files, the registry hash, the capsule environment, the GPU
  profile, the resource tuple and the host fingerprint. Any change invalidates it; the job then refuses.
- **Capsule** `gsplat-bootstrap/v1`: the spatial environment's capsule plus the pinned gsplat 1.6.0 identity (source
  commit, wheel, installed manifest and prebuilt sm_121 extension hashes). The child refuses JIT extension builds.
- **The one sandbox addition**: training uses cuBLAS gemm and cuDNN, which GB10 (sm_121) loads through the driver's PTX
  JIT. The reconstruction workload therefore carries one exact READ_FILE grant of `libnvidia-ptxjitcompiler.so.*`,
  through the qualified spatial sandbox's own `apply_gpu_ptxjit_compiler` (no directory, symlink, writable scope or
  device right; `CUDA_CACHE_DISABLE=1` unchanged), and the candidate re-validates it (`reconstruction_ptxjit`). Without
  it the first `torch.cdist` failed with `CUBLAS_STATUS_ALLOC_FAILED` (smoke run-c). No other job gets the grant.

## 3. Training never sees a held-back photograph

The input order is fixed: model, localization record, the primary model's registered training frames (record order),
then the localization record's registered held-back frames. A held-back photograph whose bytes were **any** mapper
input is refused (`heldout-in-training`). The child loads training cameras and pixels only; held-back pixels are opened
after the last optimizer step, for scoring. Localization registers each held-back photograph against the frozen model
(pycolmap 3.13 absolute pose, COLMAP's own focal-estimation rule in estimated-intrinsics mode); a photograph that does
not register is reported as a registration failure in the localization record, the report and the evaluation.

## 4. Terminations and bounds

Typed terminations: `completed`, `time-cap` (soft at 10,200 s, inside the 10,800 s hard timeout), `non-finite`,
`device-memory-cap` (torch out-of-memory inside the 8 GiB device fraction) and `gaussian-count-bound`. A non-completed
run still writes its outputs, then fails: the receipt is a failure with its partial evidence. **No retries, no tuning,
no second run.** Densification stops adding at 1,600,000 Gaussians and the hard bound is 2,000,000, so the PLY
(62 float32 per Gaussian) stays under the 512 MiB derived-artifact limit (about 496 MB at the bound). This is lower than
the proposal's 4,000,000 and is for the owner's review: a run that reaches the bound terminates `gaussian-count-bound`.

## 5. What is reported, and what is not

Every report carries the labels: *appearance at estimated poses — not camera accuracy*; *registration against the
frozen incremental model, accuracy not established by this job*; *rendered expected camera-z depth, not measured
geometry*; RESEARCH_RECONSTRUCTION; UNQUALIFIED; relative scale. `evaluation.json` keeps four sections apart:
appearance (PSNR/SSIM on held-back views at their estimated poses, and on training views), registration (successes and
every failure), and **metric-scale, similarity-aligned and physical-geometry evaluation, each marked "not computed by
this job"**: those come from the evaluation harness ([FORENSICS_RECONSTRUCTION_EVALUATION.md](FORENSICS_RECONSTRUCTION_EVALUATION.md))
against sensor data, never mixed into this receipt. The runtime block records wall time, training wall and GPU time
(CUDA events), torch peak allocated/reserved, host peak RSS and CPU time; the scope records its own peak memory.

## 6. DA3-BASE: the `learned-geometry` analyzer (recipe `learned-geometry-da3-base/v1`)

**Status: ACTIVATED 2026-12-11 (§8b); the four approved DA3-BASE TUM runs succeeded (proposal §10).** Branch
`recon/da3-governed-20261211`. `gaussian-reconstruction` refuses the DA3 recipe with `recipe-analyzer-mismatch`; DA3-BASE
runs only as its own analyzer, on the same path as everything above: `admitForensicExperiment` / `runForensicAnalysisJob`,
the heavy-work lease, the guardian (`prepareForensicGpuAnalysis`) and Service → Runner → `run_gpu_command` → the
candidate child. No scheduler, process model or execution architecture was added.

| | |
|---|---|
| Inputs | 2–16 sealed `photo-normalization/v1` display PNGs, one size, role `learned-geometry-image`. **Images only**: no pose, depth or calibration exists in a request (condition `images-only`). |
| Registry | `forensics-server/learned-geometry-configs.json`: `da3-base-images-only/v1` (2–16 views, ≤640×480) and `da3-base-smoke-synthetic/v1` (exactly 2 views, ≤160×120). Each pins the provider lock's identity (source commit, archive, weights revision and hashes), `processRes` 504, the owner's caps, and its approval text. A request names `configId` + `configSha256`; admission refuses omitted parameters. |
| Owner caps (2026-12-11) | ≤12 GiB device memory, ≤10 min per subset, **one** forward pass, **no** retries. Recorded in every configuration and in the admission. |
| GPU profile | its own, `da3-base-cuda/v1`: 12 GiB device budget, same address-space and task limits as the spatial profile. The spatial `gsplat-cuda/v1` profile (8 GiB) and every existing tuple are unchanged. |
| Tuple | 16 GiB host, 512 MiB scratch, 2 threads, 600 s hard timeout; guardian requirement `bounded-forensic-learned-geometry-gpu-v1` (host need 16 + 12 + 8 GiB reserve). |
| Admission | `forensic-learned-geometry-admission/v1`, built by the service (`admit-learned-geometry`), binds the implementation hash, the ten source files (child, policy, job, registry, protocol, the provider's import guard, allow-list, provider, network and lock), the registry hash, **both** capsules (the DA3 capsule and the candidate capsule), the DA3 identity, profile, tuple, caps and host fingerprint. Any change invalidates it. |
| DA3 capsule | `forensics-da3-environment/v1` (`FORENSICS_DA3_CAPSULE`), written by `forensics-server/provision_learned_geometry.py` from `~/.local/share/zerobandwidth/da3-base-v1`: every lock wheel re-hashed and every installed file checked against its wheel's RECORD (evo/plyfile refused, unrecorded files refused), the pinned source archive re-hashed and its extraction compared member by member, the `.pth`, the weights against the lock, the interpreter and its loader closure. Only `src/` of the source and runtime files are granted, read-only. |
| Final image | the candidate's `cuda_workload.py` gains one branch for workload `forensic-learned-geometry-workload/v1`: its profile must be `da3-base-cuda/v1`; the ten sources and the weights must be exact read grants; the identity and weights must equal the DA3 capsule's; the inputs, roles and four outputs are closed; CPU ≤600 s and file size ≤192 MiB (`proc_cpu.command_rlimits`). The PTX JIT grant is the reconstruction's, through the same `apply_gpu_ptxjit_compiler` and `reconstruction_ptxjit`; nothing else is widened. |
| Licence boundary | unchanged. The DA3 import guard is installed before any DA3 module loads and audits the whole process at the end; a run whose audit is not `allowed` terminates `import-audit-refused` and is not adopted. The job's own verified files are recorded as `host` modules **by file** (never by name; a DA3 or deny-listed name is never host). The allow-list was not widened. |
| Outputs | `learned-geometry-report.json` (written last: import audit, peaks, wall time, caps, labels), and the provider's own `reconstruction.json` and `artifacts.json` **byte for byte** (`da3_provider.render_outputs`, the same bytes `write_outputs` writes), with every camera, depth, confidence and geometry `.npy` kept byte for byte in one stored archive `learned-geometry-arrays.npz` under its `artifacts.json` name. The report records torch peak allocated/reserved, host peak RSS, wall, load and forward times; the scope journal records the cgroup's peak. |
| Labels | confidence: *model output, not physical accuracy*; scale: relative; method: learned estimate, not a measurement; RESEARCH_RECONSTRUCTION; UNQUALIFIED. |
| Terminations | `completed`, `device-memory-cap` (torch OOM inside the 12 GiB fraction, or reserved above it), `forward-pass-cap` (a forward pre-hook refuses a second pass), `provider-refused`, `import-audit-refused`. Nothing is retried. |

The 12 GiB is enforced as Torch's per-process memory fraction plus the guardian's admission; there is no kernel VRAM
cap on GB10's unified memory, and the report says so.

**Note on ComfyUI.** [FORENSICS_RECONSTRUCTION_DA3_GPU_PROPOSAL_TUM.md](FORENSICS_RECONSTRUCTION_DA3_GPU_PROPOSAL_TUM.md)
§6 says ComfyUI is never freed for a DA3 job. The governed path's guardian does what it does for every forensic GPU
job: it refuses on a busy Comfy queue and then asks Comfy's own owner (`freeComfyMemory`) to unload models before
checking host memory. This lane follows the governed path; the proposal's sentence predates it and is for the
owner to reconcile.

## 7. Smoke test (DGX Spark, 2026-12-10)

Owner-approved (≤200 steps, ≤2 min, empty queue), held under the Spark heavy-work lock. The harness
(`forensics-server/tests/reconstruction_governed_smoke.py`, fixture `tests/reconstruction_fixture.py`: a procedural box,
12 training views at 160×120, one unregistered mapper frame, two registered held-back views and one failed) drives the
real native path: a freshly built `gsplat-bootstrap/v1` capsule, `admit-reconstruction`, the registry entry,
`execute`, status polling with `progress`, the candidate child in its own scope, settlement and adoption. It does
**not** pass through Next's ledger, heavy lease or residency guardian (that would need a deployment, and the guardian
acts on ComfyUI); those are covered by `tests/forensics-reconstruction-governed.test.mjs` with the service stubbed, and
the first governed probe of the runbook (§8, step 7) exercises them for real.

| Run | Result | Attempt wall | Scope peak memory | Torch peak (alloc / reserved) | Notes |
|---|---|---|---|---|---|
| run-c | failed, `CUBLAS_STATUS_ALLOC_FAILED` at the first `torch.cdist` | 14.1 s | 3.83 GB | — | PTX JIT compiler denied (EACCES); fixed by the grant in §2 |
| run-d | **succeeded**, `completed`, 200/200 steps, 1,770 Gaussians | 24.2 s (training 3.86 s GPU) | 5.21 GB | 18.4 MB / 31.5 MB | held-back PSNR 13.7 dB / SSIM 0.41, training 13.9 dB; 2 registered, 1 registration failure reported |
| cancel-a | **cancelled** at step 70 (requested after step 50) | 20.7 s | 5.19 GB | 16.4 MB / 29.4 MB | classification `cancelled`, intervention `cancelled`, scope settled, receipt failed with partial evidence |

Run-d's retained evidence: PLY 440,489 bytes, held-back renders 423,902 bytes, resource journal 33,626 bytes for 87
samples (a 3 h run projects to ≈17 MB, under the 64 MiB reconstruction leaf and the timeout-scaled journal bound),
connect-syscall trace 2.2 MB (start-up dominated). Host peak RSS reported by the child is 7.24 GB; on GB10's unified
memory that figure includes the CUDA context's mappings. Minimum host memory available during the runs: 37.9 GB.
The held-back render was opened beside its photograph: the box faces sit where they should, coarse as expected after
200 steps. These numbers are a toy fixture's; they say the path works, not how the TUM run will score.

### 7a. DA3-BASE learned-geometry smoke (DGX Spark, 2026-12-11)

The one approved smoke (two synthetic 160×120 photographs, `da3-base-smoke-synthetic/v1`, one forward pass, inside
the caps), held under the Spark heavy-work lock with `/api/queue` empty and no GPU ledger work; ComfyUI stayed
resident and untouched (the harness calls the service directly, so the guardian's Comfy unload is not exercised).
Harness `forensics-server/tests/learned_geometry_governed_smoke.py`; capsules built fresh from the branch tree
(`provision_learned_geometry.py`: 7,543 read files, 986 read directories; `provision_spatial.py --phase gsplat-capsule`).

| Attempt | Result | Attempt wall | Scope peak memory | Torch peak (alloc / reserved) | Notes |
|---|---|---|---|---|---|
| smoke-a | refused before launch: no child, no GPU scope, no forward pass | 0.6 s | — | — | `unsafe evidence ancestor`: `qualification/` is now mode 0775 (it was owner-only when the reconstruction smoke ran). The work directory moved to a private `/tmp` directory; `qualification/` was not changed. |
| smoke-b | **child completed** (`completed`, 1 forward pass, 0 retries, import audit `allowed`, all four outputs written and re-read by the candidate's bounded reader, proof `pass: true`); **the governed attempt then failed** (`candidate-runtime-refused`, evidence `runtime-failed`) | 20.2 s (child 16.6 s: weights load 3.5 s, forward 3.8 s) | 5.56 GB | 0.99 GB / 1.39 GB | DA3's logger printed `[INFO ] using MLP layer as FFN` to stdout, the candidate's JSON-lines channel, and its event parser refused the run. Fixed after the smoke (the child sends every print to stderr, `ChildStdout` test + mutation); **the fix has not run on the GPU**. |

smoke-b's retained evidence: arrays archive 3,820,560 bytes, `reconstruction.json` 4,436, `artifacts.json` 5,053,
report 239,982, resource journal 27,426 bytes for 71 samples, connect-syscall trace 1.5 MB. Child host peak RSS
7.48 GB (on GB10 it includes the CUDA context's mappings); minimum host memory available 34.5 GB. Loaded third-party
distributions: PyYAML, addict, einops, numpy, omegaconf, pillow, safetensors, setuptools (`_distutils_hack`, already
on the reviewed allow-list), torch, typing_extensions; 32 DA3 modules; host modules `analyzer_cpu`, `cuda_workload`,
`learned_geometry_gpu_child`, `learned_geometry_policy`, `protocol`. Synthetic input: these numbers say the path
works, not how DA3 scores on any dataset. **A second smoke, to see the governed attempt succeed end to end after the
stdout fix, needs the owner's approval.**

## 8. Activation runbook (executed 2026-12-11, §8b)

Preconditions: `/api/queue` empty and no GPU ledger row active; the branch merged and deployed through
`scripts/deploy-dgx.sh`; no training or filmmaking work running.

1. Stop only the forensic service: `systemctl --user stop zb-forensics.service`.
2. Re-pin the base capsule through the existing provisioner, keeping every check
   (`python3 -B forensics-server/provision_spatial.py --runtime-root ~/.local/share/zerobandwidth/forensics-spatial-v1 --phase capsule`).
   If it refuses, stop and report; never edit the capsule by hand.
3. Keep the rollback copy: `mv ~/.local/share/zerobandwidth/forensics-spatial-v1/spatial-environment.json ~/.local/share/zerobandwidth/forensics-spatial-v1/spatial-environment.cuda-bootstrap-<date>.json`.
4. Write the gsplat capsule into the now-empty path (the phase never overwrites):
   `python3 -B forensics-server/provision_spatial.py --runtime-root ~/.local/share/zerobandwidth/forensics-spatial-v1 --phase gsplat-capsule --output ~/.local/share/zerobandwidth/forensics-spatial-v1/spatial-environment.json`.
5. Start the service the usual way (`scripts/spark/studio-ensure.sh`, which sets `FORENSICS_SPATIAL_CAPSULE` to that path).
6. Admit, with the service idle: `python3 -B forensics-server/reconstruction_job.py --admit` (it sends only the
   installed registry's hash over the owned private socket; the service constructs, checks and stores
   `reconstruction-admission.json` itself). Then `GET /api/forensics/analyzers` must list `gaussian-reconstruction`
   and `scene-geometry-localize` as available.
7. First governed probe through the app: the `3dgs-smoke-synthetic-200/v1` configuration on a small evaluation case,
   watched to settlement. Forensic cases are append-only (no route deletes one), so the evaluation case stays, named
   as one.

**Rollback**: stop the service, move the saved `spatial-environment.cuda-bootstrap-<date>.json` back to
`spatial-environment.json`, start the service; for the code, `scripts/spark/activate-next-slot.py rollback`.
The reconstruction admission file is kept as history and is invalid against the old capsule.

### 8a. Activating `learned-geometry` (executed 2026-12-11, §8b)

Preconditions as above, plus the owner-approved second smoke (§7a) succeeded on the merged commit. The candidate
bundle pinned in the spatial capsule must come from the deployed tree, because it carries the learned-geometry final
image; steps 2–4 above therefore run (or re-run) from the deployed tree.

1. Stop only the forensic service: `systemctl --user stop zb-forensics.service`.
2. Steps 2–4 of §8 from the deployed tree (gsplat capsule with this candidate bundle).
3. Provision the DA3 capsule into a NEW private directory, never inside the DA3 root (the tool never overwrites):
   `python3 -B forensics-server/provision_learned_geometry.py --da3-root ~/.local/share/zerobandwidth/da3-base-v1 --output-root ~/.local/share/zerobandwidth/forensics-da3-capsule-v1`.
   If it refuses, stop and report; never edit the capsule or the DA3 environment by hand.
4. Start the service the usual way. `scripts/spark/studio-ensure.sh` passes
   `FORENSICS_DA3_CAPSULE=~/.local/share/zerobandwidth/forensics-da3-capsule-v1/da3-environment.json` when that file
   exists (empty otherwise), next to `FORENSICS_SPATIAL_CAPSULE`; `forensics-server.sh start` sets it on the unit
   (`--setenv`, empty by default, so an unprovisioned install lists the analyzer as not provisioned), and a workspace
   reset recreates the unit with the captured value (its factory form sets it empty). Never hand-edit the unit.
5. Admit, with the service idle: `python3 -B forensics-server/learned_geometry_job.py --admit` (it sends only the
   installed registry's hash; the service builds and stores `learned-geometry-admission.json`). Then
   `GET /api/forensics/analyzers` must list `learned-geometry` as available.
6. First governed probe through the app: `da3-base-smoke-synthetic/v1` on two synthetic photographs in a small
   evaluation case, watched to settlement; the case stays (append-only, as above). Any real dataset run (TUM) needs
   its own owner approval under [FORENSICS_RECONSTRUCTION_DA3_GPU_PROPOSAL_TUM.md](FORENSICS_RECONSTRUCTION_DA3_GPU_PROPOSAL_TUM.md).

**Rollback**: stop the service, move `da3-environment.json` out of its runbook path (studio-ensure then passes an
empty `FORENSICS_DA3_CAPSULE` and the analyzer lists as unavailable with "DA3-BASE environment has not been explicitly
provisioned"), restore the spatial capsule as in §8, start the service. The learned-geometry admission is kept as history and is invalid against any other capsule.

### 8b. Activation record (2026-12-11)

Owner authority of 2026-12-11: install the updated service, rebuild the splat environment once, the two governed
smokes, then the four approved DA3-BASE runs (proposal §10). Private root
`<private development evidence>` (protected, `ACTIVATION.md` inside).

- **Code.** main `9d1716ac` (PR #484, which also wires `FORENSICS_DA3_CAPSULE` into the unit, step 4 of §8a), deployed
  with `scripts/deploy-dgx.sh` to slot-a, Next build `ofATnTf9CG-TGRge3zumg`; slot-b `qW1UECmabI99632LzwfNJ` is the
  rollback. The native tree is `git archive 9d1716ac forensics-server` (412 files, byte-equal to the deploy's staged
  source; tar SHA-256 `2d3b1438…`); the previous tree (the `4909e41c` install, 381 files) is kept byte-exact under
  `previous/`. Native tests on a disposable copy of the candidate before install: service 617 OK, science 243 OK.
- **Capsules.** Spatial: pre-activation `834886487f50…` kept as `spatial-environment.pre-activation-20261211.json`;
  `--phase capsule` → `44187c6d…` (kept as `spatial-environment.cuda-bootstrap-20261211.json`); `--phase
  gsplat-capsule` → `spatial-environment.json` `753a7d0f9dec3c60f65c43f398ace364e50340583b5e75e3823631111fd4a20d`
  (gsplat 1.6.0, commit `512d366b`). DA3: `forensics-da3-capsule-v1/da3-environment.json`
  `3d40c61f784c14c6545990bf9aa183641b18bb3dc405bb364a66d1b7566845b1` (7,543 read files, 986 read directories; source
  `3d835ec1`, weights `f4a6c9b3`). Every provisioner exited 0; nothing was edited by hand.
- **Service.** Restarted with the clean launcher environment (both capsule variables set); both admissions built by the
  service (reconstruction profile `spatial-cuda/v1`, 8 GiB device budget). Implementation digest
  `b930cd5a498e71ce…` → `e45b396f5d0bd09d1b984babc1bb7cf402ce2e122079138183f0b71100986c98`; tool-capsule environment
  `3a685230…` unchanged. Newly available: `gaussian-reconstruction` (env `753a7d0f`), `learned-geometry` (env
  `3d40c61f`), `scene-geometry-localize`, `spatial-runtime-probe`. Nothing previously available was lost;
  `gaussian-train` and `spatial-render` stay unavailable, as before.
- **Governed smokes, through the app** (Cockpit routes, `/api/queue` empty and the GPU worker idle before each
  admission; case "Reconstruction activation smoke 2026-12-11", 36 synthetic room-corner views at 160×120, 4 held
  back; mapper 32/32, localization 4/4):

| Smoke | Receipt | Result | Child wall | Observed | Torch peak (alloc / reserved) | Scope peak | Child peak RSS | Min host available |
|---|---|---|---|---|---|---|---|---|
| `gaussian-reconstruction`, `3dgs-smoke-synthetic-200/v1` | `7c84516e` | **succeeded**, `completed`, 200/200 steps, 866 Gaussians; held-back PSNR 18.78 dB / SSIM 0.587 (4/4), training 18.53 dB | 20.1 s (training 3.87 s GPU) | 41.1 s | 21.7 MB / 35.7 MB | 5.22 GB | 7.21 GB | 45.2 GB |
| `learned-geometry`, `da3-base-smoke-synthetic/v1` | `0626dd30` | **succeeded**, `completed`, 1 forward pass, import audit `allowed` | 15.2 s (load 2.7 s, forward 3.2 s) | 22.8 s | 0.99 GB / 1.39 GB | 5.57 GB | 7.51 GB | 115.8 GB |

  The held-back render was opened: coarse, layout in place. DA3's `using MLP layer as FFN` line now appears only in the
  child's stderr, so the stdout fix (§7a) holds on the GPU. Host memory available rose from about 45 GB to about
  122 GB during the first smoke, consistent with the guardian's normal model unload; ComfyUI was not touched by hand.
  A first smoke case (directly rendered 160×120 ring views) failed earlier at the CPU mapper (0/20 registered; the
  localization admission refused with "no primary model"), so no GPU work was admitted on it; the inputs were redesigned
  and pre-checked on the Spark's CPU before the governed run. Both smoke cases stay (cases are append-only).
- **Rollback.** Native and capsules:
  `bash <private development evidence>` (`--dry-run`
  first; restores `previous/`, the pre-activation spatial capsule, moves the DA3 capsule aside, restarts the service
  with the old environment). Next: `python3 -I -B ~/work/zb-studio/zerobandwidth-studio/scripts/spark/activate-next-slot.py
  rollback --record <private development evidence>`.

### 8c. Input-bound fix: deploy and native reinstall (2026-12-11)

Routine engineering after the TUM stop (§9, proposal §11); owner approval of both fixes, with the capsule rebuild
allowed where integrity needs it. Private root
`<private development evidence>` (protected, `ACTIVATION.md` inside).
No reconstruction, GPU job or write route was run.

- **Code.** PR #485, main `43764801` (tree `7461775c`): chain 13,699 pass / 0 fail / 0 skipped, research no drift,
  gates 9/9, API reference current; deliberate mutations 8 of 8 caught. Deployed with `scripts/deploy-dgx.sh` to
  slot-b, Next build `nni_TU0qNOjb9847wuytV`; slot-a `ofATnTf9CG-TGRge3zumg` (`9d1716a`) is the rollback.
- **Native.** `git archive 43764801 forensics-server` (412 files, equal to the deploy's staged source; three files
  differ from the `9d1716ac` install: `protocol.py`, `incremental_policy.py`, the test). Native tests on a disposable
  copy before install: service 619 OK, science 243 OK. The previous tree is kept byte-exact under `previous/`.
  Implementation digest `e45b396f…` → `9003548592d0db35f069cbdcd9ddde29400c5ae3953e5a0902c490996002f07f`.
- **Capsules.** `protocol.py` is pinned in the spatial capsule, so it was re-pinned from the installed tree with
  `provision_spatial.py --phase gsplat-capsule` (exit 0, every check kept): `753a7d0f…` kept as
  `spatial-environment.gsplat-9d1716a-20261211.json` → `spatial-environment.json`
  `14b79a02867f98f9a5d832f7fd5881bf2b8e4c95044b3124942c7a2b13897379`. The DA3 capsule pins no service source and is
  unchanged (`3d40c61f…`). The service restarted with studio-ensure's environment and rebuilt both admissions
  (reconstruction and learned-geometry, candidate environment `14b79a02`). 28 analyzers available before and after;
  `gaussian-reconstruction`, `scene-geometry-localize`, `learned-geometry` and `scene-geometry-incremental` available.
- **Boundary, through the installed `protocol.request()`** (offline, no socket; requests built from the real TUM case
  as Cockpit builds them, the frozen 60-photograph request reproduced byte for byte): 60 photographs / 120 inputs
  accepted, 64 / 128 accepted, 65 / 130 refused (`geometry-frames`, "One to 64 source frames are required"). Before
  the install all three were refused. Cockpit refuses 65 at admission ("Select one to 64 distinct source receipts").
- **After.** `/api/queue` empty, GPU worker idle, `/api/system` not busy.
- **Rollback.** Native and capsule:
  `bash <private development evidence>` (`--dry-run`
  first; restores `previous/` and the kept capsule, restarts with the studio-ensure environment, re-admits both
  workloads). Next: `python3 -I -B ~/work/zb-studio/zerobandwidth-studio/scripts/spark/activate-next-slot.py rollback
  --record <private development evidence>`.

### 8d. Host-sentinel identity proof replaces the 65,536 PID floor (2026-12-11, branch, review corrections applied)

Owner decision 2026-12-11, after the refusal of attempt `8107e926` (proposal §11): the candidate's analyzer required
every host sentinel PID (service owner, bootstrap, trusted helper) to be at least 65,536 ("invalid high-valued host
sentinel list"), so that no host PID could coincide with a PID of the candidate's young private namespace. After the
Spark's PID counter wrapped (and on every fresh boot) every spatial-capsule workload refused. Branch
`recon/identity-sentinel-proof-20261211`; not merged, deployed or installed until an independent security review.

- **Identity, not magnitude.** The owner pins each sentinel while it is alive: host PID, start time
  (`/proc/<pid>/stat` field 22), `boot_id` and PID namespace (`f5-host-sentinel-identity/v1`, in
  `candidate/trusted_helper.py`; no new candidate module). Inside the candidate's fresh proc a sentinel number must
  name nothing (stat, status and exe all ENOENT, as before), or a process proven to be another one: NSpid exactly
  `[pid]`, `/proc/<pid>/ns/pid` the candidate's private namespace (never the host's), and a start time different from
  the pin. Anything unreadable or inconsistent refuses (`f5-host-sentinel-observation/v1` rows).
- **Added controls.** The trusted helper re-identifies all three sentinels itself before any `setns`; the owner checks
  every proof's rows (including the analyzer's, which it never read before) and confirms the sentinels alive with
  their pinned start times and pidfds after each proof, so an exited or reused sentinel can no longer make "absent"
  trivially true; the analyzer checks that the PID list equals the pinned identities and that its private PID
  namespace is not the host's. Exactly three sentinels, each in `2..4,194,304`.
- **Review corrections (2026-12-11, after the independent review of `6fd54ed3`: approve with required changes).**
  - *Proc rooting.* NSpid and `/proc/self` are relative to the proc being read. Every observer (the candidate's
    `observe_sentinels`, the owner's pin and liveness checks) first proves that `/proc/self` is its own `getpid()` and
    that its own NSpid is exactly `[getpid()]`. Otherwise it refuses with "proc is not rooted at the observer PID
    namespace". Before this, a reader in the private PID namespace that still read the owner's proc was refused only
    by a ptrace EACCES or by the per-row namespace link (review case E2s).
  - *Time namespace.* Start times are counted in the reader's time namespace (a boottime offset shifts them). The
    sandbox creates no time namespace. The pin therefore records the owner's `hostTimeNamespace`, and every observer
    must read in that same time namespace: a candidate that made its own is refused before any start time is compared.
  - *The owner's own facts.* An "absent" row must name no PID that the same fresh proc lists. A namespace-local row
    must name a process that the owner itself identified, at its local PID and with the start time the owner read from
    the host side: the mounter or PID1 in a proc proof (PID1's proof gets the mounter as `local_starts`), and only the
    analyzer itself in the analyzer's rows.
  - *Broker TID control.* `deny-host-numeric-tid` used `hostSentinelPids[0]` on the assumption that a number of at
    least 65,536 names nothing. Its number is now the first sentinel that the analyzer's identity observation proved
    absent. That observation now runs before `broker_controls.preflight`. With no absent sentinel the control refuses.
    It also refuses if the number would be the control's main thread or its worker thread.
  - *Wiring.* The liveness record (`record_host_sentinel_liveness`) and the post-policy checks
    (`sentinel_post_policy_checks`) are module functions with their own tests. `prepare()` itself is exercised up to its
    sentinel config check in an NNP child. The observe call inside `prepare` can be reached only in the confined
    analyzer, so its removal is witnessed by the real `proc_cpu` parent() flow (it refuses at the broker preflight).
- **Versions.** `f5-trusted-proc-helper-bundle/v2`, `f5-proccpu-config/v2` (adds `hostSentinels`; v1 refused),
  `f5-proccpu-final-image/v2` (adds `hostSentinelSchema`; rows replace the bare ENOENT records). These are transient
  sandbox messages: no receipt, evidence index or Next validator reads them, so old receipts are untouched.
  `f5-host-sentinel-identity/v1` gained `hostTimeNamespace` before any release, so it stays v1.
- **Tests.** `forensics-server/tests/test_host_sentinel_identity.py` (41 tests).
  - The fake proc covers low, high and fresh-boot PIDs, collisions, reuse, a sentinel exiting mid-proof, unreadable
    entries, another boot, a proc of an ancestor namespace, a foreign time namespace, forged rows and broker TID
    choice.
  - Against real processes it covers a zombie, a reaped child and a terminal pidfd.
  - The real `prepare()` runs in an NNP child.

  `host_sentinel_mutations.py`: 66 guards are removed one at a time, including the review's R1–R15. 65 are caught by
  the unit tests. R11 (the observe call in `prepare`) is a real-flow mutant: `--emit` writes that copy, and the real
  parent() flow refuses it.

  `host_sentinel_namespace_qualification.py` (Spark only, 28 checks): an owner at PID 2 of a private namespace drives
  the real bootstrap and helper, with real collisions. Every negative control asserts its own refusal reason. The
  controls include the review's E2s case (same user namespace, PID namespace only, and a +1000 s time namespace),
  shown against patched copies, and real PID reuse. The host's `ns_last_pid` is only read, and must have moved forward
  past the driver's own children.

  The real CPU flow (`proc_cpu.py` parent(), confined analyzer included) was run from an isolated copy on the Spark
  on 2026-12-11 and passed. The host sentinels were PIDs 574039, 574051 and 574052. All three rows were absent at
  every stage, the post-policy ENOENT checks passed, and the broker's reserved TID was the owner's absent number.
- **Activation** (after review, merge and deploy, as in §8c): native install from the merged commit; re-pin the
  spatial capsule with `provision_spatial.py --phase gsplat-capsule` (it pins `candidate/*.py`, and three of them
  changed); restart through studio-ensure so the service rebuilds both admissions; then one governed probe.
  Executed 2026-12-11, §8e.

### 8e. Identity sentinel proof: native install and governed smokes (2026-12-11)

The activation of §8d, after the independent review approved it. PR #487, main `ef145221` (tree `b989aff5`), deployed
with `scripts/deploy-dgx.sh` to slot-a (Next build `RHP3mtkGEBTGfviWEwGbX`); slot-b is the rollback. Private root
`<private development evidence>` (protected, `ACTIVATION.md`
inside). Compact record (private): `docs/evidence/records/2026-12-11/forensics-identity-sentinel-activation.md`.

- **Native.** `git archive ef145221 forensics-server` (415 files, equal to the deploy's staged source). Native tests
  ran on a disposable copy before install: service 660 OK, science 243 OK. The previous tree (the `43764801` install,
  412 files) is kept byte-exact under `previous/`. Implementation digest `90035485…` →
  `c1bf1d21e2b8f1ce2211a96952d5ccc6a4d5040c3643b51490a43b01505d88de`.
- **Capsules.** `provision_spatial.py --phase gsplat-capsule` re-pinned the capsule from the installed tree (exit 0,
  every check kept). The old capsule `14b79a02…` is kept as `spatial-environment.gsplat-4376480-20261211.json`; the new
  `spatial-environment.json` is `eec239eaf6852c112a81aef53fe037b0d03a245bf15d70940db7df234918b17f`. DA3 is unchanged
  (`3d40c61f…`). The service restarted with studio-ensure's environment and rebuilt both admissions (candidate
  environment `eec239ea`).
- **Analyzers.** 28 analyzers were available before and after, the same set. `gaussian-reconstruction`,
  `learned-geometry`, `scene-geometry-localize` and `scene-geometry-incremental` are available.
- **Service PID.** MainPID `39910` → `1011979`. The host PID counter stood at 1,008,444 before the restart, so the
  restarted owner and every sentinel are **above** 65,536.
- **Governed smokes, through the app.** Before each admission, `/api/queue` was empty and the GPU worker idle. Both
  smokes reused the evaluation case `5284206d` and its receipts.

| Smoke | Receipt | Result | Child wall | Observed | Torch peak (alloc / reserved) | Scope peak | Child peak RSS | Min host available |
|---|---|---|---|---|---|---|---|---|
| `gaussian-reconstruction`, `3dgs-smoke-synthetic-200/v1` | `1c63ff44` | **succeeded**, 200/200 steps, 865 Gaussians; held-back 18.78 dB / SSIM 0.587 (4/4), training 18.53 dB | 19.8 s (training 3.83 s GPU) | 37.3 s | 21.7 MB / 35.7 MB | 5.20 GB | 7.22 GB | 117.7 GB |
| `learned-geometry`, `da3-base-smoke-synthetic/v1` | `b370ca13` | **succeeded**, 1 forward pass, import audit `allowed` | 14.9 s (load 2.55 s, forward 3.08 s) | 22.9 s | 0.99 GB / 1.39 GB | 5.57 GB | 7.51 GB | 115.9 GB |

  Sentinels (owner, bootstrap, helper): splat `[1011979, 1012161, 1012163]`, DA3 `[1011979, 1012316, 1012317]`.
  Every row was `absent` in the proc-mounted, init-proc and analyzer final-image proofs. Liveness was confirmed at
  `proc-mounted`, `init-proc-verified` and `analyzer-final-image`, with the pinned start ticks. The GPU (cuda-bootstrap)
  image runs with `brokerEnabled: false`, so its evidence does not keep the broker's reserved host TID. These smokes
  prove that the new proof works on the governed path. They do **not** reproduce the low-PID case that refused
  `8107e926`. Low sentinel numbers were exercised only by the Spark-only namespace qualification of §8d, with the
  owner at PID 2 of a private namespace.
- **Fresh boot: not done here; done since by the owner's reboot, §8f.** logind's `CanReboot` answers `challenge` for the service user: polkit requires interactive
  authentication, and the operator holds none. No sudo and no other route was tried. A low-PID run therefore needs a
  reboot by the owner, followed by the recovery in [CLEAN_INSTALL_AND_RECOVERY.md](CLEAN_INSTALL_AND_RECOVERY.md) and
  one 200-step smoke.
- **Rollback.** Native and capsule:
  `bash <private development evidence>`. Run it
  with `--dry-run` first. It restores `previous/` and the kept capsule `14b79a02`, restarts with the studio-ensure
  environment and re-admits both workloads. Next:
  `python3 -I -B ~/work/zb-studio/zerobandwidth-studio/scripts/spark/activate-next-slot.py rollback --record
  <private development evidence>`.

### 8f. Fresh boot: the identity proof at low host PIDs (2026-12-11)

The owner rebooted the Spark (boot id `c5f4f7b8-5764-4e37-85f2-effe58c815cd`). No packages had changed since 2026-11-21,
and kernel `7.0.0-1025-nvidia` was unchanged. Private root
`<private development evidence>`.

- **After the boot, nothing of Studio was running.** No Next, ComfyUI, brain, picture reader, Forensics or other
  language-model server was up. Only the system's own services ran (DGX dashboard, remote desktop, desktop session).
- **Normal startup.** `bash scripts/studio-dgx.sh up` from WSL brought up the brain, the picture reader, Forensics
  (transient unit, studio-ensure's environment including `FORENSICS_DA3_CAPSULE`), ComfyUI `--gpu-only`, Next (the
  served slot) and the `:3001` tunnel. There were no manual steps and no PID workaround. The Forensics MainPID was
  **51203**.
- **One false warning, fixed.** `up` printed "failed its own isolation check". The health probe is a registry call
  with a 1.5 s budget. The first call after a boot re-hashes the pinned capsule on a cold page cache and missed that
  budget. A minute later the same probe answered `true`, with 28 of 30 analyzers available: the same set as §8e,
  implementation `c1bf1d21…`. `check_forensics_health` now asks again for up to `ZB_FORENSICS_HEALTH_WAIT_SECS`
  (120 s) before warning (`tests/spark-studio-lifecycle.test.mjs`; the test fails with the wait removed).
- **Governed smokes through the app, at low PIDs.** `/api/queue` was empty and the worker idle before each, and both
  reused case `5284206d`. The host PID counter stood at 52,242 before the first smoke.

| Smoke | Receipt | Result | Child wall | Observed | Torch peak (alloc / reserved) | Scope peak | Child peak RSS | Min host available |
|---|---|---|---|---|---|---|---|---|
| `gaussian-reconstruction`, `3dgs-smoke-synthetic-200/v1` | `0740eef8` | **succeeded**, 200 steps, 857 Gaussians | 23.6 s (training 4.48 s GPU) | 43.9 s | 21.7 MB / 35.7 MB | 6.23 GB | 7.17 GB | 107.4 GB |
| `learned-geometry`, `da3-base-smoke-synthetic/v1` | `1cfcf8cf` | **succeeded**, 1 forward pass, import audit `allowed` | 18.1 s (load 2.56 s, forward 4.50 s) | 27.2 s | 0.99 GB / 1.39 GB | 6.42 GB | 7.44 GB | 105.1 GB |

  Sentinels (owner, bootstrap, helper): splat `[51203, 52319, 52320]`, DA3 `[51203, 52471, 52472]`. **Every one is
  below 65,536**, the floor that refused `8107e926`. Each was pinned in `f5-host-sentinel-identity/v1` to this boot
  id, host PID namespace `pid:[4026531836]` and time namespace `time:[4026531834]`. Every row was `absent`
  (stat/status/exe ENOENT) in the proc-mounted, init-proc and analyzer final-image proofs. Liveness held at all three
  stages, with start ticks equal to the pins. Evidence: `runtime-and-evidence-succeeded`. The low-PID case that §8e
  could not reproduce now passes after a normal reboot.

## 9. Before the TUM run

Owner review of run 2's cameras (proposal §2); the localization of the eight held-back TUM frames as its own receipt;
activation (§8, done 2026-12-11, §8b); then exactly one `gaussian-reconstruction` with `3dgs-tum-640x480-30k/v1`.

**2026-12-11: stopped before training.** The in-app `scene-geometry-incremental/v1` on the 60 dense photographs was
refused by the native service: 60 photographs are 120 inputs, over the native protocol's 64-input bound for geometry
analyzers, which Next's admission does not check. In the app an incremental run from photographs takes at most 32.
Record: [proposal §11](FORENSICS_RECONSTRUCTION_GPU_PROPOSAL_TUM.md#11-execution-record-2026-12-11).

**2026-12-11: both defects fixed (PR #485, deployed and installed, §8c).** The incremental stage has its own
native bound, `incremental_policy.MAX_INPUTS` = 193 (a display PNG and a normalization record per frame, one selection
report per source receipt, one calibration), so 64 photographs (128 inputs) fit and the 65th is refused as a
photograph (`geometry-frames`, "One to 64 source frames are required"); F4's stages keep 64. Cockpit holds the same
values, pinned by value to the Python ones, and refuses above them, and above the protocol's 256 KiB request, at
admission. A definite service refusal of `execute` (the service's own code, confirmed by status showing no record)
now settles the attempt at once (`failed`; the ledger allows running → `refused` only for the GPU memory watchdog),
releases the heavy-work lease and records the refusal; timeouts, lost sockets and `service-error` keep the unresolved
hold. `protocol.py` is pinned in the spatial capsule, so installing it re-pins the gsplat capsule (§8c).

**2026-12-11: the TUM run trained.** Resumed on the same case: the in-app incremental equalled run 2, the eight held-back
frames localized, the first training admission (`8107e926`) was refused by the 65,536 sentinel floor before any step
(fixed in §8d, installed in §8e), and the one run on the fixed service, receipt
`70c6caa5-6e2e-4831-a9c9-f8ff6ea936de`, completed 30,000 steps in 892 s with 686,806 Gaussians. Results: [proposal §11](FORENSICS_RECONSTRUCTION_GPU_PROPOSAL_TUM.md#11-execution-record-2026-12-11).
