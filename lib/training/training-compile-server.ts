import "server-only";

import { createHash } from "node:crypto";
import path from "node:path";
import { activeTrainingJob } from "@/lib/projects/gpu-job-store";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { captionCarriesTrigger } from "@/lib/training/training-contract";
import { ltxBucketPlan, ltxMediaOf } from "@/lib/training/ltx-buckets";
import { parsePreviewPlan, previewCost, previewSamplerFor, previewSteps, type PreviewPlan, type PreviewRefusal } from "@/lib/training/training-preview-plan";
import { trainingRecipe } from "@/lib/training/training-recipes";
import { trainerBackend, trainersDir } from "@/lib/training/trainer-backends";
import { RUN_ID_PLACEHOLDER, trainingRunsDir } from "@/lib/training/training-run-files";
import { readTrainingSetSnapshot } from "@/lib/training/training-set-store";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";

/**
 * THE DRY COMPILE (Training Studio B13, issue #181): what a Start WOULD
 * freeze and write, read and computed, with nothing written and nothing
 * started. `GET /api/training/compile?setId=&recipeId=&plan=<base64url JSON>`.
 *
 * It answers:
 *   - the exact ai-toolkit config the run folder would hold, with the run's
 *     own folder name standing as "{runId}" (a run id is only drawn at
 *     Start), and the SHA-256 of that text: a run's recorded
 *     `configTemplateSha256` (its config with its own id put back as
 *     "{runId}") equals it when the run compiled the same set, recipe and
 *     plan;
 *   - the preview plan as it would be frozen, with its digest;
 *   - every refusal a Start would give, each in its own words (a Start stops
 *     at the first; this lists them all);
 *   - each config field's value, where the house value came from (the
 *     vendor's recipe, G0's own config, or ai-toolkit's default), and whether
 *     G0 RAN with that value ("measured here" means only that: G0 trained 30
 *     steps with it on this machine and it did not fail);
 *   - the previews' cost, as arithmetic until a run measures it.
 */

/**
 * The config ai-toolkit printed at the start of G0's x121 rung (its own dump,
 * ~/work/zb-studio/trainers/smoke-ladder/results/ladder-20260928-073107/
 * aitk-int8.x121.train.log on the Spark), the fields the recipes share with
 * it. num_frames was 1, 49 and 121 on the three rungs.
 */
const G0_CONFIG: Readonly<Record<string, unknown>> = Object.freeze({
  "trigger_word": null,
  "network.linear": 32,
  "network.linear_alpha": 32,
  "network.transformer_only": true,
  "network.network_kwargs.only_if_contains": [".attn1.to_q", ".attn1.to_k", ".attn1.to_v", ".attn1.to_out.0", ".attn2.to_q", ".attn2.to_k", ".attn2.to_v", ".attn2.to_out.0", ".ff.net.0.proj", ".ff.net.2"],
  "save.dtype": "bf16",
  "save.save_every": 100000,
  "train.batch_size": 1,
  "train.steps": 30,
  "train.gradient_accumulation": 1,
  "train.gradient_checkpointing": true,
  "train.noise_scheduler": "flowmatch",
  "train.timestep_type": "weighted",
  "train.optimizer": "adamw",
  "train.optimizer_params.weight_decay": 0.0001,
  "train.lr": 0.0001,
  "train.dtype": "bf16",
  "train.cache_text_embeddings": true,
  "train.disable_sampling": true,
  "train.skip_first_sample": true,
  "train.audio_loss_multiplier": 0,
  "train.loss_type": "mse",
  "model.qtype": "convrot8",
  "model.qtype_te": "convrot8",
  "model.low_vram": false,
  "model.layer_offloading": false,
  "dataset.resolution": [723],
  "dataset.caption_dropout_rate": 0.05,
  "dataset.flip_x": false,
  "dataset.do_audio": false,
  "dataset.num_repeats": 1,
  "sample.width": 960,
  "sample.height": 544,
});
const G0_FRAMES = Object.freeze([1, 49, 121]);

export type CompileFieldSource = "vendor" | "g0-config" | "ai-toolkit-default" | "studio";

/**
 * Where a house value came from, and a note when it is not obvious:
 *   vendor              Lightricks' single-character recipe (about 1,000 steps at
 *                       LR 1-1.5e-4, a checkpoint every 250; research-ltx-trainer §3-4);
 *   g0-config           the config G0 ran (above);
 *   ai-toolkit-default  ai-toolkit's own default for that key (config_modules.py);
 *   studio              a choice this build made (the Training Studio spec), named in the note.
 */
function fieldSource(dotted: string, value: unknown): { readonly source: CompileFieldSource; readonly note: string | null } {
  if (dotted === "train.steps") return value === 1000 ? { source: "vendor", note: "about 1,000 steps (research-ltx-trainer §3-4)" } : { source: "g0-config", note: "the smoke's 30, as G0 ran" };
  if (dotted === "train.lr") return { source: "vendor", note: "LR 1-1.5e-4 (research-ltx-trainer §3-4); G0 ran 1e-4" };
  if (dotted === "save.save_every") {
    if (value === 250) return { source: "vendor", note: "a checkpoint every 250 (research-ltx-trainer §3-4)" };
    if (value === 100) return { source: "studio", note: "every 100: a stop keeps at most 100 steps and the strip gets 11 columns (spec B7)" };
    return { source: "studio", note: "the smoke's cadence, to see a stop and a resume in minutes" };
  }
  if (dotted === "sample.sample_every") return { source: "studio", note: "the recipe's save interval times the preview density (spec B6)" };
  if (dotted === "sample.guidance_scale") return { source: "studio", note: "3.0, the Lab dev lanes' stage-1 CFG (docs/LTX_2_5_REFERENCE.md:87); ai-toolkit's default is 7" };
  if (dotted === "sample.sample_steps") return { source: "ai-toolkit-default", note: "20, ai-toolkit's default" };
  if (dotted === "sample.format") return { source: "studio", note: "png, lossless, so a difference view never sees JPEG noise; ai-toolkit's default is jpg" };
  if (dotted === "sample.neg") return { source: "studio", note: "no negative words" };
  return { source: "g0-config", note: null };
}

/**
 * An ltx-trainer config's fields, each with where its value comes from. "vendor" names the vendor's shipped
 * configs or docs (LTX-2 v1.6.2: configs/t2v_lora.yaml, configs/v2v_ic_lora.yaml, docs/configuration-reference.md);
 * "studio" a choice this build made. Nothing here was measured on the Spark: G0 ran ai-toolkit only.
 */
const LTX_FIELD_SOURCES: readonly (readonly [string, CompileFieldSource, string | null])[] = [
  ["training_strategy.training_mode", "vendor", "LoRA, the vendor's default"],
  ["training_strategy.lora.rank", "vendor", "32, the vendor's example configs"],
  ["training_strategy.lora.alpha", "vendor", "equal to the rank, as the vendor's configs set it"],
  ["training_strategy.lora.target_modules", "vendor", "the vendor's video-only list (configs/v2v_ic_lora.yaml), the key set of Lightricks' Slow-Motion LoRA"],
  ["training_strategy.quantization", "studio", "none: the BF16 dev transformer, unquantized (the vendor's standard config; the Spark's pool holds it)"],
  ["training_strategy.data.resolution_buckets", "studio", "fitted to the set: one bucket per shape it holds, sides a multiple of 32 at about 960x544's pixels (the vendor's example bucket), because the vendor scales each item to cover its nearest bucket and crops the middle (media.py); a fixed 960x544 cut run 1ff05283's portrait stills to headless torsos"],
  ["training_strategy.data.lora_trigger", "studio", "null: the artist types the trigger into every caption, and nothing is prepended"],
  ["training_strategy.optimizer.learning_rate", "vendor", "1e-4, the vendor's configs"],
  ["training_strategy.optimizer.scheduler_type", "vendor", "linear, the vendor's configs"],
  ["training_strategy.optimizer.gradient_checkpointing", "vendor", null],
  ["training_strategy.timestep_sampling.timestep_sampling_mode", "vendor", "\"recommended for LTX-2 models\""],
  ["optimization.steps", "studio", "the recipe's steps"],
  ["optimization.mixed_precision_mode", "vendor", "bf16"],
  ["checkpoints.interval", "studio", "the recipe's save interval"],
  ["checkpoints.keep_last_n", "studio", "-1: every checkpoint kept, with its resume state"],
  ["validation.interval", "studio", "the preview plan's density"],
  ["training_strategy.validation.inference_steps", "studio", "the preview house's steps"],
  ["training_strategy.validation.video_cfg_scale", "studio", "the preview house's CFG"],
];

function ltxCompileFields(json: Readonly<Record<string, unknown>>): CompileField[] {
  const trainer = json.trainer as Record<string, unknown>;
  return LTX_FIELD_SOURCES.map(([dotted, source, note]) => {
    const value = leaf(trainer, dotted);
    return { path: dotted, value, house: value, source, note, measuredHere: null, g0: null };
  });
}

export interface CompileField {
  readonly path: string;
  readonly value: unknown;
  /** In this pass the fields are read-only, so the house value is the value. */
  readonly house: unknown;
  readonly source: CompileFieldSource;
  readonly note: string | null;
  /** G0 trained with exactly this value (30 steps, the studio down); null when G0 never ran the key (it never sampled). */
  readonly measuredHere: boolean | null;
  readonly g0: unknown;
}

export interface TrainingCompile {
  readonly setId: string;
  readonly recipeId: string;
  readonly setDigest: string | null;
  readonly config: Readonly<Record<string, unknown>> | null;
  readonly configSha256: string | null;
  readonly runIdPlaceholder: string;
  readonly previewPlan: PreviewPlan | null;
  readonly previewPlanDigest: string | null;
  readonly previewSteps: readonly number[];
  readonly previewCost: ReturnType<typeof previewCost> | null;
  readonly refusals: readonly { readonly code: string; readonly message: string; readonly itemId?: string; readonly cellIndex?: number }[];
  readonly fields: readonly CompileField[];
}

function equal(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function leaf(object: unknown, dotted: string): unknown {
  let value: unknown = object;
  for (const key of dotted.split(".")) {
    if (!value || typeof value !== "object") return undefined;
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}

/** Decode `plan=` (base64url JSON), or say why not. Absent: no plan. */
export function decodePlanParam(value: string | null): { readonly plan: unknown; readonly refusal: PreviewRefusal | null } {
  if (value === null || value === "") return { plan: undefined, refusal: null };
  try {
    return { plan: JSON.parse(Buffer.from(value, "base64url").toString("utf8")), refusal: null };
  } catch {
    return { plan: undefined, refusal: { code: "preview-plan", message: "plan= is not base64url JSON." } };
  }
}

export function compileTrainingRun(input: { readonly setId: string; readonly recipeId: string; readonly plan: unknown }): TrainingCompile {
  const refusals: TrainingCompile["refusals"][number][] = [];
  if (currentRuntimePolicy().id !== "dgx-spark") refusals.push({ code: "training-host", message: "Training runs only on the DGX Spark (host scope, issue #181)." });
  const recipe = trainingRecipe(input.recipeId);
  if (!recipe) refusals.push({ code: "training-recipe", message: "Pick one of the listed recipes." });
  const backend = recipe ? trainerBackend(recipe.backend) : null;
  if (recipe && (!backend || backend.status !== "built")) refusals.push({ code: "training-backend", message: backend?.notBuiltReason ?? "That trainer is not built." });
  const frozen = readTrainingSetSnapshot(input.setId);
  if (!frozen) refusals.push({ code: "training-set-missing", message: "No such training set." });
  if (activeTrainingJob()) refusals.push({ code: "training-active", message: "A training run is already queued or training; one runs at a time." });

  const train = frozen ? frozen.snapshot.items.filter((item) => item.role === "train") : [];
  if (frozen && train.length === 0) refusals.push({ code: "training-empty", message: "The set has no item marked train." });
  for (const item of train) {
    if (!captionCarriesTrigger(item.caption, frozen!.snapshot.trigger)) {
      refusals.push({ code: "training-trigger", message: `Item ${item.position}'s caption does not carry the trigger "${frozen!.snapshot.trigger}". Type it into the caption; the Cockpit never adds it.` });
    }
  }
  const clips = train.filter((item) => item.kind === "take-clip");
  const stills = train.filter((item) => item.kind !== "take-clip");
  if (recipe && clips.length && !recipe.clipFrames) {
    refusals.push({ code: "training-recipe", message: `${recipe.label} trains stills only; the set marks ${clips.length} clip(s) to train. Mark them held out, or pick a clips recipe.` });
  }
  const parsed = frozen
    ? parsePreviewPlan(input.plan, { trigger: frozen.snapshot.trigger, trainCaptions: train.map((item) => item.caption) })
    : { plan: null, refusals: [] as readonly PreviewRefusal[] };
  refusals.push(...parsed.refusals);
  const plan = parsed.plan;
  if (plan && recipe && plan.sampler !== previewSamplerFor(recipe.backend)) {
    refusals.push({ code: "preview-house", message: `${recipe.label} draws its previews with ${previewSamplerFor(recipe.backend)}; the plan names another trainer's sampler.` });
  }

  if (recipe?.backend === "ltx-trainer" && frozen) {
    const fitted = ltxBucketPlan([...stills, ...(recipe.clipFrames ? clips : [])].map(ltxMediaOf), { still: recipe.stillFrames, clip: recipe.clipFrames });
    refusals.push(...fitted.refusals);
  }

  let config: Readonly<Record<string, unknown>> | null = null;
  let configSha256: string | null = null;
  let fields: CompileField[] = [];
  if (recipe && backend && backend.status === "built") {
    const install = backend.install(trainersDir());
    const runDir = path.join(trainingRunsDir(), RUN_ID_PLACEHOLDER);
    const compiled = backend.config({
      install, recipe, runDir,
      stillsDir: stills.length || !frozen ? path.join(runDir, "dataset", "stills") : null,
      clipsDir: clips.length && recipe.clipFrames ? path.join(runDir, "dataset", "clips") : null,
      previewPlan: plan,
      media: train.map(ltxMediaOf),
    });
    config = compiled.json;
    // The same text the run folder's config.json is written as (materializeTrainingRun).
    configSha256 = createHash("sha256").update(JSON.stringify(compiled.json, null, 1)).digest("hex");
    if (recipe.backend === "ltx-trainer") {
      fields = ltxCompileFields(compiled.json);
    } else {
    const processConfig = ((compiled.json.config as Record<string, unknown>).process as Record<string, unknown>[])[0];
    const datasets = (processConfig.datasets as Record<string, unknown>[]) ?? [];
    fields = Object.keys(G0_CONFIG).flatMap((dotted): CompileField[] => {
      const g0 = G0_CONFIG[dotted];
      if (dotted.startsWith("dataset.")) {
        const key = dotted.slice("dataset.".length);
        return datasets.map((dataset, index) => ({ path: `datasets[${index}].${key}`, value: dataset[key], house: dataset[key], ...fieldSource(dotted, dataset[key]), measuredHere: equal(dataset[key], g0), g0 }));
      }
      const value = leaf(processConfig, dotted);
      return [{ path: dotted, value, house: value, ...fieldSource(dotted, value), measuredHere: equal(value, g0), g0 }];
    });
    fields.push(...datasets.map((dataset, index): CompileField => ({
      path: `datasets[${index}].num_frames`, value: dataset.num_frames, house: dataset.num_frames, source: "g0-config", note: "G0 ran 1, 49 and 121",
      measuredHere: G0_FRAMES.includes(Number(dataset.num_frames)), g0: [...G0_FRAMES],
    })));
    const sample = processConfig.sample as Record<string, unknown>;
    if (sample.samples) {
      // G0 never sampled: every preview field is unmeasured here.
      for (const key of ["sample_every", "guidance_scale", "sample_steps", "format", "neg"]) {
        if (key in sample) fields.push({ path: `sample.${key}`, value: sample[key], house: sample[key], ...fieldSource(`sample.${key}`, sample[key]), measuredHere: null, g0: null });
      }
    }
    }
  }
  return Object.freeze({
    setId: input.setId,
    recipeId: input.recipeId,
    setDigest: frozen?.digest ?? null,
    config,
    configSha256,
    runIdPlaceholder: RUN_ID_PLACEHOLDER,
    previewPlan: plan,
    previewPlanDigest: plan ? stableJsonSha256(plan) : null,
    previewSteps: recipe ? previewSteps(plan, recipe) : Object.freeze([]),
    previewCost: recipe && plan ? previewCost(plan, recipe) : null,
    refusals: Object.freeze(refusals.map((refusal) => Object.freeze(refusal))),
    fields: Object.freeze(fields.map((field) => Object.freeze(field))),
  });
}
