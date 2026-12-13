/**
 * THE TAKE STACK'S READ, AND THE TWO WRITES IT USES (spec §3, P4), on an isolated ledger and project store.
 *
 * Held here: `readShotTakeRuns` reads exactly this project's and this shot's still and clip Runs (never a copied shot id
 * in another project, never another kind of job on the shot), newest first, with the output and digest the worker recorded, the
 * seed from the receipt over the admitted seed, the package, a clip's length and opening still, and a failure's reason;
 * `GET …/takes` serves them and writes nothing. The two presses the stack makes go to their existing owners, and those
 * owners' refusals are what the artist reads: `restore-take` answers 409 while the shot renders and 404 for a stamp the
 * shot does not hold, and puts back exactly the stamped take; `render-stop` on a shot with nothing rendering says so and
 * stops nothing.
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
const { readShotTakeRuns, takeRunHasReceipt } = await import("@/lib/projects/take-stack-server");
const takesRoute = await import("@/app/api/projects/[projectId]/shots/[shotId]/takes/route");
const restoreRoute = await import("@/app/api/projects/[projectId]/shots/[shotId]/restore-take/route");
const stopRoute = await import("@/app/api/projects/[projectId]/shots/[shotId]/render-stop/route");

const PROJECT = "project-takes", OTHER = "project-copy", SHOT = "shot-1";
const sha = (text) => createHash("sha256").update(text).digest("hex");
const RUN = (n) => `0000000${n}-0000-4000-8000-00000000000${n}`;

/* A Run row as the ledger holds it. A Workflow Package Run is admitted first (the ledger's own insert contract) and then
   settled, as the worker does; a render stage is written as it stands. */
function job(fields) {
  const status = fields.status ?? "succeeded", projectId = fields.projectId ?? PROJECT, shotId = fields.shotId ?? SHOT;
  const packaged = fields.kind === "workflow-package";
  const payload = packaged ? { ...fields.payload, resource: { type: fields.resourceType, id: shotId, sourceSnapshot: { projectId, shotId } } } : fields.payload ?? {};
  cockpitDb().prepare(
    `INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, resource_type, resource_id, shot_id, stage, payload_json, result_json, last_error, created_at, updated_at, finished_at)
     VALUES (?, ?, 'gpu', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(fields.id, fields.kind, packaged ? "admitting" : status, projectId, fields.resourceType ?? null, packaged ? shotId : null, shotId, fields.stage ?? null,
    JSON.stringify(payload), packaged ? "{}" : JSON.stringify(fields.result ?? {}), fields.error ?? null, fields.createdAt, fields.createdAt, status === "queued" ? null : fields.createdAt);
  if (packaged) cockpitDb().prepare("UPDATE cockpit_jobs SET status = ?, result_json = ? WHERE id = ?").run(status, JSON.stringify(fields.result ?? {}), fields.id);
}
function receipt(runId, link, payload, n) {
  const json = JSON.stringify(payload);
  cockpitDb().prepare(
    `INSERT INTO generation_receipt_events (schema_version, event_id, event_key, run_id, evidence_epoch, link, state, payload_sha256, payload_json, recorded_at)
     VALUES (1, ?, ?, ?, 'test-epoch', ?, 'present', ?, ?, ?)`,
  ).run(sha(`${runId}:${link}:${n}`), `${link}:test-${n}`, runId, link, sha(json), json, "2026-11-18T12:00:00.000Z");
}

/* The ledger as the owner's Spark writes it (shapes read off real rows, 2026-11-18). */
job({ id: RUN(1), kind: "workflow-package", resourceType: "project-keyframe", stage: "keyframe", createdAt: "2026-11-18T08:00:00.000Z",
  payload: { package: { artifactId: "flux2-klein-base-4b-edit-two-reference" }, bindings: [{ slotId: "prompt", value: "A room." }, { slotId: "seed", value: 1741181844 }] },
  result: { workflowPackageOutput: { ref: ref("still-1.png", "keyframe/runs"), sha256: "f".repeat(64), byteLength: 3533262 } } });
job({ id: RUN(2), kind: "render-stage", stage: "clip", createdAt: "2026-11-18T09:00:00.000Z",
  payload: { stage: "clip", sourceSeed: 424242, referenceSnapshot: { seed: 424242, sourceKeyframeIdentity: { sha256: "f".repeat(64), byteLength: 3533262 },
    intent: { runEvidence: { currentInputs: { workflowPackage: { artifactId: "ltx25-i2v-two-stage-crf12" } } } } } },
  result: { output: ref("clip_00002_.mp4", "video/film"), outputArtifact: { sha256: "b".repeat(64), byteLength: 7361876 }, outputProbe: { durationSeconds: 6.04, mediaKind: "video" } } });
receipt(RUN(2), "declared-bindings", { contractVersion: 1, slots: [{ name: "prompt", path: ["1", "inputs", "text"], expected: "She turns." }, { name: "seed", path: ["2", "inputs", "noise_seed"], expected: 903306090 }] }, 1);
job({ id: RUN(3), kind: "render-stage", stage: "clip", status: "failed", error: "The guardian refused: not enough memory.", createdAt: "2026-11-18T10:00:00.000Z", payload: { referenceSnapshot: { seed: 5 } } });
job({ id: RUN(4), kind: "render-stage", stage: "clip", status: "queued", createdAt: "2026-11-18T11:00:00.000Z", payload: { referenceSnapshot: { seed: 6 } } });
/* Not this shot's takes: the same shot id in a copied project (a still and a clip), and a motion-polish job of this shot. */
job({ id: RUN(5), kind: "render-stage", stage: "clip", projectId: OTHER, createdAt: "2026-11-18T09:30:00.000Z" });
job({ id: RUN(6), kind: "workflow-package", resourceType: "project-keyframe", stage: "keyframe", projectId: OTHER, createdAt: "2026-11-18T09:40:00.000Z" });
job({ id: RUN(7), kind: "motion-polish", stage: "clip", createdAt: "2026-11-18T09:50:00.000Z" });

const takes = Array.from({ length: 3 }, (_, index) => ({ clip: ref(`past-${index}.mp4`, "video/film"), clipRunId: null, createdAt: `2026-11-1${index}T00:00:00.000Z` }));
async function writeProject(fields = {}) {
  const shot = { ...mkShot({ id: SHOT, keyframe: ref("still-1.png", "keyframe/runs"), clip: ref("clip_00002_.mp4", "video/film"), clipRunId: RUN(2), status: "completed", stage: "done" }),
    keyframeRunId: RUN(1), output: ref("clip_00002_.mp4", "video/film"), takes, updatedAt: "2026-11-18T12:00:00.000Z", ...fields };
  const project = mkProject([shot], { id: PROJECT, slug: "takes", updatedAt: "2026-11-18T12:00:00.000Z" });
  await fs.writeFile(path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json"), JSON.stringify({ projects: [project], __itemsMigrated: true }), "utf8");
}
const readShot = async () => JSON.parse(await fs.readFile(path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json"), "utf8")).projects[0].shots[0];
const ctx = (shotId = SHOT) => ({ params: Promise.resolve({ projectId: PROJECT, shotId }) });
const post = (body) => new Request("http://studio.test/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

test("the shot's Runs are read for this project and shot only, newest first, with the receipt's seed over the admitted one", () => {
  const runs = readShotTakeRuns(PROJECT, SHOT);
  assert.deepEqual(runs.map((run) => [run.runId, run.kind, run.status]), [
    [RUN(4), "clip", "queued"], [RUN(3), "clip", "failed"], [RUN(2), "clip", "succeeded"], [RUN(1), "still", "succeeded"],
  ], "a copied shot in another project and a polish job are not this shot's takes");
  const [queued, failed, clip, still] = runs;
  assert.deepEqual(still.output, ref("still-1.png", "keyframe/runs"));
  assert.equal(still.sha256, "f".repeat(64));
  assert.equal(still.seed, 1741181844, "no receipt seed: the admitted one");
  assert.equal(still.packageId, "flux2-klein-base-4b-edit-two-reference");
  assert.deepEqual(clip.output, ref("clip_00002_.mp4", "video/film"));
  assert.equal(clip.sha256, "b".repeat(64));
  assert.equal(clip.seed, 903306090, "the seed the receipt bound");
  assert.equal(clip.admittedSeed, 424242, "beside the seed it was admitted with");
  assert.equal(clip.packageId, "ltx25-i2v-two-stage-crf12");
  assert.equal(clip.seconds, 6.04);
  assert.equal(clip.fromStillSha256, "f".repeat(64));
  assert.equal(clip.receipt, true);
  assert.equal(failed.error, "The guardian refused: not enough memory.");
  assert.equal(failed.output, null);
  assert.equal(queued.finishedAt, null);
  assert.deepEqual(readShotTakeRuns(PROJECT, "no-such-shot"), []);
  /* A piece shows its take's Run through this: the same receipt events that make a take Run's receipt true. */
  assert.deepEqual([RUN(2), RUN(1), RUN(3), "no-such-run"].map(takeRunHasReceipt), [true, false, false, false]);
});

test("GET takes serves the Runs and writes nothing; an unknown shot is 404", async () => {
  await writeProject();
  const before = await fs.readFile(path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json"), "utf8");
  const jobs = cockpitDb().prepare("SELECT count(*) AS n FROM cockpit_jobs").get().n;
  const response = await takesRoute.GET(new Request("http://studio.test/x"), ctx());
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.runs.map((run) => run.runId), [RUN(4), RUN(3), RUN(2), RUN(1)]);
  assert.deepEqual(body.pieces, [], "a shot with no multi-shot piece has none");
  assert.equal((await takesRoute.GET(new Request("http://studio.test/x"), ctx("missing"))).status, 404);
  assert.equal(await fs.readFile(path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json"), "utf8"), before, "the project is not rewritten");
  assert.equal(cockpitDb().prepare("SELECT count(*) AS n FROM cockpit_jobs").get().n, jobs, "and no Run is added");
});

test("restore-take puts back exactly the stamped take and keeps the displaced clip; it refuses while rendering and for an unknown stamp", async () => {
  await writeProject({ status: "rendering", stage: "clip", promptId: RUN(4) });
  const busy = await restoreRoute.POST(post({ createdAt: takes[1].createdAt }), ctx());
  assert.equal(busy.status, 409);
  assert.equal((await busy.json()).error, "Wait for the current render to finish.");
  assert.deepEqual((await readShot()).takes, takes, "nothing moved");

  await writeProject();
  const unknown = await restoreRoute.POST(post({ createdAt: "2020-01-01T00:00:00.000Z" }), ctx());
  assert.equal(unknown.status, 404);
  assert.equal((await unknown.json()).error, "Take not found.");
  assert.equal((await restoreRoute.POST(post({}), ctx())).status, 400);

  const done = await restoreRoute.POST(post({ createdAt: takes[1].createdAt }), ctx());
  assert.equal(done.status, 200);
  const shot = (await done.json()).shot;
  assert.deepEqual(shot.clip, takes[1].clip);
  assert.equal(shot.clipRunId, null);
  assert.deepEqual(shot.takes.map((take) => take.clip.filename), ["past-0.mp4", "past-2.mp4", "clip_00002_.mp4"], "the displaced clip joins the history, so it can be put back");
  assert.equal(shot.takes.at(-1).clipRunId, RUN(2), "with its Run");
});

test("render-stop on a shot with nothing rendering stops nothing and says so", async () => {
  await writeProject();
  const before = await readShot();
  const response = await stopRoute.POST(new Request("http://studio.test/x", { method: "POST" }), ctx());
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { stopped: false, reason: "Nothing rendering for this shot." });
  assert.deepEqual(await readShot(), before);
  assert.equal((await stopRoute.POST(new Request("http://studio.test/x", { method: "POST" }), ctx("missing"))).status, 404);
});

test("a clip animated from an earlier still never comes back beside the newer still the shot holds; its still first (2026-12-01)", async () => {
  const { EARLIER_STILL_CLIP_REFUSAL, takeStack } = await import("@/lib/projects/take-stack");
  /* Its own Shot (the ledger lets one active Run own a Shot): a clip animated from still A, then a newer still B that kept
     that clip as a past take. */
  const SHOT2 = "shot-2";
  job({ id: RUN(8), shotId: SHOT2, kind: "workflow-package", resourceType: "project-keyframe", stage: "keyframe", createdAt: "2026-11-18T08:00:00.000Z",
    payload: { package: { artifactId: "flux2-klein-base-4b-edit-two-reference" }, bindings: [{ slotId: "seed", value: 76 }] },
    result: { workflowPackageOutput: { ref: ref("still-a.png", "keyframe/runs"), sha256: "a".repeat(64), byteLength: 3533000 } } });
  job({ id: RUN(9), shotId: SHOT2, kind: "render-stage", stage: "clip", createdAt: "2026-11-18T09:00:00.000Z",
    payload: { stage: "clip", sourceSeed: 5, referenceSnapshot: { seed: 5, sourceKeyframeIdentity: { sha256: "a".repeat(64), byteLength: 3533000 } } },
    result: { output: ref("clip-a.mp4", "video/film"), outputArtifact: { sha256: "c".repeat(64), byteLength: 7000000 } } });
  job({ id: "0000000a-0000-4000-8000-00000000000a", shotId: SHOT2, kind: "workflow-package", resourceType: "project-keyframe", stage: "keyframe", createdAt: "2026-11-18T13:00:00.000Z",
    payload: { package: { artifactId: "flux2-klein-base-4b-edit-two-reference" }, bindings: [{ slotId: "seed", value: 77 }] },
    result: { workflowPackageOutput: { ref: ref("still-b.png", "keyframe/runs"), sha256: "9".repeat(64), byteLength: 3533100 } } });
  const kept = { clip: ref("clip-a.mp4", "video/film"), clipRunId: RUN(9), createdAt: "2026-11-19T00:00:00.000Z" };
  const untraced = { clip: ref("older.mp4", "video/film"), clipRunId: null, createdAt: "2026-11-17T00:00:00.000Z" };
  const shot = { ...mkShot({ id: SHOT2, keyframe: ref("still-b.png", "keyframe/runs"), clip: null, status: "completed", stage: "keyframe_ready" }),
    keyframeRunId: "0000000a-0000-4000-8000-00000000000a", takes: [untraced, kept], updatedAt: "2026-11-19T00:00:00.000Z" };
  await fs.writeFile(path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json"), JSON.stringify({ projects: [mkProject([shot], { id: PROJECT, slug: "takes" })], __itemsMigrated: true }), "utf8");
  const read = async () => JSON.parse(await fs.readFile(path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json"), "utf8")).projects[0].shots[0];
  const before = await read();
  const entry = takeStack(before, readShotTakeRuns(PROJECT, SHOT2)).clips.find((row) => row.runId === RUN(9));
  assert.deepEqual([entry.fromEarlierStill, entry.restore, entry.restoreRefusal], [true, null, EARLIER_STILL_CLIP_REFUSAL], "the stack offers no restore and says why");
  const refused = await restoreRoute.POST(post({ createdAt: kept.createdAt }), ctx(SHOT2));
  assert.equal(refused.status, 409);
  assert.equal((await refused.json()).error, EARLIER_STILL_CLIP_REFUSAL);
  assert.deepEqual(await read(), before, "nothing moved");
  /* A past take with no Run behind it cannot be traced to a still, and is restored as before. */
  assert.equal((await restoreRoute.POST(post({ createdAt: untraced.createdAt }), ctx(SHOT2))).status, 200);
});
