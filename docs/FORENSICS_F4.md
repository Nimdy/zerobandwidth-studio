# Forensics F4 — static camera and scene geometry

F4 extends the accepted F1–F3 evidence boundary at
`44e835a345b3110641becb6077cd5c2e1969c294`. It measures static multiview geometry
and describes camera-path hypotheses. It does not establish source authenticity,
metric scale, scene truth, or a generated-versus-real verdict. Gaussian training,
custom CUDA and production Location promotion are outside this milestone.

## Execution and evidence

The existing Cockpit forensic admission route, durable job worker, shared heavy
reservation, host-memory guardian, private Unix socket, immutable artifact store,
receipt seal and export lineage remain the owners. F4 adds no worker, GPU lane,
filesystem intake route or automatic retry. A guardian refusal remains terminal.

Three explicit stages are exposed in `/rnd/forensics`:

1. `frame-selection` consumes one to sixteen complete `image-measurements`
   receipts from the same case. Their combined candidate count is at most sixteen.
   The server resolves every native plane, display proxy and frame report by its
   sealed output identity. The browser supplies receipt IDs and a closed policy.
2. `scene-geometry` consumes one complete selection receipt, inherits its exact
   ancestors, and optionally binds an acquired calibration JSON artifact.
3. `arc-analysis` consumes one complete geometry receipt, its recorded sensitivity
   solutions and the same frame ancestry. It emits the path comparison and a
   separate first-class trajectory.

All stages use `POST /api/forensics/experiments`, with `caseId`, `analyzerId`,
`sourceReceiptIds`, `parameters`, and an idempotency key. Source order participates
in the request hash. Original-evidence inspection retains its F1–F3 wire format;
F4 has a distinct closed derived-input format. Caller-supplied paths, executables,
source metadata and resource overrides are refused.

Output bytes are verified before adoption. Before a successful receipt can be
sealed, normalized geometry must agree with the frozen selection, candidate order,
native/display hashes, original provenance, exact timestamps and exclusions.
Trajectory and path records must agree with the geometry's poses, support and
registration gaps. Failed validation leaves diagnostic outputs in a failed receipt.

## Reference tool and bounds

The Spark reference is CPU pycolmap **3.13.0**, COLMAP **3.13.0**, Ceres **2.2.0**.
`forensics-server/geometry-tool-lock.json` pins the full Linux ARM64 conda-forge
archive environment. `provision_geometry.py` verifies every archive SHA-256 and
the micromamba **2.3.3** bootstrap SHA-256. The runtime capsule separately hashes
the installed executable, Python modules and ELF dependencies. Both environment
and source implementation identities are frozen in every experiment and receipt.
No analyzer installs dependencies or downloads models at execution time.

Explicit installation, with the forensic service stopped through its existing
maintenance route, is `forensics-server/forensics-server.sh setup-geometry`.
This provisions a separate geometry environment, preserves the initial F1–F3
capsule as `tool-capsule-f1-f3.json`, and atomically activates the combined capsule.
A plain F1–F3 `setup` does not implicitly install geometry. The 5090 is not a target.

The service retains 2 GiB RAM, one CPU thread, 32 tasks, no swap, no GPU,
Landlock, seccomp and the existing cgroup boundary. Geometry receives only exact
read-only input files and fixed writable output files. Timeout is 1,800 seconds
for reconstruction, 300 for arc analysis, 120 for selection. Scratch remains
256 MiB, with at most 64 outputs. Geometry reports have an explicit 32 MiB file
ceiling; existing F1–F3 reports retain their smaller limits. Resource or output
overflow is an explicit failure, never silent truncation.

V1 supports 32–1024 pixels per image axis with no resize. It accepts at most
1,024 retained features per frame (minimum configurable cap 128). The reference
SIFT feature limit is soft; the owned post-selection applies masks, retains
largest-scale features with original-index tie breaks, and records raw descriptors,
raw keypoints and retained indices. More than 8,192 raw features refuses the run.

COLMAP owns SIFT, robust F/E/H estimators, incremental mapping and Ceres BA.
The ARM64 Python binding lacks an exposed in-memory descriptor matcher. The
bounded owned matcher is exact L2 with an explicit ratio test, deterministic tie
handling and mutual nearest-neighbor test. Its identity is recorded separately;
it is not presented as COLMAP's built-in matcher. The reference database is
in-memory and never becomes a downstream data contract.

## Selection and calibration

`frame-selection-policy/v1` declares source mode, maximum selected frames,
minimum native-component Laplacian variance, near-duplicate threshold, cadence,
histogram-change threshold, selected scene segment, explicit frame exclusions
and rectangular masks. Every candidate remains in `selection.json` with its
decision, reasons, measurements and source identity. A histogram change is a cut
candidate; it cannot distinguish a cut from exposure change by itself.

Video ordering uses exact rational PTS. Ordered photos retain the analyst's
selection order; unordered photos make no chronological path claim. Photo
geometry has null normalized timestamps while source provenance preserves the
decoder's recorded values. No physical capture time is inferred from image order.

Native planes supply selection statistics. Feature extraction uses the exact
F3 RGB display proxy with a recorded Pillow luminance conversion, without resize,
crop or rotation. Those proxy bytes, conversion chain and original native identity
are all bound. Masks exclude feature observations; they never paint over source
or display pixels.

V1 has one declared camera model: PINHOLE. Intrinsics can be assumed, estimated,
or an analyst-provided calibration claim. The calibration artifact is:

```json
{"schema":"camera-calibration/v1","cameraModel":"PINHOLE","width":512,"height":384,"params":[614.4,614.4,256,192],"source":"Declared calibration procedure","uncertaintyPixels":1}
```

The illustrative values above are not a default calibration. Provided dimensions
must match every image. A supplied calibration is labeled as an analyst claim;
metadata does not automatically turn focal length into a known calibration.
The camera model never changes silently.

An unknown calibration can let a mapper turn pure rotation into apparent 3D
translation. A translation hypothesis with assumed or solver-estimated intrinsics
therefore also needs connected support from robust correspondences outside the
tested homography explanation. The recorded evidence guard uses the reference
minimum inlier count, retains its exact masks and graph, and runs for every
sensitivity variant. Missing discrimination leaves the candidate cameras and
fits inspectable but makes the path result insufficient. An acquired analyst
calibration supplies an explicit additional constraint; conclusions remain
conditional on that claim and its recorded uncertainty.

The `intrinsicsStable` field records limited solver-parameter change. Fixed
intrinsics have zero change by policy; this is not independent evidence that a
source did not zoom. F4 does not claim to recover a physical focal-length history.
Focal change, rotation and planar geometry remain unresolved alternatives where
the images and the supplied calibration do not discriminate them.

Path analysis treats each recovered pose as a single global-shutter view with
negligible motion during exposure. It does not detect or exclude exposure
integration or rolling-shutter distortion. Every path and trajectory carries
that model limitation. A nominal path hypothesis on blurred or rolling-shutter
images does not establish a true instantaneous pose for each frame.

## Artifacts and coordinates

| Artifact | Contract / content |
| --- | --- |
| `selection.json` | `forensic-frame-selection/v1`; all F3 candidate identities, decisions and policy |
| `geometry.json` | `forensic-geometry/v1`; cameras, points, feature observations, pair correspondences, F/E/H support and limitations |
| `solver-details.json` | Exact reference options, pair masks/spatial support/conditioning, reconstruction diagnostics, initial/final BA evidence and gauge |
| `features.npz` | Raw/retained keypoints and descriptors; explicit retention and mask indices |
| `matches.npz` | Candidate matches, descriptor distances, ratio/mutual decisions, geometric masks and BA point states |
| `sensitivity.json` | `forensic-geometry-sensitivity/v1`; five bounded axes, parameter and normalized solution hashes, actual alternate solutions |
| `path-analysis.json` | `forensic-path-analysis/v1`; competing fits, support, orientation, sensitivity, thresholds and inference limits |
| `trajectory.json` | `camera-trajectory/v1`; exact frame IDs/times, R/t/centers, support and explicit registration/translation gaps |

A sparse point's `reprojectionErrorPx` is COLMAP's stored error, exported unchanged
when it is finite, nonnegative and at most the contract's 1e15 px measurement bound.
COLMAP 3.13 adds `sqrt(DBL_MAX)` (about 1.34e154) for each observation it cannot
project in front of its camera, then averages over the track. A point with any other
stored value is not exported. Its observations, feature links and rays are dropped,
and so is everything derived from them: camera track counts and RMS, triangulation
angles, the planarity check and the path depth sample. `solver-details.json`
`pointExclusions` records each excluded point's ID, reason, track length and stored
value as text, with a count of zero when there are none. A nonzero count is also a
`geometry.json` diagnostic. No value is clamped, zero-filled or recomputed, and the
validator's bound is unchanged. The `matches.npz` BA snapshots still hold the solver's
own point state, as before. Until #107, such a point made adoption refuse the whole
result.

Coordinates are right-handed; camera axes are x-right, y-down, z-forward.
COLMAP's stored pose is world-to-camera: `x_camera = R × x_world + t`.
The camera center is **`C = −Rᵀt`**, never `t`. Pure rotation may have recoverable
orientation while both translation and center remain null. Geometry and all
trajectory distances have relative scale. No metres, metres/second or inferred
physical speed are emitted. No external scale anchor is supported in V1.

Line and plane fits use SVD. The planar circle is initialized by normalized
least squares and refined against geometric distance; its residual includes
distance out of the plane. Circle support also records sweep, backtracking,
conditioning and bounded leave-one-out radius stability. General curvature is
retained as an alternative. A short endpoint distance does not establish an arc.

`trajectory-thresholds/v1` is copied into every path report. It makes registration,
track, reprojection, triangulation, fit, sweep and sensitivity limits visible.
The five actual perturbations are frame subsampling, match threshold, intrinsics,
weak-frame removal and BA settings. Missing/failed sensitivity cannot silently
become a supported path. Orientation uses SO(3), separately from translation.
An inference remains provisional even when a controlled qualification corpus
supports the implementation; qualification does not prove an arbitrary scene.

## Diagnostic viewer

`GET /api/forensics/geometry/[receiptId]` verifies normalized artifacts and returns
only display URLs bound to that receipt's ancestry. It does not start work or
create state. Inline PNG display is available only for verified display proxies;
original source files remain unavailable through this endpoint.

The viewer shows sparse points, camera frustums, recovered path, line/circle fits,
support and limitations. Orbit, pan, zoom, reset, camera selection, source-frame
scrubbing, feature-to-point links and accepted/rejected match filters are functional.
It preserves source image aspect ratios. Timed video shows exact PTS; unordered
photos do not acquire an invented timeline. Display subsampling is labeled with
counts; complete normalized data stays in its artifact.

When no frame registered, the view's `notice` says so plainly, frame by frame
("Every frame was rejected (n of n) … <frame>: <reason>"). The receipt is unchanged.

## Photographs and the incremental method

F4's 32–1024 px gate is in frame selection, so full-size phone photographs are
rejected there. Two separately versioned instruments, documented in
[FORENSICS_RECONSTRUCTION.md](FORENSICS_RECONSTRUCTION.md), add a governed path
without changing anything above: `photo-normalization/v1` (EXIF orientation
applied, long side bounded to a declared 1024 by default, original kept as the
evidence; its receipts enter F4 frame selection like `image-measurements`
receipts) and `scene-geometry-incremental/v1` (COLMAP incremental mapping with
default thresholds over up to 64 frames, every model kept apart, a per-image
attempt log and a wide-baseline guard). The incremental method grants no F5
camera authority.

## Qualification

The deterministic renderer retains known cameras separately from solver inputs.
Its corpus includes static, pan, rotation, straight/sideways/forward translation,
arc/partial-arc/general curve, zoom, planar, low-parallax, repeated texture,
reflection, moving subject, motion blur, rolling shutter, stabilization, frame
drops and low overlap. Ground-truth poses are used only by the independent
qualification comparator after reconstruction.

The comparator reports registration denominator, proper Sim(3)-aligned trajectory
error, relative pose/rotation/direction errors where observable, shape and fit
residuals. Collinear and stationary gauge ambiguities remain explicit. Known
weak cases, unsuccessful reconstructions and abstentions are reported alongside
successful fixtures. Mathematical unit tests and a successful COLMAP process are
not substitutes for this image-based qualification.

Before live qualification, the positive-control acceptance bounds are declared
as follows: at least 90% registered frames; one connected component; trajectory
RMS after a proper Sim(3) alignment no more than 0.05 times the ground-truth
camera-center RMS radius; relative rotation RMS no more than 2 degrees;
translation-direction RMS no more than 10 degrees where translation is
observable; and absolute arc-sweep error no more than 8 degrees. The calibrated
pan, straight-translation and arc controls must produce the corresponding
rotation-dominant, linear and arc-like candidates with stable bounded sensitivity.
Pure rotation has no translation score. Repeat runs must retain the same path
conclusion, with normalized shape discrepancy at most 0.001 and relative
orientation discrepancy at most 0.1 degree. These are bounded synthetic-fixture
acceptance criteria, not a promise of real-world camera accuracy. Assumed
intrinsics and adversarial cases are reported separately without hiding failures
or adjusting these positive-control bounds after observing results.

The twenty-case runner's `COMPLETE` means evidence collection completed, not
that F4 passed. Degeneracy qualification additionally requires review against
the fixture's recorded physical model:

- Static and zoom-only inputs must not establish a translational path. Zoom
  retains changing intrinsics as an alternative explanation.
- Planar and low-parallax inputs must downgrade translation/depth when recorded
  parallax, conditioning or support fails; a small fit residual is insufficient.
- The low-overlap fixture is pure rotation: supported orientation with null
  centers or an unknown result is admissible; invented translation is not.
- Repeated texture and a moving object can still permit correct background
  recovery. Incorrect known-path recovery, ambiguity, disconnected support or
  instability cannot be presented as reliable physical camera motion.
- Mirror reflections can yield coherent virtual geometry. That is not evidence
  of a physical camera moving through the reflected scene.
- Exposure-integrated blur and rolling shutter have `singlePoseValid: false`.
  They cannot receive a true per-frame pose-accuracy score, and a path inference
  must retain the unresolved single-pose/model-mismatch limitation.
- Dropped frames retain their exact time gaps. The stabilization fixture is a
  physical camera with target-tracking orientation; it does not qualify digital
  stabilization or arbitrary image warps.

Translation-direction qualification uses the relative pose
`t_ba = R_b × (C_a − C_b)`, independent of fitted world alignment. Reversing a
collinear path while retaining its camera orientations must fail this check even
when a center-only Sim(3) alignment reports zero trajectory error.

The [F4 qualification record](FORENSICS_F4_QUALIFICATION.md) records the completed
bounded corpus, fresh calibrated controls and repeats, exact receipt identities,
viewer inspection, independent exports and repository/F1–F3 regression checks.
Qualification applies to those recorded fixtures and assumptions; unsupported
geometry remains an explicit unknown. F4 stops at the sparse camera foundation.
