/**
 * A LIBRARY LOCATION'S ANGLES, THROUGH THEIR ROUTE (2026-11-17): drawn by the Lab's own admission, kept only by a press.
 *
 * Driven through `app/api/locations/[id]/angles` against the real location store, the real Lab admission saga, the
 * real catalog, receipts and input store, in the isolated database and data directories tests/setup.mjs gives every
 * file, on the DGX Spark profile. The route's own `admitLabRuns` is served through mock.module: the real admission
 * with no worker kicked (tests/lab-delete-tags.test.mjs does the same). A Run's settlement is reproduced as the worker
 * writes it: the output file on disk and its digest on the Run. Nothing reaches ComfyUI or a GPU.
 *
 *   1. an angle the vocabulary refuses, an unknown field, a missing wall and an edit of a place with no picture are
 *      refused with the reason, and nothing is admitted;
 *   2. side and closer EDIT the location's own picture: the Run binds the picture's bytes by their digest and the
 *      vocabulary's words exactly, on the klein base edit package;
 *   3. reverse is DRAWN by the place lane from the place's words and its world's look (never the world's description)
 *      with the clause appended;
 *   4. a drawing is a candidate, never a view, until the artist keeps it; Keep copies the exact bytes its Run recorded
 *      and records what it was made from, appended to the location's coverage (2026-11-18); a picture other than the
 *      one shown is refused;
 *   5. an edit drawn from an earlier picture, and a reverse drawn from earlier words, cannot be kept;
 *   6. a view stored before angles existed reads as before;
 *   7. a setting the caller states (2026-11-19) binds the vocabulary's exterior words and is recorded on the drawing,
 *      and a request without one is bound and recorded exactly as before.
 *
 * Break-tested 2026-11-17 on the Spark, one mutation at a time: the edit's bound input replaced by another digest fails
 * tests 2, 4 and 5; a drawing written straight into its view by `recordLocationAngleDraw` fails tests 2, 4 and 5; the
 * keep's picture-shown check removed fails test 4 (the wrong picture is kept); the staleness check removed from
 * `keepLocationAngle` fails test 5.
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
const locations = await import("@/lib/projects/location-store");
const jobs = await import("@/lib/projects/gpu-job-store");
const { readGenerationReceipt } = await import("@/lib/receipts/read");
const { readLabRunForWorker } = await import("@/lib/lab/lab-store");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { compileLocationEstablishingPrompt, compilePlaceEstablishingPrompt } = await import("@/lib/projects/location-establishing-recipe");
const { composeLocationAngleInstruction } = await import("@/lib/projects/location-angles");
const db = cockpitDb();

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const ctx = (id) => ({ params: Promise.resolve({ id }) });
async function call(method, id, body) {
  const response = await route[method](new Request(`http://sandbox/api/locations/${id}/angles`, {
    method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }), ctx(id));
  return { status: response.status, body: await response.json() };
}
const activeRuns = () => db.prepare("SELECT COUNT(*) AS n FROM cockpit_jobs").get().n;
const bound = (runId, slotId) => jobs.getJob(runId).payload.bindings.find((binding) => binding.slotId === slotId)?.value;

const WORLD_DESCRIPTION = "A black vault the size of a city, rows of rusted blast doors along every wall.";
const LOOK = "Concrete and dark steel under cold fluorescent light, heavy and secretive.";
const VAULT = "sealed concrete room, mirrored walls, floating binary glyphs, dead terminal array, cracked console screen, static field hum";

async function png(rgb, width = 1344, height = 768) {
  return sharp({ create: { width, height, channels: 3, background: rgb } }).png().toBuffer();
}

/** The place's picture, on disk under its own folder, as its record holds it. */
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
  const world = await locations.createLocation({ name: `Matrix Underworld ${suffix}`, description: WORLD_DESCRIPTION });
  await locations.updateLocation(world.id, { worldLook: LOOK });
  const place = await locations.createLocation({ name: "Circuit Vault", description: VAULT, parentId: world.id });
  return { world: await locations.getLocation(world.id), place };
}

const slotOf = (reading, kind) => reading.angles.find((slot) => slot.kind === kind);

test("an angle the vocabulary refuses, an unknown field, a missing wall and an edit of a place with no picture are refused before anything is admitted", async () => {
  const { place } = await vault("refusals");
  const before = activeRuns();
  const refused = [
    [{ kind: "low", toward: "the console", from: null }, 400, /measured and does not work/],
    [{ kind: "closer", toward: "what stands above the opening frame", from: null }, 400, /relation, not a thing/],
    [{ kind: "side", toward: "the tripod", from: "left" }, 400, /camera equipment/],
    [{ kind: "side", toward: "the dead terminal array" }, 400, /left or the right wall/],
    [{ kind: "closer", toward: "the console", from: null, camera: "low" }, 400, /no field for camera/],
    [{ kind: "closer", toward: "the console", seed: -1 }, 400, /seed must be an integer/],
    [{ kind: "closer", toward: "the cracked console screen" }, 409, /has no picture to edit yet/],
  ];
  for (const [body, status, reason] of refused) {
    const answer = await call("POST", place.id, body);
    assert.equal(answer.status, status, JSON.stringify(body));
    assert.match(answer.body.error, reason);
  }
  assert.equal((await call("POST", randomUUID(), { kind: "reverse", toward: "the sealed entrance" })).status, 404);
  assert.equal(activeRuns(), before, "nothing was admitted");
  const stored = await locations.getLocation(place.id);
  assert.equal(stored.angleDraws, undefined);
});

test("a place with no picture is read with how its picture is drawn: its Canvas studio's own request, and whether one is on its way", async () => {
  const { place } = await vault("picture");
  const need = async () => (await call("GET", place.id)).body.picture;
  assert.deepEqual(await need(), { drawing: false, request: { prompt: compilePlaceEstablishingPrompt(VAULT, LOOK), width: 1344, height: 768 }, refusal: null, error: null },
    "the place's words then its world's look, as Canvas › Locations sends them, at the place lane's Spark size");
  await locations.updateLocation(place.id, { promptId: "run-picture", lastRenderRunId: "run-picture" });
  assert.equal((await need()).drawing, true, "an admitted establishing Run is on its way");
  await locations.updateLocation(place.id, { promptId: null, renderError: "The Run failed on the GPU." });
  assert.deepEqual([(await need()).drawing, (await need()).error], [false, "The Run failed on the GPU."]);
  await picture(place, "wide.png", { r: 10, g: 10, b: 10 });
  assert.equal(await need(), null, "a place with its picture needs none");
});

test("side and closer edit the location's own picture, bound by its digest, with the vocabulary's words exactly", async () => {
  const { place } = await vault("edits");
  const wide = await picture(place, "wide.png", { r: 180, g: 20, b: 30 });
  const side = await call("POST", place.id, { kind: "side", toward: "dead terminal array", from: "left" });
  assert.equal(side.status, 202, JSON.stringify(side.body));
  const closer = await call("POST", place.id, { kind: "closer", toward: "the cracked console screen", seed: 22 });
  assert.equal(closer.status, 202, JSON.stringify(closer.body));
  for (const [answer, intent, view] of [
    [side, { kind: "side", toward: "dead terminal array", from: "left" }, "medium"],
    [closer, { kind: "closer", toward: "the cracked console screen", from: null }, "detail"],
  ]) {
    const { runId } = answer.body.draw;
    const job = jobs.getJob(runId);
    assert.equal(job.resourceType, "lab-run", "one Lab Run through the Lab's own admission");
    assert.equal(job.status, "queued");
    assert.equal(job.payload.package.artifactId, "flux2-klein-base-4b-card-edit");
    assert.equal(bound(runId, "prompt"), composeLocationAngleInstruction(intent), "the vocabulary's words, and nothing added");
    assert.deepEqual([bound(runId, "width"), bound(runId, "height")], [1344, 768], "a 1 MP place keeps its own size");
    const inputs = readGenerationReceipt(runId).artifacts.inputs;
    assert.equal(inputs.length, 1);
    assert.equal(inputs[0].identity.sha256, wide.sha256, "the Run binds the location's own picture by its digest");
    assert.deepEqual(readLabRunForWorker(runId).tags, ["Canvas", "location angle", "Circuit Vault", intent.kind === "side" ? "Side" : "Closer"]);
    assert.equal(answer.body.draw.view, view);
    assert.equal(answer.body.draw.status, "drawing");
  }
  assert.equal(bound(closer.body.draw.runId, "seed"), 22, "a seed asked for is the seed bound");
  const stored = await locations.getLocation(place.id);
  assert.deepEqual(stored.angleDraws.map((draw) => [draw.kind, draw.picture.sha256, draw.method]), [["side", wide.sha256, "edit"], ["closer", wide.sha256, "edit"]]);
  assert.equal(stored.views, undefined, "a drawing is never a view on its own");
  assert.equal(stored.image.filename, "wide.png", "the location's picture is untouched");
  const again = await call("POST", place.id, { kind: "side", toward: "Dead terminal array", from: "left" });
  assert.equal(again.status, 409, "the same angle is not drawn twice");
  assert.match(again.body.error, /Side is already being drawn/);
  const other = await call("POST", place.id, { kind: "side", toward: "the mirrored walls", from: "right" });
  assert.equal(other.status, 202, "a place planned with two side angles draws both (owner's film, 2026-12-04)");
  for (const answer of [side, closer, other]) await settle(answer.body.draw.runId, { r: 10, g: 10, b: 10 });
});

test("reverse is drawn by the place lane from the place's words and its world's look, with the clause appended", async () => {
  const { place } = await vault("reverse");
  const answer = await call("POST", place.id, { kind: "reverse", toward: "the sealed entrance" });
  assert.equal(answer.status, 202, JSON.stringify(answer.body));
  const { runId } = answer.body.draw;
  const prompt = bound(runId, "prompt");
  assert.equal(prompt, `${compilePlaceEstablishingPrompt(VAULT, LOOK)}. Seen from the far side of the room, facing the sealed entrance.`);
  assert.ok(prompt.startsWith(`${VAULT}, ${LOOK}, wide cinematic establishing shot`), "its words, then its world's look, then the Recipe's clauses");
  assert.ok(!prompt.includes("blast doors"), "never the world's description, which is a room of its own (§8cl)");
  assert.equal(jobs.getJob(runId).payload.package.artifactId, "flux2-klein-base-4b-card", "another part is drawn on the card revision on the Spark");
  assert.equal(readGenerationReceipt(runId).artifacts.inputs.length, 0, "drawn from words: no picture is edited");
  assert.deepEqual([bound(runId, "width"), bound(runId, "height")], [1344, 768], "the size the place lane draws a place at on the Spark");
  assert.equal((await locations.getLocation(place.id)).angleDraws[0].picture, null);
  await settle(runId, { r: 20, g: 20, b: 60 });
});

/*
 * OUT IN THE OPEN (2026-11-19): the Four Seasons Film run drew a wall into a meadow's side view. The setting is the
 * caller's statement; the Run binds the vocabulary's exterior words, the drawing records what was asked, and a request
 * without one is recorded and bound exactly as before. Break-tested on the Spark: the request's setting dropped before
 * the words, the drawing not recording it, and the setting check removed each fail this test.
 */
test("a stated exterior binds the open-ground words and is recorded on the drawing; without one, nothing changes; an unknown setting is refused", async () => {
  const MEADOW = "wide open field, line of mature cherry trees in full bloom, weathered wooden bench, wildflower path";
  const meadow = await locations.createLocation({ name: `Blossom Meadow ${randomUUID()}`, description: MEADOW });
  await picture(meadow, "wide.png", { r: 220, g: 170, b: 200 });
  /* Every Run this test admits is settled, pass or fail, so a failure here cannot hold the later tests' fence. */
  const admitted = [];
  const post = async (body) => {
    const answer = await call("POST", meadow.id, body);
    for (const draw of answer.body.draws ?? []) admitted.push(draw.runId);
    return answer;
  };
  try {
    const before = activeRuns();
    const refused = await post({ kind: "side", toward: "cherry trees", from: "right", setting: "outside" });
    assert.equal(refused.status, 400);
    assert.match(refused.body.error, /"interior" \(a room\) or "exterior"/);
    assert.equal(activeRuns(), before, "nothing was admitted");

    const side = await post({ kind: "side", toward: "cherry trees", from: "right", setting: "exterior" });
    assert.equal(side.status, 202, JSON.stringify(side.body));
    assert.equal(bound(side.body.draw.runId, "prompt"),
      "Show the same place from a different position: seen from well to the right, looking diagonally across the ground toward the cherry trees, which now sits in the left third of the frame.");
    const reverse = await post({ kind: "reverse", toward: "the wooden bench", setting: "exterior" });
    assert.equal(reverse.status, 202, JSON.stringify(reverse.body));
    assert.equal(bound(reverse.body.draw.runId, "prompt"), `${compileLocationEstablishingPrompt(MEADOW)}. Seen from the far side, facing the wooden bench.`);
    const closer = await post({ kind: "closer", toward: "weathered wooden bench" });
    assert.equal(closer.status, 202, JSON.stringify(closer.body));
    assert.equal(bound(closer.body.draw.runId, "prompt"), composeLocationAngleInstruction({ kind: "closer", toward: "weathered wooden bench", from: null }));

    const stored = await locations.getLocation(meadow.id);
    assert.deepEqual(stored.angleDraws.map((draw) => [draw.kind, draw.setting]), [["side", "exterior"], ["reverse", "exterior"], ["closer", undefined]]);
    assert.equal(Object.hasOwn(stored.angleDraws[2], "setting"), false, "a drawing asked without a setting records none, as every drawing before did");
    assert.deepEqual([side.body.draw.setting, reverse.body.draw.setting, Object.hasOwn(closer.body.draw, "setting")], ["exterior", "exterior", false]);
    const reading = (await call("GET", meadow.id)).body;
    assert.deepEqual(reading.drawings.map((drawing) => [drawing.kind, drawing.setting ?? null]), [["closer", null], ["reverse", "exterior"], ["side", "exterior"]],
      "the reading says where each drawing was asked to stand, so a redraw keeps it");
  } finally {
    for (const runId of admitted) await settle(runId, { r: 30, g: 30, b: 30 });
  }
});

test("a drawing is a candidate until the artist keeps it, and Keep copies the exact bytes its Run recorded", async () => {
  const { place } = await vault("keep");
  const wide = await picture(place, "wide.png", { r: 90, g: 90, b: 90 });
  const drawn = await call("POST", place.id, { kind: "side", toward: "the dead terminal array", from: "right" });
  const { runId } = drawn.body.draw;

  let reading = (await call("GET", place.id)).body;
  let side = slotOf(reading, "side");
  assert.equal(side.drawing, true);
  assert.equal(side.candidates[0].keepRefusal, "Still drawing.");
  assert.equal(side.kept, null);
  assert.equal(reading.lanes.edit.offered, true);
  assert.equal(reading.lanes.edit.packageId, "flux2-klein-base-4b-card-edit");
  assert.equal(reading.lanes.draw.packageId, "flux2-klein-base-4b-card");

  const early = await call("PUT", place.id, { runId, sha256: "0".repeat(64) });
  assert.equal(early.status, 409, "Keep waits for the library's work to settle, the same fence as every library edit");

  const output = await settle(runId, { r: 200, g: 180, b: 40 });
  reading = (await call("GET", place.id)).body;
  side = slotOf(reading, "side");
  assert.equal(side.candidates[0].status, "drawn");
  assert.equal(side.candidates[0].keepRefusal, null);
  assert.equal(side.candidates[0].output.sha256, output.sha256);
  assert.equal((await locations.getLocation(place.id)).views, undefined, "a finished drawing is still not a view");

  const wrong = await call("PUT", place.id, { runId, sha256: sha(Buffer.from("another picture")) });
  assert.equal(wrong.status, 409);
  assert.match(wrong.body.error, /not that drawing's output/);
  assert.equal((await call("PUT", place.id, { runId })).status, 400, "the picture shown is part of the press");

  const kept = await call("PUT", place.id, { runId, sha256: output.sha256 });
  assert.equal(kept.status, 200, JSON.stringify(kept.body));
  assert.equal(kept.body.view, "medium");
  /* Since 2026-11-18 a keep is appended to the location's coverage; no slot view is written. */
  assert.equal(kept.body.location.views, undefined);
  assert.equal(kept.body.coverageId, runId);
  const [entry] = kept.body.location.coverage;
  assert.equal(entry.id, runId);
  const ref = entry.ref;
  assert.equal(ref.subfolder, `location-library/${place.id}/angles`, "copied under the location's own folder");
  assert.equal(sha(await fs.readFile(path.join(process.env.COMFY_OUTPUT_DIR, ref.subfolder, ref.filename))), output.sha256, "the exact bytes");
  assert.equal(entry.artifactSha256, output.sha256);
  const provenance = entry.provenance;
  assert.equal(provenance.schema, "location-angle-keep-v1");
  assert.equal(provenance.runId, runId);
  assert.equal(provenance.artifactSha256, output.sha256);
  assert.equal(provenance.picture.sha256, wide.sha256, "and the picture it was an edit of");
  assert.equal(provenance.prompt, composeLocationAngleInstruction({ kind: "side", toward: "the dead terminal array", from: "right" }));
  assert.equal(kept.body.location.image.filename, "wide.png", "the location's own picture is untouched");

  reading = (await call("GET", place.id)).body;
  side = slotOf(reading, "side");
  assert.equal(side.kept.provenance.runId, runId);
  assert.equal(side.kept.stale, null);
  assert.equal(side.candidates[0].kept, true);
  assert.equal((await call("PUT", place.id, { runId, sha256: output.sha256 })).body.outcome, "already-kept");
});

test("an edit drawn from an earlier picture, and a reverse drawn from earlier words, cannot be kept", async () => {
  const { place } = await vault("stale");
  await picture(place, "wide.png", { r: 40, g: 120, b: 40 });
  const closer = (await call("POST", place.id, { kind: "closer", toward: "the cracked console screen" })).body.draw;
  const reverse = (await call("POST", place.id, { kind: "reverse", toward: "the sealed entrance" })).body.draw;
  const closerOutput = await settle(closer.runId, { r: 1, g: 2, b: 3 });
  const reverseOutput = await settle(reverse.runId, { r: 3, g: 2, b: 1 });

  await picture(place, "wide-again.png", { r: 40, g: 40, b: 160 });
  await locations.updateLocation(place.id, { description: `${VAULT}, a single red lamp` });
  const reading = (await call("GET", place.id)).body;
  assert.match(slotOf(reading, "closer").candidates[0].keepRefusal, /Drawn from an earlier picture of this place/);
  assert.match(slotOf(reading, "reverse").candidates[0].keepRefusal, /Drawn from earlier words/);
  const refusedEdit = await call("PUT", place.id, { runId: closer.runId, sha256: closerOutput.sha256 });
  assert.equal(refusedEdit.status, 409);
  assert.match(refusedEdit.body.error, /earlier picture/);
  const refusedDrawing = await call("PUT", place.id, { runId: reverse.runId, sha256: reverseOutput.sha256 });
  assert.equal(refusedDrawing.status, 409);
  assert.match(refusedDrawing.body.error, /earlier words/);
  assert.equal((await locations.getLocation(place.id)).views, undefined);
});

test("a view stored before angles existed reads as before, with no record of an angle", async () => {
  const { place } = await vault("legacy");
  const legacy = { filename: "alternate_00001_.png", subfolder: `location-library/${place.id}`, type: "output" };
  await locations.updateLocation(place.id, { views: { alternate: legacy } });
  const reading = (await call("GET", place.id)).body;
  const reverse = slotOf(reading, "reverse");
  assert.deepEqual(reverse.kept, { ref: legacy, provenance: null, stale: null });
  assert.deepEqual(reverse.candidates, []);
  assert.equal(slotOf(reading, "side").kept, null);
  assert.equal(reading.wide, null);
  assert.equal((await call("GET", randomUUID())).status, 404);
});
