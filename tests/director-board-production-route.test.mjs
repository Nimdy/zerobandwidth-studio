import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import * as store from "@/lib/projects/store";

const { POST, GET } = await import("@/app/api/projects/[projectId]/director/route");
const request = body => new Request("http://sandbox/director", {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
});

test("the actual conversational storyboard request reads four Board panels before production Shots exist", async context => {
  let inferenceOrGeneration = 0;
  context.mock.method(globalThis, "fetch", async url => {
    if (/\/v1\/chat\/completions|\/prompt(?:$|\?)/.test(String(url))) inferenceOrGeneration++;
    if (String(url).endsWith("/queue")) return Response.json({ queue_running: [], queue_pending: [] });
    throw new Error("This isolated Board read cannot invoke an external service");
  });
  const project = await store.createProject({ name: `Board conversation ${randomUUID()}`, kind: "visual", castPolicy: "ensemble", targetDurationSeconds: 36 });
  await store.createStoryboardBoard(project.id, "The current story");
  for (let index = 0; index < 4; index++) await store.addStoryboardPanel(project.id, {
    beat: `Story beat ${index + 1}`, sketchPrompt: "The keeper stands beside the complete small mechanical being.",
    sceneNumber: index < 2 ? 1 : 2, holdSeconds: 9,
  });
  const original = await store.getProjectReadOnly(project.id);
  assert.equal(original.storyboardBoard.panels.length, 4);
  assert.equal(original.shots.length, 0);
  const input = { text: "As the simulated filmmaker, show the current storyboard so I can review its four panels before we build the Shots or draw images.", requestId: randomUUID() };
  const ctx = { params: Promise.resolve({ projectId: project.id }) };
  const response = await POST(request(input), ctx), body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  const shown = body.assistantMessage?.conversation?.boardProductionReview;
  assert.ok(shown, "the Board request must show the existing four-panel source, rather than answer that no production Shots exist");
  assert.equal(shown.projectId, project.id);
  assert.equal(shown.panels.length, 4);
  assert.equal(shown.approved, false);
  assert.equal(body.userMessage.conversation.source, "agent");
  assert.deepEqual(await store.getProjectReadOnly(project.id), original, "a Board read cannot approve, build or render");
  const refreshed = await (await GET(new Request("http://sandbox/director"), ctx)).json();
  assert.deepEqual(refreshed.messages.find(row => row.id === body.assistantMessage.id).conversation.boardProductionReview, shown);
  const replay = await (await POST(request(input), ctx)).json();
  assert.equal(replay.replayed, true);
  assert.deepEqual(replay.assistantMessage.conversation.boardProductionReview, shown);
  assert.equal(inferenceOrGeneration, 0);
});
