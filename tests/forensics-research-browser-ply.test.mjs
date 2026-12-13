import test from "node:test";
import assert from "node:assert/strict";
import { encodeResearchShCoefficient, decodeResearchBrowserPly } from "../lib/forensics/research-browser-ply.ts";

// Independent unpacking of the documented Spark ExtSplats GPU bit layout.
function unpack(word) {
  const quantum = 2 ** ((word >>> 27) - 15) / 255;
  return [0, 1, 2].map(i => ((word >>> (i * 8)) & 255) * quantum * (word & 1 << (24 + i) ? -1 : 1));
}

test("SH3 display packing keeps non-power-of-two and signed coefficients without exponent saturation", () => {
  for (const values of [[.19, -.12, .02], [1.9, -1.2, -.002], [0, 0, 0], [1e-7, -2e-8, 0], [65536, -65536, 12]]) {
    const packed = encodeResearchShCoefficient(...values), recovered = unpack(packed);
    const quantum = 2 ** ((packed >>> 27) - 15) / 255;
    values.forEach((value, i) => assert.ok(Math.abs(value - recovered[i]) <= quantum / 2 + 1e-10));
  }
  assert.ok(unpack(encodeResearchShCoefficient(.19, 0, 0))[0] > .18, "the upstream floor-exponent saturation must not recur");
  assert.throws(() => encodeResearchShCoefficient(65537, 0, 0));
  assert.throws(() => encodeResearchShCoefficient(NaN, 0, 0));
});

test("browser decoder rejects an unregistered layout before allocating model arrays", async () => {
  const header = new TextEncoder().encode("ply\nformat binary_little_endian 1.0\nelement vertex 1\nproperty float x\nend_header\n");
  await assert.rejects(decodeResearchBrowserPly(header.buffer, {}, new AbortController().signal, () => {}), /unexpected element/);
});
