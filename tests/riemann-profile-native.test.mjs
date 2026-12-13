/**
 * THE NATIVE KERNEL ON THE adaptive-pcm/v1 EXPORT PATH (P16-T05 / H-CMP-3 supported; scripts/riemann/providers/
 * zre-provider.mjs withProfileKernel). The real provider child packs and restores one PCM WAV twice: with a freshly
 * built kernel at the configured path, and with that path absent. Required:
 *  - with the kernel, the receipt summary says "native" with its id and SHA-256 and a non-zero call count;
 *  - without it, the reference runs and the summary says why (not_built);
 *  - the two .zrap files are BYTE-IDENTICAL, and both restore (provider restore with the kernel, and the TypeScript
 *    reference decoder in this process) to the original's exact bytes.
 * Runs where the kernel is qualified (linux/arm64 with gcc: the Spark). Elsewhere the native half is not meaningful,
 * so the test asserts the documented refusal instead of skipping.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { decodeAdaptivePcmProfile } from "../lib/riemann/profiles/adaptive-pcm.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const PROVIDER = path.join(ROOT, "scripts/riemann/providers/zre-provider.mjs");
const work = mkdtempSync(path.join(os.tmpdir(), "zb-riemann-profile-native-"));
test.after(() => rmSync(work, { recursive: true, force: true }));
const sha = (b) => createHash("sha256").update(b).digest("hex");
const QUALIFIED = process.platform === "linux" && process.arch === "arm64";

const kernelPath = path.join(work, "build", "zbr_samples.node");
execFileSync(process.execPath, [path.join(ROOT, "scripts/riemann/build-native.mjs"), "--out", path.join(work, "build")], { stdio: "ignore" });

/** A 16-bit stereo 48 kHz WAV: two detuned tones plus deterministic noise, 2 s. */
function wav() {
  const frames = 96000;
  const data = Buffer.alloc(frames * 4);
  let s = 12345;
  for (let i = 0; i < frames; i++) {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    const n = ((s >>> 16) & 0xff) - 128;
    data.writeInt16LE(Math.round(9000 * Math.sin(i * 0.031) + n), i * 4);
    data.writeInt16LE(Math.round(7000 * Math.sin(i * 0.029 + 1) + n), i * 4 + 2);
  }
  const h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + data.length, 4); h.write("WAVE", 8); h.write("fmt ", 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(2, 22); h.writeUInt32LE(48000, 24);
  h.writeUInt32LE(48000 * 4, 28); h.writeUInt16LE(4, 32); h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

function runProvider(name, operation, input, kernelFile) {
  const dir = path.join(work, name);
  mkdirSync(dir, { mode: 0o700 });
  const inputPath = path.join(dir, "input.bin");
  writeFileSync(inputPath, input, { mode: 0o600 });
  const output = operation === "pack" ? "output.zre" : "restored.bin";
  writeFileSync(path.join(dir, "job.json"), `${JSON.stringify({
    schema: "riemann-provider-job/v1", attemptId: randomUUID(), launchToken: randomUUID(), operation,
    input: { path: inputPath, sha256: sha(input), byteLength: String(input.length) },
    codec: operation === "pack" ? { codec: "zstd", level: 3, chunkRawBytes: "4194304" } : null,
    limits: { maxExpandedBytes: String(64 * 1024 * 1024) }, output, profile: "adaptive-pcm/v1",
  })}\n`, { mode: 0o600 });
  const child = spawnSync(process.execPath, [
    "--experimental-strip-types", "--disable-warning=ExperimentalWarning", "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
    PROVIDER, "--attempt-dir", dir,
  ], { env: { PATH: process.env.PATH ?? "/usr/bin:/bin", ZB_RIEMANN_NATIVE_KERNEL: kernelFile }, encoding: "utf8" });
  const result = JSON.parse(readFileSync(path.join(dir, "result.json"), "utf8"));
  assert.equal(result.status, "succeeded", `${name}: ${child.stderr}`);
  return { result, bytes: readFileSync(path.join(dir, output)) };
}

test("the adaptive-pcm/v1 provider uses an admitted native kernel, says so, and produces the reference's exact bytes", async () => {
  const original = wav();
  const native = runProvider("pack-native", "pack", original, kernelPath);
  const reference = runProvider("pack-reference", "pack", original, path.join(work, "absent.node"));

  assert.deepEqual(reference.result.summary.sampleKernel, { implementation: "reference", reason: QUALIFIED ? "not_built" : "platform_unqualified" });
  if (!QUALIFIED) {
    assert.equal(native.result.summary.sampleKernel.implementation, "reference");
    assert.equal(native.result.summary.sampleKernel.reason, "platform_unqualified");
  } else {
    const k = native.result.summary.sampleKernel;
    assert.equal(k.implementation, "native");
    assert.equal(k.kernelId, "native:zbr_samples/abi1");
    assert.equal(k.sha256, sha(readFileSync(kernelPath)));
    assert.ok(Number(k.calls) > 0, "the kernel actually ran");
    assert.equal(k.declined, "0");
  }
  assert.equal(sha(native.bytes), sha(reference.bytes), "native and reference .zrap files are byte-identical");
  assert.deepEqual(native.result.summary.candidate, reference.result.summary.candidate);

  // Independent decode with the TypeScript reference in this process (no kernel installed here).
  const decoded = await decodeAdaptivePcmProfile(new Uint8Array(native.bytes), { maxStreamBytes: 64 * 1024 * 1024 });
  assert.equal(sha(decoded.restored), sha(original));

  // The provider's own restore with the kernel installed.
  const restored = runProvider("restore-native", "restore", native.bytes, kernelPath);
  assert.equal(sha(restored.bytes), sha(original));
  if (QUALIFIED) assert.equal(restored.result.summary.sampleKernel.implementation, "native");
});
