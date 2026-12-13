# Forensics reference-media corpus

A permanent set of independently sourced public media, plus documented controls derived from them, for
exercising ZeroBandwidth Forensics. It holds 24 originals and 14 derived controls, 38 files and 113 MiB in all.

The corpus describes **admission and instrument behaviour only**. No file carries an authenticity,
manipulation or synthesis label. Nothing here qualifies a detector, and C2PA validation codes are
recorded as the source published them.

| File | Owner | What it holds |
| --- | --- | --- |
| [`sources.json`](sources.json) | hand-written | Sources with licence, attribution and pinned revision; rejected sources and why; each original's URL, purpose and expected admission. |
| [`derived.json`](derived.json) | hand-written | Each control's parent, exact recipe and arguments, construction facts and expected admission. |
| [`manifest.json`](manifest.json) | generated | The machine-readable record: every file's SHA-256, byte length, ffprobe facts, ISO brand, documented C2PA codes and resolved expectations. Derived entries also carry the exact command and tool versions. |
| [`instrument-plan.json`](instrument-plan.json) | hand-written | 59 runs over a representative subset, each with the question it answers. Parameters are Cockpit's own defaults unless a run names its window. |
| [`instrument-results.json`](instrument-results.json) | generated | Bounded excerpts of what the native analyzers recorded, the Cockpit adoption counts and the lifecycle checks. Full records stay on the DGX. |
| [`../../../scripts/forensics-corpus/corpus.py`](../../../scripts/forensics-corpus/corpus.py) | tool | `acquire`, `derive`, `manifest`, `verify`, `exercise` and `lifecycle` (Python standard library, ffmpeg/ffprobe, Perl for ExifTool). |
| [`instrument_run.py`](../../../scripts/forensics-corpus/instrument_run.py), [`replay-lifecycle.mjs`](../../../scripts/forensics-corpus/replay-lifecycle.mjs) | tools | The native service's own execution of an attempt, without its socket; and Cockpit-side admission and adoption of those results in disposable state. |

The media are not in Git. They live on the DGX Spark at
`<private development evidence>`.
`originals/` is mode 0400 and holds bytes exactly as downloaded. `manifest.json` is the identity they are checked against.
[`tests/forensics-reference-corpus.test.mjs`](../../../tests/forensics-reference-corpus.test.mjs) keeps the record consistent. It checks
identities, licences, parentage and the absence of verdict vocabulary. It also re-resolves the Pixel Structure and C2PA expectations
against `PIXEL_DOMAIN_LIMITS` and `c2paReaderOpens` themselves, so a changed admission rule fails the test, not the corpus.

## Sources and licences

| Source | Licence | Pinned at | Files |
| --- | --- | --- | --- |
| [C2PA public test files](https://github.com/c2pa-org/public-testfiles) | CC-BY-SA-4.0 | commit `22beccc0` | 11, each with the published C2PA Tool `detailed.json` where one exists |
| [ExifTool 13.60 distribution](https://github.com/exiftool/exiftool) `t/images` | Artistic-1.0-Perl OR GPL-1.0-or-later | commit `98040931` | 9 |
| Blender: Sintel trailer, Big Buck Bunny trailer | CC-BY-3.0 | download.blender.org, size equals Content-Length | 2 |
| Xiph.Org Test Media: Sintel frame / Elephants Dream soundtrack | CC-BY-3.0 / CC-BY-2.5 | media.xiph.org, size equals Content-Length | 2 |

The 20 GitHub files were also checked by Git blob SHA-1 against their pinned commit trees: 20 matched, 0 differed.

Each licence document is downloaded beside the media. Several sources were rejected or deferred, with the reasons in `sources.json`:

- FFmpeg FATE samples: no redistribution licence stated.
- ExifTool's third-party sample-image page: no licence stated.
- NIST CFReDS: gigabyte disk images, so deferred; this is not a licence decision.
- Xiph derf y4m sequences: gigabyte scale and mixed provenance.

## Expectations

Each entry's `expect` lists, per instrument, one of three outcomes:

- `eligible`: admission passes. A native service then runs the instrument.
- `eligible-not-applicable`: admission passes, but the instrument is not meant for this format. JPEG Structure on a non-JPEG under its
  32 MiB bound is one case; the instrument itself then reports on the file.
- `refused:<code>`: the application refuses before any analysis starts. The codes are `pixel-limit`, `pixel-minimum`,
  `source-not-jpeg`, `c2pa-format-unsupported` and `byte-bound`.

Two expectations are resolved from facts rather than typed:

- `by-dimensions`: from the probed stored raster against 4,194,304 pixels, 4,096 per side and a 16-pixel minimum.
- `by-mp4-brand`: from the ISO `ftyp` major brand against the brands the installed C2PA reader opens.

Instruments not listed are expected to be eligible.

## Originals

| Id | Kind | Size | Streams | Licence | Purpose | Expected refusals |
| --- | --- | --- | --- | --- | --- | --- |
| `c2pa-adobe-A` | image/jpeg | 60 KiB | 1024×683 | CC-BY-SA-4.0 | JPEG without Content Credentials | none |
| `c2pa-adobe-C` | image/jpeg | 137 KiB | 2048×1365 | CC-BY-SA-4.0 | One claim, signed with the C2PA Tool test certificate (not on a trust list) | none |
| `c2pa-adobe-CA` | image/jpeg | 175 KiB | 1024×683 | CC-BY-SA-4.0 | Claim with a parent ingredient | none |
| `c2pa-adobe-E-dat-CA` | image/jpeg | 175 KiB | 1024×683 | CC-BY-SA-4.0 | Negative C2PA case: hard-binding hash mismatch | none |
| `c2pa-adobe-E-sig-CA` | image/jpeg | 175 KiB | 1024×683 | CC-BY-SA-4.0 | Negative C2PA case: invalid signature | none |
| `c2pa-adobe-E-uri-CA` | image/jpeg | 175 KiB | 1024×683 | CC-BY-SA-4.0 | Negative C2PA case: assertion URI hash mismatch | none |
| `c2pa-adobe-XCA` | image/jpeg | 149 KiB | 1024×683 | CC-BY-SA-4.0 | Negative C2PA case: off-golden-path hash mismatch | none |
| `c2pa-nikon-building` | image/jpeg | 1.5 MiB | 4128×2752 | CC-BY-SA-4.0 | Camera-produced JPEG with C2PA; claim signature mismatch per source | pixel-limit |
| `c2pa-truepic-landscape` | image/jpeg | 3.8 MiB | 4032×3024 | CC-BY-SA-4.0 | Camera capture with EXIF and C2PA | pixel-limit |
| `c2pa-truepic-zoetrope` | video/mp4 | 14.7 MiB | 1920×1080 H.264, AAC | CC-BY-SA-4.0 | MP4 video with C2PA | none |
| `c2pa-adobe-pdf` | application/pdf | 612 KiB | — | CC-BY-SA-4.0 | PDF with C2PA: a format the installed reader does not open | c2pa-format-unsupported |
| `exiftool-Canon` | image/jpeg | 3 KiB | 8×8 | Perl | Canon MakerNotes metadata in a minimal JPEG | pixel-minimum |
| `exiftool-GPS` | image/jpeg | 2 KiB | 120×80 | Perl | GPS metadata in a minimal JPEG | none |
| `exiftool-XMP` | image/jpeg | 10 KiB | 8×8 | Perl | Extensive XMP metadata in a JPEG | pixel-minimum |
| `exiftool-TIFF` | image/tiff | 5 KiB | 160×120 | Perl | TIFF with metadata | c2pa-format-unsupported |
| `exiftool-PNG` | image/png | 572 B | 16×16 | Perl | PNG with textual metadata, at the 16-pixel minimum | none |
| `exiftool-QuickTime` | video/quicktime | 4 KiB | 320×240 MJPEG, PCM | Perl | Classic QuickTime with no `ftyp` box | c2pa-format-unsupported |
| `exiftool-RIFF-WAV` | audio/wav | 224 B | PCM u8 | Perl | Minimal WAV with RIFF INFO metadata | c2pa-format-unsupported |
| `exiftool-CanonRaw` | image/x-canon-cr2 | 9 KiB | TIFF-structured | Perl | Camera raw | c2pa-format-unsupported |
| `exiftool-JXL` | image/jxl | 22 B | — | Perl | 22-byte JPEG XL stub | c2pa-format-unsupported |
| `blender-sintel-trailer-mp4` | video/mp4 | 4.2 MiB | 854×480 H.264, AAC | CC-BY-3.0 | Open-movie trailer | none |
| `blender-bbb-trailer-ogg` | video/ogg | 4.2 MiB | 720×400 Theora, Vorbis | CC-BY-3.0 | Open-movie trailer in Ogg | c2pa-format-unsupported |
| `xiph-sintel-frame-png` | image/png | 624 KiB | 1920×818 | CC-BY-3.0 | Lossless rendered frame | none |
| `xiph-elephants-dream-flac` | audio/flac | 56.4 MiB | FLAC 48 kHz | CC-BY-2.5 | Open-movie soundtrack, larger than 32 MiB | c2pa-format-unsupported, source-not-jpeg |

"Perl" in the Licence column is short for Artistic-1.0-Perl OR GPL-1.0-or-later.

## Derived controls

Every control is one recorded transformation of a pinned original, made with ffmpeg 6.1.1, ExifTool 13.60 (from the pinned
archive) or a byte operation in `corpus.py`. It inherits its parent's licence.

| Id | Parent | Transformation | Expected refusals |
| --- | --- | --- | --- |
| `d-truepic-landscape-reencode` | `c2pa-truepic-landscape` | MJPEG re-encode at `-q:v 10`, stored orientation kept, metadata and C2PA not carried | pixel-limit |
| `d-truepic-landscape-half` | `c2pa-truepic-landscape` | Bicubic half-size, re-encoded | none |
| `d-sintel-frame-half` | `xiph-sintel-frame-png` | Bicubic half-size PNG | none |
| `d-sintel-frame-2048x2048` | `xiph-sintel-frame-png` | Resampled to exactly 4,194,304 pixels | none |
| `d-sintel-frame-2049x2048` | `xiph-sintel-frame-png` | One column over the pixel limit | pixel-limit |
| `d-sintel-trailer-vp9` | `blender-sintel-trailer-mp4` | Transcoded to VP9/Opus WebM | c2pa-format-unsupported |
| `d-sintel-trailer-frame-dup` | `blender-sintel-trailer-mp4` | 24 → 48 fps, each frame presented twice | none |
| `d-sintel-trailer-creation-time` | `blender-sintel-trailer-mp4` | Streams copied; container `creation_time` set to 2001-01-01 | none |
| `d-exiftool-canon-date-shift` | `exiftool-Canon` | ExifTool `-AllDates+=0:0:1 0:0:0` | pixel-minimum |
| `d-ed-segment-wav16` | `xiph-elephants-dream-flac` | 30 s from 120 s, 16-bit PCM WAV at 44.1 kHz | c2pa-format-unsupported |
| `d-ed-segment-opus` | `xiph-elephants-dream-flac` | 30 s from 120 s, Opus 64 kb/s | c2pa-format-unsupported |
| `d-c2pa-C-truncated` | `c2pa-adobe-C` | First 60% of the bytes, no EOI | none |
| `d-c2pa-C-scan-byte` | `c2pa-adobe-C` | One entropy-coded byte XOR 0x01; markers and C2PA manifest untouched | none |
| `d-sintel-trailer-corrupt` | `blender-sintel-trailer-mp4` | 4096 bytes XOR 0xFF at the midpoint | none |

## Running it (DGX Spark only)

```sh
C=<private development evidence>
python3 -I -B scripts/forensics-corpus/corpus.py acquire  --root "$C"   # idempotent; refuses a changed original
python3 -I -B scripts/forensics-corpus/corpus.py derive   --root "$C"
python3 -I -B scripts/forensics-corpus/corpus.py manifest --root "$C"   # rewrites docs/forensics/reference-corpus/manifest.json
python3 -I -B scripts/forensics-corpus/corpus.py verify   --root "$C"   # every file against the manifest
python3 -B scripts/forensics-corpus/corpus.py exercise --root "$C" --base http://127.0.0.1:37192 --out result.json --mode private
```

`exercise` drives only the application's HTTP routes, never its data directory. In one new case it:

- acquires every file;
- reads every identity back from the case;
- requests each applicable instrument and compares the outcome with `expect`;
- declares each derived control as a documented known transformation of its parent, with a supplied
  `forensic-known-transformation-manifest/v1`;
- reads each declaration back by id;
- checks that a manifest binding the wrong target is refused.

`--mode private` is for an instance with no native service. There an eligible request answers 503 after passing every
admission check, so 503 counts as eligible. Point it only at disposable isolated state, never at production.

## Results, 2026-11-01

A private instance of the deployed build `EKe2lPo5Glv-aCptiyIdk` ran in the reviewed CPU fence with disposable state.
No native service, production data or production socket was reachable.

- 38 of 38 files acquired, and 38 of 38 identities read back with matching SHA-256.
- 209 instrument requests, 0 mismatches against `expect`:
  - 190 eligible;
  - 11 refused `c2pa-format-unsupported`, each naming the file's actual format;
  - 4 refused `pixel-limit`, including 2049×2048, while 2048×2048 was eligible;
  - 3 refused `pixel-minimum`, all 8×8 images, while the 16×16 PNG was eligible;
  - 1 refused `source-not-jpeg`, the 56 MiB FLAC.
- 14 of 14 known transformations recorded as `DOCUMENTED_DECLARATION` with every inference `UNKNOWN`, and 14 of 14 read back
  `CURRENT` and re-verified. The mismatched manifest was refused with 409 "Manifest does not bind the exact ordered endpoints and
  operation."
- No application defect was found. During construction, ffmpeg applied EXIF orientation to the Truepic controls. That was a
  defect in the corpus tooling: the recipes now pass `-noautorotate`, so a control keeps its parent's stored raster.

## Native instrument results, 2026-11-01

`instrument_run.py` ran the plan through the real registered analyzers and their sandbox. It used the scope that
`forensics-server.sh qualify` uses: a systemd user scope with `TasksMax=32`, `MemoryMax=2GiB` and no swap, and the pinned
runtime's own Python. The Inventory's isolation proof passed. The implementation was `d22518f8…` and the environment `47b11e0d…`.
There was no service, socket or evidence store, and production native, ComfyUI and the GPU were untouched.

Of 59 runs, 54 completed. Five were refused, each with a stated reason: one by parameter validation before decoding, and
four by the analyzer itself.

**C2PA keeps binding, signature and trust apart.**

| Source | Manifest | Asset binding | Signature | Signer trust | Against the published report |
| --- | --- | --- | --- | --- | --- |
| adobe-A, ffmpeg re-encode, Sintel PNG | absent | unknown | unknown | unknown | absence reported as absence, not as a failure |
| adobe-C, adobe-CA | present | valid | valid | unknown | all published codes reproduced; the reader also reports `signingCredential.untrusted` (no trust anchors offline) |
| adobe-E-dat-CA, adobe-XCA | present | **invalid** (`dataHash.mismatch`) | valid | unknown | reproduced |
| adobe-E-sig-CA | present | valid | **invalid** (`claimSignature.mismatch`, `timeStamp.mismatch`) | unknown | reproduced |
| adobe-E-uri-CA | present | valid | valid | unknown | reproduced; `assertion.hashedURI.mismatch` fits none of the projected categories (see below) |
| nikon-building | present | valid | valid | unknown | **differs**: published `claimSignature.mismatch`; this reader validates the signature and reports `signingCredential.expired` |
| truepic-landscape | present | **invalid** | valid | unknown | **differs**: published `dataHash.match`; this reader reports "data hash exclusion does not match" |
| truepic-zoetrope (MP4) | present | valid | valid | unknown | the hard binding is `bmffHash.match`, where the published report names `dataHash.match` |
| control: one entropy byte changed | present | **invalid** | valid | unknown | as constructed: the content changed and the signature over the claim did not |
| control: truncated | present | **invalid** | valid | unknown | as constructed |

The two differences come from a different reader version: this capsule's reference is c2pa 0.91.1, and the published
reports came from an older C2PA Tool. They are recorded here, not adjudicated.

**Video: an index is not a measurement, and an instrument's reach is limited.**

- **Sintel trailer.** Navigation indexed 1,253 frames and records `nativeMeasurements: NONE`. Video timing measured
  16 frames: 15 intervals, all exactly 1/24 s. Ordinals 0–12 are byte-identical, which is the black opening.
- **The 48 fps duplication control.** Navigation indexed 2,506 frames. The default window again found only the black
  opening identical. Ordinals 224–255 gave 31 intervals of 1/48 s and **no byte-identical frames**. After a lossy
  re-encode the repeated frames are not exact copies, so neither exact equality nor timing establishes duplication here.
- **Reach.** Measured coverage of that stream is 48 of 2,506 frames (1.9%). Video timing reaches decoded ordinals 0–255
  only (start ≤ 254, at most 32 frames). A window at ordinal 1200 is refused before decoding, by the native policy and
  by Cockpit admission alike.
- **The mid-file corruption control.** It measured clean in its first 16 frames. The corruption lies beyond every
  reachable window, so a clean window says nothing about the rest of a stream.
- **Formats.** VP9/WebM, Theora/Ogg and 1080p H.264 were all measured.

**Audio.**

- **The 30 s 16-bit WAV.** Navigation decoded all 1,323,000 sample frames and retained 64,000 for listening. Audio
  inspection measured 262,144 (19.8%).
- **Opus in Ogg.** Inspection decoded and measured it.
- **Navigation formats.** Navigation accepts native PCM WAVE only, so the FLAC was refused with "Only native PCM
  RIFF/WAVE sources are supported". The 8-bit unsigned WAV was refused by inspection with "Native audio scalar format is
  unsupported".

**Images and containers.**

- **JPEG structure on the one-byte control.** It is structurally identical to its parent: 14 segments and 1 scan. A
  structure inventory cannot see an entropy-coded byte; the C2PA hard binding did.
- **JPEG structure on the truncated control.** The parser refused with "jpeg-malformed: Scan entropy ends without a
  following marker" in its retained stderr. The instrument reports a PNG as `NOT_APPLICABLE`.
- **Metadata.** The ExifTool date-shift control differs from its parent in exactly DateTimeOriginal, CreateDate and
  ModifyDate, each by +1 day.
- **Container.** The `creation_time` change (1970 → 2001) is visible. The corrupted MP4's first 256 packets are
  unaffected.
- **The 4 KiB classic QuickTime stub.** ffprobe reported "missing mandatory atoms, broken header", and Cockpit's
  validator refused to seal a successful result. That is correct, but the receipt keeps only a generic reason (an issue
  is recorded).
- **Pixel structure.** It accepted and measured the 2048×2048 frame, exactly at the limit. It refused the 1-bit PNG
  with "No byte-preserving implementation for native pixel format monob".

## Lifecycle in disposable Cockpit state, 2026-11-01

`replay-lifecycle.mjs admit` acquired 32 corpus files into a new case and admitted every plan run through Cockpit's own
admission. The native registry recorded above supplied the pins. Cockpit refused one run: the ordinal-1200 window, with
400. `instrument_run.py --requests` then ran exactly those wire requests through the analyzers. `replay-lifecycle.mjs
adopt` ran Cockpit's own worker: adoption, the per-analyzer output validators and receipt sealing. Its service dependency
returned each specification's native result. That is the seam `tests/forensic-worker.test.mjs` uses.

The worker sealed 58 receipts, 53 complete and 5 failed, with no worker errors. Four of the failures carry the
analyzers' own refusals. The fifth is the QuickTime stub refused by Cockpit's validator.

`corpus.py lifecycle` then drove a private Next on that state through steps 4–11. All 13 checks pass:
- receipts read back and bound to their specification and sources;
- every complete receipt readable through its instrument view;
- a question;
- a finding citing the sealed receipt in which the one-byte control's binding is invalid;
- a superseding correction;
- the cited receipt's export, verified offline;
- an investigator report and its print;
- 13 documented known transformations declared and read back, with a mismatched manifest refused;
- a case report of 8 receipts and 4 declarations with originals, verified offline by `scripts/verify-forensic-bundle.py`
  (archive `61dcf8e3…`);
- every earlier identity unchanged on reopen.

These ran against the visualization candidate build, which carries the case-report fix below. Against the deployed build
`EKe2lPo5Glv-aCptiyIdk`, every check passed except the case report. The 4 declarations include two controls declared
from the same parent, and the export refused them: "A selected known transformation must involve an endpoint of this
sealed receipt." That is a preflight defect, fixed in the visualization PR with a regression that fails without it.

### Defects this found

- **Hidden C2PA statuses.** The File Summary showed only the projected C2PA categories. E-uri-CA's assertion hash
  mismatch and Nikon's expired signing credential therefore sat invisibly beside "valid" binding and signature. Fixed in
  the visualization PR.
- **Case-report preflight anchoring.** Preflight anchored declarations against closures that already included earlier
  declarations' endpoints. Fixed in the visualization PR.
- **Generic sealed reason.** A Cockpit validator's specific reason ("A parser diagnostic prevents successful bounded
  metadata context coverage") is replaced by a generic sentence in the sealed receipt. This is the worker's sealing path,
  so it is recorded as an issue for review rather than changed here.

## Not exercised

- **The native service.** Its process, socket protocol and lease handling, and the worker's host planner. The replay
  supplies the results the service would return, and the prepare step is injected as in the worker tests.
- **A live end to end.** A run through a running native service needs the F15 isolated environment (#60), which starts
  only by owner activation.

Running the native steps on the DGX (see `tooling` in the task root for the exact scripts used):

```sh
systemd-run --user --scope -p TasksMax=32 -p MemoryMax=2147483648 -p MemorySwapMax=0 \
  ~/.local/share/zerobandwidth/forensics-runtime-v1/venv/bin/python -I -B scripts/forensics-corpus/instrument_run.py \
  --service-dir forensics-server --capsule ~/.local/share/zerobandwidth/forensics-runtime-v1/tool-capsule.json \
  --plan docs/forensics/reference-corpus/instrument-plan.json --root "$C" --manifest docs/forensics/reference-corpus/manifest.json \
  --scratch "$SCRATCH" --out instrument-results.full.json
```
