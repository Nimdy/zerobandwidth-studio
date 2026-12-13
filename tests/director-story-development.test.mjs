import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";

const store = await import("@/lib/projects/store");
const { appendDirectorMessage, readDirectorMessages } = await import("@/lib/projects/director");
const { executeDirectorStoryCommand, readDirectorStory, directorStorySourceSha, parseDirectorStoryCommand, typedDirectorStoryCommand, storyStaleNamedPlaces } = await import("@/lib/director/story-development-server");
const { POST, GET } = await import("@/app/api/projects/[projectId]/director/route");
const { planningSha, planningJsonValue } = await import("@/lib/projects/planning/staleness");
const { queuePlanningRun } = await import("@/lib/projects/planning/planning-route-server");

const content = () => ({ title: "After the Rain", outline: "Tessa and Orin leave Alder Rain Shelter. Tessa leads Orin into Alder Hillside Garden. They stop together as sunlight reaches the wet trees.",
  characters: [{ name: "Tessa", role: "leads the walk", design: "An adult woman in a mustard raincoat." }, { name: "Orin", role: "follows and notices the sunlight", design: "An adult man in a navy work jacket." }],
  locations: [{ name: "Alder Rain Shelter", description: "A simple open shelter above the garden." }, { name: "Alder Hillside Garden", description: "An adjoining terraced garden with wet trees." }] });
async function project() { return store.createProject({ name: `Story sandbox ${randomUUID()}`, kind: "visual", castPolicy: "ensemble", directorCastsLibrary: false, targetDurationSeconds: 90 }); }
async function proposal(p, value = content()) {
  const assistantMessageId = randomUUID();
  const result = await executeDirectorStoryCommand({ projectId: p.id, requestId: randomUUID(), userMessageId: randomUUID(), assistantMessageId,
    command: { kind: "propose-story", sourceSha: directorStorySourceSha(p), note: "Invent a new film with two new people and two new places." } },
  { brain: async () => JSON.stringify(value), queue: async () => { throw new Error("Proposal must not queue planning"); } });
  await appendDirectorMessage(p.id, { role: "assistant", shotId: null, shotLabel: null, text: result.text, roomPassId: result.roomPassId,
    conversation: { kind: "reply", source: "advisor", story: result.story } }, undefined, { id: assistantMessageId });
  return result.story;
}
const action = (p, command) => ({ projectId: p.id, requestId: randomUUID(), userMessageId: randomUUID(), assistantMessageId: randomUUID(), command });

test("a proposal request stays actionable when adoption and rendering are expressly withheld", async () => {
  const p = await project(), reading = await readDirectorStory(p);
  const text = "Propose an original story. Do not adopt it, start Film Notes or generate images yet.";
  assert.deepEqual(typedDirectorStoryCommand(text,reading),{kind:"propose-story",sourceSha:reading.sourceSha,note:text});
  assert.equal(typedDirectorStoryCommand("Do not propose an original story.",reading),null);
  assert.equal(typedDirectorStoryCommand("I don't want you to propose a story yet.",reading),null);
  assert.equal(typedDirectorStoryCommand("Never write a story for this project.",reading),null);
});

test("a real proposal record changes no source, board, Shot or acceptance and survives rereading", async () => {
  const p = await project(), before = await store.getProjectReadOnly(p.id), draft = await proposal(p);
  assert.deepEqual(await store.getProjectReadOnly(p.id), before);
  const reading = await readDirectorStory(before);
  assert.deepEqual(reading.proposal, draft);
  assert.equal(reading.adoption, null);
  assert.equal(reading.stale, false);
  assert.equal(draft.content.outline, content().outline);
  assert.ok(draft.roomPassId);
});

test("explicit adoption saves the exact approved outline and queues only Film Notes", async () => {
  const p = await project(), draft = await proposal(p), calls = [];
  const result = await executeDirectorStoryCommand(action(p, { kind: "adopt-story", binding: draft.binding }), { queue: async (...args) => {
    calls.push(args); return { status: 202, body: { planningJobId: "sandbox-planning-job" } };
  } });
  const saved = await store.getProjectReadOnly(p.id);
  assert.equal(saved.treatment, draft.content.outline);
  assert.equal(saved.brief, "", "the adopted story is the Film's one source of words; the idea stays in the conversation");
  assert.equal(saved.name, p.name, "the name the artist gave the piece stays (owner's film, 2026-11-19)");
  assert.equal(saved.storyboardBoard, undefined);
  assert.equal(saved.shots.length, 0);
  assert.deepEqual(calls, [[p.id, "film-notes", { key: "", fresh: false }, {projectSourceSha:directorStorySourceSha(saved)}]]);
  assert.equal(result.storyDecision.contentSha, draft.binding.contentSha);
  assert.equal(result.storyDecision.sourceSha, directorStorySourceSha(saved));
  await appendDirectorMessage(p.id, { role: "assistant", shotId: null, shotLabel: null, text: result.text, conversation: { kind: "reply", source: "system", storyDecision: result.storyDecision } });
  const reread = await readDirectorStory(saved);
  assert.deepEqual(reread.adoptedProposal, draft);
  assert.deepEqual(reread.adoption, result.storyDecision);
});

/*
 * THE ARTIST'S NAME STAYS (owner's film, 2026-11-19: "Bandwidth: Four Seasons" became "The Road That Remembers").
 * Break-tested on the Spark: with adoption writing the story's title over every name, this test fails.
 */
test("adoption names the piece after its story only while the piece has no name of its own", async () => {
  const queue = async () => ({ status: 202, body: { planningJobId: "sandbox-planning-job" } });
  const named = await project(), unnamed = await store.createProject({ name: store.DEFAULT_PROJECT_NAME, kind: "visual", castPolicy: "ensemble", directorCastsLibrary: false, targetDurationSeconds: 90 });
  for (const p of [named, unnamed]) {
    const draft = await proposal(p);
    await executeDirectorStoryCommand(action(p, { kind: "adopt-story", binding: draft.binding }), { queue });
  }
  const [keptName, titled] = [await store.getProjectReadOnly(named.id), await store.getProjectReadOnly(unnamed.id)];
  assert.equal(keptName.name, named.name, "a name the artist typed is never replaced");
  assert.equal(titled.name, content().title, "a piece with the default name takes its story's title");
  assert.deepEqual([keptName.treatment, titled.treatment], [content().outline, content().outline]);
});

test("source drift after review refuses adoption before writing or queuing", async () => {
  const p = await project(), draft = await proposal(p);
  await store.updateProject(p.id, { brief: "Another tab changed the artist's story." });
  const before = await store.getProjectReadOnly(p.id);
  let queued = false;
  await assert.rejects(executeDirectorStoryCommand(action(p, { kind: "adopt-story", binding: draft.binding }), { queue: async () => { queued = true; throw new Error("wrong"); } }), /Story draft 1 was written before the film.s brief, story text, name, length or cast policy last changed/);
  assert.equal(queued, false);
  assert.deepEqual(await store.getProjectReadOnly(p.id), before);
});

test("the project writer rechecks source inside its write lock", async () => {
  const p = await project(), sha = directorStorySourceSha(p);
  await store.updateProject(p.id, { treatment: "The artist's concurrent source." });
  assert.deepEqual(await store.adoptProjectStoryIfCurrent(p.id, sha, content()), { outcome: "stale" });
  assert.equal((await store.getProjectReadOnly(p.id)).treatment, "The artist's concurrent source.");
});

test("adoption cannot overwrite a project name changed after the proposal was read", async () => {
  const p = await project(), draft = await proposal(p);
  await store.updateProject(p.id, { name: "The artist's newer title" });
  await assert.rejects(executeDirectorStoryCommand(action(p, { kind: "adopt-story", binding: draft.binding })), /Story draft 1 was written before the film.s brief, story text, name, length or cast policy last changed/);
  assert.equal((await store.getProjectReadOnly(p.id)).name, "The artist's newer title");
});

test("a revision arriving during the asynchronous project write refuses adoption at final commit", async (t) => {
  const p = await project(), draft = await proposal(p), before = await store.getProjectReadOnly(p.id), original = fs.writeFile.bind(fs);
  let armed = true;
  t.mock.method(fs, "writeFile", async (...args) => {
    const result = await original(...args);
    if (armed && String(args[0]).includes(".db.") && String(args[0]).endsWith(".tmp")) {
      armed = false;
      const revised = { ...draft.content, outline: `${draft.content.outline} They take shelter again.` }, messageId = randomUUID();
      await appendDirectorMessage(p.id, { role: "assistant", shotId: null, shotLabel: null, text: revised.outline,
        conversation: { kind: "reply", source: "advisor", story: { ...draft, content: revised,
          binding: { ...draft.binding, messageId, revision: 2, contentSha: planningSha(planningJsonValue(revised)) } } } }, undefined, {id:messageId});
    }
    return result;
  });
  await assert.rejects(executeDirectorStoryCommand(action(p, {kind:"adopt-story",binding:draft.binding})), /proposal changed before adoption/i);
  assert.equal(armed, false);
  assert.deepEqual(await store.getProjectReadOnly(p.id), before);
});

test("planning admission checks the source identity supplied by story adoption", async () => {
  const p = await project(), sourceSha = directorStorySourceSha(p);
  await store.updateProject(p.id, {treatment:"A concurrent source change."});
  await assert.rejects(queuePlanningRun(p.id,"film-notes",{key:""},{projectSourceSha:sourceSha}), /approved story source changed/i);
});

test("a source change during asynchronous planning inputs refuses admission before creating a job", async () => {
  const p = await project(), sourceSha = directorStorySourceSha(p);
  const {registerPlanningPass} = await import("@/lib/projects/planning/registry");
  const {listPlanningJobs} = await import("@/lib/projects/planning/job-store");
  const stage = `story-source-race-${randomUUID()}`;
  const unregister = registerPlanningPass(stage, {kind:stage,passVersion:"source-race@1",inputs:async () => {
    await store.updateProject(p.id,{treatment:"The artist changed the story during input resolution."});
    return {};
  },run:async () => ({content:{}})});
  try {
    await assert.rejects(queuePlanningRun(p.id,stage,{key:""},{projectSourceSha:sourceSha}), /approved story source changed/i);
    assert.deepEqual(listPlanningJobs(p.id),[]);
  } finally {unregister();}
});

test("another project's proposal and altered content hashes cannot be adopted", async () => {
  const p = await project(), other = await project(), draft = await proposal(p);
  const noQueue = { queue: async () => { throw new Error("must not queue"); } };
  await assert.rejects(executeDirectorStoryCommand(action(other, { kind: "adopt-story", binding: draft.binding }), noQueue), /not the current story/i);
  await assert.rejects(executeDirectorStoryCommand(action(p, { kind: "adopt-story", binding: { ...draft.binding, contentSha: "f".repeat(64) } }), noQueue), /not the current story/i);
});

test("a failed planning admission leaves the exact adoption visible and retryable without inventing a job", async () => {
  const p = await project(), draft = await proposal(p);
  const result = await executeDirectorStoryCommand(action(p, { kind: "adopt-story", binding: draft.binding }), { queue: async () => { throw new Error("Planner unavailable"); } });
  assert.equal(result.storyDecision.planningJobId, null);
  assert.match(result.text, /story is saved, but Film Notes did not start: Planner unavailable/);
  assert.equal((await store.getProjectReadOnly(p.id)).treatment, draft.content.outline);
  const recovered = await readDirectorStory(await store.getProjectReadOnly(p.id));
  assert.equal(recovered.adoption.proposalMessageId, draft.binding.messageId);
  assert.equal(recovered.adoption.planningJobId, null);
  assert.deepEqual(recovered.adoptedProposal, draft);
});

test("revision preserves the original proposal and does not adopt the new words", async () => {
  const p = await project(), draft = await proposal(p), changed = { ...content(), outline: "Tessa waits at Alder Rain Shelter. Orin leads the walk into Alder Hillside Garden. Together they watch the trees brighten." };
  const result = await executeDirectorStoryCommand(action(p, { kind: "revise-story", binding: draft.binding, note: "Make Orin lead." }), { brain: async () => JSON.stringify(changed) });
  assert.equal(result.story.binding.revision, 2);
  assert.equal(result.story.content.outline, changed.outline);
  assert.equal((await readDirectorMessages(p.id)).find(row => row.id === draft.binding.messageId).conversation.story.content.outline, draft.content.outline);
  assert.equal((await store.getProjectReadOnly(p.id)).treatment, undefined);
});

/* Four Seasons take 2 (2026-11-19), replayed on the 4B (2026-11-20): the revision copied The Cabin's description back
   unchanged 3 in 3, "does not enter" and all; one repair naming the place rewrote it 3 in 3. */
test("a revision that leaves a place the request names word for word goes back once, naming the place", async () => {
  const p = await project(), draft = await proposal(p);
  const note = "At the end they shelter again: Tessa and Orin go back inside the shelter. Remove the line saying the shelter stays empty.";
  const stale = { ...content(), outline: "Tessa and Orin leave Alder Rain Shelter. Tessa leads Orin into Alder Hillside Garden. They walk back and go inside Alder Rain Shelter." };
  const fixed = { ...stale, locations: [{ name: "Alder Rain Shelter", description: "A simple open shelter above the garden, where they come back in out of the rain." }, stale.locations[1]] };
  const asked = [];
  const result = await executeDirectorStoryCommand(action(p, { kind: "revise-story", binding: draft.binding, note }),
    { brain: async (messages) => { asked.push(messages); return JSON.stringify(asked.length === 1 ? stale : fixed); } });
  assert.equal(asked.length, 2, "one repair");
  assert.match(asked[1].at(-1).content, /^Your revision left the description of Alder Rain Shelter exactly as it was, but the request changes it: At the end they shelter again/);
  assert.equal(result.story.content.locations[0].description, fixed.locations[0].description);
  const quiet = [];
  await executeDirectorStoryCommand(action(p, { kind: "revise-story", binding: draft.binding, note: "Make Orin lead." }),
    { brain: async (messages) => { quiet.push(messages); return JSON.stringify({ ...content(), outline: "Orin leads Tessa from Alder Rain Shelter into Alder Hillside Garden." }); } });
  assert.equal(quiet.length, 1, "a request that names no place asks once");
  const broken = [];
  const kept = await executeDirectorStoryCommand(action(p, { kind: "revise-story", binding: draft.binding, note }),
    { brain: async (messages) => { broken.push(messages); return broken.length === 1 ? JSON.stringify(stale) : "not json"; } });
  assert.equal(broken.length, 2); assert.equal(kept.story.content.outline, stale.outline, "an unreadable repair keeps the first answer");
});

test("a place counts as named by a whole word of its name, never by an article or a word inside another", () => {
  const before = content(), after = { ...content(), outline: "x" };
  assert.deepEqual(storyStaleNamedPlaces(before, after, "Change the shelter so it has a roof."), ["Alder Rain Shelter"]);
  assert.deepEqual(storyStaleNamedPlaces(before, after, "Make the garden wetter."), ["Alder Hillside Garden"]);
  assert.deepEqual(storyStaleNamedPlaces(before, after, "Make the rainshelters plural and the ending happier."), [], "inside another word is not named");
  assert.deepEqual(storyStaleNamedPlaces(before, { ...after, locations: [{ ...after.locations[0], description: "Changed." }, after.locations[1]] }, "Change the shelter."), [], "a changed description is not stale");
});

test("LLM output cannot add executable actions to a story proposal", async () => {
  const p = await project();
  await assert.rejects(proposal(p, { ...content(), execute: [{ render: "unlimited" }] }), /unsupported fields/);
  assert.equal((await store.getProjectReadOnly(p.id)).shots.length, 0);
  assert.equal(parseDirectorStoryCommand({ kind: "run-anything", command: "shell" }), null);
});

test("a chat request creates exactly one new Film project across request retries", async () => {
  const p = await project(), requestId = randomUUID(), input = { text: "Create a new film project named New Dawn lasting 90 seconds.", requestId,
    command: { kind: "create-film", name: "New Dawn", targetSeconds: 90 } }, before = await store.getProjectReadOnly(p.id);
  const request = () => new Request("http://sandbox/director", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
  const context = { params: Promise.resolve({ projectId: p.id }) }, first = await POST(request(), context), a = await first.json(), second = await POST(request(), context), b = await second.json();
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.equal(a.project.id, b.project.id);
  assert.notEqual(a.project.id, p.id);
  assert.equal(a.project.directorCastsLibrary, false);
  assert.equal(a.project.shots.length, 0);
  assert.deepEqual(await store.getProjectReadOnly(p.id), before);
});

const formattingText = 'As the simulated filmmaker, revise the story formatting only; insert a blank line immediately before "Tessa leads Orin into Alder Hillside Garden"; preserve every existing word and asset description. Do not adopt or generate anything.';
async function adoptedStory(value = content()) {
  const p = await project(), draft = await proposal(p, value);
  await executeDirectorStoryCommand(action(p, { kind: "adopt-story", binding: draft.binding }), { queue: async () => ({ body: { planningJobId: "original-notes-fixture" } }) });
  return { p: await store.getProjectReadOnly(p.id), draft };
}
async function formatRequest(p, text = formattingText, actualText = text) {
  const reading = await readDirectorStory(p), command = typedDirectorStoryCommand(text, reading);
  const turn = await appendDirectorMessage(p.id, { role: "user", shotId: null, shotLabel: null, text: actualText, conversation: { kind: "reply", source: "agent" } });
  const request = { ...action(p, command), userMessageId: turn.id };
  const result = await executeDirectorStoryCommand(request, { brain: async () => assert.fail("A format-only proposal never invokes a model"), queue: async () => assert.fail("An unaccepted formatting proposal never queues planning") });
  return { result, request, reading, turn };
}

test("artist-only formatting creates one unaccepted source-bound Story revision with no model, preserving every original codepoint and asset", async () => {
  const { p, draft } = await adoptedStory(), before = await store.getProjectReadOnly(p.id);
  const { result, turn } = await formatRequest(p);
  const at = draft.content.outline.indexOf("Tessa leads Orin into Alder Hillside Garden");
  assert.equal(result.story.content.outline, `${draft.content.outline.slice(0, at)}\n\n${draft.content.outline.slice(at)}`);
  assert.equal(result.story.content.outline.length, draft.content.outline.length + 2);
  assert.deepEqual({ ...result.story.content, outline: draft.content.outline }, draft.content);
  assert.equal(result.story.roomPassId, null); assert.equal(result.story.origin, "artist-formatting");
  assert.deepEqual(result.story.formatting.parent, draft.binding); assert.equal(result.story.formatting.userMessageId, turn.id);
  assert.equal(result.story.formatting.actor, "agent"); assert.equal(result.story.formatting.insertion, "\n\n");
  assert.equal(result.story.binding.revision, 2); assert.equal(result.story.binding.sourceSha, directorStorySourceSha(p));
  assert.equal(result.story.binding.contentSha, planningSha(planningJsonValue(result.story.content)));
  assert.deepEqual(await store.getProjectReadOnly(p.id), before);
});

test("formatting refuses stale source, wrong binding, ambiguous or absent anchor and extra creative edits before any completion", async () => {
  const { p } = await adoptedStory(), reading = await readDirectorStory(p), before = await store.getProjectReadOnly(p.id);
  assert.throws(() => typedDirectorStoryCommand(formattingText, reading, "a-different-story"), /current story|exact story/i);
  for (const text of [
    formattingText.replace('"Tessa leads Orin into Alder Hillside Garden"', '"Tessa"'),
    formattingText.replace('"Tessa leads Orin into Alder Hillside Garden"', '"a boundary absent from the story"'),
    formattingText.replace("preserve every existing word and asset description", "change Tessa's coat to green"),
  ]) await assert.rejects(formatRequest(p, text), /unique|once|boundary|anchor|format|preserve/i);
  await assert.rejects(formatRequest(p, formattingText, "What should happen next?"), /recorded|request|format/i);
  assert.deepEqual(await store.getProjectReadOnly(p.id), before);
  await store.updateProject(p.id, { brief: "Concurrent artist edit" });
  // The command was read before the brief changed; the owner refuses with the cause (R6, 2026-11-23).
  await assert.rejects(formatRequest(p), /A brief was written after you adopted story version 1/);
  const already = content(); already.outline = already.outline.replace("Tessa leads", "\n\nTessa leads");
  const separated = await adoptedStory(already);
  await assert.rejects(formatRequest(separated.p), /already.*line|no.*format/i);
});

test("the existing adoption owner adopts the reviewed formatting revision and queues Notes against its honest new source", async () => {
  const { p, draft } = await adoptedStory(), { result, request } = await formatRequest(p);
  await appendDirectorMessage(p.id, { role: "assistant", shotId: null, shotLabel: null, text: result.text, conversation: { kind: "reply", source: "agent", story: result.story } }, undefined, { id: request.assistantMessageId });
  const reading = await readDirectorStory(p), calls = [];
  assert.equal(reading.proposal.binding.messageId, result.story.binding.messageId); assert.equal(reading.adoptedProposal.binding.messageId, draft.binding.messageId);
  const command = typedDirectorStoryCommand("Adopt this exact story.", reading, result.story.binding.messageId);
  const saved = await executeDirectorStoryCommand(action(p, command), { queue: async (...args) => { calls.push(args); return { body: { planningJobId: "formatted-notes-fixture" } }; }, brain: async () => assert.fail("Adoption does not generate a story") });
  assert.equal(saved.project.treatment, result.story.content.outline); assert.notEqual(directorStorySourceSha(saved.project), directorStorySourceSha(p));
  assert.equal(saved.project.directorStoryAdoption.proposalMessageId, result.story.binding.messageId);
  assert.deepEqual(calls, [[p.id, "film-notes", { key: "", fresh: false }, { projectSourceSha: directorStorySourceSha(saved.project) }]]);
  assert.deepEqual((await readDirectorMessages(p.id)).find(row => row.id === draft.binding.messageId).conversation.story, draft);
});

test("ordinary Director formatting POST survives refresh/replay and never pretends it was an LLM completion", async context => {
  context.mock.method(globalThis, "fetch", async () => { throw new Error("Formatting must not contact any model or GPU"); });
  const { p } = await adoptedStory(), before = await store.getProjectReadOnly(p.id), body = { requestId: randomUUID(), text: formattingText };
  const request = () => new Request("http://fixture/director", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const ctx = { params: Promise.resolve({ projectId: p.id }) }, first = await POST(request(), ctx), result = await first.json();
  assert.equal(first.status, 200, JSON.stringify(result)); assert.equal(result.assistantMessage.conversation.source, "agent");
  assert.equal(result.assistantMessage.roomPassId, undefined); assert.equal(result.assistantMessage.conversation.story.roomPassId, null);
  const replay = await POST(request(), ctx), replayed = await replay.json(); assert.equal(replay.status, 200); assert.equal(replayed.replayed, true);
  assert.equal(replayed.assistantMessage.id, result.assistantMessage.id);
  const fresh = await GET(new Request("http://fixture/director"), ctx), refreshed = await fresh.json(); assert.equal(fresh.status, 200);
  assert.equal(refreshed.state.story.proposal.binding.contentSha, result.assistantMessage.conversation.story.binding.contentSha);
  assert.deepEqual(await store.getProjectReadOnly(p.id), before);
});

/* Four Seasons take 2, 2026-11-19: The Cabin's description stopped at the 700-character cap on "It is a慰". */
test("a story field the decoder cut at its cap ends at its last whole sentence; a field under its cap is kept byte for byte", async () => {
  const { endAtSentence } = await import("@/lib/director/story-development-server");
  const cut = `${"The cabin stands at the top of the hill. Snow banks against its door. ".repeat(12)}It is a慰`.slice(-700);
  assert.equal(cut.length, 700);
  const value = content();
  value.locations[1] = { ...value.locations[1], description: cut };
  const p = await project(), draft = await proposal(p, value);
  const kept = draft.content.locations[1].description;
  assert.ok(kept.endsWith("."), kept.slice(-40));
  assert.doesNotMatch(kept, /慰|It is a$/);
  assert.ok(cut.startsWith(kept));
  assert.equal(draft.content.locations[0].description, content().locations[0].description, "under its cap: unchanged");
  assert.equal(endAtSentence("Fine words. No end", 18), "Fine words.");
  assert.equal(endAtSentence("no sentence end here at all", 10), "no sentence end here at all", "nothing to end at: left as it was");
});

/*
 * A LENGTH CHANGE KEEPS THE ADOPTION (story-identity U1, 2026-11-23). Film Notes that did not start at adoption can be
 * started after the Brief step's Length > Save, and its job is recorded on the same adoption marker.
 */
test("after a length change, Film Notes starts from the kept adoption and is recorded on its marker", async context => {
  // The PATCH owner's maintenance admission reads ComfyUI's queue: an empty one, never the live service.
  context.mock.method(globalThis, "fetch", async url => {
    if (new URL(String(url)).pathname === "/queue") return Response.json({ queue_running: [], queue_pending: [] });
    throw new Error("No model or network may be reached here");
  });
  const { applyProjectEdit } = await import("@/lib/projects/project-edit-server");
  const p = await project(), draft = await proposal(p);
  const adopted = await executeDirectorStoryCommand(action(p, { kind: "adopt-story", binding: draft.binding }), { queue: async () => { throw new Error("Planner unavailable"); } });
  assert.equal(adopted.storyDecision.planningJobId, null);
  const marker = structuredClone((await store.getProjectReadOnly(p.id)).directorStoryAdoption);
  await applyProjectEdit(p.id, { targetDurationSeconds: 30 });
  const changed = await store.getProjectReadOnly(p.id), reading = await readDirectorStory(changed);
  assert.equal(reading.adoption?.proposalMessageId, draft.binding.messageId, "the story is still adopted");
  const calls = [];
  const started = await executeDirectorStoryCommand(action(p, { kind: "start-film-planning", sourceSha: reading.sourceSha }),
    { queue: async (...args) => { calls.push(args); return { body: { planningJobId: "job-2" } }; } });
  assert.equal(started.planningJobId, "job-2");
  assert.deepEqual(calls, [[p.id, "film-notes", { key: "", fresh: false }, { projectSourceSha: directorStorySourceSha(changed) }]]);
  const saved = await store.getProjectReadOnly(p.id);
  assert.deepEqual(saved.directorStoryAdoption, { ...marker, planningJobId: "job-2" }, "only the job is recorded; the source at adoption stays");
});

/*
 * R6 (Director evaluation 2026-11-23): "The source changed or this exact story is already adopted. Review the current
 * source before revising or adopting it." named two causes and gave no way on. Each cause now has its own sentence and
 * its next press, the same words the story card shows.
 */
test("a refused adoption names its one cause and the next press", async () => {
  const noQueue = { queue: async () => { throw new Error("A refused adoption must not queue planning"); } };
  const refusal = async (p, binding, expected) => {
    const before = await store.getProjectReadOnly(p.id);
    await assert.rejects(executeDirectorStoryCommand(action(p, { kind: "adopt-story", binding }), noQueue), error => {
      assert.equal(error.status, 409);
      assert.equal(error.message, expected);
      assert.doesNotMatch(error.message, /source changed or this exact story is already adopted/i);
      return true;
    });
    assert.deepEqual(await store.getProjectReadOnly(p.id), before, "a refusal writes nothing");
  };
  const started = await adoptedStory();
  await refusal(started.p, started.draft.binding, "Story version 1 is already adopted, so there is nothing to adopt again. Film Notes has already been started from it.");
  const waiting = await project(), waitingDraft = await proposal(waiting);
  await executeDirectorStoryCommand(action(waiting, { kind: "adopt-story", binding: waitingDraft.binding }), { queue: async () => { throw new Error("Planner unavailable"); } });
  await refusal(waiting, waitingDraft.binding, "Story version 1 is already adopted, so there is nothing to adopt again. Press Start Film Notes to plan from it.");
  await store.updateProject(started.p.id, { treatment: `${started.draft.content.outline} Rain begins again.` });
  await refusal(started.p, started.draft.binding, "The film's story text was changed after you adopted story version 1, so it no longer counts as the film's story and its people and places cannot be planned from. Put the adopted text back on the Brief step, or ask me to write the story again and adopt the new draft.");
  await store.updateProject(waiting.id, { brief: "A new idea written on the Brief step." });
  await refusal(waiting, waitingDraft.binding, "A brief was written after you adopted story version 1, and an adopted story counts only while the brief is empty, so its people and places cannot be planned from. Clear the brief on the Brief step to keep this story, or ask me to write the story again from the brief and adopt the new draft.");
  const pending = await project(), pendingDraft = await proposal(pending);
  await store.updateProject(pending.id, { targetDurationSeconds: 30 });
  await refusal(pending, pendingDraft.binding, "Story draft 1 was written before the film's brief, story text, name, length or cast policy last changed, so it no longer fits the film as it is now and cannot be adopted or revised. Ask me to write the story again and adopt the new draft.");
  const reading = await readDirectorStory(await store.getProjectReadOnly(started.p.id));
  assert.deepEqual(reading.lapsed, { proposalMessageId: started.draft.binding.messageId, cause: "story-text" });
});

/*
 * ADOPTION REPLACES THE BRIEF, AND KEEPS IT (story-identity U3, Director evaluation 2026-11-23, #7). The eval's brief
 * was emptied by its adoption with nothing said and kept nowhere on the project. The marker now keeps the exact words
 * it cleared, in no hash and no fence, and the adopt reply says so only when a brief was replaced.
 */
const EVAL_BRIEF = "Bandwidth leaves the Stone Farmhouse at dawn, walks the path through the Golden Wheat Field to the jetty at the lake, and stops to watch the still water. Quiet and unhurried. About 30 seconds, six shots, two places.";
const BRIEF_SENTENCE = "Your starting idea (the brief) is now replaced by this story; its words are kept with the adoption on the Brief step.";
const LENGTH_SENTENCE = "Your idea said about 0:30; the film is set to 3:00. Change it on the Brief step's Length if you want; the story stays adopted.";
test("adoption keeps the brief it replaces word for word and says so, and adds nothing when there was no brief", async () => {
  const { filmPlanningSourceShas } = await import("@/lib/projects/planning/film-sources-server");
  const { pickProjectEdit } = await import("@/lib/projects/contracts");
  /* The queued job's record, read back by the owner (S1): "queued" is said from it, never from the id alone. */
  const queue = async () => ({ body: { planningJobId: "notes-job" } }), job = id => ({ id, status: "queued", error: null });
  const briefed = await store.createProject({ name: `Briefed ${randomUUID()}`, kind: "visual", castPolicy: "ensemble", directorCastsLibrary: false, targetDurationSeconds: 180, brief: EVAL_BRIEF });
  assert.equal(briefed.brief, EVAL_BRIEF);
  const draft = await proposal(briefed);
  const result = await executeDirectorStoryCommand(action(briefed, { kind: "adopt-story", binding: draft.binding }), { queue, job });
  const saved = await store.getProjectReadOnly(briefed.id);
  assert.equal(saved.directorStoryAdoption.replacedBrief, EVAL_BRIEF, "the replaced brief is kept byte for byte");
  assert.equal(saved.brief, "", "the brief is still cleared, so the story is the film's one source of words");
  assert.equal(saved.treatment, draft.content.outline);
  const without = structuredClone(saved); delete without.directorStoryAdoption.replacedBrief;
  assert.equal(directorStorySourceSha(saved), directorStorySourceSha(without), "the field is in no story source");
  assert.deepEqual([...filmPlanningSourceShas(saved)], [...filmPlanningSourceShas(without)], "nor in any planning source");
  assert.equal(result.text, `Adopted story version 1 exactly as reviewed. ${BRIEF_SENTENCE} ${LENGTH_SENTENCE} Film Notes is queued with the existing Planner; its reading remains unaccepted. No images or video were authorized.`,
    "the idea's 30 seconds beside the saved 3:00 is said, and nothing is written (story-identity U4)");
  assert.equal(saved.targetDurationSeconds, 180, "the saved length is unchanged");
  assert.equal((await readDirectorStory(saved)).adoption?.proposalMessageId, draft.binding.messageId, "a marker carrying the field reads as adopted");

  const revised = await proposal(saved, { ...content(), outline: `${content().outline} Rain begins again.` });
  const again = await executeDirectorStoryCommand(action(saved, { kind: "adopt-story", binding: revised.binding }), { queue });
  assert.equal((await store.getProjectReadOnly(briefed.id)).directorStoryAdoption.replacedBrief, EVAL_BRIEF, "adopting a revision keeps the words the first adoption replaced");
  assert.doesNotMatch(again.text, /starting idea|brief/i, "this adoption replaced no brief, so it says nothing of one");

  // A brief written on the Brief step keeps the artist's spacing and line breaks, and so do the kept words.
  const spaced = await project(), spacedBrief = "  Dawn at the farmhouse.\n\nThen the jetty, and the still lake.  \n";
  await store.updateProject(spaced.id, { brief: spacedBrief });
  const spacedProject = await store.getProjectReadOnly(spaced.id);
  assert.equal(spacedProject.brief, spacedBrief, "the fixture's brief is stored as typed");
  const spacedDraft = await proposal(spacedProject);
  await executeDirectorStoryCommand(action(spaced, { kind: "adopt-story", binding: spacedDraft.binding }), { queue });
  assert.equal((await store.getProjectReadOnly(spaced.id)).directorStoryAdoption.replacedBrief, spacedBrief, "kept byte for byte, spacing included");

  /* The same idea on a Film set to its stated length says nothing of length (story-identity U4). */
  const matched = await store.createProject({ name: `Matched ${randomUUID()}`, kind: "visual", castPolicy: "ensemble", directorCastsLibrary: false, targetDurationSeconds: 30, brief: EVAL_BRIEF });
  const matchedResult = await executeDirectorStoryCommand(action(matched, { kind: "adopt-story", binding: (await proposal(matched)).binding }), { queue, job });
  assert.equal(matchedResult.text, `Adopted story version 1 exactly as reviewed. ${BRIEF_SENTENCE} Film Notes is queued with the existing Planner; its reading remains unaccepted. No images or video were authorized.`);

  const plain = await project(), plainDraft = await proposal(plain);
  const plainResult = await executeDirectorStoryCommand(action(plain, { kind: "adopt-story", binding: plainDraft.binding }), { queue });
  assert.equal(Object.hasOwn((await store.getProjectReadOnly(plain.id)).directorStoryAdoption, "replacedBrief"), false, "no brief, no field");
  assert.doesNotMatch(plainResult.text, /starting idea|brief/i);
  assert.equal(Object.hasOwn(pickProjectEdit({ directorStoryAdoption: { replacedBrief: "forged" }, brief: "x" }), "directorStoryAdoption"), false, "the field is never PATCH input");
});

/*
 * WITH A MARKER, ONLY THE MARKER ADOPTS (wave-2 review of story-identity U1, 2026-11-23). The conversation keeps every
 * earlier adopt reply. Once the source fence was dropped from those replies, typing an earlier adopted draft's words back
 * after a later adoption read that earlier draft as adopted here, while the marker, the planner and its designs said the
 * adoption had lapsed: the card and the Director disagreed with the Look card, and nothing said why.
 */
test("an earlier adoption the marker no longer names never counts again, even with its words typed back", async () => {
  const { filmAdoptedDesignSourceSha } = await import("@/lib/projects/planning/film-adopted-design-source-server");
  const queue = async () => ({ body: { planningJobId: `job-${randomUUID()}` } });
  // As the route records it: the adopt reply, with its storyDecision, joins the conversation.
  const adoptAsTheRouteDoes = async (p, draft) => {
    const result = await executeDirectorStoryCommand(action(p, { kind: "adopt-story", binding: draft.binding }), { queue });
    await appendDirectorMessage(p.id, { role: "assistant", shotId: null, shotLabel: null, text: result.text, conversation: { kind: "reply", source: "system", storyDecision: result.storyDecision } });
  };
  for (const length of [null, 30]) {
    const p = await project(), first = await proposal(p);
    await adoptAsTheRouteDoes(p, first);
    const second = await proposal(await store.getProjectReadOnly(p.id), { ...content(), outline: `${content().outline} Rain begins again.` });
    await adoptAsTheRouteDoes(p, second);
    if (length) await store.updateProject(p.id, { targetDurationSeconds: length });
    await store.updateProject(p.id, { treatment: first.content.outline });
    const typedBack = await store.getProjectReadOnly(p.id), reading = await readDirectorStory(typedBack), label = length ? "after a length change" : "with the same settings";
    assert.equal(typedBack.directorStoryAdoption.proposalMessageId, second.binding.messageId);
    assert.equal(filmAdoptedDesignSourceSha(typedBack), null, `the planner reads the adoption as lapsed, ${label}`);
    assert.equal(reading.adoption, null, `and so does the story reading, ${label}`);
    assert.deepEqual(reading.lapsed, { proposalMessageId: second.binding.messageId, cause: "story-text" }, label);
  }
  // A marker that cannot be checked is not rescued by the conversation's own reply for the same draft.
  const p = await project(), draft = await proposal(p);
  await adoptAsTheRouteDoes(p, draft);
  assert.equal((await readDirectorStory(await store.getProjectReadOnly(p.id))).adoption?.proposalMessageId, draft.binding.messageId);
  for (const [label, mutate] of [["a tampered content hash", marker => { marker.contentSha = "f".repeat(64); }], ["an unknown marker version", marker => { marker.version = 2; }]]) {
    const forged = structuredClone(await store.getProjectReadOnly(p.id)); mutate(forged.directorStoryAdoption);
    const reading = await readDirectorStory(forged);
    assert.equal(reading.adoption, null, label);
    assert.equal(reading.lapsed?.cause, "record", label);
  }
});

/*
 * A REPLY TO THE DRAFT IN HAND IS NEVER A STORY REWRITE BY ITSELF (wave 2 corr-8; fix round part 2, finding 5). corr-8
 * read a reply to the pending draft that opened with an edit verb as that draft's revision, and the review found it turned
 * ordinary replies into 4B rewrites. A typed reply now parses to no story command: it keeps the "Story draft N is
 * unchanged." lead and the "Revise draft N with these words" press, and only that press (or "Revise this story …")
 * revises. The evaluation's C1 is kept as a case: it needs the press.
 */
const C1 = "Change only the ending: she stays at the jetty and does not walk back to the farmhouse. Keep every other sentence word for word.";
function pendingReading(fields = {}) {
  const binding = { projectId: "draft-reply-film", messageId: "draft-1-message", revision: 1, contentSha: "c".repeat(64), sourceSha: "d".repeat(64) };
  return { sourceSha: "d".repeat(64), proposal: { binding, content: content(), roomPassId: null }, adoption: null, adoptedProposal: null, stale: false, ...fields };
}
/* The review's own phrases: replies that open with an edit verb and ask for no rewrite at all. */
const REVIEW_REPLIES = ["Correct.", "Correct, she is his sister.", "Move on to the next step.", "Change nothing, it is perfect.", "End of my notes.",
  "Add Bandwidth to my library.", "Edit the brief instead.", "Cut! That's a wrap, adopt it."];
test("a typed reply to the pending draft is no story command, whatever verb it opens with; the review's replies included", () => {
  const reading = pendingReading(), id = reading.proposal.binding.messageId;
  for (const text of [...REVIEW_REPLIES, C1, "Please remove the sentence where she turns back.", "Cut the last sentence.", "Add a heron on the water at the end."]) {
    assert.equal(typedDirectorStoryCommand(text, reading, id), null, text);
  }
});
test("questions typed while a draft is pending stay questions, and the catalogue's own revise example still parses", () => {
  const reading = pendingReading(), id = reading.proposal.binding.messageId;
  for (const text of ["Is this story adopted yet? What is the difference between my brief, this draft and the adopted story?",
    "Which story draft is the current one, and have I adopted any of them?", "How long is this film going to run?", "Let's adopt this story",
    "Cut the last sentence?", "Change the ending, or is it better as it is?"]) {
    assert.equal(typedDirectorStoryCommand(text, reading, id), null, text);
  }
  assert.deepEqual(typedDirectorStoryCommand("Revise this story so the ending is warmer.", reading, id),
    { kind: "revise-story", binding: reading.proposal.binding, note: "Revise this story so the ending is warmer." });
});
test("a reply that another fixed answer owns is never a story rewrite: unsupported, closed asks, camera, inside", () => {
  const reading = pendingReading(), id = reading.proposal.binding.messageId;
  for (const text of ["Add lip-sync to shot 2", "Add a slow tilt from her boots to her face", "Add a 4K export of the film.",
    "Add a generated music score to the film.", "Change the camera to a slow pan left across the water."]) {
    assert.equal(typedDirectorStoryCommand(text, reading, id), null, text);
  }
});

/* Plain names (2026-11-24): a draft's words are read against what the writer was given, before the draft is recorded. */
test("a story draft's Studio id reads in words and is recorded; one copying the writer's instructions is not drafted, saying why", async () => {
  const p = await project();
  const named = await proposal(p, { ...content(), outline: `${content().outline} Then the film-design-style step comes next.` });
  assert.ok(named.content.outline.endsWith("Then the Film style lock step comes next."), named.content.outline);
  assert.equal(named.binding.contentSha, planningSha(planningJsonValue(named.content)), "the recorded draft is the words shown, hashed as shown");
  const q = await project();
  await assert.rejects(proposal(q, { ...content(), outline: `${content().outline} Do not claim to save, accept, generate images or execute anything.` }),
    /The story draft repeated the Director's own working instructions word for word, so no story was drafted\./);
  assert.equal((await readDirectorStory(await store.getProject(q.id))).proposal, null, "nothing was recorded");
});
