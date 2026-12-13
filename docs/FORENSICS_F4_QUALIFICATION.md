# F4 qualification — static camera and scene geometry

Snapshot: **2026-09-30T23:22:09.547104+00:00**. F4 is qualified within the bounded scope recorded below. This report covers all seventeen requested delivery items. All twenty v6 source cases completed; twenty new v7 path-analysis receipts were verified against unchanged v6 geometry/sensitivity. Main-corpus outcomes are **16 abstentions, three bounded positives, and one conditional unscored motion-blur fit**. Fresh full v7 calibrated controls, repeats and photo modes completed **36 stages / four cases**, with **8/8 bounded-control reviews and 3/3 repeat comparisons passing**. These bounded results are not general real-world accuracy claims.

Repository gates/build, actual F1–F3 live regression, final pan/arc viewer checks and both F4 offline exports passed. The complete evidence is preserved in the verified private archive listed in item 12. F4 ends here; no F5 work, push or merge is included.

Implementation and scope: `docs/FORENSICS_F4.md` and the owner's F4 brief (attachment `994976ef-cf74-481d-bbcf-440ef2fd27c1`). Public analyzer/artifact versions are unchanged by v6/v7 deployment labels. Private runtime data, media and qualification records remain outside Git.

## 1. Branch and final local HEAD

Branch: `feat/dgx-hardware-agent-runtime`. Accepted parent: `44e835a345b3110641becb6077cd5c2e1969c294`. Qualified F4 local HEAD: `84bcc6c2ab2361efe18913c6c5787a4467321abc`, titled `feat(forensics): qualify F4 camera and scene geometry`. The external `F4-LOCAL-DELIVERY.json` identified in item 16 binds the original report and archive; the documentation-only F5 preflight correction is recorded in item 7. No push or merge is part of this delivery.

## 2. Complete changed-path inventory

The qualified runtime/source freeze contains **51 paths**, captured by `git diff HEAD --name-only` at qualification. The final delivery diff contains **52 paths**, including `docs/FORENSICS_F4_QUALIFICATION.md`; that report and final documentation-only updates are excluded from the frozen runtime identity. The inventory below names those 52 delivery paths. Private untracked evidence and scratch files remain excluded.

```text
.github/workflows/cpu-ci.yml
app/api/forensics/artifacts/[id]/route.ts
app/api/forensics/experiments/route.ts
app/api/forensics/geometry/[id]/route.ts
components/rnd/forensics/forensics-workspace.tsx
components/rnd/forensics/geometry-viewer.tsx
components/rnd/forensics/geometry-workbench.tsx
docs/FORENSICS_F4.md
docs/FORENSICS_F4_QUALIFICATION.md
docs/FORENSICS_LAB.md
docs/README.md
forensics-server/analyzers.py
forensics-server/forensics-server.sh
forensics-server/frame_selection.py
forensics-server/geometry-tool-lock.json
forensics-server/geometry_adapter.py
forensics-server/geometry_child.py
forensics-server/geometry_math.py
forensics-server/geometry_policy.py
forensics-server/protocol.py
forensics-server/provision_geometry.py
forensics-server/runtime.py
forensics-server/server.py
forensics-server/tests/generate_geometry_fixture.py
forensics-server/tests/geometry_controls_http_test.py
forensics-server/tests/geometry_http_qualification_test.py
forensics-server/tests/geometry_qualification_metrics.py
forensics-server/tests/test_frame_selection.py
forensics-server/tests/test_geometry_arc_entry.py
forensics-server/tests/test_geometry_ba_evidence.py
forensics-server/tests/test_geometry_boundaries.py
forensics-server/tests/test_geometry_fixture.py
forensics-server/tests/test_geometry_matcher.py
forensics-server/tests/test_geometry_math.py
forensics-server/tests/test_geometry_translation_support.py
lib/forensics/analyzer-registry.ts
lib/forensics/execution-server.ts
lib/forensics/geometry-inputs.ts
lib/forensics/geometry-parameters.ts
lib/forensics/geometry-read-server.ts
lib/forensics/geometry-types.ts
scripts/forensics-qualify-geometry-controls.py
scripts/forensics-qualify-geometry.py
tests/forensic-geometry-admission.test.mjs
tests/forensic-geometry-lineage.test.mjs
tests/forensic-service-client.test.mjs
tests/forensics-geometry-controls-runner.test.mjs
tests/forensics-geometry-qualification-runner.test.mjs
tests/forensics-geometry-viewer.test.mjs
tests/forensics-geometry-workbench.test.mjs
tests/live/api-forensics.test.mjs
tests/live/control-registry.mjs
```

## 3. Installed reference dependencies and exact pins

The dedicated Linux ARM64 environment contains **191 locked environment archives**, plus one pinned micromamba bootstrap: **192 downloads, 452,670,144 bytes**. Lock file: `forensics-server/geometry-tool-lock.json`, SHA-256 `c40e2ef9d8957099b4287f60da577623314a4313f52216d8a398575197502dff`. All 191 installed name/version/build tuples matched the retained inspection. The complete installed file/link manifest is bound to the lock; unknown pre-existing prefixes, content additions/changes and changed link targets refuse reuse rather than being silently re-pinned.

The following are **archive hashes**, not substituted hashes for relocated installed executables. The complete inventory, official download URLs, exact license-metadata witnesses and prior installed manifest are in `/tmp/forensics-f4-dependency-final-v7-notes.json` and `/tmp/forensics-f4-reference/dependency-delivery-final.json`.

| Dependency | Version / build | Archive SHA-256 | Pinned metadata license label |
| --- | --- | --- | --- |
| pycolmap | 3.13.0 / `cpu_py312hea6cbaf_1` | `b2f0cfa3a130489fbff4002d8fde2e66d6ce0a1d534c3664aff2fbeab41d90ee` | BSD-3-Clause |
| colmap | 3.13.0 / `cpu_h58fbd5b_4` | `6f2699e693db31bebd65cc7317aa426078cb4d79b8443e78b711dfbf0ac13dfe` | BSD-3-Clause |
| ceres-solver | 2.2.0 / `cpugplhc057b3f_210` | `10e8885d577c3b578d68a2302fb5ef22d78e7fd465b49a6d8f838bb7f81191bd` | BSD-3-Clause |
| numpy | 2.5.3 / `py312hfb93532_0` | `761491e64c2087fe40dbf75e891464d24fbb24db0b9b44f93dfbc4c2ce63788a` | BSD-3-Clause |
| pillow | 12.3.0 / `py312h7f6b78e_4` | `d2d3175831aec061cb748788523443154b50eeb58e27a0295069d7c79e583d8a` | HPND |
| python | 3.12.14 / `h94ad73b_3_cpython` | `22678f91f2c4055b8b02cc9d3550ce984b95880f85d6c32d77589aa72b3294e4` | Python-2.0 |
| suitesparse | 7.10.1 / `h2fdf28c_7100102` | `32f5984649f267e61fd56e1b245529a3bbf66bc3bdab24d4ac47cacd3f2b048d` | LGPL-2.1-or-later AND BSD-3-Clause AND GPL-2.0-or-later AND Apache-2.0 |
| qt-main | 5.15.15 / `ha9b3be2_8` | `84174ea3321b5f2ab67614ebed7f51899e7a53a24fb9c6102074664daff42b1d` | LGPL-3.0-only |
| micromamba | 2.3.3 / `0` | `02ed4fe982c8ecbf9c5b1759c07ee29063994842b65fdaab439db77b9b00510a` | BSD-3-Clause AND MIT AND OpenSSL |

These are observed package declarations, not a whole-release legal compatibility conclusion. In particular, Ceres's own BSD label does not make its `cpugpl` build and linked SuiteSparse dependencies wholly permissive; Qt also has a distinct LGPL declaration. All transitive redistribution obligations have not been audited.

Ownership is explicit: COLMAP/pycolmap provide CPU SIFT, robust F/E/H estimation, incremental reconstruction and triangulation; Ceres provides reference BA. Cockpit owns selection, provenance, normalized contracts, a bounded exact-L2 ratio/mutual descriptor matcher, the bounded orientation-only fallback and trajectory calculations. The owned matcher is not described as COLMAP's matcher. No replacement SfM engine, Gaussian engine or custom CUDA was created.

## 4. Normalized F4 artifacts and authority

Three explicit stages reuse `/api/forensics/experiments`: `frame-selection` → `scene-geometry` → `arc-analysis`. They consume sealed same-case F3 measurements and exact inherited native planes, display PNGs and frame reports. The browser submits source receipt IDs and closed policies; server owners resolve artifacts. Order participates in the request hash. Caller paths, executables, metadata authority and resource overrides are refused.

| Artifact | Versioned content / retained evidence |
| --- | --- |
| `selection.json` | `forensic-frame-selection/v1`: every candidate F3 identity, selection/exclusion reason, mask, measurements and exact policy |
| `geometry.json` | `forensic-geometry/v1`: complete source identities, registered/rejected/unregistered frames, cameras, points, feature observations, pairs, F/E/H support and limitations |
| `solver-details.json` | Actual reference/options, model support and conditioning, calibration claim, mask authority, guard graph, BA evidence and unavailable diagnostics |
| `features.npz` | Raw keypoints/descriptors plus retained and excluded/masked indices; no silent dropping of raw feature evidence |
| `matches.npz` | Candidates and distances, ratio/mutual decisions, reference and independent F/E/H masks, translation-discrimination masks, and BA pose/point/residual arrays |
| `sensitivity.json` | `forensic-geometry-sensitivity/v1`: five actual bounded alternate solutions with parameter/solution hashes and per-variant support |
| `path-analysis.json` | `forensic-path-analysis/v1`: line/circle/plane fits, orientation, support, thresholds, sensitivity, candidate versus supported label, and propagated source limitations |
| `trajectory.json` | `camera-trajectory/v1`: exact frame IDs/order/times, R/t/centers, registration and translation gaps, support and propagated source limitations |

Coordinates are right-handed, camera axes x-right/y-down/z-forward; poses are world-to-camera `x_camera = R x_world + t`, centers `C = -R^T t`. All reconstructed translation is relative-scale. Rotation-only results retain recoverable orientation with null translation/centers. Photos have null normalized capture times; ordered photos carry analyst order, unordered photos make no chronological path claim. Original F3 provenance remains exact.

The offered camera model is PINHOLE. An optional acquired `camera-calibration/v1` JSON is dimension/finite-value/source/uncertainty validated and bound by artifact SHA. It remains an **analyst-provided claim**. Masks exclude feature observations without repainting source pixels. Features use the exact display proxy and declared grayscale conversion; no hidden resizing/cropping/rotation.

Adoption checks the normalized outputs against frozen selection, all identities/order/timing/rejections, and geometry poses/gaps. Malformed or mismatched output cannot seal as success; diagnostic artifacts remain in a failed receipt. The reference database is in-memory and is not the downstream interchange contract.

BA captures initial/final intrinsics, poses and point state, canonical solution hashes, actual observation residual arrays/distributions, finite/missing counts and reasons around existing mapper global-BA calls and the final explicit pass. Robust loss, solver options and exposed gauge are retained. Internal mapper iteration/convergence/gauge details unavailable in the binding are null with a limitation; the final explicit pass is not represented as the entire optimization history. An unweighted RMS increase under a robust objective is not concealed.

## 5. Service, sandbox and resources

The existing Cockpit worker, lease, shared heavy reservation, guardian, Stop/cancellation, UDS service and immutable receipt/store owners remain authoritative. No new claimant, GPU lane, direct Comfy submission, automatic retry or data-directory script was added. Provisioning is explicit, requires the service inactive, and preserves the F1–F3 capsule backup; analyzers never install/download at execution time.

| Resource | Enforced F4 bound |
| --- | --- |
| CPU / tasks | One allowed CPU of parallelism; at most 32 kernel tasks, not a claim that every library creates one thread |
| RAM / address space / swap | 2 GiB / 2 GiB / zero swap |
| Scratch / outputs | 256 MiB aggregate, at most 64 files; F4 per-file ceiling 32 MiB; F1–F3 report ceiling remains 4 MiB |
| Time | Selection 120 s; reconstruction 1,800 s; arc analysis 300 s |
| Input | At most 64 exact bound files, aggregate 1 GiB; at most 16 candidate/selected images |
| Image / features | Each axis 32–1,024 pixels, no resize; 8,192 raw and 1,024 retained features per frame; 200,000 candidate correspondences |
| Isolation | `landlock-seccomp-cgroup/v1`; exact read-only files, fixed pre-created outputs, no directory broadening; network/GPU/host-secret access denied |

Existing sandbox hostile probes passed 21 enforced checks in the staged solver proofs. Per-exact-child `wait4` supplies CPU time and RSS; controller cost is not mislabeled as child-only measurement. CPU NumPy/BLAS threading is bounded independently of the kernel task cap.

**Actual v7 activation**, all eight analyzers healthy, from `/tmp/forensics-f4-live-registry-v7.json`:

- Implementation: `9df324f6bb3a8e1cc46b2a5c04969559f4523ea2a471f6a7b495d8a996a25716`.
- Environment/capsule: `c03d3be2caa02ed8b89e66a060f132e595a86b05831ade83080bc278e632a3bb`.
- Solver child remains `b8c95b6f332f459c3780297d865fca47cdeedbd0147f53886371f099650e85f4`.
- Math `73129a3bb991ce723790c3dd4959b9e9851a5964a150489d2d61bb96fdf78afb` carries the source caveats into path and trajectory.

Activation is verified; scientific qualification is not inferred from availability. Prior activations/proofs are preserved. The 51-file local freeze is `/tmp/forensics-f4-source-freeze-v7.json`, SHA `96b788af2ed8c4f8fd96a45b831c5272a5a8246685f8a316adefbd9f5395f066`; `/tmp/forensics-f4-deployed-source-v7.json`, SHA `48a833606821053f1a9a792f13dd16f8c6b910d57d0cc27255969ddb54ccdf92`, records exact deployed/local byte equality. Actual acquisition build identity: `IRyMrQQuXVQ9lwi2kUmQB`, served revision `44e835a3+dirty 2026-09-30T23:00:21Z`, from `/tmp/forensics-f4-build-identity-v7.json` (SHA `1d4a11131d8659816a816ef5b77c2216fe41ce4c568143f102a347910fbcf432`). This establishes the deployed dirty-source snapshot without inventing a commit or external code signature.

The full 1,072,896-byte v6/v7 capsules were recursively compared. Only `tools.geometry.readFiles[99]`, `geometry_math.py`, changed: 38,716→38,945 bytes and SHA `ce77ff74d503bfd4ebc7da7a3bcb88cfd71a9191e9a3e94565c5ea29dd459ac3`→`73129a3bb991ce723790c3dd4959b9e9851a5964a150489d2d61bb96fdf78afb`. Child `b8c95b6f332f459c3780297d865fca47cdeedbd0147f53886371f099650e85f4`, interpreter, reference binaries, archive lock, installed-environment witness, directory grants and all other file records are identical. Public defaults/resources/capabilities also match apart from revision identities.

Thus the immutable v6 source geometry is retained, while v7 creates **new** path receipts against its exact hashes. No geometry was recomputed or relabeled v7; no claim is made that all F4 stages originally ran under the v7 umbrella implementation SHA. Capsule comparison and per-receipt ancestry support this bounded reuse.

## 6. Qualification corpus

Final physical synthetic input corpus: `/tmp/forensics-f4-corpus-qualified-inputs`; ground-truth-only manifest SHA-256 `8818f43c99af4ee2392d4c694bfee77c7892f102bbd2b3abc7c915471bb1a23a`. Generator `textured-static-quads/v1`, SHA-256 `7f73939efe2102bbaca958e21fc810b50dbd88e933c37f242f7dffd67fb7eea3`.

It contains **20 cases / 237 images**, 512×384: static, pan, rotation, linear, sideways, forward, arc, partial arc, general curve, zoom, planar, low parallax, repeated texture, reflection, moving object, motion blur, rolling shutter, frame drops, low overlap and stabilization. Each has twelve frames except frame drops (nine). Exact image hashes and ground-truth poses/intrinsics are retained; ground-truth poses never enter the analyzer. Calibration-positive controls acquire their declared intrinsics as a separate visible input.

Blur integrates five actual exposure samples; rolling shutter has row-dependent poses, so both declare `singlePoseValid:false`. A mirror can create coherent virtual geometry; that does not establish the physical reflected scene. Stabilization here is a physically target-tracking camera, not qualification of arbitrary digital warps. The zoom case has a stationary center/orientation and changing focal length; endpoint/fit residual alone must not make it a physical dolly.

Positive bounds were set before live outcomes: registration ≥90%, one component, normalized Sim(3)-aligned trajectory RMS ≤0.05, relative rotation RMS ≤2°, relative translation-direction RMS ≤10° where observable, and absolute arc-sweep error ≤8°. Repeats must preserve conclusions, normalized shape discrepancy ≤0.001 and relative orientation discrepancy ≤0.1°. These are synthetic qualification bounds, not real-world accuracy promises. The direction comparator uses `R_b(C_a-C_b)` so an orientation-inconsistent 180° translation reversal cannot hide behind center-only Sim(3).

## 7. Complete test results and exit-gate reconciliation

| Check | Actual result / evidence | Scope |
| --- | --- | --- |
| Full v7 repository suite | **7,400 passed, zero failures/skips**, 143.761 s; `/tmp/forensics-f4-npm-test-v7.log` | Current v7 tree |
| Typecheck, five scanners, package hashes, diff check | Passed; `/tmp/forensics-f4-types-v7.log`, `/tmp/forensics-f4-gates-v7.log`; source identity reconciled | Current v7 tree |
| Production build/deployment | Passed; `/tmp/forensics-f4-spark-sync-v7.log`, serving tree `44e835a3+dirty`; exact analyzer/capsule IDs in item 5 | Uncommitted F4 delivery tree, no invented commit |
| Live F1–F3 regression | One end-to-end case passed, zero failures/skips; case `a3185ad0-c0a1-4e19-8ec5-22603adde336`, `/tmp/forensics-live-qualification-5zpbtu`, `/tmp/forensics-f4-live-f1-f3-v7.log` | Opaque evidence, bounded analyzers, sealed comparisons and F1–F3 offline export |
| Main twenty-case source collection | All 20 v6 cases complete | Exact immutable source/image/geometry evidence; three recovered read interruptions retained |
| v7 path reanalysis | 20/20 verified new receipts; review SHA `d531c9e1e24ed67b0c386180227330d4d048981a5d1f3e0489ee43f2afe70ef6` | Exact old geometry/sensitivity, only one added universal model caveat in both normalized outputs |
| Strict sandbox / focused guards | 10 ambiguity cases + seven caught mutants; BA three cases + four caught mutants; exact-file arc before/after proof; caveat propagation/removal mutants retained | Actual focused proofs, not added to full-suite count |
| Fresh v7 calibration/repeat/photo controls | **36 stages / four cases complete; 8/8 configurations and 3/3 repeats pass**; `/tmp/forensics-f4-controls-v7-gate-review.json`, SHA `1002324c87ba2af1578622c7848d3970e2476366debbc044b3e4eb0153828545` | Full current v7 source-to-path HTTP execution; exact receipt identities below |

`npm run trace:controls` passed: **9 controls, 9 resource kinds, 0 gaps**. The isolated empty-database smoke also passed; both are recorded in `/tmp/forensics-f4-gates-v6.log`, with unchanged UI/control/compose source in v7. The final v7 gates also checked Python syntax (140 files), shell syntax (31 files), runtime constraints and whitespace. The five scanners retain six known unrelated unreachable modules; all 445 UI/API alternatives resolve. No tests were skipped.

The existing host doctor still reports **10 unrelated QA/audio failures, 0 warnings** in `/tmp/forensics-f4-spark-doctor.log`. This is not a clean whole-host health declaration. Final edits after the tested source freeze only add this report and documentation links; runtime, tests, configuration and dependency code remain byte-identical.

F5 preflight found a documentation-only regression in the final F4 commit: this report added workstation-specific links after the recorded full test run. The public-documentation safety test correctly rejected those links. They are now portable archive-relative references; the original report and its recorded hash remain preserved in the immutable F4 delivery archive. No deployed runtime, receipt, scientific measurement or accepted source changed.

The gate table uses the owner's exact A–J meanings. A pass in a narrow column does not silently close a different gate.

| Gate | Requirement | Current evidence / disposition |
| --- | --- | --- |
| A | Every spatial result traces to exact F1–F3 frames | Satisfied for all 20 retained source cases and 20 v7 reanalyses; exact source geometry identities verified |
| B | Pinned reference runs through qualified boundary | Satisfied: actual CPU solver receipts, strict sandbox proofs, exact v6/v7 capsule comparison |
| C | Known paths within declared tolerances | **Passed bounded fixtures:** fresh v7 calibrated pan/line/arc and photo controls within predeclared bounds, plus three main-corpus positives |
| D | Weak/invalid cases refuse or downgrade | Review complete within stated model scope: 16 abstentions, three bounded positives, one conditional unscored blur fit; original v6 blur scope failure remains preserved |
| E | Distinguish rotation, straight and arc-like translation | **Passed:** fresh v7 calibrated trio yields rotation-dominant / linear / arc-like with all five sensitivity axes stable |
| F | No unsupported metric scale | Satisfied: relative scale only, no speed/metres; null translation/centers for orientation-only evidence |
| G | Viewer/camera/source coordinate agreement | **Passed:** fresh v7 pan 28 applicable checks and arc 30 complete checks; exact source/camera/point/fit identities verified |
| H | Repeats equivalent within declared bounds | **Passed:** all three fresh v7 repeat comparisons meet unchanged numerical bounds and retain conclusions/registration |
| I | Complete reconstruction/path lineage sealed | **Passed sealed/export scope:** 20 source and 20 new path receipts plus all controls; both full F4 exports verified offline. Private evidence archive independently rehashed and preserved as listed in item 12 |
| J | No qualified F1–F3/Cockpit regressions | Current repository gates/build and actual v7 F1–F3 live regression passed |

No GPU render regression or general real-world performance claim is inferred from the CPU checks. The bounded scientific/software gates above are satisfied. The durable archive and local delivery commit preserve this qualification without enlarging its scope.

## 8. Controlled path measurements

Current main-corpus measurements below come from unchanged v6 reference solutions and qualification ground truth, with new v7 path receipts. These three observed positives satisfy the stated bounded measurement checks. They do not replace the separately calibrated rotation/line/arc controls.

| Main case | Registered | v7 path label | Normalized trajectory RMS | Relative rotation RMS | Relative translation-direction RMS |
| --- | --- | --- | --- | --- | --- |
| sideways | 12/12 | linear, provisional | 0.00736408 | 0.033922° | 1.063110° |
| reflective | 12/12 | linear, provisional | 0.00419125 | 0.023791° | 0.429470° |
| moving-object | 12/12 | linear, provisional | 0.00775290 | 0.034501° | 0.984544° |

Reflection success does not establish physicality of reflected geometry. The moving-object result supports the selected reconstructed background, not dynamic-scene reconstruction. Motion blur is excluded from this accuracy table: its exposure-integrated images have no single physical per-frame pose, despite a retained provisional nominal linear fit.

### Fresh full v7 positive, repeat and photo controls

All controls below executed end to end under implementation `9df324f6bb3a8e1cc46b2a5c04969559f4523ea2a471f6a7b495d8a996a25716`, environment `c03d3be2caa02ed8b89e66a060f132e595a86b05831ade83080bc278e632a3bb`. Independent final review SHA `1002324c87ba2af1578622c7848d3970e2476366debbc044b3e4eb0153828545` confirms 8/8 configurations and 3/3 repeats against the original declared bounds; no tolerance changed after outcomes.

| Control | Registered | Path conclusion | Normalized trajectory RMS | Relative rotation RMS (°) | Relative translation-direction RMS (°) | Time scope |
| --- | --- | --- | --- | --- | --- | --- |
| calibrated-pan | 12/12 | rotation-dominant | N/A | 0.08221552 | N/A | Timed fixture |
| calibrated-linear | 12/12 | linear | 0.01144762 | 0.05851531 | 2.32018815 | Timed fixture |
| calibrated-arc | 12/12 | arc-like | 0.00990148 | 0.12986349 | 2.26899453 | Timed fixture |
| ordered-images | 12/12 | linear | 0.01156717 | 0.05536688 | 2.20830149 | No physical capture-time claim |
| unordered-images | 12/12 | insufficient-evidence | 0.01156717 | 0.05536688 | 2.20830149 | No physical capture-time claim |

The pan retains 12 registered orientations and null translations/centers. The arc measures 64.277618886° against 64° truth, absolute error 0.277618886°. Both ordered and unordered photo sets reconstruct 12 cameras, but unordered mode explicitly withholds a chronological path; its geometric comparison to qualification ground truth does not grant capture order or timestamps. Calibration K=430 px is a separately acquired renderer claim with one-pixel sensitivity uncertainty; ground-truth poses remain outside analyzer inputs.

| Fresh repeat | Normalized shape discrepancy | Maximum relative orientation difference | Review |
| --- | --- | --- | --- |
| calibrated-pan | N/A (no translation) | 0.0° | Same registration and conclusion; pass |
| calibrated-linear | 2.473070876e-16 | 0.0° | Same registration and conclusion; pass |
| calibrated-arc | 3.489150601e-16 | 0.0° | Same registration and conclusion; pass |

Prior v3 controls remain available at `/tmp/forensics-f4-http-controls/run.json` for history; their tables/IDs are no longer used as final positive evidence. Reproducibility is limited to the frozen workload/reference environment and stated tolerances, not arbitrary scenes or other platforms.

## 9. Arc-versus-line qualification table

These are fresh v7 normalized path artifacts, independently joined to their sealed geometry receipts. Residual normalization is camera-center RMS radius; all units remain relative.

| Fresh control | Straight-line normalized RMS | Circle normalized RMS | Sweep | Interpretation |
| --- | --- | --- | --- | --- |
| calibrated-pan | Unavailable (no translation) | Unavailable | N/A | rotation-dominant; all five axes stable |
| calibrated-linear | 0.01046227 | Unavailable | N/A | linear; all five axes stable |
| calibrated-arc | 0.15562412 | 0.00936388 | 64.277618886° | arc-like; all five axes stable |

The calibrated arc's line residual 0.15562412 versus circle residual 0.00936388 supports the recorded arc candidate under its calibration/static-scene assumptions; sweep error is 0.277618886° within the predeclared 8° bound. The line has no supported circle fit, and the pan has no translation fit at all.

The main corpus separately retains 16 abstentions, three bounded positives and one conditional unscored blur fit. The preserved pre-guard wrong-K pan had a false 48.7197° arc; its corrected same-geometry interpretation abstains despite a descriptive arc candidate. This is why a fit residual is not treated as physical truth or an authenticity score.

## 10. Degeneracies and honest unknowns

The preserved wrong-K pan and rotation each had 66/66 reference pair configurations labeled PLANAR. Homography explained almost all essential-model support. Nevertheless, fixed wrong K produced a coherent nonplanar cloud, apparent parallax and stable false arcs. This demonstrates why cloud planarity, triangulation and fixed-parameter stability alone were insufficient.

Frozen `reference-off-homography-support/v1` now requires, for assumed/estimated K, a connected graph of registered translation cameras with at least the existing reference minimum of 15 matches per edge in **independent E inliers ∩ actual reference inliers ∩ complement of tested valid H inliers**. Missing/failed H is untested, never an empty set proving translation. It preserves raw poses, points and candidate fits and adds `calibration-homography-ambiguity` when discrimination is missing. An actual bound analyst calibration can instead support a conditional reconstruction, explicitly limited by its source/uncertainty; naming a mode cannot bypass authority. Every sensitivity variant records the same guard evidence.

Strict replays measured: wrong-K pan → insufficient evidence (arc candidate retained); acquired-calibration pan → rotation-dominant; acquired-calibration line → linear; acquired-calibration arc → arc-like. Removing only the new degeneracy from the saved exact pan and all five variants restores the false arc, proving the regression reaches the fault. The actual old/new pan camera and point arrays were unchanged. A saved assumed-K line had 17 qualifying edges but components 11+1 and conservatively abstains; a strong connected unknown-K behavioral fixture remains eligible. Bounded image-based proof now also exists: the completed main corpus produced qualifying sideways, reflective and moving-object cases under assumed intrinsics. Their exact scope and measured errors are recorded in item 8; these three cases do not remove ambiguity from other unknown-K inputs.

`intrinsicsStable` means solver-parameter stability. Fixed K has zero drift by policy, which is not evidence against zoom. The source caveats now flow into both standalone path and trajectory artifacts. Known-calibration reconstruction remains conditional; no physical focal-history recovery is claimed. The corrected main collection completed all twenty cases. Zoom, planar, low-parallax and the remaining adversarial conclusions are now measured below; the earlier stopped collection is retained separately.

**Complete v7 interpretation inventory:**

| Case | Descriptive candidate | Reported label | Reviewed scope |
| --- | --- | --- | --- |
| static | insufficient-evidence | insufficient-evidence | Abstain |
| pan | arc-like | insufficient-evidence | Abstain |
| rotation | arc-like | insufficient-evidence | Abstain |
| linear | linear | insufficient-evidence | Abstain |
| sideways | linear | linear | Bounded positive; physical/reflection scope retained |
| forward | insufficient-evidence | insufficient-evidence | Abstain |
| arc | arc-like | insufficient-evidence | Abstain |
| partial-arc | arc-like | insufficient-evidence | Abstain |
| general-curve | general-curve | insufficient-evidence | Abstain |
| zoom | linear | insufficient-evidence | Abstain |
| planar | linear | insufficient-evidence | Abstain |
| low-parallax | insufficient-evidence | insufficient-evidence | Abstain |
| repeated-texture | linear | insufficient-evidence | Abstain |
| reflective | linear | linear | Bounded positive; physical/reflection scope retained |
| moving-object | linear | linear | Bounded positive; physical/reflection scope retained |
| motion-blur | linear | linear | Conditional nominal linear fit; no physical per-frame accuracy score |
| rolling-shutter | linear | insufficient-evidence | Abstain |
| frame-drops | linear | insufficient-evidence | Abstain |
| low-overlap | arc-like | insufficient-evidence | Abstain |
| stabilized | general-curve | insufficient-evidence | Abstain (unstable) |

The v6 motion-blur report failed review because its provisional linear output omitted a universal model limitation. That original receipt remains unchanged and failed review; v7 does not retroactively repair it. Every new path and trajectory adds exactly: **“One pose per frame assumes a global shutter and negligible motion during exposure; exposure integration and rolling shutter can violate this model and are not detected or excluded by this analysis.”** The reanalysis comparison verifies all remaining output values unchanged.

This is an explicit conditional interpretation, not a detector for rolling shutter/exposure integration and not a claim that blurred images reveal true instantaneous poses. Rolling-shutter remains an abstention. The v7 review preserves the v6 report SHA and its blur failure, and independently cross-checks all 20 source identities and new receipts.

## 11. Forensic receipt identities

All 20 new v7 path receipts retain the exact listed v6 geometry ancestors. Full cases, experiment IDs, source-geometry hashes and both output artifact identities are in the reviewed manifest; these are new sealed receipts, not overwritten older records.

| Case | Retained v6 geometry receipt | new v7 arc receipt | NEW receipt SHA-256 |
| --- | --- | --- | --- |
| static | `65a7634e-c107-4f56-ab67-18b0188b7fc1` | `deedea42-5c3c-452b-b30d-cfd89422b82a` | `d26928a5e532b6f90fcb5389310b6120f04bfa9f1e37e7109adb2f42aff74237` |
| pan | `63b8bd5f-c9e1-4ac9-bc84-3d43d1c26ed9` | `fce306fb-698e-4b82-8f06-a0f528c806f1` | `09603cd8685624ab3115d25a7b62235e1cefd11fbeec1274faa20f29b61478a4` |
| rotation | `4e0c698f-adac-4487-83df-3c0150c8ad3a` | `ae43d8c3-5aa7-4c8c-a9e6-6ecd8ce1b115` | `031968c411bdcf8b5707117f29e5e46c13ba264cb525a688ce504b671c06a0e7` |
| linear | `0f094570-4f98-42ca-90a8-dfee594c5083` | `f714dfe6-6a8e-444f-9087-d36fc0e11263` | `1a655523e2951732c14bcdfdac3d7a11d2552172b8cd5bb23b3a7589ef8f4545` |
| sideways | `88afb680-0fb1-4d01-9d24-4dc6bb587f3d` | `19fbcff6-2080-4e32-b000-509ae42ce337` | `4adea8b61a04dd7ff10c7cb136646c3685d2f4b45e074d75cf23de030ff2dbd8` |
| forward | `57cceb78-79b5-4bd6-99f4-af6ef49bea92` | `da0684e9-1825-40b3-975c-d85024894045` | `92b12330ffeb7f2e9a4a548d73f51abb9328604b6c37d7a5941319096176279c` |
| arc | `470b2365-fd56-4a74-b175-d2e1b9c50359` | `f15cf400-de6a-482b-bcbe-30790c98a05d` | `4129ab4a60cfcf720c7ca473efa2941cad3dabfd958422a49f6fcef50143d997` |
| partial-arc | `3f4eb792-bdcf-46eb-ac65-06f8bd8f4162` | `12013cad-bc27-47f8-9bb2-7f2886a778a2` | `4273a6c386c7a32df08e257adb48de76b5f13185a62a9f8ff233d20699e43866` |
| general-curve | `0e5abfd9-93ee-49d8-92f4-3c581cd8ab8d` | `02fc29fb-82f9-4bcc-838a-e9e395fa68b1` | `95c0071d437f299e6a56f793c8375645b1f169c9766f39ef96b8541b6ca24211` |
| zoom | `d9a02ae9-2be1-4b7e-8b6f-ad29e2f726c2` | `4c7f72a4-0ea5-4475-9c53-ecb823994c54` | `892f1f67a7b7083a24fe494d4dd61857622b0222fc84939e168324a4934668f2` |
| planar | `912b8749-3e76-409b-b96e-24768fa89722` | `de56ea82-7dfd-41d1-92fd-6a9b34c58d6c` | `47a6c6aabcac112f91bfcb43e9ff9baee9938501821a04e90a1659020441d4b6` |
| low-parallax | `3f1dd522-f7d1-4821-abe2-badfa15fee1b` | `972e1d16-4ede-4ebf-80d6-bad099b06fbd` | `d2689398ec03f279ce2e2e65a8312bda11e4dec8671b8206e35489bc116eca3d` |
| repeated-texture | `71a0ad24-5e07-4280-815e-8564e616ba69` | `5ed8d930-506c-402c-9736-ae7aeb7832e2` | `2a178ddc3293ab050a1f7d000259031da76b3e6781eca6a5f6f88d8d2b4cff4f` |
| reflective | `59b0461a-a7b0-4c61-bc1f-a458ba6fab31` | `68ea6d6b-4a0c-4409-a690-4989d0213663` | `41824cb38cfddfc8ee9341835371c94df56f42423bb6acb77b453e44c2bb89a0` |
| moving-object | `f96443c4-cc0a-42ea-ae66-65ba3737dad0` | `34e51a3b-625d-4e69-84d3-6099919ecd3f` | `83b420e55ba1c438ca83198f5a8b6211184833515a49ecc4d95f5355936d5545` |
| motion-blur | `4fed253e-66f8-4f4e-bdda-2dca5c9a3a0d` | `e731af58-21d6-4a28-84cd-c27799086898` | `73b004b68536b060e2e69223c06c585b9e42e8b9a559eff1eb7885a6c93d9f8c` |
| rolling-shutter | `c00682a0-cdf0-4790-9f7f-10b47fd464d6` | `6c1788e5-0d3b-4b6d-98ae-21161c444043` | `de8328b8382590d4656b509cb9998014d95e460e7225054927569f6d6216cc4a` |
| frame-drops | `04726561-586c-426e-9d96-cbcfdc841943` | `5be5d0f1-acb8-426c-aaf7-bde09ac19fa7` | `266bf889d8cfe368a41f697423f05e6569195711a0ed8c942bf528bcaa9f795f` |
| low-overlap | `602e6b39-abd8-4219-9e12-1943670c8577` | `4e91135e-9189-4662-acd3-9f51d8952efc` | `2e625b796266b819294a4a7fb17b40cbdff6b1390eb4cb3e7fb4cbec7f7b1e8e` |
| stabilized | `6fcf3797-7f4b-4d74-98f3-96997444ba1a` | `5fbb37e2-bc7b-4ff3-a60e-8fb5c306501f` | `f48c1ced19aa99d12a4c648ca6c2b819c06d4460d6ff01320f46020479b323a5` |

### Fresh v7 control receipt identities

All entries below are complete fresh v7 receipts. Primary/repeat/source-mode separation is explicit; none borrows a prior v3 result.

| Case / role | Stage | Receipt ID | Receipt SHA-256 |
| --- | --- | --- | --- |
| calibrated-pan / primary | primary-geometry | `3fd40c2b-b5d8-45c6-a717-0d8120505ed2` | `df7926da40f58673c0740ef1f395343619e604b01713608371966c7563082ee2` |
| calibrated-pan / primary | primary-arc | `e436e005-f08f-48c3-acc4-3fbb072ada61` | `7e13e3b73f73d5be11e78e71640b730ae635cac0e4ede1b1974c65099f9d7f7a` |
| calibrated-pan / repeat | repeat-geometry | `0badcd07-893b-4988-a700-7789782d15c2` | `fe6d11ee0f0e1ae27b6d6dbe54558c035c26bba063b8653451983ec11fb13a00` |
| calibrated-pan / repeat | repeat-arc | `421bfab6-3035-4033-8bc4-72aa447b069d` | `42afc94f5e8d03cc894a14df58ef0ed96544b96a6e11c33178607ed6ff7e9e4f` |
| calibrated-linear / primary | primary-geometry | `2dadc302-17f3-4211-b886-53b1ed104681` | `31b8b8bbc85cd9accba78d75e79c654bbe9aa11fa1b226a5ff546e129b81dbfd` |
| calibrated-linear / primary | primary-arc | `af201914-89e9-41ff-8248-a7b7c2bcc9e8` | `af52f0db4c6a00c2061a2a6f6c003d319f8eba9ccb9ade3c5bfe98ac8fc71014` |
| calibrated-linear / repeat | repeat-geometry | `76fbb98f-a91c-4d18-b125-b67cc4db4e76` | `682946d1f384e9a4c439709e9068aa9ec46c2738d2c59828bc513bd68b1cba05` |
| calibrated-linear / repeat | repeat-arc | `51f452e0-11e4-4440-9cd9-3247dcf939ff` | `f144d07278c270c0d9fe5562d2fe46e97fdb9fd108e15606694c77ad6ff25fdc` |
| calibrated-arc / primary | primary-geometry | `7532d809-a89b-4624-967e-665c2ae4ac7f` | `01c5553a814bc9fe87e2862f73db80e5b1617df11e29c1e926f3e5ef0bc13a58` |
| calibrated-arc / primary | primary-arc | `784b2caa-8baf-4368-8dbc-311a36e5ce97` | `881236938d36c67d8b987770be77c64661b0b928ad837a2712814288c91848c9` |
| calibrated-arc / repeat | repeat-geometry | `e2543abf-423e-4aa9-acd3-ba1df7c6fd81` | `b3f7540636b3f1eb9dcceee8856ee2e14d43f49e8f4e4acf938aab9c2e8b382a` |
| calibrated-arc / repeat | repeat-arc | `a9e0a3e2-0a89-44a1-b90d-23dcd43a378b` | `c4352e71ef82dd8b885182e84673efaa0ca9b4623723132304be24d65029ef1c` |
| photos-linear / ordered-images | ordered-images-geometry | `67ad223a-7677-4260-813a-b79c17e2dd6f` | `7a254a4545dc5e619ef60d355408049dbaec8878fdc27f4959da83729ed04478` |
| photos-linear / ordered-images | ordered-images-arc | `099f344f-8d9c-491a-9e9f-8451417b1022` | `0e06b64f7270c9fb8ab079efa29b12bc9dd2dcb26675456df2ae3dd5ceaa5074` |
| photos-linear / unordered-images | unordered-images-geometry | `1b5ba8f6-bbea-4a8c-aa4d-572f63986e3f` | `5d688b958e786cf6d4477a14da36e064a9bb967d9a08f9663f277b4e5148d715` |
| photos-linear / unordered-images | unordered-images-arc | `84e278f1-7fd3-45f1-98e8-9fa5a4b08122` | `dba28bfb8a4c976a28c04bcfccf78216fd8c2d4f62c3d0a8983259a2cb5a9525` |

Preserved failures: initial strict arc discovery receipts `c0a7de4d-cfa9-4524-ae15-9516956b00d5` (static) and `e91ecec1-2f87-42ed-8358-3ef7a5f94826` (pan); pre-guard wrong-K false-arc receipt `7c8cd465-1044-4b99-a478-fa25b60d8e61`; original v6 blur scope failure remains under its old receipt and review. No historical receipt was rewritten to resemble a correction.

## 12. Evidence locations and immutable proof references

| Location | Purpose / identity |
| --- | --- |
| `/tmp/forensics-f4-dependency-final-v7-notes.json` | Final active registry plus full principal pins, resources, prior proof references; v4 snapshot preserved |
| `/tmp/forensics-f4-live-registry-v7.json` | Actual active implementation/environment, eight healthy analyzers |
| `/tmp/forensics-f4-source-freeze-v7.json` and `/tmp/forensics-f4-deployed-source-v7.json` | All 51 final changed source paths frozen and deployed byte-identical; exact SHAs in item 5 |
| `/tmp/forensics-f4-build-identity-v7.json` | Actual acquired evidence binds production build/context; no guessed final commit |
| `/tmp/forensics-f4-old-receipt-v7.json` | Parent verified parsed historical receipt payload unchanged; saved response SHA `16e6317286d78f8aedc65a6c9bff9bd514fc75d00acf480e005be40aff6d9394` |
| `/tmp/forensics-f4-core-live-v3/run.json` | Complete 20 source cases under v6; SHA `958c3e78b488bbdaeb09b24e937e3d49fb311efea8a85352cb131721eb67e43a` |
| `/tmp/forensics-f4-path-reanalysis-v7/run.json` | Complete 20 new path analyses; SHA `cb0b2ed787f65bcedb88c282537c63ff469b652e6c97c8bf683f54bcbb9890cd` |
| `/tmp/forensics-f4-path-v7-gate-review.json` | Independent exact reanalysis/ancestry review; SHA `d531c9e1e24ed67b0c386180227330d4d048981a5d1f3e0489ee43f2afe70ef6` |
| `/tmp/forensics-f4-core-v3-gate-review.json` | Preserved v6 scientific review including blur failure; SHA `5a5eeda99aff2098bca8fe106575e3f7ad08a64635e4706f3a32d9c163fa7748` |
| `/tmp/forensics-f4-http-controls-v2/run.json` | Complete 36-stage current controls; SHA `4677f02478836c8cd5e426045e9978126f40c7d7a0fbac92815f9a7e2c5fe0fc` |
| `/tmp/forensics-f4-controls-v7-gate-review.json` | Final 8/8 bounded controls and 3/3 repeats; SHA `1002324c87ba2af1578622c7848d3970e2476366debbc044b3e4eb0153828545` |
| `/tmp/forensics-f4-http-controls/run.json` | PRIOR v3 36-stage controls/repeats/photo modes |
| `/tmp/forensics-f4-read-latency-summary.json` | Three GET-only recoveries and unresolved transport cause; SHA `b1503e1d85cd2767c177bec4eb8e51f35b6e9392ed4162474b269d5a2df65501` |
| `/tmp/forensics-f4-capsule-v6-v7-diff.json` | Exactly geometry_math.py size/SHA changed; all other capsule content unchanged |
| `/tmp/forensics-f4-core-live/run.json` | Preserved initial loader failure collection |
| `/tmp/forensics-f4-core-live-v2/run.json` | Preserved stopped wrong-K collection, not a completed pass |
| `/tmp/forensics-f4-core-intrinsics-review.json` | Actual competing-model diagnosis; SHA `c00e2cbd704ae4f9575fe19717a16c1fb6552791ca87f9ee5a2d434f8ae543b3` |
| `/tmp/forensics-f4-unknown-linear-recovered/` | Sealed scene/solver/sensitivity/receipt copied with exact HTTP artifact hashes |
| `/tmp/forensics-f4-reference/ambiguity-guard/summary.json` | Frozen strict image/arc replay and guard mutants; SHA `ff9dc2af49d2aa9e825d8a2f76b768e9eea89d27aae3eeffadfc9c7d7d97441c` |
| `/tmp/forensics-f4-reference/arc-loader/proof.json` | Strict before/after import failure proof; SHA `3bf375c1aea8baf09e810ae877f9985d8096807214dd98a16ab290e0710b6123` |
| `/tmp/forensics-f4-reference/ba-record/reference-proof.json` | Actual reference API BA snapshot/residual proof; SHA `1832a28b7ae77c5cfaf02fc8ff89a5bc6b75b3aa72ea7a00440c1a1112d4f309` |
| `/tmp/forensics-f4-reference/ba-record/image-summary.json` | Actual whole-image line/arc BA records; SHA `3d20472bf5e94065e9bb33a84a95f1384a9edb8826517d4160a4f125613afc04` |
| `/tmp/forensics-f4-corpus-qualified-inputs/` | Frozen public synthetic images and private qualification-only ground-truth manifest |

The `/tmp` paths above identify the working evidence sources. Their durable copies, exact byte lengths, SHA-256 hashes and versioned destinations are mapped by the private archive manifest below. Earlier failed receipts, reviews and manifests remain unchanged. Runtime evidence and media are outside Git.

### Final F4 offline export verification

Both exports included originals, omitted none, and passed their standalone offline verifier. Independent review `/tmp/forensics-f4-export-v7/independent-review.json`, SHA `294e6a76ea849c49859ef7c077d9ccd62bb6aafaf08876ea5ee519a358989008`, reran the trusted verifier and checked both receipts and their ancestry; the pair includes all seven F4 analytical siblings. This establishes integrity relative to the export package, not source authenticity, trusted time or legal custody. `/tmp/forensics-f4-export-v7/exports.json` SHA `1884d51c4034bf37b6affe0ee6beae21a087bc99c2346bb166b935727f2470c2` retains exact HTTP requests/responses and verifier stdout.

| Export | Export ID | Bytes | Archive SHA-256 | Verified files |
| --- | --- | --- | --- | --- |
| Arc/path | `79fd19d1-b5ac-4646-b4fb-3c6ab2e87d9d` | 20,080,640 | `32f68d7f0bd4bdcbd587a4f11bdfffe06cdecde611ff47cf06e58dd7d578471d` | 42 |
| Geometry | `69ce3f80-c69d-456a-8141-8732ac3b9b79` | 40,222,720 | `ce7d633e2dc1c76453d63b11245be7188f07708d6b9ebcce6b0f60e24102bc3f` | 44 |

Arc receipt SHA is `881236938d36c67d8b987770be77c64661b0b928ad837a2712814288c91848c9`; geometry receipt SHA is `01c5553a814bc9fe87e2862f73db80e5b1617df11e29c1e926f3e5ef0bc13a58`.

Final resource-state witness `/tmp/forensics-f4-pre-delivery-resource-state.json`, SHA `396f6b4c8e33f2732c08e53e6a7027729fec023a13e7c13f44ee5ef1757bff29`, records an empty queue and null busy job; it is a timestamped read, not perpetual-idle authority.

Durable archive: `<private development evidence>`. Paths in the following list are relative to that private archive; resolve them on the qualifying workstation.

- MANIFEST-005.json (`MANIFEST-005.json` under the private archive), SHA-256 `c5a465b184160754ca68efb2866490c4e40b2ec2bd6b5c19f3745bf0dcf0a3a3`: **3,654 evidence files / 2,132,285,978 bytes**, each independently rehashed after copying, with file and directory fsync. Previous manifests remain unchanged. Private file/directory modes are 0600/0700.
- Final A–J gate record (`forensics-f4-final-gates-v7.json` under the private archive), SHA `fe08515b9cdbb9e759e532deb1afb3f5548665b21740e4a074566b73bbdd846d`.
- Final control review (`forensics-f4-controls-v7-gate-review.json` under the private archive) and 20-case reanalysis review (`forensics-f4-path-v7-gate-review.json` under the private archive).
- Export index (`forensics-f4-export-v7/exports.json` under the private archive) and independent export review (`forensics-f4-export-v7/independent-review.json` under the private archive).
- Camera/path view (`forensics-f4-browser-arc-v7/08-camera-path-fits.png` under the private archive), line versus arc (`forensics-f4-browser-arc-v7/09-line-versus-arc.png` under the private archive), and feature/point view (`forensics-f4-browser-arc-v7/04-feature-point.png` under the private archive).

The archive checkpoint records `QUALIFICATION_EVIDENCE_COMPLETE_LOCAL_DELIVERY_PENDING` because it was frozen before this report and the local commit. Its status is historical and is not rewritten. The separate post-commit delivery record in item 16 binds the final commit/report to this exact manifest without a circular hash.

## 13. Diagnostic screenshots / interaction evidence

Fresh v7 arc proof is `/tmp/forensics-f4-browser-arc-v7/checks.json`, SHA `54040e49ea6cdbb8b7dd0890212dc7500b76b894396902eabab076de17dbb99e`: **30/30 checks passed**, with all intended controls available. Arc receipt `784b2caa-8baf-4368-8dbc-311a36e5ce97`, receipt SHA `881236938d36c67d8b987770be77c64661b0b928ad837a2712814288c91848c9`, geometry SHA `ab201fa66482294c5afd7c4dac62ef3069a53eb3d128bfd5e1eb5f876d47bd49`. The viewer shows 12 cameras, 1,816 sparse points and 11 time arrows; features/source/timing match sealed artifacts. Feature 2 selects point 1119; all five match filters and independent line/arc overlays passed. The universal model caveat is retained. The viewer owner opened screenshots `01`, `03`, `04`, `05`, `08`, `09`; root opened the pan initial view and arc feature/point, path-fit and line-versus-arc screenshots. `/tmp/forensics-f4-root-viewer-review-v7.json`, SHA `96d928c3a9a0073a228421b9d22ee70b210628b76e2a0e1aa566cb8a705a55cb`, records the scoped visual PASS. Screenshot filenames and exact hashes are in the saved check report. No new browser run or image claim was manufactured for this document.

Fresh v7 pan proof is `/tmp/forensics-f4-browser-pan-v7-verified/checks.json`, SHA `953ce01ab2f551bd3d7ba77f56bc52ced2d3d6d1aa5e5ed3b24028bf7e405801`: **28 checks passed**, no JavaScript exceptions/API failures/mutations. Case `a9c242eb-ea65-4d50-9421-8c2727f9c485`, arc receipt `e436e005-f08f-48c3-acc4-3fbb072ada61`. Actual report and trajectory hashes match sealed outputs. It shows 12 registered orientations, 12 translation gaps, zero centers and no invented 3D path. Source-frame changes, exact aspect/timing, match filters, orbit/pan/zoom/reset and visible scope were checked. Screenshot hashes are listed in that report; `01-geometry-initial.png` SHA `850e47e7ae4d0c5861b34ddedda8e99081e72bcc5d363bc5acf131f8db748174`.

Its `partial` status is honest: no triangulated points or line/arc fits exist in pure rotation, so their interactive checks are inapplicable here and are now covered by the completed arc viewer proof above. It is not a failed null-center check. The viewer owner/root supply the visual review; this document adds no new screenshot inspection claim.

Historical wrong-inference/calibration contrast remains at `/tmp/forensics-f4-browser-false-arc-preserved/`; it is not relabeled as a passing view. The final current proofs above replace older passing screenshots for Gate G.

The diagnostic viewer uses normalized artifacts and receipt-bound display URLs. Orbit/pan/zoom/reset, frame/camera selection, points, accepted/rejected matches, line/circle overlays, exact times and gaps are functional. Visible subsampling is labeled and does not delete full artifact evidence. Fresh v7 pan and arc checks cover their respective applicable scopes; Gate G is satisfied by the combined evidence above.

## 14. Known limits

This is reference-based, bounded static-scene geometry, not proof of physical scene truth, media authenticity or a generated/real classifier. Monocular scale is relative; no metres, physical speed or external scale anchor. Only PINHOLE is offered. Unknown focal history, planar/rotation ambiguity, repeated texture, reflections, moving foreground, blur, rolling shutter and digital stabilization can invalidate physical interpretation. Strong photometric or reprojection fit cannot eliminate those alternatives. Even a calibrated result is conditional on the acquired calibration claim and static-scene model.

The twenty-case renderer is bounded synthetic qualification, not broad real-world validation. Thresholds are provisional and explicit. Descriptive fits can survive an insufficient-evidence result; they must not be read as endorsed motion. No hidden per-frame focal optimizer was added, and no thresholds were relaxed to fit the known positives. Strict caps can cause an honest bounded failure rather than a partial silently truncated model. Internal mapper diagnostics unavailable through the pinned API remain unavailable.

No Gaussian splatting, custom CUDA, production Location promotion, synthetic-media classifier or commercial/legal compatibility determination is included. No 5090 work was required. Main twenty-case collection and exact new v7 interpretation review are complete with the scoped outcomes above. Fresh controls/photo modes, viewer and offline exports are now complete. The final evidence archive and local delivery record retain those exact scopes.

## 15. STOPs preserved and resolved without concealment

1. The initial strict arc process could not discover `geometry_math` by module name because the containing directory was not granted. Failed receipts and completion sentinel were retained. A minimal explicit loader reads the already-pinned exact file; no directory grant or unsandboxed fallback was added. Actual before/after entry regression is part of ordinary discovery.
2. The next collection exposed wrong-K pure pan/rotation as false arcs despite stable sensitivity. Root stopped collection, let the admitted job settle, retained the old receipts/artifacts and corrected model-ambiguity handling. The new guard preserves the candidate solution while withholding the unsupported physical inference. The corrected v6 source collection is now complete; its interpretation is preserved and separately reanalyzed under v7.
3. Review then found source-calibration/focal caveats missing from standalone path/trajectory. v4 activation was superseded; exact caveat propagation and near-plot UI scope were added without numerical/threshold changes. v6 activation and its receipts remain preserved; v7 is now current.
4. Existing-environment provisioning could have re-pinned changed dependency bytes; complete lock-bound installed-file verification now refuses unknown/modified prefixes. This is not permission to relax the sandbox or treat arbitrary binaries as qualified.

5. The completed v6 review then identified the motion-blur single-pose scope omission. No ground-truth detector or solver tuning was inserted. A general limitation was added in `geometry_math.py`, and 20 new v7 path analyses were verified to differ only by that caveat. Original v6 receipts and failed blur review remain immutable. No per-frame physical-pose score is assigned to blur or rolling shutter.
6. Three collector READ transport interruptions safely paused the chain. Root recovered existing accepted/succeeded attempts through GET-only resume; no repeated admission or HTTP refusal was reported. The old logs retain the generic `Read unavailable` message but not the underlying exception detail, so cause remains **UNRESOLVED**. Independent five-minute observation made 30 case GETs: all HTTP 200, median 35 ms / maximum 160 ms, including the third interruption window. This does not rule out transient failures or a different failing endpoint. Next journal returned no entries for 22:34–22:46UTC. No network diagnosis, settings change or service restart is claimed.

There is no unresolved need to weaken kernel isolation. A new guardian refusal remains a stop, with no alternate engine, repeated admission or hold clearing. The acceptance gate still belongs to reviewed final evidence, not a green unit test or a healthy registry.

## 16. Final local commit

Local delivery title: `feat(forensics): qualify F4 camera and scene geometry`. The full SHA, branch, report hash, manifest hash and final tracked/untracked state are recorded after commit in F4-LOCAL-DELIVERY.json (`F4-LOCAL-DELIVERY.json` under the private archive) and returned to the owner. The original report was committed at `84bcc6c2ab2361efe18913c6c5787a4467321abc`; its archived bytes and hash remain unchanged by the later documentation-only correction. It is local only; no push or merge. The deployed runtime remains the already-qualified exact source snapshot; a metadata-only rebuild was unnecessary.

## 17. Exact recommended F5 prompt

The following is a proposed next brief, not permission to start F5 before F4's gates are complete:

> Proceed with FORENSICS LAB F5: Gaussian scene representation, only after the recorded F4 exit gates A–J have passed and its local delivery commit and evidence index are finalized. First reconcile the actual checkout, serving build, queue/guardian state, and exact qualified F4 source/receipt/artifact hashes.
>
> Build F5 as a separate versioned capability. Consume the qualified F4 frame lineage, masks, camera poses, intrinsics, coordinate convention, relative scale, support and limitations. Unknown or insufficient F4 cameras must remain unknown; do not silently repair them during appearance fitting. Separate Gaussian appearance optimization from camera estimation. If camera refinement is explicitly tested, preserve the original F4 cameras and make the changed poses a separately named experiment and receipt; photometrically refitted cameras must never masquerade as F4 truth.
>
> Begin with a pinned, locally provisioned reference implementation and an explicit dependency/license/ownership matrix. Distinguish the original 3D Gaussian Splatting reference implementation's terms from low-level libraries such as gsplat; do not assume shared algorithms imply identical licensing or ownership. Preserve the F1–F4 byte, provenance, isolation, resource, cancellation and immutable-evidence contracts.
>
> Declare exact training and held-out source views before fitting. Bind all source bytes, selections, solver versions, seed, options and actual resource measurements. Report training photometric fit, held-out-view generalization, geometry consistency and failure cases separately. A good image fit is not a physical-geometry or authenticity certificate. Keep uncertainty, scale ambiguity and unsupported cases visible, and retain failed runs.
>
> Use the existing Cockpit HTTP admission, worker, guardian, heavy reservation, Stop owner and artifact/receipt pipeline. No direct GPU submissions, second claim loop or direct runtime-data writes. Do not implement custom CUDA, promote results into production Locations, add a synthetic-media classifier, or start another milestone. If GPU execution is needed, declare the bounded workload and use the existing residency and job owners.
>
> Deliver the normalized Gaussian artifact contract, a reproducible bounded reference baseline, exact dependency hashes and qualification evidence, held-out and geometry results, observable viewer behavior, known limits and a local-only commit after required gates. Stop with the F5 delivery report; do not push or merge.
