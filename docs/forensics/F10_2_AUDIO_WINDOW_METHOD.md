# F10.2 exact late audio windows — method contract

Method `audio-window-inspection/v1` (analyzer `audio-window-inspection`, revision 1)
measures one bounded decoder-output sample window **anywhere** in a PCM RIFF/WAVE
stream, including after F10.1's 60-second / 2,880,000-sample decoded prefix.
It is a separate analyzer: `audio-inspection` (F10.1), its reports, receipts and
verifier are unchanged. It runs on the existing CPU Runner and sandbox (1 thread,
2 GiB, 256 MiB scratch, 120 s, no GPU) with the same pinned FFmpeg / FFprobe
6.1.1 executables as F10.1.

This document is the contract. It is not a claim of editing, authenticity,
speaker or capture-time evidence: every such inference stays `UNKNOWN`.

## The exactness chain

1. **Source bytes → stream.** The original is the hash-bound acquired file. FFprobe
   records the container and the selected absolute stream (`command-01.stdout`).
   Only `wav` containing `pcm_s16le`, `pcm_s24le` or `pcm_s32le` is accepted.
2. **Coordinate.** A sample ordinal counts decoder output continuously from the
   start of the source. Navigation proposes positions in the same coordinate; the
   inspection never uses a navigation timestamp or a seek.
3. **Census.** FFmpeg decodes the whole selected stream from source start
   (`-af ashowinfo@census -f hash -hash sha256`). It logs every native frame —
   ordinal, sample count, Adler-32 of its packed scalars, PTS — and the SHA-256 of
   all decoded PCM (`command-02.stderr`, `audio-01-census.sha256`). No samples are
   retained. Cumulative frame sample counts locate the window: covering frames
   `K..M` and the offset of the first requested sample inside them.
4. **Extraction.** A second decode from source start keeps only decoder frames
   `K..M` by frame ordinal (`aselect=between(n,K,M)`, `-frames:a M-K+1`) and writes
   them as raw PCM (`audio-02-covering.raw`, log `command-03.stderr`).
5. **Join.** The owned stdlib child (`audio_window.py`, its own source SHA-256 is
   pinned in the report) receives only the retained observations and the covering
   PCM, never the original. It proves the extracted frames *are* census frames
   `K..M` — same count, order, sample counts, checksums and PTS — and that each
   covering frame's bytes have the census checksum. It then cuts the window at
   `S − coveringFirstSample` (`audio-03-selected.raw`), measures it exactly and
   wraps it byte-for-byte in a WAV (`audio-04-preview.wav`).
6. **Identities.** The service recomputes the whole report from the retained bytes
   and refuses any difference. Cockpit's read path, its export admission and the
   offline bundle verifier each recompute it again, independently, before a result
   is shown, exported or verified.

A requested window is never shortened, moved or split. A window ending past the
decoded stream is refused (`audio-window-incomplete-coverage`), stating the decoded
length.

## Format scope and refusals

| Code | When |
| --- | --- |
| `audio-window-unsupported-codec` | Any codec or container other than PCM RIFF/WAVE (s16/s24/s32), including IEEE-float PCM, FLAC, Opus, MP3, AAC and PCM in another container. Their decoder delay, priming or padding is not established here, so exact decoder-output coordinates are not claimed. |
| `unsupported-audio-stream` | The selected absolute stream is not exactly one audio stream. |
| `audio-window-incomplete-coverage` | The requested samples do not exist in the decoded stream. |
| `audio-window-frame-limit` | More than 262,144 native frames, 172,800,000 decoded sample frames, or covering frames above 393,216 samples. |
| `audio-window-native-identity` | The census, extraction, checksums or digest do not join exactly. |
| `audio-window-report-identity` | The child's report, selected PCM or WAV differ from the service's recomputation. |
| `audio-decoder-pin` | The installed FFmpeg/FFprobe differ from the pinned executables or versions. |

Policy: `{version: "audio-window-inspection/v1", streamIndex 0–31, startSample, sampleCount 2–262,144}`,
with `startSample + sampleCount ≤ 172,800,000`.

## Outputs, findings and verification

Fourteen outputs: the four command stdout/stderr pairs, the census digest, covering
and selected PCM (`native-decoded`), the WAV (`display-proxy`, parent: the same
attempt's selected PCM only), the child configuration and `report.json`.

Findings use absolute sample ordinals in their scope (`sourceSha256`, `streamIndex`,
`startSample`, `sampleCount`): `audio-selected-sample-frames` (the coverage finding,
shared with F10.1), `audio-channel-count`, `audio-window-decoded-sample-frames`,
`audio-window-decoded-pcm-sha256`, per-channel exact measurements (zero count, exact
peak, exact mean square, labelled RMS approximation, endpoint codes, maximum adjacent
step, zero runs) and the eight `UNKNOWN` inferences. A failed or refused receipt
publishes no observation.

**Repeat runs.** Two receipts of the same window carry identical selected PCM, census digest,
frames and measurements. Their retained decoder logs are observations, not byte-reproducible:
FFmpeg writes process heap addresses (`@ 0x…`), the attempt's own scratch path and, at shutdown,
thread-termination messages in a nondeterministic order. So the two reports differ only in the
identities of `command-02.stderr` and `command-03.stderr`. The frame rows and buffer-source line
the method parses are identical (measured on the DGX, 2026-11-02).

When a complete audio-navigation receipt of the same source and stream exists, the
reader states whether its decoded sample count and whole-stream PCM SHA-256 equal the
census. `scripts/verify-forensic-bundle.py` (`validate_audio_window`) recomputes the
report, selected PCM, WAV, findings and command recipe from the archived bytes with
the Python standard library only.

## Investigator workflow

Coverage and the audio viewer's interval panel propose F10.1 for windows that end
inside its decoded prefix and F10.2 for any window that does not; the window the
investigator enters decides, and the panel states which instrument and why. The
F10.2 result view shows requested and measured samples, the covering frames, the
census and navigation cross-check, governed playback of the selected PCM, exact
channel measurements and the full provenance. Its receipt can be cited in a finding
and exported like any other.
