# F6.1 — JPEG compression and structural inspection

Owner acceptance, 2026-10-26: **HUMAN KEEP — F6.1 descriptive JPEG inspection**. PR #14 is merged as `7fb164549fb9bba98d59aa320dea3b0036d62158`. Native inspection, comparison, unsupported/malformed handling, receipts and verified export were accepted within their recorded descriptive limits. The original implementation/activation history below is preserved.

This is a descriptive, CPU-only instrument within the existing Forensics case,
evidence, experiment, worker, findings and receipt architecture. The versioned
analyzer is `jpeg-structure`, wire revision `1`, with fixed parameters
`{"version":"jpeg-structure/v1"}`. It introduces no database or execution owner.
The [owner roadmap](FORENSICS_ROADMAP.md) schedules F6 independently of F5's open
scientific qualification.

## Investigator workflow

1. Open **Tools → Forensics Lab** (`/rnd/forensics`) and an existing case.
2. Select an acquired JPEG in the evidence list. Acquisition stores opaque,
   immutable bytes; a filename or declared MIME does not establish JPEG format.
3. Choose **JPEG compression / structure** and run the ordinary inspection.
   The existing worker records the experiment, attempt and terminal outcome.
4. Open the JPEG report to inspect frame/sampling declarations, quantization
   tables, coding/scan structure and limitations. The interface reads verified
   adopted JSON; it does not parse the hostile original in the browser.
5. Select another recorded JPEG inspection for a descriptive comparison. A
   difference is a measurement, not an authenticity verdict; an unchanged result
   does not establish that the bytes share an acquisition history.
6. Open the sealed receipt and exact source identity/provenance. Use the existing
   **Export evidence bundle** action to export the receipt and adopted outputs.
   Original bytes are included only through the existing explicit choice.

The draft source adds these controls; this task does not deploy F6 to the running
application. An older native service without the new declaration continues to
offer its existing analyzers and reports JPEG inspection as unavailable, without
inventing a revision or silently substituting another tool.

## What is measured

The owned bounded parser follows [JPEG T.81, Annex B](https://www.w3.org/Graphics/JPEG/itu-t81.pdf).
It inspects compressed-domain syntax rather than implementing a JPEG decoder:

- Marker order, byte offsets and declared segment sizes.
- Frame encoding, precision, dimensions, component identifiers, sampling factors
  and quantization-table assignments.
- Quantization definitions in their encoded zigzag order and an explicitly
  mapped natural 8×8 layout; redefinitions remain ordered observations.
- Huffman/coding declarations, scan parameters and restart-interval declarations.
- Bounded entropy-stream byte/stuffing/restart observations, where applicable.
- Unsupported formats/structures, malformed framing and explicit limitations.

The report binds the acquired evidence ID, SHA-256 and exact byte count. The
existing service records the actual implementation/environment identities,
sandboxed command, resource observations and output digests. Cockpit independently
verifies outputs and source/specification lineage before sealing a receipt.

## Bounds and isolation

The instrument accepts at most 32 MiB, 2,048 marker segments, 256 scans and 64
table definitions, with a 1 MiB report envelope. It retains the existing CPU
resource policy: one permitted CPU, 2 GiB RAM, 256 MiB scratch, a 120-second wall
budget and the existing service task cap. No caller can supply a path, program,
parser setting or network destination.

Hostile bytes are read only by the owned Python child launched through the
existing `Runner.run` and its exact-file Landlock/seccomp boundary. The tool uses
the already pinned Python/stdlib runtime; no package or model download is needed.
The controller does not run the JPEG parser in its own process. Cancellation,
process settlement, resource accounting and failed-attempt records retain their
existing owners. Unsupported input is explicitly NOT_APPLICABLE; malformed input
fails closed instead of returning a successful structural report.

## Scientific limits

**Tampering, double compression, encoder quality and entropy validity remain
UNKNOWN.** A quantization table does not identify the encoder's original quality
setting or device. A recompressed image can have the same visible compression
parameters as a direct encode. Metadata changes, missing metadata and unusual
tables do not establish forgery, AI synthesis or malicious editing.

There is no Error Level Analysis detector, DCT-histogram classifier, decoder-level
conformance certificate, device attribution or sensitivity/false-positive claim.
The parser does not validate entropy-coded coefficients or prove that an image
fully decodes. Its structural consistency checks apply only to its declared
supported syntax. Additional compression inference would need a separately
justified scientific design and calibration; it is deferred.

## Controls and review

Focused native validation uses a fixed, small owned corpus with exact byte
identities and independently declared construction truth: direct JPEGs with
known quantization/sampling, re-encoding, another quantization setting, benign
resize, metadata-only change, identical bytes, unsupported PNG and truncated or
malformed JPEGs. Negative controls concern deterministic structural measurements,
not independent capture nulls. Fixture construction and lineage belong to the
test corpus; they never enter candidate measurements as privileged truth.

Repeatability means identical verified bytes and recipe produce identical report
bytes. Acquisition/experiment/receipt IDs and execution timing are separate
records and are not expected to be identical across attempts. A small fixture
set provides bounded functional evidence, not population detection rates.

The checked-in [fixture manifest](../tests/fixtures/forensics/jpeg-structure/manifest.json)
binds all nine media inputs, the declared constants, native generator source,
parent hashes and independent Pillow readbacks. Pillow 10.2.0/libjpeg 8.0 encoded
explicit Annex K-equivalent and scaled tables; the new analyzer did not supply
the construction truth. The exact generation script retains its original private
native destination and refuses to overwrite that evidence. Tests consume the
frozen checked-in bytes; they do not regenerate fixtures or need Pillow.

Before F6.1 human acceptance, the owner must review the investigator workflow,
table/marker presentation, comparisons, unsupported/refusal messages and exported
provenance. Production activation requires a separate controlled task. Adding
owned analyzer source changes the implementation identity; any later activation
must establish its native source/environment and preserve existing F5 admission
and historical-reader requirements explicitly. This task does not refresh a
production capsule/admission, qualify F5 or begin F6.2.
