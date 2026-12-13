import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BAR_SECONDS,
  CASTING,
  PLACES,
  PROPS,
  presence,
  spec,
} from "./fixtures/director-design-fixtures.mjs";
import { DECDCC9D_CONTRACT } from "./fixtures/board-lint-fixtures.mjs";

/**
 * THE DIRECTOR'S PLANNING SHAPES (design §6.2, §7.1, §7.2), THE CONTRACT
 * DERIVED FROM A LOOK (§6.4), THE BARS TIMING OF A PLANNED HOLD (§5.7) AND
 * THE PLAN OUTSIDE EVERY HASH (§7.4).
 *
 * A reader never throws: every malformed value -- including one whose getter
 * throws -- comes back as a named error. The derivation refuses exactly what
 * the shared-text rules refuse, which is how the approved contract's "purple
 * and cyan" (S6) and "separating the subject" (S12) would be caught before a
 * Director board is written.
 */

const types = await import("@/lib/projects/planning/director-types");
const derivation = await import("@/lib/projects/planning/contract-derivation");
const compose = await import("@/lib/projects/planning/compose-panel");
const boardTypes = await import("@/lib/projects/storyboard-board-types");
const panelContract = await import("@/lib/projects/storyboard-panel-contract");
const approval = await import("@/lib/projects/board-approval");
const contracts = await import("@/lib/projects/storyboard-board-contracts");

const READERS = [
  types.parsePieceRulesV1,
  types.parsePresenceV1,
  types.parsePlaceV1,
  types.parsePropV1,
  types.parseDesignPropsV1,
  types.parseCameraDictionaryV1,
  types.parseBeatMapV1,
  types.parseShotSpecV1,
  types.parseSectionPlanV1,
  types.parseDesignStyleV1,
];

/* A getter that throws, behind a field that parses, so the reader reaches it. */
const hostile = Object.defineProperty({ embodiment: "human" }, "people", { enumerable: true, get() { throw new Error("boom"); } });

test("no reader throws, whatever it is handed", () => {
  const garbage = [undefined, null, 0, 1.5, NaN, "text", [], [1, 2], {}, { version: 1 }, { sections: "x" }, hostile, { people: [null] }, Symbol("s")];
  for (const read of READERS) {
    for (const value of garbage) {
      let result;
      assert.doesNotThrow(() => { result = read(value); }, `${read.name}(${String(value?.toString?.() ?? value)})`);
      assert.equal(result.ok, false, `${read.name} refused a malformed value`);
      assert.equal(typeof result.error, "string");
      assert.ok(result.error.length > 0);
    }
  }
  assert.match(types.parsePresenceV1(hostile).error, /could not be read/);
});

const PIECE_RULES = {
  maxPeoplePerShot: 1,
  figurelessShare: { min: 0.4, max: 0.6 },
  castSizeFloor: "waist-up",
  facePixelBand: { minPx: 150, maxPx: 260 },
  headAngles: [{ turn: "profile-left", weight: 1 }, { turn: "three-quarter-right", weight: 2 }],
  toCameraShare: 0.1,
  placementMix: { left: 0.4, right: 0.4, centre: 0.2 },
  inFrameGazeShare: 0.8,
  actionsAllowed: ["walks"],
  actionsForbidden: ["kneels"],
  moodsForbidden: ["melancholy"],
  imageryForbidden: ["religious imagery"],
  allowLettering: false,
  sizeMix: { wide: 0.3, medium: 0.4, close: 0.2, detail: 0.1 },
  compositionClusterMaxShare: 0.3,
  placeMaxShare: 0.25,
  hard: ["V9"],
  source: { castSizeFloor: "artist", sizeMix: "sampler" },
};

test("the well-formed shapes read back as written", () => {
  const rules = types.parsePieceRulesV1(PIECE_RULES);
  assert.equal(rules.ok, true, rules.error);
  assert.deepEqual(rules.value, PIECE_RULES);
  for (const place of PLACES) assert.equal(types.parsePlaceV1(place).ok, true, types.parsePlaceV1(place).error);
  assert.equal(types.parseDesignPropsV1({ props: PROPS }).ok, true);
  assert.equal(types.parsePresenceV1(presence()).ok, true, types.parsePresenceV1(presence()).error);
  const shot = types.parseShotSpecV1(spec({ presence: { kind: "cast", characterId: "char-zero", wardrobe: "upper" }, placement: "left", head: "profile-right", gazeTarget: "the pumps" }));
  assert.equal(shot.ok, true, shot.error);
  assert.equal(types.parseCameraDictionaryV1({ moves: [{ id: "push-in", phrase: "the view pushes in slowly", status: "lands" }], lightPhrases: [], angles: [] }).ok, true);
  assert.equal(types.parseBeatMapV1({ rows: [{ layer: "drums", source: "measured", worldMotion: "the canopy flickers", placeIds: ["forecourt"] }] }).ok, true);
  const style = types.parseDesignStyleV1({ world: "w", lightLaw: "l", grade: "g", formatTags: "t", treatment: "", paletteGroups: [{ id: "night", names: ["amber"] }], pieceRules: PIECE_RULES });
  assert.equal(style.ok, true, style.error);
});

test("place anchors keep literal words while accepting sentence capitalization", () => {
  const cases = [
    { paragraph: "Iron shelves stand beneath amber lamps.", furniture: ["iron shelves"], practicalLights: ["amber lamps"] },
    { paragraph: "Amber lamps illuminate iron shelves.", furniture: ["iron shelves"], practicalLights: ["amber lamps"] },
    { paragraph: "Iron shelves stand beneath amber lamps.", furniture: ["IRON SHELVES"], practicalLights: ["AMBER LAMPS"] },
  ];
  for (const fields of cases) {
    const result = types.parsePlaceV1({ ...PLACES[0], ...fields, facets: [] });
    assert.equal(result.ok, true, result.error);
    assert.equal(result.value.paragraph, fields.paragraph, "reading never rewrites the authored paragraph");
    assert.deepEqual(result.value.furniture, fields.furniture, "reading preserves each authored anchor's bytes");
    assert.deepEqual(result.value.practicalLights, fields.practicalLights);
  }
  for (const furniture of ["iron  shelves", "iron-shelves", "steel shelves"]) {
    const result = types.parsePlaceV1({ ...PLACES[0], paragraph: "Iron shelves stand beneath amber lamps.", furniture: [furniture], practicalLights: ["amber lamps"], facets: [] });
    assert.equal(result.ok, false, "case tolerance cannot invent a different literal anchor");
    assert.match(result.error, /place\.furniture/);
  }
  const absentLight = types.parsePlaceV1({ ...PLACES[0], paragraph: "Iron shelves stand beneath amber lamps.", furniture: ["iron shelves"], practicalLights: ["blue lamps"], facets: [] });
  assert.equal(absentLight.ok, false); assert.match(absentLight.error, /place\.practicalLights/);
});

test("the place paragraph and facet readers retain the existing 900-character boundary", () => {
  for (const facet of [false, true]) {
    for (const chars of [900, 901]) {
      const place = { ...PLACES[0], paragraph: "iron shelves beneath amber lamps.", furniture: ["iron shelves"], practicalLights: ["amber lamps"], facets: [] };
      if (facet) place.facets = [{ id: "shelves", subject: "iron shelves", paragraph: "x".repeat(chars) }];
      else place.paragraph = place.paragraph.padEnd(chars, "x");
      const result = types.parsePlaceV1(place);
      assert.equal(result.ok, chars === 900, `${facet ? "facet" : "place"} paragraph ${chars}`);
      if (chars === 901) assert.match(result.error, /paragraph/);
    }
  }
});

test("each reader names what is wrong, by path", () => {
  const cases = [
    [types.parsePieceRulesV1({ ...PIECE_RULES, figurelessShare: { min: 0.7, max: 0.2 } }), /figurelessShare has its minimum above its maximum/],
    [types.parsePieceRulesV1({ ...PIECE_RULES, headAngles: [{ turn: "upside-down", weight: 1 }] }), /headAngles\[0\]\.turn must be one of/],
    [types.parsePlaceV1({ ...PLACES[0], furniture: ["the car wash"] }), /furniture names "the car wash", which the paragraph does not contain/],
    [types.parsePlaceV1({ ...PLACES[0], practicalLights: [] }), /practicalLights is empty for a built place at night/],
    [types.parsePlaceV1({ ...PLACES[0], facets: [PLACES[0].facets[0], PLACES[0].facets[0]] }), /names "payphone" twice/],
    [types.parsePlaceV1({ ...PLACES[0], id: "design.place:forecourt" }), /place\.id must be letters/],
    [types.parseShotSpecV1(spec({ head: "profile-left" })), /has nobody in it but declares a placement, a head or a gaze/],
    [types.parseShotSpecV1(spec({ frame: { kind: "size", size: "full" } })), /frame\.size must be one of/],
    [types.parseShotSpecV1(spec({ beat: "  " })), /beat cannot be empty/],
    [types.parseShotSpecV1(spec({ words: "A\u0000B" })), /control character/],
    [types.parsePresenceV1({ ...presence(), people: [{ ...presence().people[0], form: "Zero" }] }), /form must be an indefinite noun phrase/],
    [types.parsePresenceV1({ ...presence(), nonPerson: [{ name: "Moth", renderedAs: "a woman made of light", phrases: [] }] }), /describes a person \(woman\)/],
    [types.parsePresenceV1({ ...presence(), people: [{ ...presence().people[0], wardrobe: { text: { upper: "He wears a coat", full: "", hand: "", back: "" }, origin: "artist" } }] }), /must end its last sentence/],
  ];
  for (const [result, pattern] of cases) {
    assert.equal(result.ok, false, String(pattern));
    assert.match(result.error, pattern);
  }
});

test("cast follows the look: a person whose embodiment is not the piece's is refused", () => {
  const drawnInPhotoreal = presence();
  const bad = { ...drawnInPhotoreal, people: [{ ...drawnInPhotoreal.people[0], embodiment: "drawn" }] };
  assert.match(types.parsePresenceV1(bad).error, /is drawn but this piece casts human characters \(cast follows the look\)/);
  const wisps = {
    embodiment: "light-being",
    people: [{ characterId: "char-wisp", pronoun: "it", form: "a small being of light", wardrobe: null, embodiment: "light-being" }],
    nonPerson: [],
  };
  const parsed = types.parsePresenceV1(wisps);
  assert.equal(parsed.ok, true, parsed.error);
  assert.equal(parsed.value.people[0].pronoun, "it");
});

test("a section plan is cut from the reading: slots add up to the section, and each slot is a take", () => {
  const reading = { barSeconds: BAR_SECONDS, sections: [
    { index: 0, start: 0, bars: 12, label: "Given", suggestedLabel: null },
    { index: 1, start: 12 * BAR_SECONDS, bars: 4.46, label: null, suggestedLabel: null },
  ] };
  const plan = types.sectionPlanFromReading(reading, [[4, 4, 4], [2.5, 1.96]]);
  assert.equal(plan.ok, true, plan.error);
  assert.deepEqual(plan.value.sections.map((section) => [section.sectionIndex, section.sceneNumber, section.name, section.slots.length]), [[0, 1, "Given", 3], [1, 2, "Section 2", 2]]);
  assert.match(types.sectionPlanFromReading(reading, [[4, 4], [2.5, 1.96]]).error, /add up to 8 bars; the section is 12 \(T4\)/);
  assert.match(types.sectionPlanFromReading(reading, [[12], [2.5, 1.96]]).error, /a shot lasts 1 to 16\.04 s \(T5\)/);
  assert.match(types.sectionPlanFromReading(reading, [[4, 4, 4]]).error, /2 sections and 1 slot lists/);
  assert.match(types.parseSectionPlanV1({ ...plan.value, sections: [plan.value.sections[1], plan.value.sections[0]] }).error, /sectionIndex must be 0, its position/);
});

/* ------------------------------------------------------------ §6.4 */

function style(fields = {}) {
  return {
    world: "Real places in the humid tropics, each one lit only by the light sources standing inside it",
    lightLaw: "Deep shadow, light falling only from the sources standing in each place",
    grade: "Rich deep shadows, fine grain, high saturation in the highlights",
    formatTags: "Cinematic film still, narrative photography",
    treatment: "",
    paletteGroups: [
      { id: "night", names: ["purple", "cyan", "amber"] },
      { id: "white", names: ["white", "warm gold"] },
      { id: "dawn", names: ["gold", "violet", "cyan"] },
    ],
    pieceRules: null,
    ...fields,
  };
}

const DERIVATION_PLACES = [
  { ...PLACES[0] },
  { ...PLACES[1] },
];

test("a clean look derives a contract field by field, with staging empty and the finish unset", () => {
  const result = derivation.deriveStoryboardStyleContract({ style: style(), places: DERIVATION_PLACES, casting: CASTING });
  assert.deepEqual(result.refusals, [], JSON.stringify(result.refusals, null, 2));
  assert.deepEqual(result.contract, {
    version: 3,
    world: style().world,
    staging: "",
    light: style().lightLaw,
    filmLook: style().grade,
    tags: style().formatTags,
    styleTags: "",
    finish: "unset",
  });
});

test("the approved contract's own words are refused where the design says they fail: S6 purple and cyan, S12 separating the subject", () => {
  const approved = style({ grade: DECDCC9D_CONTRACT.filmLook, lightLaw: DECDCC9D_CONTRACT.light });
  const result = derivation.deriveStoryboardStyleContract({ style: approved, places: DERIVATION_PLACES, casting: CASTING });
  const refused = result.refusals.map((finding) => `${finding.code}:${finding.scope.id}`);
  assert.ok(refused.includes("S6:contract.filmLook"), refused.join(" "));
  assert.ok(refused.includes("S12:contract.light"), refused.join(" "));
  const s6 = result.refusals.find((finding) => finding.code === "S6");
  assert.deepEqual(s6.match.split(", ").filter((hue) => hue !== "neon").sort(), ["cyan", "purple"], "the hues the white group does not carry");
  /* A hue EVERY group carries is piece-wide grade and passes: the intersection, not the union. */
  const shared = derivation.deriveStoryboardStyleContract({
    style: style({ grade: "Rich deep shadows with a trace of gold in the highlights", paletteGroups: [{ id: "a", names: ["gold", "violet"] }, { id: "b", names: ["warm gold"] }] }),
    places: DERIVATION_PLACES,
    casting: CASTING,
  });
  assert.equal(shared.refusals.filter((finding) => finding.code === "S6").length, 0);
});

test("the rest of the shared-text subset refuses too: a name, a condition, a framing, an hour, a surface, a garment", () => {
  const cases = [
    [{ world: "Zero walks through real places in the humid tropics" }, "S1:contract.world"],
    [{ world: "Where a person stands the ground in front of them is visible" }, "S3:contract.world"],
    [{ lightLaw: "Close-up faces lit hard from one side" }, "S4:contract.light"],
    [{ world: "Real places at night in the humid tropics" }, "S5:contract.world"],
    [{ grade: "Deep shadows, every surface wet and glistening" }, "S7:contract.filmLook"],
    [{ world: "Real places, a man in a dark denim jacket passing through" }, "S11:contract.world"],
    [{ lightLaw: "One sharp subject against soft bokeh" }, "S12:contract.light"],
  ];
  for (const [fields, expected] of cases) {
    const result = derivation.deriveStoryboardStyleContract({ style: style(fields), places: DERIVATION_PLACES, casting: CASTING });
    assert.ok(result.refusals.map((finding) => `${finding.code}:${finding.scope.id}`).includes(expected), `${expected}: ${JSON.stringify(result.refusals.map((f) => f.code))}`);
  }
  /* W2's "low key" is a report on the contract, returned and not refusing. */
  const lowKey = derivation.deriveStoryboardStyleContract({ style: style({ lightLaw: "Low key, deep shadow" }), places: DERIVATION_PLACES, casting: CASTING });
  assert.deepEqual(lowKey.refusals, []);
  assert.ok(lowKey.findings.some((finding) => finding.code === "W2"));
});

test("a grade is not a hue, an inflection is its hue, and a design with nothing to check against refuses (review 2026-09-24)", () => {
  const groups = [{ id: "a", names: ["gold", "violet"] }, { id: "b", names: ["warm gold"] }];
  for (const grade of ["Desaturated shadows, fine grain", "Soft pastel highlights, fine grain", "Golden highlights, fine grain"]) {
    const result = derivation.deriveStoryboardStyleContract({ style: style({ grade, paletteGroups: groups }), places: DERIVATION_PLACES, casting: CASTING });
    assert.deepEqual(result.refusals.filter((finding) => finding.code === "S6"), [], grade);
  }
  const vacuous = derivation.deriveStoryboardStyleContract({ style: style({ grade: "Dual tone purple and cyan", paletteGroups: [] }), places: [], casting: CASTING });
  assert.deepEqual(vacuous.refusals.map((finding) => `${finding.code}:${finding.observed}`), ["S6:no palette groups, no places"]);
});

/* ------------------------------------------------------------ §5.7 and §7.4 */

test("a planned hold is used exactly as stored; every other hold still rounds to a quarter second", () => {
  const exact = 4 * BAR_SECONDS;
  assert.equal(boardTypes.storyboardPanelHoldSeconds({ holdSeconds: exact, plan: { timing: "bars" } }), exact);
  assert.equal(boardTypes.storyboardPanelHoldSeconds({ holdSeconds: exact }), 5.5, "a hand panel rounds as it always did");
  assert.equal(boardTypes.storyboardPanelHoldSeconds({ holdSeconds: 40, plan: { timing: "bars" } }), 16.04, "still within the take bounds");
  assert.equal(boardTypes.storyboardPanelHoldSeconds({ plan: { timing: "bars" } }), 2, "no hold: the default");
  const planned = [4, 3, 2.5, 1.96].map((bars) => ({ holdSeconds: bars * BAR_SECONDS, plan: { timing: "bars" } }));
  const total = boardTypes.storyboardBoardDurationSeconds({ panels: planned });
  assert.ok(Math.abs(total - 11.46 * BAR_SECONDS) < 1e-9, "the board's length is the bars' length");
});

function composedPanel() {
  const result = compose.composeDirectorPanel({
    spec: spec({ presence: { kind: "cast", characterId: "char-zero", wardrobe: "upper" }, frame: { kind: "size", size: "medium" }, placement: "left", head: "profile-right", gazeTarget: "the pumps", words: "He waits by the pumps." }),
    design: { places: PLACES, props: PROPS, presence: presence() },
    timing: { sceneNumber: 1, bars: 4, barSeconds: BAR_SECONDS, bridgesBoundary: false },
    artifactId: "a1",
    runSeed: 3,
    mode: "director",
    castNames: ["Zero"],
  });
  assert.equal(result.ok, true);
  return {
    id: "p1",
    order: 0,
    sceneNumber: 1,
    beat: result.panel.beat,
    sketchPrompt: result.panel.sketchPrompt,
    seed: result.panel.seed,
    camera: "static",
    holdSeconds: result.panel.holdSeconds,
    shotSize: result.panel.shotSize,
    subjectPlacement: result.panel.subjectPlacement,
    subjectArrows: [],
    plan: result.panel.plan,
    art: null,
    artRunId: null,
    lastRunId: null,
    renderError: null,
    createdAt: "t",
    updatedAt: "t",
  };
}

test("panel.plan sits outside the sketch CAS token and the approval content: no hash moves", () => {
  const withPlan = composedPanel();
  const { plan, ...withoutPlan } = withPlan;
  assert.ok(plan);
  const project = { id: "proj", width: 1920, height: 1080 };
  const sha = (panel) => panelContract.storyboardPanelSourceSha256(
    panelContract.storyboardPanelSourceSnapshot(project, panel, DECDCC9D_CONTRACT, "drawn", "graphite-spot-colour", "", false, "people"),
  );
  assert.equal(sha(withPlan), sha(withoutPlan));
  const board = (panels) => ({
    id: "proj",
    fps: 24,
    width: 1920,
    height: 1080,
    castPolicy: "cast",
    song: null,
    storyboardBoard: { id: "b", title: "t", version: 1, panels, casting: CASTING, styleContract: DECDCC9D_CONTRACT, createdAt: "t", updatedAt: "t" },
  });
  assert.equal(approval.storyboardBoardContentSha256(board([withPlan])), approval.storyboardBoardContentSha256(board([withoutPlan])));
  /* And the plan is not a key a browser may write. */
  assert.ok(!contracts.STORYBOARD_PANEL_EDIT_FIELDS.includes("plan"));
  assert.equal(Object.hasOwn(contracts.pickStoryboardPanelEdit({ beat: "b", plan }), "plan"), false);
});

test("the store's plan reader accepts what the composer writes and refuses what it does not", () => {
  const { plan } = composedPanel();
  assert.ok(boardTypes.parseStoryboardPanelPlan(plan));
  for (const bad of [
    null,
    { ...plan, timing: "seconds" },
    { ...plan, composedSha256: "abc" },
    { ...plan, presence: { kind: "cast", characterId: "c", wardrobe: "hat" } },
    { ...plan, head: "sideways" },
    { ...plan, slot: -1 },
    { ...plan, props: [""] },
  ]) {
    assert.equal(boardTypes.parseStoryboardPanelPlan(bad), null, JSON.stringify(bad)?.slice(0, 80));
  }
});

/* ------------------------------------------------------------ the lanes (§7.7) */

test("slow motion is a lane the Shot Spec, the section plan and the store's plan reader all take; 'speed' is not", () => {
  /* The capability's own name (`ltx-package-selection`), never the package's. */
  const shot = types.parseShotSpecV1(spec({ lane: "slow-motion" }));
  assert.equal(shot.ok, true, shot.error);
  assert.equal(shot.value.lane, "slow-motion");
  assert.match(types.parseShotSpecV1(spec({ lane: "speed" })).error, /lane must be one of/);

  const reading = { barSeconds: BAR_SECONDS, sections: [{ index: 0, start: 0, bars: 12, label: "Given", suggestedLabel: null }] };
  const cut = types.sectionPlanFromReading(reading, [[4, 4, 4]]);
  assert.equal(cut.ok, true, cut.error);
  const treated = (lane) => types.parseSectionPlanV1({ ...cut.value, sections: [{ ...cut.value.sections[0], lane }] });
  assert.equal(treated("slow-motion").ok, true, treated("slow-motion").error);
  assert.equal(treated("slow-motion").value.sections[0].lane, "slow-motion");
  assert.match(treated("speed").error, /lane must be one of/);

  const { plan } = composedPanel();
  assert.equal(boardTypes.parseStoryboardPanelPlan({ ...plan, lane: "slow-motion" })?.lane, "slow-motion");
  assert.equal(boardTypes.parseStoryboardPanelPlan({ ...plan, lane: "speed" }), null);
});

test("the lanes a plan is offered follow the host: bridge and slow motion where their graphs run, cinemagraph nowhere", async () => {
  const motion = await import("@/lib/projects/planning/director-motion");
  assert.deepEqual(motion.directorLanesOffered("dgx-spark"), ["i2v", "bridge", "slow-motion"]);
  assert.deepEqual(motion.directorLanesOffered("rtx5090"), ["i2v"]);
  assert.deepEqual(motion.directorLanesOffered(null), ["i2v"], "an unknown host is offered the cut only");
  assert.ok(!motion.DIRECTOR_OFFERED_LANES.includes("cinemagraph"), "H17 has not run");
});

test("the store writes a section whose planned panel asks for slow motion", async () => {
  /* `parseStoryboardPanelPlan` is the store's write validator: a lane it does not list refuses the whole section. */
  const store = await import("@/lib/projects/store");
  const result = compose.composeDirectorPanel({
    spec: spec({ presence: { kind: "cast", characterId: "char-zero", wardrobe: "upper" }, frame: { kind: "size", size: "medium" }, placement: "left", head: "profile-right", gazeTarget: "the pumps", words: "He waits by the pumps." }),
    design: { places: PLACES, props: PROPS, presence: presence() },
    timing: { sceneNumber: 1, bars: 4, barSeconds: BAR_SECONDS, bridgesBoundary: false },
    artifactId: "a1",
    runSeed: 3,
    mode: "director",
    castNames: ["Zero"],
  });
  assert.equal(result.ok, true);
  const input = {
    ...result.panel,
    plan: {
      ...result.panel.plan,
      frame: { kind: "size", size: "medium" },
      motion: { subject: "he turns sharply toward the pumps", envStems: [], move: "push-in", destination: "the pumps", layers: [] },
      lane: "slow-motion",
    },
  };
  const project = await store.createProject({ name: "Slow motion section" });
  const board = await store.createStoryboardBoard(project.id, "Board");
  const written = await store.replaceStoryboardSection(project.id, 1, [input], board.updatedAt);
  assert.equal(written.panels.length, 1);
  assert.equal(written.panels[0].plan.lane, "slow-motion");
  assert.equal((await store.getStoryboardBoard(project.id)).panels[0].plan.lane, "slow-motion", "stored, not only returned");
});
