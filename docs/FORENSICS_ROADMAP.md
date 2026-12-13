# Current Forensics capability roadmap

Current state as of **2026-10-31**, with the acceptance scope recorded on 2026-11-23. Re-checked 2026-12-02: no
Forensics source (`lib/forensics/`, `forensics-server/`) has changed since 2026-11-23, so this roadmap still
describes the served Forensics Lab. The only later Forensics-adjacent work is Riemann Lab's transport wrapper for
finalized Forensics exports, which leaves Forensics code and evidence untouched
(`docs/riemann/research/P12-forensics-wrapper-2026-12-01.md`). Development belongs to
a private repository: the issue and pull request numbers below are its own. Historical
issue #194 of the earlier private engineering repository and its scientific records remain in the private engineering archive.

**Read with the [acceptance scope recorded 2026-11-23](#acceptance-scope-recorded-2026-11-23):**
each HUMAN KEEP below accepts only the implementation it names. The UI, the native
runtime and the review cases have all changed since, and no acceptance carries over
to them.

## Current state: investigator experience M0–M3

The investigator-experience milestones M0–M3, built on the F14 workspace, are
**engineering integrated, deployed and owner accepted.** On 2026-10-29 the
owner completed the prescribed M3 review checks and tested playback through
physical speakers in Chrome/Edge and Firefox, which resolves the audible-output
gap by owner observation. On 2026-10-30 the owner gave **final HUMAN KEEP** to
the M0–M3 investigator experience, on engineering's recommendation. None of
M0–M3 is scientifically qualified. See the
[M3 owner acceptance walkthrough](forensics/M3_OWNER_ACCEPTANCE.md).

The four statuses are not interchangeable:

- **Engineering integrated**: merged to `main` after its bounded engineering gates and independent source review.
- **Deployed**: the corresponding build is serving on the DGX Spark.
- **Owner accepted**: the owner has personally accepted its usability and fitness for purpose (HUMAN KEEP).
- **Scientifically qualified**: the method has met independently established qualification criteria.

| Milestone | Delivered capability | Normal merges | Engineering integrated | Deployed | Owner accepted | Scientifically qualified |
| --- | --- | --- | --- | --- | --- | --- |
| M0 | Workspace follows the selected media (M0-A). New metadata/container observations exclude host filesystem context (M0-B, `metadata`/`container` v2). Declared PCM24 encoding endpoints are reported separately from S32 carrier extrema (M0-C, `audio-inspection` revision 2). | #36, #45, #46 | Yes | Yes | Yes, HUMAN KEEP 2026-10-30 | No |
| M1 | Full-resolution image viewer with exact native-pixel readout (M1-A, corrected by #40). Governed video playback and source-relative navigation (M1-B, `video-navigation/v1`). Governed audio playback, waveform and native-window navigation (M1-C, `audio-navigation/v1`, repaired by #48). | #37, #40, #39, #42, #48 | Yes | Yes | Yes, HUMAN KEEP 2026-10-30; audible playback verified by the owner on real speakers, 2026-10-29 | No |
| M2 | Evidence-bound "What is this file?" summary of recorded identity and coverage | #49 | Yes | Yes | Yes, HUMAN KEEP 2026-10-30 | No |
| M3 | Case-bound questions; native image-region, video-interval and exact audio-sample anchors; append-only findings, corrections and reviews; evidence-linked investigator report, independently verifiable archive and a derived one-page summary | #50 | Yes | Yes | Yes, HUMAN KEEP 2026-10-30 | No |

Merge commits, all normal merges with no squash or rebase:
- #36 `c9e91d20f5695527aeaf7fe0917d73d7196e3132`
- #37 `f7302bea5add758abe5f2b5868316b9db44b196f`
- #40 `a1eab0ac975198968346f470b2d3413df09e1cb0`
- #39 `bdcfa785f60977e83d8d3f48cb028a62ce0821e5`
- #42 `b33828f9b60342791352a0b2c48156c0fea378e0`
- #45 `f2fb499b2fddcdf11fe791e171e9037d2d5e13dc`
- #46 `b5a40a43301fff36f9226055cc9155e527153267`
- #48 `fd162fb7ef7536b99272bdfb123ed88135f0ce00`
- #49 `4c76a5cd622e04d8d095cf5903a32e218598dc03`
- #50 `ca7386871e41feb31f21ff587ca3f650a7a6cf5f`. Its parents are accepted main `4c76a5c` and the GPT-6-reviewed head `0e66e26229000db0f007f008a443a8f62623547d`. Its tree `1c12a05c3c277cdbf89940500dbbc2c50830cfaf` equals the reviewed head tree.

After the HUMAN KEEP, GPT-6 reviewed and merged a loading-state correction (#55) and its test maintenance (#54, #56):
- #54 `f2750c6c427143ff66d603325e77dd5480e8734c`: four stale regression fixtures restored; tests only.
- #55 `f2369003df1665309e449974809bc7e8a5570182`: the case panel now shows `Loading investigation records…` while records load and `Investigation records unavailable` when the read fails. It shows counts only for loaded records and never another case's. **Completed and deployed 2026-10-31.** The M0–M3 HUMAN KEEP is unchanged.
- #56 `34c1886aaed88358748c175e23f60b5dbd1265db`: the NumPy-dependent F4 and spatial runners can select the pinned geometry interpreter; tests only, no fence change.

An automated run of the ten investigator tasks on production (2026-10-31) found four product defects, tracked in #63. Its case, `F15 AUTOMATED WALKTHROUGH 2026-10-31 (synthetic controls)` (`59e7f156…`), is preserved exactly as recorded. It does not qualify the isolated F15 environment. GPT-6 reviewed and merged:
- #61 `d6f295738fb74476bc015b41d7e66ffd1c9cb1d2`: three stale analyzer-revision fixtures and a worker protocol-refusal guard; tests only.
- #64 `f150d5dfa60d5397f04b92696aa64af3522e234d`: ineligible requests are refused with their actual reason before any job. **Deployed 2026-11-01.** The four refusals:
  - Pixel Structure: the pixel limit, read from the verified image header.
  - JPEG Structure: a non-JPEG is named as such ahead of the byte bound.
  - C2PA: formats the installed reader cannot open are refused as a reader limitation. Failed receipts are explained from their own retained stderr, and the receipts are unchanged.
  - Visual Continuity: its Video Inspection prerequisite is stated.

Issues #38 (M1-B) and
#44 (M0-C) are closed
as engineering completed.

Reference corpus and investigator visualization, #66 (2026-11-01). GPT-6 reviewed and merged:
- #67 `8cfcb9b6bc8922e47b38bc84564b60f4451ca0cc`: an independently sourced reference-media corpus. Its manifest records licences, exact identities, derived controls and expected admission outcomes only; the media stay on the DGX.
- #69 `a181e2b9ec1132d89fb89d884db0180c79bda9ac`: corpus native validation. The real native analyzers ran on the qualify-scope path: 59 runs, 54 completed and 5 refused with stated reasons. Cockpit's own worker adopted the results in disposable state, and the full lifecycle passes 13/13. This is not an F15 session and qualifies nothing scientifically.
- #70 `a0588d580709d201fe4f65603ab99bbf7477451b`: Investigator Visualization V1, drawn only from recorded results. **Deployed 2026-11-01.**
  - A Coverage tab: evidence board, recorded coverage timeline and per-source instrument states.
  - A provenance graph of sources, declarations, receipts, findings, reports and archives.
  - An original ↔ derived comparison.
  - Two fixes: uncategorised C2PA reader statuses are now shown, and case reports anchor declarations correctly.

Guided Investigation V1, #72, merged as `b005573f9bdb0f11451266193a13678766fcbaf4`. **Deployed 2026-11-01.**
- The inspector opens on a **Guide** for the evidence in focus. It states what the source is (declared type, size, SHA-256 and any recorded native facts), which analyses ran, what was measured, what remains unexamined, and which existing action applies next.
- **Coverage navigation:** selecting a measured window, the listening window, the index or an unexamined gap opens the existing video or audio viewer at the exact recorded frame row or sample. The source receipt is one click away. A window measured on another stream is neither drawn on the index axis nor navigated.
- Each failed, refused, running or not-run instrument says what that state means and gives its next valid action, or none. Without a recorded extent, unexamined stays UNKNOWN.
- Every action only navigates. "Prepare" opens the instrument, whose own control admits; "Record a finding" opens the existing drawer, now also for a source-level finding that cites receipts at their recorded scope. No action admits a job or writes a record.

Failed-receipt reasons and export, #74 (#68) and #76 (#75), merged as `fafd6ca1fb238d35f86e83fc19da09ff66fd5e5e`. **Deployed 2026-11-02.**
- **Recorded reason (#68):** a failed receipt sealed by Cockpit's worker states a known validation refusal. It records the refusal in `execution.failure` (`forensic-worker-failure/v1`: class and code) and as an application-authored sentence in `execution.detail`, which the Guide, coverage table and receipt view quote ("Why this failed: …").
  - Only a `ForensicClassifiedRefusal` with a code in `lib/forensics/failure-reasons.ts` does this; the first is `metadata-parser-diagnostic`.
  - Every other worker error keeps the generic sentence, so exception text, parser stderr, paths and host details never enter a receipt.
- **Export and offline verification (#75):** a worker-sealed failed `metadata`/`container` v2 or `audio-inspection` v2 receipt now exports, also inside case reports, and verifies offline. Its only finding, `analysis-unavailable`, is the worker's execution-status notice, not an observation.
  - The exporter (`workerFailureNoticeOf`) and `scripts/verify-forensic-bundle.py` (`worker_failure_notice`) apply one rule to recognize that notice, and only as a whole: no service execution, a registered classification bound to its exact sentence, and every finding and limitation equal to what the worker writes. The detail bound counts UTF-16 code units on both sides.
  - Any other finding in a failed receipt is still refused. The verifier's result states the recorded failure (`recordedFailure`, with zero public observations).
- Already sealed receipts are unchanged. There is no receipt-schema, native-protocol or database change.

Coverage-to-Inspection V1, #78, merged as `c0010d788320ef74635bbbc08f3bebee53ef368d`. **Deployed 2026-11-02.**
- **From an unexamined interval to an inspection:** choosing an unexamined interval in the Guide or on the coverage map opens the video or audio viewer at its first frame row or sample. An **Interval inspection** panel sits beside the media.
  - It states what the interval is: indexed, playable preview, or measured.
  - It names the instrument that can measure it: F7.2 for video, F10.1 for audio.
  - It proposes a window from that analyzer's own limits, which the investigator can adjust within them.
  - One explicit **Inspect selected interval** action submits through the existing admission, worker, cancellation and receipt lifecycle. Selecting an interval never starts anything.
- **Limits are stated, not worked around:**
  - F7.2 windows must end at or before decoder-output ordinal 8,191.
  - F10.1 windows must end within 2,880,000 sample frames or 60 s of decoded output at the recorded sample rate.
  - F7.1 is never offered for later frames.
  - Another stream, a missing or refused navigation reader, or an original over the input limit offers no inspection, and the reason is shown.
- **Progress comes only from sealed records.** Queued, running, failed and refused requests are drawn at their requested windows and are never counted. A completed receipt adds exactly the window its own coverage finding records, and overlaps count once.
- **Every inspection lists its exact records:**
  - the original bytes, and the navigation receipt the window was proposed from;
  - the frozen request and the measured window;
  - the analyzer and environment, the job, and the sealed receipt;
  - limitations, failures, and what stays UNKNOWN.

  A completed result opens its receipt and its own frame or sample viewer. It also opens the existing finding drawer, already citing that receipt at its recorded scope.
- **Windowed instruments:** F7.1, F7.2 and F10.1 report the state of their latest complete window. A failed or refused window on another stream or attempt is counted beside it and no longer marks the instrument unsupported.
- **Unchanged:** no receipt-schema, native-protocol, database or analyzer change.

F7.4 exact long-video windows, `video-window-inspection/v1`. #85 is merged as `b4b6409421209ec85b7b80b49e31e393e0c04ead`, including the review correction that lets an F7.4 window be a single frame. **Deployed and runnable since 2026-11-03 00:59 UTC**, Next and native in one coordinated release (see the current deployment below). See the [method contract](forensics/F7_4_VIDEO_WINDOW_METHOD.md).
- **What it adds:** native inspection of 1 to 16 decoder-output frames beyond F7.2's ordinal 8,191, up to ordinal 65,535, in H.264, HEVC, VP9, FFV1 or MPEG-4 Part 2 inside MP4/QuickTime, Matroska/WebM or AVI. F7.1–F7.3, their receipts, readers and verifier are unchanged. It is a new, separately versioned analyzer on the existing CPU sandbox: no GPU, no new service.
- **How frame identity is established:** three decodes from source start, never a seek.
  - A census of every decoder-output frame up to the window end: ordinal, timestamps, picture type, key flag and Adler-32 of each frame and plane. No frame is retained.
  - An independent FFprobe enumeration of the same frames, joined to the census by ordinal.
  - A second decode that must reproduce the census exactly before the window's frames are retained.
  - Each retained frame's Adler-32 is recomputed from its bytes against the census row of its declared ordinal. The service, Cockpit's reader, the exporter and the offline verifier each recompute the whole report.
- **What is proved:** ordinal identity relative to the pinned decoder. Lossless controls with constructed pixels prove exact frames, including HEVC B-frame reordering. Real and lossy media agree, frame by frame, with an independent complete decode.
- **Bounds and refusals:** a decoded-prefix volume of 2^35 pixels (about 16,570 frames at 1080p; a 1080p window near it takes about 225 s), 128 MiB originals and a 900 s budget. Unsupported codecs and containers, geometry changes before the window end, decoder errors and windows past the end of the stream are refused with their reason. Nothing is shortened, moved or split.
- **Investigator workflow:** Coverage-to-Inspection offers F7.2 for windows ending at or before ordinal 8,191 and F7.4 beyond it, decided by the typed window. The F7.4 result shows the exact native stills at their verified ordinals, identity and timing, the census, the navigation coordinate relationship and the glass box. Findings, investigator reports (figure recipe `retained-f74-png/v1`), case reports and exports carry the receipt.
- **Native release:** F7.4 changes `forensics-server/protocol.py`, which the production spatial capsule and the LEGO research admission pin. The release therefore repeats the #82 transaction:
  1. re-pin the capsule through the existing prepare tool (predicted `9e0fb643…`, GPU environment `3b1c18fe…`);
  2. re-issue the research admission;
  3. activate Next first, because the current Next refuses a registry that declares F7.4.

  This was qualified in isolation and executed on 2026-11-03 as one coordinated, automatically recoverable transaction.

F10.2 exact late audio windows, `audio-window-inspection/v1`. #80 is merged as `8dde638b2f862db95de0ce8af120bbd5cf986f3c`. **Deployed and runnable since 2026-11-02:** the Next build at 16:25 UTC, the native at 18:09 UTC after the spatial capsule re-pin (#82). See the [method contract](forensics/F10_2_AUDIO_WINDOW_METHOD.md).
- **What it adds:** an exact measurement of any decoder-output sample window of a PCM RIFF/WAVE stream (s16, s24, s32), including after F10.1's 60-second / 2,880,000-sample prefix. F10.1, its receipts and its verifier are unchanged. It is a new, separately versioned analyzer on the existing CPU sandbox: no GPU, no new service.
- **How exactness is established:** two decodes from source start, never a seek.
  - A census of every native frame (sample count, Adler-32, PTS) plus the SHA-256 of all decoded PCM, with no samples retained.
  - An extraction of only the covering frames, selected by decoder frame ordinal.
  - An owned stdlib child proves the extracted frames are those census frames and cuts the window at its cumulative sample ordinal. The service, Cockpit's reader, the exporter and the offline verifier each recompute the whole report from the retained bytes.
- **Refusals instead of approximations:** IEEE-float PCM, FLAC, Opus and every other codec or container are refused with `audio-window-unsupported-codec`, naming decoder delay, priming and padding as the unestablished coordinates. A window past the decoded stream is refused with its decoded length. Nothing is shortened, moved or split.
- **Investigator workflow:** Coverage and the audio viewer's interval panel offer F10.1 for windows ending inside its prefix and F10.2 beyond it. The window entered decides, and the panel says so, with the instrument's limitations. The F10.2 result view shows:
  - requested and measured samples, and the covering frames;
  - the census, and a cross-check against the navigation decode;
  - governed playback of the selected PCM and exact channel measurements;
  - full provenance.

  Receipts are cited in findings and exported like any other.
- **Real-media acceptance on the DGX (fresh disposable state, compiled build `PJPOkJbK8a-n-fSb3Damw`, Firefox 1920×1080):**
  - The controls are deterministic 150 s PCM WAVs: 48 kHz s16 stereo, 44.1 kHz s24 mono and 32 kHz s32 stereo `WAVE_FORMAT_EXTENSIBLE`. The independent reference is arithmetic: the expected samples and whole-stream digest are generated without FFmpeg.
  - Ten windows ran through Cockpit's admission, the native sandbox and Cockpit's worker adoption. Their start positions:
    - 10 s (the shared early window), and 61 s in two bit depths;
    - 64 s, on a native frame boundary;
    - 90 s (32-bit extensible), 100 s, 120 s and 149 s;
    - the last two decoded samples.

    All ten equal the reference exactly. Every census digest equals the independent digest and the navigation decode's PCM SHA-256.
  - A repeated window is identical. On a shared early window, F10.2's selected PCM equals F10.1's.
  - Float, FLAC, Opus and past-end requests are refused and publish nothing.
  - In the browser, a late unexamined gap proposed F10.2 for exactly 262,144 samples. That window ran natively and coverage grew by exactly 262,144. A queued window was cancelled with the real Stop control. A receipt-citing finding was recorded, and the inspector export verified offline.
  - No GPU process appeared. The production preservation snapshot is identical before and after.

**F10.2 release preparation (2026-11-02; executed — see the current deployment).** F10.2 adds a native analyzer, so it ships as one coordinated release: a Next activation, then a native-service release. It needs separate owner authorization.
- **Candidate:**
  - Next `3la83noEIHDft6qbjdOIc` for slot-b, built from the verified composite: the serving composite plus 923 closure rows and 21 added files, 0 problems.
  - Native implementation `6b3729dc…`: the live `f5ee5c5f` with the reviewed `analyzers.py`, `protocol.py` and `runtime.py`, plus the new `audio_window.py`. The other 280 native files, the capsule and the GPU candidate bundle are unchanged.
  - Both candidate native and baseline pass the native isolation probe (21/21).
- **Order, from measured compatibility:** the release Next serves the old native and lists F10.2 as not yet installed. The previous Next would reject the new native's registry entirely, which would make every forensic analysis unavailable. So Next goes first and native rolls back first. One controller does both, with idle gates, the native unit's exact recorded properties and environment, registry checks after each phase, and automatic recovery. Its preflight and a four-scenario sandbox smoke test pass.
- **Full-depth qualification:** deterministic 24-bit and 32-bit PCM controls in which every sample bit varies, including the low-order bits.
  - Six late windows, plus one early window shared with F10.1, matched an arithmetic reference exactly, and so did the whole-stream digests.
  - Every low-order bit position occurs in the measured samples.
  - The channel measurements, including endpoint codes and a planted zero run, agree with an independent recomputation.
  - The candidate ran with the native candidate under production's environment. It also repeated the PR acceptance: browser 24/24, cancellation, citation, export and offline verification.
- **Historical compatibility:**
  - All 67 production export archives (12 of them F10.1) verify with both the deployed and the release verifier, with byte-identical output.
  - 50 historical F10.1 v1/v2 records read identically on the release and the previous build. Their exports verify with both verifiers, and the tamper controls among them are still refused.
  - The previous build reads everything the candidate wrote, so a Next rollback keeps working.
- **Effect on existing work:** available analyzers move from revision `f5ee5c5f` to `6b3729dc`. Sealed receipts keep their recorded revision.
  - *Corrected 2026-11-02 (#82):* this preparation also said the GPU analyzers unavailable today stay unavailable and that no stored admission pins `f5ee5c5f`. That was wrong.
  - `research-scene-render` (LEGO) was available. Its admission pins `f5ee5c5f`, the GPU environment and `protocol.py`.
  - The probes used here never loaded the server's admissions. The native release therefore re-issues that admission.
- **Untouched during preparation:** production Next (PID 4125659), native (1426104), ComfyUI (2108635), production data and F15. The preservation snapshot is identical before and after, and no forensic process used the GPU.

**Current deployment (2026-11-03, 14:59 UTC): Next-only release of `main` `de683a5`.**
- **Serving:**
  - Next `-3Zyd-MsPOQKXPcHA9Wjp` in slot B, source `main` `de683a5f6164668328784952b2ca0a7ee33af0d7`. That commit merges the #62 repository gates (#87), the #51 test infrastructure (#88) and the repository consolidation (#89).
  - Unchanged:
    - native `a71091a7c40d431b030760a4e969e78100aff7ff7fcad19eb94e885488a02c1a` (PID 1170127);
    - spatial capsule `9e0fb643…`;
    - LEGO research admission `1bd8e5fc…`;
    - ComfyUI (PID 2108635).
  - 24 of 26 native analyzers are available; the Next view shows 23 of 25.
- **What changed:** five reviewed UI files, the #62 Select primitives and the research-scene viewer. Nothing else in the Next source closure changed since `882cbea`.
  - **Composite:** 3,929 rows with 0 problems before and after the build, native `a71091a7`, rebuilt fresh from the exact merged tree `62d15f6a`.
  - **Native launcher deferred:** #89's launcher change to `forensics-server/forensics-server.sh` is a closure row but not a Next file, so it was not activated. The installed launcher stays as it is.
- **What ran:** the guarded A/B controller, after a read-only preflight and an idle gate. It stopped and started only `zb-studio-next.service` (14:59:28–14:59:46 UTC).
  - It wrote the five files.
  - It archived slot B `3la83noE`.
  - It made 0 native, ComfyUI, database or GPU operations.
- **Verification:**
  - The native registry is byte-identical to before. The Next registry view equals the expected one, and the deployment marker names `de683a5`.
  - **Live read-only walk, 53/53** (448 GETs, 0 writes):
    - the M1, guided, walkthrough, review and failed-receipt walks;
    - the F7.2/F7.4 and F10.1/F10.2 workbenches;
    - retained archives of 17 analyzer kinds, verified offline with the deployed verifier.
  - The preservation snapshot is identical at start, before and after activation.
- **Before activation, the candidate passed:**
  - **Static checks:** `tsc`, the five scanners and package hashes.
  - **Focused suites:** 719 tests covering all `forensics-*` suites, the three #62 gates and the #89 installer tests, with 0 skipped. The 2 failures are the known F5 subtests (#18).
  - **Registry:** the parse is identical to the serving build's.
  - **Compiled Firefox at 1920×1080 on disposable state:**
    - Guided Investigation and F7.4/F7.2 routing;
    - a queued window with a real Stop;
    - review, finding, offline-verified export and reports;
    - the Select primitives.
  - **Historical readers:** all 137 receipt views across the F7.3, F10.1/F10.2, PCM and report corpora are identical between the release and the rollback build.
  - **Rollback build:** it reads what the release wrote.
  - **Controller:** a sandboxed smoke test of 9 recovery and refusal paths.
- **Installed infrastructure:** #89's installer and recovery scripts are source changes only. The live tree still runs its accepted pre-#89 tooling.
  - The installed `zb-comfy.service` is reproduced byte for byte by both the installed writer and main's writer.
  - Promoting #89's tooling is a separate, owner-authorized transaction, prepared but not executed (`INFRA-TRANSACTION.md`).
- **Rollback:** `tooling/next-activate-11.py rollback --reason "<why>"` restores slot A `xjUV9ck9` and slot B `3la83noE`. Slot A was verified byte-exact after activation. The evidence is in `qualification/production-release-de683a5-20261103/` on the DGX.

**Previous deployment (2026-11-03, 00:59 UTC, now the rollback with Next `xjUV9ck9` in slot A): F7.4 coordinated release (Next, native, spatial capsule re-pin, research admission).**
- **Serving:**
  - Next `xjUV9ck9oz85RnGLd0nsr` in slot A, source `main` `b4b6409` (#85).
  - Native implementation `a71091a7c40d431b030760a4e969e78100aff7ff7fcad19eb94e885488a02c1a`.
  - Spatial capsule `9e0fb643…`, GPU environment `3b1c18fe…`.
  - LEGO research admission `1bd8e5fc…`, the service's canonical bytes.
  - 24 of 26 analyzers are available, including `video-window-inspection`.
- **What ran:** one owner-authorized controller, after a read-only preflight and an idle gate.
  1. **Next first.** It wrote 24 files, 5 of them new, and archived `gP6QI4aH`. The new Next verified against the old native, which lists F7.4 as "not declared by the installed native service".
  2. **Native.** The four native files were swapped (`a71091a7` verified). The existing `--prepare-capsule` wrote a new capsule over `b87b0919…`.
     - The capsule is byte-equal to the qualified prediction, and the only change is the `protocol.py` pin.
     - The tool reported no GPU execution, no dependency change and no activation.
  3. **Unit and admission.** The unit's `FORENSICS_SPATIAL_CAPSULE` now names the new capsule; nothing else changed.
     - The old research admission (`7cf4fdff…`) was set aside byte-exact and re-issued through the service's own `--admit`.
     - The persisted bytes equal the canonical prediction. The F10.2/#82 records compared a pretty-printed file instead.
- **Order:** both registry parsers were measured. The previous Next rejects the new native's registry outright, so Next went first. Any failure after the first change would have restored native first, then Next, to the exact pre-release state, including the capsule, admission, unit environment and deployment marker.
- **Verification:**
  - The registry shows the previous 23 available plus F7.4. `research-scene-render` and `spatial-runtime-probe` stay available.
  - Isolation probe 21/21, including GPU denial.
  - Live read-only walk 53/53 (456 GETs, 0 writes):
    - the M1, guided, walkthrough, review and failed-receipt walks;
    - F7.2 still refuses a one-frame window ending inside its reach;
    - the F7.4 workbench is runnable on a production video and accepts one frame, and Inspect was never pressed;
    - all 34 production F7.1/F7.2/F7.3/F10.1/navigation receipts read through the release readers;
    - one archive of each of the 17 analyzer kinds verified offline.
  - No F7.4 experiment was submitted in production.
- **Before activation, the candidate passed:**
  - real-media acceptance, including native one-frame windows at ordinals 12,000 and 12,016 that equal an independent decode, and 23/23 browser checks;
  - 137 historical receipt views that are byte-identical between the release and the previous Next across the F7.1–F7.3, F10.1–F10.2 and report corpora;
  - all 67 production archives verified with both verifiers;
  - a sandboxed controller smoke test of 9 recovery and refusal paths.
- **Preservation:** originals, derived files, exports, admissions directories, service state, forensic tables and CPU capsules are identical before and after; only the native source digest changed. ComfyUI (PID 2108635) and the GPU were untouched.
- **Rollback:** `release-74.py rollback --scope all` restores native `6b3729dc`, admission `7cf4fdff`, capsule `b87b0919` and the marker, then Next `3la83noE`. Readiness was verified after activation. The evidence is in `qualification/forensics-f7-4-release-20261102/` on the DGX (`PREPARED.md`, `DEPLOYED.md`).

**Previous deployment (2026-11-02, 18:09 UTC, now the rollback pair with Next `3la83noE`): F10.2 native released with the spatial capsule re-pin (#82).**
- **Serving:** Next `3la83noEIHDft6qbjdOIc` in slot B (unchanged). Native implementation `6b3729dc…`, PID 392198. 23 of 25 analyzers are available, including `audio-window-inspection`.
- **What ran:** one owner-authorized native-only controller.
  1. Backups were taken. The native was stopped and its four files swapped (`6b3729dc` verified).
  2. The existing `research_scene_cli.py --prepare-capsule` wrote a **new** spatial capsule over the unchanged M1 capsule. The only change is the `protocol.py` pin.
     - Capsule `1f473380…` → `b87b0919…`. GPU environment `fd74e254…` → `7b4709f4…`.
     - The tool reported no GPU execution, no dependency change and no activation.
  3. The unit's `FORENSICS_SPATIAL_CAPSULE` was pointed at the new capsule. Every other recorded property is unchanged.
  4. The LEGO research admission was set aside byte-exact (`fefb317c…`) and re-issued through the service's own `--admit`.
     - The re-issued document equals the reviewed prediction.
     - On disk it is the server's canonical encoding, sha `7cf4fdff…`.
     - Only the implementation hash, the environment hash and the `protocol.py` record changed.
- **Cause of the earlier block:** the M1 capsule hash-pins live `protocol.py`, and F10.2 changes it.
  - Under the old capsule the native came up as `a2747a3f`, and `spatial-runtime-probe` went unavailable.
  - The re-pinned capsule still rejects unauthorized edits to `protocol.py` or to GPU sources, and still rejects the old `protocol.py`. This was qualified on isolated copies before the release.
- **Verification:**
  - The native registry shows the previous 22 available plus F10.2. `research-scene-render` and `spatial-runtime-probe` are available. gaussian-train and spatial-render keep their baseline reason.
  - Isolation probe 21/21, including GPU denial.
  - Live read-only walk 49/49 (372 GETs, 0 writes): all 10 historical F10.1 and navigation receipts, the F10.2 workbench runnable but never run, and archives verified offline.
- **Preservation:** originals, derived files, exports, admissions directories, service state, forensic tables and CPU capsules are identical before and after. The only change is the native source digest and the intended research admission. ComfyUI (PID 2108635) and the GPU were untouched, and no evidence inspection was run.
- **Rollback:** `native-release-82.py rollback` restores the `f5ee5c5f` files, the original admission byte-exact and the old capsule setting. Next needs no change. The evidence is in `qualification/forensics-82-capsule-repin-20261102/` on the DGX.

**Previous deployment (2026-11-02, 16:25 UTC): F10.2 Next activated; native release blocked and restored.**
- **Serving:** Next `3la83noEIHDft6qbjdOIc` in **slot B**, source `main` `8dde638` (#80). Native implementation `f5ee5c5f…` is unchanged (it was restored).
- **What ran:** one owner-authorized coordinated release controller.
  - **Next phase, succeeded.** It wrote 20 files, 5 of them new, and archived `abrclhZv`. The new Next verified against the old native: F10.2 is listed as "not declared by the installed native service" and every other analyzer is unchanged.
  - **Native phase, refused by its own registry check.** The native came up as `a2747a3f…` instead of the approved `6b3729dc…`, and the controller restored `f5ee5c5f` automatically with its exact recorded unit settings.
- **Cause** (#82): the production native loads the M1 canonical spatial GPU capsule, which hash-pins the live `forensics-server/protocol.py`. F10.2 must change that file. That breaks the spatial environment, so its candidate bundle records leave the implementation digest and the GPU spatial runtime would become unavailable. The approved identity needs that capsule re-pinned, which is a separately authorized GPU-environment step. (Resolved at 18:09 UTC; see the current deployment above.)
- **Live read-only verification** (GET-only relay, 1920×1080; 366 GETs, 0 writes; 49/49 checks):
  - the established M1, walkthrough, review and guided-investigation walks, and the failed-receipt reason;
  - the native registry (`f5ee5c5f`, 21 available, F10.2 listed as not installed);
  - all 10 production F10.1 and navigation receipts through the release readers;
  - the F10.1 result view, and the F10.2 instrument shown as not runnable;
  - existing archives fetched and verified offline.
- **Verifier:** all 67 production archives verify with the live verifier, with output identical to the previous one.
- **Native and preservation:**
  - The native isolation probe passes 21/21, including GPU denial.
  - Forensic tables, originals, derived files, exports, admissions, service state, native sources and capsules are byte-identical before and after.
  - ComfyUI (PID 2108635) and the GPU were untouched.
- **Rollback:** slot A `gP6QI4aHCOLQBChXg7an6` matches its validated manifest (2,204/2,204). The controller's `rollback --scope all` restores it.

**Previous deployment (2026-11-02, 13:07 UTC, now the rollback).**
- **Serving build:** Next `gP6QI4aHCOLQBChXg7an6` in **slot A**, source `main` `c0010d788320ef74635bbbc08f3bebee53ef368d` (tree `67ea9fc0`, equal to the reviewed #78 head).
  - The only runtime change since the previous deployment is #78: 16 Next files, 3 of them new.
  - All 3,929 composite rows are exact, and the 923 closure files plus the 15 added files equal `main`. The native digest is still `f5ee5c5f…`.
- **Activation:** one guarded Next-only activation at 2026-11-02 13:07 UTC. Zero native, ComfyUI, GPU or database operations.
- **Rollback:** **slot B** `abrclhZvzYq0jp49YlEy_` (source `fafd6ca`).
  - It matches its validated build manifest file for file (2,204/2,204, before and after activation).
  - It serves every record the new build writes: interval receipts, a worker-cancelled receipt, receipt-citing findings and new exports.
  - The previous rollback, `B6kgFKTpdmbvPTmWl1tew`, is archived with this activation record.
- **Native service:** Forensics implementation `f5ee5c5f…` (PID 1426104) and ComfyUI (PID 2108635) were not touched.
- **Live read-only verification (GET-only relay, 1920×1080; 325 GETs, 0 writes; 41/41 checks):**
  - The Guided Investigation, findings, image, video and audio locations, report, print, sealed HTML, coverage, provenance and comparison walk passes. So does the recorded failed-receipt reason.
  - **Coverage-to-Inspection on the controlled case:**
    - The Guide offers "Inspect unexamined frames 16–2,698".
    - The video panel proposes exactly ordinals 16–31 and the audio panel samples 224,000–486,143, with the instrument available. Its Inspect control was read and never pressed.
    - A 17-frame window and a window past F10.1's 60-second reach at 32 kHz are refused with their limits.
    - A measured window opens its sealed receipt.
  - **Layout:** no page overflow and no page errors.
  - **Preservation:** forensic tables, originals, derived artifacts, exports, admissions, capsules and native sources are byte-identical before activation, after activation and after live verification.
- **Pre-activation checks on `c0010d7` (DGX):**
  - Focused release tests pass 110/110 (18 files, fenced). `tsc`, the five scanners and the package hash check pass.
  - The compiled candidate passed 31/31 on an isolated private copy of the reference corpus. On the windows the panel proposed, real native F7.2 and F10.1 inspections, adopted by Cockpit's worker, grew coverage by exactly 16 frames and exactly 262,144 samples.
  - A queued window was stopped with the real Stop control, and a window on another stream was refused natively. Neither added coverage.
  - Receipt-citing findings, both receipt exports, an investigator report and a case report verify offline.

**Previous deployments.**
- **2026-11-02 02:16 UTC, now archived (in the F10.2 release's `controlled-deployment/rollback/archived-slot-b`):** Next `abrclhZvzYq0jp49YlEy_` in slot B, source `main` `fafd6ca1fb238d35f86e83fc19da09ff66fd5e5e` (#68 and #75, failed-receipt reasons and export). Its live read-only verification (35/35 checks) included the recorded failed-receipt reason and all 67 retained production archives verifying with the deployed verifier.
- **2026-11-01 21:25 UTC, now archived:** Next `B6kgFKTpdmbvPTmWl1tew` in slot A, source `main` `b005573f9bdb0f11451266193a13678766fcbaf4` (#72, Guided Investigation V1). Its live read-only verification (32/32 checks) covered the Guide and coverage-to-media navigation on the controlled case, plus the unchanged walk.
- **2026-11-01 18:03 UTC, now archived:** Next `pwssRM4plAzh1-bZoP7G_` in slot B, source `main` `a0588d580709d201fe4f65603ab99bbf7477451b` (#70, Investigator Visualization V1). Its live read-only verification (23/23 checks) covered the controlled, walkthrough and product review cases. It included coverage, provenance graphs node for node, and the comparisons.
- **2026-11-01 13:22 UTC, now archived:** Next `EKe2lPo5Glv-aCptiyIdk` in slot A, source `main` `f150d5dfa60d5397f04b92696aa64af3522e234d` (#64, the admission refusals).
- **2026-10-31, archived:** Next `84vkLAg7CbH1NuZsHWZst`, source `main` `48ec904` (#55, the loading-state correction). Its live verification used the real `test2` case read-only. **Future controlled evaluations must not use the `test` or `test2` cases**; use isolated synthetic fixtures.

**Remaining product work:**
- **Test maintenance and the repository gates are done.** #51 is done through #88 and #62 through #87, and both are deployed.
  - The 13 remaining `npm test` failures are all the frozen F5 lane (#18).
  - The lane's pins match import `80b1b27` and first broke with the LEGO replay `3f65d70`.
  - Retaining, retiring or requalifying the lane is an owner decision.
- F15 beta and release gates. See the [F15 readiness note of 2026-10-30](forensics/F15_READINESS_20261030.md).
  - **The isolated F15 environment** merged on 2026-11-05 (PR #91, PR #60). Its proposed scope, [F15_OWNER_DRY_RUN_SCOPE.md](forensics/F15_OWNER_DRY_RUN_SCOPE.md), is a historical record merged from PR #58 on 2026-11-16.
    - *History:* its 2026-10-31 candidate (`main` `36e222a`, native `f5ee5c5f`) started cleanly at its third owner activation; its ten-task workflow was never exercised.
    - *2026-11-04:* the candidate was reconstructed on `main` `de683a5` and native `a71091a7`. The trusted verifier's input boundary was corrected (archives by export id only).
    - *Dry run (2026-11-04):* the agent-operated engineering dry run ran the ten tasks: 69 PASS, 0 FAIL, 5 PENDING, 2 NOT REACHED. It was run by Claude as delegated test operator, not a human investigator, on the build recorded in [the dry-run record](forensics/F15_DRY_RUN_20261104.md). It found the native evidence-root defect, fixed in `202f82c`. Its product findings were corrected on main by PR #91.
    - *Status (2026-11-05):* #60 is reconciled with `main` `f9371dd`, and the dashboard presents the verified plan's execution scope. The new candidate is prepared and separately qualified, with **activation disabled**. Scientific qualification, the five PENDING criteria and a human pilot (G4/G5) remain open.
    - *Not done:* a human-investigator evaluation (pilot) and scientific qualification have not occurred.
  - **Scientific qualification and beta or public release** remain separate decisions.

Known limitations accepted with the HUMAN KEEP:
- Browser audio stop and loop timing is approximate; the stored sample boundaries are exact.
- The findings panel briefly showed zero counts while it loaded. Fixed by #55 and deployed 2026-10-31.

Accepting the investigator experience is not scientific qualification, forensic
authenticity validation, or authorization for a public or beta release.
No Beta GO follows from synthetic technical demonstrations.

## F15 preparation (2026-10-27)

At that point the owner reported that GPT-6 had reviewed merged PR #34, the photo/print code and the
actual ten-page report: **KEEP recommended for the bounded F14-B investigator-facing
product beta; no engineering blocker identified.** F14-B engineering is complete.
**Owner final product HUMAN KEEP has not been recorded.**

The owner-authorized work at that point was **F15 preparation only**, tracked in
#35:
[one consolidated acceptance plan](forensics/F15_ACCEPTANCE_PLAN.md) and its
[immutable entry manifest](forensics/F15_BASELINE_20261027.json). At F15
preparation the accepted runtime was `f5024fe0563b1765dd9990c2ebff7f577e086b9d`,
build `tHnY7hnQUVLsn_NwzNZDX`, and the entry Git baseline was
`82dc1c2f8e1bf37ee0198ad66ab15f9857f09057`. Those identities stay recorded in
the manifest; the current deployment is listed above.

The plan covers the complete F1–F14 claim matrix, a proposed compatibility/failure
corpus and external-investigator protocol, release-critical operational gates,
and one nonblocking prospective versioned F7.3 print improvement. It recommends
an owner-mediated isolated DGX evaluation before case-dependent beta use or any
clean-install/distributed/public/multi-user release. Those release boundaries
have separate explicit GO/NO-GO criteria; no execution or release is claimed.
No broad qualification campaign, backup/restore, physical-camera cohort, F5
research, installation, GPU/ComfyUI/5090 operation, publication or service change
is launched. Stop at the material access/data/release-scope decision.

## Acceptance scope, recorded 2026-11-23

This restates historical acceptances and extends none of them. Each applies only
to the implementation named. Anything changed, rebuilt or redeployed after it is
not accepted until the owner reviews it and a new record names it. None is a
scientific qualification. The historical records below and in
[the M3 walkthrough](forensics/M3_OWNER_ACCEPTANCE.md) are unchanged.

What has changed since the acceptances, verified on 2026-11-23:
- **The UI was rebuilt.** #94
  (merge `4e831f3`, 2026-11-06, 61 files) rebuilt the investigator workspace, and
  #103 (merge `94f1b3d`)
  added the 3D scene workspace. Since the M0–M3 merge `ca73868`,
  `components/rnd/forensics` and `app/rnd/forensics` have changed in 72 files
  (+4,642/−887).
- **The native runtime changed.** M0–M3 were accepted on native `f5ee5c5f…`. Later
  releases replaced it, among them `6b3729dc…` (F10.2, 2026-11-02), `a71091a7…`
  (F7.4, 2026-11-03) and `9df066ce…` (#108, activated 2026-11-10). The capsule was
  re-pinned on 2026-11-21 after an OS update. The live registry
  (`GET /api/forensics/analyzers`) reports implementation `9df066ce…` and
  environment `72dfaf1d…`, with 22 of 25 analyzers available.
- **The review cases are archived.** The workspace reset of 2026-11-07 moved every
  pre-reset case into archive `ws-20261107T155810Z-9ed0eeb8` (keep, no restore),
  including the M3 case `6de8ec4a`, the F7.2/F7.3 case `d217dc01` with receipts
  `da16be14` and `6744bcb0`, and the F14-B case `72f150c8`. The live app lists 5
  cases, all created on or after 2026-11-07.
- **The LEGO viewer runs differently.** `GET /api/forensics/research-scenes/lego-30k`
  reports qualification `UNQUALIFIED` and navigation disabled: "Research rendering
  is disabled until controlled deployment and explicit activation".
- **Unchanged:** the accepted analyzer methods. `jpeg_structure.py`,
  `pixel_domain.py`, `video_timing.py`, `video_inspection.py`,
  `visual_continuity.py`, `video_navigation.py` and `audio_navigation.py` have no
  commits since their acceptances.

| Acceptance | What the owner accepted | Changed since | Status on 2026-11-23 |
| --- | --- | --- | --- |
| F5 LEGO interactive viewer: an engineering and visual milestone, not F5 qualification | PR #12 `4818a9f` (implementation `5048d2f`) and PR #13 `8db8c3d` (`f041c62`); tree `02e09741`; build `NQ3aVBZU1DQ0AGe9OzpNI` | #103 3D scene workspace, #94 workspace, research rendering disabled after the reset | Fresh owner review needed. It cannot be reviewed as accepted while research rendering is off. |
| F6.1 `jpeg-structure/v1` | PR #14 `7fb1645` (retaining `064b846`) | Method file unchanged; `jpeg-workbench.tsx` 7 commits; native and environment | Fresh owner review needed |
| F14-A analyst workspace foundation | PR #15 `30f392a`; tree `10c5747c` | Rebuilt by #94; `forensics-workspace.tsx` 15 commits | Fresh owner review needed |
| F6.2 `pixel-domain/v1` | PR #16 `4a899d3`; build `7fCKL_G9002_uACtqmAjA` | Method unchanged; `pixel-workbench.tsx` 5 commits; native and environment | Fresh owner review needed |
| F7.1 `video-timing/v1` | PR #20 `1e6d577`; build `t-eVQ_0SzBI3xTflW3cq1` | Method unchanged; workbench 2 commits; native and environment | Fresh owner review needed |
| F7.2 `video-inspection/v1` | PR #22 `23228b1`; build `bU9-2axGVVtD-8d3dny1F`; case `d217dc01`, receipt `da16be14` | Method unchanged; workbench 2 commits; native and environment; case archived | Fresh owner review needed |
| F7.3 `visual-continuity/v1` | PR #24 `dbdf234`; deployed source `235e7e6`; build `cG6a4UKkwymopbHFLMrX9`; receipt `6744bcb0` | Method unchanged; workbench 1 commit; native and environment; receipt archived | Fresh owner review needed |
| M0–M3 investigator experience | Merge `ca73868` (tree `1c12a05c`); build `b1o6vcGrSBE8vLw1ijGtr`; native `f5ee5c5f`; case `6de8ec4a`, report `078a1d45`, archive `72601a53`; audible check on real speakers 2026-10-29; final HUMAN KEEP 2026-10-30 on engineering's recommendation | #55, #64, #69, #70, #72, #74 and #76 (issues #68, #75), #78, #91, #94, #102, #103; later natives and environment `72dfaf1d`; case archived. The statement above that the KEEP is unchanged after #55 is engineering's, not an owner re-review. | Fresh owner review needed, including the M3 §3 audible check, which its own rule repeats after any audio change |
| F14-B product (photo preview, ten-page report, export) | Nothing: never recorded | | NOT RECORDED |
| #107 F4 point-error fix | The owner's GO authorized the fix and its activation | | Execution authority, not an acceptance |

**Never owner-accepted:** F4 (its bounded engineering record is not an owner acceptance), F7.4, F8.1,
F10.1, F10.2, F13.1, F14-B, Guided Investigation (#72), Coverage-to-Inspection
(#78), the corpus native validation (#69) and Investigator Visualization (#70), the
#94 workspace, the #103 3D scene workspace, SYN-1 and SYN-1b, and F15.

A fresh review on the current build is prepared as a sheet that writes nothing
until the owner goes ahead: [OWNER_REVIEW_CURRENT.md](forensics/OWNER_REVIEW_CURRENT.md).
Its results are new acceptances with their own identities, never continuations of
the records above.

## Accepted baseline

The owner gave **HUMAN KEEP to the F5 LEGO interactive viewer**, after reviewing
all 286,285 Gaussians and SH3, orbit/navigation, hardware WebGL2, source-camera
selection, comparisons, diagnostics and provenance on Windows Chrome. The owner
reported approximately 106 FPS during that review. This is an owner observation,
not a controlled benchmark or a population performance claim.

The accepted implementations were merged with ordinary merge commits:

- PR #12:
  `4818a9f60f021194f8496f33575289e7a7ee2b53`, retaining implementation
  `5048d2f1c3e72cca599dc5c4d5bdcfe83240b259`.
- PR #13:
  `8db8c3d58cc4081bdca527349634332636c5852e`, retaining implementation
  `f041c621866737b091f10b3215330e4a91b5f1c5`.

The resulting main tree is `02e09741eafe0aea26cd6ed578eecdb4a8dd2c81`, exactly
the accepted combined source. The accepted F5 baseline used build `NQ3aVBZU1DQ0AGe9OzpNI` and the explicit
native Next 16.2.9 dependency exception; merging did not rebuild it. F6.1 was
subsequently activated separately, with its exact source/build evidence retained
in the controlled activation record. PRs #8–#11 remain separate.

The owner subsequently gave **HUMAN KEEP to F6.1 descriptive JPEG inspection**
and **HUMAN KEEP to the F14-A analyst workspace foundation**. These accept the
bounded instrument and interface, without establishing general forgery detection
or completing final F14 end-to-end acceptance. The shared interface is frozen as
the foundation for subsequent instruments.

The accepted stacked work was merged without squash or rebase:

- PR #14:
  `7fb164549fb9bba98d59aa320dea3b0036d62158`, retaining
  `064b84637fd5f50bb88bb31645831e0baf50dd44`.
- PR #15, retargeted to main:
  `30f392a3480c1a48e07710d010120272ee1f8d37`, retaining
  `070c5318dd86fa8e89ada099ebebf472e36b5616`.

Main's tree `10c5747c156c596f76963bb448251fe72e39c8fd` is exactly the accepted
combined source. These merges did not change the running DGX application.
F6.2 subsequently received **HUMAN KEEP** for descriptive native-component statistics,
directional difference energy, spatial autocorrelation and source-bound receipts/comparison.
PR #16 merged normally as
`4a899d346d3c0e3bec9e8ffbfb06ef768dd42362`, retaining head
`d567118b1ce722d404de0115bd22676c31746235`. Main tree
`d3a0b7722436b9a5c7b421c3e9dea5144d3d93f9` is exactly the accepted source.
The merge did not redeploy healthy build `7fCKL_G9002_uACtqmAjA`.
Manipulation, resampling and interpolation-kernel identification remain unimplemented/unqualified.

F7.1 subsequently received **HUMAN KEEP** for bounded descriptive timing/cadence,
not manipulation-detection qualification. Independent GPT-6 source review found
no substantive blocker. PR #20
merged normally as `1e6d577617049d6e6328148f0b53a48f30a3514a`, retaining head
`54cf6220d106fa9c15fa1b90eabcdddfcfb0e29e`. Main tree
`37710307c5f473697a5a4310d3dc9d2be9828190` exactly matches the accepted source.
The merge did not redeploy healthy build `t-eVQ_0SzBI3xTflW3cq1`.

F7.2 subsequently received **HUMAN KEEP** for bounded descriptive investigator
video-window inspection. GPT-6 independently found no substantive engineering or
scientific blocker within that scope. The owner confirmed the existing 269→270
frame inspection and matching receipt were usable. PR
#22 merged normally as
`23228b15e434fed6c0e0ca8c8f32a6f119132ef7`, retaining head
`9b5ab3121b0865f4fb84b24bd642d83f8314fece`. Its merge tree
`fcd20105b4fca27c4bc9f9198b2a54331cdb8493` exactly matches the reviewed source.
Parents are accepted main `1e6d577617049d6e6328148f0b53a48f30a3514a` and that
reviewed head; no squash or rebase. The merge did not redeploy accepted DGX build
`bU9-2axGVVtD-8d3dny1F`. Case `d217dc01-9e42-41f2-b4da-f64b3684bb54`,
receipt `da16be14-0349-40b2-8fe0-745c384e3ede`, existing exports, source/build
identities and historical evidence remain unchanged. This accepts the bounded
instrument and its usability, without manipulation-detection qualification.

F7.3 subsequently received **HUMAN KEEP** for bounded descriptive native-frame
component differences. GPT-6 independently reviewed the authoritative PR source
and found no substantive blocker; the owner confirmed that the deployed pair
inspection, measurements and matching receipt were usable. PR
#24 merged normally as
`dbdf234493cc5a26163cd3a84cea7f93efdc7bc7`, retaining reviewed head
`ccd30edec8cdc1081a945d2c1dc8cdcbe76bac93`. Its parents are accepted main
`83514de20cb496a2e5c0d5739ad026c9cbce5a47` and that exact head; merge tree
`75a9e6236e3a9ec151dbe69134af0cd06871e882` exactly matches the reviewed tree.
No squash, rebase or redeployment accompanied the merge. Deployed source
`235e7e6e966239c4bb4376fe5ac10642d660af67`, F7.3 build
`cG6a4UKkwymopbHFLMrX9`, prior F7.2 build `bU9-2axGVVtD-8d3dny1F`, receipts
and historical evidence remain retained. **F7.1–F7.3 are delivered, accepted
bounded descriptive capabilities, not qualified manipulation detectors.**

The authoritative scheduling tracker is #17.
Accepted F7.1 #19 is closed completed.
Accepted F7.2 #21 is closed completed.
Accepted F7.3 #23 is
closed completed following normal PR #24 merge. **F8.1 engineering #25 is
completed and normally merged in PR #26**,
merge `b599aa8fd1f3d17248b96772c5cb5b12ea3dadd4`, exact parents accepted main
`5bfbe538e030294c65f0a6e00df622bd4d49f876` and reviewed final head
`dc7b8ca2a3df8e6c3fa808792ff8a480ffa88fcb`, tree
`31434346af37434b49a85e6b27fc199ba6099f22` equal to the reviewed head tree.
This is engineering acceptance under the [continuous owner directive](forensics/CONTINUOUS_DELIVERY.md),
**not HUMAN KEEP**. Scientific status remains **NOT_DEMONSTRATED — PHYSICAL
REFERENCE COHORT MISSING**. No independent physical capture acquisition or
scientific qualification occurred. See the [actual delivery, review case and
verified export](forensics/F8_1_ENGINEERING_DELIVERY.md).

Deployed F8.1 source `0e5e51f6e3975d912d7c3c091f18b84c8a4b3b12`, tree
`ffe184c95da8681db2b44b530b9cc44e42660239`, build `ERNhRKF8tXiawr2wKnD-F`
remain distinct from documentation/merge identities; no redeployment for the
Git merge. Prior F7.3 slot B and earlier F7.2 archived build remain retained.
Final preservation proof `c03a76bfb5669ddb1c54412ceef766843a482efe4350b83ac41f1da9bddcfc7f`
checked all prior table/job/journal records and precisely authorized additions.

**F10.1 engineering #27 completed and normally merged in PR #28**: bounded `audio-inspection/v1`, governed native PCM/WAV, exact channel measurements, separate clocks, recorded comparison/refusal and verified export. See [delivery and investigator case](forensics/F10_1_ENGINEERING_DELIVERY.md). Deployed source `94b3c70e0a97be6e89281ca9ed60ca2ad8cbc9eb`, tree `c24992955172a8db3eebff70fe70fecf71a4879d`, build `xBewaBlztTd4O4zH4HMyy` remain distinct from Git closeout. No HUMAN KEEP or editing/authenticity qualification.

Normal F10.1 merge `7deda999082488cc02b69b1019519bafeafd9286` retains exact main/head parents `9d580534d438d6490799af152b4c15da61af1baf` / `f50e8f570961ae925c53fae6ecffaaaf7e09be6d`, tree `7d3def512887a84761051c715f9bdbc84b3e106b` equal to the reviewed final head. Git merge did not redeploy.

**F13.1 engineering #29 delivered in PR #30**: explicit supplied source/target declarations, immutable corrections, selected-file byte verification, recorded observations/comparison and verified export. See [actual delivery and review case](forensics/F13_1_ENGINEERING_DELIVERY.md). Deployed source `4be704a9d27853cee057cf2cf76ba5e19343ca3c`, tree `05acbb0e73be40f4555f616b51e49cde6da4caf7`, build `GO54qZlVOfpxhYhE2Gc4o`; unchanged native runtime and preserved F10.1 build. Engineering acceptance only, no HUMAN KEEP. Shared origin, external execution and authenticity remain UNKNOWN.

Normal F13.1 merge `3260a14cb5713f58e38a36888308c8dfa7404ca8` retains exact main/head parents `7bb76723a4b10c474b52fedce55de13963f5191f` / `2dc504891d15fa77188c69a7563137c4a2cf787d`, tree `97ff8d6fa4697503f59708279a2d1e86d65581ea` equal to final head. Git merge did not redeploy. Final preservation `56e2cac049f83fa77f2aedb5b73e65b14f3e9029f61709defebb67a28f58780c` retained every preexisting row within the existing review case and all recorded historical identities.

**F14-B engineering delivered in PR #32, issue #31**. The [actual end-to-end review case, source/build, verified report and preservation](forensics/F14_B_ENGINEERING_DELIVERY.md) are ready for owner acceptance; no HUMAN KEEP is inferred. One bounded implementation PR at a time;
normal engineering merges after focused native/build/workflow/preservation gates
and controlled CPU activation, without another routine approval cycle.
F14-B normal merge `f8d29e833e1fe9fe0d3fda39c3a2820e4eef4460` retains exact
main/head parents `10a0a71125088b1528cd9d6b73670584c8299abc` /
`5fb244b755fc5a9212bdb690b51276ac6d32d2f1`; merge tree
`9033d73fab7af3dd913d986b9736acd8fdaa1c82` equals reviewed head. Issue #31 is
engineering completed. No redeployment for merge; owner workflow acceptance remains pending.
F14-B product polish #33 / PR #34 passed focused engineering and one Next-only activation. [The revised review case](forensics/F14_B_PRODUCT_POLISH.md) has a governed JPEG preview and a separately versioned 10-page print with eight exact receipts and a verified archive. Original v1 reports/HTML/packages remain unchanged. Owner final product HUMAN KEEP remains pending.

Product-polish PR #34 merged normally as `0693ff73617a62cb9a89a3a55ba902e1035bdd67`, with main/head parents `accfc7e4865e2a127796e2bff2388673ae44c9d8` / `9095eb214a5a5a497fbc73a4d7934dacd57c3c12`; merge tree `4593ee1d8ff86a18544db3aeb2a5b75c8d5b2c9b` equals that head. #33 is engineering completed. The deployed `f5024fe0563b1765dd9990c2ebff7f577e086b9d` / `tHnY7hnQUVLsn_NwzNZDX` and historical evidence remain unchanged by Git closeout. Final product HUMAN KEEP remains pending.

F15 qualification execution and release decisions remain pending. The newly authorized preparation is documented above; no automatic campaign follows this review candidate.
F5 research #18
remains **DEFERRED**; historical scientific issues #194/#195 remain unchanged.

**F5 remains EXPERIMENTAL / UNQUALIFIED. AC5 and AC6 remain OPEN.** The viewer's
visual acceptance does not qualify physical geometry, intervention localization,
authenticity detection or general reliability. Historical failed and negative
results, including the retired bounded-v3/D2 work, remain unchanged. No additional
F5 research, training or qualification is scheduled by this roadmap.

## Current sequence and acceptance boundaries

| Phase | Capability and implementation status | Scientific acceptance still required |
| --- | --- | --- |
| F1–F3 | Operational evidence acquisition, immutable identity, pinned CPU observations, findings, receipts and export; existing five CPU analyzers | Retain the [bounded qualification](FORENSICS_QUALIFICATION.md); it does not certify arbitrary media or acquisition authenticity. The foundation is recorded together, not renumbered here. |
| F4 | Operational static camera/sparse geometry, frame selection and line/arc analysis | Retain the [bounded F4 qualification](FORENSICS_F4_QUALIFICATION.md), its abstentions and conditional claims; no general physical-scene guarantee. |
| F5 | Human-accepted LEGO reconstruction viewer and governed renderer; research instrumentation implemented | Experimental/unqualified; [AC5/AC6 and historical scientific limits](FORENSICS_F5.md) remain open. |
| F6 | Classical Image Forensics. F6.1 descriptive JPEG compression/structure inspection human accepted and merged; F6.2 bounded descriptive pixel-domain diagnostics human accepted and merged | Retain fixed controls, unsupported/refusal behavior and exact provenance. F6.2 controls and owner review accept descriptive measurements only. Remaining F6 inferences are unimplemented/unqualified. Double-compression or manipulation inference needs a separate justified calibration and is deferred. |
| F7 | Video and Temporal Forensics — F7.1 timing/cadence, F7.2 investigator timeline and F7.3 Visual Continuity Measurements delivered, HUMAN KEEP and normally merged | Bounded descriptive capabilities, not qualified manipulation detectors. Frame/timing differences do not establish editing, deleted frames, AI generation, camera motion reconstruction or authenticity. Further temporal inference needs separately justified domains and controls. |
| F8 | Sensor and Device Analysis — F8.1 engineering delivered/merged in PR #26; [implementation contract](forensics/F8_1_CAPTURE_RESIDUAL_METHOD.md) | NOT_DEMONSTRATED — PHYSICAL REFERENCE COHORT MISSING. Engineering controls and demonstrations do not establish sensor repeatability, PRNU or device attribution. |
| F9 | Synthetic Media Analysis — science-dependent attribution deferred | Declare source domains, model/version coverage, independent controls and uncertainty; no universal real/fake score follows from a model output. |
| F10 | Audio and Cross-Modal Forensics — F10.1 engineering delivered in PR #28; bounded native PCM inspection, governed WAV, comparison and receipt/export. F10.2 `audio-window-inspection/v1`: exact PCM WAV windows beyond F10.1's 60-second prefix ([method](forensics/F10_2_AUDIO_WINDOW_METHOD.md)) | Descriptive sample/window measurements only. Digital endpoints, levels, steps and packet PTS differences do not establish physical clipping, editing, speaker identity, cloning, authenticity or captured A/V synchronization. |
| F11 | Physical Consistency — new claims deferred pending physical ground truth | Specify observable physical quantities and domains with independent reference evidence; do not revive withdrawn F5 geometry claims by relabeling them. |
| F12 | Anti-Forensics and Evasion Analysis — qualification deferred pending threat model/qualified target | Agree bounded transformations, known lineage, threatened claims and countercontrols; an evasion result is scoped to the tested instrument. |
| F13 | Attribution and Transformation Lineage — F13.1 supplied lineage delivered in PR #30; [bounded contract](forensics/F13_1_KNOWN_LINEAGE_METHOD.md) | Define reference populations, competing explanations, lineage evidence and uncertainty before attribution acceptance. |
| F14 | Unified Analyst Workstation and UI/UX — F14-A human accepted; [F14-B engineering acceptance candidate](forensics/F14_B_ENGINEERING_DELIVERY.md), PR #32, source-bound case report/export and actual multi-media workflow delivered | Complete owner workflow acceptance remains pending. [Product polish #34](forensics/F14_B_PRODUCT_POLISH.md) adds a source-bound governed JPEG preview and 10-page concise print; full canonical provenance remains in the archive and original v1 reports remain readable. The investigator experience M0–M3 (see above) is engineering integrated, deployed and owner accepted (HUMAN KEEP 2026-10-30). No authenticity or scientific qualification follows. |
| F15 | [Acceptance and release-boundary preparation](forensics/F15_ACCEPTANCE_PLAN.md) complete, #35; frozen existing source/build; proposed corpus/pilot and nonblocking F7.3 print item | Execution/release NOT_RUN. Owner HUMAN KEEP not recorded. Supervised evaluation, case-dependent beta, clean installation and wider release have separate GO/NO-GO gates; no unsupported scientific claims or automatic campaign. |

The authorized F10.1, F13.1, F14-B and M0–M3 engineering sequence is complete.
F15 documentation and planning are recorded above. Qualification execution, release and other scientific phase goals require
their applicable material scope decision and missing prerequisites. Accepted F7.2 adds bounded later ordinal windows, source-relative
observed timing and separately identified display stills inside the existing
workspace. Selection counts actual decoder outputs from source start; metadata
declarations and unavailable clocks do not become verified frame positions. See
[the frozen method/domain](forensics/F7_2_VIDEO_INSPECTION_METHOD.md). Historical
F7.1/F7.2 reports and limits remain unchanged. F7.3 is accepted within the
bounded implementation below. F8.1 engineering is delivered under the continuous directive; scientific
qualification remains unresolved. Forensics execution remains DGX-only; no RTX 5090 Forensics provisioning
is planned.

## F7.3: Visual Continuity Measurements

**HUMAN KEEP / NORMALLY MERGED IN PR #24.** Dedicated completed issue
#23, linked to roadmap
#17. The owner accepted
the proposal frozen in `83514de20cb496a2e5c0d5739ad026c9cbce5a47` and authorized
focused DGX CPU validation and one gated F7.3 activation. That work and the
subsequent independent source review and owner visual acceptance are complete.
The merge identities are recorded above; no further activation is authorized by
this status update. The scientific definitions below are unchanged. See
[the implementation contract](forensics/F7_3_VISUAL_CONTINUITY_METHOD.md).

Validated implementation and the single controlled DGX activation use
`235e7e6e966239c4bb4376fe5ac10642d660af67`, tree
`b69f556696637483135b215731ecdea744f78ef1`, build
`cG6a4UKkwymopbHFLMrX9` in slot B. The accepted F7.2 slot A build remains
preserved. Later documentation-only commits do not advance the deployed source,
capsule or admission identities.

Review `http://127.0.0.1:3001/rnd/forensics`, existing case
`d217dc01-9e42-41f2-b4da-f64b3684bb54`, `long-cfr.mkv`, Analyze → F7.3,
recorded receipt `6744bcb0-03fa-48e5-b7a6-66b347213e5b`, pair 269→270.
Gray 96×64: N=6144, C=636, S=55364, maximum=219; exact C/N=53/512 and
S/N=13841/1536. The retained window is 269–276, seven adjacent pairs; other
frames remain uninspected. No new Run is needed for review.

Focused DGX validation passed 27 Python and 58 Node tests, static checks, nine
isolated native controls, the complete production build and the actual
1920×1080 investigator workflow. One canonical CPU job and source-inclusive
export were created; offline verification checked 35 files with no originals
omitted. Final preservation proof SHA-256:
`34d245253eff5786d7048c69effb61fe77573f0b3a92aabf061f90acb9a37eef`.
Exact source/native/receipt/export identities and preserved wrapper refusals are
recorded in PR #24. These are retained validation results, not checks repeated
for the Git merge. Runtime work remains stopped after bounded human acceptance.

Method `visual-continuity/v1`: a CPU derived analysis of one complete,
sealed F7.2 inspection receipt in the same case. Reuse its retained native frames
and governed PNGs; do not decode or seek again, change the accepted F7.2 method,
or rewrite historical receipts.

For each consecutive decoder-output ordinal pair, record both native artifact
identities and full-native-byte equality. Initially measure only 8-bit native
gray, RGB(A) and YUV layouts already retained by F7.2. Define each component
separately, with its own actual sample dimensions/count, including subsampled
chroma and alpha; never combine components or label red as luminance. Reuse the
existing native layout definitions, but define/test this component extraction
separately without changing F6.2's accepted component measurements.

For component samples `a[i]`, `b[i]` at identical coordinates, retain exact integer
counts/sums and rational results:

| Observation | Frozen definition |
| --- | --- |
| Changed-sample fraction | `C/N`, where `C = count(a[i] != b[i])` |
| Mean absolute code-value difference | `S/N`, where `S = sum(abs(b[i] - a[i]))` |
| Maximum absolute code-value difference | `max(abs(b[i] - a[i]))` |

These are native code-value measurements, not physical brightness, perceptual
similarity or a continuity verdict. No threshold, automatic ranking, alarm,
combined score, registration, optical flow, motion compensation or heatmap is
provided. Static scenes, lighting, movement and compression can change these
values without establishing a cause.

Keep the existing 2–16-frame window (at most 15 adjacent pairs), source/stream/
layout identities and 128 MiB aggregate native-byte bound. Preserve 2 GiB RAM,
256 MiB scratch, one thread and 120 seconds; resource exhaustion refuses rather
than increasing limits. Higher-bit native data is explicitly NOT_APPLICABLE,
without an 8-bit conversion. Missing/substituted artifacts, incompatible layouts,
wrong receipt/case/source or nonadjacent ordering refuse the analysis. Do not
bridge separate windows or absent frames. Report inspected and outside coverage.

Preserve raw PTS, best-effort timing, DTS, source-relative time and UNKNOWN capture
time from F7.2. Missing, repeated or decreasing timestamps do not reorder the
native pairs or invent elapsed time; v1 does not calculate change per second.

Extend only the existing sealed-receipt derived-input/admission pattern for this
analyzer and use the existing CPU Runner, sandbox, cancellation, derivation,
receipt and offline-export owners. No generic input-permission expansion or new
execution framework. Within F14-A/F7.2, add a pair table/ordinal plot and select
one pair to show its two existing PNG derivatives side by side, exact component
values, native/display identities, timing, coverage and receipt/provenance/export.
The browser does not parse the original video or measure the PNGs.

Freeze deterministic controls and expectations before implementation
validation: identical arrays (`C=S=max=0`); unclipped uniform `+k`, with `k != 0`,
(`C=N`, `S=N*abs(k)`, `max=abs(k)`); one changed sample of nonzero magnitude `d`
(`C=1`, `S=max=abs(d)`); isolated RGB/chroma/alpha changes, including odd-sized
subsampled planes; and a translated pattern with explicitly known differences.
Include missing/repeated PTS, incompatible/higher-bit layouts, reordered or
substituted artifacts and a later pair from the existing 384-frame recording.
Channel-only controls must leave unrelated components at zero without claiming
the whole image is unchanged. No threshold fitting or causal interpretation.

Completed acceptance gates: focused exact-arithmetic, native CPU/refusal/
cancellation checks; exact source/receipt/export and preservation checks;
complete production build; one controlled activation; the 1920×1080 paired-frame
workflow; independent GPT-6 review; and owner visual HUMAN KEEP. Historical
failures remain preserved. Editing, deleted frames, AI generation, camera motion
reconstruction and authenticity remain UNKNOWN. No additional runtime operation
is scheduled by the merge.

## F8.1 proposal: controlled capture residual repeatability

**PROPOSAL APPROVED FOR BOUNDED ENGINEERING.** Dedicated
issue #25.
[The proposed first-slice contract](forensics/F8_1_CAPTURE_RESIDUAL_REPEATABILITY_PROPOSAL.md)
inventories the existing F1–F3/F6 observations and recommends one separately
versioned `capture-residual-repeatability/v1` instrument: a fixed 3×3 spatial
residual, exact coordinate-wise cross-capture covariance and half centered
paired-difference energy on two retained native 8-bit gray/Y JPEG components.
This adds a cross-capture observation beyond existing within-image statistics
and ordinary adjacent-frame differences. It does not isolate sensor PRNU or
identify a camera.

The proposed domain requires exact complete F6.1/F6.2 parent bindings, documented
independent physical captures, fixed coordinates, visible coverage and the
existing CPU/receipt/export owners. F6.2 retains raw bytes but no display PNG;
the [implementation contract](forensics/F8_1_CAPTURE_RESIDUAL_METHOD.md) defines
the closed parent resolver and separate governed display derivative.
The independently documented physical-camera cohort is a **missing
scientific dependency**, not evidence that existing synthetic fixtures provide.
The prospective controls and stopping conditions are specified in the proposal;
no captures, downloads, training or GPU work are authorized. The subsequent
owner directive permits engineering with clearly labelled controlled inputs and
one gated CPU activation. True sensor-native characterization and PRNU reference
attribution remain deferred. Engineering acceptance must not be called HUMAN
KEEP without an owner decision.

## Interface direction

Use the accepted F5 interface as the visual and interaction baseline: consistent
investigation navigation, exact evidence/provenance identities, compact controls,
useful large visualizations, original/derived comparisons and visible status and
uncertainty at 1920×1080. Add each analyzer within the existing case/job/receipt
architecture. F14-A replaces the stacked page with the common investigation
rail, task workspace and contextual inspector. This foundation does not claim
completion of the full F14 acceptance milestone.

## Historical planning conflict

The owner identifies the September 30 research proposal as using a different
F6–F10 grouping, including owned geometry and CUDA research. That proposal remains
historical planning. The sequence above is the owner's current product capability
roadmap; the old grouping is not an instruction to substitute geometry/CUDA work
for Classical Image Forensics. Existing qualification records, phase identities,
receipts and scientific outcomes are preserved, rather than rewritten to fit a
new sequence.

Material open decisions concern each future instrument's supported scientific
claim, control corpus and human acceptance. They do not authorize an audit cycle,
a replacement execution framework or work beyond the owner's continuous delivery
scope. F5 remains EXPERIMENTAL / UNQUALIFIED; issue #18 remains DEFERRED.
