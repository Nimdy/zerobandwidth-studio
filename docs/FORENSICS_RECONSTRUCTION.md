# Forensics — photographic reconstruction (photo normalization and incremental geometry)

Issue #18, owner directive 2026-12-10. This page covers two separately versioned instruments that let the Forensics
Lab reconstruct a scene from ordinary photographs: **`photo-normalization/v1`** (F3 lane) and
**`scene-geometry-incremental/v1`** (beside F4). F4 itself ([FORENSICS_F4.md](FORENSICS_F4.md)) is unchanged: same
identities, thresholds, bounds and receipts.

**Standing.** This is a development capability measured on a synthetic fixture. It is not a qualification on real
photographs and it carries no courtroom or authenticity claim. No camera from the incremental method is accepted by
F5 (see "F5 boundary" below). The physical capture plan that would measure it on a real scene is
[FORENSICS_LEGO_L0_PROTOCOL_R2.md](FORENSICS_LEGO_L0_PROTOCOL_R2.md).

**Evidence retention (2026-12-12).** The programme's compact record (private), written before the DGX factory reset:
`docs/evidence/records/2026-12-12/forensics-photo-reconstruction.md`. The Spark evidence roots it covers (splats,
renders, montages, screenshots, logs) are not backed up in full; once removed, the figures in these pages are as
recorded and cannot be re-verified from those artifacts. The case data in `data/forensics/` is backed up with the
live tree.

## Why

F4 accepts 32–1024 pixels per axis without resizing, and that gate is in **frame selection**
(`frame_selection.py`: "unsupported dimensions"), so a phone photograph (about 4000 px wide) is rejected there and
every frame of a photo set can be rejected. F4 also takes at most 16 frames and registers with relaxed initial
thresholds. The two instruments below add a governed path for photographs without changing F4.

## 1. `photo-normalization/v1`

One acquired still in, one declared derivative out. Analyzer id `photo-normalization`, policy
`photo-normalization-policy/v1`, record schema `forensic-photo-normalization/v1`
(`forensics-server/photo_normalization.py`, TypeScript `lib/forensics/photo-normalization-types.ts`).

| Step | What happens |
|---|---|
| Admission | The verified bytes decide, never the filename or MIME type. JPEG and PNG are admitted. HEIC/HEIF (any HEIF/AVIF brand, major or compatible) is refused (415 `photo-format-heic`) with the instruction to capture or export the photograph as JPEG: the pinned FFmpeg 6.1.1 cannot assemble HEIF grid images, so its decode would not be the photograph. Anything else is refused (415 `photo-format`). Byte bound 128 MiB, pixel bound 50,331,648 (an 8192×6144 still). |
| Identity | The original's SHA-256 is checked against the acquired identity before decoding (`photo-source-identity`) and again after every output exists (`photo-source-changed`). The original is never modified or replaced as evidence. |
| Metadata | The pinned exiftool (`-json -G1 -n`) reads IFD0 Orientation and FocalLengthIn35mmFormat. A missing value is recorded as unknown; nothing is invented. |
| Decode | Pinned FFmpeg with `-noautorotate`, single-threaded, `-max_pixels` at the bound. |
| Orientation | The declared EXIF orientation is applied with an exact transpose/flip chain (1 none, 2 hflip, 3 hflip+vflip, 4 vflip, 5 transpose=0, 6 transpose=1, 7 transpose=3, 8 transpose=2). The record carries the 3×3 camera-axes matrix from stored to derivative pixel coordinates and whether it mirrors. |
| Resize | Area resampling (`area+accurate_rnd+full_chroma_int`) so the long side is at most the declared bound; never upscaled, never cropped. Default **1024** (F4 frame selection's limit), declared range 32–**2048**. The larger bound exists for the incremental method; it is not claimed to be better. |
| Outputs | `normalized.png` (display-proxy), `normalized-rgb24.raw` (role `other`: a declared derivative, not a native decode), `normalization.json` (analysis report). |

**Record.** Source evidence id, SHA-256 and byte length; the before/after unchanged check; the exiftool and FFmpeg
identities; ordered operations (decode, exif-orientation, resample, pixel-format, encode, png-decode) with their
parameters and input/output dimensions; source, oriented and output dimensions; the exact rational scale; the
output hashes; a frame record in the same shape as an F3 `image-measurements` frame (its `conversionPath` names every
transform, beginning "derived: photo-normalization/v1, not a native decode"); the intrinsics prior; claim labels
(observed, estimated, unknown, hypothetical); limitations.

**Intrinsics prior.** When FocalLengthIn35mmFormat is declared, the prior is
`f = FocalLengthIn35mmFormat × hypot(W, H) / hypot(36, 24)` in stored pixels with a centred principal point, then
reoriented (fx/fy and the principal point swap for orientations 5–8) and scaled to the output. It is labelled
**"declared metadata prior, not a calibration"** and recorded as a hypothesis with its assumptions; digital zoom,
crop, stabilisation and distortion can make it wrong. Without the tag the prior is `unknown` with a reason.

**Adoption check.** Cockpit refuses to seal a result unless the record closes the hash chain: the named original
equals the acquired evidence, the unchanged check holds, the recorded PNG and planes equal the adopted outputs, the
encode and PNG-decode operations chain them, the policy equals the frozen one, and the prior is either labelled or
unknown (`lib/forensics/photo-normalization-read-server.ts`).

**Use downstream.** F4 frame selection accepts photo-normalization receipts exactly as it accepts
`image-measurements` receipts (one frame, id `<receipt>:0`); the F4 method itself is unchanged. The incremental method
accepts them directly.

## 2. `scene-geometry-incremental/v1`

Analyzer id `scene-geometry-incremental`, policy `incremental-geometry-policy/v1`, thresholds
`colmap-3.13-default/v1`, record schema `forensic-geometry-incremental/v1`
(`forensics-server/geometry_incremental.py`, `incremental_adapter.py`, `incremental_policy.py`; TypeScript
`lib/forensics/incremental-geometry-types.ts`). The child runs in the existing pinned geometry environment (CPU
pycolmap 3.13.0) under a tool recipe derived from F4's (`derive_tool`); the runtime refuses a capsule whose recipe
differs.

**Sources.** Up to **64** frames from sealed `photo-normalization` receipts and/or sealed `frame-selection` receipts
(their selected frames, with masks). Only the display PNGs and normalization records are scoped into the run. A frame
reached twice is refused. Fewer than two frames is refused at admission; fewer than two *usable* frames (for example,
every frame larger than the declared `maxImageSize`) is refused by the service with `geometry-no-usable-frames` and
each frame's reason. No zero-frame run can look like a success.

**Input bound.** The service's stage bound for this method is `incremental_policy.MAX_INPUTS` = 193: the largest
closure Cockpit builds (a display PNG and a normalization record per frame, one selection report per source receipt,
one calibration), so 64 photographs (128 inputs) fit. F4's stages keep `protocol.STAGE_MAX_INPUTS` = 64. Cockpit holds
both values (`INCREMENTAL_MAX_INPUTS`, `GEOMETRY_STAGE_MAX_INPUTS`), pinned to the Python ones by
`tests/forensics-geometry-input-bound.test.mjs`, and refuses above them at admission (`geometry-input-bound`), as it
refuses an execute request over the protocol's 256 KiB (`service-request-bound`). Until 2026-12-11 the incremental
method shared F4's 64, so the app could submit only 32 photographs and the service refused the rest (TUM stop,
[GPU proposal §11](FORENSICS_RECONSTRUCTION_GPU_PROPOSAL_TUM.md#11-execution-record-2026-12-11)).

**Method.** COLMAP's own incremental pipeline (`IncrementalPipeline::Run`/`Reconstruct`/`ReconstructSubModel` replicated
step for step with pycolmap's mapper primitives so each attempt is logged): initial-pair search, next-image
registration, triangulation, local bundle adjustment, retriangulation, track completion and merging, global refinement,
multiple models. Thresholds are COLMAP 3.13's defaults (`init_min_num_inliers` 100, `init_max_error` 4,
`init_min_tri_angle` 16°, `abs_pose_max_error` 12, `abs_pose_min_num_inliers` 30, `min_model_size` 10, two-view
inliers ≥ 15).

**Initialization relaxation (COLMAP's own, and no more).** COLMAP 3.13.0 `IncrementalPipeline::Run`
(`src/colmap/controllers/incremental_pipeline.cc` at tag 3.13.0, commit 0b31f98; `kNumInitRelaxations = 2`) runs one
pass at the declared thresholds and then, unless every image is already registered, two rounds that each halve
`init_min_num_inliers` (integer division) and reconstruct again, then halve `init_min_tri_angle` and reconstruct
again: 100/16° → 50/16° → 50/8° → 25/8° → 25/4°. The gate is "not every image registered", not "no model formed".
Models from every pass count against COLMAP's `min_model_size` and `max_num_models` rules as in COLMAP's
reconstruction manager. The method replicates exactly this and nothing beyond it. Every model records the thresholds
that initialized it (`initialization`: `relaxationStep` 0–4, `relaxed`, `initMinNumInliers`,
`initMinTriAngleDegrees`), `thresholds.initRelaxation` lists each pass that ran, a diagnostic names every kept model
started under relaxed thresholds, and the workbench prints the thresholds on every model line. The declared thresholds
in `thresholds.mapper` are unchanged. A test checks that the replication registers the same frames as
`pycolmap.incremental_mapping` (COLMAP's C++ `Run`) on a fixture where only the first relaxed pass forms a model.

**Pair evidence.** Two-view geometry runs with `compute_relative_pose` on (as F4 does), so every pair record carries
COLMAP's median triangulation angle (`triangulationAngleDegrees`); without it the angle stayed at COLMAP's −1 sentinel
and was recorded as null. The mapper re-estimates its initial pair from the inlier correspondences, so the stored
relative pose does not steer registration.

**Matching.** Exhaustive over every pair (at most 2,016 for 64 frames) with F4's owned exact L2 ratio + mutual
matcher. Justification (also in `solver-details.json`): exhaustive matching is affordable at this bound, needs no
vocabulary-tree download, and keeps every pair decision reproducible; sequential or spatial matchers assume an order
or position prior a photo set does not have.

**Models are kept apart.** Every model COLMAP reconstructs is recorded, with its status (`kept` or
`discarded-by-colmap-min-model-size`), initial pair, registered frames, points, reprojection RMS, median
triangulation angle, focal drift, cameras and its own gauge. The largest kept model is the primary. Nothing is merged
or aligned across models (`merge.attempted` is always false; the reader refuses a record that says otherwise).

**Per-frame outcome.** `registered-primary`, `registered-other-model` (with the model index and "a separate component
with its own gauge"), `not-registered` (with the last attempt's reason, or "never offered"), or `rejected` (with the
usability reasons). The attempt log records every initial-pair and next-image attempt with its outcome, inlier count
and reason.

**Wide-baseline guard** (`wide-baseline-link-guard/v1`, the r_131 failure mode). A registered frame is flagged when no
other registered frame in its model shares at least `guardMinSharedPoints` (default 30) 3D points with it while viewing
within `guardMaxViewAngleDegrees` (default 60°) of it. Flags are reported per camera with the strongest link; they
never delete or move a camera.

**Intrinsics modes**, each recorded as a labelled claim on every camera:

| Mode | Claim |
|---|---|
| `estimated` (default) | COLMAP's default: `focalLengthFactor` (1.2) × the larger image side, centred principal point, no prior flag, one focal length (fx = fy) refined by bundle adjustment and by absolute-pose refinement; "estimated by bundle adjustment from an assumed start, not a calibration". |
| `assumed` | The same start, held fixed; "assumed focal length, not a calibration"; not refined. |
| `metadata-prior` | The normalization record's prior, "declared metadata prior, not a calibration"; held fixed; frames whose record has no prior are rejected with a reason; every frame must come from a normalization record. |
| `analyst-calibration` | An acquired `camera-calibration/v1` evidence item; "analyst calibration claim, not independently verified"; held fixed; dimensions must match. |

Why `estimated` is the default: COLMAP's defaults are `ImageReaderOptions.default_focal_length_factor = 1.2` with
`has_prior_focal_length` false when there is no EXIF focal length (`src/colmap/controllers/image_reader.cc`), and
`IncrementalPipelineOptions.ba_refine_focal_length = true`, which `IncrementalPipelineOptions::Mapper()` also copies to
`abs_pose_refine_focal_length` (`incremental_pipeline.cc`); pycolmap 3.13.0 on the Spark reports the same values.
COLMAP's default camera is `SIMPLE_RADIAL`, which has one focal length. The method solves the `estimated` mode with
`SIMPLE_PINHOLE` (one focal length, no distortion term) and records it in PINHOLE form with fx = fy. Refining PINHOLE's
separate fx and fy was measured to be degenerate on `textured-object-ring/v1` (24 views): fx and fy parted to about
480 and 1,625 px and 3 frames registered, against 24 frames at 761–780 px (true 768) with one focal length. COLMAP's
radial term is not estimated (open problem below).

**Identity.** The two fidelity changes of 2026-12-10 (the `estimated` default and COLMAP's built-in initialization
relaxation) kept the method id `scene-geometry-incremental/v1`, the policy id and the thresholds id
`colmap-3.13-default/v1` (the threshold values did not change). The method had never been deployed or receipted, so no
evidence exists under v1 that these changes could reinterpret.

**Output** (`incremental-geometry.json`, 32 MiB bound): schema, method, policy, coordinate system (right-handed,
x-right y-down z-forward, **world-to-camera** `R`, `t`, centre `-Rᵀt`, relative scale), thresholds, intrinsics,
frames, match graph (components at ≥ 15 inliers), models (cameras, points with their frame ids, point exclusions,
gauge), primary model index, merge, attempts, guard, summary, execution and determinism statement, and `primaryView`:
the primary model as a `forensic-geometry/v1` artifact so the existing viewer draws it (labelled by method in the
workbench; at most 50,000 longest-track points and 150,000 features, the full model stays in the record).
`solver-details.json` holds every option dictionary, the pair records and timing; `matches.npz` the retained keypoints
and per-pair accepted and inlier index pairs.

**Budget.** Declared through the analyzer registry and enforced by the existing sandbox: 4 threads (CPU affinity),
2 GiB RAM, 256 MiB scratch, 1,800 s wall and 1,800 CPU-seconds (RLIMIT_CPU counts all threads), no GPU. Feature
extraction uses the 4 threads; descriptor matching uses up to 4 workers (2 at more than 2,048 features); the
**mapper runs single-threaded** because multi-threaded Ceres mapping changed the number of models between repeat runs
on the two-clusters fixture, while one mapper thread was byte-identical.

**Workbench.** Forensics → Camera geometry → "Incremental reconstruction · up to 64 photographs". The diagnostic view
shows the method, one plain line (frames in the largest model, further models kept apart, guard flags), every model,
the intrinsics mode, and every frame outside the primary model with its reason. "Open in the 3D scene workspace"
opens the receipt at `/rnd/forensics/scene/case/[caseId]/[receiptId]`.

**3D scene workspace.** Both F4 and incremental receipts open in the scene workspace
([FORENSICS_BROWSER_WORKSPACE.md](FORENSICS_BROWSER_WORKSPACE.md), "Scene sources"): photographs on their recovered
cameras, the sparse points, each model a separate switch, outside photographs with reasons, guard flags, "Look
through" with the photograph overlaid, and saved views (`forensic-scene-view/v1`, stored in the case's audit log
through `POST /api/forensics/cases/[id]/reconstructions/[receiptId]/views`). Points seen in fewer than 3 photographs
are drawn as inferred / weakly supported. No splat is trained; a registered PLY would bind through the existing
verified asset reader. Film does not read saved views yet (TODO).

## Zero-registration notice (F4 and incremental)

A geometry view in which no frame registered carries a plain notice, frame by frame: "Every frame was rejected (n of
n); no camera was recovered. <frame>: <reason> | …" (or "No frame was registered" when frames were attempted). F4's
receipts are unchanged; the notice is computed from the sealed view by `GET /api/forensics/geometry/[id]`
(`notice`) and again in the workbench.

## Measurements (synthetic fixture, DGX Spark, 2026-12-10)

Fixture `textured-object-ring/v1` (`forensics-server/tests/generate_incremental_fixture.py`): five textured boxes on a
tiled ground, 640×480, true focal 768 px (so `assumed` at factor 1.2 is exact here), cameras on a ring.

| Run | Registered | Centre RMS (normalized) | Relative rotation RMS | Max abs rotation |
|---|---|---|---|---|
| F4, 16 views at 22.5° | 7 / 16 | 0.00397 | 0.238° | 0.95° |
| Incremental, `estimated` (default), 24 views at 15° | 24 / 24, one model, 1,044 points, ≈ 3.7 s, focal drift 1.5 % | 0.00663 | 0.176° | 0.339° |
| Incremental, `assumed` (exact here), 24 views at 15°, before the fidelity changes | 24 / 24, one model, 1,051 points, ≈ 4.5 s | 0.00276 | 0.159° | 0.295° |
| Incremental, `estimated`, the same 16 views at 22.5° | 2 in the primary model; all five relaxation passes ran; 39 later models (2–7 frames) discarded by `min_model_size`; 15 of 16 frames registered in some model | — | — | — |

The `assumed` row has an unfair advantage on this fixture: its fixed focal length is the true one. The last row
matters: at 22.5° spacing COLMAP's default thresholds register fewer views than F4's relaxed ones, and COLMAP's own
relaxation does not change that here because the later models fall under `min_model_size` (10). The new method needs
denser capture, which is why the R2 protocol asks for 5–10° steps. With 192 features per view (no pair reaches 100
inliers) the first relaxed pass (50 inliers, 16°) forms the only kept model, exactly as COLMAP's own `Run` does.

Other measured behaviour: two separated object clusters (24 views) give two kept 12-frame models, never merged (F4 on
16 views reports `disconnected-match-graph` with 8 registered); repeat runs are identical with one mapper thread; the
guard flags exactly the two planted wide-baseline registrations (the strongest link of one is about 154° away).

Worst-case budget under the declared limits (`prlimit --as=2 GiB`, 4 CPUs): 24×640×480, 2,048 features: 9.0 s,
137 MB; 32×1600×1200 at maxImageSize 2048, 4,096 features: 117 s, 271 MB; **64×1600×1200 at 2048, 4,096 features:
443 s wall, 490 CPU-s, 502 MB** (matching 365 s). All within 1,800 s and 2 GiB.

## F5 boundary

No incremental camera is F5 camera authority. `spatial-dataset` still accepts only F4 `scene-geometry` receipts
(`lib/forensics/spatial-inputs.ts`); the incremental record repeats this in its limitations.
**TODO (owner decision):** whether, and under which qualification, an incremental solution may ever freeze an F5
dataset. Nothing in this page pre-approves it.

## Open problems

- Real photographs are unmeasured; the R2 protocol is the plan.
- Decoding a 48 MP JPEG within the 2 GiB sandbox is not yet measured on a real file.
- Lens distortion is not modelled (PINHOLE only). COLMAP's default `SIMPLE_RADIAL` camera also refines one radial
  term (`ba_refine_extra_params`); this method does not, which is its remaining difference from COLMAP's default
  intrinsics. The `metadata-prior` mode holds its focal length fixed, while COLMAP refines an EXIF prior too.
- HEIC is refused, not decoded; a decoder that assembles HEIF grids would be a separate, versioned change.
- Saved scene views are not yet Film location references (TODO; no Film code reads them).

## Learned methods considered

**MapAnything (reviewed 2026-12-10; dropped by the owner the same day, no head rewrite).**

- Code `facebookresearch/map-anything` at commit 3d10cf7a (Apache-2.0); weights `facebook/map-anything-apache` at
  revision 00f9c245bbcb60522d1ed7f9e9d88462c6e3f38a (licence tag apache-2.0, 4,914,062,480 bytes); `uniception` 0.1.7.
- Finding: the Apache model's `dpt+pose` head imports `uniception.models.prediction_heads.dpt`, which imports
  `uniception/models/libs/croco/dpt_block.py`. That file's header reads "Copyright (C) 2022-present Naver Corporation.
  All rights reserved. Licensed under CC BY-NC-SA 4.0 (non-commercial use only)." Verified on 2026-12-10 against
  `castacks/UniCeption`.
- Decision: dropped by the owner; the depth head is not rewritten.
- Next candidate: Depth Anything 3 BASE (below).

**Depth Anything 3 BASE (prepared 2026-12-10; four TUM runs approved 2026-12-11, not yet run on a photograph).**

- Code `ByteDance-Seed/depth-anything-3` at commit 3d835ec1 (Apache-2.0); weights `depth-anything/DA3-BASE` at
  revision f4a6c9b3 (Apache-2.0). The provider imports the network directly, not through `depth_anything_3.api`, whose
  imports reach `evo` and `plyfile` (both GPL-3.0). An import guard refuses those modules and any DA3 module outside
  the reviewed closure, and every run's audit lists what was loaded. The guard keeps restricted code from executing.
  It does not hide or work around any licence. The traced DA3 modules are all Apache-2.0, and the third-party
  packages they import are permissively licensed.
- Output label `learned-estimate/da3-base@<revision>`: relative scale, images only, a learned estimate rather than a
  measurement, with no F5 camera authority. It runs in its own environment, separate from this method's.
- Six parameter names the checkpoint lacks are aliases of one shared, loaded LayerNorm. That LayerNorm feeds only the
  discarded ray outputs. A static trace, a CPU check on synthetic input and a regression test show that no retained
  output depends on it.
- Full record (pins, licence tables, guard, artifacts, the absent-name proof, tests, limits):
  [FORENSICS_RECONSTRUCTION_DA3.md](FORENSICS_RECONSTRUCTION_DA3.md). The bounded TUM comparison against this
  method's `scene-geometry-incremental/v1` (four passes on the 16/8/4/2 subsets) is approved and goes through the
  governed GPU job path:
  [FORENSICS_RECONSTRUCTION_DA3_GPU_PROPOSAL_TUM.md](FORENSICS_RECONSTRUCTION_DA3_GPU_PROPOSAL_TUM.md).
