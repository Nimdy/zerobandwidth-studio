/**
 * A LOCATION STUDIO WITH MANY VIEWS (owner, 2026-11-18: "keep this one? what if I want them all... and maybe more?
 * ... maybe I would want 8 more different concepts and then I might want them to be its own location later too").
 *
 * Driven through `app/api/locations/[id]/angles` (GET, POST, PUT), `.../angles/picks` (PUT) and `.../angles/promote`
 * (POST) against the real location store, the real Lab admission saga, catalog, receipts and input store, and the
 * real library source-mutation fence, in the isolated database and data directories tests/setup.mjs gives every file,
 * on the DGX Spark profile. `admitLabRuns` is the real admission with no worker kicked (as in
 * tests/location-angles-route.test.mjs); a Run's settlement is reproduced as the worker writes it. An admitted Run is
 * a queued cockpit job, so it is exactly what the fence sees while the GPU is busy. Nothing reaches ComfyUI or a GPU.
 *
 *   1. one press draws one intent up to eight times, one Lab Run each with its own seed, in order;
 *   2. a PICK while a GPU job is active is recorded at once and NOT applied; the next read that finds the GPU free
 *      copies the drawing's exact bytes into the location's coverage; an un-pick leaves coverage the same way;
 *   3. keeping appends: any number of each kind, beside a slot view kept before, which stays byte-identical and
 *      cannot be un-picked;
 *   4. a pick is held to Keep's checks, by name;
 *   5. a view becomes its own place: a new location in the same world, its picture the drawing's exact bytes, its
 *      words the thing it looks toward then its parent's words, the parent untouched — while the GPU is busy;
 *   6. the reading carries what a studio needs in one call: words, coverage, drawings newest first, waiting picks,
 *      and the drawing on the GPU now.
 */
import { after, mock, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { register } from "node:module";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

process.env.COMFY_URL = "http://127.0.0.1:9";
const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
after(() => { process.env.COCKPIT_HARDWARE_PROFILE = previousProfile; });

const sharp = (await import("sharp")).default;
const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
resetRuntimePolicyCache();
const lab = await import("@/lib/lab/lab-run-server");
const served = mock.module("@/lib/lab/lab-run-server", {
  namedExports: { ...lab, admitLabRuns: (request, overrides = {}, scope, curation) => lab.admitLabRuns(request, { ...overrides, ensureWorker: () => undefined, hardwareProfileId: () => "dgx-spark" }, scope, curation) },
});
after(() => served.restore());
const route = await import("@/app/api/locations/[id]/angles/route");
const picksRoute = await import("@/app/api/locations/[id]/angles/picks/route");
const promoteRoute = await import("@/app/api/locations/[id]/angles/promote/route");
const locations = await import("@/lib/projects/location-store");
const jobs = await import("@/lib/projects/gpu-job-store");
const { cockpitDb } = await import("@/lib/server/sqlite");
const db = cockpitDb();

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const ctx = (id) => ({ params: Promise.resolve({ id }) });
async function send(handler, url, method, id, body) {
  const response = await handler(new Request(url, {
    method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }), ctx(id));
  return { status: response.status, body: await response.json() };
}
const call = (method, id, body) => send(route[method], `http://sandbox/api/locations/${id}/angles`, method, id, body);
const pick = (id, body) => send(picksRoute.PUT, `http://sandbox/api/locations/${id}/angles/picks`, "PUT", id, body);
const promote = (id, body) => send(promoteRoute.POST, `http://sandbox/api/locations/${id}/angles/promote`, "POST", id, body);
const bound = (runId, slotId) => jobs.getJob(runId).payload.bindings.find((binding) => binding.slotId === slotId)?.value;
const activeJobs = () => db.prepare("SELECT COUNT(*) AS n FROM cockpit_jobs WHERE status IN ('admitting', 'queued', 'claimed', 'running')").get().n;
const onDisk = async (ref) => fs.readFile(path.join(process.env.COMFY_OUTPUT_DIR, ref.subfolder, ref.filename));

const LOOK = "Concrete and dark steel under cold fluorescent light, heavy and secretive.";
const VAULT = "sealed concrete room, mirrored walls, floating binary glyphs, dead terminal array, cracked console screen, static field hum";

async function png(rgb) {
  return sharp({ create: { width: 1344, height: 768, channels: 3, background: rgb } }).png().toBuffer();
}

async function picture(location, name, rgb) {
  const bytes = await png(rgb);
  const ref = { filename: name, subfolder: `location-library/${location.id}/establishing`, type: "output" };
  await fs.mkdir(path.join(process.env.COMFY_OUTPUT_DIR, ref.subfolder), { recursive: true });
  await fs.writeFile(path.join(process.env.COMFY_OUTPUT_DIR, ref.subfolder, name), bytes);
  await locations.updateLocation(location.id, { image: ref, imageRunId: null });
  return { ref, sha256: sha(bytes) };
}

/** Settle a Run as the worker does: its output file on disk, its digest on the Run. */
async function settle(runId, rgb) {
  const bytes = await png(rgb);
  const ref = { filename: `${runId}_00001_.png`, subfolder: `lab/${runId}`, type: "output" };
  await fs.mkdir(path.join(process.env.COMFY_OUTPUT_DIR, ref.subfolder), { recursive: true });
  await fs.writeFile(path.join(process.env.COMFY_OUTPUT_DIR, ref.subfolder, ref.filename), bytes);
  const finishedAt = new Date().toISOString();
  db.prepare("UPDATE cockpit_jobs SET status = 'succeeded', result_json = ?, finished_at = ?, updated_at = ? WHERE id = ?")
    .run(JSON.stringify({ workflowPackageOutput: { ref, sha256: sha(bytes), byteLength: bytes.length, mediaKind: "image", role: "generated-image" } }), finishedAt, finishedAt, runId);
  return { ref, sha256: sha(bytes), bytes };
}

async function vault(suffix) {
  const world = await locations.createLocation({ name: `Matrix Underworld ${suffix}`, description: "A black vault the size of a city." });
  await locations.updateLocation(world.id, { worldLook: LOOK });
  const place = await locations.createLocation({ name: "Circuit Vault", description: VAULT, parentId: world.id });
  const wide = await picture(place, "wide.png", { r: 90, g: 90, b: 90 });
  return { world: await locations.getLocation(world.id), place: await locations.getLocation(place.id), wide };
}

/** One finished drawing of the place. */
async function drawn(place, intent, rgb) {
  const answer = await call("POST", place.id, intent);
  assert.equal(answer.status, 202, JSON.stringify(answer.body));
  const output = await settle(answer.body.draw.runId, rgb);
  return { runId: answer.body.draw.runId, output };
}

/** Make the GPU busy: one more admitted drawing, queued. Returns a function that settles it. */
async function busyGpu(place, intent = { kind: "reverse", toward: "the sealed entrance" }) {
  const answer = await call("POST", place.id, intent);
  assert.equal(answer.status, 202, JSON.stringify(answer.body));
  assert.ok(activeJobs() > 0, "a queued drawing is an active GPU job");
  return () => settle(answer.body.draw.runId, { r: 5, g: 5, b: 5 });
}

test("one press draws one intent up to eight times: one Lab Run each, in order, each with its own seed", async () => {
  const { place, wide } = await vault("count");
  for (const count of [0, 9, 2.5, "3"]) {
    const refused = await call("POST", place.id, { kind: "closer", toward: "the cracked console screen", count });
    assert.equal(refused.status, 400, String(count));
    assert.match(refused.body.error, /count must be a whole number from 1 to 8/);
  }
  assert.equal(activeJobs(), 0, "nothing was admitted");
  const answer = await call("POST", place.id, { kind: "closer", toward: "the cracked console screen", seed: 40, count: 3 });
  assert.equal(answer.status, 202, JSON.stringify(answer.body));
  const { draws, draw, refused } = answer.body;
  assert.equal(refused, null);
  assert.equal(draws.length, 3);
  assert.deepEqual(draw, draws[0], "draw is the first, as a single press always answered");
  assert.equal(new Set(draws.map((entry) => entry.runId)).size, 3, "one Lab Run each");
  assert.deepEqual(draws.map((entry) => bound(entry.runId, "seed")), [40, 41, 42], "the seed asked for, then the ones after it");
  assert.equal(new Set(draws.map((entry) => bound(entry.runId, "prompt"))).size, 1, "the same words, byte for byte");
  for (const entry of draws) assert.equal(jobs.getJob(entry.runId).payload.package.artifactId, "flux2-klein-base-4b-card-edit");
  const stored = await locations.getLocation(place.id);
  assert.deepEqual(stored.angleDraws.map((entry) => entry.runId), draws.map((entry) => entry.runId), "recorded in the order admitted");
  assert.ok(stored.angleDraws.every((entry) => entry.picture.sha256 === wide.sha256), "every one an edit of the same picture, by its digest");
  const again = await call("POST", place.id, { kind: "closer", toward: "the cracked console screen", count: 2 });
  assert.equal(again.status, 409, "a slot in the queue still waits, as before");
  const fresh = await call("POST", place.id, { kind: "side", toward: "the mirrored walls", from: "right", count: 2 });
  assert.equal(fresh.status, 202);
  assert.notEqual(bound(fresh.body.draws[0].runId, "seed"), bound(fresh.body.draws[1].runId, "seed"), "fresh seeds are never the same twice");
  for (const entry of [...draws, ...fresh.body.draws]) await settle(entry.runId, { r: 1, g: 1, b: 1 });
});

test("a pick while the GPU is busy is recorded at once and not applied; the next read that finds the GPU free copies its exact bytes into coverage", async () => {
  const { place } = await vault("picks");
  const side = await drawn(place, { kind: "side", toward: "the dead terminal array", from: "left" }, { r: 200, g: 10, b: 10 });
  const free = await busyGpu(place);

  const kept = await call("PUT", place.id, { runId: side.runId, sha256: side.output.sha256 });
  assert.equal(kept.status, 409, "Keep still waits for the GPU, the same fence as every library edit");
  const picked = await pick(place.id, { runId: side.runId, sha256: side.output.sha256, picked: true });
  assert.equal(picked.status, 200, JSON.stringify(picked.body));
  assert.equal(picked.body.outcome, "picked");
  assert.equal(picked.body.inCoverage, false, "not applied while a GPU job is active");
  assert.equal(picked.body.waitingForGpu, true);
  assert.equal(picked.body.reading.pendingPicks, 1);
  assert.equal(picked.body.reading.waitingForGpu, true);
  let stored = await locations.getLocation(place.id);
  const record = stored.angleDraws.find((entry) => entry.runId === side.runId);
  assert.equal(record.picked, true, "the pick is on the drawing's own record");
  assert.equal(record.pickedSha256, side.output.sha256);
  assert.equal(stored.coverage, undefined, "and nowhere a render reads");

  let reading = (await call("GET", place.id)).body;
  assert.equal(reading.pendingPicks, 1, "a read while the GPU is busy changes nothing");
  assert.deepEqual(reading.coverage, []);
  assert.equal(reading.drawings.find((row) => row.runId === side.runId).pickWaiting, true);
  assert.equal((await locations.getLocation(place.id)).coverage, undefined);

  await free();
  assert.equal(activeJobs(), 0);
  reading = (await call("GET", place.id)).body;
  assert.equal(reading.pendingPicks, 0);
  assert.equal(reading.waitingForGpu, false);
  assert.equal(reading.coverage.length, 1);
  const [entry] = reading.coverage;
  assert.deepEqual([entry.id, entry.legacy, entry.kind, entry.toward, entry.from, entry.stale], [side.runId, false, "side", "the dead terminal array", "left", null]);
  assert.equal(entry.ref.subfolder, `location-library/${place.id}/angles`, "copied under the location's own folder");
  assert.equal(sha(await onDisk(entry.ref)), side.output.sha256, "the exact bytes the Run recorded");
  assert.equal(entry.artifactSha256, side.output.sha256);
  assert.equal(entry.byteLength, side.output.bytes.length);
  assert.equal(entry.provenance.schema, "location-angle-keep-v1");
  assert.equal(entry.provenance.picked, undefined, "the pick is not part of what the view was made from");
  const row = reading.drawings.find((each) => each.runId === side.runId);
  assert.deepEqual([row.picked, row.inCoverage, row.pickWaiting], [true, true, false]);
  assert.equal(reading.angles.find((slot) => slot.kind === "side").kept.provenance.runId, side.runId, "the References card reads it as the side view kept");
  stored = await locations.getLocation(place.id);
  assert.deepEqual(stored.coverage.map((each) => each.id), [side.runId]);
  assert.equal(stored.views, undefined, "no slot view is written");

  /* An un-pick while the GPU is busy waits the same way, then leaves coverage; the copied file stays on disk. */
  const busyAgain = await busyGpu(place, { kind: "closer", toward: "the cracked console screen" });
  const unpicked = await pick(place.id, { runId: side.runId, sha256: side.output.sha256, picked: false });
  assert.equal(unpicked.status, 200, JSON.stringify(unpicked.body));
  assert.deepEqual([unpicked.body.outcome, unpicked.body.inCoverage, unpicked.body.waitingForGpu], ["unpicked", true, true]);
  assert.equal(unpicked.body.reading.pendingUnpicks, 1);
  assert.deepEqual((await locations.getLocation(place.id)).coverage.map((each) => each.id), [side.runId], "still kept while the GPU is busy");
  await busyAgain();
  reading = (await call("GET", place.id)).body;
  assert.deepEqual(reading.coverage, []);
  assert.equal(reading.pendingUnpicks, 0);
  assert.deepEqual((await locations.getLocation(place.id)).coverage, []);
  assert.equal(sha(await onDisk(entry.ref)), side.output.sha256, "a frozen still may bind the copy, so it is never deleted");

  /* Picked again with the GPU free, it is applied in the same call. */
  const again = await pick(place.id, { runId: side.runId, sha256: side.output.sha256, picked: true });
  assert.deepEqual([again.body.outcome, again.body.inCoverage, again.body.waitingForGpu], ["picked", true, false]);
});

test("keeping appends: any number of each kind beside a slot view kept before, which stays byte-identical until the artist takes it out", async () => {
  const { place, wide } = await vault("append");
  /* A slot view kept on 2026-11-17, through the slot writer of the time. */
  const legacy = await drawn(place, { kind: "side", toward: "the mirrored walls", from: "right" }, { r: 10, g: 200, b: 10 });
  const legacyRef = { filename: `medium-${legacy.runId}.png`, subfolder: `location-library/${place.id}/angles`, type: "output" };
  await fs.mkdir(path.join(process.env.COMFY_OUTPUT_DIR, legacyRef.subfolder), { recursive: true });
  await fs.writeFile(path.join(process.env.COMFY_OUTPUT_DIR, legacyRef.subfolder, legacyRef.filename), legacy.output.bytes);
  const draw = (await locations.getLocation(place.id)).angleDraws[0];
  const { createdAt, ...made } = draw;
  const slotProvenance = { schema: "location-angle-keep-v1", ...made, artifactSha256: legacy.output.sha256, byteLength: legacy.output.bytes.length, drawnAt: createdAt, keptAt: createdAt };
  const slot = await locations.keepLocationAngleView(place.id, { view: "medium", ref: legacyRef, provenance: slotProvenance, expected: { image: wide.ref, description: VAULT, worldLook: LOOK } });
  assert.equal(slot.outcome, "kept");
  const before = JSON.stringify({ views: slot.location.views, viewProvenance: slot.location.viewProvenance });

  const one = await drawn(place, { kind: "side", toward: "the dead terminal array", from: "left" }, { r: 1, g: 2, b: 200 });
  const two = await drawn(place, { kind: "side", toward: "the cracked console screen", from: "right" }, { r: 3, g: 200, b: 200 });
  for (const each of [one, two]) {
    const kept = await call("PUT", place.id, { runId: each.runId, sha256: each.output.sha256 });
    assert.equal(kept.status, 200, JSON.stringify(kept.body));
    assert.deepEqual([kept.body.outcome, kept.body.coverageId, kept.body.view], ["kept", each.runId, "medium"]);
  }
  assert.equal((await call("PUT", place.id, { runId: one.runId, sha256: one.output.sha256 })).body.outcome, "already-kept");
  assert.equal((await call("PUT", place.id, { runId: legacy.runId, sha256: legacy.output.sha256 })).body.outcome, "already-kept", "the slot view's drawing is kept already");
  const stored = await locations.getLocation(place.id);
  assert.equal(JSON.stringify({ views: stored.views, viewProvenance: stored.viewProvenance }), before, "the slot view and its provenance are byte-identical");
  assert.deepEqual(stored.coverage.map((each) => [each.id, each.kind]), [[one.runId, "side"], [two.runId, "side"]], "two of one kind, in the order kept");
  assert.ok(stored.angleDraws.filter((each) => [one.runId, two.runId].includes(each.runId)).every((each) => each.picked === true), "Keep is a pick");

  const reading = (await call("GET", place.id)).body;
  assert.deepEqual(reading.coverage.map((each) => [each.id, each.legacy, each.kind, each.toward]),
    [["medium", true, "side", "the mirrored walls"], [one.runId, false, "side", "the dead terminal array"], [two.runId, false, "side", "the cracked console screen"]],
    "the slot view first, marked legacy, then coverage");
  assert.equal(reading.coverage[0].runId, legacy.runId);
  assert.deepEqual(reading.coverage[0].ref, legacyRef);
  const sideSlot = reading.angles.find((each) => each.kind === "side");
  assert.equal(sideSlot.kept.provenance.runId, two.runId, "the kind's newest kept picture leads its slot");
  assert.ok(sideSlot.candidates.every((each) => each.kept), "every kept drawing reads as kept");

  const pickLegacy = await pick(place.id, { runId: legacy.runId, sha256: legacy.output.sha256, picked: true });
  assert.equal(pickLegacy.status, 409, "a slot view kept is never copied a second time");
  assert.equal(JSON.stringify({ views: (await locations.getLocation(place.id)).views, viewProvenance: (await locations.getLocation(place.id)).viewProvenance }), before);

  /* TAKEN OUT LIKE ANY OTHER (owner's film, 2026-11-18: a side view with a garbled sign, kept through the old Keep, could
     not be un-ticked). The press is recorded at once; the slot is cleared when the GPU is free, and only then. */
  const busy = (await call("POST", place.id, { kind: "closer", toward: "the cracked console screen" })).body.draw;
  assert.ok(activeJobs() > 0);
  const unpickLegacy = await pick(place.id, { runId: legacy.runId, sha256: legacy.output.sha256, picked: false });
  assert.equal(unpickLegacy.status, 200, JSON.stringify(unpickLegacy.body));
  assert.deepEqual([unpickLegacy.body.outcome, unpickLegacy.body.waitingForGpu], ["unpicked", true]);
  const waiting = unpickLegacy.body.reading.drawings.find((row) => row.runId === legacy.runId);
  assert.deepEqual([waiting.unpickWaiting, waiting.inCoverage, unpickLegacy.body.reading.pendingUnpicks], [true, true, 1]);
  assert.equal(JSON.stringify({ views: (await locations.getLocation(place.id)).views, viewProvenance: (await locations.getLocation(place.id)).viewProvenance }), before,
    "nothing leaves the slot while the GPU works");
  await settle(busy.runId, { r: 3, g: 3, b: 3 });
  const free = (await call("GET", place.id)).body;
  assert.equal(free.coverage.some((each) => each.legacy), false, "the slot view is out of the film");
  const cleared = await locations.getLocation(place.id);
  assert.deepEqual([cleared.views?.medium, cleared.viewProvenance?.medium], [undefined, undefined]);
  assert.equal(free.drawings.find((row) => row.runId === legacy.runId).inCoverage, false);
  const back = await pick(place.id, { runId: legacy.runId, sha256: legacy.output.sha256, picked: true });
  assert.deepEqual([back.status, back.body.inCoverage], [200, true], "ticked again, it joins the film's views as any drawing");
});

test("a pick is held to Keep's checks, each refused by name, and nothing is recorded", async () => {
  const { place } = await vault("refusals");
  const done = await drawn(place, { kind: "closer", toward: "the cracked console screen" }, { r: 60, g: 60, b: 0 });
  const queued = (await call("POST", place.id, { kind: "reverse", toward: "the sealed entrance" })).body.draw;
  const refused = [
    [{ runId: done.runId, sha256: done.output.sha256 }, 400, /exactly \{ runId, sha256, picked \}/],
    [{ runId: done.runId, sha256: done.output.sha256, picked: "yes" }, 400, /exactly/],
    [{ runId: done.runId, sha256: "0".repeat(64), picked: true }, 409, /not that drawing's output/],
    [{ runId: queued.runId, sha256: "0".repeat(64), picked: true }, 409, /has not finished/],
    [{ runId: randomUUID(), sha256: done.output.sha256, picked: true }, 404, /not one of this location's angles/],
  ];
  for (const [body, status, reason] of refused) {
    const answer = await pick(place.id, body);
    assert.equal(answer.status, status, JSON.stringify(body));
    assert.match(answer.body.error, reason);
  }
  assert.equal((await pick(randomUUID(), { runId: done.runId, sha256: done.output.sha256, picked: true })).status, 404);
  /* An edit drawn from an earlier picture of the place cannot be picked. */
  await picture(place, "wide-again.png", { r: 0, g: 0, b: 250 });
  const stale = await pick(place.id, { runId: done.runId, sha256: done.output.sha256, picked: true });
  assert.equal(stale.status, 409);
  assert.match(stale.body.error, /Drawn from an earlier picture of this place/);
  assert.ok((await locations.getLocation(place.id)).angleDraws.every((each) => each.picked === undefined), "no refused pick was recorded");
  await settle(queued.runId, { r: 9, g: 9, b: 9 });
});

test("a view becomes its own place in the same world, its picture the drawing's exact bytes, while the GPU is busy, and its parent is untouched", async () => {
  const { world, place } = await vault("promote");
  const closer = await drawn(place, { kind: "closer", toward: "the cracked console screen" }, { r: 250, g: 120, b: 0 });
  const free = await busyGpu(place);
  const parentBefore = JSON.stringify(await locations.getLocation(place.id));

  assert.equal((await promote(place.id, { runId: closer.runId, sha256: closer.output.sha256, name: "  " })).status, 400);
  assert.equal((await promote(place.id, { runId: closer.runId, sha256: "0".repeat(64), name: "Console" })).status, 409);
  const made = await promote(place.id, { runId: closer.runId, sha256: closer.output.sha256, name: "The Console" });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const created = made.body.location;
  assert.notEqual(created.id, place.id);
  assert.equal(created.name, "The Console");
  assert.equal(created.parentId, world.id, "a place of the same world");
  assert.equal(created.description, `cracked console screen, ${VAULT}`, "the thing it looks toward, then its parent's words");
  assert.equal(created.image.subfolder, `location-library/${created.id}`, "under its own folder");
  assert.equal(sha(await onDisk(created.image)), closer.output.sha256, "the drawing's exact bytes");
  assert.equal(created.imageRunId, null);
  assert.deepEqual([created.promotedFrom.schema, created.promotedFrom.locationId, created.promotedFrom.runId, created.promotedFrom.artifactSha256, created.promotedFrom.byteLength],
    ["location-view-promote-v1", place.id, closer.runId, closer.output.sha256, closer.output.bytes.length]);
  assert.deepEqual(made.body.from, { locationId: place.id, runId: closer.runId });
  assert.equal(JSON.stringify(await locations.getLocation(place.id)), parentBefore, "the parent is only read");
  assert.deepEqual(await locations.getLocation(created.id), created);

  /* A stand-alone location's view stands alone. */
  const alone = await locations.createLocation({ name: "Rooftop", description: "flat tar roof, water tower, low parapet" });
  await picture(alone, "roof.png", { r: 30, g: 30, b: 30 });
  const tower = await drawn(alone, { kind: "closer", toward: "the water tower" }, { r: 33, g: 33, b: 99 });
  const own = await promote(alone.id, { runId: tower.runId, sha256: tower.output.sha256, name: "Water Tower" });
  assert.equal(own.status, 201, JSON.stringify(own.body));
  assert.equal(own.body.location.parentId, undefined);
  assert.equal(own.body.location.description, "water tower, flat tar roof, water tower, low parapet");
  await free();
});

test("the reading carries what a studio needs: words, drawings newest first with their picks, and the drawing on the GPU now", async () => {
  const { place } = await vault("reading");
  const first = await drawn(place, { kind: "side", toward: "the dead terminal array", from: "left" }, { r: 7, g: 70, b: 7 });
  const running = (await call("POST", place.id, { kind: "closer", toward: "the cracked console screen" })).body.draw;
  const startedAt = new Date().toISOString();
  db.prepare("UPDATE cockpit_jobs SET status = 'running', started_at = ?, updated_at = ? WHERE id = ?").run(startedAt, startedAt, running.runId);
  const reading = (await call("GET", place.id)).body;
  assert.equal(reading.locationId, place.id);
  assert.equal(reading.name, "Circuit Vault");
  assert.deepEqual(reading.words, ["sealed concrete room", "mirrored walls", "floating binary glyphs", "dead terminal array", "cracked console screen", "static field hum"]);
  assert.deepEqual(reading.drawings.map((row) => row.runId), [running.runId, first.runId], "newest first");
  const [now, done] = reading.drawings;
  assert.deepEqual([now.status, now.runStatus, now.picked, now.inCoverage, now.pickRefusal], ["drawing", "running", false, false, "That drawing has not finished."]);
  assert.deepEqual([done.status, done.kind, done.toward, done.from, done.pickRefusal, done.stale], ["drawn", "side", "the dead terminal array", "left", null, null]);
  assert.equal(done.output.sha256, first.output.sha256);
  assert.equal(typeof done.seed, "number");
  assert.deepEqual(reading.progress, { runId: running.runId, status: "running", startedAt }, "its runId is the prompt_id of its sampler progress");
  assert.deepEqual([reading.pendingPicks, reading.pendingUnpicks, reading.waitingForGpu], [0, 0, false]);
  assert.equal(reading.lanes.edit.packageId, "flux2-klein-base-4b-card-edit");
  assert.deepEqual(reading.angles.map((slot) => slot.kind), ["side", "closer", "reverse"], "the References card's slots are still there");
  await settle(running.runId, { r: 8, g: 8, b: 8 });
  assert.equal((await call("GET", place.id)).body.progress, null);
});

test("under the store's lock the artist's latest press wins: a sweep never keeps an un-picked drawing or drops a re-picked one", async () => {
  const { place, wide } = await vault("race");
  const side = await drawn(place, { kind: "side", toward: "the dead terminal array", from: "left" }, { r: 44, g: 4, b: 4 });
  const at = new Date().toISOString();
  const draw = (await locations.getLocation(place.id)).angleDraws.find((entry) => entry.runId === side.runId);
  const { createdAt, ...made } = draw;
  const entry = { id: side.runId, kind: "side", toward: draw.toward, from: draw.from, ref: side.output.ref, artifactSha256: side.output.sha256, byteLength: side.output.bytes.length,
    keptAt: at, provenance: { schema: "location-angle-keep-v1", ...made, artifactSha256: side.output.sha256, byteLength: side.output.bytes.length, drawnAt: createdAt, keptAt: at } };
  const expected = { image: wide.ref, description: VAULT, worldLook: LOOK };
  /* A sweep read the pick, then the artist un-picked before it wrote: nothing is kept. */
  await locations.recordLocationAnglePick(place.id, { runId: side.runId, picked: true, sha256: side.output.sha256, at });
  await locations.recordLocationAnglePick(place.id, { runId: side.runId, picked: false, sha256: side.output.sha256, at });
  const late = await locations.applyLocationCoverage(place.id, { add: [entry], remove: [], expected });
  assert.equal(late.added[side.runId], "not-picked");
  assert.equal((await locations.getLocation(place.id)).coverage, undefined);
  /* Kept, then un-picked, then picked again before the sweep that read the un-pick wrote: it stays. */
  await locations.recordLocationAnglePick(place.id, { runId: side.runId, picked: true, sha256: side.output.sha256, at });
  assert.equal((await locations.applyLocationCoverage(place.id, { add: [entry], remove: [], expected })).added[side.runId], "added");
  await locations.recordLocationAnglePick(place.id, { runId: side.runId, picked: false, sha256: side.output.sha256, at });
  await locations.recordLocationAnglePick(place.id, { runId: side.runId, picked: true, sha256: side.output.sha256, at });
  const stale = await locations.applyLocationCoverage(place.id, { add: [], remove: [side.runId], expected });
  assert.deepEqual(stale.removed, []);
  assert.deepEqual((await locations.getLocation(place.id)).coverage.map((each) => each.id), [side.runId]);
  /* What it was drawn from must still be the location's: an edit of a picture since replaced is not kept. */
  await locations.recordLocationAnglePick(place.id, { runId: side.runId, picked: false, sha256: side.output.sha256, at });
  assert.deepEqual((await locations.applyLocationCoverage(place.id, { add: [], remove: [side.runId], expected })).removed, [side.runId]);
  await locations.recordLocationAnglePick(place.id, { runId: side.runId, picked: true, sha256: side.output.sha256, at });
  const moved = await picture(place, "wide-moved.png", { r: 3, g: 3, b: 3 });
  assert.notEqual(moved.sha256, wide.sha256);
  assert.equal((await locations.applyLocationCoverage(place.id, { add: [entry], remove: [], expected })).added[side.runId], "diverged");
});
