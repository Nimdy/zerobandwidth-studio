import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { webpack } = require("next/dist/compiled/webpack/webpack");
const Plugin = require("../scripts/gpu-worker-revision-plugin.cjs");
process.env.COMFY_URL = "http://127.0.0.1:9";

test("the compiled real worker preserves a cold copy and a changed successor reaches idle without a dead letter", async t => {
  assert.ok(process.env.ZB_TEST_PROJECT_DATA_DIR && process.env.ZB_TEST_INGREDIENTS_DATA_DIR);
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), "worker-real-compile-"));
  t.after(() => fs.rm(scratch, { recursive: true, force: true }));
  const root = process.cwd(), worker = path.join(root, "lib/projects/render-job-server.ts");
  const loader = path.join(scratch, "typescript.cjs");
  await fs.writeFile(loader, `const ts = require(${JSON.stringify(require.resolve("typescript"))});
    module.exports = function(source) {
      const options = this.getOptions();
      if (this.resourcePath === ${JSON.stringify(worker)}) source = '/* fixture compilation ' + options.revision + ' */\\n' + source;
      return ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX } }).outputText;
    };`);
  const entry = path.join(scratch, "entry.js");
  await fs.writeFile(entry, `export * from ${JSON.stringify(worker)};
    export { telemetryDeadLetterReport } from ${JSON.stringify(path.join(root, "lib/qa/intelligence.ts"))};`);
  const plugin = new Plugin(worker);
  async function compile(revision, name) {
    const output = path.join(scratch, name);
    const compiler = webpack({ mode: "development", context: root, target: "node", devtool: false,
      entry, output: { path: output, filename: "worker.cjs", library: { type: "commonjs2" } },
      resolve: { extensions: [".ts", ".tsx", ".mjs", ".js", ".json"], alias: { "@": root } },
      module: { rules: [{ test: /\.tsx?$/, use: { loader, options: { revision } } }] },
      externals: [({ request }, callback) => {
        if (!request.startsWith(".") && !request.startsWith("/") && !request.startsWith("@/")) callback(null, `commonjs ${require.resolve(request)}`);
        else callback();
      }],
      optimization: { concatenateModules: false }, plugins: [plugin],
    });
    try {
      const stats = await new Promise((resolve, reject) => compiler.run((error, value) => error ? reject(error) : resolve(value)));
      assert.equal(stats.hasErrors(), false, stats.toString({ all: false, errors: true }));
    } finally { await new Promise(resolve => compiler.close(resolve)); }
    return require(path.join(output, "worker.cjs"));
  }
  const first = await compile(1, "first");
  assert.match(first.gpuWorkerStatus().revision, /^v1:\d+:[a-f0-9]{64}$/);
  const cold = await compile(1, "cold");
  assert.equal(cold.gpuWorkerStatus().supersedes, 0, "a different compiled route copy preserves the first host");
  const changed = await compile(2, "changed");
  const until = Date.now() + 15_000;
  while (changed.gpuWorkerStatus().running && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 25));
  const status = changed.gpuWorkerStatus();
  assert.equal(status.supersedes, 1, "changed compiled worker must really start its successor");
  assert.ok(status.generation >= 1);
  assert.equal(status.authoritative.generation, status.generation);
  assert.equal(status.running, false, "actual successor reaches idle on the isolated empty queue");
  assert.equal(changed.telemetryDeadLetterReport()["gpu-worker.loop"], undefined);
});
