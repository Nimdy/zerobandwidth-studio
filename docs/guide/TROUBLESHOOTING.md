# Troubleshooting and frequently asked questions

Start with the read-only checks. They change nothing and usually name the problem. Run them on the DGX, from
`~/work/zb-studio/zerobandwidth-studio`:

```sh
bash scripts/zb-ready.sh --check                                     # the system
bash scripts/spark/up-studio.sh --check                              # the installation (the Doctor; 0 failures expected)
curl http://127.0.0.1:3000/api/health                                # the web application and its build
ZB_STUDIO_ROOT="$PWD" bash scripts/spark/studio-ensure.sh status     # services, the slot serving, training
```

In the Studio, **Tools → System** shows every service and why a stopped one is stopped, and **Tools → Logs** shows
recent events. Each service's own log is in the journal, for example
`journalctl --user -u zb-studio-next.service -n 50` or `journalctl --user -u zb-comfy.service -n 50`.

## Installation

| Symptom | Cause and fix |
| --- | --- |
| `node: command not found`, or `install Node 22.22.2 first`, in a new terminal | nvm is not loaded in that shell. Add the two nvm lines to `~/.bashrc` ([INSTALL.md §1](../INSTALL.md#1-prerequisites)) and open a new terminal. |
| `pip install huggingface_hub` fails with "externally-managed-environment" | Expected on Ubuntu 24.04, and not needed. Log in with the CLI the `--comfy` stage installed: `~/work/zb-studio/ComfyUI/venv/bin/hf auth login` ([INSTALL.md §4.3](../INSTALL.md#43-hugging-face-login-and-model-terms)). |
| `zb-ready.sh --check` warns `libsndfile1 not found` | Install it with `sudo apt-get install -y libsndfile1`. |
| A stage says an existing environment, unit or `.env.local` is preserved or refused | Intended: stages never overwrite. Move the old item aside (never delete what you may need), then run the stage again. |
| `pip check` reports `nvidia-cusparselt-cu13 0.8.0 is not supported on this platform` | A known upstream wheel-tag fault. The ComfyUI stage accepts it only after proving the library is intact (`ACCEPTED pip check report`). Any other `pip check` line is a real problem. |
| `--models` reports `GATED, no HF_TOKEN`, a **403**, or `download failed … (gated? …)` | Either you are not logged in, or the account has not accepted that repository's terms. Log in, accept the terms on the repository page while signed in as the same account, then run `--models` again. Files already downloaded are kept. |
| `--models` reports a file with different bytes (`SHA-256 DRIFT`, `BYTE-LENGTH DRIFT`, `present with a different sha256`) | An existing file is not the pinned one. It is left alone. Move it aside if you want the pinned file, then run the stage again. |
| `sha256 mismatch for <file> … Delete the damaged download …/models-stage/<group>/<file>, then run this again.` | A damaged download, left in `~/work/zb-studio/models-stage/<group>/`. Delete the file the line names and run the stage again. |
| `--trainers` ends `SKIPPED trainers` | Normal without the optional model groups `ltx25-dev`, `ltx25-dev-bf16` and `ltx25-bf16`. Nothing was installed and the other stages continued. To train, fetch the three groups with `bash scripts/spark/fetch-models.sh <group>`, then run `--trainers` again. |
| `--trainers` says `INSTALLED BUT NOT ACCEPTED` | The environment does not equal its lock. Read the line above it, move `~/work/zb-studio/trainers` aside, and run the stage again. |
| The planner's CUDA build fails during `--ai` | Read `~/cockpit-brain/cuda-build.log`, and check that `/usr/local/cuda/bin/nvcc` exists. The models are already installed; `bash brain/build-planner-cuda.sh` retries the build. Without it the planner uses its CPU build, about four times slower. |
| `npm ci` or the build fails | Check that `node --version` is v22.22.2 and `npm --version` is 10.9.7. The build's log is `.zb-next-build.log`. |
| `.zb-next-slot exists: this installation already serves a slot` | `--build` already ran. Updates are upgrades ([UPGRADING.md](UPGRADING.md)). |

## Running

| Symptom | Cause and fix |
| --- | --- |
| After a reboot nothing answers | Expected: nothing of the Studio starts at boot in this release. Run `bash scripts/spark/up-studio.sh` from the installation directory. |
| The Studio stops when you log out or close the SSH session | Linger is off. Enable it once with `sudo loginctl enable-linger "$USER"` ([INSTALL.md §7](../INSTALL.md#7-logging-out-rebooting-and-shutting-down)). |
| `port 3000 is already in use, so Next cannot start` (or port 8188 for ComfyUI) | Another program or another installation holds the port, and the line names it. Stop that program (`sudo ss -ltnp` shows it), then start again. Two Studios cannot share one machine's ports. |
| `STUDIO_MODE_FAILED: … MemAvailable` when starting | Less than 64 GiB of memory was free for 10 minutes. Close other memory-heavy programs (`free -g`), then start again. |
| `ComfyUI did not answer within 240s` or `Next did not answer within 420s` | Read that service's journal (above), then run `bash scripts/spark/up-studio.sh --check`. |
| Every start prints `swappiness stays 60: this account cannot write it` | A reminder, not an error. Apply the two `sudo` lines it prints once ([INSTALL.md §7](../INSTALL.md#7-logging-out-rebooting-and-shutting-down)). |
| `forensics is running but failed its own isolation check` | Typically after a DGX OS update, which changes the system files its pinned tools were checked against. Film and the Lab do not need it. To re-pin it: `bash forensics-server/forensics-server.sh stop`, `bash forensics-server/forensics-server.sh setup --offline`, `bash forensics-server/forensics-server.sh setup-geometry --offline`, then `bash forensics-server/forensics-server.sh start`. Upgrades refuse until it is healthy. |
| `studio-ensure.sh down` refuses: `a render is in flight`, `work is queued or running`, `a training run is live` | It protects unfinished work. Wait, or stop the work in the app, then run it again. `--force` stops anyway and strands that work. |
| The browser cannot reach `http://127.0.0.1:3001` | The SSH tunnel is not open (`ssh -N -L 3001:127.0.0.1:3000 <user>@<the DGX's address>`), or the Studio is down (`studio-ensure.sh status`). On the DGX's own desktop, use `http://127.0.0.1:3000`. |
| A render waits in the queue | One GPU job runs at a time. The queue shows what is ahead. |
| A render is **refused** with a memory reason | The resource guardian protected the machine. It does not retry by itself. Wait for other work to finish, close other GPU programs, then render again. |
| A feature is missing or "offered on the DGX Spark only" | Host policy: the feature is not offered on this hardware ([CAPABILITIES.md](CAPABILITIES.md)). |
| The Director is slow | Check the planner's GPU build: `bash brain/build-planner-cuda.sh --check` should print `planner CUDA build: OK`. The planner loads on demand, so the first pass after a render includes loading it. |
| A clip doesn't move the way the words say | Video models follow a direction more reliably than an amount, and they draw what the words name. See the in-app guide's motion notes, and keep several takes. |
| The Studio looks like it remembers old settings | Your browser keeps a few view preferences for its address. Clear the site data for `127.0.0.1:3001`. |
| A change to `.env.local` has no effect | The start command does not restart running services. Shut down (`studio-ensure.sh down`), then start again. |
| Something went wrong after an upgrade | Roll back ([UPGRADING.md](UPGRADING.md#rolling-back)), then report it with the release and the upgrade's output. |

## Frequently asked questions

**Does anything leave my machine?** No. Generation, the Director and every lab run locally. Network access is only for
installing pinned software and the models you choose to download.

**Do I need an account or a login?** No, and there is none, which is why the Studio must stay on `127.0.0.1`
([SECURITY.md](../../SECURITY.md)).

**Does the Studio start by itself at boot?** No, not in this release. After a reboot, run
`bash scripts/spark/up-studio.sh`. Enable linger so that it keeps running after you log out.

**Is there a setup wizard?** No. Installation is the readiness check and the staged installer
([INSTALL.md](../INSTALL.md)). Then **Tools → System** and the Doctor (`bash scripts/spark/up-studio.sh --check`) say
what still needs setting up.

**Is there an uninstaller?** No script. Uninstalling is a short manual procedure
([UPGRADING.md](UPGRADING.md#uninstalling)).

**Can I use my existing ComfyUI models?** Yes. After the `--comfy` stage, put your `models/` folder in place of
`~/work/zb-studio/ComfyUI/models` before `--models`. Files with the right bytes are reused
([INSTALL.md §4.7](../INSTALL.md#47-the-model-weights)).

**Can I run it on another GPU?** Not with this release. It supports the NVIDIA DGX Spark on DGX OS only
([HARDWARE.md](HARDWARE.md)).

**Who owns what I make?** Your projects, media, trained adapters and research data are yours. Each model's own licence
governs its outputs and derivatives ([MODELS.md](MODELS.md)).

**Is the Riemann Lab claiming to prove the Riemann Hypothesis?** No. It computes finite numerical checks and checks
published formal exports. It claims no proof.

**How do I report a bug or ask for a feature?** Use the forms under **Issues → New issue**, or ask in Discussions. A
security problem goes to private reporting ([SECURITY.md](../../SECURITY.md)).
