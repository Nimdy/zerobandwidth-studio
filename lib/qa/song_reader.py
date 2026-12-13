#!/usr/bin/env python3
"""WHAT IS IN THIS SONG? — sections, tempo octave, bars, layers and the Suno tag.

    song_reader.py <audio> [--json]
      -> {"ok", "version", "seconds", "tempo": {...}, "offsetSeconds",
          "barSeconds", "downbeat": {...}, "beats": [...], "sections": [...],
          "layers": {...}, "descriptors": {...}, "tag": {...}, "warnings": [...]}

    song_reader.py --tag-only <audio> [<audio> ...]
      -> one line per file: does it carry a lyrics tag, and its section headers

    song_reader.py --selftest
      -> reads synthetic songs it builds itself, whose sections, tempo and key
         are known, and a tag written both as ffmetadata text and as an ID3v2.4
         USLT frame with synchsafe sizes

## Why this exists

Until this file the product knew four things about a song: the file, its
decoded length, a tempo the artist can type and an optional list of measured
beat times. Every Director pass saw only the length. Structure, energy, layers
and lyrics were deleted with the first song lane on 2026-08-18 (`5ef86bdf`).

And the one instrument that did read the file locked the WRONG OCTAVE on the
owner's liquid drum-and-bass song: `beat_track.py` reported "87.59 BPM, drifting
109.0->85.9" on Yours to Give, whose breaks run at 175.02. It chooses the level
from the LOUD onsets, and the loud onsets there are the half-time pulse the
song's own tag describes ("Half-time pulse and steel remain"). Then the
drumless spans voted on the tempo and it called a steady song drifting.

## The two rules this is built on

**Measurement decides time; the tag decides names and words.** Suno writes the
artist's request into the file (the `lyrics-eng` key through ffmpeg's
ffmetadata). That is an intent document: Yours to Give's tag declares 168 bars
and the file has 156.5. So the tag names sections and carries lyrics, and a
declared BPM is used ONLY to pick between measured octave candidates. Its bar
counts are reported against the measurement and never trusted.

**It is an instrument, not a model.** ffmpeg decode plus numpy, run with the GPU
hidden (`execCockpitPython`), with a self-test on audio it builds itself. Vocals
are NOT measured — that would need a model — and the record says so rather than
guessing.

## How, in order

 1. Decode mono 22,050 Hz, the same call as `beat_track.py` (imported, not
    copied: one ffmpeg discovery, one decode, one onset envelope).
 2. Band features per 23 ms frame — sub 25-90 Hz, low 90-250, mid 250-2000,
    high 6-11 kHz — as energy and as log spectral flux, plus RMS level;
    aggregated to 0.5 s blocks.
 3. PRESENCE RUNS for drums (high-band transients), lowHits (90-250 Hz
    transients: a kick's body OR a bass line's notes — the band cannot tell
    them apart, so the layer is not called "kick") and sub (the sustained floor
    of the sub band, so a kick is not read as bass): each normalised to its
    own 95th percentile, median-smoothed, split by an ADAPTIVE threshold (Otsu
    in the log domain, only when the two populations are really separate)
    with hysteresis. The first prototype used a fixed 0.35 and missed Yours to
    Give's soft hats entry at 16.65 s, where the flux rises only from 0.02 to
    0.24. The drums are also read against their own surroundings
    (`local_drops`), which is what finds a stop that does not fall silent.
 4. TEMPO from the drum spans only, as octave CANDIDATES with evidence. See
    `choose_octave` for the rule: where the snare sits against the slower
    candidate's beat, voted window by window.
 5. A beat grid when one tempo fits to within a frame (`settle_grid`), else
    `beat_track`'s dynamic programme at the chosen octave, pulled to the kick
    (`track_beats`). Drumless spans are reported as `inferredSpans`: beats
    there are extrapolated, not heard. Whether the beats sit ON the kick is
    measured and said (`kick_phase`).
 6. DOWNBEAT: of the four phases, the one whose bar lines best explain where
    the layers change, because arrangements change on downbeats.
 7. SECTION BOUNDARIES from presence change points (refined to the frame, then
    snapped to the bar line, one direction per change) supported by a
    bar-synchronous novelty curve. Two-bar stops are kept: Yours to Give drops its sub for exactly two bars
    at 74.25 and at 96.19 s.
 8. Per-section descriptors (layers, bars, energy rank, loudness) and
    whole-song descriptors (key and mode from chroma with the runner-up key,
    spectral centroid,
    harmonic-to-percussive ratio, stereo width).
 9. The tag: bracketed headers and their lyric lines, aligned IN ORDER to the
    measured sections as SUGGESTED labels, each with a match score.
"""

import json
import math
import os
import re
import struct
import subprocess
import sys

try:
    import numpy as np
except ImportError:  # pragma: no cover
    print(json.dumps({"ok": False, "error": "numpy is required; use the cockpit-audio-venv interpreter"}))
    sys.exit(1)

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import beat_track as bt  # noqa: E402  (same directory; the shared decode and onset envelope)

# Bump when the measurement changes meaning. The server re-reads a song whose
# stored reading carries an older version, and never otherwise.
READER_VERSION = 1

SAMPLE_RATE = bt.SAMPLE_RATE
FRAME = 2048
HOP = 512                               # 23.2 ms: band features
BLOCK_SECONDS = 0.5                     # presence and the stored layer series
BANDS = {"sub": (25.0, 90.0), "low": (90.0, 250.0), "mid": (250.0, 2000.0), "high": (6000.0, 11000.0)}
KICK_BAND = (30.0, 120.0)               # the octave vote's kick
SNARE_BAND = (1000.0, 5000.0)           # ...and its snare crack
MIN_RUN_SECONDS = 2.0                   # a layer must hold this long to be a run
                                        # (two bars at 175 BPM is 2.74 s, and those stops are real)
BPM_SEARCH = (55.0, 215.0)
# The window a tempo is allowed to be REPORTED in. A candidate outside it is
# listed as an alternate but never chosen: 59.5 and 62.3 BPM (Pulse of the
# Universe, Salt On Glass, as the beat tracker read them) are the half-time of
# 119 and 124.5, and 200.05 (Overwhelmed by the Light) is the double of 100.
BPM_WINDOW = (80.0, 200.0)
FRAME_SECONDS_24 = 1.0 / 24.0           # one frame at 24 fps: the grid-or-list threshold (§5.6)
MAX_BEATS = 4096                        # the product's own cap (`MAX_BEAT_GRID_POINTS`)
FALL_BIAS_BARS = 0.25                   # see `fuse_boundaries`
FADE_SECONDS, FADE_LOCK = 20.0, 0.8     # see `settle_grid`
LOCAL_DROP_DECADES = 0.5                # see `local_drops`
# Kick at the beats over kick half a beat later, per 16 beats, below which the
# beats are called OFF the kick. Steady shelf songs read 3.4-8.7 over the song;
# a two-step or half-time groove reads ~1 (Yours to Give, correctly gridded);
# the old tracker's off-beat lists read 0.12-0.33.
OFF_KICK_RATIO = 0.5
KICK_PULL = 1.0                         # the kick's share of what the beat tracker follows
# A novelty peak alone makes a boundary at this share of the song's strongest
# change, for songs whose layers never stop. Measured on this shelf, it is what
# places Alive in the Code's, Signal in the Silence's, Reality Bends' and
# Closer Than Air's turns (+-0.1 here adds or drops one or two boundaries on
# each). It places none of Love Has a Shape's, whose every boundary also has a
# layer changing under it (the same sections with this at 99).
NOVELTY_ALONE = 0.6


# ------------------------------------------------------------------ features --

def stft_magnitude(signal):
    if signal.size < FRAME + HOP:
        return np.zeros((0, FRAME // 2 + 1), dtype=np.float32)
    count = 1 + (signal.size - FRAME) // HOP
    frames = np.lib.stride_tricks.as_strided(
        signal, shape=(count, FRAME), strides=(signal.strides[0] * HOP, signal.strides[0])
    )
    window = np.hanning(FRAME)
    out = np.empty((count, FRAME // 2 + 1), dtype=np.float32)
    for start in range(0, count, 2048):         # chunked: a 5-minute song is 13k frames
        out[start:start + 2048] = np.abs(np.fft.rfft(frames[start:start + 2048] * window, axis=1))
    return out


FREQS = np.fft.rfftfreq(FRAME, 1.0 / SAMPLE_RATE)


def frame_centres(count):
    """A frame's time is its window's CENTRE, where the sound exciting it sits."""
    return (np.arange(count) * HOP + FRAME / 2) / SAMPLE_RATE


def band_energy(spectrum, lo, hi):
    return (spectrum[:, (FREQS >= lo) & (FREQS < hi)].astype(np.float64) ** 2).sum(axis=1)


def band_flux(spectrum, lo, hi):
    """
    Positive LOG spectral flux in one band, with a local mean removed.

    Log-compressed so a quiet hi-hat entry registers against a loud one — Yours
    to Give's hats come in at a tenth of their later level — and the local mean
    removed so a swell (a pad fading in) is not read as a run of transients.
    """
    part = np.log1p(100.0 * spectrum[:, (FREQS >= lo) & (FREQS < hi)].astype(np.float64))
    if part.shape[0] < 2:
        return np.zeros(part.shape[0])
    rise = np.maximum(np.diff(part, axis=0, prepend=part[:1]), 0.0).sum(axis=1)
    span = 15
    return np.maximum(rise - np.convolve(rise, np.ones(span) / span, mode="same"), 0.0)


def presence_flux(spectrum, lo, hi):
    """
    Plain (linear) positive flux in one band: how much NEW energy arrives.

    Not log-compressed, unlike `band_flux`, and that is deliberate. Presence asks
    whether a DRUM is playing, and log compression lifts every quiet transient —
    a steel pluck, a reverb tail — towards a hi-hat, which on Yours to Give
    stretched the drum runs three to nine seconds into the drumless spans. The
    linear flux is what the prototype read, and it separates the two
    populations by more than a decade (0.00-0.02 against 0.2-0.6 of the
    95th percentile).
    """
    part = spectrum[:, (FREQS >= lo) & (FREQS < hi)].astype(np.float64)
    if part.shape[0] < 2:
        return np.zeros(part.shape[0])
    return np.maximum(np.diff(part, axis=0, prepend=part[:1]), 0.0).sum(axis=1)


def to_blocks(series, times, count):
    index = np.minimum((times / BLOCK_SECONDS).astype(np.int64), count - 1)
    sums = np.bincount(index, weights=series, minlength=count)
    counts = np.bincount(index, minlength=count)
    return sums / np.maximum(counts, 1)


def block_floor(series, times, count, share=25):
    """
    The QUIET part of each block (its 25th percentile), not its mean.

    For the sub layer, which is a SUSTAINED sound: a kick drum puts plenty of
    energy under 90 Hz too, but only for an instant, and the mean cannot tell a
    bar of kicks from a bar of bass. The floor between the kicks can — in a
    self-test arrangement whose two-bar sub stop keeps its kick, the mean read
    the stop as sub playing.
    """
    index = np.minimum((times / BLOCK_SECONDS).astype(np.int64), count - 1)
    order = np.argsort(index, kind="stable")
    bounds = np.searchsorted(index[order], np.arange(count + 1))
    out = np.zeros(count)
    for b in range(count):
        chunk = series[order[bounds[b]:bounds[b + 1]]]
        out[b] = np.percentile(chunk, share) if chunk.size else 0.0
    return out


def median_smooth(values, width):
    if values.size == 0 or width <= 1:
        return values.copy()
    half = width // 2
    padded = np.pad(values, half, mode="edge")
    return np.median(np.lib.stride_tricks.sliding_window_view(padded, width), axis=1)


# ------------------------------------------------------------------ presence --

def otsu(values):
    """The split of a 1-D population that maximises between-class variance."""
    ordered = np.sort(values)
    n = ordered.size
    if n < 4:
        return float(ordered.mean()) if n else 0.0, 0.0, 0.0
    cumulative = np.cumsum(ordered)
    total = cumulative[-1]
    best, split = -1.0, 1
    for k in range(1, n):
        w0, w1 = k / n, (n - k) / n
        m0 = cumulative[k - 1] / k
        m1 = (total - cumulative[k - 1]) / (n - k)
        between = w0 * w1 * (m0 - m1) ** 2
        if between > best:
            best, split = between, k
    low, high = ordered[:split], ordered[split:]
    return float((low[-1] + high[0]) / 2), float(low.mean()), float(high.mean())


def presence_level(values):
    """The presence series in decades of the track's own 95th percentile, lightly median-smoothed."""
    scale = float(np.percentile(values, 95)) if values.size else 0.0
    if scale <= 0:
        return np.full(values.size, -3.0)
    return np.log10(median_smooth(values / scale, 3) + 1e-3)


def local_drops(values, bar_blocks, drop=LOCAL_DROP_DECADES, context_bars=8, min_bars=1.0):
    """
    WHERE A LAYER FALLS AWAY FROM ITS OWN SURROUNDINGS, not from the song's.

    `presence` splits a layer against the WHOLE song, and on a song that opens
    near silence the split is set by the intro: Love Has a Shape's drums sit at
    -0.25 decades in the groove, its intro at -1.9, and Otsu cuts at -1.12. Its
    two-bar stop before the first chorus (50.17-54.31 s, the hats dark and the
    sub gone) only falls to -1.0, so it never crossed; nor did the breakdown at
    124.66 s, whose drums play in one-bar stutters. Both are dark on the
    spectrogram.

    So each block is also compared with the median of the `context_bars` either
    side of it, and a run at least `drop` decades under that for at least
    `min_bars` is a stop. One bar, not the 1.5 the global split requires,
    because a real two-bar stop READS short here: a riser or the first hats of
    the return fill its second bar (Love Has a Shape's measures 2.5 s of drop
    out of 4.1).
    """
    level = presence_level(values)
    reach = max(2, int(round(context_bars * bar_blocks)))
    padded = np.pad(level, reach, mode="edge")
    context = np.median(np.lib.stride_tricks.sliding_window_view(padded, 2 * reach + 1), axis=1)
    below = level < context - drop
    out = np.zeros(level.size, dtype=bool)
    need = max(2, int(round(min_bars * bar_blocks)))
    for a, b, value in runs_of(below):
        if value and b - a >= need:
            out[a:b] = True
    return out


def presence(values, min_on, min_off=None, separation=0.45, minority=0.04, stops=None):
    """
    ON/OFF PER BLOCK, with a threshold the track chooses for itself.

    Normalised to the track's own 95th percentile and split in the LOG domain,
    because the question is "is this layer playing", and the answer is an
    order-of-magnitude step (hats 0.02 -> 0.24 on Yours to Give) rather than a
    fixed level. A fixed 0.35 missed exactly that entry.

    A layer that is simply ALWAYS there — hats through a whole pop song — has
    one population, and Otsu will still cut it in two (verse hats against
    chorus hats) if asked. So the split is only used when the two classes sit
    at least `separation` decades apart and the smaller holds `minority` of the
    song; otherwise the layer is on everywhere or off everywhere.

    Hysteresis (a band a quarter of the way into each class) keeps a layer
    hovering at the threshold from flickering. An ON run shorter than `min_on`
    or an OFF run shorter than `min_off` blocks is absorbed by its neighbours,
    shortest first. They differ on purpose once the bar is known: a two-bar
    DROP-OUT is a stop the arrangement means (Yours to Give's sub, twice), while
    a two-bar BURST in an empty span is a sting or a fill (its drums at 7.5 s, its
    sub at 27.5 s and at 120.5 s) and made three false sections.


    `stops` (from `local_drops`) are blocks where the layer falls away from its
    own surroundings; they are OFF whatever the global split says, and an OFF
    run made mostly of them is kept however short it is.
    """
    if values.size == 0:
        return np.zeros(0, dtype=bool)
    if float(np.percentile(values, 95)) <= 0:
        return np.zeros(values.size, dtype=bool)
    level = presence_level(values)
    threshold, low_mean, high_mean = otsu(level)
    share_high = float((level > threshold).mean())
    if high_mean - low_mean < separation or min(share_high, 1 - share_high) < minority:
        mask = np.full(values.size, bool(np.median(level) > -1.0))
    else:
        on_at = threshold + 0.25 * (high_mean - threshold)
        off_at = threshold - 0.25 * (threshold - low_mean)
        state = bool(level[0] > threshold)
        mask = np.zeros(values.size, dtype=bool)
        for i, v in enumerate(level):
            if state and v < off_at:
                state = False
            elif not state and v > on_at:
                state = True
            mask[i] = state
    if stops is not None:
        mask = mask & ~stops
    return absorb_short_runs(mask, min_on, min_on if min_off is None else min_off, keep=stops)


def runs_of(mask):
    out, start = [], 0
    for i in range(1, mask.size + 1):
        if i == mask.size or mask[i] != mask[start]:
            out.append([start, i, bool(mask[start])])
            start = i
    return out


def absorb_short_runs(mask, min_on, min_off, keep=None):
    mask = mask.copy()

    def shortest(r):
        if not r[2] and keep is not None and keep[r[0]:r[1]].mean() >= 0.5:
            return 0                                   # a local stop: kept at any length
        return min_on if r[2] else min_off
    while True:
        runs = runs_of(mask)
        if len(runs) <= 1:
            return mask
        # The first and last run may be short: a song can start or end on a
        # layer for a moment, and there is no neighbour on the far side to
        # blame it on.
        inner = [r for r in runs[1:-1] if r[1] - r[0] < shortest(r)]
        edge = [r for r in (runs[0], runs[-1]) if r[1] - r[0] < shortest(r) // 2]
        short = inner + edge
        if not short:
            return mask
        a, b, value = min(short, key=lambda r: r[1] - r[0])
        mask[a:b] = not value


def refine_edge(series, times, near, rising, reach=1.6, context=1.5):
    """
    Where, to the frame, a layer steps up (or down) near a block edge.

    A 0.5 s block plus a three-block median cannot place a change better than
    about half a second, which is a third of a bar at 175 BPM — enough to snap
    to the wrong bar line. So each coarse edge is re-found on the frame series
    as the split point that maximises the before/after difference in mean,
    over `context` seconds either side.
    """
    rate = 1.0 / (times[1] - times[0]) if times.size > 1 else 43.0
    width = max(3, int(context * rate))
    lo = max(width, int(np.searchsorted(times, near - reach)))
    hi = min(series.size - width, int(np.searchsorted(times, near + reach)))
    if hi <= lo:
        return float(near)
    cumulative = np.concatenate([[0.0], np.cumsum(series)])
    candidates = np.arange(lo, hi)
    before = (cumulative[candidates] - cumulative[candidates - width]) / width
    after = (cumulative[candidates + width] - cumulative[candidates]) / width
    step = (after - before) if rising else (before - after)
    return float(times[candidates[int(np.argmax(step))]])


def start_of_fall(linear, times, steepest, share=0.6, back=1.5):
    """
    WHEN A LAYER BEGINS TO LEAVE, not when it has gone.

    The steepest point of a fall sits inside the decay — the last hats' tails,
    a crash — so it lands late: on Yours to Give every falling edge measured
    0.1-0.3 bar after its bar line and the final drums 0.8 bar after it, which
    snapped a whole bar late. Walk back from the steepest point to the last
    moment the layer still held `share` of its level before the fall.
    """
    rate = 1.0 / (times[1] - times[0]) if times.size > 1 else 43.0
    i = int(np.searchsorted(times, steepest))
    pre = linear[max(0, i - int(2.0 * rate)):max(1, i - int(0.5 * rate))]
    if pre.size == 0:
        return float(steepest)
    level = float(np.median(pre)) * share
    for j in range(i, max(0, i - int(back * rate)) - 1, -1):
        if linear[j] >= level:
            return float(times[j])
    return float(steepest)


# --------------------------------------------------------------------- tempo --

def fold(values, times, period, bins):
    phase = np.mod(times / period, 1.0)
    index = np.minimum((phase * bins).astype(np.int64), bins - 1)
    sums = np.bincount(index, weights=values, minlength=bins)
    counts = np.bincount(index, minlength=bins)
    return sums / np.maximum(counts, 1)


def fold_contrast(values, times, bpm, bins=32):
    profile = fold(values, times, 60.0 / bpm, bins)
    smooth = (profile + np.roll(profile, 1) + np.roll(profile, -1)) / 3
    mean = profile.mean()
    return float(smooth.max() / mean) if mean > 0 else 0.0, int(np.argmax(smooth)), bins


def tempo_family(envelope, times):
    """
    The strongest periodicity, by FOLD contrast (not by density).

    A density comb prefers the fastest subdivision the hats play, and on Love
    Has a Shape it returned 174 — three halves of the real 116. A fold scores a
    tempo by how much onset energy lands in its one best phase, which rewards a
    tempo whose beats line up and punishes a 3:2 one whose beats land in three
    places. It is biased the other way (a half-tempo is a subset and folds at
    least as sharply), so this finds the FAMILY and `choose_octave` picks the
    level within it.
    """
    grid = np.arange(BPM_SEARCH[0], BPM_SEARCH[1], 0.25)
    scores = np.array([fold_contrast(envelope, times, bpm)[0] for bpm in grid])
    best = float(grid[int(np.argmax(scores))])
    fine = np.arange(best - 0.4, best + 0.4, 0.01)
    fine_scores = np.array([fold_contrast(envelope, times, bpm, 64)[0] for bpm in fine])
    return float(fine[int(np.argmax(fine_scores))]), float(fine_scores.max())


def backbeat(kick, snare, times, bpm, beat_phase):
    """
    DO THE KICK AND THE SNARE TAKE TURNS AT THIS TEMPO?

    Folded over two beats: kick-heavy on one, snare-heavy on the other, as a
    product of the two normalised differences (positive when they alternate,
    whichever of the two beats the phase estimate called "one"). A backbeat
    is what a person counts. Reported per candidate; it no longer decides the
    octave (see `choose_octave` for why).
    """
    period = 60.0 / bpm
    bins = 64
    a = int(round(beat_phase * bins)) % (2 * bins)
    kick_profile = fold(kick, times, 2 * period, 2 * bins)
    snare_profile = fold(snare, times, 2 * period, 2 * bins)

    def at(profile, j):
        return max(profile[(j + d) % profile.size] for d in (-2, -1, 0, 1, 2))

    ka, kb = at(kick_profile, a), at(kick_profile, a + bins)
    sa, sb = at(snare_profile, a), at(snare_profile, a + bins)
    k = (ka - kb) / (ka + kb + 1e-12)
    s = (sb - sa) / (sa + sb + 1e-12)
    return float(k * s)


# A snare this close to the slower candidate's beat (in beats of it) is ON
# that beat. Measured per 24 s window across the radio shelf and slowed or
# stretched copies of it: pop grooves read 0.00-0.09 in almost every window
# (kick and snare share the beat), Yours to Give's breaks never below 0.14
# (its snare falls between the half-time pulse's beats).
SNARE_ON_BEAT = 0.125
OCTAVE_WINDOW, OCTAVE_HOP = 24.0, 12.0


def snare_offset(kick, snare, times, period, bins=64):
    """
    How far the snare's strongest phase sits from the kick's, in beats of
    `period`, 0..0.5. Folded, so it is a statement about the groove, not
    about any one hit.
    """
    smooth = lambda p: (p + np.roll(p, 1) + np.roll(p, -1)) / 3  # noqa: E731
    k = int(np.argmax(smooth(fold(kick, times, period, bins))))
    s = int(np.argmax(smooth(fold(snare, times, period, bins))))
    return abs(((s - k + bins / 2) % bins) - bins / 2) / bins


def choose_octave(family_bpm, envelope, env_times, kick, snare, times, tag_bpm=None):
    """
    THE LEVEL THE DRUMS ACTUALLY PLAY, with its alternates and a margin.

    Candidates are the fold family's octaves. The choice, in order:

      1. a tag-declared BPM, used ONLY to pick the nearest candidate — never as
         a tempo (Reality Bends' spec says 119; the file runs 124.5-129);
      2. `BPM_WINDOW`: when only one candidate lies inside it, that one
         ("range"). This settles most of the shelf: 116 against 58 and 232;
      3. when two do — 87.5 and 175, or 99 and 198 — ask WHERE THE SNARE SITS
         against the SLOWER one's beat ("snare"). On it (kick and snare share
         a grid: 1-3 and 2-4) the slower one is the beat and the faster is
         subdivision. Between its beats, the slower one is a half-time layer
         over a groove that plays twice as fast — Yours to Give exactly, whose
         snare lands on the faster pulse's 2 and 4.

    It is asked window by window (`OCTAVE_WINDOW`) and the windows VOTE, and
    `margin` is the odds of that vote, (agree + 1) / (disagree + 1), capped at
    10; a range or tag decision is 10. Below 1.2 the octave is a question for
    the artist (§5.6, T11). A song with too few drum windows to vote gets 1.0.

    The first version asked instead whether the slower level had a BACKBEAT
    (kick and snare alternating beat by beat) against a floor of 0.01, and
    that number was mostly noise around zero: Yours to Give's windows spread
    0.14 either side of it, time-stretched copies of the same arrangement
    crossed the floor back and forth (at 1.08x it chose the half-time 94.5),
    and slowed copies of five shelf pop songs to about 86 BPM all chose the
    DOUBLE, where the snare-offset vote gets every one of them right. The
    backbeat is still reported per candidate. Known blind spot, measured: a
    four-on-the-floor kick with loud OFF-BEAT OPEN HATS (Wild Free slowed to
    86) puts the snare band's peak between the beats, and this votes for the
    double with confidence. At the tempos such grooves are played (118-128)
    only one octave lies in the window, so the range decides first.
    """
    candidates = []
    for factor in (0.25, 0.5, 1.0, 2.0, 4.0):
        bpm = family_bpm * factor
        if BPM_SEARCH[0] - 5 <= bpm <= BPM_SEARCH[1] + 30:
            contrast, peak, bins = fold_contrast(envelope, env_times, bpm, 64)
            candidates.append({
                "bpm": round(bpm, 3),
                "backbeat": round(backbeat(kick, snare, times, bpm, peak / bins), 4),
                "foldContrast": round(contrast, 3),
                "inWindow": BPM_WINDOW[0] <= bpm <= BPM_WINDOW[1],
            })
    if not candidates:
        candidates.append({"bpm": round(family_bpm, 3), "backbeat": 0.0, "foldContrast": 0.0, "inWindow": True})

    window = sorted([c for c in candidates if c["inWindow"]], key=lambda c: c["bpm"])
    margin, votes = 10.0, None
    if tag_bpm:
        chosen = min(candidates, key=lambda c: abs(math.log2(c["bpm"] / tag_bpm)))
        decided_by = "tag"
    elif len(window) == 1:
        chosen, decided_by = window[0], "range"
    elif not window:
        chosen = min(candidates, key=lambda c: abs(math.log2(c["bpm"] / 120.0)))
        decided_by = "range"
    else:
        slow, fast = window[0], window[1]
        period = 60.0 / slow["bpm"]
        offsets = []
        start = times[0] if times.size else 0.0
        need = int(0.7 * OCTAVE_WINDOW / (times[1] - times[0])) if times.size > 1 else 1
        while times.size and start + OCTAVE_WINDOW <= times[-1] + 1e-9:
            m = (times >= start) & (times < start + OCTAVE_WINDOW)
            if m.sum() >= need:
                offsets.append(snare_offset(kick[m], snare[m], times[m], period))
            start += OCTAVE_HOP
        whole = snare_offset(kick, snare, times, period) if times.size else 0.0
        slow["snareOffset"] = round(whole, 3)
        if len(offsets) >= 3:
            fast_votes = sum(o >= SNARE_ON_BEAT for o in offsets)
            slow_votes = len(offsets) - fast_votes
            picks_fast = fast_votes > slow_votes if fast_votes != slow_votes else whole >= SNARE_ON_BEAT
            agree, disagree = (fast_votes, slow_votes) if picks_fast else (slow_votes, fast_votes)
            margin = (agree + 1) / (disagree + 1)
            votes = {"slower": slow_votes, "faster": fast_votes}
        else:
            picks_fast, margin = whole >= SNARE_ON_BEAT, 1.0
        chosen = fast if picks_fast else slow
        decided_by = "snare"
    for c in candidates:
        c["chosen"] = c is chosen
    return chosen["bpm"], candidates, round(min(margin, 10.0), 3), decided_by, votes


def track_beats(signal, bpm, kick=None, kick_times=None):
    """
    BEATS FOR A SONG WITH NO ONE TEMPO: `beat_track`'s dynamic programme, at
    the octave THIS file chose.

    The first version was a phase-locked walk (predict one period on, pull
    halfway to the loudest onset within 12% of it), and on five of the nine
    drifting shelf songs it slid onto the OFF-BEAT and stayed there: in a pop
    mix a sixteenth-note hat always sits inside that reach, each step pulled the
    phase a little towards it, and once the walk reached the off-beat the hats
    held it. Measured as kick energy at the beats over kick half a beat later:
    Held in the Light 0.27, Reality Bends 0.23, Mirror of the Infinite 0.18,
    where every steady song reads 3.4-8.7. Every bar line and every snapped
    boundary was then half a beat early.

    `beat_track`'s Ellis programme scores the WHOLE path at once, so one
    sixteenth cannot drag it, and it was already on the kick on Reality Bends
    (4.29). Its one fault on this shelf was choosing the octave, which is not
    asked of it here: its tempo curve is searched within +-25% of the period
    `choose_octave` settled, and that range contains no other octave.

    And the KICK is added to what the programme follows (`kick`, the 30-120 Hz
    flux on `kick_times`). The onset envelope alone is loudest wherever the mix
    is loudest, and a four-on-the-floor groove with open hats on every off-beat
    — the self-test's ramp — put every beat exactly half a beat early, on the
    hats. The kick is the beat a person counts, so it is what the path must
    pass through; the envelope still places the beat where no kick plays.
    """
    coarse = bt.envelope(signal, bt.COARSE_HOP)
    rate = bt.rate_for(bt.COARSE_HOP)
    if coarse.size < rate * 4 or coarse.sum() <= 0:
        return np.zeros(0)
    curve, _windows = bt.local_periods(coarse, rate, bt.COARSE_HOP, 60.0 / bpm)
    weights = coarse
    if kick is not None and kick_times is not None and kick.size:
        on_coarse = np.interp(bt.frame_times(coarse.size, bt.COARSE_HOP), kick_times, kick)
        scale = float(np.percentile(on_coarse, 99))
        if scale > 0:
            weights = coarse / (float(np.percentile(coarse, 99)) + 1e-12) + KICK_PULL * np.minimum(on_coarse / scale, 1.5)
    frames = bt.track(weights, rate, curve)
    if frames.size == 0:
        return np.zeros(0)
    beats = bt.frame_times(coarse.size, bt.COARSE_HOP)[frames]
    return np.asarray(bt.snap(beats, bt.envelope(signal, bt.FINE_HOP), bt.FINE_HOP), dtype=np.float64)


def kick_phase(beats, kick, frame_t, active, window_beats=16):
    """
    ARE THESE BEATS ON THE KICK, window by window?

    Kick-band energy at each beat over the same half a beat later, per
    `window_beats`, over beats in drum spans only. Around 1 is a two-step or a
    half-time groove (Yours to Give reads 1.0-1.1 on its correct grid); well
    under 1 is a beat list sitting on the off-beat, which is the failure
    `track_beats` replaced. Returned so the reading can SAY where its beats
    are not on the kick rather than bury it.
    """
    if beats.size < window_beats:
        return []
    fi = np.clip(np.searchsorted(frame_t, beats), 0, frame_t.size - 1)
    half = np.concatenate([np.diff(beats), [np.median(np.diff(beats))]]) / 2
    hi = np.clip(np.searchsorted(frame_t, beats + half), 0, frame_t.size - 1)
    on = np.array([kick[max(0, i - 2):i + 3].max() for i in fi])
    off = np.array([kick[max(0, i - 2):i + 3].max() for i in hi])
    heard = active[fi]
    out = []
    for a in range(0, beats.size - window_beats + 1, window_beats):
        sel = slice(a, a + window_beats)
        if heard[sel].mean() < 0.75:
            continue
        out.append({"start": round(float(beats[a]), 2), "end": round(float(beats[a + window_beats - 1]), 2),
                    "ratio": round(float(on[sel].mean() / (off[sel].mean() + 1e-12)), 2)})
    return out


def smoothed_worst(residual):
    """Largest residual after a 17-beat median: a grid fails by DRIFT, not by one stray hat."""
    if residual.size == 0:
        return 0.0
    smoothed = np.array([np.median(residual[max(0, i - 8):i + 9]) for i in range(residual.size)])
    return float(np.abs(smoothed).max())


def constant_grid(envelope, times, active, bpm):
    """
    THE BEST CONSTANT GRID, AND HOW FAR THE HEARD BEATS SIT FROM IT.

    The tempo is refined by fold sharpness to a thousandth of a BPM, which the
    whole song supports as a lever and one window never could, then every beat
    in a drum span is found as the envelope peak within a tenth of a beat of
    its grid line, and a straight line is fitted through (index, time) with the
    outliers (a fill, a ghost note) trimmed twice. `worst` is the largest
    residual after smoothing; at or under one frame this IS the song's grid.
    """
    fine = np.arange(bpm * 0.996, bpm * 1.004, 0.002)
    scores = [fold_contrast(envelope[active], times[active], b, 128)[0] for b in fine]
    bpm = float(fine[int(np.argmax(scores))])
    period = 60.0 / bpm
    _c, peak, bins = fold_contrast(envelope[active], times[active], bpm, 128)
    phase = (peak + 0.5) / bins * period
    step = times[1] - times[0]
    first = phase - period * math.floor((phase - times[0]) / period)
    count = int((times[-1] - first) / period) + 1
    index = np.arange(count)
    grid = first + period * index
    observed, used = [], []
    reach = int(0.1 * period / step)
    for k, g in zip(index, grid):
        i = int(round((g - times[0]) / step))
        if not (0 <= i < active.size and active[i]):
            continue
        lo, hi = max(0, i - reach), min(envelope.size, i + reach + 1)
        if hi <= lo or envelope[lo:hi].max() <= 0:
            continue
        observed.append(times[lo + int(np.argmax(envelope[lo:hi]))])
        used.append(k)
    if len(used) < 16:
        return None
    used, observed = np.array(used, dtype=np.float64), np.array(observed)
    keep = np.ones(used.size, dtype=bool)
    for _ in range(2):
        slope, intercept = np.polyfit(used[keep], observed[keep], 1)
        residual = observed - (intercept + slope * used)
        mad = float(np.median(np.abs(residual[keep] - np.median(residual[keep])))) + 1e-4
        keep = np.abs(residual) <= 4 * mad + 0.012
    slope, intercept = np.polyfit(used[keep], observed[keep], 1)
    residual = observed[keep] - (intercept + slope * used[keep])
    return float(slope), float(intercept), smoothed_worst(residual), int(keep.sum())


def window_deviations(envelope, times, active, slope, intercept, window=12.0, hop=6.0):
    """
    Where the beat actually sits, window by window, against a constant grid.

    Each 12 s window of a drum span is folded on the grid's period and the fold
    peak nearest the grid line (within a fifth of a beat) is where the window's
    beat is. Folding a window rather than picking single peaks is what makes
    this honest on a dense mix: a lone argmax near every grid line always finds
    SOMETHING, so beat-by-beat residuals of a wrong grid still median to zero —
    that is how Wild Free, which slides 220 ms against 120 BPM across its
    length, first measured "steady, 7 ms". And a circular mean is no better
    here, because off-beat hats pull its angle half a beat away.
    """
    bins = 64
    reach = int(0.2 * bins)
    centres, deviations, heights = [], [], []
    start = times[0]
    while start + window <= times[-1] + 1e-9:
        m = (times >= start) & (times < start + window) & active
        if m.sum() >= int(0.6 * window / (times[1] - times[0])):
            phase = np.mod((times[m] - intercept) / slope, 1.0)
            index = np.minimum((phase * bins).astype(np.int64), bins - 1)
            sums = np.bincount(index, weights=envelope[m], minlength=bins)
            counts = np.bincount(index, minlength=bins)
            profile = sums / np.maximum(counts, 1)
            around = [(profile[k % bins], k) for k in range(-reach, reach + 1)]
            height, k = max(around)
            if profile.mean() > 0:
                centres.append(start + window / 2)
                deviations.append((k + 0.5) / bins * slope - 0.5 / bins * slope)
                heights.append(height / profile.mean())
        start += hop
    return np.array(centres), np.array(deviations), np.array(heights)


def settle_grid(envelope, times, active, slope, intercept):
    """
    Seat the grid on the windows' own beat and say how far the worst window
    still sits from it. At or under one frame, the song HAS this grid; over it,
    a constant grid is the wrong tool and the beat list is used.

    Only windows that actually lock count (fold peak at least half the song's
    median lock): a drumless or half-time span folds flat and its "deviation"
    is wherever the noise peaked. Measured: Yours to Give's steady 175 sits
    within -16..+27 ms across every locked window.

    Within `FADE_SECONDS` of either end of the drums a window must lock
    harder (`FADE_LOCK` of the median): the drums fading in or out fold weakly
    and wherever the tail happens to peak. That is all that made Held in the
    Light "drifting": +64 and +88 ms in its last two windows, at 0.56 and 0.74
    of its median lock, and within 20 ms everywhere else. Called drifting, it
    was handed a beat list that sat on the off-beat (see `track_beats`) where
    its own constant grid sat on the kick. A strong window at the end still
    counts, so a real ritardando (I Was Always Here, +32/+40 ms at 0.95) still
    fails the grid, and so does a drift in the body of a song (Salt On Glass).
    """
    centres, deviations, heights = window_deviations(envelope, times, active, slope, intercept)
    if centres.size < 3:
        return slope, intercept, None
    heard = times[active] if active.any() else times
    near_end = (centres - heard[0] < FADE_SECONDS) | (heard[-1] - centres < FADE_SECONDS)
    median = float(np.median(heights))
    locked = heights >= np.where(near_end, FADE_LOCK, 0.5) * median
    if locked.sum() < 3:
        return slope, intercept, None
    centre = float(np.median(deviations[locked]))
    return slope, intercept + centre, float(np.abs(deviations[locked] - centre).max())


# ------------------------------------------------------------------- bars ----

def bar_lines(beats, downbeat_index):
    return beats[downbeat_index % 4::4]


def bar_position(t, bars):
    """Fractional bar index of a time, extrapolating past either end."""
    if bars.size < 2:
        return 0.0
    if t <= bars[0]:
        return (t - bars[0]) / (bars[1] - bars[0])
    if t >= bars[-1]:
        return bars.size - 1 + (t - bars[-1]) / (bars[-1] - bars[-2])
    k = int(np.searchsorted(bars, t)) - 1
    return k + (t - bars[k]) / (bars[k + 1] - bars[k])


def choose_downbeat(beats, edges, kick_at_beats):
    """
    WHICH BEAT IS ONE: the phase whose bar lines best explain the changes.

    Arrangements change on downbeats, so the bar lines that most change points
    sit on are the bar lines. On Yours to Give every hand-measured boundary is a
    whole bar from 0.1979 s to within 0.04 of a bar. A kick accent breaks a tie
    and carries a song with too few changes to vote.
    """
    scores = []
    for phase in range(4):
        bars = bar_lines(beats, phase)
        if bars.size < 2 or not edges:
            fit = 0.0
        else:
            fit = float(np.mean([math.exp(-(abs(bar_position(e, bars) - round(bar_position(e, bars))) / 0.12) ** 2)
                                 for e in edges]))
        accent = float(kick_at_beats[phase::4].mean()) if kick_at_beats.size >= 4 else 0.0
        scores.append((fit, accent))
    accents = np.array([s[1] for s in scores])
    accents = accents / accents.max() if accents.max() > 0 else accents
    combined = np.array([s[0] + 0.15 * a for s, a in zip(scores, accents)])
    order = np.argsort(combined)[::-1]
    best, second = combined[order[0]], combined[order[1]]
    confidence = float((best - second) / best) if best > 0 else 0.0
    return int(order[0]), round(confidence, 3), [round(float(c), 3) for c in combined]


# ---------------------------------------------------------------- sections ---

def bar_features(spectrum, frame_t, bars, duration):
    """One feature vector per bar, for the novelty curve."""
    edges = np.concatenate([[0.0], bars, [duration]])
    index = np.clip(np.searchsorted(edges, frame_t, side="right") - 1, 0, edges.size - 2)
    columns = []
    for lo, hi in BANDS.values():
        columns.append(np.log10(band_energy(spectrum, lo, hi) + 1e-9))
    for lo, hi in (BANDS["high"], BANDS["low"]):
        columns.append(np.log10(band_flux(spectrum, lo, hi) + 1e-3))
    columns.append(chroma_frames(spectrum) * 2.0)
    stacked = np.column_stack([c if c.ndim > 1 else c[:, None] for c in columns])
    count = edges.size - 1
    sums = np.zeros((count, stacked.shape[1]))
    np.add.at(sums, index, stacked)
    counts = np.bincount(index, minlength=count)[:, None]
    features = sums / np.maximum(counts, 1)
    features = (features - features.mean(0)) / (features.std(0) + 1e-9)
    return features, edges


def novelty(features, width=8):
    """
    Foote's checkerboard novelty on the bar-by-bar self-similarity matrix: how
    much the `width` bars after each bar line resemble each other and the bars
    before resemble each other, against how much the two sides resemble one
    another. Cosine similarity, so a section is "like itself" whatever its
    level.

    Eight bars, and a self-similarity matrix rather than a difference of means,
    because a pop song's sections are made of repetition rather than of layers
    arriving: on Love Has a Shape every layer plays from 19 s to the end, a
    4-bar difference of means stayed flat (0.1-0.4) across 91-178 s, and this
    finds 139-143 s at 0.89 of its strongest change.

    Normalised on the interior — the song starting and a fade-out are the
    largest changes in most songs and would otherwise set the scale.
    """
    n = features.shape[0]
    unit = features / (np.linalg.norm(features, axis=1, keepdims=True) + 1e-9)
    similarity = unit @ unit.T
    out = np.zeros(n + 1)
    for i in range(2, n - 1):
        w = min(width, i, n - i)
        if w < 2:
            continue
        before = similarity[i - w:i, i - w:i].mean()
        after = similarity[i:i + w, i:i + w].mean()
        across = similarity[i - w:i, i:i + w].mean()
        out[i] = before + after - 2 * across
    edge = min(4, max(1, n // 8))
    interior = out[edge:n + 1 - edge]
    top = interior.max() if interior.size else 0.0
    return np.clip(out / top, 0.0, 1.0) if top > 0 else out


def fuse_boundaries(candidates, bars, duration, min_bars=2, same_way_bars=4):
    """
    CHANGE POINTS -> BAR-LINE BOUNDARIES, each with a confidence.

    Every candidate is snapped to its nearest bar line. Candidates within one
    bar of each other are one boundary, placed on the bar line with the most
    weight behind it. A boundary needs a presence change, or a strong novelty
    peak on its own; weaker novelty only SUPPORTS.

    Then one transition is one boundary. A riser that lifts the hats three bars
    before the drop, or a sub that rings on for three bars after the drums stop,
    are changes in the SAME direction as the boundary they lead into or out of,
    and Yours to Give has one of each (139 before 142.81, 168.6 after 164.75).
    Within `same_way_bars` the stronger same-direction boundary wins.
    Opposite-direction boundaries are exempt, because that is what a stop IS:
    the sub leaves and comes back two bars later, and those are two sections.
    Nothing may be closer than `min_bars`.
    """
    snapped = []
    bar_len = float(np.median(np.diff(bars))) if bars.size > 1 else 2.0
    for c in candidates:
        # The first and last bar are the song starting and ending, not a
        # change inside it; a fade-out is the loudest novelty in most songs.
        # Novelty is also blind for its first and last four bars: the song
        # arriving out of silence and fading into it are the biggest
        # "changes" in most songs (2.9 s on Yours to Give, 4.7 s on Love Has
        # a Shape, both at the top of their curves).
        margin = 4 * bar_len if c["source"] == "novelty" else bar_len
        if c["t"] < margin or c["t"] > duration - margin:
            continue
        position = bar_position(c["t"], bars)
        # A LEAVING layer is still heard after its bar line — its last notes'
        # tails, and a fill that runs over into the next bar. Measured on
        # Yours to Give: all six falling edges land 0.04-0.6 bar AFTER their
        # hand-measured bar line, while rising edges land within +-0.26. So a
        # fall is read a quarter bar earlier before it is rounded. One song's
        # evidence; H15 is where it is confirmed or withdrawn.
        position -= FALL_BIAS_BARS if c.get("direction", 0) < 0 else 0.0
        k = int(round(position))
        if k <= 0 or k >= bars.size:
            continue
        snapped.append({**c, "bar": k, "residual": min(0.5, abs(position - k))})
    snapped.sort(key=lambda c: c["bar"])
    # One cluster per change, and a change has ONE direction: a layer leaving
    # and a layer returning a bar later are a stop, not two readings of one
    # boundary. Novelty has no direction and joins whichever it sits beside.
    clusters = []
    for c in snapped:
        d = c.get("direction", 0)
        home = None
        for cluster in reversed(clusters[-2:]):
            ways = {x.get("direction", 0) for x in cluster} - {0}
            if c["bar"] - cluster[-1]["bar"] <= 1 and (d == 0 or not ways or ways == {d}):
                home = cluster
                break
        if home is None:
            clusters.append([c])
        else:
            home.append(c)
    found = []
    for cluster in clusters:
        weights = {}
        for c in cluster:
            weights[c["bar"]] = weights.get(c["bar"], 0.0) + c["weight"]
        # The bar line is placed by what the LAYERS say; novelty only breaks a
        # tie. A fade-out's novelty peak otherwise pulled Yours to Give's last
        # drum exit a bar late.
        ranked = {k: sum(c["weight"] * (0.3 if c["source"] == "novelty" else 1.0) for c in cluster if c["bar"] == k)
                  for k in weights}
        way = sum(c.get("direction", 0) for c in cluster)
        strong = [c for c in cluster if c["source"] != "novelty" and c["weight"] >= 0.45]
        count = {k: len({c["source"] for c in strong if c["bar"] == k}) for k in {c["bar"] for c in strong}}
        top = max(count.values()) if count else 0
        tied = sorted(k for k, v in count.items() if v == top)
        if way != 0 and len(tied) > 1:
            # Layers arriving over two neighbouring bars, one each: the
            # section starts when the arrangement is COMPLETE, the earlier one
            # being the fill that leads in (Love Has a Shape's hats return at
            # 53.2 s and its sub at 54.29, the chorus). Leaving: when the
            # FIRST layer goes. Where one bar carries more layers it wins
            # outright (the same song's drums and low hits at 19.14, its sub a bar
            # later).
            bar = tied[-1] if way > 0 else tied[0]
        elif way != 0 and len(count) > 1:
            bar = tied[0]
        else:
            bar = max(ranked, key=lambda k: (ranked[k], -min(c["residual"] for c in cluster if c["bar"] == k)))
        layers = sorted({c["source"] for c in cluster if c["source"] != "novelty"})
        nov = max([c["weight"] for c in cluster if c["source"] == "novelty"] or [0.0])
        layer_weight = sum(c["weight"] for c in cluster if c["source"] != "novelty")
        # Enough to stand: most of one layer arriving or leaving, or a smaller
        # change the novelty curve agrees with, or a novelty peak strong enough
        # on its own (a song whose layers never stop still has sections).
        #
        # MONOTONE: a faint layer change beside a strong novelty peak must
        # never count for LESS than the peak alone. The first version asked
        # `not layers and nov >= NOVELTY_ALONE`, so Reality Bends' breakdown at
        # 134.30 s (novelty 0.685, a sub falling to silence under it, weighted
        # 0.10) was refused while the same peak with no layer change at all
        # would have stood.
        if not (layer_weight >= 0.45 or layer_weight + nov >= 1.0 or nov >= NOVELTY_ALONE):
            continue
        direction = sum(c.get("direction", 0) * c["weight"] for c in cluster)
        residual = min(c["residual"] for c in cluster if c["bar"] == bar)
        evidence = 1 - (1 - min(0.85, 0.7 * layer_weight)) * (1 - 0.6 * nov)
        found.append({"bar": bar, "time": float(bars[bar]), "layers": layers, "novelty": round(nov, 3),
                      # Ranked on what the LAYERS say; novelty only breaks ties,
                      # or a riser the novelty curve likes outranks the drop.
                      "weight": layer_weight + 0.3 * nov,
                      "direction": 0 if abs(direction) < 1e-9 else (1 if direction > 0 else -1),
                      "confidence": round(float(evidence * (1 - residual)), 3), "residual": round(float(residual), 3)})
    kept = []
    for b in sorted(found, key=lambda x: -x["weight"]):
        clash = False
        for k in kept:
            gap = abs(k["bar"] - b["bar"])
            same_way = b["direction"] == 0 or k["direction"] == 0 or b["direction"] == k["direction"]
            if gap < min_bars or (same_way and gap < same_way_bars):
                clash = True
                break
        if not clash:
            kept.append(b)
    kept.sort(key=lambda x: x["bar"])
    # A boundary so close to either end of the song that it would leave less
    # than a bar is not a section.
    return [k for k in kept if bar_len <= k["time"] <= duration - bar_len]


# --------------------------------------------------------------- descriptors -

MAJOR = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88])
MINOR = np.array([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17])
NOTES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
_CHROMA = {}


def chroma_frames(spectrum):
    """
    12 pitch classes per frame from 110 Hz-3.5 kHz, each frame summing to 1.

    Each FFT bin's energy is SHARED between the two nearest pitch classes by
    its exact fractional pitch. Assigning each bin wholly to its nearest class
    is the textbook shortcut and it is wrong at this resolution: a bin is 10.8
    Hz wide, wider than a semitone below ~180 Hz, so the low bins land on D, F
    and A and skip the notes between — and the first version of this called
    four different shelf songs D minor.
    """
    if "map" not in _CHROMA:
        valid = (FREQS >= 110.0) & (FREQS <= 3520.0)
        weight = np.zeros((FREQS.size, 12))
        pitch = 12 * np.log2(FREQS[valid] / 440.0) + 69.0
        low = np.floor(pitch).astype(int)
        frac = pitch - low
        rows = np.flatnonzero(valid)
        weight[rows, low % 12] += 1 - frac
        weight[rows, (low + 1) % 12] += frac
        # Every pitch class gets the same total weight. Bins crowd together
        # with frequency and the range's ends do not fall on octave lines, so
        # without this a flat noise floor alone leans towards whichever classes
        # own the most bins — which is how the second version called 21 of 25
        # songs F minor.
        _CHROMA["map"] = weight / weight.sum(axis=0, keepdims=True)
    chroma = spectrum.astype(np.float64) @ _CHROMA["map"]
    return chroma / (chroma.sum(axis=1, keepdims=True) + 1e-12)


def key_of(spectrum):
    """
    Krumhansl-Schmuckler over the whole song's energy-weighted chroma.

    `confidence` is the best key's correlation and `margin` how far it beats the
    best key that is not it or its relative (a relative major/minor pair shares
    every note, and calling that a close race would be reporting the method's
    blind spot as doubt about the song).
    """
    weights = np.sqrt((spectrum.astype(np.float64) ** 2).sum(axis=1))
    chroma = (chroma_frames(spectrum) * weights[:, None]).sum(axis=0)
    if chroma.sum() <= 0:
        return None
    rows = []
    for tonic in range(12):
        for mode, profile in (("major", MAJOR), ("minor", MINOR)):
            r = float(np.corrcoef(chroma, np.roll(profile, tonic))[0, 1])
            rows.append((r, tonic, mode))
    rows.sort(reverse=True)
    r, tonic, mode = rows[0]
    relative = (tonic + (9 if mode == "major" else 3)) % 12
    rival = next(x for x in rows[1:] if not (x[1] == relative and x[2] != mode))
    # The runner-up is reported, not just its distance: an independent
    # estimator disagreed with this one on 11 of the 25 shelf songs, seven of
    # them by a FIFTH (Yours to Give: F major against Bb major), which is the
    # key finder's classic confusion and exactly what the runner-up names.
    return {"key": NOTES[tonic], "mode": mode, "confidence": round(r, 3), "margin": round(r - rival[0], 3),
            "alternate": {"key": NOTES[rival[1]], "mode": rival[2]}}


def harmonic_percussive_ratio(spectrum, width=17):
    """
    Energy the harmonic mask keeps against the percussive mask (Fitzgerald's
    median filtering), on a coarse copy of the spectrogram so a five-minute
    song does not need gigabytes of sliding windows.
    """
    coarse = spectrum[::2, :464].astype(np.float32)             # 46 ms x 0-5 kHz
    if coarse.shape[0] < width * 2:
        return None
    half = width // 2
    harmonic_energy = percussive_energy = 0.0
    padded_t = np.pad(coarse, ((half, half), (0, 0)), mode="edge")
    for start in range(0, coarse.shape[0], 512):
        stop = min(coarse.shape[0], start + 512)
        block = coarse[start:stop]
        h = np.median(np.lib.stride_tricks.sliding_window_view(padded_t[start:stop + 2 * half], width, axis=0), axis=-1)
        padded_f = np.pad(block, ((0, 0), (half, half)), mode="edge")
        p = np.median(np.lib.stride_tricks.sliding_window_view(padded_f, width, axis=1), axis=-1)
        mask = h ** 2 / (h ** 2 + p ** 2 + 1e-12)
        power = block.astype(np.float64) ** 2
        harmonic_energy += float((power * mask).sum())
        percussive_energy += float((power * (1 - mask)).sum())
    return round(harmonic_energy / percussive_energy, 3) if percussive_energy > 0 else None


def stereo_width(path):
    """Side over mid RMS (0 is mono) and the L/R correlation, from an 11 kHz stereo decode."""
    command = [bt.ffmpeg_exe(), "-hide_banner", "-loglevel", "error", "-i", path, "-map", "0:a:0",
               "-ac", "2", "-ar", "11025", "-f", "f32le", "-acodec", "pcm_f32le", "-"]
    done = subprocess.run(command, capture_output=True)
    if done.returncode != 0 or not done.stdout:
        return None, None
    pcm = np.frombuffer(done.stdout, dtype=np.float32).astype(np.float64)
    if pcm.size < 4:
        return None, None
    left, right = pcm[0::2], pcm[1::2]
    mid, side = (left + right) / 2, (left - right) / 2
    mid_rms = math.sqrt(float((mid ** 2).mean()))
    width = math.sqrt(float((side ** 2).mean())) / mid_rms if mid_rms > 0 else 0.0
    denominator = math.sqrt(float((left ** 2).sum() * (right ** 2).sum()))
    correlation = float((left * right).sum() / denominator) if denominator > 0 else 1.0
    return round(width, 3), round(correlation, 3)


# ----------------------------------------------------------------------- tag -

SECTION_WORD = re.compile(
    r"^(intro|verse|pre[- ]?chorus|post[- ]?chorus|chorus|hook|refrain|bridge|breakdown|break|build|"
    r"drop|interlude|instrumental|solo|outro|coda|end|ending|final|tag|vamp|rap|spoken|part|section|"
    r"movement|p\s?\d+)\b",
    re.IGNORECASE,
)
HEADER_WORD_REACH = 3


def is_header(text):
    """
    A section word among the first `HEADER_WORD_REACH` words, and no sentence
    before the first separator: "[Verse 1]", "[P3 Relay Starts | 12 bars]",
    "[Intro – female whisper]" and "[Extended Bridge / Outro (repeated,
    layered, hypnotic)]" are headers; "[Instrumental. Slow steel phrase rides
    over fast drums.]" is a note on the section it sits in, although it starts
    with a section word.

    Not only the FIRST word: Pulse of the Universe's "[Extended Bridge /
    Outro ...]" was read as a note, its four lines were filed under Verse 2,
    and the aligner put "Verse 2" on the song's last five seconds at its
    highest match score of the song.
    """
    head = re.split(r"\s[|–—-]\s|\||:", text, maxsplit=1)[0]
    if "." in head:
        return False
    words = re.findall(r"[A-Za-z]+\s?\d+|[A-Za-z]+(?:[- ]chorus)?", head)[:HEADER_WORD_REACH]
    return any(SECTION_WORD.match(word) for word in words)


def ffmetadata(path):
    """
    ffmpeg's own metadata dump, unescaped: `\\;`, `\\=`, `\\#`, `\\\\`, and a
    trailing backslash for a newline inside a value.
    """
    command = [bt.ffmpeg_exe(), "-hide_banner", "-loglevel", "error", "-i", path, "-f", "ffmetadata", "-"]
    done = subprocess.run(command, capture_output=True)
    if done.returncode != 0:
        return {}
    return parse_ffmetadata(done.stdout.decode("utf-8", "replace"))


def parse_ffmetadata(text):
    values, key, buffer = {}, None, []
    for raw in text.split("\n"):
        if key is None:
            if not raw or raw.startswith(";") or raw.startswith("#") or raw.startswith("["):
                continue
            match = re.match(r"((?:[^=\\]|\\.)*)=(.*)$", raw)
            if not match:
                continue
            key, rest = _unescape(match.group(1)).lower(), match.group(2)
        else:
            rest = raw
        continued = rest.endswith("\\") and not rest.endswith("\\\\")
        buffer.append(_unescape(rest[:-1] if continued else rest))
        if not continued:
            values[key] = "\n".join(buffer)
            key, buffer = None, []
    if key is not None:
        values[key] = "\n".join(buffer)
    return values


def _unescape(value):
    return re.sub(r"\\(.)", r"\1", value)


def synchsafe(data):
    return (data[0] << 21) | (data[1] << 14) | (data[2] << 7) | data[3]


def id3_lyrics(path_or_bytes):
    """
    THE FALLBACK: USLT read straight out of an ID3v2 header.

    ID3v2.4 frame sizes are SYNCHSAFE (seven bits per byte) and v2.3 sizes are
    plain big-endian; reading a v2.4 size as v2.3 walks off the frame. Used only
    when ffmpeg's metadata carries no lyrics key.
    """
    if isinstance(path_or_bytes, (bytes, bytearray)):
        data = bytes(path_or_bytes)
    else:
        with open(path_or_bytes, "rb") as handle:
            data = handle.read(4_000_000)
    if len(data) < 10 or data[:3] != b"ID3":
        return None
    version, flags = data[3], data[5]
    end = 10 + synchsafe(data[6:10])
    position = 10
    if flags & 0x40:
        position += synchsafe(data[10:14]) if version == 4 else struct.unpack(">I", data[10:14])[0] + 4
    while position + 10 <= min(end, len(data)):
        frame_id = data[position:position + 4]
        if frame_id == b"\0\0\0\0" or not frame_id.isalnum():
            break
        size = synchsafe(data[position + 4:position + 8]) if version == 4 \
            else struct.unpack(">I", data[position + 4:position + 8])[0]
        body = data[position + 10:position + 10 + size]
        position += 10 + size
        if frame_id != b"USLT" or len(body) < 5:
            continue
        encoding, rest = body[0], body[4:]
        if encoding in (1, 2):
            i = 0
            while i + 1 < len(rest) and rest[i:i + 2] != b"\0\0":
                i += 2
            # A terminating NUL is allowed and some writers add one (Suno does,
            # on Yours to Give); it is not part of the last lyric line.
            return rest[i + 2:].decode("utf-16" if encoding == 1 else "utf-16-be", "replace").rstrip("\x00")
        i = rest.find(b"\0")
        return rest[i + 1:].decode("utf-8" if encoding == 3 else "latin-1", "replace").rstrip("\x00")
    return None


def read_tag(path):
    meta = ffmetadata(path)
    key = next((k for k in meta if re.fullmatch(r"(lyrics(-[a-z]{2,3})?|unsyncedlyrics|uslt)", k)), None)
    text, source = (meta[key], "ffmetadata") if key else (None, None)
    if text is None:
        try:
            text = id3_lyrics(path)
        except OSError:
            text = None
        if text is not None:
            source, key = "id3", "USLT"
    return parse_tag(text, source, key)


def parse_tag(text, source=None, key=None):
    """
    Bracketed headers and their lyric lines, as the artist wrote them.

    A bracketed line is a HEADER when it starts with a section word ("Verse 1",
    "Chorus", "P3 Relay Starts"), and a NOTE on the current section when it
    does not ("[Sub and steel only.]", "[104 BPM. B minor.]"). A bracket with
    words after it on the same line ("[Female] Yours to give...") is a sung
    line with a voice cue and stays a lyric.
    """
    if not text or not text.strip():
        return {"present": False, "source": source, "key": key, "sections": [], "preamble": [],
                "declaredBpm": None, "declaredBars": None}
    sections, preamble = [], []
    for line in (raw.strip() for raw in text.replace("\r", "").split("\n")):
        if not line:
            continue
        bracket = re.fullmatch(r"\[(.+)\]", line)
        if bracket and is_header(bracket.group(1)):
            header = bracket.group(1).strip()
            bars = re.search(r"\b(\d{1,3})\s*bars?\b", header, re.IGNORECASE)
            sections.append({"header": header, "notes": [], "lyrics": [],
                             "declaredBars": int(bars.group(1)) if bars else None})
        elif bracket:
            (sections[-1]["notes"] if sections else preamble).append(bracket.group(1).strip())
        elif sections:
            sections[-1]["lyrics"].append(line)
        else:
            preamble.append(line)
    bpm = re.search(r"\b(\d{2,3}(?:\.\d+)?)\s*bpm\b", text, re.IGNORECASE)
    seen, declared = set(), 0
    for s in sections:
        if s["declaredBars"] and s["header"] not in seen:
            seen.add(s["header"])
            declared += s["declaredBars"]
    return {"present": True, "source": source, "key": key, "sections": sections, "preamble": preamble,
            "declaredBpm": float(bpm.group(1)) if bpm else None, "declaredBars": declared or None}


LOW_WORDS = re.compile(r"\b(intro|outro|bridge|breakdown|break|interlude|soft|quiet|whisper|ambient|"
                       r"drums vanish|drums leave|fast drums leave|no drums|strip|stripped|calm|still)\b", re.I)
HIGH_WORDS = re.compile(r"\b(chorus|drop|hook|full|final|bigger|release|peak|climax|anthem|"
                        r"enters|fast water|full relay|relay starts)\b", re.I)
DRUMLESS_WORDS = re.compile(r"\b(drums vanish|drums leave|no drums|drumless|a cappella|acapella|ambient)\b", re.I)


def expected_level(tag_section):
    text = " ".join([tag_section["header"]] + tag_section["notes"])
    if DRUMLESS_WORDS.search(text) or LOW_WORDS.search(text):
        return 0.15
    if HIGH_WORDS.search(text):
        return 0.85
    return 0.5


def align_tag(tag_sections, sections, bar_seconds):
    """
    THE TAG'S PHASES, LAID IN ORDER OVER THE MEASURED SECTIONS — as suggestions.

    A monotone alignment: each tag phase covers a run of one or more measured
    sections, a measured section may stay unlabelled (Suno adds intros the tag
    never mentions), and a tag phase may go unused (Yours to Give's tag repeats
    P7-P9 after the song has ended). The match score of an assignment is how
    well the phase's words fit what was measured — energy expected from the
    header ("Chorus", "Drums vanish") against the run's energy, drums expected
    absent against drums measured, and a declared bar count against the bars —
    and it stays a SUGGESTION: below 0.5 the section is named by its layers.
    """
    n, m = len(tag_sections), len(sections)
    if n == 0 or m == 0:
        return [None] * m
    skip_tag, skip_section = 0.55, 0.45
    INF = float("inf")
    cost = np.full((n + 1, m + 1), INF)
    back = {}
    cost[0][0] = 0.0

    def match(i, j, k):
        tag = tag_sections[i]
        run = sections[j:k]
        seconds = sum(s["end"] - s["start"] for s in run)
        energy = sum(s["energy"] * (s["end"] - s["start"]) for s in run) / max(seconds, 1e-9)
        score = 1 - abs(expected_level(tag) - energy)
        text = " ".join([tag["header"]] + tag["notes"])
        drums = sum((s["end"] - s["start"]) for s in run if s["layers"]["drums"]) / max(seconds, 1e-9)
        if DRUMLESS_WORDS.search(text):
            score = 0.5 * score + 0.5 * (1 - drums)
        if tag.get("declaredBars") and bar_seconds:
            bars = seconds / bar_seconds
            score = 0.6 * score + 0.4 * math.exp(-abs(math.log(max(bars, 0.5) / tag["declaredBars"])) * 2)
        # A phase stretched over many measured sections is a weaker claim.
        return max(0.0, min(1.0, score - 0.04 * (len(run) - 1)))

    for i in range(n + 1):
        for j in range(m + 1):
            here = cost[i][j]
            if here == INF:
                continue
            if i < n and here + skip_tag < cost[i + 1][j]:
                cost[i + 1][j], back[(i + 1, j)] = here + skip_tag, ("skip-tag", i, j)
            if j < m and here + skip_section < cost[i][j + 1]:
                cost[i][j + 1], back[(i, j + 1)] = here + skip_section, ("skip-section", i, j)
            if i < n:
                for k in range(j + 1, min(m, j + 6) + 1):
                    score = match(i, j, k)
                    total = here + (1 - score)
                    if total < cost[i + 1][k]:
                        cost[i + 1][k], back[(i + 1, k)] = total, ("match", i, j, k, score)
    out = [None] * m
    state = (n, m)
    while state != (0, 0):
        step = back[state]
        if step[0] == "match":
            _, i, j, k, score = step
            for index in range(j, k):
                out[index] = {"tagSection": i, "label": tag_sections[i]["header"], "match": round(score, 3),
                              "first": index == j}
            state = (i, j)
        else:
            state = (step[1], step[2])
    return out


# ------------------------------------------------------------------- reading -

def read_song(path):
    """Read a file: decode it, read its tag and its stereo image, then `analyse`."""
    signal = bt.decode(path)
    result = analyse(signal, read_tag(path), stereo=stereo_width(path))
    return {"file": path, **result}


def analyse(signal, tag, stereo=(None, None)):
    """Samples in (mono, SAMPLE_RATE), a reading out. Raises ValueError if it refuses."""
    duration = signal.size / SAMPLE_RATE
    if duration < 8.0:
        raise ValueError("too short to read (need about 8 seconds)")
    if float(np.abs(signal).max()) < 1e-4:
        raise ValueError("this audio is silent")

    spectrum = stft_magnitude(signal)
    frame_t = frame_centres(spectrum.shape[0])
    block_count = int(math.ceil(duration / BLOCK_SECONDS))

    flux = {name: band_flux(spectrum, *BANDS[name]) for name in ("low", "high")}
    energy = {name: band_energy(spectrum, *band) for name, band in BANDS.items()}
    rms = np.sqrt((spectrum.astype(np.float64) ** 2).sum(axis=1) / (FRAME * FRAME / 2))

    presence_series = {"high": presence_flux(spectrum, *BANDS["high"]), "low": presence_flux(spectrum, *BANDS["low"])}
    blocks = {
        "high": to_blocks(presence_series["high"], frame_t, block_count),
        "low": to_blocks(presence_series["low"], frame_t, block_count),
        "sub": block_floor(energy["sub"], frame_t, block_count),
    }
    # Pass one, before the bar is known: seconds. Only the drum spans are used
    # from it, to decide where the tempo may be measured.
    min_blocks = int(round(MIN_RUN_SECONDS / BLOCK_SECONDS))
    drum_blocks = presence(blocks["high"], min_blocks)

    # ---- tempo, from the drum spans only
    envelope = bt.envelope(signal, 256)
    env_t = bt.frame_times(envelope.size, 256)
    env_active = drum_blocks[np.clip((env_t / BLOCK_SECONDS).astype(np.int64), 0, block_count - 1)]
    if env_active.sum() * 256 / SAMPLE_RATE < 15.0:
        env_active = np.ones(envelope.size, dtype=bool)       # an ambient song: every span votes
    fold_env, fold_t = envelope[env_active], env_t[env_active]
    if fold_env.sum() <= 0:
        raise ValueError("no onsets in this audio")
    family, contrast = tempo_family(fold_env, fold_t)

    frame_active = drum_blocks[np.clip((frame_t / BLOCK_SECONDS).astype(np.int64), 0, block_count - 1)]
    if frame_active.sum() < 100:
        frame_active = np.ones(frame_t.size, dtype=bool)
    kick = band_flux(spectrum, *KICK_BAND)[frame_active]
    snare = band_flux(spectrum, *SNARE_BAND)[frame_active]

    bpm, candidates, margin, decided_by, octave_votes = choose_octave(
        family, fold_env, fold_t, kick, snare, frame_t[frame_active], tag_bpm=tag.get("declaredBpm"))

    # ---- beats
    grid = constant_grid(envelope, env_t, env_active, bpm)
    steady, worst = False, None
    if grid:
        slope, intercept, _beatwise, _used = grid
        slope, intercept, worst = settle_grid(envelope, env_t, env_active, slope, intercept)
        steady = worst is not None and worst <= FRAME_SECONDS_24 and slope > 0
    if steady:
        bpm = 60.0 / slope
        first = intercept % slope
        count = int((duration - first) / slope) + 1
        beats = first + slope * np.arange(min(count, MAX_BEATS))
    else:
        # No constant grid fits to a frame: follow the beat instead (§8bt —
        # eleven of twenty-four shelf tracks drift).
        beats = track_beats(signal, bpm, presence_flux(spectrum, *KICK_BAND), frame_t)
        heard = env_active[np.clip(np.searchsorted(env_t, beats), 0, env_t.size - 1)] if beats.size else beats
        if beats.size >= 8 and heard.sum() >= 8:
            k = np.arange(beats.size, dtype=np.float64)
            slope, intercept = np.polyfit(k[heard], beats[heard], 1)
            worst = smoothed_worst(beats[heard] - (intercept + slope * k[heard]))
    beats = beats[(beats >= 0) & (beats <= duration)]
    if beats.size < 8:
        raise ValueError("no beat could be laid through this audio")

    # ---- are the beats on the kick? Said, not assumed (see `kick_phase`).
    kick_linear = presence_flux(spectrum, *KICK_BAND)
    frame_heard = drum_blocks[np.clip((frame_t / BLOCK_SECONDS).astype(np.int64), 0, block_count - 1)]
    off_kick = [w for w in kick_phase(beats, kick_linear, frame_t, frame_heard) if w["ratio"] < OFF_KICK_RATIO]

    # ---- presence, pass two: in bars
    beat_seconds = float(np.median(np.diff(beats)))
    bar_blocks = 4 * beat_seconds / BLOCK_SECONDS
    min_on, min_off = int(round(4 * bar_blocks)), int(round(1.5 * bar_blocks))
    layer_masks = {
        # Only the drums are also read against their surroundings: the sub
        # already falls to its floor when it stops (Otsu finds those), and a
        # bass line's rests would read as stops.
        "drums": presence(blocks["high"], min_on, min_off, stops=local_drops(blocks["high"], bar_blocks)),
        # 90-250 Hz TRANSIENTS. First called "kick", and it reported a kick in
        # Yours to Give's drumless 118-142 s, where the 30-120 Hz kick band
        # falls to a fifth of the groove's and the 90-250 Hz hits are bass
        # notes. "lowHits" says what is measured.
        "lowHits": presence(blocks["low"], min_on, min_off),
        "sub": presence(blocks["sub"], min_on, min_off),
    }
    # Frame-level series each layer's edges are refined on (log, 0.2 s smooth).
    smooth = np.ones(9) / 9
    refine_series = {
        "drums": np.log10(np.convolve(presence_series["high"], smooth, mode="same") + 1e-6),
        "lowHits": np.log10(np.convolve(presence_series["low"], smooth, mode="same") + 1e-6),
        "sub": np.convolve(np.log10(energy["sub"] + 1e-9), smooth, mode="same"),
    }
    smooth_fall = np.ones(15) / 15                         # 0.35 s: over the hats' own alternation
    linear_series = {
        "drums": np.convolve(presence_series["high"], smooth_fall, mode="same"),
        "lowHits": np.convolve(presence_series["low"], smooth_fall, mode="same"),
        "sub": np.convolve(energy["sub"], smooth_fall, mode="same"),
    }
    source_block = {"drums": "high", "lowHits": "low", "sub": "sub"}
    edges = []
    for name, mask in layer_masks.items():
        series = blocks[source_block[name]]
        level = np.minimum(median_smooth(series / (np.percentile(series, 95) + 1e-12), 3), 1.5)
        reach = max(2, int(round(bar_blocks)))
        for a, _b, value in runs_of(mask)[1:]:
            step = abs(float(level[a:a + reach].mean() - level[max(0, a - reach):a].mean()))
            t = refine_edge(refine_series[name], frame_t, a * BLOCK_SECONDS, rising=value)
            if not value:
                t = start_of_fall(linear_series[name], frame_t, t)
            edges.append({"t": t, "source": name, "rising": value, "step": round(step, 3)})

    # ---- downbeat
    kick_frames = band_flux(spectrum, *KICK_BAND)
    beat_frames = np.clip(np.searchsorted(frame_t, beats), 0, frame_t.size - 1)
    kick_at = np.array([kick_frames[max(0, f - 2):f + 3].max() for f in beat_frames])
    downbeat, downbeat_confidence, phase_scores = choose_downbeat(beats, [e["t"] for e in edges], kick_at)
    bars = bar_lines(beats, downbeat)
    bar_seconds = float(np.median(np.diff(bars))) if bars.size > 1 else 4 * 60.0 / bpm

    # ---- boundaries
    features, _bar_edges = bar_features(spectrum, frame_t, bars, duration)
    nov = novelty(features)
    # A presence change counts in proportion to how much of the layer arrives
    # or leaves: 0.4 of its 95th-percentile level counts fully. The low hits
    # layer counts for less because bass notes live in it too.
    #
    # Linear against the song's own 95th percentile, and deliberately not in
    # decades: scoring every edge by its drop in decades (review, 2026-09-24)
    # made every presence change a full-weight boundary and took Yours to Give
    # from 12/12 to 10/12 with five spurious — a riser three bars before the
    # drop, a quiet drum sting inside a drumless stretch, the sub ringing on
    # after the drums stop. Those are quiet next to the song and this keeps
    # them small. Love Has a Shape's quiet drum stop at 50.17 s (0.415 here)
    # stands because the sub leaving a bar earlier is the SAME change
    # (`fuse_boundaries` clusters same-direction changes).
    weight = {"drums": 1.0, "lowHits": 0.7, "sub": 1.0}
    candidates_t = [{"t": e["t"], "source": e["source"], "direction": 1 if e["rising"] else -1,
                     "weight": weight[e["source"]] * min(1.0, e["step"] / 0.4)} for e in edges]
    peaks = [i for i in range(1, nov.size - 1) if nov[i] >= nov[i - 1] and nov[i] >= nov[i + 1] and nov[i] >= 0.35]
    # bar_features' row i is the span from edges[i] (row 0 is before the first
    # bar line), so novelty index i sits on bars[i - 1].
    for i in peaks:
        if 1 <= i <= bars.size:
            candidates_t.append({"t": float(bars[i - 1]), "source": "novelty", "weight": float(nov[i])})
    boundaries = fuse_boundaries(candidates_t, bars, duration)

    # ---- sections
    starts = [0.0] + [b["time"] for b in boundaries]
    ends = [b["time"] for b in boundaries] + [duration]
    onset_density = flux["high"] + flux["low"]
    sections = []
    for index, (start, end) in enumerate(zip(starts, ends)):
        in_blocks = slice(int(start / BLOCK_SECONDS), max(int(start / BLOCK_SECONDS) + 1, int(end / BLOCK_SECONDS)))
        frames = (frame_t >= start) & (frame_t < end)
        layers = {name: bool(mask[in_blocks].mean() >= 0.5) for name, mask in layer_masks.items()}
        coverage = {name: round(float(mask[in_blocks].mean()), 3) for name, mask in layer_masks.items()}
        level = float(np.mean(rms[frames] ** 2)) if frames.any() else 0.0
        sections.append({
            "index": index,
            "start": round(start, 4),
            "end": round(end, 4),
            "startBar": round(bar_position(start, bars), 2),
            "bars": round(bar_position(end, bars) - bar_position(start, bars), 2),
            "confidence": 1.0 if index == 0 else boundaries[index - 1]["confidence"],
            "boundary": None if index == 0 else {k: boundaries[index - 1][k]
                                                  for k in ("layers", "novelty", "residual")},
            "layers": layers,
            "layerCoverage": coverage,
            "loudnessDb": round(10 * math.log10(level + 1e-12), 2),
            "_density": float(onset_density[frames].mean()) if frames.any() else 0.0,
        })
    loud = np.array([s["loudnessDb"] for s in sections])
    dens = np.array([s.pop("_density") for s in sections])
    span = lambda a: (a - a.min()) / (a.max() - a.min()) if a.max() > a.min() else np.full(a.size, 0.5)  # noqa: E731
    energy_score = 0.6 * span(loud) + 0.4 * span(dens)
    order = np.argsort(-energy_score)
    for rank, i in enumerate(order):
        sections[i]["energyRank"] = rank + 1
    for s, e in zip(sections, energy_score):
        s["energy"] = round(float(e), 3)
        s["energyLevel"] = "low" if e < 0.25 else "medium" if e < 0.55 else "high" if e < 0.85 else "peak"
    for previous, section in zip(sections, sections[1:]):
        changes = []
        for name, words in (("drums", ("drums enter", "drums leave")), ("lowHits", ("low hits enter", "low hits leave")),
                            ("sub", ("sub enters", "sub drops out"))):
            if section["layers"][name] != previous["layers"][name]:
                changes.append(words[0] if section["layers"][name] else words[1])
        section["changes"] = changes
    sections[0]["changes"] = []

    alignment = align_tag(tag["sections"], sections, bar_seconds) if tag["present"] else [None] * len(sections)
    for section, suggestion in zip(sections, alignment):
        if suggestion:
            section["suggestedLabel"] = suggestion["label"]
            section["labelMatch"] = suggestion["match"]
            section["tagSection"] = suggestion["tagSection"]

    # ---- whole-song descriptors
    key = key_of(spectrum)
    weights = (spectrum.astype(np.float64) ** 2).sum(axis=1)
    centroid = float(((spectrum.astype(np.float64) ** 2) @ FREQS).sum() / weights.sum()) if weights.sum() > 0 else 0.0
    width, correlation = stereo

    warnings = []
    if tag.get("declaredBars"):
        measured_bars = bar_position(duration, bars) - bar_position(0.0, bars)
        if abs(tag["declaredBars"] - measured_bars) / measured_bars > 0.03:
            warnings.append(f"the tag declares {tag['declaredBars']} bars; the file has {measured_bars:.1f}")
    if tag.get("declaredBpm") and abs(tag["declaredBpm"] - bpm) / bpm > 0.03:
        warnings.append(f"the tag declares {tag['declaredBpm']:g} BPM; the file runs {bpm:.2f} "
                        "(the tag only chose the octave)")
    if margin < 1.2:
        warnings.append(f"the tempo octave is not decided by the audio (margin {margin:.2f}); choose it by ear")
    if off_kick:
        spans = ", ".join(f"{w['start']:.0f}-{w['end']:.0f} s" for w in off_kick[:4])
        warnings.append(f"the beats sit off the kick in {spans}{' and more' if len(off_kick) > 4 else ''}; "
                        "check the beat by ear before cutting to it")

    inferred_spans = []
    for a, b, value in runs_of(~drum_blocks):
        if value:
            inferred_spans.append({"start": round(a * BLOCK_SECONDS, 2), "end": round(min(b * BLOCK_SECONDS, duration), 2)})

    return {
        "ok": True,
        "version": READER_VERSION,
        "seconds": round(duration, 3),
        "tempo": {
            "bpm": round(bpm, 3),
            "steady": bool(steady),
            "worstGridErrorSeconds": None if worst is None else round(worst, 4),
            "margin": margin,
            "decidedBy": decided_by,
            "family": round(family, 3),
            "foldContrast": round(contrast, 3),
            "octaveCandidates": candidates,
            "octaveVotes": octave_votes,
            "tagBpm": tag.get("declaredBpm"),
        },
        "grid": {"bpm": round(bpm, 4), "offsetSeconds": round(float(beats[0]), 4)} if steady else None,
        "offsetSeconds": round(float(beats[0]), 4),
        "barSeconds": round(bar_seconds, 4),
        "beatsPerBar": 4,
        "downbeat": {"beatIndex": downbeat, "seconds": round(float(bars[0]), 4) if bars.size else None,
                     "confidence": downbeat_confidence, "phaseScores": phase_scores},
        "beats": [round(float(b), 4) for b in beats],
        "inferredSpans": inferred_spans,
        "sections": sections,
        "layers": {
            "hopSeconds": BLOCK_SECONDS,
            "runs": {name: [[round(a * BLOCK_SECONDS, 2), round(min(b * BLOCK_SECONDS, duration), 2)]
                            for a, b, value in runs_of(mask) if value]
                     for name, mask in layer_masks.items()},
            "edges": [{"t": round(e["t"], 3), "layer": e["source"], "rising": e["rising"], "step": e["step"]} for e in edges],
        },
        "descriptors": {
            "key": key["key"] if key else None,
            "mode": key["mode"] if key else None,
            "keyConfidence": key["confidence"] if key else None,
            "keyMargin": key["margin"] if key else None,
            "keyAlternate": key["alternate"] if key else None,
            "spectralCentroidHz": round(centroid, 1),
            "hpr": harmonic_percussive_ratio(spectrum),
            "stereoWidth": width,
            "stereoCorrelation": correlation,
            "loudnessDbfs": round(10 * math.log10(float(np.mean(rms ** 2)) + 1e-12), 2),
            "vocals": "not measured",
        },
        "tag": tag,
        "warnings": warnings,
    }


# ------------------------------------------------------------------ selftest --

def _band_noise(length, lo, hi, seed):
    rng = np.random.default_rng(seed)
    noise = rng.standard_normal(length)
    spectrum = np.fft.rfft(noise)
    f = np.fft.rfftfreq(length, 1.0 / SAMPLE_RATE)
    spectrum[(f < lo) | (f > hi)] = 0
    out = np.fft.irfft(spectrum, length)
    return out / (np.abs(out).max() + 1e-12)


A_MINOR = (220.0, 261.63, 329.63, 440.0)
# i-i-iv-v in F# minor, voiced from F#4 up: an octave lower, where one FFT bin
# is wider than a semitone, the pure tones smear into their neighbours and the
# mode is a coin toss (it read F# major).
F_SHARP_MINOR = [(369.99, 440.00, 554.37, 739.99)] * 2 + [(493.88, 587.33, 739.99, 987.77),
                                                          (554.37, 659.26, 830.61, 1108.73)]


def _synth(bpm, bars, offset, plan, pattern, seed=3, chords=None, bpm_end=None, kicks_out=None):
    """
    A song built from parts whose positions are KNOWN.

    `plan` maps each bar to the set of layers playing in it — "pad" (a chord,
    A minor unless `chords` cycles others per bar), "hats" (8ths, 7-11 kHz),
    "open" (a LOUD open hat on every off-beat), "ghost" (the hats at a
    fifteenth of their level, so the drums DROP without falling silent), "drums" (kick and snare), "kick" (the kick alone), "sub"
    (a 45 Hz bass), "lead" (a bright F-major saw chord, a new timbre with no
    new layer), "crash" (one cymbal on the bar's first beat, ringing on),
    "spill" (the hats running five eighths into a bar they have left — a fill
    over the line, which is what put Yours to Give's last drum exit 0.6 bar
    late). `pattern` places the kick and snare inside a bar: "dnb" is the
    two-step (kick 1 and the and-of-3, snare 2 and 4), "pop" is kick 1 and 3,
    snare 2 and 4, "four" is a kick on every beat (accented on 2 and 4),
    snare 2 and 4.

    `bpm_end` ramps the tempo linearly bar by bar; `kicks_out`, a list, gets
    every kick's time.
    """
    tempos = [bpm + ((bpm_end or bpm) - bpm) * bar / max(1, bars - 1) for bar in range(bars)]
    starts = offset + np.concatenate([[0.0], np.cumsum([240.0 / b for b in tempos])])
    length = int((starts[-1] + 1.0) * SAMPLE_RATE)
    out = np.zeros(length)
    t = np.arange(length) / SAMPLE_RATE

    def place(sound, at, gain):
        i = int(round(at * SAMPLE_RATE))
        if 0 <= i < length:
            n = min(sound.size, length - i)
            out[i:i + n] += gain * sound[:n]

    kt = np.arange(int(0.25 * SAMPLE_RATE)) / SAMPLE_RATE
    kick = np.sin(2 * np.pi * (50 + 60 * np.exp(-kt * 40)) * kt) * np.exp(-kt * 14)
    snare = (0.7 * _band_noise(int(0.18 * SAMPLE_RATE), 1000, 5000, seed)
             + 0.3 * np.sin(2 * np.pi * 190 * kt[:int(0.18 * SAMPLE_RATE)])) \
        * np.exp(-kt[:int(0.18 * SAMPLE_RATE)] * 22)
    hat = _band_noise(int(0.05 * SAMPLE_RATE), 7000, 10500, seed + 1) * np.exp(-kt[:int(0.05 * SAMPLE_RATE)] * 90)
    ot = np.arange(int(0.2 * SAMPLE_RATE)) / SAMPLE_RATE
    open_hat = _band_noise(ot.size, 3000, 11000, seed + 3) * np.exp(-ot * 18)
    ct = np.arange(int(1.6 * SAMPLE_RATE)) / SAMPLE_RATE
    crash = _band_noise(ct.size, 5000, 11000, seed + 2) * np.exp(-ct * 2.2)
    kicks = {"dnb": (0.0, 2.5), "pop": (0.0, 2.0), "four": (0.0, 1.0, 2.0, 3.0)}[pattern]
    for bar in range(bars):
        layers = plan(bar)
        start, beat = starts[bar], 60.0 / tempos[bar]
        if "hats" in layers or "spill" in layers:
            for eighth in range(8 if "hats" in layers else 5):
                place(hat, start + eighth * beat / 2, 0.25 if eighth % 2 else 0.35)
        if "ghost" in layers:
            for eighth in range(8):
                place(hat, start + eighth * beat / 2, 0.02)
        if "open" in layers:
            for b in range(4):
                place(open_hat, start + (b + 0.5) * beat, 0.8)
        if "kick" in layers and "drums" not in layers:
            for k in kicks:
                place(kick, start + k * beat, 0.9)
        if "drums" in layers:
            for k in kicks:
                # "four" accents the kick on 2 and 4, where the snare also is.
                place(kick, start + k * beat, 1.0 if pattern == "four" and k % 2 else 0.9 if pattern != "four" else 0.6)
                if kicks_out is not None:
                    kicks_out.append(start + k * beat)
            for sn in (1.0, 3.0):
                place(snare, start + sn * beat, 0.6)
        if "crash" in layers:
            place(crash, start, 0.5)
        span = slice(int(start * SAMPLE_RATE), int((start + 4 * beat) * SAMPLE_RATE))
        if "sub" in layers:
            out[span] += 0.5 * np.sin(2 * np.pi * 45.0 * t[span])
        if "pad" in layers:
            for hz in (chords[bar % len(chords)] if chords else A_MINOR):
                out[span] += 0.05 * np.sin(2 * np.pi * hz * t[span])
        if "lead" in layers:
            for hz in (349.23, 440.0, 523.25):
                for harmonic in range(1, 9):
                    out[span] += 0.03 / harmonic * np.sin(2 * np.pi * hz * harmonic * t[span])
    return (out / (np.abs(out).max() + 1e-9) * 0.8).astype(np.float64)


def selftest():
    failures, checks = [], 0

    def check(condition, message):
        nonlocal checks
        checks += 1
        if not condition:
            failures.append(message)

    # ---- A drum-and-bass arrangement at 172 BPM, the case this file exists
    # for: the two-step's loud onsets fall on the half-time pulse, and a
    # two-bar sub drop-out must survive as a section. It opens on a ONE-BEAT
    # PICKUP (the first bar line is a beat after the first beat), so the
    # downbeat is not simply "the first beat".
    def dnb_plan(bar):
        if bar < 8:
            return {"pad"}
        if bar < 16:
            return {"pad", "hats"}
        if bar < 24:
            return {"pad", "hats", "drums"}
        if 32 <= bar < 34:
            return {"pad", "hats", "drums"}                     # the two-bar stop
        if bar < 42:
            return {"pad", "hats", "drums", "sub"}
        if bar == 42:
            return {"pad", "crash", "spill", "sub"}              # the drums stop on a crash, hats spill over
        if bar == 43:
            return {"pad", "sub"}                                # and the bass rings on a bar longer
        if bar < 50:
            return {"pad"}
        return {"pad", "hats", "drums", "sub"}

    bpm, bars = 172.0, 58
    offset = 0.25 + 60.0 / bpm
    dnb_audio = _synth(bpm, bars, offset, dnb_plan, "dnb", chords=F_SHARP_MINOR)
    reading = analyse(dnb_audio, parse_tag(None))
    bar_s = 240.0 / bpm
    check(abs(reading["tempo"]["bpm"] - bpm) < 0.3,
          f"dnb: read {reading['tempo']['bpm']} BPM, expected {bpm} (86 is the half-time trap)")
    check(reading["tempo"]["decidedBy"] == "snare" and reading["tempo"]["margin"] >= 1.2,
          f"dnb: the octave should be decided by where the snare sits, with margin ({reading['tempo']})")
    check(reading["tempo"]["steady"], f"dnb: a metronomic song was called drifting ({reading['tempo']})")
    truth = [offset + b * bar_s for b in (8, 16, 24, 32, 34, 42, 50)]
    found = [sec["start"] for sec in reading["sections"][1:]]
    # Half a bar, not one: a boundary a whole bar late is on the wrong bar line.
    missed = [round(t, 2) for t in truth if min((abs(t - f) for f in found), default=99) > bar_s / 2]
    spurious = [round(f, 2) for f in found if min(abs(t - f) for t in truth) > bar_s]
    check(not missed, f"dnb: boundaries missed (outside half a bar): {missed}; found {[round(f, 2) for f in found]}")
    check(len(spurious) <= 1, f"dnb: spurious boundaries {spurious}")
    stop = [sec for sec in reading["sections"] if abs(sec["start"] - truth[3]) < bar_s / 2]
    check(bool(stop) and abs(stop[0]["bars"] - 2) < 0.3 and not stop[0]["layers"]["sub"],
          f"dnb: the two-bar sub stop was not kept as a two-bar section without sub ({stop})")
    off_grid = [abs(((f - reading["downbeat"]["seconds"]) / reading["barSeconds"]) % 1) for f in found]
    check(all(min(x, 1 - x) < 0.02 for x in off_grid), "dnb: a boundary is not on a bar line of the reported grid")
    check(abs((reading["downbeat"]["seconds"] - offset) / bar_s - round((reading["downbeat"]["seconds"] - offset) / bar_s)) < 0.05,
          f"dnb: downbeat at {reading['downbeat']['seconds']} s is not on a bar line of the song (offset {offset})")
    check(reading["downbeat"]["beatIndex"] == 1,
          f"dnb: after a one-beat pickup the downbeat is beat 1, read {reading['downbeat']['beatIndex']}")
    first = reading["sections"][0]
    check(not first["layers"]["drums"] and not first["layers"]["sub"], f"dnb: the pad intro read as {first['layers']}")
    ranks = {sec["index"]: sec["energyRank"] for sec in reading["sections"]}
    check(ranks[0] == len(reading["sections"]),
          f"dnb: the pad-only intro must be the least energetic section, ranked {ranks[0]} of {len(ranks)}")
    full = [sec for sec in reading["sections"] if sec["layers"]["drums"] and sec["layers"]["sub"]]
    check(bool(full) and min(sec["energyRank"] for sec in full) == 1,
          f"dnb: a full section (drums and sub) must rank first, ranks {ranks}")
    check(reading["descriptors"]["vocals"] == "not measured", "vocals must be reported as not measured")
    key = reading["descriptors"]
    # F# minor, not A minor or C major: the first version's A-minor pad let a
    # key finder stuck on A minor or C major pass.
    check((key["key"], key["mode"]) == ("F#", "minor"), f"dnb: an F#-minor progression read as {key['key']} {key['mode']}")
    check(isinstance(key.get("keyAlternate"), dict), "the key's runner-up must be reported")

    # ---- The tag's declared BPM chooses between MEASURED octaves: here the
    # half-time level of the same audio, which the drums alone would reject.
    tagged = analyse(dnb_audio, {**parse_tag(None), "declaredBpm": 86.0})
    check(tagged["tempo"]["decidedBy"] == "tag" and abs(tagged["tempo"]["bpm"] - 86.0) < 0.3,
          f"tag: a declared 86 BPM must pick the 86 octave, read {tagged['tempo']['bpm']} by {tagged['tempo']['decidedBy']}")

    # ---- The same two-step at 188 BPM: its half-time (94) is ALSO in the
    # window, where the first version's backbeat floor let it through.
    fast = analyse(_synth(188.0, 40, 0.3, lambda bar: {"pad"} if bar < 4 else {"pad", "hats", "drums", "sub"},
                          "dnb", seed=11), parse_tag(None))
    check(abs(fast["tempo"]["bpm"] - 188.0) < 0.4, f"dnb 188: read {fast['tempo']['bpm']} BPM (94 is half-time)")

    # ---- Four on the floor at 86 BPM, the kick accented on 2 and 4: kick and
    # snare never take turns, so the first version's backbeat test read a
    # negative backbeat and chose 172. The snare still sits on the beat.
    four = analyse(_synth(86.0, 24, 0.15, lambda bar: {"pad"} if bar < 2 else {"pad", "hats", "drums", "sub"},
                          "four", seed=17), parse_tag(None))
    check(abs(four["tempo"]["bpm"] - 86.0) < 0.3, f"four: read {four['tempo']['bpm']} BPM, expected 86 (172 is the double)")

    # ---- A pop groove at 100 BPM with eighth-note hats: 200 is ALSO in the
    # window, and the snare on 2 and 4 must keep it at 100.
    def pop_plan(bar):
        if bar < 4:
            return {"pad"}
        return {"pad", "hats", "drums", "sub"}

    reading = analyse(_synth(100.0, 28, 0.1, pop_plan, "pop", seed=5), parse_tag(None))
    check(abs(reading["tempo"]["bpm"] - 100.0) < 0.3,
          f"pop: read {reading['tempo']['bpm']} BPM, expected 100 (200 is the eighth-note hats)")
    check(any(abs(c["bpm"] - 200.0) < 1 for c in reading["tempo"]["octaveCandidates"]),
          "pop: the doubled tempo must be offered as an alternate")

    # ---- A four-on-the-floor groove RAMPING 118 -> 128 BPM under LOUDER
    # off-beat open hats: no constant grid fits, and the tracked beats must sit
    # on the kicks, not on the hats. The first tracker locked the off-beat on
    # five drifting shelf songs, which is this.
    # Eight bars of pad alone sit in the middle: nothing is heard there, and
    # the bars after it must still be counted right (a sub stop at bar 36).
    def ramp_plan(bar):
        if bar < 2 or 20 <= bar < 28:
            return {"pad"}
        return {"pad", "drums", "open"} | (set() if 36 <= bar < 38 else {"sub"})

    kicks = []
    ramp_audio = _synth(118.0, 48, 0.2, ramp_plan, "four", seed=7, bpm_end=128.0, kicks_out=kicks)
    ramp = analyse(ramp_audio, parse_tag(None))
    beats = np.array(ramp["beats"])
    kicks = np.array(kicks)
    on = float(np.mean([np.abs(beats - k).min() < 0.035 for k in kicks]))
    check(not ramp["tempo"]["steady"], "ramp: a 118->128 ramp was called steady")
    check(on >= 0.9, f"ramp: only {on:.0%} of kicks have a reported beat within 35 ms (the off-beat trap)")
    ramp_tempos = [118.0 + 10.0 * bar / 47 for bar in range(48)]
    ramp_bars = 0.2 + np.concatenate([[0.0], np.cumsum([240.0 / b for b in ramp_tempos])])
    starts = [sec["start"] for sec in ramp["sections"][1:]]
    for at in (20, 28, 36, 38):
        near = min((abs(x - ramp_bars[at]) for x in starts), default=99.0)
        check(near < 120.0 / ramp_tempos[at],
              f"ramp: bar {at} ({ramp_bars[at]:.2f} s) is {near:.2f} s from the nearest boundary (sections start "
              f"{[round(x, 2) for x in starts]}); after a drumless gap the bars must still be counted")

    # ---- A change of TIMBRE and nothing else: every layer plays throughout
    # and the harmony and colour turn at bar 16. Only the novelty curve can
    # see it; a song whose layers never stop still has sections.
    timbre = analyse(_synth(110.0, 32, 0.2, lambda bar: {"pad", "hats", "drums", "sub"} | ({"lead"} if bar >= 16 else set()),
                            "pop", seed=9), parse_tag(None))
    turn = 0.2 + 16 * 240.0 / 110.0
    starts = [sec["start"] for sec in timbre["sections"][1:]]
    check(any(abs(x - turn) <= 240.0 / 110.0 for x in starts),
          f"timbre: the colour change at {turn:.2f} s was not found by novelty (sections start {starts})")

    # ---- A two-bar STOP that does not fall to silence, in a song whose
    # intro does: the drums drop to ghost hats for bars 16-17. The global
    # split sits at the intro's level and cannot see it; only the drums'
    # own surroundings can (Love Has a Shape's stop before its chorus).
    def ghost_plan(bar):
        if bar < 4:
            return {"pad"}
        if 16 <= bar < 18:
            return {"pad", "ghost", "kick", "sub"}               # the kick and the bass play on
        return {"pad", "hats", "drums", "sub"}

    ghost = analyse(_synth(110.0, 30, 0.2, ghost_plan, "pop", seed=13), parse_tag(None))
    bar_110 = 240.0 / 110.0
    starts = [sec["start"] for sec in ghost["sections"][1:]]
    for at in (16, 18):
        want = 0.2 + at * bar_110
        check(any(abs(x - want) < bar_110 / 2 for x in starts),
              f"stop: the drop to ghost hats at bar {at} ({want:.2f} s) was not a boundary (sections start {starts})")

    # ---- Fusion is MONOTONE: a strong novelty peak with a faint layer change
    # beside it stands whenever the same peak alone would.
    grid = 0.5 + np.arange(40) * 2.0
    alone = fuse_boundaries([{"t": 40.5, "source": "novelty", "weight": 0.7}], grid, 82.0)
    beside = fuse_boundaries([{"t": 40.5, "source": "novelty", "weight": 0.7},
                              {"t": 40.6, "source": "sub", "direction": -1, "weight": 0.1}], grid, 82.0)
    check(len(alone) == 1 and len(beside) == 1,
          f"fusion: a novelty peak stood alone ({len(alone)}) but not beside a faint layer change ({len(beside)})")

    # ---- Tag alignment, in order: a soft intro, a verse, a chorus, laid over
    # measured sections of low, medium and peak energy.
    measured = [{"start": 0.0, "end": 16.0, "energy": 0.05, "layers": {"drums": False}},
                {"start": 16.0, "end": 48.0, "energy": 0.5, "layers": {"drums": True}},
                {"start": 48.0, "end": 80.0, "energy": 0.95, "layers": {"drums": True}}]
    headers = [{"header": h, "notes": [], "lyrics": [], "declaredBars": None} for h in ("Intro", "Verse 1", "Chorus")]
    labels = [(a or {}).get("label") for a in align_tag(headers, measured, 2.0)]
    check(labels == ["Intro", "Verse 1", "Chorus"], f"align: expected Intro, Verse 1, Chorus in order, got {labels}")

    # ---- The tag: ffmpeg's escaping, headers against notes, the declared
    # BPM and bars, and the ID3 fallback with SYNCHSAFE sizes.
    raw = (";FFMETADATA1\ntitle=T\nlyrics-eng=[P1 Given | 16 bars | 104 BPM]\\\n[Sub only\\; slow.]\\\n"
           "Line one\\\n\\\n[Instrumental. Steel rides over.]\\\n[Chorus]\\\n[Female] Line two\\\nA\\=B\\\n"
           "[Extended Bridge / Outro (repeated, layered, hypnotic)]\\\nLast line\n"
           "comment=made with suno\\; id\\=x\n")
    meta = parse_ffmetadata(raw)
    tag = parse_tag(meta.get("lyrics-eng"), "ffmetadata", "lyrics-eng")
    check(meta.get("comment") == "made with suno; id=x", f"ffmetadata unescape: {meta.get('comment')!r}")
    check([sec["header"] for sec in tag["sections"]]
          == ["P1 Given | 16 bars | 104 BPM", "Chorus", "Extended Bridge / Outro (repeated, layered, hypnotic)"],
          f"tag headers: {[sec['header'] for sec in tag['sections']]}")
    check(tag["sections"][0]["notes"] == ["Sub only; slow.", "Instrumental. Steel rides over."],
          f"tag notes: {tag['sections'][0]['notes']}")
    check(tag["sections"][1]["lyrics"] == ["[Female] Line two", "A=B"], f"tag lyrics: {tag['sections'][1]['lyrics']}")
    check(tag["declaredBpm"] == 104.0 and tag["declaredBars"] == 16, f"tag declared: {tag['declaredBpm']} {tag['declaredBars']}")

    def frame_bytes(frame_id, body, synchsafe_size):
        size = len(body)
        head = bytes([(size >> 21) & 0x7F, (size >> 14) & 0x7F, (size >> 7) & 0x7F, size & 0x7F]) \
            if synchsafe_size else struct.pack(">I", size)
        return frame_id + head + b"\x00\x00" + body

    lyrics = ("[Verse 1]\n" + "\n".join(f"line {i} of a verse long enough to need a big frame" for i in range(12))
              + "\n[Chorus]\nla la").encode("utf-8")
    body = b"\x03eng\x00" + lyrics + b"\x00"                # utf-8, language, empty description, a NUL end
    # A COMM frame BEFORE the lyrics, over 127 bytes (every shelf file carries
    # one): read with a plain size instead of a synchsafe one, it lands the
    # reader in the middle of the lyrics and the USLT frame is never found.
    comment = b"\x03eng\x00" + ("made with suno; " * 12).encode("utf-8")
    assert len(comment) > 127 and len(body) > 127, "both frames must be big enough for the two sizes to differ"
    frames = frame_bytes(b"COMM", comment, True) + frame_bytes(b"USLT", body, True)
    tag_size = len(frames) + 10
    header = b"ID3\x04\x00\x00" + bytes([(tag_size >> 21) & 0x7F, (tag_size >> 14) & 0x7F,
                                         (tag_size >> 7) & 0x7F, tag_size & 0x7F])
    text = id3_lyrics(header + frames + b"\x00" * 10)
    check(text is not None and text.endswith("la la") and text.startswith("[Verse 1]"),
          f"ID3v2.4 USLT behind a COMM frame, synchsafe sizes, was misread: {text[:40] if text else text!r}")
    plain = frame_bytes(b"COMM", comment, False) + frame_bytes(b"USLT", body, False)
    text = id3_lyrics(b"ID3\x03\x00\x00" + header[6:10] + plain + b"\x00" * 10)
    check(text is not None and text.endswith("la la"), "ID3v2.3 USLT with a plain size was misread")

    # ---- Silence has no song in it. Inventing sections from a noise floor is
    # worse than refusing.
    checks += 1
    try:
        analyse(np.zeros(SAMPLE_RATE * 20), parse_tag(None))
        failures.append("silence was read; it should refuse")
    except ValueError:
        pass

    return {"ok": not failures, "checks": checks, "failures": failures}


def _plain(value):
    """numpy scalars to Python, and NaN or infinity to null."""
    if isinstance(value, dict):
        return {k: _plain(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_plain(v) for v in value]
    if isinstance(value, (bool, np.bool_)):
        return bool(value)
    if isinstance(value, (int, np.integer)):
        return int(value)
    if isinstance(value, (float, np.floating)):
        return float(value) if math.isfinite(float(value)) else None
    return value


def main():
    argv = sys.argv[1:]
    if "--selftest" in argv:
        result = selftest()
        print(json.dumps(result, indent=2))
        sys.exit(0 if result["ok"] else 1)
    if "--tag-only" in argv:
        for path in [a for a in argv if not a.startswith("--")]:
            tag = read_tag(path)
            print(json.dumps({"file": os.path.basename(path), "present": tag["present"], "source": tag["source"],
                              "headers": [s["header"] for s in tag["sections"]]}))
        sys.exit(0)
    paths = [a for a in argv if not a.startswith("--")]
    if not paths:
        print(json.dumps({"ok": False, "error": "usage: song_reader.py <audio> [--json] | --selftest | --tag-only <audio>..."}))
        sys.exit(2)
    try:
        result = read_song(paths[0])
    except (ValueError, RuntimeError) as error:
        result = {"ok": False, "file": paths[0], "error": str(error)}
    if "--json" not in argv and result.get("ok"):
        result = {k: v for k, v in result.items() if k != "beats"}
    # Strict JSON: a NaN (a correlation over a silent chroma, say) is not JSON
    # and the server's parser would refuse the whole reading over it.
    print(json.dumps(_plain(result), allow_nan=False))
    sys.exit(0 if result.get("ok") else 1)


if __name__ == "__main__":
    main()
