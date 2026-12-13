# Forensics Lab delivery qualification — 2026-09-30

The bounded F1–F3 chain passed on the DGX Spark: opaque acquisition → immutable
identity → governed CPU analysis → verified artifact adoption → sealed receipt
→ offline-verifiable export. This record describes the tested implementation and
fixture scope. It is not a qualification of arbitrary media, every supported
codec, or the whole Cockpit installation. See [Forensics Lab](FORENSICS_LAB.md)
for the operating contract and [service instructions](../forensics-server/README.md)
for the isolated qualification commands.

The browser workflow, final repository gates and final HTTP rerun passed. The
HTTP record below follows the last code change and deployment, including the
optional service-state-directory socket configuration regression. Browser
evidence is identified separately because it used the preceding UI build.

## Recorded deployment and identities

Qualification used Spark Linux/arm64, NVIDIA GB10, Node `v22.22.2`, and the serving
checkout `/home/user/work/zb-studio/ai-cockpit`. The local tunnel was
`http://127.0.0.1:3001`. The application receipt recorded build ID
`hF2rdGOPjqWABmG6faqVb` and served revision
`f1c62d5a+dirty 2026-09-30T20:08:24Z`. This was a deployed working tree, not a
published release or externally signed source revision.

All thirteen receipts in the final live case bind these exact identities:

| Identity | SHA-256 |
| --- | --- |
| Analyzer implementation | `a1695914abce09cce5ed8a006f4191e67a7003afa0b5035110efdda0c0016224` |
| Installed tool/dependency environment | `a327b639e8af94c7cee35503542c711c9d43779522bc8eebb73c00c538429606` |
| Application acquisition context | `dc547e35efa85bb9629219009871898bdb154b3c8207eecb67580621fdceefae` |

Reference tools were FFmpeg/FFprobe `6.1.1-3ubuntu5`, ExifTool `13.59`, and
the official C2PA C API `0.91.1`. Receipts preserve actual executable hashes,
version output, parameter values, command arguments with explicit source/output
aliases, and the environment identity. The capsule is specific to this
installation; its hash is not a promise of identical results on another host.

## Changed-file inventory

| Area | Files and responsibility |
| --- | --- |
| Application, routes and UI | `app/rnd/forensics/`, `app/api/forensics/`, `components/rnd/forensics/`, R&D layout/navigation, command palette and System page: case/evidence inspection, receipts, Compare, export and service controls |
| Forensic foundation | `lib/forensics/`: runtime contracts, canonical hashes, storage/journal/recovery, ledger, build identity, registry/client, execution/adoption, comparison, HTTP boundaries and export |
| Existing owners | `lib/server/sqlite.ts`, `lib/projects/{gpu-busy,gpu-job-store,model-residency,planner-residency,queue-admin,render-job-server}.ts`, `lib/system/services.ts`: reuse the shared writer, worker, residency guardian, reservation and service governance |
| Service and verifier | `forensics-server/`: pinned CPU tools, closed protocol, sandbox, analyzers, metadata comparisons, C2PA adapter and explicit provisioning; `scripts/verify-forensic-bundle.py`: standalone bounded verifier |
| Fixtures and tests | `tests/fixtures/forensics/`, `tests/forensic-*.test.mjs`, `tests/forensics-*.test.mjs`, `tests/live/api-forensics.test.mjs`, service qualification probes and fixture generators; isolated setup plus existing deletion/control registries |
| Documentation and recovery classification | `CONTEXT.md`, the Forensics docs/service README, `lib/recovery/public-alpha-route-mutation-manifest.json`, and `scripts/reset-recovery-baseline.mjs`: domain/operation descriptions and explicit preservation/classification of forensic records |

This groups the delivery rather than duplicating its full file list. The delivery
commit's `git show --stat` / `git show --name-only` is the precise changed-file
inventory. No private runtime evidence, databases, tool capsules or exports are
part of that inventory.

## Repository checks

The final repository run is `/tmp/forensics-npm-test-final.log`:
**7,366 passed, 0 failed, 0 skipped**, in 249.48 seconds. This includes the
Python protocol, lifecycle, native-layout and metadata comparison regressions
through [the Python test adapter](../tests/forensics-python-service.test.mjs),
and the final optional-state-directory socket precedence regression.

| Check | Recorded result / local log |
| --- | --- |
| `npm test` | 7,366/7,366; `/tmp/forensics-npm-test-final.log` |
| Bare `npx tsc --noEmit` | Passed; `/tmp/forensics-typecheck-final.log` |
| `npm run build` | Next production compilation, typechecking and route generation passed; `/tmp/forensics-build-final.log` |
| `node scripts/scan-ui-controls.mjs` | Completed; 1,714 controls inventoried; `/tmp/forensics-scan-ui-final.log` |
| `node scripts/scan-module-reachability.mjs` | Completed; six existing non-forensic modules reported without production importers; `/tmp/forensics-scan-reachability-final.log` |
| `node scripts/scan-comfy-submitters.mjs` | Existing two Comfy submitters and one trainer spawn/launch owner; no forensic submitter; `/tmp/forensics-scan-submitters-final.log` |
| `node scripts/scan-test-skips.mjs` | No skipped tests; `/tmp/forensics-scan-skips-final.log` |
| `node scripts/scan-ui-api-calls.mjs` | 443/443 request alternatives resolve; no unresolved URL/method; `/tmp/forensics-scan-api-final.log` |
| `node scripts/hash-workflow-package.mjs verify` | Passed; `/tmp/forensics-package-hashes-final.log` |
| `npm run ci:db-smoke` | Isolated empty-database smoke passed; `/tmp/forensics-db-smoke-final.log` |
| Shell/Python syntax, runtime compatibility and `git diff --check` | 31 shell files and 120 Python files passed; runtime passed; `/tmp/forensics-shell-final.log`, `/tmp/forensics-python-final.log`, `/tmp/forensics-runtime-final.log`; whitespace checked again after documentation |
| `npm run trace:controls` | Diagnostic completed: nine controls and nine resource kinds, zero reported gaps; `/tmp/forensics-controls-final.log` |

The control tracer still describes existing generation behavior, including the
retired shot-camera control that blocks keyframe lanes and enum values that
produce the same effect on a particular surface. Its completion is not a claim
that every generation control has distinct visual behavior. The reachability
scanner's six reported modules are character qualification/review/adoption
modules; this delivery did not erase those findings.

## Isolated guard and recovery evidence

[Foundation tests](../tests/forensics-foundation.test.mjs) use isolated database,
project, ingredient and forensic roots. They exercise opaque corrupt/spoofed and
zero-byte intake, bounded/hung streams, distinct acquisitions of duplicate bytes,
read-only GET behavior, active-receiver recovery refusal, and actual child-process
exits during receiving and hard-link installation. Recovery accepts only the
proven two-name installation inode; an extra hard link remains unresolved.
Post-acquisition mutation, symlinks, changed files during streaming and manifest
hash mismatches refuse. Receipt sealing validates all output lineage and commits
the terminal attempt and receipt together. Conflicting immutable writes and a
weakened SQLite durability setting refuse.

Offline verification tests run the standalone Python verifier against actual
archives. They cover included/omitted originals, exact canonical float/Unicode
bytes, altered members, rehashed but inconsistent lineage, duplicate/unsafe
members, archive extensions/trailing bytes and an oversized physical archive.
They do not simulate physical power loss or a host that lies about `fsync`.

[Worker tests](../tests/forensic-worker.test.mjs) reach atomic/idempotent admission,
sticky guardian refusal, queue and running cancellation, lost acknowledgements,
stale worker generations, bad output hashes, and unresolved process holds. Three
deliberate mutations removing claim, resource and isolation checks each reached
the intended failing assertion; `/tmp/forensic-worker-guard-proof/result.json`
records all three. A malformed durable launch previously released the hold;
the red/green proof remains in `/tmp/forensics-malformed-launch-{red,green}.log`.
The corrected behavior retains uncertainty and does not authorize a successor.

The Lab deletion regression also exposed a test scheduling race: its 80 ms delay
could release a proxy before the purge rechecked its manifest. The production
guard correctly refused the change. The test now waits for writer registration
and manifest acceptance. A delayed-admission reproduction passes, while a
process-local mutation removing the real wait and second sweep still fails.
The production deletion guard was preserved.

Actual Spark sandbox qualification exercised Landlock ABI 8, seccomp, a 32-task /
2 GiB systemd cgroup and one-CPU affinity. The final live receipt records all
21 enforcement checks as true, including denied reads outside the allowed files,
original writes/chmod, symlinks/hardlinks/rename, IPv4/IPv6/Unix sockets, process
forks and GPU access; file/RAM/task limits and the kernel task-limit counter were
also exercised. One CPU does not mean one kernel task: FFmpeg's internal threads
remain bounded by the cgroup.

Additional staged probes in `/tmp/forensics-qualification/` recorded:

- `final-guard-mutants.json`: filesystem, network/process, CPU-affinity, file-budget
  and RAM-budget guard removals were all caught.
- `final-lifecycle.json`: exact live cancellation, idempotent replay, daemon death
  killing its parser, restart retaining uncertainty without relaunch, cancellation
  tombstones, and a real wall-clock timeout all passed.
- `final-native.json` and `final-reference.json`: native 10-bit identity/cadence
  and all five reference analyzers passed in the staged runtime.

Those staged records carry their own earlier implementation/environment hashes.
They are not relabeled as final-build receipts. The final live chain below repeats
the registered analysis and records the final environment's isolation proof.

## Live HTTP chain and measured media

[The live HTTP test](../tests/live/api-forensics.test.mjs) passed **1/1 with zero
skips** in 32.21 seconds, starting with the shared owner idle and making all
application data writes through Cockpit routes. Log:
`/tmp/forensics-live-http-final.log`. Retained case:
`e97d7b85-b188-474e-a932-146d863be631`. The local record is
`/tmp/forensics-live-qualification-lIwEkK/qualification.json`.

It contains seven acquisition identities and thirteen receipts: eleven successful
analyses, one deliberately corrupt-input failure, and one cancelled admission.
The cancellation settled during preparation without starting an analyzer; its
receipt records the cancellation and asserts no media result.

| Probe | Observed result |
| --- | --- |
| Duplicate JPEG acquisition | Equal bytes/hash, distinct evidence IDs; intake started no analyzer |
| Generic original download | Refused with HTTP 403 |
| Container and metadata | Registered inspection completed; parser output and derived report adopted |
| Unsigned JPEG | C2PA manifest absent; no synthesis conclusion |
| Official signed C2PA fixture | Manifest present; binding/signature/timestamp validation valid; signer trust and fresh revocation unknown |
| Signed fixture with one outer image-data byte changed | Binding invalid while claim signature remained valid; the axes stayed separate |
| Native JPEG plus repeated measurement | Native raw and display-proxy identities separate; repeated native/proxy hashes and findings equal |
| Same source, different analyzer | Compare retained equal inputs and reported different specifications |
| 10-bit variable-cadence fixture | `yuv420p10le`, PTS `0,512,1536,2048,4096`, time base `1/12288`; first three native frame hashes equal, fourth different |
| Same video, ordinals `[0,1,2,3,4]` versus `[0,4]` | Compare reported changed parameters/preprocessing; sparse endpoints did not claim intervening cadence |
| PNG declared/named JPEG | Bytes acquired unchanged; container inspection observed PNG |
| Corrupt bytes | Acquisition succeeded; bounded parser failed with a sealed failure record |
| Executable/path-like analyzer parameter | Refused with HTTP 400 |
| Notes, supersession and explicit recovery | HTTP writes succeeded; prior notes retained |
| Export with and without originals | Both standalone verifications passed; altered bundles failed |

The first live run is deliberately retained: case
`7bca3f7f-e60a-44c7-a075-c49198d9fba2`, failed native-JPEG receipt
`52a8a888-82a8-47cc-b03b-0ada79b2acf2`, local record
`/tmp/forensics-live-qualification-xhJWFQ/qualification.json`. It refused
`yuvj444p` as unsupported. Adding explicit native full-range 4:4:4 and 4:2:2
layouts corrected that gap without converting native analysis to RGB8.
Actual-tool reruns passed native extraction and measurement for `yuvj444p`,
`yuvj422p` and `rgb24`; odd-width chroma rounding is covered by the layout
regression. See `/tmp/forensics-qualification/still-actual-green.json` and
`jpeg-actual-green.json`. The original failed receipt was not rewritten.

The narrow EXIF/XMP disagreement helper also ran against actual pinned ExifTool
output on two synthetic JPEG copies. Camera model and orientation disagreements
were reported. `2026-10-01 01:00:00.125 +02:00` and
`2026-09-30 23:00:00.125Z` agreed; changing the latter to `23:00:02.625Z`
reported an exact `5/2` second difference. Unknown zones and differences below
the coarser declared precision are not classified as contradictions. The Spark
report is `/tmp/zerobandwidth-forensics-qualification/metadata-semantic-aecf0592-b6be-41e6-a108-fbcffbc82399/result.json`,
SHA-256 `b197fe30bc70b40125fe881e68da8b3b2a4968bd75d63dce353fedd9bd62a696`.
The source fixture remained unchanged.

## Browser and visual verification

Real React controls selected earlier qualified case
`2715d9c2-ba86-4e6b-b137-717f0a7bcf6b`, opened its receipts, compared the repeated
measurements and created an export. This used build `BpmBqgLHX19nGJ-Igcvc6`,
before the final socket-configuration fix; the UI code did not change in that
fix. The Compare view reported the same inputs and same configuration.
`/tmp/forensics-browser-final.json` records no JavaScript exceptions. The downloaded browser export
`cb723f45-461b-42ca-ae72-0f5d24011f76` has SHA-256
`6e49af636b56fd1c849714c7581f161b4dd31e539060ec7e55cb331a396b3f64`;
standalone verification passed for 14 files and measurement receipt
`eb570949-63a9-4e82-b98b-f910cdce378a`, canonical hash
`f473ceecced008c52966c6b2d027676d9794785bfce48c0769b5f76aaaf593a7`.
This is separate from the final HTTP case's exports below. The local archive is
`/tmp/forensics-browser-downloads/forensics-cb723f45-461b-42ca-ae72-0f5d24011f76.tar`.

The original browser-created case `3c8f5cf7-4cef-4c54-b5da-86d957ed5edb` also
ran the **Run inspection** control to completion, producing succeeded container
receipt `3498161a-e144-4feb-9848-c9f07fd38980`; see
`/tmp/forensics-browser-inspection.json`. This complements the HTTP admission
tests with the visible control path.

The qualified case, Compare, receipt and Generation Runs navigation screenshots
were opened. At the checked 1700-pixel desktop viewport the Generation navigation
had no horizontal overflow. The derived proxy was downloaded through the artifact
API and opened as `/tmp/forensics-live-native-proxy.png`; it showed the expected
tiny colored synthetic fixture. The final case's VFR display proxies for ordinals
0, 3 and 4 were also downloaded through the API, hash-checked and opened as
`/tmp/forensics-live-vfr-proxy-{0,3,4}.png`; their expected grayscale gradients
were visibly different. This is desktop workflow/fixture inspection,
not a claim of exhaustive responsive, accessibility or visual-quality testing.

## Offline-verifiable retained exports

Both final HTTP exports bind measurement receipt `f032235b-a947-42f5-a114-1a16ea4c9e59`,
whose canonical receipt SHA-256 is
`9a540177e96e345101abb90b01a485c388c707860af8052b9d8075c3dfed2235`.

| Original inclusion | Export ID | Bytes | Archive SHA-256 |
| --- | --- | ---: | --- |
| Omitted explicitly | `f84db81b-a64f-411c-957c-cb85f5eace94` | 73,728 | `33eed5399276629630305cb5de195b33aa2a682d2233d6d28ef9bf8c35c2cf30` |
| Included | `313d53c8-1c6a-4fce-9a9b-1ada33335e28` | 76,288 | `4fc2b410965a00bf8018539f09e721318fcdb67e44d47826ff352b211df74a6f` |

The independent verifier reported 14 verified files with the original explicitly
omitted, and 15 with it included. Both tampered copies were rejected. The
persistent Spark archives are:

```text
/home/user/work/zb-studio/ai-cockpit/data/forensics/exports/f84db81b-a64f-411c-957c-cb85f5eace94.tar
/home/user/work/zb-studio/ai-cockpit/data/forensics/exports/313d53c8-1c6a-4fce-9a9b-1ada33335e28.tar
```

Those persisted files were separately rehashed and matched the HTTP export
records. Local copies are `without-original.tar` and `with-original.tar` under
`/tmp/forensics-live-qualification-lIwEkK/`. For example:

```sh
python3 scripts/verify-forensic-bundle.py \
  /tmp/forensics-live-qualification-lIwEkK/with-original.tar \
  --expected-sha256 4fc2b410965a00bf8018539f09e721318fcdb67e44d47826ff352b211df74a6f
```

Keep the expected hash independently. The bundle proves integrity relative to
the recorded package; it cannot authenticate acquisition, trusted time, legal
custody, or a wholly replaced unsigned package.

## Existing host failures and remaining limits

Spark `doctor --fast` still reported **ten failed checks**, zero warnings, in
`/tmp/forensics-spark-doctor.log`. These concern coexisting OpenCV distributions,
missing `torchaudio`, failed `faster_whisper`, `imageio_ffmpeg`, `librosa`,
`soundfile` and `demucs` imports, plus the resulting test-asset, bundled-FFmpeg
and song-length failures. Several failures share a missing dependency. They
belong to the existing QA/audio environment; they were not repaired or hidden by
the separate pinned forensic runtime. Fast mode also did not verify exact model
bytes, so this record is not a clean whole-host doctor/release verdict.

The measured scope remains bounded. Container inspection samples initial packets
and does not certify all GOPs or trailing structure. Metadata comparisons cover
six explicit EXIF/XMP property families, not exhaustive consistency. Native
statistics describe the selected red/Y/gray component. Stream color/orientation
fields are declarations; per-frame orientation is unmeasured. RGB24 PNGs are
display proxies, and the uncalibrated Laplacian/change cues are not quality,
authenticity or definitive scene-cut classifiers. Parser `wait4` CPU/RSS values
exclude the service controller and are not GPU/whole-host memory measurements.
Tiny fixture timings are not a general performance benchmark.

Only Cockpit's **System service controls** hold the shared maintenance reservation
for stop/restart. Direct shell service commands are trusted operator tools and
bypass that application admission check; use the Cockpit controls for normal
operation. The host administrator and same-UID operator remain trusted. Landlock
restricts content access and operations but does not conceal all filesystem
metadata. Physical power-loss durability was not tested.

No F4 camera-path reconstruction, scene geometry, COLMAP, Gaussian
Splatting, custom CUDA, PRNU, synthetic-media classifier or production Location
promotion is implemented by this slice.

Only synthetic/licensed fixtures, test code, schemas and this evidence summary
belong in Git. Case databases, private evidence roots, tool capsules, raw runtime
records, browser profiles and exported archives remain outside Git. `/tmp`
locations are local supporting records, not permanent distribution URLs.
