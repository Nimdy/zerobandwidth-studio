# What ZeroBandwidth Studio can do

This release supports the **NVIDIA DGX Spark on NVIDIA DGX OS** only ([HARDWARE.md](HARDWARE.md)). The statuses below
describe an installation on a DGX Spark. "DGX Spark only" marks a capability that the host policy scopes to the Spark;
on a supported installation it is offered.

Each capability has one of these statuses:
- **Available:** works through the ordinary, guarded product path and is covered by the project's automated checks.
- **DGX Spark only:** available, but offered only on a DGX Spark.
- **Experimental:** works, but its results are not established. Use it, judge the output yourself, and expect change.
- **Optional:** needs a separate install step ([INSTALL.md §5](../INSTALL.md#5-optional-components)).
- **Unavailable:** paused, retired or removed, and refused clearly when asked for.

**What the checks prove and what they don't.** Automated checks prove that a feature is wired correctly and fails
safely. They do not prove that a picture or a clip looks good. No visual quality is claimed beyond what you see in
your own renders. Every render's receipt records exactly what made it, so you can compare and judge.

## Filmmaking

| Capability | Status | Notes |
| --- | --- | --- |
| Projects with seven stages (Brief, Look, References, Board, Still, Motion, Edit) and export | Available | [Getting started](GETTING_STARTED.md) |
| Artist still direction: preview the exact words and images, accept, then draw | Available | The queue adds no hidden prompt text. |
| Stills: FLUX.2 klein 4B (klein and klein base) | Available | The DGX Spark's still engines. |
| LTX 2.5 image-to-video clips (two-stage) | Available | Video models follow a requested direction more reliably than an exact amount. Precise camera control is not claimed. |
| Generate all stills / Animate all | Available | Durable queue, one GPU job at a time |
| Timeline review: takes, trims, holds, dissolves, beat alignment | Available | |
| Editor and export with song, ambience and voiceover | Available | |
| Characters, items and locations (Canvas) | Available | Identity across shots is not guaranteed; check each take. |
| Styles library | Available | |
| Generated sound with each clip (LTX joint audio) | Experimental | Not guaranteed dialogue, lip sync or artifact-free sound |
| Multiple-subject reference (two people in a shot) | Experimental | |
| Slow motion, Bridge to the next shot, Cut to the song | DGX Spark only, experimental | |
| A shot speaks a line (lip sync) | DGX Spark only, experimental | Not product-qualified |
| Creative Lab clip effects (seven LTX 2.5 IC-LoRAs) | DGX Spark only, experimental | |
| Film board sketches drawn over the place picture | DGX Spark only, experimental | |
| Master-quality encode (`COCKPIT_ENCODE_PROFILE=spark-master`) | DGX Spark only, off by default | |

## AI Director

| Capability | Status | Notes |
| --- | --- | --- |
| Planning a Film from a story or a song: scenes, looks, cast, places, board | Available | Uses the Director's large planner, installed by the `--ai` stage. |
| Conversation that proposes changes; anything that writes is shown first and confirmed by you | Available | It never accepts, approves, renders or trains on its own. |
| Director Brain (`/director`): every turn recorded, with replay and compare | Available | It observes and changes nothing. |
| Answer quality | — | Answers can be wrong. The Director Brain shows what each answer was based on. |

## Generation Lab (`/rnd`)

| Capability | Status | Notes |
| --- | --- | --- |
| Image → Video, Text → Video, Image, Runs, Compare, Ladders, Visualize | Available | Experiments outside any project |
| Upscale, Video → Video, prompt tools | Available | Some modes are DGX Spark only. |
| LTX 2.5 Dev lanes | DGX Spark only, experimental | Need the optional `ltx25-dev` models |
| Extend a clip, Retake a stretch | DGX Spark only, experimental | |
| Subject training (Train: Brief, Set, Run, Judge, Use) | DGX Spark only, optional | Needs `--trainers` and the optional training models. A finished run records optimizer work, not likeness. |
| Research instruments (Counterfactual Prism, attention capture) | DGX Spark only, research | Observational tools, not product features |

## Forensics Lab (`/rnd/forensics`), DGX Spark only

| Capability | Status | Notes |
| --- | --- | --- |
| Evidence acquisition, metadata and C2PA reading, isolated CPU inspection, receipts, verifiable export | Available, optional | Needs the Forensics tools ([INSTALL.md §5](../INSTALL.md#5-optional-components)). |
| Scene geometry (F4) | Experimental, optional | Results depend heavily on the input footage |
| Spatial reconstruction research (F5) | Unavailable | Experimental research, not offered |

## Riemann Lab (`/rnd/riemann`)

| Capability | Status | Notes |
| --- | --- | --- |
| Zeta visualisation and computation (domain colouring, Hardy Z, zeros, prime counting) | Available | Finite numerical checks. It claims no proof of RH or GRH. |
| Frozen research protocols and **custom research** (your hypotheses, data, registered operators, criteria) | Available | Results are labelled user-defined. No arbitrary code runs. |
| `.zre` exact-restore compression exports (raw, zstd) | Available | |
| Encrypted exports (age X25519) | Optional | Needs the age provider |
| Lean export checks from the Evidence view | Optional | Needs the Lean provider. It checks published exports and does not rebuild proofs from source. |
| Native sample kernel (linux/arm64) | Optional | Gives identical bytes faster |

## Other

| Capability | Status |
| --- | --- |
| Signal Lab (music engine, no samples, no GPU) | Available |
| Voice designer (Kokoro synthesis) | Optional (`voice-server/setup.sh`) |
| Receipts, telemetry, logs, System page, Models and Templates inventories | Available |

## Unavailable

| Capability | Status |
| --- | --- |
| Keyframe variations, legacy render batches, the Ingredients composer | Paused |
| WAN motion and WAN lip-sync, pose transfer, SAM3, inpaint and outpaint, the old effect graphs | Removed |
| Editing workflows inside the Studio | Removed: edit them in ComfyUI itself. |
| Hosted or cloud operation, multi-user access, a login | Not provided: the Studio is local and single-operator ([SECURITY.md](../../SECURITY.md)). |
| Running on an RTX 5090 or another GPU | Not covered by this release ([HARDWARE.md](HARDWARE.md)) |

## Not claimed

- Every catalog workflow is supported.
- Character identity is preserved across every shot.
- LTX 2.5 gives exact lip sync, precise camera control or guaranteed identity.
- A render's metrics, or its mere existence, prove it is good.
- The Director can safely fix or train things on its own.
- Automated CPU checks prove image or video quality.
