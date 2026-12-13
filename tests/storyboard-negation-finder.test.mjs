/**
 * THE DIRECTOR WRITES NEGATIONS, AND A NEGATION IS THE THING ITSELF.
 *
 * On this stack a negation in a positive prompt is simply the word, present.
 * At cfg 1 there is no negative channel; node 1008 of the two-stage template
 * was proven dead BY RENDER, output pixel-identical filled or empty (§8w, §8ad,
 * §8ar). "no people" put a figure into a clean plate at the same seed that
 * positive phrasing left empty.
 *
 * MEASURED ON THE DIRECTOR, 2026-09-21. One real brief, driven end to end:
 * brief -> bible -> directions -> choose -> panels -> build. All SIX bound shot
 * prompts tripped this repo's own advisories — 18 hits. "no shadow" reached
 * four of them from ONE board-level `staging` clause, and the motion fields,
 * which go to the lane actually running at cfg 1, read "No movement", "not
 * pulse", "No change".
 *
 * Adding the rule to every brain prompt that writes such text did NOT fix it:
 * a re-run produced eight hits. The piece was about silence, and the writer
 * expresses absence by negating. That is the same failure `hue-revision` already
 * records — "the writer's brief forbids hue and a 4B writer names it anyway" —
 * and it was solved there by VERIFYING IN CODE. This is the finder for that.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { storyboardNegationWordsIn } = await import("@/lib/projects/storyboard-style-contract");

test("it finds the negations the Director actually wrote", () => {
  /* Every string here is verbatim from a real generation on 2026-09-21. */
  const real = [
    "the engineer stands centered, one foot slightly forward; in the streets, he moves slowly with no shadow",
    "The transmitter tower glows with a single steady red pulse, no wires, no figures.",
    "No wind, no motion.",
    "The light spreads only to the metal surface, no wires visible.",
    "the transmitter holds, no movement in the frame",
    "the dish is still, without movement",
    "a city that no longer listens",
  ];
  for (const text of real) {
    assert.ok(
      storyboardNegationWordsIn(text).length > 0,
      `missed a negation the Director really wrote: ${text}`,
    );
  }
});

test("it reports the phrase, so a producer can find it in the sentence", () => {
  const found = storyboardNegationWordsIn("he moves slowly with no shadow, facing away");
  assert.ok(found.some((f) => f.includes("no shadow")), `unhelpful report: ${found.join(" | ")}`);
});

test("ordinary prose does not trip it", () => {
  /*
   * THE FAILURE MODE THAT MATTERS MOST. An advisory firing on normal writing is
   * one an artist learns to dismiss within a day, which costs the rules that do
   * matter — the same reason `storyboardCameraWordsIn` scrubs "turned to
   * camera" before it searches. Each line below is prose a Director would
   * legitimately write.
   */
  const innocent = [
    "The north wall is bare concrete and the light is even.",
    "A note sits on the console beside the microphone.",
    "Now the transmitter hums and the dial glows amber.",
    "Nothing but static, then a voice.",
    "He notices the needle move.",
    "The nose of the aircraft fills the frame.",
    "Noise rises from the street below.",
    "A normal evening, the room quiet and warm.",
    "The novel sits face down on the desk.",
  ];
  const tripped = innocent.filter((line) => storyboardNegationWordsIn(line).length > 0);
  assert.deepEqual(tripped, [], `fired on ordinary prose:\n  ${tripped.join("\n  ")}`);
});

test("positive rewrites of the same intent come back clean", () => {
  /*
   * The point is not to ban a word, it is to get the picture stated. These are
   * the phrasings the prompt rule now asks for, and they must pass — otherwise
   * the finder would flag the fix as well as the fault.
   */
  const rewritten = [
    "the street runs away deserted, bare wet asphalt under the lamps",
    "he stays where he stands",
    "the air hangs still over the water",
    "clean, unbroken concrete underfoot",
  ];
  for (const text of rewritten) {
    assert.deepEqual(
      storyboardNegationWordsIn(text),
      [],
      `flagged a correct positive rewrite: ${text}`,
    );
  }
});

test("it is not fooled by case or by a sentence opening on it", () => {
  assert.ok(storyboardNegationWordsIn("No sound reaches the room.").length > 0);
  assert.ok(storyboardNegationWordsIn("NEVER a light in the window.").length > 0);
});

/**
 * THE VOCABULARY THIS REPO TELLS THE WRITER TO USE MUST SURVIVE ITS OWN RULES.
 *
 * Found the hard way on 2026-09-21. The positive-phrasing rule offered "the
 * framing holds steady" as the way to ask for stillness, and it went into three
 * brain prompts. It came back in a real generation, reached a bound motion
 * prompt, and tripped `camera-elsewhere` — the advisory that exists because the
 * storyboard panel's camera is a SEPARATE control and a camera sentence in the
 * motion box fights it.
 *
 * So one rule of mine was recommending exactly what another forbade. That is
 * the same class of defect as an advisory firing on the repo's own
 * best-known-good phrasing, which `storyboardCameraWordsIn` scrubs for by name.
 * Stillness in a motion field has to be what the SUBJECT does.
 */
test("every phrasing the brain prompts recommend passes this repo's own advisories", async () => {
  const { applyAdvisories, COMPOSITION_RULES, SUBJECT_MOTION_RULES } =
    await import("@/lib/projects/prompt-advisories");
  const { readFileSync } = await import("node:fs");

  /* The phrasings the shipped prompts offer as the positive way to say it. */
  const RECOMMENDED = [
    "clean, unbroken concrete",
    "the street runs away deserted",
    "the air hangs still",
    "he stays where he stands",
    "the water lies flat",
    "the dust settles",
    "a deep unbroken black",
  ];

  const prompts = readFileSync(new URL("../lib/brain/prompts.ts", import.meta.url), "utf8");
  for (const phrase of RECOMMENDED) {
    assert.ok(
      prompts.includes(phrase),
      `the prompts no longer recommend "${phrase}" — re-check this list against what they now say`,
    );
    for (const [name, rules] of [["composition", COMPOSITION_RULES], ["motion", SUBJECT_MOTION_RULES]]) {
      const hits = applyAdvisories(phrase, rules).map((a) => `${a.code} on "${a.match}"`);
      assert.deepEqual(
        hits, [],
        `the prompts recommend "${phrase}" and the ${name} rules flag it: ${hits.join(", ")}`,
      );
    }
  }
});

test("and the phrasing that caused it stays caught, so the lesson cannot quietly revert", async () => {
  const { applyAdvisories, SUBJECT_MOTION_RULES } = await import("@/lib/projects/prompt-advisories");
  const hits = applyAdvisories("the framing holds steady and the light stays even", SUBJECT_MOTION_RULES);
  assert.ok(
    hits.some((a) => a.code === "camera-elsewhere"),
    "a motion box whose camera is a separate control must still refuse framing sentences",
  );
});
