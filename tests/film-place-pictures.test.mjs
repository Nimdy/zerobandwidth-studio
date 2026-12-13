/**
 * THE LAST PLACE'S PRESS DRAWS THEM ALL (owner, 2026-12-04: "the AI director should be making them in canvas"; of a draw button
 * beside work under way: "hate to have a new user clicking [things] and causing dup efforts").
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { drawFilmPlacePictures } = await import("@/lib/director/film-place-pictures-server");
const { filmNextStep } = await import("@/lib/director/film-next-step");
const { parseDirectorConversationCommand } = await import("@/lib/director/project-conversation-server");

const stages = (...states) => [{ stage: "film-design-place", keys: states.map((status, at) => ({ key: `place-${at}`, status, orphaned: false })) }];
const REQUEST = { prompt: "A quiet inlet, wide establishing shot of the empty location", width: 1344, height: 768 };

test("every accepted place without a picture is drawn once, and nothing is drawn while a place is left", async () => {
  const drawn = [], needs = { a: { request: REQUEST, drawing: false }, b: { request: REQUEST, drawing: true }, c: null, d: { request: REQUEST, drawing: false } };
  const deps = { reading: async (id) => ({ picture: needs[id] }), draw: async ({ locationId, intent }) => { drawn.push([locationId, intent.prompt]); if (locationId === "d") throw Object.assign(new Error("busy"), { status: 409 }); } };
  assert.deepEqual(await drawFilmPlacePictures(stages("accepted", "ready"), ["a"], deps), { started: 0, failed: null });
  assert.deepEqual(drawn, []);
  const result = await drawFilmPlacePictures(stages("accepted", "accepted"), ["a", "a", "b", "c", "d"], deps);
  assert.deepEqual(drawn, [["a", REQUEST.prompt], ["d", REQUEST.prompt]], "one being drawn and one with a picture are left alone");
  assert.equal(result.started, 1); assert.ok(result.failed, "a refusal is said and never fails the press");
});

test("only the last place's press draws, it says how many, and the command cannot draw without accepting", () => {
  const key = (name, status, draftIds = []) => ({ key: name, status, acceptedId: status === "accepted" ? `${name}-1` : null, acceptedVersion: null, draftIds, locked: false, stale: false, staleReasons: [], missingInputs: null, inputsError: null, orphaned: false, jobs: [] });
  const row = (stage, keys, keyed = false) => ({ stage, applicable: true, kind: stage, keyed, keysError: null, keys });
  const binding = { messageId: "q", projectId: "p", stage: "film-design-place", key: "winter", artifactId: "w", artifactVersion: 1, contentSha: "c".repeat(64), inputsSha: "c".repeat(64) };
  const question = { binding, options: [], blocked: false, status: "draft", allowedCommands: ["request-correction", "create-location"], title: "t", locationChoice: { placeId: "winter", name: "Winter", paragraph: "Snow lies on the pass.", selected: null, candidates: [], worlds: [] } };
  const at = (spring, placeViews) => filmNextStep({ tab: "references", question, placeViews, stages: [row("film-notes", [key("", "accepted")]), row("film-look", [key("", "accepted")]), row("film-design-style", [key("", "accepted")]), row("film-design-presence", [key("", "accepted")]),
    row("film-design-place", [key("spring", spring), key("winter", "draft", ["w"])], true), row("film-design-props", [key("", "waiting-upstream")])] }).primary;
  const last = at("accepted", [{ early: true, state: "picture", placeName: "Spring", locationId: "l", suggestions: [], picture: { request: REQUEST } }]);
  assert.equal(last.label, "Yes, list the props · draws 2 pictures");
  assert.equal(last.action.command.drawPlaces, true);
  const earlier = at("ready", null);
  assert.deepEqual([earlier.label, earlier.action.command.drawPlaces], ["Yes, next place", undefined]);
  assert.equal(parseDirectorConversationCommand(last.action.command).drawPlaces, true);
  assert.throws(() => parseDirectorConversationCommand({ kind: "create-location", binding, drawPlaces: true }), (error) => error.status === 400);
});

/* Owner, 2026-12-04, on twenty lines of planned views: "this is horriable UX". */
test("the yes to the locations plan draws its pictures: two sides of one place both, outdoors in outdoor words, none twice", async () => {
  const { drawFilmPlaceAngles } = await import("@/lib/director/film-place-pictures-server");
  const angle = (id, kind, toward, from) => ({ id, kind, toward, from, facetId: null, why: "" });
  const plan = { version: 1, places: [{ placeId: "spring", angles: [angle("a", "side", "rock on the right", "left"), angle("b", "side", "rock in the centre", "right"), angle("c", "closer", "melting ice", null)] }] };
  const artifacts = (status) => [{ id: "p", kind: "film.design.place", key: "spring", status: "accepted", content: { locationId: "loc", setting: "exterior" } }, { id: "plan", kind: "film.design.angles", key: "", status, content: plan }];
  const reading = async () => ({ picture: null, wide: {}, lanes: { edit: { offered: true }, draw: { offered: true } }, drawings: [], coverage: [] });
  const drawn = [], draw = async (id, request) => { drawn.push([id, request.kind, request.toward, request.from, request.setting]); };
  assert.deepEqual(await drawFilmPlaceAngles(artifacts("accepted"), { reading, draw }), { started: 3, failed: null });
  assert.deepEqual(drawn, [["loc", "side", "rock on the right", "left", "exterior"], ["loc", "side", "rock in the centre", "right", "exterior"], ["loc", "closer", "melting ice", null, "exterior"]]);
  drawn.length = 0;
  const busy = async () => ({ ...await reading(), drawings: [{ kind: "side", toward: "rock on the right", from: "left", status: "drawing" }] });
  assert.equal((await drawFilmPlaceAngles(artifacts("accepted"), { reading: busy, draw })).started, 0, "a place already being drawn is left alone");
  assert.equal((await drawFilmPlaceAngles(artifacts("draft"), { reading, draw })).started, 0, "a plan nobody accepted draws nothing");

  const key = (name, status, draftIds = []) => ({ key: name, status, acceptedId: status === "accepted" ? `${name}-1` : null, acceptedVersion: null, draftIds, locked: false, stale: false, staleReasons: [], missingInputs: null, inputsError: null, orphaned: false, jobs: [] });
  const row = (stage, status, draftIds) => ({ stage, applicable: true, kind: stage, keyed: false, keysError: null, keys: [key("", status, draftIds)] });
  const binding = { messageId: "q", projectId: "p", stage: "film-design-angles", key: "", artifactId: "plan", artifactVersion: 1, contentSha: "c".repeat(64), inputsSha: "c".repeat(64) };
  const view = filmNextStep({ tab: "references", placeNames: { spring: "Fjord in spring" }, questionContent: plan, question: { binding, options: [], blocked: false, status: "draft", allowedCommands: ["accept-planning", "request-correction"], title: "t" },
    stages: [...["film-notes", "film-look", "film-design-style", "film-design-presence", "film-design-props"].map((stage) => row(stage, "accepted")), row("film-design-angles", "draft", ["plan"]), row("film-scenes", "waiting-upstream")] });
  assert.match(view.primary.label, /^Yes, draw these · up to 3 pictures · about /);
  assert.deepEqual(view.primary.action, { kind: "director-accept", drawAngles: true });
  assert.deepEqual(view.cards, [{ placeId: "spring", name: "Fjord in spring", note: "3 new pictures", shows: ["from the left toward the rock on the right", "from the right toward the rock in the centre", "close up on the melting ice"] }]);
  assert.equal(parseDirectorConversationCommand({ kind: "accept-planning", binding, continueTextPlanning: true, drawAngles: true }).drawAngles, true);
  for (const bad of [{ binding, drawAngles: true }, { binding: { ...binding, stage: "film-scenes" }, continueTextPlanning: true, drawAngles: true }])
    assert.throws(() => parseDirectorConversationCommand({ kind: "accept-planning", ...bad }), (error) => error.status === 400, "it draws only with the plan's own accept");
});
