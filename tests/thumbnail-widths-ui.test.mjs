/**
 * A PICTURE SHOWN SMALL IS FETCHED SMALL (2026-11-23, Completion Matrix P0 #9). Take 7's Edit page pulled 133 MB: 40 full
 * 1920×1088 still PNGs asked for with no `w=`, where `/api/comfy/view` serves a WebP no wider than the width asked
 * (one keyframe: 3,980,146 B as PNG, 18,194 B at w=320). Each surface here shows a picture at a fraction of that size,
 * so each asks for a width that fits it, and every link that opens the picture still opens the original file.
 * The Director's production review, its proofs and its cards are held in `director-project-conversation-ui`,
 * `director-quality-review-ui`, `director-craft-guidance`, `director-motion-candidate-ui`, `film-ui` and
 * `film-still-step`, beside the fixtures that already draw them.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes } from "./component-runtime.mjs";
import { mkProject, mkShot, ref } from "./helpers.mjs";

const query = (url) => new URL(url, "http://sandbox").searchParams;
/** The picture an address asks for, and at what width (null: the original file). */
const asked = (url) => ({ filename: query(url).get("filename"), w: query(url).get("w") });

async function timeline(t, project, selectedShotId) {
  t.mock.method(globalThis, "fetch", async (url) => { throw new Error(`no request expected: ${url}`); });
  const runtime = await componentRuntime();
  t.after(() => runtime.dispose());
  const { TimelineView } = await runtime.load("@/components/timeline-view");
  return runtime.render(TimelineView, { project, selectedShotId, onSelectShot() {}, onProjectUpdated() {} });
}

function film() {
  const shots = [
    { ...mkShot({ id: "shot-a", index: 1, label: "Still only" }), keyframe: ref("still-a.png"), durationSeconds: 5 },
    { ...mkShot({ id: "shot-b", index: 2, label: "With a take" }), keyframe: ref("still-b.png"), clip: ref("take-b.mp4"), durationSeconds: 5 },
    { ...mkShot({ id: "shot-c", index: 3, label: "Another still" }), keyframe: ref("still-c.png"), durationSeconds: 5 },
  ];
  const left = { ...mkShot({ id: "shot-out", index: 4, label: "Left the film" }), keyframe: ref("still-out.png") };
  return mkProject(shots, { outOfFilm: [{ version: 1, shot: left, leftAt: "2026-11-23T00:00:00.000Z", proposalId: "order-1", place: 4 }] });
}

test("the shot timeline's tiles ask for 320 px, and its monitor keeps the original still, as a picture and as the take's poster", async (t) => {
  const project = film();
  let tree = await timeline(t, project, "shot-a");
  for (const shot of project.shots) {
    const tile = renderedNodes(tree, (node) => typeof node.props.title === "string" && node.props.title.startsWith(`#${shot.index} ${shot.label} ·`))[0];
    assert.ok(tile, `shot ${shot.index} has its tile`);
    const [picture] = renderedNodes(tile, (node) => node.type === "img");
    assert.deepEqual(asked(picture.props.src), { filename: shot.keyframe.filename, w: "320" }, `shot ${shot.index}'s 112 px tile is a thumbnail`);
  }
  const monitor = renderedNodes(tree, (node) => node.type === "img" && node.props.alt === "Still only")[0];
  assert.ok(monitor, "a still with no take fills the monitor");
  assert.deepEqual(asked(monitor.props.src), { filename: "still-a.png", w: null }, "the monitor is a viewer, not a thumbnail");

  tree = await timeline(t, project, "shot-b");
  const player = renderedNodes(tree, (node) => node.type === "video" && node.props["data-clip"] === "take-b.mp4")[0];
  assert.ok(player, "a shot with a take plays it in the monitor");
  assert.deepEqual(asked(player.props.poster), { filename: "still-b.png", w: null }, "the poster is the original still");
  assert.deepEqual(asked(player.props.src), { filename: "take-b.mp4", w: null }, "the take itself is the original file");
});

test("a shot out of the film keeps an 80 px thumbnail in the bin", async (t) => {
  const tree = await timeline(t, film(), "shot-a");
  const bin = renderedNodes(tree, (node) => node.props["aria-label"] === "Out of the film")[0];
  assert.ok(bin);
  const [picture] = renderedNodes(bin, (node) => node.type === "img");
  assert.deepEqual(asked(picture.props.src), { filename: "still-out.png", w: "320" });
});

test("the Director's Board review and its reused character source show 640 px pictures and open the originals", async (t) => {
  t.mock.method(globalThis, "fetch", async (url) => { throw new Error(`no request expected: ${url}`); });
  const runtime = await componentRuntime({ clientModules: ["@/components/director/board-production-review", "@/components/director/character-reference-review"] });
  t.after(() => runtime.dispose());
  const sha = (c) => c.repeat(64);

  const { DirectorBoardProductionReviewCard } = await runtime.load("@/components/director/board-production-review");
  const review = { schema: "director-board-production-v1", messageId: "board-review", contentSha256: sha("a"), findingsSha256: sha("b"), projectId: "p", boardId: "board",
    findings: [], approved: false, buildError: null,
    panels: [{ panelId: "panel-1", number: 1, sceneNumber: 1, label: "Arrival", panelSha256: sha("c"), instruction: "She arrives.", motion: "", seconds: 5, seed: 1,
      engine: "flux2-klein-base", sourceSha256: sha("d"), image: ref("sketch-1.png"), runId: "sketch-run", current: true, built: false, phase: "sketched", error: null, job: null }] };
  let tree = runtime.render(DirectorBoardProductionReviewCard, { review });
  const sketch = renderedNodes(tree, (node) => node.type === "img")[0];
  assert.deepEqual(asked(sketch.props.src), { filename: "sketch-1.png", w: "640" }, "a sketch shown at most 320 px tall");
  const inspect = renderedNodes(tree, (node) => node.type === "a" && node.props["aria-label"] === "Inspect panel 1 at full resolution")[0];
  assert.deepEqual(asked(inspect.props.href), { filename: "sketch-1.png", w: null }, "full resolution stays full resolution");

  const { DirectorCharacterReferenceReview } = await runtime.load("@/components/director/character-reference-review");
  const reading = { projectId: "p", error: null, characters: [{ characterId: "zero", name: "Zero", castable: true, required: [], missing: [], managedViewsReady: true,
    baselineInventoryReady: true, sourceSha256: sha("e"), sourceRunId: null,
    views: [{ targetView: "body", reusedSource: { sourceRef: ref("zero-source.png"), sourceRunId: "source-run", sourceSha256: sha("e"), actor: "human" },
      preview: null, adopted: false, output: null, run: null, error: null }] }] };
  tree = runtime.render(DirectorCharacterReferenceReview, { reading });
  const source = renderedNodes(tree, (node) => node.type === "img")[0];
  assert.deepEqual(asked(source.props.src), { filename: "zero-source.png", w: "640" });
  const open = renderedNodes(tree, (node) => node.type === "a" && node.props["aria-label"] === "Inspect Zero reused Full Body source at full resolution")[0];
  assert.deepEqual(asked(open.props.href), { filename: "zero-source.png", w: null });
});
