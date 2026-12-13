#!/usr/bin/env python3
"""DOES A SPEAKING CLIP'S LINE STAY ON ITS MOUTH AFTER THE CUT? — with a self-test.

    export_sync.py <export.mp4> --clip <clip.mp4> --start S --ffmpeg <bin>
                   [--in-seconds I] [--seconds D] [--line <line.wav>] [--line-start L]
                   [--crop x,y,w,h]
      -> {"ok": true, "fps", "videoOffsetFrames", "videoMatch", "videoMargin",
          "audioOffsetMs", "audioCorrelation", "netAvOffsetFrames", "verdict", ...}

    export_sync.py --selftest
      -> checks the two searches and the verdict on signals it builds itself
         (no file, no ffmpeg)

## Why this exists (2026-11-23, lip-sync U3)

A speaking clip leaves the a2v lane with its line frozen under its picture, so
the mouth and the voice agree by construction there. Nothing checked that they
still agree in the EXPORT. The legacy final cut fits each clip to its slot
(setpts, and atempo when the audio is stretched by more than 0.15 s), tiles
frames under a song and crossfades; Editor V2 renders through its own audio
graph. Any of those can move the picture and the line by different amounts,
and a lip sync that was right in the Lab can arrive a frame or two off in the
master with nothing reporting it. audio_match.py compares a clip with a song
slice; it does not look at the export.

## What it measures

The clip's picture frame `in + j` should be the export's frame `start + j`,
and its line's second `in + t` should sound at the export's second
`start + t`. So, separately for the two streams:

- `videoOffsetFrames`: the export frames are compared with the clip's, each
  downscaled to 64x36 grey and normalised (zero mean, unit variance), at every
  offset within +-12 frames of where the clip was placed. The offset with the
  highest mean correlation is the picture's displacement (positive: later in
  the export than placed). `--crop` names the clip's rectangle inside the
  export frame when the cut letterboxes or pillarboxes it.
- `audioOffsetMs`: the line's loudness envelope (RMS
  windows, at 500 per second) against the export's over the same seconds,
  searched within +-0.5 s by audio_match.py's exact normalised
  cross-correlation (positive: the line sounds later than placed). The line is
  `--line` (the composed line track), or the clip's own audio, which on the
  a2v lane IS the frozen line.
- `netAvOffsetFrames`: the voice's displacement minus the picture's, in
  frames. Moved together they stay in sync; that is the number a viewer sees.
  `verdict` is `in-sync` within one frame (41.7 ms at 24 fps), else
  `out-of-sync`.

TIES BREAK TOWARD ZERO in both searches, the rule audio_match.py learned:
speech and a looping picture are near-periodic, a whole-period offset scores
within rounding of the true one, and the first maximum is then a confident,
wrong answer. Among offsets that agree with the best to within TIE, the
smallest displacement is reported.

## What it does not say

Whether the line looks spoken: that is a human's question.
This says only that the export kept the picture and the line where the clip
had them. `readable` is false when either search found nothing like a match
(mean picture correlation under 0.5 or envelope correlation under 0.3): those
floors are a guard against reading noise, not measured thresholds, and a
`readable: false` result is never a verdict.
"""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

try:
    import numpy as np
except ImportError:  # pragma: no cover
    print(json.dumps({"ok": False, "error": "numpy is required; use the cockpit-audio-venv interpreter"}))
    sys.exit(1)

import audio_match  # noqa: E402  the lag search and its tie-break

ENV_RATE = 500  # loudness envelope samples per second: 2 ms
AUDIO_SAMPLE_RATE = 16000.0  # the decode rate of `loudness`
VIDEO_SEARCH_FRAMES = 12
AUDIO_SEARCH_SECONDS = 0.5
FRAME_SIZE = (64, 36)
TIE = 1e-3  # audio_match.py's own tolerance for a tie, applied to the picture search too
IN_SYNC_FRAMES = 1.0
MIN_VIDEO_MATCH = 0.5
MIN_AUDIO_CORRELATION = 0.3


# The three audio helpers below lived in lip_sync.py until 2026-12-06, when that face-landmark instrument was removed
# with InsightFace; they are unchanged, byte for byte in behaviour.
def probe_fps(ffmpeg: str, clip: str) -> float:
    out = subprocess.run([ffmpeg, "-hide_banner", "-i", clip], capture_output=True, text=True).stderr
    import re

    m = re.search(r"(\d+(?:\.\d+)?) fps", out)
    if not m:
        raise SystemExit(json.dumps({"ok": False, "reason": "no frame rate in the clip"}))
    return float(m.group(1))


def rms_windows(y, sample_rate: float, fps: float, frames: int) -> list[float]:
    """RMS of `y` inside each 1/fps window."""
    hop = sample_rate / fps
    out = []
    for t in range(frames):
        a, b = int(round(t * hop)), int(round((t + 1) * hop))
        seg = y[a:b]
        out.append(float(np.sqrt(np.mean(seg * seg))) if len(seg) else 0.0)
    return out


def loudness(ffmpeg: str, source: str, fps: float, frames: int) -> list[float]:
    """RMS of the voice inside each frame's 1/fps window, mono 16 kHz."""
    raw = subprocess.run(
        [ffmpeg, "-v", "error", "-i", source, "-vn", "-ac", "1", "-ar", "16000", "-f", "f32le", "-"],
        capture_output=True,
        check=True,
    ).stdout
    y = np.frombuffer(raw, dtype=np.float32)
    return rms_windows(y, 16000.0, fps, frames)


def normalise(frames: np.ndarray) -> np.ndarray:
    """Each frame to zero mean and unit variance, flattened: (N, pixels)."""
    flat = frames.reshape(frames.shape[0], -1).astype(np.float64)
    flat = flat - flat.mean(axis=1, keepdims=True)
    std = flat.std(axis=1, keepdims=True)
    return flat / np.maximum(std, 1e-6)


def video_offset(clip: np.ndarray, export: np.ndarray, placed: int, search: int = VIDEO_SEARCH_FRAMES) -> dict:
    """Where the clip's frames sit in the export, relative to frame `placed`; both normalised (N, pixels)."""
    k = clip.shape[0]
    scored: list[tuple[int, float]] = []
    for d in range(-search, search + 1):
        rows = [j for j in range(k) if 0 <= placed + j + d < export.shape[0]]
        if len(rows) < max(12, k // 2):
            continue
        a = clip[rows]
        b = export[[placed + j + d for j in rows]]
        scored.append((d, float(np.mean(np.mean(a * b, axis=1)))))
    if not scored:
        return {"offsetFrames": None, "match": None, "margin": None, "scores": {}}
    peak = max(value for _, value in scored)
    # Among offsets that agree with the peak to within TIE, the smallest displacement is the honest answer.
    best = min((d for d, value in scored if value >= peak - TIE), key=abs)
    rest = [value for d, value in scored if abs(d - best) > 1]
    return {
        "offsetFrames": best,
        "match": round(peak, 4),
        "margin": round(peak - max(rest), 4) if rest else None,
        "scores": {str(d): round(value, 4) for d, value in scored},
    }


def audio_offset(export_env, line_env, rate: int = ENV_RATE, search: float = AUDIO_SEARCH_SECONDS) -> dict:
    """The line's displacement in the export, by audio_match.py's search over the two envelopes."""
    correlation, lag, _ = audio_match.compare(np.asarray(export_env, dtype=np.float64), np.asarray(line_env, dtype=np.float64), search, rate)
    return {"offsetMs": round(lag * 1000.0, 1), "correlation": round(float(correlation), 4)}


def net_offset_frames(video_frames: float, audio_ms: float, fps: float) -> float:
    """The voice's displacement minus the picture's, in frames: what a viewer sees."""
    audio_frames = audio_ms * fps / 1000.0
    return audio_frames - video_frames


def verdict(net_frames: float | None) -> str | None:
    if net_frames is None:
        return None
    return "in-sync" if abs(net_frames) <= IN_SYNC_FRAMES + 1e-9 else "out-of-sync"


# ---------------------------------------------------------------- file I/O


def grey_frames(ffmpeg: str, source: str, crop: tuple[int, int, int, int] | None = None) -> np.ndarray:
    """Every decoded frame, as-is (no frame-rate conversion), downscaled to grey 64x36."""
    filters = []
    if crop:
        x, y, w, h = crop
        filters.append(f"crop={w}:{h}:{x}:{y}")
    filters += [f"scale={FRAME_SIZE[0]}:{FRAME_SIZE[1]}:flags=area", "format=gray"]
    raw = subprocess.run(
        [ffmpeg, "-v", "error", "-i", source, "-map", "0:v:0", "-fps_mode", "passthrough", "-vf", ",".join(filters), "-f", "rawvideo", "-"],
        capture_output=True,
        check=True,
    ).stdout
    frames = np.frombuffer(raw, dtype=np.uint8)
    return frames.reshape(-1, FRAME_SIZE[1], FRAME_SIZE[0])


def audio_seconds(ffmpeg: str, source: str) -> float:
    raw = subprocess.run(
        [ffmpeg, "-v", "error", "-i", source, "-map", "0:a:0", "-ac", "1", "-ar", str(int(AUDIO_SAMPLE_RATE)), "-f", "f32le", "-"],
        capture_output=True,
        check=True,
    ).stdout
    return len(raw) / 4 / AUDIO_SAMPLE_RATE


def analyse(argv: list[str]) -> dict:
    import argparse

    ap = argparse.ArgumentParser()
    ap.add_argument("export")
    ap.add_argument("--clip", required=True)
    ap.add_argument("--start", type=float, required=True, help="seconds on the export where the clip's picture starts")
    ap.add_argument("--in-seconds", type=float, default=0.0, help="seconds into the clip where the cut takes it from")
    ap.add_argument("--seconds", type=float, default=None, help="how much of the clip the cut plays")
    ap.add_argument("--line", help="the line track; default: the clip's own audio, which on the a2v lane is the frozen line")
    ap.add_argument("--line-start", type=float, default=0.0, help="seconds into --line where the clip's time 0 sits")
    ap.add_argument("--crop", help="x,y,w,h of the clip's picture inside the export frame")
    ap.add_argument("--ffmpeg", required=True)
    a = ap.parse_args(argv)
    fps = probe_fps(a.ffmpeg, a.clip)
    export_fps = probe_fps(a.ffmpeg, a.export)
    if abs(export_fps - fps) > 1e-3:
        return {"ok": False, "reason": f"the export runs at {export_fps} fps and the clip at {fps}; frames cannot be paired"}
    crop = tuple(int(v) for v in a.crop.split(",")) if a.crop else None
    clip_frames = grey_frames(a.ffmpeg, a.clip)
    export_frames = grey_frames(a.ffmpeg, a.export, crop)
    in_frame = int(round(a.in_seconds * fps))
    placed = int(round(a.start * fps))
    available = min(clip_frames.shape[0] - in_frame, export_frames.shape[0] - placed)
    used = available if a.seconds is None else min(available, int(round(a.seconds * fps)))
    if used < 12:
        return {"ok": False, "reason": f"only {used} frames of the clip fall inside the export"}
    video = video_offset(normalise(clip_frames[in_frame:in_frame + used]), normalise(export_frames), placed)

    seconds = used / fps
    line_source = a.line or a.clip
    line_at = (a.line_start if a.line else 0.0) + a.in_seconds
    line_env = loudness(a.ffmpeg, line_source, ENV_RATE, int(round((line_at + seconds) * ENV_RATE)))
    export_env = loudness(a.ffmpeg, a.export, ENV_RATE, int(round((a.start + seconds) * ENV_RATE)))
    lo, hi = int(round(line_at * ENV_RATE)), int(round(a.start * ENV_RATE))
    n = int(round(seconds * ENV_RATE))
    audio = audio_offset(export_env[hi:hi + n], line_env[lo:lo + n])

    net = None if video["offsetFrames"] is None else net_offset_frames(video["offsetFrames"], audio["offsetMs"], fps)
    readable = (
        video["match"] is not None and video["match"] >= MIN_VIDEO_MATCH
        and audio["correlation"] >= MIN_AUDIO_CORRELATION
    )
    return {
        "ok": True,
        "fps": fps,
        "placedFrame": placed,
        "inFrame": in_frame,
        "framesCompared": used,
        "lineSource": "file" if a.line else "clip",
        "videoOffsetFrames": video["offsetFrames"],
        "videoMatch": video["match"],
        "videoMargin": video["margin"],
        "videoScores": video["scores"],
        "audioOffsetMs": audio["offsetMs"],
        "audioCorrelation": audio["correlation"],
        "netAvOffsetFrames": None if net is None else round(net, 2),
        "readable": readable,
        "verdict": verdict(net) if readable else None,
    }


# ---------------------------------------------------------------- self-test


def selftest() -> dict:
    rng = np.random.default_rng(424242)
    failures: list[str] = []
    pixels = FRAME_SIZE[0] * FRAME_SIZE[1]

    # A picture whose neighbouring frames are 0.9 alike, as a slow talking shot's are.
    walk = [rng.normal(0, 1, pixels)]
    for _ in range(87):
        walk.append(0.9 * walk[-1] + 0.436 * rng.normal(0, 1, pixels))
    walk = np.stack(walk)
    clip = normalise(walk[20:68])
    found = {}
    for shift in (-2, -1, 0, 1, 2):
        moved = np.stack([walk[k - shift] if 0 <= k - shift < walk.shape[0] else rng.normal(0, 1, pixels) for k in range(walk.shape[0])])
        found[shift] = video_offset(clip, normalise(moved + rng.normal(0, 0.05, moved.shape)), 20)["offsetFrames"]
    if found != {-2: -2, -1: -1, 0: 0, 1: 1, 2: 2}:
        failures.append(f"a picture shifted -2..+2 frames is found at that shift: false ({found})")

    # A LOOPING picture (an eight-frame cycle) at its true place, with encoding noise:
    # every whole cycle away scores within rounding of the true offset.
    loop = np.random.default_rng(8).normal(0, 1, (8, pixels))
    looped = np.stack([loop[k % 8] for k in range(88)])
    noisy_loop = looped + np.random.default_rng(LOOP_NOISE_SEED).normal(0, 0.05, looped.shape)
    looping = video_offset(normalise(looped[20:68]), normalise(noisy_loop), 20)
    if looping["offsetFrames"] != 0:
        failures.append(f"a looping picture is read at its true place, not a whole cycle away: false ({looping['offsetFrames']})")

    # A spoken line's envelope: bursts of noise (syllables) with gaps, three seconds.
    sr = int(AUDIO_SAMPLE_RATE)
    gate = np.zeros(3 * sr)
    t = int(0.3 * sr)
    while t < gate.size - int(0.4 * sr):
        length = int(rng.uniform(0.08, 0.25) * sr)
        gate[t:t + length] = rng.uniform(0.4, 1.0)
        t += length + int(rng.uniform(0.03, 0.15) * sr)
    line = gate * rng.normal(0, 1, gate.size)
    lead = int(0.7 * sr)
    bed = 0.1 * np.sin(2 * np.pi * 220 * np.arange(lead + line.size + sr) / sr)

    def export_with(delay_s: float) -> np.ndarray:
        out = bed.copy()
        at = lead + int(round(delay_s * sr))
        out[at:at + line.size] += line
        return out

    def envelope(y: np.ndarray, seconds: float, start: float = 0.0) -> list[float]:
        whole = rms_windows(y, AUDIO_SAMPLE_RATE, ENV_RATE, int(round((start + seconds) * ENV_RATE)))
        return whole[int(round(start * ENV_RATE)):]

    line_env = envelope(line, 3.0)
    delays = {"+2 frames": 2 / 24, "-1 frame": -1 / 24, "none": 0.0}
    heard = {}
    for name, delay in delays.items():
        heard[name] = audio_offset(envelope(export_with(delay), 3.0, 0.7), line_env)["offsetMs"]
        if abs(heard[name] - delay * 1000) > 4.0:
            failures.append(f"a line delayed {name} is found at that delay: false ({heard[name]} ms)")

    # A LOOPING line (one burst every quarter second), with noise: a whole period away scores within rounding.
    burst = np.random.default_rng(25).normal(0, 1, int(0.1 * sr))
    period = int(0.25 * sr)
    train = np.zeros(6 * sr)
    for start in range(0, train.size - burst.size, period):
        train[start:start + burst.size] = burst
    noisy_train = train + np.random.default_rng(TRAIN_NOISE_SEED).normal(0, 0.02, train.size)
    periodic = audio_offset(envelope(noisy_train, 3.0, 1.0), envelope(train, 3.0, 1.0))["offsetMs"]
    if abs(periodic) > 4.0:
        failures.append(f"a looping line is read at its true place, not a whole period away: false ({periodic} ms)")

    # The verdict reads the voice against the picture.
    cases = {
        "the voice two frames late, the picture in place": verdict(net_offset_frames(0, 2000 / 24, 24)),
        "both in place": verdict(net_offset_frames(0, 0.0, 24)),
        "both one frame late": verdict(net_offset_frames(1, 1000 / 24, 24)),
    }
    if cases != {"the voice two frames late, the picture in place": "out-of-sync", "both in place": "in-sync", "both one frame late": "in-sync"}:
        failures.append(f"a voice two frames off its picture is out of sync, and a cut that moves both together is not: false ({cases})")

    return {
        "ok": not failures,
        "checks": 5,
        "failures": failures,
        "pictureShifts": found,
        "looping": looping["offsetFrames"],
        "lineDelaysMs": heard,
        "loopingLineMs": periodic,
    }


# The noise draws for the two looping fixtures. They are fixed so that, WITHOUT the tie-break toward zero, a whole
# period away is the exact maximum: searched 2026-11-23 on the Spark, the loop's exact maximum sat at +8 frames and the
# line's at -500 ms (two periods), and both read 0 with the tie-break. So a search that takes the first maximum is
# wrong here, which is the failure the tie-break exists for (tests/export-sync-instrument.test.mjs breaks it so).
LOOP_NOISE_SEED = 1
TRAIN_NOISE_SEED = 2


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "--selftest":
        result = selftest()
        print(json.dumps(result, indent=1))
        sys.exit(0 if result["ok"] else 1)
    if len(sys.argv) > 2:
        try:
            print(json.dumps(analyse(sys.argv[1:])))
        except subprocess.CalledProcessError as error:
            print(json.dumps({"ok": False, "reason": f"ffmpeg failed: {(error.stderr or b'').decode('utf-8', 'replace')[:300]}"}))
            sys.exit(1)
        sys.exit(0)
    print(__doc__)
    sys.exit(2)
