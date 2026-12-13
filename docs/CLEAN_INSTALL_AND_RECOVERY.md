# Clean installation and disaster recovery

This document installs ZeroBandwidth Studio on a clean **NVIDIA DGX Spark** and says how to start, stop, upgrade, roll
back, back up, restore and remove it. It ships with the source, and the installers point to it. The official
repository's `docs/INSTALL.md` is the same procedure written step by step, with the expected output of every stage.

Install a **release**: its notes name a tag and the exact commit it was verified at. A fresh application, restored
user data, a working GPU render and scientific qualification are four different results; this document says which
step gives which.

## Supported hardware

| Host | This release |
|---|---|
| **NVIDIA DGX Spark** (GB10) running **NVIDIA DGX OS** (Ubuntu 24.04, aarch64, the 580-family driver, CUDA 13) | **Supported**, and the only host the installers accept. `scripts/spark/setup-studio.sh` refuses any other host profile and any architecture but aarch64; the start and stop commands (`scripts/spark/studio-ensure.sh`) refuse a GPU that is not a GB10. |
| NVIDIA RTX 5090 | **Not covered by this release.** The source keeps a separate hardware profile and installer for it, unchanged, but this release does not document, test or support installing it. |
| Other NVIDIA GPUs | **Not supported.** No installer accepts them. The application has a generic NVIDIA profile, but it is conservative and unqualified (`generationQualified: false` in `lib/system/hardware/profiles.ts`): the System page reports the host as not qualified, and generation that checks qualification refuses there. |

Some capabilities are offered on the DGX Spark only by design: each workflow package is host-scoped in
`lib/system/hardware/workflow-hosts.json`, and the Forensics Lab (§4) installs only there.

> **Security, before you install.** The Studio is a local, single-operator
> application with no login: whoever can reach its ports can read and change
> everything in it. It must never be exposed to the Internet, directly or
> through a port forward, reverse proxy, tunnel service or public IP. Reach a
> Spark from another computer only through an SSH tunnel to its loopback. Every
> account on the host, and anything on the workstation while the tunnel is open,
> can use it. You are responsible for securing the host, the network, its
> accounts and remote access. [SECURITY.md](../SECURITY.md) is the full
> statement; the installers print this warning (`scripts/security-notice.sh`).

**Do not run these installation commands over an installation you use** as a test. Install on a clean DGX OS, or move
the existing installation aside first (§6). See the verification limits at the end before erasing any system.

## 1. Operating system and bootstrap

Use NVIDIA's DGX OS with its NVIDIA 580-family driver and CUDA 13 stack. The Studio installs no GPU driver: if the OS
or driver is damaged, restore it first. NVIDIA's
[software stack](https://docs.nvidia.com/dgx/dgx-spark-porting-guide/porting/software-requirements.html)
and [Spark system recovery guidance](https://docs.nvidia.com/dgx/dgx-spark/system-recovery.html)
own that procedure. Check the machine:

```sh
uname -m                                                        # aarch64
nvidia-smi --query-gpu=name,driver_version --format=csv,noheader  # NVIDIA GB10, 580.…
ls /usr/local/cuda/bin/nvcc /usr/local/cuda/bin/ptxas           # both present
```

Work as an ordinary user with `sudo`, never as root. `sudo` is needed only for the system packages below and for two
optional settings in §2 (linger and swappiness). Install the system packages once:

```sh
sudo apt-get update
sudo apt-get install -y git curl tar ca-certificates build-essential cmake \
  ninja-build pkg-config python3.12 python3.12-venv python3.12-dev \
  ffmpeg libsndfile1 libgl1 libglib2.0-0 libgomp1 perl unzip zstd espeak-ng rsync
python3.12 --version                    # must report Python 3.12.3
ffmpeg -version
```

The installers require Python **3.12.3**, which DGX OS ships; another interpreter is not silently accepted. Keep at
least **500 GB free** in your home filesystem: the required models are about 130 GB (98 GB of ComfyUI weights and
31 GB for the Director), the optional model groups add about 170 GB, and the environments and your own media need room
on top. The readiness check warns below 500 GB and fails below 150 GB.

Install Node **22.22.2** and npm **10.9.7** with a pinned nvm in your home directory. The Studio's web service looks
for Node at `~/.nvm/versions/node/v22.22.2`, so install it exactly this way:

```sh
git clone --branch v0.40.3 --depth 1 https://github.com/nvm-sh/nvm.git "$HOME/.nvm"
. "$HOME/.nvm/nvm.sh"
nvm install 22.22.2
nvm alias default 22.22.2
npm install --global npm@10.9.7
cat >> "$HOME/.bashrc" <<'EOF'
export NVM_DIR="$HOME/.nvm"
[ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh"
EOF
node --version                          # v22.22.2, also in a new terminal
npm --version                           # 10.9.7
```

Get the source at the release, at exactly this path (the scripts default to it):

```sh
ZB_RELEASE=vX.Y.Z                       # the release tag
mkdir -p "$HOME/work/zb-studio"
git clone https://github.com/Nimdy/zerobandwidth-studio.git "$HOME/work/zb-studio/zerobandwidth-studio"
cd "$HOME/work/zb-studio/zerobandwidth-studio"
git checkout --detach "$ZB_RELEASE"
git rev-parse HEAD                      # must print the commit the release notes name
```

A DGX that cannot reach GitHub gets the source as a Git bundle made on a computer that can:
`git bundle create studio.bundle HEAD --branches --tags` in a clone of the repository (without `HEAD` the clone warns
"remote HEAD refers to nonexistent ref"), then `sha256sum studio.bundle`. Copy it to the DGX, check the same SHA-256
and `git bundle verify studio.bundle`, then `git clone studio.bundle "$HOME/work/zb-studio/zerobandwidth-studio"`,
`git checkout --detach "$ZB_RELEASE"` and
`git remote set-url origin https://github.com/Nimdy/zerobandwidth-studio.git`.

**Run every later command from `~/work/zb-studio/zerobandwidth-studio`.** After installing, never run `git checkout` or
`git pull` there: upgrades have their own command (§2, "Upgrades and rollback").

Then the readiness check, read-only:

```sh
bash scripts/zb-ready.sh --check
```

It checks the OS and architecture, GPU, driver and CUDA, Python 3.12.3, Node 22.22.2 and npm 10.9.7, the build and
media tools, disk, memory, the Studio's ports, the systemd user manager and linger, whether a Hugging Face credential
is configured (never its value), and whether the source repository is reachable. It installs nothing and ends with
`== DGX: N pass, N warn, N fail`. Continue only with **0 fail**. Expected warnings on a clean machine: no Hugging Face
credential yet (§2), linger off (§2), and an unreachable source repository if you used a bundle.

`bash scripts/zb-ready.sh` without `--check` first asks how you work. Choose **1** if you do everything on the DGX. The
**split** choice is for editing and running Git on another computer: run it there. It creates a dedicated SSH key and
installs it on the DGX (you type the DGX password once, to `ssh-copy-id`; it is never stored), writes an SSH alias with
connection reuse, proves a password-free login and runs the same checks on the DGX. Without questions: `--mode split
--host ALIAS --address ADDR --user USER --yes`, or `--check --host ALIAS` from that computer.

## 2. DGX staged installation

The installer separates installation from startup. With no arguments it prints a read-only plan; each named stage
does only its own work, refuses to overwrite what exists, and can be run again after an interruption. The default
paths need no environment variables, and the installer recognises the GB10 by itself:

```sh
bash scripts/spark/setup-studio.sh --plan          # read-only
bash scripts/spark/setup-studio.sh --comfy         # ComfyUI and its Python environment
~/work/zb-studio/ComfyUI/venv/bin/hf auth login    # then accept the gated models' terms (below)
bash scripts/spark/setup-studio.sh --qa            # the audio and measurement environment
bash scripts/spark/setup-studio.sh --app           # npm ci, a private .env.local, an empty database
bash scripts/spark/setup-studio.sh --ai            # the Director's models and the planner's GPU build
bash scripts/spark/setup-studio.sh --models        # the model weights, each checked by SHA-256
bash scripts/spark/setup-studio.sh --trainers      # optional: subject training (see below)
bash scripts/spark/setup-studio.sh --build         # the first production build, into slot-a
bash scripts/spark/setup-studio.sh --services      # two systemd user units, not started
```

Each stage ends `Selected stages completed.` when it succeeded. Any line beginning `ERROR:`, `✗`, `… refused` or
`NOT ACCEPTED` means it did not: fix the cause and run the same stage again. Do not use `--all` on a fresh machine: it
runs `--models` straight after `--comfy`, before you can log in to Hugging Face.

**ComfyUI** (`--comfy`, `scripts/spark/bootstrap-comfy.sh`) clones ComfyUI, LTXVideo, KJNodes and MSR at pinned
commits, creates its own ARM64 venv and installs
`ComfyUI/python-locks/comfy-core-py312-linux-aarch64-cu130.lock.txt`: 126 exact, SHA-256-locked distributions (cu130
Torch included) in one `pip install --require-hashes --only-binary=:all:` pass. It then requires the venv to equal the
lock exactly and the `hf` command to exist, and runs `pip check`. It refuses dirty or different existing sources and
incompatible existing environments rather than resetting or upgrading them; a rerun checks the installation and keeps
it. `--check` verifies sources and installed metadata without importing Torch or starting a GPU.

**`pip check` reports one upstream defect, which the bootstrap accepts only with proof.** torch 2.11.0+cu130 requires
`nvidia-cusparselt-cu13==0.8.0`, whose only aarch64 wheel declares the invalid platform tag `manylinux2014_sbsa`. The
bootstrap accepts exactly that one report once it proves the installed wheel declares only that tag, every installed
file matches its `RECORD`, and the library is an AArch64 ELF, and prints `ACCEPTED pip check report: …`. Any other
`pip check` output, or a failed proof, ends with "installed but NOT ACCEPTED" (exit 1). Wheel tags and metadata are
never edited; `ComfyUI/python-locks/README.md` records the measurements and the proof.

The Studio's own ComfyUI node packs come from this repository's `comfy-nodes/` directory; the start command installs
their content-hashed copies before ComfyUI starts.

**The audio and measurement environment** (`--qa`, `scripts/spark/setup-qa.sh`) installs `~/cockpit-audio-venv` from
`ComfyUI/python-locks/audio-qa-py312-linux-aarch64-cpu.lock.txt` (CPU torch, every distribution hashed) and requires
the result to equal the lock with a single headless OpenCV, pass a smoke run and a clean `pip check`. It is the
interpreter the app's QA gate, inspection instruments, song measurement and bundled ffmpeg use. An existing environment
that equals the lock is kept; one that does not is refused, and `setup-qa.sh --replace` moves it aside (renamed,
never deleted). Do not apply the `ComfyUI/python-locks/*linux-x86_64*` locks on the Spark.

**The application** (`--app`) runs the locked `npm ci` and creates a private `.env.local` only when absent. Existing
configuration, data directories, valid data symlinks and SQLite databases are preserved; an existing database is never
re-initialised or migrated by setup. A fresh empty database comes from `npm run db:init`. If your `.env.local` selects a
custom `COCKPIT_DB_PATH`, export that same path before the stage; installers never execute `.env.local` as shell code.
A broken data symlink is a storage problem to repair, not something to replace with an empty directory.

### Models and AI services

Log in to Hugging Face with the CLI the `--comfy` stage installed,
`~/work/zb-studio/ComfyUI/venv/bin/hf auth login` (paste a *Read* token; answer **n** if it asks to add it as a Git
credential). Ubuntu 24.04 refuses a system `pip install huggingface_hub`, and the Studio does not need one. Both model
downloaders use the same credential order: a non-placeholder exported `HF_TOKEN`, then a literal `HF_TOKEN` in
`.env.local`, then the token file (`HF_TOKEN_PATH`, otherwise `HF_HOME/token`, otherwise
`XDG_CACHE_HOME/huggingface/token`, default `~/.cache/huggingface/token`). The `.env.local` value is parsed, never
executed. `python3 scripts/huggingface-credentials.py --check` reports only whether a credential is configured and its
source, never its value. The HF CLI receives the token through its environment, never a `--token` argument, and
diagnostics are redacted. Never commit the token.

Several model repositories are **gated**: signed in to huggingface.co as the same account, open each and accept its
terms; a token alone is not enough. They are the Lightricks repositories: `Lightricks/LTX-2.5`, its IC-LoRA repositories
(Ingredients, Clean-Plate, Colorization, Day-To-Night, Deblur, Decompression, Pixel-Spatial-Upscaler,
Water-Simulation), and the Cinemagraph and Slow-Motion-Control LoRA repositories. The MSR and Comfy-Org repositories
are not gated. A vendor can change gating; a refused download names the repository.

```sh
bash scripts/spark/setup-studio.sh --ai            # chat, picture reader and planner models, then the planner's CUDA build
bash scripts/spark/setup-studio.sh --models
COMFY_MODELS_DIR="$HOME/work/zb-studio/ComfyUI/models" bash ComfyUI/download-models.sh --core --verify-only
bash scripts/spark/fetch-models.sh --check
```

`--models` runs two downloaders. `ComfyUI/download-models.sh --core` fetches the shared Z-Image and LTX base files and
`scripts/spark/fetch-models.sh` the Spark's own files from `scripts/spark/models.tsv`. Both verify exact lengths and
SHA-256, never replace an existing file with different bytes, and resume an interrupted download when run again.
Optional rows (BF16 variants, the LTX 2.5 dev weights, candidate weights) are skipped unless you name their group
(`bash scripts/spark/fetch-models.sh <group>`) or pass `--all`. The two check commands download nothing:
`--verify-only` ends `All models present ✓`, and `--check` exits 0 with every required row `✓`. Set
`COMFY_MODELS_DIR` as shown, or `download-models.sh` looks in `~/ComfyUI/models`.

| Message | What to do |
|---|---|
| `✗ GATED, no HF_TOKEN: …` | Log in (above), then run the stage again. |
| `✗ download failed: … (gated? …)` or a 403 | Accept that repository's terms while signed in as the account you logged in with, then run the stage again. Details are in `~/work/zb-studio/models-stage/<group>/hf-errors.log`. |
| `✗ … is present with a different sha256 …; left alone` | A file already there is not the pinned one. It is never overwritten: move it aside to get the pinned file. |
| `✗ sha256 mismatch for <file>: … Delete the damaged download …/models-stage/<group>/<file>, then run this again.` | The download was damaged and stays staged. Delete the file it names, then run the stage again. |

Already have the weights? After `--comfy` and before `--models`, put your existing ComfyUI `models/` folder in place of
`~/work/zb-studio/ComfyUI/models` (and the Director's GGUF files in `~/cockpit-brain/models/` before `--ai`). Files with
the right bytes are verified and reused. Use real files: copy or move them, never hard-link them (the residency
guardian refuses hard links).

The Director's models are pinned in `brain/artifacts.json`: the llama.cpp b9864 CPU runtime, the chat model, the picture
reader (VLM and projector) and the Spark's planner, about 31 GB, each checked by size and SHA-256. `brain/setup.sh
--plan` and `--verify` are read-only. `brain/build-planner-cuda.sh` (run by `--ai`; `--plan`, `--check`) builds the
GPU llama-server the planner prefers: llama.cpp tag b9864 for sm_121, compiled on the CPU for several minutes, into
`~/cockpit-brain/src/llama.cpp-b9864/build-cuda/`. It never starts a server. If it fails, the models are already
installed; the planner then uses its slower CPU build.

The optional Voice designer (`bash voice-server/setup.sh`, then `--verify`) propagates verification failures, but its
packages and assets are not fully hash-locked (the upstream release publishes no asset digests), so it is not a fully
reproduced environment.

**Training is optional.** `--trainers` (`scripts/spark/setup-trainers.sh`) installs ai-toolkit and Lightricks'
ltx-trainer 1.6.2 into `~/work/zb-studio/trainers` (`ZB_TRAINERS_DIR`) from the committed locks in
`ComfyUI/python-locks/trainers/`, and accepts an install only when the environment equals its lock. The trainers link
weights from three **optional** model groups that `--models` does not fetch: `ltx25-dev`, `ltx25-dev-bf16` and
`ltx25-bf16`, five files of about 141 GB. Until every linked file is present it installs nothing, exits 3 naming the
groups, and `setup-studio.sh` reports `SKIPPED trainers` and goes on with the remaining stages. To install it:

```sh
bash scripts/spark/fetch-models.sh ltx25-dev
bash scripts/spark/fetch-models.sh ltx25-dev-bf16
bash scripts/spark/fetch-models.sh ltx25-bf16
bash scripts/spark/setup-studio.sh --trainers
```

### Configuration, build and services

`--app` writes `.env.local` once, with these keys, and no installer or upgrade rewrites it:

```dotenv
COCKPIT_HARDWARE_PROFILE=dgx-spark
COMFY_URL=http://127.0.0.1:8188
COMFY_DIR=/home/<user>/work/zb-studio/ComfyUI
COMFY_START=/home/<user>/work/zb-studio/start-comfy.sh
COMFY_MODELS_DIR=/home/<user>/work/zb-studio/ComfyUI/models
COMFY_INPUT_DIR=/home/<user>/work/zb-studio/ComfyUI/input
COMFY_OUTPUT_DIR=/home/<user>/work/zb-studio/ComfyUI/output
ZB_COMFY_ROOT=/home/<user>/work/zb-studio/ComfyUI
ZB_STUDIO_DIR=/home/<user>/work/zb-studio
START_BRAIN=0
NEXT_TELEMETRY_DISABLED=1
```

It accepts only a loopback `COMFY_URL=http://127.0.0.1:<port>`. Settings you may add include `COCKPIT_DB_PATH` (the
SQLite file only; the rest of `data/` stays in the checkout), `ZB_RIEMANN_ENABLED=0` and `ZB_RIEMANN_NATIVE_KERNEL`
(below), and `COCKPIT_ENCODE_PROFILE=spark-master`. The initial managed setup requires `models/`, `input/` and
`output/` beneath `COMFY_DIR`, because that is what the ComfyUI launcher serves; it refuses existing custom storage
rather than silently rebinding it. After changing `.env.local`, shut the Studio down and start it again.

`--build` builds the first production build into a slot (`.next/slot-a`, plus the `.zb-next-slot` and
`.zb-deploy-revision` pointers) and refuses an installation that already serves one: from then on every update is an
upgrade (below). `--services` writes `zb-studio-next.service` and `zb-comfy.service` into `~/.config/systemd/user` and
starts nothing; existing unit files are refused, never overwritten. `bash scripts/spark/install-next-user.sh --plan`
shows the exact paths first. `ZB_UNIT_DIR=<absolute directory>` writes the units elsewhere without reloading systemd,
for inspection.

### Starting, stopping, logging out and rebooting

Before the first start, nothing else should listen on the Studio's ports: Studio 3000, ComfyUI 8188, chat 8090, picture
reader 8091, planner 8092, optional Voice 8095 (`ss -ltnp`). Two Studios cannot share one machine. Then:

```sh
cd ~/work/zb-studio/zerobandwidth-studio
bash scripts/spark/up-studio.sh
curl --fail http://127.0.0.1:3000/api/health
bash scripts/spark/up-studio.sh --check
ZB_STUDIO_ROOT="$PWD" bash scripts/spark/studio-ensure.sh status
```

`up-studio.sh` is the one start command. It enters STUDIO mode, applies the workload and host-memory checks, then starts
the Director's chat model, the picture reader (`--no-vlm` leaves it down), the Forensics service when installed, the
ComfyUI node packs, ComfyUI (`--gpu-only`) and the web application, in that order. It does nothing for a service that
already runs and never asks for a password. It waits up to 240 s for ComfyUI and 420 s for the web application. When
its own unit is not running and something else listens on 8188 or 3000, it stops at once with "port N is already in
use" and the listener `ss` reports, instead of waiting out the timeout. `--check` runs the Doctor read-only
(`scripts/doctor.mjs --fast`) against this installation's model root; it must end `✓ doctor: 0 failure(s)`.

Open the Studio on the DGX's own desktop at `http://127.0.0.1:3000`. From another computer, keep an SSH tunnel open
(`ssh -N -L 3001:127.0.0.1:3000 <user>@<the DGX>`) and browse to `http://127.0.0.1:3001` there. A fresh install is
empty. Verify a real Director conversation and a first render yourself once the models are installed: a responding
service is not model inference.

**Shutting down:** `ZB_STUDIO_ROOT="$PWD" bash scripts/spark/studio-ensure.sh down`. It stops the web application first,
then ComfyUI, the Director's models, the Voice server and the Forensics service, and ends with
`Bring it back with: bash …/scripts/spark/up-studio.sh`. It refuses while a render is in flight, while work is queued or
running, or while a training run is live; wait, or stop that work in the app. `--force` stops anyway and strands that
work.

**Logging out.** Without linger, systemd stops every Studio service when your last login session ends, including
the SSH session that ran `up`. `up` warns when linger is off. To keep the Studio running while you are logged out,
once: `sudo loginctl enable-linger "$USER"`.

**Memory setting (recommended).** DGX OS swaps idle programs out early, the Director's models included, while a
render runs. Each start prints a reminder from `scripts/spark/tune-host-memory.sh` until you apply this once:

```sh
sudo sysctl -w vm.swappiness=1
echo 'vm.swappiness=1' | sudo tee /etc/sysctl.d/99-zb-spark-studio.conf
```

**After a reboot nothing of the Studio runs.** The units are not enabled at boot, and the Forensics service is a
transient unit a reboot deletes. Log in and run `bash scripts/spark/up-studio.sh` again: it brings back every installed
service. A planning pass that a reboot interrupted starts again by itself. A render batch that a reboot interrupted
keeps a `running` row until `POST /api/queue {"action":"sweep"}` settles it, which it does only after twelve minutes;
start that work again afterwards.

`up` enters STUDIO mode through `scripts/spark/mode.sh`. On a DGX that also runs an SGLang coding service unit, it stops
that unit first; on a fresh DGX, which has none, it touches no system unit.

### Upgrades and rollback

An upgrade is a slot switch with a rollback: the new release is built into the idle slot while the current build keeps
serving, then the Studio switches and keeps the previous build as the rollback. The Studio must be running (the
upgrade refuses when the current build is not serving, since it would have nothing to roll back to), and the switch
waits for an idle queue. On the DGX:

```sh
cd ~/work/zb-studio/zerobandwidth-studio
ZB_RELEASE=vX.Y.Z
git fetch --tags origin                  # or, without GitHub: git fetch ~/studio.bundle 'refs/tags/*:refs/tags/*'
git rev-parse "$ZB_RELEASE^{commit}"     # the commit the release notes name
ZB_DGX_SSH=local bash scripts/deploy-dgx.sh "$ZB_RELEASE" --plan
ZB_DGX_SSH=local bash scripts/deploy-dgx.sh "$ZB_RELEASE" --note "upgrade to $ZB_RELEASE"
```

What it does:
- `deploy-dgx.sh` takes `git archive` of that commit (`--tree <tree id>` also refuses a commit whose tree is not the one
  you expect). `ZB_DGX_SSH=local` runs the commit's own `scripts/spark/deploy-main.sh` on this machine, with no SSH.
  From a split-setup computer, `ZB_DGX_SSH=<your alias>` ships the same archive over SSH; the DGX needs no GitHub
  access either way.
- `deploy-main.sh` stages `~/.local/share/zerobandwidth/qualification/dev-deploy-<sha7>-main-<date>/`, checks the
  shipped Git tree, and builds it into the idle slot with the installed dependencies. `--plan` stops before staging and
  prints one line: `live … serves slot-a (…); deploying <sha7> into slot-b`.
- `scripts/spark/activate-next-slot.py` then waits for an idle queue, records every step, copies the changed source
  files into the installation (never `.next/`, `node_modules/`, `data/`, `.env.local`, `forensics-server/` or
  `ComfyUI/`), restarts only the web application, verifies the served build and keeps the previous slot.
- Finally it installs the release's ComfyUI node packs and runs read-only checks. ComfyUI, the Director's models and
  the Forensics service are not restarted.

It ends `DEPLOYED <sha7>: …` and a `rollback:` line; save that line. Afterwards `git status` in the installation lists
changed files by design (the upgrade copied the new release's files over the checkout); `.zb-deploy-revision` and the
`build` block of `/api/health` say what is served.

**A release that changes dependencies.** The upgrade refuses a release whose `package-lock.json` differs from the
installed one, with `deploy-main: package-lock.json differs from the live tree's …`, after staging its source (the
staged folder is kept) and before building anything. `--plan` does not detect this; the release notes say when a
release changes the lock. Install the new dependencies with the Studio stopped, start it again, then upgrade:

```sh
cd ~/work/zb-studio/zerobandwidth-studio
ZB_STUDIO_ROOT="$PWD" bash scripts/spark/studio-ensure.sh down
git checkout "$ZB_RELEASE" -- package.json package-lock.json
npm ci --no-audit --no-fund
bash scripts/spark/up-studio.sh
ZB_DGX_SSH=local bash scripts/deploy-dgx.sh "$ZB_RELEASE" --note "upgrade to $ZB_RELEASE"
```

Two limits follow from this order. Between `npm ci` and the switch, the previous build serves on the new
dependencies. A rollback of such an upgrade restores the previous build and the source files the upgrade replaced, but
not the dependencies: `node_modules`, `package.json` and `package-lock.json` stay at the new release's. If the release
notes give different steps for a release, follow them.

**Rolling back:** run the printed line,

```sh
python3 -I -B ~/work/zb-studio/zerobandwidth-studio/scripts/spark/activate-next-slot.py rollback \
  --record ~/.local/share/zerobandwidth/qualification/dev-deploy-<…>/controlled-deployment
```

(the newest record is `ls -dt ~/.local/share/zerobandwidth/qualification/dev-deploy-*/controlled-deployment | head -1`).
It restores the previous build and the files the upgrade replaced, removes the files it added, restarts the web
application and verifies the previous build serves. It refuses at once on a busy queue unless given `--wait-idle
<seconds>`, and only the latest upgrade can be rolled back. If the upgrade changed the database's structure
(`lib/server/sqlite.ts`), the activator copied the database before the switch, and a rollback stops with exit 3 until
you choose `--owner-decision keep-database` or `--owner-decision restore-snapshot`; the record's
`rollback/owner-decision.json` says what changed.

### Uninstalling

There is no uninstall script: removal is these manual steps, in this order. Your work (projects, Films, renders,
conversations, trained LoRAs) lives in the checkout's `data/`, in ComfyUI's `input/` and `output/`, and under
`~/work/zb-studio/trainers`. **Back it up first (§5);** the removal below deletes it, with the downloaded models and
every installed environment.

```sh
cd ~/work/zb-studio/zerobandwidth-studio
ZB_STUDIO_ROOT="$PWD" bash scripts/spark/studio-ensure.sh down
bash voice-server/voice-server.sh --stop 2>/dev/null         # if Voice was installed
bash forensics-server/forensics-server.sh stop 2>/dev/null   # if Forensics was installed
systemctl --user disable --now zb-studio-next.service zb-comfy.service 2>/dev/null
rm -f ~/.config/systemd/user/zb-studio-next.service ~/.config/systemd/user/zb-comfy.service
rm -f ~/.config/systemd/user/*.service.d/zb-studio-active.conf   # only drop-ins `up` wrote
systemctl --user daemon-reload
~/work/zb-studio/ComfyUI/venv/bin/hf auth logout              # optional; the next step removes this command
```

Then remove what the installation created. Some folders are read-only on purpose (the pinned Riemann provider
folders, the sealed workspace-reset archives), so make them writable first, or `rm` reports "Permission denied":

```sh
cd ~
for p in ~/work/zb-studio/zerobandwidth-studio ~/work/zb-studio/ComfyUI ~/work/zb-studio/comfy-node-packs \
         ~/work/zb-studio/models-stage ~/work/zb-studio/trainers ~/cockpit-brain ~/cockpit-audio-venv \
         ~/cockpit-voice-venv ~/.cockpit-voice ~/.local/share/zerobandwidth ~/.local/state/zerobandwidth \
         ~/.config/zb-studio; do
  [ -e "$p" ] && chmod -R u+w "$p" && rm -rf "$p"
done
rm -f ~/work/zb-studio/start-comfy.sh
rmdir ~/work/zb-studio 2>/dev/null
systemctl --user list-unit-files 'zb-*'      # 0 unit files listed.
```

| Path | Made by |
|---|---|
| `~/work/zb-studio/zerobandwidth-studio` (with `data/`, `.env.local`, `.next/` slots) | the clone, `--app`, `--build`, upgrades |
| `~/work/zb-studio/ComfyUI` (with `models/`, `input/`, `output/`), `comfy-node-packs`, `start-comfy.sh`, `models-stage` | `--comfy`, `--models`, `--services`, `up` |
| `~/work/zb-studio/trainers` | `--trainers` |
| `~/cockpit-brain` (chat, picture-reader and planner models and builds) | `--ai` |
| `~/cockpit-audio-venv` | `--qa` |
| `~/cockpit-voice-venv`, `~/.cockpit-voice` | the optional Voice setup |
| `~/.local/share/zerobandwidth/` (Forensics runtimes, Riemann providers, upgrade records under `qualification/`, workspace-reset archives) | Forensics setup, provider scripts, every upgrade, the workspace reset |
| `~/.local/state/zerobandwidth/`, `~/.config/zb-studio/` | the running services |

Left in place on purpose, because other software may use them: nvm and its Node (`~/.nvm` and the two `~/.bashrc`
lines), the apt packages from §1, pip's cache in `~/.cache/pip`, and your Hugging Face token if you skipped the logout
(`~/.cache/huggingface/token`). Two settings need root to undo, if you made them:
`sudo loginctl disable-linger "$USER"` and `sudo rm /etc/sysctl.d/99-zb-spark-studio.conf`. A split setup also left an
SSH key (`~/.ssh/zerobandwidth_<alias>_ed25519`) and a `# ZeroBandwidth Studio` block in `~/.ssh/config` on the other
computer.

### Riemann Lab providers

Riemann Lab (`/rnd/riemann`) is part of the application and needs nothing beyond the steps above for its defaults:
raw and zstd `.zre` exports and restores, and its computations and research runs. `ZB_RIEMANN_ENABLED=0` turns it
off. `setup-studio.sh` installs none of its optional providers; each is a deliberate shell step on the serving host,
never a browser action:

- **age** (encrypted exports): `scripts/riemann/providers/acquire-age.sh` installs a pinned, verified linux-arm64
  release under `~/.local/share/zerobandwidth/riemann-providers/age/`. The same pinned v1.3.2 binary serves both
  envelope profiles: classical X25519 (`age-x25519/v1`) and upstream age's post-quantum hybrid mode
  (`age-mlkem768x25519/v1`, ML-KEM-768 + X25519, `age-keygen -pq`). Nothing extra is installed for the hybrid one. On
  the first capabilities read the server checks that the verified `age --version` reports v1.3.2 or later and that a
  throwaway `age-keygen -pq` works, in a private temporary directory it removes at once. Only then is the hybrid profile
  offered. A post-quantum recovery identity is registered the same way as a classical one (`identity.mjs register` an
  `age-keygen -pq` file, or `create-synthetic --pq` for a disposable one); doc `riemann/04` §3a. The table for its
  public `age1pq1…` recipients (`riemann_pq_recipients`, schema revision 2026120201) is created by the ordinary
  database migration.
- **Lean** (export checks from the Evidence view): `scripts/riemann/providers/acquire-lean.sh` installs the pinned
  toolchain and, with `--exports`, the published GRH exports.
- **The native sample kernel** (faster `adaptive-pcm/v1` encode and decode on linux/arm64): build it outside the
  checkout and name it in `.env.local`, then shut the Studio down and start it again:

  ```sh
  node scripts/riemann/build-native.mjs --out "$HOME/.local/share/zerobandwidth/riemann-native"
  echo "ZB_RIEMANN_NATIVE_KERNEL=$HOME/.local/share/zerobandwidth/riemann-native/zbr_samples.node" >> .env.local
  ```

  The server loads it only after it passes a conformance self-test against the TypeScript reference.

Registering a private recovery identity and admitting or retiring an export profile are operator decisions made on
the host. What a researcher can do through the UI, and what needs a developer or the host, is the capability matrix in
[riemann/13-closure-and-handoff.md](riemann/13-closure-and-handoff.md) §9; the limits maintenance must not cross are
[riemann/12-maintenance-boundaries.md](riemann/12-maintenance-boundaries.md).

## 3. RTX 5090: not covered by this release

This release supports the DGX Spark only (see "Supported hardware"). The source still carries the RTX 5090's hardware
profile, its 32 GB policy, its x86_64 locks and its own installer (`ComfyUI/setup.sh`, `cockpit-up.sh`), unchanged, but
this release does not document, test or support installing them. Do not run the Spark installer on another host, and
do not copy the Spark's ComfyUI flags to another machine.

## 4. Forensics installation and recovery boundary

**Forensics Lab is supported on the DGX Spark only.** Its ARM64 tools, capsules, geometry runtime and service are not
installed on any other host. F1–F3 use the pinned ARM64 ExifTool/C2PA provisioner; F4 uses the frozen ARM64
micromamba/COLMAP/pycolmap CPU prefix in `geometry-tool-lock.json`. Provisioners record actual Python, FFmpeg, Perl and
native-library identities. With the default paths:

```sh
bash forensics-server/forensics-server.sh plan             # read-only
bash forensics-server/forensics-server.sh setup
bash forensics-server/forensics-server.sh setup-geometry
bash scripts/spark/up-studio.sh                             # starts the service with the rest of the Studio
bash forensics-server/forensics-server.sh status
```

The launcher does not source `.env.local`. If you change its roots, export them for every call (`FORENSICS_RUNTIME_DIR`,
default `~/.local/share/zerobandwidth/forensics-runtime-v1`; `FORENSICS_GEOMETRY_DIR`, default
`~/.local/share/zerobandwidth/forensics-geometry-v1`; `FORENSICS_STATE_DIR`, default
`~/.local/state/zerobandwidth/forensics`; `FORENSICS_SOCKET`, default `service.sock` in the state directory;
`COCKPIT_FORENSICS_ROOT`, default `data/forensics`) and
mirror the app-facing ones in `.env.local` before the Studio starts. `--offline` on `setup`/`setup-geometry` requires the
exact cached archives; it is not permission to substitute tools. `start` creates a transient user service
(`zb-forensics.service`), not a unit enabled at boot. For isolated provisioning checks, `FORENSICS_UNIT=<another
unit>` with **all** roots and the socket inside a fresh sandbox supports provisioning and inspection only: controller
execution keeps its canonical `zb-forensics.service` cgroup requirement. F5 source is preserved **EXPERIMENTAL /
UNQUALIFIED**; installing F1–F4 does not install or qualify it.

## 5. Backup and restoration: source is not your work

The repository restores the application source and these instructions. It does not restore projects, accepted media,
trained weights, private configuration or Forensics evidence. Keep a separate, encrypted, off-machine backup.

**The simple, consistent backup** is a cold copy with the Studio stopped
(`ZB_STUDIO_ROOT="$PWD" bash scripts/spark/studio-ensure.sh down`), so that no file changes while it is copied. For
example, to a mounted disk:

```sh
B="/media/$USER/backup/zerobandwidth-$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$B"
rsync -a ~/work/zb-studio/zerobandwidth-studio/data ~/work/zb-studio/zerobandwidth-studio/.env.local "$B/app/"
rsync -a ~/work/zb-studio/ComfyUI/output ~/work/zb-studio/ComfyUI/input "$B/comfyui/"
rsync -a ~/work/zb-studio/ComfyUI/models/loras/cockpit "$B/loras/" 2>/dev/null
rsync -a ~/work/zb-studio/trainers/runs "$B/trainer-runs/" 2>/dev/null
```

The last two lines copy nothing if you never trained. Start the Studio again afterwards. Restore into the same paths,
with the Studio stopped, before starting it: records name files by their place under `input/` and `output/`, so keep
the folder layout unchanged.

### Inventory the actual configured roots

Record the resolved absolute locations, external mounts and symlink targets in a private manifest. Never assume that
all state is inside the Git checkout.

| Backup component | Default or configuration | Recovery class |
|---|---|---|
| Project and library state | Serving checkout `data/`, including `db.json`, character/location/item/voice/motion/style stores, Ingredients, Signal, activity, source pages, backups and journals | Unique user data |
| SQLite records | `COCKPIT_DB_PATH`, default `data/cockpit.db`, plus any WAL/journal sidecars during a cold snapshot | Unique job, receipt, planning, Lab, training and Forensics records |
| Original uploads and frozen render inputs | `COMFY_INPUT_DIR`, including `zerobandwidth-runs/<runId>/` | Unique input bytes bound by receipts |
| Stills, clips, audio and exports | `COMFY_OUTPUT_DIR` | Unique generated/accepted media; not a cache |
| Trained assets and continuation state | `ZB_TRAINERS_DIR` and `COCKPIT_TRAINERS_DIR`, both default `~/work/zb-studio/trainers` | Unique run datasets, captions, configs, checkpoints, optimizer state, samples and logs |
| Registered adapters | `COMFY_MODELS_DIR/loras` and the matching SQLite adapter/training records | Unique trained weights and their provenance |
| Forensics objects and durable service state | `COCKPIT_FORENSICS_ROOT`, default `data/forensics` | Originals, derived results, scratch, exports, `service-state`, authority generations and admission records |
| Riemann Lab objects | `COCKPIT_RIEMANN_ROOT`, default `riemann/` beside the SQLite database (`data/riemann`): `inputs`, `artifacts`, `attempts`, `reports`; its records are in the same SQLite database | Unique uploaded inputs, `.zre` archives, restored files and run reports |
| Riemann Lab providers and private recovery identities | `~/.local/share/zerobandwidth/riemann-providers/` (age, Lean and the published exports, each with a `provider.json` of pins), the built native kernel (`ZB_RIEMANN_NATIVE_KERNEL`) and any recovery identity registered on the host | Providers are re-acquirable from their pinned scripts; a private recovery identity is a secret, so back it up encrypted or encrypted archives cannot be restored |
| Forensics runtime/capsule identities | `FORENSICS_RUNTIME_DIR`, `FORENSICS_GEOMETRY_DIR`, `FORENSICS_SPATIAL_DIR` | Installation identities; a fresh provisioning creates new ones |
| Local configuration | `.env.local`, user-unit files/drop-ins, mount/path configuration and credential stores | Private; encrypt separately and never commit values |
| Other original media | Source folders you imported from | Unique files not included in Git |
| Downloaded model files | Configured ComfyUI/Brain model roots, manifests, exact hashes and versions | Usually redownloadable after credential/license setup |
| Build/dependency caches | `.next`, `node_modules`, architecture-specific virtual environments, temporary previews | Rebuildable; not a substitute for state or runtime evidence |

`COCKPIT_DB_PATH` relocates SQLite only. Ordinary JSON stores still use the serving checkout's `data/`. `ZB_TEST_*`
variables are test-only isolation controls, not installation settings. Align both trainer-root overrides when
customized.

Project `db.json` holds Shot references and Editor V2 sequence/history/export records. SQLite retains Run/receipt
identities, frozen graph snapshots and the input registry. A media reference resolves its `type`, `subfolder` and
`filename` against the configured ComfyUI input/output root, so neither database alone recovers a project. Preserve
both complete media trees, including historical takes. Editor sequence exports normally live at
`output/export/<project-slug>/<exportId>/sequence.mp4`; voice samples use `output/audio/voices/`. Model manifests do
not recover your own trained LoRAs.

### Example private backup manifest

Use real local values only in the private backup, never in this document or Git.
The file inventory should record relative names, byte lengths, SHA-256, modes,
ownership and any intentional links. Keep its own checksum alongside the backup.

```json
{
  "schema": "zerobandwidth-recovery-manifest/v1",
  "createdUtc": "<UTC timestamp>",
  "source": {
    "repository": "<owner>/<repository>",
    "commit": "<full commit>",
    "tree": "<Git tree>"
  },
  "host": {"profile": "dgx-spark", "architecture": "aarch64"},
  "consistency": {
    "writersQuiesced": true,
    "ledgerIdle": true,
    "sqliteMethod": "<SQLite backup API or cold complete file set>"
  },
  "roots": {
    "projectData": "<absolute data directory>",
    "cockpitDb": "<absolute SQLite file>",
    "comfyInput": "<absolute input directory>",
    "comfyOutput": "<absolute output directory>",
    "models": "<absolute models directory>",
    "trainers": "<absolute trainers directory>",
    "forensics": "<absolute evidence directory>"
  },
  "entries": [
    {
      "role": "<component from inventory>",
      "backupRelative": "<component directory>",
      "sourceRoot": "<configured root>",
      "required": true,
      "sha256Inventory": "<relative inventory file>",
      "restoreMode": "<exact-bytes, redownload or rebuild>"
    }
  ]
}
```

### Consistent capture and isolated restoration

1. Confirm the queue is idle, stop all application, planning, Forensics and training writers through their own
   commands (`studio-ensure.sh down`, `forensics-server.sh stop`, a training run at a checkpoint), and confirm they
   have stopped. Do not interrupt active work to take a backup.
2. Record the source release, the dependency, model and capsule identities, and the actual service and path
   configuration. Keep secret values in encrypted storage, not in the file inventory.
3. With the Studio stopped, a cold copy of the complete file set is consistent: keep any `-wal`, `-shm` or
   rollback-journal sidecars with the same database image. Never copy a live database file alone or mix snapshot ages.
   SQLite's backup API or `VACUUM INTO`, followed by `PRAGMA integrity_check` on the snapshot, is the alternative.
4. Copy the complete inventoried data, media and evidence trees; verify per-file hashes and metadata, and keep an
   independent encrypted off-machine copy. Do not use hard-link farms for immutable Forensics objects: their readers
   require the exact permitted link count. Preserve private directory and file modes.
5. Test a restore into an empty destination first. Install the recorded release without starting the Studio. Restore
   the configuration, state stores, media and unique weights before the first start.
6. Reproduce the original root and path mapping where records pin absolute paths. Restore relative subfolders and
   filenames unchanged. A path relocation needs a reviewed migration; never edit receipt hashes or accepted inputs.
7. Keep a copy of the restored database before the first start, which may migrate its schema. (An upgrade whose
   `lib/server/sqlite.ts` changed takes such a copy itself; see "Rolling back".) Verify database integrity, expected
   records, representative media hashes and readable historical receipts. A copied `running` row is not permission
   for fresh GPU work: the queue's sweep settles it.
8. Start the Studio, then verify that projects, the library and the Editor read back, that media opens, and that
   history is there. A new generation is a separate check.

### Forensics authority recovery limitation

Copied bytes do not preserve filesystem identity. `authority_store.py` seals
anchor directory/log/lock device and inode identities; generation witnesses also
bind file identity and, for legacy entries, ctime. A restore onto a new filesystem
can therefore retain every byte yet refuse historical execution authority. Do not
rewrite anchors/witnesses, erase generations or weaken guards to make it start.
Preserve the original authority files and any cold filesystem image as evidence;
a supported authority-recovery/re-admission procedure needs separate validation.
Fresh tool provisioning creates a new installation capsule. Preserve historical
capsules/receipts unchanged; provisioning does not transfer old scientific
qualification. F5 remains experimental/unqualified after installation or restore.

The workspace reset (`scripts/workspace-reset.mjs`, [WORKSPACE_RESET.md](WORKSPACE_RESET.md)) clears a workspace into
a sealed archive it can restore; it is not a disaster-recovery command.

## 6. Verification limits and troubleshooting

What has been verified, on DGX Spark hardware running DGX OS:

- **Isolated installation (2026-11-05).** In a disposable home, with its own ComfyUI root, unit directory, database and
  private ports, every installer stage ran inside a CPU-only fence (`tests/cpu_test_launcher.py`): the source from a
  Git bundle, the plans, ComfyUI from its lock, `--app`, `--build`, `--services --no-reload`, the node packs, a
  CPU-mode ComfyUI and the production build started and stopped, a synthetic project created and read back, every
  stage re-run, one file downloaded and verified through each model downloader, and the missing-credential and
  wrong-identity refusals. No GPU render, Brain or Voice stage, Forensics provisioning or full model download.
- **Reinstallation over an existing installation (2026-12-02).** Every stage, the Forensics tools, the start command,
  the Doctor (0 failures), 21 pages with no console error, a two-stage LTX video render of 73 frames on the new
  environment, the first upgrade, a rollback and a second upgrade. The downloaded models were reused, not downloaded
  again.
- **The installation lifecycle (2026-12-12)**, traced from the public documents with every script run against stub
  host commands: the stage order, the trainers precheck, the port-conflict refusal, the password-free start, the
  linger warning, the upgrade's `--plan` on the DGX itself, and the printed hints.

A full installation on a factory-reset DGX Spark, from the published documents of a release, has not been recorded
yet.

| Boundary | Current meaning |
|---|---|
| DGX OS, driver, Python, FFmpeg/Perl/shared libraries | Inherited prerequisites, even when isolated provisioning passes |
| Node/npm bootstrap on a blank OS | Documented commands; an existing pinned runtime is not proof of a fresh bootstrap |
| ARM64 ComfyUI dependency closure | Hash-locked and reproduced (2026-11-05, CPU-fenced); `pip check`'s one upstream report (cusparselt 0.8.0's `manylinux2014_sbsa` tag) accepted only with its proof |
| ARM64 audio/QA environment | Hash-locked CPU environment installed by `setup-studio.sh --qa`; Doctor's QA, bridge and song-measure checks pass on the Spark |
| GGUF, ComfyUI and Voice weights / genuine Director inference | Installation and verification contracts; check a real conversation and a real render yourself |
| A release that changes `package-lock.json` | The procedure in §2 follows from the upgrade's refusal; it has not yet been run on a release |
| RTX 5090, other NVIDIA GPUs | Not covered by this release (§3, "Supported hardware") |
| Forensics on any host but the DGX Spark | Not supported by host policy |
| Historical Forensics authority on a new filesystem | Cannot silently resume; inode/ctime seals need a separately validated recovery design |
| GPU generation / end-to-end filmmaking | Needs real renders and your own judgement, not static or fixture checks |

For a missing dependency, run the relevant read-only `--plan`, `--check`, `--verify`, health or Doctor command first.
A model size or SHA-256 mismatch is not repaired by overwriting an accepted file: preserve it and resolve where it
came from. A port conflict is an ownership problem. A broken data symlink is a missing mount. A capsule or authority
seal mismatch is a recovery boundary, not a reason to delete journals or reseal records. Keep failures explicit; do
not use reset scripts or hardware overrides as installation shortcuts.

Initial installation, verification, upgrade and restoration are separate operations: the stages create missing
components, verification changes nothing, upgrades are slot switches with a rollback, and a restoration follows the
private manifest before the first start.
