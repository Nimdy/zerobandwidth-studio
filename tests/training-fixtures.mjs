/**
 * Fixtures for the subject-training tests (issue #181): a run folder with an
 * ai-toolkit-shaped config, the supervisor spec, and a way to run the real
 * supervisor (scripts/trainer/trainer_supervisor.py, the system python3) over
 * the fake trainer that prints ai-toolkit's real formats
 * (tests/fixtures/trainer/fake_aitk_run.py). Nothing here touches a GPU.
 */
import { spawn } from "node:child_process";
import { promises as fs, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export const REPO = process.cwd();
export const SUPERVISOR = path.join(REPO, "scripts", "trainer", "trainer_supervisor.py");
export const FAKE_TRAINER = path.join(REPO, "tests", "fixtures", "trainer", "fake_aitk_run.py");
export const REPLAY = path.join(REPO, "tests", "fixtures", "trainer", "replay_log.py");
export const G0_LOG = path.join(REPO, "tests", "fixtures", "trainer", "g0-aitk-int8-x1.log");
export const FAKE_NVIDIA_SMI = path.join(REPO, "tests", "fixtures", "trainer", "fake_nvidia_smi.py");

export async function sandbox(label) {
  return fs.mkdtemp(path.join(os.tmpdir(), `zb-training-${label}-`));
}

/** A meminfo file the test controls (the supervisor's watchdog reads it instead of /proc/meminfo). */
export async function meminfo(file, availableGiB) {
  await fs.writeFile(file, `MemTotal:       ${128 * 1024 * 1024} kB\nMemAvailable:   ${Math.round(availableGiB * 1024 * 1024)} kB\nSwapFree:       ${16 * 1024 * 1024} kB\n`);
  return file;
}

/**
 * A run folder with a minimal ai-toolkit config (the shape lib/training/trainer-backends.ts writes).
 * `samples` (a list of {prompt, seed}) turns previews on, as the backend's sample block does:
 * sampling enabled, a step-0 sample unless `skipFirst`, one every `sampleEvery` steps, 960x544 png.
 */
export async function runFolder(root, { steps = 30, saveEvery = 10, samples = null, sampleEvery = saveEvery, skipFirst = false, size = [960, 544], sampleFrames = 1 } = {}) {
  const runDir = path.join(root, "run");
  await fs.mkdir(path.join(runDir, "dataset", "stills"), { recursive: true });
  await fs.mkdir(path.join(runDir, "output"), { recursive: true });
  const train = samples
    ? { steps, disable_sampling: false, skip_first_sample: skipFirst, force_first_sample: false }
    : { steps };
  const config = {
    job: "extension",
    config: {
      name: "lora",
      process: [{
        type: "diffusion_trainer",
        training_folder: path.join(runDir, "output"),
        train,
        save: { save_every: saveEvery },
        datasets: [{ folder_path: path.join(runDir, "dataset", "stills") }],
        model: { name_or_path: "/models/ltx-2.5-22b-dev-transformer-comfy-int8-convrot.safetensors" },
        ...(samples ? { sample: { sampler: "flowmatch", sample_every: sampleEvery, width: size[0], height: size[1], num_frames: sampleFrames, fps: 24, format: "png", guidance_scale: 3.0, sample_steps: 20, walk_seed: false, network_multiplier: 1.0, neg: "", samples } } : {}),
      }],
    },
  };
  await fs.writeFile(path.join(runDir, "config.json"), JSON.stringify(config));
  return runDir;
}

/**
 * The meminfo every supervisor a test launches reads unless the test passes its own: tests/setup.mjs writes it,
 * MemAvailable far above any floor, and names it in ZB_TEST_TRAINER_MEMINFO, which the app's own spec writer honours
 * too (supervisorMeminfoOverride). Read from the live host, the watchdog failed the training tests whenever the Spark
 * was busy (2026-11-20). A spec given `meminfoPath: null` names none, and its supervisor reads /proc/meminfo, as
 * production's does.
 */
export function sandboxMeminfo() {
  const file = process.env.ZB_TEST_TRAINER_MEMINFO;
  if (!file) throw new Error("ZB_TEST_TRAINER_MEMINFO is not set: run the tests with --import ./tests/setup.mjs (npm test), which writes the meminfo a test's supervisor reads instead of this machine's.");
  return file;
}

export async function writeSpec(runDir, { launchId = "L1", fake = {}, argv = null, watchdogGiB = 8, meminfoPath = sandboxMeminfo(), maxSteps = 30, stopGraceS = [5, 3], saveSettleS = 30, referenceLora = null, previews = null, previewWaitMinS = null, nvidiaSmi = ["python3", FAKE_NVIDIA_SMI], ffmpeg = null } = {}) {
  const spec = {
    version: 1,
    launchId,
    runId: "run",
    argv: argv ?? ["python3", FAKE_TRAINER, path.join(runDir, "config.json")],
    cwd: runDir,
    env: { FAKE_AITK: JSON.stringify(fake) },
    parser: "aitk",
    progressDesc: "lora",
    maxSteps,
    checkpointDir: path.join(runDir, "output", "lora"),
    checkpointPrefix: "lora",
    referenceLora,
    watchdogGiB,
    sampleIntervalS: 0.1,
    stopGraceS,
    saveSettleS,
    previews,
    nvidiaSmi,
    nvsmiIntervalS: 0.1,
    sampleWatchS: 0.05,
    ...(previewWaitMinS === null ? {} : { previewWaitMinS }),
    ...(ffmpeg ? { ffmpeg } : {}),
    ...(meminfoPath ? { meminfoPath } : {}),
  };
  await fs.writeFile(path.join(runDir, "supervisor-spec.json"), JSON.stringify(spec));
  return spec;
}

/** Start the real supervisor; resolves when it exits. The fake nvidia-smi lists this run's trainer group. */
export function startSupervisor(runDir, env = {}) {
  const child = spawn("python3", [SUPERVISOR, "--run-dir", runDir], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, FAKE_NVSMI_PIDS_FROM: runDir, ...env } });
  let output = "";
  child.stdout.on("data", (chunk) => { output += chunk; });
  child.stderr.on("data", (chunk) => { output += chunk; });
  const exited = new Promise((resolve) => child.on("exit", (code, signal) => resolve({ code, signal, output })));
  return { child, exited };
}

export async function readJson(file) {
  return JSON.parse(await fs.readFile(file, "utf8"));
}

/** Every line of an append-only .jsonl file the supervisor writes. */
export async function readJsonl(file) {
  const text = await fs.readFile(file, "utf8").catch(() => "");
  return text.split("\n").filter(Boolean).map((line) => JSON.parse(line));
}

/** The tEXt chunks of a PNG: the fake sampler's record of the prompt and seed it read. */
export function pngText(bytes) {
  const out = {};
  let offset = 8;
  while (offset + 8 <= bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const kind = bytes.subarray(offset + 4, offset + 8).toString("latin1");
    if (kind === "tEXt") {
      const data = bytes.subarray(offset + 8, offset + 8 + length);
      const zero = data.indexOf(0);
      out[data.subarray(0, zero).toString("latin1")] = data.subarray(zero + 1).toString("utf8");
    }
    offset += 12 + length;
  }
  return out;
}

export async function waitFor(check, { timeoutMs = 20_000, everyMs = 50, what = "a condition" } = {}) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, everyMs));
  }
}

/** Is this pid alive (and not a zombie)? */
export function alive(pid) {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    return stat.slice(stat.lastIndexOf(")") + 2)[0] !== "Z";
  } catch {
    return false;
  }
}

/* ------------------------------------------------ a fake Spark install */

export const PINNED_COMMIT = "ecee894ed2b1f3716d9d7326693061ec1a3105bb";

async function fakeLora(file, keys = 2) {
  const header = {};
  let offset = 0;
  for (let block = 0; block < keys; block += 1) {
    for (const module of [".attn1.to_q", ".attn1.to_k", ".attn1.to_v", ".attn1.to_out.0", ".attn2.to_q", ".attn2.to_k", ".attn2.to_v", ".attn2.to_out.0", ".ff.net.0.proj", ".ff.net.2"]) {
      for (const [key, shape] of [[`diffusion_model.transformer_blocks.${block}${module}.lora_A.weight`, [16, 64]], [`diffusion_model.transformer_blocks.${block}${module}.lora_B.weight`, [64, 16]]]) {
        header[key] = { dtype: "BF16", shape, data_offsets: [offset, offset + 2048] };
        offset += 2048;
      }
    }
  }
  let text = JSON.stringify(header);
  text += " ".repeat((8 - (text.length % 8)) % 8);
  const head = Buffer.alloc(8);
  head.writeBigUInt64LE(BigInt(Buffer.byteLength(text)));
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, Buffer.concat([head, Buffer.from(text), Buffer.alloc(offset)]));
}

/**
 * The machine the Cockpit trains on, faked under the test's sandbox: ai-toolkit
 * at the pinned commit with the fake trainer as its run.py and the system
 * python3 as its venv's python, a read-only farm linking into ComfyUI's
 * models, the base files (the transformer pinned by a models.tsv of the
 * test's own), and the reference LoRA (key NAMES the fake trainer's
 * checkpoints share, at a different rank). Sets ZB_TRAINERS_DIR and
 * ZB_MODELS_TSV; COMFY_MODELS_DIR is the sandbox's own (tests/setup.mjs).
 */
export async function fakeSparkInstall({ commit = PINNED_COMMIT } = {}) {
  const { createHash } = await import("node:crypto");
  const { execFileSync } = await import("node:child_process");
  const root = await sandbox("install");
  const trainers = path.join(root, "trainers");
  const aitk = path.join(trainers, "ai-toolkit");
  const models = process.env.COMFY_MODELS_DIR;
  await fs.mkdir(path.join(aitk, "venv", "bin"), { recursive: true });
  await fs.mkdir(path.join(aitk, "src", ".git"), { recursive: true });
  const python = execFileSync("sh", ["-c", "command -v python3"], { encoding: "utf8" }).trim();
  await fs.symlink(python, path.join(aitk, "venv", "bin", "python")).catch(() => undefined);
  await fs.copyFile(FAKE_TRAINER, path.join(aitk, "src", "run.py"));
  await fs.writeFile(path.join(aitk, "src", ".git", "HEAD"), `${commit}\n`);
  await fs.writeFile(path.join(aitk, "venv-lock.txt"), "torch==2.13.0+cu130\nfake==1\n");
  const files = {
    "diffusion_models/ltx-2.5-22b-dev-transformer-comfy-int8-convrot.safetensors": Buffer.from("the pinned INT8 dev transformer, faked"),
    "text_encoders/gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors": Buffer.from("gemma, faked"),
    "vae/ltx-2.5-video-vae-conv-bf16.safetensors": Buffer.from("video vae, faked"),
    "vae/ltx-2.5-audio-vae-bf16.safetensors": Buffer.from("audio vae, faked"),
  };
  for (const [locator, bytes] of Object.entries(files)) {
    const real = path.join(models, locator);
    await fs.mkdir(path.dirname(real), { recursive: true });
    await fs.writeFile(real, bytes);
    const farm = path.join(aitk, "models", locator);
    await fs.mkdir(path.dirname(farm), { recursive: true });
    await fs.rm(farm, { force: true });
    await fs.symlink(real, farm);
  }
  await fakeLora(path.join(models, "loras", "ltx-2.5-22b-lora-slow-motion-control-1.0.safetensors"));
  const transformer = files["diffusion_models/ltx-2.5-22b-dev-transformer-comfy-int8-convrot.safetensors"];
  const tsv = path.join(root, "models.tsv");
  await fs.writeFile(tsv, [
    "# the test's pins",
    ["Lightricks/LTX-2.5", "diffusion_models/ltx-2.5-22b-dev-transformer-comfy-int8-convrot.safetensors", "diffusion_models", createHash("sha256").update(transformer).digest("hex"), String(transformer.length), "ltx25-dev"].join("\t"),
    "",
  ].join("\n"));
  process.env.ZB_TRAINERS_DIR = trainers;
  process.env.ZB_MODELS_TSV = tsv;
  return { root, trainers, aitk, tsv, transformerSha256: createHash("sha256").update(transformer).digest("hex") };
}
