import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateStageContract, stageMapFor } from "@/lib/comfy/stage-contract";

const load = (id) => JSON.parse(readFileSync(new URL(`../templates/${id}.json`, import.meta.url), "utf8"));
// Every stage template the app can still load. This listed thirteen; the LTX 2.3
// purge (2026-08-18) deleted nine of them along with the lanes that patched them,
// so a stale entry here now fails as ENOENT rather than as a contract violation.
const STAGES = ["z-image-turbo", "ltx25-i2v", "qwen-image-edit"];

test("every shipped stage template satisfies its render contract", () => {
  for (const id of STAGES) {
    const r = validateStageContract(id, load(id));
    assert.ok(r, `${id} should map to a stage`);
    assert.equal(r.ok, true, `${id} missing controls: ${JSON.stringify(r.checks.filter((c) => !c.present))}`);
  }
});


test("non-stage template → null", () => {
  assert.equal(validateStageContract("sandbox-template", {}), null);
  assert.equal(stageMapFor("nope"), null);
});

test("detects a missing node and a missing input", () => {
  const wf = load("z-image-turbo");
  delete wf["57:3"]; // remove the KSampler
  let r = validateStageContract("z-image-turbo", wf);
  assert.equal(r.ok, false);
  assert.ok(r.checks.some((c) => c.nodeId === "57:3" && !c.present && /missing/.test(c.reason ?? "")));

  const wf2 = load("z-image-turbo");
  wf2["57:13"] = { ...wf2["57:13"], inputs: { ...wf2["57:13"].inputs } };
  delete wf2["57:13"].inputs.width;
  r = validateStageContract("z-image-turbo", wf2);
  assert.ok(r.checks.some((c) => c.nodeId === "57:13" && c.input === "width" && !c.present));
});
