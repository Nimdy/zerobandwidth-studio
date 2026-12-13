import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";


const require = createRequire(import.meta.url);
const { webpack } = require("next/dist/compiled/webpack/webpack");

test("early-face policy and actual request constructors compile for the browser without server hashing", async t => {
  assert.ok(process.env.ZB_TEST_PROJECT_DATA_DIR && process.env.ZB_TEST_INGREDIENTS_DATA_DIR);
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), "lab-prism-browser-"));
  t.after(() => fs.rm(scratch, { recursive: true, force: true }));
  const root = process.cwd(), loader = path.join(scratch, "typescript.cjs");
  await fs.writeFile(loader, `const ts = require(${JSON.stringify(require.resolve("typescript"))});
    const overlay=process.env.FILM_OVERLAY_PATH?JSON.parse(require('node:fs').readFileSync(process.env.FILM_OVERLAY_PATH,'utf8')):{};
    module.exports = function(source){const rel=require('node:path').relative(${JSON.stringify(root)},this.resourcePath);source=overlay[rel]??source;return ts.transpileModule(source, { compilerOptions: {
      target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
      jsx: ts.JsxEmit.ReactJSX } }).outputText;};`);
  const entry = path.join(scratch, "entry.js");
  await fs.writeFile(entry, `export { OFFERED_EARLY_FACE_OBSERVATION_POLICY as offered, OFFERED_EARLY_FACE_STOP_POLICY as stopPolicy } from ${JSON.stringify(path.join(root, "lib/lab/lab-early-face-policy.ts"))};
    export { LabVideoTab } from ${JSON.stringify(path.join(root, "components/rnd/lab/video-tab.tsx"))};
    export { LabEarlyFaceObservations } from ${JSON.stringify(path.join(root, "components/rnd/lab/early-face-observations.tsx"))};
    export { labNewSeedBody } from ${JSON.stringify(path.join(root, "components/rnd/lab/use-lab-run-actions.ts"))};
    export { labChangeOneThingRequest } from ${JSON.stringify(path.join(root, "components/rnd/lab/change-one-thing.tsx"))};`);
  async function compile(restoreServerImport = false) {
    const compiler = webpack({ mode: "development", context: root, target: "web", devtool: false,
      entry,
      output: { path: scratch, filename: "browser.cjs", library: { type: "commonjs2" } },
      resolve: { extensions: [".ts", ".tsx", ".mjs", ".js", ".json"], alias: { "@": root } },
      module: { rules: [{ test: /\.tsx?$/, use: loader }] },
      plugins: restoreServerImport ? [new webpack.NormalModuleReplacementPlugin(
        /^@\/lib\/lab\/prism-tiny-instrument$/, resource => {
          // Recreate the original dependency crossing in this compilation only.
          if (resource.contextInfo.issuer === path.join(root, "lib/lab/lab-early-face-policy.ts")) resource.request = "@/lib/lab/lab-prism-tiny-decoder-server";
        },
      )] : [],
    });
    try {
      return await new Promise((resolve, reject) => compiler.run((error, value) => error ? reject(error) : resolve(value)));
    } finally { await new Promise(resolve => compiler.close(resolve)); }
  }
  const stats = await compile();
  assert.equal(stats.hasErrors(), false, stats.toString({ all: false, errors: true }));
  const context = { module: { exports: {} }, process: { env: {} } };
  vm.runInNewContext(await fs.readFile(path.join(scratch, "browser.cjs"), "utf8"), context);
  const { offered, stopPolicy, labNewSeedBody, labChangeOneThingRequest } = context.module.exports;
  const intent = { mode: 'video', packageId: 'fixture', expectedRevision: 'fixture', prompt: 'exact', negativePrompt: null, inputs: [], slotValues: {}, seed: 1, earlyFaceObservation: offered };
  assert.equal(JSON.stringify(labNewSeedBody(intent, 'base', 77).earlyFaceObservation), JSON.stringify(offered));
  assert.equal(JSON.stringify(labChangeOneThingRequest('base', intent, 'seed', {seed:77}).earlyFaceObservation), JSON.stringify(offered));
  assert.equal(offered.mode, 'measure-only');assert.equal(stopPolicy.mode,'stop-if-six-zero');
  const stopIntent={...intent,earlyFaceObservation:stopPolicy};
  assert.equal(JSON.stringify(labNewSeedBody(stopIntent,'base',77).earlyFaceObservation),JSON.stringify(stopPolicy));
  assert.equal(JSON.stringify(labChangeOneThingRequest('base',stopIntent,'seed',{seed:77}).earlyFaceObservation),JSON.stringify(stopPolicy));
  const modules = stats.toJson({ all: false, modules: true }).modules.map(module => module.name).join("\n");
  assert.doesNotMatch(modules, /prism-exact-configuration|template-parity|node:crypto/);
  const mutation = await compile(true);
  assert.equal(mutation.hasErrors(), true, "restoring the server dependency must fail an actual web compilation");
  assert.match(mutation.toString({ all: false, errors: true }), /node:crypto/);
});
