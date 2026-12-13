import assert from "node:assert/strict";
import { test } from "node:test";
import { readLtxShotWorkflowPackages } from "@/lib/projects/ltx-shot-package-server";
import { componentRuntime, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject, mkShot, ref } from "./helpers.mjs";

const packages = await readLtxShotWorkflowPackages();
test("artist Motion owns clip words and settings without another still editor or still render action", async t => {
  const shot = { ...mkShot({ keyframe: ref("still.png"), prompt: "Legacy picture words", width: 1920, height: 1088 }), motionPrompt: "A slow camera drift.", conditionedReferenceView: "body" };
  const project = mkProject([shot], { castPolicy: "none" });
  const writes = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    writes.push({ url, method: options.method, body: JSON.parse(options.body) });
    return Response.json({ shot: { ...shot, ...writes.at(-1).body }, project });
  });
  const runtime = await componentRuntime(); t.after(() => runtime.dispose());
  const { ShotCard } = await runtime.load("@/components/shot-card");
  const props = { project, shot, artistMotionOnly: true, ltxWorkflowPackages: packages, onUpdated() {}, onDeleted() {}, onProjectUpdated() {} };
  const draw = () => runtime.render(ShotCard, props);
  let tree = draw();
  const expand = renderedNodes(tree, n => n.props["aria-label"] === "Expand")[0];
  if (expand) await expand.props.onClick();
  tree = draw();
  assert.equal(renderedNodes(tree, n => n.type === "textarea" && n.props.value === shot.prompt).length, 0, "legacy picture words cannot be edited from Motion");
  assert.doesNotMatch(renderedText(tree), /Scene preset|Selected source|Full Body|New keyframe|Make still from|Plain keyframe baseline paused|keyframe text above/);
  assert.equal(renderedNodes(tree, n => n.type === "opaque-component" && n.props.component?.includes("cast-strip")).length, 0);
  const motion = renderedNodes(tree, n => n.type === "textarea" && n.props.value === shot.motionPrompt)[0];
  assert.ok(motion, "the actual LTX motion editor remains mounted");
  motion.props.onChange({ target: { value: "The camera circles the sculpture." } });
  tree = draw();
  await renderedButton(tree, "Save changes").props.onClick();
  assert.equal(writes[0].method, "PATCH");
  assert.equal(writes[0].body.motionPrompt, "The camera circles the sculpture.");
  assert.equal("prompt" in writes[0].body, false, "saving motion cannot re-save stale picture words");
  assert.equal("stillDirection" in writes[0].body, false);
});
