/**
 * THE CUT AS INTERCHANGE (P8, spec §4.8): OTIO, FCPXML, FCP7 XML and a CMX3600 EDL written from one plan, each read back
 * by its own reader and compared with the plan frame for frame: every piece's lane, file, record In and Out, source In,
 * hold and retime, every dissolve, every title, and the scene, shot and Run ids. The checks are shown not to be vacuous
 * by moving one frame, dropping one hold and breaking the XML. Pure: no file, no ffmpeg, no GPU.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { planEditSequence } from "@/lib/projects/edit-sequence";
import {
  checkOtioShape, editEdl, editFcp7Xml, editFcpxml, editInterchangeDifferences, editInterchangeFiles, editInterchangeMediaName, editInterchangeNotes, editOtio,
  parseXml, readEditEdl, readEditFcp7Xml, readEditFcpxml, readEditOtio,
} from "@/lib/projects/edit-interchange";

const sha = (c) => c.repeat(64);
const source = (id, shotId, run, frames, c, patch = {}) => ({ id, label: `${shotId} take`, kind: "video", shotId, hasAudio: true, ref: { filename: `${id}.mp4`, subfolder: "clips", type: "output" },
  clipRunId: run, sha256: sha(c), byteLength: 1000 + frames, frameCount: frames, fpsNumerator: 24, fpsDenominator: 1, ...patch });
const SONG = { id: "sS", label: "Deep pulse", kind: "audio", shotId: null, hasAudio: true, ref: { filename: "song.wav", subfolder: "songs", type: "output" }, clipRunId: null,
  sha256: sha("d"), byteLength: 3840044, frameCount: 48000 * 20, fpsNumerator: 48000, fpsDenominator: 1 };
const track = (id, kind, label, order, patch = {}) => ({ id, kind, label, order, muted: false, solo: false, locked: false, gain: 1, ...patch });
const clip = (id, sourceId, trackId, startFrame, inFrame, outFrame, patch = {}) => ({ id, sourceId, trackId, startFrame, inFrame, outFrame, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1, ...patch });

/** A cut with everything P5–P7 can put in one: a hold, a dissolve out of it, a retime, a picture-in-picture on V2, linked
 *  sound, a song that ducks under a voice track whose two pieces crossfade, and three titles (the last one past the
 *  pictures, so it lengthens the cut). */
function fixture() {
  const sequence = { version: 1, id: "cut-1", name: "First cut", fps: 24, width: 1920, height: 1080,
    sources: [source("sA", "shot-1", "run-a", 121, "a"), source("sB", "shot-2", "run-b", 145, "b"), source("sC", "shot-3", "run-c", 97, "c"), SONG],
    tracks: [track("v1", "video", "V1 · Picture", 0), track("v2", "video", "V2 · Overlay", 1), track("a1", "audio", "A1 · Ambience", 0),
      track("a2", "audio", "A2 · Music", 1, { duck: { by: ["a3"], gain: 0.25, rampFrames: 6 } }), track("a3", "audio", "A3 · Narration", 2)],
    instances: [
      clip("i1", "sA", "v1", 0, 10, 58, { holdFrames: 12, linkedId: "g1" }),
      clip("i2", "sB", "v1", 60, 30, 90, { overlapFrames: 6, linkedId: "g2" }),
      clip("i3", "sC", "v1", 120, 0, 24, { retimeRepeat: 2 }),
      clip("i4", "sC", "v2", 20, 40, 64, { transform: { x: 1200, y: 60, width: 640, height: 360 }, opacity: 0.8 }),
      clip("i1s", "sA", "a1", 0, 10, 58, { linkedId: "g1" }),
      clip("i2s", "sB", "a1", 60, 30, 90, { linkedId: "g2" }),
      clip("m1", "sS", "a2", 0, 0, 48000 * 7),
      clip("n1", "sS", "a3", 130, 0, 96000),
      clip("n2", "sS", "a3", 178, 192000, 240000, { overlapFrames: 12 }),
    ],
    titles: [
      { id: "t1", kind: "title", trackId: "v2", text: "Deep Core", startFrame: 0, durationFrames: 48, color: "#FFFFFF" },
      { id: "t2", kind: "lower-third", trackId: "v2", text: "Bandwidth\nsignal room", startFrame: 70, durationFrames: 40, color: "#FFCC00", background: "#000000" },
      { id: "t3", kind: "end-card", trackId: "v2", text: "The end & after <then>", startFrame: 178, durationFrames: 24, color: "#FFFFFF" },
    ] };
  const plan = planEditSequence(sequence);
  const ids = { "shot-1": [1, 1, "t2", "scene-a"], "shot-2": [1, 2, "t1", "scene-a"], "shot-3": [2, 3, "t3", "scene-b"] };
  const media = sequence.sources.map((row) => {
    const [sceneNumber, shotNumber, take, sceneId] = row.shotId ? ids[row.shotId] : [null, null, null, null];
    return { sourceIds: [row.id], kind: row.kind, sha256: row.sha256, byteLength: row.byteLength, frameCount: row.frameCount, fpsNumerator: row.fpsNumerator, fpsDenominator: row.fpsDenominator,
      hasAudio: row.hasAudio, runId: row.clipRunId, shotId: row.shotId, planShotId: row.shotId ? `plan-${row.shotId}` : null, sceneId, sceneNumber, shotNumber, take, label: row.label, lane: null,
      file: editInterchangeMediaName({ kind: row.kind, sceneNumber, shotNumber, take, sha256: row.sha256, label: row.label, extension: row.ref.filename.split(".").pop() }) };
  });
  return { sequence, plan, media };
}

test("each take is named by scene, shot, take and the first eight hex of its SHA-256; a sound by its name", () => {
  assert.equal(editInterchangeMediaName({ kind: "video", sceneNumber: 2, shotNumber: 5, take: "t3", sha256: "0123abcd".padEnd(64, "e"), label: "x", extension: "mp4" }), "S2-05_t3_0123abcd.mp4");
  assert.equal(editInterchangeMediaName({ kind: "video", sceneNumber: null, shotNumber: 12, take: null, sha256: sha("f"), label: "x", extension: "MKV" }), "12_ffffffff.mkv");
  assert.equal(editInterchangeMediaName({ kind: "audio", sceneNumber: null, shotNumber: null, take: null, sha256: sha("9"), label: "Deep Pulse (radio)", extension: "wav" }), "deep-pulse-radio_99999999.wav");
  assert.deepEqual(fixture().media.map((row) => row.file), ["S1-01_t2_aaaaaaaa.mp4", "S1-02_t1_bbbbbbbb.mp4", "S2-03_t3_cccccccc.mp4", "deep-pulse_dddddddd.wav"]);
});

test("every format, read back by its own reader, is the plan frame for frame within what it carries", () => {
  const input = fixture();
  const { files, notes } = editInterchangeFiles(input);
  const readings = { otio: readEditOtio(files.otio), fcpxml: readEditFcpxml(files.fcpxml), fcp7: readEditFcp7Xml(files.fcp7), edl: readEditEdl(files.edl, 24) };
  for (const [format, reading] of Object.entries(readings)) assert.deepEqual(editInterchangeDifferences(input, format, reading), [], `${format} reproduces the plan`);
  /* The hold is its own piece of the take's last frame; the dissolve ends on the cut at 60 using six frames of the
     incoming take before its In; the retime repeats each native frame twice. */
  const v1 = (reading) => reading.segments.filter((row) => row.lane === "V1").sort((a, b) => a.recordIn - b.recordIn);
  for (const [format, reading] of Object.entries(readings)) {
    assert.deepEqual(v1(reading).map((row) => [row.recordIn, row.recordOut, row.sourceIn, row.freeze, row.repeat]),
      [[0, 48, 10, false, 1], [48, 60, 57, true, 1], [60, 120, 30, false, 1], [120, 168, 0, false, 2]], format);
    assert.ok(reading.joins.some((row) => row.lane === "V1" && row.atFrame === 60 && row.frames === 6), `${format}: the dissolve ends on the cut`);
    assert.deepEqual(reading.ids["S2-03_t3_cccccccc.mp4"], { sceneId: "scene-b", shotId: "shot-3", runId: "run-c" }, `${format} carries the scene, shot and Run`);
  }
  assert.deepEqual(readings.otio.titles.map((row) => [row.recordIn, row.recordOut, row.text]), [[0, 48, "Deep Core"], [70, 110, "Bandwidth\nsignal room"], [178, 202, "The end & after <then>"]]);
  assert.deepEqual(readings.edl.titles.map((row) => [row.recordIn, row.text]), [[0, "Deep Core"], [70, "Bandwidth signal room"], [178, "The end & after <then>"]], "the EDL marks each title's first frame");
  /* The crossfade on A3 is carried where the format has sound transitions, and listed where it does not. */
  assert.ok(readings.otio.joins.some((row) => row.lane === "A3" && row.atFrame === 178 && row.frames === 12));
  assert.ok(readings.fcp7.joins.some((row) => row.lane === "A3" && row.atFrame === 178 && row.frames === 12));
  assert.ok(notes.edl.some((note) => note.includes("A3")), "the EDL says A3 is not carried");
  assert.equal(readings.edl.segments.some((row) => row.lane === "V2" || row.lane === "A3"), false);
});

test("the OTIO is the schema's shape, with a freeze frame, a cross dissolve, a time warp and title generators", () => {
  const input = fixture(), document = JSON.parse(editOtio(input));
  assert.deepEqual(checkOtioShape(document), []);
  const tracks = document.tracks.children, v1 = tracks.find((row) => row.metadata.zerobandwidth.lane === "V1");
  assert.deepEqual(v1.children.map((row) => row.OTIO_SCHEMA), ["Clip.2", "Clip.2", "Transition.1", "Clip.2", "Clip.2"]);
  assert.deepEqual(v1.children[1].effects.map((row) => [row.OTIO_SCHEMA, row.time_scalar]), [["FreezeFrame.1", 0]]);
  assert.deepEqual([v1.children[2].transition_type, v1.children[2].in_offset.value, v1.children[2].out_offset.value], ["SMPTE_Dissolve", 6, 0]);
  assert.deepEqual(v1.children[4].effects.map((row) => [row.OTIO_SCHEMA, row.time_scalar]), [["LinearTimeWarp.1", 0.5]]);
  assert.equal(v1.children[0].media_references.DEFAULT_MEDIA.target_url, "media/S1-01_t2_aaaaaaaa.mp4");
  assert.deepEqual(Object.fromEntries(["sceneId", "shotId", "planShotId", "takeRunId", "sha256"].map((key) => [key, v1.children[0].metadata.zerobandwidth[key]])),
    { sceneId: "scene-a", shotId: "shot-1", planShotId: "plan-shot-1", takeRunId: "run-a", sha256: sha("a") });
  const titles = tracks.find((row) => row.metadata.zerobandwidth.titles);
  assert.deepEqual(titles.children.filter((row) => row.OTIO_SCHEMA === "Clip.2").map((row) => row.media_references.DEFAULT_MEDIA.OTIO_SCHEMA), ["GeneratorReference.1", "GeneratorReference.1", "GeneratorReference.1"]);
  /* The music's duck rides as volume keyframes on its track: down to a quarter while the voice plays, six-frame ramps. */
  assert.deepEqual(tracks.find((row) => row.metadata.zerobandwidth.lane === "A2").metadata.zerobandwidth.volumeKeyframes, [[124, 1], [130, 0.25], [202, 0.25], [208, 1]]);
  /* The shape check is not vacuous. */
  assert.ok(checkOtioShape({ OTIO_SCHEMA: "Clip.9", name: "x" }).length > 0);
  assert.ok(checkOtioShape({ ...document, tracks: { ...document.tracks, children: "none" } }).length > 0);
});

test("the XML is well formed, holds its words exactly and carries the duck as volume keyframes", () => {
  const input = fixture(), fcpxml = parseXml(editFcpxml(input)), fcp7 = parseXml(editFcp7Xml(input));
  assert.equal(fcpxml.name, "fcpxml"); assert.equal(fcp7.name, "xmeml");
  const all = (root) => { const out = []; const walk = (node) => { out.push(node); node.children.forEach(walk); }; walk(root); return out; };
  const spine = all(fcpxml).find((node) => node.name === "spine");
  assert.deepEqual(spine.children.map((node) => node.name), ["asset-clip", "asset-clip", "transition", "asset-clip", "asset-clip", "gap"]);
  assert.deepEqual([spine.children[2].attrs.offset, spine.children[2].attrs.duration], ["9/4s", "1/4s"], "the dissolve sits on 54–60, ending on the cut");
  const keyframes = all(fcpxml).filter((node) => node.name === "keyframe").map((node) => [node.attrs.time, node.attrs.value]);
  assert.deepEqual(keyframes, [["31/6s", "0dB"], ["65/12s", "-12.04dB"]], "the song ducks 12 dB from 124 to 130");
  assert.ok(all(fcpxml).some((node) => node.name === "text-style" && node.text === "The end & after <then>"));
  assert.equal(all(fcp7).filter((node) => node.name === "stillframe").length, 1);
  assert.deepEqual(all(fcp7).filter((node) => node.name === "transitionitem").map((node) => node.children.find((row) => row.name === "alignment").text), ["end", "end"]);
  const levels = all(fcp7).filter((node) => node.name === "parameter" && node.children.some((row) => row.name === "parameterid" && row.text === "level"));
  assert.ok(levels.some((node) => node.children.filter((row) => row.name === "keyframe").length === 2), "FCP7 carries the duck as Audio Levels keyframes");
});

test("the readers catch a moved frame, a dropped hold and broken XML", () => {
  const input = fixture(), { files } = editInterchangeFiles(input);
  /* One record timecode a frame late in the EDL. */
  const moved = files.edl.replace(/ 00:00:05:00 00:00:07:00$/m, " 00:00:05:01 00:00:07:00");
  assert.notEqual(moved, files.edl);
  assert.ok(editInterchangeDifferences(input, "edl", readEditEdl(moved, 24)).length > 0);
  /* The hold's freeze effect removed from the OTIO. */
  const document = JSON.parse(files.otio), v1 = document.tracks.children.find((row) => row.metadata.zerobandwidth.lane === "V1");
  v1.children[1].effects = [];
  assert.ok(editInterchangeDifferences(input, "otio", readEditOtio(JSON.stringify(document))).some((row) => row.includes("48–60")));
  for (const bad of ["<a><b></a>", "<a>x & y</a>", "<a/><b/>", "<a x=\"1\" x=\"2\"/>", "<a x=1/>", "<a>", "<!DOCTYPE a [<!ENTITY e \"x\">]><a/>"]) assert.throws(() => parseXml(bad), /Not well-formed/, bad);
  assert.equal(parseXml("<?xml version=\"1.0\"?><!-- c --><a b='&lt;&#65;&#x42;'><c/>t&amp;u</a>").attrs.b, "<AB");
});

test("an EDL cannot hold a hold that a dissolve starts over: it is said, and the other formats still carry it", () => {
  const input = fixture();
  const sequence = { ...input.sequence, instances: input.sequence.instances.map((row) => row.id === "i2" ? { ...row, overlapFrames: 12 } : row) };
  const changed = { ...input, sequence, plan: planEditSequence(sequence) };
  const notes = editInterchangeNotes(changed);
  assert.equal(notes.edl.filter((note) => note.includes("1 hold")).length, 1);
  const { files } = editInterchangeFiles(changed);
  assert.deepEqual(editInterchangeDifferences(changed, "otio", readEditOtio(files.otio)), []);
  assert.deepEqual(editInterchangeDifferences(changed, "fcpxml", readEditFcpxml(files.fcpxml)), []);
  assert.deepEqual(editInterchangeDifferences(changed, "fcp7", readEditFcp7Xml(files.fcp7)), []);
  /* The hold [48, 60) lies wholly under the dissolve, so it has no event: the body (001), then the dissolve (002). */
  assert.match(editEdl(changed), /^002 .* D    012 /m);
});

test("a silent sound clip does not play in an exchange file: OTIO writes it disabled, the EDL leaves it out, and both say so (owner decision A)", () => {
  /* Every new cut puts unreviewed generated sound on A1 at gain 0. FCPXML (-96 dB) and FCP7 (level 0) carry the level;
   * an EDL has none, and an OTIO clip plays unless it is disabled. */
  const input = fixture();
  const sequence = { ...input.sequence, instances: input.sequence.instances.map((row) => (row.id === "i1s" ? { ...row, gain: 0 } : row)),
    tracks: input.sequence.tracks.map((row) => (row.id === "a2" ? { ...row, muted: true } : row)) };
  const muted = { ...input, sequence, plan: planEditSequence(sequence) };
  const { files, notes } = editInterchangeFiles(muted);
  const otio = JSON.parse(files.otio);
  const clips = otio.tracks.children.flatMap((track) => track.children.filter((child) => child.OTIO_SCHEMA === "Clip.2").map((child) => [track.name.split(" ")[0], child]));
  const sA = clips.filter(([lane, child]) => lane === "A1" && child.metadata.zerobandwidth.instanceId === "i1s");
  assert.equal(sA.length > 0 && sA.every(([, child]) => child.enabled === false), true, "the gain-0 A1 piece is disabled");
  assert.equal(clips.filter(([lane, child]) => lane === "A1" && child.metadata.zerobandwidth.instanceId === "i2s").every(([, child]) => child.enabled === true), true, "a playing piece stays enabled");
  assert.equal(clips.filter(([lane]) => lane === "A2").every(([, child]) => child.enabled === false), true, "a muted track's pieces are disabled");
  const edl = readEditEdl(files.edl, 24);
  assert.equal(edl.segments.some((row) => row.lane === "A1" && row.media === "S1-01_t2_aaaaaaaa.mp4" && row.recordIn === 0), false, "the gain-0 A1 piece is left out of the EDL");
  assert.equal(edl.segments.some((row) => row.lane === "A1" && row.media === "S1-02_t1_bbbbbbbb.mp4"), true, "the playing A1 piece stays");
  assert.equal(edl.segments.some((row) => row.lane === "A2"), false, "the muted A2 track is left out");
  for (const format of ["otio", "fcpxml", "fcp7", "edl"]) {
    const reader = { otio: readEditOtio, fcpxml: readEditFcpxml, fcp7: readEditFcp7Xml, edl: (text) => readEditEdl(text, 24) }[format];
    assert.deepEqual(editInterchangeDifferences(muted, format, reader(files[format])), [], `${format} still round-trips`);
  }
  assert.ok(notes.otio.some((note) => /silent sound clips? .*written disabled/.test(note)));
  assert.ok(notes.edl.some((note) => /silent sound clips? .*left out/.test(note)));
});
