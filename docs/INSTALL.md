# Installing ZeroBandwidth Studio

> **This guide applies from the first source release.** Until then this repository holds no source to install. Each
> release's notes state the exact commit it was verified at.

ZeroBandwidth Studio installs in **explicit stages**. Running an installer with no arguments, or with `--plan`, prints
what it would do and changes nothing. Read [SECURITY.md](../SECURITY.md) first: the application has no login and must
stay on loopback.

## Prerequisites

- **Operating system.**
  - DGX Spark: NVIDIA's DGX Spark OS (Ubuntu 24.04, aarch64) with its driver and CUDA 13 stack.
  - RTX 5090: Windows with the NVIDIA driver, WSL2, and Ubuntu 24.04 (x86_64) inside it.
  - Studio installs no GPU driver.
- **Tools.** git, curl, tar, build-essential, cmake, ninja, pkg-config, Python **3.12.3** (with venv and dev headers),
  ffmpeg, libsndfile1, perl, unzip, zstd and espeak-ng.
- **Node 22.22.2 and npm 10.9.7.** For example through nvm, pinned to those exact versions.
- **Disk.** Plan for several hundred gigabytes of model weights, plus your own media.
- **Hugging Face.** An account with the terms of each gated model repository accepted. Log in with `hf auth login`.
  Tokens are read from the standard Hugging Face token file and never written into the repository.

## DGX Spark

From the source checkout:

```sh
export COCKPIT_HARDWARE_PROFILE=dgx-spark
export COMFY_DIR="$HOME/work/zb-studio/ComfyUI"   # models, input and output live under it
bash scripts/spark/setup-studio.sh --plan --all  # read-only plan
bash scripts/spark/setup-studio.sh --comfy       # ComfyUI and its hash-locked Python environment
bash scripts/spark/setup-studio.sh --qa          # the audio/QA environment
bash scripts/spark/setup-studio.sh --app         # npm ci, private .env.local, empty database
bash scripts/spark/setup-studio.sh --ai          # the Director's local models (llama.cpp runtime and GGUF weights)
bash scripts/spark/setup-studio.sh --models      # ComfyUI model weights, verified by size and SHA-256
bash scripts/spark/setup-studio.sh --build       # production build
bash scripts/spark/setup-studio.sh --services    # user service units (written, not started)
bash scripts/spark/up-studio.sh --vlm            # start
curl --fail http://127.0.0.1:3000/api/health
node scripts/doctor.mjs --fast
```

Existing model files with the correct bytes are reused, not downloaded again. A file whose bytes differ is reported,
never overwritten.

To open the Studio from your workstation, tunnel to the Spark's loopback:

```sh
ssh -N -L 3001:127.0.0.1:3000 <user>@<spark>
```

Then open `http://127.0.0.1:3001`.

**Optional components**, each a deliberate step described in the release's documentation:
- Forensics Lab tools: `forensics-server/forensics-server.sh setup` and `setup-geometry`.
- The GPU build of the Director's planner.
- The subject-training installs.
- The Voice designer.
- The Riemann Lab's age, Lean and native-kernel providers.

## RTX 5090 (WSL2)

```sh
export COCKPIT_HARDWARE_PROFILE=rtx5090
export COMFY_DIR="$HOME/ComfyUI"
bash ComfyUI/check-host-profile.sh public-alpha
bash ComfyUI/setup.sh --public-alpha
bash brain/setup.sh
./cockpit-up.sh --check
./cockpit-up.sh
```

The 5090 keeps its own 32 GB policy and model set. Forensics Lab and some Spark-only lanes are not offered there.

## A fresh install starts empty

There are no projects, characters or history, and the database is created empty. Built-in templates, styles and
public mathematical reference data ship with the application.

## Problems

Run the read-only checks first: `--plan`, `--check` or `--verify` on the stage concerned, `node scripts/doctor.mjs
--fast`, and `/api/health`. Then open an **Installation problem** issue with the stage, its output and your host.
