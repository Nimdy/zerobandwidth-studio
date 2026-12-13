# F7.3 Visual Continuity Measurements

`visual-continuity/v1` implements the bounded proposal accepted from roadmap
commit `83514de20cb496a2e5c0d5739ad026c9cbce5a47`. Work is tracked in
issue #23, under
roadmap #17.
The implementation and one gated DGX activation are complete. Independent GPT-6
review found no substantive source-level blocker, and the owner confirmed
**HUMAN KEEP for bounded descriptive F7.3** on 2026-10-27. This is acceptance of
the instrument, not manipulation-detection qualification. F5 remains
EXPERIMENTAL / UNQUALIFIED and #18 remains DEFERRED.

## Accepted implementation and retained evidence

PR #24 merged normally as
`dbdf234493cc5a26163cd3a84cea7f93efdc7bc7`, with parents
`83514de20cb496a2e5c0d5739ad026c9cbce5a47` and reviewed final head
`ccd30edec8cdc1081a945d2c1dc8cdcbe76bac93`. Merge tree
`75a9e6236e3a9ec151dbe69134af0cd06871e882` exactly matches the reviewed tree.
No squash, rebase or redeployment accompanied the merge.
The validated implementation and deployed source remain
`235e7e6e966239c4bb4376fe5ac10642d660af67`, build
`cG6a4UKkwymopbHFLMrX9`. Subsequent documentation-only commits do not change
the reviewed runtime source closure, capsule or source admission. Previous
compatible F7.2 build `bU9-2axGVVtD-8d3dny1F` remains preserved.

At `http://127.0.0.1:3001/rnd/forensics`, select existing case
`d217dc01-9e42-41f2-b4da-f64b3684bb54`, `long-cfr.mkv`, F7.3, recorded receipt
`6744bcb0-03fa-48e5-b7a6-66b347213e5b`. Pair 269→270 is gray 96×64:
N=6144, C=636, S=55364, maximum=219, C/N=53/512, S/N=13841/1536. Inspect the
numbered stills, exact identities/timing and next pair 270→271; no new Run is
required. Coverage is limited to the retained 269–276 window.

Receipt SHA-256:
`6e577052597d569d569f00f64f60fad1a0214bb7feb050b38a369e4c90e5c98c`.
Existing source-inclusive export `514953c6-6aa2-4515-b948-cf5117d55b00` verified
35 files with no originals omitted; archive SHA-256:
`4ce9e9b7299c184003492a025d42ae22d235de1b71738c62bee29fbaf90883e0`.
The final preservation proof SHA-256 is
`34d245253eff5786d7048c69effb61fe77573f0b3a92aabf061f90acb9a37eef`.

The first canonical test-proxy request was refused before admission. Its
duplicate-Origin construction and wrong expected HTTP status were corrected
only in the separately retained browser wrapper, with offline wire and actual
source-guard controls. The application origin guard remained unchanged. One
canonical CPU job and one export succeeded; the earlier refusal created no job.
Preserve those refusals and all historical evidence. Human acceptance is complete;
no further F7.3 runtime operation is scheduled. F7.1–F7.3 are delivered bounded
descriptive capabilities, not qualified manipulation detectors.

## Input authority and preservation

Select exactly one complete, sealed `video-inspection/v1` receipt in the same
case. Preserve its original specification, source artifact, requested/actual
selection, output ordinals, PTS, best-effort timestamps, packet DTS, source-relative
timing, clock limitations and UNKNOWN inferences. F7.1/F7.2 contracts and readers
remain unchanged. Neither timestamps nor display names reorder native frames.

The new experiment freezes the exact canonical material strings and SHA-256s of
the parent receipt and specification, their IDs and source evidence ID, and all
parent output artifacts. These strings retain the original JavaScript canonical
bytes; native verification hashes those bytes without reconstructing floating
point resource observations through another serializer.

The closed input list contains, in order, the parent report, its 2–16 ordered
native frames, its ordered governed PNGs, and the remaining outputs in their
original receipt order. Each exact artifact occurs once. Only this analyzer has
these four input roles. Admission, prelaunch, sealing, readback and export rejoin
the exact complete parent. Cross-case, wrong-receipt, wrong-frame, reordered,
missing, substituted or nonadjacent input refuses. Separate windows never bridge.

The existing CPU Runner grants the measurement child only its generated input
configuration, the retained parent report and ordered retained raw-frame files.
The encoded original, PNGs and support files are outside that child read scope.
There is one owned stdlib-only measurement command and no FFmpeg/FFprobe command.
No decode, seek, media acquisition or preview conversion occurs in F7.3.

## Exact component observations

For samples `a[i]` and `b[i]` at matching coordinates in an adjacent ordinal pair:

| Field | Definition |
| --- | --- |
| `sampleCount` (`N`) | Actual component width × height |
| `changedSampleCount` (`C`) | Count of unequal sample code values |
| `sumAbsoluteDifference` (`S`) | Exact decimal integer sum of `abs(b[i]-a[i])` |
| Changed-sample fraction | Exact reduced rational `C/N` |
| Mean absolute difference | Exact reduced rational `S/N` |
| Maximum absolute difference | Maximum integer absolute sample difference |

Supported native formats are 8-bit `gray`, `rgb24`, `rgba`, `yuv420p`, `yuv422p`,
`yuv444p` and their `yuvj` counterparts. Components are independently identified
as gray, R/G/B/A or Y/U/V. Packed channels use their own offsets and stride;
planar chroma uses its actual dimensions, including ceiling division for odd
widths/heights. Alpha is measured separately. Red is never labelled luminance.
Higher-bit native formats are NOT_APPLICABLE, with no conversion or fabricated
measurements; the original inspection and display stills remain inspectable.

Every pair records both native SHA-256s, ordinals and full-native-byte equality.
The report preserves the full parent inspection and explicitly records selected,
adjacent and measured counts, no bridging and uninspected outside coverage.
Missing, repeated or decreasing timestamps remain as recorded. No change per
second is calculated, and capture time and decode order remain UNKNOWN.

These observations describe native code-value differences. They do not establish
editing, inserted/deleted frames, AI generation, camera motion reconstruction,
tampering or authenticity. Lighting, ordinary motion and compression can change
the values. There is no threshold, ranking, combined score, registration, flow,
motion compensation or heatmap.

## Bounds, presentation and export

The existing window is 2–16 frames and at most 15 pairs. Native data is bounded
to 128 MiB aggregate, dimensions 16–4096 and 4,194,304 pixels per frame. The
registered complete retained-input closure is at most 256 MiB and 64 outputs.
The existing CPU profile remains 2 GiB RAM, 256 MiB scratch, one thread and
120 seconds, with Landlock/seccomp/cgroup isolation, denied network and ordinary
cancellation/settlement. Exhaustion refuses rather than increasing limits.

The existing analyst workspace selects a sealed F7.2 parent, then displays the
chosen pair's existing governed PNGs side by side, exact per-component totals and
ratios, native/display identities, timing and visible coverage. Display stills
are derivatives; the browser neither parses original video nor measures PNGs.
The ordinal plot presents separate component C/N values on a fixed 0–1 axis.
Opening the recorded parent receipt deliberately changes the provenance inspector;
the continuity analysis remains selected until its own receipt is reopened.

Existing case, derivation, receipt and export owners retain the complete ancestor
closure. The offline verifier checks the embedded parent seal, original frozen
specification, ordered artifact closure and retained report joins without
decoding media. Integrity is relative to the exported package and independently
retained archive SHA; it is not acquisition authentication, trusted time, a
causal finding or a legal chain-of-custody claim.

## Focused controls and review gate

Fixed numerical controls cover identical samples, uniform nonzero changes, one
changed sample, a known translated pattern, isolated RGB/chroma/alpha changes,
odd-sized subsampling, unsupported higher bit depths and unavailable/repeated
timing. Parent/case/frame/order substitution and wrong command/source identities
must refuse. Synthetic arithmetic controls are distinct from native execution
on the already retained later frames of the controlled recording.

Completed native validation used only an isolated DGX copy and existing retained
F7.2 parents, with actual CPU Runner/isolation, cancellation, receipt/export and
preservation checks. The complete proposed deployment closure passed a native
production build with no unresolved module warnings and a genuine isolated
1920×1080 browser-load gate before the single controlled activation. The actual
review case, pair, measurements, source/build and evidence identities are retained
in PR #24. Independent GPT-6 review and owner visual HUMAN KEEP are complete;
the normal merge identities appear above. No further native validation or
activation is scheduled by this acceptance record.
