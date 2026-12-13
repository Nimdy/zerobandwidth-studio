# F14-B selected investigator case report

Issue #31, roadmap #17. This is case documentation and packaging of existing
sealed observations. It introduces no analyzer, scientific result, native job,
derived-artifact input permission or whole-case verification authority.

## Frozen selection and immutable publication

`forensic-case-report-selection/v1` contains exactly `schema`, `caseId`, `title`,
ordered `receipts` (`receiptId`, full `receiptSha256`, ordered unique
`findingIds`), ordered `notes` and `knownTransformations` (each exact `eventId`
and `eventSha256`), and an explicit `includeOriginals` boolean. Limits are eight
receipts, 64 selected findings in total, 16 ordinary notes, eight supplied
declarations, 64 combined selected/context events and 32 KiB request bytes.
At least one receipt is required. Empty finding selections remain valid for
failed or partial receipts; missing values are never fabricated.

The server rejoins exact same-case sealed receipts and original specifications,
available acquired originals/journals, finding IDs and existing immutable audit
events. It refuses ambiguous duplicate finding IDs, cross-case or hash/ref
substitution, unrelated selected declarations, malformed/extra input authority
and exhausted limits. Selection order is preserved. Typed declarations cannot
enter the ordinary-note selection. Source and declaration roles stay distinct.

An explicit POST to `/api/forensics/cases/<id>/reports` creates a new immutable
report/package. Form preparation is not a new measured record. Report UUID and
recorded creation time are server-owned. `forensic-case-report/v1` retains the
full exact receipt/specification snapshots, literal original canonical material
strings, original source identities/acquisition summaries and per-finding
canonical material/value/scope strings. The latter preserve actual JavaScript
number/key serialization across offline implementations; they cannot replace
the sealed findings they are checked against. The report seal is outside its
own canonical JSON. JSON is limited to two MiB and HTML to eight MiB.

The final existing synchronous SQL publication fence rejoins selected immutable
metadata and current correction context. No transaction spans asynchronous
artifact work. Genuine nested exports created before a later refusal remain
recorded; historical rows are never erased to make an attempted package vanish.

## Measurements, coverage and interpretation

Requested specification parameters and actual recorded `finding.scope` are
shown separately. Coverage is `RECORDED_FINDING_SCOPES_ONLY`; independently
verified whole-source coverage remains `UNKNOWN`. Exact native frame/sample
identities, clocks, numerical values and limitations stay in unchanged receipts
and their bundles. The report does not seek, decode, interpolate or calculate
new scientific measurements. Native originals are never parsed by the browser
for report generation.

Selected findings retain original kind, name, value, unit, method, scope,
supporting/contradicting identifiers and limitations. Every recorded UNKNOWN,
inference and hypothesis remains visible even when unselected. Every receipt's
limitations and completion/execution/failure state remain available; failed
execution is visibly distinct from a negative scientific result. No finding is
renamed into editing, authenticity, source attribution or capture-time proof.

Ordinary analyst notes and supplied lineage are separate sections. Selected
notes retain their exact immutable events/hashes, required ancestors and actual
direct superseders. Graph walks refuse cycles and allow equal recorded
milliseconds; UUID sorting supplies no chronology. Typed context stays labeled
as typed documentation, without granting its unselected reference artifacts.
Correction status is `EXPORTED_CONTEXT_ONLY`, not proof of complete case history.
Selected supplied declarations are reverified by the existing F13 owner and
must anchor a selected receipt source. Matching manifests remain supplied
documentation; shared origin, transformation execution and authenticity remain
UNKNOWN. Original notes, corrections, failed receipts and F5 historical outcomes
are preserved.

## Presentation and offline package

One fixed deterministic printable HTML template escapes all text, including
source filenames, finding fields, notes and supplied manifest text. There is no
script, remote asset, media decoder, active URL or form. HTML is served inline
with strict CSP/sandbox, no-store and nosniff, allowing the existing workspace's
sandboxed report frame and ordinary print flow. JSON reopen returns the same
immutable report identities/URLs, never a regenerated current-case report.

`forensic-case-export/v1` wraps unchanged `forensic-export/v1` receipt bundles,
canonical report JSON, matching printable HTML and exact selected documentation.
The first selected receipt is its explicit existing export-row storage anchor,
not a whole-case scientific receipt. Existing UUID-only private export storage,
artifact verification, durable export rows and `export-created` audit own
publication; there is no database migration or new audit kind.

The outer archive is limited to 512 MiB, one nested receipt-bundle level and
20,000 aggregate members, a strict subset of the older standalone verifier's
four-GiB bound. The trusted verifier reads bounded plain USTAR without extraction,
media decoding, code execution or a running application. Original inclusion is
explicit; omitted originals cannot be rehashed offline. Integrity is relative
to the package and independently retained archive hash. An unsigned package can
be wholly replaced; acquisition authenticity, trusted time and legal chain of
custody are not established by packaging.

## Engineering validation scope

Focused controls cover deterministic selection/rendering, hostile inert text,
UTF-16-key/fractional numeric material preservation, hash/case/finding/source
substitution, same-millisecond note graphs and context limits, failed/partial
states, mandatory UNKNOWN, actual route publication/reopen and preservation.
Archive/verifier and workspace controls additionally cover nested binding,
explicit original omission, archive/resource refusals, historical compatibility
and the 1920×1080 investigator/print workflow. These are engineering gates;
visual acceptance and scientific qualification are separate owner decisions.

F5 remains EXPERIMENTAL / UNQUALIFIED; issue #18 remains DEFERRED. F8 scientific
sufficiency remains NOT_DEMONSTRATED — PHYSICAL REFERENCE COHORT MISSING. This
work does not unblock a new scientific cohort or follow-on research program.
