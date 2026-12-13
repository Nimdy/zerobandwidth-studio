import { register } from "node:module";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { installCpuGpuDenial, requireCpuKernelFence } from "./cpu-gpu-denial.mjs";

register(new URL("../scripts/path-alias-resolver.mjs", import.meta.url));

// `node --test` gives every test file its own process and sets
// NODE_TEST_CONTEXT there (not in the parent test runner). Establish disposable
// defaults before application modules are imported so an indirect telemetry,
// activity, project-store, or Ingredients write can never land in real runtime
// data. Individual tests remain free to replace these paths with a fixture of
// their own before importing the module under test.
if (process.env.NODE_TEST_CONTEXT) {
  // Data sandboxes alone do not isolate production services or CUDA. The
  // ordinary suite has no GPU bypass; authorized native tests use tests/live.
  requireCpuKernelFence();
  installCpuGpuDenial();
  // Pin the 5090 policy in the CPU suite so guardian floors cannot drift to
  // an unmeasured Spark profile during unit tests.
  process.env.COCKPIT_HARDWARE_PROFILE ||= "rtx5090";
  const sandbox = mkdtempSync(
    path.join(os.tmpdir(), `zerobandwidth-test-${process.pid}-${randomUUID()}-`),
  );
  const projectData = path.join(sandbox, "project-data");
  const ingredientsData = path.join(sandbox, "ingredients-data");
  const comfyInput = path.join(sandbox, "comfy-input");
  const comfyOutput = path.join(sandbox, "comfy-output");
  const comfyModels = path.join(sandbox, "comfy-models");
  mkdirSync(projectData, { recursive: true });
  mkdirSync(ingredientsData, { recursive: true });
  mkdirSync(comfyInput, { recursive: true });
  mkdirSync(comfyOutput, { recursive: true });
  mkdirSync(comfyModels, { recursive: true });

  // Preserve an explicit fixture path inherited by a subprocess test. The
  // receipt migration tests intentionally spawn a second Node process against
  // a database they prepared; replacing that path here would make the test
  // exercise an unrelated empty database.
  process.env.COCKPIT_DB_PATH ||= path.join(sandbox, "cockpit.db");
  process.env.ZB_TEST_PROJECT_DATA_DIR ||= projectData;
  process.env.ZB_TEST_INGREDIENTS_DATA_DIR ||= ingredientsData;
  // The Riemann private-identity registry: never the operator's ~/.local/share one (it is created 0700 on first use).
  process.env.RIEMANN_IDENTITY_ROOT ||= path.join(sandbox, "riemann-identities");
  // General IO helpers capture these roots at module evaluation. Force safe
  // defaults so an omitted fixture can never fall through to ~/ComfyUI.
  process.env.COMFY_INPUT_DIR = comfyInput;
  process.env.COMFY_OUTPUT_DIR = comfyOutput;
  // Never let a test's omitted modelsDir fall through to ~/ComfyUI/models.
  process.env.COMFY_MODELS_DIR = comfyModels;
  process.env.COMFY_LOG = path.join(sandbox, "comfyui-server.log");
  // Nor may an adapter import read a real trainer's runs (~/work/zb-studio/trainers).
  const trainers = path.join(sandbox, "trainers");
  mkdirSync(trainers, { recursive: true });
  process.env.COCKPIT_TRAINERS_DIR = trainers;
  // The planner service's restore record and lock, and the Spark mode file: never the real ~/cockpit-brain or ~/.config/zb-studio.
  process.env.ZB_PLANNER_STATE_DIR = path.join(sandbox, "planner-state");
  process.env.ZB_STUDIO_STATE_DIR = path.join(sandbox, "studio-state");
  // Forensic originals, scratch and exports must never touch private runtime evidence.
  process.env.COCKPIT_FORENSICS_ROOT ||= path.join(sandbox, "forensics");
  // The trainer supervisor samples nvidia-smi at 1 Hz; a test never reads this machine's GPU.
  process.env.ZB_NVIDIA_SMI = path.join(sandbox, "no-nvidia-smi");
  // Nor does its MemAvailable watchdog read this machine's pool: on a busy Spark
  // (the planner and ComfyUI resident) the host sits under the 8 GiB floor and
  // the watchdog killed every fake trainer (2026-11-20). Every supervisor a
  // test launches reads this file instead, through the fixtures' writeSpec and
  // the app's own spec (supervisorMeminfoOverride, honoured under node --test
  // only), unless the test passes its own, as the watchdog test does.
  const meminfo = path.join(sandbox, "meminfo");
  const kB = (gib) => `${gib * 1024 * 1024} kB`;
  writeFileSync(meminfo, `MemTotal:       ${kB(256)}\nMemAvailable:   ${kB(240)}\nSwapTotal:      ${kB(16)}\nSwapFree:       ${kB(16)}\n`);
  process.env.ZB_TEST_TRAINER_MEMINFO = meminfo;

  process.once("exit", () => {
    rmSync(sandbox, { recursive: true, force: true });
  });
}
