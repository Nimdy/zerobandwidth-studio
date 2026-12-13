#!/usr/bin/env node
/**
 * Cockpit doctor: exercises the QA/audio runtime bridges, probes local services,
 * and verifies the selected model profile instead of trusting installation
 * metadata alone. Born from a real incident (2026-07-05): opencv-python 5.0 got
 * installed next to the pinned headless 4.10 and shadowed it — imports "worked",
 * version strings looked plausible, and the QA gate silently skipped all 67
 * shots of a batch. A bridge check that never runs the bridge can lie. Exact
 * Python versions and external repository revisions remain setup-owned checks.
 *
 *   node scripts/doctor.mjs            public-alpha checkup (default model profile)
 *   node scripts/doctor.mjs --public-alpha  same profile, explicitly
 *   node scripts/doctor.mjs --full     validate all 29 preserved model locks
 *   node scripts/doctor.mjs --fast     skip the slow checks (the exact model byte lock)
 *   node scripts/doctor.mjs --core     validate the legacy reduced install (unqualified)
 *
 * Exit code: 0 = healthy (warnings allowed), 1 = at least one FAIL.
 */
import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { readHostScope, templateModelRequirements } from "./doctor-template-models.mjs";
import { readDoctorModelLockPlan, verifyDoctorModelLocks } from "./doctor-model-locks.mjs";
import { studioHostId } from "./studio-host.mjs";
import { loadRepoLocalEnv } from "./load-repo-env.mjs";

loadRepoLocalEnv();
const exec = promisify(execFile);
const arguments_ = process.argv.slice(2);
const FAST = arguments_.includes("--fast");
const profileFlags = arguments_.filter((argument) =>
  ["--public-alpha", "--full", "--core"].includes(argument),
);
const unknownArguments = arguments_.filter(
  (argument) => argument !== "--fast" && !profileFlags.includes(argument),
);
if (unknownArguments.length > 0 || profileFlags.length > 1) {
  console.error(
    unknownArguments.length > 0
      ? `Unknown Doctor argument(s): ${unknownArguments.join(", ")}`
      : "Choose exactly one model profile: --public-alpha, --full, or --core.",
  );
  process.exit(2);
}
const MODEL_PROFILE = profileFlags[0]?.slice(2) ?? "public-alpha";

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const PY = process.env.COCKPIT_PYTHON ?? path.join(process.env.HOME ?? "~", "cockpit-audio-venv", "bin", "python");
const COMFY_URL = process.env.COMFY_URL ?? "http://127.0.0.1:8188";
const HOST = studioHostId();
/*
 * COMFY_DIR comes from the shell or the repository's .env.local (loaded above; the Spark's `--app` stage writes it).
 * Without either, each host defaults to where its own installer puts ComfyUI: the Spark's staged installer uses
 * ~/work/zb-studio/ComfyUI (scripts/spark/setup-studio.sh), and the 5090 keeps ~/ComfyUI. Before 2026-12-12 a Spark
 * fell back to the 5090's path and checked an empty model root (installation lifecycle review, C7).
 */
const COMFY_DIR = process.env.COMFY_DIR
  ?? (HOST === "dgx-spark"
    ? path.join(process.env.HOME ?? "~", "work", "zb-studio", "ComfyUI")
    : path.join(process.env.HOME ?? "~", "ComfyUI"));

/** Every model root ComfyUI actually searches: its own models/ plus every
 * base_path in extra_model_paths.yaml (the shared-library wiring). */
function modelRoots() {
  const roots = [path.join(COMFY_DIR, "models")];
  if (process.env.COMFY_MODELS_DIR) roots.push(process.env.COMFY_MODELS_DIR);
  const yaml = path.join(COMFY_DIR, "extra_model_paths.yaml");
  if (existsSync(yaml)) {
    for (const line of readFileSync(yaml, "utf8").split("\n")) {
      const m = line.match(/^\s*base_path:\s*(.+?)\s*$/);
      if (m) roots.push(m[1]);
    }
  }
  return [...new Set(roots)].filter((r) => existsSync(r));
}

let fails = 0;
let warns = 0;
const pass = (m) => console.log(`  ✓ ${m}`);
const fail = (m, fix) => {
  fails += 1;
  console.error(`  ✗ ${m}`);
  if (fix) console.error(`    fix: ${fix}`);
};
const warn = (m) => {
  warns += 1;
  console.warn(`  ⚠ ${m}`);
};
const section = (t) => console.log(`\n▸ ${t}`);

async function py(args, opts = {}) {
  return exec(PY, args, { timeout: opts.timeout ?? 120_000, cwd: REPO });
}

async function pyc(code, opts = {}) {
  return py(["-c", code], opts);
}

async function http(url, timeoutMs = 3_000) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    return res.ok ? res : null;
  } catch {
    return null;
  }
}

// ── 1. QA venv: package identity, not vibes ──────────────────────────────────
/*
 * THE QA/AUDIO ENVIRONMENT EACH HOST INSTALLS. The 5090 installs its CUDA lock
 * (ComfyUI/setup.sh); the DGX Spark installs its CPU lock with
 * scripts/spark/setup-studio.sh --qa (2026-11-07): the Spark's GPU belongs to
 * ComfyUI, so CPU torch there is the design, not a degradation.
 */
const QA_ENV = HOST === "dgx-spark"
  ? { torch: "2.8.0+cpu", cuda: false, install: "scripts/spark/setup-studio.sh --qa" }
  : { torch: "2.8.0+cu128", cuda: true, install: "./ComfyUI/setup.sh" };
/*
 * WHAT TO RUN, PER HOST (installation lifecycle review, 2026-12-12). On the Spark the Studio is started by
 * up-studio.sh (`npm run dev` there would boot the 5090's ComfyUI launcher) and its models come from the staged
 * installer, not the 5090's COMFYUI_SETUP.md path.
 */
const HOST_COMMANDS = HOST === "dgx-spark"
  ? { start: "bash scripts/spark/up-studio.sh", models: "bash scripts/spark/setup-studio.sh --models (optional groups: scripts/spark/fetch-models.sh <group>)" }
  : { start: "npm run dev", models: "see COMFYUI_SETUP.md" };
section(`QA/audio venv (${PY})`);
if (!existsSync(PY)) {
  fail(`venv python missing at ${PY}`, QA_ENV.install);
} else {
  // Conflict detection FIRST: two opencv distributions fight over the same
  // cv2/ module directory and the loser's files half-survive. This is the
  // exact failure that killed the gate.
  try {
    const { stdout } = await pyc(
      "import importlib.metadata as md, json;" +
        "dists=[d.metadata['Name'] for d in md.distributions()];" +
        "print(json.dumps(sorted(n for n in dists if n and 'opencv' in n.lower())))",
    );
    const opencvs = JSON.parse(stdout.trim());
    if (opencvs.length > 1) {
      fail(
        `conflicting OpenCV distributions coexist: ${opencvs.join(", ")} — the cv2 module is whichever installed last`,
        HOST === "dgx-spark" ? `${QA_ENV.install} (the installer refuses a mixed environment; scripts/spark/setup-qa.sh --replace moves it aside)` : `${PY.replace(/python$/, "pip")} uninstall -y ${opencvs.join(" ")} && ${PY.replace(/python$/, "pip")} install opencv-python-headless==4.10.0.84`,
      );
    } else if (opencvs.length === 1 && opencvs[0] !== "opencv-python-headless") {
      fail(`wrong OpenCV distribution: ${opencvs[0]} (need opencv-python-headless)`, "see setup.sh QA stack pins");
    } else if (opencvs.length === 0) {
      fail("no OpenCV installed", QA_ENV.install);
    } else {
      pass("single OpenCV distribution (opencv-python-headless)");
    }
  } catch (e) {
    fail(`venv python not executable: ${e.message}`);
  }

  // Pins: exact versions + the symbols the gate actually uses.
  const PIN_CHECK =
    "import cv2, torch, torchvision, torchaudio, json;" +
    "print(json.dumps({'cv2': cv2.__version__, 'cascade': hasattr(cv2,'CascadeClassifier')," +
    "'torch': torch.__version__, 'tv': torchvision.__version__, 'ta': torchaudio.__version__," +
    "'cuda': torch.cuda.is_available()}))";
  try {
    const { stdout } = await pyc(PIN_CHECK, { timeout: 60_000 });
    const v = JSON.parse(stdout.trim());
    if (!v.cv2.startsWith("4.10")) fail(`cv2 ${v.cv2} (pinned: 4.10.x)`, "reinstall opencv-python-headless==4.10.0.84");
    else if (!v.cascade) fail("cv2 has no CascadeClassifier — gate inspector cannot run");
    else pass(`cv2 ${v.cv2} with CascadeClassifier`);
    if (v.torch !== QA_ENV.torch) fail(`torch ${v.torch} (pinned on ${HOST}: ${QA_ENV.torch} — a drifted torch breaks Demucs)`, QA_ENV.install);
    else pass(`torch ${v.torch} / torchvision ${v.tv} / torchaudio ${v.ta}`);
    if (QA_ENV.cuda && !v.cuda) warn("torch.cuda.is_available() = false in the venv (Demucs will run CPU-slow)");
    if (!QA_ENV.cuda) pass(`CPU torch on ${HOST} by design (the GPU belongs to ComfyUI; Demucs runs on CPU)`);
  } catch (e) {
    fail(`pin check failed: ${(e.stderr || e.message || "").toString().slice(0, 200)}`, QA_ENV.install);
  }

  // Remaining QA/audio imports (cheap).
  for (const mod of ["easyocr", "faster_whisper", "onnxruntime", "imageio_ffmpeg", "librosa", "soundfile", "demucs"]) {
    try {
      await pyc(`import ${mod}`, { timeout: 90_000 });
      pass(`import ${mod}`);
    } catch {
      fail(`import ${mod} failed`, QA_ENV.install);
    }
  }
}

// ── 2. Bridges: run the REAL scripts on REAL input ───────────────────────────
section("Python bridges (executed, not imported)");
if (!existsSync(PY)) {
  fail("skipped — no venv python");
} else {
  const tmp = tmpdir();
  const testPng = path.join(tmp, "cockpit-doctor-test.png");
  const testWav = path.join(tmp, "cockpit-doctor-test.wav");

  // Generate test assets with the venv itself (also exercises cv2 write + soundfile).
  try {
    await pyc(
      `import cv2, numpy as np; img=np.zeros((256,256,3),np.uint8); img[:,:,1]=np.tile(np.arange(256,dtype=np.uint8),(256,1)); cv2.putText(img,'X',(90,140),cv2.FONT_HERSHEY_SIMPLEX,3,(255,255,255),4); cv2.imwrite(${JSON.stringify(testPng)}, img)`,
    );
    await pyc(
      `import numpy as np, soundfile as sf; t=np.linspace(0,2,32000); sf.write(${JSON.stringify(testWav)}, (0.5*np.sin(2*np.pi*220*t)).astype('float32'), 16000)`,
    );
    pass("test assets generated (cv2 imwrite + soundfile write)");
  } catch (e) {
    fail(`could not generate test assets: ${(e.stderr || e.message).toString().slice(0, 160)}`);
  }

  // Export, continuity, voice engineering, and receipt instruments rely on
  // this portable binary. Execute it: an import or version string alone can
  // still hide a missing/corrupt bundled executable.
  try {
    const { stdout: pathOutput } = await pyc(
      "import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())",
    );
    const ffmpeg = pathOutput.trim();
    if (!ffmpeg) throw new Error("imageio-ffmpeg returned an empty binary path");
    const { stdout: versionOutput } = await exec(ffmpeg, ["-version"], {
      timeout: 15_000,
    });
    const versionLine = versionOutput.split("\n")[0]?.trim();
    if (!/^ffmpeg version\b/i.test(versionLine ?? "")) {
      throw new Error(`unexpected ffmpeg banner: ${versionLine ?? "empty"}`);
    }
    pass(`bundled ffmpeg executes (${versionLine})`);
  } catch (e) {
    fail(
      `bundled ffmpeg FAILED — export/continuity/voice paths are unavailable: ${(e.stderr || e.message).toString().slice(0, 200)}`,
      `${QA_ENV.install} (validated imageio-ffmpeg package)`,
    );
  }

  // Gate inspector — the one that silently died.
  try {
    const { stdout } = await py([path.join(REPO, "lib/qa/inspect_keyframe.py"), testPng]);
    const out = JSON.parse(stdout.trim());
    if (out.ok && typeof out.sharpness === "number" && typeof out.contrast === "number") {
      pass(`inspect_keyframe.py executes (sharpness ${out.sharpness}, contrast ${out.contrast})`);
    } else {
      fail(`inspect_keyframe.py returned not-ok: ${JSON.stringify(out).slice(0, 160)}`);
    }
  } catch (e) {
    fail(`inspect_keyframe.py FAILED — the QA gate will silently skip every shot: ${(e.stderr || e.stdout || e.message).toString().slice(0, 160)}`);
  }

  // The song is MEASURED, not analysed (commit 5ef86bd closed the librosa
  // half-migration; lib/audio/analyze_audio.py is gone). Attaching a song runs
  // the bundled ffmpeg over the file and reads the last `time=` it prints
  // (lib/comfy/ffmpeg.ts probeAudioSeconds). This exercises exactly that on the
  // synthetic wav, so a broken ffmpeg cannot pass on its banner alone.
  try {
    const { stdout: pathOutput } = await py(["-c", "import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())"], { timeout: 60_000 });
    const ffmpeg = pathOutput.trim();
    let stderr = "";
    try {
      ({ stderr } = await exec(ffmpeg, ["-hide_banner", "-i", testWav, "-map", "0:a:0", "-f", "null", "-"], { timeout: 120_000 }));
    } catch (e) {
      stderr = (e.stderr ?? "").toString();
    }
    let last = null;
    const re = /time=(\d+):(\d+):(\d+(?:\.\d+)?)/g;
    for (let m = re.exec(stderr); m; m = re.exec(stderr)) last = m;
    const seconds = last ? Number(last[1]) * 3600 + Number(last[2]) * 60 + parseFloat(last[3]) : 0;
    if (seconds > 0) pass(`song length measures through ffmpeg (${seconds.toFixed(2)} s on the synthetic wav)`);
    else fail(`song length measure returned 0 s — attaching a song would store no length: ${stderr.slice(-160)}`);
  } catch (e) {
    fail(`song length measure FAILED — attaching a song would store no length: ${(e.stderr || e.message).toString().slice(0, 160)}`);
  }
}

// ── 3. Services ───────────────────────────────────────────────────────────────
section("Services");
const comfy = await http(`${COMFY_URL}/system_stats`);
if (comfy) {
  const stats = await comfy.json();
  const dev = stats.devices?.[0];
  pass(`ComfyUI up at ${COMFY_URL} (${dev?.name ?? "gpu unknown"})`);
} else if (HOST === "dgx-spark") {
  /* The Spark's ComfyUI is the zb-comfy user unit, started and recovered through the guardian, never by a pidfile script (2026-11-23). */
  warn(`ComfyUI not reachable at ${COMFY_URL}: its unit is zb-comfy.service (systemctl --user status zb-comfy.service says why), and the System page's ComfyUI row starts or recovers it through the guardian`);
} else {
  warn(`ComfyUI not reachable at ${COMFY_URL} — npm run dev starts it, or ./ComfyUI/comfyui-server.sh --start`);
}
if (await http("http://localhost:3000/api/projects")) pass("cockpit UI up on :3000");
else warn(`cockpit UI not running (${HOST_COMMANDS.start})`);
if (await http("http://127.0.0.1:8090/health")) pass("brain (Qwen3-4B) up on :8090");
else warn("brain not running on :8090 (./brain/brain-server.sh --start) — suggestions/Director degrade");
if (await http("http://127.0.0.1:8091/health")) pass("VLM critic up on :8091");
else console.log("  · VLM critic down on :8091 — expected during render batches (RAM); ./brain/vlm-server.sh --start when idle");

// ── 4. Model files: everything the shipped templates reference ───────────────
const modelRequirements = templateModelRequirements({
  templatesDir: path.join(REPO, "templates"),
  hostScope: readHostScope(path.join(REPO, "lib/system/hardware/workflow-hosts.json")),
  hostId: HOST,
});
const modelLockPlan = readDoctorModelLockPlan({
  repoDir: REPO, requirements: modelRequirements, hostId: HOST, profile: MODEL_PROFILE,
});
const roots = modelRoots();
section(`Model files (${roots.join(", ") || "no model roots found"})`);
if (!roots.length) {
  warn(`no model roots found — checked ${COMFY_DIR}/models and extra_model_paths.yaml base_paths`);
} else {
  // Self-updating: scan the repo's template graphs for model-name inputs. A
  // template scoped to other hardware (lib/system/hardware/workflow-hosts.json)
  // is reported, never failed: the Spark's BF16 weights must not stop the 5090.
  const { required, elsewhere } = modelRequirements;
  const wanted = new Set(required.keys());
  for (const [model, scope] of [...elsewhere].sort()) {
    console.log(`  · ${model} (${scope.profiles.join(", ")} only; not required on this ${HOST} host)`);
  }
  // One recursive listing, matched by basename (models live in subfolders).
  const onDisk = new Set();
  const walk = (dir, depth = 0) => {
    if (depth > 4) return;
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) walk(path.join(dir, e.name), depth + 1);
      else onDisk.add(e.name);
    }
  };
  try {
    for (const root of roots) walk(root);
    for (const m of [...wanted].sort()) {
      if (onDisk.has(path.basename(m))) pass(m);
      else {
        const { disposition } = modelLockPlan.models.get(path.basename(m));
        if (disposition.level === "warn") {
          warn(
            disposition.reason === "omitted-by-legacy-core-profile"
              ? `${m} absent (intentionally omitted by legacy --core; this install is not public-alpha qualified)`
              : disposition.reason === "optional-dgx-capability"
                ? `${m} absent (optional DGX capability; select its model group to install, or --full to require it)`
                : `${m} absent (outside the active public-alpha model profile)`,
          );
        } else {
          fail(`missing model: ${m}`, `download into one of: ${roots.join(", ")} (${HOST_COMMANDS.models})`);
        }
      }
    }
  } catch (e) {
    warn(`could not scan model roots: ${e.message}`);
  }
}

// The template scan above catches missing names cheaply, which is appropriate
// for every startup preflight. A non-fast Doctor also proves the exact checked-in
// artifact bytes. The downloader's verify-only mode is offline, fail-closed,
// and hashes at idle I/O / low CPU priority so it cannot silently accept a
// same-size replacement while remaining tolerable on the render workstation.
if (!FAST) {
  const lockScript = path.join(REPO, "ComfyUI", "download-models.sh");
  section(`Host model byte locks (${HOST}; offline SHA-256 verification)`);
  try {
    for (const [model, entry] of modelLockPlan.models) {
      if (entry.disposition.level === "fail" && !entry.lock) throw new Error(`No model byte lock for ${model}`);
    }
    const { stdout } = await verifyDoctorModelLocks({
      selected: modelLockPlan.selected,
      repoDir: REPO,
      modelsDir: process.env.COMFY_MODELS_DIR ?? path.join(COMFY_DIR, "models"),
      profile: MODEL_PROFILE,
    });
    const verified = stdout.match(/✓ verified:/gu)?.length ?? 0;
    pass(`${verified} host-eligible model artifact(s) match the checked-in byte locks`);
  } catch (error) {
    const detail = (error.stdout || error.stderr || error.message || "")
      .toString()
      .trim()
      .split("\n")
      .filter(Boolean)
      .slice(-2)
      .join(" · ")
      .slice(0, 360);
    fail(
      `host model byte-lock verification failed${detail ? `: ${detail}` : ""}`,
      `install the missing host-eligible model group, then rerun Doctor --${MODEL_PROFILE} (${lockScript} supplies the shared locks)`,
    );
  }
} else {
  console.log("  · exact model byte lock skipped in fast mode — run Doctor without --fast before release");
}

// ── verdict ───────────────────────────────────────────────────────────────────
console.log(`\n${fails ? "✗" : "✓"} doctor: ${fails} failure(s), ${warns} warning(s) (model profile: ${MODEL_PROFILE})${FAST ? " (fast mode — slow checks skipped)" : ""}`);
process.exit(fails ? 1 : 0);
