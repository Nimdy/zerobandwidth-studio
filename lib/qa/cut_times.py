#!/usr/bin/env python3
"""WHERE ARE THE CUTS IN THIS FILM? — with a self-test.

    cut_times.py <video> [--threshold 0.35]
      -> {"ok": true, "fps", "seconds", "cuts": [...], "cutFrames": [...]}

    cut_times.py --selftest
      -> builds films whose cuts it already knows, and finds them

## Why this exists as a file rather than a snippet

MEASURED_REFERENCE 8bs verified an exported film by detecting its cuts, and that
detector was written inline and thrown away. The claim it produced — "the
exported cuts land 0.0 ms from plan" — is one of the load-bearing numbers in
this repo, and nothing can re-run it. 8bt needed the same measurement again.

So it lives here, and it validates itself the way `onset_times.py` and
`audio_match.py` do: it renders films whose cuts it already knows and has to
find them before it will report on anything real.

## What it measures, and the one thing it cannot

A cut is a frame whose content jumps. This takes the mean absolute difference
between consecutive frames on a downscaled colour copy, and calls a peak a
cut when it stands far above the local motion around it — RELATIVE to that
neighbourhood, not against a fixed number, because a still clip and a whipping
camera move have completely different baselines and a fixed threshold either
misses cuts inside the moving one or invents them inside the still one.

**It cannot see a cut between two shots that look alike.** Two takes of the same
locked-off frame cut together produce almost no difference, and this will report
one shot. That is a real limit and not a tuning problem: use it to verify cuts
whose positions are already expected, never to discover how many shots a film
has.
"""

import json
import os
import re
import subprocess
import sys
import tempfile

try:
    import numpy as np
except ImportError:  # pragma: no cover
    print(json.dumps({"ok": False, "error": "numpy is required; use the cockpit-audio-venv interpreter"}))
    sys.exit(1)

WIDTH, HEIGHT = 64, 36
# MEASURED, not chosen. Across the self-test fixtures — six solid-colour shots,
# five fast ones a third of a second apart, and four shots of moving content —
# a real cut scores 0.293 to 0.993 above its local baseline while the largest
# score anywhere else is 0.011. That is a factor of 27, so this sits 9x above
# the noise and 3x below the weakest real cut and is nowhere near a knife edge.
# The first version used 0.35 and silently missed a yellow-to-white cut (0.332)
# and every cut in the moving film.
DEFAULT_THRESHOLD = 0.10
_FFMPEG = []


def ffmpeg_exe():
    """The same ffmpeg the cockpit uses (`lib/comfy/ffmpeg.ts:53`); none is on PATH here."""
    if not _FFMPEG:
        try:
            import imageio_ffmpeg
            _FFMPEG.append(imageio_ffmpeg.get_ffmpeg_exe())
        except Exception:  # noqa: BLE001
            _FFMPEG.append("ffmpeg")
    return _FFMPEG[0]


def probe_fps(path):
    """The container's frame rate as an exact ratio, never rounded to an int."""
    done = subprocess.run(
        [ffmpeg_exe(), "-hide_banner", "-i", path], capture_output=True,
    )
    text = done.stderr.decode("utf-8", "replace")
    match = re.search(r"(\d+(?:\.\d+)?)\s*fps", text)
    return float(match.group(1)) if match else 24.0


def frames(path):
    """
    Every frame, tiny and in COLOUR. Small on purpose — this measures cuts, not
    detail — but never greyscale, which was the first version and was wrong.

    Red and green have nearly the same luma. Measured on a six-shot test film,
    the red-to-green cut scored **0.0000 in greyscale and 0.4954 in RGB**: the
    instrument reported two of five cuts and every one it missed was a real cut
    between two shots of similar brightness. A film graded to a consistent
    luminance — which is most films — would have been the worst case.
    """
    done = subprocess.run(
        [ffmpeg_exe(), "-hide_banner", "-loglevel", "error", "-i", path,
         "-vf", f"scale={WIDTH}:{HEIGHT},format=rgb24", "-f", "rawvideo", "-"],
        capture_output=True,
    )
    if done.returncode != 0:
        raise RuntimeError(done.stderr.decode("utf-8", "replace").strip()[:300] or "ffmpeg failed")
    data = np.frombuffer(done.stdout, dtype=np.uint8)
    stride = WIDTH * HEIGHT * 3
    count = data.size // stride
    if count == 0:
        raise ValueError("no frames could be read from this file")
    return data[: count * stride].reshape(count, stride).astype(np.float64) / 255.0


def detect(path, threshold=None):
    """
    `threshold=None` rather than `=DEFAULT_THRESHOLD`, because a default argument
    is bound when the function is DEFINED. With the constant baked in, changing
    `DEFAULT_THRESHOLD` at runtime changed nothing — which made the constant
    untestable and quietly made two break-tests of it pass while doing nothing.
    """
    if threshold is None:
        threshold = DEFAULT_THRESHOLD
    fps = probe_fps(path)
    pixels = frames(path)
    if pixels.shape[0] < 3:
        raise ValueError("too few frames to find a cut")
    delta = np.abs(np.diff(pixels, axis=0)).mean(axis=1)

    # A cut stands above the motion AROUND it. A fixed threshold cannot serve
    # both a locked-off shot and a whip pan; the local median can.
    span = max(5, int(fps))
    local = np.array([
        np.median(delta[max(0, i - span):i + span + 1]) for i in range(delta.size)
    ])
    score = delta - local
    peaks = []
    for i in range(delta.size):
        if score[i] < threshold:
            continue
        lo, hi = max(0, i - 2), min(delta.size, i + 3)
        if delta[i] >= delta[lo:hi].max():
            peaks.append(i)

    # A cut is one frame, not three. Collapse anything within a couple of frames.
    merged = []
    for i in peaks:
        if merged and i - merged[-1] <= 2:
            if delta[i] > delta[merged[-1]]:
                merged[-1] = i
            continue
        merged.append(i)

    # `delta[i]` compares frame i to i+1, so the NEW shot starts at i+1.
    return {
        "fps": round(fps, 4),
        "seconds": round(pixels.shape[0] / fps, 4),
        "frameCount": int(pixels.shape[0]),
        "cutFrames": [int(i + 1) for i in merged],
        "cuts": [round((i + 1) / fps, 4) for i in merged],
        "strength": [round(float(score[i]), 4) for i in merged],
    }


# ----------------------------------------------------------------- selftest --

def _film(path, shots, fps=24):
    """A film of solid colours, one per shot, cut hard. `shots` is [(seconds, colour)]."""
    parts = []
    for seconds, colour in shots:
        parts += ["-f", "lavfi", "-t", f"{seconds:.6f}",
                  "-i", f"color=c={colour}:s=320x180:r={fps}"]
    joins = "".join(f"[{i}:v]" for i in range(len(shots)))
    done = subprocess.run(
        [ffmpeg_exe(), "-hide_banner", "-loglevel", "error", "-y", *parts,
         "-filter_complex", f"{joins}concat=n={len(shots)}:v=1:a=0[v]",
         "-map", "[v]", "-r", str(fps), "-pix_fmt", "yuv420p", path],
        capture_output=True,
    )
    if done.returncode != 0:
        raise RuntimeError(done.stderr.decode("utf-8", "replace")[-300:])


def _noisy_film(path, shots, fps=24):
    """The same, but every shot is moving — a cut must still stand out of motion."""
    parts = []
    for seconds, _colour in shots:
        parts += ["-f", "lavfi", "-t", f"{seconds:.6f}",
                  "-i", f"testsrc2=s=320x180:r={fps}"]
    # Each shot is the same moving source under a different hue, because this
    # ffmpeg build's testsrc2 has no `seed`. Moving content with a real colour
    # jump between shots is exactly the case being tested.
    stages = "".join(f"[{i}:v]hue=h={i * 83}[h{i}];" for i in range(len(shots)))
    joins = "".join(f"[h{i}]" for i in range(len(shots)))
    done = subprocess.run(
        [ffmpeg_exe(), "-hide_banner", "-loglevel", "error", "-y", *parts,
         "-filter_complex", f"{stages}{joins}concat=n={len(shots)}:v=1:a=0[v]",
         "-map", "[v]", "-r", str(fps), "-pix_fmt", "yuv420p", path],
        capture_output=True,
    )
    if done.returncode != 0:
        raise RuntimeError(done.stderr.decode("utf-8", "replace")[-300:])


def selftest():
    failures, checks = [], 0
    work = tempfile.mkdtemp(prefix="cut-times-")

    def expect(name, builder, shots, fps=24, tolerance=0.001):
        nonlocal checks
        checks += 1
        path = os.path.join(work, f"{name}.mp4")
        builder(path, shots, fps)
        try:
            got = detect(path)
        except Exception as error:  # noqa: BLE001
            failures.append(f"{name}: {error}")
            return None
        expected, at = [], 0.0
        for seconds, _ in shots[:-1]:
            at += seconds
            expected.append(round(at, 4))
        if len(got["cuts"]) != len(expected):
            failures.append(f"{name}: found {len(got['cuts'])} cuts {got['cuts']}, expected {len(expected)} {expected}")
            return got
        worst = max(abs(a - b) for a, b in zip(got["cuts"], expected))
        if worst > tolerance:
            failures.append(f"{name}: worst cut {worst*1000:.1f} ms from where it was built "
                            f"(got {got['cuts']}, built {expected})")
        return got

    # Six shots at the lengths the beat cut actually plans, so the instrument is
    # checked on the shape of film it will be used on.
    expect("planned", _film, [(5.375, "red"), (5.375, "green"), (3.375, "blue"),
                              (4.375, "yellow"), (3.375, "magenta"), (4.375, "cyan")])

    # Cuts a third of a second apart: the lattice this repo's clip lengths sit
    # on. A detector that merges these cannot verify a fast cut.
    expect("fast", _film, [(0.5, "red"), (0.3333, "green"), (0.3333, "blue"),
                           (0.3333, "yellow"), (0.5, "white")])

    # EVERY SHOT MOVING. A fixed threshold either misses these or invents cuts
    # inside them; this is the case the local-median baseline exists for.
    expect("in motion", _noisy_film, [(2.0, None), (2.0, None), (2.0, None), (2.0, None)])

    # A film with NO cut must report none. An instrument that finds cuts in a
    # continuous shot would have confirmed 8bs's claim no matter what happened.
    checks += 1
    path = os.path.join(work, "single.mp4")
    _noisy_film(path, [(4.0, None)])
    single = detect(path)
    if single["cuts"]:
        failures.append(f"a single continuous shot reported {len(single['cuts'])} cuts at {single['cuts']}")

    # And the honest limit, asserted so nobody trusts this to COUNT shots: two
    # identical shots cut together are invisible here, by construction.
    checks += 1
    path = os.path.join(work, "identical.mp4")
    _film(path, [(2.0, "red"), (2.0, "red")])
    identical = detect(path)
    if identical["cuts"]:
        failures.append("two identical shots reported a cut; the documented limit no longer holds, "
                        "which means the threshold is finding noise")

    return {"ok": not failures, "checks": checks, "failures": failures}


def main():
    argv = sys.argv[1:]
    if "--selftest" in argv:
        result = selftest()
        print(json.dumps(result, indent=2))
        sys.exit(0 if result["ok"] else 1)
    if not argv:
        print(json.dumps({"ok": False, "error": "usage: cut_times.py <video> [--threshold N]"}))
        sys.exit(2)
    threshold = float(argv[argv.index("--threshold") + 1]) if "--threshold" in argv else DEFAULT_THRESHOLD
    try:
        print(json.dumps({"ok": True, "file": argv[0], **detect(argv[0], threshold)}))
    except Exception as error:  # noqa: BLE001
        print(json.dumps({"ok": False, "file": argv[0], "error": str(error)}))
        sys.exit(1)


if __name__ == "__main__":
    main()
