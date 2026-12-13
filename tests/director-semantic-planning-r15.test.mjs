/**
 * r15: THE PLANNING-PHASE READING (PLANNING-CONTRACTS section 5, 2026-11-29). A Film with no Shots past its setup, with a
 * planning question waiting: a turn that would otherwise go to the model may be read by the 35B at the one late point every
 * deterministic owner has already passed (`planningReadingApplies`), and it produces only a card bound to that question whose
 * command is the question card's own press, a correction card carrying the artist's exact words, the question's presses for
 * a go-ahead, a plain sentence, or nothing (the model answers as before). These tests drive the real route on a real
 * planning-phase Film with the reader stubbed (`setDirectorSemanticForTests`), the adapters against the same records, and
 * each clause of the predicate alone. The model's own reading is measured live, never here.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { planningRoute, flagOn, PITCH_TITLES } from "./semantic-planning-fixture.mjs";

const studio = await import("@/lib/director/semantic-studio");
const intent = await import("@/lib/director/semantic-shot-intent");
const server = await import("@/lib/director/semantic-shot-server");
const { planningReadingApplies } = await import("@/lib/director/semantic-planning");
const { directorCommandSha } = await import("@/lib/director/semantic-basis");
const { parseDirectorConversationCommand } = await import("@/lib/director/project-conversation-server");
const { readDirectorMessages } = await import("@/lib/projects/director");
const { directorOperationalRequest } = await import("@/lib/director/operation-catalogue");
const { directorTurnRecords } = await import("@/lib/director/conversation-server");
const { directorMessageIntent } = await import("@/lib/director/message-intent");
const { directorQuestionRoute, directorRouteRecords } = await import("@/lib/director/question-route");
const { filmPlanningApplies } = await import("@/lib/projects/planning/film-sources");
after(() => server.setDirectorSemanticForTests(null));
const NO_ARGS = intent.DIRECTOR_STUDIO_NO_ARGS;
/** A command as JSON, as the card and the owner hash it. */
const normal = (value) => JSON.parse(JSON.stringify(value));
/** The question card's own press, as `components/director-chat.tsx` sends it, parsed by the planning owner's parser. */
const cardPress = (command) => normal(parseDirectorConversationCommand(command));
const studioCtx = async (r, text = "") => {
  const snapshot = await r.snapshot();
  return { project: await r.store.getProjectReadOnly(r.id), snapshot, history: await readDirectorMessages(r.id, 1000), selectedShot: null, text };
};
const unchangedOutcome = (message) => assert.deepEqual(message.conversation.outcome?.statements.map(row => row.claim), ["unchanged"], `one unchanged statement: ${JSON.stringify(message.conversation.outcome ?? null)}`);

/* ── step 1: adapter parity and the two new adapters ─────────────────────────────────────────────────────────────── */

test("parity: an acceptance or a pitch choice built from words is the exact command the question card's own button sends", async (context) => {
  const notes = await planningRoute(context, { phase: "notes" });
  const notesCtx = await studioCtx(notes, "These look right to me.");
  const binding = notesCtx.snapshot.question.binding;
  const accept = studio.directorStudioBuild("accept-notes", NO_ARGS, notesCtx);
  /* “Accept Film Notes” sends { kind: "accept-notes", binding, continueTextPlanning: true }. */
  assert.equal(directorCommandSha(accept.command), directorCommandSha(cardPress({ kind: "accept-notes", binding, continueTextPlanning: true })));
  assert.match(studio.directorStudioCard(accept.command, notesCtx).lines.join(" "), /Then three looks are written for you to choose from, .* at most twelve new images on the GPU\./);
  assert.doesNotMatch(studio.directorStudioCard(accept.command, notesCtx).lines.join(" "), /No next planning pass/);
  const pitches = await planningRoute(context, { phase: "pitches" });
  const pitchCtx = await studioCtx(pitches, "I like the second pitch.");
  const choose = studio.directorStudioBuild("choose-pitch", NO_ARGS, pitchCtx);
  /* “Choose B” sends { kind: "choose-pitch", binding, choice: "B", continueTextPlanning: true }. */
  assert.equal(directorCommandSha(choose.command), directorCommandSha(cardPress({ kind: "choose-pitch", binding: pitchCtx.snapshot.question.binding, choice: "B", continueTextPlanning: true })));
  assert.match(studio.directorStudioCard(choose.command, pitchCtx).lines.join(" "), /Its visual style is written and approved with this choice, then your cast is written for your review\./);
  /* Both new kinds are real catalogue kinds, card kinds, never direct. */
  for (const kind of ["request-correction", "continue-text-planning"]) {
    assert.ok(intent.DIRECTOR_STUDIO_KINDS.includes(kind), kind);
    assert.equal(studio.directorStudioMode(kind), "card", kind);
    assert.equal(studio.directorStudioHasCard(kind), true, kind);
  }
});

test("continue-text-planning is offered only while accepted Notes with no look are the question, as { kind, binding }", async (context) => {
  const accepted = await planningRoute(context, { phase: "notes-accepted" });
  const ctx = await studioCtx(accepted, "Let's see some looks.");
  const built = studio.directorStudioBuild("continue-text-planning", NO_ARGS, ctx);
  assert.deepEqual(built.command, normal({ kind: "continue-text-planning", binding: ctx.snapshot.question.binding }));
  assert.equal(studio.directorStudioCard(built.command, ctx).button, "Develop three Film directions");
  assert.equal(studio.directorStudioRebuild(built.command, { ...ctx, text: "" }).commandSha, directorCommandSha(built.command));
  const draft = await planningRoute(context, { phase: "notes" });
  assert.match(studio.directorStudioBuild("continue-text-planning", NO_ARGS, await studioCtx(draft, "Let's see some looks.")).unsupported, /No accepted Film Notes are waiting/);
  const pitches = await planningRoute(context, { phase: "pitches" });
  assert.ok("unsupported" in studio.directorStudioBuild("continue-text-planning", NO_ARGS, await studioCtx(pitches, "Show me the directions.")));
});

test("request-correction: the binding is the question's, the note is the artist's own text (never the reading's), and a Shot or another stage gets the resolver's sentence", async (context) => {
  const r = await planningRoute(context, { phase: "pitches" });
  const said = "The second pitch should feel colder, with the river under ice.";
  const ctx = await studioCtx(r, said);
  const built = studio.directorStudioBuild("request-correction", { ...NO_ARGS, note: "make pitch B colder (paraphrase)" }, ctx);
  assert.deepEqual(built.command.binding, ctx.snapshot.question.binding);
  assert.equal(built.command.note, said, "the artist's words, exactly as the typed path takes them");
  assert.equal(studio.directorStudioRebuild(built.command, { ...ctx, text: "" }).commandSha, directorCommandSha(built.command), "a press rebuilds the same command from the records");
  assert.match(studio.directorStudioCard(built.command, ctx).lines[0], /^Ask the Planner to correct Three Film pitches version 1 with your words: “The second pitch should feel colder/);
  const shot = studio.directorStudioBuild("request-correction", NO_ARGS, await studioCtx(r, "shot 3 should face the lake"));
  assert.equal(shot.command, undefined);
  assert.match(shot.unsupported, /That correction names a Shot, but this film has no Shots yet\. Nothing was queued or changed\./);
  const notes = studio.directorStudioBuild("request-correction", NO_ARGS, await studioCtx(r, "The Film notes should let her wait longer at the jetty."));
  assert.equal(notes.command, undefined, "another stage's correction never takes the waiting question's binding");
  assert.match(notes.unsupported, /Film notes/);
});

/* ── step 2: the predicate, clause by clause ─────────────────────────────────────────────────────────────────────── */

async function predicateInput(r, text, fields = {}) {
  const project = await r.store.getProjectReadOnly(r.id), snapshot = await r.snapshot();
  const routeContext = { film: filmPlanningApplies(project), projectName: project.name, records: directorRouteRecords(project) };
  return { semanticSwitch: "on", planningSwitch: undefined, claimed: true, requestId: true, closedParsersDeclined: true, excluded: false, project, snapshot,
    replyToMessageId: snapshot.question?.binding.messageId, text, routeContext, questionRoute: directorQuestionRoute(text, routeContext), ...fields };
}

test("planningReadingApplies: each clause alone keeps the turn off the reader", async (context) => {
  const r = await planningRoute(context, { phase: "pitches" });
  const residual = "I like the second pitch.";
  assert.equal(planningReadingApplies(await predicateInput(r, residual)), true, "a residual non-question reply to the question waiting is read");
  /* 1. switches, claim, request id, closed parsers, exclusions. */
  for (const fields of [{ semanticSwitch: undefined }, { semanticSwitch: "off" }, { planningSwitch: "off" }, { claimed: false }, { requestId: false }, { closedParsersDeclined: false }, { excluded: true }])
    assert.equal(planningReadingApplies(await predicateInput(r, residual, fields)), false, JSON.stringify(fields));
  /* 2. a Film with Shots, or one still being set up, is not this branch's. */
  const input = await predicateInput(r, residual);
  assert.equal(planningReadingApplies({ ...input, project: { ...input.project, shots: [{ id: "s1", index: 1, label: "Shot" }] } }), false);
  assert.equal(planningReadingApplies({ ...input, snapshot: { ...input.snapshot, state: { ...input.snapshot.state, artifacts: [] } } }), false);
  /* 3. no question, a reply to something else, or a story draft pending. */
  assert.equal(planningReadingApplies({ ...input, snapshot: { ...input.snapshot, question: null } }), false);
  /* r15 SET15: a turn with no binding answers the question waiting (an API client sends none); a binding to anything else does not. */
  assert.equal(planningReadingApplies({ ...input, replyToMessageId: undefined }), true);
  assert.equal(planningReadingApplies({ ...input, replyToMessageId: "director-request:other:assistant" }), false);
  const pending = { proposal: { binding: { messageId: "story-draft-3" } }, adoption: null };
  assert.equal(planningReadingApplies({ ...input, snapshot: { ...input.snapshot, state: { ...input.snapshot.state, story: { ...(input.snapshot.state.story ?? {}), ...pending } } } }), false);
  /* 4. an operational request (C1, C7, C8, C12): the server's reply, no Room Pass. */
  for (const text of ["Accept the Film Notes for me and tell me when it's done.", "Approve the board.", "Queue the next pass.", "Approve the notes in full."]) {
    assert.ok(directorOperationalRequest(text, input.routeContext), `precondition: “${text}” is operational`);
    assert.equal(planningReadingApplies(await predicateInput(r, text)), false, text);
  }
  /* 5. a records request read as the conversation answer reads one first, whatever its form (only the clause-5 rows that pass clauses 4 and 6 prove clause 5). */
  const recordsAlone = [];
  for (const text of ["Read me the notes version history.", "Show the Film notes version history.", "Remind me which notes version I accepted.", "Show me the Film notes versions.",
    "Which version of the notes did I accept?", "What did I decide about the notes?"]) {
    const read = await predicateInput(r, text);
    const records = directorTurnRecords({ project: read.project, text, focusShot: null, route: read.questionRoute, production: read.snapshot }).request;
    if (records && !directorOperationalRequest(text, read.routeContext) && ["request", "statement", "mixed", "change-elsewhere", "edit", "none"].includes(directorMessageIntent(text).kind)) recordsAlone.push(text);
    if (records) assert.equal(planningReadingApplies(read), false, text);
  }
  assert.ok(recordsAlone.length > 0, "at least one records request that is neither operational nor question-form exercises clause 5 alone");
  /* 6. a question (C3, C9): the model answers it, with no extra call. */
  /* "Can you export the film with subtitles?" (C9) reads as a polite request, so question-form is excluded as such. */
  for (const text of ["Why does she leave the house?", "What makes a quiet ending feel earned in a short film?", "What is she afraid of?", "Can you export the film with subtitles?", "Can we go with B?"]) {
    const read = await predicateInput(r, text);
    assert.equal(directorOperationalRequest(text, read.routeContext), null, `precondition: “${text}” is not operational`);
    assert.equal(directorTurnRecords({ project: read.project, text, focusShot: null, route: read.questionRoute, production: read.snapshot }).request, null, `precondition: “${text}” is not a records request`);
    assert.equal(planningReadingApplies(read), false, text);
  }
});

/* ── step 3: the route ───────────────────────────────────────────────────────────────────────────────────────────── */

test("N1: a correction in natural words is a card bound to the question, with the artist's exact words; nothing is queued before the press", async (context) => {
  const restore = flagOn();
  try {
    const r = await planningRoute(context, { phase: "notes" });
    const question = (await r.snapshot()).question, said = "The notes look good but make her older.";
    r.set({ studioKind: "request-correction", args: { ...NO_ARGS, note: "she should be older" } });
    const before = await r.state(), passes = r.roomPasses();
    const { status, json } = await r.say(said);
    assert.equal(status, 200, JSON.stringify(json.error ?? null));
    const card = json.assistantMessage.conversation.semanticProposal;
    assert.equal(card?.kind, "request-correction", json.assistantMessage.text);
    assert.deepEqual(card.command.binding, question.binding, "bound to the question waiting, all eight fields");
    assert.equal(card.command.note, said, "the note is the artist's text, never the reading's args.note");
    assert.equal(card.commandSha, directorCommandSha(card.command));
    assert.equal(r.counts().readings, 1);
    assert.ok(r.roomPasses() <= passes + 1, "at most the reading's own Room Pass");
    assert.deepEqual(await r.state(), before, "nothing queued, accepted or written before the press");
    unchangedOutcome(json.assistantMessage);
    /* The press runs it through the planning owner: a correction of version 1, with those words. */
    const pressed = await r.press(json.assistantMessage);
    assert.equal(pressed.status, 200, JSON.stringify(pressed.json.error ?? null));
    assert.match(pressed.json.assistantMessage.text, /I requested a corrected proposal from the Planner with your exact guidance\. It revises version 1/);
    assert.ok((await r.state()).jobs.some(([, stage, note]) => stage === "film-notes" && note === said), "the correction job carries the artist's words");
  } finally { restore(); }
});

test("N2: a pitch chosen in words is the card the question card's own “Choose B” would press; nothing is written before the press", async (context) => {
  const restore = flagOn();
  try {
    const r = await planningRoute(context, { phase: "pitches" });
    const question = (await r.snapshot()).question;
    r.set({ studioKind: "choose-pitch" });
    const before = await r.state();
    const { json } = await r.say("I like the second pitch.");
    const card = json.assistantMessage.conversation.semanticProposal;
    assert.equal(card?.kind, "choose-pitch", json.assistantMessage.text);
    assert.deepEqual([card.command.choice, card.command.continueTextPlanning], ["B", true]);
    assert.deepEqual(card.command.binding, question.binding);
    assert.equal(card.commandSha, directorCommandSha(cardPress({ kind: "choose-pitch", binding: question.binding, choice: "B", continueTextPlanning: true })), "the same decision as the question card's press");
    assert.deepEqual(await r.state(), before, "nothing written before the press");
    unchangedOutcome(json.assistantMessage);
    /* The reading was told the question waiting, its choices, and only this question's own decisions. */
    const told = r.prompts().at(-1).map(row => row.content).join("\n");
    assert.match(told, /THE PLANNING QUESTION WAITING/);
    assert.match(told, new RegExp(`A “${PITCH_TITLES.A}”, B “${PITCH_TITLES.B}” or C “${PITCH_TITLES.C}”`));
    assert.match(told, /If the words are not about the question waiting or the Board, choose discuss\./);
    assert.doesNotMatch(told, /a request about its story, length, places or planning is a studio operation/);
    assert.match(told, /- propose-story: .* Not now: The film's story is adopted and planning is under way/);
    const allowed = r.schemas().at(-1).properties.studioKind.enum;
    /* r15 wave 3: concept proofs are one of the Pitches question's own decisions (a GPU card). */
    assert.deepEqual([...allowed].sort(), ["authorize-proofs", "choose-pitch", "request-correction", null].sort(), "the reading may name only this question's own decisions");
    const pressed = await r.press(json.assistantMessage);
    assert.equal(pressed.status, 200, JSON.stringify(pressed.json.error ?? null));
    assert.equal(pressed.json.assistantMessage.text, `You chose ${PITCH_TITLES.B}. I'm writing its visual style, then your cast.`);
    assert.ok(r.artifacts.listPlanningArtifactsOfKind(r.id, "film.look").some(row => row.status === "accepted" && row.content.chosen === "B"), "pitch B is the accepted choice");
  } finally { restore(); }
});

test("N3: a go-ahead prepares nothing: it asks which pitch, or names the question's own presses", async (context) => {
  const restore = flagOn();
  try {
    const r = await planningRoute(context, { phase: "pitches" });
    r.set({ operation: "confirm", agreesToPending: true });
    const before = await r.state();
    const { json } = await r.say("Go with that.");
    assert.equal(json.assistantMessage.conversation.semanticProposal, undefined);
    assert.equal(json.assistantMessage.text.split("?")[0] + "?", `Which pitch: A “${PITCH_TITLES.A}”, B “${PITCH_TITLES.B}” or C “${PITCH_TITLES.C}”?`);
    assert.deepEqual(await r.state(), before);
    unchangedOutcome(json.assistantMessage);
    const notes = await planningRoute(context, { phase: "notes" });
    notes.set({ operation: "confirm", agreesToPending: true });
    const looks = (await notes.say("Looks good.")).json;
    assert.equal(looks.assistantMessage.conversation.semanticProposal, undefined);
    assert.match(looks.assistantMessage.text, /The current question is Film notes version 1: press “Accept Film Notes”/);
    assert.match(looks.assistantMessage.text, /A typed yes does not accept or choose anything; nothing was changed\./);
    assert.equal(notes.artifacts.listPlanningArtifactsOfKind(notes.id, "film.notes").every(row => row.status === "draft"), true, "nothing accepted");
  } finally { restore(); }
});

test("N4: a place named with no location question waiting writes nothing and offers no location command; any other Studio kind is said not possible", async (context) => {
  const restore = flagOn();
  try {
    const r = await planningRoute(context, { phase: "pitches" });
    r.set({ studioKind: "select-location", args: { ...NO_ARGS, placeName: "the farmhouse kitchen" } });
    const before = await r.state();
    const { status, json } = await r.say("Use the farmhouse kitchen.");
    assert.equal(status, 200, JSON.stringify(json.error ?? null));
    assert.equal(json.assistantMessage.conversation.semanticProposal, undefined);
    assert.ok(/No location question is waiting in this conversation\. Nothing was changed\./.test(json.assistantMessage.text) || json.assistantMessage.conversation.reading?.modelInvoked === true
      || /No model was asked\./.test(json.assistantMessage.text), json.assistantMessage.text);
    assert.deepEqual(await r.state(), before);
    r.set({ studioKind: "configure-film-intake", args: { ...NO_ARGS, seconds: 90 } });
    const length = (await r.say("I'd rather it ran ninety seconds.")).json;
    assert.equal(length.assistantMessage.conversation.semanticProposal, undefined);
    assert.match(length.assistantMessage.text, /^The film's story is adopted and planning is under way; a change to it now is a correction of the planning step waiting\./);
    assert.equal((await r.store.getProjectReadOnly(r.id)).targetDurationSeconds, 30);
  } finally { restore(); }
});

test("guards: a stale card press after the question moved is refused and queues nothing; a Shot named in a correction gets the resolver's sentence and no card", async (context) => {
  const restore = flagOn();
  try {
    const r = await planningRoute(context, { phase: "pitches" });
    const question = (await r.snapshot()).question;
    r.set({ studioKind: "request-correction" });
    const offered = (await r.say("The second pitch should feel colder, with the river under ice.")).json;
    assert.equal(offered.assistantMessage.conversation.semanticProposal?.kind, "request-correction", offered.assistantMessage.text);
    r.set({ studioKind: "choose-pitch" });
    const chosen = (await r.say("I like the second pitch.")).json;
    assert.equal(chosen.assistantMessage.conversation.semanticProposal?.kind, "choose-pitch", chosen.assistantMessage.text);
    /* The artist presses the question card's own “Choose B” first (exactly what that card sends). */
    const own = await r.call({ text: "Let's use B.", requestId: `r15-own-${Date.now()}`, replyToMessageId: question.binding.messageId,
      command: { kind: "choose-pitch", binding: question.binding, choice: "B", continueTextPlanning: true } });
    assert.equal(own.status, 200, JSON.stringify(own.json.error ?? null));
    for (const message of [offered.assistantMessage, chosen.assistantMessage]) {
      const before = await r.state();
      const stale = await r.press(message);
      assert.equal(stale.status, 409, message.conversation.semanticProposal.kind);
      assert.match(stale.json.error, /This changed since the card was shown, so nothing was done\./);
      assert.deepEqual(await r.state(), before, `nothing queued or written by the stale ${message.conversation.semanticProposal.kind} press`);
    }
    /* A Shot named in words with no correction verb: the resolver's sentence, no card, nothing queued. */
    const pitches = await planningRoute(context, { phase: "pitches" });
    pitches.set({ studioKind: "request-correction", args: { ...NO_ARGS, note: "face the lake" } });
    const shotBefore = await pitches.state();
    const shot = (await pitches.say("shot 3 should face the lake")).json;
    assert.equal(shot.assistantMessage.conversation.semanticProposal, undefined);
    assert.match(shot.assistantMessage.text, /names a Shot, but this film has no Shots yet\. Nothing was queued or changed\./);
    assert.deepEqual(await pitches.state(), shotBefore);
  } finally { restore(); }
});

test("guards: with the planning switch on, operational turns keep the server's reply and their Room Pass count; the switch off or a 35B that is unavailable falls through to the model", async (context) => {
  const restore = flagOn();
  try {
    const r = await planningRoute(context, { phase: "notes" });
    r.set({ studioKind: "accept-notes" });
    for (const text of ["Accept the Film Notes for me and tell me when it's done.", "Approve the board.", "Queue the next pass.", "Can you accept the notes?", "Approve the notes in full."]) {
      const passes = r.roomPasses(), readings = r.counts().readings;
      const { json } = await r.say(text);
      assert.equal(r.roomPasses(), passes, `no Room Pass row for “${text}”`);
      assert.equal(r.counts().readings, readings, `no reading for “${text}”`);
      assert.match(json.assistantMessage.text, /No model was asked\.$/);
      assert.equal(json.assistantMessage.conversation.reading?.modelInvoked, false);
    }
    /* The planning switch off: a residual turn is the model's, unread. */
    process.env.ZB_DIRECTOR_SEMANTIC_PLANNING = "off";
    const readings = r.counts().readings;
    const off = (await r.say("The notes look good but make her older.")).json;
    assert.equal(r.counts().readings, readings, "not read with the planning switch off");
    assert.equal(off.assistantMessage.conversation.semanticProposal, undefined);
    delete process.env.ZB_DIRECTOR_SEMANTIC_PLANNING;
    /* The 35B unavailable: no "can't read your message" reply; the conversation answers. */
    server.setDirectorSemanticForTests({ select: async () => ({ role: "chat", basis: "planner-not-up", reason: "" }), sleep: async () => undefined, waitMs: 10,
      availability: async () => ({ why: "the 35B planner model is not running", returning: false }), brain: async () => { throw new Error("not reached"); } });
    const down = (await r.say("The notes look good but make her older.")).json;
    assert.doesNotMatch(down.assistantMessage.text, /I can't read your message properly right now/);
    assert.doesNotMatch(down.assistantMessage.text, /This film has no Shots yet, so there is no Shot to work on/);
    assert.equal(down.assistantMessage.conversation.semanticProposal, undefined);
    /* A reading that chooses discuss or clarify falls through too, never the no-Shot clarify text. */
    for (const operation of ["clarify", "discuss"]) {
      r.set({ operation });
      const before = r.counts().readings;
      const passed = (await r.say("The notes look good but make her older.")).json;
      assert.equal(r.counts().readings, before + 1, `precondition: the turn was read (${operation})`);
      assert.doesNotMatch(passed.assistantMessage.text, /This film has no Shots yet, so there is no Shot to work on/);
      assert.equal(passed.assistantMessage.conversation.semanticProposal, undefined);
      assert.equal(passed.assistantMessage.conversation.semantic, undefined, `a ${operation} reading is not answered by the semantic branch: the conversation answers`);
      assert.ok(passed.assistantMessage.conversation.reading, "the conversation answer wrote this reply");
    }
  } finally { restore(); }
});

test("r15 integration: a correction card offered on the Notes draft is stale once the Notes are accepted (same artifact row), so its press runs nothing", async (context) => {
  const restore = flagOn();
  try {
    const r = await planningRoute(context, { phase: "notes" });
    const question = (await r.snapshot()).question;
    r.set({ studioKind: "request-correction" });
    const offered = (await r.say("The notes look good but make her older.")).json;
    assert.equal(offered.assistantMessage.conversation.semanticProposal?.kind, "request-correction", offered.assistantMessage.text);
    assert.deepEqual(offered.assistantMessage.conversation.semanticProposal.question, { messageId: question.binding.messageId, status: question.status });
    /* The artist presses the question card's own "Accept Film Notes" first. */
    const own = await r.call({ text: "Accept Film Notes", requestId: `r15-own-${Date.now()}`, replyToMessageId: question.binding.messageId,
      command: { kind: "accept-notes", binding: question.binding, continueTextPlanning: true } });
    assert.equal(own.status, 200, JSON.stringify(own.json.error ?? null));
    const before = await r.state();
    const stale = await r.press(offered.assistantMessage);
    assert.equal(stale.status, 409);
    assert.match(stale.json.error, /This changed since the card was shown, so nothing was done\./);
    assert.deepEqual(await r.state(), before, "no correction of the now-accepted Notes was queued");
  } finally { restore(); }
});

test("r15 journey: a planning Film that also carries an Editor sequence is still read for its waiting question (the Editor's own turns keep their path)", async (context) => {
  const restore = flagOn();
  try {
    const r = await planningRoute(context, { phase: "pitches" });
    const { executeEditSequenceCommand, getEditSequenceReading } = await import("@/lib/projects/edit-sequence-server");
    await executeEditSequenceCommand(r.id, { expected: (await getEditSequenceReading(r.id)).expected, requestId: `r15-empty-${Date.now()}`, action: "create", from: "empty" });
    assert.ok((await getEditSequenceReading(r.id)).sequence, "precondition: the Film has an Editor sequence");
    const question = (await r.snapshot()).question;
    r.set({ studioKind: "choose-pitch" });
    const reads = r.counts().readings;
    const { json } = await r.say("I like the second pitch.");
    assert.equal(r.counts().readings, reads + 1, "the reading ran");
    const card = json.assistantMessage.conversation.semanticProposal;
    assert.equal(card?.kind, "choose-pitch", json.assistantMessage.text);
    assert.deepEqual(card.command.binding, question.binding);
  } finally { restore(); }
});
