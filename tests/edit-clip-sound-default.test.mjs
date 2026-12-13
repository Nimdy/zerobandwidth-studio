/**
 * A NEW CUT STARTS EACH CLIP'S GENERATED SOUND MUTED, PRESENT ON A1, AND A SPOKEN LINE ON ITS OWN TRACK (owner decision
 * A, 2026-11-23: "Unreviewed generated sound defaults to muted in newly created master edits, while remaining available";
 * "Explicit voice lines ... remain governed by their own controls"). A clip's generated sound is unreviewed until the
 * artist keeps it in that cut, and that state is the A1 item's gain in the cut's history, so nothing new is stored.
 *
 * Held here: the cut from the plan through the real route boundary (`executeEditSequenceCommand`, probing real files),
 * song or not; a shot's own keep-under-the-song choice; a take that speaks its line on A5 · Dialogue at full level, once,
 * outside Mute all and Keep all and under no song's gain, and the master's own graph playing it over the song while the
 * generated sound stays out; Plan moved inserting a shot by the same rule; a take swap muting the new take's sound in the
 * same edit (a line moving to A5 instead); a cut saved before the rule never migrated; and the cut's CAS refusing a request
 * read before a shot's line started speaking. CPU only, real FFmpeg on synthetic takes, isolated data. No GPU.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { resolveFfmpeg, refToPath } from "@/lib/comfy/ffmpeg";
import { probeEditSequenceSource } from "@/lib/projects/edit-sequence-media";
import { editSequenceRenderFilter } from "@/lib/projects/edit-sequence-render";
import { applyEditSequenceCommand, planEditSequence, sampleEditSequence } from "@/lib/projects/edit-sequence";
import { editClipLines, editClipSoundBatch, editClipSounds, editPlanMoved, editPlanMovedBatch, editTakeSwapSoundWords, editTakeUpdateBatch, editTakeUpdates, editTransitionCommands } from "@/lib/projects/edit-sequence-updates";
import { editSequenceSourceCandidates } from "@/lib/projects/edit-sequence-authority";
import { addShot, commitProjectEditSequence, commitProjectTimelineEdits, createProject, getProjectReadOnly, setProjectSong, updateShot } from "@/lib/projects/store";
import { executeEditSequenceCommand, getEditSequenceReading } from "@/lib/projects/edit-sequence-server";
import { projectTimelineEditExpected } from "@/lib/projects/timeline-edit-authority";

const run = promisify(execFile), bin = await resolveFfmpeg();
const RATE = 48000, FPS = 24, TONES = [500, 1100, 1700], SONG = 3100, CLIP_LEVEL = 0.3, SONG_LEVEL = 0.2;

/** A one-second take: a picture and its own tone, lossless, as the editor probes a take. */
async function take(frequency) {
  const ref = { filename: `${randomUUID()}.mkv`, subfolder: "edit-clip-sound-default", type: "output" };
  await mkdir(path.dirname(refToPath(ref)), { recursive: true });
  const tone = `${CLIP_LEVEL}*sin(2*PI*${frequency}*t)`;
  await run(bin, ["-nostdin", "-n", "-f", "lavfi", "-i", `color=gray:s=64x36:r=${FPS}`, "-f", "lavfi", "-i", `aevalsrc=exprs='${tone}|${tone}':s=${RATE}:d=1`,
    "-frames:v", String(FPS), "-c:v", "ffv1", "-threads", "2", "-c:a", "pcm_s16le", "-shortest", refToPath(ref)]);
  return ref;
}
/** A three-second song of its own tone, attached as the project's song (or voiceover). */
async function attach(projectId, slot) {
  const ref = { filename: `song_${randomUUID().slice(0, 8)}-${slot}.wav`, subfolder: `songs/${projectId}`, type: "output" };
  await mkdir(path.dirname(refToPath(ref)), { recursive: true });
  const tone = `${SONG_LEVEL}*sin(2*PI*${SONG}*t)`;
  await run(bin, ["-nostdin", "-n", "-f", "lavfi", "-i", `aevalsrc=exprs='${tone}|${tone}':s=${RATE}:d=3`, "-c:a", "pcm_s16le", refToPath(ref)]);
  await setProjectSong(projectId, { ref, name: slot, durationSeconds: 3, source: "upload", attachedAt: "2026-11-23T00:00:00.000Z" }, slot);
}
/**
 * A film of one-second shots, each with a take of its own tone. `speaks`: its take was rendered with its line (the line
 * names the take's Run); `before`: it has a line its take was rendered before (the line names another Run).
 */
async function film(name, rows, { song = false, voiceover = false } = {}) {
  const project = await createProject({ name });
  const shots = [];
  for (const [n, row] of rows.entries()) {
    const shot = await addShot(project.id, { label: `Shot ${n + 1}`, prompt: "The artist's words." }), runId = randomUUID();
    await updateShot(project.id, shot.id, { clip: await take(TONES[n]), clipRunId: runId, durationSeconds: 1, status: "completed", stage: "done",
      ...(row.keepAmbience ? { keepAmbience: true } : {}),
      ...(row.speaks || row.before ? { voiceLine: { voiceId: randomUUID(), offsetSeconds: 0.3, priorLtxPackageId: null, runIds: [row.speaks ? runId : randomUUID()] } } : {}) });
    shots.push({ ...shot, runId });
  }
  if (song) await attach(project.id, "song");
  if (voiceover) await attach(project.id, "voiceover");
  const command = async (payload) => executeEditSequenceCommand(project.id, { expected: (await getEditSequenceReading(project.id)).expected, requestId: randomUUID(), ...payload });
  return { project, shots, command };
}
const onTrack = (sequence, trackId) => sequence.instances.filter((row) => row.trackId === trackId).sort((a, b) => a.startFrame - b.startFrame);
const trackOf = (sequence, id) => sequence.tracks.find((row) => row.id === id);

test("a cut from the plan puts every clip's generated sound on A1 muted, song or not; a shot's own keep-under-the-song starts kept; the other tracks are as before", async () => {
  /* No song: three clips, three A1 items, every one at gain 0, A1 itself at full level; no A5 in a cut without a line. */
  const plain = await film("Default muted", [{}, {}, {}]);
  const quiet = (await plain.command({ action: "create", from: "current-cut" })).sequence;
  assert.deepEqual(onTrack(quiet, "a1").map((row) => row.gain), [0, 0, 0], "each clip's generated sound starts muted");
  assert.deepEqual([...editClipSounds(quiet).values()].map((row) => row.state), ["muted", "muted", "muted"]);
  assert.deepEqual(onTrack(quiet, "a1").map((row) => row.linkedId), onTrack(quiet, "v1").map((row) => row.linkedId), "present, each linked to its picture");
  assert.deepEqual(quiet.tracks.filter((row) => row.kind === "audio").map((row) => [row.id, row.label, row.gain]),
    [["a1", "A1 · Clip sound", 1], ["a2", "A2 · Music", 1], ["a3", "A3 · Narration", 1], ["a4", "A4 · SFX", 1]], "a cut without a line keeps the tracks it always had");
  assert.equal(onTrack(quiet, "v1").every((row) => row.gain === 1), true, "the pictures are untouched");

  /* A song and a voiceover: every clip's sound is in the cut (a song used to leave it out), shot 2's own choice kept. */
  const bedded = await film("Default muted under a song", [{}, { keepAmbience: true }, {}], { song: true, voiceover: true });
  const sung = (await bedded.command({ action: "create", from: "current-cut" })).sequence;
  assert.deepEqual(onTrack(sung, "a1").map((row) => row.gain), [0, 1, 0], "all three present; the shot that asked to keep its sound under the song is kept");
  assert.equal(trackOf(sung, "a1").gain, 0.35, "A1 sits under the song at the song's ambience gain, as before");
  assert.deepEqual([onTrack(sung, "a2").map((row) => row.gain), onTrack(sung, "a3").map((row) => row.gain)], [[1], [1]], "the song on A2 and the voiceover on A3, at full level");
  assert.equal(trackOf(sung, "a5"), undefined);
});

test("a take that speaks its shot's line goes on A5 · Dialogue at full level, once, under no song's gain; Mute all and Keep all never reach it", async () => {
  /* Shot 1 speaks its line; shot 2 has no line; shot 3's take was rendered before its line, so its sound is generated. */
  const { project, shots, command } = await film("A line of its own", [{ speaks: true }, {}, { before: true }], { song: true });
  let sequence = (await command({ action: "create", from: "current-cut" })).sequence;
  assert.deepEqual(trackOf(sequence, "a5"), { id: "a5", kind: "audio", label: "A5 · Dialogue", order: 4, muted: false, solo: false, locked: false, gain: 1 });
  const [line] = onTrack(sequence, "a5"), picture = onTrack(sequence, "v1")[0];
  assert.equal(line.gain, 1, "the line plays at full level");
  assert.equal(line.linkedId, picture.linkedId, "linked to its picture");
  assert.deepEqual(onTrack(sequence, "a1").map((row) => sequence.sources.find((source) => source.id === row.sourceId).shotId), [shots[1].id, shots[2].id], "never placed twice: A1 holds the other two");
  assert.deepEqual(onTrack(sequence, "a1").map((row) => row.gain), [0, 0], "and a take rendered before its line is generated sound, muted");
  assert.deepEqual([...editClipLines(sequence).keys()], [shots[0].id]);
  assert.deepEqual([...editClipSounds(sequence).keys()], [shots[1].id, shots[2].id], "the line is not clip sound");
  /* Under the song A1 sits at 0.35; the line on A5 does not. */
  const heard = sampleEditSequence(planEditSequence(sequence), 12).audio.find((layer) => layer.instanceId === line.id);
  assert.equal(heard.gain, 1, "the line's level is its own and A5's, not A1's");

  /* Keep all and Mute all are every clip's sound: the line is in neither. */
  const keepAll = editClipSoundBatch(sequence, null, true);
  assert.deepEqual(keepAll.commands.map((row) => row.instanceId), onTrack(sequence, "a1").map((row) => row.id));
  sequence = (await command({ action: "commands", label: "Keep every clip's sound", commands: keepAll.commands })).sequence;
  const muteAll = editClipSoundBatch(sequence, null, false);
  assert.deepEqual(muteAll.commands.map((row) => row.instanceId), onTrack(sequence, "a1").map((row) => row.id));
  sequence = (await command({ action: "commands", label: "Mute every clip's sound", commands: muteAll.commands })).sequence;
  assert.deepEqual(onTrack(sequence, "a5").map((row) => row.gain), [1], "after Keep all and Mute all the line still plays");
  assert.match(editClipSoundBatch(sequence, [shots[0].id], false).refusal, /its line, on A5 · Dialogue/, "and a press for the line's shot says where its level is");
  assert.equal((await getProjectReadOnly(project.id)).editor.history.length, 3);
});

/** The `[outa]` of the master's own graph, as 32-bit float stereo, before any encoder. */
async function mixOf(sequence) {
  const plan = planEditSequence(sequence), indexes = new Map(sequence.sources.map((row, index) => [row.id, index]));
  const dir = await mkdtemp(path.join(os.tmpdir(), "zb-clip-sound-default-"));
  try {
    const script = path.join(dir, "graph.ffmpeg"), out = path.join(dir, "mix.f32");
    await writeFile(script, editSequenceRenderFilter(plan, indexes));
    await run(bin, ["-nostdin", "-v", "error", ...sequence.sources.flatMap((row) => ["-threads", "2", "-i", refToPath(row.ref)]), "-filter_complex_threads", "2",
      "-filter_complex_script", script, "-map", "[outv]", "-f", "null", "-", "-map", "[outa]", "-c:a", "pcm_f32le", "-f", "f32le", out]);
    const bytes = await readFile(out);
    return Float32Array.from({ length: bytes.length / 8 }, (_, n) => bytes.readFloatLE(n * 8));
  } finally { await rm(dir, { recursive: true, force: true }); }
}
/** How loud one frequency is over the middle half second of shot `index` (Goertzel): a sine of amplitude A reads A. */
function level(samples, index, frequency) {
  const from = index * RATE + RATE / 4, to = index * RATE + (3 * RATE) / 4, k = 2 * Math.cos(2 * Math.PI * frequency / RATE);
  let s1 = 0, s2 = 0;
  for (let n = from; n < to; n++) { const s0 = samples[n] + k * s1 - s2; s2 = s1; s1 = s0; }
  return 2 * Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - k * s1 * s2)) / (to - from);
}

test("the master's own graph plays the spoken line at full level over the song, and leaves the generated sound out", async () => {
  const { command } = await film("A line over the song", [{ speaks: true }, {}, {}], { song: true });
  const mix = await mixOf((await command({ action: "create", from: "current-cut" })).sequence);
  assert.ok(Math.abs(level(mix, 0, TONES[0]) - CLIP_LEVEL) < 0.005, `the line at its own full level (${level(mix, 0, TONES[0]).toFixed(4)}), not at A1's 0.35`);
  for (const n of [1, 2]) assert.ok(level(mix, n, TONES[n]) < 1e-4, `shot ${n + 1}'s generated sound is out of the master (${level(mix, n, TONES[n]).toExponential(2)})`);
  for (const n of [0, 1, 2]) assert.ok(Math.abs(level(mix, n, SONG) - SONG_LEVEL) < 0.005, `the song plays under shot ${n + 1}`);
});

/*
 * A FRAME CUT'S SOUND JOIN COMES INTO THE CUT ONLY WHERE THE SOUND BEFORE IT MEETS IT. A line on A5 leaves A1 a gap where
 * its shot is, and the cut refuses a join with nothing to meet ("missing-handles"), so carrying the join across the gap
 * would refuse the whole cut from the plan for a project whose frame cuts dissolve sound into a speaking shot's neighbour.
 */
test("a cut from the plan keeps a frame cut's sound join where the sound before it meets it, and makes the cut without it across a line's gap on A1", async () => {
  const framed = async (name, rows) => {
    const { project, shots, command } = await film(name, rows);
    const current = await getProjectReadOnly(project.id), bin = editSequenceSourceCandidates(current);
    const takes = await Promise.all(shots.map((shot) => probeEditSequenceSource(bin.find((row) => row.shotId === shot.id), randomUUID())));
    /* Each take from frame 6 to its end; shot three's sound dissolves in from shot two's over 4 frames. */
    const edits = takes.map((row, n) => ({ shotId: shots[n].id, edit: { version: 1, source: { ref: row.ref, clipRunId: row.clipRunId, sha256: row.sha256, byteLength: row.byteLength,
      frameCount: row.frameCount, fpsNumerator: row.fpsNumerator, fpsDenominator: row.fpsDenominator }, inFrame: 6, outFrame: row.frameCount, holdFrames: 0, outputFps: FPS,
      ...(n === 2 ? { audioOverlapFrames: 4 } : {}) } }));
    assert.equal((await commitProjectTimelineEdits(project.id, projectTimelineEditExpected(current), edits, { version: 1, fps: FPS })).outcome, "saved");
    return (await command({ action: "create", from: "current-cut" })).sequence;
  };
  const plain = await framed("A sound join kept", [{}, {}, {}]);
  assert.deepEqual(onTrack(plain, "a1").map((row) => row.overlapFrames ?? 0), [0, 0, 4], "with no line the sounds meet on A1, and shot three's join is the frame cut's");
  const spoken = await framed("A sound join across a line", [{}, { speaks: true }, {}]);
  assert.deepEqual(onTrack(spoken, "a5").map((row) => [row.startFrame, row.gain]), [[onTrack(spoken, "v1")[1].startFrame, 1]], "shot two's line on A5");
  assert.deepEqual(onTrack(spoken, "a1").map((row) => row.overlapFrames ?? 0), [0, 0], "shot three's sound meets nothing on A1, so it starts with a cut, and the cut is made");
});

/* ─────────────────────────── the same rule where the cut takes in a shot or a take later ─────────────────────────── */

const HASH = "a".repeat(64);
const ref = (name) => ({ filename: `${name}.mp4`, subfolder: "default", type: "output" });
const source = (id, shotId, run, patch = {}) => ({ id, label: `${shotId} · ${run}`, kind: "video", shotId, hasAudio: true, ref: ref(run), clipRunId: run,
  sha256: HASH, byteLength: 100, frameCount: 48, fpsNumerator: 24, fpsDenominator: 1, ...patch });
const track = (id, kind, order, label = id) => ({ id, kind, label, order, muted: false, solo: false, locked: false, gain: 1 });
const clip = (id, sourceId, trackId, startFrame, patch = {}) => ({ id, sourceId, trackId, startFrame, inFrame: 0, outFrame: 48, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1, ...patch });
const candidate = (shotId, run) => ({ key: `${shotId}-${run}`.padEnd(64, "0").slice(0, 64), label: `${shotId} take ${run}`, kind: "video", shotId, takeRunId: run, ref: ref(run) });
const LINE = (runIds) => ({ voiceId: "0b8c1f7e-9d3a-4c2b-8e5f-1a2b3c4d5e6f", offsetSeconds: 0.3, priorLtxPackageId: null, runIds });
/** A cut made before A5: a picture and its kept sound for shot one, a picture for shot two, the cut's four sound tracks. */
const cut = (patch = {}) => ({ version: 1, id: "seq", name: "Cut", fps: 24, width: 1920, height: 1080,
  sources: [source("s1", "one", "r1"), source("s2", "two", "r2")],
  tracks: [track("v1", "video", 0), track("a1", "audio", 0), track("a2", "audio", 1), track("a3", "audio", 2), track("a4", "audio", 3)],
  instances: [clip("i1", "s1", "v1", 0, { linkedId: "g1" }), clip("i1s", "s1", "a1", 0, { linkedId: "g1" }), clip("i2", "s2", "v1", 48)], ...patch });
const plannedShot = (id, index, run, patch = {}) => ({ id, index, label: `Shot ${index}`, clip: ref(run), clipRunId: run, ...patch });

test("Plan moved inserts a shot's sound as a new cut places it: generated sound on A1 muted, a kept choice kept, a line on A5 with the track added", () => {
  const withNew = (shot, hasAudio = true) => {
    const sequence = cut({ sources: [...cut().sources, source("sn", "new", "rn", { hasAudio })] });
    const shots = [plannedShot("one", 1, "r1"), plannedShot("two", 2, "r2"), shot];
    const moved = editPlanMoved(shots, sequence, planEditSequence(sequence), [candidate("one", "r1"), candidate("two", "r2"), candidate("new", "rn")]);
    let ids = 0;
    const commands = editPlanMovedBatch(sequence, moved, { reorder: false, insert: ["new"], lift: [] }, () => `id-${++ids}`);
    return { commands, applied: commands.reduce(applyEditSequenceCommand, sequence) };
  };
  const sound = (applied) => applied.instances.filter((row) => row.sourceId === "sn" && applied.tracks.find((t) => t.id === row.trackId).kind === "audio");
  const generated = withNew(plannedShot("new", 3, "rn"));
  assert.deepEqual(sound(generated.applied).map((row) => [row.trackId, row.gain]), [["a1", 0]], "generated sound comes in on A1, muted");
  assert.equal(generated.applied.tracks.some((row) => row.id === "a5"), false);
  assert.deepEqual(sound(withNew(plannedShot("new", 3, "rn", { keepAmbience: true })).applied).map((row) => [row.trackId, row.gain]), [["a1", 1]], "the shot's own keep stands");
  const spoken = withNew(plannedShot("new", 3, "rn", { voiceLine: LINE(["rn"]) }));
  assert.equal(spoken.commands[0].kind, "add-track", "A5 arrives in the same edit as its first line");
  assert.deepEqual(spoken.applied.tracks.find((row) => row.id === "a5"), { id: "a5", kind: "audio", label: "A5 · Dialogue", order: 4, muted: false, solo: false, locked: false, gain: 1 });
  assert.deepEqual(sound(spoken.applied).map((row) => [row.trackId, row.gain]), [["a5", 1]], "the line on A5 at full level, and nowhere else");
  assert.deepEqual(sound(withNew(plannedShot("new", 3, "rn"), false).applied), [], "a take with no sound places none");
});

test("a take swap mutes the new take's sound in the same edit and says so; a take that speaks the line moves to A5 at full level, and back to A1 muted when swapped away", () => {
  const frozen = cut({ sources: [...cut().sources, source("s1b", "one", "r1-new", { frameCount: 36 })] });
  const candidates = [candidate("one", "r1"), candidate("one", "r1-new"), candidate("two", "r2")];
  const swap = (sequence, shot) => {
    const updates = editTakeUpdates([shot, plannedShot("two", 2, "r2")], sequence, candidates);
    const batch = editTakeUpdateBatch(sequence, updates, "ripple", () => "unused");
    return { batch, applied: batch.commands.reduce(applyEditSequenceCommand, sequence) };
  };
  /* The kept sound of the old take (gain 1) would play the new take's unheard sound at full level: it comes in muted. */
  const plain = swap(frozen, plannedShot("one", 1, "r1-new"));
  assert.deepEqual(plain.batch.commands, [{ kind: "swap-source", instanceId: "i1", sourceId: "s1b", fit: "ripple", linked: true }, { kind: "update", instanceId: "i1s", patch: { gain: 0 } }]);
  assert.deepEqual(plain.batch.sound, { muted: 1, lines: 0 });
  assert.equal(editTakeSwapSoundWords(plain.batch.sound), "its new sound muted until you keep it");
  assert.deepEqual(["sourceId", "trackId", "gain"].map((key) => plain.applied.instances.find((row) => row.id === "i1s")[key]), ["s1b", "a1", 0]);
  assert.equal(editClipSounds(plain.applied).get("one").state, "muted", "and the cut reads it as muted, one Keep from playing");

  /* A take rendered with the shot's line: its sound is the line, so it moves to A5 (added in the same edit) and plays. */
  const muted = cut({ sources: frozen.sources, instances: frozen.instances.map((row) => row.id === "i1s" ? { ...row, gain: 0, overlapFrames: 0 } : row) });
  const spoken = swap(muted, plannedShot("one", 1, "r1-new", { voiceLine: LINE(["r1-new"]) }));
  assert.deepEqual(spoken.batch.commands.map((row) => row.kind), ["add-track", "move", "swap-source", "update"]);
  assert.deepEqual(spoken.batch.sound, { muted: 0, lines: 1 });
  assert.deepEqual(["sourceId", "trackId", "gain"].map((key) => spoken.applied.instances.find((row) => row.id === "i1s")[key]), ["s1b", "a5", 1]);
  assert.deepEqual([...editClipLines(spoken.applied).keys()], ["one"]);
  /* Swapped back to a take that does not speak it: generated sound again, so back on A1 and muted. */
  const back = editTakeUpdateBatch(spoken.applied, editTakeUpdates([plannedShot("one", 1, "r1"), plannedShot("two", 2, "r2")], spoken.applied, candidates), "ripple", () => "unused");
  const returned = back.commands.reduce(applyEditSequenceCommand, spoken.applied);
  assert.deepEqual(["sourceId", "trackId", "gain"].map((key) => returned.instances.find((row) => row.id === "i1s")[key]), ["s1", "a1", 0]);
});

/*
 * A DISSOLVE DOES NOT SURVIVE ITS OUTGOING SOUND LEAVING THE TRACK. The inspector's dissolve with Link on joins a shot's
 * sound into the sound before it on the same track (`editTransitionCommands`), and the cut refuses a join with nothing
 * meeting it ("missing-handles"). So when a swap moves a sound to A5 (or a line back to A1), or Plan moved puts a line on
 * A5 where A1 gets nothing, the sound that dissolved in from it is a cut in the same edit, and the edit applies; the
 * picture keeps its dissolve. Without that, the whole swap or insert was refused in the cut's words.
 */
const at = (sequence, id) => sequence.instances.find((row) => row.id === id);
/** The inspector's dissolve into shot three's picture over 12 frames, Link on: its sound dissolves with it. */
function dissolveIntoThree(sequence) {
  const joined = editTransitionCommands(planEditSequence(sequence), "p3", "dissolve", 12, true).reduce(applyEditSequenceCommand, sequence);
  assert.deepEqual(joined.instances.filter((row) => row.overlapFrames).map((row) => [row.id, row.overlapFrames]), [["p3", 12], ["n3", 12]], "the fixture dissolves picture and sound");
  return joined;
}
/** Shots one, two and three, 48, 48 and 36 frames, three dissolving in from two; `lines`: two's and three's sound are lines on A5. */
function dissolving({ sources, lines = false }) {
  const sound = lines ? "a5" : "a1";
  return dissolveIntoThree(cut({ sources, tracks: [...cut().tracks, ...(lines ? [track("a5", "audio", 4, "A5 · Dialogue")] : [])],
    instances: [clip("p1", "s1", "v1", 0, { linkedId: "g1" }), clip("n1", "s1", "a1", 0, { linkedId: "g1", gain: 0 }),
      clip("p2", sources[1].id, "v1", 48, { linkedId: "g2" }), clip("n2", sources[1].id, sound, 48, { linkedId: "g2", gain: lines ? 1 : 0 }),
      clip("p3", "s3", "v1", 96, { inFrame: 12, linkedId: "g3" }), clip("n3", "s3", sound, 96, { inFrame: 12, linkedId: "g3", gain: lines ? 1 : 0 })] }));
}

test("a swap that sends a sound to A5, or a line back to A1, cuts the dissolve the next sound made into it there, so the edit applies", () => {
  const candidates = [candidate("one", "r1"), candidate("two", "r2"), candidate("two", "r2-line"), candidate("three", "r3")];
  const swap = (sequence, two) => {
    const batch = editTakeUpdateBatch(sequence, editTakeUpdates([plannedShot("one", 1, "r1"), two, plannedShot("three", 3, "r3")], sequence, candidates), "ripple", () => "unused");
    return { batch, applied: batch.commands.reduce(applyEditSequenceCommand, sequence) };
  };
  const sources = [source("s1", "one", "r1"), source("s2", "two", "r2"), source("s3", "three", "r3"), source("s2b", "two", "r2-line")];
  /* Shot two's new take speaks its line: its sound goes to A5, and on A1 shot three's sound has nothing to dissolve from. */
  const spoken = swap(dissolving({ sources }), plannedShot("two", 2, "r2-line", { voiceLine: LINE(["r2-line"]) }));
  assert.deepEqual(["trackId", "sourceId", "gain"].map((key) => at(spoken.applied, "n2")[key]), ["a5", "s2b", 1], "the line on A5 at full level");
  assert.deepEqual([at(spoken.applied, "n3").trackId, at(spoken.applied, "n3").overlapFrames ?? 0], ["a1", 0], "shot three's sound starts with a cut on A1");
  assert.equal(at(spoken.applied, "p3").overlapFrames, 12, "the picture keeps its dissolve");
  assert.deepEqual(spoken.batch.commands.slice(0, 3), [{ kind: "add-track", track: spoken.applied.tracks.find((row) => row.id === "a5") },
    { kind: "set-overlap", instanceId: "n3", frames: 0 }, { kind: "move", instanceId: "n2", startFrame: 48, trackId: "a5" }], "the cut comes before the move, in the same edit");
  /* Two lines dissolving on A5; shot two goes back to a take that does not speak it, so its sound returns to A1, muted. */
  const lines = [source("s1", "one", "r1"), source("s2b", "two", "r2-line"), source("s3", "three", "r3"), source("s2", "two", "r2")];
  const back = swap(dissolving({ sources: lines, lines: true }), plannedShot("two", 2, "r2", { voiceLine: LINE(["r2-line"]) }));
  assert.deepEqual(["trackId", "sourceId", "gain"].map((key) => at(back.applied, "n2")[key]), ["a1", "s2", 0], "generated sound again: on A1, muted");
  assert.deepEqual([at(back.applied, "n3").trackId, at(back.applied, "n3").overlapFrames ?? 0], ["a5", 0], "the next line starts with a cut on A5");
  assert.equal(at(back.applied, "p3").overlapFrames, 12);
});

test("Plan moved inserting a speaking shot where A1 dissolves cuts that dissolve, so the insert applies with its line on A5", () => {
  /* Shot three dissolves in from shot one, sound and all; the plan's new shot two, whose take speaks its line, goes between. */
  const joined = dissolveIntoThree(cut({ sources: [source("s1", "one", "r1"), source("s3", "three", "r3"), source("sn", "new", "rn")],
    instances: [clip("p1", "s1", "v1", 0, { linkedId: "g1" }), clip("n1", "s1", "a1", 0, { linkedId: "g1", gain: 0 }),
      clip("p3", "s3", "v1", 48, { inFrame: 12, linkedId: "g3" }), clip("n3", "s3", "a1", 48, { inFrame: 12, linkedId: "g3", gain: 0 })] }));
  const shots = [plannedShot("one", 1, "r1"), plannedShot("new", 2, "rn", { voiceLine: LINE(["rn"]) }), plannedShot("three", 3, "r3")];
  const moved = editPlanMoved(shots, joined, planEditSequence(joined), [candidate("one", "r1"), candidate("new", "rn"), candidate("three", "r3")]);
  let ids = 0;
  const commands = editPlanMovedBatch(joined, moved, { reorder: false, insert: ["new"], lift: [] }, () => `id-${++ids}`);
  const applied = commands.reduce(applyEditSequenceCommand, joined);
  assert.deepEqual(applied.instances.filter((row) => row.sourceId === "sn").map((row) => [row.trackId, row.startFrame, row.gain]), [["v1", 48, 1], ["a5", 48, 1]], "the line on A5 at full level");
  assert.deepEqual([at(applied, "n3").startFrame, at(applied, "n3").overlapFrames ?? 0], [96, 0], "shot three's sound, moved on, starts with a cut on A1");
  assert.equal(at(applied, "p3").overlapFrames, 12, "the picture dissolves in from the inserted shot");
});

test("a cut saved before the rule is never migrated: read back, and edited again, its clips' sound stays exactly as it was", async () => {
  const { project, shots, command } = await film("A cut from before", [{}, {}]);
  /* As the cut from the plan was made until 2026-11-23: each clip's sound on A1, linked, at gain 1. */
  const current = await getProjectReadOnly(project.id), bin = editSequenceSourceCandidates(current);
  const sources = await Promise.all(shots.map((shot) => probeEditSequenceSource(bin.find((row) => row.shotId === shot.id), randomUUID())));
  const instances = sources.flatMap((row, n) => [clip(`p${n}`, row.id, "v1", n * 24, { outFrame: 24, linkedId: `g${n}` }), clip(`s${n}`, row.id, "a1", n * 24, { outFrame: 24, linkedId: `g${n}` })]);
  const old = { version: 1, id: randomUUID(), name: "Old cut", fps: 24, width: 1920, height: 1088, sources,
    tracks: [track("v1", "video", 0, "V1 · Picture"), track("v2", "video", 1, "V2 · Overlay"), track("a1", "audio", 0, "A1 · Clip sound"), track("a2", "audio", 1, "A2 · Music"), track("a3", "audio", 2, "A3 · Narration")], instances };
  await commitProjectEditSequence({ projectId: project.id, expected: (await getEditSequenceReading(project.id)).expected, requestId: randomUUID(), payloadSha256: HASH,
    change: { action: "create", sequence: old }, recheckBytes: async () => {} });
  const saved = JSON.stringify((await getProjectReadOnly(project.id)).editor.history[0].sequence);
  const reading = await getEditSequenceReading(project.id);
  assert.equal(JSON.stringify(reading.sequence), saved, "reading it changes nothing");
  assert.deepEqual([...editClipSounds(reading.sequence).values()].map((row) => row.state), ["kept", "kept"], "its clips' sound is still kept");
  const renamed = await command({ action: "commands", label: "Rename", commands: [{ kind: "rename", name: "Old cut, renamed" }] });
  assert.deepEqual(renamed.sequence.instances, JSON.parse(saved).instances, "the next edit carries every gain as it was");
  assert.equal(JSON.stringify(renamed.editor.history[0].sequence), saved, "and its first history entry is byte for byte the saved one");
});

test("the cut's CAS covers a line: a request read before a shot's take started speaking its line is refused, so its sound is never misplaced", async () => {
  const { project, shots } = await film("A line arrives", [{}, {}]);
  const read = await getEditSequenceReading(project.id);
  /* The take was rendered with a line just now (its Run remembered by the line): the cut would place its sound on A5. */
  await updateShot(project.id, shots[0].id, { voiceLine: LINE([shots[0].runId]) });
  const now = await getEditSequenceReading(project.id);
  assert.notEqual(now.expected, read.expected, "whether a shot speaks its line is part of the cut's identity");
  await assert.rejects(executeEditSequenceCommand(project.id, { action: "create", from: "current-cut", expected: read.expected, requestId: randomUUID() }), /changed/);
  assert.equal((await getProjectReadOnly(project.id)).editor, undefined, "nothing was written");
  const created = await executeEditSequenceCommand(project.id, { action: "create", from: "current-cut", expected: now.expected, requestId: randomUUID() });
  assert.deepEqual(onTrack(created.sequence, "a5").map((row) => row.gain), [1]);
});
