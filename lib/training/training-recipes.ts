/**
 * TRAINING RECIPES, versioned (issue #181, Phase 2). Client-safe and pure.
 *
 * A recipe is every number a Training Run trains with: steps, how often it
 * saves, the LoRA's rank and targets, the learning rate, the frame buckets.
 * A Run records the recipe's id, version and digest, so what trained an
 * adapter is never a setting someone changed afterwards. A change of any
 * number is a new version beside the old one, never an edit in place.
 *
 * Every recipe here is one the G0 smoke ladder measured the SHAPE of on the
 * DGX Spark (2026-09-28, ai-toolkit ecee894 on the dev INT8 ConvRot
 * transformer, rank 32 attention + feed-forward, video only, 960x544): the
 * 960x544 bucket (ai-toolkit resolution 723) at 1, 49 and 121 frames. A frame
 * count, resolution or base outside that is not offered, because nothing says
 * it fits. The step counts are the vendor's single-character recipe (about
 * 1,000 steps at LR 1-1.5e-4, a checkpoint every 250, research-ltx-trainer
 * §3-4) and a 30-step smoke that proves the job end to end.
 *
 * What a recipe does NOT carry: a trigger (the set's, typed by the artist),
 * appearance words, or a trigger_word for the trainer to prepend (null, so
 * nothing is added to a caption the artist wrote).
 */

/** The ten video modules per block that Lightricks' slow-motion LoRA targets (the G0 key-name check). */
export const LTX25_VIDEO_LORA_TARGETS: readonly string[] = Object.freeze([
  ".attn1.to_q", ".attn1.to_k", ".attn1.to_v", ".attn1.to_out.0",
  ".attn2.to_q", ".attn2.to_k", ".attn2.to_v", ".attn2.to_out.0",
  ".ff.net.0.proj", ".ff.net.2",
]);

export interface TrainingRecipe {
  readonly id: string;
  readonly version: number;
  readonly label: string;
  /** What it is for, in plain words. */
  readonly purpose: string;
  readonly backend: "ai-toolkit" | "ltx-trainer";
  /** The base transformer, by the backend's name for it. */
  readonly base: "ltx25-dev-int8-convrot" | "ltx25-dev-bf16";
  readonly steps: number;
  readonly checkpointEvery: number;
  readonly rank: number;
  readonly alpha: number;
  readonly learningRate: number;
  readonly optimizer: "adamw";
  /** null: the trainer's own (ltx-trainer 1.6.2 builds torch AdamW with its default, 0.01; its config has no field for it). */
  readonly weightDecay: number | null;
  /** ai-toolkit's "weighted"; ltx-trainer's "shifted_logit_normal", the vendor's recommendation for LTX-2 models. */
  readonly timestepType: "weighted" | "shifted_logit_normal";
  readonly captionDropout: number;
  /** ai-toolkit's bucket resolution: 723 puts a 16:9 source in the 960x544 bucket G0 measured; null for ltx-trainer, whose bucket is [960, 544, frames]. */
  readonly resolution: 723 | null;
  /** The learning-rate schedule, where the recipe names one (ltx-trainer's config takes it; the ai-toolkit recipes predate the field). */
  readonly scheduler?: "linear";
  /** Frames a still or a frame trains at. */
  readonly stillFrames: 1;
  /** Frames a clip trains at, or null when this recipe trains stills only (a clip item is then refused). */
  readonly clipFrames: 49 | 121 | null;
  readonly targets: readonly string[];
  /** Video only: i2v audio is LTX's invention (§8ce), and nothing here trains the audio branch. */
  readonly videoOnly: true;
}

export const TRAINING_RECIPES: readonly TrainingRecipe[] = Object.freeze([
  Object.freeze({
    id: "ltx25-subject-smoke-30",
    version: 1,
    label: "Smoke · 30 steps",
    purpose: "Proves the job end to end on the Spark: 30 steps, a checkpoint every 10, so a stop at a checkpoint and a resume can both be seen in minutes. Not for judging a likeness.",
    backend: "ai-toolkit",
    base: "ltx25-dev-int8-convrot",
    steps: 30,
    checkpointEvery: 10,
    rank: 32,
    alpha: 32,
    learningRate: 1e-4,
    optimizer: "adamw",
    weightDecay: 1e-4,
    timestepType: "weighted",
    captionDropout: 0.05,
    resolution: 723,
    stillFrames: 1,
    clipFrames: 49,
    targets: LTX25_VIDEO_LORA_TARGETS,
    videoOnly: true,
  }),
  Object.freeze({
    id: "ltx25-subject-stills-v1",
    version: 1,
    label: "Subject v1 · stills · 1,000 steps",
    purpose: "The cheap first signal (PLAN Phase 5): frames and pictures only, 1,000 steps at LR 1e-4, a checkpoint every 250. G0 measured 4.1 s a step at one frame; the wall time is arithmetic until a run measures it.",
    backend: "ai-toolkit",
    base: "ltx25-dev-int8-convrot",
    steps: 1000,
    checkpointEvery: 250,
    rank: 32,
    alpha: 32,
    learningRate: 1e-4,
    optimizer: "adamw",
    weightDecay: 1e-4,
    timestepType: "weighted",
    captionDropout: 0.05,
    resolution: 723,
    stillFrames: 1,
    clipFrames: null,
    targets: LTX25_VIDEO_LORA_TARGETS,
    videoOnly: true,
  }),
  Object.freeze({
    id: "ltx25-subject-clips-v1",
    version: 1,
    label: "Subject v1 · clips + stills · 1,000 steps",
    purpose: "The vendor's single-character recipe on clips of 121 frames (a full 5 s take) beside the stills: 1,000 steps, LR 1e-4, a checkpoint every 250. G0 measured 39.8 s a step at 121 frames; about 11 h if every step were a clip (arithmetic).",
    backend: "ai-toolkit",
    base: "ltx25-dev-int8-convrot",
    steps: 1000,
    checkpointEvery: 250,
    rank: 32,
    alpha: 32,
    learningRate: 1e-4,
    optimizer: "adamw",
    weightDecay: 1e-4,
    timestepType: "weighted",
    captionDropout: 0.05,
    resolution: 723,
    stillFrames: 1,
    clipFrames: 121,
    targets: LTX25_VIDEO_LORA_TARGETS,
    videoOnly: true,
  }),
  /*
   * VERSION 2 (Training Studio B7, 2026-09-28): a save point every 100 steps
   * instead of 250, so a stop keeps at most 100 steps' work and the previews
   * draw eleven columns (0, 100, ..., 1,000). Every other number is v1's. The
   * v1 recipes stay above, unchanged, so a v1 run's recipe digest still names
   * what it trained with. The 2-second clip recipe is new: G0 measured x49 at
   * 18.2 s a step.
   */
  Object.freeze({
    id: "ltx25-subject-stills-v2",
    version: 2,
    label: "First look · stills",
    purpose: "Her face and look, no motion: frames and pictures only, 1,000 steps at LR 1e-4, a save point every 100. The cheapest first signal. G0 measured 4.06 s a step at one frame; the wall time is arithmetic until a run measures it.",
    backend: "ai-toolkit",
    base: "ltx25-dev-int8-convrot",
    steps: 1000,
    checkpointEvery: 100,
    rank: 32,
    alpha: 32,
    learningRate: 1e-4,
    optimizer: "adamw",
    weightDecay: 1e-4,
    timestepType: "weighted",
    captionDropout: 0.05,
    resolution: 723,
    stillFrames: 1,
    clipFrames: null,
    targets: LTX25_VIDEO_LORA_TARGETS,
    videoOnly: true,
  }),
  Object.freeze({
    id: "ltx25-subject-clips49-v2",
    version: 2,
    label: "In motion · 2-s clips",
    purpose: "Her and how she moves: clips at 49 frames (about 2 s) beside the stills, 1,000 steps at LR 1e-4, a save point every 100. G0 measured 18.2 s a step at 49 frames; a mix of stills and clips runs between that and 4.06 s (arithmetic).",
    backend: "ai-toolkit",
    base: "ltx25-dev-int8-convrot",
    steps: 1000,
    checkpointEvery: 100,
    rank: 32,
    alpha: 32,
    learningRate: 1e-4,
    optimizer: "adamw",
    weightDecay: 1e-4,
    timestepType: "weighted",
    captionDropout: 0.05,
    resolution: 723,
    stillFrames: 1,
    clipFrames: 49,
    targets: LTX25_VIDEO_LORA_TARGETS,
    videoOnly: true,
  }),
  Object.freeze({
    id: "ltx25-subject-clips121-v2",
    version: 2,
    label: "Full takes · 5-s clips",
    purpose: "Her over a whole take: clips at 121 frames (a full 5 s) beside the stills, 1,000 steps at LR 1e-4, a save point every 100. G0 measured 39.8 s a step at 121 frames: about 11 h if every step were a clip (arithmetic).",
    backend: "ai-toolkit",
    base: "ltx25-dev-int8-convrot",
    steps: 1000,
    checkpointEvery: 100,
    rank: 32,
    alpha: 32,
    learningRate: 1e-4,
    optimizer: "adamw",
    weightDecay: 1e-4,
    timestepType: "weighted",
    captionDropout: 0.05,
    resolution: 723,
    stillFrames: 1,
    clipFrames: 121,
    targets: LTX25_VIDEO_LORA_TARGETS,
    videoOnly: true,
  }),
  /*
   * LIGHTRICKS' OWN TRAINER (2026-11-13, owner: "lets do what you recommend"). ltx-trainer 1.6.2 (LTX-2 f0f2f860) on
   * the BF16 dev transformer, with the vendor's method as its shipped configs and docs set it: shifted logit-normal
   * timesteps, AdamW at 1e-4 on a linear schedule, bf16, gradient checkpointing, no quantization, and its VIDEO-ONLY
   * target list (configs/v2v_ic_lora.yaml: attn1/attn2 q,k,v,out + ff.net.0.proj/ff.net.2 at rank 32), which is also
   * the key set of Lightricks' published Slow-Motion LoRA and of the ai-toolkit recipes above. So against an
   * ai-toolkit first look on the same set, the trainer, its method and the base precision are what differ. The
   * captions are the set's own, trigger typed by the artist: the vendor's lora_trigger stays null, so nothing is
   * prepended. Not measured on the Spark: the smoke measures its memory and speed first (docs/LTX_2_5_REFERENCE.md §6).
   */
  Object.freeze({
    id: "ltx25-official-smoke-30",
    version: 1,
    label: "Official · smoke · 30 steps",
    purpose: "Lightricks' own trainer (ltx-trainer 1.6.2) on the BF16 dev transformer, end to end on the Spark: its caption and latent preparation, 30 steps and a checkpoint every 10, so its memory and speed are measured under the queue and a stop and a resume can be seen. Not for judging a likeness.",
    backend: "ltx-trainer",
    base: "ltx25-dev-bf16",
    steps: 30,
    checkpointEvery: 10,
    rank: 32,
    alpha: 32,
    learningRate: 1e-4,
    optimizer: "adamw",
    weightDecay: null,
    timestepType: "shifted_logit_normal",
    captionDropout: 0,
    resolution: null,
    scheduler: "linear",
    stillFrames: 1,
    clipFrames: null,
    targets: LTX25_VIDEO_LORA_TARGETS,
    videoOnly: true,
  }),
  Object.freeze({
    id: "ltx25-official-stills-v1",
    version: 1,
    label: "Official · first look · stills",
    purpose: "Her face and look by Lightricks' own trainer (ltx-trainer 1.6.2) on the BF16 dev transformer, with the vendor's method and its video-only targets at rank 32: 1,000 steps and a save point every 100, so it lines up with an ai-toolkit first look on the same set save point for save point. Its speed and memory are the smoke's, until a run measures them.",
    backend: "ltx-trainer",
    base: "ltx25-dev-bf16",
    steps: 1000,
    checkpointEvery: 100,
    rank: 32,
    alpha: 32,
    learningRate: 1e-4,
    optimizer: "adamw",
    weightDecay: null,
    timestepType: "shifted_logit_normal",
    captionDropout: 0,
    resolution: null,
    scheduler: "linear",
    stillFrames: 1,
    clipFrames: null,
    targets: LTX25_VIDEO_LORA_TARGETS,
    videoOnly: true,
  }),
  /*
   * THE VENDOR'S OWN LENGTH (2026-11-15, owner: "train on Lightricks' trainer at 2,000 steps"). Lightricks ships
   * configs/t2v_lora.yaml at 2,000 steps with the same AdamW 1e-4 on a linear schedule, so this is the official
   * first look at the vendor's length, every other number unchanged, with a save point every 200 so a 2,000-step
   * run keeps ten. Why longer: the 1,000-step run 93b8d96b ended its schedule at 1e-5 (series.jsonl) and saved only
   * "minimal" state, so it cannot be usefully continued; a longer schedule is a new run. Its own measurement says the
   * lever is the set, not the steps (LTX_2_5_REFERENCE "more steps or a better set?"), so this recipe is for a set
   * worth training longer. Wall time is arithmetic from that run (OFFICIAL_RUN_RATE), not measured at 2,000.
   */
  Object.freeze({
    id: "ltx25-official-stills-2000-v1",
    version: 1,
    label: "Official · 2,000 steps · stills",
    purpose: "Lightricks' own trainer (ltx-trainer 1.6.2) on the BF16 dev transformer at the vendor's shipped length (configs/t2v_lora.yaml: 2,000 steps, AdamW 1e-4, linear), its video-only targets at rank 32, a save point every 200. Its trainer saves no optimizer, so a finished run cannot be extended; start a longer run instead.",
    backend: "ltx-trainer",
    base: "ltx25-dev-bf16",
    steps: 2000,
    checkpointEvery: 200,
    rank: 32,
    alpha: 32,
    learningRate: 1e-4,
    optimizer: "adamw",
    weightDecay: null,
    timestepType: "shifted_logit_normal",
    captionDropout: 0,
    resolution: null,
    scheduler: "linear",
    stillFrames: 1,
    clipFrames: null,
    targets: LTX25_VIDEO_LORA_TARGETS,
    videoOnly: true,
  }),
] satisfies readonly TrainingRecipe[]);

export function trainingRecipe(id: unknown): TrainingRecipe | null {
  return TRAINING_RECIPES.find((recipe) => recipe.id === id) ?? null;
}

/** The frames the largest item a recipe will train on runs at, given what the set holds. */
export function recipeMaxFrames(recipe: TrainingRecipe, hasClips: boolean): number {
  return hasClips && recipe.clipFrames ? recipe.clipFrames : recipe.stillFrames;
}

/** How many checkpoints a recipe saves before its final one; the trainer keeps every one of them. */
export function recipeCheckpointCount(recipe: TrainingRecipe): number {
  return Math.floor((recipe.steps - 1) / recipe.checkpointEvery);
}
