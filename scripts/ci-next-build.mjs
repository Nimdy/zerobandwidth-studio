#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { assertResolvedBuildLog } from "./check-next-build-log.mjs";

const sandbox = mkdtempSync(path.join(os.tmpdir(), "zerobandwidth-next-build-"));
const databasePath = path.join(sandbox, "sqlite", "cockpit.db");
const projectData = path.join(sandbox, "project-data");
const ingredientsData = path.join(sandbox, "ingredients-data");
const comfyInput = path.join(sandbox, "comfy-input");
const comfyOutput = path.join(sandbox, "comfy-output");
const comfyModels = path.join(sandbox, "comfy-models");
const repositoryData = path.resolve(process.cwd(), "data");

try {
  assert.equal(
    path.resolve(databasePath).startsWith(`${repositoryData}${path.sep}`),
    false,
    "CI production build must never use the repository data directory",
  );
  for (const directory of [
    path.dirname(databasePath),
    projectData,
    ingredientsData,
    comfyInput,
    comfyOutput,
    comfyModels,
  ]) {
    mkdirSync(directory, { recursive: true });
  }

  const result = spawnSync("npm", ["run", "build"], {
    cwd: process.cwd(),
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    env: {
      ...process.env,
      CI: "true",
      NODE_TEST_CONTEXT: "ci-next-build",
      COCKPIT_DB_PATH: databasePath,
      ZB_TEST_PROJECT_DATA_DIR: projectData,
      ZB_TEST_INGREDIENTS_DATA_DIR: ingredientsData,
      COMFY_INPUT_DIR: comfyInput,
      COMFY_OUTPUT_DIR: comfyOutput,
      COMFY_MODELS_DIR: comfyModels,
      COMFY_LOG: path.join(sandbox, "comfyui.log"),
      COMFY_URL: "http://127.0.0.1:1",
      BRAIN_URL: "http://127.0.0.1:1",
      COCKPIT_PYTHON: path.join(sandbox, "intentionally-absent-python"),
      START_BRAIN: "0",
      NEXT_TELEMETRY_DISABLED: "1",
      CI_GPU_AVAILABLE: "0",
      CI_COMFYUI_AVAILABLE: "0",
    },
  });
  process.stdout.write(result.stdout || "");
  process.stderr.write(result.stderr || "");
  assert.equal(result.status, 0, "isolated Next production build failed");
  assertResolvedBuildLog(`${result.stdout || ""}\n${result.stderr || ""}`);
} finally {
  rmSync(sandbox, { recursive: true, force: true });
}
