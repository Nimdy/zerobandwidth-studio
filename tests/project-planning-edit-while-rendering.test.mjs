/**
 * THE BRIEF SAVES WHILE SOMETHING RENDERS (2026-09-14). Every project edit
 * waited for the global heavy-work slot, so the Director's first onboarding
 * step lost the artist's brief with a 409 whenever any GPU work ran. Planning
 * words reach no render and now save under the store's own lock; every other
 * project field, and any patch mixing one in, keeps the full fence.
 */
import { register } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";

register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);
const store = await import("@/lib/projects/store");
const { claimLtxSlot, releaseLtxSlot } = await import("@/lib/comfy/ltx-lock");
const C = await import("@/lib/projects/contracts");
const route = await import("@/app/api/projects/[projectId]/route");

const patch = (projectId, body) => route.PATCH(
  new Request("http://sandbox/api/projects", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  { params: Promise.resolve({ projectId }) },
);

test("planning words save while another workload holds the heavy slot; a generation field in the same patch is still fenced", async () => {
  const project = await store.createProject({ name: "Planning while rendering" });
  assert.equal(claimLtxSlot("elsewhere-render", "Shot render · elsewhere", Date.now()), true);
  try {
    const brief = await patch(project.id, { brief: "A signal learns to speak.", treatment: "Two beings of light meet in the void." });
    assert.equal(brief.status, 200, await brief.clone().text());
    const saved = await store.getProject(project.id);
    assert.deepEqual([saved.brief, saved.treatment], ["A signal learns to speak.", "Two beings of light meet in the void."]);
    /* Whether the Director casts from the library reaches no render either. */
    const libraryOff = await patch(project.id, { directorCastsLibrary: false });
    assert.equal(libraryOff.status, 200, await libraryOff.clone().text());
    assert.equal((await store.getProject(project.id)).directorCastsLibrary, false);
    /* Nor does a film's library picks list: it reaches the Film look's prompt and who may be cast, never a render. */
    const picks = await patch(project.id, { filmLibrary: { locationIds: [], characterIds: [] } });
    assert.equal(picks.status, 200, await picks.clone().text());
    assert.deepEqual((await store.getProject(project.id)).filmLibrary, { locationIds: [], characterIds: [] });

    const negative = await patch(project.id, { negativePreset: "abstract" });
    assert.equal(negative.status, 409, "a generation parameter still waits for the slot");
    const mixed = await patch(project.id, { brief: "Changed", negativePreset: "abstract" });
    assert.equal(mixed.status, 409, "one generation field puts the whole patch behind the fence");
    const kind = await patch(project.id, { kind: "visual" });
    assert.equal(kind.status, 409, "kind derives the cast policy, so it is not a planning word");
    assert.equal((await store.getProject(project.id)).brief, "A signal learns to speak.", "the refused patches wrote nothing");
  } finally {
    releaseLtxSlot("elsewhere-render");
  }
  assert.equal(C.projectPatchIsPlanningOnly({}), false, "an empty patch is not planning-only");
  assert.deepEqual([...C.PROJECT_PLANNING_EDIT_FIELDS].sort(), ["brief", "directorCastsLibrary", "filmLibrary", "genre", "name", "songTitle", "targetDurationSeconds", "treatment"]);
});
