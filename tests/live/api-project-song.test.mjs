/**
 * The project song, against the running server.
 *
 * NOTHING HERE QUEUES A RENDER. Attaching a song is CPU work: the route copies
 * the file under the project and has ffmpeg decode it once for the duration.
 * The tone below is generated locally with the same ffmpeg the app resolves,
 * so this test depends on no file the repo does not ship. The radio-shelf
 * half needs one track on the shelf and says so loudly when there is none.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  BASE,
  api,
  post,
  patch,
  del,
  createLiveProject,
  createLiveShot,
  cleanupLiveProjects,
  deleteLiveProject,
  getProject,
  requireStack,
} from "./harness.mjs";

const { resolveFfmpeg } = await import("@/lib/comfy/ffmpeg");
const execFileP = promisify(execFile);

const created = [];
const track = (project) => (created.push(project.id), project);
const scratch = await fs.mkdtemp(path.join(os.tmpdir(), "zb-live-song-"));

after(async () => {
  for (const id of created) await deleteLiveProject(id);
  await cleanupLiveProjects();
  await fs.rm(scratch, { recursive: true, force: true });
});

async function toneWav(seconds) {
  const file = path.join(scratch, `live-tone-${seconds}s.wav`);
  await execFileP(await resolveFfmpeg(), [
    "-y", "-hide_banner", "-loglevel", "error",
    "-f", "lavfi", "-i", `sine=frequency=440:duration=${seconds}`,
    "-ac", "1", "-ar", "22050", file,
  ]);
  return file;
}

function viewPath(ref) {
  const q = new URLSearchParams({
    filename: ref.filename,
    subfolder: ref.subfolder ?? "",
    type: ref.type ?? "output",
  });
  return `/api/comfy/view?${q}`;
}

async function uploadSong(projectId, file) {
  const form = new FormData();
  form.append("audio", new Blob([await fs.readFile(file)], { type: "audio/wav" }), path.basename(file));
  const res = await fetch(`${BASE}/api/projects/${projectId}/song`, { method: "POST", body: form });
  return { status: res.status, body: await res.json().catch(() => null) };
}

test("a song is uploaded, measured, served and detached", async () => {
  await requireStack();
  const project = track(await createLiveProject("song-upload"));

  const uploaded = await uploadSong(project.id, await toneWav(2));
  assert.equal(uploaded.status, 201, JSON.stringify(uploaded.body).slice(0, 300));
  const song = uploaded.body.project.song;
  assert.equal(song.source, "upload");
  assert.equal(song.name, "live-tone-2s");
  assert.ok(Math.abs(song.durationSeconds - 2) < 0.1, `measured ${song.durationSeconds}s, expected about 2s`);
  assert.equal(song.ref.subfolder, `songs/${project.id}`);
  assert.match(song.ref.filename, /^song_[0-9a-f-]+\.wav$/);

  assert.deepEqual((await getProject(project.id)).song, song, "the song survives a read");
  const served = await fetch(`${BASE}${viewPath(song.ref)}`);
  assert.equal(served.status, 200, "the copied file streams through the view route");
  assert.ok((await served.arrayBuffer()).byteLength > 1000);

  /* A decodable-looking name with no audio in it is refused, and nothing changes. */
  const junk = path.join(scratch, "junk.mp3");
  await fs.writeFile(junk, "this is not audio");
  const refused = await uploadSong(project.id, junk);
  assert.equal(refused.status, 400, JSON.stringify(refused.body));
  assert.match(refused.body.error, /could not decode/i);
  assert.deepEqual((await getProject(project.id)).song, song, "the refused upload replaced nothing");

  /* The ambience gain: one number on the song, refused outside 0..1. */
  const gained = await patch(`/api/projects/${project.id}/song`, { ambienceGain: 0.5 });
  assert.equal(gained.status, 200, JSON.stringify(gained.body).slice(0, 200));
  assert.equal(gained.body.project.song.ambienceGain, 0.5);
  assert.equal(gained.body.project.song.ref.filename, song.ref.filename, "the file is untouched");
  assert.equal((await patch(`/api/projects/${project.id}/song`, { ambienceGain: 1.5 })).status, 400);
  assert.equal((await patch(`/api/projects/${project.id}/song`, { gain: 0.5 })).status, 400);
  assert.equal((await getProject(project.id)).song.ambienceGain, 0.5);

  /* The per-shot opt-in is a plain shot edit. */
  const shot = await createLiveShot(project.id, { label: "kept", prompt: "a shot" });
  assert.equal(shot.keepAmbience, undefined, "off by default: ambience is never mixed without the opt-in");
  const kept = await patch(`/api/projects/${project.id}/shots/${shot.id}`, { keepAmbience: true });
  assert.equal(kept.status, 200, JSON.stringify(kept.body).slice(0, 200));
  assert.equal(kept.body.shot.keepAmbience, true);
  assert.equal((await patch(`/api/projects/${project.id}/shots/${shot.id}`, { keepAmbience: "yes" })).status, 400);

  const detached = await del(`/api/projects/${project.id}/song`);
  assert.equal(detached.status, 200);
  assert.equal(Object.hasOwn(detached.body.project, "song"), false);
  assert.equal(Object.hasOwn(await getProject(project.id), "song"), false);
  assert.equal((await fetch(`${BASE}${viewPath(song.ref)}`)).status, 404, "the project's copy is gone with it");
});

test("a radio shelf track becomes the project song, and a path trick does not", async () => {
  await requireStack();
  const project = track(await createLiveProject("song-radio"));

  const trick = await post(`/api/projects/${project.id}/song`, { radio: "../../.env" });
  assert.equal(trick.status, 404, "a path outside the shelf is simply not a track");
  const missing = await post(`/api/projects/${project.id}/song`, { radio: "No Such Track.mp3" });
  assert.equal(missing.status, 404);
  const malformed = await post(`/api/projects/${project.id}/song`, { song: "x" });
  assert.equal(malformed.status, 400);
  assert.equal(Object.hasOwn(await getProject(project.id), "song"), false, "none of those attached anything");

  const shelf = await api("/api/radio");
  assert.equal(shelf.status, 200);
  const first = shelf.body.tracks[0];
  assert.ok(
    first,
    "the radio shelf (public/ZeroBandwidth_Radio) is empty on this machine; drop one mp3 there to run this test",
  );
  assert.equal(typeof first.file, "string");

  const attached = await post(`/api/projects/${project.id}/song`, { radio: first.file });
  assert.equal(attached.status, 201, JSON.stringify(attached.body).slice(0, 300));
  const song = attached.body.project.song;
  assert.equal(song.source, "radio");
  assert.equal(song.name, first.title);
  assert.ok(song.durationSeconds > 1, `a shelf track is longer than a second: ${song.durationSeconds}`);
  assert.equal((await fetch(`${BASE}${viewPath(song.ref)}`)).status, 200);

  /* Attaching again replaces the copy: the old file is gone, the new one streams. */
  const again = await post(`/api/projects/${project.id}/song`, { radio: first.file });
  assert.equal(again.status, 201);
  assert.notEqual(again.body.project.song.ref.filename, song.ref.filename);
  assert.equal((await fetch(`${BASE}${viewPath(song.ref)}`)).status, 404, "the replaced copy is removed");
  assert.equal((await fetch(`${BASE}${viewPath(again.body.project.song.ref)}`)).status, 200);
});

test("a voiceover is uploaded to its own slot, leaves the song alone, and detaches on its own", async () => {
  await requireStack();
  const project = track(await createLiveProject("voiceover"));
  const song = await uploadSong(project.id, await toneWav(2));
  assert.equal(song.status, 201);

  const file = await toneWav(3);
  const form = new FormData();
  form.append("audio", new Blob([await fs.readFile(file)], { type: "audio/wav" }), "narration-take-1.wav");
  const res = await fetch(`${BASE}/api/projects/${project.id}/voiceover`, { method: "POST", body: form });
  const body = await res.json();
  assert.equal(res.status, 201, JSON.stringify(body).slice(0, 300));
  assert.equal(body.project.voiceover.name, "narration-take-1");
  assert.ok(Math.abs(body.project.voiceover.durationSeconds - 3) < 0.1, `measured ${body.project.voiceover.durationSeconds}s`);
  assert.match(body.project.voiceover.ref.filename, /^voice_/);
  assert.deepEqual(body.project.song, song.body.project.song, "the song is untouched");
  assert.equal((await fetch(`${BASE}${viewPath(body.project.voiceover.ref)}`)).status, 200, "it streams");

  const detached = await del(`/api/projects/${project.id}/voiceover`);
  assert.equal(detached.status, 200);
  assert.equal(Object.hasOwn(detached.body.project, "voiceover"), false);
  assert.deepEqual(detached.body.project.song, song.body.project.song, "detaching the voiceover leaves the song");
  assert.equal((await fetch(`${BASE}${viewPath(body.project.voiceover.ref)}`)).status, 404);
});
