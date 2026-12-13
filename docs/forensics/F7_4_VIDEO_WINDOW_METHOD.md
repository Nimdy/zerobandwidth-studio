# F7.4 exact long-video windows — method contract

Method `video-window-inspection/v1` (analyzer `video-window-inspection`, revision 1)
inspects one bounded window of decoder-output frames **beyond** F7.2's reach
(ordinal 8,191), up to ordinal 65,535. It is a separate analyzer:
`video-inspection` (F7.2), `video-timing` (F7.1) and `visual-continuity` (F7.3),
with their reports, receipts, readers and verifier, are unchanged. It runs on the
existing CPU Runner and sandbox (1 thread, 2 GiB, 256 MiB scratch, no GPU, 900 s
budget) with the same pinned FFmpeg / FFprobe 6.1.1 executables as F7.2.

This document is the contract. F7.4 is descriptive native video inspection, not a
manipulation detector. A frame difference does not establish editing, missing
timestamps do not establish tampering, a decoder refusal does not establish
malicious content and a successful decode does not establish authenticity. Every
inference about editing, manipulation, AI generation, authenticity, provenance,
capture time, camera identity, decode order and physical reconstruction stays
`UNKNOWN`.

## The identity chain

Original bytes → selected stream → continuous decoder-output sequence → selected
native frame → retained frame bytes → measurement → sealed receipt.

**Coordinate.** An ordinal counts decoder/filter output continuously from source
start through the pinned software decoder (one thread). It is not bitstream decode
order, packet order, capture order or a timestamp converted with a frame rate. A
window is `[S, S + K)` with `1 ≤ K ≤ 16`; `E = S + K` is its end.

**Never a seek.** The selected stream is decoded from source start three times:

1. **Census.** FFmpeg decodes ordinals `0 … E-1` (`trim=end_frame=E` before
   `showinfo`, so nothing after the window is logged) and records every frame's
   ordinal, filter PTS, duration, picture type, key flag, field order, geometry and
   seed-zero Adler-32 of the whole frame and of each plane. No frame is retained.
2. **Probe.** FFprobe independently enumerates the same stream's decoded frames
   (`-read_intervals %+#(E+64)`) with `pts`, `pkt_dts`, `best_effort_timestamp`,
   duration, picture type, key flag, field order and geometry. Record `n` is joined
   to census ordinal `n`: the picture type, key flag, field order and geometry must
   agree, and a best-effort timestamp, where FFprobe has one, must equal the filter
   PTS. FFprobe may write nothing to stderr.
3. **Extraction.** A second FFmpeg decode must reproduce every census row
   `0 … E-1` exactly (same checksums, timestamps and flags) before
   `select=between(n,S,E-1)` retains the window's frames as full native planes.

**Reconciliation.** The stdlib child (`video_window.py` run as a script) never sees
the original. From the retained frame bytes it recomputes each frame's Adler-32,
whole and per plane, and requires them to equal the census row of the declared
ordinal; equal SHA-256 identities must have equal bytes. The service recomputes the
whole report from the same retained bytes and the two must agree. Adler-32 checks
execution consistency; the retained bytes are identified by SHA-256.

**What is proved, and relative to what.** The ordinal of every retained frame is
established relative to the pinned decoder: two decodes and an independent FFprobe
enumeration agree on the whole prefix, and the retained bytes are the census frames
at those ordinals. Independently known pixels exist only for constructed controls;
for real or lossy media the agreement is with the same decoder library.

## Timing

Primary timing is FFprobe `frame.pts` with the stream's declared time base. The
best-effort timestamp, packet DTS, FFprobe duration, filter PTS and filter duration
are separate observations and never fill a missing primary PTS (such frames carry
`timestampStatus: UNKNOWN` and a reason). Source-relative time subtracts ordinal 0's
raw PTS only when both exist. Over the decoded prefix, missing primary PTS, missing
packet DTS, missing best-effort timestamps, repeated and decreasing primary PTS are
counted and located (first 32), never repaired or sorted. Inside the window the
adjacent intervals, exact histogram, mean and population variance follow F7.2's
definitions. Variable frame rate, reordering and repeated timestamps occur
legitimately.

## Scope, bounds and refusals

| Bound | Value |
|---|---|
| Codecs | `h264`, `hevc`, `vp9`, `ffv1`, `mpeg4` (each exercised by a control) |
| Containers | MP4/QuickTime, Matroska/WebM, AVI |
| Native layouts | F7.2's 18 fixed pixel formats, 16–4096 px per side, ≤ 4,194,304 px |
| Ordinals | window end ≤ 65,535; 1–16 frames |
| Decoded-prefix volume | `E × width × height ≤ 2^35` pixels (about 16,570 frames at 1080p) |
| Original | ≤ 128 MiB |
| Logs | header 1 MiB, probe 32 MiB, census and extraction 48 MiB each |
| Native frames | ≤ 128 MiB in total, plus the unchanged 256 MiB scratch budget |
| Stills | RGB24 PNG ≤ 512 px long side, ≤ 1 MiB each |
| Time | 900 s for the whole attempt (one CPU) |

Anything outside these is refused with its reason, never shortened or substituted:
unsupported codec or container, attached picture, unsupported layout or geometry,
a decoded prefix over the pixel bound, a window past the end of the stream (the
refusal states the decoded extent), a native geometry or pixel-format change before
the window end (including a decoder graph reconfiguration), any decoder error
(`-xerror -err_detect explode`, or FFprobe stderr), an FFprobe enumeration that
cannot join every prefix ordinal, and scratch exhaustion.

## Outputs, findings and verification

Outputs: `report.json`, `video-window-input.json`, the six command records
(`command-01` header, `-02` probe, `-03` census, `-04` extraction, `-05` stills,
`-06` child), `frame-NNN.raw` (native, parent: the original) and
`preview-NNN.png` (display proxy, parent: its own same-attempt native frame).
Findings: `video-window-selected-frame-count` (the coverage finding, scope
`startOrdinal`/`frameCount`/`streamIndex`), `video-window-decoded-prefix-frames`,
`video-window-native-frames` (ordinal, SHA-256, Adler-32), adjacent pairs, cadence
status, byte-identical groups, the prefix timestamp-ambiguity counts, and one
`UNKNOWN` per inference.

The Next reader (`lib/forensics/video-window-read-server.ts`) recomputes the whole
report from the retained bytes, checks the exact six-command recipe and pins, the
output closure and parentage, and the child's stdout. The offline verifier
(`scripts/verify-forensic-bundle.py`) recomputes it again with the standard library
and rebuilds the findings. The investigator report verifier accepts F7.4 citations
and the `retained-f74-png/v1` figure recipe.

## Investigator workflow

Coverage-to-Inspection routes by the typed window: F7.2 when it ends at or before
ordinal 8,191, F7.4 when it ends later, never split. The routed instrument also sets
the window size: F7.4 accepts 1–16 frames, so a one-frame late gap is proposed as that
frame, while F7.2 keeps its 2–16. The panel shows the chosen instrument, its revision
and limits; only **Inspect selected interval** admits.
Queued, running, cancelled, refused and completed attempts are listed; coverage
changes only from a completed receipt's own coverage finding. The F7.4 workbench
shows the exact native stills at their verified ordinals, identity and timing, the
census and probe, prefix timestamp ambiguity, the navigation coordinate
relationship (the source's latest navigation receipt, compared at each measured
ordinal on raw PTS, picture type and key flag) and the glass box. Findings may cite
the receipt; investigator reports, case reports and exports carry it unchanged.

## Qualification record

On the DGX (`qualification/forensics-f7-4-video-window-20261102/evidence/`), through
the service's own execution (`instrument_run.py`) on the release-candidate native tree:
29/29 planned cases. Exact controls match their construction pixels (FFV1, H.264
lossless with key and non-key starts and AVI, HEVC lossless with B-frame reordering,
VP9 lossless with hidden alt-ref frames, both streams of a two-stream file, frames
before a mid-stream geometry change, ordinals at the 65,535 bound). x264 emits no
B-frames in lossless mode, so H.264 B-frame windows (Elephants Dream, a 1080p
control) and MPEG-4 Part 2 are decoder-relative: they agree with an independent
four-thread complete decode at every ordinal. Real media: Big Buck Bunny (320×180 and
640×359 behind an audio stream) at frame 12,000 and its last frames, Elephants Dream
at 12,000, 15,000 and its last frames. A 1080p window ending at ordinal 16,015 took
about 225 s. Refusals: AV1, a truncated file, a non-media file, an audio stream, a
window past the end, a geometry change, the pixel bound and the ordinal bound.

End to end (`evidence/e2e-run1/`), on disposable state with the compiled candidate
build: Big Buck Bunny 320×180 (14,315 frames) and an AV1 control were admitted
through Cockpit's admission function, executed natively and adopted by Cockpit's
worker. Every retained frame of the 16-frame windows at 8,184 (crossing F7.2's
reach) and 12,000, read back through the compiled routes, matched an independent
complete decode by SHA-256 at its ordinal and agreed with the navigation receipt on
raw PTS, picture type and key flag; so did the window the panel proposed (12,016),
as shown in its identity table. In Firefox at
1920×1080 the late gap proposed F7.4, a window ending at ordinal 8,191 stayed on
F7.2 and one crossing it switched to F7.4. A queued window, cancelled with the real
Stop control, and the refused windows (past the end, AV1) each added zero coverage.
Coverage grew by exactly the 16 frames of the completed window. A finding citing
the receipt, its export, an investigator report and a case report were created
and verified offline. The production preservation snapshot was unchanged. In that
setup no native service was reachable from the private instance, so **Inspect
selected interval** stayed disabled and the harness admitted exactly the
parameters the panel showed.
