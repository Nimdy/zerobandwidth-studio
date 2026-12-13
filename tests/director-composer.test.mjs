import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BAR_SECONDS,
  CASTING,
  CAST_NAME,
  FORECOURT_PARAGRAPH,
  PALETTE_GROUPS,
  PAYPHONE_FACET_PARAGRAPH,
  PLACES,
  PROPS,
  SHORE_PARAGRAPH,
  SPHERE,
  WARDROBE_TEXT,
  design,
  presence,
  spec,
  timing,
} from "./fixtures/director-design-fixtures.mjs";

/**
 * THE DIRECTOR'S COMPOSER (design §7.3-7.5): synthetic Shot Specs over every
 * phrase-bank, props, presence, wardrobe and facet branch compose to the text
 * expected, never carry a cast name, put the place paragraph in verbatim and
 * stay under the panel ceiling.
 *
 * WHY SEEDS ARE SEARCHED, NOT FIXED. A slot with more than one emittable
 * wording is chosen by the run seed (Q2: one fix must not become one
 * composition). The tests find a seed that yields each wording and assert that
 * wording's exact text, so every branch of the bank is composed and read, and
 * a change to the choice cannot hide a wording that never gets composed.
 */

const compose = await import("@/lib/projects/planning/compose-panel");
const bank = await import("@/lib/projects/planning/phrase-bank");
const types = await import("@/lib/projects/planning/director-types");
const lint = await import("@/lib/projects/board-lint");
const boardTypes = await import("@/lib/projects/storyboard-board-types");
const { sha256Hex } = await import("@/lib/comfy/template-parity");

function run(specFields = {}, extra = {}) {
  return compose.composeDirectorPanel({
    spec: spec(specFields),
    design: design(),
    timing: timing(),
    artifactId: "artifact-1",
    runSeed: 7,
    mode: "director",
    castNames: [CAST_NAME],
    ...extra,
  });
}

function ok(result) {
  assert.equal(result.ok, true, result.ok ? "" : JSON.stringify(result.errors));
  return result;
}

function codes(result) {
  assert.equal(result.ok, false, "expected a refusal");
  return result.errors.map((error) => error.code);
}

/* Every composed text the suite produced, for the suite-wide checks at the end. */
const composed = [];
function record(result) {
  if (result.ok) composed.push(result.panel.sketchPrompt);
  return result;
}

/** The first run seed whose composition used the given wording. */
function seedFor(wordingId, specFields, extra = {}) {
  for (let seed = 0; seed < 400; seed += 1) {
    const result = run(specFields, { runSeed: seed, ...extra });
    if (result.ok && result.wordings.some((wording) => wording.id === wordingId)) return { seed, result: record(result) };
  }
  assert.fail(`no seed under 400 composed ${wordingId}`);
}

/* ------------------------------------------------------------ the phrase bank */

test("the bank has every slot the design names, and every wording says what is known about it", () => {
  const slots = new Set(bank.PHRASE_BANK.map((wording) => wording.slot));
  for (const slot of ["fill", "profile", "three-quarter", "from-behind", "placement", "gaze", "size", "silhouette", "overhead"]) {
    assert.ok(slots.has(slot), `slot ${slot}`);
  }
  for (const wording of bank.PHRASE_BANK) {
    assert.ok(["lands", "observed", "hypothesis", "fails"].includes(wording.status), wording.id);
    assert.ok(wording.measuredRef.length > 0, `${wording.id} names where it was seen`);
    if (wording.status === "observed") assert.match(wording.measuredRef, /decdcc9d/, `${wording.id}: observed means seen on the approved board`);
    if (wording.status === "fails") assert.ok((wording.detect ?? []).length > 0, `${wording.id}: a failing wording can be found in typed text`);
  }
  assert.equal(new Set(bank.PHRASE_BANK.map((wording) => wording.id)).size, bank.PHRASE_BANK.length, "ids are unique");
});

test("Director mode emits lands and observed only; an artist may ask for a hypothesis; nobody gets a failure", () => {
  for (const wording of bank.PHRASE_BANK) {
    for (const variant of wording.variants) {
      const director = bank.emittableWordings(wording.slot, variant, "director");
      const artist = bank.emittableWordings(wording.slot, variant, "artist");
      assert.ok(director.every((entry) => entry.status === "lands" || entry.status === "observed"), `${wording.slot}/${variant}`);
      assert.ok(artist.every((entry) => entry.status !== "fails"), `${wording.slot}/${variant}`);
    }
  }
  assert.deepEqual(bank.emittableWordings("overhead", "*", "artist"), [], "overhead failed on 37 and 47: not offered");
  assert.deepEqual(bank.emittableWordings("fill", "above", "artist"), [], "fill from above failed on 06: not offered");
  assert.deepEqual(bank.emittableWordings("fill", "level", "director"), [], "fill is a hypothesis: not in Director mode");
  assert.equal(bank.emittableWordings("fill", "level", "artist").length, 1);
});

test("the run seed chooses among emittable wordings, and the same seed repeats itself", () => {
  const ids = new Set();
  for (let seed = 0; seed < 64; seed += 1) ids.add(bank.choosePhrase("profile", "left", { mode: "director", runSeed: seed, key: "0|3" }).id);
  assert.deepEqual([...ids].sort(), ["profile.face-turned", "profile.facing-edge"], "both observed profile wordings are reachable");
  assert.equal(
    bank.choosePhrase("gaze", "*", { mode: "director", runSeed: 11, key: "2|1" }).id,
    bank.choosePhrase("gaze", "*", { mode: "director", runSeed: 11, key: "2|1" }).id,
  );
  assert.equal(bank.fillPhrase("{poss} eyes on {target}", { poss: "his" }), null, "a template is never composed with a hole in it");
});

test("P17's reader finds the failing phrasings in typed text, whole words only", () => {
  const found = bank.phraseBankFailingIn("Seen from directly overhead, the road crosses the frame. A small dark silhouette far down the road.");
  assert.deepEqual(found.map((entry) => entry.wording.id).sort(), ["overhead.directly", "silhouette.small-far"]);
  assert.deepEqual(bank.phraseBankFailingIn("He is seen from directly overheadlines of the canopy."), [], "not a whole phrase");
});

/* ------------------------------------------------------------ frames */

test("an empty open view: the opener leads the words, the place paragraph follows verbatim, nobody is cast", () => {
  const result = ok(record(run({ frame: { kind: "open", distance: "wide" } })));
  assert.equal(
    result.panel.sketchPrompt,
    `A wide shot of the empty forecourt under the flickering canopy, the pumps standing in a row. ${FORECOURT_PARAGRAPH}`,
  );
  assert.equal(result.panel.castExcluded, true);
  assert.equal(result.panel.shotSize, "unset");
  assert.equal(result.panel.subjectPlacement, "unset");
  assert.equal(result.panel.camera, "static");
  assert.deepEqual(result.wordings, [{ slot: "size", id: "size.open.wide", status: "observed" }]);
  for (const [distance, opener] of [["extreme-wide", "An extreme wide shot of"], ["medium", "A medium shot of"]]) {
    const other = ok(record(run({ frame: { kind: "open", distance } })));
    assert.ok(other.panel.sketchPrompt.startsWith(`${opener} the empty forecourt`), distance);
  }
});

test("an artist may compose the hypothesis opener; Director mode never does", () => {
  const { result } = seedFor("size.open.distant-view", { frame: { kind: "open", distance: "wide" } }, { mode: "artist" });
  assert.ok(result.panel.sketchPrompt.startsWith("A distant view of the empty forecourt"));
  for (let seed = 0; seed < 64; seed += 1) {
    const director = ok(run({ frame: { kind: "open", distance: "wide" } }, { runSeed: seed }));
    assert.ok(director.wordings.every((wording) => wording.status !== "hypothesis"));
  }
});

test("an empty panel with a size: the words carry the view, and no figure clause is composed (P1)", () => {
  const result = ok(record(run({ frame: { kind: "size", size: "close" } })));
  assert.equal(result.panel.sketchPrompt, `The empty forecourt under the flickering canopy, the pumps standing in a row. ${FORECOURT_PARAGRAPH}`);
  assert.equal(result.panel.shotSize, "unset", "a size on an empty panel composes 'The figure ...'");
  assert.equal(result.panel.castExcluded, true);
  assert.ok(result.notes.some((note) => note.code === "size-in-words"));
});

test("fill: from above or below fails and is refused in every mode; level is an artist's hypothesis", () => {
  for (const viewpoint of ["above", "below"]) {
    assert.deepEqual(codes(run({ frame: { kind: "fill", subject: "a black puddle", viewpoint } }, { mode: "artist" })), ["P17"]);
  }
  assert.deepEqual(codes(run({ frame: { kind: "fill", subject: "a black puddle", viewpoint: "level" } })), ["P17"]);
  const level = ok(record(run({ frame: { kind: "fill", subject: "a black puddle", viewpoint: "level" }, words: "A ripple spreads across it." }, { mode: "artist" })));
  assert.equal(level.panel.sketchPrompt, `A black puddle fills the entire frame from edge to edge at very close range. A ripple spreads across it. ${FORECOURT_PARAGRAPH}`);
  const side = ok(record(run({ frame: { kind: "fill", subject: "the hood", viewpoint: "side" }, words: "Rain beads on it." }, { mode: "artist" })));
  assert.ok(side.panel.sketchPrompt.startsWith("The hood fills the entire frame from edge to edge, seen from the side at very close range. Rain beads on it."));
});

test("overhead is not offered, in either mode (37, 47)", () => {
  assert.deepEqual(codes(run({ frame: { kind: "overhead", subject: "the forecourt" } }, { mode: "artist" })), ["P17"]);
  const refusal = run({ frame: { kind: "overhead", subject: "the forecourt" } });
  assert.match(refusal.errors[0].message, /overhead\.directly is fails/);
});

test("typed words that use a failing phrasing refuse in Director mode and are noted for an artist", () => {
  const words = "Seen from directly overhead, the pumps stand in a row.";
  assert.deepEqual(codes(run({ words })), ["P17"]);
  const artist = ok(run({ words }, { mode: "artist" }));
  assert.ok(artist.notes.some((note) => note.code === "P17"));
});

/* ------------------------------------------------------------ the figure */

const CAST_WORDS = "He walks across the forecourt with a measured, unhurried gait.";

function castSpec(fields = {}) {
  return {
    presence: { kind: "cast", characterId: "char-zero", wardrobe: "upper" },
    frame: { kind: "size", size: "medium" },
    words: CAST_WORDS,
    ...fields,
  };
}

test("cast, placed, turned and looking: form and pronoun, every wording branch, wardrobe last", () => {
  const fields = castSpec({ placement: "left", head: "profile-right", gazeTarget: "the payphone" });
  const tail = `${CAST_WORDS} ${FORECOURT_PARAGRAPH} ${WARDROBE_TEXT.upper}`;
  const expected = {
    "profile.face-turned": "his face in profile turned toward the right edge of the frame",
    "profile.facing-edge": "in profile facing the right edge of the frame",
    "gaze.eyes-on": "his eyes on the payphone",
    "gaze.eyes-resting-on": "his eyes resting on the payphone",
  };
  for (const head of ["profile.face-turned", "profile.facing-edge"]) {
    for (const gaze of ["gaze.eyes-on", "gaze.eyes-resting-on"]) {
      let found = null;
      for (let seed = 0; seed < 400 && !found; seed += 1) {
        const result = run(fields, { runSeed: seed });
        const ids = result.ok ? result.wordings.map((wording) => wording.id) : [];
        if (ids.includes(head) && ids.includes(gaze)) found = record(result);
      }
      assert.ok(found, `${head} with ${gaze}`);
      const predicates = ["at the left third of the frame", ...(head === "profile.facing-edge" ? [expected[head]] : [])];
      const absolutes = [...(head === "profile.face-turned" ? [expected[head]] : []), expected[gaze]];
      assert.equal(found.panel.sketchPrompt, `The man is ${predicates.join(", ")}, ${absolutes.join(", ")}. ${tail}`);
      assert.equal(found.panel.shotSize, "medium");
      assert.equal(found.panel.subjectPlacement, "left");
      assert.equal(found.panel.subjectPosture, "unset");
      assert.equal(found.panel.castExcluded, false);
    }
  }
});

test("a prop is written in its section's state, in its own sentence and wherever the room's paragraph or the words carry its opening phrase", () => {
  const lump = { id: "clay", phrase: "A lump of malleable earth.", sizeAnchor: "a loaf", allowedPlaceIds: [], maxShare: 1, kind: "object", nearHead: "never" };
  const room = "A heavy table stands in the room, its planks bearing a lump of malleable earth and a metal rib.";
  const words = "A lump of malleable earth waits on the table. The light falls on the lump of malleable earth.";
  assert.equal(compose.withPropStates(room, [lump], { clay: "a thick-walled cylinder rising on the wheel" }),
    "A heavy table stands in the room, its planks bearing a thick-walled cylinder rising on the wheel and a metal rib.");
  assert.equal(compose.withPropStates(words, [lump], { clay: "A finished vessel with a flared rim." }),
    "A finished vessel with a flared rim waits on the table. The light falls on a finished vessel with a flared rim.");
  assert.equal(compose.withPropStates(room, [lump], undefined), room, "no state: the words stand");
  assert.equal(compose.withPropStates(room, [lump], { other: "x" }), room, "another prop's state touches nothing");
  /* A state that is the opening phrase plus where it sits has not changed form: no "resting on the wheel head rests on the wheel head". */
  const resting = "A lump of malleable earth rests on the wheel head.";
  assert.equal(compose.withPropStates(resting, [lump], { clay: "a lump of malleable earth resting on the wheel head" }), resting);
});

test("the hand wardrobe is for a panel of hands: a person placed in the frame or turned is dressed in their upper wardrobe", () => {
  /* 2026-09-25: two panels asked for "hand" while placing her in the frame; the dress was never named and she was drawn in a T-shirt. */
  const placed = ok(record(run(castSpec({ placement: "left", presence: { kind: "cast", characterId: "char-zero", wardrobe: "hand" } }))));
  assert.ok(placed.panel.sketchPrompt.endsWith(WARDROBE_TEXT.upper), placed.panel.sketchPrompt);
  const turned = ok(record(run(castSpec({ head: "profile-left", presence: { kind: "cast", characterId: "char-zero", wardrobe: "hand" } }))));
  assert.ok(turned.panel.sketchPrompt.endsWith(WARDROBE_TEXT.upper));
  const hands = ok(record(run(castSpec({ placement: "unset", head: null, words: "His hands turn the dial under the canopy.", presence: { kind: "cast", characterId: "char-zero", wardrobe: "hand" } }))));
  assert.ok(hands.panel.sketchPrompt.endsWith(WARDROBE_TEXT.hand), "a true hand insert keeps the hand wardrobe");
});

test("a bare gaze target gets its article: a place lists furniture bare, and 'her eyes on heavy wooden table' was composed (2026-09-25)", () => {
  const result = ok(record(run(castSpec({ gazeTarget: "heavy wooden table" }))));
  assert.match(result.panel.sketchPrompt, /(?:eyes on|eyes resting on|looking at) the heavy wooden table/);
  assert.doesNotMatch(result.panel.sketchPrompt, /(?:on|at) heavy wooden table/);
  const kept = ok(record(run(castSpec({ gazeTarget: "the pumps" }))));
  assert.doesNotMatch(kept.panel.sketchPrompt, /the the/, "a target that has its article keeps it");
  /* A place lists furniture as a sentence begins it: "her eyes resting on Wooden shelves" (2026-09-25). */
  const cased = ok(record(run(castSpec({ gazeTarget: "Wooden shelves" }))));
  assert.match(cased.panel.sketchPrompt, /(?:eyes on|eyes resting on|looking at) the wooden shelves/);
  const window = ok(record(run(castSpec({ gazeTarget: "A single high window" }))));
  assert.match(window.panel.sketchPrompt, /(?:eyes on|eyes resting on|looking at) a single high window/);
  const named = ok(record(run(castSpec({ gazeTarget: "the Rothko print" }))));
  assert.match(named.panel.sketchPrompt, /the Rothko print/, "a name keeps its capital");
});

test("a head with nothing before it reads as 'The man is ...', and to-camera and centre compose nothing", () => {
  const three = ok(record(run(castSpec({ head: "three-quarter-left" }))));
  assert.equal(three.panel.sketchPrompt, `The man is in three-quarter view facing the left of the frame. ${CAST_WORDS} ${FORECOURT_PARAGRAPH} ${WARDROBE_TEXT.upper}`);
  const behind = ok(record(run(castSpec({ head: "from-behind", presence: { kind: "cast", characterId: "char-zero", wardrobe: "back" } }))));
  assert.equal(behind.panel.sketchPrompt, `The man is seen from behind. ${CAST_WORDS} ${FORECOURT_PARAGRAPH} ${WARDROBE_TEXT.back}`);
  const profile = ok(record(run(castSpec({ head: "profile-left" }))));
  assert.ok(profile.panel.sketchPrompt.startsWith("The man is in profile facing the left edge of the frame. "), "the predicate wording is preferred with no placement");
  const frontal = ok(record(run(castSpec({ head: "to-camera", placement: "centre" }))));
  assert.equal(frontal.panel.sketchPrompt, `${CAST_WORDS} ${FORECOURT_PARAGRAPH} ${WARDROBE_TEXT.upper}`);
  assert.equal(frontal.panel.subjectPlacement, "centred");
  /*
   * A gaze alone hangs on the words' first sentence when it is about him: "The
   * man, his eyes on the pumps." has no verb (review 2026-09-24).
   */
  const gazeOnly = ok(record(run(castSpec({ gazeTarget: "the pumps" }))));
  assert.match(gazeOnly.panel.sketchPrompt, /^He walks across the forecourt with a measured, unhurried gait, his eyes (?:resting )?on the pumps\. /);
  assert.deepEqual(
    codes(run(castSpec({ gazeTarget: "the pumps", words: "Rain drifts through the amber light. He waits." }))),
    ["no-clause-for-gaze"],
    "a first sentence about the rain cannot carry his gaze",
  );
  const right = ok(record(run(castSpec({ placement: "right" }))));
  assert.ok(right.panel.sketchPrompt.startsWith("The man is at the right third of the frame. "));
});

test("an artist may compose hypothesis placements and three-quarter wordings; Director mode never does", () => {
  const edge = seedFor("placement.edge", castSpec({ placement: "left" }), { mode: "artist" }).result;
  assert.ok(edge.panel.sketchPrompt.startsWith("The man is near the left edge of the frame. "));
  const lower = seedFor("placement.lower", castSpec({ placement: "right" }), { mode: "artist" }).result;
  assert.ok(lower.panel.sketchPrompt.startsWith("The man is in the lower right of the frame. "));
  const turned = seedFor("three-quarter.turned-toward", castSpec({ head: "three-quarter-right" }), { mode: "artist" }).result;
  assert.ok(turned.panel.sketchPrompt.startsWith("The man is turned in three-quarter view toward the right. "));
  const looking = seedFor("gaze.looking-at", castSpec({ gazeTarget: "the pumps" }), { mode: "artist" }).result;
  assert.ok(looking.panel.sketchPrompt.startsWith("The man is looking at the pumps. "));
});

test("wardrobe composes only when the artist gave it, a bible quoted it, or it was confirmed (D5)", () => {
  const view = (wardrobe, which = "full") => run(
    castSpec({ presence: { kind: "cast", characterId: "char-zero", wardrobe: which } }),
    { design: design({ presence: presence(wardrobe) }) },
  );
  assert.ok(ok(record(view({ text: WARDROBE_TEXT, origin: "artist" }))).panel.sketchPrompt.endsWith(WARDROBE_TEXT.full));
  assert.ok(ok(record(view({ text: WARDROBE_TEXT, origin: "bible-quote" }, "hand"))).panel.sketchPrompt.endsWith(WARDROBE_TEXT.hand));
  /* Confirmed AGAINST the reference adopted now (D5): the sha it was confirmed against must be the current one. */
  const adopted = "a".repeat(64);
  const confirmed = { text: WARDROBE_TEXT, origin: "casting-source", confirmedBy: "artist", confirmedAgainstSha256: adopted };
  const confirmedView = (sha) => run(
    castSpec({ presence: { kind: "cast", characterId: "char-zero", wardrobe: "full" } }),
    { design: design({ presence: presence(confirmed) }), referenceSha256ByCharacter: sha === undefined ? undefined : { "char-zero": sha } },
  );
  assert.ok(ok(record(confirmedView(adopted))).panel.sketchPrompt.endsWith(WARDROBE_TEXT.full));
  for (const [label, result] of [
    ["re-adopted reference", confirmedView("b".repeat(64))],
    ["no current reference given", confirmedView(undefined)],
  ]) {
    assert.equal(ok(record(result)).panel.sketchPrompt, `${CAST_WORDS} ${FORECOURT_PARAGRAPH}`, `${label}: a confirmation against another reference is none`);
  }
  for (const unconfirmed of [
    { text: WARDROBE_TEXT, origin: "brain-proposal" },
    { text: WARDROBE_TEXT, origin: "casting-source" },
    null,
  ]) {
    const result = ok(record(view(unconfirmed)));
    assert.equal(result.panel.sketchPrompt, `${CAST_WORDS} ${FORECOURT_PARAGRAPH}`, `${unconfirmed?.origin ?? "none"}: no wardrobe composed`);
    assert.ok(result.notes.some((note) => note.code === "P15"));
  }
});

test("anonymous: nobody cast, a size allowed, the figure named by what it is", () => {
  const result = ok(record(run({
    presence: { kind: "anonymous", what: "a woman in a raincoat" },
    frame: { kind: "size", size: "wide" },
    placement: "right",
    words: "She waits by the pumps.",
  })));
  assert.equal(result.panel.sketchPrompt, `The woman in a raincoat is at the right third of the frame. She waits by the pumps. ${FORECOURT_PARAGRAPH}`);
  assert.equal(result.panel.castExcluded, true);
  assert.equal(result.panel.shotSize, "wide");
});

test("a distant cast member is not offered until H22 lands; an artist may compose one, without wardrobe", () => {
  assert.deepEqual(codes(run(castSpec({ presence: { kind: "cast-distant", characterId: "char-zero" } }))), ["not-offered"]);
  const artist = ok(record(run(castSpec({ presence: { kind: "cast-distant", characterId: "char-zero" } }), { mode: "artist" })));
  assert.equal(artist.panel.sketchPrompt, `${CAST_WORDS} ${FORECOURT_PARAGRAPH}`);
  assert.equal(artist.panel.castExcluded, false);
});

/* ------------------------------------------------------------ places and props */

test("a facet's paragraph replaces its place's, verbatim; an unknown place or facet refuses", () => {
  const result = ok(record(run({ facetId: "payphone" })));
  assert.ok(result.panel.sketchPrompt.endsWith(` ${PAYPHONE_FACET_PARAGRAPH}`));
  assert.ok(!result.panel.sketchPrompt.includes(FORECOURT_PARAGRAPH));
  assert.equal(result.panel.plan.facetId, "payphone");
  assert.deepEqual(codes(run({ facetId: "canopy" })), ["unknown-facet"]);
  assert.deepEqual(codes(run({ placeId: "motel" })), ["unknown-place"]);
  const shore = ok(record(run({ placeId: "shore", words: "The tide runs out." })));
  assert.ok(shore.panel.sketchPrompt.endsWith(SHORE_PARAGRAPH));
});

test("props compose their one phrase after the words, unless the words already carry it", () => {
  const added = ok(record(run({ props: ["sphere"] })));
  assert.equal(
    added.panel.sketchPrompt,
    `A wide shot of the empty forecourt under the flickering canopy, the pumps standing in a row. A small sphere of cyan light the size of a marble. ${FORECOURT_PARAGRAPH}`,
  );
  const carried = ok(record(run({ props: ["sphere"], words: `The canopy flickers above ${SPHERE}, drifting between the pumps.` })));
  assert.equal(carried.panel.sketchPrompt.toLowerCase().split(SPHERE.toLowerCase()).length, 2, "the phrase is not composed twice, in either case");
  assert.deepEqual(codes(run({ props: ["lantern"] })), ["unknown-prop"]);
  assert.deepEqual(codes(run({ props: ["cup"] })), ["prop-place"], "the cup belongs to the shore");
  assert.deepEqual(ok(record(run({ props: ["sphere"] }))).panel.plan.props, ["sphere"]);
});

/* ------------------------------------------------------------ names */

test("names never enter render text: cast names, non-person names, in words or in wardrobe", () => {
  assert.deepEqual(codes(run({ words: `The man, ${CAST_NAME}, stands by the pumps.`, presence: { kind: "anonymous", what: "a man" } })), ["name-in-render-text"]);
  /* Capitals are still the name, and a library name casts its character at build (review 2026-09-24). */
  assert.deepEqual(codes(run({ words: `A sign above the pumps spells ${CAST_NAME.toUpperCase()} in tube light.` })), ["name-in-render-text"]);
  assert.deepEqual(codes(run(castSpec({ words: "He waits while Bandwidth watches from the kiosk." }), { libraryNames: ["Bandwidth"] })), ["name-in-render-text"]);
  assert.deepEqual(codes(run({ words: "Moth drifts between the pumps." })), ["name-in-render-text"]);
  const named = { text: { ...WARDROBE_TEXT, upper: `${CAST_NAME} wears a dark coat.` }, origin: "artist" };
  assert.deepEqual(codes(run(castSpec(), { design: design({ presence: presence(named) }) })), ["name-in-render-text"]);
  /* A proper noun is case-sensitive: "zero" the number is not the name. */
  ok(record(run({ words: "The pumps read zero in the dark." })));
});

test("the composer refuses what it cannot write as a sentence, and a cast shot whose words name nobody", () => {
  /* An opener on a person names them by form rather than refusing "A wide shot of He ..." (2026-09-25); with nobody to name it refuses. */
  const opened = ok(record(run(castSpec({ frame: { kind: "open", distance: "wide" }, words: "He stands under the canopy." }))));
  assert.match(opened.panel.sketchPrompt, /^A wide [^.]*\bthe man\. (?:[^.]*\. )?He stands under the canopy\./);
  assert.deepEqual(codes(run({ frame: { kind: "open", distance: "wide" }, words: "It hums under the canopy." })), ["open-needs-noun-phrase"]);
  /* Words that open with their own framing do not repeat the opener: "A wide shot of a wide shot of ..." (2026-09-25). */
  for (const framed of ["a wide shot of the pumps under the canopy.", "A medium view of the pumps under the canopy.", "a close-up shot of the pumps under the canopy."]) {
    const once = ok(record(run({ frame: { kind: "open", distance: "wide" }, words: framed })));
    assert.match(once.panel.sketchPrompt, /^A wide shot of the pumps under the canopy\./, framed);
  }
  assert.deepEqual(codes(run({ presence: { kind: "anonymous", what: "two women" }, placement: "right" })), ["anonymous-form"]);
  /* Nothing in the text puts him in shot, not even a wardrobe sentence: the build would add "Zero in frame." (review 2026-09-24). */
  const unworn = { design: design({ presence: presence(null) }) };
  assert.deepEqual(codes(run(castSpec({ words: "Rain drifts through the amber light under the canopy." }), unworn)), ["no-person-in-words"]);
  ok(record(run(castSpec({ words: "Rain drifts through the amber light under the canopy." }))), "his confirmed \"He wears ...\" puts him in shot");
  const placed = ok(record(run(castSpec({ words: "Rain drifts through the amber light under the canopy.", placement: "left" }))));
  assert.ok(placed.panel.sketchPrompt.startsWith("The man is at the left third of the frame. "), "a placement puts him in the words");
  /* Cast follows the look: a light-being is "it", and "it" puts it in shot. */
  const being = presence();
  const wisp = { ...being, embodiment: "light-being", people: [{ characterId: "char-zero", pronoun: "it", form: "a small being of light", wardrobe: null }] };
  ok(record(run(castSpec({ words: "It drifts low over the pumps." }), { design: design({ presence: wisp }) })));
});

/* ------------------------------------------------------------ timing and the plan */

test("the hold is bars times the bar, exactly; a slot no take can render refuses (T5)", () => {
  const result = ok(record(run({}, { timing: timing({ bars: 4 }) })));
  assert.equal(result.panel.holdSeconds, 4 * BAR_SECONDS);
  assert.notEqual(result.panel.holdSeconds, boardTypes.clampStoryboardHold(4 * BAR_SECONDS), "not rounded to a quarter second");
  assert.deepEqual(codes(run({}, { timing: timing({ bars: 12 }) })), ["T5"]);
  assert.deepEqual(codes(run({}, { timing: timing({ bars: 0.5 }) })), ["T5"]);
});

test("the plan records what was composed from, and hashes the words it wrote", () => {
  const result = ok(record(run(castSpec({ placement: "left", head: "three-quarter-right", gazeTarget: "the pumps", props: ["sphere"] }), {
    timing: timing({ sceneNumber: 4, bridgesBoundary: true }),
  })));
  const { panel } = result;
  assert.equal(panel.sceneNumber, 4);
  assert.deepEqual(panel.plan, {
    artifactId: "artifact-1",
    slot: 0,
    placeId: "forecourt",
    facetId: null,
    presence: { kind: "cast", characterId: "char-zero", wardrobe: "upper" },
    composerVersion: compose.DIRECTOR_COMPOSER_VERSION,
    timing: "bars",
    composedSha256: sha256Hex(panel.sketchPrompt),
    head: "three-quarter-right",
    placement: "left",
    gazeTarget: "the pumps",
    props: ["sphere"],
    bridgesBoundary: true,
    referent: "The man",
  });
  assert.ok(boardTypes.parseStoryboardPanelPlan(panel.plan), "the store accepts what the composer writes");
  assert.equal(compose.storyboardPanelArtistEdited(panel), false);
  assert.equal(compose.storyboardPanelArtistEdited({ ...panel, sketchPrompt: `${panel.sketchPrompt} Edited.` }), true);
  assert.equal(compose.storyboardPanelArtistEdited({ sketchPrompt: "hand made" }), false, "a hand panel has no plan to disagree with");
  const again = ok(run(castSpec({ placement: "left", head: "three-quarter-right", gazeTarget: "the pumps", props: ["sphere"] }), {
    timing: timing({ sceneNumber: 4, bridgesBoundary: true }),
  }));
  assert.deepEqual(again.panel, panel, "pure: the same inputs compose the same bytes");
  assert.ok(panel.seed >= 0 && panel.seed <= boardTypes.STORYBOARD_MAX_SEED);
});

test("an over-long composition refuses at the panel ceiling and notes the budget below it", () => {
  const long = `${"The pumps stand in a row under the flickering canopy. ".repeat(40)}`.trim();
  assert.deepEqual(codes(run({ words: long.slice(0, 1990) })), ["too-long"]);
  const budget = ok(run({ words: long.slice(0, 1300) }));
  assert.ok(budget.notes.some((note) => note.code === "budget"));
});

test("the section plan gives each slot its timing; a missing slot is null", () => {
  const plan = types.sectionPlanFromReading(
    { barSeconds: BAR_SECONDS, sections: [
      { index: 0, start: 0, bars: 8, label: "Given", suggestedLabel: null },
      { index: 1, start: 8 * BAR_SECONDS, bars: 4.5, label: null, suggestedLabel: "Hats arrive" },
    ] },
    [[4, 4], [2, { bars: 2.5, bridgesBoundary: true }]],
  );
  assert.equal(plan.ok, true, plan.error);
  assert.deepEqual(compose.sectionSlotTiming(plan.value, 1, 1), { sceneNumber: 2, bars: 2.5, barSeconds: BAR_SECONDS, bridgesBoundary: true });
  assert.equal(compose.sectionSlotTiming(plan.value, 1, 2), null);
  assert.equal(plan.value.sections[1].name, "Hats arrive");
});

/* ------------------------------------------------------------ the board checks read it */

test("a composed section passes the rules the approval runs, and the timing rules see its bars", () => {
  const specs = [
    { slot: 0, frame: { kind: "open", distance: "extreme-wide" } },
    { slot: 1, ...castSpec({ placement: "left", head: "profile-right", gazeTarget: "the payphone" }) },
    { slot: 2, facetId: "payphone", frame: { kind: "size", size: "close" }, words: "The handset rests in its cradle." },
  ];
  const panels = specs.map((fields) => ok(record(run(fields, { timing: timing({ bars: fields.slot === 1 ? 3 : 2 }) }))).panel);
  const seconds = (2 + 3 + 2) * BAR_SECONDS;
  const design2 = compose.storyboardBoardLintDesignOf(design(), { paletteGroups: PALETTE_GROUPS, pieceRules: null });
  const { findings } = compose.lintComposedPanels({
    panels,
    board: { casting: CASTING, styleContract: null },
    design: design2,
    sections: [{ sceneNumber: 1, panelCount: 3, seconds }],
    fps: 24,
  });
  /* Three panels in one place is V5's 25% many times over; a section alone is not the board V5 is about, and it only reports. */
  assert.deepEqual(findings.filter((finding) => finding.code !== "V5").map((finding) => `${finding.code}:${finding.severity}`), [], JSON.stringify(findings, null, 2));
  assert.ok(findings.every((finding) => finding.severity === "report"));
  /* The same section, one bar short: T4 sees the planned holds as stored. */
  const short = compose.lintComposedPanels({
    panels,
    board: { casting: CASTING, styleContract: null },
    design: design2,
    sections: [{ sceneNumber: 1, panelCount: 3, seconds: seconds + BAR_SECONDS }],
    fps: 24,
  });
  assert.deepEqual(short.findings.filter((finding) => finding.code !== "V5").map((finding) => finding.code), ["T4"]);
  /* A gaze at something the forecourt does not hold is P5, at the Director's severity. */
  const away = ok(run(castSpec({ gazeTarget: "the lighthouse" }))).panel;
  const p5 = compose.lintComposedPanels({ panels: [away], board: { casting: CASTING, styleContract: null }, design: design2, fps: 24 });
  assert.deepEqual(p5.findings.filter((finding) => finding.code !== "V5").map((finding) => `${finding.code}:${finding.severity}`), ["P5:gate"]);
});

test("P17 on a board: the failing phrasings the approved board typed are found, at each mode's severity", () => {
  const board = (plan) => ({
    panels: [{ id: "p0", order: 0, sceneNumber: 1, sketchPrompt: "Seen from directly overhead, looking straight down at the surf.", ...(plan ? { plan } : {}) }],
    casting: CASTING,
  });
  const artist = lint.lintStoryboardBoard({ board: board(null), songDurationSeconds: null, fps: 24 }).filter((f) => f.code === "P17");
  assert.deepEqual(artist.map((f) => f.severity), ["report"]);
  const plan = ok(run()).panel.plan;
  const director = lint.lintStoryboardBoard({ board: board(plan), songDurationSeconds: null, fps: 24 }).filter((f) => f.code === "P17");
  assert.deepEqual(director.map((f) => f.severity), ["gate"]);
  const clean = lint.lintStoryboardBoard({
    board: { panels: [{ id: "p0", order: 0, sceneNumber: 1, sketchPrompt: "A wide shot of the surf at dawn." }], casting: CASTING },
    songDurationSeconds: null,
    fps: 24,
  });
  assert.equal(clean.filter((f) => f.code === "P17").length, 0);
});

/* ------------------------------------------------------------ suite-wide */

test("across every composition in this suite: no cast name, place text verbatim, under the ceiling", () => {
  assert.ok(composed.length >= 30, `${composed.length} compositions`);
  const paragraphs = [FORECOURT_PARAGRAPH, PAYPHONE_FACET_PARAGRAPH, SHORE_PARAGRAPH];
  for (const text of composed) {
    assert.ok(!/(?<![\p{L}\p{N}])Zero(?![\p{L}\p{N}])/u.test(text), text);
    assert.ok(!/(?<![\p{L}\p{N}])Moth(?![\p{L}\p{N}])/u.test(text), text);
    assert.ok(paragraphs.some((paragraph) => text.includes(paragraph)), `a place paragraph, verbatim: ${text}`);
    assert.ok(text.length <= 2000);
    assert.equal(text, text.trim());
    assert.ok(!/\{[A-Za-z]+\}/.test(text), "no template hole");
  }
  assert.ok(PLACES.length === 2 && PROPS.length === 2);
});
