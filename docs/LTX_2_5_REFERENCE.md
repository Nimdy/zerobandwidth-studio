# LTX 2.5 — local capabilities and measured reference

**Official refresh 2026-11-13 (§1, §2, §3, §6): re-read against the LTX-2.5 model card, the docs.ltx.io index, LTX-2 v1.6.2 and Hugging Face's logged-in file listings.** **Official local-source audit: 2026-09-08; hosted-API target refresh and Spark node inventory: 2026-09-22 (§3b, §5, §9).** Sections 0–5 distinguish vendor capabilities,
the current Cockpit packages, and recommendations. Later measurements and runtime inventories
retain their original dates; they are historical evidence, not a fresh inventory or universal
quality claim. Hosted API documentation is not evidence of local feature parity.

This file exists so no session has to rediscover LTX 2.5 from scratch. If you find yourself fetching
vendor documentation to answer a basic question, that question belongs in here afterwards.

---

## 0. Evidence scope

**LTX 2.5 has open weights and local inference implementations.** A hosted feature alone does
not establish an equivalent local implementation, compatible weights, or an executable Cockpit
package. The previous inference that every hosted feature must work with our existing local
weights is retracted. Establish each capability from the open-source guide or implementation,
then verify its required nodes, weights, bindings and guarded product route separately.
[Official model card, checked 2026-09-08](https://huggingface.co/Lightricks/LTX-2.5).

The current base is LTX 2.5. Old 2.3 base-model limits do not define its capabilities.
A retained adapter's own documentation still describes that adapter, including Ingredients,
which was trained on 2.3. Its 768×448 training bucket and our historical **0.699 median at
960×544 versus 0.661 at 768×448** describe different evidence: five local runs ranged
0.386–0.801, and our graph differs from the vendor template. These results establish neither
a universal resolution ranking nor a reason to discard the adapter's documentation.

Adding an adapter expands the combinations that need qualification when the base changes.
Existing template hashes also identify historical Runs: changing their bytes in place would
invalidate those records. Improved graphs require their own package revision and compatibility
evidence. [AGENTS.md](../AGENTS.md) owns operating instructions; this reference supplies facts
for those decisions.

### When 2.6 / 3.0 lands

- Re-fetch every row in this file and re-date it. **Nothing carries forward unverified.**
- Re-run `GET /object_info` to verify the nodes a proposed Comfy graph requires. Presence alone
  does not verify its weights, wiring, or product admission; absence of a specially named node
  does not by itself rule out an implementation using existing nodes.
- Re-validate every pinned adapter. The 2.5 card:
  "a small number of exceptions exist — validate your adapters before production use."
- Re-measure geometry and VRAM from telemetry, not from this file.
- Treat every "we cannot" here as expired until re-checked.

---

## 1. Sources, in precedence order

| source | authoritative for |
|---|---|
| local `GET /object_info` | installed node classes and their schemas; necessary input to checking a specific Comfy graph |
| local `comfyui_workflow_templates_json/templates/*.json` | the official blueprints, as shipped here |
| `huggingface.co/Lightricks/LTX-2.5` | model constraints, adapter compatibility |
| `github.com/Lightricks/LTX-2` | reference implementation: pipelines, model list, trainer |
| `docs.ltx.io/open-source-model/…` | the OPEN-SOURCE model's own guides |
| `huggingface.co/papers/2601.03233` | architecture and stated limits |
| `docs.ltx.io` API sections | historical hosted-service information only; excluded from local capability conclusions |

### The documentation tree — do not go hunting again

Full index: **`https://docs.ltx.io/llms.txt`** (fetch this first; it lists every page). Re-read 2026-11-13:

```
open-source-model/getting-started/    overview · quick-start · system-requirements
open-source-model/integration-tools/  comfy-ui · ltx-comfy-ui-nodes · ic-lo-ra-adapters · pytorch-api
open-source-model/ltx-trainer/        ltx-training · quick-start · training-modes
open-source-model/usage-guides/       lo-ra · ic-lo-ra · text-to-video · image-to-video · audio-to-video ·
                                      text-to-audio · two-stage-generation
open-source-model/vfx-post-production/ overview · working-with-exr-hdr · sdr-to-hdr · layout-to-render ·
                                      alpha-gen · native-resolution · refine-and-restore
open-source-model/feature-guides/audio/               video-to-audio-foley · dub-it-beta
open-source-model/feature-guides/structural-control/  union-control · motion-control
open-source-model/feature-guides/editing-effects/     in-outpainting · relight
open-source-model/reference/          workflow-asset-compatibility
```

The trainer's own documents live in the repo, not on docs.ltx.io:
`packages/ltx-trainer/docs/{quick-start,training-modes,dataset-preparation,configuration-reference,training-guide,utility-scripts,custom-training-strategies,troubleshooting}.md`
and `packages/ltx-trainer/configs/*.yaml`.

Repo: `github.com/Lightricks/LTX-2`. Trainer: `packages/ltx-trainer/README.md`.

---

## 2. The model set, and what we hold

Weights are published **one file per component** — download only what a pipeline needs. Local
inventory measured 2026-08-17 under `~/ComfyUI/models`.

| component | file | needed by | here? |
|---|---|---|---|
| transformer — **dev/full** | `ltx-2.5-22b-dev-transformer-bf16` | the guided two-stage pipelines | ✅ **DGX Spark only**, 42,018,190,584 bytes in `diffusion_models` (corrected 2026-11-20: listed on the Spark; `scripts/spark/models.tsv` group `ltx25-dev-bf16`, optional). The ❌ here was the 2026-08-17 inventory |
| transformer — **dev/full, INT8** | `ltx-2.5-22b-dev-transformer-comfy-int8-convrot` (21,504,034,224 bytes: the size of the distilled INT8 we run) | the vendor's Comfy dev graph, `docs/community-workflows/LTX-2-5-dev-model/video_ltx2_5_i2v_dev.json` (stage 1 `LTXVDualCFGGuider` [3,3], stage 2 with the distilled LoRA at 0.5); the R&D Lab's `ltx25-lab-dev-{i2v,t2v}-two-stage` | ✅ **DGX Spark only**, installed and hash-verified 2026-09-26 (`scripts/spark/models.tsv` group `ltx25-dev`, sha `2edbdb44…`). The ❌ here until 2026-09-26 was true then; the 5090 still holds none |
| transformer — **distilled** | `ltx-2.5-22b-distilled-transformer` | distilled Comfy workflows; Python variants of `DistilledPipeline`, `DFRPipeline`, `ICLoraPipeline`, `DubItPipeline` require a supported file format | ✅ 21 GB (Comfy int8-convrot). Also the bf16 file, `ltx-2.5-22b-distilled-transformer-bf16`, 42,018,190,584 bytes, **DGX Spark only** (added 2026-11-20: listed on the Spark; `models.tsv` group `ltx25-bf16`) |
| text encoder | `gemma4-12b-with-proj-ltx-2.5` | **every** pipeline | ✅ 15 GB (Comfy int8-convrot). Also the bf16 file, `gemma4-12b-with-proj-ltx-2.5-bf16`, 26,263,858,182 bytes, **DGX Spark only** (added 2026-11-20: listed on the Spark; `models.tsv` group `ltx25-bf16`) |
| video VAE — diffusion | `ltx-2.5-video-vae-bf16` | better quality, slower, more VRAM. **The house decoder, and it is a one-step DIFFUSION decoder**: its `decoder.conv_in_x_t.weight` key makes ComfyUI 0.34.0 load it as `CausalDiffusionVAE` / `NADiffusionDecoder` (`comfy/sd.py:616-620`), which re-seeds its own noise to 0 on every decode call (`na_diffusion_decoder.py:516-519`). It paints texture: a decoded model guess is decoder output. Checked on the Spark's file header 2026-09-27 | ✅ 1.4 GB |
| video VAE — conv | `ltx-2.5-video-vae-conv-bf16` | lighter, no extra deps; the plain, repeatable twin of the diffusion decoder (no `conv_in_x_t` key; checked on the Spark 2026-09-27) | ✅ 1.4 GB |
| audio VAE | `ltx-2.5-audio-vae-bf16` | any pipeline touching audio | ✅ 348 MB |
| spatial upscaler | `ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0` | **all two-stage pipelines** | ✅ 950 MB |
| temporal upscaler | `ltx-2.5-latent-temporal-upscaler-x2-bf16-1.0` | `DFRPipeline` temporal refine | ✅ 250 MB |
| distilled LoRA | `ltx-2.5-22b-distilled-lora-450-bf16` | two-stage pipelines running the **full** model in stage 1 (stage 2 only: 0.5 in the vendor Comfy dev graph, 1.0 default / 0.8 CLI example in the Python pipeline) | ✅ **DGX Spark only**, 8.9 GB, installed and hash-verified 2026-09-26 (`scripts/spark/models.tsv` group `ltx25-dev`, sha `86370bbf…`); used by the R&D Lab's dev (guided) packages. The ❌ here until 2026-09-26 was true then |
| detailing IC-LoRA | `ltx-2.5-22b-ic-lora-pixel-spatial-upscaler-x2-1.0` | required by `DFRPipeline --detailing-lora` | ✅ **DGX Spark only**, 327 MB (`scripts/spark/models.tsv`, group `ltx25-creative-lab`; the Creative Lab upscaler effect). The ❌ here was the 5090's 2026-08-17 inventory |
| duration head | `ltx-2.5-duration-head-bf16` | omit `--num-frames`, predict length | ✅ 3.7 MB |

**Re-verified 2026-11-13 against Hugging Face (logged-in listing on the Spark, metadata only, nothing downloaded):**
every LTX-2.5 file above that we hold, the distilled LoRA, the duration head and the seven Creative Lab adapters
pinned in `scripts/spark/models.tsv` carry the SAME sha256 upstream as our pins. The repositories' later dates are
not new weights: `Lightricks/LTX-2.5` changed on 2026-10-02 and 2026-10-11 ("Update README.md", "Update documentation
links"), and every Creative Lab repository on 2026-10-22 ("Update license to LTX-2.x Community License"). Not held:
`ltx-2.5-22b-distilled-transformer-nvfp4`. Unverifiable: `LTX-2.5-22b-LoRA-Slow-Motion-Control` (the owner's
account is not on that gated repository's access list, so its hash is hidden; it has one upload, 2026-09-15, of the
same 654,474,448 bytes as our copy, installed 2026-09-21, sha `59d2b02b…`).

**Current package consequence, checked 2026-09-08:** Cockpit already runs distilled two-stage
Comfy I2V. DFR is a different pipeline requiring its detailing adapter; it is not enabled by
renaming that package. The official Python DFR also uses the distilled transformer, while guided
dev workflows use the full transformer and, where declared, the distilled LoRA. The Comfy-only
int8-convrot files in this dated inventory cannot simply be passed to `ltx-pipelines`; the model
card lists supported Python checkpoint formats separately. This audit did not repeat the disk
inventory. [Official checkpoint formats](https://huggingface.co/Lightricks/LTX-2.5),
[DFR requirements](https://github.com/Lightricks/LTX-2/tree/main/packages/ltx-pipelines).

> The text encoder is **not** substitutable. "Google's stock Gemma 4 release is not a substitute:
> loading checks the encoder's version against the one the checkpoint was trained with
> (`gemma4-12b-ltx-v1`)." — repo README.

**Legacy 2.3** checkpoints bundle transformer + VAEs + projection in single files with Gemma 3
separate. "Files are not interchangeable between the two models, and **a LoRA only works with the
model it was trained on**" — repo README. (Read that alongside §5: IC-LoRAs are the documented
exception the vendor themselves ship across versions.)

---

## 3. Pipelines the reference implementation ships

Sources checked 2026-09-08: [pipeline selection](https://github.com/Lightricks/LTX-2/blob/main/packages/ltx-pipelines/docs/pipeline-selection.md)
and [pipeline implementations](https://github.com/Lightricks/LTX-2/blob/main/packages/ltx-pipelines/docs/pipelines.md).
These are available upstream implementations, not a list of enabled Cockpit capabilities.

| pipeline | what it does | model |
|---|---|---|
| **`DistilledPipeline`** | vendor starting point for speed; two stages, 8 then 4 steps | distilled |
| `DFRPipeline` | vendor production-quality path: generated keyframes and spatial detailing, optional temporal 2×/4× | distilled + detailing IC-LoRA; temporal upscaler when requested |
| `TI2VidTwoStagesPipeline` | guided text/image-to-video with CFG/STG and 2× upsampling | dev + distilled LoRA |
| `TI2VidTwoStagesHQPipeline` | guided variant using `res_2s`; a sampler tradeoff, not a universal quality ranking | dev + distilled LoRA |
| `TI2VidOneStagePipeline` | educational/prototyping guided single stage | full model; no second-stage refinement |
| `ICLoraPipeline` | video-to-video and image-to-video transformations | distilled |
| ~~`KeyframeInterpolationPipeline`~~ | **removed in v1.5.0 (2026-10-18)**: use `TI2VidTwoStagesPipeline` with `ImageConditioningInput.guide()` bindings (CLI `--image … guide`, `--refine-audio`) | — |
| `A2VidPipelineTwoStage` | audio-to-video conditioned on an input audio file | — |
| `RetakePipeline` | regenerate a specific time region of an existing video | — |
| `HDRICLoraPipeline` | video-to-video with HDR output (LogC3 inverse decode, EXR export). **Corrected 2026-11-20:** upstream `pipelines.md` §9 now describes a one-stage ACEScct SDR-to-HDR pass with an HDR IC-LoRA (`--hdr-lora`) and fixed text embeddings. It writes a 10-bit BT.2020/HLG master and an EXR sequence (`--exr-colorspace`, default ACEScg). The LogC3 path is the one in the `ltx-pipelines` 1.3.0 in the Spark's trainer venv | distilled (corrected 2026-11-20, same source) |
| `DubItPipeline` | rephrasing while matching speaker identity and lip movements | distilled |
| `T2AOneStagePipeline` | text-to-audio without video output | audio-only path |

**Distilled versus full is not an established universal ranking.** The official I2V guide's
closing section describes its linked advanced workflow as full-model generation, but the linked
two-stage guide explicitly names the same distilled checkpoint as the defaults. The concrete
pipeline declarations above resolve which weights each path uses; they do not prove every artist's
image improves with either model. [I2V guide](https://docs.ltx.io/open-source-model/usage-guides/image-to-video),
[two-stage guide](https://docs.ltx.io/open-source-model/usage-guides/two-stage-generation), checked 2026-09-08.

Native HDR/EXR: standard pipelines accept EXR stills and EXR folders with
`--hdr {SRGB_LINEAR,ACESCG,ACESCCT}` and write half EXR frames plus a BT.2020/HLG master.
(Corrected 2026-11-20: upstream `packages/ltx-pipelines/docs/hdr.md` lists a fourth value,
`ACES2065_1`, written as uncompressed SMPTE ST 2065-4 EXR. The `ltx-pipelines` 1.3.0 in the
Spark's trainer venv has only the three above.)

### Optimisation guidance (vendor)

- Use `DistilledPipeline` for fast iteration; its Python implementation uses 8 stage-1 steps and
  4 stage-2 steps. Cockpit's Comfy package owns its own fixed schedules (§4).
  **Corrected 2026-09-26, read from the source rather than the prose:**
  `ltx_pipelines/utils/constants.py` (Lightricks/LTX-2 @ a95ab856) sets
  `STAGE_2_DISTILLED_SIGMA_VALUES = [0.909375, 0.725, 0.421875, 0.0]`: four SIGMAS, which is
  THREE steps, the same count as the Comfy blueprint's `0.85, 0.7250, 0.4219, 0.0`. What differs
  is where stage 2 opens (0.909375 against 0.85: the Python pipeline re-noises harder), and the
  Python values sit exactly on the trained stage-1 ladder. `DistilledPipeline` passes that constant
  as its default `stage_2_sigmas`. The R&D Lab offers both, and `TDP_DISTILLED_SIGMAS`
  (`0.625, 0.4, 0.0`), as named stage-2 ladders on its fork (`lib/comfy/ltx25-lab-packages.ts`);
  none has been rendered here yet.
- `--quantization fp8-cast` with bf16 checkpoints (downcasts on the fly). On Hopper+ with native FP8,
  `fp8-scaled-mm` with fp8 checkpoints.
- Attention: FlashAttention 4 on datacenter Blackwell (`flash-attn-4==4.0.0b9`, "this specific
  revision is the one we have verified against torch 2.9.1+cu128; newer betas have known issues on
  consumer Blackwell"), FA3 on Hopper, otherwise PyTorch SDPA automatically.
- Gradient estimation reduces steps from 40 to 20–30.
- Skip inter-stage memory cleanup if VRAM allows.

### 3b. The hosted API as a TARGET LIST — every feature it sells, and the local route (2026-09-22)

Owner's rule, 2026-09-22: if the hosted API says the model can do something, that is
a capability to BUILD locally, because the model is the same open weights. §0's warning
still holds as EVIDENCE (a hosted row proves nothing about our graph); this table is the
roadmap reading of the same pages. Sources: `docs.ltx.io/models/ltx-2-5`, `/models`,
the six `v2/*` endpoint pages, the API changelog to 2026-09-07, the open-source guides,
`ComfyUI-LTXVideo/example_workflows/2.5/` (all present on the Spark) and the Spark's
live `/object_info` (1230 classes). "Nodes on Spark" was verified by name that day.
(Corrected 2026-11-20: the API now has NINE `POST /v2/*` endpoints. `/v2/video-alpha-gen` and
`/v2/video-upscale` were added 2026-11-10 and have no row below. Verified at
`docs.ltx.io/openapi.json` and the API changelog.)

| hosted feature | hosted models | open route | nodes on Spark | weights on Spark | Cockpit | verdict |
|---|---|---|---|---|---|---|
| image-to-video | 2.5 fast/pro | `video_ltx2_5_i2v` two-stage | yes | yes | `ltx25-i2v-two-stage` | done |
| `last_frame_uri` (first-and-last frame) | 2.5 | `video_ltx2_5_flf2v` / two in-place guides | yes | yes | `ltx25-i2v-bridge` (§8bq: push-in inside 1%) | done; pull-back unqualified |
| `generate_audio: false` | 2.5 | audio branch removed | yes | yes | none — `ltxAudio`/`ltxAudioDefault` are refused at the PATCH since 2026-11-23 (`LTX_VIDEO_ONLY_RETIRED`); stored values and keyframe snapshots still read them, and no compiler ever did | **RETIRED 2026-11-23 (owner decision A).** Every clip keeps the sound LTX made; whether it belongs in the film is chosen in the cut, where a new cut starts each clip's generated sound muted on A1 until the artist keeps it (EDITOR_V2 "Clip sound"). `ltxVideoOnly` is deleted. The history below is why it was never wired. **NOT BUILT** (corrected 2026-09-23). `ltxVideoOnly` (`prompt.ts:142`) and `stripLtxAudio` (`pipeline-builder.ts:61`) have zero production callers; the only path to `stripLtxAudio` is `buildLtxClip`, an LTX-2.3 corpse whose last caller went in `50afa82b`. Every clip renders and muxes joint audio, which is CORRECT: `templates/ltx25-i2v-two-stage.json` carries the vendor's chain node for node (1019 → 1020 → 1023 → 1026 → 1107 → 1111 → 1112 → 1028 → `CreateVideo.audio`), and BOTH vendor blueprints do the same. Before wiring it, note three things. It defaults to `"off"` (`?? "off"`), so wiring it as-is SILENCES every clip and breaks the shipped "keep this clip's own audio under the song" control (`shot-card.tsx` → `export-source.ts:61`) and the no-song export path. `stripLtxAudio` would also CORRUPT a two-stage graph: it resolves one node id per class with `.find()`, and this graph has two `LTXVConcatAVLatent` (1020/1107), two `SamplerCustomAdvanced` (1023/1111) and two `LTXVSeparateAVLatent` (1026/1112). And the model is jointly trained, so whether removing the branch changes the VIDEO is UNMEASURED — as is the peak-VRAM saving, which exists only as a code comment. Measure before choosing a default. |
| 24/25/48/50 fps | 2.5 | `frame_rate` slot | yes | yes | Declared Slot; §8bh: fps is a MOTION control | done |
| **audio-to-video** (video timed to an input track; optional first frame; `last_frame_uri`; ≤ 20 s at 720/1080p. Corrected 2026-11-20: 20 s holds only for `ltx-2-5-fast` and `ltx-2-3-pro` at 720p/1080p. `ltx-2-5-pro` is ≤ 10 s at every resolution, and every model is ≤ 10 s at 1440p/4K. The endpoint's default model is `ltx-2-3-pro`. Verified at `docs.ltx.io/openapi.json`, `/v2/audio-to-video`) | 2.5 fast/pro (and 2.3-pro, the default) | `LTX-2.5_A2V_Two_Stage_Distilled.json`: `TrimAudioDuration` → `LTXVAudioVAEEncode` → tokens FROZEN through both stages, original waveform muxed back | all present | audio VAE present | `ltx25-a2v` (2026-09-22, Spark-only) | **BUILT, measuring.** The shot's slice comes from `shotSongSlices`, NOT from `audioStart`/`audioEnd` — those fields exist and are read by six consumers, and NOTHING WRITES THEM (`remapShotsToSlots` has no caller, and they are absent from `SHOT_EDIT_FIELDS`), so they are null on every real shot. One divergence from the blueprint: the trim length is derived from the rendered frame count, so audio and video are the same length by construction where the vendor's own graph lets them differ. `last_frame_uri` is NOT built here. See MEASURED_REFERENCE §8br. **Lines (2026-09-29, §8ck):** a shot that speaks a line renders on this lane with the line's composed track frozen in the song's place (placed at its start, padded past the take, slice start 0); speech reaches the mouth where the song did not reach the motion. **Upstream against ours (2026-11-23, read on the Spark and from github.com/Lightricks/LTX-2 main):** the installed `LTX-2.5_A2V_Two_Stage_Distilled.json` is byte-identical to Lightricks' master (sha256 `bcabfb98…252f`, pack commit `220e1d45`). Read from its ROOT widgets it renders 960x544 latents (1920x1088 out) at 24 fps, the first frame OFF by default (used: 1536 lanczos resize, `LTXVPreprocess` 18, strengths 0.7 / 1.0), stage 1 CFG 1 `euler_ancestral` on 8 sigmas, stage 2 `euler` on 0.909375 / 0.725 / 0.421875 / 0 (the "Upscale and re-sampler" instance's own `sampler_name`), decode tiles 512/64/128/32, Lightricks' prompt enhancer (`TextGenerateLTX2Prompt`) and a hosted `GemmaAPITextEncode` behind switches, BF16 weights, the trimmed original waveform muxed back. `ltx25-a2v` matches its topology node for node (freeze masks, the original frozen tokens re-used in stage 2, CFG 1, 8 stage-1 sigmas, strengths, CRF 18, x2 upsampler, the mux) and differs in INT8 weights, the Comfy-Org stage-2 ladder from 0.85 and shared `euler_ancestral`, decode temporal tiles 64/16, a REQUIRED start image, NO prompt enhancer (the artist's words bind verbatim) and a trim derived from the rendered frame count. Lightricks' PyTorch `A2VidPipelineTwoStage` differs from both: stage 1 runs a `GuidedDenoiser` whose video `MultiModalGuider` carries `modality_scale = --a2v-guidance-scale` ("Higher values may increase lipsync quality. 1.0 means no effect"; 3.0 is the reference default), stage 2 runs with no guider, and the audio is frozen in both. That modality (cross-modal) guidance is the ONE lip-sync control Lightricks documents; neither the ComfyUI example nor our lane carries it. ComfyUI v0.45.0 core ships it as `LTXVModalityGuidance` (comfy_extras/nodes_lt.py:1144: one extra pass per step with the a2v/v2a cross-attention severed, applied after CFG, so it acts at CFG 1) and ships `LTXVReferenceAudio` "(ID-LoRA)" speaker-identity conditioning (:1005); no ID-LoRA or Dub-It weight is installed (models/loras listed 2026-11-23). The Lab fork `ltx25-lab-a2v-modality` (2026-11-23) wires the core node on stage 1 only, where the PyTorch pipeline guides; `ltx25-lab-a2v-adapter` adds a registered adapter. Both are built and UNMEASURED. The hosted `/v2/audio-to-video` extras (`last_frame_uri`, camera motion) are hosted features, not local limits |
| **automatic duration** (`duration: null`) | 2.5 | `LTXVDurationPredictor` + `ModelPatchLoader` + duration head | yes | head present | none | **BUILD** (cheap); cannot combine with an end frame, hosted says so too |
| **native multi-shot** | 2.5 | prompt format only (one chronological paragraph, cuts named in prose); `LTXVMultiPromptProvider` for per-segment text | yes | — | measured §8bf/§8bh/§8bi: structure obeyed, subject self-chosen, timing ignored; §8ee: a still written at a frame pulls the change into the 2 s before it, 2 of 4 seeds cut | **BUILT** 2026-12-10: the Lab's multi-shot packages, and a Film's "Shoot shots N–M as one take" in the Editor and in the Director's conversation (split into one candidate per shot; FEATURE_MATRIX) |
| `camera_motion` enum (`dolly_in/out/left/right`, `jib_up/down`, `static`, `focus_shift`) | 2.5 + 2.3 | hosted-only; the published camera LoRAs are LTX-2 19b, none for 2.5 | — | no | camera menu (prose: direction only) + bridge (magnitude by picture) | not buildable as a trained control without training one |
| 1440p / 4K | 2.5 fast/pro | two-stage 2× → 1920×1088, then the Pixel-Spatial-Upscaler ×2 IC-LoRA (creative upscaler) or Python DFR | yes | upscaler LoRA present | `ltx25-ic-lora-pixel-upscaler-x2` clip effect | **NOT DONE** (corrected 2026-09-26; this said "mostly done"). The effect's output sizes are 1088 and 704 (`lib/projects/clip-effects.ts`), so it cannot produce 2176, and at a 1088 short side the effect ceiling (`SHOT_CLIP_EFFECT_MAX_LATENT_POSITIONS`, 8,236) fits 25 frames, below the 49-frame minimum window, so a master-size clip is refused. Nothing above 1920×1088 has been rendered on either rig. (Corrected 2026-11-20: the Lab-only `ltx25-lab-pixel-upscaler-x2` rendered one 49-frame 3840×2176 window on the Spark on 2026-09-26, Run `168425e3-3b2e-4eb7-9d64-7efa72f7e846`; see FEATURE_MATRIX "R&D Lab tools". Its clip, H.264 High 10, 3840×2176, 49 frames, is in the 2026-11-07 workspace archive, checked with ffprobe. The live receipt route returns 404 run-not-found for it since that reset.) |
| **retake** (regenerate `[start, duration]` of a clip; video, audio or both) | **2.3-pro only** | Python `RetakePipeline`; Comfy: encode clip + `LTXVSetAudioVideoMaskByTime` / `LTXVSetVideoLatentNoiseMasks` | yes | — | Timeline "scoped retake" re-renders the whole shot. Since 2026-11-20 the Lab's `ltx25-lab-retake` (pictures, sound or both); since 2026-12-08 a shot's take has `ltx25-retake`, the same graph bound PICTURES ONLY (`replace_video`), because the Lab measured the sound modes about 20 ms early, about 43 ms long and keeping the outside sound only partly (FEATURE_MATRIX "R&D Lab · Retake a stretch") | **BUILT** as a graph from nodes (no vendor Comfy example); sound retake and the editor's Range Retake on the cut not in the product |
| **extend** (start or end, 2–20 s, context ≤20 s) | **2.3-pro only** | `LTXVExtendSampler` (`num_new_frames`, `frame_overlap` ≥16, needs an `STGGuiderAdvanced`) + `LTXVLinearOverlapLatentTransition` | yes | — | none; #172's "continue" join; Boundary control says "waits on a package" | **BUILD** — the continuous join |
| **reframe** (extend a clip to 1:1, 4:5, 5:4, 9:16, 16:9) | **2.3-pro only** (corrected 2026-11-20: since 2026-09-23 Reframe picks its own model and ignores `model`; per the API changelog and `docs.ltx.io/openapi.json`) | Outpaint IC-LoRA two-stage (`ImagePadForOutpaintTargetSize` → `LTXVInpaintPreprocess` → `LTXAddVideoICLoRAGuideAdvanced` → `LTXVLaplacianPyramidBlend`) | all present | **adapter missing**: `ltx-2.3-22b-ic-lora-in-outpainting-0.9` (vendor runs it on 2.5). Corrected 2026-11-20: on the Spark's `models/loras`, 1,308,778,338 bytes, dated 2026-09-23 | none (inpaint/outpaint deleted 2026-08-18 with 2.3); still none 2026-11-20 | **BUILD** after one download (2026-11-20: the download is done; no lane uses the file) |
| video-to-video HDR | v2v-hdr endpoint | HDR IC-LoRA is flagged 2.3-only; native EXR is `ltx-pipelines`. Corrected 2026-11-20: a 2.5 adapter exists, `LTX-2.5-22b-IC-LoRA-SDR-To-HDR` (Hugging Face repo created 2026-09-28), run by the vendor's `HDR_workflows/LTX-2.5_ICLoRA_SDR_to_HDR_Distilled.json` | `LTXVLoadEXRSequence` missing. Corrected 2026-11-20: registered on the Spark (`/object_info`), and every node of the five vendor HDR graphs answers there | no (still true 2026-11-20: the SDR-to-HDR files are not on the Spark) | none | park |
| — (not hosted) motion control from drawn tracks | — | `LTX-2.5_ICLoRA_Motion_Track_Distilled.json`: `LTXVSparseTrackEditor` → `LTXVDrawTracks` → `LTXAddVideoICLoRAGuide`, single stage | all present | **adapter missing**: `ltx-2.3-22b-ic-lora-motion-track-control-ref0.5`. Corrected 2026-11-20: on the Spark's `models/loras`, 327,309,314 bytes, dated 2026-09-23; no lane uses it | none; the storyboard's arrows already reach Build as a sentence | **BUILD** candidate: a quantity as a PICTURE, the only form measured to land (§8at) |
| — (not hosted) union control (depth/canny/pose from a reference video) | — | `LTX-2.5_ICLoRA_Union_Control_Distilled.json` | `VideoDepthAnythingProcess`, `DWPreprocessor`, `CannyEdgePreprocessor` **missing** (two custom-node packs) | adapter missing | none | optional; pose-driven performance |
| text-to-audio / foley / Dub-It | — | T2A 2.5 workflow; Foley and Dub-It 2.3-only | T2A nodes present | — | none | park: the song is the audio |
| prompt enhancer (Gemma 4 E2B) | — | `LTXVPromptEnhancer`. Corrected 2026-11-20: no class of that name is registered on the Spark. The enhancers there are core `TextGenerateLTX2Prompt` ("Generate LTX2 Prompt", the one every vendor 2.5 graph uses) and the LTXVideo pack's `LTXVGemmaEnhancePrompt` | present, weights present | — | deliberately unbound: the artist's words are bound verbatim | do not put in a graph |

`ltx-pipelines` is not installed on the Spark, so the Python-only paths (DFR,
`RetakePipeline`, keyframe interpolation) are not options there today; every
BUILD row above has a ComfyUI route.

**STALE as of 2026-11-20.** `ltx-pipelines` 1.3.0 IS installed on the Spark, in the trainer venv
(`~/work/zb-studio/trainers/ltx-trainer/venv`, an editable install of Lightricks/LTX-2 @ `a95ab85`,
2026-08-26). It carries `retake.py`, `keyframe_interpolation.py`, `dfr_pipeline.py` and
`hdr_ic_lora.py`. It is not in the studio runtime: the ComfyUI venv and `~/cockpit-audio-venv`
cannot import it. No Cockpit lane calls it. Checked on the Spark that day.

---

## 4. Two-stage I2V is the current default; DFR is separate

Source: `docs.ltx.io/open-source-model/usage-guides/two-stage-generation` plus the blueprints shipped
in this build (`video_ltx2_5_{i2v,t2v,flf2v}.json`).

> "a two-pass process: first at low resolution, then upscaled and refined at full resolution"
> Stage 1 "generates the video and synchronized audio at the base resolution on the distilled
> checkpoint, using a short fixed sigma schedule". Stage 2 "upscales the Stage-1 result 2× and runs a
> few more steps to refine detail". "Both stages use CFG 1."

Exact parameters, read from the local blueprints.

> **CORRECTED 2026-08-23.** This said "every official 2.5 blueprint is
> two-stage". Counted on disk: of the **nine** vendor blueprints in
> `~/ComfyUI/custom_nodes/ComfyUI-LTXVideo/example_workflows/2.5/`, only three
> are two-stage (Inpaint, Outpaint, T2V/I2V Two Stage). Ingredients, T2A, T2V/I2V
> **Single Stage** and V2V are single-stage, and Motion Track and Union Control
> declare neither in their names.
>
> **STALE as of 2026-11-20 (the count).** The Spark's pack, ComfyUI-LTXVideo @ `220e1d4`
> (2026-10-20), holds **17** 2.5 graphs: 12 at the top level and 5 in `HDR_workflows/`.
> Six name themselves two-stage (A2V, Inpaint, Outpaint, T2V/I2V Two Stage, I2V HDR,
> Inpaint HDR). Upstream master (`ced6bad`, 2026-11-12) adds a 13th top-level graph,
> `LTX-2.5_ICLoRA_AlphaGen_Chunked_Full.json`, which the Spark does not have.
>
> This matters for how our own lane is read: `ltx25-i2v` is single-stage, and
> that is a **vendor-published topology**, not a shortcut we took. The two-stage
> parameters below are still exactly right for the two-stage path — they are just
> not the only official shape.

| | value |
|---|---|
| stage 1 latent | `ComfyMathExpression "a/2"` on **both** axes |
| stage 1 sigmas | `1.0, 0.99375, 0.9875, 0.98125, 0.975, 0.909375, 0.725, 0.421875, 0.0` (8 steps) |
| stage 1 conditioning | `LTXVImgToVideoInplace [0.7, false]`, `RandomNoise` **randomised** |
| between stages | `LatentUpscaleModelLoader` → `ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0` |
| stage 2 sigmas | `0.85, 0.7250, 0.4219, 0.0` |
| stage 2 conditioning | `LTXVImgToVideoInplace [1, false]`, `RandomNoise` **42 fixed** |
| guider | `LTXVDualCFGGuider [1, 1]` |
| decode | `VAEDecodeTiled [512, 64, 64, 16]` |
| output | `CreateVideo [24, 8]` |
| default size | `ResolutionSelector ["16:9 (Widescreen)", 0.9, 32]` → **1280×736** |

**Lightricks' own ComfyUI-LTXVideo blueprint reads differently in two places (read 2026-09-26).**
`example_workflows/2.5/LTX-2.5_T2V_I2V_Two_Stage_Distilled.json` wraps each stage in a subgraph
whose inputs are LINKED to the inner widgets, so the instance's widget values override the inner
nodes' literals. Read that way: the "Upscale and re-sampler (3 steps)" instance carries
`[bypass, strength 1, sampler_name "euler", cfg 1, noise_seed 42]`, so its **stage 2 samples on
`euler`** while its stage 1 (`[42, 1, "euler_ancestral"]`) is ancestral, and our two-stage
templates sample BOTH stages on one shared `euler_ancestral` node; and its "Decode" instance carries
`[fps, 8, 512, 64, 128, 32]`, a **temporal tile of 128 with 32 overlap** where our templates decode
at `512 / 64 / 64 / 16`. Its text-to-video switch is `bypass` on both `LTXVImgToVideoInplace`
nodes, driven by `ComfyNotNode(use image)`, with the image path still executing. Production is
unchanged by this read; the R&D Lab fork exposes the stage-2 sampler as a slot (House
`euler_ancestral`) and its text-to-video fork uses the same bypass switch with an `EmptyImage`.
Neither divergence has been rendered or judged.

**What we ship (checked 2026-09-08):** seven retained package IDs, six available
for new selection, with two-stage 1920×1088 I2V the default.
`templates/ltx25-i2v-two-stage.json` samples stage 1 at half the requested size, upscales the latent
×2 and refines — the vendor topology — and every unpinned Shot resolves to it.
`templates/ltx25-i2v.json` and `ltx25-ingredients.json` still carry the stage-1 ladder verbatim at
**full resolution**, single pass, no upscaler, no refinement, temporal `128/32`, and remain
readable as per-shot pins. The other IDs are `ltx25-msr-i2v`, `ltx25-msr-two-stage` and
`ltx25-i2v-two-stage-temporal`. The seventh, `ltx25-ingredients-reference-only`,
preserves the retired Ingredients reference-only topology and historical readers
described in §5d. New selection offers three input methods with output variants;
the retired fourth method cannot admit another Run.
`lib/comfy/ltx-package-selection.ts` owns the package inventory and resolver.

The official everyday Comfy I2V template uses this distilled two-stage shape. The separate DFR
implementation keeps additional generated keyframes and uses a detailing IC-LoRA in its second
pass; Cockpit has no DFR package. [Official two-stage guide](https://docs.ltx.io/open-source-model/usage-guides/two-stage-generation),
[DFR implementation](https://github.com/Lightricks/LTX-2/blob/main/packages/ltx-pipelines/docs/pipelines.md#12-dfrpipeline),
checked 2026-09-08.

First/last-frame interpolation is another supported local operation, distinct from adding more
detail: the official `video_ltx2_5_flf2v` template uses one distilled stage with start and end
guides, without the spatial upscaler. It does not inherently require dev weights. Cockpit's
existing packages do not offer that endpoint input.
[Official FLF guide, checked 2026-09-08](https://docs.ltx.io/open-source-model/usage-guides/image-to-video#first-and-last-frame).

**Historical measurement, 2026-08-25:** shot 1b, two-stage at
`upscaled-2x` (1920×1088) reached a **452 px** face and `identity_anchor` **0.5501** /
`identity_self` **0.5479**, against a 70 px face and 0.1463 / 0.1611 single-stage at 960×544. Motion
and colour barely moved (1.67/1.65 vs 1.70/1.53), so this is not the "went static and became a
portrait" artifact. VRAM 27.0–27.7 GiB (82–84% of the card) across six renders, all first attempt:
stage 2 costs about 1.5 GB, not the wall. Wall 212 s vs ~150 s.
The recorded comparison changed output resolution and face framing as well as topology. It is
evidence about those takes, not an isolated causal estimate of two-stage identity improvement.

### `LTXVDualCFGGuider` is not the reason our negative prompt is inert

`Guider_LTXAVDualCFG.predict_noise` (`comfy_extras/nodes_lt.py:1077`) falls back to standard
single-CFG whenever `video_cfg == audio_cfg`. At the official `[1, 1]` it is behaviourally identical
to our `CFGGuider cfg=1`, and **the official blueprint's own negative string is equally inert.**
Swapping the guider at `[1, 1]` changes nothing; do not "fix" it expecting negatives to start working.

**Corrected 2026-09-26: what makes a negative live is a scale above 1, not unequal scales.** This
paragraph used to say negatives "only become live by driving `video_cfg` and `audio_cfg` apart".
Equal scales fall back to standard CFG AT THAT SCALE, so `[3, 3]` is ordinary CFG 3 and the negative
steers — which is exactly what the vendor's guided dev graph runs in stage 1
(`docs/community-workflows/LTX-2-5-dev-model/video_ltx2_5_i2v_dev.json`). Driving the two apart is
only the way to guide audio separately from video. Our distilled lanes run `cfg = 1`, where the
negative cancels (MEASURED_REFERENCE §8w, §8ar).

---

## 5. IC-LoRA adapters — the 2.3 filenames ARE the 2.5 adapters

**Corrected 2026-11-20: the heading is now only partly true.** The vendor catalog lists
2.5-native adapters for Ingredients, Pixel Spatial Upscaler (2× only), Water Simulation,
Colorization, Decompression, Deblurring, Day to Night, Clean Plate, SDR to HDR, Layout to Render,
Refine Details, Restore and Alpha Gen. Its 2.5 starting point is still a 2.3 adapter for Union
Control, Motion Control, In-Outpainting and Instant Shave. Cross-Eyed, Dub-It and Relight are
listed as LTX-2.3-only. Verified at
`docs.ltx.io/open-source-model/integration-tools/ic-lo-ra-adapters.md` that day. Some vendor 2.5
graphs on the Spark still load 2.3 files beyond those four: the Ingredients graph loads the 2.3
Ingredients file, and the V2V, Tiled Fusion Upscale and HDR-to-HDR graphs load the 2.3 deblur.

Source: [official IC-LoRA catalog](https://docs.ltx.io/open-source-model/integration-tools/ic-lo-ra-adapters),
rechecked 2026-09-08. Ingredients remains listed without a 2.5 exclusion and links to the
2.3-trained adapter. Training version is not by itself an incompatibility verdict.

**RETRACTED, and this correction matters.** An earlier revision of this file said: *"Published for
2.5: `ic-lora-pixel-spatial-upscaler-x2` and a distilled LoRA. That is all. There is no 2.5
Ingredients IC-LoRA."* **That is wrong.** The vendor's adapter index states the policy verbatim —
*"Any adapter that does not support a given version of LTX is flagged in its listing"* — and
Ingredients carries no flag.

**Count corrected 2026-08-17: THIRTEEN are 2.5-compatible, not fourteen, and there are THREE
carve-outs, not two — `Relight` is flagged alongside HDR and Dub-It.** The vendor also scopes
Ingredients to *"characters, props, and locations"*, not identity alone, which widens what a sheet
is for.

**STALE as of 2026-11-20 (the count and the carve-outs).** The catalog's "LTX-2.3-only adapters"
list is now Cross-Eyed, Dub-It and Relight. Cross-Eyed joined it. HDR left it: a 2.5 SDR-to-HDR
adapter replaces it. The "Available with LTX-2.5" table has 16 rows.

**STALE, SUPERSEDED 2026-11-20: read the Spark, not this paragraph.** Listed on `models/loras` that day:
`ltx-2.5-22b-ic-lora-ingredients-0.9` (adopted 2026-09-18, the file both Ingredients templates bind;
see "a 2.5-NATIVE Ingredients adapter exists" below), the 2.5 IC-LoRAs clean-plate, day-to-night,
pixel-spatial-upscaler-x2, water-simulation, colorization, deblur and decompression, the 2.5
cinemagraph and slow-motion LoRAs, and the 2.5 distilled LoRA. This paragraph was quoted as current
on 2026-11-20 and gave a wrong answer ("only the 2.3 Ingredients file is on disk").
Completed 2026-11-20 (the list above left these out): the 2.3 IC-LoRAs
`ltx-2.3-22b-ic-lora-in-outpainting-0.9` and `ltx-2.3-22b-ic-lora-motion-track-control-ref0.5`
(both dated 2026-09-23), the 2.3 deblur at `loras/ltxv/ltx2/ltx-2.3-22b-ic-lora-deblur-0.9`, and
the MSR adapter `LTX-2.5-Licon-MSR-V1`. The 2.3 Ingredients file is NOT on the Spark.

**"On disk?" re-verified 2026-08-25 and mostly flipped.** The 2026-08-18 purge took ~136.5 GB of
adapters. Exactly TWO remain: `loras/ltx-2.3-22b-ic-lora-ingredients-0.9.safetensors` and
`loras/ltxv/ltx2/ltx-2.3-22b-ic-lora-deblur-0.9.safetensors`. Everything else in this column is ❌
whatever the row once said — and a ✅ here has never meant a lane exists, only that bytes are present.

| adapter | repository | function | on disk? |
|---|---|---|---|
| Union Control | `LTX-2.3-22b-IC-LoRA-Union-Control` | depth / canny / pose unified | ❌ |
| Motion Control | `LTX-2.3-22b-IC-LoRA-Motion-Track-Control` | spline trajectory guidance | ❌ (Spark 2026-11-20: ✅, 327,309,314 bytes) |
| **Ingredients** | `LTX-2.3-22b-IC-LoRA-Ingredients` | **reference-sheet consistency** | ✅ (Spark 2026-11-20: ❌; the Spark holds the 2.5 file instead) |
| Pixel Spatial Upscaler | `LTX-2.3-22b-IC-LoRA-Pixel-Spatial-Upscaler` | 2×/4× creative upscaling | ❌ |
| In-Outpainting | `LTX-2.3-22b-IC-LoRA-In-Outpainting` | canvas extension & masking | ❌ (Spark 2026-11-20: ✅, 1,308,778,338 bytes) |
| Water Simulation | `LTX-2.3-22b-IC-LoRA-Water-Simulation` | water effects | ❌ |
| Colorization | `LTX-2.3-22b-IC-LoRA-Colorization` | grayscale restoration | ❌ |
| Decompression | `LTX-2.3-22b-IC-LoRA-Decompression` | artifact removal | ❌ |
| Deblurring | `LTX-2.3-22b-IC-LoRA-Deblur` | focus restoration | ✅ |
| Day to Night | `LTX-2.3-22b-IC-LoRA-Day-To-Night` | lighting rerender | ❌ |
| Instant Shave | `LTX-2.3-22b-IC-LoRA-Instant-Shave` | facial hair removal | ❌ |
| Cross-Eyed | `LTX-2.3-22b-IC-LoRA-Cross-Eyed` | crossed-eyes effect (2026-11-20: listed as LTX-2.3-only in the vendor catalog) | ❌ |
| Clean Plate | `LTX-2.3-22b-IC-LoRA-Clean-Plate` | subject removal | ❌ |
| Relight | `LTX-2.3-22b-IC-LoRA-Relight` | **2.3 ONLY — 2.5 support in development** | ❌ |
| HDR | `LTX-2.3-22b-IC-LoRA-HDR` | **"LTX-2.3 only — LTX-2.5 support in development"** (corrected 2026-11-20: the 2.5 adapter is out, `LTX-2.5-22b-IC-LoRA-SDR-To-HDR`, repo created 2026-09-28; the catalog keeps this one as the legacy LogC3 stack) | ❌ (the 2.5 files are not on the Spark either) |
| Dub-It | `LTX-2.3-22b-IC-LoRA-DubIt` | **2.3 only, same carve-out** | ❌ |

**2026-09-22: a 2.5-NATIVE Ingredients adapter exists and is the one we bind.** Lightricks
published `LTX-2.5-22b-IC-LoRA-Ingredients` (`ltx-2.5-22b-ic-lora-ingredients-0.9.safetensors`,
2026-09-10; trained on the 2.5 dev transformer at 768×448×121 @24, reference downscale 1,
fed as a static video of ≥121 frames, prompt `Reference sheet: … / Generated video: …`,
strength 1.0). Both Ingredients templates bind that file since `18ce7fcd` (2026-09-18) and it
is on the Spark's `models/loras`, though NOT in `scripts/spark/models.tsv`. The vendor's own
`LTX-2.5_ICLoRA_Ingredients_Single_Stage_Distilled.json` still downloads the 2.3 file — the
workflow lags the card. The "on disk?" column below is the 5090's 2026-08-25 inventory.

**Ingredients is the vendor's documented reference-sheet consistency adapter.** The historical
local experiment recorded `identity_anchor` 0.6993 median at 960×544 — 0.801 was the top of the
range, not its median — against 0.582 for the start-frame lane, over a 0.343 stranger floor.
The 960×544 and 768×448 results belong to that dated control set (§11); they neither establish
a universal resolution ranking nor compare Ingredients with MSR. Our graph differs from the
vendor's conditioning topology (§5b).

**The consequence for the DELETED effects surface (they went on 2026-08-18 — implementation,
templates and weights; what follows is kept because the numbers are hard-won and a rebuild would
otherwise re-derive them wrongly):** the vendor catalog documents relevant adapters for water,
deblur, decompression, cross-eyed, in/outpainting and structural control. That does not restore
the deleted Cockpit implementations or weights. A future integration must verify its current
adapter, local dependencies, graph and guarded route separately; this dated inventory is not
evidence that the required files are still present.

### The LTX 2.5 Creative Lab adapters (2026-09-14)

Lightricks' [LTX 2.5 Creative Lab collection](https://huggingface.co/collections/Lightricks/ltx-25-creative-lab)
adds 2.5-trained adapters: seven IC-LoRAs (`LTX-2.5-22b-IC-LoRA-{Deblur, Decompression,
Colorization, Day-To-Night, Clean-Plate, Water-Simulation, Pixel-Spatial-Upscaler}`) and one I2V
LoRA (`LTX-2.5-22b-LoRA-Cinemagraph`). The 2.3 rows in the table above still describe the older
repositories. All eight 2.5 files are hash-pinned in `scripts/spark/models.tsv` (group
`ltx25-creative-lab`) and installed on the DGX Spark only.

Every IC-LoRA card names the same ComfyUI route, `example_workflows/2.5/LTX-2.5_V2V_ICLoRA_Single_Stage_Distilled.json`
(read at commit `b9446f5`). The source clip is resized to 544 on its shorter side, and its size,
length and fps set the latent. It is attached with `LTXAddVideoICLoRAGuide` at strength 1,
using the downscale factor that `LTXICLoRALoaderModelOnly` reads from the LoRA (2 for the
upscaler, whose generation size is therefore the output size). Its audio is encoded and frozen
with `LTXVSetAudioRefTokens`, so a clip must have an audio track. The distilled transformer runs 8
manual sigmas with CFG 1, the guides are cropped, and the decode is tiled. The start image and the
prompt enhancer are off. The official graph loads the BF16 transformer and Gemma. On the DGX Spark under `--gpu-only`, that pair OOM-killed ComfyUI while the 42 GB transformer loaded beside Gemma's 25 GB (2026-09-14, and again at load on 2026-09-26). The one BF16 clip that has finished there ran under the D0 `--lowvram` flags, not the studio's (MEASURED_REFERENCE §8c; corrected 2026-09-26, this said no BF16 clip had ever finished). The Cockpit forks therefore load the INT8 transformer and Gemma that `ltx25-i2v-two-stage` pins. Card facts that drive the Cockpit's choices:

| adapter | trained / recommended size | instruction convention |
|---|---|---|
| Deblur | 960×544×121 @24; well up to 1920×1088 | `Reference shows … out of focus … Edited shows … DEBLUR …` |
| Decompression | 960×544×121 @24 | `… heavily compressed … ENHANCE QUALITY …` |
| Colorization | 960×544×121 @24 | `Reference shows … COLORIZE <colours> … only color information differs …` |
| Day-To-Night | 768×448, 97 frames @24; drifts on long clips | describe the night look; dev regime used CFG 3–4 + STG |
| Clean-Plate | 1024×576 (49 f @25), validated 1920×1088 | describe the empty place, not a removal command |
| Water-Simulation | 1920×1088 @24, strength 1.0–1.05 | `… ADD WATER <the water> … only water-related elements differ …` |
| Pixel-Spatial-Upscaler x2 | reference at half the output; draft small then upscale | no trained convention |

Cinemagraph is an I2V LoRA (trigger `CINEMAGRAPH_MOTION`, strength 1.0–1.2, static camera). The card
names the T2V/I2V single-stage distilled workflow, the one `ltx25-i2v` forks. The Cockpit's
`ltx25-i2v-cinemagraph` is that graph plus one `LoraLoaderModelOnly` at 1.0. It is the Cinemagraph
motion method, DGX Spark only, and its trigger must be in the artist's motion words.

### Using an IC-LoRA

Source: `docs.ltx.io/open-source-model/usage-guides/ic-lo-ra`.

- `attention_strength` — "Global strength scalar (0.0 to 1.0)". `1.0` = "Full adherence to the
  control signal (default)"; `0.5` = balanced; `0.0` = ignored. An optional `attention_mask` gives
  region-level control.
- Control-type adapters take an extracted signal (pose/depth/edges) at a frame rate matching the
  target; other adapters take the reference video "as-is".
- "Describe visual style, not control type ('ornate architecture' not 'depth map shows…')."
- **"Adapters with trigger phrases require the phrase prepended to the prompt before any scene
  description."** Relevant to any LoRA we train ourselves.

### Ingredients specifics

**Corrected 2026-11-13.** This table was written from the 2.3 card while the 2.3 file was
bound. Both Ingredients templates have bound the 2.5-native file since `18ce7fcd`
(2026-09-18), so the 2.5 card's numbers are the current ones. That card (read 2026-11-13)
gives: trained on the 2.5 dev transformer, run on the distilled one, best at its trained
bucket 768×448, 121 frames, 24 fps; the sheet looped into a static video at the output size,
"Frame count must be ≥ 121"; strength **1.0**, "the weights ship pre-scaled, so full
strength is the intended default"; "The model only reproduces elements present on the
sheet." The vendor's ComfyUI workflow for it (`LTX-2.5_ICLoRA_Ingredients_Single_Stage_Distilled.json`,
last changed `db476da` 2026-10-13, which only filled in an example image name) still
downloads and loads the **2.3** file at root strength 1.3, 960×544, sheet resized to 544 on
its short side and repeated.

**What has been measured with which file.** Every result recorded for the vendor's own
topology (no start frame, the sheet repeated) used the 2.3 file: the 2026-08-24 matrix
(−0.093) and the 2026-09-08 reference-only control (it animated the sheet's panels)
(MEASURED_REFERENCE "Ingredients reference-only control" and "guide-only history"). The
§8j A/B tests, committed that evening after the 15:57 commit that swapped the file (their
receipts were not re-checked for which file executed), ran `ltx25-ingredients` (one guide
frame plus a start frame), where the sheet held identity but added nothing over the
no-sheet control. **So no record here shows the 2.5 file rendered in the shape its card
trains and recommends.** That is an open cell, not a recorded failure.

| fact | value |
|---|---|
| sheet | "a single composite image with one clean panel per distinct visual element", black background, no text |
| fed as | VENDOR: a static video built from the sheet, repeated to the clip's length (`RepeatImageBatch`, verified in the 2.5 blueprint on disk). OURS: **one guide frame at frame 0** — `templates/ltx25-ingredients.json` has no `RepeatImageBatch`, so the batch is 1 and `iclora.py` truncates to `((1-1)//8)*8+1 = 1`. The "minimum the dead engine's fixed frame count" is a **2.3** statement; the 2.5 blueprint ships a 241-frame example. |
| layout | "**bigger panels carry over better**" |
| prompt | two-part: `Reference sheet: <panels>` then `Generated video: <action>` |
| card's strength / steps / CFG | 2.3 card: 1.4 / 30 / 4.0. 2.5 card: strength 1.0, distilled inference (CFG 1). Our graph runs 1.0 at CFG 1. |

---

## 5b. The Ingredients sheet IS the vendor's reusable-artifact mechanism

**Verified 2026-08-24 against files on disk and the ComfyUI node source. Every
line below was opened and read; nothing here is inferred from this repo's own
implementation, which diverges from all of it.**

### What the vendor says the sheet is for

The Ingredients blueprint ships a MarkdownNote reading, verbatim:

> "Load one image holding the elements you want the model to draw on —
> **characters, props, wardrobe, a location** — laid out side by side. Describe
> them in the prompt and refer to them by their position on the sheet, so the
> model knows which element you mean."

> "The sheet is resized once and then **held on every frame** as the IC-LoRA
> guide, so it steers **the whole clip** rather than only the opening moment. It
> does **not** become the first frame: bypass on the Preprocess node is on by
> default."

The documented Ingredients input can include props and locations alongside characters. This is
a reference-inventory operation, distinct from supplying an opening composition or structural
control. It is not evidence that Ingredients is the only possible consistency mechanism, or that
this adapter always preserves a particular subject.
[Official Ingredients description, checked 2026-09-08](https://docs.ltx.io/open-source-model/integration-tools/ic-lo-ra-adapters#ingredients).

### Vendor parameters, read from the blueprint

| | vendor Ingredients | `templates/ltx25-ingredients.json` |
|---|---|---|
| adapter | `ltx-2.3-22b-ic-lora-ingredients-0.9` (still, at `db476da`) | `ltx-2.5-22b-ic-lora-ingredients-0.9` since 2026-09-18 |
| **loader strength** | **1.3** (root node 5004; see correction below) | **1.0** |
| sheet resize | `ResizeImageMaskNode`, **scale shorter dimension → 544**, lanczos | **NONE — the sheet reaches the guide raw** (corrected 2026-09-16; see below) |
| `RepeatImageBatch` | present, `amount` **linked** to the frame count | **absent** |
| `LTXAddVideoICLoRAGuide` | `frame_idx 0, strength 1, downscale 1, crop "disabled"` | same |
| `LTXVImgToVideoInplace` | **zero** | one |

**The 2.3 adapter on 2.5 is VENDOR-SANCTIONED.** This file and `AGENTS.md` have
both described it as unvalidated. Lightricks' own 2.5 blueprint loads that exact
2.3 file and raises the loader strength to 1.2 — the only lane in their 2.5 set
that deviates from 1.0. Running it is not the open question; running it at 1.0 is.
(2026-11-13: superseded for the file we bind. The 2.5 file's card sets 1.0 as the
intended strength; the 1.2/1.3 figures belong to the 2.3 file the blueprint still loads.)

**STILL BROKEN, DIFFERENTLY — the sheet is built and reviewed, and then THROWN
AWAY at render time (audited 2026-09-19).** Attachment was fixed; consumption
never was. Read this before the "reachable" paragraph below, which is true and
misleading.

On the only non-retired sheet package, `ltx25-ingredients`, the stored sheet's
BYTES are never submitted:

- `lib/projects/render-stage-server.ts:598` — `if (!referenceOnly &&
  ltxPackageUsesReferenceSheet(...))` recomposites a DIFFERENT sheet from the
  cast via `buildSheetPanels(sheetCastDescriptor(...))` → `composeReferenceSheet`.
  It never reads `shot.ingredientsReferenceSheet`.
- `lib/projects/render-job-server.ts:3380` — the stored sheet's ref is bound as
  the Run's reference source ONLY when `referenceOnly`, i.e. only for
  `ltx25-ingredients-reference-only`, which is RETIRED and refused at admission.
- `lib/projects/render-job-server.ts:3218` — a sheet is required only when
  `referenceOnly`. A sheet-less `ltx25-ingredients` clip is admitted fine.

**And the prompt asserts the sheet the model did not get.**
`lib/projects/ingredients-plan.ts:253-268` (`frozenSheetPrompt`) reads the STORED
sheet's `panels[].label` and submits "Reference sheet: the panels show …". On a
two-hander the producer reviews a 4-panel grid (both characters, face + body),
the model receives a HERO-layout sheet built from ONE cast descriptor, and the
text tells it there are four panels naming both characters. Two compositors —
`ingredients-reference-sheet-server.ts:156 composePanels` (grid) and
`reference-sheet.ts:124 composeReferenceSheet` (hero) — with different layouts and
different panel-selection rules, and the one the artist approves is not the one
that renders.

The UI states the opposite: `components/shot-card.tsx` calls it "The sheet lane's
ONE required input" and `components/ingredients-reference-sheet.tsx` says "Upload
a reference sheet before generating this video." Nothing requires it and nothing
reads it. `lib/projects/shot-input-lane-fit.ts:33` lists `"reference-sheet"` in
`SHEET_READING_CAPABILITIES`, asserting what `render-stage-server.ts:598`
contradicts.

Fixing it is a hashed-package change (the submitted reference source moves), so it
needs the recipe-version ceremony, and the measured `-0.093` result against
un-retiring `ltx25-ingredients-reference-only` is a separate question from making
the live package read the sheet the artist built.

The paragraph below is kept as the diagnosis it was; read it as
history, not as current state. The route was restored on 2026-09-16 (retirement is
scoped to the shot's own pinned package, inside `setIngredientsReferenceSheet`),
and on 2026-09-18 `POST {"from":"cast"}` gave `composePanels` its first production
caller: a face close-up plus a full-body turnaround per cast member, composited on
black at the shot's native geometry, from the project's FROZEN `castDescriptors`.
The sheet records `origin` and the `castMemberIds` it was built from, and clip
admission refuses a built sheet whose cast has since changed.

Why it mattered: while the only way to attach a sheet was a hand-uploaded image at
exactly the output geometry, the only check was that geometry — and a full-body
render of **Bandwidth's wisp** served as **Zero's** reference sheet, passing every
guard. A character sheet bound to nothing is worse than no sheet.

**THE WHOLE REFERENCE-SHEET LANE WAS UNREACHABLE (found 2026-09-16) — AND WAS
REPAIRED THE SAME DAY. DO NOT RE-CITE THIS AS CURRENT (re-checked 2026-09-21).**

What was true: `POST()` took no arguments and returned 410 with the
reference-only retirement reason **unconditionally**, never inspecting which
package the shot pinned, so it refused sheets for `ltx25-ingredients` too — a
package that was never retired.

What is true at HEAD, verified by reading the route and counting callers:

- the handler carries a `Restored 2026-09-16` note and refuses **per shot**
  through `ingredientsSheetRetirementRefusal(projectId, shotId)`, so only a
  retired package 410s;
- `setIngredientsReferenceSheet` has **three** production callers in that route;
- `ltxPackageRetirementReason` retires **only**
  `ltx25-ingredients-reference-only`. `ltx25-ingredients` is live and
  menu-selectable;
- and a sheet does not need uploading at all on the live lane: the clip
  **recomposites its own** from the frozen cast at render time
  (`render-stage-server.ts` → `buildSheetPanels` → `composeReferenceSheet`),
  which is where a character's `turnarounds` — body, side and back — become
  panels.

The lesson below about module-granularity reachability still stands and is why
the defect hid; the defect itself is fixed.

`scan-module-reachability` does not catch this: the route imports
`clearIngredientsReferenceSheet` from the same module, so the MODULE is reachable
while the one EXPORT that creates a sheet is not. The scanner works at module
granularity, not export granularity.

Consequence for the vendor-fidelity question: the divergences recorded below are
real but currently academic. Fixing them changes nothing until a sheet can be
attached again. Decide whether this lane is coming back before spending a package
revision on it.

**THE LOADER STRENGTH IS 1.3, NOT 1.2** (corrected 2026-09-16). Read from the
installed blueprint at
`~/ComfyUI/custom_nodes/ComfyUI-LTXVideo/example_workflows/2.5/LTX-2.5_ICLoRA_Ingredients_Single_Stage_Distilled.json`:
root node `5004` carries
`[audio-vae, video-vae, transformer, gemma, ltx-2.3-22b-ic-lora-ingredients-0.9.safetensors, 1.3]`,
and the `Load Models` subgraph's own `LTXICLoRALoaderModelOnly` widget reads `1`
with `strength_model` LINKED — the subgraph widget is inert, exactly as this
section warns. §5d already recorded 1.3 for the reference-only path; the table
above said 1.2 and the two disagreed inside one document for eight days.

**SUPERSEDED 2026-09-18 — THE MODEL CARD SAYS 1.0, AND THE BLUEPRINT THAT SAYS
1.3 IS THE STALE ONE.** Three things resolve the strength question, and none of
them is the number above:

1. The published card for *LTX-2.5 22B IC-LoRA Reference Sheet Control* states
   **"LoRA strength / weight: 1.0 (the weights ship pre-scaled, so full strength
   is the intended default)"**. The guide node's own `strength` input is declared
   `max=1.0` in `iclora.py`, so a guide strength above 1.0 is not expressible at
   all — the 1.3/1.2 readings are the LOADER, a different input.
2. The blueprint those readings come from is
   `example_workflows/2.5/LTX-2.5_ICLoRA_Ingredients_Single_Stage_Distilled.json`,
   which still names the **2.3** adapter filename. That file is a stale example,
   not a statement about 2.5 — the released 2.5 adapter is installed and in use
   since 18ce7fc.
3. It was MEASURED here on 2026-08-24 and both raised settings lost: full-length
   guide at 1.2 scored anchor 0.394 and at 1.0 scored 0.492, against 0.615–0.670
   for the shipped single-frame configuration.

So `ltx25-ingredients` running its loader at **1.0 is correct**, and "running it
at 1.0 is the open question" above is answered: it is not.

**And the row above it is likewise settled, not pending.** The missing
`RepeatImageBatch` is a real divergence from the card, which asks for the sheet as
a static video looped to the output length (≥121 frames — "shorter references
break the reference-encoding bucket"). It was BUILT, measured and reverted across
`7c7a6c7` → `27f0045` → `7d72eec` → `1c03005`. The vendor-faithful graph, with no
start frame, scored **anchor −0.093** — anti-correlated, far below the 0.343
stranger floor — because their blueprint assumes a sheet carrying a LOCATION panel
and this product's producer authors a KEYFRAME. Read those four commit messages
before re-opening it.

Also confirmed from the same file, so the rest of the table is sound:
`RepeatImageBatch` (Preprocess 9012) has `widgets_values [1]` with `amount`
LINKED, and `ResizeImageMaskNode` (Input Parameters 4990) is
`['scale shorter dimension', 544, 'lanczos']`. The vendor runs **bf16**
transformer and Gemma where we run INT8 — a known, separate adaptation.

**RE-VERIFIED AGAINST DISK, 2026-09-16.** The table row above used to read
"forced to exactly the latent, 960×544" for our sheet resize. That was wrong, and
wrong in the direction that hides a defect: `templates/ltx25-ingredients.json`
has **no sheet resize node at all**. The graph is

    LoadImage 2000 ──────────────────────────────► LTXAddVideoICLoRAGuide.image
    LoadImage 1000 → ResizeImageMaskNode 1010 (longer→1536) → … → LTXVImgToVideoInplace

so node 1010 resizes the **start frame**, not the sheet, and reading it as the
sheet resize confused two different inputs. The sheet arrives raw, and
`LTXAddVideoICLoRAGuide` has `crop: "disabled"`, whose tooltip is *"'disabled'
stretches to fit"* — so an arbitrary-aspect sheet is **anamorphically
distorted** into the latent aspect rather than fitted.

**A whole-catalog sweep on the same date** (every `templates/*.json` carrying an
IC-LoRA guide or loader) found the defect is confined to this one package:

| template | guide fed by | repeat | strength | verdict |
|---|---|---|---|---|
| the 7 `ltx25-ic-lora-*` effects | `LoadVideo → GetVideoComponents` | none needed | 1.0 | **correct** — the guide is a video and already has temporal length, and each resizes `shorter → 544` exactly as the vendor does |
| `ltx25-ingredients-reference-only` (retired) | `LoadImage → RepeatImageBatch` (amount LINKED) | yes | 1.3 | **vendor-faithful** |
| `ltx25-ingredients` (ACTIVE, selectable) | `LoadImage` direct | **absent** | **1.0** | **three divergences** |

So the active sheet lane supplies a **one-frame guide** — which §5b's own
`iclora.py` arithmetic says is "not a smaller dose of the same thing, it is a
different input shape from the one the adapter was trained on" — at a strength
below the vendor's, through a node that stretches rather than fits. The vendor's
"held on every frame, so it steers the whole clip" property is **not what this
package does**, and repeating was measured to cost no memory, only time.

This is unfixed: the package is hash-bound, so correcting it is a new package
revision with the migration ceremony, not an edit in place.

**Read the loader strength from the ROOT, not the subgraph.** The `Load Models`
subgraph's own `LTXICLoRALoaderModelOnly` widget says `1`; the root node 5004
overrides it with `1.2`. Reading the subgraph alone gives the wrong answer.

**Read `RepeatImageBatch.amount` from the LINK, not the widget.** Its
`widgets_values` is `[1]`, which reads as "no repetition". Its `amount` input
carries `link: 13809`, so the widget is inert and the count comes from the frame
length. Reading the widget alone gives exactly the opposite conclusion.

### Why a single-frame guide is not a weak guide

`iclora.py` computes the kept guide length as:

```python
num_frames_to_keep = ((image.shape[0] - 1) // time_scale_factor) * time_scale_factor + 1
```

With one image that is `((1-1)//8)*8+1 = 1`. A one-frame guide is not a smaller
dose of the same thing — it is a different input shape from the one the adapter
was trained on.

### The cost of repeating, and why it may be affordable here

`comfy_extras/nodes_lt.py:407-408`:

```python
latent_image = torch.cat([latent_image, guiding_latent], dim=2)
noise_mask   = torch.cat([noise_mask, mask], dim=2)
```

`dim=2` is the latent TEMPORAL axis, and the guide slots are frozen (`mask =
max(0, 1 - strength)`, so 0 at strength 1). A full-length repeat therefore roughly
DOUBLES the sampled sequence. This was arithmetic when written. **It was MEASURED on 2026-08-24 and costs no memory:** three
Ingredients takes sat at 24.8 / 25.7 / 26.9 GB while the token count went 9,690 -> 19,380. The ~24
GiB int8 transformer dominates and activations are streamed, which is the same reason a 2.7× frame
range fits in a 1,141 MiB band. What a doubled guide costs is TIME (281 s vs 148-248 s).

But this rig's own telemetry says VRAM does not scale with duration at all —
6.04s through 16.04s sat in a 1,141 MiB band, and the longest take peaked below
two of the shortest. If peak is dominated by weights and residency rather than
sequence length, doubling the sequence should cost TIME rather than memory.
**Unmeasured. Measure before believing either way.**

### The guide node STRETCHES, it does not crop

`crop` defaults to `"disabled"`, whose own tooltip reads *"'center' crops to fit,
'disabled' stretches to fit"*. The failure mode here is anamorphic distortion,
NOT the center-crop decapitation this repo knows from `LTXVImgToVideoInplace`.
Two different failure modes on two nodes in the same graph — do not diagnose one
as the other.

Deriving the clip geometry from the sheet (as the vendor does) makes that resize
a near-no-op. Squeezing a fixed-aspect sheet into a fixed latent (as we do) does
not.

---

## 5c. MSR, Ingredients and the artist's choice

**Current implementation, checked 2026-09-08:** `ltx25-msr-i2v` and
`ltx25-msr-two-stage` are built packages. Both use LiconStudio's third-party
`LTX-2.5-Licon-MSR-V1` adapter, not a Lightricks Ingredients revision. They bind two
separate subject images **and require an opening still**. The adapter/node design
requires one subject, permits three more and has a distinct optional background
slot. Cockpit requires exactly two subjects and connects no background. The local owners are
`lib/comfy/ltx25-msr-package.ts` and `lib/comfy/ltx25-msr-two-stage-package.ts`.

Single-stage MSR samples its requested raster directly. Two-stage MSR refines an upscaled latent
and supplies subject guides in both stages. These are resolution/compute variants of the same
reference operation, not two different identity capabilities. The former is refused at the
larger `upscaled-2x` budget; the latter supports that budget.

New admissions now freeze ordered subject refs, hashes and byte lengths in Run-specific inputs,
verify them through submission/recovery/settlement, and retain historical filename-only Runs
without retroactive evidence. That completed CPU repair does not qualify visual identity.
MSR input-chain evidence: `archive/2026-09-19/AUDIT_MSR_INPUT_CHAIN_2026-09-07.md` (private).

Ingredients instead supplies a composite inventory that can include characters, props and
locations. The historical `ltx25-ingredients` package differs from the vendor's
static-video guide (§5b); its automatic Shot sheet assembles one cast member's
reference views. The separate reference-only package (§5d) uses an explicit
sheet and a repeated guide, without an opening image.
Neither those historical results nor the confounded MSR comparisons establish which adapter
is better for an artist's scene. Official Lightricks sources inspected do not rank Licon MSR.

**Catalog interpretation:** animate an opening image, use separate subject references, and use
a reference sheet are meaningful different inputs. Single/two-stage sampling, output size and
temporal upsampling are implementation or output choices within them. The
reference-only method explicitly changes the input contract from the historical
opening-image-plus-sheet package. Exact package pins and historical receipts remain distinct.
First/last-frame and DFR remain separate upstream capabilities without current Cockpit packages.

The current pure resolver maps the available choices without changing existing package bytes. The
default is `animate`, upscaled output, temporal 2× off. Unsupported combinations refuse rather
than silently changing size or reference method. This table describes the resolver; completion
of the corresponding UI is tracked in the feature matrix.

| operation | output | temporal 2× | exact package |
|---|---|---|---|
| `animate` | native | off | `ltx25-i2v` |
| `animate` | upscaled | off | `ltx25-i2v-two-stage` |
| `animate` | upscaled | on | `ltx25-i2v-two-stage-temporal` |
| `multi-subject` | native | off | `ltx25-msr-i2v` |
| `multi-subject` | upscaled | off | `ltx25-msr-two-stage` |
| `reference-sheet` | native | off | `ltx25-ingredients` |
| `reference-only` (retired; historical identification only) | native | off | `ltx25-ingredients-reference-only`; new selection/admission refused |

Owner: `resolveLtxMotionConfiguration` in `lib/comfy/ltx-package-selection.ts`.

## 5d. Completed and retired Ingredients reference-only control — 2026-09-08

`ltx25-ingredients-reference-only` follows the executable reference-only path in
the [pinned official workflow](https://github.com/Lightricks/ComfyUI-LTXVideo/blob/b9446f5972d33ebeda7d970eb89b80b687db7626/example_workflows/2.5/LTX-2.5_ICLoRA_Ingredients_Single_Stage_Distilled.json):
empty video latent, one sheet repeated to the requested frame count, Ingredients
IC-LoRA guide, eight distilled sampling steps, guide removal and joint audio/video
decode. The effective upstream controls select `euler_ancestral_cfg_pp`, CFG 1
and adapter strength 1.3. Top-level controls override subgraph widget defaults.

This is a local API adaptation, not an upstream-exact export. It retains our
installed INT8 transformer/encoder, exact local text encoding, Native 960×544
geometry and shared timing expression. The first control is five seconds
(121 frames at 24 fps), with batch size one and tiled decode. The existing
guardian, durable worker and receipt path own execution; no additional submitter
or resource setting was introduced. [Pinned provenance and adaptations](community-workflows/ltx25-ingredients-reference-only.provenance.json)
record the graph and source hashes.

The sheet was intended as an inventory of references, with an original headshot,
reviewed body and empty courtyard. The exact text identifies these roles, then
asks for one photographic woman beside the fountain. Run
`77602923-6989-455c-8600-f2e969d6d9e6` completed with the intended frozen bytes,
instruction and executed graph, but **animated the three-panel sheet instead of
composing the scene**. Absence of an opening-image node did not prevent layout
retention. This 960×544 single-stage output has no later upscale pass.

The owner authorized retirement of this exact package from new selection and
admission. Existing pins, input snapshots, graphs and receipt readers remain
recognizable; the older `ltx25-ingredients` package is unchanged. The related
[August 24 failures](MEASURED_REFERENCE.md#ingredients-guide-only-history--2026-08-24)
remain relevant evidence. Neither set isolates a universal cause or tests the
separate-reference MSR contract. Completed control record: `archive/2026-09-19/INGREDIENTS_REFERENCE_ONLY_CONTROL_2026-09-08.md` (private).

## 5e. Next MSR decision and primary sources — 2026-09-08

The proposed next operation is **character A + separate location + optional
character B**, without a compulsory composed opening still. It is a gap in the
current Cockpit input contract, not a claim of visual success.

| Input role | Licon node at installed revision | Current Cockpit MSR packages |
|---|---|---|
| Character A | `pic1`, required | First character reference, required |
| Character B | `pic2`, optional | Second character reference, required |
| Location | `background`, optional and encoded independently | Unconnected |
| Composed opening still | Basic reference-only graph starts with an empty video latent | Required |

The installed guide collects connected subjects in order, then the background,
skips absent optional inputs, and assigns consecutive slot IDs. Therefore an
exact future preview must show the executed order: **A, location** or **A, B,
location**, with its image-number labels matching that order. The source byte
contract must cover these same roles through snapshots, staged inputs, declared
bindings, both sampling stages where applicable, receipts and adoption. Existing
MSR package graphs and historical readers must retain their original contract.

All five owner-supplied URLs were checked read-only. Current revisions and the
scope each source establishes:

| Primary source | Revision checked | Relevant evidence |
|---|---|---|
| [Lightricks node repository](https://github.com/Lightricks/ComfyUI-LTXVideo/tree/master) and [2.5 example workflows](https://github.com/Lightricks/ComfyUI-LTXVideo/tree/master/example_workflows/2.5) | `15d09abb5a187a8dcaea2fc31fe51ee96e6c9d0d`; installed extension matches | Distilled two-stage T2V/I2V provides spatial upscale and refinement. Ingredients is a distinct single-stage reference-sheet workflow. |
| [Licon MSR model card](https://huggingface.co/LiconStudio/LTX-2.5-Multiple-Subject-Reference) and [its README](https://huggingface.co/LiconStudio/LTX-2.5-Multiple-Subject-Reference/blob/main/README.md) | `9a053e6d63e54cd6970b1cda9419f1339457bd8c` | Up to five references; explicit image labels, roles and spatial relationships in the prompt. This is the adapter author's source, separate from Lightricks' base-model documentation. |
| [Licon's linked ComfyUI implementation](https://github.com/liconstudio/ComfyUI-LTX2.5-MSR/tree/98941179a82223a0a62219550272b2823b3e3a9c) | `98941179a82223a0a62219550272b2823b3e3a9c`; installed pack matches | Required `pic1`, optional `pic2`–`pic4` and `background`, independent encoding, reference-only basic graph, and two-stage guide rebuilding. |
| [LTX multi-shot prompting guide](https://docs.ltx.io/open-source-model/usage-guides/prompting-guide#multi-shot-prompts) | Live documentation checked 2026-09-08 | Explicit cuts, re-established subjects/framing and audio continuity within one generated clip. This concerns temporal shot changes, not reference-slot wiring or proof of scene composition. |

Review that exact MSR graph/input design before implementing it. After a later
implementation and explicit owner render, one scoped control could assess
composition, identity, scale/contact and photographic treatment against the
preserved references. No source promises those outcomes. Adding multi-shot
prose to the failed Ingredients instruction would not test the missing contract;
neither another engine nor resource tuning is justified by this evidence.

## 6. LTX-Trainer — training our own LoRAs

**Re-read 2026-11-13.** Sources: the [model card](https://huggingface.co/Lightricks/LTX-2.5); the trainer
README and `docs/{dataset-preparation,training-modes}.md` at LTX-2 main; the shipped `configs/t2v_lora.yaml`
and `configs/t2v_lora_low_vram.yaml` (the low-VRAM file read verbatim from the source on the Spark); the
release notes v1.4.0–v1.6.2; docs.ltx.io `usage-guides/lo-ra` and `reference/workflow-asset-compatibility`.

### What the vendor documents

- **The trainer** is the LTX-2 Trainer (`packages/ltx-trainer`). Current release **v1.6.2** (2026-11-12,
  commit `f0f2f860`). Since v1.6.0 the repository's CODE is Apache 2.0; the LTX-2.5 weights stay under the
  LTX-2.x Community License, and a LoRA trained on them is a Derivative under it.
- **What trains:** "The dev transformer is fully trainable" (model card). The LTX-2.5 split pack needs the
  transformer, the LTX-specific Gemma 4 encoder ("do not substitute Google's vanilla Gemma 4 model") and the
  VAEs. Standard configs: "Nvidia GPU with 80GB+ VRAM"; the low-VRAM config is for 32 GB cards.
- **Captions:** "Each caption is a detailed paragraph covering visual content and audio, including speech,
  music, and ambient sounds." Auto-captioning backends: `qwen_omni` (local vLLM) or Gemini. "Review generated
  captions for accuracy before encoding."
- **The trigger:** `data.lora_trigger`. "Preprocessing inserts the token automatically; don't add it manually
  to metadata captions." "Include it in inference prompts."
- **Stills:** "a one-frame bucket such as `[960, 544, 1]`"; mixed still/clip datasets need `batch_size: 1`.
  A bucket is `[width, height, frames]`, and preprocessing puts each item in the bucket nearest its own aspect
  ratio, scales it to cover that bucket and **crops the middle** (`preprocessing/media.py`
  `_get_resolution_bucket_for_item`, `_resize_and_crop`; `reshape_mode: "center"`). So `[960, 544, 1]` is an
  example for LANDSCAPE stills: a portrait still in it keeps only its middle band. Measured 2026-11-13, run
  `1ff05283`: Bandwidth's 1152x1536 and 1216x1664 stills were cached as 17x30 latents (544x960); the 22
  full-body stills reached the trainer without a head and the 8 close-ups without a forehead.
  "Per-step cost differs between stills and video"; separate image and video LoRAs, stacked at inference, are
  offered as an alternative.
- **Not documented anywhere in the trainer docs:** class words, ID tokens, dataset size or composition for a
  subject or character. Do not present any of these as the vendor's method.
- **`t2v_lora.yaml`:** rank 32, alpha 32, dropout 0; targets `to_k`, `to_q`, `to_v`, `to_out.0` (every
  attention: video, audio and cross-modal; feed-forward commented out as an option); AdamW, LR 1e-4, linear;
  2,000 steps, batch 1, bf16, gradient checkpointing, clip 1.0; `shifted_logit_normal` timesteps; bucket
  768x512x49; a checkpoint every 250; validation every 100 at 30 steps.
- **`t2v_lora_low_vram.yaml`:** rank 16 / alpha 16, `adamw8bit`, `int8-quanto` quantization OF THE BF16
  CHECKPOINT, text encoder in 8-bit; validation at dev guidance (video CFG 3, STG 1 on block 28, rescale 0.7,
  30 steps). Neither config trains on the ComfyUI-only INT8 ConvRot files, which "must not be used with native
  `ltx-pipelines` or the PyTorch API".
- **Lightricks' own published LTX-2.5 LoRA** (`Slow-Motion-Control` 1.0) carries rank 32 on the video
  `attn1`/`attn2` q, k, v, out and `ff.net.0.proj`/`ff.net.2`: 960 tensors. That is the shipped configs'
  commented-out option, not their default.
- **v1.6.0, what changed for us:** settings moved under `training_strategy` (legacy YAML is migrated with a
  warning); `scripts/preprocess.py CONFIG` replaced `process_dataset.py`; checkpoints are
  `checkpoints/step_NNNNN/weights.safetensors`; shared noise levels are the default for joint audio/video; and
  **single-frame training was fixed** ("lost frame dimensions in single-frame videos", "first-frame
  conditioning suppressing image training loss"). A stills run on 1.3.0 predates that fix.

### Using a trained LoRA (official guide)

- Core `LoraLoaderModelOnly`, ONE loader feeding BOTH stages of a two-stage graph: "Never apply it to only one
  stage." Ours: node 2201 feeds both guiders (`templates/ltx25-lab-t2v-two-stage-adapter.json`).
- Strength: the LoRA card's value; otherwise "start at `1.0`", lower it if the LoRA overwhelms the prompt,
  and change only strength between runs, with the same seed and prompt.
- "Test quantized model stacks with LoRAs, since BF16 results don't guarantee quantized compatibility."
- No official LTX-2.5 workflow carries a standard LoRA; it is added to the baseline (distilled) template by
  hand. Whether a dev-trained LoRA belongs on the distilled transformer is NOT documented.

### What the Cockpit runs, against that (2026-11-13)

| | vendor | Cockpit Training Studio |
|---|---|---|
| trainer | LTX-2 Trainer v1.6.2 | **ai-toolkit** (ostris) `ecee894` for every run made so far. **Since 2026-11-13 also ltx-trainer 1.6.2** (`f0f2f860`, `~/work/zb-studio/trainers/ltx-trainer-1.6.2`; the never-run 1.3.0 is kept beside it), built in `lib/training/trainer-backends.ts` and run through `scripts/trainer/ltx_trainer_launch.py` under the same supervisor, queue and guardian; recipes "Official · smoke · 30 steps" and "Official · first look · stills" (BF16 dev, the vendor's method and video-only targets). Its configs pass the vendor's own validator on the Spark. Smoke `024b08c8` and the 1,000-step `1ff05283` ran on the Spark on 2026-11-13; `1ff05283` trained on centre-cropped stills (the bucket row below), so it is not evidence about the vendor's method |
| base | BF16 dev (`int8-quanto` on the fly in the low-VRAM config) | dev **INT8 ConvRot** (the ComfyUI-only file) with the INT8 Gemma; no recipe offers BF16 |
| targets | attention `to_k/q/v/out`, every modality | video `attn1`/`attn2` + `ff`, rank 32: the Slow-Motion LoRA's key set |
| timesteps | `shifted_logit_normal` | ai-toolkit `weighted` |
| steps / saves | 2,000 / every 250 | 1,000 / every 100 |
| captions | a detailed paragraph with audio; the trainer prepends the trigger | the artist's own sentence, trigger typed by the artist; nothing adds it |
| audio | joint audio and video | video only |
| bucket | 768x512x49; stills `[960, 544, 1]` | ai-toolkit: resolution 723 (its buckets keep each item's aspect) at 1, 49 and 121 frames. ltx-trainer: since 2026-11-13 fitted to the set, one bucket per shape it holds, sides a multiple of 32 at about 960x544's pixels (`lib/training/ltx-buckets.ts`), and a Start refuses any item the vendor would crop by more than 5%; run `1ff05283` used a fixed `[960, 544, 1]` |
| previews | dev guidance, 30 steps | ai-toolkit's sampler, 20 steps, CFG 3 |

`training-recipes.ts` and `training-compile-server.ts` call their 1,000 steps, LR 1–1.5e-4 and a save every
250 "the vendor's single-character recipe (research-ltx-trainer §3-4)". No such document exists in this
repository, and those numbers are not in the vendor configs read above. Treat them as ai-toolkit-era choices.

### Measured on the Spark, 2026-11-13 (Bandwidth, run ca1908e0, step 1000)

These describe an **ai-toolkit LoRA on the INT8 base**. They are not evidence about the official trainer.

- **Strength decides who appears; precision does not.** At seed 424242, strength 0.75 draws a man on INT8 and
  on BF16 (Lab `73d6f2f9`, `268c95b0`); strength 1 draws her (`d39ecaf2`, `04bb7d8d`). Same-strength INT8
  against BF16 frames differ by 4–6/255 on average; 0.75 against 1 by about 11/255. At seed 77, 0.75 keeps the
  LoRA-off take's person and outfit, with her hair. 0.9 draws her at 424242.
- **Where it splits** (Prism twins `8103b464`/`cecfc11a`/`109ec442`, pixel-identical to the ordinary takes;
  stage-1 `x0` per step decoded with `taeltx2_3`): the 0.75 guess keeps her long-haired silhouette through
  step 4 (σ 0.981) and is a short-haired man at step 5 (σ 0.975). The LoRA-off take is a man by step 3.
  Five of stage 1's eight steps run at σ ≥ 0.975, which is where the subject is decided.
- **The tokenizer** (sha `cc8d3a0c…`) reads the trigger "hband" as "h" + "band" (ids 236754, 5163); "band" is
  the same token as the end of "headband". None of the 33 captions names a woman.

### The first official run, 2026-11-13 (Bandwidth, run `1ff05283`, step 1000): a crop, not a verdict

ltx-trainer 1.6.2, BF16 dev, the "Official · first look · stills" recipe, Bandwidth's 30 train stills with
the same captions as the ai-toolkit run. Its bucket was the fixed `[960, 544, 1]`, so every portrait still was
centre-cropped to a 544-row band (above). Opened at full size against her stills, its Judge takes
(`cd4915b2`, `c627c473`, `b9f81908`, `73388f2f`): at strength 1, seed 424242 draws a man from behind and seed
77 draws a long-haired woman in a denim jacket who never shows her face; at 0.75, seed 424242 is a man and
seed 77 turns into a man with a moustache. The ai-toolkit LoRA at strength 1 draws a long-haired, curly-haired
woman at both seeds; at seed 77 she turns to the lens with hoop earrings and curls like her stills (looked at,
not scored). **This compares a cropped dataset with an uncropped one, so it says
nothing about which trainer is better.** The rerun with fitted buckets is the comparison.

### The rerun, and the model a LoRA is judged on, 2026-11-13 (runs `93b8d96b` and `ca1908e0`)

The rerun `93b8d96b` (fitted buckets; its cached latents 22×864x640 and 8×832x608, the whole pictures) completed
1,000 steps at 1.99 s/step, least MemAvailable 37.8 GiB. Its own previews (dev BF16, 20 steps, CFG 3) drew a
woman with her hair from step 600. Its Judge takes did not, and neither did the ai-toolkit run's (`ca1908e0`,
trained on the dev INT8): on the distilled adapter fork (`ltx25-lab-t2v-two-stage-adapter`, CFG 1, 8+3 steps)
the market cell drew a MAN at both seeds from both checkpoints (`f5b519dc`, `055c35c6`, `16ae4ff8`,
`0d67388d`), wearing her clothes: against strength-0 controls `30d02564`/`cfc194ff` both adapters moved the take
to a denim jacket over a white tee, or a long white dress and curls, but not to her. The rain-window cell is a
back view at both seeds and cannot show a face; a "her" read from its curls was wrong.

Both trainers train on the dev transformer, and every adapter fork sampled the distilled one, so no adapter had
been judged on its base. `ltx25-lab-dev-t2v-two-stage-adapter` (deploy 49) is the dev (guided) text-to-video
package with the adapter in both stages, the vendor's `TI2VidTwoStagesPipeline` (`loras` in stage 1, `loras` plus
the distilled LoRA in stage 2), and for part of 2026-11-13 the Judge prepared a dev-trained checkpoint's takes on it
(no longer: see the end of this subsection). On it, market,
strength 1, receipts verified: **seed 77 draws her from both checkpoints** (`dcb3e0a8` official, `4682184b`
ai-toolkit): long black curls, gold hoops, the white eyelet V-neck maxi dress, sandals, walking to the lens,
where the strength-0 control on the same package (`02466cac`) is a crowd with no such figure. Opened at full size
against her close-up still, the face is close and not exact (it reads older and narrower; looked at, not
scored), and the dress has sleeves hers does not. Seed 424242 is a woman from both and her from neither: a back
view with long dark hair under a white eyelet head-cloth (`12af274f`), a woman in a teal top and headband
(`5ba0d9d3`); its control (`f6298e54`) is a crowd. A dev take is 544 s here, least MemAvailable 48 GiB, the
guardian switching ComfyUI to d0 for it.

**What this does not establish.** The two packages differ in model AND guidance (dev at CFG 3 for 20 steps
against distilled at CFG 1 for 8), and nothing here separates them. Running a dev-trained LoRA on the distilled
model is not a vendor prohibition: Lightricks' own Layout-To-Render IC-LoRA is "trained on LTX-2.5 dev" and
"Inference runs on LTX-2.5 distilled" (its card, read 2026-11-13). And the pre-wipe Bandwidth adapter (run
`b7c46db8`, ai-toolkit on the dev INT8, 13 Lab-take frames) rendered recognisably on the DISTILLED fork in
September (the owner: "hbandwidth looks good too but her left eye looks strange"; old repo,
`docs/LTX_2_5_CREATIVE_LAB_AUDIT_20261011.md`), with a different trigger (`hbandwidth`, where this set's `hband`
holds the word "band", and a headband appears in three of four seed-77 rain-window takes from both trainers) and
words that name her ("A waist-up portrait of hbandwidth ... in front of her. She turns around"). The market cell
names no pronoun and frames her head to toe in a crowd. So the distilled man has more than one candidate cause,
unmeasured; the dev fork is the Judge's default because it is the base both trainers train on and it reproduces
the trainer's own previews.

**Measured the same day: it was the missing pronoun.** One variable on the distilled fork: the market words
plus " of her" ("... fruit stalls on both sides of her"), everything else the receipts of `055c35c6`/`f5b519dc`
(package, revision, slot values, 1920x1088, 5 s, stage-2 seed 42). Receipts read back: distilled transformer,
the adapter and strength named, noise seeds as listed.

| seed | no adapter, " of her" | official, " of her" | ai-toolkit, " of her" | official, no pronoun (before) |
|---|---|---|---|---|
| 77 | `3d997357`: an older woman, glasses, head scarf, plaid shirt | `1e0ef6cc`: long black curls, gold hoops, white V-neck under the denim jacket | `c5c60b91`: curls, hoops, the white eyelet maxi dress, sandals | `055c35c6`: a man |
| 424242 | `16e661a4`: an older woman, glasses, a blue bandana | `89a413fd`: curls, hoops, a white shirt-dress | `aa2e8cd6`: curls, hoops, the eyelet V-neck dress | `f5b519dc`: a man |

So on the distilled model both checkpoints draw her look at both seeds once the words carry her pronoun, and the
no-adapter controls with the same words draw a different, older woman, so the look comes from the adapter. Faces
cropped at full size against her close-up still: close and not exact (narrower, thinner lips, lighter brows), the
same verdict as the dev takes; looked at, not scored. The earlier man was the text encoder resolving an
ungendered made-up word; the dev fork at CFG 3 drew her without the pronoun, which says the guidance amplifies the
adapter, not that the distilled model cannot carry it. Two further things these takes show. **The trigger
probably reads as a word:** the no-adapter controls put a head scarf or bandana on her at both seeds, head wraps
appear in the no-pronoun controls too, and `hband` is the only headwear-shaped word in the prompt (a cell without
the trigger would confirm it; not run). And the ai-toolkit checkpoint dressed a background woman in her eyelet
dress at seed 424242 (the adapter leaking into the crowd). A trigger for the next set should be a string no
tokenizer will resolve to an English word.

**2026-11-15, the headband again, with and without the adapter.** The owner's own rain-window takes went out with
Who's in it on Nobody, so they carry the word and no adapter (receipts: the plain `ltx25-lab-t2v-two-stage` /
`-bf16` packages, no LoRA node). `250d21c0` (BF16, seed 42) drew a stranger in a white headband; `09204b8b` (INT8,
seed 1196220593, 16 s) a pale woman with straight auburn hair and a faint band across it. `40667aa0` is `09204b8b`
exactly (words, seed, length, slot values) plus checkpoint `9ec26806` at strength 1 on the adapter fork: it draws her
look (long black curls, gold hoops, warm skin, the dark denim jacket; face mostly in profile) and puts a patterned
headband on her, in a prompt with no headwear in it. So the band comes with the word, adapter or not. This is one seed
pair, looked at and not scored, and still not the cell without the trigger. Frames:
`qualification/lab-trigger-nobody-20261115/evidence/ab/` on the Spark. `hbandwidth` with no adapter (`438ff0b8`)
drew a man in a hoodie, with no headband.

**2026-11-15, why "hband" draws a band: the tokenizer.** The Gemma tokenizer LTX uses ships inside the text-encoder
safetensors (`tokenizer_json`, 262,144 tokens). Read with it, `hband` is two pieces, `h` + `band`, and `▁band` is a
whole word in the vocabulary, so every caption that names her also says "band". `hbandwidth` is `h` + `bandwidth`,
`Bandwidth` is `Band` + `width`, and `bndwdth` is `b` + `nd` + `wd` + `th`, fragments with no meaning of their own.
So a trigger is judged by its pieces, not its spelling: a piece of three or more letters that the vocabulary also
holds as a word carries that word in. The Train tab now shows the split under every trigger it asks for and beside
an existing set's (`lib/qa/trigger_tokens.py`, `GET /api/training/trigger-check`), with made-up triggers that split
into nothing. Bandwidth's round-2 set (568b779c) uses `bndwdth`.

**2026-11-15, more steps or a better set? Measured on the official run `93b8d96b`.** The owner asked to keep training
past 1,000 steps "until I see one that I love". Three facts and one measurement. (1) The run finished its schedule:
`series.jsonl` shows the learning rate falling linearly from 1e-4 to 1e-5 at step 1000, and the saved `state.pt` is
the trainer's "minimal" state (weights, step, scheduler at `end_factor` 0.1, RNG; 7 KB, no optimizer), so a vendor
resume to 1,500 would continue at 1e-5 with a fresh optimizer, a polish rather than more learning. The app's
"Extend training" is ai-toolkit only (`training-continuation-server.ts`), and the vendor's own
`configs/t2v_lora.yaml` ships 2,000 steps at the same rate, so a longer official recipe is within the vendor's
method. (2) The set, measured at the trainer's buckets with `face_census.py`: 16 of 30 are full figures whose face is
84-109 px, 6 show no face, 8 are head-and-shoulders close-ups at about 340 px, none is waist or chest up; of the 8
close-ups, the only pictures where her face is large enough to learn, 2 have the eyes closed, 4 are squinting or
mid-word, 1 is a broad smile and 1 looks aside, so none is calm, open-eyed and frontal; all 30 are frames cut from takes; 22 wear one white
eyelet dress that the first 11 captions never name; all 30 are one grey studio; her Canvas headshot is not in the set.
(3) The Set stop's coverage tags (angle, framing, light) reach no trainer input (nothing in compile reads
`item.tags`); the captions, which are the trainer's text, already state each angle and framing. The measurement: a
checkpoint ladder through `POST /api/lab/runs`, one waist-up kitchen sentence with a soft smile, steps 600, 800 and
1000 at seeds 77 and 424242, seeds and adapters read back from the run records, faces 245-341 px at frame 60.
Opened beside the Canvas headshot: the three steps are nearly identical on both seeds, every cell wears the training
dress (not asked for) and a headband, and the face is a curly-haired woman with hoops but not the headshot (narrower
face, smaller squinting eyes, darker skin, thinner brows). 800 and 1000 are indistinguishable at a glance. So more
steps on this set converge on this set, and the lever is the set: her headshot in it, calm open-eyed close-ups,
waist- and chest-up pictures, the clothing named in every caption, and a trigger that is no English word. One prompt
that asks for a smile, warm light, two seeds; looked at, not scored. Evidence:
`qualification/ladders-plain-words-20261115/evidence/checkpoint-ladder/` on the Spark.

**So the Judge is back on the distilled fork (owner, 2026-11-13).** The dev fork's case was the man, and the man was
the pronoun. The pre-wipe record agrees: the owner-accepted Bandwidth adapter of 2026-10-12 (`959ae8d3`, ai-toolkit on
the dev INT8, 8 clean stills led by her approved headshot) was judged on the distilled fork, waist up, in words that
said "her", and accepted ("Bandwidth's latest results look good"; MEASURED_REFERENCE §8cn). The dev fork stays in
Text → Video, and its takes stay listed in Judge.

### Commands (v1.6)

```bash
uv run python scripts/preprocess.py CONFIG            # media, captions, masks; --check, --overwrite
uv run python scripts/train.py CONFIG
uv run accelerate launch scripts/train.py CONFIG      # multi-GPU
```

### History

- 2026-08-17: no dev transformer was held, so training here was unverified. The dev BF16 (`792a2bad…`) and
  dev INT8 ConvRot (`2edbdb44…`) transformers have been on the Spark since 2026-09-26/27.
- **Corrected 2026-11-13:** this section said the training stack was deleted on 2026-08-18 and that training
  was a greenfield build. The Training Studio (the Train tab) has existed since 2026-09-28; see
  [FEATURE_MATRIX](FEATURE_MATRIX.md). Its backend was chosen when only ai-toolkit's arm of the planned
  three-arm comparison (ai-toolkit INT8, ai-toolkit BF16, ltx-trainer BF16) ran
  (`archive/2026-11-22/HANDOFF_2026-09-28.md`, private: "BF16 and ltx-trainer arms NOT run").

---

## 7. Historical prompting guidance and measured behavior

The August/September 2 notes below record vendor advice and the then-active composer. They are
not additional mandatory artist fields or authority to append unseen directions. The September 8
I2V guide distinguishes motion text from the image's visual context and makes prompt enhancement
optional; disabling enhancement preserves the supplied text.
[Official I2V prompting, checked 2026-09-08](https://docs.ltx.io/open-source-model/usage-guides/image-to-video#3-write-your-prompt).

**Repo README** (`github.com/Lightricks/LTX-2`), the more specific of the two:

> "focus on detailed, chronological descriptions of actions and scenes… all in a single flowing
> paragraph. Start directly with the action, and keep descriptions literal and precise. Think like a
> cinematographer describing a shot list. **Keep within 200 words.**"

Structure, in order:

1. main action in a single sentence
2. specific details about movements and gestures
3. character/object appearances precisely
4. background and environment details
5. camera angles and movements
6. lighting and colours
7. any changes or sudden events

**Prompting guide** (`docs.ltx.io/open-source-model/usage-guides/prompting-guide`, and the
identical text published as `ltx.io/blog/ltx-2-5-prompt-guide`, Rachel Luxemburg, 2026-08-10 —
both fetched and compared 2026-08-18; the blog adds only an "Iterate freely" line, a physics
aside, and a Key Takeaways box):

| rule | exact wording |
|---|---|
| structure | "a **single flowing paragraph**", present-tense verbs |
| length | "roughly **4-8 descriptive sentences**"; the live page also carries "**match length to
complexity** … rather than a fixed count". The GitHub README's "Keep within 200 words" conflicts
with neither in practice — our corpus runs 22-105 words, inside all three. |
| camera | "**Specify how and when the camera moves.** Describing how subjects appear *after* the movement helps the model complete the motion accurately" |
| detail vs scale | "match the level of detail to the shot scale (**close-ups need more detail than wide shots**)" |
| subject | include "age, hairstyle, **clothing**, and distinguishing features"; emotion via physical cues |
| recurring subjects | "reuse the same visual identifiers for recurring people or objects" |
| consistency | "avoid conflicting geography or **unexplained costume changes** between cuts" |

**Where this app stands against those rules — audited 2026-08-18.**

FOLLOWING: the i2v rule that the prompt says what should *happen* (the keyframe/clip split is exactly
this); single continuous take; on-screen-text avoidance; physics; aspect match; conditioning strength;
length. NOT FOLLOWING: the corpus is comma-chained fragments of 1-2 sentences rather than a flowing
present-tense paragraph, and **no submitted prompt has ever described audio** although the graph
generates it jointly. The camera rule is now linted — `MOTION_NO_DIRECTION` was defined inline on the
WAN contract only, leaving the sole shipping clip lane with no camera-move check at all until it was
shared out in `lib/comfy/prompt-contracts.ts`.

**This matters more here than for a vendor-template user.** Their templates enable Prompt Enhance by
default; **we ship no enhancer**, so our raw text IS the encoded text and nothing expands an
underspecified prompt. The guide's structure rules therefore bind HARDER on this app, not softer.

**Automatic prompt enhancement exists** — an `enhance_prompt` parameter in the pipelines, and in
ComfyUI the `TextGenerateLTX2Prompt` node running local Gemma (`gemma4_e2b_it_bf16`, present on this
rig) behind a switch in all three official blueprints. We ship nothing for it.

### Measured on this rig — framing language works

Adding "a close-up portrait of her head and shoulders filling the frame" moved
`medianFaceHeightFrac` **0.097 → 0.588** and `identity_anchor` **0.115 → 0.661** on an otherwise
identical shot. This is the guide's own instruction, not a local trick.

**But it only zooms IN.** Against a start frame that is an extreme close-up, a wide-framing prompt
moved face height only 0.646 → 0.538 and *cost* identity (0.692 → 0.386). The start frame owns
composition; the prompt modulates within it.

### Corrections to earlier claims in this file

- ~~"we already put clothing in the prompt — `buildSheetPlan` pushes the character description into
  `Reference sheet:`"~~ **FALSE until `8e40eab`.** The clip lane called `buildSheetPlan`, used
  `.panels` and discarded `.prompt`, binding the raw shot prompt. Verified from
  `declared-bindings:prepared` across all seven Ingredients runs.
- ~~"Arm A had that description and still produced underwear"~~ **FALSE.** Arm A's bound prompt was
  `"she stands still and turns her head slowly toward the camera, calm steady expression"`. The dress
  was never in it, so arm A is no evidence about the prompt channel at all.

### Historical 2026-09-02 comparison — excluded from current local capability conclusions

Fetched 2026-09-02: `docs.ltx.io/api-documentation/implementation-guides/prompting-guide`,
`docs.ltx.io/api-documentation/api-reference/video-generation/{image-to-video,extend,retake}`,
`docs.ltx.io/open-source-model/usage-guides/{image-to-video,two-stage-generation}`,
`docs.ltx.io/open-source-model/feature-guides/structural-control/motion-control`. **Reframe is no
longer in the index** (`docs.ltx.io/llms.txt`) and its page 404s. (STALE as of 2026-11-20: Reframe
is back in `llms.txt` as "Reframe a video to a new resolution", and its API reference page,
`api-reference/async-video-generation/submit-video-to-video-reframe`, loads.) This recorded hosted-page result
does not establish whether a local Reframe implementation exists. The September 8 audit uses
only open-source sources for local claims (§§0–5).

**The API copy of the guide is the same guide with an ORDER.** Shot → scene → action → character →
camera → audio, then the rules that bind the writer rather than the composer:

| rule | exact wording |
|---|---|
| shot establishment | "Use cinematography terms matching your genre; include shot scale" |
| scene setting | "Describe lighting conditions, color palette, surface textures, and atmosphere" |
| action | "verbs that do something — walks, turns, exhales, reaches" rather than only appearance |
| character | "age, hairstyle, clothing, and distinguishing features. Express emotion through **physical cues**, not abstract labels" |
| camera | "Specify how and when the camera moves; describe how subjects appear after movement completes" |
| audio | "Place spoken dialogue in quotation marks; specify language and accent if needed" |
| focus | "a few clear characters and actions read better than a crowded frame" |
| light | "**one coherent light logic per shot**; mixed light sources confuse the result" |
| pacing | "write the beats you want into the prompt… or set an explicit duration" |
| multi-shot | name the transition at every cut, re-establish the shot, keep identity, state audio continuity; "Prefer 2–4 shots in one generation" |

**Hosted parameters recorded on 2026-09-02, with corrected evidence boundaries.** These are not
current API documentation, local limits, or an implementation mandate:

| historical API surface | parameter recorded on 2026-09-02 | local evidence boundary |
|---|---|---|
| camera control | `camera_motion`: `dolly_in`, `dolly_out`, `dolly_left`, `dolly_right`, `jib_up`, `jib_down`, `static`, `focus_shift` | a board camera label is not proof of a native graph control; inspect its actual prompt/slot binding |
| end-frame conditioning | `last_frame_uri` — "enables interpolation between start and end images" | independently supported by the official local FLF template (§4); does not establish Extend behavior |
| automatic length | `duration: null` (2.5 models only) | the local duration head is independently documented by the model card (§2) |
| joint audio | `generate_audio` (default true) | local graphs generate joint audio; current export selection/mixing is described in the feature matrix |
| Extend | `video_uri` ≥ 73 frames; `duration` 2–20 s; `mode` `end` (default) or `start`; `context` ≤ 20 s with context + duration ≤ 505 frames; output keeps the input resolution (STALE as of 2026-11-20: the output is now 1920×1080, or 1080×1920 for portrait input, and other aspect ratios are center-cropped; per `docs.ltx.io/openapi.json`, `/v2/extend`) | this API entry supplies no local implementation evidence |
| Retake | `start_time` + `duration` (≥ 2 s, clamped to the video); `mode` `replace_audio`, `replace_video`, `replace_audio_and_video`; `resolution` `1920x1080` or `1080x1920` | upstream local `RetakePipeline` exists (§3); its own contract, not these API parameters, governs a future integration |

Both Extend and Retake named `ltx-2-3-pro` in that historical hosted fetch. This establishes
nothing about local 2.5 compatibility either way.

**Open-source i2v facts, exact.** Stage 1 injects the source image into the latent at **strength
0.7** ("room for natural motion"); Stage 2 re-injects it at **1.0** "to preserve detail". The i2v
prompt should "focus on motion, action, and audio, since the image supplies the visual context". CFG
**1** in both stages, "stay in the 1.0–1.5 range". Frames `1 + a multiple of 8`. The **Motion
Control IC-LoRA** (`ltx-2.3-22b-ic-lora-motion-track-control-ref0.5.safetensors`, sparse point
tracks drawn in `LTX Sparse Track Editor` → `LTXVDrawTracks` → `LTXAddVideoICLoRAGuide`, strength
1.0, 3–4 keypoints per track) is the vendor's answer to a move the prompt cannot state; its rule is
"prompt the subject and the look, not the movement".

**Historical app behavior, audited 2026-09-02; superseded by the September 8 artist-direction
work.** The following records the former composer and export assumptions, not rules to restore.

FOLLOWING, and now held by tests: the clip text is one flowing present-tense paragraph — the panel's
words (scene and subject), then its motion line (action), then the camera sentence — measured at
60–110 words and four to six sentences on the Held in the Light board, inside every length rule.
Every moving camera phrase in the board vocabulary says **when** the move starts and **how the frame
ends** (`tests/storyboard-board-types.test.mjs`); the panel writer is told to write the motion line
as a sequence of verbs that do something with a beginning and an end inside the hold, emotion as
physical cues, one light logic, an uncrowded frame, detail matched to scale
(`tests/brain-prompts.test.mjs`).

NOT FOLLOWING, deliberately: **audio is never described**, because the product's default discards
the joint audio at export. **A treatment that names its figure on a board with no cast** ("Zero")
keeps the name in the clip text, which would be sung if the audio were kept — the writers' room
(#128) owns that. The multi-shot rules are moot while a shot is one take.


---

## 8. Hard constraints and geometry

| constraint | source |
|---|---|
| `num_frames % 8 == 1` (1, 9, 17, …, 121) | 2.5 card |
| width and height divisible by **32** | 2.5 card |
| ~**20 s** continuous video with synchronized stereo audio | paper |
| **10 s takes are routine, not a stretch** — owner has shipped two; `MAX_SHOT_SECONDS` is 20, `ltx25TakeSeconds` does not clamp, and the shot control accepts 1-20. A doc or agent reaching for 5 s is repeating a 2.3 habit, not obeying a limit | this rig, 2026-08-17 |
| beyond ~20 s: "temporal drift, degraded synchronization, or reduced scene diversity" | paper |

Architecture: asymmetric dual-stream transformer, **14B video + 5B audio**, linked by bidirectional
cross-attention. Text conditioning via Gemma. Video 3D RoPE, audio 1D temporal RoPE.

### The vendor's resolution ladder

`ResolutionSelector` (`comfy_extras/nodes_resolution.py`) **rounds** both axes off one shared scale:

```python
scale  = sqrt(megapixels * 1024 * 1024 / (w_ratio * h_ratio))
width  = round(w_ratio * scale / multiple) * multiple
height = round(h_ratio * scale / multiple) * multiple
```

16:9 at multiple 32:

| MP | 16:9 | MP | 16:9 |
|---|---|---|---|
| 0.2 | 608×352 | 0.8 | 1216×672 |
| 0.3 | 736×416 | **0.9** | **1280×736** ← official default |
| 0.4 | 864×480 | 1.0 | 1376×768 |
| **0.5** | **960×544** | 1.2 | 1504×832 |
| 0.6 | 1056×608 | 1.5 | 1664×928 |
| 0.7 | 1152×640 | 2.0 | 1920×1088 |

`ltxClipDims` **rounds**, matching `ResolutionSelector`. At the `native` budget a 16:9 canvas
renders **960×544** — the ladder's own 0.5 MP entry and the number `LTX25_GRAPH_CONTRACT` declares.

**Updated 2026-08-25:** the 16:9 canvas is now **1920×1088** and the default budget is `upscaled-2x`
(2,088,960 px), so canvas and latent are identical and nothing resamples. Every `ASPECTS` entry is
its own latent at that budget: 1920×1088, 1088×1920, 1440×1440. The old 0.74% residual against a
1536×864 canvas is gone because that canvas is gone. 1920×1080 is not renderable — 1080/32 = 33.75.

**Changed 2026-08-18.** It used to FLOOR, rendering 960×512 (1.875) with a **5.2%** residual taken
off the TOP of the start frame — the band carrying the face. The floor existed as VRAM protection,
defended by one sample per arm. Queried across all 44 GPU-sampled clip renders, every arm saturates,
including the smallest latent on the ladder (768×416 peaked at 99.0%), so the ~6% pixel step between
960×512 and 960×544 was never the VRAM decision it was taken for. No render on this rig has ever
failed out of memory. The producer-selectable ladder collapsed to `native` in the same change, then reopened to **two
rungs** on 2026-08-24/25: `native` (960×544 for 16:9, the geometry qualified at n=7) and
`upscaled-2x` (1920×1088, the default, two-stage lane only — `ltxSingleStageBudgetRefusal` fails the
other combination closed at admission). Retired ids still PARSE so stored pins and historical
receipts keep reading. See
`lib/comfy/clip-dims.ts` for the full table and `LTX_OFFERED_RENDER_BUDGET_IDS` for the roster.

### VRAM on this rig — read the spread, never one sample

`telemetry_render_attempts.context_json.gpu`, written by `attachGpuPeak` at 61–127 samples per
render. Card total **32,607 MB**.

**This section is the RTX 5090 under `--lowvram`.** On the DGX Spark the same two peaks are the
whole unified pool read twice, helpers included, and a Spark row says so (`peakScope: "box-wide"`,
plus the Run's own `preSubmitMemAvailableMb` / `minMemAvailableMb`, since 2026-09-26; see
RIG_DGX_SPARK.md). And there, under `--gpu-only`, memory DOES grow with take length (MEASURED_REFERENCE,
the scope note under "VRAM ON THIS RIG IS WEIGHTS-DOMINATED").

> ## ⚠ THESE ROWS ARE NOT IN `data/cockpit.db` — read this before re-querying
>
> The ledger was RESET on 2026-08-18. The live database begins **2026-08-19**,
> holds **40 attempts**, and its highest recorded peak is **26,882 MB**. Every
> figure in the table below — the 32,598 MB samples, the n=24, the 99.1% — comes
> from the epoch BEFORE that reset, and is preserved at:
>
> `~/.local/share/zerobandwidth/reset-backups/cockpit-reset-2026-08-18T19-45-40-586Z/data/cockpit.db`
>
> Query the live database expecting these numbers and you will find neither the
> counts nor the peaks, and conclude either that the table is fabricated or that
> VRAM behaviour changed. Neither is true. Two other archive paths named in
> `CHARACTER_SHEET_STANDARD.md` (`evidence-archive/`, `data/backups/manual-…`) do
> **not** exist; the reset-backup path above is the only live one.
>
> **The finding below survives the reset and is the part that matters:** there is
> no cliff at the 32-px step, and peak VRAM tracks allocator and residency state
> rather than latent rows. Five takes measured on 2026-08-23 in the CURRENT epoch
> agree — 6.04s through 16.04s all sat in a 1,141 MB band, and the longest take
> peaked lower than two of the shortest.

| geometry / lane | recorded peaks |
|---|---|
| 960×512 i2v | 24,467 – **32,311** MB (75.0% – **99.1%**, n=24) |
| 960×544 i2v | 24,983 – **32,598** MB (76.6% – **100.0%**, n=7) |
| 768×416 i2v | 32,273 MB (**99.0%**, n=2) — the SMALLEST latent, and it saturates too |
| 640×800 i2v | 24,956 – 31,588 MB (76.5% – 96.9%) |
| **960×544 Ingredients** | **24,996 · 25,110 · 31,408 · 32,598 MB (76.7% – 100.0%)** |
| 768×448 Ingredients | 25,893 – 31,061 MB (79.4% – 95.3%) |

**RETRACTED: "Ingredients at 960×544 has NO headroom."** That rested on the single 32,598 MB sample.
Three later runs at the identical geometry and package measured 76.7%, 77.0% and 96.3%. The "safe"
768×448 bucket reached 95.3% — higher than two of the 960×544 runs. **There is no cliff at the 32-px
step**; peak VRAM here is dominated by allocator and residency state, not latent rows. The VRAM
argument for keeping the `trained-bucket` budget does not survive its own telemetry.

**Never hand-watch `nvidia-smi`.** Every wrong VRAM number in this repo came from that.

---

## 9. What this ComfyUI build can execute

Verified against live `/object_info`, 2026-08-17 (5090). **Spark re-check 2026-09-22 (1230
classes):** every node in the vendor's ten `example_workflows/2.5/` graphs answers EXCEPT the
Union Control annotators (`VideoDepthAnythingProcess`, `LoadVideoDepthAnythingModel`,
`DWPreprocessor`, `CannyEdgePreprocessor` — from `ComfyUI-VideoDepthAnything` and
`comfyui_controlnet_aux`, neither installed), `LTXVLoadEXRSequence` and `SphereLightNode`.
**Re-checked 2026-11-20 (1401 classes):** the Spark's pack (`220e1d4`) now holds 17 graphs, 12
top-level and 5 in `HDR_workflows/`. Every node they use answers except five Union Control
annotator classes (`VideoDepthAnythingProcess`, `VideoDepthAnythingOutput`,
`LoadVideoDepthAnythingModel`, `DWPreprocessor`, `CannyEdgePreprocessor`).
`LTXVLoadEXRSequence` is now registered. No graph uses `SphereLightNode` any more; it is still
absent.
Present and unused there: `LTXVDurationPredictor`, `LTXVAddGuide`, `LTXVAddGuideMulti`,
`LTXVExtendSampler`, `LTXVLoopingSampler`, `LTXVLinearOverlapLatentTransition`,
`LTXVMultiPromptProvider`, `LTXVSetAudioVideoMaskByTime`, `LTXVAudioVAEEncode`,
`TrimAudioDuration`, `LTXVSparseTrackEditor`, `LTXVDrawTracks`, `LTXVInpaintPreprocess`,
`LTXVDilateVideoMask`, `LTXVLaplacianPyramidBlend`, `LTXAddVideoICLoRAGuideAdvanced`,
`LTXVSetAudioRefTokens`, `LTXVImgToVideoConditionOnly`, `LTX2_NAG`, `MultimodalGuider`,
`LTXVNormalizingSampler`, `LTXVAudioOnlyModel`, `LTXVPromptEnhancer` (corrected 2026-11-20: no
class of that name is registered on the Spark; the enhancers are core `TextGenerateLTX2Prompt`
and the pack's `LTXVGemmaEnhancePrompt`). See §3b for which
capability each of those unlocks.

**Present and used:** `LTXVImgToVideoInplace` · `LTXVPreprocess` · `LTXVConditioning` ·
`LTXVConcatAVLatent` · `LTXVSeparateAVLatent` · `LTXVAudioVAEDecode` · `LTXVCropGuides` ·
`LTXAddVideoICLoRAGuide` · `LTXICLoRALoaderModelOnly` · `CFGGuider` · `ManualSigmas` ·
`SamplerCustomAdvanced` · `VAEDecodeTiled`. **Since 2026-09-26 also, in the R&D Lab's dev (guided)
packages only (`ltx25-lab-dev-{i2v,t2v}-two-stage`, built, no Run rendered):** `LTXVDualCFGGuider`
(stage 1, [3, 3], the negative live), `LTXVScheduler` (stage-1 sigmas, 20 steps, max_shift 2.05,
base_shift 0.95, stretch, terminal 0.1), `LoraLoaderModelOnly` (the distilled LoRA on the dev model,
stage 2) and core `LTXVSpatioTemporalGuidance` (`comfy_extras/nodes_lt.py:939`, stage-1 model,
blocks "28", scale 0 = an exact passthrough). The Python pipeline's `rescale_scale 0.7` has no core
node (only LTXVideo's `MultimodalGuider` + `GuiderParameters`, which would replace the vendor guider;
its `modality_scale` node default 0.0 applies -1x modality guidance, a trap).

**Present but unused in the 2026-08-17 inventory — node presence is not product integration:**

| node | what it unlocks |
|---|---|
| `LatentUpscaleModelLoader` | two-stage upsampling; now used by the current packages (§4) |
| `LTXVDualCFGGuider` | separate video/audio guidance; the only route to a live negative. Used since 2026-09-26 by the R&D Lab's dev (guided) packages (above) |
| `TextGenerateLTX2Prompt` | official local prompt expansion (§7) |
| `LTXVAddGuide` | multi-anchor conditioning — official blueprints use `frame_idx` **0 and −1** at strength 0.7, which settles the "must frame_idx be 0?" question |
| `LTXVDurationPredictor` | predicted clip length snapped to the 8k+1 grid; head is on disk |
| `LTXAddVideoICLoRAGuideAdvanced` · `LTXVInpaintPreprocess` · `LTXVDilateVideoMask` · `LTXVLaplacianPyramidBlend` | the official in/outpainting chain |
| `GetICLoRAParameters` | adapter-declared parameters |

**Native multishot: advertised upstream, no integrated Cockpit package.** The 2026-08-17 probe
found no specially named multishot node among 991 classes. That absence alone does not disprove
model support or an implementation using existing nodes. The official model card still advertises
multishot on 2026-09-08; this audit did not execute or qualify a local multishot workflow. A future
integration must identify its actual conditioning and output contract before exposing a control.
(Superseded 2026-09-21: native multishot WAS executed on the Spark, from the prompt alone with no
special node; MEASURED_REFERENCE §8bf, §8bh, §8bi, and the R&D finding
`multishot-holds-its-own-subject` in `lib/rnd/findings.ts`. One generation made a hard cut with a
change of shot size and held its own subject across it. It did not carry the keyframe's subject
through the cut, and it obeys the shot order but not the timing. No Cockpit package or control
exposes it.)
[Official model card](https://huggingface.co/Lightricks/LTX-2.5).

### Official in/outpainting parameters (open-source model)

Video, two-stage. CFG **1** both stages (usable 1.0–1.5); low-res **8 steps**, high-res **2 steps**.
Mask is black-and-white, **white = inpaint, black = keep**, matching the source's frame count *and*
aspect ratio. A **looser** mask beats a tight silhouette for object replacement; green edge artifacts
are a known failure. `LTXVLaplacianPyramidBlend`'s `mask_low_res_dilation` is "the most impactful
setting for seam quality".

**Gap (rewritten 2026-08-23):** this said `templates/ltx-inpaint.json` uses
`LTXAddVideoICLoRAGuideAdvanced` but has none of `LTXVInpaintPreprocess`,
`LTXVDilateVideoMask` or `LTXVLaplacianPyramidBlend`, and called the lane
"paused". **That template does not exist.** Inpaint was DELETED with the other
LTX effect graphs on 2026-08-18 — implementation, template and weights — so this
is not a finding for whoever un-pauses it; there is nothing to un-pause.

The vendor facts above are still worth keeping, and that is why this section
stays: whoever BUILDS an inpaint lane against LTX 2.5 needs all three nodes and
needs them in that order. Read it as a spec for new work, not as a diff against
something we have.

---

## 10. Measured on this rig — the control ladder

**Identity scores are uninterpretable without these.** Never quote one without its control.

| control | value |
|---|---|
| two different people, both frontal | **0.343** ← stranger floor |
| same prompt, different seed | **0.487** |
| a real person, front → side | 0.172 |
| a real person, front → back | undetectable (no face) |
| a good 10 s clip, within itself | 0.831 → **0.486** |

So **within-take decay is normal**, and any tail delta under ~0.1 is noise.

**An identity score is uninterpretable when the face is below `JUDGEABLE_FACE_PIXELS` = 82 px tall.**

**Changed 2026-08-25: the floor is PIXELS, not a fraction.** 0.15 was correct only at 960×544, where
it meant ~82 px. At 1920×1088 a face at 0.0932 of frame height is 101 px — the FRACTION fell while
the face grew, because the frame grew faster than the subject, so the fraction rule called the best
take this project has produced uninterpretable. The fraction survives only as the fallback for takes
recorded before a second geometry existed, which all rendered at 544 where the two agree. Do not
re-judge a stored measurement by a rule it was never measured under. Historically this read as
a sub-50 px face. A 0.115 that "looked like a stranger" was a 43 px face of the right person. Read
composition before believing an identity drop. This misread framing **six** times on one branch.

Ingredients on a 2.5 base, one shot, one seed, one variable at a time:

| arm | geometry | face height | `identity_anchor` |
|---|---|---|---|
| A — 1 panel (face only) | 768×448 | 0.407 | 0.673 |
| wardrobe — 4 panels | 768×448 | 0.097 | 0.115 |
| + close-up framing | 768×448 | 0.588 | 0.661 |
| **B — + framing** | **960×544** | 0.660 | **0.801** ⚠ not replayable — see below |
| full producer path (stranger keyframe) | 960×544 | 0.646 | 0.692 |
| **prompt channel connected** | **960×544** | 0.623 | **0.706** |

> **⚠ STOP QUOTING 0.801 AS THE LANE'S NUMBER (corrected 2026-08-17).** Run `4f9f2f95` predates
> panel receipting: its `input-artifact:prepared` carries **no `referenceSheet` block and no panels**,
> and its bound prompt is the raw shot prompt, not the two-part sheet prompt. By this repo's own
> Phase 3 standard it is **not replayable**, so it cannot be the headline. The honest figure for the
> 960×544 sheet lane is the **median of all five runs: 0.6993** (0.3862 · 0.6915 · 0.6993 · 0.7059 ·
> 0.8005). Quote the median; cite 0.801 only as the top of an observed range.

**The production recipe:** sheet = identity close-up + turnarounds; prompt = state the framing
explicitly. Panels supply costume and silhouette; the prompt decides the shot. Neither alone is
sufficient.

**Connecting the two-part prompt moved identity by +0.014 — noise.** What it bought was *attribute
fidelity*: the gold hoops and the eyelet weave named in the description appear in the connected run
and are absent from the disconnected one at matched frames.

**The sheet beats a competing face, but not before frame 0.** With a stranger in the start frame:
`anchorFirst` 0.089 → `anchorLast` 0.692, `identity_self` 0.155. The sheet wins by the end; the wrong
face costs the opening second. **Rule: a sheet-conditioned shot's keyframe must contain no competing
face** — until the start frame is dropped entirely, which is what the official Ingredients blueprint
does (`LTXVImgToVideoInplace [strength 1, bypass true]`).

**Identity across an i2v take is GEOMETRY, not the sampler.** `LTXVImgToVideoInplace` center-crops
the start frame to the latent's aspect inside the node. A 768×960 portrait into the 16:9 latent
loses **54.7%** of its height, starting at the upper lip (57.3% before the 2026-08-18 move from a
floored 960×512 to the vendor's rounded 960×544 — the refusal message recomputes this figure from
the live geometry, so do not hard-code it): the same source scores **0.9963** at a matching
aspect and **0.4581** cropped. The lane now refuses off-aspect start frames at admission.

---

## 11. Still open — measure, do not reason

- ~~**Two-stage vs our single stage** (§4). Quality, VRAM, wall clock.~~ **ANSWERED 2026-08-25 and
  two-stage won** — see §4 for the numbers. It is now the default clip package.
- **Can the reference sheet carry the ENVIRONMENT, or only identity?** Two attempts, both unanswered —
  neither reached a framing where a room was visible. Note that since `8e40eab` the location
  *description* reaches the prompt, so a positive result no longer distinguishes panel from text; that
  needs a third arm (text on, panel off).
- **Wardrobe: description-on / panels-off.** Never run. If wardrobe arrives from the prompt alone, the
  `castDescriptors` turnaround machinery is removable.
- **`ltxKeyframeStrength` 0.95 vs 0.7.** Every measured delta sits inside the noise band.
- **Character LoRA training** — feasible on this rig per §6, but dataset size, rank and duration are
  undocumented in the pages fetched. Fetch the Dataset Preparation and Configuration Reference docs
  first.
- **`trained-bucket` (768×448) render budget** — not required for quality (§10) and not required for
  VRAM (§8). Retire it or relabel it; do not keep it on the 2.3 card's authority.

---

## 12. How to re-verify anything here

```bash
curl -s localhost:8188/object_info/<NodeName> | python3 -m json.tool   # what this build can execute
ls ~/ComfyUI/models/*/                                                  # what weights we hold
# Official blueprints ship INSIDE the ComfyUI venv, so resolve them with THAT
# interpreter — the system python3 cannot import the package.
BP="$(~/ComfyUI/venv/bin/python -c 'import comfyui_workflow_templates_json as m,os;print(os.path.dirname(m.__file__))')"
ls "$BP/templates/" | grep ltx2_5

# NEVER hand-convert a blueprint. The repo owns that step, and its header
# documents six traps that each yield a wrong-but-VALID graph:
node scripts/convert-visual-to-api.mjs "$BP/templates/video_ltx2_5_i2v.json" --out /tmp/api.json
node scripts/flatten-comfy-subgraphs.mjs "$BP/templates/video_ltx2_5_i2v.json"   # independent check
```

Telemetry, never hand-rolled measurement: `telemetry_clip_metrics` (identity_self, identity_anchor),
`telemetry_render_attempts.context_json.gpu` (VRAM peak), `generation_receipt_events` (the full
semantic set including `compositionProfile`), all in `data/cockpit.db`.

Authoritative alongside: `docs/LTX25_OVERHAUL_PLAN.md`, `docs/FEATURE_MATRIX.md`,
`docs/CHARACTER_MAKEOVER_PLAN.md`, `docs/SESSION_HANDOFF.md`.

---

## 13. The overloaded shot prompt — measured on a real sequence, 2026-08-18

A three-shot sequence (same character, two locations, **10 s takes**) was rendered to find what breaks
at production scale rather than in a single arm. The mechanics held: **241 frames / 10.04 s, first
attempt, all three**, 141–243 s each, VRAM 78–88%. Ten-second takes are not a stretch on this rig.

What broke was the prompt contract.

| shot | prompt | `identity_anchor` | face height |
|---|---|---|---|
| hall wide | "the empty rehearsal hall … **no people**" | **0.512** | 0.288 |
| hall close | "**her** head and shoulders filling the frame" | **0.218** | 1.022 |
| roof dusk | "an empty rooftop at dusk … **no people**" | −0.011 | 0.044 (22 px — uninterpretable) |

**0.218 is BELOW the 0.343 stranger floor, with `identity_self` 0.650** — a take that settled on the
wrong person and held it confidently for ten seconds. Visually confirmed: the clip is the same
stranger the plain keyframe produces, not the cast character.

### The defect (FIXED 2026-08-18, widened 2026-08-25): one prompt field, two opposite requirements

**There are now TWO fields.** `Shot.prompt` is the KEYFRAME text and `Shot.motionPrompt` is the CLIP
text, and since 2026-08-25 the panel shows both boxes structurally for any Shot carrying CAST as well
as on a sheet lane (`ltxShotUsesSeparatedPrompts`). What follows describes the single-field state and
why it could not work; it is kept because the measurements are the reason the split exists.

On a sheet-conditioned Shot the prompt was used twice:

- the **clip** wants the character described — "she turns toward the camera";
- the **keyframe** must contain NO competing face, because the plain keyframe Recipe binds
  `rawPrompt` verbatim and declares no character.

So a prompt good for the clip renders a stranger for the keyframe, and the sheet then spends the whole
take overpowering a full-frame face. At **5 s** it recovers by the end (0.089 → 0.692). At **10 s it
never does** — the longer take gives the wrong face more time to entrench, not less.

This is the same "keyframe must contain no competing face" rule already recorded — but the rule was
written as producer discipline, and **nothing in the product enforced or even mentioned it.** A
sequence built by someone who had just written that rule down still violated it.

**Mitigated:** the Shot panel now warns when a sheet-pinned Shot has no keyframe yet and its prompt
describes a person (`promptDescribesPerson`, negation-aware so "no people" and "without any performer"
correctly do NOT fire). **The real fix is structural** — a sheet lane should derive its keyframe prompt
from the frozen location descriptor rather than reusing the clip prompt — and that belongs with
Canvas v2, because it changes what the keyframe Recipe binds.

## 14. The vendor and the runtime, audited 2026-09-03

Checked against the rig, not the model card. Files by size and hub commit through the Hugging
Face API; nodes through `/object_info`; node packs by commit.

| what | vendor | here | verdict |
|---|---|---|---|
| distilled int8 transformer | hub commit `dd53cc2c`, 2026-08-11, 21,504,034,224 bytes | same bytes | current |
| Gemma 4 12B text encoder (int8) | hub commit `1b92891c`, **2026-08-17** ("Update Gemma 4 12B text encoders"; README: "holds complex prompts together"), 15,372,969,374 bytes | 2026-08-14 download, 15,372,971,786 bytes | **older file**; stage and A/B at a fixed seed (`ComfyUI/update-runtime.sh --stage-text-encoder`) |
| NVFP4 distilled transformer | keyframes restored 2026-08-16 | not held | irrelevant: the NVFP4 floor is deleted and stays deleted |
| README | 2026-09-01: native multishot, diffusion-fidelity rendering, the encoder note, "the large majority of LoRAs and IC-LoRAs trained on LTX-2.3 run on LTX-2.5 without changes" | — | multishot: still **no node in this build** (§9 stands until re-checked after the runtime update) |
| 2.5 IC-LoRA repos | only `LTX-2.5-22b-IC-LoRA-Pixel-Spatial-Upscaler` | — | there is **no 2.5 Ingredients adapter**; the 2.3 adapter on the sheet lane is the vendor-sanctioned exception (§5). STALE as of 2026-11-20: Hugging Face lists 13 `Lightricks/LTX-2.5-22b-IC-LoRA-*` repos, Ingredients among them (created 2026-09-10). The Spark holds `ltx-2.5-22b-ic-lora-ingredients-0.9.safetensors`, which both Ingredients templates bind (§5) |
| MSR adapter `LTX-2.5-Licon-MSR-V1` (LiconStudio) | hub commit `013109bb`, 2026-08-14, 1,308,840,536 bytes; card labels references by image number | on disk in this dated inventory, byte-locked in `download-models.sh` (full profile) | corrected 2026-09-08: both MSR packages are built, with two subject slots; the adapter/node design distinguishes four subjects from one background (§5c) |
| MSR node pack `ComfyUI-LTX2.5-MSR` | main @ `98941179`, 2026-08-15 (two commits) | byte-identical, as a plain folder | current; becomes a pinned checkout on `--apply` |
| ComfyUI | v0.34.0, 2026-08-26; notes carry nothing LTX-specific; roots move: frontend 1.49.6, templates 0.11.48, docs 0.5.10, comfy-aimdo 0.4.15, av≥17 | v0.33.1 | candidate |
| ComfyUI-LTXVideo | master @ `15d09abb`, 2026-08-20: `embeddings_connector.py` +25/−2, every 2.5 blueprint re-exported, a new A2V blueprint | 2026-08-11 | candidate; the connector is code we load, so one fixed-seed clip decides |

**PROMOTED 2026-09-03.** ComfyUI v0.34.0, ComfyUI-LTXVideo @ `15d09abb` (2026-08-20), the MSR pack as a
pinned checkout, KJNodes pinned, the four Python roots moved and the cu130 hashed lock re-resolved with
uv 0.11.26; the venv installed from that lock and every locked version verified. Qualified on one
watched 10 s clip (ledger attempt `d9871ecd`): 260 s from prompt to clip, VRAM peak 22,702 MB, host
peak 28.4 GB, against 257-277 s and 25.2-27.7 GB on v0.33.1 (n=1; the VRAM drop is a note, not a
claim). The text encoder is still the 2026-08-14 file: its A/B is next.

**The update path** is `ComfyUI/candidate-runtime.env` + `ComfyUI/update-runtime.sh`: plan, snapshot,
apply (refuses while :8188 answers; never starts or stops the server), verify (cu130 and the
comfy-kitchen CUDA backend), then a real render, then `--promote`. `setup.sh` keeps refusing drift
against `validated-runtime.env`, which is the point: nothing is qualified by a script's word.

**SPARK PROMOTED 2026-11-11 (the 5090 keeps its own pins above).** This is the
Spark runtime only (`scripts/spark/bootstrap-comfy.sh` and the aarch64 lock):
- ComfyUI v0.45.0 (`989d93d0`);
- ComfyUI-LTXVideo `220e1d45` (2026-10-20);
- KJNodes `ab72eda7`;
- the MSR pack `03061c18` (adds the AVref nodes);
- torch 2.11.0+cu130 unchanged.

It was rehearsed beside the live install, then switched with rollback ready (the
v0.34.0 root is kept at `~/work/zb-studio/ComfyUI-v0.34.0-20261111`).

**Determinism control first.** v0.34.0 rendered its own keyframe twice (once
after a restart, from cold) and its own clip twice, pixel-identical both times.

**Then the comparison.** Same instruction, seed 20261111, same keyframe bytes into
the clip, read from the receipts:
- **Keyframe** (`flux2-klein-base`, 1920×1088): PSNR 40.2 dB, mean absolute
  difference 0.99 of 255. 201 s, against 206–241 s.
- **Clip** (`ltx25-i2v-two-stage`, 8 s): identical stream properties (H.264 High
  yuv420p, 24 fps, 193 frames, BT.709, AAC 48 kHz stereo). PSNR 47.8 dB at the
  first frame, falling to 29.9 dB at the last as the trajectory drifts. 472 s,
  against 522 s. Sampled peak about 49.8 GB, against 49.7–50.5 GB.

Opened side by side: the same take, the same subject, framing and move. The
difference maps are edge outlines only. The new `CreateVideo` inputs default to
the old encoding.

**Lab instrumentation.** cockpit-taps, the four attention packs and Prism
capture pinned v0.34.0 source bytes and refused on v0.45.0. They were re-ported
on 2026-11-11 after a function-level audit of every hooked source (cockpit-taps
`d51515ad`; attention v1-v4 `0efc64d3`, `d3a9efaf`, `a6fbff68`, `e803161b`, used
by the `-comfy-v045` attention revisions; docs/FEATURE_MATRIX.md) and take
effect only when promoted. The Prism preview table is byte-identical at v0.45.0
and was re-pinned.
