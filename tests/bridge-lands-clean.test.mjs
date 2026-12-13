/**
 * THE BRIDGE MUST LAND CLEANLY — no frozen tail, no soft last second (2026-09-23).
 *
 * `ltx25-i2v-bridge` exists to make a clip END on a known picture (§8at, §8bq:
 * it lands inside 1% of the target framing). Two divergences from the vendor's
 * own flf2v graph undermined exactly that, and both were found by diffing our
 * executing template against the blueprint node by node rather than by any test
 * going red.
 *
 *   1. THE FROZEN TAIL. The vendor drops the last eight decoded frames —
 *      `VHS_SelectImages {indexes: "0:-8"}` between `VAEDecodeTiled` and
 *      `CreateVideo`. Its single-start-frame sibling has no such node, so the
 *      trim belongs to the two-image insert specifically. Ours went straight
 *      from decode to CreateVideo, so every bridge take ended with nine frozen
 *      frames. Worse than a static tail in isolation: §8bq wires the end frame
 *      to the NEXT shot's keyframe, so the following clip OPENS on that same
 *      picture and the audience sees one frame about ten times — roughly 0.42 s
 *      of stillness sitting precisely at the hand-off the lane was built to make
 *      continuous. `VHS_SelectImages` is not installed here; `ImageFromBatch`
 *      expresses the same selection as [0, n-8).
 *
 *   2. THE SOFT LANDING. The template carries the vendor's 1536 on BOTH resizes
 *      (nodes 1010 and 1210) and the vendor treats the two images identically.
 *      Our lane bound only node 1010 to the render's own longest side, so at the
 *      shipped budget the opening frame passed through untouched while the frame
 *      the clip LANDS on was lanczos-downsampled to 1536, JPEG-simulated at that
 *      reduced size and upsampled back. Right composition, visibly softer.
 *
 * Both assertions read the SHIPPED TEMPLATE and the SLOT MAP, not prose.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const BRIDGE = new URL("../templates/ltx25-i2v-bridge.json", import.meta.url);
const graph = JSON.parse(await readFile(BRIDGE, "utf8"));

const { LTX25_I2V_BRIDGE_SLOT_PATHS, LTX25_I2V_BRIDGE_DECLARED_SLOTS } =
  await import("@/lib/comfy/ltx25-i2v-bridge-package");

test("the decoded frames reach CreateVideo through a trim, not directly", () => {
  const create = graph["1029"];
  assert.equal(create.class_type, "CreateVideo");
  const [trimId] = create.inputs.images;
  assert.notEqual(trimId, "1030", "CreateVideo must not consume the decoder directly — that is the frozen tail");
  const trim = graph[trimId];
  assert.equal(trim.class_type, "ImageFromBatch");
  assert.deepEqual(trim.inputs.image, ["1030", 0], "the trim must consume the decoder");
  assert.equal(trim.inputs.batch_index, 0, "the trim keeps the head of the take, not an arbitrary window");
});

test("the trim drops exactly the eight frames the vendor drops, derived from the frame count", () => {
  const trimId = graph["1029"].inputs.images[0];
  const [lengthId, lengthSlot] = graph[trimId].inputs.length;
  const expr = graph[lengthId];
  assert.equal(expr.class_type, "ComfyMathExpression");
  /* Eight, because the vendor's `0:-8` drops eight. A literal frame count here
   * would be wrong at every duration but one — it has to come from the same
   * 8k+1 expression the latent length does. */
  assert.match(expr.inputs.expression, /a\s*-\s*8/);
  assert.deepEqual(expr.inputs["values.a"], ["1009", 0], "the length must derive from the graph's own frame count");
  assert.equal(graph["1009"].class_type, "PrimitiveInt");
  assert.deepEqual(graph["1009"].inputs.value, ["1013", 1], "…which is the 8k+1 expression");
  assert.equal(graph["1013"].inputs.expression, "1 + floor(a*b/8)*8");
  /* ComfyMathExpression returns [FLOAT, INT, BOOLEAN]; an INT is required here. */
  assert.equal(lengthSlot, 1, "ImageFromBatch.length must take the INT output, not the FLOAT");
});

test("both frames are resized by the same bound value, so the landing is as sharp as the opening", () => {
  const start = LTX25_I2V_BRIDGE_SLOT_PATHS.referenceLongestSide;
  const end = LTX25_I2V_BRIDGE_SLOT_PATHS.endReferenceLongestSide;
  assert.ok(start, "the START frame's resize must be bound");
  assert.ok(end, "the END frame's resize must be bound — unbound is how it stayed at 1536");
  assert.notDeepEqual(start, end, "they are different nodes");
  assert.equal(end[0], "1210", "the end resize is node 1210");
  assert.equal(start[2], end[2], "both bind the same input name");
  /* And the template's at-rest values agree with the vendor, who uses one number. */
  assert.equal(graph["1010"].inputs["resize_type.longer_size"], graph["1210"].inputs["resize_type.longer_size"]);
  assert.equal(graph["1010"].class_type, graph["1210"].class_type);
});

test("the end resize is a declared slot, so a compile that omits it is refused rather than silently 1536", () => {
  const slot = LTX25_I2V_BRIDGE_DECLARED_SLOTS.find((s) => s.id === "endReferenceLongestSide");
  assert.ok(slot, "an unbound path is a dead slot; a declared one is checked at compile");
  assert.deepEqual([...slot.path], ["1210", "inputs", "resize_type.longer_size"]);
  assert.equal(slot.valueKind, "integer", "same kind as its sibling referenceLongestSide");
});
