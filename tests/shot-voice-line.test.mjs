/**
 * A SHOT THAT SPEAKS A LINE (2026-09-29, MEASURED_REFERENCE §8ck), followed from
 * the route that sets it to the track a Run hears and the export that plays it.
 *
 * Measured first: on the audio-to-video lane a supplied voice line drives the
 * mouth, and silence closes it. So a line is an INPUT, frozen per Run in the
 * song's place, and these hops are what can silently break that:
 *
 *   1. the route pins the lane, remembers the pin it replaced, gives it back;
 *   2. it refuses a line that ends past the take, a sample that is gone, and a
 *      machine that does not run the lane, storing nothing;
 *   3. while a shot speaks, a deaf lane and deleting the sample are refused;
 *   4. admission freezes the LINE, at its offset, with no song needed, and
 *      the line remembers the Run;
 *   5. a speaking shot on a deaf lane is refused at admission, never rendered
 *      without its words;
 *   6. the export treats only a clip from a Run that spoke the line as speaking.
 *
 * Lines and keyframes are real files made by the ffmpeg the Cockpit resolves,
 * under the isolated roots tests/setup.mjs gives every test.
 *
 * Break-tested 2026-09-29, one guard removed at a time and restored byte for
 * byte: the store's deaf-lane refusal and the sample-delete refusal fail the
 * third test; the admission's deaf-lane refusal fails the fifth; the line path,
 * the claim's Run memory, the offset delay, the padding and the claim-time
 * divergence each fail the fourth; the route's timing refusal fails the
 * second; and marking every clip as speaking fails the sixth.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { register } from "node:module";
import { mkProject, mkShot } from "./helpers.mjs";

register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);

const execFileP = promisify(execFile);
const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
const store = await import("@/lib/projects/store");
const voices = await import("@/lib/projects/voice-store");
const lineRoute = await import("@/app/api/projects/[projectId]/shots/[shotId]/voice-line/route");
const shotRoute = await import("@/app/api/projects/[projectId]/shots/[shotId]/route");
const voiceRoute = await import("@/app/api/voices/[id]/route");
const { enqueueRenderStageJob } = await import("@/lib/projects/render-job-server");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { resolveFfmpeg } = await import("@/lib/comfy/ffmpeg");
const { projectExportSource } = await import("@/lib/projects/export-source");
const { shotTakeSeconds, voiceLineSeconds } = await import("@/lib/projects/voice-line-server");
const { VOICE_LINE_DEFAULT_OFFSET_SECONDS, voiceLineTimingRefusal } = await import("@/lib/projects/voice-line");
const { parseLtxReferenceJobSnapshot, ltxReferenceAdmissionDivergence } = await import("@/lib/projects/ltx-reference-snapshot");

const DB_FILE = () => path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json");

async function withProfile(profileId, fn) {
  const previous = process.env.COCKPIT_HARDWARE_PROFILE;
  process.env.COCKPIT_HARDWARE_PROFILE = profileId;
  resetRuntimePolicyCache();
  try {
    return await fn();
  } finally {
    process.env.COCKPIT_HARDWARE_PROFILE = previous;
    resetRuntimePolicyCache();
  }
}

const request = (method, body) => new Request("http://sandbox/api/voice-line", {
  method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
const ctx = (projectId, shotId) => ({ params: Promise.resolve({ projectId, shotId }) });

/** A real WAV line: `seconds` of a 300 Hz tone, 48 kHz stereo, in the Voice Library. */
async function libraryLine(seconds, label = "a line") {
  const ref = { filename: `${randomUUID()}.wav`, subfolder: "audio/voices", type: "output" };
  const file = path.join(process.env.COMFY_OUTPUT_DIR, ref.subfolder, ref.filename);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await execFileP(await resolveFfmpeg(), [
    "-hide_banner", "-nostdin", "-loglevel", "error", "-y",
    "-f", "lavfi", "-i", "sine=frequency=300:sample_rate=48000", "-t", String(seconds), "-ac", "2", file,
  ], { timeout: 60_000 });
  const voice = await voices.createVoice({ characterId: randomUUID(), label, audio: ref, durationSec: seconds, text: label });
  return { voice, file, sha256: createHash("sha256").update(await fs.readFile(file)).digest("hex") };
}

async function stored(projectId, shotId) {
  const project = await store.getProject(projectId);
  return project.shots.find((shot) => shot.id === shotId);
}

test("on the Spark a line pins the shot to audio to video, remembers the pin it replaced, and gives it back", async () => {
  await withProfile("dgx-spark", async () => {
    const project = await store.createProject({ name: "Lines" });
    const shot = await store.addShot(project.id, { label: "she speaks", prompt: "a woman talks", durationSeconds: 5 });
    await store.updateShot(project.id, shot.id, { ltxPackageId: "ltx25-i2v-two-stage" });
    const { voice } = await libraryLine(2);

    const put = await lineRoute.PUT(request("PUT", { voiceId: voice.id }), ctx(project.id, shot.id));
    assert.equal(put.status, 200, await put.clone().text());
    const speaking = await stored(project.id, shot.id);
    assert.deepEqual(speaking.voiceLine, { voiceId: voice.id, offsetSeconds: 0.3, priorLtxPackageId: "ltx25-i2v-two-stage", runIds: [] });
    assert.equal(speaking.ltxPackageId, "ltx25-a2v", "only the audio-to-video lane hears a line");

    const removed = await lineRoute.DELETE(request("DELETE"), ctx(project.id, shot.id));
    assert.equal(removed.status, 200, await removed.clone().text());
    const quiet = await stored(project.id, shot.id);
    assert.equal(quiet.voiceLine, null);
    assert.equal(quiet.ltxPackageId, "ltx25-i2v-two-stage", "the shot gets back the lane it had");
  });
});

test("a line that ends past the take, a sample that is gone, and a machine without the lane are refused, and nothing is stored", async () => {
  const project = await withProfile("dgx-spark", () => store.createProject({ name: "Refusals" }));
  const shot = await withProfile("dgx-spark", () => store.addShot(project.id, { label: "short", prompt: "a woman talks", durationSeconds: 2 }));
  const { voice } = await libraryLine(2);
  const before = await fs.readFile(DB_FILE(), "utf8");
  // The byte probe's final decoded progress timestamp depends on FFmpeg's
  // packet reporting; it must not be replaced by the library's rounded 2 s.
  const measuredLineSeconds = await voiceLineSeconds(voice);
  assert.ok(measuredLineSeconds + VOICE_LINE_DEFAULT_OFFSET_SECONDS > shotTakeSeconds(shot),
    "the actual sample must measure as an overrun, not an unreadable/zero-length refusal");
  const expectedRefusal = voiceLineTimingRefusal({
    shotLabel: shot.label,
    offsetSeconds: VOICE_LINE_DEFAULT_OFFSET_SECONDS,
    lineSeconds: measuredLineSeconds,
    takeSeconds: shotTakeSeconds(shot),
  });
  assert.ok(expectedRefusal, "the real sample overruns this take at the default offset");
  await withProfile("dgx-spark", async () => {
    /* The graph renders 49 frames at 24 fps; the measured sample overruns it at the default start. */
    const long = await lineRoute.PUT(request("PUT", { voiceId: voice.id }), ctx(project.id, shot.id));
    assert.equal(long.status, 400);
    assert.equal((await long.json()).error, expectedRefusal);
    const gone = await lineRoute.PUT(request("PUT", { voiceId: randomUUID() }), ctx(project.id, shot.id));
    assert.equal(gone.status, 404);
  });
  await withProfile("rtx5090", async () => {
    const fits = await lineRoute.PUT(request("PUT", { voiceId: voice.id, offsetSeconds: 0 }), ctx(project.id, shot.id));
    assert.equal(fits.status, 409, "the lane is the Spark's; the 5090 refuses the pin with its own sentence");
    assert.match((await fits.json()).error, /DGX Spark/);
  });
  assert.equal(await fs.readFile(DB_FILE(), "utf8"), before, "no refusal wrote the project");
});

test("while a shot speaks, a lane that cannot hear is refused, and so is deleting the line it speaks", async () => {
  await withProfile("dgx-spark", async () => {
    const project = await store.createProject({ name: "Speaking" });
    const shot = await store.addShot(project.id, { label: "she speaks", prompt: "a woman talks", durationSeconds: 5 });
    const { voice } = await libraryLine(2);
    assert.equal((await lineRoute.PUT(request("PUT", { voiceId: voice.id }), ctx(project.id, shot.id))).status, 200);
    const before = await fs.readFile(DB_FILE(), "utf8");

    const deaf = await shotRoute.PATCH(request("PATCH", { ltxPackageId: "ltx25-i2v-two-stage" }), ctx(project.id, shot.id));
    assert.equal(deaf.status, 409);
    assert.match((await deaf.json()).error, /speaks a line, and only the audio-to-video lane can hear one/);
    assert.equal(await fs.readFile(DB_FILE(), "utf8"), before, "the deaf lane was not stored");

    const deleted = await voiceRoute.DELETE(request("DELETE"), { params: Promise.resolve({ id: voice.id }) });
    assert.equal(deleted.status, 409);
    assert.match((await deleted.json()).error, /spoken by “she speaks”/);
    assert.ok(await voices.getVoice(voice.id), "the line is still in the library");

    assert.equal((await lineRoute.DELETE(request("DELETE"), ctx(project.id, shot.id))).status, 200);
    const freed = await voiceRoute.DELETE(request("DELETE"), { params: Promise.resolve({ id: voice.id }) });
    assert.equal(freed.status, 200, "with the line off the shot, the sample can go");
  });
});

/** A shot on the a2v lane with a real opening frame, written straight to the store. */
async function speakingShot(id, overrides) {
  const keyframe = { filename: `${id}.png`, subfolder: "keyframes", type: "output" };
  const file = path.join(process.env.COMFY_OUTPUT_DIR, keyframe.subfolder, keyframe.filename);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await execFileP(await resolveFfmpeg(), [
    "-hide_banner", "-nostdin", "-loglevel", "error", "-y",
    "-f", "lavfi", "-i", "color=c=gray:size=960x544", "-frames:v", "1", file,
  ], { timeout: 60_000 });
  const shot = {
    ...mkShot({ id: `${id}-shot`, prompt: "A woman talks to someone out of frame.", width: 960, height: 544, fps: 24, durationSeconds: 5 }),
    motionPrompt: "The woman talks to someone just out of frame, her lips shaping each word.",
    keyframe, keyframeRunId: null, ltxPackageId: "ltx25-a2v", motionEngine: "ltx",
    ...overrides,
  };
  const project = mkProject([shot], { id, slug: id, castPolicy: "none" });
  await fs.writeFile(DB_FILE(), JSON.stringify({ projects: [project], __itemsMigrated: true }));
  return { project, shot };
}

function jobPayload(projectId) {
  const row = cockpitDb().prepare("SELECT id, payload_json AS payload FROM cockpit_jobs WHERE project_id = ?").get(projectId);
  return row ? { id: row.id, payload: JSON.parse(row.payload) } : null;
}

/** A file's decoded length in seconds, counted in samples. */
async function seconds(file) {
  const { stdout } = await execFileP(await resolveFfmpeg(), ["-v", "error", "-i", file, "-ac", "1", "-ar", "16000", "-f", "f32le", "-"], { encoding: "buffer", maxBuffer: 1 << 24 });
  return stdout.byteLength / 4 / 16000;
}

/** RMS of a stretch of a file, decoded by ffmpeg to mono 16 kHz floats. */
async function rms(file, from, to) {
  const { stdout } = await execFileP(await resolveFfmpeg(), [
    "-v", "error", "-ss", String(from), "-to", String(to), "-i", file, "-ac", "1", "-ar", "16000", "-f", "f32le", "-",
  ], { encoding: "buffer", maxBuffer: 1 << 24 });
  const samples = new Float32Array(stdout.buffer, stdout.byteOffset, stdout.byteLength / 4);
  return Math.sqrt(samples.reduce((sum, x) => sum + x * x, 0) / Math.max(1, samples.length));
}

test("admission freezes the LINE in the song's place, at its offset and padded past the take, with no song at all, and the line remembers the Run", async () => {
  await withProfile("dgx-spark", async () => {
    const { voice, sha256 } = await libraryLine(2, "Zero, look at this.");
    const id = `line-${randomUUID().slice(0, 8)}`;
    const { project, shot } = await speakingShot(id, {
      voiceLine: { voiceId: voice.id, offsetSeconds: 1, priorLtxPackageId: null, runIds: [] },
    });
    assert.equal(project.song ?? null, null, "no song: the line path must not need one");
    await enqueueRenderStageJob({ projectId: project.id, shotId: shot.id, stage: "clip" }, { startGpuWorker() {} });

    const job = jobPayload(project.id);
    assert.ok(job, "a Run was admitted");
    const slice = job.payload.referenceSnapshot.audioSlice;
    assert.deepEqual(slice.line, { voiceId: voice.id, sha256, offsetSeconds: 1 }, "the snapshot names the SAMPLE by its own digest");
    assert.equal(slice.startSeconds, 0, "the offset is inside the composed track, so the slice starts at its top");
    assert.equal(slice.frozenSong.type, "input", "frozen per Run, like the song");

    const track = path.join(process.env.COMFY_INPUT_DIR, slice.frozenSong.subfolder ?? "", slice.frozenSong.filename);
    assert.equal(createHash("sha256").update(await fs.readFile(track)).digest("hex"), slice.identity.sha256);
    assert.ok(await rms(track, 0, 0.9) < 0.001, "silence before the line starts");
    /* lavfi's sine is 1/8 full scale: RMS 0.0625 measured on this exact composition, and exactly 0 either side of it. */
    assert.ok(await rms(track, 1.1, 2.9) > 0.03, "the line from its offset");
    assert.ok(await rms(track, 3.1, 5.4) < 0.001, "silence after it, through the end of the take and past it");
    /* An absent stretch also reads as silence, so the padding is held by the length itself: the take (121 frames, 5.04 s) and half a second. */
    assert.ok(Math.abs(await seconds(track) - (121 / 24 + 0.5)) < 0.01, "padded past the take, or the lane would invent the tail");

    const after = await stored(project.id, shot.id);
    assert.deepEqual(after.voiceLine.runIds, [job.id], "the claim remembered the Run that speaks the line");

    /* The durable snapshot round-trips the line, and a line whose slice does not start at 0 is refused outright. */
    const parsed = parseLtxReferenceJobSnapshot(job.payload.referenceSnapshot);
    assert.deepEqual(parsed?.audioSlice?.line, slice.line);
    const shifted = structuredClone(job.payload.referenceSnapshot);
    shifted.audioSlice.startSeconds = 1;
    assert.equal(parseLtxReferenceJobSnapshot(shifted), null);

    /* A line changed between the freeze and the claim is divergence, never claimed with the old track. */
    const changed = { ...after, voiceLine: { ...after.voiceLine, offsetSeconds: 2 } };
    assert.ok(ltxReferenceAdmissionDivergence(parsed, await store.getProject(project.id), changed).includes("the shot's line"));
  });
});

test("a speaking shot on a lane that cannot hear is refused at admission, never rendered without its words", async () => {
  await withProfile("dgx-spark", async () => {
    const { voice } = await libraryLine(2);
    const id = `deaf-${randomUUID().slice(0, 8)}`;
    const { project, shot } = await speakingShot(id, {
      ltxPackageId: "ltx25-i2v-two-stage",
      voiceLine: { voiceId: voice.id, offsetSeconds: 0.3, priorLtxPackageId: null, runIds: [] },
    });
    let workerStarts = 0;
    await assert.rejects(
      enqueueRenderStageJob({ projectId: project.id, shotId: shot.id, stage: "clip" }, { startGpuWorker() { workerStarts++; } }),
      (error) => error.status === 409 && /speaks a line, and its lane \(ltx25-i2v-two-stage\) cannot hear one/.test(error.message),
    );
    assert.equal(workerStarts, 0);
    assert.equal(jobPayload(project.id), null, "no Run was created");
  });
});

test("the export treats a clip as speaking only when it came from a Run that spoke this line", () => {
  const runId = randomUUID();
  const line = { voiceId: randomUUID(), offsetSeconds: 0.3, priorLtxPackageId: null, runIds: [runId] };
  const clip = { filename: "c.mp4", subfolder: "clips", type: "output" };
  const song = { ref: { filename: "s.wav", subfolder: "songs", type: "output" }, name: "s", durationSeconds: 60, sha256: "0".repeat(64), byteLength: 1 };
  const cut = (shot) => projectExportSource(mkProject([{ ...mkShot({ id: "a", durationSeconds: 5 }), clip, ...shot }], { song }))
    .plan.clips[0];
  assert.equal(cut({ clipRunId: runId, voiceLine: line }).speaks, true, "the Run that spoke it");
  assert.equal(Object.hasOwn(cut({ clipRunId: randomUUID(), voiceLine: line }), "speaks"), false, "a clip from before the line: its audio was invented");
  assert.equal(Object.hasOwn(cut({ clipRunId: runId, voiceLine: null }), "speaks"), false, "the line was taken off");
  assert.equal(Object.hasOwn(cut({ clipRunId: runId }), "speaks"), false, "a film with no lines writes no field at all");
});
