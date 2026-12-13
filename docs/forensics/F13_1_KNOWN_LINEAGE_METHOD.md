# F13.1 supplied transformation lineage

Engineering contract for issue #29,
roadmap #17 and the [continuous directive](CONTINUOUS_DELIVERY.md). Fixed before
the focused native-host validation. This is a record/comparison capability,
not a new attribution or transformation detector.

## Evidence and claims

Select exactly two distinct, available acquired evidence records in one case.
Each endpoint binds its evidence ID and complete immutable original artifact
reference, including artifact ID, SHA-256 and byte length. The server rejoins
those references and rehashes the stored originals before recording a
declaration, selected-record verification or export. A supplied derivative is
still an acquired original in custody. Its declared relationship never changes
an analyzer's inputs, Derivation parents, execution grants or historical receipt.

Keep the following observations separate:

- `SAME_SHA256_AND_LENGTH` or `DIFFERENT_SHA256_OR_LENGTH` describes the
  reverified stored byte identities. It is not a new pixel/sample difference
  measurement and does not establish copying or a common capture origin.
- `ANALYST_DECLARATION` records a supplied operation without an acquired
  supporting manifest. The operation is inert text, not a verified execution.
- `DOCUMENTED_DECLARATION` additionally binds an explicitly supplied, acquired,
  valid manifest to those exact endpoint hashes/lengths and operation. This
  describes matching documentation, not independently authenticated authorship,
  external execution or scientific proof of causality.
- `UNKNOWN` records a comparison pair for which no operation is supplied.
  Operation and manifest must both be absent. Similarity cannot fill this gap.

Shared origin, actual transformation execution and authenticity remain
`UNKNOWN` in every state. Note-creation time is an application record time;
it does not establish capture or transformation time. Available image, video
and audio receipts retain their own method, native domain, coverage, clocks,
failure states and limitations. Numerical compatibility does not prove lineage.

## Closed bounded records

The versioned declaration is `forensic-known-transformation/v1`. Store its
canonical closed JSON in the existing append-only `human-note` or `supersession`
audit record, with the existing `note`/`supersedes` envelope. Limit the serialized
note to 8,000 characters. The server owns the audit UUID, case, actor and UTC
record time. No table, migration, audit kind, analyzer or execution framework is
added. Existing generic notes remain supported and cannot become execution
authority.

The POST binds exact source/target artifact references, an operation or null,
an optional manifest acquisition reference, bounded analyst note and optional
superseded declaration ID. A typed correction must retain the same ordered
endpoints and append a new record. Preserve all previous records. Existing
generic History corrections remain readable; a generic superseding note can
mark a declaration superseded without becoming a new typed declaration.

An optional manifest is an acquired original of at most 16 KiB, schema
`forensic-known-transformation-manifest/v1`, containing only source/target
SHA-256 and lengths, the exact operation and bounded documentation text.
Operation fields are name, tool, toolVersion and description; unavailable tool
labels remain null. Strict parsing rejects duplicate keys, invalid UTF-8,
unsupported fields, invalid numbers, excessive depth/size and endpoint or
operation mismatch. No manifest string is executed, fetched, interpreted as a
filesystem grant or used to open a supplied path.

Listing is metadata-only and bounded. It does not hash every case original
automatically. An explicit selected-record read verifies only the selected
endpoints and optional manifest. Recorded identity observations remain separate
from the current selected verification result. Missing or substituted bytes
refuse current verification without deleting the historical declaration.

## Export and investigator workflow

Add one Lineage task inside F14-A. Select existing evidence, record known or
unknown information, inspect the exact identities/documentation and append a
correction. Navigate to existing compatible observations and their own receipts;
navigation never admits an analysis. The browser does not decode originals or
parse an acquired manifest to manufacture a preview.

The existing receipt export accepts at most eight explicitly selected unique
declaration IDs. Each must belong to this case and involve a real endpoint of
the anchor receipt's existing source ancestry. Include their endpoint and
manifest acquisitions as declared original references, never new receipt inputs
or Derivation permissions. Ordinary historical receipt exports remain valid.

The optional `forensic-known-transformations-export/v1` metadata binds exact
events, declarations, event hashes and necessary bounded correction context.
Context is at most 64 unique events; overflow refuses rather than truncating.
Offline status is scoped to the exported context, which cannot independently
prove the absence of unexported corrections or whole-case completeness.

The trusted standalone verifier hashes the package and rejoins the declaration,
case, endpoint acquisition, artifact and manifest identities. Where originals
are included, verify their identities and the bounded manifest content. If
originals are omitted, current offline byte/content verification is explicitly
unavailable; a recorded declaration is not a substitute for missing bytes.
Package integrity does not establish acquisition authenticity, trusted time,
authorship, external execution or legal chain of custody.

## Focused acceptance boundary

Use deterministic owned controls: identical byte identities without inferred
copying; an explicitly constructed changed derivative; absent/known operation;
correct and substituted acquired manifests; cross-case/wrong-artifact/hash/length
refusals; duplicate/invalid/deep/oversized JSON; inert hostile text; append-only
typed and generic supersession; export with and without originals; coherent
metadata/artifact substitution; historical receipt/export compatibility.

Validate the actual complete proposed production source closure and the real
1920×1080 workflow on isolated DGX. This feature adds no native decoder or
measurement recipe. Existing native source/capsules, CPU resource limits,
isolation, cancellation and receipt readers remain unchanged. Any controlled
demonstration analysis uses the existing ordinary CPU worker and is recorded
separately. Preserve previous builds and evidence through the existing idle,
slot, source-identity and rollback controls; activate only after relevant gates.

No GPU, ComfyUI interruption, RTX 5090, F5 research, model/dependency install,
training, dataset acquisition, full-suite or GitHub-hosted CI campaign.
F5 remains EXPERIMENTAL / UNQUALIFIED; #18 remains DEFERRED. F9 attribution,
new F11 physical claims and F12 detector/evasion qualification retain their
documented missing scientific prerequisites. Continue to F14-B after bounded
engineering delivery; do not manufacture HUMAN KEEP or qualification.
