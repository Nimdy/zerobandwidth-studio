/**
 * AN EARLIER STILL, PUT BACK FROM ITS RUN (P9), on an isolated ledger, project store and ComfyUI output tree.
 *
 * Held here, through the real route: `POST …/restore-still { runId }` hashes the file the still's Run wrote and adopts it
 * only when its bytes are exactly the digest (and length) that Run recorded; the shot then names that Run as its still's,
 * the clip it clears joins the shot's past takes, and the still it replaced is still in the take stack (its Run is
 * untouched). It refuses, writing nothing: a file whose bytes differ from the record (422, both digests said), a file no
 * longer there (422), a Run with no digest (409), a still the shot already holds (409), a Run of another kind or shot
 * (404), while the shot renders by its record (409) and while the ledger holds a Run in flight for it although the record
 * does not say so (409, the shot-scoped source fence). Another shot's render does not stop it.
 *
 * MUTATION PROOF (run on the Spark, 2026-11-18): with the digest comparison in `restoreShotStillTake` removed, "a file
 * whose bytes are not the Run's is refused" fails (the route answers 200 and the shot adopts the changed file), so the
 * byte check is what holds that line, not the order of the other checks.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { register } from "node:module";
import { mkProject, mkShot, ref } from "./helpers.mjs";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

const { cockpitDb } = await import("@/lib/server/sqlite");
const { readShotTakeRuns, readTakeReceipts } = await import("@/lib/projects/take-stack-server");
const { takeStack } = await import("@/lib/projects/take-stack");
const route = await import("@/app/api/projects/[projectId]/shots/[shotId]/restore-still/route");
const receiptsRoute = await import("@/app/api/projects/[projectId]/shots/[shotId]/takes/receipts/route");

const PROJECT = "project-stills", SHOT = "shot-1", OTHER_SHOT = "shot-2";
const RUN = (n) => `0000000${n}-0000-4000-8000-00000000000${n}`;
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const OUT = process.env.COMFY_OUTPUT_DIR;
const BYTES = { 1: Buffer.from("still one: the first take, exactly these bytes"), 2: Buffer.from("still two: the shot's still now"), 3: Buffer.from("still three: no digest recorded") };
const stillRef = (n) => ref(`still-${n}.png`, "keyframe/runs");

/* A still Run as the worker leaves it: admitted, then settled with its output and the digest it recorded. */
function stillRun(id, { output = null, digest = null, length = null, createdAt, shotId = SHOT, status = "succeeded" }) {
  const payload = { package: { artifactId: "flux2-klein-base-4b-edit" }, bindings: [{ slotId: "seed", value: 7 }], resource: { type: "project-keyframe", id: shotId, sourceSnapshot: { projectId: PROJECT, shotId } } };
  cockpitDb().prepare(
    `INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, resource_type, resource_id, shot_id, stage, payload_json, result_json, created_at, updated_at, finished_at)
     VALUES (?, 'workflow-package', 'gpu', 'admitting', ?, 'project-keyframe', ?, ?, 'keyframe', ?, '{}', ?, ?, ?)`,
  ).run(id, PROJECT, shotId, shotId, JSON.stringify(payload), createdAt, createdAt, createdAt);
  const result = output ? { workflowPackageOutput: { ref: output, ...(digest ? { sha256: digest } : {}), ...(length !== null ? { byteLength: length } : {}) } } : {};
  cockpitDb().prepare("UPDATE cockpit_jobs SET status = ?, result_json = ? WHERE id = ?").run(status, JSON.stringify(result), id);
}
function receipt(runId, link, payload, n) {
  const json = JSON.stringify(payload);
  cockpitDb().prepare(
    `INSERT INTO generation_receipt_events (schema_version, event_id, event_key, run_id, evidence_epoch, link, state, payload_sha256, payload_json, recorded_at)
     VALUES (1, ?, ?, ?, 'test-epoch', ?, 'present', ?, ?, ?)`,
  ).run(sha(`${runId}:${link}:${n}`), `${link}:test-${n}`, runId, link, sha(json), json, `2026-11-18T12:0${n}:00.000Z`);
}

async function writeStill(n, bytes = BYTES[n]) {
  await fs.mkdir(path.join(OUT, "keyframe/runs"), { recursive: true });
  await fs.writeFile(path.join(OUT, "keyframe/runs", `still-${n}.png`), bytes);
}
for (const n of [1, 2, 3]) await writeStill(n);
stillRun(RUN(1), { output: stillRef(1), digest: sha(BYTES[1]), length: BYTES[1].length, createdAt: "2026-11-18T08:00:00.000Z" });
stillRun(RUN(2), { output: stillRef(2), digest: sha(BYTES[2]), length: BYTES[2].length, createdAt: "2026-11-18T09:00:00.000Z" });
stillRun(RUN(3), { output: stillRef(3), createdAt: "2026-11-18T09:30:00.000Z" });
/* Another shot's Run: never this shot's take, whatever its id is asked as. */
stillRun(RUN(4), { output: stillRef(1), digest: sha(BYTES[1]), length: BYTES[1].length, createdAt: "2026-11-18T09:40:00.000Z", shotId: OTHER_SHOT });

const CLIP = ref("clip-now.mp4", "video"), CLIP_RUN = "0000000c-0000-4000-8000-00000000000c";
async function writeProject(fields = {}, other = {}) {
  const shot = { ...mkShot({ id: SHOT, index: 1, keyframe: stillRef(2), clip: CLIP, status: "completed", stage: "done" }), keyframeRunId: RUN(2), clipRunId: CLIP_RUN, output: CLIP,
    takes: [], prompt: "She waits.", updatedAt: "2026-11-18T12:00:00.000Z", ...fields };
  const second = { ...mkShot({ id: OTHER_SHOT, index: 2, status: "completed", stage: "done" }), ...other };
  await fs.writeFile(path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json"), JSON.stringify({ projects: [mkProject([shot, second], { id: PROJECT, slug: "stills" })], __itemsMigrated: true }), "utf8");
}
const dbText = () => fs.readFile(path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json"), "utf8");
const readShot = async () => JSON.parse(await dbText()).projects[0].shots[0];
const ctx = (shotId = SHOT) => ({ params: Promise.resolve({ projectId: PROJECT, shotId }) });
const post = (body) => route.POST(new Request("http://studio.test/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), ctx());

test("an earlier still comes back from its Run when its bytes are the Run's; the clip it clears and the still it replaces are kept", async () => {
  await writeProject();
  const response = await post({ runId: RUN(1) });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.runId, RUN(1)); assert.equal(body.sha256, sha(BYTES[1]));
  const shot = await readShot();
  assert.deepEqual(shot.keyframe, stillRef(1));
  assert.equal(shot.keyframeRunId, RUN(1), "the shot names the Run its still was checked against");
  assert.equal(shot.clip, null);
  assert.deepEqual(shot.takes.map((take) => [take.clip.filename, take.clipRunId]), [["clip-now.mp4", CLIP_RUN]], "the cleared clip joins the past takes, with its Run");
  assert.equal(shot.seed, 1, "the shot's seed is not touched");
  assert.equal(shot.prompt, "She waits.", "nor its words");
  const stack = takeStack(shot, readShotTakeRuns(PROJECT, SHOT));
  assert.deepEqual(stack.stills.map((take) => [take.runId, take.mark]), [[RUN(3), "kept"], [RUN(2), "kept"], [RUN(1), "selected"]], "the still it replaced is still a take");
  assert.deepEqual(stack.stills.find((take) => take.runId === RUN(2)).restoreStill, { runId: RUN(2) }, "and can come back the same way");
});

test("a file whose bytes are not the Run's is refused, both digests said, and nothing changes", async () => {
  await writeProject();
  const before = await dbText();
  await writeStill(1, Buffer.from("still one, changed on disk after its Run recorded it"));
  try {
    const response = await post({ runId: RUN(1) });
    assert.equal(response.status, 422);
    const { error } = await response.json();
    assert.match(error, new RegExp(`SHA-256 ${sha(BYTES[1]).slice(0, 12)}… was recorded, ${sha(Buffer.from("still one, changed on disk after its Run recorded it")).slice(0, 12)}… is on disk`));
    assert.match(error, /Nothing was changed\./);
    assert.equal(await dbText(), before, "the project is not rewritten");
  } finally { await writeStill(1); }
});

test("a file gone from disk, a Run with no digest and the shot's own still are refused, writing nothing", async () => {
  await writeProject();
  const before = await dbText();
  await fs.rm(path.join(OUT, "keyframe/runs/still-1.png"));
  try {
    const gone = await post({ runId: RUN(1) });
    assert.equal(gone.status, 422);
    assert.match((await gone.json()).error, /cannot be read now, so its bytes cannot be checked\. Nothing was changed\./);
  } finally { await writeStill(1); }
  const noDigest = await post({ runId: RUN(3) });
  assert.equal(noDigest.status, 409);
  assert.match((await noDigest.json()).error, /No Run recorded a digest for this still/);
  const own = await post({ runId: RUN(2) });
  assert.equal(own.status, 409);
  assert.equal((await own.json()).error, "That still is already the shot's still.");
  const elsewhere = await post({ runId: RUN(4) });
  assert.equal(elsewhere.status, 404, "another shot's Run is not this shot's take");
  assert.equal((await post({})).status, 400);
  assert.equal(await dbText(), before);
});

test("it refuses while this shot renders, by its record or by a Run in flight the ledger holds; another shot's render does not stop it", async () => {
  await writeProject({ status: "rendering", stage: "clip", promptId: RUN(9) });
  const before = await dbText();
  const recorded = await post({ runId: RUN(1) });
  assert.equal(recorded.status, 409);
  assert.match((await recorded.json()).error, /Wait for this shot's render to finish/);
  assert.equal(await dbText(), before);

  /* The record says done, but the ledger holds a clip Run queued for this shot: the shot-scoped source fence refuses. */
  await writeProject();
  const settled = await dbText();
  cockpitDb().prepare(
    `INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, shot_id, stage, payload_json, result_json, created_at, updated_at)
     VALUES (?, 'render-stage', 'gpu', 'queued', ?, ?, 'clip', '{}', '{}', '2026-11-18T13:00:00.000Z', '2026-11-18T13:00:00.000Z')`,
  ).run(RUN(8), PROJECT, SHOT);
  try {
    const fenced = await post({ runId: RUN(1) });
    assert.equal(fenced.status, 409);
    assert.match((await fenced.json()).error, /Wait for this shot's render to finish/);
    assert.equal(await dbText(), settled);
  } finally { cockpitDb().prepare("DELETE FROM cockpit_jobs WHERE id = ?").run(RUN(8)); }

  /* The other shot rendering is no reason to refuse this one. */
  await writeProject({}, { status: "rendering", stage: "clip", promptId: RUN(7) });
  assert.equal((await post({ runId: RUN(1) })).status, 200);
});

test("the compared takes' receipts say the words each bound, a recorded head angle and a recorded verdict, for this shot's Runs only", async () => {
  receipt(RUN(1), "declared-bindings", { contractVersion: 1, slots: [{ name: "prompt", path: ["1", "inputs", "text"], expected: "She waits by the door." }, { name: "seed", path: ["2", "inputs", "seed"], expected: 7 }] }, 1);
  receipt(RUN(1), "measurements", { contractVersion: 1, measurements: [{ name: "identityProfile", instrument: "face_identity", value: { anchorLast: 0.8, dPitchDeg: -19.2, dYawDeg: 6.9, crossAngle: true } }] }, 2);
  receipt(RUN(1), "human-verdict", { contractVersion: 1, artifactSha256: sha(BYTES[1]), verdict: "approved", actor: "artist", note: "the keeper" }, 3);
  receipt(RUN(2), "measurements", { contractVersion: 1, measurements: [{ name: "motionProfile", value: { motionMean: 2 } }] }, 4);
  receipt(RUN(4), "declared-bindings", { contractVersion: 1, slots: [{ name: "prompt", expected: "another shot" }] }, 5);
  assert.deepEqual(readTakeReceipts(PROJECT, SHOT, [RUN(1), RUN(2), RUN(4)]), [
    { runId: RUN(1), words: "She waits by the door.", headAngle: { instrument: "face_identity", dPitchDeg: -19.2, dYawDeg: 6.9, crossAngle: true },
      verdict: { verdict: "approved", actor: "artist", note: "the keeper", recordedAt: "2026-11-18T12:03:00.000Z" } },
    { runId: RUN(2), words: null, headAngle: null, verdict: null },
  ], "a measurement with no angle records none; another shot's Run is not read");
  const response = await receiptsRoute.GET(new Request(`http://studio.test/x?run=${RUN(2)}&run=${RUN(1)}`), ctx());
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).receipts.map((row) => row.runId), [RUN(2), RUN(1)]);
  assert.equal((await receiptsRoute.GET(new Request(`http://studio.test/x?run=${RUN(1)}`), ctx("no-such-shot"))).status, 404);
});
