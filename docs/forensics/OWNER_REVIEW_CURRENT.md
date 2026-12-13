# Forensics owner review on the current build

**Prepared 2026-11-23. Not started.** Nothing in this sheet has been run. Its first
step creates a review case, which writes to the dev app, so it waits for the owner's go.

No acceptance covers the Forensics workspace that is served today. The historical
HUMAN KEEP decisions apply only to the implementations they name (see the
[acceptance scope recorded 2026-11-23](../FORENSICS_ROADMAP.md#acceptance-scope-recorded-2026-11-23)).
Each verdict from this review is a **new** acceptance, recorded with the identities
below. It never continues the 2026-10-30 M0–M3 KEEP or any earlier record. Nothing
here is scientific qualification.

## Before starting: record the identities

| Item | How to read it | On 2026-11-23 |
| --- | --- | --- |
| Next build and source | `cat <studio checkout>/.zb-deploy-revision` on the Spark | deploy 193, `main` `18abf63` |
| Native implementation and environment | `GET /api/forensics/analyzers` | `9df066ce…` and `72dfaf1d…`, 22 of 25 analyzers available |
| Browser | Windows Chrome or Edge, and Firefox, at 1920×1080 | |

Open the app over the tunnel: `npm run studio:dgx:status` from WSL, `npm run studio:dgx`
if it is down (never `--sync` or `--deploy` for a review), then
**http://127.0.0.1:3001/rnd/forensics**. Record what is serving on the review day, not
the 2026-11-23 values above.

## The review case (owner's go)

On the owner's go, create one new case from the retained controlled media in
`<private development evidence>`:
`m1-12mp-coordinate-chart-exif6.jpg`, `m1-180s-1080p-events.mkv` and
`m1-300s-32k-stereo-pcm24-events.wav`. Record the new case id. Do not restore any
archived case from `ws-20261107T155810Z-9ed0eeb8`; the archive stays as it is.

Buttons that run an inspection, add a question or finding, correct or review a
finding, create a report or export a bundle append permanent records to the review
case. That is their purpose here, and they are pressed only in this case.

## Steps

| # | Review | What to check |
| --- | --- | --- |
| 1 | The #94 workspace | The case browser, then the four stages: **Explore** (Overview, Evidence), **Examine** (Analyze, Coverage, Compare), **Interpret** (Findings, Lineage), **Report** (Reports, History). |
| 2 | M1 media | The full-resolution image viewer with native-pixel readout; governed video playback and navigation; governed audio playback, waveform and navigation. Then the audible check of [M3 §3](M3_OWNER_ACCEPTANCE.md#3-required-human-audio-check-owner-verified-2026-10-29) on real speakers, in Chrome or Edge and in Firefox. |
| 3 | M2 | "What is this file?" for each source: recorded identity and coverage only. |
| 4 | M3 | A question, an exact anchor in each medium, a finding, a correction that stays visible, an investigator report and its archive. Verify the archive offline from a trusted checkout: `python3 -I -B scripts/verify-forensic-bundle.py <downloaded archive> --expected-sha256 <archive SHA-256>`. |
| 5 | F6.1, F6.2, F7.1–F7.3 | JPEG structure and pixel domain on the chart; video timing, a video window and visual continuity on the MKV. |
| 6 | F14-B | The case report, its print and its package. The F14-B product HUMAN KEEP has never been recorded and is decided here. |
| 7 | F5 LEGO viewer | Record **not reviewable: research rendering disabled**, unless the owner separately authorizes its controlled activation. |

## Recording the result

For each step record: the verdict (KEEP, NOT KEEP or not reviewed), the date, the
browser, and the identities (Next build and source, native, environment, case id,
the receipts, the report and its archive SHA-256). A defect goes into a new issue,
and the step is repeated after the fix. Add the verdicts to the roadmap as a new
dated acceptance; do not edit the historical records.
