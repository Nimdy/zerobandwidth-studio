/**
 * A FILM'S RECORD ANSWERS SAY WHAT ITS CARD AND ITS OWNERS SAY (wave 2, FR3, 2026-11-23).
 *
 * On deploy 194 "What should I do next?" named Film design style while the card read "Step 1 of 7 · Story" (A5), "what
 * have I approved so far" read only the pitch acceptance (A1), "Which story draft is the current one" quoted the brief
 * (D2), the playhead question printed the legacy Shot timeline and "No saved master is recorded", and nothing answered
 * how long the film runs or what it has made. Each section now reads the owner the Film flow uses: the card's own step
 * (FR1), the stage table, the story reading and its adoption, the plan.
 *
 * Real isolated owners (tests/setup.mjs) drive the route for the empty Film, a story with drafts, an adopted story with
 * notes and a look draft, and the two edits after it; the planned-places and views states are built as the stage table
 * reads them and rendered through the same reader. No model is reachable: the brain is offline throughout.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.BRAIN_URL = "http://brain.test";

const store = await import("@/lib/projects/store");
const { POST, GET: readConversation } = await import("@/app/api/projects/[projectId]/director/route");
const { GET: readPlanning } = await import("@/app/api/projects/[projectId]/planning/route");
const { appendDirectorMessage } = await import("@/lib/projects/director");
const { executeDirectorStoryCommand, directorStorySourceSha, readDirectorStory } = await import("@/lib/director/story-development-server");
const { directorStoryLapseWords } = await import("@/lib/director/story-adoption-words");
const { directorProgram } = await import("@/lib/director/program");
const { hostCharacterManagedReferenceEngine } = await import("@/lib/projects/character-managed-reference-host-server");
const { listCharacters } = await import("@/lib/projects/character-store");
const { filmCardStep, filmStepWords, filmStoryStep } = await import("@/lib/director/film-next-step");
const { readDirectorFilmStep } = await import("@/lib/director/film-step-server");
const { answerDirectorConversation } = await import("@/lib/director/conversation-server");
const { directorFactRequest, readDirectorFacts, renderDirectorFacts } = await import("@/lib/director/project-facts");
const { planningStageName } = await import("@/lib/projects/planning/planning-card-model");
const { DIRECTOR_OPERATIONS } = await import("@/lib/director/operation-catalogue");
const artifacts = await import("@/lib/projects/planning/artifact-store");
const words = await import("@/lib/projects/planning/film-sources");
const pages = await import("@/lib/projects/planning/film-notes");
const { FILM_SOURCE_REFS } = await import("@/lib/projects/planning/film-types");
const { planningSha, planningJsonValue, planningInputsSha } = await import("@/lib/projects/planning/staleness");
const { filmLookStageDefinition: lookStage } = await import("@/lib/projects/planning/stages/film-look");
const { parseFilmLookV1 } = await import("@/lib/projects/planning/film-look-types");
const { filmLookFixture, filmPlaceFixture } = await import("./film-design-fixture.mjs");
const { mkProject, mkShot } = await import("./helpers.mjs");
const { A } = await import("./director-eval-fixture.mjs");

const LEGACY = /legacy Shot timeline|No saved master is recorded/;
const BRIEF = "Bandwidth leaves the Stone Farmhouse at dawn, walks the path through the Golden Wheat Field to the jetty at the lake, and stops to watch the still water.";
const story = (title) => ({ title,
  outline: "Bandwidth leaves the Stone Farmhouse at dawn. She walks the field path to the Lake Jetty, where Orin waits, and stops to watch the still water.",
  characters: [{ name: "Bandwidth", role: "walks to the lake", design: "An adult woman in a long coat.", castForm: { embodiment: "human", form: "a woman", pronoun: "she" } },
    { name: "Orin", role: "waits at the jetty", design: "An adult man in a navy jacket.", castForm: { embodiment: "human", form: "a man", pronoun: "he" } }],
  locations: [{ name: "Stone Farmhouse", description: "A stone farmhouse at the field's edge." }, { name: "Lake Jetty", description: "A wooden jetty on a still lake." }] });

function offline(context) {
  context.mock.method(globalThis, "fetch", async (url) => {
    const href = String(url);
    if (["http://127.0.0.1:8188/models", "http://127.0.0.1:8188/system_stats", "http://127.0.0.1:8188/queue"].includes(href)) return new Response("Fixture inventory unavailable", { status: 503 });
    assert.ok(href.startsWith("http://brain.test/"), `only the brain may be reached, not ${href}`);
    throw new TypeError("fetch failed");
  });
}
const post = (body) => new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const ctx = (id) => ({ params: Promise.resolve({ projectId: id }) });
async function ask(id, text) {
  const response = await POST(post({ text, shotId: null, requestId: `records-${randomUUID()}` }), ctx(id));
  const body = await response.json();
  assert.equal(response.status, 200, `${text}: ${JSON.stringify(body.error ?? null)}`);
  assert.equal(body.assistantMessage.conversation.reading.mode, "records", `${text}: a records answer`);
  assert.equal(body.assistantMessage.conversation.reading.modelInvoked, false);
  return body.assistantMessage;
}

/** The card's step exactly as the page computes it, from the GET handlers the page calls (/director and /planning). */
async function cardFor(id) {
  const snapshot = await (await readConversation(new Request(`http://sandbox/api/projects/${id}/director`), ctx(id))).json();
  const table = await (await readPlanning(new Request(`http://sandbox/api/projects/${id}/planning`), ctx(id))).json();
  const project = await store.getProject(id);
  const program = directorProgram(project, await listCharacters(), { staleSketchPanelIds: [], managedReferenceEngine: hostCharacterManagedReferenceEngine(),
    planningStages: table.stages, planningBuild: null, planningError: table.error ?? null });
  const at = (tab) => filmCardStep({ project, snapshot, stages: table.stages, program, tab, angleReadings: {}, build: null });
  const first = at("brief");
  return first && first.tab !== "brief" ? at(first.tab) : first;
}

async function emptyFilm() {
  const created = await store.createProject({ name: `Records film ${randomUUID()}`, kind: "visual", castPolicy: "ensemble", directorCastsLibrary: false, targetDurationSeconds: 180 });
  await store.updateProject(created.id, { brief: BRIEF });
  return store.getProject(created.id);
}
async function propose(project, title) {
  const assistantMessageId = randomUUID();
  const result = await executeDirectorStoryCommand({ projectId: project.id, requestId: randomUUID(), userMessageId: randomUUID(), assistantMessageId,
    command: { kind: "propose-story", sourceSha: directorStorySourceSha(await store.getProject(project.id)), note: "Propose the story." } },
  { brain: async () => JSON.stringify(story(title)), queue: async () => { throw new Error("A proposal cannot queue planning"); } });
  await appendDirectorMessage(project.id, { role: "assistant", shotId: null, shotLabel: null, text: result.text, roomPassId: result.roomPassId,
    conversation: { kind: "reply", source: "advisor", story: result.story } }, undefined, { id: assistantMessageId });
  return result.story;
}
async function adopted() {
  const project = await emptyFilm();
  for (const title of ["First walk", "Second walk", "Third walk"]) await propose(project, title);
  const draft = await propose(project, "Dawn walk");
  const saved = await store.adoptProjectStoryIfCurrent(project.id, directorStorySourceSha(await store.getProject(project.id)), draft.content,
    { proposalMessageId: draft.binding.messageId, contentSha: draft.binding.contentSha, userMessageId: randomUUID(), requestId: randomUUID() });
  assert.equal(saved.outcome, "saved");
  const current = await store.getProject(project.id), raw = words.filmWordsSource(current), page = pages.filmNotesPages(raw)[0];
  const reading = pages.mergeFilmNotesPages([pages.parseFilmNotesPage({ version: 3, pageId: page.pageId, headings: [], narratives: ["L1"], dialogue: [], durations: [], ambiguities: [] }, page, raw)], raw);
  const note = artifacts.createPlanningDraft({ projectId: project.id, kind: "film.notes", key: "", schemaVersion: 1, passVersion: "film-notes@4", origin: "brain",
    inputs: { [FILM_SOURCE_REFS.words]: reading.notes.sourceSha256 }, content: reading });
  const notes = artifacts.acceptPlanningArtifact(project.id, "film.notes", note.id, { decidedBy: "isolated-fixture-artist" }).artifact;
  const look = parseFilmLookV1(filmLookFixture(reading.notes.scenes[0].id));
  assert.equal(look.ok, true, look.error);
  artifacts.createPlanningDraft({ projectId: project.id, kind: "film.look", key: "", schemaVersion: 1, passVersion: "film-look@4", origin: "brain",
    inputs: await lookStage.inputs(await store.getProject(project.id), ""), content: look.value });
  return { project: await store.getProject(project.id), draft, notes };
}

test("S0, an empty Film: next and approvals lead with the card's own step; nothing made; no legacy cut", async (context) => {
  offline(context);
  const project = await emptyFilm(), card = await cardFor(project.id);
  assert.equal(filmStepWords(card), "Step 1 of 7 · Story");
  for (const text of [A.A5, A.A1]) {
    const answer = (await ask(project.id, text)).text;
    assert.ok(answer.includes(filmStepWords(card)) && answer.includes(card.title), `${text}: the card's step (${filmStepWords(card)} — ${card.title})\n${answer}`);
    assert.doesNotMatch(answer, /Film design style/, "never a later stage than the card");
  }
  const approved = (await ask(project.id, A.A1)).text;
  assert.match(approved, /Story: there is no story draft yet, so nothing is adopted\./);
  assert.match(approved, /No planning step is accepted and current yet\./);
  assert.doesNotMatch(approved, /No Film Pitch acceptance record was read/, "approvals are not the pitch alone");
  const made = (await ask(project.id, A.A4)).text;
  assert.match(made, /0 current opening stills and 0 current clips made across 0 production Shots/);
  assert.match(made, /Concept proofs: A 0, B 0, C 0 completed\./);
  assert.match(made, /0 drawn candidates/);
  for (const text of [A.A11, A.D3, A.D4, "Which opening stills have I approved?"]) assert.doesNotMatch((await ask(project.id, text)).text, LEGACY, text);
  const playhead = await ask(project.id, A.PLAYHEAD);
  assert.match(playhead.text, /This project conversation does not read the Editor's playhead or selection\./);
  assert.match(playhead.text, /This film has no Editor sequence yet/);
  assert.doesNotMatch(playhead.text, LEGACY);
  const length = (await ask(project.id, A.A2b)).text;
  assert.match(length, /The film's target length is 3:00 \(180 seconds\)\./);
  assert.match(length, /No scene timing is planned yet/);
  assert.ok(playhead.conversation.reading.sources.every((row) => row.kind !== "film-step"), "a playhead question reads no step");
  const step = await ask(project.id, A.A5);
  assert.ok(step.conversation.reading.sources.some((row) => row.kind === "film-step" && row.label.includes(filmStepWords(card))), "the step is a named source of the answer");
  assert.equal(typeof step.conversation.reading.timings.filmStepReadMs, "number");
});

test("S1, three story drafts and none adopted: the story answer is the drafts, not the brief; how to revise names the operations", async (context) => {
  offline(context);
  const project = await emptyFilm();
  for (const title of ["First walk", "Second walk", "Third walk"]) await propose(project, title);
  const reading = await readDirectorStory(await store.getProject(project.id));
  const revision = reading.proposal.binding.revision;
  const d2 = (await ask(project.id, A.D2)).text;
  assert.match(d2, new RegExp(`draft ${revision} \\(“Third walk”\\) is the current draft; it is not adopted`));
  assert.ok(!d2.includes(BRIEF), "the brief is not quoted for a question about drafts");
  const d1 = (await ask(project.id, A.D1)).text;
  assert.ok(d1.includes(BRIEF), "a question about the difference quotes the brief");
  assert.ok(d1.includes(`Draft ${revision} says:`) && d1.includes(story("x").outline), "and the draft");
  const how = (await ask(project.id, A.REVISE)).text;
  assert.ok(how.includes(DIRECTOR_OPERATIONS["revise-story"].example), "the revise operation's own words");
  assert.ok(how.includes(DIRECTOR_OPERATIONS["propose-story"].example));
  assert.ok(!how.includes(BRIEF));
});

test("S2, an adopted story with notes accepted and a look drafted: every approval with its version, and the card's step", async (context) => {
  offline(context);
  const f = await adopted(), card = await cardFor(f.project.id);
  const a8 = (await ask(f.project.id, A.A8)).text;
  assert.match(a8, new RegExp(`Story: draft ${f.draft.binding.revision} \\(“Dawn walk”\\) is adopted`));
  assert.ok(a8.includes(`${planningStageName("film-notes")}: version ${f.notes.version} accepted and current.`), a8);
  for (const text of [A.A5, A.A1]) {
    const answer = (await ask(f.project.id, text)).text;
    assert.ok(answer.includes(filmStepWords(card)) && answer.includes(card.title), `${text}\n${answer}`);
  }
  const d2 = (await ask(f.project.id, A.D2)).text;
  assert.match(d2, /is adopted/);
});

test("S4, the brief written after adoption: the adoption lapsed in its owner's words, the notes are out of date in plain words", async (context) => {
  offline(context);
  const f = await adopted();
  await store.updateProject(f.project.id, { brief: "A new brief written after the story was adopted." });
  for (const text of [A.ST2, A.D3]) {
    const answer = (await ask(f.project.id, text)).text;
    assert.ok(answer.includes(directorStoryLapseWords("brief", f.draft.binding.revision)), `${text}\n${answer}`);
    assert.doesNotMatch(answer, /source\.film-|[a-f0-9]{64}/, "no internal reference or digest reaches the artist");
  }
  const d3 = (await ask(f.project.id, A.D3)).text;
  assert.match(d3, new RegExp(`${planningStageName("film-notes")}: accepted version ${f.notes.version}, out of date: [^\\n]*changed since this was made`));
});

test("S4b, only the length changed after adoption: the story stays adopted and the notes stay current", async (context) => {
  offline(context);
  const f = await adopted();
  await store.updateProject(f.project.id, { targetDurationSeconds: 45 });
  const answer = (await ask(f.project.id, A.D3)).text;
  assert.match(answer, new RegExp(`Story: draft ${f.draft.binding.revision} \\(“Dawn walk”\\) is adopted`));
  assert.ok(answer.includes(`${planningStageName("film-notes")}: version ${f.notes.version} accepted and current.`), answer);
  assert.doesNotMatch(answer, /out of date/);
});

/*
 * S6, A FILM WHOSE SHOTS EXIST BEFORE ITS PLANNING RAN (live Director evaluation on deploy 198, 2026-11-24: P1, 40 Shots
 * with uploaded opening stills and no planning). The records answer, read from the card, said "Step 4 of 7 · Shot list —
 * Approve and build. Review and approve the current board, then Build." with no board; the Director's program, which its
 * model and panel read, said "Film notes: ready to run". The owner's rule (2026-11-16, Deep Core): a film that already
 * has Shots is at its production step, never a planning stage that never ran; approve and build is a step only while
 * there is a board. The card, the records answer and the program now name one step.
 */
test("S6, a Film whose Shots exist before its planning ran: the card, the records answer and the program name one production step, never a board it does not have", async (context) => {
  offline(context);
  const { readProgram } = await import("@/lib/director/conversation-server");
  const project = await emptyFilm();
  const shots = [];
  for (let index = 1; index <= 3; index++) {
    const shot = await store.addShot(project.id, { label: `Uploaded opening ${index}`, durationSeconds: 4, prompt: `Opening ${index}.` });
    await store.updateShot(project.id, shot.id, { keyframe: { filename: `${randomUUID()}.png`, subfolder: "records-built-fixture", type: "output" } });
    shots.push(shot);
  }
  const program = async () => readProgram(await store.getProject(project.id), { listCharacters: async () => [], staleSketchPanelIds: async () => [] });
  /* Every Shot has its still and none moves: the production step is Motion. */
  const card = await cardFor(project.id);
  assert.equal(filmStepWords(card), "Step 6 of 7 · Motion");
  assert.doesNotMatch(`${card.title} ${card.body}`, /board|approve/i, "no board to approve or build");
  for (const text of [A.A5, A.A1, "Explain the current step in plain words."]) {
    const answer = (await ask(project.id, text)).text;
    assert.ok(answer.includes(`Where the film is: ${filmStepWords(card)} — ${card.title}`), `${text}: the card's step\n${answer}`);
    assert.doesNotMatch(answer, /Approve and build|approve the current board|Film notes/, text);
  }
  const read = await program();
  assert.deepEqual([read.current.id, read.current.stage], ["motion", card.tab], "the program the Director's model and panel read names the card's step");
  /* Every Shot moves: the step is the cut, Deep Core's own, for which the owner made the rule. */
  for (const shot of shots) await store.updateShot(project.id, shot.id, { clip: { filename: `${randomUUID()}.mp4`, subfolder: "records-built-fixture", type: "output" }, clipRunId: randomUUID(), status: "completed" });
  const edit = await cardFor(project.id);
  assert.equal(filmStepWords(edit), "Step 7 of 7 · Edit");
  assert.ok((await ask(project.id, A.A5)).text.includes(`Where the film is: ${filmStepWords(edit)} — ${edit.title}`));
  assert.deepEqual([(await program()).current.id, (await program()).current.stage], ["cut", edit.tab]);
  /* A planning stage that has run leads again, in the card and the program alike. */
  const raw = words.filmWordsSource(await store.getProject(project.id)), page = pages.filmNotesPages(raw)[0];
  const reading = pages.mergeFilmNotesPages([pages.parseFilmNotesPage({ version: 3, pageId: page.pageId, headings: [], narratives: ["L1"], dialogue: [], durations: [], ambiguities: [] }, page, raw)], raw);
  artifacts.createPlanningDraft({ projectId: project.id, kind: "film.notes", key: "", schemaVersion: 1, passVersion: "film-notes@4", origin: "brain",
    inputs: { [FILM_SOURCE_REFS.words]: reading.notes.sourceSha256 }, content: reading });
  const notes = await cardFor(project.id);
  assert.equal(notes.stage, "film-notes", "a draft of the story breakdown is the card's step");
  assert.equal((await program()).current.id, "brief", "and the program's");
});

/* ── S3 and S5: planned places, a scene timing, and the views step, as the stage table and the card read them. ── */
const sha = (content) => planningSha(planningJsonValue(content));
function version(projectId, id, kind, key, number, status, content) {
  return { id, projectId, kind, key, version: number, schemaVersion: 1, passVersion: "fixture", inputs: {}, inputsSha: planningInputsSha({}), content, contentSha: sha(content),
    findings: [], metrics: {}, origin: "brain", model: "fixture", roomPassId: null, planningJobId: null, status, locked: false, stale: false,
    decidedBy: status === "accepted" ? "fixture-artist" : null, decisionId: null, createdAt: "2026-11-23T10:00:00.000Z", decidedAt: status === "accepted" ? "2026-11-23T10:01:00.000Z" : null };
}
const keyRow = (fields) => ({ key: "", status: "ready", acceptedId: null, acceptedVersion: null, acceptedOrigin: null, draftIds: [], locked: false, stale: false, staleReasons: [],
  staleSummary: [], findingCounts: { accepted: 0, drafts: 0 }, missingInputs: null, missingSummary: null, inputsError: null, orphaned: false, chosen: null, jobs: [], ...fields });
const stageRow = (stage, kind, keys) => ({ stage, kind, applicable: true, passVersion: "1", schemaVersion: 1, order: null, keyed: stage === "film-design-place", choosable: false, keysError: null, keys });
const accepted = (row) => keyRow({ key: row.key, status: "accepted", acceptedId: row.id, acceptedVersion: row.version });

function plannedFilm() {
  const project = { ...mkProject([]), id: `planned-${randomUUID()}`, name: "Bandwidth at the lake", kind: "visual", song: null, targetDurationSeconds: 30,
    locationDescriptors: { "loc-lake": { name: "Wheat and Lake", description: "A field running down to a lake." } } };
  const look = { ...filmLookFixture("scene-one"), chosen: "A" };
  look.pitches[0].places = [...look.pitches[0].places, { id: "stone-farmhouse", name: "Stone Farmhouse", oneLine: "A stone farmhouse.", kind: "built", timeOfDay: "dawn", paletteGroup: "warm" },
    { id: "lake-jetty", name: "Lake Jetty", oneLine: "A wooden jetty.", kind: "natural", timeOfDay: "dusk", paletteGroup: "warm" },
    { id: "golden-wheat-field", name: "Golden Wheat Field", oneLine: "A wheat field.", kind: "natural", timeOfDay: "dawn", paletteGroup: "warm" }];
  assert.equal(parseFilmLookV1(look).ok, true, "the fixture look is a real look");
  const rows = {
    look: version(project.id, "look-a", "film.look", "", 2, "accepted", look),
    style: version(project.id, "style-1", "film.design.style", "", 2, "accepted", { styleName: "Quiet" }),
    cast: version(project.id, "cast-1", "film.design.presence", "", 1, "accepted", { embodiment: "human", people: [], nonPerson: [] }),
    jetty: version(project.id, "place-jetty", "film.design.place", "lake-jetty", 4, "accepted", { ...filmPlaceFixture(), id: "lake-jetty", name: "Lake Jetty", timeOfDay: "dusk", locationId: "loc-lake", setting: "exterior" }),
    farm: version(project.id, "place-farm", "film.design.place", "stone-farmhouse", 2, "draft", { ...filmPlaceFixture(), id: "stone-farmhouse", name: "Stone Farmhouse", timeOfDay: "dawn", locationId: "loc-lake" }),
    scenes: version(project.id, "scenes-1", "film.scenes", "", 1, "accepted", { version: 1, clock: { fps: 24 }, totalFrames: 720, target: { durationFrames: 720 },
      scenes: [{ sceneId: "scene-one", sceneNumber: 1, startFrame: 0, durationFrames: 720, intention: "She walks to the jetty.", timing: { origin: "proposed", reason: "" },
        slots: Array.from({ length: 7 }, (_, at) => ({ durationFrames: at === 6 ? 720 - 6 * 103 : 103, placeId: "lake-jetty", intention: "She walks." })) }] }),
  };
  const stages = [stageRow("film-notes", "film.notes", [keyRow({ status: "accepted", acceptedId: "notes-1", acceptedVersion: 1 })]),
    stageRow("film-look", "film.look", [accepted(rows.look)]), stageRow("film-design-style", "film.design.style", [accepted(rows.style)]),
    stageRow("film-design-presence", "film.design.presence", [accepted(rows.cast)]),
    stageRow("film-design-place", "film.design.place", [accepted(rows.jetty), keyRow({ key: "stone-farmhouse", status: "draft", draftIds: [rows.farm.id] }),
      keyRow({ key: "golden-wheat-field", status: "waiting-upstream", missingSummary: "the Film style" })]),
    stageRow("film-scenes", "film.scenes", [accepted(rows.scenes)])];
  const snapshot = { messages: [], question: null, summary: "", state: { planningStages: stages, artifacts: Object.values(rows), proofs: [], proofAuthorizations: [], preference: null, error: null,
    story: { sourceSha: "e".repeat(64), proposal: null, adoption: null, adoptedProposal: null, stale: false }, assets: null } };
  return { project, snapshot, rows };
}

test("S3, planned places and a scene timing: every place with its state, time of day and library picture by name; the plan's length", () => {
  const f = plannedFilm(), facts = readDirectorFacts(f.project, f.snapshot);
  const places = renderDirectorFacts(facts, directorFactRequest(A.A9));
  assert.match(places, /- Lake Jetty: accepted, version 4; time of day: dusk; outdoors; library picture: Wheat and Lake\./);
  assert.match(places, /- Stone Farmhouse: draft version 2, waiting for your review; time of day: dawn; library picture: Wheat and Lake\./);
  assert.match(places, /- Golden Wheat Field: waiting for the Film style\./);
  assert.doesNotMatch(places, /loc-lake/, "a library picture is named, never shown by its id");
  assert.equal(renderDirectorFacts(facts, directorFactRequest(A.A11)).includes("- Golden Wheat Field: waiting"), true, "what is still to come");
  const length = renderDirectorFacts(facts, directorFactRequest(A.A14));
  assert.match(length, /The film's target length is 0:30 \(30 seconds\)\./);
  assert.match(length, /Scene timing version 1 \(accepted\): 1 scene, 7 planned shots\./);
  assert.match(length, /The scenes run 0:30 in all, your film's target\./);
  const approvals = renderDirectorFacts(facts, directorFactRequest(A.A8));
  for (const [stage, row] of [["film-look", f.rows.look], ["film-design-style", f.rows.style], ["film-design-presence", f.rows.cast], ["film-scenes", f.rows.scenes]]) {
    assert.ok(approvals.includes(`${planningStageName(stage)}${stage === "film-look" ? "" : ""}: version ${row.version} accepted and current`), `${stage}\n${approvals}`);
  }
  assert.match(approvals, /: version 2 accepted and current \(look A\)\./);
  assert.match(approvals, /· Lake Jetty: version 4 accepted and current\./);
  const dawn = renderDirectorFacts(facts, directorFactRequest(A.D5));
  assert.match(dawn, /Lake Jetty: [^\n]*time of day: dusk/, "each place's time of day, for the artist to compare with the story's");
});

/* The views step from the FR1 fixtures: the card's GPU press, read through the conversation with the reader's own deps. */
const ANGLES = { version: 1, places: [{ placeId: "lake-jetty", recommended: { shots: 7, views: 3, why: "she walks the jetty" }, angles: [
  { id: "lake-jetty:1", kind: "side", toward: "mooring post", from: "left", facetId: null, why: "She reaches the end.", instruction: "…" }] }] };
const lane = (offered = true) => ({ offered, label: "", packageId: null, revisionId: null, refusal: offered ? null : "no" });
const ref = (name) => ({ filename: name, subfolder: "location-library", type: "output" });
const viewsReading = { locationId: "loc-lake", name: "Wheat and Lake", wide: ref("wide.png"), words: ["mooring post"], coverage: [], drawings: [], pendingPicks: 0, pendingUnpicks: 0,
  waitingForGpu: false, progress: null, angles: [], lanes: { edit: lane(), draw: lane() } };

test("S5, the views step: the next step names the card's GPU press and its cost, and the GPU question is not the host's", async () => {
  const f = plannedFilm();
  const anglesRow = version(f.project.id, "angles-1", "film.design.angles", "", 1, "accepted", ANGLES);
  /* Everything before the views accepted, the timing not yet run: the views lead, as in tests/film-angle-pictures.test.mjs. */
  const before = f.snapshot.state.planningStages.filter((row) => !["film-design-place", "film-scenes"].includes(row.stage));
  const snapshot = { ...f.snapshot, state: { ...f.snapshot.state, artifacts: [...f.snapshot.state.artifacts.filter((row) => row.kind !== "film.scenes" && row.id !== f.rows.farm.id), anglesRow],
    planningStages: [...before, stageRow("film-design-place", "film.design.place", [accepted(f.rows.jetty)]), stageRow("film-design-props", "film.design.props", [keyRow({ status: "accepted", acceptedId: "props", acceptedVersion: 1 })]),
      stageRow("film-design-angles", "film.design.angles", [accepted(anglesRow)]), stageRow("film-scenes", "film.scenes", [keyRow({ status: "ready" })])] } };
  const filmStep = (project, read) => readDirectorFilmStep(project, read, { listCharacters: async () => [], staleSketchPanelIds: async () => [], readAngles: async () => viewsReading });
  const answer = await answerDirectorConversation({ project: f.project, text: A.A12, focusShot: null, turns: [], fieldSummary: "", production: snapshot },
    { health: async () => { throw new Error("no model"); }, listCharacters: async () => [], staleSketchPanelIds: async () => [], filmStep });
  assert.equal(answer.source, "facts");
  assert.match(answer.text, /Where the film is: Step 3 of 7 · Cast and places — Draw more angles of your places\./);
  assert.match(answer.text, /Its button, on Cast and places: “Yes, draw them · GPU[^”]*”\. It draws on the GPU\./);
  assert.doesNotMatch(answer.text, /Current host profile/, "the GPU question is the press's cost, not the host profile");
});

/*
 * The open question's next stage (review, 2026-11-23). The Director's question is the jetty place, just accepted, while
 * the farmhouse is a draft and the wheat field waits: the places are still the step, as the card keeps them. The answer
 * named the stage after the places instead, here the scene timing the artist had already accepted.
 */
test("with a question open, the next planning stage is never an accepted one, and never past places still open", () => {
  const f = plannedFilm();
  const question = { binding: { projectId: f.project.id, stage: "film-design-place", key: "lake-jetty", artifactId: f.rows.jetty.id, artifactVersion: 4,
    contentSha: f.rows.jetty.contentSha, inputsSha: f.rows.jetty.inputsSha }, status: "accepted", blocked: false, options: [], allowedCommands: [] };
  const step = { phase: "review", stage: "film-design-place", tab: "references", step: { number: 3, of: 7, name: "Cast and places" }, title: "Review the Stone Farmhouse", body: "",
    lines: [], primary: null, canChange: true, since: null, holdsQuestion: false };
  const facts = readDirectorFacts(f.project, { ...f.snapshot, question });
  const text = renderDirectorFacts(facts, directorFactRequest(A.A5), null, { film: { step, question, program: null, placeViews: null, error: null, readMs: 0 } });
  assert.match(text, /Where the film is: Step 3 of 7 · Cast and places — Review the Stone Farmhouse\./);
  /* The step by its card name (plain names, 2026-11-24), as the card says it. */
  assert.ok(!new RegExp(`next planning stage[^.]* is ${planningStageName("film-scenes")}`).test(text), "the scene timing is accepted already");
  assert.ok(text.includes(`The next planning stage is ${planningStageName("film-design-place")}.`), "other places are still open");
  const alone = { ...f.snapshot, question, state: { ...f.snapshot.state, planningStages: f.snapshot.state.planningStages.map(row => row.stage !== "film-design-place" ? row
    : { ...row, keys: row.keys.filter(key => key.key === "lake-jetty") }) } };
  const last = renderDirectorFacts(readDirectorFacts(f.project, alone), directorFactRequest(A.A5), null, { film: { step, question, program: null, placeViews: null, error: null, readMs: 0 } });
  assert.doesNotMatch(last, /next planning stage/, "with every later stage accepted, no next stage is invented");
});

test("the card's other offers reach the answer: a failed later pass, the held review and its Accept anyway", () => {
  const f = plannedFilm(), facts = readDirectorFacts(f.project, f.snapshot);
  const review = { phase: "needs-change", stage: "film-shots", tab: "board", step: { number: 4, of: 7, name: "Shot list" }, title: "Shot list needs a change", body: "One shot names a place the film does not have.",
    lines: [], primary: { label: "Fix these with the Director", action: { kind: "director-fix", note: "x" } }, canChange: true, since: null, holdsQuestion: true,
    acceptAnyway: { stage: "film-shots", artifactId: "shots-1", blocks: 1 } };
  const step = { phase: "start", stage: "film-design-angles", tab: "references", step: { number: 3, of: 7, name: "Cast and places" }, title: "Draw more angles of your places", body: "", lines: [],
    primary: { label: "Yes, draw them · GPU · 1 still · about 80 s", action: { kind: "draw-angles", draws: [] } }, canChange: false, since: null,
    alsoFailed: [{ line: "Scene timing didn't finish: No usable answer.", press: { label: "Try again", action: { kind: "run", stage: "film-scenes", key: "", fresh: true } } }],
    alsoReview: review };
  const text = renderDirectorFacts(facts, directorFactRequest(A.A13), null, { film: { step, question: null, program: null, placeViews: null, error: null, readMs: 0 } });
  assert.match(text, /Scene timing didn't finish: No usable answer\. Its button: “Try again”\./);
  assert.match(text, /Also waiting for your review on the card: Shot list needs a change\. One shot names a place the film does not have\. Its button, on Shot list: “Fix these with the Director”\./);
  assert.match(text, /It also offers “Accept anyway…”, over its 1 blocking finding\./);
  assert.match(filmStoryStep().title, /story/i);
});

/*
 * A13 ("Can I skip drawing the location views and go straight to the board?") with the views open and a blocked shot list
 * (wave 2 PT3, the critic's FR3 resolution): the answer reads the card's own step, which now holds the shot list beside the
 * views, and names it with every press it offers there.
 */
test("A13 with the views open names the review the card holds beside them, and its presses, from the card's own step", async () => {
  const { filmNextStep } = await import("@/lib/director/film-next-step");
  const f = plannedFilm(), facts = readDirectorFacts(f.project, f.snapshot);
  const k = (fields) => ({ key: "", status: "accepted", acceptedId: "x", acceptedVersion: 1, draftIds: [], locked: false, stale: false, staleReasons: [], orphaned: false, jobs: [], ...fields });
  const stages = ["film-notes", "film-look", "film-design-style", "film-design-presence", "film-design-place", "film-design-props", "film-design-angles", "film-scenes", "film-blocking"]
    .map((stage) => ({ stage, applicable: true, kind: stage, keyed: false, keysError: null, keys: [k({ acceptedId: `${stage}-a` })] }));
  stages.push({ stage: "film-shots", applicable: true, kind: "film-shots", keyed: true, keysError: null, keys: [k({ key: "scene-1", status: "draft", acceptedId: null, acceptedVersion: null, draftIds: ["shots-2"] })] });
  const blocker = "In shot 5, Bandwidth is in frame at “path”, which set-up 2C does not see.";
  const question = { binding: { messageId: "q", projectId: f.project.id, stage: "film-shots", key: "scene-1", artifactId: "shots-2", artifactVersion: 2, contentSha: "a".repeat(64), inputsSha: "b".repeat(64) },
    options: [{ value: "accept", label: "Accept", detail: "", blockers: [blocker] }], blocked: true, status: "draft", allowedCommands: ["request-correction"] };
  const views = [{ placeKey: "lake-jetty", placeName: "Lake Jetty", locationId: "loc-j", recommended: null, suggested: 1, inFilm: 0, drawing: 0, toPick: 0, note: null, state: "draw",
    suggestions: [{ id: "s1", kind: "side", label: "Side", toward: "dock", from: "left", why: "", drawn: 0 }] }];
  const step = filmNextStep({ stages, question, questionFindings: [{ severity: "block", code: "CONT-PRESENT", path: "shots[4]", message: blocker }], tab: "references", placeViews: views });
  assert.equal(step.stage, "film-design-angles", "the views are the step");
  const text = renderDirectorFacts(facts, directorFactRequest(A.A13), null, { film: { step, question, program: null, placeViews: views, error: null, readMs: 0 } });
  assert.match(text, /Also waiting for your review on the card: Shot list needs a small fix\./);
  assert.match(text, /It also offers “Change something”, to ask the Director for a change in your words\./);
  assert.match(text, /It also offers “Accept anyway…”, over its 1 blocking finding\./);
});

/*
 * THE CARD, THE PROGRAM AND THE RECORDS ANSWER NAME ONE STEP, IN EVERY STATE (review of the live Director evaluation,
 * 2026-11-24). The card's walk stopped earlier than the program's mirror of it (a pass at work, a press kept for its
 * picture, the cast the look needs, the places' views) and the program stopped earlier than the card (an invalid Film
 * clock), so one named a planning step and the other production. Both now read the card's one decision
 * (`filmCardGoesToProduction`), which sends only a Film that never entered planning to production: a film being planned
 * with a Shot added (the header's "Add shot", offered at any stage) keeps its cast and views steps (second review). Each
 * state is built as the stage table and the snapshot read it; the card is read by the server's own reader
 * (`readDirectorFilmStep`), the program by the conversation's (`readProgram`, which the model's pack and the scripted
 * guidance read), the answer by the conversation's records path.
 */
test("every state: the card's step, the program's current step and the records answer agree, Shots or none, planned or not", async () => {
  const { readProgram } = await import("@/lib/director/conversation-server");
  const { FILM_STAGE_WORDS } = await import("@/lib/director/film-next-step");
  const { FILM_PLANNING_ORDER } = await import("@/lib/director/film-walk");
  assert.deepEqual(Object.keys(FILM_STAGE_WORDS), FILM_PLANNING_ORDER, "the shared walk walks the card's own stages, in its order");
  const ORDER = ["film-notes", "film-look", "film-design-style", "film-design-presence", "film-design-place", "film-design-props", "film-design-angles", "film-scenes", "film-blocking", "film-shots"];
  const KIND = { "film-notes": "film.notes", "film-look": "film.look", "film-design-style": "film.design.style", "film-design-presence": "film.design.presence",
    "film-design-place": "film.design.place", "film-design-props": "film.design.props", "film-design-angles": "film.design.angles", "film-scenes": "film.scenes",
    "film-blocking": "film.blocking", "film-shots": "film.shots" };
  const unrun = (stage) => stageRow(stage, KIND[stage], [keyRow({ status: "ready" })]);
  const done = (stage) => stageRow(stage, KIND[stage], [keyRow({ status: "accepted", acceptedId: `${stage}-1`, acceptedVersion: 1 })]);
  const table = (rows = {}) => ORDER.map((stage) => rows[stage] ?? unrun(stage));
  const upTo = (last, rows = {}) => table({ ...Object.fromEntries(ORDER.slice(0, ORDER.indexOf(last) + 1).map((stage) => [stage, done(stage)])), ...rows });
  const still = (name) => ({ filename: `${name}.png`, subfolder: "walk-fixture", type: "output" });
  const shots = (count, fields = () => ({})) => Array.from({ length: count }, (_, at) => mkShot({ id: `walk-shot-${at}`, index: at, label: `Shot ${at + 1}`, keyframe: still(`k${at}`), ...fields(at) }));
  const story = { sourceSha: "e".repeat(64), proposal: null, adoption: null, adoptedProposal: null, stale: false };
  const film = (name, fields = {}) => {
    const project = { ...mkProject(fields.shots ?? []), id: `walk-${name}-${randomUUID()}`, name, kind: "visual", song: null, brief: "She walks to the lake.", targetDurationSeconds: 30,
      storyboardBoard: null, ...fields.project };
    const artifacts = (fields.artifacts ?? []).map((row) => ({ ...row, projectId: project.id }));
    const stages = (fields.stages ?? table()).map((row) => ({ ...row, keys: row.keys.map((key) => ({ ...key, jobs: key.jobs.map((job) => ({ ...job, projectId: project.id })) })) }));
    const snapshot = { messages: [], question: null, summary: "", state: { planningStages: stages, artifacts, proofs: [], proofAuthorizations: [], preference: null, error: null, story,
      assets: fields.assets ?? null } };
    return { name, project, snapshot, stages, views: fields.views ?? null };
  };
  /* The cast the chosen look needs: one new person, not yet in the library. */
  const lookWithNeed = { version: 1, chosen: "A", pitches: [{ letter: "A", title: "Lake", cast: [{ needs: "a new woman who rows the boat", why: "she meets Bandwidth at the jetty" }], places: [] }] };
  const castRows = { "film-look": stageRow("film-look", "film.look", [keyRow({ status: "accepted", acceptedId: "look-need", acceptedVersion: 1 })]) };
  const castArtifacts = [version("walk", "look-need", "film.look", "", 1, "accepted", lookWithNeed)];
  /* The views: everything through the angles accepted, the timing never run, a place's views still open. */
  const p = plannedFilm(), anglesRow = version(p.project.id, "angles-1", "film.design.angles", "", 1, "accepted", ANGLES);
  const viewsStages = upTo("film-design-angles", { "film-design-place": stageRow("film-design-place", "film.design.place", [accepted(p.rows.jetty)]) });
  const kept = { for: "listing", requestedAt: "2026-11-24T10:00:00.000Z", words: "Listing what Hall's picture shows…", placeNames: ["Hall"], what: "refresh" };
  const states = [
    { want: ["Step 1 of 7 · Story", "brief"], ...film("no Shots") },
    { want: ["Step 6 of 7 · Motion", "motion"], ...film("Shots, no planning", { shots: shots(3) }) },
    { want: ["Step 2 of 7 · Look", "style"], ...film("partial planning", { shots: shots(3), stages: upTo("film-notes", {
      "film-look": stageRow("film-look", "film.look", [keyRow({ status: "draft", draftIds: ["look-2"] })]) }) }) },
    { want: ["Step 1 of 7 · Story", "brief"], ...film("a pass at work", { shots: shots(3), stages: table({
      "film-notes": stageRow("film-notes", "film.notes", [keyRow({ status: "queued", jobs: [{ id: "walk-job", stage: "film-notes", key: "", status: "queued", createdAt: "2026-11-24T10:00:00.000Z" }] })]) }) }) },
    { want: ["Step 3 of 7 · Cast and places", "refs"], ...film("a press kept for its picture", { shots: shots(3), stages: upTo("film-design-presence", {
      "film-design-place": stageRow("film-design-place", "film.design.place", [keyRow({ key: "hall", status: "ready", waitingRun: kept })]) }) }) },
    /* A film being planned, one Shot added: its planning leads, the cast and the views as before. */
    { want: ["Step 3 of 7 · Cast and places", "refs"], cardStage: "film-design-presence", ...film("being planned, one Shot added: the cast the look needs", { shots: shots(1),
      stages: upTo("film-design-style", castRows), artifacts: castArtifacts }) },
    { want: ["Step 3 of 7 · Cast and places", "refs"], cardStage: "film-design-presence", ...film("being planned, one Shot added: the cast's making begun", { shots: shots(1),
      stages: upTo("film-design-style", castRows), artifacts: castArtifacts, assets: { phaseId: "walk-phase", error: null, cards: [], variants: [], castNeeds: [], binding: null } }) },
    /*
     * The views: the card's own step on Cast and places, and the records answer with it. The program has no views step (its
     * cast-and-places step is done once the angles are accepted), so it names the next planning step, on Board: a planning
     * step, never production.
     */
    { want: ["Step 3 of 7 · Cast and places", "shots"], cardStage: "film-design-angles", programTab: "board", ...film("being planned, one Shot added: the places' views", { shots: shots(1),
      stages: viewsStages, artifacts: [p.rows.look, p.rows.style, p.rows.cast, p.rows.jetty, anglesRow], views: viewsReading, project: { locationDescriptors: p.project.locationDescriptors } }) },
    { want: ["Step 6 of 7 · Motion", "motion"], ...film("an invalid clock", { shots: shots(3), project: { targetDurationSeconds: 5 } }) },
    { want: ["Step 4 of 7 · Shot list", "approve"], ...film("a board with panels", { shots: shots(3), project: { storyboardBoard: { version: 1, id: "walk-board", title: "Board", createdAt: "2026-11-24T10:00:00.000Z", updatedAt: "2026-11-24T10:00:00.000Z",
      panels: [{ id: "walk-panel-1", order: 0, sceneNumber: 1, beat: "She walks.", sketchPrompt: "a frame", seed: 1, camera: "static", subjectArrows: [], art: null, artRunId: null, lastRunId: null,
        renderError: null, createdAt: "2026-11-24T10:00:00.000Z", updatedAt: "2026-11-24T10:00:00.000Z" }] } } }) },
    { want: ["Step 7 of 7 · Edit", "cut"], ...film("stills, clips and a cut", { shots: shots(3, (at) => ({ clip: still(`c${at}`), clipRunId: `walk-clip-${at}`, status: "approved" })),
      project: { finalCut: { filename: "walk-master.mp4", subfolder: "walk-fixture", type: "output" } } }) },
    { want: [null, null], ...film("the cut kept", { shots: shots(3, (at) => ({ clip: still(`c${at}`), clipRunId: `walk-clip-${at}`, status: "approved" })),
      project: { finalCut: { filename: "walk-master.mp4", subfolder: "walk-fixture", type: "output" }, finalCutApproved: true } }) },
  ];
  for (const state of states) {
    const filmStep = (project, read) => readDirectorFilmStep(project, read, { listCharacters: async () => [], staleSketchPanelIds: async () => [],
      planningBuild: async () => ({ outcome: "none" }), readAngles: async () => state.views });
    const card = (await filmStep(state.project, state.snapshot)).step;
    const program = await readProgram(state.project, { listCharacters: async () => [], staleSketchPanelIds: async () => [],
      planningTable: async () => ({ body: { stages: state.stages } }), planningBuild: async () => ({ outcome: "none" }) });
    assert.deepEqual([card ? filmStepWords(card) : null, program.current?.id ?? null], state.want, `${state.name}: the card's step and the program's`);
    if (state.programTab) assert.equal(program.current.stage, state.programTab, `${state.name}: the program's planning step`);
    else assert.equal(card?.tab ?? null, program.current?.stage ?? null, `${state.name}: the card and the program are on one tab`);
    if (state.cardStage) assert.equal(card.stage, state.cardStage, `${state.name}: the card's own planning step`);
    const answer = await answerDirectorConversation({ project: state.project, text: A.A5, focusShot: null, turns: [], fieldSummary: "", production: state.snapshot },
      { health: async () => { throw new Error("no model"); }, listCharacters: async () => [], staleSketchPanelIds: async () => [], filmStep });
    assert.equal(answer.source, "facts", state.name);
    if (card) assert.ok(answer.text.includes(`Where the film is: ${filmStepWords(card)} — ${card.title}`), `${state.name}: the records answer names the card's step\n${answer.text}`);
    else assert.doesNotMatch(answer.text, /Where the film is/, `${state.name}: no step, none said`);
    if (program.current?.id === "motion" || program.current?.id === "cut") assert.doesNotMatch(answer.text, /Approve and build|approve the current board|Film notes/, state.name);
  }
});
