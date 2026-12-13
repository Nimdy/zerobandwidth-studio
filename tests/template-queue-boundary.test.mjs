import { test } from "node:test";
import assert from "node:assert/strict";

import { queuePrompt, queuePromptWithId, queueTemplatePrompt } from "@/lib/comfy/client";
import { compileGuardedTemplate, sha256Hex } from "@/lib/comfy/template-parity";

const source = {
  "1": { class_type: "Source", inputs: { text: "template" } },
  "2": { class_type: "Sink", inputs: { source: ["1", 0] } },
};

const compile = () => compileGuardedTemplate(source, {
  rawSourceSha256: sha256Hex("exact source bytes"),
  slots: [{ name: "prompt", path: ["1", "inputs", "text"], expected: "user prompt" }],
});

test("the final queue boundary rejects a graph mutated after guarded compilation", async () => {
  const compilation = compile();
  compilation.workflow["2"].inputs.source = ["1", 1];

  await assert.rejects(
    queueTemplatePrompt(source, compilation),
    /Submitted graph changed after compilation/,
  );
});

test("the final queue boundary rejects a source template mutated after compilation", async () => {
  const localSource = structuredClone(source);
  const compilation = compileGuardedTemplate(localSource, {
    rawSourceSha256: sha256Hex("exact source bytes"),
    slots: [{ name: "prompt", path: ["1", "inputs", "text"], expected: "user prompt" }],
  });
  localSource["2"].inputs.source = ["missing", 0];

  await assert.rejects(
    queueTemplatePrompt(localSource, compilation),
    /Template source graph changed after compilation/,
  );
});

test("a guarded queue can bind the ComfyUI prompt id to the durable job UUID", async (t) => {
  const promptId = "77ef8a9e-04e7-44a8-8f85-c1a768ea5e7f";
  let requestBody = null;
  let boundaryChecks = 0;
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    requestBody = JSON.parse(init.body);
    return new Response(JSON.stringify({ prompt_id: promptId, number: 9 }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });

  const result = await queueTemplatePrompt(source, compile(), {
    promptId,
    beforeSubmit: () => {
      boundaryChecks += 1;
      assert.equal(requestBody, null, "ownership is checked before the HTTP POST");
    },
  });

  assert.equal(result.promptId, promptId);
  assert.equal(boundaryChecks, 1);
  assert.equal(requestBody.prompt_id, promptId);
  assert.deepEqual(requestBody.prompt, compile().workflow);
});

test("a failed final ownership check prevents the guarded HTTP submission", async (t) => {
  let fetches = 0;
  t.mock.method(globalThis, "fetch", async () => {
    fetches += 1;
    throw new Error("fetch must not run");
  });

  await assert.rejects(
    queueTemplatePrompt(source, compile(), {
      promptId: "62ea7c0c-bad5-4d96-a897-a7fe05dad166",
      beforeSubmit: () => {
        throw new Error("stale guarded worker");
      },
    }),
    /stale guarded worker/,
  );
  assert.equal(fetches, 0);
});

test("a lost /prompt response after the POST crossed the boundary is explicitly ambiguous", async (t) => {
  const promptId = "6feee6f0-3efa-4d31-9230-19a244e9a8e8";
  let acceptedRequest = null;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.match(String(url), /\/prompt$/);
    acceptedRequest = JSON.parse(init.body);
    // The deterministic harness models Comfy accepting the POST, followed by
    // the transport losing the response before the caller can observe 200.
    throw new TypeError("response socket closed after request acceptance");
  });

  await assert.rejects(
    queueTemplatePrompt(source, compile(), { promptId }),
    (error) => {
      assert.equal(error?.name, "ComfyPromptSubmissionAmbiguousError");
      assert.equal(error?.expectedPromptId, promptId);
      assert.equal(error?.requestMayHaveBeenAccepted, true);
      return true;
    },
  );
  assert.equal(acceptedRequest.prompt_id, promptId);
  assert.deepEqual(acceptedRequest.prompt, compile().workflow);
});

test("ordinary heavy queues can bind a deterministic id across transport ambiguity", async (t) => {
  const promptId = "8ddc8ee2-c1f0-4c51-bd70-5e19e8f4998c";
  let acceptedRequest = null;
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    acceptedRequest = JSON.parse(init.body);
    throw new TypeError("response lost after acceptance");
  });

  await assert.rejects(queuePromptWithId(source, promptId), (error) => {
    assert.equal(error?.name, "ComfyPromptSubmissionAmbiguousError");
    assert.equal(error?.expectedPromptId, promptId);
    return true;
  });
  assert.equal(acceptedRequest.prompt_id, promptId);
  assert.deepEqual(acceptedRequest.prompt, source);
});

test("an explicit ComfyUI workflow rejection remains a definite failure", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    new Response(
      JSON.stringify({
        node_errors: { "1": { errors: [{ message: "bad node input" }] } },
      }),
      { status: 400, headers: { "Content-Type": "application/json" } },
    ));

  await assert.rejects(
    queueTemplatePrompt(source, compile(), {
      promptId: "a355542f-b440-4414-95c2-e7aec4de4dc7",
    }),
    (error) => {
      assert.equal(error?.name, "ComfyError");
      assert.equal(error?.requestMayHaveBeenAccepted, undefined);
      assert.match(error?.message ?? "", /rejected the workflow/);
      return true;
    },
  );
});

test("a graph that cannot be serialized fails before any ambiguous transport boundary", async (t) => {
  let fetches = 0;
  t.mock.method(globalThis, "fetch", async () => {
    fetches += 1;
    throw new Error("fetch must not run");
  });
  const circular = {};
  circular.self = circular;

  await assert.rejects(queuePrompt(circular), (error) => {
    assert.equal(error?.name, "TypeError");
    assert.equal(error?.requestMayHaveBeenAccepted, undefined);
    return true;
  });
  assert.equal(fetches, 0);
});

/*
 * THE LTX REFERENCE LANE'S PARITY IS ENFORCED HERE (2026-12-02). An older LTX-only helper,
 * `assertLtxReferenceParity`, re-derived the slot list (without the craft slots) and compared template and submitted
 * graph; nothing called it, because the clip lane already compiles with `buildLtxReference` and submits through
 * `queueTemplatePrompt`, which repeats that comparison with the compiler's own full slot list. It was removed; this
 * pins that the real 2.5 graph is refused before any POST when a node outside the declared slots changes, even if
 * the receipt's submitted-graph hash is forged to match.
 */
test("the LTX reference lane: a real 2.5 graph changed outside its slots is refused before any POST", async (t) => {
  const { readWorkflowCatalogSource } = await import("@/lib/comfy/workflow-catalog");
  const { buildLtxReference } = await import("@/lib/comfy/ltx-reference-lane");
  const { LTX_PACKAGE_ID } = await import("@/lib/comfy/ltx-package-selection");
  const { stableJsonSha256 } = await import("@/lib/comfy/template-parity");
  const source = await readWorkflowCatalogSource(LTX_PACKAGE_ID);
  const params = { prompt: "she walks to the door.", negativePrompt: "", referenceImageName: "ref.png", seed: 7, outputPrefix: "video/p/s" };
  const compilation = buildLtxReference(source.parsed, source.rawSha256, params, { width: 960, height: 544, fps: 24, durationSeconds: 5 }, {}, LTX_PACKAGE_ID);
  let posts = 0;
  t.mock.method(globalThis, "fetch", async () => { posts += 1; return new Response("{}", { status: 500 }); });

  const bound = new Set(compilation.receipt.slots.map((slot) => slot.path.join(".")));
  const [nodeId, node] = Object.entries(compilation.workflow).find(([id, n]) =>
    Object.entries(n.inputs ?? {}).some(([k, v]) => typeof v === "number" && !bound.has(`${id}.inputs.${k}`)));
  const key = Object.keys(node.inputs).find((k) => typeof node.inputs[k] === "number" && !bound.has(`${nodeId}.inputs.${k}`));
  node.inputs[key] += 1;
  await assert.rejects(queueTemplatePrompt(source.parsed, compilation), /Submitted graph changed after compilation/);

  compilation.receipt.submittedGraphSha256 = stableJsonSha256(compilation.workflow);
  await assert.rejects(queueTemplatePrompt(source.parsed, compilation), (error) => error.name === "TemplateParityError" && !/Submitted graph changed/.test(error.message));
  assert.equal(posts, 0, "nothing crossed the HTTP boundary");
});
