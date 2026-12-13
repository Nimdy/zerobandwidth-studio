import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { IDENTITY, readerOutput } from "./song-reading-fixture.mjs";
import { CAST_IDS, DEFAULT_ANSWERS, installPlannerStub, lookAnswer, styleAnswerForC } from "./director-planner-stub.mjs";

/**
 * WHAT THE DIRECTOR IS NOW ASKED FOR, SO ITS FILMS HAVE SOMETHING GOING ON
 * (the wow lab's verdict, 2026-09-25: the owner found the Director's films
 * "lack luster" and "still boring ... I want WOW, a lot going on").
 *
 * Held here, each against the slip it exists for:
 *   - every pass sees TWO example poles, the quiet vigil and a spectacle for
 *     another made-up song, place and object; both are valid, clean answers;
 *   - a pitch carries set pieces at the song's peaks, every layer and voice as
 *     a visible thing, and an escalation -- asked again once when it does not;
 *   - optional on read: a pitch or style stored before these fields reads;
 *   - a music word in picture words is retaken, with the vocabulary to use;
 *   - the craft rules measured that day (flat rings, light inside, similes,
 *     "spinning wheel") are caught in code;
 *   - a count law ("one source in every frame") is asked again once;
 *   - pieceIsNot is a meaning: an imageryForbidden entry copied from it or
 *     from an example is retaken, unless the artist's own words ban it;
 *   - an allowed action done with the hands is dropped and asked again;
 *   - the style carries a light ARC beside its tonal law;
 *   - a voice may take a form only of the world's own material (unmeasured).
 *
 * Pure checks first, then the look and the style through the real runtime
 * with the planner stubbed (`director-planner-stub.mjs`).
 */
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "director-spectacle-"));
const dataDir = path.join(sandbox, "data");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
await fs.mkdir(dataDir, { recursive: true });

const planner = installPlannerStub(DEFAULT_ANSWERS);

const findings = await import("@/lib/projects/planning/planning-findings");
const look = await import("@/lib/projects/planning/look-types");
const spectacle = await import("@/lib/projects/planning/spectacle-checks");
const types = await import("@/lib/projects/planning/director-types");
const notesTypes = await import("@/lib/projects/planning/song-notes-types");
const exemplar = await import("@/lib/projects/planning/prompts/exemplar");
const common = await import("@/lib/projects/planning/prompts/common");
const leak = await import("@/lib/projects/planning/leak-check");
const compose = await import("@/lib/projects/planning/compose-panel");
const { deriveLanding, settleLanes } = await import("@/lib/projects/planning/stages/shots-shared");
const { buildSongReading } = await import("@/lib/projects/song-reading");
const { planningSongDigest } = await import("@/lib/projects/planning/sources");
const { songNotesMessages } = await import("@/lib/projects/planning/prompts/song-notes");
const { lookMessages } = await import("@/lib/projects/planning/prompts/look");
const { designStyleMessages, styleAsAnswered } = await import("@/lib/projects/planning/prompts/design-style");
const { designPresenceMessages } = await import("@/lib/projects/planning/prompts/design-presence");
const { designPlaceMessages } = await import("@/lib/projects/planning/prompts/design-place");
const { designPropsMessages } = await import("@/lib/projects/planning/prompts/design-props");
const { sectionPlanMessages } = await import("@/lib/projects/planning/prompts/section-plan");
const { shotsMessages, reviseMessages } = await import("@/lib/projects/planning/prompts/shots");
const store = await import("@/lib/projects/store");
const routes = await import("@/lib/projects/planning/planning-route-server");
const artifacts = await import("@/lib/projects/planning/artifact-store");
const jobs = await import("@/lib/projects/planning/job-store");
const runner = await import("@/lib/projects/planning/runner");
const characters = await import("@/lib/projects/character-store");

// Canned planner HTTP does not grant authority to start the host planner.
runner.ensurePlanningRunner({ heartbeatMs: 20, expireMs: 5_000, maxAttempts: 3, plannerResidency: { configured: () => false } });

after(async () => {
  planner.restore();
  runner.abandonPlanningRunnerForTests();
  await fs.rm(sandbox, { recursive: true, force: true });
});

const codes = (list) => list.map((finding) => finding.code);
const field = (text, renderBound = true) => [{ path: "f", text, renderBound }];
const held = (list) => list.filter((finding) => finding.severity !== "report");

/* The fixture song as the look reads it: four sections, energy rank index + 1, the layers as measured; the stub notes' one voice. */
const FIXTURE_SONG = {
  sections: [
    { index: 0, energyRank: 1, layers: [] },
    { index: 1, energyRank: 2, layers: ["drums", "lowHits"] },
    { index: 2, energyRank: 3, layers: ["drums", "lowHits"] },
    { index: 3, energyRank: 4, layers: ["drums", "lowHits", "sub"] },
  ],
};
const FIXTURE_NOTES = { voiceRoles: [{ voice: "lead voice" }] };

/* ------------------------------------------------------------ music words */

test("a music or sound word in words that become a picture is retaken, and the retake says what the music does to matter instead", () => {
  /* What the writer wrote and what the lab rendered (2026-09-25), each a sound in a picture. */
  for (const [text, words] of [
    ["Magenta neon tubes hum a steady electric tone.", ["hum", "tone"]],
    ["The floor vibrates with a low pulse.", ["vibrates", "pulse"]],
    ["Cyan light bars flicker in a steady pulse.", ["pulse"]],
    ["Sound waves pour out of the clay.", ["sound waves"]],
    ["An equalizer of lit towers rises behind her.", ["equalizer"]],
    ["The kick thumps the concrete and the bass drop shakes the room.", ["kick", "bass drop"]],
    ["A waveform of light crosses the wall, EDM colours flashing.", ["waveform", "edm"]],
    ["The steady rhythm of the room.", ["rhythm"]],
    ["A frequency of light, the sub rolling under the floor.", ["frequency", "sub"]],
  ]) {
    const found = findings.lintPlanningProse(field(text)).filter((finding) => finding.code === "MUSICWORD");
    assert.equal(found.length, 1, text);
    assert.equal(found[0].severity, "gate");
    assert.deepEqual(found[0].match.split(", ").sort(), [...words].sort(), text);
    /* Words nobody draws (a mood, a logline) may talk about the music. */
    assert.ok(!codes(findings.lintPlanningProse(field(text, false))).includes("MUSICWORD"), `${text} (not drawn)`);
  }
  /* The same words where they are not the music. */
  for (const text of ["Her feet kick up pale dust from the floor.", "A drop of water hangs from the steel rim.", "A warm skin tone under the lamp."]) {
    assert.ok(!codes(findings.lintPlanningProse(field(text))).includes("MUSICWORD"), text);
  }
  /* The retake names the words and hands the vocabulary: a flat ring of light, a wave of dust, ripples standing up. */
  const lines = findings.planningRetakeLines(findings.lintPlanningProse(field("Magenta neon tubes hum a steady electric tone.")), false);
  assert.equal(lines.length, 1);
  assert.ok(lines[0].includes(findings.MUSICWORD_RETAKE), lines[0]);
  assert.match(lines[0], /"hum", "tone"/);
});

test("the craft rules measured on 2026-09-25 are caught in the words, and the measured phrasings pass clean", () => {
  const only = (text) => codes(held(findings.lintPlanningProse(field(text))));
  assert.ok(only("Rings of light spread out through the air around the wheel.").includes("RING-AIR"), "a ring in the air: an upright hoop or a bubble");
  assert.ok(only("Bright rings of light spread around her.").includes("RING-AIR"), "a ring around a person: a halo");
  assert.ok(only("The clay split open along glowing cracks.").includes("CRACKS"), "glowing cracks: lightning");
  assert.ok(only("Cracks of light run across the vase.").includes("CRACKS"));
  assert.ok(only("Sparks rise like stars above the vase.").includes("SIMILE"), "the comparison is drawn");
  assert.ok(only("The vase glows as if on fire.").includes("SIMILE"));
  assert.ok(only("A lump of clay on a spinning wheel.").includes("NAME-CLASH"), "a spinning wheel is a yarn wheel");
  assert.ok(only("Her face lit from below by a soft glow.").includes("PHONE"), "lit from below: a phone screen");
  /* The Breakthrough landing the lab rendered and opened (c3b9ad2e): every sentence of it clean. */
  const landing = "A blinding white light now burns inside the lump of terracotta clay and shines out through deep splits across its surface. "
    + "The clay has burst open into a crown of terracotta shards flying outward around a straight column of white light that rises from the "
    + "round steel wheel head of a potter's wheel to the ceiling. Sparks stream between the shards, and flat rings of magenta light spread across "
    + "the concrete floor from the base of the wheel. The shelves, the neon tube, the window and the city stay exactly as they are.";
  assert.deepEqual(only(landing), []);
  /* A comparison in a logline is prose, not a picture. */
  assert.ok(!codes(findings.lintPlanningProse(field("Current grows like sap through an orchard.", false))).includes("SIMILE"));
});

test("every line of the spectacle vocabulary the prompts hand out is itself clean: copied into a picture, it is never retaken", () => {
  assert.ok(common.SPECTACLE_VOCABULARY.length >= 10);
  for (const line of common.SPECTACLE_VOCABULARY) {
    const water = /only where the place is water/.test(line);
    const phrase = line.slice(line.indexOf(":") + 1).trim();
    const found = held(findings.lintPlanningProse(field(phrase), { surfaceWordsAllowed: water }));
    assert.deepEqual(found.map((finding) => `${finding.code} ${finding.match ?? ""}`), [], phrase);
  }
  assert.ok(common.spectacleBlock().includes(common.SPECTACLE_VOCABULARY[0]), "the block carries the vocabulary");
});

/* ------------------------------------------------------------- count laws */

test("a law that caps a count in every frame is asked again once, unless the artist wrote one", () => {
  for (const law of [
    "Every frame has exactly one warm source.",
    "Deep shadow with a single dominant tube source in every frame.",
    "One made form under one dominant neon colour.",
    "One light per frame.",
  ]) assert.notEqual(findings.countLawIn(law), null, law);
  for (const law of [
    "The storm is always outside the glass, and everything inside moves against it.",
    "At every peak the foundry's matter changes state: water, fire, glass or light.",
    "Every line in the frame carries current.",
  ]) assert.equal(findings.countLawIn(law), null, law);
  const found = findings.countLawFindings([{ path: "visualLaw", text: "Every frame has exactly one warm source." }]);
  assert.deepEqual(found.map((finding) => [finding.code, finding.severity, finding.retake]), [["COUNT-LAW", "gate", "once"]]);
  assert.deepEqual(findings.countLawFindings([{ path: "visualLaw", text: "Every frame has exactly one warm source." }], ["I want one light in every frame, always."]), [], "the artist's own law stands");
});

/* ------------------------------------------------------------ the pitches */

test("a pitch carries set pieces at the song's peaks, every layer and voice as a thing, and an escalation; each shortfall is asked again once", () => {
  const clean = look.parseLookV1(lookAnswer()).value;
  assert.deepEqual(spectacle.lookSpectacleFindings(clean, { song: FIXTURE_SONG, notes: FIXTURE_NOTES }), [], "the stub's three pitches are whole");
  assert.deepEqual(spectacle.topEnergySections(FIXTURE_SONG), [0, 1]);
  const run = (mutate, extra = {}) => {
    const answer = lookAnswer();
    mutate(answer.pitches[0], answer);
    return spectacle.lookSpectacleFindings(look.parseLookV1(answer).value, { song: FIXTURE_SONG, notes: FIXTURE_NOTES, ...extra });
  };

  const none = run((pitch) => { delete pitch.setPieces; });
  assert.ok(none.some((finding) => finding.code === "SETPIECE-COUNT" && finding.path === "pitches[0].setPieces"));
  assert.ok(none.some((finding) => finding.code === "SETPIECE-PEAK" && finding.match === "0, 1"), "nothing at either peak");
  const tooMany = run((pitch) => { pitch.setPieces = [...pitch.setPieces, ...pitch.setPieces]; });
  assert.ok(tooMany.some((finding) => finding.code === "SETPIECE-COUNT"), "six is more than five");
  const offPeak = run((pitch) => { pitch.setPieces = pitch.setPieces.map((piece) => ({ ...piece, sectionIndex: piece.sectionIndex === 1 ? 2 : piece.sectionIndex })); });
  assert.deepEqual(offPeak.filter((finding) => finding.code === "SETPIECE-PEAK").map((finding) => finding.match), ["1"], "the second peak hosts nothing");
  const twoSentences = run((pitch) => { pitch.setPieces[0].change = "The shutter opens. Starlight floods the floor."; });
  assert.ok(twoSentences.some((finding) => finding.code === "SETPIECE-CHANGE" && finding.path === "pitches[0].setPieces[0].change"));
  const nowhere = run((pitch) => { pitch.setPieces[2].sectionIndex = 9; });
  assert.ok(nowhere.some((finding) => finding.code === "SETPIECE-SECTION"));
  const missing = run((pitch) => { pitch.layersVisible = pitch.layersVisible.filter((row) => row.layer !== "lowHits" && row.layer !== "lead voice"); });
  assert.deepEqual(missing.filter((finding) => finding.code === "LAYERS-VISIBLE").map((finding) => finding.match), ["lowHits, lead voice"]);
  const timed = run((pitch) => { pitch.layersVisible[0].thing = "a brass disc that spins in time with the drums"; });
  assert.ok(timed.some((finding) => finding.code === "TIMING" && finding.severity === "gate" && finding.match === "in time with"));
  const flat = run((pitch) => { pitch.escalation = null; });
  assert.ok(flat.some((finding) => finding.code === "ESCALATION"));
  const counted = run((pitch) => { pitch.visualLaw = "Every frame has exactly one warm source."; });
  assert.ok(counted.some((finding) => finding.code === "COUNT-LAW" && finding.path === "pitches[0].visualLaw"));
  assert.ok(!run((pitch) => { pitch.visualLaw = "Every frame has exactly one warm source."; }, { artistTexts: ["Every frame has exactly one warm source."] })
    .some((finding) => finding.code === "COUNT-LAW"), "unless the artist wrote it");
  /* Every structural shortfall asks one retake and is then recorded, as the divergence checks do. */
  for (const finding of [...none, ...missing, ...flat, ...counted].filter((entry) => entry.code !== "SETPIECE-OPENING")) assert.equal(finding.retake, "once", finding.code);
});

test("a voice may take a form only of the world's own material: a face of nothing or of skin is retaken, one of the world's matter is said to be unmeasured", () => {
  const voiced = (phrase) => {
    const answer = lookAnswer();
    answer.pitches[2].voice = { ...answer.pitches[2].voice, phrase };
    return spectacle.lookSpectacleFindings(look.parseLookV1(answer).value, { song: FIXTURE_SONG, notes: FIXTURE_NOTES })
      .filter((finding) => finding.path === "pitches[2].voice.phrase");
  };
  assert.deepEqual(voiced("a thread of cyan current running up the pylons"), [], "no body, no question");
  assert.deepEqual(voiced("a calm face with closed eyes, glowing softly").map((finding) => [finding.code, finding.severity]), [["MATERIAL-FORM", "gate"]]);
  assert.deepEqual(voiced("a calm face of warm skin rising from the lattice").map((finding) => [finding.code, finding.severity]), [["MATERIAL-FORM", "gate"]]);
  const steel = voiced("a calm face with closed eyes rising in low relief from the lattice steel, the same grain as the pylons");
  assert.deepEqual(steel.map((finding) => [finding.code, finding.severity, finding.retake]), [["MATERIAL-FORM-UNMEASURED", "report", "never"]]);
  /* The same rule where presence writes it. */
  const materials = spectacle.pitchMaterialStems(look.parseLookV1(lookAnswer()).value.pitches[2]);
  assert.deepEqual(codes(findings.voiceFormFindings([{ path: "nonPerson[0].renderedAs", text: "a tall face with open eyes" }], materials)), ["MATERIAL-FORM"]);
  assert.deepEqual(codes(findings.voiceFormFindings([{ path: "nonPerson[0].renderedAs", text: "a tall shape of glowing cable" }], materials)), [], "a shape with no body is not a form");
});

test("optional on read: a pitch and a style stored before these fields read as they were, and the brain's map of layers reads as the list", () => {
  const old = lookAnswer();
  for (const pitch of old.pitches) {
    delete pitch.setPieces;
    delete pitch.layersVisible;
    delete pitch.escalation;
  }
  const parsed = look.parseLookV1(old);
  assert.equal(parsed.ok, true, parsed.error);
  assert.ok(parsed.value.pitches.every((pitch) => !("setPieces" in pitch) && !("layersVisible" in pitch) && !("escalation" in pitch)), "nothing is invented on read");
  assert.equal(look.parseLookV1(parsed.value).ok, true, "and it reads back");
  assert.equal(look.pitchProofBlocks(parsed.value.pitches[0], 0).design, old.pitches[0].keyFrames[0].words, "the proofs still read the key frames");
  const mapped = lookAnswer();
  mapped.pitches[0].layersVisible = { drums: "starlight across the plates", "lead voice": "a beam across the dome" };
  assert.deepEqual(look.parseLookV1(mapped).value.pitches[0].layersVisible, [
    { layer: "drums", thing: "starlight across the plates" },
    { layer: "lead voice", thing: "a beam across the dome" },
  ]);
  const wrong = lookAnswer();
  wrong.pitches[0].setPieces[0].kind = "explosion";
  assert.match(look.parseLookV1(wrong).error, /setPieces\[0\]\.kind must be one of/, "present and malformed is refused like any field");

  const { lightArc: _arc, ...before } = exemplar.EXEMPLAR_STYLE;
  const style = types.parseDesignStyleV1(before);
  assert.equal(style.ok, true, style.error);
  assert.equal("lightArc" in style.value, false);
  assert.deepEqual(types.parseDesignStyleV1(exemplar.EXEMPLAR_STYLE).value.lightArc, exemplar.EXEMPLAR_STYLE.lightArc);
});

/* ------------------------------------------------------------- the style */

const PITCH_C = () => look.parseLookV1(lookAnswer()).value.pitches[2];
const styleWith = (overrides) => types.parseDesignStyleV1(styleAnswerForC(overrides)).value;
const rulesWith = (rules) => styleWith({ pieceRules: { ...styleAnswerForC().pieceRules, ...rules } });

test("pieceIsNot is a meaning: an imageryForbidden entry copied from it or from an example is retaken, unless the artist's own words ban the picture", () => {
  const material = (artistTexts = []) => ({
    pitch: PITCH_C(),
    notes: { pieceIsNot: ["a cage", "a chain", "a storm", "aggressive"], harmonicTurns: [] },
    exemplarImagery: [...exemplar.EXEMPLAR_STYLE.pieceRules.imageryForbidden, ...exemplar.SPECTACLE_STYLE.pieceRules.imageryForbidden],
    artistTexts,
  });
  /* Love Has a Shape's style lock (2026-09-25): three meanings turned into picture bans, beside a render hazard. */
  const style = rulesWith({ imageryForbidden: ["cages", "chains", "storms", "lettering on the walls"] });
  const found = spectacle.styleSpectacleFindings(style, material()).findings.filter((finding) => finding.code === "IMAGERY-MEANING");
  assert.deepEqual(found.map((finding) => finding.path), ["pieceRules.imageryForbidden[0]", "pieceRules.imageryForbidden[1]", "pieceRules.imageryForbidden[2]"]);
  assert.ok(found.every((finding) => finding.severity === "gate"));
  /* An example's own ban, copied. */
  const copied = rulesWith({ imageryForbidden: [...exemplar.EXEMPLAR_STYLE.pieceRules.imageryForbidden] });
  assert.deepEqual(codes(spectacle.styleSpectacleFindings(copied, material()).findings.filter((finding) => finding.code === "IMAGERY-MEANING")), ["IMAGERY-MEANING"]);
  /* The artist's explicit picture ban stands; a lyric's negation in their words does not make one. */
  const banned = spectacle.styleSpectacleFindings(style, material(["Never show a cage anywhere in the frame."])).findings.filter((finding) => finding.code === "IMAGERY-MEANING");
  assert.deepEqual(banned.map((finding) => finding.match), ["chains", "storms"]);
  const lyric = spectacle.styleSpectacleFindings(style, material(["Love has a shape, not a cage, not a chain."])).findings.filter((finding) => finding.code === "IMAGERY-MEANING");
  assert.equal(lyric.length, 3, "'not a cage' in a songbook is a meaning, not a ban");
  assert.equal(spectacle.artistBansPicture("cages", ["Keep every cage out of the frame."]), true);
});

test("an allowed action done with the hands is dropped and asked again, as is one too small to show; whole-body actions stay", () => {
  const material = { pitch: PITCH_C(), notes: { pieceIsNot: [], harmonicTurns: [] }, exemplarImagery: [], artistTexts: [] };
  /* Love Has a Shape's proposal: every one a hand on the work, all refused later by HANDS in every shot. */
  const style = rulesWith({ actionsAllowed: ["wedges clay", "centres the wheel", "opens the walls", "shifts her weight", "lifts her face into a band of light", "turns sharply toward the window"] });
  const result = spectacle.styleSpectacleFindings(style, material);
  assert.deepEqual(result.findings.filter((finding) => finding.code === "HANDS-ACTION").map((finding) => finding.path), [
    "pieceRules.actionsAllowed[0]", "pieceRules.actionsAllowed[1]", "pieceRules.actionsAllowed[2]",
  ]);
  assert.deepEqual(result.findings.filter((finding) => finding.code === "MICRO-ACTION").map((finding) => finding.match), ["shifts her weight"]);
  assert.deepEqual(result.style.pieceRules.actionsAllowed, ["shifts her weight", "lifts her face into a band of light", "turns sharply toward the window"], "the hand actions never reach the shot writer");
});

test("the style carries a light ARC beside its tonal law: missing, silent on a set piece, silent at the turn, or counting, it is asked again once", () => {
  const pitch = PITCH_C();
  const material = (harmonicTurns = []) => ({ pitch, notes: { pieceIsNot: [], harmonicTurns }, exemplarImagery: [], artistTexts: [] });
  const arcFindings = (style, turns) => spectacle.styleSpectacleFindings(style, material(turns)).findings.filter((finding) => ["LIGHT-ARC", "COUNT-LAW"].includes(finding.code));
  assert.deepEqual(arcFindings(styleWith({})), [], "the stub's arc answers every set piece");
  const { lightArc: _arc, ...noArc } = styleAnswerForC();
  assert.deepEqual(arcFindings(types.parseDesignStyleV1(noArc).value).map((finding) => [finding.code, finding.path, finding.retake]), [["LIGHT-ARC", "lightArc", "once"]]);
  const silent = styleWith({ lightArc: { ...styleAnswerForC().lightArc, setPieces: styleAnswerForC().lightArc.setPieces.slice(1) } });
  assert.deepEqual(arcFindings(silent).map((finding) => finding.match), [pitch.setPieces[0].name]);
  assert.deepEqual(arcFindings(styleWith({}), [{ where: "the last chorus", turn: "lifts a tone" }]).map((finding) => finding.path), ["lightArc.turn"]);
  const counting = styleWith({ lightArc: { ...styleAnswerForC().lightArc, start: "one cold source in every frame" } });
  assert.deepEqual(arcFindings(counting).map((finding) => [finding.code, finding.path]), [["COUNT-LAW", "lightArc.start"]]);
});

/* ----------------------------------------------------------- the poles */

/* Each pole's own made-up song, as the look would read it. */
const VIGIL_SONG = {
  sections: [
    { index: 0, energyRank: 4, layers: [] },
    { index: 1, energyRank: 2, layers: ["drums"] },
    { index: 2, energyRank: 1, layers: ["drums", "sub"] },
    { index: 3, energyRank: 3, layers: [] },
  ],
};
const SPECTACLE_SONG = {
  sections: [
    { index: 0, energyRank: 6, layers: [] },
    { index: 1, energyRank: 3, layers: ["drums", "sub"] },
    { index: 2, energyRank: 1, layers: ["drums", "lowHits", "sub"] },
    { index: 3, energyRank: 4, layers: ["sub"] },
    { index: 4, energyRank: 2, layers: ["drums", "lowHits", "sub"] },
    { index: 5, energyRank: 5, layers: ["lowHits"] },
  ],
};

test("two example poles: the spectacle is a valid, clean answer to every pass, holds itself to the new asks, and is nothing of a real board", () => {
  const poles = [
    { name: "vigil", notes: exemplar.EXEMPLAR_SONG_NOTES, pitch: exemplar.EXEMPLAR_PITCH, style: exemplar.EXEMPLAR_STYLE, presence: exemplar.EXEMPLAR_PRESENCE, place: exemplar.EXEMPLAR_PLACE, props: exemplar.EXEMPLAR_PROPS, plan: exemplar.EXEMPLAR_SECTION_PLAN, shots: exemplar.EXEMPLAR_SHOTS, song: VIGIL_SONG, other: exemplar.SPECTACLE_STYLE, lanes: ["bridge", "i2v", "slow-motion"] },
    { name: "spectacle", notes: exemplar.SPECTACLE_SONG_NOTES, pitch: exemplar.SPECTACLE_PITCH, style: exemplar.SPECTACLE_STYLE, presence: exemplar.SPECTACLE_PRESENCE, place: exemplar.SPECTACLE_PLACE, props: exemplar.SPECTACLE_PROPS, plan: exemplar.SPECTACLE_SECTION_PLAN, shots: exemplar.SPECTACLE_SHOTS, song: SPECTACLE_SONG, other: exemplar.EXEMPLAR_STYLE, lanes: ["bridge", "i2v", "slow-motion"] },
  ];
  for (const pole of poles) {
    assert.equal(notesTypes.parseSongNotesV1(pole.notes).ok, true, pole.name);
    const three = look.parseLookV1({ pitches: ["A", "B", "C"].map((letter) => ({ ...pole.pitch, letter })), chosen: null });
    assert.equal(three.ok, true, three.error);
    const pitch = three.value.pitches[0];
    const style = types.parseDesignStyleV1(pole.style);
    assert.equal(style.ok, true, style.error);
    const presence = types.parsePresenceV1(pole.presence);
    assert.equal(presence.ok, true, presence.error);
    const place = types.parsePlaceV1(pole.place);
    assert.equal(place.ok, true, place.error);
    assert.equal(types.parseDesignPropsV1(pole.props).ok, true, pole.name);
    pole.plan.sections.forEach((section, index) => assert.equal(section.sectionIndex, index));

    /* It holds itself to what it teaches. */
    const words = (text) => text.split(/\s+/).length;
    assert.ok(words(pitch.idea) >= 90 && words(pitch.idea) <= 130, `${pole.name}'s idea is ${words(pitch.idea)} words`);
    assert.deepEqual(spectacle.lookSpectacleFindings({ version: 1, pitches: [pitch], chosen: null }, { song: pole.song, notes: pole.notes }).filter((finding) => finding.severity !== "report"), [], pole.name);
    const own = spectacle.styleSpectacleFindings(style.value, { pitch, notes: pole.notes, exemplarImagery: [...pole.other.pieceRules.imageryForbidden], artistTexts: [] });
    assert.deepEqual(own.findings, [], `${pole.name}'s style`);
    assert.deepEqual(own.style.pieceRules.actionsAllowed, [...pole.style.pieceRules.actionsAllowed], "every allowed action is the whole body's");
    const render = [
      ...look.lookProseFields({ version: 1, pitches: [pitch], chosen: null }).filter((entry) => entry.renderBound),
      { path: "style.world", text: style.value.world, renderBound: true },
      { path: "style.lightLaw", text: style.value.lightLaw, renderBound: true },
      ...style.value.paletteGroups.map((group) => ({ path: group.id, text: group.finishSentence, renderBound: true })),
      { path: "lightArc.start", text: style.value.lightArc.start, renderBound: true },
      ...style.value.lightArc.setPieces.map((row) => ({ path: row.name, text: row.adds, renderBound: true })),
      ...presence.value.nonPerson.flatMap((being) => [being.renderedAs, ...being.phrases]).map((text, index) => ({ path: `voice${index}`, text, renderBound: true })),
      ...pole.props.props.map((prop) => ({ path: prop.id, text: prop.phrase, renderBound: true })),
      ...pole.shots.shots.filter((shot) => !("landingOf" in shot)).flatMap((shot) => [
        shot.words, ...(shot.motion.subject ? [shot.motion.subject] : []), ...shot.motion.envStems,
        ...(shot.event ? [shot.event.change, ...shot.event.keeps, shot.event.motion, shot.event.after] : []),
      ]).map((text, index) => ({ path: `shot${index}`, text, renderBound: true })),
    ];
    assert.deepEqual(held(findings.lintPlanningProse(render)).map((finding) => `${finding.code} ${finding.match ?? ""} in ${finding.path}`), [], `${pole.name}'s picture words are clean`);
    const wet = place.value.surfaces.some((surface) => surface !== "dry");
    assert.deepEqual(held(findings.lintPlanningProse([{ path: "p", text: place.value.paragraph, renderBound: true }], { noPeople: true, noFraming: true, boardWords: false, surfaceWordsAllowed: wet })), []);

    /* Its shots parse, compose on its own place, and keep their lanes under the lane rule: the set piece's landing is written by code. */
    assert.deepEqual(pole.shots.shots[1], { slot: 1, landingOf: 0 }, `${pole.name}'s landing is the placeholder`);
    const written = pole.shots.shots.filter((raw) => !("landingOf" in raw)).map((raw) => {
      const spec = types.parseShotSpecV1(raw);
      assert.equal(spec.ok, true, spec.error);
      return spec.value;
    });
    const specs = [written[0], deriveLanding(written[0], 1, place.value, "the set piece", []), ...written.slice(1)];
    for (const spec of specs) {
      const result = compose.composeDirectorPanel({
        spec,
        design: { places: [place.value], props: [], presence: presence.value },
        timing: { sectionIndex: spec.sectionIndex, slot: spec.slot, bars: 2, barSeconds: 2, startSeconds: 0, sceneNumber: 1, holdSeconds: 4 },
        artifactId: "exemplar",
        runSeed: 1,
        mode: "director",
        castNames: [],
      });
      assert.equal(result.ok, true, JSON.stringify(result.ok ? null : result.errors));
    }
    const settled = settleLanes(specs, { section: { layers: ["drums"], lane: "bridge", slots: specs.map(() => ({ bars: 2 })) }, names: [], lanesOffered: ["i2v", "bridge", "slow-motion"] });
    assert.deepEqual(settled.findings, [], JSON.stringify(settled.findings));
    assert.deepEqual(settled.shots.map((shot) => shot.lane), pole.lanes, `${pole.name}'s lanes are kept`);
  }
  /* An event in every section of the spectacle's plan, headline at its peaks; its treatments slow or cut, never bridge (its set pieces do). */
  assert.deepEqual([...new Set(exemplar.SPECTACLE_SECTION_PLAN.sections.map((section) => section.lane))].sort(), ["i2v", "slow-motion"]);
  assert.deepEqual(exemplar.SPECTACLE_SECTION_PLAN.sections.map((section) => section.setPiece.scale), ["small", "small", "headline", "small", "headline", "small"]);
  /* Not the Worlds' template: no rings, nothing colossal, no small figure seen from behind in its set pieces or its shots. */
  const spectacleEvents = JSON.stringify([exemplar.SPECTACLE_PITCH.setPieces, exemplar.SPECTACLE_SECTION_PLAN, exemplar.SPECTACLE_SHOTS]);
  assert.doesNotMatch(spectacleEvents, /\b(?:rings?|colossal|from behind)\b/i);
  assert.ok(exemplar.SPECTACLE_PITCH.setPieces.some((piece) => piece.kind === "ignite" || piece.kind === "transform"));
  /* Nothing of the owner's boards: no clay, no wheel, no city, no neon (so copying it copies no other piece). */
  const spectacleTexts = JSON.stringify([
    exemplar.SPECTACLE_SONG_NOTES, exemplar.SPECTACLE_PITCH, exemplar.SPECTACLE_STYLE, exemplar.SPECTACLE_PRESENCE,
    exemplar.SPECTACLE_PLACE, exemplar.SPECTACLE_PROPS, exemplar.SPECTACLE_SECTION_PLAN, exemplar.SPECTACLE_SHOTS,
  ]);
  assert.doesNotMatch(spectacleTexts, /\b(clay|potter'?s?|wheel|terracotta|vase|city|neon|magenta|Love Has a Shape|Zero|Bandwidth)\b/i);
  /* Both poles are leak sources: an answer repeating the spectacle's words is caught as the vigil's always were. */
  const index = leak.leakIndex([{ label: "the examples", kind: "exemplar", texts: exemplar.exemplarTexts() }]);
  const copied = leak.leakFindings([{ path: "f", text: exemplar.SPECTACLE_PITCH.setPieces[1].change }], index);
  assert.deepEqual(codes(copied), ["LEAK-EXEMPLAR"]);
});

/* --------------------------------------------------- every pass, both poles */

function songDigest() {
  const built = buildSongReading(readerOutput(), IDENTITY, "2026-09-24T01:00:00.000Z");
  assert.equal(built.ok, true);
  return planningSongDigest({ song: { ref: IDENTITY.ref, name: "Test Song", durationSeconds: 64.25, source: "upload", attachedAt: IDENTITY.attachedAt, reading: built.reading } });
}

test("every pass is shown both poles, each as that pass's own example, and the look and presence passes the spectacle vocabulary", () => {
  const song = songDigest();
  const notes = notesTypes.parseSongNotesV1(exemplar.EXEMPLAR_SONG_NOTES).value;
  const words = { treatment: "A slow song about keeping watch.", brief: "" };
  const pitch = PITCH_C();
  const style = styleWith({});
  const presence = types.parsePresenceV1({ embodiment: "light-being", people: [], nonPerson: [] }).value;
  const place = types.parsePlaceV1({ ...exemplar.EXEMPLAR_PLACE, id: pitch.places[0].id, name: pitch.places[0].name }).value;
  const props = types.parseDesignPropsV1(exemplar.EXEMPLAR_PROPS).value.props;
  const lanesOffered = ["i2v", "bridge", "slow-motion"];
  const section = {
    sectionIndex: 0, sceneNumber: 1, name: "Intro", startSeconds: 0, bars: 8, barSeconds: 2, slots: [{ bars: 4 }, { bars: 4 }],
    placeIds: [place.id], facetIds: [], energyRole: "sparse", lane: "i2v", layers: [], intent: "The plain waits.", propStates: [],
  };
  const plan = { version: 1, sections: [section] };
  const shotsMaterial = { plan, section, places: [place], style, presence, props, notes, lanesOffered };
  const spec = types.parseShotSpecV1(exemplar.EXEMPLAR_SHOTS.shots[0]).value;
  const user = (messages) => messages.find((message) => message.role === "user").content;
  const both = (quiet, loud) => [JSON.stringify(quiet, null, 2), JSON.stringify(loud, null, 2)];
  const withLanes = (example) => exemplar.exemplarWithLanes(example, lanesOffered);
  const passes = [
    ["song-notes", songNotesMessages({ song, words, sectionIndexes: [0, 1, 2, 3], tagSectionIndexes: [0, 1], treatmentText: words.treatment, page: 1, pages: 1 }, null), both(exemplar.EXEMPLAR_SONG_NOTES, exemplar.SPECTACLE_SONG_NOTES)],
    ["look", lookMessages({ song, notes, words, cast: { characters: [] }, styles: { styles: [] }, colourNames: ["cyan"] }, null), both(exemplar.EXEMPLAR_PITCH, exemplar.SPECTACLE_PITCH)],
    /* The style's examples as the brain answers them: the finish and the format words are code's. */
    ["design-style", designStyleMessages({ pitch, notes, words, sketchEngines: ["quick"] }, null), both(styleAsAnswered(exemplar.EXEMPLAR_STYLE), styleAsAnswered(exemplar.SPECTACLE_STYLE))],
    ["design-presence", designPresenceMessages({ pitch, notes, castMembers: [] }, null), both(exemplar.EXEMPLAR_PRESENCE, exemplar.SPECTACLE_PRESENCE)],
    ["design-place", designPlaceMessages({ pitch, place: pitch.places[0], style, notes }, null), both(exemplar.EXEMPLAR_PLACE, exemplar.SPECTACLE_PLACE)],
    ["design-props", designPropsMessages({ pitch, style, places: [place], presence }, null), both(exemplar.EXEMPLAR_PROPS, exemplar.SPECTACLE_PROPS)],
    ["section-plan", sectionPlanMessages({ song, notes, pitch, style, presence, places: [place], props, lanesOffered }, null), both(withLanes(exemplar.EXEMPLAR_SECTION_PLAN), withLanes(exemplar.SPECTACLE_SECTION_PLAN))],
    ["shots", shotsMessages(shotsMaterial, null, null), both(withLanes(exemplar.EXEMPLAR_SHOTS), withLanes(exemplar.SPECTACLE_SHOTS))],
    ["revise-panel", reviseMessages({ ...shotsMaterial, spec, finding: { code: "X", message: "m" } }, null), both(withLanes(exemplar.EXEMPLAR_REVISION), withLanes(exemplar.SPECTACLE_REVISION))],
  ];
  for (const [stage, messages, examples] of passes) {
    const text = user(messages);
    for (const example of examples) assert.ok(text.includes(example), `${stage} carries both poles`);
    assert.ok(text.includes(exemplar.EXEMPLAR_POLE_SONGS.quiet) && text.includes(exemplar.EXEMPLAR_POLE_SONGS.spectacle), `${stage} says which made-up song each pole is`);
  }
  for (const [stage, messages] of passes.filter(([name]) => name === "look" || name === "design-presence")) {
    assert.ok(user(messages).includes(common.spectacleBlock()), `${stage} carries the spectacle vocabulary`);
  }
  assert.doesNotMatch(user(passes[2][1]), /finishSentence|formatTags/, "the style pass is never shown or asked for a finish");
  /* The pitch the style is written from carries its set pieces, so the arc can answer each. */
  assert.ok(user(passes[2][1]).includes(JSON.stringify(pitch.setPieces, null, 2).split("\n").map((line) => `  ${line}`).join("\n").trim()));
});

/* ---------------------------------------------------- through the runtime */

async function waitFor(predicate, label, timeoutMs = 10_000) {
  const start = Date.now();
  for (;;) {
    const value = await predicate();
    if (value) return value;
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function runStage(projectId, stage) {
  const queued = await routes.queuePlanningRun(projectId, stage, { key: "" });
  const job = await waitFor(() => {
    const row = jobs.getPlanningJob(queued.body.planningJobId);
    return row && !["queued", "running"].includes(row.status) ? row : null;
  }, stage);
  assert.equal(job.status, "done", job.error ?? "");
  return artifacts.getPlanningArtifact(job.artifactId);
}

/* The library the stub's pitches cast from: a woman and a small being of light. */
async function castLibrary() {
  if (castLibrary.done) return;
  const human = await characters.createCharacter({ name: "Wren", description: "" });
  await characters.updateCharacter(human.id, { castForm: { embodiment: "human", form: "a woman", pronoun: "she" } });
  const wisp = await characters.createCharacter({ name: "Wren Wisp", description: "" });
  await characters.updateCharacter(wisp.id, { castForm: { embodiment: "light-being", form: "a small being of light", pronoun: "it" } });
  CAST_IDS.human = human.id;
  CAST_IDS.wisp = wisp.id;
  castLibrary.done = true;
}

async function projectWithNotes(treatment) {
  await castLibrary();
  const project = await store.createProject({ name: `Spectacle ${randomUUID().slice(0, 8)}` });
  const built = buildSongReading(readerOutput(), IDENTITY, "2026-09-24T01:00:00.000Z");
  await store.setProjectSong(project.id, { ref: IDENTITY.ref, name: "Test Song", durationSeconds: 64.25, source: "upload", attachedAt: IDENTITY.attachedAt, reading: built.reading });
  await store.updateProject(project.id, { treatment });
  await routes.acceptPlanningStageArtifact(project.id, "song-notes", { artifactId: (await runStage(project.id, "song-notes")).id });
  return project;
}

test("through the runtime: a look without set pieces is asked again once, naming the peaks; a style that bans a meaning and allows hand work is asked again and never stores the hand work", async () => {
  const project = await projectWithNotes("A slow song about keeping watch until the signal comes.");
  const flat = lookAnswer();
  for (const pitch of flat.pitches) delete pitch.setPieces;
  planner.queue("look", flat);
  const before = planner.completionsFor("look").length;
  const lookArtifact = await runStage(project.id, "look");
  const calls = planner.completionsFor("look").slice(before);
  assert.equal(calls.length, 2, "asked again once");
  const retake = calls[1].body.messages[1].content;
  assert.match(retake, /pitches\[0\]\.setPieces: Pitch A has 0 set pieces/);
  assert.match(retake, /no set piece in sections 0, 1/);
  assert.equal(look.parseLookV1(lookArtifact.content).value.pitches[0].setPieces.length, 3, "the whole answer is kept");
  assert.deepEqual(lookArtifact.findings, [], "and nothing is left to say");
  await routes.acceptPlanningStageArtifact(project.id, "look", { artifactId: lookArtifact.id, choice: "C" });

  /* The stub notes say the piece must never mean "a sad film"; a style that bans it as a picture and offers hand work is asked again. */
  const slipped = styleAnswerForC({ pieceRules: { ...styleAnswerForC().pieceRules, imageryForbidden: ["a sad film", "lightning"], actionsAllowed: ["drifts", "kneads the cable"] } });
  planner.queue("design-style", slipped, slipped, slipped);
  const beforeStyle = planner.completionsFor("design-style").length;
  const styleArtifact = await runStage(project.id, "design-style");
  assert.equal(planner.completionsFor("design-style").length - beforeStyle, 3, "a gate asks up to two retakes");
  assert.match(planner.completionsFor("design-style").at(-1).body.messages[1].content, /pieceRules\.imageryForbidden\[0\]: imageryForbidden bans "a sad film"/);
  assert.deepEqual(styleArtifact.content.pieceRules.actionsAllowed, ["drifts"], "the hand work never reaches the shot writer");
  assert.deepEqual(codes(styleArtifact.findings).filter((code) => code === "IMAGERY-MEANING" || code === "HANDS-ACTION").sort(), ["HANDS-ACTION", "IMAGERY-MEANING"], "and what is left is said");
});
