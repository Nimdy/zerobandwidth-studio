# Forensics test infrastructure on the DGX Spark (#51)

Stabilization phase S2 makes `npm test` on the Spark reproducible. The fix runs each test under the interpreter production runs its code with, instead of installing packages or weakening a test. No analyzer, receipt, verifier, measured value, frozen pin or production runtime changes.

## How the checks run

```sh
python3 scripts/forensics-test-env.py provision    # once per Spark
FORENSICS_TEST_PYTHON="$(python3 scripts/forensics-test-env.py verify --print-python)" \
  COMFY_DIR="$HOME/work/zb-studio/ComfyUI" npm test
```

Production runs Forensics Python under two interpreters, and the tests now follow it:

| Interpreter | Production | Tests |
| --- | --- | --- |
| System `python3` (3.12.3, standard library only) | the native service (`forensics-runtime-v1/venv`) | the service share of `forensics-server/tests`, and every runner that spawns `python3` for service code |
| `FORENSICS_TEST_PYTHON`: the frozen F4 geometry environment (CPython 3.12.14, NumPy 2.5.3, Pillow 12.3.0, pycolmap 3.13.0) | geometry and spatial-CPU science (`forensics-geometry-v1/env`) | the science and geometry shares of `forensics-server/tests` and the runners whose Python needs NumPy; since 2026-12-12 the tests that need pycolmap itself run in the Spark qualification lane (`npm run test:spark`, below) |

**The test environment.** `scripts/forensics-test-env.py provision` builds the environment into `~/.local/share/zerobandwidth/test-envs/forensics-geometry-v1`:
- It runs the repository's own provisioner (`forensics-server/provision_geometry.py`) on the committed lock (`forensics-server/geometry-tool-lock.json`).
- It works offline. Each of the lock's 191 hash-pinned archives is copied from the production geometry root's downloads and re-verified against the lock before use.
- It writes nothing under the production environment, its capsule or the service.

`verify` re-checks the installed files against their installation witness and prints the interpreter path. On 2026-11-03 the test copy matched production's witness:
- **Files:** the same 29,702 paths, modes and symlinks.
- **Bytes:** every byte difference is conda's relocation of the installation prefix. This includes text files, padded strings in binaries, and conda's own record of those relocated files' hashes.

**Why two interpreters, not one.**
- **System `python3` lacks NumPy.** Moving the service tests onto an interpreter with NumPy would hide an accidental `import numpy` in service code, which the production service would hit.
- **The frozen environment lacks `os.memfd_create`.** Its CPython build does not provide it, and service code needs it.

**`forensics-server/tests`** is split by `forensics-server/tests/interpreter_share.py`:
- `science-interpreter.json` lists the modules that need NumPy or Pillow to import, plus `test_spatial_gpu_output_reread`, whose NumPy test would otherwise skip. That is 28 modules.
- Every other `test_*.py` module (52) runs on system `python3`.
- A listed module that does not exist is refused, and a test proves that the two shares cover every module exactly once.
- Without a NumPy interpreter the science share fails and names what is missing. It never skips.

**ComfyUI.** `COMFY_DIR` names this rig's ComfyUI checkout: v0.45.0 since 2026-11-11 (v0.34.0 before). The Lab node packs were re-ported to v0.45.0 on 2026-11-11, so cockpit-taps' byte-identity guard and the attention packs' pinned sources match it; a tree that predates the port fails against it by design, refusing rather than measuring on code it was not reviewed against. The v0.34.0 root is retained at `~/work/zb-studio/ComfyUI-v0.34.0-20261111` for rollback. The cockpit-taps and Prism tests run against it read-only (`PYTHONDONTWRITEBYTECODE=1`, `CUDA_VISIBLE_DEVICES=""`). The test default `~/ComfyUI` does not exist here.

**Test trees.** Export a tree with `umask 022`. The Spark shell's 0002 leaves sources group-writable (664), and the spatial candidate bundle refuses a group-writable source by design. Three tests failed for that reason alone on the first baseline tree.

## Baseline and corrections

Baseline: `npm test` on main `882cbea` (tree `2f57269e`), npm launcher, no test interpreters set. 9,176 tests, **36 failures**, 0 skipped.

| Cause | Tests | Disposition |
| --- | --- | --- |
| ComfyUI venv selection | 7 (`cockpit-taps-node-pack`, `lab-prism-*`) | `COMFY_DIR` set to the rig's checkout |
| NumPy missing on system `python3` | 19, plus the Python composite | science interpreter (above) |
| Calendar-dependent test (`lab-flight-seal`) | 1 | **Test defect, fixed.** The seal records the UTC offset at sealing time, and the test sealed at the wall clock. It expected September's -240 and has failed since DST ended on 2026-11-01. It now seals inside its September fixture window. |
| F5 frozen Lane A and protocol pins | 9 | **Not changed:** owner decision in #18 (below) |

Two defects that had been hidden came to light while running the science share:
- **The sealed D2 cameras were never found.** `test_spatial_coverage.py` and `tests/forensic-f5-pr2-coverage.test.mjs` looked for `cameras.json` under `qualification/forensics-f5-reference-reconstruction-20261004/`. The retained root has always been `~/.local/share/zerobandwidth/forensics-f5-reference-reconstruction-20261004/`, the path `research_scene.py` and `lib/forensics/research-scene.ts` already use. Its `cameras.json` carries the sealed SHA-256 `8d2bed88…`. So five D2 coverage tests skipped and one JS assertion block returned early, silently. Both defaults now name the retained path.
- **`test_spatial_gpu_output_reread` skipped its NumPy test** under system `python3`. It now runs on the science interpreter.

## Result

Same Spark, the same command with the two interpreter settings, on a tree exported with umask 022: 9,191 tests, **13 failures**, 0 skipped. The two Python shares ran 578 tests (service) and 369 tests (science) with no skip. Before this change the science modules never loaded on the Spark.

Deliberate mutations prove the new guards:
- **Partition coverage:** a stale entry in `science-interpreter.json` and a runner that drops one module both fail the coverage test.
- **Science share:** without a NumPy interpreter it fails and names the missing package.
- **Flight seal:** sealing in January fails its offset assertion.
- **D2:** a missing explicit D2 file fails the D2 coverage test.

## What still fails, and whose decision it is

All 13 remaining failures belong to the deferred F5 spatial research lane (#18). Making them pass would mean rewriting frozen qualification pins or running authorized GPU or research work, so nothing here touches them:

| Group | Where | Why it fails | Needed |
| --- | --- | --- | --- |
| Lane A and frozen-source pins | `forensic-f5-capacity-d2`, `-pr2-coverage` (P), `-pr3-gpu-child`, `-pr4-evaluate`, `-pr5-cuda-sandbox` ×2, `-pr5-probe` (D, J), `-pr6-harness` (O); in Python: `test_spatial_gpu_v2`, `_pr5_probe`, `_qualification`, `_gpu_output_reread`, `_gpu_cuda_sandbox`, `_gpu_ptxjit_rlimit` | The F5 qualification seals the bytes of `lib/forensics/execution-server.ts` (`5696d8b7…`, now `274d787a…`) and `forensics-server/protocol.py` (`47a12053…`). Mainline analyzer work has since changed both. | An owner decision in #18: re-qualify F5 on the GPU, or retire its frozen lane. **Do not re-pin.** |
| Capacity child bootstrap | `test_spatial_capacity` (import), `test_spatial_gpu_capacity_probe` ×8 | The production F5 code itself (`spatial_gpu_capacity_probe.py`, `spatial_gpu_capacity_child.py`) pins `protocol.py` and `spatial_gpu_runtime.py` and refuses to start against the changed files. That is correct fail-closed behaviour. | As above |
| Stale F5 test fixtures | `test_spatial_registry_availability` ×20, `test_spatial_gsplat_wiring` ×2 | **Registry:** its capsule fixture predates the derived Python tools. It lacks `readDirs`, its `c2pa` template is not the admitted interpreter, and it expects 14 CPU analyzers where the registry now has 25. This corrects #51's earlier attribution to "spatial capsule not granted". **gsplat:** a `SimpleNamespace` with no `request`. | A fixture rewrite owned by #18 |
| Research authorization and environment | `test_research_scene_checkpoint`, `test_research_browser_asset` | **Checkpoint:** needs the explicit `FORENSICS_RESEARCH_CHECKPOINT_CPU=1` opt-in and the retained checkpoint. **Browser asset:** needs the research `torch` environment. | Research authorization (#18) |

Status on 2026-11-23: the registry and gsplat rows were stale fixtures of supported behaviour and are repaired; every other row is recorded in the research suite below.

## The research suite (2026-11-23)

The owner's F5 disposition of 2026-11-23 keeps F5 EXPERIMENTAL / UNQUALIFIED: no frozen pin is re-pinned, no scientific constraint or evidence changes, and no failing test is deleted or weakened. The 13 failures of the latest full suite (integ195 on tree `4aeba480`, deploy 193: 10,735 tests, 0 skipped) are eleven F5 qualification freezes and the two Python composites. The eleven have one cause: four shared files the F5 lane pins (`protocol.py`, `execution-server.ts`, `analyzer-registry.ts`, `spatial_gpu_runtime.py`) changed first in `3f65d70` and again in later Forensics features, while every F5 source still equals its pin. The two composites were also a harness defect: one assertion over hundreds of supported tests and the F5 modules together, so any new supported regression in either share was hidden behind a test that was already red. Inside them were that same pin drift, the two stale fixtures and the two research-environment tests of the table above.

The lane now runs apart from the supported product, unchanged:

```sh
FORENSICS_TEST_PYTHON="$(python3 scripts/forensics-test-env.py verify --print-python)" \
  COMFY_DIR="$HOME/work/zb-studio/ComfyUI" npm test                 # the supported product: zero failures, zero skips
FORENSICS_TEST_PYTHON="$(python3 scripts/forensics-test-env.py verify --print-python)" \
  COMFY_DIR="$HOME/work/zb-studio/ComfyUI" npm run test:research    # the frozen F5 lane, compared with its record
```

- **Node:** the seven F5 campaign files moved by `git mv` to `tests/research/`, changed only in the path anchors the move requires. `forensic-f5-bounded-v2-contracts` and `forensic-f5-v3-admission` pin no frozen state and stay in `npm test`.
- **Python:** `forensics-server/tests/research-modules.json` names the ten modules that pin frozen F5 state or need a research environment. `interpreter_share.py` crosses it with `science-interpreter.json`, giving four shares that cover every module exactly once. Measured on the Spark on 2026-11-23: service 49 modules (555 tests), science 23 (228), research-service 4 (31), research-science 6 (145); the two supported shares print `OK`.
- **Spark qualification lane (2026-12-12, owner).** pycolmap 3.13.0 is pinned for linux-aarch64 only, so the public x86_64 CI cannot run the tests that import it, and the suite forbids skips. `forensics-server/tests/geometry-interpreter.json` names the two science modules that import pycolmap (`test_geometry_incremental`, `test_geometry_point_errors`; measured: under a plain CPython 3.12 with NumPy 2.4.4 and Pillow 12.3.0 the science share fails only those two imports). They form a fifth share, `geometry`, run by `tests/spark/forensics-python-geometry.test.mjs`; with `tests/spark/forensics-geometry-localize.test.mjs` they make up the lane `npm run test:spark` (`scripts/run-spark-suite.mjs`, `tests/spark/manifest.json`), mandatory on the Spark. The science share (NumPy and Pillow only) stays in the portable `npm test`. `tests/forensics-python-service.test.mjs` holds the five shares to every module once; `tests/spark-lane-manifest.test.mjs` fails when a portable share imports pycolmap or an interpreter-dependent test sits in neither suite.
- **The record:** `tests/research/EXPECTED_FAILURES.json` lists 13 node failures by file and exact test name and 20 inner Python results by unittest id. Each entry has a class (`f5-qualification`, `historical-contract` or `harness-environment`), the commit that first turned it red, its cause and its disposition. The runner prints every recorded failure by name and exits non-zero on any drift: an unrecorded failure, a recorded test that passes or fails differently, any skip, todo or cancellation, a listed test that did not run, or missing Python results. A recorded failure is not a pass.
- **The boundary:** `tests/research-suite-boundary.test.mjs` runs in `npm test`. It holds the closed membership of both lists and the recorded bytes of every research file and module, and checks that each moved file still reproduces its baseline blob once its path anchors are undone.

Repaired as supported behaviour, fixtures only, with no production change and no assertion loosened:
- **`test_spatial_registry_availability`** guards the registry action behind `/api/forensics/analyzers`. Its CPU tool records gain `readDirs: []` (required by the derived owned tools since `064b846`). The admitted stdlib interpreter is modeled by the fixture's pinned interpreter record (the endpoint tool admits only `PYTHON_SHA256`, since `1bc4c3e`). The count is 25 analyzers, all 22 CPU analyzers are checked, and the full-qualification loop names the three analyzers it was written for (`research-scene-render` joined `GPU_ANALYZERS` in `3f65d70` and has its own admission). Six deliberate mutations turn it red.
- **`test_spatial_gsplat_wiring`**: the owner mock carries the `request` that `run_gpu_command` has read since `3f65d70`. A probe proves the mock reaches the real branch.

Recorded red, unchanged, until the owner decides (#18): the Lane A and frozen-source pins, the capacity child and probe pins, `PR5 D`'s profile pattern, the three historical Lane A projections in `test_spatial_qualification` (`historical-contract`), and the two research-environment tests (`harness-environment`).

## The isolated Forensics CPU gate

The reviewed fence (`isolation.py` `a713396f`, unchanged) reads only its task root. So the science interpreter and the sealed D2 cameras are passed in as verified private copies: `FORENSICS_TEST_PYTHON` and `ZB_TEST_FORENSICS_D2_CAMERAS`. In strict mode the D2 file is hash-checked, and a missing file fails rather than skips.

Over `tests/forensics-*.test.mjs`:
- **main:** 646 of 647 pass, 0 skipped.
- **this branch:** 647 of 649 pass, 0 skipped. The two Python shares fail.

Inside them are the 42 F5 subtests above and 21 more. The 21 test real kernel controls that the CPU fence denies on purpose:
- entropy devices, Unix sockets, `/dev/shm` and Landlock `/`;
- the GPU devices for the CUDA sandbox tests.

All of those pass under the npm launcher. They are the fence's legitimate refusals, so the fence stays as it is, and the npm launcher run above is the acceptance run for them.
