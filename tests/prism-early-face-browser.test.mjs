import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { verdicts } from "./fixtures/prism-exact-verdicts.mjs";

const require = createRequire(import.meta.url);
const { webpack } = require("next/dist/compiled/webpack/webpack");

test("v4 history and verdict UI compile for the browser without server authority or private hashing", async t => {
  assert.ok(process.env.ZB_TEST_PROJECT_DATA_DIR && process.env.ZB_TEST_INGREDIENTS_DATA_DIR);
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), "lab-prism-browser-"));
  t.after(() => fs.rm(scratch, { recursive: true, force: true }));
  const root = process.cwd(), loader = path.join(scratch, "typescript.cjs");
  await fs.writeFile(loader, `const ts = require(${JSON.stringify(require.resolve("typescript"))});
    module.exports = function(source) { const fs=require("node:fs"),path=require("node:path");
      const overlay=process.env.FILM_OVERLAY_PATH?JSON.parse(fs.readFileSync(process.env.FILM_OVERLAY_PATH,"utf8")):{};
      source=overlay[path.relative(process.cwd(),this.resourcePath).split(path.sep).join("/")]??source;
      return ts.transpileModule(source, { compilerOptions: {
      target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
      jsx: ts.JsxEmit.ReactJSX } }).outputText; };`);
  const entry = path.join(scratch, "entry.js");
  await fs.writeFile(entry, `export { LAB_MODES } from ${JSON.stringify(path.join(root, "lib/lab/lab-modes.ts"))};
    export { parseLabPrismParityVerdict,readCompletedPrismVerdictFields } from ${JSON.stringify(path.join(root, "lib/lab/prism-parity-history.ts"))};`);
  async function compile(restoreServerImport = false) {
    const compiler = webpack({ mode: "development", context: root, target: "web", devtool: false,
      entry,
      output: { path: scratch, filename: "browser.cjs", library: { type: "commonjs2" } },
      resolve: { extensions: [".ts", ".tsx", ".mjs", ".js", ".json"], alias: { "@": root } },
      module: { rules: [{ test: /\.tsx?$/, use: loader }] },
      plugins: restoreServerImport ? [new webpack.NormalModuleReplacementPlugin(
        /^@\/lib\/lab\/prism-parity-history$/, resource => {
          // Recreate the original dependency crossing in this compilation only.
          if (resource.contextInfo.issuer === path.join(root, "lib/lab/lab-modes.ts")) resource.request = "@/lib/lab/prism-parity-verdicts";
        },
      )] : [],
    });
    try {
      return await new Promise((resolve, reject) => compiler.run((error, value) => error ? reject(error) : resolve(value)));
    } finally { await new Promise(resolve => compiler.close(resolve)); }
  }
  const stats = await compile();
  assert.equal(stats.hasErrors(), false, stats.toString({ all: false, errors: true }));
  const context = { module: { exports: {} } };
  vm.runInNewContext(await fs.readFile(path.join(scratch, "browser.cjs"), "utf8"), context);
  assert.equal(typeof context.module.exports.LAB_MODES, "object");
  const text = JSON.stringify(context.module.exports.LAB_MODES);
  assert.match(text, /Parity gate PASS/);
  assert.match(text, /Parity is checked per exact configuration/);
  const modules = stats.toJson({ all: false, modules: true }).modules.map(module => module.name).join("\n");
  assert.doesNotMatch(modules, /prism-exact-configuration|template-parity|node:crypto/);
  for (const lane of ["t2v", "t2v-adapter"]) {
    const record = context.module.exports.parseLabPrismParityVerdict({ lane, path: "receipt:fixture",
      sha256: "a".repeat(64), bytes: 1, sparkPath: "private receipt ledger", json: structuredClone(verdicts[lane]),
      receiptEvidence: { eventId: "b".repeat(64), sequence: 1 },
    });
    assert.equal(record.state, "invalid", "a browser cannot upgrade a caller-supplied receipt marker into exact certification");
    assert.equal(record.streams.length, 0);
    assert.equal(record.exactConfiguration, undefined);
  }
  const {earlyFaceParityFixture}=await import('./prism-early-face-parity-fixtures.mjs');const f=await earlyFaceParityFixture();
  const imported={lane:f.gate.lane,path:'receipt:caller',sha256:'a'.repeat(64),bytes:1,sparkPath:'private',json:f.verdict,receiptEvidence:{eventId:'b'.repeat(64),sequence:999}};
  assert.equal(context.module.exports.readCompletedPrismVerdictFields(imported).state,'invalid');
  assert.equal(context.module.exports.parseLabPrismParityVerdict(imported).state,'invalid');
  assert.doesNotMatch(modules,/prism-early-face-(parity-reader|certification)|node:fs|server-only/);
  const mutation = await compile(true);
  assert.equal(mutation.hasErrors(), true, "restoring the server dependency must fail an actual web compilation");
  assert.match(mutation.toString({ all: false, errors: true }), /node:crypto/);
});
