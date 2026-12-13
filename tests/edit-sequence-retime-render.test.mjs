/**
 * RETIME RENDERS WHAT THE PREVIEW PLAYS (P5, spec §4.4 "Retime in the cut", no GPU): a picture slowed by repeating frames
 * exports each native frame exactly as many times as the shared sampler says, through its hold, beside an unretimed
 * clip that renders exactly as before. Real FFmpeg on a source whose every frame has its own brightness.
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
import { renderEditSequence, editSequenceRenderFilter } from "@/lib/projects/edit-sequence-render";
import { applyEditSequenceCommand, planEditSequence, sampleEditSequence } from "@/lib/projects/edit-sequence";

const run = promisify(execFile), bin = await resolveFfmpeg();
async function numbered() {
  /* An MP4, as the takes are: its 24 fps timestamps are exact. (A Matroska file's millisecond timestamps are not, and the
     shared rate conversion then shows a clip's next frame one output frame late at some In points, retimed or not; the
     retimed path restamps from the frame index and does not carry that jitter.) */
  const id = randomUUID(), ref = { filename: `${id}.mp4`, subfolder: "edit-sequence-retime-fixtures", type: "output" };
  await mkdir(path.dirname(refToPath(ref)), { recursive: true });
  await run(bin, ["-nostdin", "-n", "-f", "lavfi", "-i", "nullsrc=s=64x64:r=24,geq=lum='16+8*N':cb=128:cr=128", "-frames:v", "48", "-c:v", "libx264", "-qp", "0", "-preset", "ultrafast", "-threads", "2", "-pix_fmt", "yuv420p", refToPath(ref)]);
  return probeEditSequenceSource({ key: id, label: "numbered", kind: "video", shotId: null, takeRunId: null, ref }, id);
}
async function lumas(ref) {
  const { stdout } = await run(bin, ["-v", "error", "-threads", "2", "-i", refToPath(ref), "-an", "-filter_threads", "1", "-pix_fmt", "gray", "-f", "rawvideo", "-"], { encoding: "buffer", maxBuffer: 8 * 1024 * 1024 });
  return Array.from({ length: stdout.length / (64 * 64) }, (_, frame) => stdout[frame * 64 * 64 + 32 * 64 + 32]);
}

test("a retimed picture exports every native frame exactly as many times as the preview samples it", async () => {
  const source = await numbered(), original = await lumas(source.ref);
  const base = { version: 1, id: randomUUID(), name: "Retime parity", fps: 24, width: 64, height: 64, sources: [source],
    tracks: [{ id: "v1", kind: "video", label: "V1", order: 0, muted: false, solo: false, locked: false, gain: 1 }],
    instances: [
      { id: "slow", sourceId: source.id, trackId: "v1", startFrame: 0, inFrame: 5, outFrame: 13, holdFrames: 2, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1 },
      { id: "plain", sourceId: source.id, trackId: "v1", startFrame: 10, inFrame: 20, outFrame: 26, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1 },
    ] };
  const sequence = applyEditSequenceCommand(base, { kind: "retime", instanceId: "slow", repeat: 3, fit: "ripple" });
  const plan = planEditSequence(sequence);
  assert.equal(plan.durationFrames, 8 * 3 + 2 + 6, "eight native frames three times each, a two-frame hold, then the plain clip");
  const graph = editSequenceRenderFilter(plan, new Map([[source.id, 0]]));
  /* Every picture is restamped from its frame index (P6); only the retimed one runs on a clock three times slower. */
  assert.equal(graph.match(/settb=3\/24,setpts=N,/g)?.length, 1, "only the retimed picture's clock is slowed");
  assert.equal(graph.match(/settb=1\/24,setpts=N,/g)?.length, 1, "the plain picture keeps its own clock");
  const rendered = await lumas(await renderEditSequence(sequence, "retime-parity", randomUUID()));
  assert.equal(rendered.length, plan.durationFrames);
  const expected = Array.from({ length: plan.durationFrames }, (_, frame) => sampleEditSequence(plan, frame).video[0].layers[0].sourceFrame);
  assert.deepEqual(expected.slice(0, 26), [5, 5, 5, 6, 6, 6, 7, 7, 7, 8, 8, 8, 9, 9, 9, 10, 10, 10, 11, 11, 11, 12, 12, 12, 12, 12]);
  rendered.forEach((luma, frame) => assert.ok(Math.abs(luma - original[expected[frame]]) <= 3, `frame ${frame}: rendered ${luma}, native frame ${expected[frame]} is ${original[expected[frame]]}`));
});
