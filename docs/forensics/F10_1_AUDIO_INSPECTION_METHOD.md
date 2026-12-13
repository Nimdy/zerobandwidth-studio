# F10.1 native audio inspection — frozen implementation contract

Owner-authorized engineering under the [continuous directive](CONTINUOUS_DELIVERY.md),
issue #27, roadmap #17.
Method definitions were fixed before native validation; this document is a
contract, not evidence of execution or scientific qualification.

## Purpose and native tool identities

Method `audio-inspection/v1` measures a source-bound finite decoder-output audio
window through the existing CPU Runner, isolation, immutable evidence, receipt,
derivation, comparison and offline-export owners. It adds one F14-A audio
workbench. No new media server, model, classifier, training, GPU work, ComfyUI
operation, RTX 5090 activity or F5 research.

The retained installed tool metadata is **FFmpeg / FFprobe 6.1.1-3ubuntu5**, ARM64:

| Tool or library | Existing retained identity |
| --- | --- |
| `/usr/bin/ffmpeg` | SHA-256 `dbb8cc21c4b4e0e9bbb750cf74f7af6b023199e1b311eb2f6aec31c9722ceb88`, 330120 bytes |
| `/usr/bin/ffprobe` | SHA-256 `94aeaba8eb9cd72e48310674718fef2a71d0c57c1f592612e90e252c515d9d6c`, 204064 bytes |
| libavutil | 58.29.100 |
| libavcodec | 60.31.102 |
| libavformat | 60.16.100 |
| libavfilter | 9.12.100 |
| libswresample | 4.12.100 |

These executable/version records were read from the original archived CPU
capsule metadata at
`forensics-f4-20260930/forensics-f4-capsule-v7.json`, descriptor SHA
`c03d3be2caa02ed8b89e66a060f132e595a86b05831ade83080bc278e632a3bb`,
and matched the actual retained F8.1 native command records in
`forensics-f8-1-capture-residual-20261027/evidence/native-capture-residual/RESULT.json`,
SHA `36c5dc34db733f6e8745e902846db37042adc78c173fd51ec5e93bb5a15bcfb5`.
The old descriptor is historical metadata, **not** replacement authority for the
current CPU capsule `47b11e0d7b417fccdc79fb65c811f61a10bde2626be7481889dd60d814728e37`.
Root separately confirmed the original current capsule's metadata. No binary,
package, capsule or library was modified or executed to prepare this draft.

Design references below use official upstream **n6.1.1** sources. Ubuntu's exact
installed build must still pass targeted native controls; upstream documentation
is not evidence that the proposed commands ran on DGX. Do not substitute n8
behavior or install another FFmpeg version to satisfy the method.

## Source, selection and finite resource domain

Exactly one immutable acquired original in an open existing case, no larger than
128 MiB. Select one explicit global audio stream index 0–31. An optional explicit
different video stream index enables the packet-timestamp observation below;
absence of a suitable video stream leaves that observation unavailable.
Container/codec/sample-rate/bit-depth/layout declarations remain identified
declarations, separate from actual decoded samples and observed frame metadata.

Eligible observed decoder formats are `s16`, `s16p`, `s32`, `s32p`, `flt`,
`fltp`, with constant format, rate and channel order/count throughout the
observed prefix. Rate must be a positive integer no greater than 192000 Hz;
channel count is 1–8. This supports ordinary integer PCM and float32 AAC decode
without a WAV-only restriction. It does not promise every container or codec
will decode within the frozen resource limits. U8, double, S64, unknown formats
and changing rate/format/layout refuse; there is no conversion fallback.

“Sample frame” means one sample for each channel at one decoder-output ordinal.
It is not an AVFrame, packet, video frame or independently measured physical
capture event. Requested selection is `[startSample, startSample+sampleCount)`,
with integer `startSample >= 0` and `2 <= sampleCount <= 262144` per channel.
Require all requested samples and their complete covering decoder AVFrames.

Decode continuously from source start, never seek. Retain the complete decoded
prefix through the last covering native AVFrame. The **observed complete prefix
end**, not merely the requested end, must be no greater than both 2880000 sample
frames/channel and `60*observedSampleRate`. A request too close to the cap to
retain its whole last AVFrame refuses. Record decoded prefix first/last sample,
actual AVFrame ordinals/counts, requested/actual selected sample ordinals and
selected offsets within retained AVFrames. Outside coverage is uninspected;
whole-source duration/end-of-stream remains UNKNOWN unless directly observed.

Use no more than 16384 bounded native AVFrame records and 16384 bounded initial
packet records. Source/header and frame/packet probes start from the beginning,
with no interval seek. Each native AVFrame must contain 1–65536 sample frames.
If retained observations cannot resolve the full prefix/selection within those
bounds, refuse rather than guess or issue another seek.

Keep one CPU/thread, 2 GiB RAM, 256 MiB scratch and 120 seconds. Maximum retained
native prefix is `2880000*8*4 = 92160000` bytes; the selected raw is at most
8388608 bytes. The full scratch admission includes source staging if any,
retained probes/logs/configuration, prefix, selected raw, WAV and report. Proposed
artifact ceilings: header 1 MiB, frame probe 8 MiB, packet probe 4 MiB, decoder
log 4 MiB and report 4 MiB. Reserve remaining space explicitly for command logs,
configuration and WAV header; reject any actual aggregate exceeding 256 MiB.
Do not increase resources, use a GPU or claim maximum-size performance before
the native bound is measured.

## Frozen decoding, packing and sample identity

The header and bounded frame observations identify the supported native format
and complete prefix AVFrame count needed for the selection. The ordinary
existing pinned FFmpeg then decodes from start and retains that prefix as
explicit little-endian packed PCM. No sample rate, channel count/order,
numerical sample precision or amplitude change is permitted.

Use source-preserving timestamps (`-copyts`, no `-start_at_zero`), explicit
stream mapping, one thread, bounded allocation, no video/subtitle/data output,
strict decode errors and no implicit conversion filters. Do not use `-ss`,
timestamp-generation flags, `asetpts`, `asettb`, `asetnsamples` padding, async
audio correction, silence insertion/removal, normalization, gain, dither,
rematrixing or decoder-error concealment as a rescue path. Disable channel
layout guessing; unavailable speaker labels stay UNKNOWN and channels are
identified by native decoder order.

Place a named `ashowinfo` immediately after the audio buffer source and before
any packing conversion. For a packed native input, encode to its same-width LE
PCM representation directly. For a planar native input, permit exactly one
explicit same-width planar-to-packed operation through existing libswresample:
same sample format scalar type, same observed rate and same observed channel
layout/order; async=0, dither_method=0, no first_pts override and no force-resample
flag. The only requested change is packing. A downstream named `ashowinfo`
records the packed output. Missing or contradictory format negotiation refuses.
Never construct filter expressions from unchecked metadata strings.

Stored mappings are fixed:

| Native representation | Retained scalar encoding |
| --- | --- |
| s16 / s16p | signed 16-bit LE, packed in native channel order |
| s32 / s32p | signed 32-bit LE, packed in native channel order |
| flt / fltp | exact IEEE-754 binary32 LE bits, packed in native channel order |

Retain source and packed `ashowinfo` AVFrame ordinal, raw PTS, rate, format,
channel count/layout, nb_samples, combined checksum and plane checksums.
`ashowinfo` uses Adler-32 with **seed zero**, excludes alignment padding and
combines planar data in plane order. Reconstruct each native plane from the
retained packed bytes at the exact cumulative AVFrame boundary; verify its
seed-zero checksum, combined checksum, native format, count and ordering.
Verify the packed frame checksum too. Any mismatch or missing record refuses.
[FFmpeg n6.1.1 ashowinfo source](https://raw.githubusercontent.com/FFmpeg/FFmpeg/n6.1.1/libavfilter/af_ashowinfo.c)

Adler-32 is an execution consistency check, not cryptographic acquisition
identity. Hash retained prefix/selection bytes with SHA-256, freeze the exact
decoder/packing command and require independent numerical/native packing
controls. Do not call checksum agreement proof of source authenticity or
equivalence to unknown original physical samples.

FFmpeg `-frames:a` bounds encoded outputs and can expose frame-reblocking
behavior. Acceptance requires actual source/packed counts, checksums and raw
byte length to agree exactly with the complete observed prefix; command exit
zero alone is insufficient. No silent truncation or relabeling of a different
window. The selected raw is the exact contiguous byte slice
`prefix[start*C*B:(start+N)*C*B]`, with C channels and B bytes/scalar; record both
identities and the source AVFrame/offset map.

The FFmpeg native PCM encoder's same-width serialization is an implementation
basis, not a measurement result. The actual 6.1.1-3ubuntu5 pack/encode path must
preserve every retained scalar bit in focused controls.
[FFmpeg n6.1.1 PCM source](https://raw.githubusercontent.com/FFmpeg/FFmpeg/n6.1.1/libavcodec/pcm.c)

## Exact timing and partial coverage

Do not assume an audio filter timebase of `1/sampleRate`. In n6.1.1 the audio
buffer source logs its actual `tb:num/den samplefmt:... samplerate:... chlayout:...`
at verbose level. Retain and parse the uniquely bound graph-source record,
with source `ashowinfo` immediately downstream and no timebase-changing filter.
Reconfigured or ambiguous graph records refuse the time association. If a
supported exact timebase is unavailable, retain ordinal/sample measurements
with explicit timing UNKNOWN; never invent a clock.
[FFmpeg n6.1.1 audio buffer source](https://raw.githubusercontent.com/FFmpeg/FFmpeg/n6.1.1/libavfilter/buffersrc.c)

Preserve separately: FFprobe raw frame PTS and stream timebase; FFmpeg source
filter PTS and observed filter timebase; best-effort timestamp; packet DTS/PTS;
declared stream start/duration/count; decoder-output AVFrame ordinal; cumulative
sample ordinal; and requested/actual selected offsets. Join frame observations
by continuous decoder ordinal and exact sample counts/layout, not by sorting or
deduplicating PTS. Repeated/missing/decreasing timestamps do not reorder samples.
If two tool observations cannot be joined defensibly, refuse that association.

With available exact frame-start PTS p and timebase t, sample offset k has
presentation position `p*t + k/rate` under that decoded frame's sampling
semantics. Keep the raw frame-start identity; mark within-frame interpolation
explicitly. Source-relative time subtracts the first observed source PTS only
when that origin is available. No timestamp becomes physical capture time.

For consecutive decoded AVFrames, report exact timing residual
`nextPTS*tb - currentPTS*tb - currentNbSamples/rate` when both clocks are
available. Zero means agreement under those observations; positive/negative
residuals describe a timestamp gap/overlap, not deleted/inserted audio. Missing
clock information yields UNKNOWN. Preserve codec delay/priming/skip-sample
side-data declarations as declarations rather than silently subtracting them.

Sample duration `N/rate` is occupied decoded-sample duration. It may differ from
the elapsed PTS span if timestamp gaps or overlaps occur. No zeros are inserted
to make them agree. Declared total duration is not whole-track verification.

## Frozen per-channel arithmetic

Retain native channel index, declared label or UNKNOWN, actual sample count N,
signed native extrema, exact sum and sum of squares, zero count, zero-run count
and longest observed zero run. A run touching a selection boundary is explicitly
clipped to coverage; it does not establish the run's duration outside the window.
Retain at most the first 32 zero-run locations with total count/truncation.

Use exact integer q and scale D for each native scalar value v=q/D:

- s16: q is signed decoded integer, D=32768.
- s32: q is signed decoded integer, D=2147483648. A source declaration of 24
  significant bits does not turn its S32 carrier into a measured 32-bit ADC.
- float32: D=2^149. From raw sign s, exponent E and mantissa M, E=0 gives
  `q=(-1)^s*M`; 1<=E<=254 gives `q=(-1)^s*(2^23+M)*2^(E-1)`.
  E=255 is nonfinite and refuses the selected measurement. +0/-0 both have q=0
  for digital-silence arithmetic, while raw byte identity and signed-zero counts
  remain available. Above-unity finite float32 values remain supported.

For each channel:

| Quantity | Exact definition |
| --- | --- |
| Digital-zero fraction | `count(q==0)/N` |
| Peak magnitude | `max(abs(q))/D` |
| Mean amplitude | `sum(q)/(N*D)` |
| Mean square | `sum(q*q)/(N*D*D)` |
| RMS amplitude | labelled approximate `sqrt(meanSquare)`; exact mean square remains authoritative |
| Maximum adjacent sample step | `max(abs(q[i+1]-q[i]))/D`, over N-1 consecutive decoder-output sample pairs |

Retain exact integer counts/sums and reduced signed rationals. Python int and
TypeScript/offline arbitrary-precision arithmetic are mandatory; permit at most
256 decimal digits per exact integer string. Do not reuse smaller 80/96-digit
rational parsers that cannot represent finite float32 squared totals. Numeric
display approximations are labelled, finite and never used for identity or exact
comparisons. Zero RMS does not become negative-infinity JSON or a probability.

For integer domains, record literal digital minimum/maximum code counts. For
float32, record exact ±1 and beyond-unity counts. Label these digital
endpoint/full-volume observations, **not confirmed clipping or analog sensor
saturation**. Record maximum-step occurrence count and first 32 ordinal pairs,
with truncation and any associated AVFrame boundary/timestamp uncertainty.
No fitted threshold, severity, anomaly ranking, editing inference, speaker
identification or voice-cloning verdict.

## Optional bounded A/V timestamp observation

For the explicitly selected audio and optional video streams in the same
original, retain their first observed demuxed packet IDs/order, raw PTS, DTS,
timebases and duration declarations from the bounded initial packet sample.
If both PTS values exist, report exactly
`firstAudioPTS*audioTimeBase - firstVideoPTS*videoTimeBase`.
This is first-observed **packet presentation timestamp difference**, not first
audible sample alignment, captured A/V synchronization or physical clock proof.
Do not use minimum/sorted PTS or replace absent PTS with DTS/start_time/zero.
AAC priming and video reorder can explain offsets without an editing claim.
If unavailable within the fixed packet sample, report UNKNOWN, no follow-up seek.

## Governed WAV derivative and F14-A workflow

Retained output basenames are `audio-01-prefix.raw`, `audio-02-selected.raw` and
`audio-03-preview.wav`. Their lexical order admits both native artifacts before
the WAV derivative, whose exact direct native parent is the selected raw artifact.

After native selection/measurement, create a separately identified bounded WAV
preview whose data chunk is **byte-identical to the selected packed PCM**.
Use PCM integer or IEEE-float WAV according to the retained scalar domain, exact
rate/channel order and appropriate truthful layout metadata. No normalization,
resampling, width conversion, clipping, padding, rematrixing or silent stereo
conversion to make a browser play it. Unsupported browser playback is visibly
unavailable; native measurements and raw download remain.

WAV header/length/format/rate/channels and data-chunk equality are verified at
adoption/readback/export. Hash WAV separately and give it only this analyzer's
closed display-proxy lineage to the exact selected native artifact. No generic
derived-artifact permission. The browser receives only that governed WAV route,
never original untrusted media as an audio/video element or WebAudio input.
Playback is a display derivative, not a measurement or verified timing clock.
Timestamp gaps are not filled; disclose that playback concatenates the inspected
decoder-output samples and may not reproduce elapsed container time.

Within the existing F14-A evidence/task/inspector flow, show selected original,
audio stream declarations versus actual native domain, requested/actual interval,
per-channel quantities and zero-run/step locations, exact timing/gap and A/V
packet observations, unavailable coverage and UNKNOWN claims. Keep parent receipt,
native/derivative provenance, recorded comparisons, failure history, notes and
export controls in the accepted shared workspace. No parallel dashboard.

## Focused correctness, refusal and preservation controls

Freeze known numerical fixtures and media construction before validation:

1. Integer PCM constant, ramp, known steps, all digital zeros, legitimate silence
   intervals and literal endpoint plateaus. Independent exact per-channel oracle.
2. Distinct channel signals and isolated channel changes, including multichannel
   ordinal identity. No assumption that matching values prove equal origins.
3. Finite float32 ±0, subnormal, exact ±1, above-unity values and representable
   known fractions; nonfinite values refuse. Preserve raw bit identity.
4. Known sample window after nonzero start and across native AVFrame boundaries;
   prefix/selection ordinals and exact selected raw slice independently verified.
5. Controlled AAC from owned synthetic audio with its expected lossy nature
   declared. Actual decoder/packing checksum identities and exact metrics on the
   decoded retained bytes, not an expectation of source-PCM byte equality.
6. Legitimate timestamps, explicit PTS gap/overlap/offset, missing/repeated PTS,
   priming declarations and A/V video packet reorder. No time sorting or filling.
7. Wrong/missing audio stream, malformed/truncated/odd-sized PCM, unsupported
   scalar depth, NaN/Infinity, rate/layout change, metadata/raw substitutions,
   byte/count/checksum mismatch, incomplete and excessive selection/prefix.
8. Actual CPU sandbox/no-network/GPU-denial checks, bounded resources,
   persisted-child cancellation and terminal settlement through existing owners.
9. Existing records/reader preservation, exact receipt/output binding, standalone
   offline metric recomputation and WAV data equality, export with source bytes.
10. Complete proposed production closure/build, isolated real 1920×1080 F14-A
    browser workflow and one gated CPU activation under the continuing directive.

All fixtures are controlled numerical/engineering evidence. No physical-camera,
speaker, recording-authenticity or population manipulation-detection qualification
follows. Failures are preserved and affected routine engineering checks may be
corrected and rerun within the directive; the frozen arithmetic, identity,
coverage and no-seek/no-silent-conversion requirements remain.
