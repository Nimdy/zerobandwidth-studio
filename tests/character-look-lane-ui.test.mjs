/**
 * WHAT GENERATE SENDS (owner 2026-09-29: "lets make sure the look plans is cutting edge too"). The look
 * workbench, mounted with the real api-client and fetch intercepted, shows before anything is sent the
 * lane this machine draws with, the two pictures in the lane's order and the exact words, all read from
 * the server's projection; a finished Run's proof says which lane drew it and the words it bound.
 * Break-tested: the lane panel removed (red); the proof's "Drawn by" line reading the Qwen label for a
 * klein Run (red).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText } from "./component-runtime.mjs";

const CHARACTER = {
  id: "bw", name: "Bandwidth", description: "", image: null, promptId: null,
  views: { headshot: { filename: "h.png", subfolder: "character-library/bw", type: "output" }, body: { filename: "b.png", subfolder: "character-library/bw", type: "output" } },
  createdAt: "x", updatedAt: "x",
};
const LOOK = { id: "look-1", name: "Black leather", description: "a black leather jacket over a grey tee", image: null, promptId: null };
const WORDS = "Image 1 shows the person to dress. Change only the clothes and styling of the person in image 1 to: a black leather jacket over a grey tee. Keep the face of the person in image 2, and keep the body, proportions, pose, hair, camera angle and plain studio ground of image 1. One person, standing, seen from head to feet, centred in the frame.";
const LANE = { engine: "flux2-klein-base", label: "FLUX.2 klein base (two references)", recipeId: "character-look-klein", words: WORDS, pictures: ["full body", "headshot"], canvas: { width: 1216, height: 1632 } };

async function mount(t, projection) {
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, init = {}) => {
    requests.push({ url: String(url), method: init.method ?? "GET" });
    if (String(url) === `/api/characters/bw/looks/look-1/runs` && (init.method ?? "GET") === "GET") return Response.json(projection);
    throw new Error(`unexpected ${init.method ?? "GET"} ${url}`);
  });
  const oldWindow = globalThis.window, oldSource = globalThis.EventSource;
  globalThis.window = { setTimeout: () => 0, clearTimeout() {}, addEventListener() {}, removeEventListener() {} };
  globalThis.EventSource = class { close() {} addEventListener() {} };
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/cast/character-look-workbench"] });
  const { CharacterLookWorkbench } = await runtime.load("@/components/cast/character-look-workbench");
  const draw = () => runtime.render(CharacterLookWorkbench, { character: CHARACTER, look: LOOK, onClose() {}, onCharacterChange() {} });
  t.after(() => {
    runtime.dispose();
    if (oldWindow === undefined) delete globalThis.window; else globalThis.window = oldWindow;
    if (oldSource === undefined) delete globalThis.EventSource; else globalThis.EventSource = oldSource;
  });
  for (let pass = 0; pass < 4; pass += 1) {
    draw();
    await runtime.flushEffects();
    for (let tick = 0; tick < 6; tick += 1) await new Promise((resolve) => setImmediate(resolve));
  }
  const tree = draw();
  return { tree, text: renderedText(tree).replace(/\s+/g, " "), requests };
}

test("before Generate: the lane drawing here, image 1 the Full Body and image 2 the Headshot, and the exact words; nothing is sent", async (t) => {
  const ui = await mount(t, { phase: "idle", character: CHARACTER, look: LOOK, run: null, candidate: null, decision: null, sourceCurrent: true, error: null, lane: LANE });
  assert.match(ui.text, /What Generate sends/);
  assert.match(ui.text, /Drawn here by FLUX\.2 klein base \(two references\)/);
  assert.match(ui.text, /Image 1 · Bandwidth's full body/);
  assert.match(ui.text, /Image 2 · Bandwidth's headshot/);
  assert.match(ui.text, /1216×1632/);
  assert.ok(ui.text.includes(WORDS), "the server's exact words, not a page-composed copy");
  const [imageOne] = renderedNodes(ui.tree, (node) => node.type === "img" && node.props.alt === "Image 1: full body");
  assert.match(imageOne.props.src, /b\.png/);
  assert.deepEqual(ui.requests.filter((request) => request.method !== "GET"), [], "nothing is sent until Generate");
});

test("a finished Run's proof says which lane drew it and shows the words it bound", async (t) => {
  const run = {
    id: "44444444-4444-4444-8444-444444444444", status: "succeeded", promptId: null, recipeId: "character-look-klein", recipeVersion: "1",
    packageId: "flux2-klein-base-4b-edit-two-reference", revisionId: "rev", bindings: [{ slotId: "prompt", value: WORDS }, { slotId: "seed", value: 7 }],
    seed: 7, sourceSha256: "1".repeat(64), planSha256: "2".repeat(64), headshotSha256: "3".repeat(64), fullBodySha256: "4".repeat(64), currentImageSha256: null,
    error: null, createdAt: "x", updatedAt: "x", startedAt: null, finishedAt: null,
  };
  const candidate = { runId: run.id, href: "/api/comfy/view?filename=o.png", sha256: "5".repeat(64), byteLength: 10, outputReceiptEventId: "6".repeat(64) };
  const ui = await mount(t, { phase: "completed", character: CHARACTER, look: LOOK, run, candidate, decision: null, sourceCurrent: true, error: null, lane: LANE });
  assert.match(ui.text, /Drawn by\s*FLUX\.2 klein base \(two references\)/);
  assert.match(ui.text, /The words this Run bound/);
  assert.ok(ui.text.includes(WORDS));
});
