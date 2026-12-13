/**
 * WHAT IS ACTUALLY LOADED, AND WHY EACH FACT MATTERS.
 *
 * A model card tells you what a model is. This tells you what THIS RIG RUNS and
 * what each number has been observed to cause — which is the part a producer,
 * and frankly a model team, cannot get anywhere else.
 *
 * Every row is read from the pinned templates and the weights on disk, not from
 * a vendor page: `templates/ltx25-*.json` names the exact file each loader
 * binds, and the sizes are the files the Spark actually opens. Where a fact has
 * a measured consequence it cites the finding, because a spec sheet nobody can
 * act on is trivia.
 *
 * THE POINT OF THE `consequence` FIELD. "cfg 1" is a number. "cfg 1, therefore
 * the negative branch cancels and a negative prompt cannot do anything —
 * measured at 0.0 pixels difference" is a fact somebody can use. Half the
 * confusion this project has paid for came from knowing the first and not the
 * second.
 */

export interface ModelFact {
  readonly label: string;
  readonly value: string;
  /** What this causes, observed. Absent means nothing has been attributed to it yet. */
  readonly consequence?: string;
  /** The finding id in the R&D register, when one exists. */
  readonly finding?: string;
  /** A counted number this fact reports, so a test can check the value rather than the sentence. */
  readonly count?: number;
}

export interface ModelFactGroup {
  readonly title: string;
  readonly note?: string;
  readonly facts: readonly ModelFact[];
}

/**
 * THE NUMBERS THAT ARE COUNTED, NOT TYPED (2026-09-26).
 *
 * This panel said "Our 32 templates" when the catalog held 35, and then 52: a
 * typed count is true on the day it is typed and wrong by the next package.
 * These are computed from the workflow catalog on the server
 * (`lib/rnd/model-fact-counts.ts`) and passed in, so the sentence moves with
 * the catalog and `tests/rnd-model-facts.test.mjs` checks the VALUE against
 * the catalog rather than the prose.
 */
export interface ModelFactCounts {
  /** Catalog entries registered as execution artifacts. */
  readonly executionTemplates: number;
  /** Of those, the ones sovereign today (compilable for execution). */
  readonly sovereignTemplates: number;
  /** Distinct LTX node classes the execution templates actually use. */
  readonly ltxNodeClassesUsed: number;
}

/**
 * Read 2026-09-20 from the Spark's own model directory and the pinned
 * templates. Sizes are `du -h` on the files ComfyUI opens. Counts are
 * computed; see `ModelFactCounts`.
 */
export function buildModelFacts(counts: ModelFactCounts): readonly ModelFactGroup[] {
  return Object.freeze([
  {
    title: "The transformer",
    note: "What the pinned two-stage template actually binds.",
    facts: [
      {
        label: "Weights",
        value: "ltx-2.5-22b-distilled-transformer-comfy-int8-convrot · 21 GB",
        consequence:
          "DISTILLED, which is why the graph runs cfg 1 — and cfg 1 is why the negative prompt slot cannot work.",
        finding: "negative-slot-dead",
      },
      {
        label: "Parameters",
        value: "22B",
      },
      {
        label: "Precision on this rig",
        value: "int8 (convrot) · 21 GB, against 40 GB for the bf16 copy",
        consequence:
          "The bf16 pair is on disk and the studio cannot hold it: under ComfyUI's --gpu-only it OOM-killed ComfyUI at load on 2026-09-14 and 2026-09-26. It finished once, under the d0 --lowvram flags, at 538 s against 284 s and with no visible gain (MEASURED_REFERENCE §8c). The guardian now refuses it by name under --gpu-only.",
      },
      {
        label: "Guidance",
        value: "cfg = 1, on both stage-1 and stage-2 guiders",
        consequence:
          "At cfg 1 classifier-free guidance collapses to the conditional prediction, so the negative branch cancels exactly. Binding a negative changed the render by 0.0 pixels at every sampled frame.",
        finding: "negative-slot-dead",
      },
    ],
  },
  {
    title: "The text encoder",
    note: "The half of the stack that decides whether your sentence is understood at all.",
    facts: [
      {
        label: "Encoder",
        value: "gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot · 15 GB",
        consequence:
          "A 12B language model reads the prompt. That is why ordinary cinematographic English lands and technical notation does not — three numeric motion asks produced one identical default because none was parsed.",
        finding: "image-numbers-motion-english",
      },
      {
        label: "bf16 copy on disk",
        value: "25 GB, unused",
      },
      {
        label: "Negative text encode",
        value: "a declared negativePrompt slot, wired to both guiders, bound on every clip",
        consequence:
          "Every clip binds the project's negative preset into it, and it is inert: both guiders run cfg 1, where the negative branch cancels exactly. Filled against empty rendered pixel-identical (§8ar). Evidence text, not a control.",
        finding: "negative-slot-dead",
      },
    ],
  },
  {
    title: "Latents and canvas",
    facts: [
      {
        label: "Video VAE",
        value: "ltx-2.5-video-vae-bf16 · a one-step diffusion decoder",
        consequence:
          "Not a plain decoder. The file carries `decoder.conv_in_x_t.weight`, so ComfyUI 0.34.0 loads it as `CausalDiffusionVAE` with an `NADiffusionDecoder` (comfy/sd.py:616-620; the Spark's copy checked by its header, 2026-09-27), which re-seeds its own noise to 0 on every decode call (na_diffusion_decoder.py:516-519). It paints texture, so any picture decoded from a model's guess is decoder output, not the guess. The plain, repeatable twin is installed beside it: ltx-2.5-video-vae-conv-bf16 (no `conv_in_x_t` key).",
      },
      {
        label: "Audio VAE",
        value: "ltx-2.5-audio-vae-bf16 · 348 MB",
        consequence:
          "LTX 2.5 makes picture and sound together, which is why a character's NAME in a clip prompt gets SUNG. The clip prompt is partly a lyric sheet.",
      },
      {
        label: "Native budget",
        value: "960 × 544 (522k px)",
        consequence:
          "Same likeness as the 2× budget on frontal two-shots, at roughly a fifth of the time.",
      },
      {
        label: "Upscaled 2× budget",
        value: "1920 × 1088 (2.09M px), two-stage",
        consequence:
          "Every IC-LoRA clip effect returns a SMALLER video than this, because the requested size is the output size.",
        finding: "effects-downscale",
      },
      {
        label: "Latent grid",
        value: "both axes must fall on /32",
        consequence:
          "1080 is not renderable — 1080/32 = 33.75 — which is why a 16:9 canvas here is 1088 tall and always has been.",
      },
    ],
  },
  {
    title: "Adapters installed",
    note: "Nine LTX IC-LoRAs on disk. Seven are offered as clip effects.",
    facts: [
      {
        label: "clean-plate",
        value: "313 MB",
        consequence: "Removes people AND rebuilds the geometry they occluded. Proven here.",
        finding: "clean-plate-works",
      },
      { label: "day-to-night", value: "313 MB", consequence: "True relight, geometry intact. Proven here." },
      { label: "deblur", value: "865 MB", consequence: "Real detail, identity-safe — but NOT a motion deblur." },
      { label: "decompression", value: "865 MB" },
      { label: "colorization", value: "865 MB", consequence: "Untested: it wants MONOCHROME input, not a re-grade." },
      { label: "water-simulation", value: "865 MB", consequence: "Adds rain and wet surfaces. Proven at 544px." },
      { label: "pixel-spatial-upscaler-x2", value: "313 MB", consequence: "Runs windowed: a long clip is cut losslessly into overlapping windows, each its own receipted Run, then joined. As a CLIP EFFECT, at the 1088 master size the effect ceiling fits 25 frames, below the 49-frame minimum window, so a 1920x1088 master is refused there; at 704 it returns a smaller picture than it was given. The Lab's Upscale tool runs it under its own measured ceiling (57,120 positions, 49 frames) and rendered a 49-frame 3840x2176 window on 2026-09-26 (lib/lab/lab-windows.ts). Corrected 2026-11-23: this said 4K had never been rendered." },
      { label: "ingredients", value: "1.3 GB" },
      { label: "cinemagraph", value: "bound by its own package", consequence: "A trained locked-off camera — the one lane that should genuinely hold still, still un-A/B'd." },
    ],
  },
  {
    title: "The rig",
    facts: [
      { label: "GPU", value: "NVIDIA GB10 (DGX Spark)" },
      { label: "Driver", value: "580.173.02" },
      { label: "Model library on disk", value: "213 GB" },
      {
        label: "LTX node classes installed",
        value: "107 (read on the Spark 2026-09-20)",
        consequence:
          `The catalog's ${counts.executionTemplates} execution templates (${counts.sovereignTemplates} sovereign) use ${counts.ltxNodeClassesUsed} distinct LTX node classes, counted from the template files. Most of the rest are correctly unused, but LTX2_NAG, the multi-prompt provider, the looping sampler and the latent-transition node are not.`,
        finding: "nag-alive-untested",
      },
      {
        label: "Execution templates in the catalog",
        value: `${counts.executionTemplates}`,
        count: counts.executionTemplates,
        consequence: `${counts.sovereignTemplates} are sovereign today; the rest are retired or unverified and cannot compile for execution.`,
      },
    ],
  },
  {
    title: "Observed cost",
    note: "Wall time on this rig, not a claim about the model.",
    facts: [
      { label: "Keyframe, 1 reference", value: "~80 s" },
      { label: "Keyframe, 3 references", value: "~160 s", consequence: "Time scales with reference count, which makes the three-reference lane cheap for what it adds." },
      { label: "Clip, native", value: "~60 s" },
      { label: "Clip, two-stage 2×", value: "200–340 s" },
      { label: "Clip, MSR two-stage 2×", value: "340–480 s" },
      { label: "Clip, 10 s at 2×", value: "~580 s", consequence: "Roughly double the 5 s cost, and 10 s is what a drone flight needs to read as flight." },
    ],
  },
]);
}
