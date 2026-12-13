/**
 * THE NEGATION RETAKE: propose, verify, and never trust the writer.
 *
 * §8bb measured that asking the Director to phrase positively takes it from 18
 * advisory hits to 12 across six bound prompts, and no further — the piece was
 * about silence and a 4B writer expresses absence by negating. `hue-revision`
 * hit the identical wall ("the writer's brief forbids hue and a 4B writer names
 * it anyway") and answered it by verifying in code. This is that answer for
 * negations, and these tests hold the two properties that make it worth having:
 *
 *   1. a rewrite that STILL negates is refused, however plausible it reads;
 *   2. nothing is written that the artist did not accept, and nothing is
 *      written against a panel that moved underneath it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const {
  parseNegationRevision,
  negationRevisionRefusal,
  negationRevisionTargets,
  parseNegationApplyBody,
  NEGATION_REVISION_FIELDS,
} = await import("@/lib/projects/negation-revision");

const MAX = 2000;
const BEFORE = "A single sodium lamp stands dark, its glow extinguished. The sky above is deep black with no stars.";

test("a good positive rewrite is accepted", () => {
  const out = parseNegationRevision(
    { text: "A single sodium lamp stands dark, its glow extinguished. The sky above is a deep unbroken black." },
    { text: BEFORE, maxChars: MAX },
  );
  assert.ok("text" in out, `refused a correct rewrite: ${JSON.stringify(out)}`);
});

test("a rewrite that still negates is REFUSED — the whole point of verifying", () => {
  /*
   * The writer's most common miss: it moves the words around and keeps the
   * negation. If this passed, the pass would launder the fault instead of
   * fixing it, which is worse than not running.
   */
  /* Each is close to the original's length, so the LENGTH floor cannot be what
     refuses them — the negation check has to be the thing that fires. */
  for (const still of [
    "A single sodium lamp stands dark, its glow extinguished. Above it there are no stars at all.",
    "A single sodium lamp stands dark, its glow gone. The sky above has never once shown a star.",
    "A single sodium lamp stands dark, its glow extinguished, beneath a sky without any stars.",
  ]) {
    const out = parseNegationRevision({ text: still }, { text: BEFORE, maxChars: MAX });
    assert.ok("refused" in out, `accepted a rewrite that still negates: ${still}`);
    assert.match(out.refused, /still says what is not there/);
  }
});

test("a gutted field is refused, and so is an unchanged one", () => {
  assert.match(parseNegationRevision({ text: "A lamp." }, { text: BEFORE, maxChars: MAX }).refused, /gutted/);
  assert.match(parseNegationRevision({ text: BEFORE }, { text: BEFORE, maxChars: MAX }).refused, /unchanged/);
  assert.match(parseNegationRevision({ text: "" }, { text: BEFORE, maxChars: MAX }).refused, /empty/);
  assert.match(parseNegationRevision({ nope: 1 }, { text: BEFORE, maxChars: MAX }).refused, /no text/);
});

test("a rewrite that smuggles in a camera word is refused", () => {
  const out = parseNegationRevision(
    { text: "A single sodium lamp stands dark under a deep unbroken black sky as the camera pushes in." },
    { text: BEFORE, maxChars: MAX },
  );
  assert.ok("refused" in out);
  assert.match(out.refused, /names the camera/);
});

test("it targets BOTH bound fields, because motion is the worse offender", () => {
  /*
   * `sketchPrompt` composes into the keyframe prompt; `motion` goes to the clip
   * lane, which is the one running at cfg 1 where the negative channel is dead.
   * The measurement found motion reading "No movement", "not pulse", "No
   * change", so a pass that only cleaned picture words would miss the half that
   * matters most.
   */
  assert.deepEqual(NEGATION_REVISION_FIELDS.map((f) => f.key), ["sketchPrompt", "motion"]);
  const targets = negationRevisionTargets([
    { id: "p1", beat: "Vigil", sceneNumber: 1, sketchPrompt: "A clean console, lit evenly.", motion: "No movement at all." },
    { id: "p2", beat: "Fade", sceneNumber: 1, sketchPrompt: "The sky has no stars.", motion: "The light creeps across the wall." },
    { id: "p3", beat: "Clean", sceneNumber: 2, sketchPrompt: "Bare concrete, warm light.", motion: "The framing holds steady." },
  ]);
  assert.deepEqual(
    targets.map((t) => `${t.panel.id}:${t.field.key}`).sort(),
    ["p1:motion", "p2:sketchPrompt"],
    "it must catch a negation in EITHER field and leave clean panels alone",
  );
});

test("a panel that moved under the reviser is refused, not overwritten", () => {
  const panel = { id: "p1", beat: "Vigil", sceneNumber: 1, sketchPrompt: "The artist has since rewritten this.", motion: "" };
  const refusal = negationRevisionRefusal(panel, {
    field: "sketchPrompt",
    before: "The sky has no stars.",
    after: "The sky is a deep unbroken black.",
  });
  assert.ok(refusal, "a stale rewrite must be refused");
  assert.match(refusal, /changed after the reviser read them/);
});

test("the reviser's own verification is re-run at write time, not just at propose time", () => {
  /*
   * The apply route takes what the CLIENT sends. If it trusted that, a caller
   * could post any text at all under the cover of an accepted proposal.
   */
  const panel = { id: "p1", beat: "Vigil", sceneNumber: 1, sketchPrompt: "The sky has no stars.", motion: "" };
  const refusal = negationRevisionRefusal(panel, {
    field: "sketchPrompt",
    before: "The sky has no stars.",
    after: "The sky still has no stars whatsoever.",
  });
  assert.ok(refusal, "a negating rewrite must be refused at write time too");
  assert.match(refusal, /the rewrite was refused/);
});

test("the apply body must name a real field", () => {
  const bad = parseNegationApplyBody({ changes: [{ panelId: "p1", field: "beat", before: "a", after: "b" }] });
  assert.ok("error" in bad, "an arbitrary field name must not be writable");
  assert.match(bad.error, /needs a field of sketchPrompt or motion/);
  const good = parseNegationApplyBody({ changes: [{ panelId: "p1", field: "motion", before: "No movement.", after: "The framing holds steady." }] });
  assert.ok("changes" in good, `refused a well-formed body: ${JSON.stringify(good)}`);
});

test("the board-level amplifier is targeted too, and only proposed", async () => {
  /*
   * THE AMPLIFIER. styleContract fields are board-level, so one negation there
   * composes into EVERY shot: measured 2026-09-21, a single `staging` clause
   * reading "with no shadow" reached four of six bound prompts, and after the
   * PANELS were cleaned the style contract's own "no movement, no sound" was
   * still arriving in all six. A pass that only cleaned panels would leave the
   * larger source untouched.
   *
   * There is deliberately no apply path for these — the style contract is the
   * artist's look, and this pass offers words rather than writing them.
   */
  const { negationStyleTargets, NEGATION_REVISION_STYLE_FIELDS } =
    await import("@/lib/projects/negation-revision");
  assert.deepEqual(NEGATION_REVISION_STYLE_FIELDS.map((f) => f.key), ["world", "staging", "light", "filmLook"]);
  const targets = negationStyleTargets({
    world: "a control room, beyond it empty streets, no movement, no sound",
    staging: "the engineer stands centered, facing the receiver panel",
    light: "cold blue from ceiling panels",
    filmLook: "16mm, high contrast, static, no motion blur",
  });
  assert.deepEqual(
    targets.map((t) => t.field.key).sort(),
    ["filmLook", "world"],
    "it must catch the negating look fields and leave the clean ones alone",
  );
  assert.deepEqual(negationStyleTargets(null), [], "no contract is not a fault");
  assert.deepEqual(negationStyleTargets({ world: "", staging: "   " }), [], "empty fields are not faults");
});
