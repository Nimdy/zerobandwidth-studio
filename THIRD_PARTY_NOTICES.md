# Third-party notices

This notice package accompanies the source of ZeroBandwidth Studio, including the entire current Forensics Lab. Its provenance records start from the migration of that source out of the owner's earlier private engineering repository, commit `8c695956de66da5b01e207bbff101bf98ea735ee`, tree `d4cfe8126b36510bb4d840f701cd3ebf4a177f51`.

ZeroBandwidth Studio's original code, including the entire Forensics Lab, is open source under AGPL-3.0-only (owner decision, 2026-11-16; [LICENSE](LICENSE), copyright notice in [NOTICE](NOTICE), explained in [LICENSING.md](LICENSING.md)). That licence covers only the code its copyright holder can license; everything this document lists keeps its own terms. The Forensics Lab has no separate terms.

Third-party source retains its own licenses, copyright, attribution and obligations. This document does not relicense third-party material, alter earlier grants, or grant model-weight, training-data or unrelated-media rights. Complete upstream license texts are retained in [third-party-licenses](third-party-licenses/). Exact primary revisions and Git blob identities are recorded in [UPSTREAM_LICENSE_SOURCES.json](third-party-licenses/UPSTREAM_LICENSE_SOURCES.json). Existing component-local notices remain in place.

## ComfyUI and KJNodes — GPLv3

Upstream ComfyUI: [Comfy-Org/ComfyUI, revision 12d5279438bfefc058a269eae805ceab6047777f](https://github.com/Comfy-Org/ComfyUI/tree/12d5279438bfefc058a269eae805ceab6047777f). Retained terms: [ComfyUI-GPL-3.0.txt](third-party-licenses/ComfyUI-GPL-3.0.txt).

- `lib/adapters/lora-keymap.ts` is a modified TypeScript port of the ComfyUI key mapping and LoRA-loading behavior identified in its source header, which opens with a GPL-3.0 licence and modification notice. It is not an unchanged upstream file.
- `lib/lab/viz/ltxav-latent-rgb.ts` contains the LTXAV preview factors and bias copied from ComfyUI `comfy/latent_formats.py`; its header opens with a GPL-3.0 licence and modification notice and retains the exact source revision and source-file SHA-256.
- `comfy-nodes/cockpit-taps/` and `comfy-nodes/cockpit-attention-v1/` through `cockpit-attention-v4/` contain Cockpit-specific observation, bridge, conditioning and provenance code using ComfyUI interfaces. Preserve their source-level upstream references and hash bindings. The tap callback documents modeling on [KJNodes revision 3f20054214fec9f9234fd3841ae6f1e4287948f6](https://github.com/kijai/ComfyUI-KJNodes/tree/3f20054214fec9f9234fd3841ae6f1e4287948f6), whose GPLv3 text is identical to the retained GPL text.

- ComfyUI-linked harnesses: eleven scripts and Python test cases import ComfyUI modules (`comfy.*`, `nodes`, `folder_paths`) to exercise the node packs inside ComfyUI, and six more run only inside those harnesses: `scripts/lab-prism-derive-reference.py`, `scripts/prism-attention-{cpu,bridge-cpu,conditioning-cpu,v2-cpu,v3-cpu,v4-cpu,sidecar-cpu}-proof.py` and `tests/python/prism_attention_{conditioning,v2_factory,v3,v4,v1,bridge_v1,clip_scheduling,sidecar,install}_cases.py`. They are distributed under GPL-3.0 with the node packs.

These files remain under GPL-3.0. The application's original code is AGPL-3.0-only, and section 13 of each licence permits combining the two; each part keeps its own terms. No new restriction on previously granted rights is imposed.

## ComfyOrg workflow templates — MIT

Copyright (c) 2023-present ComfyOrg. Full copyright and permission text: [ComfyOrg-workflow-templates-MIT.txt](third-party-licenses/ComfyOrg-workflow-templates-MIT.txt).

Retain this notice with the adapted Flux klein, Qwen and Z-Image workflow families, the LTX-2.5 two-stage family cross-checked against ComfyOrg's template, and their provenance-bearing package owners:

- `templates/flux2-klein-*.json` and `templates/flux2-klein-base-*.json`: recorded upstream revisions `8f6709b8f6ef808b0eccc47eff28ada4a58adbbe` and `04f33569dad7a1d277429bda9f35209dfa4d91cf`.
- `templates/qwen-image-edit-2511-official-full*.json` and `templates/qwen-image-edit-2511-project-keyframe*.json`: recorded upstream revision `a861fcde234d5cda3095087c509858fb001a6093`.
- `templates/z-image-base.json`: recorded upstream revision `d11b69157009227ad2a7d3a927a1eb68a3d5f281`.
- `templates/z-image-turbo.json`: an API export of `templates/image_z_image_turbo.json`. Its node ids are that template's subgraph 57 flattened, and its prompt, model files and sampler values are the template's; only the seed differs, because the template's seed widget is randomized. The export revision was not recorded. Until 2026-11-23 the workflow catalog labelled this file "ZeroBandwidth repository artifact"; it is ComfyOrg's workflow, adapted.
- `templates/ltx25-i2v-two-stage.json` and the 42 templates forked from it, directly or through another fork: its two-stage topology was cross-checked against `templates/video_ltx2_5_i2v.json` (added upstream in `1956e1c1787471b5b835e6dfee8a3c4d84130241`, 2026-08-11) converted by `scripts/convert-visual-to-api.mjs`, as its catalog entry records. These 43 files are every `templates/ltx25-i2v-two-stage*.json`, `ltx25-i2v-bridge*.json`, `ltx25-i2v-speed*.json` and `ltx25-a2v*.json`, `ltx25-msr-two-stage.json`, and every `templates/ltx25-lab-*.json` except `ltx25-lab-pixel-upscaler-x2.json`, `ltx25-lab-extend.json` and `ltx25-lab-retake.json`. The ComfyOrg MIT notice is retained for that connection. These graphs descend first from Lightricks' example workflows; see the next section. The bridge's literals follow a reference copy named `video_ltx2_5_flf2v_fast_dev.json` (`lib/comfy/ltx25-i2v-bridge-package.ts`) whose origin was not recorded; no file of that name appears in ComfyOrg/workflow_templates history, whose nearest template is `video_ltx2_5_flf2v.json`.

The final owner directive of 2026-10-24 explicitly approves the following exact current files for private development and identifies a strong provenance connection of the community workflow to ComfyOrg/workflow_templates. The ComfyOrg MIT notice is retained for that connection:

| File | SHA-256 |
| --- | --- |
| `docs/community-workflows/LTX-2-5-dev-model/video_ltx2_5_i2v_dev.json` | `01f968067442dd1587b166daa9621be249c723ba262271c8e5b89d5ed7651415` |
| `templates/ltx25-lab-dev-i2v-two-stage.json` | `0fa1849a45b4b7ba9e584dc5fac4c9e5eaf239a35b00e870a00a886b3377c242` |
| `templates/ltx25-lab-dev-t2v-two-stage.json` | `4adb05786b989303ce8f4bfe2d8cc3f8a0b180667dc8ee35bdaab7a35bce6918` |

The two `templates/` files are Cockpit-modified derivatives: the source package documents the altered loaders, scheduling, guidance and refinement wiring. They are not presented as unchanged upstream files. The owner's provenance connection is recorded as such; this notice does not invent an exact upstream revision or byte-identity match for the community JSON. Earlier source comments and review records remain historical evidence, rather than a prohibition on this explicitly authorized private inclusion.

Workflow permission does not grant rights to weights, encoders, adapters, training data or outputs.

## Lightricks LTX workflows — LTX-2 Community License Agreement

Retained complete agreement, dated January 5, 2026: [LTX-2-Community-License.txt](third-party-licenses/LTX-2-Community-License.txt).

Pinned upstream: [Lightricks/ComfyUI-LTXVideo revision b9446f5972d33ebeda7d970eb89b80b687db7626](https://github.com/Lightricks/ComfyUI-LTXVideo/tree/b9446f5972d33ebeda7d970eb89b80b687db7626). The same license text is recorded at runtime-source revision `15d09abb5a187a8dcaea2fc31fe51ee96e6c9d0d`.

- `templates/ltx25-ic-lora-*.json` adapts the official `LTX-2.5_V2V_ICLoRA_Single_Stage_Distilled.json` workflow. Cockpit modifications include its pinned runtime loaders, effect-specific model bindings, source-clip dimensions/audio and output encoding variants.
- `templates/ltx25-ingredients-reference-only.json` adapts `LTX-2.5_ICLoRA_Ingredients_Single_Stage_Distilled.json`; its retained provenance document records the origin and modifications. Its retired package/history is preserved.
- `templates/ltx25-lab-pixel-upscaler-x2.json` is a fork of `templates/ltx25-ic-lora-pixel-upscaler-x2-crf12.json` and carries the same lineage.
- `templates/ltx25-i2v.json` adapts `example_workflows/2.5/LTX-2.5_T2V_I2V_Single_Stage_Distilled.json`. `scripts/convert-visual-to-api.mjs` flattened its subgraphs, constant-folded its prompt-enhancer switch lattice, eliminated dead code from `SaveVideo` and substituted the installed int8 weights for its bf16 defaults (`lib/comfy/ltx25-i2v-package.ts`). The revision it was converted from was not recorded. Until 2026-11-23 the workflow catalog labelled this file "ZeroBandwidth repository artifact".
- 47 more templates are forks of `templates/ltx25-i2v.json`, directly or through another fork, and carry its lineage: every `templates/ltx25-i2v-*.json`, `ltx25-a2v*.json` and `ltx25-msr-*.json`, `ltx25-ingredients.json`, and every `templates/ltx25-lab-*.json` except `ltx25-lab-pixel-upscaler-x2.json`, `ltx25-lab-extend.json` and `ltx25-lab-retake.json`. Each one's catalog entry (`lib/comfy/workflow-catalog-manifest.ts`, shown in the workflow browser) names its parent and what it changed. `templates/ltx25-a2v.json` also follows `LTX-2.5_A2V_Two_Stage_Distilled.json` node for node.
- In all, 64 of the 66 `templates/ltx25-*.json` files descend from Lightricks' example workflows. `templates/ltx25-lab-extend.json` and `ltx25-lab-retake.json` were built in this repository from installed nodes; their catalog entries name the Lightricks/LTX-2 methods they follow (see the Apache-2.0 section below).
- **Distribution boundary (2026-12-06).** These templates are separate files under this agreement. The application reads every one of them from `templates/` at run time and hands it to ComfyUI as data; none is compiled into an application bundle (`tests/ltx-licence-boundary.test.mjs`). Until 2026-12-06 the eight `templates/ltx25-lab-prism-attention-t2v-adapter-v*.json` files were imported as JSON modules into the server bundle; they are now read from disk like the rest (`lib/comfy/ltx25-lab-attention-template-file.ts`). Until the same date `lib/lab/lab-retake.ts` carried a line-for-line port of the latent-grid search in ComfyUI-LTXVideo's `LTXVSetAudioVideoMaskByTime` (`latents.py` at revision `220e1d45aa0469f518e982102fca4dca92a61862`, whose LICENSE is this agreement, Git blob `b0d79e2e318e8931fbdad112136372ec28603d2d`). That port was replaced by this repository's own closed-form arithmetic for the node's documented behaviour, so no ComfyUI-LTXVideo source remains in application code. The node itself runs unmodified in the user's own ComfyUI.
- Eight test fixtures restate graphs of these LTX-licensed templates and carry their lineage: `tests/fixtures/prism-attention-v3-compiled.json`, `prism-attention-v4-compiled.json`, `prism-attention-runtime-v3.json`, `prism-attention-runtime-v4.json`, `tests/fixtures/lab-attention-view/bench-8f690971.json`, `tests/capability-selected-adapter-fixture.mjs`, `tests/fixtures/prism-exact-receipts.mjs` and `tests/film-arrival.test.mjs`.
- Other LTX package owners retain their own recorded source references, modification descriptions and history; this notice does not substitute an invented common upstream revision for them.

Preserve applicable Lightricks attribution, modification notices and the full agreement, including its revenue, use, downstream-notice and distribution conditions. Private hosting does not erase these terms. This is neither a model-redistribution authorization nor a new commercial license.

The retained Solricks README documents private own-setup experimentation for its described T2V/I2V workflow. Preserve that author's wording with any included corresponding source; do not turn that invitation into a general public redistribution license.

## LTX-2.5 models — LTX-2.x Community License Agreement

The LTX-2.5 models are not released under the January agreement above. Lightricks releases them under the LTX-2.x Community License Agreement (license date August 11, 2026, as amended November 11, 2026); the README of Lightricks/LTX-2 at revision `daa6b16fc7f0f1628f2c9e36a303e3312b333cc6` lists LTX-2.5 under it. Retained complete agreement: [LTX-2.x-Community-License.txt](third-party-licenses/LTX-2.x-Community-License.txt), Git blob `3f685b621ae5f96ff59e06df9d375400a96459df` at that revision.

This repository contains no model weights. The install downloads them from Hugging Face, where the Lightricks repositories are gated behind their agreements, and the agreement binds whoever downloads, runs or redistributes the models or their Derivatives. Read it in full. Among its conditions: Entities with annual revenues of at least $10,000,000 need a paid licence from Lightricks (section 2.1); distribution must carry the Attachment A use restrictions as enforceable terms, a copy of the agreement and change notices (sections 3 and 4); and disclosure, watermarking, content-provenance and latent-disclosure features must be kept, including in any software through which LTX-2.x is run (section 6). Whether files under `templates/` are also Complementary Materials of LTX-2.x, alongside the ComfyUI-LTXVideo agreement above, has not been settled.

## Lightricks LTX-2 pipeline values — Apache-2.0

`lib/comfy/ltx25-lab-packages.ts` (`LTX25_LAB_STAGE2_LADDERS`) copies three sigma lists, `STAGE_2_DISTILLED_SIGMA_VALUES`, `DISTILLED_SIGMA_VALUES` (opened at 0.725) and `TDP_DISTILLED_SIGMAS`, from `packages/ltx-pipelines/src/ltx_pipelines/utils/constants.py` in [Lightricks/LTX-2](https://github.com/Lightricks/LTX-2). They were read at revision `a95ab856bf29407b6b066ede0abe1846050db56c` (committed 2026-08-26), when that repository's LICENSE named the LTX Community License Agreements instead of an open-source licence. The file is byte-identical (Git blob `da6361730b61f89273eedcb941d909d7e34eda08`) at `c1b4675863c07c59c92e502446cccdaedbe5889c` (2026-11-03), where the repository's code became Apache-2.0, and at `daa6b16fc7f0f1628f2c9e36a303e3312b333cc6`. Retained terms: [Lightricks-LTX-2-Apache-2.0.txt](third-party-licenses/Lightricks-LTX-2-Apache-2.0.txt), from `daa6b16f`. That revision has no NOTICE file at the repository root or in `packages/ltx-pipelines`.

`templates/ltx25-lab-retake.json` and `ltx25-lab-extend.json` follow `ltx_pipelines/retake.py` and the long-video carry in `ltx_pipelines/chunks/operators.py` at `daa6b16f`, as their catalog entries record, and each carries `DISTILLED_SIGMA_VALUES` from the same `constants.py`, token for token, in its `ManualSigmas` node (`lib/comfy/ltx25-lab-retake-package.ts`). The LTX-2 code licence does not cover the models it runs; see the previous section.

ComfyUI-LTXVideo is not part of this Apache-2.0 grant. The LTX-2.x agreement defines its "Apache Code" as code in `github.com/lightricks/ltx-2` that Lightricks identifies as Apache-licensed (section 1.12), and ComfyUI-LTXVideo's own LICENSE, unchanged from `b9446f59` to `master` as read on 2026-12-06, is the LTX-2 Community License Agreement above.

## Black Forest Labs FLUX reference code — Apache-2.0

`lib/projects/character-source-spec.ts` (`KONTEXT_BUCKETS`) restates the 17 FLUX.1 Kontext training resolutions that Black Forest Labs publishes as `PREFERED_KONTEXT_RESOLUTIONS` in `src/flux/util.py` of [black-forest-labs/flux, revision 802fb4713906133fcbd0d8dc5351620ca4773036](https://github.com/black-forest-labs/flux/tree/802fb4713906133fcbd0d8dc5351620ca4773036), whose code is licensed under the Apache License 2.0. Copyright Black Forest Labs. The retained Apache License 2.0 text is [gsplat-Apache-2.0.txt](third-party-licenses/gsplat-Apache-2.0.txt). ComfyUI's `comfy_extras/nodes_flux.py` carries the same pairs; until 2026-12-06 this file was recorded as a copy of that GPL-3.0 file, and the values are unchanged. The FLUX model weights are not covered by this notice; see [MODEL-LICENSES.md](MODEL-LICENSES.md).

## Spark (World Labs) — MIT

Copyright © 2025 WORLD LABS TECHNOLOGIES, INC. Full terms: [docs/licenses/spark-MIT.txt](docs/licenses/spark-MIT.txt), byte-identical to the LICENSE of [sparkjsdev/spark v2.3.1](https://github.com/sparkjsdev/spark/tree/2e9c2e74a486b1ba3a31025a22b231b8e4fccde3) (Git blob `ee2b4276c116e9df0127555c812dd11b29f0bb30`); a convenience copy is at [Spark-MIT.txt](third-party-licenses/Spark-MIT.txt).

`lib/forensics/research-browser-ply.ts` adapts Spark 2.3.1's shared-exponent spherical-harmonics encoding: `encodeResearchShCoefficient` keeps its layout but picks the ceiling exponent where Spark's encoders pick the floor (`docs/FORENSICS_BROWSER_WORKSPACE.md`). The `@sparkjsdev/spark` package itself is an npm dependency installed from the registry, not copied into this source.

## create-next-app default icon — MIT

Copyright (c) 2024 Vercel, Inc. Full terms: [Nextjs-MIT.txt](third-party-licenses/Nextjs-MIT.txt), the `license.md` of [vercel/next.js v15.0.0](https://github.com/vercel/next.js/tree/51bfe3c1863b191f4b039bc230e8ed5c57b0baf3).

`app/favicon.ico` (Git blob `718d6fea4835ec2d246af9800eddb7ffb276240c`, 25,931 bytes) is byte-identical to the default favicon that create-next-app's `app` templates scaffold into a new project in that release. It is Vercel's asset, not ZeroBandwidth branding, and it stays in the development tree only: public source releases exclude it.

## TAehv decoder adaptation — MIT

Copyright (c) 2025 Ollin Boer Bohan. Full terms: [TAehv-MIT.txt](third-party-licenses/TAehv-MIT.txt).

`lib/qa/vendor/taeltx2_3.py` is a decoder-only adaptation of [madebyollin/taehv revision 011dfc2112197741c540e0bdd5b7b67bcc930771](https://github.com/madebyollin/taehv/tree/011dfc2112197741c540e0bdd5b7b67bcc930771). The original `taehv.py` SHA-256 is `99545f093b36c16297ad182ce18a5dce2ebc98bb611f5e8dfa2dce431ba39ce2`. The adjacent original MIT notice at `lib/qa/vendor/taehv-LICENSE.txt` remains required and unchanged. The adaptation removes the encoder, checkpoint loader, CLI, network code and arbitrary architecture/device selection.

## ai-toolkit bucket arithmetic adaptation — MIT

Copyright (c) 2024 Ostris LLC. Full terms: [ai-toolkit-MIT.txt](third-party-licenses/ai-toolkit-MIT.txt).

`lib/qa/training_set_audit.py` adapts the bucket-selection arithmetic from [ostris/ai-toolkit revision ecee894ed2b1f3716d9d7326693061ec1a3105bb](https://github.com/ostris/ai-toolkit/tree/ecee894ed2b1f3716d9d7326693061ec1a3105bb). The recorded upstream bucket script SHA-256 is `0c690491050606fd0c3692f8b1bdb3cf20aba2f53de747358afdb656c185372f`. The Cockpit audit wrapper and its source-byte/provenance reporting are modifications, not the upstream trainer itself.

## gsplat diagnostic CUDA derivatives — Apache-2.0

Full terms: [gsplat-Apache-2.0.txt](third-party-licenses/gsplat-Apache-2.0.txt). Upstream: [nerfstudio-project/gsplat revision 512d366b67073d77ca099ede742683c165dfc23b](https://github.com/nerfstudio-project/gsplat/tree/512d366b67073d77ca099ede742683c165dfc23b).

The following files retain upstream Apache notices and identify their diagnostic modifications to accumulation/provenance behavior:

- `forensics-server/spatial_d1b_native.cu`
- `forensics-server/spatial_d1c_native.cu`
- `forensics-server/capacity/science/capacity_native.cu`

The source headers retain these attributions:

> Copyright 2025 the Regents of the University of California, Nerfstudio Team and contributors. All rights reserved.
>
> Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.

The source comments identify the original source SHA-256 `00c7ef050aed6f79b6c6938b9a537da2ba23a74893dab6e95eee12c0ab2a120e` and changed diagnostic implementation. These experimental sources remain accurately labeled; their preservation does not qualify F5 or activate them in production.

## C2PA reference fixture — MIT selection

The existing `tests/fixtures/forensics/c2pa/LICENSE-MIT`, README and manifest remain beside the fixture. A complete convenience copy is retained as [C2PA-MIT.txt](third-party-licenses/C2PA-MIT.txt).

Copyright 2020 Adobe. All rights reserved. Upstream: [contentauth/c2pa-rs revision b979441f403653af036ff37e811487a80a050460](https://github.com/contentauth/c2pa-rs/tree/b979441f403653af036ff37e811487a80a050460). The fixture manifest records selection of MIT from upstream's MIT OR Apache-2.0 terms. This records the existing selection; it does not relicense unrelated SDK components.

## age and Sigsum trust data (Riemann Lab encryption provider) — BSD

The Riemann Lab's age provider verifies the age release it downloads against Sigsum transparency-log proofs. Three upstream files are kept unchanged as verification data, and `scripts/riemann/providers/acquire-age.sh` embeds two of them in heredocs, byte for byte; no age or Sigsum program code is copied.

- `tests/fixtures/riemann/sigsum/sigsum-generic-2025-1.builtin-policy` (and the policy heredoc in `acquire-age.sh`): [sigsum/sigsum-go v0.13.1, revision c537b12e18bdc787b5ed300eea630f3cb4e988bf](https://github.com/sigsum/sigsum-go/tree/c537b12e18bdc787b5ed300eea630f3cb4e988bf), `pkg/policy/builtin/sigsum-generic-2025-1.builtin-policy`. Copyright (c) 2021, The Sigsum Project Authors. Full terms: [sigsum-go-BSD-2-Clause.txt](third-party-licenses/sigsum-go-BSD-2-Clause.txt).
- `tests/fixtures/riemann/sigsum/age-sigsum-key.pub` (and the key heredoc in `acquire-age.sh`), from `SIGSUM.md`, and `tests/fixtures/riemann/sigsum/age-v1.3.2-linux-arm64.tar.gz.proof`, the unmodified release asset: [FiloSottile/age v1.3.2, revision b74dce4cdbe35b5e5f66c06d9612b72f89028758](https://github.com/FiloSottile/age/tree/b74dce4cdbe35b5e5f66c06d9612b72f89028758). Copyright 2019 The age Authors, 2019 Google LLC, 2022 Filippo Valsorda. Full terms: [age-BSD-3-Clause.txt](third-party-licenses/age-BSD-3-Clause.txt).

The age and Lean programs themselves are downloaded by the installer from their publishers (age: BSD-3-Clause; Lean 4: Apache-2.0) and are not part of this source.

## Lean declaration statements (Riemann Lab proof records)

`lib/riemann/sources/theorems.ts` and `lib/riemann/research/proof/declaration-index.ts` quote the source text of the Lean declarations the Riemann Lab's proof checks name, as provenance records at pinned revisions. No Lean file is tracked.

- [leanprover-community/mathlib4 revision 56a00585](https://github.com/leanprover-community/mathlib4/tree/56a00585) (`RiemannHypothesis`, `LFunction`, `Chebyshev.psi`, `vonMangoldt`), [lsernau/grh-lean revision 72fead10](https://github.com/lsernau/grh-lean/tree/72fead10) and [AndrewVSutherland/schoenfeld-rh-lean revision 0e52d7b1](https://github.com/AndrewVSutherland/schoenfeld-rh-lean/tree/0e52d7b1): Apache-2.0 (the retained Apache License 2.0 text in [gsplat-Apache-2.0.txt](third-party-licenses/gsplat-Apache-2.0.txt)); each statement keeps its source's copyright.
- leanprover-community/riemann-hypothesis revision 40e56bab has no licence file at that revision. It is cited as a location only: every statement quoted with it is verbatim in grh-lean revision 72fead10 above (its `grh-compact/src/Statements.lean` is the same Git blob, `1cd1bce9`), and is used under that revision's Apache-2.0 licence. Nothing is quoted from the MIT condensed-check archive, which carries no licence; the strict Schoenfeld bound's proposition is quoted from schoenfeld-rh-lean revision 0e52d7b1 (Apache-2.0).

## Mathematical reference data — attribution

These files reproduce published numerical facts, cited at the point of use; no page content is copied:

- `lib/riemann/sources/reference-data.ts`: zeta-zero ordinates from the [LMFDB](https://www.lmfdb.org/) and values of π(10ⁿ) from the [OEIS](https://oeis.org/) (OEIS A006880); both sites publish under CC BY-SA 4.0.
- `lib/riemann/research/primality/methods.ts`: the strong-pseudoprime bounds ψₖ of [OEIS A014233](https://oeis.org/A014233), with Jaeschke (1993), Jiang and Deng (2014) and Sorenson and Webster (2017).
- `tests/fixtures/riemann/zre-v1/jcs-cases.json`: two examples from [RFC 8785](https://www.rfc-editor.org/rfc/rfc8785) (JSON Canonicalization Scheme), under the IETF Trust's Legal Provisions; the other cases are this repository's.

## NIST ACVP ML-KEM test vectors — NIST-developed software notice

`tests/fixtures/riemann/pqc/acvp-ml-kem-keygen-fips203.json` and `acvp-ml-kem-encapdecap-fips203.json` are a trimmed subset of the National Institute of Standards and Technology's ACVP ML-KEM (FIPS 203) vectors; every kept test is unchanged, whole tests were dropped and a provenance header was added on 2026-12-02 (folder README). Source: NIST. Upstream: [usnistgov/ACVP-Server revision c719d09ba78c58c8a2083f0967c23fafb2e088bc](https://github.com/usnistgov/ACVP-Server/tree/c719d09ba78c58c8a2083f0967c23fafb2e088bc). The notice that governs them is copied verbatim in [NIST-ACVP-Server-notice.txt](third-party-licenses/NIST-ACVP-Server-notice.txt): NIST-developed software is not subject to copyright protection within the United States, and the notice permits use, copying, modification and distribution.

## mlkem-native research baseline — Apache-2.0 OR ISC OR MIT

The Riemann Lab's H-CRYPTO-2 programme compares its research ML-KEM with [mlkem-native v2.1.0](https://github.com/pq-code-package/mlkem-native/tree/4d69d6b0358e678e3a694ea1bb8404a41770f68e) (PQ Code Package). Studio does not include or redistribute mlkem-native: `scripts/riemann/providers/acquire-mlkem-native.sh` builds it from the pinned upstream source archive on the provider host, together with Studio's own driver `scripts/riemann/providers/mlkem-native-driver.c`, which calls mlkem-native's public API. The library (`mlkem/*`, `dev/*`) is licensed under Apache-2.0 OR ISC OR MIT; the complete upstream licence file is copied verbatim in [mlkem-native-LICENSE.txt](third-party-licenses/mlkem-native-LICENSE.txt). Copyright (c) The mlkem-native project authors.

## Scope of this package

This document covers the development source tree. A public source release carries only the files its release policy (`docs/public-release-tree-policy.json`) includes, and its generated `third-party-licenses/PROVENANCE.json` and `templates/LICENSES.md` list the third-party files that release actually contains; a section above whose files a release excludes (the create-next-app icon, for example) describes the development tree only. The machine-generated style examples and proofs in `public/style-examples/` and `public/style-proofs/` are dedicated under CC0-1.0 to the extent the copyright holder has rights in them (owner decision D9, 2026-12-06; [LICENSING.md](LICENSING.md)). The owner's own creative work is not licensed by this document: the radio tracks in `public/ZeroBandwidth_Radio/` keep that folder's LICENSE.md, the names, logos and characters are covered by [TRADEMARKS.md](TRADEMARKS.md), and the storyboard and take fixtures are owner material under the repository's licence ([LICENSING.md](LICENSING.md)).

Dependency lockfile metadata, external executables, model weights and installed runtime source are distinct from this source. No npm/pip package tree, model weights or machine-local runtime is bundled with it: npm and Python dependencies are installed from their registries under their own licences, and models are downloaded from their publishers ([MODEL-LICENSES.md](MODEL-LICENSES.md)). The release terms for the original code are settled as AGPL-3.0-only (2026-11-16), with separate commercial licences for the copyright holder's own code ([COMMERCIAL-LICENSING.md](COMMERCIAL-LICENSING.md)); a public release still assembles the notices for the components it actually distributes. No Studio-wide noncommercial restriction or blanket private-technology rule is imposed.
