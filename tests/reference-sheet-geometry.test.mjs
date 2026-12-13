import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/**
 * THE SHEET AND THE OUTPUT LATENT ARE ONE GEOMETRY.
 *
 * `LTXAddVideoICLoRAGuide.encode` resizes whatever image it is handed to
 * `latent_w*32 x latent_h*32` and does it with the template's pinned
 * `crop: "disabled"`, which in `comfy/utils.py` means STRETCH TO FIT — the
 * narrow() is skipped entirely. So a sheet composed at any other aspect is
 * geometrically distorted on the way in, and any resolution above the latent's
 * is discarded before the VAE sees it.
 *
 * The composer used to carry its own `SHEET_W = 1536 / SHEET_H = 896`, described
 * as "2x the 768x448 trained bucket". That constant cost every sheet a ~2.94%
 * horizontal stretch (1536/896 = 1.7143 against the latent's 1.7647) and threw
 * away 62% of the pixels it had just spent time compositing. Its parent number is
 * an LTX 2.3 statement: the adapter's own safetensors metadata declares
 * `model_version: "2.3"` and carries no bucket metadata at all, and Lightricks'
 * own 2.5 Ingredients blueprint contains no 768x448 — it scales the sheet's
 * shorter side to 544 and derives the output latent FROM the resized sheet.
 *
 * This test asserts the structural property rather than the number, because the
 * number is the shot's and there is more than one legal rung. What must never
 * return is a size the composer owns by itself.
 */

const composer = readFileSync("lib/projects/reference-sheet.ts", "utf8");
const stage = readFileSync("lib/projects/render-stage-server.ts", "utf8");

/** Strip comments — this codebase explains itself at length, and a source-text
 *  scanner that reads prose as code has produced five false findings here. */
const code = (s) =>
  s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

test("the composer owns no canvas size of its own", () => {
  const body = code(composer);
  // It must take the geometry, not declare it.
  assert.match(body, /geometry:\s*ReferenceSheetGeometry/);
  // The retired constants and their lineage must not come back as literals.
  for (const dead of ["1536", "896", "768", "448"]) {
    assert.doesNotMatch(
      body,
      new RegExp(`(SHEET_W|SHEET_H)\\s*=\\s*${dead}`),
      `the composer re-declared a canvas constant (${dead})`,
    );
  }
});

test("one ltxClipDims call feeds both the sheet and the latent", () => {
  const body = code(stage);
  // Exactly one computation. Two calls is how they drift apart.
  const calls = body.match(/ltxClipDims\(/g) ?? [];
  assert.equal(
    calls.length,
    1,
    "the render stage must compute the clip geometry ONCE and pass it to both",
  );
  // And that one result must reach the composer.
  assert.match(body, /composeReferenceSheet\([\s\S]{0,200}?referenceGeometry/);
  assert.match(body, /\.\.\.referenceGeometry/);
});
