import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { resolveFfmpeg, refToPath, stitchProject } from "@/lib/comfy/ffmpeg";
import { probeTimelineEditSource } from "@/lib/projects/timeline-edit-media";
import { renderTimelineEditClip } from "@/lib/projects/timeline-edit-render";

const exec = promisify(execFile);
async function fixture(folder, name, level, frequency) {
  const ref = { filename: name + ".mp4", subfolder: folder, type: "output" };
  await fs.mkdir(path.dirname(refToPath(ref)), { recursive: true });
  await exec(await resolveFfmpeg(), ["-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i",
    `nullsrc=size=64x36:rate=24:duration=2,geq=lum='${level}+N':cb=128:cr=128`,
    "-f", "lavfi", "-i", `sine=frequency=${frequency}:sample_rate=48000:duration=2`,
    "-frames:v", "48", "-c:v", "libx264", "-crf", "0", "-g", "1", "-threads", "1", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-b:a", "192k", "-shortest", refToPath(ref)], { timeout: 30000 });
  return ref;
}
async function frameLevels(ref) {
  const { stdout } = await exec(await resolveFfmpeg(), ["-nostdin", "-v", "error", "-hwaccel", "none", "-threads", "1", "-i", refToPath(ref),
    "-map", "0:v:0", "-vf", "scale=1:1:flags=area", "-filter_threads", "1", "-pix_fmt", "rgb24", "-vsync", "0", "-f", "rawvideo", "-"],
  { encoding: "buffer", timeout: 60000, maxBuffer: 1024 * 1024 });
  return Array.from({ length: stdout.length / 3 }, (_, index) => stdout[index * 3]);
}
async function audioSamples(ref) {
  const { stdout } = await exec(await resolveFfmpeg(), ["-nostdin", "-v", "error", "-threads", "1", "-i", refToPath(ref),
    "-map", "0:a:0", "-vn", "-ac", "1", "-ar", "48000", "-f", "f32le", "-"], { encoding: "buffer", timeout: 60000, maxBuffer: 4 * 1024 * 1024 });
  return Array.from({ length: stdout.length / 4 }, (_, index) => stdout.readFloatLE(index * 4));
}
function tone(samples, centre, hz) {
  const from = Math.round((centre - .025) * 48000), count = 2400;
  let sine = 0, cosine = 0;
  for (let index = 0; index < count; index++) {
    const value = samples[from + index] ?? 0, phase = 2 * Math.PI * hz * (from + index) / 48000;
    sine += value * Math.sin(phase); cosine += value * Math.cos(phase);
  }
  return 2 * Math.hypot(sine, cosine) / count;
}

test("real frame-edited overlaps keep every cut, native source speed and independent audio handles", async () => {
  const folder = "timeline-overlap-" + randomUUID(), exportId = randomUUID();
  const refs = await Promise.all([["a", 30, 480], ["b", 90, 960], ["c", 150, 1440]].map(values => fixture(folder, ...values)));
  const sources = await Promise.all(refs.map(ref => probeTimelineEditSource(ref, null)));
  const edits = sources.map((source, index) => ({ version: 1, source, inFrame: index ? 12 : 0, outFrame: index ? 36 : 24,
    holdFrames: 0, outputFps: 24, ...(index === 1 ? { videoOverlapFrames: 6, audioOverlapFrames: 3 } : index === 2 ? { videoOverlapFrames: 0, audioOverlapFrames: 6 } : {}) }));
  const original = structuredClone(edits);
  const clips = [];
  for (let index = 0; index < edits.length; index++) clips.push({ ref: await renderTimelineEditClip(edits[index], folder, exportId, index), seconds: 1, edit: edits[index] });
  const result = await stitchProject({ clips, exactFrameCut: true, audio: null, fps: 24, aspect: "16:9", slug: folder, exportId, crossfade: 0 });
  assert.deepEqual(result.timeline.map(row => [row.start, row.seconds]), [[0, 1], [1, 1], [2, 1]]);
  const metadata = await probeTimelineEditSource(result.ref, null);
  assert.equal(metadata.frameCount, 72, "dissolves cannot shorten the three-second cut");
  assert.equal(metadata.fpsNumerator, 24); assert.equal(metadata.fpsDenominator, 1);
  const [actual, a, b, c] = await Promise.all([result.ref, ...refs].map(frameLevels));
  const near = (got, expected, reason) => assert.ok(Math.abs(got - expected) < 4, `${reason}: ${got} vs ${expected}`);
  near(actual[12], a[12], "first source is not slowed");
  near(actual[24], b[12], "incoming In lands exactly on its planned cut");
  near(actual[36], b[24], "trimmed source continues at native speed");
  near(actual[47], b[35], "Out remains exclusive after the dissolve");
  near(actual[48], c[12], "independent audio overlap leaves this video join hard");
  near(actual[71], c[35], "last source is not stretched or padded");
  assert.ok(actual[21] > a[21] + 10 && actual[21] < b[9] - 10, "picture mixes only during the selected video handle");
  const samples = await audioSamples(result.ref);
  assert.ok(tone(samples, .8, 480) > .06 && tone(samples, .8, 960) < .02, "B audio has not begun during the earlier video-only portion");
  assert.ok(tone(samples, .9375, 480) > .025 && tone(samples, .9375, 960) > .025, "three-frame audio overlap is audible in both source frequencies");
  assert.ok(tone(samples, 1.875, 960) > .025 && tone(samples, 1.875, 1440) > .025, "C audio overlaps before its independent hard video cut");
  assert.ok(tone(samples, 2.2, 1440) > .06 && tone(samples, 2.2, 960) < .02, "audio returns to the incoming source after the exact boundary");
  assert.deepEqual(edits, original, "preparing and stitching do not rewrite source identities or edit choices");
});

test("real rational-rate pre-roll and holds match the shared preview frame map at the unchanged cut", async () => {
  const { timelineEditMix, planEditedTimeline, timelineEditDurationFrames } = await import("@/lib/projects/timeline-edit");
  const folder="timeline-rational-"+randomUUID(), exportId=randomUUID(),ref={filename:"rational.mp4",subfolder:folder,type:"output"};
  await fs.mkdir(path.dirname(refToPath(ref)),{recursive:true});
  /* Six levels a frame, so one frame of slip (6) stands clear of the export's lossy noise. That noise is the crf
   * export's own: within 1 level on the Spark (aarch64), -1..+4 on GitHub's x86_64 runner (Ubuntu FFmpeg 6.1.1,
   * deterministic, measured 2026-12-13 at 2, 4, 5 and 6 levels a frame). At the earlier 2 a frame, a one-frame slip
   * hid inside that noise. */
  await exec(await resolveFfmpeg(),["-nostdin","-v","error","-y","-f","lavfi","-i","nullsrc=size=64x36:rate=24000/1001,geq=lum='16+6*N':cb=128:cr=128",
    "-f","lavfi","-i","sine=frequency=1000:sample_rate=48000","-frames:v","48","-c:v","libx264","-crf","0","-threads","1","-pix_fmt","yuv420p","-c:a","aac","-t","2.002",refToPath(ref)],{timeout:30000});
  const source=await probeTimelineEditSource(ref,null);
  assert.equal(source.fpsNumerator,24000);assert.equal(source.fpsDenominator,1001);
  const first={version:1,source,inFrame:0,outFrame:24,holdFrames:0,outputFps:24};
  const second={...first,inFrame:12,outFrame:36,holdFrames:2,videoOverlapFrames:6,audioOverlapFrames:3};
  const edits=[first,second],plan=planEditedTimeline(edits.map((clipEdit,index)=>({id:String(index),clip:ref,clipRunId:null,clipEdit})),{version:1,fps:24});
  const clips=[];
  for(let index=0;index<edits.length;index++)clips.push({ref:await renderTimelineEditClip(edits[index],folder,exportId,index),seconds:timelineEditDurationFrames(edits[index])/24,edit:edits[index]});
  const result=await stitchProject({clips,exactFrameCut:true,audio:null,fps:24,aspect:"16:9",slug:folder,exportId,crossfade:0});
  const [actual,original]=await Promise.all([result.ref,ref].map(frameLevels));
  assert.equal(actual.length,52);assert.deepEqual(result.timeline.map(row=>[row.start,row.seconds]),[[0,25/24],[25/24,27/24]]);
  const previewLevel=(frame,slip)=>timelineEditMix(plan,frame,"video").reduce((level,sample)=>level+original[Math.max(0,sample.sample.sourceFrame+slip)]*sample.weight,0);
  for(let frame=0;frame<actual.length;frame++){
    const expected=previewLevel(frame,0);
    assert.ok(Math.abs(actual[frame]-expected)<5,`output ${frame}: ${actual[frame]} vs preview ${expected}`);
  }
  assert.ok(actual.some((level,frame)=>Math.abs(level-previewLevel(frame,-1))>=5),"the comparison can tell a one-frame slip from the export's codec noise");
  const samples=await audioSamples(result.ref);
  assert.ok(tone(samples,1.5,1000)>.06,"rational conversion does not change audio pitch");
  assert.ok(tone(samples,2.12,1000)<.01,"explicit terminal hold does not repeat the source audio");
});
