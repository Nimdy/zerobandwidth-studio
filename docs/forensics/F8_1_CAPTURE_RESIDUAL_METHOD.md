# F8.1 capture residual comparison — engineering contract

Owner implementation authorization: continuous development directive,
2026-10-27. Issue #25,
roadmap #17.
The [approved proposal](F8_1_CAPTURE_RESIDUAL_REPEATABILITY_PROPOSAL.md) retains
its prospective physical-capture controls; this implementation does not acquire
that cohort or claim to satisfy those scientific gates.

Scientific status is exactly **NOT_DEMONSTRATED — PHYSICAL REFERENCE COHORT
MISSING**. Engineering acceptance does not constitute HUMAN KEEP, PRNU
identification, sensor repeatability, device attribution or authenticity
qualification. Demonstration inputs and synthetic controls are explicitly
CONTROLLED_DEMONSTRATION, never independently captured camera references.

## Frozen input and arithmetic

Analyzer `capture-residual`, revision `1`, method
`capture-residual-repeatability/v1`. The public policy is exactly:

```json
{"version":"capture-residual-repeatability/v1","inputKind":"CONTROLLED_DEMONSTRATION"}
```

Select four complete sealed parent receipts ordered JPEG-A, pixel-A, JPEG-B,
pixel-B. They must describe exactly two acquired originals in one case. Each
pair joins the exact same evidence/original bytes, specification and receipt
materials, adopted report/native raw artifacts and remaining output closure.
No original decode or seek occurs in the new instrument. Copies or new evidence
IDs do not establish independent physical exposures.

Require complete APPLICABLE F6.1 and F6.2 reports: fully parsed 8-bit SOF0/SOF2
JPEG, no trailing bytes, source/native dimensions agreeing, stream/ordinal 0,
and native 8-bit gray or Y. Both sources must match native format, dimensions,
component, decoder/method and recorded color/range/transfer/orientation domain.
Unknown declarations remain UNKNOWN. Higher depths, RGB/red, mismatches,
partial/missing/substituted parents and unbounded closures refuse. Previously
accepted F6/F7 policies, reports and readers remain unchanged.

F6.2 retains full raw bytes; its plane record is a hash/extraction description.
Verify the raw and rederived gray/Y plane identities. At each interior sample:

```text
r = 9*center - sum(all nine samples in its 3×3 neighborhood)
N = (width-2)*(height-2)
SA=sum(rA); SB=sum(rB); QA=sum(rA²); QB=sum(rB²); QAB=sum(rA*rB)
QD=QA+QB-2*QAB
varianceA=(N*QA-SA²)/(81*N²)
varianceB=(N*QB-SB²)/(81*N²)
covariance=(N*QAB-SA*SB)/(81*N²)
halfDifferenceEnergy=(N*QD-(SA-SB)²)/(162*N²)
```

Exact accumulators use decimal strings; reduced rational results use arbitrary-
precision integers. Values describe filtered decoded code values squared, not
linear brightness or physical sensor noise. No fitted thresholds, score,
normalization by a noise estimate, registration, resampling, ROI search or
parameter rescue. Border samples remain unavailable rather than zero. Endpoint
counts refer to digital 0/255, not independently verified sensor saturation.
Zero variance is recorded without inventing a similarity coefficient.

## Closed execution and display provenance

The resolved specification freezes exact canonical materials and seals for all
four receipts/specifications. Only the exact enumerated adopted output artifacts
are admitted; no generic derived-file permission is introduced. Maximum 64
inputs, 196,608 parameter bytes, 192 MiB input closure, two 4,194,304-pixel
rasters and 64 MiB aggregate raw data. The existing 256 KiB protocol envelope
is unchanged. Oversized parent materials refuse rather than widen the boundary.

Use existing one-CPU, 2 GiB RAM, 256 MiB scratch and 120-second limits, Runner,
Landlock/seccomp, no network, cancellation and settlement. One owned stdlib
measurement command receives only its configuration, exact JPEG/pixel reports
and two raw files. It has no original, image decoder or display input grant.

F6.2 has no retained display PNG. Two separate pinned FFmpeg raw-to-RGB8 PNG
conversions create display-only derivatives: maximum 512 pixels on the long
side, fixed bilinear scale, no original decode. Their direct parents are the
corresponding exact adopted F6.2 raws and source evidence, not a generic case
artifact. The new analyzer-specific adoption/readback/export checks enforce
this mapping and exact commands. Images never substitute for native measures.

Retain configuration, three commands' stdout/stderr, the report and two PNGs.
Admission, prelaunch, adoption, sealing, readback and offline verification rejoin
the exact source/parent closure. Existing receipt/export owners recursively
retain original acquisitions and parent derivations. The standalone verifier
checks the new closed lineage and recomputes integer observations from exported
retained raw bytes without decoding originals.

## Investigator experience and engineering acceptance

Use F14-A's existing case/evidence rail. Select acquired source A and source B,
choose their complete F6.1/F6.2 receipts, freeze the pair and request an ordinary
CPU run. Inspect side-by-side governed images, exact integer/rational values,
source/native/component identities, border coverage and unavailable scientific
interpretations. Open each parent or own receipt and use existing export and
analyst-note controls. The browser displays PNGs; it does not parse originals
or calculate measurements from their display pixels.

Focused gates cover fixed numerical expectations, zero/negative covariance,
uniform offsets, known coordinate changes, borders/odd dimensions, component
isolation, unsupported depth, overflow, parent/source/native substitution,
actual CPU isolation/cancellation, precise output binding, receipt/export and
old-record preservation. Native build and 1920×1080 workflow must pass before
the owner-authorized CPU activation. Actual results and source/build identities
will be recorded in the implementation PR and retained native evidence; this
contract alone is not validation evidence.

The owner authorizes normal engineering merge after those gates. HUMAN KEEP is
reserved for an explicit owner decision; physical scientific usefulness remains
NOT_DEMONSTRATED. F5 remains EXPERIMENTAL / UNQUALIFIED; #18 stays DEFERRED.


Focused engineering/native/build/browser/preservation gates and the single
controlled activation passed. Exact source/build identities, controlled review
case, numerical results and verified export are recorded in the
[F8.1 engineering delivery](F8_1_ENGINEERING_DELIVERY.md). This does not alter
the frozen method or supply the missing physical-camera cohort.
