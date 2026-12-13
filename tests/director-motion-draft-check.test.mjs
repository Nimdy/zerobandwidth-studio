/**
 * r12 (owner, 2026-11-29): the motion specialist's draft is held to what the artist asked. "She was moving too fast. Slow her
 * down and keep the camera stationary." failed three times on the r11 journey: the saved pace copied, a camera move added.
 * The schema comes from the reading, the exact fields are checked, and a failure is never offered as satisfying the request.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const check = await import("@/lib/director/motion-draft-check");
const field = (text) => ({ mode: "text", text });
const SAVED = "She walks slowly along the wall toward the end of it, at a calm, steady pace.";
const draft = (over = {}) => ({ initialFraming: { mode: "source-owned" }, action: field("She takes small, unhurried steps and reaches only the middle of the wall by the end."),
  interaction: { mode: "not-applicable" }, performance: { mode: "not-applicable" }, camera: { mode: "static" }, audio: { mode: "not-applicable" }, atmosphere: { mode: "source-owned" }, ...over });

test("the schema admits only the camera the request allows", () => {
  const camera = (asked, saved = null) => check.directorMotionDraftSchemaFor(asked, saved).properties.motionProposal.properties.fields.properties.camera;
  assert.deepEqual(camera({ camera: "still" }).properties.mode, { const: "static" }, "held still: static only");
  assert.equal(camera({ camera: "unspecified" }).properties.mode.const, "static", "not asked, nothing saved: static only");
  assert.deepEqual(camera({ camera: "unspecified" }, "The view drifts toward the door.").anyOf.map(row => row.properties.mode.const), ["static", "text"]);
  assert.deepEqual(camera({ camera: "unspecified" }, "The view drifts toward the door.").anyOf[1].properties.text, { const: "The view drifts toward the door." }, "only the saved wording");
  assert.equal(camera({ camera: "move" }).anyOf.length, 2, "a requested move may be written");
  assert.ok(check.directorMotionDraftSchemaFor(null, null).properties.motionProposal.properties.fields.properties.camera.anyOf, "the typed path keeps its schema");
});

test("the exact draft is checked: camera against a held request, unasked moves, repeats and an unchanged pace", () => {
  const run = (fields, asked, motionPrompt) => check.directorMotionDraftChecks({ fields, motionPrompt: motionPrompt ?? [fields.action, fields.performance, fields.camera].filter(row => row.mode === "text").map(row => row.text).join(" "), saved: SAVED, savedCamera: null, asked });
  assert.deepEqual(run(draft(), { camera: "still", pace: "slower" }), [], "the corrected draft passes");
  /* The r11 journey's draft, field for field. */
  const journey = draft({ action: field(SAVED), interaction: field("The young woman walks along a long pale stone wall past a wooden door."), performance: field(SAVED), camera: field("The camera follows her movement along the wall.") });
  assert.deepEqual(run(journey, { camera: "still", pace: "slower" }), ["the camera moves although you asked for it to stay still",
    "it says the same sentence twice", "it keeps the saved wording that sets her current pace, so nothing makes the movement slower"]);
  assert.deepEqual(run(draft({ camera: field("The view follows her.") }), { pace: "slower" }), ["it adds a camera move you did not ask for"]);
  assert.deepEqual(run(draft({ camera: field("The view follows her.") }), { camera: "move", pace: "slower" }), [], "a requested move is not a finding");
  assert.deepEqual(run(draft(), { camera: "move", pace: "slower" }), ["it does not write the camera move you asked for"], "an asked move must be written (review M5)");
  /* Live r12: the rewrite put a mode's name in as text, and it would have reached the renderer as words. */
  assert.deepEqual(run(draft({ interaction: field("not-applicable") }), { pace: "slower" }), ["a field holds a placeholder instead of words"]);
});

test("the meaning check's requirements, its answer and the verdict", () => {
  assert.deepEqual(check.directorMotionRequirements({ changes: ["slow her walk"], keep: ["the opening image"], camera: "still", pace: "slower" }),
    { changes: ["slow her walk", "the movement the artist asked about is slower than in the saved instruction"], keeps: ["the opening image"] }, "the camera is checked from the field, not by the model");
  const words = check.directorMotionVerifyMessages({ saved: SAVED, proposed: "She takes small steps.", asked: { pace: "slower", camera: "still" } }).map(row => row.content).join("\n");
  assert.match(words, /SAVED instruction: "She walks slowly/);
  assert.match(words, /You judge the WORDS only/);
  const model = check.parseDirectorMotionVerification(JSON.stringify({ changes: [{ asked: "slower", addressed: true, how: "small, unhurried steps" }], keeps: [{ asked: "camera still", kept: true, how: "static" }], contradictions: [] }));
  assert.equal(check.directorMotionDraftVerdict([], model, null, "rp").verdict, "satisfies");
  assert.equal(check.directorMotionDraftVerdict(["it says the same sentence twice"], model, null, "rp").verdict, "fails", "a deterministic finding fails whatever the model says");
  const unmet = check.parseDirectorMotionVerification(JSON.stringify({ changes: [{ asked: "slower", addressed: false, how: "repeats 'walks slowly'" }], keeps: [], contradictions: [] }));
  const failed = check.directorMotionDraftVerdict([], unmet, null, "rp");
  assert.equal(failed.verdict, "fails");
  assert.deepEqual(check.directorMotionDraftFailures(failed), ["it does not make this change: slower (repeats 'walks slowly')"]);
  assert.equal(check.directorMotionDraftVerdict([], null, "the meaning check could not run", "rp").verdict, "unverified", "a check that did not run is never a pass");
  assert.equal(check.parseDirectorMotionVerification("not json"), null);
  /* Review r12 (M6): an answer that leaves requirements out is not a pass. */
  const asked = { changes: ["slow her walk"], pace: "slower" };
  assert.equal(check.directorMotionVerificationComplete({ changes: [], keeps: [], contradictions: [] }, asked), false);
  assert.equal(check.directorMotionVerificationComplete({ changes: [{ asked: "a", addressed: true, how: "" }, { asked: "b", addressed: true, how: "" }], keeps: [], contradictions: [], pace: { velocity: "slower", pauses: "same", distance: "same", how: "" } }, asked), true);
  assert.match(check.directorMotionVerifyMessages({ saved: SAVED, proposed: "x", asked: { changes: ["the camera follows her"] } })[0].content, /Judge requested camera items like any other, against every sentence/, "a camera the reading did not mark is the check's to judge");
});

test("r13: what the Studio cannot promise is said, and a pause is not slower walking", () => {
  const fixed = check.directorMotionDraftTradeoffs({ fields: draft(), asked: { camera: "still", pace: "slower" } });
  assert.match(fixed[0], /^a fixed viewpoint: the camera sentence keeps her framed \(“never leaving the subject”\), so if she moves the camera follows her/);
  assert.deepEqual(check.directorMotionDraftTradeoffs({ fields: draft(), asked: { camera: "frame-subject" } }), [], "keeping her framed is what the sentence was measured to do");
  const sameEnd = check.directorMotionDraftTradeoffs({ fields: draft(), asked: { pace: "slower" }, pace: { velocity: "slower", pauses: "added", distance: "same", how: "" }, shotSeconds: 8 });
  assert.match(sameEnd[0], /she still reaches the same end within the Shot's 8 seconds/);
  const model = (pace) => ({ changes: [{ asked: "slower", addressed: true, how: "x" }], keeps: [], contradictions: [], pace });
  const pauseOnly = check.directorMotionDraftVerdict([], model({ velocity: "same", pauses: "added", distance: "same", how: "only adds a pause" }), null, "rp", { asked: { pace: "slower" } });
  assert.deepEqual([pauseOnly.verdict, pauseOnly.checks], ["fails", ["it does not make her move slower: only adds a pause"]]);
  const partial = check.directorMotionDraftVerdict([], model({ velocity: "slower", pauses: "added", distance: "same", how: "" }), null, "rp", { asked: { pace: "slower" }, tradeoffs: sameEnd });
  assert.equal(partial.verdict, "partial", "made, with what it cannot promise said beside it");
  assert.equal(check.directorMotionDraftSchemaFor({ camera: "frame-subject" }, null).properties.motionProposal.properties.fields.properties.camera.properties.mode.const, "static");
});

test("r13 review: the check judges the final camera sentence unless the Studio owns the camera; a pace request needs the pace reading", () => {
  const words = (asked) => check.directorMotionVerifyMessages({ saved: SAVED, proposed: "She walks. Handheld camera, small constant drift, never leaving the subject.", asked }).map(row => row.content).join("\n");
  assert.match(words({ changes: ["the camera stays where it is"] }), /against every sentence of the proposed instruction, the camera sentence included/);
  assert.match(words({ changes: ["the camera stays where it is"] }), /never leaving the subject/, "the final compiled sentence is in front of the check");
  assert.match(words({ camera: "still" }), /is the Studio's own framing sentence and is checked by the Studio, not here/);
  const noPace = { changes: [{ asked: "slower", addressed: true, how: "" }, { asked: "x", addressed: true, how: "" }], keeps: [], contradictions: [] };
  assert.equal(check.directorMotionVerificationComplete(noPace, { changes: ["slower"], pace: "slower" }), false, "no pace reading: incomplete, never a pass");
  assert.equal(check.directorMotionVerificationComplete({ ...noPace, pace: { velocity: "slower", pauses: "same", distance: "same", how: "" } }, { changes: ["slower"], pace: "slower" }), true);
});
