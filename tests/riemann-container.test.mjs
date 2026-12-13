import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createReadStream, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import test from "node:test";

import {
  CHUNK_CODEC_RAW,
  CHUNK_CODEC_ZSTD,
  decodeZre,
  encodeManifest,
  encodeZre,
  encodeZreBytes,
  inspectZre,
  parseChunkHeader,
} from "../lib/riemann/container/index.ts";
import { RiemannContractError } from "../lib/riemann/contracts.ts";
import { noise } from "./riemann-zre-corpus.mjs";

const FIXTURES = new URL("./fixtures/riemann/zre-v1/", import.meta.url);
const hex = (b) => Buffer.from(b).toString("hex");
const sha = (b) => createHash("sha256").update(b).digest("hex");

async function decodeAll(container, options = {}) {
  const parts = [];
  const report = await decodeZre([container], { ...options, sink: (b) => { parts.push(Buffer.from(b)); } });
  return { report, bytes: Buffer.concat(parts), parts };
}

/** Walks a container's chunk records (test-side, from the format's fixed offsets). */
function chunkCodecs(container) {
  const m = container.readUInt32LE(20);
  const k = Number(container.readBigUInt64LE(40));
  let pos = 128 + m;
  const codecs = [];
  for (let i = 0; i < k; i++) {
    const h = parseChunkHeader(container.subarray(pos, pos + 96));
    codecs.push(h.codec);
    pos += 96 + h.storedBytes;
  }
  return codecs;
}

const cases = [
  ["empty", Buffer.alloc(0), 4, "raw"],
  ["one byte", Buffer.from([0x7f]), 4, "raw"],
  ["exactly C", Buffer.from([1, 2, 3, 4]), 4, "raw"],
  ["C+1", Buffer.from([1, 2, 3, 4, 5]), 4, "raw"],
  ["multichunk raw", noise(10_500, 7), 1000, "raw"],
  ["multichunk zstd", Buffer.concat([Buffer.alloc(3000), noise(3000, 3), Buffer.alloc(2500, 0x61)]), 1000, "zstd"],
  ["empty zstd", Buffer.alloc(0), 4096, "zstd"],
  ["one byte zstd", Buffer.from([0]), 4096, "zstd"],
];

for (const [name, source, chunkTarget, codec] of cases) {
  test(`round trip is byte-exact: ${name} (${codec}, C=${chunkTarget})`, async () => {
    const { container, summary } = await encodeZreBytes(source, { codec, chunkTarget });
    const k = source.length === 0 ? 0 : Math.ceil(source.length / chunkTarget);
    assert.equal(summary.chunkCount, BigInt(k));
    assert.equal(summary.totalBytes, BigInt(container.length));
    const { report, bytes, parts } = await decodeAll(Buffer.from(container));
    assert.ok(bytes.equals(source));
    assert.equal(report.originalSha256, sha(source));
    assert.equal(report.chunkCount, BigInt(k));
    assert.equal(report.totalBytes, BigInt(container.length));
    assert.equal(parts.length, k);
    parts.forEach((p, i) => assert.equal(p.length, i < k - 1 ? chunkTarget : source.length - i * chunkTarget));
  });
}

test("incompressible data falls back to RAW per chunk and stays byte-exact", async () => {
  const source = noise(20_000, 11);
  const { container, summary } = await encodeZreBytes(source, { codec: "zstd", chunkTarget: 4096 });
  assert.equal(summary.zstdChunks, 0);
  assert.equal(summary.rawFallbackChunks, 5);
  assert.deepEqual(chunkCodecs(Buffer.from(container)), [0, 0, 0, 0, 0]);
  // Framing grows by exactly the fixed overhead: no hidden expansion of the payload.
  assert.equal(container.length, 288 + summary.manifestBytes + 96 * 5 + source.length);
  assert.ok((await decodeAll(Buffer.from(container))).bytes.equals(source));
});

test("4096 zero bytes compress to a strictly shorter ZSTD record", async () => {
  const source = Buffer.alloc(4096);
  const { container, summary } = await encodeZreBytes(source, { codec: "zstd" });
  assert.equal(summary.zstdChunks, 1);
  assert.ok(summary.storedPayloadBytes < 4096n);
  assert.deepEqual(chunkCodecs(Buffer.from(container)), [CHUNK_CODEC_ZSTD]);
  const { bytes, report } = await decodeAll(Buffer.from(container));
  assert.ok(bytes.equals(source));
  assert.equal(report.zstdChunks, 1);
});

test("mixed chunks: compressible, incompressible and compressible again", async () => {
  const source = Buffer.concat([Buffer.alloc(4096), noise(4096, 5), Buffer.alloc(100)]);
  const { container, summary } = await encodeZreBytes(source, { codec: "zstd", chunkTarget: 4096, level: 9 });
  assert.deepEqual(chunkCodecs(Buffer.from(container)), [CHUNK_CODEC_ZSTD, CHUNK_CODEC_RAW, CHUNK_CODEC_ZSTD]);
  assert.equal(summary.zstdChunks, 2);
  assert.equal(summary.rawFallbackChunks, 1);
  const { bytes, report } = await decodeAll(Buffer.from(container));
  assert.ok(bytes.equals(source));
  assert.equal(report.zstdChunks, 2);
  assert.equal(report.rawChunks, 1);
});

test("opaque payload bytes are never normalized: NaN payloads, signed zero, CRLF and BOM survive", async () => {
  const f = Buffer.alloc(32);
  f.writeDoubleLE(-0, 0);
  f.writeUInt32LE(0x7ff80001, 12); // NaN with a payload bit (high word), low word 0
  f.writeDoubleLE(Number.MIN_VALUE, 16);
  const source = Buffer.concat([f, Buffer.from("﻿café café\r\n", "utf8")]);
  for (const codec of ["raw", "zstd"]) {
    const { container } = await encodeZreBytes(source, { codec, chunkTarget: 7 });
    assert.ok((await decodeAll(Buffer.from(container))).bytes.equals(source), codec);
  }
});

test("streaming: odd piece sizes give the same container and decode from a Node stream", async () => {
  const source = Buffer.concat([noise(5000, 9), Buffer.alloc(7000)]);
  const { container: whole } = await encodeZreBytes(source, { codec: "zstd", chunkTarget: 1024 });
  for (const step of [1, 7, 1023, 1025, 4096]) {
    const pieces = [];
    for (let i = 0; i < source.length; i += step) pieces.push(source.subarray(i, i + step));
    const written = [];
    await encodeZre(Readable.from(pieces), { codec: "zstd", chunkTarget: 1024, originalBytes: BigInt(source.length), originalSha256: sha(source) },
      (b) => { written.push(Buffer.from(b)); });
    assert.ok(Buffer.concat(written).equals(Buffer.from(whole)), `encode step ${step}`);
    const decodePieces = [];
    for (let i = 0; i < whole.length; i += step) decodePieces.push(Buffer.from(whole.subarray(i, i + step)));
    const out = [];
    await decodeZre(Readable.from(decodePieces), { sink: (b) => { out.push(Buffer.from(b)); } });
    assert.ok(Buffer.concat(out).equals(source), `decode step ${step}`);
  }
  const dir = mkdtempSync(path.join(os.tmpdir(), "zre-stream-"));
  try {
    const file = path.join(dir, "x.zre");
    writeFileSync(file, whole);
    const out = [];
    const report = await decodeZre(createReadStream(file, { highWaterMark: 333 }), { sink: (b) => { out.push(Buffer.from(b)); } });
    assert.ok(Buffer.concat(out).equals(source));
    assert.equal(report.totalBytes, BigInt(whole.length));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- golden vectors (generated by scripts/riemann/reference/zre_reference.py; see each .json "generator")

const goldens = readdirSync(FIXTURES).filter((f) => f.endsWith(".zre")).map((f) => f.slice(0, -4)).sort();

test("all four 05 §9 golden recipes are present", () => {
  assert.deepEqual(goldens, ["boundary-raw", "empty-raw", "three-byte-raw", "zeros-4096-zstd"]);
});

for (const name of goldens) {
  test(`golden vector decodes exactly: ${name}`, async () => {
    const container = readFileSync(new URL(`${name}.zre`, FIXTURES));
    const expected = JSON.parse(readFileSync(new URL(`${name}.json`, FIXTURES), "utf8"));
    assert.equal(container.length, expected.total_bytes);
    assert.equal(sha(container), expected.file_sha256);
    assert.equal(hex(container.subarray(0, 128)), expected.header_hex);
    assert.equal(hex(container.subarray(container.length - 160)), expected.terminal_hex);
    const { report, bytes } = await decodeAll(container);
    assert.equal(bytes.toString("hex"), expected.source_hex);
    assert.equal(report.originalSha256, expected.source_sha256);
    assert.equal(report.manifestBytes, expected.manifest_bytes);
    assert.equal(report.manifestText, expected.manifest_text);
    assert.equal(report.chunkCount, BigInt(expected.chunk_count));
    assert.equal(report.chunkTarget, expected.chunk_target);
    assert.equal(report.q0, expected.q0);
    assert.equal(report.chainSha256, expected.chain.length ? expected.chain.at(-1) : expected.q0);
    assert.equal(report.terminalSha256, expected.terminal_sha256);
    assert.equal(report.storedPayloadBytes, BigInt(expected.stored_payload_bytes));
    assert.equal(report.totalBytes, BigInt(expected.total_bytes));
    assert.equal(report.manifest.encoding.codec, expected.codec);
    // 05 §9 arithmetic, stated independently of the generator.
    const m = expected.manifest_bytes;
    if (name === "empty-raw") { assert.equal(expected.total_bytes, 288 + m); assert.equal(expected.bytes_before_terminal, 128 + m); }
    if (name === "three-byte-raw") { assert.equal(expected.total_bytes, 387 + m); assert.equal(expected.bytes_before_terminal, 227 + m); }
    if (name === "boundary-raw") {
      assert.deepEqual(expected.chunks.map((c) => [c.raw_offset, c.raw_bytes]), [[0, 4], [4, 1]]);
    }
  });

  test(`node encoder reproduces golden vector: ${name}`, async () => {
    const container = readFileSync(new URL(`${name}.zre`, FIXTURES));
    const expected = JSON.parse(readFileSync(new URL(`${name}.json`, FIXTURES), "utf8"));
    const source = Buffer.from(expected.source_hex, "hex");
    const { container: ours } = await encodeZreBytes(source, {
      codec: expected.codec, chunkTarget: expected.chunk_target, level: 3, encoderName: expected.encoder_name, encoderVersion: expected.encoder_version,
    });
    const mine = Buffer.from(ours);
    if (expected.codec === "raw") {
      assert.ok(mine.equals(container), "RAW vectors are byte-for-byte reproducible");
    } else {
      // Zstd bytes may legitimately differ between encoder versions; the header and manifest may not, and the
      // result must decode to the same source.
      assert.equal(hex(mine.subarray(0, 128 + expected.manifest_bytes)), hex(container.subarray(0, 128 + expected.manifest_bytes)));
      assert.ok((await decodeAll(mine)).bytes.equals(source));
    }
  });
}

// ---- encoder contract

test("encoder refuses a source that changed after preflight, before writing a terminal", async () => {
  const source = Buffer.from("hello, world");
  const preflight = { originalBytes: BigInt(source.length), originalSha256: sha(source) };
  const attempts = [
    ["longer", Buffer.from("hello, world!"), "source_longer"],
    ["shorter", Buffer.from("hello, worl"), "source_shorter"],
    ["same length, other bytes", Buffer.from("HELLO, world"), "source_digest"],
  ];
  for (const [label, actual, reason] of attempts) {
    const written = [];
    await assert.rejects(
      encodeZre([actual], { codec: "raw", chunkTarget: 4, ...preflight }, (b) => { written.push(Buffer.from(b)); }),
      (e) => e instanceof RiemannContractError && e.code === "SOURCE_CHANGED" && e.details.reason === reason,
      label,
    );
    assert.ok(!written.some((b) => b.length === 160 && b.subarray(0, 6).toString("latin1") === "ZREEND"), `${label}: no terminal`);
  }
});

test("encoder validates its own parameters", async () => {
  const src = Buffer.from([1]);
  for (const bad of [{ codec: "lz4" }, { codec: "raw", chunkTarget: 0 }, { codec: "raw", chunkTarget: 16 * 1024 * 1024 + 1 }, { codec: "zstd", level: 0 }, { codec: "zstd", level: 20 }, { codec: "zstd", level: 2.5 }]) {
    await assert.rejects(encodeZreBytes(src, bad), RiemannContractError, JSON.stringify(bad));
  }
  await assert.rejects(encodeZreBytes(src, { codec: "raw", filenameAdvisory: "../x" }), RiemannContractError);
  await assert.rejects(encodeZreBytes(src, { codec: "raw", encoderName: "has space" }), RiemannContractError);
});

test("manifest serializer emits the exact canonical v1 manifest and refuses unsafe advisory names", () => {
  const bytes = encodeManifest({ codec: "zstd", originalBytes: 3n, originalSha256Hex: "a".repeat(64), encoderName: "fixture", encoderVersion: "1", filenameAdvisory: "café \"x\".zip" });
  assert.equal(Buffer.from(bytes).toString("utf8"),
    '{"encoder":{"name":"fixture","version":"1"},"encoding":{"codec":"zstd","dictionary":"none","preservation_scope":"whole_file","transform":"none"},'
    + '"filename_advisory":"café \\"x\\".zip","original":{"byte_length":3,"sha256":"' + "a".repeat(64) + '"},"schema":"zre.manifest.v1"}');
  for (const name of ["", ".", "..", "a/b", "a\\b", "a\u0000", "a\u001f", "a\u007f", "x".repeat(256), "\ud800"]) {
    assert.throws(() => encodeManifest({ codec: "raw", originalBytes: 0n, originalSha256Hex: "a".repeat(64), encoderName: "f", encoderVersion: "1", filenameAdvisory: name }),
      RiemannContractError, JSON.stringify(name));
  }
});

test("filename_advisory round-trips as display data only", async () => {
  const { container } = await encodeZreBytes(Buffer.from("x"), { codec: "raw", filenameAdvisory: "report été.tar" });
  const report = await inspectZre([Buffer.from(container)]);
  assert.equal(report.manifest.filename_advisory, "report été.tar");
});

test("inspect reads header and manifest only (succeeds on a container cut after its manifest)", async () => {
  const source = noise(9000, 2);
  const { container } = await encodeZreBytes(source, { codec: "raw", chunkTarget: 4096 });
  const m = Buffer.from(container).readUInt32LE(20);
  const cut = Buffer.from(container).subarray(0, 128 + m);
  const report = await inspectZre([cut]);
  assert.equal(report.originalBytes, 9000n);
  assert.equal(report.chunkCount, 3n);
  await assert.rejects(decodeZre([cut]), (e) => e.code === "INTEGRITY_FAILED" && e.details.reason === "truncated");
});

test("cancellation stops decoding between chunks with CANCELLED", async () => {
  const source = noise(10_000, 4);
  const { container } = await encodeZreBytes(source, { codec: "raw", chunkTarget: 1000 });
  const controller = new AbortController();
  let chunks = 0;
  await assert.rejects(
    decodeZre([Buffer.from(container)], { signal: controller.signal, sink: () => { if (++chunks === 3) controller.abort(); } }),
    (e) => e instanceof RiemannContractError && e.code === "CANCELLED",
  );
  assert.equal(chunks, 3);
});
