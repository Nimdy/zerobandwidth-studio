# F6.2 pixel-domain method v1 — frozen measurement contract

This is a descriptive CPU instrument. It estimates no processing history,
resampling probability, interpolation kernel or authenticity. F14-A is the
unchanged workspace owner. F5 qualification and its historical results do not
change.

Analyzer ID `pixel-domain`, wire revision `1`, method `pixel-domain/v1`, report
schema `forensic-pixel-domain/v1`. The only admitted public parameters are:

```json
{"version":"pixel-domain/v1","streamIndex":0,"frameOrdinals":[0]}
```

`streamIndex` is an integer 0–31. `frameOrdinals` contains exactly one integer
0–255. There is no measurement setting, threshold, ROI, resizing or automatic
frame choice. Source byte limit: 33,554,432. Actual native dimensions must each
be 16–4096 and their product at most 4,194,304. The report limit is 1,048,576
bytes. The native raw limit is 33,554,432 bytes. Existing CPU limits remain one
CPU, 2 GiB RAM, 256 MiB scratch and 120 seconds. Decoding through ordinal 255
retains the existing 256-observed-frame/60-second checks; one frame is selected.

## Native decode and analysis domain

The existing pinned `ffprobe` / `ffmpeg` tools, `Runner`, rawvideo output,
`showinfo` ordinal/timebase/format checks and source identities remain the owners.
Software decode uses no autorotation, resizing, frame-rate conversion or color
conversion for its native output. The new instrument requests the exact native
format with FFmpeg's strict `+pix_fmt` form. No display proxy is generated or
measured by this instrument. Encoded source, native decoder output and analysis
component are separate identities.

Supported 8-bit native formats and selected components:

| Native formats | Component | Extraction |
| --- | --- | --- |
| `gray` | `gray` | All `width*height` bytes |
| `rgb24`, `rgba` | `red` | First byte of every packed 3- or 4-byte pixel |
| `yuv420p`, `yuvj420p`, `yuv422p`, `yuvj422p`, `yuv444p`, `yuvj444p` | `Y` | First `width*height` bytes |

Red is not called luminance. Alpha and chroma are not analyzed. Values are code
values: no transfer-function linearization, color-management operation, range
expansion, gamma correction or alpha compositing occurs. Missing color metadata
remains null. RGB/red, gray and Y domains, and differing/unknown range or transfer
declarations, must not be presented as interchangeable physical measurements.

Known non-8-bit native formats already supported by the decoder are retained
with their exact raw identity but yield NOT_APPLICABLE with null analysis plane
and metrics. Unknown native formats, excessive dimensions/bytes, unavailable
ordinals and malformed media may fail closed through the existing refusal and
failure receipt path. Neither outcome rewrites or discards acquired evidence.

## Coordinates and formulas

Pixels are row-major. Origin is the top-left integer index `(0,0)`, x increases
right, y down. No wrap, boundary padding or interpolation. The exact convention
literal is `top-left-index(0,0);x-right;y-down;row-major;no-wrap;no-padding`.

Let `p[y,x]` be the selected unsigned byte, `N=W*H`, `S=sum(p)`, `Q=sum(p*p)` and
`mu=S/N`. Summary mean and population variance are in code-value units:
`mean=S/N`, `variance=(N*Q-S*S)/(N*N)`. Min/max are exact byte values.

Horizontal forward-difference energy sums `(p[y,x+1]-p[y,x])^2` over
`H*(W-1)` pairs. Vertical energy uses `(p[y+1,x]-p[y,x])^2` over `(H-1)*W`
pairs. Mean squared difference divides by that pair count. Normalized mean
squared difference additionally divides by `255^2`, and lies in [0,1]. Exact
sums are serialized as unsigned decimal strings, never unsafe JSON integers.

Directional autocorrelation uses only fixed lags `[1,2,4,8]`. For horizontal lag
k, sum `(p[y,x]-mu)*(p[y,x+k]-mu)` over the overlapping `H*(W-k)` pairs and
divide by `sum((p-mu)^2)` over the **entire plane**. Vertical lag k uses
`(H-k)*W` pairs and the same full-plane denominator. This is the axis-restricted
2D extension of the [NIST normalized autocorrelation definition](https://www.itl.nist.gov/div898/handbook/eda/section3/eda35c.htm).
No pair-count compensation, per-row mean, detrending, periodic boundary, window,
FFT, peak selection or statistical confidence bands are applied. Finite borders
attenuate the values; different image sizes or crops change the observations.
Integer accumulators preserve the exact centered products before final finite
floating division. Values are mathematically in [-1,1].

A constant plane has valid zero energies and zero variance. Its autocorrelation
is **NOT_APPLICABLE**, reason `Selected component has zero variance.`, and every
lag value is null. Null is never replaced with zero. Overall applicability is
still APPLICABLE because the other measurements exist. Low nonzero variance
has no fitted threshold and is not silently excluded.

## Exact report shape

All listed keys are present; no optional measurement fields. `sha256` means
lowercase hex64; UUIDs are canonical v4. Floats are finite and never negative
zero. Large exact sums use decimal strings. No paths to original evidence or
host tools appear in this report.

```text
{
  schema: "forensic-pixel-domain/v1",
  method: "pixel-domain/v1",
  applicability: "APPLICABLE" | "NOT_APPLICABLE",
  reason: null | nonempty string,
  input: {evidenceId: UUID, sha256: hex64, byteLength: integer},
  methodSourceSha256: hex64,
  sourceEncoding: {
    formatName: string | null,
    codecName: string | null,
    codecLongName: string | null,
    pixelFormatDeclaration: string | null,
    bitsPerRawSampleDeclaration: string | null
  },
  nativeFrame: {
    sourceEvidenceId: UUID,
    streamIndex: integer,
    decodedOrdinal: integer,
    pts: decimal integer string,
    timeBaseNumerator: positive decimal integer string,
    timeBaseDenominator: positive decimal integer string,
    presentationTime: {numerator: decimal integer string,
                       denominator: positive decimal integer string},
    nativePixelFormat: string,
    bitDepth: integer,
    width: integer,
    height: integer,
    streamColorDeclarations: {
      color_range: string | null,
      color_space: string | null,
      color_transfer: string | null,
      color_primaries: string | null,
      chroma_location: string | null
    },
    orientation: {
      autoRotation: false,
      streamSideDataDeclarations: bounded JSON array,
      perFrameOrientation: "unmeasured"
    },
    decoderBuild: hex64,
    conversionPath: ["software decode",
                     "native <nativePixelFormat> raw planes; no autorotation/no resize"],
    outputSha256: hex64,
    rawByteLength: integer,
    basename: "frame-000.raw"
  },
  analysisPlane: null | {
    component: "gray" | "Y" | "red",
    bitDepth: 8,
    width: integer,
    height: integer,
    sampleCount: integer,
    sha256: hex64,
    byteLength: integer,
    sourceNativeSha256: hex64,
    conversion: "native-component-extraction/v1",
    normalization: "unsigned-code-value/255",
    coordinates: "top-left-index(0,0);x-right;y-down;row-major;no-wrap;no-padding"
  },
  metrics: null | {
    summary: {minimum: integer, maximum: integer, mean: number, variance: number},
    energy: {
      horizontal: {pairCount: integer, sumSquaredDifference: decimal string,
                   meanSquaredDifference: number,
                   normalizedMeanSquaredDifference: number},
      vertical: {same four keys as horizontal}
    },
    autocorrelation: {
      status: "MEASUREMENT" | "NOT_APPLICABLE",
      reason: null | "Selected component has zero variance.",
      normalization: "global-mean/full-plane-centered-sum/v1",
      lags: [
        {lag: 1, horizontal: {pairCount: integer, value: number | null},
                 vertical: {pairCount: integer, value: number | null}},
        {lag: 2, horizontal: {...}, vertical: {...}},
        {lag: 4, horizontal: {...}, vertical: {...}},
        {lag: 8, horizontal: {...}, vertical: {...}}
      ]
    }
  },
  inference: {resampling: "UNKNOWN", interpolationKernel: "UNKNOWN",
              manipulation: "UNKNOWN"},
  limits: {maxInputBytes: 33554432, maxPixels: 4194304, minDimension: 16,
           maxDimension: 4096, maxSelectedFrames: 1, maxDecodedOrdinal: 255,
           maxNativeBytes: 33554432, maxReportBytes: 1048576},
  limitations: nonempty string array
}
```

Source-encoding values are declarations from the same bounded ffprobe result,
not estimates from decoded bytes. `bitsPerRawSampleDeclaration` preserves a
reported string or stringifies an integer; missing/empty becomes null. Side-data
is retained as JSON, not silently stripped; oversized metadata fails its report
bound. `nativeFrame` keeps existing native-frame identities and adds only actual
`rawByteLength`. `analysisPlane.sha256` hashes the extracted **unsigned bytes**,
not floats or a rendered visualization. Its byteLength and sampleCount equal N.
The retained native-decoded output plus the fixed extraction are sufficient to
reproduce that byte identity; a separate plane artifact is not required.

The native raw output's adopted artifact must independently match basename,
outputSha256, rawByteLength and role `native-decoded`. The controller and Cockpit
bind the report input to the frozen original evidence. The child method source
hash must match its registered exact owned script. Report basename is
`report.json`, media type `application/json`, role `analysis-report`.
The small exact child-input metadata is separately retained as
`pixel-input.json`, role `analysis-report`; it is execution configuration, not a
second finding. The original is decoded only by the existing sandboxed decoder.
The owned measurement child reads only the bounded exact native raw file and
this service-owned metadata through existing Runner read-file grants.

## Bounded controls and interpretation

Use one owned small corpus, declared before applying this instrument: source,
nearest/bilinear/bicubic up/down, crop/translation, JPEG recompression, a constant
negative and malformed media. Preserve generator/tool versions, exact commands,
source/parent hashes, dimensions and encoded identities. Analytic checkerboards,
constant planes and ramps provide independent closed-form numerical tests.
For a 0/255 alternating checkerboard, normalized energies equal 1 and horizontal
lag k equals `(-1)^k*(W-k)/W`; vertical is analogous with H. A constant plane has
zero energy and undefined autocorrelation. These are mathematical controls, not
capture nulls. Transformed controls establish bounded numerical behavior and
repeatability, not sensitivity or false-positive rates.

A change in these measurements can result from scene content, framing, borders,
encoding, component/range/transfer declarations or legitimate processing.
Neither similar nor different measurements identify manipulation, interpolation
history, AI generation, a device, or an acquisition time. Unsupported output,
constant-plane abstention, failure receipts and UNKNOWN remain visible.
