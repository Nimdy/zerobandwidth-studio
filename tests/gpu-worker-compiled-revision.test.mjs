import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createRequire } from "node:module";
import { createGpuWorkerHost, blankGpuWorkerHostState } from "@/lib/projects/gpu-worker-host";

const require = createRequire(import.meta.url);
const { webpack } = require("next/dist/compiled/webpack/webpack");

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "worker-compile-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(path.join(root, "leaf.js"), "export const value = 'original';");
  await fs.writeFile(path.join(root, "dependency.js"), "export { value } from './leaf.js';");
  await fs.writeFile(path.join(root, "worker.js"), `import { value } from './dependency.js';
    export const revision = "__ZB_GPU_WORKER_COMPILED_REVISION__";
    export const execute = () => value;
  `);
  await fs.writeFile(path.join(root, "first.js"), "export * from './worker.js';");
  await fs.writeFile(path.join(root, "cold.js"), "export * from './worker.js'; export const unrelated = 1;");
  return root;
}

async function compile(root, plugin, entries = { first: "./first.js" }) {
  const compiler = webpack({ mode: "development", context: root, target: "node", devtool: false,
    entry: entries, output: { path: path.join(root, "out"), filename: "[name].cjs", library: { type: "commonjs2" } },
    optimization: { minimize: false, concatenateModules: false }, plugins: plugin ? [plugin] : [],
  });
  try {
    const stats = await new Promise((resolve, reject) => compiler.run((error, result) => error ? reject(error) : resolve(result)));
    assert.equal(stats.hasErrors(), false, stats.toString({ all: false, errors: true }));
  } finally { await new Promise((resolve, reject) => compiler.close(error => error ? reject(error) : resolve())); }
  const result = {};
  for (const name of Object.keys(entries)) {
    const file = path.join(root, "out", `${name}.cjs`);
    delete require.cache[file];
    result[name] = { exports: require(file), bytes: await fs.readFile(file, "utf8") };
  }
  return result;
}

test("cached worker chunks receive a new token when only their dependency is rebuilt", async t => {
  const root = await fixture(t);
  // Newly written files can fall inside webpack's timestamp accuracy window,
  // invalidating the worker snapshot even though only the leaf changed. Start
  // with settled timestamps so this regression always exercises the cache.
  const settled = new Date(Date.now() - 60_000);
  for (const file of ["leaf.js", "dependency.js", "worker.js", "first.js", "cold.js"]) {
    await fs.utimes(path.join(root, file), settled, settled);
  }
  const Plugin = require("../scripts/gpu-worker-revision-plugin.cjs");
  const plugin = new Plugin(path.join(root, "worker.js"));
  const compiler = webpack({ mode: "development", context: root, target: "node", devtool: false,
    cache: { type: "memory" }, entry: { worker: "./first.js" },
    output: { path: path.join(root, "cached"), filename: "[name].cjs", library: { type: "commonjs2" } },
    optimization: { concatenateModules: false, runtimeChunk: "single",
      splitChunks: { chunks: "all", cacheGroups: { leaf: { test: /leaf\.js$/, name: "leaf", enforce: true } } } },
    plugins: [plugin],
  });
  t.after(() => new Promise(resolve => compiler.close(resolve)));
  let builtWorkers = 0;
  compiler.hooks.compilation.tap("Fixture", compilation => compilation.hooks.buildModule.tap("Fixture", module => {
    if (module.resource === path.join(root, "worker.js")) builtWorkers += 1;
  }));
  const run = async () => {
    const stats = await new Promise((resolve, reject) => compiler.run((error, value) => error ? reject(error) : resolve(value)));
    assert.equal(stats.hasErrors(), false, stats.toString({ all: false, errors: true }));
    const file = path.join(root, "cached/worker.cjs");
    for (const cached of Object.keys(require.cache)) if (cached.startsWith(path.join(root, "cached/"))) delete require.cache[cached];
    return require(file);
  };
  const first = await run();
  // Retain the compiled worker while its indirect dependency alone changes.
  await fs.writeFile(path.join(root, "leaf.js"), "export const value = 'cached-change';");
  const second = await run();
  assert.equal(builtWorkers, 1, "the regression must reuse the worker's cached module");
  assert.equal(second.execute(), "cached-change");
  assert.notEqual(first.revision, second.revision, "the cached worker chunk must carry the new closure token");
});

test("unrelated route source changes do not change worker identity, and compile metadata stays dev-server-only", async t => {
  const root = await fixture(t);
  const config = (await import("../next.config.ts")).default;
  for (const flags of [
    { dev: false, isServer: true, nextRuntime: "nodejs" },
    { dev: true, isServer: false },
    { dev: true, isServer: true, nextRuntime: "edge" },
  ]) assert.equal(config.webpack({ plugins: [] }, flags).plugins.length, 0);
  const Plugin = require("../scripts/gpu-worker-revision-plugin.cjs");
  const plugin = new Plugin(path.join(root, "worker.js"));
  const first = (await compile(root, plugin, { cold: "./cold.js" })).cold;
  await fs.writeFile(path.join(root, "cold.js"), "export * from './worker.js'; export const unrelated = 2;");
  const second = (await compile(root, plugin, { cold: "./cold.js" })).cold;
  assert.equal(second.exports.unrelated, 2);
  assert.equal(second.exports.revision, first.exports.revision);
});

test("real webpack cold-route compilation preserves active ownership while transitive edits replace the compiled worker", async t => {
  const root = await fixture(t);
  // Load through the configured build seam. Without a plugin, the marker
  // remains literal and the real host conservatively reproduces the bug.
  const config = (await import("../next.config.ts")).default;
  const configured = config.webpack?.({ plugins: [] }, { dev: true, isServer: true, nextRuntime: "nodejs", webpack });
  const plugin = configured?.plugins.find(value => value.constructor.name === "GpuWorkerRevisionPlugin");
  if (plugin) plugin.workerResource = path.join(root, "worker.js");
  const first = (await compile(root, plugin)).first;
  const state = blankGpuWorkerHostState(), iterations = [];
  let generation = 0;
  const load = (bundle, owner) => {
    const host = createGpuWorkerHost(state, { owner, revision: bundle.exports.revision,
      boot: () => ++generation, current: () => generation,
      iterate: () => { iterations.push([owner, bundle.exports.execute()]); return new Promise(() => {}); },
      onStart() {}, trace() {}, deadLetter() { assert.fail("compiled worker must not throw"); }, now: () => "2026-09-07T00:00:00Z", isProduction: () => false,
    });
    host.register(); host.ensure(); return host;
  };
  load(first, "first");
  const cold = await compile(root, plugin, { first: "./first.js", cold: "./cold.js" });
  load(cold.cold, "cold");
  assert.equal(generation, 1, "cold route compilation must not retire an active worker");
  assert.deepEqual(iterations, [["first", "original"]]);
  assert.match(first.exports.revision, /^v1:\d+:[a-f0-9]{64}$/, "the build actually stamps worker code");
  assert.equal(cold.cold.exports.revision, first.exports.revision);

  await fs.writeFile(path.join(root, "leaf.js"), "export const value = 'changed';");
  const changed = (await compile(root, plugin)).first;
  load(changed, "changed");
  assert.equal(generation, 2, "an indirect dependency edit must supersede");
  assert.deepEqual(iterations.at(-1), ["changed", "changed"], "the successor executes new dependency bindings");
  // Evaluate the old bytes again after disk and the current worker changed.
  const obsoleteFile = path.join(root, "out/obsolete.cjs");
  await fs.writeFile(obsoleteFile, first.bytes);
  const obsolete = { exports: require(obsoleteFile) };
  assert.equal(obsolete.exports.execute(), "original");
  assert.equal(obsolete.exports.revision, first.exports.revision);
  load(obsolete, "obsolete");
  assert.equal(generation, 2, "an old loaded bundle keeps its old compile identity and cannot regain ownership");
  await fs.writeFile(path.join(root, "leaf.js"), "export const value = 'original';");
  const reverted = (await compile(root, plugin)).first;
  load(reverted, "intentional-revert");
  assert.equal(generation, 3, "a new compilation of reverted code supersedes the changed revision");
  assert.deepEqual(iterations.at(-1), ["intentional-revert", "original"]);
});
