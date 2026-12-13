/**
 * WHAT AN ASK REACHES (review of w2/director-route-records, 2026-11-23).
 *
 * The branch let a question as well as a request reach the catalogue's fixed replies, and made that true from the start on
 * a music video (whose closed parsers never run). Its music pattern took any of six verbs within forty characters of
 * "song", so "Could we create a montage that matches the song's beat?" and "Can you write a scene where she hums a song?"
 * were answered "Music generation is not an operation the Director can start" with no model. Its records router took
 * "look", "cast", "character" and "too long" as nouns of the records, so "How does the jetty shot look?" printed the
 * pitches, "Does the lamp cast enough light on her face?" printed the cast, and "Is shot 3 too long?" printed the film's
 * target length. And "Export this exact cut in 4K" matched no closed parser and reached the model.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.BRAIN_URL = "http://brain.test";

const { directorUnsupportedOperationAsked } = await import("@/lib/director/operation-catalogue");
const { directorCapabilityQuestion, directorFactRequest } = await import("@/lib/director/project-facts");
const store = await import("@/lib/projects/store");
const { POST } = await import("@/app/api/projects/[projectId]/director/route");
const { A, K } = await import("./director-eval-fixture.mjs");

test("a picture asked for beside a song is not music generation; music asked for is", () => {
  for (const text of ["Could we create a montage that matches the song's beat?", "Can you create shots that match the song?", "Can you write a scene where she hums a song?",
    "Can you produce a version of shot 3 that follows the song's chorus?", "Could you create a music video for the song?", "Can you create a song-driven montage for the chorus?"]) {
    assert.equal(directorUnsupportedOperationAsked(text), null, text);
  }
  for (const text of [K.K4, "Could you compose an original piano score for the ending?", "Can you write a new song for the ending?", "Can you create the film's music?",
    "I want you to generate background music.", "Is it possible to compose a soundtrack here?"]) {
    assert.equal(directorUnsupportedOperationAsked(text), "music-generation", text);
  }
});

test("an export or upscale asked for in 4K is the 4K answer", () => {
  for (const text of ["Export this exact cut in 4K", "Export the film in 4K.", "Upscale shot 3 to 4K."]) assert.equal(directorUnsupportedOperationAsked(text), "export-4k", text);
  assert.equal(directorUnsupportedOperationAsked("Export this exact cut."), null, "the cut's own export names nothing unsupported");
});

test("look, cast and length are read as the records' nouns, never as a craft question's verb or a judgment", () => {
  for (const [text, topic] of [["How does the jetty shot look?", "pitches"], ["Does this look right to you?", "pitches"], ["Can you take a look at shot 3?", "pitches"],
    ["Does the lamp cast enough light on her face?", "cast"], ["How should the character react when she sees the lake?", "cast"], ["Who is in shot 3 at the gate?", "cast"],
    ["Is shot 3 too long?", "length"], ["How long should the opening shot hold?", "length"], ["How long will it take to render the stills?", "length"]]) {
    assert.ok(!(directorFactRequest(text)?.topics ?? []).includes(topic), `${text}: not ${topic}`);
  }
  for (const [text, topic] of [[A.A7, "pitches"], [A.D4, "pitches"], [A.ST2, "pitches"], ["Did I accept look B?", "pitches"], [A.A3, "cast"], [A.A10, "cast"],
    ["Which characters are in the film?", "cast"], [A.A2, "length"], [A.A14, "length"], [A.ST1, "length"], ["Is the film long enough?", "length"], ["Is it too short?", "length"]]) {
    assert.ok(directorFactRequest(text)?.topics.includes(topic), `${text}: ${topic}`);
  }
});

test("asking to be reminded of, or to recap, the records is not a capability question", () => {
  for (const text of ["Could you remind me which look I chose?", "Can you summarize the story?", "Can you recap what I have accepted?"]) {
    assert.equal(directorCapabilityQuestion(text), false, text);
    assert.ok(directorFactRequest(text), `${text}: the records answer it`);
  }
  assert.equal(directorCapabilityQuestion(K.K1), true, "a capability question still is one");
});

function fakeBrain(context, answer) {
  const seen = { completions: [] };
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const href = String(url);
    if (href === "http://127.0.0.1:8188/queue") return Response.json({ queue_running: [], queue_pending: [] });
    if (href.startsWith("http://127.0.0.1:8188/")) return new Response("Fixture inventory unavailable", { status: 503 });
    assert.ok(href.startsWith("http://brain.test/"), `only the brain may be reached, not ${href}`);
    if (href.endsWith("/health")) return Response.json({ status: "ok" });
    if (href.endsWith("/props")) return Response.json({ default_generation_settings: { n_ctx: 16_384 }, model_path: "/models/fixture-chat-4b.gguf" });
    if (href.endsWith("/tokenize")) return Response.json({ tokens: new Array(Math.ceil(JSON.parse(init.body).content.length / 4)).fill(1) });
    if (href.endsWith("/v1/chat/completions")) { seen.completions.push(JSON.parse(init.body)); return Response.json({ choices: [{ message: { content: answer } }] }); }
    throw new Error(`unexpected brain request ${href}`);
  });
  return seen;
}
const post = (body) => new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

test("through the route, a music video's ask about its song reaches the model, and a 4K export ask is the fixed 4K answer", async (context) => {
  const music = await store.createProject({ name: `Song ask ${randomUUID()}` });
  await store.addShot(music.id, { label: "Chorus", prompt: "the chorus" });
  const musicCtx = { params: Promise.resolve({ projectId: music.id }) };
  let seen = fakeBrain(context, "Cut on the downbeats of the chorus and hold the wide on the bridge.");
  let result = await (await POST(post({ requestId: `song-${randomUUID()}`, text: "Could we create a montage that matches the song's beat?" }), musicCtx)).json();
  assert.equal(seen.completions.length, 1, "the model answers a music video's ask about its own song");
  assert.equal(result.operation?.unsupportedOperation, undefined);
  context.mock.restoreAll();

  const film = await store.createProject({ name: `Export ask ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  await store.updateProject(film.id, { brief: "She walks to the lake.", treatment: "She walks to the lake at dawn." });
  await store.addShot(film.id, { label: "The lake", prompt: "the lake" });
  seen = fakeBrain(context, "unused");
  result = await (await POST(post({ requestId: `export-${randomUUID()}`, text: "Export this exact cut in 4K" }), { params: Promise.resolve({ projectId: film.id }) })).json();
  assert.equal(seen.completions.length, 0, "no model is asked");
  assert.equal(result.operation?.unsupportedOperation, "export-4k");
  assert.match(result.assistantMessage.text, /^4K export is not an operation the Director can start\./);
});
