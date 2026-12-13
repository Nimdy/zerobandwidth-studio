import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, readFile, readdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";

/**
 * THE DGX SPARK'S EXPORT ENCODE (DGX unlock audit rank 6, 2026-09-26).
 *
 * The RTX 5090 keeps its arguments byte for byte; the Spark, OPTED IN with
 * COCKPIT_ENCODE_PROFILE=spark-master, stitches at `-preset slower -crf 16`
 * and makes the two files only the stitch reads — the timeline-edit clip and
 * the export's finishing pass — lossless. Unmeasured on the Spark, so it is
 * NOT the default there (corrected 2026-09-26): with no switch the Spark
 * exports exactly as the 5090 does. The first half of this file holds the
 * exact arrays; the second half runs the REAL ffmpeg on a tiny clip and reads
 * the x264 SEI out of what it wrote, because an argument array is a claim and
 * the encoder's own header is the value.
 */

const run = promisify(execFile);
/*
 * A PUBLISHED MASTER ASKS FOR ITS QUALITY REVIEW (2026-11-22). The review's owner is a recorder here: this file measures
 * the encoder, and on the Spark the real owner would queue a review and start the QA worker inside this test process.
 * What it records is the proof that the real export asks, once, with the master it published; the owner's own rules
 * (the Spark only, once per source) are tests/director-quality-after-export.test.mjs.
 */
const qualityAsks = [];
mock.module("@/lib/director/quality-review-server", { namedExports: {
  queueDirectorQualityReviewAfterExport: async (projectId, master) => { qualityAsks.push({ projectId, master }); },
} });
const ARGS = await import("@/lib/comfy/encode-args");
const E = await import("@/lib/system/hardware/encode-profile");
const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");

test("the 5090, every unknown machine and the Spark without its switch keep today's arguments byte for byte", () => {
  const profiles = [
    ...["rtx5090", "generic-nvidia", null].flatMap((machine) => [E.encodeProfileFor(machine), E.encodeProfileFor(machine, "spark-master")]),
    E.encodeProfileFor("dgx-spark"),
    E.encodeProfileFor("dgx-spark", "codec-default"),
  ];
  for (const profile of profiles) {
    assert.deepEqual(ARGS.stitchVideoEncodeArgs(profile, 7),
      ["-c:v", "libx264", "-threads", "7", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p"]);
    assert.deepEqual(ARGS.timelineEditEncode(profile, 16),
      { threads: 2, videoArgs: ["-c:v", "libx264", "-threads", "2", "-preset", "veryfast", "-crf", "16", "-pix_fmt", "yuv420p"] },
      "the edit intermediate stays on two threads at veryfast/16, whatever the host budget");
    for (const purpose of ["motion-polish", "stitch-intermediate"]) {
      assert.deepEqual(ARGS.enhanceEncodeArgs(profile, purpose, 6),
        ["-threads", "6", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "17", "-c:a", "copy"]);
    }
    assert.equal(ARGS.stitchTimeoutMs(profile, 10_000_000), 60 * 60 * 1000, "the hour, unchanged");
  }
});

test("the DGX Spark, opted in, stitches slower/16 in 8-bit 4:2:0 and makes only the stitch's own inputs lossless", () => {
  const spark = E.encodeProfileFor("dgx-spark", "spark-master");
  assert.deepEqual(ARGS.stitchVideoEncodeArgs(spark, 16),
    ["-c:v", "libx264", "-threads", "16", "-preset", "slower", "-crf", "16", "-pix_fmt", "yuv420p"]);
  assert.deepEqual(ARGS.timelineEditEncode(spark, 16),
    { threads: 16, videoArgs: ["-c:v", "libx264", "-threads", "16", "-preset", "veryfast", "-qp", "0", "-pix_fmt", "yuv420p"] });
  assert.deepEqual(ARGS.enhanceEncodeArgs(spark, "stitch-intermediate", 16),
    ["-threads", "16", "-c:v", "libx264", "-preset", "veryfast", "-qp", "0", "-pix_fmt", "yuv420p", "-c:a", "copy"]);
  assert.deepEqual(ARGS.enhanceEncodeArgs(spark, "motion-polish", 16),
    ["-threads", "16", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "17", "-c:a", "copy"],
    "Motion Polish is a preview the browser plays and a recipe that names crf17: unchanged on the Spark");
  assert.equal(ARGS.stitchTimeoutMs(spark, 1_000), 60 * 60 * 1000, "a short film keeps the hour");
  assert.ok(ARGS.stitchTimeoutMs(spark, 30_000) > 60 * 60 * 1000, "a long film at slower gets more than the hour");
  /* Without the switch, or with it set back, every one of them is the 5090's. */
  for (const off of [E.encodeProfileFor("dgx-spark"), E.encodeProfileFor("dgx-spark", "codec-default")]) {
    assert.deepEqual(ARGS.stitchVideoEncodeArgs(off, 16), ARGS.stitchVideoEncodeArgs(E.encodeProfileFor("rtx5090"), 16));
    assert.deepEqual(ARGS.timelineEditEncode(off, 16), ARGS.timelineEditEncode(E.encodeProfileFor("rtx5090"), 16));
    assert.equal(ARGS.stitchTimeoutMs(off, 30_000), 60 * 60 * 1000);
  }
});

/* ---------------------------------------------------------------- real ffmpeg -- */

const { resolveFfmpeg, refToPath, enhanceClipVideo } = await import("@/lib/comfy/ffmpeg");
const bin = await resolveFfmpeg();

/** The encoder's own record of how it was run, read out of the file it wrote. */
async function x264Options(ref) {
  const bytes = await readFile(refToPath(ref));
  const header = /x264 - core [^\u0000]*/.exec(bytes.toString("latin1"));
  assert.ok(header, `${ref.filename} carries an x264 SEI`);
  return header[0];
}

async function fixture() {
  const ref = { filename: `${randomUUID()}.mp4`, subfolder: "export-encode-tests", type: "output" };
  await mkdir(path.dirname(refToPath(ref)), { recursive: true });
  await run(bin, ["-y", "-f", "lavfi", "-i", "nullsrc=s=64x64:r=24,geq=lum='16+3*N':cb=128:cr=128", "-f", "lavfi", "-i", "sine=frequency=1000:sample_rate=48000",
    "-frames:v", "24", "-c:v", "libx264", "-threads", "2", "-crf", "0", "-pix_fmt", "yuv420p", "-c:a", "aac", "-t", "1", refToPath(ref)]);
  return ref;
}

async function asMachine(machine, encode, body) {
  const saved = { profile: process.env.COCKPIT_HARDWARE_PROFILE, encode: process.env.COCKPIT_ENCODE_PROFILE };
  process.env.COCKPIT_HARDWARE_PROFILE = machine;
  if (encode) process.env.COCKPIT_ENCODE_PROFILE = encode; else delete process.env.COCKPIT_ENCODE_PROFILE;
  resetRuntimePolicyCache();
  try {
    return await body();
  } finally {
    if (saved.profile === undefined) delete process.env.COCKPIT_HARDWARE_PROFILE; else process.env.COCKPIT_HARDWARE_PROFILE = saved.profile;
    if (saved.encode === undefined) delete process.env.COCKPIT_ENCODE_PROFILE; else process.env.COCKPIT_ENCODE_PROFILE = saved.encode;
    resetRuntimePolicyCache();
  }
}

test("the real finishing pass writes a lossless file for the stitch on the opted-in Spark, and CRF 17 for Motion Polish everywhere", async () => {
  const source = await fixture();
  await asMachine("dgx-spark", "spark-master", async () => {
    const forStitch = await enhanceClipVideo(source, "export-encode-tests/enhanced", `stitch-${randomUUID()}.mp4`, 32, { purpose: "stitch-intermediate" });
    assert.match(await x264Options(forStitch), /\bqp=0\b/, "lossless on the Spark");
    const polish = await enhanceClipVideo(source, "export-encode-tests/enhanced", `polish-${randomUUID()}.mp4`, 32);
    assert.match(await x264Options(polish), /\bcrf=17\.0\b/, "Motion Polish's preview stays CRF 17");
  });
  await asMachine("rtx5090", null, async () => {
    const forStitch = await enhanceClipVideo(source, "export-encode-tests/enhanced", `stitch-${randomUUID()}.mp4`, 32, { purpose: "stitch-intermediate" });
    assert.match(await x264Options(forStitch), /\bcrf=17\.0\b/, "the 5090's finishing pass is unchanged");
  });
  await asMachine("dgx-spark", "codec-default", async () => {
    const forStitch = await enhanceClipVideo(source, "export-encode-tests/enhanced", `stitch-${randomUUID()}.mp4`, 32, { purpose: "stitch-intermediate" });
    assert.match(await x264Options(forStitch), /\bcrf=17\.0\b/, "the switch restores CRF 17 on the Spark");
  });
  await asMachine("dgx-spark", null, async () => {
    const forStitch = await enhanceClipVideo(source, "export-encode-tests/enhanced", `stitch-${randomUUID()}.mp4`, 32, { purpose: "stitch-intermediate" });
    assert.match(await x264Options(forStitch), /\bcrf=17\.0\b/, "unmeasured, so NOT the Spark's default: no switch is CRF 17");
  });
  await asMachine("rtx5090", "spark-master", async () => {
    const forStitch = await enhanceClipVideo(source, "export-encode-tests/enhanced", `stitch-${randomUUID()}.mp4`, 32, { purpose: "stitch-intermediate" });
    assert.match(await x264Options(forStitch), /\bcrf=17\.0\b/, "the switch can never turn it on for the 5090");
  });
});

test("the real edited export is lossless in the middle and slower/16 at the end on the opted-in Spark, and exactly as before on the 5090", async () => {
  const store = await import("@/lib/projects/store");
  const { projectTimelineEditExpected } = await import("@/lib/projects/timeline-edit-authority");
  const { exportProject } = await import("@/lib/projects/export-server");
  const { probeTimelineEditSource } = await import("@/lib/projects/timeline-edit-media");
  const { createWholeTakeTimelineEdit } = await import("@/lib/projects/timeline-edit");

  async function exportOnce(name) {
    const ref = await fixture();
    const source = await probeTimelineEditSource(ref, "fixture");
    const project = await store.createProject({ name });
    const shot = await store.addShot(project.id, { label: "One", prompt: "A moment." });
    await store.updateShot(project.id, shot.id, { clip: ref, clipRunId: "fixture", durationSeconds: 1, status: "completed", stage: "done" });
    const edit = { ...createWholeTakeTimelineEdit(source, 24), inFrame: 2, outFrame: 20, holdFrames: 4 };
    await store.commitProjectTimelineEdits(project.id, projectTimelineEditExpected(await store.getProject(project.id)), [{ shotId: shot.id, edit }], { version: 1, fps: 24 });
    const exported = await exportProject(project.id);
    for (let tick = 0; tick < 300 && !qualityAsks.some((ask) => ask.projectId === project.id); tick++) await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepEqual(qualityAsks.filter((ask) => ask.projectId === project.id), [{ projectId: project.id, master: exported.ref }], "the export asks for its own master's review");
    const slug = (await store.getProject(project.id)).slug;
    const exportRoot = path.join(process.env.COMFY_OUTPUT_DIR, "export", slug);
    const [exportId] = (await readdir(exportRoot, { withFileTypes: true })).filter((entry) => entry.isDirectory() && /^[0-9a-f-]{36}$/.test(entry.name)).map((entry) => entry.name);
    const edited = { filename: "clip-0.mp4", subfolder: `export/${slug}/${exportId}/edited`, type: "output" };
    return { master: await x264Options(exported.ref), edited: await x264Options(edited), frames: (await probeTimelineEditSource(exported.ref, null)).frameCount };
  }

  const spark = await asMachine("dgx-spark", "spark-master", () => exportOnce(`Spark encode ${randomUUID().slice(0, 6)}`));
  assert.match(spark.edited, /\bqp=0\b/, "the edit intermediate is lossless on the Spark");
  assert.match(spark.master, /\bcrf=16\.0\b/, "the delivered master is CRF 16");
  assert.match(spark.master, /\bsubme=9\b/, "at preset slower (veryfast would write subme=2)");
  assert.equal(spark.frames, 22, "the edited cut keeps its exact length");

  const rtx = await asMachine("rtx5090", null, () => exportOnce(`5090 encode ${randomUUID().slice(0, 6)}`));
  assert.match(rtx.edited, /\bcrf=16\.0\b/);
  assert.match(rtx.edited, /\bsubme=2\b/, "veryfast/16, as before");
  assert.match(rtx.master, /\bcrf=18\.0\b/);
  assert.match(rtx.master, /\bsubme=2\b/, "veryfast/18, as before");
  assert.equal(rtx.frames, 22);
});
