/**
 * A CAMERA MOVE ASKED FOR ON A FILM IS ANSWERED FROM WHAT THE STUDIO DOES AND HAS MEASURED (wave 2, cap-film-camera).
 *
 * K3 ("When she reaches the jetty I want a slow tilt up from her boots to her face.") and K3b reached the 4B, which
 * endorsed the tilt and invented a way to get it, with an unrelated "identity / face" Receipt block attached. The Film
 * composer writes no camera move while anyone is in frame (film-panel@11), this rig measured why (§8v-ii, §8bo, §8dd,
 * §8dg), and the measured way to set where a take ends is a picture (the Bridge, the Editor's "Land on…"). The reply
 * says exactly that, with no model; questions such as "Would a push-in help?" still reach the model, with the facts.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.BRAIN_URL = "http://brain.test";

const store = await import("@/lib/projects/store");
const { POST } = await import("@/app/api/projects/[projectId]/director/route");
const { directorFilmCameraAnswer, directorFilmCameraAsked } = await import("@/lib/director/film-limits");
const { DIRECTOR_CRAFT_FACT_IDS, directorCraftFacts, directorCraftFactWords, directorCraftClaimWords } = await import("@/lib/director/craft-facts");
const { DIRECTOR_OPERATIONS, DIRECTOR_NO_MODEL_SENTENCE } = await import("@/lib/director/operation-catalogue");
const { FILM_COMPOSER_VERSION } = await import("@/lib/projects/planning/film-compose");
const { FILM_COMPOSER_VERSIONS } = await import("@/lib/projects/film-board-types");
const { ltxMotionCapabilitiesOn } = await import("@/lib/comfy/ltx-package-selection");
const { currentRuntimePolicy } = await import("@/lib/system/hardware/profiles");
const { K } = await import("./director-eval-fixture.mjs");

const FILM = { kind: "visual", song: null }, MUSIC = { kind: "music-video", song: null };

test("the camera-only forms inside an asked span are recognised on a Film; a person's movement, a pan of bread and a still are not", () => {
  for (const text of [K.K3, K.K3b, "Can we add a crane shot at the end?", "Let's use a static camera for the jetty.", "Suggest whether a pan left would suit the jetty.", "I'd like to hold the framing still at the gate."]) {
    assert.equal(directorFilmCameraAsked(text, FILM), true, text);
  }
  for (const text of ["She tilts her head toward the lake.", "The story arc should feel warmer.", "She sets down a pan of bread.", "She pulls back her hood at the door.",
    "I want a still of her at the jetty.", "Would a push-in help the opening?",
    "Preview the motion for Shot 2 using these exact action words: \"She walks to the gate.\" and these exact framing words: \"The view tilts slowly up.\""]) {
    assert.equal(directorFilmCameraAsked(text, FILM), false, text);
  }
  assert.equal(directorFilmCameraAsked(K.K3, MUSIC), false, "only a Film");
});

test("each clause follows its owner: the composer's version, the measured facts, this machine's Bridge, the literal preview", () => {
  const atOrPast = FILM_COMPOSER_VERSIONS.indexOf(FILM_COMPOSER_VERSION) >= FILM_COMPOSER_VERSIONS.indexOf("film-panel@11");
  for (const profile of ["rtx5090", "dgx-spark"]) {
    const answer = directorFilmCameraAnswer(K.K3, FILM, profile);
    assert.equal(/a clip's words carry no camera move while anyone is in frame/.test(answer.text), atOrPast);
    assert.match(answer.text, /With nobody in frame, the plan writes a push-in or a pull-back\./);
    /* In words (plain names follow-up): each measured claim, its register id and section in the reply's sources. */
    for (const fact of directorCraftFacts("camera")) {
      assert.ok(answer.text.includes(directorCraftClaimWords(fact)), `${profile}: ${fact.finding}`);
      assert.ok(!answer.text.includes(fact.finding), `${profile}: ${fact.finding} is not printed`);
      assert.ok(answer.sources.some(row => row.kind === "rnd-finding" && row.id === fact.finding && row.label.includes(fact.reference)), `${profile}: ${fact.finding} is a source`);
    }
    assert.doesNotMatch(answer.text, /film-panel@|MEASURED_REFERENCE|§/, "no composer version or section is printed");
    assert.match(answer.text, /Bridge to the next shot/);
    assert.equal(/This machine runs it\./.test(answer.text), ltxMotionCapabilitiesOn(profile).includes("bridge"), `${profile}: the Bridge is this machine's`);
    assert.ok(answer.text.includes(DIRECTOR_OPERATIONS["preview-literal-motion"].example));
    assert.ok(answer.text.endsWith(DIRECTOR_NO_MODEL_SENTENCE));
    assert.doesNotMatch(answer.text, /compelling|emotionally resonant|I recommend|you should|do not use/i, "it states what the Studio does; it chooses and forbids nothing");
    assert.ok(answer.sources.some(row => row.kind === "film-composer" && row.id === FILM_COMPOSER_VERSION));
  }
  assert.notEqual(ltxMotionCapabilitiesOn("rtx5090").includes("bridge"), ltxMotionCapabilitiesOn("dgx-spark").includes("bridge"), "precondition: the rigs differ");
});

function brain(context, answer = "A held framing keeps her in the place.", online = true) {
  const seen = { completions: [] };
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const href = String(url);
    if (href.startsWith("http://127.0.0.1:8188/")) return new Response("Fixture inventory unavailable", { status: 503 });
    assert.ok(href.startsWith("http://brain.test/"), `only the brain may be reached, not ${href}`);
    if (!online) throw new TypeError("fetch failed");
    if (href.endsWith("/health")) return Response.json({ status: "ok" });
    if (href.endsWith("/props")) return Response.json({ default_generation_settings: { n_ctx: 16_384 }, model_path: "/models/fixture-chat-4b.gguf" });
    if (href.endsWith("/tokenize")) return Response.json({ tokens: new Array(Math.ceil(JSON.parse(init.body).content.length / 4)).fill(1) });
    if (href.endsWith("/v1/chat/completions")) { seen.completions.push(JSON.parse(init.body)); return Response.json({ choices: [{ message: { content: answer } }] }); }
    throw new Error(`unexpected brain request ${href}`);
  });
  return seen;
}
const post = (body) => new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
async function project(kind) {
  const created = await store.createProject({ name: `Camera ${kind} ${randomUUID()}`, kind, ...(kind === "visual" ? { castPolicy: "none", targetDurationSeconds: 30 } : {}) });
  await store.updateProject(created.id, { brief: "She walks to the jetty.", treatment: "She walks to the jetty at dawn and watches the water." });
  return { id: created.id, context: { params: Promise.resolve({ projectId: created.id }) } };
}
const ask = async (f, text) => (await (await POST(post({ text, shotId: null, requestId: `camera-${randomUUID()}` }), f.context)).json());

test("through the route, K3 and K3b on a Film get the fixed reply: no model, the composer's rule, every measured fact, no identity block", async (context) => {
  const f = await project("visual");
  for (const text of [K.K3, K.K3b]) {
    const seen = brain(context, "A slow tilt from her boots up to her face is a compelling and emotionally resonant camera move.");
    const result = await ask(f, text);
    assert.equal(seen.completions.length, 0, `${text}: the model is never asked`);
    assert.equal(result.operation?.filmLimit, "camera");
    const reply = result.assistantMessage;
    assert.equal(reply.conversation.reading.modelInvoked, false);
    assert.equal(reply.text, directorFilmCameraAnswer(text, FILM, currentRuntimePolicy().id).text);
    for (const id of DIRECTOR_CRAFT_FACT_IDS.camera) assert.ok(reply.conversation.reading.sources.some(row => row.id === id), id);
    assert.doesNotMatch(reply.text, /identity \/ face|Issue classification/);
    context.mock.restoreAll();
  }
});

test("a question still reaches the model with the measured facts; on a music video the request does too; with no Shot no identity block", async (context) => {
  const f = await project("visual");
  const seen = brain(context);
  const answered = await ask(f, "Would a push-in help the opening?");
  assert.equal(seen.completions.length, 1, "a question is the model's");
  /* In words (plain names, 2026-11-24); the register id rides in the answer's sources, not in what the model reads. */
  const pushIn = directorCraftFacts("camera").find(fact => fact.finding === "push-in-loses-person");
  assert.ok(seen.completions[0].messages[0].content.includes(directorCraftFactWords(pushIn)), "its pack carries the measured camera facts");
  assert.ok(!seen.completions[0].messages[0].content.includes(pushIn.finding), "not by register id");
  assert.ok(answered.assistantMessage.conversation.reading.sources.some(row => row.kind === "rnd-finding" && row.id === pushIn.finding), "the id is the answer's source");
  context.mock.restoreAll();
  const music = await project("music-video");
  const asked = brain(context);
  await ask(music, "I want a slow tilt up from her boots to her face.");
  assert.equal(asked.completions.length, 1, "not a Film: the model answers");
  context.mock.restoreAll();
  brain(context, "", false);
  const offline = await ask(music, K.K3);
  assert.doesNotMatch(offline.assistantMessage.text, /Issue classification/, "no Shot selected or named, no identity Receipt block (F12)");
  assert.equal(answered.operation, undefined);
});
