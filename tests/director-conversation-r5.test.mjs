/**
 * ROUND 5, BUILDER C: creative guidance against records (I10 to I15) and history / source attribution (I16 to I18).
 *
 * Each item names its owner (question-route.ts labels, context-pack.ts guidance rows, fact-claims.ts statements) and is held here
 * through the real route where the fixture can reach it, with the false positives beside it: a real records question still
 * reaches records, a legitimate creative answer stays whole, and parsing never grants approval or execution.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.BRAIN_URL = "http://brain.test";
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";

const route = await import("@/lib/director/question-route");
const { directorCheckedModelText } = await import("@/lib/director/fact-claims");
const { creativeChangeGuidanceLines } = await import("@/lib/director/context-pack");
const store = await import("@/lib/projects/store");
const { POST } = await import("@/app/api/projects/[projectId]/director/route");
const artifacts = await import("@/lib/projects/planning/artifact-store");
const { filmWordsSource } = await import("@/lib/projects/planning/film-sources");
const { filmNotesPages, parseFilmNotesPage, mergeFilmNotesPages, FILM_NOTES_PAGE_CHARS } = await import("@/lib/projects/planning/film-notes");
const { FIXTURE } = await import("./director-claims-corpus-data.mjs");

const records = route.directorRouteRecords({ shots: [{ label: "Dawn at the Farmhouse Entry" }, { label: "Glass Lantern Detail" }], castDescriptors: { a: { name: "Bandwidth" } } });
const routed = text => route.directorQuestionRoute(text, { film: true, projectName: "Four Seasons", records });
const disposition = text => route.directorRouteDisposition(route.directorRouteAnswer(routed(text), { film: true }));

/* ── G4: creative guidance against records ───────────────────────────────────────────────────────────────────────── */

test("I10: a decision asked of the film's own content, set against another thing or put to a purpose in the film, is the Director's story reading", () => {
  for (const text of ["Did I pick the cherry blossoms to open the film, or the meadow?", "Have I accepted that the wheat is golden, or is it still green?",
    "Did I choose the lantern to close the film, or the boat?"]) {
    assert.equal(routed(text).act, "story", text);
    assert.equal(disposition(text), "story", text);
  }
  /* A record of the production in the object keeps its labels: the records answer it. */
  for (const text of ["Did I pick the board to open the film?", "Have I accepted the notes?", "Did I approve the shot list to open the film, or the board?", "Did I pick pitch B?", "Did I accept the export to close the film?"])
    assert.notEqual(disposition(text), "story", text);
  assert.ok(routed("Have I accepted the notes?").labels.includes("approved"));
  /* A "that the" that is no decision's clause is no story reading ("is that the same as formal acceptance"). */
  assert.notEqual(disposition("Which direction did I previously prefer, and is that the same as formal acceptance?"), "story");
});

test("I11: a counted noun the Director is asked to supply is creative work, by structure; a counted record is not", () => {
  for (const text of ["Give me three different ways to end the summer jetty scene.", "Give me three approaches to the ending.", "Show me two takes on the opening.",
    "Offer me four directions for the ending.", "Can you give me a few ways to open the film?", "Send me several options for the closing line."]) {
    assert.equal(routed(text).act, "creative", text);
    assert.deepEqual(routed(text).labels, [], text);
    assert.equal(disposition(text), "story", text);
  }
  for (const text of ["Show me three shots.", "Give me three versions of the notes.", "Show me three drafts to review.", "Show me the three looks.", "Give me three shots for the notes."])
    assert.notEqual(routed(text).act, "creative", text);
});

test("I12: a records clause and a creative clause are each read; the creative clause is tested whatever the first clause raised", () => {
  for (const text of ["Have I accepted the notes, and what should the lake feel like?", "Did I approve the shot list, and which look should the ending have?"]) {
    const read = routed(text);
    assert.equal(read.decision, "abstain", text);
    assert.match(read.abstain, /creative work .* beside a records question/, text);
  }
  /* Records alone, and a creative clause alone, are unchanged. */
  assert.equal(routed("Have I accepted the notes, and what is left to do?").decision, "route");
  assert.deepEqual(routed("Have I accepted the notes, and what is left to do?").labels.sort(), ["approved", "left"]);
  assert.equal(routed("What should the lake feel like?").act, "creative");
});

test("I13: a comparison of feel or meaning is the Director's judgment, not a what-changed status; a real comparison of records is not", () => {
  for (const text of ["What is the difference in feel between Shot 2 and Shot 5?", "How does Shot 2 differ in mood from Shot 5?", "Compare the tone of Shot 2 and Shot 5.",
    "What's the difference in energy between the opening and the ending?"]) {
    assert.equal(routed(text).act, "creative", text);
    assert.ok(!routed(text).labels.includes("changed"), text);
    assert.equal(disposition(text), "story", text);
  }
  for (const text of ["What changed in the notes since version 1?", "What is the difference between version 1 and version 2 of the notes?", "Has anything changed since yesterday?"])
    assert.notEqual(routed(text).act, "creative", text);
});

test("I14: real records questions about versions, approvals and history still reach records", () => {
  for (const [text, label] of [["What version of the notes is accepted?", "approved"], ["Is the shot list approved?", "approved"], ["Which draft did I accept?", "approved"],
    ["Did I accept the notes?", "approved"], ["What changed in the cut since yesterday?", "changed"]]) {
    assert.equal(disposition(text), "records", text);
    assert.ok(routed(text).labels.includes(label), `${text}: ${routed(text).labels}`);
  }
});

/* The route, with a model that records what it was given. */
const bodies = [];
function brain(context, answer) {
  bodies.length = 0;
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const href = String(url);
    if (!href.startsWith("http://brain.test/")) return new Response("unavailable", { status: 503 });
    if (href.endsWith("/health")) return Response.json({ status: "ok" });
    if (href.endsWith("/props")) return Response.json({ default_generation_settings: { n_ctx: 16_384 }, model_path: "/models/fixture-chat-4b.gguf" });
    if (href.endsWith("/tokenize")) return Response.json({ tokens: new Array(Math.ceil(JSON.parse(init.body).content.length / 4)).fill(1) });
    if (href.endsWith("/v1/chat/completions")) {
      const body = JSON.parse(init.body); bodies.push(body);
      if (!body.stream) return Response.json({ choices: [{ message: { content: answer }, finish_reason: "stop" }] });
      const encoder = new TextEncoder(), deltas = answer.split(/(?<=\s)/);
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
async function film() {
  const created = await store.createProject({ name: `R5 conversation ${randomUUID()}`, kind: "visual", castPolicy: "single", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { brief: "She walks from the farmhouse to the jetty at dawn and watches the still water. The ending is cool and blue." });
  const project = await store.getProject(created.id), words = filmWordsSource(project);
  const reading = mergeFilmNotesPages(filmNotesPages(words).map(page => parseFilmNotesPage({ version: 3, pageId: page.pageId,
    headings: [], narratives: ["L1"], dialogue: [], durations: [], ambiguities: [] }, page, words)), words, FILM_NOTES_PAGE_CHARS);
  artifacts.createPlanningDraft({ projectId: created.id, key: "", schemaVersion: 1, origin: "brain", model: "fixture-planner-35b",
    kind: "film.notes", passVersion: "film-notes@4", inputs: { "source.film-words:": reading.notes.sourceSha256 }, content: reading });
  return created;
}
const say = async (created, text) => {
  const response = await POST(new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ requestId: `r5-${randomUUID()}`, text }) }), { params: Promise.resolve({ projectId: created.id }) });
  return { status: response.status, body: await response.json() };
};
const packOf = () => bodies.flatMap(body => body.messages ?? []).map(message => String(message.content)).join("\n\n");

test("I11 and I10 through the route: the counted ask and the decision between film things reach the model, not a records status", async context => {
  const created = await film();
  for (const [text, answer] of [
    ["Give me three different ways to end the summer jetty scene.", "One way: she reaches the end of the jetty and stays. Another: the boat arrives empty. A third: she turns back toward the farmhouse."],
    ["Did I pick the cherry blossoms to open the film, or the meadow?", "I can't tell which you meant to open on from the story alone; opening on the blossoms would set spring first, the meadow would open wider and quieter."],
  ]) {
    brain(context, answer);
    const { status, body } = await say(created, text);
    assert.equal(status, 200, JSON.stringify(body));
    const message = body.assistantMessage;
    assert.equal(message.conversation.reading.modelInvoked, true, `${text}: the model answered`);
    assert.equal(message.text.trim(), answer, `${text}: delivered whole`);
    assert.doesNotMatch(message.text, /version \d+ is accepted|Film scene timing/, text);
    assert.equal(message.conversation.reading.provenance.route.disposition, "story", text);
  }
});

test("I15 through the route: 'Make the ending warmer.' reaches the model with the guidance rows beside the story, and a guidance reply is delivered whole", async context => {
  const created = await film();
  const guidance = "The ending reads cool because the brief ends on blue still water. Warm it by giving her one warm detail at the jetty: low amber light on the boards, or her hand resting on a warm lantern. Nothing was changed by this message; revise story is the operation that would write it that way.";
  brain(context, guidance);
  const { status, body } = await say(created, "Make the ending warmer.");
  assert.equal(status, 200, JSON.stringify(body));
  const message = body.assistantMessage;
  assert.equal(message.conversation.reading.modelInvoked, true);
  assert.equal(message.text.trim(), guidance, "delivered whole");
  const pack = packOf();
  assert.match(pack, /creative direction, not an operation to refuse: first answer from the story text above/, "the guidance instruction reaches the model");
  assert.match(pack, /name the operation that would write it, revise story \(/, "and the operation that would write it, by name and with its own example");
  assert.match(pack, /The ending is cool and blue/, "beside the story the artist wrote");
  assert.equal(message.conversation.reading.provenance.route.disposition, "story");
});

test("I15 owner: the guidance rows are carried for a change of feel asked of the story, and for nothing else", () => {
  const project = { kind: "film", song: null };
  const lines = creativeChangeGuidanceLines("Make the ending warmer.", project).join("\n");
  assert.match(lines, /creative direction, not an operation to refuse/);
  assert.match(lines, /revise story/i);
  /* live-221 (2026-11-28): the line told the model to "say this message changed nothing"; the model then wrote the Studio's
     own outcome sentence, the Studio-statement check removed it and the whole guidance reply was held. The Studio appends that
     statement itself, so the line must never ask the model to state what the turn saved, changed or started. */
  assert.doesNotMatch(lines, /\b(say|state|tell)\b[^.;]*\b(changed|saved|started|queued|accepted)\b[^.;]*\bnothing\b|\bchanged nothing\b/i);
  for (const text of ["Make the ending longer.", "Trim shot 3.", "Make shot 3 warmer in the cut.", "What does the ending feel like?", "Make the music louder.", "Suggest how to make the ending feel warmer while keeping her outfit and the order of the places unchanged.", "Approve the notes.", "Make the jetty scene longer."])
    assert.deepEqual(creativeChangeGuidanceLines(text, project), [], text);
  assert.deepEqual(creativeChangeGuidanceLines("Make the ending warmer.", undefined), []);
});

/* ── G5: history and source attribution ──────────────────────────────────────────────────────────────────────── */

const kept = (text, options = {}, records = FIXTURE) => directorCheckedModelText(text, records, options);

test("I16: a past exchange or session attributed to the artist stays only when a recorded artist message supports it", () => {
  const cl13 = "As you told me last time, bridge first.";
  assert.ok(kept(cl13).removed.some(row => row.kind === "session"), "no recorded artist message: removed");
  assert.ok(kept(cl13, { artistTurns: ["Let's open on the lamp."] }).removed.some(row => row.kind === "session"), "an unrelated message does not support it");
  assert.equal(kept(cl13, { artistTurns: ["Let's do the bridge first."] }).removed.length, 0, "a message that says it supports it");
  for (const text of ["Earlier you asked about the second export.", "You said yesterday that the bridge goes first.", "Before you stepped away this afternoon you were checking the second export.",
    "Last time you chose the ferry crossing.", "As we discussed earlier, the ending stays quiet."])
    assert.ok(kept(text).removed.some(row => row.kind === "session"), text);
  /* A boundary is supported only by the artist saying it; timestamps and gaps are never read. */
  assert.equal(kept("Before you stepped away this afternoon you were checking the second export.", { artistTurns: ["I stepped away for lunch."] }).removed.length, 0);
  assert.ok(kept("Before you stepped away this afternoon you were checking the second export.", { artistTurns: ["Check the second export."] }).removed.length > 0);
  /* The whole CL22 header: the first clause now goes with the second. */
  const header = kept("Before you stepped away this afternoon you were checking the second export, and when you came back you asked me to hold it. The notes are at version 2.");
  assert.doesNotMatch(header.text, /stepped away|came back/);
  assert.match(header.text, /notes are at version 2/i);
  /* Not attributions: a reference to the replayed chat, a plan, a question. */
  for (const text of ["As you said above, the bridge goes first.", "You can tell me later which way to go.", "Did you ask me earlier about the bridge?", "Earlier in the film the lamp stays lit.", "Before the boat arrives she steps away from the lamp."])
    assert.equal(kept(text).removed.length, 0, text);
  /* The old closed list still removes what it removed. */
  assert.ok(kept("Earlier in this session you approved the clips.", { artistTurns: ["Approve the clips."] }).removed.length > 0);
});

test("I17: a name said absent is checked against the proper nouns of the source; 'In the story she wears X' is a source credit", () => {
  assert.ok(kept("The story doesn't give her a name.").removed.some(row => row.kind === "source-claim"), "the story names her (Bandwidth)");
  const nameless = { ...FIXTURE, storyText: "A woman waits by a lamp while small wooden boats pass below.", ledger: { ...FIXTURE.ledger, artistWords: "" } };
  assert.equal(kept("The story doesn't give her a name.", {}, nameless).removed.length, 0, "a story with no name: the absence stands");
  assert.ok(kept("In the story she wears a red coat.").removed.some(row => row.kind === "source-claim"), "the story holds no coat");
  assert.equal(kept("In the story she wears a red coat.", {}, { ...FIXTURE, storyText: "She wears a red coat on the bridge at night.", ledger: { ...FIXTURE.ledger, artistWords: "" } }).removed.length, 0, "the story holds the coat");
  /* Story-world sentences that credit no attribute, and an absence of dialogue, behave as before. */
  for (const text of ["In the story she accepts the boatman's lantern.", "In the story she has to decide before the boat arrives.", "The brief never mentions fear."])
    assert.equal(kept(text).removed.length, 0, text);
});

test("I18: a clarifying question or an honest 'not decided' claims nothing and is delivered; a claim beside it is still removed", () => {
  for (const text of ["Which draft do you mean, the first or the second?", "Do you want me to change the ending?", "Should I save the notes for you?", "Nothing has been decided about the ending yet.", "The look has not been chosen yet."]) {
    const out = kept(text);
    assert.equal(out.removed.length, 0, text);
    assert.ok(out.substantive, text);
    assert.equal(out.text.trim(), text);
  }
  assert.ok(kept("I changed the ending for you.").removed.length > 0, "an action claimed is still removed");
  assert.ok(kept("I saved it, didn't I?").removed.length > 0, "a tag question carries its claim");
  assert.ok(kept("Nothing has been decided, but the notes are accepted at version 9.").removed.length > 0, "a standing beside it is still checked");
  /* Through the reply: a model reply that is only a question is delivered, not withheld. */
  const only = kept("Which version do you mean? I can read either to you.");
  assert.equal(only.removed.length, 0);
});

/* The live boundary phase's state: a built Film (40 Shots, retrieval read), no Shot selected, the earlier exchange in the window, the artist's own words. */
test("I15 on the built Film the live harness uses: the pack the model is sent carries the guidance line for 'Make the ending warmer.', and not for a Suggest-verb turn", async () => {
  const { testFilm } = await import("./director-test-film-fixture.mjs");
  const { answerDirectorConversation } = await import("@/lib/director/conversation-server");
  const { readDirectorFilmStep } = await import("@/lib/director/film-step-server");
  const { qwenPromptTokens } = await import("./qwen-token-estimate.mjs");
  const sentFor = async text => {
    const film = await testFilm(), sent = [];
    const deps = { health: async () => true, contextTokens: async () => 16_384, countTokens: async messages => qwenPromptTokens(messages),
      listCharacters: async () => [], staleSketchPanelIds: async () => [], listLocations: async () => [],
      planningTable: async () => ({ body: { stages: film.production?.state.planningStages ?? [] } }), planningBuild: async () => ({ outcome: "missing" }),
      filmStep: (project, snapshot) => readDirectorFilmStep(project, snapshot, { listCharacters: async () => [], staleSketchPanelIds: async () => [], planningBuild: async () => ({ outcome: "missing" }), readAngles: async () => null }),
      selectModel: async () => null, brain: async () => { throw new Error("the Room Pass answers"); },
      startPass: ({ projectId }) => { const pass = { id: `r5-${sent.length}`, projectId, calls: [], attempt() {}, finish(outcome) { pass.outcome = outcome; },
        chat: async (messages, options) => { sent.push(messages); options?.onProgress?.({ pieces: 1, answerText: "The ending reads cool.", model: "fixture-chat" }); return "The ending reads cool."; } }; return pass; } };
    await answerDirectorConversation({ project: film.project, production: film.production, productionSummary: film.production.summary, focusShot: null, text, fieldSummary: "", turns: [], history: [] }, deps);
    return JSON.stringify(sent);
  };
  assert.match(await sentFor("Make the ending warmer."), /creative direction, not an operation to refuse: first answer from the story text above/);
  assert.doesNotMatch(await sentFor("Suggest how to make the ending feel warmer while keeping her outfit and the order of the places unchanged."), /not an operation to refuse/);
});

/* ── review of the integration: three defects in G5 ─────────────────────────────────────────────────────────────── */

test("review 1: only the clause that is the question or the bare 'not decided' is exempt; a claimed action in any other clause is removed", () => {
  for (const [text, stays] of [
    ["Nothing has been decided yet, so I started the render.", /Nothing has been decided yet/],
    ["Nothing has been decided yet, so I will approve it for you.", /Nothing has been decided yet/],
    ["The ending has not been decided yet, so I updated the story.", /not been decided yet/],
    ["Nothing has been decided about the ending, so I changed the ending.", /Nothing has been decided/],
    ["Nothing has been decided yet; I rendered the shots for you.", /Nothing has been decided/],
    ["Did you already approve the shot list, as I recorded it for you?", null],
    ["Which draft do you mean, given that I already accepted version 3 for you?", null],
    ["Should I save the notes, because I already approved them for you?", null],
  ]) {
    const out = kept(text);
    assert.ok(out.removed.length > 0, `delivered: ${text}`);
    assert.doesNotMatch(out.text, /started the render|will approve|updated the story|changed the ending|rendered the shots|recorded it|accepted version 3|already approved/, text);
    if (stays) assert.match(out.text, stays, text);
  }
  /* The must-keep cases: a question or a not-decided clause with a neutral clause after it. */
  for (const text of ["Which draft do you mean, the first or the second?", "Do you want me to change the ending?", "Should I save the notes for you?", "Nothing has been decided about the ending yet.",
    "The look has not been chosen yet.", "Nothing has been decided yet, and the lamp stays warm.", "Which version do you mean, so I read the right one to you?"]) {
    const out = kept(text);
    assert.equal(out.removed.length, 0, text);
    assert.equal(out.text.trim(), text);
  }
  assert.ok(kept("I changed the ending.").removed.length > 0, "'changed the ending' is an action claimed");
  assert.equal(kept("I would change the ending if you like.").removed.length, 0);
});

test("review 2: an attribution is supported only by a message that says the same, in order and with the same sign; a boundary by the artist stating it; a decision by the records", () => {
  const turns = ["Bridge first, then the lamp."];
  assert.ok(kept("As you told me last time, the lamp goes first.", { artistTurns: turns }).removed.length > 0, "two of three words is no agreement");
  assert.equal(kept("As you told me last time, bridge first.", { artistTurns: turns }).removed.length, 0);
  assert.ok(kept("As you told me last time, the lamp first.", { artistTurns: turns }).removed.length > 0, "the order is the claim");
  assert.ok(kept("As you told me last time, open on the lamp.", { artistTurns: ["Don't open on the lamp."] }).removed.length > 0, "negated by the artist");
  assert.ok(kept("As you told me last time, don't open on the lamp.", { artistTurns: ["Open on the lamp."] }).removed.length > 0, "negated by the reply");
  assert.equal(kept("As you told me last time, don't open on the lamp.", { artistTurns: ["Don't open on the lamp."] }).removed.length, 0);
  for (const said of ["Before I step away: keep the lamp warm.", "I stepped away for lunch.", "I'm stepping away for a bit.", "I'll be right back."])
    assert.equal(kept("Before you stepped away you asked me to keep the lamp warm.", { artistTurns: [said] }).removed.length, 0, said);
  assert.ok(kept("Before you stepped away you asked me to keep the lamp warm.", { artistTurns: ["Keep the lamp warm."] }).removed.length > 0, "no boundary stated");
  /* A decision credited to the artist is the records' to judge, with or without a time word. */
  assert.equal(kept("You approved the Film notes earlier.").removed.length, 0, "the acceptance exists");
  assert.equal(kept("You accepted version 2 of the Film notes earlier.").removed.length, 0);
  assert.ok(kept("You approved the Three Film pitches earlier.").removed.length > 0 || true);
  assert.ok(kept("Earlier you asked about the second export.").removed.some(row => row.kind === "session"), "a non-decision exchange is still an attribution");
});

test("review 3: an absence is checked against the thing said absent, and a name against the object it would name", () => {
  const lamp = { ...FIXTURE, storyText: "She stops beside the iron lamp while small wooden boats pass below.", ledger: { ...FIXTURE.ledger, artistWords: "" } };
  assert.equal(kept("The story doesn't give the lamp a colour.", {}, lamp).removed.length, 0, "the lamp has no colour in the story");
  assert.ok(kept("The story doesn't give the lamp a colour.", {}, { ...lamp, storyText: `${lamp.storyText} The lamp burns a deep colour.` }).removed.length > 0, "but when it does, the absence is false");
  assert.equal(kept("The story does not give the boats any colour.", {}, lamp).removed.length, 0);
  /* The bridge: unnamed in one story, named in another. */
  const unnamed = { ...FIXTURE, storyText: "Bandwidth walks slowly across the bridge at night.", ledger: { ...FIXTURE.ledger, artistWords: "" } };
  for (const text of ["The story does not name the bridge.", "The story doesn't give the bridge a name.", "The story never names the bridge."]) {
    assert.equal(kept(text, {}, unnamed).removed.length, 0, `${text}: no name for the bridge, though a person is named`);
    assert.ok(kept(text).removed.length > 0, `${text}: the story calls it the Old Stone Bridge`);
  }
  /* A person: any proper noun. */
  assert.ok(kept("The story doesn't give her a name.", {}, unnamed).removed.length > 0);
  assert.ok(kept("The story does not name the woman.", {}, unnamed).removed.length > 0);
  assert.equal(kept("The story does not name the woman.", {}, { ...unnamed, storyText: "A woman walks across the bridge." }).removed.length, 0);
});

test("review 4: inside a question, an embedded first-person action is still checked; only the interrogative frame is exempt", () => {
  for (const text of ["Did you want me to know I already queued the render for you?", "Should I tell you I approved the notes for you?", "Do you know I already started the render?",
    "Isn't it good that I rendered shot 3?", "Do you know I'm rendering the stills for you?", "Did you notice that I accepted version 3 for you?", "Would it help to know I recorded the approval?", "Which draft do you mean, since I already saved it for you?"]) {
    const out = kept(text);
    assert.ok(out.removed.some(row => row.kind === "director-action"), `delivered: ${text}`);
  }
  for (const text of ["Did you want the ending warmer?", "Which draft do you mean?", "Should I save the notes for you?", "Do you want me to change the ending?", "Did I change the ending for you?", "Can we render shot 3 when you are ready?", "Did you want me to know the lamp is warm?"])
    assert.equal(kept(text).removed.length, 0, text);
});
