# Proposal: one dense Gaussian Splatting reconstruction of TUM RGB-D freiburg1_desk

**Status: APPROVED by the owner 2026-12-11 for exactly one run (pre-training review in §2a). RUN 2026-12-11
([§11](#11-execution-record-2026-12-11)): the app reproduced run 2 exactly, localized all 8 held-back frames, and the
one `gaussian-reconstruction/v1` run completed 30,000 steps (686,806 Gaussians, 892 s); held-back appearance at
estimated poses 25.6 dB PSNR / 0.838 SSIM. Two engineering stops came first, neither trained a step.** Issue #18.
Drafted 2026-12-10; run 2 bound 2026-12-11.
Execution path: option A, the governed reconstruction job ([FORENSICS_RECONSTRUCTION_GPU_JOB.md](FORENSICS_RECONSTRUCTION_GPU_JOB.md)). Prerequisites: the pre-training review (§2a), the
held-out localization step (§4) and the governed smoke test. F5 stays **EXPERIMENTAL / UNQUALIFIED**. Whatever this run
produces is a research reconstruction, not qualified geometry, not first-hit depth and not authenticity evidence
([FORENSICS_F5.md](FORENSICS_F5.md#current-product-boundary--2026-10-24)).

## 1. What is proposed

**Exactly one** training run of the Lane B reference trainer (`forensics-server/reference_reconstruction/`) on the
rebuilt spatial environment, `~/.local/share/zerobandwidth/forensics-spatial-v1/work/env` (torch 2.11.0+cu130,
gsplat 1.6.0 @512d366, ahead-of-time extension for sm_121; `BUILD.md` there). The run is scored by the reconstruction
evaluation harness ([FORENSICS_RECONSTRUCTION_EVALUATION.md](FORENSICS_RECONSTRUCTION_EVALUATION.md)).

The question it answers: on a real handheld sequence, with cameras from the new mapper (`scene-geometry-incremental/v1`)
rather than from ground truth, does a standard 3DGS recipe reproduce the held-out views, and how does its rendered
depth compare with the sensor depth? No second run, no tuning loop, no seed sweep.

## 2. Inputs

- **Images:** the frozen plan's `dense60` set (plan SHA-256 `91e4005a9a6338f3aea89d7f3c3ce2b8e8504d27b5b5a1530ee07065f537a1e4`),
  640×480 PNG, native resolution, not undistorted.
- **Cameras: run 2 of the new COLMAP mapper**, the images-only condition (`A`), after the fidelity fixes (COLMAP-default
  refined focal and COLMAP's initialization relaxation; a diagnostic run on 2026-12-11 at commit a609bd9e, not
  deployed). The run takes the `incremental-geometry.json` of run 2's `dense60` images-only output, SHA-256
  `b09605e2c3873a12e1461ec8a8df4e703b7a50fe4a52d92bd9a2a2977a07e422` (its repeat is byte-identical). Admission requires
  one kept model registering at least 55 of 60 frames; a fragmented solution stops the proposal (no splat on a partial
  model, no merging). Whether run 2's cameras pass the owner's training gate is decided in the owner's pre-training
  review, not on this page.
  - Why images-only and not the published-calibration arm: images-only is the condition the product exercises.
    The published-calibration arm is a separate, labelled condition, and one run cannot serve both. Context (scored by
    the harness, primary model, evaluation metres **after Sim(3) alignment**; the focal comparison is evaluation-only):

    | dense60 | registered | ATE Sim(3) | RPE rot (consecutive, °) | median focal (vs published 517.3) | sparse point depth AbsRel (Sim(3)) | points / false at 10% |
    |---|---|---|---|---|---|---|
    | run 1, A images-only | 60/60, 1 model | 0.077 | 2.43 | 768.0, assumed (+48.5 %) | 0.101 | 2,839 / 1,205 |
    | run 2, A images-only | 60/60, 1 model | 0.029 | 1.28 | 524.3, estimated (+1.4 %) | 0.052 | 2,723 / 336 |
    | run 1 = run 2, B published calibration | 60/60, 1 model | 0.019 | 1.13 | 517.3, given | 0.031 | 2,728 / 215 |

    The figures are context, not admission thresholds.

### 2a. Pre-training review (owner condition, recorded 2026-12-11 before any training)

The owner approved this single run on 2026-12-11 on two conditions: the admission criterion passes, and the
corrected focal length has improved depth consistency with coverage comparable to run 1. The measurements come from
the harness's review of both runs: dense60, images-only arm A, primary model, sensor depth after Sim(3), evaluation
only. Each run's repeat was byte-identical.

| measure | run 1 (assumed focal) | run 2 (refined focal) | change |
|---|---|---|---|
| registered in one kept model | 60/60 | 60/60 | admission (≥ 55/60) **passes** |
| sparse point depth AbsRel (Sim(3)) | 0.101 | 0.052 | better |
| point depth AbsRel, per-frame median scale | 0.054 | 0.029 | better |
| δ < 1.25 | 0.961 | 0.985 | better |
| points off by more than 10 % | 1,205 of 2,708 scored (44.5 %) | 336 of 2,633 scored (12.8 %) | better |
| unsupported points (< 3 views) | 583 (20.5 %) | 362 (13.3 %) | better |
| multi-view reprojection, median / RMSE (px) | 1.20 / 1.57 | 0.95 / 1.34 | better |
| frame coverage (frames with a scored point) | 57/60 (0.95) | 57/60 (0.95) | same |
| pixel coverage (sparse) | 0.087 % | 0.092 % | comparable |
| points in the model | 2,839 | 2,723 | −4.1 %, comparable |

A cross-view consistency measure between depth maps is not available for a sparse method: neither run produces a
per-frame depth map. Here, depth consistency means agreement of the sparse points with the independent sensor depth,
plus their reprojection agreement across views.

Verdict: both conditions pass, and the single run may proceed under §3 and §7 without further approval. It runs once;
a failure is reported, never retried.
- **Intrinsics:** the per-frame PINHOLE parameters the mapper recorded (focal refined by bundle adjustment from an
  assumed start, centred principal point).
  freiburg1's lens distortion is real and unmodelled: a limitation of the run, stated in its report.
- **Initialization: the mapper's sparse points, not random.** Every point of the primary model, as recorded (run 1
  had 2,839; run 2 has 2,723). No filtering by evaluation data (that would leak ground truth). The mapper records no point colour, so
  each point takes the colour of its projection into its first observing training frame.
- **Never read by the run:** anything under `evaluation/` (ground truth, depth, calibration) and the held-out images.

## 3. Training configuration (what the trainer supports today)

`ReferenceConfig` defaults (`config.py`, Kerbl et al. 2023 and gsplat `DefaultStrategy`), changed only where listed:

| Setting | Value |
|---|---|
| Steps | 30,000 (`max_steps`), single run |
| Seed | 42 (`torch`, CUDA, NumPy and the train-frame RNG) |
| SH degree | 3, raised one degree every 1,000 steps |
| Loss | 0.8 L1 + 0.2 (1 − SSIM) |
| Learning rates | means 1.6e-4 × scene scale, decaying to 1 %; scales 5e-3; opacities 5e-2; quats 1e-3; SH0 2.5e-3; SHN 1.25e-4 |
| Densification | on: refine steps 500–15,000 every 100; grow grad2d 2e-4, scale3d 0.01, scale2d 0.05; prune opacity 0.005, scale3d 0.1, scale2d 0.15; opacity reset every 3,000; frozen at 4,000,000 Gaussians |
| Resolution | 640×480, every training frame, no downscale |
| Rasterization | `classic`, `pinhole`, eps2d 0.3, near 0.01, unpacked |
| Background | black (0, 0, 0): changed from the trainer's white; real photographs carry no alpha |
| Scene scale | the trainer's own `scene_scale_from_cameras` on the training cameras, recorded in `config.json` |
| Initialization | `--init sparse-points` (new, §5); `init_num_pts` = the point count; scales from the 3-NN distance; opacity 0.1 |
| Evaluation | train subset every 2,000 steps; held-out only after the last step; nothing selects a checkpoint |

## 4. Held-out frames and their poses

The plan's eight held-out frames (the midpoints between `sparse16` neighbours) are never given to the mapper or the
trainer. They need poses for novel-view rendering, and those poses must not come from ground truth.

**How: localize each held-out image against the frozen run-2 model** (new CPU step, built and tested before the GPU
run): extract SIFT with the mapper's own policy, match to the training frames' features that carry 3-D points (the
same deterministic extraction reproduces their keypoints; `primaryView` ties a keypoint to its point), and solve the
absolute pose with pycolmap's RANSAC PnP plus refinement, using the model's intrinsics. The model is not changed.

- A frame that fails to localize is reported, with its reason, and excluded from the novel-view numbers. There is no
  fallback to ground truth.
- The localized poses are scored afterwards against ground truth by the harness (`role: held-out`), as an
  evaluation-only measurement of how much pose error the novel-view numbers carry.
- **Limitation, stated honestly:** held-out PSNR is conditional on the localized pose; its error lowers PSNR
  and is not separated from reconstruction error. The mapper's 64-frame cap rules out solving all 68 frames together.
  Rejected alternatives: aligning ground-truth poses into the model (uses ground truth); test-time photometric pose
  optimization on the held-out image (fits to the test image and inflates the score).

If the localization step is not ready, the run does not start. Running without novel-view evaluation would answer a
different question.

## 5. What the trainer needs changed (scoped; nothing here is done yet)

Read against `cameras.py`, `datasets.py`, `gaussian_model.py`, `train.py`, `cli.py`:

1. **A scene loader for incremental cameras** (`datasets.load_incremental_scene`): read the run-2 record's primary
   model, take `worldToCameraR`, `worldToCameraT` (already OpenCV world-to-camera, like `load_d2_scene` via
   `f5_world_to_camera`) and `PINHOLE` `[fx, fy, cx, cy]` into `intrinsic_matrix`; check every camera with
   `assert_camera_consistent`; split = `train` for the dense60 cameras, `test` for the localized held-out poses, no
   `val`. Refuse any camera model other than PINHOLE (the rasterizer is called with `camera_model="pinhole"`).
   Image paths come from the run's own sha-verified copies.
2. **`--init sparse-points`** (`gaussian_model.create_sparse_point_splats`): positions from the record's points,
   colours by projection into the first observing frame (`project_points`), scales from `knn_mean_dist`, random unit
   quaternions with the seeded generator, opacity `init_opacity`, SH rest zero.
3. **CLI:** a `train-incremental` command (`--geometry`, `--frames-dir`, `--heldout-poses`) and a
   `--background` option; a `sanity-incremental` command reusing `sanity.run_sanity`.
4. **Outputs:** write each held-out render's raw expected depth as `.npy` (camera-z, model units). Today only a
   percentile-scaled PNG is saved, which the harness cannot score.
5. **PLY:** export the final checkpoint as a float32 3DGS PLY with the field layout of
   `forensics-server/research_browser_asset.py` (`x y z nx ny nz f_dc_0..2 f_rest_0..44 opacity scale_0..2 rot_0..3`).
   That converter is pinned to the LEGO checkpoint today and has to accept another, hash-bound checkpoint.
6. **Guards inside the run:** a device-memory cap through `torch.cuda.set_per_process_memory_fraction` (§6), a wall
   clock cap, and a stop on a non-finite loss (present) or a non-finite parameter (new check at every log step).

Each change gets CPU tests (loader round trip against `assert_camera_consistent`, initialization count and colours on a
synthetic record, held-out split never in `train`), proved by mutation, plus one sanity pass on the GPU as the first
phase of the single run.

## 6. Resources and the execution path

**Memory.** A Gaussian stores 59 float32 values (3 position, 3 scale, 4 rotation, 1 opacity, 48 SH): 236 bytes. The
LEGO precedent checks out: 286,285 Gaussians in a 67,567,109-byte checkpoint. Training holds the value, its gradient
and two Adam moments: about 944 bytes per Gaussian, 0.27 GB at LEGO's count and 3.8 GB at the 4,000,000 cap. On top
of that: training images resident on the device (60 × 640×480×3 float32, 0.22 GB, against LEGO's 0.77 GB), projection
and tile-sort buffers (about 1–2 GB near the cap at 640×480), and the CUDA context. An indoor handheld scene usually
grows to 0.5–2 M Gaussians. **Estimated peak: 3–6 GB, with a hard allocator cap of 16 GiB.** The GB10's memory is
unified (about 121 GiB visible to the host, shared with ComfyUI, the Director's models and the OS), and the cap is
an allocator request, not a kernel-enforced limit. The run reports requested cap, observed peak allocated and peak
reserved separately ([FORENSICS_F5.md](FORENSICS_F5.md#resource-and-isolation-qualification)).

**Time.** No wall-time record of the LEGO run survived the 2026-12-02 evidence clear-out. Per-step work scales with
pixels and Gaussian count: 0.31 MP per TUM frame against LEGO's 0.64 MP, but more Gaussians on a real scene.
**Estimated 30–90 min for 30,000 steps on the GB10; hard cap 3 h.**

**Execution path (owner decision).** AGENTS §3 requires GPU work to go through the existing worker, residency guardian
and heavy-work lock. No Cockpit route or job type trains a Lane B model: the research GPU child renders single LEGO
views under a fixed 8 GiB budget and refuses anything else. Two paths:

- **(a) Governed:** a new research job type that runs this training under `reserveHeavyGpuForWorker`, the guardian and
  the forensics GPU child, with its own profile. This complies fully, but it is a build of its own.
- **(b) One authorized manual run:** the way the LEGO precedent ran. It needs the owner's explicit authorization for
  this single run. The procedure:
  1. `GET /api/queue` shows no item, and `GET /api/system` shows no GPU-class job and no guardian hold or planner
     hold. Anything else: do not start.
  2. Hold the heavy-work lock and the session's GPU window (one holder) for the whole run.
  3. A watcher polls `GET /api/queue` every 30 s and stops the training process the moment an item appears (the run
     then ends as "yielded"; it is not resumed).
  4. ComfyUI and the Director's models are never freed or restarted for this run. If the memory the run needs is not
     free, the run does not start.

Recommendation: (b) for this one run, if the owner authorizes it, because Lane B is an R&D lane with no product path.
Build (a) only if splat training becomes a repeated capability. Either way: no POST to the live app, no service
restart, no deploy under the run.

## 7. Stop conditions (each ends the run; none is retried)

- a guardian refusal or hold, or a busy queue at start; an item appearing in the queue during the run (yield);
- the allocator cap hit (out-of-memory) or the host's available memory falling below the guardian's floor;
- a non-finite loss or parameter;
- the 3-hour wall clock;
- the sanity phase failing (camera projection or rasterization check);
- missing prerequisites: run 2's record differing from its recorded SHA-256, a model under 55/60 frames, held-out
  localization not built.

**One run only.** No second seed, no tuning, no rerun with changed settings. A failed or yielded run is reported as
it is, and any further run needs a new proposal.

## 8. Outputs and scoring

Written to one new disposable research root (registered under `_housekeeping`, never inside the live tree):

- `config.json`, `report.json` (history, density history, final statistics, peak allocated and reserved bytes,
  elapsed time), the 30,000-step checkpoint, and a float32 PLY with its SHA-256;
- held-out renders: RGB PNG, raw expected-depth `.npy`, alpha, residual, for each localized held-out frame; training
  renders for the trainer's fixed eight-frame subset;
- **novel-view PSNR and SSIM** at the held-out frames (the trainer's own metrics). **LPIPS is not available:** the
  rebuilt environment has no LPIPS package, and none will be installed for this run;
- **rendered depth vs TUM depth**, evaluation-only: the harness scores the held-out (and training) depth `.npy` with
  `role` set, after Sim(3) alignment (the scale fitted on the training cameras) and with per-frame median scaling.
  It reports AbsRel, δ<1.25, median absolute error, pixel coverage, cross-view depth consistency, and the localized
  held-out pose error. Rendered depth is alpha-composited expected camera-z, not first-hit depth. Relative scale:
  no number claims a physical dimension.

## 9. Opening it in the 3D workspace

The scene workspace (`app/rnd/forensics/scene/[sceneId]`, `components/rnd/forensics/scene-workspace/`,
`lib/forensics/scene-workspace.ts`) opens registered research scenes (`lib/forensics/research-scenes/*.json`,
`forensic-research-scene/v1`). Today it accepts only the retained LEGO binding (`parseRetainedLegoScene`). Another
builder is generalizing that seam. This run supplies what a binding needs: the checkpoint and PLY by SHA-256, the
cameras (training and localized held-out) with their split, the configuration, and the labels
`RESEARCH_RECONSTRUCTION`, `UNQUALIFIED`, relative scale. It adds no viewer code of its own.

## 10. This is not the rejected bounded-v3/D2 recipe

The owner's CASE B disposition ([FORENSICS_F5.md](FORENSICS_F5.md#current-product-boundary--2026-10-24)) ended
qualification attempts with the unchanged bounded-v3/D2 Q1 recipe, and that recipe is not reopened here. This
proposal is a different experiment, not a restart of it:

| | bounded-v3/D2 Q1 (rejected) | this proposal |
|---|---|---|
| Data | the synthetic D2 calibrated-arc fixture, 7 TRAIN / 1 VALIDATION / 4 HELD-OUT | a public real handheld sequence, 60 training / 8 held-out frames |
| Cameras | F4 fitted using all views, held-out included | the new incremental mapper on the training frames only; held-out localized afterwards |
| Model | fixed count of 4,096 Gaussians, SH0 | adaptive density control up to 4 M, SH degree 3 |
| Optimization | Adam, constant learning rate 0.005, masked RGB L1, 1,000 iterations | per-family rates with position decay, L1 + SSIM, 30,000 steps |
| Initialization | seeded TRAIN frusta with an optical-axis depth heuristic | the mapper's sparse points |
| Purpose | qualification of a bounded F5 pipeline | one research measurement; no qualification is sought or granted |

It does not inherit the earlier campaign's qualification, receipts or negatives, and does not overturn them. A good
result would not qualify F5 either.

## 11. Execution record (2026-12-11)

Three admissions on one case: the first two stopped before any training step on engineering defects (below, in order),
both fixed the same day; the third trained ([Training run: completed](#training-run-completed-2026-12-11)).

### First admission: stopped at the incremental step

The owner's execution order: reproduce run 2 inside the app, localize the eight held-back frames, train once, evaluate,
open the splat in the 3D workspace; if the in-app reconstruction is not run 2, stop and train nothing. It stopped at
the first reconstruction step. Main `9d1716ac` served (slot-a), native digest `e45b396f…`, spatial capsule `753a7d0f…`.
Compact record (private): `docs/evidence/records/2026-12-11/forensics-tum-dense-gsplat.md`.

**Done, through the app's routes.** Case "TUM fr1_desk: dense reconstruction (evaluation)",
`8cc7f806-607e-468a-bffc-8000744a8d19` (kept; cases are append-only). The plan's 60 `dense60` frames and its 8 held-out
frames from `inputs/rgb` only, each SHA-256-checked against plan `91e4005a…` before upload and equal to the plan after
acquisition; nothing from `evaluation/` was uploaded. 68 `photo-normalization/v1` receipts, all succeeded; every
normalized PNG decodes to exactly the dataset's pixels (68/68, 640×480). The app's default `scene-geometry-incremental`
parameters are exactly run 2's policy.

**Where it stopped.** The incremental experiment on the 60 dense frames (attempt `7843c6ac-e760-4686-a38f-987a5d77209c`)
was admitted by Next and refused by the native service. Each photograph is two inputs (its display PNG and its
normalization record), so 60 photographs are 120 inputs; the native protocol bounds a geometry analyzer at 64 inputs
(`forensics-server/protocol.py`, `request()`: "Input count exceeds the registered stage bound"), while Next admits up
to the policy's `maxFrames` = 64 photographs (`lib/forensics/geometry-inputs.ts`, `resolveIncrementalInputs`). In the
app, an incremental run from photographs is therefore limited to 32 of them. The refusal was reproduced offline by
replaying the frozen request through the installed `protocol.request()` (no service call): 120 and 66 inputs refused,
64 accepted. The service kept no record of the attempt, so Next's worker held the attempt in
`service-state-unresolved` with the heavy-work lease (the queue showed it running, nothing executing) for 8 minutes; it
was released through the app's own cancellation (`POST /api/forensics/attempts/<id>/cancel`), which settled it
`cancelled` with no outputs (receipt `7843c6ac…`, completion `failed`). Queue empty and GPU worker idle afterwards.

**Not done, by the stop rule.** No incremental model in the app, so no comparison with run 2 was possible; no held-back
localization, no `gaussian-reconstruction` admission, no training, no evaluation, no workspace binding and no
screenshots. Nothing was retried. Two defects for a follow-up, neither fixed here: (1) the two input bounds disagree,
so Next admits incremental runs the service must refuse; (2) a definite service refusal of `execute` is treated as an
ambiguous acknowledgement, so the attempt holds the heavy lease until someone cancels it. Running this proposal needs
the bound fixed (or the run scoped to ≤32 photographs, which would be a different experiment from run 2) and a new
go-ahead.

**Prepared for the run.** The evaluation harness can now attach a localization record's held-back poses and a
reconstruction job's rendered held-back depth, and scores held-out pose error through the Sim(3) fitted on the input
cameras only ([FORENSICS_RECONSTRUCTION_EVALUATION.md](FORENSICS_RECONSTRUCTION_EVALUATION.md)).

**Both defects fixed the same day** (PR #485, main `43764801`, deployed and the native service reinstalled,
[GPU job §8c](FORENSICS_RECONSTRUCTION_GPU_JOB.md#8c-input-bound-fix-deploy-and-native-reinstall-2026-12-11)): the
installed protocol accepts this case's 60 and 64 photographs with their records and refuses 65; a definite service
refusal now settles at once and releases the lease. Training configuration, criteria and the 3-hour cap are
unchanged. Running this proposal still needs the operator to resume from the incremental step.

### Second admission: run 2 reproduced, held-back frames localized, training refused (16:33–16:35 UTC)

Resumed on the same case and its 68 normalization receipts (nothing re-uploaded), main `a1386de2` with Next `4376480`
served (slot-b `nni_TU0qNOjb9847wuytV`), native digest `9003548592d0…`, spatial capsule `14b79a02…`. The owner's word
for the resume: the fixes are engineering corrections, not additional training attempts; configuration, criteria and
the 3-hour cap unchanged; no automatic retraining or tuning.

**In-app reconstruction = run 2.** `scene-geometry-incremental/v1` on the 60 dense photographs in plan order with the
app's default parameters (equal to run 2's policy): experiment `e2ab3aa1-02d9-482b-b695-7c1296425e0a`, receipt
`b04bb81c-66aa-4221-ada2-c0269daf4025`, succeeded in 38 s. 60/60 registered in one kept model, same initial pair, same
match graph (1,770 pairs, 533 verified), same 2,723 point ids, track lengths and seeing frames. The largest difference
from run 2 is 9.4e-12 in camera parameters and 6.8e-13 in point coordinates (326 metric values compared, max difference
6.8e-13). Harness numbers equal §2a: ATE after Sim(3) 0.0289 (scale 0.236), RPE rotation 1.281° consecutive / 3.141°
all pairs, translation 0.0283; fx median 524.3 [488.8–570.1]; point AbsRel 0.052, δ<1.25 0.985, per-frame median
AbsRel 0.029; reprojection 0.951 / 1.343 px; false 336 of 2,633 (12.8 %), unsupported 362 (13.3 %); frame coverage
57/60, pixel coverage 0.092 %.

**Held-back localization.** `scene-geometry-localize/v1` against that model, its own receipt
`d015cb3e-8731-445c-9bb0-b63fcfaf9fb0` (experiment `2647ce84-1fca-4503-9129-cddf4f313e03`), 19 s: **8 of 8 registered,
no failures**. Scored against ground truth only in the harness, through the Sim(3) fitted on the 60 input cameras (the
held-back poses never influence it): position error RMSE 0.024 m, median 0.021, max 0.037; rotation error RMSE 2.64°,
median 2.42°, max 3.44°. Camera accuracy, not appearance.

**Training: refused before the first step.** One `gaussian-reconstruction/v1` admission with `3dgs-tum-640x480-30k/v1`
(config `259da742…`, criteria `reconstruction-evaluation/v1` `0f7d9b0c…`, both equal to the app's defaults), queue
empty and system idle: experiment `8194a1f4-7249-4dbd-a621-0e54dfe9407d`, spec `4ac660ed…`, attempt and receipt
`8107e926-fdb4-4702-914d-a4a692c6cc88`, admitted 16:35:07, **failed** 16:35:38. The sandboxed analyzer exited 1 after
0.15 s of CPU, in `analyzer_cpu.validate_config` (`forensics-server/candidate/analyzer_cpu.py`, final-image phase):
"invalid high-valued host sentinel list". That check requires every host sentinel PID (the service, the bootstrap and
the helper) to be at least 65,536, so that a host PID can never coincide with a PID inside the candidate's namespace.
The native service, reinstalled at 16:29:51 UTC, had host PID 39,910 (the Spark's PID counter had wrapped; `pid_max`
4,194,304, 20 days up), so the sentinels were `[39910, 41246, 41247]`. No step was trained: the outputs
(`gaussians.ply`, `evaluation.json`, `heldout-renders.npz`, `reconstruction-report.json`) are empty files, kernel
memory peaked at 11.8 MB, no device memory was used. The refusal settled the attempt at once and released the lease
(the second fix working as intended); the queue was empty afterwards. Not retried, not worked around. Until that floor
is fixed, every spatial-capsule workload (this job and DA3) refuses whenever the service's PID is below 65,536.

The incremental and localization receipts above stay valid and were not redone. The floor was replaced by an
identity-aware sentinel proof (GPU job §8d), installed with both governed smokes passing (§8e); the owner's word: the
correction is engineering, attempt `8107e926` trained zero steps, continue without another authorization, same
cameras, inputs, 30,000 steps, seed 42, criteria and 3-hour cap.

### Training run: completed (2026-12-11)

Served: main `ef145221` (Next slot-a `RHP3mtkGEBTGfviWEwGbX`), native digest `c1bf1d21…`, spatial capsule
`eec239ea…`. One `gaussian-reconstruction/v1` admission on incremental receipt `b04bb81c…` and localization
`d015cb3e…`, queue empty and system idle: config `3dgs-tum-640x480-30k/v1` `259da742…`, criteria
`reconstruction-evaluation/v1` `0f7d9b0c…` (both unchanged, equal to the app's defaults and to the frozen report);
experiment `86573903-5e3d-4a85-9e2a-16fa98873716`, spec `2c0188e8…`, attempt and receipt
`70c6caa5-6e2e-4831-a9c9-f8ff6ea936de`. Admitted 18:42:16 UTC, sealed 18:57:27, **succeeded**.

| Item | Value |
|---|---|
| Ending | `completed`, 30,000 of 30,000 steps, seed 42, native 640×480, last loss 0.0203; densification never reached the 1.6M freeze |
| Wall time | 892 s in the job (872.9 s training), 914 s admission to settlement; the 3-hour cap was far away |
| Device memory | Torch peak allocated 1.49 GB, reserved 2.19 GB (budget 8 GiB) |
| Host memory | candidate scope peak 5.94 GB; analyzer process peak RSS 7.94 GB; minimum host memory available 114.8 GB (of 131) |
| Gaussians | 686,806, SH degree 3; `gaussians.ply` `18b15f103d40faf8025e26ac3cada2a98f21970938d99dabf7c331dcc73291a3`, 170,329,419 bytes |
| Held-back frames | 8 registered, 0 failed; opened only after the final step |

**(a) Appearance at estimated poses, not camera accuracy.** Held-back mean PSNR 25.60 dB, SSIM 0.838 (per view 27.16,
26.87, 21.16, 24.38, 22.71, 27.07, 26.91, 28.54 dB; SSIM 0.744–0.902). Training views (fit, not generalization):
29.23 dB, SSIM 0.920. Opened beside the photographs (photograph | render | difference ×4, all eight at full size): every
render is recognisably the same desk, layout and colours right, softer than the photograph (fine print, keyboard legends
and cable edges blur; the photographs carry motion blur of their own), and every difference map outlines object edges,
the signature of a small pose offset (the localized poses are 2–3° off ground truth) more than of missing content. The
two weak views are the ones that show the tall standing monitors from the side: view 2 (21.2 dB) draws the two central
monitors smeared and doubled, view 4 (22.7 dB) tears the tall monitors at the top of the frame into dark streaks. View
6 has a rainbow floater on its bottom edge that the photograph does not have; views 0 and 3 have thin coloured fringes
at their frame edges.

**(b) Camera accuracy.** The job keeps the mapper's cameras fixed (the configuration has no pose learning rate), so
training-camera accuracy is the run-2 model's: ATE after Sim(3) 0.0289 (scale 0.236), RPE rotation 1.281° consecutive /
3.141° all pairs, translation 0.0283 consecutive / 0.0601 all pairs, 60/60 registered. Held-back localization (8/8,
through the Sim(3) fitted on the input cameras only): position RMSE 0.024 m (median 0.021, max 0.037), rotation RMSE
2.64° (median 2.42°, max 3.44°).

**(c) Geometry against TUM sensor depth: the job's rendered expected depth on the eight held-back views** (rendered
camera-z, not first-hit or measured depth). Every valid sensor-depth pixel of the eight frames is scored (pixel coverage
1.0, frame coverage 8/8, 1,823,265 pixels). After the input-camera Sim(3): AbsRel 0.071, δ<1.25 0.922, median absolute
error 0.036 m, false share (relative error over 0.10) 20.6 %. Per-frame median scaling: AbsRel 0.068, δ<1.25 0.926,
false 19.4 %. Cross-view consistency of the eight depth maps: 62.9 % of 123,614 reprojected samples agree within 10 %,
median relative difference 0.053. Unsupported: the harness's rule (fewer than three seeing views) is defined for points,
not for a rendered surface; the render's own support, its accumulated opacity, is below 0.5 on 1.3 % of the held-back
pixels and below 0.9 on 4.6 % (descriptive, from the job's alpha maps). The sparse run-2 points are scored in §2a and
above (false 12.8 %, unsupported 13.3 %).

**(d) Absolute scale: not available.** The method is relative; every metre figure above borrows its scale from
evaluation data (the Sim(3) fitted to ground truth), never from the method.

**Workspace.** `GET /api/forensics/cases/8cc7f806-…/reconstructions/b04bb81c-…` binds the splat: receipt `70c6caa5…`,
`inria-3dgs-ply-f32/v1`, sha `18b15f10…`, 170,329,419 bytes, 686,806 Gaussians, labelled "Appearance at estimated
poses, not a measurement". GPU Chromium (ANGLE on the GB10) at 1885×945 and 1920×1080, GET-only: the splat is ready
12.8–13.1 s after navigation (four loads; download, SHA-256 check and decode); an orbit drag held 60 fps frame pacing
(p95 16.7 ms; frame cadence, not a timed GPU render). Seen from outside the training views the splat is the desk inside
a shell of large, spiky background Gaussians, the usual look of an unbounded 3DGS fit; looking through a training
camera (photograph 21) it is the desk, soft, and the photograph overlay at 50 % and 100 % lines up with it without
visible ghosting. The workspace offers no held-back camera to look through (held-back poses are not part of the scene
source). Nothing was saved.

Evaluation harness: dense depth now reports `falseShare` ([FORENSICS_RECONSTRUCTION_EVALUATION.md](FORENSICS_RECONSTRUCTION_EVALUATION.md)).

## Learned-reconstruction arm (DA3-BASE)

*Placeholder. A parallel review decides whether this arm is permissible. Not filled in here.*
