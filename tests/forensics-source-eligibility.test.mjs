import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import * as store from "@/lib/forensics/store";
import { forensicHash } from "@/lib/forensics/canonical";
import { admitForensicExperiment } from "@/lib/forensics/execution-server";
import { sourceSignature, stillImageDimensions, c2paReaderOpens } from "@/lib/forensics/source-eligibility";
import { C2PA_UNSUPPORTED_SIGNATURE, NO_ANALYSIS_STARTED, c2paFailureKind } from "@/lib/forensics/source-eligibility-types";
import { VISUAL_CONTINUITY_PREREQUISITE } from "@/lib/forensics/visual-continuity-types";

// The four refusals found by the 2026-10-31 production walkthrough, at the real admission boundary.
// Every source is synthetic and small except where a byte bound itself is under test.
const context = { buildSha: forensicHash({ fixture: "source eligibility" }), buildIdentity: { fixture: "source eligibility" }, hostQualification: { fixture: true } };
const u16be = n => [n >> 8 & 255, n & 255], u16le = n => [n & 255, n >> 8 & 255], u24le = n => [n & 255, n >> 8 & 255, n >> 16 & 255];
const u32be = n => [n >>> 24 & 255, n >> 16 & 255, n >> 8 & 255, n & 255], u32le = n => [n & 255, n >> 8 & 255, n >> 16 & 255, n >>> 24 & 255];
const ascii = s => [...s].map(c => c.charCodeAt(0));
/** A baseline JPEG header: SOI, an APP1 of the given size, then SOF0 with the given stored dimensions. */
const jpeg = (width, height, app1 = 32) => Buffer.from([0xff, 0xd8, 0xff, 0xe1, ...u16be(app1 + 2), ...new Array(app1).fill(0x45),
  0xff, 0xc0, 0x00, 0x11, 0x08, ...u16be(height), ...u16be(width), 0x03, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9]);
const png = (w, h) => Buffer.from([...ascii("\x89PNG\r\n\x1a\n"), 0, 0, 0, 13, ...ascii("IHDR"), ...u32be(w), ...u32be(h), 8, 2, 0, 0, 0, 0, 0, 0, 0]);
const gif = (w, h) => Buffer.from([...ascii("GIF89a"), ...u16le(w), ...u16le(h), 0, 0, 0]);
const bmp = (w, h) => Buffer.from([...ascii("BM"), ...new Array(12).fill(0), ...u32le(40), ...u32le(w), ...u32le(h), ...new Array(28).fill(0)]);
const riff = (kind, body) => Buffer.from([...ascii("RIFF"), ...u32le(4 + body.length), ...ascii(kind), ...body]);
const webpX = (w, h) => riff("WEBP", [...ascii("VP8X"), ...u32le(10), 0, 0, 0, 0, ...u24le(w - 1), ...u24le(h - 1)]);
const webpL = (w, h) => { const v = (w - 1) | ((h - 1) << 14); return riff("WEBP", [...ascii("VP8L"), ...u32le(5), 0x2f, ...u32le(v >>> 0)]); };
const webpLossy = (w, h) => riff("WEBP", [...ascii("VP8 "), ...u32le(10), 0, 0, 0, 0x9d, 0x01, 0x2a, ...u16le(w), ...u16le(h)]);
const wav = () => riff("WAVE", [...ascii("fmt "), ...u32le(16), 1, 0, 2, 0, ...u32le(32000), ...u32le(192000), 6, 0, 24, 0, ...ascii("data"), ...u32le(6), 0, 0, 0, 0, 0, 0]);
const ftyp = brand => Buffer.from([0, 0, 0, 24, ...ascii("ftyp"), ...ascii(brand), 0, 0, 2, 0, ...ascii("isomiso2")]);

async function source(c, name, mime, bytes, padTo = 0) {
  return store.acquireEvidence({ caseId: c.id, originalFilename: name, declaredMime: mime, sourceMethod: "upload", ...context }, (async function* () {
    yield bytes; for (let left = padTo - bytes.length; left > 0; left -= 1024 ** 2) yield Buffer.alloc(Math.min(left, 1024 ** 2), 7);
  })());
}
const REACHED = new Error("eligibility passed: the request reached the analyzer registry");
const admit = (c, request, registry = async () => { throw REACHED; }) => admitForensicExperiment({ caseId: c.id, idempotencyKey: randomUUID(), ...request },
  { registry, wake: () => { throw Error("must not wake a worker"); }, identity: async () => context });
async function refusedBeforeAnyJob(c, request, check) {
  let registryCalls = 0;
  await assert.rejects(admit(c, request, async () => { registryCalls++; throw REACHED; }), check);
  const detail = store.getCaseDetail(c.id);
  assert.equal(registryCalls, 0, "refused before the registry, so before any job"); assert.deepEqual([detail.experiments.length, detail.attempts.length], [0, 0]);
}
const eligible = (c, request) => assert.rejects(admit(c, request), error => error === REACHED);

test("signatures and stored dimensions come from the bytes, for every recognized still-image header", () => {
  assert.deepEqual(stillImageDimensions(jpeg(4000, 3000)), { format: "jpeg", width: 4000, height: 3000 });
  assert.deepEqual(stillImageDimensions(jpeg(640, 480, 65000)), { format: "jpeg", width: 640, height: 480 }, "SOF after a full-size APP1");
  assert.deepEqual(stillImageDimensions(png(5000, 10)), { format: "png", width: 5000, height: 10 });
  assert.deepEqual(stillImageDimensions(gif(300, 200)), { format: "gif", width: 300, height: 200 });
  assert.deepEqual(stillImageDimensions(bmp(4097, 16)), { format: "bmp", width: 4097, height: 16 });
  for (const make of [webpX, webpL, webpLossy]) assert.deepEqual(stillImageDimensions(make(3000, 2000)), { format: "webp", width: 3000, height: 2000 }, make.name);
  assert.equal(stillImageDimensions(jpeg(100, 100).subarray(0, 30)), null, "a truncated header establishes nothing");
  assert.equal(stillImageDimensions(Buffer.alloc(64, 7)), null);
  assert.deepEqual([sourceSignature(wav()), sourceSignature(ftyp("isom")), sourceSignature(ftyp("qt  ")), sourceSignature(Buffer.alloc(16, 7))], ["wav", "mp4", "quicktime", null]);
});

test("the C2PA mirror opens exactly what the pinned native reader opens, and classifies its retained failure", () => {
  const reader = readFileSync("forensics-server/c2pa_reader.py", "utf8");
  const brands = [...reader.match(/magic\[8:12\] in \(([^)]*)\)/)[1].matchAll(/b'([^']*)'/g)].map(m => m[1]);
  assert.ok(brands.length >= 6 && reader.includes(C2PA_UNSUPPORTED_SIGNATURE), "the reader's brand list and error text are where this mirror reads them");
  for (const brand of brands) assert.equal(c2paReaderOpens(ftyp(brand)), true, brand);
  assert.equal(c2paReaderOpens(ftyp("avc1")), false, "an MP4 brand the reader does not list is not opened");
  for (const bytes of [jpeg(10, 10), png(10, 10), webpX(10, 10)]) assert.equal(c2paReaderOpens(bytes), true);
  for (const bytes of [wav(), gif(10, 10), bmp(10, 10), Buffer.alloc(32, 7)]) assert.equal(c2paReaderOpens(bytes), false);
  // The retained stderr of the walkthrough's failed C2PA attempt on its WAV control.
  assert.equal(c2paFailureKind("Traceback (most recent call last):\n  File \"c2pa_reader.py\", line 34, in main\nRuntimeError: Unsupported C2PA input signature; no extension-based assumption\n"), "unsupported-format");
  assert.equal(c2paFailureKind("Traceback (most recent call last):\nRuntimeError: C2PA stream allocation failed\n"), "reader-failed");
});

test("A: Pixel Structure refuses an image over its pixel or side limit from the verified header, before any job", async () => {
  const c = store.createForensicCase({ title: "Pixel Structure admission bounds" }), params = { analyzerId: "pixel-domain", parameters: { version: "pixel-domain/v1", streamIndex: 0, frameOrdinals: [0] } };
  const twelve = await source(c, "chart.jpg", "image/jpeg", jpeg(4000, 3000));
  await refusedBeforeAnyJob(c, { ...params, evidenceId: twelve.id }, error => error.status === 413 && error.message.startsWith("Image exceeds the Pixel Structure instrument's supported pixel limit (4000 × 3000 = 12,000,000 pixels")
    && error.message.endsWith(NO_ANALYSIS_STARTED));
  assert.equal(store.getEvidence(twelve.id).original.sha256, twelve.original.sha256, "the original is preserved");
  for (const [name, bytes] of [["wide.png", png(4097, 100)], ["tall.webp", webpX(100, 4097)]]) {
    const e = await source(c, name, null, bytes);
    await refusedBeforeAnyJob(c, { ...params, evidenceId: e.id }, error => error.status === 413 && /supported pixel limit/.test(error.message));
  }
  const tiny = await source(c, "tiny.gif", "image/gif", gif(16, 15));
  await refusedBeforeAnyJob(c, { ...params, evidenceId: tiny.id }, error => error.status === 422 && /minimum of 16 pixels per side/.test(error.message));
  for (const [name, bytes] of [["at-limit.jpg", jpeg(2048, 2048)], ["valid.png", png(1024, 768)], ["unknown.bin", Buffer.alloc(4096, 7)]]) {
    await eligible(c, { ...params, evidenceId: (await source(c, name, null, bytes)).id });
  }
});

test("B: JPEG Structure names a confirmed non-JPEG before its byte bound, and keeps the bound for an actual oversized JPEG", async () => {
  const c = store.createForensicCase({ title: "JPEG Structure admission reasons" }), params = { analyzerId: "jpeg-structure", parameters: { version: "jpeg-structure/v1" } };
  const big = 32 * 1024 ** 2 + 1;
  const disguised = await source(c, "renamed.jpg", "image/jpeg", wav(), big);
  await refusedBeforeAnyJob(c, { ...params, evidenceId: disguised.id }, error => error.status === 415
    && error.message === `JPEG Structure requires JPEG-encoded evidence. This source is WAV audio, not JPEG: it does not begin with the JPEG start-of-image marker. ${NO_ANALYSIS_STARTED}`);
  const oversized = await source(c, "huge.jpg", "image/jpeg", jpeg(1000, 1000), big);
  await refusedBeforeAnyJob(c, { ...params, evidenceId: oversized.id }, error => error.status === 413 && error.message === "Evidence exceeds the analyzer's qualified byte bound.");
  // Within the bound the instrument itself records NOT_APPLICABLE for a non-JPEG; admission leaves that to it.
  await eligible(c, { ...params, evidenceId: (await source(c, "small.wav", "audio/wav", wav())).id });
  await eligible(c, { ...params, evidenceId: (await source(c, "photo.jpg", "image/jpeg", jpeg(800, 600))).id });
});

test("C: C2PA refuses a format its installed reader cannot open, without claiming anything about credentials", async () => {
  const c = store.createForensicCase({ title: "C2PA admission formats" }), params = { analyzerId: "c2pa", parameters: {} };
  const audio = await source(c, "tone.wav", "audio/wav", wav());
  await refusedBeforeAnyJob(c, { ...params, evidenceId: audio.id }, error => error.status === 415 && error.message.startsWith("The installed Content Credentials (C2PA) reader cannot open this file format: it reads JPEG, PNG, WebP and MP4, and this source is WAV audio.")
    && /it does not mean the file has no Content Credentials, or invalid ones/.test(error.message) && error.message.endsWith(NO_ANALYSIS_STARTED));
  const other = await source(c, "clip.mp4", "video/mp4", ftyp("avc1"));
  await refusedBeforeAnyJob(c, { ...params, evidenceId: other.id }, error => error.status === 415 && /an MP4-family file whose brand "avc1" the reader does not list/.test(error.message));
  for (const [name, bytes] of [["photo.jpg", jpeg(10, 10)], ["image.png", png(10, 10)], ["image.webp", webpX(10, 10)], ["clip.mp4", ftyp("isom")], ["clip.mov", ftyp("qt  ")]]) {
    await eligible(c, { ...params, evidenceId: (await source(c, name, null, bytes)).id });
  }
});

test("D: Visual Continuity states its Video Inspection prerequisite at the admission boundary", async () => {
  const c = store.createForensicCase({ title: "Visual Continuity prerequisite" });
  const video = await source(c, "events.mkv", "video/x-matroska", Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0]));
  await refusedBeforeAnyJob(c, { analyzerId: "visual-continuity", evidenceId: video.id }, error => error.message === VISUAL_CONTINUITY_PREREQUISITE);
  await refusedBeforeAnyJob(c, { analyzerId: "visual-continuity", sourceReceiptIds: [] }, error => error.message === VISUAL_CONTINUITY_PREREQUISITE);
});

test("E: Photo normalization refuses HEIC with the capture instruction and any non-JPEG/PNG, from the bytes, before any job", async () => {
  const c = store.createForensicCase({ title: "Photo normalization formats" }), params = { analyzerId: "photo-normalization" };
  const heic = Buffer.from([0, 0, 0, 24, ...ascii("ftyp"), ...ascii("heic"), 0, 0, 0, 0, ...ascii("mif1heic")]);
  const compatible = Buffer.from([0, 0, 0, 28, ...ascii("ftyp"), ...ascii("msf1"), 0, 0, 0, 0, ...ascii("isom"), ...ascii("heix")]);
  for (const [name, bytes] of [["IMG_0001.jpg", heic], ["burst.heic", compatible]]) {
    // A .jpg name or image/jpeg declaration admits nothing: the bytes are HEIF.
    await refusedBeforeAnyJob(c, { ...params, evidenceId: (await source(c, name, "image/jpeg", bytes)).id }, error => error.status === 415 && error.code === "photo-format-heic"
      && /Capture or export the photograph as JPEG/.test(error.message) && error.message.endsWith(NO_ANALYSIS_STARTED));
  }
  await refusedBeforeAnyJob(c, { ...params, evidenceId: (await source(c, "clip.webp", null, webpX(10, 10))).id }, error => error.status === 415 && error.code === "photo-format" && /JPEG or PNG stills only; this source is a WebP image/.test(error.message));
  for (const [name, bytes] of [["photo.jpg", jpeg(4032, 3024)], ["scan.png", png(10, 10)]]) await eligible(c, { ...params, evidenceId: (await source(c, name, null, bytes)).id });
});
