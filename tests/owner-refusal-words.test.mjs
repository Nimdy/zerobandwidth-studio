import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

/**
 * AN OWNER'S OWN REFUSAL KEEPS ITS WORDS THROUGH ITS BOUNDARY (completion matrix P0 #18).
 *
 * P0 #18 answers an untyped failure with a fixed sentence, so a refusal written for the artist keeps its words only
 * while its owner throws a typed class. tests/lib-route-error-text.test.mjs shows each boundary keeping a typed
 * refusal's words with a hand-made instance; nothing showed that the owners themselves throw one. Here each owner's
 * real refusal goes through the boundary that answers it, so an owner that goes back to a plain `Error` fails this test
 * instead of quietly answering "Edit operation failed." or "The planning request failed." to the artist.
 */
register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);

const { editSequenceResponse } = await import("@/lib/projects/edit-sequence-server");
const { changeProjectEditor } = await import("@/lib/projects/edit-sequence-state");
const { timelineCommandResponse } = await import("@/lib/projects/timeline-edit-server");
const { verifyTimelineEditSource } = await import("@/lib/projects/timeline-edit-media");
const { planningResponse } = await import("@/lib/projects/planning/planning-route-server");
const { normalizePlanningNote } = await import("@/lib/projects/planning/staleness");
const { currentFilmStageContext } = await import("@/lib/projects/planning/film-stage-kit");
const { projectStillDirection, previewStillDirection } = await import("@/lib/projects/artist-still-direction-server");
const { mkProject, mkShot } = await import("./helpers.mjs");

/** The boundary's answer, and how many times it logged: a typed refusal is an answer, not a server fault. */
async function answered(t, call) {
  const logged = t.mock.method(console, "error", () => undefined);
  try {
    const response = await call();
    return { status: response.status, error: (await response.json()).error, logged: logged.mock.callCount() };
  } finally { logged.mock.restore(); }
}

test("the edit sequence's own refusal keeps its words at the 422 its route gives a refusal", async (t) => {
  const identity = { requestId: "owner-refusal", payloadSha256: "a".repeat(64), id: "entry", createdAt: "2026-11-23T00:00:00.000Z" };
  assert.deepEqual(await answered(t, () => editSequenceResponse(async () => changeProjectEditor(undefined, { action: "undo" }, identity))),
    { status: 422, error: "Start an edit sequence first.", logged: 0 });
});

test("the timeline's own media refusal keeps its words", async (t) => {
  assert.deepEqual(await answered(t, () => timelineCommandResponse(async () => { await verifyTimelineEditSource({}); return new Response(null); })),
    { status: 422, error: "The timeline edit is invalid.", logged: 0 });
});

test("a planning note's refusal and a Film stage's refusal keep their words", async (t) => {
  assert.deepEqual(await answered(t, () => planningResponse(async () => ({ body: normalizePlanningNote(42) }))),
    { status: 500, error: "note must be a string.", logged: 0 });
  /* The planning edit route reaches this check unwrapped (saveFilmDraftEdit), so this is the artist's answer there. */
  assert.deepEqual(await answered(t, () => planningResponse(async () => ({ body: await currentFilmStageContext({ kind: "music-video" }, "", "film-notes", async () => ({})) }))),
    { status: 500, error: "This Film stage is unavailable in the current project mode. Its recorded history is preserved.", logged: 0 });
});

test("a still direction whose chosen input is missing is refused in the owner's words", async (t) => {
  const logged = t.mock.method(console, "error", () => undefined);
  const shot = mkShot({ id: "shot", prompt: "Visible words." }); shot.castMemberIds = [];
  const project = mkProject([shot]);
  const deps = { getProject: async () => structuredClone(project), readArtifact: async () => ({ sha256: "a".repeat(64), byteLength: 1 }),
    now: () => "2026-11-23T00:00:00.000Z", commit: async () => { throw new Error("not reached"); } };
  const first = await projectStillDirection(project.id, shot.id, deps);
  const draft = { ...first.draft, composition: { source: "drawing", text: "A scene." } };
  await assert.rejects(previewStillDirection(project.id, shot.id, { expected: first.expected, draft }, deps),
    (error) => error.message === "This Shot has no drawing. Draw its panel or choose composition from words.");
  assert.equal(logged.mock.callCount(), 0, "a typed refusal is an answer, not a server fault");
});
