/**
 * A FILM PANEL'S SKETCH WORDS (`film-sketch@N`, issue #255). Held here, on the pure composer:
 *   - the words over the place's picture have the measured arm's exact shape (Four Seasons take 7, arm K1): the still's
 *     place line, the plan, the board's drawing medium, three paragraphs, byte for byte;
 *   - the plan is composed from the plan's facts: who by kind, where they stand by the place's furniture, which way they
 *     face, how much of them the frame holds, and never a closer VIEW (which lost the place in every sketch try);
 *   - each version composes its own words: @1's byte for byte for @1 facts, and from @2 a named stand writes no frame
 *     position (take 7's panels 13, 24, 1, 32 and 29, pinned), while no stand keeps it and a group is as it was; a
 *     version the composer does not know is refused rather than composed under another's rules;
 *   - from @2 a single person's close from behind at a named stand, by a short kind, is framed first (C3), byte for
 *     byte; every other case (front-facing, a medium, no stand, two people, "it" or "they", a longer form, @1) keeps C1;
 *   - the planned-size line a close or medium sketch over the place's picture carries, by pronoun, and nowhere else,
 *     never beside a sketch framed first;
 *   - never the style's film treatment, never a name; the recorded facts read strictly, either version.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const S = await import("@/lib/projects/film-board-sketch");
const T = await import("@/lib/projects/storyboard-board-types");

/* The measured words, verbatim from `words.txt` (take 7, shot 1, arm K1, runs 97659868 and 78d5a7cf: at the door 2 of 2). */
const K1_PLACE = "Use Image 1 for the place: keep its layout, light, and surfaces.";
const K1_SHOT1 = "A woman stands in the open doorway of the heavy wooden door, at the top of the stone steps, facing the viewer and looking toward the wooden gate. She is small in the frame, centred, with the space around her filling most of the picture.";
const K1_MEDIUM = "Rendered as a black and white graphite pencil drawing on white paper with spot colour: one single continuous scene filling the whole image edge to edge, every surface and material drawn in shades of grey with loose confident pencil linework, and colour used only for the light itself -- glowing sources, lit edges and what they fall on, in the hues described above. Clear silhouettes, plain surfaces and blank paper wherever writing would sit.";

const woman = (over = {}) => ({ form: "a woman", pronoun: "she", stand: "heavy wooden door", toward: "wooden gate", ...over });

test("the words over the place's picture are the measured arm's three paragraphs, byte for byte", () => {
  const words = S.composeFilmPlaceSketchInstruction({ composition: K1_SHOT1, medium: "graphite-spot-colour", fidelity: "drawn", figures: "people" });
  assert.equal(words, [K1_PLACE, K1_SHOT1, K1_MEDIUM].join("\n\n"));
  assert.equal(K1_MEDIUM, T.storyboardSketchMediumClause("graphite-spot-colour"), "the board's own medium clause, not a copy of it");
});

test("@1 in words, as recorded: who by kind, where they stand, which way they face, how much of them the frame holds, where in the frame", () => {
  const V1 = "film-sketch@1";
  /* Take 7's shot 1, from its continuity: at the door, facing and looking toward the gate, wide, centred. */
  assert.equal(S.composeFilmSketchComposition({ version: V1, people: [woman()], head: null, placement: "centred", size: "wide" }),
    "A woman stands at the heavy wooden door, facing the viewer and looking toward the wooden gate. She is small in the frame, centred, with the space around her filling most of the picture.");
  /* Take 7's shot 12: seen from behind at the foot of the path, toward the jetty, waist up at the left third. */
  assert.equal(S.composeFilmSketchComposition({ version: V1, people: [woman({ stand: "foot of the path", toward: "wooden jetty" })], head: "from-behind", placement: "left", size: "medium" }),
    "A woman stands at the foot of the path, seen from behind, looking toward the wooden jetty. She fills the frame from the waist up, at the left third of the frame.");
  /* What she faces is where she stands: said once. A close names only how much of her, never a closer view. */
  const close = S.composeFilmSketchComposition({ version: V1, people: [woman({ stand: "wooden gate", toward: "wooden gate" })], head: "to-camera", placement: "right", size: "close" });
  assert.equal(close, "A woman stands at the wooden gate, facing the viewer. She fills the frame from the shoulders up, at the right third of the frame.");
  assert.doesNotMatch(close, /closer|so close|close range|soft behind/i, "the closer-view words lost the place in every sketch try");
  /* A profile says nothing about facing rather than an unmeasured wording; no stand known, no "at"; a detail has no size sentence. */
  assert.equal(S.composeFilmSketchComposition({ version: V1, people: [woman({ stand: null, toward: null, form: "an old man", pronoun: "he" })], head: "profile-left", placement: "unset", size: "detail" }),
    "An old man stands.");
  /* Two people: each where the plan stands them, one size sentence for both, no single-person facing or placement. */
  assert.equal(S.composeFilmSketchComposition({ version: V1, people: [woman(), { form: "a man", pronoun: "he", stand: "wooden bench", toward: null }], head: null, placement: "unset", size: "wide" }),
    "A woman stands at the heavy wooden door, looking toward the wooden gate. A man stands at the wooden bench. They are small in the frame, with the space around them filling most of the picture.");
  /* Nobody in frame: the place alone, and the words are the place line and the medium. */
  assert.equal(S.composeFilmSketchComposition({ version: V1, people: [], head: null, placement: "unset", size: "wide" }), "");
  assert.equal(S.composeFilmPlaceSketchInstruction({ composition: "", medium: "graphite", fidelity: "drawn", figures: "silhouettes" }),
    [K1_PLACE, T.STORYBOARD_SKETCH_STYLE_CLAUSE].join("\n\n"), "no figure clause where nobody is drawn");
});

/*
 * Take 7's panels as @1 bound them on the live board (deploy 187), and as @2 composes them. The facts are each panel's
 * own: 13 a close at the jetty facing the lens at the right third; 24 a wide at the near end of the bridge from behind,
 * centred (in the water at the live seed); 1 a wide at the door facing the lens and looking toward the gate, centred.
 */
const TAKE7 = [
  { panel: 13, facts: { people: [woman({ stand: "wooden jetty", toward: null })], head: "to-camera", placement: "right", size: "close" },
    v1: "A woman stands at the wooden jetty, facing the viewer. She fills the frame from the shoulders up, at the right third of the frame.",
    v2: "A woman stands at the wooden jetty, facing the viewer. She fills the frame from the shoulders up." },
  { panel: 24, facts: { people: [woman({ stand: "near end of a bridge", toward: null })], head: "from-behind", placement: "centred", size: "wide" },
    v1: "A woman stands at the near end of a bridge, seen from behind. She is small in the frame, centred, with the space around her filling most of the picture.",
    v2: "A woman stands at the near end of a bridge, seen from behind. She is small in the frame, with the space around her filling most of the picture." },
  { panel: 1, facts: { people: [woman()], head: null, placement: "centred", size: "wide" },
    v1: "A woman stands at the heavy wooden door, facing the viewer and looking toward the wooden gate. She is small in the frame, centred, with the space around her filling most of the picture.",
    v2: "A woman stands at the heavy wooden door, facing the viewer and looking toward the wooden gate. She is small in the frame, with the space around her filling most of the picture." },
  /* A close from behind at a named stand: framed first (C3). */
  { panel: 32, facts: { people: [woman({ stand: "foot of the path", toward: "heavy wooden door" })], head: "from-behind", placement: "centred", size: "close" },
    v1: "A woman stands at the foot of the path, seen from behind, looking toward the heavy wooden door. She fills the frame from the shoulders up, centred.",
    v2: "A close view of a woman's head and shoulders, filling the frame. She stands at the foot of the path, seen from behind, looking toward the heavy wooden door." },
  /* A medium from behind keeps its size sentence (C1; the framing-first medium was 0 of 12). */
  { panel: 29, facts: { people: [woman({ stand: "near end of a bridge", toward: null })], head: "from-behind", placement: "centred", size: "medium" },
    v1: "A woman stands at the near end of a bridge, seen from behind. She fills the frame from the waist up, centred.",
    v2: "A woman stands at the near end of a bridge, seen from behind. She fills the frame from the waist up." },
];

test("@2: a named stand writes no frame position (take 7's panels 13, 24 and 1, byte for byte); @1 facts still compose @1's words", () => {
  for (const { panel, facts, v1, v2 } of TAKE7) {
    assert.equal(S.composeFilmSketchComposition({ version: "film-sketch@1", ...facts }), v1, `panel ${panel} under @1, as the live board bound it`);
    assert.equal(S.composeFilmSketchComposition({ version: "film-sketch@2", ...facts }), v2, `panel ${panel} under @2`);
  }
  /* Shot 12's medium from behind: the stand is named, so no left third; the size sentence stays (C1, pending round 4). */
  assert.equal(S.composeFilmSketchComposition({ version: "film-sketch@2", people: [woman({ stand: "foot of the path", toward: "wooden jetty" })], head: "from-behind", placement: "left", size: "medium" }),
    "A woman stands at the foot of the path, seen from behind, looking toward the wooden jetty. She fills the frame from the waist up.");
});

test("@2: with no stand named the frame position stays, a group is as it was, and an unknown version composes nothing", () => {
  const V2 = "film-sketch@2";
  /* No stand: the position is then the only placement the words carry. */
  assert.equal(S.composeFilmSketchComposition({ version: V2, people: [woman({ stand: null, toward: null })], head: "to-camera", placement: "left", size: "wide" }),
    "A woman stands, facing the viewer. She is small in the frame, at the left third of the frame, with the space around her filling most of the picture.");
  assert.equal(S.composeFilmSketchComposition({ version: V2, people: [woman({ stand: null, toward: "wooden gate", form: "an old man", pronoun: "he" })], head: "from-behind", placement: "right", size: "close" }),
    "An old man stands, seen from behind, looking toward the wooden gate. He fills the frame from the shoulders up, at the right third of the frame.");
  /* A group never had a frame position: @2 composes it as @1 did. */
  const group = { people: [woman(), { form: "a man", pronoun: "he", stand: "wooden bench", toward: null }], head: null, placement: "centred", size: "medium" };
  assert.equal(S.composeFilmSketchComposition({ version: V2, ...group }), S.composeFilmSketchComposition({ version: "film-sketch@1", ...group }));
  assert.equal(S.composeFilmSketchComposition({ version: V2, ...group }),
    "A woman stands at the heavy wooden door, looking toward the wooden gate. A man stands at the wooden bench. They fill the frame from the waist up.");
  assert.equal(S.composeFilmSketchComposition({ version: V2, people: [], head: null, placement: "centred", size: "wide" }), "");
  for (const version of ["film-sketch@3", undefined]) {
    assert.throws(() => S.composeFilmSketchComposition({ version, people: [woman()], head: null, placement: "centred", size: "wide" }), /no version/,
      `${String(version)}: never a silent fall back to another version's rules`);
  }
});

test("@2: a single person's close from behind at a named stand is framed first, byte for byte, with no size sentence and no frame position", () => {
  const close = (over = {}) => ({ version: "film-sketch@2", people: [woman({ stand: "timber steps", toward: "heavy wooden door" })], head: "from-behind", placement: "right", size: "close", ...over });
  /* The measured arm's words (rounds 5 and 6: 14 of 18 cells, 4 pictures, 3 seeds). */
  assert.equal(S.composeFilmSketchComposition(close()),
    "A close view of a woman's head and shoulders, filling the frame. She stands at the timber steps, seen from behind, looking toward the heavy wooden door.");
  assert.equal(S.filmSketchFramingFirst(close()), true);
  /* By kind, lower-cased, and the pronoun as the stand sentence's subject; facing what she stands at is said once. */
  assert.equal(S.composeFilmSketchComposition(close({ people: [woman({ form: "an old man", pronoun: "he", stand: "wooden gate", toward: "wooden gate" })] })),
    "A close view of an old man's head and shoulders, filling the frame. He stands at the wooden gate, seen from behind.");
  assert.equal(S.composeFilmSketchComposition(close({ people: [woman({ form: "the woman", stand: "timber steps", toward: null })] })),
    "A close view of a woman's head and shoulders, filling the frame. She stands at the timber steps, seen from behind.");
});

test("@2's framing-first gate: everything else keeps C1 or what it was", () => {
  const base = { version: "film-sketch@2", people: [woman({ stand: "timber steps", toward: "heavy wooden door" })], head: "from-behind", placement: "right", size: "close" };
  const compose = (over) => S.composeFilmSketchComposition({ ...base, ...over });
  const c1 = (subject, rest) => `${subject} ${rest}`;
  const cases = [
    ["front-facing close", { head: "to-camera" },
      "A woman stands at the timber steps, facing the viewer and looking toward the heavy wooden door. She fills the frame from the shoulders up."],
    ["no facing planned (the viewer)", { head: null },
      "A woman stands at the timber steps, facing the viewer and looking toward the heavy wooden door. She fills the frame from the shoulders up."],
    ["a profile", { head: "profile-left" },
      "A woman stands at the timber steps, looking toward the heavy wooden door. She fills the frame from the shoulders up."],
    ["back-view medium", { size: "medium" },
      "A woman stands at the timber steps, seen from behind, looking toward the heavy wooden door. She fills the frame from the waist up."],
    ["back-view detail, as it was", { size: "detail" },
      "A woman stands at the timber steps, seen from behind, looking toward the heavy wooden door."],
    ["no stand named", { people: [woman({ stand: null, toward: "heavy wooden door" })] },
      c1("A woman stands, seen from behind, looking toward the heavy wooden door.", "She fills the frame from the shoulders up, at the right third of the frame.")],
    ["two people", { people: [woman({ stand: "timber steps", toward: null }), { form: "a man", pronoun: "he", stand: "wooden gate", toward: null }] },
      "A woman stands at the timber steps. A man stands at the wooden gate. They fill the frame from the shoulders up."],
    ["\"it\"", { people: [woman({ form: "a heron", pronoun: "it", stand: "timber steps", toward: null })] },
      "A heron stands at the timber steps, seen from behind. It fills the frame from the shoulders up."],
    ["\"they\" for one", { people: [woman({ form: "a stranger", pronoun: "they", stand: "timber steps", toward: null })] },
      "A stranger stands at the timber steps, seen from behind. They fill the frame from the shoulders up."],
    ["a long form", { people: [woman({ form: "a woman in a red coat", stand: "timber steps", toward: null })] },
      "A woman in a red coat stands at the timber steps, seen from behind. She fills the frame from the shoulders up."],
    ["three words", { people: [woman({ form: "a tall old man", pronoun: "he", stand: "timber steps", toward: null })] },
      "A tall old man stands at the timber steps, seen from behind. He fills the frame from the shoulders up."],
    ["a comma", { people: [woman({ form: "a woman, soaked", stand: "timber steps", toward: null })] },
      "A woman, soaked stands at the timber steps, seen from behind. She fills the frame from the shoulders up."],
    ["\"with\"", { people: [woman({ form: "a man with", pronoun: "he", stand: "timber steps", toward: null })] },
      "A man with stands at the timber steps, seen from behind. He fills the frame from the shoulders up."],
    ["no article", { people: [woman({ form: "woman", stand: "timber steps", toward: null })] },
      "A woman stands at the timber steps, seen from behind. She fills the frame from the shoulders up."],
    ["@1, as recorded", { version: "film-sketch@1" },
      "A woman stands at the timber steps, seen from behind, looking toward the heavy wooden door. She fills the frame from the shoulders up, at the right third of the frame."],
  ];
  for (const [name, over, words] of cases) {
    assert.equal(S.filmSketchFramingFirst({ ...base, ...over }), false, name);
    assert.equal(compose(over), words, name);
  }
});

test("the planned-size line: a close or medium sketch over the place's picture says what it planned, by pronoun, and nothing else does", () => {
  const line = (over = {}) => S.filmSketchPlannedSizeLine({ composer: "film-sketch@2", form: "place", people: [woman()], size: "close", head: "to-camera", ...over });
  assert.equal(line(), "Planned close: the sketch shows where she stands, not how close the shot is.");
  assert.equal(line({ size: "medium", people: [woman({ form: "an old man", pronoun: "he" })] }), "Planned medium: the sketch shows where he stands, not how close the shot is.");
  assert.equal(line({ people: [woman(), { form: "a man", pronoun: "he", stand: null, toward: null }] }), "Planned close: the sketch shows where they stand, not how close the shot is.");
  /* A close from behind drawn framing first (C3) drew its head and shoulders: no line. Drawn with the size sentence, it keeps one. */
  assert.equal(line({ head: "from-behind" }), null, "framed first, 14 of 18");
  assert.equal(line({ composer: "film-sketch@1", head: "from-behind" }), line(), "an @1 close from behind was drawn with the size sentence");
  assert.equal(line({ head: "from-behind", size: "medium" }), "Planned medium: the sketch shows where she stands, not how close the shot is.", "a medium from behind is C1");
  assert.equal(line({ head: "from-behind", people: [woman({ stand: null })] }), line(), "no stand named: C1");
  assert.equal(line({ head: "from-behind", people: [woman({ form: "a woman in a red coat" })] }), line(), "a long form: C1");
  for (const over of [{ size: "wide" }, { size: "detail" }, { size: null }, { form: "words" }, { people: [] }]) {
    assert.equal(line(over), null, JSON.stringify(over));
  }
  for (const text of [line(), line({ size: "medium" })]) assert.doesNotMatch(text, /Bandwidth|bndwdth|woman/, "by pronoun, never a name or a kind");
});

test("the board's drawing choices follow the medium: fidelity after it, figures after the plan", () => {
  const words = S.composeFilmPlaceSketchInstruction({ composition: "A woman stands.", medium: "graphite", fidelity: "loose", figures: "silhouettes" });
  const [place, plan, medium, ...rest] = words.split("\n\n");
  assert.equal(place, K1_PLACE);
  assert.equal(plan, `A woman stands. ${T.STORYBOARD_SKETCH_FIGURES.find((entry) => entry.id === "silhouettes").clause}.`);
  assert.equal(medium, `${T.STORYBOARD_SKETCH_STYLE_CLAUSE} ${T.STORYBOARD_SKETCH_FIDELITIES.find((entry) => entry.id === "loose").clause}`);
  assert.deepEqual(rest, [], "three paragraphs and nothing after the medium");
});

test("the recorded facts read strictly, under either version; the words form carries nobody", () => {
  const place = { locationId: "loc-1", sha256: "a".repeat(64), byteLength: 10, extension: "png" };
  const facts = { composer: "film-sketch@1", place, people: [woman()] };
  assert.deepEqual(S.parseFilmPanelSketchFacts(facts), facts);
  assert.deepEqual(S.parseFilmPanelSketchFacts({ composer: "film-sketch@1", place: null, people: [] }), { composer: "film-sketch@1", place: null, people: [] });
  assert.deepEqual(S.parseFilmPanelSketchFacts({ ...facts, composer: "film-sketch@2" }), { ...facts, composer: "film-sketch@2" });
  assert.equal(S.FILM_SKETCH_COMPOSER_VERSION, "film-sketch@2", "what a sketch drawn now records");
  for (const bad of [
    { ...facts, composer: "film-sketch@0" },
    { ...facts, composer: "film-sketch@3" },
    { ...facts, extra: 1 },
    { ...facts, place: { ...place, sha256: "nope" } },
    { ...facts, place: { ...place, extension: "gif" } },
    { ...facts, people: [{ ...woman(), pronoun: "xe" }] },
    { ...facts, people: [{ ...woman(), name: "Bandwidth" }] },
    { ...facts, place: null },
  ]) assert.equal(S.parseFilmPanelSketchFacts(bad), null, JSON.stringify(bad));
});

test("the place form draws at the project's canvas where the lane allows it, else the panel raster", () => {
  assert.deepEqual(S.filmPlaceSketchRaster({ width: 1920, height: 1088 }), { width: 1920, height: 1088 }, "the measured raster, the still's own");
  assert.deepEqual(S.filmPlaceSketchRaster({ width: 3840, height: 2160 }), T.storyboardPanelRaster({ width: 3840, height: 2160 }));
});

test("names are found as whole words, as written or in capitals", () => {
  assert.deepEqual(S.filmSketchNamesIn("A woman stands at Zero's console.", ["Zero", "Bandwidth", "bndwdth"]), ["Zero"]);
  assert.deepEqual(S.filmSketchNamesIn("ZERO on the sign", ["Zero"]), ["Zero"]);
  assert.deepEqual(S.filmSketchNamesIn("a zeroed dial", ["Zero"]), [], "lowercase is a number, and a part of a word is not the name");
  assert.deepEqual(S.filmSketchNamesIn("bndwdth waits", ["bndwdth"]), ["bndwdth"]);
});
