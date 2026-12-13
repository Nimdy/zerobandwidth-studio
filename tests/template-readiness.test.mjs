import { test } from "node:test";
import assert from "node:assert/strict";
import { templateReadiness } from "@/lib/comfy/template-readiness";

const workflow = {
  "1": { class_type: "NodeA", inputs: { ckpt_name: "m1.safetensors" } },
  "2": { class_type: "NodeB", inputs: { text: "x" } },
};
// object_info: node types are the keys; model files come from combo option lists.
const fullInfo = {
  NodeA: { input: { required: { ckpt_name: [["m1.safetensors"], {}] } } },
  NodeB: { input: { required: {} } },
};

test("templateReadiness: ok when all node types + models are present", () => {
  const r = templateReadiness(workflow, fullInfo);
  assert.equal(r.missingNodes, 0);
  assert.equal(r.missingModels, 0);
  assert.equal(r.ok, true);
  assert.equal(r.contract, null); // no stageId given
});

test("templateReadiness: not ok when a node type is missing", () => {
  const r = templateReadiness(workflow, { NodeA: fullInfo.NodeA }); // NodeB unregistered
  assert.equal(r.missingNodes, 1);
  assert.equal(r.ok, false);
  assert.equal(r.nodes.find((n) => n.type === "NodeB").present, false);
});

test("templateReadiness: not ok when a model file is missing", () => {
  const r = templateReadiness(workflow, {
    NodeA: { input: { required: { ckpt_name: [["other.safetensors"], {}] } } },
    NodeB: { input: { required: {} } },
  });
  assert.equal(r.missingModels, 1);
  assert.equal(r.ok, false);
});

test("templateReadiness: contract folds into ok when a stageId is given", () => {
  // A real stage template file would pass; a synthetic non-matching workflow
  // under a real stageId fails the contract → ok=false even if nodes/models ok.
  const r = templateReadiness(workflow, fullInfo, { stageId: "z-image-turbo" });
  assert.ok(r.contract); // z-image-turbo maps to a stage
  assert.equal(r.contract.ok, false); // this synthetic workflow lacks the real node ids
  assert.equal(r.ok, false);
});
