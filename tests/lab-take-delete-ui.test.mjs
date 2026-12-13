/**
 * THE TAKE BROWSER'S DELETE, DRIVEN THROUGH ITS REAL COMPONENTS (the routes,
 * the window and the scroller stood in for, as tests/lab-take-browser.test.mjs
 * does). What is held, each with the break-test that turns it red:
 *
 *   1. The tray's Delete… reads the manifest, says what would move and what
 *      emptying would free, and moves nothing until its button is pressed; then
 *      exactly the selection goes to the Trash, leaves the grid, and Undo
 *      restores it.              Break: post the trash from the tray button.
 *   2. The Delete key asks: it opens the dialog and posts nothing.
 *                                Break: bind the key to the trash itself.
 *   3. In the Trash, the tray offers Restore and Delete permanently… (no
 *      Delete, Ladder, Star or Tag); a cited take holds the confirm until "I
 *      have read what cites them" is ticked; the purge carries the dialog's
 *      digest and exactly the cited takes.
 *                                Break: drop the evidence tick from the button's
 *                                disabled rule.
 *   4. A take the manifest refuses is named and left out, and the dialog's
 *      digest is of the others alone (read again on their own).
 *                                Break: skip the second read.
 *   5. The fence's refusal (anything rendering) is said in the page's words,
 *      and the takes stay.       Break: drop the busy branch.
 *   5b. A fence refusal naming no job (ComfyUI's queue unreadable) is said in
 *      the fence's own words, never as "nothing renders" (seen on the sandbox
 *      capture, 2026-09-28).     Break: one message for both.
 *   6. Empty the Trash reads every take in the Trash (trash=1).
 *   8. A purge that could not remove a file keeps the dialog open on it, with
 *      its path and the server's reason, the toolbar says a file stayed, and
 *      Try again reads the take again and sweeps what is left.
 *                                Break: close the dialog whatever the report says.
 *   9. The Trash reads what earlier deletes left (leftovers=1) and offers
 *      Finish deleting….         Break: no leftovers read.
 *  10. A take deleted permanently, opened by its link: one banner (a day,
 *      never the ISO clock), no second 410 line, its receipt, what its purge
 *      left with Delete what remains…, and no star, tag, note or action that
 *      the server would refuse. Break: the inspector as it was.
 *
 * Each break above was applied alone on 2026-09-28 and turned its test red.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { clickRendered, renderedNodes, renderedText } from "./component-runtime.mjs";

const { makeRows, server, restoreStubs, mountBrowser } = await import("./lab-take-fixtures.mjs");
afterEach(() => restoreStubs());

const text = (node) => renderedText(node).replace(/\s+/g, " ").trim();
const tiles = (tree) => renderedNodes(tree, (node) => node.props?.["data-take-tile"] !== undefined && node.props.role === "gridcell");
const byData = (tree, name) => renderedNodes(tree, (node) => node.props?.[name] !== undefined);
const buttonNamed = (tree, name) => renderedNodes(tree, (node) => node.type === "button" && text(node) === name)[0];
/* The Modal stays an opaque leaf: it carries its children, which is all these tests read. */
const DIALOG_MODULES = [];
const digest = (ids) => ids.map((id) => id.slice(0, 8)).join("").padEnd(64, "0").slice(0, 64);

/**
 * The fixture routes, plus the three delete routes as the server answers them. `leftovers` are takes deleted
 * before with a file still on disk (the manifest lists only that file); `keptOnPurge` are the files a purge
 * reports it could not remove (they then become leftovers, until a second purge takes them).
 */
function deleteServer(rows, { cited = [], active = [], busy = false, leftovers = [], keptOnPurge = [] } = {}) {
  const api = server(rows);
  const deletes = [];
  const leftoverReads = [];
  const left = new Set(leftovers);
  const leftoverOf = (id) => ({
    runId: id, state: "purged", trashedAt: "2026-09-28T10:00:00.000Z", purgedAt: "2026-09-28T11:00:00.000Z", mode: "i2v", packageId: "ltx25-lab-i2v-two-stage", status: "succeeded", createdAt: "2026-09-27T12:00:00.000Z",
    refusal: null,
    remove: { rows: [], files: [{ kind: "taps", path: `output/cockpit-taps/${id}`, bytes: 2_097_152, files: 3 }] },
    keep: [{ store: "lab_runs", what: "the take's row, as a tombstone (its star, tags and note are cleared)", why: "it says the files were deleted on purpose" }],
    evidence: [],
  });
  const takeOf = (row) => ({
    runId: row.runId, state: row.trashedAt ? "trashed" : "live", trashedAt: row.trashedAt ?? null, purgedAt: null, mode: row.mode, packageId: row.packageId, status: row.status, createdAt: row.createdAt,
    refusal: active.includes(row.runId) ? { code: "active", message: `${row.runId.slice(0, 8)} is running. Stop it first.` } : null,
    remove: { rows: [{ store: "lab_run_flight_events", what: "flight record", count: 200, bytes: 9_000 }], files: [{ kind: "output", path: `output/lab/${row.runId}_00001_.png`, bytes: 1_048_576, files: 1 }] },
    keep: [{ store: "cockpit_jobs + generation_receipt_events", what: "the Run's ledger row and its Generation Receipt (14 events)", why: "append-only evidence: the database itself refuses to delete it" }],
    evidence: cited.includes(row.runId) ? [{ source: "docs/MEASURED_REFERENCE.md", line: 12, text: `§8zz ${row.runId.slice(0, 8)} held the lamp`, match: "prefix" }] : [],
  });
  const manifest = (ids, action) => {
    const takes = ids.map((id) => {
      if (left.has(id)) return leftoverOf(id);
      const row = rows.find((entry) => entry.runId === id);
      return row ? takeOf(row) : null;
    }).filter(Boolean);
    return { action, takes, totals: { takes: takes.length, refused: takes.filter((take) => take.refusal).length, rows: 0, files: 0, bytes: 0, keptBytes: 0, cited: takes.filter((take) => take.evidence.length && !take.refusal).map((take) => take.runId) }, manifestSha256: digest(takes.map((take) => take.runId)), generatedAt: "2026-09-28T12:00:00.000Z" };
  };
  const handle = (url, init = {}) => {
    const method = init.method ?? "GET";
    const parsed = new URL(url, "http://cockpit.test");
    if (parsed.pathname === "/api/lab/runs/delete-manifest" && parsed.searchParams.get("leftovers") === "1") {
      /* What the Trash reads on its own to offer "Finish deleting…": kept apart from the dialog's reads. */
      leftoverReads.push(url);
      return Response.json(manifest([...left], "purge"));
    }
    if (parsed.pathname === "/api/lab/runs/delete-manifest") {
      deletes.push({ method, url, body: null });
      const ids = parsed.searchParams.get("trash") === "1" ? rows.filter((row) => row.trashedAt).map((row) => row.runId) : parsed.searchParams.get("ids").split(",");
      return Response.json(manifest(ids, parsed.searchParams.get("for") ?? "purge"));
    }
    if (parsed.pathname === "/api/lab/runs/trash" || parsed.pathname === "/api/lab/runs/purge") {
      const body = JSON.parse(init.body);
      deletes.push({ method, url: parsed.pathname, body });
      if (parsed.pathname === "/api/lab/runs/trash") {
        for (const id of body.ids) { const row = rows.find((entry) => entry.runId === id); row.trashedAt = body.op === "trash" ? "2026-09-28T12:00:00.000Z" : null; }
        return Response.json({ op: body.op, changed: body.ids, unchanged: [], at: "2026-09-28T12:00:00.000Z" });
      }
      if (busy === "queue") return Response.json({ error: "ComfyUI queue state could not be verified.", code: "DESTRUCTIVE_MAINTENANCE_BUSY", activeShotIds: [], activeJobs: [] }, { status: 409 });
      if (busy) return Response.json({ error: "Active generation work must settle before this destructive change: workflow-package running.", code: "DESTRUCTIVE_MAINTENANCE_BUSY", activeShotIds: [], activeJobs: [{ id: "j", kind: "workflow-package", status: "running" }] }, { status: 409 });
      for (const id of body.ids) { const at = rows.findIndex((row) => row.runId === id); if (at >= 0) rows.splice(at, 1); }
      /* What the purge could not remove: said in its report, and left behind for a second purge. */
      const kept = keptOnPurge.filter((file) => body.ids.includes(file.runId) && !left.has(file.runId));
      for (const id of body.ids) left.delete(id);
      for (const file of kept) left.add(file.runId);
      return Response.json({ purged: body.ids, at: "2026-09-28T12:00:00.000Z", rows: [], files: [
        ...body.ids.map((id) => ({ runId: id, kind: "output", path: `output/lab/${id}_00001_.png`, outcome: "removed", bytes: 1_048_576 })),
        ...kept.map((file) => ({ outcome: "kept", bytes: 0, ...file })),
      ], bytesRemoved: 0, manifestSha256: body.manifestSha256 });
    }
    /* A take deleted permanently answers its detail read as the route does: 410, "deleted". */
    const one = /^\/api\/lab\/runs\/([0-9a-f-]{36})$/.exec(parsed.pathname);
    const gone = one && method === "GET" ? rows.find((row) => row.runId === one[1] && row.purgedAt) : null;
    if (gone) return Response.json({ error: `This take was deleted permanently (${gone.purgedAt}); its receipt stays at /runs/${gone.runId}.`, code: "deleted", run: { runId: gone.runId, purgedAt: gone.purgedAt, trashedAt: gone.trashedAt } }, { status: 410 });
    return api.handle(url, init);
  };
  return { api, deletes, leftoverReads, handle, rows };
}

test("1. the tray's Delete… reads, says, and moves nothing until confirmed; then exactly the selection goes, leaves the grid, and Undo restores it", async () => {
  const rows = makeRows(40, { running: false });
  const chosen = [rows[2].runId, rows[5].runId];
  const fake = deleteServer(rows);
  const client = await mountBrowser({ handle: fake.handle, sessionSelection: chosen, modules: DIALOG_MODULES });
  try {
    let tree = client.draw();
    await clickRendered(byData(tree, "data-take-tray-delete")[0]);
    tree = await client.settle(3);
    const dialog = byData(tree, "data-take-delete-dialog")[0];
    assert.ok(dialog, "the dialog is open");
    assert.equal(dialog.props["data-take-delete-dialog"], "trash");
    assert.match(text(dialog), /2 takes leave every listing and picker\. Nothing is removed/);
    assert.match(text(dialog), /Emptying the Trash would then free 2\.0 MB \( ?2 files ?, 400 records ?\)/);
    assert.deepEqual(fake.deletes.map((entry) => entry.method), ["GET"], "only the manifest was read");
    assert.ok(fake.deletes[0].url.includes(`ids=${encodeURIComponent(chosen.join(","))}`) || fake.deletes[0].url.includes(`ids=${chosen.join("%2C")}`));
    await clickRendered(byData(tree, "data-take-delete-confirm")[0]);
    tree = await client.settle(4);
    const posted = fake.deletes.filter((entry) => entry.method === "POST");
    assert.deepEqual(posted.map((entry) => entry.body), [{ ids: chosen, op: "trash" }]);
    assert.equal(byData(tree, "data-take-delete-dialog").length, 0, "the dialog closed");
    assert.ok(!tiles(tree).some((tile) => chosen.includes(tile.props["data-take-tile"])), "they left the grid");
    assert.equal(byData(tree, "data-take-tray").length, 0, "and the selection");
    assert.match(text(byData(tree, "data-take-deleted")[0]), /2 moved to the Trash · Undo/);
    await clickRendered(buttonNamed(tree, "Undo"));
    tree = await client.settle(4);
    assert.deepEqual(fake.deletes.filter((entry) => entry.method === "POST").at(-1).body, { ids: chosen, op: "restore" });
    assert.ok(chosen.every((id) => tiles(tree).some((tile) => tile.props["data-take-tile"] === id)), "Undo put them back");
  } finally {
    client.runtime.dispose();
  }
});

test("2. the Delete key asks, and posts nothing", async () => {
  const rows = makeRows(20, { running: false });
  const fake = deleteServer(rows);
  const client = await mountBrowser({ handle: fake.handle, sessionSelection: [rows[1].runId], modules: DIALOG_MODULES });
  try {
    client.env.key("Delete");
    const tree = await client.settle(3);
    assert.ok(byData(tree, "data-take-delete-dialog")[0], "the dialog opened");
    assert.deepEqual(fake.deletes.map((entry) => entry.method), ["GET"], "nothing was posted");
  } finally {
    client.runtime.dispose();
  }
});

test("3. in the Trash: Restore and Delete permanently…; a cited take holds the confirm until the tick; the purge carries the digest and the cited takes", async () => {
  const rows = makeRows(20, { running: false });
  for (const row of rows.slice(0, 3)) row.trashedAt = "2026-09-28T10:00:00.000Z";
  const trashed = rows.slice(0, 3).map((row) => row.runId);
  const fake = deleteServer(rows, { cited: [trashed[1]] });
  const client = await mountBrowser({ handle: fake.handle, props: { query: "is:trashed" }, sessionSelection: trashed, modules: DIALOG_MODULES });
  try {
    let tree = client.draw();
    assert.ok(byData(tree, "data-take-trash-banner")[0], "the Trash says what it is");
    assert.deepEqual(tiles(tree).map((tile) => tile.props["data-take-tile"]).sort(), [...trashed].sort(), "the grid is the Trash");
    const tray = byData(tree, "data-take-tray")[0];
    assert.ok(byData(tray, "data-take-tray-restore")[0] && byData(tray, "data-take-tray-purge")[0]);
    assert.equal(byData(tray, "data-take-tray-delete").length, 0);
    assert.ok(!/Ladder|Star|Tag…/.test(text(tray)), "no ladder, star or tag on trashed takes");
    await clickRendered(byData(tray, "data-take-tray-purge")[0]);
    tree = await client.settle(3);
    const dialog = byData(tree, "data-take-delete-dialog")[0];
    assert.equal(dialog.props["data-take-delete-dialog"], "purge");
    assert.match(text(byData(dialog, "data-take-delete-evidence")[0]), /1 take is cited as evidence.*MEASURED_REFERENCE\.md ?: ?12.*held the lamp/);
    assert.equal(byData(dialog, "data-take-delete-confirm")[0].props.disabled, true, "held until the evidence is read");
    const tick = renderedNodes(dialog, (node) => node.type === "input" && node.props.type === "checkbox")[0];
    tick.props.onChange({ target: { checked: true } });
    tree = await client.settle(1);
    const confirm = byData(tree, "data-take-delete-confirm")[0];
    assert.match(text(confirm), /Delete 3 takes permanently/);
    await clickRendered(confirm);
    tree = await client.settle(4);
    const purge = fake.deletes.find((entry) => entry.url === "/api/lab/runs/purge");
    assert.deepEqual(purge.body, { ids: trashed, manifestSha256: digest(trashed), confirmEvidence: [trashed[1]] });
    assert.equal(tiles(tree).length, 0, "the Trash is empty");
  } finally {
    client.runtime.dispose();
  }
});

test("4. a refused take is named and left out, and the digest is of the others alone", async () => {
  const rows = makeRows(20, { running: false });
  const chosen = [rows[1].runId, rows[2].runId, rows[3].runId];
  const fake = deleteServer(rows, { active: [rows[2].runId] });
  const client = await mountBrowser({ handle: fake.handle, sessionSelection: chosen, modules: DIALOG_MODULES });
  try {
    let tree = client.draw();
    await clickRendered(byData(tree, "data-take-tray-delete")[0]);
    tree = await client.settle(3);
    const dialog = byData(tree, "data-take-delete-dialog")[0];
    assert.match(text(byData(dialog, "data-take-delete-refused")[0]), /1 take cannot be moved now.*is running\. Stop it first/);
    const reads = fake.deletes.filter((entry) => entry.method === "GET").map((entry) => new URL(entry.url, "http://x").searchParams.get("ids"));
    assert.deepEqual(reads, [chosen.join(","), [rows[1].runId, rows[3].runId].join(",")], "the others read again on their own");
    await clickRendered(byData(tree, "data-take-delete-confirm")[0]);
    await client.settle(3);
    assert.deepEqual(fake.deletes.find((entry) => entry.method === "POST").body.ids, [rows[1].runId, rows[3].runId]);
  } finally {
    client.runtime.dispose();
  }
});

test("5–6. Empty the Trash reads every trashed take; the fence's refusal is said and the takes stay", async () => {
  const rows = makeRows(20, { running: false });
  for (const row of rows.slice(0, 2)) row.trashedAt = "2026-09-28T10:00:00.000Z";
  const fake = deleteServer(rows, { busy: true });
  const client = await mountBrowser({ handle: fake.handle, props: { query: "is:trashed" }, modules: DIALOG_MODULES });
  try {
    let tree = client.draw();
    await clickRendered(byData(tree, "data-take-empty-trash")[0]);
    tree = await client.settle(3);
    assert.ok(fake.deletes.some((entry) => entry.url.includes("trash=1")), "the Trash was read whole");
    assert.match(text(byData(tree, "data-take-delete-confirm")[0]), /Empty the Trash \(2 takes\)/);
    await clickRendered(byData(tree, "data-take-delete-confirm")[0]);
    tree = await client.settle(3);
    assert.match(text(byData(tree, "data-take-delete-error")[0]), /Deleting permanently waits until nothing renders \(workflow-package running\).*The takes stay in the Trash/);
    assert.equal(tiles(tree).length, 2, "and they did");
  } finally {
    client.runtime.dispose();
  }
});

test("3b. the Trash's Restore puts the selection back at once, with no dialog", async () => {
  const rows = makeRows(20, { running: false });
  for (const row of rows.slice(0, 2)) row.trashedAt = "2026-09-28T10:00:00.000Z";
  const back = rows.slice(0, 2).map((row) => row.runId);
  const fake = deleteServer(rows);
  const client = await mountBrowser({ handle: fake.handle, props: { query: "is:trashed" }, sessionSelection: back, modules: DIALOG_MODULES });
  try {
    let tree = client.draw();
    await clickRendered(byData(byData(tree, "data-take-tray")[0], "data-take-tray-restore")[0]);
    tree = await client.settle(4);
    assert.deepEqual(fake.deletes.map((entry) => [entry.method, entry.body]), [["POST", { ids: back, op: "restore" }]], "one restore, no manifest read, no dialog");
    assert.equal(byData(tree, "data-take-delete-dialog").length, 0);
    assert.equal(tiles(tree).length, 0, "they left the Trash");
    assert.match(text(byData(tree, "data-take-deleted")[0]), /2 restored/);
  } finally {
    client.runtime.dispose();
  }
});

test("7. the inspector: a live take's Delete… asks; a trashed take says so, and its Restore puts it back and closes it", async () => {
  const rows = makeRows(20, { running: false });
  rows[4].trashedAt = "2026-09-28T10:00:00.000Z";
  const fake = deleteServer(rows);
  const live = await mountBrowser({ handle: fake.handle, props: { openTake: rows[1].runId }, modules: DIALOG_MODULES });
  try {
    let tree = await live.settle(3);
    await clickRendered(byData(tree, "data-take-inspector-delete")[0]);
    tree = await live.settle(3);
    assert.equal(byData(tree, "data-take-delete-dialog")[0].props["data-take-delete-dialog"], "trash");
    assert.deepEqual(fake.deletes.map((entry) => entry.method), ["GET"], "it asked; nothing moved");
  } finally {
    live.runtime.dispose();
    restoreStubs();
  }
  const trashed = await mountBrowser({ handle: fake.handle, props: { query: "is:trashed", openTake: rows[4].runId }, modules: DIALOG_MODULES });
  try {
    let tree = await trashed.settle(3);
    assert.match(text(byData(tree, "data-take-trashed")[0]), /In the Trash since 2026-09-28/);
    assert.ok(byData(tree, "data-take-inspector-purge")[0], "and offers Delete permanently…");
    await clickRendered(byData(tree, "data-take-inspector-restore")[0]);
    tree = await trashed.settle(4);
    assert.deepEqual(fake.deletes.at(-1).body, { ids: [rows[4].runId], op: "restore" });
    assert.equal(byData(tree, "data-take-inspector").length, 0, "the inspector closed");
    assert.deepEqual(trashed.events.take.at(-1), [null, true], "and the address lost the take");
  } finally {
    trashed.runtime.dispose();
  }
});

test("5b. a fence refusal that names no job is said in the fence's own words, not as a render", async () => {
  const rows = makeRows(10, { running: false });
  rows[0].trashedAt = "2026-09-28T10:00:00.000Z";
  const fake = deleteServer(rows, { busy: "queue" });
  const client = await mountBrowser({ handle: fake.handle, props: { query: "is:trashed" }, modules: DIALOG_MODULES });
  try {
    let tree = client.draw();
    await clickRendered(byData(tree, "data-take-empty-trash")[0]);
    tree = await client.settle(3);
    await clickRendered(byData(tree, "data-take-delete-confirm")[0]);
    tree = await client.settle(3);
    const said = text(byData(tree, "data-take-delete-error")[0]);
    assert.match(said, /refused by the maintenance check, in its words: “ComfyUI queue state could not be verified\.”/);
    assert.doesNotMatch(said, /nothing renders/);
  } finally {
    client.runtime.dispose();
  }
});

test("8. a purge that could not remove a file keeps the dialog on it (path and reason), the toolbar says so, and Try again sweeps what is left", async () => {
  const rows = makeRows(20, { running: false });
  for (const row of rows.slice(0, 2)) row.trashedAt = "2026-09-28T10:00:00.000Z";
  const trashed = rows.slice(0, 2).map((row) => row.runId);
  const stuck = { runId: trashed[0], kind: "taps", path: `output/cockpit-taps/${trashed[0]}`, reason: "it could not be removed: EACCES: permission denied, unlink '…/stage1/t.safetensors'" };
  const fake = deleteServer(rows, { keptOnPurge: [stuck] });
  const client = await mountBrowser({ handle: fake.handle, props: { query: "is:trashed" }, sessionSelection: trashed, modules: DIALOG_MODULES });
  try {
    let tree = client.draw();
    await clickRendered(byData(byData(tree, "data-take-tray")[0], "data-take-tray-purge")[0]);
    tree = await client.settle(3);
    await clickRendered(byData(tree, "data-take-delete-confirm")[0]);
    tree = await client.settle(4);
    const dialog = byData(tree, "data-take-delete-dialog")[0];
    assert.ok(dialog, "the dialog stays open on what stayed");
    const kept = text(byData(dialog, "data-take-delete-kept")[0]);
    assert.match(kept, /2 takes deleted permanently\. 1 file could not be removed and is still on disk:/);
    assert.ok(kept.includes(stuck.path) && kept.includes("EACCES: permission denied"), kept);
    assert.match(text(byData(tree, "data-take-deleted")[0]), /2 deleted permanently; 1 file stayed on disk/);
    await clickRendered(byData(tree, "data-take-delete-retry")[0]);
    tree = await client.settle(3);
    const again = byData(tree, "data-take-delete-dialog")[0];
    assert.equal(again.props["data-take-delete-dialog"], "purge");
    assert.match(text(again), /Finish deleting.*What is left of 1 take deleted before: 2\.0 MB in 3 files/);
    assert.equal(new URL(fake.deletes.at(-1).url, "http://x").searchParams.get("ids"), trashed[0], "it read that take again");
    await clickRendered(byData(tree, "data-take-delete-confirm")[0]);
    tree = await client.settle(4);
    assert.deepEqual(fake.deletes.filter((entry) => entry.url === "/api/lab/runs/purge").map((entry) => entry.body.ids), [trashed, [trashed[0]]]);
    assert.equal(byData(tree, "data-take-delete-dialog").length, 0, "nothing stayed the second time: it closed");
  } finally {
    client.runtime.dispose();
  }
});

test("9. the Trash offers to finish deleting what earlier deletes left on disk", async () => {
  const rows = makeRows(10, { running: false });
  const earlier = "0badf00d-0000-4000-8000-000000000009";
  const fake = deleteServer(rows, { leftovers: [earlier] });
  const client = await mountBrowser({ handle: fake.handle, props: { query: "is:trashed" }, modules: DIALOG_MODULES });
  try {
    let tree = await client.settle(3);
    assert.ok(fake.leftoverReads.length > 0, "the Trash asked what earlier deletes left");
    const line = byData(tree, "data-take-trash-leftovers")[0];
    assert.match(text(line), /1 take deleted before left 3 files on disk \(2\.0 MB\)\./);
    await clickRendered(byData(line, "data-take-finish-deleting")[0]);
    tree = await client.settle(3);
    const dialog = byData(tree, "data-take-delete-dialog")[0];
    assert.equal(dialog.props["data-take-delete-dialog"], "purge");
    assert.match(text(byData(dialog, "data-take-delete-confirm")[0]), /Delete what is left of 1 take/);
    await clickRendered(byData(dialog, "data-take-delete-confirm")[0]);
    tree = await client.settle(4);
    assert.deepEqual(fake.deletes.find((entry) => entry.url === "/api/lab/runs/purge").body.ids, [earlier]);
    assert.equal(byData(tree, "data-take-trash-leftovers").length, 0, "read again after the delete: nothing is left");
  } finally {
    client.runtime.dispose();
  }
});

test("10. a take deleted permanently opens in the inspector once: one banner, its receipt, what its purge left, and no control that would be refused", async () => {
  const rows = makeRows(10, { running: false });
  const gone = { ...rows[3], runId: "0deadbee-0000-4000-8000-000000000010", trashedAt: "2026-09-28T10:00:00.000Z", purgedAt: "2026-09-28T16:36:52.176Z", output: null };
  rows.push(gone);
  const fake = deleteServer(rows, { leftovers: [gone.runId] });
  const client = await mountBrowser({ handle: fake.handle, props: { openTake: gone.runId }, modules: DIALOG_MODULES });
  try {
    await client.settle(3);
    /* The inspector reads the take after its dwell. */
    await new Promise((resolve) => setTimeout(resolve, 360));
    const tree = await client.settle(4);
    const inspector = byData(tree, "data-take-inspector")[0];
    assert.ok(inspector, "the inspector is open on it");
    const banners = byData(inspector, "data-take-purged");
    assert.equal(banners.length, 1);
    assert.match(text(banners[0]), /Deleted permanently 2026-09-28: its files and history are gone; its receipt stays\./);
    assert.doesNotMatch(text(inspector), /T16:36|\(2026-09-28T/, "a day, never the ISO clock");
    assert.doesNotMatch(text(inspector), /This take was deleted permanently \(/, "the detail read's 410 is not said a second time");
    assert.match(text(byData(inspector, "data-take-leftover")[0]), /3 files of it could not be removed and are still on disk/);
    for (const refused of ["☆ star", "Reproduce", "New seed", "Compare…", "Ladder from this", "Children (0)"]) {
      assert.equal(renderedNodes(inspector, (node) => node.type === "button" && text(node) === refused).length, 0, `no ${refused}`);
    }
    assert.equal(renderedNodes(inspector, (node) => node.props?.["aria-label"] === "Add a tag" || node.props?.["aria-label"] === "Note").length, 0, "no tag or note to change");
    assert.ok(renderedNodes(inspector, (node) => node.props?.href === `/runs/${gone.runId}`).length > 0, "its receipt");
    assert.equal(byData(inspector, "data-take-not-in-search").length, 0, "no 'Show it': a deleted take is in no search to show it in");
    await clickRendered(byData(inspector, "data-take-inspector-finish")[0]);
    const after = await client.settle(3);
    assert.equal(byData(after, "data-take-delete-dialog")[0].props["data-take-delete-dialog"], "purge", "Delete what remains… asks, through the dialog");
  } finally {
    client.runtime.dispose();
  }
});
