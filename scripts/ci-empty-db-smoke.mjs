#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";

const sandbox = mkdtempSync(path.join(os.tmpdir(), "zerobandwidth-empty-db-smoke-"));
const databasePath = path.join(sandbox, "sqlite", "cockpit.db");
const repositoryData = path.resolve(process.cwd(), "data");

try {
  const resolvedDatabase = path.resolve(databasePath);
  assert.equal(
    resolvedDatabase.startsWith(`${repositoryData}${path.sep}`),
    false,
    "CI database smoke must never run inside the repository data directory",
  );

  const projectData = path.join(sandbox, "project-data");
  const ingredientsData = path.join(sandbox, "ingredients-data");
  const comfyInput = path.join(sandbox, "comfy-input");
  const comfyOutput = path.join(sandbox, "comfy-output");
  const comfyModels = path.join(sandbox, "comfy-models");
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

  const result = spawnSync(
    process.execPath,
    [
      "--experimental-strip-types",
      "--disable-warning=ExperimentalWarning",
      "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
      "--conditions",
      "react-server",
      "--import",
      "./scripts/register-path-aliases.mjs",
      "scripts/init-db.ts",
    ],
    {
      cwd: process.cwd(),
      encoding: "utf8",
      env: {
        ...process.env,
        CI: "true",
        NODE_ENV: "test",
        NODE_TEST_CONTEXT: "ci-empty-db-smoke",
        COCKPIT_DB_PATH: databasePath,
        ZB_TEST_PROJECT_DATA_DIR: projectData,
        ZB_TEST_INGREDIENTS_DATA_DIR: ingredientsData,
        COMFY_INPUT_DIR: comfyInput,
        COMFY_OUTPUT_DIR: comfyOutput,
        COMFY_MODELS_DIR: comfyModels,
        COMFY_LOG: path.join(sandbox, "comfyui.log"),
        COCKPIT_PYTHON: path.join(sandbox, "intentionally-absent-python"),
      },
    },
  );

  assert.equal(
    result.status,
    0,
    `isolated db:init failed\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
  );
  assert.equal(existsSync(databasePath), true, "db:init must create the isolated database");

  const database = new DatabaseSync(databasePath, { readOnly: true });
  try {
    const integrity = database.prepare("PRAGMA integrity_check").get();
    assert.equal(integrity.integrity_check, "ok", "the isolated database must pass integrity_check");

    for (const table of [
      "cockpit_jobs",
      "telemetry_render_attempts",
      "telemetry_workflow_snapshots",
    ]) {
      const row = database
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
        .get(table);
      assert.equal(row?.name, table, `db:init must create ${table}`);
    }

    const jobs = database.prepare("SELECT COUNT(*) AS count FROM cockpit_jobs").get();
    assert.equal(jobs.count, 0, "a fresh CI smoke database must contain no jobs");
  } finally {
    database.close();
  }

  console.log("Isolated empty-database smoke passed.");
} finally {
  rmSync(sandbox, { recursive: true, force: true });
}
