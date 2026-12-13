# Forensics Lab — F1–F3 foundation

The [current owner capability roadmap](FORENSICS_ROADMAP.md) records the accepted
F5 viewer and the working F6–F15 sequence. F14 remains the unified analyst UI/UX
milestone; the foundation and its bounded scientific qualification below are
preserved. [F6.1 JPEG inspection](FORENSICS_F6_JPEG.md) adds a separate descriptive
instrument to these existing contracts; it is not part of the historical F1–F3
qualification record.

The workspace at `/rnd/forensics` preserves an acquired file before inspecting
it. Its chain is: opaque upload → immutable original → frozen experiment →
bounded CPU inspection → adopted derivatives → sealed receipt → offline export.
Generation Lab remains at `/rnd`. Forensics has separate contracts and storage.

[F4 static camera and scene geometry](FORENSICS_F4.md) builds on these contracts
with sealed-frame selection, a pinned CPU reference reconstruction, path analysis
and a diagnostic viewer. Its qualification is recorded separately from F1–F3.

## Current product boundary — 2026-10-24

F1–F4 retain their previously bounded qualifications. F5 is
**EXPERIMENTAL / UNQUALIFIED**, and does not prevent independent use of F1–F4.
An analyzer's `available` field reports installed execution capability and
validated runtime prerequisites; it is not a scientific qualification verdict.

| Capability | Bounded product status | Execution prerequisites |
| --- | --- | --- |
| Acquisition, immutable originals, provenance, receipts and export | F1–F3 foundation; integrity and recorded observations, not acquisition authenticity | Existing Cockpit storage/admission owners; new analysis additionally needs the private service |
| Container and metadata inspection | Bounded CPU inspection; declarations do not establish origin | Verified isolation plus pinned ffprobe / exiftool respectively |
| Content Credentials | Separate offline binding, signature and trust observations; missing credentials are not synthesis evidence | Verified isolation and pinned C2PA tool |
| Native frames and image measurements | Bounded decoded ordinals, exact native/display lineage and descriptive statistics | Verified isolation plus pinned ffprobe/ffmpeg |
| Static camera/sparse geometry and line/arc hypotheses | F4's separately qualified bounded corpus; relative, conditional reconstruction | F4 frame-selection contracts and pinned geometry tool under verified isolation |
| Spatial dataset, prediction evaluation and consistency | F5 experimental research; no validated physical geometry or authenticity claim | Exact upstream receipt/byte lineage and pinned CPU spatial environment |
| Gaussian training and synthesized rendering | F5 experimental research; not authorized by ordinary workbench availability | Separate existing governed admission and exact runtime/source/environment bindings |
| Runtime probe and privileged oracle validation | F5 experimental diagnostics; runtime proof is not scientific qualification | Separate existing probe/oracle admission; no ordinary inspection authority or new execution authorization |
| Historical evidence reading and export | Preserves recorded completion, findings, UNKNOWNs, limits and exact receipt bytes | Retained verified evidence; no new GPU work or live analyzer service required |

Execution is scoped to DGX Spark. Missing tools, unsupported isolation or an
unavailable/mismatched private service block analysis rather than falling back
to another host or unsandboxed execution. CPU F1–F4 availability does not depend
on F5 GPU runtime qualification. Use the existing System service controls for
operational recovery, subject to their active-work guards; do not deploy or
restart services merely to inspect historical records.

The ordinary spatial workbench cannot supply the separate research authority
required for training/rendering; those controls do not become runnable merely
because the runtime is available. Existing authorized research API admission is
preserved. F5 labels in the workbench, diagnostics and receipt context remain
experimental/unqualified even for a completed job or a historical result.
Exports establish package integrity, not scientific qualification, physical
geometry, first-hit depth, anomaly/defect detection or authenticity.

The owner's final #194 disposition (an issue of the private engineering repository)
ends qualification attempts using unchanged bounded-v3/D2. F5 remains
UNQUALIFIED and AC5/AC6 remain OPEN. #195
now carries that scheduling boundary; no Studio milestone automatically resumes
Q1. See [F5's current disposition and preserved history](FORENSICS_F5.md).
These boundaries do not constitute AC6 completion or public release readiness.

## Authority and identities

Cockpit owns cases, acquisitions, experiments, attempts, artifact adoption,
findings, receipts and exports. The dedicated Python service returns untrusted
result manifests. It never opens the Cockpit database. Cockpit validates each
manifest against the frozen specification and rehashes every output before
adoption. Native decoded bytes, encoded originals and display proxies have
different artifact roles; a display conversion never replaces the native source.

SHA-256 plus exact byte count identifies every artifact. Separate acquisitions
of identical bytes retain separate evidence IDs. Filename and declared MIME are
recorded claims, not storage paths or decoder selection authority. The upload
route streams at most 256 MiB and has a 120-second deadline; it does not call a
media parser, browser preview, FFprobe or Sharp.

The private root defaults to `data/forensics`, with `originals`, `derived`,
`scratch` and `exports` directories. Originals and adopted derivatives are
content-addressed, installed durably and read-only. Reads verify bytes through
the same file descriptor used to serve them. Originals have no static URL and
cannot be downloaded through the generic artifact route. Exporting them requires
the explicit `includeOriginals` choice.

This boundary protects against hostile media and parser processes. The local
operator, same-UID host administrator and root remain trusted. Cryptographic
verification detects changed stored bytes; it does not turn a writable host
into tamper-proof hardware, establish authentic acquisition, or provide trusted
time or legal chain of custody.

## Ledger and recovery

Schema revision `2026093007` adds ten tables under the existing SQLite owner:

| Table | Responsibility |
| --- | --- |
| `forensic_cases` | Case identity and initial state |
| `forensic_evidence` | Available acquisitions and exact original identity |
| `forensic_experiments` | Frozen analyzer, input, parameter and resource specification |
| `forensic_attempts` | Governed execution state |
| `forensic_derivations` | Output identity and parent/specification lineage |
| `forensic_receipts` | Immutable sealed execution evidence |
| `forensic_audit` | Append-only actions, notes and supersessions |
| `forensic_acquisitions` | Receiving → installed → recorded → available journal |
| `forensic_exports` | Export identity and explicit original-inclusion choice |
| `forensic_admissions` | Idempotent admission binding to spec, attempt and queue job |

Runtime validators and database triggers refuse invalid or conflicting immutable
records, including replacement. Read-only routes do not initialize, migrate,
recover or repair the store. Recovery is an explicit mutation; active receivers
are identified by PID and Linux process-start ticks. Incomplete or ambiguous
acquisitions remain unavailable. Actual process-exit tests cover receiving and
the hard-link installation crash window.

The shared SQLite writer uses WAL with `synchronous=FULL`. This deliberately
adds a durable WAL sync per write transaction. A temporary per-feature PRAGMA
would be unsafe because forensic admission nests within the existing job
transaction. Forensic writes refuse a weakened connection durability setting.
Power-loss protection depends on the host filesystem and storage honoring fsync;
qualification does not simulate physical power loss.

## Execution boundary

The F1–F3 foundation offers five registered CPU analyzers: `container`, `metadata`, `c2pa`,
`native-frames`, and `image-measurements`. Browser requests name an analyzer ID
and closed parameters, never a program or filesystem path. Tool downloads and
the provisioned executable/dependency capsule are hash-pinned. Each experiment
freezes both analyzer implementation and environment identities.

The service uses a private same-UID Unix socket at
`~/.local/state/zerobandwidth/forensics/service.sock`; it does not take port 8092.
`FORENSICS_SOCKET`, `FORENSICS_RUNTIME_DIR` and `COCKPIT_FORENSICS_ROOT` are local
operator configuration, not request fields. The runtime defaults to
`~/.local/share/zerobandwidth/forensics-runtime-v1`.

The Spark enforces Linux Landlock file access and seccomp syscall restrictions.
Parsers receive the exact original read-only, pinned runtime files, and fixed
precreated output files. Arbitrary file reads/writes, network sockets, process
forks, GPU devices and namespace escapes are denied. Parser threads are confined
to one CPU; a dedicated systemd cgroup independently caps the entire service at
32 tasks and 2 GiB RAM. The resource contract's `threads: 1` means CPU
parallelism, not a claim that FFmpeg has only one kernel task. Scratch, file,
pixel, frame, wall-time and CPU bounds are independent. Unsupported isolation
refuses availability; there is no unsandboxed fallback.

Forensics dispatches through the existing serial worker and heavy-work lease.
Although analyzers are CPU-only, Spark RAM is shared with GPU work. Admission
declares RAM and scratch requirements and preserves an 8 GiB host reserve.
The guardian owns any required model release. A lost acknowledgement never
authorizes resubmission: successors reconcile the same persisted attempt and
lease token. Unresolved external-process state retains the hold. A definite
refusal of `execute` (the service's own refusal code, not `service-error`,
a timeout or a lost socket) is different: once status confirms the service
holds no record of the attempt, the worker settles it at once (`failed`: the
ledger allows running to `refused` only for the GPU memory watchdog),
releases the lease and records the service's code and, when it is a short
path-free sentence, its text (2026-12-11, after the TUM stop). Cancellation
and process recovery use boot/PID/start identity and pidfds. Service stop/restart
through Cockpit's System service controls uses the existing maintenance
reservation and refuses active forensic work. Direct shell commands are trusted
operator tools and bypass that application check; use the System controls for
normal operation.

## Measurements and scope

Container inspection records declarations and a bounded packet sample, including
time bases, codecs, packet timestamps and keyframe flags. It does not certify
every GOP or trailing byte. Metadata retains the raw parser output and explicit
normalization. Missing metadata alone is not suspicious.

C2PA reports manifest presence, asset binding, signature, signer trust,
timestamp, revocation, ingredients and unsupported assertions independently.
Offline limitations remain visible. A valid signature does not establish a
trusted signer or truthful content; absent credentials do not establish
synthetic origin.

Native extraction selects 1–16 exact decoded ordinals in the bounded first 256
frames. PTS and rational numerators/denominators are decimal strings, preserving
integers beyond JavaScript's exact-number range. Frame records retain native
format/bit depth, color and orientation interpretation, decoder identity,
conversion path and output SHA. Unsupported native formats refuse rather than
silently replacing native analysis with RGB8.

Initial measurements include native component statistics/histograms,
uncalibrated Laplacian variance, exact native-byte duplicate comparisons,
selected-frame rational cadence and scene-change cues. Sparse endpoints do not
certify intervening cadence. Scene-change cues do not classify a cut or separate
motion from exposure changes. No universal confidence, REAL/FAKE verdict or AI
probability is produced.

Compare shows input bytes/order/role, analyzer revision, environment, exact
parameters, resource declarations, actual execution observations, outputs,
findings and limitations. Identical configuration does not assert identical
outputs. Raw diagnostic logs may contain runtime-dependent addresses/timing
even when native pixels and their measurements reproduce.

## Offline exports

Export creates a bounded tar containing exact canonical receipt/specification
bytes, artifact identities, acquisition records, derivations, ancestor
specifications, a manifest and standalone Python verifier. Hashes exclude their
own digest fields. The verifier hashes the supplied canonical bytes directly,
avoiding cross-language float reserialization. It checks lineage and rejects
changed, duplicate, unsafe, missing or unexpected members. Originals omitted by
choice are explicitly reported as omitted, never as verified available bytes.

Keep the archive SHA-256 shown after export independently of the archive:

```sh
python3 scripts/verify-forensic-bundle.py evidence.tar --expected-sha256 RETAINED_SHA256
```

The bundled verifier also runs without Cockpit. An independently retained hash
anchors verification; a fully rewritten unsigned bundle cannot authenticate
itself. These packages prove consistency relative to the recorded package.

## Qualification

The reproducible fixture corpus is `tests/fixtures/forensics`; generated image
and video fixtures are separate from the licensed official C2PA fixture. Unit,
integration, hostile-boundary and live HTTP tests accompany the implementation.
`tests/live/api-forensics.test.mjs` runs only against an explicitly selected
Cockpit URL, uses its HTTP writer routes, and leaves an append-only qualification
case and exported bundles for inspection.

The [2026-09-30 qualification record](FORENSICS_QUALIFICATION.md) records the
repository gates, actual Spark enforcement probes, successful live HTTP chain,
retained failure, and independently verified export identities. It also records
the final browser check's status and the ten existing QA/audio doctor failures.
Qualification is limited to the documented fixtures and boundaries; it is not
a clean whole-host health or arbitrary-media certification.

F4 camera-path/scene geometry, COLMAP, Gaussian Splatting, custom CUDA, synthetic
classifiers, PRNU and production Location promotion are outside this slice.
