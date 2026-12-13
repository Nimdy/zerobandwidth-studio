# F15 owner dry run: proposed scope

> **Historical record (merged 2026-11-16 from PR #58).** This is the scope as proposed on
> 2026-10-31, kept for the owner decisions behind the evaluation environment (direct,
> interactive owner activation, no signing key). It is not current instructions. The
> environment merged in PR #91 and PR #60 on 2026-11-05. The dry run that took place on
> 2026-11-04 was operated by an agent under the owner's delegation, not by the owner as
> participant: see [the dry-run record](F15_DRY_RUN_20261104.md) for what ran and on which
> build, and [the evaluation guide](F15_EVALUATION_GUIDE.md) for the current state.

**Status at the time: PROPOSAL, pending GPT-6 review. The owner has chosen how it is
activated: directly and interactively, by the owner, with no signing key (see
"Activation" below). Nothing has been started, ingested or run.** It applies the external-investigator protocol of
the [F15 acceptance plan](F15_ACCEPTANCE_PLAN.md) §5, all ten tasks, with the
owner as the first participant. The frozen 2026-10-27 baseline is unchanged.

**Purpose.** The owner works the full protocol once on a fully isolated, CPU-only
evaluation copy, to find product and wording problems before any external
investigator. It is not scientific qualification, product acceptance, beta
readiness or release evidence, and it does not revisit the M0–M3 HUMAN KEEP.

**Correction (2026-10-31).** The first version split the work into a part
without native analysis and a native part. That cannot work: an investigator
report requires real retained receipts and their supporting exports, so human
records alone cannot exercise the governed report and export path. The dry run
now uses **one environment that runs the genuine sequence**:

acquisition → governed CPU analysis → retained receipts → human findings and
corrections → supporting exports → investigator report → independent archive
verification → historical readback.

There are no fabricated receipts, seeded results, relaxed report requirements or mock data.

## 1. Candidate and evidence

| Item | Scope |
| --- | --- |
| Candidate | The reviewed head of the implementation PR (#60) and its Next build (`.next/slot-a` inside the evaluation copy, unrelated to production's slots). The tool proves the binding itself: the commit object hashes to the commit, the reviewed source is exactly that commit's tree, and every closure row of the pinned composite equals the commit's bytes. `control/source-verification.json` and `control/candidate.json` record it, with the manifest of the copied runtime. The native implementation is pinned at `f5ee5c5f…`. |
| Evidence | Only the three retained synthetic controls in `forensics-m1-controlled-media-20261028/media/`. Their SHA-256 values are bound by their construction manifests and checked again before ingest. Fresh disposable records are created during the session. |
| Excluded | Production cases, originals, receipts, reports, exports and journals; personal, real-world or downloaded files; the `test` and `test2` cases; GPU, ComfyUI, F5 and LEGO capsules. Failure cases come only from existing refusal mechanisms (for example, an instrument that does not support a file type). |

## 2. Environment and isolation

There are three processes inside an 8 GiB / 4-CPU budget. The implementation PR's
[operator guide](F15_EVALUATION_GUIDE.md) gives the full details.

The evaluation root has two parts:
- **`sandbox/`:** the only part a sandboxed process can write.
- **`control/`:** outside every sandbox's write set. It holds the launcher, the reviewed plan, the candidate and source-verification records, and the activation records.

A compromised analyzer or application therefore cannot change what a later launch runs or trusts.

- **Evaluation application:** the candidate build in the **unchanged** reviewed CPU fence.
  - It runs with its own port (37192), environment, SQLite database, Forensics root, audit and exports.
  - Seccomp denies it every AF_UNIX socket, so it cannot reach the production native socket or any other.
  - Landlock confines it to its task root and loopback ports 37191–37194, and denies GPU devices.
- **Private native instance:** the exact pinned implementation on a private root and socket.
  - It is CPU-only, with research and spatial execution disabled, and uses the existing analyzer limits.
  - An outer Landlock domain applies: no TCP, no GPU, writes only to the task root.
  - A seccomp filter, inherited by every analyzer, denies `connect()`, so no UNIX socket outside its own can be reached, whatever its path. It also denies every socket except UNIX stream, and `io_uring`.
  - It needs a **delegated cgroup scope**, because the pinned controller refuses to run outside a cgroup named `zb-forensics.service` with exactly one CPU.
- **Bridge:** the only path between the two. The application uses an opt-in loopback transport; the bridge holds the private socket.
  - It relays one bounded exchange only after `SO_PEERCRED` names the recorded native pid, and only for a client that answers a fresh per-connection challenge with the per-session key.
  - That key is a same-UID userspace secret, not a kernel identity.
  - It fences itself: TCP bind on one port, no TCP connect.

**Why not simply allow UNIX sockets.** Measured on this kernel, Landlock (ABI 8) does
not mediate connecting to pathname UNIX sockets, and unprivileged user namespaces
are AppArmor-restricted. Allowing UNIX sockets would therefore expose the
production native socket.

## 3. Access and limits

- **Access:** the owner only, through `ssh -L 37192:127.0.0.1:37192`. There is no LAN or public listener, and the production tunnel is not used.
- **Budget:**
  - application 5.5 GiB / 2.75 CPU;
  - native 2 GiB / 1 CPU / no swap, mirroring production;
  - bridge 0.5 GiB / 0.25 CPU;
  - a 3-hour session, **systemd-enforced** (`RuntimeMaxSec`);
  - 10 GiB of data, **operator-enforced** (checked and reported; only a per-file hard cap);
  - one native analysis at a time.
- **Start gate:** every check fails closed, and every check is run again after the owner confirms:
  - the production idle policy (queue, jobs, Forensic attempts), free ports, and no evaluation scope still running;
  - pinned fences;
  - the source binding and the complete candidate manifest (every file and symlink, plus the pinned `node_modules` content);
  - the tool and plan copies;
  - the owner's typed confirmation of this exact candidate and root, at an interactive terminal.

## 4. Tasks

The ten §5 tasks, unchanged, on the three synthetic files: acquisition and identity; image instruments; video navigation and retained frames; video differences and coverage; audio identity and observations; a genuine refused or unsupported result and UNKNOWN; questions, findings, corrections and lineage; the investigator report and print; archive export and offline verification; historical readback. The [task sheet](F15_OWNER_TASK_SHEET.md) records outcome, help, wrong assumptions and confusion. There is no coaching and no scoring.

## 5. Recording and retention

- **Recorded:** owner task sheets, the evaluation instance's own records, the bridge log, activation-time boundary probes, and production preservation snapshots before and after.
- **Screenshots:** only by the owner's choice.
- **Retention:** proposed at 30 days in the 0700 root, with **no automatic deletion**. The 30 days remain a proposal until the owner approves them.
- **Disposal:** a separate interactive owner action. It names the exact root and its contents, and runs only after every evaluation scope is stopped. No record or file can authorize a deletion.

## 6. Acceptance criteria for the dry run

**PASS** requires all of the following:
- **Production unchanged:** preservation identical and production PIDs unchanged.
- **Isolation held:** activation probes show production files, AF_UNIX, ports 3000/8188 and GPU nodes denied to the application, and no production case visible.
- **Integrity:** ingest hashes equal the pinned synthetic files, and the evaluation archive verifies.
- **Tasks:** each task completed, or its blocker recorded with a scoped fix.
- **No stop condition** from plan §5.

**Not a failure:** owner misreads. They become product findings.

**Not claimed:** pilot targets, qualification and owner acceptance.

## 7. Cleanup

Stop all three scopes, confirm they are inactive, compare preservation, write the summary, and retain until the owner approves disposal.

## Activation (owner decision: direct, interactive)

There is no SSH signing key, no authorization file and no unattended start.

**Stage 1 (operator).** The operator does all of the following, and starts nothing:
- builds and prepares the exact candidate;
- verifies every source and native identity;
- reruns the boundary probes;
- records the start gates and the launch preview.

**Stage 2 (owner).** After GPT-6 review, the owner runs one command from their own terminal over `ssh -t` (guide §4). It:
1. **Terminal:** refuses without an interactive terminal.
2. **Preview:** shows the exact candidate, root, native, ports, scopes, limits, evidence and production checks.
3. **Confirmation:** requires a typed line naming this root, this commit and a random code shown only on screen.
4. **Recheck:** checks every gate again.
5. **Record:** writes a single-use activation atomically.
6. **Launch:** only then launches.

**Single use.**
- **No restart:** a stopped, completed or failed session cannot restart with its activation.
- **Another session:** needs a new owner action and a fresh session ID.

**What one activation approves:**
- the delegated native cgroup scope;
- the loopback bridge, with its session-key client check and the opt-in client transport;
- starting one isolated native instance and one evaluation application for one owner session within these limits.

**What the confirmation is.** It is a **procedural authorization, not proof of identity.** The operator and the owner's session share one Linux UID, so a same-UID process could drive a terminal and type it. The isolation rests on Landlock, seccomp, cgroups and the device and network restrictions, not on the prompt.
