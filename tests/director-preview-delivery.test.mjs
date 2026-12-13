/**
 * S1 DELIVERY (docs/DIRECTOR_FOUNDATION.md "Delivery" and "Checker coverage"; ported from S1′'s
 * tests/director-preview-delivery.test.mjs, its mechanism kept and its sentence rules dropped).
 *
 * No model text is shown before the turn's checks finish: while an answer streams, every read a client can make carries
 * progress (phases and counts) and no word of it; a record written before that rule cannot resurface its provisional text
 * through GET, the ledger, the trace, a replay or a retry; a Room Pass read returns a Director turn's raw answer only when
 * the turn delivered it as written, and the raw answer stays whole in the Room Pass record, the audit record. And the one
 * claim checker (`validateDirectorFactClaims`) reads the header chat's reply against the full recorded-claims set before
 * any of it is emitted or stored.
 *
 * Every test runs the real route, stores and readers on an isolated database; the model is a streamed fixture.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { register } from "node:module";

process.env.BRAIN_URL = "http://brain.test";

const store = await import("@/lib/projects/store");
const { POST, GET } = await import("@/app/api/projects/[projectId]/director/route");
const { GET: readPasses } = await import("@/app/api/projects/[projectId]/room-passes/route");
const artifacts = await import("@/lib/projects/planning/artifact-store");
const { filmWordsSource } = await import("@/lib/projects/planning/film-sources");
const { filmNotesPages, parseFilmNotesPage, mergeFilmNotesPages, FILM_NOTES_PAGE_CHARS } = await import("@/lib/projects/planning/film-notes");
const { readLedger } = await import("@/lib/director/service");
const { recentTraceReceipts, emitTrace } = await import("@/lib/trace/runtime");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { filmUnmadeCallText, filmUnmadeEvidence } = await import("@/lib/film/unmade-view-server");
const { appendDirectorMessage, readDirectorMessages } = await import("@/lib/projects/director");
const { executeDirectorStoryCommand, directorStorySourceSha } = await import("@/lib/director/story-development-server");
const { POST: badgeChat } = await import("@/app/api/director/chat/route");
/* GET /api/director imports "next/server" bare, as the app does; resolve it as the other director route tests do. */
register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);
const { GET: readDirector } = await import("@/app/api/director/route");

const post = body => new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/* A Film past its first idea: a brief and a Film notes version waiting for the artist (a planning draft, never accepted). */
async function notesFilm() {
  const created = await store.createProject({ name: `S1 delivery ${randomUUID()}`, kind: "visual", castPolicy: "single", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { brief: "She walks from the farmhouse to the jetty at dawn and watches the still water." });
  const project = await store.getProject(created.id), words = filmWordsSource(project);
  const reading = mergeFilmNotesPages(filmNotesPages(words).map(page => parseFilmNotesPage({ version: 3, pageId: page.pageId,
    headings: [], narratives: ["L1"], dialogue: [], durations: [], ambiguities: [] }, page, words)), words, FILM_NOTES_PAGE_CHARS);
  const draft = artifacts.createPlanningDraft({ projectId: created.id, key: "", schemaVersion: 1, origin: "brain", model: "fixture-planner-35b",
    kind: "film.notes", passVersion: "film-notes@4", inputs: { "source.film-words:": reading.notes.sourceSha256 }, content: reading });
  return { id: created.id, draft, context: { params: Promise.resolve({ projectId: created.id }) } };
}

/* The brain, streamed a word at a time; `between` runs after each piece has been read and before the next is sent. */
function streamingBrain(context, answers, between = async () => {}) {
  const seen = { completions: 0 };
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const href = String(url);
    if (!href.startsWith("http://brain.test/")) return new Response("unavailable", { status: 503 });
    if (href.endsWith("/health")) return Response.json({ status: "ok" });
    if (href.endsWith("/props")) return Response.json({ default_generation_settings: { n_ctx: 16_384 }, model_path: "/models/fixture-chat-4b.gguf" });
    if (href.endsWith("/tokenize")) return Response.json({ tokens: new Array(Math.ceil(JSON.parse(init.body).content.length / 4)).fill(1) });
    if (href.endsWith("/v1/chat/completions")) {
      const answer = answers[Math.min(seen.completions++, answers.length - 1)];
      if (answer === null) return new Response("the brain fell over", { status: 500 });
      const pieces = answer.split(/(?<=\s)/), encoder = new TextEncoder();
      let at = 0;
      return new Response(new ReadableStream({
        async pull(controller) {
          if (at > 0) await between(at);
          if (at < pieces.length) { controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: pieces[at++] } }] })}\n\n`)); return; }
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`));
          controller.close();
        },
      }), { headers: { "content-type": "text/event-stream" } });
    }
    throw new Error(`unexpected brain request ${href}`);
  });
  return seen;
}

/*
 * EVERY READ SURFACE OF A DIRECTOR TURN, each read the way a client reads it: the conversation GET (its messages, their
 * readings and the live execution record), the Director ledger (`GET /api/director`: the request row and the room-pass
 * row), the trace (the conversation's progress events and the room-pass event), the Room Pass read (`GET …/room-passes`,
 * the chat's "What the Director read"), and the Film's unmade view (its pass evidence and each call's words on expand).
 */
async function everythingReadable(film) {
  const conversation = await (await GET(new Request("http://sandbox/api"), film.context)).json();
  const passes = (await (await readPasses(new Request("http://sandbox/api?limit=200"), film.context)).json()).passes;
  const unmade = await filmUnmadeEvidence(film.id);
  const words = await Promise.all(passes.map(row => filmUnmadeCallText(film.id, row.id, "answer")));
  const director = await (await readDirector({ nextUrl: new URL(`http://sandbox/api/director?projectId=${film.id}`) })).json();
  const surfaces = { conversation: JSON.stringify(conversation), ledger: JSON.stringify(readLedger(120, film.id)), director: JSON.stringify(director.ledger),
    trace: JSON.stringify(recentTraceReceipts(200, { projectId: film.id })), roomPasses: JSON.stringify(passes), unmade: JSON.stringify([unmade, words]) };
  return { conversation, passes, surfaces, text: Object.values(surfaces).join("\n") };
}
/* The surfaces a pattern reaches, by name: [] when none does. */
const reaching = (read, pattern) => Object.entries(read.surfaces).filter(([, text]) => pattern.test(text)).map(([name]) => name);
const auditAnswer = passId => cockpitDb().prepare("SELECT answer_text FROM room_passes WHERE pass_id = ? ORDER BY call_index").all(passId).map(row => row.answer_text);
const requestRow = (film, requestId) => cockpitDb().prepare("SELECT id, action_json FROM director_ledger WHERE project_id = ? AND kind = 'project-conversation-request' AND action_json LIKE ?")
  .get(film.id, `%${requestId}%`);

test("while a model answer streams, every read shows progress and no word of it; a withheld answer leaves no word anywhere a client reads, only in the room-pass audit", async context => {
  const film = await notesFilm(), requestId = `s1-${randomUUID()}`;
  /* Withheld by the existing checker (system-voice: a model reply may not speak as the records); no new rule is involved. */
  const said = "From the current project records: I have queued the stills for every Shot and accepted the Film Notes on your behalf, so the board is now complete.";
  const during = [];
  streamingBrain(context, [said], async () => { during.push(await everythingReadable(film)); });
  const response = await POST(post({ text: "Suggest how the dawn should feel at the jetty.", shotId: null, requestId }), film.context);
  assert.equal(response.status, 200);
  const message = (await response.json()).assistantMessage;
  assert.ok(during.length > 5, "reads were made while the answer streamed");
  assert.deepEqual([...new Set(during.flatMap(row => reaching(row, /queued the stills|on your behalf|board is now complete/)))], [], "no word of the forming answer is readable anywhere");
  assert.ok(during.some(row => row.conversation.state.execution?.phase === "generating" && row.conversation.state.execution.answerChars > 0),
    "progress is shown while it forms: the phase and how much has arrived");
  assert.ok(during.every(row => !row.conversation.state.execution || row.conversation.state.execution.answerPreview === ""));
  assert.equal(message.conversation.reading.provenance.delivery.delivered, false);
  assert.ok(message.conversation.reading.provenance.delivery.withheldBy.includes("system-voice"));
  assert.doesNotMatch(message.text, /queued the stills|on your behalf/);
  const after = await everythingReadable(film);
  assert.deepEqual(reaching(after, /queued the stills|on your behalf|board is now complete/), [], "no surface carries any of it once withheld");
  assert.equal(after.conversation.state.execution.phase, "complete");
  assert.equal(after.conversation.state.execution.answerPreview, "");
  assert.doesNotMatch(requestRow(film, requestId).action_json, /queued the stills/, "the request's own record holds none of it");
  /* The raw rejected answer stays in the one audit record that already keeps every call whole, and is read back by no surface. */
  const passes = (await (await readPasses(new Request(`http://sandbox/api?passId=${encodeURIComponent(message.roomPassId)}`), film.context)).json()).passes;
  assert.deepEqual(passes.map(row => [row.answer, row.answerHeld]), [[null, "withheld"]], "the Room Pass read holds it back and says why");
  assert.deepEqual(auditAnswer(message.roomPassId), [said], "the Room Pass record keeps it whole");
});

test("a record written before the rule cannot resurface its provisional text through GET, the ledger, the trace, a replay or a retry; the stored row is not rewritten", async context => {
  const film = await notesFilm(), done = `s1-done-${randomUUID()}`, failed = `s1-failed-${randomUUID()}`, LEGACY = "Legacy provisional words that were never checked";
  streamingBrain(context, ["A slower dawn would let the water settle before she arrives.", null, "Hold the jetty a beat longer so the stillness reads."]);
  assert.equal((await POST(post({ text: "How should the dawn feel?", shotId: null, requestId: done }), film.context)).status, 200);
  const failedFirst = await (await POST(post({ text: "And the jetty?", shotId: null, requestId: failed }), film.context)).json();
  assert.equal(failedFirst.assistantMessage.conversation.reading.status, "failed");
  /* What the earlier code left behind: the provisional words in the execution, an attempt's, the stored response's, and a trace. */
  for (const requestId of [done, failed]) {
    const row = requestRow(film, requestId), record = JSON.parse(row.action_json);
    const execution = { ...record.execution, answerPreview: LEGACY };
    const legacy = { ...record, execution, attempts: [{ attempt: 0, response: { conversation: { state: { execution } } }, execution }],
      response: { ...record.response, conversation: { ...record.response?.conversation, state: { ...record.response?.conversation?.state, execution } } } };
    cockpitDb().prepare("UPDATE director_ledger SET action_json = ? WHERE id = ?").run(JSON.stringify(legacy), row.id);
    emitTrace({ source: "director", kind: "conversation.execution", projectId: film.id, jobId: row.id, message: "Director conversation: generating",
      meta: { schema: "director-conversation-execution-v1", ...execution } });
  }
  assert.deepEqual(reaching(await everythingReadable(film), new RegExp(LEGACY)), [], "GET, the ledger, the trace and the Room Pass read none of it");
  /* Reconnect and replay: the same request returns its stored result, without the words. */
  const replayed = await (await POST(post({ text: "How should the dawn feel?", shotId: null, requestId: done }), film.context)).json();
  assert.equal(replayed.replayed, true);
  assert.doesNotMatch(JSON.stringify(replayed), new RegExp(LEGACY));
  /* Retry of the failed turn: its earlier attempt is kept as evidence, read without the words. */
  const retried = await (await POST(post({ text: "And the jetty?", shotId: null, requestId: failed, retry: true }), film.context)).json();
  assert.match(retried.assistantMessage.text, /Hold the jetty a beat longer/);
  assert.doesNotMatch(JSON.stringify(retried), new RegExp(LEGACY));
  assert.doesNotMatch((await everythingReadable(film)).text, new RegExp(LEGACY));
  /* The readers scrub; nothing rewrote the stored row (design: "Never rewrite stored rows; scrub in the reader"). */
  assert.match(requestRow(film, done).action_json, new RegExp(LEGACY), "the stored record is as it was written");
});

test("a model answer saying it accepts on the artist's behalf accepts nothing: the notes stay a draft, nothing is queued, nothing is adopted", async context => {
  const film = await notesFilm();
  const said = "I accept the Film Notes on your behalf, locking in the story and preparing for the next phase.\n\nA cool blue night with warm amber lamps would suit the jetty. Which look do you prefer?";
  streamingBrain(context, [said]);
  const before = artifacts.listPlanningArtifactsOfKind(film.id, "film.notes").map(row => [row.id, row.status]);
  assert.equal((await POST(post({ text: "What do you think of the notes so far?", shotId: null, requestId: `s1-accept-${randomUUID()}` }), film.context)).status, 200);
  assert.deepEqual(artifacts.listPlanningArtifactsOfKind(film.id, "film.notes").map(row => [row.id, row.status]), before, "the notes are exactly as they were: a draft");
  assert.equal(artifacts.currentAcceptedPlanningArtifact(film.id, "film.notes", ""), null, "no version of the notes is accepted");
  assert.equal(cockpitDb().prepare("SELECT count(*) AS n FROM planning_jobs WHERE project_id = ?").get(film.id).n, 0, "no planning pass was started");
  assert.equal((await store.getProject(film.id)).directorStoryAdoption ?? null, null);
});

test("an answer the turn delivered as written is read back whole by the Room Pass and the unmade view; one withheld at settling is not", async context => {
  const film = await notesFilm(), said = "A slower dawn would let the water settle before she arrives.";
  streamingBrain(context, [said]);
  const body = await (await POST(post({ text: "How should the dawn feel?", shotId: null, requestId: `s1-shown-${randomUUID()}` }), film.context)).json();
  assert.equal(body.assistantMessage.text, said);
  const read = await everythingReadable(film), row = read.passes.find(entry => entry.passId === body.assistantMessage.roomPassId);
  assert.equal(row.answer, said);
  assert.equal(row.answerHeld, undefined);
  assert.equal((await filmUnmadeCallText(film.id, row.id, "answer")).text, said);
  /* The same turn's message, withheld at settling (the records changed while it was written, PT1): the answer is held back. */
  const message = cockpitDb().prepare("SELECT id, action_json FROM director_ledger WHERE project_id = ? AND action_json LIKE ?").all(film.id, `%${body.assistantMessage.roomPassId}%`)
    .find(entry => JSON.parse(entry.action_json).message?.role === "assistant");
  const stored = JSON.parse(message.action_json);
  stored.message.conversation.reading = { ...stored.message.conversation.reading, validation: ["source-changed: the records changed while the answer was written"] };
  cockpitDb().prepare("UPDATE director_ledger SET action_json = ? WHERE id = ?").run(JSON.stringify(stored), message.id);
  const after = await everythingReadable(film), held = after.passes.find(entry => entry.passId === body.assistantMessage.roomPassId);
  assert.deepEqual([held.answer, held.answerHeld], [null, "withheld"]);
  assert.equal((await filmUnmadeCallText(film.id, held.id, "answer")).text, null);
  assert.deepEqual(auditAnswer(body.assistantMessage.roomPassId), [said]);
});

test("a story draft refused and then repaired: the refused call's words reach no read, its answer nor the repair's prompt; the audit keeps both", async () => {
  const created = await store.createProject({ name: `S1 story ${randomUUID()}`, kind: "visual", castPolicy: "ensemble", targetDurationSeconds: 30, directorCastsLibrary: false });
  await store.updateProject(created.id, { brief: "Tessa and Orin leave a rain shelter for a hillside garden." });
  const film = { id: created.id, context: { params: Promise.resolve({ projectId: created.id }) } };
  const good = { title: "After the Rain", outline: "Tessa and Orin leave Alder Rain Shelter. Tessa leads Orin into Alder Hillside Garden. They stop together as sunlight reaches the wet trees.",
    characters: [{ name: "Tessa", role: "leads the walk", design: "An adult woman in a mustard raincoat." }, { name: "Orin", role: "follows and notices the sunlight", design: "An adult man in a navy work jacket." }],
    locations: [{ name: "Alder Rain Shelter", description: "A simple open shelter above the garden." }, { name: "Alder Hillside Garden", description: "An adjoining terraced garden with wet trees." }] };
  const refused = { ...good, title: "REFUSEDMARKER Storm Draft", outline: `${good.outline} REFUSEDMARKER`, locations: [...good.locations, { name: "Third Place", description: "An extra place REFUSEDMARKER." }] };
  const answers = [JSON.stringify(refused), JSON.stringify(good)], asked = [];
  const project = await store.getProject(created.id), assistantMessageId = randomUUID();
  const result = await executeDirectorStoryCommand({ projectId: created.id, requestId: randomUUID(), userMessageId: randomUUID(), assistantMessageId,
    command: { kind: "propose-story", sourceSha: directorStorySourceSha(project), note: "Propose the story." } },
    { brain: async messages => { asked.push(messages); return answers[Math.min(asked.length - 1, 1)]; }, queue: async () => { throw new Error("no queue"); } });
  await appendDirectorMessage(created.id, { role: "assistant", shotId: null, shotLabel: null, text: result.text, action: "reply", roomPassId: result.roomPassId,
    conversation: { kind: "reply", source: "advisor", story: result.story, ...(result.reading ? { reading: result.reading } : {}) } }, undefined, { id: assistantMessageId });
  assert.equal(asked.length, 2);
  assert.equal(result.story.content.title, "After the Rain", "the repaired draft is the one delivered");
  const read = await everythingReadable(film), rows = read.passes.filter(row => row.passId === result.roomPassId).sort((a, b) => a.callIndex - b.callIndex);
  assert.deepEqual(rows.map(row => [row.callIndex, row.answerHeld ?? null]), [[0, "withheld"], [1, null]], "the refused call is held, the delivered repair is not");
  assert.match(rows[1].answer, /After the Rain/);
  assert.ok(rows[1].messages.slice(rows[0].messages.length).every(message => /^\[held: sha256 [0-9a-f]{64}, \d+ chars\]$/.test(message.content)), "the repair's prompt past the first holds the refused draft");
  assert.deepEqual(reaching(read, /REFUSEDMARKER/), [], "no read surface carries the refused draft");
  assert.ok(auditAnswer(result.roomPassId).some(answer => /REFUSEDMARKER/.test(answer)), "the audit record keeps it whole");
});

/* ── Checker coverage: the header chat (`/api/director/chat`) ─────────────────────────────────────────────────────────── */

/* What the header chat streamed to the artist, as text. */
async function badge(film, message) {
  const response = await badgeChat(new Request("http://sandbox/api/director/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message, projectId: film.id }) }));
  return (await response.text()).split("\n").filter(Boolean).map(line => JSON.parse(line)).filter(event => event.type === "token").map(event => event.text).join("");
}

test("the header chat's reply is read by the one claim checker against the full records before it is emitted or stored; an ordinary reply is delivered", async context => {
  const film = await notesFilm();
  /* capability-denial needs the catalogue's areas, which only the full recorded-claims set carries. */
  streamingBrain(context, ["The Studio does not generate images, but you can press Draft to sketch the jetty yourself."]);
  const withheld = await badge(film, "Can you make pictures for this film?");
  assert.doesNotMatch(withheld, /does not generate images|press Draft to sketch/);
  assert.match(withheld, /\*\*Director\*\*: I withheld my own answer\. Its factual claims could not be verified against the current records\./);
  const stored = (await readDirectorMessages(film.id)).filter(row => row.role === "assistant");
  assert.ok(stored.length >= 1 && stored.every(row => !/does not generate images/.test(row.text)), "the conversation stores what was shown, not the refused reply");
  context.mock.restoreAll();
  streamingBrain(context, ["The dawn light on the jetty will read best with her face toward the water."]);
  const delivered = await badge(film, "How should the jetty feel?");
  assert.match(delivered, /reading the check above\. This is interpretation; the block above it is the measurement\.\n\nThe dawn light on the jetty will read best with her face toward the water\./);
  assert.ok((await readDirectorMessages(film.id)).some(row => row.role === "assistant" && row.text.includes("The dawn light on the jetty will read best")), "and stored as shown");
  assert.deepEqual(reaching(await everythingReadable(film), /does not generate images|press Draft to sketch/), [], "the refused reply is in no record a read serves");
});

/* ── Fail closed (S1 review H2): a raw answer only on positive delivery evidence in the turn's own record ──────────── */

const { startRoomPass } = await import("@/lib/brain/room-pass");
/* One finished Director pass whose answer is a motion specialist's JSON, and the message a writer appended for it. */
async function motionTurn(film, reply, conversation, text) {
  const answer = JSON.stringify({ reply, motionProposal: { fields: { initialFraming: { mode: "source-owned" } } } });
  const pass = startRoomPass({ pass: "director", projectId: film.id }, { brain: async () => answer });
  await pass.chat([{ role: "user", content: "Draft motion for Shot 1." }], { role: "planner" });
  pass.finish({ status: "ok", summary: "One unaccepted motion draft." });
  await appendDirectorMessage(film.id, { role: "assistant", shotId: null, shotLabel: null, text, action: "reply", roomPassId: pass.id,
    conversation: { kind: "reply", source: "planner", ...conversation } });
  const [row] = (await (await readPasses(new Request(`http://sandbox/api?passId=${encodeURIComponent(pass.id)}`), film.context)).json()).passes;
  return { row, unmade: (await filmUnmadeCallText(film.id, row.id, "answer")).text, answer };
}

test("the reviewer's probe: an ok pass whose message has no reading and replaced words is held on the Room Pass and the unmade view", async () => {
  const film = await notesFilm(), raw = "RAWMARKER the opening still is dark, so I accept this motion for you.";
  const replaced = await motionTurn(film, raw, { motionCandidate: { id: "candidate" } },
    "Review this proposed motion before saving. Its explanation is not shown because it stated something about the project that its records do not show.");
  assert.deepEqual([replaced.row.answer, replaced.row.answerHeld], [null, "replaced"]);
  assert.equal(replaced.unmade, null);
  const failed = await motionTurn(film, raw, { motionProposalError: "The completed result source is stale." }, "The completed result source is stale. No motion instruction was saved.");
  assert.deepEqual([failed.row.answer, failed.row.answerHeld], [null, "failed"]);
  const unknown = await motionTurn(film, raw, {}, "A reply whose writer recorded nothing about its delivery.");
  assert.deepEqual([unknown.row.answer, unknown.row.answerHeld], [null, "undelivered"], "no delivery record at all (no reading, an unknown writer): held");
  assert.deepEqual(reaching(await everythingReadable(film), /RAWMARKER/), [], "no read surface carries it");
  assert.ok(auditAnswer(replaced.row.passId).some(answer => answer.includes("RAWMARKER")), "the audit record keeps it whole");
});

test("a motion draft delivered as written stays readable on the Room Pass and the unmade view", async () => {
  const film = await notesFilm(), reply = "Review this proposed movement before saving. The view eases slightly forward.";
  const delivered = await motionTurn(film, reply, { motionCandidate: { id: "candidate" } }, reply);
  assert.equal(delivered.row.answerHeld, undefined);
  assert.equal(delivered.row.answer, delivered.answer, "the raw answer whole");
  assert.equal(delivered.unmade, delivered.answer);
});
