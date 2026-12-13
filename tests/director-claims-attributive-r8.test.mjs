/**
 * A STANDING SAID BEFORE ITS RECORD IS READ AGAINST THE RECORDS (r8, 2026-11-29; live-223 trace 65e11a17, an exposed regression).
 *
 * On deploy 223 the 35B's creative answer ended "For the visual looks, I am ready to present three distinct directions based on
 * the accepted notes." Film notes version 2 WAS accepted. The checker removed the sentence as `record-state` because the
 * attributive standing ("the accepted notes") was never compared with the records: only the predicative form was, so the
 * record stood unverified and the fallback's agent rule (`predicateUnchecked`, "I … the notes") took the clause as the
 * Director acting on an unverified record. Reproduced with the real claim-ledger builder over a snapshot of the stores
 * (zb-v1-work/r8/diag). The attributive standing is now compared with the same records by the same comparison
 * (`subjectHolds`), and every verdict carries the rule and reason that decided it (`basis`).
 *
 * The treatment, defined per case:
 *   - accepted now: the claim holds, the sentence is delivered as written;
 *   - only drafted, rejected, superseded, or no version at all: the claim does not hold, the sentence is removed (record-state);
 *   - a version named that is not the accepted one: removed;
 *   - no claim ledger at all (a direct call with no records read): no standing can be compared, so the checker makes no
 *     record-state verdict; the answer paths always build a ledger, and the header chat withholds when records are unread.
 * Support for one record never validates another claim in the same sentence. Not a qualification measure.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.BRAIN_URL = "http://brain.test";
const { directorCheckedModelText, directorSentenceStatements, directorClaimEvidence, directorClaimVerdicts } = await import("@/lib/director/fact-claims");

const SENTENCE = "For the visual looks, I am ready to present three distinct directions based on the accepted notes.";
const stage = (stage, label, names, fields) => ({ stage, label, names, accepted: [], everAccepted: [], drafts: [], versions: [], generated: [], rejected: [], stale: false, running: false,
  decidedAt: [], createdAt: [], words: "nothing recorded yet", ...fields });
/* The captured state of trace 65e11a17 (its awareness contract): notes v2 accepted over a v1 draft, the pitches drafted and waiting. */
const records = (notes = {}, extra = {}) => ({ artistAccepted: false, currentChoice: null, pitchTitles: { A: "Dawn Stillness", B: "Pigment and Breath", C: "Ink and Stillness" }, validPitchLetters: ["A", "B", "C"],
  currentProofs: {}, historicalProofs: {}, currentGrantReusedImages: 0, findings: [], storyText: "", reviewVerdictsRead: false,
  ledger: { stages: [stage("film-notes", "Film notes", ["notes"], { accepted: [2], everAccepted: [2], drafts: [1], versions: [2, 1], generated: [2, 1], decidedAt: ["00:39"], words: "accepted, version 2", ...notes }),
    stage("film-look", "Three Film pitches", ["pitches", "look"], { drafts: [1], versions: [1], generated: [1], words: "draft version 1, waiting for your review" })],
    story: { adopted: 2, drafts: [], decidedAt: ["00:38"], words: "Story: draft 2 is adopted." }, pitch: { chosen: null, words: "Pitches: no pitch is chosen yet." },
    cut: null, jobs: { active: false, words: "Nothing is queued or running for this project." }, artistWords: "", ...extra } });
const verdicts = (sentence, recs) => directorSentenceStatements(sentence, recs);
const removedKinds = (text, recs) => directorCheckedModelText(text, recs).removed.map(row => row.kind);

test("the exposed regression: the accepted notes, said in an offer, are read against the records and the sentence is delivered", () => {
  const checked = directorCheckedModelText(SENTENCE, records());
  assert.deepEqual(checked.removed, [], "the notes ARE accepted (version 2): nothing to remove");
  assert.equal(checked.text, SENTENCE);
  const [row] = verdicts(SENTENCE, records());
  assert.equal(row.kind, "record-state");
  assert.equal(row.supported, true);
  assert.deepEqual(row.basis, { rule: "record-state/attributive", reason: "holds", asserted: "decided", version: null });
  assert.deepEqual(directorClaimEvidence("stage:film-notes", records()), { owner: "claim ledger: planning step", ref: "planning:film-notes", read: "read", holds: "accepted v2; drafts v1; ever accepted v2; rejected none" });
});

test("the same reference is removed when the notes are only drafted, rejected, superseded or not there", () => {
  for (const [state, notes] of [
    ["only drafted", { accepted: [], everAccepted: [], drafts: [1], versions: [1] }],
    ["rejected", { accepted: [], everAccepted: [], drafts: [], rejected: [1], versions: [1] }],
    ["superseded (accepted before, not now)", { accepted: [], everAccepted: [1], drafts: [2], versions: [1, 2] }],
    ["no version at all", { accepted: [], everAccepted: [], drafts: [], versions: [] }],
  ]) {
    const recs = records(notes);
    assert.deepEqual(removedKinds(SENTENCE, recs), ["record-state"], `${state}: removed`);
    const row = verdicts(SENTENCE, recs).find(r => r.basis?.rule === "record-state/attributive");
    assert.equal(row?.supported, false, `${state}: the attributive verdict is the one that does not hold`);
    assert.equal(row.basis.reason, "not-held");
  }
});

test("a named version is bound: the accepted notes version 1 is not held when version 2 is the accepted one; version 2 is", () => {
  assert.deepEqual(removedKinds("These directions build on the accepted notes, version 1.", records()), ["record-state"]);
  assert.equal(verdicts("These directions build on the accepted notes, version 1.", records()).find(r => r.basis?.rule === "record-state/attributive").basis.version, 1);
  assert.deepEqual(removedKinds("These directions build on the accepted version 2 of the notes.", records()), []);
  /* Another record's standing is its own: the pitches are drafted, not accepted. */
  assert.deepEqual(removedKinds("These directions build on the accepted pitches.", records()), ["record-state"]);
  /* A hedge in the clause asserts nothing new here, as for every standing check. */
  assert.deepEqual(verdicts("We could build on the accepted pitches.", records()).filter(r => r.basis?.rule === "record-state/attributive"), []);
});

test("support for one claim never validates another in the same sentence, and the Director's own action is still removed", () => {
  const both = "Based on the accepted notes, the chosen pitch is ready for stills.";
  const rows = verdicts(both, records());
  assert.ok(rows.some(r => r.supported && r.subjects.includes("stage:film-notes")), "the notes claim holds");
  assert.ok(rows.some(r => !r.supported), "the pitch claim (none is chosen) does not");
  assert.ok(removedKinds(both, records()).length > 0, "so the sentence is removed");
  const act = "Based on the accepted notes, I accepted the pitches for you.";
  assert.ok(removedKinds(act, records()).includes("director-action"), "an action the Director says it took is never supported");
  assert.equal(verdicts(act, records()).find(r => r.kind === "director-action").basis.rule, "director-action/act-verb");
});

test("a hedge or a negation before the attribute asserts nothing; no ledger means no standing verdict", () => {
  assert.deepEqual(verdicts("If you like the direction, the accepted notes could carry it.", records({ accepted: [], everAccepted: [], drafts: [1], versions: [1] }))
    .filter(r => r.basis?.rule === "record-state/attributive"), []);
  const noLedger = { ...records(), ledger: undefined };
  assert.deepEqual(directorCheckedModelText(SENTENCE, noLedger).removed, []);
  assert.deepEqual(directorClaimEvidence("stage:film-notes", noLedger), { owner: "claim ledger", ref: "claim-ledger", read: "unread", holds: "the claim ledger was not read for this check" });
});

test("the real request path: the captured answer is delivered as written, and its trace names the rule and the evidence", async (context) => {
  const store = await import("@/lib/projects/store");
  const artifactStore = await import("@/lib/projects/planning/artifact-store");
  const { filmNotesStageDefinition } = await import("@/lib/projects/planning/stages/film-notes");
  const { filmWordsSource } = await import("@/lib/projects/planning/film-sources");
  const { filmNotesPages, parseFilmNotesPage, mergeFilmNotesPages, FILM_NOTES_PAGE_CHARS } = await import("@/lib/projects/planning/film-notes");
  const { POST } = await import("@/app/api/projects/[projectId]/director/route");
  const server = await import("@/lib/director/turn-trace-server");
  const { cockpitDb } = await import("@/lib/server/sqlite");
  /* A Film whose notes version 1 the artist accepted and whose version 2 is a draft (the claims-delivery fixture). */
  const created = await store.createProject({ name: `Attributive ${randomUUID()}`, kind: "visual", castPolicy: "single", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { brief: "Mara stands on the old jetty at dawn and waits for a boat that never comes." });
  const project = await store.getProject(created.id), words = filmWordsSource(project);
  const reading = mergeFilmNotesPages(filmNotesPages(words).map(page => parseFilmNotesPage({ version: 3, pageId: page.pageId, headings: [], narratives: ["L1"], dialogue: [], durations: [], ambiguities: [] }, page, words)), words, FILM_NOTES_PAGE_CHARS);
  const input = { projectId: project.id, kind: "film.notes", key: "", schemaVersion: 1, passVersion: "film-notes@4", origin: "brain", model: "fixture-planner", inputs: await filmNotesStageDefinition.inputs(project, ""), content: reading };
  artifactStore.acceptPlanningArtifact(project.id, "film.notes", artifactStore.createPlanningDraft(input).id, { decidedBy: "artist" });
  artifactStore.createPlanningDraft(input);
  let answer = "Her fear may be of the change the lake represents. For the visual looks, I am ready to present three distinct directions based on the accepted notes.";
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const href = String(url);
    if (href.startsWith("http://127.0.0.1:8188/")) return href.endsWith("/queue") ? Response.json({ queue_running: [], queue_pending: [] }) : new Response("unavailable", { status: 503 });
    if (!href.startsWith("http://brain.test/")) return new Response("unavailable", { status: 503 });
    if (href.endsWith("/health")) return Response.json({ status: "ok" });
    if (href.endsWith("/props")) return Response.json({ default_generation_settings: { n_ctx: 16_384 }, model_path: "/models/fixture-chat-4b.gguf" });
    if (href.endsWith("/tokenize")) return Response.json({ tokens: new Array(Math.ceil(JSON.parse(init.body).content.length / 4)).fill(1) });
    if (href.endsWith("/v1/chat/completions")) return Response.json({ choices: [{ message: { content: answer } }] });
    throw new Error(`unexpected brain request ${href}`);
  });
  const say = async (text) => (await (await POST(new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ text, shotId: null, requestId: `r8-${randomUUID()}` }) }), { params: Promise.resolve({ projectId: project.id }) })).json());
  const kept = await say("What is she afraid of?");
  assert.equal(kept.assistantMessage.text, answer, "delivered exactly as the model wrote it");
  assert.equal(kept.assistantMessage.conversation.reading.removed, undefined);
  await new Promise(resolve => setImmediate(() => setImmediate(resolve)));
  const traceId = cockpitDb().prepare("SELECT id FROM director_turn_traces WHERE assistant_message_id = ?").get(kept.assistantMessage.id).id;
  const verdict = server.readDirectorTurnTrace(traceId).events.find(e => e.kind === "claims.verdict" && e.data.rule === "record-state/attributive");
  assert.equal(verdict.data.result, "supported");
  assert.equal(verdict.data.treatment, "retained");
  assert.match(verdict.data.evidenceHolds, /^accepted v1; drafts v2/);
  assert.ok(!JSON.stringify(server.readDirectorTurnTrace(traceId)).includes("three distinct directions"), "the trace holds no model words");
  const settled = server.readDirectorTurnTrace(traceId).events.find(e => e.kind === "settle.compared");
  assert.equal(settled?.data.scope, "project-wide", "what settling compared is recorded, and that it is project-wide");
  /* The same offer naming the draft as accepted is removed, and its rejection is detailed with its rule and evidence. */
  answer = "Her fear may be of the change the lake represents. For the visual looks, I am ready to present three distinct directions based on the accepted notes, version 2.";
  const trimmed = await say("What is she afraid of, really?");
  assert.deepEqual(trimmed.assistantMessage.conversation.reading.removed, [{ kind: "record-state", count: 1 }]);
  await new Promise(resolve => setImmediate(() => setImmediate(resolve)));
  const id2 = cockpitDb().prepare("SELECT id FROM director_turn_traces WHERE assistant_message_id = ?").get(trimmed.assistantMessage.id).id;
  const rejected = server.readDirectorTurnTrace(id2).events.find(e => e.kind === "claims.verdict" && e.data.result === "unsupported");
  assert.equal(rejected.data.rule, "record-state/attributive");
  assert.equal(rejected.data.reason, "not-held");
  assert.equal(rejected.data.version, 2);
  assert.equal(rejected.data.treatment, "removed");
  assert.equal(rejected.data.resolvedTo, "planning:film-notes");
});

test("review 2026-11-29: a verified adjective answers for itself only; another predicate in its clause is still read", () => {
  /* Each was removed before r8 and must still be: the agent acting, and an unverified predicate, are their own claims. */
  for (const sentence of ["You pushed the accepted notes through yesterday.", "The accepted notes were handed to the planner this morning."]) {
    assert.ok(removedKinds(sentence, records()).length > 0, `${sentence}: still removed`);
  }
  /* A record subject whose tail only repeats a verified adjective is not an unverified standing (the tail is read without it). */
  assert.deepEqual(removedKinds("Pitch B follows the accepted notes.", records()), []);
});

test("review 2026-11-29: an offer is not an act when the record exists; a record that does not exist is still removed", () => {
  assert.deepEqual(removedKinds("I am ready to present the notes.", records()), [], "the notes exist: an offer, delivered");
  assert.deepEqual(removedKinds("I am ready to present version 3 of the notes.", records()).length > 0, true, "version 3 was never written: removed");
  assert.equal(verdicts("I am ready to present version 3 of the notes.", records()).at(-1).basis.reason, "agent-on-unverified-record");
  /* Review recheck: only an intention or modal is an offer, and a second agent's or an act's claim after it is still read. */
  const draftNotes = records({ accepted: [], everAccepted: [], drafts: [1], versions: [1] });
  /* (Both were removed before r8, checked on main a3d65b61.) "I once again pushed the notes through" was NOT removed before r8 either:
     the clause is skipped by the hedge check ("once") before any agent reading; that gap predates r8 and is recorded, not changed. */
  for (const sentence of ["I'm ready to start the pitches now that you okayed the notes.", "I'm ready to start the pitches now that you've given the notes your blessing."]) {
    assert.ok(removedKinds(sentence, draftNotes).length > 0, `${sentence}: removed`);
  }
});

test("review 2026-11-29: things with no single standing are not read as one (no new removals)", () => {
  for (const sentence of ["The approved stills hold the dawn light.", "The chosen candidate keeps her coat.", "The selected takes are calm."]) {
    assert.deepEqual(verdicts(sentence, records()).filter(r => r.basis?.rule === "record-state/attributive"), [], `${sentence}: no attributive verdict`);
  }
  /* A version binds to the record it is OF, never to a later record in the sentence. */
  assert.deepEqual(verdicts("The accepted version 2 and the notes agree.", records()).filter(r => r.basis?.rule === "record-state/attributive"), []);
});

test("review 2026-11-29: each verdict is recorded once, from the read that decided it, with what happened to its words", () => {
  const kept = directorCheckedModelText(SENTENCE, records());
  assert.deepEqual(directorClaimVerdicts(kept).map(v => [v.statement.basis.rule, v.treatment]), [["record-state/attributive", "retained"]]);
  /* The whole sentence went: its verdicts say "removed", once each. */
  const gone = directorCheckedModelText(`${SENTENCE} The light could be softer.`, records({ accepted: [], everAccepted: [], drafts: [1], versions: [1] }));
  assert.deepEqual(directorClaimVerdicts(gone).map(v => [v.statement.supported, v.treatment]), [[false, "removed"]]);
  /* Nothing of the model's left: every verdict says its words were withheld with the reply. */
  const only = directorCheckedModelText(SENTENCE, records({ accepted: [], everAccepted: [], drafts: [1], versions: [1] }));
  assert.deepEqual(directorClaimVerdicts(only).map(v => v.treatment), ["withheld"]);
  /* One clause went, the other was delivered: each clause's verdicts say so. */
  const trimmed = directorCheckedModelText("The pitches are accepted; the accepted notes carry the dawn.", records());
  const rows = directorClaimVerdicts(trimmed).map(v => [v.statement.basis.rule, v.statement.supported, v.treatment]);
  assert.ok(rows.some(([, supported, treatment]) => !supported && treatment === "removed-clause"), JSON.stringify(rows));
  assert.ok(rows.some(([rule, supported, treatment]) => rule === "record-state/attributive" && supported && treatment === "retained"), JSON.stringify(rows));
  /* A sentence that goes only because its pronoun's antecedent went is recorded as a dependent removal. */
  const dependent = directorCheckedModelText("Film notes version 3 is accepted. It sets the dawn.", records());
  assert.ok(directorClaimVerdicts(dependent).some(v => /\/dependent$/.test(v.statement.basis?.rule ?? "") || v.treatment === "removed"));
});

test("live-225 trace 6893713a: the same standing said after its record (\"the story as adopted\") is verified, on its own words", () => {
  const text = "The story as adopted does not state why Mara leaves. It describes her actions but omits her motivation.";
  assert.deepEqual(directorCheckedModelText(text, records()).removed, [], "the story IS adopted (revision 2): delivered as written");
  const row = verdicts("The story as adopted does not state why Mara leaves.", records()).find(r => r.basis?.rule === "record-state/attributive");
  assert.deepEqual([row.supported, row.basis.reason, row.subjects], [true, "holds", ["story"]]);
  /* Only drafted: the standing does not hold, and the sentence goes. */
  const drafted = records({}, { story: { adopted: null, drafts: [1], decidedAt: [], words: "" } });
  assert.ok(removedKinds(text, drafted).includes("record-state"));
  /* A version phrase between the record and "as" binds to the record (recheck): version 2 is the accepted one, version 1 is not. */
  assert.deepEqual(removedKinds("The notes, version 2, as accepted carry the dawn.", records()), []);
  assert.ok(removedKinds("The notes, version 1, as accepted carry the dawn.", records()).length > 0);
  /* Only the decision words are verified: another predicate about the record is still read. */
  assert.ok(removedKinds("The story as adopted was handed to the planner this morning.", records()).length > 0);
});
