/**
 * THE RTX 5090 LANE IS FROZEN (owner, 2026-09-22: "we are not touching that
 * swim lane"; DGX unlock audit, step "Freeze the 5090 lane as a golden test",
 * 2026-09-26).
 *
 * Every Spark unlock branches on `policy.id === "dgx-spark"` or ships as a
 * dgx-spark-pinned package, and this file is the proof that none of them moved
 * the 5090. It pins, as the 5090 sees them today:
 *
 *  - the runtime policy of `rtx5090` and of the conservative `generic-nvidia`
 *    fallback, the ComfyUI launch flags and the start.sh `ComfyUI/setup.sh`
 *    writes, and the guardian's host-RAM floors;
 *  - which LTX lanes and motion methods it offers, and its unpinned default;
 *  - EVERY template it can run, by raw SHA-256. A new template that is not
 *    scoped away from the 5090 in workflow-hosts.json joins this set and fails
 *    here, which is the rule: new graphs ship dgx-spark-scoped;
 *  - the take-length constants and still-engine offer;
 *  - the exact ffmpeg argv the enhance pass, the final stitch and the
 *    timeline-edit render hand to ffmpeg, captured from a real run;
 *  - the exact command the three brain scripts launch on x86, captured from a
 *    real `--start` against a fake llama-server.
 *
 * A change here is a change to the 5090 lane. Every later unlock extends this
 * file rather than inventing its own 5090 check.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { brainHost, launchedAsCommand } from "./brain-launch-harness.mjs";

/* This file is the 5090, whatever the suite's ambient profile becomes. */
process.env.COCKPIT_HARDWARE_PROFILE = "rtx5090";

const GIB = 1024 ** 3;
const REPO = process.cwd();
const OUT = process.env.COMFY_OUTPUT_DIR;
const scratch = mkdtempSync(path.join(os.tmpdir(), "zb-5090-frozen-"));

/* ffmpeg: every call is written down, then the real binary runs it. */
function realFfmpeg() {
  const py = process.env.COCKPIT_PYTHON ?? path.join(os.homedir(), "cockpit-audio-venv", "bin", "python");
  try {
    const found = execFileSync(py, ["-c", "import imageio_ffmpeg;print(imageio_ffmpeg.get_ffmpeg_exe())"], { encoding: "utf8", timeout: 10_000 }).trim();
    if (found) return found;
  } catch {
    /* The same fallback resolveFfmpeg takes. */
  }
  return "ffmpeg";
}
const REAL_FFMPEG = realFfmpeg();
const FFMPEG_LOG = path.join(scratch, "ffmpeg-calls.log");
const RECORDING_FFMPEG = path.join(scratch, "ffmpeg");
writeFileSync(RECORDING_FFMPEG, `#!/bin/sh
{ for a in "$@"; do printf '%s\\n' "$a"; done; printf '%s\\n' '<<call>>'; } >> "${FFMPEG_LOG}"
exec "${REAL_FFMPEG}" "$@"
`);
chmodSync(RECORDING_FFMPEG, 0o755);
const PYTHON_SHIM = path.join(scratch, "python");
writeFileSync(PYTHON_SHIM, `#!/bin/sh\nprintf '%s\\n' "${RECORDING_FFMPEG}"\n`);
chmodSync(PYTHON_SHIM, 0o755);
process.env.COCKPIT_PYTHON = PYTHON_SHIM;

after(() => rmSync(scratch, { recursive: true, force: true }));

const profiles = await import("@/lib/system/hardware/profiles");
profiles.resetRuntimePolicyCache();
const residency = await import("@/lib/projects/model-residency");
const selection = await import("@/lib/comfy/ltx-package-selection");
const timing = await import("@/lib/comfy/ltx-timing");
const hosts = await import("@/lib/system/hardware/workflow-hosts");
const stillEngine = await import("@/lib/projects/still-engine");
const ffmpeg = await import("@/lib/comfy/ffmpeg");
const { renderTimelineEditClip } = await import("@/lib/projects/timeline-edit-render");
const { probeTimelineEditSource } = await import("@/lib/projects/timeline-edit-media");
const { createWholeTakeTimelineEdit } = await import("@/lib/projects/timeline-edit");

const RTX5090_FLAGS = [
  "--listen", "127.0.0.1", "--port", "8188", "--disable-cuda-malloc", "--lowvram",
  "--disable-pinned-memory", "--disable-dynamic-vram", "--reserve-vram", "3",
  "--enable-cors-header", "http://localhost:3000",
];

/* ------------------------------------------------------ policy and flags */

test("the rtx5090 and generic-nvidia policies, launch flags and start.sh are the frozen values", () => {
  assert.equal(profiles.currentRuntimePolicy().id, "rtx5090");
  assert.deepEqual({ ...profiles.runtimePolicyForProfileId("rtx5090") }, {
    id: "rtx5090",
    physicalVramBytes: 32 * GIB,
    zImageMinFreeBytes: 22 * GIB,
    ltxMinFreeBytes: 29 * GIB,
    heavyLibraryMinFreeBytes: 29 * GIB,
    comfyLaunchFlags: RTX5090_FLAGS,
    generationQualified: true,
    keepModelsResident: false,
    vramHeadroom: "comfy-conservative",
  });
  assert.deepEqual({ ...profiles.runtimePolicyForProfileId("generic-nvidia") }, {
    id: "generic-nvidia",
    physicalVramBytes: 32 * GIB,
    zImageMinFreeBytes: 22 * GIB,
    ltxMinFreeBytes: 29 * GIB,
    heavyLibraryMinFreeBytes: 29 * GIB,
    comfyLaunchFlags: RTX5090_FLAGS,
    generationQualified: false,
    keepModelsResident: false,
    vramHeadroom: "comfy-conservative",
  });
  assert.deepEqual([...profiles.RTX5090_COMFY_LAUNCH_FLAGS], RTX5090_FLAGS);
  assert.equal(profiles.RTX5090_ZIMAGE_MIN_FREE_BYTES, 22 * GIB);
  assert.equal(profiles.RTX5090_LTX_MIN_FREE_BYTES, 29 * GIB);
  assert.equal(profiles.RTX5090_HEAVY_LIBRARY_MIN_FREE_BYTES, 29 * GIB);

  const setup = readFileSync("ComfyUI/setup.sh", "utf8");
  const execLines = setup.split("\n").filter((line) => line.startsWith("exec python main.py"));
  assert.deepEqual(execLines, [
    'exec python main.py --listen 127.0.0.1 --port 8188 --disable-cuda-malloc --lowvram --disable-pinned-memory --disable-dynamic-vram --reserve-vram 3 --enable-cors-header "http://localhost:3000"',
  ], "the start.sh the 5090's setup writes");
});

test("the 5090 guardian's host floors and residency are the frozen values", () => {
  assert.deepEqual({ ...residency.HOST_MEMORY_POLICY }, { freeTriggerGb: 16, minAvailableGb: 12, waitMs: 60_000 });
  assert.equal(residency.HEAVY_LIBRARY_MIN_FREE, 29 * GIB);
  assert.equal(residency.shouldSkipResidentUnload(profiles.runtimePolicyForProfileId("rtx5090")), false);
});

/*
 * THE DIRECTOR'S 4B PIPELINE (wave 2 U6, owner 2026-11-24: "The RTX 5090 and generic profiles keep today's 4B pipeline
 * unchanged"). Even with the model routing switched on, a Director turn on the 5090 or the conservative profile chooses
 * nothing and reads nothing about a planner: the turn runs exactly as before (`selectDirectorModel` answers null).
 */
test("the 5090 and generic profiles never route a Director turn to the planner, even with the routing switched on", async () => {
  const routing = await import("@/lib/director/model-routing");
  for (const id of ["rtx5090", "generic-nvidia"]) {
    assert.equal(profiles.directorPlannerRoutingAllowed(id), false, id);
    let read = false;
    const chosen = await routing.selectDirectorModel("general", { mode: "on", lanes: ["general", "first-conversation", "story", "editor"], profile: () => id,
      plannerWorkInFlight: () => false, availability: async () => { read = true; return { available: true }; } });
    assert.equal(chosen, null, `${id}: today's turn`);
    assert.equal(read, false, `${id}: nothing is read about a planner`);
  }
  assert.equal(await routing.selectDirectorModel("general", { mode: "on", lanes: ["general"], plannerWorkInFlight: () => false, availability: async () => ({ available: true }) }), null,
    "this file's own pin, the 5090, from the runtime policy itself");
});

/* ---------------------------------------------------------------- lanes */

test("the 5090 offers the same LTX lanes, motion methods and unpinned default", () => {
  assert.equal(selection.resolveLtxPackageId({ hardwareProfileId: "rtx5090" }), "ltx25-i2v-two-stage");
  assert.equal(selection.resolveLtxPackageId({ shotPackageId: "ltx25-i2v", hardwareProfileId: "rtx5090" }), "ltx25-i2v");
  assert.deepEqual([...selection.ltxMotionCapabilitiesOn("rtx5090")], GOLDEN_MOTION_METHODS);
  const runs = selection.LTX_PACKAGE_IDS.filter((id) => selection.ltxPackageHardwareRefusal(id, "rtx5090") === null);
  assert.deepEqual(runs, GOLDEN_LTX_LANES);
});

test("the take-length evidence and the still-engine offer are the 5090's", () => {
  assert.equal(timing.LTX25_MEASURED_SAFE_SECONDS, 16.04);
  assert.equal(timing.LTX25_UNMEASURED_WARN_SECONDS, 17);
  assert.equal(timing.LTX25_MAX_SECONDS, 20);
  assert.equal(timing.LTX25_DEFAULT_SECONDS, 6);
  assert.equal(timing.ltx25Frames(16.04), 385);
  assert.deepEqual([...stillEngine.stillEnginesOn("rtx5090")], GOLDEN_STILL_ENGINES);
  assert.equal(stillEngine.defaultStillEngineOn("rtx5090"), GOLDEN_DEFAULT_STILL_ENGINE);
});

test("every template the 5090 can run is byte-identical, and no new one joined them", () => {
  const scoped = new Map(hosts.scopedWorkflowPackages().map((entry) => [entry.template, entry]));
  const runs = {};
  for (const file of readdirSync("templates").filter((name) => name.endsWith(".json")).sort()) {
    const entry = scoped.get(file);
    if (entry && !entry.profiles.includes("rtx5090")) continue;
    runs[file] = createHash("sha256").update(readFileSync(path.join("templates", file))).digest("hex");
  }
  assert.deepEqual(runs, GOLDEN_TEMPLATES);
});

/* ---------------------------------------------------------------- ffmpeg */

function calls() {
  let text = "";
  try { text = readFileSync(FFMPEG_LOG, "utf8"); } catch { return []; }
  return text.split("<<call>>\n").filter(Boolean).map((block) => block.replace(/\n$/, "").split("\n"));
}
function normalize(argv) {
  return argv.map((arg) => arg
    .split(OUT).join("<out>")
    .replace(/^.*\/cockpit-edited-export-[^/]+\/source$/, "<edit-source>"));
}
function lastCall(predicate) {
  const matching = calls().filter(predicate);
  assert.ok(matching.length > 0, "ffmpeg was called");
  return normalize(matching.at(-1));
}
function fixture(subfolder, filename, { seconds = 1, fps = 24, audio = true } = {}) {
  const ref = { filename, subfolder, type: "output" };
  mkdirSync(path.join(OUT, subfolder), { recursive: true });
  execFileSync(REAL_FFMPEG, ["-y", "-v", "error", "-f", "lavfi", "-i", `testsrc=s=64x36:r=${fps}`,
    ...(audio ? ["-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000"] : []),
    "-t", String(seconds), "-c:v", "libx264", "-pix_fmt", "yuv420p", ...(audio ? ["-c:a", "aac"] : []),
    ffmpeg.refToPath(ref)], { timeout: 60_000 });
  return ref;
}

/* A 32-thread Ryzen 9, as the 5090 box is, so the thread caps are deterministic. */
const realCpus = os.cpus;
function withCores(count, run) {
  const one = realCpus()[0];
  os.cpus = () => Array.from({ length: count }, () => one);
  return run().finally(() => { os.cpus = realCpus; });
}

test("the enhance pass hands ffmpeg the frozen argv, capped at a third of the cores", async () => {
  const source = fixture("frozen-source", "clip-a.mp4");
  await withCores(32, () => ffmpeg.enhanceClipVideo(source, "frozen-enhance", "enhanced.mp4", 48));
  assert.deepEqual(lastCall((argv) => argv.some((arg) => arg.startsWith("minterpolate="))), GOLDEN_ENHANCE_ARGV);
  await withCores(12, () => ffmpeg.enhanceClipVideo(source, "frozen-enhance", "enhanced-12.mp4", 48));
  const twelve = lastCall((argv) => argv.at(-1).endsWith("enhanced-12.mp4"));
  assert.equal(twelve[twelve.indexOf("-filter_threads") + 1], "4");
  assert.equal(twelve[twelve.indexOf("-threads") + 1], "4");
});

test("the final stitch hands ffmpeg the frozen argv, with a song and without one", async () => {
  const a = fixture("frozen-source", "stitch-a.mp4", { seconds: 1 });
  const b = fixture("frozen-source", "stitch-b.mp4", { seconds: 1.5 });
  const song = { filename: "song.wav", subfolder: "frozen-source", type: "output" };
  execFileSync(REAL_FFMPEG, ["-y", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=220:sample_rate=48000", "-t", "3", ffmpeg.refToPath(song)], { timeout: 60_000 });
  await withCores(32, () => ffmpeg.stitchProject({
    exportId: "00000000-0000-4000-8000-000000005090",
    clips: [{ ref: a, seconds: 1 }, { ref: b, seconds: 1.25 }],
    audio: song,
    aspect: "16:9",
    fps: 24,
    slug: "frozen-song",
    crossfade: 0,
  }));
  assert.deepEqual(lastCall((argv) => argv.includes("+faststart") && argv.at(-1).includes("frozen-song")), GOLDEN_STITCH_SONG_ARGV);
  await withCores(32, () => ffmpeg.stitchProject({
    exportId: "00000000-0000-4000-8000-000000005091",
    clips: [{ ref: a, seconds: 1 }, { ref: b, seconds: 1.5 }],
    audio: null,
    aspect: "9:16",
    fps: 24,
    slug: "frozen-clips",
    crossfade: 0.25,
  }));
  assert.deepEqual(lastCall((argv) => argv.includes("+faststart") && argv.at(-1).includes("frozen-clips")), GOLDEN_STITCH_CLIPS_ARGV);
});

test("the timeline-edit render hands ffmpeg the frozen argv", async () => {
  const ref = fixture("frozen-source", "edit-source.mp4", { seconds: 2 });
  const source = await probeTimelineEditSource(ref, "frozen-fixture");
  const edit = { ...createWholeTakeTimelineEdit(source, 24), inFrame: 12, outFrame: 36, holdFrames: 12 };
  await renderTimelineEditClip(edit, "frozen", "00000000-0000-4000-8000-000000005092", 0);
  assert.deepEqual(lastCall((argv) => argv.includes("+faststart") && argv.at(-1).endsWith("/edited/clip-0.mp4")), GOLDEN_TIMELINE_EDIT_ARGV);
});

/* ---------------------------------------------------------- brain scripts */

test("the brain scripts launch the frozen x86 commands, on the 5090 pin and with no pin", () => {
  const h = brainHost({ arch: "x86_64" });
  try {
    const dir = `${h.brainDir}/llama-b9864`;
    const models = `${h.brainDir}/models`;
    const golden = {
      brain: `cd ${dir} && LD_LIBRARY_PATH=. ./llama-server -m ${models}/Qwen3-4B-Instruct-2507-Q4_K_M.gguf --host 127.0.0.1 --port 8090 -c 16384 -t 16 --jinja`,
      vlm: `cd ${dir} && ./llama-server -m ${models}/Qwen3-VL-8B-Instruct-Q4_K_M.gguf --mmproj ${models}/Qwen3-VL-8B-mmproj-F16.gguf --host 127.0.0.1 --port 8091 -c 8192 -t 12 --jinja`,
      planner: `cd ${dir} && LD_LIBRARY_PATH=. ./llama-server -m ${models}/Qwen3.6-35B-A3B-UD-Q4_K_M.gguf --host 127.0.0.1 --port 8092 -c 65536 -np 1 -t 12 --jinja`,
    };
    for (const env of [{}, { COCKPIT_HARDWARE_PROFILE: "rtx5090" }]) {
      for (const script of ["brain", "vlm", "planner"]) {
        const printed = h.run(script, ["--print-cmd"], env);
        assert.equal(printed.status, 0, printed.stderr);
        assert.equal(printed.stdout.trim(), golden[script], `${script} ${JSON.stringify(env)}`);
        h.reset();
        const started = h.run(script, ["--start"], { ...env, PLANNER_ALLOW_NON_SPARK: "1", PLANNER_GUARDIAN_CHECKED: "1" });
        assert.equal(started.status, 0, `${script}: ${started.stdout}${started.stderr}`);
        assert.equal(launchedAsCommand(h.launched(), h.taskset()), golden[script], `${script} executed the frozen command`);
      }
    }
  } finally {
    h.cleanup();
  }
});

/* ---------------------------------------------------------------- goldens */

/* Captured from the tree at 554f8534, the last commit before the Spark unlock. */

const GOLDEN_MOTION_METHODS = ["animate", "multi-subject", "reference-sheet"];

const GOLDEN_LTX_LANES = [
  "ltx25-i2v",
  "ltx25-ingredients",
  "ltx25-ingredients-reference-only",
  "ltx25-i2v-two-stage",
  "ltx25-msr-i2v",
  "ltx25-msr-two-stage",
  "ltx25-i2v-two-stage-temporal",
];

const GOLDEN_STILL_ENGINES = [];
const GOLDEN_DEFAULT_STILL_ENGINE = null;

const GOLDEN_TEMPLATES = {
  "ltx25-i2v-two-stage-temporal.json": "fcf37c42736065a4dc18b75189ac82680771030049fe46d04b9f0754905d4a23",
  "ltx25-i2v-two-stage.json": "8f73a4775d885623d7b7e1f34d7c9dcad27f441612e724cfafc84acd72133dfa",
  "ltx25-i2v.json": "f5c6b71a40a134b12912cb0e929e985404d6750754208d5e887969eb3ceabf37",
  "ltx25-ingredients-reference-only.json": "de651ebd422b68e1bcdff2d114ec2e501dee7d7460edb8b7c01ea6f094e5629d",
  "ltx25-ingredients.json": "4397d083cf24e7d999632e45ec98f49a6afab19eadfc0faeeeb1b290aad1ca23",
  "ltx25-msr-i2v.json": "2ba5ef5697572a87491c25032a57d79f08595dee38012605476f6187b2db37fb",
  "ltx25-msr-two-stage.json": "6753ff9578b6aac4c749088a459173d0d65b5aff91bae77cc45ee86af043f4e6",
  "qwen-image-edit-2511-official-full-three-reference.json": "d8a35ed05449a76129477ece8e98b6eb5d52f82bf944cd2ee71d41224b486a48",
  "qwen-image-edit-2511-official-full-two-reference.json": "badce7e8a099156878bddf192fbdbbc5a8913dead8ca58671346066ae897aad1",
  "qwen-image-edit-2511-official-full.json": "14aafed3e72330601e904423bba13afaa2201d91a6a80767172b5cb65897a55a",
  "qwen-image-edit-2511-project-keyframe-two-reference.json": "105fdebb42b943d2e23ce1be446a3a650dd6f98bcb4665e488a43055ddfa5933",
  "qwen-image-edit-2511-project-keyframe.json": "a307513d15c8bf13ad681c6d7f4b78eeccccd9c4951ba786d5676fa7ad48f9e7",
  "qwen-image-edit.json": "1be94316fa205f6f5aa661fcfee47beac829ba9c224432b7958bc61e23242146",
  "z-image-turbo.json": "3574754a502ca891c59a6eee51e029ef3eabe83c74516b31de57f7fab6f366c4",
};

const GOLDEN_ENHANCE_ARGV = [
  "-y", "-filter_threads", "8", "-i", "<out>/frozen-source/clip-a.mp4",
  "-vf", "minterpolate=fps=48:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1,unsharp=5:5:0.4",
  "-threads", "8", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "17", "-c:a", "copy",
  "<out>/frozen-enhance/enhanced.mp4",
];

const GOLDEN_STITCH_SONG_ARGV = [
  "-y",
  "-i", "<out>/frozen-source/stitch-a.mp4",
  "-i", "<out>/frozen-source/stitch-b.mp4",
  "-i", "<out>/frozen-source/song.wav",
  "-filter_complex_threads", "8",
  "-filter_complex", [
    "[0:v]scale=1920:1080:force_original_aspect_ratio=increase,crop=1920:1080,setsar=1,fps=24,tpad=stop_mode=clone:stop_duration=1,trim=end_frame=24,setpts=PTS-STARTPTS,format=yuv420p[v0]",
    "[1:v]scale=1920:1080:force_original_aspect_ratio=increase,crop=1920:1080,setsar=1,setpts=0.83333*PTS,fps=24,tpad=stop_mode=clone:stop_duration=1,trim=end_frame=30,setpts=PTS-STARTPTS,format=yuv420p[v1]",
    "[v0][v1]concat=n=2:v=1:a=0[outv]",
  ].join(";"),
  "-map", "[outv]", "-map", "2:a", "-shortest",
  "-c:v", "libx264", "-threads", "8", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p",
  "-c:a", "aac", "-b:a", "192k",
  "-movflags", "+faststart",
  "<out>/export/frozen-song/00000000-0000-4000-8000-000000005090/frozen-song-16x9.mp4",
];

const GOLDEN_STITCH_CLIPS_ARGV = [
  "-y",
  "-i", "<out>/frozen-source/stitch-a.mp4",
  "-i", "<out>/frozen-source/stitch-b.mp4",
  "-filter_complex_threads", "8",
  "-filter_complex", [
    "[0:v]scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=24,format=yuv420p[v0]",
    "[0:a]aresample=48000,aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,apad,atrim=duration=1.00000,asetpts=PTS-STARTPTS[a0]",
    "[1:v]scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=24,format=yuv420p[v1]",
    "[1:a]aresample=48000,aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,apad,atrim=duration=1.50000,asetpts=PTS-STARTPTS[a1]",
    "[v0][v1]xfade=transition=fade:duration=0.250:offset=0.750[outv]",
    "[a0][a1]acrossfade=d=0.250:c1=tri:c2=tri[outa]",
  ].join(";"),
  "-map", "[outv]", "-map", "[outa]",
  "-c:v", "libx264", "-threads", "8", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p",
  "-c:a", "aac", "-b:a", "192k",
  "-movflags", "+faststart",
  "<out>/export/frozen-clips/00000000-0000-4000-8000-000000005091/frozen-clips-9x16.mp4",
];

const GOLDEN_TIMELINE_EDIT_ARGV = [
  "-nostdin", "-n", "-threads", "2", "-i", "<edit-source>",
  "-filter_complex_threads", "2",
  "-filter_complex", [
    "[0:v:0]split=2[m][h]",
    "[m]trim=start_frame=12:end_frame=36,setpts=PTS-STARTPTS,fps=24:round=up,tpad=stop_mode=clone:stop=1,trim=end_frame=24,setpts=N/(24*TB)[motion]",
    "[h]select=eq(n\\,35),loop=loop=-1:size=1:start=0,setpts=N/(24*TB),fps=24:round=up,trim=end_frame=12,setpts=PTS-STARTPTS[held]",
    "[motion][held]concat=n=2:v=1:a=0[outv]",
    "[0:a:0]atrim=start=0.500000000000:end=1.500000000000,asetpts=PTS-0.500000000000/TB,aresample=48000:first_pts=0,apad,atrim=duration=1.500000000000[outa]",
  ].join(";"),
  "-map", "[outv]", "-map", "[outa]", "-c:a", "aac", "-b:a", "192k",
  "-c:v", "libx264", "-threads", "2", "-preset", "veryfast", "-crf", "16", "-pix_fmt", "yuv420p",
  "-r", "24", "-frames:v", "36", "-t", "1.500000000000", "-movflags", "+faststart",
  "<out>/export/frozen/00000000-0000-4000-8000-000000005092/edited/clip-0.mp4",
];
