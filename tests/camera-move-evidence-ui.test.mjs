/**
 * THE PANEL HAS TO SAY IT, NOT JUST KNOW IT (2026-09-17).
 *
 * The framing chips have warned "holds face" / "face small" for months. The
 * camera chips warned nothing, and the strip's own prop type said why in a
 * comment: "`locks` is optional and OPTIONAL ONLY because the camera strip has
 * no such property."
 *
 * Two shots died in that blind spot on the same day -- a push-in at wide that
 * grew a face in a chest, and a track at mid-thigh that grew legs -- and in both
 * the producer had picked a move this rig had already measured as broken at that
 * framing, with nothing on screen to say so.
 *
 * Held here: choosing a framing makes the camera strip judge its own chips
 * against it, a measured failure is marked on the chip that would cause it, a
 * measured success is marked too, and a pairing nobody has rendered stays quiet
 * instead of inventing a verdict.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const BASE = {
  projectId: "p",
  shotId: "s",
  exactPrompt: "",
  keyframe: null,
  hasUnsavedDraft: false,
  sourceRevisionKey: "k",
  onAccepted() {},
};

/** The chip whose visible label contains this word, whatever badges it carries. */
function chip(nodes, tree, word) {
  const matches = nodes(tree, (node) => node.type === "button"
    && typeof node.props?.onClick === "function"
    && JSON.stringify(node.props.children ?? "").includes(word));
  assert.ok(matches.length >= 1, `expected a chip mentioning ${word}`);
  return matches[0];
}

/** The evidence badge for one camera move, or null when the panel shows none. */
function badge(nodes, tree, moveKey) {
  const found = nodes(tree, (node) => node.props?.["data-testid"] === `camera-evidence-${moveKey}`);
  return found[0] ?? null;
}

async function panelWithFraming(context, framingWord) {
  const { componentRuntime, renderedNodes, clickRendered } = await import("./component-runtime.mjs");
  const runtime = await componentRuntime({ clientModules: ["@/components/ltx-guided-prompt"] });
  context.after(() => runtime.dispose());
  const { LtxGuidedPromptPanel } = await runtime.load("@/components/ltx-guided-prompt");
  let tree = runtime.render(LtxGuidedPromptPanel, BASE);
  await clickRendered(chip(renderedNodes, tree, framingWord));
  tree = runtime.render(LtxGuidedPromptPanel, BASE);
  return { tree, renderedNodes };
}

test("picking Wide marks the push-in chip as one that broke at this framing", async (context) => {
  const { tree, renderedNodes } = await panelWithFraming(context, "Wide");
  const mark = badge(renderedNodes, tree, "push-in");
  assert.ok(mark, "the push-in chip must carry its verdict once a framing is chosen");
  assert.equal(JSON.stringify(mark.props.children), JSON.stringify("broke here"));
  /* The owner's own words travel with it, so the warning can be checked rather than trusted. */
  assert.match(mark.props.title, /a face shows up in the chest as it zooms in/);
  assert.match(mark.props.title, /s02-wide-pushin/);
});

test("picking Close-up marks the same chip as one that held", async (context) => {
  const { tree, renderedNodes } = await panelWithFraming(context, "Close-up");
  const mark = badge(renderedNodes, tree, "push-in");
  assert.ok(mark, "a proven pairing is worth saying too");
  assert.equal(JSON.stringify(mark.props.children), JSON.stringify("holds here"));
  assert.match(mark.props.title, /i think these three look good now/);
});

test("a move nobody has rendered at this framing says nothing at all", async (context) => {
  /* Pull-back has no verdict on this rig. A badge reading "untested" on every
   * chip is noise that teaches a producer to ignore the row. */
  const { tree, renderedNodes } = await panelWithFraming(context, "Wide");
  assert.equal(badge(renderedNodes, tree, "pull-back"), null);
});

test("a chip for a pairing this rig broke cannot be clicked at all", async (context) => {
  /* The owner's rule: the product, not the operator, prevents a broken shot. A
   * tooltip on a chip the producer has already decided to click does not. */
  const { tree, renderedNodes } = await panelWithFraming(context, "Wide");
  const pushIn = renderedNodes(tree, (node) => node.type === "button"
    && JSON.stringify(node.props.children ?? "").includes("Push in"))[0];
  assert.ok(pushIn, "the push-in chip is still shown, so the producer can see why it is out");
  assert.equal(pushIn.props.disabled, true, "and it is not pickable");
  assert.match(pushIn.props.title, /a face shows up in the chest as it zooms in/);
});

test("a chip the owner approved at this framing stays pickable", async (context) => {
  const { tree, renderedNodes } = await panelWithFraming(context, "Close-up");
  const pushIn = renderedNodes(tree, (node) => node.type === "button"
    && JSON.stringify(node.props.children ?? "").includes("Push in"))[0];
  assert.notEqual(pushIn.props.disabled, true, "blocking must not spread past what was measured");
});

test("with no framing chosen the camera strip judges nothing", async (context) => {
  const { componentRuntime, renderedNodes } = await import("./component-runtime.mjs");
  const runtime = await componentRuntime({ clientModules: ["@/components/ltx-guided-prompt"] });
  context.after(() => runtime.dispose());
  const { LtxGuidedPromptPanel } = await runtime.load("@/components/ltx-guided-prompt");
  const tree = runtime.render(LtxGuidedPromptPanel, BASE);
  assert.equal(badge(renderedNodes, tree, "push-in"), null, "a move is only judgeable against a framing");
});
