# F7.1 — bounded video timing and native duplicate observations

Frozen method and report contract, 2026-10-26. Analyzer `video-timing`, protocol
revision `1`; method `video-timing/v1`; report `forensic-video-timing/v1`.
This instrument describes one contiguous selected interval. It is not a deletion,
insertion, forgery or capture-time detector. No F5 scientific method changes.

## Policy and limits

The closed policy is
`{"version":"video-timing/v1","streamIndex":0,"startOrdinal":0,"frameCount":16}`.
`streamIndex` is an absolute input stream index, integer 0–31, whose actual type
must be video. `startOrdinal` is 0–254, `frameCount` is 2–32, and their sum must
be at most 256. There are no other parameters, thresholds or adaptive choices.
The controls use `frameCount:8`.

The exact report `limits` object is:

```json
{"maxInputBytes":134217728,"maxPixels":4194304,"minDimension":16,"maxDimension":4096,"maxSelectedFrames":32,"maxDecodedOrdinal":255,"maxNativeBytes":134217728,"maxProbePackets":512,"maxProbeFrameRecords":512,"maxProbeBytes":4194304,"maxReportBytes":1048576}
```

The existing CPU worker, Runner, cancellation/budget checks and
Landlock/seccomp/cgroup sandbox remain authoritative: 2 GiB RAM, 256 MiB scratch,
one thread, 120 seconds. The owned stdlib-only measurement script runs as a
pinned existing Python child with `-I -B -S`; it is not a decoder. No new package,
interpreter, directory grant, GPU path, model, service or scheduler is introduced.

Decode only with the current pinned FFmpeg/FFprobe and the F3 supported native
formats. Selected geometry and format must remain fixed; dimensions are 16–4096
per axis, at most 4,194,304 pixels; aggregate selected raw output is at most
128 MiB and must fit the existing scratch budget. Full native planes are retained;
no resize, autorotation, color conversion, range expansion or display proxy.
FFmpeg uses strict `+pix_fmt`, `-copyts`, `-fps_mode passthrough` and one software
thread. No `-r`, `setpts`, `fps`, seek or requested timestamp generation is used.

## Timestamp observation and order

`outputOrdinal` means sequential decoder/filter output-frame ordinal from zero,
as observed by `showinfo` before selection. It is not bitstream decode order.
Rows stay in that order, even when PTS repeat or decrease; they are never sorted.

FFmpeg 6.1.1 replaces frame PTS with best-effort time and can extrapolate missing
time before filters. Consequently `showinfo` PTS alone cannot establish source
PTS availability. A bounded, separately retained FFprobe `-show_frames` pass
records raw `frame.pts`, `best_effort_timestamp` and `pkt_dts` separately. It reads
from the beginning with a fixed 512-packet prefix budget for the selected stream;
at most 512 frame records / 4 MiB JSON are admitted. Ordinal, selected stream,
geometry, native format and picture type must join to the actual selected FFmpeg
output. Failure to join the entire requested interval is an explicit refusal,
never a convenient smaller successful sample.

Primary presentation observations use only FFprobe `frame.pts` and the positive
stream time base. Missing/N/A PTS remains null with reason
`FFprobe frame.pts is unavailable; no fallback timestamp is substituted.`
`bestEffortTimestamp`, `pktDts` and `filterPts` remain separately labeled raw
observations and never fill that null. These are decoder/demuxer observations,
not proof of a physical capture clock or unmodified container timestamp. Frame
and packet DTS, picture type and codec reordering do not establish a complete
bitstream decode order; that inference remains UNKNOWN.

Integer ticks use canonical signed decimal strings within signed 64-bit bounds.
All derived rationals are reduced `{numerator:string,denominator:string}` with
positive denominator, no leading zeros or negative zero; zero is `0/1`.
No floating-point arithmetic enters comparisons or summaries. Time base uses
positive numerator and denominator, each at most signed 32-bit maximum.

For adjacent selected outputs i,j, when both raw PTS exist:
`deltaSeconds = (pts[j]-pts[i])*timeBase`. The fixed classes are POSITIVE, ZERO,
NEGATIVE, UNKNOWN. Unknown pairs are not bridged. `samePrimaryPTS` is null for
such a pair; otherwise it is exact tick equality. Missing frames are never
invented from a large delta. Legitimate VFR, changing cadence and normal codec
reordering are compatible with these observations.

The exact-delta histogram includes positive, zero and negative eligible pairs,
sorted by rational value. Minimum, maximum, arithmetic mean and population
variance (`sum((delta-mean)^2)/eligiblePairs`) use those same pairs. No eligible
pairs means null summaries. Summary status is COMPLETE when every pair is
eligible, PARTIAL when some are eligible, otherwise NOT_APPLICABLE. Repeated PTS
groups include any equal available primary PTS, including nonadjacent rows.
`decreasingPairs` records adjacent NEGATIVE observations only.

## Native duplicate definition

A repeated-content group requires SHA-256 equality and an actual full-byte
comparison of retained native raw files under the same format, dimensions and
bit depth. A hash collision with unequal bytes is refused. No component-only,
proxy, perceptual similarity or approximate threshold is used. Groups contain
all selected ordinals sharing bytes, only groups of at least two, ordered by
first ordinal. `sameNativeBytes` on adjacent pairs is independent of timestamps.
A static/frozen scene can legitimately have identical native images at distinct
PTS. No finding identifies a duplicated or inserted item of evidence.

## Closed report schema

Every object below is closed. Nulls are explicit, not omitted. The following
TypeScript-like notation defines exact keys; `R` is the normalized rational above,
`S` is a 64-lowercase-hex SHA, and `D` is bounded nullable declaration text.
All frame and duplicate ordinal arrays preserve ascending output ordinal.

```ts
{
 schema:'forensic-video-timing/v1', method:'video-timing/v1', methodSourceSha256:S,
 input:{evidenceId:string,sha256:S,byteLength:number},
 policy:{version:'video-timing/v1',streamIndex:number,startOrdinal:number,frameCount:number},
 sourceEncoding:{formatName:D,codecName:D,codecLongName:D,pixelFormatDeclaration:D,
   timeBase:R,rFrameRate:D,avgFrameRate:D,startPts:D,durationTs:D,nbFrames:D},
 decoder:{ffmpegSha256:S,ffprobeSha256:S,order:'decoder-output-frame-order',
   decodeOrder:'UNKNOWN',conversionPath:['software decode','full native raw planes; no autorotation/no resize/no color conversion']},
 nativeLayout:{nativePixelFormat:string,bitDepth:number,width:number,height:number,rawByteLengthPerFrame:number},
 retained:{header:{basename:string,sha256:S,byteLength:number},
   frameProbe:{basename:string,sha256:S,byteLength:number},
   decoderLog:{basename:string,sha256:S,byteLength:number}},
 coverage:{requestedStartOrdinal:number,requestedFrameCount:number,observedFrameCount:number,
   firstOrdinal:number,lastOrdinal:number,contiguous:true,selectionComplete:true,
   probePacketLimit:512,probeFrameRecords:number,decodedPrefixLastOrdinal:number,
   outsideInterval:'uninspected',sourceEndOfStream:'UNKNOWN',stopReason:'requested-count'},
 frames:Array<{outputOrdinal:number,selectedIndex:number,rawPts:string|null,
   bestEffortTimestamp:string|null,pktDts:string|null,filterPts:string|null,
   presentationTime:R|null,timestampStatus:'AVAILABLE'|'UNKNOWN',timestampReason:string|null,
   pictureType:'I'|'P'|'B'|'S'|'SI'|'SP'|'BI'|'?',keyFrame:boolean,
   basename:string,outputSha256:S,rawByteLength:number}>,
 adjacentIntervals:Array<{fromOrdinal:number,toOrdinal:number,deltaSeconds:R|null,
   classification:'POSITIVE'|'ZERO'|'NEGATIVE'|'UNKNOWN',sameNativeBytes:boolean,
   samePrimaryPTS:boolean|null}>,
 cadenceSummary:{status:'COMPLETE'|'PARTIAL'|'NOT_APPLICABLE',eligiblePairs:number,
   unavailablePairs:number,histogram:Array<{deltaSeconds:R,count:number}>,
   minimumSeconds:R|null,maximumSeconds:R|null,meanSeconds:R|null,
   populationVarianceSecondsSquared:R|null,missingPTSOrdinals:number[],
   repeatedPTSGroups:number[][],decreasingPairs:number[][]},
 duplicateGroups:Array<{nativeSha256:S,ordinals:number[]}>,
 inferences:{deletedFrames:'UNKNOWN',insertedFrames:'UNKNOWN',tampering:'UNKNOWN',
   captureTime:'UNKNOWN',decodeOrder:'UNKNOWN'},
 limits:/* exact object above */,limitations:string[]
}
```

The artifact basename is `report.json`. The child input is `timing-input.json`,
schema `forensic-video-timing-input/v1`, containing the same `input`, `policy`,
`sourceEncoding`, `decoder`, `nativeLayout`, `retained`, `coverage` and `frames`
fields as the report. Input frames omit only the three derived fields
`presentationTime`, `timestampStatus`, `timestampReason`. Retained raw outputs
are `frame-000.raw` through `frame-031.raw`, indexed by selectedIndex. Their
receipt role is `native-decoded`. All source/probe/log/input/report files have
separate receipt identities. All retained header/frameProbe/decoderLog files and
`timing-input.json` have role `analysis-report`; raw frames alone have role
`native-decoded`. The new `video_timing` command alone additionally records `scriptSha256` from
its actual pinned script recipe; pre-seal/read guards join it to
`methodSourceSha256`, and join FFmpeg/FFprobe executable pins independently.
Existing command-record shapes remain unchanged. No circular self-hash is placed
in the report.

Example arithmetic for two available frames (illustrative, not evidence):

```json
{"rawPts":"1","timeBase":{"numerator":"1","denominator":"25"},"presentationTime":{"numerator":"1","denominator":"25"},"nextRawPts":"3","deltaSeconds":{"numerator":"2","denominator":"25"},"classification":"POSITIVE"}
```

## Fixed control construction and independent expectations

Eight tiny 64×48 eight-frame controls are frozen before generation: lossless CFR;
legitimate VFR; deliberate repeated native frames; legitimate static/freeze;
timestamp-gap derivative; H.264 B-frame/reordering control using the existing
libx264 encoder if supported; timestamp-less elementary stream; malformed bytes.
Encoded derivative lineage names exact parent source SHA. Generation records
pinned tool hashes and exact commands; no download or installation.

CFR PTS `[0,1,2,3,4,5,6,7]/25` yields seven intervals `1/25`, zero variance.
VFR `[0,1,3,4,6,7,9,10]/25` yields `{1/25:4,2/25:3}`, mean `2/35`, population
variance `12/30625`. Gap `[0,1,2,3,7,8,9,10]/25` yields `{1/25:6,4/25:1}`,
the same mean `2/35` but variance `54/30625`; neither implies deletion.
Repeated labels `[A,B,B,C,D,D,E,F]` yield groups `[1,2]`, `[4,5]` and two
adjacent equalities. Eight legitimate static frames yield one group `[0..7]`
and seven adjacent equalities despite distinct CFR timestamps. Pure synthetic
records separately exercise absent, repeated and decreasing PTS, rational
normalization and partial timing coverage without relying on a muxer accepting
invalid timing. A timestamp-less control must not promote synthesized filter
PTS to primary timestamps. Unsupported construction is reported, not substituted.

## Primary implementation references

- [FFmpeg 6.1.1 decoder timestamp processing](https://github.com/FFmpeg/FFmpeg/blob/n6.1.1/fftools/ffmpeg_dec.c): best-effort replacement and extrapolation before filters.
- [FFprobe 6.1.1 frame writer](https://github.com/FFmpeg/FFmpeg/blob/n6.1.1/fftools/ffprobe.c): distinct raw pts, pkt_dts and best-effort fields.
- [FFmpeg showinfo](https://ffmpeg.org/ffmpeg-filters.html#showinfo): sequential filter input ordinal and input-pad time base.
- [FFprobe interval documentation](https://ffmpeg.org/ffprobe.html): packet-count read bounds are not a promise of a whole-video or exact-frame interval.
