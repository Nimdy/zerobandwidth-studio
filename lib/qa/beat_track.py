#!/usr/bin/env python3
"""WHERE ARE THE BEATS? — a beat tracker that follows a song whose tempo moves.

    beat_track.py <audio> [--stem] [--json]
      -> {"ok", "bpm", "offsetSeconds", "steady", "tempo": {...},
          "beats": [...], "beatCount", "confidence", "seconds"}

    beat_track.py --selftest
      -> tracks click tracks it builds itself, including accelerating ones

## Why a LIST of beats and not a tempo

`Project.song.beatGrid` is `{bpm, offsetSeconds}` — one tempo, laid across the
whole song. Measured 2026-09-22 on the radio shelf, that model does not fit the
material it was built for:

    Alive in the Code    120.00 BPM, window std 0.10   a constant grid is exact
    Held in the Light    117.45 BPM, window std 0.11   a constant grid is exact
    Wild Free            120 -> 150 at 0:30            one grid, two sections
    Reality Bends        123.86 -> 128.70, monotone    no constant grid fits

Reality Bends ACCELERATES for its whole length. Each 30 s window locks hard on
its own tempo (comb contrast 2.6-3.6 where 1.0 is chance) while a grid pinned at
the early tempo collapses to chance by the second half. The same ramp appears in
the isolated drums stem to within 0.1 BPM per window, so it is the song and not
the detector. A grid pinned at 124.82 is **14.8 beats — 6.9 seconds — out by the
end**, where one frame at 24 fps is 0.042 s.

No typed number fixes that, and no better tempo ESTIMATOR fixes it either: the
quantity the product needs is not a tempo, it is the beat times. So this emits
the times, `projectBeatTimes` prefers them when they exist, and the typed grid
stays for artists who want to type one.

Note also that the tempo in the song's own SPEC is not the tempo in the file.
Reality Bends is written at 119 BPM; 119 scores 1.104 against chance on the
groove where 125.20 scores 3.025. Measure the render, never the intent.

## How

A mel-band spectral flux envelope (SuperFlux: a max filter across frequency
suppresses vibrato) with a local mean subtracted, a comb filter for the global
tempo, a windowed comb constrained to that tempo's neighbourhood for the LOCAL
tempo curve, then a dynamic programme that lays beats along that curve, then a
snap to the nearest peak of a finer envelope.

The DP is doing less work than a textbook one: because the local period is
already measured, it chooses a PHASE rather than rediscovering the tempo, so its
interval band is 0.80-1.25 of the local period. A loose band inserted half-beats
— 154 BPM intervals inside a rock-steady 120 BPM track.

## What it will not tell you

`steady` says whether one tempo describes the track, and a false answer there is
the expensive one, so it is deliberately strict. When it says `false`, a
constant beat grid is the wrong tool and the beat LIST is the answer.

Nothing here decides the metrical level. A track at 174 is also a correct track
at 87, no algorithm resolves that, and `alternates` carries both so a person can.
"""

import json
import math
import os
import shutil
import subprocess
import sys
import tempfile

try:
    import numpy as np
except ImportError:  # pragma: no cover
    print(json.dumps({"ok": False, "error": "numpy is required; use the cockpit-audio-venv interpreter"}))
    sys.exit(1)

SAMPLE_RATE = 22050
FRAME = 2048
FINE_HOP = 128                    # 172 Hz, for placing a beat precisely
COARSE_HOP = 512                  # 43 Hz, for the dynamic programme
BANDS = 82
BPM_MIN, BPM_MAX = 58.0, 200.0
TOLERANCE = 0.10                  # of a beat, for "on the grid"
CONSTANT_GRID_TOLERANCE = 0.15    # seconds a constant grid may drift before it is the wrong tool
BEAT_FLOOR = 1.6                  # absolute floor: below this a window found nothing
BEAT_SHARE = 0.6                  # ...and it must also reach this share of the track's best

_FILTERBANK = {}
_FFMPEG = []


# ------------------------------------------------------------------- decode --

def ffmpeg_exe():
    """The same ffmpeg the cockpit uses (`lib/comfy/ffmpeg.ts:53`); none is on PATH here."""
    if not _FFMPEG:
        try:
            import imageio_ffmpeg
            _FFMPEG.append(imageio_ffmpeg.get_ffmpeg_exe())
        except Exception:  # noqa: BLE001
            _FFMPEG.append("ffmpeg")
    return _FFMPEG[0]


def decode(path, start=None, duration=None):
    command = [ffmpeg_exe(), "-hide_banner", "-loglevel", "error"]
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
    return np.frombuffer(done.stdout, dtype=np.float32).astype(np.float64)


# ----------------------------------------------------------------- envelope --

def _melbank(bands, frame, rate, fmin=27.5):
    key = (bands, frame)
    if key in _FILTERBANK:
        return _FILTERBANK[key]
    mel = lambda f: 2595.0 * np.log10(1.0 + f / 700.0)                    # noqa: E731
    hz = lambda m: 700.0 * (10.0 ** (m / 2595.0) - 1.0)                   # noqa: E731
    edges = hz(np.linspace(mel(fmin), mel(rate / 2), bands + 2))
    bins = np.floor((frame + 1) * edges / rate).astype(int)
    bank = np.zeros((bands, frame // 2 + 1))
    for i in range(bands):
        lo = bins[i]
        mid = max(bins[i + 1], lo + 1)
        hi = max(bins[i + 2], mid + 1)
        if hi >= bank.shape[1]:
            break
        bank[i, lo:mid] = np.linspace(0, 1, mid - lo, endpoint=False)
        bank[i, mid:hi] = np.linspace(1, 0, hi - mid, endpoint=False)
    _FILTERBANK[key] = bank
    return bank


def envelope(signal, hop):
    """
    ONSET STRENGTH PER FRAME, normalised to a 0..1 peak.

    Raw linear-bin flux — what the first version of the tempo instrument used —
    is swamped by broadband content on dense music: on Reality Bends its best
    comb score was 1.19 where 1.0 is chance, and the true tempo scored 0.99.
    Grouping into mel bands, taking the flux against a frequency-MAX-filtered
    previous frame (SuperFlux, which stops vibrato and pitch drift reading as
    onsets — this material has both by design) and subtracting a local mean took
    the same measurement to 3.0.
    """
    if signal.size < FRAME + hop:
        return np.zeros(0)
    count = 1 + (signal.size - FRAME) // hop
    frames = np.lib.stride_tricks.as_strided(
        signal, shape=(count, FRAME), strides=(signal.strides[0] * hop, signal.strides[0])
    )
    spectrum = np.abs(np.fft.rfft(frames * np.hanning(FRAME), axis=1)) @ _melbank(BANDS, FRAME, SAMPLE_RATE).T
    previous = spectrum[:-1]
    padded = np.pad(previous, ((0, 0), (1, 1)), mode="edge")
    previous = np.maximum.reduce([padded[:, i:i + previous.shape[1]] for i in range(3)])
    flux = np.maximum(spectrum[1:] - previous, 0).sum(axis=1)
    span = max(3, int(0.35 * SAMPLE_RATE / hop))
    flux = np.maximum(flux - np.convolve(flux, np.ones(span) / span, mode="same"), 0)
    return flux / flux.max() if flux.max() > 0 else flux


def rate_for(hop):
    return SAMPLE_RATE / hop


_TIME_OFFSET = {}


def time_offset_seconds(hop):
    """
    WHERE THE ENVELOPE'S TIME AXIS SITS RELATIVE TO THE SOUND, MEASURED.

    A flux value is labelled by where its analysis window STARTS, while the
    sound exciting it sits near the window's CENTRE, so the axis runs ahead of
    the audio — about 79 ms at FRAME 2048. It is the same for every frame, so
    it does not blur the beat, it MOVES THE WHOLE FILM, which is the kind of
    error a grid hides perfectly: the beats stay evenly spaced and every cut is
    early by two frames.

    Both instruments' self-tests caught it as a constant: `tempo.py` reported
    four click tracks 22-69 ms out, and this one reported a median error of
    exactly 79 ms on all eight signals at once — every case, same number, which
    is the signature of an origin error rather than a tracking one.

    Measured from an impulse per hop rather than written as a constant, because
    it depends on FRAME, the hop and the window, and because the sign is the
    opposite of what the algebra suggests at a glance.
    """
    if hop in _TIME_OFFSET:
        return _TIME_OFFSET[hop]
    probe = np.zeros(int(SAMPLE_RATE * 1.5))
    at = int(SAMPLE_RATE * 1.0)
    sound = _click()
    probe[at:at + sound.size] = sound
    flux = envelope(probe, hop)
    _TIME_OFFSET[hop] = float(np.argmax(flux)) * hop / SAMPLE_RATE - at / SAMPLE_RATE if flux.size else 0.0
    return _TIME_OFFSET[hop]


def frame_times(count, hop):
    """Seconds for each envelope frame, corrected onto the audio's own clock."""
    return np.arange(count) * hop / SAMPLE_RATE - time_offset_seconds(hop)


# --------------------------------------------------------------------- comb --

def comb_scores(times, weights, periods):
    """For each period, the share of onset energy near a grid line, against chance."""
    total = weights.sum()
    out = np.zeros(len(periods))
    if total <= 0:
        return out
    for i, period in enumerate(periods):
        z = np.sum(weights * np.exp(-2j * np.pi * times / period))
        phase = (-np.angle(z) / (2 * np.pi) * period) % period
        position = (times - phase) / period
        out[i] = weights[np.abs(position - np.round(position)) < TOLERANCE].sum() / total / (2 * TOLERANCE)
    return out


def peaks(weights, times):
    """Local maxima above the mean, as (times, strengths). `times` carries the clock."""
    if weights.size < 3:
        return np.zeros(0), np.zeros(0)
    floor = weights.mean()
    index = np.flatnonzero(
        (weights[1:-1] > floor) & (weights[1:-1] >= weights[:-2]) & (weights[1:-1] >= weights[2:])
    ) + 1
    if index.size == 0:
        return np.zeros(0), np.zeros(0)
    return times[index], weights[index]


def salient(times, strengths, share=0.6):
    """
    THE LOUD ONSETS ONLY — which is what "the beat" means.

    Scoring every onset equally is biased toward SUBDIVISION: a grid at twice
    the tempo explains strictly MORE onsets than the true one, because the hats
    between the beats are real onsets. That is how the first tempo instrument
    reported a 90 BPM track as 180, and how this one reported it as 179.77.
    Keeping peaks at 60% of the 90th-percentile strength drops the hats and
    leaves the beats, after which a doubled grid is one with every other line
    empty — which `_filled` sees at once.
    """
    if strengths.size == 0:
        return times, strengths
    keep = strengths >= share * float(np.percentile(strengths, 90))
    return (times[keep], strengths[keep]) if keep.sum() >= 8 else (times, strengths)


def _filled(times, strengths, period):
    """Share of grid lines carrying a loud onset — the half that sees a doubled grid."""
    if strengths.sum() <= 0 or period <= 0 or times.size == 0:
        return 0.0, 0.0
    z = np.sum(strengths * np.exp(-2j * np.pi * times / period))
    phase = (-np.angle(z) / (2 * np.pi) * period) % period
    position = (times - phase) / period
    near = np.abs(position - np.round(position)) < TOLERANCE
    on_grid = float(strengths[near].sum() / strengths.sum())
    first, last = math.floor(position.min()), math.ceil(position.max())
    width = last - first + 1
    if width < 2:
        return on_grid, 0.0
    energy = np.zeros(width)
    if near.any():
        np.add.at(energy, np.clip(np.round(position[near]).astype(np.int64) - first, 0, width - 1),
                  strengths[near])
    return on_grid, float((energy > 0.05 * energy.mean()).mean()) if energy.mean() > 0 else 0.0


def global_period(weights, rate, hop, window=12.0, step=4.0):
    """
    THE TEMPO, AND THE METRICAL LEVEL, WHICH ARE TWO DIFFERENT QUESTIONS — and
    neither of them can be asked of the whole song at once.

    A whole-song comb assumes one tempo, so on a track that drifts it reports
    the smear rather than the beat: on the 120->132 ramp it returned 65.22 BPM
    at a comb score of 1.20, where 1.0 is chance, and on Reality Bends it
    returned 128.65 at 1.59 while every individual window scored 2.6-3.6 on its
    own tempo. A drifting song has no global tempo to find; it has a tempo
    CURVE, and the honest way to start one is from the window where the music is
    clearest rather than from an average of the whole thing.

    So: measure each window freely, take the window that locks hardest as the
    reference, and settle the octave THERE, on the loud onsets, where a doubled
    grid shows itself by leaving half its lines empty.
    """
    times = frame_times(weights.size, hop)
    grid = 60.0 / np.arange(BPM_MIN, BPM_MAX, 0.25)
    width = int(window * rate)
    stride = max(1, int(step * rate))
    measured = []
    for start in range(0, max(1, weights.size - width), stride):
        segment = weights[start:start + width]
        if segment.sum() <= 0:
            continue
        scores = comb_scores(times[start:start + width], segment, grid)
        best = int(np.argmax(scores))
        measured.append((float(scores[best]), float(grid[best]), start))
    if not measured:
        scores = comb_scores(times, weights, grid)
        best = int(np.argmax(scores))
        return float(grid[best]), float(scores[best])

    score, period, start = max(measured, key=lambda row: row[0])
    segment = weights[start:start + width]
    loud = salient(*peaks(segment, times[start:start + width]))
    chosen, best_score = period, -1.0
    for factor in (0.5, 1.0, 2.0):
        candidate = period * factor
        if not BPM_MIN <= 60.0 / candidate <= BPM_MAX:
            continue
        on_grid, filled = _filled(loud[0], loud[1], candidate)
        if on_grid * filled > best_score:
            chosen, best_score = candidate, on_grid * filled
    return chosen, score


def local_periods(weights, rate, hop_samples, base, window=12.0, hop=2.0):
    """
    THE TEMPO CURVE: one period per window, interpolated per frame.

    Two constraints, and both were put here by a measurement.

    Each window is searched only within +-25% of the reference period. Searched
    freely, windows hop between a tempo and its octave (60 <-> 120, 67 <-> 117
    across this shelf) and the curve becomes a staircase of octave jumps rather
    than a tempo.

    And a window only votes if it can actually FIND a beat. Songs have intros,
    breakdowns and outros with no groove in them — Reality Bends opens with
    forty seconds the artist's own arrangement describes as "before the kick is
    clear" — and a window there returns whatever its noise floor liked best. Let
    those vote and the reported curve for that track starts at 153.3 BPM against
    a real 124, and `spread` reads 25 BPM on a song whose groove only moves 4.
    That is not a small error: `spread` is what `steady` is computed from, and
    `steady` is what decides whether a constant grid may be used at all.

    So a window below `BEAT_FLOOR` is dropped, the curve is interpolated across
    the gap from the windows either side, and the statistics are taken over the
    windows that found something.
    """
    times = frame_times(weights.size, hop_samples)
    # 0.05 BPM, not 0.002: the finer grid cost 27,000 comb evaluations per
    # window and bought resolution far below what a 12 s window can support.
    grid = 60.0 / np.arange(60.0 / (base * 1.25), 60.0 / (base * 0.80), 0.05)
    width = int(window * rate)
    step = max(1, int(hop * rate))
    centres, values, scores = [], [], []
    for start in range(0, max(1, weights.size - width), step):
        segment = weights[start:start + width]
        if segment.sum() <= 0:
            continue
        found = comb_scores(times[start:start + width], segment, grid)
        best = int(np.argmax(found))
        centres.append((start + width / 2) / rate)
        values.append(grid[best])
        scores.append(float(found[best]))
    if not centres:
        return np.full(weights.size, base), np.array([base])

    centres, values, scores = np.array(centres), np.array(values), np.array(scores)
    # RELATIVE, not absolute, and the absolute floor alone was measured to be
    # useless: on real tracks the beatless windows score 1.6-2.3 while the groove
    # scores 2.6-4.4, so a fixed 1.6 sits underneath the noise and lets every
    # intro window vote. A track is compared against ITS OWN best windows, the
    # way `salient` compares onsets against the track's own loudest.
    voting = scores >= max(BEAT_FLOOR, BEAT_SHARE * float(np.percentile(scores, 90)))
    if voting.sum() < 2:
        voting = scores >= np.percentile(scores, 75)      # keep the best few rather than none
    if voting.sum() < 2:
        return np.full(weights.size, base), np.array([base])

    # A median filter, because one window landing on a fill should bend the
    # curve by nothing. A mean would let it.
    kept_c, kept_v = centres[voting], values[voting]
    smoothed = np.array([np.median(kept_v[max(0, i - 2):i + 3]) for i in range(kept_v.size)])
    return np.interp(times, kept_c, smoothed), smoothed


# ----------------------------------------------------------------------- DP --

def track(weights, rate, periods, penalty=100.0, low=0.80, high=1.25):
    """Returns beat FRAME INDICES; the caller puts them on the corrected clock."""
    """
    LAY THE BEATS ALONG THE TEMPO CURVE.

    Standard Ellis-style dynamic programme: each frame scores its onset strength
    plus the best predecessor, discounted by how far that interval sits from the
    local period.

    The interval band is narrow because the tempo is already measured here and
    only the PHASE is in question, which also keeps the DP cheap. **It is no
    longer doing any work, and the reason is worth keeping.** An earlier draft
    with a cruder tempo curve genuinely needed it — at the textbook 0.55-1.75 it
    inserted half-beats, reporting 154 BPM intervals inside a rock-steady 120 BPM
    track. Once `global_period` stopped averaging the whole song and started
    measuring windows, the curve became accurate enough that the programme never
    wants a half-beat: widening the band back to 0.55-1.75 now returns
    byte-identical beats on all four reference tracks. The bound stays as a cheap
    guard, but it is not what is holding the result up.
    """
    n = weights.size
    if n < 8:
        return np.zeros(0)
    frames = np.clip(periods * rate, 2.0, None)
    lowest = np.maximum((frames * low).astype(np.int64), 2)
    highest = np.maximum((frames * high).astype(np.int64), lowest + 1)
    log_period = np.log(frames)

    score = np.full(n, -1e18)
    back = np.full(n, -1, dtype=np.int64)
    score[0] = weights[0]
    for t in range(1, n):
        first = max(0, t - int(highest[t]))
        last = t - int(lowest[t])
        if last < first:
            score[t] = weights[t]
            continue
        lags = np.arange(first, last + 1)
        candidate = score[first:last + 1] - penalty * (np.log(t - lags) - log_period[t]) ** 2
        best = int(np.argmax(candidate))
        score[t] = weights[t] + candidate[best]
        back[t] = lags[best]

    tail = max(2, int(frames[-1] * 2))
    end = int(np.argmax(score[n - tail:])) + n - tail
    beats = []
    seen = set()
    while end >= 0 and end not in seen:
        seen.add(end)
        beats.append(end)
        end = int(back[end])
    return np.array(sorted(beats))


def snap(beats, fine, hop, window=0.025):
    """Pull each beat onto the nearest peak of the FINE envelope (+-25 ms)."""
    if fine.size == 0:
        return beats
    rate = rate_for(hop)
    times = frame_times(fine.size, hop)
    offset = time_offset_seconds(hop)
    out = []
    for beat in beats:
        # `beat` is on the CORRECTED clock, so undo the correction to index the
        # array. Indexing with `beat * rate` centres the search 77 ms away and
        # snaps every beat onto the wrong peak — measured turning good 11.7 ms
        # beats into 34.7 ms ones, a guard that made its own metric worse.
        centre = (beat + offset) * rate
        lo = int(max(0, centre - window * rate))
        hi = int(min(fine.size, centre + window * rate))
        out.append(times[lo + int(np.argmax(fine[lo:hi]))] if hi > lo else beat)
    return np.array(out)


# ------------------------------------------------------------------ measure --

def measure(signal):
    """Samples in, a beat list and a verdict out. Raises ValueError if it refuses."""
    coarse = envelope(signal, COARSE_HOP)
    coarse_rate = rate_for(COARSE_HOP)
    if coarse.size < coarse_rate * 4:
        raise ValueError("too short to track a beat (need about 4 seconds)")
    if coarse.sum() <= 0:
        raise ValueError("no onsets in this audio")

    base, contrast = global_period(coarse, coarse_rate, COARSE_HOP)
    curve, windows = local_periods(coarse, coarse_rate, COARSE_HOP, base)
    frames = track(coarse, coarse_rate, curve)
    beats = snap(frame_times(coarse.size, COARSE_HOP)[frames] if frames.size else frames,
                 envelope(signal, FINE_HOP), FINE_HOP)
    if beats.size < 4:
        raise ValueError("no beat could be tracked through this audio")

    intervals = np.diff(beats)
    window_bpms = 60.0 / windows
    spread = float(np.percentile(window_bpms, 95) - np.percentile(window_bpms, 5))

    # ASK THE QUESTION THE PRODUCT ACTUALLY ASKS.
    #
    # `steady` exists to answer one thing: may a constant beat grid be used for
    # this song? Every version of this that answered it from the SPREAD of the
    # tempo curve was answering a different question and getting it wrong in
    # both directions — a 12 s window is noisy enough that Held in the Light,
    # whose tempo never leaves a 0.45 BPM band when measured over 30 s, showed a
    # 1.24 BPM spread and was called drifting.
    #
    # So fit the constant grid and measure how badly it fails. A least-squares
    # line through (beat index, beat time) IS the best constant grid that exists
    # for these beats; the largest residual is how far the worst cut would land
    # from its beat if the artist used it. That is a number in SECONDS, against
    # a frame at 41.7 ms, and it needs no threshold on a tempo to be meaningful.
    index = np.arange(beats.size, dtype=np.float64)
    slope, intercept = np.polyfit(index, beats, 1)
    residual = beats - (intercept + slope * index)

    # Smoothed over sixteen beats, because a constant grid fails from systematic
    # DRIFT and not from one beat snapped onto a stray hi-hat. The raw maximum
    # cannot tell those apart: it reads 0.081 s on a synthetic metronome whose
    # real error is 0.003 s, and calling a metronome drifting is the failure
    # that pushes every artist off a grid they could simply have typed.
    #
    # Smoothed, the two populations separate by a factor of twelve with nothing
    # in between, so the threshold is not sitting on a knife edge:
    #
    #   steady    metronomes, groove-behind-an-intro, Alive in the Code,
    #             Held in the Light, Love Has a Shape   0.001 - 0.073 s
    #   drifting  120->132 ramp, 120->150 step,
    #             Reality Bends, Wild Free              0.864 - 4.507 s
    window = 16
    smoothed = np.array([
        np.median(residual[max(0, i - window // 2):i + window // 2 + 1])
        for i in range(residual.size)
    ])
    worst = float(np.abs(smoothed).max())
    steady = bool(worst <= CONSTANT_GRID_TOLERANCE and slope > 0)

    # On a steady track the regression IS the grid to hand over, and it is not
    # the median interval: one envelope step is 5.8 ms, which at 174 BPM is
    # 3 BPM, so a median of single intervals reported 175.19 for a 174.00 track
    # — 20 seconds of drift across four minutes. The regression uses the whole
    # song as its lever and gives two decimals. On a drifting track the same
    # line is a confident straight answer to a question with no straight answer,
    # so the summary there is the median of the tempo CURVE instead.
    if steady:
        bpm, first_beat = 60.0 / float(slope), float(intercept)
    else:
        bpm, first_beat = float(np.median(60.0 / intervals)), float(beats[0])

    # 40-300, wider than the SEARCH range because an artist cutting half-bars on
    # a 100 BPM track wants a 50 BPM grid and the search has nothing to say about
    # that — but not unbounded: a 198 BPM read was offering 396 as "double-time",
    # which is not a tempo anyone picks and is noise in a control whose whole job
    # is to make the right octave one click away.
    alternates = [{"bpm": round(bpm * f, 2), "label": label}
                  for f, label in ((0.5, "half-time"), (2.0, "double-time"))
                  if 40.0 <= bpm * f <= 300.0]
    return {
        "bpm": round(bpm, 2),
        # NULL on a drifting track, deliberately. `first_beat % period` is a
        # grid's first beat, and a drifting song has no grid — folding its first
        # beat modulo a MEDIAN period gives a confident number that points at no
        # beat in the song. Nothing reads this today, which is precisely how a
        # meaningless value survives long enough for someone to type it in.
        #
        # When it IS present the song is steady and this is a real, typeable
        # grid: the regression's intercept, good to two decimals over the whole
        # track. `bpm` beside it is the same regression's slope.
        "offsetSeconds": round(first_beat % (60.0 / bpm), 4) if steady else None,
        "confidence": round(contrast, 3),
        "steady": steady,
        "constantGridWorstErrorSeconds": round(worst, 4),
        "tempo": {
            "start": round(float(window_bpms[0]), 2),
            "end": round(float(window_bpms[-1]), 2),
            "min": round(float(window_bpms.min()), 2),
            "max": round(float(window_bpms.max()), 2),
            "spread": round(spread, 2),
        },
        "beats": [round(float(b), 4) for b in beats],
        "beatCount": int(beats.size),
        "alternates": alternates,
    }


def separate_drums(path, out_dir):
    """
    OPTIONAL: run the song through Demucs and track the drums alone.

    Measured on Reality Bends, the isolated drums lift the per-window comb
    contrast by 15-35% in every window (2.61 -> 3.49, 3.77 -> 4.53). It costs
    minutes of CPU, so it is off by default and the mix is what ships; the real
    value is as a SECOND OPINION, and it is the check that confirmed the
    acceleration is in the song rather than in this code — the drums reproduce
    the same tempo curve to within 0.1 BPM per window.
    """
    os.makedirs(out_dir, exist_ok=True)
    done = subprocess.run(
        [sys.executable, "-m", "demucs.separate", "--two-stems=drums",
         "-n", "htdemucs", "-o", out_dir, path],
        capture_output=True,
    )
    if done.returncode != 0:
        raise RuntimeError("demucs failed: " + done.stderr.decode("utf-8", "replace")[-300:])
    for root, _dirs, files in os.walk(out_dir):
        for name in files:
            if name.startswith("drums."):
                return os.path.join(root, name)
    raise RuntimeError("demucs produced no drums stem")


def analyse(path, stem=False, scratch=None):
    """
    Measure `path`, optionally via its isolated drums.

    The stems go to a TEMPORARY directory that is deleted afterwards, and the
    default used to be `_stems` beside the song — which is inside ComfyUI's
    output tree, where the cockpit's runtime media lives. Demucs writes about a
    hundred megabytes of wav per track and nothing cleaned it up, so measuring a
    shelf would have quietly filled the media store with intermediates that look
    like renders. Analysis leaves no artefact.
    """
    if not stem:
        signal = decode(path)
        try:
            result = measure(signal)
        except ValueError as error:
            return {"ok": False, "file": path, "error": str(error)}
        return {"ok": True, "file": path, "trackedFrom": "full mix",
                "seconds": round(signal.size / SAMPLE_RATE, 3), **result}

    work = scratch or tempfile.mkdtemp(prefix="zb-beat-stems-")
    try:
        signal = decode(separate_drums(path, work))
        try:
            result = measure(signal)
        except ValueError as error:
            return {"ok": False, "file": path, "error": str(error)}
        return {"ok": True, "file": path, "trackedFrom": "drums stem",
                "seconds": round(signal.size / SAMPLE_RATE, 3), **result}
    finally:
        if scratch is None:
            shutil.rmtree(work, ignore_errors=True)


# ----------------------------------------------------------------- selftest --

def _click(length=0.03, freq=1400.0):
    t = np.arange(int(length * SAMPLE_RATE)) / SAMPLE_RATE
    return np.sin(2 * np.pi * freq * t) * np.exp(-t * 140)


def _render(beat_times, seconds, offbeats=True, seed=7):
    """Clicks at the given times, with quieter offbeats so subdivision is tempting."""
    rng = np.random.default_rng(seed)
    out = np.zeros(int(SAMPLE_RATE * seconds))
    loud, soft = _click(), _click(0.02, 3000.0) * 0.3
    for i, t in enumerate(beat_times):
        for time, sound in ([(t, loud * (1.0 if i % 4 == 0 else 0.75))]
                            + ([(t + (beat_times[i + 1] - t) / 2, soft)] if offbeats and i + 1 < len(beat_times) else [])):
            at = int(time * SAMPLE_RATE)
            if 0 <= at < out.size:
                out[at:at + sound.size] += sound[: out.size - at]
    return out + rng.normal(0, 1e-4, out.size)


def _constant(bpm, seconds, offset=0.0):
    times = list(np.arange(offset, seconds - 0.1, 60.0 / bpm))
    return times, _render(times, seconds)


def _ramp(bpm_start, bpm_end, seconds, offset=0.0):
    """A track that accelerates the way Reality Bends does."""
    times, t = [], offset
    while t < seconds - 0.1:
        times.append(t)
        frac = t / seconds
        t += 60.0 / (bpm_start + (bpm_end - bpm_start) * frac)
    return times, _render(times, seconds)


def _quiet_intro(bpm, seconds, intro):
    """A groove that only starts after an intro with no beat in it — Phase 1."""
    truth = [t + intro for t in np.arange(0.0, seconds - intro - 0.1, 60.0 / bpm)]
    signal = _render(truth, seconds)
    rng = np.random.default_rng(11)
    head = int(intro * SAMPLE_RATE)
    t = np.arange(head) / SAMPLE_RATE
    # A filtered pad and a slow swell: energy, no onsets, which is exactly what
    # a comb filter will happily find a spurious tempo in.
    signal[:head] += (0.25 * np.sin(2 * np.pi * 110 * t) * (0.5 + 0.5 * np.sin(2 * np.pi * 0.11 * t))
                      + rng.normal(0, 0.02, head))
    return truth, signal


def _step(bpm_a, bpm_b, seconds, at):
    """A track that CHANGES tempo, the way Wild Free does at 0:30."""
    times, t = [], 0.0
    while t < seconds - 0.1:
        times.append(t)
        t += 60.0 / (bpm_a if t < at else bpm_b)
    return times, _render(times, seconds)


def _match(truth, got, tolerance):
    """Median error and coverage of TRUE beats by the tracked ones."""
    if len(got) == 0:
        return 1e9, 0.0
    got = np.asarray(got)
    errors = np.array([np.abs(got - t).min() for t in truth])
    return float(np.median(errors)), float((errors < tolerance).mean())


def selftest():
    failures, checks = [], 0

    def expect(name, truth, signal, tolerance=0.025, coverage=0.95, steady=None):
        nonlocal checks
        checks += 1
        try:
            got = measure(signal)
        except ValueError as error:
            failures.append(f"{name}: refused — {error}")
            return None
        error, covered = _match(truth, got["beats"], tolerance)
        if error > tolerance or covered < coverage:
            failures.append(
                f"{name}: median error {error*1000:.0f}ms, {covered:.0%} of beats within "
                f"{tolerance*1000:.0f}ms (want <{tolerance*1000:.0f}ms and >={coverage:.0%})"
            )
        if steady is not None and got["steady"] != steady:
            failures.append(f"{name}: steady={got['steady']}, expected {steady} "
                            f"(window spread {got['tempo']['spread']} BPM)")
        return got

    # Constant tempo, four of them, one deliberately not a whole number.
    # 8 ms, not 25: placing a beat within a fifth of a frame is what the fine
    # snap buys, and at 25 ms the snap could be deleted with every test still
    # green — a guard that cannot fail. One frame at 24 fps is 41.7 ms.
    for bpm in (90.0, 117.3, 128.0, 174.0):
        truth, signal = _constant(bpm, 45.0, offset=0.21)
        got = expect(f"constant {bpm}", truth, signal, tolerance=0.008, steady=True)
        if got and abs(got["bpm"] - bpm) > 0.5:
            failures.append(f"constant {bpm}: reported {got['bpm']} BPM")

    # THE CASE THIS FILE EXISTS FOR. Reality Bends runs 123.86 -> 128.70 across
    # 283 s; a constant grid is 14.8 beats out by the end. A tracker that cannot
    # follow a ramp is of no use on this shelf, and no tempo NUMBER can be.
    truth, signal = _ramp(120.0, 132.0, 120.0)
    got = expect("accelerating 120->132", truth, signal, steady=False)
    checks += 1
    if got and not (118.0 <= got["tempo"]["start"] <= 124.0 and 128.0 <= got["tempo"]["end"] <= 136.0):
        failures.append(f"accelerating: tempo curve reported {got['tempo']['start']}->{got['tempo']['end']}, "
                        "which does not describe a 120->132 ramp")

    # A sectional tempo CHANGE, which is a different shape from a ramp.
    truth, signal = _step(120.0, 150.0, 90.0, at=45.0)
    expect("tempo step 120->150", truth, signal, steady=False)

    # A BEATLESS INTRO MUST NOT VOTE ON THE TEMPO. Real arrangements open with
    # one — Reality Bends has forty seconds of it by design — and a comb filter
    # in there returns whatever its noise floor liked. Letting those windows
    # count reported that song's curve as starting at 153.3 BPM against a real
    # 124, and pushed `spread` to 25 BPM on a groove that only moves 4, which
    # flips `steady` and with it the decision to use a constant grid at all.
    checks += 1
    truth, signal = _quiet_intro(124.0, 75.0, intro=22.0)
    got = expect("groove behind a 22s beatless intro", truth, signal, tolerance=0.025, coverage=0.90)
    if got and not got["steady"]:
        failures.append(f"a steady 124 BPM groove behind an intro was called drifting "
                        f"(spread {got['tempo']['spread']} BPM, curve "
                        f"{got['tempo']['start']}->{got['tempo']['end']})")
    if got and abs(got["bpm"] - 124.0) > 1.0:
        failures.append(f"groove behind an intro reported {got['bpm']} BPM against 124")

    # A constant track must NOT be called drifting, or every artist is pushed off
    # the simple grid they could have typed.
    checks += 1
    truth, signal = _constant(120.0, 60.0)
    got = measure(signal)
    if not got["steady"]:
        failures.append(f"a rock-steady 120 BPM track was called drifting "
                        f"(window spread {got['tempo']['spread']} BPM)")

    # No half-beats: every interval must be near the tempo, not half of it.
    checks += 1
    intervals = np.diff(got["beats"])
    if intervals.max() / intervals.min() > 1.35:
        failures.append(f"intervals span {60/intervals.max():.1f}-{60/intervals.min():.1f} BPM on a "
                        "constant track — the tracker is inserting or dropping beats")

    # Silence has no beat. Inventing one from a noise floor is worse than refusing.
    checks += 1
    try:
        quiet = measure(np.zeros(int(SAMPLE_RATE * 20)))
        failures.append(f"silence returned {quiet['beatCount']} beats; it should refuse")
    except ValueError:
        pass

    # The octaves must be offered, because no algorithm resolves the metrical level.
    checks += 1
    if not any(a["label"] == "half-time" for a in got["alternates"]):
        failures.append("no half-time alternate offered; an octave error is the one a person can fix")

    return {"ok": not failures, "checks": checks, "failures": failures}


def main():
    argv = sys.argv[1:]
    if "--selftest" in argv:
        result = selftest()
        print(json.dumps(result, indent=2))
        sys.exit(0 if result["ok"] else 1)
    if not argv:
        print(json.dumps({"ok": False, "error": "usage: beat_track.py <audio> [--stem]"}))
        sys.exit(2)
    result = analyse(argv[0], stem="--stem" in argv)
    if "--json" not in argv and result.get("ok"):
        result = {k: v for k, v in result.items() if k != "beats"}
    print(json.dumps(result))
    sys.exit(0 if result.get("ok") else 1)


if __name__ == "__main__":
    main()
