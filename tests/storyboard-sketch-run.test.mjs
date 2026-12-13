/**
 * THE SKETCH PASS LOOP, held with fakes: what needs drawing, that a Run is
 * settled only by ITS OWN id, that one failure does not stop the pass, and
 * that Stop leaves the rest without counting the panel it interrupted.
 * One loop for the workshop's button and the guided face's "sketch them".
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { pendingSketchPanels, runStoryboardSketchPass } = await import("@/components/storyboard/storyboard-sketch-run");

const panel = (id, order, art = null) => ({ id, order, beat: `beat ${id}`, art });

function deps(script) {
  const asked = [];
  let clock = 0;
  return {
    asked,
    deps: {
      render: async (_p, panelId) => { asked.push(panelId); return { runId: script[panelId]?.runId ?? null }; },
      project: async (_p, panelId) => {
        const entry = script[panelId];
        if (!entry) return null;
        if (entry.phase === "failed") return { phase: "failed", error: entry.error ?? null, panel: null };
        return { phase: "rendering", error: null, panel: { art: entry.art ?? null } };
      },
      sleep: async () => { clock += 1_000; },
      now: () => clock,
      timeoutMs: 5_000,
      pollMs: 1_000,
    },
  };
}

test("what needs a sketch: no art, or art the server calls stale; in board order", () => {
  const board = { panels: [panel("c", 3, { runId: "old" }), panel("a", 1), panel("b", 2, { runId: "fresh" })] };
  assert.deepEqual(pendingSketchPanels(board, ["c"]).map((p) => p.id), ["a", "c"]);
  assert.deepEqual(pendingSketchPanels(board, []).map((p) => p.id), ["a"]);
  assert.deepEqual(pendingSketchPanels(null, ["a"]), []);
});

test("a derived landing is never sketched: its still is an edit of its opening's still (§8bw)", () => {
  const landing = { change: "A white light now burns inside the clay.", keeps: ["the wheel"] };
  const board = {
    panels: [
      { ...panel("open", 1), plan: { slot: 0 } },
      { ...panel("land", 2), plan: { slot: 1, landing } },
      /* A landing whose words a person edited is theirs again, and is sketched like any panel. */
      { ...panel("edited", 3), plan: { slot: 2, landing, artistEdits: ["sketchPrompt"] } },
    ],
  };
  assert.deepEqual(pendingSketchPanels(board, []).map((p) => p.id), ["open", "edited"]);
});

test("a panel settles only when its art names THIS Run; an older sketch is not this one's success", async () => {
  const { deps: d } = deps({
    fresh: { runId: "r1", art: { runId: "r1" } },
    older: { runId: "r2", art: { runId: "r-before" } },
  });
  const progress = [];
  const outcome = await runStoryboardSketchPass({
    projectId: "p", panels: [panel("fresh", 1), panel("older", 2)], stopped: () => false, onProgress: (p) => progress.push(p),
  }, d);
  assert.equal(outcome.completed, 2);
  assert.equal(outcome.failures.length, 1, "the older art never settles r2, so it times out");
  assert.match(outcome.failures[0], /beat older took too long/);
  assert.deepEqual(progress.map((p) => [p.done, p.total, p.current]), [[0, 2, "beat fresh"], [1, 2, "beat older"]]);
});

test("one failure does not stop the pass, and every panel is reported through onPanelDone", async () => {
  const { deps: d, asked } = deps({
    a: { runId: "r1", phase: "failed", error: "the sketch failed." },
    b: { runId: null },
    c: { runId: "r3", art: { runId: "r3" } },
  });
  const done = [];
  const outcome = await runStoryboardSketchPass({
    projectId: "p", panels: [panel("a", 1), panel("b", 2), panel("c", 3)], stopped: () => false, onProgress: () => {},
    onPanelDone: (p, failure) => { done.push([p.id, failure]); },
  }, d);
  assert.deepEqual(asked, ["a", "b", "c"], "the pass went on past the failures");
  assert.equal(outcome.completed, 3);
  assert.deepEqual(outcome.failures, ["beat a: the sketch failed.", "beat b was not admitted."]);
  assert.deepEqual(done, [["a", "beat a: the sketch failed."], ["b", "beat b was not admitted."], ["c", null]]);
  assert.equal(outcome.stopped, false);
});

test("Stop leaves the rest for later: the interrupted panel is not counted and no further panel is admitted", async () => {
  const { deps: d, asked } = deps({ a: { runId: "r1", art: null }, b: { runId: "r2", art: { runId: "r2" } } });
  let polls = 0;
  const stopping = { ...d, project: async (...args) => { polls += 1; return d.project(...args); } };
  const outcome = await runStoryboardSketchPass({
    projectId: "p", panels: [panel("a", 1), panel("b", 2)], stopped: () => polls >= 2, onProgress: () => {},
  }, stopping);
  assert.deepEqual(asked, ["a"], "b was never admitted");
  assert.equal(outcome.completed, 0, "a was left mid-render, not counted as drawn");
  assert.equal(outcome.stopped, true);
  assert.deepEqual(outcome.failures, []);
});
