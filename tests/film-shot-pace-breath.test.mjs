import { test } from "node:test";
import assert from "node:assert/strict";

const { filmShotRenderFindings, paceWordIn, breathWordIn, idleWordIn, FILM_SHOT_WORD_RULES } = await import("@/lib/projects/planning/film-shot-render-checks");

const material = { places: [{ id: "p", furniture: ["far ledge"] }], props: { props: [] } };
const proposal = (visual) => ({
  plan: { shots: [{ visual: { placeId: "p", facetId: null, props: [], words: "She stands on the stone path.", ...visual, motion: { subject: null, envStems: [], move: "push-in", destination: null, ...visual.motion } } }] },
  preview: { notes: [], shots: [{ stillInstruction: visual.words ?? "She stands on the stone path." }] },
});
const codes = (findings, code) => findings.filter((row) => row.code === code);

test("a speed on her motion line blocks the shot list, so the Director writes the line again (owner's film, shot 10)", () => {
  const [pace, ...more] = codes(filmShotRenderFindings(proposal({ motion: { subject: "She walks slowly, moving toward the far ledge." } }), material), "PACE");
  assert.equal(more.length, 0);
  assert.equal(pace.severity, "block");
  assert.equal(pace.severity, FILM_SHOT_WORD_RULES.PACE.severity);
  assert.equal(pace.path, "shots[0].visual.motion.subject");
  assert.equal(pace.match, "slowly");
  for (const line of ["She runs fast along the shore.", "She turns quickly toward the gate.", "She hurries briskly up the steps."]) {
    assert.ok(paceWordIn(line), line);
    assert.equal(codes(filmShotRenderFindings(proposal({ motion: { subject: line } }), material), "PACE").length, 1, line);
  }
});

test("a world line may keep its speed, and an action without one passes", () => {
  const findings = filmShotRenderFindings(proposal({ motion: { subject: "She walks along the stone path toward the far ledge.", envStems: ["Snow drifts slowly across the water."] } }), material);
  assert.deepEqual(codes(findings, "PACE"), []);
  /* Whole words only: "breakfast" and "steadfast" are not speeds. */
  assert.equal(paceWordIn("She sets down the breakfast tray, steadfast."), null);
});

test("breathing blocks wherever a shot's words carry it (owner's film, shot 15)", () => {
  const findings = filmShotRenderFindings(proposal({ words: "Her breath hangs in the cold air.", motion: { subject: "She breathes in and turns toward the far ledge." } }), material);
  const breath = codes(findings, "BREATH");
  assert.deepEqual(breath.map((row) => [row.path, row.match]), [["shots[0].visual.words", "breath"], ["shots[0].visual.motion.subject", "breathes"]]);
  assert.ok(breath.every((row) => row.severity === "block"));
  assert.equal(breathWordIn("She walks past the breathtaking falls."), null);
});

test("a line where she only watches blocks; one where she walks or acts on the place passes (owner's film, shot 15)", () => {
  const [idle, ...more] = codes(filmShotRenderFindings(proposal({ motion: { subject: "She pauses, listening to the falling silence." } }), material), "IDLE");
  assert.equal(more.length, 0);
  assert.equal(idle.severity, "block");
  assert.equal(idle.severity, FILM_SHOT_WORD_RULES.IDLE.severity);
  assert.equal(idle.path, "shots[0].visual.motion.subject");
  assert.equal(idle.match, "pauses");
  for (const line of ["She stands at the edge of the lake, gazing at the falls.", "She waits by the gate.", "She looks up at the cabin as snow falls around her."]) {
    assert.ok(idleWordIn(line), line);
  }
  for (const line of [
    "She walks along the stone path toward the far ledge.",
    "She kneels and brushes the snow from a rock, looking up toward the falls.",
    "She skips a flat stone across the water and watches it sink.",
    "She climbs over the jagged stone along the pass.",
  ]) {
    assert.equal(idleWordIn(line), null, line);
    assert.deepEqual(codes(filmShotRenderFindings(proposal({ motion: { subject: line } }), material), "IDLE"), [], line);
  }
  /* Nouns that look like verbs do not excuse a watcher: the leaves, the pass, the light. */
  assert.equal(idleWordIn("She stands among the falling leaves at the top of the pass as the light fades."), "stands");
  /* A world line is not a person. */
  assert.deepEqual(codes(filmShotRenderFindings(proposal({ motion: { subject: "She walks to the shore.", envStems: ["The lake rests under the mist."] } }), material), "IDLE"), []);
});
