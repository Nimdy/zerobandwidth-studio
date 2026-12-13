import { test } from "node:test";
import assert from "node:assert/strict";

/**
 * The storyboard board's vocabulary and the two pure functions that render it.
 *
 * The board exists because the obvious place for camera arrows is a trap:
 * `Shot.cameraMove` blocks BOTH keyframe policies and is pinned `null` inside
 * both hashed source snapshots, so writing an arrow there would silently
 * disable keyframe rendering on every directed shot. See
 * `docs/STORYBOARD_CAMERA_MOVE_TRAP.md`. These tests pin the properties that
 * keep the board on its own record and out of every prompt.
 */
const M = await import("@/lib/projects/storyboard-board-types");
const PRESETS = await import("@/lib/projects/presets");

test("the vocabulary is the owner's own, transcribed rather than invented", () => {
  /*
   * Thirteen moves, read off four of the owner's real storyboards
   * (docs/STORYBOARD_ARROW_GRAMMAR.md). The set is small on purpose: the
   * producer's boards contain no dolly zoom, no whip pan, no handheld and no
   * orbit, and adding moves nobody uses is how a picker becomes unusable.
   */
  const ids = M.STORYBOARD_CAMERA_MOVES.map((move) => move.id);
  assert.equal(new Set(ids).size, ids.length, "ids must be unique");
  assert.equal(ids.length, 13);
  for (const required of ["static", "push-in", "pull-back", "lateral-tracking", "tilt-up"]) {
    assert.ok(ids.includes(required), `${required} is in every one of the owner's boards`);
  }
  for (const absent of ["orbit", "handheld", "whip-pan", "aerial", "dolly-zoom"]) {
    assert.ok(!ids.includes(absent), `${absent} appears in no board of the owner's and must not be offered`);
  }
});

test("every move id resolves, and an unknown one degrades to static rather than undefined", () => {
  for (const move of M.STORYBOARD_CAMERA_MOVES) {
    assert.equal(M.storyboardCameraMove(move.id).id, move.id);
    assert.ok(M.isStoryboardCameraMoveId(move.id));
  }
  // A stored board from a future version must render, not crash the editor.
  assert.equal(M.storyboardCameraMove("not-a-move").id, "static");
  assert.equal(M.isStoryboardCameraMoveId("not-a-move"), false);
  assert.equal(M.isStoryboardCameraMoveId(null), false);
});

test("blue arrows are DERIVED from the move, and stay inside the panel frame", () => {
  /*
   * Derived, not stored per panel: that is what keeps the enum authoritative,
   * so a caption and its drawing can never disagree. Coordinates are normalised
   * to the panel, so an arrow outside 0..1 would draw off the art.
   */
  for (const move of M.STORYBOARD_CAMERA_MOVES) {
    for (const arrow of move.arrows) {
      for (const [name, point] of [["from", arrow.from], ["to", arrow.to]]) {
        for (const axis of ["x", "y"]) {
          assert.ok(
            point[axis] >= 0 && point[axis] <= 1,
            `${move.id} ${name}.${axis} = ${point[axis]} is outside the panel frame`,
          );
        }
      }
      assert.ok(
        arrow.from.x !== arrow.to.x || arrow.from.y !== arrow.to.y,
        `${move.id} has a zero-length arrow, which draws nothing`,
      );
    }
  }
});

test("a move that does not move the camera draws no camera arrow", () => {
  // The producer's grammar: blue is the CAMERA, and a locked-off frame is a
  // real state rather than an absence. Five consecutive `static` panels appear
  // in their scene 2.
  for (const move of M.STORYBOARD_CAMERA_MOVES) {
    if (move.layer === "camera") {
      assert.ok(move.arrows.length > 0, `${move.id} claims to move the camera and draws nothing`);
    } else {
      assert.equal(move.arrows.length, 0, `${move.id} does not move the camera and must draw no blue arrow`);
    }
  }
  assert.equal(M.storyboardCameraMove("static").layer, "none");
  assert.equal(M.storyboardCameraMove("static-sway").layer, "subject");
});

test("the caption is derived in the producer's own form", () => {
  // `#n <beat> | <move>`, byte-for-byte the shape of their boards, and derived
  // so it is never authored twice and cannot drift from the move.
  assert.equal(
    M.storyboardPanelCaption({ order: 0, beat: "archive hall revealed", camera: "push-in" }),
    "#1 archive hall revealed | slow push-in",
  );
  assert.equal(
    M.storyboardPanelCaption({ order: 5, beat: "dust drifts, space breathes", camera: "static" }),
    "#6 dust drifts, space breathes | static",
  );
});

test("the sketch prompt keeps the producer's words byte-for-byte as a prefix", () => {
  /*
   * The same guarantee `composeSheetPrompt` gives. AGENTS.md records that
   * telling a producer their box was "the only text the lane submits" was FALSE
   * and had to be corrected, so the composition is real and must be disclosed —
   * but their words are never rewritten.
   */
  const authored = "a vast dark archive hall, floating scrolls, amber lamplight";
  const composed = M.composeStoryboardSketchPrompt(authored);
  assert.ok(composed.startsWith(authored), "the producer's words must lead, unmodified");
  /*
   * The DEFAULT medium's clause, read from the constant rather than named. This
   * asserted `STORYBOARD_SKETCH_STYLE_CLAUSE`, which is specifically the
   * GRAPHITE clause -- true only while graphite was the default, and silently
   * wrong the day it moved. Written this way the test survives a default change
   * and still fails if composition stops adding a medium at all.
   */
  assert.ok(composed.includes(
    M.storyboardSketchMediumClause(M.STORYBOARD_SKETCH_MEDIUM_DEFAULT),
  ));
});

test("exclusions in the style clause are stated POSITIVELY", () => {
  /*
   * z-image runs at cfg 1, where a negative is not weak but NOT EVALUATED. So
   * "no text" would do nothing at all; "a clean unlettered frame" is the same
   * intent on the side that is read.
   */
  const clause = M.STORYBOARD_SKETCH_STYLE_CLAUSE;
  /*
   * The PROPERTY, not a particular word. This asserted /unlettered/ until the
   * clause was rewritten at version 2, and a correct rewording read as a
   * regression -- the same over-specification that has caught this project
   * before. What matters is that no negative phrasing appears, because at cfg 1
   * a negative is not weak but NOT EVALUATED, so it would do nothing while
   * reading to a human as though it did.
   */
  assert.doesNotMatch(
    clause,
    /\bno\s|\bnot\s|\bwithout\b|\bavoid\b|\bnever\b|\bexclude\b/i,
    "a negative phrasing here is inert at cfg 1 and misleads whoever reads it",
  );
  assert.ok(clause.length > 40, "the clause must actually describe the look");
});

test("NO camera language reaches the sketch prompt, for any move", () => {
  /*
   * A sketch is a STILL. A camera clause buys nothing in one, and AGENTS.md
   * measured a clause merely NAMING the camera moving it far enough to evict a
   * performer from frame. `clipPhrase` exists as a table for a later phase and
   * has no caller; this asserts it stays that way, because wiring it up is
   * exactly the kind of thing a later session does helpfully.
   */
  for (const move of M.STORYBOARD_CAMERA_MOVES) {
    const composed = M.composeStoryboardSketchPrompt("a lone car at a red light");
    /*
     * THE CAMERA SENSE of each word, as in the medium-clause guard in
     * storyboard-style-contract.test.mjs: "drift" and "drifts" are the
     * camera's; "drifting motes" is the pencil idiom's, measured in the
     * prompt that drew the owner's reference panel.
     */
    assert.doesNotMatch(composed, /camera|push-in|pull-back|tilt|track|crane|\bdrifts?\b/i,
      `the composed sketch prompt names camera motion while ${move.id} is selected`);
  }
});

test("clipPhrase is plain, names nobody, and every MOVING phrase says how the frame ends", () => {
  /*
   * The vendor's prompting guide (open-source and API copies, re-read
   * 2026-09-02): "specify how and when the camera moves; describing how
   * subjects appear after the movement helps the model complete the motion
   * accurately". The first wording stopped at "then holds" -- the end of the
   * MOVE, nothing about the picture it ends on. Asserted on the DATA: a moving
   * phrase (one that draws arrows) must carry its ending as "now ..." or
   * "ending ...", and a holding phrase need not, because its end IS its start.
   */
  for (const move of M.STORYBOARD_CAMERA_MOVES) {
    if (move.id === "static") {
      assert.equal(move.clipPhrase, null, "a locked-off camera is a MARKER in the guided contract, not a sentence");
      continue;
    }
    assert.equal(typeof move.clipPhrase, "string");
    assert.ok(move.clipPhrase.length > 0);
    /*
     * The uniformity guard, with ONE allowed exception.
     *
     * Its point is that wording cannot drift move to move, and a shared
     * constant satisfies that more strongly than a prefix does: there is
     * exactly one copy of it in the repo. The exception is
     * `HELD_FRAMING_PHRASE` — the only sentence measured to hold a framing
     * (0.97x, §8v), carried by both subject-layer moves because they want the
     * camera still and asking for stillness demonstrably does not deliver it
     * (3 of 10, §8r). Identity is asserted, not a pattern, so a reworded copy
     * still fails here: the measurement is of those exact words.
     */
    if (move.clipPhrase !== PRESETS.HELD_FRAMING_PHRASE) {
      assert.match(move.clipPhrase, /^The camera /, "kept plain and uniform, so wording cannot drift move to move");
    }
    assert.ok(move.clipPhrase.endsWith("."));
    assert.doesNotMatch(move.clipPhrase, /\b(wide|close|medium|close-up)\b/i, `${move.id}: the start frame owns composition; no shot-size word in a move`);
    if (move.arrows.length > 0) {
      assert.match(move.clipPhrase, /\b(now|ending)\b/, `${move.id} moves the camera and must say how the frame ends: ${move.clipPhrase}`);
    }
  }
});

test("the caps are present and ordered sanely", () => {
  // Sized against the owner's reference film (15 scenes, 108 shots), not a
  // round number: a cap that cannot hold one real piece is a bug a producer
  // finds halfway through boarding.
  assert.ok(M.STORYBOARD_MAX_PANELS >= 108 && M.STORYBOARD_MAX_PANELS <= 500);
  assert.ok(M.STORYBOARD_MAX_SUBJECT_ARROWS > 0);
  assert.ok(M.STORYBOARD_MAX_BEAT_CHARS < M.STORYBOARD_MAX_SKETCH_PROMPT_CHARS);
  // The same ceiling every other z-image contract uses.
  assert.equal(M.STORYBOARD_MAX_SEED, 2_147_483_647);
});

test("the style clause version tracks its wording, so a rewrite is never silent", () => {
  /*
   * The clause is inside the source snapshot. Re-wording it changes every
   * panel's composed prompt and therefore every SHA, which is exactly the kind
   * of change that must be VISIBLE as a divergence rather than quietly altering
   * what a re-render produces.
   *
   * Version 2 exists because version 1 opened with "Storyboard sketch:" and the
   * model drew a storyboard PAGE -- a large frame, an inset frame and an empty
   * caption box. Correct reading of the words, wrong thing entirely.
   */
  assert.ok(M.STORYBOARD_SKETCH_STYLE_VERSION >= 3);
  /*
   * Version 3 exists because five panels sharing one style sentence came back in
   * five different media. The panels carried the FILM's colour world and the
   * clause asked for monochrome, so the model split the difference differently
   * each time. The clause must now subordinate colour explicitly rather than
   * relying on the producer never mentioning it -- they will, and they should.
   */
  assert.match(
    M.STORYBOARD_SKETCH_STYLE_CLAUSE,
    /greyscale|black and white/i,
    "the medium must be stated unambiguously, not implied by the word graphite",
  );
  assert.match(
    M.STORYBOARD_SKETCH_STYLE_CLAUSE,
    /colour described above|color described above/i,
    "and must say what to do with colour the subject describes, because it will",
  );
  assert.doesNotMatch(
    M.STORYBOARD_SKETCH_STYLE_CLAUSE,
    /storyboard/i,
    "naming the format is what made the model draw a page of panels instead of one frame",
  );
  assert.match(
    M.STORYBOARD_SKETCH_STYLE_CLAUSE,
    /single continuous scene|whole image/i,
    "the clause must say it wants ONE frame",
  );
});

test("NO PROMPT EVER CARRIES A DOUBLE STOP, ON EITHER LANE", () => {
  /*
   * Found in a real receipt, not in a test: "...filling much of the frame.."
   * was submitted to z-image, because the framing clause reads as a sentence
   * and the style clause's seam adds a stop of its own. Harmless to the render
   * and corrosive to trust in the surface -- a receipted prompt is evidence,
   * and evidence with a typo in it gets argued with instead of read.
   *
   * Asserted across every size, both fidelities, contract present and absent,
   * because the seam that produced it only exists on some of those paths.
   */
  for (const size of M.STORYBOARD_SHOT_SIZES) {
    for (const contract of [null, { world: "a depot at night", staging: "one man", light: "one hard source", filmLook: "cold blue-grey" }]) {
      for (const fidelity of ["drawn", "flat", "rendered"]) {
        const sketch = M.composeStoryboardSketchPrompt("A man waits", contract, fidelity, { shotSize: size.id });
        assert.ok(!/\.\./.test(sketch), `sketch ${size.id}/${fidelity}: ${sketch}`);
      }
      const keyframe = M.composeStoryboardKeyframePrompt("A man waits", contract, { shotSize: size.id }, []);
      assert.ok(!/\.\./.test(keyframe), `keyframe ${size.id}: ${keyframe}`);
      assert.ok(keyframe.trim().endsWith("."), `keyframe ${size.id} lost its stop: ${keyframe}`);
    }
  }
});

test("A CAST NAME ALREADY IN THE PROSE IS NOT SAID TWICE", () => {
  /*
   * "Zero in frame. Zero stands at a rail junction beside a synth rig" was a
   * real composed keyframe prompt, submitted to the conditioned Qwen lane,
   * which binds this text verbatim at cfg 4. Found by reading a built shot.
   *
   * The cause is a seam between two correct things: the scene-cast fill exists
   * because a prompt naming nobody renders a correct and EMPTY scene from the
   * one lane whose purpose is putting a person in it, and its detector treats a
   * proper name as not-a-person on purpose (posture verbs defeated the first
   * version). Neither is wrong; the composer has to reconcile them.
   */
  const named = M.composeStoryboardKeyframePrompt(
    "Zero stands at a rail junction", null, {}, ["Zero"],
  );
  assert.equal(named.match(/Zero/g).length, 1, named);
  assert.ok(!named.startsWith("Zero in frame"), named);

  /* Case and punctuation must not defeat it. */
  for (const prose of ["zero stands there", "ZERO waits", "Zero, alone, waits"]) {
    const composed = M.composeStoryboardKeyframePrompt(prose, null, {}, ["Zero"]);
    assert.ok(!composed.includes("in frame."), `${prose} -> ${composed}`);
  }

  /* A prose that genuinely names nobody still gains the name. */
  const empty = M.composeStoryboardKeyframePrompt(
    "a rail junction at midnight", null, {}, ["Zero"],
  );
  assert.ok(empty.startsWith("Zero in frame."), empty);

  /*
   * PER NAME, not wholesale: a two-hander whose prose names one of the pair
   * gains the other and only the other. This is the case that makes filtering
   * the right shape rather than an early return.
   */
  const half = M.composeStoryboardKeyframePrompt(
    "Zero leans over the controls", null, {}, ["Zero", "Bandwidth"],
  );
  assert.ok(half.startsWith("Bandwidth in frame."), half);
  assert.equal(half.match(/Zero/g).length, 1, half);

  /* A name that is a regex metacharacter must not throw. */
  assert.doesNotThrow(() => M.composeStoryboardKeyframePrompt("a room", null, {}, ["D.J. (v2)"]));
});

test("the motion composer takes names out where the keyframe composer puts them in", () => {
  /*
   * THE ASYMMETRY, asserted on one input so the two cannot drift apart.
   *
   * The keyframe prompt KEEPS names: the conditioned Qwen lane binds it
   * verbatim and a prompt naming nobody renders a correct and EMPTY scene from
   * the one lane whose purpose is putting a person in it. The motion prompt
   * DROPS them: LTX 2.5 generates audio with video, so "Bandwidth sings into
   * the microphone" produced joint audio of her singing the word "bandwidth"
   * (measured 2026-08-26).
   */
  const prose = "Zero leans over the console as Bandwidth sings";
  const names = ["Zero", "Bandwidth"];

  const keyframe = M.composeStoryboardKeyframePrompt(prose, null, { shotSize: "close" }, names);
  assert.match(keyframe, /Zero/);
  assert.match(keyframe, /Bandwidth/);

  const motion = M.composeStoryboardMotionPrompt(prose, "push-in", names);
  assert.doesNotMatch(motion, /Zero|Bandwidth/);
  assert.match(motion, /leans over the console/, "the action survives");
  assert.match(motion, /sings/, "and so does the second one's");
  assert.match(motion, /^The figure/, "a substitution at the start is capitalised");

  /*
   * NO STYLE CONTRACT AND NO FRAMING CLAUSE. Both are in the picture this clip
   * starts from, and the framing clause would fight a move -- "head and
   * shoulders only" is false the moment a pull-back opens the frame.
   */
  const contract = { world: "a depot", staging: "one man", light: "hard", filmLook: "cold blue" };
  const withContract = M.composeStoryboardKeyframePrompt(prose, contract, { shotSize: "close" }, names);
  assert.match(withContract, /cold blue/);
  assert.doesNotMatch(M.composeStoryboardMotionPrompt(prose, "close", names), /head and shoulders/);
});

test("EXACT CASE, because a substitution cannot afford the advisory's false positive", () => {
  /*
   * Zero's name is also an ordinary English word, and `motion-prompt-policy.ts`
   * documents accepting that collision for its WARNING because "a false
   * positive costs a producer one glance". Rewriting text has no such margin:
   * a case-insensitive pass turns "a zero-gravity drift" into "a the
   * figure-gravity drift" and ships it into a receipted prompt.
   *
   * A producer writing the character writes "Zero"; one writing the number
   * writes "zero". What this misses is still caught, case-insensitively, by the
   * advisory on the shot.
   */
  const kept = M.composeStoryboardMotionPrompt("a zero-gravity drift down the hall", "static", ["Zero"]);
  assert.match(kept, /zero-gravity/, "the ordinary word survives");

  const replaced = M.composeStoryboardMotionPrompt("Zero drifts down the hall", "static", ["Zero"]);
  assert.doesNotMatch(replaced, /Zero/);
});

test("every camera move composes clip text that has both an action and its move", () => {
  /*
   * Across the WHOLE vocabulary rather than one move, because the shape of the
   * defect was a move contributing its sentence and the panel contributing
   * nothing -- and that would be equally true of any of the thirteen.
   */
  for (const move of M.STORYBOARD_CAMERA_MOVES) {
    const composed = M.composeStoryboardMotionPrompt("A man waits at the barrier", move.id, []);
    assert.match(composed, /man waits at the barrier/, `${move.id} dropped the action`);
    assert.ok(!/\.\./.test(composed), `${move.id}: ${composed}`);
    if (move.clipPhrase) assert.ok(composed.endsWith(move.clipPhrase), `${move.id}: ${composed}`);
    else assert.doesNotMatch(composed, /camera/i, `${move.id} is locked off and must say nothing`);
  }
});

test("A SHOT SIZE CLAUSE DESCRIBES THE PICTURE, never names the shot", () => {
  /*
   * Every clause once began "A close shot:", "A wide shot:" -- shot-list
   * phrasing -- and the sketch lane ignored them. Measured 2026-08-28 on one
   * panel at a fixed seed: the labelled clause produced a medium-wide whether
   * it sat last in the composed prompt or first, and the SAME framing written
   * physically produced a genuine close-up. Position did nothing.
   *
   * That is AGENTS.md section 9 by a second route: "close" is not an
   * instruction and "waist-up, filling the frame" is.
   *
   * Asserted on the DATA rather than on the source text, so this cannot be
   * satisfied by moving a comment -- the trap AGENTS.md contract rule 8
   * records five separate guards falling into.
   */
  for (const size of M.STORYBOARD_SHOT_SIZES) {
    if (size.id === "unset") {
      assert.equal(size.clause, "", "unset must compose to nothing");
      continue;
    }
    assert.doesNotMatch(size.clause, /\bshot\b/i, `${size.id} names the shot: ${size.clause}`);
    assert.match(size.clause, /frame/i, `${size.id} must say what fills the frame`);
    /* The label is what a producer picks by, and stays the shot-list word. */
    assert.ok(size.label.length > 0);
  }
});

test("EVERY AXIS CLAUSE DESCRIBES THE PICTURE AND NAMES THE SUBJECT", () => {
  /*
   * The one measured law across all three axes. Five renders of one panel at
   * one seed, 2026-08-28: a clause that NAMES the shot ("A close shot: head and
   * shoulders only ...") was ignored in either position, and the same framing
   * written physically worked in either position. Naming the SUBJECT beat
   * naming a body part.
   *
   * On the DATA, not the source text, so it cannot be satisfied by editing a
   * comment -- AGENTS.md contract rule 8 records five guards that flagged their
   * own prose.
   */
  const TABLES = [
    ["shotSize", M.STORYBOARD_SHOT_SIZES],
    ["subjectPlacement", M.STORYBOARD_SUBJECT_PLACEMENTS],
    ["subjectPosture", M.STORYBOARD_SUBJECT_POSTURES],
  ];
  for (const [axis, table] of TABLES) {
    assert.equal(table[0].id, "unset", `${axis} must open with unset`);
    assert.equal(table[0].clause, "", `${axis}'s unset must compose to nothing`);
    for (const entry of table.slice(1)) {
      assert.doesNotMatch(entry.clause, /\bshot\b/i, `${axis}/${entry.id} names the shot`);
      assert.match(
        entry.clause, /\bfigures?\b|\bhands\b/i,
        `${axis}/${entry.id} must name the subject: ${entry.clause}`,
      );
      assert.ok(entry.label.length > 0, `${axis}/${entry.id} needs a label to pick by`);
      /* Positive phrasing: at cfg 1 a negative is not weak but NOT EVALUATED. */
      assert.doesNotMatch(entry.clause, /\bno\b|\bnot\b|without/i, `${axis}/${entry.id} is negative`);
    }
  }
});

test("A PLACEMENT CLAUSE NEVER ATTACHES A PERSON TO A PROP", () => {
  /*
   * The failure this table is shaped to avoid, and the reason it is a closed
   * list rather than a staging box. AGENTS.md section 9: a prompt reading
   * "Zero is on the left behind a DJ controller with headphones around his
   * neck. Bandwidth is on the right at a microphone stand" made the lane build
   * THE EQUIPMENT-OPERATOR AND THE PERSON AS SEPARATE FIGURES -- two seeds,
   * same signature, once three principals from a two-person prompt.
   *
   * So a placement clause may say where a figure is and what the frame does
   * around it, and may never name equipment or split two people across the
   * frame. `together` is the one two-person entry and it stages them as ONE
   * picture, which is 8a's measured-good arrangement.
   */
  for (const entry of M.STORYBOARD_SUBJECT_PLACEMENTS) {
    assert.doesNotMatch(
      entry.clause,
      /controller|microphone|mic\b|stand\b|desk|rig\b|behind a|at a /i,
      `${entry.id} attaches the subject to a prop: ${entry.clause}`,
    );
    if (entry.id === "together") {
      assert.match(entry.clause, /overlapping/, "8a: accept the overlap, do not spread them");
      continue;
    }
    assert.doesNotMatch(
      entry.clause, /\band\b.*\bfigure\b/i,
      `${entry.id} splits two subjects across the frame: ${entry.clause}`,
    );
  }
});

test("a posture that costs an identity reading SAYS SO, and none of them is refused", () => {
  /*
   * Head pose is one of the four documented identity confounds, and the sizes
   * of two of them are measured. The picker carries the number so a producer
   * chooses knowing, rather than meeting it in a score afterwards and reading
   * pose as a stranger.
   */
  const costed = M.STORYBOARD_SUBJECT_POSTURES.filter((entry) => entry.identityCost);
  assert.deepEqual(
    costed.map((entry) => entry.id).sort(),
    ["away", "head-down", "profile"],
    "the three poses with measured or structural identity costs",
  );
  /* The measurements are quoted, not paraphrased -- AGENTS.md section 9. */
  assert.match(M.storyboardSubjectPostureIdentityCost("head-down"), /0\.3184/);
  assert.match(M.storyboardSubjectPostureIdentityCost("head-down"), /0\.4815/);
  assert.match(M.storyboardSubjectPostureIdentityCost("profile"), /0\.9456/);
  assert.match(M.storyboardSubjectPostureIdentityCost("profile"), /0\.0317/);

  /* Advisory only. Every one of these is a legitimate shot. */
  for (const entry of M.STORYBOARD_SUBJECT_POSTURES) {
    assert.ok(
      M.storyboardSubjectPostureClause(entry.id) === entry.clause,
      `${entry.id} must still compose`,
    );
  }
  assert.equal(M.storyboardSubjectPostureIdentityCost("to-camera"), null);
  assert.equal(M.storyboardSubjectPostureIdentityCost(undefined), null);
});

test("an unrecognised axis id reads as unset rather than throwing", () => {
  /*
   * A panel written by a newer build must read on an older one as a panel that
   * made no choice, which is the same fail-open every retired package id here
   * takes. Throwing would make one panel unrenderable and one board unopenable
   * after a rollback.
   */
  assert.equal(M.storyboardShotSizeClause("gigantic"), "");
  assert.equal(M.storyboardSubjectPlacementClause("diagonal"), "");
  assert.equal(M.storyboardSubjectPostureClause("upside-down"), "");
  assert.equal(M.storyboardSubjectPostureIdentityCost("upside-down"), null);
  assert.equal(M.isStoryboardSubjectPlacement("diagonal"), false);
  assert.equal(M.isStoryboardSubjectPosture("upside-down"), false);
});

test("THE DEFAULT MEDIUM IS BYTE-IDENTICAL TO NO MEDIUM AT ALL, which is why this shipped", () => {
  /*
   * The whole reason the medium could become a slot without restaging a single
   * stored panel: passing the default explicitly and passing nothing compose
   * the same bytes.
   *
   * RE-POINTED 2026-08-31, when the default moved from `graphite` to
   * `luminous-line`. The property is about the DEFAULT, not about graphite --
   * naming graphite was true only while graphite held that role, and would have
   * gone quietly wrong the day it did not. It now reads the constant, so it
   * cannot drift again.
   *
   * Both halves still matter: one definition of the default clause, referenced
   * and never retyped, because a copy of the one string whose byte-identity
   * carries this property is exactly the second copy AGENTS.md 8a says no
   * scanner can see.
   *
   * Asserted across every fidelity, every picture axis and both contract
   * states, because "identical on the case I tried" is what the admission
   * ceiling test asserted for two days while three clauses were added to it.
   */
  const contract = { world: "a depot", staging: "one man", light: "hard", filmLook: "cold" };
  for (const fidelity of M.STORYBOARD_SKETCH_FIDELITIES) {
    for (const styleContract of [null, contract]) {
      for (const size of M.STORYBOARD_SHOT_SIZES) {
        const picture = { shotSize: size.id };
        assert.equal(
          M.composeStoryboardSketchPrompt(
            "A man waits", styleContract, fidelity.id, picture, M.STORYBOARD_SKETCH_MEDIUM_DEFAULT),
          M.composeStoryboardSketchPrompt("A man waits", styleContract, fidelity.id, picture),
          `the default medium must equal no medium at ${fidelity.id}/${size.id}`,
        );
      }
    }
  }
  /*
   * AND GRAPHITE STILL COMPOSES WHAT IT ALWAYS COMPOSED. A board that stores
   * `graphite` explicitly -- every board written before the default moved that
   * chose it on purpose -- must be byte-identical to what it was, or the
   * default change silently restages panels that made a choice.
   */
  assert.equal(
    M.storyboardSketchMediumClause("graphite"),
    M.STORYBOARD_SKETCH_STYLE_CLAUSE,
    "the graphite clause IS the shipped constant, not a copy of it",
  );
  /* And an unknown stored value reads as the default, never as no medium. */
  assert.equal(
    M.storyboardSketchMediumClause("watercolour"),
    M.storyboardSketchMediumClause(M.STORYBOARD_SKETCH_MEDIUM_DEFAULT),
  );
  assert.equal(
    M.storyboardSketchMediumClause(undefined),
    M.storyboardSketchMediumClause(M.STORYBOARD_SKETCH_MEDIUM_DEFAULT),
  );
});

test("every other medium CHANGES the prompt, and each dominates rather than hints", () => {
  /*
   * A medium that did not change the composed prompt would be a control that
   * does nothing -- and one that merely mentions a look rather than declaring
   * the whole rendering is the failure version 3 was written to fix: five
   * panels sharing one style sentence came back in five different media.
   *
   * So each clause must say what the WHOLE image is made of, which is what
   * "Rendered ... as" asserts here.
   */
  const seen = new Set();
  for (const medium of M.STORYBOARD_SKETCH_MEDIA) {
    const composed = M.composeStoryboardSketchPrompt("A man waits", null, "drawn", {}, medium.id);
    assert.ok(!seen.has(composed), `${medium.id} composes the same prompt as another medium`);
    seen.add(composed);
    /*
     * The article was in this pattern and is not part of the rule. "Rendered
     * entirely as luminous line art on deep black" declares the whole medium
     * exactly as firmly as "as a digital colour concept painting"; requiring
     * "as a" was grammar, not intent, and it rejected a valid clause.
     */
    assert.match(medium.clause, /^Rendered (entirely )?as /, `${medium.id} must declare the whole medium`);
    assert.ok(medium.hint.length > 20, `${medium.id} needs a hint a producer can choose by`);
    assert.ok(!/\.\./.test(composed), composed);
  }
  assert.equal(M.STORYBOARD_SKETCH_MEDIA[0].id, "graphite", "the default must be first");
});

/* -------------------------------------------------------------------------- *
 * THE SCENE BAND'S SETTING (#58): where the scene is, as words, composed into
 * every panel of the band on BOTH lanes, in the SAME place. Hashed, because it
 * changes what a sketch shows; byte-identical when absent, which is what let it
 * ship without staling a stored panel.
 * -------------------------------------------------------------------------- */

test("a scene setting is read tolerantly, trimmed and capped", () => {
  assert.equal(M.storyboardSceneSetting({ sceneSetting: { 1: "  the rooftop at dusk  " } }, 1), "the rooftop at dusk");
  assert.equal(M.storyboardSceneSetting({ sceneSetting: { 1: "here" } }, 2), "", "another band has none");
  assert.equal(M.storyboardSceneSetting({}, 1), "");
  assert.equal(M.storyboardSceneSetting(null, 1), "");
  /* Stored junk reads as no setting, like every other board reader. */
  assert.equal(M.storyboardSceneSetting({ sceneSetting: { 1: 42 } }, 1), "");
  assert.equal(M.storyboardSceneSetting({ sceneSetting: "nope" }, 1), "");
  /* Capped on the way OUT too, so a hand-edited store composes the same bytes at admission and at claim. */
  const long = "w".repeat(M.STORYBOARD_SCENE_SETTING_MAX_CHARS + 50);
  assert.equal(M.storyboardSceneSetting({ sceneSetting: { 1: long } }, 1).length, M.STORYBOARD_SCENE_SETTING_MAX_CHARS);
});

test("AN ABSENT SETTING COMPOSES BYTE-IDENTICALLY TO NO SETTING AT ALL, on both lanes", () => {
  const authored = "Zero stands at a rail junction";
  const contract = { world: "a depot at night", staging: "one man", light: "one hard source", filmLook: "cold blue-grey" };
  const picture = { shotSize: "wide", subjectPlacement: "centred", subjectPosture: "to-camera" };
  for (const c of [null, contract]) {
    for (const medium of M.STORYBOARD_SKETCH_MEDIA) {
      const before = M.composeStoryboardSketchPrompt(authored, c, "drawn", picture, medium.id);
      assert.equal(M.composeStoryboardSketchPrompt(authored, c, "drawn", picture, medium.id, ""), before);
      assert.equal(M.composeStoryboardSketchPrompt(authored, c, "drawn", picture, medium.id, "   "), before);
    }
    const keyBefore = M.composeStoryboardKeyframePrompt(authored, c, picture, []);
    assert.equal(M.composeStoryboardKeyframePrompt(authored, c, picture, [], ""), keyBefore);
    assert.equal(M.composeStoryboardKeyframePrompt(authored, c, picture, [], "  "), keyBefore);
  }
});

test("the setting sits after the producer's words and before the board's style, in the same place on both lanes", () => {
  const authored = "Zero stands at a rail junction";
  const setting = "the rooftop at dusk, wet gravel, the city below.";
  const clause = "the rooftop at dusk, wet gravel, the city below";
  const contract = { world: "WORLDWORD depot", staging: "one man", light: "hard", filmLook: "cold" };

  const sketch = M.composeStoryboardSketchPrompt(authored, contract, "drawn", {}, "graphite", setting);
  const keyframe = M.composeStoryboardKeyframePrompt(authored, contract, {}, [], setting);

  for (const [lane, composed] of [["sketch", sketch], ["keyframe", keyframe]]) {
    assert.ok(composed.startsWith(`${authored}. ${clause}. `), `${lane}: the producer's words lead, then the setting: ${composed}`);
    assert.ok(composed.indexOf(clause) < composed.indexOf("WORLDWORD"), `${lane}: the setting precedes the board's style language`);
    assert.doesNotMatch(composed, /\.\./, `${lane}: the setting's own trailing stop must not double the seam`);
    assert.equal(composed.split(clause).length, 2, `${lane}: composed exactly once`);
  }

  /* With declared cast, the names still open the keyframe and the setting follows the words. */
  const cast = M.composeStoryboardKeyframePrompt("a raised walkway", contract, {}, ["Zero"], setting);
  assert.ok(cast.startsWith(`Zero in frame. a raised walkway. ${clause}. `), cast);
});

/*
 * THE CAMERA DESTINATION, AND WHY EVERY LINE HERE IS A MEASUREMENT.
 *
 * §8as found that naming furniture the model can find in the picture produces a
 * directed move where an abstract relation does not. §8bo replicated that on two
 * moves at two seeds AND overturned its explanation: §8as said a relational
 * clause "falls back on the default pull-back", and no cell in replication
 * pulled back. What happens instead is that "ending on WHAT STANDS ABOVE the
 * opening frame" tilted the camera up and DREW A MAN STANDING IN AN APERTURE CUT
 * INTO THE CONCRETE CEILING, at two independent seeds, where the concrete
 * phrasing drew none.
 *
 * So the validator REFUSES rather than prefers, and these tests hold the refusal
 * on the VALUE rather than on any prose about it.
 */
test("a relational camera destination is refused, because the model draws it", () => {
  const { validateStoryboardCameraDestination: check } = M;

  // The exact phrase that hallucinated, and its family.
  for (const bad of [
    "what stands above the opening frame",
    "what lies beyond the edge of the opening frame",
    "where he was looking",
    "whatever is behind him",
  ]) {
    const reason = check(bad);
    assert.ok(reason, `must refuse the relational phrase: ${bad}`);
    assert.match(reason, /relation|frame|shot/i);
  }

  // §8t: an equipment noun gets DRAWN. §8ag: a transformed copy becomes a second figure.
  assert.ok(check("the camera on its tripod"), "equipment must be refused (§8t)");
  assert.ok(check("his reflection in the water"), "a transformed copy must be refused (§8ag)");
  assert.match(check("his reflection in the water"), /additional figure/i);

  // What the measurement says to write.
  for (const good of [
    "the concrete ceiling and the lamps burning above",
    "the pillars and the chain-link fence beyond them",
    "the wet road and the lights receding down the tunnel",
  ]) {
    assert.equal(check(good), null, `must accept concrete furniture: ${good}`);
  }

  // Absent is not invalid; it simply means no destination was supplied.
  assert.equal(check(null), null);
  assert.equal(check(""), null);
  assert.equal(check("   "), null);
  assert.ok(check("x".repeat(M.STORYBOARD_MAX_CAMERA_DESTINATION_CHARS + 1)), "over-long must be refused");
});

test("the composer uses a concrete destination and DROPS an invalid one", () => {
  const concrete = "the concrete ceiling and the lamps burning above";
  const withDest = M.composeStoryboardMotionPrompt(
    "He stands under the overpass", "tilt-up", [], null, [], concrete,
  );
  assert.ok(withDest.includes(concrete), "a valid destination must reach the clip text");
  assert.doesNotMatch(withDest, /\{destination\}/, "the slot must be filled, never emitted raw");

  /*
   * THE IMPORTANT HALF. An invalid destination falls back to the plain phrase
   * rather than being composed anyway — "at least say something" is the one
   * outcome §8bo measured as worse than silence, because the model satisfies
   * the relation by inventing an object and holding it for the whole take.
   */
  const relational = "what stands above the opening frame";
  const withBad = M.composeStoryboardMotionPrompt(
    "He stands under the overpass", "tilt-up", [], null, [], relational,
  );
  assert.ok(!withBad.includes(relational), "a refused destination must NOT reach the clip text");
  assert.equal(
    withBad,
    M.composeStoryboardMotionPrompt("He stands under the overpass", "tilt-up", [], null, []),
    "it must fall back to exactly the no-destination composition",
  );

  // A move with no template ignores a destination rather than inventing a slot.
  const pushIn = M.composeStoryboardMotionPrompt(
    "He stands under the overpass", "push-in", [], null, [], concrete,
  );
  assert.ok(!pushIn.includes(concrete), "push-in publishes no destinationTemplate and must ignore one");
});

test("no shipped clipPhrase contains the relational phrasing that hallucinated", () => {
  /*
   * The registry SHIPPED "ending on what stands above the opening frame" on
   * tilt-up and crane-tilt-up, and "a part of the place that was out of frame at
   * the start" on lateral-tracking. §8bo measured the first of those drawing a
   * man in the ceiling. This asserts the hazard class is gone from the data, so
   * it cannot be reintroduced by a later reword.
   */
  for (const move of M.STORYBOARD_CAMERA_MOVES) {
    if (!move.clipPhrase) continue;
    assert.doesNotMatch(
      move.clipPhrase,
      /\b(?:what|whatever|whichever)\b/i,
      `${move.id}: a relational destination is rendered as an object (§8bo)`,
    );
    assert.doesNotMatch(
      move.clipPhrase,
      /out of frame at the start/i,
      `${move.id}: naming the frame itself gives the model nothing to look at`,
    );
  }
  // And every template's slot must survive into a usable sentence.
  for (const move of M.STORYBOARD_CAMERA_MOVES) {
    if (!move.destinationTemplate) continue;
    assert.ok(move.destinationTemplate.includes("{destination}"), `${move.id}: template needs its slot`);
    assert.equal(M.validateStoryboardCameraDestination(move.destinationTemplate), null,
      `${move.id}: the template itself must not trip the validator`);
  }
});
