import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const store = await import("@/lib/projects/store");
const { POST, GET } = await import("@/app/api/projects/[projectId]/director/route");
const { typedDirectorFilmIntakeCommand } = await import("@/lib/director/film-intake-server");

const requestText = "As the simulated filmmaker, make this a 36-second film with exactly two new characters: one visibly human adult and one small solid mechanical creature. We will use two connected spaces within one new coastal beacon location, two scenes and four connected shots. Set the project length and cast accordingly before we develop the story. Do not generate images or clips yet.";
const post = body => new Request("http://sandbox/api/director", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

test("ordinary Director intake saves the requested runtime and new ensemble without a model or generation", async context => {
  let modelCalls = 0;
  context.mock.method(globalThis, "fetch", async url => {
    if (String(url).endsWith("/queue")) return Response.json({ queue_running: [], queue_pending: [] });
    if (/\/v1\/chat\/completions|\/prompt(?:$|\?)/.test(String(url))) modelCalls++;
    throw new Error("Project intake must not invoke a model or generation");
  });
  const project = await store.createProject({ name: `Beacon intake ${randomUUID()}`, kind: "visual", castPolicy: "single", targetDurationSeconds: 180, directorCastsLibrary: true });
  const routeContext = { params: Promise.resolve({ projectId: project.id }) }, requestId = randomUUID();
  const first = await POST(post({ text: requestText, requestId }), routeContext), result = await first.json();
  assert.equal(first.status, 200, JSON.stringify(result));
  const saved = await store.getProjectReadOnly(project.id);
  assert.equal(saved.targetDurationSeconds, 36);
  assert.equal(saved.castPolicy, "ensemble");
  assert.equal(saved.directorCastsLibrary, false);
  assert.equal(saved.id, project.id);
  assert.equal(saved.name, project.name);
  assert.deepEqual(saved.shots, []);
  assert.equal(saved.treatment, project.treatment);
  assert.equal(result.userMessage.conversation.source, "agent");
  assert.match(result.assistantMessage.text, /36 seconds/);
  assert.match(result.assistantMessage.text, /two new characters/i);
  assert.equal(modelCalls, 0);
  const replay = await POST(post({ text: requestText, requestId }), routeContext);
  assert.equal(replay.status, 200);
  assert.equal((await replay.json()).replayed, true);
  assert.deepEqual(await store.getProjectReadOnly(project.id), saved, "replay cannot write the project again");
  const refreshed = await GET(new Request("http://sandbox/api/director"), routeContext), reading = await refreshed.json();
  assert.equal(reading.state.story.sourceSha, result.conversation.state.story.sourceSha);
  assert.equal(modelCalls, 0);
  await store.updateProject(project.id, { targetDurationSeconds: 48 });
  const changed = await store.getProjectReadOnly(project.id), laterReplay = await POST(post({ text: requestText, requestId }), routeContext);
  assert.equal(laterReplay.status, 200);
  assert.equal((await laterReplay.json()).project.targetDurationSeconds, 48, "replay returns current settings without undoing a later change");
  assert.deepEqual(await store.getProjectReadOnly(project.id), changed);
});

function denyExternalTraffic(context, busy = false) {
  context.mock.method(globalThis, "fetch", async url => {
    if (String(url).endsWith("/queue")) return Response.json({ queue_running: busy ? [[1, "synthetic-busy-prompt", {}]] : [], queue_pending: [] });
    throw new Error("No external service may run in this intake fixture");
  });
}

async function blankFilm() {
  return store.createProject({ name: `Intake safety ${randomUUID()}`, kind: "visual", castPolicy: "single", targetDurationSeconds: 180, directorCastsLibrary: true });
}

test("a source-bound intake refuses settings changed after its request was prepared", async context => {
  denyExternalTraffic(context);
  const project = await blankFilm(), command = typedDirectorFilmIntakeCommand(requestText, project);
  await store.updateProject(project.id, { targetDurationSeconds: 48 });
  const before = await store.getProjectReadOnly(project.id);
  const response = await POST(post({ text: requestText, requestId: randomUUID(), command }), { params: Promise.resolve({ projectId: project.id }) });
  assert.equal(response.status, 409);
  assert.deepEqual(await store.getProjectReadOnly(project.id), before, "the shared source CAS refuses before any project mutation");
});

test("structured intake cannot invent a runtime or bypass a negated or ambiguous user request", async context => {
  denyExternalTraffic(context);
  const project = await blankFilm(), command = typedDirectorFilmIntakeCommand(requestText, project);
  const requests = [
    { text: requestText, command: { ...command, targetSeconds: 42 } },
    { text: "Do not make this a 36-second film with exactly two new characters.", command },
    { text: "Should we make this a 36-second film with exactly two new characters?", command },
    { text: "Yes.", command },
    { text: "Make this a 36-second film with two or three new characters.", command },
  ];
  for (const input of requests) {
    const response = await POST(post({ ...input, requestId: randomUUID() }), { params: Promise.resolve({ projectId: project.id }) });
    assert.equal(response.status, 409, input.text);
    assert.deepEqual(await store.getProjectReadOnly(project.id), project);
  }
  const unsupported = await POST(post({ text: requestText, requestId: randomUUID(), command: { ...command, generate: true } }), { params: Promise.resolve({ projectId: project.id }) });
  assert.equal(unsupported.status, 400);
  assert.deepEqual(await store.getProjectReadOnly(project.id), project);
});

test("intake preserves existing story and production instead of reconfiguring it", async context => {
  denyExternalTraffic(context);
  const project = await blankFilm();
  await store.updateProject(project.id, { treatment: "The already written story remains untouched." });
  const before = await store.getProjectReadOnly(project.id);
  const response = await POST(post({ text: requestText, requestId: randomUUID() }), { params: Promise.resolve({ projectId: project.id }) });
  assert.equal(response.status, 409);
  assert.deepEqual(await store.getProjectReadOnly(project.id), before);
  const produced = await blankFilm();
  await store.addShot(produced.id, { label: "Preserved existing shot" });
  const productionBefore = await store.getProjectReadOnly(produced.id);
  const productionResponse = await POST(post({ text: requestText, requestId: randomUUID() }), { params: Promise.resolve({ projectId: produced.id }) });
  assert.equal(productionResponse.status, 409);
  assert.deepEqual(await store.getProjectReadOnly(produced.id), productionBefore);
});

test("the same project PATCH maintenance owner refuses intake under an active workload", async context => {
  denyExternalTraffic(context, true);
  const project = await blankFilm();
  const response = await POST(post({ text: requestText, requestId: randomUUID() }), { params: Promise.resolve({ projectId: project.id }) });
  assert.equal(response.status, 409);
  assert.deepEqual(await store.getProjectReadOnly(project.id), project, "a busy shared execution path cannot be bypassed by conversational settings");
});
