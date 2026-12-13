# F8.1 proposal — controlled capture residual repeatability

**2026-10-27 — PROPOSAL ONLY.** Planning issue
#25, parent roadmap
#17.
Stop for GPT-6/owner review before implementation, capture acquisition or
deployment. No reference captures, scientific results or performance results
are supplied by this proposal. F5 remains EXPERIMENTAL / UNQUALIFIED; #18 stays
DEFERRED. The accepted F14-A and F6/F7 instruments remain unchanged.

## Recommendation and useful new observation

Propose one separately versioned CPU instrument,
`capture-residual-repeatability/v1`: compare a fixed local spatial residual at
the same decoded-image coordinates in two independently captured JPEG stills.
Report exact cross-capture covariance and half centered paired-difference
energy, with each residual's variance and all underlying integer sums.

This asks a limited question: **what filtered spatial structure repeats across
these particular processed captures under these recorded conditions?** It adds
cross-capture structure to the existing within-image statistics. Under uniform
capture controls it can reveal repeatable camera-output structure worth human
inspection, or demonstrate that illumination, scene content or shared processing
dominates. It cannot distinguish their physical causes by itself.

The domain is processed camera-output code values, not sensor photosites.
There is no fingerprint estimate, normalized match score, classifier, threshold,
ranking, attribution decision or authenticity inference. The proposed 3×3
operator is an explicit descriptive measurement, **not a qualified PRNU
extractor**. Correct arithmetic alone would not establish scientific utility.

## Existing capability inventory and options considered

Inventory source: reviewed F7.3 head
`ccd30edec8cdc1081a945d2c1dc8cdcbe76bac93`, retained unchanged in normal merge
`dbdf234493cc5a26163cd3a84cea7f93efdc7bc7`. This is a source inventory, not a new
runtime qualification exercise.

| Existing instrument | Already available | Remaining distinction for F8 |
| --- | --- | --- |
| F1–F3 container observations | FFprobe declarations, streams/programs/chapters and a bounded initial packet/keyframe sample | Declared duration/count is not an independently measured capture history; this does not measure sensor structure. |
| F1–F3 metadata | ExifTool and normalized EXIF/XMP camera names, dimensions, orientation and capture-time declarations; source-bound comparisons | Make/model/MakerNote agreement does not establish the physical device or independent exposures. Reuse these observations rather than another metadata analyzer. |
| F1–F3 C2PA | Distinct presence, binding, signature, trust, timestamp/revocation and ingredient observations, with offline UNKNOWN | Signed assertions do not independently establish capture truth or device origin. |
| F1–F3 native frames/image measurements | Pinned decoded raw identity/layout/depth/timing, component statistics/histograms/Laplacian variance, native equality, bounded cadence and pair differences | Decoder-native is not sensor-native. No qualified CFA/raw-sensor unpacking, black-level or flat-field calibration is present. |
| Accepted F6.1 | JPEG markers, precision/dimensions/sampling, table assignments/quantization, coding/scans/restart and bounded entropy inspection | Camera-processing structure is already observable. It is not a unique encoder/device/quality or processing-history determination. |
| Accepted F6.2 | Native gray/Y/red summary statistics, horizontal/vertical first-difference energy and fixed-lag spatial autocorrelation | These are within-image observations. No cross-capture residual covariance or sensor-noise estimate exists. |
| Accepted F7.1–F7.3 | Timing/cadence, later bounded native windows, separate display stills and exact adjacent-component absolute differences | No residual reference estimation or physical-device attribution. Adjacent video outputs are not independent camera-capture reference cohorts. |

Source owners: [native analyzers](../../forensics-server/analyzers.py),
[metadata comparisons](../../forensics-server/metadata_comparisons.py),
[JPEG parser](../../forensics-server/jpeg_structure.py),
[F6.1 method](../FORENSICS_F6_JPEG.md),
[F6.2 method](F6_2_PIXEL_METHOD.md),
[pixel measurement](../../forensics-server/pixel_domain.py),
[pixel readback](../../lib/forensics/pixel-read-server.ts),
[JPEG readback](../../lib/forensics/jpeg-read-server.ts) and
[F7.3 method](F7_3_VISUAL_CONTINUITY_METHOD.md).
The existing [Lab](../FORENSICS_LAB.md) and
[qualification](../FORENSICS_QUALIFICATION.md) records exclude PRNU claims.
Their synthetic/generated/licensed controls do not establish a documented,
independently captured physical-device cohort.

Three options were considered:

- More metadata or JPEG processing summaries would duplicate existing F1–F3/F6
  observations. Reuse their exact reports as context instead.
- Physical sensor noise/PRNU characterization or reference matching would need
  additional measurement-domain and estimator qualification. Defer it.
- The proposed fixed residual comparison adds a narrowly interpretable
  cross-capture quantity using already retained native bytes, with no new media
  decoder, learned model or denoising-package dependency. Recommend this slice
  only, subject to the independent-capture controls below.

Established PRNU identification uses multiple-image reference estimation and
denoising, with sensitivity to processing such as compression and gamma. Those
results do not validate this proposed fixed filter or confer attribution on its
outputs. [Lukáš, Fridrich and Goljan, 2006](https://ws2.binghamton.edu/fridrich/Research/double.pdf)

Different devices can share non-unique artifacts from processing and sensor
architecture. Separate physical units of the same model are therefore an
essential control, rather than using different model names as the only negative
comparison. [Goljan, Fridrich and Filler, 2009](https://ws.binghamton.edu/fridrich/Research/EI7254-18.pdf)

EMVA distinguishes temporal variation and spatial nonuniformity under controlled
conditions. Its Linear and General methods have different response assumptions;
the General method is not restricted to linear raw output. Neither standard
turns the proposed processed-image residual into a qualified physical sensor
measurement. Do not label these outputs DSNU, PRNU, sensor gain or quantum
efficiency, or claim EMVA compliance.
[EMVA 1288 Release 4 Linear](https://www.emva.org/wp-content/uploads/EMVA1288Linear_4.0Release.pdf),
[Release 4 General](https://www.emva.org/wp-content/uploads/EMVA1288General_4.0Release.pdf)

## Proposed source and native measurement domain

Exactly two immutable original JPEG acquisitions in one existing case, with a
documented relationship between their capture modes and decoded coordinate
grids. Camera-generated processed JPEG is the first slice. No video, RAW/CFA,
browser decode, RGB-to-luminance conversion or automatic format substitution.
The capture manifest records the operator's claim that these are separate
exposures; source hashes and evidence IDs alone cannot prove that claim.

For each image require one complete, sealed APPLICABLE F6.1 JPEG receipt and one
complete, sealed APPLICABLE F6.2 receipt, joined to exactly the same immutable
original. JPEG parsing must be complete, 8-bit SOF0 or SOF2, with
`trailingBytes === 0` and source dimensions agreeing with the native frame.
This narrow single-still boundary must refuse concatenated or unresolved
trailing content even when the existing parent is APPLICABLE. F6.2 selection is stream 0,
decoded ordinal 0. Partial receipts are ineligible even where existing readback
can display them. Record both parents' exact frozen specifications and seals.

Only native 8-bit `gray` or the native `Y` plane in F6.2's supported planar
YUV/YUVJ layouts is eligible. Reject RGB/red, alpha, chroma measurements and
higher bit depths for v1, rather than converting. Both images must have the same
native format, component, dimensions, decoder build and measurement-source
identities, and the same recorded color/range/transfer/orientation declarations.
Missing declarations stay UNKNOWN; equal nulls do not establish physical
equivalence. Record the externally documented capture mode separately.

Use the entire matched decoded raster, dimensions 16–4096 on each axis and
at most 4,194,304 pixels, with no downstream crop, registration, shift search,
rescaling, autorotation, linearization, range expansion or padding. The
coordinate claim is decoded camera-output position, not calibrated photosite
position. Unknown coordinate correspondence refuses the controlled comparison.
Choose a common supported camera output mode before acquisition; if unavailable,
report that dependency rather than resampling to manufacture eligibility.

F6.2 retains the full native `frame-000.raw`. Its `analysisPlane` is an extraction
and hash record, **not a separate retained plane artifact**. Re-read only the
exact adopted raw, rederive gray or its first W×H Y bytes and verify both raw and
component identities. The new measurement must not decode either original again.
No display bytes enter arithmetic. Retain the originals for custody and export.

## One fixed measurement

Origin is top-left `(0,0)`, x right, y down, row-major. The only eligible centers
are `1 <= x < W-1`, `1 <= y < H-1`. Record full-raster coverage, interior
`N=(W-2)(H-2)` and unavailable one-pixel border `W*H-N`; do not fill it with zero.
No chosen ROI, tile search or data-dependent mask.

For each eligible center p and its full 3×3 neighborhood, including p:

```text
rA(p) = 9*A(p) - sum(A(q) for q in neighborhood(p))
rB(p) = 9*B(p) - sum(B(q) for q in neighborhood(p))
SA = sum(rA)                  SB = sum(rB)
QA = sum(rA*rA)               QB = sum(rB*rB)
QAB = sum(rA*rB)              QD = QA + QB - 2*QAB
```

The actual local-mean residual is `r/9` in decoded code-value units (DN), not
photons or linear scene brightness. The integer r lies in [-2040,2040]. Retain
the six exact accumulators, N, dimensions, component, sample domain and method
identity. Report exact reduced rational results:

| Quantity | Definition, in DN² |
| --- | --- |
| Residual variance A | `(N*QA-SA*SA)/(81*N*N)` |
| Residual variance B | `(N*QB-SB*SB)/(81*N*N)` |
| Cross-capture covariance | `(N*QAB-SA*SB)/(81*N*N)` |
| Half centered paired-difference energy | `(N*QD-(SA-SB)*(SA-SB))/(162*N*N)` |

Use arbitrary-precision Python integer arithmetic and decimal strings for exact
accumulators/rational numerators and denominators. Application TypeScript
validation uses BigInt; the existing Python offline verifier uses arbitrary-
precision `int`. Centered products can exceed signed 64-bit and JavaScript's exact
Number range at the allowed image size. Never round before centering, clamp
negative covariance or divide by a fitted noise estimate. Optional decimal
display is labelled an approximation of the exact rational.

Constant or affine spatial fields have zero interior residual. Zero residual
variance remains a valid numerical observation with insufficient variation for
repeatability interpretation; no divide-by-zero match coefficient is invented.
Uniform unclipped intensity offsets cancel; clipping and nonlinear processing
need not cancel. Record component counts at digital endpoints 0/255 for context,
without calling them independently measured sensor saturation. Do not remove
these samples. The half-difference quantity is not automatically temporal sensor
noise variance: its interpretation depends on scene, illumination, processing
and independence assumptions that the numbers cannot establish.

## Independent capture cohort — missing scientific prerequisite

No such cohort has been established by this inventory. No capture acquisition
is authorized now. The following is one prospective feasibility control set,
not a fabricated dataset, population sampling design or attribution benchmark.
Physical custody/inventory and operator acquisition logs establish the known
labels; EXIF/MakerNote labels remain corroborating declarations only.

Before a separately authorized acquisition, freeze actual device IDs and a
capture manifest: three units A1/A2/B, where A1 and A2 are separate devices of
one model and B is another model; two sessions S1/S2; and three conditions:
dark/covered input, mid-level uniform field, and a second uniform-field exposure.
Acquire four distinct exposures per device/session/condition, numbered 1–4:
**3 × 2 × 3 × 4 = 72 originals**. Add two fresh exposures of one ordinary textured
scene with each of A1 and A2 in S2: **4 more, 76 originals total**. These symbols
are planned labels, not evidence IDs or claims that captures already exist.

Within each pair hold gain/ISO, exposure, lens/focus, camera output mode,
processing and geometry fixed. Across conditions record every deliberate change;
do not adjust exposure in response to results. Record firmware, temperature when
available, warm-up, illumination and geometry, lens corrections, noise reduction,
sharpening, stabilization, orientation, computational photography and unknown
internal processing. Do not presume a processed JPEG represents one uncombined
sensor exposure. Change/reposition the uniform illumination setup between S1/S2
on the same device; use a documented common setup across devices within a
session. This probes illumination-fixed structure as a competing explanation.

Freeze the comparison list before results, without all-pairs searching:

| Control | Prospective selection | Count |
| --- | --- | --- |
| Within-cell repeat | (1,2) and (3,4) in each of 18 device/session/condition cells | 36 |
| Same unit, separate sessions | S1 capture 1 versus S2 capture 1 for each device/condition | 9 |
| Different unit, same model | A1 versus A2, S2 capture 3, each condition | 3 |
| Different model | A1 versus B, S2 capture 3, each condition | 3 |
| Scene leakage | Textured captures 1 versus 2 separately for A1/A2 | 2 |

These **53 planned capture comparisons** are dependent repeated observations,
not independent population nulls. Reuse across comparisons is explicit. Do not
compute population detection rates, confidence of device identity or an operating
threshold from them. Separate acquisition IDs, differing hashes, transformed
copies and byte-for-byte reacquisitions do not create independent exposures.
Legitimately independent captures with identical decoded values can be recorded
as a degenerate observation; do not fabricate residual variation.

## Numerical, transformation and refusal controls

Before implementation validation, freeze independent expected values for small
constant/affine fields, identical nonconstant arrays, unclipped uniform offsets,
known fixed patterns plus explicitly specified changes, a single altered sample,
border-only inputs, zero residual variance and negative covariance. Use a known
pattern whose r values are calculated independently, and verify all sums and the
identity `halfDifference=(varianceA+varianceB)/2-covariance`. Include odd image
dimensions, component isolation, large exact products and deliberate input/report
substitutions. These fixtures test arithmetic and wiring, **not capture nulls**.

Plan six explicitly original-bound transform controls from the preselected A1/S1
mid-field capture 1: one recompression, crop, rescale, sharpening, denoising and
orientation change. Exact deterministic recipes and expected eligibility must
be frozen before a future run; selecting recipes from their results is forbidden.
They are declared CONTROL_ONLY descendants, never new physical references.
Same-grid transformations can show sensitivity to processing. Crop, rescale or
orientation changes that break the fixed coordinates are expected refusals, not
an invitation to register or restore them. Controlled transformed comparisons
need the same closed lineage checks and cannot expand general artifact access.
The prospective native feasibility budget is **59 comparisons/refusals**, not
an automatic campaign or present execution authorization.

Other mandatory refusals: missing/partial/nonapplicable parents, cross-case or
wrong-source joins, swapped receipts/raws/specifications, mismatched native
layout/grid/component/decoder or declarations, unsupported depth, malformed
reports, unavailable bytes, resource overflow and unknown coordinate alignment.
Missing capture documentation makes the controlled-capture claim unavailable;
it must not quietly become a device-reference result. Preserve unsuccessful
receipts, cancellations, excluded coverage and reasons. No alternate decode or
larger resource admission after a refusal.

## Falsification, nuisance variables and supported claims

Edges/textures, demosaicing, fixed-pattern processing, JPEG block/quantization
effects, sharpening, denoising, gain/exposure, clipping, illumination/lens
nonuniformity, temperature and scene stability can change or correlate residuals.
In-camera scaling or multi-exposure processing can break photosite correspondence
even when decoded grids agree. A single pair cannot separate those causes.

Inspect all frozen controls and acquisition records together. If structure
follows the shared illumination or textured scene, occurs similarly in separate
same-model units, or fails to repeat across the same unit's sessions, report
that negative result and **sensor/device added value NOT_DEMONSTRATED**. No
parameter search, alternative filter, shift alignment, positive-fitted threshold
or automatic rescue is proposed. Do not call a same-unit excess sufficient
proof of sensor origin; correlated processing remains a competing explanation.
If the cohort cannot be obtained, scientific usefulness remains untested and
device interpretation unavailable, even if arithmetic tests pass.

Allowed statement: “These specified processed-image residuals share this
measured coordinate-dependent structure under the documented conditions.”
State the exact covariance/energy, parent identities and coverage. Physical
sensor contribution, device attribution, editing, AI generation, authenticity
and population reliability remain UNKNOWN. Metadata agreement and residual
similarity are not attribution. This is a prospective descriptive feasibility
proposal; it supplies no qualification result.

## Engineering contract, investigator workflow and resources

Extend existing analyzer-specific sealed-parent admission with **one closed F8
contract** for the two originals and their four exact complete receipts. Existing
F6 readback permissions do not already authorize this topology. Bind case,
ordered evidence IDs/original hashes and lengths, receipt/specification canonical
materials/seals, ordered adopted reports/raw artifacts, plane/layout identities,
acquisition/control manifest and frozen method/environment. Rejoin these at
admission, prelaunch, sealing, readback and export. Grant the CPU child only the
configuration and specifically enumerated retained measurement inputs; no
original decoder, arbitrary case directory or generic derived-artifact access.
Control-only descendants, if authorized later, require explicit original lineage
within this same method-specific resolver. Keep old readers and receipts intact.

F6.2 has **no display PNG output**. A future implementation needs an explicitly
separate governed display derivative from each retained raw through the existing
pinned CPU conversion/derivation owner, or a visible unavailable preview. That
conversion must bind its source raw/layout, recipe and output hash; it cannot
alter measurement bytes or be presented as a native measurement. Browser code
displays the derivative and never parses untrusted originals for previews.

Within F14-A: select two acquired images and their existing complete parents;
inspect capture records/metadata/JPEG context; freeze the ordered pair and
component/grid; request one ordinary CPU analysis; display originals' identities,
separately identified preview derivatives side by side, exact quantities,
unavailable borders and UNKNOWN interpretations. Record a human observation
using existing findings/comparisons and receipt/provenance/export controls. Show
an explicit CONTROL_ONLY banner for transformations and missing-capture warnings.
No separate workspace, automatic reference search, classifier or UI rebuild.

Use existing immutable storage, CPU Runner, Landlock/seccomp, no-network child,
resource admission, cancellation/settlement, derivation and offline verifier.
Retain one CPU, 2 GiB RAM, 256 MiB scratch and 120 seconds. Source JPEGs inherit
F6's 33,554,432-byte limit; raw files inherit F6.2's same per-file limit. Bound
the **whole admitted parent closure**, including reports/logs/configuration,
below scratch admission, with explicit space for outputs. Two 4-megapixel raw
inputs alone do not prove the complete closure fits. Design row-streaming O(N)
integer accumulation; maximum-size native performance is **unmeasured**. Refuse
if bounds cannot be met; do not increase limits or install accelerators.

Later implementation would require focused exact-arithmetic/native CPU checks,
closed-parent substitution/refusal and kernel isolation controls, persisted-child
cancellation, old receipt preservation, export/offline recomputation and a real
1920×1080 investigator workflow with recognizable controlled images. Verify the
complete proposed build closure before any separately authorized activation.
This paragraph describes future acceptance gates, not permission to execute them.

## Dependencies, decision and stop

The genuine missing scientific dependency is the documented physical-camera
cohort, common eligible output modes and controlled capture records. Existing
synthetic fixtures cannot replace them. The scoped engineering work would be
the fixed integer measurement, closed multi-parent binding, separate display
derivative and small F14-A integration; none is implemented by this document.
No new package, learned model, dataset download, media server or execution
framework is proposed.

Defer true sensor-native measurements until a qualified raw/CFA domain and
black-level/geometry/processing semantics exist. Defer PRNU matching until a
separately reviewed fixed extractor/reference estimator, non-unique-artifact
controls, independent calibration and capture cohort exist. Do not borrow their
claims for this simpler residual operator.

**Owner/GPT-6 decision required:** accept, narrow or reject this descriptive
first slice and its prospective capture controls. Approval of this proposal
must be followed by explicit implementation/acquisition/activation authority as
applicable; this planning task grants none. STOP here. No F8 implementation,
capture collection, native experiment, service change or automatic next task.
