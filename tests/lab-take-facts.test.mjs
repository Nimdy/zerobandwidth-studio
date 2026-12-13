/**
 * WHAT A TAKE IS, IN QUICK LOOK (lib/lab/lab-take-facts.ts; owner 2026-11-16: "we are missing metrics on the modal...
 * the FPS and other things... if I am using this to go through the library"). Pure: read from the take's file facts
 * and its receipt; nothing a source did not record is shown.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { labTakeFacts, labTakeAdapterWords } = await import("@/lib/lab/lab-take-facts");

const SHA = "d263604efa87aa88e88112fa32a4984227064143277c63a372a6e62d551b1be7";
const recipe = (bindings, seeds = []) => ({ runId: "r", available: true, bindings: Object.entries(bindings).map(([slot, value]) => ({ slot, value })), seeds, weights: [], sampling: [], conditioning: [], output: [], other: [], inputs: [], outputs: [] });
const FILE = { frames: 121, fps: 24, width: 1920, height: 1088, pixelFormat: "yuv420p", streamFormat: "h264", takeSha256: "c".repeat(64) };
const ADAPTERS = [{ sha256: SHA, subject: "Bandwidth", state: "available", provenance: { checkpointStep: 2000 } }];
const rows = (facts) => Object.fromEntries(facts.map((fact) => [fact.label, fact.value]));

test("Quick look's facts: the rendered seed, size, frames, rate and length, who is in it, the sampling, the stream and the file", () => {
  const facts = labTakeFacts({ askedSeed: 424242, file: FILE, recipe: recipe({ seed: 424242, width: 1920, height: 1088, adapter: `cockpit/${SHA}.safetensors`, adapterStrength: 1, stage1Steps: 20, stage1VideoCfg: 3 }), adapters: ADAPTERS });
  assert.deepEqual(rows(facts), {
    "Seed (rendered)": "424242 · as asked",
    Size: "1920×1088",
    Frames: "121 · 24 fps · 5.04 s",
    "Who's in it": "Bandwidth · step 2000 · finalized · strength 1",
    Sampling: "20 steps · CFG 3",
    Stream: "h264 · yuv420p",
    File: "cccccccccccc",
  });
  assert.equal(facts.some((fact) => fact.notice), false);
});

test("a seed the QA gate retook is said plainly, and nothing unrecorded is invented", () => {
  const retaken = labTakeFacts({ askedSeed: 424242, file: null, recipe: recipe({ seed: 903306090, durationSeconds: 5, fps: 24, width: 1920, height: 1088 }), adapters: [] });
  const seed = retaken.find((fact) => fact.label === "Seed (rendered)");
  assert.equal(seed.value, "903306090 · retaken");
  assert.equal(seed.notice, true);
  assert.match(seed.title, /Asked 424242; .*QA gate re-renders with a fresh seed/);
  assert.deepEqual(rows(retaken), { "Seed (rendered)": "903306090 · retaken", Size: "1920×1088", Length: "5 s · 24 fps" }, "no file read yet: the recipe's asked length, no frames, no stream, no hash, no adapter, no sampling");
  /* The seed a receipt carries only on a noise node is still the rendered one. */
  assert.equal(rows(labTakeFacts({ askedSeed: 7, file: null, recipe: recipe({}, [{ nodeId: "1", classType: "RandomNoise", field: "noise_seed", value: 7 }]), adapters: [] }))["Seed (rendered)"], "7 · as asked");
  assert.deepEqual(labTakeFacts({ askedSeed: 7, file: null, recipe: null, adapters: [] }), [], "nothing read, nothing shown");
});

test("who is in it reads the adapter the receipt binds: an unknown one by its hash, strength 0 said as off", () => {
  assert.equal(labTakeAdapterWords(recipe({ adapter: `cockpit/${SHA}.safetensors`, adapterStrength: 0 }), [{ sha256: SHA, subject: "Bandwidth", state: "candidate", provenance: { checkpointStep: null } }]).value, "Bandwidth · final save · strength 0 (off)");
  assert.equal(labTakeAdapterWords(recipe({ adapter: `cockpit/${SHA}.safetensors`, adapterStrength: 0.75 }), []).value, "adapter d263604efa87 · strength 0.75");
  assert.equal(labTakeAdapterWords(recipe({ adapter: "none" }), ADAPTERS), null);
  assert.equal(labTakeAdapterWords(recipe({}), ADAPTERS), null);
});
