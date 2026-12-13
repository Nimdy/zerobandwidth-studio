/**
 * A TYPED STORY REQUEST READS THE BRIEF (2026-11-24).
 *
 * The blind A/B of 2026-11-24 found that "Propose a story for this film.", typed on a Film with a brief, reached the
 * story writer as the whole note: the writer never read the brief and invented another film (Virellis, Veyra, Veridian
 * Vale), while the Draft the story press sent the brief. A typed request now sends what the press sends: the brief, then
 * the artist's idea turns, and its own words verbatim when it carries an idea. Nothing else enters the note. Driven
 * through the real route with the brain faked at its HTTP boundary, reading the note the story writer was sent.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.BRAIN_URL = "http://brain.test";

const store = await import("@/lib/projects/store");
const { appendDirectorMessage } = await import("@/lib/projects/director");
const { POST, GET } = await import("@/app/api/projects/[projectId]/director/route");
const { typedDirectorStoryCommand } = await import("@/lib/director/story-development-server");
const { directorStartingIdea, directorTypedStoryNote, directorTypedStoryRequest, DIRECTOR_STORY_NOTE_MAX_CHARS } = await import("@/lib/director/first-conversation");

const BRIEF = "A keeper's daughter rows out from Gull Point Light at dawn to the Grey Wreck on the sandbar, and waits for the tide to turn.";
const BARE = "Propose a story for this film.";
const WITH_IDEA = "Propose a story about a lighthouse keeper who hears the sea sing.";
const STORY = { title: "Low Tide", outline: "She rows from Gull Point Light to the Grey Wreck at dawn and waits there as the tide turns.", characters: [],
  locations: [{ name: "Gull Point Light", description: "A white lighthouse on a rocky point." }, { name: "Grey Wreck", description: "A wreck on the sandbar." }] };

/** The brain at its HTTP boundary: every completion's messages are kept, and the story writer gets a valid draft. */
function brain(context) {
  const seen = { completions: [] };
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const href = String(url);
    if (href.startsWith("http://127.0.0.1:8188/")) return new Response("Fixture inventory unavailable", { status: 503 });
    assert.ok(href.startsWith("http://brain.test/"), `only the brain may be reached, not ${href}`);
    if (href.endsWith("/health")) return Response.json({ status: "ok" });
    if (href.endsWith("/props")) return Response.json({ default_generation_settings: { n_ctx: 16_384 }, model_path: "/models/fixture-chat-4b.gguf" });
    if (href.endsWith("/tokenize")) return Response.json({ tokens: new Array(Math.ceil(JSON.parse(init.body).content.length / 4)).fill(1) });
    if (href.endsWith("/v1/chat/completions")) { seen.completions.push(JSON.parse(init.body)); return Response.json({ choices: [{ message: { content: JSON.stringify(STORY) } }] }); }
    throw new Error(`unexpected brain request ${href}`);
  });
  return seen;
}
const post = (body) => new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

async function film(brief) {
  const created = await store.createProject({ name: `Typed story ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  if (brief) await store.updateProject(created.id, { brief });
  return created.id;
}
/** Types `text` into the Film's conversation; returns the note the story writer read, and the route's answer. */
async function typed(context, projectId, text) {
  const seen = brain(context);
  const result = await (await POST(post({ text, shotId: null, requestId: `typed-${randomUUID()}` }), { params: Promise.resolve({ projectId }) })).json();
  context.mock.restoreAll();
  assert.equal(seen.completions.length, 1, `${text}: one story-writer call (${JSON.stringify(result.error ?? null)})`);
  const messages = seen.completions[0].messages;
  assert.match(messages[0].content, /Propose an original fictional film story/, "the story writer's call");
  assert.equal(messages.length, 2, "its system prompt and one note, nothing else");
  assert.ok(result.assistantMessage.conversation.story, "a draft is proposed");
  assert.equal(result.userMessage.text, text, "the artist's turn is recorded as typed");
  return { note: messages[1].content, result };
}

test("typed on a Film with a brief, the bare request reaches the story writer with the brief, as the Draft press sends it", async (context) => {
  const projectId = await film(BRIEF);
  const { note } = await typed(context, projectId, BARE);
  assert.equal(note, BRIEF);
});

test("typed with an idea of its own, the request reaches the writer with the brief and then its words verbatim", async (context) => {
  const projectId = await film(BRIEF);
  const { note } = await typed(context, projectId, WITH_IDEA);
  assert.equal(note, `${BRIEF}\n\n${WITH_IDEA}`);
});

test("the artist's earlier idea turns come between the brief and the request, and a records question stays out, as in the press", async (context) => {
  const projectId = await film(BRIEF);
  // Earlier turns, a minute apart and before the typed request.
  const at = (minutes) => new Date(Date.now() - (10 - minutes) * 60_000).toISOString();
  const row = (ts, role, text, conversation) => appendDirectorMessage(projectId, { role, shotId: null, shotLabel: null, text, conversation, ...(role === "assistant" ? { action: "reply" } : {}) },
    undefined, { id: randomUUID(), ts });
  await row(at(1), "user", "Make the morning misty.", { kind: "reply", source: "artist" });
  await row(at(2), "assistant", "Misty it is.", { kind: "reply", source: "advisor" });
  await row(at(3), "user", "What is the target length of this film in seconds?", { kind: "reply", source: "artist" });
  await row(at(4), "assistant", "From the current project records: 30 seconds.", { kind: "reply", source: "system",
    reading: { mode: "records", answeredFrom: "records", sources: [], timings: {}, modelInvoked: false, validation: [], status: "completed" } });
  const { note } = await typed(context, projectId, WITH_IDEA);
  assert.equal(note, `${BRIEF}\n\nMake the morning misty.\n\n${WITH_IDEA}`);
});

test("a Film with no brief behaves as before: the typed words are the note", async (context) => {
  for (const text of [BARE, WITH_IDEA]) {
    const projectId = await film("");
    const { note } = await typed(context, projectId, text);
    assert.equal(note, text);
  }
});

test("past the first conversation the note is the brief and the request's own words; a request that cannot fit is refused, not cut", () => {
  const project = { kind: "visual", song: null, brief: BRIEF, treatment: "", shots: [{ id: "s1" }], storyboardBoard: null, directorStoryAdoption: null };
  const turns = [{ id: "u", ts: "2026-11-24T10:00:01.000Z", role: "user", text: "Make the morning misty.", conversation: { kind: "reply", source: "artist" } }];
  assert.deepEqual(directorTypedStoryNote(project, turns, null, null), { note: BRIEF }, "no first conversation, so no idea turns");
  assert.deepEqual(directorTypedStoryNote(project, turns, null, WITH_IDEA), { note: `${BRIEF}\n\n${WITH_IDEA}` });
  assert.equal(directorTypedStoryNote({ ...project, brief: " " }, turns, null, WITH_IDEA), null, "no brief: the caller keeps the typed words");
  const long = { ...project, shots: [], brief: "w".repeat(DIRECTOR_STORY_NOTE_MAX_CHARS - 10) };
  assert.deepEqual(directorTypedStoryNote(long, [], null, WITH_IDEA), { note: null }, "the request's words are never dropped to make room");
  const reading = { sourceSha: "a".repeat(64), proposal: null, adoption: null, adoptedProposal: null, stale: false };
  assert.throws(() => typedDirectorStoryCommand(WITH_IDEA, reading, undefined, { project: long, messages: [], state: null }), /longer than the story writer's 4,000-character limit/);
  // Without the conversation (the probe harness's path predicate), the parser still names the same command.
  assert.equal(typedDirectorStoryCommand(BARE, reading)?.kind, "propose-story");
});

/*
 * REVIEW OF 4b60f434 (2026-11-24), 1: an earlier bare request counted as an idea turn, so a second typed request, every
 * later Draft press and every Fresh take carried "Propose a story for this film.", the sentence the A/B blamed for the
 * invented films. A bare request is an action, like the press's own words; a request with words of its own stays.
 */
test("an earlier bare request reaches no later note: not a second typed request, not the press; one with words of its own does", async (context) => {
  const projectId = await film(BRIEF), ctx = { params: Promise.resolve({ projectId }) };
  /** The Draft press's note on the conversation as the panel reads it (GET), the same function the panel calls. */
  const press = async () => {
    const read = await (await GET(new Request("http://sandbox/director"), ctx)).json();
    return directorStartingIdea(await store.getProjectReadOnly(projectId), read.messages, read.state);
  };
  assert.equal((await typed(context, projectId, BARE)).note, BRIEF);
  assert.deepEqual(await press(), { text: BRIEF, source: "brief", omitted: 0 }, "a press after a bare typed request sends the brief alone");
  assert.equal((await typed(context, projectId, "Please, could you write me a story from my brief?")).note, BRIEF, "nor does a second, bare one");
  assert.equal((await typed(context, projectId, WITH_IDEA)).note, `${BRIEF}\n\n${WITH_IDEA}`);
  assert.deepEqual(await press(), { text: `${BRIEF}\n\n${WITH_IDEA}`, source: "conversation", omitted: 0 },
    "the earlier request that carried words is the artist's history and stays");
  assert.equal((await typed(context, projectId, BARE)).note, `${BRIEF}\n\n${WITH_IDEA}`);
});

/*
 * REVIEW OF 4b60f434, 2: the request pattern takes the words between the verb and "story" (new, original, short,
 * short-film, film, N-second, N-minute), and the first fix read them as part of a bare request, so "Write me a 20-second
 * story" reached the writer as the brief alone. Only courtesy and a reference to this film or its brief are bare.
 */
const QUALIFIED = ["Write me a 20-second story", "Write me a 10 minute story", "Please write me a 2-minute film story", "Write a short story",
  "Create a short-film story", "Propose a new original story", "Propose a story about the movie"];
test("a qualifier is the artist's own words: each qualified request goes to the writer verbatim after the brief", async (context) => {
  const reading = { sourceSha: "a".repeat(64), proposal: null, adoption: null, adoptedProposal: null, stale: false };
  const project = { kind: "visual", song: null, brief: BRIEF, treatment: "", shots: [], storyboardBoard: null, directorStoryAdoption: null };
  for (const text of QUALIFIED) {
    assert.deepEqual(directorTypedStoryRequest(text), { bare: false }, text);
    assert.deepEqual(typedDirectorStoryCommand(text, reading, undefined, { project, messages: [], state: null }),
      { kind: "propose-story", sourceSha: reading.sourceSha, note: `${BRIEF}\n\n${text}` }, text);
  }
  for (const text of [BARE, "Propose a story.", "Write me a story, please.", "Can you write me a story from my brief?", "Could you propose a storyline based on my idea?",
    "Create the story for the film!", "As the simulated filmmaker, propose a story for this film."]) {
    assert.deepEqual(directorTypedStoryRequest(text), { bare: true }, text);
  }
  for (const text of ["Do not propose a story yet.", "Which story did you write?", "Hello. What can you help me with on this film?"]) assert.equal(directorTypedStoryRequest(text), null, text);
  // And through the route, as an artist types it.
  assert.equal((await typed(context, await film(BRIEF), "Propose a new original story.")).note, `${BRIEF}\n\nPropose a new original story.`);
});
