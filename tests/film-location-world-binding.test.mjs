/**
 * MAKING A TOP-LEVEL LOCATION A WORLD REWRITES NOTHING AND STALES NOTHING BOUND TO IT (owner decision C, 2026-11-23:
 * "These should belong to the same reusable world while retaining their individual visual references and continuity").
 *
 * The interior of a building lives as a place of the building's own world. Stone Farmhouse (0793d82d) is a top-level
 * location, frozen into takes 2-7 and the running Director evaluation, so before an inside is created under it this asks
 * exactly what that does to an accepted place bound to it. `createLocation` writes only the new place (the world's own
 * record is not touched); a place's selection is its establishing source (id, name, words, config) and its picture's
 * bytes, never its children; and its library link reads its own world (none) and look. Held, on an accepted Film place
 * bound to a pictured top-level library location, before and after a place is made inside it:
 *  - the location's record, its selection, its library link and the project's frozen locations are byte for byte the same;
 *  - every accepted planning version (notes, look, style, cast, place, props, timing, shots) stays current;
 *  - the place's recorded selection still verifies, so its acceptance projection is not refused.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { fixture, store } = await import("./film-projection-writer-fixture.mjs");
const locations = await import("@/lib/projects/location-store");
const { readFilmLocationSelection, verifyFilmLocationSelection, filmPlaceLibraryLink } = await import("@/lib/projects/planning/film-design-server");
const { currentPlanningInputShas } = await import("@/lib/projects/planning/sources-server");
const { planningArtifactStaleness } = await import("@/lib/projects/planning/staleness");

test("an accepted place bound to a top-level location stays current, with the same selection, when a place is made inside that location", async () => {
  const f = await fixture({ pictured: true });
  const locationId = f.picture.location.id;
  const hall = f.rows.find((row) => row.kind === "film.design.place");
  assert.equal(hall.content.locationId, locationId, "the accepted hall is bound to the library place");
  const read = async () => {
    const project = await store.getProject(f.project.id), current = await currentPlanningInputShas(project);
    return { record: await locations.getLocation(locationId), selection: await readFilmLocationSelection(project, locationId), link: await filmPlaceLibraryLink(project, locationId),
      frozen: project.locationDescriptors ?? null, stale: f.rows.map((row) => [row.kind, row.key, planningArtifactStaleness(row, current).reasons.map((reason) => reason.input)]) };
  };
  const before = await read();
  assert.equal(before.record.parentId, undefined, "a top-level location");
  assert.ok(before.stale.every(([, , reasons]) => reasons.length === 0), `every accepted version is current before: ${JSON.stringify(before.stale)}`);
  assert.equal(before.link.place.world, null);

  const inside = await locations.createLocation({ name: "Hall kitchen", description: "A low kitchen behind the steel door, a stone fireplace against the far wall.", parentId: locationId });
  assert.equal(inside.parentId, locationId, "the new place is in the location's world");
  const after = await read();
  assert.deepEqual(after.record, before.record, "the world's own record is not touched");
  assert.deepEqual(after.selection, before.selection, "the selection (source and picture bytes) is the same");
  assert.deepEqual(after.link, before.link, "the place design reads the same library record, world and look");
  assert.deepEqual(after.frozen, before.frozen, "nothing frozen into the project changed");
  assert.deepEqual(after.stale, before.stale, "every accepted version is still current");
  await verifyFilmLocationSelection(await store.getProject(f.project.id), locationId, before.selection);
  /* The new place is a place of that world, as the library reads it. */
  assert.deepEqual((await filmPlaceLibraryLink(await store.getProject(f.project.id), inside.id)).place.world, before.record.name);
});
