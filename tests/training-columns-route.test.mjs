/**
 * THE STRIP'S LAB COLUMNS AND THE BEFORE REEL'S ARMS (Training Studio §5.2,
 * §6.2, issue #181): `GET /api/training/columns`, derived from the Lab's own
 * records each time, stored nowhere, and a read.
 *
 * What is held:
 *   1. Before is the newest finished t2v take on byte-equal words whose
 *      RECEIPT bound the cell's seed: a newer take asked for that seed whose
 *      receipt bound another is skipped, and so are words that differ by one
 *      space;
 *   2. Route is the Before take's newest Image -> Video descendant through a
 *      klein edit (a saved frame of it, edited, then moved);
 *   3. a before-reel take's arms: its edits (B) and each edit's Image -> Video;
 *   4. the route writes nothing: every table's rows are the same before and
 *      after; malformed cells are a 400.
 *
 * Break-tested 2026-09-28 by hand, each seen red and restored: matching on the
 * Lab row's requested seed instead of the receipt's (1 red); leaving out the
 * saved-frame hop (2 and 3 red).
 */
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { register } from "node:module";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

const RECEIPT_SEEDS = new Map();
const RECEIPT_SOURCES = new Map();
mock.module("@/lib/receipts/read", {
  namedExports: {
    readGenerationReceipt: (runId) => RECEIPT_SEEDS.has(runId)
      ? { status: "available", links: { "workflow-package": { state: "present", latestEvent: { payload: { resource: { sourceSnapshot: RECEIPT_SOURCES.get(runId) } } } } } }
      : { status: "unavailable", links: {} },
  },
});

const { cockpitDb } = await import("@/lib/server/sqlite");
const { recordLabInputOrigin } = await import("@/lib/lab/lab-input-origins-store");
const route = await import("@/app/api/training/columns/route");

const sha = (text) => text.repeat(64).slice(0, 64);
let clock = Date.parse("2026-09-28T01:00:00Z");

/* A distinct output for every Run (a one-character repeat collided with the fixture frame's bytes one time in sixteen). */
const uniqueSha = () => `${randomUUID()}${randomUUID()}`.replace(/-/g, "");

function seedLabRun({ mode, packageId, prompt = "a world", seed = 1, receiptSeed = seed, inputs = [], slotValues = {}, output = uniqueSha() }) {
  const runId = randomUUID();
  clock += 60_000;
  const at = new Date(clock).toISOString();
  const db = cockpitDb();
  db.prepare(
    `INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, resource_type, resource_id, payload_json, result_json, created_at, updated_at)
     VALUES (?, 'workflow-package', 'gpu', 'admitting', '__library__', 'lab-run', ?, ?, '{}', ?, ?)`,
  ).run(runId, runId, JSON.stringify({ intent: { mode, packageId, prompt, inputs, seed } }), at, at);
  db.prepare("UPDATE cockpit_jobs SET status = 'succeeded', result_json = ?, started_at = ?, finished_at = ? WHERE id = ?")
    .run(JSON.stringify({ workflowPackageOutput: { ref: { filename: `${runId}.mp4`, subfolder: "video/lab", type: "output" }, sha256: output, byteLength: 10, mediaKind: mode === "image" ? "image" : "video" } }), at, at, runId);
  db.prepare(`INSERT INTO lab_runs (run_id, mode, package_id, source_sha256, prompt, seed, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(runId, mode, packageId, "0".repeat(64), prompt, seed, at, at);
  RECEIPT_SEEDS.set(runId, receiptSeed);
  RECEIPT_SOURCES.set(runId, { runId, mode, packageId, prompt, seed: receiptSeed, slotValues });
  return { runId, output };
}

function frameOf(runId, frame, bytes) {
  recordLabInputOrigin(bytes, { kind: "take-frame", runId, frame, frames: 121, ptsSeconds: frame / 24, fps: 24, takeSha256: sha("a"), width: 64, height: 36, streamFormat: null, decoder: "fixture", conversion: "fixture" });
  return bytes;
}

const get = async (params) => route.GET(new Request(`http://localhost/api/training/columns?${new URLSearchParams(params).toString()}`));
const cells = (list) => Buffer.from(JSON.stringify(list)).toString("base64url");

function snapshot() {
  const db = cockpitDb();
  return ["cockpit_jobs", "lab_runs", "lab_input_origins"].map((table) => JSON.stringify(db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all())).join("\n");
}

const WORDS = "bndw stands on a flat gravel rooftop in heavy rain at night";

test("1-3. Before by the words and the receipt's seed, Route through a klein edit, and the before reel's arms", async () => {
  const before = seedLabRun({ mode: "t2v", packageId: "ltx25-lab-t2v-two-stage", prompt: WORDS, seed: 424242 });
  seedLabRun({ mode: "t2v", packageId: "ltx25-lab-t2v-two-stage", prompt: WORDS, seed: 424242, receiptSeed: 903306090 });
  seedLabRun({ mode: "t2v", packageId: "ltx25-lab-t2v-two-stage", prompt: `${WORDS} `, seed: 424242 });
  const frame = frameOf(before.runId, 0, sha("f"));
  const edit = seedLabRun({ mode: "image", packageId: "flux2-klein-base-4b-edit", prompt: "put her in", seed: 424242, inputs: [frame], output: sha("e") });
  const moved = seedLabRun({ mode: "i2v", packageId: "ltx25-lab-i2v-two-stage", prompt: "she turns", seed: 424242, inputs: [edit.output], output: sha("9") });
  const plainMove = seedLabRun({ mode: "i2v", packageId: "ltx25-lab-i2v-two-stage", prompt: "no edit", seed: 1, inputs: [frame], output: sha("8") });

  const answer = await get({ cells: cells([{ prompt: WORDS, seed: 424242 }, { prompt: WORDS, seed: 77 }]), reels: before.runId });
  assert.equal(answer.status, 200);
  const body = await answer.json();
  assert.equal(body.cells[0].before.runId, before.runId, "the take whose receipt bound 424242, not the newer one asked for it");
  assert.equal(body.cells[0].before.seed, 424242);
  assert.equal(body.cells[0].route.runId, moved.runId, "the i2v through the klein edit");
  assert.equal(body.cells[1].before, null, "no take on these words bound 77");
  const arms = body.reels[before.runId];
  assert.equal(arms.a.runId, before.runId);
  assert.deepEqual(arms.edits.map((entry) => [entry.runId, entry.fromFrame]), [[edit.runId, 0]], "the edit took frame 0 of A");
  assert.deepEqual(arms.i2v[edit.runId].map((entry) => entry.runId), [moved.runId]);
  assert.ok(!arms.edits.some((entry) => entry.runId === plainMove.runId), "an Image -> Video of A itself is not an edit");
});

test("4. the columns route writes nothing, and refuses malformed cells", async () => {
  const before = seedLabRun({ mode: "t2v", packageId: "ltx25-lab-t2v-two-stage", prompt: "bndw in the fog", seed: 77 });
  const rows = snapshot();
  const answer = await get({ cells: cells([{ prompt: "bndw in the fog", seed: 77 }]), reels: before.runId });
  assert.equal(answer.status, 200);
  assert.equal((await answer.json()).cells[0].before.runId, before.runId);
  assert.equal(snapshot(), rows, "every row is the same after the read");
  assert.equal((await get({ cells: "not-json" })).status, 400);
  assert.equal((await get({ cells: cells([{ prompt: 1, seed: "x" }]) })).status, 400);
  assert.equal((await get({ reels: "../../etc" })).status, 400);
});


test("Before excludes newer trained adapter and observed policy takes; immutable source wins over row labels", async () => {
  const prompt = "a unique held-out gallery";
  const plain = seedLabRun({ mode: "t2v", packageId: "ltx25-lab-t2v-two-stage", prompt, seed: 77 });
  seedLabRun({ mode: "t2v", packageId: "ltx25-lab-t2v-two-stage-adapter", prompt, seed: 77, slotValues: { adapter: "cockpit/" + "a".repeat(64) + ".safetensors", adapterStrength: 1 } });
  const disguised = seedLabRun({ mode: "t2v", packageId: "ltx25-lab-t2v-two-stage", prompt, seed: 77, slotValues: { adapter: "weights", adapterStrength: 0 } });
  const observed = seedLabRun({ mode: "t2v", packageId: "ltx25-lab-prism-t2v-two-stage", prompt, seed: 77 });
  assert.equal((await (await get({ cells: cells([{ prompt, seed: 77 }]) })).json()).cells[0].before.runId, plain.runId);
  RECEIPT_SOURCES.delete(plain.runId);
  assert.equal((await (await get({ cells: cells([{ prompt, seed: 77 }]) })).json()).cells[0].before, null, "missing immutable base evidence is not an untrained comparison");
  assert.notEqual(disguised.runId, observed.runId);
});
