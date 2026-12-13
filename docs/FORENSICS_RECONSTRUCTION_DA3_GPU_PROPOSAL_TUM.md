# Proposal: DA3-BASE on the frozen TUM freiburg1_desk subsets (16, 8, 4, 2 photographs)

**Status: RUN 2026-12-11, all four sets succeeded; results in §10.** Approved by the owner (relayed 2026-12-11;
drafted 2026-12-10, issue #18). The runs went through the governed GPU job path (`learned-geometry`, activated the
same day: [FORENSICS_RECONSTRUCTION_GPU_JOB.md §8b](FORENSICS_RECONSTRUCTION_GPU_JOB.md#8b-activation-record-2026-12-11)).
The approval is conditional on showing that the six checkpoint names DA3-BASE lacks cannot influence any retained
output. That proof is in
[FORENSICS_RECONSTRUCTION_DA3.md §5a](FORENSICS_RECONSTRUCTION_DA3.md#5a-the-six-absent-checkpoint-names-owners-condition-2026-12-11).
§1–§9 are the proposal as approved; where the governed path differs from §6–§9 (it is the analyzer path, not a
separate job type), §10 says so. The provider, its licence position and its guard are in
[FORENSICS_RECONSTRUCTION_DA3.md](FORENSICS_RECONSTRUCTION_DA3.md). DA3's output is a **learned estimate** at
**relative scale**: no number from it is a physical dimension, a qualification or authenticity evidence.

## 1. What is proposed

Exactly **four forward passes** of DA3-BASE (`learned-estimate/da3-base@f4a6c9b3c95e41c82048423d3493a81ec3fa810e`), one
per set: `sparse2`, `sparse4`, `sparse8`, `sparse16`, in that order (smallest first, so a resource problem shows at the
lowest cost). Condition `A` (images only) only. No repeat, no second seed, no tuning, no rerun with changed settings.
DA3 inference has no sampling seed; GPU bf16 kernels may still not be bit-reproducible, and with no repeat that is
not measured (the plan allows one repeat for determinism; it is not proposed).

The question it answers: on a real handheld sequence, how do a learned joint estimate's cameras and depth compare with
the incremental COLMAP mapper's on the same 16, 8, 4 and 2 photographs, as the views get sparser?

## 2. Inputs

- **Plan:** `~/.local/share/zerobandwidth/recon-datasets/tum-rgbd-freiburg1-desk/plans/plan-91e4005a9a63.json`,
  SHA-256 `91e4005a9a6338f3aea89d7f3c3ce2b8e8504d27b5b5a1530ee07065f537a1e4`, frozen before any run. The provider
  refuses a plan whose bytes differ.
- **Images:** the plan's `sparse16`/`sparse8`/`sparse4`/`sparse2` entries (nested: 2 ⊂ 4 ⊂ 8 ⊂ 16), 640×480 PNG from
  `inputs/rgb/`, each sha256-checked against the plan. Processed at 504×378 (§5 of the provider doc). Not undistorted:
  freiburg1's lens distortion is real and DA3 does not model it.
- **Ground truth is evaluation-only.** The provider reads only `inputs/` paths named by the plan and refuses anything
  under `evaluation/`. Only the scorer reads `evaluation/` (poses, depth).
- **Published calibration: not run as a DA3 condition.** DA3 takes intrinsics only together with extrinsics, through
  its camera encoder; there is no intrinsics-only input. Supplying any pose would leak evaluation data, and substituting
  the published intrinsics after inference would not be a condition DA3 ran under. Arm `B` is refused by the provider
  and its DA3 rows stay empty, with this reason in the report.

## 3. Scoring and the comparison

Scored by the recon-eval harness (`scripts/recon-eval/`, branch `recon/eval-harness-20261210`; method document
`docs/FORENSICS_RECONSTRUCTION_EVALUATION.md` on that branch) against the same frozen plan: DA3's four reconstructions
and the **COLMAP baseline** — the `scene-geometry-incremental/v1` records of the same plan's arm `A` runs on the same
four sets, adapted with `adapt --method incremental`. Each baseline record is bound by SHA-256, written into the run
record before the first DA3 pass. Reports group by method id, so DA3 and COLMAP never share a table; the comparison is
read across the two tables, set by set.

| Metric | Comparable? |
|---|---|
| ATE RMSE after Sim(3) alignment (camera centres) | yes, for sets with ≥ 3 posed frames (16, 8, 4); `sparse2` has none for either method |
| RPE rotation, consecutive and all pairs (gauge-free, degrees) | yes, all sets |
| RPE translation after Sim(3) alignment | yes where Sim(3) exists |
| Registration share | **no**: DA3 returns a pose for every input by construction; COLMAP registers or fails. Reported, not compared as success |
| Depth accuracy vs TUM depth (AbsRel, δ<1.25; Sim(3) and per-frame median scaling) | **not like-for-like**: DA3 gives dense per-pixel depth, COLMAP sparse triangulated points; both are reported with their coverage |
| Cross-view depth consistency (scale-free) | DA3 only (dense maps) |
| Metric ATE | refused for both (both claim relative scale) |
| Runtime and peak memory | reported from each run record; different hardware (COLMAP on CPU, DA3 on GPU) |

Every number is labelled after Sim(3) alignment, per-frame median scaling or gauge-free; a scale borrowed from the
evaluation data is never a dimension the method measured.

## 4. Held-out frames: DA3 cannot localize them without seeing them

DA3 places a camera only for an image that is an input to the forward pass, jointly with the others. There is no step
that localizes a new image against a fixed DA3 reconstruction. The honest options all fail the plan's rules:

- adding a held-out frame to the inputs makes it an input (the harness refuses held-out leaks) and changes the
  reconstruction it would be judged against;
- one extra pass per held-out frame (set + that frame) yields a different reconstruction and gauge per frame, eight
  extra runs per set, and breaks "one run per set";
- a monocular pass on the held-out image alone gives depth with no pose in the set's frame.

So **no held-out evaluation is proposed for DA3**, and the report says so. (The plan's own rule for held-out frames is
the same one: evaluated "only if the method can register extra frames against a fixed model without new code;
otherwise skipped and reported".)

## 5. Resources (estimates, method stated)

Measured so far, on the CPU, without a forward pass: building the network and loading the weights takes 0.95 s with a
peak RSS of 1.6 GB (1,216 modules loaded). Everything below is an analytic estimate, to be replaced by the run's own
records.

**Device memory.** Weights 0.50 GiB (135.4 M float32 parameters, kept in float32 as upstream). Tokens: 36×27 = 972
patches per view, so 15.6 k tokens for 16 views. The ViT-B backbone runs under bf16 autocast with PyTorch's fused
scaled-dot-product attention (no tokens² score matrix kept), in inference mode (no gradients): activations about
0.1 GiB per layer, plus the four kept feature layers (16 × 973 × 1,536 × 2 bytes each, about 0.2 GiB). The DualDPT head
runs in float32 in chunks of 8 views; its largest maps are 64 channels at 378×504 (49 MB per view, about 0.4 GiB per
tensor per chunk, a few alive at once). **Estimated peak allocated: 2–4 GiB for 16 views, less for fewer.** The CUDA
context and cuDNN workspace (about 0.5–1 GiB) sit outside the allocator. **Requested allocator cap: 12 GiB**
(`--max-device-gib 12`, `torch.cuda.set_per_process_memory_fraction`: an allocator request, not a kernel-enforced
limit). The GB10's memory is unified with the host; the run reports requested cap, peak allocated and peak reserved.

**Host memory.** About 2–3 GB peak RSS (1.6 GB measured at construction, plus 16 images and outputs).

**Time.** Forward cost for 16 views: about 2.7 TFLOP in the backbone's linear layers, 0.4 TFLOP local and 3.0 TFLOP
global attention (four global layers over 15.6 k tokens), and well under 1 TFLOP in the head: about 6–7 TFLOP in all,
a fraction of a second to a few seconds on the GB10. Wall time per set is dominated by process start, CUDA
initialisation, first kernel loads and the 0.5 GB weight load: **estimated under 1 minute per set, about 5 minutes for
all four; hard cap 10 minutes per set.**

## 6. Execution path: what DA3 needs from the governed GPU job path

AGENTS §3 requires GPU work to go through the existing worker, residency guardian and heavy-work lock. DA3 should use
the same governed path being built for splatting (native Forensics service, guardian, heavy-work lock, ledger,
cancellation). What DA3 needs from it:

- **A job type** (for example `research-learned-estimate`, profile `da3-base-v1`) that runs one child process per set:
  `env/bin/python -I -B forensics-server/providers/da3_base/da3_cli.py run --root <da3-base-v1> --plan <plan>
  --plan-sha <sha> --dataset <tum root> --set <set> --condition A --approval <record> --out <new dir> --device cuda
  --max-device-gib 12`, with `HF_HUB_OFFLINE=1` and the service's `CUDA_VISIBLE_DEVICES`.
- **Isolation:** read-only access to the provider environment, the weights, the plan and the dataset's `inputs/`;
  `evaluation/` not reachable by the child; one new writable output directory; no network (the child needs none).
- **Guardian admission** before start, against the requested 12 GiB device cap plus about 4 GiB of host memory (the
  GB10's memory is shared). ComfyUI and the Director's models are never freed or restarted for this job; if the memory
  is not free, the job does not start.
- **Heavy-work lock** held for the whole set; one job at a time; start refused while `GET /api/queue` shows any item.
- **Ledger:** one row per set with the plan SHA-256, set, condition, exit code, the receipt's SHA-256 and the
  reconstruction's SHA-256 (or the refusal).
- **Cancellation:** SIGTERM ends the child; nothing resumes. `reconstruction.json` is written last, so a cancelled or
  refused run leaves no reconstruction (its partial arrays are discarded with the directory).
- **Wall-clock cap** of 10 minutes per set, enforced by the service.

If that path is not ready, an alternative is one manually authorized run following the splat proposal's procedure
(idle queue and system, heavy-work lock held throughout, a watcher that stops the child the moment a queue item
appears). That needs the owner's explicit choice; this proposal does not assume it.

## 7. Approval record

The provider refuses a forward pass without a `da3-gpu-approval/v1` record naming the approver, the date, the plan
SHA-256, the sets and the conditions. It is written on the owner's word, never by an agent on its own judgment:

```json
{"schema": "da3-gpu-approval/v1", "approvedBy": "<owner>", "date": "<YYYY-MM-DD>",
 "planSha256": "91e4005a9a6338f3aea89d7f3c3ce2b8e8504d27b5b5a1530ee07065f537a1e4",
 "sets": ["sparse2", "sparse4", "sparse8", "sparse16"], "conditions": ["A"]}
```

## 8. Stop conditions (each ends the campaign; none is retried)

- a guardian refusal or hold, a busy queue at start, or a queue item appearing during a run;
- the import audit refusing (any module outside the reviewed allow-list, any restricted import attempted);
- a hash mismatch: plan, an input image, `config.json` or `model.safetensors`;
- a missing or non-matching approval record;
- an allocator out-of-memory at the 12 GiB cap, or host memory below the guardian's floor;
- non-finite network outputs, or a rotation further than 1e-3 from a proper rotation;
- the 10-minute wall-clock cap.

**One run per set.** A failed or stopped set is reported as it is, the remaining sets do not run, and any further run
needs a new proposal.

## 9. Outputs

Per set, in one new research root on the Spark (registered under `_housekeeping`, never inside the live tree):
`receipt.json` (method id, labels, source commit and tree, weights revision and SHA-256, plan SHA-256, approval,
inputs with their SHA-256, raw-output SHA-256, the import audit's loaded-module and native-library lists, device cap
and peaks, `reconstructionSha256`, `artifactsSha256`), `reconstruction.json` (`recon-eval-reconstruction/v1`),
`artifacts.json` (every file's SHA-256, bytes, shape, dtype and meaning), and the `.npy` artifacts. Those are:
`raw/` (the four retained network outputs as returned), `depth/` and `confidence/` (source resolution), `cameras/`
(R, t, K per view) and `geometry/` (depth back-projected into the run's world frame). Then one harness report with DA3's and COLMAP's runs, one table per method id. The dataset is private
research input: nothing derived from it (reconstructions, metrics tables) enters the repository or a release without
the owner's explicit decision.

## 10. Results (DGX Spark, 2026-12-11)

Written here on the owner's instruction of 2026-12-11 (the §9 rule: nothing derived from the dataset enters the
repository without the owner's decision). Private evidence: activation root
`<private development evidence>` (registered under `_housekeeping`,
protected); compact record (private) `docs/evidence/records/2026-12-11/forensics-da3-tum.md`.
Every number below is a **learned estimate at relative scale**, a RESEARCH result, UNQUALIFIED: not a dimension, not a
qualification, not authenticity evidence.

### 10.1 How it ran

- **Path.** The governed `learned-geometry` analyzer (recipe `learned-geometry-da3-base/v1`, configuration
  `da3-base-images-only/v1`, SHA-256 `bf755090…`), served from main `9d1716ac` (Next build `ofATnTf9CG-TGRge3zumg`,
  native implementation digest `e45b396f…`, DA3 capsule `3d40c61f…`). The owner's approval and the plan binding travel
  in the analyzer's request and admission rather than as a separate `da3-gpu-approval/v1` file; §6's "job type" is this
  analyzer on the existing worker, guardian, heavy-work lease and ledger.
- **Inputs, images only.** One evaluation case, "TUM fr1_desk: DA3-BASE frozen subsets (evaluation)"
  (`05b0092e-b6f7-453f-a9e1-5b2cfa0eda77`, kept). The 16 `sparse16` photographs (which contain `sparse8`, `sparse4` and
  `sparse2`) were uploaded through the evidence route, each SHA-256-checked against plan `91e4005a…` first, then
  normalized by `photo-normalization`; every normalized PNG is pixel-identical to its plan input (640×480). No
  ground-truth pose, depth or calibration reached any input.
- **Four runs, sequential, one forward pass each**, each admitted only with `/api/queue` empty, `/api/system` idle and
  the GPU worker idle. None was retried; no stop condition (§8) fired. All outputs kept.

| set | receipt | termination | import audit | torch peak alloc / reserved | service-scope peak | child peak RSS | child wall | weights load | forward | observed |
|---|---|---|---|---|---|---|---|---|---|---|
| sparse2 | `3b2e7a6f` | completed | allowed | 0.99 / 1.39 GB | 5.63 GB | 7.56 GB | 15.1 s | 2.5 s | 3.3 s | 22.3 s |
| sparse4 | `48af7ef2` | completed | allowed | 1.42 / 2.15 GB | 5.69 GB | 7.60 GB | 15.3 s | 2.6 s | 3.2 s | 24.5 s |
| sparse8 | `69e0c452` | completed | allowed | 2.28 / 3.64 GB | 5.84 GB | 7.72 GB | 16.1 s | 2.7 s | 3.6 s | 26.4 s |
| sparse16 | `ea5c6e1b` | completed | allowed | 2.71 / 4.04 GB | 6.09 GB | 7.90 GB | 16.4 s | 2.6 s | 4.0 s | 30.6 s |

Device peak stayed inside the §5 estimate (2–4 GiB allocated for 16 views) and far under the 12 GiB cap; time far
under the 10-minute cap. Host RSS was 7.6–7.9 GB, above §5's 2–3 GB estimate (the child imports the capsule's full
torch/CUDA stack); host memory available never fell below 112 GB. COLMAP run 2 (arm `A`) ran earlier on the CPU:
0.26 / 0.49 / 1.26 / 2.78 s wall, 96–110 MB peak RSS. Different hardware; not a speed comparison.

**Scoring.** The recon-eval harness (`recon/eval-harness-20261210`, self-test 22/22 on the Spark), `score` against the
frozen plan, condition `A`, one table per method id. DA3's reconstructions were rekeyed from display hash to TUM
timestamp with every array checked against its `artifacts.json` SHA-256. COLMAP baseline: the run-2 arm `A` records
(`sparse2-A.json` `fd689aed…`, `sparse4-A.json` `631cc1f4…`, `sparse8-A.json` `37b3d423…`, `sparse16-A.json`
`902393d5…`). Report `report.json` SHA-256 `4b09e0f8…`.

**COLMAP registered 0 frames on `sparse2`, `sparse4` and `sparse8`. There is no COLMAP comparison on those three
sets;** the DA3 rows there stand alone. Only `sparse16` has both methods (COLMAP 7 of 16).

Coverage denominators are always the whole subset. Dense frame coverage below 100 % is TUM's, not DA3's: only 1, 3, 6
and 13 frames of the 2, 4, 8 and 16 carry an associated TUM depth map, and DA3 scored every one of them over 100 % of
their valid evaluation pixels.

### 10.2 Similarity-aligned (Sim(3) to the TUM trajectory; scale borrowed from evaluation data)

| set | method | cameras registered | ATE RMSE (max) | RPE translation consecutive / all pairs | dense depth AbsRel / δ<1.25 (pixel, frame coverage) | point depth AbsRel / δ<1.25 (points; pixel, frame coverage) | false / unsupported points |
|---|---|---|---|---|---|---|---|
| sparse2 | DA3-BASE | 2/2 | none: Sim(3) needs ≥ 3 posed frames | none | none (no Sim(3)) | no points | not applicable |
| sparse2 | COLMAP run 2 | **0/2** | none | none | none (0 %, 0 %) | none (0 points) | none |
| sparse4 | DA3-BASE | 4/4 | 0.0235 (0.0337) | 0.0749 / 0.0660 | 0.061 / 0.939 (100 %, 75 %) | no points | not applicable |
| sparse4 | COLMAP run 2 | **0/4** | none | none | none (0 %, 0 %) | none (0 points) | none |
| sparse8 | DA3-BASE | 8/8 | 0.0427 (0.0658) | 0.0938 / 0.0838 | 0.047 / 0.972 (100 %, 75 %) | no points | not applicable |
| sparse8 | COLMAP run 2 | **0/8** | none | none | none (0 %, 0 %) | none (0 points) | none |
| sparse16 | DA3-BASE | 16/16 | 0.0422 (0.0668) over 16 | 0.0555 / 0.0832 | 0.040 / 0.981 (100 %, 81.2 %) | no points | not applicable |
| sparse16 | COLMAP run 2 | 7/16 (56.2 % unregistered) | 0.0113 (0.0200) over 7 | 0.0222 / 0.0258 | none: sparse points only (0 %, 0 %) | 0.119 / 0.994 (236 points; 0.02 %, 37.5 %) | 187 of 233 scored false (80.3 %); 40 of 236 unsupported (16.9 %) |

Sim(3) scale applied: DA3 1.405 / 1.358 / 1.425 (sparse4/8/16), COLMAP 0.106 (sparse16). These are evaluation scales,
not measurements. On `sparse16` COLMAP's ATE is lower but covers 7 of 16 frames; DA3's covers all 16. DA3 supplies
dense depth and no points, so "false" and "unsupported" geometry (defined on points) does not apply to it; its depth
error is the dense AbsRel above.

### 10.3 Per-frame median scaling (each frame's scale borrowed from its own evaluation depth)

| set | method | dense depth AbsRel / δ<1.25 (pixel, frame coverage) | point depth AbsRel / δ<1.25 (points; pixel, frame coverage) |
|---|---|---|---|
| sparse2 | DA3-BASE | 0.046 / 0.985 (100 %, 50 %) | no points |
| sparse4 | DA3-BASE | 0.052 / 0.944 (100 %, 75 %) | no points |
| sparse8 | DA3-BASE | 0.037 / 0.977 (100 %, 75 %) | no points |
| sparse16 | DA3-BASE | 0.034 / 0.981 (100 %, 81.2 %) | no points |
| sparse16 | COLMAP run 2 | none (0 %, 0 %) | 0.019 / 0.997 (236 points; 0.02 %, 37.5 %) |

COLMAP has no rows on `sparse2`/`4`/`8` (0 registered). Per-frame scaling hides any scale drift between frames; the
Sim(3) table does not.

### 10.4 Gauge-free and scale-free

| set | method | cameras registered | RPE rotation consecutive / all pairs (°) | multi-view depth consistency (agreeing within 10 %; median relative difference; samples) | reprojection median |
|---|---|---|---|---|---|
| sparse2 | DA3-BASE | 2/2 | **16.80 / 16.80** | **17.4 %; 0.678; 2,569** | none (no tracks) |
| sparse4 | DA3-BASE | 4/4 | 4.13 / 4.04 | 74.4 %; 0.033; 27,859 | none |
| sparse8 | DA3-BASE | 8/8 | 3.22 / 3.19 | 74.6 %; 0.033; 143,785 | none |
| sparse16 | DA3-BASE | 16/16 | 3.17 / 3.19 | 73.5 %; 0.031; 578,896 | none |
| sparse16 | COLMAP run 2 | 7/16 | 2.31 / 2.52 | not available (fewer than two posed frames carry a depth map) | 0.634 px |

On two views DA3 returns a camera for both and a dense depth for both, but the relative rotation is 16.8° off and the
two depth maps agree on only 17 % of shared pixels: a two-view DA3 estimate is not usable geometry, even though its
single-frame depth (§10.3, 0.046) looks good. From four views on, rotation error falls to 3–4° and cross-view
agreement to about three quarters of pixels within 10 %.

### 10.5 Absolute scale

Not applicable for any run: both DA3-BASE and the incremental mapper claim relative scale, and the harness refuses a
metric ATE for a relative-scale method. No number on this page is a physical dimension.

### 10.6 Focal length (EVALUATION-ONLY comparison with the published freiburg1 calibration, fx 517.3, fy 516.5)

The published calibration was never an input. DA3 estimates intrinsics per view; the mapper refines one shared focal
from an assumed start.

| set | method | frames | fx median (min–max) | fy median (min–max) | median relative error fx / fy | worst per-frame relative error |
|---|---|---|---|---|---|---|
| sparse2 | DA3-BASE | 2 | 540.1 (526.5–553.7) | 544.2 (529.9–558.5) | +4.4 % / +5.4 % | 8.1 % |
| sparse4 | DA3-BASE | 4 | 527.5 (519.5–548.2) | 528.2 (522.3–557.2) | +2.0 % / +2.3 % | 7.9 % |
| sparse8 | DA3-BASE | 8 | 538.3 (529.8–555.0) | 539.6 (532.8–563.2) | +4.1 % / +4.5 % | 9.0 % |
| sparse16 | DA3-BASE | 16 | 544.6 (538.1–587.0) | 545.2 (537.8–594.8) | +5.3 % / +5.6 % | 15.2 % |
| sparse16 | COLMAP run 2 | 7 | 496.8 (477.8–525.9) | same (fx = fy) | −4.0 % / −3.8 % | 7.6 % |

DA3 overestimates focal by 2–6 % at the median on every set, with per-frame spread that grows with the set (one
`sparse16` frame at +15 %); it does not model freiburg1's lens distortion.

### 10.7 Confidence: model output, with its calibration check

DA3's confidence is reported **only as a model output, not a calibrated probability and not accuracy.** The check
below is an EVALUATION of that output: how its per-pixel confidence ranks against the depth error measured on TUM depth
(after Sim(3) alignment; on `sparse2`, which has no Sim(3), after per-frame median scaling).

| set | samples | Spearman (confidence vs AbsRel error) | AbsRel by confidence quartile, lowest → highest |
|---|---|---|---|
| sparse2 | 60,911 | −0.181 | 0.071 / 0.036 / 0.042 / 0.038 |
| sparse4 | 176,343 | −0.370 | 0.135 / 0.042 / 0.036 / 0.030 |
| sparse8 | 351,913 | −0.427 | 0.102 / 0.036 / 0.032 / 0.020 |
| sparse16 | 752,064 | −0.330 | 0.087 / 0.026 / 0.027 / 0.020 |

Higher confidence went with lower error on every set, weakly. Most of the signal is the lowest quartile, which holds
the large errors; across the upper three quartiles confidence barely ranks error. On `sparse2` it does not rank it.

### 10.8 Held-out frames, and what was not done

- No held-out evaluation for DA3 (§4): it cannot localize a frame it did not see.
- No repeat run, so GPU determinism is not measured (§1).
- No published-calibration arm (`B`) for DA3 (§2): refused by design.
- No depth map was opened as a picture for this section: every depth number is measured against TUM depth, and the
  two-view inconsistency is a measurement, not a visual verdict.
- No Gaussian training on TUM ran; the only training was the 200-step synthetic activation smoke
  ([GPU_JOB §8b](FORENSICS_RECONSTRUCTION_GPU_JOB.md#8b-activation-record-2026-12-11)).
