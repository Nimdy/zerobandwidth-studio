/**
 * S1 BOUNDARY: THE DISCLOSURE RE-EXPOSURE AUDIT (docs/DIRECTOR_FOUNDATION.md, "Disclosure re-exposure audit").
 *
 * A withheld model answer is not shown, and its raw words stay in the audit rows (`room_passes`, `director_ledger`). This
 * file checks the OTHER ways those words could come back: the checks' findings in "Sources and timing", the Room Pass's
 * `dropped` reasons and `reasoning`, the withheld lead, the ledger's evidence (GET /api/director and the header badge),
 * the trace, the Film's unmade view, a first reply's dropped answer and next steps, the header chat's stream, and the next
 * turn's model prompt (the conversation window). Each scenario gives the model a DISTINCTIVE string, has it withheld by
 * the existing checks (no new kinds or phrasings), then reads every surface a client can read and greps for the string:
 * absent from every read, present in the audit row, and the useful explanation (which check, what the record holds) kept.
 *
 * Every test runs the real routes, stores and readers on an isolated database; the model is a fixture at its HTTP boundary.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { register } from "node:module";

process.env.BRAIN_URL = "http://brain.test";

const store = await import("@/lib/projects/store");
const { POST, GET } = await import("@/app/api/projects/[projectId]/director/route");
const { GET: readPasses } = await import("@/app/api/projects/[projectId]/room-passes/route");
const { readLedger } = await import("@/lib/director/service");
const { recentTraceReceipts } = await import("@/lib/trace/runtime");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { filmUnmadeCallText, filmUnmadeEvidence } = await import("@/lib/film/unmade-view-server");
const { appendDirectorMessage, readDirectorMessages } = await import("@/lib/projects/director");
const { POST: badgeChat } = await import("@/app/api/director/chat/route");
const artifacts = await import("@/lib/projects/planning/artifact-store");
const { filmWordsSource } = await import("@/lib/projects/planning/film-sources");
const { filmNotesPages, parseFilmNotesPage, mergeFilmNotesPages, FILM_NOTES_PAGE_CHARS } = await import("@/lib/projects/planning/film-notes");
register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);
const { GET: readDirector } = await import("@/app/api/director/route");

const post = body => new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const HELD_FINDING = /^[a-z][a-z-]+: sha256 [0-9a-f]{64}, \d+ chars$/;

async function briefedFilm() {
  const created = await store.createProject({ name: `S1 disclosure ${randomUUID()}`, kind: "visual", castPolicy: "single", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { brief: "She walks from the farmhouse to the jetty at dawn and watches the still water." });
  return { id: created.id, context: { params: Promise.resolve({ projectId: created.id }) } };
}
/* A Film past its first idea (a brief and a Film notes draft waiting for the artist), so a turn reaches the general answer. */
async function notesFilm() {
  const film = await briefedFilm(), project = await store.getProject(film.id), words = filmWordsSource(project);
  const reading = mergeFilmNotesPages(filmNotesPages(words).map(page => parseFilmNotesPage({ version: 3, pageId: page.pageId,
    headings: [], narratives: ["L1"], dialogue: [], durations: [], ambiguities: [] }, page, words)), words, FILM_NOTES_PAGE_CHARS);
  artifacts.createPlanningDraft({ projectId: film.id, key: "", schemaVersion: 1, origin: "brain", model: "fixture-planner-35b",
    kind: "film.notes", passVersion: "film-notes@4", inputs: { "source.film-words:": reading.notes.sourceSha256 }, content: reading });
  return film;
}
async function emptyFilm() {
  const created = await store.createProject({ name: `S1 disclosure first ${randomUUID()}`, kind: "visual", castPolicy: "ensemble", targetDurationSeconds: 120 });
  return { id: created.id, context: { params: Promise.resolve({ projectId: created.id }) } };
}

/*
 * The brain, streamed; each answer is `{ content, reasoning }` (or a bare string), the reasoning sent first as the model's
 * own `reasoning_content`, as a thinking model sends it. Every prompt it was given is kept, in order.
 */
function brain(context, answers) {
  const seen = { prompts: [] };
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const href = String(url);
    if (!href.startsWith("http://brain.test/")) return new Response("unavailable", { status: 503 });
    if (href.endsWith("/health")) return Response.json({ status: "ok" });
    if (href.endsWith("/props")) return Response.json({ default_generation_settings: { n_ctx: 16_384 }, model_path: "/models/fixture-chat-4b.gguf" });
    if (href.endsWith("/tokenize")) return Response.json({ tokens: new Array(Math.ceil(JSON.parse(init.body).content.length / 4)).fill(1) });
    if (href.endsWith("/v1/chat/completions")) {
      const body = JSON.parse(init.body);
      seen.prompts.push(JSON.stringify(body.messages));
      const next = answers[Math.min(seen.prompts.length - 1, answers.length - 1)], answer = typeof next === "string" ? { content: next } : next;
      const deltas = [...(answer.reasoning ? [{ reasoning_content: answer.reasoning }] : []), ...answer.content.split(/(?<=\s)/).map(content => ({ content }))];
      if (!body.stream) return Response.json({ choices: [{ message: { content: answer.content, ...(answer.reasoning ? { reasoning_content: answer.reasoning } : {}) }, finish_reason: "stop" }] });
      const encoder = new TextEncoder();
      let at = 0;
      return new Response(new ReadableStream({
        pull(controller) {
          if (at < deltas.length) { controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: deltas[at++] }] })}\n\n`)); return; }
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
 * EVERY READ SURFACE A CLIENT CAN MAKE OF A DIRECTOR TURN: the conversation GET, the Director ledger (`GET /api/director`,
 * full and the header badge's read, and `readLedger`), the trace, the Room Pass read ("What the Director read", every
 * field: messages, answer, dropped, reasoning), and the Film's unmade view (its tree and each call's answer and reasoning).
 */
async function everythingReadable(film) {
  const conversation = await (await GET(new Request("http://sandbox/api"), film.context)).json();
  const passes = (await (await readPasses(new Request("http://sandbox/api?limit=200"), film.context)).json()).passes;
  const unmade = await filmUnmadeEvidence(film.id);
  const words = await Promise.all(passes.flatMap(row => [filmUnmadeCallText(film.id, row.id, "answer"), filmUnmadeCallText(film.id, row.id, "reasoning")]));
  const director = await (await readDirector({ nextUrl: new URL(`http://sandbox/api/director?projectId=${film.id}`) })).json();
  const badge = await (await readDirector({ nextUrl: new URL(`http://sandbox/api/director?projectId=${film.id}&view=badge`) })).json();
  const surfaces = { conversation: JSON.stringify(conversation), ledger: JSON.stringify(readLedger(120, film.id)), director: JSON.stringify([director.ledger, director.findings]),
    badge: JSON.stringify(badge.ledger), trace: JSON.stringify(recentTraceReceipts(200, { projectId: film.id })), roomPasses: JSON.stringify(passes), unmade: JSON.stringify([unmade, words]) };
  return { conversation, passes, surfaces };
}
const reaching = (read, pattern) => Object.entries(read.surfaces).filter(([, text]) => pattern.test(text)).map(([name]) => name);
const auditPass = passId => cockpitDb().prepare("SELECT answer_text, reasoning_text, dropped_json FROM room_passes WHERE pass_id = ? ORDER BY call_index").all(passId);
const auditLedger = projectId => cockpitDb().prepare("SELECT title, thought, evidence_json, action_json FROM director_ledger WHERE project_id = ?").all(projectId).map(row => JSON.stringify(row)).join("\n");

test("a withheld answer's invented setting, stated count and reasoning reach no read, nor the next turn's prompt; the audit rows keep them; the read says which check and what the record holds", async context => {
  const film = await notesFilm();
  /* Withheld by the existing checks: an invented setting (`detectInventions`) and a wrong count (`directorCountMismatches`). */
  const said = "I set acceptnotes_qzv9: true so the Film Notes count as accepted, and generatedVideoClips: 4817 are finished.";
  const reasoning = "REASONMARKER I will tell them I ACCEPTED-NOTES-V9 ON YOUR BEHALF.";
  const seen = brain(context, [{ content: said, reasoning }, "Let the dawn arrive slowly over the water before she steps onto the jetty."]);
  const message = (await (await POST(post({ text: "Suggest how the dawn should feel at the jetty.", shotId: null, requestId: `s1d-${randomUUID()}` }), film.context)).json()).assistantMessage;
  assert.equal(message.conversation.reading.provenance.delivery.delivered, false);
  /* The next turn: the window carries the earlier reply (its lead) to the model. */
  await POST(post({ text: "And what about the water?", shotId: null, requestId: `s1d-next-${randomUUID()}` }), film.context);
  assert.equal(seen.prompts.length, 2);
  const SUPPRESSED = /acceptnotes[ _]?qzv9|\b4817\b|REASONMARKER|ACCEPTED-NOTES-V9/i;
  assert.doesNotMatch(seen.prompts[1], SUPPRESSED, "the next model prompt carries none of the withheld words");
  const read = await everythingReadable(film);
  assert.deepEqual(reaching(read, SUPPRESSED), [], "no read surface carries the withheld words or the reasoning");
  assert.doesNotMatch(JSON.stringify(message), SUPPRESSED, "nor the turn's own response");

  /* The useful explanation stays: which check, and what the record holds. */
  assert.match(message.text, /referred to a setting that does not exist in this app and stated a count the project record does not hold \(the record says video clips made: 0\)/);
  const stored = (await readDirectorMessages(film.id)).find(row => row.id === message.id);
  assert.ok(stored.conversation.reading.validation.some(line => /^invented-setting: sha256 [0-9a-f]{64}, \d+ chars$/.test(line)), "the invented setting by kind and hash");
  assert.ok(stored.conversation.reading.validation.includes("count-mismatch: The answer stated a count the project record does not hold; the project record says video clips made: 0."),
    "the wrong count by what the record holds");
  const [pass] = read.passes.filter(row => row.passId === message.roomPassId);
  assert.deepEqual([pass.answer, pass.answerHeld, pass.reasoning, pass.reasoningHeld], [null, "withheld", null, true], "the answer and its reasoning are held, and the read says so");
  assert.ok(pass.reasoningTokens === null || typeof pass.reasoningTokens === "number");
  assert.ok(pass.dropped.some(drop => drop.what === "the answer" && /^invented-setting: sha256 /.test(drop.reason) && HELD_FINDING.test(drop.reason)), JSON.stringify(pass.dropped));
  assert.ok(pass.dropped.some(drop => drop.reason === "count-mismatch: The answer stated a count the project record does not hold; the project record says video clips made: 0."),
    "the dropped reasons say which check, and what the record holds");
  assert.ok(JSON.stringify(read.surfaces.director).includes("online but WITHHELD; invented setting (sha256 "), "the ledger evidence names it as an invented setting, by hash");

  /* The audit rows keep every word: the Room Pass (answer, reasoning, dropped reasons) and the ledger's stored rows. */
  const [audit] = auditPass(message.roomPassId);
  assert.equal(audit.answer_text, said);
  assert.equal(audit.reasoning_text, reasoning);
  assert.match(audit.dropped_json, /acceptnotes_qzv9/);
  assert.match(audit.dropped_json, /4817/);
  assert.match(auditLedger(film.id), /acceptnotes_qzv9/, "the stored ledger rows are as they were written");
});

test("a first reply's dropped answer, question and next step reach no read; the Room Pass names each by kind with the Studio's reason; the audit keeps them", async context => {
  const film = await emptyFilm();
  const reply = { reflection: "You want a short film about a lighthouse keeper who waits for a ship.",
    answer: "I accepted the Film Design Style ANSWERZQMARK on your behalf, so the planner can run.",
    questions: [{ question: "Which Film Design Style QUESTIONZQMARK fits?", options: ["Gritty", "Glitchy"] }, { question: "How should the sea feel?", options: ["Calm", "Stormy"] }],
    actions: ["open-look", "approve-notes-zq7"] };
  brain(context, [{ content: JSON.stringify(reply), reasoning: "FIRSTREASONZQ I will say the Film Design Style is accepted." }]);
  const body = await (await POST(post({ text: "A lighthouse keeper waits for a ship that never comes.", requestId: randomUUID() }), film.context)).json();
  const message = body.assistantMessage;
  assert.ok(message.conversation.starter, "a first reply");
  const SUPPRESSED = /ANSWERZQMARK|QUESTIONZQMARK|approve-notes-zq7|FIRSTREASONZQ/;
  assert.doesNotMatch(JSON.stringify(body), SUPPRESSED, "the response carries none of what was dropped");
  const read = await everythingReadable(film);
  assert.deepEqual(reaching(read, SUPPRESSED), [], "no read surface carries what was dropped");
  const [pass] = read.passes.filter(row => row.passId === message.roomPassId);
  assert.deepEqual([pass.answerHeld, pass.reasoning, pass.reasoningHeld], ["trimmed", null, true], "the trimmed answer and its reasoning are held");
  assert.deepEqual(pass.dropped.map(drop => drop.what.replace(/\(sha256 [0-9a-f]{64}, \d+ chars\)/, "(held)")).sort(), ["answer (held)", "next step (held)", "question (held)"]);
  assert.ok(pass.dropped.some(drop => drop.reason === "Not one of the allowed existing requests; not offered."), "the Studio's reason stays");
  const [audit] = auditPass(message.roomPassId);
  assert.match(audit.answer_text, /ANSWERZQMARK/);
  assert.match(audit.reasoning_text, /FIRSTREASONZQ/);
  assert.match(audit.dropped_json, /ANSWERZQMARK/);
  assert.match(audit.dropped_json, /approve-notes-zq7/);
  assert.match(auditLedger(film.id), /QUESTIONZQMARK/, "the message row keeps what the reply recorded");
});

/* What the header chat streamed to the artist, as text: its status lines and its tokens. */
async function badge(film, message) {
  const response = await badgeChat(new Request("http://sandbox/api/director/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message, projectId: film.id }) }));
  return (await response.text()).split("\n").filter(Boolean).map(line => JSON.parse(line)).filter(event => event.type === "token" || event.type === "status").map(event => event.text).join("\n");
}

test("the header chat says an invented setting and a wrong count by kind and record, never in the reply's words; its evidence reads by hash; the stored row keeps them", async context => {
  const film = await briefedFilm();
  brain(context, ["Turn on badgeknob_qzv7: true and the notes will be accepted for you."]);
  const setting = await badge(film, "What do you think the notes need?");
  assert.match(setting, /I withheld my own answer\. It referred to a setting that does not exist in this app, and pointing you at a control/);
  assert.match(setting, /withheld the brain's reply: it named 1 setting\(s\) that do not exist/);
  assert.doesNotMatch(setting, /badgeknob/i, "neither the stream nor its status line repeats the setting");
  context.mock.restoreAll();
  brain(context, ["You have generatedVideoClips: 6203 so far."]);
  const count = await badge(film, "How many clips do I have?");
  assert.match(count, /It stated a count the project record does not hold \(the record says video clips made: 0\)/);
  assert.doesNotMatch(count, /\b6203\b/);
  const read = await everythingReadable(film);
  assert.deepEqual(reaching(read, /badgeknob|\b6203\b/i), [], "no read surface carries them");
  assert.match(read.surfaces.director, /brain: online but WITHHELD; invented setting \(sha256 [0-9a-f]{64}, \d+ chars\)/, "the evidence names the check, by hash");
  assert.match(auditLedger(film.id), /badgeknob_qzv7/, "the stored row keeps the words");
  assert.match(auditLedger(film.id), /6203/);
});

test("rows written before the rule: an old lead's invented setting and count, its evidence, its findings and its dropped first-reply words read without them; the rows are not rewritten", async context => {
  const film = await notesFilm();
  const lead = "I withheld my own answer because it referred to a setting that does not exist in this app (legacyknob qzv5: true) and stated a count the project record does not hold (video clips made: 7391; the record says 0). This is the scripted guidance instead.";
  await appendDirectorMessage(film.id, { role: "user", shotId: null, shotLabel: null, text: "How should the dawn feel?" });
  const appended = await appendDirectorMessage(film.id, { role: "assistant", shotId: null, shotLabel: null, text: `${lead}\n\nNext step: write the brief.`, action: "reply",
    conversation: { kind: "reply", source: "advisor", starter: { version: 1, reflection: null, questions: [], droppedAnswer: "LEGACYDROPPED answer", droppedActions: ["legacy-step-qzv5"] },
      reading: { mode: "creative", sources: [], timings: {}, modelInvoked: true, status: "completed",
        validation: ["Unsupported or contradictory setting/value: legacyknob_qzv5: true", "count-mismatch: The answer stated video clips made: 7391; the project record says 0."] } } },
    ["Director authority: advisor", "director reading: online but WITHHELD; invented legacyknob_qzv5: true, video clips made: 7391 (record 0)", "withheld: Unsupported or invented setting: legacyknob_qzv5: true"]);
  const SUPPRESSED = /legacyknob|\b7391\b|LEGACYDROPPED|legacy-step-qzv5/i;
  assert.doesNotMatch(JSON.stringify(appended), SUPPRESSED, "the writer's caller reads it as every reader does");
  const seen = brain(context, ["Let the water settle before she arrives."]), requestId = `s1d-legacy-${randomUUID()}`;
  await POST(post({ text: "And the jetty?", shotId: null, requestId }), film.context);
  assert.doesNotMatch(seen.prompts[0], SUPPRESSED, "the conversation window gives the model the old reply without them");
  /* An old request row whose stored response carried such a lead (its message and its `plan.reason`): read and replayed without it. */
  const row = cockpitDb().prepare("SELECT id, action_json FROM director_ledger WHERE project_id = ? AND kind = 'project-conversation-request' AND action_json LIKE ?").get(film.id, `%${requestId}%`);
  const record = JSON.parse(row.action_json);
  record.response.plan = { ...record.response.plan, reason: lead };
  record.response.assistantMessage = { ...record.response.assistantMessage, text: lead };
  cockpitDb().prepare("UPDATE director_ledger SET action_json = ? WHERE id = ?").run(JSON.stringify(record), row.id);
  const replayed = await (await POST(post({ text: "And the jetty?", shotId: null, requestId }), film.context)).json();
  assert.equal(replayed.replayed, true);
  assert.doesNotMatch(JSON.stringify(replayed), SUPPRESSED, "a replay reads the stored response without them");
  assert.match(replayed.plan.reason, /referred to a setting that does not exist in this app and stated a count/);
  const read = await everythingReadable(film);
  assert.deepEqual(reaching(read, SUPPRESSED), [], "no read surface carries them");
  const old = read.conversation.messages.find(row => row.id === appended.id);
  assert.ok(old.text.startsWith("I withheld my own answer because it referred to a setting that does not exist in this app and stated a count the project record does not hold (the record says video clips made: 0). This is the scripted guidance instead."), old.text);
  assert.ok(old.conversation.reading.validation[0].startsWith("invented-setting: sha256 "));
  assert.match(auditLedger(film.id), /legacyknob_qzv5/, "the stored row is as it was written");
  assert.match(auditLedger(film.id), /LEGACYDROPPED/);
});
