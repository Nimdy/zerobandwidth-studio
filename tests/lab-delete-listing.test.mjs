/**
 * A TAKE IN THE TRASH IS IN NO LISTING, AND A DELETED ONE IS NOWHERE.
 *
 * Real takes (the real admission and worker), trashed through the real route,
 * then read through every surface that lists takes:
 *
 *   - the take browser's pages, `since`, `count=1` totals and the facets
 *     (every group, the universe and the day rail's days);
 *   - the legacy listing the Visualize chooser and the tools read
 *     (`limit=60&takes=1`), the pickers' sources (`GET /api/lab/sources`), a
 *     take's children and the tile's child count and `has:children`;
 *   - a picker's lock `-is:trashed`, which `is:trashed` typed in q cannot
 *     loosen (the scope rule);
 *   - the /runs index;
 *
 * while `is:trashed` lists exactly the Trash, and `ids=` returns the row
 * whatever its state, saying so. A purged take is in neither shelf. A live
 * search that only the Trash answers offers "in the Trash" instead of calling
 * its words absent.
 *
 * Break-tested 2026-09-28, eight mutations, each alone, each red: the trash
 * axis dropped from whereFor (pages, counts, facets and the legacy listing,
 * which is searchLabTakes too); the live filter dropped from listLabRuns (the
 * pickers' sources), from listLabRunChildren, from the tile's child count,
 * from has:children and from the /runs index; q's trash term winning over the
 * lock's; and a purged take counted in the Trash.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { register } from "node:module";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

process.env.COMFY_URL = "http://127.0.0.1:9";
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
const evidenceRoot = mkdtempSync(path.join(os.tmpdir(), "lab-delete-listing-"));
after(() => rmSync(evidenceRoot, { recursive: true, force: true }));
mkdirSync(path.join(evidenceRoot, "docs"), { recursive: true });
process.env.LAB_EVIDENCE_ROOT = evidenceRoot;

const fixtures = await import("./lab-delete-fixtures.mjs");
const { cockpitDb } = await import("@/lib/server/sqlite");
const store = await import("@/lib/lab/lab-store");
const del = await import("@/lib/lab/lab-delete-server");
const { readRecentReceiptedRuns } = await import("@/lib/receipts/recent-runs");
const { withLibraryDestructiveMaintenance } = await import("@/lib/projects/destructive-admission");
const runsRoute = await import("@/app/api/lab/runs/route");
const facetsRoute = await import("@/app/api/lab/runs/facets/route");
const sourcesRoute = await import("@/app/api/lab/sources/route");
const trashRoute = await import("@/app/api/lab/runs/trash/route");
const runRoute = await import("@/app/api/lab/runs/[id]/route");

const db = cockpitDb();
const get = async (route, query) => {
  const response = await route.GET({ nextUrl: new URL(`http://localhost/api/lab/runs?${query}`), headers: new Headers() });
  return response.json();
};
const ids = (body) => body.runs.map((run) => run.runId);
const trash = async (runIds, op = "trash") => {
  const response = await trashRoute.POST(new Request("http://localhost/api/lab/runs/trash", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids: runIds, op }) }));
  assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
};
async function take(seed, tags = []) {
  const runId = await fixtures.admitTake({ seed, prompt: `the seam glows ${seed}` });
  await fixtures.settleNext(runId, { colour: { r: seed % 255, g: 3, b: 4 } });
  if (tags.length) store.updateLabRunCuration(runId, { tags });
  return runId;
}

test("a trashed take leaves every listing, count, facet, picker and index; is:trashed and ids= still find it; a purged one is gone from both", async () => {
  const kept = await take(1, ["keeper"]);
  const trashed = await take(2, ["test"]);
  const purged = await take(3, ["test"]);
  /* trashed is a child of kept (a variant), so the parent's child count and has:children move with it. */
  db.prepare("UPDATE lab_runs SET parent_run_id = ?, relation = 'variant-of' WHERE run_id = ?").run(kept, trashed);
  await trash([trashed, purged]);
  const shown = await (await import("@/app/api/lab/runs/delete-manifest/route")).GET({ nextUrl: new URL(`http://localhost/x?ids=${purged}`) });
  await del.purgeLabRuns({ ids: [purged], manifestSha256: (await shown.json()).manifestSha256, confirmEvidence: [] }, {
    fence: (resourceId, label, action) => withLibraryDestructiveMaintenance(resourceId, label, action, { inspectQueueSafety: async () => ({ safe: true }) }),
  });

  /* The take browser's pages, totals and since. */
  const page = await get(runsRoute, "fields=tile&count=1&q=seam");
  assert.deepEqual(ids(page), [kept], "the page");
  assert.equal(page.total, 1, "the count");
  assert.deepEqual(ids(await get(runsRoute, "fields=tile&q=seam&since=0")), [kept], "since");
  assert.deepEqual(ids(await get(runsRoute, "fields=tile&q=has:children")), [], "has:children counts no trashed child");
  assert.equal(page.runs[0].children, 0, "nor does the tile's child count");
  /* The facets: every group, the universe, the days. */
  const facets = await get(facetsRoute, "q=seam");
  assert.equal(facets.total, 1);
  assert.equal(facets.universe, 1, "the universe");
  assert.deepEqual(facets.days.map((day) => day.count), [1], "the day rail");
  assert.deepEqual(facets.facets.tags.map((entry) => entry.value), ["keeper"], "the tags facet has no trashed tag");
  assert.equal(facets.facets.mode.find((entry) => entry.value === "image").count, 1);
  assert.equal(facets.facets.relation.variant, 0);
  /* The legacy listing the Visualize chooser and the tools read, the pickers' sources, and a take's children. */
  assert.deepEqual(ids(await get(runsRoute, "limit=60&takes=1")), [kept], "the legacy listing");
  assert.deepEqual(store.listLabRuns({ limit: 80 }).map((run) => run.runId), [kept], "listLabRuns");
  const sources = await (await sourcesRoute.GET()).json();
  assert.deepEqual(sources.labRuns.map((run) => run.runId), [kept], "the pickers' sources");
  assert.deepEqual(store.listLabRunChildren(kept).map((run) => run.runId), [], "a take's children");
  const detail = await (await runRoute.GET({}, { params: Promise.resolve({ id: kept }) })).json();
  assert.deepEqual(detail.children, []);
  /* A picker's lock holds: is:trashed typed in q cannot open the Trash (the lock's shelf wins, as its scope does). */
  assert.deepEqual(ids(await get(runsRoute, `fields=tile&lock=${encodeURIComponent("-is:trashed")}&q=is:trashed`)), [kept], "the lock wins");
  const locked = await get(facetsRoute, `lock=${encodeURIComponent("-is:trashed")}&q=is:trashed`);
  assert.equal(locked.total, 1);
  assert.equal(locked.query.trash, "live");
  /* The /runs index. */
  const index = readRecentReceiptedRuns(50).map((run) => run.id);
  assert.ok(index.includes(kept));
  assert.ok(!index.includes(trashed) && !index.includes(purged), "the /runs index");

  /* The Trash: exactly the trashed take (never the purged one), in pages, counts and facets. */
  const inTrash = await get(runsRoute, "fields=tile&count=1&q=is:trashed");
  assert.deepEqual(ids(inTrash), [trashed]);
  assert.equal(inTrash.total, 1);
  assert.ok(inTrash.runs[0].trashedAt);
  const trashFacets = await get(facetsRoute, "q=is:trashed");
  assert.equal(trashFacets.total, 1);
  assert.equal(trashFacets.universe, 1, "the Trash's own universe");
  assert.equal(trashFacets.query.trash, "trashed");
  assert.deepEqual(del.listTrashedLabRunIds(), [trashed]);
  /* ids= reads a row whatever its state, and says it. */
  const rows = await get(runsRoute, `fields=tile&ids=${[kept, trashed, purged].join(",")}`);
  const byId = Object.fromEntries(rows.runs.map((run) => [run.runId, run]));
  assert.equal(byId[kept].trashedAt, null);
  assert.ok(byId[trashed].trashedAt);
  assert.ok(byId[purged].purgedAt);
  assert.equal(byId[purged].output, null, "a purged row carries no output");

  /* A live search only the Trash answers says so, and does not call its words absent. */
  const onlyTrash = await get(facetsRoute, "q=tag:test");
  assert.equal(onlyTrash.total, 0);
  assert.deepEqual(onlyTrash.zero.absent, [], "the Trash holds tag:test, so no take is said to lack it");
  assert.deepEqual(onlyTrash.zero.hints.map((hint) => [hint.kind, hint.q, hint.count]), [["trash", "tag:test is:trashed", 1]]);

  /* Restore puts it back everywhere. */
  await trash([trashed], "restore");
  assert.deepEqual(ids(await get(runsRoute, "fields=tile&q=seam")).sort(), [kept, trashed].sort());
  assert.equal((await get(runsRoute, "fields=tile&q=seam")).runs.find((run) => run.runId === kept).children, 1);
});
