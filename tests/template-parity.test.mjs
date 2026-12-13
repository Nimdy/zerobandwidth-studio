import { test } from "node:test";
import assert from "node:assert/strict";

import {
  TemplateParityError,
  assertTemplateParity,
  compileGuardedTemplate,
  sha256Hex,
  stableJsonSha256,
} from "@/lib/comfy/template-parity";

const source = {
  "2": {
    class_type: "Sink",
    inputs: { source: ["1", 0], enabled: true },
  },
  "1": {
    class_type: "Source",
    inputs: { text: "template text", nested: { amount: 2 } },
  },
};

const slot = (expected) => ({
  name: "prompt",
  path: ["1", "inputs", "text"],
  expected,
});

test("guarded compilation clones the source and changes only a declared exact slot", () => {
  const before = structuredClone(source);
  const compiled = compileGuardedTemplate(source, {
    rawSourceSha256: sha256Hex("raw source bytes"),
    slots: [slot("the raw user prompt")],
  });

  assert.deepEqual(source, before, "the source template remains untouched");
  assert.notStrictEqual(compiled.workflow, source);
  assert.equal(compiled.workflow["1"].inputs.text, "the raw user prompt");
  assert.deepEqual(compiled.workflow["2"].inputs.source, ["1", 0]);
  assert.deepEqual(compiled.receipt.slots, [slot("the raw user prompt")]);
  assert.equal(compiled.receipt.sourceSha256, sha256Hex("raw source bytes"));
  assert.equal(compiled.receipt.sourceGraphSha256, stableJsonSha256(source));
  assert.equal(compiled.receipt.submittedGraphSha256, stableJsonSha256(compiled.workflow));
});

test("parity ignores object key order but preserves arrays, connections, and literals", () => {
  const reordered = {
    "1": {
      inputs: { nested: { amount: 2 }, text: "changed" },
      class_type: "Source",
    },
    "2": {
      inputs: { enabled: true, source: ["1", 0] },
      class_type: "Sink",
    },
  };

  assert.doesNotThrow(() => assertTemplateParity(source, reordered, [slot("changed")]));

  for (const mutate of [
    (graph) => { graph["2"].inputs.source = ["1", 1]; },
    (graph) => { graph["2"].inputs.enabled = false; },
    (graph) => { graph["1"].inputs.nested.amount = 3; },
  ]) {
    const graph = structuredClone(reordered);
    mutate(graph);
    assert.throws(
      () => assertTemplateParity(source, graph, [slot("changed")]),
      TemplateParityError,
    );
  }
});

test("declared slots require existing, well-formed, non-overlapping exact paths", () => {
  for (const path of [
    [],
    ["missing", "inputs", "text"],
    ["1", "missing", "text"],
    ["1", "class_type", "text"],
    ["2", "inputs", "source", 4],
    ["2", "inputs", "source", "0"],
  ]) {
    assert.throws(
      () => compileGuardedTemplate(source, {
        rawSourceSha256: sha256Hex("raw source bytes"),
        slots: [{ name: "bad", path, expected: "x" }],
      }),
      TemplateParityError,
    );
  }

  assert.throws(
    () => compileGuardedTemplate(source, {
      rawSourceSha256: sha256Hex("raw source bytes"),
      slots: [slot("one"), slot("two")],
    }),
    TemplateParityError,
  );
});

test("stable graph SHA is object-order independent and array-order sensitive", () => {
  const same = {
    "1": { inputs: { nested: { amount: 2 }, text: "template text" }, class_type: "Source" },
    "2": { inputs: { enabled: true, source: ["1", 0] }, class_type: "Sink" },
  };
  const rewired = structuredClone(same);
  rewired["2"].inputs.source.reverse();

  assert.equal(stableJsonSha256(source), stableJsonSha256(same));
  assert.notEqual(stableJsonSha256(source), stableJsonSha256(rewired));
  assert.match(stableJsonSha256(source), /^[a-f0-9]{64}$/);
});
