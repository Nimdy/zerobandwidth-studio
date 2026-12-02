# Installing ZeroBandwidth Studio

> **This guide applies from the first source release.** The repository holds no source yet. Each release's notes name
> the exact commit it was verified at; install that release, not an arbitrary commit.

ZeroBandwidth Studio installs in **explicit stages**. Every installer prints a read-only plan with `--plan` (or with no
arguments) and changes nothing until you name a stage. Stages refuse to overwrite what already exists: an existing
environment, unit, database or model with different bytes is reported, never silently replaced.

Read [SECURITY.md](../SECURITY.md) first. The Studio has no login and must stay on `127.0.0.1`.

**Contents**
- [1. Check that your system is ready](#1-check-that-your-system-is-ready)
- [2. Prerequisites](#2-prerequisites)
- [3. Get the source](#3-get-the-source)
- [4. Install on a DGX Spark](#4-install-on-a-dgx-spark)
- [5. Optional components](#5-optional-components)
- [6. First start and verification](#6-first-start-and-verification)
- [7. Install on an RTX 5090 (WSL2)](#7-install-on-an-rtx-5090-wsl2)
- [8. Upgrades, rollback and backups](#8-upgrades-rollback-and-backups)

## 1. Check that your system is ready

```sh
bash scripts/zb-ready.sh
```

It asks first how you work:
- **Everything on the DGX:** editing, Git, tests, builds and the Studio all on the DGX Spark.
- **Split:** editing and Git on your own machine (WSL or another computer), and every build, test and the Studio on
  the DGX.

For a split setup it creates a dedicated SSH key, installs it on the DGX, writes an SSH alias with connection reuse,
and proves a password-free login. You type the DGX password once, to `ssh-copy-id`, and it is never stored. After that,
tools and coding agents reach the DGX without a password.

Then it checks the DGX, read-only:
- OS and architecture, GPU, driver and CUDA;
- Python 3.12.3, Node 22.22.2 and npm 10.9.7;
- build and media tools, disk, memory, and the Studio's ports;
- the systemd user manager and linger;
- a Hugging Face credential (presence only, the value is never read) and access to the source.

It ends with **READY** or **NOT READY** and lists what to fix. It installs nothing.

Without questions: `bash scripts/zb-ready.sh --check` (on the DGX), or `--mode split --host <alias> --address <ip>
--user <name> --yes`.

## 2. Prerequisites

**DGX Spark:** NVIDIA's DGX OS (Ubuntu 24.04, aarch64) with its 580-family driver and CUDA 13. ZeroBandwidth Studio
installs no GPU driver.

On a new OS, install the tools once:

```sh
sudo apt-get update
sudo apt-get install -y git curl tar ca-certificates build-essential cmake ninja-build pkg-config \
  python3.12 python3.12-venv python3.12-dev ffmpeg libsndfile1 libgl1 libglib2.0-0 libgomp1 perl unzip zstd espeak-ng rsync
python3.12 --version        # must be 3.12.3
```

Install Node **22.22.2** and npm **10.9.7** with a pinned nvm:

```sh
git clone --branch v0.40.3 --depth 1 https://github.com/nvm-sh/nvm.git "$HOME/.nvm"
. "$HOME/.nvm/nvm.sh"
nvm install 22.22.2 && nvm use 22.22.2
npm install --global npm@10.9.7
```

**Hugging Face:** run `hf auth login` (installed with the ComfyUI stage, or `pip install huggingface_hub`). Then accept
the terms of each gated model repository on the website ([MODELS.md](guide/MODELS.md)). The token is read from the
standard Hugging Face token file, never passed on a command line, and never written into the repository.

**Disk:** about 170 GB for the required models, up to about 330 GB with every optional model group, plus space for
your own media ([HARDWARE.md](guide/HARDWARE.md)).

## 3. Get the source

```sh
mkdir -p "$HOME/work/zb-studio"
git clone https://github.com/Nimdy/zerobandwidth-studio.git "$HOME/work/zb-studio/zerobandwidth-studio"
cd "$HOME/work/zb-studio/zerobandwidth-studio"
git checkout --detach <release tag>
```

**A DGX without access to GitHub.** Make a Git bundle where the repository is reachable, copy it over, and clone from
it:
```sh
git bundle create studio.bundle <release tag>
git clone studio.bundle "$HOME/work/zb-studio/zerobandwidth-studio"
```
Check the bundle's SHA-256 after copying it.

## 4. Install on a DGX Spark

From the source directory:

```sh
export COCKPIT_HARDWARE_PROFILE=dgx-spark
export COMFY_DIR="$HOME/work/zb-studio/ComfyUI"           # models, input and output live under it
bash scripts/spark/setup-studio.sh --plan --all           # read-only plan
bash scripts/spark/setup-studio.sh --comfy                # ComfyUI and its hash-locked Python environment
bash scripts/spark/setup-studio.sh --qa                   # the audio/QA environment
bash scripts/spark/setup-studio.sh --app                  # npm ci, private .env.local, empty database
bash scripts/spark/setup-studio.sh --ai                   # the Director's models, and the planner's GPU build
bash scripts/spark/setup-studio.sh --models               # model weights, verified by size and SHA-256
bash scripts/spark/setup-studio.sh --trainers             # subject training (needs --models first)
bash scripts/spark/setup-studio.sh --build                # the first production build, into a slot
bash scripts/spark/setup-studio.sh --services             # user service units (written, not started)
```

What each stage does:

| Stage | Installs | Notes |
| --- | --- | --- |
| `--comfy` | ComfyUI and three node packs at pinned commits, and a Python environment from a hash-locked list (126 packages) | Accepted only when the environment equals the lock. `pip check` reports one upstream wheel-tag defect (`nvidia-cusparselt-cu13`), which is accepted only after its proof. |
| `--qa` | The CPU audio and measurement environment | It keeps an existing environment that already equals its locks. Move it aside to rebuild it. |
| `--app` | `npm ci` from the lock, a private `.env.local` with loopback defaults, and an **empty database** | Existing configuration and data are preserved, never re-initialized. |
| `--ai` | The llama.cpp runtime, the Director's chat, vision and planner models, and a CUDA build of the planner's server | The GPU build (llama.cpp b9864, about 2–15 minutes of compiling) makes the planner about four times faster. Without CUDA the CPU build is used. |
| `--models` | Every required ComfyUI weight, from pinned revisions | **Files already present with the right bytes are reused, never downloaded again.** A file with other bytes is reported and left alone. Optional groups: `scripts/spark/fetch-models.sh <group>`. |
| `--trainers` | ai-toolkit and Lightricks' ltx-trainer 1.6.2, from committed locks | Training needs the optional `ltx25-dev`, `ltx25-dev-bf16` and `ltx25-bf16` model groups. |
| `--build` | The first production build, into slot `slot-a` | Every later update is a slot switch with a rollback (§8). |
| `--services` | `zb-studio-next.service` and `zb-comfy.service` user units | It writes them and starts nothing. Existing units are refused. |

**Already have models?** Put your existing `models/` folder under the new `COMFY_DIR` before `--models`. Put the
Director's GGUF files in `~/cockpit-brain/models/` before `--ai`. Both stages then verify and reuse them.

## 5. Optional components

| Component | Install | Without it |
| --- | --- | --- |
| Forensics Lab tools (DGX only) | `bash forensics-server/forensics-server.sh setup`, then `setup-geometry` | The Forensics Lab reports its analyzers unavailable. |
| Voice designer (Kokoro, CPU) | `bash voice-server/setup.sh`, then `--verify` | Voice synthesis is unavailable; recording and audition still work. |
| Riemann Lab: encrypted exports | `bash scripts/riemann/providers/acquire-age.sh` (pinned, signature-verified) | Plain `.zre` exports only. |
| Riemann Lab: Lean checks | `bash scripts/riemann/providers/acquire-lean.sh`, then `--exports` | The Evidence view cannot start a Lean check. |
| Riemann Lab: native sample kernel | `node scripts/riemann/build-native.mjs --out native/riemann/build` | The TypeScript reference runs, with identical bytes but slower. |
| Live preview decoder for the Lab | See the release notes | The RGB preview is used. |

## 6. First start and verification

Check the ports are free: `ss -ltnp` for 3000 (Studio), 8188 (ComfyUI), 8090 to 8092 (Director models) and 8095
(Voice). Then:

```sh
export ZB_STUDIO_ROOT="$PWD"
bash forensics-server/forensics-server.sh start           # if the Forensics tools are installed
bash scripts/spark/up-studio.sh --vlm
curl --fail http://127.0.0.1:3000/api/health
node scripts/doctor.mjs --fast                             # expect 0 failures
```

Open it from your own computer through an SSH tunnel:

```sh
ssh -N -L 3001:127.0.0.1:3000 <your DGX alias>
```

Then browse to `http://127.0.0.1:3001`. A fresh install is empty: no projects, characters or history. Continue with
[Getting started](guide/GETTING_STARTED.md).

Shut down with `ZB_STUDIO_ROOT="$PWD" bash scripts/spark/studio-ensure.sh down`. A render or training run in
progress is a reason to wait, not to force.

## 7. Install on an RTX 5090 (WSL2)

Windows NVIDIA driver, WSL2, Ubuntu 24.04 (x86_64). Keep at least 47 GiB RAM and 24 GiB swap for WSL.

```sh
export COCKPIT_HARDWARE_PROFILE=rtx5090
export COMFY_DIR="$HOME/ComfyUI"
bash ComfyUI/check-host-profile.sh public-alpha
bash ComfyUI/setup.sh --public-alpha
bash brain/setup.sh
./cockpit-up.sh --check
./cockpit-up.sh
```

The RTX 5090 keeps its own 32 GB policy and model set. These are not offered on it:
- the Forensics Lab;
- the DGX-only motion methods and the Lab's DGX-only tools;
- training;
- the Director's large planner, so Film planning needs a DGX Spark.

See [HARDWARE.md](guide/HARDWARE.md) and [CAPABILITIES.md](guide/CAPABILITIES.md).

## 8. Upgrades, rollback and backups

See [UPGRADING.md](guide/UPGRADING.md):
- the one-command slot deploy;
- the rollback;
- dependency changes;
- what to back up, because the repository does not hold your work.

Problems? Start with [TROUBLESHOOTING.md](guide/TROUBLESHOOTING.md), then open an **Installation problem** issue
with the stage, its output and your host.
