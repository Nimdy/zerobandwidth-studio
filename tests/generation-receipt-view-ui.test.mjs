import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { GENERATION_RECEIPT_LINKS } from "@/lib/receipts/types";

async function viewer(context, clipboard, labTake = null, verdictActor = null, media = null) {
  const artifact = {
    direction: "output", bindingId: "output:video:0", role: "video", ordinal: 0, state: "present",
    identity: { sha256: "a".repeat(64), byteLength: 1234, mediaKind: "video", locator: { filename: "recorded.mp4", subfolder: "runs/a", type: "output" } },
  };
  const receipt = { status: "available", runId: "receipt-fixture", run: null, history: [], message: null,
    links: Object.fromEntries(GENERATION_RECEIPT_LINKS.map(link => [link, { state: "missing", explicit: false, latestEvent: null }])),
    artifacts: { inputs: [], outputs: [artifact] },
  };
  if (verdictActor) receipt.links["human-verdict"] = { state: "present", explicit: true,
    latestEvent: { eventId: "b".repeat(64), runId: receipt.runId, recordedAt: "2026-10-21T10:00:00Z",
      link: "human-verdict", state: "present", payload: { contractVersion: 1, actor: verdictActor,
        verdict: "rejected", artifactSha256: artifact.identity.sha256 } } };
  const calls = [];
  context.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url, options });
    if (media && String(url).startsWith("/api/comfy/view?")) return media(url, options);
    assert.equal(url, "/api/receipts/receipt-fixture");
    assert.equal(options.method, undefined, "receipt screen reads evidence and cannot publish, approve or adopt");
    return Response.json(receipt);
  });
  const priorWindow = globalThis.window;
  globalThis.window = { setTimeout() {} };
  Object.defineProperty(globalThis.navigator, "clipboard", { configurable: true, value: clipboard });
  context.after(() => {
    globalThis.window = priorWindow;
    delete globalThis.navigator.clipboard;
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/receipts/generation-receipt-view"] });
  const { GenerationReceiptView } = await runtime.load("@/components/receipts/generation-receipt-view");
  const render = () => runtime.render(GenerationReceiptView, { runId: receipt.runId, labTake });
  render();
  await runtime.flushEffects();
  context.after(() => runtime.dispose());
  return { render, receipt, calls };
}

test("receipt preview labels the recorded identity separately from current locator bytes and offers no verdict action", async context => {
  let copied;
  const { render, receipt, calls } = await viewer(context, { async writeText(value) { copied = value; } });
  const tree = render();
  const video = renderedNodes(tree, node => node.type === "video")[0];
  assert.equal(video.props.src, "/api/comfy/view?filename=recorded.mp4&subfolder=runs%2Fa&type=output");
  assert.equal(video.props.controls, true);
  assert.match(renderedText(tree), /Recorded identity/);
  assert.match(renderedText(tree), /Preview uses the current file at this location; its bytes are not reverified against this receipt/);
  const buttons = renderedNodes(tree, node => node.type === "button");
  assert.deepEqual(buttons.map(renderedText), ["Copy receipt JSON"]);
  await clickRendered(renderedButton(tree, "Copy receipt JSON"));
  assert.deepEqual(JSON.parse(copied), receipt, "copy preserves the complete projection");
  assert.match(renderedText(render()), /Copied/);
  assert.equal(calls.length, 1, "clipboard and evidence disclosure cannot mutate receipt or resource");
});

test("a refused clipboard operation is visible and can be retried", async context => {
  let denied = true;
  const { render } = await viewer(context, { async writeText() { if (denied) throw new Error("Clipboard denied"); } });
  await clickRendered(renderedButton(render(), "Copy receipt JSON"));
  assert.match(renderedText(render()), /Could not copy receipt/);
  denied = false;
  await clickRendered(renderedButton(render(), "Copy receipt JSON"));
  assert.doesNotMatch(renderedText(render()), /Could not copy receipt/);
  assert.match(renderedText(render()), /Copied/);
});

test("an agent-attributed receipt is labelled separately from the owner's visual verdict", async context => {
  const { render } = await viewer(context, { async writeText() {} }, null, "agent");
  const tree = render();
  assert.match(renderedText(tree), /Agent Review/);
  assert.match(renderedText(tree), /owner's personal review is separate/);
  assert.doesNotMatch(renderedText(tree), /What did a person explicitly decide/);
  assert.deepEqual(renderedNodes(tree, node => node.type === "button").map(renderedText), ["Copy receipt JSON"],
    "attribution display cannot accept, adopt or regenerate a take");
});

/*
 * A LAB TAKE DELETED PERMANENTLY (review of 2026-09-28: every deletion message sends the artist to
 * /runs/<id>, which showed a broken picture, an Open media link to the missing file and "Preview uses the
 * current file at this location", and never said the take was deleted). Break-tested: the view without the
 * deletedAt branch (red: the <video> and Open media are drawn, and no notice).
 */
test("a Lab take deleted permanently: its receipt says so and keeps the SHA-256, with no preview or media link to a file that is gone", async context => {
  const { render } = await viewer(context, { async writeText() {} }, { trashedAt: "2026-09-28T10:00:00.000Z", purgedAt: "2026-09-28T16:36:52.176Z" });
  const tree = render();
  const text = renderedText(tree).replace(/\s+/g, " ");
  assert.equal(renderedNodes(tree, node => node.type === "video" || node.type === "img").length, 0, "no preview of a deleted file");
  assert.equal(renderedNodes(tree, node => node.type === "a" && renderedText(node) === "Open media").length, 0, "no link to it");
  assert.doesNotMatch(text, /Preview uses the current file at this location/);
  assert.match(text, /This Lab take was deleted permanently by the artist on 2026-09-28/);
  assert.match(text, /Deleted permanently by the artist on 2026-09-28; this receipt keeps its SHA-256\./);
  assert.match(text, new RegExp(`sha256:${"a".repeat(64)}`), "the whole digest, since the file cannot be opened");
});

test("a Lab take in the Trash: its receipt says so and still previews the file, which is not removed", async context => {
  const { render } = await viewer(context, { async writeText() {} }, { trashedAt: "2026-09-28T10:00:00.000Z", purgedAt: null });
  const tree = render();
  assert.equal(renderedNodes(tree, node => node.type === "video").length, 1);
  assert.match(renderedText(tree).replace(/\s+/g, " "), /in the Lab's Trash \(since 2026-09-28\)/);
});

/*
 * A FILE NOT ON THIS MACHINE (UI review, 2026-12-12: after a clean install a receipt's media is gone, and the page drew
 * a broken player and an Open media link to a 404). When the preview fails, the view asks once (a GET of the first
 * byte) whether anything is at the recorded location: a 404 is said as "not on this machine", with the identity shown
 * as recorded and no claim that anything was re-read; anything else keeps the preview and says the browser could not
 * show it. Break-tested: the 404 branch dropped (red: the player and Open media stay, no notice).
 */
test("a receipt whose file is not on this machine says so, shows the recorded identity, and draws no player or media link", async context => {
  const asked = [];
  const { render } = await viewer(context, { async writeText() {} }, null, null, (url, options) => { asked.push({ url, options }); return new Response("Clip not found in ComfyUI output.", { status: 404 }); });
  const [video] = renderedNodes(render(), node => node.type === "video");
  video.props.onError();
  for (let tick = 0; tick < 6; tick += 1) await new Promise(resolve => setImmediate(resolve));
  const tree = render();
  const text = renderedText(tree).replace(/\s+/g, " ");
  assert.equal(asked.length, 1, "asked once");
  assert.equal(asked[0].options.method, undefined, "a read");
  assert.equal(asked[0].options.headers.Range, "bytes=0-0", "its first byte only");
  assert.equal(renderedNodes(tree, node => node.type === "video" || node.type === "img").length, 0, "no broken preview");
  assert.equal(renderedNodes(tree, node => node.type === "a" && renderedText(node) === "Open media").length, 0, "no link to a file that is not there");
  assert.match(text, /Not on this machine: no file is at its recorded location\. This receipt keeps the identity it recorded; nothing here re-read the file\./);
  assert.match(text, new RegExp(`recorded sha256:${"a".repeat(64)}`));
  assert.doesNotMatch(text, /verified|matches/i, "no verification claim for bytes nobody read");
});

test("a file that is there but cannot be shown keeps its preview and says the browser could not show it", async context => {
  const { render } = await viewer(context, { async writeText() {} }, null, null, () => new Response("x", { status: 206 }));
  const [video] = renderedNodes(render(), node => node.type === "video");
  video.props.onError();
  for (let tick = 0; tick < 6; tick += 1) await new Promise(resolve => setImmediate(resolve));
  const tree = render();
  assert.equal(renderedNodes(tree, node => node.type === "video").length, 1);
  assert.equal(renderedNodes(tree, node => node.props?.["data-receipt-artifact-unreadable"] !== undefined).length, 1);
  assert.doesNotMatch(renderedText(tree), /Not on this machine/);
});
