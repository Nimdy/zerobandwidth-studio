# M3 owner acceptance walkthrough

> **Status note, 2026-11-23.** This is a historical record. Its controlled case
> (`6de8ec4a`) is in the workspace-reset archive `ws-20261107T155810Z-9ed0eeb8`, the
> workspace it walks through was rebuilt by #94, and the native and environment have
> changed since §1. The walkthrough therefore cannot be followed on the live app, and
> the HUMAN KEEP below covers only the identities in §1. See the
> [acceptance scope recorded 2026-11-23](../FORENSICS_ROADMAP.md#acceptance-scope-recorded-2026-11-23)
> and the [current-build review sheet](OWNER_REVIEW_CURRENT.md).

This is the practical review of the investigator experience delivered in M0–M3.
It uses the existing controlled case and changes nothing. **The acceptance
decision belongs to the owner, who gave final HUMAN KEEP on 2026-10-30.**

**Owner record, 2026-10-29:**
- The owner completed the prescribed M3 review checks.
- The owner tested playback through physical speakers in Chrome/Edge and Firefox, which resolves the audible-output gap by owner observation (section 3).
- **Final HUMAN KEEP, 2026-10-30:** the owner accepted the M0–M3 investigator experience on engineering's recommendation (section 5).

## 1. What is deployed (2026-10-30)

| Item | Identity |
| --- | --- |
| Source | `main` merge `ca7386871e41feb31f21ff587ca3f650a7a6cf5f` (PR #50), tree `1c12a05c3c277cdbf89940500dbbc2c50830cfaf` |
| Serving Next build | `b1o6vcGrSBE8vLw1ijGtr`, slot A, from guarded Next-only activation on 2026-10-30 |
| Rollback | slot B `N2IK8p1NOdJgireSnL9DC`, from PR head `feac00e`; it reads M3 records |
| Native Forensics | implementation `f5ee5c5fdde60ac7d05c9f213134909468992fc9c6da6b07332c67a700e84418`, not restarted |

**Controlled case:** *M1 MEDIA WORKFLOW VALIDATION — controlled synthetic media*
(`6de8ec4a-9c66-4125-9c29-574b49e03a72`). Its contents:
- Three sources: `m1-12mp-coordinate-chart-exif6.jpg`, `m1-180s-1080p-events.mkv` and `m1-300s-32k-stereo-pcm24-events.wav`.
- Three unresolved questions.
- Three current, reviewed findings, with four retained superseded revisions.
- One investigator report, `078a1d45-cc10-4713-9bcd-3d3baf5b5b96`, with archive SHA-256 `72601a537d6461d8793c7d8f15f02380b131a5b8ac9f376cf68909175aa6e045`.

**Reading is safe; some buttons write.** These controls append a permanent record
to the case, so press them only if you mean to: **Run inspection**, **Add
question**, **Revise question / status**, **Add finding…**, **Correct / review
finding**, report creation and **Export evidence bundle**. Everything below uses
only reading and navigation controls.

## 2. Walkthrough

Open the lab:
1. From WSL, run `npm run studio:dgx:status` to check that the tunnel is up.
2. If it is not, run `npm run studio:dgx`. Never use `--sync` or `--deploy` for this review.
3. In a Windows browser sized to 1920×1080, open **http://127.0.0.1:3001/rnd/forensics**.
4. In the investigation rail, search `6de8ec4a` and select the case.

| Step | Do this | Expect |
| --- | --- | --- |
| 1. Select a source | In the **Evidence** rail, choose one of the three sources. | **In focus** names the exact original. |
| 2. Examine the media | **Analyze** tab. **Image:** the Metadata instrument shows the governed full-resolution viewer (Fit, 1:1, zoom, pan; the readout gives native pixel coordinates; the EXIF-6 rotation toggle is display-only). **Video:** *Video overview & navigation* plays the governed display derivative. **Audio:** *Audio overview & navigation* shows the waveform and players. | Media renders, and display time is labelled separately from source observations. |
| 3. Go to a saved location | **Overview** → **Questions 3 · Findings 3** → on a finding card, **Reopen saved media location**. | **Image:** a box at native x 1000, y 750, 800 × 600 around the `x=1000 y=1000` label. **Video:** start 89, end 91, display at 89.000 s (burned-in frame 2670). **Audio:** start sample 7680000, count 64000, so samples 7,680,000–7,743,999 at 32 kHz. Each reopen first re-verifies the original, anchor and citations on the server. |
| 4. Read the analyst's words | The same card. | The observation, the separate interpretation, and the review note. |
| 5. Open the cited evidence | **Inspector** → **Receipt** → **Sealed receipt** selector. | The video finding cites `video-inspection · complete · bfb50564` as **context** for native frames 2699–2700. The audio finding cites `audio-navigation · complete · 16df174b` as **context** for the anchored samples. The image finding cites nothing and is a human observation only. Each receipt shows its findings, including UNKNOWN, its limitations and its seal. |
| 6. Review corrections | Tick **Show retained superseded revisions**. | Seven revisions. The image finding was corrected twice (`9e695f6b` → `c7d22e2f` → `522cdfef`), and the video and audio findings once each. Every superseded card says **Superseded by …**; nothing was overwritten. |
| 7. Read the one-page summary | **Reports** → *Retained investigator reports* → **Open investigator report 078a1d45…** → **Open derived investigator summary / print v1**. Print to PDF (A4) if wanted. | Page one: `0 contradicting citations · 0 incomplete or failed cited receipts · 0 unavailable visual references · 0 historical (superseded) finding revisions · 3 unresolved questions`, then the three questions, each finding with its question and evidence line, and every limitation. The frozen report and its hashes follow. |
| 8. Trace the report back to evidence | In the published-report panel, use **Return to finding 522cdfef / 28d55484 / e6a69fe0**. Also open **Original sealed readable report** and **Canonical report and references**. | Each button reopens the exact saved location from step 3. The sealed report is the immutable original. |
| 9. Verify the archive yourself | **Download independently verifiable archive**. Then, from a trusted checkout of `main`, run: `python3 -I -B scripts/verify-forensic-bundle.py /mnt/c/Users/<you>/Downloads/078a1d45-cc10-4713-9bcd-3d3baf5b5b96.tar --expected-sha256 72601a537d6461d8793c7d8f15f02380b131a5b8ac9f376cf68909175aa6e045` | `"status": "verified"`, with 3 questions, 3 analyst findings, 4 figures, 15 files and 4 reused receipt packages. |

This report has no contradicting, incomplete or failed citations and no
superseded selections, so the adverse labels (`CITED AS CONTRADICTION`,
`CITED AS SUPPORT`, `HISTORICAL REVISION`) do not appear on it. They are
covered by the automated adversarial tests only.

## 3. Required human audio check: owner verified 2026-10-29

**Result:** the owner tested playback through physical speakers in Chrome/Edge
and Firefox. Audible output is verified by owner observation. The steps below
stay as the procedure for repeating the check after any audio change.

Automated headless Chromium and Firefox runs only ever played the audio muted.
One earlier headless Firefox run failed with a media-sink error before muting.
Those runs establish browser media behavior, not sound. Listen through real
speakers or headphones at a moderate volume.

Repeat the following in **Windows Chrome or Edge** and in **Firefox**:

1. Select `m1-300s-32k-stereo-pcm24-events.wav` → **Analyze** → *Audio overview & navigation*.
2. **Whole recording:** under *Listen to the retained recording*, press play on the player. Is sound audible and continuous? Does any error text appear?
3. **Marked two-second interval:** reopen the saved audio finding (step 3 above), then press **Listen to marked interval**. Playback starts at 240.000 s and stops by itself about 2 s later. The waveform shows a short tall excursion at the start, followed by lower-amplitude activity. Does what you hear match that?
4. **Stop:** start the interval again and press **Stop marked playback** partway through.
5. **Seek:** during marked playback, drag the player's position bar. Marked playback should stop.
6. **Loop:** tick **Loop marked audio interval** and listen to three or four repeats. Each repeat should return to 240 s, never to 0.
7. **Navigation:** while it loops, switch to **Overview**. Playback should stop.

For each browser, record: audible yes/no, whether it matches the waveform,
whether stop, seek, loop and navigation behaved, and any error text. Browser
stop and loop timing is approximate (overrun measured at ≤ ~34 ms in Chromium).
The saved anchor itself is exact native samples.

## 4. Engineering read-only verification already done (2026-10-30)

- **Revisions:** all 10 revisions re-verified exactly through the live server (3 questions, 3 current findings, 4 superseded).
- **Browser pass:** fenced Firefox 157 at 1920×1080 behind a GET-only relay. Zero writes were attempted or forwarded. It reopened all three saved locations at the values in step 3, showed the seven-revision history, and opened the report, the derived summary and the sealed HTML.
- **Visual check:** the image and video screenshots were opened and checked by eye.
- **Archive:** verified by the repository verifier.
- **Preservation:** forensic tables, originals, derived artifacts, sealed exports, admissions, capsules and native sources were byte-identical before activation and after the browser pass.
- **Observation:** while the investigation loads, the collapsed record button briefly reads "Questions 0 · Findings 0".

## 5. Owner decisions

- [x] **Prescribed M3 review checks:** completed by the owner on 2026-10-29.
- [x] **Audible playback in Chrome/Edge:** verified through physical speakers on 2026-10-29.
- [x] **Audible playback in Firefox:** verified through physical speakers on 2026-10-29.
- [x] **M0–M3 investigator experience, final HUMAN KEEP:** given by the owner on 2026-10-30, on engineering's recommendation.
- [ ] Any defect found goes in a new issue, and the walkthrough is repeated after the fix.

Limitations the owner recorded at review and accepted with the HUMAN KEEP: browser audio stop and loop timing is
approximate while stored sample boundaries are exact; the findings panel briefly
shows zero counts while loading; eight pre-existing test failures are tracked in
#51; F15 beta and release gates are pending; F5 remains EXPERIMENTAL / UNQUALIFIED.

**Engineering's recommendation, 2026-10-30.** KEEP the investigator experience.
It keeps the record an examiner relies on: the original is re-hashed on every
reopen; findings are bound to exact native pixels, frames and samples;
observation and interpretation are kept separate; corrections are append-only and
stay visible; every cited receipt shows its analyzer version, its limitations and
UNKNOWN; contradicting and incomplete citations are flagged; the sealed report is
never rewritten; and the archive verifies independently. The recorded
limitations are display timing and a loading flicker, not record defects.

M0–M3 are therefore **engineering integrated, deployed and owner accepted, and
not scientifically qualified**. The HUMAN KEEP accepts the workflow, not the
analyzers' conclusions. Whether a method correctly detects editing or establishes
authenticity is a separate qualification question (F15, and F5 stays
EXPERIMENTAL / UNQUALIFIED). This acceptance is not scientific qualification,
forensic authenticity validation, or authorization for a public or beta release.
