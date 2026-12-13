/**
 * THE LAB'S DELETE: EVERY GUARD, EACH HELD BY A REGRESSION THAT GOES RED
 * WITHOUT IT. Real takes (tests/lab-delete-fixtures.mjs: the real admission
 * and the real worker), the real routes, the real destructive-maintenance
 * fence with its ComfyUI queue probe supplied, an isolated database and file
 * trees. The completeness sweep is tests/lab-delete-completeness.test.mjs.
 *
 *   1. A take still running, or settled output still being written, is
 *      refused by Trash and by Delete, in the artist's words (where the Stop
 *      is), with the stop route beside them (`stopPath`) for a script.
 *   2. A chain's file beside the take, sharing its `<runId>_` name, survives.
 *   3. A frame saved from the take that another take uses as its input
 *      survives, with its origin row; an unused one goes.
 *   4. A poster a byte-identical reproduction shares survives the purge of
 *      one of the two.
 *   5. After a purge the flight backfill copies nothing back.
 *   6. A purge with a stale manifest digest is a 409 carrying the fresh one,
 *      and changes nothing.
 *   7. A take the repository cites is refused without `confirmEvidence`, and
 *      with a wrong set; with exactly it, it goes.
 *   8. The manifest GET writes nothing: no database file where there was
 *      none, and the same bytes in the database and the file trees after.
 *   9. The purge is inside the global maintenance fence: with any job active
 *      it is DESTRUCTIVE_MAINTENANCE_BUSY and nothing changes.
 *  10. A ladder's cell row is kept, so a resumed ladder finds the purged
 *      cell's Run and does not admit it again; a running ladder refuses.
 *  11. A taps folder with no session marker, or a link, is kept.
 *  12. Delete needs the Trash first; Restore puts a take back exactly;
 *      a window of a chain is refused alone; a deleted take answers 410.
 *  13. An output whose bytes are not the receipt's is kept, and said.
 *  14. A poster decode that finishes after the take is deleted is not cached:
 *      the purge waits for this process's decodes and sweeps again (a), and
 *      a decode it cannot see re-reads the take before it writes (b).
 *
 * Break-tested 2026-09-28, 23 mutations, each applied alone, its test seen
 * red, the file restored byte for byte: the active and the settling refusals
 * (1); deleting every `<runId>_*` file beside the output (2); no input
 * reference count (3); no poster reference count (4); no trace-row DELETE
 * (5); no digest compare (6); no evidence check (7); the manifest touching
 * the row it reads (8; and reading through the writable cockpitDb(), in
 * tests/lab-delete-read-only.test.mjs); the purge without the fence (9);
 * deleting the ladder cell row, and no running-ladder refusal (10); no marker
 * check, and `stat` following the link instead of `lstat` (11); no
 * not-trashed refusal, no window refusal, no 410 on GET, and a purged
 * listing that still carries its output (12); no output identity check
 * (13); no second poster sweep, and no wait for the decodes (14a); no
 * re-read before the poster cache write (14b). Review of 2026-09-28: the
 * stop route put back into the artist's words (1, red).
 * The review's other guards are in tests/lab-delete-consumers.test.mjs.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, promises as fs, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { register } from "node:module";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

process.env.COMFY_URL = "http://127.0.0.1:9";
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
const evidenceRoot = mkdtempSync(path.join(os.tmpdir(), "lab-delete-evidence-"));
after(() => rmSync(evidenceRoot, { recursive: true, force: true }));
mkdirSync(path.join(evidenceRoot, "docs"), { recursive: true });
mkdirSync(path.join(evidenceRoot, "lib", "lab", "prism-parity"), { recursive: true });
const measured = path.join(evidenceRoot, "docs", "MEASURED_REFERENCE.md");
writeFileSync(measured, "# measured\n");
process.env.LAB_EVIDENCE_ROOT = evidenceRoot;

const fixtures = await import("./lab-delete-fixtures.mjs");
const { cockpitDb } = await import("@/lib/server/sqlite");
const store = await import("@/lib/lab/lab-store");
const del = await import("@/lib/lab/lab-delete-server");
const { recordLabInputOrigin } = await import("@/lib/lab/lab-input-origins-store");
const { insertLabChain } = await import("@/lib/lab/lab-chain-store");
const { readLabLadderCellRun } = await import("@/lib/lab/lab-ladder-store");
const poster = await import("@/lib/lab/lab-poster-server");
const { backfillLabFlightFromTrace } = await import("@/lib/lab/lab-flight-recorder-server");
const { withLibraryDestructiveMaintenance } = await import("@/lib/projects/destructive-admission");
const { resolveLabInput } = await import("@/lib/lab/lab-inputs-server");
const trashRoute = await import("@/app/api/lab/runs/trash/route");
const purgeRoute = await import("@/app/api/lab/runs/purge/route");
const manifestRoute = await import("@/app/api/lab/runs/delete-manifest/route");
const runRoute = await import("@/app/api/lab/runs/[id]/route");

const OUT = () => process.env.COMFY_OUTPUT_DIR;
const QUIET = { inspectQueueSafety: async () => ({ safe: true }) };
const fence = (resourceId, label, action) => withLibraryDestructiveMaintenance(resourceId, label, action, QUIET);
const db = cockpitDb();

async function post(route, body) {
  const response = await route.POST(new Request("http://localhost/api/lab/runs/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
  return { status: response.status, body: await response.json() };
}
async function manifest(ids, action = "purge") {
  const response = await manifestRoute.GET({ nextUrl: new URL(`http://localhost/api/lab/runs/delete-manifest?ids=${ids.join(",")}&for=${action}`) });
  return response.json();
}
const trash = (ids, op = "trash") => post(trashRoute, { ids, op });
async function purge(ids, { confirmEvidence = [], digest } = {}) {
  const shown = digest ?? (await manifest(ids)).manifestSha256;
  return del.purgeLabRuns({ ids, manifestSha256: shown, confirmEvidence }, { fence });
}
async function settledTake(options = {}) {
  const runId = await fixtures.admitTake(options);
  const made = await fixtures.settleNext(runId, options);
  return { runId, ...made };
}
const exists = (file) => fs.access(file).then(() => true, () => false);
const row = (runId) => db.prepare("SELECT * FROM lab_runs WHERE run_id = ?").get(runId);

test("1. a running or unsettled take is refused by Trash and by Delete, in the artist's words, with the stop route for scripts", async () => {
  const running = await fixtures.admitTake({ seed: 101 });
  const refused = await trash([running]);
  assert.equal(refused.status, 409);
  assert.equal(refused.body.refusals[0].refusal.code, "active");
  /* The dialog prints the message word for word: where the Stop is, never a route and a JSON body (review, 2026-09-28). */
  assert.match(refused.body.error, /is waiting to render\. Stop it in the work queue first \(open the status pill at the top of the page\); a take is never deleted while it runs\./);
  assert.doesNotMatch(refused.body.error, /\/api\/|\{|"action"/, "no route or JSON in the artist's words");
  assert.match(refused.body.refusals[0].refusal.stopPath, /POST \/api\/queue .*"kill"/, "a script still reads the route");
  assert.equal(row(running).trashed_at, null, "nothing moved");
  await fixtures.settleNext(running);
  /* Finished, but its settle not yet recorded: still refused. */
  db.prepare("UPDATE lab_runs SET settled_at = NULL WHERE run_id = ?").run(running);
  assert.equal((await trash([running])).body.refusals[0].refusal.code, "settling");
  db.prepare("UPDATE lab_runs SET settled_at = ? WHERE run_id = ?").run(new Date().toISOString(), running);
  assert.equal((await trash([running])).status, 200);
});

test("2. a chain's file that shares the take's name prefix survives its purge", async () => {
  const take = await settledTake({ seed: 201 });
  const chainFile = path.join(OUT(), "lab", `${take.runId}_00001_.lab-upscale-4k-window1-c9fa44bd.proxy.mp4`);
  await fs.writeFile(chainFile, "chain-owned");
  assert.equal((await trash([take.runId])).status, 200);
  await purge([take.runId]);
  assert.equal(await exists(take.file), false, "the take's output went");
  assert.equal(await exists(chainFile), true, "the chain's file beside it stayed");
});

test("3. a saved frame another take uses survives with its origin; an unused one goes", async () => {
  const take = await settledTake({ seed: 301 });
  const used = await fixtures.storedPicture({ r: 9, g: 9, b: 9 }, 30, 20);
  const unused = await fixtures.storedPicture({ r: 8, g: 8, b: 8 }, 30, 20);
  const origin = (frame) => ({ kind: "take-frame", runId: take.runId, frame, frames: 2, ptsSeconds: 0, fps: 24, takeSha256: take.sha256, width: 30, height: 20, streamFormat: null, decoder: "ffmpeg", conversion: "-frames:v 1" });
  recordLabInputOrigin(used.sha256, origin(0));
  recordLabInputOrigin(unused.sha256, origin(1));
  const user = await fixtures.admitTake({ input: used.sha256, seed: 302 });
  await fixtures.settleNext(user);
  await trash([take.runId]);
  const plan = (await manifest([take.runId])).takes[0];
  assert.ok(plan.keep.some((entry) => entry.what.includes(used.sha256.slice(0, 12)) && entry.why.includes(user.slice(0, 8))), JSON.stringify(plan.keep));
  await purge([take.runId]);
  assert.ok(await resolveLabInput(used.sha256), "the used frame is still in the store");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM lab_input_origins WHERE sha256 = ?").get(used.sha256).n, 1, "and so is where it came from");
  assert.equal(await resolveLabInput(unused.sha256), null, "the unused frame went");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM lab_input_origins WHERE sha256 = ?").get(unused.sha256).n, 0);
});

test("4. a poster a byte-identical reproduction shares survives the purge of one of the two", async () => {
  poster.resetLabPosterGate();
  const colour = { r: 77, g: 66, b: 55 };
  const first = await settledTake({ seed: 401, colour });
  const second = await settledTake({ seed: 402, colour });
  assert.equal(first.sha256, second.sha256, "the same bytes");
  assert.equal((await poster.labPosterResponse({ runId: first.runId, width: "320", ifNoneMatch: null })).status, 200);
  const dir = path.join(poster.labPosterCacheDir(), first.sha256.slice(0, 2));
  const cached = (await fs.readdir(dir)).filter((name) => name.startsWith(first.sha256));
  assert.equal(cached.length, 1);
  await trash([first.runId]);
  assert.ok((await manifest([first.runId])).takes[0].keep.some((entry) => entry.store === "poster cache"));
  await purge([first.runId]);
  assert.deepEqual((await fs.readdir(dir)).filter((name) => name.startsWith(first.sha256)), cached, "the shared poster stayed");
  /* And when both are deleted in one purge, it goes. */
  await trash([second.runId]);
  await purge([second.runId]);
  assert.deepEqual((await fs.readdir(dir)).filter((name) => name.startsWith(first.sha256)), [], "the last one's purge took it");
});

test("5. after a purge the flight backfill copies nothing back from the trace", async () => {
  const take = await settledTake({ seed: 501 });
  const insertTrace = db.prepare("INSERT INTO cockpit_trace_events (id, ts, source, kind, level, job_id, prompt_id, node_id, message) VALUES (?, ?, 'comfy', ?, 'info', NULL, ?, ?, 'x')");
  insertTrace.run(randomUUID(), new Date().toISOString(), "comfy.execution_start", take.runId, null);
  insertTrace.run(randomUUID(), new Date().toISOString(), "comfy.executing", take.runId, "3");
  assert.ok(backfillLabFlightFromTrace().inserted > 0, "the backfill copies a take's trace rows (the path under test)");
  await trash([take.runId]);
  await purge([take.runId]);
  backfillLabFlightFromTrace();
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM lab_run_flight_events WHERE run_id = ?").get(take.runId).n, 0);
});

test("6. a purge with a stale manifest digest is a 409 with the fresh manifest, and changes nothing", async () => {
  const take = await settledTake({ seed: 601 });
  await trash([take.runId]);
  const shown = await manifest([take.runId]);
  /* Something the take holds changes after the dialog read it: a verdict is written. */
  const other = await settledTake({ seed: 602 });
  db.prepare("INSERT INTO lab_verdicts (verdict_id, run_a, run_b, verdict, note, comparison, created_at) VALUES (?, ?, ?, 'same', '', 'not-controlled', ?)").run(randomUUID(), take.runId, other.runId, new Date().toISOString());
  await assert.rejects(purge([take.runId], { digest: shown.manifestSha256 }), (error) => {
    assert.equal(error.status, 409);
    assert.equal(error.code, "manifest-drift");
    assert.notEqual(error.detail.manifest.manifestSha256, shown.manifestSha256);
    return true;
  });
  assert.equal(row(take.runId).purged_at, null, "nothing was deleted");
  assert.equal(await exists(take.file), true);
});

test("7. a cited take is refused without confirmEvidence and with a wrong set; with exactly it, it goes", async () => {
  const cited = await settledTake({ seed: 701 });
  const plain = await settledTake({ seed: 702 });
  writeFileSync(measured, `# measured\n\n| §8zz | the take ${cited.runId.slice(0, 8)} held the lamp |\n`);
  writeFileSync(path.join(evidenceRoot, "lib", "lab", "prism-parity", "x.verdict.json"), JSON.stringify({ runs: { deaf: { runId: cited.runId } } }));
  await trash([cited.runId, plain.runId]);
  const shown = await manifest([cited.runId, plain.runId]);
  assert.deepEqual(shown.totals.cited, [cited.runId]);
  const evidence = shown.takes.find((take) => take.runId === cited.runId).evidence;
  assert.deepEqual(evidence.map((entry) => [entry.source, entry.match]).sort(), [["docs/MEASURED_REFERENCE.md", "prefix"], ["lib/lab/prism-parity/x.verdict.json", "full-id"]]);
  assert.match(evidence.find((entry) => entry.source.endsWith(".md")).text, /held the lamp/);
  for (const confirmEvidence of [[], [plain.runId], [cited.runId, plain.runId]]) {
    await assert.rejects(purge([cited.runId, plain.runId], { confirmEvidence, digest: shown.manifestSha256 }), (error) => error.code === "evidence-unconfirmed", JSON.stringify(confirmEvidence));
    assert.equal(row(cited.runId).purged_at, null);
    assert.equal(row(plain.runId).purged_at, null);
  }
  const report = await purge([cited.runId, plain.runId], { confirmEvidence: [cited.runId], digest: shown.manifestSha256 });
  assert.deepEqual(report.purged.sort(), [cited.runId, plain.runId].sort());
  writeFileSync(measured, "# measured\n");
});

async function snapshotTree(dir) {
  const out = {};
  for (const entry of await fs.readdir(dir, { withFileTypes: true, recursive: true }).catch(() => [])) {
    const full = path.join(entry.parentPath ?? entry.path, entry.name);
    if (entry.isFile()) out[full] = createHash("sha256").update(readFileSync(full)).digest("hex");
  }
  return out;
}

test("8. the manifest GET writes nothing: the database's bytes and every file are the same after", async () => {
  const take = await settledTake({ seed: 801 });
  await trash([take.runId]);
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  const files = [process.env.COCKPIT_DB_PATH, `${process.env.COCKPIT_DB_PATH}-wal`];
  const before = files.map((file) => (existsSync(file) ? createHash("sha256").update(readFileSync(file)).digest("hex") : null));
  const trees = [OUT(), process.env.COMFY_INPUT_DIR, poster.labPosterCacheDir()];
  const treesBefore = await Promise.all(trees.map(snapshotTree));
  for (const action of ["purge", "trash"]) await manifest([take.runId], action);
  await manifestRoute.GET({ nextUrl: new URL("http://localhost/api/lab/runs/delete-manifest?trash=1") });
  await manifestRoute.GET({ nextUrl: new URL("http://localhost/api/lab/runs/delete-manifest?leftovers=1") });
  assert.deepEqual(files.map((file) => (existsSync(file) ? createHash("sha256").update(readFileSync(file)).digest("hex") : null)), before);
  assert.deepEqual(await Promise.all(trees.map(snapshotTree)), treesBefore);
});

test("9. the purge is inside the global maintenance fence: any active job refuses it, and nothing changes", async () => {
  const take = await settledTake({ seed: 901 });
  await trash([take.runId]);
  const shown = await manifest([take.runId]);
  const busy = await fixtures.admitTake({ seed: 902 });
  /* Through the route, as the page calls it: the fence's own 409 and words. */
  const refused = await post(purgeRoute, { ids: [take.runId], manifestSha256: shown.manifestSha256, confirmEvidence: [] });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.code, "DESTRUCTIVE_MAINTENANCE_BUSY");
  assert.ok(refused.body.activeJobs.some((job) => job.id === busy), JSON.stringify(refused.body));
  assert.equal(row(take.runId).purged_at, null);
  assert.equal(await exists(take.file), true);
  await fixtures.settleNext(busy);
  const done = await purge([take.runId], { digest: shown.manifestSha256 });
  assert.deepEqual(done.purged, [take.runId]);
});

test("10. a ladder keeps its cell row, so a resumed ladder finds the purged cell's Run; a running ladder refuses", async () => {
  const take = await settledTake({ seed: 1001 });
  const ladderId = randomUUID();
  const at = new Date().toISOString();
  db.prepare("INSERT INTO lab_ladders (ladder_id, name, spec_json, spec_sha256, cell_count, state, created_at, updated_at) VALUES (?, 'l', ?, ?, 1, 'running', ?, ?)")
    .run(ladderId, JSON.stringify({ bases: [{ runId: take.runId }] }), "a".repeat(64), at, at);
  db.prepare("INSERT INTO lab_ladder_cells (ladder_id, ordinal, attempt, run_id, created_at) VALUES (?, 0, 1, ?, ?)").run(ladderId, take.runId, at);
  await trash([take.runId]);
  const running = (await manifest([take.runId])).takes[0];
  assert.equal(running.refusal.code, "ladder-running");
  db.prepare("UPDATE lab_ladders SET state = 'stopped' WHERE ladder_id = ?").run(ladderId);
  await purge([take.runId]);
  assert.equal(readLabLadderCellRun(ladderId, 0, 1)?.runId, take.runId, "the cursor still names the cell's Run, so resuming does not admit it again");
});

test("11. a taps folder with no session marker, or a link, is kept and said", async () => {
  const take = await settledTake({ seed: 1101 });
  const dir = path.join(OUT(), "cockpit-taps", take.runId);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, "tap.safetensors"), "not the pack's");
  await trash([take.runId]);
  const plan = (await manifest([take.runId])).takes[0];
  assert.ok(plan.keep.some((entry) => /no \.cockpit-taps-session marker/.test(entry.why)), JSON.stringify(plan.keep));
  await purge([take.runId]);
  assert.equal(await exists(path.join(dir, "tap.safetensors")), true);

  const linked = await settledTake({ seed: 1102 });
  const elsewhere = mkdtempSync(path.join(os.tmpdir(), "taps-elsewhere-"));
  writeFileSync(path.join(elsewhere, ".cockpit-taps-session"), "x");
  writeFileSync(path.join(elsewhere, "keep.bin"), "x");
  await fs.symlink(elsewhere, path.join(OUT(), "cockpit-taps", linked.runId));
  await trash([linked.runId]);
  const linkedPlan = (await manifest([linked.runId])).takes[0];
  assert.ok(linkedPlan.keep.some((entry) => /a link, or not a folder/.test(entry.why)), JSON.stringify(linkedPlan.keep));
  await purge([linked.runId]);
  assert.equal(existsSync(path.join(elsewhere, "keep.bin")), true, "nothing behind a link is removed");
  assert.ok((await fs.lstat(path.join(OUT(), "cockpit-taps", linked.runId))).isSymbolicLink(), "and the link itself is left for whoever made it");
});

test("12. Delete needs the Trash; Restore is exact; a window is refused alone; a deleted take answers 410", async () => {
  const take = await settledTake({ seed: 1201 });
  store.updateLabRunCuration(take.runId, { starred: true, tags: ["keeper"], note: "the good one" });
  const live = await manifest([take.runId]);
  assert.equal(live.takes[0].refusal.code, "not-trashed");
  await assert.rejects(purge([take.runId], { digest: live.manifestSha256 }), (error) => error.code === "refused");
  const before = row(take.runId);
  assert.equal((await trash([take.runId])).status, 200);
  assert.ok(row(take.runId).trashed_at);
  assert.equal((await trash([take.runId], "restore")).status, 200);
  const restored = row(take.runId);
  assert.deepEqual({ ...restored, updated_at: null }, { ...before, updated_at: null }, "restored exactly: star, tags, note, everything");

  const source = await settledTake({ seed: 1202 });
  const windowRun = await settledTake({ seed: 1203 });
  insertLabChain({
    chainId: randomUUID(), tool: "upscale", engine: "lanczos", step: "done", status: "completed", createdAt: new Date().toISOString(), spec: {}, result: {},
    source: { origin: { kind: "upload" }, original: null, input: { ref: source.output, sha256: source.sha256, byteLength: 1, extension: "png", mediaKind: "image" }, width: 1, height: 1, frames: null, fpsNumerator: null, fpsDenominator: null, audioCodec: null },
    windows: [{ index: 0, startFrame: 0, frames: 1, status: "completed", runId: windowRun.runId, inputSha256: source.sha256, output: null, error: null }],
  });
  const window = await trash([windowRun.runId]);
  assert.equal(window.status, 409);
  assert.equal(window.body.refusals[0].refusal.code, "window");

  await trash([take.runId]);
  await purge([take.runId]);
  const gone = await runRoute.GET({}, { params: Promise.resolve({ id: take.runId }) });
  assert.equal(gone.status, 410);
  assert.equal((await trash([take.runId], "restore")).body.refusals[0].refusal.code, "purged");
  const tombstone = row(take.runId);
  assert.deepEqual([tombstone.starred, tombstone.tags_json, tombstone.note], [0, "[]", ""], "its curation is cleared");
  assert.equal(store.readLabRun(take.runId).output, null, "a deleted take has no output for any reader");
});

test("13. an output whose bytes are not the receipt's is kept, and the report says why", async () => {
  const take = await settledTake({ seed: 1301 });
  await fs.writeFile(take.file, "someone else's bytes under this name");
  await trash([take.runId]);
  const report = await purge([take.runId]);
  const output = report.files.find((file) => file.kind === "output");
  assert.equal(output.outcome, "kept");
  assert.match(output.reason, /not the ones the take's receipt records/);
  assert.equal(await exists(take.file), true);
});

/* A still's poster decode held open until `release()`: its encode waits on the gate. */
function heldDecode(runId, overrides = {}) {
  let release;
  let enteredNow;
  const gate = new Promise((resolve) => { release = resolve; });
  /* Resolves once the decode is inside its slot, registered as in flight, and encoding. */
  const entered = new Promise((resolve) => { enteredNow = resolve; });
  const response = poster.labPosterResponse({ runId, width: "320", ifNoneMatch: null }, {
    encodeStill: async () => { enteredNow(); await gate; return Buffer.from("webp"); },
    ...overrides,
  });
  return { response, entered, release: () => release() };
}
const postersOf = async (sha256) => (await fs.readdir(path.join(poster.labPosterCacheDir(), sha256.slice(0, 2))).catch(() => [])).filter((name) => name.startsWith(sha256));

test("14a. a poster decode in flight when its take is deleted is waited for, and swept after it lands", async () => {
  poster.resetLabPosterGate();
  const take = await settledTake({ seed: 1401, colour: { r: 1, g: 99, b: 1 } });
  /* This decode never sees the purge (it holds the row as it was): only the purge's wait and second sweep stop its cache. */
  const stale = store.readLabRun(take.runId);
  const decode = heldDecode(take.runId, { readRun: () => stale });
  await decode.entered;
  await trash([take.runId]);
  const purging = purge([take.runId]);
  await new Promise((resolve) => setTimeout(resolve, 50));
  decode.release();
  assert.equal((await decode.response).status, 200, "the viewer who asked still gets the picture");
  await purging;
  assert.deepEqual(await postersOf(take.sha256), []);
});

test("14b. a poster decode the purge cannot see (another process) re-reads its take and caches nothing for a deleted one", async () => {
  poster.resetLabPosterGate();
  const take = await settledTake({ seed: 1402, colour: { r: 99, g: 1, b: 1 } });
  const decode = heldDecode(take.runId);
  await decode.entered;
  /* The purge's wait covers only this process's decodes: forget this one, as another process's would be. */
  poster.resetLabPosterGate();
  await trash([take.runId]);
  await purge([take.runId]);
  decode.release();
  assert.equal((await decode.response).status, 200);
  assert.deepEqual(await postersOf(take.sha256), [], "nothing was cached behind the sweep");
});
