import assert from "node:assert/strict";
import test from "node:test";

import { decodeZre, encodeZreBytes, validateZstdFrame } from "../lib/riemann/container/index.ts";
import { RiemannContractError } from "../lib/riemann/contracts.ts";
import { baseModels, buildCorpus, join, makeModel, noise, seal, zstdFrame } from "./riemann-zre-corpus.mjs";

const corpus = buildCorpus();

/** A source that yields `bytes` in small pieces and records how much the decoder pulled. */
function meteredSource(bytes, piece = 64) {
  const meter = { pulled: 0 };
  async function* gen() {
    for (let i = 0; i < bytes.length; i += piece) {
      const part = bytes.subarray(i, i + piece);
      meter.pulled += part.length;
      yield part;
    }
  }
  return { source: gen(), meter };
}

test("the rejection corpus covers every 05 §9 mutation family", async () => {
  const names = corpus.map((c) => c.name);
  assert.equal(new Set(names).size, names.length, "names are unique");
  for (const family of ["header-", "manifest-", "chunk-", "zstd-", "terminal-", "domain-", "truncated-", "trailing-", "second-"]) {
    assert.ok(names.some((n) => n.startsWith(family)), family);
  }
  assert.ok(corpus.length >= 100, `corpus has ${corpus.length} entries`);
  // The bases themselves are valid; otherwise every refusal below would be meaningless.
  for (const model of Object.values(baseModels())) await decodeZre([join(model)]);
});

for (const entry of corpus) {
  test(`refuses ${entry.name} as ${entry.code}/${entry.reason}; only whole verified chunks reach the sink`, async () => {
    const received = [];
    await assert.rejects(
      decodeZre([entry.bytes], { sink: (b) => { received.push(Buffer.from(b)); } }),
      (e) => {
        assert.ok(e instanceof RiemannContractError, `not a contract error: ${e}`);
        assert.equal(`${e.code}/${e.details.reason}`, `${entry.code}/${entry.reason}`);
        return true;
      },
    );
    // Every sink write is one complete chunk that matched its own raw digest; never a partial or unverified chunk.
    const total = received.reduce((s, b) => s + b.length, 0);
    assert.ok(total <= entry.source.length);
    if (!/recomputed/.test(entry.name)) {
      const got = Buffer.concat(received);
      assert.ok(entry.source.subarray(0, got.length).equals(got), "sink holds only a verified prefix of the source");
    }
  });
}

test("oversized declarations are refused before reading or allocating what they declare", async () => {
  const base = join(baseModels().raw);
  const m = base.readUInt32LE(20);
  const cases = [
    ["manifest 4 GiB", (b) => b.writeUInt32LE(0xffffffff, 20), 128],
    ["stored 2 GiB", (b) => b.writeUInt32LE(0x80000000, 128 + m + 28), 128 + m + 96],
    ["raw 2 GiB", (b) => b.writeUInt32LE(0x80000000, 128 + m + 24), 128 + m + 96],
    ["chunk count 2^20+1", (b) => b.writeBigUInt64LE(1048577n, 40), 128],
    ["original 2^64-1", (b) => b.writeBigUInt64LE((1n << 64n) - 1n, 32), 128],
  ];
  for (const [label, mutate, limit] of cases) {
    const bytes = Buffer.from(base);
    mutate(bytes);
    const { source, meter } = meteredSource(bytes, 32);
    const before = process.memoryUsage().arrayBuffers;
    const t0 = process.hrtime.bigint();
    await assert.rejects(decodeZre(source), (e) => e.code === "DECODE_LIMIT", label);
    const elapsedMs = Number(process.hrtime.bigint() - t0) / 1e6;
    assert.ok(meter.pulled <= limit + 32, `${label}: pulled ${meter.pulled} bytes, at most ${limit} needed`);
    assert.ok(process.memoryUsage().arrayBuffers - before < 64 * 1024 * 1024, `${label}: no large allocation`);
    assert.ok(elapsedMs < 1000, `${label}: refused immediately (${elapsedMs} ms)`);
  }
});

test("job limits are the lesser of format and admitted bounds, at the exact boundary", async () => {
  const source = noise(1000, 8);
  const { container } = await encodeZreBytes(source, { codec: "raw", chunkTarget: 256 });
  const bytes = Buffer.from(container);
  await decodeZre([bytes], { limits: { maxOriginalBytes: 1000n } });
  await assert.rejects(decodeZre([bytes], { limits: { maxOriginalBytes: 999n } }), (e) => e.code === "DECODE_LIMIT" && e.details.reason === "original_bytes_quota");
  await decodeZre([bytes], { limits: { maxInputBytes: BigInt(bytes.length) } });
  await assert.rejects(decodeZre([bytes], { limits: { maxInputBytes: BigInt(bytes.length - 1) } }), (e) => e.code === "DECODE_LIMIT" && e.details.reason === "input_bytes");
  // A declared framing that alone exceeds the input bound is refused from the header.
  await assert.rejects(decodeZre([bytes], { limits: { maxInputBytes: 200n } }), (e) => e.code === "DECODE_LIMIT" && e.details.reason === "input_bytes");
  // A caller cannot raise the format ceiling.
  const huge = Buffer.from(bytes);
  huge.writeBigUInt64LE((1n << 40n) + 1n, 32);
  await assert.rejects(decodeZre([huge], { limits: { maxOriginalBytes: 1n << 62n } }), (e) => e.code === "DECODE_LIMIT" && e.details.reason === "original_bytes");
});

// Deliberate-mutation proof for the strict-EOF rule: the two inputs differ ONLY by one trailing byte. If the EOF check
// were removed, the second would decode exactly like the first and this test would fail.
test("strict EOF: one trailing byte is the only difference between accepted and refused", async () => {
  const valid = join(baseModels().raw);
  const report = await decodeZre([valid]);
  assert.equal(report.totalBytes, BigInt(valid.length));
  for (const extra of [Buffer.from([0]), Buffer.from(" "), valid.subarray(valid.length - 160), valid]) {
    const mutated = Buffer.concat([valid, extra]);
    assert.ok(mutated.subarray(0, valid.length).equals(valid));
    const received = [];
    await assert.rejects(decodeZre([mutated], { sink: (b) => { received.push(b); } }), (e) => e.code === "INTEGRITY_FAILED" && e.details.reason === "trailing_data");
    // The trailing data is detected after every chunk verified; the caller's quarantine must still not adopt it.
    assert.equal(Buffer.concat(received).length, 10);
  }
});

test("a decompression bomb never produces more than R bytes", async () => {
  // The frame claims (and the chunk declares) 1024 bytes; its compressed block regenerates 4096.
  const entry = corpus.find((c) => c.name === "zstd-compressed-bomb");
  const received = [];
  await assert.rejects(decodeZre([entry.bytes], { sink: (b) => { received.push(b); } }), (e) => e.code === "DECODE_LIMIT");
  assert.equal(received.length, 0);
});

test("zstd frame validator: profile checks on a known-good frame", () => {
  const frame = zstdFrame(Buffer.alloc(4096));
  const info = validateZstdFrame(new Uint8Array(frame), 4096);
  assert.equal(info.frameContentSize, 4096);
  assert.equal(info.singleSegment, true);
  assert.equal(info.windowSize, 4096);
  assert.throws(() => validateZstdFrame(new Uint8Array(frame), 4095), (e) => e.details.reason === "zstd_content_size");
  assert.throws(() => validateZstdFrame(new Uint8Array(0), 1), (e) => e.details.reason === "zstd_truncated");
  // A non-single-segment frame at the 16 MiB window limit is accepted; one step above is refused.
  const big = zstdFrame(Buffer.concat([noise(1 << 20, 6), Buffer.alloc(3 << 20)]));
  const bigInfo = validateZstdFrame(new Uint8Array(big), 4 << 20);
  assert.equal(bigInfo.singleSegment, false);
  assert.ok(bigInfo.windowSize <= 16 * 1024 * 1024);
  const atLimit = Buffer.from(big); atLimit[5] = 14 << 3; // 2^24
  assert.equal(validateZstdFrame(new Uint8Array(atLimit), 4 << 20).windowSize, 16 * 1024 * 1024);
  const over = Buffer.from(big); over[5] = (14 << 3) | 1; // 2^24 + 2^21
  assert.throws(() => validateZstdFrame(new Uint8Array(over), 4 << 20), (e) => e.code === "DECODE_LIMIT" && e.details.reason === "zstd_window");
});

test("a resealed RAW container whose chunk is swapped with another file's chunk fails on identity, not luck", async () => {
  const a = makeModel({ source: Buffer.from("AAAABBBBCC"), chunkTarget: 4 });
  const b = makeModel({ source: Buffer.from("AAAAXXXXCC"), chunkTarget: 4 });
  a.chunks[1] = b.chunks[1];
  seal(a);
  await assert.rejects(decodeZre([join(a)]), (e) => e.code === "INTEGRITY_FAILED" && e.details.reason === "decoded_sha256");
});
