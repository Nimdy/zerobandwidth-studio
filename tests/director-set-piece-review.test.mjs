import { test } from "node:test";
import assert from "node:assert/strict";
import { CAST_NAME, PLACES, PROPS, presence, spec, timing } from "./fixtures/director-design-fixtures.mjs";

/**
 * THE SET PIECE, HELD TO WHAT ITS PICTURES SHOW (review of the set-piece
 * branch, 2026-09-26). Pure checks over the stand-in design:
 *
 *   - what code adds to a landing's keeps is only what the opening's picture
 *     shows (a facet's paragraph REPLACES its place's) and never the thing the
 *     change names; a kept thing that is not in the picture is ADDED by the
 *     edit (§8ag), which KEEP-ABSENT already gates for the writer;
 *   - KEEP-ABSENT reads a facet view the same way.
 */
const shared = await import("@/lib/projects/planning/stages/shots-shared");
const still = await import("@/lib/projects/planning/director-still");
const compose = await import("@/lib/projects/planning/compose-panel");

const FORECOURT = PLACES[0];

function opening(fields = {}, event = {}) {
  return {
    ...spec({
      lane: "bridge",
      motion: { subject: null, envStems: [], move: "push-in", destination: "the payphone" },
      ...fields,
    }),
    event: {
      change: "A small cyan light now burns inside the payphone's handset, lighting the hood around it.",
      keeps: ["the payphone"],
      motion: "A small cyan light flickers on inside the payphone's handset, brightens, and spreads a cyan glow up the inside of the hood until the whole booth is lit, while the sodium lamps keep pooling amber on the forecourt around it.",
      after: "The cyan light pulses gently inside the handset.",
      ...event,
    },
  };
}

test("a facet opening's landing keeps only what the facet shows: the place's other things are never appended", () => {
  const facet = opening({ facetId: "payphone", words: "The payphone under its hood at the edge of the forecourt." });
  const findings = [];
  const landing = shared.deriveLanding(facet, 1, FORECOURT, "The handset lights", findings, PROPS);
  /* The payphone facet names the payphone and the sodium lamps; the pumps are the place's, not the facet's. */
  assert.deepEqual(landing.landing.keeps, ["the payphone", "sodium lamps"]);
  assert.doesNotMatch(still.composeLandingInstruction(landing.landing), /pumps/);
  assert.deepEqual(findings.map((finding) => [finding.code, finding.match]), [["KEEP-ADDED", "sodium lamps"]]);
  /* The same opening in the place's own view shows the pumps, and they are kept. */
  const whole = shared.deriveLanding(opening(), 1, FORECOURT, "The handset lights", [], PROPS);
  assert.deepEqual(whole.landing.keeps, ["the payphone", "the pumps", "sodium lamps"]);
});

test("the thing the change names is never also kept, however the change shortens it", () => {
  const glowing = opening({}, {
    change: "The pumps now glow white-hot from their bases to their nozzles, lighting the canopy above them.",
    keeps: ["the payphone"],
  });
  const landing = shared.deriveLanding(glowing, 1, FORECOURT, "The pumps burn", [], PROPS);
  assert.deepEqual(landing.landing.keeps, ["the payphone", "sodium lamps"], "the pumps change, so they do not stay as they are");
  /* A thing a keep already names under another phrase is not named twice. */
  const named = shared.deriveLanding(opening({}, { keeps: ["the payphone", "the lamps"] }), 1, FORECOURT, "x", [], PROPS);
  assert.deepEqual(named.landing.keeps, ["the payphone", "the lamps", "the pumps"]);
});

test("KEEP-ABSENT reads a facet view: a keep of the place's furniture the facet does not show is gated", () => {
  const people = presence();
  const findingsFor = (fields, keeps) => {
    const shot = opening(fields, { keeps });
    const panel = compose.composeDirectorPanel({ spec: shot, design: { places: PLACES, props: PROPS, presence: people }, timing: timing(), artifactId: "review", runSeed: 5, mode: "director", castNames: [CAST_NAME] });
    assert.equal(panel.ok, true, JSON.stringify(panel.ok ? null : panel.errors));
    return shared.setPieceShotFindings(
      [shot, { ...shot, slot: 1, event: null }],
      [],
      { panels: [panel.panel, null] },
      {
        section: { setPiece: { name: "The handset lights", kind: "ignite", placeId: "forecourt", facetId: shot.facetId, scale: "small", idea: "", slot: 0 } },
        places: PLACES, props: PROPS, presence: people, names: [CAST_NAME], lanesOffered: ["i2v", "bridge"],
      },
    ).filter((finding) => finding.code === "KEEP-ABSENT").map((finding) => finding.match);
  };
  const facet = { facetId: "payphone", words: "The payphone under its hood at the edge of the forecourt." };
  assert.deepEqual(findingsFor(facet, ["the payphone", "the pumps"]), ["the pumps"], "the facet shows no pumps");
  assert.deepEqual(findingsFor(facet, ["the payphone", "the sodium lamps"]), [], "it shows the sodium lamps");
  assert.deepEqual(findingsFor({}, ["the payphone", "the pumps"]), [], "the place's own view shows the pumps");
});

/*
 * A LANDING'S TAKE SAYS WHAT KEEPS MOVING AFTER THE EVENT (review of
 * ae0fb4d7). Its world line is the event's `after`; world lines are kept only
 * up to the section's measured layers, so in a section with none the
 * landing's whole clip was the camera sentence, the plain slow push.
 */
test("a landing's clip always says its event's aftermath, whatever is playing; an ordinary shot still moves only to what plays", async () => {
  const motion = await import("@/lib/projects/planning/director-motion");
  const landing = shared.deriveLanding(opening(), 1, FORECOURT, "The handset lights", [], PROPS);
  const plan = (layers, withLanding = true) => ({
    presence: landing.presence,
    motion: { ...landing.motion, layers },
    lane: "i2v",
    ...(withLanding ? { landing: landing.landing } : {}),
  });
  for (const layers of [[], ["drums"], ["drums", "sub", "lowHits"]]) {
    const clip = motion.composeDirectorMotionText(plan(layers), [CAST_NAME]);
    assert.ok(clip.startsWith("The cyan light pulses gently inside the handset."), `${JSON.stringify(layers)}: ${clip}`);
  }
  /* The same lines on a shot that is not a landing: no layer playing, no world line (as before). */
  assert.equal(motion.composeDirectorMotionText(plan([], false), [CAST_NAME]), "The view pushes slowly in toward the payphone.");
});

/* ------------------------------------------------ the examples teach it */

const exemplar = await import("@/lib/projects/planning/prompts/exemplar");
const types = await import("@/lib/projects/planning/director-types");
const look = await import("@/lib/projects/planning/look-types");
const notesTypes = await import("@/lib/projects/planning/song-notes-types");
const spectacle = await import("@/lib/projects/planning/spectacle-checks");
const sectionPlan = await import("@/lib/projects/planning/stages/section-plan");

/* Each pole's made-up song as the look reads it (the same energies `director-spectacle-asks` holds the poles to). */
const POLES = [
  {
    name: "vigil",
    barSeconds: (4 * 60) / 92,
    song: { sections: [{ index: 0, energyRank: 4, layers: [] }, { index: 1, energyRank: 2, layers: ["drums"] }, { index: 2, energyRank: 1, layers: ["drums", "sub"] }, { index: 3, energyRank: 3, layers: [] }] },
    notes: exemplar.EXEMPLAR_SONG_NOTES, pitch: exemplar.EXEMPLAR_PITCH, plan: exemplar.EXEMPLAR_SECTION_PLAN,
    place: exemplar.EXEMPLAR_PLACE, props: exemplar.EXEMPLAR_PROPS, presence: exemplar.EXEMPLAR_PRESENCE, shots: exemplar.EXEMPLAR_SHOTS,
  },
  {
    name: "spectacle",
    barSeconds: (4 * 60) / 128,
    song: { sections: [{ index: 0, energyRank: 6, layers: [] }, { index: 1, energyRank: 3, layers: ["drums", "sub"] }, { index: 2, energyRank: 1, layers: ["drums", "lowHits", "sub"] }, { index: 3, energyRank: 4, layers: ["sub"] }, { index: 4, energyRank: 2, layers: ["drums", "lowHits", "sub"] }, { index: 5, energyRank: 5, layers: ["lowHits"] }] },
    notes: exemplar.SPECTACLE_SONG_NOTES, pitch: exemplar.SPECTACLE_PITCH, plan: exemplar.SPECTACLE_SECTION_PLAN,
    place: exemplar.SPECTACLE_PLACE, props: exemplar.SPECTACLE_PROPS, presence: exemplar.SPECTACLE_PRESENCE, shots: exemplar.SPECTACLE_SHOTS,
  },
];

/* The plan answer as code cuts it: every section the same length (the finder's probe), its slots sharing its bars. */
function planOf(answer, barSeconds, bars = 16) {
  return {
    storyObject: answer.storyObject,
    runSeed: 1,
    sections: answer.sections.map((section, index) => {
      const base = Math.floor(bars / section.slotCount);
      const slots = Array.from({ length: section.slotCount }, (_, slot) => ({ bars: base + (slot < bars - base * section.slotCount ? 1 : 0) }));
      return { ...section, sceneNumber: index + 1, bars, barSeconds, startSeconds: index * bars * barSeconds, slots };
    }),
  };
}

const held = (findings) => findings.filter((finding) => finding.severity !== "report").map((finding) => `${finding.code} ${finding.match ?? ""} @ ${finding.path}`);

/*
 * AN EXAMPLE NEVER BREAKS THE RULES IT TEACHES (review of ae0fb4d7). The
 * spectacle put 83% of its song in one foundry, all four of its set pieces in
 * the foundry or its furnace, and its one vast place got none; the vigil put
 * half its song on the cliff path. The brain is shown both, then retaken for
 * doing what they did.
 */
test("both example poles pass the rules they teach: no place over the gate, no peak without its headline, no set piece repeated, every pitch clean", () => {
  for (const pole of POLES) {
    const pitch = look.parseLookV1({ pitches: ["A", "B", "C"].map((letter) => ({ ...pole.pitch, letter })), chosen: null });
    assert.equal(pitch.ok, true, pitch.error);
    const chosen = pitch.value.pitches[0];
    const notes = notesTypes.parseSongNotesV1(pole.notes);
    assert.equal(notes.ok, true, notes.error);
    const plan = planOf(pole.plan, pole.barSeconds);
    const places = chosen.places.map((place) => ({ id: place.id, name: place.name }));
    for (const section of plan.sections) {
      for (const id of section.placeIds) assert.ok(places.some((place) => place.id === id), `${pole.name} section ${section.sectionIndex} is set in ${id}, one of its pitch's places`);
      assert.ok(section.placeIds.includes(section.setPiece.placeId), `${pole.name} section ${section.sectionIndex}'s set piece is in one of its places`);
    }

    const shares = sectionPlan.placeShareFindings(plan, { places });
    assert.deepEqual(held(shares), [], `${pole.name}: ${JSON.stringify(shares.map((finding) => [finding.severity, finding.match, finding.message]))}`);
    const pieces = sectionPlan.setPieceFindings(plan, { song: pole.song, notes: notes.value, places });
    assert.deepEqual(held(pieces), [], `${pole.name}`);
    assert.deepEqual(held(sectionPlan.storyArcFindings(plan, { props: pole.props.props })), [], `${pole.name}`);
    assert.deepEqual(held(spectacle.lookSpectacleFindings({ version: 1, pitches: [chosen], chosen: null }, { song: pole.song, notes: notes.value })), [], `${pole.name}`);
    if (pole.name === "spectacle") {
      /* The pole that teaches WOW: several places at several scales, no one past a third, and its biggest event where the world is big. */
      assert.deepEqual(shares, [], "no place of the spectacle holds more than a third");
      assert.deepEqual(pieces.filter((finding) => finding.code === "SETPIECE-REPEAT"), []);
      const vast = new Set(chosen.places.filter((place) => place.scale === "vast").map((place) => place.id));
      assert.ok(plan.sections.some((section) => section.setPiece.scale === "headline" && vast.has(section.setPiece.placeId)), "a headline set piece in a vast place");
      assert.ok((chosen.setPieces ?? []).some((piece) => vast.has(piece.placeId)), "the pitch puts a set piece in a vast place");
      assert.ok(new Set(plan.sections.map((section) => section.setPiece.placeId)).size >= 3, "set pieces in three places or more");
    }
  }
});

test("both examples' set piece openings pass the shot checks: nothing absent kept, nothing added the picture does not show, and no opening already showing its change", () => {
  for (const pole of POLES) {
    const place = types.parsePlaceV1(pole.place).value;
    const props = types.parseDesignPropsV1(pole.props).value.props;
    const presenceValue = types.parsePresenceV1(pole.presence).value;
    const opening = types.parseShotSpecV1(pole.shots.shots[0]).value;
    const findings = [];
    const landing = shared.deriveLanding(opening, 1, place, "the set piece", findings, props);
    const panel = compose.composeDirectorPanel({ spec: opening, design: { places: [place], props, presence: presenceValue }, timing: timing(), artifactId: "exemplar", runSeed: 1, mode: "director", castNames: [] });
    assert.equal(panel.ok, true, JSON.stringify(panel.ok ? null : panel.errors));
    /* Every keep code added is a thing whose words are in the opening's composed picture. */
    for (const keep of landing.landing.keeps.slice(opening.event.keeps.length)) {
      const head = keep.split(/\s+/).pop().replace(/s$/, "");
      assert.ok(panel.panel.sketchPrompt.toLowerCase().includes(head), `${pole.name}: "${keep}" is added and the opening shows no ${head}`);
    }
    const checked = shared.setPieceShotFindings(
      [{ ...opening }, landing],
      [],
      { panels: [panel.panel, null] },
      {
        section: { setPiece: { name: "the set piece", kind: "ignite", placeId: place.id, facetId: opening.facetId, scale: "headline", idea: "", slot: 0 } },
        places: [place], props, presence: presenceValue, names: [], lanesOffered: ["i2v", "bridge", "slow-motion"],
      },
    );
    assert.deepEqual(held(checked), [], `${pole.name}`);
  }
  /* The vigil's facet named no benches, beam or lamps, and none is kept. */
  const vigil = POLES[0];
  const landing = shared.deriveLanding(types.parseShotSpecV1(vigil.shots.shots[0]).value, 1, types.parsePlaceV1(vigil.place).value, "x", [], types.parseDesignPropsV1(vigil.props).value.props);
  assert.doesNotMatch(still.composeLandingInstruction(landing.landing), /benches|ridge beam|paraffin/);
});

/*
 * AN OPENING THAT ALREADY SHOWS ITS CHANGE (review of ae0fb4d7): the vigil's
 * stove-corner facet said "a squat iron stove with its door open on orange
 * coals" and its event opened the door. The facet's paragraph is composed
 * into the opening word for word, so the opening would look like its landing.
 */
test("SETPIECE-SHOWN: an opening whose composed words already show the change's new state is asked again once", () => {
  const OLD_FACET = "The far end of the glasshouse, a squat iron stove with its door open on orange coals, a stack of split logs, a copper kettle, lemon leaves catching the glow.";
  const OLD_WORDS = "the stove corner at night, the squat iron stove shut and dark beside a stack of split logs, lemon leaves black against the panes, hail streaking white beyond them.";
  const OLD_CHANGE = "The stove door now stands open on a bed of glowing orange coals, their light lying across the floor and up the trunks of the nearest lemon trees.";
  assert.equal(shared.changeShownIn(OLD_CHANGE, `${OLD_WORDS} ${OLD_FACET}`), "squat iron stove door open orange coals");
  assert.equal(shared.changeShownIn(OLD_CHANGE, OLD_WORDS), null, "the opening's own words keep it shut");
  /* A furnace that glows white-hot is not shown by a paragraph that names its iron hood: generic light words are not a state. */
  assert.equal(shared.changeShownIn(
    "The round brick furnace now glows white-hot from its iron door to its hood, its orange light lying across the dark water to the brick pillars.",
    exemplar.SPECTACLE_PLACE.paragraph,
  ), null);

  /* Through the checks, on the stand-in forecourt whose payphone facet already says its hood is torn open. */
  const torn = [{ ...FORECOURT, facets: [{ ...FORECOURT.facets[0], paragraph: "The place is the payphone on the forecourt at night, its hood torn open, amber light from the sodium lamps pooling around it." }] }, PLACES[1]];
  const findingsIn = (places, change) => {
    const shot = opening({ facetId: "payphone", words: "The payphone at the edge of the forecourt." }, { change, keeps: ["the payphone"] });
    const panel = compose.composeDirectorPanel({ spec: shot, design: { places, props: PROPS, presence: presence() }, timing: timing(), artifactId: "review", runSeed: 5, mode: "director", castNames: [CAST_NAME] });
    assert.equal(panel.ok, true, JSON.stringify(panel.ok ? null : panel.errors));
    return shared.setPieceShotFindings([shot, { ...shot, slot: 1, event: null }], [], { panels: [panel.panel, null] }, {
      section: { setPiece: { name: "x", kind: "burst", placeId: "forecourt", facetId: "payphone", scale: "small", idea: "", slot: 0 } },
      places, props: PROPS, presence: presence(), names: [CAST_NAME], lanesOffered: ["i2v", "bridge"],
    }).filter((finding) => finding.code === "SETPIECE-SHOWN");
  };
  const change = "The payphone's hood is now torn open, a cyan light burning inside it.";
  assert.deepEqual(findingsIn(torn, change).map((finding) => [finding.severity, finding.retake, finding.path]), [["gate", "once", "shots[0].event.change"]]);
  assert.deepEqual(findingsIn(PLACES, change), [], "the fixture's own facet shows the hood whole");
});
