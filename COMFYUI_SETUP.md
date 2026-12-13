# ComfyUI render server (WSL) — setup

The cockpit is just the control room; **ComfyUI is the render engine**. This is
how the local WSL server is wired on the one machine profile qualified so far.

## Qualified machine boundary

The evidence-backed profile is **Ubuntu 24.04 on WSL2 x86_64**, **RTX 5090
(32,607 MiB VRAM)**, NVIDIA driver **591.86**, **47 GiB WSL RAM**, **24 GiB
swap**, and **Node 22.22.2 / npm 10.9.7 / Python 3.12.3**. Native Linux, other
GPUs, custom ports, remote ComfyUI, and non-default filesystem roots are not yet
qualified. They may work, but release documentation must not call them supported
before the clean-machine acceptance is recorded.

Install prerequisites include `git`, `curl`, `tar`, `ca-certificates`, Python
3.12.3 with working `venv`/`ensurepip`, and a C/C++ build toolchain. Reserve at
least **150 GiB of managed-install capacity for the ordinary public-alpha
profile** or **220 GiB for the complete preserved 16-model inventory**, before
creator outputs and runtime caches. Exact managed dependencies already present
are credited on an idempotent rerun; creator inputs, outputs, and temporary
render data are never credited. Every target filesystem must also retain at
least **20 GiB genuinely free**; installed-file credits never waive that hard
floor.

`./ComfyUI/setup.sh` begins with `ComfyUI/check-host-profile.sh` before `npm ci`,
environment creation, Git checkout, or model download. It verifies the exact
documented OS/WSL/architecture, GPU/driver/VRAM, RAM, swap, disk budget, trust
store, selected-Python `venv`/`ensurepip`, and required system commands. An
unsupported machine may opt in visibly with
`COCKPIT_ALLOW_UNQUALIFIED_HOST=1` for compatibility mismatches only. The
override cannot bypass missing-command, trust, Python-venv, or disk-safety
failures and can never satisfy clean-machine release acceptance. Setup then
enforces exact Python 3.12.3 separately. Setup writes
the atomic local result to ignored
`data/runtime/host-qualification.json`; hard failures invalidate stale success,
and only a real, non-fixture `public-alpha` pass with the override disabled is
release-evidence eligible.

> **Validated reference lane:** the sovereign **LTX 2.5** I2V Workflow Package
> uses the untouched `templates/ltx25-i2v.json` graph. The model downloader also
> carries the dependencies for separately qualified producer lanes; catalog
> presence is not evidence that every preserved workflow is runnable.
>
> This said "LTX-2.3" and `templates/ltx-i2v.json`. Both are gone — the 2.3 lane
> and its template were deleted on 2026-08-18, and `ltx25-i2v` is the sole clip
> lane. `templates/` holds nine files and none of them is a 2.3 graph.

## Fresh install (new machine) — one command

`./ComfyUI/setup.sh` is idempotent and does the whole thing:

1. **Cockpit** with exact Node 22.22.2 / npm 10.9.7, then **ComfyUI** with
   Python 3.12.3 and the qualified cu130 package set.
2. **Custom nodes** — the ordinary installer adds and validates only the
   content-pinned `ComfyUI-LTXVideo`. Manager, `comfyui_controlnet_aux`, and
   DWPose are excluded from the default install. Setup does not delete or
   qualify unrelated directories already present under `custom_nodes`; those
   directories keep the install outside clean-machine qualification and must be
   preserved elsewhere or removed before acceptance.
3. **Models** — runs the default nine-file `public-alpha` profile from
   `./ComfyUI/download-models.sh` into `~/ComfyUI/models`. The ordinary install
   is self-contained and creates no Windows/Comfy-Desktop shared-folder wiring.
   A pre-existing `extra_model_paths.yaml` is preserved, not validated or
   removed. Because it can alter model resolution, its presence keeps the
   install outside clean-machine qualification until the topology is separately
   qualified; remove or preserve it elsewhere before ordinary acceptance.
4. **Audio venv** (`~/cockpit-audio-venv`) + **cockpit DB** (`data/cockpit.db`).

The exact repository revisions and selected top-level Python package versions live in
`ComfyUI/validated-runtime.env`; complete default-profile Python closures and
distribution hashes live in `ComfyUI/python-locks/`. Setup checks out those revisions on a fresh
machine. If an existing ComfyUI or custom-node checkout has a different commit
or tracked/untracked changes, setup stops and prints the drift; it never resets,
updates, or deletes that external checkout. Resolve or preserve the local work
explicitly, then rerun setup.

The JavaScript lockfile, Node/npm versions, Git revisions, default ComfyUI/LTX
and audio/QA Python closures, and the expected byte length/SHA-256 of every
primary model artifact are exact. Python wheels install with `--require-hashes`;
InsightFace is isolated with `--no-deps`, exactly one headless cv2 distribution
is permitted, and any `pip check` failure other than its one documented
distribution-name mismatch stops setup. Existing models are never trusted by size alone or overwritten on
drift; downloads are promoted from `.partial` only after both checks pass.
Across the preserved inventory of sixteen rows, **twelve** pin an immutable
Hugging Face repository commit and **four** still resolve through a mutable
`resolve/main` alias. Recomputed from `ComfyUI/download-models.sh` on 2026-08-21;
the previous wording said nineteen and ten, which predates the 2026-08-18
deletion of the WAN, effect, SAM3 and pose rows.

The four mutable rows are `z_image_turbo_bf16`, `qwen_3_4b` and `ae` from
Comfy-Org/z_image_ComfyUI, plus the `ltx-2.3-22b-ic-lora-ingredients-0.9`
adapter. Proving their repository commits requires a license-authorized token,
and the public APIs mask or omit artifact SHA metadata for gated repos. Alias
movement still fails closed against the local byte lock, so a moved alias cannot
silently install different weights; what is not yet immutable is source
AVAILABILITY for those four.

**2026-11-05: that availability risk happened.** `Comfy-Org/z_image_ComfyUI` now
answers 404 even to an authorized token, so all three Z-Image rows failed on a
fresh install. `Comfy-Org/Z-Image-Turbo` serves the identical bytes (each file's
sha256 and length equal the unchanged byte locks), is ungated, and the rows now
pin it at commit `6fc90a3b1b653e935a0d175e260736de25b84df5`. The Ingredients
adapter is the one row still on `resolve/main`.

**All four are in the ordinary public-alpha profile.** The previous wording said
three, all from Z-Image, with "the other seven" belonging only to paused lanes in
the full-inventory profile - which understated the exposure in the reassuring
direction, since it implied most unresolved provenance sat in optional inventory
a public-alpha install never touches. It does not: every unresolved row is one
that every installation fetches. Some
Python dependencies for the explicit unqualified-extras profile and auxiliary
model caches are not locked. Therefore the full optional ecosystem is **not yet
bit-reproducible**. The qualified package inputs are artifact/hash locked; that
does not claim two independently built installations are byte-identical.
Guarded Workflow Packages bind the exact graph-selected local model identities
and verify those bytes at Cockpit admission boundaries. Cockpit does not
directly observe ComfyUI's later external file-open, so a manifest is not proof
that the file-open itself was witnessed.

Run an offline integrity audit of the ordinary public-alpha profile at any
time. Add `--full` to audit all 16 preserved locks or `--core` only for the
legacy reduced developer profile:

```bash
./ComfyUI/download-models.sh --verify-only
```

### Gated downloads need an HF token

Some weights are license-gated on HuggingFace. Accept the license on each repo page, then:

```bash
export HF_TOKEN=hf_xxx
./ComfyUI/setup.sh            # or just: ./ComfyUI/download-models.sh
```

Gated inventory (Z-Image left it on 2026-11-05: its rows now come ungated from
`Comfy-Org/Z-Image-Turbo`, see above): the **Lightricks LTX-2.3 IC-LoRAs**
(`Lightricks/LTX-2.3-22b-IC-LoRA-*` — ingredients / deblur / water / decompression /
in-outpainting / cross-eyed / lipdub; **one token covers all**, and `union-control` is
ungated). Everything else (WAN, gemma, qwen-edit, LTX base) downloads token-free.
Ordinary setup needs an authorized token only for the gated Lightricks rows. The
seven gated IC-LoRA rows are requested only by `--full`, because those effect
lanes are preserved but paused.

The ordinary default is the named `public-alpha` profile: twelve artifacts,
being three Z-Image, six LTX, and three Qwen Character dependencies. Use
`./ComfyUI/setup.sh --full` only to install and verify all 16 preserved model
artifacts. There is no paused WAN, effect, SAM3 or pose inventory left to
install: those rows went with their template files in `ab87ed5`, and the one
LTX 2.3 artifact still in the set is the Ingredients IC-LoRA adapter, which runs
on the 2.5 transformer. `--core` retains a
historical reduced developer selection; it omits active Qwen Character
dependencies and cannot qualify the advertised public-alpha surface. Missing
files required by the selected profile are hard Doctor failures. Run
`npm run doctor`, `npm run doctor -- --full`, or `npm run doctor -- --core` to
re-check the same explicit boundary.

To inspect preserved developer tooling, use
`./ComfyUI/setup.sh --with-unqualified-extras`; that separately opts into
Manager, controlnet_aux/DWPose, and brain/VLM setup. It is not a qualified public
install and never becomes implied by any model profile. Accordingly,
public-alpha clean-machine acceptance must use ordinary `./ComfyUI/setup.sh`
followed by the non-fast default `npm run doctor`; a `--full` audit proves the
larger preserved inventory, while `--core` covers only its unqualified legacy
selection.

### Preserved pose dependencies

The `comfyui_controlnet_aux` revision and cataloged pose workflows are
preserved, but the node is installed only by `--with-unqualified-extras` and
pose-transfer generation is paused for public alpha. Do not use
the product path to trigger its DWPose auxiliary downloads (`yolox_l.onnx`,
`dw-ll_ucoco_384`). A future sovereign pose Recipe must declare and lock those
bytes, use the guardian and complete receipt path, and pass a guarded GPU canary
plus Human Review before the setup guide can advertise a first pose render.

## Storage architecture

```
~/ComfyUI/         content-pinned code + Python venv, on WSL ext4
~/ComfyUI/models/  the self-contained model library used by this install
```

The qualified fresh-install candidate does not depend on Windows Comfy Desktop or a
mounted Windows model library. An operator may add extra model roots later, but
that is an explicit local configuration and is outside the qualified install.

> **Blackwell note:** ComfyUI here runs PyTorch **cu130**
> (`--index-url https://download.pytorch.org/whl/cu130`), which `setup.sh` installs
> and `validated-runtime.env` pins. cu130 is not a floor to round down from:
> ComfyUI's `comfy/quant_ops.py` gates the whole comfy-kitchen CUDA backend on
> `torch.version.cuda >= (13,)`, so on cu128 the int8-convrot kernels the LTX 2.5
> quants depend on silently fall back to eager PyTorch. cu121/cu126 fail with
> `no kernel image is available for execution on the device`.

## Start the server

```bash
~/ComfyUI/start.sh          # binds 127.0.0.1:8188 (what the cockpit expects)
```

Then run the cockpit (`npm run dev` in this repo) — the header pill turns green.

### Required launch flags (`~/ComfyUI/start.sh`)

The launcher must pass these to `python main.py`:

```bash
python main.py --listen 127.0.0.1 --port 8188 \
  --disable-cuda-malloc \
  --lowvram \
  --disable-pinned-memory \
  --enable-cors-header "http://localhost:3000"
```

- **`--lowvram` (required on a 32 GB card).** LTX-2.3 (22B), parked on the GPU,
  leaves no room for the SamplerCustomAdvanced attention peak → `CUDA out of
  memory` at node #4829, even at nvfp4 and modest resolution (the peak is
  *activations*, which weight-quantization doesn't shrink). `--lowvram` streams
  the weights from **host RAM** during sampling, so the GPU holds ≈ only the
  activation peak. Seamless 10 s (up to ~20 s) LTX takes then fit at ~26 GB / 81 %
  with margin. Give WSL at least **47 GiB RAM and 24 GiB swap** in `.wslconfig`,
  matching the qualified host gate, so the offloaded weights have somewhere to
  live.
- **`--disable-cuda-malloc` + `PYTORCH_CUDA_ALLOC_CONF=expandable_segments:True`**
  (set at the top of `start.sh`): the native allocator + growable segments avoid
  fragmentation-OOM. Caveat: after *any* CUDA OOM, `expandable_segments` can
  corrupt (`!handles_.at(i) INTERNAL ASSERT … CUDACachingAllocator.cpp`), poisoning
  the context — restart ComfyUI to clear it. `--lowvram` prevents the OOM that
  triggers this in the first place.
- **`--disable-pinned-memory` (required for this WSL profile).** Pageable host
  offload is slower, but prevents ComfyUI from reserving most of the WSL VM as
  pinned memory during a heavy model handoff. This preserves room for Next.js,
  WSL, and the second model in a graph.

## Cockpit audio tools

The cockpit also owns a separate Python venv at `~/cockpit-audio-venv`.
`ComfyUI/setup.sh` installs and verifies the versions in
`ComfyUI/validated-runtime.env` through the complete hashed lock in
`ComfyUI/python-locks/`, including:

- `librosa==0.11.0`, `soundfile==0.14.0`, and `numpy==2.4.6` for analysis.
- `torch==2.8.0+cu128`, `torchvision==0.23.0+cu128`,
  `torchaudio==2.8.0+cu128`, and `demucs==4.0.1` for the
  **Process stems** action in the Music Track panel. This pin is intentional:
  newer torchaudio releases route loading through TorchCodec, which currently
  breaks this local Python 3.12/cu128 stack.
- The QA stack: `opencv-python-headless==4.10.0.84`, `easyocr==1.7.2`,
  `faster-whisper==1.2.1`, `insightface==1.0.1`, and
  `onnxruntime==1.27.0`. These are required by the doctor and measurement tools,
  not optional extras.

InsightFace 1.0.1 incorrectly requires the GUI distribution name
`opencv-python` even though the cockpit deliberately uses the API-compatible
headless wheel. Setup installs InsightFace from its hash lock with `--no-deps`,
rejects every competing OpenCV distribution, and permits only this exact
`pip check` line: `insightface 1.0.1 requires opencv-python, which is not
installed.` Any additional dependency error fails setup.

This does **not** install Demucs into the ComfyUI venv.

> **Stem separation no longer exists in the app.** This described it as "an
> app-side audio tool, invoked by the Next.js server via
> `lib/audio/separate_stems.py`". `lib/audio/` was deleted on 2026-08-18 with the
> rest of the audio subsystem, and nothing in the cockpit separates stems or
> hands WAVs to ComfyUI's input folder. The venv note above stands on its own —
> Demucs is simply not installed, and now nothing asks for it.

## Cockpit job database

`ComfyUI/setup.sh` also runs `npm run db:init`, which creates/migrates the
embedded SQLite database at `data/cockpit.db` (`COCKPIT_DB_PATH` overrides it).
This DB is for durable local orchestration state: manual render jobs, render
batches, raw ComfyUI prompt ids, leases, stop requests, and stem-separation GPU
ownership. Project data still lives in the JSON stores.

`COCKPIT_DEV_FIXTURES=0` is the public/default posture. It is a server-only gate
for machine-bound camera and Ingredients qualification fixtures. Set it to `1`
only on the development rig while running those explicit canaries; never expose
it as a browser setting or enable it for an ordinary install.

## Models — where each file goes

The downloader puts these under `~/ComfyUI/models`. Folder = the ComfyUI model
type the workflow loads it as.

Trimmed 2026-08-18: the WAN, SAM3, wav2vec2 and LTX 2.3 rows were removed with
their files (136.5 GB). LTX 2.3 is deleted from this product, and WAN, SAM3 and
pose control are paused with no 2.5 graphs — those lanes self-disable rather than
failing, because the capability probes report the weights genuinely absent.

| File | Folder |
|------|--------|
| `z_image_turbo_bf16.safetensors` | `models/diffusion_models/` |
| `qwen_3_4b.safetensors` | `models/text_encoders/` |
| `ae.safetensors` | `models/vae/` |

### Reference-conditioned images — Qwen-Image-Edit 2511 (bounded evidence)

Qwen-Image-Edit 2511 is installed for separately guarded, source-conditioned
Recipes. It is core-node loadable (no additional custom node) and its local
model set is about 30 GB. Model availability is not a general identity claim.

The only persisted `Proven` Qwen scope is the exact Character Side Recipe: one
Source Artifact, prompt, seed, package, graph, model manifest, settings contract,
and target view. (This cited `docs/evidence/PHASE_10_STATUS_2026-07-15.md`, which
went with the whole `docs/evidence/` tree on 2026-08-17. The scope itself is
still recorded where it is enforced — `docs/FEATURE_MATRIX.md` carries the row,
and the qualification record is in `data/cockpit.db`.) The conditioned project-keyframe Recipe has one technically successful
receipt-bound Candidate but still awaits Human Review and optional adoption.
Neither result transfers to other characters, views, prompts, multi-reference
compositions, or Qwen workflows.

The former “PROVEN training-free 0.578” statement was invalid and is retracted;
that score came from an instrument/context that did not establish same-person
identity. Do not use it as a threshold, benchmark, or release claim.

| File | Folder | Source |
|------|--------|--------|
| `qwen_image_edit_2511_fp8mixed.safetensors` (~20.5 GB) | `models/diffusion_models/` | [Comfy-Org/Qwen-Image-Edit_ComfyUI](https://huggingface.co/Comfy-Org/Qwen-Image-Edit_ComfyUI/tree/main/split_files/diffusion_models) |
| `qwen_2.5_vl_7b_fp8_scaled.safetensors` (~9.4 GB) | `models/text_encoders/` | [Comfy-Org/Qwen-Image_ComfyUI](https://huggingface.co/Comfy-Org/Qwen-Image_ComfyUI/tree/main/split_files/text_encoders) |
| `qwen_image_vae.safetensors` (~254 MB) | `models/vae/` | [Comfy-Org/Qwen-Image_ComfyUI](https://huggingface.co/Comfy-Org/Qwen-Image_ComfyUI/tree/main/split_files/vae) |

Loads via core `UNETLoader` + `CLIPLoader(type=qwen_image)` + `VAELoader`;
Reference-conditioned graphs use `TextEncodeQwenImageEditPlus`; exact inputs,
sampler settings, and editable slots belong to each registered Workflow Package.
The preserved `templates/qwen-image-edit.json` artifact is not automatically a
qualified product Recipe merely because it is present in the repository.

## Custom nodes

`ComfyUI/setup.sh` installs the required LTX node revision into
`~/ComfyUI/custom_nodes`. It refuses moving-HEAD or dirty managed checkouts, but
does not inventory, remove, or qualify unrelated pre-existing node directories.
Those directories keep the installation unqualified; clean-machine acceptance
requires the default directory plus only the setup-managed node set below:

- **ComfyUI-LTXVideo** (Lightricks) — every LTX-2.3 template (i2v, effects,
  ingredients, inpaint, union-control pose). Needs **kornia==0.7.4** (0.8.x removed
  `kornia.geometry.transform.pyramid.pad`, which LTXVideo imports); setup pins it.
- **comfyui_controlnet_aux** (Fannovel16, explicit unqualified extra) — `DWPreprocessor` (dense face+body+hands
  pose) + Canny/depth annotators, for pose transfer. DWPose models auto-download on
  first use.
- **ComfyUI-Manager** (explicit unqualified extra) — available for inspection and explicitly managed additions;
  its update actions are not part of the validated runtime.

## Updating the runtime (2026-09-03; validated pins are ComfyUI v0.34.0 + ComfyUI-LTXVideo 2026-08-20 since that day)

`setup.sh` refuses checkout drift against `ComfyUI/validated-runtime.env` on purpose. To move
to newer vendor pins, do it deliberately:

```
./ComfyUI/update-runtime.sh                   # plan: installed vs ComfyUI/candidate-runtime.env, changes nothing
./ComfyUI/comfyui-server.sh --stop            # yours: the update script never starts or stops the server
./ComfyUI/update-runtime.sh --apply           # snapshot, move the checkouts and Python roots, verify cu130 + comfy-kitchen
./ComfyUI/comfyui-server.sh --start           # yours
node scripts/doctor.mjs                       # bridges, services, model bytes
#   render ONE clip at a fixed seed against a kept take and compare
./ComfyUI/update-runtime.sh --promote         # candidate -> validated, only after that render
./ComfyUI/update-runtime.sh --rollback DIR    # the snapshot --apply printed, if it did not hold
./ComfyUI/update-runtime.sh --stage-text-encoder   # download the vendor's newer Gemma encoder BESIDE the current one for an A/B
```

The candidate file records where each pin came from and why. After promotion, regenerate the
`python-locks/comfy-core-*-cu130.{in,lock.txt}` pair from the new `requirements.txt` (see
`python-locks/README.md`) and re-run `setup.sh`.
