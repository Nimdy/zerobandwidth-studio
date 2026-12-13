/**
 * A CASE'S 3D RECONSTRUCTIONS ARE ONE PRESS FROM ITS OVERVIEW (UI review, 2026-12-12).
 *
 * The owner found reconstruction results hard to reach: the scene workspace's only door was Examine → the geometry
 * tool → a receipt → the link under its viewer. The Overview now lists the case's complete reconstruction receipts
 * (the same methods the workspace's source route opens), newest first, each a link to its scene workspace. A failed
 * or partial receipt, and a receipt of any other analyzer (a Gaussian splat, a photo normalisation), is not listed;
 * a case without a reconstruction draws no card. Nothing here fetches or writes.
 * Break-test: drop the completion filter and the partial receipt is listed; drop the method filter and the splat is.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText } from "./component-runtime.mjs";

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const receipt = (n, analyzer, completion, sealedAt) => ({ id: id(n), analyzer: { id: analyzer, version: "1" }, completion, sealedAt });
const CASE = id(1);
const detail = (receipts) => ({ case: { id: CASE, title: "Desk", status: "open", createdAt: "2026-12-11T00:00:00.000Z" }, evidence: [], receipts, audit: [], attempts: [], experiments: [], acquisitions: [] });

test("the overview links each complete reconstruction to its scene workspace, newest first, and nothing else", async () => {
  const oldFetch = globalThis.fetch, calls = [];
  globalThis.fetch = async (url) => { calls.push(String(url)); throw new Error(`unexpected request ${url}`); };
  const runtime = await componentRuntime({ clientModules: ["@/components/rnd/forensics/investigation-overview"] });
  try {
    const { SceneReconstructions } = await runtime.load("@/components/rnd/forensics/investigation-overview");
    const receipts = [
      receipt(10, "scene-geometry-incremental", "complete", "2026-12-11T16:33:51.072Z"),
      receipt(11, "scene-geometry-incremental", "partial", "2026-12-11T16:40:00.000Z"),
      receipt(12, "learned-geometry", "complete", "2026-12-11T17:00:00.000Z"),
      receipt(13, "gaussian-reconstruction", "complete", "2026-12-11T18:00:00.000Z"),
      receipt(14, "photo-normalization", "complete", "2026-12-11T12:00:00.000Z"),
      receipt(15, "scene-geometry", "failed", "2026-12-11T19:00:00.000Z"),
    ];
    const tree = runtime.render(SceneReconstructions, { workspace: { detail: detail(receipts) } });
    const links = renderedNodes(tree, (n) => n.type === "a" && n.props["data-open-workspace"] === "true");
    assert.deepEqual(links.map((n) => n.props.href), [
      `/rnd/forensics/scene/case/${CASE}/${id(12)}`,
      `/rnd/forensics/scene/case/${CASE}/${id(10)}`,
    ]);
    assert.match(renderedText(tree), /2\s+sealed\s+reconstructions/);
    assert.match(renderedText(links[0]), /DA3-BASE learned geometry/);
    assert.match(renderedText(links[1]), /Incremental reconstruction/);

    assert.equal(runtime.render(SceneReconstructions, { workspace: { detail: detail([receipts[1], receipts[3], receipts[4]]) } }), null, "no card without a complete reconstruction");
    assert.equal(runtime.render(SceneReconstructions, { workspace: { detail: null } }), null, "no card before the case loads");
    assert.deepEqual(calls, [], "the card reads only the loaded case records");
  } finally { runtime.dispose(); globalThis.fetch = oldFetch; }
});
