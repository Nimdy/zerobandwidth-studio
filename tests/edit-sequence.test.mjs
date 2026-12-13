import test from "node:test";
import assert from "node:assert/strict";

const source = (patch = {}) => ({
  id: "source", label: "Frozen take", kind: "video", shotId: "shot-1", hasAudio: true,
  ref: { filename: "take.mp4", subfolder: "video", type: "output" }, clipRunId: "take-run",
  sha256: "a".repeat(64), byteLength: 100, frameCount: 240, fpsNumerator: 24, fpsDenominator: 1, ...patch,
});
const track = (id = "v1", kind = "video", patch = {}) => ({ id, kind, label: id, order: 0, muted: false, solo: false, locked: false, gain: 1, ...patch });
const instance = (patch = {}) => ({
  id: "clip-1", sourceId: "source", trackId: "v1", startFrame: 0, inFrame: 0, outFrame: 48,
  holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1, ...patch,
});
const sequence = (patch = {}) => ({ version: 1, id: "sequence", name: "Working edit", fps: 24, width: 1920, height: 1080,
  sources: [source()], tracks: [track()], instances: [instance()], ...patch });
const layers = sample => sample.video.flatMap(row => row.layers);
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-10, `${actual} ≠ ${expected}`);
const snapshot = value => JSON.parse(JSON.stringify(value));

test("an empty or partial edit and repeated source instances are independent of Shot timing", async () => {
  const api = await import("@/lib/projects/edit-sequence");
  const empty = api.parseEditSequence(sequence({ sources: [], tracks: [], instances: [] }));
  assert.ok(empty);
  assert.equal(api.planEditSequence(empty).durationFrames, 0);
  assert.deepEqual(api.sampleEditSequence(api.planEditSequence(empty), 0), { frame: 0, video: [], audio: [] });
  const original = sequence(), saved = snapshot(original);
  const next = api.applyEditSequenceCommand(original, { kind: "insert", instance: instance({ id: "clip-2", startFrame: 72, inFrame: 24, outFrame: 48 }) });
  assert.deepEqual(original, saved, "source, Shot identity, and first instance are untouched");
  assert.equal(next.sources.length, 1);
  assert.equal(next.instances.length, 2);
  const plan = api.planEditSequence(next);
  assert.equal(plan.durationFrames, 96);
  assert.equal(layers(api.sampleEditSequence(plan, 72))[0].sourceFrame, 24);
  assert.deepEqual(layers(api.sampleEditSequence(plan, 60)), []);
  for (const row of [next, next.sources, next.sources[0], next.sources[0].ref, next.instances, next.instances[0], plan, plan.tracks, plan.tracks[0].entries]) assert.ok(Object.isFrozen(row));
});

test("trim, native conversion and terminal holds reuse the existing source map", async () => {
  const api = await import("@/lib/projects/edit-sequence");
  const old = await import("@/lib/projects/timeline-edit");
  const plan = api.planEditSequence(sequence({ sources: [source({ fpsNumerator: 60, frameCount: 120 })], instances: [instance({ inFrame: 0, outFrame: 60, holdFrames: 3 })] }));
  const entry = plan.tracks[0].entries[0];
  assert.equal(plan.durationFrames, 27);
  for (let frame = 0; frame < plan.durationFrames; frame++) {
    const actual = layers(api.sampleEditSequence(plan, frame))[0], expected = old.timelineEditSample(entry.edit, frame);
    assert.equal(actual.sourceFrame, expected.sourceFrame);
    assert.equal(actual.holding, expected.holding);
    assert.equal(actual.sourceSeconds, expected.sourceSeconds);
  }
  assert.equal(layers(api.sampleEditSequence(plan, 23))[0].sourceFrame, 57);
  assert.equal(layers(api.sampleEditSequence(plan, 24))[0].sourceFrame, 59, "hold selects terminal native frame, even if rate conversion skipped it");
});

for (const nativeFps of [24, 48]) {
  test(`every aligned ${nativeFps}→24 split preserves picture and overlapping fade envelopes`, async () => {
    const api = await import("@/lib/projects/edit-sequence");
    const original = sequence({ sources: [source({ fpsNumerator: nativeFps })], instances: [instance({ outFrame: nativeFps * 3, fadeInFrames: 60, fadeOutFrames: 60, gain: 0.4, opacity: 0.7 })] });
    const before = api.planEditSequence(original);
    for (let atFrame = 1; atFrame < before.durationFrames; atFrame++) {
      const edited = api.applyEditSequenceCommand(original, { kind: "split", instanceId: "clip-1", atFrame, newId: "right" });
      const after = api.planEditSequence(edited);
      assert.equal(after.durationFrames, before.durationFrames);
      for (let frame = 0; frame < before.durationFrames; frame++) {
        const a = layers(api.sampleEditSequence(before, frame))[0], b = layers(api.sampleEditSequence(after, frame))[0];
        assert.equal(a.sourceFrame, b.sourceFrame, `${atFrame}: ${frame}`);
        assert.equal(a.sourceSeconds, b.sourceSeconds);
        near(a.gain, b.gain); near(a.opacity, b.opacity);
      }
    }
  });
}

test("split preserves fractional audio time and fades; changing a fade resets its internal origin", async () => {
  const api = await import("@/lib/projects/edit-sequence");
  const original = sequence({ sources: [source({ kind: "audio", frameCount: 144000, fpsNumerator: 48000, clipRunId: null })], tracks: [track("a1", "audio", { gain: 0.6 })],
    instances: [instance({ trackId: "a1", outFrame: 144000, fadeInFrames: 60, fadeOutFrames: 60, gain: 0.4 })] });
  const before = api.planEditSequence(original), split = api.applyEditSequenceCommand(original, { kind: "split", instanceId: "clip-1", atFrame: 30, newId: "right" });
  const after = api.planEditSequence(split);
  for (let frame = 0; frame < 72; frame += 0.25) {
    const a = api.sampleEditSequence(before, frame).audio[0], b = api.sampleEditSequence(after, frame).audio[0];
    near(a.sourceSeconds, b.sourceSeconds); near(a.gain, b.gain);
  }
  assert.equal(split.instances[1].fadeInOffsetFrames, 30);
  const changed = api.applyEditSequenceCommand(split, { kind: "update", instanceId: "right", patch: { fadeInFrames: 12 } });
  assert.equal(changed.instances[1].fadeInOffsetFrames, 0);
  assert.equal(changed.instances[1].fadeOutOffsetFrames, split.instances[1].fadeOutOffsetFrames);
});

test("nonaligned mixed-rate splits refuse without rounding or mutating the sequence", async () => {
  const api = await import("@/lib/projects/edit-sequence");
  const original = sequence({ sources: [source({ fpsNumerator: 25 })] }), saved = snapshot(original);
  assert.throws(() => api.applyEditSequenceCommand(original, { kind: "split", instanceId: "clip-1", atFrame: 1, newId: "right" }), error => error.code === "unaligned-split");
  assert.deepEqual(original, saved);
  const aligned = api.applyEditSequenceCommand(original, { kind: "split", instanceId: "clip-1", atFrame: 24, newId: "right" });
  assert.equal(aligned.instances[0].outFrame, 25);
  assert.equal(aligned.instances[1].inFrame, 25);
});

test("paired picture and audio splits keep each timeline half in its own deterministic link group", async () => {
  const api = await import("@/lib/projects/edit-sequence");
  const original = sequence({ tracks: [track(), track("a1", "audio")], instances: [
    instance({ linkedId: "picture-and-sound" }), instance({ id: "sound", trackId: "a1", linkedId: "picture-and-sound" }),
  ] });
  let split = api.applyEditSequenceCommand(original, { kind: "split", instanceId: "clip-1", atFrame: 24, newId: "right-picture" });
  split = api.applyEditSequenceCommand(split, { kind: "split", instanceId: "sound", atFrame: 24, newId: "right-sound" });
  assert.deepEqual(split.instances.filter(row => row.startFrame === 0).map(row => row.linkedId), ["picture-and-sound", "picture-and-sound"]);
  assert.deepEqual(split.instances.filter(row => row.startFrame === 24).map(row => row.linkedId), ["picture-and-sound:split:24", "picture-and-sound:split:24"]);
  assert.ok(api.parseEditSequence(split));
  assert.deepEqual(original.instances.map(row => row.linkedId), ["picture-and-sound", "picture-and-sound"]);
});

test("splitting a terminal hold preserves the picture and total output duration", async () => {
  const api = await import("@/lib/projects/edit-sequence");
  const original = sequence({ instances: [instance({ outFrame: 24, holdFrames: 24, fadeOutFrames: 20 })] });
  const before = api.planEditSequence(original), edited = api.applyEditSequenceCommand(original, { kind: "split", instanceId: "clip-1", atFrame: 30, newId: "right" });
  const after = api.planEditSequence(edited);
  assert.equal(after.durationFrames, before.durationFrames);
  for (let frame = 0; frame < before.durationFrames; frame++) {
    const a = layers(api.sampleEditSequence(before, frame))[0], b = layers(api.sampleEditSequence(after, frame))[0];
    assert.equal(a.sourceFrame, b.sourceFrame); near(a.opacity, b.opacity);
  }
});

test("independent tracks end in black and silence rather than parking a shorter track", async () => {
  const api = await import("@/lib/projects/edit-sequence");
  const plan = api.planEditSequence(sequence({ tracks: [track(), track("v2", "video", { order: 1 }), track("a1", "audio")], instances: [
    instance({ outFrame: 12 }), instance({ id: "overlay", trackId: "v2", startFrame: 6, outFrame: 36 }),
    instance({ id: "sound", trackId: "a1", startFrame: 3, outFrame: 12 }),
  ] }));
  assert.deepEqual(api.sampleEditSequence(plan, 0).video.map(row => row.trackId), ["v1"]);
  assert.equal(api.sampleEditSequence(plan, 0).audio.length, 0);
  assert.deepEqual(api.sampleEditSequence(plan, 11).video.map(row => row.trackId), ["v1", "v2"]);
  assert.deepEqual(api.sampleEditSequence(plan, 12).video.map(row => row.trackId), ["v2"]);
  assert.equal(api.sampleEditSequence(plan, 14.5).audio.length, 1);
  assert.equal(api.sampleEditSequence(plan, 15).audio.length, 0);
  for (const frame of [-1, 42, 100, Infinity, NaN]) {
    assert.equal(api.sampleEditSequence(plan, frame).video.length, 0);
    assert.equal(api.sampleEditSequence(plan, frame).audio.length, 0);
  }
});

test("ripple closes only the selected track, removes the deleted partner join, and leaves gaps otherwise", async () => {
  const api = await import("@/lib/projects/edit-sequence");
  const original = sequence({ tracks: [track(), track("v2", "video", { order: 1 })], instances: [
    instance({ outFrame: 24 }), instance({ id: "second", startFrame: 24, inFrame: 12, outFrame: 36, overlapFrames: 6 }),
    instance({ id: "third", startFrame: 60, outFrame: 24 }), instance({ id: "overlay", trackId: "v2", startFrame: 24, outFrame: 24 }),
  ] });
  const removed = api.applyEditSequenceCommand(original, { kind: "delete", instanceId: "clip-1", ripple: false });
  assert.equal(removed.instances.find(row => row.id === "second").startFrame, 24);
  assert.equal(removed.instances.find(row => row.id === "second").overlapFrames, 0, "a join cannot retain its deleted outgoing partner");
  const rippled = api.applyEditSequenceCommand(original, { kind: "delete", instanceId: "clip-1", ripple: true });
  assert.deepEqual(rippled.instances.map(row => [row.id, row.startFrame]), [["second", 0], ["third", 36], ["overlay", 24]]);
  assert.equal(api.planEditSequence(rippled).durationFrames, 60);
});

test("pre-roll join samples exactly match the existing timeline owner without shifting any cut", async () => {
  const api = await import("@/lib/projects/edit-sequence"), old = await import("@/lib/projects/timeline-edit");
  const original = sequence({ tracks: [track(), track("a1", "audio")], instances: [
    instance({ outFrame: 24 }), instance({ id: "v-in", startFrame: 24, inFrame: 12, outFrame: 36, overlapFrames: 6 }),
    instance({ id: "a-out", trackId: "a1", outFrame: 24 }), instance({ id: "a-in", trackId: "a1", startFrame: 24, inFrame: 12, outFrame: 36, overlapFrames: 3 }),
  ] });
  const plan = api.planEditSequence(original);
  assert.equal(plan.durationFrames, 48);
  for (const group of plan.tracks) {
    const legacy = group.entries.map(entry => ({ shotId: entry.instance.id, startFrame: entry.startFrame, endFrame: entry.endFrame,
      seconds: (entry.endFrame - entry.startFrame) / 24, start: entry.startFrame / 24, edit: entry.edit }));
    for (let frame = 0; frame < 48; frame += group.track.kind === "audio" ? 0.25 : 1) {
      const sampled = api.sampleEditSequence(plan, frame), actual = group.track.kind === "audio" ? sampled.audio : layers(sampled);
      const expected = old.timelineEditMix(legacy, frame, group.track.kind);
      assert.deepEqual(actual.map(row => [row.instanceId, row.sourceFrame, row.sourceSeconds, row.weight]), expected.map(row => [row.entry.shotId, row.sample.sourceFrame, row.sample.sourceSeconds, row.weight]));
    }
  }
  const midpoint = layers(api.sampleEditSequence(plan, 21));
  assert.deepEqual(midpoint.map(row => [row.instanceId, row.sourceFrame, row.weight, row.opacity]), [["clip-1", 21, 0.5, 1], ["v-in", 9, 0.5, 1]]);
  assert.equal(midpoint.reduce((sum, row) => sum + row.weight, 0), 1, "crossfade weights are mixed within the track, not sequential alpha overlays");
  assert.deepEqual(layers(api.sampleEditSequence(plan, 24)).map(row => [row.instanceId, row.sourceFrame, row.weight]), [["v-in", 12, 1]]);
});

test("audio gain includes the join weight once; ordinary fades, mute and solo have deterministic scope", async () => {
  const api = await import("@/lib/projects/edit-sequence");
  const original = sequence({ tracks: [track(), track("v2", "video", { order: 1 }), track("a1", "audio", { gain: 0.5 }), track("a2", "audio")], instances: [
    instance({ outFrame: 48, fadeInFrames: 12, opacity: 0.8 }), instance({ id: "overlay", trackId: "v2", outFrame: 48, opacity: 0.4, transform: { x: 100, y: 50, width: 640, height: 360 } }),
    instance({ id: "a-out", trackId: "a1", outFrame: 24, gain: 0.4 }),
    instance({ id: "a-in", trackId: "a1", startFrame: 24, inFrame: 12, outFrame: 36, overlapFrames: 6, gain: 0.8, fadeInFrames: 12 }),
    instance({ id: "other", trackId: "a2", outFrame: 48 }),
  ] });
  const plan = api.planEditSequence(original), sample = api.sampleEditSequence(plan, 21);
  assert.deepEqual(sample.audio.map(row => [row.instanceId, row.weight, row.gain]), [["a-out", 0.5, 0.1], ["a-in", 0.5, 0.2], ["other", 1, 1]]);
  near(api.sampleEditSequence(plan, 30).audio.find(row => row.instanceId === "a-in").gain, 0.2);
  near(layers(api.sampleEditSequence(plan, 6))[0].opacity, 0.4);
  assert.deepEqual(layers(api.sampleEditSequence(plan, 6))[1].transform, { x: 100, y: 50, width: 640, height: 360 });
  const solo = api.applyEditSequenceCommand(original, { kind: "track-settings", trackId: "a1", patch: { solo: true } });
  assert.deepEqual(api.sampleEditSequence(api.planEditSequence(solo), 21).audio.map(row => row.trackId), ["a1", "a1"]);
  assert.equal(api.sampleEditSequence(api.planEditSequence(solo), 21).video.length, 2, "audio solo leaves video tracks visible");
  const muted = api.applyEditSequenceCommand(solo, { kind: "track-settings", trackId: "a1", patch: { muted: true } });
  assert.deepEqual(api.sampleEditSequence(api.planEditSequence(muted), 21).audio.map(row => row.trackId), ["a2"]);
  assert.equal(api.sampleEditSequence(api.planEditSequence(sequence()), 0).audio.length, 0, "video never implicitly plays source audio");
});

test("locked tracks, body collisions, incompatible sources, missing IDs and missing handles refuse", async () => {
  const api = await import("@/lib/projects/edit-sequence");
  const locked = sequence({ tracks: [track("v1", "video", { locked: true })] });
  for (const command of [
    { kind: "delete", instanceId: "clip-1", ripple: true }, { kind: "update", instanceId: "clip-1", patch: { gain: 0 } },
    { kind: "track-settings", trackId: "v1", patch: { muted: true } }, { kind: "insert", instance: instance({ id: "new", startFrame: 48 }) },
  ]) assert.throws(() => api.applyEditSequenceCommand(locked, command), error => error.code === "locked-track");
  assert.equal(api.applyEditSequenceCommand(locked, { kind: "track-settings", trackId: "v1", patch: { locked: false } }).tracks[0].locked, false);
  const original = sequence();
  for (const [command, code] of [
    [{ kind: "insert", instance: instance({ id: "new", startFrame: 24 }) }, "collision"],
    [{ kind: "insert", instance: instance({ id: "new", startFrame: 48, sourceId: "absent" }) }, "missing-source"],
    [{ kind: "move", instanceId: "clip-1", startFrame: 48, trackId: "absent" }, "missing-track"],
    [{ kind: "update", instanceId: "absent", patch: { gain: 0 } }, "missing-instance"],
    [{ kind: "set-overlap", instanceId: "clip-1", frames: 6 }, "missing-handles"],
    [{ kind: "insert", instance: instance({ id: "new", startFrame: 48, inFrame: 3, outFrame: 27, overlapFrames: 6 }) }, "missing-handles"],
    [{ kind: "insert", instance: instance({ id: "new", startFrame: 60, inFrame: 12, outFrame: 36, overlapFrames: 6 }) }, "missing-handles"],
  ]) assert.throws(() => api.applyEditSequenceCommand(original, command), error => error.code === code, code);
  assert.equal(api.parseEditSequence(sequence({ sources: [source({ kind: "audio", fpsNumerator: 48000 })] })), null);
  assert.equal(api.parseEditSequence(sequence({ tracks: [track("v1", "audio")], instances: [instance({ holdFrames: 1 })] })), null);
  assert.equal(api.parseEditSequence(sequence({ tracks: [track("v1", "audio")], sources: [source({ hasAudio: false })] })), null);
});

test("strict parsers reject unknown fields, unsafe frames and forged immutable source identities", async () => {
  const api = await import("@/lib/projects/edit-sequence");
  for (const mutate of [
    row => { row.extra = true; }, row => { row.instances[0].extra = true; }, row => { row.tracks[0].extra = true; },
    row => { row.sources[0].extra = true; }, row => { row.sources[0].ref.subfolder = "../escape"; },
    row => { row.sources[0].sha256 = "forged"; }, row => { row.sources[0].frameCount = 0; },
    row => { row.sources[0].fpsNumerator = Infinity; }, row => { row.sources[0].byteLength = 1.5; },
    row => { row.instances[0].outFrame = 241; }, row => { row.instances[0].startFrame = Number.MAX_SAFE_INTEGER; },
    row => { row.instances[0].inFrame = -1; }, row => { row.instances[0].opacity = 2; },
    row => { row.instances[0].fadeInOffsetFrames = -1; }, row => { row.instances[0].transform = { x: 0, y: 0, width: 0, height: 100 }; },
    row => { row.sources.push(source()); }, row => { row.tracks.push(track()); }, row => { row.instances.push(instance()); },
  ]) { const invalid = sequence(); mutate(invalid); assert.equal(api.parseEditSequence(invalid), null); }
  for (const command of [
    { kind: "unknown" }, { kind: "rename", name: "Valid", extra: true },
    { kind: "move", instanceId: "clip-1", startFrame: 0.5 }, { kind: "move", instanceId: "clip-1", startFrame: NaN },
    { kind: "update", instanceId: "clip-1", patch: { sourceId: "forged" } },
    { kind: "update", instanceId: "clip-1", patch: { gain: Infinity } }, { kind: "update", instanceId: "clip-1", patch: {} },
    { kind: "insert", instance: { ...instance(), filename: "evil.mp4" } },
    { kind: "track-settings", trackId: "v1", patch: { kind: "audio" } },
  ]) {
    assert.equal(api.parseEditSequenceCommand(command), null);
    assert.throws(() => api.applyEditSequenceCommand(sequence(), command), error => error.code === "invalid-command");
  }
  assert.throws(() => api.applyEditSequenceCommand(sequence(), { kind: "insert", instance: instance({ id: "new", startFrame: 48 }), source: source({ sha256: "b".repeat(64) }) }), error => error.code === "source-immutable");
  const imported = api.applyEditSequenceCommand(sequence(), { kind: "insert", instance: instance({ id: "new", sourceId: "second-source", startFrame: 48 }), source: source({ id: "second-source", sha256: "b".repeat(64) }) });
  assert.equal(imported.sources[1].sha256, "b".repeat(64));
  assert.equal(imported.sources[0].sha256, "a".repeat(64));
});

test("rename, trim, move, overlap and track settings use one immutable command owner", async () => {
  const api = await import("@/lib/projects/edit-sequence");
  const original = sequence({ tracks: [track(), track("v2", "video", { order: 1 })] }), saved = snapshot(original);
  let edited = api.applyEditSequenceCommand(original, { kind: "rename", name: "Alternative assembly" });
  edited = api.applyEditSequenceCommand(edited, { kind: "update", instanceId: "clip-1", patch: { inFrame: 12, outFrame: 36, holdFrames: 6, opacity: 0.5 } });
  edited = api.applyEditSequenceCommand(edited, { kind: "move", instanceId: "clip-1", startFrame: 12, trackId: "v2" });
  edited = api.applyEditSequenceCommand(edited, { kind: "track-settings", trackId: "v2", patch: { label: "Overlay", order: 2, gain: 0.3 } });
  assert.deepEqual(original, saved);
  assert.equal(edited.name, "Alternative assembly");
  assert.deepEqual(api.planEditSequence(edited).tracks.map(row => [row.track.id, row.entries.length]), [["v1", 0], ["v2", 1]]);
  assert.equal(api.planEditSequence(edited).durationFrames, 42);
  assert.equal(layers(api.sampleEditSequence(api.planEditSequence(edited), 12))[0].sourceFrame, 12);
  assert.equal(layers(api.sampleEditSequence(api.planEditSequence(edited), 36))[0].holding, true);
  const contiguous = sequence({ instances: [instance({ outFrame: 24 }), instance({ id: "next", startFrame: 24, inFrame: 12, outFrame: 36 })] });
  const joined = api.applyEditSequenceCommand(contiguous, { kind: "set-overlap", instanceId: "next", frames: 6 });
  assert.equal(api.planEditSequence(joined).durationFrames, 48);
  assert.equal(layers(api.sampleEditSequence(api.planEditSequence(joined), 21)).length, 2);
});
