# Qualified Python lock boundary

These lockfiles cover the default public-alpha Python install on the one
qualified target: Ubuntu/WSL Linux x86_64, CPython 3.12.3, and CUDA 12.8 wheels.
Every requirement is exact and hash-locked; `ComfyUI/setup.sh` installs them
with `pip --require-hashes` and verifies every locked version afterward.

- `bootstrap-*`: pip/setuptools/wheel tooling used by both virtual environments.
- `comfy-core-*`: pinned ComfyUI plus required ComfyUI-LTXVideo dependency
  closure. It excludes Manager, controlnet_aux, and DWPose.
- `audio-qa-*`: app-side audio and QA dependency closure.
- `insightface-*` (x86_64 only, 2026-12-06): no longer used by the Studio (the face instrument was removed, owner;
  MEASURED_REFERENCE §8dz). `ComfyUI/setup.sh` on the protected RTX 5090 still installs it with `--no-deps` until
  the owner decides that machine; the Spark lock is deleted. The audio lock keeps the sole cv2 provider,
  `opencv-python-headless==4.10.0.84`.

The `.in` files record the reviewed roots. The locks were resolved for this
target with uv 0.11.28, then installed in clean disposable CPython 3.12.3
environments. Core ComfyUI and LTXVideo imports, audio/QA imports, exact cv2
ownership, and the documented InsightFace `pip check` exception were exercised.
Changing a root or transitive version requires regenerating and repeating that
qualification; do not treat a resolver's new answer as an upgrade by itself.

## DGX Spark: linux aarch64, CPython 3.12.3, CUDA 13.0

`comfy-core-py312-linux-aarch64-cu130.{in,lock.txt}` is the Spark ComfyUI
environment. `scripts/spark/bootstrap-comfy.sh` installs it into a fresh venv with
`pip install --require-hashes --only-binary=:all: -r <lock>` (one resolver pass;
it includes pip, setuptools and wheel), then requires the venv to equal the lock
exactly (nothing missing, different or extra), requires the `hf` command that
`scripts/spark/fetch-models.sh` uses, and runs `pip check`. Never apply the
x86_64 locks on the Spark or this lock on the 5090.

How it was made (2026-11-05, on the Spark). Roots: the `requirements.txt` of the
pinned ComfyUI, ComfyUI-LTXVideo and ComfyUI-KJNodes (ComfyUI-LTX2.5-MSR has none),
plus the exact torch triplet, kornia and comfy-kitchen pins the bootstrap always
applied. Resolution: uv 0.11.28,

    uv pip compile comfy-core-py312-linux-aarch64-cu130.in --python /usr/bin/python3.12 \
      --generate-hashes --emit-index-url --index-url https://pypi.org/simple \
      --extra-index-url https://download.pytorch.org/whl/cu130 \
      --index-strategy unsafe-best-match --constraint <reference versions>

with the constraint file holding the exact `name==version` of every distribution
in the working Spark environment (`~/work/zb-studio/ComfyUI/venv`, read only). The
result has 124 distributions, names and versions identical to that environment.
A fenced fresh install from this lock on the Spark then installed, for all 124,
wheel content identical file by file (RECORD sha256 rows, excluding per-venv
generated files) to the working environment; all 44 root packages imported on
CPU, and ComfyUI loaded every pinned custom node and the cockpit node packs.
Regenerating means repeating that qualification, and a GPU render before the
result replaces a working environment.

**Regenerated 2026-11-11 for ComfyUI v0.45.0** (`989d93d0`), ComfyUI-LTXVideo
`220e1d45`, ComfyUI-KJNodes `ab72eda7` and ComfyUI-LTX2.5-MSR `03061c18`. The
roots are those sources' `requirements.txt`; the torch 2.11.0+cu130 triplet and
kornia 0.7.4 are held. Resolution was the same uv 0.11.28 command without the
reference constraint, over the previous lock as the preferred output (`-o` an
existing file), so every distribution the new roots do not move kept its version:
- 115 unchanged;
- 8 moved: comfy-aimdo 0.6.0, comfy-kitchen 0.2.41, the frontend 1.58.5, embedded
  docs 0.5.16 and the workflow-template packages;
- added: colour-science 0.4.7 and openimageio 3.2.2.0 (LTXVideo HDR), and one
  template media package;
- removed: timm (LTXVideo no longer asks for `transformers[timm]`).

126 distributions. Qualified on the Spark:
- **Install:** a fresh install from the lock equalled it and reported only the
  proven cuSPARSELt line. The comfy-kitchen CUDA backend stayed active
  (`int8_linear`).
- **Nodes:** every pinned and cockpit node pack loaded, and all 85 node classes
  our templates use registered, with no bound input removed.
- **Renders:** fixed-seed renders through Studio, compared against v0.34.0, which
  reproduced both its keyframe and its clip bit for bit. Same encoding; small
  numeric differences only; no visible change (`docs/LTX_2_5_REFERENCE.md`).

### DGX Spark audio/QA: linux aarch64, CPython 3.12.3, CPU torch

`audio-qa-py312-linux-aarch64-cpu.{in,lock.txt}` is the Spark's app-side audio/QA
environment (`~/cockpit-audio-venv`). `scripts/spark/setup-qa.sh` (stage `--qa` of
`setup-studio.sh`) installs pip, setuptools and wheel from the lock, then the whole
lock with `--require-hashes --only-binary=:all: --no-binary=demucs
--no-build-isolation`, and requires the result to
equal the lock exactly with `opencv-python-headless` as the only cv2 provider. The
Spark's separate InsightFace lock was deleted on 2026-12-06 (§8dz); a venv that still has
InsightFace is non-conforming until `setup-qa.sh --replace` rebuilds it.

The roots are the 5090's audio/QA roots at the same versions; only the torch triplet
differs, as CPU builds (`torch 2.8.0+cpu`, torchvision 0.23.0, torchaudio 2.8.0). On
the Spark the GPU belongs to ComfyUI and its residency guardian and none of these
tools needs it; torch 2.8's torchaudio keeps the load/save Demucs 4.0.1 calls.
Every distribution is an aarch64 or pure-Python wheel except demucs 4.0.1, which PyPI
publishes only as a pure-Python sdist, built without isolation against the hashed
setuptools and wheel. Its roots still include InsightFace's former closure (`onnxruntime`, `onnx`,
`scikit-image`, `scipy`, `requests`, `tqdm`): dropping them means re-resolving the hashed lock, left for a later
change.

How it was made (2026-11-07, on the Spark): uv 0.11.28,

    uv pip compile audio-qa-py312-linux-aarch64-cpu.in --python /usr/bin/python3.12 \
      --python-platform aarch64-manylinux_2_28 --generate-hashes --emit-index-url \
      --index-url https://download.pytorch.org/whl/cpu --extra-index-url https://pypi.org/simple \
      --index-strategy unsafe-best-match

(and the same with `--no-deps` for InsightFace). The result has 80 distributions with
no NVIDIA or second-cv2 package. A fresh install from it on the Spark equalled the
locks (81 with InsightFace), reported only InsightFace's documented `pip check` line,
and passed Doctor's QA imports and its executed bridges: `inspect_keyframe.py`,
`face_identity.py` with InsightFace, the bundled ffmpeg and song-length measurement.

### The one upstream limitation: `pip check`

`pip check` reports exactly one line, on the fresh environment and on the working
one alike:

    nvidia-cusparselt-cu13 0.8.0 is not supported on this platform

torch 2.11.0+cu130 requires `nvidia-cusparselt-cu13==0.8.0`. NVIDIA publishes one
aarch64 wheel for that version (`nvidia_cusparselt_cu13-0.8.0-py3-none-manylinux2014_aarch64.whl`,
sha256 `400c6ed1cf6780fc6efedd64ec9f1345871767e6a1a0a552a1ea0578117ea77c`, the same
file on PyPI, download.pytorch.org/whl/cu130 and pypi.nvidia.com). Its own
`.dist-info/WHEEL` declares `Tag: py3-none-manylinux2014_sbsa`, which is not a
platform tag pip recognises, so pip's installed-platform check rejects it. The
library inside is aarch64 ELF, and torch loads it (`libcusparseLt.so.0`, measured
in the fresh environment).

Measured 2026-11-05: 0.8.1 has the same tag; 0.8.1.post1 (2026-10-21), 0.9.0,
0.9.1 and 0.10.0 are tagged `manylinux2014_aarch64`. Every published torch cu130
aarch64 build, 2.11.0 through 2.14.1, requires `==0.8.0` or `==0.8.1`, so no
published torch accepts a fixed wheel. Renaming tags, editing wheel metadata,
substituting a fixed wheel against torch's own requirement, installing torch
without its dependencies, or filtering `pip check` would each hide the defect
rather than resolve it, and the bootstrap does none of them.

**Accepted only with proof (owner decision, 2026-11-07).** The bootstrap accepts
this one exact report, the way `ComfyUI/setup.sh` accepts InsightFace's single
documented `pip check` line, but only after proving it is the mislabel and not a
dependency problem (`verify_known_pip_check_report` in
`scripts/spark/bootstrap-comfy.sh`, read from disk with no torch import):

- `pip check` printed exactly that line and nothing else;
- the installed `nvidia-cusparselt-cu13` is `0.8.0`, and its `.dist-info/WHEEL`
  declares exactly one tag, `py3-none-manylinux2014_sbsa`;
- the machine is Linux aarch64;
- every installed file of the distribution equals its `RECORD` sha256;
- `libcusparseLt.so.0` is a 64-bit little-endian AArch64 ELF.

Any other `pip check` output, alone or beside that line, or a failed proof, still
ends the bootstrap with **NOT ACCEPTED**. The proper way out remains a torch build
that requires a correctly tagged cuSPARSELt (re-lock, then re-qualify with a
render); when one is locked, delete the exception.

This is deliberately not an ecosystem-wide lock. `--with-unqualified-extras`
opts into Manager, controlnet_aux/DWPose, and local brain/VLM setup outside this
boundary. Voice setup is separately invoked and unqualified. EasyOCR,
InsightFace, DWPose, brain/VLM, and voice model caches are not covered by these
Python wheel locks and remain explicit release work.
