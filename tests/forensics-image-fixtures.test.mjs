import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import sharp from "sharp";

const root = new URL("./fixtures/forensics/", import.meta.url);
test("forensic image corpus has exact identities and independent metadata/spoof/corrupt controls", async () => {
  const manifest = JSON.parse(await readFile(new URL("image-manifest.json", root), "utf8"));
  for (const [name, record] of Object.entries(manifest.files)) {
    const bytes = await readFile(new URL(name, root));
    assert.equal(bytes.length, record.byteLength);
    assert.equal(createHash("sha256").update(bytes).digest("hex"), record.sha256);
  }
  const plain = await sharp(await readFile(new URL("grid.jpg", root))).metadata();
  const tagged = await sharp(await readFile(new URL("grid-exif.jpg", root))).metadata();
  assert.equal(plain.width, 32); assert.equal(plain.height, 24); assert.equal(plain.exif, undefined);
  assert.ok(tagged.exif?.length > 0);
  const spoofed = await sharp(await readFile(new URL("png-spoofed-as-jpeg.jpg", root))).metadata();
  assert.equal(spoofed.format, "png");
  await assert.rejects(sharp(await readFile(new URL("opaque-corrupt.bin", root))).metadata());
});
