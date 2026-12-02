# Troubleshooting and frequently asked questions

Start with the read-only checks. They change nothing and usually name the problem:

```sh
bash scripts/zb-ready.sh --check                      # the system
node scripts/doctor.mjs --fast                        # the installation (0 failures expected)
curl http://127.0.0.1:3000/api/health                 # the web server and its build
ZB_STUDIO_ROOT="$PWD" bash scripts/spark/studio-ensure.sh status   # services, the slot serving, training
```

In the Studio, **Tools → System** shows every service and why a stopped one is stopped, and **Tools → Logs** shows
recent events.

## Installation

| Symptom | Cause and fix |
| --- | --- |
| A stage says an existing environment, unit or `.env.local` is preserved or refused | Intended: stages never overwrite. Move the old item aside (never delete what you may need), then run the stage again. |
| `pip check` reports `nvidia-cusparselt-cu13 0.8.0 is not supported on this platform` | A known upstream wheel-tag defect. The ComfyUI stage accepts it only after proving the library is intact. Any other `pip check` line is a real problem. |
| `--models` stops with **403** | A gated Hugging Face repository whose terms your account has not accepted. Accept them on the repository page, then run `--models` again. |
| `--models` reports a file with different bytes | An existing file is not the pinned one. It is left alone: move it aside if you want the pinned file. |
| `--trainers` says "INSTALLED BUT NOT ACCEPTED" | The environment does not equal its lock. Read the line above it, move the install aside and run again. |
| The planner's CUDA build fails | Check that `/usr/local/cuda/bin/nvcc` exists. The planner still works on its CPU build, about four times slower. |
| `npm ci` or the build fails | Check `node --version` is v22.22.2 and `npm --version` is 10.9.7. |
| A port is already in use | Another program or an old installation holds it (3000, 8188, 8090–8092, 8095). Stop that program; don't run two Studios on one machine. |

## Running

| Symptom | Cause and fix |
| --- | --- |
| The browser cannot reach `http://127.0.0.1:3001` | The SSH tunnel is not open (`ssh -N -L 3001:127.0.0.1:3000 <alias>`), or the Studio is down (`studio-ensure.sh status`). |
| A render waits in the queue | One GPU job runs at a time. The queue shows what is ahead. |
| A render is **refused** with a memory reason | The resource guardian protected the machine. It is not retried automatically. Wait for other work to finish, close other GPU programs, then render again. |
| A feature is missing or "offered on the DGX Spark only" | Host policy: the feature is not offered on this hardware ([CAPABILITIES.md](CAPABILITIES.md)). |
| The Director is slow | On a DGX Spark, check the planner's GPU build (`bash brain/build-planner-cuda.sh --check`). The planner loads on demand, and the first pass after a render includes loading it. |
| A clip doesn't move the way the words say | Video models follow a direction more reliably than an amount, and they draw what the words name. See the in-app guide's motion notes, and keep several takes. |
| The Studio looks like it remembers old settings | Your browser keeps a few view preferences for its address. Clear the site data for `127.0.0.1:3001`. |
| Something went wrong after an upgrade | Roll back ([UPGRADING.md](UPGRADING.md#rolling-back)), then report it with the release and the deploy output. |

## Frequently asked questions

**Does anything leave my machine?** No. Generation, the Director and every lab run locally. Network access is only for
installing pinned software and the models you choose to download.

**Do I need an account or a login?** No, and there is none, which is why the Studio must stay on `127.0.0.1`
([SECURITY.md](../../SECURITY.md)).

**Can I use my existing ComfyUI models?** Yes. Put your `models/` folder under the installation's `COMFY_DIR` before
`--models`, and files with the right bytes are reused ([INSTALL.md](../INSTALL.md)).

**Can I run it on another GPU?** Only the DGX Spark and RTX 5090 profiles are supported today
([HARDWARE.md](HARDWARE.md)).

**Who owns what I make?** Your projects, media, trained adapters and research data are yours. Each model's own licence
governs its outputs and derivatives ([MODELS.md](MODELS.md)).

**Is the Riemann Lab claiming to prove the Riemann Hypothesis?** No. It computes finite numerical checks and checks
published formal exports. It claims no proof.

**How do I report a bug or ask for a feature?** Use the forms under **Issues → New issue**, or ask in Discussions. A
security problem goes to private reporting ([SECURITY.md](../../SECURITY.md)).
