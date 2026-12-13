import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

test("package exposes every public-alpha CPU validation gate explicitly", async () => {
  const packageJson = JSON.parse(await readFile("package.json", "utf8"));
  const expected = {
    "ci:test": "npm test",
    "ci:typecheck": "tsc --noEmit",
    "ci:build": "node scripts/ci-next-build.mjs",
    "ci:whitespace": "node scripts/check-ci-whitespace.mjs",
    "ci:shell": "node scripts/check-shell-syntax.mjs",
    "ci:python": "node scripts/check-python-syntax.mjs",
    "ci:db-smoke": "node scripts/ci-empty-db-smoke.mjs",
  };

  for (const [name, command] of Object.entries(expected)) {
    assert.equal(packageJson.scripts[name], command, `${name} must remain an explicit, reviewable gate`);
  }

  for (const name of Object.keys(expected)) {
    assert.match(
      packageJson.scripts["ci:cpu"],
      new RegExp(`(?:^|&&\\s*)npm run ${name.replace(":", "\\:")}(?:\\s*&&|$)`),
      `ci:cpu must include ${name}`,
    );
  }
});

test("empty-database smoke always ignores inherited database paths", () => {
  const sandbox = mkdtempSync(path.join(os.tmpdir(), "zerobandwidth-ci-smoke-contract-"));
  const inheritedPath = path.join(sandbox, "would-be-live", "cockpit.db");
  try {
    const result = spawnSync(process.execPath, ["scripts/ci-empty-db-smoke.mjs"], {
      cwd: process.cwd(),
      encoding: "utf8",
      env: { ...process.env, COCKPIT_DB_PATH: inheritedPath },
    });

    assert.equal(
      result.status,
      0,
      `isolated smoke failed\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
    );
    assert.match(result.stdout, /Isolated empty-database smoke passed/);
    assert.equal(result.stdout.includes(inheritedPath), false, "the inherited database path must be ignored");
    assert.equal(existsSync(inheritedPath), false, "the inherited database path must remain untouched");
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
});

test("CI production build forces mutable runtime roots into a disposable sandbox", async () => {
  const source = await readFile("scripts/ci-next-build.mjs", "utf8");
  assert.match(source, /mkdtempSync\(path\.join\(os\.tmpdir\(\)/);
  assert.match(source, /NODE_TEST_CONTEXT:\s*"ci-next-build"/);
  for (const variable of [
    "COCKPIT_DB_PATH",
    "ZB_TEST_PROJECT_DATA_DIR",
    "ZB_TEST_INGREDIENTS_DATA_DIR",
    "COMFY_INPUT_DIR",
    "COMFY_OUTPUT_DIR",
    "COMFY_MODELS_DIR",
  ]) {
    assert.match(source, new RegExp(`${variable}:\\s*`), `${variable} must be forced by the build wrapper`);
  }
  assert.match(source, /rmSync\(sandbox,\s*\{\s*recursive:\s*true,\s*force:\s*true\s*\}\)/);
});

test("shell syntax gate validates every shipped shell script", () => {
  const result = spawnSync("npm", ["run", "ci:shell", "--silent"], {
    cwd: process.cwd(),
    encoding: "utf8",
  });
  assert.equal(
    result.status,
    0,
    `shell syntax gate failed\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
  );
  assert.match(result.stdout, /Shell syntax passed for \d+ files/);
});

test("shell syntax gate parses service-named bytes without executing them and refuses malformed bytes", () => {
  const sandbox = mkdtempSync(path.join(os.tmpdir(), "zb-shell-parser-contract-"));
  const checker = path.resolve("scripts/check-shell-syntax.mjs");
  const script = path.join(sandbox, "forensics-server.sh");
  try {
    const initialized = spawnSync("git", ["init", "--quiet", sandbox], { encoding: "utf8" });
    assert.equal(initialized.status, 0, initialized.stderr);
    writeFileSync(script, "#!/usr/bin/env bash\n: > unexpectedly-executed\n");
    const valid = spawnSync(process.execPath, [checker], { cwd: sandbox, encoding: "utf8" });
    assert.equal(valid.status, 0, valid.stdout + valid.stderr);
    assert.match(valid.stdout, /Shell syntax passed for 1 files/);
    assert.equal(existsSync(path.join(sandbox, "unexpectedly-executed")), false);
    writeFileSync(script, "#!/usr/bin/env bash\nif then\n");
    const malformed = spawnSync(process.execPath, [checker], { cwd: sandbox, encoding: "utf8" });
    assert.notEqual(malformed.status, 0);
    assert.match(malformed.stderr, /forensics-server\.sh/);
    assert.match(malformed.stderr, /syntax error/);
    assert.equal(existsSync(path.join(sandbox, "unexpectedly-executed")), false);
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
});

test("Python syntax gate compiles every shipped Python source", () => {
  const result = spawnSync("npm", ["run", "ci:python", "--silent"], {
    cwd: process.cwd(),
    encoding: "utf8",
  });
  assert.equal(
    result.status,
    0,
    `Python syntax gate failed\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
  );
  assert.match(result.stdout, /Python syntax passed for \d+ files/);
});

test("whitespace gate runs git diff --check against the selected change range", () => {
  const result = spawnSync("npm", ["run", "ci:whitespace", "--silent"], {
    cwd: process.cwd(),
    encoding: "utf8",
    env: { ...process.env, CI_DIFF_BASE: "" },
  });
  assert.equal(
    result.status,
    0,
    `whitespace gate failed\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
  );
  assert.match(result.stdout, /git diff --check passed/);
});

test("GitHub Actions defines the complete CPU-only public-alpha gate with immutable action revisions", async () => {
  const workflow = await readFile(".github/workflows/cpu-ci.yml", "utf8");

  for (const required of [
    "actions/checkout@34e114876b0b11c390a56381ad16ebd13914f8d5",
    "actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020",
    "actions/setup-python@a26af69be951a213d495a4c3e4e4022e16d87065",
    "npm ci",
    "npm run ci:whitespace",
    "npm run ci:shell",
    "npm run ci:python",
    "npm run ci:typecheck",
    "npm run ci:test",
    "npm run ci:db-smoke",
    "npm run ci:build",
  ]) {
    assert.match(workflow, new RegExp(required.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }

  assert.doesNotMatch(
    workflow,
    /uses:\s*actions\/(?:checkout|setup-node|setup-python)@v\d+/,
    "release CI actions must not float on mutable major-version tags",
  );

  assert.match(workflow, /node-version:\s*["']?22["']?/);
  assert.match(
    workflow,
    /runs-on:\s*ubuntu-24\.04/,
    "release CI must use the documented Ubuntu release, not a floating runner alias",
  );
  assert.doesNotMatch(workflow, /runs-on:\s*ubuntu-latest/);
  assert.match(workflow, /fetch-depth:\s*0/);
  assert.match(workflow, /CI_DIFF_BASE:\s*\$\{\{/);
  assert.match(workflow, /CI_GPU_AVAILABLE:\s*["']0["']/);
  assert.match(workflow, /CI_COMFYUI_AVAILABLE:\s*["']0["']/);
  assert.doesNotMatch(workflow, /^\s*COCKPIT_DB_PATH:/m, "the full test suite must choose per-process databases");
  assert.doesNotMatch(
    workflow,
    /npm run (?:dev|start)|nvidia-smi|\bcuda\b|ComfyUI\/(?:start|setup)|start\.sh/i,
    "CPU CI must not start or claim GPU/ComfyUI services",
  );
  assert.doesNotMatch(workflow, /continue-on-error:\s*true/);
});
