import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { readerOutput } from "./song-reading-fixture.mjs";

/**
 * THE SONG READING ROUTE, DRIVEN THROUGH THE REAL STORE.
 *
 * The analyser is replaced — and only the analyser. `COCKPIT_PYTHON` points at
 * a two-line shell script that counts its calls and prints what
 * `song_reader.py --json` prints; everything else is the real route, the real
 * server module, the real store in an isolated data directory, and a real song
 * file whose sha256 the server computes itself. The Python instrument has its
 * own self-test (`song-reading.test.mjs`); this file is about what the product
 * DOES with a reading:
 *
 *   1. refuses without a song, and while the song's file is missing
 *   2. reads, stores, and is idempotent per audio sha — the same bytes do not
 *      run the analyser again unless forced
 *   3. validates PATCH bodies and refuses corrections before a reading exists
 *   4. the artist's overrides SURVIVE a forced re-measurement of the same file
 *   5. a lock refuses re-reading and edits, and unlocking keeps the edits;
 *      asking again for the same bytes is not a re-read and is answered;
 *      locking alone keeps every correction it locks
 *   6. a malformed record on disk is ignored by GET, not thrown — and a LOCK
 *      over a record that became unreadable never strands the song
 *   7. the beat source reaches `projectBeatTimes`, and `null` restores the
 *      default precedence
 *   8. attaching a song reads NOTHING until H15 has passed
 */
const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "song-reading-"));
const dataDir = path.join(sandbox, "data");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
await fs.mkdir(dataDir, { recursive: true });

const calls = path.join(sandbox, "calls.log");
const canned = path.join(sandbox, "reading.json");
const fakePython = path.join(sandbox, "python");
await fs.writeFile(canned, JSON.stringify(readerOutput()));
await fs.writeFile(fakePython, `#!/bin/sh\necho "$@" >> "${calls}"\ncat "${canned}"\n`, { mode: 0o755 });
process.env.COCKPIT_PYTHON = fakePython;

const store = await import("@/lib/projects/store");
const route = await import("@/app/api/projects/[projectId]/song/reading/route");
const { projectBeatTimes } = await import("@/lib/projects/project-song");
const { OUTPUT_DIR } = await import("@/lib/comfy/comfy-io");

after(async () => {
  await fs.rm(sandbox, { recursive: true, force: true });
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.ZB_TEST_INGREDIENTS_DATA_DIR;
  delete process.env.COCKPIT_PYTHON;
});

const ctx = (projectId) => ({ params: Promise.resolve({ projectId }) });
const url = (projectId, query = "") => `http://local/api/projects/${projectId}/song/reading${query}`;
const call = async (verb, projectId, { body, query } = {}) => {
  const init = { method: verb };
  if (body !== undefined) {
    init.body = typeof body === "string" ? body : JSON.stringify(body);
    init.headers = { "Content-Type": "application/json" };
  }
  const response = await route[verb](new Request(url(projectId, query), init), ctx(projectId));
  return { status: response.status, body: await response.json() };
};
const analyserRuns = async () => (await fs.readFile(calls, "utf8").catch(() => "")).split("\n").filter(Boolean).length;

async function projectWithSong({ writeFile = true } = {}) {
  const project = await store.createProject({ name: `Reading ${randomUUID().slice(0, 8)}` });
  const ref = { filename: "song_1234abcd.mp3", subfolder: `songs/${project.id}`, type: "output" };
  if (writeFile) {
    await fs.mkdir(path.join(OUTPUT_DIR, ref.subfolder), { recursive: true });
    await fs.writeFile(path.join(OUTPUT_DIR, ref.subfolder, ref.filename), Buffer.from(`audio bytes ${project.id}`));
  }
  await store.setProjectSong(project.id, {
    ref, name: "Love Has a Shape", durationSeconds: 64.25, source: "radio",
    attachedAt: new Date().toISOString(),
    beatGrid: { version: 1, bpm: 100, offsetSeconds: 0 },
  });
  return store.getProject(project.id);
}

test("the reading refuses without a song, and while the song's file is missing", async () => {
  const bare = await store.createProject({ name: `No song ${randomUUID().slice(0, 8)}` });
  for (const verb of ["GET", "POST"]) {
    const response = await call(verb, bare.id);
    assert.equal(response.status, 409, `${verb} without a song`);
    assert.match(response.body.error, /Attach a song/);
  }
  const missing = await projectWithSong({ writeFile: false });
  const response = await call("POST", missing.id);
  assert.equal(response.status, 409);
  assert.match(response.body.error, /missing/);
  assert.equal(await analyserRuns(), 0, "nothing may be analysed without the file");
});

test("POST reads and stores; the same bytes are not read twice unless forced", async () => {
  const project = await projectWithSong();
  const before = await analyserRuns();
  const first = await call("POST", project.id);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.reused, false);
  assert.equal(await analyserRuns(), before + 1);
  assert.equal(first.body.reading.sections.length, 4);

  const stored = (await store.getProject(project.id)).song;
  const bytes = await fs.readFile(path.join(OUTPUT_DIR, stored.ref.subfolder, stored.ref.filename));
  const { createHash } = await import("node:crypto");
  assert.equal(stored.reading.identity.sha256, createHash("sha256").update(bytes).digest("hex"),
    "the reading is bound to the bytes it read, hashed by the server");
  assert.deepEqual(stored.beatGrid, { version: 1, bpm: 100, offsetSeconds: 0 },
    "reading must not touch the artist's typed grid");
  assert.equal(stored.beatSource, undefined, "reading must not change which beats the cut follows");

  const again = await call("POST", project.id);
  assert.equal(again.body.reused, true);
  assert.equal(await analyserRuns(), before + 1, "the same audio must not run the analyser again");

  const forced = await call("POST", project.id, { query: "?force=1" });
  assert.equal(forced.body.reused, false);
  assert.equal(await analyserRuns(), before + 2);
});

test("PATCH is validated, and corrections need a reading first", async () => {
  const project = await projectWithSong();
  const bad = [
    [undefined, 400, /Send JSON/],
    ["not json", 400, /Send JSON/],
    [{}, 400, /at least one/],
    [{ colour: "red" }, 400, /Unknown field "colour"/],
    [{ beatSource: "vibes" }, 400, /beatSource must be/],
    [{ overrides: { splits: [10] } }, 409, /Read the song before/],
    [{ beatSource: "reading" }, 409, /Read the song before cutting/],
  ];
  for (const [body, status, pattern] of bad) {
    const response = await call("PATCH", project.id, { body });
    assert.equal(response.status, status, JSON.stringify(body));
    assert.match(response.body.error, pattern);
  }
  await call("POST", project.id);
  for (const [body, pattern] of [
    [{ overrides: { tempoBpm: 150 } }, /measured octaves/],
    [{ overrides: { splits: [9999] } }, /inside the song/],
    [{ overrides: { nope: 1 } }, /Unknown override/],
  ]) {
    const response = await call("PATCH", project.id, { body });
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.match(response.body.error, pattern);
  }
  assert.equal((await store.getProject(project.id)).song.readingOverrides, undefined, "a refused PATCH writes nothing");
});

test("THE ARTIST'S CORRECTIONS SURVIVE A RE-MEASUREMENT of the same audio", async () => {
  const project = await projectWithSong();
  await call("POST", project.id);
  const patched = await call("PATCH", project.id, {
    body: { overrides: { merges: [32.25], splits: [48.3], labels: [{ at: 50, name: "Drop" }], tempoBpm: 240 } },
  });
  assert.equal(patched.status, 200, JSON.stringify(patched.body));
  const starts = (body) => body.reading.sections.map((s) => s.start);
  assert.deepEqual(starts(patched.body), [0, 16.25, 36.25, 48.25]);

  /* A new measurement replaces the record and leaves the artist's layer. */
  await fs.writeFile(canned, JSON.stringify(readerOutput({ warnings: ["re-measured"] })));
  const reread = await call("POST", project.id, { query: "?force=1" });
  assert.equal(reread.status, 200);
  assert.deepEqual(reread.body.reading.reading.warnings, ["re-measured"], "the measurement was replaced");
  assert.deepEqual(starts(reread.body), [0, 16.25, 36.25, 48.25], "the corrections still apply");
  assert.equal(reread.body.reading.sections[3].label, "Drop");
  assert.equal(reread.body.reading.bpm, 240);
  await fs.writeFile(canned, JSON.stringify(readerOutput()));

  /* And null clears the layer. */
  const cleared = await call("PATCH", project.id, { body: { overrides: null } });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.body.reading.sections.length, 4);
});

test("a LOCKED reading refuses re-reading and edits; unlocking keeps the edits", async () => {
  const project = await projectWithSong();
  await call("POST", project.id);
  const locked = await call("PATCH", project.id, { body: { overrides: { splits: [48.3], locked: true } } });
  assert.equal(locked.status, 200);
  assert.equal(locked.body.reading.locked, true);

  const runs = await analyserRuns();
  /* The same bytes, not forced: nothing would run, so the lock has nothing to
   * refuse and the stored reading is the answer. */
  const same = await call("POST", project.id);
  assert.equal(same.status, 200, JSON.stringify(same.body));
  assert.equal(same.body.reused, true);
  const reread = await call("POST", project.id, { query: "?force=1" });
  assert.equal(reread.status, 409);
  assert.match(reread.body.error, /locked/);
  assert.equal(await analyserRuns(), runs, "a locked reading must not be re-measured");
  for (const body of [{ overrides: { splits: [20] } }, { overrides: null }, { overrides: { locked: false, splits: [] } }]) {
    const response = await call("PATCH", project.id, { body });
    assert.equal(response.status, 409, JSON.stringify(body));
  }

  const unlocked = await call("PATCH", project.id, { body: { overrides: { locked: false } } });
  assert.equal(unlocked.status, 200);
  assert.equal(unlocked.body.reading.locked, false);
  assert.ok(unlocked.body.reading.sections.some((s) => s.start === 48.25), "unlocking must keep the split");
});

test("LOCKING ALONE keeps the corrections it locks", async () => {
  const project = await projectWithSong();
  await call("POST", project.id);
  await call("PATCH", project.id, { body: { overrides: { splits: [48.3], labels: [{ at: 50, name: "Drop" }] } } });
  const locked = await call("PATCH", project.id, { body: { overrides: { locked: true } } });
  assert.equal(locked.status, 200, JSON.stringify(locked.body));
  assert.equal(locked.body.reading.locked, true);
  assert.ok(locked.body.reading.sections.some((s) => s.start === 48.25), "the split must survive the lock");
  assert.equal(locked.body.reading.sections.at(-1).label, "Drop", "the label must survive the lock");
});

test("a LOCK over a record that became unreadable never strands the song", async () => {
  /*
   * Found in review: lock a reading, then let the stored record stop parsing
   * (a record-version bump does that to every older record). POST refused
   * "locked", forced or not; PATCH refused "read the song first" for both the
   * unlock and the clear; the only way out was re-attaching the song, which
   * throws away the typed grid and the measured beats.
   */
  const project = await projectWithSong();
  await call("POST", project.id);
  await call("PATCH", project.id, { body: { overrides: { splits: [48.3], locked: true } } });
  const damage = async () => {
    const song = (await store.getProject(project.id)).song;
    await store.setProjectSong(project.id, { ...song, reading: { ...song.reading, version: 2 } });
  };
  await damage();
  assert.equal((await call("GET", project.id)).body.reading, null);

  const unlocked = await call("PATCH", project.id, { body: { overrides: { locked: false } } });
  assert.equal(unlocked.status, 200, JSON.stringify(unlocked.body));
  assert.equal((await store.getProject(project.id)).song.readingOverrides.locked, false,
    "unlocking without a reading keeps the corrections and lifts the lock");
  const cleared = await call("PATCH", project.id, { body: { overrides: null } });
  assert.equal(cleared.status, 200, JSON.stringify(cleared.body));
  assert.equal((await store.getProject(project.id)).song.readingOverrides, undefined);
  assert.equal((await call("PATCH", project.id, { body: { overrides: { splits: [20] } } })).status, 409,
    "corrections still need a reading to be checked against");

  /* And a locked layer over an unreadable record does not block re-reading. */
  await call("POST", project.id, { query: "?force=1" });
  await call("PATCH", project.id, { body: { overrides: { locked: true } } });
  await damage();
  const reread = await call("POST", project.id);
  assert.equal(reread.status, 200, JSON.stringify(reread.body));
  assert.equal(reread.body.reused, false);
  assert.ok(reread.body.reading, "the song is read again");
});

test("ATTACHING A SONG READS NOTHING until H15 has passed", async () => {
  /*
   * Owner decision D3 is that the reader will run on attach; §5.9 holds that
   * back until H15. The attach path already calls the reader through one
   * switch, so this holds the switch AND what it does: a real attach of a real
   * file, and the analyser stand-in never runs.
   */
  const { SONG_READER_RUNS_ON_ATTACH } = await import("@/lib/projects/song-reading-server");
  assert.equal(SONG_READER_RUNS_ON_ATTACH, false,
    "the reader may run on attach only after H15 (five labelled songs, two by ear) has passed");
  const songServer = await import("@/lib/projects/project-song-server");
  const { saveOutputFile } = await import("@/lib/comfy/comfy-io");
  const project = await store.createProject({ name: `Attach ${randomUUID().slice(0, 8)}` });
  const before = await analyserRuns();
  const attached = await songServer.attachProjectSongFromUpload(project.id, {
    name: "bed.mp3", bytes: new Uint8Array([73, 68, 51, 4, 0, 0, 1, 2, 3]),
  }, {
    saveFile: saveOutputFile,
    removeFile: async (ref) => songServer.removeOwnedSongFile(ref),
    measureSeconds: async () => 64.25,
    readRadioTrack: async () => null,
    newId: () => randomUUID().slice(0, 8),
    now: () => new Date().toISOString(),
  });
  assert.equal(attached.outcome, "attached", JSON.stringify(attached));
  /* The on-attach read would run in the background; give it time to. */
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.equal(await analyserRuns(), before, "attaching must not run the song reader");
  assert.equal((await store.getProject(project.id)).song.reading, undefined);
});

test("a malformed reading on disk is ignored by GET, not thrown", async () => {
  const project = await projectWithSong();
  const song = (await store.getProject(project.id)).song;
  await store.setProjectSong(project.id, { ...song, reading: { version: 1, beats: ["nope"] } });
  const response = await call("GET", project.id);
  assert.equal(response.status, 200);
  assert.equal(response.body.reading, null);
});

test("the beat source reaches the cut, and null restores the default precedence", async () => {
  const project = await projectWithSong();
  await call("POST", project.id);
  const typed = projectBeatTimes(await store.getProject(project.id));
  assert.ok(Math.abs(typed[1] - 0.6) < 1e-9, "with no beatSource the typed 100 BPM grid is used, as before");

  const chosen = await call("PATCH", project.id, { body: { beatSource: "reading" } });
  assert.equal(chosen.status, 200);
  assert.equal(chosen.body.beatSource, "reading");
  const reading = projectBeatTimes(await store.getProject(project.id));
  assert.equal(reading[0], 0.25);
  assert.ok(Math.abs(reading[1] - 0.75) < 1e-9, "the reading's 120 BPM from 0.25 s");

  const reset = await call("PATCH", project.id, { body: { beatSource: null } });
  assert.equal(reset.status, 200);
  assert.equal((await store.getProject(project.id)).song.beatSource, undefined);
  assert.deepEqual(projectBeatTimes(await store.getProject(project.id)), typed);
});
