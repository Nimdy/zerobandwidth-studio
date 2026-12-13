import test from "node:test";
import assert from "node:assert/strict";

const source = () => ({
  ref: { filename: "take.mp4", subfolder: "video", type: "output" }, clipRunId: "11111111-1111-4111-8111-111111111111",
  sha256: "a".repeat(64), byteLength: 100, frameCount: 240, fpsNumerator: 24, fpsDenominator: 1,
});

test("a retained source interval and terminal hold share one output-frame map", async () => {
  const api = await import("@/lib/projects/timeline-edit");
  const edit = api.parseTimelineEdit({ version: 1, source: source(), inFrame: 48, outFrame: 120, holdFrames: 24, outputFps: 24 });
  assert.ok(edit);
  assert.equal(api.timelineEditDurationFrames(edit), 96);
  assert.deepEqual(api.timelineEditSample(edit, 0), { sourceFrame: 48, sourceSeconds: 2, holding: false });
  assert.deepEqual(api.timelineEditSample(edit, 71), { sourceFrame: 119, sourceSeconds: 119 / 24, holding: false });
  assert.deepEqual(api.timelineEditSample(edit, 72), { sourceFrame: 119, sourceSeconds: 119 / 24, holding: true });
  assert.deepEqual(api.timelineEditSample(edit, 96), api.timelineEditSample(edit, 95), "the exclusive cut end parks on the last held frame");
});

test("edited timeline follows supplied play order and exact take identity, independent of generation slots", async () => {
  const api = await import("@/lib/projects/timeline-edit");
  const first = api.createWholeTakeTimelineEdit(source(), 24);
  const second = api.parseTimelineEdit({ ...first, inFrame: 48, outFrame: 120, holdFrames: 24 });
  const shots = [
    { id: "b", index: 9, clip: second.source.ref, clipRunId: second.source.clipRunId, clipEdit: second, durationSeconds: 50, audioStart: 40, audioEnd: 90 },
    { id: "a", index: 0, clip: first.source.ref, clipRunId: first.source.clipRunId, clipEdit: first, durationSeconds: 1, audioStart: 0, audioEnd: 1 },
  ];
  assert.deepEqual(api.planEditedTimeline(shots, { version: 1, fps: 24 }), [
    { shotId: "b", startFrame: 0, endFrame: 96, seconds: 4, start: 0, edit: second },
    { shotId: "a", startFrame: 96, endFrame: 336, seconds: 10, start: 4, edit: first },
  ]);
  assert.equal(api.timelineEditMatchesTake(first, source().ref, source().clipRunId), true);
  assert.equal(api.timelineEditMatchesTake(first, source().ref, "other-run"), false);
  assert.equal(api.timelineEditMatchesTake(first, { ...source().ref, type: "input" }, source().clipRunId), false);
});

test("fractional native rates round retained duration once and sample native frames without stretching", async () => {
  const api = await import("@/lib/projects/timeline-edit");
  const edit = api.createWholeTakeTimelineEdit({ ...source(), frameCount: 24, fpsNumerator: 24000, fpsDenominator: 1001 }, 24);
  assert.equal(api.timelineEditRetainedFrames(edit), 25, "24 native frames last slightly over one second");
  assert.equal(api.timelineEditSample(edit, 1).sourceFrame, 0, "source frame 1 starts after output frame 1");
  assert.equal(api.timelineEditSample(edit, 2).sourceFrame, 1);
  assert.equal(api.timelineEditSample(edit, 24).sourceFrame, 23);
  assert.equal(api.timelineEditSample(edit, 24).holding, false, "rate-grid duplication is not an authored hold");
  assert.deepEqual(api.timelineEditSample(edit, 25), api.timelineEditSample(edit, 24), "a cut-end seek does not invent a hold");
  const downsample = api.createWholeTakeTimelineEdit({ ...source(), frameCount: 60, fpsNumerator: 60 }, 24);
  assert.deepEqual([0, 1, 2, 3, 23].map(frame => api.timelineEditSample(downsample, frame).sourceFrame), [0, 2, 5, 7, 57]);
  const held = api.parseTimelineEdit({ ...downsample, holdFrames: 1 });
  assert.equal(api.timelineEditSample(held, 24).sourceFrame, 59, "hold uses the last retained native frame even when rate conversion skipped it");
});

const malformed = [
  ["edit version", edit => { edit.version = 2; }],
  ["unknown edit key", edit => { edit.extra = true; }],
  ["unknown source key", edit => { edit.source.extra = true; }],
  ["unknown ref key", edit => { edit.source.ref.extra = true; }],
  ["source traversal", edit => { edit.source.ref.subfolder = "../escape"; }],
  ["source filename separator", edit => { edit.source.ref.filename = "nested/take.mp4"; }],
  ["noncanonical source folder", edit => { edit.source.ref.subfolder = "video/./takes"; }],
  ["source type", edit => { edit.source.ref.type = "temp"; }],
  ["missing Run null", edit => { delete edit.source.clipRunId; }],
  ["blank Run", edit => { edit.source.clipRunId = " "; }],
  ["digest", edit => { edit.source.sha256 = "bad"; }],
  ["byte length", edit => { edit.source.byteLength = 0; }],
  ["frame count", edit => { edit.source.frameCount = 0; }],
  ["source numerator", edit => { edit.source.fpsNumerator = 0; }],
  ["source denominator", edit => { edit.source.fpsDenominator = 0; }],
  ["negative in frame", edit => { edit.inFrame = -1; }],
  ["fractional in frame", edit => { edit.inFrame = 0.5; }],
  ["empty interval", edit => { edit.inFrame = edit.outFrame; edit.holdFrames = 1; }],
  ["beyond source", edit => { edit.outFrame = edit.source.frameCount + 1; }],
  ["negative hold", edit => { edit.holdFrames = -1; }],
  ["fractional hold", edit => { edit.holdFrames = 0.5; }],
  ["zero output rate", edit => { edit.outputFps = 0; }],
  ["fractional output rate", edit => { edit.outputFps = 23.976; }],
  ["excessive output rate", edit => { edit.outputFps = 61; }],
  ["unsafe duration", edit => { edit.holdFrames = Number.MAX_SAFE_INTEGER; }],
];
for (const [property, mutate] of malformed) {
  test(`timeline edit refuses ${property}`, async () => {
    const api = await import("@/lib/projects/timeline-edit");
    const edit = { version: 1, source: source(), inFrame: 0, outFrame: 24, holdFrames: 0, outputFps: 24 };
    mutate(edit); assert.equal(api.parseTimelineEdit(edit), null, property);
  });
}
test("one-frame edits, explicit legacy null and closed mode metadata remain valid", async () => {
  const api = await import("@/lib/projects/timeline-edit");
  const edit = api.createWholeTakeTimelineEdit({ ...source(), frameCount: 1, clipRunId: null }, 60);
  assert.equal(api.timelineEditDurationFrames(edit), 3);
  assert.equal(api.timelineEditMatchesTake(edit, edit.source.ref, undefined), true);
  assert.equal(api.timelineEditMatchesTake(edit, null, null), false);
  for (const bad of [null, {}, { version: 2, fps: 24 }, { version: 1, fps: 61 }, { version: 1, fps: 24, extra: true }]) assert.equal(api.parseTimelineEditMode(bad), null);
  assert.deepEqual(api.parseTimelineEditMode({ version: 1, fps: 24 }), { version: 1, fps: 24 });
  for (const object of [edit, edit.source, edit.source.ref]) assert.ok(Object.isFrozen(object));
  assert.throws(() => api.timelineEditSample(edit, 0.5), /integer/);
});

test("timeline source metadata rejects invalid counts and rate fractions independently of edit bounds", async () => {
  const api = await import("@/lib/projects/timeline-edit");
  for (const field of ["byteLength", "frameCount", "fpsNumerator", "fpsDenominator"]) {
    for (const invalid of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) assert.equal(api.parseTimelineEditSource({ ...source(), [field]: invalid }), null, `${field}=${invalid}`);
  }
});

test("edited timeline rejects duplicate Shot identity and unsafe total frame counts", async () => {
  const api = await import("@/lib/projects/timeline-edit");
  const edit = api.createWholeTakeTimelineEdit(source(), 24);
  const shot = { id: "a", clip: edit.source.ref, clipRunId: edit.source.clipRunId, clipEdit: edit };
  assert.throws(() => api.planEditedTimeline([shot, shot], { version: 1, fps: 24 }), error => error.code === "duplicate-shot");
  const long = api.parseTimelineEdit({ ...edit, outFrame: 1, holdFrames: Number.MAX_SAFE_INTEGER - 1 });
  assert.ok(long);
  assert.throws(() => api.planEditedTimeline([{ ...shot, clipEdit: long }, { ...shot, id: "b" }], { version: 1, fps: 24 }), error => error.code === "unsafe-duration");
  assert.throws(() => api.planEditedTimeline([shot], { version: 1, fps: 0 }), error => error.code === "invalid-mode");
});

const planFailures = [
  ["missing-clip", shot => { shot.clip = null; }],
  ["missing-edit", shot => { shot.clipEdit = null; }],
  ["invalid-edit", shot => { shot.clipEdit = { ...shot.clipEdit, outFrame: 0 }; }],
  ["stale-edit", shot => { shot.clipRunId = "replacement-run"; }],
  ["fps-mismatch", shot => { shot.clipEdit = { ...shot.clipEdit, outputFps: 30 }; }],
];
for (const [code, mutate] of planFailures) {
  test(`edited timeline reports ${code} for the exact Shot instead of silently omitting it`, async () => {
    const api = await import("@/lib/projects/timeline-edit");
    const edit = api.createWholeTakeTimelineEdit(source(), 24);
    const shot = { id: "problem-shot", clip: edit.source.ref, clipRunId: edit.source.clipRunId, clipEdit: edit };
    mutate(shot);
    assert.throws(() => api.planEditedTimeline([shot], { version: 1, fps: 24 }), error => error instanceof api.TimelineEditPlanError && error.code === code && error.shotId === shot.id);
  });
}

test("independent incoming overlaps share the fixed cut map and retain legacy edits without new fields", async () => {
  const api = await import("@/lib/projects/timeline-edit");
  const first = api.parseTimelineEdit({ version: 1, source: source(), inFrame: 0, outFrame: 24, holdFrames: 0, outputFps: 24 });
  const second = api.parseTimelineEdit({ ...first, inFrame: 12, outFrame: 36, videoOverlapFrames: 6, audioOverlapFrames: 3 });
  const shots = [first, second].map((clipEdit, index) => ({ id: String(index), clip: clipEdit.source.ref, clipRunId: clipEdit.source.clipRunId, clipEdit }));
  const before = structuredClone(shots), plan = api.planEditedTimeline(shots, { version: 1, fps: 24 });
  assert.deepEqual(plan.map(entry => [entry.startFrame, entry.endFrame]), [[0,24],[24,48]]);
  assert.equal(Object.hasOwn(first, "videoOverlapFrames"), false, "old readers' absent hard join stays absent");
  assert.deepEqual(api.timelineEditMix(plan, 21, "video").map(({ entry, sample, weight }) => [entry.shotId, sample.sourceFrame, weight]), [["0",21,.5],["1",9,.5]]);
  assert.equal(api.timelineEditMix(plan, 20, "audio").length, 1, "audio does not follow the longer picture fade");
  const audio = api.timelineEditMix(plan, 22.5, "audio");
  assert.deepEqual(audio.map(value => value.weight), [.5,.5]);
  assert.equal(audio[1].sample.sourceSeconds, 10.5 / 24, "audio keeps its continuous native source clock");
  assert.deepEqual(api.timelineEditMix(plan, 24, "video").map(({ entry, sample, weight }) => [entry.shotId, sample.sourceFrame, weight]), [["1",12,1]]);
  assert.deepEqual(shots, before);
});

test("overlap handle validation is explicit for the first cut, rational source rate and preceding duration", async () => {
  const api = await import("@/lib/projects/timeline-edit");
  const edit = api.parseTimelineEdit({ version:1,source:{...source(),fpsNumerator:30000,fpsDenominator:1001},inFrame:10,outFrame:40,holdFrames:0,outputFps:24,videoOverlapFrames:8,audioOverlapFrames:3 });
  assert.equal(api.timelineEditSourceHandleFrames(edit),10,"8 output frames need 10 native frames, rounded upward once");
  assert.equal(api.timelineEditHandleError(edit,8),null);
  assert.match(api.timelineEditHandleError({...edit,inFrame:9},8),/10.*pre-roll.*9/);
  assert.match(api.timelineEditHandleError(edit,7),/8.*previous Shot.*7/);
  const shot={id:"first",clip:edit.source.ref,clipRunId:edit.source.clipRunId,clipEdit:edit};
  assert.throws(()=>api.planEditedTimeline([shot],{version:1,fps:24}),error=>error.code==="missing-handles"&&/first Shot/.test(error.message));
  for (const field of ["videoOverlapFrames","audioOverlapFrames"]) for (const value of [-1,.5,Infinity,undefined]) assert.equal(api.parseTimelineEdit({...edit,[field]:value}),null);
});
