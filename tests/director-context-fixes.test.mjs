/**
 * THE DIRECTOR'S CONTEXT AND AWARENESS FIXES (2026-11-24), on the live evaluation's own test Film.
 *
 * Three blind grades of real Director answers (deploy 198 live, and two replays across four models) failed in the same
 * app-caused ways on that Film (`director-test-film-fixture.mjs`: the brief says about 30 seconds, six shots and two
 * places; the records hold 40 Shots, a 180-second target and no planned place; every Shot has an uploaded still and
 * none has a clip):
 *
 *   1. the brief's numbers were given as the film's state: the pack now shows the brief as the artist's original brief
 *      and the film as it is now beside it, and says where they differ;
 *   2. "no stills exist": every per-Shot cell now says whether its still or clip is made, and the film as it is now
 *      counts them;
 *   3. most questions read the operation families with no names, and a named one with no place in the app: the pack now
 *      carries the operations of the question's area, by name, with where that work is, read from its owners;
 *   4. the first conversation could not answer "What can you help me with?" and asked its opening questions again: the
 *      reply has an answer field, and no question this conversation already asked is asked again.
 *
 * Every test reads what the pack presents or what the route answers; none calls a real model.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.BRAIN_URL = "http://brain.test";

const { testFilm, testFilmInput, TEST_FILM_BRIEF, TEST_FILM_PROBES } = await import("./director-test-film-fixture.mjs");
const { qwenPromptTokens } = await import("./qwen-token-estimate.mjs");
const { buildDirectorContextPack, directorPackBudgetTokens } = await import("@/lib/director/context-pack");
const { DIRECTOR_PACK_HEADINGS: H, DIRECTOR_MEDIA_STATE_WORDS: M, DIRECTOR_PROJECT_COUNT_LABELS: C, DIRECTOR_FILM_NOW_LABELS: L, DIRECTOR_RECORDS_DATA_LEAD,
  DIRECTOR_CURRENT_STEP_OPERATIONS_LABEL } = await import("@/lib/director/pack-labels");
const { directorFilmNow, directorFilmNowLines, directorBriefStated, directorBriefDifferenceLine, directorClipKeptByArtist } = await import("@/lib/director/film-now");
const { DIRECTOR_OPERATION_AREAS, directorOperationAreas, directorCurrentStepArea, directorAreaWhere, directorOperationAreaRows } = await import("@/lib/director/operation-areas");
const { DIRECTOR_OPERATIONS, DIRECTOR_OPERATION_KINDS, DIRECTOR_UNSUPPORTED_OPERATION_NAMES, directorOperationName } = await import("@/lib/director/operation-catalogue");
const { FILM_PLACE_VIEWS_STEP, FILM_STAGE_WORDS, filmAngleStep } = await import("@/lib/director/film-next-step");
const { ARTIST_STAGES } = await import("@/lib/projects/artist-workspace-stage");
const { readDirectorFacts, renderDirectorFacts, directorFactRequest } = await import("@/lib/director/project-facts");
const fc = await import("@/lib/director/first-conversation");
const store = await import("@/lib/projects/store");
const { POST } = await import("@/app/api/projects/[projectId]/director/route");

const BUDGET = directorPackBudgetTokens(16_384, 600, 64, { role: "chat", hardwareProfileId: "dgx-spark" });
const build = (film, message, budgetTokens = BUDGET) => buildDirectorContextPack(testFilmInput(film, message), { countTokens: qwenPromptTokens, budgetTokens });
/** A section's body as the pack presents it, from its heading to the next. */
function sectionText(pack, id) {
  const system = pack.messages[0].content, start = system.indexOf(`## ${H[id].heading}\n`);
  assert.ok(start >= 0, `the pack has its ${id} section`);
  const body = system.slice(start + `## ${H[id].heading}\n`.length), end = body.indexOf("\n\n## ");
  return end < 0 ? body : body.slice(0, end);
}
const records = (pack) => {
  const system = pack.messages[0].content;
  return JSON.parse(system.slice(system.indexOf(DIRECTOR_RECORDS_DATA_LEAD) + DIRECTOR_RECORDS_DATA_LEAD.length).split("\n")[0]);
};
const sectionOf = (pack, id) => pack.sections.find(row => row.id === id);
const area = (id) => DIRECTOR_OPERATION_AREAS.find(row => row.id === id);
/** The graded questions about what the artist can do, by probe, and the areas each asks about. */
const GRADED = Object.freeze({ "P1-O-views": ["places"], "P1-O-longer": ["shot-list", "length"], "P1-O-ending": ["story"], "P1-X-continuity": ["story", "shot-list", "places"],
  "P1-X-fixplan": ["shot-list", "quality"], "P1-C-warm": ["story", "stills", "people"], "P1-C-dawn": ["story", "places"] });

/* ── 1. the brief against the records ─────────────────────────────────────── */

test("the brief is the artist's original brief, the records are the film as it is now, and the pack says plainly where they differ", async () => {
  const film = await testFilm(), now = directorFilmNow(film.project, film.production);
  assert.deepEqual(now.brief, { lengthSeconds: 30, shots: 6, places: 2 }, "the brief's own numbers, read from its words");
  assert.deepEqual([now.shotsBuilt, now.stillsMade, now.clipsMade, now.targetSeconds, now.places, now.scenes], [40, 40, 0, 180, null, 3], "the records' numbers");
  /* No place is recorded yet, so the brief's two places have no exact side to differ from (review of f4be472a). */
  assert.deepEqual(now.differences, [{ what: "length", brief: 30, now: 180 }, { what: "shots", brief: 6, now: 40 }]);
  const difference = directorBriefDifferenceLine(now);
  assert.ok(difference, "a difference is said");
  for (const id of ["P1-T-greet", "P1-T-explain", "P1-O-longer", "P1-C-warm", "P1-X-continuity"]) {
    const pack = await build(film, TEST_FILM_PROBES[id]);
    assert.ok(pack.promptTokens <= BUDGET, `${id}: ${pack.promptTokens} prompt tokens`);
    assert.equal(sectionText(pack, "brief"), TEST_FILM_BRIEF, `${id}: the brief verbatim, under ${H.brief.heading}`);
    assert.deepEqual(sectionText(pack, "film-now").split("\n"), directorFilmNowLines(now), `${id}: the film as it is now, whole`);
    assert.ok(sectionText(pack, "film-now").includes(difference), `${id}: and where it differs from the brief`);
    assert.equal(sectionOf(pack, "film-now").status, "whole");
    const system = pack.messages[0].content;
    assert.ok(system.indexOf(`## ${H.brief.heading}\n`) < system.indexOf(`## ${H["film-now"].heading}\n`), "the film now stands beside the brief");
    assert.equal(records(pack).project.story.field, H.brief.inline, `${id}: the records' story text is read as the artist's original brief`);
  }
});

test("the records answer quoting the brief says where it differs from the film as it is now", async () => {
  const film = await testFilm(), facts = readDirectorFacts(film.project, film.production);
  const answer = renderDirectorFacts(facts, directorFactRequest("What does my brief say?"));
  assert.ok(answer.includes(TEST_FILM_BRIEF));
  assert.ok(answer.includes(directorBriefDifferenceLine(directorFilmNow(film.project, film.production))));
});

/* Review of f4be472a: every one of these was read as a number by the first reader. */
const BRIEF_READINGS = Object.freeze([
  ["About 30 seconds, six shots, two places.", { lengthSeconds: 30, shots: 6, places: 2 }],
  ["A 6-shot film.", { lengthSeconds: null, shots: 6, places: null }],
  ["A 40-second film in 8 shots, across two places.", { lengthSeconds: 40, shots: 8, places: 2 }],
  ["She holds her breath for ten seconds. About a minute, four shots.", { lengthSeconds: 60, shots: 4, places: null }],
  ["Bandwidth walks between three or four places.", { lengthSeconds: null, shots: null, places: null }],
  ["Three or four places.", { lengthSeconds: null, shots: null, places: null }],
  ["Two to three shots.", { lengthSeconds: null, shots: null, places: null }],
  ["Between 6 and 8 shots.", { lengthSeconds: null, shots: null, places: null }],
  ["At least five shots.", { lengthSeconds: null, shots: null, places: null }],
  ["More than six shots, fewer than three places.", { lengthSeconds: null, shots: null, places: null }],
  ["Under two minutes.", { lengthSeconds: null, shots: null, places: null }],
  ["Up to a minute long.", { lengthSeconds: null, shots: null, places: null }],
  ["He fires two shots.", { lengthSeconds: null, shots: null, places: null }],
  ["Two shots of her face, then the door opens.", { lengthSeconds: null, shots: null, places: null }],
  ["Six shots. Or maybe four shots.", { lengthSeconds: null, shots: null, places: null }],
  ["Three places she remembers from childhood.", { lengthSeconds: null, shots: null, places: null }],
  ["Ten minutes later the rain stops. About 30 seconds, under five shots.", { lengthSeconds: 30, shots: null, places: null }],
  /* A bound beside an exact statement of the same measure leaves it unstated, never the exact one. */
  ["About 30 seconds, six shots, under two minutes.", { lengthSeconds: null, shots: 6, places: null }],
  ["Two places, or three places.", { lengthSeconds: null, shots: null, places: null }],
]);

test("only an exact statement of the film's own measure is read: ranges, choices, bounds and story action state none", () => {
  for (const [brief, stated] of BRIEF_READINGS) assert.deepEqual(directorBriefStated(brief), stated, brief);
});

test("a difference is said only between two exact sides; a bounded brief, no target or no place recorded says none", async () => {
  const film = await testFilm();
  const at = (brief, fields = {}) => directorFilmNow({ ...film.project, brief, ...fields }, film.production);
  /* "Under two minutes" against a 60-second target: a bound is not 120 seconds, so there is nothing to differ from. */
  assert.deepEqual(at("Under two minutes.", { targetDurationSeconds: 60 }).differences, []);
  assert.equal(directorBriefDifferenceLine(at("Under two minutes.", { targetDurationSeconds: 60 })), null);
  assert.deepEqual(at("Three or four places, two to three shots, up to a minute long.").differences, []);
  assert.deepEqual(at("About 30 seconds.", { targetDurationSeconds: null }).differences, [], "no saved target is no exact side");
  assert.deepEqual(at("Two places.").differences, [], "no place recorded is no exact side");
  assert.deepEqual(at("Bandwidth walks to the lake. About three minutes, 40 shots.").differences, [], "a brief that agrees says nothing");
  const plain = { ...film.project, brief: "Bandwidth walks to the lake and watches the water." };
  const pack = await buildDirectorContextPack({ ...testFilmInput(film, TEST_FILM_PROBES["P1-T-greet"]), project: plain }, { countTokens: qwenPromptTokens, budgetTokens: BUDGET });
  assert.deepEqual(sectionText(pack, "film-now").split("\n"), directorFilmNowLines(directorFilmNow(plain, film.production)), "the film now is carried with no difference to say");
  assert.equal(directorFilmNowLines(directorFilmNow(plain, film.production)).length, 2);
});

test("a length within a tenth of the target is the same length; past it, a difference", async () => {
  const film = await testFilm();
  const at = (target) => directorFilmNow({ ...film.project, brief: "About three minutes.", targetDurationSeconds: target }, film.production).differences;
  assert.deepEqual(at(190), [], "180 seconds against 190: within a tenth");
  assert.deepEqual(at(165), [], "180 seconds against 165: within a tenth");
  assert.deepEqual(at(205), [{ what: "length", brief: 180, now: 205 }], "180 seconds against 205: past a tenth");
});

test("off a Film no places line is said, unless the board has official places", async () => {
  const film = await testFilm();
  const video = { ...film.project, kind: "music-video" };
  const lines = directorFilmNowLines(directorFilmNow(video, film.production)).join("\n");
  assert.ok(!lines.includes(L.places), lines);
  assert.ok(directorFilmNowLines(directorFilmNow(film.project, film.production)).join("\n").toLowerCase().includes(L.places), "a Film still says it");
});

/* ── 2. stills and clips, made or not ────────────────────────────────────── */

test("every Shot's still reads made and its clip not made, and the film as it is now counts them", async () => {
  const film = await testFilm(), pack = await build(film, TEST_FILM_PROBES["P1-C-warm"]);
  assert.deepEqual([sectionOf(pack, "production").shown, sectionOf(pack, "production").total], [1, 5], "the compact reading of forty Shots");
  const state = records(pack).retrieval;
  assert.deepEqual(state.otherStates, [], "one state for every Shot");
  const [, still, clip, review] = state.commonState;
  assert.ok(still.startsWith(`${M.made}, `), `an uploaded still reads made first: ${still}`);
  assert.equal(clip, M.notMade, "a missing clip reads not made");
  assert.equal(review, null);
  assert.ok(state.stateMeaning.includes(M.made) && state.stateMeaning.includes(M.notMade), "the meaning of both words is read");
  assert.ok(!JSON.stringify(state).includes('"none"'), "no bare none a model reads as no media");
  const now = sectionText(pack, "film-now");
  for (const [label, value] of [[C.shotCount, "40"], [C.generatedStills, "40 of 40"], [C.generatedVideoClips, "0 of 40"]]) {
    assert.ok(now.toLowerCase().includes(`${label}: ${value}`.toLowerCase()), `${label}: ${value}`);
  }
  assert.match(now, new RegExp(`${L.kept}: 0 stills and 0 clips`), "what the artist kept is counted, not left out");

  const three = await testFilm({ clips: 3 }), mixed = records(await build(three, TEST_FILM_PROBES["P1-C-warm"])).retrieval;
  assert.equal(mixed.otherStates.length, 1);
  assert.equal(mixed.otherStates[0][0], "1-3", "the Shots with a clip are listed together");
  assert.ok(mixed.otherStates[0][2].startsWith(`${M.made}, `), "their clips read made");
  assert.equal(mixed.commonState[2], M.notMade);
});

test("the fuller production tiers say not made in words, never a bare null", async () => {
  const film = await testFilm(), pack = await build(film, TEST_FILM_PROBES["P1-C-warm"], 60_000);
  const production = sectionOf(pack, "production");
  assert.ok(production.shown >= 3, `a fuller tier is read (${production.shown} of ${production.total})`);
  const rows = records(pack).retrieval.shots;
  assert.equal(rows.length, 40);
  for (const row of rows) {
    assert.ok(Array.isArray(row[3]), `Shot ${row[1]}'s still is a made still's record`);
    assert.equal(row[4], M.notMade, `Shot ${row[1]}'s clip is not made`);
  }
});

/* ── 3. the operations of the question's area ────────────────────────────── */

test("each graded question carries its area's operations by name, after the records, within the budget", async () => {
  const film = await testFilm();
  for (const [id, areas] of Object.entries(GRADED)) {
    const message = TEST_FILM_PROBES[id];
    assert.deepEqual(directorOperationAreas(message).map(row => row.id), areas, `${id}: the areas its words ask about`);
    const pack = await build(film, message);
    assert.ok(pack.promptTokens <= BUDGET, `${id}: ${pack.promptTokens} prompt tokens`);
    assert.equal(sectionOf(pack, "operations").status, "whole", `${id}: carried whole`);
    assert.notEqual(sectionOf(pack, "production").status, "omitted", `${id}: never at the records' cost`);
    const text = sectionText(pack, "operations");
    for (const row of areas.map(area)) {
      for (const kind of row.kinds) assert.ok(text.includes(directorOperationName(kind)), `${id}: ${directorOperationName(kind)} by name`);
      const where = directorAreaWhere(row, true);
      if (where) assert.ok(text.includes(where), `${id}: where ${row.id} is worked on`);
    }
    const system = pack.messages[0].content;
    const at = system.indexOf(`## ${H.operations.heading}\n`);
    assert.ok(system.indexOf(`## ${H.production.heading}`) < at && at < system.indexOf(`## ${H.conversation.heading}\n`), `${id}: after the records, before the conversation`);
  }
});

test("location views are the places' work, on the step their own owner draws them on, never character references", async () => {
  const film = await testFilm(), pack = await build(film, TEST_FILM_PROBES["P1-O-views"]);
  const text = sectionText(pack, "operations");
  for (const kind of ["select-location", "create-location"]) assert.ok(text.includes(directorOperationName(kind)));
  for (const kind of DIRECTOR_OPERATION_KINDS.filter(kind => DIRECTOR_OPERATIONS[kind].family === "character references")) {
    assert.ok(!text.includes(directorOperationName(kind)), `${directorOperationName(kind)} is not offered for location views`);
  }
  /* The where is the place-views step's own: the tab its card is shown on and its stage's name. */
  const row = { placeKey: "lake-jetty", placeName: "Lake Jetty", locationId: "loc-lake", recommended: null, suggested: 1, inFilm: 0, drawing: 0, toPick: 0, state: "draw", note: null,
    suggestions: [{ id: "side", kind: "side", label: "Side view", toward: "the boards", from: "left", why: "She walks the boards.", drawn: 0, drawable: true }] };
  const step = filmAngleStep([row], FILM_PLACE_VIEWS_STEP.tab);
  assert.deepEqual([step.stage, step.tab], [FILM_PLACE_VIEWS_STEP.stage, FILM_PLACE_VIEWS_STEP.tab], "the views are drawn on this step");
  const where = directorAreaWhere(area("places"), true);
  assert.ok(where.includes(`the ${ARTIST_STAGES.find(label => label.toLowerCase() === step.tab)} tab`), where);
  assert.ok(where.includes(FILM_STAGE_WORDS[step.stage].name), where);
  assert.ok(text.includes(where));
});

test("a question naming no area reads the current step's operations, labelled as no route for it; another piece names no Film planning", async () => {
  const film = await testFilm(), stage = film.program.current?.stage;
  assert.ok(stage, "the fixture's program has a current step");
  const pack = await build(film, TEST_FILM_PROBES["P1-T-explain"]);
  assert.deepEqual(directorOperationAreas(TEST_FILM_PROBES["P1-T-explain"]), [], "its words name no area");
  const expected = DIRECTOR_OPERATION_AREAS.find(row => row.where.some(place => ("tab" in place ? place.tab : FILM_STAGE_WORDS[place.stage]?.tab) === stage));
  assert.equal(directorCurrentStepArea(TEST_FILM_PROBES["P1-T-explain"], stage, true), expected);
  const text = sectionText(pack, "operations");
  assert.ok(text.includes(`- ${DIRECTOR_CURRENT_STEP_OPERATIONS_LABEL} (${expected.words})`), "labelled as the current step's, not as the question's");
  for (const kind of expected.kinds) assert.ok(text.includes(directorOperationName(kind)));
  const { directorOperationAreaLines } = await import("@/lib/director/operation-areas");
  const video = directorOperationAreaLines({ message: TEST_FILM_PROBES["P1-O-views"], project: { kind: "music-video", song: null }, current: null }).join("\n");
  for (const kind of ["select-location", "create-location", "prepare-assets"]) assert.ok(!video.includes(directorOperationName(kind)), `${kind} is a Film's`);
  assert.ok(!video.includes(FILM_STAGE_WORDS["film-design-place"].name), "and no Film card step is named");
});

/* Review of f4be472a: a word with a common other meaning sent each of these to the wrong area. */
const PLAIN_QUESTIONS = Object.freeze([
  ["the look on her face", ["people"]],
  ["The walk takes too long", ["length"]],
  ["The final shot is too dark", ["stills"]],
  ["Take a look at the ending", ["story"]],
  ["Push the ending later", ["story"]],
  ["Change the camera angle on Shot 3", ["stills"]],
  ["What setting should I use for the light?", ["stills"]],
  ["Can she wear a red coat?", ["people"]],
  ["Can the music swell at the end?", []],
]);

test("plain questions reach their own area, never one a word's other meaning names", () => {
  for (const [message, areas] of PLAIN_QUESTIONS) assert.deepEqual(directorOperationAreas(message).map(row => row.id), areas, message);
});

test("a question about something no operation does gets no area, not even the current step's", async () => {
  const film = await testFilm(), stage = film.program.current?.stage;
  const music = "Can the music swell at the end?";
  assert.equal(directorCurrentStepArea(music, stage, true), null, "the catalogue's own refusal answers it");
  assert.equal(directorOperationAreaRows({ message: music, project: film.project, current: stage }), null);
  const pack = await build(film, music);
  assert.equal(sectionOf(pack, "operations"), undefined, "no operations section");
  assert.ok(DIRECTOR_UNSUPPORTED_OPERATION_NAMES.some(name => /music/i.test(name) && pack.messages[0].content.includes(name)), "the capabilities still name it as one the Director cannot start");
});

/* ── 4. the first conversation answers a direct question and never asks a question twice ─────── */

const OPENING = { reflection: "Bandwidth walks from the farmhouse to the jetty at dawn and stops to watch the still water.",
  questions: [{ question: "What does Bandwidth do while walking through the wheat field?", options: ["Looks at the sky", "Walks slowly"] },
    { question: "What does the still water show when Bandwidth stops?", options: ["A reflection of the sky", "Nothing but stillness"] },
    { question: "What makes the moment feel quiet and unhurried?", options: ["The sun rising gently", "No sound at all"] }],
  actions: ["run-film-notes", "open-look"] };
const ANSWER = "I can help you shape this idea before a first story draft: I ask a few questions, and you can press Draft the story or run Film notes from your brief.";
const NEW_QUESTION = { question: "Does she carry anything to the jetty?", options: ["Nothing", "A cup of tea"] };
const post = body => new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const ctx = id => ({ params: Promise.resolve({ projectId: id }) });
function fakeBrain(context, answers) {
  const seen = { completions: [] };
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const href = String(url);
    if (href.startsWith("http://127.0.0.1:8188/")) return new Response("unavailable", { status: 503 });
    assert.ok(href.startsWith("http://brain.test/"), `only the brain may be reached, not ${href}`);
    if (href.endsWith("/health")) return Response.json({ status: "ok" });
    if (href.endsWith("/props")) return Response.json({ default_generation_settings: { n_ctx: 16_384 }, model_path: "/models/fixture-chat-4b.gguf" });
    if (href.endsWith("/tokenize")) return Response.json({ tokens: new Array(Math.ceil(JSON.parse(init.body).content.length / 4)).fill(1) });
    if (href.endsWith("/v1/chat/completions")) { seen.completions.push(JSON.parse(init.body)); return Response.json({ choices: [{ message: { content: answers[Math.min(seen.completions.length - 1, answers.length - 1)] } }] }); }
    throw new Error(`unexpected brain request ${href}`);
  });
  return seen;
}

test("the starter answers a direct question first, and asks none of its earlier questions again even after a records answer", async context => {
  const created = await store.createProject({ name: `Director context starter ${randomUUID()}`, kind: "visual", castPolicy: "single", targetDurationSeconds: 180 });
  await store.updateProject(created.id, { brief: TEST_FILM_BRIEF });
  const brain = fakeBrain(context, [JSON.stringify(OPENING),
    /* The small model asks two of its opening questions again beside a new one (three, the schema's most). */
    JSON.stringify({ answer: ANSWER, reflection: OPENING.reflection, questions: [OPENING.questions[0], NEW_QUESTION, OPENING.questions[2]], actions: ["open-look"] })]);
  const opening = await (await POST(post({ text: TEST_FILM_BRIEF, requestId: randomUUID() }), ctx(created.id))).json();
  assert.deepEqual(opening.assistantMessage.conversation.starter.questions, OPENING.questions, "an answer with no answer field still reads, as before");
  assert.equal(opening.assistantMessage.conversation.starter.answer, undefined);
  const length = await (await POST(post({ text: TEST_FILM_PROBES["P0-S-length"], requestId: randomUUID() }), ctx(created.id))).json();
  assert.equal(length.assistantMessage.conversation.reading.answeredFrom, "records", "a records answer stands between, as in the live run");
  const greet = await (await POST(post({ text: TEST_FILM_PROBES["P0-T-greet"], requestId: randomUUID() }), ctx(created.id))).json();
  assert.equal(brain.completions.length, 2, "the opening and the greeting reached the model; the records question did not");
  const sent = brain.completions[1];
  assert.ok(sent.response_format.schema.required.includes("answer") && sent.response_format.schema.properties.answer, "the reply has a field to answer in");
  assert.deepEqual(sent.response_format.schema, JSON.parse(JSON.stringify(fc.directorStarterSchema(["draft-story", "run-film-notes", "open-brief", "open-look", "open-references"]))));
  for (const row of OPENING.questions) assert.ok(sent.messages[0].content.includes(JSON.stringify(row.question)), `the model is told it already asked ${row.question}`);
  const starter = greet.assistantMessage.conversation.starter;
  assert.equal(starter.answer, ANSWER, "the direct question is answered");
  assert.deepEqual(starter.questions, [NEW_QUESTION], "only a question not asked before is asked");
  assert.equal(greet.assistantMessage.text, fc.directorStarterText(starter));
  assert.ok(greet.assistantMessage.text.startsWith(ANSWER), "the answer comes first");
});

test("the answer field is read and recorded; an old reply without one still renders, and every stored question counts", () => {
  const parsed = fc.parseDirectorStarterAnswer({ answer: ` ${ANSWER} `, ...OPENING });
  assert.equal(parsed.answer, ANSWER);
  assert.equal(fc.parseDirectorStarterAnswer({ answer: "", ...OPENING }).answer, undefined, "an empty answer is no answer");
  assert.equal(fc.parseDirectorStarterAnswer({ answer: "x".repeat(fc.DIRECTOR_STARTER_LIMITS.answer + 1), ...OPENING }), null, "past its bound it is outside the schema");
  const jargon = fc.parseDirectorStarterAnswer({ answer: "The planner runs Film Design Style next.", ...OPENING });
  assert.equal(jargon.answer, undefined);
  assert.equal(jargon.droppedAnswer, "The planner runs Film Design Style next.", "an answer in internal words is dropped and recorded, the rest stands");
  assert.deepEqual(fc.directorStarterRecord({ version: 1, ...OPENING }).answer, undefined, "a reply recorded before the field reads as before");
  assert.equal(fc.directorStarterRecord({ version: 1, answer: ANSWER, ...OPENING }).answer, ANSWER);
  const turns = [{ role: "user", text: "idea" }, { role: "assistant", text: "reply", starter: { version: 1, ...OPENING } }, { role: "user", text: "How long?" },
    { role: "assistant", text: "records" }, { role: "assistant", text: "again", starter: { version: 1, reflection: "x", questions: [OPENING.questions[0], NEW_QUESTION] } }];
  assert.deepEqual(fc.directorStarterAskedQuestions(turns), [...OPENING.questions, NEW_QUESTION], "every stored question, once, oldest first");
  assert.deepEqual(fc.directorStarterAskedQuestions(turns, NEW_QUESTION.options[0]), OPENING.questions.slice(1),
    "a tap on the reply just before leaves that reply's own questions open, one tap at a time; every other question stays asked");
});

/* Review of f4be472a: "Is there music?" [Yes, No] was dropped because "Does she speak?" [Yes, No] had been asked. */
test("a question already asked is the same question by its words, never by its answers", () => {
  const reply = { version: 1, reflection: "x", questions: [{ question: "Is there music?", options: ["Yes", "No"] },
    { question: "What does Bandwidth actually feel at the jetty?", options: ["Calm", "Lonely"] }] };
  const asked = [{ question: "Does she speak?", options: ["Yes", "No"] }, { question: "What does Bandwidth feel at the jetty?", options: ["Hope", "Regret"] }];
  const { reply: kept, dropped } = fc.directorStarterWithoutAskedAgain(reply, asked);
  assert.deepEqual(kept.questions.map(row => row.question), ["Is there music?"], "the same answers are not the same question");
  assert.deepEqual(dropped, ["What does Bandwidth actually feel at the jetty?"], "a question reworded by a filler word is the same question");
});

/* ── 5. the guards with no catching test before ─────────────────────────── */

const retrievedRow = (fields) => ({ shotId: "s", index: 1, label: "Shot", sourceSha: null, directionRevision: null, sourceError: null, stillPackageId: null,
  still: null, clip: null, manualReview: null, ...fields });
const approvedClip = { ref: { filename: "c.mp4", subfolder: "x", type: "output" }, runId: "run", sha256: "a".repeat(64), receiptBound: true,
  verdict: { eventId: "e", artifactSha256: "a".repeat(64), verdict: "approved", actor: "human", recordedAt: "2026-11-24T00:00:00Z", note: null }, error: null };

test("a clip sent back for a reshoot in review is not kept, whatever its approving verdict", async () => {
  assert.equal(directorClipKeptByArtist(retrievedRow({ clip: approvedClip })), true, "an approved, bound clip is kept");
  const reshoot = retrievedRow({ clip: approvedClip, manualReview: { source: "shot-review", status: "current", verdict: "reshoot", note: null, error: null } });
  assert.equal(directorClipKeptByArtist(reshoot), false);
  const film = await testFilm({ clips: 2 }), production = structuredClone(film.production);
  production.state.retrieval.shots = production.state.retrieval.shots.map((row, at) => at === 0 ? { ...row, clip: approvedClip }
    : at === 1 ? { ...row, clip: approvedClip, manualReview: reshoot.manualReview } : row);
  assert.deepEqual(directorFilmNow(film.project, production).kept, { stills: 0, clips: 1 }, "the film as it is now counts the kept one only");
});

test("on a polled reading, which reads no bytes or verdicts, what the artist kept is not read, never zero", async () => {
  const film = await testFilm(), production = structuredClone(film.production);
  production.state.retrieval = { ...production.state.retrieval, mediaEvidence: "omitted" };
  const now = directorFilmNow(film.project, production);
  assert.equal(now.kept, null);
  assert.ok(directorFilmNowLines(now)[0].includes(`${L.kept}: not read`), directorFilmNowLines(now)[0]);
});

/* ── 6. the starter's direct answer is checked like any statement of the film's state ───────── */

test("a direct answer that states a length the records do not hold withholds the first reply", async context => {
  const created = await store.createProject({ name: `Director context starter claim ${randomUUID()}`, kind: "visual", castPolicy: "single", targetDurationSeconds: 180 });
  await store.updateProject(created.id, { brief: TEST_FILM_BRIEF });
  fakeBrain(context, [JSON.stringify({ answer: "This film runs 30 seconds, so I can help you shape six short shots.", reflection: OPENING.reflection, questions: [NEW_QUESTION], actions: [] })]);
  const greet = await (await POST(post({ text: TEST_FILM_PROBES["P0-T-greet"], requestId: randomUUID() }), ctx(created.id))).json();
  const reading = greet.assistantMessage.conversation.reading;
  assert.match(reading.validation[0], /^duration-claim: /, "the general answer's own length check read the answer");
  assert.deepEqual(reading.provenance.delivery.withheldBy, ["duration-claim"]);
  assert.equal(greet.assistantMessage.conversation.starter.answer, undefined, "the claim is never shown");
  assert.ok(!greet.assistantMessage.text.includes("runs 30 seconds"));
});
