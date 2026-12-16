import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import assert from "node:assert/strict";

test("pre-Next scripts load .env.local without overriding explicit shell authority", async () => {
  const sandbox = await mkdtemp(path.join(os.tmpdir(), "zerobandwidth-env-contract-"));
  const helper = path.resolve("scripts/load-repo-env.mjs");
  try {
    await writeFile(
      path.join(sandbox, ".env.local"),
      "COMFY_URL=http://127.0.0.1:9999\nCOCKPIT_PYTHON=/qualified/from-file/python\n",
      "utf8",
    );
    const childEnv = { ...process.env, COMFY_URL: "http://127.0.0.1:8188" };
    delete childEnv.COCKPIT_PYTHON;
    const result = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "--eval",
        `import { loadRepoLocalEnv } from ${JSON.stringify(new URL(`file://${helper}`).href)}; loadRepoLocalEnv(process.argv[1]); console.log(JSON.stringify({ comfy: process.env.COMFY_URL, py: process.env.COCKPIT_PYTHON }));`,
        sandbox,
      ],
      {
        encoding: "utf8",
        env: childEnv,
      },
    );

    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), {
      comfy: "http://127.0.0.1:8188",
      py: "/qualified/from-file/python",
    });
  } finally {
    await rm(sandbox, { recursive: true, force: true });
  }
});

test("every documented pre-Next runtime check loads the repository-local environment first", async () => {
  for (const file of [
    "scripts/dev-with-comfy.mjs",
    "scripts/check-runtime.mjs",
    "scripts/doctor.mjs",
    "scripts/reset-cockpit.mjs",
  ]) {
    const source = await readFile(file, "utf8");
    assert.match(source, /loadRepoLocalEnv\(\)/, `${file} must load .env.local before resolving paths`);
  }
});

test("the outside-Next environment loader is a direct, version-matched dependency", async () => {
  const packageJson = JSON.parse(await readFile("package.json", "utf8"));
  assert.match(packageJson.dependencies.next, /^\d+\.\d+\.\d+$/, "next is pinned exactly");
  assert.equal(packageJson.dependencies["@next/env"], packageJson.dependencies.next);
  const lock = JSON.parse(await readFile("package-lock.json", "utf8"));
  assert.equal(lock.packages["node_modules/next"].version, packageJson.dependencies.next);
  assert.equal(lock.packages["node_modules/@next/env"].version, packageJson.dependencies.next);
});

test("the orchestrator derives its launcher from COMFY_DIR unless COMFY_START is explicit", async () => {
  const source = await readFile("scripts/dev-with-comfy.mjs", "utf8");
  assert.match(source, /const COMFY_DIR = process\.env\.COMFY_DIR \?\?/);
  assert.match(source, /const COMFY_START = process\.env\.COMFY_START \?\? path\.join\(COMFY_DIR, "start\.sh"\)/);
});
