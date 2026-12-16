import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
  // The workflow runs the suite in shards; locally ci:cpu still runs all of it through ci:test.
  assert.equal(packageJson.scripts["ci:test:shard"], "node scripts/ci-test-shard.mjs");
});

test("a test shard runs npm test's own command with the shard flag before its one file list", async () => {
  const { composeShardCommand, parseShard } = await import("../scripts/ci-test-shard.mjs");
  const packageJson = JSON.parse(await readFile("package.json", "utf8"));
  const sharded = composeShardCommand(packageJson.scripts.test, "2/4");
  assert.equal(sharded, packageJson.scripts.test.replace(" --test tests/", " --test-shard=2/4 --test tests/"));

  assert.deepEqual(parseShard("3/4"), { index: 3, total: 4 });
  for (const bad of ["", "0/4", "5/4", "1-4", "a/b", "1/0", "/4", undefined]) {
    assert.equal(parseShard(bad), null, `${JSON.stringify(bad)} is not a shard`);
    assert.throws(() => composeShardCommand(packageJson.scripts.test, bad), /CI_TEST_SHARD/);
  }
  assert.throws(() => composeShardCommand("node --test a.mjs && node --test b.mjs", "1/2"), /exactly one "--test"/);
  assert.throws(() => composeShardCommand("node a.mjs", "1/2"), /exactly one "--test"/);

  const refused = spawnSync(process.execPath, ["scripts/ci-test-shard.mjs"], {
    cwd: process.cwd(),
    encoding: "utf8",
    env: { ...process.env, CI_TEST_SHARD: "0/4" },
  });
  assert.equal(refused.status, 2, refused.stdout + refused.stderr);
  assert.match(refused.stderr, /CI_TEST_SHARD must be/);
});

test("the shards together run every test file exactly once", async () => {
  const { composeShardCommand } = await import("../scripts/ci-test-shard.mjs");
  const sandbox = mkdtempSync(path.join(os.tmpdir(), "zb-ci-shard-coverage-"));
  const marks = path.join(sandbox, "marks");
  try {
    mkdirSync(marks);
    const files = Array.from({ length: 11 }, (_, index) => `f${String(index).padStart(2, "0")}.test.mjs`);
    for (const file of files) {
      writeFileSync(
        path.join(sandbox, file),
        `import { appendFileSync } from "node:fs";\nimport { test } from "node:test";\n` +
          `test("mark", () => appendFileSync(${JSON.stringify(path.join(marks, file))}, "x"));\n`,
      );
    }
    const total = 3;
    for (let index = 1; index <= total; index += 1) {
      const command = composeShardCommand(`"${process.execPath}" --test *.test.mjs`, `${index}/${total}`);
      const { NODE_TEST_CONTEXT: _child, ...env } = process.env; // a top-level runner, as in CI
      const run = spawnSync(command, { cwd: sandbox, shell: true, encoding: "utf8", env });
      assert.equal(run.status, 0, `shard ${index}/${total}\n${run.stdout}\n${run.stderr}`);
    }
    for (const file of files) {
      const mark = path.join(marks, file);
      assert.ok(existsSync(mark), `${file} ran in no shard`);
      assert.equal(readFileSync(mark, "utf8"), "x", `${file} ran in more than one shard`);
    }
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
});

test("the workflow's test shards are 1..N of N and one result check requires the checks and every shard", async () => {
  const workflow = await readFile(".github/workflows/cpu-ci.yml", "utf8");
  const shards = /^\s*shard:\s*\[([^\]]*)\]/m.exec(workflow);
  assert.ok(shards, "the tests job declares a shard matrix");
  const indices = shards[1].split(",").map((item) => Number(item.trim()));
  const declared = /CI_TEST_SHARD:\s*\$\{\{\s*matrix\.shard\s*\}\}\/(\d+)/.exec(workflow);
  assert.ok(declared, "each shard job names its shard as matrix.shard/total");
  const total = Number(declared[1]);
  assert.deepEqual(indices, Array.from({ length: total }, (_, index) => index + 1));
  assert.match(workflow, /name:\s*CPU tests, shard \$\{\{ matrix\.shard \}\} of (\d+)/);
  assert.equal(/of (\d+) \(no GPU/.exec(workflow)?.[1], String(total), "the job name states the same total");
  assert.match(workflow, /fail-fast:\s*false/);
  assert.match(workflow, /npm run ci:test:shard/);

  const result = workflow.slice(workflow.indexOf("\n  result:"));
  assert.match(result, /needs:\s*\[checks, tests\]/);
  assert.match(result, /if:\s*always\(\)/);
  assert.match(result, /test "\$CHECKS_RESULT" = success/);
  assert.match(result, /test "\$TESTS_RESULT" = success/);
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
    "npm run ci:test:shard",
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
