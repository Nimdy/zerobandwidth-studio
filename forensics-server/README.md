# CPU forensic service (F1–F3)

This separate local service reads acquired immutable originals and produces
**untrusted outputs**. Cockpit alone admits jobs, owns leases/reservations,
rehashes outputs, records findings and seals exports. No GPU or Comfy API is used.

## Explicit DGX setup and control

Run from the serving checkout after its files are tracked and synchronized:

```sh
forensics-server/forensics-server.sh setup
forensics-server/forensics-server.sh qualify
forensics-server/forensics-server.sh start
```

The setup command targets aarch64 only, creates a dedicated stdlib-only venv,
and installs the SHA-pinned official ExifTool and C2PA C API archives in
`tool-lock.json`. Distribution ffprobe/ffmpeg, interpreter and required shared
libraries are inventoried by actual bytes and version output. Setup is never
called by registry reads or jobs. Existing pinned files that differ refuse.
The generated capsule is a local installation artifact, not a portable promise
that different distribution builds have identical output.

Control accepts `start`, `stop`, `restart`, `status` and the System owner's
`--start`, `--stop`, `--restart` forms. It only manages `zb-forensics.service`.
It does not alter the Cockpit worker, Comfy service, AppArmor or global sysctls.

Environment overrides: `FORENSICS_RUNTIME_DIR` (default
`~/.local/share/zerobandwidth/forensics-runtime-v1`), `FORENSICS_SOCKET` (default
`~/.local/state/zerobandwidth/forensics/service.sock`),
`COCKPIT_FORENSICS_ROOT` (default serving checkout `data/forensics`).
`FORENSICS_STATE_DIR` changes the socket directory default only.

## Enforced isolation and limits

Spark's AppArmor policy refuses unprivileged bubblewrap namespaces. There is
**no unsandboxed fallback**. This implementation uses Landlock ABI6 or newer,
seccomp, exact-file permissions, rlimits and a separate systemd user cgroup.
Startup performs a hostile probe before offering analyzers. A direct launch
outside a cgroup with TasksMax≤32 and MemoryMax≤2GiB refuses availability.

Only exact pinned runtime files and the current original are readable; only
pre-created bounded output files are writable. Home, other originals, Cockpit
DB/credentials, `/proc` contents and GPU devices are not readable. Network
sockets of every family, process forks, namespace changes, ptrace, io_uring,
foreign signalling and filesystem ownership/mode changes are denied.
Landlock is a file-content and operation restriction; it does not hide all
filesystem metadata from stat-like syscalls. This is not protection against a
privileged hostile administrator controlling the host kernel.

`resources.threads=1` means **one permitted CPU**, not one kernel thread.
FFmpeg needs internal threads even with decoder/filter thread settings of one.
CLONE_THREAD is allowed, process forks are denied, and the kernel caps all tasks
in the dedicated service at32. The startup probe verifies `pids.events` increases
when thread creation is refused. RAM is limited both for each parser address
space and the entire service cgroup. Per-command wait4 records parser CPU time
and resident-memory peak, excluding the service controller; these are not a
whole-host or GPU memory measurement.

There is at most one active attempt. Inputs≤1GiB, native pixels≤16Mi, up to16
selected decoded ordinals in0–255, observed presentation span≤60seconds,
scratch≤256MiB, outputs≤64, wall time120seconds (native analysis300seconds).
Native decode/proxy operations are batched, so16 selected frames use39 outputs.
Files are pre-created; per-file limits divide remaining scratch so parser writes
cannot exceed the aggregate allocation. No arbitrary code, paths or budgets
are accepted from a request.

## Durable protocol and recovery

`protocol.py` owns the closed `forensics-service/v1` JSON-line protocol over a
same-UID mode0600 Unix socket. Requests≤256KiB; replies≤8MiB. One request per
connection, including client write-half-close, is supported. `execute` returns
an acknowledgment after durable intent. The trusted launcher waits until its
PID/start-ticks/boot identity is durable before executing any evidence parser.

Only `status`/`cancel` follow an uncertain acknowledgment. Identical execute
replay returns existing state; it never launches again. A cancellation for an
unknown attempt writes a tombstone, preventing a delayed execute. PIDFD signals
the exact process identity, and terminal state waits for its death. Service death
kills a launched parser; restart preserves uncertainty and does not relaunch.
An explicit cleanup cancel settles recovered uncertainty. GET/status does not
repair or infer a result. The service never opens Cockpit's database.

## Scientific scope

Container packets and metadata are bounded reported observations, not an
authenticity classification. C2PA uses pinned SDK0.91.1 offline: active-manifest
asset binding, signature and timestamp validity are separate from signer/TSA
trust, revocation freshness and ingredient availability. Missing C2PA is not
evidence of synthesis. Reference status codes and original outputs are retained.

Native decoded planes preserve supported bit depths/pixel formats with no
autorotation or resizing. Ordinal, exact integer PTS strings and rational
timebase accompany every frame. Color/orientation headers are explicitly stream
declarations, not measured per-frame values. RGB24 PNGs are separate display
proxies. Statistics concern the stated native red/Y/gray component. Histograms,
Laplacian variance, exact duplicates, selected cadence and frame-change cues are
measurements; no calibrated blur score or definitive scene-cut label is claimed.
Sparse selected endpoints do not establish unseen cadence or camera motion.

## Verification

The ordinary CPU suite invokes `test_*.py` without model weights or external
tools; it does not skip unsupported sandbox platforms. Actual enforcement and
reference execution are separately required on the target Spark:

```sh
python3 -B -m unittest discover -s forensics-server/tests -p 'test_*.py' -v
systemd-run --user --scope -p TasksMax=32 -p MemoryMax=2147483648 \
  python3 forensics-server/qualification.py
systemd-run --user --scope -p TasksMax=32 -p MemoryMax=2147483648 \
  python3 forensics-server/tests/guard_mutations.py
systemd-run --user --scope -p TasksMax=32 -p MemoryMax=2147483648 \
  python3 forensics-server/tests/native_qualification.py \
  --capsule "$FORENSICS_RUNTIME_DIR/tool-capsule.json" \
  --fixture-dir tests/fixtures/forensics
systemd-run --user --scope -p TasksMax=32 -p MemoryMax=2147483648 \
  python3 forensics-server/tests/lifecycle_qualification.py \
  --capsule "$FORENSICS_RUNTIME_DIR/tool-capsule.json"
```

`reference_qualification.py` runs all five registered tools against an explicit
fixture or one `--analyzer`. Every qualification uses isolated temporary data;
none admits a live Cockpit job. The native fixture generator checks lossless
10-bit planes and exact variable PTS before writing its manifest. The signed
C2PA fixture has separate upstream provenance/license documentation.
