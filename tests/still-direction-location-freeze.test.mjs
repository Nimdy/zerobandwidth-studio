/**
 * A STILL-DIRECTION READ OBSERVES (2026-09-14).
 *
 * 3dac51a made a board place's establishing image Image 1 for a still, and
 * backfilled the frozen place descriptor from the still-direction GET: a read
 * that wrote the project. The same freeze replaced the name and description of
 * a descriptor frozen without an image with whatever the library said now,
 * silently rewriting an old record. A read and a preview now show the place
 * without writing; acceptance, an explicit write, persists it; an existing
 * frozen descriptor is never rewritten.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";

const store = await import("@/lib/projects/store");
const locations = await import("@/lib/projects/location-store");
const official = await import("@/lib/projects/casting-official-server");
const route = await import("@/app/api/projects/[projectId]/shots/[shotId]/still-direction/route");

const DB_FILE = () => path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json");
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function writeLibraryImage(locationId, filename, bytes) {
  const image = { filename, subfolder: `location-library/${locationId}`, type: "output" };
  await fs.mkdir(path.join(process.env.COMFY_OUTPUT_DIR, image.subfolder), { recursive: true });
  await fs.writeFile(path.join(process.env.COMFY_OUTPUT_DIR, image.subfolder, image.filename), bytes);
  await locations.updateLocation(locationId, { image });
  return image;
}

async function editStoredProject(projectId, edit) {
  const db = JSON.parse(await fs.readFile(DB_FILE(), "utf8"));
  edit(db.projects.find((project) => project.id === projectId));
  await fs.writeFile(DB_FILE(), JSON.stringify(db));
}

async function storedProject(projectId) {
  return JSON.parse(await fs.readFile(DB_FILE(), "utf8")).projects.find((project) => project.id === projectId);
}

/** A board with one library place and an uncast Shot. `withImage` decides whether the library had an image when it was placed. */
async function boardWithPlace({ withImage = true } = {}) {
  const place = await locations.createLocation({ name: `Neon Beach ${randomUUID().slice(0, 6)}`, description: "Night sand and neon." });
  const bytes = Buffer.from(`establishing ${place.id}\n`);
  const image = withImage ? await writeLibraryImage(place.id, "establishing.png", bytes) : null;
  const project = await store.createProject({ name: `Still place ${randomUUID().slice(0, 8)}` });
  await store.createStoryboardBoard(project.id, "A board");
  const placed = await official.placeLibraryRecordOnStoryboardCasting({ projectId: project.id, locationId: place.id });
  assert.equal(placed.outcome, "added");
  const shot = await store.addShot(project.id, { prompt: "Waves under neon light." });
  const context = { params: Promise.resolve({ projectId: project.id, shotId: shot.id }) };
  return { place, bytes, image, project, shot, cardId: placed.cardId, context };
}

const get = (context) => route.GET(new Request("http://sandbox/still-direction"), context);
const send = (method, context, body) => route[method](new Request("http://sandbox/still-direction", {
  method, headers: { "content-type": "application/json" }, body: JSON.stringify(body),
}), context);

test("a still-direction GET and preview write nothing, and a board place with no frozen descriptor is still Image 1", async () => {
  const f = await boardWithPlace();
  // A board that gained its place before the freeze existed.
  await editStoredProject(f.project.id, (project) => { delete project.locationDescriptors[f.place.id]; });
  const before = await fs.readFile(DB_FILE());

  const read = await get(f.context);
  assert.equal(read.status, 200, await read.clone().text());
  const projection = await read.json();
  assert.equal(projection.options.location.locationId, f.place.id);
  assert.equal(projection.options.location.sha256, sha(f.bytes));
  assert.equal(projection.options.location.byteLength, f.bytes.length);
  assert.equal(projection.draft.composition.source, "location", "the place is the composition image");
  assert.equal(projection.project.locationDescriptors?.[f.place.id], undefined, "the read returns the stored record as stored");

  const previewed = await send("POST", f.context, { expected: projection.expected, draft: projection.draft });
  assert.equal(previewed.status, 200, await previewed.clone().text());
  const { preview } = await previewed.json();
  assert.equal(preview.direction.inputs[0].origin.kind, "location");
  assert.equal(preview.direction.inputs[0].sha256, sha(f.bytes));

  assert.deepEqual(await fs.readFile(DB_FILE()), before, "the stored project bytes are identical after a read and a preview");
});

test("accepting the direction is the explicit write that backfills the missing descriptor, and the read's source proof holds", async () => {
  const f = await boardWithPlace();
  await editStoredProject(f.project.id, (project) => { delete project.locationDescriptors[f.place.id]; });
  const projection = await (await get(f.context)).json();
  const { preview } = await (await send("POST", f.context, { expected: projection.expected, draft: projection.draft })).json();

  const accepted = await send("PUT", f.context, { expected: projection.expected, draft: projection.draft, previewSha256: preview.previewSha256 });
  assert.equal(accepted.status, 200, await accepted.clone().text());
  const body = await accepted.json();
  assert.equal(body.accepted.inputs[0].origin.kind, "location");
  assert.equal(body.accepted.inputs[0].sha256, sha(f.bytes));
  const frozen = (await storedProject(f.project.id)).locationDescriptors[f.place.id];
  assert.deepEqual(frozen, {
    name: f.place.name, description: f.place.description,
    image: f.image, artifactSha256: sha(f.bytes), byteLength: f.bytes.length,
  });
});

test("an existing frozen descriptor survives a library rename on reads and on every explicit freeze", async () => {
  const f = await boardWithPlace();
  const original = structuredClone((await storedProject(f.project.id)).locationDescriptors[f.place.id]);
  assert.equal(original.artifactSha256, sha(f.bytes));

  await locations.updateLocation(f.place.id, { name: "Renamed Shore", description: "Day sand, no neon." });
  const replacement = Buffer.from("a different establishing image\n");
  await writeLibraryImage(f.place.id, "replacement.png", replacement);

  const projection = await (await get(f.context)).json();
  assert.equal(projection.options.location.name, original.name, "the read shows the frozen name");
  assert.equal(projection.options.location.sha256, original.artifactSha256, "the read shows the frozen bytes");

  await store.freezeBoardLocationDescriptors(f.project.id);
  await store.markStoryboardCastingCardOfficial(f.project.id, f.cardId, f.place.id);
  assert.deepEqual((await storedProject(f.project.id)).locationDescriptors[f.place.id], original);
});

test("a descriptor frozen without an image keeps its name and description through a rename; only a verified image is added", async () => {
  const f = await boardWithPlace({ withImage: false });
  const original = structuredClone((await storedProject(f.project.id)).locationDescriptors[f.place.id]);
  assert.deepEqual(original, { name: f.place.name, description: f.place.description });

  await locations.updateLocation(f.place.id, { name: "Renamed Shore", description: "Day sand, no neon." });
  const bytes = Buffer.from("an image the library gained later\n");
  const image = await writeLibraryImage(f.place.id, "later.png", bytes);

  const before = await fs.readFile(DB_FILE());
  const projection = await (await get(f.context)).json();
  assert.equal(projection.options.location.name, original.name);
  assert.deepEqual(await fs.readFile(DB_FILE()), before, "the read wrote nothing");

  await store.freezeBoardLocationDescriptors(f.project.id);
  assert.deepEqual((await storedProject(f.project.id)).locationDescriptors[f.place.id], {
    ...original, image, artifactSha256: sha(bytes), byteLength: bytes.length,
  });
});
