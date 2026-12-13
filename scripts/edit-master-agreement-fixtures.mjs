#!/usr/bin/env node
/**
 * THE MASTER-AGREEMENT INSTRUMENT'S FIXTURES: one small cut rendered through the real master renderer, clean and with
 * one defect planted in each of seven more renders, so `lib/qa/edit_master_agreement.py --selftest` can show that it
 * passes the clean master and catches every defect at the check that names it.
 *
 *   node --experimental-strip-types --disable-warning=ExperimentalWarning --disable-warning=MODULE_TYPELESS_PACKAGE_JSON \
 *     --conditions react-server --import ./scripts/register-path-aliases.mjs scripts/edit-master-agreement-fixtures.mjs <work dir>
 *
 * Run from the repository root. CPU only: ffmpeg makes the takes, `renderEditSequence` renders each master. Every file,
 * the ComfyUI folders the renderer reads and writes, and the database path live under <work dir>; nothing else is read
 * or written. Writes <work dir>/manifest.json.
 *
 * The cut, 480x270 at 24 fps, is take 7's shape at a quarter of the size: 480x272 takes (1920x1088 / 4), a hard cut, an
 * 8-frame scene dissolve from the incoming take's own opening, each take's sound on A1 as a cut started from the plan
 * puts it, music on A2 under two shots and alone at the end, and a stretch of silence. Every plant is in the RENDER;
 * the instrument always reads the clean cut's plan.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const work = path.resolve(process.argv[2] ?? "");
if (!process.argv[2]) { console.error("usage: edit-master-agreement-fixtures.mjs <work dir>"); process.exit(2); }
/* The sandbox, before any application module reads its folders (they are captured when the module is evaluated). */
for (const [key, folder] of [["COMFY_OUTPUT_DIR", "comfy-output"], ["COMFY_INPUT_DIR", "comfy-input"], ["COMFY_MODELS_DIR", "comfy-models"],
  ["ZB_TEST_PROJECT_DATA_DIR", "project-data"], ["ZB_TEST_INGREDIENTS_DATA_DIR", "ingredients-data"]]) {
  process.env[key] = path.join(work, folder); mkdirSync(process.env[key], { recursive: true });
}
process.env.COCKPIT_DB_PATH = path.join(work, "cockpit.db");
/* A CPU fixture: the test suite's own pin, and no GPU query. */
process.env.COCKPIT_HARDWARE_PROFILE ||= "rtx5090";
process.env.ZB_NVIDIA_SMI = path.join(work, "no-nvidia-smi");

const { execFile } = await import("node:child_process");
const { promisify } = await import("node:util");
const { randomUUID } = await import("node:crypto");
const { refToPath, resolveFfmpeg, enhanceThreads } = await import("@/lib/comfy/ffmpeg");
const { stitchVideoEncodeArgs } = await import("@/lib/comfy/encode-args");
const { currentEncodeProfile } = await import("@/lib/system/hardware/encode-profile");
const { probeEditSequenceSource } = await import("@/lib/projects/edit-sequence-media");
const { editSequenceRenderFilter, renderEditSequence } = await import("@/lib/projects/edit-sequence-render");
const { planEditSequence } = await import("@/lib/projects/edit-sequence");
const { editPlanSamples } = await import("./edit-plan-samples.mjs");

const run = promisify(execFile), bin = await resolveFfmpeg();
const FPS = 24, W = 480, H = 270;

/**
 * Stereo, as LTX takes and the radio shelf's music are. A MONO source is not a fixture for this: the master's
 * `aformat=channel_layouts=stereo` upmixes it with swresample's default centre mix, -3 dB on each side, so every mono
 * gain reads 3 dB under the plan (measured on the first fixtures, 2026-11-23); that is the renderer's own behaviour.
 */
const sound = seed => `anoisesrc=d=6:c=pink:r=48000:a=0.3:seed=${seed},lowpass=f=8000,pan=stereo|c0=c0|c1=c0`;
/** A lossless take: smooth colour moving a few pixels a frame (every frame differs from the next), with its own sound. */
async function take(name, cb, cr, seed) {
  const ref = { filename: `${name}.mkv`, subfolder: "fixtures", type: "output" };
  mkdirSync(path.dirname(refToPath(ref)), { recursive: true });
  const picture = `nullsrc=s=480x272:r=${FPS},format=yuv420p,geq=lum='128+60*sin(2*PI*(X+3*N)/97)*cos(2*PI*(Y-2*N)/71)':cb=${cb}:cr=${cr}`;
  await run(bin, ["-nostdin", "-n", "-v", "error", "-f", "lavfi", "-i", picture, "-f", "lavfi", "-i", sound(seed),
    "-frames:v", "96", "-c:v", "ffv1", "-threads", "2", "-pix_fmt", "yuv420p", "-c:a", "pcm_s16le", "-shortest", refToPath(ref)]);
  return probeEditSequenceSource({ key: name, label: name, kind: "video", shotId: null, takeRunId: null, ref }, name);
}
async function music() {
  const ref = { filename: "music.wav", subfolder: "fixtures", type: "output" };
  await run(bin, ["-nostdin", "-n", "-v", "error", "-f", "lavfi", "-i", sound(4), "-c:a", "pcm_f32le", refToPath(ref)]);
  return probeEditSequenceSource({ key: "music", label: "music", kind: "audio", shotId: null, takeRunId: null, ref }, "music");
}

const [s1, s2, s3, m] = [await take("s1", 190, 90, 1), await take("s2", 70, 200, 2), await take("s3", 150, 170, 3), await music()];
const track = (id, kind, order, gain = 1) => ({ id, kind, label: id, order, muted: false, solo: false, locked: false, gain });
const clip = (id, sourceId, trackId, startFrame, inFrame, outFrame, patch = {}) => ({ id, sourceId, trackId, startFrame, inFrame, outFrame, holdFrames: 0,
  fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1, ...patch });
/** The clean cut, with any instance or track replaced by a plant. */
function cut(patch = {}) {
  const instances = [
    clip("a", s1.id, "v1", 0, 0, 30), clip("b", s2.id, "v1", 30, 6, 36), clip("c", s3.id, "v1", 60, 16, 46, { overlapFrames: 8 }),
    clip("a-sound", s1.id, "a1", 0, 0, 30), clip("b-sound", s2.id, "a1", 30, 6, 36), clip("c-sound", s3.id, "a1", 60, 16, 40),
    clip("music-under", m.id, "a2", 36, 4800, 4800 + 72000, { gain: 0.5 }), clip("music-alone", m.id, "a2", 96, 96000, 96000 + 72000),
  ].map(row => patch.instances?.[row.id] ? { ...row, ...patch.instances[row.id] } : row);
  return { version: 1, id: "fixture-cut", name: "Agreement fixture", fps: FPS, width: W, height: H, sources: [s1, s2, s3, m],
    tracks: [track("v1", "video", 0), track("a1", "audio", 0, patch.a1Gain ?? 1), track("a2", "audio", 1)], instances };
}
const PLANTS = {
  "clean": cut(),
  /* The middle shot reads one native frame late all through. */
  "in off by one": cut({ instances: { b: { inFrame: 7, outFrame: 37 } } }),
  /* The first shot plays one frame longer: the hard cut lands on frame 31, not 30. */
  "cut one frame late": cut({ instances: { a: { outFrame: 31 }, b: { startFrame: 31, inFrame: 7 } } }),
  /* The music that plays alone starts 480 samples (10 ms) earlier in its source, so it is heard 10 ms late. */
  "audio 10 ms late": cut({ instances: { "music-alone": { inFrame: 96000 - 480, outFrame: 96000 - 480 + 72000 } } }),
  /* A1 at 0.708, which is -3.0 dB. */
  "gain -3 dB": cut({ a1Gain: 0.7079457843841379 }),
  /* The scene dissolve over 12 frames where the plan has 8. */
  "dissolve weight": cut({ instances: { c: { overlapFrames: 12 } } }),
};

const masters = {};
for (const [name, sequence] of Object.entries(PLANTS)) {
  const ref = await renderEditSequence(sequence, "agreement-fixture", randomUUID());
  masters[name] = refToPath(ref);
}
/* CONTAIN, NOT COVER: the clean cut through the same graph with no picture sizes, which contains every take (the graph
   every master used before 2026-11-23), encoded with the master's own arguments. */
{
  const sequence = PLANTS.clean, plan = planEditSequence(sequence), inputs = sequence.sources.map(row => row);
  const script = path.join(work, "contain.ffmpeg"), file = path.join(work, "contain-not-cover.mp4");
  writeFileSync(script, editSequenceRenderFilter(plan, new Map(inputs.map((row, index) => [row.id, index]))));
  const threads = enhanceThreads();
  await run(bin, ["-nostdin", "-n", "-v", "error", ...inputs.flatMap(row => ["-threads", "2", "-i", refToPath(row.ref)]), "-filter_complex_threads", String(threads),
    "-filter_complex_script", script, "-map", "[outv]", "-map", "[outa]", ...stitchVideoEncodeArgs(currentEncodeProfile(), threads), "-c:a", "aac", "-b:a", "192k",
    "-r", String(FPS), "-frames:v", String(plan.durationFrames), "-t", String(plan.durationFrames / FPS), "-movflags", "+faststart", file]);
  masters["contain not cover"] = file;
}

const plan = planEditSequence(PLANTS.clean);
const samples = editPlanSamples({ plan, sequence: PLANTS.clean, sourcePath: source => refToPath(source.ref), frames: "all" });
writeFileSync(path.join(work, "samples.json"), `${JSON.stringify(samples)}\n`);
writeFileSync(path.join(work, "manifest.json"), `${JSON.stringify({ version: 1, samples: path.join(work, "samples.json"), masters }, null, 1)}\n`);
console.log(JSON.stringify({ ok: true, masters: Object.keys(masters).length, frames: plan.durationFrames }));
