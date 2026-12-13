#!/usr/bin/env python3
"""IS THIS CLIP'S AUDIO THE SLICE WE ASKED FOR? — with a self-test.

    audio_match.py <clip.mp4> <song> --start S [--duration D]
      -> {"ok": true, "correlation", "bestLagSeconds", "rmsDifference",
          "clipSeconds", "sliceSeconds", "verdict"}

    audio_match.py --selftest
      -> validates the comparison against signals it constructs itself

## Why this is not a byte comparison

The audio-to-video lane muxes the TRIMMED WAVEFORM into `CreateVideo` rather
than decoding a generated audio latent, so the honest claim is "the clip carries
that slice of the song, unchanged". It is tempting to check that with a hash,
and a hash would always fail: `SaveVideo` re-encodes to AAC in an MP4 container,
which is lossy and is not the mp3's bytes even when the samples are perfect.

So the comparison is on SAMPLES, at a common sample rate, after aligning for a
small lag. That answers the real question — is this the right music, at the
right offset, undistorted — and it distinguishes the three ways it could be
wrong, which a hash cannot:

  - WRONG MUSIC        -> correlation near zero
  - RIGHT MUSIC, WRONG OFFSET -> correlation near zero at lag 0, high at a lag
  - GENERATED AUDIO    -> correlation near zero, and `clipSeconds` still right,
                          which is the case that looks fine in a player

## The verdict thresholds, and where they come from

`match` needs correlation >= 0.99 at a lag inside one frame at 24 fps. Lossy
re-encoding of an identical signal scores far above that — the self-test's
noisy case is deliberately harsher than AAC at the default bitrate. Anything
between 0.5 and 0.99 is reported as `degraded` rather than passed, because a
partial match is a finding and not a rounding error: `TrimAudioDuration` clamps
to the end of a file, so a slice that overran its song comes back short and
would correlate well on its first half and not at all on its tail.
"""

import json
import subprocess
import sys

try:
    import numpy as np
except ImportError:  # pragma: no cover
    print(json.dumps({"ok": False, "error": "numpy is required; use the cockpit-audio-venv interpreter"}))
    sys.exit(1)

SAMPLE_RATE = 22050
MAX_LAG_SECONDS = 0.25
"""
TIES BREAK TOWARD ZERO LAG, and this is not a nicety.

Music is close to periodic over short windows, so a lag of a whole number of
periods correlates within floating-point noise of the true alignment. Taking the
first maximum then reports a real, confident, WRONG offset — the self-test's
own 220 Hz fixture scored 0.9957 at 18.2 ms (four periods) against an identical
signal, and the identity case failed. Among lags that agree to TIE, the smallest
displacement is the honest answer.
"""
TIE = 1e-3


def decode(path, start=None, duration=None):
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
    return np.frombuffer(done.stdout, dtype=np.float32).astype(np.float64)


def compare(a, b, max_lag_seconds=MAX_LAG_SECONDS, rate=SAMPLE_RATE):
    """Exact normalised cross-correlation of `a` against `b`, over a lag window.

    `rate` is the samples per second of `a` and `b` (2026-11-23): this
    module's own waveforms are at SAMPLE_RATE, and export_sync.py hands it
    loudness envelopes at their own rate, so the lag search and its tie-break
    are this one function for both. The lag comes back in seconds either way,
    and at least half a second of overlap is still required.

    ## Two bugs the self-test caught here, both of which returned real-looking numbers

    The first version swept `range(-max_lag, max_lag + 1, step)`. That range DOES
    NOT CONTAIN ZERO unless `step` divides `max_lag`: at 22050 Hz over 0.25 s it
    ran -5512, -5502, ... -2, 8, ... and never scored the one lag that matters.
    Two identical signals came back at 0.68.

    The second used a 10-sample step to keep the loop cheap. Broadband audio
    decorrelates within a sample or two, so the true lag was simply skipped
    whenever it was not a multiple of ten — a signal delayed by exactly 0.1 s
    was reported at 0.141 s.

    So every integer lag is scored, and the only way to do that affordably is
    the FFT. Normalisation is per-lag over the OVERLAPPING region, from
    cumulative sums, rather than a single global factor: a global factor makes
    correlation fall off with |lag| for reasons that have nothing to do with the
    signals, which would put a real match below the `match` threshold purely
    because it was a few milliseconds late.
    """
    n = min(a.size, b.size)
    if n == 0:
        return 0.0, 0.0, float("inf")
    a, b = np.asarray(a[:n], dtype=np.float64), np.asarray(b[:n], dtype=np.float64)
    max_lag = min(int(max_lag_seconds * rate), n - rate // 2)
    if max_lag < 0:
        return 0.0, 0.0, float("inf")

    size = 1 << int(np.ceil(np.log2(2 * n)))
    cross = np.fft.irfft(np.fft.rfft(a, size) * np.conj(np.fft.rfft(b, size)), size)

    # Prefix sums, so any window's sum and sum-of-squares is O(1).
    ca, ca2 = np.concatenate([[0.0], np.cumsum(a)]), np.concatenate([[0.0], np.cumsum(a * a)])
    cb, cb2 = np.concatenate([[0.0], np.cumsum(b)]), np.concatenate([[0.0], np.cumsum(b * b)])

    def score(lag):
        m = n - abs(lag)
        if m < rate // 2:
            return None
        if lag >= 0:
            ai, bi = lag, 0
            dot = cross[lag]
        else:
            ai, bi = 0, -lag
            dot = cross[size + lag]
        sa, sa2 = ca[ai + m] - ca[ai], ca2[ai + m] - ca2[ai]
        sb, sb2 = cb[bi + m] - cb[bi], cb2[bi + m] - cb2[bi]
        va, vb = sa2 - sa * sa / m, sb2 - sb * sb / m
        if va <= 0 or vb <= 0:
            return None
        return float((dot - sa * sb / m) / np.sqrt(va * vb))

    lags = [0] + [k for j in range(1, max_lag + 1) for k in (-j, j)]
    scored = [(lag, value) for lag in lags if (value := score(lag)) is not None]
    if not scored:
        return 0.0, 0.0, float("inf")

    peak = max(value for _, value in scored)
    # Among lags that agree with the peak to within TIE, the smallest
    # displacement is the honest answer — see the note on TIE above.
    best_lag = min((lag for lag, value in scored if value >= peak - TIE), key=abs)
    x = a[best_lag:] if best_lag > 0 else (a[:best_lag] if best_lag < 0 else a)
    y = b[: x.size] if best_lag >= 0 else b[-x.size:]
    rms = float(np.sqrt(((x - y) ** 2).mean())) if x.size else float("inf")
    return peak, best_lag / rate, rms


def verdict(correlation, lag_seconds):
    if correlation >= 0.99 and abs(lag_seconds) <= 1.0 / 24:
        return "match"
    if correlation >= 0.5:
        return "degraded"
    return "different"


def analyse(clip, song, start, duration=None):
    clip_audio = decode(clip)
    slice_audio = decode(song, start, duration if duration is not None else clip_audio.size / SAMPLE_RATE)
    correlation, lag, rms = compare(clip_audio, slice_audio)
    return {
        "ok": True,
        "clip": clip,
        "song": song,
        "startSeconds": round(start, 4),
        "clipSeconds": round(clip_audio.size / SAMPLE_RATE, 4),
        "sliceSeconds": round(slice_audio.size / SAMPLE_RATE, 4),
        "correlation": round(correlation, 6),
        "bestLagSeconds": round(lag, 6),
        "rmsDifference": round(rms, 6),
        "verdict": verdict(correlation, lag),
    }


# ------------------------------------------------------------------ selftest --

def selftest():
    rng = np.random.default_rng(424242)
    failures = []
    t = np.arange(SAMPLE_RATE * 5) / SAMPLE_RATE
    # A tone PLUS broadband noise: a pure tone is periodic, and a periodic
    # fixture cannot tell a correct alignment from one a whole period away.
    # This is the fixture that caught the tie-breaking bug above.
    signal = (np.sin(2 * np.pi * 220 * t) * (1 + 0.4 * np.sin(2 * np.pi * 2 * t))
              + 0.5 * rng.normal(0, 1, t.size)).astype(np.float64)

    c, lag, _ = compare(signal, signal)
    if not (c > 0.9999 and abs(lag) < 1e-6):
        failures.append(f"identical: correlation {c:.6f} at lag {lag:.6f}s, expected ~1.0 at 0")

    # Lossy re-encode stand-in: additive noise at about -26 dB, harsher than AAC.
    noisy = signal + rng.normal(0, 0.05, signal.size)
    c, lag, _ = compare(signal, noisy)
    if not (c >= 0.99 and verdict(c, lag) == "match"):
        failures.append(f"lossy: correlation {c:.6f} verdict {verdict(c, lag)}, expected match")

    # The wrong OFFSET of the right music: found, and reported as the lag.
    shifted = np.concatenate([np.zeros(int(0.1 * SAMPLE_RATE)), signal])[: signal.size]
    c, lag, _ = compare(shifted, signal)
    if abs(abs(lag) - 0.1) > 0.01:
        failures.append(f"shift: best lag {lag:.4f}s, expected ~0.1s")

    # Different music entirely.
    other = np.sin(2 * np.pi * 311 * t + 1.1)
    c, lag, _ = compare(signal, other)
    if verdict(c, lag) != "different":
        failures.append(f"different: correlation {c:.6f} verdict {verdict(c, lag)}, expected different")

    # A slice that came back SHORT — the TrimAudioDuration clamp. Half the take
    # is right and half is silence; it must read `degraded`, never `match`.
    truncated = np.concatenate([signal[: signal.size // 2], np.zeros(signal.size - signal.size // 2)])
    c, lag, _ = compare(truncated, signal)
    if verdict(c, lag) != "degraded":
        failures.append(f"truncated: correlation {c:.6f} verdict {verdict(c, lag)}, expected degraded")

    return {"ok": not failures, "checks": 5, "failures": failures}


def main():
    argv = sys.argv[1:]
    if "--selftest" in argv:
        result = selftest()
        print(json.dumps(result, indent=2))
        sys.exit(0 if result["ok"] else 1)
    if len(argv) < 2 or "--start" not in argv:
        print(json.dumps({"ok": False, "error": "usage: audio_match.py <clip> <song> --start S [--duration D]"}))
        sys.exit(2)
    clip, song = argv[0], argv[1]
    start = float(argv[argv.index("--start") + 1])
    duration = float(argv[argv.index("--duration") + 1]) if "--duration" in argv else None
    try:
        print(json.dumps(analyse(clip, song, start, duration)))
    except Exception as error:  # noqa: BLE001
        print(json.dumps({"ok": False, "clip": clip, "error": str(error)}))
        sys.exit(1)


if __name__ == "__main__":
    main()
