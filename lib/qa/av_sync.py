#!/usr/bin/env python3
"""DOES THE PICTURE MOVE WITH A SOUND, BEYOND CHANCE? — with a self-test.

    av_sync.py clip <clip.mp4> --ffmpeg <bin> [--spectrogram <out.png>]
      -> the clip's own facts: its generated audio track (level, spectral
         shape, onsets, an onset envelope on the video's frame clock) and its
         picture's motion envelope (motion_rate.py's measure, frame by frame)

    av_sync.py song <song> --fps F --ffmpeg <bin> [--spectrogram <out.png>]
      -> the song's onset envelope on the film's frame clock, its onsets,
         and its spectrogram

    av_sync.py sync <input.json>
      -> for every shot of a film: the picture's motion against the song's
         onsets (a), against its own track's onsets (b), and a held-out
         control (c), each placed inside a null band built by shuffling

    av_sync.py --selftest
      -> checks the instrument on signals it builds itself (no file, no ffmpeg)

## Why this exists

Every LTX 2.5 clip carries a soundtrack the model made together with the
picture (AAC, 48 kHz stereo). The export throws it away and plays the song.
Visualize's Film mode lays those tracks back on their cuts, and the first
question anyone asks of them is whether the picture moves WITH them. This
answers that with a number that says what chance looks like, and nothing more.
It never says the model "listens": it says a motion envelope and an onset
envelope co-occur beyond chance, or they do not.

## The statistic

For a shot of N frames: the motion envelope m[t] (the median displacement of
the pixels that moved between frame t-1 and frame t, `motion_rate.py`'s
validated measure, in px/frame) and an onset envelope o[t] (the largest
spectral-flux value of `onset_times.py`'s detector inside frame t's 1/fps).
The statistic is the largest Pearson correlation between m[t] and o[t+k] over
lags k in [-2, +2] frames: a sound and the motion it goes with may land up to
two frames apart either way. `peakOverlap` says how many onsets have a motion
peak within the same two frames.

## The null, and why it is built the way it is

A correlation between two envelopes is not evidence by itself. §8br's
audio-free control scored r = 0.78 against the song's onsets because the
scene's motion rose while the music got denser: two ARCS met, and no event
lined up with any other. So every needle is a PERCENTILE of its own null:

  (a) the song: the SAME motion against the song's onsets at every other
      offset in the song (windows on a quarter-second grid that do not overlap
      this shot's slice, with a second of margin);
  (b) its own track: the SAME motion against every other shot's generated
      track;
  and, for both, a NEAR null: the same motion against its OWN sound moved a
  quarter to three quarters of a second either way (reflected at its ends),
  so every event leaves the two-frame window while the slow shape of the sound
  -- how it swells and thins over seconds -- barely moves.

A needle is beyond chance only when it clears BOTH its "other sounds" null
(this sound, not any sound) and its near null (these events, not this slow
shape). Its percentile is the lower of the two, and the band drawn is that
binding null's, so a needle above its band is always beyond chance.

  (c) a control: the SAME motion against one other shot's track held OUT of
      (b)'s null, treated exactly as if it were the shot's own. Across a film
      it should land beyond chance about one time in twenty; if it lands there
      much more often, the null is broken and no needle on that film means
      anything.

The null keeps THIS shot's motion and changes the sound, so a motion arc that
meets a rising sound meets it in the null too. Building it the other way round
-- other shots' motion against this sound -- throws the arc away and lets it
pass as synchronisation; `--selftest` builds that wrong null on purpose and
requires the arc fixture to pass falsely under it, so the fixture has teeth.

MEASURED, BECAUSE THE FIRST THREE VERSIONS OF THIS NULL WERE WRONG AND
LOOKED RIGHT (2026-09-27). Two instruments: the self-test's arc fixture (a
144-frame rising motion against a track whose onsets grow denser, 39 other
tracks rising, falling, humped and flat; 200 seeds), and the real controls of
film 5e658fe5 (each shot's motion against 8 other shots' tracks, 352 pairs,
where every "beyond chance" is false by construction):

    near null                           arc fixture   real controls, both nulls
    none (other sounds only, as planned)  21.5 %        4.5-8.2 % (four samplings)
    circular shifts of its own sound      21.5 %          --
    plain shifts of 0.5-1.5 s              5.0 %         3.4 %
    each second rolled within itself       3.0 %         6.0 %
    shifts of 0.25-0.75 s (THIS)           1.0 %         3.4 %
    the wrong null: other shots' motion   97.0 %          --

On the real tracks the near null ALONE is anti-conservative (a control clears
it 15-20% of the time under every variant: moved copies of a real ambience
correlate with a motion less widely than the real pairing does), which is why
a needle must clear both. And the teeth the other way, 60-100 seeds each:
flashes on a track's own clicks are beyond chance every time; flashes at the
midpoint of every gap between its clicks, never.

## What it cannot see (stated where the numbers are shown)

- A STEADY BEAT: against the song's other offsets, a picture pulsing on every
  beat matches every other beat-aligned window as well as its own, so a beat
  grid is not beyond chance; only THIS slice's own events are (the cut is on
  the beat by construction, which is measured separately). The self-test pins
  this limit rather than hiding it.
- A SMALL EVENT: the motion measure is the median of the moving pixels; a
  single drip in a still frame barely moves it.
- AMBIENCE: `onset_times.py` was validated on click tracks, not on rain, wind
  or hum. Listen before reading a needle.
- THE ENCODER: the spectrogram's top (above ~16-17 kHz) is where an AAC
  encoder at ~128 kb/s cuts off, so no "hearing range" is measured here.
- ONE FILM, ONE SONG: every result is scoped to the film it was run on.

## Time conventions

Onset times here are CORRECTED to the moment a sound starts: onset_times.py
reports the start of the analysis window that first rises, 31 ms before a
click (see ONSET_CENTRE_SECONDS); the self-test checks clicks land within one
hop and on average within a third of one.
Film frame t covers [t/fps, (t+1)/fps); the motion between frames t-1 and t
belongs to frame t, the moment it becomes visible.
"""

import json
import math
import os
import subprocess
import sys

try:
    import numpy as np
except ImportError:  # pragma: no cover - the caller picks the interpreter
    print(json.dumps({"ok": False, "error": "numpy is required; use the cockpit-audio-venv interpreter"}))
    sys.exit(1)

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import onset_times as ot  # noqa: E402  (same directory; one detector, not two)

INSTRUMENT = {"id": "av-sync", "version": "1"}
LAG_FRAMES = 2
BEYOND_PERCENTILE = 95.0
NULL_MIN_DRAWS = 20
NEAR_MIN_DRAWS = 10
SHIFT_MIN_SECONDS = 0.25
SHIFT_MAX_SECONDS = 0.75
SONG_WINDOW_STEP_SECONDS = 0.25
SONG_WINDOW_MARGIN_SECONDS = 1.0
SILENT_DBFS = -80.0
TAIL_SILENT_DBFS = -90.0
SR_TRACK = 48000
SPECTROGRAM_PX_PER_SECOND = 50
SPECTROGRAM_ROWS = 128
SPECTROGRAM_FMIN = 30.0
SPECTROGRAM_FMAX = 20000.0
SPECTROGRAM_DB_FLOOR = -100.0
# onset_times.py reports the start of the analysis window whose flux first
# rises, which for a click is 31 ms before the click: half the 1024-sample
# window (23.2 ms) plus where a Hann window's rising edge meets the transient
# (a further ~7.9 ms, measured across 30 seeds of the self-test's click
# fixture, spread +/- half a hop). Added once, here, so a pick names the moment
# the sound starts; the self-test holds the mean within a third of a hop.
ONSET_CENTRE_SECONDS = 0.031


# ------------------------------------------------------------------ decode --

def decode(ffmpeg, path, sample_rate, channels=1, start=None, duration=None):
    """float32 samples straight from ffmpeg, (n,) or (n, channels). None when there is no audio stream."""
    command = [ffmpeg, "-hide_banner", "-loglevel", "error"]
    if start is not None:
        command += ["-ss", f"{start:.6f}"]
    command += ["-i", path]
    if duration is not None:
        command += ["-t", f"{duration:.6f}"]
    command += ["-map", "0:a:0?", "-vn", "-ac", str(channels), "-ar", str(sample_rate),
                "-f", "f32le", "-acodec", "pcm_f32le", "-"]
    done = subprocess.run(command, capture_output=True)
    if done.returncode != 0:
        message = done.stderr.decode("utf-8", "replace").strip()
        # "0:a:0?" maps nothing when there is no audio stream, and ffmpeg then
        # refuses to write an output with no streams: that is "no track", not a failure.
        if "does not contain any stream" in message or "matches no streams" in message:
            return None
        raise RuntimeError(message[:400] or "ffmpeg failed")
    samples = np.frombuffer(done.stdout, dtype=np.float32)
    if samples.size == 0:
        return None
    return samples.reshape(-1, channels) if channels > 1 else samples


# --------------------------------------------------------------- envelopes --

def onset_envelope(signal, fps, frames):
    """The largest centred spectral-flux value inside each film frame, and the centred onset picks (seconds)."""
    if signal is None or signal.size < ot.FRAME:
        return np.zeros(frames, dtype=np.float64), []
    strength = ot.onset_strength(signal.astype(np.float32))
    times = (np.arange(strength.size) + 1) * ot.HOP / ot.SAMPLE_RATE + ONSET_CENTRE_SECONDS
    envelope = np.zeros(frames, dtype=np.float64)
    bins = np.floor(times * fps).astype(np.int64)
    inside = (bins >= 0) & (bins < frames)
    np.maximum.at(envelope, bins[inside], strength[inside])
    picks = [round(float(times[i]), 4) for i in ot.pick(strength)]
    return envelope, picks


def motion_envelope(path, max_frames=None):
    """motion_rate.py's measure, frame by frame: element t is frames t-1 -> t; element 0 is None."""
    import cv2  # the audio venv has it on both hosts; imported late so --selftest needs none
    import motion_rate as mr

    cv2.setNumThreads(max(1, int(os.environ.get("AV_SYNC_THREADS", "4"))))
    cap = cv2.VideoCapture(path)
    if not cap.isOpened():
        raise RuntimeError("could not open the clip's video")
    fps = cap.get(cv2.CAP_PROP_FPS) or 0.0
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
    values, prev, scale, count = [None], None, None, 0
    while True:
        ok, frame = cap.read()
        if not ok:
            break
        count += 1
        if max_frames and count > max_frames:
            break
        if scale is None:
            scale = mr.WORK_W / frame.shape[1]
        small = cv2.cvtColor(cv2.resize(frame, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2GRAY)
        if prev is not None:
            magnitude = mr._flow_magnitudes(prev, small)
            moved = magnitude[magnitude > mr.MOVED_PX]
            values.append(round(float(np.median(moved) / scale), 4) if moved.size else 0.0)
        prev = small
    cap.release()
    if count < 2:
        raise RuntimeError("fewer than two frames")
    return {"frames": count, "fps": round(fps, 6), "width": width, "height": height, "envelope": values}


# -------------------------------------------------------------- statistic --

def _as_array(values):
    return np.array([np.nan if v is None else float(v) for v in values], dtype=np.float64)


def co_occurrence(motion, onsets, lag=LAG_FRAMES):
    """Largest Pearson r between motion[t] and onsets[t+k], k in [-lag, lag]; (None, None) when undefined."""
    m, o = np.asarray(motion, dtype=np.float64), np.asarray(onsets, dtype=np.float64)
    length = min(m.size, o.size)
    m, o = m[:length], o[:length]
    best, best_lag = None, None
    for k in range(-lag, lag + 1):
        a, b = (m[: length - k], o[k:]) if k >= 0 else (m[-k:], o[: length + k])
        keep = np.isfinite(a) & np.isfinite(b)
        if keep.sum() < 8:
            continue
        a, b = a[keep], b[keep]
        if a.std() < 1e-12 or b.std() < 1e-12:
            continue
        r = float(np.corrcoef(a, b)[0, 1])
        if best is None or r > best:
            best, best_lag = r, k
    return best, best_lag


def motion_peaks(motion, floor_ratio=0.35, min_gap=2):
    """Local maxima of the motion envelope above an adaptive floor (onset_times.pick's rule, in frames)."""
    m = np.asarray(motion, dtype=np.float64)
    finite = m[np.isfinite(m)]
    if finite.size < 3:
        return []
    median, peak = float(np.median(finite)), float(finite.max())
    if peak - median < 1e-9:
        return []
    floor = median + floor_ratio * (peak - median)
    picked, last = [], -(10 ** 9)
    for i in range(1, m.size - 1):
        if not np.isfinite(m[i]) or m[i] < floor:
            continue
        left = m[i - 1] if np.isfinite(m[i - 1]) else -np.inf
        right = m[i + 1] if np.isfinite(m[i + 1]) else -np.inf
        if m[i] < left or m[i] < right:
            continue
        if i - last < min_gap:
            if picked and m[i] > m[picked[-1]]:
                picked[-1], last = i, i
            continue
        picked.append(i)
        last = i
    return picked


def peak_overlap(motion, onset_frames, lag=LAG_FRAMES):
    peaks = motion_peaks(motion)
    shared = [f for f in onset_frames if any(abs(f - p) <= lag for p in peaks)]
    return {
        "onsets": len(onset_frames),
        "motionPeaks": len(peaks),
        "shared": len(shared),
        "fraction": round(len(shared) / len(onset_frames), 4) if onset_frames else None,
        "sharedFrames": shared,
        "motionPeakFrames": peaks,
    }


def percentile_of(value, null):
    values = np.asarray([v for v in null if v is not None], dtype=np.float64)
    if value is None or values.size == 0:
        return None
    below = float((values < value).sum())
    ties = float((values == value).sum())
    return round(100.0 * (below + 0.5 * ties) / values.size, 2)


def band(null):
    values = np.asarray([v for v in null if v is not None], dtype=np.float64)
    if values.size == 0:
        return {"n": 0, "p5": None, "p50": None, "p95": None}
    return {
        "n": int(values.size),
        "p5": round(float(np.percentile(values, 5)), 4),
        "p50": round(float(np.percentile(values, 50)), 4),
        "p95": round(float(np.percentile(values, 95)), 4),
    }


def placed(value, lag, other, near):
    """A needle against its TWO nulls. Beyond chance only when it clears both; its percentile is the lower one.

    `other`: the same motion against other sounds (this sound, not any sound).
    `near`: the same motion against this sound moved a quarter to three quarters
    of a second either way, reflected at its ends (SHIFT_MIN_SECONDS to
    SHIFT_MAX_SECONDS: its events move, its slow shape does not). The band
    drawn is the binding null's, so a needle drawn above its band is always
    beyond chance.
    """
    pct_other, pct_near = percentile_of(value, other), percentile_of(value, near)
    band_other, band_near = band(other), band(near)
    enough = band_other["n"] >= NULL_MIN_DRAWS and band_near["n"] >= NEAR_MIN_DRAWS
    if pct_other is None or pct_near is None:
        binding, pct = None, None
    elif pct_near <= pct_other:
        binding, pct = "near", pct_near
    else:
        binding, pct = "other", pct_other
    return {
        "r": None if value is None else round(value, 4),
        "lag": lag,
        "percentile": pct,
        "binding": binding,
        "null": band_near if binding == "near" else band_other,
        "other": {**band_other, "percentile": pct_other},
        "near": {**band_near, "percentile": pct_near},
        "enoughDraws": enough,
        "beyond": bool(pct is not None and enough and pct >= BEYOND_PERCENTILE),
    }


# ------------------------------------------------------------------- nulls --
# Each keeps THIS shot's motion and changes the sound. See the module note.
#
# THE "NEAR" NULL MOVES EVERY EVENT AND KEEPS THE SLOW SHAPE. It took four
# tries, each measured (2026-09-27), and the numbers are in the module note:
#   - circular shifts wrap a rising sound's dense end onto its start, so the
#     arc is gone from every copy and the arc reads as synchronisation;
#   - plain shifts of 0.5-1.5 s push the densest second off one end: the arc
#     fixture came out beyond chance 5% of the time;
#   - rolling each second within itself kept the arc (3%) but made copies
#     rougher than any real sound, so on this film's own tracks the control
#     cleared the near null alone 20% of the time;
#   - THIS: the sound moved a quarter to three quarters of a second either way,
#     reflected at its ends. Six frames is out of the two-frame window, and
#     three quarters of a second is too little to move an arc: 1% on the arc
#     fixture, 3.4% for the real controls under the two-null rule.

def near_shifts(frames, fps):
    """Shifts (frames) of SHIFT_MIN_SECONDS to SHIFT_MAX_SECONDS, both ways, no more than a third of the take."""
    low = max(LAG_FRAMES + 1, int(round(SHIFT_MIN_SECONDS * fps)))
    high = min(int(round(SHIFT_MAX_SECONDS * fps)), frames // 3)
    ks = list(range(low, high + 1))
    return ks + [-k for k in ks]


def reflected_shift(envelope, k):
    """envelope moved k frames later (k<0: earlier), reflected at its ends so its slow shape stays put."""
    n = envelope.size
    index = np.abs(np.arange(n) - k)
    index = np.where(index >= n, 2 * (n - 1) - index, index)
    return envelope[np.clip(index, 0, n - 1)]


def near_null(motion, sound, fps):
    return [co_occurrence(motion, reflected_shift(sound, k))[0] for k in near_shifts(sound.size, fps)]


def song_null(motion, song_envelope, start_frame, frames, fps, ratio=1.0):
    """(other, near): the same motion against the song at every other offset, and against its own slice moved 0.25-0.75 s."""
    step = max(1, int(round(SONG_WINDOW_STEP_SECONDS * fps)))
    margin = int(round(SONG_WINDOW_MARGIN_SECONDS * fps))
    span = int(math.ceil(frames * ratio))
    length = motion.size if hasattr(motion, "size") else len(motion)
    other = []
    for s in range(0, max(0, song_envelope.size - span) + 1, step):
        if s + span > start_frame - margin and s < start_frame + span + margin:
            continue
        other.append(co_occurrence(motion, song_slice(song_envelope, s, length, ratio))[0])
    near = near_null(motion, song_slice(song_envelope, start_frame, length, ratio), fps)
    return other, near


def track_null(motion, own, others, fps):
    """(other, near): the same motion against every other shot's track (tiled to length), and against its own moved 0.25-0.75 s."""
    frames = own.size
    other = [co_occurrence(motion, np.resize(sound, frames))[0] for sound in others if sound.size > 0]
    return other, near_null(motion, own, fps)


def wrong_track_null(own, other_motions):
    """THE BROKEN NULL, kept only so the self-test can show the arc fixture has teeth: other shots' motion against this track."""
    return [co_occurrence(np.resize(motion, own.size), own)[0] for motion in other_motions]


# -------------------------------------------------------------------- sync --

def song_slice(song_envelope, start_frame, frames, ratio=1.0):
    """The song's envelope under a clip's frames as the film plays them: frame t at song frame start + t*ratio."""
    out = np.zeros(frames, dtype=np.float64)
    for t in range(frames):
        lo = start_frame + int(math.floor(t * ratio))
        hi = max(lo + 1, start_frame + int(math.floor((t + 1) * ratio)))
        lo, hi = max(0, lo), min(song_envelope.size, hi)
        if hi > lo:
            out[t] = float(song_envelope[lo:hi].max())
    return out


def frames_of(times, fps, frames, start=0.0, ratio=1.0):
    return sorted({int(math.floor((t - start) * fps / ratio)) for t in times if 0 <= (t - start) * fps / ratio < frames})


def sync(payload):
    fps = float(payload["fps"])
    song_envelope = np.asarray(payload["song"]["envelope"], dtype=np.float64)
    song_onsets = payload["song"].get("onsets", [])
    shots = payload["shots"]
    tracks = {}
    for shot in shots:
        track = shot.get("track")
        if track and track.get("state") == "present":
            tracks[shot["key"]] = np.asarray(track["envelope"], dtype=np.float64)
    keys_with_track = [shot["key"] for shot in shots if shot["key"] in tracks]
    results = []
    counts = {"measurable": 0, "withTrack": 0, "beyondSong": 0, "beyondTrack": 0, "beyondControl": 0}
    for shot in shots:
        motion = _as_array(shot["motion"])
        frames = motion.size
        entry = {"key": shot["key"], "frames": frames}
        slot = shot.get("song")
        if slot is not None and frames >= 8:
            counts["measurable"] += 1
            ratio = float(slot.get("ratio", 1.0))
            start_frame = int(slot["startFrame"])
            song_env = song_slice(song_envelope, start_frame, frames, ratio)
            r, lag = co_occurrence(motion, song_env)
            other, near = song_null(motion, song_envelope, start_frame, frames, fps, ratio)
            onset_frames = frames_of(song_onsets, fps, frames, start=start_frame / fps, ratio=ratio)
            entry["song"] = {**placed(r, lag, other, near), "nullKinds": {"other": "the song at its other offsets", "near": "this slice moved 0.25-0.75 s either way"},
                             "overlap": peak_overlap(motion, onset_frames), "onsetFrames": onset_frames}
            if entry["song"]["beyond"]:
                counts["beyondSong"] += 1
        else:
            entry["song"] = {"state": "no song position" if slot is None else "too short"}
        key = shot["key"]
        if key in tracks and frames >= 8:
            counts["withTrack"] += 1
            own = np.resize(tracks[key], frames)
            index = keys_with_track.index(key)
            control_key = keys_with_track[(index + len(keys_with_track) // 2) % len(keys_with_track)] if len(keys_with_track) > 1 else None
            others = [tracks[k] for k in keys_with_track if k not in (key, control_key)]
            other, near = track_null(motion, own, others, fps)
            r, lag = co_occurrence(motion, own)
            onset_frames = sorted(set(int(f) for f in shot["track"].get("onsetFrames", []) if 0 <= int(f) < frames))
            entry["track"] = {**placed(r, lag, other, near), "nullKinds": {"other": f"{len(others)} other shots' tracks", "near": "its own track moved 0.25-0.75 s either way"},
                              "overlap": peak_overlap(motion, onset_frames), "onsetFrames": onset_frames}
            if entry["track"]["beyond"]:
                counts["beyondTrack"] += 1
            if control_key is not None:
                # The control is treated exactly as if it were the shot's own track: against the same
                # other-track null, and against near shifts of ITSELF.
                control = np.resize(tracks[control_key], frames)
                cr, clag = co_occurrence(motion, control)
                control_near = near_null(motion, control, fps)
                entry["control"] = {**placed(cr, clag, other, control_near), "againstKey": control_key}
                if entry["control"]["beyond"]:
                    counts["beyondControl"] += 1
            else:
                entry["control"] = {"state": "no other track"}
        else:
            track = shot.get("track") or {}
            entry["track"] = {"state": track.get("state", "not measured") if track else "not measured"}
            entry["control"] = {"state": entry["track"]["state"]}
        results.append(entry)
    counts["expectedByChanceSong"] = round(counts["measurable"] * (100 - BEYOND_PERCENTILE) / 100, 2)
    counts["expectedByChanceTrack"] = round(counts["withTrack"] * (100 - BEYOND_PERCENTILE) / 100, 2)
    return {
        "ok": True,
        "instrument": INSTRUMENT,
        "params": {
            "lagFrames": LAG_FRAMES, "beyondPercentile": BEYOND_PERCENTILE, "nullMinDraws": NULL_MIN_DRAWS, "nearMinDraws": NEAR_MIN_DRAWS,
            "shiftMinSeconds": SHIFT_MIN_SECONDS, "shiftMaxSeconds": SHIFT_MAX_SECONDS,
            "songWindowStepSeconds": SONG_WINDOW_STEP_SECONDS, "songWindowMarginSeconds": SONG_WINDOW_MARGIN_SECONDS,
            "fps": fps,
        },
        "shots": results,
        "counts": counts,
    }


# ----------------------------------------------------------- audio facts --

def levels(stereo, sample_rate):
    mono = stereo.mean(axis=1) if stereo.ndim == 2 else stereo
    rms = float(np.sqrt(np.mean(mono.astype(np.float64) ** 2))) if mono.size else 0.0
    peak = float(np.abs(stereo).max()) if stereo.size else 0.0
    seg = int(0.25 * sample_rate)
    quarters = []
    for k in range(0, max(0, mono.size - seg) + 1, seg):
        value = float(np.sqrt(np.mean(mono[k:k + seg].astype(np.float64) ** 2)))
        quarters.append(round(20 * math.log10(value) if value > 0 else -200.0, 1))
    tail = 0
    for value in reversed(quarters):
        if value > TAIL_SILENT_DBFS:
            break
        tail += 1
    head = 0
    for value in quarters:
        if value > TAIL_SILENT_DBFS:
            break
        head += 1
    correlation = None
    if stereo.ndim == 2 and stereo.shape[1] == 2 and stereo.shape[0] > 10:
        left, right = stereo[:, 0].astype(np.float64), stereo[:, 1].astype(np.float64)
        if left.std() > 0 and right.std() > 0:
            correlation = round(float(np.corrcoef(left, right)[0, 1]), 4)
    db = lambda v: round(20 * math.log10(v), 2) if v > 0 else -200.0  # noqa: E731
    return {
        "rmsDbfs": db(rms),
        "peakDbfs": db(peak),
        "perQuarterSecondDbfs": quarters,
        "silentHeadSeconds": round(head * 0.25, 2),
        "silentTailSeconds": round(tail * 0.25, 2),
        "stereoCorrelation": correlation,
        "silent": db(rms) < SILENT_DBFS,
    }


def spectral_shape(mono, sample_rate):
    if mono.size < 2048:
        return None
    n = mono.size
    power = np.abs(np.fft.rfft(mono.astype(np.float64) * np.hanning(n))) ** 2
    freqs = np.fft.rfftfreq(n, 1.0 / sample_rate)
    usable = freqs >= 20
    total = float(power[usable].sum())
    if total <= 0:
        return None
    cumulative = np.cumsum(power[usable]) / total
    share = lambda lo, hi: round(100.0 * float(power[(freqs >= lo) & (freqs < hi)].sum()) / total, 1)  # noqa: E731
    return {
        "centroidHz": round(float((power[usable] * freqs[usable]).sum() / total)),
        "rolloff85Hz": round(float(freqs[usable][np.searchsorted(cumulative, 0.85)])),
        "bandSharesPercent": {"under200": share(20, 200), "200to2k": share(200, 2000), "2kto8k": share(2000, 8000), "over8k": share(8000, sample_rate / 2 + 1)},
    }


# ------------------------------------------------------------ spectrogram --

def spectrogram_rows(mono, sample_rate, px_per_second=SPECTROGRAM_PX_PER_SECOND, rows=SPECTROGRAM_ROWS):
    """ABSOLUTE dBFS per log-spaced band, 0 dBFS = a full-scale sine; columns every 1/px_per_second."""
    n_fft = 4096
    hop = max(1, int(round(sample_rate / px_per_second)))
    padded = np.concatenate([np.zeros(n_fft // 2, dtype=np.float32), mono.astype(np.float32), np.zeros(n_fft // 2, dtype=np.float32)])
    count = max(1, 1 + (padded.size - n_fft) // hop)
    window = np.hanning(n_fft).astype(np.float32)
    frames = np.lib.stride_tricks.as_strided(padded, shape=(count, n_fft), strides=(padded.strides[0] * hop, padded.strides[0]))
    amplitude = np.abs(np.fft.rfft(frames * window, axis=1)) * 2.0 / float(window.sum())
    freqs = np.fft.rfftfreq(n_fft, 1.0 / sample_rate)
    edges = np.geomspace(SPECTROGRAM_FMIN, SPECTROGRAM_FMAX, rows + 1)
    out = np.full((count, rows), SPECTROGRAM_DB_FLOOR, dtype=np.float64)
    for r in range(rows):
        inside = (freqs >= edges[r]) & (freqs < edges[r + 1])
        column = amplitude[:, inside].max(axis=1) if inside.any() else amplitude[:, int(np.argmin(np.abs(freqs - edges[r])))]
        with np.errstate(divide="ignore"):
            out[:, r] = np.maximum(SPECTROGRAM_DB_FLOOR, 20 * np.log10(np.maximum(column, 1e-12)))
    return out, edges


def write_spectrogram(mono, sample_rate, path):
    from PIL import Image  # the audio venv has Pillow on both hosts

    db, _ = spectrogram_rows(mono, sample_rate)
    pixels = np.clip((db - SPECTROGRAM_DB_FLOOR) / -SPECTROGRAM_DB_FLOOR * 255.0, 0, 255).astype(np.uint8)
    image = Image.fromarray(np.ascontiguousarray(pixels.T[::-1]), mode="L")
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    temporary = f"{path}.{os.getpid()}.tmp.png"
    image.save(temporary, optimize=True)
    os.replace(temporary, path)
    return {
        "width": image.width, "height": image.height, "pxPerSecond": SPECTROGRAM_PX_PER_SECOND,
        "dbFloor": SPECTROGRAM_DB_FLOOR, "dbCeiling": 0.0, "fminHz": SPECTROGRAM_FMIN, "fmaxHz": SPECTROGRAM_FMAX,
        "scale": "8-bit grey = (dBFS + 100) / 100, absolute, not normalised to the loudest moment",
        "frequency": "log-spaced rows, low at the bottom",
    }


# ------------------------------------------------------------------ clip --

def measure_clip(path, ffmpeg, spectrogram=None):
    motion = motion_envelope(path)
    frames, fps = motion["frames"], motion["fps"] or 24.0
    stereo = decode(ffmpeg, path, SR_TRACK, channels=2)
    if stereo is None:
        return {"ok": True, "instrument": INSTRUMENT, "clip": {k: motion[k] for k in ("frames", "fps", "width", "height")},
                "motion": {"envelope": motion["envelope"]}, "track": {"state": "no generated track"}}
    mono48 = stereo.mean(axis=1)
    mono22 = decode(ffmpeg, path, ot.SAMPLE_RATE, channels=1)
    envelope, picks = onset_envelope(mono22, fps, frames)
    facts = levels(stereo, SR_TRACK)
    gaps = np.diff(picks) if len(picks) > 1 else np.zeros(0)
    median_gap = float(np.median(gaps)) if gaps.size else 0.0
    regularity = max(0.0, min(1.0, 1.0 - float(np.median(np.abs(gaps - median_gap))) / median_gap)) if gaps.size and median_gap > 0 else 0.0
    track = {
        "state": "present",
        "seconds": round(stereo.shape[0] / SR_TRACK, 4),
        "sampleRate": SR_TRACK,
        **facts,
        "spectrum": spectral_shape(mono48, SR_TRACK),
        "onsets": picks,
        "onsetFrames": sorted({int(math.floor(t * fps)) for t in picks if 0 <= t * fps < frames}),
        "onsetsPerSecond": round(len(picks) / (stereo.shape[0] / SR_TRACK), 4) if stereo.shape[0] else 0.0,
        "regularity": round(regularity, 4),
        "envelope": [round(float(v), 4) for v in envelope],
    }
    if facts["silent"]:
        track["state"] = "silent"
    result = {"ok": True, "instrument": INSTRUMENT, "clip": {k: motion[k] for k in ("frames", "fps", "width", "height")},
              "motion": {"envelope": motion["envelope"]}, "track": track}
    if spectrogram:
        result["spectrogram"] = write_spectrogram(mono48, SR_TRACK, spectrogram)
    return result


def measure_song(path, ffmpeg, fps, spectrogram=None):
    mono22 = decode(ffmpeg, path, ot.SAMPLE_RATE, channels=1)
    if mono22 is None:
        raise RuntimeError("the song has no audio stream")
    seconds = mono22.size / ot.SAMPLE_RATE
    frames = int(math.ceil(seconds * fps))
    envelope, picks = onset_envelope(mono22, fps, frames)
    result = {"ok": True, "instrument": INSTRUMENT, "seconds": round(seconds, 4), "fps": fps, "frames": frames,
              "onsets": picks, "envelope": [round(float(v), 4) for v in envelope]}
    if spectrogram:
        mono48 = decode(ffmpeg, path, SR_TRACK, channels=1)
        result["spectrogram"] = write_spectrogram(mono48, SR_TRACK, spectrogram)
    return result


# ------------------------------------------------------------------ selftest --

def _clicks_at(times, seconds, sample_rate=ot.SAMPLE_RATE):
    n = int(sample_rate * seconds)
    signal = np.zeros(n, dtype=np.float32)
    t = np.arange(int(0.02 * sample_rate)) / sample_rate
    click = (np.sin(2 * np.pi * 1800 * t) * np.exp(-t * 180)).astype(np.float32)
    for at in times:
        i = int(at * sample_rate)
        signal[i:i + click.size] += click[: max(0, n - i)]
    return signal


def _irregular_times(rng, seconds, low=0.3, high=0.9, start=0.2):
    times, at = [], start
    while at < seconds - 0.1:
        times.append(round(at, 4))
        at += float(rng.uniform(low, high))
    return times


def _flash_motion(rng, frames, event_frames, base=1.0, noise=0.08, height=3.0):
    motion = base + rng.normal(0, noise, frames)
    for f in event_frames:
        if 0 <= f < frames:
            motion[f] += height
    motion[0] = np.nan
    return motion


def _density_track(rng, frames, fps, shape):
    """An onset envelope whose event density follows a shape over the take, events at random times."""
    envelope = np.zeros(frames)
    for t in range(frames):
        x = t / max(1, frames - 1)
        density = {"rising": 0.05 + 0.5 * x, "falling": 0.55 - 0.5 * x, "hump": 0.05 + 0.5 * math.sin(math.pi * x), "flat": 0.3}[shape]
        if rng.random() < density:
            envelope[t] = rng.uniform(0.5, 1.5)
    return envelope


def selftest():
    rng = np.random.default_rng(424242)
    fps = 24.0
    failures, checks = [], 0

    def check(name, ok, detail):
        nonlocal checks
        checks += 1
        if not ok:
            failures.append(f"{name}: {detail}")

    # 1. Corrected onset times: clicks at known irregular times land within one hop, and on average within a third of one.
    seconds = 8.0
    truth = _irregular_times(rng, seconds)
    envelope, picks = onset_envelope(_clicks_at(truth, seconds), fps, int(seconds * fps))
    signed = [min(picks, key=lambda p: abs(p - t)) - t for t in truth] if picks else [1.0]
    hop = ot.HOP / ot.SAMPLE_RATE
    check("onset timing", len(picks) == len(truth) and max(abs(e) for e in signed) <= hop and abs(float(np.mean(signed))) <= hop / 3,
          f"{len(picks)} picks for {len(truth)} clicks, worst {max(abs(e) for e in signed) * 1000:.1f} ms, mean {float(np.mean(signed)) * 1000:+.1f} ms (one hop is {hop * 1000:.1f} ms)")
    frames_with_click = {int(math.floor(t * fps)) for t in truth}
    peak_frames = {int(i) for i in np.flatnonzero(envelope > 0.5 * envelope.max())}
    check("envelope frames", frames_with_click <= peak_frames | {f + 1 for f in peak_frames} | {f - 1 for f in peak_frames},
          f"clicks in frames {sorted(frames_with_click)[:6]}..., envelope peaks {sorted(peak_frames)[:6]}...")

    # 2. Silence: no onsets, a flat envelope, no statistic.
    silent_env, silent_picks = onset_envelope(np.zeros(int(ot.SAMPLE_RATE * 4), dtype=np.float32), fps, 96)
    r, _ = co_occurrence(_flash_motion(rng, 96, [10, 40]), silent_env)
    check("silence", silent_picks == [] and float(silent_env.max()) == 0.0 and r is None,
          f"picks {silent_picks}, envelope max {float(silent_env.max())}, r {r}")

    # A small film of irregular click tracks, one per shot.
    frames = 192
    film = []
    for _ in range(24):
        times = _irregular_times(rng, frames / fps)
        env, _ = onset_envelope(_clicks_at(times, frames / fps), fps, frames)
        film.append((times, env))
    target_times, target_env = film[0]
    others = [env for _, env in film[2:]]
    click_frames = [int(math.floor(t * fps)) for t in target_times]

    # 3. Flashes on the clicks: beyond chance.
    motion = _flash_motion(rng, frames, click_frames)
    result = placed(*co_occurrence(motion, target_env), *track_null(motion, target_env, others, fps))
    check("flashes on clicks", result["beyond"], f"r {result['r']} at percentile {result['percentile']} ({result['binding']} null binding)")

    # 4. "Half a period" for an irregular track: flashes at the midpoint of every gap. Inside the band.
    mids = [int(math.floor((a + b) / 2 * fps)) for a, b in zip(target_times, target_times[1:])]
    motion_mid = _flash_motion(rng, frames, mids)
    mid = placed(*co_occurrence(motion_mid, target_env), *track_null(motion_mid, target_env, others, fps))
    check("flashes half a gap off", not mid["beyond"], f"r {mid['r']} at percentile {mid['percentile']}")

    # 5. Flashes two frames late are still found (the lag window); five frames late are not.
    two_late = co_occurrence(_flash_motion(rng, frames, [f + 2 for f in click_frames]), target_env)
    five_late = co_occurrence(_flash_motion(rng, frames, [f + 5 for f in click_frames]), target_env)
    check("lag window", two_late[0] is not None and two_late[0] > 0.6 and abs(two_late[1]) == 2 and (five_late[0] or 0) < 0.3,
          f"two late r {two_late}, five late r {five_late}")

    # 6. THE ARC (§8br): a rising motion meets a rising sound with no event aligned.
    #    The production null (this motion, other sounds) keeps it inside; the
    #    wrong null (other motions, this sound) passes it falsely.
    arc_frames = 144
    shapes = ["rising", "falling", "hump", "flat"]
    arc_tracks = [_density_track(rng, arc_frames, fps, shapes[i % 4]) for i in range(40)]
    arc_motion = np.array([1.0 + 2.0 * (t / (arc_frames - 1)) + rng.normal(0, 0.05) for t in range(arc_frames)])
    arc_motion[0] = np.nan
    arc_own = arc_tracks[0]
    arc = placed(*co_occurrence(arc_motion, arc_own), *track_null(arc_motion, arc_own, arc_tracks[1:], fps))
    check("arc inside the production null", arc["r"] is not None and arc["r"] > 0.15 and not arc["beyond"],
          f"r {arc['r']} at percentile {arc['percentile']} ({arc['binding']} binding; other {arc['other']['percentile']}, near {arc['near']['percentile']})")
    flat_motions = [np.concatenate([[np.nan], 1.0 + rng.normal(0, 0.3, arc_frames - 1)]) for _ in range(40)]
    wrong_draws = wrong_track_null(arc_own, flat_motions)
    wrong = placed(arc["r"], arc["lag"], wrong_draws, wrong_draws)
    check("arc passes falsely under the wrong null", wrong["beyond"],
          f"under other shots' motion the arc sits at percentile {wrong['percentile']}; the fixture has no teeth unless this passes")

    # 7. A STEADY BEAT IS NOT BEYOND CHANCE against the song's own other offsets (the stated limit).
    song_seconds = 60.0
    steady_times = [0.25 + 0.5 * k for k in range(int(song_seconds / 0.5) - 1)]
    steady_env, _ = onset_envelope(_clicks_at(steady_times, song_seconds), fps, int(song_seconds * fps))
    start, length = int(20 * fps), 144
    steady_motion = _flash_motion(rng, length, [int(math.floor(t * fps)) - start for t in steady_times if start <= t * fps < start + length])
    steady = placed(*co_occurrence(steady_motion, song_slice(steady_env, start, length)), *song_null(steady_motion, steady_env, start, length, fps))
    check("a steady beat stays inside the song null", not steady["beyond"],
          f"percentile {steady['percentile']}: a beat grid must not read as following THIS slice")

    # 8. The song null DOES see a slice's own events: irregular song, motion on this slice's clicks.
    irregular = _irregular_times(rng, song_seconds)
    song_env, _ = onset_envelope(_clicks_at(irregular, song_seconds), fps, int(song_seconds * fps))
    slice_motion = _flash_motion(rng, length, [int(math.floor(t * fps)) - start for t in irregular if start <= t * fps < start + length])
    own_song = placed(*co_occurrence(slice_motion, song_slice(song_env, start, length)), *song_null(slice_motion, song_env, start, length, fps))
    check("this slice's own events beat the song null", own_song["beyond"], f"percentile {own_song['percentile']}")

    # 9. THE KNOWN ANSWER in miniature: where a clip's track IS its song slice (an a2v take), (a) and (b) agree.
    a2v_track = song_slice(song_env, start, length) * (1 + rng.normal(0, 0.01, length))
    a_r = co_occurrence(slice_motion, song_slice(song_env, start, length))[0]
    b_r = co_occurrence(slice_motion, a2v_track)[0]
    check("a2v: the song and its own track agree", a_r is not None and b_r is not None and abs(a_r - b_r) < 0.02, f"(a) {a_r} (b) {b_r}")

    # 10. A stretched clip reads the song where the film plays it.
    stretched = song_slice(np.arange(100, dtype=np.float64), 10, 20, ratio=1.5)
    check("stretch mapping", stretched[0] == 10 and stretched[10] == 25 and stretched[19] == 39, f"{stretched.tolist()}")

    # 11. Levels: a -20 dBFS-peak sine is -23 dBFS RMS; a second of silence after it is a one-second tail.
    t = np.arange(SR_TRACK) / SR_TRACK
    tone = (0.1 * np.sin(2 * np.pi * 440 * t)).astype(np.float32)
    signal = np.concatenate([tone, np.zeros(SR_TRACK, dtype=np.float32)])
    facts = levels(np.stack([signal, signal], axis=1), SR_TRACK)
    rms_first = levels(np.stack([tone, tone], axis=1), SR_TRACK)["rmsDbfs"]
    check("levels", abs(rms_first + 23.01) < 0.1 and facts["silentTailSeconds"] == 1.0 and facts["stereoCorrelation"] == 1.0,
          f"rms {rms_first} (expected -23.01), tail {facts['silentTailSeconds']}, L/R {facts['stereoCorrelation']}")

    # 12. The spectrogram is ABSOLUTE: a full-scale 1 kHz sine is near 0 dBFS in its band, a sine at 0.01 of full
    #     scale near -40, and silence is the floor. The quiet tone is the check that can fail: a full-scale sine is
    #     its own loudest moment, so a spectrogram normalised to the loudest moment reads it at 0 dBFS as well, and
    #     only a quiet signal tells the two apart (the -53 dBFS hiss drawn as loud as the song, §8ca).
    full = np.sin(2 * np.pi * 1000 * np.arange(SR_TRACK * 2) / SR_TRACK).astype(np.float32)
    db, edges = spectrogram_rows(full, SR_TRACK)
    row = int(np.searchsorted(edges, 1000.0)) - 1
    far = int(np.searchsorted(edges, 100.0)) - 1
    middle = db[db.shape[0] // 2]
    soft, _ = spectrogram_rows((0.01 * full).astype(np.float32), SR_TRACK)
    quiet, _ = spectrogram_rows(np.zeros(SR_TRACK, dtype=np.float32), SR_TRACK)
    # The FFT bin nearest 1 kHz can sit in the band next to 1 kHz's own (bins are 11.7 Hz apart, bands ~50 Hz there).
    around = float(middle[max(0, row - 1):row + 2].max())
    around_soft = float(soft[soft.shape[0] // 2][max(0, row - 1):row + 2].max())
    check("absolute spectrogram",
          around > -1.5 and abs(around_soft + 40.0) < 1.5 and middle[far] < -60 and float(quiet.max()) == SPECTROGRAM_DB_FLOOR,
          f"1 kHz bands {around:.1f} dBFS at full scale, {around_soft:.1f} at 0.01 (expected -40), 100 Hz band {middle[far]:.1f}, "
          f"silence max {float(quiet.max())}")

    return {"ok": not failures, "checks": checks, "failures": failures}


# ------------------------------------------------------------------ main --

def _flag(argv, name, default=None):
    return argv[argv.index(name) + 1] if name in argv and argv.index(name) + 1 < len(argv) else default


def main():
    argv = sys.argv[1:]
    if "--selftest" in argv:
        result = selftest()
        print(json.dumps(result, indent=2))
        sys.exit(0 if result["ok"] else 1)
    if not argv:
        print(json.dumps({"ok": False, "error": "usage: av_sync.py clip|song|sync ... | --selftest"}))
        sys.exit(2)
    command = argv[0]
    try:
        if command == "clip":
            result = measure_clip(argv[1], _flag(argv, "--ffmpeg", "ffmpeg"), _flag(argv, "--spectrogram"))
        elif command == "song":
            result = measure_song(argv[1], _flag(argv, "--ffmpeg", "ffmpeg"), float(_flag(argv, "--fps", "24")), _flag(argv, "--spectrogram"))
        elif command == "sync":
            with open(argv[1], "r", encoding="utf-8") as handle:
                result = sync(json.load(handle))
        else:
            raise ValueError(f"unknown command {command}")
        print(json.dumps(result))
    except Exception as error:  # noqa: BLE001 - the caller wants the reason as JSON
        print(json.dumps({"ok": False, "error": str(error)}))
        sys.exit(1)


if __name__ == "__main__":
    main()
