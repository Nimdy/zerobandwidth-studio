import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

/*
 * THE LTX DISTRIBUTION BOUNDARY (licensing decision packet B2, 2026-12-06). The workflow templates under templates/
 * are separate files under their own terms (64 of them under the LTX-2 Community License): the application reads them
 * from disk at run time and hands them to ComfyUI as data, so no compiled application bundle contains their bytes.
 * Until 2026-12-06 eight attention-instrument templates were `import`ed as JSON modules and so compiled into the
 * server bundle. Break: restore `import sourceGraph from "@/templates/...json"` in any declaration, and the first test
 * names that file; make the reader skip its hash check, and the second test fails.
 */

const APPLICATION_ROOTS = ["lib", "app", "components"];
const SOURCE = /\.(?:ts|tsx|mts|js|mjs|jsx)$/u;
const TEMPLATE_IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*)["'](?:@\/templates\/|(?:\.\.?\/)+(?:\.\.\/)*templates\/)[^"']+\.json["']/u;

test("no application module compiles a workflow template in: templates are read from disk at run time", () => {
  const offenders = [];
  for (const root of APPLICATION_ROOTS) {
    for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !SOURCE.test(entry.name)) continue;
      const file = path.join(entry.parentPath ?? entry.path, entry.name);
      if (TEMPLATE_IMPORT.test(readFileSync(file, "utf8"))) offenders.push(file);
    }
  }
  assert.deepEqual(offenders, []);
});

const { attentionTemplateGraph } = await import("@/lib/comfy/ltx25-lab-attention-template-file");
const { LTX25_LAB_ATTENTION_DECLARATION: v1 } = await import("@/lib/comfy/ltx25-lab-attention-declaration");
const { LTX25_LAB_ATTENTION_V4_COMFY_V045_DECLARATION: v4Comfy045 } = await import("@/lib/comfy/ltx25-lab-attention-comfy-v045-declarations");

test("an attention declaration's graph is the exact declared revision read from templates/, and any other bytes are refused", () => {
  for (const [declaration, file] of [[v1, "ltx25-lab-prism-attention-t2v-adapter-v1.json"], [v4Comfy045, "ltx25-lab-prism-attention-t2v-adapter-v4-comfy-v045.json"]]) {
    const raw = readFileSync(path.join("templates", file));
    assert.equal(createHash("sha256").update(raw).digest("hex"), declaration.rawSourceSha256, file);
    assert.deepEqual(declaration.sourceGraph, JSON.parse(raw.toString("utf8")), file);
    assert.equal(declaration.sourceGraph, declaration.sourceGraph, "one parsed graph per file, as the JSON module gave");
  }
  assert.throws(() => attentionTemplateGraph("ltx25-lab-prism-attention-t2v-adapter-v2.json", "0".repeat(64)), /is not the declared revision/u);
  assert.throws(() => attentionTemplateGraph("ltx25-lab-prism-attention-t2v-adapter-v1.json", "0".repeat(64)), /is not the declared revision/u, "a cached graph is still held to its hash");
  assert.throws(() => attentionTemplateGraph("ltx25-i2v.json", v1.rawSourceSha256), /is not one of the attention instruments' templates/u);
  assert.throws(() => attentionTemplateGraph("../package.json", v1.rawSourceSha256), /is not one of the attention instruments' templates/u);
});
