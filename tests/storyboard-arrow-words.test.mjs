/**
 * THE RED ARROWS REACH THE SHOT (2026-09-14). A red arrow says something in
 * the frame moves, from where to where. Build now turns it into frame-literal
 * words: one name-free direction sentence in the clip text, between the
 * panel's motion line and the camera phrase, and, for a single arrow over a
 * cast panel, where the mover stands in the first frame of the keyframe
 * prompt. A panel with no arrows composes exactly what it did before, the
 * sketch never sees an arrow, and an arrow's note never reaches a prompt.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const T = await import("@/lib/projects/storyboard-board-types");
const M = await import("@/lib/projects/storyboard-shot-plan");

const arrow = (fx, fy, tx, ty, note = "Zero walks to the rail") => ({ id: `a-${fx}-${fy}`, from: { x: fx, y: fy }, to: { x: tx, y: ty }, note });
const ZERO = { id: "zero", name: "Zero", description: "A being of light" };

function panel(overrides = {}) {
  return {
    id: "11111111-1111-4111-8111-111111111111", order: 0, sceneNumber: 1, beat: "the walk",
    sketchPrompt: "Zero walks along the shoreline", seed: 7, camera: "static", subjectArrows: [],
    art: null, artRunId: null, lastRunId: null, renderError: null,
    createdAt: "2026-08-27T00:00:00.000Z", updatedAt: "2026-08-27T00:00:00.000Z",
    ...overrides,
  };
}
const board = (panels) => ({ version: 1, id: "22222222-2222-4222-8222-222222222222", title: "A board", panels, styleContract: null, createdAt: "", updatedAt: "" });

test("a point names a region of the picture, and an arrow its heading, in frame terms with the top of the frame up", () => {
  assert.equal(T.storyboardFrameRegion({ x: 0.1, y: 0.9 }), "the lower left of the frame");
  assert.equal(T.storyboardFrameRegion({ x: 0.9, y: 0.1 }), "the upper right of the frame");
  assert.equal(T.storyboardFrameRegion({ x: 0.5, y: 0.5 }), "the centre of the frame");
  assert.equal(T.storyboardFrameRegion({ x: 0.5, y: 0.05 }), "the top of the frame");
  assert.equal(T.storyboardFrameRegion({ x: 0.95, y: 0.5 }), "the right of the frame");
  assert.equal(T.storyboardArrowHeading(arrow(0.1, 0.5, 0.9, 0.5)), "the right");
  assert.equal(T.storyboardArrowHeading(arrow(0.5, 0.9, 0.5, 0.1)), "the top of the frame", "screen y grows downward; an arrow drawn up heads to the top");
  assert.equal(T.storyboardArrowHeading(arrow(0.2, 0.8, 0.8, 0.2)), "the upper right");
  assert.equal(T.storyboardArrowHeading(arrow(0.8, 0.2, 0.2, 0.8)), "the lower left");
});

test("the clip sentence says where the drawn movement runs, name-free, with no arrow composing nothing", () => {
  assert.equal(T.storyboardSubjectArrowMotionSentence([]), "");
  assert.equal(T.storyboardSubjectArrowMotionSentence([arrow(0.1, 0.8, 0.9, 0.2)]), "Movement in the frame runs from the lower left toward the upper right.");
  assert.equal(T.storyboardSubjectArrowMotionSentence([arrow(0.1, 0.5, 0.25, 0.5)]), "Movement in the frame runs within the left of the frame toward the right.");
  assert.equal(
    T.storyboardSubjectArrowMotionSentence([arrow(0.1, 0.5, 0.9, 0.5), arrow(0.5, 0.9, 0.5, 0.1), arrow(0.9, 0.9, 0.1, 0.1)]),
    "Movement in the frame runs from the left toward the right, from the bottom toward the top and from the lower right toward the upper left.",
  );
  assert.doesNotMatch(T.storyboardSubjectArrowMotionSentence([arrow(0.1, 0.5, 0.9, 0.5)]), /Zero|rail/, "the note never reaches the words");
});

test("the motion prompt carries the arrows between the motion line and the camera phrase, and nothing changes without arrows", () => {
  const before = T.composeStoryboardMotionPrompt("Zero walks along the shoreline", "push-in", ["Zero"], "her dress lifts in the wind");
  assert.equal(T.composeStoryboardMotionPrompt("Zero walks along the shoreline", "push-in", ["Zero"], "her dress lifts in the wind", []), before, "no arrows, byte-identical");
  const withArrow = T.composeStoryboardMotionPrompt("Zero walks along the shoreline", "push-in", ["Zero"], "her dress lifts in the wind", [arrow(0.1, 0.8, 0.9, 0.2)]);
  assert.equal(withArrow, "The figure walks along the shoreline. Her dress lifts in the wind. Movement in the frame runs from the lower left toward the upper right. " + T.storyboardCameraMove("push-in").clipPhrase);
  assert.equal(T.composeStoryboardMotionPrompt("", "static", [], null, [arrow(0.1, 0.5, 0.9, 0.5)]), "Movement in the frame runs from the left toward the right.", "a static panel with only an arrow still says where the movement runs");
});

test("the keyframe places a single arrow's mover where the take starts, by name when one person is cast, and places nothing otherwise", () => {
  const one = [arrow(0.15, 0.85, 0.85, 0.2)];
  const prompt = T.composeStoryboardKeyframePrompt("Zero walks along the shoreline", null, {}, ["Zero"], "", false, one);
  assert.match(prompt, /^Zero walks along the shoreline\. At this first moment Zero is at the lower left of the frame, turned toward the upper right/, "the artist's words lead; the placement follows");
  assert.equal(T.composeStoryboardKeyframePrompt("Zero walks along the shoreline", null, {}, ["Zero"], "", false, []), T.composeStoryboardKeyframePrompt("Zero walks along the shoreline", null, {}, ["Zero"], "", false), "no arrows, byte-identical");
  assert.match(T.composeStoryboardKeyframePrompt("Two friends walk the shore", null, {}, ["Zero", "Bandwidth"], "", false, one), /At this first moment the moving figure is at the lower left/);
  for (const [label, names, nobody, arrows] of [["nobody cast", [], false, one], ["a piece with no people", ["Zero"], true, one], ["two arrows", ["Zero"], false, [...one, arrow(0.9, 0.5, 0.1, 0.5)]]]) {
    assert.doesNotMatch(T.composeStoryboardKeyframePrompt("Rain falls on the shore", null, {}, names, "", nobody, arrows), /At this first moment/, label);
  }
});

test("Build carries a panel's arrows into its shot's motion and keyframe prompts, and never into the sketch", () => {
  const drawn = panel({ camera: "push-in", subjectArrows: [arrow(0.15, 0.85, 0.85, 0.2)] });
  const { shots } = M.planStoryboardShots({ board: board([drawn]), characters: [ZERO] });
  assert.match(shots[0].motionPrompt, /Movement in the frame runs from the lower left toward the upper right\. The camera pushes in/);
  assert.doesNotMatch(shots[0].motionPrompt, /Zero/, "a name in clip text is sung");
  assert.match(shots[0].prompt, /At this first moment Zero is at the lower left of the frame, turned toward the upper right/);
  const plain = M.planStoryboardShots({ board: board([panel({ camera: "push-in" })]), characters: [ZERO] }).shots[0];
  assert.doesNotMatch(plain.motionPrompt, /Movement in the frame/);
  assert.doesNotMatch(plain.prompt, /At this first moment/);
  const quick = T.composeStoryboardSketchPrompt(drawn.sketchPrompt, null);
  assert.doesNotMatch(quick, /Movement in the frame|At this first moment/, "the sketch never sees an arrow");
});

test("the guided motion panel's seed is the words Build wrote: action with the arrows, camera as the board move, static as the marker", () => {
  const drawn = panel({ camera: "push-in", motion: "Zero lifts her hand", subjectArrows: [arrow(0.1, 0.8, 0.9, 0.2)] });
  const seed = T.storyboardGuidedMotionSeed({ panel: drawn, castNames: ["Zero"] });
  assert.equal(seed.action, "The figure walks along the shoreline. The figure lifts her hand. Movement in the frame runs from the lower left toward the upper right.");
  assert.deepEqual(seed.camera, { mode: "text", text: T.storyboardCameraMove("push-in").clipPhrase });
  assert.deepEqual(T.storyboardGuidedMotionSeed({ panel: panel(), castNames: [] }).camera, { mode: "static" });
  const { shots } = M.planStoryboardShots({ board: board([drawn]), characters: [ZERO] });
  assert.equal(`${seed.action} ${seed.camera.text}`, shots[0].motionPrompt, "accepting the seeded guide keeps Build's motion words");
});

test("the guided panel opens on the board's seed when it has one, and on an empty action and a static camera when it does not", async (context) => {
  const { componentRuntime, renderedNodes } = await import("./component-runtime.mjs");
  const runtime = await componentRuntime({ clientModules: ["@/components/ltx-guided-prompt"] });
  context.after(() => runtime.dispose());
  const { LtxGuidedPromptPanel } = await runtime.load("@/components/ltx-guided-prompt");
  const base = { projectId: "p", shotId: "s", exactPrompt: "", keyframe: null, hasUnsavedDraft: false, sourceRevisionKey: "k", onAccepted() {} };
  const byId = (tree, id) => renderedNodes(tree, (node) => node.props.id === id)[0];
  const seed = T.storyboardGuidedMotionSeed({ panel: panel({ camera: "pull-back", subjectArrows: [arrow(0.1, 0.5, 0.9, 0.5)] }), castNames: ["Zero"] });
  let tree = runtime.render(LtxGuidedPromptPanel, { ...base, boardSeed: seed });
  assert.equal(byId(tree, "guided-camera-mode").props.value, "text");
  assert.equal(byId(tree, "guided-camera-text").props.value, T.storyboardCameraMove("pull-back").clipPhrase);
  assert.match(byId(tree, "guided-action")?.props.value ?? "", /Movement in the frame runs from the left toward the right\./);
  runtime.dispose();
  const bare = await componentRuntime({ clientModules: ["@/components/ltx-guided-prompt"] });
  context.after(() => bare.dispose());
  const { LtxGuidedPromptPanel: Bare } = await bare.load("@/components/ltx-guided-prompt");
  tree = bare.render(Bare, base);
  assert.equal(byId(tree, "guided-camera-mode").props.value, "static");
});

test("a Shot built from a panel hands the guided motion panel that panel's seed", async (context) => {
  const { componentRuntime, renderedNodes, renderedButton, clickRendered } = await import("./component-runtime.mjs");
  const { mkProject, mkShot, ref } = await import("./helpers.mjs");
  const { readLtxShotWorkflowPackages } = await import("@/lib/projects/ltx-shot-package-server");
  const drawn = panel({ id: "33333333-3333-4333-8333-333333333333", camera: "tilt-up", subjectArrows: [arrow(0.1, 0.5, 0.9, 0.5)] });
  const shot = { ...mkShot({ keyframe: ref("opening.png"), width: 1920, height: 1088 }), storyboardPanelId: drawn.id, castMemberIds: [], motionPrompt: "A take." };
  const project = { ...mkProject([shot]), storyboardBoard: board([drawn]) };
  context.mock.method(globalThis, "fetch", async () => Response.json({}));
  const runtime = await componentRuntime({ clientModules: ["@/components/ltx-motion-capabilities"] });
  context.after(() => runtime.dispose());
  const { ShotCard } = await runtime.load("@/components/shot-card");
  const props = { project, shot, artistMotionOnly: true, ltxWorkflowPackages: await readLtxShotWorkflowPackages(), onUpdated() {}, onProjectUpdated() {}, onDeleted() {} };
  await clickRendered(renderedButton(runtime.render(ShotCard, props), "▶ Animate"));
  const guided = renderedNodes(runtime.render(ShotCard, props), (node) => node.props.component === "@/components/ltx-guided-prompt:LtxGuidedPromptPanel")[0];
  assert.ok(guided, "the guided panel is on the card");
  assert.deepEqual(guided.props.boardSeed, T.storyboardGuidedMotionSeed({ panel: drawn, castNames: [] }));
});
