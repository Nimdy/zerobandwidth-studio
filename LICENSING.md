# Licensing

ZeroBandwidth Studio's original code, the Forensics Lab included, is licensed
under the **GNU Affero General Public License, version 3 only**
(`AGPL-3.0-only`). The full text is in [LICENSE](LICENSE), and the copyright
notice is in [NOTICE](NOTICE).

## At a glance

| You want to | What applies |
| --- | --- |
| Use the Studio, for any purpose, commercial use included | The AGPL allows it for the Studio's own code. Two separately licensed parts add conditions: the LTX workflow graphs in `templates/` (LTX-2 Community License: a revenue threshold and use restrictions) and the models you download, LTX-2.5 among them. See [Parts under other licences](#parts-under-other-licences) and [Models](#models). |
| Change it | Allowed. Keep the licence and notices on the files you change. |
| Share it, changed or not, or run a changed copy as a network service | Allowed under the AGPL: offer the complete corresponding source to the people you give it to or serve, under the same licence. |
| Use the videos, images and sound you make | The software claims nothing in them. The models' terms can still apply to their output (LTX-2.5: disclose machine-generated content, among others). |
| Ship it inside a closed product | Needs a commercial licence for the holder's own code, and it can never cover the third-party parts below ([COMMERCIAL-LICENSING.md](COMMERCIAL-LICENSING.md)). |
| Redistribute model weights or a machine image with them | Not covered by anything here. Each model's own licence decides ([MODEL-LICENSES.md](MODEL-LICENSES.md)). |

## What the AGPL means here

- You may use, study, change and share this software, for any purpose,
  commercial use included.
- If you distribute it, changed or not, you must make the complete source
  available under the same licence.
- If you change it and let other people use your changed version over a
  network (a hosted service, a web app, an API), you must offer those users
  the source of your changed version, under the same licence.
- It comes with no warranty. See sections 15 and 16 of the licence.

The AGPL covers the software, not what you make with it, and the copyright
holder claims nothing in the videos, images or audio you make. The models that
make them can set terms for them, though; see [Models](#models) below.

## Parts under other licences

Some files come from other projects and keep their own licences. None of them
is relicensed under the AGPL. [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)
lists each one with its source, and the full licence texts are in
[third-party-licenses/](third-party-licenses/).

| Part | Licence |
| --- | --- |
| Code ported or copied from ComfyUI (`lib/adapters/lora-keymap.ts`, `lib/lab/viz/ltxav-latent-rgb.ts`, each marked in its header), the ComfyUI node packs in `comfy-nodes/`, and the 17 scripts and Python test cases that run them inside ComfyUI | GPL-3.0 |
| The workflow graphs in `templates/` that descend from Lightricks' LTX-2.5 example workflows (64 of the 66 `ltx25-*.json` files) and eight test fixtures that restate those graphs | LTX-2 Community License Agreement |
| The ComfyOrg workflow templates (the 19 Flux klein, Qwen and Z-Image graphs in `templates/`), the TAehv decoder adaptation, the ai-toolkit bucket arithmetic, the C2PA test fixture and the Spark encoder adaptation | MIT |
| The gsplat diagnostic CUDA derivatives, the sigma values copied from Lightricks/LTX-2 (also in `templates/ltx25-lab-retake.json` and `ltx25-lab-extend.json`), the FLUX Kontext resolution table from Black Forest Labs' reference code (`KONTEXT_BUCKETS`), and Lean declaration statements quoted from mathlib4, grh-lean and schoenfeld-rh-lean | Apache-2.0 |
| The age and Sigsum keys, trust policy and release proof the Riemann Lab uses to verify its age download | BSD-3-Clause (age), BSD-2-Clause (Sigsum) |
| The NIST ML-KEM test vectors the Riemann Lab checks against | NIST-developed software notice (no US copyright) |
| The machine-generated style examples and proofs in `public/style-examples/` and `public/style-proofs/` | CC0-1.0, to the extent the copyright holder, David L. Eierdam, holds rights in them (each folder's README says so); the clips were made with LTX-2.5 |

The GPL-3.0 and the AGPL-3.0 each allow their code to be combined with the
other (section 13 of both licences), so those parts ship together; each keeps
its own terms.

**The LTX-2 Community License Agreement is not an open-source licence.** It is
not OSI-approved: it restricts some uses, requires a paid licence above a
revenue threshold, and bars use of LTX in a product that directly competes
with Lightricks' commercial offerings without a separate licence from
Lightricks (Attachment A, item 20). The files under it are source-available,
not open source,
and they are kept apart from the AGPL program:

- they are separate files in `templates/` (and test fixtures), each with its
  upstream and a modification notice in `templates/LICENSES.md`, which a
  release generates;
- the application reads them from disk at run time and hands them to ComfyUI
  as data; none of them is compiled into the application, and no application
  source file carries code from ComfyUI-LTXVideo (until 2026-12-06 one function
  in `lib/lab/lab-retake.ts` did; it was rewritten);
- ComfyUI-LTXVideo itself, the nodes that run these graphs, is not part of this
  repository: the installer fetches it from Lightricks.

Counsel has not yet confirmed that this keeps them outside the AGPL-covered
work, and Lightricks has not confirmed how its agreement applies to this
project; nothing here should be read as its approval.

## The owner's music, branding and creative work

These are the copyright holder's own, and they are included:

- **The ZeroBandwidth Radio tracks** in `public/ZeroBandwidth_Radio/` are not
  licensed by the AGPL. Their terms are in that folder's
  [LICENSE.md](public/ZeroBandwidth_Radio/LICENSE.md): all rights reserved;
  you may play them inside ZeroBandwidth Studio and attach them to your own
  pieces made with it for your personal, non-commercial use, and nothing else.
- **The logo and the application icon** (`public/logo.png`, `app/icon.svg`)
  are branding, not licensed by the AGPL; see [TRADEMARKS.md](TRADEMARKS.md).
- **The Zero and Bandwidth storyboard and the take fixtures** drawn from the
  owner's films (`public/sample-storypack/`, `tests/fixtures/`) are part of the
  original work under the AGPL. The characters Zero and Bandwidth, their names
  and designs, are covered by [TRADEMARKS.md](TRADEMARKS.md).

## Not in a public release

A public release is built from this repository by the release checks
(`docs/public-release-tree-policy.json`), which leave out everything whose
redistribution is not settled. Among it: the default favicon (Vercel's
create-next-app icon), the community workflows without a licence, and all
private development records.

## Not included: models and the installed environment

No model weights are included, nor LoRA adapters, training data or personal
media. The installer downloads models from their publishers, and a few of the
studio's checking tools fetch theirs on first use; each keeps its publisher's
licence ([MODEL-LICENSES.md](MODEL-LICENSES.md)).

The same holds for the software the installer sets up on your machine, from
its publishers: ComfyUI and its node packs (GPL-3.0, and ComfyUI-LTXVideo under
the LTX-2 Community License), PyTorch and NVIDIA's CUDA libraries (NVIDIA's
proprietary licences), llama.cpp (MIT), the trainers (ai-toolkit, MIT;
Lightricks' ltx-trainer, Apache-2.0), the Forensics tools (among them ExifTool
and a conda geometry stack with GPL and LGPL libraries), the voice stack
(phonemizer and espeak-ng, GPL-3.0), ffmpeg (a GPL build), and the Riemann
Lab's providers (age, BSD-3-Clause; Lean 4, Apache-2.0). None of it is part of
this repository or a release, and none of it is relicensed. If you
redistribute an installed machine image, you take on those licences' terms.

## Models

The models keep their publishers' licences, listed in
[MODEL-LICENSES.md](MODEL-LICENSES.md) as checked on 2026-12-02. Two need care:

- **LTX-2.5** is under the LTX-2.x Community License Agreement: free use below a
  US$10M annual-revenue threshold, use restrictions on the models and their
  output (machine-generated content must be disclosed, no impersonation without
  consent, no use in a product competing with Lightricks without a separate
  licence), provenance features kept on, and LoRAs you train on it shared only
  under the same agreement.
- **InsightFace was removed on 2026-12-06** (owner). Its `buffalo_l` face
  models are licensed for non-commercial research only, so the Studio no
  longer uses, installs on the DGX Spark, downloads or opens them, and no
  setting turns them on (the former `ZB_FACE_ANALYSIS` opt-in is gone). The DINOv2 subject
  ranker was removed the same day: no model measures a character's likeness,
  and people are counted by the picture reader. Face readings recorded before that date
  stay readable as history.

## Commercial licence

The copyright holder can also license its own code on commercial terms, for
uses that cannot meet the AGPL's obligations. What that can and cannot cover,
and how to ask, is in [COMMERCIAL-LICENSING.md](COMMERCIAL-LICENSING.md).
There is no licensing email address; requests go through a GitHub issue.

## The copyright holder

[NOTICE](NOTICE) names the copyright holder. A licence is a grant from the
holder to others; it does not restrict the holder's own use of code the holder
owns. So the holder can keep developing, publish later versions on other terms
as well, and offer commercial licences, for its own code and for outside
contributions accepted under the [Contributor License Agreement](CLA.md).
Parts under other licences bind everyone, the holder included.

## Names and logos

The licence covers the code, not the ZeroBandwidth names and logos or the
characters Zero and Bandwidth. See [TRADEMARKS.md](TRADEMARKS.md).

## Status of these documents (2026-12-13)

| Document | Status |
| --- | --- |
| [LICENSE](LICENSE) | Final: the unmodified GNU AGPL v3 text. |
| LICENSING.md, [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md), [MODEL-LICENSES.md](MODEL-LICENSES.md) | Complete for the current tree. The model table is dated; licences change. |
| [NOTICE](NOTICE) | Final: David L. Eierdam is the copyright holder. |
| [COMMERCIAL-LICENSING.md](COMMERCIAL-LICENSING.md) | Strategy for later: no commercial licence is offered for now. |
| [TRADEMARKS.md](TRADEMARKS.md) | Names David L. Eierdam; no registration is claimed. |
| [CLA.md](CLA.md) | Draft pending legal review; not in force. |
| CONTRIBUTING.md | Kept in the official repository; its licence section is drafted and not yet published. |

Until the CLA is final, outside code contributions are not accepted. Issues,
discussions and bug reports are welcome. No commercial licence is offered for
now.
