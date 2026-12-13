/**
 * THE FILM'S DIRECTOR PANEL SAYS ONE THING AT A TIME (owner, 2026-12-04: "we are missing the feedback ... so the user isnt left
 * guessing ... am I suppose to click it or not"). One strip above the message box is always working, waiting on the artist with
 * one button, or ready; it never offers another next step than the page's card; and the conversation says each event once, in
 * plain sentences, with its record kept.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject } from "./helpers.mjs";
import { directorNow, directorPassUnderWay } from "@/lib/director/director-now";
import { directorConversationRows } from "@/lib/director/conversation-plain";
import { filmCardStep } from "@/lib/director/film-next-step";
import { directorProgram } from "@/lib/director/program";

const flat = (node) => renderedText(node).replace(/\s+/g, " ").trim();
const AT = "2026-12-04T13:43:28.000Z";
const job = (fields = {}) => ({ id: "job-1", stage: "film-look", key: "", status: "running", attempts: 1, createdAt: AT, updatedAt: AT, artifactId: null, error: null, note: null, linkedExisting: false, ...fields });
const key = (fields = {}) => ({ key: "", status: "ready", acceptedId: null, acceptedVersion: null, acceptedOrigin: null, draftIds: [], locked: false, stale: false, staleReasons: [], staleSummary: [],
  findingCounts: { accepted: 0, drafts: 0 }, missingInputs: null, missingSummary: null, inputsError: null, orphaned: false, chosen: null, jobs: [], ...fields });
const row = (stage, keys) => ({ stage, applicable: true, kind: stage.replace(/-/g, ".").replace("film.design.", "film.design."), passVersion: "1", schemaVersion: 1, order: null, keyed: false, choosable: stage === "film-look", keysError: null, keys });
const accepted = (id) => key({ status: "accepted", acceptedId: id, acceptedVersion: 1 });
const later = ["film-design-presence", "film-design-place", "film-design-props", "film-scenes", "film-shots"].map((stage) => row(stage, [key({ status: "waiting-upstream" })]));
const film = () => ({ ...mkProject([]), id: "film-p", kind: "visual", song: null, name: "Fjords", treatment: "She walks the fjords.", brief: "", targetDurationSeconds: 60,
  directorStoryAdoption: { version: 1, proposalMessageId: "m1", contentSha: "a".repeat(64), sourceSha: "a".repeat(64), userMessageId: "u1", requestId: "r1", adoptedAt: AT, planningJobId: "j" } });
const pictures = (fields = {}) => ({ authorizationId: "grant-1", maxNewRuns: 12, usedRuns: 0, status: "waiting-planner", letters: ["A", "B", "C"], framesPerLook: 4, plannedImages: 12, completedImages: 0, plannerJobId: "job-1", ...fields });
const IDLE = { reply: null, failure: null, story: null, step: null, shot: null, question: null, job: null, progress: null, pictures: null, drawing: null, invite: "Ask me anything." };
const step = (fields) => ({ phase: "review", stage: "film-notes", tab: "brief", step: { number: 1, of: 7, name: "Story" }, title: "Here it is", body: "", lines: [], primary: null, canChange: false, since: null, ...fields });

test("the strip is in exactly one state, and only a state that needs the artist has a button", () => {
  const writing = directorNow({ ...IDLE, job: job(), progress: "2 of 3 written", pictures: pictures(), step: step({ phase: "working", stage: "film-look", title: "Writing three looks for your film…", since: AT }) });
  assert.deepEqual([writing.state, writing.title, writing.progress, writing.since], ["working", "Writing three looks for your film", "2 of 3 written", AT]);
  assert.match(writing.note, /Nothing for you to do right now\.$/);
  assert.equal(writing.primary, null);
  assert.deepEqual(writing.stop, { label: "Stop writing", what: "writing" });

  /* The looks are written and their pictures are still drawn: the totals are the records' own, never a fixed number. */
  const drawing = directorNow({ ...IDLE, pictures: pictures({ status: "running", completedImages: 5 }), step: step({ phase: "choose", stage: "film-look", title: "Pick a look for your film" }) });
  assert.deepEqual([drawing.state, drawing.title, drawing.progress, drawing.primary], ["working", "Drawing the pictures", "5 of 12 done", null]);
  assert.deepEqual(drawing.stop.what, { kind: "cancel-proofs", authorizationId: "grant-1" });

  const choose = directorNow({ ...IDLE, pictures: null, step: step({ phase: "choose", stage: "film-look", title: "Pick a look for your film" }) });
  assert.deepEqual([choose.state, choose.title, choose.primary], ["needs-you", "Pick a look for your film", { label: "Choose a look", action: { kind: "show", what: "looks" } }]);

  const failed = directorNow({ ...IDLE, job: job(), failure: { title: "That didn't go through.", detail: "Your message is kept.", action: "retry" } });
  assert.deepEqual([failed.state, failed.problem, failed.primary.label, failed.meanwhile], ["needs-you", true, "Try again", null]);
  assert.deepEqual([directorNow(IDLE).state, directorNow(IDLE).title, directorNow(IDLE).primary], ["ready", "Ask me anything.", null]);
  const reply = directorNow({ ...IDLE, reply: { title: "Reading your message", since: 1 }, step: step({ primary: { label: "Looks right", action: { kind: "director-accept" } } }) });
  assert.deepEqual([reply.state, reply.primary], ["working", null], "a message on its way asks for nothing");
});

test("whatever the page's card asks, the strip names the same step and never a different press", () => {
  const stages = (look, style = key({ status: "waiting-upstream" })) => [row("film-notes", [accepted("notes")]), row("film-look", [look]), row("film-design-style", [style]), ...later];
  const cases = {
    "looks being written": stages(key({ status: "running", jobs: [job()] })),
    "looks to choose from": stages(key({ status: "draft", draftIds: ["look-1"] })),
    "looks that did not finish": stages(key({ status: "failed", jobs: [job({ status: "failed", error: "It stopped." })] })),
    "a chosen look to carry on from": stages(accepted("look-1"), key({ status: "draft", draftIds: ["style-1"] })),
    "an out of date look": stages(key({ status: "stale", acceptedId: "look-1", acceptedVersion: 1, stale: true })),
    "the first reading of the story": [row("film-notes", [key()]), row("film-look", [key({ status: "waiting-upstream" })]), row("film-design-style", [key({ status: "waiting-upstream" })]), ...later],
  };
  for (const [name, table] of Object.entries(cases)) for (const tab of ["brief", "look", "references"]) {
    const project = film(), card = filmCardStep({ project, snapshot: { messages: [], question: null, summary: "", state: { planningStages: table, artifacts: [], proofs: [], proofAuthorizations: [], preference: null, error: null } },
      stages: table, program: directorProgram(project, [], { planningStages: table }), tab });
    const now = directorNow({ ...IDLE, step: card, job: directorPassUnderWay(table) });
    assert.equal(now.state === "working", card.phase === "working", `${name} on ${tab}: they agree on whether the Director works`);
    assert.equal(now.title, card.title.replace(/…$/, ""), `${name} on ${tab}: the same step`);
    if (now.primary?.action.kind === "film") assert.deepEqual(now.primary.action.action, card.primary.action, `${name} on ${tab}: the card's own press`);
    if (!card.primary) assert.ok(!now.primary || now.primary.action.kind === "show", `${name} on ${tab}: with nothing to press on the card, the strip only shows the way`);
  }
});

const planner = (id, text, fields = {}) => ({ id, ts: AT, role: "assistant", shotId: null, shotLabel: null, text, conversation: { kind: "milestone", source: "planner", ...fields } });
const turn = (id, role, text, conversation) => ({ id, ts: AT, role, shotId: null, shotLabel: null, text, conversation });

test("one event is said once, in plain words, and every record's own words are kept", () => {
  const outcome = { version: 1, changed: true, statements: [{ claim: "current", subject: { kind: "allowance", id: "grant-1" }, text: "", evidence: ["allowance/grant-1@-"] }, { claim: "running", subject: { kind: "planning-job", id: "job-1" }, text: "Three Film pitches: a planning pass is running.", evidence: ["planning-job/job-1@-"] }] };
  const messages = [
    turn("ask", "user", "Show me three new looks.", { kind: "reply", source: "artist" }),
    { ...planner("director-proof-authorization:grant-1", "I'll draw their pictures when the looks are ready."), conversation: { kind: "milestone", source: "system", jobId: "job-1" } },
    turn("answer", "assistant", "I'm writing three new looks.", { kind: "reply", source: "system", outcome }),
    planner("director-planning:job-1", "I'm writing three looks for your film.", { jobId: "job-1" }),
  ];
  const state = (status) => ({ planningStages: [row("film-look", [key({ jobs: [job({ status })] })])], artifacts: [], proofAuthorizations: [pictures({ status: status === "running" ? "waiting-planner" : "completed" })] });
  const rows = directorConversationRows(messages, state("running"));
  assert.deepEqual(rows.map((entry) => entry.text), ["Show me three new looks.", "I'm writing three new looks."]);
  assert.deepEqual(rows[1].folded.map((entry) => entry.id), ["director-proof-authorization:grant-1", "director-planning:job-1"], "kept under that reply's Details");
  assert.equal(directorConversationRows(messages, state("done")).length, 4, "what happened later is its own event");
  assert.deepEqual(directorConversationRows(messages, state("running")).flatMap((entry) => [entry.message, ...entry.folded]).map((entry) => entry.id).sort(), messages.map((entry) => entry.id).sort(), "no record is lost");
});

test("an older project's stored sentences read as the artist's words, and the stored text is never rewritten", () => {
  const old = [
    turn("u1", "user", "Adopt this exact story version 1 and start Film Notes.", { kind: "reply", source: "artist" }),
    turn("s1", "assistant", "Adopted story version 1 exactly as reviewed. Film Notes is being written by the existing Planner now; its reading remains unaccepted. No image or video was generated.", { kind: "reply", source: "system" }),
    turn("s2", "assistant", "Film notes version 1 is accepted through the existing artist gate. I queued Three Film pitches for your review using the accepted Notes and their verified original guidance.", { kind: "reply", source: "system" }),
    planner("director-planning:old", "The creative Planner finished Film shots: version 2. The result is a proposal; it has not been accepted.", { jobId: "old" }),
    turn("u2", "user", "Correct the version being revised. Change only what the checks found, and keep every other part of it exactly as written:\n- The style's lightLaw asks for bloom.", { kind: "reply", source: "artist" }),
    turn("a1", "assistant", "The Planner? I would light her from the left.", { kind: "reply", source: "advisor", reading: { mode: "creative" } }),
  ];
  const before = structuredClone(old);
  const rows = directorConversationRows(old, { planningStages: [row("film-shots", [key({ jobs: [job({ id: "old", stage: "film-shots", status: "done" })] })])], artifacts: [], proofAuthorizations: [] });
  assert.deepEqual(rows.map((entry) => entry.text), ["Use this story.", "Your story is saved. I started reading it.", "You accepted your story breakdown. I started on your three looks.", "Your shot list is ready.",
    "Fix what the checks found, and keep the rest.", "The Planner? I would light her from the left."]);
  for (const entry of rows) assert.equal(entry.exact ?? entry.text, entry.message.text, "the exact record stays one press away");
  assert.equal(rows.at(-1).exact, null, "the Director's own answer is never reworded");
  assert.deepEqual(old, before);
});

/** The real panel for a Film, with the page's card beside it. */
async function panel(context, snapshot, table, props = {}) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  class Events { constructor(url) { this.url = url; } close() {} }
  Object.defineProperty(globalThis, "EventSource", { configurable: true, writable: true, value: Events });
  context.after(() => { if (original) Object.defineProperty(globalThis, "EventSource", original); else delete globalThis.EventSource; });
  context.mock.method(globalThis, "setInterval", () => 1);
  context.mock.method(globalThis, "clearInterval", () => {});
  const project = film(), writes = [];
  const reading = { messages: [], question: null, summary: "", ...snapshot, state: { planningStages: table, artifacts: [], proofs: [], proofAuthorizations: [], preference: null, error: null, ...snapshot.state } };
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const path = new URL(String(url), "http://sandbox").pathname;
    if ((init.method ?? "GET") !== "GET") {
      const body = JSON.parse(init.body); writes.push({ path, body });
      if (path === "/api/queue") return Response.json({ killed: true });
      const userMessage = turn(`u-${writes.length}`, "user", body.text, { kind: "reply", source: "artist" }), assistantMessage = turn(`a-${writes.length}`, "assistant", "Done.", { kind: "reply", source: "system" });
      return Response.json({ userMessage, assistantMessage, conversation: { ...reading, messages: [userMessage, assistantMessage] } });
    }
    if (path === "/api/projects/film-p/director") return Response.json({ ...reading, project });
    if (path === "/api/projects/film-p/director/proposals") return Response.json({ proposals: [] });
    if (path === "/api/projects/film-p") return Response.json({ project });
    return Response.json({});
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/director/use-director-conversation", "@/components/director/asset-review", "@/components/director/pitch-look-board"] });
  context.after(() => runtime.dispose());
  const { DirectorChat } = await runtime.load("@/components/director-chat");
  const card = { stages: table, program: directorProgram(project, [], { planningStages: table }), tab: "look", build: null };
  const opened = [];
  const filmPanel = { reading: card, activity: { type: "section", props: { "aria-label": "Planner activity", children: "The planner's own panel" } }, progress: null, refresh() {}, navigate: (tab) => opened.push(tab), leave() {}, ...props };
  const draw = () => runtime.render(() => ({ type: DirectorChat, props: { project, selectedShot: null, onClearSelection() {}, onProjectUpdated() {}, showHeader: false, filmCard: card, filmPanel } }), {});
  const settle = async () => { for (let i = 0; i < 8; i++) { draw(); await runtime.flushEffects(); await new Promise((resolve) => setImmediate(resolve)); } return draw(); };
  return { settle, writes, opened, strip: (tree) => renderedNodes(tree, (node) => node.props?.["data-director-now"] !== undefined)[0],
    details: (tree) => renderedNodes(tree, (node) => node.props?.["data-director-details"] !== undefined)[0] };
}

/* Owner's film, 2026-12-04: the chat said "You accepted your places" of one place of four. */
test("a place's lines name that place", () => {
  const look = { chosen: "A", pitches: [{ letter: "A", places: [{ id: "fjord-in-fall", name: "Fjord in fall" }, { id: "fjord-in-spring", name: "Fjord in spring" }] }] };
  const state = { proofAuthorizations: [], artifacts: [{ id: "look", kind: "film.look", key: "", status: "accepted", content: look }, { id: "place-1", kind: "film.design.place", key: "fjord-in-fall", status: "accepted", content: {} }],
    planningStages: [{ stage: "film-design-place", kind: "film.design.place", keys: [{ key: "fjord-in-spring", jobs: [{ id: "job-2", status: "done" }] }] }] };
  const line = (id, text, conversation) => ({ id, ts: "2026-12-04T18:35:03Z", role: "assistant", text, shotId: null, shotLabel: null, conversation });
  assert.deepEqual(directorConversationRows([
    line("a", "Film places version 3 was accepted.", { kind: "milestone", source: "artist", artifactId: "place-1" }),
    line("b", "The creative Planner finished Film places: version 1. It is a proposal.", { kind: "milestone", source: "planner", jobId: "job-2", artifactId: null }),
    { ...line("c", "Film places version 3 is accepted through the existing artist gate. I queued Film props for your review.", { kind: "reply", source: "system", outcome: { statements: [{ claim: "accepted", reference: "planning-artifact/place-1" }] } }) },
  ], state).map((row) => row.text), ["You accepted Fjord in fall.", "Fjord in spring is ready.", "You accepted Fjord in fall. I started on your props."]);
});

test("mounted, while looks are written the panel asks for nothing, and Stop stops exactly that pass", async (context) => {
  const table = [row("film-notes", [accepted("notes")]), row("film-look", [key({ status: "running", jobs: [job()] })]), row("film-design-style", [key({ status: "draft", draftIds: ["style-6"] })]), ...later];
  const view = await panel(context, { state: { proofAuthorizations: [pictures()] } }, table, { progress: "2 of 3 written" });
  const tree = await view.settle();
  assert.equal(view.strip(tree).props["data-director-now"], "working");
  assert.match(flat(view.strip(tree)), /^Writing three looks for your film 2 of 3 written/);
  const shown = renderedNodes(view.strip(tree), (node) => node.type === "button" && !renderedNodes(view.details(tree), (inner) => inner === node).length);
  assert.deepEqual(shown.map(flat), ["Stop writing", "Details"], "nothing to press that the Director did not ask for");
  assert.equal(view.details(tree).props.hidden, true);
  /* Everything the panel used to lead with is still there, one press away. */
  for (const label of ["Planner activity", "Director proof activity"]) assert.equal(renderedNodes(view.details(tree), (node) => node.props?.["aria-label"] === label).length, 1, label);
  for (const label of ["Stop proof work", "Refresh conversation"]) assert.ok(renderedButton(view.details(tree), label));
  await clickRendered(renderedButton(tree, "Stop writing"));
  assert.deepEqual(view.writes, [{ path: "/api/queue", body: { action: "kill", jobId: "job-1" } }]);
});

/* Owner, 2026-12-06: "telemetry or show what is happening ... standard where we have waiting promises so the user can see
   the matrix and glass box". While a pass writes, the strip leads with the pass's live block, not a sentence that nothing
   is needed; Stop and Details stay where they were. */
test("mounted, while a pass writes the strip shows the Director at work live, and keeps Stop and Details", async (context) => {
  const table = [row("film-notes", [accepted("notes")]), row("film-look", [key({ status: "running", jobs: [job()] })]), row("film-design-style", [key({ status: "draft", draftIds: ["style-6"] })]), ...later];
  const live = { type: "section", props: { "aria-label": "Director live", children: "The pass, streaming" } };
  const view = await panel(context, { state: { proofAuthorizations: [pictures()] } }, table, { progress: "2 of 3 written", live });
  const tree = await view.settle();
  const strip = view.strip(tree);
  assert.equal(strip.props["data-director-now"], "working");
  assert.equal(renderedNodes(strip, (node) => node.props?.["data-director-now-live"] !== undefined).length, 1);
  assert.match(flat(strip), /^The pass, streaming/);
  assert.doesNotMatch(flat(strip), /Nothing for you to do right now/);
  const shown = renderedNodes(strip, (node) => node.type === "button" && !renderedNodes(view.details(tree), (inner) => inner === node).length);
  assert.deepEqual(shown.map(flat), ["Stop writing", "Hide live", "Details"]);

  /* Owner, 2026-12-06: "the chat one should be closable". Hide live folds the strip to its one line (the step card keeps the
     full block), so the conversation gets its room back; Show live opens it again. Stop and Details stay either way. */
  await clickRendered(renderedButton(tree, "Hide live"));
  const foldedTree = await view.settle(), folded = view.strip(foldedTree);
  assert.equal(renderedNodes(folded, (node) => node.props?.["data-director-now-live"] !== undefined).length, 0, "closed, the live block is gone from the chat");
  assert.match(flat(folded), /^Writing three looks for your film 2 of 3 written/);
  assert.deepEqual(renderedNodes(folded, (node) => node.type === "button" && !renderedNodes(view.details(foldedTree), (inner) => inner === node).length).map(flat), ["Stop writing", "Show live", "Details"]);
  await clickRendered(renderedButton(folded, "Show live"));
  assert.equal(renderedNodes(view.strip(await view.settle()), (node) => node.props?.["data-director-now-live"] !== undefined).length, 1, "opened again");

  /* Waiting on the artist, the strip asks with the Director's face waiting, and the live block is not shown. */
  const choosing = [row("film-notes", [accepted("notes")]), row("film-look", [accepted("look-1")]), row("film-design-style", [key({ status: "draft", draftIds: ["style-6"] })]), ...later];
  const asked = await panel(context, {}, choosing, { live });
  const askedTree = await asked.settle();
  assert.equal(renderedNodes(asked.strip(askedTree), (node) => node.props?.["data-director-now-live"] !== undefined).length, 0);
  assert.deepEqual(renderedNodes(asked.strip(askedTree), (node) => node.props?.component === "@/components/director/director-avatar:DirectorAvatar").map((node) => node.props.state), ["waiting"]);
});

test("mounted, what the Director needs is done right there, with the card's own command", async (context) => {
  const table = [row("film-notes", [accepted("notes")]), row("film-look", [accepted("look-1")]), row("film-design-style", [key({ status: "draft", draftIds: ["style-6"] })]), ...later];
  const view = await panel(context, {}, table);
  const tree = await view.settle();
  assert.equal(view.strip(tree).props["data-director-now"], "needs-you");
  assert.doesNotMatch(flat(tree), /Film style lock|your review|Request changes|needs your guidance/, "a style that comes with the look is never reviewed");
  await clickRendered(renderedButton(tree, "Continue to your cast"));
  assert.deepEqual(view.writes.map((write) => write.body.command), [{ kind: "continue-from-look" }]);
});
