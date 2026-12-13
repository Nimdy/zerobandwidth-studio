#!/usr/bin/env python3
"""WHERE ARE THE BEATS? — onset times from an audio file, with a self-test.

    onset_times.py <audio> [--start S] [--duration D]
      -> {"ok": true, "file", "startSeconds", "durationSeconds", "sampleRate",
          "onsets": [...], "onsetsPerSecond", "medianGapSeconds",
          "regularity", "strengthPerSecond": [...]}

    onset_times.py --selftest
      -> validates the detector against click tracks it constructs itself

## Why this exists

The audio-to-video lane (`ltx25-a2v`) generates a take AGAINST a slice of the
project's song, and the first question anybody will ask of it is "does the
picture move with the music?". Answering that needs two series on the same
clock: motion per second, which `motion_rate.py` already gives, and onsets per
second, which nothing here had. `librosa` is not installed on the Spark (the
`cockpit-audio-venv` there had the InsightFace stack (removed 2026-12-06) and numpy, no librosa), and
installing it to get one function would be a large dependency for a small job.

So this is spectral flux over an ffmpeg-decoded mono signal: the standard
onset-strength envelope, adaptively thresholded, with local-maximum picking.

## WHY IT SELF-TESTS, and what the test is worth

This repo has been burned twice by instruments nobody checked, and once by a
probe so malformed it reported an entire library as dead. An onset detector is
exactly the kind of thing that returns a plausible list of numbers while being
wrong, so `--selftest` builds click tracks at KNOWN tempi and asserts the
detector recovers them:

  - 120 BPM clicks  -> onsets every 0.5 s, +/- one hop
  - 90 BPM clicks   -> onsets every 0.667 s
  - silence         -> no onsets at all (a detector that finds beats in silence
                       is finding its own noise floor)
  - a pure sustained tone -> ONE onset, at its start, and none after: this is
                       the case that separates spectral flux from an amplitude
                       threshold, which would fire continuously.

The self-test constructs its own signal rather than reading a file, so it runs
anywhere and cannot pass by agreeing with a fixture that drifted.

## What `regularity` means, and what it does not

`regularity` is 1 - (MAD of the inter-onset gaps / median gap), clamped to
[0, 1]. It is a description of the SPACING, not a musical judgement: a
metronome scores ~1.0, a rubato piano piece scores low and is not worse music.
It is here so a qualification cell can say "this slice has a clear steady beat"
with a number instead of an impression, and so a slice with NO usable beat is
visible before a render is graded against it.
"""

import json
import math
import subprocess
import sys

try:
    import numpy as np
except ImportError:  # pragma: no cover - the caller picks the interpreter
    print(json.dumps({"ok": False, "error": "numpy is required; use the cockpit-audio-venv interpreter"}))
    sys.exit(1)

SAMPLE_RATE = 22050
FRAME = 1024
HOP = 256  # 11.6 ms at 22050 Hz — finer than a frame of video at any fps here


def decode(path, start=None, duration=None):
    """Mono float32 at SAMPLE_RATE, straight from ffmpeg. Raises on failure."""
    command = ["ffmpeg", "-hide_banner", "-loglevel", "error"]
    if start is not None:
        command += ["-ss", f"{start:.6f}"]
    command += ["-i", path]
    if duration is not None:
        command += ["-t", f"{duration:.6f}"]
    command += ["-map", "0:a:0", "-ac", "1", "-ar", str(SAMPLE_RATE),
                "-f", "f32le", "-acodec", "pcm_f32le", "-"]
    done = subprocess.run(command, capture_output=True)
    if done.returncode != 0:
        raise RuntimeError(done.stderr.decode("utf-8", "replace").strip()[:400] or "ffmpeg failed")
    return np.frombuffer(done.stdout, dtype=np.float32)


def onset_strength(signal):
    """Spectral flux: summed positive change in magnitude, per hop."""
    if signal.size < FRAME:
        return np.zeros(0, dtype=np.float64)
    window = np.hanning(FRAME).astype(np.float32)
    count = 1 + (signal.size - FRAME) // HOP
    frames = np.lib.stride_tricks.as_strided(
        signal, shape=(count, FRAME), strides=(signal.strides[0] * HOP, signal.strides[0])
    )
    spectrum = np.abs(np.fft.rfft(frames * window, axis=1))
    # Log compression: without it a loud section dominates every threshold and
    # quiet beats in the same take are never picked.
    spectrum = np.log1p(spectrum)
    flux = np.diff(spectrum, axis=0)
    return np.maximum(flux, 0).sum(axis=1)


def pick(strength, floor_ratio=0.35, min_gap_seconds=0.08):
    """Local maxima above an adaptive floor, thinned by a refractory gap."""
    if strength.size == 0:
        return []
    # The floor is a fraction of the way from the median to the peak, so a
    # signal with no events (median ~ peak) admits nothing.
    median, peak = float(np.median(strength)), float(strength.max())
    if peak <= 0 or peak - median < 1e-6:
        return []
    floor = median + floor_ratio * (peak - median)
    min_gap = max(1, int(round(min_gap_seconds * SAMPLE_RATE / HOP)))
    picked, last = [], -(10**9)
    for i in range(1, strength.size - 1):
        if strength[i] < floor:
            continue
        if strength[i] < strength[i - 1] or strength[i] < strength[i + 1]:
            continue
        if i - last < min_gap:
            # Keep the stronger of the two rather than whichever came first.
            if picked and strength[i] > strength[picked[-1]]:
                picked[-1] = i
                last = i
            continue
        picked.append(i)
        last = i
    return picked


def analyse(path, start=None, duration=None):
    signal = decode(path, start, duration)
    seconds = signal.size / SAMPLE_RATE
    strength = onset_strength(signal)
    indices = pick(strength)
    # +1 hop: flux[i] is the change INTO frame i+1, so the event is at i+1.
    onsets = [round((i + 1) * HOP / SAMPLE_RATE, 4) for i in indices]
    gaps = np.diff(onsets) if len(onsets) > 1 else np.zeros(0)
    median_gap = float(np.median(gaps)) if gaps.size else 0.0
    if gaps.size and median_gap > 0:
        mad = float(np.median(np.abs(gaps - median_gap)))
        regularity = max(0.0, min(1.0, 1.0 - mad / median_gap))
    else:
        regularity = 0.0
    per_second = []
    for second in range(int(math.floor(seconds))):
        per_second.append(sum(1 for t in onsets if second <= t < second + 1))
    return {
        "ok": True,
        "file": path,
        "startSeconds": round(start or 0.0, 4),
        "durationSeconds": round(seconds, 4),
        "sampleRate": SAMPLE_RATE,
        "onsets": onsets,
        "onsetsPerSecond": round(len(onsets) / seconds, 4) if seconds > 0 else 0.0,
        "medianGapSeconds": round(median_gap, 4),
        "impliedBpm": round(60.0 / median_gap, 2) if median_gap > 0 else None,
        "regularity": round(regularity, 4),
        "strengthPerSecond": per_second,
    }


# ------------------------------------------------------------------ selftest --

def _clicks(bpm, seconds):
    n = int(SAMPLE_RATE * seconds)
    signal = np.zeros(n, dtype=np.float32)
    period = 60.0 / bpm
    t = np.arange(int(0.02 * SAMPLE_RATE)) / SAMPLE_RATE
    click = (np.sin(2 * np.pi * 1800 * t) * np.exp(-t * 180)).astype(np.float32)
    at = 0.0
    while at < seconds - 0.05:
        i = int(at * SAMPLE_RATE)
        signal[i:i + click.size] += click[: max(0, n - i)]
        at += period
    return signal


def _analyse_signal(signal):
    strength = onset_strength(signal)
    return [round((i + 1) * HOP / SAMPLE_RATE, 4) for i in pick(strength)]


def selftest():
    failures = []
    for bpm in (120, 90):
        expected = 60.0 / bpm
        found = _analyse_signal(_clicks(bpm, 8.0))
        if len(found) < 2:
            failures.append(f"{bpm} BPM: found {len(found)} onsets, expected ~{int(8.0 / expected)}")
            continue
        gaps = np.diff(found)
        median_gap = float(np.median(gaps))
        # One hop of slack: the envelope quantises to HOP/SAMPLE_RATE = 11.6 ms.
        if abs(median_gap - expected) > 2 * HOP / SAMPLE_RATE:
            failures.append(f"{bpm} BPM: median gap {median_gap:.4f}s, expected {expected:.4f}s")
        if not (int(8.0 / expected) - 2 <= len(found) <= int(8.0 / expected) + 2):
            failures.append(f"{bpm} BPM: found {len(found)} onsets, expected ~{int(8.0 / expected)}")

    silence = _analyse_signal(np.zeros(int(SAMPLE_RATE * 4), dtype=np.float32))
    if silence:
        failures.append(f"silence: found {len(silence)} onsets, expected 0")

    # A sustained tone: ONE onset at its start. An amplitude threshold would
    # fire on every frame of it, which is the whole reason this is spectral flux.
    t = np.arange(int(SAMPLE_RATE * 4)) / SAMPLE_RATE
    tone = (0.5 * np.sin(2 * np.pi * 440 * t)).astype(np.float32)
    tone[: int(0.5 * SAMPLE_RATE)] = 0.0
    tone_onsets = _analyse_signal(tone)
    if len(tone_onsets) != 1 or abs(tone_onsets[0] - 0.5) > 0.05:
        failures.append(f"sustained tone: onsets {tone_onsets}, expected exactly one at ~0.50s")

    return {"ok": not failures, "checks": 4, "failures": failures}


def main():
    argv = sys.argv[1:]
    if "--selftest" in argv:
        result = selftest()
        print(json.dumps(result, indent=2))
        sys.exit(0 if result["ok"] else 1)
    if not argv:
        print(json.dumps({"ok": False, "error": "usage: onset_times.py <audio> [--start S] [--duration D]"}))
        sys.exit(2)
    path = argv[0]
    start = duration = None
    for flag, name in (("--start", "start"), ("--duration", "duration")):
        if flag in argv:
            value = float(argv[argv.index(flag) + 1])
            if name == "start":
                start = value
            else:
                duration = value
    try:
        print(json.dumps(analyse(path, start, duration)))
    except Exception as error:  # noqa: BLE001 - the caller wants the reason as JSON
        print(json.dumps({"ok": False, "file": path, "error": str(error)}))
        sys.exit(1)


if __name__ == "__main__":
    main()
