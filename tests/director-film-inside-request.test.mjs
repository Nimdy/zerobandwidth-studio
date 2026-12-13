/**
 * A SCENE INSIDE A BUILDING, ASKED FOR ON A FILM (wave 2, cap-film-inside, 2026-11-23).
 *
 * K2 ("…I want a scene inside the Stone Farmhouse, in its kitchen… Can we do that with the place we have?") was answered
 * with the accepted-places record, and K2b by the 4B, which invented a new shot entry. A Film place is one picture with
 * one setting, so an inside is a place of its own, planned through the look (owner decision C). The reply says that
 * from the indoor owners, names the card's own press and its cost, and starts nothing.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

process.env.BRAIN_URL = "http://brain.test";

const store = await import("@/lib/projects/store");
const { POST } = await import("@/app/api/projects/[projectId]/director/route");
const { directorFilmInsideAnswer, directorFilmInsideAsked } = await import("@/lib/director/film-limits");
const { FILM_ADD_INSIDE_LABEL, filmAddInsideCost, filmNextStep } = await import("@/lib/director/film-next-step");
const { DIRECTOR_OPERATIONS, DIRECTOR_NO_MODEL_SENTENCE } = await import("@/lib/director/operation-catalogue");
const { K } = await import("./director-eval-fixture.mjs");

const FILM = { kind: "visual", song: null };

test("an inside scene inside an asked span is recognised on a Film; a glance inside, a 'would' and a story revision are not", () => {
  for (const text of [K.K2, K.K2b, "Can we add an interior shot of the cabin?", "I'd like a moment in the kitchen with her making tea."]) assert.equal(directorFilmInsideAsked(text, FILM), true, text);
  for (const text of ["Revise this story so she goes inside the farmhouse kitchen.", "She looks inside the barn as she passes.", "Would an inside scene help the middle?",
    "What happens inside the farmhouse?"]) {
    assert.equal(directorFilmInsideAsked(text, FILM), false, text);
  }
  assert.equal(directorFilmInsideAsked(K.K2, { kind: "music-video", song: null }), false, "only a Film");
});

test("the reply reads the indoor owners: one picture one setting, the card's own press and its cost, the story operations", () => {
  const reply = directorFilmInsideAnswer(K.K2, FILM).text;
  assert.match(reply, /An inside is a place of its own, with its own picture and setting interior/);
  assert.ok(reply.includes(`“${FILM_ADD_INSIDE_LABEL}”`), "the card's press, by its own label");
  assert.ok(reply.includes(filmAddInsideCost("that place")), "and its cost, as the card says it");
  assert.ok(reply.includes(DIRECTOR_OPERATIONS["revise-story"].example), "revise story, with its example");
  assert.ok(reply.includes(DIRECTOR_OPERATIONS["request-correction"].example));
  assert.ok(reply.endsWith(DIRECTOR_NO_MODEL_SENTENCE));
  assert.doesNotMatch(reply, /will match|matches its building/i, "it never promises the inside will match its building: that is not measured");
});

/* Take 7's own scene timing (tests/fixtures/film-take7-interiors.json), the inputs tests/film-next-step.test.mjs drives the card with. */
const SHA = "a".repeat(64);
const T7 = JSON.parse(readFileSync(new URL("./fixtures/film-take7-interiors.json", import.meta.url), "utf8"));
const key = (fields = {}) => ({ key: "film", status: "ready", acceptedId: null, acceptedVersion: null, acceptedOrigin: null, draftIds: [], locked: false, stale: false,
  staleReasons: [], staleSummary: [], findingCounts: { accepted: 0, drafts: 0 }, missingInputs: null, missingSummary: null, inputsError: null, orphaned: false, chosen: null, jobs: [], ...fields });
const row = (stage, keys) => ({ stage, applicable: true, kind: stage, passVersion: "1", schemaVersion: 1, order: null, keyed: false, choosable: stage === "film-look", keysError: null, keys });
const accepted = (id) => key({ status: "accepted", acceptedId: id, acceptedVersion: 1 });
const VISTA = { id: "winter-cabin-vista", name: "Winter Cabin Vista", setting: "exterior", furniture: ["stone pathway", "heavy wooden door", "lit window"] };
const findings = [38, 39].map((slot) => ({ code: "SCENE-INSIDE-OUT", severity: "block", path: `scenes[0].slots[${slot}].intention`, match: "interior",
  message: `Shot ${slot + 1} of scene 1 is set at Winter Cabin Vista, but its intention is inside ("interior").` }));

test("the press the reply names is the one the card offers on take 7's own timing, with the same cost words", () => {
  const stages = [row("film-notes", [accepted("notes-1")]), row("film-look", [key({ key: "", status: "accepted", acceptedId: "look-2", acceptedVersion: 2 })]),
    ...["film-design-style", "film-design-presence", "film-design-place", "film-design-props"].map((stage) => row(stage, [accepted(`${stage}-1`)])),
    row("film-scenes", [key({ key: "", status: "draft", draftIds: ["scenes-1"] })]), row("film-shots", [key({ status: "waiting-upstream" })])];
  const question = { binding: { messageId: `director-question:scenes-1:${SHA}`, projectId: "film-p", stage: "film-scenes", key: "", artifactId: "scenes-1", artifactVersion: 1, contentSha: SHA, inputsSha: SHA },
    options: [{ value: "accept", label: "Accept Scene timing", detail: "", blockers: findings.map((entry) => entry.message) }], blocked: true, status: "draft", allowedCommands: ["request-correction"] };
  const step = filmNextStep({ stages, question, questionContent: T7.scenes.content, questionFindings: findings, tab: "board", placeDesigns: [VISTA], placeNames: { "winter-cabin-vista": "Snowy Hill Cabin" } });
  assert.ok(step.addInside, "the card offers the inside on take 7");
  assert.equal(step.addInside.press.label, FILM_ADD_INSIDE_LABEL);
  assert.equal(step.addInside.cost, filmAddInsideCost(step.addInside.place));
  assert.ok(directorFilmInsideAnswer(K.K2b, FILM).text.includes(`“${step.addInside.press.label}”`));
});

function brain(context) {
  const seen = { completions: 0 };
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const href = String(url);
    if (href.startsWith("http://127.0.0.1:8188/")) return new Response("Fixture inventory unavailable", { status: 503 });
    assert.ok(href.startsWith("http://brain.test/"), `only the brain may be reached, not ${href}`);
    if (href.endsWith("/health")) return Response.json({ status: "ok" });
    if (href.endsWith("/props")) return Response.json({ default_generation_settings: { n_ctx: 16_384 }, model_path: "/models/fixture-chat-4b.gguf" });
    if (href.endsWith("/tokenize")) return Response.json({ tokens: new Array(Math.ceil(JSON.parse(init.body).content.length / 4)).fill(1) });
    if (href.endsWith("/v1/chat/completions")) { seen.completions++; return Response.json({ choices: [{ message: { content: "Propose a new shot entry: Shot 2, Kitchen Tea." } }] }); }
    throw new Error(`unexpected brain request ${href}`);
  });
  return seen;
}
const post = (body) => new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

test("through the route, K2 and K2b on a Film get the fixed reply with no model; a 'would' question still reaches it", async (context) => {
  const created = await store.createProject({ name: `Inside film ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { brief: "She leaves the farmhouse.", treatment: "She leaves the Stone Farmhouse at dawn and walks to the lake." });
  const ctx = { params: Promise.resolve({ projectId: created.id }) };
  for (const text of [K.K2, K.K2b]) {
    const seen = brain(context);
    const result = await (await POST(post({ text, shotId: null, requestId: `inside-${randomUUID()}` }), ctx)).json();
    assert.equal(seen.completions, 0, `${text}: no model`);
    assert.equal(result.operation?.filmLimit, "inside", text);
    assert.equal(result.assistantMessage.text, directorFilmInsideAnswer(text, FILM).text);
    assert.equal(result.assistantMessage.conversation.reading.modelInvoked, false);
    context.mock.restoreAll();
  }
  const seen = brain(context);
  await POST(post({ text: "Would an inside scene help the middle?", shotId: null, requestId: `inside-would-${randomUUID()}` }), ctx);
  assert.equal(seen.completions, 1, "a 'would' question is the model's");
});
