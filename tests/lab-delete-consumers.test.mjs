/**
 * THE LAB'S DELETE, AGAINST EVERYTHING ELSE THAT HOLDS A TAKE (review of
 * 2026-09-28). Real takes (the real admission and worker), the real routes,
 * the real maintenance fence with its ComfyUI queue probe supplied, isolated
 * database and file trees. Each guard is held by a test that went red
 * without it (break-tested 2026-09-28, each mutation applied alone and the
 * file restored):
 *
 *   1. A Training Set item of a take's clip or still, or a queued Training
 *      Run's frozen manifest, refuses the take's permanent delete, naming the
 *      set; a saved frame an item binds is kept with its origin; once the
 *      item is marked dropped (a set has no remove) the take can go.
 *                 Break: no training refusal; no training count in inputUsers;
 *                 dropped items still holding (the purge after the drop).
 *   2. "Use as input" (fromRunId) records where its copy came from; the purge
 *      removes the copy when nothing uses it, keeps it (and says who) when a
 *      take starts from it, and says so of a copy with no record.
 *                 Break: no origin recorded by the route; copies not planned.
 *   3. A frame of A that B starts from, A and B deleted together: the frame
 *      stays, and A's manifest agrees with B's "its start picture stays".
 *                 Break: batch members dropped from the start-picture count.
 *   4. A file the purge could not remove is said, stays listed by the deleted
 *      take's manifest and by the leftovers listing, and a second purge
 *      sweeps it; a frame's origin row goes only with its file.
 *                 Break: purged takes list nothing; origins deleted with rows.
 *   5. A proxy being written when its take is deleted: the purge waits for it
 *      and sweeps it (a); a write it cannot see re-reads the take and removes
 *      its own proxy (b).
 *                 Break: no wait and second sweep (a); no re-read (b).
 *   6. A ladder cell whose take is in the Trash or deleted says so, and a
 *      deleted one carries no output.   Break: the view without the join.
 *   7. No verdict is written on a deleted take (410), and no row appears.
 *                 Break: the purged check in recordLabVerdict.
 *   8. Visualize's bench is 410 "deleted" for a deleted take; the receipt page
 *      hands the take's deletion to the receipt view.
 *                 Break: no 410 in the bench route; no labTake from the page.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { promises as fs, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { register } from "node:module";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

process.env.COMFY_URL = "http://127.0.0.1:9";
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
const evidenceRoot = mkdtempSync(path.join(os.tmpdir(), "lab-delete-consumers-evidence-"));
after(() => rmSync(evidenceRoot, { recursive: true, force: true }));
mkdirSync(path.join(evidenceRoot, "docs"), { recursive: true });
writeFileSync(path.join(evidenceRoot, "docs", "MEASURED_REFERENCE.md"), "# nothing cites these takes\n");
process.env.LAB_EVIDENCE_ROOT = evidenceRoot;

const fixtures = await import("./lab-delete-fixtures.mjs");
const { writeClip } = await import("./lab-media-fixtures.mjs");
const { cockpitDb } = await import("@/lib/server/sqlite");
const store = await import("@/lib/lab/lab-store");
const del = await import("@/lib/lab/lab-delete-server");
const { recordLabInputOrigin } = await import("@/lib/lab/lab-input-origins-store");
const { resolveLabInput, storeLabImageFromRef, locateLabInput } = await import("@/lib/lab/lab-inputs-server");
const { labRunPlayable, labProxyRefFor } = await import("@/lib/lab/lab-playable-server");
const { readLabLadderView } = await import("@/lib/lab/lab-ladder-view");
const { recordLabVerdict } = await import("@/lib/lab/lab-verdict-server");
const { refToPath } = await import("@/lib/comfy/ffmpeg");
const { withLibraryDestructiveMaintenance } = await import("@/lib/projects/destructive-admission");
const trashRoute = await import("@/app/api/lab/runs/trash/route");
const manifestRoute = await import("@/app/api/lab/runs/delete-manifest/route");
const inputsRoute = await import("@/app/api/lab/inputs/route");
const verdictsRoute = await import("@/app/api/lab/verdicts/route");
const benchRoute = await import("@/app/api/lab/runs/[id]/bench/route");
const { componentRuntime } = await import("./component-runtime.mjs");

const OUT = () => process.env.COMFY_OUTPUT_DIR;
const QUIET = { inspectQueueSafety: async () => ({ safe: true }) };
const fence = (resourceId, label, action) => withLibraryDestructiveMaintenance(resourceId, label, action, QUIET);
const db = cockpitDb();
const exists = (file) => fs.access(file).then(() => true, () => false);

async function post(route, body, url = "http://localhost/api/lab/runs/x") {
  const response = await route.POST(new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
  return { status: response.status, body: await response.json() };
}
async function manifest(query) {
  const response = await manifestRoute.GET({ nextUrl: new URL(`http://localhost/api/lab/runs/delete-manifest?${query}`) });
  return response.json();
}
const planOf = async (ids) => manifest(`ids=${ids.join(",")}&for=purge`);
const trash = (ids) => post(trashRoute, { ids, op: "trash" });
async function purge(ids, digest) {
  const shown = digest ?? (await planOf(ids)).manifestSha256;
  return del.purgeLabRuns({ ids, manifestSha256: shown, confirmEvidence: [] }, { fence });
}
async function settledTake(options = {}) {
  const runId = await fixtures.admitTake(options);
  const made = await fixtures.settleNext(runId, options);
  return { runId, ...made };
}
const frameOrigin = (runId, takeSha256, frame = 0) => ({ kind: "take-frame", runId, frame, frames: 2, ptsSeconds: 0, fps: 24, takeSha256, width: 30, height: 20, streamFormat: null, decoder: "ffmpeg", conversion: "-frames:v 1" });
const origins = (sha256) => db.prepare("SELECT COUNT(*) AS n FROM lab_input_origins WHERE sha256 = ?").get(sha256).n;

test("1. a take a Training Set item (or a queued Training Run) trains on is refused a permanent delete, naming the set; a frame an item binds is kept with its origin", async () => {
  const setId = fixtures.trainingSet(db, "Bandwidth, angles");
  const still = await settledTake({ seed: 1_101, colour: { r: 11, g: 1, b: 1 } });
  const stillItem = fixtures.trainingItem(db, setId, { position: 1, kind: "take-still", runId: still.runId, bytesSha256: still.sha256 });
  const framed = await settledTake({ seed: 1_102, colour: { r: 12, g: 1, b: 1 } });
  const frame = await fixtures.storedPicture({ r: 31, g: 32, b: 33 }, 30, 20);
  recordLabInputOrigin(frame.sha256, frameOrigin(framed.runId, framed.sha256));
  fixtures.trainingItem(db, setId, { position: 2, kind: "take-frame", runId: framed.runId, bytesSha256: frame.sha256, inputSha256: frame.sha256 });
  const queued = await settledTake({ seed: 1_103, colour: { r: 13, g: 1, b: 1 } });
  const trainingRunId = fixtures.trainingRun(db, setId, "queued", [{ position: 1, kind: "take-clip", bytesSha256: queued.sha256, byteLength: 1, extension: "mp4", caption: "bndwdth", role: "train", droppedReason: null, source: { runId: queued.runId, takeSha256: queued.sha256 } }]);

  /* Moving them to the Trash is curation and hides them; the set still reads them. */
  assert.equal((await trash([still.runId, framed.runId, queued.runId])).status, 200);
  const shown = await planOf([still.runId, framed.runId, queued.runId]);
  const byId = Object.fromEntries(shown.takes.map((take) => [take.runId, take]));
  assert.equal(byId[still.runId].refusal?.code, "training", JSON.stringify(byId[still.runId].refusal));
  assert.match(byId[still.runId].refusal.message, /Training Set “Bandwidth, angles” \(Bandwidth\), item 1.*mark that item dropped in the Training tab first/);
  assert.equal(byId[queued.runId].refusal?.code, "training");
  assert.match(byId[queued.runId].refusal.message, new RegExp(`Training Run ${trainingRunId.slice(0, 8)}`));
  assert.equal(byId[framed.runId].refusal, null, "a take whose FRAME a set binds can go; the frame is what stays");
  const kept = byId[framed.runId].keep.find((entry) => entry.what.includes(frame.sha256.slice(0, 12)));
  assert.ok(kept, JSON.stringify(byId[framed.runId].keep));
  assert.match(kept.why, /Training Set “Bandwidth, angles” \(Bandwidth\), item 2, which trains from these exact bytes/);
  assert.ok(!byId[framed.runId].remove.files.some((file) => file.kind === "frame"), "the bound frame is not listed to go");

  await assert.rejects(purge([still.runId]), (error) => error.code === "refused");
  assert.equal(await exists(still.file), true, "the take a set trains on is untouched");
  await purge([framed.runId]);
  assert.ok(await resolveLabInput(frame.sha256), "the frame the set binds is still in the input store");
  assert.equal(origins(frame.sha256), 1, "and so is where it came from");

  /* Its item dropped (the one way an item leaves a set; a dropped item is never trained on), and the run finished: now they go. */
  fixtures.dropTrainingItem(db, stillItem);
  db.prepare("UPDATE subject_training_runs SET status = 'succeeded' WHERE run_id = ?").run(trainingRunId);
  const report = await purge([still.runId, queued.runId]);
  assert.deepEqual([...report.purged].sort(), [still.runId, queued.runId].sort());
});

test("2. Use as input's copy is recorded, removed with its take when nothing uses it, kept (and who says) when a take starts from it; a copy with no record is kept and said", async () => {
  const lone = await settledTake({ seed: 1_201, colour: { r: 21, g: 2, b: 2 } });
  const used = await post(inputsRoute, { fromRunId: lone.runId }, "http://localhost/api/lab/inputs");
  assert.equal(used.status, 200, JSON.stringify(used.body));
  assert.equal(used.body.input.sha256, lone.sha256, "the copy is the take's own bytes");
  assert.equal(db.prepare("SELECT kind, json_extract(origin_json, '$.runId') AS run_id FROM lab_input_origins WHERE sha256 = ?").get(lone.sha256)?.run_id, lone.runId, "the route recorded where the copy came from");
  const copy = refToPath(used.body.input.ref);

  const shared = await settledTake({ seed: 1_202, colour: { r: 22, g: 2, b: 2 } });
  const sharedCopy = await post(inputsRoute, { fromRunId: shared.runId }, "http://localhost/api/lab/inputs");
  const user = await fixtures.admitTake({ input: sharedCopy.body.input.sha256, seed: 1_203 });
  await fixtures.settleNext(user, { colour: { r: 23, g: 2, b: 2 } });

  await trash([lone.runId, shared.runId]);
  const plan = await planOf([lone.runId, shared.runId]);
  const lonePlan = plan.takes.find((take) => take.runId === lone.runId);
  const sharedPlan = plan.takes.find((take) => take.runId === shared.runId);
  assert.ok(lonePlan.remove.files.some((file) => file.kind === "copy" && file.path.includes(lone.sha256)), JSON.stringify(lonePlan.remove.files));
  assert.ok(lonePlan.remove.rows.some((entry) => entry.store === "lab_input_origins"), "and its origin row");
  const sharedKeep = sharedPlan.keep.find((entry) => entry.what.startsWith("the copy of its output that Use as input made"));
  assert.ok(sharedKeep && sharedKeep.why.includes(user.slice(0, 8)), JSON.stringify(sharedPlan.keep));
  const report = await purge([lone.runId, shared.runId], plan.manifestSha256);
  assert.ok(report.files.some((file) => file.kind === "copy" && file.outcome === "removed"), JSON.stringify(report.files));
  assert.equal(await exists(copy), false, "the unused copy went with its take");
  assert.equal(origins(lone.sha256), 0, "and where it came from");
  assert.ok(await resolveLabInput(shared.sha256), "the copy a take starts from stayed");
  assert.equal(origins(shared.sha256), 1);

  /* A copy made before copies were recorded (no origin): kept, and the manifest says so. */
  const legacy = await settledTake({ seed: 1_204, colour: { r: 24, g: 2, b: 2 } });
  const legacyCopy = await storeLabImageFromRef(legacy.output, { sha256: legacy.sha256 });
  await trash([legacy.runId]);
  const legacyPlan = (await planOf([legacy.runId])).takes[0];
  assert.ok(legacyPlan.keep.some((entry) => /a picture in the Lab input store with the same bytes as its output/.test(entry.what)), JSON.stringify(legacyPlan.keep));
  await purge([legacy.runId]);
  assert.equal(await exists(refToPath(legacyCopy.ref)), true);
});

test("3. a frame of A that B starts from, A and B deleted together: the frame stays, and the two manifests agree", async () => {
  const a = await settledTake({ seed: 1_301, colour: { r: 31, g: 3, b: 3 } });
  const frame = await fixtures.storedPicture({ r: 44, g: 55, b: 66 }, 30, 20);
  recordLabInputOrigin(frame.sha256, frameOrigin(a.runId, a.sha256));
  const b = await fixtures.admitTake({ input: frame.sha256, seed: 1_302 });
  await fixtures.settleNext(b, { colour: { r: 32, g: 3, b: 3 } });
  await trash([a.runId, b]);
  const plan = await planOf([a.runId, b]);
  const planA = plan.takes.find((take) => take.runId === a.runId);
  const planB = plan.takes.find((take) => take.runId === b);
  assert.ok(planB.keep.some((entry) => /its 1 start picture/.test(entry.what)), "B says its start picture stays");
  assert.ok(!planA.remove.files.some((file) => file.kind === "frame"), "so A does not remove it");
  const keptByA = planA.keep.find((entry) => entry.what.includes(frame.sha256.slice(0, 12)));
  assert.ok(keptByA && keptByA.why.includes(b.slice(0, 8)), JSON.stringify(planA.keep));
  await purge([a.runId, b], plan.manifestSha256);
  assert.ok(await resolveLabInput(frame.sha256), "the frame is still in the store after the purge");
  assert.equal(origins(frame.sha256), 1);
  /* And it stays: B's start picture is not a leftover of A once both are deleted ("a take's start pictures stay"). */
  const afterwards = (await planOf([a.runId])).takes[0];
  assert.equal(afterwards.refusal?.code, "purged", JSON.stringify(afterwards.remove));
  assert.ok(!(await del.listLabRunIdsWithLeftovers()).includes(a.runId));
});

test("4. a file the purge could not remove is said, stays listed by the deleted take and the leftovers listing, and a second purge sweeps it", async () => {
  const take = await settledTake({ seed: 1_401, colour: { r: 41, g: 4, b: 4 } });
  const taps = path.join(OUT(), "cockpit-taps", take.runId);
  await fs.mkdir(path.join(taps, "stage1"), { recursive: true });
  await fs.writeFile(path.join(taps, ".cockpit-taps-session"), "s\n");
  await fs.writeFile(path.join(taps, "stage1", "t.safetensors"), Buffer.alloc(1024, 1));
  const frame = await fixtures.storedPicture({ r: 45, g: 46, b: 47 }, 30, 20);
  recordLabInputOrigin(frame.sha256, frameOrigin(take.runId, take.sha256));
  const frameFile = refToPath((await locateLabInput(frame.sha256)).ref);
  await trash([take.runId]);
  const shown = await planOf([take.runId]);
  /* The taps' tensor folder and the input store refuse removal (a permission), as on a real disk. */
  const inputs = path.dirname(frameFile);
  await fs.chmod(path.join(taps, "stage1"), 0o555);
  await fs.chmod(inputs, 0o555);
  let first;
  try {
    first = await purge([take.runId], shown.manifestSha256);
  } finally {
    await fs.chmod(path.join(taps, "stage1"), 0o755);
    await fs.chmod(inputs, 0o755);
  }
  const kept = first.files.filter((file) => file.outcome === "kept").map((file) => file.kind).sort();
  assert.deepEqual(kept, ["frame", "taps"], JSON.stringify(first.files));
  assert.ok(first.files.every((file) => file.outcome !== "kept" || /could not be removed: EACCES/.test(file.reason)), "each with its reason");
  assert.ok(first.files.every((file) => !file.reason?.includes(OUT())), "said with output/…, not the machine's folder");
  assert.ok(store.readLabRun(take.runId).purgedAt, "the take is deleted all the same");
  assert.equal(origins(frame.sha256), 1, "the frame that stayed keeps its origin, so it can be found again");

  const after = (await planOf([take.runId])).takes[0];
  assert.equal(after.state, "purged");
  assert.equal(after.refusal, null, "a second purge is allowed: something is left");
  assert.deepEqual(after.remove.files.map((file) => file.kind).sort(), ["frame", "taps"], JSON.stringify(after.remove.files));
  assert.ok((await del.listLabRunIdsWithLeftovers()).includes(take.runId), "the leftovers listing finds it");
  assert.deepEqual((await manifest("leftovers=1")).takes.map((entry) => entry.runId), [take.runId], "and so does the route the Trash reads");

  const second = await purge([take.runId]);
  assert.deepEqual(second.files.map((file) => `${file.kind} ${file.outcome}`).sort(), ["frame removed", "taps removed"]);
  assert.equal(await exists(taps), false);
  assert.equal(await resolveLabInput(frame.sha256), null);
  assert.equal(origins(frame.sha256), 0);
  assert.equal((await planOf([take.runId])).takes[0].refusal?.code, "purged", "nothing is left, so nothing more to delete");
  assert.ok(!(await del.listLabRunIdsWithLeftovers()).includes(take.runId));
});

/** A settled 10-bit clip take, as the ledger records it (the worker is not needed to hold a proxy). */
async function tenBitClipTake() {
  const clip = await writeClip({ subfolder: "video/lab", filename: `${randomUUID()}_00001_.mp4`, frames: 13, audio: false });
  const runId = randomUUID();
  const at = new Date().toISOString();
  db.prepare(`INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, resource_type, resource_id, payload_json, result_json, created_at, updated_at)
              VALUES (?, 'workflow-package', 'gpu', 'admitting', '__library__', 'lab-run', ?, '{}', '{}', ?, ?)`).run(runId, runId, at, at);
  db.prepare("UPDATE cockpit_jobs SET status = 'succeeded', result_json = ?, started_at = ?, finished_at = ? WHERE id = ?")
    .run(JSON.stringify({ workflowPackageOutput: { ref: clip.ref, sha256: clip.sha256, byteLength: clip.byteLength, mediaKind: "video" } }), at, at, runId);
  db.prepare(`INSERT INTO lab_runs (run_id, mode, package_id, source_sha256, prompt, seed, created_at, updated_at, settled_at)
              VALUES (?, 't2v', 'fixture', ?, 'x', 1, ?, ?, ?)`).run(runId, "0".repeat(64), at, at, at);
  return { runId, clip, proxy: refToPath(labProxyRefFor(clip.ref)) };
}
const TEN_BIT = async () => ({ pixelFormat: "yuv420p10le" });

test("5a. a proxy being written when its take is deleted is waited for, and swept after it lands", async () => {
  const take = await tenBitClipTake();
  const stale = store.readLabRun(take.runId);
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let writerStarted;
  const started = new Promise((resolve) => { writerStarted = resolve; });
  /* This writer never sees the purge (it holds the row as it was): only the purge's wait and second sweep stop its proxy. */
  const playing = labRunPlayable(take.runId, { readRun: () => stale, probe: TEN_BIT, proxy: async ({ output }) => { writerStarted(); await gate; await fs.writeFile(output, Buffer.alloc(2048, 7)); } });
  await started;
  await trash([take.runId]);
  const shown = await planOf([take.runId]);
  let manifestAccepted;
  const accepted = new Promise((resolve) => { manifestAccepted = resolve; });
  /* now() follows manifest validation. Its synchronous transaction finishes before this await resumes.
     An elapsed-time release can write the proxy BEFORE validation on a loaded host: the resulting
     manifest-drift refusal is correct, but it never exercises the wait and second sweep at all. */
  const purging = del.purgeLabRuns({ ids: [take.runId], manifestSha256: shown.manifestSha256, confirmEvidence: [] }, {
    fence,
    now: () => { manifestAccepted(); return new Date(); },
  });
  try {
    await Promise.race([accepted, purging.then(() => { throw new Error("The purge finished before admitting its manifest"); })]);
    assert.ok(store.readLabRun(take.runId).purgedAt, "the take is marked purged while its writer is still blocked");
    assert.equal(await exists(take.proxy), false, "the proxy has not landed before the purge's wait");
  } finally {
    release();
  }
  const report = await purging;
  await playing;
  assert.ok(report.files.some((file) => file.kind === "proxy" && file.outcome === "removed"), JSON.stringify(report.files));
  assert.equal(await exists(take.proxy), false, "no proxy behind the purge");
});

test("5b. a proxy write the purge cannot see re-reads its take and removes what it wrote for a deleted one", async () => {
  const take = await tenBitClipTake();
  const stale = store.readLabRun(take.runId);
  await trash([take.runId]);
  await purge([take.runId]);
  /* A writer that started before the purge (its first read saw the take) and finished after it, in another process. */
  let reads = 0;
  const readRun = (runId) => (reads++ === 0 ? stale : store.readLabRun(runId));
  const played = await labRunPlayable(take.runId, { readRun, probe: TEN_BIT, proxy: async ({ output }) => { await fs.writeFile(output, Buffer.alloc(2048, 7)); } });
  assert.equal(played, null, "nothing to play");
  assert.equal(await exists(take.proxy), false, "and nothing left behind");
});

test("6. a ladder cell whose take is in the Trash or deleted says so; a deleted one has no output", async () => {
  const take = await settledTake({ seed: 1_601, colour: { r: 61, g: 6, b: 6 } });
  const ladderId = randomUUID();
  const at = new Date().toISOString();
  const spec = { bases: [{ index: 0, runId: take.runId, seed: 1_601, label: "x" }], arms: [{ index: 0, knob: "control", value: null, label: "Control" }], extraSeeds: [], cells: [{ ordinal: 0, base: 0, arm: 0, seed: 1_601 }] };
  db.prepare("INSERT INTO lab_ladders (ladder_id, name, spec_json, spec_sha256, cell_count, state, created_at, updated_at) VALUES (?, 'l', ?, ?, 1, 'completed', ?, ?)")
    .run(ladderId, JSON.stringify(spec), "a".repeat(64), at, at);
  db.prepare("INSERT INTO lab_ladder_cells (ladder_id, ordinal, attempt, run_id, created_at) VALUES (?, 0, 1, ?, ?)").run(ladderId, take.runId, at);
  const cell = () => readLabLadderView(ladderId).cells[0].run;
  assert.equal(cell().trashedAt, null);
  assert.ok(cell().output);
  await trash([take.runId]);
  assert.ok(cell().trashedAt, "in the Trash, and the grid can say so");
  assert.ok(cell().output, "its file is still there");
  await purge([take.runId]);
  assert.ok(cell().purgedAt, "deleted");
  assert.equal(cell().output, null, "no output for a file that is gone on purpose");
});

test("7. no verdict is written on a deleted take", async () => {
  const gone = await settledTake({ seed: 1_701, colour: { r: 71, g: 7, b: 7 } });
  const live = await settledTake({ seed: 1_702, colour: { r: 72, g: 7, b: 7 } });
  await trash([gone.runId]);
  await purge([gone.runId]);
  assert.throws(() => recordLabVerdict({ a: gone.runId, b: live.runId, verdict: "b-better" }), (error) => error.status === 410 && error.code === "deleted");
  const refused = await post(verdictsRoute, { a: live.runId, b: gone.runId, verdict: "same" }, "http://localhost/api/lab/verdicts");
  assert.equal(refused.status, 410);
  assert.equal(refused.body.code, "deleted");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM lab_verdicts WHERE run_a = ? OR run_b = ?").get(gone.runId, gone.runId).n, 0, "the deleted take's verdicts stay deleted");
});

test("8. Visualize's bench says a deleted take was deleted (410); the receipt page hands the deletion to the receipt view", async () => {
  const take = await settledTake({ seed: 1_801, colour: { r: 81, g: 8, b: 8 } });
  await trash([take.runId]);
  await purge([take.runId]);
  const bench = await benchRoute.GET(new Request("http://localhost/x"), { params: Promise.resolve({ id: take.runId }) });
  assert.equal(bench.status, 410);
  const body = await bench.json();
  assert.equal(body.code, "deleted");
  assert.match(body.error, /^Deleted permanently on \d{4}-\d{2}-\d{2}: its clip, flight record and telemetry are gone\. Its receipt stays at \/runs\//);

  const find = (node, test) => {
    if (!node || typeof node !== "object") return null;
    if (test(node)) return node;
    for (const child of [node.props?.children].flat()) {
      const found = find(child, test);
      if (found) return found;
    }
    return null;
  };
  const runtime = await componentRuntime({ clientModules: ["@/app/runs/[runId]/page"] });
  const Page = (await runtime.load("@/app/runs/[runId]/page")).default;
  const page = await Page({ params: Promise.resolve({ runId: take.runId }) });
  const view = find(page, (node) => node.props && "labTake" in node.props);
  assert.ok(view, "the receipt view is given the take's state");
  assert.ok(view.props.labTake.purgedAt, "deleted, with its date");
  const other = await Page({ params: Promise.resolve({ runId: randomUUID() }) });
  assert.equal(find(other, (node) => node.props && "labTake" in node.props).props.labTake, null, "a Run that is not a Lab take gets none");
  runtime.dispose();
});
