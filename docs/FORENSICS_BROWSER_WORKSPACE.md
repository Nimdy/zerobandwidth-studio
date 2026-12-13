# F5 LEGO browser research workspace

This focused viewer is based on PR #12 at `5048d2f1c3e72cca599dc5c4d5bdcfe83240b259`.
It preserves the canonical governed renderer and all historical evidence. Browser
frames are interactive display outputs, without execution receipts or scientific
qualification. F5 remains EXPERIMENTAL / UNQUALIFIED; AC5 and AC6 remain open.

## Rendering choice

| Approach | Decision |
| --- | --- |
| Established browser renderer | Spark 2.3.1, MIT, with Three 0.180.0, MIT. Full SH3 and calibrated cameras; chosen. |
| Extend the old image/SVG viewport | It has no Gaussian rasterizer; implementing one would duplicate an existing graphics engine. |
| Server rendering alone | Retained for canonical evidence. Measured request-to-display latency of 14–16 seconds makes it unsuitable for pointer interaction. |

Primary sources: [Spark v2.3.1](https://github.com/sparkjsdev/spark/tree/v2.3.1),
[Spark license](https://github.com/sparkjsdev/spark/blob/v2.3.1/LICENSE),
[ExtSplats implementation](https://github.com/sparkjsdev/spark/blob/v2.3.1/src/ExtSplats.ts),
[Spark renderer](https://github.com/sparkjsdev/spark/blob/v2.3.1/src/SparkRenderer.ts),
and [Three r180 license](https://github.com/mrdoob/three.js/blob/r180/LICENSE).
The reviewed Spark source revision is `2e9c2e74a486b1ba3a31025a22b231b8e4fccde3`.
The npm lock pins distribution integrity and all new transitive packages.

Spark's GPU representation is approximate: positions remain float32; scale/color
and opacity have reduced precision, quaternion components use packed bits, and
SH coefficients use shared-exponent packing. All degree-three coefficient bands
are retained. This is not numerical equivalence to native gsplat. The canonical
checkpoint, native renderer and retained reference images remain authoritative
for their original roles. Actual visual agreement must be inspected in a browser
capable of executing the renderer; successful loading is not a visual-quality PASS.

## Lossless research derivative

`forensics-server/research_browser_asset.py` uses the existing bounded checkpoint
ZIP validation and `torch.load(weights_only=True, map_location="cpu")` policy.
It never initializes CUDA, trains, filters Gaussians, transforms the world or
overwrites an existing output. Run it only in a disposable CPU/device-fenced
workspace with the original checkpoint/configuration granted read-only:

```sh
python -B forensics-server/research_browser_asset.py --output /private/task/asset
```

The exact checkpoint is
`ab2111eb526715f773ef5b4927c3a34751e86eb2520a083b0a1544b82d5a9e30`.
The derivative contains 286,285 vertices with 62 little-endian float32 fields:
position, three zero normal placeholders, SH0 RGB, all 45 higher-order SH values,
opacity logit, log scales and wxyz quaternion. The SH rest fields are channel-major
Graphdeco PLY order. Six-family round-trip comparisons use IEEE754 bits, including
signed zero. The world transform is identity; camera convention conversion occurs
only at the browser camera boundary.

The deterministic asset is 71,000,335 bytes, SHA-256
`70c7f080a8c7d9299189e64be15db393200c80942a3cd82ce3d15361e141e7de`.
Its generated manifest is registered in
`lib/forensics/research-scenes/lego-30k-browser.json`, including exact converter,
checkpoint-reader and tensor identities. Model bytes remain outside Git.

## Application boundary

The fixed scene metadata route is
`GET /api/forensics/research-scenes/lego-30k/browser-asset` and its only binary
route is `/browser-asset/model.ply`. `FORENSICS_RESEARCH_BROWSER_ASSET_ROOT` is a
server/operator configuration; requests cannot choose filesystem paths. The
registered basename, size and SHA are fixed by reviewed source. Symlinks,
multiple links, traversal, partial transfers and changed bytes are refused.
At most two transfers use bounded chunks; the opened descriptor is hashed before
and during transfer. The browser independently hashes the complete asset before
decoding. Responses use a private immutable cache identity. No model is exposed
through a general public directory.

The browser adapter consumes the fixed PLY layout using public Spark ExtSplats
geometry packing and a non-saturating encoder for Spark's existing SH format.
The upstream JavaScript encoder chooses a floor exponent and clips magnitudes
above that exponent's power of two. Our adapter chooses the ceiling exponent,
retaining the same GPU decoding layout while avoiding that amplitude clipping.
Its quantization error is measured separately from asset losslessness. The
upstream MIT notice is retained in `docs/licenses/spark-MIT.txt`.
The adapter does not create Spark's global loader-worker pool. A pinned,
per-instance lifecycle guard rejects a late sort continuation after disposal,
including closure while its GPU readback is pending. Existing workers and
graphics allocations are disposed; active failures enter the retained-image
fallback. The vendor package and canonical GPU sandbox are unchanged.
The adapter preserves the complete SH3 coefficient order, retains the world convention and
accounts for/disposes its own resources on close. The camera adapter flips only
the OpenCV camera Y/Z axes for Three, uses K-derived off-center projection, and
preserves source-image aspect. Frustum overlays are optional calibrated metadata;
behind-camera/outside-screen projections are excluded.

Opening the workspace immediately shows an authenticated retained TRAIN r_2
prediction labeled as a static preview. Graphics initialization, context loss or
asset failure keeps retained imagery visible. Browser navigation never submits a
Forensics GPU job. The separately opened governed reference tool retains its own
explicit admission, session, cancellation and settlement pathway. It does not
claim the browser's current frame as a canonical receipt.

## Scene sources: the research scene and a case's reconstruction

The workspace opens one of two sources; each carries its identity (method, receipt id or "no receipt recorded",
hashes), shown in the top bar's source disclosure (`components/rnd/forensics/scene-workspace/source-identity.tsx`).

| Source | Page | Read routes |
| --- | --- | --- |
| LEGO 30K research scene (unchanged; still refuses cleanly when its archive is absent) | `/rnd/forensics/scene` | the routes above |
| A case's sealed `scene-geometry` (F4) or `scene-geometry-incremental/v1` receipt | `/rnd/forensics/scene/case/[caseId]/[receiptId]` | `GET /api/forensics/cases/[id]/reconstructions`, `GET /api/forensics/cases/[id]/reconstructions/[receiptId]`, `GET /api/forensics/cases/[id]/reconstructions/[receiptId]/splat?receipt=` |

The case source (`lib/forensics/scene-source-server.ts`, schema `forensic-scene-source/v1`) is read from the sealed
record through the existing geometry reader; a receipt of another case, an incomplete receipt or a non-reconstruction
method is 404, and a record that claims merged models is 409. Its identity lists the receipt, specification,
geometry record, analyzer implementation and environment SHA-256s. The Camera geometry workbench links a
reconstruction receipt to its workspace page.

**What is drawn.** Every registered photograph on its recovered camera (thumbnail from the display bytes
the solver read: the normalized derivative or the frame's display proxy; originals are never altered), the camera
frustums, and the sparse point cloud. Each model is its own group and its own switch, placed side by side along +X
for display only, never merged or aligned; the offset is removed before anything is saved. Under each incremental
model the layer list shows, small, the recorded initialization that started it (declared thresholds, or COLMAP's
relaxation step 1–4 with its minimum inliers and triangulation angle). Points carry no recorded
colour, so their display colour is sampled from an observing photograph and is display-only. At most 50,000
longest-track points per model are drawn; the full model stays in the record. Photographs outside every model are
listed with their recorded reasons; wide-baseline-guard flags are drawn amber on the frustum and marked in the grid
and the filmstrip. The guard rule is stated in words with the recorded thresholds (a photograph is flagged when no other
photograph in its model shares at least 30 3D points with it within 60 degrees; values from the record's `guard` block, else its policy); the rule text as recorded stays under
Limitations and diagnostics.

**Evidence layers.** Photographs are observed; cameras and points are reconstructed (estimated, relative scale);
points seen in fewer than N = 3 photographs (`WEAK_SUPPORT_MIN_PHOTOS`, track length from the record) and
guard-flagged registrations are inferred and drawn weakly; every area without photographic support, and the poses of
photographs outside every model, are unknown; hypothetical is "none" (nothing speculative is drawn or stored).
Estimated geometry is never labelled measured.

**Navigation.** Without a splat the workspace opens on Fit. With a splat bound it opens inside the scene, on one registered
camera of the splat's model (`openingView`, `lib/forensics/scene-source-types.ts`): the camera that sees the most of that
model's drawn points (in front of it and inside its photograph; ties go to the earliest photograph), at its recorded pose
and K-derived intrinsics, with no photograph laid over it, because from outside every camera a real splat is a ball of
large background Gaussians with the scene buried inside. Orbit and dolly pivot on its view axis at the median depth of the
points it sees (the model's centre along that axis when it sees none). "Start view" in the view controls returns there;
Fit still frames everything. Over a splat the "Source photographs" layer starts off (orbiting from the opening view
otherwise puts the opaque photo quads right in front of the scene) and the frustum lines are drawn faint; both switches
stay. Orbit and dolly with the existing controls. "Look through this camera" (or a filmstrip photograph,
previous/next) snaps the browser camera to that camera's pose and K-derived intrinsics (`lookThroughView` in
`lib/forensics/scene-source-types.ts`) and overlays the photograph with an opacity slider; orbiting leaves the alignment
("Return to the camera" restores it). The overlay is the full-resolution display proxy the solver read (640×480 for
TUM), not a thumbnail. While aligned, the photo quads and frustum lines are hidden (`stageVisibility`) so only the
points lie over the photograph, which is what shows whether the alignment holds; they stay hidden on the opening view
too, where the camera's own quad would otherwise cover the whole view. Leaving the camera restores the layer switches. The
photograph is fitted (K scaled and offset) into the part of the stage the side panels, top bars, filmstrip and
transport leave uncovered (`data-stage-obstruction`), so it never runs behind them. Fit frames the model into that
same uncovered area through a view offset, not into the whole canvas.

**Saved views.** `GET|POST /api/forensics/cases/[id]/reconstructions/[receiptId]/views`. A view is a
`forensic-scene-view/v1` record (name; origin `recovered-camera` or `free-viewpoint`; world-to-camera R, t and
centre; intrinsics with their claim; source receipt, method, geometry SHA-256, model index and gauge; standing
`ANALYST_VIEWPOINT`; timestamp), stored as canonical JSON in a `human-note` audit event of the case: no new table or
migration. A recovered camera's pose and intrinsics are copied from the sealed record (a client pose is refused); a
free viewpoint must send an orthonormal right-handed rotation and its intrinsics. The case must be open; at most 256
views per reconstruction. The ordinary notes route refuses a note carrying this schema. Cross-site writes are refused
by `proxy.ts` and again by the route.

**TODO (Film, not wired):** a saved view is meant to become a reusable Film location reference (pose, intrinsics and
the looked-through photograph). Nothing in Film reads saved views today.

**Trained splat (appearance tier).** When the case holds a settled `gaussian-reconstruction/v1` receipt
([FORENSICS_RECONSTRUCTION_GPU_JOB.md](FORENSICS_RECONSTRUCTION_GPU_JOB.md)) trained from the incremental
reconstruction being viewed, the source's `splat` binds its `gaussians.ply` and the workspace draws it with the LEGO
research scene's own renderer: Spark's `SplatMesh` from the same `decodeResearchBrowserPly` (now told the bound
Gaussian count; the job writes the same 62-field SH3 layout). The splat sits in the primary model's group, the gauge
it was trained in, and is drawn first: cameras, photographs and points keep their own switches on top of it. It is its
own standing in the ladder, **Appearance** (`RECONSTRUCTION_EVIDENCE_TIERS`, between estimated geometry and inferred):
appearance at estimated poses, not a measurement. It shows how the scene looks from those poses and measures no
surface, position or distance; it is never counted as estimated geometry.

Binding (`bindReconstructionSplat`, `lib/forensics/scene-source-server.ts`) refuses, with the reason shown in the layer,
the ladder and the summary: a receipt of another case; one not settled complete or not `gaussian-reconstruction/v1`; one
trained from any other geometry record (descent is the viewed receipt's own sealed `incremental-geometry.json`
artifact, never a hash match, so a second reconstruction with identical bytes does not inherit it); a PLY that is not
the receipt's sealed artifact, whose SHA-256 or length differs from the job's report, whose bytes on disk no longer hash
to the sealed SHA-256, that is not the job's exact header and length, or that exceeds what the job can seal. The display bound
is the job's own cap, not a separate number: `SPLAT_MAX_BYTES` is the 512 MiB derived-artifact limit and
`SPLAT_MAX_GAUSSIANS` the largest count its policy admits (`lib/forensics/reconstruction-limits.ts`, mirroring
`reconstruction_policy.py`), so any splat the job seals is drawn in full, SH degree 3 included. The LEGO derivative keeps
its 80 MiB bound.
The newest descendant decides; if it is refused, an older splat is never substituted. Bytes come from
`GET /api/forensics/cases/[id]/reconstructions/[receiptId]/splat?receipt=<reconstruction receipt>`, which re-runs every
check and streams through `verifiedBrowserAssetStream` (hashed before and while sending, whole transfers only). The
content-addressed object is bound by `registeredBrowserAssetMetadata` under its own SHA-256 as its name (a 64-hex name
binds only the bytes it names). The browser reads the whole response within the bound and refuses it unless its length
and SHA-256 equal the bound ones (`readVerifiedSplat`) before anything decodes. Opening the workspace trains nothing.

Measured at full size (2026-12-11, one configuration: a private candidate on the DGX Spark, headless Chromium with GPU
rendering through ANGLE on the GB10, synthetic full-SH3 splats sealed under `3dgs-tum-640x480-30k/v1`). 1.5M Gaussians
(372 MB): first frame 11.4 s after navigation at 1920×1080 and 12.8 s at 1885×945; download and SHA-256 about 1.6 s,
decoding into Spark's arrays the rest. Browser memory peaked at about 1.7 GiB resident (renderer 1.2 GiB) and settled
near 1.0 GiB. A drag orbit held 60 frames a second (p95 16.8 ms). 2M Gaussians (496 MB, the job's hard maximum): first frame
15.2 s, peak 2.0 GiB, orbit 60 frames a second. Decoding runs on the page's thread in 4,096-Gaussian slices; how the page
answers input during those seconds was not measured.

## Historical appearance measurements

The verified `eval-latest.json` contains 216 per-view observations: eight TRAIN,
eight VALIDATION and 200 TEST. The metadata reader binds each observation by its
actual source-camera name, iteration, pixel count and evaluation digest. Compare
shows those recorded SSIM, PSNR and nMAE values when present. Unmeasured cameras
remain UNKNOWN; aggregate split measurements are labeled separately and never
copied into an individual camera. These historical appearance measurements do
not measure the new browser frame or establish physical geometry.

## Native validation scope

Use DGX for focused Node/Python tests and an isolated production build. Preserve
the existing reviewed native Next 16.2.9 dependency exception when using the
retained native dependency tree; repository metadata still declares 16.4.3.
Install graphics dependencies only into the disposable task, never the deployed
shared environment. Do not build or test on WSL.

Focused checks include `tests/forensics-browser-asset.test.mjs`,
`tests/forensics-research-browser-camera.test.mjs`, the preserved canonical viewer
tests, asset cancellation, image URL, lifecycle and per-camera measurement tests,
and `forensics-server/tests/test_research_browser_asset.py`. Inspect the
actual compiled UI at 1920×1080, 2560×1440 and 1440×900 with authenticated retained
image fixtures and all mutations blocked. Record software versus hardware
graphics conditions. Never interpret a software screenshot as workstation FPS.

The native evidence directory is
`~/.local/share/zerobandwidth/forensics-f5-visual-flagship-20261025`.
Production deployment is outside this task. A later controlled promotion must
review the complete source closure and native source/admission impact; no runtime
pins or production activation are silently refreshed here.
