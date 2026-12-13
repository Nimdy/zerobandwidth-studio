import { test, after } from "node:test";
import assert from "node:assert/strict";
import { chmod, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promises as fs } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { projectExportSource } from "@/lib/projects/export-source";

// The real resolver, enhancer, stitcher and store execute. Only the ffmpeg
// process is replaced, so tests can hold two encodes and settle them in either
// order without decoding media or touching the real library.
const control = path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "export-control");
await mkdir(control, { recursive: true });
const fakeFfmpeg = path.join(control, "ffmpeg.mjs");
const resolver = path.join(control, "python.mjs");
await writeFile(fakeFfmpeg, `#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
const args = process.argv.slice(2);
if (args[0] === '-hide_banner') {
  process.stderr.write('Duration: 00:00:01.00, start: 0.000000\\nStream #0:0: Video: h264, yuv420p, 32x32, 24 fps\\nStream #0:1: Audio: aac, 48000 Hz, stereo\\n');
  process.exit(1);
}
const control = ${JSON.stringify(control)};
const id = randomUUID();
const destination = args.at(-1);
// A safety net against a child nobody releases, never a deadline: at 5 s it fired under full-suite
// load before a slow-to-spawn encoder announced itself, and the export read as never started.
setTimeout(() => process.exit(2), 60_000).unref();
const announcement = path.join(control, id + '.json');
const pendingAnnouncement = announcement + '.pending';
// The parent discovers only .json. Creating that filename before its bytes are
// complete allowed nextEncode to parse an empty file under parallel test load.
fs.writeFileSync(pendingAnnouncement, '');
if (args.includes('--test-pause-announcement')) {
  fs.writeFileSync(path.join(control, id + '.publishing'), '');
  await new Promise(resolve => {
    const timer = setInterval(() => {
      if (fs.existsSync(path.join(control, id + '.publish'))) { clearInterval(timer); resolve(); }
    }, 5);
  });
}
fs.writeFileSync(pendingAnnouncement, JSON.stringify({ id, args, destination }));
fs.renameSync(pendingAnnouncement, announcement);
// A test-only scheduling gate forces release between the old exists check
// and actual watcher registration. Its files live below a child directory so
// gate acknowledgements cannot themselves wake the watched control directory.
const watchRelease = callback => {
  if (args.includes('--test-pause-release-watch')) {
    const gate = path.join(control, 'watch-gate');
    fs.writeFileSync(path.join(gate, id + '.installing'), '');
    while (!fs.existsSync(path.join(gate, id + '.install'))) {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
    }
    const watcher = fs.watch(control, callback);
    fs.writeFileSync(path.join(gate, id + '.installed'), '');
    return watcher;
  }
  return fs.watch(control, callback);
};
await new Promise(resolve => {
  const ready = () => fs.existsSync(path.join(control, id + '.release'));
  // Subscribe before checking: a release that lands during registration must
  // be observed by this check even if the watcher never emits it.
  const watcher = watchRelease(() => { if (ready()) { watcher.close(); resolve(); } });
  if (ready()) { watcher.close(); resolve(); }
});
fs.mkdirSync(path.dirname(destination), { recursive: true });
fs.writeFileSync(destination, JSON.stringify(args));
`);
await writeFile(resolver, `#!/usr/bin/env node\nprocess.stdout.write(${JSON.stringify(fakeFfmpeg)});\n`);
await chmod(fakeFfmpeg, 0o755);
await chmod(resolver, 0o755);
process.env.COCKPIT_PYTHON = resolver;
const { exportProject } = await import("@/lib/projects/export-server");
const store = await import("@/lib/projects/store");
after(async () => { await rm(control, { recursive: true, force: true }); });

const consumed = new Set();
async function nextEncode() {
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    for (const filename of await readdir(control)) {
      if (!filename.endsWith(".json") || consumed.has(filename)) continue;
      consumed.add(filename);
      return JSON.parse(await readFile(path.join(control, filename), "utf8"));
    }
    await delay(5);
  }
  throw new Error("The expected ffmpeg encode never started.");
}
async function release(encode) { await writeFile(path.join(control, `${encode.id}.release`), "go"); }

async function editStoredFixture(projectId, edit) {
  // Only the disposable test DB. Useful for legacy fields the current API no
  // longer offers; this is never a way to mutate a live project.
  const file = path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json");
  const db = JSON.parse(await readFile(file, "utf8"));
  edit(db.projects.find(project => project.id === projectId));
  await writeFile(file, JSON.stringify(db));
}

async function projectFixture(name) {
  const project = await store.createProject({ name });
  const shot = await store.addShot(project.id, { label: "One", prompt: "A steady shot." });
  const clip = { filename: "one.mp4", subfolder: `test-export/${project.id}`, type: "output" };
  await mkdir(path.join(process.env.COMFY_OUTPUT_DIR, clip.subfolder), { recursive: true });
  await writeFile(path.join(process.env.COMFY_OUTPUT_DIR, clip.subfolder, clip.filename), "clip bytes");
  await store.updateShot(project.id, shot.id, { clip, clipRunId: "clip-run-1", durationSeconds: 1, status: "completed" });
  return { projectId: project.id, shotId: shot.id, clip };
}

test("the fake encoder publishes a complete announcement before nextEncode can observe it", async () => {
  const destination = path.join(control, "publication-probe.mp4");
  const child = promisify(execFile)(process.execPath, [fakeFfmpeg, "--test-pause-announcement", destination]);
  let id;
  try {
    const deadline = Date.now() + 30_000;
    while (!id && Date.now() < deadline) {
      const notice = (await readdir(control)).find(filename => filename.endsWith(".publishing"));
      if (notice) id = notice.slice(0, -".publishing".length);
      else await delay(5);
    }
    assert.ok(id, "the actual child paused after creating its announcement but before writing JSON");
    assert.equal((await readdir(control)).includes(`${id}.json`), false, "nextEncode must not discover a partially written descriptor");
    await writeFile(path.join(control, `${id}.publish`), "go");
    const encode = await nextEncode();
    assert.equal(encode.id, id);
    assert.equal(encode.destination, destination);
    assert.deepEqual(encode.args, ["--test-pause-announcement", destination]);
  } finally {
    if (id) {
      await writeFile(path.join(control, `${id}.publish`), "go");
      await writeFile(path.join(control, `${id}.release`), "go");
    }
    await child;
  }
});


test("the fake encoder observes a release created during watcher registration", async () => {
  const gate = path.join(control, "watch-gate");
  await mkdir(gate, { recursive: true });
  const destination = path.join(control, "release-watch-probe.mp4");
  const pending = promisify(execFile)(process.execPath, [fakeFfmpeg, "--test-pause-release-watch", destination]);
  const completion = pending.then(() => ({ ok: true }), error => ({ error }));
  let encode;
  let completionTimer;
  const waitFor = async filename => {
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      if ((await readdir(gate)).includes(filename)) return;
      await delay(5);
    }
    assert.fail(`The child never reached ${filename}.`);
  };
  try {
    encode = await nextEncode();
    await waitFor(`${encode.id}.installing`);
    await release(encode);
    await writeFile(path.join(gate, `${encode.id}.install`), "go");
    await waitFor(`${encode.id}.installed`);
    // The child has reached the intended interleaving, so a missed release is
    // a handshake failure, not a slow process launch or media encode.
    const result = await Promise.race([completion, new Promise(resolve => {
      completionTimer = setTimeout(() => resolve({ timeout: true }), 5_000);
    })]);
    assert.equal(result.timeout, undefined, "the release must not be lost before fs.watch starts");
    assert.equal(result.error, undefined);
    assert.deepEqual(JSON.parse(await readFile(destination, "utf8")), ["--test-pause-release-watch", destination]);
  } finally {
    clearTimeout(completionTimer);
    if (encode) await writeFile(path.join(gate, `${encode.id}.install`), "go");
    if (pending.child.exitCode === null) pending.child.kill();
    await completion;
  }
});

test("each finishing export owns distinct intermediate files beside its own master", async () => {
  const { projectId } = await projectFixture("Finishing files");
  const firstPending = exportProject(projectId, { enhance: true, enhanceFps: 32 });
  const firstFinish = await nextEncode();
  await release(firstFinish);
  const firstMaster = await nextEncode();
  await release(firstMaster);
  const first = await firstPending;
  const firstBytes = await readFile(firstFinish.destination);
  const secondPending = exportProject(projectId, { enhance: true, enhanceFps: 48 });
  const secondFinish = await nextEncode();
  await release(secondFinish);
  const secondMaster = await nextEncode();
  await release(secondMaster);
  const second = await secondPending;
  assert.notDeepEqual(first.ref, second.ref);
  assert.notEqual(firstFinish.destination, secondFinish.destination, "finishing intermediates must not be overwritten by a re-export");
  assert.deepEqual(await readFile(firstFinish.destination), firstBytes);
  assert.equal(path.dirname(path.dirname(firstFinish.destination)), path.dirname(firstMaster.destination), "the finishing pass and master belong to the same export");
  assert.equal(path.dirname(path.dirname(secondFinish.destination)), path.dirname(secondMaster.destination));
});

test("a clip Run change during encoding refuses adoption and preserves the approved prior cut", async () => {
  const { projectId, shotId } = await projectFixture("Source changes");
  const firstPending = exportProject(projectId);
  const firstEncode = await nextEncode();
  await release(firstEncode);
  await firstPending;
  await store.updateProject(projectId, { finalCutApproved: true });
  const before = await store.getProject(projectId);
  const bytes = await readFile(firstEncode.destination);
  const pending = exportProject(projectId).catch(error => error);
  const encode = await nextEncode();
  await store.updateShot(projectId, shotId, { clipRunId: "a-new-clip-run" });
  await release(encode);
  const result = await pending;
  assert.equal(result.status, 409, "a completed encode cannot adopt against different source authority");
  const after = await store.getProject(projectId);
  assert.deepEqual(after.finalCut, before.finalCut);
  assert.equal(after.finalCutApproved, true);
  assert.deepEqual(await readFile(firstEncode.destination), bytes);
  assert.ok((await readFile(encode.destination)).length > 0, "a stale completion does not delete its own or prior media");
});

test("overlapping exports keep separate files and an older completion cannot replace the newer adopted master", async () => {
  const { projectId } = await projectFixture("Overlapping masters");
  const older = exportProject(projectId).catch(error => error);
  const olderEncode = await nextEncode();
  const newer = exportProject(projectId);
  const newerEncode = await nextEncode();
  assert.notEqual(olderEncode.destination, newerEncode.destination);
  await release(newerEncode);
  const newerResult = await newer;
  const newerCut = (await store.getProject(projectId)).finalCut;
  const newerBytes = await readFile(newerEncode.destination);
  await release(olderEncode);
  assert.equal((await older).status, 409);
  assert.deepEqual((await store.getProject(projectId)).finalCut, newerCut);
  assert.deepEqual(newerCut.ref, newerResult.ref);
  assert.deepEqual(await readFile(newerEncode.destination), newerBytes);
  assert.ok((await readFile(olderEncode.destination)).length > 0);
});

async function attachAudio(projectId, slot = "song") {
  const ref = { filename: `${slot}.wav`, subfolder: `test-export/${projectId}`, type: "output" };
  await writeFile(path.join(process.env.COMFY_OUTPUT_DIR, ref.subfolder, ref.filename), slot);
  const record = { ref, name: slot, durationSeconds: 1, source: "upload", attachedAt: "before", ambienceGain: 0.35 };
  await store.setProjectSong(projectId, record, slot);
  return record;
}

test("all effective cut inputs are compared again before publication", async t => {
  const variants = [
    ["clip locator", async f => store.updateShot(f.projectId, f.shotId, { clip: { ...f.clip, filename: "replacement.mp4" } })],
    ["clip duration", async f => store.updateShot(f.projectId, f.shotId, { durationSeconds: 2 })],
    ["musical slot duration", async f => store.updateShot(f.projectId, f.shotId, { audioStart: 3, audioEnd: 5 })],
    ["clip ambience", async f => store.updateShot(f.projectId, f.shotId, { keepAmbience: true })],
    ["ordered clips", async f => store.reorderShots(f.projectId, [f.secondShotId, f.shotId])],
    ["removed clip", async f => store.updateShot(f.projectId, f.shotId, { clip: null })],
    ["song locator", async f => store.setProjectSong(f.projectId, { ...f.song, ref: { ...f.song.ref, filename: "replacement-song.wav" } })],
    ["voiceover locator", async f => store.setProjectSong(f.projectId, { ...f.voiceover, ref: { ...f.voiceover.ref, filename: "replacement-voice.wav" } }, "voiceover")],
    ["song ambience gain", async f => store.setProjectSong(f.projectId, { ...f.song, ambienceGain: 0.7 })],
    ["stored project aspect", async f => editStoredFixture(f.projectId, project => { project.aspect = "9:16"; })],
    ["project frame rate", async f => store.updateProject(f.projectId, { fps: 30 })],
    ["prior cut approval", async f => store.updateProject(f.projectId, { finalCutApproved: true })],
  ];
  for (const [name, change] of variants) await t.test(name, async () => {
    const fixture = await projectFixture(`Changed ${name}`);
    const second = await store.addShot(fixture.projectId, { label: "Two", prompt: "Another shot." });
    await store.updateShot(fixture.projectId, second.id, { clip: fixture.clip, clipRunId: "second-run", durationSeconds: 1 });
    fixture.secondShotId = second.id;
    fixture.song = await attachAudio(fixture.projectId);
    fixture.voiceover = await attachAudio(fixture.projectId, "voiceover");
    if (name === "song ambience gain") await store.updateShot(fixture.projectId, fixture.shotId, { keepAmbience: true });
    if (name === "clip ambience") await store.updateShot(fixture.projectId, second.id, { keepAmbience: true });
    const pending = exportProject(fixture.projectId).catch(error => error);
    const encode = await nextEncode();
    try { await change(fixture); } finally { await release(encode); }
    assert.equal((await pending).status, 409, name);
    assert.equal((await store.getProject(fixture.projectId)).finalCut ?? null, null);
  });
});

test("unrelated edits and ineffective timing fields do not invalidate the encoded cut", async () => {
  const { projectId, shotId } = await projectFixture("Unrelated edits");
  const song = await attachAudio(projectId);
  await store.updateShot(projectId, shotId, { audioStart: 10, audioEnd: 11 });
  const pending = exportProject(projectId);
  const encode = await nextEncode();
  await store.updateShot(projectId, shotId, { label: "New label", prompt: "New future render prompt", durationSeconds: 9 });
  await store.updateProject(projectId, { name: "Renamed project" });
  await store.setProjectSong(projectId, { ...song, name: "Renamed audio", attachedAt: "after" });
  await release(encode);
  const result = await pending;
  const project = await store.getProject(projectId);
  assert.deepEqual(project.finalCut.ref, result.ref);
  assert.equal(project.name, "Renamed project");
  assert.equal(project.shots[0].label, "New label");
  assert.equal(project.finalCut.timeline[0].seconds, 1, "the musical slot remains the effective duration");
});

test("ambience edits that cannot affect this export do not invalidate it", async () => {
  const { projectId, shotId } = await projectFixture("Inactive ambience");
  const noSong = exportProject(projectId);
  const withoutSong = await nextEncode();
  await store.updateShot(projectId, shotId, { keepAmbience: true });
  await release(withoutSong);
  assert.ok((await noSong).ref, "without a song, every clip already keeps its audio");

  const song = await attachAudio(projectId);
  await store.updateShot(projectId, shotId, { keepAmbience: false });
  const noOptIn = exportProject(projectId);
  const noOptInEncode = await nextEncode();
  await store.setProjectSong(projectId, { ...song, ambienceGain: 0.7 });
  await release(noOptInEncode);
  assert.ok((await noOptIn).ref, "gain cannot affect the mix when no clip opted in");

  await store.setProjectSong(projectId, { ...song, ambienceGain: 0 });
  const zeroGain = exportProject(projectId);
  const zeroGainEncode = await nextEncode();
  await store.updateShot(projectId, shotId, { keepAmbience: true });
  await release(zeroGainEncode);
  assert.ok((await zeroGain).ref, "a zero-gain bed ignores per-clip opt-in");
});

test("explicit export geometry and finishing rate remain authoritative over changed project defaults", async () => {
  const { projectId } = await projectFixture("Export overrides");
  const options = { aspect: "16:9", enhance: true, enhanceFps: 32 };
  const pending = exportProject(projectId, options);
  await release(await nextEncode());
  const master = await nextEncode();
  // The caller's mutable object no longer owns metadata once export has read
  // its plan. Publication must report the finishing pass already performed.
  options.enhance = false;
  options.enhanceFps = 60;
  await editStoredFixture(projectId, project => { project.aspect = "9:16"; project.fps = 60; });
  await release(master);
  const result = await pending;
  const project = await store.getProject(projectId);
  assert.deepEqual(project.finalCut.ref, result.ref);
  assert.equal(project.finalCut.enhancedFps, 32);
  assert.equal(project.finalCut.enhanced, true);
  assert.match(master.args[master.args.indexOf("-filter_complex") + 1], /scale=1920:1080.*fps=32/);
});

test("a deleted project is not recreated by a late export completion", async () => {
  const { projectId } = await projectFixture("Deleted while exporting");
  const pending = exportProject(projectId).catch(error => error);
  const encode = await nextEncode();
  await store.deleteProject(projectId);
  await release(encode);
  assert.equal((await pending).status, 404);
  assert.equal(await store.getProject(projectId), null);
  assert.ok((await readFile(encode.destination)).length > 0);
});

test("legacy prior cuts keep their optional fields and original bytes while a new cut is exported", async () => {
  const { projectId, shotId, clip } = await projectFixture("Legacy master");
  const oldRef = { ...clip, filename: "legacy-master.mp4" };
  const oldPath = path.join(process.env.COMFY_OUTPUT_DIR, oldRef.subfolder, oldRef.filename);
  await writeFile(oldPath, "immutable legacy final cut");
  const legacy = { ref: oldRef, createdAt: "2026-08-01T12:00:00.000Z", enhanced: true, clipCount: 1 };
  await editStoredFixture(projectId, project => { project.finalCut = legacy; project.finalCutApproved = true; });
  const pending = exportProject(projectId);
  const encode = await nextEncode();
  assert.deepEqual((await store.getProject(projectId)).finalCut, legacy);
  await store.updateShot(projectId, shotId, { label: "A corrected label" });
  await release(encode);
  const result = await pending;
  const project = await store.getProject(projectId);
  assert.deepEqual(project.finalCut.ref, result.ref);
  assert.equal(project.finalCutApproved, false, "a new cut still needs its own approval");
  assert.equal(await readFile(oldPath, "utf8"), "immutable legacy final cut");
});

test("publication compares source after an earlier writer releases the store lock", async t => {
  const { projectId, shotId, clip } = await projectFixture("Store lock boundary");
  const source = projectExportSource(await store.getProject(projectId));
  const dbFile = path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json");
  const rename = fs.rename;
  let markHeld;
  const held = new Promise(resolve => { markHeld = resolve; });
  let unlock;
  const released = new Promise(resolve => { unlock = resolve; });
  let blocked = false;
  t.mock.method(fs, "rename", async (from, to) => {
    if (to === dbFile && !blocked) {
      blocked = true;
      markHeld();
      await released;
    }
    return rename(from, to);
  });
  const change = store.updateShot(projectId, shotId, { clipRunId: "writer-before-export" });
  await held;
  const commit = store.setProjectFinalCut(projectId, { ref: clip, enhanced: false, clipCount: 1 }, source);
  // The earlier write holds the lock but has not yet replaced db.json. A
  // pre-lock source check would incorrectly accept those still-old bytes.
  try { await delay(25); } finally { unlock(); }
  await change;
  assert.equal((await commit).outcome, "stale");
  assert.equal((await store.getProject(projectId)).finalCut ?? null, null);
});
