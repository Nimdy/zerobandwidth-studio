/**
 * THE MEASURED ADVISORIES, ON THE BOARD.
 *
 * `prompt-advisories.ts` exists because a rule in a file protects nobody at the
 * moment they are typing — its own header says so, and the proof is that
 * AGENTS.md carried the negation rule from the morning of 2026-09-20 and the
 * same session wrote two negations into a shot plan that afternoon.
 *
 * It then shipped on two surfaces, and the storyboard panel editor — the box a
 * producer boards an entire film in — was not one of them. So the rules were
 * absent from the surface with the most typing on it.
 *
 * This mounts the real component and asserts the BEHAVIOUR: type a sentence
 * measured to produce a defect, and the finding appears; type the shot the
 * owner kept, and nothing does. It does not assert that the file mentions
 * `applyAdvisories` — a test that asserts a sentence rather than a behaviour
 * locks in whichever answer was true the day it was typed (AGENTS.md), and this
 * module has already been bitten by exactly that twice.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedText } from "./component-runtime.mjs";

const MODULE = "@/components/storyboard/storyboard-panel-editor";

const panel = (over = {}) => ({
  id: "panel-adv-1",
  sceneNumber: 1,
  beat: "the underpass",
  sketchPrompt: "",
  motion: "",
  camera: "static",
  shotSize: "medium",
  subjectPlacement: "centre",
  subjectPosture: "facing-camera",
  subjectArrows: [],
  holdSeconds: 5,
  ...over,
});

async function editor(context, over) {
  context.mock.method(globalThis, "fetch", async () => Response.json({}));
  const runtime = await componentRuntime({ clientModules: [MODULE] });
  const { StoryboardPanelEditor } = await runtime.load(MODULE);
  context.after(() => runtime.dispose());
  return renderedText(runtime.render(StoryboardPanelEditor, {
    projectId: "p-adv",
    panel: panel(over),
    styleContract: null,
    sketchFidelity: "sketch",
    sketchMedium: "pencil",
    sceneSetting: "an underpass at night",
    onClose() {},
    onBoardChanged() {},
    onPanelSettled() {},
  }));
}

test("a negation typed into the board's motion box is flagged where it is typed", async (context) => {
  /*
   * The exact sentence from §8ad. At cfg 1 both CFGGuiders take positive and
   * negative from the same conditioning, so the negation is simply the word,
   * present in the prompt — it rendered the body it excluded.
   */
  const text = await editor(context, { motion: "His actual body is not in frame." });
  assert.match(text, /no negative channel/i, "the negation rule reaches the board's motion box");
});

test("camera equipment in the board's motion box is flagged", async (context) => {
  /*
   * §8t: "Locked-off tripod shot." drew a literal tripod into two empty-room
   * shots, because with no character present the equipment noun became the
   * subject. The Motion field's hint already says to leave the camera out; this
   * is the hint with a measurement behind it.
   */
  const text = await editor(context, { motion: "Locked-off tripod shot." });
  assert.match(text, /gets drawn into the frame/i, "the equipment rule reaches the board");
});

test("the sketch box gets the COMPOSITION rules, which are a different set", async (context) => {
  /*
   * §8ag: naming a transformed copy of the subject renders it as an ADDITIONAL
   * figure — the man, his reflection, and a disembodied pair of legs, in every
   * frame. That is a composition problem and deliberately not a motion one, so
   * it must fire on the sketch box and the split must be real rather than both
   * boxes sharing one list.
   */
  const text = await editor(context, { sketchPrompt: "The upside-down reflection of him in the water." });
  assert.match(text, /SECOND figure/i, "the composition rules reach the sketch box");
});

test("picking a move that was measured failing says so, at the picker", async (context) => {
  /*
   * §8an/§8ap: every live camera phrase was rendered from two different openings
   * with everything else held, and nine of eleven arrived as the same pull-back
   * regardless of what they asked for. "Lateral tracking" retreats straight
   * backwards; that is measured, and the producer is entitled to know it while
   * choosing rather than after the clip.
   *
   * The precedent is the posture note directly above it in the same panel,
   * which states an identity cost "where the choice is made rather than
   * discovered in a score afterwards".
   */
  const text = await editor(context, { camera: "lateral-tracking" });
  assert.match(text, /arrived as a pull-back/i, "says what it actually did");
  assert.match(text, /0\.1[78]/, "quotes what it measured");
  assert.match(text, /naming something actually in this shot/i, "and says what to do instead (\u00a78as)");
});

test("a move that does what it says gets no note, so the notes stay worth reading", async (context) => {
  /*
   * The half that keeps this from being wallpaper. push-in executes — it is the
   * magnitude that is uncontrolled, not the direction — so it must stay silent
   * here, as must the default.
   */
  for (const camera of ["push-in", "static"]) {
    const text = await editor(context, { camera });
    assert.doesNotMatch(text, /arrived as a pull-back/i, camera);
    assert.doesNotMatch(text, /no longer in the frame at the end/i, camera);
  }
});

test("a clean panel shows no advisory at all", async (context) => {
  /*
   * The half that decides whether any of this survives contact with a producer.
   * An advisory that fires on ordinary work gets dismissed within a day and
   * takes the rules that matter with it, so these are sentences that produced
   * shots the owner kept.
   */
  const text = await editor(context, {
    sketchPrompt: "He stands between the pillars, seen from the waist up, the wet road running away in front of him.",
    motion: "He shifts his weight and holds the look.",
  });
  assert.doesNotMatch(text, /no negative channel|gets drawn into the frame|SECOND figure|reads as slow motion/i);
});
