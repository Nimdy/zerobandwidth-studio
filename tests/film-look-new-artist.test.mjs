/**
 * THE LOOK STEP FOR A NEW ARTIST (owner's new film, 2026-12-04: "all three looks color schemes looked so much alike it didnt
 * feel different and I have been going back and forth with the AI director not getting anywhere").
 *   1. Three looks may have one colour in common; more is asked again, once, and never stops a choice.
 *   2. A saved style's own words are never a block: the planner may not change them, so no Fix could pass.
 *   3. A style Fix that came back the same is not offered again; keeping it is one press.
 *   4. Approving the board later does not ask about the style again.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { filmLookFixture, filmPitchFixture, filmStyleFixture } from "./film-design-fixture.mjs";

const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "film-look-new-artist-"));
process.env.ZB_TEST_PROJECT_DATA_DIR = sandbox; process.env.ZB_TEST_INGREDIENTS_DATA_DIR = sandbox;
process.env.COCKPIT_DB_PATH = path.join(sandbox, "cockpit.db");
after(() => fs.rm(sandbox, { recursive: true, force: true }));
const { filmLookAlikeFindings } = await import("@/lib/projects/planning/film-look");
const { filmStyleStage } = await import("@/lib/projects/planning/stages/film-design");
const { filmStyleRefusalsStanding } = await import("@/lib/projects/planning/film-style-acknowledged");
const { planningFindingAsksRetake } = await import("@/lib/projects/planning/planning-findings");
const { planningOpenBlocks } = await import("@/lib/projects/planning/planning-card-model");
const { filmFindingPlainWords } = await import("@/lib/director/film-next-step");

const look = (...palettes) => ({ ...filmLookFixture(), pitches: palettes.map((names, at) => ({ ...filmPitchFixture("ABC"[at]), palette: names.map((name) => ({ name, hex: "#000000", role: "r", group: "warm" })) })) });
const OWNERS = [["green", "amber", "white", "gold"], ["moss", "amber", "white", "gold"], ["sea green", "amber", "white", "gold"]];

test("the owner's three looks are asked again once for their colours, and can still be chosen", () => {
  const [finding, ...rest] = filmLookAlikeFindings(look(...OWNERS), undefined);
  assert.deepEqual(rest, []);
  assert.equal(finding.match, "amber, gold, white");
  assert.equal(planningFindingAsksRetake(finding, false), true);
  assert.equal(planningFindingAsksRetake(finding, true), false, "once");
  assert.deepEqual(planningOpenBlocks([finding], 0), { cast: 0, other: 0 }, "it never stops a choice");
});

test("one colour in common is fine, and a library place's own measured colours are not counted", () => {
  assert.deepEqual(filmLookAlikeFindings(look(["green", "amber", "white"], ["moss", "teal", "white"], ["plum", "grey", "white"]), undefined), []);
  const staged = look(...OWNERS);
  staged.pitches = staged.pitches.map((pitch) => ({ ...pitch, places: [{ ...pitch.places[0], locationId: "jetty" }] }));
  const library = { characters: [], places: [{ locationId: "jetty", name: "Jetty", measuredPalette: ["amber", "gold"].map((name) => ({ name, share: 0.5 })) }] };
  assert.deepEqual(filmLookAlikeFindings(staged, library), [], "only white is the looks' own in common");
});

const PHRASE = "Stop Motion, Felt And Clay, armature seams, macro depth of field, practical miniature light";
const checked = (pitch, style) => {
  const whole = { ...filmPitchFixture("C"), ...pitch };
  whole.places = whole.places.map((place) => ({ id: "hall", ...place }));
  return filmStyleStage.check({ ...filmStyleFixture(), ...style }, { pitch: whole, names: [] }).findings.filter((finding) => finding.path === "formatTags");
};

test("a saved style's own words are a note, and the same words from the planner are still a block", () => {
  const medium = { family: "sculpted", phrase: PHRASE };
  const [own, ...more] = checked({ styleId: "style-1", styleName: "Fiberglass Tension", medium }, { formatTags: PHRASE });
  assert.deepEqual(more, []);
  assert.equal(own.severity, "report");
  assert.match(own.message, /^Your saved style Fiberglass Tension says “depth of field”/);
  assert.deepEqual(checked({ styleId: null, medium }, { formatTags: PHRASE }).map((finding) => finding.severity), ["block"], "with no saved style the planner can change them");
});

test("the note settles the board write for the format words only", () => {
  const artifact = { decisionId: null, findings: [{ code: "S12", severity: "report", path: "formatTags" }] };
  const at = (id) => ({ code: "S12", message: "m", scope: { kind: "contract", id } });
  assert.deepEqual(filmStyleRefusalsStanding([at("contract.tags"), at("contract.styleTags")], artifact).map((row) => row.scope.id), ["contract.styleTags"]);
});

test("the style's checks read in plain words on the card", () => {
  const words = filmFindingPlainWords("The style's formatTags presupposes a subject or asks for depth (depth of field). It is composed into every panel, including the 2 with nobody in them, where it invents a subject to be sharp against. Depth and rim light belong to the shots that have someone in them.");
  assert.match(words, /^The style's medium says “depth of field”\. Those words go into every picture/);
  assert.doesNotMatch(words, /formatTags|presupposes|panel/);
});

test("board approval only reports a style's format words, so what was decided at the style step is not asked again there", async () => {
  const { derivedStoryboardStyleContract } = await import("@/lib/projects/planning/contract-derivation");
  const { storyboardBoardFindingsNow } = await import("@/lib/projects/board-lint-context-server");
  const styleContract = derivedStoryboardStyleContract({ ...filmStyleFixture(), formatTags: PHRASE });
  const findings = storyboardBoardFindingsNow({ id: "film-style-board", fps: 24, song: null, shots: [], storyboardBoard: { panels: [], casting: [], styleContract } });
  assert.deepEqual(findings.filter((finding) => finding.scope.id === "contract.tags").map((finding) => [finding.code, finding.severity]), [["S12", "report"]]);
});

/* Owner, 2026-12-04, of a felt-and-clay look offered to a film with a photographed woman in it: "this shouldnt have been a option". */
test("a film with a human character is only offered looks that can show her, unless the artist asked for another medium", async () => {
  const { filmLookMediumFamilies, filmLookStyleOffers, filmLookAskedMedia, filmLookGenerationSchema, filmLookOwnCastFindings } = await import("@/lib/projects/planning/film-look");
  const { filmLookMessages } = await import("@/lib/projects/planning/prompts/film-look");
  const person = (id, embodiment) => ({ id, name: id, castForm: { embodiment, form: "a woman", pronoun: "she" } });
  const style = (id, name, tags) => ({ id, name, tags, styleTags: [] });
  const material = (characters, own, askedMedia = []) => ({ cast: { characters }, library: { places: [], characters: own.map((characterId) => ({ characterId, name: characterId, source: "adopted" })) }, askedMedia,
    styles: { styles: [style("s1", "Fiberglass Tension", [PHRASE]), style("s2", "Night Film", ["35mm photograph"])] }, colourNames: ["amber"], notes: { notes: { scenes: [{ id: "scene-one" }], source: {} } } });
  const bandwidth = material([person("bandwidth", "human")], ["bandwidth"]);
  assert.deepEqual(filmLookMediumFamilies(bandwidth), ["photographic"]);
  assert.deepEqual(filmLookStyleOffers(bandwidth).map((entry) => entry.name), ["Night Film"], "the saved style that dropped her is not offered");
  const pitch = filmLookGenerationSchema(bandwidth).properties.pitches.items.properties;
  assert.deepEqual(pitch.medium.properties.family.enum, ["photographic"], "the answer cannot name another medium");
  assert.deepEqual(pitch.styleRef.enum, [null, "style-2"]);
  assert.match(filmLookMessages(bandwidth, null)[1].content, /own characters appear as they are in all three choices, so medium\.family is photographic in each/);
  assert.deepEqual(filmLookMediumFamilies(material([person("bandwidth", "human")], ["bandwidth"], ["sculpted"])), ["photographic", "sculpted"]);
  assert.equal(filmLookMediumFamilies(material([person("bandwidth", "human")], [])).length, 5, "a character the film does not use limits nothing");
  assert.deepEqual(filmLookMediumFamilies(material([person("toon", "drawn")], ["toon"])), ["drawn", "painted", "sculpted"]);
  assert.equal(filmLookMediumFamilies(material([person("toon", "drawn"), person("bandwidth", "human")], ["toon", "bandwidth"])).length, 5, "characters no one medium can hold leave it open");

  assert.deepEqual(filmLookAskedMedia(["She felt the cold. The curtains were drawn and the barn was painted red.", null, "they all look the same they are not differnet fix it"]), []);
  assert.deepEqual(filmLookAskedMedia(["make it a stop motion film"]), ["sculpted"]);
  assert.deepEqual(filmLookAskedMedia(["real people, not a cartoon"]), []);

  const cast = (entry) => ({ pitches: [{ letter: "A", medium: { family: "photographic" }, cast: [entry] }] });
  assert.deepEqual(filmLookOwnCastFindings(cast({ needs: "a woman", why: "w" }), bandwidth).map((finding) => [finding.code, finding.severity]), [["FILM-CAST-LEFT-OUT", "gate"]]);
  assert.deepEqual(filmLookOwnCastFindings(cast({ characterId: "bandwidth", form: "a woman", why: "w" }), bandwidth), []);
});

/* Owner's film, 2026-12-04: "Hvervárgata Crag" threw away three finished looks, because a scene named it "hvervárgata-crag". */
test("a place whose name has an accent may be named with it", async () => {
  const { parseFilmLookV1 } = await import("@/lib/projects/planning/film-look-types");
  const named = filmLookFixture();
  named.pitches = named.pitches.map((pitch) => ({ ...pitch, places: pitch.places.map((place) => ({ ...place, name: "Hvervárgata Crag" })),
    story: pitch.story.map((row) => ({ ...row, placeIds: ["hvervárgata-crag"] })), keyFrames: pitch.keyFrames.map((frame) => ({ ...frame, placeId: "Hvervárgata-Crag" })) }));
  const read = parseFilmLookV1(named);
  assert.equal(read.ok, true, read.error);
  assert.deepEqual([read.value.pitches[0].story[0].placeIds, read.value.pitches[0].keyFrames[0].placeId], [["hvervargata-crag"], "hvervargata-crag"]);
  named.pitches[0].story[0].placeIds = ["somewhere-else"];
  assert.equal(parseFilmLookV1(named).ok, false, "a place the look does not have is still refused");
});

/* The same film: the next set was written again because its pictures' words said "Bandwidth". */
test("a new look's picture words say who someone is, never their name; what the artist reads keeps it", async () => {
  const { filmLookNamesAsForms } = await import("@/lib/projects/planning/film-look");
  const cast = { characters: [{ id: "bw", name: "Bandwidth", castForm: { embodiment: "human", form: "a woman", pronoun: "she" } }, { id: "z", name: "Zero", castForm: null }] };
  const named = filmLookFixture();
  named.pitches = named.pitches.map((pitch) => ({ ...pitch, logline: "Bandwidth walks the fjord.", worldSentence: "Cold light. Bandwidth's shadow crosses the stone.", keyFrames: [{ ...pitch.keyFrames[0], words: "Bandwidth waits where the low-bandwidth signal meets Bandwidth." }] }));
  const pitch = filmLookNamesAsForms(named, cast).pitches[0];
  assert.equal(pitch.keyFrames[0].words, "The woman waits where the low-bandwidth signal meets the woman.");
  assert.equal(pitch.worldSentence, "Cold light. The woman's shadow crosses the stone.");
  assert.equal(pitch.logline, "Bandwidth walks the fjord.");
});
