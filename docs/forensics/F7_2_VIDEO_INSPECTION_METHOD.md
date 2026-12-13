# F7.2 — later video windows and native-frame inspection

Frozen initial method, 2026-10-26. Analyzer `video-inspection`, revision `1`;
policy/method `video-inspection/v1`; report `forensic-video-inspection/v1`.
Parent: #17;
implementation: #21.
F7.1 `video-timing/v1` and historical reports retain their original contract.

## Requested position and observed identity

The request has exactly `version`, `streamIndex`, `startOrdinal`, `frameCount`.
The default is stream 0, ordinal 0, eight frames. Absolute video stream index is
0–31; start is 0–8190; count is 2–16; end-exclusive must be at most 8192.
The coordinate is **absolute decoder-output ordinal counted from source start**,
not capture order, compressed packet order or a timestamp converted using FPS.

Every inspection decodes sequentially from the immutable source's beginning.
There is no `-ss`, keyframe seek, sorting, rate conversion, requested timestamp synthesis,
native resizing or autorotation. Continuous `showinfo` ordinals establish the
prefix from zero. A separately retained FFprobe frame pass must join the decoded
prefix and every requested frame using stream, geometry, layout, picture/keyframe
facts and available best-effort timestamps. An incomplete or inconsistent join
refuses the complete request. The implementation never returns a smaller window
as if it satisfied the request, clamps to EOF, or substitutes a seek landing.

The FFmpeg filter recipe is `trim=end_frame=<endExclusive>,showinfo,select=...`.
The end-frame bound is applied **before** logging, without a start trim or PTS
reset. Only outputs zero through the requested last ordinal can enter the
captured prefix, and every one must join the independent probe. The retained
prefix must end exactly at that last ordinal; missing or extra rows refuse.
This avoids assigning absolute source ordinals to post-window decoder drain
output. It does not accept an earlier inconsistent trace or discard a mismatch
from an already captured prefix. The old failed trace remains immutable.
The pinned [FFmpeg 6.1.1 trim implementation](https://github.com/FFmpeg/FFmpeg/blob/n6.1.1/libavfilter/trim.c)
forwards the same AVFrame while its zero-based frame count is below `end_frame`;
no `setpts` or time-based selection is used.

The report records requested and actual bounds separately and requires exact
agreement. It records the decoded prefix, the inspected interval and exclusions.
Decoding preceding frames to establish position does **not** constitute analysis
of their cadence or content. Every frame outside the selected interval remains
uninspected. Source end-of-stream is UNKNOWN even if metadata declares an extent.

## Timing domains

Primary PTS is retained raw FFprobe `frame.pts` multiplied by the stream's
positive declared time base, with reduced integer-string rationals. Best-effort
timestamp, frame packet DTS and FFmpeg filter PTS remain distinct. None fills a
missing primary PTS. Rows remain in observed output order, including repeated
or decreasing timestamps; unavailable adjacent pairs are never bridged.

Source-relative time is `(selected raw PTS - source first-frame raw PTS) ×
time base`. It is available only when both raw observations exist. A missing
first-frame PTS makes that clock unavailable; the selection still has ordinal
identity. The report retains the exact observed origin. This is a relative
decoder/demuxer clock, not physical capture time. Container start/duration, rates
and frame counts remain labeled declarations. A navigation range is the bounded
inspection domain, not a measured whole-source duration.

Adjacent intervals, exact histograms/mean/population variance, missing/repeated
PTS and byte-identical native groups use the F7.1 descriptive definitions.
Native equality requires the SHA-256 **and full bytes of every native plane**
under identical geometry/layout/depth. Capture time, codec decode order,
deleted/inserted frames and tampering stay UNKNOWN. Legitimate VFR, stationary
scenes, repeated timestamps and codec reordering are not manipulation findings.

## Display stills and provenance

Selected full native raw frames remain the measurement inputs. A separate batch
of the pinned software FFmpeg converts that exact retained native sequence into
RGB24 PNG stills. Conversion uses a display-only one-frame-per-second sequence
clock to enumerate the raw image files; it never supplies a measurement PTS.
Each still fits inside 512 × 512 without upscaling, with floor-rounded dimensions,
and has at most 1 MiB. Color conversion and resizing are explicit display
operations, with no assertion of colorimetric fidelity or native-byte equality.

Every preview records its selected index, verified output ordinal, native SHA,
PNG SHA/length/dimensions, conversion version and pinned FFmpeg identity. Native
and display bytes are independently rehashed in the sandboxed measurement child.
PNG header/dimensions and RGB encoding are checked. The application adopts each
preview with its exact native artifact as derivation parent; native artifacts
remain children of the acquired original. Read/adoption guards join the frozen
source, request, execution commands, native and PNG bytes, report and receipt.

The browser receives only verified, same-case `display-proxy` artifact URLs.
GET performs no decode or new analysis. Original media is not parsed by the
browser for this feature. Receipt/export preserve the native measurements,
display derivatives, execution and source lineage as separate identities.
Recorded comparisons do not infer synchronized footage or causal relationships.

## Resource and refusal domain

Keep existing CPU admission, Runner, Landlock/seccomp/cgroup boundary,
cancellation and terminal settlement: 2 GiB RAM, 256 MiB scratch, one thread,
120 seconds; 64 retained outputs. No new directory/device/network grants.
Source and aggregate selected native bytes are each at most 128 MiB. Native
formats and fixed geometry retain F7.1's 18 layouts, 16–4096 per axis and at most
4,194,304 pixels. Probe pass: 16,384 packets, at most 16,384 frame records and
16 MiB retained parser/log files. Report: at most 1 MiB. All outputs must also
fit the existing aggregate scratch budget.

Unsupported codec/layout, changing prefix geometry, invalid time base, exhausted
packet/probe/output/time/memory limits, unavailable complete window or unresolved
identity is an explicit refusal/failure, never a relaxed or silently sampled
successful report. This bounded full-prefix method does not promise navigation
through arbitrary-length, high-resolution or expensive-to-decode recordings.

## Fixed controls and acceptance

Freeze construction truth before native execution: recognizable 384-frame
recordings with ordinal labels/patterns, independently specified native identities
and timing, including later windows beyond 256. Include CFR, legitimate VFR,
normal B-frame reorder, nonzero requests, windows straddling keyframe boundaries,
missing timestamps, repeated timestamps, incomplete/malformed input, and declared
source/derivative comparison truth. Where a muxer cannot preserve a repeated or
missing raw timestamp domain, use explicit synthetic observation records for
that arithmetic/refusal branch and label them separately from actual media.

Check exact requested/actual/native/display identities against independent
construction expectations, repeatability, source/native/display/method/decoder
substitution refusal, actual isolation, cancellation/failure settlement, previous
F7.1 reads and offline source-inclusive export. Validate a complete source-closure
production build and the real 1920×1080 case → later region → recognizable
adjacent stills → timing → recorded comparison → receipt/export workflow.

One controlled DGX activation is separately owner-authorized after gates pass.
Preserve F7.1 build `t-eVQ_0SzBI3xTflW3cq1`, all historical records and compatible
rollback artifacts. New journals require a compatible reader; rollback does not
delete or replay records. No GPU, ComfyUI interruption, model/dependency install,
5090 work, F5 research, F7.3/F8 or automatic follow-on. F5 remains EXPERIMENTAL /
UNQUALIFIED; #18 DEFERRED. Deliver one draft PR and stop for owner/GPT-6 review.
