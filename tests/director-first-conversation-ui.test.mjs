/**
 * The first conversation of a new Film, mounted: the real DirectorChat, its
 * conversation client and the story card execute their own callbacks while
 * HTTP is intercepted. Proves what the artist sees and exactly what each press
 * sends; no model, story owner, render or acceptance runs here.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject } from "./helpers.mjs";
import { DIRECTOR_DRAFT_BRIEF_TEXT, DIRECTOR_DRAFT_STORY_TEXT, DIRECTOR_FRESH_TAKE_TEXT, directorStarterText } from "@/lib/director/first-conversation";

const SHA = "a".repeat(64);
// The conversation orders by timestamp, so every turn is later than the one before it.
let clock = 0;
const at = () => new Date(Date.parse("2026-11-16T10:00:00.000Z") + (++clock) * 1000).toISOString();
const IDEA = "I want to create a short film about bandwidth exploring the Matrix Underworld and discovering the LTX 2.5 Artifact hidden deep within.";
const STARTER = { version: 1, reflection: "You want a short film where Bandwidth explores the Matrix Underworld and finds a hidden Artifact.",
  questions: [{ question: "How should the Underworld feel?", options: ["Neon and humming", "Rusty and quiet"] },
    { question: "What does she do with the Artifact?", options: ["Takes it home", "Leaves it hidden"] }] };
const flat = tree => renderedText(tree).replace(/\s+/g, " ").trim();
const user = (id, text) => ({ id, ts: at(), role: "user", shotId: null, shotLabel: null, text, conversation: { kind: "reply", source: "artist" } });
const reply = (id, text, conversation = {}) => ({ id, ts: at(), role: "assistant", shotId: null, shotLabel: null, text, conversation: { kind: "reply", source: "advisor", ...conversation } });
const starterReply = (id, starter = STARTER) => reply(id, directorStarterText(starter), { starter });
const emptyStory = { sourceSha: SHA, proposal: null, adoption: null, adoptedProposal: null, stale: false };
const snapshot = (messages, story = emptyStory, state = {}) => ({ messages, question: null, summary: "",
  state: { planningStages: [], artifacts: [], proofs: [], proofAuthorizations: [], preference: null, error: null, story, ...state } });
const filmProject = (id, fields = {}) => ({ ...mkProject([]), id, name: "Short Film Test", kind: "visual", song: null, targetDurationSeconds: 180, ...fields });

function browser(context) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  class Events { constructor(url) { this.url = url; } close() {} }
  Object.defineProperty(globalThis, "EventSource", { configurable: true, writable: true, value: Events });
  context.after(() => { if (original) Object.defineProperty(globalThis, "EventSource", original); else delete globalThis.EventSource; });
  context.mock.method(globalThis, "setInterval", () => 1);
  context.mock.method(globalThis, "clearInterval", () => {});
}
/** Real DirectorChat with HTTP intercepted; `post` answers each POST and records it. */
async function mounted(context, { id, project = filmProject(id), initial, post, run }) {
  browser(context);
  const state = { snapshot: initial, posts: [], runs: [] };
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const parsed = new URL(String(url), "http://sandbox");
    if (parsed.pathname.endsWith("/director/proposals")) return Response.json({ proposals: [] });
    if (parsed.pathname.startsWith(`/api/projects/${id}/planning/`)) {
      state.runs.push({ path: parsed.pathname, method: init.method, body: JSON.parse(init.body) });
      return run ? run(state) : assert.fail("No planning run may start here");
    }
    if (parsed.pathname === `/api/projects/${id}/director`) {
      if ((init.method ?? "GET") === "GET") return Response.json({ ...state.snapshot, project });
      const body = JSON.parse(init.body); state.posts.push(body);
      return post ? post(body, state) : assert.fail("No press may write here");
    }
    assert.equal(parsed.pathname, `/api/projects/${id}`); return Response.json({ project });
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/director/story-review", "@/components/director/use-director-conversation"] });
  context.after(() => runtime.dispose());
  const { DirectorChat } = await runtime.load("@/components/director-chat");
  const draw = () => runtime.render(() => ({ type: DirectorChat, props: { project, selectedShot: null, onClearSelection() {}, onProjectUpdated() {} } }), {});
  async function until(check) {
    for (let tick = 0; tick < 100; tick++) { draw(); await runtime.flushEffects(); const tree = draw(); if (check(tree)) return tree; await new Promise(resolve => setImmediate(resolve)); }
    assert.fail(`The conversation did not settle: ${flat(draw())}`);
  }
  await until(tree => !flat(tree).includes("Reading the project conversation") && !flat(tree).includes("Reading current project"));
  return { state, draw, until, runtime };
}
/** A recorded server answer: the artist's turn and the next reply join the conversation. */
function answer(body, state, next) {
  const userMessage = { ...user(`user-${body.requestId}`, body.text), ...(body.startingIdea ? { conversation: { kind: "reply", source: "artist", startingIdea: "brief" } } : {}) };
  const assistantMessage = next(body);
  state.snapshot = { ...state.snapshot, messages: [...state.snapshot.messages, userMessage, assistantMessage] };
  return Response.json({ userMessage, assistantMessage, conversation: state.snapshot });
}
const bubble = (tree, id) => renderedNodes(tree, node => node.props["data-director-message-id"] === id)[0];
const buttons = (tree, label) => renderedNodes(tree, node => node.type === "button" && flat(node) === label);
const enabled = (tree, label) => { const found = buttons(tree, label); return found.length === 1 && found[0].props.disabled !== true; };
const composer = tree => renderedNodes(tree, node => node.type === "textarea" && /Tell the Director/.test(node.props.placeholder ?? ""))[0];

test("the newest reply shows once, in full, and an older long reply opens in place instead of repeating itself", async context => {
  const long = label => `${label}-BEGIN ${"The Underworld hums below the city and its tunnels glow. ".repeat(8)}${label}-END`;
  const view = await mounted(context, { id: "film-bubbles", project: filmProject("film-bubbles", { treatment: "An adopted story." }),
    initial: snapshot([user("u1", IDEA), reply("older", long("OLDER")), user("u2", "And then?"), reply("newest", long("NEWEST"))]) });
  let tree = view.draw();
  const newest = flat(bubble(tree, "newest"));
  assert.equal(newest.split("NEWEST-BEGIN").length - 1, 1, "the newest reply's text appears exactly once");
  assert.equal(newest.split("NEWEST-END").length - 1, 1, "and in full");
  assert.equal(buttons(bubble(tree, "newest"), "Read more").length, 0);
  assert.equal(renderedNodes(bubble(tree, "newest"), node => node.type === "details").length, 0, "no preview disclosure beside the full text");
  const older = () => bubble(view.draw(), "older");
  assert.doesNotMatch(flat(older()), /OLDER-END/, "an older long reply starts as a preview");
  await clickRendered(renderedButton(older(), "Read more"));
  tree = view.draw();
  assert.equal(flat(older()).split("OLDER-BEGIN").length - 1, 1, "opening replaces the preview with the whole text");
  assert.equal(flat(older()).split("OLDER-END").length - 1, 1);
  assert.equal(renderedButton(older(), "Show less").props["aria-expanded"], true);
  await clickRendered(renderedButton(older(), "Show less"));
  assert.doesNotMatch(flat(older()), /OLDER-END/);
  assert.equal(view.state.posts.length, 0, "reading a reply sends nothing");
});

test("an empty Film's reply carries tap-to-answer chips and the draft action, which posts exactly propose-story with the artist's words", async context => {
  const view = await mounted(context, { id: "film-starter", initial: snapshot([user("u1", IDEA), starterReply("r1")]),
    post: (body, state) => answer(body, state, () => starterReply(`r-${body.requestId}`, { version: 1, reflection: "Neon it is.", questions: [STARTER.questions[1]] })) });
  let tree = view.draw();
  assert.ok(flat(bubble(tree, "r1")).includes(STARTER.reflection));
  assert.ok(flat(bubble(tree, "r1")).includes("How should the Underworld feel?"));
  assert.doesNotMatch(flat(bubble(tree, "r1")), /Creative suggestion|Film Design|presence/, "plain words; no internal labels");
  assert.equal(renderedButton(bubble(tree, "r1"), "✦ Draft the story from this").props.disabled, false);
  await clickRendered(renderedButton(bubble(tree, "r1"), "Neon and humming"));
  assert.equal(view.state.posts.length, 1);
  const tap = view.state.posts[0];
  assert.deepEqual({ text: tap.text, shotId: tap.shotId, command: tap.command, replyToMessageId: tap.replyToMessageId }, { text: "Neon and humming", shotId: null, command: undefined, replyToMessageId: undefined },
    "a chip sends that answer as the artist's ordinary next turn, nothing more");
  tree = await view.until(tree => flat(tree).includes("Neon it is.") && enabled(tree, "✦ Draft the story from this"));
  assert.equal(buttons(tree, "Neon and humming").length, 0, "an older reply's options are no longer tappable");
  assert.equal(buttons(tree, "✦ Draft the story from this").length, 1, "only the newest reply offers the draft");
  await clickRendered(buttons(tree, "✦ Draft the story from this")[0]);
  const draft = view.state.posts[1];
  assert.equal(draft.text, DIRECTOR_DRAFT_STORY_TEXT);
  assert.deepEqual(draft.command, { kind: "propose-story", sourceSha: SHA, note: `${IDEA}\n\nHow should the Underworld feel? Neon and humming` },
    "the existing command, with the artist's own words and the question their tap answered");
});

test("the draft press leaves out the questions the records answered, so a tapped answer keeps its question", async context => {
  /* Wave 2 step 3, story-identity U5: the evaluation's S2 note carried every record question to the story writer. */
  const records = (id, text) => reply(id, text, { source: "system", reading: { mode: "records", answeredFrom: "records", sources: [], timings: {}, modelInvoked: false, validation: [], status: "completed" } });
  const view = await mounted(context, { id: "film-records-note", initial: snapshot([user("u1", IDEA), starterReply("r1"),
    user("q1", "What stage are we on, and what have I approved so far?"), records("q1-r", "From the current project records:\n\nStory: there is no story draft yet."),
    user("u2", "Neon and humming"), starterReply("r2", { version: 1, reflection: "Neon it is.", questions: [STARTER.questions[1]] })]),
    post: (body, state) => answer(body, state, () => reply(`r-${body.requestId}`, "Drafting your story.")) });
  const tree = await view.until(tree => enabled(tree, "✦ Draft the story from this"));
  await clickRendered(buttons(tree, "✦ Draft the story from this")[0]);
  const draft = view.state.posts.at(-1);
  assert.equal(draft.command.kind, "propose-story");
  assert.equal(draft.command.note, `${IDEA}\n\nHow should the Underworld feel? Neon and humming`,
    "the records question is not idea text, and the tapped answer is read with the question it answers");
});

/* Wave 2 step 3, story-identity U4: Start a piece set 3:00 while the idea said about 30 seconds, and nothing said so. */
const EVAL_BRIEF = "Bandwidth leaves the Stone Farmhouse at dawn, walks the path through the Golden Wheat Field to the jetty at the lake, and stops to watch the still water. Quiet and unhurried. About 30 seconds, six shots, two places.";
const lengthLine = tree => renderedNodes(tree, node => node.props["data-director-length-mismatch"] !== undefined)[0];
const drafted = tree => enabled(tree, "✦ Draft the story from your brief") || enabled(tree, "✦ Draft the story from this");
async function lengthFilm(context, id, brief, targetDurationSeconds) {
  const opening = { ...user("idea", brief), conversation: { kind: "reply", source: "artist", startingIdea: "brief" } };
  const view = await mounted(context, { id, project: filmProject(id, { brief, targetDurationSeconds }), initial: snapshot([opening, starterReply("r1")]) });
  return { view, tree: await view.until(drafted) };
}
test("an idea stating a length the film is not set to says so above the Draft press, with the Brief step's way to change it", async context => {
  const { view, tree } = await lengthFilm(context, "film-length-180", EVAL_BRIEF, 180);
  assert.ok(lengthLine(tree), "the line shows on a mismatch");
  assert.equal(flat(lengthLine(tree)), "Your idea says about 0:30; the film is set to 3:00. Change the length on the Brief step, or keep 3:00. Open Brief");
  await clickRendered(renderedButton(lengthLine(tree), "Open Brief"));
  assert.deepEqual(view.runtime.navigation.at(-1), { method: "push", args: ["/projects/film-length-180?stage=brief"] }, "the existing Open Brief request");
  assert.equal(view.state.posts.length, 0, "nothing is written: the Brief step's own Length is the only writer");
});
test("a film set to the idea's length shows no length line", async context => {
  const { tree } = await lengthFilm(context, "film-length-30", EVAL_BRIEF, 30);
  assert.equal(lengthLine(tree), undefined, "the film set to the idea's length shows nothing");
});
test("an idea that states no length shows no length line", async context => {
  const { tree } = await lengthFilm(context, "film-length-none", "Bandwidth walks to the jetty at dawn.", 180);
  assert.equal(lengthLine(tree), undefined);
});

test("the empty conversation drafts straight from the typed idea and says honestly that the writer is working", async context => {
  let release;
  const held = new Promise(resolve => { release = resolve; });
  const view = await mounted(context, { id: "film-empty", initial: snapshot([]),
    post: async (body, state) => { await held; return answer(body, state, () => reply("story-error", "The Director’s story writer (the local language model) is offline right now, so no story was drafted. Your idea is saved in this conversation; press Draft again once the model is running.", { source: "system" })); } });
  let tree = view.draw();
  assert.match(flat(tree), /Start your film with an idea/);
  assert.equal(renderedButton(tree, "✦ Draft the story from this").props.disabled, true, "nothing to draft until the artist types");
  composer(tree).props.onChange({ target: { value: `  ${IDEA}  ` } });
  tree = view.draw();
  const pressed = clickRendered(renderedButton(tree, "✦ Draft the story from this"));
  tree = await view.until(tree => flat(tree).includes("Writing your story draft"));
  assert.match(flat(tree), /takes about a minute\. Nothing is saved until you choose to use it/);
  assert.deepEqual({ text: view.state.posts[0].text, command: view.state.posts[0].command }, { text: IDEA, command: { kind: "propose-story", sourceSha: SHA, note: IDEA } },
    "the typed idea is both the recorded turn and the note");
  release(); await pressed;
  tree = await view.until(tree => flat(tree).includes("offline right now"));
  assert.ok(flat(tree).includes(IDEA), "the idea stays in the conversation when drafting fails");
  assert.equal(buttons(tree, "✦ Draft the story from this").length, 1, "the newest reply still offers the draft");
});

const BRIEF = "A courier crosses a flooded city to deliver a song.";
const BRIEF_STARTER = { version: 1, reflection: "You want a short film about a courier crossing a flooded city to deliver a song.",
  questions: [{ question: "Who is the song for?", options: ["Someone she lost", "A stranger"] }], actions: ["draft-story", "run-film-notes", "open-look"] };

test("the Start-page idea opens the conversation once as the artist's first turn, and the first reply offers the brief draft", async context => {
  let release;
  const held = new Promise(resolve => { release = resolve; });
  const view = await mounted(context, { id: "film-brief", project: filmProject("film-brief", { brief: BRIEF }), initial: snapshot([]),
    post: async (body, state) => {
      if (body.startingIdea) { await held; return answer(body, state, () => starterReply("opening-reply", BRIEF_STARTER)); }
      return answer(body, state, () => reply(`r-${body.requestId}`, "Story draft follows.", { source: "system" }));
    } });
  let tree = await view.until(() => view.state.posts.length === 1);
  assert.deepEqual(view.state.posts[0], { text: BRIEF, shotId: null, requestId: "start-idea-film-brief", startingIdea: true },
    "no typing twice: the brief is sent as the artist's first turn by its one stable request, with no command");
  tree = await view.until(tree => flat(tree).includes("your idea from Start a piece"));
  assert.ok(flat(tree).includes(BRIEF));
  assert.doesNotMatch(flat(tree), /Start your film from your brief/, "the empty-conversation offer gives way to the opening turn");
  release();
  tree = await view.until(tree => flat(tree).includes(BRIEF_STARTER.reflection) && enabled(tree, "✦ Draft the story from your brief"));
  assert.match(flat(bubble(tree, "user-start-idea-film-brief")), /^You · your idea from Start a piece/);
  assert.equal(view.state.posts.length, 1, "the opening is sent once");
  await clickRendered(buttons(tree, "✦ Draft the story from your brief")[0]);
  assert.deepEqual({ text: view.state.posts[1].text, command: view.state.posts[1].command },
    { text: DIRECTOR_DRAFT_BRIEF_TEXT, command: { kind: "propose-story", sourceSha: SHA, note: BRIEF } }, "the brief is the note, once, not repeated by its turn");
});

test("if the opening cannot be sent, the empty conversation offers Retry and still drafts from the brief", async context => {
  const view = await mounted(context, { id: "film-lost", project: filmProject("film-lost", { brief: BRIEF }), initial: snapshot([]),
    post: (body, state) => {
      if (body.startingIdea) throw new TypeError("Connection lost");
      return answer(body, state, () => reply(`r-${body.requestId}`, "Story draft follows.", { source: "system" }));
    } });
  let tree = await view.until(tree => enabled(tree, "Try again") && flat(tree).includes("Start your film from your brief"));
  await clickRendered(renderedButton(tree, "Refresh conversation"));
  tree = await view.until(tree => enabled(tree, "✦ Draft the story from your brief"));
  assert.equal(view.state.posts.length, 1, "the opening is not re-sent by itself");
  await clickRendered(buttons(tree, "✦ Draft the story from your brief")[0]);
  assert.deepEqual({ text: view.state.posts[1].text, command: view.state.posts[1].command },
    { text: DIRECTOR_DRAFT_BRIEF_TEXT, command: { kind: "propose-story", sourceSha: SHA, note: BRIEF } });
});

test("a reload of a started conversation never sends the Start-page idea again", async context => {
  const opening = { ...user("idea", BRIEF), conversation: { kind: "reply", source: "artist", startingIdea: "brief" } };
  const view = await mounted(context, { id: "film-reload", project: filmProject("film-reload", { brief: BRIEF }), initial: snapshot([opening, starterReply("r1", BRIEF_STARTER)]) });
  await view.until(tree => flat(tree).includes(BRIEF_STARTER.reflection));
  for (let tick = 0; tick < 5; tick++) await view.until(() => true);
  assert.equal(view.state.posts.length, 0);
});

test("with the Director offline the opening shows the idea and a Retry, not an error wall", async context => {
  const view = await mounted(context, { id: "film-offline", project: filmProject("film-offline", { brief: BRIEF }), initial: snapshot([]),
    post: (body, state) => {
      const response = answer(body, state, () => reply("offline-reply", "The Director’s language model is offline right now, so I can’t reply to your idea yet. Your words are saved in this conversation.",
        { starter: { version: 1, reflection: null, questions: [] }, reading: { mode: "creative", sources: [], timings: {}, modelInvoked: false, status: "failed", error: "The conversational model is offline.", validation: [] } }));
      state.snapshot = { ...state.snapshot, state: { ...state.snapshot.state, execution: { requestId: body.requestId, requestLedgerId: "ledger", attempt: 1, phase: "failed", startedAt: at(), updatedAt: at(),
        userMessageId: `user-${body.requestId}`, assistantMessageId: "offline-reply", roomPassId: null, model: null, answerPieces: 0, answerChars: 0, answerPreview: "",
        error: "The conversational model is offline.", retryable: true, input: body } } };
      return response;
    } });
  const tree = await view.until(tree => flat(tree).includes("offline right now") && enabled(tree, "Try again"));
  assert.ok(flat(bubble(tree, "user-start-idea-film-offline")).includes(BRIEF), "the idea stays shown");
  const offline = bubble(tree, "offline-reply");
  assert.match(flat(offline), /Your idea is saved/);
  assert.doesNotMatch(offline.props.children.props.className, /danger/, "a pause, not an error wall");
  assert.equal(buttons(tree, "✦ Draft the story from your brief").length, 1, "drafting from the brief stays one press away");
  await clickRendered(buttons(tree, "Try again")[0]);
  assert.deepEqual({ ...view.state.posts[1], requestId: undefined }, { text: BRIEF, shotId: null, startingIdea: true, retry: true, requestId: undefined });
  assert.equal(view.state.posts[1].requestId, "start-idea-film-offline", "retry repeats the same recorded request");
});

test("a first reply's next steps are buttons for existing requests only, and run nothing beyond them", async context => {
  const opening = { ...user("idea", BRIEF), conversation: { kind: "reply", source: "artist", startingIdea: "brief" } };
  const recorded = { ...BRIEF_STARTER, actions: ["open-look", "run-film-notes", "draft-story"] };
  const view = await mounted(context, { id: "film-steps", project: filmProject("film-steps", { brief: BRIEF }), initial: snapshot([opening, starterReply("r1", recorded)]),
    run: () => Response.json({ planningJobId: "isolated-notes-job" }, { status: 202 }) });
  let tree = view.draw();
  const steps = renderedNodes(bubble(tree, "r1"), node => node.props["aria-label"] === "Next steps")[0];
  assert.deepEqual(renderedNodes(steps, node => node.type === "button").map(flat), ["Open Look", "Run Film notes from your brief"],
    "the Draft step is the reply's own primary button, not repeated");
  await clickRendered(renderedButton(steps, "Open Look"));
  assert.deepEqual(view.runtime.navigation.at(-1), { method: "push", args: ["/projects/film-steps?stage=look"] });
  tree = await view.until(tree => enabled(tree, "Run Film notes from your brief"));
  await clickRendered(buttons(tree, "Run Film notes from your brief")[0]);
  assert.deepEqual(view.state.runs, [{ path: "/api/projects/film-steps/planning/film-notes/run", method: "POST", body: { key: "" } }],
    "the Brief stage card's own Run request, once");
  await view.until(tree => flat(tree).includes("Film notes is queued from your brief"));
  assert.equal(view.state.posts.length, 0, "no conversation command, acceptance or adoption was sent");
});

test("a next step this Film cannot take is not offered", async context => {
  const plain = await mounted(context, { id: "film-no-brief", initial: snapshot([user("u1", IDEA), starterReply("r2", { ...STARTER, actions: ["run-film-notes", "open-references"] })]) });
  assert.deepEqual(renderedNodes(plain.draw(), node => node.props["aria-label"] === "Next steps").flatMap(node => renderedNodes(node, row => row.type === "button")).map(flat), ["Open References"],
    "Film notes need words, so with no brief that step is not a button");
});

test("the story card adopts, changes or freshly retakes the draft only by explicit presses, and marks library-cast assets", async context => {
  const content = { title: "The Deep Artifact", outline: "Bandwidth and Kestrel Vane descend into the Matrix Underworld.",
    characters: [{ name: "Bandwidth", role: "explorer", design: "She leads the descent.", libraryId: "bandwidth-record" }, { name: "Kestrel Vane", role: "guide", design: "An archivist." }],
    locations: [{ name: "Matrix Underworld", description: "Below.", libraryId: "underworld-record" }, { name: "Artifact Vault", description: "Glass." }] };
  const proposal = { binding: { projectId: "film-story", messageId: "story-1", revision: 1, contentSha: "b".repeat(64), sourceSha: SHA }, content, roomPassId: "room" };
  const view = await mounted(context, { id: "film-story", initial: snapshot([user("u1", IDEA), reply("story-1", `${content.title}\n\n${content.outline}`, { story: proposal })],
    { ...emptyStory, proposal }), post: (body, state) => answer(body, state, () => reply(`r-${body.requestId}`, "Recorded.", { source: "system" })) });
  let tree = view.draw();
  const card = () => renderedNodes(view.draw(), node => node.props["aria-label"] === "Story proposal review")[0];
  assert.equal(flat(card()).split("from your library").length - 1, 2, "both library-cast assets are marked");
  assert.equal(buttons(tree, "✦ Draft the story from this").length, 0, "the newest reply is the draft itself; its card holds the next presses");
  await clickRendered(renderedButton(card(), "✦ Fresh take"));
  assert.deepEqual({ text: view.state.posts[0].text, command: view.state.posts[0].command }, { text: DIRECTOR_FRESH_TAKE_TEXT, command: { kind: "propose-story", sourceSha: SHA, note: IDEA } });
  await view.until(tree => flat(tree).includes("Recorded.") && enabled(tree, "✦ Fresh take"));
  renderedNodes(card(), node => node.props["aria-label"] === "Story revision request")[0].props.onChange({ target: { value: "Make the vault older." } });
  await view.until(tree => enabled(tree, "Revise this story"));
  await clickRendered(renderedButton(card(), "Revise this story"));
  assert.deepEqual(view.state.posts[1].command, { kind: "revise-story", binding: proposal.binding, note: "Make the vault older." });
  await view.until(tree => flat(tree).split("Recorded.").length - 1 === 2 && enabled(tree, "Adopt story and start Film Notes"));
  await clickRendered(renderedButton(card(), "Adopt story and start Film Notes"));
  assert.deepEqual(view.state.posts[2].command, { kind: "adopt-story", binding: proposal.binding });
  assert.equal(view.state.posts.length, 3, "every request was one explicit press");
});

/* Story-identity U3 (2026-11-23): adopting empties the brief; the card says so before the press, only when there is one. */
const DAWN = { title: "Dawn Walk", outline: "Bandwidth walks from the Stone Farmhouse to the jetty at the lake.", characters: [],
  locations: [{ name: "Stone Farmhouse", description: "A farmhouse of grey stone." }] };
async function dawnCard(context, id, fields) {
  const proposal = { binding: { projectId: id, messageId: `${id}-story`, revision: 1, contentSha: "b".repeat(64), sourceSha: SHA }, content: DAWN, roomPassId: "room" };
  const view = await mounted(context, { id, project: filmProject(id, fields), initial: snapshot([user(`${id}-u`, IDEA), reply(`${id}-story`, DAWN.outline, { story: proposal })], { ...emptyStory, proposal }) });
  return flat(renderedNodes(view.draw(), node => node.props["aria-label"] === "Story proposal review")[0]);
}
test("a Film with a brief is told on the story card, before Adopt, that adopting replaces the brief and keeps its words", async context => {
  assert.match(await dawnCard(context, "film-briefed", { brief: BRIEF }), /Adopting saves this exact story as the film’s story in place of your brief; your brief’s words are kept with the adoption\./);
});
test("a Film without a brief hears nothing about one on the story card", async context => {
  const card = await dawnCard(context, "film-unbriefed", {});
  assert.match(card, /Saves this exact outline\./);
  assert.doesNotMatch(card, /brief/i);
});

test("a Film with a story keeps the established conversation without starter actions", async context => {
  const view = await mounted(context, { id: "film-told", project: filmProject("film-told", { treatment: "Zero waits at the rail." }),
    initial: snapshot([user("u1", IDEA), starterReply("r1")], emptyStory) });
  const tree = view.draw();
  assert.doesNotMatch(flat(tree), /Start your film/);
  assert.equal(buttons(tree, "✦ Draft the story from this").length, 0);
  assert.equal(buttons(tree, "Neon and humming").length, 0, "a recorded first reply reads as history once the Film has a story");
  assert.ok(flat(bubble(tree, "r1")).includes("Neon and humming · Rusty and quiet"));
});

test("an empty conversation on a Film with a story keeps its established introduction", async context => {
  const empty = await mounted(context, { id: "film-old-empty", project: filmProject("film-old-empty", { treatment: "Zero waits at the rail." }), initial: snapshot([]) });
  assert.match(flat(empty.draw()), /Tell the Director about your story, or answer its current question/);
  assert.equal(buttons(empty.draw(), "✦ Draft the story from this").length, 0);
});

test("conversation text renders as safe markdown: React elements only, http(s) links only, unknown syntax literal", async context => {
  const text = "## Next\n\n**Proposed Action:** choose a *look*.\n\n- Open `Look`\n- Read [the guide](https://example.com/guide)\n\n1. First\n2. Second\n\n[bad](javascript:alert(1)) <b>raw</b> > quote";
  const view = await mounted(context, { id: "film-markdown", project: filmProject("film-markdown", { treatment: "A story." }),
    initial: snapshot([user("u1", "Make it **bold**"), reply("md", text)]) });
  const tree = view.draw(), node = bubble(tree, "md"), of = type => renderedNodes(node, row => row.type === type);
  assert.deepEqual(of("strong").map(flat), ["Proposed Action:"]);
  assert.deepEqual(of("em").map(flat), ["look"]);
  assert.deepEqual(of("code").map(flat), ["Look"]);
  assert.deepEqual(of("ul").flatMap(list => renderedNodes(list, row => row.type === "li")).map(flat), ["Open Look", "Read the guide"]);
  assert.deepEqual(of("ol").flatMap(list => renderedNodes(list, row => row.type === "li")).map(flat), ["First", "Second"]);
  const heading = renderedNodes(node, row => row.props.role === "heading")[0];
  assert.equal(flat(heading), "Next"); assert.equal(heading.props["aria-level"], 2);
  assert.deepEqual(of("a").map(link => [link.props.href, link.props.target, link.props.rel]), [["https://example.com/guide", "_blank", "noopener noreferrer"]], "only the http(s) link is a link");
  assert.ok(flat(node).includes("[bad](javascript:alert(1)) <b>raw</b> > quote"), "unsafe and unknown syntax stays literal text");
  assert.equal(renderedNodes(tree, row => "dangerouslySetInnerHTML" in row.props).length, 0, "no HTML string is ever rendered");
  assert.deepEqual(renderedNodes(bubble(tree, "u1"), row => row.type === "strong").map(flat), ["bold"], "the artist's text renders the same way");
});

/*
 * A REPLY WRITTEN WHILE A STORY DRAFT WAITED (wave 2 corr-8, 2026-11-24): it says the draft is unchanged, offers no
 * "Draft the story from this", and its own press revises the waiting draft with the artist's words just before it.
 */
test("a reply written while a draft waited revises that draft with the artist's exact words, on its own press", async context => {
  const binding = { projectId: "film-draft-reply", messageId: "draft-1", revision: 1, contentSha: SHA, sourceSha: SHA };
  const content = { title: "Still Water", outline: "She walks to the jetty. She stops.", characters: [{ name: "Bandwidth", role: "walks", design: "x" }],
    locations: [{ name: "Stone Farmhouse", description: "A farmhouse." }, { name: "Lake Jetty", description: "A jetty." }] };
  const proposal = { binding, content, roomPassId: null };
  const words = "She should feel calmer at the water.";
  const waited = { version: 1, reflection: "You want her calmer at the water.", questions: [STARTER.questions[0]], draftRevision: { binding } };
  const view = await mounted(context, { id: "film-draft-reply", project: filmProject("film-draft-reply", { brief: IDEA }),
    initial: snapshot([user("u1", IDEA), reply("draft-1", "Draft 1.", { story: proposal }), user("u2", words),
      reply("r2", `Story draft 1 is unchanged.\n\n${waited.reflection}`, { starter: waited })], { ...emptyStory, proposal }),
    post: (body, state) => answer(body, state, () => reply(`r-${body.requestId}`, "Revising draft 1.")) });
  const tree = await view.until(tree => enabled(tree, "Revise draft 1 with these words"));
  const said = flat(bubble(tree, "r2"));
  assert.match(said, /Story draft 1 is unchanged\. .*To change it with these words, press “Revise draft 1 with these words”\./s);
  assert.equal(buttons(bubble(tree, "r2"), "✦ Draft the story from this").length, 0, "no new draft is offered while one waits");
  await clickRendered(buttons(tree, "Revise draft 1 with these words")[0]);
  const sent = view.state.posts.at(-1);
  assert.deepEqual({ command: sent.command, replyToMessageId: sent.replyToMessageId }, { command: { kind: "revise-story", binding, note: words }, replyToMessageId: "draft-1" },
    "the waiting draft's own revise command, with the turn's exact words");
});

test("a take proposal's Authorize button sends the owner's sentence with that exact proposal's binding, and shows its seed", async context => {
  const proposal = { shotId: "s11", proposalSha: SHA, source: { execution: { seed: 1624006871 } }, seedChoice: { choice: "variation", seed: 1624006871, previousSeed: 1540276421 } };
  const view = await mounted(context, { id: "film-take", project: filmProject("film-take"),
    initial: snapshot([user("u1", "Try another take."), reply("p1", "Proposed Shot 11: one new Run.", { source: "system", motionTestProposal: proposal })]),
    post: (body, state) => answer(body, state, () => reply(`r-${body.requestId}`, "The single authorized motion test for Shot 11 is recorded.", { source: "system" })) });
  const tree = await view.until(tree => enabled(tree, "Authorize this one Run"));
  assert.match(flat(bubble(tree, "p1")), /Seed 1624006871; nothing renders until you press\./);
  assert.equal(view.state.posts.length, 0, "showing the proposal sends nothing");
  await clickRendered(buttons(tree, "Authorize this one Run")[0]);
  const sent = view.state.posts.at(-1);
  assert.deepEqual({ text: sent.text, shotId: sent.shotId, motionTest: sent.motionTest },
    { text: "Authorize one run for this proposed motion test.", shotId: "s11", motionTest: { messageId: "p1", proposalSha: SHA, shotId: "s11" } });
  assert.equal(typeof sent.requestId, "string");
});

test("r12 review: a re-presented take card authorizes ITSELF, the newest proposal the owner accepts", async context => {
  const proposal = { shotId: "s11", proposalSha: SHA, source: { execution: { seed: 7 } }, seedChoice: { choice: "variation", seed: 7, previousSeed: 5 } };
  const view = await mounted(context, { id: "film-take-again", project: filmProject("film-take-again"),
    initial: snapshot([user("u1", "Try another take."), reply("p1", "Proposed Shot 11.", { source: "system", motionTestProposal: proposal }),
      user("u2", "Yep, go for it."), reply("p2", "Here is the take I proposed.", { source: "system", motionTestProposal: proposal, motionTestProposalOf: "p1" })]),
    post: (body, state) => answer(body, state, () => reply(`r-${body.requestId}`, "Recorded.", { source: "system" })) });
  const tree = await view.until(tree => buttons(bubble(tree, "p2"), "Authorize this one Run").length === 1);
  await clickRendered(buttons(bubble(tree, "p2"), "Authorize this one Run")[0]);
  assert.equal(view.state.posts.at(-1).motionTest.messageId, "p2");
});

test("a semantic proposal card's button sends its exact command and press; an earlier or used card shows no button", async context => {
  const command = { kind: "create-film", name: "Coming Home", targetSeconds: 120 };
  const card = sha => ({ version: 1, kind: "create-film", command, commandSha: sha, title: "Create the film “Coming Home”",
    lines: ["A separate new film project.", "Nothing is generated."], button: "Create “Coming Home”", roomPassId: null });
  const view = await mounted(context, { id: "film-semantic", project: filmProject("film-semantic"),
    initial: snapshot([user("u1", "Make a new two-minute film called Coming Home."), reply("c1", "I can do this for you.", { source: "system", semanticProposal: card("b".repeat(64)) }),
      user("u2", "yes"), reply("c2", "Here is the card again.", { source: "system", semanticProposal: card(SHA) })]),
    /* As the route records it: the artist's turn carries the press. */
    post: (body, state) => {
      const userMessage = { ...user(`user-${body.requestId}`, body.text), conversation: { kind: "reply", source: "artist", semanticPress: body.semanticPress } };
      state.snapshot = { ...state.snapshot, messages: [...state.snapshot.messages, userMessage, reply(`r-${body.requestId}`, "Created.", { source: "system" })] };
      return Response.json({ userMessage, assistantMessage: state.snapshot.messages.at(-1), conversation: state.snapshot });
    } });
  const tree = await view.until(tree => buttons(bubble(tree, "c2"), "Create “Coming Home”").length === 1);
  assert.equal(buttons(bubble(tree, "c1"), "Create “Coming Home”").length, 0, "the replaced card shows no button");
  assert.match(flat(bubble(tree, "c1")), /Earlier card: replaced by a newer one or already used\./);
  assert.match(flat(bubble(tree, "c2")), /A separate new film project\.\s*Nothing is generated\./);
  assert.equal(view.state.posts.length, 0, "showing the card sends nothing");
  await clickRendered(buttons(bubble(tree, "c2"), "Create “Coming Home”")[0]);
  const sent = view.state.posts.at(-1);
  assert.deepEqual({ text: sent.text, command: sent.command, semanticPress: sent.semanticPress },
    { text: "Create “Coming Home”", command, semanticPress: { proposalMessageId: "c2", commandSha: SHA } });
  assert.equal(typeof sent.requestId, "string");
  /* Once the artist's turn records the press, the card has no button. */
  const after = await view.until(tree => buttons(bubble(tree, "c2"), "Create “Coming Home”").length === 0);
  assert.match(flat(bubble(after, "c2")), /Earlier card/);
});
