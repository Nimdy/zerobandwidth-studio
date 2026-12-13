# Supported hardware and resource requirements

| Host | Status in this release | What runs |
| --- | --- | --- |
| **NVIDIA DGX Spark** (GB10, 128 GB unified memory) on **NVIDIA DGX OS** (Ubuntu 24.04, aarch64) | **Supported.** Developed and tested here. | Everything: the DGX-only motion methods, training, the Forensics Lab and the Director's large planner. |
| NVIDIA RTX 5090 | Not covered by this release | The source contains a separate profile for it, but this release does not document, test or support installing it. |
| Other NVIDIA GPUs | Not supported | No installer accepts them. The application has a generic NVIDIA profile, but it is conservative and unqualified: it reports such a host as not qualified to render. |
| CPU only, macOS, AMD GPUs | Not supported | — |

The installer requires aarch64 and detects the NVIDIA GB10. The start command refuses to run on any GPU but a GB10, so
setting a hardware profile by hand does not make another machine work. The Studio decides
what a host may run from its hardware profile. A lane a host cannot run is refused before any GPU work, with the
reason, rather than substituted with a lower-quality model.

## What a DGX Spark needs

| Resource | Requirement |
| --- | --- |
| Operating system | NVIDIA DGX OS (Ubuntu 24.04, aarch64) with its 580-family driver and CUDA 13 (`/usr/local/cuda/bin/nvcc` and `ptxas`). ZeroBandwidth Studio installs no driver. |
| Software | Python 3.12.3 (as DGX OS ships it), Node 22.22.2 and npm 10.9.7 through nvm, and the packages in [INSTALL.md §1](../INSTALL.md#1-prerequisites). `bash scripts/zb-ready.sh --check` checks them all. |
| Disk for models | About **130 GB** required: about 98 GB of ComfyUI weights and about 31 GB of Director models. Up to about **300 GB** with every optional group ([MODELS.md](MODELS.md)). |
| Disk in total | At least **500 GB free** in your home filesystem before installing. The models, the software environments and your own media all live there. The readiness check warns below 500 GB and fails below 150 GB. |
| Disk for your work | Stills, clips and exports accumulate. Plan for hundreds of GB if you render a lot, and keep backups ([UPGRADING.md](UPGRADING.md#backups)). |
| Memory | The GB10's unified memory is shared by the GPU, ComfyUI, the Director's models and the operating system. The start command needs at least 64 GiB of it free. The Studio's resource guardian admits one heavy job at a time and refuses a job that would not fit, saying why. |
| Ports (loopback only) | 3000 Studio, 8188 ComfyUI, 8090 to 8092 Director models, 8095 Voice (optional). They must be free: the start command refuses when another program holds 3000 or 8188. |
| Account | An ordinary user account with a systemd user session. Enable linger (`sudo loginctl enable-linger "$USER"`) to keep the Studio running after you log out. |

## Starting and stopping

The Studio runs as systemd user services, started by `bash scripts/spark/up-studio.sh` and stopped by
`studio-ensure.sh down` ([INSTALL.md §7](../INSTALL.md#7-logging-out-rebooting-and-shutting-down)). **Nothing starts at
boot** in this release: after a reboot, run the start command again.

## How heavy work is scheduled

- **One GPU job at a time.** Stills, clips, Lab runs and training all queue behind one worker. The queue (Tools →
  System, or the project's render queue) shows what is running and what waits.
- **The resource guardian.** Before loading a model it checks free memory and releases what it can, such as the
  Director's planner between planning passes. If a job still would not fit, it refuses the job with the reason and
  holds further heavy work, rather than risking the machine. A refusal is not retried automatically.
- **Typical times on a DGX Spark.** A 5-second LTX 2.5 clip takes a few minutes, depending on size and length. A still
  takes well under a minute after the models are loaded. The first job after a restart includes loading the models.

Report results on other hardware in **Discussions → Hardware and Performance**.
