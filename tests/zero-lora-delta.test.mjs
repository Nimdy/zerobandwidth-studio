/**
 * THE ZERO-DELTA COPY T0c RENDERS (2026-09-28, #181 Phase 3):
 * scripts/spark/zero-lora-delta.py, run on a real-shaped LoRA.
 *
 * The copy keeps every tensor's name, dtype, shape and byte range, zeroes
 * every up tensor (so up @ down is zero, a step-0 delta) and nothing else,
 * records what it did and the source's SHA-256 in its metadata, still maps
 * every key under ComfyUI's mapping, and refuses to overwrite anything.
 *
 * Break-tested 2026-09-28, each restored: zeroing the down tensors instead
 * fails the byte comparison; dropping the refusal to overwrite fails the
 * last assertion.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { realShapedLoraTensors, tensorsOf, writeSafetensors } from "./adapter-fixtures.mjs";

const { adapterKeyMapCheck } = await import("@/lib/adapters/lora-keymap");
const { parseSafetensorsHeaderJson } = await import("@/lib/adapters/safetensors-header");

const ROOT = path.dirname(process.env.COMFY_MODELS_DIR);
const python = process.env.PYTHON?.trim() || "python3";

function header(bytes) {
  const length = Number(Buffer.from(bytes).readBigUInt64LE(0));
  return {
    parsed: parseSafetensorsHeaderJson(Buffer.from(bytes).subarray(8, 8 + length).toString("utf8"), { headerLength: length, fileByteLength: bytes.length, checkData: true }),
    dataStart: 8 + length,
  };
}

test("the copy zeroes every up tensor and nothing else, keeps every key, and says where it came from", () => {
  const source = path.join(ROOT, "zero-delta", "source.safetensors");
  const dest = path.join(ROOT, "zero-delta", "out", "zero.safetensors");
  const written = writeSafetensors(source, realShapedLoraTensors({ blocks: [0], rank: 2 }), { metadata: { ss_output_name: "source" }, seed: 31 });
  const run = spawnSync(python, ["scripts/spark/zero-lora-delta.py", source, dest], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  const report = JSON.parse(run.stdout);
  const out = fs.readFileSync(dest);
  assert.equal(report.sha256, createHash("sha256").update(out).digest("hex"));
  assert.equal(report.source_sha256, written.sha256);
  assert.equal(report.zeroed, 10, "block 0's ten modules, one up tensor each");

  const before = header(written.bytes);
  const after = header(out);
  assert.deepEqual([...after.parsed.tensors.keys()].sort(), [...before.parsed.tensors.keys()].sort());
  for (const [name, tensor] of before.parsed.tensors) {
    const copy = after.parsed.tensors.get(name);
    assert.deepEqual([copy.dtype, copy.shape, copy.dataOffsets], [tensor.dtype, tensor.shape, tensor.dataOffsets], name);
    const [begin, end] = tensor.dataOffsets;
    const original = written.bytes.subarray(before.dataStart + begin, before.dataStart + end);
    const zeroed = out.subarray(after.dataStart + begin, after.dataStart + end);
    if (name.endsWith(".lora_B.weight")) {
      assert.ok(zeroed.every((byte) => byte === 0), `${name} is zero`);
      assert.ok(original.some((byte) => byte !== 0), `${name} was not zero before`);
    } else {
      assert.ok(Buffer.from(zeroed).equals(Buffer.from(original)), `${name} is untouched`);
    }
  }
  assert.equal(after.parsed.metadata.ss_output_name, "source", "the maker's metadata is kept");
  assert.equal(JSON.parse(after.parsed.metadata.cockpit_zero_delta).source_sha256, written.sha256);

  const keyMap = adapterKeyMapCheck(new Map([...after.parsed.tensors].map(([name, tensor]) => [name, { dtype: tensor.dtype, shape: tensor.shape }])), tensorsOf("base-distilled-int8"));
  assert.equal(keyMap.refusal, null, "every key still loads");

  const again = spawnSync(python, ["scripts/spark/zero-lora-delta.py", source, dest], { encoding: "utf8" });
  assert.notEqual(again.status, 0);
  assert.match(again.stderr, /exists; nothing is overwritten/);
  assert.ok(fs.readFileSync(dest).equals(out));
});
