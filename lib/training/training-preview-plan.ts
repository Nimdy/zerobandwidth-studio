/**
 * THE PREVIEW PLAN (Training Studio B6/B8, issue #181). Client-safe and pure.
 *
 * "Show me her appearing": at every save point the trainer draws the artist's
 * JUDGING WORDS again with the same seeds, with ai-toolkit's OWN sampler,
 * inside the run. A preview is a DEPICTION drawn by the trainer's sampler (one
 * stage of dev with CFG and STG at 960x544), never a Lab take, and it is not
 * judged. The plan is frozen into the Training Run at Start, with its digest,
 * and becomes the sample block of ai-toolkit's config; nothing composes,
 * prepends or appends a word of it (trigger_word stays null).
 *
 * What ai-toolkit does with it (ecee894, read on the Spark 2026-09-28):
 *   - samples BEFORE the loop at step 0 when skip_first_sample is false and
 *     the run is fresh (BaseSDTrainProcess.py 2472-2476), never on a resume;
 *   - in the loop at a step S that is not the launch's first, when
 *     S % sample_every == 0, right AFTER that step's save (2701-2730);
 *   - after the loop, after the final save, whenever sampling is on
 *     (2813-2816): the strip's last column;
 *   - reads each prompt through GenerateImageConfig._process_prompt_string,
 *     which STRIPS it and reads everything after a "--" as a flag
 *     (config_modules.py), both when it caches the prompt embeddings before
 *     the text encoder is unloaded (SDTrainer.py cache_sample_prompts) and when
 *     it samples: so a prompt with "--" in it, or with spaces around it, would
 *     not reach the sampler as typed, and is refused here;
 *   - takes a seed of -1 as "pick a random one" (GenerateImageConfig): a
 *     preview seed is a fixed, non-negative integer.
 */

import { captionCarriesTrigger } from "@/lib/training/training-contract";
import type { TrainingRecipe } from "@/lib/training/training-recipes";
import { previewStillSeconds, PREVIEW_STILL_ARITHMETIC } from "@/lib/training/training-rates";

export const PREVIEW_DENSITIES = ["every", "every-other", "ends", "off"] as const;
export type PreviewDensity = (typeof PREVIEW_DENSITIES)[number];

export const PREVIEW_PURPOSES = ["held-out", "bleed", "memorization"] as const;
export type PreviewPurpose = (typeof PREVIEW_PURPOSES)[number];

export const PREVIEW_MAX_CELLS = 8;
export const PREVIEW_PROMPT_MAX = 1_000;
export const PREVIEW_LABEL_MAX = 40;
export const PREVIEW_SEED_MAX = 2 ** 32 - 1;

/**
 * What every preview is drawn at in this pass (the Advanced fields are read-only). Every value is
 * stored in the plan a run freezes, so a change here moves only new plans: a stopped run resumes on
 * its own frozen plan and a byte-equal config.
 *
 * NINE FRAMES, NOT ONE (2026-09-29, MEASURED_REFERENCE §8cj). The first preview plans drew ONE frame
 * and LTX 2.5 ignored the judging words at 3 of the 7 seeds tried (a man in an orange hoodie in a
 * forest for "hbandwidth stands in a dark server corridor"; the owner saw it in the smoke run's
 * strip). The same seeds, prompts and model at 9 frames followed the words every time, and turning
 * the STG or modality guidance off did not. So a preview is a 9-frame clip (ai-toolkit writes an
 * mp4), and the supervisor records its frame 0 as the still every view shows.
 */
export const PREVIEW_HOUSE = Object.freeze({
  width: 960,
  height: 544,
  frames: 9,
  steps: 20,
  guidance: 3.0,
  sampler: "ai-toolkit ltx2.5 · dev INT8 ConvRot + this LoRA @1.0 · CFG 3 + STG 1.0 + modality 3.0 · rescale 0.7 · 9 frames, frame 0 shown",
});

/**
 * HOW EACH TRAINER DRAWS A PREVIEW, in the words the run shows under its strip (2026-11-13). The same size, frames,
 * steps and CFG either way; ai-toolkit's ltx2.5 sampler and ltx-trainer's validation both add STG and rescale. A
 * plan carries the label of the trainer that will draw it, and compile refuses one that names the other.
 */
export const PREVIEW_SAMPLERS = Object.freeze({
  "ai-toolkit": PREVIEW_HOUSE.sampler,
  "ltx-trainer": "ltx-trainer 1.6.2 validation · dev BF16 + this LoRA @1.0 · CFG 3 + STG 1.0 (block 28) · rescale 0.7 · 9 frames, frame 0 shown",
} as const);

export function previewSamplerFor(backend: keyof typeof PREVIEW_SAMPLERS): string {
  return PREVIEW_SAMPLERS[backend];
}

export interface PreviewCell {
  /** Its position in the sample list: ai-toolkit names each still "<ms>__<step>_<index>". */
  readonly index: number;
  readonly prompt: string;
  readonly seed: number;
  readonly label: string;
  readonly purpose: PreviewPurpose;
  /** Where the words came from: typed by the artist, or copied from a Lab take's bound prompt. */
  readonly source: string;
}

export interface PreviewPlan {
  readonly version: 1;
  readonly density: PreviewDensity;
  /** Draw the untrained model first (step 0) so every column compares to it. */
  readonly step0: boolean;
  readonly width: number;
  readonly height: number;
  readonly frames: number;
  readonly steps: number;
  readonly guidance: number;
  readonly sampler: string;
  readonly cells: readonly PreviewCell[];
}

export interface PreviewRefusal {
  readonly code: string;
  readonly message: string;
  readonly cellIndex?: number;
}

/** A plan's density as ai-toolkit's sample_every: a multiple of the recipe's save interval, or null when previews are off. */
export function previewSampleEvery(plan: Pick<PreviewPlan, "density">, checkpointEvery: number): number | null {
  switch (plan.density) {
    case "every": return checkpointEvery;
    case "every-other": return checkpointEvery * 2;
    // No step is a multiple of a million in a 1,000-step run: only step 0 and the end are drawn.
    case "ends": return 1_000_000;
    default: return null;
  }
}

export function previewsOn(plan: PreviewPlan | null | undefined): plan is PreviewPlan {
  return Boolean(plan && plan.density !== "off" && plan.cells.length > 0);
}

/**
 * The steps ai-toolkit will sample, in order: 0 (a fresh run with step0),
 * every multiple of sample_every after the launch's first step and before the
 * last, and the last. `fromStep` is the step a launch starts at (a resume
 * starts at its checkpoint's step and never samples it again).
 */
export function previewSteps(plan: PreviewPlan | null | undefined, recipe: Pick<TrainingRecipe, "steps" | "checkpointEvery">, fromStep = 0): readonly number[] {
  if (!previewsOn(plan)) return Object.freeze([]);
  const every = previewSampleEvery(plan, recipe.checkpointEvery);
  const out: number[] = [];
  if (plan.step0 && fromStep <= 1) out.push(0);
  if (every) for (let step = every; step < recipe.steps; step += every) if (step > fromStep) out.push(step);
  out.push(recipe.steps);
  return Object.freeze(out);
}

/** What the supervisor needs: how many cells a point holds and which steps are preview steps (a checkpoint stop waits for them). */
export function previewSupervisorSpec(plan: PreviewPlan | null | undefined, recipe: Pick<TrainingRecipe, "checkpointEvery">): { readonly cells: number; readonly sampleEvery: number | null; readonly step0: boolean; readonly final: boolean } | null {
  if (!previewsOn(plan)) return null;
  return Object.freeze({ cells: plan.cells.length, sampleEvery: previewSampleEvery(plan, recipe.checkpointEvery), step0: plan.step0, final: true });
}

/**
 * The part of ai-toolkit's config the plan decides: train.disable_sampling,
 * skip_first_sample and force_first_sample, and the sample block. With no
 * plan (or previews off) it is EXACTLY what a run wrote before previews
 * existed, so a stopped run of that time still resumes on a byte-equal
 * config. No first_sample block, ever: ai-toolkit indexes its cached prompt
 * embeddings by the regular sample list, so a different first list would be
 * drawn with the wrong words (base_model.py 609-611).
 */
export function aitkSampleConfig(plan: PreviewPlan | null | undefined, recipe: Pick<TrainingRecipe, "checkpointEvery">): {
  readonly train: { readonly disable_sampling: boolean; readonly skip_first_sample: boolean; readonly force_first_sample: false };
  readonly sample: Readonly<Record<string, unknown>>;
} {
  if (!previewsOn(plan)) {
    return {
      train: { disable_sampling: true, skip_first_sample: true, force_first_sample: false },
      sample: { sampler: "flowmatch", sample_every: 100000, prompts: [], num_frames: 1, fps: 24, width: 960, height: 544 },
    };
  }
  return {
    train: { disable_sampling: false, skip_first_sample: !plan.step0, force_first_sample: false },
    sample: {
      sampler: "flowmatch",
      sample_every: previewSampleEvery(plan, recipe.checkpointEvery),
      width: plan.width,
      height: plan.height,
      num_frames: plan.frames,
      fps: 24,
      format: "png",
      guidance_scale: plan.guidance,
      sample_steps: plan.steps,
      walk_seed: false,
      network_multiplier: 1.0,
      neg: "",
      samples: plan.cells.map((cell) => ({ prompt: cell.prompt, seed: cell.seed })),
    },
  };
}

/* ------------------------------------------------------------ refusals */

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** Does a bleed prompt hold the trigger anywhere, in any case (the encoder reads sub-words, so "bndwx" counts)? */
export function promptHoldsTrigger(prompt: string, trigger: string): boolean {
  return trigger.length > 0 && prompt.toLowerCase().includes(trigger.toLowerCase());
}

/**
 * Read a plan from a request body, or say why not. Everything the server will
 * store is checked here: the shape, the house values, and every cell against
 * the set it trains (its trigger and its train captions). Returns the plan
 * with exactly the fields the server stores.
 */
export function parsePreviewPlan(value: unknown, set: { readonly trigger: string; readonly trainCaptions: readonly string[] }): { readonly plan: PreviewPlan | null; readonly refusals: readonly PreviewRefusal[] } {
  const refusals: PreviewRefusal[] = [];
  if (value === undefined || value === null) return { plan: null, refusals: Object.freeze([]) };
  if (!isRecord(value)) return { plan: null, refusals: Object.freeze([{ code: "preview-plan", message: "A preview plan is an object." }]) };
  if (value.version !== 1) refusals.push({ code: "preview-plan", message: "A preview plan is version 1." });
  const density = value.density;
  if (typeof density !== "string" || !(PREVIEW_DENSITIES as readonly string[]).includes(density)) {
    refusals.push({ code: "preview-density", message: "Previews are drawn at every save point, every other one, at the start and end, or not at all." });
  }
  if (typeof value.step0 !== "boolean") refusals.push({ code: "preview-plan", message: "Say whether the untrained model is drawn first (step0)." });
  if (!(Object.values(PREVIEW_SAMPLERS) as readonly unknown[]).includes(value.sampler)) {
    refusals.push({ code: "preview-house", message: `Previews are drawn by the trainer's own sampler (${Object.values(PREVIEW_SAMPLERS).join("; or ")}); another is not offered yet.` });
  }
  for (const key of ["width", "height", "frames", "steps", "guidance"] as const) {
    if (value[key] !== PREVIEW_HOUSE[key]) {
      refusals.push({ code: "preview-house", message: `Previews are drawn at ${key} ${PREVIEW_HOUSE[key]} in this pass; changing it is not offered yet.` });
    }
  }
  const rawCells = Array.isArray(value.cells) ? value.cells : null;
  if (!rawCells) refusals.push({ code: "preview-plan", message: "A preview plan lists its cells." });
  const cells: PreviewCell[] = [];
  /*
   * Previews OFF draws nothing (aitkSampleConfig disables sampling), so its cells are neither checked nor stored:
   * a judging cell still without the trigger cannot refuse a run that will never sample it.
   */
  if (rawCells && density !== "off") {
    if (rawCells.length > PREVIEW_MAX_CELLS) {
      refusals.push({ code: "preview-cells-max", message: `At most ${PREVIEW_MAX_CELLS} preview cells: every cell is another still at every point.` });
    }
    if (density !== "off" && rawCells.length === 0) {
      refusals.push({ code: "preview-cells-none", message: "Previews are on, but no cell says what to draw. Add your judging words, or turn previews off." });
    }
    const captions = new Set(set.trainCaptions);
    rawCells.forEach((raw, position) => {
      const at = (message: string, code: string) => refusals.push({ code, message: `Cell ${position + 1}: ${message}`, cellIndex: position });
      if (!isRecord(raw)) {
        at("a cell is an object.", "preview-cell");
        return;
      }
      if (raw.index !== position) at("cells are numbered 0, 1, 2 in order; ai-toolkit names each still by its place in the list.", "preview-cell-index");
      const prompt = typeof raw.prompt === "string" ? raw.prompt : "";
      if (!prompt.trim()) at("it has no words.", "preview-empty");
      else if (prompt !== prompt.trim()) at("it has spaces or line breaks around it, and ai-toolkit strips them, so the sampler would read other bytes than these. Remove them.", "preview-space");
      if (prompt.includes("--")) at("ai-toolkit reads everything after \"--\" in a sample prompt as a flag (width, seed, steps...), so these words would not reach the sampler as typed. Remove the \"--\".", "preview-flag");
      if (prompt.length > PREVIEW_PROMPT_MAX) at(`the words are at most ${PREVIEW_PROMPT_MAX} characters.`, "preview-long");
      const seed = raw.seed;
      if (typeof seed !== "number" || !Number.isInteger(seed) || seed < 0 || seed > PREVIEW_SEED_MAX) {
        at(`a seed is a whole number from 0 to ${PREVIEW_SEED_MAX}; ai-toolkit would pick a random one for -1, and a preview's seed is fixed.`, "preview-seed");
      }
      const purpose = raw.purpose;
      if (typeof purpose !== "string" || !(PREVIEW_PURPOSES as readonly string[]).includes(purpose)) {
        at("a cell is held-out, bleed or memorization.", "preview-purpose");
      } else if (purpose === "held-out" && !captionCarriesTrigger(prompt, set.trigger)) {
        at(`it does not carry the trigger "${set.trigger}". Type it into the words yourself; nothing adds it.`, "preview-held-out-trigger");
      } else if (purpose === "bleed" && promptHoldsTrigger(prompt, set.trigger)) {
        at(`a "without the word" cell must not hold "${set.trigger}" anywhere: it shows whether the adapter paints her where she was not asked for.`, "preview-bleed-trigger");
      } else if (purpose === "memorization" && !captions.has(prompt)) {
        at("a memorization cell is one train caption, byte for byte; these words are not one of them.", "preview-memorization-caption");
      }
      const label = typeof raw.label === "string" ? raw.label : "";
      if (label.length > PREVIEW_LABEL_MAX || /[\r\n]/.test(label)) at(`a label is one line of at most ${PREVIEW_LABEL_MAX} characters.`, "preview-label");
      const source = typeof raw.source === "string" ? raw.source : "";
      /* "suggested:<id>": words the artist chose from the Lab Prompt's recorded suggestions (lab_text_runs), 2026-11-12. */
      if (source !== "typed" && !/^(?:from-take|suggested):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(source)) {
        at("a cell's source is \"typed\", \"from-take:<Lab Run id>\" or \"suggested:<Lab text run id>\".", "preview-source");
      }
      cells.push(Object.freeze({
        index: position,
        prompt,
        seed: typeof seed === "number" ? seed : -1,
        label,
        purpose: (purpose as PreviewPurpose) ?? "held-out",
        source,
      }));
    });
  }
  if (refusals.length) return { plan: null, refusals: Object.freeze(refusals.map((refusal) => Object.freeze(refusal))) };
  return {
    plan: Object.freeze({
      version: 1 as const,
      density: density as PreviewDensity,
      step0: value.step0 as boolean,
      width: PREVIEW_HOUSE.width,
      height: PREVIEW_HOUSE.height,
      frames: PREVIEW_HOUSE.frames,
      steps: PREVIEW_HOUSE.steps,
      guidance: PREVIEW_HOUSE.guidance,
      // One of PREVIEW_SAMPLERS (checked above); compile holds it to the recipe's trainer.
      sampler: value.sampler as string,
      cells: Object.freeze(cells),
    }),
    refusals: Object.freeze([]),
  };
}

/* ------------------------------------------------------------ cost */

export interface PreviewCost {
  readonly points: number;
  readonly stills: number;
  readonly lowS: number;
  readonly highS: number;
  /** Where the seconds a still takes came from: the spec's arithmetic, or this run's own points. */
  readonly basis: "arithmetic" | "measured";
  readonly arithmetic: string;
}

/**
 * What the previews add to a run: points x cells x seconds a still. The
 * seconds are the spec's arithmetic (unmeasured) unless a run has measured
 * its own stills, and the words say which.
 */
export function previewCost(plan: PreviewPlan | null | undefined, recipe: Pick<TrainingRecipe, "steps" | "checkpointEvery">, measuredStillS: number | null = null, fromStep = 0): PreviewCost {
  const points = previewSteps(plan, recipe, fromStep).length;
  const cells = previewsOn(plan) ? plan.cells.length : 0;
  const stills = points * cells;
  if (measuredStillS !== null && Number.isFinite(measuredStillS) && measuredStillS > 0) {
    return Object.freeze({
      points, stills, lowS: stills * measuredStillS, highS: stills * measuredStillS, basis: "measured",
      arithmetic: `${points} points × ${cells} stills × ${measuredStillS.toFixed(0)} s (this run's median still)`,
    });
  }
  const still = previewStillSeconds();
  return Object.freeze({
    points, stills, lowS: stills * still.low, highS: stills * still.high, basis: "arithmetic",
    arithmetic: `${points} points × ${cells} stills × ${still.low.toFixed(0)}–${still.high.toFixed(0)} s (${PREVIEW_STILL_ARITHMETIC.basis})`,
  });
}
