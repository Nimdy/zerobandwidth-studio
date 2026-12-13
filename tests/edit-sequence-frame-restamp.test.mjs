/**
 * EVERY CUT RENDERS THE NATIVE FRAME THE PREVIEW NAMES, AT EVERY IN POINT, WHATEVER THE CONTAINER'S CLOCK (P6). P5 found
 * that a Matroska source's millisecond timestamps made the export show a clip's next frame one output frame late at some
 * In points: the shared rate conversion rounds a timestamp that was itself rounded. An MP4 written with a millisecond
 * timescale does the same; the takes (LTX MP4s at 1/12288) never did. The export now restamps each native frame from its
 * index in a time base of one native frame. This proves, on a source whose every frame has its own brightness, that each
 * of eighteen In points renders frame-exact for all three clocks, and that for the takes' own clock the legacy renderer
 * (unchanged, which never restamped) and the new one render the same frames: a cut that was right stays the same.
 * Real FFmpeg, isolated data (tests/setup.mjs). No GPU.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { resolveFfmpeg, refToPath } from "@/lib/comfy/ffmpeg";
import { probeEditSequenceSource } from "@/lib/projects/edit-sequence-media";
import { editSequenceRenderFilter, renderEditSequence } from "@/lib/projects/edit-sequence-render";
import { renderTimelineEditClip } from "@/lib/projects/timeline-edit-render";
import { planEditSequence, sampleEditSequence } from "@/lib/projects/edit-sequence";

const run = promisify(execFile), bin = await resolveFfmpeg();
const CONTAINERS = {
  "mp4 1/12288 (the takes' clock)": ["-c:v", "libx264", "-qp", "0", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-f", "mp4"],
  "mp4 1/1000": ["-c:v", "libx264", "-qp", "0", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-video_track_timescale", "1000", "-f", "mp4"],
  "matroska 1/1000": ["-c:v", "ffv1", "-pix_fmt", "yuv420p", "-f", "matroska"],
};
async function numbered(container) {
  const id = randomUUID(), ext = container.startsWith("matroska") ? "mkv" : "mp4", ref = { filename: `${id}.${ext}`, subfolder: "edit-sequence-restamp-fixtures", type: "output" };
  await mkdir(path.dirname(refToPath(ref)), { recursive: true });
  await run(bin, ["-nostdin", "-n", "-f", "lavfi", "-i", "nullsrc=s=64x64:r=24,geq=lum='16+8*N':cb=128:cr=128", "-frames:v", "24", "-threads", "2", ...CONTAINERS[container], refToPath(ref)]);
  return probeEditSequenceSource({ key: id, label: container, kind: "video", shotId: null, takeRunId: null, ref }, id);
}
async function lumas(ref) {
  const { stdout } = await run(bin, ["-v", "error", "-threads", "2", "-i", refToPath(ref), "-an", "-filter_threads", "1", "-pix_fmt", "gray", "-f", "rawvideo", "-"], { encoding: "buffer", maxBuffer: 16 * 1024 * 1024 });
  return Array.from({ length: stdout.length / (64 * 64) }, (_, frame) => stdout[frame * 64 * 64 + 32 * 64 + 32]);
}
/** Which native frame a rendered brightness is: the original frame whose brightness is nearest. */
const which = (original, luma) => original.reduce((best, value, frame) => Math.abs(value - luma) < Math.abs(original[best] - luma) ? frame : best, 0);
/** Eighteen clips of six native frames, In points 0 to 17, end to end on one track. */
function everyIn(source) {
  return { version: 1, id: randomUUID(), name: "Every In point", fps: 24, width: 64, height: 64, sources: [source],
    tracks: [{ id: "v1", kind: "video", label: "V1", order: 0, muted: false, solo: false, locked: false, gain: 1 }],
    instances: Array.from({ length: 18 }, (_, at) => ({ id: `in-${at}`, sourceId: source.id, trackId: "v1", startFrame: at * 6, inFrame: at, outFrame: at + 6,
      holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1 })) };
}

for (const container of Object.keys(CONTAINERS)) {
  test(`a ${container} source renders the sampler's native frame at every In point`, async () => {
    const source = await numbered(container), original = await lumas(source.ref);
    assert.equal(source.frameCount, 24);
    const sequence = everyIn(source), plan = planEditSequence(sequence);
    const rendered = (await lumas(await renderEditSequence(sequence, "restamp", randomUUID()))).map(luma => which(original, luma));
    const expected = Array.from({ length: plan.durationFrames }, (_, frame) => sampleEditSequence(plan, frame).video[0].layers[0].sourceFrame);
    const late = expected.flatMap((frame, at) => rendered[at] !== frame ? [`output ${at}: native ${rendered[at]} where the preview shows ${frame}`] : []);
    assert.deepEqual(late, [], "every output frame is the native frame the preview shows");
    assert.match(editSequenceRenderFilter(plan, new Map([[source.id, 0]])), /settb=1\/24,setpts=N,/, "each picture is restamped from its frame index");
  });
}

test("for the takes' own clock the legacy renderer, which never restamped, and the sequence export render the same frames", async () => {
  const source = await numbered("mp4 1/12288 (the takes' clock)"), original = await lumas(source.ref);
  for (const inFrame of [0, 1, 5, 7, 11]) {
    const edit = { version: 1, source: { ref: source.ref, clipRunId: null, sha256: source.sha256, byteLength: source.byteLength, frameCount: source.frameCount, fpsNumerator: 24, fpsDenominator: 1 },
      inFrame, outFrame: inFrame + 9, holdFrames: 2, outputFps: 24 };
    const legacy = (await lumas(await renderTimelineEditClip(edit, "restamp-legacy", randomUUID(), 0))).map(luma => which(original, luma));
    const sequence = { ...everyIn(source), instances: [{ id: "one", sourceId: source.id, trackId: "v1", startFrame: 0, inFrame, outFrame: inFrame + 9, holdFrames: 2, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1 }] };
    const now = (await lumas(await renderEditSequence(sequence, "restamp-now", randomUUID()))).map(luma => which(original, luma));
    assert.deepEqual(now, legacy, `In ${inFrame}`);
  }
});
