import assert from "node:assert/strict";
import test from "node:test";
import { parseVisualizeLink, visualizeHref } from "../lib/lab/viz/viz-link.ts";

/*
 * THE VISUALIZE LINK AFTER MACHINE MODE AND THE PRISM MET (merge of viz/machine-deaths-pool and
 * viz/prism-view, 2026-09-28). Each branch tested its own key; this holds the combination: a Prism
 * place belongs to a take and to nothing else, and Machine mode's view and window survive a `p`.
 */

const RUN = "2245e3ae-f2cd-4676-8121-57d596693e17";

test("a take's link carries its Prism place, and writes it back", () => {
  const link = parseVisualizeLink({ run: RUN, p: "stage1.4.deaf.10" });
  assert.equal(link.mode, "take");
  assert.deepEqual(link.prism, { stage: "stage1", step: 4, arm: "deaf", latentFrame: 10 });
  assert.equal(visualizeHref({ runId: RUN, prism: "stage1.4.deaf.10" }), `/rnd?tab=visualize&run=${RUN}&p=stage1.4.deaf.10`);
});

test("Machine mode ignores a Prism place and keeps its own view and window", () => {
  const link = parseVisualizeLink({ mode: "machine", view: "pool", window: `run:${RUN}`, run: RUN, p: "stage1.4.deaf.10" });
  assert.equal(link.mode, "machine");
  assert.equal(link.machineView, "pool");
  assert.equal(link.poolWindow, `run:${RUN}`);
  assert.equal("prism" in link, false, "a Prism place is a take's, never Machine mode's");
});

test("Film mode ignores a Prism place", () => {
  const link = parseVisualizeLink({ project: "5e658fe5-dac0-49ad-aa4c-f6a639e70c61", run: RUN, p: "stage2.0.mute.3" });
  assert.equal(link.mode, "film");
  assert.equal("prism" in link, false);
});

test("a malformed Prism place is dropped, not guessed", () => {
  for (const p of ["stage1.4.deaf", "stage1.x.deaf.3", "stage1.4.DEAF!.3", ""]) {
    assert.equal("prism" in parseVisualizeLink({ run: RUN, p }), false, p);
  }
});
