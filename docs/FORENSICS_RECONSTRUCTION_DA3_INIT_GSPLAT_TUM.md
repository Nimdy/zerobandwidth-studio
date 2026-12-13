# Gaussian splats initialized from DA3-BASE geometry: TUM fr1/desk sparse8 and sparse4 (method, frozen 2026-12-11)

**Status: method frozen before execution (§2–§10), then executed once on 2026-12-11 exactly as frozen (results §11).**
Owner directive 2026-12-11, issue #18. PR #489. F5 stays **EXPERIMENTAL / UNQUALIFIED**; every reconstruction here
is `RESEARCH_RECONSTRUCTION`, relative scale.

Related: the 60-photograph run this mirrors ([FORENSICS_RECONSTRUCTION_GPU_PROPOSAL_TUM.md](FORENSICS_RECONSTRUCTION_GPU_PROPOSAL_TUM.md)
§11), the DA3-BASE runs it starts from ([FORENSICS_RECONSTRUCTION_DA3_GPU_PROPOSAL_TUM.md](FORENSICS_RECONSTRUCTION_DA3_GPU_PROPOSAL_TUM.md)
§10), the governed job ([FORENSICS_RECONSTRUCTION_GPU_JOB.md](FORENSICS_RECONSTRUCTION_GPU_JOB.md)) and the harness
([FORENSICS_RECONSTRUCTION_EVALUATION.md](FORENSICS_RECONSTRUCTION_EVALUATION.md)).

## 1. Question

COLMAP registered no camera on `sparse8` or `sparse4`, so the sparse recipe cannot train there. DA3-BASE gave all 8 and
all 4 photographs a camera and a dense depth map in one forward pass. Does the same 3DGS recipe, started from DA3's own
dense geometry and cameras instead of a sparse model, reproduce the eight held-back photographs, and how accurate are
its cameras, its rendered depth and its starting point cloud against TUM's evaluation-only ground truth?

## 2. Inputs (frozen)

| Item | Value |
|---|---|
| Plan | `plan-91e4005a9a63.json`, SHA-256 `91e4005a9a6338f3aea89d7f3c3ce2b8e8504d27b5b5a1530ee07065f537a1e4` |
| Case | `05b0092e-b6f7-453f-a9e1-5b2cfa0eda77` ("TUM fr1_desk: DA3-BASE frozen subsets (evaluation)") |
| DA3 configuration | `da3-base-images-only/v1`, `bf7550902aefa369d195efd96242f032cf6d01b25e70c0273356bbad84b3ad0b` |
| sparse8 | learned-geometry receipt `69e0c452-2b1c-4913-9f72-ea274af3b99e`; frames 1305031452.791720, 1305031455.527610, 1305031458.227611, 1305031460.959649, 1305031463.659766, 1305031466.395784, 1305031469.127679, 1305031471.827639 |
| sparse4 | learned-geometry receipt `48af7ef2-f744-4119-8a54-84e04c51d4ed`; frames 1305031452.791720, 1305031458.227611, 1305031463.659766, 1305031469.127679 |
| Held-back | the plan's eight `heldOut` frames, the same eight the 60-photograph run localized: 1305031453.491698, 1305031456.191658, 1305031458.927621, 1305031461.659622, 1305031464.359684, 1305031467.095687, 1305031469.795621, 1305031472.527625 |

The DA3 receipts are used as sealed. Nothing is re-run on DA3, and nothing reads `evaluation/` before scoring.

The completed 60-photograph reconstruction (case `8cc7f806-607e-468a-bffc-8000744a8d19`, incremental receipt
`b04bb81c-66aa-4221-ada2-c0269daf4025`, localization `d015cb3e…`, training receipt `70c6caa5-6e2e-4831-a9c9-f8ff6ea936de`,
configuration `3dgs-tum-640x480-30k/v1` `259da74220e179d0c0e04302f3f6f0c03a37dd72864d1d4fa2345330ed324e23`, criteria
`reconstruction-evaluation/v1` `0f7d9b0c0fcce13f8830e303efd308e46ca7a2b7674bc79845832768c2ffd691`) stays unchanged. Its
registry entries are byte-identical: the SHA-256s above were recomputed on the Spark from this branch.

## 3. Initialization rule (frozen)

The rule is configuration `3dgs-tum-640x480-30k-da3init/v1`,
`8c245085063c704b8fcf618900f05b765444ff8750f9fdb7a6bd8cba0a4ec04a`, recipe `gaussian-reconstruction-da3-init/v1`:

- **Points.** DA3's own per-pixel world points: `geometry/<display sha>.npy` in the run's sealed
  `learned-geometry-arrays.npz` (its depth back-projected through its own camera at integer pixel centres). From every
  training view, the pixels (x, y) = (2 + 5i, 2 + 5j) are taken: stride 5, offset 2, 128 × 96 = 12,288 points per
  640 × 480 view. That gives 98,304 points for `sparse8` and 49,152 for `sparse4`, in the run's view order, row-major.
- **Colour.** The training photograph's own pixel (x, y). That photograph is the normalized display PNG DA3 was given,
  byte for byte.
- **No filter.** There is no confidence filter, no depth clipping and no deduplication across views. A sampled point
  that is not finite refuses the run before step 0 (`reference_reconstruction/incremental.py` `learned_points`).
- **Everything else is the sparse recipe's.** Opacity 0.1. Scale is 1.0 × the mean distance to the 3 nearest
  neighbours. Quaternions are random from seed 42. SH0 comes from the colour; higher SH starts at zero.
- **Bound to bytes.** Every array is checked against `artifacts.json` (stored member, SHA-256, length, shape, dtype).
  `artifacts.json` and the arrays must be the run's sealed outputs; the record names the manifest by SHA-256.

## 4. Cameras

- **Source.** The cameras are DA3-BASE's own estimates (`reconstruction.json`, `models[0].frames`): R, t and a pinhole
  fx, fy, cx, cy per view.
- **Pixel convention.** DA3 writes the principal point at integer pixel centres. The job adds +0.5 px to cx and cy, to
  gsplat/COLMAP pixel centres (`reconstruction_policy.learned_training_frames`). The workspace and the scene descriptor
  show exactly these values.
- **Held fixed.** The configuration has no pose learning rate. `sceneScale` is the sparse recipe's rule: 1.1 × the
  largest camera-centre distance from their mean.

## 5. Training configuration

The configuration differs from `3dgs-tum-640x480-30k/v1` only in `id`, `recipeId`, `purpose` and `init`. A test
asserts this.

| Setting | Value |
|---|---|
| Steps | 30,000 |
| Seed | 42 |
| Resolution | native 640 × 480 |
| Spherical harmonics | SH degree 3, one degree every 1,000 steps |
| Learning rates and SSIM λ | unchanged |
| Densification | steps 500–15,000 every 100; reset every 3,000; freeze at 1.6 M Gaussians; hard maximum 2 M |
| Time | soft time cap 10,200 s; job timeout 10,800 s (the 3-hour cap) |
| GPU budget | 8 GiB |
| Held-back photographs | opened only after the final step |

The criteria are `reconstruction-evaluation-da3init/v1`,
`bed6145291fea380405da82b821830efd87d800f6c75103bef691b64c4b54f10`. They are the same metrics and SSIM definition as
`reconstruction-evaluation/v1`, labelled for DA3 poses and DA3-frame registration. A recipe pairs only with its own
criteria (`criteria-undeclared` otherwise). The job reports appearance and registration; the harness owns every metric
and Sim(3) figure.

## 6. Held-back protocol (no leakage)

**Localization method `scene-geometry-localize-da3/v1`** (CPU, pycolmap 3.13 geometry sandbox), run once per set:

1. The DA3 run's own input photographs are the model.
2. SIFT keypoints are extracted with the same policy as `scene-geometry-incremental/v1`'s default. The intrinsics are
   estimated: SIMPLE_PINHOLE, starting at 1.2 × 640, focal refined.
3. Every keypoint is lifted to 3D through DA3's dense geometry at its nearest pixel (floor x, floor y), as its own 3D
   point.
4. Each held-back photograph is matched and registered by COLMAP absolute pose, with the same thresholds as
   `scene-geometry-localize/v1`.
5. The record, manifest and arrays are hashed before and after the localization (`modelMutated: false`, `*After`
   equal).

Its poses are in the DA3 run's frame, the frame the splat is trained in.

**Leakage is refused three times, by the bytes, the acquired evidence and the source receipt:**

- **Cockpit** (`resolveLearnedLocalizeInputs` and `resolveLearnedReconstructionInputs`). No query photograph, and no
  localized frame (registered or failed), may share display or planes bytes, acquired evidence or a producing receipt
  with any photograph the DA3 run was given.
- **The native closure** (`learned_localize_closure`, `learned_closure`) checks the same, before anything else.
- **The GPU child** checks it again before training.

Each guard has a regression that fails when the guard is removed. On 2026-12-11 the four guards were deliberately
removed together and the regressions were run on the Spark: 4 failures, one per guard. Then the guards were restored.
Section 12 lists them.

Held-back renders are produced only after step 30,000. Nothing selects a checkpoint.

## 7. Metrics and the reference frame

The **frame** is the DA3 run's own world. It is aligned to the TUM trajectory once per run by the Sim(3) fitted on that
run's training cameras only (8 or 4). Held-back figures go through that same alignment and never enter the fit.

**From the job** (`evaluation.json`):

- Held-back PSNR and SSIM at the localized poses. The label is "appearance at estimated poses — not camera accuracy".
- Training-view PSNR and SSIM (fit, not generalization).
- **No LPIPS.** It is not in the capsule.

**From the harness** (`scripts/recon-eval`, `score` against the frozen plan, condition `A`):

- **Training-camera ATE** after Sim(3), and RPE.
- **Held-back pose error** (position and rotation) through the training-camera Sim(3).
- **Rendered held-back depth vs TUM sensor depth.** The depth is alpha-composited expected camera-z, not first-hit and
  not measured. Scored after the training-camera Sim(3) (AbsRel, δ<1.25, median absolute error, false share above 0.10)
  and per-frame median scaling.
- **Cross-view consistency** of the held-back depth maps.
- **The step-0 DA3 initialization cloud**: the configuration's exact points, `adapt --method learned --init-grid 5,2`,
  scored as its own method. It gets point depth AbsRel / δ<1.25 after the same Sim(3), a false share, its agreement
  with the other views' DA3 depth, and its pixel and frame coverage.
- **Absolute scale: not applicable.** Every metre figure borrows its scale from the evaluation Sim(3).

**Coverage**, reported with every accuracy figure in the same row:

| Coverage | Definition |
|---|---|
| Registration | localized held-back photographs ÷ 8; a failed one stays in the denominator with its reason |
| Pixel | scored valid sensor-depth pixels ÷ every valid sensor-depth pixel of the set's frames |
| Frame | frames with a score ÷ frames in the set |
| Init cloud | distinct pixels hit by a point projection ÷ valid sensor-depth pixels |

**Recorded per run:**

- wall time in the job and from admission to settlement;
- torch peak allocated and reserved;
- host peak RSS;
- the Gaussian count;
- the PLY's SHA-256 and bytes;
- the init point count per view.

## 8. Stop conditions

Every stop ends that run. No run is retried.

1. **Precondition, not a stop.** A run is admitted only with `GET /api/queue` empty, the GPU worker idle and
   `/api/system` not busy. If those do not hold, wait; do not admit.
2. **Any admission refusal.** Examples: `heldout-in-training`, `reconstruction-resolution`, `criteria-undeclared`, an
   admission that does not name `gaussian-reconstruction-da3-init/v1`, a guardian refusal. The campaign halts for the
   owner. The guardian's hold is never cleared by hand.
3. **A localization that registers 0 of 8.** That set's training is not admitted (`reconstruction-no-heldout`).
4. **A non-finite sampled DA3 point.** The run is refused before step 0.
5. **A run termination recorded by the job.** `time-cap` (10,200 s soft, 10,800 s hard), `device-memory-cap`
   (8 GiB), `non-finite` and `gaussian-count-bound` each end that run, and the run is reported as it ended. The other
   set still runs.
6. **An integrity failure.** This covers a sealing, lineage or output-binding failure, or `service-state-unresolved`.
   The campaign halts for the owner.

## 9. Resource estimate

The basis is the 60-photograph run on the same hardware: 892 s, torch 1.49 / 2.19 GB, host RSS 7.94 GB, 686,806
Gaussians, 170 MB PLY. The cost per step does not depend on the number of views (one view per step).

| Item | Estimate |
|---|---|
| Init | 98,304 points (`sparse8`) or 49,152 (`sparse4`). The neighbour search is chunked: 2,048 × N distances, at most 0.8 GB at a time. |
| Time per run | 10–30 min. The cap is 3 h. |
| Device | torch peak at most 4 GB; budget 8 GiB |
| Host | about 8 GB RSS (the capsule's torch/CUDA stack) |
| Gaussians and PLY | 0.3–1.6 M Gaussians (the freeze is at 1.6 M, the hard limit 2 M); PLY at most 2 M × 248 B ≈ 496 MB, which the job's 512 MiB bound holds |
| Localization | CPU, under a minute per set |
| Scoring | CPU, minutes; the init cloud is about 100 k points |

## 10. Runbook (the lead executes; routes only, on the Spark)

0. **Activate** (routine engineering after review and merge).
   1. Deploy Next with `scripts/deploy-dgx.sh`.
   2. Install the native tree `git archive <merge> forensics-server`. Run the native tests on a disposable copy first,
      and keep `previous/`.
   3. Do not re-pin the spatial capsule. It pins `protocol.py`, `spatial_*.py` and `candidate/*.py`, and none of them
      changed. DA3's capsule pins no service source.
   4. Restart the service through studio-ensure, so that it rebuilds the reconstruction admission. The new admission
      names both recipes (`gaussian-reconstruction/v1`, `gaussian-reconstruction-da3-init/v1`); the old one refuses the
      new recipe.
   5. Check, by GET only: the four analyzers are available, `/api/queue` is empty, and the 60-photograph workspace
      `/rnd/forensics/scene/case/8cc7f806-607e-468a-bffc-8000744a8d19/b04bb81c-66aa-4221-ada2-c0269daf4025` still binds
      splat `70c6caa5…`.
1. **Freeze check.** On the installed tree, `reconstruction_policy.entry_sha` gives `8c245085…` (config) and
   `bed61452…` (criteria). The plan bytes give `91e4005a…`.
2. **Held-back photographs** (CPU, routes only). For each of the eight `heldOut` files of the plan, in plan order:
   1. Check `inputs/rgb/<ts>.png` against the plan's SHA-256.
   2. Acquire it into case `05b0092e…`: `POST /api/forensics/cases/05b0092e-b6f7-453f-a9e1-5b2cfa0eda77/evidence`,
      `application/octet-stream`, filename `tum-fr1-desk-<ts>.png`, MIME `image/png`.
   3. Normalize it: `POST /api/forensics/experiments` with `analyzerId: "photo-normalization"`, the same parameters as
      the DA3 inputs (`{"version":"photo-normalization-policy/v1","maxLongSide":1024,"kernel":"area","applyOrientation":true}`)
      and its `evidenceId`.

   Each is a new acquisition, never a re-normalization of a DA3 input; Cockpit would refuse one. The existing
   `tooling/recon_app_driver.py` (`acquire`, `run`) of `forensics-recon-activation-20261211` does exactly these calls.
3. **Localize** (CPU, sequential, queue empty). `POST /api/forensics/experiments` with:
   - `analyzerId: "scene-geometry-localize"`;
   - `parameters: {"version": "scene-geometry-localize-da3/v1"}`;
   - `sourceReceiptIds: ["69e0c452-2b1c-4913-9f72-ea274af3b99e", <the eight held-back photo-normalization receipts in plan order>]`.

   Then the same with `48af7ef2-f744-4119-8a54-84e04c51d4ed` first. Record registered and failed per photograph.
4. **Train `sparse8`** (GPU). Only with `/api/queue` empty, the GPU worker idle and `/api/system` not busy:
   - `POST /api/forensics/experiments` with `analyzerId: "gaussian-reconstruction"`;
   - `parameters: {"recipeId": "gaussian-reconstruction-da3-init/v1", "configId": "3dgs-tum-640x480-30k-da3init/v1",
     "configSha256": "8c245085063c704b8fcf618900f05b765444ff8750f9fdb7a6bd8cba0a4ec04a", "criteriaId":
     "reconstruction-evaluation-da3init/v1", "criteriaSha256": "bed6145291fea380405da82b821830efd87d800f6c75103bef691b64c4b54f10"}`;
   - `sourceReceiptIds: ["69e0c452-…", <the sparse8 localization receipt>]`.

   Poll `GET /api/forensics/cases/<id>` until the attempt settles. There is no retry.
5. **Train `sparse4`** the same way, after `sparse8` has settled and the queue is empty again (§8).
6. **Score** (CPU, the geometry environment's Python, `-I -B`). For each set:
   1. Download the DA3 run and the job's outputs by GET.
   2. Write a key map (display SHA-256 → TUM timestamp) for the DA3 inputs and the eight held-back photographs.
   3. Adapt the trained splat's record:

      ```sh
      cli.py adapt --method learned --result <da3>/reconstruction.json --frame-map keymap.json --condition A --set sparse8 \
        --localization <loc>/localization.json --heldout-renders <job>/heldout-renders.npz --heldout-evaluation <job>/evaluation.json \
        --method-id "gaussian-reconstruction-da3-init/v1" --out <score>/da3init-sparse8/reconstruction.json
      ```

   4. Adapt the step-0 cloud: `cli.py adapt --method learned --init-grid 5,2 … --out <score>/da3init-sparse8-step0/reconstruction.json`.
   5. Score both sets in one call:

      ```sh
      cli.py score --plan … --plan-sha 91e4005a… --dataset … --reconstruction <all four> --table \
        --reference-focal 517.3,516.5 --reference-focal-source "TUM RGB-D file formats page, freiburg1 RGB (evaluation-only)"
      ```

   Appearance comes from each receipt's `evaluation.json`; time, memory, Gaussian count and PLY bytes come from
   `reconstruction-report.json`.
7. **Workspace** (GET only, 1920 × 1080, open the screenshots).
   - Open `/rnd/forensics/scene/case/05b0092e-b6f7-453f-a9e1-5b2cfa0eda77/69e0c452-2b1c-4913-9f72-ea274af3b99e` and
     `…/48af7ef2-f744-4119-8a54-84e04c51d4ed`. Expect the DA3 cameras and frusta, DA3's points (every 20th pixel per
     view), the bound splat, and Start view on a registered camera.
   - Open the 60-photograph URL and check it is unchanged.
8. **Record.** Fill §11 and write a compact record under `docs/evidence/records/`. Remove nothing.

## 11. Results

Executed 2026-12-11 on the DGX Spark, exactly as §10 lays out, with no retry and no stop condition fired.

**Serving build:** main `474e626f` (PR #489), Next slot-a `ReuI1XApm9Qknd5dDNqHv`, native implementation `61cf3801…`,
gsplat capsule `eec239ea…` (unchanged).

**Freeze check on the installed tree:** `8c245085…` / `bed61452…`; the baseline config is still `259da742…`.

**Inputs:** the 8 held-back photographs were acquired into case `05b0092e` and normalized under the DA3 inputs'
policy. Localization receipts: sparse8 `31190ee6`, sparse4 `9db7c7b4`.

**Private root:** `<private development evidence>` (`tooling/run.sh`,
`tooling/score.sh`, `evidence/`).

Every number below is a RESEARCH result, UNQUALIFIED, at relative scale. Geometry is reported after Sim(3) alignment to
the TUM trajectory, fitted on the training cameras only. Appearance is measured at the estimated held-back poses.

| Set | Receipt | Init points | Ending | Train wall | Torch alloc / reserved | Host RSS | Gaussians | PLY | Held-back registered | Held-back PSNR / SSIM | Training PSNR / SSIM |
|---|---|---|---|---|---|---|---|---|---|---|---|
| sparse8 | `39519a2d` | 98,304 | completed, 30,000 steps | 546.5 s (child 565 s) | 1.62 / 1.65 GB | 7.40 GB | 280,627 | 69,597,027 B (66.4 MiB) | 8 / 8 | 14.62 dB / 0.512 | 43.03 dB / 0.990 |
| sparse4 | `632ce750` | 49,152 | completed, 30,000 steps | 402.5 s (child 419 s) | 0.82 / 0.85 GB | 7.28 GB | 134,873 | 33,450,035 B (31.9 MiB) | 4 / 8 | 13.50 dB / 0.494 | 45.13 dB / 0.990 |
| *60-photo reference* | `70c6caa5` | 2,723 (COLMAP) | completed, 30,000 steps | 892 s in job | 1.49 / 2.19 GB | 7.94 GB | 686,806 | 170,329,419 B (162 MiB) | 8 / 8 | 25.60 dB / 0.838 | 29.23 dB |

| Set | Training ATE Sim(3) | Held-back pose (position / rotation RMSE) | Rendered held-back depth AbsRel / δ<1.25 / false (pixel, frame coverage) | Init cloud AbsRel / δ<1.25 / false (points, frame coverage) |
|---|---|---|---|---|
| sparse8 | 4.27 cm over 8/8 (DA3's cameras, held fixed) | 5.9 cm / 3.60° over 8/8 | 0.087 / 0.913 / 25.2% (99.7%, 8/8) | 0.047 / 0.972 / 8.6% (98,304, 6/8 with TUM depth) |
| sparse4 | 2.35 cm over 4/4 (DA3's cameras, held fixed) | 5.7 cm / 3.17° over 4/8 | 0.093 / 0.876 / 25.1% (51.1%, 4/8) | 0.061 / 0.938 / 10.8% (49,152, 3/4 with TUM depth) |
| *60-photo reference* | — | 2.4 cm / 2.64° over 8/8 | 0.071 / 0.922 / 20.6% (100%, 8/8) | — |

**Held-back failures (sparse4).** Four photographs fell below COLMAP's 30-inlier minimum against the DA3 geometry:
16, 6, 5 and 7 inliers. They count against coverage and were not retried.

**Opened, not only measured.** The sparse8 held-back renders were opened side by side with their photographs. The
cameras land on the photographed viewpoint, so this is not a pose or intrinsics fault. A view next to a training camera
is close to the photograph (17.8 dB). Views between training cameras break up into floating fragments. Training PSNR
of 43–45 dB against held-back 13.5–14.6 dB is the classic sparse-view overfit: 30,000 steps on 4–8 views memorize
those views.

**Reading.**
- Initializing from DA3 lets splatting run where COLMAP registered nothing: 0 of 8 and 0 of 4 photographs (DA3
  proposal §10).
- Training does not improve geometry. The rendered held-back depth (AbsRel 0.087 / 0.093) is worse than DA3's own
  depth at the training views (0.047 / 0.061). The splat's depth is rendered appearance, not a better surface.
- Held-back appearance is about 11–12 dB below the 60-photo reference.

The cross-view consistency figure the harness prints for these rows mixes DA3's training-view maps with the renders.
It is not comparable with the 60-photo reference's 62.9% and is left out.

**Workspace (GET only, 1885×945 and 1920×1080, screenshots opened).** Both runs open at
`/rnd/forensics/scene/case/05b0092e-b6f7-453f-a9e1-5b2cfa0eda77/<DA3 receipt>`, with these parts:
- the DA3 cameras and frusta, the sampled points and the bound splat, verified before drawing;
- orbiting at 60 fps;
- Start view on a training camera, and the save-view controls present.

The 60-photo workspace still binds `70c6caa5` with the same bytes, `18b15f10…`.

## 12. Engineering record

**Code.**

| Layer | Changes |
|---|---|
| Native | `reconstruction_policy.py` (recipe, init rule, DA3 closures, labels), `reconstruction_job.py`, `reconstruction_gpu_child.py`, `reference_reconstruction/incremental.py` (`learned_points`), `geometry_localize.py` and `localize_adapter.py` (`scene-geometry-localize-da3/v1`), `reconstruction-configs.json` (one configuration, one criteria; existing entries byte-identical) |
| Cockpit | `lib/forensics/reconstruction-parameters.ts`, `reconstruction-inputs.ts`, `reconstruction-read-server.ts`, `scene-source-server.ts`, `scene-source-types.ts`; the workspace title |
| Harness | `scripts/recon-eval/adapters.py` (`learned`, `--init-grid`, DA3 localization), `cli.py` (`--method-id`) |

**Workspace.** A sealed `learned-geometry` receipt opens in the existing scene workspace. It shows DA3's cameras (the
same +0.5 px intrinsics), every 20th pixel of DA3's points per view, and the splat trained from it. Descent is the
sealed `reconstruction.json` artifact itself, never a hash match.

**Activation and capsules.** Native reinstall and re-admission are required: sources in the admission closure changed.
The spatial capsule needs no re-pin, because `protocol.py`, `spatial_*.py` and `candidate/*.py` are unchanged. The DA3
capsule is untouched.

**Leakage guards: the regressions that failed when each guard was removed.**

| Guard | Failed regression | How it failed |
|---|---|---|
| Next localize (`assertHeldBack`) | "DA3 localization takes only held-back photographs…" | wrong refusal |
| Next reconstruction (`assertHeldBack`) | "DA3-init inputs: … disjoint and exact" | missing rejection |
| Native `learned_localize_closure` | the localize science test "da3 a run input offered as a query is refused before the child runs" | wrong code |
| Native `learned_closure` | `test_a_held_back_photograph_the_da3_run_was_given_is_refused` | Refusal not raised |
