# Commercial licensing

ZeroBandwidth Studio's original code is licensed under the AGPL-3.0-only
([LICENSE](LICENSE), explained in [LICENSING.md](LICENSING.md)). The copyright
holder named in [NOTICE](NOTICE) can also license that code on separate
commercial terms, for uses that cannot meet the AGPL's obligations: for
example, shipping a modified version inside a closed-source product, or running
a modified version as a network service without offering its source to its
users.

You do not need a commercial licence to use the software under the AGPL,
commercial use included, or to publish or sell what you make with it.

## What a commercial licence can cover

Only code the copyright holder can license:

- the original code of ZeroBandwidth Studio, the Forensics Lab included;
- outside contributions accepted under the
  [Contributor License Agreement](CLA.md), which gives the holder the right to
  license them on other terms too. None is accepted until that agreement is
  final.

## What it cannot cover

- **Parts under other licences** ([THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)):
  the GPL-3.0 code derived from ComfyUI, the node packs in `comfy-nodes/` and
  the harnesses that run them, the workflow graphs under Lightricks' LTX
  community licence, and the MIT, BSD and Apache-2.0 parts. They stay under
  their own terms. A product that needs them on other terms has to replace them
  or license them from their owners. Two GPL-3.0 files sit inside the
  application: `lib/adapters/lora-keymap.ts` (the check that ComfyUI will load
  every key of a LoRA) and `lib/lab/viz/ltxav-latent-rgb.ts` (the Lab's latent
  preview colours). Both reproduce behaviour or numbers that ComfyUI publishes
  only in its source, so neither can be rewritten from documentation alone. A
  closed-source build of the application must leave both out or replace them
  with an independently developed equivalent first.
- **Models and their weights** ([MODEL-LICENSES.md](MODEL-LICENSES.md)). None is
  included. Each keeps its publisher's licence: LTX-2.5 is under the LTX-2.x
  Community License Agreement, with Lightricks' own commercial terms above its
  revenue threshold. InsightFace's non-commercial face models were removed
  from the Studio on 2026-12-06 and are no longer used.
- **The installed environment**: ComfyUI, PyTorch and the CUDA libraries, the
  trainers, the Forensics and voice tools, and anything else the installer
  fetches from its publishers.
- **The radio tracks**, which keep their own licence
  ([public/ZeroBandwidth_Radio/LICENSE.md](public/ZeroBandwidth_Radio/LICENSE.md)), and material left
  out of the public release.
- **The ZeroBandwidth names and logos and the characters Zero and Bandwidth.**
  Their use is a separate question; see [TRADEMARKS.md](TRADEMARKS.md).

## How to ask

Open an issue in this project's GitHub repository with the **Commercial
licence** issue form. The issue is public: describe your use in general terms
and leave out anything confidential. The copyright holder replies in the issue
and arranges a private conversation if one is needed. There is no licensing
email address.

This file is not an offer on any particular terms. A commercial licence exists
only once the copyright holder has agreed one with you in writing.

## A commercial licence grants no third-party rights

A commercial licence from the copyright holder covers the holder's own code
and nothing else. It does not license any model, LoRA, workflow graph, node
pack or other third-party component, and it does not settle how those
components' own terms apply to your product. In particular, a product built on
LTX-2.5 stays bound by the LTX-2.x Community License Agreement, including its
revenue threshold and its bar on use in a product that directly competes with
Lightricks' commercial offerings (Attachment A, item 20); only Lightricks can
license that.

**Status:** strategy for later. The copyright holder is David L. Eierdam
([NOTICE](NOTICE)). The immediate aim is the AGPL source release, so no
commercial licence is offered for now. When one is, it will not cover a
combination whose parts the holder lacks enough rights to license (the GPL-3.0
files, LTX-licensed material).
