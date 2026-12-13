# Retained LEGO 30K research scene

Issue: historical #194 of the earlier private engineering repository, AC5. F5 remains **EXPERIMENTAL / UNQUALIFIED**; AC5 and AC6 remain open. This feature replays a retained synthetic appearance reconstruction. It does not qualify surfaces, dimensions, defect detection or authenticity.

## Source and artifact boundary

The only registered scene is `lego-30k`, checkpoint SHA-256
`ab2111eb526715f773ef5b4927c3a34751e86eb2520a083b0a1544b82d5a9e30`,
67,567,109 bytes, step 30,000, 286,285 Gaussians, full SH3. The fixed external archive is
`~/.local/share/zerobandwidth/forensics-f5-reference-reconstruction-20261004` on the
Spark, under the home of the account that runs the Studio;
`FORENSICS_RESEARCH_SCENE_ARCHIVE` names it elsewhere (`lib/forensics/archive-paths.ts`).
No media or checkpoint is copied into Git.

`lib/forensics/research-scenes/lego-30k.json` binds all 400 original images,
the three camera JSON files, configuration, evaluation/report, five historical
producer files and all 72 retained diagnostic PNGs. Camera membership is
100 TRAIN / 100 VALIDATION / 200 TEST. Historical aggregate measurements cover
8 TRAIN / 8 VALIDATION / 200 TEST observations; only four diagnostic sets per
split were saved. Missing diagnostics remain unavailable.

The archive reader checks every registered digest before exposing scene metadata.
Individual image reads verify the opened bytes again. Filesystem links, traversal,
unexpected size and changed bytes are refused. This local research binding is
separate from case evidence and never fabricates an old application receipt.
Per-file producer identities are retained because repository HEAD alone did not
describe the original producer's then-untracked files.

Source cameras use the retained producer's OpenGL camera-to-world conversion:
flip camera Y/Z, then its `invert_se3` transpose/translation operation to OpenCV
world-to-camera. K and w2c are row-major. Zero navigation preserves the supplied
w2c; resolution scales K. Navigation rotates the camera and its center around
the declared scene focus, pans along image axes and dollies without changing
calibration. Units are synthetic scene units.

Original RGBA bytes are displayed over white CSS, matching the historical
renderer background without modifying the source image. Retained predictions
stay historical artifacts. New renders are explicitly `SYNTHESIZED_VIEW`.
The other required labels remain `SYNTHETIC_SOURCE`,
`RESEARCH_RECONSTRUCTION`, `UNKNOWN` and `UNQUALIFIED`.

Depth PNGs are percentile-scaled displays of alpha-composited expected camera-z,
not measured first-hit depth. Residual PNGs are normalized per image. Alpha is
a clipped visualization. These displays are not confidence or calibrated
geometry measurements. Withheld images were excluded from training; validation
did not select the checkpoint. Existing metrics precede PNG quantization.

## Canonical execution

Rendering is **disabled by default**. Both application and canonical service
require the exact opt-in `FORENSICS_RESEARCH_SCENES=lego-30k/v1`; the service
also requires a fresh `forensic-research-scene-admission/v1` binding for its
current implementation, source files, environment, host, GPU profile and exact
checkpoint/configuration. Historical qualifications/admissions are not reused.

The browser submits a closed request containing session/request UUIDs, a
registered source-camera ID, bounded navigation and resolution. It cannot name
a checkpoint path, script, executable or Python module. One request declares
one view, with no training capability.

The application creates an existing durable `forensic-analysis` job with
resource type `research-scene-view`. The existing database uniqueness rule
atomically excludes a second active view for that session. The existing GPU
worker acquires and renews `reserveHeavyGpuForWorker` before preparation or
service execution. An idle GPU or `/api/gpu/busy` response is never ownership.

The new registered `research-scene-render` analyzer uses the canonical service
and its existing candidate/private-namespace child mechanism. Cgroup identity,
Landlock, seccomp, device restrictions and settlement checks remain in force.
No independent controller or scheduler is introduced. The child grants only
the exact checkpoint, selected camera metadata, configuration, verified source
closure and existing required runtime files. The archive is read-only.

Checkpoint loading verifies its digest, bounded ZIP structure and safe
`torch.load(weights_only=True, map_location='cpu')` result. The six exact
float32 tensor families, dimensions, finite values and configuration are
validated before transferring every coefficient to the device. It does not
reduce density, SH degree or coefficient count. Rendering calls the existing
`reference_reconstruction.gaussian_model.rasterize` at SH3 with the retained
configuration. Runtime extension compilation is refused; the existing pinned
candidate GSplat binary is required.

The existing profile remains unchanged: 16 GiB host-RAM cgroup, 8 GiB Torch
device allocation budget, 2 CPU threads, 64 tasks, 256 MiB scratch, 300 seconds
per view and at most 32 MiB per output. Request dimensions are 64–800 pixels
per axis; the browser requests 512×512. Torch allocation and guardian checks
are not described as a kernel-enforced VRAM limit.

The service returns one PNG and a hash-bound research report. The application
verifies exact output roles, bytes, dimensions, checkpoint/config/camera,
renderer and admission before publishing success. Normal F1–F4 analyzer
contracts and historical receipt validation remain separate.

Launch identity is written ahead of execute. Lost acknowledgements and worker
recovery use status reconciliation, never a second execute. Cancellation remains
pending until the canonical child settles. Known prelaunch failures release the
lease; an unaccounted external launch retains the reservation and durable job
for reconciliation. Terminal GPU work releases only after existing scope/device
settlement validation. Failures stop navigation rather than retrying or selecting
another renderer.

The viewer debounces navigation for 400 ms, permits one in-flight render and
replaces pending requests with the latest pose. It suppresses stale results.
Stopping or closing requests cancellation; a fetch abort alone is not proof
that a GPU child stopped. An unresolved job prevents a new session submission
from that viewer until read-only settlement checks establish termination.

## Controlled activation still required

This change does not deploy or enable anything. Activation requires a separately
approved source promotion/service deployment with the existing idle-ledger,
slot, source identity and rollback checks. Preserve the canonical database and
existing service cgroup; do not run this child directly or point an isolated
application at the live database.

The candidate source bundle must also include this implementation; an old
capsule pins a CUDA dispatcher that does not know the research workload. After
approved source promotion, prepare a **new inactive descriptor** using
`research_scene_cli.py --prepare-capsule --existing-capsule <verified candidate5 GSplat bootstrap capsule> --output <new private file>`.
This helper preserves native dependencies, directory/device grants, profile and
runtime fields, rebinding only current source. It refuses changed native pins,
unrelated candidate changes and an existing output. It never installs, builds,
probes, overwrites the old capsule or activates a service.
The installed source bundle must satisfy the existing ownership/link/mode
checks, including no group/world-writable candidate source files.

The native preparation check on 2026-10-25 correctly refused the archived
candidate5 bootstrap descriptor because `/etc/ld.so.cache` has changed:

| Identity | SHA-256 | Bytes |
| --- | --- | ---: |
| Archived pin | `a3bfa5e5c654d446da4c0c24c665fd9d76c5cda6691eb4cc9e652d31d73cb5d4` | 82,219 |
| Current host | `6f295967effe97ce74543033fd63b52391b1fcbab4a6f3fb208a6019768ac1c1` | 82,347 |

No new capsule was written and no pin was refreshed. Controlled activation
therefore requires reviewed runtime-capsule reconciliation first. Other pins
were not exhaustively audited after this refusal; the new descriptor must pass
the unchanged verifier before use. This is an activation preflight condition,
not permission to accept the changed cache automatically.

Once that approved descriptor is ready, select it with
`FORENSICS_SPATIAL_CAPSULE` and enable the exact version flag in the application
and canonical service environments. The existing service wrapper explicitly
passes the research flag; its cgroup identity and limits are unchanged. The canonical protocol's
`admit-research-scene` action accepts only `version:1`, the action name,
`sceneId:'lego-30k'`, the checkpoint digest above and configuration digest
`0c006f10b0b849d74120fa991b312b8dba8500a9265d05cac612aafb1b76c0f6`.
It constructs and atomically persists the source/host/environment-bound research
admission itself while no service job is active. A conflicting existing
admission is refused rather than overwritten. The action does not render or
train. `research_scene_cli.py --print-admission --capsule <canonical capsule>`
is a read-only inspection aid, not permission to install its output manually.
Use `research_scene_cli.py --admit --socket <canonical private UDS>` after the
separately approved deployment to ask the service to construct its own record.

Once controlled activation is separately authorized, validate a small declared
source/new-camera set through the normal application endpoint. No native GPU
rendering is claimed by the CPU-only source verification below.

## Review entry and acceptance

Entry: `/rnd/forensics` → Analyze → **LEGO Gaussian scene** → **Enter the 3D
workspace**, or `/rnd/forensics/scene/lego-30k` directly
(`?mode=explore|cameras|compare|hypothesis&camera=<id>`). Opening it reads the
retained archive only: no GPU job, no write, no case. With activation absent,
the governed reference operation explains that navigation is disabled, and
historical evidence stays inspectable.

The workspace (`components/rnd/forensics/scene-workspace/`, model
`lib/forensics/scene-workspace.ts`) derives everything it shows from the scene
record and has four modes:

- **Scene**: the browser Gaussian display across the window. Layers draw the
  supplied cameras' positions, frustums, frame-index path and the selected
  camera's photograph. Annotations and ground truth are listed as not recorded.
- **Cameras**: the 400 supplied cameras by split. TRAIN views contributed;
  VALIDATION and TEST views were withheld, per `heldOutExcludedFromTraining`.
  At a camera's exact pose, its photograph overlays the reconstruction pixel
  for pixel (blend or swipe); leaving the pose hides the overlay. The inspector
  shows the photograph, standing, historical measurement (or UNKNOWN), retained
  outputs and the evidence chain from photograph to report. Observation,
  finding and report read "none recorded".
- **Compare**: the one recorded state beside an unavailable second state.
  Synchronization, overlay, change and coverage controls are disabled with
  their reasons; registration uncertainty is UNKNOWN.
- **Hypothesis lab**: the five standings (observed, reconstructed, inferred,
  hypothetical, unknown), filled from the record. The hypothetical tier is
  empty and no speculative tool is enabled.

Governed GPU walkthrough, after controlled activation:

1. Inspector → Scene summary → **Governed native reference renderer**; request
   **Render navigation view**.
2. Orbit, Shift-drag to pan, scroll to dolly, adjust orientation and reset.
   Confirm actual radiance pixels change; camera frustums are an overlay only.
3. Select TRAIN `r_0`; compare the original and retained prediction.
4. Select TEST `r_0`; inspect original/prediction, residual, depth and alpha.
5. Expand camera, checkpoint, producer-file and evaluation provenance.
6. Stop navigation and confirm canonical settlement before another request.

Source implementation and CPU tests do not constitute this GPU walkthrough or
human acceptance. Never record HUMAN KEEP on behalf of the owner.

## SYN-1: image-only camera recovery (synthetic engineering track, #18)

The retained reconstruction used supplied camera poses, so it says nothing about
recovering cameras from images. SYN-1 tests that separately: 16 retained TRAIN
renders went through the ordinary F3 → frame-selection → scene-geometry
admission path as image observations, with no pose, focal length or checkpoint
supplied. The generator cameras were opened only afterwards, as an oracle for the
existing F4 qualification comparator. Synthetic renders are controlled inputs;
none of this qualifies real cameras, physical scenes or F5, and it changes
nothing in the frozen physical L0 protocol.

- **Preregistration:** `docs/forensics/syn1/`, frozen before the run. It holds the
  ring selection, three arms (F4 default, its repeat, estimated intrinsics), the
  metrics and the stop conditions.
- **Runner:** `scripts/forensics-syn1-lego.py prepare|run|evaluate` reuses the F4
  qualification driver unchanged. `run` never opens the oracle, and `evaluate`
  refuses until every arm is terminal. `tests/forensics-syn1-lego-runner.test.mjs`
  holds both lines.
- **Record:** the run's own archive,
  `~/.local/share/zerobandwidth/forensics-syn1-lego-20261108` (read-only;
  `FORENSICS_SYN1_ARCHIVE` names it elsewhere), is bound by
  `lib/forensics/research-scenes/lego-30k-syn1.json`.
  `GET /api/forensics/research-scenes/lego-30k/camera-recovery` is read-only. Each
  request:
  - reverifies every bound file and reseals every receipt and experiment with the
    canonical owner;
  - refuses any scene-geometry run that received calibration;
  - joins each recovered frame to its photograph through the F3 receipt's sealed
    original bytes.

  An absent archive reads as unavailable.
- **Workspace:** see below.
  - Layers carry an **Image-only recovery** section with experiment and arm selectors.
  - Three layers:
    - F4's recovered cameras, carried into scene coordinates by the fitted Sim(3);
    - residual lines from each generator camera, with unregistered supplied cameras
      marked;
    - F4's sparse points.
  - Cameras gains a filter for the selected experiment, with recovered and not-registered badges.
  - The inspector keeps F4's estimate apart from the supplied calibration and
    states which numbers depend on the oracle.

The recorded run (case `5b7305ad-16eb-4100-8f48-36b38d4a2d8a`) registered
**3 of 16** supplied photographs in each arm. The repeat was byte-identical.

- **Assumed focal length:** orientation within 1.4–1.7° of the generator cameras.
- **Estimated focal length:** 1354–1499 px against 1111, with 14.6–17.5° of
  orientation error.
- **What the numbers can and cannot say:**
  - The centre fit has only two redundant constraints with three cameras, and those
    three stood within 23° of each other.
  - Orientation errors use the global rotation of that same centre-based fit, so
    they are not independent of it.
  - Relative pose was not evaluable, because no two registered photographs are
    consecutive.
  - A post-hoc diagnostic, labelled as such, shows F4's geometric inliers falling
    with true viewpoint separation: a median of 208 below 15°, 40 at 15–25°, 20 at
    25–35° and 0 beyond.

## SYN-1b: a dense synthetic arc (synthetic engineering track, #18)

No 16-view TRAIN arc meets 10–15° neighbour spacing at near-constant elevation;
the longest has 6–9 views. By owner decision SYN-1b used every fourth frame of
the TEST spiral: `test:r_71`–`r_131`, neighbours 14.1–14.3° apart, at 7–15°
elevation, along a 213° arc whose endpoints are 133° apart.

- **TEST is the historical Gaussian split.** These views were withheld from its
  training. Here they are F4 inputs, and they are not untouched holdouts for this
  research track afterwards.
- **Preregistration:** `docs/forensics/syn1b/`, frozen before the run. The arms,
  F4 settings and oracle separation match SYN-1. It adds two prospective measures:
  the distribution of recovered cameras along the arc, and support for each
  adjacent pair.
- **Runner:** `scripts/forensics-syn1b-lego.py` drives its own instance of the
  unchanged SYN-1 runner, so every SYN-1 guard applies as written.
- **Record:** the archive `~/.local/share/zerobandwidth/forensics-syn1b-lego-20261108`
  (`FORENSICS_SYN1B_ARCHIVE` names it elsewhere) is bound by
  `lib/forensics/research-scenes/lego-30k-syn1b.json`. The same route
  returns both experiments, each verified on its own, and each with its own split
  rule.

The recorded run (case `2097b77b-77d3-4021-a614-b82f21e73dba`) is **partial
improvement** by the preregistered rule: 6 of 16 registered (positions 1–5 and 16)
in F4's one model. The repeat was byte-identical.

- **Adjacent-pair support is sufficient.** All 15 adjacent pairs reach 15 inliers
  (median 86).
- **The incremental mapper still stopped after r_87.** Only 22 of the 98
  r_87–r_91 inliers land on points it had triangulated, against its
  20-correspondence minimum, and r_83–r_91 has 0. Each image overlaps only its
  immediate neighbours.
- **Post-hoc, the five contiguous cameras are accurate:** within 0.028 units, with
  orientation within 0.87–1.77°.
- **Post-hoc, r_131 is misregistered:** a wrong pose, 167° off, from spurious
  wide-baseline matches. That one camera is why the preregistered whole-set
  numbers are 80% centre RMS and 142–164° orientation.
- **The estimated-intrinsics arm was refused at adoption.** F4 V1 emitted COLMAP's
  invalid-point sentinel (reprojection error about 1.34e154) for one 2-view point,
  above the validator's 1e15 bound.
- **The comparison with SYN-1 does not isolate spacing.** The two use different
  photographs, elevation and coverage, and the workspace draws them one at a time.

## Focused native CPU verification

Run only in an isolated DGX source copy with existing native dependencies and
the repository's `tests/cpu_test_launcher.py` GPU/tool denial fence:

```sh
python3 tests/cpu_test_launcher.py -- node --experimental-strip-types --experimental-test-module-mocks --conditions react-server --import ./tests/setup.mjs --test tests/forensics-research-scene.test.mjs tests/forensics-research-scene-navigation.test.mjs tests/forensics-research-scene-viewer.test.mjs tests/forensic-research-scene-execution.test.mjs
python3 tests/cpu_test_launcher.py -- node --experimental-strip-types --conditions react-server --import ./tests/setup.mjs tests/forensics-research-native-archive.mjs
python3 tests/cpu_test_launcher.py -- <existing-candidate5-python> -B forensics-server/research_scene_cli.py --check-checkpoint
```

The first command uses isolated fixture data. The two explicit archive checks
read the retained archive without modifying it. No installs, model downloads,
production database access or GPU jobs are needed.
