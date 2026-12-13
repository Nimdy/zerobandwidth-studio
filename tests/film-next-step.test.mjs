/**
 * THE FILM'S NEXT STEP (lib/director/film-next-step.ts, components/director/film-next-step.tsx; owner, 2026-11-16,
 * after adopting a story: "this is all confusing for new users.... its not UX at all").
 *
 * Held here:
 *   1. the model names ONE step in plain words from the stage table and the Director's question: the Director at
 *      work, a version to review, the look to choose, a stage to start, a pass to retry;
 *   2. a story told in prose reads as scenes, speech and length, never as "heading unresolved";
 *   3. mounted, the card's button sends the Director's own accept-and-continue command, bound to its question;
 *   4. the workspace follows to Look when the artist's acceptance finishes Brief, and NOT on a first read or on the
 *      moment a refresh reads the table as not current.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject } from "./helpers.mjs";
import { filmAnswerWords, filmNextStep, filmNotesPlainLines, filmCardStep, filmStepAsk, FILM_STAGE_WORDS } from "@/lib/director/film-next-step";
import { directorProgram } from "@/lib/director/program";
import { blockingLineFindings } from "@/lib/projects/planning/film-continuity";

const flat = (node) => renderedText(node).replace(/\s+/g, " ").trim();
const SHA = "b".repeat(64);
const STORY = "Bandwidth, a woman with sharp awareness and quiet resolve, moves through the labyrinthine tunnels of the Matrix Underworld. She finds the Artifact and carries it into the light.";
const span = (start, end) => ({ field: "treatment", sourceSha256: SHA, start, end, textSha256: SHA });
const reading = (dialogue = []) => ({ version: 1, coverage: { pageChars: 4000, pages: [] },
  notes: { version: 1, source: { version: 1, treatment: STORY, brief: "" }, sourceSha256: SHA, ambiguities: [],
    scenes: [{ id: "s1", order: 0, source: span(0, STORY.length), heading: null, duration: null, dialogue }] } });
const key = (fields = {}) => ({ key: "film", status: "ready", acceptedId: null, acceptedVersion: null, acceptedOrigin: null, draftIds: [], locked: false, stale: false,
  staleReasons: [], staleSummary: [], findingCounts: { accepted: 0, drafts: 0 }, missingInputs: null, missingSummary: null, inputsError: null, orphaned: false, chosen: null, jobs: [], ...fields });
const row = (stage, keys, fields = {}) => ({ stage, applicable: true, kind: stage, passVersion: "1", schemaVersion: 1, order: null, keyed: false, choosable: stage === "film-look", keysError: null, keys, ...fields });
const accepted = (id) => key({ status: "accepted", acceptedId: id, acceptedVersion: 1 });
const binding = (stage, artifactId) => ({ messageId: `director-question:${artifactId}:${SHA}`, projectId: "film-p", stage, key: "film", artifactId, artifactVersion: 1, contentSha: SHA, inputsSha: SHA });
const notesQuestion = (fields = {}) => ({ binding: binding("film-notes", "notes-1"), options: [{ value: "accept", label: "Accept Film Notes", detail: "", blockers: [] }],
  blocked: false, status: "draft", allowedCommands: ["accept-notes", "request-correction"], ...fields });
const waitingRest = ["film-design-style", "film-design-presence", "film-design-place", "film-design-props", "film-scenes", "film-shots"].map((stage) => row(stage, [key({ status: "waiting-upstream" })]));
/* A draft the artist reviews is shown here on the props: the visual style is settled with the look and has no review of its own. */
const settled = ["film-design-style", "film-design-presence", "film-design-place"].map((stage) => row(stage, [accepted(`${stage}-1`)]));
const notesDraft = () => [row("film-notes", [key({ status: "draft", draftIds: ["notes-1"] })]), row("film-look", [key({ status: "waiting-upstream" })]), ...waitingRest];
const notesAccepted = () => [row("film-notes", [accepted("notes-1")]), row("film-look", [key({ status: "queued", jobs: [{ id: "j1", status: "queued", createdAt: "2026-11-16T10:00:00.000Z" }] })]), ...waitingRest];

test("a story told in prose reads as its scenes, its speech and its length, never as unresolved headings", () => {
  const lines = filmNotesPlainLines(reading(), 180);
  assert.deepEqual(lines, [
    "One scene, the whole story in one continuous piece.",
    "It opens: “Bandwidth, a woman with sharp awareness and quiet resolve, moves through the labyrinthine tunnels of the Matrix Underworld.”",
    "Nobody speaks: it is told in pictures.",
    "It runs to your 3:00 target length.",
  ]);
  assert.doesNotMatch(lines.join(" "), /unresolved|heading|FILM-/i);
  const spoken = filmNotesPlainLines(reading([{ id: "l1", sceneId: "s1", speaker: null, speakerText: null, spoken: span(0, 5), text: "Hello", characterId: null }]), null);
  assert.match(spoken.join(" "), /1 spoken line; each will need a voice recorded later\./);
  assert.match(spoken.join(" "), /No length is set yet/);
});

test("the next step is one plain thing: the reading to review, with the Director's own accept as its button", () => {
  const step = filmNextStep({ stages: notesDraft(), question: notesQuestion(), questionContent: reading(), targetDurationSeconds: 180, tab: "brief" });
  assert.equal(step.phase, "review");
  assert.equal(step.title, FILM_STAGE_WORDS["film-notes"].reviewTitle);
  assert.deepEqual(step.step, { number: 1, of: 7, name: "Story" });
  assert.deepEqual(step.primary, { label: "Yes, show me three looks · draws up to 12 pictures", action: { kind: "director-accept" } });
  assert.equal(step.canChange, true);
  assert.equal(step.lines.length, 4);
  /* A question bound to another version is not this step's button. */
  const elsewhere = filmNextStep({ stages: notesDraft(), question: notesQuestion({ binding: { ...binding("film-notes", "notes-1"), key: "other" } }), tab: "brief" });
  assert.equal(elsewhere.primary, null);
  /* A blocked reading asks for a change and offers no accept. */
  const blocked = filmNextStep({ stages: notesDraft(), question: notesQuestion({ blocked: true, allowedCommands: ["request-correction"] }), tab: "brief" });
  assert.equal(blocked.phase, "needs-change");
  assert.equal(blocked.primary, null);
  assert.equal(blocked.canChange, true);
});

test("while the Director works the step says what it is doing; the look is chosen on Look; a ready stage starts; a failure retries", () => {
  const working = filmNextStep({ stages: notesAccepted(), question: null, tab: "brief" });
  assert.equal(working.phase, "working");
  assert.equal(working.title, "Writing three looks for your film…");
  assert.equal(working.since, "2026-11-16T10:00:00.000Z");
  assert.deepEqual(working.primary, { label: "Open Look", action: { kind: "open", tab: "look" } });
  assert.equal(filmNextStep({ stages: notesAccepted(), question: null, tab: "look" }).primary, null);

  const looks = [row("film-notes", [accepted("notes-1")]), row("film-look", [key({ status: "draft", draftIds: ["look-1"] })]), ...waitingRest];
  assert.deepEqual(filmNextStep({ stages: looks, question: null, tab: "brief" }).primary, { label: "Show me the three looks", action: { kind: "open", tab: "look" } });
  const onLook = filmNextStep({ stages: looks, question: null, tab: "look" });
  assert.equal(onLook.phase, "choose");
  assert.equal(onLook.primary, null, "on Look the pitches' own Choose buttons are the decision");

  const ready = [row("film-notes", [accepted("notes-1")]), row("film-look", [key({ status: "ready" })]), ...waitingRest];
  assert.deepEqual(filmNextStep({ stages: ready, question: null, tab: "look" }).primary, { label: "Pitch me three looks", action: { kind: "run", stage: "film-look", key: "film", fresh: false } });

  const failed = [row("film-notes", [key({ status: "failed", jobs: [{ id: "j0", status: "failed", error: "The planner timed out.", createdAt: "2026-11-16T10:00:00.000Z" }] })]), ...waitingRest];
  const retry = filmNextStep({ stages: failed, question: null, tab: "brief" });
  assert.equal(retry.phase, "failed");
  assert.match(retry.body, /The planner timed out\./);
  assert.deepEqual(retry.primary.action, { kind: "run", stage: "film-notes", key: "film", fresh: true });
  assert.equal(filmNextStep({ stages: null, question: null, tab: "brief" }), null);
});

/* ------------------------------------------------------------------ mounted */

function browser(context) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  class Events { constructor(url) { this.url = url; } close() {} }
  Object.defineProperty(globalThis, "EventSource", { configurable: true, writable: true, value: Events });
  context.after(() => { if (original) Object.defineProperty(globalThis, "EventSource", original); else delete globalThis.EventSource; });
  context.mock.method(globalThis, "setInterval", () => 1);
  context.mock.method(globalThis, "clearInterval", () => {});
}

async function mounted(context, { stages, question, tab = "brief", slim = false, artifacts = [] }) {
  browser(context);
  const project = { ...mkProject([]), id: "film-p", name: "Bandwidth and the Pulse", kind: "visual", song: null, targetDurationSeconds: 180, treatment: STORY, brief: "",
    directorStoryAdoption: { version: 1, proposalMessageId: "m1", contentSha: SHA, sourceSha: SHA, userMessageId: "u1", requestId: "r1", adoptedAt: "2026-11-16T09:00:00.000Z", planningJobId: "j" } };
  const snapshot = { messages: [], question, summary: "", state: { planningStages: [], artifacts: [{ id: "notes-1", content: reading() }, ...artifacts], proofs: [], proofAuthorizations: [], preference: null, error: null, story: null } };
  const posts = [], updates = [];
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const parsed = new URL(String(url), "http://sandbox");
    /* A planning Run (the stage's own run route): recorded with its body, answered as the route answers. */
    if (/^\/api\/projects\/film-p\/planning\/[^/]+\/run$/.test(parsed.pathname) && init.method === "POST") {
      updates.push({ path: parsed.pathname, body: JSON.parse(init.body) });
      if (updates.at(-1).body.all) return Response.json({ queued: [{ key: "Meadow", label: "Meadow", planningJobId: "j1" }, { key: "Lake", label: "Lake", planningJobId: "j2" }],
        kept: [], waiting: [{ key: "Cabin", label: "Cabin", words: "the style is not accepted yet" }], active: [], review: [], accepted: [] }, { status: 202 });
      return Response.json({ planningJobId: "job-run" }, { status: 202 });
    }
    if (parsed.pathname === "/api/queue" && init.method === "POST") { updates.push({ path: parsed.pathname, body: JSON.parse(init.body) }); return Response.json({ killed: true }); }
    if (parsed.pathname === "/api/projects/film-p/film-library/carry-forward" || /^\/api\/projects\/film-p\/planning\/film-(?:look|design-style)\/accept$/.test(parsed.pathname)) {
      updates.push({ path: parsed.pathname, body: JSON.parse(init.body) });
      return Response.json(parsed.pathname.endsWith("carry-forward") ? { artifact: { id: "look-4", version: 4 }, diff: [], choice: "B" }
        : { artifact: { id: "look-5", version: 5 }, projection: { status: "none" }, stale: false, staleSummary: [] });
    }
    if (parsed.pathname === "/api/projects/film-p/director") {
      if ((init.method ?? "GET") === "GET") return Response.json({ ...snapshot, project });
      const body = JSON.parse(init.body); posts.push(body);
      const message = (id, role, text) => ({ id, ts: "2026-11-16T10:00:01.000Z", role, shotId: null, shotLabel: null, text, conversation: { kind: "reply", source: role === "user" ? "artist" : "advisor" } });
      return Response.json({ userMessage: message("u2", "user", body.text), assistantMessage: message("a2", "assistant", "Accepted."), conversation: snapshot });
    }
    assert.fail(`unexpected ${init.method ?? "GET"} ${parsed.pathname}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/director/use-director-conversation", "@/components/director/film-next-step"] });
  context.after(() => runtime.dispose());
  const { FilmNextStep } = await runtime.load("@/components/director/film-next-step");
  const moved = [];
  let refreshes = 0;
  const view = { stages, current: true };
  const draw = () => {
    const table = { current: view.current, stages: view.stages, error: null, build: null, refresh: async () => { refreshes++; } };
    const program = directorProgram(project, [], { planningStages: view.current ? view.stages : null });
    return runtime.render(() => ({ type: FilmNextStep, props: { project, table, program, tab, slim, onNavigate: (next) => moved.push(next) } }), {});
  };
  const settle = async () => { for (let i = 0; i < 6; i++) { draw(); await runtime.flushEffects(); await new Promise((resolve) => setImmediate(resolve)); } return draw(); };
  await settle();
  return { view, draw, settle, posts, updates, moved, refreshes: () => refreshes };
}

test("mounted, the card's button sends the Director's own accept-and-continue, bound to the question it shows", async (context) => {
  const card = await mounted(context, { stages: notesDraft(), question: notesQuestion() });
  const tree = card.draw();
  assert.match(flat(tree), /Step 1 of 7 · Story/);
  assert.match(flat(tree), /Here's how the Director read your story/);
  assert.match(flat(tree), /Nobody speaks: it is told in pictures\./);
  assert.doesNotMatch(flat(tree), /heading unresolved|FILM-SCENE|Findings ·/);
  await clickRendered(renderedButton(tree, "Yes, show me three looks · draws up to 12 pictures"));
  await card.settle();
  assert.equal(card.posts.length, 1);
  assert.deepEqual(card.posts[0].command, { kind: "accept-notes", binding: binding("film-notes", "notes-1"), continueTextPlanning: true });
  assert.equal(card.posts[0].replyToMessageId, binding("film-notes", "notes-1").messageId);
  assert.ok(card.refreshes() >= 1, "the stage table is read again after the press");
});

test("mounted, Change something sends the artist's own words as a correction bound to the question it shows, and accepts nothing", async (context) => {
  const card = await mounted(context, { stages: notesDraft(), question: notesQuestion() });
  /* Both Four Seasons runs asked this step for "four scenes" and got the same reading back, silently: it keeps the scenes
     the story marks itself. The card says where scenes are divided, and its box offers a change this step can make. */
  assert.match(flat(card.draw()), /film's scenes and shots are divided later, at Scene timing/);
  await clickRendered(renderedButton(card.draw(), "No, change something"));
  const box = renderedNodes(card.draw(), (node) => node.props["aria-label"] === "What should the Director change?")[0];
  assert.doesNotMatch(box.props.placeholder, /scenes/, "the example asks for nothing this step cannot do");
  assert.match(box.props.placeholder, /cabin door/);
  const note = "Make it two scenes, and end on her looking back.";
  renderedNodes(card.draw(), (node) => node.props["aria-label"] === "What should the Director change?")[0].props.onChange({ target: { value: note } });
  await clickRendered(renderedButton(card.draw(), "Ask the Director"));
  await card.settle();
  assert.equal(card.posts.length, 1, "one command, the correction");
  assert.deepEqual(card.posts[0].command, { kind: "request-correction", binding: binding("film-notes", "notes-1"), note, baseArtifactId: "notes-1" },
    "it revises the version on the card, like Fix (take 3: a typed change rewrote a blocking from scratch)");
  assert.equal(card.posts[0].text, note, "the artist's words, unchanged");
  assert.equal(card.posts[0].replyToMessageId, binding("film-notes", "notes-1").messageId);
  assert.ok(card.refreshes() >= 1, "the stage table is read again after the press");
});

test("on Look, once the looks are written, the card is one line above them that says what to do", async (context) => {
  const looks = [row("film-notes", [accepted("notes-1")]), row("film-look", [key({ status: "draft", draftIds: ["look-1"] })]), ...waitingRest];
  const lookQuestion = { binding: binding("film-look", "look-1"), options: [], blocked: false, status: "draft", allowedCommands: ["choose-pitch", "request-correction"] };
  const card = await mounted(context, { stages: looks, question: lookQuestion, tab: "look", slim: true });
  const tree = card.draw();
  const section = renderedNodes(tree, (node) => node.props["aria-label"] === "Your next step")[0];
  assert.equal(section.props["data-slim"], "", "one line");
  assert.match(flat(section), /Step 2 of 7 · Look Pick a look for your film/);
  assert.equal(renderedNodes(section, (node) => node.type === "h2").length, 0, "no heading block: the looks below are the stage");
  assert.match(flat(section), /Press Choose on the one that feels like your film/, "what to do is said on the line");
  assert.equal(renderedNodes(section, (node) => node.type === "button" && /Change something/.test(flat(node))).length, 0, "choosing is the one decision here");
  assert.equal(card.posts.length, 0);
});

/* Owner, 2026-12-06: "anywhere the AI director is in action we show that... so the user can see the matrix and glass box".
   While the Director works, the card shows its face at work and the pass's live block under the step, reading the same table. */
test("mounted, while the Director works the card shows it at work, with the pass's live block under the step", async (context) => {
  const card = await mounted(context, { stages: notesAccepted(), question: null });
  const section = renderedNodes(card.draw(), (node) => node.props["aria-label"] === "Your next step")[0];
  const faces = renderedNodes(section, (node) => node.props?.component === "@/components/director/director-avatar:DirectorAvatar");
  assert.deepEqual(faces.map((node) => node.props.state), ["thinking"]);
  const live = renderedNodes(section, (node) => node.props?.component === "@/components/director/director-live-panel:DirectorLivePanel");
  assert.equal(live.length, 1, "the live block sits on the card");
  assert.equal(live[0].props.variant, "block");
  assert.equal(live[0].props.planningTable.stages, card.view.stages, "it reads the card's own table, never a second one");
  const waiting = await mounted(context, { stages: notesDraft(), question: notesQuestion() });
  assert.equal(renderedNodes(waiting.draw(), (node) => node.props?.component === "@/components/director/director-live-panel:DirectorLivePanel").length, 0, "nothing runs, nothing streams");
});

test("the workspace follows to Look when acceptance finishes Brief, never on a first read and never on a refresh's not-current moment", async (context) => {
  /* First read already past Brief: nothing moves. */
  const already = await mounted(context, { stages: notesAccepted(), question: null });
  assert.deepEqual(already.moved, []);
  /* A refresh reads the table as not current for a moment (the program then reads "Reading…"), then current again. */
  already.view.current = false; await already.settle();
  already.view.current = true; await already.settle();
  assert.deepEqual(already.moved, [], "a refresh is not a finished step");

  const live = await mounted(context, { stages: notesDraft(), question: notesQuestion() });
  assert.deepEqual(live.moved, []);
  live.view.stages = notesAccepted(); await live.settle();
  assert.deepEqual(live.moved, ["look"]);
  assert.match(flat(live.draw()), /Writing three looks for your film…/);
});


test("a film that already has Shots is never sent back to a planning stage that never ran; one that ran still leads", () => {
  const neverRan = [row("film-notes", [key({ status: "ready" })]), row("film-look", [key({ status: "waiting-upstream" })]), ...waitingRest];
  const production = { label: "Edit and export", ask: "Watch the cut and review its actual timing, then keep it or return to a Shot.", stage: "edit" };
  const built = filmNextStep({ stages: neverRan, question: null, tab: "brief", built: true, production, later: { label: "Film notes", ask: "x", stage: "brief" } });
  assert.equal(built.phase, "planned");
  assert.deepEqual(built.step, { number: 7, of: 7, name: "Edit" });
  assert.equal(built.title, "Edit and export");
  assert.deepEqual(built.primary, { label: "Open Edit", action: { kind: "open", tab: "edit" } });
  /* The same table with no Shots asks to start the breakdown. */
  assert.equal(filmNextStep({ stages: neverRan, question: null, tab: "brief" }).primary.label, "Start the story breakdown");
  /* A stage that has a draft, or a pass at work, still leads a built film. */
  assert.equal(filmNextStep({ stages: notesDraft(), question: notesQuestion(), tab: "brief", built: true, production }).phase, "review");
  assert.equal(filmNextStep({ stages: notesAccepted(), question: null, tab: "brief", built: true, production }).phase, "working");
});

test("a draft the checks block offers one press that sends exactly the findings it lists as the Director's correction", () => {
  const blockers = ["The style treatment asks for bloom; put it in the places that are wet.", "The film look names violet and cyan, which palette-2 does not carry."];
  const stages = [row("film-notes", [accepted("notes-1")]), row("film-look", [accepted("look-1")]), ...settled, row("film-design-props", [key({ status: "draft", draftIds: ["style-1"] })]),
    ...waitingRest.filter((entry) => !["film-design-style", "film-design-presence", "film-design-place", "film-design-props"].includes(entry.stage))];
  const question = { binding: binding("film-design-props", "style-1"), options: [{ value: "accept", label: "Accept Film style lock", detail: "", blockers }],
    blocked: true, status: "draft", allowedCommands: ["request-correction"] };
  const step = filmNextStep({ stages, question, tab: "look" });
  assert.equal(step.phase, "needs-change");
  assert.deepEqual(step.lines, blockers, "the card lists what the checks found");
  assert.equal(step.primary.label, "Fix these with the Director");
  assert.equal(step.primary.action.kind, "director-fix");
  assert.equal(step.primary.action.note, `Fix what the checks found, and keep everything else as it is:\n- ${blockers[0]}\n- ${blockers[1]}`);
  assert.equal(step.primary.action.revises, "style-1", "the press names the exact version it corrects, which the planner reads whole");
  /* Without request-correction there is nothing to press. */
  assert.equal(filmNextStep({ stages, question: { ...question, allowedCommands: [] }, tab: "look" }).primary, null);
});

/* Four Seasons take 2, 2026-11-19: the note could not carry a place or a shot list, so every fix rewrote from scratch. */
test("mounted, the Director's fix sends the findings and names the version it corrects as the correction's base", async (context) => {
  const blockers = ["The style treatment asks for bloom; put it in the places that are wet."];
  const stages = [row("film-notes", [accepted("notes-1")]), row("film-look", [accepted("look-1")]), ...settled, row("film-design-props", [key({ status: "draft", draftIds: ["style-1"] })]),
    ...waitingRest.filter((entry) => !["film-design-style", "film-design-presence", "film-design-place", "film-design-props"].includes(entry.stage))];
  const question = { binding: binding("film-design-props", "style-1"), options: [{ value: "accept", label: "Accept Film style lock", detail: "", blockers }],
    blocked: true, status: "draft", allowedCommands: ["request-correction"] };
  const card = await mounted(context, { stages, question, tab: "look" });
  await clickRendered(renderedButton(card.draw(), "Fix this with the Director"));
  await card.settle();
  assert.equal(card.posts.length, 1, "one command, the correction");
  const note = `Fix what the checks found, and keep everything else as it is:\n- ${blockers[0]}`;
  assert.deepEqual(card.posts[0].command, { kind: "request-correction", binding: binding("film-design-props", "style-1"), note, baseArtifactId: "style-1" });
  assert.equal(card.posts[0].text, note, "the chat shows the note it sent");
  assert.equal(card.posts[0].replyToMessageId, binding("film-design-props", "style-1").messageId);
});

/* Four Seasons take 2, 2026-11-19: the card read "Name it in visual.words" and "the side this scene keeps (near)". */
test("the card says a check's sentence without the planner's field names, while the Director's fix sends the planner the exact words", () => {
  const blockers = [
    'Shot 5 shows "wooden gate" (set-up 1C looks toward it), but its still\'s words never name it, so the model draws the place without it or invents one. Name it in visual.words.',
    'Set-up 3D stands on the other side of the line between "wooden gate" and "glowing lantern" from the side this scene keeps (near). Choose a set-up on the kept side, or another line.',
  ];
  const stages = [row("film-notes", [accepted("notes-1")]), row("film-look", [accepted("look-1")]), ...settled, row("film-design-props", [key({ status: "draft", draftIds: ["style-1"] })]),
    ...waitingRest.filter((entry) => !["film-design-style", "film-design-presence", "film-design-place", "film-design-props"].includes(entry.stage))];
  const question = { binding: binding("film-design-props", "style-1"), options: [{ value: "accept", label: "Accept", detail: "", blockers }], blocked: true, status: "draft", allowedCommands: ["request-correction"] };
  const step = filmNextStep({ stages, question, tab: "look" });
  assert.match(step.lines[0], /Name it in the still's words\.$/);
  assert.match(step.lines[1], /from the side this scene keeps\. Choose a set-up/);
  assert.doesNotMatch(step.lines.join(" "), /visual\.words|\(near\)/);
  assert.equal(step.primary.action.note, `Fix what the checks found, and keep everything else as it is:\n- ${blockers[0].replace("Shot 5", "Shot 5 (slot 4)")}\n- ${blockers[1]}`,
    "the planner reads its own field names, and the shot by its slot");
});

/*
 * Four Seasons take 5, 2026-11-20: a blocking's line ran from a place's furniture to her library id ("2374ec7a-…"), which a
 * line may do (two pieces of furniture, two people, or one of each). The line check quotes its ends as stored; the card
 * names the person. Break-tested on the Spark: with the card no longer naming the cast, this fails on the id.
 */
test("the blocking card names a person at the end of the line by their cast name, never by an id", () => {
  const HER = "2374ec7a-a64a-4dd6-b656-3b426aaf4969";
  const zones = [{ furniture: "steel door", x: 1, depth: 2 }, { furniture: "oak desk", x: -1, depth: 0 }, { furniture: "iron stove", x: 0, depth: 1 }];
  const scene = { directorSceneId: "unit-scene-1", placeId: "study", locationId: null, timeOfDay: "night", firstSlot: 0, slotCount: 2, zones, axis: { a: "oak desk", b: HER }, cameraSide: "near",
    setups: [{ id: "1A", kind: "wide", from: null, toward: "steel door", facetId: null }, { id: "1D", kind: "side", from: "left", toward: "steel door", facetId: null }],
    cast: [{ characterId: HER, entry: "steel door", path: [], exit: null }] };
  const blockers = blockingLineFindings({ version: 1, sceneId: "unit", scenes: [scene] }).map((finding) => finding.message);
  assert.equal(blockers.length, 1, "the side view from the left crosses the line between the desk and where she stands");
  assert.match(blockers[0], new RegExp(`and "${HER}" from the side`), "the check quotes the end as stored");
  const stages = [row("film-notes", [accepted("notes-1")]), row("film-look", [accepted("look-1")]), row("film-design-style", [accepted("style-1")]), row("film-design-presence", [accepted("cast-1")]),
    row("film-design-place", [accepted("place-1")]), row("film-design-props", [accepted("props-1")]), row("film-design-angles", [accepted("angles-1")]), row("film-scenes", [accepted("scenes-1")]),
    row("film-blocking", [key({ status: "draft", draftIds: ["blocking-1"] })]), row("film-shots", [key({ status: "waiting-upstream" })])];
  const question = { binding: binding("film-blocking", "blocking-1"), options: [{ value: "accept", label: "Accept", detail: "", blockers }], blocked: true, status: "draft", allowedCommands: ["request-correction"] };
  const step = filmNextStep({ stages, question, tab: "board", castNames: { [HER]: "Bandwidth" } });
  assert.equal(step.title, "Blocking needs a small fix");
  assert.deepEqual(step.lines, ['Set-up 1D stands on the other side of the line between "oak desk" and Bandwidth from the side this scene keeps. Choose a set-up on the kept side, or another line.']);
  assert.doesNotMatch(step.lines.join(" "), /2374ec7a/);
  assert.match(step.primary.action.note, new RegExp(`"${HER}"`), "the Director's fix keeps the planner's own words");
});

/*
 * Owner, 2026-12-06, on the Board: "the board is still confusing AF... a new user is left wondering What to do". The
 * blocking waited on a place picture whose reading failed, and the card said "Ask the Director …" with nothing to press.
 * A failed picture now gives the card its press: starting the step reads it again (the route queues the failed reading).
 */
test("a step waiting on a picture that could not be read offers the press that reads it again; plain waiting offers none", () => {
  const upstream = [row("film-notes", [accepted("notes-1")]), row("film-look", [accepted("look-1")]), row("film-design-style", [accepted("style-1")]), row("film-design-presence", [accepted("cast-1")]),
    row("film-design-place", [accepted("place-1")]), row("film-design-props", [accepted("props-1")]), row("film-design-angles", [accepted("angles-1")]), row("film-scenes", [accepted("scenes-1")])];
  const summary = "Fjord of Sildal in fall's picture could not be read (its answer ran past 700 tokens); starting the blocking reads it again";
  const stuck = filmNextStep({ stages: [...upstream, row("film-blocking", [key({ key: "unit", status: "waiting-upstream", missingInputs: ["film-place-reading:fjord"], missingSummary: summary, missingRetry: true })]),
    row("film-shots", [key({ status: "waiting-upstream" })])], tab: "board" });
  assert.equal(stuck.phase, "failed", "a picture that could not be read is a problem to fix, not a wait");
  assert.deepEqual([stuck.primary?.label, stuck.primary?.action], ["Read the picture again · no GPU", { kind: "run", stage: "film-blocking", key: "unit", fresh: false }]);
  assert.match(stuck.body, /^Fjord of Sildal in fall's picture could not be read \(its answer ran past 700 tokens\)\. Press Read the picture again/);
  assert.doesNotMatch(stuck.body, /Ask the Director/);
  const reading = filmNextStep({ stages: [...upstream, row("film-blocking", [key({ key: "unit", status: "waiting-upstream", missingInputs: ["film-place-reading:fjord"], missingSummary: "Reading where things stand in Fjord of Sildal in fall…", missingRetry: false })]),
    row("film-shots", [key({ status: "waiting-upstream" })])], tab: "board" });
  assert.deepEqual([reading.phase, reading.primary], ["waiting", null], "while the picture is being read there is nothing to press");
});

/*
 * Four Seasons take 5, 2026-11-20: the shot list's card read 'shots[1].the still's words repeats words from project …'.
 * A gate or report on one shot's still words says the shot by its number, as the continuity checks do. Break-tested on
 * the Spark: without the shot's own rule, this fails on "shots[1].the still's words".
 */
test("the shot list's card says a finding on one shot's still words by the shot's number, never by its path", () => {
  const leak = '"shots[1].visual.words" repeats words from project "Bandwidth: Four Seasons (take 3)" (48475972) storyboard panels ("steps heavy wooden door wooden"). Nothing from another piece may reach this one.';
  const elsewhere = 'Shot 2\'s still words name "wooden door", which is in another place of this film, not here, so its still would draw it into this place. Take it out of visual.words.';
  const stages = [row("film-notes", [accepted("notes-1")]), row("film-look", [accepted("look-1")]), row("film-design-style", [accepted("style-1")]), row("film-design-presence", [accepted("cast-1")]),
    row("film-design-place", [accepted("place-1")]), row("film-design-props", [accepted("props-1")]), row("film-design-angles", [accepted("angles-1")]), row("film-scenes", [accepted("scenes-1")]),
    row("film-blocking", [accepted("blocking-1")]), row("film-shots", [key({ status: "draft", draftIds: ["shots-1"] })])];
  const question = { binding: binding("film-shots", "shots-1"), options: [{ value: "accept", label: "Accept", detail: "", blockers: [leak, elsewhere] }], blocked: true, status: "draft", allowedCommands: ["request-correction"] };
  const content = { version: 2, plan: { version: 2, shots: [{ slot: 0, visual: { words: "She stands at the heavy wooden door." } }, { slot: 1, visual: { words: "She steps through the heavy wooden door." } }] } };
  const step = filmNextStep({ stages, question, questionContent: content, tab: "board" });
  assert.deepEqual(step.lines, [
    'Shot 2\'s still words repeat words from project "Bandwidth: Four Seasons (take 3)" (48475972) storyboard panels ("steps heavy wooden door wooden"). Nothing from another piece may reach this one.',
    'Shot 2\'s still words name "wooden door", which is in another place of this film, not here, so its still would draw it into this place. Take it out of the still\'s words.',
  ]);
  assert.doesNotMatch(step.lines.join(" "), /shots\[|visual\.words/);
  assert.match(step.primary.action.note, /"shots\[1\]\.visual\.words" repeats words/, "the Director's fix keeps the planner's own path");
});

/* Four Seasons take 2, 2026-11-19: 23 blocks read "The checks found 6 things to fix". */
test("a draft with many findings says how many there are, lists them all, and its Fix carries them all", () => {
  const blockers = Array.from({ length: 9 }, (_, at) => `Shot ${at + 1} starts somewhere its last shot did not leave her.`);
  const stages = [row("film-notes", [accepted("notes-1")]), row("film-look", [accepted("look-1")]), ...settled, row("film-design-props", [key({ status: "draft", draftIds: ["style-1"] })]),
    ...waitingRest.filter((entry) => !["film-design-style", "film-design-presence", "film-design-place", "film-design-props"].includes(entry.stage))];
  const question = { binding: binding("film-design-props", "style-1"), options: [{ value: "accept", label: "Accept", detail: "", blockers }], blocked: true, status: "draft", allowedCommands: ["request-correction"] };
  const step = filmNextStep({ stages, question, tab: "look" });
  assert.match(step.body, /^The checks found 9 things to fix before you can accept it\. The Director can fix them/);
  assert.deepEqual(step.lines, blockers);
  for (const [at] of blockers.entries()) assert.ok(step.primary.action.note.includes(`- Shot ${at + 1} (slot ${at}) starts somewhere`), `finding ${at + 1} is in the note`);
});

/* 2026-12-04: the note's character cap dropped whatever did not fit, without a word. What the question alone holds is said first. */
test("a Fix whose findings do not fit its note says how many more there are, and never leaves out what no finding records", () => {
  const findings = Array.from({ length: 20 }, (_, at) => ({ severity: "block", code: "S5", path: "lightLaw", message: `Part ${at + 1} ${"sets the time as dusk over the yard ".repeat(5)}` }));
  const own = "The style has no palette group called slate.";
  const stages = [row("film-notes", [accepted("notes-1")]), row("film-look", [accepted("look-1")]), ...settled, row("film-design-props", [key({ status: "draft", draftIds: ["style-1"] })]),
    ...waitingRest.filter((entry) => !["film-design-style", "film-design-presence", "film-design-place", "film-design-props"].includes(entry.stage))];
  const question = { binding: binding("film-design-props", "style-1"), options: [{ value: "accept", label: "Accept", detail: "", blockers: [...findings.map((entry) => entry.message), own] }], blocked: true, status: "draft", allowedCommands: ["request-correction"] };
  const { note } = filmNextStep({ stages, question, questionContent: { world: "A yard." }, questionFindings: findings, tab: "look" }).primary.action;
  assert.ok(note.length <= 2000);
  assert.ok(note.split("\n")[1] === `- ${own}`, "said first: no recorded finding carries it");
  const said = note.split("\n").filter((line) => line.startsWith("- Part ")).length;
  assert.ok(said > 0 && said < 20);
  assert.ok(note.endsWith(`\nAnd ${20 - said} more: each is given beside the version being revised.`));
});

test("a stage written in separate parts offers them all in one press, and stops them all in one", () => {
  const place = (name, fields = {}) => key({ key: name, label: name, ...fields });
  const before = [row("film-notes", [accepted("notes-1")]), row("film-look", [accepted("look-1")]), row("film-design-style", [accepted("style-1")]), row("film-design-presence", [accepted("cast-1")])];
  const at = (keys) => filmNextStep({ stages: [...before, { ...row("film-design-place", keys), keyed: true }], question: null, tab: "references" });
  const start = at([place("Meadow", { status: "ready" }), place("Lake", { status: "ready" })]);
  assert.equal(start.phase, "start");
  assert.deepEqual(start.batch, { label: "Run all places · 2 to write", action: { kind: "run-all", stage: "film-design-place" } });
  assert.equal(at([place("Meadow", { status: "ready" })]).batch, undefined, "one place needs no second press");
  const job = (id, status) => ({ id, status, createdAt: `2026-12-04T00:00:0${id.slice(1)}.000Z` });
  const working = at([place("Meadow", { status: "running", jobs: [job("j1", "running")] }), place("Lake", { status: "queued", jobs: [job("j2", "queued")] }), place("Hill", { status: "queued", jobs: [job("j3", "queued")] })]);
  assert.equal(working.phase, "working");
  assert.deepEqual(working.batch, { label: "Stop all 3 passes", action: { kind: "stop-passes", jobIds: ["j3", "j2", "j1"] } });
});

test("mounted, Run all places queues the stage in one request and says what waits, and Stop all stops each pass through the queue", async (context) => {
  const place = (name, fields = {}) => key({ key: name, label: name, ...fields });
  const at = (keys) => [row("film-notes", [accepted("notes-1")]), row("film-look", [accepted("look-1")]), row("film-design-style", [accepted("style-1")]), row("film-design-presence", [accepted("cast-1")]), { ...row("film-design-place", keys), keyed: true }];
  const card = await mounted(context, { stages: at([place("Meadow", { status: "ready" }), place("Lake", { status: "ready" }), place("Cabin", { status: "waiting-upstream" })]), question: null, tab: "references" });
  await clickRendered(renderedButton(card.draw(), "Run all places · 2 to write"));
  const tree = await card.settle();
  assert.deepEqual(card.updates, [{ path: "/api/projects/film-p/planning/film-design-place/run", body: { all: true } }]);
  assert.match(flat(tree), /Queued 2 places: Meadow and Lake\. They are written one after another; each waits for your review\. Cabin is not queued: the style is not accepted yet\./);
  const job = (id, status) => ({ id, status, createdAt: `2026-12-04T00:00:0${id.slice(1)}.000Z` });
  card.view.stages = at([place("Meadow", { status: "running", jobs: [job("j1", "running")] }), place("Lake", { status: "queued", jobs: [job("j2", "queued")] })]);
  await clickRendered(renderedButton(await card.settle(), "Stop all 2 passes"));
  await card.settle();
  assert.deepEqual(card.updates.slice(1), ["j2", "j1"].map((jobId) => ({ path: "/api/queue", body: { action: "kill", jobId } })));
  assert.equal(card.posts.length, 0, "no Director command, and nothing accepted");
});

test("a draft blocked by anything but its cast may be accepted with the artist's reason; a cast block may not", () => {
  const stages = [row("film-notes", [accepted("notes-1")]), row("film-look", [accepted("look-1")]), ...settled, row("film-design-props", [key({ status: "draft", draftIds: ["style-2"] })]),
    ...waitingRest.filter((entry) => !["film-design-style", "film-design-presence", "film-design-place", "film-design-props"].includes(entry.stage))];
  const question = { binding: binding("film-design-props", "style-2"), options: [{ value: "accept", label: "Accept Film style lock", detail: "", blockers: ["The style treatment asks for bloom."] }],
    blocked: true, status: "draft", allowedCommands: ["request-correction"] };
  const findings = [{ severity: "block", code: "S7", path: "style", message: "bloom" }, { severity: "block", code: "S6", path: "style", message: "hues" }, { severity: "report", code: "NEG", path: "x", message: "y" }];
  assert.deepEqual(filmNextStep({ stages, question, questionFindings: findings, tab: "look" }).acceptAnyway, { stage: "film-design-props", artifactId: "style-2", blocks: 2 });
  assert.equal(filmNextStep({ stages, question, questionFindings: [...findings, { severity: "block", code: "CAST", path: "cast", message: "c" }], tab: "look" }).acceptAnyway, null, "a cast block can never be accepted");
  assert.equal(filmNextStep({ stages, question, questionFindings: [], tab: "look" }).acceptAnyway, null, "nothing to accept anyway without a recorded block");
});

/* ------------------------------------------------------------- out of date · update (Your world, 2026-11-16) */

const lookOutOfDate = (fields = {}) => [row("film-notes", [accepted("notes-1")]),
  row("film-look", [key({ key: "", status: "stale", acceptedId: "look-3", acceptedVersion: 3, stale: true, staleReasons: [{ input: "source.library-override:character/bw>zero", reason: "changed" }], ...fields })]), ...waitingRest];

test("an out-of-date stage reads as Update with one button: after a swap it keeps the artist's choices, and the carried version is kept with one press", () => {
  const swapped = filmNextStep({ stages: lookOutOfDate({ staleCause: "library", update: "carry-forward" }), question: null, tab: "look" });
  assert.equal(swapped.phase, "out-of-date");
  assert.equal(swapped.title, "The look is out of date");
  assert.match(swapped.body, /Update copies what you accepted with only that changed: your choices, edits and notes stay\./);
  assert.deepEqual(swapped.primary, { label: "Update the look · keeps your choices", action: { kind: "carry-forward", stage: "film-look", key: "" } });

  const locked = filmNextStep({ stages: lookOutOfDate({ staleCause: "library", update: "carry-forward", locked: true }), question: null, tab: "look" });
  assert.equal(locked.primary, null, "a locked version is never updated by a press here");
  assert.match(locked.body, /it is locked, so it stays exactly as you accepted it\. Unlock it to update it\./);

  const moved = filmNextStep({ stages: lookOutOfDate({ staleCause: "other" }), question: null, tab: "look" });
  assert.equal(moved.title, "The look is out of date");
  assert.deepEqual(moved.primary, { label: "Update the look", action: { kind: "run", stage: "film-look", key: "", fresh: true } }, "anything else that moved is the Director's new pass, not a promise to keep choices");

  const carried = filmNextStep({ stages: lookOutOfDate({ staleCause: "library", update: "carry-forward", draftIds: ["look-4"],
    carriedForward: { draftId: "look-4", version: 4, fromVersion: 3, choice: "B", diff: ["Cast: Zero plays the part Bandwidth played.", "Everything else in look B is exactly as you accepted it."] } }), question: null, tab: "look" });
  assert.equal(carried.phase, "review");
  assert.equal(carried.title, "Your look B, updated");
  assert.deepEqual(carried.lines, ["Cast: Zero plays the part Bandwidth played.", "Everything else in look B is exactly as you accepted it."]);
  assert.deepEqual(carried.primary, { label: "Keep look B with this change", action: { kind: "accept-carried", stage: "film-look", artifactId: "look-4", choice: "B" } });

  const place = filmNextStep({ stages: [row("film-notes", [accepted("notes-1")]), row("film-look", [accepted("look-5")]), row("film-design-style", [accepted("style-1")]),
    row("film-design-presence", [accepted("cast-1")]), row("film-design-place", [key({ key: "hall", label: "Hall", status: "stale", acceptedId: "hall-1", acceptedVersion: 1, stale: true, staleCause: "library", update: "pass" })], { keyed: true }),
    ...waitingRest.slice(3)], question: null, tab: "references" });
  assert.equal(place.title, "The place Hall is out of date");
  assert.deepEqual(place.primary, { label: "Update the place Hall · the rest stays", action: { kind: "run", stage: "film-design-place", key: "hall", fresh: true } });
});

test("mounted, Update carries the look forward and Keep accepts the carried version with its letter, each on the artist's press", async (context) => {
  const card = await mounted(context, { stages: lookOutOfDate({ staleCause: "library", update: "carry-forward" }), question: null, tab: "look" });
  await clickRendered(renderedButton(card.draw(), "Update the look · keeps your choices"));
  await card.settle();
  assert.deepEqual(card.updates, [{ path: "/api/projects/film-p/film-library/carry-forward", body: { stage: "film-look" } }]);
  card.view.stages = lookOutOfDate({ staleCause: "library", update: "carry-forward", draftIds: ["look-4"], carriedForward: { draftId: "look-4", version: 4, fromVersion: 3, choice: "B", diff: ["Cast: Zero plays the part Bandwidth played."] } });
  const tree = await card.settle();
  assert.match(flat(tree), /Your look B, updated/);
  assert.match(flat(tree), /Cast: Zero plays the part Bandwidth played\./);
  await clickRendered(renderedButton(tree, "Keep look B with this change"));
  await card.settle();
  assert.deepEqual(card.updates.at(-1), { path: "/api/projects/film-p/planning/film-look/accept", body: { artifactId: "look-4", choice: "B" } });
  assert.ok(card.refreshes() >= 2);
});

/* Four Seasons take 2, 2026-11-19: "Change something: four scenes" brought back the story notes word for word, unsaid. */
test("a new version that reads exactly like the last one says so, and for the story notes says why", () => {
  const same = filmNextStep({ stages: notesDraft(), question: notesQuestion(), questionContent: reading(), questionUnchanged: true, targetDurationSeconds: 180, tab: "brief" });
  assert.equal(same.phase, "review");
  assert.match(same.body, /^The Director's new reading came back exactly the same as the last one: the story notes only read the scenes your story marks itself/);
  assert.match(same.body, /Scene timing/);
  const changed = filmNextStep({ stages: notesDraft(), question: notesQuestion(), questionContent: reading(), questionUnchanged: false, targetDurationSeconds: 180, tab: "brief" });
  assert.equal(changed.body, FILM_STAGE_WORDS["film-notes"].reviewBody);
});

test("the card reads 'unchanged' from the content digests of the question's version and the one before it", () => {
  const project = { ...mkProject([]), id: "film-p", kind: "visual", song: null, targetDurationSeconds: 180, treatment: STORY };
  const art = (id, version, contentSha) => ({ id, projectId: "film-p", kind: "film-notes", key: "film", version, status: "draft", stale: false, contentSha, inputsSha: SHA, content: reading(), findings: [] });
  const question = notesQuestion({ binding: { ...binding("film-notes", "notes-2"), artifactVersion: 2 } });
  const card = (second) => filmCardStep({ project, stages: notesDraft(), program: directorProgram(project, [], { planningStages: notesDraft() }), tab: "brief",
    snapshot: { question, state: { artifacts: [art("notes-1", 1, SHA), art("notes-2", 2, second)], planningStages: notesDraft(), assets: null, story: null } } });
  assert.match(card(SHA).body, /came back exactly the same/);
  assert.doesNotMatch(card("c".repeat(64)).body, /came back exactly the same/);
});

/* Take 3, 2026-11-20: a 20-minute shot list read "Writing the shot list · Scene 1… 9:45" and nothing more. */
test("a pass written in parts says which part it is on beside the clock; a one-part pass says nothing more", async () => {
  const running = (pages) => [row("film-notes", [accepted("notes-1")]),
    row("film-look", [key({ status: "running", jobs: [{ id: "j1", status: "running", createdAt: "2026-11-16T10:00:00.000Z", ...(pages ? { pages } : {}) }] })]), ...waitingRest];
  assert.equal(filmNextStep({ stages: running({ page: 1, pageCount: 4 }), question: null, tab: "brief" }).part, "part 2 of 4");
  assert.equal(filmNextStep({ stages: running(null), question: null, tab: "brief" }).part, undefined);
  const { planningJobPages } = await import("@/lib/projects/planning/planning-route-server");
  assert.deepEqual(planningJobPages({ page: 1, pageCount: 4, phase: "writing" }), { page: 1, pageCount: 4 });
  assert.equal(planningJobPages({ page: 0, pageCount: 1 }), null, "one part: nothing to say");
  assert.equal(planningJobPages({ page: 4, pageCount: 4 }), null);
  assert.equal(planningJobPages({ page: null, pageCount: null }), null);
  assert.equal(planningJobPages(null), null);
  const { emitTrace, latestPlanningExecutionMeta } = await import("@/lib/trace/runtime");
  const jobId = `job-${Date.now()}`;
  emitTrace({ source: "planning", kind: "planning.execution", projectId: "film-p", jobId, message: "film-shots: writing", path: ["writers-room", "film-shots"], meta: { page: 0, pageCount: 4 } });
  emitTrace({ source: "planning", kind: "planning.execution", projectId: "film-p", jobId, message: "film-shots: writing", path: ["writers-room", "film-shots"], meta: { page: 2, pageCount: 4 } });
  assert.deepEqual(planningJobPages(latestPlanningExecutionMeta(jobId)), { page: 2, pageCount: 4 }, "the newest execution row of that job");
  assert.equal(latestPlanningExecutionMeta("no-such-job"), null);
});

/* Four Seasons take 5, 2026-11-20: the style's Fix came back as version 3, word for word version 2, still blocked, unsaid. */
test("a blocked version that reads exactly like the last one says the fix changed nothing, before what the checks found", () => {
  const blockers = ["The film look names red and gold, which the piece-wide grade must not carry."];
  const stages = [row("film-notes", [accepted("notes-1")]), row("film-look", [accepted("look-1")]), ...settled, row("film-design-props", [key({ status: "draft", draftIds: ["style-3"] })]),
    ...waitingRest.filter((entry) => !["film-design-style", "film-design-presence", "film-design-place", "film-design-props"].includes(entry.stage))];
  const question = { binding: binding("film-design-props", "style-3"), options: [{ value: "accept", label: "Accept Film style lock", detail: "", blockers }],
    blocked: true, status: "draft", allowedCommands: ["request-correction"] };
  const same = filmNextStep({ stages, question, questionUnchanged: true, tab: "look" });
  assert.equal(same.phase, "needs-change");
  assert.match(same.body, /^The Director's fix came back exactly the same as the last version, so the same things are still found\./);
  assert.match(same.body, /The checks found one thing to fix/);
  assert.deepEqual(same.lines, blockers, "the findings are still listed");
  assert.equal(same.primary.action.kind, "director-fix", "Fix stays offered; the words say what to expect");
  const changed = filmNextStep({ stages, question, questionUnchanged: false, tab: "look" });
  assert.match(changed.body, /^The checks found one thing to fix/);
});

/*
 * ADD THE INSIDE AS A PLACE (owner decision C, 2026-11-23). Take 7's timing set its inside moments on the hillside; the
 * timing's check now blocks them (SCENE-INSIDE-OUT). The card keeps "Fix these with the Director" (end at the door) and
 * offers the inside as its own place: the look again, revising the accepted one, through the planning run route.
 */
const T7 = JSON.parse(readFileSync(new URL("./fixtures/film-take7-interiors.json", import.meta.url), "utf8"));
const VISTA = { id: "winter-cabin-vista", name: "Winter Cabin Vista", setting: "exterior", furniture: ["stone pathway", "heavy wooden door", "lit window"] };
const insideFindings = [38, 39].map((slot) => ({ code: "SCENE-INSIDE-OUT", severity: "block", path: `scenes[0].slots[${slot}].intention`, match: "interior",
  message: `Shot ${slot + 1} of scene 1 is set at Winter Cabin Vista, but its intention is inside ("interior").` }));
function insideCard(fields = {}) {
  const scenesKey = key({ key: "", status: "draft", draftIds: ["scenes-1"] });
  const stages = [row("film-notes", [accepted("notes-1")]), row("film-look", [key({ key: "", status: "accepted", acceptedId: "look-2", acceptedVersion: 2, ...fields.look })]),
    ...["film-design-style", "film-design-presence", "film-design-place", "film-design-props"].map((stage) => row(stage, [accepted(`${stage}-1`)])),
    row("film-scenes", [scenesKey]), row("film-shots", [key({ status: "waiting-upstream" })])];
  const question = { binding: { ...binding("film-scenes", "scenes-1"), key: "" }, options: [{ value: "accept", label: "Accept Scene timing", detail: "", blockers: insideFindings.map((row) => row.message) }],
    blocked: true, status: "draft", allowedCommands: ["request-correction"] };
  return { stages, question, questionContent: T7.scenes.content, questionFindings: insideFindings, tab: "board", placeDesigns: [VISTA], placeNames: { "winter-cabin-vista": "Snowy Hill Cabin" }, ...fields.input };
}

test("an inside moment at an outdoor place the film has no inside for: the Fix ends at the door, and the inside can be its own place", async () => {
  const step = filmNextStep(insideCard());
  assert.equal(step.phase, "needs-change");
  assert.equal(step.primary.label, "Fix these with the Director", "ending the scene at the door stays the first press");
  assert.equal(step.primary.action.kind, "director-fix");
  /* Take 7 was timed before the shot-length rule (owner, 2026-12-06): the one Fix times those shots again too, and the
     accept the route would refuse is never offered. */
  assert.match(step.body, /plays? under 5 s.* The fix times those shots again too\.$/);
  assert.match(step.primary.action.note, / Time the shots again: every shot 5 to 19 s, .*each scene's length\.$/);
  assert.equal(step.acceptAnyway, null);
  assert.deepEqual(step.addInside.press, { label: "Add the inside as a place", action: { kind: "run", stage: "film-look", key: "", fresh: true, revises: "look-2",
    note: "Add the inside of Winter Cabin Vista as its own place, setting interior, for scene 1; keep everything else as accepted." } });
  assert.equal(step.addInside.place, "Snowy Hill Cabin", "the card names the place as the story does; the note as the look does");
  assert.match(step.addInside.cost, /^This asks for the look again with the inside of Snowy Hill Cabin as a place of its own\. You choose the look again, and the style, cast, places, props and locations plan are planned again from it \(up to an hour of the Director's planning, no GPU\); then the timing, the blocking and the shots are written again too\./);
  /* The cost names what a new look puts out of date: the timing (and so every blocking and shot list after it) reads the accepted look itself. */
  const { FILM_PLAN_BASE_REFS } = await import("@/lib/projects/planning/film-plan-server");
  const { FILM_DESIGN_REFS } = await import("@/lib/projects/planning/film-design-server");
  assert.ok(FILM_PLAN_BASE_REFS.includes(FILM_DESIGN_REFS.look), "the timing, blocking and shots read the look, so the cost must say they are written again");
});

test("no inside offer where the film has an inside joined to that place, where the look is locked, or for any other block", () => {
  const room = { id: "cabin-room", name: "Cabin Room", setting: "interior", furniture: ["heavy wooden door"], passages: [{ placeId: "winter-cabin-vista", through: "heavy wooden door" }] };
  assert.equal(filmNextStep(insideCard({ input: { placeDesigns: [VISTA, room] } })).addInside, undefined, "the timing can set the moment there: only the Fix");
  assert.equal(filmNextStep(insideCard({ look: { locked: true } })).addInside, undefined, "a locked look is not run again");
  assert.equal(filmNextStep(insideCard({ input: { questionFindings: insideFindings.map((row) => ({ ...row, code: "FILM-TIMING" })) } })).addInside, undefined);
  assert.equal(filmNextStep(insideCard({ input: { placeDesigns: [{ ...VISTA, setting: "interior" }] } })).addInside, undefined, "an inside place needs no inside");
});

test("the shot list's INSIDE-OUT offers it too, naming its story scene", () => {
  const shotsKey = key({ key: "unit-1", label: "Scene 1", sceneNumber: 1, status: "draft", draftIds: ["shots-1"] });
  const stages = insideCard().stages.map((entry) => entry.stage === "film-scenes" ? row("film-scenes", [accepted("scenes-1")]) : entry.stage === "film-shots" ? row("film-shots", [shotsKey], { keyed: true }) : entry);
  const content = { plan: { shots: [{ visual: { placeId: "winter-cabin-vista" } }, { visual: { placeId: "winter-cabin-vista" } }] } };
  const question = { binding: { ...binding("film-shots", "shots-1"), key: "unit-1" }, options: [{ value: "accept", label: "Accept Shot list", detail: "", blockers: ["In shot 2, \"interior\" takes the shot indoors."] }],
    blocked: true, status: "draft", allowedCommands: ["request-correction"] };
  const step = filmNextStep({ ...insideCard(), stages, question, questionContent: content,
    questionFindings: [{ code: "INSIDE-OUT", severity: "block", path: "shots[1].visual.words", match: "interior", message: "In shot 2, \"interior\" takes the shot indoors." }] });
  assert.equal(step.phase, "needs-change");
  assert.equal(step.addInside.press.action.note, "Add the inside of Winter Cabin Vista as its own place, setting interior, for scene 1; keep everything else as accepted.");
});

test("the Fix never bans a word a continuity finding asks for: a prop, a piece of furniture, a set-up", () => {
  const shotsKey = key({ key: "unit-1", label: "Scene 1", sceneNumber: 1, status: "draft", draftIds: ["shots-1"] });
  const stages = insideCard().stages.map((entry) => entry.stage === "film-scenes" ? row("film-scenes", [accepted("scenes-1")]) : entry.stage === "film-shots" ? row("film-shots", [shotsKey], { keyed: true }) : entry);
  const prop = "In shot 1, Ada holds lantern in frame, but the shot does not assign that prop. Add it to visual.props.", word = "Shot 2's still words say \"pulsing\".";
  const question = { binding: { ...binding("film-shots", "shots-1"), key: "unit-1" }, options: [{ value: "accept", label: "Accept Shot list", detail: "", blockers: [prop, word] }],
    blocked: true, status: "draft", allowedCommands: ["request-correction"] };
  const step = filmNextStep({ ...insideCard(), stages, question, questionContent: { plan: { shots: [{ visual: {} }, { visual: {} }] } },
    questionFindings: [{ code: "CONT-PROP", severity: "block", path: "shots[0].visual.props", match: "lantern", message: prop },
      { code: "W1", severity: "gate", path: "shots[1].visual.words", match: "pulsing", message: word }] });
  const note = step.primary.action.note;
  assert.match(note, /Add it to visual\.props/, "the finding itself is in the note");
  assert.match(note, /Use none of these words anywhere in it, even where the story does: “pulsing”\.$/, "only the flagged word is banned");
});

test("mounted, Add the inside as a place runs the look again through its own run route, revising the accepted look, and sends no Director command", async (context) => {
  const card = insideCard();
  const artifacts = [{ id: "scenes-1", kind: "film.scenes", key: "", status: "draft", version: 1, stale: false, content: T7.scenes.content, findings: insideFindings },
    { id: "place-vista", kind: "film.design.place", key: VISTA.id, status: "accepted", version: 3, stale: false, content: VISTA, findings: [] }];
  const mountedCard = await mounted(context, { stages: card.stages, question: card.question, tab: "board", artifacts });
  const tree = mountedCard.draw();
  const offer = renderedNodes(tree, (node) => node.props?.["data-film-add-inside"] !== undefined)[0];
  assert.ok(offer, "the offer is on the card");
  assert.match(flat(offer), /up to an hour of the Director's planning, no GPU/, "the cost is said before the press");
  await clickRendered(renderedButton(tree, "Add the inside as a place"));
  await mountedCard.settle();
  assert.deepEqual(mountedCard.updates, [{ path: "/api/projects/film-p/planning/film-look/run",
    body: { key: "", fresh: true, note: "Add the inside of Winter Cabin Vista as its own place, setting interior, for scene 1; keep everything else as accepted.", baseArtifactId: "look-2" } }]);
  assert.deepEqual(mountedCard.posts, [], "no Director command: the look is not the question, so a correction bound to it would be refused");
});

/*
 * A PRESS KEPT UNTIL ITS PICTURE IS LISTED (wave 2 corr-9; the evaluation's F10: the refusal read as a plain line and the
 * card offered the same Fix again). While the run waits the card says so in the listing's own words, with no Fix; once the
 * pass is queued it reads as the Director at work.
 */
test("a place whose Fix waits for its picture's listing is the Director at work, in the listing's words, with no Fix button", () => {
  const before = [row("film-notes", [accepted("n")]), row("film-look", [accepted("l")]), row("film-design-style", [accepted("s")]), row("film-design-presence", [accepted("c")])];
  const place = (fields) => [...before, row("film-design-place", [key({ key: "lake-jetty", status: "draft", draftIds: ["place-3"], ...fields })], { keyed: true })];
  const question = { binding: { ...binding("film-design-place", "place-3"), key: "lake-jetty" }, options: [{ value: "accept", label: "Accept", detail: "", blockers: ["A cleat is not in the picture."] }],
    blocked: true, status: "draft", allowedCommands: ["request-correction"] };
  const waitingRun = { for: "listing", requestedAt: "2026-11-23T13:09:49.000Z", words: "Listing what Lake Jetty's picture shows…", placeNames: ["Lake Jetty"] };
  const kept = filmNextStep({ stages: place({ waitingRun }), question, tab: "references", placeNames: { "lake-jetty": "Lake Jetty" } });
  assert.deepEqual([kept.phase, kept.title, kept.since], ["working", "Listing Lake Jetty's picture first", waitingRun.requestedAt]);
  assert.match(kept.body, /^Listing what Lake Jetty's picture shows… What you asked for is saved and starts by itself once the listing lands;/);
  assert.equal(kept.primary, null, "no Fix while the run waits");
  assert.equal(kept.holdsQuestion, undefined);
  /* Once the pass is queued, the card reads as any pass at work, and never still says it waits. */
  const queued = filmNextStep({ stages: place({ status: "queued", jobs: [{ id: "j", status: "queued", createdAt: "2026-11-23T13:14:51.000Z" }] }), question, tab: "references", placeNames: { "lake-jetty": "Lake Jetty" } });
  assert.deepEqual([queued.phase, queued.title], ["working", "Designing the places · Lake Jetty…"]);
  /* Without a kept run, the blocked draft offers its Fix as before. */
  assert.equal(filmNextStep({ stages: place({}), question, tab: "references" }).primary.action.kind, "director-fix");
  /* An acceptable draft with a Fix kept for it: accept stays the artist's own choice, its consequence said before the press (fix round part 2, finding 3). */
  const acceptable = { ...question, blocked: false, options: [{ ...question.options[0], blockers: [] }], allowedCommands: ["accept-planning", "request-correction"] };
  const choice = filmNextStep({ stages: place({ waitingRun }), question: acceptable, tab: "references", placeNames: { "lake-jetty": "Lake Jetty" } });
  assert.deepEqual([choice.phase, choice.primary?.label, choice.primary?.action.kind], ["working", `Accept version ${acceptable.binding.artifactVersion} as it is`, "director-accept"]);
  assert.match(choice.body, /accepting it drops the fix you asked for, which would otherwise correct a version you have accepted\. Nothing was accepted\.$/);
  /* A new take or a refresh kept for its picture is named as what it is, and accepting drops it too (fix round 3, part 2 A). */
  const take = filmNextStep({ stages: place({ waitingRun: { ...waitingRun, what: "new take" } }), question: acceptable, tab: "references", placeNames: { "lake-jetty": "Lake Jetty" } });
  assert.match(take.body, /accepting it drops the new take you asked for\. Nothing was accepted\.$/);
  assert.doesNotMatch(take.body, /\bfix\b/, "a new take is never called a fix");
});

/* Owner, 2026-12-04: "a new user will think this isbroke... Fix this with the director... change something like its tooo … confusing". */
test("after a look is chosen there is one button, whatever state its visual style is in, and never a Fix or a review", async (context) => {
  const at = (fields) => [row("film-notes", [accepted("notes-1")]), row("film-look", [accepted("look-1")]), row("film-design-style", [key(fields)]), ...waitingRest.filter((entry) => entry.stage !== "film-design-style")];
  const question = { binding: binding("film-design-style", "style-6"), options: [{ value: "accept", label: "Accept", detail: "", blockers: ["\"rhythmic\" writes the music into the picture."] }], blocked: true, status: "draft", allowedCommands: ["request-correction"] };
  const states = [{ status: "ready" }, { status: "draft", draftIds: ["style-6"] }, { status: "stale", draftIds: ["style-5"], stale: true }, { status: "failed", jobs: [{ id: "j", status: "failed", error: "x" }] }];
  for (const fields of states) {
    const step = filmNextStep({ stages: at(fields), question: fields.status === "draft" ? question : null, questionFindings: [{ code: "MUSICWORD", severity: "gate", path: "world", match: "rhythmic" }], lookTitle: "Fjord Pulse", tab: "look" });
    assert.equal(step.title, "Fjord Pulse is your film's look", fields.status);
    assert.deepEqual(step.primary, { label: "Continue to your cast", action: { kind: "continue-from-look" } });
    assert.deepEqual([step.lines, step.canChange, step.acceptAnyway ?? null, step.reword ?? null], [[], false, null, null], "nothing else to decide");
    assert.equal(step.holdsQuestion, true, "the Director's panel steps aside");
  }
  const stages = at({ status: "draft", draftIds: ["style-6"] });
  const carrying = filmNextStep({ stages, question: null, lookTitle: "Fjord Pulse", lookContinuation: { status: "accepting", text: "x", createdAt: "2026-12-04T12:00:00Z" }, tab: "look" });
  assert.deepEqual([carrying.phase, carrying.primary], ["working", null], "between its passes the Director is still at work");
  const stopped = filmNextStep({ stages, question: null, lookTitle: "Fjord Pulse", lookContinuation: { status: "stopped", text: "I couldn't write the visual style.", createdAt: "2026-12-04T12:00:00Z" }, tab: "look" });
  assert.equal(stopped.body, "I couldn't write the visual style. Press Continue to try again.");
  const working = filmNextStep({ stages: at({ status: "running", jobs: [{ id: "j", status: "running", createdAt: "2026-12-04T12:00:00Z" }] }), question: null, tab: "look" });
  assert.equal(working.phase, "working"); assert.equal(working.primary, null);
  assert.match(working.body, /Your cast comes next, by itself/);

  const card = await mounted(context, { stages: at({ status: "draft", draftIds: ["style-6"] }), question, tab: "look", slim: true });
  assert.match(flat(card.draw()), /Press Continue and the Director gets the look ready, then describes your cast/, "said on the card, not in a tooltip");
  await clickRendered(renderedButton(card.draw(), "Continue to your cast"));
  await card.settle();
  assert.deepEqual(card.posts.map((post) => post.command), [{ kind: "continue-from-look" }]);
});

test("new looks beside a chosen one: choosing leads on Look, and keeping the look you have is one press", () => {
  const stages = [row("film-notes", [accepted("notes-1")]), row("film-look", [key({ status: "draft", acceptedId: "look-1", acceptedVersion: 1, draftIds: ["look-2"] })]), ...waitingRest];
  const step = filmNextStep({ stages, question: null, lookTitle: "Fjord Pulse", tab: "look" });
  assert.deepEqual([step.title, step.primary], ["Choose a look", { label: "Keep the look I have", action: { kind: "continue-from-look" } }]);
  assert.equal(filmNextStep({ stages, question: null, lookTitle: "Fjord Pulse", staleDrafts: [{ id: "look-2", changed: [] }], tab: "look" }).title, "Fjord Pulse is your film's look", "looks made before the story changed are not offered");
  /* Owner's film, 2026-12-04: they chose from the newest set, and an older one nobody chose asked them to choose again. */
  const chosen = [stages[0], row("film-look", [key({ status: "accepted", acceptedId: "look-3", acceptedVersion: 3, draftIds: ["look-2"] })]), ...waitingRest];
  assert.equal(filmNextStep({ stages: chosen, question: null, lookTitle: "Mist and Stone", tab: "look" }).title, "Mist and Stone is your film's look");
});

/* Owner, 2026-12-04: "it should be looking as if the director is asking do you want me to continue". */
test("each review is the Director's question, and its yes names only what is really written next", () => {
  const ask = (stage, id) => ({ ...notesQuestion(), binding: binding(stage, id), allowedCommands: ["accept-planning", "request-correction"] });
  const at = (angles) => filmNextStep({ tab: "references", question: ask("film-design-props", "props-1"), stages: [row("film-notes", [accepted("n")]), row("film-look", [accepted("l")]), ...settled,
    row("film-design-props", [key({ status: "draft", draftIds: ["props-1"] })]), row("film-design-angles", [angles]), row("film-scenes", [key({ status: "waiting-upstream" })])] });
  const next = at(key());
  assert.deepEqual([next.ask, next.primary.label], ["Are these the right props?", "Yes, plan more angles of each place"]);
  assert.equal(at(key({ status: "draft", draftIds: ["angles-1"] })).primary.label, "Yes, continue", "a plan already written is not promised again");
  assert.equal(at(accepted("angles-1")).primary.label, "Yes, divide my film into scenes", "an accepted one is passed over");
  for (const [stage, words] of Object.entries(FILM_STAGE_WORDS)) assert.match(words.ask, /\?$/, stage);
  assert.equal(filmAnswerWords("Yes, show me three looks · draws up to 12 pictures"), "Yes, show me three looks.");
  assert.equal(filmStepAsk({ phase: "failed", primary: { label: "Try again", action: { kind: "run", stage: "film-scenes", key: "", fresh: true } } }), "Shall I try again?");
  assert.equal(filmStepAsk({ phase: "start", primary: { label: "Open Look", action: { kind: "open", tab: "look" } } }), null, "a button that only opens a page answers nothing");
});
