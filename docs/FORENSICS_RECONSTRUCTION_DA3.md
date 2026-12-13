# DA3-BASE as an isolated, Apache-only learned-estimate provider (issue #18)

**Status (2026-12-11): prepared, not run on any photograph.** The environment is built, the weights are verified, and
the network was constructed on the CPU with its weights loaded. The owner approved the four TUM runs of the
[GPU proposal](FORENSICS_RECONSTRUCTION_DA3_GPU_PROPOSAL_TUM.md), to go through the governed GPU job path. The approval
is conditional on showing that the six checkpoint names DA3-BASE lacks cannot influence any retained output, and §5a
records that proof. The only forward passes so far are a CPU verification on a synthetic two-view input. Whatever DA3
produces is a **learned estimate**: not a measurement, not qualified geometry, not authenticity evidence, and it
grants no F5 camera authority ([FORENSICS_F5.md](FORENSICS_F5.md)).

The owner's decision, 2026-12-10, verbatim: "Approved to prepare the direct Apache-only inference route with an import
guard. Verify the exact pinned source, model weights, imported components and dependency licences. The guard must
prevent restricted components from being loaded. It must not be used to conceal or bypass applicable licensing
restrictions. If the required execution path is not permissively licensed, stop and report the exact dependency. Do
not initiate a rewrite campaign. Keep DA3 in an isolated provider environment. Prepare a bounded comparison using the
existing frozen TUM subsets of 16, 8, 4 and 2 photographs. Present the GPU execution requirements before running that
comparison."

## 1. What is pinned

| Item | Pin | Verified how |
|---|---|---|
| Source | `ByteDance-Seed/depth-anything-3` commit `3d835ec1a5802d64a8b8b15f817a1ab54809bfe4`, tree `7a611f5257d68b44339de183eec3ae04e576c1ae`, root `LICENSE` Apache-2.0 | GitHub archive sha256 `98aa2dd53ab44b96cef5190ae4841c6ae51797d099b784e08e12a1a55bd3a69b` (23,650,987 bytes); its 133 files are identical (`diff -r`) to `git archive` of an independent clone at that commit (`git fsck` clean) |
| Weights | `depth-anything/DA3-BASE` revision `f4a6c9b3c95e41c82048423d3493a81ec3fa810e`, Apache-2.0 (model card and Hub metadata) | `model.safetensors` 541,518,028 bytes, sha256 `e01067dc1659613083d9145a9a2547ccdbe6ccbbf83c4fe7b3e8a4e2bdae78b5` = the Hub's LFS oid; 437 F32 tensors, 135,366,599 parameters, groups `backbone`, `head`, `cam_enc`, `cam_dec` |
| Config | `config.json` 1,205 bytes, sha256 `5e34115ebc17bd2d8d43033c5f72e9446ac8833fd61d3fa160b7e67e0bb5b7b5` | git blob `4fbbc208…` = the Hub listing; its `config` equals the source's `configs/da3-base.yaml` |

Only DA3-BASE was downloaded: never Large, Giant, Metric, Mono or Nested.

## 2. Why the documented entry point is not used

`depth_anything_3.api` (the README's `DepthAnything3`) imports GPL code at module level (verified on the pinned source):

- `api.py:39` → `utils/pose_align.py:18` `from evo.core.trajectory import PosePath3D` (**evo, GPL-3.0**);
- `api.py:34` → `utils/export/__init__.py:16` → `utils/export/gs.py:22` → `utils/gsply_helpers.py:19`
  `from plyfile import PlyData, PlyElement` (**plyfile, GPL-3.0+**).

The provider builds `DepthAnything3Net` (`model/da3.py`) directly from `config.json` and the local safetensors file.
It needs nothing from `api.py`, `utils/export`, `utils/pose_align` or `utils/gsply_helpers`. Its own pre- and
post-processing replace DA3's `InputProcessor`/`OutputProcessor`, and it does no pose alignment (the scorer aligns,
with its own Umeyama; evo is never used). No DA3 file is modified, rewritten or vendored.

## 3. The import closure and its licences

**Static trace** (`static_closure.py`, AST, every import statement followed, including function-level and try-block
imports) from `model/da3.py` and the four classes `config.json` names: **32 DA3 modules** (4 of them namespace
packages without a file). **Dynamic trace** (`da3_cli.py construct`: import guard first, CPU construction, weight load,
forward trip wire armed, no forward pass): the **same 32 DA3 modules**, equal to the reviewed allow-list
(static = dynamic = allow-list, no difference).

| DA3 modules (pinned source) | Header as found | Licence |
|---|---|---|
| `cfg`, `model` (`__init__`), `model.da3`, `dpt`, `dualdpt`, `cam_enc`, `cam_dec`, `reference_view_selector`, `model.utils.{attention, block, head_utils, transform}`, `utils.{alignment, constants, geometry, logger, ray_utils}` | "Copyright (c) 2025 ByteDance … Licensed under the Apache License, Version 2.0" | Apache-2.0 |
| `model.dinov2.dinov2`, `model.dinov2.vision_transformer`, `model.dinov2.layers.rope` | "Copyright (c) Meta … licensed under the Apache License, Version 2.0" | Apache-2.0 |
| `model.dinov2.layers` (`__init__`), `layers.{attention, block, drop_path, layer_scale, mlp, patch_embed, swiglu_ffn}` (8 files) | "Copyright (c) Meta … licensed under the license found in the LICENSE file in the root directory of this source tree" | Apache-2.0 by reference (see finding A) |
| `depth_anything_3`, `model.dinov2`, `model.utils`, `utils` | namespace packages, no file | — |

**Finding A (recorded as found).** The eight `model/dinov2/layers/` files carry DINOv2's header wording from before
2023-08-31, when DINOv2's code was CC-BY-NC-4.0. In DA3's tree "the LICENSE file in the root directory" is Apache-2.0.
Upstream, Meta relicensed exactly these files: `facebookresearch/dinov2` commit `81b2b641` (2023-08-31, "Update license
everywhere (#182)": "Update code and models license from CC-BY-NC to Apache 2.0 in headers and other files"), whose
changed files include `dinov2/layers/{__init__, attention, block, drop_path, layer_scale, mlp, patch_embed,
swiglu_ffn}.py`; the repository licence today is Apache-2.0. Both readings give Apache-2.0, so this is not a
non-permissive or unlicensed file. The stale wording is reported, not edited.

**Finding B (recorded as found).** `model/dinov2/layers/rope.py`, `model/utils/attention.py` and `model/utils/block.py`
resemble VGGT's files. Each header says Apache-2.0 (Meta for `rope.py`, ByteDance for the other two).

**Third-party Python packages loaded** (dynamic trace of construction; the run path adds Pillow, measured by the stubbed
CPU smoke in §7). Licences read from each installed wheel's metadata and licence files:

| Distribution | Licence | Static import by DA3 | Loaded |
|---|---|---|---|
| torch 2.11.0+cu130 (with `torchgen`) | BSD-3-Clause | yes | yes |
| numpy 2.5.2 | BSD-3-Clause AND 0BSD AND MIT AND Zlib AND CC0-1.0 | yes | yes |
| einops 0.8.2 | MIT | yes | yes |
| addict 2.4.0 | MIT | yes | yes |
| omegaconf 2.4.0 (vendors the antlr4 runtime) | BSD-3-Clause (antlr4: BSD-3-Clause, `ATTRIBUTION/LICENSE-antlr4`) | yes | yes |
| PyYAML 6.0.4 | MIT | via omegaconf | yes |
| safetensors 0.8.0 | Apache-2.0 | provider | yes |
| typing_extensions 4.16.0 | PSF-2.0 | via torch | yes |
| setuptools 78.1.0 (`_distutils_hack`, loaded at interpreter start by its `.pth`) | MIT | no | yes |
| pillow 12.3.0 | MIT-CMU (bundled image libraries: libjpeg-turbo, libpng, zlib, libtiff, libwebp, lcms2, openjpeg, freetype under FTL, harfbuzz Old-MIT, others listed in its `LICENSE`) | provider (input images) | run path only |
| xformers | — | try-import in `swiglu_ffn.py` | **not installed**; DA3 falls back to its own `SwiGLUFFN` (BASE uses the MLP FFN anyway) |

Optional imports torch probes and does not find (recorded per run as `requestedNotLoaded`): `tqdm`, `opt_einsum`,
`pynvml`, `dill`, `pydot`, `attr`, `monkeytype`, `torchcomms`, `xformers`. Synthetic modules with no file:
`__mp_main__` (multiprocessing's alias of the entry script), `cython_runtime` and `_cython_3_3_1` (made by PyYAML's
Cython extension). The system interpreter's `sitecustomize` runs at start and tries `apport_python_hook`, which is not
on the provider's path and never loads.

**Native libraries mapped into the process** (recorded by the audit, not gated; 68 at construction): the NVIDIA CUDA
libraries from the `nvidia-*` wheels and the driver's `libcuda` (NVIDIA proprietary, `LicenseRef-NVIDIA-Proprietary`,
the same stack as every torch environment on the Spark), NVPL BLAS/LAPACK and the Arm Compute Library inside the
torch wheel, OpenBLAS in the numpy wheel, the safetensors Rust extension (Apache-2.0), PyYAML's `_yaml`, CPython's
`lib-dynload` modules, and system libraries (glibc LGPL-2.1, OpenSSL 3 Apache-2.0, zlib, bzip2, liblzma, libffi,
expat). **Toolchain runtimes under the GCC Runtime Library Exception** are also mapped: `libgomp` (shipped in the torch
wheel), `libgfortran` (in the numpy wheel), `libstdc++` and `libgcc_s` (system). They are part of every PyTorch and
NumPy process on Linux, the exception exists so that programs using them carry no GPL obligation, and none of them is a
DA3 dependency. They are listed here so the position is visible; this provider treats the owner's rule as applying to
the Python import closure, and the owner may rule otherwise.

**Conclusion: the required execution path is permissively licensed.** No GPL, LGPL, AGPL, NC or SA module and no
unlicensed file is in the Python import closure. No STOP.

## 4. The provider environment (DGX Spark)

`~/.local/share/zerobandwidth/da3-base-v1/` — its `BUILD.md` lists every package with version, wheel sha256 and
licence; `installed-packages.json` is the machine-readable inventory. Built by
`forensics-server/providers/da3_base/provision_env.py` from `da3-base-lock.json` (both in this repository):

- its own venv (`/usr/bin/python3.12`, `--copies --without-pip`), 36 wheels installed offline with `--no-index
  --no-deps`, each sha256-checked; torch 2.11.0+cu130 and its runtime dependencies are byte-identical copies of the
  hash-verified `forensics-spatial-v1` downloads; addict, einops, omegaconf, PyYAML and safetensors were downloaded
  from PyPI and checked against the lock;
- the DA3 source extracted read-only and put on the path by one `.pth` file: no build backend runs, nothing is resolved
  and no dependency of DA3's `pyproject.toml` is installed (the equivalent of `--no-deps`, with nothing executed at
  install time);
- **never installed:** evo, plyfile, huggingface_hub, opencv-python, xformers, open3d, trimesh, gsplat, pycolmap,
  moviepy, e3nn, gradio, fastapi. The `verify` phase re-checks every hash and that evo and plyfile are absent;
- weights read-only under `weights/DA3-BASE/<revision>/`; loading is offline (`HF_HUB_OFFLINE=1`, local paths only;
  huggingface_hub is not installed at all).

The root is registered `protected` in the Spark's evidence housekeeping, alongside `recon-datasets`. No cleanup
deletes or alters it, and it is never removed for age. A later environment version gets a root of its own.

Nothing outside that directory was changed: no sudo, apt or system change, no service touched, no GPU used.

## 5. The provider (`forensics-server/providers/da3_base/`)

| File | Role |
|---|---|
| `import_guard.py` | the guard (§6); standard library only |
| `allowlist.json` | the reviewed allow-list: 32 DA3 modules with their headers, third-party top-level names with distribution and licence, the provider's own modules, named system and synthetic modules |
| `da3_network.py` | builds the five reviewed classes by direct import (never DA3's `cfg.create_object`), loads the weights, the forward trip wire, and the single `infer` call |
| `da3_provider.py` | NumPy pre/post-processing and the `recon-eval-reconstruction/v1` document; never imports torch |
| `da3_cli.py` | `construct` (the dynamic trace) and `run` (one approved forward pass) |
| `absent_weights_check.py` | the CPU verification on synthetic input that the six absent checkpoint names cannot change a retained output (§5a) |
| `static_closure.py`, `provision_env.py`, `da3-base-lock.json` | the static trace, the environment build and its lock |
| `test_da3_provider.py`, `mutation_check.py` | tests (wrapped by `tests/da3-base-provider.test.mjs`) and the mutation proof |

**Processing.** Input photographs come only from the frozen plan's `inputs/` entries, each sha256-checked; a path
under `evaluation/`, a `..` segment or a held-out frame is refused. Resize to DA3's documented `process_res` 504
(upper-bound: the longest side becomes 504) and round each side to the nearest multiple of the patch size 14: TUM's
640×480 becomes 504×378. Our resize is Pillow BOX when shrinking and BICUBIC when growing, in one step (DA3 uses OpenCV's
area/cubic filters; OpenCV is not installed). ImageNet normalisation. All views go through one joint forward pass,
reference view strategy `first` (DA3's own benchmark setting), backbone under bf16 autocast as upstream (DA3 runs its
heads in fp32 itself). Outputs: camera-z depth and confidence resampled to source pixels (half-pixel-centred
bilinear); world-to-camera rotation and translation from DA3's camera decoder (rotation projected to the nearest proper
rotation, refused beyond 1e-3); intrinsics scaled back to source pixels with the principal point shifted by −0.5 from
DA3's corner-origin `W/2, H/2` to the harness's integer pixel centres.

**Labels.** Method id `learned-estimate/da3-base@f4a6c9b3c95e41c82048423d3493a81ec3fa810e`; `scale: relative` (depth
and translation share one arbitrary unit per run, no physical dimension is claimed); confidence "model output, not a
calibrated probability". The document has no points (`points: null`), so the scorer reports "the method supplies no
points"; the dense back-projected geometry is saved as artifacts.

**Artifacts.** `write_outputs` saves the complete result of a run as `.npy` files, then `artifacts.json`, then
`reconstruction.json` last:

- `raw/{depth,conf,extrinsics,intrinsics}.npy`: the four retained network outputs exactly as returned (processed
  size, float32). Their `raw_digest` is the document's `sourceSha256`.
- `depth/<key>.npy` and `confidence/<key>.npy`: source size.
- `cameras/worldToCameraR.npy`, `cameras/worldToCameraT.npy`, `cameras/intrinsics.npy`: in `frameOrder`.
- `geometry/<key>.npy`: each source pixel's depth back-projected through its camera into the run's DA3 world frame.
  This is derived from the outputs, not a network output itself.

`artifacts.json` (`da3-base-artifacts/v1`) records every file's sha256, bytes, shape, dtype and meaning. The document
names the manifest and its sha256. `receipt.json` carries the import audit, `reconstructionSha256` and
`artifactsSha256`.

### 5a. The six absent checkpoint names (owner's condition, 2026-12-11)

The owner made the four TUM runs conditional on this: "Confirm the six missing checkpoint weights cannot influence any
retained output." The checkpoint lacks six names: `head.scratch.output_conv2_aux.{1,2,3}.2.{weight,bias}`. Loading
with `strict=False` reports them missing, as upstream's hub mixin load does.

**Correction (2026-12-11).** The note of 2026-12-10 said these six tensors stay at their initial values (weight 1,
bias 0). That was wrong. They are not missing values. They are aliases of one loaded LayerNorm:

- `model/dualdpt.py:132-137` builds `ln_seq` once, around a single `nn.LayerNorm(head_features_2)`.
- `:138-150` unpacks that same list into all four auxiliary projections, so `output_conv2_aux.{0,1,2,3}.2` are one
  module with one weight and one bias.
- The checkpoint stores the shared tensor once, under level 0, and loading it fills all four names.

`load_weights` now refuses unless each absent name is the very tensor of its loaded level-0 twin. The CPU check below
confirmed that, and a mutation pointing a name at the wrong twin made `construct` refuse (exit 2). Whatever their
values, this is the dataflow (paths under `src/depth_anything_3/` at 3d835ec1):

**(a) Static trace.**
1. The shared LayerNorm executes only in `output_conv2_aux[-1](last_aux)` at `dualdpt.py:255`. The `_fuse`
   pyramid (`:285-309`) uses `output_conv1_aux`, not `output_conv2_aux`. Its result flows
   `last_aux_logits` (`:255`) → `fmap_last` (`:256`) → `aux_pred` and `aux_conf` (`:257-258`). Those are returned as
   `ray` and `ray_conf` (`:262-263`; `head_names` default `("depth", "ray")`, `:58`, which the config leaves unset).
   That is the complete set of tensors it feeds.
2. `depth` and `depth_conf` come from the main branch, which is separate from the auxiliary chain
   (`:102-124`): `refinenet4..1` and `output_conv1` (`:285-308`), then `output_conv2` (`:114-118`), giving
   `main_logits` → `main_pred`, `main_conf` (`:244-247`). These are computed before the auxiliary projection
   runs. The one in-place operation on the auxiliary path, `ReLU(inplace=True)` (`:145`), acts on the LayerNorm's own
   output. With more than 8 views, chunking (`:187-201`) concatenates each key separately.
3. In `model/da3.py`, the head runs at `:140`. With `use_ray_pose=False`, `_process_camera_estimation` (`:144`)
   computes the cameras from the backbone's tokens, `self.cam_dec(feats[-1][1])` (`:216`), not from any head output.
   It then deletes `ray` and `ray_conf` (`:218-221`) and sets `extrinsics = affine_inverse(c2w)` and `intrinsics`
   from the pose encoding (`:224-226`).
4. The rest of `forward` cannot reach the LayerNorm's output. The ray-pose route (`:141-142`, `:181-203`) and the
   Gaussian head (`:145`) are not taken. The sky step (`:148`) returns unchanged without a `sky` key (`:159-160`),
   and `DualDPT` produces none. `aux` (`:151`) is built from backbone features only, and `export_feat_layers=[]`
   leaves it empty.
5. The provider reads only `depth`, `depth_conf`, `extrinsics` and `intrinsics` (`RETAINED_OUTPUTS`, called once
   through `run_network` with `FORWARD_OPTIONS`). Every artifact is a function of those four alone (`postprocess`,
   `backproject`).

So nothing the provider keeps, exports or scores depends on these tensors.

**(b) Empirical check.** This was a verification run on synthetic data, on the CPU only. It is not one of the four
approved subsets, and no photograph was read.
- `absent_weights_check.py` built the network with the verified weights, under the import guard with
  `CUDA_VISIBLE_DEVICES` empty.
- It ran the provider's full path (`reconstruct`, then `write_outputs`) on one procedural 2-view input: gradients
  plus seeded noise, 168×126, batch sha256 `6f7d6e0c…`.
- It ran four times, with the shared LayerNorm's weight and bias set to: the checkpoint values; zeros;
  N(0, 1)×1000; and the checkpoint values again.

Results:
- All 13 artifacts, the raw-output digest (`bb178e2b…`) and the document (`68db7130…`) were **byte-identical across
  all four settings**.
- The positive control passed. The auxiliary `ray`, captured inside the head before DA3 deletes it, differed for
  each of the three settings (`fdb0d6e0…`, `c2f0e40f…`, `d266c902…`) and repeated exactly (`fdb0d6e0…`).
- The shared LayerNorm ran once per pass, and the six names were confirmed to be one module at all four positions.
- CUDA was never initialised, and the import audit was `allowed`.

Record: `evidence/absent-weights-check-20261211/absent-weights-check.json` under the provider root, sha256
`fd465789…`. Two earlier attempts are kept next to it as `-attempt1` and `-attempt2`. Their retained outputs were
already identical; they failed on the check's own defects:
- It expected values 1/0, which led to the correction above.
- It counted calls per position on what is one module.
- It called `torch.use_deterministic_algorithms`, which imports `torch._inductor` and with it sympy, mpmath and
  triton. The provider's run path never calls it.
- It used numpy.random, whose Cython runtime module `_cython_3_2_9` is now on the allow-list.

**(c) Regression test.** Two tests in `test_da3_provider.py` (in `npm test`) check this with no torch.

`test_retained_outputs_do_not_depend_on_the_absent_checkpoint_tensors` uses `StubDA3`, a NumPy stand-in with
`DepthAnything3Net`'s routing and parameters named as in the checkpoint. It runs the provider's whole path through
`run_network` with the absent tensors at 1, 0 and 1000. It asserts that every artifact, the digest and the document
are identical, and that the stub's ray output differs (a positive control).

Mutations that make it fail:
- `use_ray_pose` set to True;
- retaining `ray_conf` in place of `depth_conf`;
- adding a main-head parameter to the absent set.

`test_artifacts_hold_raw_outputs_cameras_maps_and_geometry_with_hashes` checks the artifact set and its hashes. Every
point must reproject to its own pixel at its own depth. Mutations that make it fail:
- the raw outputs not saved;
- the back-projection ignoring the translation;
- a missing file hash.

The real network's routing is covered by `absent_weights_check.py`, which re-runs in about 10 s on the Spark and
should be repeated after any change of the pinned source or weights.

**Published calibration is not offered.** DA3 accepts intrinsics only together with extrinsics, through its camera
encoder (`cam_enc(extrinsics, intrinsics)`); supplying poses would leak evaluation data. The provider runs the plan's
images-only condition (`A`) and refuses the published-calibration condition (`B`).

## 6. The import guard: what it is for

**It keeps restricted code out of execution and makes the licence position of every run visible. It is not a way
around a licence.** Restricted packages are not installed in the provider environment at all; the guard does not hide,
rename, stub or rewrite anything, and every receipt publishes the full loaded-module list with the source commit and
the weight hash.

- `install()` puts a meta-path finder first, before any DA3 import, and refuses to install if DA3 or a deny-listed
  module is already loaded.
- **Deny-list**, refused at import: `evo`, `plyfile`, `depth_anything_3.api`, `depth_anything_3.utils.export*`,
  `depth_anything_3.utils.pose_align`, `depth_anything_3.utils.gsply_helpers`. Any other `depth_anything_3.*` module
  outside the reviewed closure is refused too. The refusal (`RestrictedImport`) is deliberately not an `ImportError`,
  so an upstream `except ImportError` fallback cannot swallow it, and every refusal is recorded.
- **Audit at run end**: every module in `sys.modules` is classified (standard library, reviewed DA3 module, allow-listed
  third-party distribution, provider, named system or synthetic module). Anything else, a module whose file lies on a
  denied path under any name (a by-path load bypasses every finder, so this is checked from the file), or any refused
  attempt makes the run refuse: `da3_cli.py` then writes a receipt saying so and no reconstruction.
- **Receipts** (`receipt.json`) carry the loaded-module list with categories, the loaded native libraries, the modules
  requested but not found, the source commit and tree, the weights revision and sha256, and the plan sha256.
- Limits: native code is recorded, not gated; the guard governs this provider's process only.

## 7. Evidence (DGX Spark, 2026-12-10)

- **Tests**: `test_da3_provider.py`, 18 tests (16 on 2026-12-10, plus the two of §5a on 2026-12-11), all pass with the
  Forensics test interpreter, no skips. The guard tests
  plant restricted look-alikes that would leave a marker file if their code ran: each deny-listed import is refused
  behind an `except ImportError` fallback with no marker written; an unreviewed module, a DA3 module outside the
  closure, a denied file loaded under another name and a guard installed after `plyfile` are each refused; a stub
  network (no torch) produces `recon-eval-reconstruction/v1` with the labels, source-pixel intrinsics (`cx = 319.5` for
  640 wide) and depth that reproduces an analytic plane through the mapped camera.
- **Mutation proof** (`mutation_check.py`): 18 mutations, each disabling one guard (deny-list entry, ImportError base
  class, refusal audit, DA3 closure check, allow-list check, file check, late install, allow-list self-check, static
  trace of function bodies, approval record, CLI approval call, evaluation-input check, calibration condition, weight
  hash, rotation check, principal-point shift, confidence label, scale claim): **all 18 caught**. On 2026-12-11, six
  more for §5a (ray-pose cameras, retained ray confidence, absent set reaching the depth head, raw outputs not saved,
  geometry ignoring translation, missing artifact hash): **all 24 caught**.
- **Construction** (CPU, `CUDA_VISIBLE_DEVICES` empty, forward trip wire armed): 437 tensors, 135,366,599 parameters,
  build and load 0.95 s, peak RSS 1.6 GB, 1,216 modules loaded, audit `allowed`.
- **In the environment**: `evo` and `plyfile` are not installed; under the guard, importing `depth_anything_3.api`,
  `utils.export`, `utils.pose_align`, `evo` or `plyfile` raises `RestrictedImport` and the audit refuses.
- **Stubbed CPU smoke of `run`** (a stub replaces the network; no DA3 forward pass): on the frozen plan's `sparse4`
  inputs every line of the run path except the CUDA branches executed, the audit allowed it (Pillow added to the loaded
  set), and the recon-eval harness (branch `recon/eval-harness-20261210`) loaded and scored the output. The smoke's
  outputs were deleted; its numbers describe a stub, not DA3.

## 8. Not done, and limits

No forward pass on any photograph. The only forward passes so far are the §5a CPU verification on a synthetic input
and one GPU smoke on two synthetic 160×120 images through the governed job (2026-12-11, child completed in one pass;
[FORENSICS_RECONSTRUCTION_GPU_JOB.md](FORENSICS_RECONSTRUCTION_GPU_JOB.md) §7a).
The pre-processing differs from DA3's OpenCV filters in rounding only; its effect on DA3's output is
unmeasured. DA3-BASE is a relative-scale model; nothing it outputs is a physical dimension. Held-out frames cannot be
localized by DA3 without being inputs (see the proposal, §4). The provider is wired into the Forensics service as the
`learned-geometry` analyzer on the governed GPU path (GPU job doc §6), built but **not activated**; it is not in the
Lab or any UI. The governed job keeps this provider's import guard and outputs unchanged; it adds one optional `host`
argument to `import_guard.audit` (the job's own verified files, classified by file) and `da3_provider.render_outputs`
(the exact bytes `write_outputs` writes, without a filesystem).
