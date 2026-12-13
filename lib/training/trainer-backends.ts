import "server-only";

import { createHash } from "node:crypto";
import { promises as fs, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { TrainingRecipe } from "@/lib/training/training-recipes";
import { ltxBucketPlan, type LtxMediaSize } from "@/lib/training/ltx-buckets";
import { aitkSampleConfig, previewSampleEvery, previewsOn, type PreviewPlan } from "@/lib/training/training-preview-plan";

/**
 * THE TRAINER BACKEND SEAM (issue #181, Phase 2).
 *
 * A backend is an installed trainer the Cockpit can run, OUTSIDE its own
 * process: where it lives, the config it reads, the argv that starts it, the
 * log format the supervisor parses, and the provenance a Training Run records
 * (the trainer's commit and its venv lock's SHA-256). The Cockpit never
 * imports a trainer: importing ai-toolkit's model registry initialises CUDA
 * (Phase 1a finding), so a trainer is only ever a child of the supervisor.
 *
 * ai-toolkit is built (G0 passed on the Spark, 2026-09-28). Lightricks'
 * ltx-trainer is built since 2026-11-13 (owner: "lets do what you recommend"):
 * 1.6.2 (LTX-2 f0f2f860), installed beside the never-run 1.3.0, started through
 * scripts/trainer/ltx_trainer_launch.py, which runs the vendor's code unedited
 * in the trainer's own venv and prints what it did for the supervisor's "ltx"
 * parser. Neither trainer is vendored: both stay under
 * ~/work/zb-studio/trainers/<id>/ on the machine that runs them (one uniform
 * boundary; the LTX-2 repository's code is Apache 2.0 since v1.6.0, the
 * weights stay under LICENSE-2_x).
 */

export type TrainerBackendId = "ai-toolkit" | "ltx-trainer";

export interface TrainerInstall {
  readonly root: string;
  readonly python: string;
  readonly cwd: string;
  readonly entry: string;
  readonly modelsFarm: string;
  readonly venvLock: string;
  readonly hfHome: string;
}

export interface TrainerProvenance {
  readonly commit: string | null;
  readonly pinnedCommit: string;
  readonly venvLockSha256: string | null;
}

/** A model file the trainer reads, by its path in the backend's read-only farm and its locator under ComfyUI's models. */
export interface TrainerModelFile {
  readonly role: "ltx-transformer" | "text-encoder" | "video-vae" | "audio-vae";
  readonly locator: string;
  readonly farmPath: string;
}

export interface TrainerConfigInput {
  readonly install: TrainerInstall;
  readonly recipe: TrainingRecipe;
  readonly runDir: string;
  /** The dataset folders the run materialised, or null for a kind the set holds none of. */
  readonly stillsDir: string | null;
  readonly clipsDir: string | null;
  /** The run's frozen preview plan, or null: no previews, and the config every run wrote before previews existed. */
  readonly previewPlan?: PreviewPlan | null;
  /**
   * The train items' recorded sizes (ltxMediaOf). ltx-trainer fits its buckets to them (lib/training/ltx-buckets.ts);
   * ai-toolkit buckets by aspect itself and ignores them. Absent on the calls that only want the run's paths.
   */
  readonly media?: readonly LtxMediaSize[];
}

export interface TrainerConfig {
  readonly fileName: string;
  readonly json: Readonly<Record<string, unknown>>;
  /** The trainer's job name: its progress bar's label and its checkpoint files' prefix. */
  readonly name: string;
  readonly checkpointDir: string;
  readonly checkpointPrefix: string;
  readonly progressDesc: string;
  readonly maxSteps: number;
}

export interface TrainerBackend {
  readonly id: TrainerBackendId;
  readonly label: string;
  readonly licence: string;
  readonly status: "built" | "not-built";
  readonly notBuiltReason?: string;
  install(trainersDir: string): TrainerInstall;
  /** What is missing from an install, as plain sentences; empty when it can run. */
  missing(install: TrainerInstall): Promise<readonly string[]>;
  provenance(install: TrainerInstall): Promise<TrainerProvenance>;
  modelFiles(install: TrainerInstall, recipe: TrainingRecipe): readonly TrainerModelFile[];
  config(input: TrainerConfigInput): TrainerConfig;
  argv(install: TrainerInstall, configPath: string): readonly string[];
  env(install: TrainerInstall): Readonly<Record<string, string>>;
  /** The supervisor's log parser: ai-toolkit's tqdm bars, or the ltx launcher's COCKPIT_LTX lines. */
  readonly parser: "aitk" | "ltx";
}

/** Where every trainer and every run folder lives on the machine that trains. */
export function trainersDir(): string {
  return process.env.ZB_TRAINERS_DIR?.trim() || path.join(os.homedir(), "work", "zb-studio", "trainers");
}

/** ComfyUI's models folder, where the files the trainer's farm links to really are. */
export function comfyModelsDir(): string {
  return process.env.COMFY_MODELS_DIR?.trim() || path.join(os.homedir(), "ComfyUI", "models");
}

/** The LoRA whose key NAMES a trained checkpoint is checked against: one ComfyUI already loads on this stack (the speed lane). */
export const REFERENCE_LORA = Object.freeze({
  locator: "loras/ltx-2.5-22b-lora-slow-motion-control-1.0.safetensors",
  sha256: "59d2b02bec69cdaf7d06ae297b9408c6a210919de0020938fa455e8df49cfad3",
  byteLength: 654_474_448,
});

async function exists(file: string): Promise<boolean> {
  return fs.access(file).then(() => true, () => false);
}

async function fileSha256(file: string): Promise<string | null> {
  try {
    const hash = createHash("sha256");
    const handle = await fs.open(file, "r");
    try {
      const buffer = Buffer.allocUnsafe(1 << 20);
      for (;;) {
        const { bytesRead } = await handle.read(buffer, 0, buffer.byteLength, null);
        if (bytesRead === 0) break;
        hash.update(buffer.subarray(0, bytesRead));
      }
    } finally {
      await handle.close();
    }
    return hash.digest("hex");
  } catch {
    return null;
  }
}

/** A git checkout's HEAD commit, read from its files: no git binary, nothing run. */
export function gitHeadCommit(checkout: string): string | null {
  try {
    const head = readFileSync(path.join(checkout, ".git", "HEAD"), "utf8").trim();
    if (/^[0-9a-f]{40}$/.test(head)) return head;
    const ref = /^ref:\s*(\S+)$/.exec(head)?.[1];
    if (!ref) return null;
    const loose = path.join(checkout, ".git", ref);
    try {
      const sha = readFileSync(loose, "utf8").trim();
      if (/^[0-9a-f]{40}$/.test(sha)) return sha;
    } catch {
      /* packed */
    }
    const packed = readFileSync(path.join(checkout, ".git", "packed-refs"), "utf8");
    const line = packed.split("\n").find((entry) => entry.endsWith(` ${ref}`));
    const sha = line?.split(" ")[0] ?? "";
    return /^[0-9a-f]{40}$/.test(sha) ? sha : null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------ ai-toolkit */

/** The pin G0 ran (ostris/ai-toolkit main, 2026-09-27; its ltx2.py is byte-identical to the one the research read). */
export const AI_TOOLKIT_PINNED_COMMIT = "ecee894ed2b1f3716d9d7326693061ec1a3105bb";

const AITK_BASE_FILES: Readonly<Partial<Record<TrainingRecipe["base"], readonly Omit<TrainerModelFile, "farmPath">[]>>> = Object.freeze({
  "ltx25-dev-int8-convrot": Object.freeze([
    { role: "ltx-transformer", locator: "diffusion_models/ltx-2.5-22b-dev-transformer-comfy-int8-convrot.safetensors" },
    { role: "text-encoder", locator: "text_encoders/gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors" },
    { role: "video-vae", locator: "vae/ltx-2.5-video-vae-conv-bf16.safetensors" },
    { role: "audio-vae", locator: "vae/ltx-2.5-audio-vae-bf16.safetensors" },
  ] as const),
});

function aitkModelFiles(install: TrainerInstall, recipe: TrainingRecipe): readonly TrainerModelFile[] {
  const files = AITK_BASE_FILES[recipe.base];
  if (!files) throw new Error(`ai-toolkit has no files for the base ${recipe.base}.`);
  return Object.freeze(files.map((file) => Object.freeze({ ...file, farmPath: path.join(install.modelsFarm, file.locator) })));
}

const aiToolkit: TrainerBackend = Object.freeze({
  id: "ai-toolkit" as const,
  label: "ai-toolkit (ostris) ecee894 · LTX 2.5 dev INT8 ConvRot",
  licence: "MIT (Copyright (c) 2024 Ostris, LLC). An adapter it trains on LTX 2.5 is an LTX-2.x Derivative under LICENSE-2_x.",
  status: "built" as const,
  parser: "aitk" as const,
  install(root: string): TrainerInstall {
    const base = path.join(root, "ai-toolkit");
    return Object.freeze({
      root: base,
      python: path.join(base, "venv", "bin", "python"),
      cwd: path.join(base, "src"),
      entry: path.join(base, "src", "run.py"),
      modelsFarm: path.join(base, "models"),
      venvLock: path.join(base, "venv-lock.txt"),
      hfHome: path.join(base, "hf-home"),
    });
  },
  async missing(install: TrainerInstall): Promise<readonly string[]> {
    const out: string[] = [];
    if (!(await exists(install.python))) out.push(`ai-toolkit's python is not at ${install.python}.`);
    if (!(await exists(install.entry))) out.push(`ai-toolkit's run.py is not at ${install.entry}.`);
    if (!(await exists(install.venvLock))) out.push(`ai-toolkit's venv lock is not at ${install.venvLock}.`);
    return Object.freeze(out);
  },
  async provenance(install: TrainerInstall): Promise<TrainerProvenance> {
    return Object.freeze({
      commit: gitHeadCommit(install.cwd),
      pinnedCommit: AI_TOOLKIT_PINNED_COMMIT,
      venvLockSha256: await fileSha256(install.venvLock),
    });
  },
  modelFiles: aitkModelFiles,
  /**
   * ai-toolkit's own config shape (a JSON file; toolkit/config.py reads .json
   * as well as .yaml), the G0 smoke configs' fields with the recipe's numbers:
   * rank/alpha on the ten video modules, video only (do_audio false, audio
   * loss 0), torch AdamW, text embeddings cached, the pinned files read from
   * the backend's read-only farm, and trigger_word null so nothing is added
   * to a caption OR to a preview prompt. The dataset folders are the run's
   * own. Every checkpoint is kept (max_step_saves_to_keep above the count), so
   * any of them can be judged or resumed from. Sampling comes from the run's
   * frozen preview plan (lib/training/training-preview-plan.ts
   * aitkSampleConfig): off, and byte-for-byte the config of a run made before
   * previews existed, when the run has none.
   */
  config(input: TrainerConfigInput): TrainerConfig {
    const { install, recipe, runDir } = input;
    const files = Object.fromEntries(aitkModelFiles(install, recipe).map((file) => [file.role, file.farmPath])) as Record<TrainerModelFile["role"], string>;
    const name = "lora";
    const trainingFolder = path.join(runDir, "output");
    const dataset = (folder: string, frames: number) => ({
      folder_path: folder,
      caption_ext: "txt",
      caption_dropout_rate: recipe.captionDropout,
      cache_latents_to_disk: true,
      resolution: [recipe.resolution],
      num_frames: frames,
      shrink_video_to_frames: false,
      fps: 24,
      do_i2v: false,
      do_audio: false,
      flip_x: false,
      flip_y: false,
      num_repeats: 1,
    });
    const datasets = [
      ...(input.stillsDir ? [dataset(input.stillsDir, recipe.stillFrames)] : []),
      ...(input.clipsDir && recipe.clipFrames ? [dataset(input.clipsDir, recipe.clipFrames)] : []),
    ];
    const sampling = aitkSampleConfig(input.previewPlan ?? null, recipe);
    const json = {
      job: "extension",
      config: {
        name,
        process: [{
          type: "diffusion_trainer",
          training_folder: trainingFolder,
          device: "cuda",
          trigger_word: null,
          performance_log_every: 10,
          network: {
            type: "lora",
            linear: recipe.rank,
            linear_alpha: recipe.alpha,
            transformer_only: true,
            network_kwargs: { only_if_contains: [...recipe.targets] },
          },
          save: {
            dtype: "bf16",
            save_every: recipe.checkpointEvery,
            max_step_saves_to_keep: Math.ceil(recipe.steps / recipe.checkpointEvery) + 1,
            push_to_hub: false,
          },
          datasets,
          train: {
            batch_size: 1,
            steps: recipe.steps,
            gradient_accumulation: 1,
            train_unet: true,
            train_text_encoder: false,
            gradient_checkpointing: true,
            noise_scheduler: "flowmatch",
            timestep_type: recipe.timestepType,
            optimizer: recipe.optimizer,
            optimizer_params: { weight_decay: recipe.weightDecay },
            lr: recipe.learningRate,
            dtype: "bf16",
            cache_text_embeddings: true,
            unload_text_encoder: false,
            disable_sampling: sampling.train.disable_sampling,
            skip_first_sample: sampling.train.skip_first_sample,
            force_first_sample: sampling.train.force_first_sample,
            audio_loss_multiplier: 0.0,
            ema_config: { use_ema: false },
            loss_type: "mse",
          },
          logging: { log_every: 1, use_ui_logger: false },
          model: {
            arch: "ltx2.5",
            name_or_path: files["ltx-transformer"],
            te_name_or_path: files["text-encoder"],
            quantize: true,
            qtype: "convrot8",
            quantize_te: true,
            qtype_te: "convrot8",
            low_vram: false,
            layer_offloading: false,
            compile: false,
            model_kwargs: { video_vae_path: files["video-vae"], audio_vae_path: files["audio-vae"] },
          },
          sample: sampling.sample,
        }],
      },
      meta: { name, version: "1.0" },
    };
    return Object.freeze({
      fileName: "config.json",
      json,
      name,
      checkpointDir: path.join(trainingFolder, name),
      checkpointPrefix: name,
      progressDesc: name,
      maxSteps: recipe.steps,
    });
  },
  argv(install: TrainerInstall, configPath: string): readonly string[] {
    return Object.freeze([install.python, "run.py", configPath]);
  },
  /** env.sh's variables, set for the child (the smoke runner's arms did the same). */
  env(install: TrainerInstall): Readonly<Record<string, string>> {
    return Object.freeze({
      HF_HOME: install.hfHome,
      HF_HUB_OFFLINE: "1",
      MODELS_PATH: install.modelsFarm,
      PYTORCH_CUDA_ALLOC_CONF: "expandable_segments:True",
      TRITON_PTXAS_PATH: "/usr/local/cuda/bin/ptxas",
      TRITON_PTXAS_BLACKWELL_PATH: "/usr/local/cuda/bin/ptxas",
      TOKENIZERS_PARALLELISM: "false",
    });
  },
});

/* ----------------------------------------------------------- ltx-trainer */

/** LTX-2 tag v1.6.2 (2026-11-12): ltx-trainer, ltx-core and ltx-pipelines 1.6.2, installed in ~/work/zb-studio/trainers/ltx-trainer-1.6.2. */
export const LTX_TRAINER_PINNED_COMMIT = "f0f2f8607189c78a72420b2b63cb1975b5eca179";
export const LTX_TRAINER_CONFIG_FORMAT = "cockpit-ltx-trainer/v1";

/**
 * The files ltx-trainer reads for the BF16 dev base. The video VAE is the conv one: its encoder and per-channel
 * statistics are byte-identical to the diffusion VAE's (84 encoder tensors and both statistics, checked on the Spark
 * 2026-11-13), so the latents it trains on are the same, and its decoder needs no natten for the previews (the
 * ai-toolkit backend reads the same file). No audio VAE: these recipes train video only.
 */
const LTX_BASE_FILES: Readonly<Partial<Record<TrainingRecipe["base"], readonly Omit<TrainerModelFile, "farmPath">[]>>> = Object.freeze({
  "ltx25-dev-bf16": Object.freeze([
    { role: "ltx-transformer", locator: "diffusion_models/ltx-2.5-22b-dev-transformer-bf16.safetensors" },
    { role: "text-encoder", locator: "text_encoders/gemma4-12b-with-proj-ltx-2.5-bf16.safetensors" },
    { role: "video-vae", locator: "vae/ltx-2.5-video-vae-conv-bf16.safetensors" },
  ] as const),
});

function ltxModelFiles(install: TrainerInstall, recipe: TrainingRecipe): readonly TrainerModelFile[] {
  const files = LTX_BASE_FILES[recipe.base];
  if (!files) throw new Error(`ltx-trainer has no files for the base ${recipe.base}.`);
  return Object.freeze(files.map((file) => Object.freeze({ ...file, farmPath: path.join(install.modelsFarm, file.locator) })));
}

/** The preview plan as ltx-trainer's validation: the plan's cells with their own seeds, at the plan's size, frames, steps and CFG. */
function ltxValidation(plan: PreviewPlan | null | undefined, recipe: TrainingRecipe): { readonly content: Record<string, unknown>; readonly interval: number | null; readonly skipInitial: boolean } {
  if (!previewsOn(plan)) return { content: { samples: [], generate_audio: false }, interval: null, skipInitial: true };
  // ai-toolkit draws "ends" at the start and the end; ltx-trainer draws only on its cadence, so the end is the cadence.
  const interval = plan.density === "ends" ? recipe.steps : previewSampleEvery(plan, recipe.checkpointEvery);
  return {
    content: {
      samples: plan.cells.map((cell) => ({ prompt: cell.prompt, seed: cell.seed })),
      negative_prompt: "",
      video_dims: [plan.width, plan.height, plan.frames],
      frame_rate: 24.0,
      seed: 42,
      inference_steps: plan.steps,
      video_cfg_scale: plan.guidance,
      generate_audio: false,
    },
    interval,
    skipInitial: !plan.step0,
  };
}

const ltxTrainer: TrainerBackend = Object.freeze({
  id: "ltx-trainer" as const,
  label: "Lightricks ltx-trainer 1.6.2 · LTX 2.5 dev BF16",
  licence: "Apache-2.0 (the LTX-2 repository's code since v1.6.0). An adapter it trains on LTX 2.5 is an LTX-2.x Derivative under LICENSE-2_x.",
  status: "built" as const,
  parser: "ltx" as const,
  install(root: string): TrainerInstall {
    const base = path.join(root, "ltx-trainer-1.6.2");
    return Object.freeze({
      root: base,
      python: path.join(base, "venv", "bin", "python"),
      cwd: path.join(base, "src", "LTX-2", "packages", "ltx-trainer"),
      entry: path.join(process.cwd(), "scripts", "trainer", "ltx_trainer_launch.py"),
      modelsFarm: path.join(base, "models"),
      venvLock: path.join(base, "src", "LTX-2", "uv.lock"),
      hfHome: path.join(base, "hf-home"),
    });
  },
  async missing(install: TrainerInstall): Promise<readonly string[]> {
    const out: string[] = [];
    if (!(await exists(install.python))) out.push(`ltx-trainer's python is not at ${install.python}.`);
    if (!(await exists(install.entry))) out.push(`The Cockpit's ltx-trainer launcher is not at ${install.entry}.`);
    for (const script of ["train.py", "preprocess.py"]) {
      const file = path.join(install.cwd, "scripts", script);
      if (!(await exists(file))) out.push(`ltx-trainer's ${script} is not at ${file}.`);
    }
    if (!(await exists(install.venvLock))) out.push(`ltx-trainer's lock is not at ${install.venvLock}.`);
    const commit = gitHeadCommit(path.join(install.root, "src", "LTX-2"));
    if (commit !== LTX_TRAINER_PINNED_COMMIT) out.push(`ltx-trainer's source is at ${commit ?? "an unreadable commit"}, not the pinned ${LTX_TRAINER_PINNED_COMMIT.slice(0, 8)} (v1.6.2).`);
    return Object.freeze(out);
  },
  async provenance(install: TrainerInstall): Promise<TrainerProvenance> {
    return Object.freeze({
      commit: gitHeadCommit(path.join(install.root, "src", "LTX-2")),
      pinnedCommit: LTX_TRAINER_PINNED_COMMIT,
      venvLockSha256: await fileSha256(install.venvLock),
    });
  },
  modelFiles: ltxModelFiles,
  /**
   * The vendor's own config shape (1.6.2's training_strategy layout, configs/t2v_lora.yaml and v2v_ic_lora.yaml),
   * wrapped with what the launcher needs: the dataset folders to list, and where to put what the supervisor
   * watches. LoRA mode at the recipe's rank on its targets (ai-toolkit's ".attn1.to_q" substrings, written as the
   * vendor's dot-suffixes "attn1.to_q"), no quantization, bf16, gradient checkpointing, the vendor's
   * shifted_logit_normal timesteps and AdamW on a linear schedule, video only (skip_audio, no audio block), and
   * lora_trigger null so nothing is prepended to a caption the artist wrote. Every checkpoint is kept
   * (keep_last_n -1) with its resume state. The previews are the run's frozen plan (ltxValidation). The vendor's
   * outputs live in output/ltx; the launcher copies each checkpoint to output/lora/lora_<step>.safetensors (the
   * last to lora.safetensors) and each preview to output/lora/samples, which is where the Cockpit looks for both.
   */
  config(input: TrainerConfigInput): TrainerConfig {
    const { install, recipe, runDir } = input;
    if (recipe.backend !== "ltx-trainer") throw new Error(`${recipe.id} is not an ltx-trainer recipe.`);
    const files = Object.fromEntries(ltxModelFiles(install, recipe).map((file) => [file.role, file.farmPath])) as Record<TrainerModelFile["role"], string>;
    const name = "lora";
    const output = path.join(runDir, "output");
    const checkpointDir = path.join(output, name);
    const ltxData = path.join(runDir, "dataset", "ltx");
    const validation = ltxValidation(input.previewPlan, recipe);
    // Fitted to the set's own shapes: a fixed landscape bucket centre-cropped run 1ff05283's portrait stills to headless torsos.
    const buckets = ltxBucketPlan((input.media ?? []).filter((item) => (item.kind === "clip" ? input.clipsDir : input.stillsDir) !== null), {
      still: recipe.stillFrames, clip: recipe.clipFrames,
    }).buckets.map((bucket) => [...bucket]);
    const trainer = {
      training_strategy: {
        name: "flexible",
        share_sigmas: true,
        model: {
          model_path: files["ltx-transformer"],
          video_vae_path: files["video-vae"],
          audio_vae_path: null,
          text_encoder_path: files["text-encoder"],
          load_text_encoder_in_8bit: false,
        },
        training_mode: "lora",
        lora: { rank: recipe.rank, alpha: recipe.alpha, dropout: 0.0, target_modules: recipe.targets.map((target) => target.replace(/^\./, "")) },
        quantization: null,
        data: {
          // Beside the media folders: the vendor names each latent and condition after the media path relative to
          // this file, so a "../" path would write them OUTSIDE latents/ and conditions/ (run 5483ed5d, 2026-11-13).
          dataset_file: path.join(runDir, "dataset", "ltx-dataset.json"),
          preprocessed_data_root: path.join(ltxData, ".precomputed"),
          resolution_buckets: buckets,
          num_dataloader_workers: 2,
          lora_trigger: null,
          skip_audio: true,
        },
        video: { is_generated: true, latents_dir: "latents" },
        optimizer: {
          learning_rate: recipe.learningRate,
          optimizer_type: recipe.optimizer,
          scheduler_type: recipe.scheduler ?? "linear",
          scheduler_params: {},
          gradient_checkpointing: true,
        },
        timestep_sampling: { timestep_sampling_mode: "shifted_logit_normal", timestep_sampling_params: {} },
        validation: validation.content,
      },
      optimization: {
        steps: recipe.steps,
        batch_size: 1,
        gradient_accumulation_steps: 1,
        max_grad_norm: 1.0,
        mixed_precision_mode: "bf16",
        offload_optimizer_during_validation: false,
      },
      validation: { interval: validation.interval, skip_initial_validation: validation.skipInitial },
      checkpoints: { interval: recipe.checkpointEvery, keep_last_n: -1, precision: "bfloat16", load_checkpoint: null },
      wandb: { enabled: false },
      seed: 42,
      output_dir: path.join(output, "ltx"),
    };
    const json = {
      format: LTX_TRAINER_CONFIG_FORMAT,
      trainer,
      trainerCwd: install.cwd,
      dataset: { stillsDir: input.stillsDir, clipsDir: input.clipsDir },
      outputs: {
        vendorConfig: path.join(output, "ltx-trainer.yaml"),
        checkpointDir,
        prefix: name,
        samplesDir: path.join(checkpointDir, "samples"),
        maxSteps: recipe.steps,
      },
    };
    return Object.freeze({
      fileName: "ltx-trainer.json",
      json,
      name,
      checkpointDir,
      checkpointPrefix: name,
      progressDesc: name,
      maxSteps: recipe.steps,
    });
  },
  argv(install: TrainerInstall, configPath: string): readonly string[] {
    return Object.freeze([install.python, install.entry, configPath]);
  },
  env(install: TrainerInstall): Readonly<Record<string, string>> {
    return Object.freeze({
      HF_HOME: install.hfHome,
      HF_HUB_OFFLINE: "1",
      TRANSFORMERS_OFFLINE: "1",
      WANDB_MODE: "disabled",
      PYTHONUNBUFFERED: "1",
      PYTORCH_CUDA_ALLOC_CONF: "expandable_segments:True",
      TRITON_PTXAS_PATH: "/usr/local/cuda/bin/ptxas",
      TRITON_PTXAS_BLACKWELL_PATH: "/usr/local/cuda/bin/ptxas",
      TOKENIZERS_PARALLELISM: "false",
    });
  },
});

export const TRAINER_BACKENDS: readonly TrainerBackend[] = Object.freeze([aiToolkit, ltxTrainer]);

export function trainerBackend(id: unknown): TrainerBackend | null {
  return TRAINER_BACKENDS.find((backend) => backend.id === id) ?? null;
}

/** What the Training panel lists about each backend. */
export function trainerBackendViews(): readonly { readonly id: TrainerBackendId; readonly label: string; readonly licence: string; readonly status: "built" | "not-built"; readonly notBuiltReason: string | null }[] {
  return Object.freeze(TRAINER_BACKENDS.map((backend) => Object.freeze({
    id: backend.id, label: backend.label, licence: backend.licence, status: backend.status, notBuiltReason: backend.notBuiltReason ?? null,
  })));
}
