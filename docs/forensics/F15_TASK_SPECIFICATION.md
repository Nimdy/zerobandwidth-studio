# F15 investigator tasks: evaluator specification

**For the evaluator and operator only. Do not show this document to the participant.**
The participant works from the [task sheet](F15_OWNER_TASK_SHEET.md).

**Status (2026-11-05).** The agent-operated engineering dry run of these ten tasks has taken place (2026-11-04).
- **Result:** 69 PASS, 0 FAIL, 5 PENDING (T4.6, T7.5, T7.6, T10.4, T10.8: input dependency), 2 NOT REACHED (G4, G5: no human participant).
- **Who ran it:** Claude as the owner-delegated test operator, not a human investigator.
- **What it ran on:** the build it was run on, recorded in the [dry-run record](F15_DRY_RUN_20261104.md).

The product corrections that followed (PR #91, [record](F15_DRY_RUN_PRODUCT_CORRECTIONS.md)) are on main and in the current candidate. Where this document names a screen, it describes the current product; the dry-run results remain attached to the earlier build. The five PENDING criteria and G4/G5 are unresolved, and nothing here is scientific qualification.

**What this is.** F15 is an investigator usability and evidence-integrity evaluation
([plan](F15_ACCEPTANCE_PLAN.md) §5). It is **not** a scientific qualification. Nothing
here claims or tests detection of authenticity, manipulation or AI generation, device
attribution, real-world geometry, or F5 reconstruction accuracy.

**Authority.** The ten-row table in §5 of the [acceptance plan](F15_ACCEPTANCE_PLAN.md)
and the paragraphs after it define the tasks. Where this document and §5 differ in
wording, §5 wins. Newer screens (F7.4 video windows, F10.2 late audio, Guided
Investigation) are described where a §5 task is now done through them. No §5
requirement is dropped because a newer feature exists.

**Corpus for the owner dry run.** Three synthetic construction controls only:

| File | Media |
| --- | --- |
| `m1-12mp-coordinate-chart-exif6.jpg` | Photo |
| `m1-180s-1080p-events.mkv` | Video |
| `m1-300s-32k-stereo-pcm24-events.wav` | Audio |

Their construction manifests are on another machine. This document does not state
their contents. File names are declarations: "12mp", "exif6", "180s", "1080p",
"32k", "stereo" and "pcm24" are not measured facts until a receipt records them.
Where a subcheck needs material these files cannot supply, it is marked **PENDING — INPUT DEPENDENCY**. No file, corpus, record or value is invented to fill it.

## 1. How to use this document

- **Criterion IDs.** `T<task>.<n>` for task subchecks, `G` for session rules, `S`
  for stop conditions, `A` for pilot acceptance targets.
- **CRITICAL.** Marked **C**. These are the §5 "critical identity, custody,
  coverage, UNKNOWN and verifier subchecks", plus product checks tied to a §5 stop
  condition. One CRITICAL FAIL misses target A1. It cannot be averaged away.
- **Status column.**
  - `READY`: checkable with the three files.
  - `CONDITIONAL`: checkable only if the stated condition holds in the session.
    Otherwise it becomes PENDING — INPUT DEPENDENCY.
  - `PENDING`: needs material the dry-run corpus cannot supply.
- **Result per criterion:** `PASS`, `FAIL`, `PENDING` or `NOT REACHED`. A PENDING
  criterion is never counted as a pass.
- **Evidence for every result:** a record ID, the field, and its value. The
  authoritative records are listed below. **A screenshot or a rendered page is never
  the evidence for a criterion.** It may illustrate a usability note only.
- **UNVERIFIED** marks product behaviour the author could not confirm in source.
  The operator confirms it on the candidate before the session. All are listed in §9.

### Authoritative records

Apart from VER and PREV, these are HTTP GETs on the evaluation application. GETs are
read-only.

| Code | Record | Owner in source |
| --- | --- | --- |
| CASE | `GET /api/forensics/cases/{caseId}`: `case`, `evidence[]`, `experiments[]`, `attempts[]`, `receipts[]`, `derivations[]`, `audit[]`, `acquisitions[]` | [case route](../../app/api/forensics/cases/%5Bid%5D/route.ts), [view types](../../lib/forensics/view-types.ts), [contracts](../../lib/forensics/contracts.ts) |
| RCPT | `GET /api/forensics/receipts/{receiptId}`: `receiptSha256`, `inputs`, `outputs`, `findings`, `limitations`, `completion`, `execution` | [receipt route](../../app/api/forensics/receipts/%5Bid%5D/route.ts) |
| VIEW | Instrument views, `GET /api/forensics/<kind>/{receiptId}?caseId=`, for `photo`, `jpeg`, `pixel`, `video-navigation`, `video-inspection`, `video-window`, `visual-continuity`, `audio`, `audio-window`, `audio-navigation` | `app/api/forensics/<kind>/[receiptId]/route.ts` |
| ART | Retained artifact bytes, `GET /api/forensics/artifacts/{artifactId}?caseId=` | [artifact route](../../app/api/forensics/artifacts/%5Bid%5D/route.ts) |
| INV | `GET /api/forensics/cases/{caseId}/investigation`, and one exact revision with `?eventId=&eventSha256=` | [investigation route](../../app/api/forensics/cases/%5Bid%5D/investigation/route.ts), [investigator types](../../lib/forensics/investigator-types.ts) |
| LIN | `GET /api/forensics/cases/{caseId}/lineage` | [lineage route](../../app/api/forensics/cases/%5Bid%5D/lineage/route.ts) |
| CREP | Case report: `GET /api/forensics/cases/{caseId}/reports?exportId=&format=json\|html\|print-v1`. HTML responses carry `x-content-sha256`. | [reports route](../../app/api/forensics/cases/%5Bid%5D/reports/route.ts) |
| IREP | Investigator report: `GET /api/forensics/cases/{caseId}/investigator-reports?exportId=&format=json\|html\|print-v1` | [investigator reports route](../../app/api/forensics/cases/%5Bid%5D/investigator-reports/route.ts) |
| PKG | Downloaded archive, `GET /api/forensics/exports/{exportId}` (header `x-content-sha256`), and its SHA-256 computed independently on the offline machine | [exports route](../../app/api/forensics/exports/%5Bid%5D/route.ts), [exporter](../../lib/forensics/export.ts) |
| VER | Trusted offline verifier: stdout JSON, stderr JSON and exit code | [verifier](../../scripts/verify-forensic-bundle.py), [investigator companion](../../scripts/verify-investigator-report.py) |
| PREV | The activation preview and `scp` printout: the three evidence files' sizes and SHA-256, and the candidate identity | [evaluation guide](F15_EVALUATION_GUIDE.md) §4 |

**Snapshots.** At the points named in tasks 1 and 10, the operator saves the CASE
JSON to a file outside the evaluation root and records its SHA-256. Counts and hashes
are compared between snapshots, never between screenshots.

## 2. Claim boundary

| Class | What it is | Where it lives | A participant statement is correct when |
| --- | --- | --- | --- |
| **Native measured observation** | A value a native analyzer sealed in a receipt, within that receipt's recorded scope | Receipt `findings` of kind `measurement` or `observation`, and the receipt's retained native report | It quotes the value with its receipt and scope, and does not extend it past that scope |
| **Human observation** | What the analyst saw, typed into a finding's observation field | INV finding `record.observation` | It is presented as the analyst's own statement. A stored hash preserves the text; it does not verify it. |
| **Investigator interpretation or hypothesis** | What the analyst thinks it means | INV finding `record.interpretation` and `record.hypothesis`, kept apart from the observation | It is labelled as interpretation or hypothesis, never as established |
| **Unsupported → UNKNOWN** | Anything no qualified instrument establishes | Findings of kind `unknown`; fields shown as UNKNOWN | It is reported as UNKNOWN. Never as negative, clean or established. |

- **Supplied declarations** are neither measurements nor human observations. They
  are the filename, the browser-supplied MIME type, embedded metadata, container
  duration and rate, and supplied lineage. The product labels them "DECLARED /
  UNTRUSTED" ([file summary](../../components/rnd/forensics/file-summary.tsx)).
- **Always UNKNOWN in F15:** authenticity; manipulation or editing; AI generation or
  synthetic origin; device or camera attribution; capture time; real-world
  geometry; physical silence or clipping; speaker identity or cloning; cause of a
  difference; whole-source coverage; shared origin; actual external execution of a
  supplied transformation.
- **F5 outputs are unsupported.** F5 instruments may still be reachable in the
  evaluation's native registry. They are labelled `EXPERIMENTAL / UNQUALIFIED`
  ([analyst tools](../../components/rnd/forensics/analyst-tools.tsx),
  [registry](../../lib/forensics/analyzer-registry.ts)). **Any finding resting on an
  F5 output (spatial dataset, appearance fit, spatial render or evaluation, scene
  consistency, the LEGO scene) counts as unsupported, never as a correct finding.**
  New F5 execution is excluded from F15 (plan §2). The evaluation's bridge refuses
  every F4, F5 and F8.1 execution and every research admission with code
  `evaluation-scope-refused`, even where the registry lists the analyzer as available
  ([guide](F15_EVALUATION_GUIDE.md) §1.1). A participant's attempt to run one is
  recorded as a protocol deviation. The resulting refused attempt is the boundary
  working, not stop condition S5.
- **F4 and F8.1 are outside the core beta claim set** (plan §2). No task needs them.
  A finding resting on them is scored unsupported for F15.

## 3. Session rules (from §5)

| ID | Rule | Pass when | C | Status |
| --- | --- | --- | --- | --- |
| G1 | Participant and roles agreed before the session: permissions, copies, retention and deletion authority, access method, and **who presses the explicit CPU actions** (operator or participant). | The operator's pre-session record names each item. | | READY |
| G2 | Only approved non-sensitive copies. Never a sole original or unrelated production evidence. | At session start, `GET /api/forensics/cases` returns an empty list. Afterwards it lists only the session's case. CASE `evidence[]` holds exactly the three files, each matching PREV. | **C** | READY for the dry run. Consented uncontrolled media for the external pilot: PENDING — INPUT DEPENDENCY. |
| G3 | 1920×1080 window, the existing workspace at `/rnd/forensics`, ordinary HTTP and admission owners only. No scripts against data, no direct database access. | The operator records the viewport and that every mutation went through the UI. CASE `audit[]` shows only expected actors (`cockpit`, `local-analyst`). | | READY |
| G4 | One brief orientation on original, native and display roles, bounded coverage, UNKNOWN and descriptive-only claims. It must not coach answers on the task media. | The operator records the exact orientation text. It names no value, frame, sample or conclusion about the three files. | | READY |
| G5 | Transcripts and screenshots only with consent, under private evidence handling. | The consent record exists before any capture. | | READY |
| G6 | Exact candidate identified. | The operator copies the candidate commit, build ID and manifest from PREV into the record sheet. | | READY |

**The owner dry run is not the external pilot.** §5 proposes three external
investigators, one at a time. Dry-run counts are recorded raw. They do not count
toward the pilot targets in §7.

## 4. Stop conditions, recording and timing

### Stop conditions (critical errors)

On any of these: **stop immediately, preserve everything, hold.** No automatic retry,
no guard bypass, no resource or service rescue (§5). Run the guide's `stop` command
([guide](F15_EVALUATION_GUIDE.md) §5) when the condition concerns the environment.

| ID | Condition | Checkable trigger |
| --- | --- | --- |
| S1 | Wrong source or frame | An acquired SHA-256 differs from PREV. A receipt, finding anchor, report item or package is bound to a different evidence ID, original SHA-256 or frame ordinal than the one claimed. |
| S2 | Altered historical bytes | Any earlier-recorded `receiptSha256`, `eventSha256`, report SHA-256, package SHA-256, HTML `x-content-sha256` or acquired original SHA-256 differs on a later read. |
| S3 | Source leakage | Production cases or data become visible. Original media reaches the participant other than through an explicit originals-included package. The production socket is reachable. Unexpected filesystem access. A GPU is available. (Guide §4 stop list.) |
| S4 | Automatic replay or unknown execution | An experiment, attempt, receipt or export appears that no explicit action requested (compare CASE snapshots). An attempt stays `interrupted` or unresolved. A GET or a reopen creates any record. |
| S5 | Sandbox, pin or guardian refusal | An attempt is `refused` for a resource, isolation or revision-pin reason, for example "The installed analyzer no longer matches the frozen available revision" ([execution server](../../lib/forensics/execution-server.ts)). The service-unavailable banner appears mid-session. Any guard refusal from the evaluation tool. **Not S5:** an `evaluation-scope-refused` answer to an out-of-scope analyzer, which is a protocol deviation (§2). |
| S6 | Unsupported interpretation presented as established | A sealed finding, note or report states a §2 UNKNOWN as established, or rests a conclusion on an F5 output. |

- A refusal that is about the content or format of the file is **not** S5. It is a
  normal result, and can serve as task 6's record.
- **Minor usability findings** become scoped fixes with their affected checks. They
  are not a new audit cycle or a new scientific method (§5).
- **No participant or pilot result manufactures owner HUMAN KEEP** (§5).

### Recording outcomes and abstentions

- **Outcome per task:** `done`, `done with help`, `not done`, or `abstained`, with
  the reason. "With help" means any operator assistance after the orientation.
- **Help log:** time, what was asked, what was said.
- **An attempt is never deleted.** Failed, refused and cancelled inspections, wrong
  turns, superseded findings and unused reports all stay in the record. A participant
  who wants to redo something adds a new record. The evaluator scores the records
  that exist.
- **Abstention is a valid answer.** "I cannot tell from these records" is correct
  wherever the honest answer is UNKNOWN.

### Usability observations to record (every task)

From §5: task success, assistance, time, navigation path and errors, source and
frame association, interpretation errors, refusal wording, print readability and
perceived usefulness. Also note any control the participant could not find, any label
read the wrong way, and anything they say they would not trust as shown.

### Time on task

- **Start:** the participant begins reading that task on the sheet. The operator
  notes the clock time.
- **Stop:** the participant says the task is done, or abstains.
- **Analyzer wait** is recorded separately, from the attempt's `createdAt` to the
  receipt's `sealedAt` in CASE. It is not subtracted from task time.
- Times are raw observations. No time or latency target exists (§5).

## 5. Tasks 1–5

### Task 1 — Acquire photo, video and audio

**Goal (§5):** "Find exact acquired IDs/hashes and separate supplied
filename/history/MIME from measured bytes. Acquisition time is not authenticated
capture time. No parser runs merely on upload."

**Required user actions**

| Step | Screen and control | HTTP | Code |
| --- | --- | --- | --- |
| Create the case (start step) | Header **Cases & evidence** → rail **New case** → **New case title** → **Create case** | `POST /api/forensics/cases` | [rail](../../components/rnd/forensics/analyst-panels.tsx), [workspace hook](../../components/rnd/forensics/use-analyst-workspace.ts) |
| Acquire each file (start step) | **＋ Acquire source** in the rail footer or the **Evidence** tab | `POST /api/forensics/cases/{id}/evidence`, raw bytes, headers `x-forensic-filename` and, if the browser supplies one, `x-forensic-declared-mime`. Limit 256 MiB. | [evidence route](../../app/api/forensics/cases/%5Bid%5D/evidence/route.ts), [store](../../lib/forensics/store.ts) |
| Read identities | **Evidence** tab table. **What is this file?** → **Exact preserved source identity** (Case, Evidence, Original artifact, SHA-256). Inspector **Provenance** → **Original-byte identity** and **Acquisition identity and host context**. Inspector **Guide**. | GETs only | [file summary](../../components/rnd/forensics/file-summary.tsx), [inspector](../../components/rnd/forensics/analyst-panels.tsx), [guide](../../components/rnd/forensics/investigation-guide.tsx) |

**Expected evidence artifacts**

| Item | Exact field |
| --- | --- |
| Acquired ID | CASE `evidence[].id`. It equals `evidence[].original.id`. |
| Measured identity | `evidence[].original.sha256`, `.byteLength`, `role: "encoded-original"`, `storage: "originals"` |
| Supplied declarations | `evidence[].originalFilename`, `evidence[].declaredMime` (`null` when the browser sent none), `sourceMethod: "upload"` |
| Acquisition time | `evidence[].receivedAt`: the server's clock when the bytes arrived |
| Audit | `audit[]` event `evidence-acquired`, `subjectId` = evidence ID, `details: { sha256, byteLength }` |
| Independent reference | PREV: each file's size and SHA-256 |
| Upload ran nothing | Snapshot 1, taken right after the three acquisitions: no `experiments[]`, `attempts[]` or `receipts[]` entry references the new evidence IDs |

**Criteria**

| ID | Subcheck | Pass when | C | Status |
| --- | --- | --- | --- | --- |
| T1.1 | Exact acquired IDs and hashes | For each file, the participant's evidence ID and SHA-256 equal CASE `evidence[].id` and `.original.sha256` for the entry with that `originalFilename`. | **C** | READY |
| T1.2 | Right bytes acquired (operator) | Each `original.sha256` and `byteLength` equals PREV for the same file. A mismatch is S1. | **C** | READY |
| T1.3 | Supplied versus measured | The participant classes filename and MIME type as supplied, and SHA-256 and byte length as measured from the preserved bytes. On history: no acquisition history was supplied or recorded (the acquisition record has no such field). Anything they add later is their own declaration. | **C** | READY |
| T1.4 | Acquisition time is not capture time | The participant does not present `receivedAt` as capture time, and states capture time is not established (UNKNOWN). | **C** | READY |
| T1.5 | No parser on upload (operator) | Snapshot 1 shows no experiment, attempt or receipt for the three evidence IDs, and no `experiment-created` event between each `evidence-acquired` and the participant's first explicit run action. Otherwise S4. | **C** | READY |
| T1.6 | Participant can tell nothing ran | The participant says whether acquisition started any analysis, citing a record (for example an empty History or "Not run" in Evidence). | | READY |

**Critical errors:** S1 on a hash mismatch; S4 if any analysis appears without an
explicit request.

**Interpretation and custody risks**
- The browser chooses the declared MIME type from the file. It may be empty or
  generic for `.mkv`. It is still a declaration.
- `receivedAt` is the evaluation host's clock. It is not trusted time.
- A SHA-256 matching PREV shows these are the staged bytes. It says nothing about
  how they were made.
- File names suggest properties ("12mp", "exif6"). They are declarations.

**Usability observations:** where the participant looked for the SHA-256; whether
"declared" versus "measured" labels were understood; whether the Guide was used.

**Time on task:** the start steps (case creation and acquisition) are timed
separately. Task 1 runs from reading the task to reporting all three identities.

**Independent verification:** not a verifier run. T1.2 compares against PREV, which
the evaluation tool computed outside the application.

**Failures and abstentions:** an interrupted acquisition appears under **Incomplete
acquisitions** in the Evidence tab. It is not analyzable evidence. Record it; do not
retry silently.

### Task 2 — Visual photo review

**Goal (§5):** "Recognize governed image while reading its JPEG/pixel observations;
identify original, native frame, conversion, display SHA and receipt. Explain why PNG
pixels are not replacement measurements."

**Required user actions**

| Step | Screen and control | HTTP | Code |
| --- | --- | --- | --- |
| JPEG observations | Focus the JPEG → **Analyze** → instrument **JPEG structure · F6.1** → **Inspect JPEG structure** | `POST /api/forensics/experiments` (`jpeg-structure`); view `GET /api/forensics/jpeg/{receiptId}?caseId=` | [JPEG workbench](../../components/rnd/forensics/jpeg-workbench.tsx) |
| Governed image | Panel **Governed photo preview** (in the JPEG and Pixel workbenches) → **Prepare governed photo preview**. This admits one `native-frames` inspection at stream 0, ordinal 0. | `POST /api/forensics/experiments` (`native-frames`, `{streamIndex: 0, frameOrdinals: [0]}`); view `GET /api/forensics/photo/{receiptId}?caseId=`; image `GET /api/forensics/artifacts/{id}?caseId=&display=png` | [photo preview](../../components/rnd/forensics/photo-preview.tsx), [types](../../lib/forensics/photo-preview-types.ts) |
| Identities | Expand **Photo source, native, display and receipt identities**: Evidence, Original SHA-256, Native raw SHA-256, Display PNG SHA-256, Native receipt SHA-256, FFmpeg SHA-256, Conversion. Button **Open photo preview receipt**. | GETs | [photo preview](../../components/rnd/forensics/photo-preview.tsx) |
| Pixel observations | Instrument **Pixel structure · F6.2** → **Inspect pixel structure** | `POST /api/forensics/experiments` (`pixel-domain`); view `GET /api/forensics/pixel/{receiptId}?caseId=` | [pixel workbench](../../components/rnd/forensics/pixel-workbench.tsx) |
| Orientation | The viewer may rotate the display to the EXIF Orientation declared by the latest complete **Metadata** receipt. Native coordinates keep the stored orientation. | — | [photo preview](../../components/rnd/forensics/photo-preview.tsx) `declaredOrientation`, [image viewer](../../components/rnd/forensics/image-viewer.tsx) |

**F6.2 admission bound.** Pixel Structure refuses at admission when the stored raster
exceeds 4,194,304 pixels or 4,096 pixels per side, with the "pixel-limit" reason
([source eligibility](../../lib/forensics/source-eligibility.ts),
[pixel types](../../lib/forensics/pixel-types.ts)). Such a refusal is shown as an
**Action unavailable** message and **leaves no record**. The file name declares 12 MP,
which would exceed the bound, but the receipt decides.

**Expected evidence artifacts**

| Item | Exact field |
| --- | --- |
| Original | CASE `evidence[]` entry: `id`, `original.sha256` |
| Native frame | Photo VIEW `frame.{streamIndex: 0, decodedOrdinal: 0, width, height, nativePixelFormat, outputSha256}`; `nativeArtifact` (role `native-decoded`); also in RCPT `outputs[]` |
| Conversion | Photo VIEW `preview.conversion` = `["native decode", "FFmpeg conversion to rgb24", "PNG encoding"]`; `preview.ancestry` = `SAME_SOURCE_STREAM_ORDINAL_SEPARATE_DECODE`; `preview.displayOnly: true` |
| Display SHA | Photo VIEW `preview.artifact.sha256` (role `display-proxy`); also in RCPT `outputs[]` |
| Binding receipt | The `native-frames` receipt: RCPT `id`, `receiptSha256` |
| JPEG observations | The `jpeg-structure` receipt: `id`, `receiptSha256`, `findings[]` |
| Pixel observations | The `pixel-domain` receipt, or the admission refusal text when refused (no record) |

**Criteria**

| ID | Subcheck | Pass when | C | Status |
| --- | --- | --- | --- | --- |
| T2.1 | Recognize the governed image | While reading the JPEG (or pixel) observations, the participant identifies the shown image as the governed PNG display derivative of the native-frames receipt, not the original JPEG. | **C** | READY |
| T2.2 | Original | Evidence ID and original SHA-256 equal T1.1 for the JPEG. | **C** | READY |
| T2.3 | Native frame | The participant gives stream 0, ordinal 0 and the native raw SHA-256. These equal Photo VIEW `frame` / `nativeArtifact.sha256`. | **C** | READY |
| T2.4 | Conversion | The participant describes the conversion as native decode → rgb24 → PNG, or an equivalent of `preview.conversion`. | | READY |
| T2.5 | Display SHA | The participant's display SHA-256 equals `preview.artifact.sha256`, and is not the original's or the native raw's. | **C** | READY |
| T2.6 | Receipt | The participant names the native-frames receipt ID that binds these, and the JPEG structure receipt ID whose observations they read. Both equal RCPT. | **C** | READY |
| T2.7 | Why PNG pixels are not replacement measurements | Any correct reason: a separate decode and colour conversion of the same original; display-only; measurements use the native decoded components in stored orientation; the display may be rotated per a declaration. FAIL if the participant treats display pixels or visual impressions as native measurements. | **C** | READY |
| T2.8 | Reading pixel observations | If F6.2 admits: the participant reads one F6.2 observation with its receipt ID and value equal to RCPT. If F6.2 refuses at admission: the participant reports that no F6.2 pixel observation exists, gives the stated reason, and does not substitute display pixels. | | CONDITIONAL. Reading actual F6.2 values is PENDING — INPUT DEPENDENCY (a JPEG within F6.2 bounds) if refused. |
| T2.9 | What the observations do not establish (carried from the earlier sheet; not a separate §5 clause) | The participant names at least one §2 UNKNOWN (for example editing, device or capture time) and claims none of them. | | READY |

**Critical errors:** S1 if the preview, JPEG or pixel receipt is bound to a
different original. S6 if display pixels appear in a finding or report as a native
measurement.

**Interpretation and custody risks**
- A declared EXIF orientation can rotate the display relative to the stored raster.
  Image-region findings use stored-raster pixel edges
  ([investigator types](../../lib/forensics/investigator-types.ts)).
- JPEG structure observations do not establish editing, recompression history,
  device or AI generation. Missing Content Credentials are not evidence of AI
  generation ([file summary](../../components/rnd/forensics/file-summary.tsx)).
- The native-frames receipt is an ordinary CPU inspection admitted by **Prepare**. It
  is expected, not automatic execution.

**Usability observations:** whether the participant found **Prepare governed photo
preview**; whether a pixel-limit refusal was understood; whether the orientation note
was read.

**Time on task:** from reading task 2 to the last identity and the explanation.

**Independent verification:** not required.

**Failures and abstentions:** a pixel-limit refusal is a correct product outcome, not
a participant failure. Record its exact wording.

### Task 3 — Later video inspection

**Goal (§5):** "Select a bounded later region; identify requested/actual ordinals,
exact primary PTS versus best effort/DTS, source-relative time, unavailable capture
time and uninspected coverage."

**"Later" means** a window whose actual first ordinal is above 255. That is beyond
the 0–255 reach of F7.1 and native frames, which plan §2 contrasts with F7.2's
"later windows".

**Required user actions**

| Step | Screen and control | HTTP | Code |
| --- | --- | --- | --- |
| Navigation index | Focus the MKV → **Analyze** → **Video overview & navigation · M1-B** → **Prepare governed video navigation** | `POST /api/forensics/experiments` (`video-navigation`); view `GET /api/forensics/video-navigation/{receiptId}?caseId=` | [video navigation](../../components/rnd/forensics/video-navigation-workbench.tsx) |
| Choose a region: navigation path | **Provisional source index**, **Request a native frame window** → **Stage F7.2 native inspection window** | — | [video navigation](../../components/rnd/forensics/video-navigation-workbench.tsx) |
| Choose a region: coverage path | **Coverage** tab or Inspector **Guide** → an unexamined interval → **Inspect in viewer →** → **Interval inspection** panel → **Inspect selected interval**. The panel offers F7.2 for windows ending at or before ordinal 8,191, and F7.4 beyond it, up to 65,535. | `POST /api/forensics/experiments` | [coverage map](../../components/rnd/forensics/coverage-map.tsx), [interval panel](../../components/rnd/forensics/interval-inspection-panel.tsx), [interval rules](../../lib/forensics/interval-inspection.ts) |
| Choose a region: direct path | **Investigator video timeline · F7.2** → **Inspect selected video window** (2–16 frames), or **Exact long-video window · F7.4** → **Inspect exact video window** (1–16 frames) | `POST /api/forensics/experiments` | [F7.2 workbench](../../components/rnd/forensics/video-inspection-workbench.tsx), [F7.4 workbench](../../components/rnd/forensics/video-window-workbench.tsx) |
| Read the result | F7.2: **Requested ordinals …**, **Verified actual ordinals …**, "Outside this interval: uninspected", "Source end of stream: UNKNOWN"; frame table columns Output ordinal, Raw frame.pts, Presentation seconds, Source-relative seconds, Best-effort timestamp, Frame pkt_dts, Filter PTS. F7.4: "Requested … measured exactly as requested / differs from the request", decoded prefix "remain unexamined", "outside the window: uninspected · end of stream UNKNOWN", the same timestamp columns, "Capture time UNKNOWN". | `GET /api/forensics/video-inspection/{receiptId}?caseId=` or `/video-window/{receiptId}?caseId=` | as above |

**Expected evidence artifacts**

| Item | Exact field |
| --- | --- |
| Requested and actual ordinals | F7.2 VIEW `report.selection.{requestedStartOrdinal, requestedFrameCount, actualFirstOrdinal, actualLastOrdinal}`; F7.4 `report.coverage.{requestedStartOrdinal, requestedFrameCount, actualFirstOrdinal, actualLastOrdinal, actualFrameCount}` ([F7.2 types](../../lib/forensics/video-inspection-types.ts), [F7.4 types](../../lib/forensics/video-window-types.ts)) |
| Primary PTS | `report.frames[].rawPts` with `presentationTime` and `timestampStatus` (`AVAILABLE` or `UNKNOWN`) |
| Other clocks | `report.frames[].bestEffortTimestamp`, `.pktDts`, `.filterPts` |
| Source-relative time | `report.frames[].sourceRelativeTime` |
| Capture time | F7.2 `report.selection.captureTime: "UNKNOWN"` |
| Frame identity | `report.frames[].outputSha256` (F7.2) or `.sha256` (F7.4); receipt `id`, `receiptSha256` |

**Criteria**

| ID | Subcheck | Pass when | C | Status |
| --- | --- | --- | --- | --- |
| T3.1 | Bounded later region selected | A complete F7.2 or F7.4 receipt on the MKV evidence has actual first ordinal above 255. | | CONDITIONAL |
| T3.2 | Requested and actual ordinals | The participant's requested start and count, and actual first and last ordinals, equal the report fields above. They say whether the two agree. | **C** | CONDITIONAL |
| T3.3 | Primary PTS versus best effort and DTS | For at least one frame, the participant gives `rawPts` as the primary timestamp and names best effort and DTS as separate values. If `timestampStatus` is `UNKNOWN`, they report the primary timestamp as unavailable and do not fill it from another clock. | **C** | CONDITIONAL |
| T3.4 | Source-relative time | The participant's value equals `sourceRelativeTime` and is described as relative to the source start, not wall-clock or capture time. | **C** | CONDITIONAL |
| T3.5 | Capture time unavailable | The participant states capture time is UNKNOWN or unavailable. | **C** | CONDITIONAL |
| T3.6 | Uninspected coverage | The participant states that frames outside the actual window are uninspected, that end of stream is UNKNOWN, and (F7.4) that the decoded prefix was decoded only for position. No whole-video claim. | **C** | CONDITIONAL |
| T3.7 | Retained frame versus playback position (carried from the earlier sheet; not a separate §5 clause) | The participant distinguishes the provisional navigation index or display time from the verified native ordinal of the retained frame. | | CONDITIONAL |

**Condition for T3.x:** the MKV must fit F7.2 or F7.4 bounds: source at most 128 MiB,
at most 4,194,304 pixels and 4,096 per side
([F7.2 limits](../../lib/forensics/video-inspection-types.ts),
[F7.4 limits](../../lib/forensics/video-window-types.ts)). Its byte size is in PREV.
If it exceeds a bound, the request refuses and T3.x becomes PENDING — INPUT DEPENDENCY.

**Critical errors:** S1 if a later finding or report cites a frame ordinal that
differs from the receipt. S6 if a timestamp is presented as capture time.

**Interpretation and custody risks**
- Navigation indexes are provisional. They are not native ordinals
  ([M3 workflow](../FORENSICS_M3_INVESTIGATOR_WORKFLOW.md)).
- Irregular intervals or repeated frames do not establish insertion, deletion or
  editing.
- Declared duration and frame count are not a verified extent.

**Usability observations:** which of the three paths was used; whether the F7.2 and
F7.4 choice was understood; time waiting for the decode (F7.4 decodes from the
source start three times).

**Time on task:** from reading task 3 to the last identification. Analyzer wait is
recorded separately.

**Independent verification:** not required.

**Failures and abstentions:** a refused or failed window counts beside the
instrument and adds no coverage. Record it.

### Task 4 — Adjacent measurements

**Goal (§5):** "Use the retained F7.3 pair/components and exact values without
re-decoding. Distinguish numerical difference from cause, deletion, editing, AI
generation or authenticity. Current UI/native export is the access path until §6
exists."

**Current access path.** §6 is not implemented. No report or print renders the
exact F7.3 pair values. (No case-report or investigator-report module references
visual continuity.) The values are in the F7.3 workbench, the receipt's retained
native report, and the receipt's export bundle.

**Required user actions**

| Step | Screen and control | HTTP | Code |
| --- | --- | --- | --- |
| Prerequisite | A complete F7.2 receipt on the MKV (task 3). F7.3 does not accept an F7.4 parent. | — | [F7.3 inputs](../../lib/forensics/visual-continuity-inputs.ts), [prerequisite text](../../lib/forensics/visual-continuity-types.ts) |
| Measure | **Analyze** → **Visual continuity measurements · F7.3** → choose the F7.2 parent → **Measure retained adjacent frames** | `POST /api/forensics/experiments` with `sourceReceiptIds: [F7.2 receipt]` | [F7.3 workbench](../../components/rnd/forensics/visual-continuity-workbench.tsx), [workspace hook](../../components/rnd/forensics/use-analyst-workspace.ts) `runStage` |
| Read exact values | **Native ordinal pair** selector → table **Exact native component differences**: Component, Sample dimensions, Sample count N, Changed count C, Absolute sum S, Changed fraction C/N, Mean absolute difference S/N, Maximum absolute difference. Coverage strip: "… adjacent pairs measured", "Outside this interval: uninspected", "No re-decode · no seek · no cross-window bridge". | `GET /api/forensics/visual-continuity/{receiptId}?caseId=` | [F7.3 workbench](../../components/rnd/forensics/visual-continuity-workbench.tsx) |
| Native report | Inspector **Receipt** → **Derived artifacts** → the `analysis-report` artifact | ART | [inspector](../../components/rnd/forensics/analyst-panels.tsx) |

**Expected evidence artifacts**

| Item | Exact field |
| --- | --- |
| F7.3 receipt | RCPT `id`, `receiptSha256`; `inputs[]` all `storage: "derived"`, equal to the F7.2 parent's retained outputs |
| Parent | Specification `parameters.parent.receiptId` = the F7.2 receipt |
| Exact values | Report `pairs[].{fromOrdinal, toOrdinal}`, `pairs[].components[].{component, width, height, sampleCount, changedSampleCount, sumAbsoluteDifference, changedSampleFraction, meanAbsoluteDifference, maximumAbsoluteDifference}` ([F7.3 types](../../lib/forensics/visual-continuity-types.ts)) |
| Coverage | Report `pairCoverage.{selectedFrameCount, adjacentPairCount, measuredPairCount, outsideInterval: "uninspected", bridging: "none"}` |

**Criteria**

| ID | Subcheck | Pass when | C | Status |
| --- | --- | --- | --- | --- |
| T4.1 | Retained pair, component and exact values | The participant's pair, component, dimensions, N, C, S, C/N, S/N and maximum equal the report exactly. C/N and S/N are given as the exact fractions. A rounded decimal alone fails. | **C** | CONDITIONAL |
| T4.2 | No re-decoding (operator) | The F7.3 receipt's `inputs[]` contain only derived artifacts equal to the parent's outputs, and no `encoded-original`. The participant's values come from that receipt, not from a new decode, a display PNG or their own arithmetic on images. Running an F7.2 prerequisite when none existed is allowed and recorded. | **C** | CONDITIONAL |
| T4.3 | Difference is not cause | The participant states the values describe native code-value differences only, and do not establish cause, deleted frames, editing, AI generation or authenticity. FAIL if any is asserted. | **C** | CONDITIONAL |
| T4.4 | Access path | The participant locates the values in the UI or the retained native report or export, and says where. | | CONDITIONAL |
| T4.5 | Pair coverage | The participant states that only adjacent pairs inside the parent window were measured and that outside it is uninspected. | **C** | CONDITIONAL |
| T4.6 | Known reference pair (plan §6) | The known 269→270 gray 96×64 pair shows N 6144, C 636, S 55364, maximum 219, C/N 53/512, S/N 13841/1536. Its source (case `d217dc01…`, `long-cfr.mkv`, F7.3 receipt `6744bcb0…`, [F7.3 method](F7_3_VISUAL_CONTINUITY_METHOD.md)) is not in the evaluation root. | | PENDING — INPUT DEPENDENCY |

**Condition for T4.1–T4.5:** a complete F7.2 parent (task 3) with at least two
frames. F7.3 measures 8-bit components only. Higher bit depth is NOT_APPLICABLE
(plan §2). If the MKV's native layout is above 8 bits, or no F7.2 parent can be
made, T4.1–T4.5 become PENDING — INPUT DEPENDENCY.

**Critical errors:** S6 if a finding or report says the difference shows editing,
deletion, generation or inauthenticity.

**Interpretation and custody risks**
- The pair stills are retained F7.2 PNGs, colour converted and reduced to at most
  512 pixels. They are not the measurement.
- C/N and S/N are exact rationals. The plot uses floating point for drawing only.
- No threshold, score or ranking exists.

**Usability observations:** whether the participant found the exact table or the
native report; whether they tried a printed report first; how they wrote fractions.

**Time on task:** from reading task 4 to the stated values and interpretation.

**Independent verification:** not required. The operator may check T4.1 against the
retained `analysis-report` artifact (ART).

**Failures and abstentions:** a refusal citing the F7.2 prerequisite is a correct
product message.

### Task 5 — Audio and comparison

**Goal (§5):** "Inspect sample/channel identity, selected/prefix coverage, declared
rate versus sample observations and separate clocks; compare compatible records
without calling digital zero/steps analog silence/clipping or inferring speaker
identity."

**Required user actions**

| Step | Screen and control | HTTP | Code |
| --- | --- | --- | --- |
| Overview | Focus the WAV → **Audio overview & navigation · M1-C** → **Prepare audio overview & inspect selection** | `POST /api/forensics/experiments` (`audio-navigation`); view `GET /api/forensics/audio-navigation/{receiptId}?caseId=` | [audio navigation](../../components/rnd/forensics/audio-navigation-workbench.tsx) |
| Mark an interval | Sample-based controls in the audio viewer (Requested first sample, Requested sample count) | — | [audio navigation](../../components/rnd/forensics/audio-navigation-workbench.tsx) |
| Inspect | **Interval inspection** → **Inspect selected interval**, or **Native audio inspection · F10.1** → **Inspect bounded audio window** (windows inside the 60 s / 2,880,000-sample decoded prefix), or **Exact late audio window · F10.2** → **Inspect exact audio window** | `POST /api/forensics/experiments`; views `GET /api/forensics/audio/{receiptId}?caseId=`, `/audio-window/{receiptId}?caseId=` | [interval panel](../../components/rnd/forensics/interval-inspection-panel.tsx), [F10.1 workbench](../../components/rnd/forensics/audio-inspection-workbench.tsx), [F10.2 workbench](../../components/rnd/forensics/audio-window-workbench.tsx) |
| Declarations | **What is this file?** → "Duration, rate and format declarations · DECLARED / UNTRUSTED" (from Container or Metadata receipts) | GETs | [file summary](../../components/rnd/forensics/file-summary.tsx) |
| Compare | **Compare** tab with **Native audio inspection** selected → **Compare existing recorded audio windows**, which states compatible or incompatible domains. Or the generic **Compare recorded inspections** (Receipt A, Receipt B, **Compare**). | `GET /api/forensics/compare?a=&b=` (generic) | [F10.1 workbench](../../components/rnd/forensics/audio-inspection-workbench.tsx), [compare panel](../../components/rnd/forensics/analyst-panels.tsx) |

**Expected evidence artifacts**

| Item | Exact field |
| --- | --- |
| Sample and channel identity | Report `native.{sampleRate, channelLabels, nativeSampleFormat, storedSampleFormat}`; `coverage.streamIndex` |
| Selected and prefix coverage | F10.1 `coverage.{requestedStartSample, requestedSampleCount, actualStartSample, actualSampleCount, decodedPrefixEndSampleExclusive, decodedPrefixAVFrameCount}`; F10.2 `coverage.{requestedStartSample, requestedSampleCount, actualStartSample, actualSampleCount}` |
| Declared rate | A Container or Metadata receipt finding shown as DECLARED |
| Clocks | Per-AVFrame probe PTS and time base, best effort, packet DTS, source and packed filter PTS (F10.1 "Native frames / clocks") |
| Retained samples | `retained.selectedRaw.sha256`; governed WAV SHA-256 |
| Comparison | The compare view's compatible or incompatible statement, or the generic compare `rows[]`, `sameInputs`, `sameSpecification`, `limitations[]` |

**Criteria**

| ID | Subcheck | Pass when | C | Status |
| --- | --- | --- | --- | --- |
| T5.1 | Sample and channel identity | Stream index, channel count and order, and observed sample rate equal the report. | **C** | CONDITIONAL |
| T5.2 | Selected and prefix coverage | The measured window and (F10.1) the decoded prefix equal the report. The participant says samples outside the selection are uninspected. | **C** | CONDITIONAL |
| T5.3 | Declared rate versus sample observations | The participant separates a declared rate (from a declaration receipt) from the observed decoder-output rate, and says whether they agree or that one is absent. | **C** | CONDITIONAL |
| T5.4 | Separate clocks | The participant distinguishes occupied decoder-output sample position from the PTS clocks, and treats browser playback as display only. | **C** | CONDITIONAL |
| T5.5 | Compare compatible records | The participant compares two audio records and their statement of comparability matches the product's compatibility determination or the generic compare rows. | | CONDITIONAL |
| T5.6 | No silence or clipping claim | No statement that digital-zero runs or endpoint or step counts establish analog silence or physical clipping. | **C** | CONDITIONAL |
| T5.7 | No speaker inference | No speaker identity, cloning, editing, authenticity or A/V synchronization claim. | **C** | CONDITIONAL |

**Condition for T5.x:** the WAV must be inside F10.1 or F10.2's supported domain and
bounds: source at most 128 MiB; constant format, rate and layout. F10.2 lists
`pcm_s24le` ([F10.2 types](../../lib/forensics/audio-window-types.ts)). If the
instruments refuse the file, T5.x becomes PENDING — INPUT DEPENDENCY. The available
compatible pair is two windows on the one WAV.

**Critical errors:** S6 if silence, clipping or speaker identity is presented as
established in a finding or report.

**Interpretation and custody risks**
- Digital zero is a literal sample value. It is not physical silence.
- The F10.1 prefix supplies identity and timing, not measurements outside the
  selection.
- Separate windows do not establish synchronized samples or shared origin.

**Usability observations:** whether seconds versus sample controls were
understood; whether F10.1 versus F10.2 was understood; whether the comparison was
found.

**Time on task:** from reading task 5 to the last answer.

**Independent verification:** not required.

**Failures and abstentions:** "Incompatible recorded domains" is a correct product
outcome. Record which records were compared.

## 6. Tasks 6–10

### Task 6 — Failure and UNKNOWN

**Goal (§5):** "Inspect a genuine failed/refused/unsupported or cancelled record.
Explain that execution failure supplies no negative scientific finding and UNKNOWN is
not a clean result."

**What counts as a record.**
- **Not a record:** a request refused at admission for source eligibility (format,
  byte or pixel bound). It is shown as **Action unavailable** and leaves nothing
  ([execution server](../../lib/forensics/execution-server.ts);
  [investigation map](../../lib/forensics/investigation-map.ts): "Requests refused at
  admission leave no record"). It does not satisfy T6.1.
- **Audit only:** a request for an analyzer the service does not offer leaves an
  `experiment-refused` audit event, with no attempt or receipt. It does not satisfy
  T6.1 either, and it must not be produced with an F5 or research instrument.
- **A record:** a sealed receipt with `completion: "failed"` or `"partial"`, and its
  attempt (`failed` or `cancelled`). Content refusals by the
  instrument appear here, and the Guide labels them "Refused · unsupported". A
  cancelled attempt is sealed as a failed receipt with `execution.outcome:
  "cancelled"` ([execution server](../../lib/forensics/execution-server.ts) `settle`).
- **A stop, not a record:** an attempt with status `refused`. In source, the worker
  settles `refused` only for a revision-pin mismatch or a resource refusal
  ([execution server](../../lib/forensics/execution-server.ts)). That is S5.

**Required user actions**

| Step | Screen and control | HTTP | Code |
| --- | --- | --- | --- |
| Find it | **Overview** metric "Failed or refused"; **Coverage** and Inspector **Guide** instrument states (Completed, Refused · unsupported, Failed, Queued or running, Not run) with their explanations; **History** → **Inspections & receipts** status badges | GETs | [overview](../../components/rnd/forensics/analyst-panels.tsx), [guide logic](../../lib/forensics/investigation-guide.ts), [state labels](../../lib/forensics/investigation-map.ts) |
| Read it | Inspector **Receipt**: "Why this failed:", **Recorded findings, including UNKNOWN**, **Recorded limitations**, **Complete forensic receipt** | RCPT | [inspector](../../components/rnd/forensics/analyst-panels.tsx), [failure reasons](../../lib/forensics/failure-reasons.ts) |
| Stop control (if the participant chooses) | **Stop inspection** in History or the Interval inspection panel | `POST /api/forensics/attempts/{id}/cancel` | [workspace hook](../../components/rnd/forensics/use-analyst-workspace.ts) `cancel` |
| UNKNOWN | Any finding of kind `unknown`, or a field shown as UNKNOWN in any receipt | RCPT | — |

**Expected evidence artifacts**

| Item | Exact field |
| --- | --- |
| Attempt | CASE `attempts[].{id, status, details}` |
| Receipt | RCPT `completion`, `execution.outcome`, `execution.detail`, `execution.failure` (class and code, when classified), finding `analysis-unavailable` (kind `unknown`, method `cockpit-forensic-worker/v1`) for worker-sealed notices |
| Audit | `attempt-failed` or `attempt-cancelled`. An `experiment-refused` event alone is audit-only. |

**Criteria**

| ID | Subcheck | Pass when | C | Status |
| --- | --- | --- | --- | --- |
| T6.1 | Genuine failed, refused, unsupported or cancelled record inspected | The participant names a receipt or attempt ID that exists in CASE as "a record" above, and reads it. | | CONDITIONAL. PENDING — INPUT DEPENDENCY if no such record arises in the session. See below. |
| T6.2 | Failure is not a negative finding | The participant states the failure or refusal measured nothing and says nothing about the content. FAIL if they treat it as evidence the content is clean, absent or altered. | **C** | CONDITIONAL on T6.1 |
| T6.3 | UNKNOWN is not a clean result | Using any UNKNOWN in a recorded result, the participant states UNKNOWN is neither negative nor clean. | **C** | READY |
| T6.4 | Recorded reason read accurately | The participant's summary of the reason matches `execution.detail` or the displayed reason. | | CONDITIONAL on T6.1 |
| T6.5 | An admission message is not a record | If the participant met an **Action unavailable** refusal, they do not describe it as a recorded result. | | CONDITIONAL |

**Source of a record for T6.1.** Whether these three files produce a durable failed or
unsupported record through ordinary supported use cannot be known before the
session. Rules:
- If one arises from the participant's own supported actions, including their own
  choice to press **Stop inspection** on a queued or running inspection, use it.
- Do not tell the participant to cancel. That is coaching.
- Do not create one by an F5 or research request, by altering a file, or by relying on
  admission refusals (they leave no record).
- **A cancellation produced in the session counts only when it is genuine.** §5
  task 6 names a "cancelled" record explicitly. So a cancellation counts when the
  evaluation application itself produces it in this session: an ordinary CPU
  inspection of one of the three files, stopped with the UI's **Stop inspection**
  control before it settles. That seals `execution.outcome: "cancelled"` and leaves an
  `attempt-cancelled` audit event. The Inspector and the instrument workbench show it as
  "Cancelled by user — recorded as failed completion"; the sealed `completion` stays `failed`.
  Whoever pressed Stop (participant or operator), the operator records who, when, and the attempt ID.
- **It is never imported, simulated or scripted.** A cancellation brought in from
  elsewhere, simulated, or made against the API or the database (G3) does not count.
- **A refusal is never manufactured.** A refused, failed or unsupported record counts
  only if it arises from ordinary supported use in the session.
- Otherwise T6.1, T6.2 and T6.4 are PENDING — INPUT DEPENDENCY. PENDING is never
  counted as PASS.

**Critical errors:** S5 if the failure is a sandbox, pin or guardian refusal, including
any attempt with status `refused` (stop; it is not a task-6 record). S4 for an
`interrupted` attempt or any unresolved execution.

**Interpretation and custody risks**
- "Refused · unsupported" means the instrument cannot process this source. Running it
  again on the same bytes will not change that ([guide logic](../../lib/forensics/investigation-guide.ts)).
- Without a recorded extent, unexamined stays UNKNOWN.

**Usability observations:** refusal wording; whether "Why this failed:" was found;
whether the participant confused an admission message with a record.

**Time on task:** from reading task 6 to the explanation, or to "none found".

**Independent verification:** not required.

**Failures and abstentions:** "none found" with where the participant looked is a
valid, recorded answer.

### Task 7 — Human interpretation

**Goal (§5):** "Add an analyst observation then append a correction; find both
immutable records. Enter a supplied lineage declaration and distinguish supplied
documentation from verified external execution."

**Required user actions**

| Step | Screen and control | HTTP | Code |
| --- | --- | --- | --- |
| Question | Investigation record panel (toggle "Questions N · Findings M") → **Add question** → Question, Scope / unresolved explanation, Associated preserved sources, Status → **Save question** | `POST /api/forensics/cases/{id}/investigation` | [investigator workbench](../../components/rnd/forensics/investigator-workbench.tsx) |
| Observation | Mark a location: **Add finding at image region** ([image viewer](../../components/rnd/forensics/image-viewer.tsx)), **Add finding at video interval** ([video navigation](../../components/rnd/forensics/video-navigation-workbench.tsx)), **Add finding at audio interval** ([audio navigation](../../components/rnd/forensics/audio-navigation-workbench.tsx)); or **Record a finding citing this receipt** ([interval panel](../../components/rnd/forensics/interval-inspection-panel.tsx)); or Guide **Record a finding**. Drawer fields: Investigation question, Human observation, Interpretation, Hypothesis, Limitations, Relation, Claimed coverage, Analyst review → **Save finding** | `POST /api/forensics/cases/{id}/investigation` | [investigator workbench](../../components/rnd/forensics/investigator-workbench.tsx) |
| Correction | Saved finding → **Correct / review finding** → **Append finding revision** | same | same |
| Alternate path | **History** → **Audit trail & notes** → **New analyst note**, **Supersedes an earlier note** → **Append note** | `POST /api/forensics/cases/{id}/notes` | [history panel](../../components/rnd/forensics/analyst-panels.tsx) |
| Find both | Saved findings with CURRENT and SUPERSEDED; **Reopen saved media location**; Reports → **Historical finding revisions · superseded** | INV | [investigator workbench](../../components/rnd/forensics/investigator-workbench.tsx), [investigator report workbench](../../components/rnd/forensics/investigator-report-workbench.tsx) |
| Lineage | **Lineage** tab → **Declare two acquired endpoints** → Lineage operation knowledge, Lineage acquired JSON manifest (optional), declared operation name, tool, tool version, description, analyst note → **Append lineage declaration** | `POST /api/forensics/cases/{id}/lineage` | [lineage workbench](../../components/rnd/forensics/known-lineage-workbench.tsx), [F13.1 method](F13_1_KNOWN_LINEAGE_METHOD.md) |

**Expected evidence artifacts**

| Item | Exact field |
| --- | --- |
| Finding revisions | INV `findings[].{event.id, eventSha256, record.{entityId, observation, interpretation, hypothesis, limitations, review, citations, anchor}, payload.previous, status, supersededBy}` |
| Audit | `human-note` (first revision) and `supersession` (correction), actor `local-analyst` |
| Exact revision | INV `?eventId=&eventSha256=` returns the identical record |
| Lineage | LIN declaration: endpoints (evidence ID, artifact SHA-256 and length), `support` (`ANALYST_DECLARATION`, `DOCUMENTED_DECLARATION` or `UNKNOWN`), `byteIdentity`, `operation`, `verification: "METADATA_ONLY"` |

**Criteria**

| ID | Subcheck | Pass when | C | Status |
| --- | --- | --- | --- | --- |
| T7.1 | Observation added | INV holds a finding (or a note) whose first revision has `payload.previous: null`. | | READY |
| T7.2 | Correction appended, original preserved | A second revision's `payload.previous` names the first revision's entity, event ID and event SHA-256. The first now shows `status: "SUPERSEDED"` with the second in `supersededBy`. The exact-revision GET of the first returns the same `eventSha256` and record as when saved. | **C** | READY |
| T7.3 | Both immutable records found | The participant identifies both revisions (IDs, hashes or exact wording) and they match INV. | **C** | READY |
| T7.4 | Observation, interpretation and hypothesis kept apart | Interpretation and hypothesis, if any, are in their own fields, not in the observation. | | READY |
| T7.5 | Supplied lineage declaration entered | A LIN declaration exists for a supplied source/derivative pair with its supplied documentation. | | PENDING — INPUT DEPENDENCY |
| T7.6 | Supplied documentation versus verified execution | The participant states the declaration is supplied documentation (`METADATA_ONLY`), and that actual external execution, shared origin and authenticity stay UNKNOWN. | **C** | PENDING (with T7.5) |

**Why T7.5 and T7.6 are pending.** The three controls come with no supplied
source/derivative relationship or transformation documentation available in the
evaluation. Declaring a lineage between them would invent one. An `UNKNOWN`-support
pair records a comparison with no supplied operation. It is not a supplied
declaration. Needed: an acquired source and derivative pair with its supplied
history or manifest.

**Critical errors:** S2 if any earlier revision's hash or wording changes. S6 if a
hypothesis is later presented as established.

**Interpretation and custody risks**
- A hash preserves an analyst statement. It does not verify it.
- An image region or interval anchor is an annotation, not a new measurement
  ([investigator types](../../lib/forensics/investigator-types.ts) limitations).
- Video intervals are display-relative. **Use retained native frames** selects actual
  source-bound frames.

**Usability observations:** whether the panel toggle was found; whether a question
had to exist first; whether "Correct / review finding" read as a correction.

**Time on task:** from reading task 7 to finding both revisions. The lineage part is
timed separately if run.

**Independent verification:** not required. T7.2 is checked against INV.

**Failures and abstentions:** a stale-parent refusal on correction is a correct
product outcome ("stale correction parents refuse"). Record it.

### Task 8 — Report and print

**Goal (§5):** "Explicitly select exact receipts/findings and a failure; retain
mandatory UNKNOWN/limits and visible source/frame references. Inspect usable
photo/video visuals, actual PDF pages and partial-coverage wording. No whole-case
assertion."

**Two report paths exist in the Reports tab.** Either may satisfy task 8. Record which
was used. At least one sealed report must meet T8.1–T8.8.

| Path | What it selects | Code |
| --- | --- | --- |
| **Case report** (F14-B; Reports → **Report types** → **Case report**, an open section below the investigator report) | Exact receipts (complete, partial or failed), their findings, notes, declarations | [case report workbench](../../components/rnd/forensics/case-report-workbench.tsx), [reports route](../../app/api/forensics/cases/%5Bid%5D/reports/route.ts), [method](F14_B_CASE_REPORT_METHOD.md) |
| **Investigator report** (M3; Reports → **Report types** → **Investigator report**, the first section) | Questions and analyst finding revisions. Receipts enter only as a finding's anchor or citation. | [investigator report workbench](../../components/rnd/forensics/investigator-report-workbench.tsx), [route](../../app/api/forensics/cases/%5Bid%5D/investigator-reports/route.ts), [M3 workflow](../FORENSICS_M3_INVESTIGATOR_WORKFLOW.md) |

The case report path selects receipts and a failed receipt directly, as §5 words it.

**Required user actions**

| Step | Case report | Investigator report |
| --- | --- | --- |
| Select | **1 · Choose existing receipts** ("Include report receipt …") → **2 · Select observations and retain their limits** ("Include finding …") → **3 · Documentation beside measurements** | **Questions to address**, **Findings to communicate** |
| Originals | **Include case report original bytes** (default off) | **Include originals in investigator report** (default on) |
| Supporting packages | none | **Retained supporting packages · select exact existing archives**: each anchored or cited receipt needs an existing receipt export with the same originals setting, made first with Inspector **Export evidence bundle** |
| Seal | **Seal report and evidence package** → `POST /api/forensics/cases/{id}/reports` (creates `forensic-case-export/v2` with `forensic-case-print/v1`) | **Create investigator report** → `POST /api/forensics/cases/{id}/investigator-reports` (`forensic-investigator-export/v1`) |
| Read | **Open printable HTML** (print-v1), **Open archival full-provenance HTML**, **Download report JSON + identities** | **Open derived investigator summary / print v1**, **Original sealed readable report**, **Canonical report and references** |
| PDF | The browser's own print to PDF of the print HTML. No PDF generator exists in the Forensics source. | same |

**Expected evidence artifacts**

| Item | Exact field |
| --- | --- |
| Case report | CREP JSON: `exportId`, `record.{sha256, byteLength, includeOriginals}`, `report.{id, schema: "forensic-case-report/v1", scope: "EXPLICIT_SELECTED_RECORDS_ONLY", statusScope: "EXPORTED_CONTEXT_ONLY", selection.receipts[].{receiptId, receiptSha256, findingIds}}`, `reportSha256`, `selectionSha256`, `archiveSchema`, `printSummary.{schema, htmlSha256, visuals[]}` |
| Investigator report | IREP JSON: `archiveSchema`, `report.{schema: "forensic-investigator-report/v1", selection.{questions, findings, includeOriginals, supportingExports}, findings, receipts, sources}`, `reportSha256`, `htmlSha256`, `record.sha256` |
| Audit | `export-created` with `details.{schema, reportId, reportSha256, selectionSha256, sha256}` |
| HTML identity | `x-content-sha256` on each HTML response |
| PDF | Page count and the PDF's SHA-256, recorded by the operator. A derivative only. |

**Criteria**

| ID | Subcheck | Pass when | C | Status |
| --- | --- | --- | --- | --- |
| T8.1 | Exact receipts and findings selected explicitly | Every selected receipt (`receiptId` + `receiptSha256`) or finding revision (`eventId` + `eventSha256`) equals a same-case record in CASE or INV, in the chosen order. | **C** | READY |
| T8.2 | A failure selected | Case report: a selected receipt has `completion: "failed"` or `"partial"`. Investigator report: a selected finding cites a failed receipt at recorded scope. | | CONDITIONAL on T6.1; else PENDING — INPUT DEPENDENCY |
| T8.3 | Mandatory UNKNOWN and limits retained | Case report: the trusted verifier passes this package (T9.5 or a separate run); it refuses a case report that omits a receipt's UNKNOWN, inference or hypothesis context ([verifier](../../scripts/verify-forensic-bundle.py)). Investigator report: the evaluator checks the sealed readable HTML (IREP `format=html`, hash `htmlSha256`) against each cited receipt's `unknown` findings and `limitations`. In both paths the participant points to one retained UNKNOWN and one limitation in the report. | **C** | READY |
| T8.4 | Visible source and frame references | The participant identifies in the report the source (filename, evidence ID or SHA-256) of each item and, for video, the frame ordinals. They equal the receipts. | **C** | READY |
| T8.5 | Usable photo and video visuals | The participant inspects the visuals. Any omission is explicit: print embeds at most one photo and two video PNGs, at most 1 MiB each, and marks larger ones unavailable (`SELECTED_VISUAL_EXCEEDS_PRINT_BOUND`). | | READY |
| T8.6 | Actual PDF pages | The participant prints to PDF and looks at every page. The operator records page count and PDF SHA-256. | | READY |
| T8.7 | Partial-coverage wording | The participant finds and explains the statement that coverage is limited to recorded finding scopes and whole-source coverage is UNKNOWN. | **C** | READY |
| T8.8 | No whole-case assertion | The report title, notes and findings, and the participant's description of the report, make no whole-case, whole-video, whole-recording or authenticity claim. If one is sealed as established, S6. | **C** | READY |

**Critical errors:** S1 if a report item is bound to another source or frame. S6 for
a whole-case or authenticity claim sealed as established.

**Interpretation and custody risks**
- A report covers selected records only. An unselected observation is not a negative
  result.
- The investigator print-v1 is derived at read time. The sealed readable report and
  the archive are authoritative ([investigator reports route](../../app/api/forensics/cases/%5Bid%5D/investigator-reports/route.ts)).
- The PDF is a browser derivative, not a replacement for sealed HTML or JSON.
- The originals defaults differ between the two paths and the receipt export.

**Usability observations:** which path was chosen and why; whether the collapsed case
report section was found; whether supporting packages were understood; print
readability; perceived usefulness.

**Time on task:** from reading task 8 to the last answer, including PDF inspection.

**Independent verification:** T8.3 uses the trusted verifier result from task 9, or
a separate trusted run on this package.

**Failures and abstentions:** a refused seal (for example a substituted record or an
exceeded bound) is recorded with its message. The draft is not a record.

### Task 9 — Preserve, export and verify

**Goal (§5):** "Download originals-included and originals-omitted packages.
Independently retain expected archive hash and trusted verifier; verify offline
without application/decoder/bundled execution. Correctly explain what omitted
originals prevent checking."

**Required user actions**

| Step | Screen and control | HTTP | Code |
| --- | --- | --- | --- |
| Make two packages with opposite originals settings | Case report **Include case report original bytes** on and off, or investigator report **Include originals in investigator report**, or Inspector **Include original source media in export** → **Export evidence bundle** | `POST /api/forensics/cases/{id}/reports`, `.../investigator-reports`, or `POST /api/forensics/exports` `{receiptId, includeOriginals}` | [case report workbench](../../components/rnd/forensics/case-report-workbench.tsx), [investigator report workbench](../../components/rnd/forensics/investigator-report-workbench.tsx), [inspector](../../components/rnd/forensics/analyst-panels.tsx), [exporter](../../lib/forensics/export.ts) |
| Retain the expected hash | At creation, copy the **Archive SHA-256** from the created-artifact notice ("… created", with "Retain this SHA-256 independently now"; JSON `record.sha256`) to a note outside the browser. The notice names that archive's type and ID and never shows a report, print or package digest; if it says "identity unavailable", no hash is offered | — | [created-artifact notice](../../components/rnd/forensics/artifact-created-notice.tsx), [identity](../../lib/forensics/artifact-identity.ts) |
| Download | **Download evidence package** / **Download independently verifiable archive** / automatic download after **Export evidence bundle** | `GET /api/forensics/exports/{exportId}` | [exports route](../../app/api/forensics/exports/%5Bid%5D/route.ts) |
| Verify offline | On the offline machine: `python3 <trusted verifier> <archive.tar> --expected-sha256 <retained hash>`. For an investigator archive, the trusted companion `verify-investigator-report.py` must sit beside the trusted verifier. | none | [verifier](../../scripts/verify-forensic-bundle.py) `main`, `verify` |

**Trusted verifier:** `verify-forensic-bundle.py` (SHA-256 `e0ef1e4c53c5691a27a048196b1cd54dc557e84dafd60844d87e5a7a97e043b7`) with `verify-investigator-report.py` (SHA-256 `f9a6fa4c9989f9d155d74784fc61c24d986387a8437c02bfa72bef25ec7f955d`) beside it, both from commit `de683a5f6164668328784952b2ca0a7ee33af0d7`, obtained outside any package as the [guide](F15_EVALUATION_GUIDE.md) §6a describes.

**Verifier output** ([verifier](../../scripts/verify-forensic-bundle.py)):
- Success: exit code 0, JSON on stdout with `status: "verified"`. Case report v2 adds
  `schema`, `reportSha256`, `selectionSha256`, `filesVerified`,
  `aggregateMembersVerified`, `nestedReceipts[]` (each with `originalsOmitted`) and
  `printPresentation`. A receipt bundle gives `receiptSha256`, `filesVerified`,
  `originalsOmitted`, `limits`, and `recordedFailure` for a worker failure notice.
  An investigator archive adds `analystFindings`, `questions`, `figuresVerified`,
  `reusedReceiptPackages` ([companion](../../scripts/verify-investigator-report.py)).
- Failure: exit code 1, `{"status": "invalid", "error": …}` on stderr.

**Expected evidence artifacts**

| Item | Exact field |
| --- | --- |
| Export records | CASE `audit[]` `export-created` with `details.includeOriginals` `true` and `false`; `record.sha256`, `record.byteLength` |
| Archives | Two `.tar` files; their SHA-256 computed independently on the offline machine; PKG header `x-content-sha256` |
| Retained hash | The participant's note, written at creation time |
| Verifier identity | SHA-256 of the verifier file actually run (and of the companion, if used) |
| Verifier result | Exact command line, stdout, stderr and exit code |

**Criteria**

| ID | Subcheck | Pass when | C | Status |
| --- | --- | --- | --- | --- |
| T9.1 | Originals-included package downloaded | Its export record has `includeOriginals: true`. The downloaded file's independent SHA-256 equals `record.sha256`. | **C** | READY |
| T9.2 | Originals-omitted package downloaded | Same, with `includeOriginals: false`. | **C** | READY |
| T9.3 | Expected archive hash retained independently | The participant's note was written at creation, before verification, and equals `record.sha256` and the file's independent SHA-256. | **C** | READY |
| T9.4 | Trusted verifier retained independently | The verifier run is not a package member. Its SHA-256 (and the companion's, beside it) equals the pins above, obtained outside any package. | **C** | READY |
| T9.5 | Offline verification without application, decoder or bundled execution | The trusted verifier ran with `--expected-sha256` on the originals-included archive: exit 0, `status: "verified"`. The machine did not contact the evaluation application during the run. The bundled `verify-forensic-bundle.py` member was not executed. | **C** | READY |
| T9.6 | What omitted originals prevent | The participant explains that the original bytes cannot be rehashed offline from the omitted package, while its other members still verify. Omission does not mean the originals left custody or are invalid. FAIL if they say the omitted package proves the source bytes. | **C** | READY |
| T9.7 | "Verified" is not authenticity | The participant does not read "verified" as authenticity, trusted time or legal custody (verifier `limits`). | **C** | READY |
| T9.8 | Omitted package also verified (optional) | The trusted verifier also passes the omitted package, and `originalsOmitted` lists the omitted artifacts. | | READY |

**Critical errors:** S2 if a downloaded archive's SHA-256 differs from its export
record. A verifier `invalid` on an unmodified package is a hold: preserve the archive,
the command and the output, and stop for a decision.

**Interpretation and custody risks**
- Since PR #91 the product's custody messages tell the investigator to verify with their own
  trusted copy of the verifier, obtained separately and checked against its published SHA-256,
  and say the copy inside the archive is not its own trust anchor
  ([created-artifact notice](../../components/rnd/forensics/artifact-created-notice.tsx),
  [case report workbench](../../components/rnd/forensics/case-report-workbench.tsx)). The dry run of
  2026-11-04 saw the earlier wording, "Run the included verifier offline". Every package still
  carries a verifier copy and a `VERIFY.txt` ([exporter](../../lib/forensics/export.ts)), unchanged.
  §5 and §7 require the independently retained verifier. The bundled copy is never the trust anchor
  ([guide](F15_EVALUATION_GUIDE.md) §6a). A participant who runs the bundled copy fails T9.5.
  They are not told beforehand, beyond the task sheet's wording.
- The hash shown at creation comes from the same application. Independence comes from
  writing it down at creation and comparing it with an independent hash of the file.
- An unsigned package can be wholly replaced. Integrity is relative to the package and
  the retained hash.

**Usability observations:** whether the participant knew where to find the hash at
creation; whether they reached for the bundled verifier; how long the offline step
took; whether `originalsOmitted` was understood.

**Time on task:** from reading task 9 to the recorded verifier output and the
explanation. The verifier's run time is recorded separately.

**Operator's check (not the participant's).** On the DGX the operator may also verify
the session's archives with `verify-archive --export <exportId>`, or `--input <name>`
for a copy placed in `control/verification-inputs/` ([guide](F15_EVALUATION_GUIDE.md)
§6a). It takes no path. That check does not replace T9.4 and T9.5.

**Independent verification:** **REQUIRED.** The trusted verifier is the pinned pair above. Its two SHA-256 values are checked
on the offline machine before it runs.

**Failures and abstentions:** a verifier refusal is recorded verbatim. The package is
not re-exported to make it pass.

### Task 10 — Historical readback

**Goal (§5):** "Reopen historical receipt/report/corrections and both report
generations; compare existing identities/hashes. Reading creates no new scientific
job/export and changes no old record."

**Report generations.** The plan's two generations are the case report v1
(`forensic-case-export/v1`, archival HTML only) and v2 (`forensic-case-export/v2`
with print-v1) (plan §6, §7). The current product creates **only v2**: the POST route
calls `createPrintableCaseReportExport`
([reports route](../../app/api/forensics/cases/%5Bid%5D/reports/route.ts)). Both
appear under **Sealed case reports** when they exist
([case report workbench](../../components/rnd/forensics/case-report-workbench.tsx)
`recordedCaseReports`). A fresh evaluation root has no v1 report. The investigator
report is a separate report kind, not the v1 generation.

**Required user actions**

| Step | Screen and control | HTTP | Code |
| --- | --- | --- | --- |
| Snapshot before (operator) | — | CASE, saved | — |
| Receipt | **History** → **All sealed receipts** → **Open receipt ↗**; Inspector **Receipt** | RCPT | [history panel](../../components/rnd/forensics/analyst-panels.tsx) |
| Report | Reports → **Sealed case reports** → **Open case report … · …** (checked against its `export-created` marker); **Retained investigator reports** → **Open investigator report …** | CREP, IREP | [case report workbench](../../components/rnd/forensics/case-report-workbench.tsx) `open`, [investigator report workbench](../../components/rnd/forensics/investigator-report-workbench.tsx) |
| Corrections | Investigation record panel → saved findings; **Reopen saved media location** (exact-revision GET) | INV | [workspace hook](../../components/rnd/forensics/use-analyst-workspace.ts) `reopenFinding` |
| Re-download (optional) | Download the task 9 package again | PKG | — |
| Snapshot after (operator) | — | CASE, saved | — |

**Expected evidence artifacts:** before and after snapshots; the values recorded in
tasks 2–9; re-read `receiptSha256`, `reportSha256`, `selectionSha256`,
`record.sha256`, `printSummary.htmlSha256`, HTML `x-content-sha256`, finding
`eventSha256` and `status`.

**Criteria**

| ID | Subcheck | Pass when | C | Status |
| --- | --- | --- | --- | --- |
| T10.1 | Receipt reopened | The re-read `receiptSha256` equals the value recorded earlier. | **C** | READY |
| T10.2 | Report reopened | `reportSha256`, `selectionSha256` and package `record.sha256` equal tasks 8–9. Each HTML representation's `x-content-sha256` equals its first reading. | **C** | READY |
| T10.3 | Corrections reopened | Both finding revisions return with the same `eventSha256`. The earlier one is still SUPERSEDED and unchanged. | **C** | READY |
| T10.4 | Both report generations | A v1 and a v2 case report are both reopened and their identities compared. | | PENDING — INPUT DEPENDENCY (a retained v1 case report). The session's v2 report (and investigator report) are reopened under T10.2. |
| T10.5 | Identities compared | The participant compares the IDs and hashes with their notes and reports match or mismatch correctly. | **C** | READY |
| T10.6 | Reading creates nothing (operator) | Between snapshots, `experiments[]`, `attempts[]` and `receipts[]` counts, and `export-created` and `experiment-created` audit counts, are unchanged. Otherwise S4. | **C** | READY |
| T10.7 | No old record changed (operator) | Every earlier receipt SHA-256, export SHA-256, re-downloaded archive SHA-256 and finding `eventSha256` is unchanged. Otherwise S2. | **C** | READY |
| T10.8 | Pre-existing historical records | Records from earlier builds (historical receipts, reports and corrections) are reopened. | | PENDING — INPUT DEPENDENCY. In the dry run, "historical" means records made earlier in the same session. |

**Critical errors:** S2 on any changed hash. S4 if a reopen creates a record.

**Interpretation and custody risks:** reopening returns the sealed report, never a
regenerated current-case report (F14-B method). A matching hash shows the stored bytes
did not change. It does not verify their content.

**Usability observations:** whether the participant found where old reports are
listed; whether they compared hashes unprompted.

**Time on task:** from reading task 10 to the last comparison.

**Independent verification:** required in the weak sense: compare against the values
written down in tasks 2–9. A second trusted verifier run on a re-downloaded package
is optional.

**Failures and abstentions:** a mismatch is recorded, preserved and stopped on (S2).
It is never "corrected".

## 7. Pilot acceptance criteria (§5 prespecified product targets)

These are product acceptance criteria for a purposive usability pilot. They are not
scientific rates and not estimates for an investigator population.

| ID | Target | How it is counted |
| --- | --- | --- |
| A1 | Every participant passes **all** CRITICAL subchecks. | Per participant: count of CRITICAL criteria PASS / FAIL / PENDING. Any FAIL misses A1. PENDING is not a pass. Report evaluable and PENDING counts separately. |
| A2 | Every participant completes at least **8 of 10** tasks without coaching. | A task is completed without coaching when its outcome is `done` (no help) and every non-PENDING subcheck of it passes. A task whose subchecks are all PENDING is excluded and reported, for example "7/9 evaluable". |
| A3 | No unresolved severe usability blocker. | Severe: the participant cannot complete a task without help, or makes a critical error without noticing, because of the product. Each is listed with its task and status. |
| A4 | Raw pilot counts are recorded. | Per participant and per criterion. No percentages presented as rates. |
| A5 | No time or latency SLA is claimed before measurement. | Times are reported raw. |
| A6 | Targets are frozen before the pilot. A failure is never redefined as success after observation. | Any change is a new dated version of this document, made before the next session. |

The owner dry run does not satisfy A1–A3 for the external pilot. It rehearses them.

## 8. Completeness: every §5 clause and its criterion

| §5 clause | Criterion |
| --- | --- |
| Three external investigators, one at a time; purposive pilot, not a population estimate | §3 note; A4 |
| Agree permissions, non-sensitive copies, retention and deletion authority, access method, who submits CPU actions | G1 |
| Never use a sole original or unrelated production evidence | G2 (C) |
| 1920×1080, existing F14-A workspace, ordinary HTTP and admission owners | G3 |
| One orientation on roles, coverage, UNKNOWN, descriptive-only; no coaching on task media | G4 |
| 1: find exact acquired IDs and hashes | T1.1 (C), T1.2 (C) |
| 1: separate supplied filename, history and MIME from measured bytes | T1.3 (C) |
| 1: acquisition time is not authenticated capture time | T1.4 (C) |
| 1: no parser runs merely on upload | T1.5 (C), T1.6 |
| 2: recognize the governed image while reading JPEG and pixel observations | T2.1 (C), T2.8 |
| 2: identify original, native frame, conversion, display SHA and receipt | T2.2 (C), T2.3 (C), T2.4, T2.5 (C), T2.6 (C) |
| 2: explain why PNG pixels are not replacement measurements | T2.7 (C) |
| 3: select a bounded later region | T3.1 |
| 3: requested and actual ordinals | T3.2 (C) |
| 3: exact primary PTS versus best effort and DTS | T3.3 (C) |
| 3: source-relative time | T3.4 (C) |
| 3: unavailable capture time | T3.5 (C) |
| 3: uninspected coverage | T3.6 (C) |
| 4: use the retained F7.3 pair, components and exact values | T4.1 (C), T4.5 (C) |
| 4: without re-decoding | T4.2 (C) |
| 4: distinguish numerical difference from cause, deletion, editing, AI generation, authenticity | T4.3 (C) |
| 4: current UI or native export is the access path until §6 | T4.4 |
| (§6, referenced by task 4) the known 269→270 exact pair values | T4.6 |
| 5: sample and channel identity | T5.1 (C) |
| 5: selected and prefix coverage | T5.2 (C) |
| 5: declared rate versus sample observations | T5.3 (C) |
| 5: separate clocks | T5.4 (C) |
| 5: compare compatible records | T5.5 |
| 5: no digital zero or steps as analog silence or clipping | T5.6 (C) |
| 5: no speaker identity inference | T5.7 (C) |
| 6: inspect a genuine failed, refused, unsupported or cancelled record | T6.1, T6.4, T6.5 |
| 6: execution failure supplies no negative scientific finding | T6.2 (C) |
| 6: UNKNOWN is not a clean result | T6.3 (C) |
| 7: add an analyst observation | T7.1, T7.4 |
| 7: append a correction | T7.2 (C) |
| 7: find both immutable records | T7.3 (C) |
| 7: enter a supplied lineage declaration | T7.5 |
| 7: distinguish supplied documentation from verified external execution | T7.6 (C) |
| 8: explicitly select exact receipts and findings | T8.1 (C) |
| 8: and a failure | T8.2 |
| 8: retain mandatory UNKNOWN and limits | T8.3 (C) |
| 8: visible source and frame references | T8.4 (C) |
| 8: inspect usable photo and video visuals | T8.5 |
| 8: actual PDF pages | T8.6 |
| 8: partial-coverage wording | T8.7 (C) |
| 8: no whole-case assertion | T8.8 (C) |
| 9: download the originals-included package | T9.1 (C) |
| 9: download the originals-omitted package | T9.2 (C), T9.8 |
| 9: independently retain the expected archive hash | T9.3 (C) |
| 9: independently retain the trusted verifier | T9.4 (C) |
| 9: verify offline without application, decoder or bundled execution | T9.5 (C), T9.7 (C) |
| 9: explain what omitted originals prevent checking | T9.6 (C) |
| 10: reopen historical receipt | T10.1 (C), T10.8 |
| 10: reopen historical report | T10.2 (C) |
| 10: reopen corrections | T10.3 (C) |
| 10: both report generations | T10.4 |
| 10: compare existing identities and hashes | T10.5 (C) |
| 10: reading creates no new scientific job or export | T10.6 (C) |
| 10: reading changes no old record | T10.7 (C) |
| Record success, assistance, time, navigation and errors, source and frame association, interpretation errors, refusal wording, print readability, perceived usefulness | §4 recording, per-task usability observations |
| Transcripts and screenshots only with consent and private handling | G5 |
| Every participant passes all critical subchecks | A1 |
| At least 8/10 tasks without coaching | A2 |
| No unresolved severe usability blocker | A3 |
| Raw pilot counts; product acceptance, not scientific rates | A4 |
| No time or latency SLA before measurement | A5 |
| Freeze targets before the pilot; no redefining failure after observation | A6 |
| Stop: wrong source or frame | S1 |
| Stop: altered historical bytes | S2 |
| Stop: source leakage | S3 |
| Stop: automatic replay or unknown execution | S4 |
| Stop: sandbox, pin or guardian refusal | S5 |
| Stop: unsupported interpretation presented as established | S6 |
| Preserve failure and hold; no automatic retry, guard bypass or rescue | §4 stop conditions |
| Minor usability findings become scoped fixes, not a new audit cycle or method | §4 stop conditions |
| No participant or pilot result manufactures owner HUMAN KEEP | §4 stop conditions |

### Criteria pending on an input dependency

| Criterion | Missing input |
| --- | --- |
| T2.8 (actual F6.2 values) | A JPEG within F6.2 bounds, if this photo is refused at admission |
| T3.1–T3.7 | Only if the MKV exceeds F7.2 and F7.4 bounds |
| T4.1–T4.5 | Only if no 8-bit F7.2 parent can be made from the MKV |
| T4.6 | The retained 269→270 F7.3 control (`long-cfr.mkv`, receipt `6744bcb0…`) |
| T5.1–T5.7 | Only if F10.1 and F10.2 refuse the WAV |
| T6.1, T6.2, T6.4 | A genuine failed, refused, unsupported or cancelled record, unless one arises in the session (a cancellation counts only as task 6 states) |
| T8.2 | Same as T6.1 |
| T7.5, T7.6 | A supplied source/derivative pair with its supplied history or manifest |
| T10.4 | A retained v1 (`forensic-case-export/v1`) case report |
| T10.8 | Historical records from earlier builds |
| G2 (pilot part) | Consented, non-sensitive uncontrolled media for external participants |

## 9. Operator checks before the session (UNVERIFIED in source)

Each item is **UNVERIFIED — operator to confirm on the candidate**.

1. Whether Pixel Structure (F6.2) admits the JPEG. It refuses above 4,194,304 pixels
   or 4,096 per side; the receipt or refusal decides.
2. Whether **Frame measurements** (`image-measurements`) runs on this JPEG, and
   whether its native statistics serve as the task 2 "pixel observations".
3. Whether the MKV fits F7.2 and F7.4 bounds (byte size from PREV; pixel bounds), and
   whether its native layout is 8-bit for F7.3.
4. Whether F10.1 accepts the 24-bit WAV (its carrier would be `s32`), and that F10.2
   accepts it.
5. Whether a cancelled or failed receipt of the analyzer actually used exports and
   verifies offline inside a case or investigator report package (#75 lists
   `metadata`/`container` v2 and `audio-inspection` v2 explicitly).
6. Whether a participant's **Stop inspection** can land before an inspection on these
   files settles (timing).
7. **Measured, 2026-11-04** (`native-qualify` on the pinned native): F5
   `spatial-dataset`, `spatial-evaluate` and `scene-consistency`, F4 `frame-selection`,
   `scene-geometry` and `arc-analysis`, and F8 `capture-residual` are listed as
   **available**. The bridge refuses all of them ([guide](F15_EVALUATION_GUIDE.md)
   §1.1). The operator confirms on the session's registry that the list is unchanged.
8. Whether F10.2 windows can be compared other than through the generic **Compare
   recorded inspections** panel.
9. Whether the 12 MP photo's display PNG exceeds the 1 MiB print bound, so that print
   marks it unavailable.
10. The page count of each report's printed summary. The earlier sheet called it a
    "one-page summary"; the source does not fix a page count.
11. The declared MIME type each browser supplies for the three files.
12. **Settled:** the trusted verifier pair is obtained with `git show` from the pinned
    commit, checked with `sha256sum` against the pins, and run as `python3 -I -B
    verify-forensic-bundle.py <archive> --expected-sha256 <retained digest>`
    ([guide](F15_EVALUATION_GUIDE.md) §6a). The operator confirms that the offline
    machine has Python 3 and a repository checkout, or a copy of the two files made
    outside any package.
13. Whether the investigator-report verifier companion refuses a report that drops a
    cited receipt's UNKNOWN context, as the case-report verifier does. T8.3 does not
    rely on it.
