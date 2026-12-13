import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import * as store from "@/lib/projects/store";
import * as characters from "@/lib/projects/character-store";
import * as locations from "@/lib/projects/location-store";
import { placeLibraryRecordOnStoryboardCasting } from "@/lib/projects/casting-official-server";
import { saveOutputFile } from "@/lib/comfy/comfy-io";

const { POST, GET } = await import("@/app/api/projects/[projectId]/director/route");
const request = body => new Request("http://sandbox/director", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const image = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2ioAAAAASUVORK5CYII=", "base64");
const text = `As the simulated filmmaker, I have inspected the actual four storyboard drawings. Preserve them as rough concept history, not approved identity references or production conditioning images. The first two draw a generic mechanical figure rather than Morn; the third omits Morn, lights the beacon prematurely and adds an extraneous hand; the fourth duplicates Elira and omits Morn. Those defects must not carry into the production stills.

Prepare Shot 1's exact opening still using Outer Landing as the location reference, followed by Elira's selected complete clothed full-figure source and Morn's selected complete mechanical-body source, in that order. Use the accepted photographic treatment, current Shot 1 instruction and seed, with the complete knee-high Morn separate from Elira and her hands free. Use the actual approved sources rather than a storyboard drawing. Show the exact instruction and all three ordered image identities for review. Do not save or render anything yet.`;

async function fixture() {
  const project = await store.createProject({ name: `Opening conversation ${randomUUID()}`, kind: "visual", castPolicy: "ensemble", targetDurationSeconds: 36 });
  await store.createStoryboardBoard(project.id, "A source-bound story");
  const cast = [];
  for (const [name, embodiment, form, pronoun] of [["Elira", "human", "a woman", "she"], ["Morn", "other", "a small mechanical body", "it"]]) {
    const character = await characters.createCharacter({ name, description: "" });
    await characters.updateCharacter(character.id, { castForm: { embodiment, form, pronoun } });
    const ref = await saveOutputFile(`still-chat-fixtures/${character.id}`, "source.png", Buffer.concat([image, Buffer.from(name)]));
    await characters.replaceManagedCharacterReference(character.id, { view: "front", ref, expectedCurrent: null });
    await characters.selectCharacterSourceArtifact(character.id, { view: "front", expectedRef: ref, expectedSourceSha256: null });
    cast.push(await characters.getCharacter(character.id));
  }
  const place = await locations.createLocation({ name: "Outer Landing", description: "Wet stone paving beside the sea." });
  const ref = await saveOutputFile(`location-library/${place.id}`, "source.png", Buffer.concat([image, Buffer.from("place")]));
  await locations.updateLocation(place.id, { image: ref });
  assert.equal((await placeLibraryRecordOnStoryboardCasting({ projectId: project.id, locationId: place.id })).outcome, "added");
  const shot = await store.addShot(project.id, { label: "Arrival", prompt: "A photographic wide view of the woman and the complete knee-high mechanical body on wet stone paving." });
  await store.updateShot(project.id, shot.id, { castMemberIds: cast.map(row => row.id) });
  return { project, shot, cast, place, context: { params: Promise.resolve({ projectId: project.id }) } };
}

test("the actual ordinary prepare request previews location and two selected identities before any keyframe Run exists; save is a separate exact decision", async context => {
  let inferenceOrGeneration = 0;
  context.mock.method(globalThis, "fetch", async url => {
    if (/\/v1\/chat\/completions|\/prompt(?:$|\?)/.test(String(url))) inferenceOrGeneration++;
    if (String(url).endsWith("/queue")) return Response.json({ queue_running: [], queue_pending: [] });
    throw new Error("The isolated still preview cannot invoke an external service");
  });
  const f = await fixture(), before = await store.getProjectReadOnly(f.project.id);
  assert.equal(before.shots[0].keyframeRunId ?? null, null);
  const input = { text, requestId: randomUUID() };
  const response = await POST(request(input), f.context), body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  const shown = body.assistantMessage?.conversation?.stillDirectionReview;
  assert.ok(shown, "preparing a future still must use its source-bound preview, rather than look for an already-generated keyframe Run");
  assert.equal(shown.shotId, f.shot.id);
  assert.equal(shown.preview.direction.exactInstruction, before.shots[0].prompt);
  assert.deepEqual(shown.preview.direction.inputs.map(row => row.origin.kind), ["location", "character", "character"]);
  assert.equal(shown.preview.direction.inputs[0].origin.locationId, f.place.id);
  assert.deepEqual(shown.preview.direction.inputs.slice(1).map(row => row.origin.characterId), f.cast.map(row => row.id));
  assert.ok(shown.preview.direction.inputs.slice(1).every(row => row.origin.view === "source"));
  assert.deepEqual(await store.getProjectReadOnly(f.project.id), before, "preview cannot save, adopt or generate");
  const refreshed = await (await GET(new Request("http://sandbox/director"), f.context)).json();
  assert.deepEqual(refreshed.messages.find(row => row.id === body.assistantMessage.id).conversation.stillDirectionReview, shown);
  const replay = await (await POST(request(input), f.context)).json();
  assert.equal(replay.replayed, true);
  assert.deepEqual(replay.assistantMessage.conversation.stillDirectionReview, shown);
  const saveInput = { text: "As the simulated filmmaker, save this exact opening still instruction for Shot 1.", requestId: randomUUID(), stillDirection: { messageId: shown.messageId, shotId: shown.shotId, previewSha256: shown.preview.previewSha256 } };
  const savedResponse = await POST(request(saveInput), f.context), saved = await savedResponse.json();
  assert.equal(savedResponse.status, 200, JSON.stringify(saved));
  const after = await store.getProjectReadOnly(f.project.id);
  assert.equal(after.shots[0].stillDirection.revision, shown.preview.direction.revision);
  assert.equal(after.shots[0].seed, before.shots[0].seed);
  assert.equal(after.shots[0].keyframe, before.shots[0].keyframe);
  assert.equal(saved.userMessage.conversation.source, "agent");
  assert.equal((await (await POST(request(saveInput), f.context)).json()).replayed, true);
  assert.deepEqual(await store.getProjectReadOnly(f.project.id), after);
  assert.equal(inferenceOrGeneration, 0);
});
