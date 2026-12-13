/**
 * THE MATURITY VIEW ON A FRESH OR PUBLIC INSTALLATION (owner principle, 2026-12-01), on its own so it runs in a public
 * tree: it reads none of the Studio team's development records (all four are private operating documents), only an empty
 * directory, and asserts the view calls their absence normal, not a fault. The tests that read the real records are in
 * tests/director-brain-maturity.test.mjs, which a public candidate leaves out (excludedDependents).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";

const { readBrainMaturity } = await import("@/lib/director/brain-maturity-server");

async function renderMaturity(t, body) {
  const { componentRuntime, renderedNodes, renderedText } = await import("./component-runtime.mjs");
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true,
    clientModules: ["@/components/director-brain/brain-maturity", "@/components/director-brain/brain-ui", "@/components/director-brain/brain-copy"] });
  t.after(() => runtime.dispose());
  t.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }));
  const { BrainMaturity } = await runtime.load("@/components/director-brain/brain-maturity");
  let tree;
  for (let round = 0; round < 6; round += 1) { tree = runtime.render(BrainMaturity, {}); await runtime.flushEffects(); }
  tree = runtime.render(BrainMaturity, {});
  return { tree, renderedNodes, text: (node) => renderedText(node).replace(/\s+/g, " ") };
}

test("a fresh installation with no development records: every document is absent (not an error), and the view says so once with no fault shown", async (t) => {
  const { mkdtempSync } = await import("node:fs");
  const os = await import("node:os");
  const empty = mkdtempSync(path.join(os.tmpdir(), "zb-maturity-fresh-"));
  const body = JSON.parse(JSON.stringify(await readBrainMaturity(empty)));
  assert.ok(body.documents.length > 0 && body.documents.every(doc => doc.absent === true), JSON.stringify(body.documents.map(doc => [doc.file, doc.absent, doc.error])));
  const { tree, renderedNodes, text } = await renderMaturity(t, body);
  assert.equal(renderedNodes(tree, n => n.props?.["data-brain-maturity"] === "ready").length, 1, "the view reads it as a normal response");
  assert.equal(renderedNodes(tree, n => n.props?.["data-maturity-fresh"] === "none").length, 1);
  assert.equal(renderedNodes(tree, n => n.props?.["data-maturity-unparsed"] !== undefined).length, 0, "no part is shown as a failure");
  assert.match(text(tree), /normal on a fresh installation, not a fault/);
  assert.match(text(tree), /Every Director turn is recorded on this machine/, "it points at the evidence the user collects");
});
