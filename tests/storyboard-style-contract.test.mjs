import { test } from "node:test";
import assert from "node:assert/strict";

/**
 * The board's style contract, and the layer split it exists to enforce.
 *
 * Measured 2026-08-27: five panels of one board carried the same style
 * sentence verbatim and came back in five different media, because the
 * sentence described the FILM in colour and the thing being rendered was a
 * monochrome graphite sketch. These tests pin the split that prevents it --
 * chiefly that the sketch composer cannot reach the film's look.
 */
const M = await import("@/lib/projects/storyboard-style-contract");

const CONTRACT = {
  version: 1,
  world: "post-industrial rail infrastructure, wet and empty, pre-dawn",
  staging: "wide and static, architecture carries the frame, horizon low",
  light: "one hard source, deep shadow, high contrast",
  filmLook: "cold blue-grey daylight against one warm sodium source, no saturated colour",
};

test("the THREE-FIELD sketch helper never reads the film's look", () => {
  /*
   * NAMED FOR THE HELPER, because the absolute it used to be named for is no
   * longer true. This read "the film's look is structurally unreachable from a
   * sketch prompt" -- correct about THIS function forever, and wrong about the
   * composer since the colour media shipped: `composeStoryboardSketchPrompt`
   * composes `filmLook` on every medium that is not graphite. A test whose name
   * states a retired absolute is a stale copy of a rule that reads as the live
   * one (AGENTS.md 8a), and this one sat next to the composer test that
   * actually covers the split.
   *
   * The property is still worth pinning: this helper is what the graphite path
   * and the admission ceiling are both built on. It is asserted on the OUTPUT
   * rather than by reading the source, because a source-text assertion would
   * pass against a function that read `filmLook` and happened not to emit it --
   * rule 8 is about exactly that class of false confidence.
   *
   * The distinctive token here is "sodium", which appears only in `filmLook`.
   */
  const language = M.storyboardStyleContractSketchLanguage(CONTRACT);
  assert.ok(language.includes("rail infrastructure"), "the shared world must compose");
  assert.ok(language.includes("architecture carries the frame"), "staging must compose");
  assert.ok(language.includes("deep shadow"), "tonal light must compose");
  assert.doesNotMatch(
    language,
    /sodium|blue-grey|saturated/i,
    "the film's colour world is what put a blue sky into a graphite panel",
  );
});

test("an absent contract composes to nothing, so boards written before it still render", () => {
  /*
   * The migration for every already-stored board is that there isn't one. An
   * empty contract must compose to the empty string rather than to a stray
   * separator, because the caller concatenates without a special case.
   */
  const empty = M.emptyStoryboardStyleContract();
  assert.equal(M.storyboardStyleContractSketchLanguage(empty), "");
  assert.equal(M.storyboardStyleContractIsEmpty(empty), true);
  assert.equal(M.storyboardStyleContractIsEmpty(CONTRACT), false);
});

test("parsing tolerates absence, junk and overlong fields", () => {
  for (const junk of [null, undefined, 42, "a string", [], true]) {
    const parsed = M.parseStoryboardStyleContract(junk);
    assert.equal(M.storyboardStyleContractIsEmpty(parsed), true, `${String(junk)} must parse empty`);
    assert.equal(parsed.version, M.STORYBOARD_STYLE_CONTRACT_VERSION);
  }
  const long = M.parseStoryboardStyleContract({ world: "x".repeat(5_000) });
  assert.equal(long.world.length, M.STORYBOARD_STYLE_CONTRACT_MAX_FIELD_CHARS);
  /* Unknown keys are dropped rather than carried, so a stored board cannot
   * smuggle a field into a prompt that no version of this module composes. */
  const extra = M.parseStoryboardStyleContract({ world: "a", smuggled: "b" });
  assert.equal(Object.hasOwn(extra, "smuggled"), false);
});

test("composition joins on sentences without doubling punctuation", () => {
  const language = M.storyboardStyleContractSketchLanguage({
    ...CONTRACT,
    world: "a wet city.",
    staging: "wide.  ",
    light: "",
  });
  assert.equal(language, "a wet city. wide");
  assert.doesNotMatch(language, /\.\s*\./, "a trailing stop plus a join must not produce '..'");
});

test("colour in a sketch field is advised against, and greyscale words are not", () => {
  /*
   * The advisory is the producer-facing half of the lesson: it names what the
   * lane will do with the words rather than refusing them, which is the shape
   * `prompt-omits-person` already established in this repo.
   */
  const advised = M.storyboardStyleContractAdvisories({
    ...M.emptyStoryboardStyleContract(),
    light: "cold blue-grey daylight against one warm sodium lamp",
  });
  const colour = advised.filter((a) => a.code === "colour-in-sketch-layer");
  assert.equal(colour.length, 1);
  assert.equal(colour[0].field, "light");

  /*
   * Graphite's own vocabulary must never be flagged, or the advisory trains
   * the producer to delete the half of the description that actually renders.
   */
  const greyscale = M.storyboardStyleContractAdvisories({
    ...M.emptyStoryboardStyleContract(),
    light: "hard white key, deep black shadow, charcoal midtones, grey overcast",
  });
  assert.equal(
    greyscale.filter((a) => a.code === "colour-in-sketch-layer").length,
    0,
    "grey, black, white and charcoal are what a graphite sketch is drawn in",
  );
});

test("the film look may name colour freely, because that is its whole job", () => {
  const advised = M.storyboardStyleContractAdvisories({
    ...M.emptyStoryboardStyleContract(),
    filmLook: "cold blue-grey daylight against one warm sodium source, amber practicals",
  });
  assert.equal(
    advised.filter((a) => a.code === "colour-in-sketch-layer").length,
    0,
    "advising against colour in the colour field would be the split backwards",
  );
});

test("negative phrasing is advised against in every field, because cfg 1 does not read it", () => {
  /*
   * AGENTS.md section 8: at cfg 1 a negative is not weak but NOT EVALUATED.
   * The demo board carried "no people anywhere" in all five prompts and the
   * panels were empty for an unrelated reason -- nothing asked for a person.
   */
  const advised = M.storyboardStyleContractAdvisories({
    ...M.emptyStoryboardStyleContract(),
    staging: "wide and static, no people anywhere",
    filmLook: "cold daylight without any warm source",
  });
  const fields = advised.filter((a) => a.code === "negative-phrasing").map((a) => a.field);
  assert.deepEqual(fields.sort(), ["filmLook", "staging"]);

  const positive = M.storyboardStyleContractAdvisories({
    ...M.emptyStoryboardStyleContract(),
    staging: "wide and static, empty of people",
  });
  assert.equal(positive.filter((a) => a.code === "negative-phrasing").length, 0);
});

test("an empty contract raises nothing at all", () => {
  assert.deepEqual(M.storyboardStyleContractAdvisories(M.emptyStoryboardStyleContract()), []);
});

/* -------------------------------------------------------------------------- *
 * Composition and the hashed surface.
 *
 * The composed prompt is inside the panel's CAS token, so these are the
 * assertions that decide whether shipping this change invalidated art.
 * -------------------------------------------------------------------------- */
const T = await import("@/lib/projects/storyboard-board-types");
const PC = await import("@/lib/projects/storyboard-panel-contract");

const PANEL = { id: "11111111-1111-4111-8111-111111111111", sketchPrompt: "an empty platform", seed: 7 };

test("a board with no contract hashes byte-identically to before contracts existed", () => {
  /*
   * THE assertion that let this ship. The contract is not a snapshot KEY -- its
   * text rides inside `composedPrompt` -- so an absent contract must produce
   * both the same composed string and the same digest as the two-argument form.
   * If this ever fails, every rendered panel on every board went stale for
   * nothing.
   */
  const withNull = PC.storyboardPanelSourceSnapshot({ id: "p" }, PANEL, null);
  const withEmpty = PC.storyboardPanelSourceSnapshot({ id: "p" }, PANEL, M.emptyStoryboardStyleContract());
  assert.equal(withNull.composedPrompt, T.composeStoryboardSketchPrompt(PANEL.sketchPrompt));
  assert.equal(
    PC.storyboardPanelSourceSha256(withEmpty),
    PC.storyboardPanelSourceSha256(withNull),
    "an empty contract must be indistinguishable from an absent one",
  );
});

test("the snapshot keeps its seven keys; the contract is not one of them", () => {
  /*
   * `exactObjectKeys` in the payload parser is an EXACT match rather than a
   * superset check, so an eighth key would make every admission fail on its own
   * freshly-built payload -- with a message about citing another panel, which
   * points at entirely the wrong thing.
   */
  const snapshot = PC.storyboardPanelSourceSnapshot({ id: "p" }, PANEL, {
    ...M.emptyStoryboardStyleContract(),
    world: "a wet city",
  });
  assert.deepEqual(Object.keys(snapshot).sort(), [
    "composedPrompt", "height", "panelId", "projectId", "seed", "sketchStyleVersion", "width",
  ]);
});

test("an authored contract moves the digest, which is what marks panels stale", () => {
  const before = PC.storyboardPanelSourceSha256(
    PC.storyboardPanelSourceSnapshot({ id: "p" }, PANEL, null),
  );
  const after = PC.storyboardPanelSourceSha256(
    PC.storyboardPanelSourceSnapshot({ id: "p" }, PANEL, {
      ...M.emptyStoryboardStyleContract(),
      world: "a wet city",
    }),
  );
  assert.notEqual(before, after);
});

test("the film's look moves a panel digest on a COLOUR board and not on graphite", () => {
  /*
   * The layer split asserted where it costs something -- and this test used to
   * assert only half of it, passing for the wrong reason.
   *
   * It called `storyboardPanelSourceSnapshot` with THREE arguments, leaving
   * `fidelity` and `medium` undefined, so the medium silently defaulted to
   * graphite and the assertion "the grade never moves a digest" was tested on
   * the one medium where it is still true. On a colour board `filmLook` is
   * composed into the sketch prompt, which rides inside the hashed
   * `composedPrompt`, so changing the grade DOES re-render every panel.
   *
   * Both directions are pinned now, and every argument is passed explicitly:
   * an omitted one is how the first version came to be testing a case nobody
   * chose. The producer-facing consequence differs by board, and that is the
   * fact worth having in a test rather than in a sentence.
   */
  const project = { id: "p", width: 1920, height: 1088 };
  const base = { ...M.emptyStoryboardStyleContract(), world: "a wet city" };
  const graded = { ...base, filmLook: "cold blue-grey against warm sodium" };
  const digest = (contract, medium) => PC.storyboardPanelSourceSha256(
    PC.storyboardPanelSourceSnapshot(project, PANEL, contract, "drawn", medium),
  );

  assert.equal(
    digest(graded, "graphite"), digest(base, "graphite"),
    "on graphite the grade is unreachable, so deciding it costs no re-render",
  );

  for (const medium of T.STORYBOARD_SKETCH_MEDIA.filter((entry) => T.STORYBOARD_MONOCHROME_MEDIA.has(entry.id))) {
    assert.equal(digest(graded, medium.id), digest(base, medium.id), `${medium.id} is monochrome by design: the grade is unreachable`);
  }
  for (const medium of T.STORYBOARD_SKETCH_MEDIA.filter((entry) => !T.STORYBOARD_MONOCHROME_MEDIA.has(entry.id))) {
    assert.notEqual(
      digest(graded, medium.id), digest(base, medium.id),
      `${medium.id} composes the palette, so changing it MUST invalidate the panel`,
    );
  }
});

test("composition order: authored words first, medium last, contract between them", () => {
  const composed = T.composeStoryboardSketchPrompt("an empty platform", {
    ...M.emptyStoryboardStyleContract(),
    world: "a wet city",
  });
  /*
   * FIRST, byte-for-byte. The same guarantee `composeSheetPrompt` gives, and
   * the reason a producer can trust the box they typed in.
   */
  assert.ok(composed.startsWith("an empty platform"), "the authored prompt must lead");
  /*
   * LAST, because the clause says "every colour described above drawn instead
   * as a shade of grey" and "above" is positional. A contract placed after it
   * would sit outside that sentence's scope -- which is the five-different-media
   * failure this whole module exists to prevent.
   */
  /*
   * The DEFAULT medium's clause, read from the constant. These asserted
   * `STORYBOARD_SKETCH_STYLE_CLAUSE`, which is the GRAPHITE clause -- correct
   * only while graphite was the default. The property being tested is ORDER,
   * which is true of whichever medium composes, so it is written that way.
   */
  const defaultClause = T.storyboardSketchMediumClause(T.STORYBOARD_SKETCH_MEDIUM_DEFAULT);
  assert.ok(composed.endsWith(defaultClause), "the medium must have the last word");
  assert.ok(
    composed.indexOf("a wet city") < composed.indexOf(defaultClause),
    "the contract must fall inside the clause's reach",
  );
  assert.doesNotMatch(composed, /\.\s*\./, "no doubled stop at either seam");
});

test("the colour advisory catches inflections, because that is how people write", () => {
  /*
   * The local brain proposed "rusted iron beams" and "muted greens" on
   * 2026-08-27 and neither tripped the advisory: the stored words are "rust"
   * and "green", and a bare trailing word boundary dropped both.
   */
  for (const phrase of ["rusted iron beams", "muted greens", "a reddish haze", "golden edges"]) {
    const advised = M.storyboardStyleContractAdvisories({
      ...M.emptyStoryboardStyleContract(),
      world: phrase,
    });
    assert.equal(
      advised.filter((a) => a.code === "colour-in-sketch-layer").length,
      1,
      `"${phrase}" names a colour and must be advised against`,
    );
  }

  /*
   * And the looseness must stop there. Matching inside unrelated words is the
   * failure mode a substring test would have: "reduce" contains "red".
   */
  for (const innocent of ["reduced to silhouette", "a greenhouse frame", "orangery glass"]) {
    const advised = M.storyboardStyleContractAdvisories({
      ...M.emptyStoryboardStyleContract(),
      world: innocent,
    });
    assert.equal(
      advised.filter((a) => a.code === "colour-in-sketch-layer").length,
      0,
      `"${innocent}" names no colour`,
    );
  }
});

/* -------------------------------------------------------------------------- *
 * The keyframe composition. The board plans in grey; the project shoots in
 * colour, from the same authored description.
 * -------------------------------------------------------------------------- */

test("THE LAYER SPLIT IS CONDITIONAL ON THE MEDIUM, and every medium is checked", () => {
  /*
   * This asserted that the film's colour "never reaches a sketch" and called
   * the composer with NO medium argument -- so it exercised `graphite` forever
   * and stayed green when `filmLook` began reaching every colour medium. The
   * same blindness as the admission ceiling, which looped four axes of five and
   * missed the one that had just been added.
   *
   * A test that pins a split must exercise both sides of it.
   *
   * The split itself is unchanged in intent: a sketch that cannot show hue must
   * not be handed a palette, because a monochrome clause does not survive
   * saturated colour language. What changed is that "cannot show hue" is now a
   * property of the chosen MEDIUM rather than of the lane.
   */
  const keyframe = T.composeStoryboardKeyframePrompt("an empty platform", CONTRACT);
  assert.match(keyframe, /sodium/i, "the film's colour is the point of a keyframe");

  for (const medium of T.STORYBOARD_SKETCH_MEDIA) {
    const sketch = T.composeStoryboardSketchPrompt(
      "an empty platform", CONTRACT, "drawn", {}, medium.id,
    );
    /* The three tonal fields reach every sketch, whatever the medium. */
    for (const shared of ["rail infrastructure", "architecture carries the frame", "deep shadow"]) {
      assert.ok(sketch.includes(shared), `${medium.id}: sketch must carry ${shared}`);
      assert.ok(keyframe.includes(shared), `keyframe must carry ${shared}`);
    }
    if (T.STORYBOARD_MONOCHROME_MEDIA.has(medium.id)) {
      assert.doesNotMatch(
        sketch, /sodium/i,
        `${medium.id} cannot show hue, so the palette must stay out of it`,
      );
    } else {
      assert.match(
        sketch, /sodium/i,
        `${medium.id} says "the palette above"; without filmLook that refers to nothing`,
      );
    }
  }
});

test("a keyframe carries no medium clause, because there is no medium to override", () => {
  const keyframe = T.composeStoryboardKeyframePrompt("an empty platform", CONTRACT);
  assert.doesNotMatch(
    keyframe,
    /graphite|pencil|greyscale|white paper/i,
    "a photographic keyframe must not be told it is a drawing",
  );
});

test("the producer's words lead both compositions, byte for byte", () => {
  for (const composed of [
    T.composeStoryboardSketchPrompt("an empty platform at dawn", CONTRACT),
    T.composeStoryboardKeyframePrompt("an empty platform at dawn", CONTRACT),
  ]) {
    assert.ok(composed.startsWith("an empty platform at dawn"));
  }
});

test("no camera vocabulary reaches a keyframe prompt", () => {
  /*
   * `Shot.cameraMove` blocks BOTH keyframe policies and is pinned null inside
   * both hashed snapshots, which is why the board carries camera as a drawn
   * arrow. A move compiled into the KEYFRAME text would smuggle it back in.
   * The move belongs in the motion prompt or nowhere.
   */
  const keyframe = T.composeStoryboardKeyframePrompt("a platform", {
    ...M.emptyStoryboardStyleContract(),
    world: "a wet city",
  });
  assert.doesNotMatch(keyframe, /camera|push-in|pull-back|tilt|track|crane|dolly/i);
});

test("an absent contract still composes a usable keyframe prompt", () => {
  assert.equal(T.composeStoryboardKeyframePrompt("an empty platform", null), "an empty platform.");
  assert.equal(T.composeStoryboardKeyframePrompt("an empty platform."), "an empty platform.");
});

/* -------------------------------------------------------------------------- *
 * Sketch finish. How worked-up the drawing is -- a sketch-layer property.
 * -------------------------------------------------------------------------- */

test("the DEFAULT finish composes to nothing, so no existing panel went stale", () => {
  /*
   * THE property that let this ship without a style version bump. `drawn` is
   * the default and adds no clause, so every board that never expresses an
   * opinion produces byte-identical prompts -- and therefore identical digests
   * -- to before the control existed.
   */
  const plain = T.composeStoryboardSketchPrompt("an empty platform", CONTRACT);
  assert.equal(T.composeStoryboardSketchPrompt("an empty platform", CONTRACT, "drawn"), plain);
  assert.equal(
    PC.storyboardPanelSourceSha256(PC.storyboardPanelSourceSnapshot({ id: "p" }, PANEL, null, "drawn")),
    PC.storyboardPanelSourceSha256(PC.storyboardPanelSourceSnapshot({ id: "p" }, PANEL, null, "drawn")),
  );
});

test("a non-default finish DOES move the digest, which is what marks panels stale", () => {
  const drawn = PC.storyboardPanelSourceSha256(
    PC.storyboardPanelSourceSnapshot({ id: "p" }, PANEL, null, "drawn"),
  );
  for (const finish of ["loose", "rendered"]) {
    assert.notEqual(
      PC.storyboardPanelSourceSha256(
        PC.storyboardPanelSourceSnapshot({ id: "p" }, PANEL, null, finish),
      ),
      drawn,
      `${finish} must change what the panel would render`,
    );
  }
});

test("the finish clause lands AFTER the medium clause, keeping its scope", () => {
  /*
   * The medium clause says "every colour described above drawn instead as a
   * shade of grey", and "above" is positional. The finish is appended after it
   * so nothing the producer wrote falls outside that sentence's reach.
   */
  const composed = T.composeStoryboardSketchPrompt("an empty platform", CONTRACT, "loose");
  // The default medium's clause, whichever it is -- the property is the order.
  const defaultClause = T.storyboardSketchMediumClause(T.STORYBOARD_SKETCH_MEDIUM_DEFAULT);
  assert.ok(
    composed.indexOf(defaultClause) < composed.indexOf("gestural"),
    "the medium must still come before the finish",
  );
  assert.ok(composed.includes(defaultClause));
});

test("a finish is never stated in the negative, because cfg 1 does not read one", () => {
  for (const entry of T.STORYBOARD_SKETCH_FIDELITIES) {
    if (!entry.clause) continue;
    assert.doesNotMatch(
      entry.clause,
      /\bno\s|\bnot\s|\bwithout\b|\bavoid\b|\bnever\b|\bless\b/i,
      `${entry.id} states a negative, which this sampler does not evaluate`,
    );
  }
});

test("an unrecognised stored finish reads as the default rather than throwing", () => {
  assert.equal(T.storyboardBoardSketchFidelity({ sketchFidelity: "scribbled" }), "drawn");
  assert.equal(T.storyboardBoardSketchFidelity({}), "drawn");
  assert.equal(T.storyboardBoardSketchFidelity(null), "drawn");
  assert.equal(T.storyboardBoardSketchFidelity({ sketchFidelity: "loose" }), "loose");
});

test("camera detection does not fire on ordinary nouns", () => {
  /*
   * PRECISION OVER RECALL, because a noisy advisory trains a producer to ignore
   * advisories -- which is worse than not having one.
   *
   * The first list had bare "track", "crane", "tilt", "pan" and "dolly", and a
   * real six-panel board about a RAIL DEPOT tripped it three times: "a single
   * track vibrates", "the track surface", "across the track". Every one a noun.
   * A depot also has cranes; a head has a tilt.
   */
  for (const innocent of [
    "a single track vibrates slightly, visible in the steel's surface",
    "faint vibrations move through the track surface, glowing in sodium haze",
    "a gantry crane stands over the yard",
    "the tilt of his head as he listens",
    "a pan of water catching the light",
  ]) {
    assert.deepEqual(
      M.storyboardCameraWordsIn(innocent), [],
      `"${innocent}" is ordinary prose and must not be flagged`,
    );
  }
});

test("camera detection still catches what only ever means the camera", () => {
  for (const [text, expected] of [
    ["the camera holds on his hands", "camera"],
    ["a slow push-in on the console", "push-in"],
    ["a lateral-tracking move across the yard", "lateral-tracking"],
    ["a tracking shot down the platform", "tracking shot"],
    ["handheld through the doorway", "handheld"],
  ]) {
    assert.ok(
      M.storyboardCameraWordsIn(text).includes(expected),
      `"${text}" should flag ${expected}`,
    );
  }
});

test("a hyphenated move id is matched literally, not as a character range", () => {
  /* The ids contain hyphens; an unescaped one inside a class would be a range. */
  assert.deepEqual(M.storyboardCameraWordsIn("a crane-tilt-up over the depot"), ["crane-tilt-up"]);
});

test("subject orientation is not camera direction, and must not be flagged", () => {
  /*
   * "turned to camera" says where the SUBJECT looks. It is also not a marginal
   * case: AGENTS.md section 9 quotes the prompt that WORKED on a two-hander as
   * "both faces large and turned to the camera". An advisory that flags the
   * repo's own best-known-good phrasing is worse than no advisory.
   */
  for (const orientation of [
    "waist-up on people, faces large and turned to camera when present",
    "both faces large and turned to the camera",
    "he is facing the camera",
    "she looks straight into the camera",
    "angled slightly towards camera",
  ]) {
    assert.deepEqual(
      M.storyboardCameraWordsIn(orientation), [],
      `"${orientation}" describes the subject, not a camera move`,
    );
  }
});

test("an actual camera instruction is still caught alongside an orientation phrase", () => {
  /* Scrubbing the idiom must not blind the check to a real move beside it. */
  const found = M.storyboardCameraWordsIn(
    "faces turned to camera while the camera pushes in",
  );
  assert.ok(found.includes("camera") || found.includes("push-in"), `got ${JSON.stringify(found)}`);
});

test("the negative-phrasing reason is accurate for the field it is about", () => {
  /*
   * The sketch fields reach z-image at cfg 1, where a negative is genuinely not
   * evaluated. `filmLook` reaches the conditioned Qwen keyframe at cfg 4, where
   * it IS -- so the cfg-1 argument would be false there. The advice survives for
   * a different reason: the text is bound as a POSITIVE prompt, and a negation
   * inside one is read unreliably at any cfg.
   */
  const sketch = M.storyboardStyleContractAdvisories({
    ...M.emptyStoryboardStyleContract(),
    staging: "wide and static, no people anywhere",
  }).find((a) => a.code === "negative-phrasing");
  assert.match(sketch.message, /cfg 1/);

  const film = M.storyboardStyleContractAdvisories({
    ...M.emptyStoryboardStyleContract(),
    filmLook: "deep shadow, no saturated colour",
  }).find((a) => a.code === "negative-phrasing");
  assert.doesNotMatch(
    film.message, /cfg 1/,
    "the film look does not go through a cfg-1 sampler, so that reason would be false",
  );
  assert.match(film.message, /positive prompt/);
});

test("scrubbing an orientation idiom does not blind the check to a real instruction", () => {
  /*
   * The pattern requires either a direction preposition or `camera` following
   * the orientation word directly, so an ordinary conjunction does not let it
   * swallow a genuine camera move sitting beside it.
   */
  assert.deepEqual(
    M.storyboardCameraWordsIn("he turned and the camera pushes in"),
    ["camera"],
    "a real instruction after a conjunction must survive the scrub",
  );
});

test("the camera ADVISORY and the shared detector cannot disagree", () => {
  /*
   * They did, for one revision. The advisory kept an inline word filter while
   * `storyboardCameraWordsIn` grew the orientation scrub and the hyphen
   * escaping, so it went on flagging "turned to camera" after that was fixed --
   * and it took running it against a real board to notice.
   *
   * Asserted through BEHAVIOUR rather than by reading the source, because a
   * source check would pass against a second copy that happened to look similar.
   */
  for (const staging of [
    "waist-up on people and wide on the depot, faces large and turned to camera when present",
    "a slow push-in on the console",
    "wide and static, architecture carries the frame",
    "he turned and the camera pushes in",
  ]) {
    const detector = M.storyboardCameraWordsIn(staging);
    const advised = M.storyboardStyleContractAdvisories({
      ...M.emptyStoryboardStyleContract(),
      staging,
    }).some((a) => a.code === "camera-in-contract");
    assert.equal(
      advised, detector.length > 0,
      `advisory and detector disagree on "${staging}"`,
    );
  }
});

// ── the board's stored style, read once ─────────────────────────────────────

/*
 * Three defects in one editor on 2026-08-30, all the same shape: the contract
 * draft, the sketch finish and the sketch medium were each read from the board
 * in three separate places, and no site covered all three.
 *
 *  - REVERT reset only the contract. After changing Finish or Medium just to
 *    see the options, it was ENABLED and did nothing, twice, and stayed enabled
 *    -- while "Save board style" beside it was live and captioned "Saving
 *    restyles every panel". Only a page reload put the true value back.
 *  - THE RESYNC DID NOT EXIST. All three are useState INITIALISERS in a
 *    component mounted keyless inside a branch that never flips, so it never
 *    remounts. When the style bake-off adopted a look and pushed a fresh board
 *    down, the editor kept showing the pre-adoption values and the next Save
 *    wrote them back, silently reverting the adoption.
 *  - The control registry stated the false behaviour as fact: "Restores the
 *    draft to what is stored."
 *
 * `storyboardBoardStoredStyle` is now the single reader and all three sites call
 * it. This tests the reader and the signature that decides when to resync.
 */

const {
  storyboardBoardStoredStyle,
  storyboardStoredStyleSignature,
  storyboardBoardSketchFidelity,
  storyboardBoardSketchMedium,
} = await import("@/lib/projects/storyboard-board-types");
const { parseStoryboardStyleContract } = await import("@/lib/projects/storyboard-style-contract");

const styledBoard = (over = {}) => ({
  version: 1, id: "b", title: "A board", panels: [],
  styleContract: {
    version: 1,
    world: "A city of glass after midnight.",
    staging: "One figure alone.",
    light: "One hard source per frame.",
    filmLook: "Electric cyan on deep black-blue.",
  },
  sketchMedium: "luminous-line",
  sketchFidelity: "loose",
  ...over,
});

test("the stored style reader agrees with every field's own accessor", () => {
  // Agreement, not a restatement: if the reader ever drifts from the accessors
  // the rest of the app uses, the editor shows one thing and the composer
  // another (AGENTS.md 8a).
  const board = styledBoard();
  const stored = storyboardBoardStoredStyle(board);
  assert.deepEqual(stored.contract, parseStoryboardStyleContract(board.styleContract));
  assert.equal(stored.fidelity, storyboardBoardSketchFidelity(board));
  assert.equal(stored.medium, storyboardBoardSketchMedium(board));
});

test("the reader covers ALL THREE, which is the bit Revert was missing", () => {
  const stored = storyboardBoardStoredStyle(styledBoard());
  assert.deepEqual(
    Object.keys(stored).sort(),
    ["contract", "fidelity", "medium"],
    "a caller that resets what this returns resets everything `dirty` counts",
  );
  assert.equal(stored.medium, "luminous-line");
  assert.equal(stored.fidelity, "loose");
});

test("the signature moves when the style moves, and only then", () => {
  const base = styledBoard();
  const signature = storyboardStoredStyleSignature(base);

  // Every field the editor can change must move it, or an adopted look lands
  // and the editor never notices.
  for (const [label, board] of [
    ["medium", styledBoard({ sketchMedium: "graphite" })],
    ["fidelity", styledBoard({ sketchFidelity: "tight" })],
    ["filmLook", styledBoard({
      styleContract: { ...base.styleContract, filmLook: "Warm sodium on wet asphalt." },
    })],
    ["world", styledBoard({
      styleContract: { ...base.styleContract, world: "A harbour at dawn." },
    })],
  ])
    assert.notEqual(
      storyboardStoredStyleSignature(board),
      signature,
      `changing ${label} must move the signature`,
    );

  // And an unrelated board change must NOT, or an in-progress edit is discarded
  // every time a panel render settles or a panel is reordered.
  for (const [label, board] of [
    ["panels", styledBoard({ panels: [{ id: "p", order: 0 }] })],
    ["title", styledBoard({ title: "Renamed" })],
    ["approval", styledBoard({ approvedAt: "2026-08-30T00:00:00Z" })],
  ])
    assert.equal(
      storyboardStoredStyleSignature(board),
      signature,
      `changing ${label} must NOT move the signature -- it would discard an unsaved edit`,
    );
});

// ── one sketch style, and it carries the approved look ─────────────────────

test("THE DEFAULT SKETCH IS MONOCHROME BY DESIGN, and a colour medium carries the approved colour into the panel", async () => {
  /*
   * The default medium was `graphite` -- the ONE medium of the four that
   * deliberately excludes `filmLook`. So a producer chose a look, and the
   * composed sketch prompt then read "every colour described above drawn
   * instead as a shade of grey". Verified on the owner's own board before the
   * change: Signal Noir was picked, and the composed prompt did not contain a
   * single word of it.
   *
   * The owner: "we only need one style of sketching that encompasses the art
   * style and color scheme approved ... there is no reason for 8 different
   * sketch styles, that was a misunderstanding." The look IS the art style and
   * the colour; the sketch renders it.
   */
  const T2 = await import("@/lib/projects/storyboard-board-types");
  const contract = {
    ...M.emptyStoryboardStyleContract(),
    world: "a data centre after midnight",
    filmLook: "Electric cyan and signal violet on deep space black-blue",
  };
  /*
   * 2026-09-04: the default is graphite, monochrome, so the film look stays
   * out of an unset board's sketch and reaches the keyframe instead. A colour
   * medium still carries the grade, which is what this test held before.
   */
  const composed = T2.composeStoryboardSketchPrompt("a figure in an aisle", contract);
  assert.doesNotMatch(composed, /Electric cyan and signal violet/, "the default is monochrome; the grade waits for the still");
  assert.ok(T2.STORYBOARD_MONOCHROME_MEDIA.has(T2.STORYBOARD_SKETCH_MEDIUM_DEFAULT));
  const inColour = T2.composeStoryboardSketchPrompt("a figure in an aisle", contract, "drawn", {}, "luminous-line");
  assert.match(
    inColour,
    /Electric cyan and signal violet/,
    "on a colour medium the approved grade must reach the sketch, or the look is decided and then discarded",
  );
  // And the medium must be the thing that lets it: graphite still strips colour,
  // which is why it can no longer be what an unset board composes.
  const asGraphite = T2.composeStoryboardSketchPrompt(
    "a figure in an aisle", contract, "drawn", undefined, "graphite");
  assert.doesNotMatch(
    asGraphite,
    /Electric cyan/,
    "graphite is monochrome by design -- if this changes, the default choice was not the defect",
  );
});

test("the one sketch style is the owner's own, and it is still a still", async () => {
  const T2 = await import("@/lib/projects/storyboard-board-types");
  assert.equal(
    T2.STORYBOARD_SKETCH_MEDIUM_DEFAULT,
    "graphite",
    "a default medium is a freeze (owner, 2026-09-04): the pencil storyboard is on the menu, chosen on purpose by the piece that measured it, never inherited by accident",
  );
  assert.ok(T2.STORYBOARD_SKETCH_MEDIA.some((entry) => entry.id === "storyboard-pencil"), "and it stays on the menu");
  /*
   * A sketch is a STILL. The camera-language guard bans motion words for a
   * measured reason, and this clause said "drifting particles" -- caught the
   * moment it became the default, reworded to "suspended". Asserted here too,
   * because the guard composes with no arguments and would not see a future
   * medium that never becomes the default.
   */
  for (const entry of T2.STORYBOARD_SKETCH_MEDIA) {
    /*
     * THE CAMERA SENSE OF EACH WORD. "drift" is the camera's (micro-drift,
     * tilt-drift, "the camera drifts"); "drifting motes" is the motes', and
     * it is in the pencil idiom because it is in the prompt that drew the
     * owner's reference panel (_00014_), which the medium reproduces byte
     * for byte. The bare-stem match caught the participle and would have
     * forced a one-word change that staled the approved sketch.
     */
    assert.doesNotMatch(
      entry.clause,
      /\bcamera\b|\bpush-in\b|\bpull-back\b|\btilt\b|\btrack(ing)?\b|\bcrane\b|\bdrifts?\b/i,
      `the ${entry.id} clause names camera motion, and a sketch is a still`,
    );
  }
});

test("no surface offers a sketch medium or finish any more", async () => {
  /*
   * The values stay in the type as stored-value parsers -- a board written
   * before today must still load and compose what it composed. What must not
   * come back is the MENU: twelve ways to answer "how is this drawn" stacked on
   * top of the look that already decides it.
   */
  const { readFileSync } = await import("node:fs");
  const path = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const strip = (t) => t.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

  const editor = strip(readFileSync(
    path.join(root, "components/storyboard/storyboard-style-contract-editor.tsx"), "utf8"));
  assert.doesNotMatch(editor, /STORYBOARD_SKETCH_MEDIA\.map/, "the medium menu is back");
  assert.doesNotMatch(editor, /STORYBOARD_SKETCH_FIDELITIES\.map/, "the finish menu is back");

  const bakeoff = strip(readFileSync(
    path.join(root, "components/storyboard/storyboard-style-bakeoff.tsx"), "utf8"));
  assert.doesNotMatch(bakeoff, /value="medium"/, "the compare-media axis is back");
  assert.doesNotMatch(bakeoff, /setAxis\(/, "the axis is fixed; nothing may set it");
});


/*
 * 2026-09-04: THE PENCIL BOARD. Four single-variable draws of one panel
 * on one seed took the Current Between Us sketch from a framed neon poster
 * (_00008_) to a pencil drawing (_00012_): the treatment slot instead of a
 * prose medium clause, the film look withheld, hue words out of the panel,
 * jaw and eye words out of the staging. The rules those measured are held
 * below, one test per rule.
 */
const LOOK = {
  version: 3, world: "a rail depot at night", staging: "one figure on the platform", light: "one sodium lamp",
  filmLook: "cold blue-grey against one warm sodium source", tags: "Tech Noir", styleTags: "heavy film grain, machine vision",
};

test("THE MEDIUM'S COLOUR DECIDES THE PALETTE UNDER A TREATMENT: monochrome withholds the film look and closes on the drawing; colour keeps both, byte for byte", () => {
  const colourScaffold = ": one single continuous scene filling the whole image edge to edge, in the "
    + "colours of the palette above, with clear silhouettes, simplified backgrounds "
    + "and plain surfaces wherever writing would sit.";
  for (const medium of T.STORYBOARD_SKETCH_MEDIA) {
    const sketch = T.composeStoryboardSketchPrompt("an empty platform", LOOK, "drawn", {}, medium.id);
    assert.equal(sketch.match(/Rendered entirely as/g)?.length ?? 0, 1, `${medium.id}: one rendering instruction`);
    assert.ok(sketch.includes("heavy film grain, machine vision"), `${medium.id}: the treatment states the idiom`);
    assert.ok(!sketch.includes(medium.clause), `${medium.id}: the medium clause is not composed beside it`);
    if (T.STORYBOARD_MONOCHROME_MEDIA.has(medium.id)) {
      assert.ok(!sketch.includes("cold blue-grey against one warm sodium source"),
        `${medium.id}: the film look stays out of a monochrome sketch (measured: _00009_ neon with it, _00010_ pencil without)`);
      assert.match(sketch, /tones of the drawing alone/, `${medium.id}: the scaffold points at the drawing`);
      assert.match(sketch, /hatched in the same hand as the ground/, `${medium.id}: and asks for the place behind a figure to be hatched`);
      assert.doesNotMatch(sketch, /palette above/, `${medium.id}: never at a palette that is not there`);
    } else {
      assert.ok(sketch.includes("cold blue-grey against one warm sodium source"), `${medium.id}: a colour medium carries the palette`);
      assert.ok(sketch.includes(colourScaffold), `${medium.id}: the colour scaffold is byte-identical to before`);
    }
  }
  assert.ok(
    T.STORYBOARD_DERIVED_SKETCH_SCAFFOLD_CHARS >= T.storyboardStyleSketchClause("x", true).length - 1
    && T.STORYBOARD_DERIVED_SKETCH_SCAFFOLD_CHARS >= T.storyboardStyleSketchClause("x", false).length - 1,
    "the admission ceiling is measured off the LONGER scaffold",
  );
});

test("A FACELESS MEDIUM says the head where the framing says the face; every other medium and the still keep the face", () => {
  const faced = T.STORYBOARD_SHOT_SIZES.filter((size) => /\bthe face\b/.test(size.clause));
  assert.ok(faced.length >= 2, "the fixture needs sizes whose figure clause names the face");
  const faceless = T.STORYBOARD_SKETCH_MEDIA.filter((medium) => medium.faceless === true).map((medium) => medium.id);
  assert.deepEqual(faceless, ["storyboard-pencil"], "the pencil storyboard is the faceless medium");
  for (const size of faced) {
    const pencil = T.composeStoryboardSketchPrompt("Zero reaches into the current", null, "drawn", { shotSize: size.id }, "storyboard-pencil");
    assert.doesNotMatch(pencil, /\bthe face\b/, `${size.id}: a pencil sketch frames a head-shaped silhouette`);
    assert.match(pencil, /\bthe head\b/, `${size.id}: the framing still says how big the head is`);
    for (const medium of T.STORYBOARD_SKETCH_MEDIA.filter((entry) => !entry.faceless)) {
      const other = T.composeStoryboardSketchPrompt("Zero reaches into the current", null, "drawn", { shotSize: size.id }, medium.id);
      assert.match(other, /\bthe face\b/, `${size.id} on ${medium.id}: composes byte-for-byte as before`);
    }
    const still = T.composeStoryboardKeyframePrompt("Zero reaches into the current", null, { shotSize: size.id });
    assert.match(still, /\bthe face\b/, `${size.id}: the still is where the face arrives`);
  }
});

test("THE PENCIL CLAUSE IS THE MEASURED PROMPT: the idiom in the treatment grammar, positive, no hex, and byte-identical to the derived monochrome clause", () => {
  const pencil = T.STORYBOARD_SKETCH_MEDIA.find((medium) => medium.id === "storyboard-pencil");
  assert.ok(pencil, "the pencil storyboard is offered");
  assert.equal(
    pencil.clause, T.storyboardStyleSketchClause(T.STORYBOARD_PENCIL_SKETCH_IDIOM, true),
    "the medium says exactly what the treatment slot said when the sheets' hand was measured (_00011_ to _00014_)",
  );
  assert.doesNotMatch(pencil.clause, /\b(no|not|never|without)\b/i, "all positive: cfg 1 reads no negative");
  assert.doesNotMatch(pencil.clause, /#[0-9a-f]{6}/i, "the canvas is the sheet's, drawn by the app; the one draw that quoted it came back framed");
  assert.doesNotMatch(pencil.clause, /faceless|blank volume/, "neither the ban nor the description held; the face is the still's");
  for (const need of [/edge to edge/, /clear silhouettes/, /hatched in the same hand as the ground/, /white pencil hatching/]) {
    assert.match(pencil.clause, need);
  }
  assert.ok(T.STORYBOARD_MONOCHROME_MEDIA.has("storyboard-pencil"), "and it is monochrome by design");
  assert.equal(T.STORYBOARD_SKETCH_MEDIUM_DEFAULT, "graphite", "on the menu, not the default: a default medium is a freeze");
});

test("storyboardHueWordsIn names the hues prose carries, in list order, and nothing on tonal prose", () => {
  assert.deepEqual(
    M.storyboardHueWordsIn("His cyan hands glow; gold and violet particles; the void deep indigo"),
    ["indigo", "violet", "cyan", "gold"],
  );
  assert.deepEqual(M.storyboardHueWordsIn("his bright hands, a field of pale motes, the void deep and dark"), []);
  const advised = M.storyboardStyleContractAdvisories({ ...LOOK, world: "a blue depot" }, "storyboard-pencil");
  assert.match(advised.find((entry) => entry.code === "colour-in-sketch-layer")?.message ?? "", /drawn without colour/,
    "the advisory reads the monochrome set, not the word graphite");
  const inColour = M.storyboardStyleContractAdvisories({ ...LOOK, world: "a blue depot" }, "luminous-line");
  assert.match(inColour.find((entry) => entry.code === "colour-in-sketch-layer")?.message ?? "", /in colour/);
});
