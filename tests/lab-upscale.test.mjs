/**
 * THE UPSCALE TOOL (plan step 9): the master, the windows, the source.
 *
 * Driven with the REAL ffmpeg the Cockpit resolves, on synthetic clips in the
 * isolated output root, the real project store, the real ingredients store,
 * the real chain store and the real Lab admission. The GPU is never reached:
 * where a chain would admit a window Run, the test supplies the Run.
 *
 * Held here, each break-tested by deliberate mutation on 2026-09-26:
 *  - the master is 10-bit and its audio packets are the source's, byte for
 *    byte (break: drop `-c:a copy` from labMasterArgs);
 *  - the x2 window planner at 2176 never exceeds the ceiling, and the ceiling
 *    IS the one watched 49-frame window (break: raise the constant);
 *  - with that ceiling MEASURED (2026-09-26), a whole 121-frame 1920x1088 clip
 *    plans into windows that each fit it, and every window is admitted at the
 *    Lab's door (break: flip the status back to "unmeasured");
 *  - the ceiling is the watched window's LENGTH as well as its positions: no
 *    planned window is longer than 49 frames or decodes more pixels than the
 *    watched 3840x2176x49, at either target and any shape, and a 1280x720
 *    121-frame clip at 2x (54,912 positions, under the count) runs as 49-frame
 *    windows while the door refuses it in one pass by name (break: drop the
 *    length from the Upscale ceiling, have labMaxWindowFrames or labWindowFits
 *    ignore it, pass the Upscale plan only the count, or drop the door's
 *    length check);
 *  - an UNMEASURED ceiling still admits only the one watched window: the plan,
 *    the door, a Reproduce and a ladder each refuse the rest by name, reached
 *    by injecting the same ceiling marked unmeasured through the seams the
 *    code reads it from, and POST /api/lab/runs itself refuses a direct Run,
 *    reached through mock.module because a route file has no seam (break:
 *    return early from refuseUnmeasuredCeiling, drop the plan's refusal
 *    branch, drop the ladder's, or have the route pass a watched scope);
 *  - an upscale of a shot's clip leaves the source file and the project record
 *    untouched, writes new files beside the source, and its candidate is used
 *    only while the file is still the bytes the chain recorded (break: drop
 *    the byte check in useLabChainCandidate);
 *  - a clip past the latent ceiling is refused at the Lab's door by name,
 *    whoever posts it (break: skip refuseClipsPastCeiling);
 *  - a window Run that fails (a guardian refusal) ends the chain in its own
 *    words and nothing is re-admitted;
 *  - a shot cannot be pinned to the Lab-only package, which sits in no
 *    shot-lane registry (break: add it to LTX_PACKAGE_IDS).
 */
import { after, mock, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { register } from "node:module";
import { fileSha256, writeClip } from "./lab-media-fixtures.mjs";

// The Lab routes import "next/server", which Node resolves only with its extension.
register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

process.env.COMFY_URL = "http://127.0.0.1:9";
const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
after(() => { process.env.COCKPIT_HARDWARE_PROFILE = previousProfile; });

const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
resetRuntimePolicyCache();
const master = await import("@/lib/lab/lab-master");
const media = await import("@/lib/lab/lab-media-server");
const windows = await import("@/lib/lab/lab-windows");
const upscale = await import("@/lib/lab/lab-upscale-server");
const chains = await import("@/lib/lab/lab-chain-server");
const chainStore = await import("@/lib/lab/lab-chain-store");
const tools = await import("@/lib/lab/lab-tools-server");
const lab = await import("@/lib/lab/lab-run-server");
const contract = await import("@/lib/lab/lab-run-contract");
const inputs = await import("@/lib/lab/lab-inputs-server");
const store = await import("@/lib/projects/store");
const ingredients = await import("@/lib/projects/ingredients-store");
const shotEffects = await import("@/lib/projects/shot-clip-effect-workflow-package-server");
const selection = await import("@/lib/comfy/ltx-package-selection");
const { ltxCandidateRecipe } = await import("@/lib/projects/run-evidence");
const { ACCEPTED_LTX_PACKAGE_IDS } = await import("@/lib/receipts/ltx-accepted-packages");
const { WORKFLOW_CATALOG_MANIFEST } = await import("@/lib/comfy/workflow-catalog-manifest");
const { compileWorkflowPackage } = await import("@/lib/comfy/workflow-package-server");
const queueAdmin = await import("@/lib/projects/queue-admin");
const { summarizeLabQueue } = await import("@/lib/lab/lab-queue");

const { LAB_MODES } = await import("@/lib/lab/lab-modes");
const LAB_PACKAGE = "ltx25-lab-pixel-upscaler-x2";
/* The real ceiling, measured on the Spark (lib/lab/lab-windows.ts): only the machine is supplied. */
const SPARK = { hardwareProfileId: () => "dgx-spark" };
/*
 * The x2 ceiling is measured, so the unmeasured branch is reached by handing
 * the code the SAME ceiling marked unmeasured, through the seams it reads the
 * ceiling from: the Upscale plan's `ceiling`, and the Lab door's and the
 * ladder plan's `latentCeiling`.
 */
const unmeasuredCeiling = () => ({ ...LAB_MODES.upscale.latentCeiling, status: "unmeasured" });
const UNMEASURED_PLAN = { ...SPARK, ceiling: unmeasuredCeiling };
const UNMEASURED_DOOR = { latentCeiling: (mode) => (mode === "upscale" ? unmeasuredCeiling() : LAB_MODES[mode].latentCeiling) };
const NO_KICK = { ensureWorker: () => undefined, hardwareProfileId: () => "dgx-spark" };
const templatesDir = path.resolve(import.meta.dirname, "..", "templates");

function revision(packageId) {
  const entry = WORKFLOW_CATALOG_MANIFEST.find((candidate) => candidate.id === packageId);
  return `${entry.id}@sha256:${entry.expectedRawSha256}`;
}

test("the master's argv is a resample and a 10-bit encode: no interpolation, no sharpening, the audio copied", () => {
  const geometry = master.labMasterGeometry({ width: 1920, height: 1088 }, "4k");
  assert.deepEqual(geometry.scale, { width: 3840, height: 2176 });
  assert.deepEqual(geometry.crop, { width: 3840, height: 2160, x: 0, y: 8 }, "1920x1088 lands on UHD by an 8-row crop top and bottom, recorded");
  assert.deepEqual(master.labMasterArgs({ video: "/in.mp4", audio: "/in.mp4", output: "/out.mp4", geometry, encoder: "libx265-main10", threads: 16 }), [
    "-hide_banner", "-nostdin", "-loglevel", "error", "-y",
    "-i", "/in.mp4", "-i", "/in.mp4",
    "-map", "0:v:0", "-map", "1:a:0", "-c:a", "copy",
    "-vf", "scale=3840:2176:flags=lanczos+accurate_rnd+full_chroma_int,crop=3840:2160:0:8,format=yuv420p10le",
    "-fps_mode", "passthrough",
    /* x265 takes a thread POOL: as `-threads 16` it would be 16 frame threads, which x265 refuses to open. */
    "-c:v", "libx265", "-preset", "slow", "-crf", "12", "-pix_fmt", "yuv420p10le", "-profile:v", "main10", "-tag:v", "hvc1", "-x265-params", "log-level=error:pools=16",
    "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709",
    "-movflags", "+faststart",
    "/out.mp4",
  ]);
  const x264 = master.labMasterArgs({ video: "/in.mp4", audio: null, output: "/out.mp4", geometry: master.labModelOutputGeometry({ width: 3840, height: 2176 }, "2x"), encoder: "libx264-high10", threads: 4 });
  assert.ok(x264.includes("-an"), "a silent source's master has no audio");
  assert.equal(x264[x264.indexOf("-vf") + 1], "format=yuv420p10le", "after a model at 2x, no resample and no crop");
  assert.deepEqual(x264.slice(x264.indexOf("-c:v"), x264.indexOf("-c:v") + 12), ["-c:v", "libx264", "-threads", "4", "-preset", "slow", "-crf", "12", "-pix_fmt", "yuv420p10le", "-profile:v", "high10"]);
  for (const argv of [x264, master.labProxyArgs({ master: "/m.mp4", output: "/p.mp4", audioCodec: "aac", threads: 4 })]) {
    assert.equal(argv.some((arg) => /minterpolate|unsharp|noise=|grain/i.test(arg)), false, "no interpolation, sharpening or grain");
  }
  assert.equal(master.labMasterEncoder({ libx265TenBit: false, libx264TenBit: false }), null, "no 10-bit encoder is a refusal, never an 8-bit master");
  /* A shape that is not UHD's fits inside it and is never cropped. */
  const square = master.labMasterGeometry({ width: 1024, height: 1024 }, "4k");
  assert.equal(square.crop, null);
  assert.deepEqual(square.output, { width: 2160, height: 2160 });
});

test("a real master is 10-bit and carries the source's audio packets byte for byte", async () => {
  const clip = await writeClip({ subfolder: `lab-test/${randomUUID()}`, filename: "source.mp4", frames: 25 });
  const directory = path.dirname(clip.path);
  const written = await media.writeLabMaster({
    video: clip.path,
    audioSource: clip.path,
    audioCodec: "aac",
    geometry: master.labMasterGeometry({ width: 256, height: 144 }, "2x"),
    master: path.join(directory, "source.master.mp4"),
    proxy: path.join(directory, "source.proxy.mp4"),
    expectedFrames: 25,
  });
  const [probeMaster, probeProxy] = await Promise.all([media.probeLabVideo(path.join(directory, "source.master.mp4")), media.probeLabVideo(path.join(directory, "source.proxy.mp4"))]);
  assert.equal(probeMaster.pixelFormat, "yuv420p10le", "the master is 10-bit");
  assert.equal(probeProxy.pixelFormat, "yuv420p", "the proxy is 8-bit, for the browser");
  assert.deepEqual([probeMaster.width, probeMaster.height, probeMaster.frames], [512, 288, 25]);
  const sourceAudio = await media.encodedAudioSha256(clip.path);
  assert.ok(sourceAudio);
  assert.equal(await media.encodedAudioSha256(path.join(directory, "source.master.mp4")), sourceAudio, "the audio packets are the source's");
  assert.equal(written.audio.master, sourceAudio);
  assert.ok(written.argv.includes("copy"));
  /* And nothing is ever written over: a second master to the same name is refused, the first left as it was. */
  const before = await fileSha256(path.join(directory, "source.master.mp4"));
  await assert.rejects(media.writeLabMaster({
    video: clip.path, audioSource: clip.path, audioCodec: "aac", geometry: master.labMasterGeometry({ width: 256, height: 144 }, "2x"),
    master: path.join(directory, "source.master.mp4"), proxy: path.join(directory, "other.proxy.mp4"), expectedFrames: 25,
  }), /already exists; a Lab output never replaces a file/);
  assert.equal(await fileSha256(path.join(directory, "source.master.mp4")), before);
});

test("the x2 window planner at 2176 never exceeds the ceiling, and the ceiling is the one watched 49-frame window", () => {
  const hd = { width: 1920, height: 1088 };
  const ceiling = LAB_MODES.upscale.latentCeiling;
  assert.equal(windows.labPixelUpscaleShortSide(hd, "4k"), 2176);
  assert.equal(windows.labPixelUpscaleShortSide({ width: 1920, height: 1080 }, "4k"), 2176, "1080 reads at 1088 too: both latent sides even");
  /* The constant is exactly one 49-frame window at a 16:9 4K output: 7 x 68 x 120. Raising it without the measurement fails here. */
  assert.equal(windows.LAB_PIXEL_UPSCALE_MAX_LATENT_POSITIONS, windows.labLatentPositions({ ...hd, frames: 49 }, 2176));
  assert.equal(windows.LAB_PIXEL_UPSCALE_MAX_LATENT_POSITIONS, 57_120);
  assert.equal(windows.LAB_PIXEL_UPSCALE_MAX_WINDOW_FRAMES, 49);
  assert.equal(windows.LAB_PIXEL_UPSCALE_CEILING_STATUS, "measured");
  assert.deepEqual([ceiling.positions, ceiling.frames, ceiling.status], [57_120, 49, "measured"], "the Upscale mode admits under that measured window: its positions AND its length");
  assert.equal(windows.labMaxWindowFrames(hd, 2176, ceiling), 49);
  for (const frames of [17, 49, 50, 97, 121, 241, 2328]) {
    for (const clip of [hd, { width: 1088, height: 1920 }, { width: 1024, height: 1024 }]) {
      const plan = windows.labWindowing({ ...clip, frames }, 2176, ceiling);
      assert.equal(plan.refusal, null, `${frames} frames of ${clip.width}x${clip.height}`);
      for (const entry of plan.plan) {
        assert.ok(windows.labLatentPositions({ ...clip, frames: entry.frames }, 2176) <= windows.LAB_PIXEL_UPSCALE_MAX_LATENT_POSITIONS, `window ${entry.index} fits`);
        assert.equal((entry.frames - 1) % 8, 0, "every window is 8n+1 frames, so LTX returns all of them");
      }
      assert.equal(plan.plan.at(-1).startFrame + plan.plan.at(-1).frames, frames, "the last window ends on the last frame");
    }
  }
  /* A clip that fits in one pass but is not 8n+1 is two passes from each end, never a shorter result. */
  assert.deepEqual(windows.labWindowing({ ...hd, frames: 50 }, 544, { positions: 8236 }).plan.map((entry) => [entry.startFrame, entry.frames]), [[0, 49], [1, 49]]);
});

/* What was watched: 49 frames decoded at 3840x2176. */
const WATCHED_DECODED_PIXELS = 3840 * 2176 * 49;

test("no x2 window is longer, or decodes more pixels, than the one watched window, at either target and any shape", () => {
  const ceiling = LAB_MODES.upscale.latentCeiling;
  assert.equal(WATCHED_DECODED_PIXELS, 409_436_160);
  /*
   * The shapes a position count alone let through as ONE pass (2026-09-26
   * review): each fits 57,120 positions whole, and each is longer than 49
   * frames. They run as 49-frame windows now (break: drop `frames` from the
   * Upscale ceiling, or have labMaxWindowFrames or labWindowFits ignore it).
   */
  for (const [clip, target, frames, shortSide, size] of [
    [{ width: 1280, height: 720 }, "2x", 121, 1408, { width: 2496, height: 1408 }],
    [{ width: 1024, height: 1024 }, "4k", 89, 2176, { width: 2176, height: 2176 }],
    [{ width: 1024, height: 1024 }, "2x", 97, 2048, { width: 2048, height: 2048 }],
  ]) {
    const label = `${frames} frames of ${clip.width}x${clip.height} at ${target}`;
    assert.equal(windows.labPixelUpscaleShortSide(clip, target), shortSide, label);
    assert.deepEqual(windows.labGenerationSize(clip, shortSide), size, label);
    assert.ok(windows.labLatentPositions({ ...clip, frames }, shortSide) <= ceiling.positions, `${label}: by positions alone, one pass`);
    const plan = windows.labWindowing({ ...clip, frames }, shortSide, ceiling);
    assert.equal(plan.refusal, null, label);
    assert.ok(plan.plan.length > 1, `${label} is cut`);
    assert.deepEqual([...new Set(plan.plan.map((entry) => entry.frames))], [49], `${label}: every window is the watched length`);
  }
  /* And the property, over shapes wider, squarer and taller than 16:9 and lengths either side of a window. */
  const shapes = [
    { width: 1920, height: 1088 }, { width: 1088, height: 1920 }, { width: 1280, height: 720 }, { width: 1024, height: 1024 },
    { width: 640, height: 480 }, { width: 1920, height: 804 }, { width: 1536, height: 512 }, { width: 720, height: 1280 },
  ];
  for (const clip of shapes) {
    for (const target of ["4k", "2x"]) {
      const shortSide = windows.labPixelUpscaleShortSide(clip, target);
      if (shortSide === null) continue;
      const size = windows.labGenerationSize(clip, shortSide);
      for (const frames of [17, 33, 49, 50, 57, 89, 97, 121, 241]) {
        const label = `${frames} frames of ${clip.width}x${clip.height} at ${target} (${size.width}x${size.height})`;
        const plan = windows.labWindowing({ ...clip, frames }, shortSide, ceiling);
        if (plan.refusal) {
          /* A wide 4K frame fits too few frames under the positions to cut into windows; the length bound never refuses a clip the positions alone would run. */
          assert.equal(windows.labWindowing({ ...clip, frames }, shortSide, { positions: ceiling.positions }).refusal, plan.refusal, `${label}: refused by its positions, never by its length`);
          continue;
        }
        for (const entry of plan.plan) {
          assert.ok(windows.labLatentPositions({ ...clip, frames: entry.frames }, shortSide) <= ceiling.positions, `${label}: window ${entry.index} fits the positions`);
          assert.ok(windows.labLatentFrames(entry.frames) <= 7, `${label}: window ${entry.index} is ${entry.frames} frames, no longer than the watched 49`);
          assert.ok(size.width * size.height * entry.frames <= WATCHED_DECODED_PIXELS, `${label}: window ${entry.index} decodes no more pixels than the watched window`);
        }
        assert.equal(plan.plan.at(-1).startFrame + plan.plan.at(-1).frames, frames, `${label}: the last window ends on the last frame`);
      }
    }
  }
});

test("with the measured x2 ceiling, a whole 121-frame 1920x1088 clip plans into windows that each fit 57,120, and every window is admitted at the Lab's door", async () => {
  /* The shape of the clip the ceiling was measured on (Lab Run 7de6ba7b): 1920x1088, 121 frames. */
  const hd = { width: 1920, height: 1088 };
  const clip = await writeClip({ subfolder: `lab-test/${randomUUID()}`, filename: "hd121.mp4", ...hd, frames: 121 });
  const stored = await inputs.storeLabVideoFile(clip.path, "mp4");
  const request = { source: { kind: "upload", sha256: stored.sha256 }, target: "4k", engine: "ltx-pixel-x2", firstWindowOnly: false };

  /* Nothing but the machine is supplied: the ceiling is the real one. */
  const plan = await upscale.planLabUpscale(request, SPARK);
  assert.equal(plan.refusal, null, plan.refusal ?? "");
  assert.deepEqual([plan.source.facts.width, plan.source.facts.height, plan.source.facts.frames], [1920, 1088, 121]);
  assert.deepEqual([plan.model.ceiling.positions, plan.model.ceiling.status], [57_120, "measured"]);
  assert.deepEqual(plan.model.outputSize, { width: 3840, height: 2176 });
  assert.ok(windows.labLatentPositions({ ...hd, frames: 121 }, plan.model.shortSide) > 57_120, "in one pass the whole clip is past the ceiling, so it is cut");
  const planned = plan.model.windows;
  assert.ok(planned.length > 1);
  for (const [index, entry] of planned.entries()) {
    assert.ok(windows.labLatentPositions({ ...hd, frames: entry.frames }, plan.model.shortSide) <= 57_120, `window ${index + 1} fits the measured window`);
    assert.equal((entry.frames - 1) % 8, 0, "8n+1 frames, so LTX returns all of them");
    if (index > 0) assert.ok(entry.startFrame < planned[index - 1].startFrame + planned[index - 1].frames, "each window overlaps the one before it");
  }
  assert.equal(planned[0].startFrame, 0);
  assert.equal(planned.at(-1).startFrame + planned.at(-1).frames, 121, "the last window ends on the last frame");
  assert.ok(plan.model.largestWindowPositions <= 57_120);
  /* The same clip under the same ceiling marked unmeasured is refused: the status is what admits it. */
  assert.match((await upscale.planLabUpscale(request, UNMEASURED_PLAN)).refusal ?? "", /window ceiling is unmeasured/);

  const { done, admitted } = await runChainThroughTheDoor(request, plan, { width: 3840, height: 2160 });
  assert.equal(done.status, "completed", done.error ?? "");
  assert.equal(admitted.length, planned.length, "every planned window was admitted, one Run each");
  for (const [index, entry] of admitted.entries()) {
    assert.equal(entry.scope?.watchedWindow, false, "a whole-clip chain's window is never the watched window, and the measured ceiling does not need one");
    assert.equal(done.windows[index].runId, entry.runs[0].runId);
    assert.deepEqual([entry.cut.width, entry.cut.height, entry.cut.frames], [1920, 1088, planned[index].frames], "the door probed exactly this window");
    assert.ok(windows.labLatentPositions(entry.cut, 2176) <= 57_120);
  }
});

/**
 * Admit a planned whole-clip chain and run its windows through the REAL Lab
 * door under the real ceiling. Only the worker is not kicked, so nothing
 * renders; a render's answers are faked. Returns the finished chain and each
 * admitted window with the clip the door probed.
 */
async function runChainThroughTheDoor(request, plan, masterSize) {
  const chain = await upscale.admitLabUpscale(
    { ...request, planSha256: plan.planSha256 },
    { ...SPARK, start: (input) => tools.startLabChain({ ...input, start: () => undefined }) },
  );
  const door = { ...NO_KICK, compile: (input) => compileWorkflowPackage(input, { workflowsDir: templatesDir }) };
  const jobStore = await import("@/lib/projects/gpu-job-store");
  const admitted = [];
  await chains.runLabChain(chain.chainId, {
    admit: async (runRequest, _overrides, scope) => {
      const runs = await lab.admitLabRuns(runRequest, door, scope);
      admitted.push({ runRequest, scope, runs });
      return runs;
    },
    getJob: (id) => ({ id, status: "succeeded", stopRequested: false, lastError: null }),
    readRun: (id) => ({ runId: id, output: { ref: { filename: `${id}.mp4`, subfolder: "lab-test/windows", type: "output" }, sha256: "a".repeat(64), byteLength: 10, mediaKind: "video" } }),
    join: async (input) => { await fs.mkdir(path.dirname(input.output), { recursive: true }); await fs.writeFile(input.output, "joined"); },
    master: async (input) => {
      for (const file of [input.master, input.proxy]) { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, path.basename(file)); }
      return { argv: ["ffmpeg"], proxyArgv: ["ffmpeg"], encoder: "libx265-main10", master: { ...masterSize, frames: plan.source.facts.frames, pixelFormat: "yuv420p10le" }, proxy: {}, audio: { source: null, master: null, proxy: null } };
    },
    sleep: async () => undefined,
    pollMs: 0,
  });
  for (const entry of admitted) {
    assert.equal(jobStore.getJob(entry.runs[0].runId).status, "queued", "an ordinary Run on the ledger");
    entry.cut = await media.probeLabVideo((await inputs.resolveLabInput(entry.runRequest.inputs[0])).path);
  }
  return { done: chainStore.readLabChainForWorker(chain.chainId), admitted };
}

test("the x2 ceiling bounds a window's length as well as its positions: a 720p clip at 2x runs as 49-frame windows, and the door refuses it in one pass by name", async () => {
  /*
   * The review's probe (2026-09-26): 1280x720, 121 frames, 2x. At 2496x1408
   * one pass over all of it is 16 x 44 x 78 = 54,912 positions, under
   * 57,120, so positions alone admitted it whole: 16 latent frames, one
   * temporal decode tile, 3.9% more decoded pixels than the one 49-frame
   * window that was watched.
   */
  const clipSize = { width: 1280, height: 720 };
  const clip = await writeClip({ subfolder: `lab-test/${randomUUID()}`, filename: "sd121.mp4", ...clipSize, frames: 121, audio: false });
  const stored = await inputs.storeLabVideoFile(clip.path, "mp4");
  const request = { source: { kind: "upload", sha256: stored.sha256 }, target: "2x", engine: "ltx-pixel-x2", firstWindowOnly: false };
  const whole = windows.labLatentPositions({ ...clipSize, frames: 121 }, 1408);
  assert.equal(whole, 54_912);
  assert.ok(whole <= 57_120, "by positions alone the whole clip is one pass");
  assert.ok(2496 * 1408 * 121 > WATCHED_DECODED_PIXELS, "and that pass decodes more than the watched window did");

  /* The plan, with nothing but the machine supplied: the ceiling is the real one. */
  const plan = await upscale.planLabUpscale(request, SPARK);
  assert.equal(plan.refusal, null, plan.refusal ?? "");
  assert.equal(plan.model.shortSide, 1408);
  assert.deepEqual(plan.model.outputSize, { width: 2496, height: 1408 });
  assert.equal(plan.model.windowFrames, 49, "the longest window is the watched one's length");
  const planned = plan.model.windows;
  assert.ok(planned.length > 1, "the clip is cut");
  for (const entry of planned) {
    assert.equal(entry.frames, 49);
    assert.ok(2496 * 1408 * entry.frames <= WATCHED_DECODED_PIXELS);
  }
  assert.equal(planned.at(-1).startFrame + planned.at(-1).frames, 121, "the last window ends on the last frame");

  /* Every planned window is admitted at the REAL door. */
  const { done, admitted } = await runChainThroughTheDoor(request, plan, { width: 2496, height: 1408 });
  assert.equal(done.status, "completed", done.error ?? "");
  assert.equal(admitted.length, planned.length);
  for (const [index, entry] of admitted.entries()) {
    assert.deepEqual([entry.cut.width, entry.cut.height, entry.cut.frames], [1280, 720, planned[index].frames], "the door probed exactly this window");
  }

  /*
   * THE DOOR, for anything that asks directly: the whole clip in one pass is
   * refused by name, a direct Run and several seeds alike, and nothing is
   * created (break: drop the length check in refuseClipsPastCeiling).
   */
  const jobStore = await import("@/lib/projects/gpu-job-store");
  const before = jobStore.listActiveWorkflowPackageJobs().length;
  const door = { ...NO_KICK, compile: (input) => compileWorkflowPackage(input, { workflowsDir: templatesDir }) };
  const direct = (seeds) => contract.parseLabRunRequest({
    mode: "upscale", packageId: LAB_PACKAGE, expectedRevision: revision(LAB_PACKAGE), prompt: "",
    inputs: [stored.sha256], slotValues: { shortSide: 1408, loraStrength: 1 }, seeds,
  });
  for (const seeds of [[42], [42, 43]]) {
    await assert.rejects(lab.admitLabRuns(direct(seeds), door), (error) => {
      assert.equal(error.status, 400);
      assert.match(error.message, /Input 1 is 121 frames at 1280x720: one pass would hold 16 latent frames, longer than the 49-frame window \(7 latent frames\) the ceiling was set by \(measured\)/);
      return true;
    }, `seeds ${seeds.join(", ")}`);
  }
  assert.equal(jobStore.listActiveWorkflowPackageJobs().length, before, "nothing was admitted");
});

test("an upscale of a shot's clip leaves the source and the project untouched, and its candidate is used only on its own bytes", async () => {
  const project = await store.createProject({ name: `Lab upscale ${randomUUID().slice(0, 6)}` });
  const shot = await store.addShot(project.id, { label: "Walkway", prompt: "A figure walks." });
  const clip = await writeClip({ subfolder: `video/lab-upscale-test-${randomUUID().slice(0, 8)}`, filename: `${shot.id}_take_00001_.mp4`, frames: 25 });
  await store.updateShot(project.id, shot.id, { clip: clip.ref, clipRunId: null, status: "completed", stage: "done" });
  const projectBefore = await store.getProject(project.id);
  const source = { kind: "shot-clip", projectId: project.id, shotId: shot.id };

  const plan = await upscale.planLabUpscale({ source, target: "2x", engine: "master", firstWindowOnly: false });
  assert.equal(plan.refusal, null);
  assert.ok(plan.planSha256);
  assert.equal(plan.geometry.output.width, 512);
  await assert.rejects(upscale.admitLabUpscale({ source, target: "2x", engine: "master", firstWindowOnly: false, planSha256: "0".repeat(64) }), /The plan changed since the page showed it/);

  let started = null;
  const chain = await upscale.admitLabUpscale(
    { source, target: "2x", engine: "master", firstWindowOnly: false, planSha256: plan.planSha256 },
    { start: (input) => { started = tools.startLabChain({ ...input, start: () => undefined }); return started; } },
  );
  await chains.runLabChain(chain.chainId);
  const done = chainStore.readLabChainForWorker(chain.chainId);
  assert.equal(done.status, "completed", done.error ?? "");
  assert.equal(done.result.sourceCheck.unchanged, true);
  assert.equal(done.result.master.pixelFormat, "yuv420p10le");
  assert.equal(done.result.master.ref.subfolder, clip.ref.subfolder, "the master is written beside the source");
  assert.notEqual(done.result.master.ref.filename, clip.ref.filename);
  assert.equal(await media.encodedAudioSha256(path.join(process.env.COMFY_OUTPUT_DIR, done.result.master.ref.subfolder, done.result.master.ref.filename)), await media.encodedAudioSha256(clip.path));

  /* THE SOURCE IS UNTOUCHED: its bytes, and the whole project record. */
  assert.equal(await fileSha256(clip.path), clip.sha256);
  assert.deepEqual(await store.getProject(project.id), projectBefore, "the project and shot records are exactly as they were");

  /* A candidate beside the shot, adopted only while the file is the bytes the chain recorded. */
  const candidate = await ingredients.getRenderById(chain.chainId);
  assert.equal(candidate.candidateKind, "clip-effect");
  assert.equal(candidate.labChain.chainId, chain.chainId);
  assert.deepEqual(candidate.video, done.result.proxy.ref);
  const proxyPath = path.join(process.env.COMFY_OUTPUT_DIR, candidate.video.subfolder, candidate.video.filename);
  const original = await fs.readFile(proxyPath);
  const use = () => shotEffects.useShotClipEffectCandidate({ projectId: project.id, shotId: shot.id, candidateId: chain.chainId }, { hardwareProfileId: () => "dgx-spark" });
  await fs.writeFile(proxyPath, Buffer.concat([original, Buffer.from("tampered")]));
  await assert.rejects(use(), /not the bytes the chain recorded/);
  assert.deepEqual((await store.getProject(project.id)).shots[0].clip, clip.ref, "a refused use leaves the shot's clip");
  await fs.writeFile(proxyPath, original);
  const used = await use();
  assert.deepEqual(used.shot.clip, candidate.video);
  assert.equal(used.shot.clipRunId ?? null, null, "a chain names no single Run");
  assert.deepEqual(used.shot.takes.at(-1).clip, clip.ref, "the replaced clip is a past take");
  assert.equal(used.candidates.find((entry) => entry.id === chain.chainId).inUse, true);
  assert.equal(await fileSha256(clip.path), clip.sha256, "and the source file is still untouched");
});

test("the x2 engine's chain: a silent source gets a derived track, windows run one at a time, and a failed window ends it in its own words", async () => {
  const clip = await writeClip({ subfolder: `lab-test/${randomUUID()}`, filename: "silent.mp4", frames: 65, audio: false });
  const stored = await inputs.storeLabVideoFile(clip.path, "mp4");
  const source = { kind: "upload", sha256: stored.sha256 };
  /* Under an unmeasured ceiling a whole clip is refused by name; under the real, measured one it runs as a chain. */
  const unmeasured = await upscale.planLabUpscale({ source, target: "4k", engine: "ltx-pixel-x2", firstWindowOnly: false }, UNMEASURED_PLAN);
  assert.match(unmeasured.refusal ?? "", /window ceiling is unmeasured .* only "First window only" runs; a whole clip is not admitted/);
  assert.equal(unmeasured.planSha256, null);
  const plan = await upscale.planLabUpscale({ source, target: "4k", engine: "ltx-pixel-x2", firstWindowOnly: false }, SPARK);
  assert.equal(plan.refusal, null, plan.refusal ?? "");
  assert.deepEqual(plan.model.windows.map((entry) => [entry.startFrame, entry.frames]), [[0, 49], [16, 49]]);
  assert.equal(plan.model.prompt.text, "", "an upload has no Run, so the upscaler binds nothing");
  assert.equal(plan.model.shortSide, 2176);

  const admitted = [];
  let failNext = false;
  const jobs = new Map();
  const fake = {
    admit: async (request, _overrides, scope) => {
      assert.equal(jobs.size === 0 || [...jobs.values()].every((job) => job.status !== "queued"), true, "one window Run at a time");
      const runId = randomUUID();
      admitted.push({ runId, request, scope });
      jobs.set(runId, { id: runId, status: "queued", stopRequested: false, lastError: null });
      return [{ runId, status: "queued", seed: request.seeds[0], packageId: request.packageId }];
    },
    getJob: (id) => {
      const job = jobs.get(id);
      if (job && job.status === "queued") {
        job.status = failNext ? "failed" : "succeeded";
        job.lastError = failNext ? "BF16 LTX OOM-killed ComfyUI under --gpu-only; the guardian refused it." : null;
      }
      return job ?? null;
    },
    readRun: (id) => ({ runId: id, output: { ref: { filename: `${id}.mp4`, subfolder: "lab-test/windows", type: "output" }, sha256: "a".repeat(64), byteLength: 10, mediaKind: "video" } }),
    join: async (input) => { await fs.mkdir(path.dirname(input.output), { recursive: true }); await fs.writeFile(input.output, "joined"); },
    master: async (input) => {
      assert.equal(input.audioSource, null, "a silent source's master is silent: the derived track is never carried");
      for (const file of [input.master, input.proxy]) { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, path.basename(file)); }
      return { argv: ["ffmpeg"], proxyArgv: ["ffmpeg"], encoder: "libx265-main10", master: { width: 3840, height: 2160, frames: 65, pixelFormat: "yuv420p10le" }, proxy: {}, audio: { source: null, master: null, proxy: null } };
    },
    sleep: async () => undefined,
    pollMs: 0,
  };

  await assert.rejects(upscale.admitLabUpscale(
    { source, target: "4k", engine: "ltx-pixel-x2", firstWindowOnly: false, planSha256: plan.planSha256 },
    { ...UNMEASURED_PLAN, start: () => assert.fail("an unmeasured ceiling starts no whole-clip chain") },
  ), /window ceiling is unmeasured/);
  const chain = await upscale.admitLabUpscale(
    { source, target: "4k", engine: "ltx-pixel-x2", firstWindowOnly: false, planSha256: plan.planSha256 },
    { ...SPARK, start: (input) => tools.startLabChain({ ...input, start: () => undefined }) },
  );
  await chains.runLabChain(chain.chainId, fake);
  const done = chainStore.readLabChainForWorker(chain.chainId);
  assert.equal(done.status, "completed", done.error ?? "");
  assert.equal(admitted.length, 2, "two windows, two Runs");
  assert.deepEqual(admitted.map((entry) => entry.scope?.watchedWindow), [false, false], "a whole-clip chain's windows are never the watched window");
  for (const [index, entry] of admitted.entries()) {
    assert.equal(entry.request.mode, "upscale");
    assert.equal(entry.request.packageId, LAB_PACKAGE);
    assert.equal(entry.request.prompt, "", "the words the plan showed, verbatim");
    assert.deepEqual(entry.request.slotValues, { shortSide: 2176, loraStrength: 1 });
    assert.equal(entry.request.inputs.length, 1);
    assert.equal(done.windows[index].runId, entry.runId);
    const cut = await inputs.resolveLabInput(entry.request.inputs[0]);
    assert.equal(cut.mediaKind, "video");
    const probe = await media.probeLabVideo(cut.path);
    assert.equal(probe.frames, 49, "each window's input is exactly its frames");
    assert.ok(probe.audioCodec, "cut from the derived copy, so the graph has a track to read");
  }
  assert.ok(done.result.derivedSilent, "the derived silent-track copy is recorded");
  assert.notEqual(done.result.derivedSilent.sha256, stored.sha256, "both digests are recorded: the source's and the derived copy's");
  assert.equal(done.source.input.sha256, stored.sha256);
  assert.equal(await fileSha256(clip.path), clip.sha256, "the upload is untouched");

  /* A failed window: the chain ends with the Run's own words, and nothing is admitted again. */
  failNext = true;
  admitted.length = 0;
  const plan2 = await upscale.planLabUpscale({ source, target: "4k", engine: "ltx-pixel-x2", firstWindowOnly: true }, { hardwareProfileId: () => "dgx-spark" });
  assert.deepEqual(plan2.model.windows.map((entry) => entry.frames), [49], "first window only is the one watched 49-frame window");
  const chain2 = await upscale.admitLabUpscale(
    { source, target: "4k", engine: "ltx-pixel-x2", firstWindowOnly: true, planSha256: plan2.planSha256 },
    { hardwareProfileId: () => "dgx-spark", start: (input) => tools.startLabChain({ ...input, start: () => undefined }) },
  );
  await chains.runLabChain(chain2.chainId, fake);
  assert.equal(admitted[0].scope?.watchedWindow, true, "a first-window-only chain's one window is the watched window");
  const failed = chainStore.readLabChainForWorker(chain2.chainId);
  assert.equal(failed.status, "failed");
  assert.match(failed.error, /Window 1 of 1: BF16 LTX OOM-killed ComfyUI under --gpu-only; the guardian refused it\./);
  assert.equal(admitted.length, 1, "a refused window is never re-admitted");
  await chains.runLabChain(chain2.chainId, fake);
  assert.equal(admitted.length, 1, "driving a failed chain again admits nothing");
});

test("Stop asks the active window's Run to stop, starts no further window, and the chain ends stopped", async () => {
  const clip = await writeClip({ subfolder: `lab-test/${randomUUID()}`, filename: "stop.mp4", frames: 65 });
  const stored = await inputs.storeLabVideoFile(clip.path, "mp4");
  const source = { kind: "upload", sha256: stored.sha256 };
  const plan = await upscale.planLabUpscale({ source, target: "4k", engine: "ltx-pixel-x2", firstWindowOnly: false }, SPARK);
  const chain = await upscale.admitLabUpscale(
    { source, target: "4k", engine: "ltx-pixel-x2", firstWindowOnly: false, planSha256: plan.planSha256 },
    { ...SPARK, start: (input) => tools.startLabChain({ ...input, start: () => undefined }) },
  );
  const job = { id: null, status: "running", stopRequested: false, lastError: null };
  const stops = [];
  let admitted = 0;
  let stopped = false;
  const fake = {
    admit: async (request) => {
      admitted += 1;
      job.id = randomUUID();
      return [{ runId: job.id, status: "queued", seed: request.seeds[0], packageId: request.packageId }];
    },
    getJob: (id) => (id === job.id ? { ...job } : null),
    requestStop: (id) => { stops.push(id); job.stopRequested = true; job.status = "stopped"; return null; },
    sleep: async () => {
      if (!stopped) {
        stopped = true;
        chains.stopLabChain(chain.chainId, fake);
      }
    },
    pollMs: 0,
  };
  await chains.ensureLabChainWorker(chain.chainId, fake);
  const done = chainStore.readLabChainForWorker(chain.chainId);
  assert.equal(done.status, "stopped", done.error ?? "");
  assert.equal(done.stopRequested, true);
  assert.deepEqual(stops, [job.id], "the active window's Run was asked to stop through the ledger");
  assert.equal(admitted, 1, "no further window started");
  assert.equal(chains.labChainWorkerRunning(chain.chainId), false);
});

test("a loop that loses a window to another loop stops its own Run and leaves the chain to the owner", async () => {
  const clip = await writeClip({ subfolder: `lab-test/${randomUUID()}`, filename: "race.mp4", frames: 49 });
  const stored = await inputs.storeLabVideoFile(clip.path, "mp4");
  const source = { kind: "upload", sha256: stored.sha256 };
  const plan = await upscale.planLabUpscale({ source, target: "4k", engine: "ltx-pixel-x2", firstWindowOnly: false }, SPARK);
  assert.equal(plan.model.windows.length, 1);
  const chain = await upscale.admitLabUpscale(
    { source, target: "4k", engine: "ltx-pixel-x2", firstWindowOnly: false, planSha256: plan.planSha256 },
    { ...SPARK, start: (input) => tools.startLabChain({ ...input, start: () => undefined }) },
  );
  const owner = randomUUID();
  const mine = randomUUID();
  const stops = [];
  let admitted = 0;
  await chains.runLabChain(chain.chainId, {
    admit: async () => {
      admitted += 1;
      /* Another loop (a Resume in another process) assigns the window while this one is admitting. */
      chainStore.updateLabChain(chain.chainId, (current) => ({
        windows: current.windows.map((window) => ({ ...window, status: "rendering", runId: owner, inputSha256: stored.sha256 })),
      }));
      return [{ runId: mine, status: "queued", seed: 42, packageId: LAB_PACKAGE }];
    },
    getJob: (id) => ({ id, status: id === owner ? "succeeded" : "stopped", stopRequested: id !== owner, lastError: null }),
    requestStop: (id) => { stops.push(id); return null; },
    readRun: (id) => ({ runId: id, output: { ref: { filename: `${id}.mp4`, subfolder: "lab-test/windows", type: "output" }, sha256: "a".repeat(64), byteLength: 10, mediaKind: "video" } }),
    master: async (input) => {
      for (const file of [input.master, input.proxy]) { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, path.basename(file)); }
      return { argv: [], proxyArgv: [], encoder: "libx265-main10", master: { width: 3840, height: 2160, frames: 49, pixelFormat: "yuv420p10le" }, proxy: {}, audio: { source: null, master: null, proxy: null } };
    },
    sleep: async () => undefined,
    pollMs: 0,
  });
  const done = chainStore.readLabChainForWorker(chain.chainId);
  assert.deepEqual(stops, [mine], "the Run that lost the window is stopped, never left to render unowned");
  assert.equal(done.status, "completed", done.error ?? "the owner's window carries the chain; the loser does not fail it");
  assert.equal(done.windows[0].runId, owner);
  assert.equal(admitted, 1);
});

test("a clip past the latent ceiling is refused at the Lab's door by name, and a window that fits is admitted", async () => {
  const long = await writeClip({ subfolder: `lab-test/${randomUUID()}`, filename: "long.mp4", frames: 65 });
  const window = await writeClip({ subfolder: `lab-test/${randomUUID()}`, filename: "window.mp4", frames: 49 });
  const request = async (clip) => {
    const stored = await inputs.storeLabVideoFile(clip.path, "mp4");
    return contract.parseLabRunRequest({
      mode: "upscale", packageId: LAB_PACKAGE, expectedRevision: revision(LAB_PACKAGE), prompt: "",
      inputs: [stored.sha256], slotValues: { shortSide: 2176, loraStrength: 1 }, seeds: [42],
    });
  };
  /* The real, measured ceiling: a direct Run carries no scope, and its positions alone decide. */
  const overrides = { ...NO_KICK, compile: (input) => compileWorkflowPackage(input, { workflowsDir: templatesDir }) };
  await assert.rejects(lab.admitLabRuns(await request(long), overrides), (error) => {
    assert.equal(error.status, 400);
    assert.match(error.message, /Input 1 is 65 frames at 256x144: one pass at 2176px denoises 73,440 latent positions, past the 57,120-position ceiling \(measured\)/);
    return true;
  });
  const [admitted] = await lab.admitLabRuns(await request(window), overrides);
  assert.ok(admitted.runId, "a window at the ceiling is admitted");
  /* The x2 rearrange's odd latent is refused too, before the model can crash on it. */
  const odd = await request(window);
  await assert.rejects(lab.admitLabRuns({ ...odd, slotValues: { shortSide: 2112, loraStrength: 1 } }, overrides), /odd latent side/);
});

test("while a ceiling is unmeasured, the door admits the one watched window and refuses everything else by name", async () => {
  const window = await writeClip({ subfolder: `lab-test/${randomUUID()}`, filename: "gate.mp4", frames: 49 });
  const stored = await inputs.storeLabVideoFile(window.path, "mp4");
  const request = (extra = {}) => contract.parseLabRunRequest({
    mode: "upscale", packageId: LAB_PACKAGE, expectedRevision: revision(LAB_PACKAGE), prompt: "",
    inputs: [stored.sha256], slotValues: { shortSide: 2176, loraStrength: 1 }, seeds: [42], ...extra,
  });
  const measured = { ...NO_KICK, compile: (input) => compileWorkflowPackage(input, { workflowsDir: templatesDir }) };
  /* The door as it reads its ceiling, handed the x2 ceiling marked unmeasured. */
  const overrides = { ...measured, ...UNMEASURED_DOOR };
  const before = (await import("@/lib/projects/gpu-job-store")).listActiveWorkflowPackageJobs().length;
  const unmeasured = /Upscale's window ceiling is unmeasured \(57,120 latent positions, one watched window\)/;
  /*
   * THE ROUTE ITSELF, under an unmeasured ceiling. POST /api/lab/runs has no
   * dependency seam (a Next route file exports only its handlers), so the
   * route's OWN call to admitLabRuns is served through mock.module: the real
   * admission, handed the ceiling marked unmeasured and a worker that is not
   * kicked, with whatever scope the route passes. A route that claimed the
   * watched window would be admitted here (break: `admitLabRuns(
   * parseLabRunRequest(body), {}, { watchedWindow: true })` in
   * app/api/lab/runs/route.ts).
   */
  assert.equal(typeof mock.module, "function", "mock.module needs --experimental-test-module-mocks, which npm test passes");
  const routeScopes = [];
  const served = mock.module("@/lib/lab/lab-run-server", {
    namedExports: {
      ...lab,
      admitLabRuns: (runRequest, routeOverrides = {}, scope) => {
        routeScopes.push(scope);
        return lab.admitLabRuns(runRequest, { ...routeOverrides, ...overrides }, scope);
      },
    },
  });
  try {
    const route = await import("@/app/api/lab/runs/route");
    const post = (body) => route.POST(new Request("http://localhost/api/lab/runs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
    const body = { mode: "upscale", packageId: LAB_PACKAGE, expectedRevision: revision(LAB_PACKAGE), prompt: "", inputs: [stored.sha256], slotValues: { shortSide: 2176, loraStrength: 1 }, seeds: [42] };
    const direct = await post(body);
    const answer = await direct.json();
    assert.equal(direct.status, 409, `a direct POST is not the watched window: ${JSON.stringify(answer)}`);
    assert.match(answer.error, unmeasured);
    assert.equal(routeScopes.length, 1, "the route reached the admission");
    assert.notEqual(routeScopes[0]?.watchedWindow, true, "and claimed no watched window");
    /* Nor can a POST claim it: the closed intent has no field for a scope, so the body never reaches the admission. */
    const claimed = await post({ ...body, watchedWindow: true });
    assert.equal(claimed.status, 400);
    assert.match((await claimed.json()).error, /no field for watchedWindow/);
    assert.equal(routeScopes.length, 1);
  } finally {
    served.restore();
  }
  await assert.rejects(lab.admitLabRuns(request({ seeds: [42, 43] }), overrides, { watchedWindow: true }), unmeasured, "several seeds are several windows");
  const [watched] = await lab.admitLabRuns(request(), overrides, { watchedWindow: true });
  await assert.rejects(lab.admitLabRuns(request({ seeds: [43], parentRunId: watched.runId, variedKnob: "seed" }), overrides, { watchedWindow: true }), unmeasured, "a variant");
  await assert.rejects(lab.reproduceLabRun(watched.runId, overrides), /Reproduce refuses: Upscale's window ceiling is unmeasured/);
  /* A ladder of Upscale Runs is refused before it is planned, even from a finished window. */
  const ladders = await import("@/lib/lab/lab-ladder-server");
  const jobStore = await import("@/lib/projects/gpu-job-store");
  const finished = { ...jobStore.getJob(watched.runId), status: "succeeded" };
  await assert.rejects(
    ladders.planLabLadder(ladders.parseLabLadderRequest({ baseRunIds: [watched.runId], arms: [{ knob: "slot:loraStrength", value: 0.9 }], extraSeeds: [] }), { ...UNMEASURED_DOOR, getJob: (id) => (id === watched.runId ? finished : jobStore.getJob(id)) }),
    /Upscale's window ceiling is unmeasured, so a ladder of Upscale Runs is refused/,
  );
  assert.equal((await import("@/lib/projects/gpu-job-store")).listActiveWorkflowPackageJobs().length, before + 1, "only the watched window was admitted");
  /* Under the real, measured ceiling the same request is an ordinary Run. */
  const [direct] = await lab.admitLabRuns(request({ seeds: [44] }), measured);
  assert.ok(direct.runId);

  /* A job's FIRST window stands for it among the takes (owner, 2026-12-09), and a listing pages past its last row. */
  const labStore = await import("@/lib/lab/lab-store");
  chainStore.insertLabChain({
    chainId: randomUUID(), tool: "upscale", engine: "ltx-pixel-x2", step: "finish",
    source: { origin: { kind: "upload" }, original: null, input: { ref: { filename: "x.mp4", subfolder: "lab", type: "output" }, sha256: stored.sha256, byteLength: 1, extension: "mp4", mediaKind: "video" }, width: 256, height: 144, frames: 49, fpsNumerator: 24, fpsDenominator: 1, audioCodec: "aac" },
    spec: { model: { mode: "upscale" } },
    windows: [{ index: 0, startFrame: 0, frames: 49, status: "completed", runId: watched.runId, inputSha256: stored.sha256, output: null, error: null }],
    result: {}, createdAt: new Date().toISOString(), status: "completed",
  });
  const ids = (query) => labStore.listLabRuns(query).map((run) => run.runId);
  assert.ok(ids({}).includes(watched.runId), "the full gallery still has every Run");
  assert.equal(ids({ takesOnly: true }).includes(watched.runId), true, "a one-window job's window is that job's take");
  assert.ok(ids({ takesOnly: true }).includes(direct.runId));
  const [newest] = labStore.listLabRuns({ limit: 1 });
  assert.equal(ids({ before: newest.createdAt }).includes(newest.runId), false, "the next page starts after the last row");
});

test("a shot cannot be pinned to the Lab-only upscaler, which no shot-lane registry names", async () => {
  assert.equal(selection.isLtxPackageId(LAB_PACKAGE), false);
  assert.equal(ACCEPTED_LTX_PACKAGE_IDS.includes(LAB_PACKAGE), false);
  assert.throws(() => ltxCandidateRecipe(LAB_PACKAGE), /No LTX candidate Recipe/);
  const project = await store.createProject({ name: `Lab pin ${randomUUID().slice(0, 6)}` });
  await assert.rejects(store.addShot(project.id, { label: "Pinned", prompt: "x", ltxPackageId: LAB_PACKAGE }), /Unknown render package "ltx25-lab-pixel-upscaler-x2"/);
  const shot = await store.addShot(project.id, { label: "Unpinned", prompt: "x" });
  await assert.rejects(store.updateShot(project.id, shot.id, { ltxPackageId: LAB_PACKAGE }), /Unknown render package "ltx25-lab-pixel-upscaler-x2"/);
  assert.equal((await store.getProject(project.id)).shots.find((entry) => entry.id === shot.id).ltxPackageId ?? null, null);
});

async function until(check, ms = 20_000) {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > ms) throw new Error("timed out waiting");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

test("a running chain is a row in /api/queue through its CPU master too, its stop switch stops it, and a server start resumes one nothing drives", async () => {
  const clip = await writeClip({ subfolder: `lab-test/${randomUUID()}`, filename: "queue.mp4", frames: 25 });
  const stored = await inputs.storeLabVideoFile(clip.path, "mp4");
  const source = { kind: "upload", sha256: stored.sha256 };
  const admit = async () => {
    const plan = await upscale.planLabUpscale({ source, target: "2x", engine: "master", firstWindowOnly: false });
    assert.equal(plan.refusal, null, plan.refusal ?? "");
    /* Recorded and NOT started: what a restart leaves behind. */
    return upscale.admitLabUpscale(
      { source, target: "2x", engine: "master", firstWindowOnly: false, planSha256: plan.planSha256 },
      { start: (input) => tools.startLabChain({ ...input, start: () => undefined }) },
    );
  };

  /* In its CPU master a chain holds no ledger row, and /api/queue still lists it. */
  const stopping = await admit();
  chainStore.updateLabChain(stopping.chainId, () => ({ step: "master" }));
  const snapshot = await queueAdmin.renderQueueSnapshot();
  const row = snapshot.items.find((item) => item.resourceId === stopping.chainId);
  assert.ok(row, "a chain writing its master is listed");
  assert.deepEqual(
    { kind: row.kind, status: row.status, jobClass: row.jobClass, resourceType: row.resourceType, jobId: row.jobId },
    { kind: "lab chain", status: "running", jobClass: "cpu", resourceType: "lab-chain", jobId: stopping.chainId },
    "cpu: the card is free, but a sync would cut the encode off",
  );
  assert.match(row.shotLabel, /writing its master \(CPU\)/);
  const summary = summarizeLabQueue({ items: [row], comfyReachable: true }, [{ chainId: stopping.chainId, label: "x", step: "master", stalled: false, windowsDone: 0, windowCount: 0 }]);
  assert.equal(summary.card, "idle", "no GPU work is ahead of it");
  assert.equal(summary.cpu.length, 0, "a chain is not a planning pass");
  assert.match(summary.headline, /1 Lab chain running \(do not sync\)/, "and it is counted once, whichever list named it");
  /* A chain with GPU windows still ahead is a GPU row; one past them, or with no model at all, is not. */
  assert.equal(chainStore.labChainHasGpuWorkAhead({ status: "running", step: "windows", spec: { model: { mode: "upscale" } } }), true);
  assert.equal(chainStore.labChainHasGpuWorkAhead({ status: "running", step: "master", spec: { model: { mode: "upscale" } } }), false);
  assert.equal(chainStore.labChainHasGpuWorkAhead({ status: "running", step: "windows", spec: { model: null } }), false);

  /* The row's stop switch stops the chain. */
  chainStore.updateLabChain(stopping.chainId, () => ({ step: "master" }));
  assert.equal((await queueAdmin.killQueueItem({ jobId: stopping.chainId })).killed, true);
  await until(() => chainStore.readLabChainForWorker(stopping.chainId).status !== "running");
  assert.equal(chainStore.readLabChainForWorker(stopping.chainId).status, "stopped");
  assert.equal((await queueAdmin.renderQueueSnapshot()).items.some((item) => item.resourceId === stopping.chainId), false);

  /* A server start resumes a running chain nothing is driving, and it finishes. */
  const stalled = await admit();
  assert.equal(chains.labChainWorkerRunning(stalled.chainId), false);
  assert.deepEqual(chainStore.listRunningLabChains().map((chain) => chain.chainId), [stalled.chainId], "nothing else is left running for the start to pick up");
  const resumed = chains.ensureLabChainWorkers();
  assert.ok(resumed.includes(stalled.chainId));
  await until(() => chainStore.readLabChainForWorker(stalled.chainId).status !== "running", 60_000);
  const done = chainStore.readLabChainForWorker(stalled.chainId);
  assert.equal(done.status, "completed", done.error ?? "");
  assert.equal(done.result.master.pixelFormat, "yuv420p10le");
  assert.deepEqual(chains.ensureLabChainWorkers({ list: () => { throw new Error("database is locked"); } }), [], "a resume that cannot read the table never throws");
});

test("a 10-bit result is played through an 8-bit proxy: a first-window-only window, and a Lab Run saved 10-bit", async () => {
  const ten = await writeClip({ subfolder: `lab-test/${randomUUID()}`, filename: "window_00001_.mp4", frames: 49, pixelFormat: "yuv420p10le" });
  assert.equal((await media.probeLabVideo(ten.path)).pixelFormat, "yuv420p10le", "the fixture is 10-bit, as the x2 window is");
  assert.equal(media.labPixelFormatIsHighBitDepth("yuv420p10le"), true);
  assert.equal(media.labPixelFormatIsHighBitDepth("yuv420p"), false);

  /* The x2 engine's measurement: one window, which the chain plays through a proxy and keeps as the 10-bit output. */
  const clip = await writeClip({ subfolder: `lab-test/${randomUUID()}`, filename: "measure.mp4", frames: 49 });
  const stored = await inputs.storeLabVideoFile(clip.path, "mp4");
  const source = { kind: "upload", sha256: stored.sha256 };
  const plan = await upscale.planLabUpscale({ source, target: "4k", engine: "ltx-pixel-x2", firstWindowOnly: true }, { hardwareProfileId: () => "dgx-spark" });
  assert.equal(plan.refusal, null, plan.refusal ?? "");
  const chain = await upscale.admitLabUpscale(
    { source, target: "4k", engine: "ltx-pixel-x2", firstWindowOnly: true, planSha256: plan.planSha256 },
    { hardwareProfileId: () => "dgx-spark", start: (input) => tools.startLabChain({ ...input, start: () => undefined }) },
  );
  const runId = randomUUID();
  await chains.runLabChain(chain.chainId, {
    admit: async (request) => [{ runId, status: "queued", seed: request.seeds[0], packageId: request.packageId }],
    getJob: (id) => ({ id, status: "succeeded", stopRequested: false, lastError: null }),
    readRun: (id) => ({ runId: id, output: { ref: ten.ref, sha256: ten.sha256, byteLength: ten.byteLength, mediaKind: "video" } }),
    sleep: async () => undefined,
    pollMs: 0,
  });
  const done = chainStore.readLabChainForWorker(chain.chainId);
  assert.equal(done.status, "completed", done.error ?? "");
  assert.deepEqual(done.result.output.ref, ten.ref, "the 10-bit window stays the output");
  assert.ok(done.result.proxy, "a proxy is recorded beside it");
  assert.deepEqual(done.result.playable.ref, done.result.proxy.ref, "the page plays the proxy");
  const proxyPath = path.join(process.env.COMFY_OUTPUT_DIR, done.result.proxy.ref.subfolder, done.result.proxy.ref.filename);
  const proxyProbe = await media.probeLabVideo(proxyPath);
  assert.equal(proxyProbe.pixelFormat, "yuv420p", "8-bit, for the browser");
  assert.equal(proxyProbe.frames, 49, "the same frames");
  assert.equal(await fileSha256(ten.path), ten.sha256, "the 10-bit window is untouched");

  /* A Lab Run saved 10-bit: the page's player gets its proxy; an 8-bit Run plays itself. */
  const playable = await import("@/lib/lab/lab-playable-server");
  const run = (ref, sha256) => ({ runId, status: "succeeded", output: { ref, sha256, byteLength: 1, mediaKind: "video" } });
  const tenBit = await writeClip({ subfolder: `video/lab/${randomUUID()}`, filename: "take_00001_.mp4", frames: 25, pixelFormat: "yuv420p10le" });
  const played = await playable.labRunPlayable(runId, { readRun: () => run(tenBit.ref, tenBit.sha256) });
  assert.equal(played.proxied, true);
  assert.equal(played.ref.filename, "take_00001_.proxy.mp4");
  assert.equal((await media.probeLabVideo(path.join(process.env.COMFY_OUTPUT_DIR, played.ref.subfolder, played.ref.filename))).pixelFormat, "yuv420p");
  const again = await playable.labRunPlayable(runId, { readRun: () => run(tenBit.ref, tenBit.sha256), proxy: async () => assert.fail("the proxy is written once") });
  assert.deepEqual(again.ref, played.ref);
  const eightBit = await playable.labRunPlayable(runId, { readRun: () => run(clip.ref, clip.sha256) });
  assert.deepEqual(eightBit, { ref: clip.ref, proxied: false });
  assert.equal(await playable.labRunPlayable(runId, { readRun: () => ({ ...run(clip.ref, clip.sha256), status: "running" }) }), null);
  /* The player's redirect is RELATIVE: the Spark is viewed through a tunnel (the viewer's :3001 is its :3000),
     and an absolute redirect built from the server's own origin sent every Lab clip to the viewer's port 3000. */
  const redirected = await playable.labPlayableResponse(runId, { readRun: () => run(clip.ref, clip.sha256) });
  assert.equal(redirected.status, 307);
  const location = redirected.headers.get("location");
  assert.ok(location.startsWith("/api/comfy/view?"), `a relative reference to the view route, got ${location}`);
  assert.equal(new URL(location, "http://127.0.0.1:3001/rnd").origin, "http://127.0.0.1:3001", "it resolves against the page the viewer is on");
  assert.equal(new URL(location, "http://127.0.0.1:3001/rnd").searchParams.get("filename"), clip.ref.filename);
  const route = await import("@/app/api/lab/runs/[id]/playable/route");
  const missing = await route.GET(new Request(`http://localhost/api/lab/runs/${runId}/playable`), { params: Promise.resolve({ id: runId }) });
  assert.equal(missing.status, 404, "no finished clip, nothing to play");
  /* A file already at the proxy's name that is not this clip's proxy is never replaced. */
  const squatter = await writeClip({ subfolder: tenBit.ref.subfolder, filename: "other.mp4", frames: 9 });
  await fs.copyFile(squatter.path, path.join(path.dirname(tenBit.path), "second.proxy.mp4"));
  await fs.copyFile(tenBit.path, path.join(path.dirname(tenBit.path), "second.mp4"));
  await assert.rejects(media.writeLabProxy({ source: path.join(path.dirname(tenBit.path), "second.mp4"), output: path.join(path.dirname(tenBit.path), "second.proxy.mp4") }), /already exists and is not this clip's proxy/);
});
