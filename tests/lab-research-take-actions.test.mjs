/**
 * A RESEARCH TAKE IS READ IN THE LAB, NEVER RENDERED FROM OR HANDED ON (UI review, 2026-12-12).
 *
 * The Image tab's run cards and the Runs browser's inspector offered a research take every action a picture or a clip
 * has: Reproduce, New seed, Use as input, Animate, Send to shot, Upscale, Video → Video, Retake, Extend, a ladder and
 * Use this frame. The server refuses most of them for research material (a tool's source, a saved frame, a shot's
 * picture), and the rest make no sense for a research capture's text card. A research take now shows its star, its
 * receipt, Compare and Delete, and says that it is read here only. An ordinary take keeps every action.
 *
 * Break-test (2026-12-12, each turned this file red; restored): the run card's `research` gate dropped (renders = terminal,
 * succeeded = status) -> "the run card"; the inspector's `!research` on Reproduce dropped -> "the inspector".
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText } from "./component-runtime.mjs";

const RUN_ID = "00000000-0000-4000-8000-000000000001";
const text = (node) => renderedText(node).replace(/\s+/g, " ").trim();
const buttonLabels = (tree) => renderedNodes(tree, (node) => node.type === "button").map(text);

function listing(mode, packageId, mediaKind = "image") {
  return {
    runId: RUN_ID, mode, packageId, seed: 7, status: "succeeded", prompt: "a lamp", starred: false, tags: [], note: "",
    createdAt: "2026-12-12T00:00:00.000Z", startedAt: "2026-12-12T00:00:00.000Z", finishedAt: "2026-12-12T00:01:00.000Z", settledAt: "2026-12-12T00:01:00.000Z",
    parentRunId: null, relation: null, variedKnob: null, lastError: null, trashedAt: null, purgedAt: null,
    output: { ref: { filename: `t.${mediaKind === "image" ? "png" : "mp4"}`, subfolder: "lab", type: "output" }, sha256: "a".repeat(64), mediaKind, byteLength: 10 },
  };
}

function row(mode, packageId, mediaKind = "image") {
  const run = listing(mode, packageId, mediaKind);
  return { ...run, promptPreview: run.prompt, promptCut: { start: false, end: false }, promptBytes: 6, hasNote: false, children: 0, verdicts: 0, chainId: null };
}

const ORDINARY = ["image", "z-image-turbo"];
const RESEARCH = [["research", "some-generator-research-v1"], ["image", "a-capture-research-v2"]];
const RENDERS = ["Reproduce", "New seed", "Use as input", "Animate →"];

test("the run card: an ordinary picture keeps its actions, a research take offers none but its star and receipt", async () => {
  const runtime = await componentRuntime({ clientModules: ["@/components/rnd/lab/run-card"] });
  try {
    const { LabRunCard } = await runtime.load("@/components/rnd/lab/run-card");
    const props = (run) => ({ run, onUseAsInput() {}, onSendToVideo() {}, onSendClip() {}, onVisualize() {}, onSelect() {} });
    const ordinary = runtime.render(LabRunCard, props(listing(...ORDINARY)));
    for (const label of RENDERS) assert.ok(buttonLabels(ordinary).includes(label), `an ordinary picture offers ${label}`);
    assert.equal(renderedNodes(ordinary, (node) => node.props?.["data-research-take"] !== undefined).length, 0);
    for (const [mode, packageId] of RESEARCH) {
      for (const kind of ["image", "video"]) {
        const tree = runtime.render(LabRunCard, props(listing(mode, packageId, kind)));
        const labels = buttonLabels(tree);
        for (const label of [...RENDERS, "Upscale this", "Video → Video", "Visualize"]) assert.ok(!labels.includes(label), `${packageId} (${kind}) offers no ${label}: ${labels.join(", ")}`);
        assert.ok(labels.includes("☆ star"), "its star stays");
        assert.equal(renderedNodes(tree, (node) => node.props?.href === `/runs/${RUN_ID}`).length, 1, "its receipt stays");
        assert.equal(renderedNodes(tree, (node) => node.props?.["data-research-take"] !== undefined).length, 1, "it says it is read only");
      }
    }
  } finally {
    runtime.dispose();
  }
});

test("the inspector: a research take has no render, input, tool, ladder or shot action, and says it is read here only", async () => {
  const runtime = await componentRuntime({ clientModules: ["@/components/rnd/lab/take-browser/take-inspector"] });
  try {
    const { LabTakeInspector } = await runtime.load("@/components/rnd/lab/take-browser/take-inspector");
    const handoffs = { onUseAsInput() {}, onSendToVideo() {}, onSendClip() {}, onVisualize() {}, onCompare() {}, onLadder() {}, onDelete() {} };
    const props = (take) => ({ row: take, tagSuggestions: [], focusRequest: null, paused: false, onClose() {}, onStep() {}, onQuickLook() {}, onOpen() {}, onSearch() {}, onChanged() {}, onAdmitted() {}, handoffs });
    const sendToShot = (tree) => renderedNodes(tree, (node) => node.type === "opaque-component" && /send-to-shot:LabSendToShot$/.test(node.props.component)).length;
    const ordinary = runtime.render(LabTakeInspector, props(row(...ORDINARY)));
    for (const label of [...RENDERS, "Ladder from this"]) assert.ok(buttonLabels(ordinary).includes(label), `an ordinary picture offers ${label}`);
    assert.equal(sendToShot(ordinary), 1, "an ordinary picture can go to a shot");
    assert.equal(renderedNodes(ordinary, (node) => node.props?.["data-take-research"] !== undefined).length, 0);
    for (const [mode, packageId] of RESEARCH) {
      const still = runtime.render(LabTakeInspector, props(row(mode, packageId)));
      const labels = buttonLabels(still);
      for (const label of [...RENDERS, "Ladder from this"]) assert.ok(!labels.includes(label), `${packageId} offers no ${label}: ${labels.join(", ")}`);
      assert.ok(labels.includes("Delete…") && labels.includes("Compare…"), "Compare and Delete stay");
      assert.equal(sendToShot(still), 0, "a research picture is never offered to a shot");
      assert.equal(renderedNodes(still, (node) => node.props?.["data-take-research"] !== undefined).length, 1, "it says it is read here only");
      const clip = runtime.render(LabTakeInspector, props(row(mode, packageId, "video")));
      for (const label of ["Upscale this", "Video → Video", "Retake a stretch", "Extend this clip"]) assert.ok(!buttonLabels(clip).includes(label), `${packageId} clip offers no ${label}`);
    }
  } finally {
    runtime.dispose();
  }
});

test("the frame viewer of a research clip plays and counts, with no Save", async () => {
  const runtime = await componentRuntime({ clientModules: ["@/components/rnd/lab/take-frames"] });
  try {
    const { LabTakeFrames } = await runtime.load("@/components/rnd/lab/take-frames");
    for (const [saveFrames, expected] of [[true, "Use this frame"], [false, "Frame"]]) {
      const tree = runtime.render(LabTakeFrames, { runId: RUN_ID, src: "/x.mp4", saveFrames });
      const [line] = renderedNodes(tree, (node) => node.props?.["data-lab-use-frame"] !== undefined);
      assert.ok(text(line).startsWith(expected), text(line));
    }
  } finally {
    runtime.dispose();
  }
});
