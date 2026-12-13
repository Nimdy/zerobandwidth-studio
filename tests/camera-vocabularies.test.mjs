/**
 * NO SHIPPED CAMERA STRING ASKS FOR STILLNESS, IN ANY REGISTRY.
 *
 * This guard exists because the same defect was found in FOUR separate places
 * on one day (2026-09-20), each fixed without noticing the others:
 *
 *   presets.ts CAMERA_MOVES                  "Locked-off tripod shot."
 *   STORYBOARD_CAMERA_MOVES static-sway      "The camera holds its framing throughout."
 *   STORYBOARD_CAMERA_MOVES static-morph     the same
 *   prompt-authorship.ts, the DEFAULT        "The camera remains static."
 *   ltx-guided-prompt.tsx Handheld chip      "The camera holds the framing with..."
 *
 * Each was written by someone who knew the shot should not move, and each asked
 * for it in words §8r measured: "holds its framing" held FIVE TIMES IN TWELVE
 * across twenty-two clips and drifted 0.43x to 1.62x in BOTH directions, so it
 * is not even a bias to correct for. A controlled replication held two in five.
 * The model is trained to move the camera; naming a small move and bounding it
 * is the only thing found that holds a frame (0.97x, §8af).
 *
 * Fixing five call sites does not stop a sixth. This does.
 *
 * It asserts across registries rather than within one, because that is exactly
 * how the defect survived: each registry was internally consistent and looked
 * fine on its own.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const PRESETS = await import("@/lib/projects/presets");
const BOARD = await import("@/lib/projects/storyboard-board-types");

/**
 * Asking for stillness. NOT a general "camera" ban — naming a move is the whole
 * point, and `HELD_FRAMING_PHRASE` itself opens with "Handheld camera".
 */
const ASKS_FOR_STILLNESS = [
  /\bremains? static\b/i,
  /\bholds? (?:its|the) framing\b/i,
  /\blocked[- ]off\b/i,
  /\bstays? still\b/i,
  /\bdoes not move\b/i,
  /\bno camera movement\b/i,
  /\bmotionless camera\b/i,
];

const shipped = () => [
  ...PRESETS.CAMERA_MOVES.map((m) => ({ where: `CAMERA_MOVES.${m.id || "(auto)"}`, text: m.prompt })),
  ...BOARD.STORYBOARD_CAMERA_MOVES.map((m) => ({
    where: `STORYBOARD_CAMERA_MOVES.${m.id}`,
    text: m.clipPhrase ?? "",
  })),
];

test("no camera string in any shipped registry asks the model to hold still", () => {
  for (const { where, text } of shipped()) {
    for (const pattern of ASKS_FOR_STILLNESS) {
      assert.doesNotMatch(
        text,
        pattern,
        `${where} asks for stillness (${pattern}), which §8r measured at 5 of 12: "${text}"`,
      );
    }
  }
});

test("every registry that wants a held framing quotes the ONE measured constant", () => {
  /*
   * Identity, not resemblance. The measurement is of those exact words, and a
   * retyped copy is how wording drifts apart across registries — which is why
   * the constant was extracted in the first place, after finding it typed out
   * by hand in four places.
   */
  const held = shipped().filter(({ text }) => /\bhandheld\b/i.test(text));
  assert.ok(held.length >= 3, "the held-framing answer should appear in more than one registry");
  for (const { where, text } of held) {
    assert.equal(
      text,
      PRESETS.HELD_FRAMING_PHRASE,
      `${where} paraphrases the measured sentence instead of quoting it`,
    );
  }
});

test("a locked-off intent emits nothing rather than a sentence asking for it", () => {
  /*
   * The board's `static` is the one entry allowed to contribute no camera text
   * at all, and that null is load-bearing: emitting NO sentence is a different
   * and better thing than emitting one that asks for something the model does
   * not do. If this ever becomes a string, it has to pass the first test here.
   */
  const spec = BOARD.STORYBOARD_CAMERA_MOVES.find((m) => m.id === "static");
  assert.equal(spec.clipPhrase, null);
});
