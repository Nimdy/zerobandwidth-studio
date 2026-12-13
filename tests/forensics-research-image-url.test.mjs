import { test } from "node:test";
import assert from "node:assert/strict";
import { researchImageUrl } from "@/lib/forensics/research-image-url";

const base = "/api/forensics/research-scenes/lego-30k/assets/";
const image = (url, fields = {}) => ({ url, sha256: "a".repeat(64), byteLength: 120, role: "SYNTHETIC_SOURCE", ...fields });

test("retained image reader admits only canonical camera paths and known artifact kinds", () => {
  for (const camera of ["train:r_0", "train%3Ar_99", "validation%3ar_99", "test%3Ar_199"]) {
    for (const kind of ["original", "prediction", "residual", "depth", "alpha", "target", "sheet"]) {
      const url = `${base}${camera}/${kind}`;
      assert.equal(researchImageUrl(image(url)), url);
    }
  }
});

test("retained image reader rejects traversal, alternate origins, encoded separators and path suffixes", () => {
  for (const suffix of [
    "../private/evidence.png", "train%3Ar_0/../../private", "train%3Ar_0%2Fprediction", "train%3Ar_0%252Fprediction",
    "train%3Ar_0/prediction?source=private", "train%3Ar_0/prediction#image", "train%3Ar_0/prediction/extra",
    "train%3Ar_0/unknown", "train%3Ar_0/prediction\\other", "train%3Ar_0/prediction\n", "train%3Ar_0/prediction\u2028", "train%3Ar_00/prediction",
    "train%3Ar_100/prediction", "validation%3Ar_100/prediction", "test%3Ar_200/prediction", "other%3Ar_0/prediction",
  ]) assert.equal(researchImageUrl(image(base + suffix)), null, suffix);
  assert.equal(researchImageUrl(image(`https://example.invalid${base}train%3Ar_0/original`)), null);
  assert.equal(researchImageUrl(image(`//example.invalid${base}train%3Ar_0/original`)), null);
});

test("retained image reader requires a SHA-256 identity and positive bounded byte length", () => {
  const url = `${base}train%3Ar_0/original`;
  for (const byteLength of [0, -1, NaN, Infinity, 1.5, 16 * 1024 * 1024 + 1, "120"]) assert.equal(researchImageUrl(image(url, { byteLength })), null);
  for (const sha256 of ["a".repeat(63), "A".repeat(64), "g".repeat(64), "a".repeat(64) + "\n", null]) assert.equal(researchImageUrl(image(url, { sha256 })), null);
  assert.equal(researchImageUrl(image(url, { byteLength: 16 * 1024 * 1024 })), url);
  assert.equal(researchImageUrl(undefined), null);
});
