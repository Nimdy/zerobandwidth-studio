# F10.1 engineering delivery

Implementation PR #28,
engineering issue #27,
roadmap #17.
The controlled activation, canonical HTTP demonstration, read-only canonical
browser walkthrough and final preservation verification passed on 2026-10-27.
Normally merged as `7deda999082488cc02b69b1019519bafeafd9286`, with exact parents
accepted main `9d580534d438d6490799af152b4c15da61af1baf` and final head
`f50e8f570961ae925c53fae6ecffaaaf7e09be6d`; merge tree
`7d3def512887a84761051c715f9bdbc84b3e106b` equals that head tree.
The final head adds documentation only to the deployed source below.
No redeployment accompanied the Git merge. No HUMAN KEEP or scientific qualification.

Scientific status: **DESCRIPTIVE_ONLY — NOT AN EDITING OR AUTHENTICITY VERDICT**.
See the [frozen native measurement method](F10_1_AUDIO_INSPECTION_METHOD.md) and
[closed report schema](F10_1_AUDIO_INSPECTION_SCHEMA.json).

## Exact deployed identities

- Implementation/deployed source: `94b3c70e0a97be6e89281ca9ed60ca2ad8cbc9eb`.
- Git tree: `c24992955172a8db3eebff70fe70fecf71a4879d`.
- Build: `xBewaBlztTd4O4zH4HMyy`, slot B.
- Composite native implementation: `8ecfd65e86b06f770d6feba3fd0a1e105a1963148ab07c4f103330ee366361cf`.
- Owned audio method SHA-256: `4c83d2f64538d121fa82d862434d61a15bfb1800b3cd30aa366543ab5825ec56`.
- Existing CPU environment: `47b11e0d7b417fccdc79fb65c811f61a10bde2626be7481889dd60d814728e37`.
- Activation transaction SHA-256: `de01ccd68a874570a0f8c6d2f3c1585944694c7325f563cb78e4eef22d1092c4`.

The complete proposed deployment closure compiled natively on DGX into 2,158
retained compiled files with zero unresolved import/export diagnostics. Native
Next 16.2.9 and source Next 16.4.3 remain under the existing documented dependency
exception. No installation or package/version change occurred. Compiled artifact
SHA-256: `0b99b502511855a8f01b0d0a6411648a9ce18ac7970d1692e6413cd2a51459fb`.
Documentation/Git identities do not advance the deployed source/build or require
another deployment.

## Existing investigator review case

Open `http://127.0.0.1:3001/rnd/forensics` through the existing local DGX forward
(DGX port 3000). Select case
`72f150c8-bbe4-485b-aea2-669228436e66`, **INVESTIGATOR PRODUCT REVIEW — controlled
media · 2026-10-27**. These records already exist; inspection needs no new Run.

1. Select `controlled-s16-stereo.wav`, then Analyze → Audio inspection.
2. Select recorded inspection `41af3c16-7259-48eb-9c86-9b8d9740306b`.
3. Inspect coverage `[4093, 12285)`, both native channels, exact integer totals,
   zero runs and maximum adjacent steps. The selected 8,192 sample frames/channel
   occupy exactly `128/125` seconds (1.024 s) at observed 8,000 Hz.
4. Open Timing / packet observations and Native frames / clocks. Probe PTS,
   best effort, DTS, source-filter PTS and packed-filter PTS retain separate
   meanings. Physical capture time remains UNKNOWN.
5. Inspect/play the separately identified governed WAV. Its bytes wrap the
   selected native PCM unchanged; display playback does not fill timestamp gaps
   or establish an audible/physical synchronization measurement.
6. In Compare, select `276cd832-9e8e-416c-bb2a-e74844f1cd85`, the existing
   same-source `[3, 4099)` window. This compares recorded fields in compatible
   native domains; it neither aligns nor subtracts the separate windows.
7. Open audio receipt / export for the primary receipt. The existing
   source-inclusive export is `2d96987c-effe-4e60-9e87-af71648a9231`.
8. Select `controlled-malformed.bin` and recorded failed inspection
   `99e69f15-81ab-475b-b769-fab3caf3fcef` to inspect its preserved refusal.
   It has a failed receipt and retained diagnostics, with no invented applicable
   measurements or WAV.

The two acquisitions are owned constructed engineering controls, not independent
physical recordings. The valid S16 source has 16,384 constructed sample frames,
two native-order channels and 65,580 encoded bytes; evidence ID
`71943a03-6bc0-4bc1-9653-5cc9c6351832`, original SHA-256
`495cca0a02b7ca59de31130ca0553ebf6beb1218470c21608888f1ff625a3fe6`.
The malformed control is 24 bytes, evidence ID
`47b34684-bb8c-4329-9996-3da2adb3c0f1`, original SHA-256
`aaaa97e2b461a26cd0ea233a140940ae138d5b939317ebfff211082e68d0ca70`.
Its failed receipt seal is
`74642414190997881a3ce82953eb2ca349202cdbd4766c0facf4b8952691f8ac`.

The primary report retains a complete 12-AVFrame prefix `[0, 12288)` for sample
identity/timing and measures only `[4093, 12285)`. Outside the selection remains
uninspected; whole-source end-of-stream is UNKNOWN. Its source-relative probe
and source-filter start are each exactly `4093/8000` s, and end-exclusive is
`2457/1600` s. This observed agreement is not an independently verified capture
clock. Native channel labels/layout are UNKNOWN; channel indices are retained.

| Primary observation | Native channel 0 | Native channel 1 |
| --- | --- | --- |
| Selected sample frames N | 8192 | 8192 |
| Minimum / maximum native q | -32768 / 32767 | -32768 / 32767 |
| Exact sum(q) | 16776192 | 8388096 |
| Exact sum(q²) | 2473834056704 | 1236917028352 |
| Exact zero count / fraction | 3072 / 3/8 | 5632 / 11/16 |
| Exact peak | 1/1 | 1/1 |
| Exact mean | 16383/262144 | 16383/524288 |
| Exact mean square | 2415853571/8589934592 | 2415853571/17179869184 |
| Approximate RMS | 0.5303228931082598 | 0.3749949139353191 |
| Zero runs / longest run | 64 / 64 samples | 65 / 1056 samples |
| Maximum adjacent step / occurrences | 32769/32768 / 32 | 32769/32768 / 32 |
| Native minimum / maximum code counts | 1024 / 1024 | 512 / 512 |

S16 q uses scale denominator 32768. Run locations are bounded to the first 32;
truncation is explicit. Digital zero/code endpoints and step observations do
not establish acoustic silence, physical clipping, editing or their causes.

Primary receipt seal:
`09173a6b20ebc7bd4aaa11327450eb2c17bff73d447913b0be44a6a8cc720332`.
Report SHA-256:
`4170a52106b96ae66d7a09cfa30766fdfa26a8259f82375efae5b82d204080a9`.
Selected native PCM is 32,768 bytes, artifact
`11f9d91d-35cc-4780-a26b-d25ff16545e7`, SHA-256
`4dc44f4753e958d7d45dc83c3623e696a18407abbfb523c21f2ed6a111dc48bc`.
Its governed WAV is 32,848 bytes, artifact
`be52daf3-1a69-4402-a336-d4cd3372b5e5`, SHA-256
`330410da2e681452c2d5c13e4d5924154d4e63d43f81c1334ced40bf1cd37d38`.
The canonical source-inclusive export is 428,032 bytes, SHA-256
`fcb3edc77b6e3af22fc587784b206cd6393fca6b9bdc446c23e066cb13c74e38`.
The trusted standalone verifier passed **19 files, no originals omitted**.
That verifies package integrity, not acquisition authenticity, trusted time or
legal chain of custody.

## Completed focused engineering evidence

Evidence remains under
`<private development evidence>`.

- 33 Python and 49 Node focused controls passed, with no failures/skips in the
  resolved outcomes. Their original source-bound execution proofs were retained
  through the explicitly checked type-erasure and native-harness-only changes;
  these counts do not describe a fresh rerun at every later source identity.
  Bare TypeScript, all five scanners and workflow hashes passed. No full suite
  or GitHub-hosted CI campaign ran.
- Four native decoder-format preflight controls passed for S16, S32, finite
  float and AAC planar packing. These are decoder/packing diagnostics, not
  ordinary case/job evidence.
- Thirteen private native jobs occurred in total: one successful native job
  preceded an archived harness assertion failure, then the fresh bounded
  12-job gate completed with five successful inspections, six expected failures
  and one cancellation. Controls cover native integer/float arithmetic,
  nonzero selection, planar packing, generated A/V timing gaps, unsupported or
  malformed input, and coherent source/window/WAV substitution refusal.
- Cancellation reached the first persisted ffprobe child through ordinary stop
  handling. Cancellation inside the arithmetic loop was not tested. The kernel
  CPU/device/filesystem/network/resource checks passed. Native preservation
  checked its control originals/completed artifacts; its fresh database had
  zero old rows. Historical production preservation comes from the independent
  compatibility/custody controls below.
- Compatibility read all 640 historical receipts and 454 terminal journals
  using the proposed readers, without replay or production database writes.
- The isolated 1920×1080 browser walkthrough passed after three retained
  wrapper-only failures. It used the real compiled Forensics page, exact
  readmodels, native measurements, independent clocks, receipt handoff, WAV and
  existing export. No additional native jobs resulted from those browser
  attempts. Browser errors and request failures were empty on the passing gate.
- The private browser loaded exact WAV bytes and Range responses; a completed
  WebDriver native-control pointer action reached `playing` and `ended` for the
  1.024 s muted derivative. Firefox did not bubble pointerdown to the host audio
  element. Physical audio output and human listening were not assessed. Root
  opened the actual measurement and playback screenshots. No HTML or Forensics
  readmodel substitution occurred; unrelated Studio shell endpoints were
  explicit browser-only stubs.
- One controlled activation passed, preserving prior analyzer availability and
  existing application data. Three separate canonical CPU jobs then produced
  two successful recorded windows and the expected malformed-input refusal;
  all three are terminal. One case, two acquisitions and one export were added
  through ordinary application HTTP routes.

Canonical HTTP proof SHA-256:
`5980f309ef3ae770e4519c8fb9c62493634fb4bdf74f47de6f33e22ab1269343`.
Isolated browser proof SHA-256:
`cf3051f686c83f92ad36e00662e2d2e9be5d0bc6a5a8b779cf3d6c0630aeea4d`.
Historical compatibility proof SHA-256:
`3fa4ae777e75774a22df2182231bdf4642ff3436d8c278f9312cd43278126a3b`.
Prospective runtime proof SHA-256:
`d1daa71cc870a82440dd301d1659660925ab8af670bb37e0e260a0b59b21ae2f`.

## Preserved runtime and completed engineering closeout

Accepted F8.1 slot A build `ERNhRKF8tXiawr2wKnD-F` remains intact. The previous
F7.3 slot B build `cG6a4UKkwymopbHFLMrX9` was archived in
`Q10/controlled-deployment/rollback/old-slot-b`; the F7.2 build remains in
`Q81/controlled-deployment/rollback/old-slot-a`. Here Q10/Q81 denote the retained
F10.1/F8.1 qualification roots. After the new canonical records, rollback to an
older incompatible reader is forbidden; records must never be erased to permit
rollback.

The CPU47 capsule/environment is unchanged. The existing owned Python recipe
binds the new audio script without new dependency or directory grants. The LEGO
descriptor's protocol-source pin alone changed through its existing strict
preparation mechanism, followed by one preservation-only source admission.
The new descriptor SHA-256 is
`2c41f3dbda89a2bc49bce6c446f85e8e85f507626a8c91cbda7fca5bf69fee5f`.
Prior capsules, admissions and F5 evidence remain retained. No GPU job, ComfyUI
`/free`, model/dependency installation, 5090 operation or F5 experiment occurred;
ComfyUI PID 2108635 was unchanged through activation and the HTTP demonstration.

The canonical 1920×1080 browser walkthrough passed against the existing review
case. Native Run was available and was not clicked; the walkthrough submitted
zero new jobs. It inspected the primary channel measurements, distinct clocks,
existing compatible B-window comparison rows and the malformed-input failure
with no applicable measurements/playback. The primary governed WAV reached
`playing` and `ended` while muted. Own-receipt handoff and the existing export
download passed; the trusted verifier again checked 19 files with no originals
omitted. Browser errors and request failures were empty. Physical audio output
and human listening were not assessed. Root opened the actual canonical channel
measurement and comparison-selection screenshots; the comparison table was
below the fold in the selection screenshot, while its rows were inspected by
the automated walkthrough. This is not owner HUMAN KEEP.

Canonical browser proof SHA-256:
`0d1e8f46419af3e5563fbab8d5568b5cdc84922be885aef57f09ee2fd4746da0`.

Final preservation passed. It reconstructed all 16 original forensic table
digests against the baseline, retained all 3,412 original job-row hashes,
640 historical receipts, 69 existing cases and 454 original journals, and
compared all 12,836 preexisting forensic file identities at their recorded
hash/metadata granularity. A historical complete byte-hash baseline for every
old media/scratch file was not available and is not claimed. Deployed source,
runtime, build and service identities matched the controlled activation;
accepted prior builds and scientific/historical outcomes remained preserved.
Queues and reservations were idle. ComfyUI PID
2108635 was unchanged, with zero GPU jobs or ComfyUI `/free` calls.

The authorized additions were one case, two evidence/acquisitions, three CPU
jobs/experiments/receipts, 32 derivations, one export and 54 audit records,
together with the explicitly controlled source-admission transition. Final
totals were 3,415 jobs, 643 receipts, 457 journals and 70 cases. The expected
failed canonical receipt remained failed; none of the old outcomes was rewritten.

Final preservation proof SHA-256:
`aa9bc94e773444ecf705dc59f9dec44d5a3a8ebc3ff47f85d0a85684f8c5b171`.

No manipulation detection, speaker identity, voice cloning, authenticity,
physical clipping, capture time or physical A/V synchronization verdict follows
from F10.1. Coverage remains bounded; capture causes and outside-window media
remain UNKNOWN/uninspected. F8.1 still lacks its physical reference cohort;
F5 remains EXPERIMENTAL / UNQUALIFIED and issue #18 remains DEFERRED.
