import { test } from "node:test";
import assert from "node:assert/strict";

/**
 * The board-to-project processor's pure half.
 *
 * These pin the three invariants from
 * `docs/STORYBOARD_TO_PROJECT_PROCESSOR.md`: a sketch is never a keyframe, the
 * camera move never reaches `Shot.cameraMove`, and no location or item is bound
 * by id. Each one is a defect this repo has already paid for once.
 */
const M = await import("@/lib/projects/storyboard-shot-plan");
const T = await import("@/lib/projects/storyboard-board-types");
const PC = await import("@/lib/projects/storyboard-panel-contract");
const PANEL_S = { id: "p1", sketchPrompt: "Zero at the console", seed: 7 };
const LTX = await import("@/lib/comfy/ltx-timing");

const CONTRACT = {
  version: 1,
  world: "post-industrial rail infrastructure, wet and empty",
  staging: "wide and static, architecture carries the frame",
  light: "one hard source, deep shadow",
  filmLook: "cold blue-grey against one warm sodium source",
};

function panel(overrides = {}) {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    order: 0,
    sceneNumber: 1,
    beat: "the platform",
    sketchPrompt: "a long empty railway platform at dawn",
    seed: 7,
    camera: "static",
    subjectArrows: [],
    art: null,
    artRunId: null,
    lastRunId: null,
    renderError: null,
    createdAt: "2026-08-27T00:00:00.000Z",
    updatedAt: "2026-08-27T00:00:00.000Z",
    ...overrides,
  };
}

function board(panels, styleContract = null) {
  return boardFixture(panels, styleContract);
}
function boardFixture(panels, styleContract = null) {
  return {
    version: 1,
    id: "22222222-2222-4222-8222-222222222222",
    title: "A board",
    panels,
    styleContract,
    createdAt: "2026-08-27T00:00:00.000Z",
    updatedAt: "2026-08-27T00:00:00.000Z",
  };
}

const ZERO = { id: "char-zero", name: "Zero" };
const BANDWIDTH = { id: "char-bandwidth", name: "Bandwidth" };

test("a planned shot carries no keyframe, no reference image and no clip source", () => {
  /*
   * INVARIANT 1. A panel's art is a graphite drawing at the board's raster;
   * adopting it as a start frame would overwrite a producer's real keyframe
   * with a line drawing. The clip lane already refuses a Shot with no keyframe,
   * so honouring this IS the whole "shown but not allowed to animate" rule.
   */
  const withArt = panel({
    art: {
      runId: "r", ref: { filename: "f.png", subfolder: "s", type: "output" },
      width: 1184, height: 880, sourceSha256: "abc", settledAt: "2026-08-27T00:00:00.000Z",
    },
  });
  const { shots } = M.planStoryboardShots({ board: board([withArt]), characters: [] });
  assert.equal(shots.length, 1);
  for (const forbidden of ["keyframe", "referenceImage", "art", "sourceImage", "startFrame"]) {
    assert.equal(
      Object.hasOwn(shots[0], forbidden), false,
      `a planned shot must never carry ${forbidden}`,
    );
  }
});

test("the camera move never becomes a cameraMove field, only clip text", () => {
  /*
   * INVARIANT 2. `Shot.cameraMove` blocks BOTH keyframe policies and is pinned
   * null inside both hashed snapshots, so writing it would silently disable
   * keyframe rendering on every directed Shot.
   */
  const { shots } = M.planStoryboardShots({
    board: board([panel({ camera: "push-in" })]),
    characters: [],
  });
  assert.equal(Object.hasOwn(shots[0], "cameraMove"), false, "the trap field must not appear");
  assert.match(shots[0].motionPrompt, /pushes in/i, "the move reaches the clip text instead");
  assert.doesNotMatch(shots[0].prompt, /camera/i, "and never the keyframe text");
});

test("no location or item is bound by id, because #57 deleted that on purpose", () => {
  /* INVARIANT 3. A place is prompt words. */
  const { shots } = M.planStoryboardShots({ board: board([panel()]), characters: [] });
  for (const forbidden of ["locationId", "designAssetIds", "itemIds", "location"]) {
    assert.equal(Object.hasOwn(shots[0], forbidden), false, `${forbidden} must not appear`);
  }
});

test("the keyframe prompt carries the film's colour; the board's sketches never did", () => {
  const { shots } = M.planStoryboardShots({
    board: board([panel()], CONTRACT),
    characters: [],
  });
  assert.ok(shots[0].prompt.startsWith("a long empty railway platform at dawn"));
  assert.match(shots[0].prompt, /sodium/i, "a keyframe is a frame of the finished film");
  assert.match(shots[0].prompt, /architecture carries the frame/i);
});

test("panels keep their board order and their scene numbers", () => {
  /*
   * Scenes here are DERIVED from shots.sceneNumber rather than stored, so the
   * board's own scene bands become the project's scenes with no translation.
   */
  const { shots } = M.planStoryboardShots({
    board: board([
      panel({ id: "p-c", order: 2, sceneNumber: 3, beat: "third" }),
      panel({ id: "p-a", order: 0, sceneNumber: 1, beat: "first" }),
      panel({ id: "p-b", order: 1, sceneNumber: 1, beat: "second" }),
    ]),
    characters: [],
  });
  assert.deepEqual(shots.map((s) => s.beat), ["first", "second", "third"]);
  assert.deepEqual(shots.map((s) => s.order), [0, 1, 2]);
  assert.deepEqual(shots.map((s) => s.sceneNumber), [1, 1, 3]);
  assert.deepEqual(shots.map((s) => s.panelId), ["p-a", "p-b", "p-c"]);
});

test("a character named in the panel is cast; one merely in the library is not", () => {
  const { shots } = M.planStoryboardShots({
    board: board([
      panel({ id: "p-1", sketchPrompt: "Zero stands at the console, head down" }),
      panel({ id: "p-2", sketchPrompt: "an empty rooftop" }),
    ]),
    characters: [ZERO, BANDWIDTH],
  });
  assert.deepEqual(shots[0].castMemberIds, ["char-zero"]);
  assert.deepEqual(shots[1].castMemberIds, []);
});

test("both characters are cast when both are named", () => {
  const { shots } = M.planStoryboardShots({
    board: board([panel({ sketchPrompt: "Zero and Bandwidth shoulder to shoulder, waist-up" })]),
    characters: [ZERO, BANDWIDTH],
  });
  assert.deepEqual([...shots[0].castMemberIds].sort(), ["char-bandwidth", "char-zero"]);
});

test("a peopled panel with nobody cast is warned about, because it renders a stranger", () => {
  /*
   * Measured: a plate naming a person the lane cannot supply scored
   * identity_anchor 0.218, BELOW the 0.343 stranger floor, and the sheet then
   * fought that stranger for the whole take.
   */
  const { warnings } = M.planStoryboardShots({
    board: board([panel({ sketchPrompt: "a woman waits alone at the far end of the platform" })]),
    characters: [ZERO],
  });
  assert.equal(warnings.filter((w) => w.code === "peopled-but-uncast").length, 1);
});

test("an empty scene raises no person warning at all", () => {
  const { warnings } = M.planStoryboardShots({
    board: board([panel({ sketchPrompt: "a long empty railway platform at dawn" })]),
    characters: [ZERO],
  });
  assert.deepEqual(warnings, []);
});

test("A CAMERA MOVE ALONE IS NOT A MOTION PROMPT", () => {
  /*
   * The clip text used to be the vocabulary's `clipPhrase` and nothing else, so
   * a panel reading "Zero at the console" with a push-in submitted exactly one
   * sentence to the clip lane: "The camera pushes in slowly toward the subject,
   * then holds." A move over nothing -- no subject, no action.
   *
   * That is not a neutral omission. AGENTS.md section 9 measured that a take
   * which stops moving OUT-SCORES a take that acts, so clip text carrying no
   * action biases the lane toward the failure that reads as success.
   */
  const { shots } = M.planStoryboardShots({
    board: board([panel({ camera: "push-in", sketchPrompt: "Zero at the console" })]),
    characters: [ZERO],
  });
  assert.match(shots[0].motionPrompt, /at the console/, "the ACTION must survive");
  assert.match(shots[0].motionPrompt, /camera pushes in/, "and so must the move");
  assert.doesNotMatch(shots[0].motionPrompt, /zero/i, "A NAME IN CLIP TEXT IS SUNG");
});

test("a locked-off camera still gets clip text, so the keyframe prompt is never the fallback", () => {
  /*
   * THE SUNG NAME, closed structurally rather than warned about.
   *
   * A static panel had no clip phrase, so its Shot had no motion prompt, so
   * `resolvedLtxMotionPrompt` fell back to `Shot.prompt` -- the KEYFRAME text,
   * which names the character because the conditioned lane needs it there. LTX
   * 2.5 generates audio with video: "Bandwidth sings into the microphone"
   * produced joint audio of her singing the word "bandwidth".
   *
   * The planner used to raise `cast-without-motion-prompt` here and tell the
   * producer to write one. It now writes one from their own words, so the
   * warning is deleted and this asserts the state it was warning about is gone.
   */
  const { shots, warnings } = M.planStoryboardShots({
    board: board([panel({ camera: "static", sketchPrompt: "Zero at the console" })]),
    characters: [ZERO],
  });
  assert.ok(shots[0].motionPrompt.length > 0, "static must still produce clip text");
  assert.doesNotMatch(shots[0].motionPrompt, /camera/i, "a locked-off camera says nothing");
  assert.doesNotMatch(shots[0].motionPrompt, /zero/i);
  assert.equal(
    warnings.filter((w) => w.code === "cast-without-motion-prompt").length, 0,
    "the warning is retired, not merely quiet",
  );
});

test("an empty board plans nothing and says so", () => {
  const { shots, warnings } = M.planStoryboardShots({ board: board([]), characters: [] });
  assert.deepEqual(shots, []);
  assert.deepEqual(warnings.map((w) => w.code), ["empty-board"]);
});

test("a character whose name contains regex punctuation does not break the matcher", () => {
  const { shots } = M.planStoryboardShots({
    board: board([panel({ sketchPrompt: "A.X. waits on the platform" })]),
    characters: [{ id: "char-ax", name: "A.X." }],
  });
  assert.deepEqual(shots[0].castMemberIds, ["char-ax"]);
});

/* -------------------------------------------------------------------------- *
 * Timing. A panel's hold is planning data that becomes a Shot's take length.
 * -------------------------------------------------------------------------- */

test("a panel's hold becomes the shot's take length", () => {
  const { shots } = M.planStoryboardShots({
    board: board([panel({ holdSeconds: 6.5 })]),
    characters: [],
  });
  assert.equal(shots[0].durationSeconds, 6.5);
});

test("a panel with no hold gets the default, not zero", () => {
  /*
   * The default is supplied at READ time rather than frozen at write time, so
   * every panel that never expressed an opinion moves when the default moves,
   * and a panel that did is untouched.
   */
  const { shots } = M.planStoryboardShots({ board: board([panel()]), characters: [] });
  assert.equal(shots[0].durationSeconds, T.STORYBOARD_DEFAULT_HOLD_SECONDS);
  assert.ok(shots[0].durationSeconds > 0, "a zero-length shot would render nothing");
});

test("a hold is clamped to the MEASURED take ceiling, not a round number", () => {
  /*
   * 16.04 is the longest take actually rendered on this rig. A board timed
   * around a 30-second hold would be refused at admission -- long after every
   * other panel had been timed to fit around it.
   */
  const { shots } = M.planStoryboardShots({
    board: board([panel({ holdSeconds: 30 }), panel({ id: "p-2", order: 1, holdSeconds: 0.001 })]),
    characters: [],
  });
  /*
   * 16, not 16.04: every hold now goes through one clamp that also rounds to
   * quarter-seconds, so a stored value and a read value cannot differ. The
   * ceiling is still LTX25_MEASURED_SAFE_SECONDS -- nothing above it survives --
   * and 16.04 is a stranger number to show a producer than 16.
   */
  assert.equal(shots[0].durationSeconds, 16);
  assert.ok(shots[0].durationSeconds <= 16.04, "still under the measured ceiling");
  assert.equal(shots[1].durationSeconds, T.STORYBOARD_MIN_HOLD_SECONDS);
});

test("the board's running time is the sum of its holds", () => {
  const b = board([
    panel({ id: "a", order: 0, holdSeconds: 3 }),
    panel({ id: "b", order: 1, holdSeconds: 4.5 }),
    panel({ id: "c", order: 2 }),
  ]);
  assert.equal(
    T.storyboardBoardDurationSeconds(b),
    3 + 4.5 + T.STORYBOARD_DEFAULT_HOLD_SECONDS,
  );
});

test("TIMING NEVER MOVES A PANEL DIGEST, because it changes no pixel", () => {
  /*
   * THE assertion that makes timing usable. Cutting to music means adjusting
   * holds constantly; if each tweak marked the panel stale, the board would
   * demand a re-render for a decision that changes nothing on screen.
   *
   * `beat`, `camera`, `order` and `sceneNumber` are out of the snapshot for the
   * same reason. This pins that `holdSeconds` joined them.
   */
  const base = panel({ holdSeconds: 2 });
  const retimed = panel({ holdSeconds: 12 });
  assert.equal(
    PC.storyboardPanelSourceSha256(PC.storyboardPanelSourceSnapshot({ id: "p" }, retimed, null)),
    PC.storyboardPanelSourceSha256(PC.storyboardPanelSourceSnapshot({ id: "p" }, base, null)),
  );
});

const P = await import("@/lib/projects/presets");

test("EVERY legal panel hold is a legal shot duration", () => {
  /*
   * THE INVARIANT THAT A LIVE BUILD FOUND THE HARD WAY.
   *
   * `STORYBOARD_MIN_HOLD_SECONDS` was 0.25 for one revision. A 0.75s hold
   * validated on the board, saved, and then failed inside `addShot` -- shot
   * validation refuses anything under 1s -- so the build returned 500 with a
   * stack trace instead of a refusal a producer could act on.
   *
   * The fix is not a try/catch at the build. It is that the board must not
   * accept a hold that cannot become a shot, asserted here against BOTH
   * codebases' real constants so moving either one fails loudly.
   */
  assert.ok(
    T.STORYBOARD_MIN_HOLD_SECONDS >= 1,
    "shot validation refuses a duration under 1s, so the board must not offer one",
  );
  assert.ok(
    T.STORYBOARD_DEFAULT_HOLD_SECONDS >= T.STORYBOARD_MIN_HOLD_SECONDS,
    "the default must itself be legal",
  );
  assert.ok(
    LTX.LTX25_MEASURED_SAFE_SECONDS <= P.MAX_SHOT_SECONDS,
    "the measured take ceiling must fit inside the shot length cap",
  );

  /* And the clamp actually lands inside the legal band at both ends. */
  for (const attempted of [-5, 0, 0.75, 1, 8, 16.04, 30, 1e6]) {
    const held = T.storyboardPanelHoldSeconds({ holdSeconds: attempted });
    assert.ok(
      held >= 1 && held <= P.MAX_SHOT_SECONDS,
      `a hold of ${attempted} clamped to ${held}, which is not a legal shot duration`,
    );
  }
});

test("cast bound but nobody named is warned about, because the lane renders an empty scene", () => {
  /*
   * THE INVERSE of peopled-but-uncast, and the more expensive one. The
   * conditioned Qwen lane supplies WHO, not THAT THEY ARE THERE: it binds the
   * producer's prompt verbatim, replacing the template's own default, which is
   * the shape the graph needs.
   *
   * Measured 2026-08-24: "a neon-lit shoreline at night, an analog synth altar
   * on the wet sand, cinematic" rendered exactly that -- a correct, EMPTY beach
   * -- from the one lane whose purpose is putting a specific person in frame.
   * Image 1 was bound the whole time; the text never asked for a person.
   */
  const { warnings } = M.planStoryboardShots({
    board: board([panel({
      camera: "push-in",
      beat: "Zero at the desk",
      sketchPrompt: "a neon-lit shoreline at night, an analog synth altar on the wet sand",
    })]),
    characters: [ZERO],
  });
  assert.equal(warnings.filter((w) => w.code === "cast-but-prompt-omits-person").length, 1);
});

test("a cast panel that names the person raises no such warning", () => {
  const { warnings } = M.planStoryboardShots({
    board: board([panel({
      camera: "push-in",
      sketchPrompt: "Zero at the console, waist-up, face large and turned to the camera",
    })]),
    characters: [ZERO],
  });
  assert.equal(warnings.filter((w) => w.code === "cast-but-prompt-omits-person").length, 0);
});

test("an uncast panel is never warned for omitting a person", () => {
  /* An empty platform is a legitimate shot, not a mistake. */
  const { warnings } = M.planStoryboardShots({
    board: board([panel({ sketchPrompt: "a long empty railway platform at dawn" })]),
    characters: [ZERO],
  });
  assert.deepEqual(warnings, []);
});

/* -------------------------------------------------------------------------- *
 * Declared scene cast. Saying who is in a scene, rather than hoping the prose
 * said so.
 * -------------------------------------------------------------------------- */

function boardWithSceneCast(panels, sceneCast) {
  return { ...board(panels), sceneCast };
}

test("a declared scene cast reaches every shot in that band", () => {
  /*
   * The reason this exists. Measured across four generations of one concept
   * explicitly about a single performer, the model named him in 5, 5, 2 and 7
   * panels of 9. A producer who wants a scene to be about somebody needs to be
   * able to SAY so.
   */
  const { shots } = M.planStoryboardShots({
    board: boardWithSceneCast([
      panel({ id: "a", order: 0, sceneNumber: 1, sketchPrompt: "the empty console" }),
      panel({ id: "b", order: 1, sceneNumber: 1, sketchPrompt: "the rails beyond" }),
      panel({ id: "c", order: 2, sceneNumber: 2, sketchPrompt: "a rooftop" }),
    ], { "1": ["char-zero"] }),
    characters: [ZERO],
  });
  assert.deepEqual(shots[0].castMemberIds, ["char-zero"]);
  assert.deepEqual(shots[1].castMemberIds, ["char-zero"]);
  assert.deepEqual(shots[2].castMemberIds, [], "scene 2 declared nobody");
});

test("declared cast and a named character UNION, rather than one overriding", () => {
  /* A panel can legitimately bring in someone the band did not declare. */
  const { shots } = M.planStoryboardShots({
    board: boardWithSceneCast(
      [panel({ sketchPrompt: "Bandwidth steps into the light beside him" })],
      { "1": ["char-zero"] },
    ),
    characters: [ZERO, BANDWIDTH],
  });
  assert.deepEqual([...shots[0].castMemberIds].sort(), ["char-bandwidth", "char-zero"]);
});

test("a declared cast puts the NAMES into the keyframe prompt when the prose does not", () => {
  /*
   * Without this, a shot cast from a scene band binds image 1 and then asks for
   * an empty room. The conditioned lane supplies WHO, not THAT THEY ARE THERE:
   * measured 2026-08-24, a prompt describing only a place rendered a correct and
   * EMPTY beach from the one lane whose purpose is putting a person in frame.
   */
  const { shots } = M.planStoryboardShots({
    board: boardWithSceneCast(
      [panel({ sketchPrompt: "a wet console under one hard lamp" })],
      { "1": ["char-zero"] },
    ),
    characters: [ZERO],
  });
  assert.match(shots[0].prompt, /^Zero in frame\./, "the name must lead so the lane is asked");
  assert.match(shots[0].prompt, /a wet console under one hard lamp/, "and the producer's words survive");
});

test("the producer's own phrasing is never overwritten when it already asks for a person", () => {
  const { shots } = M.planStoryboardShots({
    board: boardWithSceneCast(
      [panel({ sketchPrompt: "Zero leans over the console, waist-up, face to camera" })],
      { "1": ["char-zero"] },
    ),
    characters: [ZERO],
  });
  assert.ok(
    shots[0].prompt.startsWith("Zero leans over the console"),
    "a generated sentence must not displace a better authored one",
  );
});

test("a declared scene cast raises no cast-but-omits-person warning", () => {
  /* The names were supplied, so warning would point at something already fixed. */
  const { warnings } = M.planStoryboardShots({
    board: boardWithSceneCast(
      [panel({ camera: "push-in", sketchPrompt: "a wet console under one hard lamp" })],
      { "1": ["char-zero"] },
    ),
    characters: [ZERO],
  });
  assert.equal(warnings.filter((w) => w.code === "cast-but-prompt-omits-person").length, 0);
});

test("a declared id that is not in the library is ignored, not cast", () => {
  const { shots } = M.planStoryboardShots({
    board: boardWithSceneCast([panel({ sketchPrompt: "a rooftop" })], { "1": ["deleted-character"] }),
    characters: [ZERO],
  });
  assert.deepEqual(shots[0].castMemberIds, []);
});

test("junk in sceneCast is tolerated, because stored boards are unvalidated", () => {
  for (const junk of [{ "1": "not-an-array" }, { "1": [null, 7, ""] }, null, undefined]) {
    const { shots } = M.planStoryboardShots({
      board: { ...board([panel()]), sceneCast: junk },
      characters: [ZERO],
    });
    assert.deepEqual(shots[0].castMemberIds, [], `${JSON.stringify(junk)} must not cast anyone`);
  }
});

/* -------------------------------------------------------------------------- *
 * Fitting a board to a track.
 * -------------------------------------------------------------------------- */

test("fitting SCALES the holds rather than flattening them", () => {
  /*
   * Flattening -- target / count -- is the obvious version and throws away the
   * producer's work. The whole point of per-panel holds is that an establishing
   * frame earns eight seconds and a cut in a run earns two; scaling keeps those
   * relationships and only changes the tempo.
   */
  const b = board([
    panel({ id: "long", order: 0, holdSeconds: 8 }),
    panel({ id: "short", order: 1, holdSeconds: 2 }),
  ]);
  const { holds, totalSeconds } = T.scaleStoryboardHolds(b, 20);
  assert.equal(totalSeconds, 20);
  const long = holds.find((h) => h.panelId === "long").holdSeconds;
  const short = holds.find((h) => h.panelId === "short").holdSeconds;
  assert.equal(long, 16);
  assert.equal(short, 4);
  assert.equal(long / short, 4, "the 4:1 relationship the producer set must survive");
});

test("holds stay inside what a take can actually render", () => {
  const b = board([panel({ id: "a", order: 0, holdSeconds: 10 })]);
  const stretched = T.scaleStoryboardHolds(b, 600);
  /* The measured ceiling is 16.04s; quarter-second rounding lands it on 16. */
  assert.equal(stretched.holds[0].holdSeconds, 16);
});

test("an unreachable fit REPORTS its residual instead of pretending", () => {
  /*
   * A board of long holds asked to fit a short track hits the 1s floor and stays
   * longer than asked. Saying so beats the producer finding out when the last
   * shot runs past the music.
   */
  const b = board([
    panel({ id: "a", order: 0, holdSeconds: 8 }),
    panel({ id: "b", order: 1, holdSeconds: 8 }),
    panel({ id: "c", order: 2, holdSeconds: 8 }),
  ]);
  const { totalSeconds, residualSeconds } = T.scaleStoryboardHolds(b, 1);
  assert.equal(totalSeconds, 3, "three panels cannot be shorter than three seconds");
  assert.equal(residualSeconds, 1 - 3);
  assert.ok(residualSeconds < 0, "a negative residual means the board is still too long");
});

test("an empty board fits nothing and says so rather than dividing by zero", () => {
  const { holds, residualSeconds } = T.scaleStoryboardHolds(board([]), 30);
  assert.deepEqual(holds, []);
  assert.equal(residualSeconds, 30);
});

test("a zero or negative target is refused rather than producing zero-length shots", () => {
  const b = board([panel({ holdSeconds: 4 })]);
  for (const target of [0, -10]) {
    assert.deepEqual(T.scaleStoryboardHolds(b, target).holds, []);
  }
});

/* -------------------------------------------------------------------------- *
 * The framing law, applied at planning time.
 * -------------------------------------------------------------------------- */

function boardStaged(staging, panels) {
  return {
    ...board(panels),
    styleContract: { version: 1, world: "a depot", staging, light: "one hard source", filmLook: "" },
  };
}

test("a cast board staged only wide is warned, because identity is framing", () => {
  /*
   * Four keyframes of one character, same anchor, same lane, only framing
   * changed: 0.143 at a 65px face, 0.4397 at 69px, and 0.9193 at 226px. Below
   * 82px a score is not interpretable at all. A board that stages every shot
   * wide and then casts a character has decided its identity will be unreadable
   * before anything renders.
   */
  const { warnings } = M.planStoryboardShots({
    board: boardStaged("wide and static, architecture carries the frame", [
      panel({ sketchPrompt: "Zero at the console" }),
    ]),
    characters: [ZERO],
  });
  assert.equal(warnings.filter((w) => w.code === "cast-staged-too-wide").length, 1);
});

test("wide staging with NO cast raises nothing, because there is no face to read", () => {
  const { warnings } = M.planStoryboardShots({
    board: boardStaged("wide and static, architecture carries the frame", [
      panel({ sketchPrompt: "an empty platform at dawn" }),
    ]),
    characters: [ZERO],
  });
  assert.equal(warnings.filter((w) => w.code === "cast-staged-too-wide").length, 0);
});

test("staging that mixes wide with close framing is not warned", () => {
  /* "wide on the depot and waist-up on him" is exactly the right answer. */
  const { warnings } = M.planStoryboardShots({
    board: boardStaged("wide on the depot, waist-up on him, his face large", [
      panel({ sketchPrompt: "Zero at the console" }),
    ]),
    characters: [ZERO],
  });
  assert.equal(warnings.filter((w) => w.code === "cast-staged-too-wide").length, 0);
});

test("the framing warning is raised ONCE for the board, not once per shot", () => {
  /*
   * The staging clause is a board-level field, so the answer cannot differ
   * between panels. Nine copies of one message is noise, and noise is what
   * teaches a producer to stop reading advisories.
   */
  const { warnings } = M.planStoryboardShots({
    board: boardStaged("wide and distant throughout", [
      panel({ id: "a", order: 0, sketchPrompt: "Zero at the console" }),
      panel({ id: "b", order: 1, sketchPrompt: "Zero turns to the rails" }),
      panel({ id: "c", order: 2, sketchPrompt: "Zero walks away" }),
    ]),
    characters: [ZERO],
  });
  assert.equal(warnings.filter((w) => w.code === "cast-staged-too-wide").length, 1);
});

test("a board with no style contract raises no framing warning", () => {
  const { warnings } = M.planStoryboardShots({
    board: board([panel({ sketchPrompt: "Zero at the console" })]),
    characters: [ZERO],
  });
  assert.equal(warnings.filter((w) => w.code === "cast-staged-too-wide").length, 0);
});

test("a panel whose PROMPT names the character is not warned for omitting a person", () => {
  /*
   * The first version of this warning was inverted and fired on four panels of a
   * real board whose prompts read "Zero stands at a gantry rail junction".
   * `conditionedPromptOmitsPerson` does not count proper nouns among its human
   * references, so a prompt can name somebody and still "omit a person" by that
   * detector's reckoning -- which is fine for its own purpose and wrong here.
   */
  const { warnings } = M.planStoryboardShots({
    board: board([panel({
      camera: "push-in",
      beat: "the junction",
      sketchPrompt: "Zero stands at a gantry rail junction, synth rig on a support beam",
    })]),
    characters: [ZERO],
  });
  assert.equal(warnings.filter((w) => w.code === "cast-but-prompt-omits-person").length, 0);
});

test("a beat naming the character does NOT excuse a prompt that asks for nobody", () => {
  /*
   * Cast is matched from beat AND prompt, because labelling a beat "Zero at the
   * desk" means he is in the shot. But only the PROMPT reaches the lane, so a
   * beat cannot ask for him -- and the conditioned lane supplies WHO, not THAT
   * THEY ARE THERE.
   */
  const { shots, warnings } = M.planStoryboardShots({
    board: board([panel({
      camera: "push-in",
      beat: "Zero at the desk",
      sketchPrompt: "a neon-lit shoreline at night, an analog synth altar on the wet sand",
    })]),
    characters: [ZERO],
  });
  assert.deepEqual(shots[0].castMemberIds, ["char-zero"], "the beat still casts him");
  assert.equal(
    warnings.filter((w) => w.code === "cast-but-prompt-omits-person").length, 1,
    "but the prompt asks for nobody, and only the prompt renders",
  );
});

test("every hold path clamps through the SAME function", () => {
  /*
   * AGENTS.md 8a: a second copy of a rule is invisible to every scanner. The
   * clamp had four copies -- the read-time default, the generator's coercion,
   * the fit scaler and the editor's input -- and this asserts they agree through
   * BEHAVIOUR rather than by reading the source.
   */
  for (const attempted of [-5, 0, 0.4, 1, 3.7142857, 8, 16.04, 30, 1e6, NaN]) {
    const clamped = T.clampStoryboardHold(attempted);
    const viaRead = T.storyboardPanelHoldSeconds({ holdSeconds: attempted });
    if (Number.isFinite(attempted)) {
      assert.equal(viaRead, clamped, `read path disagrees on ${attempted}`);
    }
    assert.ok(clamped >= 1 && clamped <= 16.04, `${attempted} clamped to ${clamped}`);
    assert.equal(clamped * 4, Math.round(clamped * 4), "quarter-seconds only");
  }
});

test("the fit scaler produces holds the clamp would accept unchanged", () => {
  const b = board([panel({ id: "a", order: 0, holdSeconds: 8 }), panel({ id: "b", order: 1, holdSeconds: 2 })]);
  for (const { holdSeconds } of T.scaleStoryboardHolds(b, 37).holds) {
    assert.equal(T.clampStoryboardHold(holdSeconds), holdSeconds, "already clamped");
  }
});

/* -------------------------------------------------------------------------- *
 * Shot size: the half of storyboard grammar the board shipped without.
 * -------------------------------------------------------------------------- */

test("THE SKETCH AND THE KEYFRAME GET THE SAME PICTURE, WORD FOR WORD, ON ALL THREE AXES", () => {
  /*
   * The property the whole feature exists for, and the defect it fixes.
   *
   * A real board's staging read "wide on the architecture and waist-up on him,
   * his face large" -- two framings at once -- and the lanes resolved it
   * differently: z-image drew a wide side view for the sketch, Qwen composed a
   * waist-up frontal for the keyframe. Same beat, same words, two different
   * shots, so the storyboard predicted nothing.
   *
   * A board cannot predict a shot if its two lanes are told different things
   * about the picture. Asserted across EVERY value of EVERY axis rather than
   * one value of one, because the axes were added one at a time and the second
   * and third arrived through a signature that had already swapped two
   * arguments once.
   */
  const AXES = [
    { key: "shotSize", table: T.STORYBOARD_SHOT_SIZES },
    { key: "subjectPlacement", table: T.STORYBOARD_SUBJECT_PLACEMENTS },
    { key: "subjectPosture", table: T.STORYBOARD_SUBJECT_POSTURES },
  ];

  for (const axis of AXES) {
    for (const entry of axis.table) {
      const picture = { [axis.key]: entry.id };
      /*
       * ON A MEDIUM THAT DRAWS A FACE. The pencil storyboard (2026-09-04) is a
       * faceless medium whose one permitted difference from the still is
       * asserted below; the word-for-word property is held on graphite, named
       * rather than defaulted, where nothing is permitted to differ.
       */
      const sketch = T.composeStoryboardSketchPrompt("Zero at the console", CONTRACT, "drawn", picture, "graphite");
      const keyframe = T.composeStoryboardKeyframePrompt("Zero at the console", CONTRACT, picture);

      if (entry.id === "unset") {
        /*
         * AND THE UNSET CASE IS THE ONE THAT MATTERS MOST, because it is what
         * let all three axes ship without staling a single stored panel: an
         * unchosen axis must compose to the exact bytes that existed before the
         * axis did.
         */
        assert.equal(
          sketch,
          T.composeStoryboardSketchPrompt("Zero at the console", CONTRACT, "drawn", {}, "graphite"),
          `${axis.key}: unset must be byte-identical to absent`,
        );
        assert.equal(
          keyframe,
          T.composeStoryboardKeyframePrompt("Zero at the console", CONTRACT),
          `${axis.key}: unset must be byte-identical to absent on the keyframe lane too`,
        );
        continue;
      }

      /*
       * Compared without the clause's own trailing stop, which the shared
       * joiner strips at every seam -- the clause is a sentence in the table
       * and a fragment between two others.
       */
      const body = entry.clause.replace(/[.\s]+$/, "");
      assert.ok(body.length > 0, `${axis.key}/${entry.id} must have a clause`);
      assert.ok(sketch.includes(body), `sketch must carry ${axis.key}/${entry.id}`);
      assert.ok(keyframe.includes(body), `keyframe must carry ${axis.key}/${entry.id}`);
      /*
       * THE ONE PERMITTED DIFFERENCE (2026-09-04): a faceless medium frames a
       * head-shaped silhouette, so its size clause says "the head" where the
       * still says "the face" -- that word and nothing else. Held here, inside
       * the word-for-word test, so the property stays exact everywhere it is
       * not that word and a second difference cannot arrive unnoticed.
       */
      for (const medium of T.STORYBOARD_SKETCH_MEDIA.filter((entry) => entry.faceless)) {
        const faceless = T.composeStoryboardSketchPrompt("Zero at the console", CONTRACT, "drawn", picture, medium.id);
        assert.ok(
          faceless.includes(body.replace(/\bthe face\b/g, "the head")),
          `${medium.id}: the faceless framing is the same clause with the head for the face (${axis.key}/${entry.id})`,
        );
      }
    }
  }

  /*
   * And all three at once, in the same order on both lanes. One axis at a time
   * cannot catch two lanes that agree on each clause and disagree on order.
   */
  const all = { shotSize: "close", subjectPlacement: "left", subjectPosture: "head-down" };
  const sketch = T.composeStoryboardSketchPrompt("Zero at the console", CONTRACT, "drawn", all);
  const keyframe = T.composeStoryboardKeyframePrompt("Zero at the console", CONTRACT, all);
  const order = (text) => [
    text.indexOf("shoulders up"), text.indexOf("at the left of the frame"), text.indexOf("head is lowered"),
  ];
  assert.deepEqual(
    order(sketch).map((i) => i > -1), [true, true, true],
    `the sketch must carry all three: ${sketch}`,
  );
  const [a, b, c] = order(sketch);
  assert.ok(a < b && b < c, `coarsest first on the sketch: ${sketch}`);
  const [d, e, f] = order(keyframe);
  assert.ok(d < e && e < f, `and the SAME order on the keyframe: ${keyframe}`);
});

test("every size clause is PHYSICAL, because a size word alone is not an instruction", () => {
  /*
   * AGENTS.md section 9 measured this on the two-reference lane: "close" is not
   * an instruction and "waist-up, filling the frame" is. Face size went
   * 160/173px to 274/234px on that change alone.
   */
  for (const entry of T.STORYBOARD_SHOT_SIZES) {
    if (!entry.clause) continue;
    assert.match(
      entry.clause,
      /frame|head to toe|waist-up|head and shoulders|close range/i,
      `${entry.id} must say something physical about the frame`,
    );
    assert.doesNotMatch(
      entry.clause,
      /\bno\s|\bnot\s|\bwithout\b|\bavoid\b/i,
      `${entry.id} states a negative, which the sketch sampler does not evaluate`,
    );
  }
});

test("an unset size composes to nothing, so no stored panel changed", () => {
  /*
   * The property that let this ship without invalidating boards: a panel that
   * never chooses a size produces the exact bytes it did before the field
   * existed, and therefore the exact digest.
   */
  const before = T.composeStoryboardSketchPrompt("Zero at the console", CONTRACT, "drawn");
  assert.equal(T.composeStoryboardSketchPrompt("Zero at the console", CONTRACT, "drawn", "unset"), before);
  assert.equal(
    PC.storyboardPanelSourceSha256(PC.storyboardPanelSourceSnapshot({ id: "p" }, PANEL_S, null, "drawn")),
    PC.storyboardPanelSourceSha256(PC.storyboardPanelSourceSnapshot({ id: "p" }, { ...PANEL_S, shotSize: "unset" }, null, "drawn")),
  );
});

test("choosing a size DOES move the panel digest, because it changes the picture", () => {
  const unset = PC.storyboardPanelSourceSha256(
    PC.storyboardPanelSourceSnapshot({ id: "p" }, PANEL_S, null, "drawn"),
  );
  const close = PC.storyboardPanelSourceSha256(
    PC.storyboardPanelSourceSnapshot({ id: "p" }, { ...PANEL_S, shotSize: "close" }, null, "drawn"),
  );
  assert.notEqual(close, unset);
});

test("the panel's framing lands AFTER the board's staging, in BOTH composed prompts", () => {
  /*
   * A board-level staging clause can be ambiguous -- one real board read "wide
   * on the architecture and waist-up on him" -- and the panel is the more
   * specific instruction, so it is the most recent framing the model reads.
   *
   * POSITION IS NOT WHAT MAKES A FRAMING CLAUSE WORK, though, and this test
   * asserted the opposite for one revision on the strength of a measurement
   * taken from a stale file. Five renders of one panel at one seed, 2026-08-28:
   *
   *   "A close shot: head and shoulders only ...", last          medium-wide
   *   "The head and shoulders fill the frame ...", last          CLOSE
   *   "The head and shoulders fill the frame ...", first         medium-close
   *   "The figure fills the frame from the shoulders up", first  CLOSE
   *   "The figure fills the frame from the shoulders up", last   CLOSE
   *
   * The one failure is the one that NAMES the shot rather than describing the
   * picture. So the order below is the original one, kept because it costs
   * nothing and reads correctly, and what actually fixed the framing was the
   * wording -- pinned separately, on the clause data itself.
   */
  const sketch = T.composeStoryboardSketchPrompt("Zero at the console", CONTRACT, "drawn", { shotSize: "close" });
  assert.ok(
    sketch.indexOf(CONTRACT.staging) < sketch.indexOf("shoulders up"),
    `the panel's size must come after the board's staging: ${sketch}`,
  );

  /*
   * AND IN THE SAME PLACE ON THE OTHER LANE. Two lanes told different things
   * about framing compose different shots, which is the defect the whole
   * feature exists to fix; two lanes told the same thing in different places
   * are one render away from being that defect again.
   */
  const keyframe = T.composeStoryboardKeyframePrompt("Zero at the console", CONTRACT, { shotSize: "close" }, []);
  assert.ok(
    keyframe.indexOf(CONTRACT.staging) < keyframe.indexOf("shoulders up"),
    `and after it on the keyframe lane too: ${keyframe}`,
  );
});

test("the plan carries the PANEL's seed, so a shot is reproducible against its plan", () => {
  /*
   * `addShot` otherwise mints a fresh random seed, so a panel and its shot had
   * unrelated seeds and nothing about the pair could be reproduced. It does not
   * make the two images identical -- different models, one conditioned on a face
   * -- but it makes the shot a deterministic function of the plan.
   */
  const { shots } = M.planStoryboardShots({
    board: board([panel({ seed: 4242 })]),
    characters: [],
  });
  assert.equal(shots[0].seed, 4242);
});

test("A CAST PANEL SET TO WIDE IS WARNED, from its own shotSize", () => {
  /*
   * Identity is framing, not the engine. Measured on this rig: the same
   * character scores 0.4397 at a 69px face and 0.9193 at 226px, and below 82px
   * a score cannot be read at all.
   *
   * THIS WARNING WENT SILENT AND A RENDER PAID FOR IT. It detected "wide" by
   * regex over the CONTRACT's staging prose -- the only signal available before
   * panels had a `shotSize` -- and the catalog's staging stopped stating
   * occupancy when that language was removed as a contradiction with the panel
   * axis. So nothing said "wide" in prose any more, the check could not fire on
   * any catalog look, and a panel explicitly set to `wide` WITH cast rendered a
   * keyframe whose face measured 46x58 px. 186 seconds to discover what the
   * board already knew.
   *
   * The structured field is the authority. The prose heuristic survives only
   * for boards that set no size.
   */
  const board169 = (shotSize) => board([panel({
    shotSize, sketchPrompt: "Zero walks a raised walkway between two towers",
  })], { styleContract: CONTRACT, sceneCast: [{ sceneNumber: 1, characterIds: [ZERO.id] }] });
  const fired = (shotSize) => M.planStoryboardShots({
    board: board169(shotSize), characters: [ZERO],
  }).warnings.some((w) => w.code === "cast-staged-too-wide");

  assert.equal(fired("wide"), true, "a cast panel at wide must warn before it renders");
  for (const size of ["medium", "close", "full", "detail"]) {
    assert.equal(fired(size), false, `${size} carries a readable face and must stay quiet`);
  }

  /* And an UNCAST wide panel is a legitimate establishing shot. */
  const uncast = M.planStoryboardShots({
    board: board([panel({ shotSize: "wide", sketchPrompt: "an empty walkway" })], {
      styleContract: CONTRACT,
    }),
    characters: [ZERO],
  });
  assert.equal(
    uncast.warnings.some((w) => w.code === "cast-staged-too-wide"), false,
    "nobody's face is at stake in a wide shot with nobody in it",
  );
});

/**
 * ONE WARNING, BUT IT MUST NAME EVERY PANEL IT MEANS.
 *
 * The framing warning was raised once per BOARD and stopped at the first
 * offender, reasoned as "the producer changes one field". That reasoning is
 * right for the staging CLAUSE, which is board-level, and wrong for
 * `shotSize`, which is per panel: a nine-panel board with five wide cast
 * panels named one, so fixing it left four to be discovered one 186-second
 * render at a time.
 *
 * Still one warning -- nine copies of a message is what teaches a producer to
 * stop reading advisories -- but it says which panels.
 *
 * The numbers it quotes were re-measured on this project's own lane on
 * 2026-08-29, with the shot size as the ONLY variable: same board, same anchor,
 * same day, same style contract, same conditioned Qwen lane. Wide gave a 46px
 * face at 0.2695, under both the 0.343 stranger floor and the 82px judgeable
 * floor; close gave 293px at 0.8186. The producer read the wide one as "it
 * looks like him but cartooned hard" before any instrument was run.
 */
test("the framing warning names EVERY wide cast panel, in one message", () => {
  const { warnings } = M.planStoryboardShots({
    board: board([
      panel({ id: "a", order: 0, beat: "the approach", shotSize: "wide", sketchPrompt: "Zero on the walkway" }),
      panel({ id: "b", order: 1, beat: "the window", shotSize: "close", sketchPrompt: "Zero looks up" }),
      panel({ id: "c", order: 2, beat: "the yard", shotSize: "wide", sketchPrompt: "Zero crosses the yard" }),
    ]),
    characters: [ZERO],
  });
  const framing = warnings.filter((w) => w.code === "cast-staged-too-wide");
  assert.equal(framing.length, 1, "still ONE warning, not one per panel");
  assert.match(framing[0].message, /the approach/, "names the first wide panel");
  assert.match(framing[0].message, /the yard/, "AND the second one");
  assert.match(framing[0].message, /Panels .* cast characters but stage wide,/, "plural agrees too");
  assert.doesNotMatch(framing[0].message, /the window/, "never a panel that is framed correctly");
  assert.match(framing[0].message, /0\.2695|46px/, "carries the measured evidence");
  /*
   * THE THIRD ANSWER, and the one a producer is most likely to actually want.
   * A wide establishing shot is a legitimate choice; what makes this a warning
   * is CASTING it, which routes a 46px face through the ~24 GiB conditioned
   * lane and implies an identity the frame cannot carry. Taking the cast off
   * keeps the shot and drops the cost. The advisory must offer it -- otherwise
   * it reads as "your board is wrong" when the board may be right.
   */
  assert.match(
    framing[0].message, /wide establishing shot is also a fine answer/i,
    "offers KEEPING the wide shot, because the board may be right",
  );
  assert.match(framing[0].message, /the cast is what to remove/i, "and says what to change instead");
});

test("a single wide cast panel reads as singular", () => {
  /* "Panels 1 casts a character" is the tell that a message was built for the
   * plural case and never read in the singular one. */
  const { warnings } = M.planStoryboardShots({
    board: board([
      panel({ id: "a", order: 0, beat: "the approach", shotSize: "wide", sketchPrompt: "Zero on the walkway" }),
      panel({ id: "b", order: 1, beat: "the window", shotSize: "close", sketchPrompt: "Zero looks up" }),
    ]),
    characters: [ZERO],
  });
  const framing = warnings.filter((w) => w.code === "cast-staged-too-wide");
  assert.equal(framing.length, 1);
  /*
   * The VERB has to agree too. The first version read "Panel 1 casts a
   * character but stage wide" -- the noun and one verb were switched on the
   * count and the other was not, which is the shape a plural-built message
   * takes when nobody reads it in the singular. It reached a live board before
   * being noticed.
   */
  assert.match(framing[0].message, /^Panel 1 "the approach" casts a character but stages wide,/);
});

/**
 * THE WARNING MUST FIRE ON A REAL BOARD, NOT ONLY ON A FIXTURE.
 *
 * Every other test of the framing warning's PROSE fallback calls
 * `boardStaged("wide and static, architecture carries the frame", ...)` -- a
 * staging string written by the test. No shipped look contains language like
 * that, and `tests/style-catalog.test.mjs` now FORBIDS re-introducing it,
 * because stating frame occupancy in prose is `shotSize`'s job.
 *
 * So the green prose tests proved nothing about a board a producer can
 * actually make. Driving all eight real catalog seeds through the planner with
 * a cast panel that has no `shotSize` returned an EMPTY warnings array, eight
 * times out of eight -- the generated-board hole, reproduced.
 *
 * These two tests are the pair that closes it: the fallback genuinely cannot
 * save a catalog board, and the structured field is therefore the only thing
 * that can.
 */
test("no shipped look's staging can trigger the prose fallback, on purpose", async () => {
  const { STYLE_CATALOG } = await import("@/lib/projects/style-catalog");
  assert.ok(STYLE_CATALOG.length >= 8, "the catalog must actually be populated");

  for (const entry of STYLE_CATALOG) {
    const { warnings } = M.planStoryboardShots({
      board: board(
        /* A cast panel with NO shotSize -- exactly what generateStoryboardBoard
         * used to write for every panel it produced. */
        [panel({ id: "a", order: 0, beat: "the approach", sketchPrompt: "Zero walks a raised walkway" })],
        entry.seed,
      ),
      characters: [ZERO],
    });
    assert.deepEqual(
      warnings.filter((w) => w.code === "cast-staged-too-wide"), [],
      `${entry.id} triggered the prose fallback; the catalog is meant to carry no occupancy language, `
      + "so if this fires the fallback has become load-bearing again and this test's premise is stale",
    );
  }
});

test("a generated-shaped cast panel WITH a shot size is caught on a real catalog look", async () => {
  const { STYLE_CATALOG } = await import("@/lib/projects/style-catalog");
  const look = STYLE_CATALOG[0];

  const { warnings } = M.planStoryboardShots({
    board: board([
      panel({ id: "a", order: 0, beat: "the approach", shotSize: "wide", sketchPrompt: "Zero walks a raised walkway" }),
      panel({ id: "b", order: 1, beat: "held in the light", shotSize: "close", sketchPrompt: "Zero turns to the camera" }),
    ], look.seed),
    characters: [ZERO],
  });

  const framing = warnings.filter((w) => w.code === "cast-staged-too-wide");
  assert.equal(framing.length, 1, `expected the framing warning on ${look.id}, got: ${JSON.stringify(warnings)}`);
  assert.match(framing[0].message, /the approach/);
  assert.doesNotMatch(framing[0].message, /held in the light/, "the close panel is fine");
});

/**
 * THE ADVISORY MUST SAY WHERE THE CAST CAME FROM, because the two sources have
 * different fixes and only one of them is a control that exists.
 *
 * A panel cast by its own WORDS is uncast by editing that panel's beat and
 * prompt. A panel cast by the SCENE BAND has no per-panel switch at all -- the
 * band toggle's own tooltip says "is in every shot of this scene" and means it.
 * Telling both cases "take the cast off it" sent half of them looking for a
 * control that is not there.
 */
test("a BAND-cast wide panel is told the routes that exist for a band", () => {
  const { warnings } = M.planStoryboardShots({
    board: {
      ...board([
        /* Prose names nobody, so the cast can only have come from the band. */
        panel({ id: "a", order: 0, beat: "the approach", shotSize: "wide", sceneNumber: 1,
          sketchPrompt: "a raised walkway between two glass towers" }),
      ]),
      sceneCast: { 1: [ZERO.id] },
    },
    characters: [ZERO],
  });
  const framing = warnings.filter((w) => w.code === "cast-staged-too-wide");
  assert.equal(framing.length, 1, `expected the framing warning, got ${JSON.stringify(warnings)}`);
  assert.match(framing[0].message, /comes from the SCENE's cast/);
  assert.match(framing[0].message, /no per-panel switch/);
  assert.doesNotMatch(
    framing[0].message, /editing that panel's beat and prompt is enough/,
    "must NOT offer the prose fix, which does not apply to a band",
  );
});

test("a PROSE-cast wide panel is told to edit that panel", () => {
  const { warnings } = M.planStoryboardShots({
    board: board([
      panel({ id: "a", order: 0, beat: "the approach", shotSize: "wide", sceneNumber: 1,
        sketchPrompt: "Zero walks a raised walkway between two glass towers" }),
    ]),
    characters: [ZERO],
  });
  const framing = warnings.filter((w) => w.code === "cast-staged-too-wide");
  assert.equal(framing.length, 1);
  assert.match(framing[0].message, /comes from the panel's own words/);
  assert.doesNotMatch(framing[0].message, /no per-panel switch/, "the prose case HAS a per-panel fix");
});

/**
 * AN UNSIZED CAST PANEL IS THE 46px CASE, AND IT IS THE DEFAULT PATH.
 *
 * `STORYBOARD_SHOT_SIZES`'s "unset" entry has `clause: ""`, so a panel with no
 * size adds NO framing sentence, and AGENTS.md records that wide is the sketch
 * lane's own default. So an unsized cast panel renders effectively wide while
 * matching neither branch of `panelStagedWide`.
 *
 * That is not an edge case. The board's "Add panel" button posts
 * `{beat, sketchPrompt}` and nothing else, so every hand-authored panel is born
 * unsized -- measured after the generator was fixed: a cast panel added through
 * the UI's own payload produced zero framing warnings on all eight catalog
 * looks, which is the hole the generator fix was supposed to close.
 */
test("a cast panel that never said how big the subject is IS warned", async () => {
  const { STYLE_CATALOG } = await import("@/lib/projects/style-catalog");
  for (const entry of STYLE_CATALOG) {
    const { warnings } = M.planStoryboardShots({
      board: board([
        panel({ id: "a", order: 0, beat: "the approach", sketchPrompt: "Zero walks a raised walkway" }),
      ], entry.seed),
      characters: [ZERO],
    });
    const unsized = warnings.filter((w) => w.code === "cast-without-shot-size");
    assert.equal(unsized.length, 1, `${entry.id} left an unsized cast panel unwarned`);
    assert.match(unsized[0].message, /46 pixels/, "and carries the measured reason");
  }
});

test("a panel that DID say its size raises no unsized warning", () => {
  for (const shotSize of ["wide", "medium", "close", "full", "detail"]) {
    const { warnings } = M.planStoryboardShots({
      board: board([panel({ id: "a", order: 0, shotSize, sketchPrompt: "Zero walks a walkway" })]),
      characters: [ZERO],
    });
    assert.equal(
      warnings.filter((w) => w.code === "cast-without-shot-size").length, 0,
      `${shotSize} is a decision and must not be reported as an absence`,
    );
  }
});

test("an UNCAST panel with no size is not warned, because there is no face to lose", () => {
  const { warnings } = M.planStoryboardShots({
    board: board([panel({ id: "a", order: 0, sketchPrompt: "an empty platform at dawn" })]),
    characters: [ZERO],
  });
  assert.equal(warnings.filter((w) => w.code === "cast-without-shot-size").length, 0);
});

/**
 * WHERE THE CAST CAME FROM, corrected three ways after an adversarial audit
 * drove each case end to end.
 */
test("a panel cast by BOTH the band and its words is told the BAND route", () => {
  /*
   * `declared.some(id => !namedInText.includes(id))` read false here, so the
   * advisory said "editing that panel's beat and prompt is enough". Following
   * that advice left the panel cast by the band, still wide, and the same
   * warning fired again -- naming the band only the second time.
   */
  const { warnings } = M.planStoryboardShots({
    board: {
      ...board([panel({ id: "a", order: 0, beat: "the approach", shotSize: "wide", sceneNumber: 1,
        sketchPrompt: "Zero walks a raised walkway" })]),
      sceneCast: { 1: [ZERO.id] },
    },
    characters: [ZERO],
  });
  const framing = warnings.filter((w) => w.code === "cast-staged-too-wide");
  assert.equal(framing.length, 1);
  assert.match(framing[0].message, /comes from the SCENE's cast/, "the band still casts it after a prose edit");
  assert.doesNotMatch(framing[0].message, /comes from the panel's own words/);
});

test("a band entry for a character that no longer exists does NOT read as band cast", () => {
  /*
   * The band is filtered through the character library before it reaches the
   * cast, so a stale id contributes nothing -- and `deleteCharacter` prunes no
   * board, so stale ids persist. Counting them sent a prose-cast panel to
   * change a scene cast the band strip cannot even show, since that strip
   * renders one button per LIBRARY character.
   */
  const { warnings } = M.planStoryboardShots({
    board: {
      ...board([panel({ id: "a", order: 0, beat: "the approach", shotSize: "wide", sceneNumber: 1,
        sketchPrompt: "Zero walks a raised walkway" })]),
      sceneCast: { 1: ["char-deleted-ghost"] },
    },
    characters: [ZERO],
  });
  const framing = warnings.filter((w) => w.code === "cast-staged-too-wide");
  assert.equal(framing.length, 1);
  assert.match(framing[0].message, /comes from the panel's own words/, "the ghost band cast nobody");
  assert.doesNotMatch(framing[0].message, /comes from the SCENE's cast/);
});

test("a MIXED board names each group with its own route", () => {
  /*
   * The branch was board-wide (`stagedWideWithCast.some(...)`), so one
   * band-cast panel handed the band routes to every panel named -- including
   * ones whose scene has no band at all, whose real fix was then never offered.
   */
  const { warnings } = M.planStoryboardShots({
    board: {
      ...board([
        panel({ id: "a", order: 0, beat: "the approach", shotSize: "wide", sceneNumber: 1,
          sketchPrompt: "Zero walks a raised walkway" }),
        panel({ id: "b", order: 1, beat: "the yard", shotSize: "wide", sceneNumber: 2,
          sketchPrompt: "a wide empty yard under sodium light" }),
      ]),
      /* Scene 2 has a band; scene 1 has none. */
      sceneCast: { 2: [ZERO.id] },
    },
    characters: [ZERO],
  });
  const framing = warnings.filter((w) => w.code === "cast-staged-too-wide");
  assert.equal(framing.length, 1, "still ONE message");
  assert.match(framing[0].message, /panel 2 "the yard" comes from the SCENE's cast/i);
  assert.match(framing[0].message, /panel 1 "the approach" comes from the panel's own words/i);
});

/**
 * A LIBRARY HOLDING "Zero" AND "Zero Wisp" CAST BOTH FROM ONE MENTION.
 *
 * Found by generating a real board on the owner's own library, which holds
 * Zero, Bandwidth and Zero Wisp. The roof panels said "Zero Wisp stands on the
 * roof edge" and came back with TWO cast members each -- and on a single-cast
 * piece the build then refuses with `cast-policy` for a panel the producer
 * wrote correctly.
 *
 * The boundary test was never the bug: in "Zero Wisp stands", the name "Zero"
 * is preceded by the start of the string and followed by a SPACE, which is not
 * a word character, so it matches -- exactly as it must for a character
 * actually called Zero. What was missing is that the LONGEST name wins where
 * two overlap.
 */
const ZERO_WISP = { id: "char-zero-wisp", name: "Zero Wisp" };

test("naming the longer character does not also cast the shorter one", () => {
  const { shots } = M.planStoryboardShots({
    board: board([
      panel({ id: "a", order: 0, beat: "the roof", shotSize: "close",
        sketchPrompt: "Zero Wisp stands on the roof edge, feet on wet metal." }),
    ]),
    characters: [ZERO, BANDWIDTH, ZERO_WISP],
  });
  assert.deepEqual(shots[0].castMemberIds, [ZERO_WISP.id], "only the name that was written");
});

test("the shorter name still casts when it appears on its own", () => {
  /* The fix drops COVERED occurrences, not the character: a panel that names
   * Zero somewhere else still casts Zero. */
  const { shots } = M.planStoryboardShots({
    board: board([
      panel({ id: "a", order: 0, beat: "both", shotSize: "close",
        sketchPrompt: "Zero Wisp hangs above the racks while Zero watches from the aisle." }),
    ]),
    characters: [ZERO, BANDWIDTH, ZERO_WISP],
  });
  assert.deepEqual(
    [...shots[0].castMemberIds].sort(), [ZERO.id, ZERO_WISP.id].sort(),
    "two people are named here, and both are cast",
  );

  const alone = M.planStoryboardShots({
    board: board([
      panel({ id: "a", order: 0, beat: "one", shotSize: "close",
        sketchPrompt: "Zero stands on a flat roof surface." }),
    ]),
    characters: [ZERO, BANDWIDTH, ZERO_WISP],
  });
  assert.deepEqual(alone.shots[0].castMemberIds, [ZERO.id]);
});

test("an unrelated character sharing no words is unaffected", () => {
  const { shots } = M.planStoryboardShots({
    board: board([
      panel({ id: "a", order: 0, beat: "her", shotSize: "close",
        sketchPrompt: "Bandwidth sings at the microphone." }),
    ]),
    characters: [ZERO, BANDWIDTH, ZERO_WISP],
  });
  assert.deepEqual(shots[0].castMemberIds, [BANDWIDTH.id]);
});

/**
 * A PANEL'S OWN WORDS CAN CONTRADICT ITS SHOT SIZE, AND THE WORDS WIN.
 *
 * Measured 2026-08-29 on a generated board, end to end. A panel set to `medium`
 * -- whose clause reads "The figure fills the frame from the waist up" --
 * rendered a full-length figure with a 67px face, under the 82px judgeable
 * floor. Its prose read "Zero stands on a flat roof surface, FEET PLANTED in
 * damp concrete", and you cannot show the feet and fill the frame from the
 * waist up.
 *
 * That is this project's framing law arriving from inside the panel rather than
 * from a shot list: what the picture SAYS beats what the framing is called,
 * which is exactly why the clause is written physically in the first place.
 */
test("prose naming a body part the shot size cuts off is warned", () => {
  const { warnings } = M.planStoryboardShots({
    board: board([
      panel({ id: "a", order: 0, beat: "the roof", shotSize: "medium",
        sketchPrompt: "Zero stands on a flat roof surface, feet planted in damp concrete." }),
    ]),
    characters: [ZERO],
  });
  const fight = warnings.filter((w) => w.code === "prose-fights-the-shot-size");
  assert.equal(fight.length, 1);
  assert.match(fight[0].message, /the roof/);
  assert.match(fight[0].message, /feet/, "and it names the offending word");
  assert.match(fight[0].message, /67px/, "carrying the measurement");
});

test("a size that is MEANT to show the feet is not warned", () => {
  /* `wide` and `full` show the whole figure by definition; only the cutting
   * sizes can be contradicted. */
  for (const shotSize of ["wide", "full"]) {
    const { warnings } = M.planStoryboardShots({
      board: board([
        panel({ id: "a", order: 0, shotSize, sketchPrompt: "Zero stands, feet planted in concrete." }),
      ]),
      characters: [ZERO],
    });
    assert.equal(
      warnings.filter((w) => w.code === "prose-fights-the-shot-size").length, 0,
      `${shotSize} is meant to show the feet`,
    );
  }

  /* And an unsized panel has no clause to contradict. */
  const unsized = M.planStoryboardShots({
    board: board([panel({ id: "a", order: 0, sketchPrompt: "Zero stands, feet planted." })]),
    characters: [ZERO],
  });
  assert.equal(unsized.warnings.filter((w) => w.code === "prose-fights-the-shot-size").length, 0);
});

test("close cuts more than medium, and the warning follows the size", () => {
  const at = (shotSize, sketchPrompt) => M.planStoryboardShots({
    board: board([panel({ id: "a", order: 0, shotSize, sketchPrompt })]),
    characters: [ZERO],
  }).warnings.filter((w) => w.code === "prose-fights-the-shot-size").length;

  /* Waist is out of frame on a close shot and in frame on a medium one. */
  assert.equal(at("close", "Zero with his hands at his waist."), 1);
  assert.equal(at("medium", "Zero with his hands at his waist."), 0);
  /* Feet are out of both. */
  assert.equal(at("close", "Zero, boots on wet steel."), 1);
  assert.equal(at("medium", "Zero, boots on wet steel."), 1);
  /* And a panel that says nothing about the body is clean at every size. */
  assert.equal(at("close", "Zero turns toward the window light."), 0);
});

/**
 * ONE BIT THAT SUBTRACTS EVERYTHING.
 *
 * The framing advisory tells a producer that a wide establishing shot is often
 * the right picture and the CAST is what to remove -- at 46px a face cannot be
 * read at all, and conditioning it spends the ~24 GiB Qwen lane on nothing. For
 * a long time that advice pointed at no control: cast came from the scene band
 * unioned with the names in a panel's prose, and neither is per-panel.
 *
 * `castExcluded` is deliberately NOT a per-panel cast list. Cast already has six
 * writers, and a seventh implementation of "who inherits from whom" is the drift
 * this project keeps paying for. It subtracts, and nothing else.
 */
test("castExcluded overrules the scene band AND the panel's own words", () => {
  /*
   * Both sources, because the case it answers has the name in the prose: "Zero
   * walks a raised walkway" on a wide establishing shot. Excluding only the
   * band would leave the panel cast and the advice would still be a lie.
   */
  const { shots } = M.planStoryboardShots({
    board: {
      ...board([
        panel({ id: "a", order: 0, beat: "the approach", shotSize: "wide", sceneNumber: 1,
          castExcluded: true, sketchPrompt: "Zero walks a raised walkway between two towers." }),
        panel({ id: "b", order: 1, beat: "the window", shotSize: "close", sceneNumber: 1,
          sketchPrompt: "Zero looks up at one lit window." }),
      ]),
      sceneCast: { 1: [ZERO.id] },
    },
    characters: [ZERO],
  });
  assert.deepEqual(shots[0].castMemberIds, [], "the excluded panel casts nobody");
  assert.deepEqual(
    shots[1].castMemberIds, [ZERO.id],
    "and its neighbour in the same scene is untouched",
  );
});

test("excluding the cast silences the framing warning, because the advice worked", () => {
  /*
   * The loop that mattered: the advisory said "take the cast off it", the
   * producer does, and the warning must stop. It kept firing before, because
   * nothing per-panel could act on it.
   */
  const wide = (castExcluded) => M.planStoryboardShots({
    board: board([
      panel({ id: "a", order: 0, beat: "the approach", shotSize: "wide",
        ...(castExcluded ? { castExcluded: true } : {}),
        sketchPrompt: "Zero walks a raised walkway between two towers." }),
    ]),
    characters: [ZERO],
  }).warnings.map((w) => w.code);

  assert.ok(wide(false).includes("cast-staged-too-wide"), "it warns while the panel is cast");
  assert.equal(
    wide(true).includes("cast-staged-too-wide"), false,
    "and stops once the producer has done what it asked",
  );
});

test("an excluded panel is not reported as peopled-but-uncast either", () => {
  /*
   * That advisory exists to catch a panel that describes a person the library
   * does not know. An EXPLICIT exclusion is the producer saying so on purpose,
   * and warning about a decision they just made is how a rail teaches people to
   * stop reading it.
   */
  const codes = M.planStoryboardShots({
    board: board([
      panel({ id: "a", order: 0, shotSize: "wide", castExcluded: true,
        sketchPrompt: "A lone figure crosses the yard under sodium light." }),
    ]),
    characters: [ZERO],
  }).warnings.map((w) => w.code);
  assert.equal(codes.includes("peopled-but-uncast"), false);
});

// ── the cast limit, said on the board ────────────────────────────────────────

/*
 * `preflight` already refuses the whole build when a panel exceeds the piece's
 * cast limit, which is the right failure -- but it arrives after the sketching
 * is done. The fix is one project setting or one panel edit, and the producer
 * should be able to see that while still on the board.
 *
 * The case that motivated it: a panel's cast is the UNION of the scene band and
 * the names in its own prose, so setting a scene band -- the one surface for
 * saying who a scene is about -- can push a panel over the limit with no visible
 * edit to that panel.
 */

const twoHander = (castLimit) =>
  M.planStoryboardShots({
    board: {
      ...board([
        panel({ id: "a", order: 0, sceneNumber: 1, beat: "the booth", shotSize: "close",
          sketchPrompt: "Zero and Bandwidth stand shoulder to shoulder." }),
      ]),
      sceneCast: {},
    },
    characters: [ZERO, BANDWIDTH],
    ...(castLimit === undefined ? {} : { castLimit }),
  }).warnings.filter((w) => w.code === "panel-casts-more-than-the-policy-allows");

test("a two-person panel is flagged on a single-cast piece", () => {
  const [warning] = twoHander(1);
  assert.ok(warning, "a panel casting two people on a single-cast piece must be named");
  assert.equal(warning.panelId, "a");
  assert.match(warning.message, /casts 2 people \(Zero and Bandwidth\)/);
  assert.match(warning.message, /one per shot/);
  // It must say WHY a panel can be cast without being edited, or the producer
  // looks at the panel's own words and sees nothing wrong.
  assert.match(warning.message, /scene band AND/);
});

test("the same panel is fine on an ensemble piece", () => {
  assert.deepEqual(twoHander(2), [], "two is what the ensemble policy exists to allow");
});

test("an omitted cast limit makes the advisory less precise, never silent", () => {
  /*
   * The default is the most PERMISSIVE limit rather than "skip the check". A
   * caller that forgets the argument still gets the warning for a panel that no
   * policy would allow -- which is the difference between a check and something
   * that only looks like one (AGENTS.md 8a).
   */
  assert.deepEqual(twoHander(undefined), [], "two is within the widest policy");

  const three = M.planStoryboardShots({
    board: board([
      panel({ id: "a", order: 0, sceneNumber: 1, shotSize: "close",
        sketchPrompt: "Zero, Bandwidth and Zero Wisp fill the frame." }),
    ]),
    characters: [ZERO, BANDWIDTH, ZERO_WISP],
  }).warnings.filter((w) => w.code === "panel-casts-more-than-the-policy-allows");
  assert.equal(three.length, 1, "three people exceed every policy, so it fires with no limit given");
  assert.match(three[0].message, /casts 3 people/);
});

test("the scene band alone can trip it, with nothing wrong in the panel's own words", () => {
  // The exact shape the advisory exists for: the panel names one person, the
  // band declares another, and the union is two.
  const { warnings, shots } = M.planStoryboardShots({
    board: {
      ...board([
        panel({ id: "a", order: 0, sceneNumber: 2, shotSize: "close",
          sketchPrompt: "Zero stands on a flat roof surface." }),
      ]),
      sceneCast: { 2: [ZERO_WISP.id] },
    },
    characters: [ZERO, BANDWIDTH, ZERO_WISP],
    castLimit: 1,
  });
  assert.deepEqual(
    [...shots[0].castMemberIds].sort(),
    [ZERO.id, ZERO_WISP.id].sort(),
    "the union is what the build would refuse",
  );
  const [warning] = warnings.filter((w) => w.code === "panel-casts-more-than-the-policy-allows");
  assert.ok(warning, "the board must say so before the build does");
  assert.match(warning.message, /Zero/);
});

test("a panel that opted out of cast never trips it", () => {
  const { warnings } = M.planStoryboardShots({
    board: {
      ...board([
        panel({ id: "a", order: 0, sceneNumber: 2, castExcluded: true,
          sketchPrompt: "Zero and Bandwidth stand shoulder to shoulder." }),
      ]),
      sceneCast: { 2: [ZERO_WISP.id] },
    },
    characters: [ZERO, BANDWIDTH, ZERO_WISP],
    castLimit: 1,
  });
  assert.deepEqual(warnings.filter((w) => w.code === "panel-casts-more-than-the-policy-allows"), []);
});

// ── the clip text must never carry a name, however the cast resolved ─────────

test("EXCLUDING A PANEL'S CAST STILL STRIPS THE NAME FROM THE CLIP TEXT", () => {
  /*
   * The strip list used to be mapped from `castMemberIds`, so `castExcluded` --
   * which empties the cast -- emptied the strip list too, and the name it was
   * meant to remove survived into the clip prompt verbatim. LTX 2.5 generates
   * joint audio, so per AGENTS.md section 8 that name is SUNG: a clip prompt
   * reading "Bandwidth sings into the microphone" produced audio of her singing
   * the word bandwidth.
   *
   * It was the exact opposite of the checkbox's own promise ("Overrides the
   * scene's cast and any name in the words") and of the remedy the
   * `cast-staged-too-wide` advisory hands a producer for a wide panel. Nothing
   * caught it: `peopled-but-uncast` is deliberately suppressed on an excluded
   * panel, and the shot card's name-leak backstop reads `castDescriptors`, which
   * only casting a shot populates -- so on a board where every peopled panel is
   * excluded, that map is empty and the backstop never fires.
   *
   * `castExcluded` is about CONDITIONING, not about the prose.
   */
  const withExclusion = (castExcluded) => M.planStoryboardShots({
    board: {
      ...board([
        panel({ id: "a", order: 0, sceneNumber: 1, shotSize: "wide",
          sketchPrompt: "Zero Wisp stands on the roof edge, feet on wet metal railing.",
          ...(castExcluded ? { castExcluded: true } : {}) }),
      ]),
      sceneCast: {},
    },
    characters: [ZERO, BANDWIDTH, ZERO_WISP],
  }).shots[0];

  const cast = withExclusion(false);
  const excluded = withExclusion(true);

  assert.deepEqual(excluded.castMemberIds, [], "excluding must still empty the cast");
  assert.notDeepEqual(cast.castMemberIds, [], "the control must actually be cast");

  for (const [label, shot] of [["cast", cast], ["castExcluded", excluded]]) {
    assert.doesNotMatch(
      shot.motionPrompt,
      /Zero Wisp/,
      `${label}: the clip text carries a character name, and LTX 2.5 sings it`,
    );
    assert.match(shot.motionPrompt, /roof edge/, `${label}: the rest of the beat must survive`);
  }

  // The KEYFRAME prompt is the asymmetric half and KEEPS the name -- the
  // conditioned lane needs the text to put the person in frame. If this ever
  // flips, the two halves of AGENTS.md section 8's rule have been confused.
  assert.match(cast.prompt, /Zero Wisp/, "the keyframe prompt keeps names");
});

test("a name declared only by the scene band is stripped from the clip text too", () => {
  // The band is a third way a name reaches the composer, and the strip list has
  // to cover all three: the band, the prose, and the resolved cast.
  const { shots } = M.planStoryboardShots({
    board: {
      ...board([
        panel({ id: "a", order: 0, sceneNumber: 2, shotSize: "close",
          sketchPrompt: "Zero stands on a flat roof surface." }),
      ]),
      sceneCast: { 2: [ZERO_WISP.id] },
    },
    characters: [ZERO, BANDWIDTH, ZERO_WISP],
    castLimit: 2,
  });
  assert.doesNotMatch(shots[0].motionPrompt, /Zero Wisp|Zero\b/, shots[0].motionPrompt);
});

// ── the composed prompt is what the shot stores, and it is longer ───────────

/*
 * AT THE FIELD CAP ON EVERY FIELD, so a beat near the panel cap composes past
 * the shot's ceiling: the ceiling is 8,000 since 2026-09-02 and the walk
 * below must straddle it, which a 300-character contract cannot reach.
 */
const PROMPT_CONTRACT = {
  version: 3,
  world: "W".repeat(1000),
  staging: "S".repeat(1000),
  light: "L".repeat(1000),
  filmLook: "F".repeat(1000),
  tags: "T".repeat(1000),
  styleTags: "Y".repeat(1000),
};

/*
 * A DENSE filler, not a repeated sentence.
 *
 * The first fixture repeated "A figure on a platform. " and sliced it, and the
 * composed length then jumped 1999 -> 2002 as trailing punctuation was trimmed
 * -- so the ceiling itself was unreachable and an off-by-one in the advisory was
 * invisible. Verified by printing the window. A single-token filler makes every
 * composed length reachable, so the boundary can actually be landed on.
 */
const planWithProse = (chars) => M.planStoryboardShots({
  board: {
    ...board([panel({ id: "a", order: 0, sceneNumber: 1, shotSize: "close",
      sketchPrompt: `A figure ${"x".repeat(Math.max(0, chars - 9))}` })]),
    styleContract: PROMPT_CONTRACT,
  },
  characters: [],
});

test("A PANEL WHOSE COMPOSED PROMPT WILL BE REFUSED IS NAMED ON THE BOARD", async () => {
  /*
   * The panel editor's maxLength is 2000 and a Shot's prompt ceiling is also
   * 2000 -- but the composed keyframe text is the panel's words PLUS the board's
   * style contract and picture clauses. Measured here: with every contract field
   * at its own 400-character maximum, 500 characters of prose compose to 1,829.
   * So a producer writes prose the editor accepts, SKETCHES the whole board
   * successfully, and the build then refuses the entire thing with a message
   * naming a raw panel UUID that no surface renders.
   *
   * The sketch lane already solved this by DERIVING its ceiling, and wrote down
   * why: copying the raw-box literal "would refuse an already-stored,
   * already-accepted panel ... at ADMISSION, long after the producer saved it."
   * The build path copied the literal anyway, so the same failure arrived
   * through a second door (AGENTS.md 8a).
   */
  const { PROMPT_TEXT_MAX_LENGTH } = await import("@/lib/projects/prompt-text");

  const short = planWithProse(200);
  assert.deepEqual(
    short.warnings.filter((w) => w.code === "composed-prompt-too-long"),
    [],
    "ordinary prose must not warn",
  );
  assert.ok(
    short.shots[0].prompt.length > 200 + 500,
    `the fixture must compose a real overhead; got ${short.shots[0].prompt.length}`,
  );

  const over = planWithProse(2000);
  const [warning] = over.warnings.filter((w) => w.code === "composed-prompt-too-long");
  assert.ok(warning, `expected a warning; composed to ${over.shots[0].prompt.length} chars`);
  assert.equal(warning.panelId, "a", "and it must name WHICH panel");
  assert.match(warning.message, new RegExp(String(PROMPT_TEXT_MAX_LENGTH.toLocaleString())));
  assert.match(warning.message, /Shorten this panel's words by about [\d,]+/);
  // It must explain why the number is bigger than what they typed.
  assert.match(warning.message, /longer than what you typed/);
});

test("the board's warning and the build's refusal agree about which panels are too long", async () => {
  /*
   * AGENTS.md 8a: the advisory and `validateAddShotInput` are two readings of
   * one limit, compared by BEHAVIOUR rather than by reading either one.
   *
   * Driven off the COMPOSED length rather than a list of prose lengths. A first
   * version sampled five fixed prose lengths, and the composed result jumps more
   * than one character per prose character, so no sample landed on the limit and
   * an off-by-one in the advisory was invisible. This walks every composed
   * length in a window straddling the ceiling, so both sides of the boundary are
   * always covered whatever the composition overhead turns out to be.
   */
  const { validateAddShotInput } = await import("@/lib/projects/validate");
  const { PROMPT_TEXT_MAX_LENGTH } = await import("@/lib/projects/prompt-text");
  const refusedAt = (plan) => Boolean(validateAddShotInput({
    label: "a panel",
    sceneNumber: 1,
    storyboardPanelId: "a",
    seed: plan.shots[0].seed,
    durationSeconds: plan.shots[0].durationSeconds,
    prompt: plan.shots[0].prompt,
    ...(plan.shots[0].motionPrompt ? { motionPrompt: plan.shots[0].motionPrompt } : {}),
  }));
  const warnedAt = (plan) => plan.warnings.some((w) => w.code === "composed-prompt-too-long");

  const seen = new Map();
  for (let chars = 1; chars <= 2000; chars += 1) {
    const plan = planWithProse(chars);
    const composed = plan.shots[0].prompt.length;
    // Only the window around the ceiling matters, and every composed length in
    // it must be checked -- that is the whole point of walking rather than
    // sampling.
    if (composed < PROMPT_TEXT_MAX_LENGTH - 40 || composed > PROMPT_TEXT_MAX_LENGTH + 40) continue;
    seen.set(composed, true);
    assert.equal(
      warnedAt(plan),
      refusedAt(plan),
      `${chars} chars composed to ${composed}: the board ${warnedAt(plan) ? "warned" : "did not warn"} `
        + `but the build ${refusedAt(plan) ? "refuses" : "accepts"} -- these must never disagree`,
    );
  }
  assert.ok(
    seen.size >= 20,
    `the walk must actually straddle the ceiling; only ${seen.size} composed lengths landed in the window`,
  );
  assert.ok(
    [...seen.keys()].some((n) => n <= PROMPT_TEXT_MAX_LENGTH)
      && [...seen.keys()].some((n) => n > PROMPT_TEXT_MAX_LENGTH),
    "the window must cover both sides of the limit",
  );
});

/* -------------------------------------------------------------------------- *
 * THE SCENE BAND'S SETTING REACHES THE KEYFRAME AT BUILD (#58), in the same
 * place the sketch put it, and an absent one changes nothing.
 * -------------------------------------------------------------------------- */
test("a band's setting is composed into every built shot's keyframe prompt, after the producer's words", () => {
  const panels = [
    panel({ id: "a", order: 0, sketchPrompt: "a raised walkway between two towers" }),
    panel({ id: "b", order: 1, sketchPrompt: "Zero at the rail, looking down" }),
  ];
  const withSetting = M.planStoryboardShots({
    board: { ...board(panels, CONTRACT), sceneSetting: { 1: "the rooftop at dusk, wet gravel." } },
    characters: [ZERO],
  });
  assert.equal(withSetting.shots.length, 2);
  assert.ok(
    withSetting.shots[0].prompt.startsWith("a raised walkway between two towers. the rooftop at dusk, wet gravel. "),
    withSetting.shots[0].prompt,
  );
  assert.ok(
    withSetting.shots[1].prompt.startsWith("Zero at the rail, looking down. the rooftop at dusk, wet gravel. "),
    "the producer's words lead every panel of the band, then the setting",
  );

  /* Absent, the build composes the exact bytes it composed before the field existed. */
  const without = M.planStoryboardShots({ board: board(panels, CONTRACT), characters: [ZERO] });
  const emptied = M.planStoryboardShots({
    board: { ...board(panels, CONTRACT), sceneSetting: { 1: "   " } }, characters: [ZERO],
  });
  assert.deepEqual(emptied.shots.map((s) => s.prompt), without.shots.map((s) => s.prompt));

  /* And another band's setting does not leak into this one. */
  const other = M.planStoryboardShots({
    board: { ...board(panels, CONTRACT), sceneSetting: { 2: "the platform" } }, characters: [ZERO],
  });
  assert.deepEqual(other.shots.map((s) => s.prompt), without.shots.map((s) => s.prompt));
});

test("a built shot follows its panel: the refresh patch carries only what the plan changed, never the seed", () => {
  const planned = {
    panelId: "p1", order: 0, sceneNumber: 1, beat: "the platform", durationSeconds: 5, seed: 7,
    prompt: "a long empty railway platform at dawn. post-industrial rail", motionPrompt: "The camera holds its framing throughout.", castMemberIds: [],
  };
  const shot = { id: "s1", index: 1, storyboardPanelId: "p1", prompt: planned.prompt, motionPrompt: planned.motionPrompt, durationSeconds: 5, seed: 999, castMemberIds: [] };
  assert.equal(M.storyboardShotRefreshPatch(shot, planned), null, "in line: nothing to write");
  const moved = M.storyboardShotRefreshPatch({ ...shot, prompt: "old world words", durationSeconds: 4 }, planned);
  assert.deepEqual(moved, { prompt: planned.prompt, durationSeconds: 5 }, "only the two fields that differ; the seed is never in the patch");
  assert.deepEqual(M.storyboardShotRefreshPatch({ ...shot, motionPrompt: null }, planned), { motionPrompt: planned.motionPrompt });
  assert.deepEqual(M.storyboardShotRefreshPatch(shot, { ...planned, motionPrompt: "" }), { motionPrompt: null }, "an empty plan is null, the build's own 'fall back to the still prompt'");
  assert.deepEqual(M.storyboardShotRefreshPatch({ ...shot, castMemberIds: undefined }, planned), { castMemberIds: [] }, "inherit is not nobody: the build always writes the set");
  assert.equal(M.storyboardShotRefreshPatch({ ...shot, castMemberIds: ["b", "a"] }, { ...planned, castMemberIds: ["a", "b"] }), null, "order does not matter in a cast");
  assert.equal(M.storyboardShotRefreshPatch({ ...shot, prompt: "kept" }, { ...planned, prompt: "   " }), null, "an empty planned prompt leaves the producer's text alone");

  const plan = { shots: [planned, { ...planned, panelId: "p2", prompt: "second", motionPrompt: "" }] };
  const shots = [
    { ...shot, id: "s2", index: 2, storyboardPanelId: "p2", prompt: "second", motionPrompt: null },
    { ...shot, id: "s1", index: 1, prompt: "stale" },
    { ...shot, id: "s3", index: 3, storyboardPanelId: null, prompt: "hand-made" },
  ];
  const stale = M.staleStoryboardShots(shots, plan);
  assert.deepEqual(stale.map((entry) => entry.shot.id), ["s1"], "s2 is in line, s3 came from no panel");
  assert.deepEqual(stale[0].patch, { prompt: planned.prompt });
});

test("a piece with nobody in it never summons a figure: the framing describes the place on both lanes, and a cast piece is byte-identical", () => {
  const PERSON = /\b(figure|face|hands|head to toe|waist|shoulders|them)\b/i;
  const longestFigure = Math.max(...T.STORYBOARD_SHOT_SIZES.map((size) => size.clause.length));
  for (const size of T.STORYBOARD_SHOT_SIZES) {
    assert.doesNotMatch(size.emptyClause, PERSON, `${size.id}: the empty clause is the place's`);
    assert.ok(size.emptyClause.length <= longestFigure, `${size.id}: no longer than the longest figure clause, so the admission ceiling does not move`);
    assert.equal(size.emptyClause === "", size.id === "unset", "unset composes to nothing; every other size has a place clause");
  }
  const picture = { shotSize: "close", subjectPlacement: "centred" };
  const cast = T.composeStoryboardSketchPrompt("an empty platform at dawn", CONTRACT, "drawn", picture, "graphite", "");
  const castStill = T.composeStoryboardSketchPrompt("an empty platform at dawn", CONTRACT, "drawn", picture, "graphite", "", false);
  assert.equal(cast, castStill, "false is the default: every existing prompt is byte-identical");
  assert.match(cast, /The figure fills the frame from the shoulders up/);
  const nobody = T.composeStoryboardSketchPrompt("an empty platform at dawn", CONTRACT, "drawn", picture, "graphite", "", true);
  assert.doesNotMatch(nobody, PERSON, "no figure, no placement, no posture");
  assert.match(nobody, /One surface fills the frame, seen from close range/);
  assert.ok(nobody.startsWith("an empty platform at dawn."), "the producer's words still lead");
  const keyNobody = T.composeStoryboardKeyframePrompt("an empty platform at dawn", CONTRACT, picture, [], "", true);
  const keyCast = T.composeStoryboardKeyframePrompt("an empty platform at dawn", CONTRACT, picture, [], "");
  assert.doesNotMatch(keyNobody, PERSON);
  assert.match(keyCast, /The figure fills the frame/);
  const CLAUSE = "One surface fills the frame, seen from close range, its detail large and the background soft behind";
  for (const [lane, text] of [["sketch", nobody], ["keyframe", keyNobody]]) {
    assert.ok(text.indexOf(CLAUSE) > text.indexOf(CONTRACT.world), `${lane}: the framing clause follows the shared language, where the figure clause always sat`);
  }

  const board = boardFixture([panel({ shotSize: "close" })], CONTRACT);
  const none = M.planStoryboardShots({ board, characters: [], castLimit: 0 });
  assert.doesNotMatch(none.shots[0].prompt, PERSON, "a cast limit of 0 is the none policy");
  const single = M.planStoryboardShots({ board, characters: [], castLimit: 1 });
  assert.match(single.shots[0].prompt, /The figure fills the frame/);

  const project = { id: "p", width: 1920, height: 1088 };
  const a = PC.storyboardPanelSourceSnapshot(project, { ...panel({ shotSize: "close" }) }, CONTRACT, "drawn", "graphite", "", false);
  const b = PC.storyboardPanelSourceSnapshot(project, { ...panel({ shotSize: "close" }) }, CONTRACT, "drawn", "graphite", "", true);
  assert.notEqual(a.composedPrompt, b.composedPrompt);
  assert.notEqual(PC.storyboardPanelSourceSha256(a), PC.storyboardPanelSourceSha256(b), "nobody is inside the CAS token");
});

test("a panel's camera destination reaches the planned clip text", () => {
  /*
   * THE WIRING TEST, and it exists because its absence was demonstrated.
   *
   * The destination field, its validator, its judge and the composer all had
   * unit tests and all passed while `planStoryboardShots` did not pass the
   * panel's value through at all. Deleting that one argument broke nothing —
   * which is the exact "declared control nothing can turn" defect this session
   * found three separate times, most recently a speed slot that was declared,
   * shown in the panel, and bound by no lane path.
   *
   * A unit test on a composer cannot see which arguments its CALLER supplies.
   * So this goes panel -> plan -> motionPrompt and reads the text.
   */
  const destination = "the concrete ceiling and the lamps burning above";
  const { shots } = M.planStoryboardShots({
    board: board([panel({ camera: "tilt-up", cameraDestination: destination })]),
    characters: [],
  });
  assert.equal(shots.length, 1);
  assert.ok(
    shots[0].motionPrompt.includes(destination),
    `the panel's destination must reach the clip text; got: ${shots[0].motionPrompt}`,
  );

  /* And the shipped fallback must not carry the phrasing that hallucinated (§8bo). */
  const { shots: plain } = M.planStoryboardShots({
    board: board([panel({ camera: "tilt-up" })]),
    characters: [],
  });
  assert.doesNotMatch(plain[0].motionPrompt, /what stands above/i);
});
