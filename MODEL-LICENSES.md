# Model licences

ZeroBandwidth Studio contains **no model weights**. The installer downloads models from their publishers onto your
machine, and a few checking tools fetch theirs on first use. Each model keeps its publisher's licence, which binds you
as the person who downloads and runs it. The Studio's own licence ([LICENSING.md](LICENSING.md)) does not cover any
model, and the copyright holder cannot license a model to you.

The table states each licence as its publisher declared it when checked on **2026-12-02** (the LTX-2.x agreement was
re-read on 2026-12-06 and is unchanged: Lightricks/LTX-2 `LICENSE-2_x`, Git blob `3f685b62`). Licences change; read the
current terms at the source before you rely on them, and especially before any commercial use.

| Models | Used for | Licence | Commercial use |
| --- | --- | --- | --- |
| **LTX-2.5** from Lightricks: the transformers, the Gemma-based text encoder shipped in the LTX-2.5 repository, the video and audio VAEs, the upscalers, the duration head, and the LoRAs and IC-LoRAs Lightricks publishes for it (Ingredients, Slow Motion Control, Cinemagraph, Clean Plate, Colorization, Day To Night, Deblur, Decompression, Pixel Spatial Upscaler, Water Simulation) | Every clip; Lab effects; LoRA training bases | [LTX-2.x Community License Agreement](third-party-licenses/LTX-2.x-Community-License.txt) (August 11, 2026, amended November 11, 2026). Gated: you accept it on Hugging Face yourself. | Conditional, see below |
| Multiple-Subject-Reference LoRA V1 (LiconStudio) | Multi-subject reference shots | Apache-2.0 on its card; trained on LTX-2.5, so the LTX-2.x terms for Derivatives may also apply | Treat as LTX-2.x |
| Z-Image Turbo and Z-Image (Tongyi-MAI), FLUX.2 klein 4B and base 4B (Black Forest Labs), Qwen-Image-Edit 2511 and Qwen-Image 2512, their Qwen text encoders and VAEs, Gemma 4 E2B (Comfy-Org repackages) | Stills, keyframe edits, sketch arms | Apache-2.0 | Yes, with notices |
| Qwen3 4B Instruct, Qwen3-VL 8B Instruct and Qwen3.6 35B-A3B (unsloth GGUF builds) | The Director's chat, vision and planning models | Apache-2.0 | Yes, with notices |
| Kokoro-82M | Voice Designer (optional) | Apache-2.0 | Yes, with notices |
| EasyOCR detection and recognition models | Text-in-frame check | Apache-2.0 (repository; no separate weight licence stated) | Yes, per repository terms |
| Demucs `htdemucs` (Meta) | Beat tracking from the drum stem | MIT | Yes, with notice |
| Depth Anything 3 `DA3-BASE` (ByteDance Seed; weights `depth-anything/DA3-BASE` and source `ByteDance-Seed/depth-anything-3`, both pinned in `forensics-server/providers/da3_base/da3-base-lock.json`) | Forensics Lab learned geometry (DGX Spark only) | Apache-2.0 (model card and repository LICENSE) | Yes, with notices |

## The LTX-2.x agreement

It carries the most conditions. Read it in full. Among them:

- **Revenue threshold.** An entity with annual revenues of at least US$10,000,000, affiliates included, needs a paid
  licence from Lightricks for any use beyond the agreement's non-commercial purposes (section 2.1).
- **Use restrictions (Attachment A and Lightricks' Acceptable Use Policy)** apply to the models and to what you make
  with them: among them, content you publish must disclose that it is machine generated, no one may be impersonated
  without consent, and the models may not be used in a product that competes with Lightricks' commercial offerings
  without a separate licence.
- **Competing products (Attachment A, item 20).** LTX-2.x may not be used in a product, service or application that
  directly competes with Lightricks' commercial products or services, or is designed to replace them, without a
  separate commercial licence from Lightricks. This binds whoever uses the model. Downloading it yourself, or treating
  it as an optional component, does not change that. Whether a given use of the Studio falls under this item is a
  question for Lightricks or your own counsel; the Studio's licences cannot answer it.
- **Provenance features stay on.** Watermarking, content-provenance and disclosure features must be kept, including in
  software through which the model runs (section 6).
- **Derivatives.** A LoRA you train on LTX-2.5 is a Derivative. If you share it, you share it under this agreement,
  with Attachment A and change notices (sections 3 and 4).
- **Output.** Lightricks claims no rights in output, but output remains bound by the use restrictions.
- Breach ends the licence automatically. Disputes go to arbitration in New York.

## What you are responsible for

- Accepting each gated model's agreement on its publisher's page, with your own account.
- Checking that your use, commercial or not, fits each model's terms. The Studio does not check this for you.
- Keeping the disclosure and provenance features the Studio and the models provide.
