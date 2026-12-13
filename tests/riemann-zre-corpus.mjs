/**
 * ZRE v1 rejection corpus generator (docs/riemann/05-container-format-v1.md §9), shared by
 * tests/riemann-container-hostile.test.mjs, tests/riemann-offline-cli.test.mjs and tests/riemann-cross-language.test.mjs.
 *
 * Deliberately independent of lib/riemann/: containers are assembled here from raw little-endian fields with
 * node:crypto and node:zlib only, so a framing bug in the code under test cannot also be in its fixtures. Each entry
 * names exactly one defect and the refusal class and reason both decoders (TypeScript and the Python reference) must
 * report. "Resealed" mutations recompute every digest that covers the change (manifest digest, rolling commitment,
 * terminal digest) so the decoder has to refuse the SEMANTIC defect, not stop at a checksum.
 */
import { createHash } from "node:crypto";
import * as zlib from "node:zlib";

export const sha = (...parts) => {
  const h = createHash("sha256");
  for (const p of parts) h.update(p);
  return h.digest();
};

export const D0 = Buffer.from("ZREv1-chain-start\0", "latin1");
export const D1 = Buffer.from("ZREv1-chain-step\0", "latin1");
export const DT = Buffer.from("ZREv1-terminal\0", "latin1");

/** Deterministic pseudo-random bytes (xorshift32) — incompressible enough, reproducible across runs. */
export function noise(length, seed = 0x9e3779b9) {
  const out = Buffer.alloc(length);
  let x = seed >>> 0 || 1;
  for (let i = 0; i < length; i++) {
    x ^= x << 13; x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5; x >>>= 0;
    out[i] = x & 0xff;
  }
  return out;
}

export function zstdFrame(raw, level = 3) {
  const c = zlib.constants;
  return zlib.zstdCompressSync(raw, {
    params: { [c.ZSTD_c_compressionLevel]: level, [c.ZSTD_c_checksumFlag]: 1, [c.ZSTD_c_contentSizeFlag]: 1, [c.ZSTD_c_dictIDFlag]: 0 },
  });
}

export function manifestText({ codec, n, shaHex, name = "fixture", version = "1", filename }) {
  const advisory = filename === undefined ? "" : `"filename_advisory":${JSON.stringify(filename)},`;
  return `{"encoder":{"name":"${name}","version":"${version}"},"encoding":{"codec":"${codec}","dictionary":"none",`
    + `"preservation_scope":"whole_file","transform":"none"},${advisory}"original":{"byte_length":${n},"sha256":"${shaHex}"},`
    + `"schema":"zre.manifest.v1"}`;
}

function chunkHeader({ codec, index, offset, raw, stored }) {
  const h = Buffer.alloc(96);
  h.write("ZRCK", 0, "latin1");
  h.writeUInt16LE(96, 4);
  h[6] = codec;
  h[7] = 0;
  h.writeBigUInt64LE(BigInt(index), 8);
  h.writeBigUInt64LE(BigInt(offset), 16);
  h.writeUInt32LE(raw.length, 24);
  h.writeUInt32LE(stored.length, 28);
  sha(raw).copy(h, 32);
  sha(stored).copy(h, 64);
  return h;
}

/**
 * Builds a structured, VALID container model. `codec` is the manifest codec; with "zstd" each chunk is compressed and
 * stored raw when the frame is not strictly shorter (or per `force`: an array of "raw"/"zstd" per chunk).
 */
export function makeModel({ source, chunkTarget, codec = "raw", filename, force }) {
  const n = source.length;
  const k = n === 0 ? 0 : Math.ceil(n / chunkTarget);
  const fileSha = sha(source);
  const manifest = Buffer.from(manifestText({ codec, n, shaHex: fileSha.toString("hex"), filename }), "utf8");
  const header = Buffer.alloc(128);
  Buffer.from([0x5a, 0x52, 0x45, 0x00, 0x0d, 0x0a, 0x1a, 0x0a]).copy(header, 0);
  header.writeUInt16LE(1, 8);
  header.writeUInt16LE(0, 10);
  header.writeUInt32LE(0, 12);
  header.writeUInt32LE(128, 16);
  header.writeUInt32LE(manifest.length, 20);
  header.writeUInt32LE(chunkTarget, 24);
  header.writeBigUInt64LE(BigInt(n), 32);
  header.writeBigUInt64LE(BigInt(k), 40);
  fileSha.copy(header, 48);
  const chunks = [];
  for (let i = 0; i < k; i++) {
    const raw = source.subarray(i * chunkTarget, Math.min(n, (i + 1) * chunkTarget));
    let stored = raw;
    let chunkCodec = 0;
    const want = force ? force[i] : codec;
    if (want === "zstd") {
      const frame = zstdFrame(raw);
      if (frame.length < raw.length || force) { stored = frame; chunkCodec = 1; }
    }
    chunks.push({ header: chunkHeader({ codec: chunkCodec, index: i, offset: i * chunkTarget, raw, stored }), payload: Buffer.from(stored) });
  }
  const terminal = Buffer.alloc(160);
  Buffer.from([0x5a, 0x52, 0x45, 0x45, 0x4e, 0x44, 0x00, 0x0a]).copy(terminal, 0);
  terminal.writeUInt32LE(160, 8);
  terminal.writeBigUInt64LE(BigInt(k), 16);
  terminal.writeBigUInt64LE(BigInt(n), 24);
  fileSha.copy(terminal, 48);
  const model = { header, manifest, chunks, terminal, trailing: Buffer.alloc(0), source: Buffer.from(source) };
  return seal(model);
}

/**
 * Recomputes what covers the structure: header M and manifest digest, terminal stored/before totals, the rolling
 * commitment and the terminal digest. Field values that are not digests or totals stay as the mutation set them.
 */
export function seal(model, { domains = { d0: D0, d1: D1, dt: DT }, totals = true, manifestDigest = true } = {}) {
  if (manifestDigest) {
    model.header.writeUInt32LE(model.manifest.length, 20);
    sha(model.manifest).copy(model.header, 80);
  }
  let q = sha(domains.d0, model.header, model.manifest);
  let stored = 0n;
  for (const c of model.chunks) {
    q = sha(domains.d1, q, c.header, c.payload);
    stored += BigInt(c.payload.length);
  }
  if (totals) {
    model.terminal.writeBigUInt64LE(stored, 32);
    model.terminal.writeBigUInt64LE(128n + BigInt(model.manifest.length) + 96n * BigInt(model.chunks.length) + stored, 40);
  }
  q.copy(model.terminal, 80);
  sealTerminal(model, domains.dt);
  return model;
}

export function sealTerminal(model, dt = DT) {
  sha(dt, model.terminal.subarray(0, 128)).copy(model.terminal, 128);
  return model;
}

export function join(model) {
  return Buffer.concat([model.header, model.manifest, ...model.chunks.flatMap((c) => [c.header, c.payload]), model.terminal, model.trailing]);
}

/** Replaces chunk i's payload and recomputes its stored (and, when `raw` is given, raw) digest and sizes. */
export function setPayload(model, i, payload, { raw, codec } = {}) {
  const c = model.chunks[i];
  c.payload = Buffer.from(payload);
  c.header.writeUInt32LE(c.payload.length, 28);
  sha(c.payload).copy(c.header, 64);
  if (raw) { c.header.writeUInt32LE(raw.length, 24); sha(raw).copy(c.header, 32); }
  if (codec !== undefined) c.header[6] = codec;
}

const clone = (m) => ({
  header: Buffer.from(m.header), manifest: Buffer.from(m.manifest), terminal: Buffer.from(m.terminal),
  trailing: Buffer.from(m.trailing), source: m.source,
  chunks: m.chunks.map((c) => ({ header: Buffer.from(c.header), payload: Buffer.from(c.payload) })),
});

function withManifest(m, text) {
  m.manifest = Buffer.isBuffer(text) ? text : Buffer.from(text, "utf8");
}

/** The base models every mutation starts from. */
export function baseModels() {
  const rawSource = Buffer.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  const mixedSource = Buffer.concat([Buffer.alloc(4096), noise(4096), Buffer.alloc(100)]);
  return {
    // RAW, C=4: chunks of 4, 4, 2 bytes.
    raw: makeModel({ source: rawSource, chunkTarget: 4, codec: "raw" }),
    // ZSTD manifest, C=4096: chunk 0 zstd (zeros), chunk 1 raw fallback (noise), chunk 2 zstd (100 zeros).
    zstd: makeModel({ source: mixedSource, chunkTarget: 4096, codec: "zstd" }),
  };
}

/** A frame whose header honestly says 1024 bytes but whose compressed block regenerates 4096 (bomb). */
function lyingFrame() {
  const frame = Buffer.from(zstdFrame(Buffer.alloc(4096)));
  // 4096 zeros at level 3: FHD 0x64 (single segment, 2-byte FCS, checksum). Rewrite FCS to 1024 (stored as value-256).
  if (frame[4] !== 0x64) throw new Error(`unexpected zstd frame header ${frame[4].toString(16)}`);
  frame.writeUInt16LE(1024 - 256, 5);
  return frame;
}

function rleBombFrame(fcs) {
  // magic, FHD 0x64 (single segment, FCS 2 bytes, checksum), FCS, two RLE blocks of `fcs` bytes each, checksum.
  const parts = [Buffer.from([0x28, 0xb5, 0x2f, 0xfd, 0x64])];
  const f = Buffer.alloc(2); f.writeUInt16LE(fcs - 256, 0); parts.push(f);
  const block = (last) => { const b = Buffer.alloc(4); b.writeUIntLE((fcs << 3) | (1 << 1) | (last ? 1 : 0), 0, 3); b[3] = 0x41; return b; };
  parts.push(block(false), block(true), Buffer.from([1, 2, 3, 4]));
  return Buffer.concat(parts);
}

/**
 * @returns {{name: string, bytes: Buffer, code: string, reason: string, source: Buffer}[]}
 */
export function buildCorpus() {
  const base = baseModels();
  const out = [];
  const add = (name, code, reason, from, mutate, { reseal = true, post } = {}) => {
    const m = clone(base[from]);
    mutate(m);
    if (reseal) seal(m);
    if (post) post(m);
    out.push({ name, code, reason, bytes: join(m), source: base[from].source });
  };
  const addBytes = (name, code, reason, from, transform) => {
    out.push({ name, code, reason, bytes: transform(join(clone(base[from]))), source: base[from].source });
  };
  const U = "FORMAT_UNSUPPORTED";
  const I = "INTEGRITY_FAILED";
  const L = "DECODE_LIMIT";
  const rawShaHex = base.raw.source.length >= 0 ? sha(base.raw.source).toString("hex") : "";
  const rawManifest = (over = {}) => manifestText({ codec: "raw", n: 10, shaHex: rawShaHex, ...over });

  // ---- header fixed fields
  add("header-magic", U, "magic", "raw", (m) => { m.header[3] = 0x01; });
  add("header-major-2", U, "version", "raw", (m) => { m.header.writeUInt16LE(2, 8); });
  add("header-future-minor", U, "version", "raw", (m) => { m.header.writeUInt16LE(1, 10); });
  add("header-flags", U, "header_flags", "raw", (m) => { m.header.writeUInt32LE(1, 12); });
  add("header-bytes-129", I, "header_bytes", "raw", (m) => { m.header.writeUInt32LE(129, 16); });
  add("header-reserved-28", U, "header_reserved", "raw", (m) => { m.header[29] = 1; });
  add("header-reserved-112", U, "header_reserved", "raw", (m) => { m.header[127] = 1; });
  add("header-manifest-zero", I, "manifest_bytes", "raw", (m) => { m.header.writeUInt32LE(0, 20); }, { reseal: false });
  add("header-manifest-oversized", L, "manifest_bytes", "raw", (m) => { m.header.writeUInt32LE(1048577, 20); }, { reseal: false });
  add("header-manifest-u32-max", L, "manifest_bytes", "raw", (m) => { m.header.writeUInt32LE(0xffffffff, 20); }, { reseal: false });
  add("header-chunk-target-zero", I, "raw_chunk_target", "raw", (m) => { m.header.writeUInt32LE(0, 24); });
  add("header-chunk-target-oversized", L, "raw_chunk_target", "raw", (m) => { m.header.writeUInt32LE(16777217, 24); });
  add("header-original-over-1tib", L, "original_bytes", "raw", (m) => { m.header.writeBigUInt64LE((1n << 40n) + 1n, 32); });
  add("header-original-u64-max", L, "original_bytes", "raw", (m) => { m.header.writeBigUInt64LE((1n << 64n) - 1n, 32); });
  add("header-original-over-job-quota", L, "original_bytes_quota", "raw", (m) => {
    m.header.writeBigUInt64LE(5n << 30n, 32);
    m.header.writeBigUInt64LE((5n << 30n) / 4n, 40);
  });
  add("header-chunk-count-oversized", L, "chunk_count", "raw", (m) => { m.header.writeBigUInt64LE(1048577n, 40); });
  add("header-chunk-count-inconsistent", I, "chunk_count", "raw", (m) => { m.header.writeBigUInt64LE(2n, 40); });
  add("header-original-sha-flipped", I, "manifest_original_sha256", "raw", (m) => { m.header[50] ^= 1; });
  add("header-manifest-sha-flipped", I, "manifest_sha256", "raw", () => {}, { post: (m) => { m.header[90] ^= 1; } });

  // ---- manifest (all resealed: the header carries the digest of the mutated manifest)
  add("manifest-whitespace", I, "manifest_noncanonical", "raw", (m) => withManifest(m, rawManifest().replace("{", "{ ")));
  add("manifest-key-order", I, "manifest_noncanonical", "raw", (m) => withManifest(m,
    `{"schema":"zre.manifest.v1",${rawManifest().slice(1, -"\"schema\":\"zre.manifest.v1\"}".length - 1)}}`));
  add("manifest-duplicate-key", I, "manifest_duplicate_key", "raw", (m) => withManifest(m,
    rawManifest().replace(`"schema":"zre.manifest.v1"}`, `"schema":"zre.manifest.v1","schema":"zre.manifest.v1"}`)));
  add("manifest-extra-field", I, "manifest_schema", "raw", (m) => withManifest(m, rawManifest().replace(`"schema":`, `"schema":"zre.manifest.v1","x":`).replace(`"x":"zre.manifest.v1"}`, `"x":1}`)));
  add("manifest-extra-nested-field", I, "manifest_schema", "raw", (m) => withManifest(m, rawManifest().replace(`"transform":"none"`, `"transform":"none","x":1`)));
  add("manifest-bom", I, "manifest_bom", "raw", (m) => withManifest(m, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(rawManifest())])));
  add("manifest-trailing-newline", I, "manifest_noncanonical", "raw", (m) => withManifest(m, rawManifest() + "\n"));
  add("manifest-invalid-utf8", I, "manifest_utf8", "raw", (m) => {
    const b = Buffer.from(rawManifest({ name: "fixtureX" }));
    b[b.indexOf("fixtureX") + 7] = 0xff;
    withManifest(m, b);
  });
  add("manifest-lone-surrogate", I, "manifest_lone_surrogate", "raw", (m) => withManifest(m, rawManifest().replace(`"original"`, `"filename_advisory":"\\ud800","original"`)));
  add("manifest-advisory-slash", I, "manifest_filename_advisory", "raw", (m) => withManifest(m, rawManifest({ filename: "a/b" })));
  add("manifest-advisory-backslash", I, "manifest_filename_advisory", "raw", (m) => withManifest(m, rawManifest({ filename: "a\\b" })));
  add("manifest-advisory-dotdot", I, "manifest_filename_advisory", "raw", (m) => withManifest(m, rawManifest({ filename: ".." })));
  add("manifest-advisory-dot", I, "manifest_filename_advisory", "raw", (m) => withManifest(m, rawManifest({ filename: "." })));
  add("manifest-advisory-control", I, "manifest_filename_advisory", "raw", (m) => withManifest(m, rawManifest({ filename: "a\u0001b" })));
  add("manifest-advisory-del", I, "manifest_filename_advisory", "raw", (m) => withManifest(m, rawManifest({ filename: "a\u007fb" })));
  add("manifest-advisory-empty", I, "manifest_filename_advisory", "raw", (m) => withManifest(m, rawManifest({ filename: "" })));
  add("manifest-advisory-256-bytes", I, "manifest_filename_advisory", "raw", (m) => withManifest(m, rawManifest({ filename: "é".repeat(128) })));
  add("manifest-schema-v2", U, "manifest_schema_id", "raw", (m) => withManifest(m, rawManifest().replace("zre.manifest.v1", "zre.manifest.v2")));
  add("manifest-codec-lz4", U, "manifest_codec", "raw", (m) => withManifest(m, rawManifest().replace(`"codec":"raw"`, `"codec":"lz4"`)));
  add("manifest-dictionary", U, "manifest_dictionary", "raw", (m) => withManifest(m, rawManifest().replace(`"dictionary":"none"`, `"dictionary":"zdict"`)));
  add("manifest-transform", U, "manifest_transform", "raw", (m) => withManifest(m, rawManifest().replace(`"transform":"none"`, `"transform":"zeta"`)));
  add("manifest-byte-length-mismatch", I, "manifest_byte_length", "raw", (m) => withManifest(m, rawManifest({ n: 11 })));
  add("manifest-byte-length-fraction", I, "manifest_schema", "raw", (m) => withManifest(m, rawManifest({ n: 10.5 })));
  add("manifest-byte-length-string", I, "manifest_schema", "raw", (m) => withManifest(m, rawManifest({ n: `"10"` })));
  add("manifest-encoder-null", I, "manifest_schema", "raw", (m) => withManifest(m, rawManifest().replace(`"name":"fixture"`, `"name":null`)));
  add("manifest-encoder-array", I, "manifest_schema", "raw", (m) => withManifest(m, rawManifest().replace(`{"name":"fixture","version":"1"}`, `["fixture","1"]`)));
  add("manifest-depth-four", I, "manifest_depth", "raw", (m) => withManifest(m, rawManifest().replace(`"version":"1"`, `"version":{"a":{}}`)));
  add("manifest-uppercase-sha", I, "manifest_schema", "raw", (m) => withManifest(m, rawManifest({ shaHex: rawShaHex.toUpperCase() })));

  // ---- chunk records (resealed)
  add("chunk-magic", I, "chunk_magic", "raw", (m) => { m.chunks[1].header[0] = 0x00; });
  add("chunk-header-bytes", I, "chunk_header_bytes", "raw", (m) => { m.chunks[0].header.writeUInt16LE(97, 4); });
  add("chunk-codec-unknown", U, "chunk_codec", "raw", (m) => { m.chunks[0].header[6] = 2; });
  add("chunk-flags", U, "chunk_flags", "raw", (m) => { m.chunks[0].header[7] = 1; });
  add("chunk-duplicate-index", I, "chunk_index", "raw", (m) => { m.chunks[1].header.writeBigUInt64LE(0n, 8); });
  add("chunk-out-of-order", I, "chunk_index", "raw", (m) => { [m.chunks[0], m.chunks[1]] = [m.chunks[1], m.chunks[0]]; });
  add("chunk-deleted", I, "chunk_index", "raw", (m) => { m.chunks.splice(1, 1); });
  add("chunk-duplicated-record", I, "chunk_index", "raw", (m) => { m.chunks.splice(1, 0, { header: Buffer.from(m.chunks[0].header), payload: Buffer.from(m.chunks[0].payload) }); });
  add("chunk-offset", I, "chunk_offset", "raw", (m) => { m.chunks[1].header.writeBigUInt64LE(5n, 16); });
  add("chunk-zero-length", I, "zero_length_chunk", "raw", (m) => { setPayload(m, 0, Buffer.alloc(0), { raw: Buffer.alloc(0) }); });
  add("chunk-raw-bytes-2g", L, "raw_bytes", "raw", (m) => { m.chunks[0].header.writeUInt32LE(0x80000000, 24); });
  add("chunk-stored-bytes-2g", L, "stored_bytes", "raw", (m) => { m.chunks[0].header.writeUInt32LE(0x80000000, 28); });
  add("chunk-stored-bytes-over-parser", L, "stored_bytes", "raw", (m) => { m.chunks[0].header.writeUInt32LE(33554433, 28); });
  add("chunk-raw-bytes-wrong", I, "chunk_raw_bytes", "raw", (m) => { setPayload(m, 0, Buffer.from([0, 1, 2]), { raw: Buffer.from([0, 1, 2]) }); });
  add("chunk-raw-stored-differ", I, "raw_stored_bytes", "raw", (m) => { setPayload(m, 0, Buffer.from([0, 1, 2])); });
  add("chunk-raw-digest-fields-differ", I, "raw_digest_fields", "raw", (m) => { m.chunks[0].header[40] ^= 1; });
  add("chunk-stored-digest", I, "stored_sha256", "raw", (m) => { m.chunks[2].payload[0] ^= 1; });
  // Recomputed hashes: the flipped payload carries matching chunk digests, chain and terminal; only the whole-file
  // identity can catch it.
  add("chunk-payload-recomputed-digests", I, "decoded_sha256", "raw", (m) => {
    const p = Buffer.from(m.chunks[1].payload); p[0] ^= 0x80; setPayload(m, 1, p, { raw: p });
  });
  add("raw-manifest-zstd-chunk", I, "chunk_codec_manifest", "zstd", (m) => {
    const t = m.manifest.toString("utf8").replace(`"codec":"zstd"`, `"codec":"raw"`);
    withManifest(m, t);
  });
  add("zstd-stored-not-smaller", I, "zstd_stored_bytes", "zstd", (m) => { setPayload(m, 0, Buffer.alloc(4096), { codec: 1 }); });
  add("zstd-stored-zero", I, "zstd_stored_bytes", "zstd", (m) => { setPayload(m, 0, Buffer.alloc(0)); });

  // ---- Zstd frames (chunk 0 of the zstd model: 4096 zeros, single-segment 2-byte FCS frame)
  const frame0 = () => Buffer.from(base.zstd.chunks[0].payload);
  add("zstd-concatenated-frames", I, "zstd_trailing", "zstd", (m) => setPayload(m, 0, Buffer.concat([frame0(), frame0()])));
  add("zstd-trailing-byte", I, "zstd_trailing", "zstd", (m) => setPayload(m, 0, Buffer.concat([frame0(), Buffer.from([0])])));
  add("zstd-skippable-frame", U, "zstd_skippable", "zstd", (m) => setPayload(m, 0, Buffer.concat([Buffer.from([0x50, 0x2a, 0x4d, 0x18, 4, 0, 0, 0, 1, 2, 3, 4]), frame0()])));
  add("zstd-dictionary-flag", U, "zstd_dictionary", "zstd", (m) => { const f = frame0(); f[4] |= 0x01; setPayload(m, 0, f); });
  add("zstd-checksum-absent", U, "zstd_no_checksum", "zstd", (m) => { const f = frame0().subarray(0, -4); f[4] &= ~0x04; setPayload(m, 0, f); });
  add("zstd-reserved-bit", U, "zstd_reserved_bit", "zstd", (m) => { const f = frame0(); f[4] |= 0x08; setPayload(m, 0, f); });
  add("zstd-unused-bit", U, "zstd_unused_bit", "zstd", (m) => { const f = frame0(); f[4] |= 0x10; setPayload(m, 0, f); });
  add("zstd-content-size-mismatch", I, "zstd_content_size", "zstd", (m) => { const f = frame0(); f.writeUInt16LE(4095 - 256, 5); setPayload(m, 0, f); });
  add("zstd-content-size-absent", U, "zstd_no_content_size", "zstd", (m) => {
    const f = frame0();
    setPayload(m, 0, Buffer.concat([f.subarray(0, 4), Buffer.from([0x04, 0x00]), f.subarray(7)]));
  });
  add("zstd-window-32mib", L, "zstd_window", "zstd", (m) => {
    const f = frame0();
    // Clear Single_Segment, keep the 2-byte FCS, insert a Window_Descriptor of exponent 15 (2^25 bytes).
    setPayload(m, 0, Buffer.concat([f.subarray(0, 4), Buffer.from([0x44, 15 << 3]), f.subarray(5)]));
  });
  add("zstd-reserved-block-type", I, "zstd_reserved_block", "zstd", (m) => { const f = frame0(); f[7] |= 0x06; setPayload(m, 0, f); });
  add("zstd-truncated-frame", I, "zstd_truncated", "zstd", (m) => setPayload(m, 0, frame0().subarray(0, -1)));
  add("zstd-checksum-wrong", I, "zstd_checksum", "zstd", (m) => { const f = frame0(); f[f.length - 1] ^= 0xff; setPayload(m, 0, f); });
  add("zstd-rle-bomb", L, "zstd_bomb", "zstd", (m) => setPayload(m, 0, rleBombFrame(4096)));
  out.push((() => {
    // A 1024-byte zero file whose single chunk carries a frame declaring 1024 but regenerating 4096.
    const m = makeModel({ source: Buffer.alloc(1024), chunkTarget: 1024, codec: "zstd" });
    setPayload(m, 0, lyingFrame());
    seal(m);
    return { name: "zstd-compressed-bomb", code: L, reason: "zstd_bomb", bytes: join(m), source: m.source };
  })());

  // ---- terminal (post-seal edits; the terminal digest is resealed unless the digest itself is the defect)
  const term = (name, code, reason, edit, resealT = true) =>
    add(name, code, reason, "raw", () => {}, { post: (m) => { edit(m.terminal); if (resealT) sealTerminal(m); } });
  term("terminal-magic", I, "terminal_magic", (t) => { t[0] = 0; });
  term("terminal-bytes-161", I, "terminal_bytes", (t) => { t.writeUInt32LE(161, 8); });
  term("terminal-digest", I, "terminal_sha256", (t) => { t[150] ^= 1; }, false);
  term("terminal-flags", U, "terminal_flags", (t) => { t.writeUInt32LE(1, 12); });
  term("terminal-reserved", U, "terminal_reserved", (t) => { t[115] = 1; });
  term("terminal-chunk-count", I, "terminal_chunk_count", (t) => { t.writeBigUInt64LE(4n, 16); });
  term("terminal-original-bytes", I, "terminal_original_bytes", (t) => { t.writeBigUInt64LE(11n, 24); });
  term("terminal-stored-payload-bytes", I, "terminal_stored_payload_bytes", (t) => { t.writeBigUInt64LE(9n, 32); });
  term("terminal-bytes-before", I, "terminal_bytes_before_terminal", (t) => { t.writeBigUInt64LE(t.readBigUInt64LE(40) + 1n, 40); });
  term("terminal-original-sha", I, "terminal_original_sha256", (t) => { t[60] ^= 1; });
  term("terminal-chain", I, "terminal_chain_sha256", (t) => { t[90] ^= 1; });
  // Digest domains: each sealed with the NUL-less domain string.
  add("domain-d0-without-nul", I, "terminal_chain_sha256", "raw", (m) => { seal(m, { domains: { d0: D0.subarray(0, -1), d1: D1, dt: DT } }); }, { reseal: false });
  add("domain-d1-without-nul", I, "terminal_chain_sha256", "raw", (m) => { seal(m, { domains: { d0: D0, d1: D1.subarray(0, -1), dt: DT } }); }, { reseal: false });
  add("domain-dt-without-nul", I, "terminal_sha256", "raw", (m) => { seal(m, { domains: { d0: D0, d1: D1, dt: DT.subarray(0, -1) } }); }, { reseal: false });

  // ---- recomputed-hash semantic defects
  // Every digest claims the identity of a DIFFERENT 10-byte file; all records are internally consistent.
  add("whole-file-identity-recomputed", I, "decoded_sha256", "raw", (m) => {
    const other = sha(Buffer.from("not the file")).subarray(0, 32);
    other.copy(m.header, 48);
    other.copy(m.terminal, 48);
    withManifest(m, rawManifest({ shaHex: other.toString("hex") }));
  });
  // Totals that look right: N=11 (K still 3) everywhere, but the final chunk holds only 2 bytes.
  add("inconsistent-totals-recomputed", I, "chunk_raw_bytes", "raw", (m) => {
    m.header.writeBigUInt64LE(11n, 32);
    m.terminal.writeBigUInt64LE(11n, 24);
    withManifest(m, rawManifest({ n: 11 }));
  });

  // ---- truncation and EOF
  const full = join(base.raw);
  const m0 = 128 + base.raw.manifest.length;
  for (const [name, cut] of [["truncated-empty", 0], ["truncated-header", 100], ["truncated-manifest", m0 - 5], ["truncated-chunk-header", m0 + 50],
    ["truncated-payload", m0 + 96 + 2], ["truncated-terminal", full.length - 1], ["missing-terminal", full.length - 160]]) {
    addBytes(name, I, "truncated", "raw", (b) => b.subarray(0, cut));
  }
  addBytes("trailing-byte", I, "trailing_data", "raw", (b) => Buffer.concat([b, Buffer.from([0])]));
  addBytes("trailing-newline", I, "trailing_data", "raw", (b) => Buffer.concat([b, Buffer.from("\n")]));
  addBytes("second-terminal", I, "trailing_data", "raw", (b) => Buffer.concat([b, b.subarray(b.length - 160)]));
  addBytes("second-container", I, "trailing_data", "raw", (b) => Buffer.concat([b, b]));
  return out;
}
