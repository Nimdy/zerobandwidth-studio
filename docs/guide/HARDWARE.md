# Supported hardware and resource requirements

| Host | Status | What runs |
| --- | --- | --- |
| **NVIDIA DGX Spark** (GB10, 128 GB unified memory, Ubuntu 24.04 / DGX OS, aarch64) | **Primary.** Developed and tested here. | Everything, including the DGX-only lanes, training, the Forensics Lab and the Director's large planner. |
| **NVIDIA RTX 5090** (32 GB, Windows + WSL2, Ubuntu 24.04 x86_64) | Supported with its own policy | Its own still engines and LTX 2.5 lanes within 32 GB. The Forensics Lab, training, the DGX-only lanes and the large planner are not offered. |
| Other NVIDIA GPUs | Not qualified | A conservative generic profile, until a host is qualified ([roadmap](../../ROADMAP.md)). |
| CPU only, macOS, AMD GPUs | Not supported | — |

The Studio decides what a host may run from its hardware profile. A lane a host cannot run is refused before any GPU
work, with the reason, rather than substituted with a lower-quality model.

## What a DGX Spark needs

| Resource | Requirement |
| --- | --- |
| Disk for models | About **170 GB** required: about 138 GB of ComfyUI weights plus about 30 GB of Director models. Up to about **330 GB** with every optional group. |
| Disk for your work | Stills, clips and exports accumulate. Plan for hundreds of GB if you render a lot, and keep backups ([UPGRADING.md](UPGRADING.md#backups)). |
| Memory | The GB10's unified memory is shared by the GPU, ComfyUI, the Director's models and the operating system. The Studio's resource guardian admits one heavy job at a time and refuses a job that would not fit, saying why. |
| Ports (loopback only) | 3000 Studio, 8188 ComfyUI, 8090 to 8092 Director models, 8095 Voice (optional) |
| Software | DGX OS with the 580-family driver and CUDA 13, Python 3.12.3, Node 22.22.2 and npm 10.9.7. `bash scripts/zb-ready.sh` checks them all. |

## How heavy work is scheduled

- **One GPU job at a time.** Stills, clips, Lab runs and training all queue behind one worker. The queue (Tools →
  System, or the project's render queue) shows what is running and what waits.
- **The resource guardian.** Before loading a model it checks free memory and releases what it can, such as the
  Director's planner between planning passes. If a job still would not fit, it refuses it with the reason and holds
  further heavy work, rather than risking the machine. A refusal is not retried automatically.
- **Typical times on a DGX Spark.** A 5-second LTX 2.5 clip takes a few minutes, depending on size and length. A still
  takes well under a minute after the models are loaded. The first job after a restart includes loading the models.

## RTX 5090 notes

The 5090 profile keeps its own 32 GB policy, model set and launch flags. A capability measured on the DGX Spark is not
assumed to work on the 5090, and the 5090 profile's driver qualification is tracked separately. Report a 5090 result in
**Discussions → Hardware and Performance**.
