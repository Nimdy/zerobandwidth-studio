# Workflow template licences

Generated at release time from `docs/public-release-provenance.json` for source commit `e9692a9291e9e81320987ec6ff93ca758854cda7`. Do not edit; change the provenance source instead.

Workflow templates are hash-pinned, so they carry no in-file notice. This file is that notice: each template's licence, its upstream, and the statement that it was modified. Licence texts are in `third-party-licenses/`.

- **MIT** templates descend from Comfy-Org/workflow_templates. The MIT permission notice is in `third-party-licenses/ComfyOrg-workflow-templates-MIT.txt`.
- **LTX-2 Community License** templates descend from Lightricks ComfyUI-LTXVideo example workflows. That agreement is source-available, not an OSI-approved open-source licence: its use restrictions, revenue threshold and distribution terms travel with these files. Full text: `third-party-licenses/LTX-2-Community-License.txt`.
- **AGPL-3.0-only** templates were built in this repository.

## comfyorg-flux2-klein-image-edit

- Licence: MIT License (Copyright (c) 2023-present ComfyOrg)
- Upstream: https://github.com/Comfy-Org/workflow_templates@04f33569dad7, templates/image_flux2_klein_image_edit_4b_distilled.json
- Relation: API fork of the Visual Workflow: subgraph flattened, one to three chained ReferenceLatent images, settings per file.
- Notice: modified by David L. Eierdam from templates/image_flux2_klein_image_edit_4b_distilled.json in https://github.com/Comfy-Org/workflow_templates; the changes are described above and in the package source named in the evidence.
- Evidence: `lib/comfy/flux2-klein-4b-edit.ts:27-29`, `lib/comfy/workflow-catalog-manifest.ts:1204`, `THIRD_PARTY_NOTICES.md:25`

| Template | SHA-256 |
| --- | --- |
| `templates/flux2-klein-4b-edit-three-reference.json` | `9ba12b57b2d8981d681cf892ebb8bc9db51a458fdb445307a6470b68f8c5de9a` |
| `templates/flux2-klein-4b-edit-two-reference.json` | `6f3b35e4dd131b067bb6caf0848a256fbc6f158816eb6569e13e164531274d58` |
| `templates/flux2-klein-4b-edit.json` | `28fd1d70c0f5f561012026ed357954c04239c56e774f0cf6b728903617a73503` |
| `templates/flux2-klein-base-4b-card-edit-three-reference.json` | `2ce491508224ca7497dbdbdd52d1ae6c9fe373ada1c431109a843ba71dc6574d` |
| `templates/flux2-klein-base-4b-card-edit-two-reference.json` | `173fc1b731b29861bbc43a9a50444ee869fcea4eb2c848c9ca95cf756e832f9c` |
| `templates/flux2-klein-base-4b-card-edit.json` | `1565d7b029789faa0eb86e9deb342d563558329f040834c7c09c4c4ef50dd226` |
| `templates/flux2-klein-base-4b-edit-three-reference.json` | `b163829d54438fb86cd4c3dc3ce45a3173b2cb4fc774a48ad1eac2cbfb9f54a3` |
| `templates/flux2-klein-base-4b-edit-two-reference.json` | `f469b8e31e4490a55f991c5ecf9928afa89557c13a973625be23a83ad800c000` |
| `templates/flux2-klein-base-4b-edit.json` | `aa1c16b97976feb30dbe0e67884a511fd332417bedf908050b62aa9577da95f9` |

## comfyorg-flux2-klein-text-to-image

- Licence: MIT License (Copyright (c) 2023-present ComfyOrg)
- Upstream: https://github.com/Comfy-Org/workflow_templates@8f6709b8f6ef, templates/image_flux2_klein_text_to_image.json
- Relation: API fork of the Visual Workflow: subgraph flattened, sampler settings and loaders changed per file.
- Notice: modified by David L. Eierdam from templates/image_flux2_klein_text_to_image.json in https://github.com/Comfy-Org/workflow_templates; the changes are described above and in the package source named in the evidence.
- Evidence: `lib/comfy/flux2-klein-4b.ts:25-27`, `lib/comfy/workflow-catalog-manifest.ts:1162`, `THIRD_PARTY_NOTICES.md:25`

| Template | SHA-256 |
| --- | --- |
| `templates/flux2-klein-4b.json` | `89fd1f9500b792bd6c57eee65b768b14eda96e842a1e6cf0c792716afdc914a1` |
| `templates/flux2-klein-base-4b-card.json` | `aa426efab62e6773cb7592945b4b3688e088ba1e8fa41396f73dbf3d31071040` |
| `templates/flux2-klein-base-4b.json` | `48bbb443ef48ba3f5900e4b8d91939a52ec4f63e7a78d318a222d49df82746bc` |

## comfyorg-qwen-image-edit-2511

- Licence: MIT License (Copyright (c) 2023-present ComfyOrg)
- Upstream: https://github.com/Comfy-Org/workflow_templates@a861fcde234d, templates/image_qwen_image_edit_2511.json
- Relation: API fork derived manually from the default non-Lightning Visual Workflow; reference count and output raster per file.
- Notice: modified by David L. Eierdam from templates/image_qwen_image_edit_2511.json in https://github.com/Comfy-Org/workflow_templates; the changes are described above and in the package source named in the evidence.
- Evidence: `lib/comfy/qwen-image-edit-2511-official-full.ts:64-69`, `lib/comfy/qwen-image-edit-2511-project-keyframe.ts:24-27`, `THIRD_PARTY_NOTICES.md:26`

| Template | SHA-256 |
| --- | --- |
| `templates/qwen-image-edit-2511-official-full-three-reference.json` | `d8a35ed05449a76129477ece8e98b6eb5d52f82bf944cd2ee71d41224b486a48` |
| `templates/qwen-image-edit-2511-official-full-two-reference.json` | `badce7e8a099156878bddf192fbdbbc5a8913dead8ca58671346066ae897aad1` |
| `templates/qwen-image-edit-2511-official-full.json` | `14aafed3e72330601e904423bba13afaa2201d91a6a80767172b5cb65897a55a` |
| `templates/qwen-image-edit-2511-project-keyframe-two-reference.json` | `105fdebb42b943d2e23ce1be446a3a650dd6f98bcb4665e488a43055ddfa5933` |
| `templates/qwen-image-edit-2511-project-keyframe.json` | `a307513d15c8bf13ad681c6d7f4b78eeccccd9c4951ba786d5676fa7ad48f9e7` |

## comfyorg-z-image

- Licence: MIT License (Copyright (c) 2023-present ComfyOrg)
- Upstream: https://github.com/Comfy-Org/workflow_templates@d11b69157009, templates/image_z_image.json
- Relation: API fork of the Z-Image Base text-to-image Visual Workflow.
- Notice: modified by David L. Eierdam from templates/image_z_image.json in https://github.com/Comfy-Org/workflow_templates; the changes are described above and in the package source named in the evidence.
- Evidence: `lib/comfy/z-image-base.ts:22-24`, `lib/comfy/workflow-catalog-manifest.ts:1423`, `THIRD_PARTY_NOTICES.md:27`

| Template | SHA-256 |
| --- | --- |
| `templates/z-image-base.json` | `92fb6fa28d7f28a09df02e13ab28da5607b9b0957f81ab13197579b96c3b7523` |

## comfyorg-z-image-turbo

- Licence: MIT License (Copyright (c) 2023-present ComfyOrg)
- Upstream: https://github.com/Comfy-Org/workflow_templates (revision not recorded), templates/image_z_image_turbo.json
- Upstream revision: Not recorded at the 2026-07-01 export. The bytes equal image_z_image_turbo.json in the first commit (1a554c60) of the earlier private engineering repository, and its prompt text matches image_z_image_turbo.json in comfyui_workflow_templates_json 0.1.131 installed on the Spark (the seed differs).
- Relation: API export of the Comfy-Org template, unchanged since the export. The catalog labels it a repository artifact (lib/comfy/workflow-catalog-manifest.ts:1131-1145); that label is a misattribution.
- Notice: modified by David L. Eierdam from templates/image_z_image_turbo.json in https://github.com/Comfy-Org/workflow_templates; the changes are described above and in the package source named in the evidence.
- Evidence: `lib/comfy/workflow-catalog-manifest.ts:1131-1145`, `templates/z-image-turbo.json sha256 3574754a502ca891c59a6eee51e029ef3eabe83c74516b31de57f7fab6f366c4`

| Template | SHA-256 |
| --- | --- |
| `templates/z-image-turbo.json` | `3574754a502ca891c59a6eee51e029ef3eabe83c74516b31de57f7fab6f366c4` |

## ltx-audio-to-video-two-stage

- Licence: LTX-2 Community License Agreement (January 5, 2026); notices also kept for MIT License (Copyright (c) 2023-present ComfyOrg)
- Upstream: https://github.com/Lightricks/ComfyUI-LTXVideo (revision not recorded), example_workflows/2.5/LTX-2.5_A2V_Two_Stage_Distilled.json
- Upstream revision: Upstream revision not recorded when the fork was derived. The repository's licence text is pinned at b9446f5972d33ebeda7d970eb89b80b687db7626 and 15d09abb5a187a8dcaea2fc31fe51ee96e6c9d0d (third-party-licenses/UPSTREAM_LICENSE_SOURCES.json) and is unchanged at master as of 2026-11-12.
- Relation: Fork of ltx25-i2v-two-stage carrying the vendor's audio-to-video conditioning node for node; the Prism forks are derived from it by script.
- Notice: modified by David L. Eierdam from example_workflows/2.5/LTX-2.5_A2V_Two_Stage_Distilled.json in https://github.com/Lightricks/ComfyUI-LTXVideo; the changes are described above and in the package source named in the evidence.
- Evidence: `lib/comfy/workflow-catalog-manifest.ts:1000`, `lib/comfy/ltx25-a2v-package.ts:71-75`, `lib/comfy/ltx25-lab-prism-packages.ts:197`

| Template | SHA-256 |
| --- | --- |
| `templates/ltx25-a2v-crf12.json` | `74557e3062bb140cca7e31662c090f5f72f1d5006554b511022d9bfa18d89045` |
| `templates/ltx25-a2v.json` | `5fc1a285a21504f0343e126c0084041755310449a6e8c74910d5e33321c268ce` |
| `templates/ltx25-lab-a2v-adapter.json` | `834929ffcde83b3ea94d313e5a59c3c15b55f360f0ce08af398a117486ca4bdb` |
| `templates/ltx25-lab-a2v-modality.json` | `0ddf93a41874d9c847bdc6d2d129678fd3fed145dc4dbd133fa3a3536b763b14` |
| `templates/ltx25-lab-prism-a2v-breaktest.json` | `61cdc11333accd02b0e75416e1713cfac2aa477b1768b71aeb9ec0e07e04e540` |
| `templates/ltx25-lab-prism-a2v.json` | `52d9b7f3b831983c60e757d8f8d3ac215ddaf39ad3667d6d40a02a03a4904667` |

## ltx-dev-two-stage

- Licence: LTX-2 Community License Agreement (January 5, 2026); notices also kept for MIT License (Copyright (c) 2023-present ComfyOrg)
- Upstream: https://github.com/Lightricks/ComfyUI-LTXVideo (revision not recorded), example_workflows/2.5/LTX-2.5_T2V_I2V_Two_Stage_Distilled.json
- Upstream revision: Upstream revision not recorded when the fork was derived. The repository's licence text is pinned at b9446f5972d33ebeda7d970eb89b80b687db7626 and 15d09abb5a187a8dcaea2fc31fe51ee96e6c9d0d (third-party-licenses/UPSTREAM_LICENSE_SOURCES.json) and is unchanged at master as of 2026-11-12.
- Relation: Forks of the lab two-stage graphs with four settings matched, by script, to a community dev graph whose origin is uncertain and which is not published (docs/community-workflows/LTX-2-5-dev-model). The Comfy-Org MIT notice is kept for the owner-recorded connection of that graph to Comfy-Org/workflow_templates.
- Notice: modified by David L. Eierdam from example_workflows/2.5/LTX-2.5_T2V_I2V_Two_Stage_Distilled.json in https://github.com/Lightricks/ComfyUI-LTXVideo; the changes are described above and in the package source named in the evidence.
- Evidence: `lib/comfy/ltx25-lab-packages.ts:352-372`, `lib/comfy/ltx25-lab-packages.ts:565`, `THIRD_PARTY_NOTICES.md:29-37`

| Template | SHA-256 |
| --- | --- |
| `templates/ltx25-lab-dev-i2v-two-stage.json` | `0fa1849a45b4b7ba9e584dc5fac4c9e5eaf239a35b00e870a00a886b3377c242` |
| `templates/ltx25-lab-dev-t2v-two-stage-adapter.json` | `41aba3fb9005daa44f7eba32af97e36066ea971840732171c251518df18c35ea` |
| `templates/ltx25-lab-dev-t2v-two-stage.json` | `4adb05786b989303ce8f4bfe2d8cc3f8a0b180667dc8ee35bdaab7a35bce6918` |

## ltx-first-last-frame-two-stage

- Licence: LTX-2 Community License Agreement (January 5, 2026); notices also kept for MIT License (Copyright (c) 2023-present ComfyOrg)
- Upstream: https://github.com/Lightricks/ComfyUI-LTXVideo (revision not recorded), example_workflows/2.5/LTX-2.5_T2V_I2V_Two_Stage_Distilled.json
- Upstream revision: Upstream revision not recorded when the fork was derived. The repository's licence text is pinned at b9446f5972d33ebeda7d970eb89b80b687db7626 and 15d09abb5a187a8dcaea2fc31fe51ee96e6c9d0d (third-party-licenses/UPSTREAM_LICENSE_SOURCES.json) and is unchanged at master as of 2026-11-12.
- Relation: Fork of ltx25-i2v-two-stage with first-and-last-frame conditioning mirrored from a video_ltx2_5_flf2v_fast_dev.json reference copy whose own source is not recorded (it is not in comfyui_workflow_templates_json 0.1.131).
- Notice: modified by David L. Eierdam from example_workflows/2.5/LTX-2.5_T2V_I2V_Two_Stage_Distilled.json in https://github.com/Lightricks/ComfyUI-LTXVideo; the changes are described above and in the package source named in the evidence.
- Evidence: `lib/comfy/ltx25-i2v-bridge-package.ts:42-55`, `lib/comfy/workflow-catalog-manifest.ts:971`

| Template | SHA-256 |
| --- | --- |
| `templates/ltx25-i2v-bridge-crf12.json` | `0bfe2601396f2dec94cf116aa75b3a46624330dad3276ba4e280f6837e5fecf7` |
| `templates/ltx25-i2v-bridge.json` | `3644c75fd27408bd519592abea70693c6d43ee0dbc7bfdcaabd51798c8bedabe` |

## ltx-ingredients-reference-only

- Licence: LTX-2 Community License Agreement (January 5, 2026)
- Upstream: https://github.com/Lightricks/ComfyUI-LTXVideo@b9446f5972d3, example_workflows/2.5/LTX-2.5_ICLoRA_Ingredients_Single_Stage_Distilled.json
- Relation: Reference-only API adaptation of the Ingredients Visual Workflow; retired package kept for its history.
- Notice: modified by David L. Eierdam from example_workflows/2.5/LTX-2.5_ICLoRA_Ingredients_Single_Stage_Distilled.json in https://github.com/Lightricks/ComfyUI-LTXVideo; the changes are described above and in the package source named in the evidence.
- Evidence: `lib/comfy/ltx25-ingredients-reference-only-package.ts:19-21`, `lib/comfy/workflow-catalog-manifest.ts:795`, `docs/community-workflows/ltx25-ingredients-reference-only.provenance.json`, `THIRD_PARTY_NOTICES.md:48`

| Template | SHA-256 |
| --- | --- |
| `templates/ltx25-ingredients-reference-only.json` | `de651ebd422b68e1bcdff2d114ec2e501dee7d7460edb8b7c01ea6f094e5629d` |

## ltx-native-multishot

- Licence: LTX-2 Community License Agreement (January 5, 2026); notices also kept for MIT License (Copyright (c) 2023-present ComfyOrg)
- Upstream: https://github.com/Lightricks/ComfyUI-LTXVideo (revision not recorded), example_workflows/2.5/LTX-2.5_T2V_I2V_Two_Stage_Distilled.json
- Upstream revision: Derived from templates/ltx25-i2v-bridge.json (family ltx-first-last-frame-two-stage), whose upstream revision was not recorded when it was forked. The repository's licence text is pinned at b9446f5972d33ebeda7d970eb89b80b687db7626 and 15d09abb5a187a8dcaea2fc31fe51ee96e6c9d0d (third-party-licenses/UPSTREAM_LICENSE_SOURCES.json).
- Relation: Written by scripts/derive-lab-multishot-templates.mjs from templates/ltx25-i2v-bridge.json: the in-place image node on both stages takes 2, 3 or 4 stills at artist-given frames, and the still-loading path is copied once per added shot.
- Notice: modified by David L. Eierdam from example_workflows/2.5/LTX-2.5_T2V_I2V_Two_Stage_Distilled.json in https://github.com/Lightricks/ComfyUI-LTXVideo; the changes are described above and in the package source named in the evidence.
- Evidence: `scripts/derive-lab-multishot-templates.mjs:2-30`, `lib/comfy/ltx25-lab-multishot-packages.ts`

| Template | SHA-256 |
| --- | --- |
| `templates/ltx25-lab-i2v-multishot-2.json` | `0a40986c5f3d5965c0d953e1f8752adb4264c955ac87908b1995463bb8761d2e` |
| `templates/ltx25-lab-i2v-multishot-3.json` | `47c6bf8a6c667c9e5ec18e229314231b0509167e575f1a359c8583e4df79bd48` |
| `templates/ltx25-lab-i2v-multishot-4.json` | `3eb149353b7058a8f8389e9f46ea79e7e968fc58d2d6db6b2ad4dfc0995fecf4` |

## ltx-single-stage-distilled

- Licence: LTX-2 Community License Agreement (January 5, 2026)
- Upstream: https://github.com/Lightricks/ComfyUI-LTXVideo (revision not recorded), example_workflows/2.5/LTX-2.5_T2V_I2V_Single_Stage_Distilled.json
- Upstream revision: Upstream revision not recorded when the fork was derived. The repository's licence text is pinned at b9446f5972d33ebeda7d970eb89b80b687db7626 and 15d09abb5a187a8dcaea2fc31fe51ee96e6c9d0d (third-party-licenses/UPSTREAM_LICENSE_SOURCES.json) and is unchanged at master as of 2026-11-12.
- Relation: ltx25-i2v was converted from the Visual Workflow by scripts/convert-visual-to-api.mjs (subgraphs flattened, switch lattice folded, installed int8 weights substituted); the others are forks of ltx25-i2v adding one adapter or loader each. The catalog labels ltx25-i2v a repository artifact; that label is a misattribution.
- Notice: modified by David L. Eierdam from example_workflows/2.5/LTX-2.5_T2V_I2V_Single_Stage_Distilled.json in https://github.com/Lightricks/ComfyUI-LTXVideo; the changes are described above and in the package source named in the evidence.
- Evidence: `lib/comfy/ltx25-i2v-package.ts:10-18`, `lib/comfy/ltx25-i2v-cinemagraph-package.ts:19-26`, `lib/comfy/workflow-catalog-manifest.ts:775`, `lib/comfy/workflow-catalog-manifest.ts:834`

| Template | SHA-256 |
| --- | --- |
| `templates/ltx25-i2v-cinemagraph-crf12.json` | `fd3697da2399d5992f6ee983713b0cdd52b16a2fdc18d1ee2238dbfb92a90c54` |
| `templates/ltx25-i2v-cinemagraph.json` | `8957eb6674cc4944d07a7ff3d75d81adb82395136891c0e9d3b9af761be6bc8e` |
| `templates/ltx25-i2v.json` | `f5c6b71a40a134b12912cb0e929e985404d6750754208d5e887969eb3ceabf37` |
| `templates/ltx25-ingredients.json` | `4397d083cf24e7d999632e45ec98f49a6afab19eadfc0faeeeb1b290aad1ca23` |
| `templates/ltx25-msr-i2v.json` | `2ba5ef5697572a87491c25032a57d79f08595dee38012605476f6187b2db37fb` |

## ltx-two-stage-distilled

- Licence: LTX-2 Community License Agreement (January 5, 2026); notices also kept for MIT License (Copyright (c) 2023-present ComfyOrg)
- Upstream: https://github.com/Lightricks/ComfyUI-LTXVideo (revision not recorded), example_workflows/2.5/LTX-2.5_T2V_I2V_Two_Stage_Distilled.json
- Upstream revision: Upstream revision not recorded when the fork was derived. The repository's licence text is pinned at b9446f5972d33ebeda7d970eb89b80b687db7626 and 15d09abb5a187a8dcaea2fc31fe51ee96e6c9d0d (third-party-licenses/UPSTREAM_LICENSE_SOURCES.json) and is unchanged at master as of 2026-11-12.
- Relation: Derived from the pinned ltx25-i2v bytes into the vendor's two-stage topology and diffed against the official two-stage blueprint shipped with ComfyUI (Comfy-Org video_ltx2_5_i2v, MIT); every lab, adapter, speed, temporal, BF16, Prism and attention fork descends from it by script. The Comfy-Org MIT notice is kept because the structure was checked against that template.
- Notice: modified by David L. Eierdam from example_workflows/2.5/LTX-2.5_T2V_I2V_Two_Stage_Distilled.json in https://github.com/Lightricks/ComfyUI-LTXVideo; the changes are described above and in the package source named in the evidence.
- Evidence: `lib/comfy/ltx25-i2v-two-stage-package.ts:10-38`, `lib/comfy/workflow-catalog-manifest.ts:892`, `lib/comfy/ltx25-lab-packages.ts:82-87`, `lib/comfy/ltx25-lab-prism-packages.ts:197`, `lib/comfy/ltx25-lab-adapter-packages.ts:180`, `lib/comfy/ltx25-lab-attention-package.ts:31`

| Template | SHA-256 |
| --- | --- |
| `templates/ltx25-i2v-speed-crf12.json` | `6a1a134d6089cccc0a94b27a69537938fdd9c1fdf50aed47f80f436ccbc2d739` |
| `templates/ltx25-i2v-speed.json` | `536f7efa06364c4d3b371a5f67347f8c2075311920d43ca5778da869bdd4dbb2` |
| `templates/ltx25-i2v-two-stage-adapter-crf12.json` | `8fac4ead7c53cf4b1abb8d191e765b8a6b75fea8ff664dafec398e55a690acab` |
| `templates/ltx25-i2v-two-stage-adapter.json` | `c107f56d95c0064b35ae88c4ade21172e52452048706617e716b8533709a8061` |
| `templates/ltx25-i2v-two-stage-bf16.json` | `0c642f5a240ac3cd2ad6138b03b535dc41b95ab2d634d95359ccae0edd69f615` |
| `templates/ltx25-i2v-two-stage-crf12.json` | `30c0085c2614c9062012a5335f1ef93a085c448491f062c59dcc78f792bbefe0` |
| `templates/ltx25-i2v-two-stage-temporal-crf12.json` | `b1d29dace1412277a5c6a0ebde75850db1cea15cff525862e7755c447a937da4` |
| `templates/ltx25-i2v-two-stage-temporal.json` | `fcf37c42736065a4dc18b75189ac82680771030049fe46d04b9f0754905d4a23` |
| `templates/ltx25-i2v-two-stage.json` | `8f73a4775d885623d7b7e1f34d7c9dcad27f441612e724cfafc84acd72133dfa` |
| `templates/ltx25-lab-i2v-two-stage-adapter.json` | `4c59210117cacf4b0057190b4a72576e9e297f12076f9a9763dd73368b0db4b9` |
| `templates/ltx25-lab-i2v-two-stage-bf16-adapter.json` | `29686e46c84dea854df2a1f54b796651300deabf37908f78f656088d05781d9f` |
| `templates/ltx25-lab-i2v-two-stage-bf16.json` | `aa56c12876ba4ec9fa82713edba2ac53225723de24a3276208e44476eea14d06` |
| `templates/ltx25-lab-i2v-two-stage.json` | `28543b136e54d476288be13e3e14d95dd0e3413c7454118fa9c45f531387e454` |
| `templates/ltx25-lab-prism-attention-t2v-adapter-v1-comfy-v045.json` | `d13a15cc227971f7af855e9faa434373419fc6f65092ea8249fb7e1fe15b9732` |
| `templates/ltx25-lab-prism-attention-t2v-adapter-v1.json` | `e96fe7352169fe5769b6eaea296fd91b943dcc8c6ff5f037f26651d769a5d476` |
| `templates/ltx25-lab-prism-attention-t2v-adapter-v2-comfy-v045.json` | `f3d5e0b65f6ad932f06b28b107cb22abdc2827c3b553cd92fc849e4f9e7e277f` |
| `templates/ltx25-lab-prism-attention-t2v-adapter-v2.json` | `cfb7ad47c54cf1f45c707f32abdb28282c68515c117ac96210f61d204fe54d54` |
| `templates/ltx25-lab-prism-attention-t2v-adapter-v3-comfy-v045.json` | `b6ee406b15056b0594e82ebe5b3d9f03bc804c60a0f48e57f4d452651abceba2` |
| `templates/ltx25-lab-prism-attention-t2v-adapter-v3.json` | `4f053085c71d8122c8453bf1779cabcb8e5127dad4aef8283b8d06addc4de0aa` |
| `templates/ltx25-lab-prism-attention-t2v-adapter-v4-comfy-v045.json` | `488a3c3c91fedaa3e8cfdb42f320c6bf0882cf90ac665b5c83bbaf91762fc283` |
| `templates/ltx25-lab-prism-attention-t2v-adapter-v4.json` | `ddb8f9b2b7b8561e2d410960da3a08ae05aee3809ab6369b5b46184444767ec6` |
| `templates/ltx25-lab-prism-i2v-two-stage-breaktest.json` | `e27ebde0ee8a60cfe781cdc289c484e62eca966d2c51953cf48bd431fca3308a` |
| `templates/ltx25-lab-prism-i2v-two-stage.json` | `4907ff40dfe393d62df216b1a7ff858d3a7186bfd15be6bde1eb0f7f5373dfb1` |
| `templates/ltx25-lab-prism-t2v-two-stage-adapter-breaktest.json` | `319f15b2109f6fdd5a886d8503d8f3cb9512984855d16ac96bf5ebc38fcf5cff` |
| `templates/ltx25-lab-prism-t2v-two-stage-adapter.json` | `9a1c7815f0ab6fe291e48850f2dd4e1dbc0ce6f84cee00457f11e217c3e7887e` |
| `templates/ltx25-lab-prism-t2v-two-stage-breaktest.json` | `76bb33a89ef34b4f8a0ba69bea74654a98e43ee44ab5e3e8c015e8520c831e99` |
| `templates/ltx25-lab-prism-t2v-two-stage.json` | `b29c86415a3cd2232273dc00e79c3004b37ccac5ddbae5393004dd3be16608cb` |
| `templates/ltx25-lab-t2v-two-stage-adapter.json` | `c2e0d637ac161c6369667089afa522f3c2f588b659f6ca03d30402655428b510` |
| `templates/ltx25-lab-t2v-two-stage-bf16-adapter.json` | `bd63d90c6d91ada052898fd55e10028b39e6d155b5f47c1dc81111582c199c49` |
| `templates/ltx25-lab-t2v-two-stage-bf16.json` | `580faa3e8ba0bb0105b8c24d838608c99c7c28632223934dcebc823cbf12bec8` |
| `templates/ltx25-lab-t2v-two-stage.json` | `c2fbf89b7700a5545655fc8afff5416c0f51aac654fd0bdd6739299528e8aede` |
| `templates/ltx25-msr-two-stage.json` | `6753ff9578b6aac4c749088a459173d0d65b5aff91bae77cc45ee86af043f4e6` |

## ltx-v2v-ic-lora

- Licence: LTX-2 Community License Agreement (January 5, 2026)
- Upstream: https://github.com/Lightricks/ComfyUI-LTXVideo@b9446f5972d3, example_workflows/2.5/LTX-2.5_V2V_ICLoRA_Single_Stage_Distilled.json
- Relation: API forks of the V2V IC-LoRA Visual Workflow with pinned loaders, per-effect model bindings, source-clip geometry and audio, and encoder variants; the Lab pixel upscaler is a fork of the CRF-12 upscaler.
- Notice: modified by David L. Eierdam from example_workflows/2.5/LTX-2.5_V2V_ICLoRA_Single_Stage_Distilled.json in https://github.com/Lightricks/ComfyUI-LTXVideo; the changes are described above and in the package source named in the evidence.
- Evidence: `lib/comfy/ltx25-ic-lora-packages.ts:40-42`, `lib/comfy/workflow-catalog-manifest.ts:1544`, `lib/comfy/workflow-catalog-manifest.ts:1669`, `THIRD_PARTY_NOTICES.md:47`

| Template | SHA-256 |
| --- | --- |
| `templates/ltx25-ic-lora-clean-plate-crf12.json` | `6c5bd2583d858c6fb7becead94ddab7c177a8cede061c186247f7b25a82e0467` |
| `templates/ltx25-ic-lora-clean-plate.json` | `451224e24d4d96c007a0cefd554d48847b834f68fce3654b316f58e8742a8d3d` |
| `templates/ltx25-ic-lora-colorization-crf12.json` | `d8a7798fe2fadeab34bce1a2be85422b86a9c1449ae06f16c019b3febb031cb7` |
| `templates/ltx25-ic-lora-colorization.json` | `92badfdb7958203089b885aa39d0684414cb58ed1a8abaccceb93632580d03c3` |
| `templates/ltx25-ic-lora-day-to-night-crf12.json` | `87c2feecf832a838900c2e90d88484f18c6f185b0a8a41a4cbe2354e1339f19f` |
| `templates/ltx25-ic-lora-day-to-night.json` | `d7616047fbf7f494334555ac5b876c8a2a2595a8b41422163fb7cf188df167d6` |
| `templates/ltx25-ic-lora-deblur-crf12.json` | `7831112ce7517d1bc696bb97b9c30e0d0429ca02c2b0ed4e06a26d7c9ef8c10a` |
| `templates/ltx25-ic-lora-deblur.json` | `a1e35aceb746cee37e0ebf7a97e36d421d143f7d1a0389d4eb844ecdfb946c64` |
| `templates/ltx25-ic-lora-decompression-crf12.json` | `1b2a5d9e9768f7298a940381976ddfff5cc40e4a19d66c6b89c5ea8f62d541d1` |
| `templates/ltx25-ic-lora-decompression.json` | `d3c25f1c74003c742e5f49934374ef6001af2043d8bad5dc8c7ddf45af3a1450` |
| `templates/ltx25-ic-lora-pixel-upscaler-x2-crf12.json` | `0313c2a88f3e88e73cc6c21c2713ada76c7167a4b712841a944ca99f03aa0370` |
| `templates/ltx25-ic-lora-pixel-upscaler-x2.json` | `cbc8a2834e2a0b570a4a5b1c62a8a8c41739446d9f134e4805944a375b73d87a` |
| `templates/ltx25-ic-lora-water-simulation-crf12.json` | `e717bb1137a47c5c0c1ca58937941076732d54f91ed11be21dd11336e31ad114` |
| `templates/ltx25-ic-lora-water-simulation.json` | `047b2a308e1f645ee78c30963545b5be7e6257acb0b23d264f8ab3a8aa3d8ff7` |
| `templates/ltx25-lab-pixel-upscaler-x2.json` | `cdcc20649bb758c7db48cbad61c0675a5dead76fca5220627042b2e3db07f9b0` |

## repository-ltx-lab-method

- Licence: GNU Affero General Public License v3.0 only; notices also kept for Apache License 2.0
- Upstream: built in this repository
- Relation: Built in this repository from installed ComfyUI-LTXVideo nodes (named by class, as any graph names them); the method follows Apache-2.0 Lightricks/LTX-2 at daa6b16fc7f0f1628f2c9e36a303e3312b333cc6 (retake.py, chunks/operators.py), and the ManualSigmas list is that repository's DISTILLED_SIGMA_VALUES, kept under its Apache-2.0 notice. D4 check, 2026-12-06: Lightricks/ComfyUI-LTXVideo at 220e1d45aa0469f518e982102fca4dca92a61862 publishes no retake or extend example workflow, and no file there other than latents.py (the node's definition) names LTXVSetAudioVideoMaskByTime, so these graphs cannot carry a Lightricks example workflow's retake or extend structure. Their loader and sampler chain is the generic ComfyUI one.
- Notice: written by David L. Eierdam.
- Evidence: `lib/comfy/ltx25-lab-retake-package.ts:125`, `lib/comfy/ltx25-lab-retake-package.ts:315`, `lib/comfy/ltx25-lab-extend-package.ts:420`, `lib/comfy/ltx25-retake-package.ts:10`, `https://github.com/Lightricks/ComfyUI-LTXVideo/tree/220e1d45aa0469f518e982102fca4dca92a61862/example_workflows`

| Template | SHA-256 |
| --- | --- |
| `templates/ltx25-extend.json` | `7499741b5a10ca27fcf3936e5bbfec8208153d10863cb14d678ebfb0a29b2e12` |
| `templates/ltx25-lab-extend.json` | `3c1e22333eea1822988c1c6d9eb917d9868bf13a254de1d82de9010ad4baa1bc` |
| `templates/ltx25-lab-retake.json` | `76d30e5b07644b7bb41a14163394753c311e5ed2333724de8a6f31708249b06b` |
| `templates/ltx25-retake.json` | `62c1943b6ea4ecca570a6d5a8cd99cf69a209df2aa0fd1716830160822006159` |

## repository-qwen-image-edit

- Licence: GNU Affero General Public License v3.0 only
- Upstream: built in this repository
- Relation: Built in this repository with hand-named nodes; catalogued canonical and unverified.
- Notice: written by David L. Eierdam.
- Evidence: `templates/qwen-image-edit.json:1-6`, `lib/comfy/workflow-catalog-manifest.ts:700-713`

| Template | SHA-256 |
| --- | --- |
| `templates/qwen-image-edit.json` | `1be94316fa205f6f5aa661fcfee47beac829ba9c224432b7958bc61e23242146` |
