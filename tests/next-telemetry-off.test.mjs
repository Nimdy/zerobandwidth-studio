/**
 * NEXT.JS TELEMETRY AND ITS NPM-REGISTRY UPGRADE CHECK STAY OFF (owner, 2026-11-23:
 * "Disable it. Use the documented Next.js mechanism, including
 * NEXT_TELEMETRY_DISABLED=1, wherever necessary for development, builds, runtime
 * processes, and supported installation scripts. Verify that the effective
 * configuration disables Next.js telemetry.").
 *
 * Each path that starts Next is RUN here against a stand-in that writes down
 * what Next would have been told, never matched as text: the package.json
 * scripts through `sh -c` (as npm runs them), npm run dev's orchestrator, and
 * the build wrapper that CI and setup-studio.sh's build stage run. The Spark's
 * unit launcher and deploy build are run in tests/studio-launcher.test.mjs, and
 * the .env.local a new Spark install writes in
 * tests/python/spark_clean_install_cases.py.
 *
 * Two tests read the INSTALLED Next, so an upgrade that renamed either switch
 * fails here rather than quietly turning it back on: its telemetry store reads
 * the variable as off (and, with the variable absent, on), and its own config
 * loader returns `experimental.agentUpgrade: false` for this repository's
 * next.config.ts, where Next's default is "security".
 *
 * Break-tested 2026-11-23, each on its own: dropping the variable from the
 * package.json build script, from the orchestrator's Next spawn and from the
 * CI build wrapper, and dropping `agentUpgrade: false`, each failed the test
 * that covers it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const REPO = process.cwd();

function scratch(t, prefix) {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function executable(file, body) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
}

/** The environment a launcher hands down, with no telemetry setting of its own to hide behind. */
function withoutTelemetrySetting(env) {
  const copy = { ...env };
  delete copy.NEXT_TELEMETRY_DISABLED;
  return copy;
}

test("every package.json script that starts Next tells it telemetry is off", (t) => {
  const dir = scratch(t, "zb-next-telemetry-scripts-");
  const bin = path.join(dir, "bin");
  const log = path.join(dir, "calls.log");
  writeFileSync(log, "");
  /* `npm run check:runtime` passes; node writes down what Next would have been told and stops. */
  executable(path.join(bin, "npm"), `printf 'npm %s\\n' "$*" >> '${log}'`);
  executable(path.join(bin, "node"), `printf 'node telemetry=%s %s\\n' "\${NEXT_TELEMETRY_DISABLED-unset}" "$*" >> '${log}'`);
  const { scripts } = JSON.parse(readFileSync(path.join(REPO, "package.json"), "utf8"));
  const starters = Object.keys(scripts).filter((name) => /next\/dist\/bin\/next\b/.test(scripts[name])).sort();
  for (const name of ["build", "dev:ui-only", "start"]) {
    assert.ok(starters.includes(name), `${name} still starts Next directly, so it is checked here`);
  }
  for (const name of starters) {
    writeFileSync(log, "");
    const run = spawnSync("sh", ["-c", scripts[name]], {
      cwd: REPO,
      encoding: "utf8",
      env: { PATH: `${bin}:/usr/bin:/bin`, HOME: dir },
    });
    assert.equal(run.status, 0, `${name}: ${run.stdout}${run.stderr}`);
    const nextLines = readFileSync(log, "utf8").split("\n").filter((line) => /^node .*next\/dist\/bin\/next /.test(line));
    assert.equal(nextLines.length, 1, `${name} starts Next once:\n${readFileSync(log, "utf8")}`);
    assert.match(nextLines[0], /^node telemetry=1 /, `npm run ${name} must start Next with NEXT_TELEMETRY_DISABLED=1`);
  }
});

test("npm run dev's orchestrator starts next dev with telemetry off", async (t) => {
  const dir = scratch(t, "zb-next-telemetry-dev-");
  /* A stand-in Next where the orchestrator looks for one, under its working directory. */
  const record = path.join(dir, "next.json");
  const fakeNext = path.join(dir, "node_modules/next/dist/bin/next");
  mkdirSync(path.dirname(fakeNext), { recursive: true });
  writeFileSync(fakeNext, `require("node:fs").writeFileSync(${JSON.stringify(record)}, JSON.stringify({ argv: process.argv.slice(2), telemetry: process.env.NEXT_TELEMETRY_DISABLED ?? null }));\n`);
  /* ComfyUI answers, so the orchestrator starts nothing of its own before Next. */
  const comfy = http.createServer((request, response) => {
    response.writeHead(200, { "content-type": "application/json" });
    response.end("{}");
  });
  await new Promise((resolve) => comfy.listen(0, "127.0.0.1", resolve));
  t.after(() => comfy.close());
  /* NODE_ENV=test keeps a developer's .env.local out, as Next's own loader does. */
  const env = withoutTelemetrySetting({
    ...process.env,
    COMFY_URL: `http://127.0.0.1:${comfy.address().port}`,
    START_BRAIN: "0",
    NODE_ENV: "test",
  });
  delete env.ZB_DEV_HOSTNAME;
  const child = spawn(process.execPath, [path.join(REPO, "scripts", "dev-with-comfy.mjs")], { cwd: dir, env, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  child.stdout.on("data", (chunk) => { output += chunk; });
  child.stderr.on("data", (chunk) => { output += chunk; });
  const code = await new Promise((resolve) => child.on("close", resolve));
  assert.equal(code, 0, output);
  const seen = JSON.parse(readFileSync(record, "utf8"));
  assert.deepEqual(seen.argv, ["dev", "--webpack"], output);
  assert.equal(seen.telemetry, "1", "npm run dev must start next dev with NEXT_TELEMETRY_DISABLED=1");
});

test("the CI build (npm run ci:build) runs npm run build with telemetry off", (t) => {
  const dir = scratch(t, "zb-next-telemetry-ci-");
  const bin = path.join(dir, "bin");
  const log = path.join(dir, "calls.log");
  writeFileSync(log, "");
  executable(path.join(bin, "npm"), `printf 'npm telemetry=%s %s\\n' "\${NEXT_TELEMETRY_DISABLED-unset}" "$*" >> '${log}'`);
  const run = spawnSync(process.execPath, [path.join(REPO, "scripts", "ci-next-build.mjs")], {
    cwd: REPO,
    encoding: "utf8",
    env: withoutTelemetrySetting({ ...process.env, PATH: `${bin}:${process.env.PATH}` }),
  });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.deepEqual(readFileSync(log, "utf8").trim().split("\n"), ["npm telemetry=1 run build"]);
});

/** Run a probe against the installed Next in a fresh process, with its own HOME so no account config is read or written. */
function probeNext(t, probe, extraEnv = {}) {
  const home = scratch(t, "zb-next-telemetry-home-");
  const result = spawnSync(process.execPath, ["-e", probe], {
    cwd: REPO,
    encoding: "utf8",
    timeout: 120_000,
    env: { PATH: process.env.PATH, HOME: home, ...extraEnv },
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const last = result.stdout.trim().split("\n").filter(Boolean).at(-1) ?? "";
  return JSON.parse(last);
}

test("the installed Next reads NEXT_TELEMETRY_DISABLED=1 as telemetry off, and records it without the variable", (t) => {
  const probe = `
const { Telemetry } = require("next/dist/telemetry/storage");
const telemetry = new Telemetry({ distDir: require("node:path").join(process.env.HOME, ".next") });
console.log(JSON.stringify({ enabled: telemetry.isEnabled, disabled: telemetry.isDisabled }));`;
  assert.deepEqual(probeNext(t, probe, { NEXT_TELEMETRY_DISABLED: "1" }), { enabled: false, disabled: true });
  /* The control: a fresh account with no setting records telemetry, so the variable is what turns it off. */
  assert.deepEqual(probeNext(t, probe), { enabled: true, disabled: false });
});

test("the effective Next config turns the registry upgrade check off for dev and for build", (t) => {
  const probe = `
const loadConfig = require("next/dist/server/config").default;
const { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD } = require("next/constants");
const { defaultConfig } = require("next/dist/server/config-shared");
(async () => {
  const seen = { nextDefault: defaultConfig.experimental.agentUpgrade };
  for (const [name, phase] of [["dev", PHASE_DEVELOPMENT_SERVER], ["build", PHASE_PRODUCTION_BUILD]]) {
    seen[name] = (await loadConfig(phase, process.cwd(), { silent: true })).experimental.agentUpgrade;
  }
  console.log(JSON.stringify(seen));
})().catch((error) => { console.error(error); process.exit(1); });`;
  /* Next's own default is the check this repository turns off; if it ever stops being, this says so. */
  assert.deepEqual(probeNext(t, probe), { nextDefault: "security", dev: false, build: false });
});
