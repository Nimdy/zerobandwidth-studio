import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";

import { locationImageExtension } from "@/lib/projects/location-upload";

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]);
const WEBP = Uint8Array.from([
  0x52, 0x49, 0x46, 0x46,
  0x00, 0x00, 0x00, 0x00,
  0x57, 0x45, 0x42, 0x50,
]);

test("location uploads derive their saved extension from an exact supported MIME and matching bytes", () => {
  assert.equal(locationImageExtension("image/png", PNG), "png");
  assert.equal(locationImageExtension("image/jpeg", JPEG), "jpg");
  assert.equal(locationImageExtension("image/webp", WEBP), "webp");

  assert.throws(() => locationImageExtension("image/gif", PNG), /PNG, JPEG, or WebP/i);
  assert.throws(() => locationImageExtension("image/png", JPEG), /does not match/i);
  assert.throws(() => locationImageExtension("", new Uint8Array()), /PNG, JPEG, or WebP/i);
});

test("upload replacement validates bytes before persistence and clears durable generated-image provenance", () => {
  const source = readFileSync(
    new URL("../app/api/locations/[id]/upload/route.ts", import.meta.url),
    "utf8",
  );

  assert.match(source, /locationImageExtension\(file\.type, bytes\)/);
  assert.match(source, /image: ref/);
  assert.match(source, /promptId: null/);
  assert.match(source, /lastRenderRunId: null/);
  assert.match(source, /imageRunId: null/);
  assert.match(source, /renderError: null/);
  assert.doesNotMatch(source, /EXT\[file\.type\] \?\? "png"/);
});
