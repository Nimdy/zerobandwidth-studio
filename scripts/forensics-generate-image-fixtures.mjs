#!/usr/bin/env node
// Deterministic synthetic test pixels. No private/source media is used.
import sharp from "sharp";
import { mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";

const destination = path.resolve("tests/fixtures/forensics");
await mkdir(destination, { recursive: true });
const width = 32, height = 24, channels = 3;
const pixels = Buffer.alloc(width * height * channels);
for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
  const offset = (y * width + x) * 3;
  pixels[offset] = x < 16 ? 224 : 32;
  pixels[offset + 1] = y < 12 ? 192 : 48;
  pixels[offset + 2] = (x + y) % 2 ? 160 : 80;
}
const image = () => sharp(pixels, { raw: { width, height, channels } });
const jpeg = await image().jpeg({ quality: 90, chromaSubsampling: "4:4:4" }).toBuffer();
const png = await image().png({ compressionLevel: 9, adaptiveFiltering: false }).toBuffer();
const tagged = await image().withExif({ IFD0: {
  Artist: "ZeroBandwidth fixture generator", Make: "Fixture", Model: "Synthetic grid",
  ImageDescription: "Deterministic test pixels; no camera capture",
  Copyright: "CC0-1.0 synthetic test fixture",
} }).jpeg({ quality: 90, chromaSubsampling: "4:4:4" }).toBuffer();
const files = {
  "grid.png": png, "grid.jpg": jpeg, "grid-exif.jpg": tagged,
  "png-spoofed-as-jpeg.jpg": png,
  "truncated.jpg": jpeg.subarray(0, 41),
  "opaque-corrupt.bin": Buffer.from([0xff, 0x00, 0x17, 0x42, 0x00, 0x80, 0x1a, 0x0a]),
};
const manifest = { schema: "forensic-image-fixtures/v1", source: "synthetic integer RGB grid", license: "CC0-1.0", width, height, channels,
  generator: "scripts/forensics-generate-image-fixtures.mjs", sharp: sharp.versions, files: {} };
for (const [filename, bytes] of Object.entries(files)) {
  await writeFile(path.join(destination, filename), bytes);
  manifest.files[filename] = { byteLength: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
}
await writeFile(path.join(destination, "image-manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(`Wrote ${Object.keys(files).length} synthetic image fixtures.`);
