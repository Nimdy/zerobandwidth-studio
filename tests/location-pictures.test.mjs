/** NEW MAIN PICTURES FOR A PLACE (owner, 2026-12-05: "we should have some control on those generations"). */
import { test } from "node:test";
import assert from "node:assert/strict";

const { drawLocationPictures, readLocationPictures, useLocationPicture, LOCATION_PICTURE_PACKAGE } = await import("@/lib/projects/location-pictures-server");

const SHA = "c".repeat(64);
const harness = (fields = {}) => {
  const location = { id: "loc", name: "Fjord in spring", description: "A narrow coastal inlet.", image: { filename: "old.png", subfolder: "location-library/loc", type: "output" }, promptId: null, pictureDraws: [], ...fields };
  const admitted = [], runs = new Map(), saved = [];
  const offers = (offered) => () => [{ mode: "image", engines: [{ label: "klein", offeredHere: offered, packages: [{ packageId: LOCATION_PICTURE_PACKAGE, revisionId: "card@r" }] }, { label: "words", offeredHere: true, packages: [{ packageId: "words-pkg", revisionId: "words@r" }] }] }];
  let seed = 10;
  const deps = {
    getLocation: async () => location,
    recordDraw: async (_id, draw) => { location.pictureDraws = [...location.pictureDraws, draw]; return location; },
    use: async (_id, input) => { if (location.promptId) return null; Object.assign(location, { image: input.image, pictureDrawRunId: input.runId }); return location; },
    fence: async (_id, _label, action) => action(),
    offers: offers(true), wordsPackageId: () => "words-pkg",
    admitLab: async (request, tags) => { admitted.push({ request, tags }); const runId = `run-${admitted.length}`; runs.set(runId, { status: "queued" }); return { runId, seed: request.seeds[0] }; },
    labRun: (runId) => runs.get(runId) ?? null,
    identify: async (ref) => ({ sha256: SHA, byteLength: 9, ref }),
    readExact: async () => ({ bytes: new Uint8Array(9) }),
    saveOutput: async (subfolder, filename) => { saved.push(`${subfolder}/${filename}`); return { filename, subfolder, type: "output" }; },
    seed: () => (seed += 1), now: () => new Date("2026-12-05T02:00:00.000Z"),
  };
  return { location, admitted, runs, saved, deps, offers };
};

test("pictures are drawn from exactly the artist's words on the card revision, and the place keeps its picture", async () => {
  const h = harness();
  const reading = await drawLocationPictures("loc", { prompt: "  A narrow fjord between steep cliffs.  ", count: 2 }, h.deps);
  assert.deepEqual(h.admitted.map(({ request }) => [request.packageId, request.expectedRevision, request.prompt, request.inputs.length, request.slotValues]),
    [[LOCATION_PICTURE_PACKAGE, "card@r", "A narrow fjord between steep cliffs.", 0, { width: 1344, height: 768 }], [LOCATION_PICTURE_PACKAGE, "card@r", "A narrow fjord between steep cliffs.", 0, { width: 1344, height: 768 }]]);
  assert.notEqual(h.admitted[0].request.seeds[0], h.admitted[1].request.seeds[0], "never the same seed twice");
  assert.deepEqual(h.admitted[0].tags, ["Canvas", "main picture", "Fjord in spring"]);
  assert.equal(h.location.image.filename, "old.png");
  assert.deepEqual([reading.words, reading.lane.offered, reading.pictures.map((picture) => [picture.runId, picture.status])], ["A narrow coastal inlet.", true, [["run-2", "drawing"], ["run-1", "drawing"]]]);
  const words = harness(); words.deps.offers = words.offers(false);
  await drawLocationPictures("loc", { prompt: "a fjord", count: 1 }, words.deps);
  assert.equal(words.admitted[0].request.packageId, "words-pkg", "where the card revision is not offered, the machine's own place package");
  for (const body of [{ prompt: "" }, { prompt: "a", count: 9 }, { prompt: "a", seed: 3 }, null])
    await assert.rejects(drawLocationPictures("loc", body, harness().deps), (error) => error.status === 400);
});

test("only a finished picture drawn for this place, shown as it is, becomes its picture, copied byte for byte", async () => {
  const h = harness();
  await drawLocationPictures("loc", { prompt: "a fjord", count: 1 }, h.deps);
  await assert.rejects(useLocationPicture("loc", { runId: "run-1", sha256: SHA }, h.deps), (error) => error.status === 409, "not finished");
  h.runs.set("run-1", { status: "succeeded", output: { ref: { filename: "run-1.png", subfolder: "lab", type: "output" }, sha256: SHA, byteLength: 9 } });
  await assert.rejects(useLocationPicture("loc", { runId: "run-1", sha256: "d".repeat(64) }, h.deps), (error) => error.status === 409, "not the picture shown");
  await assert.rejects(useLocationPicture("loc", { runId: "other", sha256: SHA }, h.deps), (error) => error.status === 404, "not drawn for this place");
  const reading = await useLocationPicture("loc", { runId: "run-1", sha256: SHA }, h.deps);
  assert.deepEqual([h.location.image.filename, h.saved], ["picture-run-1.png", ["location-library/loc/picture-run-1.png"]]);
  assert.equal(reading.pictures[0].current, true);
  h.runs.set("run-1", { ...h.runs.get("run-1"), trashedAt: "x" });
  assert.equal((await readLocationPictures("loc", h.deps)).pictures.length, 1, "the picture in use stays offered even from the Trash");
  /* Owner, 2026-12-05: every picture they kept was drawn from their own longer words; the box starts from those, the place keeps its own. */
  assert.equal((await readLocationPictures("loc", h.deps)).words, "a fjord", "the words start from what drew the main picture");
  assert.equal(h.location.description, "A narrow coastal inlet.", "the place's own words are never changed");
});
