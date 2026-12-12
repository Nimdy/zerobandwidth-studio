# Installing ZeroBandwidth Studio

> **This guide applies from the first source release.** The repository holds no source yet. Each release's notes name
> the exact commit it was verified at. Install that release, not an arbitrary commit.

This guide installs ZeroBandwidth Studio on an **NVIDIA DGX Spark running NVIDIA DGX OS**. That is the only host this
release supports ([HARDWARE.md](guide/HARDWARE.md)). It assumes a clean DGX OS and an ordinary user account.

ZeroBandwidth Studio installs in **explicit stages**. Every installer prints a read-only plan with `--plan` and changes
nothing until you name a stage. Stages refuse to overwrite what already exists. An existing environment, unit,
database or model file with different bytes is reported and left alone, never silently replaced.

Read [SECURITY.md](../SECURITY.md) first. The Studio has no login and must stay on `127.0.0.1`.

**Contents**
- [Before you begin](#before-you-begin)
- [1. Prerequisites](#1-prerequisites)
- [2. Get the source](#2-get-the-source)
- [3. Check that your system is ready](#3-check-that-your-system-is-ready)
- [4. Install on a DGX Spark](#4-install-on-a-dgx-spark)
- [5. Optional components](#5-optional-components)
- [6. First start and verification](#6-first-start-and-verification)
- [7. Logging out, rebooting and shutting down](#7-logging-out-rebooting-and-shutting-down)
- [8. Upgrades, rollback, backups and uninstalling](#8-upgrades-rollback-backups-and-uninstalling)

## Before you begin

You need:
- **An NVIDIA DGX Spark** (GB10) running **NVIDIA DGX OS** (Ubuntu 24.04, aarch64) with its 580-family driver and
  CUDA 13. ZeroBandwidth Studio installs no GPU driver. If the OS or driver is damaged, restore it with NVIDIA's own
  DGX Spark recovery procedure first.
- **An ordinary user account with `sudo`.** Run every command in this guide as that user, never as root. `sudo` is
  needed only for the system packages in §1 and for two optional settings in §7.
- **Internet access** to GitHub, Hugging Face, the Python Package Index, the PyTorch package index and the npm
  registry. A DGX without GitHub access can receive the source as a Git bundle (§2).
- **A Hugging Face account** (free), with a *Read* access token from https://huggingface.co/settings/tokens. Several
  model repositories are gated, and you accept their terms on the website (§4.3).
- **Disk:** at least **500 GB free** on the filesystem that holds your home directory. The required models are about
  130 GB, every optional model group adds about 170 GB, and the software environments and your own media need room on
  top. The readiness check warns below 500 GB and fails below 150 GB.
- **Time:** the downloads are large and the first stages compile and install a lot of software. Plan for several
  hours on a typical connection. Every stage can be run again after an interruption.

The installation lives in fixed places under your home directory, and the scripts default to them:

| Path | What |
| --- | --- |
| `~/work/zb-studio/zerobandwidth-studio` | the source and the application (**use exactly this path**) |
| `~/work/zb-studio/ComfyUI` | ComfyUI, its Python environment, models, inputs and outputs |
| `~/cockpit-brain` | the Director's language models |
| `~/cockpit-audio-venv` | the audio and measurement environment |

## 1. Prerequisites

Check the machine first:

```sh
uname -m
nvidia-smi --query-gpu=name,driver_version --format=csv,noheader
ls /usr/local/cuda/bin/nvcc /usr/local/cuda/bin/ptxas
```

Expected: `aarch64`; a line beginning `NVIDIA GB10, 580.`; and both paths printed. If any of these is different, stop:
this is not a supported DGX Spark installation, and no later step fixes it.

Install the system packages once:

```sh
sudo apt-get update
sudo apt-get install -y git curl tar ca-certificates build-essential cmake ninja-build pkg-config \
  python3.12 python3.12-venv python3.12-dev ffmpeg libsndfile1 libgl1 libglib2.0-0 libgomp1 perl unzip zstd \
  espeak-ng rsync
python3.12 --version
```

Expected: `Python 3.12.3`. The installers require exactly that version, which DGX OS ships. Do not install another
Python next to it.

Install Node **22.22.2** and npm **10.9.7** with a pinned nvm, in your home directory (no `sudo`):

```sh
git clone --branch v0.40.3 --depth 1 https://github.com/nvm-sh/nvm.git "$HOME/.nvm"
. "$HOME/.nvm/nvm.sh"
nvm install 22.22.2
nvm alias default 22.22.2
npm install --global npm@10.9.7
node --version
npm --version
```

Expected: `v22.22.2` and `10.9.7`. The Studio's web service finds Node at `~/.nvm/versions/node/v22.22.2`, so install
it with nvm exactly like this.

Load nvm in every new terminal:

```sh
cat >> "$HOME/.bashrc" <<'EOF'
export NVM_DIR="$HOME/.nvm"
[ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh"
EOF
```

Open a new terminal, or run `. "$HOME/.nvm/nvm.sh"`, and check `node --version` again before continuing.

## 2. Get the source

Find the release you want on the repository's **Releases** page. Its notes name a tag (for example `v0.1.0`) and,
under **Verification**, the exact commit. Put the tag in a variable, then clone:

```sh
ZB_RELEASE=vX.Y.Z      # replace with the release tag
mkdir -p "$HOME/work/zb-studio"
git clone https://github.com/Nimdy/zerobandwidth-studio.git "$HOME/work/zb-studio/zerobandwidth-studio"
cd "$HOME/work/zb-studio/zerobandwidth-studio"
git checkout --detach "$ZB_RELEASE"
git rev-parse HEAD
```

The last line must print the commit that the release notes name. If it does not, stop and ask in Discussions.

**A DGX without access to GitHub.** On a computer that can reach GitHub, make a Git bundle:

```sh
git clone https://github.com/Nimdy/zerobandwidth-studio.git zb-source
cd zb-source
git bundle create ../studio.bundle HEAD --branches --tags
sha256sum ../studio.bundle
```

Copy `studio.bundle` to your home directory on the DGX (for example with `scp`). Then, on the DGX:

```sh
sha256sum ~/studio.bundle          # must print the same value as on the other computer
git bundle verify ~/studio.bundle  # must say "The bundle records a complete history."
ZB_RELEASE=vX.Y.Z                  # replace with the release tag
mkdir -p "$HOME/work/zb-studio"
git clone ~/studio.bundle "$HOME/work/zb-studio/zerobandwidth-studio"
cd "$HOME/work/zb-studio/zerobandwidth-studio"
git checkout --detach "$ZB_RELEASE"
git rev-parse HEAD
git remote set-url origin https://github.com/Nimdy/zerobandwidth-studio.git
```

**From here on, run every command from `~/work/zb-studio/zerobandwidth-studio`** unless a step says otherwise. After
installation, never run `git checkout` or `git pull` in this directory. Upgrades use their own command
([UPGRADING.md](guide/UPGRADING.md)).

## 3. Check that your system is ready

```sh
bash scripts/zb-ready.sh --check
```

It checks the following, read-only:
- the architecture, OS, GPU, driver and CUDA;
- Python 3.12.3, Node 22.22.2 and npm 10.9.7;
- the build and media tools, free disk, memory, the Studio's ports and the systemd user manager;
- linger;
- whether a Hugging Face credential is configured (it never reads the value);
- whether the source repository is reachable.

It installs nothing. It ends with a line like `== DGX: 17 pass, 4 warn, 0 fail`. Continue only with **0 fail**.

| Line | What to do |
| --- | --- |
| `FAIL architecture …`, `FAIL nvidia-smi missing`, `FAIL … ptxas missing` | Not a DGX Spark with its DGX OS driver stack. Restore DGX OS; the Studio cannot fix this. |
| `FAIL Python 3.12.3 required`, `FAIL python3.12-venv missing` | Install the packages in §1. |
| `FAIL Node 22.22.2 required`, `FAIL npm 10.9.7 required` | Follow the nvm steps in §1, then open a new terminal. |
| `FAIL missing tools: …` | Install the named tools with `sudo apt-get install -y …` (they are all in the §1 package line). |
| `FAIL … GB free: not enough for the models` | Free disk space in your home filesystem. |
| `FAIL no systemd user manager` | Log in normally (a desktop or SSH session) as that user, not with `su` or `sudo -u`. |
| `WARN no Hugging Face credential` | Expected now. You log in during §4.3. |
| `WARN linger off` | Expected on a fresh DGX. See §7. |
| `WARN optional tools missing: espeak-ng ninja` | Optional. Both are in the §1 package line. |
| `WARN libsndfile1 not found` | Install it with `sudo apt-get install -y libsndfile1`. |
| `WARN ports in use: …` | On a fresh DGX nothing should hold 3000, 8188, 8090, 8091, 8092 or 8095. Find the program with `sudo ss -ltnp` and stop it. Two Studios cannot share one machine. |
| `WARN the source repository … is not reachable` | Fine if you brought the source as a bundle (§2). |

`bash scripts/zb-ready.sh` without `--check` asks how you work:
- Answer **1** if you do everything on the DGX itself. It then runs the same checks.
- Answer **2** (the default) only if you edit and run Git on another computer and want that computer to reach the DGX
  over SSH. Run it on that computer. It creates a dedicated SSH key and installs it on the DGX: you type the DGX
  password once, for `ssh-copy-id`, and it is never stored. It then writes an SSH alias, proves a password-free login
  and runs the checks on the DGX. Remember the alias name you chose: the upgrade command can use it
  ([UPGRADING.md](guide/UPGRADING.md)).

## 4. Install on a DGX Spark

Run the stages one at a time, in this order. Each one ends with `Selected stages completed.` when it succeeded, followed
by a reminder that this is not a qualification and the security notice. Any line beginning `ERROR:`,
`… refused`, `✗` or `NOT ACCEPTED` means the stage did not succeed. Read the line, fix the cause, and run the same
stage again: a rerun checks and keeps what is already correct.

No environment variables are needed with the default paths. The installer recognises the GB10 by itself.

### 4.1 The plan (read-only)

```sh
bash scripts/spark/setup-studio.sh --plan
```

It starts with `PLAN ONLY — no files, downloads, databases or services changed` and prints the paths it will use
(`profile=dgx-spark`, `architecture=aarch64`, `comfy=…/work/zb-studio/ComfyUI`). On a fresh machine these lines are
expected:
- `MISSING ComfyUI: run --comfy`;
- `App stage will create private .env.local`;
- the `trainers:` lines naming missing model files (§4.8).

`MISSING prerequisite: …` means §1 is not finished.

### 4.2 ComfyUI

```sh
bash scripts/spark/setup-studio.sh --comfy
```

This stage:
- clones ComfyUI and three node packs at pinned commits;
- creates their Python environment from a hash-locked list of 126 packages;
- accepts the environment only when it equals that list exactly.

It ends with `BOOTSTRAP_OK`, then `Selected stages completed.`

Along the way, `pip check` reports a known upstream fault: `nvidia-cusparselt-cu13 0.8.0 is not supported on this
platform`. The stage accepts it only after proving that the library is intact, and then prints
`ACCEPTED pip check report: …`. That line is expected. Any other `pip check` line is a real problem.

| Refusal | What to do |
| --- | --- |
| `Comfy bootstrap refused: requires Python 3.12.3` | Install the §1 packages. Do not use another Python. |
| `Comfy bootstrap refused:` followed by `existing venv …`, `… the venv was preserved`, `worktree is dirty at …`, `revision differs at …`, `origin differs at …` or `existing source is not a Git checkout …` | Something already exists at `~/work/zb-studio/ComfyUI` and does not match the release. Move it aside (`mv ~/work/zb-studio/ComfyUI ~/work/zb-studio/ComfyUI.old`) and run the stage again. |
| `pip check failed; … installed but NOT ACCEPTED` | Read the lines above it. Move `~/work/zb-studio/ComfyUI` aside and run the stage again. If it repeats, open an Installation problem issue. |
| A network error during cloning or `pip install` | Run the stage again. |

### 4.3 Hugging Face login and model terms

The `--comfy` stage installed the Hugging Face command-line tool inside ComfyUI's environment. Log in with it:

```sh
~/work/zb-studio/ComfyUI/venv/bin/hf auth login
~/work/zb-studio/ComfyUI/venv/bin/hf auth whoami
python3 scripts/huggingface-credentials.py --check
```

When `hf auth login` asks:
- paste your *Read* token;
- answer **n** if it asks whether to add the token as a Git credential.

`hf auth whoami` prints your account name. The last command prints `{"configured": true, …}`; it never prints the
token.

Do not run `pip install huggingface_hub` for this. Ubuntu 24.04 refuses a system-wide `pip install`
("externally-managed-environment"), and the Studio does not need one.

The token stays in `~/.cache/huggingface/token`. The installers read it from there and never pass it on a command
line.

Then, **signed in to huggingface.co as the same account**, open each gated repository below and accept its terms. A
token alone is not enough:
- https://huggingface.co/Lightricks/LTX-2.5
- https://huggingface.co/Lightricks/LTX-2.5-22b-IC-LoRA-Ingredients
- https://huggingface.co/Lightricks/LTX-2.5-22b-IC-LoRA-Clean-Plate
- https://huggingface.co/Lightricks/LTX-2.5-22b-IC-LoRA-Colorization
- https://huggingface.co/Lightricks/LTX-2.5-22b-IC-LoRA-Day-To-Night
- https://huggingface.co/Lightricks/LTX-2.5-22b-IC-LoRA-Deblur
- https://huggingface.co/Lightricks/LTX-2.5-22b-IC-LoRA-Decompression
- https://huggingface.co/Lightricks/LTX-2.5-22b-IC-LoRA-Pixel-Spatial-Upscaler
- https://huggingface.co/Lightricks/LTX-2.5-22b-IC-LoRA-Water-Simulation
- https://huggingface.co/Lightricks/LTX-2.5-22b-LoRA-Cinemagraph
- https://huggingface.co/Lightricks/LTX-2.5-22b-LoRA-Slow-Motion-Control

Read each model's licence before accepting it ([MODELS.md](guide/MODELS.md)).

### 4.4 The audio and measurement environment

```sh
bash scripts/spark/setup-studio.sh --qa
```

It ends with `QA_OK (no GPU import or execution)`, then `Selected stages completed.` An existing `~/cockpit-audio-venv`
that already equals its locks is kept as it is. One that does not is refused. Then run
`bash scripts/spark/setup-qa.sh --replace`, which moves it aside (it is renamed, never deleted) and installs a fresh one.

### 4.5 The application

```sh
bash scripts/spark/setup-studio.sh --app
```

It installs the application's packages from their lock (`npm ci`), writes a private `.env.local` with loopback
defaults, and creates an **empty database**. It ends with `Selected stages completed.`

| Refusal | What to do |
| --- | --- |
| `ERROR: install Node 22.22.2 first`, `ERROR: install npm 10.9.7 first` | Finish the nvm steps in §1. |
| `ERROR: existing .env.local must pin dgx-spark; left unchanged` | An old `.env.local` is in the directory. Move it aside and run the stage again. |
| `ERROR: data exists and is not a directory`, `ERROR: data is a broken symlink …` | Something unexpected is at `data`. Move it aside. |
| `Existing data/configuration preserved. Database initialization/migration was not run.` | Not an error: an existing database is never re-initialised. |

### 4.6 The Director's models

```sh
bash scripts/spark/setup-studio.sh --ai
```

It installs the following into `~/cockpit-brain`, about 31 GB of downloads, each checked by size and SHA-256:
- the llama.cpp runtime;
- the Director's chat model, its picture reader and its planner;
- a GPU build of the planner's server. This compiles on the CPU for several minutes and starts nothing.

It ends with `planner CUDA build: OK (…)`, then `Selected stages completed.`

If the GPU build fails, the models are already installed: the build is the last step. Read `~/cockpit-brain/cuda-build.log`,
then run `bash brain/build-planner-cuda.sh` to try the build again, or continue without it. Without it the planner
uses its CPU build, which is about four times slower.

### 4.7 The model weights

```sh
bash scripts/spark/setup-studio.sh --models
```

This downloads about **98 GB** into `~/work/zb-studio/ComfyUI/models` and checks every file's size and SHA-256 against
the release's locks. It runs two downloaders in turn:
- **The shared model set.** Lines read `⤓ <file>` while downloading, then `✓ downloaded and SHA-256 verified`. Lines
  `⤵ skip (legacy core optional): …` are expected. This part ends `All models present ✓`.
- **The DGX Spark's own files.** Lines read `▸ <repository> <file>` while downloading, then `✓ installed …`. Lines
  `· optional … (select this group or --all explicitly)` are optional groups that are not downloaded (§4.8 and
  [MODELS.md](guide/MODELS.md)).

Check the result at any time without downloading. The first command re-reads the shared set to check its hashes, which
takes a while:

```sh
COMFY_MODELS_DIR="$HOME/work/zb-studio/ComfyUI/models" bash ComfyUI/download-models.sh --core --verify-only
bash scripts/spark/fetch-models.sh --check
```

The first ends `All models present ✓`. In the second, every required file shows `✓` and the exit status (`echo $?`)
is 0. Set `COMFY_MODELS_DIR` exactly as shown: without it, the first command looks in `~/ComfyUI/models`, which is not
this installation.

**Interrupted?** Run `--models` again. Finished files are verified and kept, and a partial download continues where it
stopped.

**Already have the models?** After §4.2 and before this stage, move your existing ComfyUI `models/` folder in place of
`~/work/zb-studio/ComfyUI/models`. For the Director's GGUF files, use `~/cockpit-brain/models/` before §4.6. Files
with the right bytes are verified and reused, never downloaded again. Use real files: copy or move them, do not
hard-link them.

| Line | What to do |
| --- | --- |
| `✗ GATED, no HF_TOKEN: …` | Log in (§4.3), then run the stage again. |
| `✗ download failed: … (gated? …)` or a 403 | Accept that repository's terms on huggingface.co while signed in as the account you logged in with (§4.3), then run the stage again. Details are in `~/work/zb-studio/models-stage/<group>/hf-errors.log`. |
| `✗ … is present with a different sha256 …; left alone`, `✗ SHA-256 DRIFT`, `✗ BYTE-LENGTH DRIFT` | A file already there is not the pinned one. It is never overwritten. Move it aside if you want the pinned file, then run the stage again. |
| `✗ sha256 mismatch for <file>: … Delete the damaged download …/models-stage/<group>/<file>, then run this again.` | The download was damaged. Delete the file the line names (it is in `~/work/zb-studio/models-stage/<group>/`), then run the stage again. |
| `✗ ARTIFACT MISMATCH …`, `✗ FAILED: … (partial download retained …)` | Run the stage again. It resumes or starts that file over. |

### 4.8 Subject training (optional)

```sh
bash scripts/spark/setup-studio.sh --trainers
```

Training needs three **optional** model groups that §4.7 does not download: `ltx25-dev`, `ltx25-dev-bf16` and
`ltx25-bf16`, five files of about 141 GB together. Without them, this stage installs nothing and says so:
- `setup-trainers: nothing installed: the trainers link model files that are not in …`;
- one `bash scripts/spark/fetch-models.sh <group>` line per missing group;
- `SKIPPED STAGE: trainers`;
- `Selected stages completed, except:`, followed by `SKIPPED trainers (…)`.

That is a normal result. Training stays unavailable and everything else works.

To install the trainers, download the groups, then run the stage again:

```sh
bash scripts/spark/fetch-models.sh ltx25-dev
bash scripts/spark/fetch-models.sh ltx25-dev-bf16
bash scripts/spark/fetch-models.sh ltx25-bf16
bash scripts/spark/setup-studio.sh --trainers
```

It ends with `Trainer installs ACCEPTED.` and installs ai-toolkit and Lightricks' ltx-trainer 1.6.2 into
`~/work/zb-studio/trainers` from committed locks. An install that does not equal its lock ends
`INSTALLED BUT NOT ACCEPTED: …`. In that case, move `~/work/zb-studio/trainers` aside and run the stage again.

### 4.9 The first production build

```sh
bash scripts/spark/setup-studio.sh --build
```

It builds the application into its first slot and ends with
`initial slot: .next/slot-a BUILD_ID=… (…); Next serves it from its next start`. If the build fails, the last 20 lines
of the log are printed. The whole log is `.zb-next-build.log`.

`ERROR: .zb-next-slot exists: this installation already serves a slot` means the build is already installed. Updates
are upgrades, not this stage ([UPGRADING.md](guide/UPGRADING.md)).

### 4.10 The services

```sh
bash scripts/spark/setup-studio.sh --services
```

It writes two systemd user units and starts nothing:
- `installed zb-studio-next.service (source=…; not started)`;
- `wrote …/zb-comfy.service (…)`.

The units are not enabled at boot (§7). Existing unit files are refused (`existing … preserved`), never overwritten.

**After the login in §4.3**, you can also run the remaining stages in one command, in this order:

```sh
bash scripts/spark/setup-studio.sh --qa --app --ai --models --trainers --build --services
```

It stops at the first stage that fails. Fix the cause and run the same command again: the finished stages are
checked and kept. If `--build` already succeeded, the rerun refuses at `--build` (`.zb-next-slot exists`). In that
case run the remaining stages alone. Do not use `--all` on a fresh machine: it runs `--models` straight after
`--comfy`, before you have had a chance to log in.

## 5. Optional components

| Component | Install | Without it |
| --- | --- | --- |
| Forensics Lab tools | `bash forensics-server/forensics-server.sh plan` (read-only), then `bash forensics-server/forensics-server.sh setup`, then `bash forensics-server/forensics-server.sh setup-geometry`. The Studio's start command (§6) starts the service. | The Forensics Lab reports its analyzers unavailable. |
| Voice designer (Kokoro, CPU) | `bash voice-server/setup.sh`, then `bash voice-server/setup.sh --verify`. Start it from **Tools → System**. | Voice synthesis is unavailable; recording and audition still work. |
| Riemann Lab: encrypted exports | `bash scripts/riemann/providers/acquire-age.sh` (pinned and signature-verified) | Plain `.zre` exports only. |
| Riemann Lab: Lean checks | `bash scripts/riemann/providers/acquire-lean.sh`, then `bash scripts/riemann/providers/acquire-lean.sh --exports` | The Evidence view cannot start a Lean check. |
| Riemann Lab: native sample kernel | See below. | The TypeScript reference runs, with identical bytes but slower. |
| Lab live preview tiny decoder | No installer stage provides it in this release. | The Lab uses its RGB preview. |

The native sample kernel is built with the system compiler and then named in `.env.local`:

```sh
node scripts/riemann/build-native.mjs --out "$HOME/.local/share/zerobandwidth/riemann-native"
echo "ZB_RIEMANN_NATIVE_KERNEL=$HOME/.local/share/zerobandwidth/riemann-native/zbr_samples.node" >> .env.local
```

Restart the Studio afterwards (§7). It loads the kernel only after the kernel passes a self-test against the reference.

## 6. First start and verification

```sh
cd ~/work/zb-studio/zerobandwidth-studio
bash scripts/spark/up-studio.sh
```

It starts the following, in order, and prints a `▸` heading for each one:
1. STUDIO mode;
2. the workload and host-memory checks;
3. the Director's chat model;
4. the picture reader;
5. the Forensics service, if installed (otherwise `· not installed on this machine …; skipped`);
6. the ComfyUI node packs;
7. ComfyUI;
8. the web application on port 3000.

The first start can take several minutes. It waits up to 240 seconds for ComfyUI and 420 seconds for the web
application. It ends with `✓ Spark STUDIO is up (…)`, a status summary and the security notice. It never asks for a
password.

Expected on a fresh DGX:
- a `⚠ linger is off for <you>` warning (§7);
- a `swappiness stays 60: this account cannot write it` message with two `sudo` commands (§7).

Its closing lines say where to open the Studio: `on this DGX: http://127.0.0.1:3000`, and the SSH tunnel to use from
another computer.

| Refusal | What to do |
| --- | --- |
| `✗ port 8188 is already in use, so ComfyUI cannot start …` or `✗ port 3000 is already in use, so Next cannot start …` | Another program holds the port, and the line names it (`Listener: …`). Stop that program, then run the command again. Two Studios cannot share one machine's ports. |
| `ERROR: STUDIO_MODE_FAILED: … MemAvailable` | Less than 64 GiB of memory was free for 10 minutes. Close other memory-heavy programs (`free -g` shows what is available), then run the command again. |
| `✗ ComfyUI did not answer within 240s` | Read `journalctl --user -u zb-comfy.service -n 50`. Run `bash scripts/spark/up-studio.sh --check` to find missing pieces. |
| `✗ Next did not answer within 420s` | Read `journalctl --user -u zb-studio-next.service -n 50`. |
| `✗ … .env.local must pin COCKPIT_HARDWARE_PROFILE=dgx-spark` | The `--app` stage did not run, or `.env.local` was edited. Run §4.5. |
| `⚠ brain did not start; the Director stays offline` | Run `bash brain/setup.sh --verify`. If files are missing, run §4.6 again. |

Then verify:

```sh
curl --fail http://127.0.0.1:3000/api/health
bash scripts/spark/up-studio.sh --check
ZB_STUDIO_ROOT="$PWD" bash scripts/spark/studio-ensure.sh status
```

- `curl` prints a JSON answer that includes `"profileId":"dgx-spark"`.
- `--check` runs the Doctor, read-only. It must end with `✓ doctor: 0 failure(s), …`. Each `FAIL` line names what is
  missing and the command that installs it. Warnings for components you chose not to install are expected.
- `status` shows the services and the build being served.

**Open the Studio.** On the DGX's own desktop, open `http://127.0.0.1:3000` in its browser. From another computer,
open an SSH tunnel and keep it running:

```sh
ssh -N -L 3001:127.0.0.1:3000 <your user>@<the DGX's address>
```

Then browse to `http://127.0.0.1:3001` on that computer. Never open the Studio's ports to a network in any other way
([SECURITY.md](../SECURITY.md)).

A fresh install is empty: no projects, characters or history. **Tools → System** shows every service and why a stopped
one is stopped. Continue with [Getting started](guide/GETTING_STARTED.md).

## 7. Logging out, rebooting and shutting down

**Logging out.** By default, systemd stops every Studio service when your last login session on the DGX ends. That
includes closing the SSH session that started the Studio. To keep the Studio running while you are logged out, enable
linger once:

```sh
sudo loginctl enable-linger "$USER"
```

`bash scripts/zb-ready.sh --check` then shows `PASS linger on`, and the start command stops warning.

**Memory setting (recommended).** DGX OS swaps idle programs out early, and that includes the Director's models while
a render runs. Each start prints this reminder until you apply the setting once:

```sh
sudo sysctl -w vm.swappiness=1
echo 'vm.swappiness=1' | sudo tee /etc/sysctl.d/99-zb-spark-studio.conf
```

The second line keeps the setting after a reboot. The next start prints `swappiness already 1`.

**After a reboot, nothing of the Studio runs.** The services are not started at boot in this release. Log in and start
everything again with the same command:

```sh
cd ~/work/zb-studio/zerobandwidth-studio
bash scripts/spark/up-studio.sh
```

It brings back every service you installed, and does nothing for a service that is already running. A planning pass
that a reboot interrupted starts again by itself. A render that was running when the machine went down does not
complete. Check the render queue after a reboot and start that work again.

**Shutting down:**

```sh
cd ~/work/zb-studio/zerobandwidth-studio
ZB_STUDIO_ROOT="$PWD" bash scripts/spark/studio-ensure.sh down
```

It stops the web application first, then ComfyUI, the Director's models, the voice server and the Forensics service.
It then reports the memory available.

It refuses while work would be lost:
- `✗ a render is in flight`;
- `✗ work is queued or running; stopping now would strand it:`, followed by the work;
- `✗ a training run is live …`.

Wait for the work to finish, or stop it in the app, then run the command again. `--force` stops the Studio anyway and
strands that work, so use it only when you accept that.

It ends with `Bring it back with: bash …/scripts/spark/up-studio.sh`: to start again, use that same start command.

**After changing `.env.local`**, shut down and start again. The start command does not restart a service that is
already running, so running it alone does not apply the change.

## 8. Upgrades, rollback, backups and uninstalling

[UPGRADING.md](guide/UPGRADING.md) covers the following:
- configuration;
- the one-command upgrade with automatic rollback, and the rollback command;
- releases that change dependencies;
- what to back up (the repository does not hold your work);
- the manual uninstall procedure.

Problems? Start with [TROUBLESHOOTING.md](guide/TROUBLESHOOTING.md). Then open an **Installation problem** issue with
the following:
- the stage;
- its full output;
- the output of `bash scripts/zb-ready.sh --check`.

Remove tokens and private paths from anything you paste.
