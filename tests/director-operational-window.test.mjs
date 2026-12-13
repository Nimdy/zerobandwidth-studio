/**
 * THE SERVER'S OPERATIONAL LEAD STAYS OUT OF A MODEL'S WINDOW (S1 boundary, deploy 209 live check, 2026-11-27).
 *
 * Live, after five server-built operational replies ("This message did not accept anything; nothing was changed. …"),
 * the 35B opened its answer to "Make the ending warmer." with "This message did not change anything; nothing was saved."
 * — the server's status voice, copied from its window. A records answer already leaves the window for this reason; an
 * operational reply is the records' status in the same way. A pure one leaves with its artist turn, a mixed one keeps only
 * the model's own words, and the header chat's brain reads its transcript the same way. Also: a general answer withheld
 * for its claims (no invented setting) names the checks in its ledger evidence, never a bare "invented ".
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.BRAIN_URL = "http://brain.test";

const { directorModelWindowMessages, directorWithoutOperationalLeads } = await import("@/lib/director/first-conversation");
const store = await import("@/lib/projects/store");
const { POST } = await import("@/app/api/projects/[projectId]/director/route");
const { readLedger } = await import("@/lib/director/service");
const artifacts = await import("@/lib/projects/planning/artifact-store");
const { filmWordsSource } = await import("@/lib/projects/planning/film-sources");
const { filmNotesPages, parseFilmNotesPage, mergeFilmNotesPages, FILM_NOTES_PAGE_CHARS } = await import("@/lib/projects/planning/film-notes");

const LEAD = "This message did not accept anything; this turn changed nothing. Film notes version 2 is waiting. The way to do it: accept notes.";
const user = (id, text) => ({ id, ts: "2026-11-27T00:00:00.000Z", role: "user", text, conversation: { kind: "reply", source: "artist" } });
const reply = (id, text, extra = {}) => ({ id, ts: "2026-11-27T00:00:01.000Z", role: "assistant", text, conversation: { kind: "reply", source: "advisor", ...extra } });

test("a pure operational reply leaves the model window with its artist turn; a mixed one keeps only the model's words; others are untouched", () => {
  const messages = [
    user("u1", "Accept the Film Notes for me."),
    reply("a1", `${LEAD}\n\nNo model was asked.`, { operationalLead: { version: 1, text: LEAD } }),
    user("u2", "Accept the notes and tell me what the ending should feel like."),
    reply("a2", `${LEAD}\n\nThe ending could close on her stillness at the jetty.`, { operationalLead: { version: 1, text: LEAD } }),
    user("u3", "What is she afraid of?"),
    reply("a3", "She is afraid that the boat will not come."),
  ];
  const window = directorModelWindowMessages(messages);
  assert.deepEqual(window.map(row => row.id), ["u2", "a2", "u3", "a3"], "the pure operational turn and its reply leave");
  assert.equal(window.find(row => row.id === "a2").text, "The ending could close on her stillness at the jetty.", "a mixed reply keeps only the model's words");
  assert.ok(!window.some(row => /did not accept anything|nothing was changed/.test(row.text)), "no server status words remain");
  assert.equal(window.find(row => row.id === "a3").text, messages[5].text, "an ordinary reply is unchanged");
});

test("the header chat's transcript loses only the operational leads, and is the same list when there are none", () => {
  const plain = [user("u1", "What is she afraid of?"), reply("a1", "Of the empty lake.")];
  assert.deepEqual(directorWithoutOperationalLeads(plain), plain, "no operational reply: the same transcript, byte for byte");
  const header = [user("u1", "Approve the board."), reply("a1", `Checked the plan.\n\n${LEAD}\n\nNo model was asked.`, { operationalLead: { version: 1, text: LEAD } })];
  assert.deepEqual(directorWithoutOperationalLeads(header).map(row => row.text), ["Approve the board.", "Checked the plan."]);
  const only = [user("u1", "Approve the board."), reply("a1", `${LEAD}\n\nNo model was asked.`, { operationalLead: { version: 1, text: LEAD } })];
  assert.deepEqual(directorWithoutOperationalLeads(only).map(row => row.id), ["u1"], "a reply that was only the lead leaves");
});

/* Deploy 209's operational replies carry no marker. A pure one is identified by the server's own metadata, never its words. */
const legacyPure = (id, why = "an operational request (accept) that no closed command admitted: built by the server from the operation catalogue; a model is never the author of an operational reply") =>
  ({ id, ts: "2026-11-27T00:00:01.000Z", role: "assistant", text: `${LEAD}\n\nNo model was asked.`,
    conversation: { kind: "reply", source: "system", reading: { mode: "records", answeredFrom: "fixed", sources: [], timings: {}, modelInvoked: false, status: "completed",
      provenance: { version: 1, path: "fixed", why, model: null } } } });

test("deploy 209's pure operational replies leave the window by their recorded metadata; a mixed one is not guessed at; another fixed reply stays", () => {
  const unsupported = legacyPure("a2", "an unsupported operation: the catalogue's fixed reply");
  const mixed = reply("a3", `${LEAD}\n\nThe ending could close on her stillness.`, { reading: { mode: "creative", sources: [], timings: {}, modelInvoked: true } });
  const messages = [user("u1", "Accept the Film Notes for me."), legacyPure("a1"), user("u2", "Add lip-sync."), unsupported,
    user("u3", "Accept the notes and tell me about the ending."), mixed];
  assert.deepEqual(directorModelWindowMessages(messages).map(row => row.id), ["u2", "a2", "u3", "a3"], "the pure legacy turn and its reply leave");
  assert.equal(directorModelWindowMessages(messages).find(row => row.id === "a3").text, mixed.text, "a legacy mixed reply stays as stored: nothing marks its paragraph's end");
  assert.deepEqual(directorWithoutOperationalLeads(messages).map(row => row.id), ["u1", "u2", "a2", "u3", "a3"], "the header chat's transcript loses the legacy pure reply too");
  /* Its words alone never identify it: the same text as a model reply stays. */
  const lookalike = reply("a4", `${LEAD}\n\nNo model was asked.`, { reading: { mode: "creative", sources: [], timings: {}, modelInvoked: true } });
  assert.deepEqual(directorModelWindowMessages([user("u4", "Hm?"), lookalike]).map(row => row.id), ["u4", "a4"]);
});

function brain(context, answer) {
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const href = String(url);
    if (!href.startsWith("http://brain.test/")) return new Response("unavailable", { status: 503 });
    if (href.endsWith("/health")) return Response.json({ status: "ok" });
    if (href.endsWith("/props")) return Response.json({ default_generation_settings: { n_ctx: 16_384 }, model_path: "/models/fixture-chat-4b.gguf" });
    if (href.endsWith("/tokenize")) return Response.json({ tokens: new Array(Math.ceil(JSON.parse(init.body).content.length / 4)).fill(1) });
    if (href.endsWith("/v1/chat/completions")) {
      const body = JSON.parse(init.body);
      if (!body.stream) return Response.json({ choices: [{ message: { content: answer }, finish_reason: "stop" }] });
      const encoder = new TextEncoder();
      const deltas = answer.split(/(?<=\s)/);
      let at = 0;
      return new Response(new ReadableStream({ pull(controller) {
        if (at < deltas.length) { controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: deltas[at++] } }] })}\n\n`)); return; }
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`));
        controller.close();
      } }), { headers: { "content-type": "text/event-stream" } });
    }
    throw new Error(`unexpected brain request ${href}`);
  });
}

test("a general answer withheld for its claims names the checks in its ledger evidence, never a bare 'invented'", async context => {
  const created = await store.createProject({ name: `S1 window ${randomUUID()}`, kind: "visual", castPolicy: "single", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { brief: "She walks from the farmhouse to the jetty at dawn and watches the still water." });
  const project = await store.getProject(created.id), words = filmWordsSource(project);
  const reading = mergeFilmNotesPages(filmNotesPages(words).map(page => parseFilmNotesPage({ version: 3, pageId: page.pageId,
    headings: [], narratives: ["L1"], dialogue: [], durations: [], ambiguities: [] }, page, words)), words, FILM_NOTES_PAGE_CHARS);
  artifacts.createPlanningDraft({ projectId: created.id, key: "", schemaVersion: 1, origin: "brain", model: "fixture-planner-35b",
    kind: "film.notes", passVersion: "film-notes@4", inputs: { "source.film-words:": reading.notes.sourceSha256 }, content: reading });
  brain(context, "From the current project records: Film notes version 7 is accepted and the pitches are rendered.");
  const response = await POST(new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ requestId: `held-${randomUUID()}`, text: "What should the ending feel like?" }) }), { params: Promise.resolve({ projectId: created.id }) });
  const body = await response.json();
  assert.equal(body.assistantMessage.conversation.reading.modelInvoked, true);
  const lines = readLedger(50, created.id).flatMap(row => row.evidence ?? []).filter(line => /^director reading: online but WITHHELD; /.test(line));
  assert.ok(lines.length >= 1, `the withheld answer is recorded: ${JSON.stringify(readLedger(50, created.id).flatMap(row => row.evidence ?? []))}`);
  for (const line of lines) {
    assert.doesNotMatch(line, /WITHHELD; invented\s*$/, "never a bare 'invented' with nothing after it");
    assert.match(line, /WITHHELD; (?:invented \S|[a-z][a-z-]+)/, "it names what withheld it");
  }
});
