/**
 * "SEND TO SHOT": a Lab still, edit or saved frame becomes a shot's opening
 * still in one action, through the frame drawer's own upload path.
 *
 * Through the real routes, the real project store (an isolated db.json), a
 * real isolated ledger holding finished Lab Runs, the real input store and
 * the real ffmpeg. What is held:
 *
 *   1. a Lab still is adopted as the shot's keyframe (copied under the
 *      project's keyframe root, bytes unchanged), its Lab Run and SHA-256 are
 *      recorded on the shot's still record, what the shot held before (the
 *      still, its Run, the clip, its Run, the trim, the stage and status) is
 *      kept, and every other field of the shot, its words included, is
 *      byte-identical;
 *   2. a saved frame is recorded with its take's Run, frame index and time; a
 *      second send keeps the pre-Lab still as "previous"; putting it back
 *      restores exactly that still and clip and drops the record, and a second
 *      put-back is refused;
 *   3. while THIS project has admitted render work (even on another shot) a
 *      send and a put-back are refused with 409 and nothing is written or left
 *      on disk; a Lab render (library-scoped) does not block, and the send goes
 *      through once the project's work has settled;
 *   4. an off-aspect picture, a picture whose bytes moved, a take instead of a
 *      picture, an unknown input and a malformed request are refused, and
 *      nothing is adopted;
 *   5. the shots listing carries labels, sizes and stills and whether a still
 *      came from the Lab, never the shot's words;
 *   6. the frame drawer's upload is unchanged by the shared path;
 *   7. once another lane (here the frame drawer's upload) adopts a newer
 *      still, "Put the previous still back" is refused and changes nothing,
 *      and the listing no longer calls the still a Lab still or offers it;
 *   8. a clip made on the Lab still since the send is not lost by putting the
 *      previous still back: the listing says it will move, it moves with its
 *      Run and trim into the shot's past takes (its Motion Polish preview is
 *      cleared), and restoring that take brings it back.
 *
 * Break-tested 2026-09-27, each mutation made by hand, seen red, reverted:
 *   - calling adoptShotKeyframeBytes directly instead of through the
 *     project-scoped maintenance check: test 3 fails (the send is admitted
 *     while another shot of the project renders);
 *   - computing "previous" from the shot every time (dropping the live-record
 *     carry-forward in nextShotKeyframeLabOrigin): test 2 fails (put-back
 *     restores the first Lab still, not the pre-Lab one);
 *   - not recording the Lab origin (commitShotKeyframeAdoption without the
 *     labOrigin option): test 1 fails.
 *
 * Break-tested 2026-09-27 (review of 723cfa2c), each mutation made by hand,
 * seen red, reverted:
 *   - shotKeyframeLabRecordIsLive without its file comparison (`return
 *     !!record && record.version === 1;`): test 7 fails (the put-back answers
 *     200 and overwrites the uploaded still with the pre-Lab one);
 *   - revertShotKeyframeFromLab without the take-history move (the displaced
 *     clip dropped, as before the review): test 8 fails (the clip made on the
 *     Lab still is nowhere on the shot);
 *   - the listing's clipMovesToTakes hard-wired false: test 8 fails;
 *   - the put-back keeping the displaced clip's Motion Polish preview (no
 *     `enhancedClip: null`): test 8 fails.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { register } from "node:module";
import { mkProject, mkShot } from "./helpers.mjs";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

const execFileP = promisify(execFile);
const sharp = (await import("sharp")).default;
const { ffmpegBinary, fileSha256 } = await import("./lab-media-fixtures.mjs");
const { cockpitDb } = await import("@/lib/server/sqlite");
const fromLabRoute = await import("@/app/api/projects/[projectId]/shots/[shotId]/keyframe/from-lab/route");
const uploadRoute = await import("@/app/api/projects/[projectId]/shots/[shotId]/keyframe/upload/route");
const shotsSourcesRoute = await import("@/app/api/lab/sources/shots/route");
const { saveLabTakeFrame } = await import("@/lib/lab/lab-take-frame-server");
const store = await import("@/lib/projects/store");
const { projectTimelineEditExpected } = await import("@/lib/projects/timeline-edit-authority");

const DB_FILE = () => path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json");
const OUT = () => process.env.COMFY_OUTPUT_DIR;
const RENDER_STATE = new Set(["keyframe", "keyframeRunId", "stage", "status", "clip", "clipRunId", "clipEdit", "output", "error", "keyframeLabOrigin", "takes", "updatedAt"]);

async function png(relative, width, height, colour = { r: 40, g: 90, b: 160 }) {
  const file = path.join(OUT(), relative);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const bytes = await sharp({ create: { width, height, channels: 3, background: colour } }).png().toBuffer();
  await fs.writeFile(file, bytes);
  return { ref: { filename: path.basename(relative), subfolder: path.dirname(relative), type: "output" }, file, sha256: createHash("sha256").update(bytes).digest("hex") };
}

function seedLabRun(output, mediaKind) {
  const runId = randomUUID();
  const at = new Date().toISOString();
  const db = cockpitDb();
  db.prepare(
    `INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, resource_type, resource_id, payload_json, result_json, created_at, updated_at)
     VALUES (?, 'workflow-package', 'gpu', 'admitting', '__library__', 'lab-run', ?, '{}', '{}', ?, ?)`,
  ).run(runId, runId, at, at);
  db.prepare("UPDATE cockpit_jobs SET status = 'succeeded', result_json = ?, started_at = ?, finished_at = ? WHERE id = ?")
    .run(JSON.stringify({ workflowPackageOutput: { ref: output.ref, sha256: output.sha256, byteLength: 1, mediaKind } }), at, at, runId);
  db.prepare(
    `INSERT INTO lab_runs (run_id, mode, package_id, source_sha256, prompt, seed, created_at, updated_at)
     VALUES (?, ?, 'fixture', ?, 'fixture', 1, ?, ?)`,
  ).run(runId, mediaKind === "video" ? "t2v" : "image", "0".repeat(64), at, at);
  return runId;
}

let projects = 0;
/** A project whose shot `s1` has a still, a finished clip and words; `s2` is a second shot. */
async function seedProject() {
  projects += 1;
  const projectId = `lab-send-${projects}`;
  const previous = await png(`keyframe/projects/${projectId}/shots/s1/prev.png`, 1536, 864, { r: 200, g: 30, b: 30 });
  const clip = { filename: "s1_clip.mp4", subfolder: `video/${projectId}`, type: "output" };
  const shot = {
    ...mkShot({ id: "s1", label: "01-wide", prompt: "Exact accepted still words.", keyframe: previous.ref, clip, clipRunId: "11111111-1111-4111-8111-111111111111", stage: "done", status: "completed" }),
    keyframeRunId: "22222222-2222-4222-8222-222222222222",
    motionPrompt: "The view pushes slowly in toward the kiln.",
  };
  const other = mkShot({ id: "s2", index: 1, label: "02-close", prompt: "Another shot's words." });
  const project = mkProject([shot, other], { id: projectId, slug: projectId, name: `Lab send ${projects}` });
  const db = JSON.parse(await fs.readFile(DB_FILE(), "utf8").catch(() => '{"projects":[],"__itemsMigrated":true}'));
  db.projects = [...db.projects.filter((entry) => entry.id !== projectId), project];
  db.__itemsMigrated = true;
  await fs.writeFile(DB_FILE(), JSON.stringify(db));
  return { projectId, previous, clip };
}

async function readShot(projectId, shotId) {
  const db = JSON.parse(await fs.readFile(DB_FILE(), "utf8"));
  return db.projects.find((entry) => entry.id === projectId).shots.find((entry) => entry.id === shotId);
}

function sourceFields(shot) {
  return Object.fromEntries(Object.entries(shot).filter(([key]) => !RENDER_STATE.has(key)));
}

async function send(projectId, shotId, body) {
  const response = await fromLabRoute.POST(new Request(`http://localhost/api/projects/${projectId}/shots/${shotId}/keyframe/from-lab`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  }), { params: Promise.resolve({ projectId, shotId }) });
  return { status: response.status, body: await response.json() };
}

async function keyframeFolder(projectId, shotId) {
  return (await fs.readdir(path.join(OUT(), `keyframe/projects/${projectId}/shots/${shotId}`)).catch(() => [])).sort();
}

async function frameClip(name, frames = 3) {
  const directory = path.join(OUT(), "video/lab-send");
  await fs.mkdir(directory, { recursive: true });
  const file = path.join(directory, name);
  await execFileP(await ffmpegBinary(), [
    "-hide_banner", "-nostdin", "-loglevel", "error", "-y",
    "-f", "lavfi", "-i", "color=black:size=1920x1088:rate=24,geq=lum='16+N*40':cb=128:cr=128",
    "-frames:v", String(frames), "-an", "-c:v", "libx264", "-preset", "ultrafast", "-qp", "0", "-pix_fmt", "yuv420p", file,
  ], { timeout: 120_000 });
  return { ref: { filename: name, subfolder: "video/lab-send", type: "output" }, file, sha256: await fileSha256(file) };
}

test("a Lab still becomes the shot's still with its Lab Run and SHA-256, the previous still and clip are kept, and no word changes", async () => {
  const { projectId, previous, clip } = await seedProject();
  const still = await png("lab/runs/still-a.png", 1920, 1088);
  const runId = seedLabRun(still, "image");
  const before = await readShot(projectId, "s1");

  const sent = await send(projectId, "s1", { source: { kind: "lab-run", runId } });
  assert.equal(sent.status, 201, JSON.stringify(sent.body));
  const after = await readShot(projectId, "s1");
  assert.equal(after.keyframe.subfolder, `keyframe/projects/${projectId}/shots/s1`, "copied under the project's keyframe root");
  assert.match(after.keyframe.filename, /^lab_[0-9a-f-]+\.png$/);
  assert.equal(await fileSha256(path.join(OUT(), after.keyframe.subfolder, after.keyframe.filename)), still.sha256, "the bytes, unchanged");
  assert.equal(after.stage, "keyframe_ready");
  assert.equal(after.clip, null, "the adoption clears the clip, as every keyframe adoption does");
  /* P4 (spec §9.1): the clip it clears is no longer dropped from the record; it joins the past takes with its Run. */
  assert.deepEqual([after.takes.at(-1).clip, after.takes.at(-1).clipRunId], [clip, "11111111-1111-4111-8111-111111111111"], "and keeps it as a past take");
  assert.equal(after.takes.length, (before.takes ?? []).length + 1);
  assert.equal(after.keyframeRunId, null);

  const record = after.keyframeLabOrigin;
  assert.equal(record.version, 1);
  assert.deepEqual(record.keyframe, after.keyframe, "the record names the file it belongs to");
  assert.equal(record.labRunId, runId);
  assert.equal(record.sha256, still.sha256);
  assert.deepEqual(record.from, { kind: "lab-run-output" });
  assert.deepEqual(record.previous, {
    keyframe: previous.ref,
    keyframeRunId: "22222222-2222-4222-8222-222222222222",
    clip,
    clipRunId: "11111111-1111-4111-8111-111111111111",
    clipEdit: null,
    output: null,
    stage: "done",
    status: "completed",
  }, "what the shot held before is kept");
  assert.deepEqual(sourceFields(after), sourceFields(before), "the shot's words and every other source field are untouched");
  assert.equal(after.prompt, "Exact accepted still words.");
  assert.equal(after.motionPrompt, "The view pushes slowly in toward the kiln.");
  assert.ok(await fs.access(previous.file).then(() => true, () => false), "the previous still's file stays on disk");
});

test("a saved frame goes with its take and frame; a second send keeps the pre-Lab still, and putting it back restores it exactly", async () => {
  const { projectId, previous, clip } = await seedProject();
  const take = await frameClip("take-a.mp4");
  const takeRun = seedLabRun(take, "video");
  const saved = await saveLabTakeFrame(takeRun, 2);
  const still = await png("lab/runs/still-b.png", 1920, 1088, { r: 10, g: 200, b: 10 });
  const stillRun = seedLabRun(still, "image");

  const first = await send(projectId, "s1", { source: { kind: "lab-run", runId: stillRun } });
  assert.equal(first.status, 201, JSON.stringify(first.body));
  const second = await send(projectId, "s1", { source: { kind: "lab-input", sha256: saved.input.sha256 } });
  assert.equal(second.status, 201, JSON.stringify(second.body));
  const record = (await readShot(projectId, "s1")).keyframeLabOrigin;
  assert.equal(record.labRunId, takeRun, "a frame names the take it came from");
  assert.equal(record.sha256, saved.input.sha256);
  assert.equal(record.from.kind, "take-frame");
  assert.equal(record.from.frame, 2);
  assert.ok(Math.abs(record.from.ptsSeconds - 2 / 24) < 1e-3);
  assert.equal(record.from.takeSha256, take.sha256);
  assert.deepEqual(record.previous.keyframe, previous.ref, "the second send keeps the still from BEFORE the first Lab send");

  const back = await send(projectId, "s1", { op: "revert" });
  assert.equal(back.status, 200, JSON.stringify(back.body));
  const restored = await readShot(projectId, "s1");
  assert.deepEqual(restored.keyframe, previous.ref);
  assert.equal(restored.keyframeRunId, "22222222-2222-4222-8222-222222222222");
  assert.deepEqual(restored.clip, clip);
  assert.equal(restored.clipRunId, "11111111-1111-4111-8111-111111111111");
  assert.equal(restored.stage, "done");
  assert.equal(restored.status, "completed");
  assert.equal(restored.keyframeLabOrigin, null, "the record goes with the Lab still");

  const twice = await send(projectId, "s1", { op: "revert" });
  assert.equal(twice.status, 409, "nothing left to put back");
});

test("while this project has render work in flight a send and a put-back are refused and nothing is written; a Lab render elsewhere does not block", async () => {
  const { projectId } = await seedProject();
  const still = await png("lab/runs/still-c.png", 1920, 1088, { r: 90, g: 90, b: 20 });
  const runId = seedLabRun(still, "image");
  const at = new Date().toISOString();
  /* Work on ANOTHER shot of the same project: the check is the project's, not the shot's. */
  const busyId = randomUUID();
  cockpitDb().prepare(
    `INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, shot_id, stage, payload_json, result_json, created_at, updated_at)
     VALUES (?, 'render-stage', 'gpu', 'running', ?, 's2', 'clip', '{}', '{}', ?, ?)`,
  ).run(busyId, projectId, at, at);
  const shotBefore = JSON.stringify(await readShot(projectId, "s1"));
  const folderBefore = await keyframeFolder(projectId, "s1");

  const refused = await send(projectId, "s1", { source: { kind: "lab-run", runId } });
  assert.equal(refused.status, 409, JSON.stringify(refused.body));
  assert.match(refused.body.error, /render in flight/);
  assert.equal(JSON.stringify(await readShot(projectId, "s1")), shotBefore, "the shot is unchanged");
  assert.deepEqual(await keyframeFolder(projectId, "s1"), folderBefore, "no copy was left behind");

  cockpitDb().prepare("UPDATE cockpit_jobs SET status = 'succeeded', finished_at = ? WHERE id = ?").run(new Date().toISOString(), busyId);
  /* A Lab Run in flight is library-scoped: it never blocks a project's still. */
  const labBusy = randomUUID();
  cockpitDb().prepare(
    `INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, resource_type, resource_id, payload_json, result_json, created_at, updated_at)
     VALUES (?, 'workflow-package', 'gpu', 'admitting', '__library__', 'lab-run', ?, '{}', '{}', ?, ?)`,
  ).run(labBusy, labBusy, at, at);
  const sent = await send(projectId, "s1", { source: { kind: "lab-run", runId } });
  assert.equal(sent.status, 201, JSON.stringify(sent.body));

  const busyAgain = randomUUID();
  cockpitDb().prepare(
    `INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, shot_id, stage, payload_json, result_json, created_at, updated_at)
     VALUES (?, 'render-stage', 'gpu', 'queued', ?, 's2', 'keyframe', '{}', '{}', ?, ?)`,
  ).run(busyAgain, projectId, at, at);
  const sentShot = JSON.stringify(await readShot(projectId, "s1"));
  const revert = await send(projectId, "s1", { op: "revert" });
  assert.equal(revert.status, 409, JSON.stringify(revert.body));
  assert.equal(JSON.stringify(await readShot(projectId, "s1")), sentShot, "the put-back waits too");
  cockpitDb().prepare("UPDATE cockpit_jobs SET status = 'stopped', finished_at = ? WHERE id IN (?, ?)").run(new Date().toISOString(), busyAgain, labBusy);
});

test("an off-aspect picture, moved bytes, a take, an unknown input and a malformed request are refused, and nothing is adopted", async () => {
  const { projectId } = await seedProject();
  const shotBefore = JSON.stringify(await readShot(projectId, "s1"));
  const folderBefore = await keyframeFolder(projectId, "s1");

  const portrait = await png("lab/runs/portrait.png", 1088, 1920);
  const portraitRun = seedLabRun(portrait, "image");
  const offAspect = await send(projectId, "s1", { source: { kind: "lab-run", runId: portraitRun } });
  assert.equal(offAspect.status, 400, JSON.stringify(offAspect.body));
  assert.match(offAspect.body.error, /crops the start frame/);

  const moved = await png("lab/runs/moved.png", 1920, 1088);
  const movedRun = seedLabRun(moved, "image");
  await fs.writeFile(moved.file, await sharp({ create: { width: 1920, height: 1088, channels: 3, background: { r: 1, g: 2, b: 3 } } }).png().toBuffer());
  const changed = await send(projectId, "s1", { source: { kind: "lab-run", runId: movedRun } });
  assert.equal(changed.status, 409);
  assert.match(changed.body.error, /no longer match/);

  const take = await frameClip("take-b.mp4", 2);
  const takeRun = seedLabRun(take, "video");
  const aTake = await send(projectId, "s1", { source: { kind: "lab-run", runId: takeRun } });
  assert.equal(aTake.status, 409);
  assert.match(aTake.body.error, /Use this frame/);

  const unknown = await send(projectId, "s1", { source: { kind: "lab-input", sha256: "f".repeat(64) } });
  assert.equal(unknown.status, 404);
  for (const body of [{}, { source: { kind: "lab-run" } }, { source: { kind: "lab-run", runId: portraitRun }, prompt: "x" }, { op: "undo" }]) {
    assert.equal((await send(projectId, "s1", body)).status, 400, JSON.stringify(body));
  }
  const noShot = await send(projectId, "nope", { source: { kind: "lab-run", runId: portraitRun } });
  assert.ok(noShot.status === 404 || noShot.status === 400);

  assert.equal(JSON.stringify(await readShot(projectId, "s1")), shotBefore, "nothing was adopted");
  assert.deepEqual(await keyframeFolder(projectId, "s1"), folderBefore, "and nothing was left in the keyframe folder");
});

test("the shots listing says whether a still came from the Lab, and carries no words", async () => {
  const { projectId } = await seedProject();
  const still = await png("lab/runs/still-d.png", 1920, 1088);
  const runId = seedLabRun(still, "image");
  assert.equal((await send(projectId, "s1", { source: { kind: "lab-run", runId } })).status, 201);
  const { projects: listed } = await (await shotsSourcesRoute.GET()).json();
  const project = listed.find((entry) => entry.projectId === projectId);
  assert.ok(project);
  assert.equal(project.rendering, false);
  const [s1, s2] = project.shots;
  assert.equal(s1.label, "01-wide");
  assert.equal(s1.labStill.labRunId, runId);
  assert.equal(s1.labStill.canPutBack, true);
  assert.equal(s2.labStill, null);
  assert.ok(!JSON.stringify(listed).includes("Exact accepted still words"), "no shot words travel");
  assert.ok(!JSON.stringify(listed).includes("kiln"), "no motion words travel");
});

test("the frame drawer's upload is unchanged by the shared path", async () => {
  const { projectId } = await seedProject();
  const upload = async (width, height, type = "image/png") => {
    const bytes = await sharp({ create: { width, height, channels: 3, background: { r: 5, g: 5, b: 5 } } }).png().toBuffer();
    const form = new FormData();
    form.append("image", new Blob([bytes], { type }), "frame.png");
    const response = await uploadRoute.POST(new Request(`http://localhost/api/projects/${projectId}/shots/s1/keyframe/upload`, { method: "POST", body: form }), { params: Promise.resolve({ projectId, shotId: "s1" }) });
    return { status: response.status, body: await response.json() };
  };
  const fits = await upload(1920, 1088);
  assert.equal(fits.status, 201, JSON.stringify(fits.body));
  assert.match(fits.body.shot.keyframe.filename, /^upload_[0-9a-f-]+\.png$/);
  assert.equal(fits.body.shot.keyframeLabOrigin ?? null, null, "an upload writes no Lab record");
  const tiny = await upload(320, 180);
  assert.equal(tiny.status, 400);
  assert.match(tiny.body.error, /smaller/);
  assert.equal(tiny.body.width, 320);
  const portrait = await upload(1088, 1920);
  assert.equal(portrait.status, 400);
  const orphan = await uploadRoute.POST(new Request("http://localhost/x", { method: "POST", body: (() => { const f = new FormData(); f.append("image", new Blob([new Uint8Array([1])], { type: "image/png" }), "x.png"); return f; })() }), { params: Promise.resolve({ projectId, shotId: "missing" }) });
  assert.equal(orphan.status, 404);
});

async function listedShot(projectId, shotId) {
  const { projects: listed } = await (await shotsSourcesRoute.GET()).json();
  return listed.find((entry) => entry.projectId === projectId).shots.find((entry) => entry.shotId === shotId);
}

async function uploadStill(projectId, shotId, colour) {
  const bytes = await sharp({ create: { width: 1920, height: 1088, channels: 3, background: colour } }).png().toBuffer();
  const form = new FormData();
  form.append("image", new Blob([bytes], { type: "image/png" }), "frame.png");
  const response = await uploadRoute.POST(new Request(`http://localhost/api/projects/${projectId}/shots/${shotId}/keyframe/upload`, { method: "POST", body: form }), { params: Promise.resolve({ projectId, shotId }) });
  return { status: response.status, body: await response.json() };
}

test("once another lane adopts a newer still, Put the previous still back is refused and changes nothing, and the listing stops offering it", async () => {
  const { projectId } = await seedProject();
  const still = await png("lab/runs/still-e.png", 1920, 1088, { r: 120, g: 20, b: 200 });
  const runId = seedLabRun(still, "image");
  assert.equal((await send(projectId, "s1", { source: { kind: "lab-run", runId } })).status, 201);
  assert.equal((await listedShot(projectId, "s1")).labStill.canPutBack, true, "offered while the Lab still is the shot's");

  /* The frame drawer's upload adopts a newer still; it knows nothing of the Lab record. */
  const uploaded = await uploadStill(projectId, "s1", { r: 7, g: 140, b: 70 });
  assert.equal(uploaded.status, 201, JSON.stringify(uploaded.body));
  const newer = await readShot(projectId, "s1");
  assert.match(newer.keyframe.filename, /^upload_[0-9a-f-]+\.png$/);
  const shotBefore = JSON.stringify(newer);

  const back = await send(projectId, "s1", { op: "revert" });
  assert.equal(back.status, 409, JSON.stringify(back.body));
  assert.match(back.body.error, /another still has replaced it|still changed since/);
  assert.equal(JSON.stringify(await readShot(projectId, "s1")), shotBefore, "the newer still, and everything else, is byte-identical");

  /* The store's own check, reached directly: the route's pre-check is not the only guard. */
  const direct = await store.revertShotKeyframeFromLab(projectId, "s1");
  assert.equal(direct.outcome, "not-from-lab");
  assert.equal(JSON.stringify(await readShot(projectId, "s1")), shotBefore);

  const listed = await listedShot(projectId, "s1");
  assert.equal(listed.labStill, null, "an uploaded still is not described as a Lab still");
  assert.notEqual(listed.labStill?.canPutBack, true, "and its \"previous\" is not offered");
});

test("a clip made on the Lab still moves to the shot's past takes when the previous still is put back, and restoring that take brings it back", async () => {
  const { projectId, previous, clip } = await seedProject();
  const still = await png("lab/runs/still-f.png", 1920, 1088, { r: 30, g: 30, b: 220 });
  const runId = seedLabRun(still, "image");
  assert.equal((await send(projectId, "s1", { source: { kind: "lab-run", runId } })).status, 201);
  assert.equal((await listedShot(projectId, "s1")).labStill.clipMovesToTakes, false, "no clip yet: nothing would move");

  /* A clip lands on the Lab still (a clip candidate used as the shot's clip), is trimmed and polished. */
  const labClip = { filename: "made_on_lab_still.mp4", subfolder: `video/${projectId}`, type: "output" };
  const labClipRunId = "33333333-3333-4333-8333-333333333333";
  assert.equal((await store.useClipCandidateAsShotClip(projectId, "s1", { video: labClip, runId: labClipRunId })).outcome, "used");
  const trimOf = (ref, clipRunId) => ({ version: 1, source: { ref, clipRunId, sha256: "a".repeat(64), byteLength: 100, frameCount: 144, fpsNumerator: 24, fpsDenominator: 1 }, inFrame: 48, outFrame: 120, holdFrames: 0, outputFps: 24 });
  const trim = trimOf(labClip, labClipRunId);
  /* Editorial mode is switched on for the whole project at once, so shot s2 is given a clip to trim too. */
  const s2Clip = { filename: "s2_clip.mp4", subfolder: `video/${projectId}`, type: "output" };
  assert.equal((await store.useClipCandidateAsShotClip(projectId, "s2", { video: s2Clip, runId: "44444444-4444-4444-8444-444444444444" })).outcome, "used");
  const trimmed = await store.commitProjectTimelineEdits(
    projectId,
    projectTimelineEditExpected(await store.getProject(projectId)),
    [{ shotId: "s1", edit: trim }, { shotId: "s2", edit: trimOf(s2Clip, "44444444-4444-4444-8444-444444444444") }],
    { version: 1, fps: 24 },
  );
  assert.equal(trimmed.outcome, "saved", JSON.stringify(trimmed.outcome));
  const polished = await store.commitEnhancedClipPreview(projectId, "s1", labClip, labClipRunId, { ref: { filename: "made_on_lab_still_polish.mp4", subfolder: `video/${projectId}`, type: "output" }, fps: 24, createdAt: new Date().toISOString() });
  assert.equal(polished.outcome, "applied");
  const withClip = await readShot(projectId, "s1");
  assert.equal(withClip.keyframeLabOrigin.labRunId, runId, "the Lab still is still the shot's");
  const takesBefore = withClip.takes ?? [];
  assert.equal((await listedShot(projectId, "s1")).labStill.clipMovesToTakes, true, "the listing says the clip will move before the button is pressed");

  const back = await send(projectId, "s1", { op: "revert" });
  assert.equal(back.status, 200, JSON.stringify(back.body));
  const restored = await readShot(projectId, "s1");
  assert.deepEqual(restored.keyframe, previous.ref, "the previous still is back");
  assert.deepEqual(restored.clip, clip, "with the clip it had");
  assert.equal(restored.clipRunId, "11111111-1111-4111-8111-111111111111");
  assert.equal(restored.enhancedClip, null, "the displaced clip's polish preview does not stay on the restored clip");
  assert.equal(restored.takes.length, takesBefore.length + 1);
  const moved = restored.takes.at(-1);
  assert.deepEqual(moved.clip, labClip, "the clip made on the Lab still is in the shot's past takes");
  assert.equal(moved.clipRunId, labClipRunId, "with its Run");
  assert.deepEqual(moved.clipEdit, trim, "and its trim");

  /* The put-back is itself reversible through the shot's own take history. */
  const again = await store.restoreShotTake(projectId, "s1", moved.createdAt);
  assert.equal(again.outcome, "restored");
  const reinstated = await readShot(projectId, "s1");
  assert.deepEqual(reinstated.clip, labClip);
  assert.equal(reinstated.clipRunId, labClipRunId);
  assert.deepEqual(reinstated.clipEdit, trim);
  assert.ok(reinstated.takes.some((take) => take.clip.filename === clip.filename && take.clipRunId === "11111111-1111-4111-8111-111111111111"), "and the pre-Lab clip it displaced is a take in turn");
});
