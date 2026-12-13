/**
 * THE SHEET LANE'S ONE REQUIRED INPUT HAS TO BE REACHABLE (2026-09-16).
 *
 * The 2026-09-08 retirement of reference-only Ingredients replaced this panel
 * with a read-only notice AND gated it on the retired package. Between those two
 * changes and the route stub, `ltx25-ingredients` -- never retired -- was
 * selectable in the capability menu, backed by a recipe, shot configuration and
 * receipt readers, and could not receive a sheet by any path at all, so it could
 * never execute. Held here: a live sheet lane can upload, a retired one is
 * preserved read-only, and neither can be confused for the other.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkShot, ref } from "./helpers.mjs";

const MODULE = "@/components/ingredients-reference-sheet";

async function panel(t, { readOnly = false, sheet = null, disabled = false, hasUnsavedSettings = false } = {}) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options = {}) => {
    calls.push({ url: String(url), method: options.method ?? "GET" });
    return Response.json({ shot: mkShot({ id: "s1" }) });
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: [MODULE] });
  t.after(() => runtime.dispose());
  const { IngredientsReferenceSheet } = await runtime.load(MODULE);
  const shot = { ...mkShot({ id: "s1" }), ingredientsReferenceSheet: sheet };
  const draw = () => runtime.render(IngredientsReferenceSheet, {
    projectId: "p1", shot, disabled, hasUnsavedSettings, readOnly,
    onUpdated() {}, onBusyChange() {},
  });
  draw();
  await runtime.flushEffects();
  return { tree: draw(), calls };
}

const uploader = (tree) => renderedNodes(tree, (n) => n.props?.["aria-label"] === "Upload reference sheet");

/*
 * THIS TEST USED TO PIN A FALSEHOOD (corrected 2026-09-19).
 *
 * It was named "can upload its required input" and asserted the copy
 * "Upload a reference sheet before generating this video" plus "guides the
 * video". An audit traced the render path: on `ltx25-ingredients`,
 * `render-stage-server.ts:598` recomposites its OWN sheet from the cast and
 * never reads `shot.ingredientsReferenceSheet`, and `render-job-server.ts:3218`
 * requires a sheet only for the RETIRED reference-only package. So the sheet is
 * neither required nor read, and the test was holding the UI to a claim the
 * engine contradicts.
 *
 * It now pins the opposite, so the copy cannot quietly drift back to promising
 * something the render does not do.
 */
test("a live sheet lane offers upload WITHOUT claiming the sheet is required or read", async (t) => {
  const { tree } = await panel(t);
  assert.equal(uploader(tree).length, 1, "the upload control exists");
  const text = renderedText(tree);
  assert.match(text, /nothing requires one/, "the empty state says a clip renders without a sheet");
  assert.match(text, /NOT YET READ BY THE RENDER/, "the description says the bytes are not submitted");
  assert.doesNotMatch(text, /Upload a reference sheet before generating/,
    "the UI must not tell the producer a sheet is needed before rendering");
  assert.doesNotMatch(text, /guides the video/,
    "the UI must not claim the saved sheet steers the clip");
});

test("uploading posts the file to the sheet route", async (t) => {
  const { tree, calls } = await panel(t);
  const input = uploader(tree)[0];
  await input.props.onChange({ target: { files: [new File(["sheet bytes"], "sheet.png", { type: "image/png" })], value: "sheet.png" } });
  assert.equal(calls.length, 1, "exactly one request");
  assert.match(calls[0].url, /\/shots\/s1\/ingredients-reference-sheet$/);
  assert.equal(calls[0].method, "POST");
});

test("a retired lane keeps its preserved sheet and cannot change it", async (t) => {
  const saved = { version: 1, ref: ref("kept.png"), sha256: "a".repeat(64), byteLength: 9, width: 960, height: 544 };
  const { tree, calls } = await panel(t, { readOnly: true, sheet: saved });
  assert.equal(uploader(tree).length, 0, "no upload control on a retired lane");
  assert.match(renderedText(tree), /Preserved input for this retired experiment/);
  assert.ok(renderedNodes(tree, (n) => n.type === "img").length, "the preserved sheet is still shown");
  assert.equal(renderedNodes(tree, (n) => n.type === "button").length, 0, "and cannot be removed");
  assert.equal(calls.length, 0);
});

test("an in-flight save and unsaved settings both hold the upload closed", async (t) => {
  assert.equal(uploader((await panel(t, { disabled: true })).tree)[0].props.disabled, true);
  const unsaved = await panel(t, { hasUnsavedSettings: true });
  assert.equal(uploader(unsaved.tree)[0].props.disabled, true);
  assert.match(renderedText(unsaved.tree), /Save motion settings before uploading/);
});
