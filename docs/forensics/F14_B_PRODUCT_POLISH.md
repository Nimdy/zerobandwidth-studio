# F14-B product polish — owner review candidate

Issue #33,
PR #34, roadmap #17.
PR #34 merged normally as `0693ff73617a62cb9a89a3a55ba902e1035bdd67`,
with exact accepted-main/head parents `accfc7e4865e2a127796e2bff2388673ae44c9d8`
and `9095eb214a5a5a497fbc73a4d7934dacd57c3c12`. Merge tree
`4593ee1d8ff86a18544db3aeb2a5b75c8d5b2c9b` equals the reviewed PR head.
Issue #33 is engineering completed; no squash/rebase or redeployment accompanied
Git integration. Deployed source/build below remain fixed.

The bounded engineering and activation gates passed. **Owner final product
HUMAN KEEP remains pending.** No scientific qualification follows.

Subsequent owner-reported GPT-6 disposition (2026-10-27): **KEEP recommended for
the bounded F14-B investigator-facing product beta**, after source and uploaded
ten-page report review; no engineering blocker identified. Owner HUMAN KEEP
remains unrecorded. [F15 preparation](F15_ACCEPTANCE_PLAN.md) is a separately
authorized planning task, not execution, publication or scientific qualification.

## Product changes and compatibility

JPEG and native-pixel inspection now display the actual acquired photo through
an explicitly prepared, sealed `native-frames` stream-0 / ordinal-0 receipt.
The browser receives its governed RGB24 PNG, never the original JPEG.
Native raw and display PNG are **separate decodes of the same immutable original,
stream and ordinal**, not a fabricated raw-to-PNG derivation. Accepted F6 values,
receipts, native code and resources are unchanged. Reports pin the exact selected
photo receipt; opening a report never starts a decoder.

New `forensic-case-export/v2` packages add `print-v1.json`, `print-v1.html` and up
to three governed PNGs. The separately versioned `forensic-case-print/v1` is the
primary new print presentation. Canonical `forensic-case-report/v1`, archival
HTML, complete specifications/execution/provenance and original evidence remain
in the independently verifiable archive. `renderCaseReport` is byte-unchanged;
historical v1 packages use their original validation path and representations.
No old report was silently replaced, reformatted or resealed.

The print groups repeated scope/method/identity references without merging
measurements. Selected arrays show their first entry and an explicit archival
remainder; full UNKNOWN/inference/hypothesis values and scopes remain present.
Serialized parent specifications use exact archival references. All selected
failures, source identities and exact required limitations remain visible.
Historical declaration recipes have explicit archival references, with their
support, operation/tool/version UNKNOWNs and claim limits preserved in print.
Future rendering changes require a new rendering version or explicit compatible
reader; the published print-v1 contract must not be edited in place.

## Actual owner review

Open [Forensics Lab](http://127.0.0.1:3001/rnd/forensics), select
**INVESTIGATOR PRODUCT REVIEW — controlled media · 2026-10-27**, case
`72f150c8-bbe4-485b-aea2-669228436e66`. No new Run is needed. These are owned digital controls, including
a recognizable 64×48 JPEG color pattern, not independent physical captures.

1. Focus **original-q50.jpg** and open Analyze → **F6.1 JPEG structure** or
   **F6.2 Pixel structure**. The governed image is visible beside retained JPEG
   structure/native-component observations. Expand its identities or open its
   exact native preview receipt.
2. Open Reports → **Open case report 32d786b6**. The selected photo
   reference is pinned to its receipt. The primary print includes that image,
   recognizable video frames 269/270, selected measurements, the preserved audio
   failure, analyst notes, supplied lineage, UNKNOWNs, limitations and references.
3. Use [the readable report](http://127.0.0.1:3001/api/forensics/cases/72f150c8-bbe4-485b-aea2-669228436e66/reports?exportId=32d786b6-e0ae-48fc-b0ad-03faf192f1ce&format=print-v1) or download its HTML, canonical
   JSON/identities and [source-inclusive evidence package](http://127.0.0.1:3001/api/forensics/exports/32d786b6-e0ae-48fc-b0ad-03faf192f1ce).
   The archival full-provenance HTML remains separately available.

The actual canonical 1920×1080 browser walkthrough passed with zero browser
errors, zero failed requests and zero application mutations. Root opened the
photo/JPEG/pixel/report screenshots and **all 10 actual PDF pages**.
The final **10-page A4 PDF** has 98,615 bytes and SHA-256
`ae5236155244fd1bba701365c850392dad65c7537ac68c66389592df48b342c7`; it is a separately retained browser print derivative, not a
replacement for sealed HTML/JSON. The original 72-page PDF remains retained.
Screenshots, PDF and raw proofs are private under
`<private development evidence>`;
final review artifacts are in `browser-runtime/canonical-readonly-attempt-3/proof/`.
Automated/root engineering review does not manufacture HUMAN KEEP.

## Deployed source and evidence identities

| Identity | Exact value |
| --- | --- |
| Deployed source | `f5024fe0563b1765dd9990c2ebff7f577e086b9d` |
| Source Git tree | `46cd7ab5819996d0fd78ed129309717e1fbb7446` |
| Build / slot / Next PID | `tHnY7hnQUVLsn_NwzNZDX` / A / 3646726 |
| Source closure | `a78fce6adc3d2d1e89d0c6577a14132877e97c98d218d146b4cea6fe81f2f292` |
| Deployment transaction | `6465ea67815e8af6abe1ae959241a3da8dad982acc1a6622ce6d12d5253a12a2` |
| New report / export ID | `32d786b6-e0ae-48fc-b0ad-03faf192f1ce` |
| Canonical report SHA-256 | `9b61b2a5fcd0a303ddbf7aea2227b035e710a96140a799d86d02e41382061a27` |
| Ordered selection SHA-256 | `a04526f1cfffce2a47f769ec455fa34dd5bf0a7d91d5ee1ec884dc500b657bcd` |
| Primary print HTML SHA-256 | `cd12d1201d44c9f76486c8a8e7af208e2f65ab0dc65d2ff1463d62774dc91bdf` |
| Source-inclusive archive SHA-256 | `cff1fed75e79f212577663408199473e127353c065a8615618f0f47357a25146` |
| Archive bytes | 6,258,688 |
| Independently retained verifier SHA-256 | `24ff01d4948a6c448d92429f07179c844d30c0b9a461d5e5c75f7689bdc5c5dc` |

Both ordinary HTTP retrieval and the actual browser-downloaded archive passed
the current trusted offline verifier: **175 aggregate members, 17 manifested
outer files, eight nested sealed receipt bundles and three source-bound PNGs**.
All originals are included. Retain the expected archive hash independently;
verification needs no application, model, media decoder or bundled executable.
Unsigned package integrity is not capture authenticity or legal custody.

| Ordered selected receipt | Receipt / attempt ID | Receipt SHA-256 |
| --- | --- | --- |
| R1 · jpeg-structure · complete | `fe628b37-5e55-41bb-9433-aa9f3eef1eb4` | `b700e49ab91ebf84f9650af45801044cf4a1e6de39fd7389831b22c1be2bccc5` |
| R2 · native-frames · complete | `d46e213b-4216-4358-ba73-84f65b13e81e` | `98c8d6d00cc6795d082d060cdd02dff1703cfd015168d2978112be4cf7ef6aa9` |
| R3 · pixel-domain · complete | `2c9f8c03-5b91-40b0-951b-1586aeb460aa` | `3f5d735803925f95040f64f97fa043f3a3dbe952076f8e2e9170feebfee41816` |
| R4 · video-inspection · complete | `677a2e21-7612-4838-b372-c3df06d44bff` | `83f54386a66ed0da778099fb2d5cc6a8b4ff9000689cc7b54f709fca2df9c4b7` |
| R5 · visual-continuity · complete | `e0221dc7-319a-4e7f-8655-b381290cdeb3` | `7ddc37ca75a44b5f9527fede0c2581183309d6552d7e3dae01a2d554b2114db1` |
| R6 · audio-inspection · complete | `41af3c16-7259-48eb-9c86-9b8d9740306b` | `09173a6b20ebc7bd4aaa11327450eb2c17bff73d447913b0be44a6a8cc720332` |
| R7 · audio-inspection · complete | `4215398c-5121-4910-9f49-ea6da058c816` | `1f63dbf336f8d136c7e01948a7fc2125b86522181b2e909dd82f469de563a55f` |
| R8 · audio-inspection · failed | `99e69f15-81ab-475b-b769-fab3caf3fcef` | `74642414190997881a3ce82953eb2ca349202cdbd4766c0facf4b8952691f8ac` |

The new CPU job is `106b5852-0ff8-4248-b3b6-b698899d634b`. Its native raw SHA-256 is
`d7c17067ae11ec799d47402c00b705da06c14645017fe868567d8665a8738993` (4,608 bytes);
display PNG SHA-256 is `abd2dd96042474ea86e9d94e9da958c44b0888daadffd05d737f564f1a060474`
(8,674 bytes). Both bind JPEG source SHA-256
`ed85edcbcd77c54e22265ea144eed3f4359e2b6d903f56be7130f594f26b175f`. Its retained three-command execution
uses the existing 2 GiB / 256 MiB scratch / one-thread / 300-second CPU profile,
Landlock/seccomp/cgroup isolation and denied network/GPU access. All recorded
isolation-denial checks passed. No F6 measurement was rerun or changed.

## Bounded gates and preservation

| Actual gate | Result SHA-256 |
| --- | --- |
| 131/131 focused Node controls, zero failures/skips; bare tsc, five scanners, package hashes | `d048bc2cfde2cd0d6d7fbb8d45b32a0d97730309d93c393628f23bc565b2561e` |
| Complete proposed-source native production build; 2,174 compiled files, zero unresolved warnings | `804c453d4fc612c09fa9def67a9f05a0bd613a684bb26e5576f4ed3719e35b3e` |
| Private actual report routes, both original-inclusion modes and offline v2 verification | `458640a76fdd2d10cf21a48bcd9d2a2247a2a3e24bd9af1c85a5d51b795e923a` |
| Actual retained v1 archive compatibility / unchanged historical readers | `e685d03e092ad7ed7bb8761f15e0a157dc0eb9b5228cfeb63d31c08152f67551` |
| Private 1920×1080 investigator selection/publication/readback/download | `4022cab78a888b13a7de45330dbffed0c8a054b96c4643592b6f2cec2133804a` |
| Canonical one-photo CPU job, note correction and eight-receipt report | `3ac84fe7c70fdb322e9defcd5b97b0c4fb6c6497646eb9f1e311db4319bfa684` |
| Canonical read-only browser, actual PDF and original v1 readback | `25b1ce5d4c107a12c5f757b49aae7d6bd9549843f55f7f3e057fb3a2e0bea269` |
| Final global preservation | `bc2f2e790730db8ea1060dff840a174a576196176295439a6f951c9ee1974f9d` |

The complete deployment closure contains 881 files, 3,887 composite source files
and exactly 16 reviewed runtime changes. No native source changed. The existing
source Next16.4.3 / installed native Next16.2.9 exception remains explicit and
unchanged; no dependency installation occurred. All tests/builds/native/browser
work ran on isolated DGX CPU paths; WSL was source/Git only. No full-suite or
GitHub-hosted CI campaign ran. Failed private layout/fixture/wrapper checks remain
preserved separately; their corrections caused no additional production activation
or analyzer execution.

One controlled Next-only activation retained the previous F14 build
`1bNT1ebdBmGb7Bh64Gg7R` in B and archived the previous F13 A under rollback controls.
Older F10/F8/F7 builds and preimages remain intact. Forensics PID3396160,
ComfyUI PID2108635, all 22 registry entries, native implementation
`8ecfd65e86b06f770d6feba3fd0a1e105a1963148ab07c4f103330ee366361cf`, CPU capsule,
LEGO capsule, admission and service security are unchanged. No ComfyUI operations,
GPU work, 5090 activity or unrelated service operation occurred.

Preservation reconstructs all sixteen prior table digests and all 3,421 prior job
hashes after excluding only the exact authorized new IDs. All 70 cases, 649 prior
receipts, 463 prior native journals, 471 recorded critical hashes, 12,980 recorded
file identities and the prior F14 added-file full hashes remain preserved.
The pre-task JPEG-on-WAV negative control remains unchanged. Actual additions:
zero acquisitions/cases, one ordinary CPU job/receipt, nine derivations, one note
supersession and nine exports. Totals: 3,422 jobs, 650 receipts, 464 journals,
54 exports. No full-byte baseline for every historical scratch/media file is
invented. The current compatible reader remains authoritative; newly sealed v2
records do not authorize an automatic rollback to an older incompatible reader.

Original v1 report `520e7378-1b5d-4f97-a233-5e56c882a3b3` still returns its exact DTO,
HTML SHA-256 `0ad774a3b4a571bc8212562b77d230b5ac40856c64a0f3cb3bb40d94eb3449f0` and archive SHA-256
`e48368ce196a3b117998e7b336de52fc61bcb4b33996e5e1c1d4e26301b70e2a`. Live readback, actual browser download and
current standalone verification passed without resealing or rewriting it.

## Limits and stop

Photo preview currently supports acquired JPEGs up to 32 MiB / 16,777,216 pixels,
stream0 / ordinal0, with a retained PNG up to 16 MiB. Print embeds at most one
photo and two video PNGs, at most 1 MiB per PNG; larger selected visuals are
explicitly unavailable in print, with originals/receipts retained. No browser
original-media fallback exists. Display conversions are not native measurements.
Only video269–270 and retained audio sample windows[4093,12285) are inspected;
outside coverage remains unavailable/uninspected, not whole-media verification.

**Owner final product acceptance is pending.** F8 physical sensor/device claims
remain NOT_DEMONSTRATED. F5 remains EXPERIMENTAL / UNQUALIFIED; #18 remains DEFERRED.
No F15 campaign or automatic next task is authorized by this delivery.
