/**
 * THE FIRST CONVERSATION OF A NEW FILM (owner live test, 2026-11-16): an idea on
 * an empty Film gets a short structured reply with tap-to-answer options instead
 * of a requirements form; one press drafts the story through the existing
 * propose-story owner; and an idea that names the artist's own library assets
 * casts them instead of refusing them, all the way to asset development, while
 * every earlier proposal still reads and adopts exactly as before. The brain is
 * a fake at its HTTP boundary (route tests) or an injected function (owner
 * tests); nothing here calls a real model, generates media or touches the GPU.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.BRAIN_URL = "http://brain.test";

const store = await import("@/lib/projects/store");
const characterStore = await import("@/lib/projects/character-store");
const locationStore = await import("@/lib/projects/location-store");
const { POST, GET } = await import("@/app/api/projects/[projectId]/director/route");
const { GET: readPasses } = await import("@/app/api/projects/[projectId]/room-passes/route");
const { appendDirectorMessage } = await import("@/lib/projects/director");
const { executeDirectorStoryCommand, readDirectorStory, directorStorySourceSha, parseDirectorStoryContent } = await import("@/lib/director/story-development-server");
const { executeDirectorAssetCommand, readDirectorAssets } = await import("@/lib/director/asset-development-server");
const { currentFilmAdoptedDesigns } = await import("@/lib/projects/planning/film-adopted-design-source-server");
const { filmLookMessages } = await import("@/lib/projects/planning/prompts/film-look");
const { planningSha, planningJsonValue } = await import("@/lib/projects/planning/staleness");
const { planningCastDigest, planningCastableDigest, planningDigestSha } = await import("@/lib/projects/planning/sources");
const { filmLookFixture, filmStyleFixture } = await import("./film-design-fixture.mjs");
const { mkProject } = await import("./helpers.mjs");
const fc = await import("@/lib/director/first-conversation");

const IDEA = "I want to create a short film about bandwidth exploring the Matrix Underworld and discovering the LTX 2.5 Artifact hidden deep within.";
const STARTER = { reflection: "You want a short film where Bandwidth explores the Matrix Underworld and finds a hidden LTX 2.5 Artifact.",
  questions: [{ question: "How should the Underworld feel?", options: ["Neon and humming", "Rusty and quiet", "Dreamlike"] },
    { question: "What does she do with the Artifact?", options: ["Takes it home", "Leaves it hidden"] }], actions: ["draft-story", "open-references"] };
const post = body => new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const ctx = id => ({ params: Promise.resolve({ projectId: id }) });

/** The brain at its HTTP boundary only; hardware listing reads stay read-only and unavailable. */
function fakeBrain(context, { online = true, answer = "", answers = null } = {}) {
  const seen = { completions: [] };
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const href = String(url);
    if (href.startsWith("http://127.0.0.1:8188/")) { assert.equal(init.method ?? "GET", "GET"); return new Response("unavailable", { status: 503 }); }
    assert.ok(href.startsWith("http://brain.test/"), `only the brain may be reached, not ${href}`);
    if (!online) throw new TypeError("fetch failed");
    if (href.endsWith("/health")) return Response.json({ status: "ok" });
    if (href.endsWith("/props")) return Response.json({ default_generation_settings: { n_ctx: 16_384 }, model_path: "/models/fixture-chat-4b.gguf" });
    if (href.endsWith("/tokenize")) return Response.json({ tokens: new Array(Math.ceil(JSON.parse(init.body).content.length / 4)).fill(1) });
    if (href.endsWith("/v1/chat/completions")) { seen.completions.push(JSON.parse(init.body)); return Response.json({ choices: [{ message: { content: answers ? answers[Math.min(seen.completions.length - 1, answers.length - 1)] : answer } }] }); }
    throw new Error(`unexpected brain request ${href}`);
  });
  return seen;
}
async function film(fields = {}) {
  const created = await store.createProject({ name: `Short Film Test ${randomUUID()}`, kind: "visual", castPolicy: "ensemble", targetDurationSeconds: 120 });
  if (Object.keys(fields).length) await store.updateProject(created.id, fields);
  return store.getProjectReadOnly(created.id);
}
/** One library record per name in this file's sandbox: a second "Bandwidth" would make the name ambiguous. */
async function bandwidth() {
  const existing = (await characterStore.listCharacters()).find(row => row.name === "Bandwidth");
  if (existing) return existing;
  const record = await characterStore.createCharacter({ name: "Bandwidth", description: "" });
  await characterStore.updateCharacter(record.id, { castForm: { embodiment: "human", form: "a woman", pronoun: "she" } });
  return characterStore.getCharacter(record.id);
}
async function underworld() {
  return (await locationStore.listLocations()).find(row => row.name === "Matrix Underworld")
    ?? locationStore.createLocation({ name: "Matrix Underworld", description: "A stored underground city." });
}

test("an empty Film's idea gets a plain structured reply with tap-to-answer options, not the production pack", async context => {
  const person = await bandwidth(), p = await film(), before = await store.getProjectReadOnly(p.id);
  const brain = fakeBrain(context, { answer: JSON.stringify(STARTER) });
  const response = await POST(post({ text: IDEA, requestId: randomUUID() }), ctx(p.id));
  assert.equal(response.status, 200);
  const body = await response.json(), starter = { version: 1, ...STARTER };
  assert.deepEqual(body.assistantMessage.conversation.starter, starter, "the options are recorded as structured data, never parsed from prose");
  assert.equal(body.assistantMessage.text, fc.directorStarterText(starter));
  assert.equal(body.userMessage.text, IDEA, "the idea is the artist's recorded turn");
  assert.equal(brain.completions.length, 1);
  const sent = brain.completions[0];
  assert.deepEqual(sent.response_format.schema, JSON.parse(JSON.stringify(fc.directorStarterSchema(["draft-story", "open-brief", "open-look", "open-references"]))),
    "a schema-constrained reply whose next steps can only be existing requests (no Film notes without a brief)");
  const system = sent.messages[0].content;
  assert.match(system, /WHERE IT IS: Brief, with no story yet\. After the story come Look, References, Board, Still, Motion and Edit\./);
  assert.match(system, /THE FILM: "Short Film Test [^"]+"\. Its saved length is 2:00 \(120 seconds\), which the artist changes on the Brief step\./);
  assert.doesNotMatch(system, /never call either one the film's length/, "an idea stating no length is told of no other");
  assert.ok(system.includes(`characters: ${person.name}`), "the library character the idea names is offered by name");
  assert.doesNotMatch(system, /film-design|presence|focused shot|entry point|Film Design|CURRENT_FILM_STATE_JSON|## CAPABILITIES|house style/i);
  assert.deepEqual(sent.messages.at(-1), { role: "user", content: IDEA });
  assert.deepEqual(await store.getProjectReadOnly(p.id), before, "a reply writes no project field");
});

test("a Film whose only writing is its brief is still a first conversation, and its brief is the artist's idea", async context => {
  const brief = "A courier crosses a flooded city to deliver a song.";
  const p = await film({ brief });
  assert.equal(fc.directorFirstConversationApplies(p), true);
  assert.deepEqual(fc.directorStartingIdea(p), { text: brief, source: "brief", omitted: 0 }, "with nothing said yet the brief alone is the note");
  const brain = fakeBrain(context, { answer: JSON.stringify(STARTER) });
  const body = await (await POST(post({ text: "Make it hopeful.", requestId: randomUUID() }), ctx(p.id))).json();
  assert.equal(body.assistantMessage.conversation.starter.version, 1);
  assert.ok(brain.completions[0].messages[0].content.includes(JSON.stringify(brief)), "the brief is read as the artist's own idea");
  const messages = [{ id: "u1", ts: "1", role: "user", text: "Make it hopeful." }];
  assert.deepEqual(fc.directorStartingIdea(p, messages), { text: `${brief}\n\nMake it hopeful.`, source: "conversation", omitted: 0 });
});

test("a Film with a treatment, planning work, a board or a Shot keeps the established reply path", async context => {
  for (const fields of [{ treatment: "Zero waits at the Ocean of Rings while the rings rise." }, { brief: "One held breath.", treatment: "Zero waits at the rail." }]) {
    const p = await film(fields), brain = fakeBrain(context, { answer: "Plain advice about the next decision." });
    const body = await (await POST(post({ text: "Suggest how the film could open.", requestId: randomUUID() }), ctx(p.id))).json();
    assert.equal(body.assistantMessage.text, "Plain advice about the next decision.");
    assert.equal(body.assistantMessage.conversation.starter, undefined);
    const { DIRECTOR_PACK_HEADINGS } = await import("@/lib/director/pack-labels");
    assert.ok(brain.completions[0].messages[0].content.includes(`## ${DIRECTOR_PACK_HEADINGS.capabilities.heading}`), "the established production pack");
    assert.equal(brain.completions[0].response_format, undefined);
    context.mock.restoreAll();
  }
  const empty = { ...mkProject([]), kind: "visual", song: null, brief: "An idea." };
  assert.equal(fc.directorFirstConversationApplies(empty), true);
  for (const [label, project, state] of [
    ["planning artifact", empty, { artifacts: [{ id: "notes" }] }],
    ["queued planning job", empty, { planningStages: [{ keys: [{ jobs: [{ id: "job" }] }] }] }],
    ["adopted story", empty, { story: { adoption: { kind: "adopt" } } }],
    ["adoption marker", { ...empty, directorStoryAdoption: { version: 1 } }, null],
    ["board panel", { ...empty, storyboardBoard: { panels: [{ id: "panel" }] } }, null],
    ["song", { ...empty, song: { duration: 3 } }, null],
    ["music video", { ...empty, kind: undefined }, null],
  ]) {
    assert.equal(fc.directorFirstConversationApplies(project, state), false, label);
    assert.equal(fc.directorStartingIdea(project, [], state), null, label);
  }
});

test("an offline brain keeps the idea in the conversation and leaves an empty structured reply for the draft action", async context => {
  const p = await film();
  const brain = fakeBrain(context, { online: false });
  const response = await POST(post({ text: IDEA, requestId: randomUUID() }), ctx(p.id));
  assert.equal(response.status, 200, "an offline model is not an error bubble");
  const body = await response.json();
  assert.equal(body.userMessage.text, IDEA);
  assert.match(body.assistantMessage.text, /offline right now/);
  assert.match(body.assistantMessage.text, /saved in this conversation/);
  assert.deepEqual(body.assistantMessage.conversation.starter, { version: 1, reflection: null, questions: [] });
  assert.equal(body.assistantMessage.conversation.reading.status, "failed");
  assert.equal(brain.completions.length, 0);
});

test("a first reply outside its schema is withheld rather than read as prose", async context => {
  const p = await film();
  fakeBrain(context, { answer: "Great idea! 1. What tone? Neon or rust. 2. Who is she?" });
  const body = await (await POST(post({ text: IDEA, requestId: randomUUID() }), ctx(p.id))).json();
  assert.deepEqual(body.assistantMessage.conversation.starter, { version: 1, reflection: null, questions: [] });
  assert.match(body.assistantMessage.text, /^I have your idea, but my reply came back in a form I can’t show you\./);
  assert.doesNotMatch(body.assistantMessage.text, /Neon or rust/);
  assert.deepEqual(fc.parseDirectorStarterAnswer({ ...STARTER, extra: true }), null, "no unsupported fields");
  assert.deepEqual(fc.parseDirectorStarterAnswer({ reflection: "An idea.", questions: [{ question: "Which?", options: ["Same", "same"] }] }),
    { version: 1, reflection: "An idea.", questions: [] }, "a question without two distinct answers is dropped, never padded");
});

test("a first reply's next steps are only existing requests; anything else is dropped and recorded", async context => {
  const p = await film();
  fakeBrain(context, { answer: JSON.stringify({ ...STARTER, questions: [{ question: "Which Film Design Style fits?", options: ["Gritty", "Glitchy"] }, STARTER.questions[1]],
    actions: ["open-look", "delete-project", "run-film-notes", "open-look"] }) });
  const body = await (await POST(post({ text: IDEA, requestId: randomUUID() }), ctx(p.id))).json();
  const starter = body.assistantMessage.conversation.starter;
  assert.deepEqual(starter.actions, ["open-look"], "only an allowed request, once; Film notes need a brief this Film does not have");
  assert.deepEqual(starter.questions, [STARTER.questions[1]], "a question in internal planning words is not shown");
  /* S1 boundary disclosure audit: what was dropped is not carried by the reply a client reads; the Room Pass names each by its
     kind and its words' hash, with the Studio's reason, and its raw answer (the audit record) keeps the words. */
  assert.equal(starter.droppedActions, undefined);
  assert.equal(starter.droppedQuestions, undefined);
  const passes = (await (await readPasses(new Request(`http://sandbox/api?passId=${encodeURIComponent(body.assistantMessage.roomPassId)}`), ctx(p.id))).json()).passes;
  assert.deepEqual(passes[0].dropped.map(row => row.what.replace(/\(sha256 [0-9a-f]{64}, \d+ chars\)/, "(held)")), ["next step (held)", "next step (held)", "question (held)"],
    "the Room Pass records what was dropped, by kind");
  assert.deepEqual(passes[0].dropped.map(row => row.reason), ["Not one of the allowed existing requests; not offered.", "Not one of the allowed existing requests; not offered.",
    "Internal planning words or a Shot that does not exist; not shown."], "and why, in the Studio's words");
  assert.doesNotMatch(JSON.stringify([body, passes.map(row => [row.dropped, row.answer])]), /delete-project|run-film-notes|Which Film Design Style/);
  context.mock.restoreAll();
  fakeBrain(context, { answer: JSON.stringify({ ...STARTER, reflection: "Shot 01 opens on Bandwidth in the Underworld." }) });
  const withheld = await (await POST(post({ text: IDEA, requestId: randomUUID() }), ctx(p.id))).json();
  assert.deepEqual(withheld.assistantMessage.conversation.starter, { version: 1, reflection: null, questions: [] }, "a reply naming a Shot that does not exist is withheld");
});

test("the Start-page brief opens an empty Film's conversation once, as the artist's turn, and is never parsed as a command", async context => {
  const brief = "Write a story about a lighthouse keeper who hears the sea sing.";
  const p = await film({ brief }), requestId = fc.directorStartingIdeaRequestId(p.id);
  const brain = fakeBrain(context, { answer: JSON.stringify({ ...STARTER, actions: ["run-film-notes", "draft-story"] }) });
  const response = await POST(post({ text: brief, shotId: null, requestId, startingIdea: true }), ctx(p.id));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.userMessage.text, brief);
  assert.deepEqual(body.userMessage.conversation, { kind: "reply", source: "artist", startingIdea: "brief" });
  assert.deepEqual(body.assistantMessage.conversation.starter.actions, ["run-film-notes", "draft-story"], "with a brief, Film notes is an allowed next step");
  assert.equal(brain.completions.length, 1);
  assert.ok(brain.completions[0].messages[0].content.includes(JSON.stringify(brief)));
  assert.equal((await readDirectorStory(await store.getProjectReadOnly(p.id))).proposal, null, "a brief that reads like a typed request starts no story draft");
  const replay = await (await POST(post({ text: brief, shotId: null, requestId, startingIdea: true }), ctx(p.id))).json();
  assert.equal(replay.replayed, true);
  assert.equal(replay.userMessage.id, body.userMessage.id);
  assert.equal(brain.completions.length, 1, "a reload replays the recorded opening; nothing is sent again");
  assert.equal((await POST(post({ text: brief, shotId: null, requestId: randomUUID(), startingIdea: true }), ctx(p.id))).status, 400, "only its one stable request");
  const transcript = (await (await GET(new Request("http://sandbox/api"), ctx(p.id))).json()).messages;
  assert.deepEqual(transcript.map(row => row.role), ["user", "assistant"]);
});

test("the Start-page idea is refused once the conversation has begun", async context => {
  const brief = "A courier crosses a flooded city to deliver a song.";
  const p = await film({ brief });
  fakeBrain(context, { answer: JSON.stringify(STARTER) });
  await POST(post({ text: "Hello, where do I start?", requestId: randomUUID() }), ctx(p.id));
  const before = (await (await GET(new Request("http://sandbox/api"), ctx(p.id))).json()).messages.length;
  const refused = await POST(post({ text: brief, shotId: null, requestId: fc.directorStartingIdeaRequestId(p.id), startingIdea: true }), ctx(p.id));
  assert.equal(refused.status, 409);
  assert.match((await refused.json()).error, /already started/);
  assert.equal((await (await GET(new Request("http://sandbox/api"), ctx(p.id))).json()).messages.length, before, "no second idea turn");
});

test("with the brain offline the opening keeps the idea and retries the same request into a real first reply", async context => {
  const brief = "A courier crosses a flooded city to deliver a song.";
  const p = await film({ brief }), requestId = fc.directorStartingIdeaRequestId(p.id);
  fakeBrain(context, { online: false });
  const offline = await (await POST(post({ text: brief, shotId: null, requestId, startingIdea: true }), ctx(p.id))).json();
  assert.match(offline.assistantMessage.text, /offline right now/);
  const settled = await (await GET(new Request("http://sandbox/api"), ctx(p.id))).json();
  assert.equal(settled.state.execution.retryable, true, "once the request settles, Retry is offered");
  context.mock.restoreAll();
  fakeBrain(context, { answer: JSON.stringify(STARTER) });
  const retried = await (await POST(post({ text: brief, shotId: null, requestId, startingIdea: true, retry: true }), ctx(p.id))).json();
  assert.equal(retried.userMessage.id, offline.userMessage.id, "the same idea turn");
  assert.equal(retried.assistantMessage.conversation.starter.reflection, STARTER.reflection);
  const transcript = (await (await GET(new Request("http://sandbox/api"), ctx(p.id))).json()).messages;
  assert.equal(transcript.filter(row => row.role === "user").length, 1, "the idea is never recorded twice");
});

test("the artist's words for a draft keep each tapped answer with its question and skip the action turns", () => {
  const starter = { version: 1, ...STARTER };
  const messages = [
    { id: "1", ts: "1", role: "user", text: IDEA },
    { id: "2", ts: "2", role: "assistant", text: fc.directorStarterText(starter), conversation: { kind: "reply", source: "advisor", starter } },
    { id: "3", ts: "3", role: "user", text: "Neon and humming" },
    { id: "4", ts: "4", role: "assistant", text: "Reply." },
    { id: "5", ts: "5", role: "user", text: fc.DIRECTOR_DRAFT_STORY_TEXT },
    { id: "6", ts: "6", role: "user", text: "Takes it home" },
  ];
  assert.deepEqual(fc.directorStoryIdeaNote(messages), { note: `${IDEA}\n\nHow should the Underworld feel? Neon and humming\n\nTakes it home`, turns: 3, omitted: 0 },
    "an answer is paired only with the structured reply it directly follows");
  const long = [{ id: "a", ts: "1", role: "user", text: "First idea." }, ...Array.from({ length: 6 }, (_, index) => ({ id: `b${index}`, ts: `${index + 2}`, role: "user", text: `${index}`.repeat(900) }))];
  const bounded = fc.directorStoryIdeaNote(long);
  assert.ok(bounded.note.startsWith("First idea.") && bounded.note.length <= fc.DIRECTOR_STORY_NOTE_MAX_CHARS && bounded.omitted === 2);
  assert.deepEqual(fc.directorLibraryNamesIn("a film about bandwidth in the rain", ["Bandwidth", "Rain", "Band", "Echo"]), ["Bandwidth", "Rain"]);
  assert.deepEqual(fc.directorLibraryNamesIn("about Echo", ["Echo", "echo"]), [], "an ambiguous library name is never offered");
});

const castContent = (person, place) => ({ title: "The Deep Artifact",
  outline: "Bandwidth and Kestrel Vane descend into the Matrix Underworld. Kestrel Vane opens the Artifact Vault, and Bandwidth lifts the LTX 2.5 Artifact into the light.",
  characters: [{ name: "bandwidth", role: "explorer", design: "She leads the descent and finds the Artifact.", castForm: { embodiment: "other", form: "a glowing robot", pronoun: "it" }, existing: true },
    { name: "Kestrel Vane", role: "guide", design: "A wiry archivist in a long grey coat.", castForm: { embodiment: "human", form: "a man", pronoun: "he" }, existing: false }],
  locations: [{ name: "Matrix Underworld", description: "Where the descent happens.", existing: true }, { name: "Artifact Vault", description: "A sealed chamber of humming glass.", existing: false }] });

test("an existing library character named in the idea is cast, and adoption binds it without creating a duplicate", async () => {
  const person = await bandwidth(), place = await underworld();
  const p = await film(), libraryBefore = { characters: (await characterStore.listCharacters()).length, locations: (await locationStore.listLocations()).length };
  const assistantMessageId = randomUUID();
  const result = await executeDirectorStoryCommand({ projectId: p.id, requestId: randomUUID(), userMessageId: randomUUID(), assistantMessageId,
    command: { kind: "propose-story", sourceSha: directorStorySourceSha(p), note: IDEA } }, { brain: async (messages, options) => {
    const character = options.jsonSchema.properties.characters.items, location = options.jsonSchema.properties.locations.items;
    assert.ok(character.required.includes("existing") && location.required.includes("existing"), "the schema can mark an existing asset");
    assert.ok(messages[0].content.includes(JSON.stringify({ characters: ["Bandwidth"], locations: ["Matrix Underworld"] })), "the named library assets are castable");
    assert.match(messages[0].content, /never how it looks/);
    return JSON.stringify(castContent(person, place));
  }, queue: async () => { throw new Error("A draft cannot queue planning"); } });
  const [cast, fresh] = result.story.content.characters;
  assert.deepEqual(cast, { name: "Bandwidth", role: "explorer", design: "She leads the descent and finds the Artifact.", castForm: person.castForm, libraryId: person.id },
    "the library record's own name and form bind it; the drafted form is not adopted");
  assert.equal(fresh.libraryId, undefined);
  assert.equal(result.story.content.locations[0].libraryId, place.id);
  assert.equal(result.story.content.locations[1].libraryId, undefined);
  assert.equal(result.story.binding.contentSha, planningSha(planningJsonValue(result.story.content)));
  assert.match(result.text, /Bandwidth and Matrix Underworld come from your library as they are; nothing new is made for them\./);
  await appendDirectorMessage(p.id, { role: "assistant", shotId: null, shotLabel: null, text: result.text, roomPassId: result.roomPassId,
    conversation: { kind: "reply", source: "advisor", story: result.story } }, undefined, { id: assistantMessageId });

  const adopted = await executeDirectorStoryCommand({ projectId: p.id, requestId: randomUUID(), userMessageId: randomUUID(), assistantMessageId: randomUUID(),
    command: { kind: "adopt-story", binding: result.story.binding } }, { queue: async () => ({ status: 202, body: { planningJobId: "isolated-notes-job" } }) });
  const saved = await store.getProjectReadOnly(p.id);
  assert.equal(saved.treatment, result.story.content.outline);
  assert.equal(adopted.storyDecision.contentSha, result.story.binding.contentSha);
  await appendDirectorMessage(p.id, { role: "assistant", shotId: null, shotLabel: null, text: adopted.text, conversation: { kind: "reply", source: "system", storyDecision: adopted.storyDecision } });
  const designs = await currentFilmAdoptedDesigns(saved);
  assert.equal(designs.characters[0].libraryId, person.id, "the adopted designs carry the bound record to planning");
  assert.match(filmLookMessages({ notes: { notes: { scenes: [], source: { treatment: result.story.content.outline, brief: "" } } }, adoptedStoryDesigns: designs, cast: { characters: [] }, styles: { styles: [] }, colourNames: ["black"], castPolicy: null }, null)[1].content,
    /carry a libraryId are existing library assets the artist cast by name/);
  assert.deepEqual({ characters: (await characterStore.listCharacters()).length, locations: (await locationStore.listLocations()).length }, libraryBefore, "adoption creates no record");

  const prepared = await prepareAssets(result.story.content, [person], [place]);
  assert.deepEqual(prepared.project.storyboardBoard.casting.map(row => [row.kind, row.name]), [["character", "Kestrel Vane"], ["place", "Artifact Vault"]],
    "asset development makes cards only for the new people and places");
  assert.match(prepared.result.text, /Bandwidth and Matrix Underworld stay bound to their existing library records; no card or duplicate was made\./);
});

test("an all-library story has nothing new to prepare, and a removed library record refuses preparation", async () => {
  const content = { title: "Two Friends", outline: "Bandwidth meets Zero in the Matrix Underworld, then they climb to the Rooftop.",
    characters: [{ name: "Bandwidth", role: "lead", design: "Leads.", libraryId: "bw" }, { name: "Zero", role: "friend", design: "Follows.", libraryId: "zero" }],
    locations: [{ name: "Matrix Underworld", description: "Below.", libraryId: "under" }, { name: "Rooftop", description: "Above.", libraryId: "roof" }] };
  const people = [{ id: "bw", name: "Bandwidth", castForm: null }, { id: "zero", name: "Zero", castForm: null }], places = [{ id: "under", name: "Matrix Underworld" }, { id: "roof", name: "Rooftop" }];
  const fixture = await prepareAssets(content, people, places, { run: false });
  const reading = await readDirectorAssets(fixture.project.id, fixture.deps);
  assert.deepEqual({ ...reading, unavailable: undefined }, { binding: null, phaseId: null, cards: [], castNeeds: [], authorizations: [], carryForwardArtifactId: null, error: null, unavailable: undefined },
    "no Prepare offer when there is nothing new to make");
  /* The look still needs someone (2026-11-16): the card says why nothing can be made, never offers the cast Run. */
  assert.equal(reading.unavailable, "Record what Bandwidth and Zero are in Canvas (a woman, a man, a being of light…), so the Director can tell whether this look can carry them, or tell the Director who the look needs.");
  await assert.rejects(fixture.prepare(), /already in your library, so there are no new assets to prepare/);
  const mixed = { ...content, characters: [content.characters[0], { name: "Zero", role: "friend", design: "A new friend in a red scarf." }] };
  const missing = await prepareAssets(mixed, [people[1]], places, { run: false });
  await assert.rejects(missing.prepare(), /“Bandwidth” was cast from your library, but that character changed or was removed/);
  assert.deepEqual(missing.project.storyboardBoard.casting, []);
});

test("a request that names no library asset lists no library names, and a draft that uses an unnamed library name casts it from the library", async () => {
  const echo = await characterStore.createCharacter({ name: "Echo", description: "" });
  const p = await film();
  let established = null;
  const plain = await executeDirectorStoryCommand({ projectId: p.id, requestId: randomUUID(), userMessageId: randomUUID(), assistantMessageId: randomUUID(),
    command: { kind: "propose-story", sourceSha: directorStorySourceSha(p), note: "A story about two strangers and a lighthouse." } }, { brain: async (messages, options) => {
    established = { schema: options.jsonSchema, system: messages[0].content };
    return JSON.stringify({ title: "Light", outline: "Ana and Ben reach the Old Lighthouse and climb to the Lamp Room.",
      characters: [{ name: "Ana", role: "lead", design: "A woman.", castForm: { embodiment: "human", form: "a woman", pronoun: "she" } }, { name: "Ben", role: "friend", design: "A man.", castForm: { embodiment: "human", form: "a man", pronoun: "he" } }],
      locations: [{ name: "Old Lighthouse", description: "A tower." }, { name: "Lamp Room", description: "The top." }] });
  } });
  assert.equal(established.schema.properties.characters.items.properties.existing, undefined, "no existing mark unless the artist named a library asset");
  assert.match(established.system, /Propose exactly 2 genuinely new characters and exactly two new locations, with names you invent\. Do not add other named characters or locations in the prose\./);
  assert.doesNotMatch(established.system, /Echo/, "a list of library names to avoid is a list the model picks from (2026-11-16); none is sent");
  assert.equal(plain.story.content.characters.some(row => "libraryId" in row), false);
  const marked = castContent();
  marked.characters[1] = { ...marked.characters[1], name: "Echo", existing: true };
  marked.outline = marked.outline.replaceAll("Kestrel Vane", "Echo");
  await bandwidth();
  const cast = await executeDirectorStoryCommand({ projectId: p.id, requestId: randomUUID(), userMessageId: randomUUID(), assistantMessageId: randomUUID(),
    command: { kind: "propose-story", sourceSha: directorStorySourceSha(p), note: IDEA } }, { brain: async () => JSON.stringify(marked) });
  assert.equal(cast.story.content.characters[1].libraryId, echo.id, "a library name in a draft is that library record, marked for the artist's review, never a duplicate");
  assert.match(cast.text, /come from your library/);
});

test("adoption refuses a draft whose library record was renamed after review", async () => {
  const person = await bandwidth(), place = await underworld();
  const p = await film(), assistantMessageId = randomUUID();
  const result = await executeDirectorStoryCommand({ projectId: p.id, requestId: randomUUID(), userMessageId: randomUUID(), assistantMessageId,
    command: { kind: "propose-story", sourceSha: directorStorySourceSha(p), note: IDEA } }, { brain: async () => JSON.stringify(castContent(person, place)) });
  await appendDirectorMessage(p.id, { role: "assistant", shotId: null, shotLabel: null, text: result.text, conversation: { kind: "reply", source: "advisor", story: result.story } }, undefined, { id: assistantMessageId });
  await characterStore.updateCharacter(person.id, { name: "Bandwidth Prime" });
  const before = await store.getProjectReadOnly(p.id);
  let queued = false;
  await assert.rejects(executeDirectorStoryCommand({ projectId: p.id, requestId: randomUUID(), userMessageId: randomUUID(), assistantMessageId: randomUUID(),
    command: { kind: "adopt-story", binding: result.story.binding } }, { queue: async () => { queued = true; throw new Error("wrong"); } }), /no longer castable here under that name/);
  assert.equal(queued, false);
  assert.deepEqual(await store.getProjectReadOnly(p.id), before, "nothing was adopted");
});

test("an old recorded proposal still reads and adopts exactly as before", async () => {
  const p = await film(), messageId = randomUUID();
  const old = { title: "After the Rain", outline: "Tessa and Orin leave Alder Rain Shelter. Tessa leads Orin into Alder Hillside Garden.",
    characters: [{ name: "Tessa", role: "leads", design: "An adult woman in a mustard raincoat.", castForm: { embodiment: "human", form: "a woman", pronoun: "she" } },
      { name: "Orin", role: "follows", design: "An adult man in a navy work jacket." }],
    locations: [{ name: "Alder Rain Shelter", description: "An open shelter." }, { name: "Alder Hillside Garden", description: "A terraced garden." }] };
  assert.deepEqual(parseDirectorStoryContent(structuredClone(old)), old, "the reader adds no field to a historical proposal, so its hash is unchanged");
  const recorded = { binding: { projectId: p.id, messageId, revision: 1, contentSha: planningSha(planningJsonValue(old)), sourceSha: directorStorySourceSha(p) }, content: old, roomPassId: "historical-room" };
  await appendDirectorMessage(p.id, { role: "assistant", shotId: null, shotLabel: null, text: "Historical proposal.", conversation: { kind: "reply", source: "advisor", story: recorded } }, undefined, { id: messageId });
  const reading = await readDirectorStory(await store.getProjectReadOnly(p.id));
  assert.deepEqual(reading.proposal, recorded);
  const adopted = await executeDirectorStoryCommand({ projectId: p.id, requestId: randomUUID(), userMessageId: randomUUID(), assistantMessageId: randomUUID(),
    command: { kind: "adopt-story", binding: recorded.binding } }, { queue: async () => ({ status: 202, body: { planningJobId: "isolated-job" } }) });
  assert.equal((await store.getProjectReadOnly(p.id)).treatment, old.outline);
  assert.equal(adopted.storyDecision.contentSha, recorded.binding.contentSha);
});

/** The asset owner with in-memory dependencies around an accepted look and style; no GPU, model or official record. */
async function prepareAssets(content, libraryCharacters, libraryLocations, { run = true } = {}) {
  const stamp = "2026-11-16T12:00:00.000Z";
  const project = { ...mkProject([]), id: `library-cast-${randomUUID()}`, name: content.title, kind: "visual", castPolicy: "ensemble", targetDurationSeconds: 120,
    treatment: content.outline, storyboardBoard: { panels: [], concepts: [], casting: [], styleContract: { tags: "photographic", filmLook: "soft amber", world: "A rain-soaked city." } } };
  const story = { binding: { projectId: project.id, messageId: "story-proposal", revision: 1, contentSha: planningSha(content), sourceSha: directorStorySourceSha(project) }, content };
  const characters = new Map(libraryCharacters.map(row => [row.id, row])), locations = new Map(libraryLocations.map(row => [row.id, row])), phases = new Map();
  const library = () => planningCastDigest([...characters.values()]), castable = () => planningCastableDigest(project, library());
  const lookContent = filmLookFixture();
  for (const pitch of lookContent.pitches) {
    pitch.cast = [{ needs: "the new guide", why: "He opens the vault." }];
    pitch.keyFrames = pitch.keyFrames.map(frame => ({ ...frame, presence: "anonymous", characterId: null }));
  }
  lookContent.chosen = "A";
  const inputs = { "source.cast:": planningDigestSha(library()), "source.castable:": planningDigestSha(castable()), "source.film-words:": "1".repeat(64) };
  const artifact = (id, kind, value, recorded) => ({ id, projectId: project.id, kind, key: "", version: 1, schemaVersion: 1, status: "accepted",
    inputs: recorded, inputsSha: planningSha(recorded), content: value, contentSha: planningSha(value), findings: [], metrics: {}, origin: "brain", passVersion: "test" });
  const look = artifact("accepted-look", "film.look", lookContent, inputs);
  const style = artifact("accepted-style", "film.design.style", filmStyleFixture(), { ...inputs, "film.look:": look.contentSha });
  const binding = { projectId: project.id, storyMessageId: story.binding.messageId, storyContentSha: story.binding.contentSha, sourceSha: directorStorySourceSha(project),
    lookArtifactId: look.id, lookContentSha: look.contentSha, lookInputsSha: look.inputsSha, styleArtifactId: style.id, styleContentSha: style.contentSha, styleInputsSha: style.inputsSha };
  const deps = {
    project: async id => id === project.id ? project : null, artifact: id => [look, style].find(row => row.id === id) ?? null,
    accepted: (_p, kind) => kind === "film.look" ? look : kind === "film.design.style" ? style : null,
    story: async () => story, library: async () => library(), castable: async () => castable(),
    inputs: async () => new Map([...Object.entries(inputs), ["film.look:", look.contentSha]]),
    phases: id => [...phases.values()].filter(row => !id || row.projectId === id).map(row => structuredClone(row)),
    savePhase: (value, before) => { if (!before && phases.has(value.phaseId)) return false; phases.set(value.phaseId, structuredClone(value)); return true; },
    grants: () => [], authorized: () => true,
    setCards: async (_p, rows) => {
      project.storyboardBoard.casting = rows.map((row, index) => ({ ...row, id: `card-${index}`, status: "proposed", officialId: null, proofConceptId: null, createdAt: stamp, updatedAt: stamp }));
      return project.storyboardBoard;
    },
    character: async id => characters.get(id) ?? null, location: async id => locations.get(id) ?? null,
    official: async () => { throw new Error("Preparation cannot create an official record"); },
  };
  const prepare = () => executeDirectorAssetCommand({ projectId: project.id, requestId: `prepare-${randomUUID()}`, userMessageId: "recorded-turn", command: { kind: "prepare-assets", binding } }, deps);
  return { project, deps, prepare, ...(run ? { result: await prepare() } : {}) };
}

/* "i keep selecting it lights up the surroundings and it acts like I didnt... i did it three times now" (owner, 2026-11-16). */
test("a tapped answer settles its question: the model is told it is decided, gets the answer with its question, and a repeat is dropped", async context => {
  const p = await film();
  const brain = fakeBrain(context, { answer: JSON.stringify(STARTER) });
  const first = await (await POST(post({ text: IDEA, requestId: randomUUID() }), ctx(p.id))).json();
  assert.equal(first.assistantMessage.conversation.starter.questions.length, 2);
  /* The small model asks the very same questions again; the answered one must not reach the artist twice. */
  const second = await (await POST(post({ text: "Neon and humming", requestId: randomUUID() }), ctx(p.id))).json();
  assert.deepEqual(second.assistantMessage.conversation.starter.questions.map(row => row.question), ["What does she do with the Artifact?"]);
  assert.doesNotMatch(second.assistantMessage.text, /How should the Underworld feel\?/);
  const sent = brain.completions[1].messages;
  assert.deepEqual(sent.at(-1), { role: "user", content: 'My answer to "How should the Underworld feel?": Neon and humming' });
  assert.match(sent[0].content, /ALREADY ANSWERED in this conversation\. These are decided: .*"How should the Underworld feel\?" → "Neon and humming"/);
  /* A third reply after answering the second question keeps both decided. */
  const third = await (await POST(post({ text: "Takes it home", requestId: randomUUID() }), ctx(p.id))).json();
  assert.deepEqual(third.assistantMessage.conversation.starter.questions, []);
  assert.match(brain.completions[2].messages[0].content, /"How should the Underworld feel\?" → "Neon and humming"; "What does she do with the Artifact\?" → "Takes it home"/);
});

test("answered questions are read from the recorded replies by exact option, and a later answer to the same question replaces the earlier one", () => {
  const starter = { version: 1, ...STARTER };
  const turns = [{ role: "user", text: IDEA }, { role: "assistant", text: "…", starter }, { role: "user", text: "neon and humming!" },
    { role: "assistant", text: "…", starter }, { role: "user", text: "Something I typed myself" }];
  assert.deepEqual(fc.directorAnsweredQuestions(turns), [{ question: "How should the Underworld feel?", answer: "neon and humming!" }]);
  assert.deepEqual(fc.directorAnsweredQuestions([...turns, { role: "assistant", text: "…", starter }], "Dreamlike"),
    [{ question: "How should the Underworld feel?", answer: "Dreamlike" }]);
  assert.equal(fc.directorTappedQuestion(starter, "Leaves it hidden"), "What does she do with the Artifact?");
  assert.equal(fc.directorTappedQuestion(starter, "Leave it"), null);
  const { reply, dropped } = fc.directorStarterWithoutAnswered({ version: 1, reflection: "r", questions: [
    { question: "How should the Underworld feel?", options: ["A", "B"] },
    { question: "What mood fits it?", options: ["Neon and humming", "Calm"] },
    { question: "Who goes with her?", options: ["Nobody", "A friend"] }] }, [{ question: "How should the Underworld feel?", answer: "Neon and humming" }]);
  assert.deepEqual(reply.questions.map(row => row.question), ["Who goes with her?"]);
  assert.deepEqual(dropped, ["How should the Underworld feel?", "What mood fits it?"]);
});

/* Live, 2026-11-16: the idea named Bandwidth; the draft marked an invented place, "Neon Gutter Nook", as existing,
   and the whole draft was refused. Only the named kind carries the mark, and an invented name marked existing is new. */
test("only the kind the artist named can be marked existing, and an invented name marked existing becomes a new asset instead of refusing the draft", async () => {
  const person = await bandwidth(); await underworld();
  const p = await film();
  const note = "A short film about Bandwidth finding a light deep in the city.";
  const drafted = { title: "Deep Light", outline: "Bandwidth and Kestrel Vane walk the Neon Gutter Nook to the Artifact Vault, where Bandwidth finds the light.",
    characters: [{ name: "Bandwidth", role: "lead", design: "She finds the light.", castForm: { embodiment: "human", form: "a woman", pronoun: "she" }, existing: true },
      { name: "Kestrel Vane", role: "guide", design: "A wiry archivist.", castForm: { embodiment: "human", form: "a man", pronoun: "he" }, existing: false }],
    locations: [{ name: "Neon Gutter Nook", description: "A narrow lit alley.", existing: true }, { name: "Artifact Vault", description: "A sealed chamber.", existing: false }] };
  const result = await executeDirectorStoryCommand({ projectId: p.id, requestId: randomUUID(), userMessageId: randomUUID(), assistantMessageId: randomUUID(),
    command: { kind: "propose-story", sourceSha: directorStorySourceSha(p), note } }, { brain: async (messages, options) => {
    assert.ok(options.jsonSchema.properties.characters.items.required.includes("existing"), "the named kind can be marked");
    assert.equal(options.jsonSchema.properties.locations.items.properties.existing, undefined, "a kind the artist named nothing of carries no mark");
    assert.doesNotMatch(messages[0].content, /locations \(name, description, existing\)/);
    return JSON.stringify(drafted);
  }, queue: async () => { throw new Error("A draft cannot queue planning"); } });
  assert.equal(result.story.content.characters[0].libraryId, person.id, "the named library character is still cast");
  assert.deepEqual(result.story.content.locations.map(row => [row.name, row.libraryId]), [["Neon Gutter Nook", undefined], ["Artifact Vault", undefined]],
    "the invented place marked existing is simply new; no record binds it");
});

/* Live, 2026-11-16, the second refusal in a row: the prompt listed the library's places as names to avoid, and the
   small model used one of them, "Deep Core Chamber", as a new place. */
test("a draft that uses one of the artist's library places casts it from the library, and the prompt never lists library names to avoid", async () => {
  const person = await bandwidth(), named = await underworld();
  const vault = (await locationStore.listLocations()).find(row => row.name === "Deep Core Chamber") ?? await locationStore.createLocation({ name: "Deep Core Chamber", description: "A chamber." });
  const p = await film({ castPolicy: "single" });
  const result = await executeDirectorStoryCommand({ projectId: p.id, requestId: randomUUID(), userMessageId: randomUUID(), assistantMessageId: randomUUID(),
    command: { kind: "propose-story", sourceSha: directorStorySourceSha(p), note: IDEA } }, { brain: async messages => {
    assert.doesNotMatch(messages[0].content, /Deep Core Chamber/, "an unnamed library place is never put in front of the model");
    return JSON.stringify({ title: "Deep Light", outline: "Bandwidth descends the Matrix Underworld to the Deep Core Chamber and lifts the LTX 2.5 Artifact.",
      characters: [{ name: "Bandwidth", role: "lead", design: "She finds it.", castForm: { embodiment: "human", form: "a woman", pronoun: "she" }, existing: true }],
      locations: [{ name: "Matrix Underworld", description: "The descent.", existing: true }, { name: "Deep Core Chamber", description: "Where it waits.", existing: false }] });
  }, queue: async () => { throw new Error("A draft cannot queue planning"); } });
  assert.deepEqual(result.story.content.locations.map(row => [row.name, row.libraryId]), [["Matrix Underworld", named.id], ["Deep Core Chamber", vault.id]]);
  assert.equal(result.story.content.characters[0].libraryId, person.id);
  assert.match(result.text, /Bandwidth and Matrix Underworld and Deep Core Chamber come from your library/);
});

/* Live, 2026-11-16 (deploy 77's own check): "The outline must name every proposed character and location..." threw a
   draft away. The exact problem goes back to the model once; a second miss is still reported. */
test("a draft whose outline leaves out a proposed name is sent back once with exactly that problem, and the repaired draft stands", async () => {
  await bandwidth();
  const p = await film({ castPolicy: "single" });
  const draft = (outline) => JSON.stringify({ title: "Deep Light", outline,
    characters: [{ name: "Bandwidth", role: "lead", design: "She finds it.", castForm: { embodiment: "human", form: "a woman", pronoun: "she" }, existing: true }],
    locations: [{ name: "Glass Stairwell", description: "The descent." }, { name: "Quiet Vault", description: "Where it waits." }] });
  const calls = [];
  const result = await executeDirectorStoryCommand({ projectId: p.id, requestId: randomUUID(), userMessageId: randomUUID(), assistantMessageId: randomUUID(),
    command: { kind: "propose-story", sourceSha: directorStorySourceSha(p), note: "A short film about Bandwidth finding a light." } }, { brain: async messages => {
    calls.push(messages);
    return calls.length === 1 ? draft("Bandwidth climbs down the Glass Stairwell and finds the light.") : draft("Bandwidth climbs down the Glass Stairwell into the Quiet Vault and finds the light.");
  }, queue: async () => { throw new Error("A draft cannot queue planning"); } });
  assert.equal(calls.length, 2, "one repair round");
  assert.equal(calls[1].at(-2).role, "assistant", "the model sees the draft it returned");
  assert.match(calls[1].at(-1).content, /The outline never names "Quiet Vault"\. Write each of them into the outline by that exact name/);
  assert.match(result.story.content.outline, /Quiet Vault/);
  const twice = [];
  await assert.rejects(executeDirectorStoryCommand({ projectId: p.id, requestId: randomUUID(), userMessageId: randomUUID(), assistantMessageId: randomUUID(),
    command: { kind: "propose-story", sourceSha: directorStorySourceSha(p), note: "A short film about Bandwidth finding a light." } }, { brain: async messages => {
    twice.push(messages); return draft("Bandwidth climbs down the Glass Stairwell.");
  } }), /No story was drafted: the writer proposed “Quiet Vault” but its story never used it\. Nothing is waiting for you to adopt; ask again for a draft\./,
  "r15: a second miss says plainly that no story was drafted (the check's own sentence stays in the call's why)");
  assert.equal(twice.length, 2, "never more than one repair");
});

/* Live, 2026-11-16: told only "Bandwidth", the writer made her "a being of pure bandwidth flow" and called her "they". */
test("a named library character reaches the story writer with her recorded form and pronoun, and never with her looks", async () => {
  const person = await bandwidth();
  const p = await film({ castPolicy: "single" });
  let system = null;
  await executeDirectorStoryCommand({ projectId: p.id, requestId: randomUUID(), userMessageId: randomUUID(), assistantMessageId: randomUUID(),
    command: { kind: "propose-story", sourceSha: directorStorySourceSha(p), note: "A short film about Bandwidth finding a light." } }, { brain: async messages => {
    system = messages[0].content;
    return JSON.stringify({ title: "Light", outline: "Bandwidth walks the Glass Stairwell to the Quiet Vault, where she finds the light.",
      characters: [{ name: "Bandwidth", role: "lead", design: "She finds it.", castForm: { embodiment: "human", form: "a woman", pronoun: "she" }, existing: true }],
      locations: [{ name: "Glass Stairwell", description: "The descent." }, { name: "Quiet Vault", description: "Where it waits." }] });
  }, queue: async () => { throw new Error("A draft cannot queue planning"); } });
  assert.ok(system.includes(`What the library records about who they are, which the outline must keep: Bandwidth is ${person.castForm.form} (${person.castForm.pronoun}).`));
  assert.match(system, /Refer to each by name and by that pronoun/);
});

/* Live, deploy 79's check, 2026-11-16: "castForm.form describes clothing or appearance" refused a draft twice over a
   form that binding replaces with Bandwidth's own record anyway. */
test("a library character's drafted form never fails a draft: her record's form is what is checked and kept", async () => {
  const person = await bandwidth();
  const p = await film({ castPolicy: "single" });
  const calls = [];
  const result = await executeDirectorStoryCommand({ projectId: p.id, requestId: randomUUID(), userMessageId: randomUUID(), assistantMessageId: randomUUID(),
    command: { kind: "propose-story", sourceSha: directorStorySourceSha(p), note: "A short film about Bandwidth finding a light." } }, { brain: async messages => {
    calls.push(messages);
    return JSON.stringify({ title: "Light", outline: "Bandwidth walks the Glass Stairwell to the Quiet Vault, where she finds the light.",
      characters: [{ name: "Bandwidth", role: "lead", design: "She finds it.", castForm: { embodiment: "human", form: "a woman in a long black coat and boots", pronoun: "she" }, existing: true }],
      locations: [{ name: "Glass Stairwell", description: "The descent." }, { name: "Quiet Vault", description: "Where it waits." }] });
  }, queue: async () => { throw new Error("A draft cannot queue planning"); } });
  assert.equal(calls.length, 1, "nothing to repair");
  assert.deepEqual(result.story.content.characters[0].castForm, person.castForm);
  assert.equal(result.story.content.characters[0].libraryId, person.id);
});

/* Four Seasons tests, 2026-11-19, twice: all three questions answered in one typed message, and the same three came back reworded. */
test("answers typed in the artist's own words are never met with the same questions again, reworded or not", async context => {
  const p = await film();
  const reworded = { ...STARTER, questions: [{ question: "How should the Underworld really feel?", options: ["Dreamlike", "Neon and humming", "Rusty and quiet"] },
    { question: "What does she do with the Artifact?", options: ["Takes it home", "Leaves it hidden"] }] };
  const fresh = { ...STARTER, questions: [...reworded.questions, { question: "Who goes with her?", options: ["Nobody", "A friend"] }] };
  const brain = fakeBrain(context, { answers: [JSON.stringify(STARTER), JSON.stringify(fresh)] });
  await (await POST(post({ text: IDEA, requestId: randomUUID() }), ctx(p.id))).json();
  const typed = "It should feel neon but quiet, and she leaves the Artifact where it was.";
  const second = await (await POST(post({ text: typed, requestId: randomUUID() }), ctx(p.id))).json();
  assert.deepEqual(second.assistantMessage.conversation.starter.questions.map(row => row.question), ["Who goes with her?"], "a new question stays; the two just asked do not come back");
  assert.match(brain.completions[1].messages[0].content, /ANSWERED YOUR LAST QUESTIONS IN THEIR OWN WORDS[^\n]*"How should the Underworld feel\?"; "What does she do with the Artifact\?"/);
  assert.deepEqual(brain.completions[1].messages.at(-1), { role: "user", content: typed }, "typed words reach the model as typed");
});

/* ── A records question is not part of the idea (wave 2 step 3, story-identity U5; the evaluation's S2 note). ── */
const recordsReading = (marked = true) => ({ mode: "records", ...(marked ? { answeredFrom: "records" } : {}), sources: [{ kind: "project", id: "p", label: "Project" }],
  timings: {}, modelInvoked: false, validation: [], status: "completed" });
const STARTER_2 = { version: 1, reflection: "A quiet walk to the jetty at dawn.", questions: [{ question: "How does it end?", options: ["She sits", "She leaves"] }] };
/** The S2-pre transcript's shape: the Start-page idea and its starter, four records answers, the rundown, A2b answered by the starter, a fixed reply, S1. */
function s2Transcript() {
  let at = 0;
  const row = (id, role, text, extra = {}) => ({ id, ts: `2026-11-23T10:00:${String(++at).padStart(2, "0")}.000Z`, role, shotId: null, shotLabel: null, text, ...extra });
  const asked = (id, text) => row(id, "user", text, { conversation: { kind: "reply", source: "artist" } });
  return [
    row("idea", "user", "Bandwidth leaves the farmhouse at dawn and walks to the jetty. About 30 seconds.", { conversation: { kind: "reply", source: "artist", startingIdea: "brief" } }),
    row("starter-1", "assistant", fc.directorStarterText({ version: 1, ...STARTER }), { conversation: { kind: "reply", source: "advisor", starter: { version: 1, ...STARTER } } }),
    asked("a1", "What stage are we on, and what have I approved so far?"), row("a1-r", "assistant", "From the current project records:\n\nStory: there is no story draft yet.", { conversation: { kind: "reply", source: "system", reading: recordsReading() } }),
    asked("a2", "How long is this film going to run?"), row("a2-r", "assistant", "No stored shots in this scope.", { action: "reply", report: { headline: "No stored shots in this scope.", rows: [] } }),
    asked("a3", "Who is in the cast and which places are we using?"),
    /* A milestone landing between a question and its answer is not the answer. */
    row("milestone", "assistant", "Film Notes is queued.", { conversation: { kind: "milestone", source: "planner" } }),
    row("a3-r", "assistant", "From the current project records:\n\nNo story names anyone yet.", { conversation: { kind: "reply", source: "system", reading: recordsReading(false) } }),
    asked("a4", "What has been rendered so far in this film?"), row("a4-r", "assistant", "From the current project records:\n\n0 current opening stills.", { conversation: { kind: "reply", source: "system", reading: recordsReading() } }),
    asked("a5", "What should I do next?"), row("a5-r", "assistant", "From the current project records:\n\nThe next planning stage is Film design style.", { conversation: { kind: "reply", source: "system", reading: recordsReading() } }),
    asked("a2b", "What is the target length of this film in seconds?"), row("a2b-r", "assistant", fc.directorStarterText(STARTER_2), { conversation: { kind: "reply", source: "advisor", starter: STARTER_2 } }),
    asked("k2", "I want a scene inside the Stone Farmhouse, in its kitchen, with her making tea before she leaves."),
    row("k2-r", "assistant", "How a scene inside a building is planned on a Film: … Nothing was started or saved, and no model was asked.", { conversation: { kind: "reply", source: "system",
      reading: { mode: "records", answeredFrom: "fixed", sources: [{ kind: "film-planner-rule", id: "PITCH-INSIDE", label: "Film look" }], timings: {}, modelInvoked: false, validation: [], status: "completed" } } }),
    asked("s1", "Make the ending quieter: she sits on the jetty and watches the water."),
  ];
}

test("the draft note and the starter's window leave out records-answered turns, keep a fixed reply's question, and drop its text", () => {
  const messages = s2Transcript();
  const kept = fc.directorIdeaMessages(messages).map(row => row.id);
  assert.deepEqual(kept, ["idea", "starter-1", "milestone", "a2b", "a2b-r", "k2", "s1"],
    "records, rundown and unmarked records-mode answers leave with their questions; a fixed reply's question stays without its text");
  assert.deepEqual(fc.directorStoryIdeaNote(messages), { note: [
    "What is the target length of this film in seconds?",
    "I want a scene inside the Stone Farmhouse, in its kitchen, with her making tea before she leaves.",
    "Make the ending quieter: she sits on the jetty and watches the water."].join("\n\n"), turns: 3, omitted: 0 });
  const p = { kind: "visual", song: null, brief: "Bandwidth leaves the farmhouse at dawn and walks to the jetty. About 30 seconds.", treatment: "", shots: [], directorStoryAdoption: null, storyboardBoard: null };
  const idea = fc.directorStartingIdea(p, messages);
  assert.equal(idea.source, "conversation");
  assert.ok(idea.text.startsWith(p.brief));
  for (const question of ["What stage are we on", "How long is this film going to run", "Who is in the cast", "What has been rendered", "What should I do next"]) {
    assert.ok(!idea.text.includes(question), `"${question}" is a records question, not the idea`);
  }
});

test("a conversation with no records answer keeps every turn: the note and the window are unchanged", () => {
  const starter = { version: 1, ...STARTER };
  const messages = [
    { id: "1", ts: "1", role: "user", text: IDEA },
    { id: "2", ts: "2", role: "assistant", text: fc.directorStarterText(starter), conversation: { kind: "reply", source: "advisor", starter } },
    { id: "3", ts: "3", role: "user", text: "Neon and humming" },
    { id: "4", ts: "4", role: "assistant", text: "Reply." },
    { id: "5", ts: "5", role: "user", text: "Takes it home" },
  ];
  assert.deepEqual(fc.directorIdeaMessages(messages), messages);
  assert.deepEqual(fc.directorModelWindowMessages(messages), messages);
});

test("a model's window keeps the artist's last creative turn behind ten planning milestones", () => {
  const messages = [
    { id: "c", ts: "01", role: "user", text: "Keep the winter scenes slow and blue.", conversation: { kind: "reply", source: "artist" } },
    { id: "c-r", ts: "02", role: "assistant", text: "A suggestion: hold each winter shot longer.", conversation: { kind: "reply", source: "advisor" } },
    ...Array.from({ length: 10 }, (_, index) => ({ id: `m${index}`, ts: `1${index}`, role: "assistant", text: `Film shots version ${index + 1} was accepted.`, conversation: { kind: "milestone", source: "artist" } })),
  ];
  const window = fc.directorModelWindowMessages(messages);
  assert.deepEqual(window.map(row => row.id), ["c", "c-r"], "planning milestones are the records' own words and leave the model's window");
  assert.ok(window.slice(-8).some(row => row.text === "Keep the winter scenes slow and blue."));
  /* A fixed reply stays in a model's window: its owner's facts are what a follow-up explains and cites. Not in the idea. */
  const transcript = s2Transcript();
  assert.deepEqual(fc.directorModelWindowMessages(transcript).map(row => row.id), ["idea", "starter-1", "a2b", "a2b-r", "k2", "k2-r", "s1"]);
  assert.ok(!fc.directorIdeaMessages(transcript).some(row => row.id === "k2-r"));
});

test("through the route, a records question and its answer never reach the starter's window; the idea's words do", async context => {
  const p = await film({ brief: "Bandwidth walks to the jetty at dawn." });
  const brain = fakeBrain(context, { answer: JSON.stringify(STARTER) });
  const records = await (await POST(post({ text: "What stage are we on, and what have I approved so far?", requestId: randomUUID() }), ctx(p.id))).json();
  assert.equal(records.assistantMessage.conversation.reading.answeredFrom, "records", "precondition: answered from the records");
  assert.equal(brain.completions.length, 0, "precondition: no model answered it");
  await (await POST(post({ text: "Make it rain at the end of the walk.", requestId: randomUUID() }), ctx(p.id))).json();
  assert.equal(brain.completions.length, 1);
  const sent = brain.completions[0].messages.map(row => row.content).join("\n");
  assert.ok(!sent.includes("What stage are we on"), "the records question is not conversation for the model");
  assert.ok(!sent.includes("From the current project records"), "nor its answer");
  assert.equal(brain.completions[0].messages.at(-1).content, "Make it rain at the end of the walk.");
});

test("through the route, a general answer's window leaves out a records pair and keeps the artist's creative turn", async context => {
  const p = await film({ brief: "Bandwidth walks to the jetty at dawn.", treatment: "Bandwidth walks from the farmhouse to the jetty at dawn and watches the still water." });
  const brain = fakeBrain(context, { answer: "A suggestion: let the water stay still in the last shot." });
  await (await POST(post({ text: "Suggest a quieter ending with the water perfectly still.", requestId: randomUUID() }), ctx(p.id))).json();
  await (await POST(post({ text: "What stage are we on, and what have I approved so far?", requestId: randomUUID() }), ctx(p.id))).json();
  assert.equal(brain.completions.length, 1, "precondition: the records question asked no model");
  await (await POST(post({ text: "Suggest how the first shot should open.", requestId: randomUUID() }), ctx(p.id))).json();
  assert.equal(brain.completions.length, 2);
  const turns = brain.completions[1].messages.slice(1, -1).map(row => row.content);
  assert.ok(turns.includes("Suggest a quieter ending with the water perfectly still."), "the artist's creative turn stays in the window");
  assert.ok(!turns.some(text => text.includes("What stage are we on")), "the records question leaves the window");
  assert.ok(!turns.some(text => text.includes("planning stage") || text.startsWith("Story:")), "and so does its answer");
});

/* ── A length the idea states that the film is not set to (wave 2 step 3, story-identity U4; the evaluation's A2b). ── */
const EVAL_BRIEF = "Bandwidth leaves the Stone Farmhouse at dawn, walks the path through the Golden Wheat Field to the jetty at the lake, and stops to watch the still water. Quiet and unhurried. About 30 seconds, six shots, two places.";

test("only an unambiguous film length is read from the artist's words", () => {
  assert.equal(fc.directorStatedLengthSeconds(EVAL_BRIEF), 30);
  assert.equal(fc.directorStatedLengthSeconds("A 90-second film about a lighthouse keeper."), 90);
  assert.equal(fc.directorStatedLengthSeconds("It should run about 2 minutes."), 120);
  assert.equal(fc.directorStatedLengthSeconds("The film is roughly three minutes long."), 180);
  assert.equal(fc.directorStatedLengthSeconds("Make it 45 seconds."), 45);
  for (const text of ["She holds her breath for 10 seconds.", "She waits about 10 seconds before turning.", "at 5:30 in the morning", "six shots, two places",
    "About 30 seconds. It should run about 2 minutes.", "A film about a lighthouse."]) {
    assert.equal(fc.directorStatedLengthSeconds(text), null, text);
  }
  const film = seconds => ({ kind: "visual", song: null, voiceover: null, targetDurationSeconds: seconds });
  assert.deepEqual(fc.directorIdeaLengthMismatch(film(180), [EVAL_BRIEF]), { stated: 30, saved: 180 });
  assert.equal(fc.directorIdeaLengthMismatch(film(180), ["About 175 seconds."]), null, "within 10% is the same length");
  assert.equal(fc.directorIdeaLengthMismatch(film(30), [EVAL_BRIEF]), null);
  assert.equal(fc.directorIdeaLengthMismatch(film(180), [EVAL_BRIEF, "Make it 3 minutes."]), null, "a later line replaces the idea's length");
  const song = { kind: "visual", voiceover: null, targetDurationSeconds: 180, song: { ref: { filename: "s.wav", subfolder: "", type: "output" }, durationSeconds: 30, sha256: "a".repeat(64) } };
  assert.equal(fc.directorIdeaLengthMismatch(song, [EVAL_BRIEF]), null, "a song's measured length wins over the typed target");
  assert.equal(fc.directorLengthClock(30), "0:30");assert.equal(fc.directorLengthClock(180), "3:00");
});

/* A point in the story's time, a song's or a walk's length, and a compound length are not a film length the idea states
   differently (review, 2026-11-24): each of these put a false "Your idea says about …" above the Draft press. */
test("a story's own time, another thing's length and a compound length make no false mismatch", () => {
  for (const text of ["She waits. About ten minutes later, the rain stops.", "Around 5 minutes in, she turns.", "It is five minutes to midnight when she wakes.",
    "It is about 10 seconds before she turns.", "The song is about 3 minutes long.", "The song is 3 minutes 30 seconds long.", "30 shots across two places.",
    "She takes a 3-minute walk in the story.", "The walk takes about 3 minutes."]) {
    assert.equal(fc.directorStatedLengthSeconds(text), null, text);
  }
  assert.equal(fc.directorStatedLengthSeconds("The film is 2 minutes 30 seconds."), 150, "one length, not its minutes alone");
  assert.equal(fc.directorStatedLengthSeconds("It should run about 2 minutes in total."), 120);
  assert.equal(fc.directorStatedLengthSeconds("A 90-second film, about 90 seconds long."), 90);
  const film = { kind: "visual", song: null, voiceover: null, targetDurationSeconds: 180 };
  assert.deepEqual(fc.directorIdeaLengthMismatch(film, [EVAL_BRIEF, "About ten minutes later, the rain stops."]), { stated: 30, saved: 180 },
    "a later story beat does not replace the brief's length");
  assert.deepEqual(fc.directorIdeaLengthMismatch({ ...film, targetDurationSeconds: 150 }, ["The film is 2 minutes 30 seconds."]), null);
});

test("the first reply's prompt says the saved length is a setting, and names a different stated length as the artist's only on a mismatch", async context => {
  const mismatched = await film({ brief: EVAL_BRIEF });
  await store.updateProject(mismatched.id, { targetDurationSeconds: 180 });
  const brain = fakeBrain(context, { answer: JSON.stringify(STARTER) });
  await (await POST(post({ text: "What should she feel when she reaches the water?", requestId: randomUUID() }), ctx(mismatched.id))).json();
  const system = brain.completions[0].messages[0].content;
  assert.match(system, /Its saved length is 3:00 \(180 seconds\), which the artist changes on the Brief step\./);
  assert.match(system, /The artist's words mention about 0:30, which is not the saved length; never call either one the film's length\./);
  const matched = await film({ brief: EVAL_BRIEF });
  await store.updateProject(matched.id, { targetDurationSeconds: 30 });
  await (await POST(post({ text: "What should she feel when she reaches the water?", requestId: randomUUID() }), ctx(matched.id))).json();
  const plain = brain.completions[1].messages[0].content;
  assert.match(plain, /Its saved length is 0:30 \(30 seconds\)/);
  assert.doesNotMatch(plain, /not the saved length/, "no mismatch, no sentence");
  assert.equal((await store.getProjectReadOnly(mismatched.id)).targetDurationSeconds, 180, "nothing writes the length");
});

/*
 * A REPLY WHILE A STORY DRAFT WAITS (wave 2 corr-8, 2026-11-24). The evaluation's C1 reply restated the artist's new ending
 * as if it were done and closed on "press Draft the story from this" while draft 1 never changed. With a draft waiting the
 * reply opens "Story draft N is unchanged.", closes on the two ways to change it, carries the draft's binding for its
 * revise press, and never offers Film notes (they read the brief, not the draft). With no draft waiting it is unchanged.
 */
test("a reply while a story draft waits says the draft is unchanged and how to change it; with none the reply is as before", async context => {
  const brief = "Bandwidth leaves the Stone Farmhouse at dawn and walks to the jetty at the lake.";
  const p = await film({ brief }), messageId = randomUUID();
  const draft = { title: "Still Water", outline: "Bandwidth leaves Stone Farmhouse. She walks to Lake Jetty and stops.",
    characters: [{ name: "Bandwidth", role: "walks", design: "A woman in a coat.", castForm: { embodiment: "human", form: "a woman", pronoun: "she" } }],
    locations: [{ name: "Stone Farmhouse", description: "A farmhouse." }, { name: "Lake Jetty", description: "A jetty." }] };
  const recorded = { binding: { projectId: p.id, messageId, revision: 1, contentSha: planningSha(planningJsonValue(draft)), sourceSha: directorStorySourceSha(p) }, content: draft, roomPassId: "draft-room" };
  await appendDirectorMessage(p.id, { role: "assistant", shotId: null, shotLabel: null, text: "Draft 1.", conversation: { kind: "reply", source: "advisor", story: recorded } }, undefined, { id: messageId });
  const offered = { ...STARTER, actions: ["draft-story", "run-film-notes", "open-references"] };
  const brain = fakeBrain(context, { answer: JSON.stringify(offered) });
  const response = await POST(post({ text: "She should feel calmer at the water.", requestId: randomUUID(), replyToMessageId: messageId }), ctx(p.id));
  assert.equal(response.status, 200);
  const body = await response.json(), text = body.assistantMessage.text, starter = body.assistantMessage.conversation.starter;
  assert.ok(text.startsWith("Story draft 1 is unchanged."), text);
  assert.doesNotMatch(text, /Draft the story from this/);
  assert.match(text, /To change it with these words, press “Revise draft 1 with these words”\.$/);
  assert.deepEqual(starter.draftRevision, { binding: recorded.binding });
  assert.ok(!(starter.actions ?? []).includes("run-film-notes"), "Film notes are not offered while a draft waits");
  assert.doesNotMatch(brain.completions[0].messages[0].content, /run-film-notes/, "nor offered to the model");
  assert.equal((await readDirectorStory(await store.getProjectReadOnly(p.id))).proposal.binding.revision, 1, "the draft is unchanged");
  /*
   * A "Fix …" reply to the waiting draft is no planning command and no fixed planning reply (fix round 3, part 2 C): the
   * same lead says the draft is unchanged, and the Revise press is how it changes.
   */
  const fix = await (await POST(post({ text: "Fix the ending: she stays on the jetty.", requestId: randomUUID(), replyToMessageId: messageId }), ctx(p.id))).json();
  assert.ok(fix.assistantMessage.text.startsWith("Story draft 1 is unchanged."), fix.assistantMessage.text);
  assert.match(fix.assistantMessage.text, /To change it with these words, press “Revise draft 1 with these words”\.$/);
  assert.deepEqual(fix.assistantMessage.conversation.starter.draftRevision, { binding: recorded.binding });
  assert.equal((await readDirectorStory(await store.getProjectReadOnly(p.id))).proposal.binding.revision, 1, "the draft is still unchanged");
  /* No draft waiting: the reply is exactly what it was. */
  const plain = await film({ brief });
  const again = await (await POST(post({ text: "She should feel calmer at the water.", requestId: randomUUID() }), ctx(plain.id))).json();
  assert.equal(again.assistantMessage.text, fc.directorStarterText(fc.parseDirectorStarterAnswer(offered)));
  assert.equal(again.assistantMessage.conversation.starter.draftRevision, undefined);
  assert.ok(again.assistantMessage.conversation.starter.actions.includes("run-film-notes"));
});

/* Review of d1104688: the writer's rules carry what the library records; an outline that repeats a recorded form repeats a fact. */
test("a story outline that repeats what the library records about a character is drafted: the recorded form is a fact, not an instruction", async () => {
  const name = "Glimmerwisp", form = "a small being of light that drifts above the water at dusk";
  const record = (await characterStore.listCharacters()).find(row => row.name === name) ?? await characterStore.createCharacter({ name, description: "" });
  await characterStore.updateCharacter(record.id, { castForm: { embodiment: "light-being", form, pronoun: "it" } });
  const p = await film({ castPolicy: "single" });
  const outline = `${name} is ${form}, and it leaves Reed Shallows for Stone Pier as night falls.`;
  let system = null;
  const result = await executeDirectorStoryCommand({ projectId: p.id, requestId: randomUUID(), userMessageId: randomUUID(), assistantMessageId: randomUUID(),
    command: { kind: "propose-story", sourceSha: directorStorySourceSha(p), note: `A short film about ${name} at the lake.` } }, { brain: async messages => {
    system = messages[0].content;
    return JSON.stringify({ title: "Dusk", outline,
      characters: [{ name, role: "lead", design: "It drifts toward the pier.", castForm: { embodiment: "light-being", form, pronoun: "it" }, existing: true }],
      locations: [{ name: "Reed Shallows", description: "Where it starts." }, { name: "Stone Pier", description: "Where it ends." }] });
  }, queue: async () => { throw new Error("A draft cannot queue planning"); } });
  assert.ok(system.includes(`which the outline must keep: ${name} is ${form} (it)`), "precondition: the recorded form is inside the writer's rules");
  assert.equal(result.story.content.outline, outline);
});

/* Third check (b62e4938): a library form whose clause reads as a directive ("…you hear…") is still a fact, because the
   writer's rules are read without what the library records. */
test("a story outline that repeats a recorded form addressed to \"you\" is drafted: the library's words are never the writer's instruction", async () => {
  const name = "Echo", form = "a voice you hear before you see her";
  const record = (await characterStore.listCharacters()).find(row => row.name === name) ?? await characterStore.createCharacter({ name, description: "" });
  await characterStore.updateCharacter(record.id, { castForm: { embodiment: "other", form, pronoun: "she" } });
  const p = await film({ castPolicy: "single" });
  const outline = `${name} is ${form}, and she crosses Reed Shallows to Stone Pier at night.`;
  let system = null;
  const result = await executeDirectorStoryCommand({ projectId: p.id, requestId: randomUUID(), userMessageId: randomUUID(), assistantMessageId: randomUUID(),
    command: { kind: "propose-story", sourceSha: directorStorySourceSha(p), note: `A short film about ${name} at the lake.` } }, { brain: async messages => {
    system = messages[0].content;
    return JSON.stringify({ title: "Night Crossing", outline,
      characters: [{ name, role: "lead", design: "She crosses to the pier.", castForm: { embodiment: "other", form, pronoun: "she" }, existing: true }],
      locations: [{ name: "Reed Shallows", description: "Where she starts." }, { name: "Stone Pier", description: "Where she ends." }] });
  }, queue: async () => { throw new Error("A draft cannot queue planning"); } });
  assert.ok(system.includes(`which the outline must keep: ${name} is ${form} (she)`), "precondition: the recorded form is inside the writer's rules");
  assert.equal(result.story.content.outline, outline);
});
