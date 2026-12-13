/**
 * THE SHOTS AT A GLANCE, COUNTED BY THE APP (director architecture gap analysis P3, 2026-11-24).
 *
 * The four plan cells about the live evaluation's test Film's blocks and continuity got 0 of 8 answers right across four
 * models ("misstates the blocks", "four location labels"), and the live 4B on deploy 200 gave the jetty as Shots 30-40
 * and the wheat field as 15-27 beside forty rows that say otherwise. The app now counts those rows once and states them
 * as sentences: the label ranges, where labels and places disagree, repeated actions and the counts by label, place and
 * scene, in v1's lines (blind grades: v1 45 of 76 correct, the review's guarded rewording 36, none 34). These test what
 * the digest says, on the test Film, on the review's cases and on boards with recorded places, and that the pack gives it
 * only the room every other section leaves.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { testFilm, testFilmInput, TEST_FILM_PROBES } = await import("./director-test-film-fixture.mjs");
const { qwenPromptTokens } = await import("./qwen-token-estimate.mjs");
const { buildDirectorContextPack } = await import("@/lib/director/context-pack");
const { DIRECTOR_PACK_HEADINGS: H } = await import("@/lib/director/pack-labels");
const { directorShotDigest, directorShotDigestLead, directorShotDigestShots, directorShotRanges, DIRECTOR_SHOT_DIGEST_MIN_SHOTS } = await import("@/lib/director/shot-digest");
const { filmPlaceKey } = await import("@/lib/director/film-references");

const BUDGET = 4096;
const shots = (labels, scenes = []) => labels.map((label, at) => ({ index: at + 1, label, sceneNumber: scenes[at] ?? null, place: null }));
function section(pack, id) {
  const system = pack.messages[0].content, start = system.indexOf(`## ${H[id].heading}`);
  if (start < 0) return null;
  const body = system.slice(system.indexOf("\n", start) + 1), end = body.indexOf("\n\n## ");
  return end < 0 ? body : body.slice(0, end);
}

test("on the live evaluation's test Film the digest states the blocks, the unrecorded places, the cycle, the crossed words and the scenes", async () => {
  const film = await testFilm();
  const read = directorShotDigestShots(film.project, film.production.state);
  assert.equal(read.length, 40);
  assert.deepEqual(directorShotDigest({ shots: read, places: null }), [
    "Shots 1–14 are labelled Stone Farmhouse (14); 15–27 Golden Wheat Field (13); 28–40 Lake Jetty (13).",
    "The film records no place; these 3 names are only in the labels.",
    "After the place, the same 10 actions repeat in order every 10 Shots (1–10, 11–20, 21–30, 31–40), each 4 times, across the places.",
    "Labels with a word of another place than their own: \"wheat\" (Golden Wheat Field) in Shots 4, 7, 14, 34 and 37; \"lake\" (Lake Jetty) in Shots 10 and 20; \"stone\" (Stone Farmhouse) in Shots 22 and 32.",
    "The 3 scenes are the same blocks as the labels.",
  ]);
  /* Every range the first line states is the rows' own. */
  for (const [range, place] of [["1–14", "Stone Farmhouse"], ["15–27", "Golden Wheat Field"], ["28–40", "Lake Jetty"]]) {
    const [first, last] = range.split("–").map(Number);
    for (const shot of film.project.shots) assert.equal(shot.label.startsWith(`${place}:`), shot.index >= first && shot.index <= last, `Shot ${shot.index}: ${shot.label}`);
  }
});

test("ranges are said as the Shots run, and a group that breaks off is said in its pieces", () => {
  assert.equal(directorShotRanges([1, 2, 3, 5, 9, 10]), "1–3, 5 and 9–10");
  assert.equal(directorShotRanges([7]), "7");
  const read = shots(["Pier: she waits", "Pier: she turns", "Cabin: the door", "Pier: she waits", "Cabin: the stove", "Cabin: the door", "she looks out"]);
  /* Both labelled places are recorded, so there is no place line; no cycle, so each repeat is said. */
  assert.deepEqual(directorShotDigest({ shots: read, places: ["Pier", "Cabin"] }), [
    "Shots 1–2 and 4 are labelled Pier (3); 3 and 5–6 Cabin (3). Shot 7 has no place before the label.",
    "Given to more than one Shot: \"she waits\" (Shots 1 and 4); \"the door\" (Shots 3 and 6).",
  ]);
});

test("labels are held against the places the film records, and against each Shot's own board place", () => {
  const read = shots(Array.from({ length: 8 }, (_, at) => `${at < 4 ? "Stone Farmhouse" : "Golden Wheat Field"}: Bandwidth step ${at + 1}`));
  const lines = directorShotDigest({ shots: read, places: ["Stone Farmhouse", "Lake Jetty"] });
  assert.ok(lines.includes("No place the film records is called Golden Wheat Field, though the labels name it."), lines.join("\n"));
  assert.ok(lines.includes("No label names Lake Jetty, which the film records."), lines.join("\n"));
  const placed = read.map((shot, at) => ({ ...shot, place: at === 2 ? "Golden Wheat Field" : at < 4 ? "Stone Farmhouse" : "Golden Wheat Field" }));
  const board = directorShotDigest({ shots: placed, places: ["Stone Farmhouse", "Golden Wheat Field"] });
  assert.ok(board.includes("By their board panels, Shots 1–2 and 4 are set at Stone Farmhouse (3); 3 and 5–8 Golden Wheat Field (5)."), board.join("\n"));
  assert.ok(board.includes("Labelled at one place and set at another by the board: Shot 3 (labelled Stone Farmhouse, set at Golden Wheat Field)."), board.join("\n"));
});

test("a Film board's recorded places name each Shot's place, and a label naming another place is said with its word", () => {
  const places = ["Farmhouse Gate", "Wet Stone Path", "Maple Bridge"];
  const labels = ["she opens the gate", "she steps onto the path", "she crosses the maple bridge", "she looks back at the gate", "she walks the wet path", "she stops on the bridge"];
  const placeOf = ["Farmhouse Gate", "Farmhouse Gate", "Wet Stone Path", "Wet Stone Path", "Wet Stone Path", "Maple Bridge"];
  const project = { shots: labels.map((label, at) => ({ id: `s${at + 1}`, index: at + 1, label, sceneNumber: at < 2 ? 1 : 2, storyboardPanelId: `p${at + 1}` })),
    storyboardBoard: { panels: labels.map((_, at) => ({ id: `p${at + 1}`, plan: { placeId: filmPlaceKey(placeOf[at]) } })) } };
  const state = { artifacts: [], story: { adoptedProposal: { content: { locations: places.map(name => ({ name })) } } } };
  const read = directorShotDigestShots(project, state);
  assert.deepEqual(read.map(shot => shot.place), placeOf, "each Shot's place is its panel's, by the film's own name");
  const lines = directorShotDigest({ shots: read, places });
  assert.deepEqual(lines, [
    "By their board panels, Shots 1–2 are set at Farmhouse Gate (2); 3–5 Wet Stone Path (3); 6 Maple Bridge (1).",
    "Labels with a word of another place than their own: \"path\" (Wet Stone Path) in Shot 2; \"maple\" (Maple Bridge) in Shot 3; \"bridge\" (Maple Bridge) in Shot 3; \"gate\" (Farmhouse Gate) in Shot 4.",
    "2 scenes: scene 1 is Shots 1–2; scene 2 is Shots 3–6.",
  ]);
  const unnamed = directorShotDigestShots(project, { artifacts: [], story: null });
  assert.deepEqual(unnamed.map(shot => shot.place), labels.map(() => null), "a place the film does not name is left unnamed, never given its id");
});

test("a film under six Shots, or with nothing to count, has no digest", async () => {
  assert.equal(DIRECTOR_SHOT_DIGEST_MIN_SHOTS, 6);
  assert.deepEqual(directorShotDigest({ shots: shots(["A: one", "A: two", "B: three", "B: four", "B: five"]), places: null }), []);
  const film = await testFilm();
  const small = { ...film, project: { ...film.project, shots: film.project.shots.slice(0, 5) } };
  const pack = await buildDirectorContextPack(testFilmInput(small, TEST_FILM_PROBES["P1-X-continuity"]), { countTokens: qwenPromptTokens, budgetTokens: BUDGET });
  assert.equal(section(pack, "shots"), null, "no heading for a film too small to need it");
  assert.equal(pack.sections.some(row => row.id === "shots"), false);
});

test("with room, the pack carries the digest whole, after the film as it is now", async () => {
  const film = await testFilm();
  const pack = await buildDirectorContextPack(testFilmInput(film, TEST_FILM_PROBES["P1-X-continuity"]), { countTokens: qwenPromptTokens, budgetTokens: BUDGET });
  assert.ok(pack.promptTokens <= BUDGET, `${pack.promptTokens}`);
  assert.equal(pack.sections.find(row => row.id === "shots").status, "whole");
  const body = section(pack, "shots");
  assert.deepEqual(body.split("\n"), [directorShotDigestLead(40), ...directorShotDigest({ shots: directorShotDigestShots(film.project, film.production.state), places: null })]);
  assert.match(body, /which are words, not pictures\./, "it says it read labels, not pixels");
  const system = pack.messages[0].content;
  assert.ok(system.indexOf(`## ${H["film-now"].heading}`) < system.indexOf(`## ${H.shots.heading}`), "shown beside the film as it is now");
});

/*
 * THE DIGEST TAKES ONLY THE ROOM LEFT (P3's placement). Measured on deploy 200's recorded cells, a digest filled right
 * after the records cost conversation turns, the film as it is now and the operations, and on the 40-Shot scale fixture
 * the treatment; filled last it evicts nothing. As the room shrinks from what a whole pack needs, the digest is the first
 * section to give anything up.
 */
test("the digest fills last: as the room shrinks, it is the first section to yield", async () => {
  const film = await testFilm();
  const input = testFilmInput(film, TEST_FILM_PROBES["P1-X-continuity"], { turns: [{ role: "user", text: "Where does the film start?" }, { role: "assistant", text: "At the farmhouse door." }] });
  const build = (budgetTokens) => buildDirectorContextPack(input, { countTokens: qwenPromptTokens, budgetTokens });
  const roomy = await build(32_000);
  assert.equal(roomy.sections.find(row => row.id === "shots").status, "whole");
  const read = (pack) => Object.fromEntries(pack.sections.map(row => [row.id, `${row.status} ${row.shown}`]));
  const whole = read(roomy);
  let changed = null;
  for (let budget = roomy.promptTokens + 400; budget > roomy.promptTokens - 600 && !changed; budget -= 8) {
    const now = read(await build(budget)), differs = Object.keys(whole).filter(id => now[id] !== whole[id]);
    if (differs.length) changed = { budget, differs, now };
  }
  assert.ok(changed, "the room shrank far enough for a section to yield");
  assert.deepEqual(changed.differs, ["shots"], `at ${changed.budget} tokens the first section to yield is the digest: ${JSON.stringify(changed.now)}`);
});

/*
 * THE REVIEW'S CASES, AS v1 SAYS THEM (blind grades, 2026-11-25). The review of 1bdc03d5 asked for a guard on what the
 * digest calls a place; with it (v3) four blind graders found 36 of 76 answers correct against v1's 45 (v3 better on 3
 * cells, worse on 12, p = 0.035), and it was removed. These pin v1's lines on the review's cases, so changing them is a
 * measured decision again.
 */
test("character, time and speech names before a colon are counted as labels and held against the places the film records", () => {
  const places = ["Stone Farmhouse", "Lake Jetty"];
  for (const [what, label, first, names] of [
    ["characters", (at) => at % 2 ? `Zero: waits by the window ${at}` : `Bandwidth: walks to the door ${at}`, "Shots 1, 3, 5 and 7 are labelled Bandwidth (4); 2, 4, 6 and 8 Zero (4).", "Bandwidth and Zero"],
    ["times", (at) => at < 4 ? `Dawn: the yard is quiet ${at}` : `Night: the lamps burn ${at}`, "Shots 1–4 are labelled Dawn (4); 5–8 Night (4).", "Dawn and Night"],
    ["speech", (at) => at % 2 ? `He says: "Not yet." ${at}` : `She says: "Come in." ${at}`, "Shots 1, 3, 5 and 7 are labelled She says (4); 2, 4, 6 and 8 He says (4).", "She says and He says"],
  ]) {
    assert.deepEqual(directorShotDigest({ shots: shots(Array.from({ length: 8 }, (_, at) => label(at))), places }), [
      first, `No place the film records is called ${names}, though the labels name them.`, "No label names Stone Farmhouse and Lake Jetty, which the film records.",
    ], what);
  }
});

test("a label with a word of another labelled place's name says that word", () => {
  const places = ["Stone Farmhouse", "Golden Wheat Field", "Lake Jetty"];
  const prose = ["Lake Jetty: golden light on the water", "Lake Jetty: her field jacket in the wind", "Golden Wheat Field: the stone walls", "Stone Farmhouse: the lake beyond the yard",
    "Golden Wheat Field: wheat to her waist", "Stone Farmhouse: the heavy wooden door"];
  assert.deepEqual(directorShotDigest({ shots: shots(prose), places }), [
    "Shots 1–2 are labelled Lake Jetty (2); 3 and 5 Golden Wheat Field (2); 4 and 6 Stone Farmhouse (2).",
    "Labels with a word of another place than their own: \"golden\" (Golden Wheat Field) in Shot 1; \"field\" (Golden Wheat Field) in Shot 2; \"stone\" (Stone Farmhouse) in Shot 3; \"lake\" (Lake Jetty) in Shot 4.",
  ]);
});

test("a word in half the labels or more says nothing about one Shot", () => {
  const places = ["Home", "Lake Jetty"];
  const half = directorShotDigest({ shots: shots(["Lake Jetty: she walks home", "Lake Jetty: she walks home slowly", "Lake Jetty: she turns home", "Lake Jetty: she waits", "Home: she sleeps", "Home: she wakes"]), places });
  assert.ok(!half.some(line => line.startsWith("Labels with a word")), half.join("\n"));
  const fewer = directorShotDigest({ shots: shots(["Lake Jetty: she walks home", "Lake Jetty: she waits", "Lake Jetty: she turns", "Lake Jetty: she sits", "Home: she sleeps", "Home: she wakes"]), places });
  assert.ok(fewer.includes("Labels with a word of another place than their own: \"home\" (Home) in Shot 1."), "in fewer than half, the word is said");
});

/* A numbered or framing beginning ("Scene 2:", "Wide:", "Close-up:") is not counted as a label's name at all. */
test("a numbered or framing beginning is not counted as a label's name", () => {
  const framed = shots(["Wide: she stands at the gate", "Close-up: her hands on the latch", "Wide: the yard empties", "Close-up: the latch lifts", "Scene 2: she walks out", "Scene 2: the gate swings"]);
  assert.deepEqual(directorShotDigest({ shots: framed, places: null }), [], "no label name counted, and nothing else to say");
  const named = shots(["Gate: she stands", "Gate: her hands on the latch", "Yard: it empties", "Yard: the latch lifts", "Gate: she walks out", "Yard: the gate swings"]);
  assert.equal(directorShotDigest({ shots: named, places: null })[0], "Shots 1–2 and 5 are labelled Gate (3); 3–4 and 6 Yard (3).", "a plain name before the colon is counted");
});
