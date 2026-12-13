/**
 * EVERY RENDER AN ITEM HAS HAD (2026-09-29, the item studio). The location
 * studio's gallery rules, held for items against the real store, admission and
 * ledger (isolated database and data directory), with the worker's settlement
 * reproduced exactly: the output file on disk, its digest on the Run, and the
 * store's own adoption.
 *
 *   1. every succeeded render is listed newest first, and an earlier one drawn
 *      from the CURRENT words can be made the image again, after which the
 *      projection shows that render as complete rather than as a hold;
 *   2. a render from earlier words, one whose bytes changed on disk, another
 *      item's Run, and an item that is rendering are all refused;
 *   3. a failed re-render still shows as failed after an earlier render was
 *      chosen.
 *
 * Break-tested 2026-09-29: with `latest.status !== "succeeded" ||` removed from
 * the item `chosenEarlierRender`, the third test fails; with the byte check
 * removed from `chooseItemRenderById`, the second fails.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "item-renders-"));
process.env.COCKPIT_DB_PATH = path.join(tmp, "cockpit.db");
process.env.ZB_TEST_PROJECT_DATA_DIR = tmp;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = tmp;

const { compileWorkflowPackage } = await import("@/lib/comfy/workflow-package-server");
const { WORKFLOW_CATALOG_MANIFEST } = await import("@/lib/comfy/workflow-catalog-manifest");
const { cockpitDb } = await import("@/lib/server/sqlite");
const items = await import("@/lib/projects/item-store");
const contract = await import("@/lib/projects/item-workflow-package-contract");
const server = await import("@/lib/projects/item-workflow-package-server");
const renders = await import("@/lib/projects/item-renders-server");

const zImageEntry = WORKFLOW_CATALOG_MANIFEST.find((entry) => entry.id === "z-image-turbo");
const compileFixture = (request) => compileWorkflowPackage(request, { manifest: [{ ...zImageEntry, operationalStatus: "sovereign" }] });
const db = cockpitDb();

after(async () => {
  delete process.env.COCKPIT_DB_PATH;
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.ZB_TEST_INGREDIENTS_DATA_DIR;
  await fs.rm(tmp, { recursive: true, force: true });
});

const newItem = (suffix) => items.createItem({ type: "prop", name: `Chest ${suffix}`, description: `A golden chest ${suffix}.` });
const admit = (item, seed) => server.admitItemWorkflowPackage(
  { itemId: item.id, intent: contract.parseItemWorkflowPackageRequest(JSON.stringify({ seed })) },
  { compile: compileFixture, ensureWorker: () => undefined },
);

/** Admit a real Run, then settle it as the worker does: file, digest on the Run, adoption. */
async function render(item, seed, bytes) {
  const admitted = await admit(item, seed);
  const ref = { filename: `reference_${seed}_.png`, subfolder: `item-library/${item.id}/reference`, type: "output" };
  const file = path.join(process.env.COMFY_OUTPUT_DIR, ref.subfolder, ref.filename);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, bytes);
  const output = { ref, sha256: createHash("sha256").update(bytes).digest("hex"), byteLength: bytes.length, role: "generated-image" };
  const finishedAt = new Date(Date.now() + seed).toISOString();
  db.prepare("UPDATE cockpit_jobs SET status = 'succeeded', result_json = ?, finished_at = ?, updated_at = ? WHERE id = ?")
    .run(JSON.stringify({ workflowPackageOutput: output }), finishedAt, finishedAt, admitted.runId);
  const payload = contract.assertItemWorkflowPackagePayload(JSON.parse(db.prepare("SELECT payload_json FROM cockpit_jobs WHERE id = ?").get(admitted.runId).payload_json));
  const adopted = await items.adoptItemRender(item.id, admitted.runId, payload.resource.sourceSha256, ref);
  assert.equal(adopted.outcome, "adopted");
  return { runId: admitted.runId, ref, file };
}

test("every item render is listed newest first, and an earlier one from the current words can be made the image again", async () => {
  const item = await newItem("gallery");
  const first = await render(item, 1, Buffer.from("first chest"));
  const second = await render(item, 2, Buffer.from("second chest"));
  const listed = await renders.listItemRenders(item.id);
  assert.deepEqual(listed.entries.map((entry) => [entry.runId, entry.current, entry.sameWords, entry.seed]), [
    [second.runId, true, true, 2],
    [first.runId, false, true, 1],
  ]);
  const chosen = await renders.chooseItemRenderById(item.id, first.runId);
  assert.equal(chosen.imageRunId, first.runId);
  assert.deepEqual(chosen.image, first.ref);
  const projection = await server.projectItemWorkflowPackage(item.id);
  assert.equal(projection.phase, "completed", "a deliberate choice is not a hold");
  assert.equal(projection.runId, first.runId);
  assert.equal(projection.error, null);
});

test("an earlier item render from other words, with changed bytes, from another item, or while rendering is refused", async () => {
  const item = await newItem("refusals");
  const first = await render(item, 3, Buffer.from("third chest"));
  const second = await render(item, 4, Buffer.from("fourth chest"));
  const other = await newItem("other");
  const elsewhere = await render(other, 5, Buffer.from("another chest"));

  await assert.rejects(renders.chooseItemRenderById(item.id, elsewhere.runId), (error) => error.status === 404);

  await fs.writeFile(first.file, "changed after its Run");
  await assert.rejects(renders.chooseItemRenderById(item.id, first.runId), (error) => error.status === 409 && /changed on disk/.test(error.message));
  await fs.writeFile(first.file, "third chest");

  await items.updateItem(item.id, { description: "A chest with different words now." });
  assert.ok((await renders.listItemRenders(item.id)).entries.every((entry) => entry.sameWords === false));
  await assert.rejects(renders.chooseItemRenderById(item.id, first.runId), (error) => error.status === 409 && /drawn from earlier words/.test(error.message));
  assert.equal((await items.getItem(item.id)).imageRunId, second.runId, "the image did not move");

  const busy = await newItem("busy");
  const done = await render(busy, 6, Buffer.from("sixth chest"));
  await render(busy, 7, Buffer.from("seventh chest"));
  await admit(busy, 8);
  await assert.rejects(renders.chooseItemRenderById(busy.id, done.runId), (error) => error.status === 409 && /render is running/.test(error.message));
});

test("a failed item re-render after an earlier render was chosen still shows as failed", async () => {
  const item = await newItem("failure");
  const first = await render(item, 9, Buffer.from("ninth chest"));
  await render(item, 10, Buffer.from("tenth chest"));
  await renders.chooseItemRenderById(item.id, first.runId);
  const admitted = await admit(item, 11);
  const failedAt = new Date(Date.now() + 60_000).toISOString();
  db.prepare("UPDATE cockpit_jobs SET status = 'failed', last_error = ?, finished_at = ?, updated_at = ? WHERE id = ?")
    .run("the sampler ran out of memory", failedAt, failedAt, admitted.runId);
  await items.failItemRender(item.id, admitted.runId, "the sampler ran out of memory");
  const projection = await server.projectItemWorkflowPackage(item.id);
  assert.equal(projection.phase, "failed", "the failure is on screen, not read as a choice");
  assert.equal(projection.runId, admitted.runId);
  assert.equal(projection.item.imageRunId, first.runId, "and the chosen image is untouched");
});
