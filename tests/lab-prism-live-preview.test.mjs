import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { readLabPrismLiveTap } from "@/lib/lab/lab-prism-taps-server";
import { readLabPrismPreview } from "@/lib/lab/lab-prism-preview-server";
import { LTX25_LAB_PRISM_PACKAGES } from "@/lib/comfy/ltx25-lab-prism-packages";
import { labPrismPreviewNotice } from "@/lib/lab/lab-prism-preview";

const pack = "a".repeat(64);
function tensor(step = 1, key = "x0/video", value = 0) {
  const raw = Buffer.alloc(128 * 3 * 2 * 2 * 4);
  for (let i = 0; i < raw.length; i += 4) raw.writeFloatLE(value, i);
  const header = Buffer.from(JSON.stringify({ __metadata__: { schema: "cockpit-taps/v1", pack, label: "stage1", stream: "tap", step: String(step) }, [key]: { dtype: "F32", shape: [1,128,3,2,2], data_offsets: [0,raw.length] } }));
  const size = Buffer.alloc(8); size.writeBigUInt64LE(BigInt(header.length));
  return Buffer.concat([size, header, raw]);
}
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
async function folder(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-live-test-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const runId = randomUUID(), dir = path.join(root, "cockpit-taps", runId, "stage1", "tap");
  await fs.mkdir(dir, { recursive: true });
  const bytes = tensor();
  const index = { schema: "cockpit-taps/v1", pack, label: "stage1", stream: "tap", kind: "tap", promptId: runId, samplerNode: "1023", files: [{ name: "step-001", path: `${runId}/stage1/tap/step-001.safetensors`, step: 1, bytes: bytes.length, sha256: sha(bytes) }] };
  const save = () => fs.writeFile(path.join(dir, "index.json"), JSON.stringify(index));
  await fs.writeFile(path.join(dir, "step-001.safetensors"), bytes); await save();
  return { root, runId, dir, bytes, index, save };
}
function deps(runId, bytes = tensor()) {
  let reads = 0;
  const run = { runId, packageId: "ltx25-lab-prism-i2v-two-stage", status: "running", output: null };
  const graph = { "1023": { class_type: "SamplerCustomAdvanced", inputs: { guider: ["1201",0] } }, "1201": { class_type: "CockpitLatentTap", inputs: { label: "stage1", guider: ["1022",0] } }, "1022": { class_type: "CockpitObservingGuider", inputs: { label: "stage1", cfg: 1, real_pass: "alone" } } };
  const supported = LTX25_LAB_PRISM_PACKAGES.find(entry => entry.packageId === run.packageId);
  const receipt = { status: "available", run: { id: runId, promptId: runId }, links: { "workflow-package": { latestEvent: { payload: { packageId: run.packageId, revisionId: `${run.packageId}@sha256:${supported.sourceSha256}`, rawSourceSha256: supported.sourceSha256, sourceGraphSha256: supported.sourceGraphSha256 } } } }, history: [{ eventKey: "submitted-graph:accepted", link: "submitted-graph", state: "present", payload: { promptId: runId, graph } }] };
  return { run, receipt, graph, readCount: () => reads, readRun: () => run, readReceipt: () => receipt, readTap: async (_run, _prompt, step) => { reads++; return step === 1 ? { bytes, sha256: sha(bytes), packSha256: pack, indexSha256: "b".repeat(64) } : null; } };
}

test("live file owner hashes a bounded callback, distinguishes a missing step, rejects foreign prompts and tampering", async t => {
  const f = await folder(t);
  const got = await readLabPrismLiveTap(f.runId, f.runId, 1, f.root);
  assert.equal(got.sha256, sha(f.bytes)); assert.deepEqual(got.bytes, f.bytes);
  assert.equal(await readLabPrismLiveTap(f.runId, f.runId, 2, f.root), null);
  f.index.promptId = randomUUID(); await f.save();
  await assert.rejects(readLabPrismLiveTap(f.runId, f.runId, 1, f.root), /index does not identify/);
  f.index.promptId = f.runId; await f.save();
  await fs.writeFile(path.join(f.dir, "step-001.safetensors"), tensor(1, "x0/video", 1));
  await assert.rejects(readLabPrismLiveTap(f.runId, f.runId, 1, f.root), /do not match/);
});

test("live file owner refuses symlinks, oversized sparse tensors and mismatched callback metadata", async t => {
  const f = await folder(t), file = path.join(f.dir, "step-001.safetensors");
  await fs.rename(file, path.join(f.root, "outside")); await fs.symlink(path.join(f.root, "outside"), file);
  await assert.rejects(readLabPrismLiveTap(f.runId, f.runId, 1, f.root), /leaves|ELOOP/);
  await fs.unlink(file); await fs.writeFile(file, f.bytes); await fs.truncate(file, 64 * 1024 * 1024 + 1);
  await assert.rejects(readLabPrismLiveTap(f.runId, f.runId, 1, f.root), /bounded/);
  const wrong = tensor(2); await fs.writeFile(file, wrong); f.index.files[0].bytes = wrong.length; f.index.files[0].sha256 = sha(wrong); await f.save();
  await assert.rejects(readLabPrismLiveTap(f.runId, f.runId, 1, f.root), /metadata disagrees/);
});

test("read composition requires active exact accepted Prism graph before reading any tensor", async () => {
  for (const change of [d => d.run.status = "succeeded", d => d.run.output = {}, d => d.run.packageId = "ltx25-lab-i2v-two-stage", d => d.receipt.run.promptId = "other", d => d.receipt.history[0].payload.promptId = "other", d => d.graph["1201"].inputs.label = "stage2", d => d.graph["1023"].inputs.guider = ["1022",0], d => d.receipt.status = "unavailable", d => d.receipt.links["workflow-package"].latestEvent.payload.revisionId += "-other", d => d.graph["1201"].inputs.guider = ["other",0], d => d.graph["1022"].inputs.real_pass = "batched"]) {
    const d = deps(randomUUID()); change(d); const got = await readLabPrismPreview(d.run.runId, d);
    assert.equal(got.status, "unavailable"); assert.equal(d.readCount(), 0);
  }
});

test("CPU preview depicts callback x0 with exact cell identity; pred/final and nonfinite values remain unavailable", async () => {
  const d = deps(randomUUID()), got = await readLabPrismPreview(d.run.runId, d);
  assert.equal(got.status, "available"); assert.equal(got.source, "live-unsealed-callback-x0");
  assert.equal(got.images[0].step, 2); assert.equal(got.images[0].callbackIndex, 1);
  assert.deepEqual(got.images[0].latentFrames, [0,1,2]); assert.match(got.images[0].png, /^data:image\/png;base64,/);
  for (const bytes of [tensor(1, "pred/video"), tensor(1, "samples/video"), tensor(1, "x0/video", NaN)]) {
    const bad = deps(randomUUID(), bytes); const result = await readLabPrismPreview(bad.run.runId, bad);
    assert.equal(result.status, "unavailable"); assert.deepEqual(result.images, []);
  }
});

test("preview notices require exact prompt and stage-1 sampler, never unrelated progress", () => {
  const message = { type: "progress", data: { prompt_id: "own", node: "1023", value: 2 } };
  assert.equal(labPrismPreviewNotice(message, "own"), true);
  for (const next of [{...message, type: "executing"}, {...message, data: {...message.data, prompt_id: "other"}}, {...message, data: {...message.data, node: "1111"}}, {...message, data: {...message.data, value: 1}}]) assert.equal(labPrismPreviewNotice(next, "own"), false);
});
