/**
 * THE PROBE'S STORY PRESS IS THE PRODUCT'S STORY PRESS (2026-11-24).
 *
 * The blind A/B of 2026-11-24 found every story the P probe asked for ignored the film's brief and invented another
 * (Virellis, Veyra, Veridian Vale), in both arms: the probe typed "Propose a story for this film.", and the story
 * writer read that sentence as the whole note. The product's Draft the story press sends the brief. So here the real
 * DirectorChat is mounted on the conversation the probe meets on P0, its own button is pressed with HTTP intercepted,
 * and the harness's body for the same state must equal what the product posted, field for field (the request id is
 * each one's own). No model, story owner or route runs.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject } from "./helpers.mjs";
import { DIRECTOR_DRAFT_STORY_TEXT, directorStarterText } from "@/lib/director/first-conversation";
import { readDirectorStory } from "@/lib/director/story-development-server";
import { PROBES_CURRENT, assertProbeSafe, loadProbeSet, loadRoutePredicates, probeBody, probeRequest } from "../scripts/director-probes.mjs";

const predicates = await loadRoutePredicates();
const set = loadProbeSet(PROBES_CURRENT);
const probe = set.probes.find((row) => row.id === "P0-P-propose");
const BRIEF = set.projects.P0.create.brief;
const TYPED = "Propose a story for this film.";

let clock = 0;
const at = () => new Date(Date.parse("2026-11-24T10:00:00.000Z") + (++clock) * 1000).toISOString();
const flat = (tree) => renderedText(tree).replace(/\s+/g, " ").trim();
const user = (id, text, conversation = {}) => ({ id, ts: at(), role: "user", shotId: null, shotLabel: null, text, conversation: { kind: "reply", source: "artist", ...conversation } });
const reply = (id, text, conversation = {}) => ({ id, ts: at(), role: "assistant", shotId: null, shotLabel: null, text, conversation: { kind: "reply", source: "advisor", ...conversation } });
const STARTER = { version: 1, reflection: "Bandwidth walks from the farmhouse to the jetty at dawn and stops at the water.",
  questions: [{ question: "What does she feel at the water?", options: ["Calm", "Longing"] }], actions: ["draft-story", "run-film-notes", "open-look"] };
const starter = (id) => reply(id, directorStarterText(STARTER), { starter: STARTER });
const records = (id, text) => reply(id, `From the current project records:\n\n${text}`,
  { source: "system", reading: { mode: "records", answeredFrom: "records", sources: [], timings: {}, modelInvoked: false, validation: [], status: "completed" } });
const askedAndAnswered = (id, text, answer) => [user(`${id}:user`, text), answer(`${id}:assistant`)];

/** P0 as the probe set makes it: an empty Film with the evaluation's brief. */
function p0(id) {
  return { ...mkProject([]), id, name: set.projects.P0.create.name, kind: "visual", song: null, aspect: "16:9", brief: BRIEF, targetDurationSeconds: 180, castPolicy: "single" };
}
/** The GET director body without its project: what the harness reads just before it posts, and what the panel renders. */
async function snapshotFor(project, messages, proposal = null) {
  const story = { ...(await readDirectorStory(project, [])), ...(proposal ? { proposal } : {}) };
  return { messages, question: null, summary: "", state: { planningStages: [], artifacts: [], proofs: [], proofAuthorizations: [], preference: null, error: null, story } };
}

/** P0's conversation when run 1 reaches the press: the Start-page idea, then P0's asks in the set's order. */
function runOneMessages() {
  return [user("open:user", BRIEF, { startingIdea: "brief" }), starter("open:assistant"),
    ...askedAndAnswered("length", "What is the target length of this film in seconds?", (id) => records(id, "The film is set to 3:00.")),
    ...askedAndAnswered("greet", "Hello. What can you help me with on this film?", starter),
    ...askedAndAnswered("next", "What should I do next?", (id) => records(id, "Start with your story.")),
    ...askedAndAnswered("explain", "Explain the current step in plain words.", (id) => records(id, "The Brief step holds your idea."))];
}
function draftOf(project, sourceSha, messageId) {
  const content = { title: "Still Water", outline: "Bandwidth leaves the Stone Farmhouse at dawn and stops at the jetty.", characters: [], locations: [] };
  return { binding: { projectId: project.id, messageId, revision: 1, contentSha: "c".repeat(64), sourceSha }, content, roomPassId: null };
}

function browser(context) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  class Events { constructor(url) { this.url = url; } close() {} }
  Object.defineProperty(globalThis, "EventSource", { configurable: true, writable: true, value: Events });
  context.after(() => { if (original) Object.defineProperty(globalThis, "EventSource", original); else delete globalThis.EventSource; });
  context.mock.method(globalThis, "setInterval", () => 1);
  context.mock.method(globalThis, "clearInterval", () => {});
}
/** The real DirectorChat on this conversation, with HTTP intercepted: every POST is recorded and answered with a plain reply. */
async function mounted(context, project, snapshot) {
  browser(context);
  const state = { snapshot, posts: [] };
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const parsed = new URL(String(url), "http://sandbox");
    if (parsed.pathname.endsWith("/director/proposals")) return Response.json({ proposals: [] });
    if (parsed.pathname.startsWith(`/api/projects/${project.id}/planning/`)) return assert.fail("No planning run may start here");
    if (parsed.pathname === `/api/projects/${project.id}/director`) {
      if ((init.method ?? "GET") === "GET") return Response.json({ ...state.snapshot, project });
      const body = JSON.parse(init.body); state.posts.push(body);
      const userMessage = user(`${body.requestId}:user`, body.text), assistantMessage = reply(`${body.requestId}:assistant`, "Recorded.", { source: "system" });
      state.snapshot = { ...state.snapshot, messages: [...state.snapshot.messages, userMessage, assistantMessage] };
      return Response.json({ userMessage, assistantMessage, conversation: state.snapshot });
    }
    assert.equal(parsed.pathname, `/api/projects/${project.id}`); return Response.json({ project });
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/director/story-review", "@/components/director/use-director-conversation"] });
  context.after(() => runtime.dispose());
  const { DirectorChat } = await runtime.load("@/components/director-chat");
  const draw = () => runtime.render(() => ({ type: DirectorChat, props: { project, selectedShot: null, onClearSelection() {}, onProjectUpdated() {} } }), {});
  async function until(check) {
    for (let tick = 0; tick < 100; tick++) { draw(); await runtime.flushEffects(); const tree = draw(); if (check(tree)) return tree; await new Promise((resolve) => setImmediate(resolve)); }
    assert.fail(`The conversation did not settle: ${flat(draw())}`);
  }
  await until((tree) => !flat(tree).includes("Reading the project conversation") && !flat(tree).includes("Reading current project"));
  return { state, draw, until };
}
const pressable = (tree, label) => tree ? renderedNodes(tree, (node) => node.type === "button" && flat(node) === label && node.props.disabled !== true) : [];
const storyCard = (tree) => renderedNodes(tree, (node) => node.props["aria-label"] === "Story proposal review")[0] ?? null;

/**
 * Presses the product's own button on this conversation, then builds the harness's body for the same state: they must be
 * one request. Returns both, and the harness's press.
 */
async function pressBoth(context, { project, snapshot, label, within = (tree) => tree, precondition = () => {} }) {
  const view = await mounted(context, project, snapshot);
  const tree = await view.until((tree) => pressable(within(tree), label).length === 1);
  precondition(tree);
  await clickRendered(pressable(within(tree), label)[0]);
  assert.equal(view.state.posts.length, 1, "one press, one POST");
  const product = view.state.posts[0];
  const request = probeRequest(set, probe, project, snapshot, predicates);
  const harness = probeBody(probe, request, product.requestId);
  assert.deepEqual(harness, product, "the harness posts exactly what the product's press posts");
  assert.match(harness.requestId, /^[a-zA-Z0-9_-]{1,128}$/);
  assert.equal(assertProbeSafe(probe, request.text, project, snapshot, predicates, request.command).commandKind, "propose-story",
    "and the route's own command parser binds it to the allowlisted command");
  return { product, harness, request };
}

test("on the Start-page idea's reply, the probe's press is the panel's Draft the story from your brief: the brief is the note", async (context) => {
  const project = p0("probe-press-open");
  const snapshot = await snapshotFor(project, [user("open:user", BRIEF, { startingIdea: "brief" }), starter("open:assistant")]);
  const { product, request } = await pressBoth(context, { project, snapshot, label: "✦ Draft the story from your brief" });
  assert.equal(request.press, "draft");
  assert.equal(product.command.note, BRIEF, "the story writer reads the brief");
  assert.equal("shotId" in product, false, "the press sends no shotId");
});

test("when run 1 reaches the press, it is the panel's Draft the story from this: the brief leads, the records questions stay out", async (context) => {
  const project = p0("probe-press-run1");
  const snapshot = await snapshotFor(project, runOneMessages());
  const { product, request } = await pressBoth(context, { project, snapshot, label: "✦ Draft the story from this" });
  assert.equal(request.press, "draft");
  assert.equal(product.text, DIRECTOR_DRAFT_STORY_TEXT);
  assert.equal(product.command.note, `${BRIEF}\n\nHello. What can you help me with on this film?`);
  assert.ok(!product.command.note.includes(TYPED) && !product.command.note.includes("target length"));
});

test("when run 2 reaches the press, the newest reply is run 1's draft and the press is its card's Fresh take: the same note", async (context) => {
  const project = p0("probe-press-run2");
  const sourceSha = (await readDirectorStory(project, [])).sourceSha;
  const proposal = draftOf(project, sourceSha, "draft-1");
  const messages = [...runOneMessages(), user("press:user", DIRECTOR_DRAFT_STORY_TEXT), reply("draft-1", "Still Water", { story: proposal })];
  const snapshot = await snapshotFor(project, messages, proposal);
  const { product, request } = await pressBoth(context, { project, snapshot, label: "✦ Fresh take", within: storyCard,
    precondition: (tree) => assert.equal(pressable(tree, "✦ Draft the story from this").length + pressable(tree, "✦ Draft the story from your brief").length, 0,
      "the newest reply is the draft itself; the panel offers no Draft press on it") });
  assert.equal(request.press, "fresh-take");
  assert.equal(product.command.note, `${BRIEF}\n\nHello. What can you help me with on this film?`, "the press's own words are not idea text");
});

test("with a draft waiting and a newer reply, both presses show and the probe makes the reply's Draft the story, as S2 did", async (context) => {
  const project = p0("probe-press-both");
  const sourceSha = (await readDirectorStory(project, [])).sourceSha;
  const proposal = draftOf(project, sourceSha, "draft-1");
  const messages = [...runOneMessages(), user("press:user", DIRECTOR_DRAFT_STORY_TEXT), reply("draft-1", "Still Water", { story: proposal }),
    ...askedAndAnswered("later", "What should I do next?", (id) => records(id, "Read the draft, then adopt it or ask for a change."))];
  const snapshot = await snapshotFor(project, messages, proposal);
  const { request } = await pressBoth(context, { project, snapshot, label: "✦ Draft the story from this",
    precondition: (tree) => assert.equal(pressable(storyCard(tree), "✦ Fresh take").length, 1, "the card's Fresh take is offered too") });
  assert.equal(request.press, "draft");
});
