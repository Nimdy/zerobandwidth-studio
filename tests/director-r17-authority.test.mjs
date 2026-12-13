/**
 * r17 (owner directive, 2026-11-30): CONSISTENT AUTHORITY FOR TYPED WORDS, TARGETS FROM THE RECORDS, DIRECTOR-WRITTEN PANELS
 * AND A GENERAL ANSWER THAT NEVER STANDS IN FOR AN OPERATION. One regression per decision, on the real route with the 35B
 * reader stubbed (`semantic-planning-fixture.mjs`) and the pure owners driven directly. The model's own reading is measured
 * live, never here; these hold what the application does with the words and a reading:
 *  - a write a legacy parser reads from typed words ("B but brighter", "B", proofs, a new film) is offered as its card and
 *    runs only on the press; a typed correction carries the earlier requests still wanted, and says any that do not fit;
 *  - a request to use a place, while the question waiting chooses none, is answered from the place records;
 *  - a bare agreement means the newest card, an agreement naming another decision means what it names;
 *  - a story change while another question waits goes to the story's revision, or is said, ahead of the conversation;
 *  - a panel the artist asks the Director to write is resolved from the records (planned, on the Board, several, none).
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { planningRoute, flagOn, MODEL_ANSWER } from "./semantic-planning-fixture.mjs";
import { drawEveryPanelThroughStore } from "./board-drawn-fixture.mjs";

const intent = await import("@/lib/director/semantic-shot-intent");
const server = await import("@/lib/director/semantic-shot-server");
const studio = await import("@/lib/director/semantic-studio");
const { planningSha } = await import("@/lib/projects/planning/staleness");
const { directorCommandSha } = await import("@/lib/director/semantic-basis");
after(() => server.setDirectorSemanticForTests(null));
const NO_ARGS = intent.DIRECTOR_STUDIO_NO_ARGS;
const SHA = (c) => c.repeat(64);
const P = "11111111-1111-4111-8111-111111111111";
const part = (act, words, about) => ({ act, words, ...(about ? { about } : {}) });
const film = (fields = {}) => ({ id: P, name: "Home", kind: "visual", song: null, shots: [], brief: "", treatment: "", targetDurationSeconds: 120, castPolicy: "ensemble", updatedAt: "2026-11-30T00:00:00.000Z", fps: 24, ...fields });
const snap = (fields = {}, state = {}) => ({ messages: [], question: null, summary: "", ...fields,
  state: { planningStages: [], artifacts: [], proofs: [], proofAuthorizations: [], preference: null, error: null, ...state } });
const ctx = (fields = {}) => ({ project: film(), snapshot: snap(), history: [], selectedShot: null, text: "", ...fields });

/* ── 1. typed words have the reading's authority: a write is a card ──────────────────────────────────────────────── */

test("owner decision: “B but brighter” typed to the pitches question is offered as the correction card; nothing is queued until the press", async (context) => {
  const restore = flagOn();
  try {
    const r = await planningRoute(context, { phase: "pitches" });
    r.set({ operation: "discuss" });
    const readings = r.counts().readings, before = await r.state();
    const out = await r.say("B but brighter");
    assert.equal(out.status, 200, JSON.stringify(out.json.error ?? null));
    const card = out.json.assistantMessage.conversation.semanticProposal;
    assert.equal(card?.kind, "request-correction", out.json.assistantMessage.text);
    assert.equal(card.command.note, "B but brighter", "the artist's words, exactly");
    assert.equal(r.counts().readings, readings, "no earlier turn since the question: no model is asked");
    assert.deepEqual(await r.state(), before, "the typed words queued and wrote nothing");
    assert.match(out.json.assistantMessage.text, /Nothing happens until you press “Ask the Planner for this correction”/);
    const pressed = await r.press(out.json.assistantMessage);
    assert.equal(pressed.status, 200, JSON.stringify(pressed.json.error ?? null));
    const jobs = (await r.state()).jobs.filter(row => !before.jobs.some(old => old[0] === row[0]));
    assert.equal(jobs.length, 1, "the press queued exactly one correction");
    assert.equal(jobs[0][2], "B but brighter");
  } finally { restore(); }
});

test("owner decision: a typed choice and a typed proof budget are cards too; the choice is not recorded and no proof is authorized", async (context) => {
  const restore = flagOn();
  try {
    const r = await planningRoute(context, { phase: "pitches" });
    r.set({ operation: "discuss" });
    const before = await r.state(), proofs = (await r.snapshot()).state.proofAuthorizations.length;
    const chose = await r.say("B");
    assert.equal(chose.json.assistantMessage.conversation.semanticProposal?.kind, "choose-pitch", chose.json.assistantMessage.text);
    assert.equal(chose.json.assistantMessage.conversation.semanticProposal.command.choice, "B");
    const drawn = await r.say("Authorize A proofs, with at most 3 new images.");
    assert.equal(drawn.json.assistantMessage.conversation.semanticProposal?.kind, "authorize-proofs", drawn.json.assistantMessage.text);
    assert.deepEqual(drawn.json.assistantMessage.conversation.semanticProposal.command.letters, ["A"]);
    assert.deepEqual(await r.state(), before, "nothing chosen or queued");
    assert.equal((await r.snapshot()).state.proofAuthorizations.length, proofs, "no GPU budget authorized from typed words");
  } finally { restore(); }
});

test("owner decision: a typed correction carries the earlier requests still wanted, read from the artist's own turns (the reading quotes, the records decide)", async (context) => {
  const restore = flagOn();
  try {
    const r = await planningRoute(context, { phase: "pitches" });
    r.set({ operation: "discuss", intent: [part("keeps", "also keep the mist", "waiting-question")] });
    await r.say("also keep the mist");
    r.set({ operation: "discuss", stillWanted: ["also keep the mist", "make it black and white"], intent: [part("corrects", "brighter", "waiting-question")] });
    const readings = r.counts().readings;
    const out = await r.say("B but brighter");
    assert.equal(r.counts().readings, readings + 1, "an earlier turn exists, so the reading is asked what still applies");
    const card = out.json.assistantMessage.conversation.semanticProposal;
    assert.equal(card?.kind, "request-correction", out.json.assistantMessage.text);
    assert.equal(card.command.note, "also keep the mist\nB but brighter", "the earlier message whole, then this one; nothing the artist never sent");
    assert.equal(card.roomPassId === null || typeof card.roomPassId === "string", true);
  } finally { restore(); }
});

test("owner decision: with the reading unavailable, a typed correction still gets its card and says it carries only this message", async (context) => {
  const restore = flagOn();
  try {
    const r = await planningRoute(context, { phase: "pitches" });
    r.set({ operation: "discuss" });
    await r.say("also keep the mist");
    server.setDirectorSemanticForTests({ select: async () => ({ role: "planner", basis: "planner-idle", reason: "" }), sleep: async () => undefined, waitMs: 10,
      brain: async () => { throw new Error("the planner is busy"); } });
    const out = await r.say("B but brighter");
    assert.equal(out.json.assistantMessage.conversation.semanticProposal?.kind, "request-correction", out.json.assistantMessage.text);
    assert.equal(out.json.assistantMessage.conversation.semanticProposal.command.note, "B but brighter");
    assert.match(out.json.assistantMessage.text, /I couldn't read the earlier conversation just now, so this card carries only this message's words/);
  } finally { restore(); }
});

test("owner decision: a typed new film is a card; no project is created until the press", async (context) => {
  const restore = flagOn();
  try {
    const r = await planningRoute(context, { phase: "pitches" });
    const store = await import("@/lib/projects/store");
    const name = `Typed ${randomUUID().slice(0, 8)}`;
    const count = (await store.listProjects()).length;
    const out = await r.say(`Create a new film project named "${name}" lasting 20 seconds.`, { replyToMessageId: undefined });
    assert.equal(out.json.assistantMessage.conversation.semanticProposal?.kind, "create-film", out.json.assistantMessage.text);
    assert.equal((await store.listProjects()).length, count, "no project from typed words");
    const pressed = await r.press(out.json.assistantMessage);
    assert.equal(pressed.status, 200, JSON.stringify(pressed.json.error ?? null));
    const created = (await store.listProjects()).find(row => row.name === name);
    assert.ok(created, "the press created it");
    await store.deleteProject?.(created.id);
  } finally { restore(); }
});

test("owner decision: earlier requests that do not fit in one correction are named, never dropped silently", () => {
  const long = (letter) => `${letter} ${"word ".repeat(180)}`.trim();
  const history = [
    { id: "q1", role: "assistant", ts: "2026-11-30T00:00:00.000Z", text: "Question.", conversation: { kind: "reply", source: "system" } },
    { id: "u1", role: "user", ts: "2026-11-30T00:00:01.000Z", text: long("first"), conversation: { kind: "reply", source: "typed" } },
    { id: "u2", role: "user", ts: "2026-11-30T00:00:02.000Z", text: long("second"), conversation: { kind: "reply", source: "typed" } },
    { id: "u3", role: "user", ts: "2026-11-30T00:00:03.000Z", text: long("third"), conversation: { kind: "reply", source: "typed" } },
  ];
  const read = studio.directorStillWantedReading({ snapshot: { question: { binding: { messageId: "q1" } } }, history, text: "and slower too" },
    ["first word word word", "second word word word", "third word word word"]);
  assert.equal(read.kept.length + read.dropped.length, 3);
  assert.ok(read.dropped.length >= 1, "the note limit leaves some out");
  assert.ok(read.dropped[0].startsWith("first"), "the oldest are left out");
  assert.ok(read.kept.at(-1).startsWith("third"), "the newest are kept");
  const lead = studio.directorStillWantedDroppedLead(read.dropped);
  assert.match(lead, /did not fit in this correction \(the Planner takes at most 2,000 characters at once\)/);
  assert.match(lead, /Send (?:it|them) again after this correction/);
  assert.equal(studio.directorStillWantedDroppedLead([]), null);
});

/* ── 2. targets: a place, and the referent of an agreement ─────────────────────────────────────────────────────────── */

test("item 2: a correction's target must have its head word in the question's records (“the farmhouse kitchen” is not a pitch's)", () => {
  const content = { pitches: [{ title: "Lantern Road", places: [{ id: "farmhouse-exterior", name: "Farmhouse Exterior" }] }] };
  const question = { binding: { artifactId: "a1", stage: "film-look" }, options: [{ value: "A", label: "Lantern Road" }] };
  const c = { snapshot: snap({ question }, { artifacts: [{ id: "a1", content }] }) };
  assert.equal(studio.directorCorrectionTargetInQuestion(c, "the farmhouse kitchen"), false, "one shared modifier is not the target");
  assert.equal(studio.directorCorrectionTargetInQuestion(c, "the farmhouse exterior"), true);
  assert.equal(studio.directorCorrectionTargetInQuestion(c, "the ending"), false);
  assert.equal(studio.directorCorrectionTargetInQuestion(c, ""), true, "words pointing at nothing in particular correct the question as a whole");
  /* Live gate on b1ed91e (n1): a whole sentence naming the question's own subject is its correction. */
  assert.equal(studio.directorCorrectionTargetInQuestion(c, "The pitches should feel colder, more like winter."), true);
  assert.equal(studio.directorCorrectionTargetInQuestion(c, "the look"), true);
});

test("item 2: a request to use a place is answered from the place records, with where places are chosen and the one useful question", () => {
  const content = { pitches: [{ places: [{ id: "farmhouse-exterior", kind: "built", name: "Farmhouse Exterior" }, { id: "jetty", name: "The Jetty" }] }] };
  const question = { binding: { artifactId: "a1", stage: "film-look", artifactVersion: 1 }, options: [], allowedCommands: ["choose-pitch", "request-correction"] };
  const c = { snapshot: snap({ question }, { artifacts: [{ id: "a1", status: "draft", content }] }) };
  const said = studio.directorPlaceRequestAnswer(c, "Use the farmhouse kitchen", ["Old Mill", "Farmhouse Kitchen Set"]);
  assert.match(said, /No place in this film's plan is “the farmhouse kitchen”: the nearest is “Farmhouse Exterior”, which shares “farmhouse”/);
  assert.match(said, /The library has “Farmhouse Kitchen Set”\./);
  assert.match(said, /A place is chosen for the film at the places step of planning, after a look is chosen/);
  assert.match(said, /which does not choose places\. If you want .* to change so that a scene happens in “the farmhouse kitchen”, tell me what should happen there/);
  assert.match(said, /Nothing was changed\.$/);
  assert.match(studio.directorPlaceRequestAnswer(c, "the jetty", []), /“the jetty” is “The Jetty”, one of the places this film's plan already has\./);
});

test("item 2 (route): “Use the farmhouse kitchen.” read as a place request gets the place answer and no card; nothing is written", async (context) => {
  const restore = flagOn();
  try {
    const r = await planningRoute(context, { phase: "pitches" });
    r.set({ studioKind: "request-correction", targetWords: "the farmhouse kitchen", intent: [part("corrects", "Use the farmhouse kitchen", "place")] });
    const before = await r.state();
    const out = await r.say("Use the farmhouse kitchen.");
    assert.equal(out.json.assistantMessage.conversation.semanticProposal, undefined, out.json.assistantMessage.text);
    assert.match(out.json.assistantMessage.text, /A place is chosen for the film at the places step of planning/);
    assert.deepEqual(await r.state(), before);
  } finally { restore(); }
});

test("item 2: a bare agreement means the newest card; an agreement naming another of the question's decisions means what it names", async (context) => {
  const restore = flagOn();
  try {
    const r = await planningRoute(context, { phase: "pitches" });
    r.set({ studioKind: "request-correction", intent: [part("corrects", "make the palette cooler", "waiting-question")] });
    const first = await r.say("make the palette cooler");
    assert.equal(first.json.assistantMessage.conversation.semanticProposal?.kind, "request-correction", first.json.assistantMessage.text);
    r.set({ operation: "confirm", intent: [part("agrees", "ok do it")] });
    const bare = await r.say("ok do it");
    assert.equal(bare.json.assistantMessage.conversation.semanticProposal?.kind, "request-correction", "a bare go-ahead shows the waiting card again");
    r.set({ operation: "confirm", studioKind: "choose-pitch", args: { ...NO_ARGS, note: "A" }, intent: [part("agrees", "yes, go with A")] });
    const named = await r.say("yes, go with A");
    const card = named.json.assistantMessage.conversation.semanticProposal;
    assert.equal(card?.kind, "choose-pitch", `an agreement naming pitch A is not redirected to the correction card: ${named.json.assistantMessage.text}`);
    assert.equal(card.command.choice, "A");
  } finally { restore(); }
});

/* ── 3. Director-written panels ────────────────────────────────────────────────────────────────────────────────── */

function shotListQuestion(allowedCommands = ["request-correction"]) {
  const titles = ["Gate Exit", "Gate Exit", "Jetty Arrival", "Jetty Arrival", "Still Reflection"];
  const content = { plan: { shots: titles.map((title, at) => ({ title, visual: { words: `She is at the ${title.toLowerCase()} ${at + 1}.` } })) }, preview: { shots: titles.map(() => ({ stillInstruction: "photographic." })) } };
  const artifact = { id: "a1", projectId: P, kind: "film.shots", key: "scene-1", version: 2, status: "draft", stale: false, content, contentSha: planningSha(content), findings: [] };
  const binding = { messageId: "q1", projectId: P, stage: "film-shots", key: "scene-1", artifactId: "a1", artifactVersion: 2, contentSha: planningSha(content), inputsSha: SHA("c") };
  return snap({ question: { binding, options: [], status: "draft", title: "Film shots · version 2 · your review", allowedCommands } }, { artifacts: [artifact] });
}

test("item 3: a planned panel the artist asks the Director to write is resolved from the waiting shot list; several that fit are asked about", () => {
  const ambiguous = studio.directorStudioBuild("edit-board-panel-words", NO_ARGS, ctx({ snapshot: shotListQuestion(), text: "draft the opening for the jetty panel, i want it to feel lonely and wide" }));
  assert.match(ambiguous.clarify ?? "", /fits more than one planned shot in .*: planned shot 3 \(“Jetty Arrival”\) or planned shot 4 \(“Jetty Arrival”\)\. Which one do you mean\? Nothing was prepared\./, JSON.stringify(ambiguous));
  const closed = studio.directorStudioBuild("edit-board-panel-words", NO_ARGS, ctx({ snapshot: shotListQuestion([]), text: "draft the opening for panel 3, lonely and wide" }));
  assert.match(closed.clarify ?? "", /plans shot 3 \(“Jetty Arrival”\), but that question takes no correction right now/, JSON.stringify(closed));
  const nothing = studio.directorStudioBuild("edit-board-panel-words", NO_ARGS, ctx({ snapshot: shotListQuestion(), text: "draft the opening for panel 9" }));
  assert.match(nothing.clarify ?? "", /has no planned shot 9; it has 5/);
  /* A panel the records do not hold is said not to fit; it is never forced into the shot list's correction. */
  const barn = studio.directorStudioBuild("edit-board-panel-words", NO_ARGS, ctx({ snapshot: shotListQuestion(), text: "draft the opening for the barn panel" }));
  assert.match(barn.clarify ?? "", /^No panel in this film's records fits your words\. Nothing is on the Board yet; .* plans 5 panels: name one by its number or what happens in it\. Nothing was prepared\.$/, JSON.stringify(barn));
  assert.ok(!("command" in barn));
});

test("item 3: a panel on the Board with no Shot built says no owner writes its words, and nothing is prepared; with its Shot built the Director proposes that Shot's opening", () => {
  const board = { panels: [{ id: "p1", order: 0, beat: "Jetty at dawn", sketchPrompt: "She waits on the jetty." }] };
  const unbuilt = studio.directorStudioBuild("edit-board-panel-words", NO_ARGS, ctx({ project: film({ storyboardBoard: board }), text: "write the jetty panel's opening for me, lonely" }));
  assert.match(unbuilt.clarify ?? "", /Panel 1 \(“Jetty at dawn”\) is on the Board, but its Shot is not built yet/);
  assert.ok(!("command" in unbuilt));
  const shot = { id: "s1", index: 4, label: "Jetty at dawn", prompt: "She waits on the jetty.", motionPrompt: "", storyboardPanelId: "p1" };
  const built = studio.directorStudioBuild("edit-board-panel-words", NO_ARGS, ctx({ project: film({ storyboardBoard: board, shots: [shot] }), text: "write the jetty panel's opening for me, lonely",
    guidance: { changes: ["lonely"], keep: [] } }));
  assert.equal(built.command?.kind, "preview-still-direction", JSON.stringify(built));
  assert.match(built.lead ?? "", /Panel 1 \(“Jetty at dawn”\) is Shot 4 \(“Jetty at dawn”\), so its opening is that Shot's opening still/);
});

/* ── 4. a story change while another question waits ─────────────────────────────────────────────────────────────── */

test("item 4: a story change is the story's revision, offered on the adopted story with what adopting it later would do", () => {
  const STORY = { title: "Coming Home", outline: "Mara walks home.", characters: [{ name: "Mara", role: "a woman", design: "" }], locations: [{ name: "Farmhouse", description: "Home." }] };
  const story = { sourceSha: SHA("5"), proposal: { binding: { projectId: P, messageId: "m1", revision: 1, contentSha: SHA("6"), sourceSha: SHA("5") }, content: STORY }, adoption: { proposalMessageId: "m1" }, adoptedProposal: null, stale: false };
  const c = ctx({ project: film({ directorStoryAdoption: { proposalMessageId: "m1" } }), snapshot: snap({}, { story }), text: "Make the ending warmer." });
  const built = studio.directorStudioBuild("revise-story", NO_ARGS, c);
  assert.deepEqual([built.command?.kind, built.command?.binding.messageId, built.command?.note], ["revise-story", "m1", "Make the ending warmer."], JSON.stringify(built));
  const card = studio.directorStudioCard(built.command, c);
  assert.equal(card.title, "Revise the adopted story (version 1)");
  assert.ok(card.lines.some(line => /stays the adopted story, and the planning built on it stays as it is/.test(line)));
  assert.ok(card.lines.some(line => /Adopting the new draft is a separate decision: it starts Film Notes again from the new story\./.test(line)));
  assert.equal(studio.directorStudioRebuild(built.command, { ...c, text: "" }).commandSha, directorCommandSha(built.command), "the press rebuilds the same command");
  /* The decision: a change whose every part is the story's, filed as conversation or as the question's correction, is the revision. */
  const decide = (fields) => intent.directorSemanticDecision({ agreesToPending: false, operation: "discuss", studioKind: null, args: { ...NO_ARGS }, shot: null, shotEvidence: "none", targetWords: "",
    candidates: [], changes: [], keep: [], camera: "unspecified", pace: "unspecified", mode: "do-now", presupposes: "nothing", declined: [], reason: "", ...fields }, { shots: [] }, { approvalRecorded: () => false, proposalRecorded: () => false });
  assert.equal(decide({ intent: [part("corrects", "Make the ending warmer", "story")] }).studioKind, "revise-story");
  assert.equal(decide({ operation: "studio", studioKind: "request-correction", intent: [part("corrects", "Make the ending warmer", "story")] }).studioKind, "revise-story");
  assert.equal(decide({ intent: [part("corrects", "Make the ending warmer", "story"), part("corrects", "and B brighter", "waiting-question")] }).kind, "pass", "a mixed change is not routed whole to the story");
  assert.equal(decide({ intent: [part("corrects", "Make the ending warmer", "story"), part("defers", "later")] }).kind, "pass", "a deferred change offers nothing");
});

test("item 4 (route): a change the reading heard and nothing here takes is said by the server first; the model answers only the creative part and is told so", async (context) => {
  const restore = flagOn();
  try {
    const r = await planningRoute(context, { phase: "pitches" });
    r.set({ operation: "discuss", intent: [part("corrects", "Make the ending warmer", "story")] });
    const before = await r.state();
    const out = await r.say("Make the ending warmer.");
    const message = out.json.assistantMessage;
    assert.equal(message.conversation.semanticProposal, undefined, message.text);
    assert.match(message.text, /^I haven't prepared anything for this: the change you asked for \(“Make the ending warmer”\) is to the story, and no story draft can be revised here right now\. Nothing was changed\.\n\n/);
    assert.ok(message.text.endsWith(MODEL_ANSWER), "the conversation still answers the creative part");
    assert.equal(message.conversation.operationalLead?.writer, "server");
    const system = r.completions.at(-1).messages.filter(row => row.role === "system").map(row => row.content).join("\n");
    assert.match(system, /THE STUDIO HAS ALREADY TOLD THE ARTIST/);
    assert.match(system, /never give steps, commands, buttons or phrases for them to type/);
    assert.deepEqual(await r.state(), before);
  } finally { restore(); }
});

/* ── review r17 ───────────────────────────────────────────────────────────────────────────────────────────────── */

test("review r17, finding 2: a hedged change to the question itself is said as held, never as being about something else; an unexplained hold gets no lead", () => {
  const question = { binding: { artifactId: "a1", stage: "film-look", artifactVersion: 1 }, options: [], allowedCommands: ["request-correction"] };
  const c = { snapshot: snap({ question }) };
  const text = "Maybe B could be brighter, not sure yet";
  const hedged = studio.directorPlanningHeldLead(c, [part("corrects", "B could be brighter", "waiting-question"), part("conditions", "not sure yet")], text, "elsewhere");
  assert.match(hedged, /^I haven't prepared the change you asked for \(“B could be brighter”\) yet, because you made it conditional or put it off/);
  assert.doesNotMatch(hedged, /something other than the question/);
  assert.equal(studio.directorPlanningHeldLead(c, [part("corrects", "B could be brighter", "waiting-question")], "B could be brighter", "elsewhere"), null);
  assert.match(studio.directorPlanningHeldLead(c, [part("corrects", "the ending", "story")], "make the ending warmer", "not-held", "the ending"), /^I couldn't find “the ending” in .* so I haven't treated this as a correction of it\. Nothing was changed\./);
});

test("review r17, finding 6: the head of “X of Y” is X", () => {
  const content = { pitches: [{ palette: [{ name: "colour of dawn" }] }] };
  const question = { binding: { artifactId: "a1", stage: "film-look" }, options: [] };
  const c = { snapshot: snap({ question }, { artifacts: [{ id: "a1", content }] }) };
  assert.equal(studio.directorCorrectionTargetInQuestion(c, "the colour of the sky"), true, "colour is held; sky is not the head");
  assert.equal(studio.directorCorrectionTargetInQuestion(c, "the sky"), false);
});

test("review r17, finding 3: a typed command the card would change is not offered as a different card", async (context) => {
  const restore = flagOn();
  try {
    const r = await planningRoute(context, { phase: "pitches" });
    r.set({ operation: "discuss" });
    const before = await r.state();
    const out = await r.say("Authorize A proofs, with at most 40 new images.");
    const card = out.json.assistantMessage.conversation.semanticProposal;
    assert.ok(!card || card.command.maxNewRuns === 40, `never a card for a different budget than typed: ${JSON.stringify(card?.command ?? null)} ${out.json.assistantMessage?.text ?? JSON.stringify(out.json.error)}`);
    assert.deepEqual(await r.state(), before);
  } finally { restore(); }
});

test("review r17, finding 4: a go-ahead whose words name no decision means the card waiting, whatever kind the reading labelled", async (context) => {
  const restore = flagOn();
  try {
    const r = await planningRoute(context, { phase: "pitches" });
    r.set({ studioKind: "request-correction", intent: [part("corrects", "make the palette cooler", "waiting-question")] });
    await r.say("make the palette cooler");
    r.set({ operation: "confirm", studioKind: "choose-pitch", intent: [part("agrees", "sounds good")] });
    const out = await r.say("sounds good");
    assert.equal(out.json.assistantMessage.conversation.semanticProposal?.kind, "request-correction", `the waiting card again: ${out.json.assistantMessage.text}`);
  } finally { restore(); }
});

test("review r17, finding 5: a typed correction shaped like an undo still gets its card", async (context) => {
  const restore = flagOn();
  try {
    const r = await planningRoute(context, { phase: "pitches" });
    r.set({ operation: "discuss" });
    const before = await r.state();
    const out = await r.say("B but undo the last change to the colours");
    assert.equal(out.json.assistantMessage.conversation.semanticProposal?.kind, "request-correction", out.json.assistantMessage.text);
    assert.deepEqual(await r.state(), before);
  } finally { restore(); }
});

test("SET17 (final runs): an earlier correction card a new one would silently replace is named; unrelated earlier turns are not", async (context) => {
  const restore = flagOn();
  try {
    const r = await planningRoute(context, { phase: "pitches" });
    r.set({ operation: "discuss", intent: [part("asks", "Approve this edit.", "cut")] });
    await r.say("Approve this edit.");
    r.set({ studioKind: "request-correction", intent: [part("corrects", "make the palette cooler", "waiting-question")] });
    const first = await r.say("make the palette cooler");
    assert.equal(first.json.assistantMessage.conversation.semanticProposal?.kind, "request-correction");
    r.set({ operation: "discuss", stillWanted: [], intent: [part("corrects", "brighter", "waiting-question")] });
    const out = await r.say("B but brighter");
    assert.equal(out.json.assistantMessage.conversation.semanticProposal?.command.note, "B but brighter");
    assert.match(out.json.assistantMessage.text, /This card replaces the correction offered earlier, and does not carry “make the palette cooler”\. If that still applies, say so and I'll add it\./);
    assert.doesNotMatch(out.json.assistantMessage.text, /Approve this edit/, "an unrelated earlier turn is never listed");
    r.set({ operation: "discuss", stillWanted: ["make the palette cooler", "B but brighter"], intent: [part("corrects", "and the mist thicker", "waiting-question")] });
    const carried = await r.say("B but the mist thicker");
    assert.doesNotMatch(carried.json.assistantMessage.text, /This card replaces/, "nothing is named when the earlier correction is carried");
  } finally { restore(); }
});

test("SET17 u09 (first run): a whole title several planned shots share is asked about, naming them", () => {
  const c = ctx({ snapshot: shotListQuestion(), text: "write the opening for the jetty arrival panel for me, golden and quiet" });
  const built = studio.directorStudioBuild("edit-board-panel-words", NO_ARGS, c);
  assert.match(built.clarify ?? "", /^“Jetty Arrival” fits more than one planned shot in .*: planned shot 3 \(“Jetty Arrival”\) or planned shot 4 \(“Jetty Arrival”\)\. Which one do you mean\?/, JSON.stringify(built));
});

test("SET17 u14 (first run): on a Film with no Shots, a change labelled as about the cut is a change to the plan waiting (no clips exist to edit)", async (context) => {
  const restore = flagOn();
  try {
    const r = await planningRoute(context, { phase: "pitches" });
    r.set({ studioKind: "request-correction", intent: [part("corrects", "make the palette cooler", "cut")] });
    const out = await r.say("make the palette cooler");
    assert.equal(out.json.assistantMessage.conversation.semanticProposal?.kind, "request-correction", out.json.assistantMessage.text);
  } finally { restore(); }
});

/* ── owner decision 2026-12-01: the typed Board decisions and the typed motion save follow the explicit confirmation ── */

test("owner decision 2026-12-01: a typed Board approval with the Board on screen is offered as its card; no Shot is built until the press", async (context) => {
  const restore = flagOn();
  try {
    const r = await planningRoute(context, { phase: "notes" });
    r.set({ operation: "discuss" });
    await r.store.createStoryboardBoard(r.id, "Four connected panels");
    for (let index = 0; index < 4; index += 1) await r.store.addStoryboardPanel(r.id, { beat: `Panel ${index + 1}`, sketchPrompt: "An empty stone room with a dark glass bulb.", sceneNumber: index < 2 ? 1 : 2, holdSeconds: 9 });
    // Drawn first, because a board is approved only once every panel is sketched.
    await drawEveryPanelThroughStore(r.store, r.id);
    const shown = await r.say("Show the current storyboard.", { replyToMessageId: undefined });
    const review = shown.json.assistantMessage?.conversation?.boardProductionReview;
    assert.ok(review, shown.json.assistantMessage?.text ?? JSON.stringify(shown.json.error ?? null));
    const binding = { messageId: review.messageId, contentSha256: review.contentSha256, findingsSha256: review.findingsSha256 };
    const out = await r.say("Approve this exact board and build its four Shots.", { replyToMessageId: undefined, boardProduction: binding });
    assert.equal(out.status, 200, JSON.stringify(out.json.error ?? null));
    assert.equal(out.json.assistantMessage.conversation.semanticProposal?.kind, "approve-build-board-production", out.json.assistantMessage.text);
    assert.equal(out.json.assistantMessage.conversation.semanticProposal.origin, "typed");
    assert.equal((await r.store.getProjectReadOnly(r.id)).shots.length, 0, "typed words, even bound to the Board on screen, built nothing");
    const pressed = await r.press(out.json.assistantMessage, { boardProduction: binding });
    assert.equal(pressed.status, 200, JSON.stringify(pressed.json.error ?? null));
    assert.equal((await r.store.getProjectReadOnly(r.id)).shots.length, 4, "the press built the four Shots");
  } finally { restore(); }
});

test("owner decision 2026-12-01: a typed motion save with its revised instruction on screen saves nothing and points at that card's Save", async (context) => {
  const restore = flagOn();
  try {
    const r = await planningRoute(context, { phase: "notes" });
    r.set({ operation: "discuss" });
    const { appendDirectorMessage } = await import("@/lib/projects/director");
    const shotId = randomUUID(), candidate = { id: randomUUID(), candidateSha256: SHA("c"), shotId };
    const message = await appendDirectorMessage(r.id, { role: "assistant", shotId, shotLabel: "Shot 1", text: "Review this exact motion proposal before saving.", conversation: { kind: "reply", source: "planner", motionCandidate: candidate } });
    const before = await r.store.getProjectReadOnly(r.id);
    const out = await r.say("Yes, save this exact motion proposal.", { replyToMessageId: undefined, shotId, motionCandidate: { messageId: message.id, candidateId: candidate.id, candidateSha256: candidate.candidateSha256, shotId } });
    assert.equal(out.status, 200, JSON.stringify(out.json.error ?? null));
    assert.match(out.json.assistantMessage.text, /Typed words do not save a motion instruction\. Press “Save” on the revised motion instruction's own card/);
    assert.equal(out.json.assistantMessage.conversation.semanticProposal, undefined, "no card: the candidate's own Save is the confirmation");
    assert.deepEqual((await r.store.getProjectReadOnly(r.id)).shots, before.shots, "nothing was saved");
  } finally { restore(); }
});
