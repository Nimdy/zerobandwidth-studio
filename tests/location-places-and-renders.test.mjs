/**
 * WORLDS, THEIR PLACES, AND EVERY RENDER A LOCATION HAS HAD (2026-09-29).
 *
 * The owner asked for locations that hold places ("add new locations to the
 * parent location"), easy re-renders, and deleting old ones. Held here against
 * the real store, admission and ledger (isolated database and data directory),
 * with the worker's settlement reproduced exactly: the output file on disk, its
 * digest on the Run, and the store's own adoption.
 *
 *   1. a place belongs to a world; a place cannot hold places; a missing world
 *      is refused; a patch cannot move a place;
 *   2. a world is not deleted while it holds a place;
 *   3. every succeeded render is listed newest first, and an earlier one drawn
 *      from the CURRENT words can be made the image again, after which the
 *      projection shows that render as complete rather than as a hold;
 *   4. a render from earlier words, one whose bytes changed on disk, another
 *      location's Run, and a location that is rendering are all refused;
 *   5. a failed re-render still shows as failed after an earlier render was
 *      chosen, because the image also comes from an earlier Run after every
 *      failure and that must not be mistaken for a choice.
 *
 * Break-tested 2026-09-29: with `latest.status !== "succeeded" ||` removed from
 * `chosenEarlierRender`, the fifth test fails (the failure reads as complete);
 * with the byte check removed from `chooseLocationRenderById`, the fourth fails;
 * with the places check removed from `deleteLocation`, the second fails.
 * With the place refusal removed from `updateLocation`'s world look (2026-09-29),
 * the world-look test fails.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { register } from "node:module";

register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "location-places-"));
process.env.COCKPIT_DB_PATH = path.join(tmp, "cockpit.db");
process.env.ZB_TEST_PROJECT_DATA_DIR = tmp;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = tmp;

const { compileWorkflowPackage } = await import("@/lib/comfy/workflow-package-server");
const { WORKFLOW_CATALOG_MANIFEST } = await import("@/lib/comfy/workflow-catalog-manifest");
const { cockpitDb } = await import("@/lib/server/sqlite");
const locations = await import("@/lib/projects/location-store");
const contract = await import("@/lib/projects/location-workflow-package-contract");
const server = await import("@/lib/projects/location-workflow-package-server");
const renders = await import("@/lib/projects/location-renders-server");
const listRoute = await import("@/app/api/locations/route");
const idRoute = await import("@/app/api/locations/[id]/route");

const zImageEntry = WORKFLOW_CATALOG_MANIFEST.find((entry) => entry.id === "z-image-turbo");
const compileFixture = (request) => compileWorkflowPackage(request, { manifest: [{ ...zImageEntry, operationalStatus: "sovereign" }] });
const db = cockpitDb();

after(async () => {
  delete process.env.COCKPIT_DB_PATH;
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.ZB_TEST_INGREDIENTS_DATA_DIR;
  await fs.rm(tmp, { recursive: true, force: true });
});

const json = (method, body) => new Request("http://sandbox/api/locations", {
  method, headers: { "content-type": "application/json" }, body: JSON.stringify(body),
});

async function world(suffix, extra = {}) {
  return locations.createLocation({ name: `World ${suffix}`, description: `An exact empty world ${suffix}.`, ...extra });
}

/** Admit a real Run, then settle it as the worker does: file, digest on the Run, adoption. */
async function render(location, seed, bytes) {
  const admitted = await server.admitLocationEstablishingWorkflowPackage(
    { locationId: location.id, intent: contract.parseLocationEstablishingWorkflowPackageRequest(JSON.stringify({ seed })) },
    { compile: compileFixture, ensureWorker: () => undefined },
  );
  const ref = { filename: `establishing_${seed}_.png`, subfolder: `location-library/${location.id}/establishing`, type: "output" };
  const file = path.join(process.env.COMFY_OUTPUT_DIR, ref.subfolder, ref.filename);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, bytes);
  const output = { ref, sha256: createHash("sha256").update(bytes).digest("hex"), byteLength: bytes.length, role: "generated-image" };
  const finishedAt = new Date(Date.now() + seed).toISOString();
  db.prepare("UPDATE cockpit_jobs SET status = 'succeeded', result_json = ?, finished_at = ?, updated_at = ? WHERE id = ?")
    .run(JSON.stringify({ workflowPackageOutput: output }), finishedAt, finishedAt, admitted.runId);
  const payload = contract.assertLocationEstablishingWorkflowPackagePayload(JSON.parse(db.prepare("SELECT payload_json FROM cockpit_jobs WHERE id = ?").get(admitted.runId).payload_json));
  const adopted = await locations.adoptLocationEstablishingRender(location.id, admitted.runId, payload.resource.sourceSha256, ref);
  assert.equal(adopted.outcome, "adopted");
  return { runId: admitted.runId, ref, file };
}

test("a place belongs to a world, a place holds no places, a missing world is refused, and a patch cannot move a place", async () => {
  const w = await world("parent");
  const made = await listRoute.POST(json("POST", { name: "The chamber", description: "A sealed chamber in the vault.", parentId: w.id }));
  assert.equal(made.status, 200, await made.clone().text());
  const place = (await made.json()).location;
  assert.equal(place.parentId, w.id);
  assert.equal(Object.hasOwn(w, "parentId"), false, "a world's record carries no parentId at all");

  const nested = await listRoute.POST(json("POST", { name: "Deeper", description: "A place inside a place.", parentId: place.id }));
  assert.equal(nested.status, 400);
  assert.match((await nested.json()).error, /is itself a place in a world/);
  const orphan = await listRoute.POST(json("POST", { name: "Lost", description: "A place in nowhere.", parentId: randomUUID() }));
  assert.equal(orphan.status, 404);
  const moved = await idRoute.PATCH(json("PATCH", { parentId: randomUUID() }), { params: Promise.resolve({ id: place.id }) });
  assert.equal(moved.status, 400, "a place's world is chosen when it is made and never patched");
  assert.equal((await locations.getLocation(place.id)).parentId, w.id);
});

test("a world's look is set and cleared through PATCH, moves no source hash, and is refused on a place", async () => {
  /* The look feeds a PLACE's prompt, which its Run records verbatim; the world's own Runs must not diverge (MEASURED_REFERENCE §8cl). */
  const w = await world("look");
  const sha = (record) => locations.locationEstablishingSourceSha256(locations.locationEstablishingSourceSnapshot(record));
  const before = sha(w);
  const ctx = (id) => ({ params: Promise.resolve({ id }) });
  const set = await idRoute.PATCH(json("PATCH", { worldLook: "  Concrete and dark steel under cold fluorescent light.  " }), ctx(w.id));
  assert.equal(set.status, 200, await set.clone().text());
  const stored = await locations.getLocation(w.id);
  assert.equal(stored.worldLook, "Concrete and dark steel under cold fluorescent light.");
  assert.equal(sha(stored), before, "a look moves no source hash");

  const place = await locations.createLocation({ name: "Look place", description: "A place with no look of its own.", parentId: w.id });
  const onPlace = await idRoute.PATCH(json("PATCH", { worldLook: "Brick and brass." }), ctx(place.id));
  assert.equal(onPlace.status, 400);
  assert.match((await onPlace.json()).error, /set the look on its world/);
  assert.equal(Object.hasOwn(await locations.getLocation(place.id), "worldLook"), false, "the place holds none");

  assert.equal((await idRoute.PATCH(json("PATCH", { worldLook: 5 }), ctx(w.id))).status, 400);
  const cleared = await idRoute.PATCH(json("PATCH", { worldLook: "" }), ctx(w.id));
  assert.equal(cleared.status, 200);
  assert.equal(Object.hasOwn(await locations.getLocation(w.id), "worldLook"), false, "a blank look clears it");
});

test("a world is not deleted while it holds a place, and is once its place is gone", async () => {
  const w = await world("holding");
  const place = await locations.createLocation({ name: "Only place", description: "The one place here.", parentId: w.id });
  await assert.rejects(locations.deleteLocation(w.id), (error) => error.status === 409 && /still holds a place \(“Only place”\)\. Delete it first/.test(error.message));
  assert.ok(await locations.getLocation(w.id), "the world is still there");
  assert.equal(await locations.deleteLocation(place.id), true);
  assert.equal(await locations.deleteLocation(w.id), true);
});

test("every render is listed newest first, and an earlier one from the current words can be made the image again", async () => {
  const w = await world("gallery");
  const first = await render(w, 1, Buffer.from("first render"));
  const second = await render(w, 2, Buffer.from("second render"));
  const listed = await renders.listLocationRenders(w.id);
  assert.deepEqual(listed.entries.map((entry) => [entry.runId, entry.current, entry.sameWords, entry.seed]), [
    [second.runId, true, true, 2],
    [first.runId, false, true, 1],
  ]);

  const chosen = await renders.chooseLocationRenderById(w.id, first.runId);
  assert.equal(chosen.imageRunId, first.runId);
  assert.deepEqual(chosen.image, first.ref);
  const projection = await server.projectLocationEstablishingWorkflowPackage(w.id);
  assert.equal(projection.phase, "completed", "a deliberate choice is not a hold");
  assert.equal(projection.runId, first.runId, "the evidence shown is the chosen render's own Run");
  assert.equal(projection.error, null);
});

test("an earlier render from other words, with changed bytes, from another location, or while rendering is refused", async () => {
  const w = await world("refusals");
  const first = await render(w, 3, Buffer.from("third render"));
  const second = await render(w, 4, Buffer.from("fourth render"));
  const other = await world("other");
  const elsewhere = await render(other, 5, Buffer.from("another place"));

  await assert.rejects(renders.chooseLocationRenderById(w.id, elsewhere.runId), (error) => error.status === 404);

  await fs.writeFile(first.file, "changed after its Run");
  await assert.rejects(renders.chooseLocationRenderById(w.id, first.runId), (error) => error.status === 409 && /changed on disk/.test(error.message));
  await fs.writeFile(first.file, "third render");

  await locations.updateLocation(w.id, { description: "Different words for this world now." });
  const listed = await renders.listLocationRenders(w.id);
  assert.ok(listed.entries.every((entry) => entry.sameWords === false), "both were drawn from the earlier words");
  await assert.rejects(renders.chooseLocationRenderById(w.id, first.runId), (error) => error.status === 409 && /drawn from earlier words/.test(error.message));
  assert.equal((await locations.getLocation(w.id)).imageRunId, second.runId, "the image did not move");

  const busy = await world("busy");
  const done = await render(busy, 6, Buffer.from("sixth render"));
  await render(busy, 7, Buffer.from("seventh render"));
  await server.admitLocationEstablishingWorkflowPackage(
    { locationId: busy.id, intent: contract.parseLocationEstablishingWorkflowPackageRequest(JSON.stringify({ seed: 8 })) },
    { compile: compileFixture, ensureWorker: () => undefined },
  );
  await assert.rejects(renders.chooseLocationRenderById(busy.id, done.runId), (error) => error.status === 409 && /render is running/.test(error.message));
});

test("a failed re-render after an earlier render was chosen still shows as failed", async () => {
  const w = await world("failure");
  const first = await render(w, 9, Buffer.from("ninth render"));
  await render(w, 10, Buffer.from("tenth render"));
  await renders.chooseLocationRenderById(w.id, first.runId);
  const admitted = await server.admitLocationEstablishingWorkflowPackage(
    { locationId: w.id, intent: contract.parseLocationEstablishingWorkflowPackageRequest(JSON.stringify({ seed: 11 })) },
    { compile: compileFixture, ensureWorker: () => undefined },
  );
  const failedAt = new Date(Date.now() + 60_000).toISOString();
  db.prepare("UPDATE cockpit_jobs SET status = 'failed', last_error = ?, finished_at = ?, updated_at = ? WHERE id = ?")
    .run("the sampler ran out of memory", failedAt, failedAt, admitted.runId);
  await locations.failLocationEstablishingRender(w.id, admitted.runId, "the sampler ran out of memory");
  const projection = await server.projectLocationEstablishingWorkflowPackage(w.id);
  assert.equal(projection.phase, "failed", "the failure is on screen, not read as a choice");
  assert.equal(projection.runId, admitted.runId);
  assert.match(projection.error ?? "", /ran out of memory/);
  assert.equal(projection.location.imageRunId, first.runId, "and the chosen image is untouched");
});
