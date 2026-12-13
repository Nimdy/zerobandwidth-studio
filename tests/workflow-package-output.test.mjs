import { test } from "node:test";
import assert from "node:assert/strict";

const {
  resolveSingleWorkflowPackageOutput,
} = await import("@/lib/comfy/workflow-package-output");

const promptId = "package-output-prompt";
const declaration = {
  id: "generated-image",
  direction: "output",
  mediaKind: "image",
  cardinality: "one",
  description: "The exact generated image.",
};

function resolve(outputs, overrides = {}) {
  return resolveSingleWorkflowPackageOutput({
    promptId,
    declaration,
    history: {
      [promptId]: { outputs },
    },
    ...overrides,
  });
}

test("resolves exactly one declared durable image output", () => {
  const output = {
    filename: "item_00001_.png",
    subfolder: "item-library/example",
    type: "output",
  };
  const result = resolve({ "9": { images: [output] } });
  assert.equal(result.status, "resolved");
  assert.deepEqual(result.output, output);
});

test("deduplicates the same exact output reference but never chooses between distinct outputs", () => {
  const output = {
    filename: "item.png",
    subfolder: "item-library/example",
    type: "output",
  };
  assert.equal(
    resolve({ "9": { images: [output], preview: [structuredClone(output)] } }).status,
    "resolved",
  );
  const ambiguous = resolve({
    "9": {
      images: [output, { ...output, filename: "item-2.png" }],
    },
  });
  assert.equal(ambiguous.status, "output-ambiguous");
  assert.equal(ambiguous.observedCount, 2);
});

/* The first Retake Runs, 2026-11-20: ComfyUI v0.45's LoadVideo listed the loaded clip (type "input") beside SaveVideo's
   result, and every Run was refused as two videos. This is that history, as ComfyUI returned it. */
test("a clip-in package's loaded clip (an input reference) is not counted against its one saved result", () => {
  const video = { ...declaration, id: "generated-clip", mediaKind: "video" };
  const saved = { filename: "88437bea_00001_.mp4", subfolder: "video/lab", type: "output" };
  const loaded = { filename: "source-video-0-c64c0553.mp4", subfolder: "zerobandwidth-runs/88437bea", type: "input" };
  const result = resolve({ "4001": { images: [loaded], animated: [true] }, "9": { images: [saved], animated: [true] } }, { declaration: video });
  assert.equal(result.status, "resolved");
  assert.deepEqual(result.output, saved);
  const two = resolve({ "4001": { images: [loaded] }, "9": { images: [saved, { ...saved, filename: "other_00001_.mp4" }] } }, { declaration: video });
  assert.equal(two.status, "output-ambiguous", "two saved results are still refused");
  assert.equal(resolve({ "4001": { images: [loaded] } }, { declaration: video }).status, "output-missing", "an input alone is never the result");
});

test("keeps unavailable, missing, malformed, and absent-output evidence distinct", () => {
  assert.equal(
    resolveSingleWorkflowPackageOutput({ history: null, promptId, declaration }).status,
    "history-unavailable",
  );
  assert.equal(
    resolveSingleWorkflowPackageOutput({ history: {}, promptId, declaration }).status,
    "history-missing",
  );
  assert.equal(
    resolveSingleWorkflowPackageOutput({
      history: { [promptId]: {} },
      promptId,
      declaration,
    }).status,
    "history-malformed",
  );
  assert.equal(resolve({ "9": { text: ["not media"] } }).status, "output-missing");
});

test("rejects temporary, traversal, and wrong-media outputs", () => {
  assert.equal(
    resolve({
      "9": {
        images: [{ filename: "preview.png", subfolder: "", type: "temp" }],
      },
    }).status,
    "output-invalid",
  );
  assert.equal(
    resolve({
      "9": {
        images: [{ filename: "../escape.png", subfolder: "", type: "output" }],
      },
    }).status,
    "output-invalid",
  );
  assert.equal(
    resolve({
      "9": {
        videos: [{ filename: "clip.mp4", subfolder: "", type: "output" }],
      },
    }).status,
    "output-missing",
  );
});

test("refuses unsupported cardinality and media declarations", () => {
  assert.equal(
    resolve({}, { declaration: { ...declaration, cardinality: "many" } }).status,
    "unsupported-declaration",
  );
  assert.equal(
    resolve({}, { declaration: { ...declaration, mediaKind: "tensor" } }).status,
    "unsupported-declaration",
  );
});
