/**
 * `lib/qa/inspect_clip.py` STREAMS ITS FRAMES, AND ITS NUMBERS DID NOT MOVE
 * (DGX unlock audit, step "Return idle memory", 2026-09-26).
 *
 * The inspector used to decode every frame to float32 and keep them all, plus a
 * float grey copy of each: 6.24 GB peak for a 185-frame 1920x1088 Spark take,
 * 12.52 GB for 377 frames. On the Spark that is the render's own pool, and the
 * batch runs the inspector unfenced beside the next load. It now keeps the
 * previous grey frame and the per-frame rows only.
 *
 * Two things are held here, against the real script and a real decoder:
 *  1. The JSON is BYTE-IDENTICAL to the whole-clip algorithm it replaced, which
 *     is embedded below verbatim (code only) as the oracle, on clips with
 *     motion, colour drift, a cut, an odd frame count and a non-default chunk,
 *     and on the too-short error path.
 *  2. Peak memory no longer grows with the clip: on a clip whose float32 frames
 *     alone are ~1 GB, the inspector's peak RSS stays under a quarter of that.
 *     The old algorithm exceeds the bound on the same clip, so the bound is
 *     real rather than generous.
 *
 * Needs the QA venv's OpenCV (COCKPIT_PYTHON, else ~/cockpit-audio-venv), the
 * interpreter the cockpit itself runs this script with. Where that interpreter
 * does not exist the test says so and returns, like the beat analyser's
 * self-test; where it exists and fails, the test fails.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const REPO = process.cwd();
const SCRIPT = path.join(REPO, "lib/qa/inspect_clip.py");
const PYTHON = process.env.COCKPIT_PYTHON ?? path.join(os.homedir(), "cockpit-audio-venv", "bin", "python");
const HAVE_PYTHON = existsSync(PYTHON);
const tmp = mkdtempSync(path.join(os.tmpdir(), "zb-inspect-clip-"));
after(() => rmSync(tmp, { recursive: true, force: true }));

/* The whole-clip algorithm as it stood before streaming, code only. */
const WHOLE_CLIP_ORACLE = `import json
import sys

try:
    import cv2
    import numpy as np

    src = sys.argv[1]
    chunk_sec = float(sys.argv[2]) if len(sys.argv) > 2 else 1.0
    cap = cv2.VideoCapture(src)
    fps = cap.get(cv2.CAP_PROP_FPS) or 16
    frames = []
    while True:
        ok, f = cap.read()
        if not ok:
            break
        frames.append(f.astype(np.float32))
    n = len(frames)
    if n < 2:
        raise ValueError(f"clip decodes {n} frames")
    h, w = frames[0].shape[:2]
    gray = [cv2.cvtColor(f.astype(np.uint8), cv2.COLOR_BGR2GRAY).astype(np.float32) for f in frames]
    face = [g[int(h * 0.30) : int(h * 0.70), int(w * 0.30) : int(w * 0.70)] for g in gray]

    motion = [float(np.abs(gray[i] - gray[i - 1]).mean()) for i in range(1, n)]
    face_motion = [float(np.abs(face[i] - face[i - 1]).mean()) for i in range(1, n)]

    step = max(1, int(round(fps * chunk_sec)))
    per_second = [round(float(np.mean(motion[i : i + step])), 2) for i in range(0, len(motion), step)]

    means = np.array([[float(f[:, :, c].mean()) for c in range(3)] for f in frames])
    buckets = np.array([means[i : i + step].mean(axis=0) for i in range(0, n, step)])
    color_spread = round(float(buckets.std(axis=0).mean()), 2)
    color_jump = round(float(np.abs(np.diff(means, axis=0)).mean(axis=1).max()), 2)

    dead = sum(
        1
        for i in range(0, len(motion), step)
        if len(motion[i : i + step]) == step and float(np.mean(motion[i : i + step])) < 0.5
    )
    top = sorted(range(len(motion)), key=lambda i: -motion[i])[:3]

    print(
        json.dumps(
            {
                "ok": True,
                "frames": n,
                "fps": round(fps, 2),
                "seconds": round(n / fps, 2),
                "width": w,
                "height": h,
                "motionMean": round(float(np.mean(motion)), 2),
                "faceMotionMean": round(float(np.mean(face_motion)), 2),
                "perSecondMotion": per_second,
                "deadSeconds": dead,
                "maxJumps": [{"frame": i + 1, "sec": round((i + 1) / fps, 2), "diff": round(motion[i], 2)} for i in top],
                "colorSpread": color_spread,
                "colorJumpMax": color_jump,
            }
        )
    )
except Exception as e:
    print(json.dumps({"ok": False, "error": str(e)}))
    sys.exit(1)
`;
const ORACLE = path.join(tmp, "inspect_clip_whole.py");
writeFileSync(ORACLE, WHOLE_CLIP_ORACLE);

/*
 * Clips with something to measure: a moving block, a slow colour drift, noise,
 * a hard cut two thirds in, and a held stretch so a dead second exists. MJPG in
 * AVI because every OpenCV build can both write and read it.
 */
const WRITE_CLIP = `import sys
import cv2
import numpy as np
path, w, h, n, fps, seed = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), int(sys.argv[4]), float(sys.argv[5]), int(sys.argv[6])
rng = np.random.default_rng(seed)
out = cv2.VideoWriter(path, cv2.VideoWriter_fourcc(*"MJPG"), fps, (w, h))
if not out.isOpened():
    raise SystemExit("MJPG writer unavailable")
base = rng.integers(0, 255, (h, w, 3), dtype=np.uint8)
for i in range(n):
    frame = (base.astype(np.int32) + i * 2).clip(0, 255).astype(np.uint8)
    if i > (2 * n) // 3:
        frame = 255 - frame
    held = n // 3 <= i < n // 3 + int(fps * 1.5)
    x = (n // 3 if held else i) * 5 % max(1, w - 40)
    frame[h // 3 : h // 3 + 40, x : x + 40] = (20, 200 - i % 150, 90)
    out.write(frame)
out.release()
`;
const WRITER = path.join(tmp, "write_clip.py");
writeFileSync(WRITER, WRITE_CLIP);

function clip(name, { w, h, n, fps = 24, seed = 7 }) {
  const file = path.join(tmp, `${name}.avi`);
  execFileSync(PYTHON, [WRITER, file, String(w), String(h), String(n), String(fps), String(seed)], { timeout: 120_000 });
  return file;
}

/** Run a script under the QA interpreter; stdout, exit status and the child's peak RSS in kB. */
function inspect(script, args) {
  const measured = spawnSync(PYTHON, ["-c", `import json, resource, subprocess, sys
r = subprocess.run(sys.argv[1:], capture_output=True, text=True)
print(json.dumps({"stdout": r.stdout, "status": r.returncode, "maxrss": resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss}))`,
    PYTHON, script, ...args], { encoding: "utf8", timeout: 300_000, env: { ...process.env, CUDA_VISIBLE_DEVICES: "" } });
  assert.equal(measured.status, 0, measured.stderr);
  return JSON.parse(measured.stdout);
}

test("the streamed inspector prints byte-for-byte what the whole-clip inspector printed", () => {
  if (!HAVE_PYTHON) {
    console.log(`    (no QA interpreter at ${PYTHON}; inspector parity not run)`);
    return;
  }
  const cases = [
    { name: "moving", clip: { w: 160, h: 96, n: 97 }, args: [] },
    { name: "odd-and-chunked", clip: { w: 150, h: 90, n: 73, fps: 25, seed: 11 }, args: ["0.5"] },
    { name: "slow-chunk", clip: { w: 128, h: 72, n: 121, fps: 24, seed: 3 }, args: ["2.0"] },
  ];
  for (const entry of cases) {
    const file = clip(entry.name, entry.clip);
    const streamed = inspect(SCRIPT, [file, ...entry.args]);
    const whole = inspect(ORACLE, [file, ...entry.args]);
    assert.equal(streamed.status, 0, `${entry.name}: ${streamed.stdout}`);
    assert.equal(JSON.parse(streamed.stdout).ok, true);
    assert.equal(JSON.parse(streamed.stdout).frames, entry.clip.n, "every frame was read");
    assert.ok(JSON.parse(streamed.stdout).motionMean > 0, "the fixture moves, so the comparison means something");
    assert.equal(streamed.stdout, whole.stdout, `${entry.name}: identical JSON`);
  }

  const single = clip("single", { w: 64, h: 48, n: 1 });
  const streamed = inspect(SCRIPT, [single]);
  const whole = inspect(ORACLE, [single]);
  assert.equal(streamed.status, 1);
  assert.equal(streamed.stdout, whole.stdout, "the too-short error is the same sentence");
  assert.match(streamed.stdout, /clip decodes 1 frames/);
});

test("the inspector's peak memory no longer grows with the clip", () => {
  if (!HAVE_PYTHON) {
    console.log(`    (no QA interpreter at ${PYTHON}; inspector memory bound not run)`);
    return;
  }
  const w = 640, h = 360, n = 300;
  const file = clip("long", { w, h, n, seed: 5 });
  const wholeClipFloat32Kb = (w * h * 3 * 4 * n) / 1024;
  const bound = wholeClipFloat32Kb / 4;
  const streamed = inspect(SCRIPT, [file]);
  assert.equal(streamed.status, 0, streamed.stdout);
  assert.equal(JSON.parse(streamed.stdout).frames, n);
  assert.ok(streamed.maxrss < bound,
    `peak ${Math.round(streamed.maxrss / 1024)} MB must stay under ${Math.round(bound / 1024)} MB, a quarter of the clip's float32 frames`);
  const whole = inspect(ORACLE, [file]);
  assert.ok(whole.maxrss > bound, `the bound separates the two: the whole-clip inspector peaked at ${Math.round(whole.maxrss / 1024)} MB`);
  assert.equal(streamed.stdout, whole.stdout);
});
