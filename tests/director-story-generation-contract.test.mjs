import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createProject, getProjectReadOnly } from "@/lib/projects/store";
import { executeDirectorStoryCommand, directorStorySourceSha, directorStoryFailure, parseDirectorStoryContent } from "@/lib/director/story-development-server";
import { planningJsonValue, planningSha } from "@/lib/projects/planning/staleness";

const content = () => ({ title: "After the Rain", outline: "Tessa and Orin leave Alder Rain Shelter. Tessa leads Orin into Alder Hillside Garden, where they open a blocked drain together and the water recedes.",
  characters: [{ name: "Tessa", role: "leads the walk", design: "An adult woman in a mustard raincoat.", castForm: { embodiment: "human", form: "a woman", pronoun: "she" } },
    { name: "Orin", role: "helps unblock the drain", design: "An adult man in a navy work jacket.", castForm: { embodiment: "human", form: "a man", pronoun: "he" } }],
  locations: [{ name: "Alder Rain Shelter", description: "An open shelter above the garden." }, { name: "Alder Hillside Garden", description: "An adjoining terraced garden." }] });
async function run(brain, castPolicy = "ensemble") {
  const project = await createProject({ name: `Story generation ${randomUUID()}`, kind: "visual", castPolicy, directorCastsLibrary: false, targetDurationSeconds: 90 });
  const before = await getProjectReadOnly(project.id);
  const action = executeDirectorStoryCommand({ projectId: project.id, requestId: randomUUID(), userMessageId: randomUUID(), assistantMessageId: randomUUID(),
    command: { kind: "propose-story", sourceSha: directorStorySourceSha(project), note: "Propose an original story with exactly two new characters and two new places, with a physical goal, complication and visible resolution. Do not adopt it." } },
    { brain, queue: async () => { throw new Error("A draft cannot queue planning"); } });
  return { project, before, action };
}

test("story generation sends an exact asset/schema constraint through its real Room Pass and leaves source unaccepted", async () => {
  let calls = 0;
  const { project, before, action } = await run(async (messages, options) => {
    calls++;
    const schema = options.jsonSchema;
    assert.ok(schema, "JSON-object mode alone cannot enforce the story contract");
    assert.equal(schema.additionalProperties, false);
    /* r15 (STORY-WRITER-DIAGNOSIS.md): names before prose. The decoder writes properties in declared order, so the people
       and places are chosen before the outline is written with them in context (was title, outline, characters, locations). */
    assert.deepEqual(schema.required, ["characters", "locations", "title", "outline"]);
    assert.deepEqual(Object.keys(schema.properties), ["characters", "locations", "title", "outline"]);
    assert.match(messages[0].content, /Return JSON only with characters \(name, role, design, castForm\) and locations \(name, description\) first, then title and outline \(ordinary connected story prose\)/);
    assert.match(messages[0].content, /The outline tells the story of exactly those characters in exactly those locations: it must use the exact full name of every proposed character and location/);
    assert.equal(schema.properties.characters.minItems, 2);
    assert.equal(schema.properties.characters.maxItems, 2);
    assert.equal(schema.properties.locations.minItems, 2);
    assert.equal(schema.properties.locations.maxItems, 2);
    const character = schema.properties.characters.items;
    assert.ok(character.required.includes("castForm"));
    assert.equal(character.additionalProperties, false);
    assert.equal(character.properties.castForm.type, "object");
    assert.deepEqual(character.properties.castForm.required, ["embodiment", "form", "pronoun"]);
    assert.deepEqual(character.properties.castForm.properties.embodiment.enum, ["human", "drawn", "light-being", "other"]);
    assert.deepEqual(character.properties.castForm.properties.pronoun.enum, ["he", "she", "they", "it"]);
    assert.match(messages[0].content, /exactly 2 genuinely new characters and exactly two new locations/);
    return JSON.stringify(content());
  });
  const result = await action;
  assert.equal(calls, 1);
  assert.deepEqual(result.story.content, content());
  assert.equal(result.story.binding.revision, 1);
  assert.deepEqual(await getProjectReadOnly(project.id), before);
  assert.equal(result.storyDecision, undefined);
  assert.equal(result.planningJobId, undefined);
});

test("generation reports excess assets before name grounding and never silently drops them", async () => {
  const value = content();
  value.characters.push({ ...value.characters[0], name: "Third Person" }, { ...value.characters[1], name: "Fourth Person" });
  value.locations.push({ name: "Third Place", description: "An additional setting." }, { name: "Fourth Place", description: "Another setting." });
  const { project, before, action } = await run(async () => JSON.stringify(value));
  await assert.rejects(action, /exactly 2 characters and two locations/);
  assert.deepEqual(await getProjectReadOnly(project.id), before);
});

test("the first live failure's string cast forms remain invalid instead of being coerced into a proposal", async () => {
  const value = content();
  value.characters[0].castForm = "a woman";
  const { project, before, action } = await run(async () => JSON.stringify(value));
  // Still refused, never coerced; said in plain words since wave 2 (the record's field path stays in the server log).
  await assert.rejects(action, /described Tessa in a way the Studio cannot use/);
  assert.deepEqual(await getProjectReadOnly(project.id), before);
});

test("generation still refuses an asset absent from the authored outline", async () => {
  const value = content();
  value.outline = "Tessa and Orin leave Alder Rain Shelter and unblock a drain in the adjoining garden.";
  const { project, before, action } = await run(async () => JSON.stringify(value));
  /* r15 (C2): the reply says plainly that no story was drafted and nothing waits; the check's sentence and the missing
     names are kept in each call's `why` (was: the check's bare sentence as the reply). */
  let thrown = null;
  await assert.rejects(action.catch(error => { thrown = error; throw error; }),
    /No story was drafted: the writer proposed “Alder Hillside Garden” but its story never used it\. Nothing is waiting for you to adopt; ask again for a draft\./);
  assert.equal(thrown.status, 422);
  const record = directorStoryFailure(thrown);
  assert.ok(record, "the failed turn keeps its record");
  assert.deepEqual(record.reading.provenance.calls.map(call => [call.purpose, call.outcome]), [["answer", "refused"], ["repair", "refused"]]);
  for (const call of record.reading.provenance.calls)
    assert.equal(call.why, 'The outline must name every proposed character and location so Film Notes can ground them in the approved story. Missing from the outline: "Alder Hillside Garden".');
  assert.deepEqual(record.reading.validation, ['story-format: The outline must name every proposed character and location so Film Notes can ground them in the approved story. Missing from the outline: "Alder Hillside Garden".']);
  assert.deepEqual(await getProjectReadOnly(project.id), before);
});

test("a refusal after a waiting draft says that draft is still the one waiting, never that nothing waits", async () => {
  const project = await createProject({ name: `Story generation ${randomUUID()}`, kind: "visual", castPolicy: "ensemble", directorCastsLibrary: false, targetDurationSeconds: 90 });
  const { appendDirectorMessage } = await import("@/lib/projects/director");
  const assistantMessageId = randomUUID();
  const first = await executeDirectorStoryCommand({ projectId: project.id, requestId: randomUUID(), userMessageId: randomUUID(), assistantMessageId,
    command: { kind: "propose-story", sourceSha: directorStorySourceSha(project), note: "A story about clearing a drain." } }, { brain: async () => JSON.stringify(content()) });
  await appendDirectorMessage(project.id, { role: "assistant", shotId: null, shotLabel: null, text: first.text, roomPassId: first.roomPassId,
    conversation: { kind: "reply", source: "advisor", story: first.story } }, undefined, { id: assistantMessageId });
  const value = content();
  value.outline = "Tessa leaves Alder Rain Shelter and unblocks a drain in the adjoining garden.";
  const current = await getProjectReadOnly(project.id);
  await assert.rejects(executeDirectorStoryCommand({ projectId: project.id, requestId: randomUUID(), userMessageId: randomUUID(), assistantMessageId: randomUUID(),
    command: { kind: "propose-story", sourceSha: directorStorySourceSha(current), note: "Another story about the drain." } }, { brain: async () => JSON.stringify(value) }),
  /No new story was drafted: the writer proposed “Orin” and “Alder Hillside Garden” but its story never used them\. Story draft 1, shown earlier, is still the one waiting for your decision; ask again for a new draft\./);
});

test("names-first answers parse to exactly the content and content sha a title-first answer gives", async () => {
  /* The reader rebuilds a fixed key order, so the schema's new order changes no parsed content and no content hash. */
  const titleFirst = content(), { title, outline, characters, locations } = titleFirst;
  const namesFirst = { characters: characters.map(({ castForm, design, role, name }) => ({ castForm, design, role, name })), locations: locations.map(({ description, name }) => ({ description, name })), title, outline };
  assert.notDeepEqual(Object.keys(namesFirst), Object.keys(titleFirst), "precondition: the key orders differ");
  const a = parseDirectorStoryContent(JSON.parse(JSON.stringify(titleFirst))), b = parseDirectorStoryContent(JSON.parse(JSON.stringify(namesFirst)));
  assert.equal(JSON.stringify(a), JSON.stringify(b), "the same keys in the same order");
  assert.deepEqual(Object.keys(b), ["title", "outline", "characters", "locations"]);
  assert.equal(planningSha(planningJsonValue(a)), planningSha(planningJsonValue(b)));
  /* Through the real writer path: the recorded proposal's sha is the same whichever order the answer arrived in. */
  const shas = [];
  for (const answer of [titleFirst, namesFirst]) {
    const { action } = await run(async () => JSON.stringify(answer));
    const result = await action;
    assert.deepEqual(result.story.content, titleFirst);
    shas.push(result.story.binding.contentSha);
  }
  assert.equal(shas[0], shas[1]);
  assert.equal(shas[0], planningSha(planningJsonValue(titleFirst)));
});

test("an outline over the reader limit is refused whole even when its decoder grammar omits that repetition", async () => {
  const value = content();
  value.outline += "x".repeat(12001 - value.outline.length);
  const { project, before, action } = await run(async () => JSON.stringify(value));
  await assert.rejects(action, /outline must be nonempty text of at most 12000 characters/);
  assert.deepEqual(await getProjectReadOnly(project.id), before);
});
