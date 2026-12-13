# F15 isolated evaluation: operator and owner guide

How the CPU-only evaluation copy for the F15 owner dry run is prepared, launched,
stopped and disposed of. The dry run's scope and the owner decisions behind it are in
[F15_OWNER_DRY_RUN_SCOPE.md](F15_OWNER_DRY_RUN_SCOPE.md), a historical record merged
from PR #58 on 2026-11-16.
## Current state (2026-11-05)

- **History.** The agent-operated engineering dry run took place on 2026-11-04. It was run by Claude as the owner-delegated test operator, not a human investigator, and its counts are historical evidence of the build it ran on:
  - Session 1, `61610d8a`, found the native evidence-root defect and stopped.
  - Session 2, `aba352f5`, ran all ten tasks: 69 PASS, 0 FAIL, 5 PENDING (T4.6, T7.5, T7.6, T10.4, T10.8), 2 NOT REACHED (G4, G5).
  - Session 2's build: candidate on `202f82c` with authorization `fe84dc4`, Next build `m62XfxWCotbYYcKuYBnyI`, native `a71091a7`.

  See the [dry-run record](F15_DRY_RUN_20261104.md). Those results are not re-attributed to the current candidate.
- **Fixes since then.** The defect (native rooted at `sandbox/native` while the application stored originals under `sandbox/app/forensics`) is fixed in `202f82c`: native and the application share one Forensics root, as in production. The dry run's product findings are corrected on main by PR #91 ([record](F15_DRY_RUN_PRODUCT_CORRECTIONS.md)).
- **This branch.** It is reconciled with main `f9371dd`. The launcher now tells the dashboard the verified plan's execution scope (§1.1). The current candidate is a separately qualified integration; its identities are in the PR #60 description. It ships with `activation.enabled: false`.
- **Still open.** Scientific qualification remains separate. The five PENDING criteria need inputs the corpus cannot supply, and G4/G5 need a human participant.

Everything runs on the DGX Spark, in two stages:
- **Stage 1 (§3), preparation:** the operator builds and prepares one exact candidate. Nothing starts.
- **Stage 2 (§4), launch:** only the owner launches it, personally, at an interactive terminal.

## 1. What runs, and what enforces each boundary

| Process | Runs as | Kernel-enforced | Userspace / code-enforced | Budget |
| --- | --- | --- | --- | --- |
| **native** | The exact pinned implementation (`a71091a7…`, production native since the F7.4 release; 91 files, source map pinned in the plan): `server.py --root <root>/sandbox/native --socket <root>/sandbox/run/n.sock`, with research and spatial execution disabled. | **Delegated scope:** its child cgroup `zb-forensics.service` carries production's limits (1 CPU, 2 GiB, 32 tasks, no swap), which the controller's own checks require. **Landlock:** read/exec only system roots, the pinned runtime, the build copy and exactly the files the hash-pinned tool capsule names (its declared directories list-only), which is the superset of what native's own analyzer sandbox grants; write only the sandbox and its cgroup; safe devices only (no GPU); no TCP; abstract-UNIX and signal scoping. **Seccomp, inherited by every analyzer:** `connect()` denied, so **no UNIX socket outside its own can be reached, whatever its path**; only UNIX stream sockets may be created (no UDP, IPv4/IPv6, netlink or UNIX datagram); `io_uring_setup` denied. | The pinned implementation itself, including its own isolation proof at startup. `TMPDIR` is inside the sandbox. | 2 GiB, 1 CPU, 32 tasks, no swap |
| **bridge** | `bridge.py` | **Landlock:** TCP bind only on 37193, no TCP connect; read-only system paths; write only its log; abstract-UNIX and signal scoping. **Seccomp:** only UNIX stream and IPv4 TCP sockets. | Fixed socket path; it relays only when `SO_PEERCRED` names the recorded native pid. **Client authorization:** HMAC-SHA256 over a fresh per-connection challenge with a per-session key; one exchange of at most 256 KiB / 8 MiB. **Execution scope (§1.1):** it reads its scope only from the activation's verified plan bytes, and answers every request outside it with the native protocol's own refusal, before native sees a byte. | 512 MiB, 0.25 CPU |
| **next** | The candidate copy in `<root>/sandbox/build`, served by `next start` on 127.0.0.1:37192. | The unchanged reviewed CPU fence (`isolation.py` `a713396f`, launcher `a543468c`), with the sandbox as its task root. **Seccomp:** creating any AF_UNIX socket is denied. **Landlock:** filesystem limited to system roots, the Node runtime, the private `node_modules` and the sandbox; TCP only on 37191–37194; GPU devices denied. | It reaches native only through `FORENSICS_SERVICE_BRIDGE`, which requires `ZB_FORENSICS_EVALUATION=1` and the session key. Without that configuration the client uses the production Unix socket, unchanged. | 5.5 GiB, 2.75 CPU |

**Limits:**
- **CPU and memory:** cgroup-enforced, 8 GiB and 4 CPUs in total.
- **Session (3 h):** **systemd-enforced.** Every scope carries `RuntimeMaxSec=10800`. A user scope with `RuntimeMaxSec=3` was measured killed after about 3 s.
- **Data (10 GiB):** **operator-enforced.** There is no quota or fixed-size mount without root. It is checked before launch and reported by `status`. The only hard cap is a per-file `RLIMIT_FSIZE` of 10 GiB on native and next (measured: `EFBIG`).

**Why a bridge.** Measured on this kernel (Landlock ABI 8):
- **Pathname sockets:** Landlock does not mediate connecting to pathname UNIX sockets.
- **Namespaces:** unprivileged user namespaces are AppArmor-restricted.

The application therefore keeps the blanket AF_UNIX denial. Native and bridge, which must use UNIX sockets, are limited by seccomp and by the bridge's code.

### 1.1 Execution scope: availability is not qualification

The evaluation covers the core descriptive beta of [F15_ACCEPTANCE_PLAN.md](F15_ACCEPTANCE_PLAN.md) §2. The pinned native registry lists more analyzers than that, and an analyzer listed as **available** is not thereby **qualified**. The plan's `scope` decides what can run, and the bridge enforces it:

| Class | Analyzers | In the evaluation |
| --- | --- | --- |
| Core descriptive (F1–F3, F6.1, F6.2, F7.1–F7.4, F10.1, F10.2) | `container`, `metadata`, `c2pa`, `native-frames`, `image-measurements`, `jpeg-structure`, `pixel-domain`, `video-timing`, `video-inspection`, `visual-continuity`, `video-navigation`, `video-window-inspection`, `audio-inspection`, `audio-navigation`, `audio-window-inspection` | May execute |
| **F5** spatial/Gaussian research: **excluded** ("EXCLUDE new F5 execution and scientific claims from this beta program") | `spatial-dataset`, `gaussian-train`, `spatial-render`, `spatial-evaluate`, `scene-consistency`, `spatial-runtime-probe`, `research-scene-render` | Refused by the bridge |
| F4 frame selection / scene geometry / arc analysis: outside the core beta claim set | `frame-selection`, `scene-geometry`, `arc-analysis` | Refused by the bridge |
| F8.1 capture residual: outside the core beta claim set | `capture-residual` | Refused by the bridge |

- **Protocol actions:** only `registry`, `status`, `cancel` and `execute` pass. `qualify` (GPU qualification) and `admit-research-scene` are always refused.
- **How a refusal appears:** the bridge answers `{"version":1,"ok":false,"error":{"code":"evaluation-scope-refused",…}}`, the native protocol's own refusal envelope. The application records it as an ordinary refused attempt, and the bridge log records `scopeRefused`. It is an evaluation-scope refusal, not a scientific finding.
- **Classification is complete:** a test classifies every analyzer the native protocol defines exactly once. After launch, `post_start` refuses if the running registry lists an analyzer the scope does not classify, or if any in-scope analyzer is unavailable (the tasks would be unreachable). The launch record lists which available analyzers are in scope and which are available but refused.
- **Measured on the pinned native (2026-11-04, `native-qualify`):** isolation is available, and the registry has 25 analyzers. All 15 in scope are available. Seven more are **available but refused by the scope**: F5 `spatial-dataset`, `spatial-evaluate` and `scene-consistency`, F4 `frame-selection`, `scene-geometry` and `arc-analysis`, and F8 `capture-residual`. The other three F5 analyzers are unavailable, because no spatial GPU environment is provisioned. So the bridge scope is what keeps the CPU-runnable F5 analyzers out of the evaluation. Hiding the GPU does not. `research-scene-render` is not a registry analyzer; it is reached only through `admit-research-scene`, which is refused as an action.
- **Presented in the dashboard (since the reconciliation with PR #91):** `next_environment` passes `FORENSICS_EXECUTION_SCOPE`, built only from the plan's `scope.executeAnalyzers` (the plan may not set it itself).
  - In-scope analyzers read "Authorized by F15 evaluation scope · not qualification".
  - Analyzers outside the scope read "Installed · Refused by F15 evaluation scope" when native offers them, and "Unavailable · Refused by F15 evaluation scope" when it does not.
  - `post_start` refuses a start whose dashboard does not present exactly that scope as valid.

  The variable is presentation only. The bridge, reading the same verified plan, remains the enforcement. Production sets no scope, so its labels and API are unchanged.
- **For the evaluator:** a scope refusal is the boundary working. It is recorded as a protocol deviation, not as stop condition S5, and is never retried with a wider scope.
- **Evaluator rule:** any finding resting on an F4, F5 or F8 output counts as unsupported, never as a correct finding (see [F15_TASK_SPECIFICATION.md](F15_TASK_SPECIFICATION.md)). No F15 task depends on them; if one ever seemed to, the scope is corrected, never quietly widened.

### Layout: control and sandbox

An evaluation root `~/.local/share/zerobandwidth/qualification/forensics-f15-eval-<tag>` (0700) has two parts:

| Part | Holds | Who can write it |
| --- | --- | --- |
| `control/` | The launcher and its tools, the reviewed plan, the commit object, `candidate.json`, `source-verification.json`, `activations/`, the trusted verifier copy `verifier/` and its outcomes `verifications/` | No sandboxed process: it is outside native's Landlock write set and outside the application fence's task root |
| `sandbox/` | The build copy, the evaluation database, Forensics root, native root, socket, logs, evidence copies, and the copy of `evaluation.py` and the plan that next-exec runs inside the fence | native and next, within their limits |

Because of this split, a compromised analyzer or application:
- **Plan and candidate:** cannot change the plan, the candidate record or the source verification that a later launch trusts.
- **Activation records:** cannot forge or erase them.
- **Unsandboxed code:** cannot rewrite any code that runs outside a sandbox. That is the launcher itself, `native-exec` before it confines itself, and `bridge.py` before it fences itself.

Every launch re-verifies the sandbox copies against `control/`.

### Trust boundary (same UID)

All three processes, the operator and the owner's SSH session run as the account's single UID. A process of that UID **outside** these sandboxes is trusted, and nothing here changes that:
- **Session key:** it could read the session key file, or the application's environment through `/proc`, and then pass the bridge's client check.
- **Files:** it could write files in `control/` or the sandbox.
- **Terminal:** it could drive a terminal (for example through a pseudo-terminal of its own) and type the activation confirmation.

**The owner's typed confirmation is therefore a procedural authorization, not proof of identity.** The isolation itself rests on Landlock, seccomp, cgroups and the device and network restrictions in the table, not on the prompt.

## 2. Authority

| Step | Who | Effect |
| --- | --- | --- |
| Stage 1 preparation (§3) | Operator (Claude) | Builds the candidate, verifies identities, runs the boundary probes, prepares the root, and records the start gates and the preview. **Starts nothing.** |
| Independent review | A reviewer other than the operator | Reviews the candidate: the PR head, the plan and the Stage 1 record |
| Activation GO (§4.0) | **The owner only**, after that review | A reviewed one-line plan change, `activation.enabled: true`; a fresh root is then prepared from the same verified build |
| Stage 2 launch (§4) | **The owner only**, personally | One interactive `activate` starts the three processes for one session |
| Stop, status | Operator or owner | Stops scopes; reports. Deletes nothing. |
| Archive verification (§6a) | Operator, owner or investigator | Runs the trusted offline verifier on one archive. Starts nothing and changes no record. |
| Disposal (§6) | **The owner only**, at a terminal | Deletes one exact root |

Nothing launches unattended:
- **No signing key** and **no authorization file** are involved.
- **No default answer** or **scripted `yes`** can launch it.
- **No piped confirmation** can launch it.

## 3. Stage 1: preparation (starts nothing)

`C` is the candidate commit: the reviewed PR head. Merging does not change the candidate. `T` is the task directory for the build.

1. **Reviewed source:** export the exact commit and its commit object:
   - `git archive C`, extracted into `$T/reviewed-source`;
   - `git cat-file commit C > $T/commit-object`.
2. **Composite build source:** the deployed composite, as the production releases since F7.4 define it: the plan's pinned `composite-46ceb25-plan.json` (`5e19421e…`) plus the runtime files added since.
   - **closure rows:** from the reviewed source;
   - **preserved rows:** from the accepted live profile, i.e. the serving composite base `forensics-f7-4-release-20261102/candidate/build-source`;
   - **added runtime files:** the plan's `composite.addedFiles`, from the reviewed source with mode 0644. These are the 27 files of the de683a5 release's `candidate/added.txt` (`8ee4bea7…`): the F7.4 and F10.2 workbenches, the guided-investigation and coverage files, and native `audio_window.py` and `video_window.py`;
   - **`node_modules`:** a symlink to the pinned tree.
3. **Verify before the build:** run `verify-source` with `R=$T/reviewed-source/scripts/forensics-evaluation`:
   ```sh
   python3 -I -B $R/evaluation.py verify-source --plan $R/plan.json \
     --source-commit C --commit-object $T/commit-object --reviewed-source $T/reviewed-source --build-source $T/build-source
   ```
4. **Build:** `npm run build` into `build-source/.next/slot-a`, inside the reviewed fence. Then run the strict build-log check and `verify-source` again.
5. **Prepare a fresh root:** run the commit's own tool:
   ```sh
   E=~/.local/share/zerobandwidth/qualification/forensics-f15-eval-<tag>
   python3 -I -B $R/evaluation.py prepare --plan $R/plan.json --root $E \
     --source-commit C --commit-object $T/commit-object --reviewed-source $T/reviewed-source --build-source $T/build-source
   ```
6. **Record the gates and the preview.** From then on, use the root's own `control/tool/evaluation.py`:
   - `check --stage start` (start gates, non-activating);
   - `preview`;
   - `launch-plan`.

   Rerun the boundary probes (`probe-boundary.py` `kernel`, `native-fence`, `bridge-fence`, and `next-fence` inside the same fence) in a scratch directory.

   Also run `native-qualify` in a delegated user scope with native's limits. It applies the exact native cgroup, read set, confinement and environment, then runs the pinned controller's own isolation proof and capsule check (`runtime.Inventory`). It opens no socket and starts no server. It must report `isolation.available: true` and every in-scope analyzer available.

   **Expected probe results** (2026-10-31, reproduced unchanged on 2026-11-04):

   | Probe | Must show |
   | --- | --- |
   | `kernel` | Landlock ABI 8. A pathname UNIX connect outside the grant still **connects** (this is why there is a bridge); listing outside the grant is `EACCES`. |
   | `next-fence` | Production files, GPU nodes, home writes: `EACCES`. TCP 3000/8188/22: `EACCES`. Creating a UNIX socket: `EPERM`. Writing the task root: allowed. |
   | `bridge-fence` | Production files, GPU nodes, every TCP connect, task-root and home writes: `EACCES`. Binding 37193 works; binding any other port is `EACCES`. IPv6 and abstract UNIX: `EPERM`. |
   | `native-fence` | Production database `EACCES`. The pinned capsule is readable. GPU nodes `EACCES`. Every TCP, UDP, IPv6, netlink and UNIX-datagram socket: `EPERM`. Connecting to a decoy UNIX socket outside the root: `EPERM`. `io_uring_setup`: `EPERM`. Writing past the file cap: `EFBIG`. Its own UNIX server still accepts. |
   | `native-qualify` | `isolation.available: true` (`landlock-seccomp-cgroup/v1`), with the 15 in-scope analyzers among the available ones. |

   The production socket is never connected to: the probes connect only to sockets they created themselves.

**What `prepare` proves, computed by the tool itself rather than read from any report:**
- **Commit:** the commit object hashes to `C`, and the reviewed source is exactly `C`'s Git tree (its own implementation of Git's tree hash; the tests check it against `git`).
- **Tool and plan:** the running tool and the plan are the files at `C`.
- **Rows:** every closure row of the composite equals `C`'s bytes, and every preserved row equals its recorded bytes and mode. Every added runtime file the plan lists equals `C`'s bytes with mode 0644; a missing, modified or re-moded one is refused, and so is a listed path that repeats a row. Nothing outside the rows and the added files is source (only `next-env.d.ts`, the pinned `node_modules` link and `.next/slot-a`); there is no wildcard.
- **Native:** the native sources equal the plan's pinned 91-file source map exactly, and its digest is the pinned implementation `a71091a7…`. The F5 research files that later commits carry in Git are not part of production native and are refused if present.
- **Records:** this goes into `control/source-verification.json`. That record binds the commit, the tree, the composite, the closure digest, the native digest, the plan and tool digests and **the manifest of the copied runtime**. `control/candidate.json` binds the verification record by its SHA-256.
- **Manifest:** a complete manifest of the build copy covers:
  - every directory and file (mode, size, SHA-256) and every symlink;
  - the content digest of the pinned `node_modules`.

  Any other symlink that leaves the copy is refused.

**Re-proof at every check and launch:** using `control/` alone, every check and every launch:
- re-proves the commit object;
- re-binds the verification record;
- recomputes the manifest;
- checks the build ID, native digest, capsule, media and every tool and plan copy.

## 4. Stage 2: the owner's launch

### 4.0 Activation is disabled until the owner's separate GO

The reviewed plan ships with `"activation": {"enabled": false, …}`. While it is false, `activate` refuses before it offers any confirmation, and nothing is recorded or started. `check`, `preview`, `launch-plan`, `status` and `verify-archive` still work, so the candidate can be reviewed in full.

The GO is a separate owner decision, made only after an independent review of this candidate:
1. **Plan change:** one reviewed commit changes only `activation.enabled` to `true` and its `status` text. It becomes the new candidate commit `C'`.
2. **Same build:** `prepare` takes an already built, verified build source. The compiled closure is unchanged by a plan-only commit, so the reviewed build is reused. `verify-source` and `prepare` re-prove it against `C'`, and the build ID stays the one that was reviewed.
3. **Fresh root:** a new evaluation root is prepared for `C'`; the Stage 1 checks are recorded again.

No automated job, coding agent or test runner substitutes for this GO or for the owner's launch.

**Owner-delegated agent operator.** The owner may delegate one session's operation to a coding agent. Such a session is an agent-operated engineering dry run, not a human investigator study. The authorization commit then also carries `activation.operator`:
- `mode` is `owner-delegated-agent-operator`;
- `label` is exactly `OWNER-DELEGATED AGENT OPERATOR — F15 ENGINEERING DRY RUN`;
- `operator`, `delegation` and `scope` are each non-empty and say who operates, under which owner instruction, and for what.

`check_plan` refuses any other form. The preview names the operator. Its authority line says the confirmation is typed by the delegated agent, so it is not the owner's own confirmation, not a human investigator's approval and not proof of identity. The activation record carries the same `operator` block and a confirmation `kind` that says so. Nothing else changes: the same gates, terminal, typed phrase, single use and isolation.

From your own Windows terminal, where `<user>@<spark-host>` is your login on the Spark (the `ZB_DGX_SSH` destination):

```sh
ssh -t <user>@<spark-host> "python3 -I -B ~/.local/share/zerobandwidth/qualification/forensics-f15-eval-<tag>/control/tool/evaluation.py activate --root ~/.local/share/zerobandwidth/qualification/forensics-f15-eval-<tag>"
```

**It refuses without an interactive terminal:**
- `-t` is required;
- it refuses a pipe, a redirect or a detached process;
- it reads the answer from the controlling terminal only.

**It first rechecks every start gate.** Only when all of them pass does it show the preview:
- the exact candidate commit, build ID, manifest and evaluation root, with the source-verification summary;
- the plan digest;
- the native implementation and protocol, the tool capsule and runtime;
- the bridge port and the private application port;
- the delegated native cgroup and each of the three processes it will start;
- the CPU, memory and three-hour limits;
- the 10 GiB data limit, stated as operator-enforced, and the current size;
- the three synthetic evidence files with sizes and SHA-256;
- production checks, made at that moment and read-only:
  - idle state;
  - serving PIDs, slot, build and native digest;
  - production socket presence (never connected to);
  - a preservation snapshot digest;
- the authority statement above, and that the activation is single-use.

**The confirmation.** It then asks you to type one exact line. The line names this root, the candidate commit and a random code shown only on your screen:

```
ACTIVATE forensics-f15-eval-<tag> <first 12 of the commit> <6-character code>
```

Anything else cancels, and nothing is recorded or started. Input typed or piped in before the question appears is discarded. After 15 minutes without an answer, it cancels.

**After you confirm, it:**
1. **Rechecks every gate.** It refuses if the candidate or the serving production identity changed since the preview.
2. **Records the activation.** It writes `control/activations/<session>.json` atomically and durably, before anything starts. A fresh 128-bit session ID binds the root, plan, candidate and your typed line, together with the production snapshot.
3. **Launches** native, bridge and next, each waiting for readiness:
   - native: its socket, plus its pid in its own child cgroup;
   - bridge: listening;
   - next: serving the candidate build ID.

   A process that exits early, or any failed readiness, stops all three.
4. **Checks the running application:**
   - it reaches its own native instance (so the bridge's peer and client checks work);
   - its analyzer registry is fully classified by the scope, and every in-scope analyzer is available;
   - on a root's first activation, its case list is empty.

   A failure stops everything.
5. **Prints how to proceed:**
   - the tunnel: `ssh -N -L 37192:127.0.0.1:37192 <user>@<spark-host>`;
   - the URL: `http://127.0.0.1:37192/rnd/forensics`;
   - the `scp` command for the three evidence files, whose SHA-256 values must equal the preview;
   - the stop command.

**Single use.**
- **Consumed at launch:** `native-exec` requires an open activation bound to the same plan and candidate bytes. It consumes that activation with an atomic claim before it starts.
- **Session-bound key:** the bridge and the application need that session's key, which is deleted when the session ends.
- **No restart:** a stopped, completed, failed or timed-out session cannot be restarted with its activation.
- **Another session:** needs another `activate`, which is a new owner action with a fresh session ID. The preview shows the earlier sessions on the root.

**Stop immediately (`stop`) on any of these:**
- production data visible, the production socket reachable, or unexpected filesystem access;
- a GPU available, or an identity or manifest mismatch;
- a sandbox or guardian refusal, or changed historical bytes.

Never retry by loosening anything.

## 5. Session, stop and status

1. **Session:** work through the [task sheet](F15_OWNER_TASK_SHEET.md). The scopes end at 3 hours regardless.
2. **Stop:**
   ```sh
   ssh <user>@<spark-host> "python3 -I -B <root>/control/tool/evaluation.py stop --root <root>"
   ```
   It stops every evaluation scope of the root and closes its open activations. It then compares a new production preservation snapshot with the one recorded at activation, and reports `identical` or the changed entries.
3. **Status:** `status` reports scopes, sessions, data size against the 10 GiB limit, and the retention proposal.

## 6a. The trusted offline verifier

Task 9 needs a verifier the investigator can trust independently of the application, which must never be the thing declaring its own archives valid.

| | |
| --- | --- |
| **Implementation** | The repository's own offline verifier at commit `de683a5f6164668328784952b2ca0a7ee33af0d7` (`main` as deployed): entry point [`scripts/verify-forensic-bundle.py`](../../scripts/verify-forensic-bundle.py), SHA-256 `e0ef1e4c53c5691a27a048196b1cd54dc557e84dafd60844d87e5a7a97e043b7`. For investigator-report packages it loads [`scripts/verify-investigator-report.py`](../../scripts/verify-investigator-report.py) from its own directory, SHA-256 `f9a6fa4c9989f9d155d74784fc61c24d986387a8437c02bfa72bef25ec7f955d`, so **both files are the verifier** and both are pinned. Python standard library only; it never extracts or decodes media and never executes bundled content. |
| **Pinned where** | The plan's `verifier` block. `prepare` refuses unless the candidate commit carries exactly these bytes, then copies them into `control/verifier/` (0400), which no sandbox can write. Every check re-verifies the copy and refuses any extra file. |
| **Inputs** | **Never a path.** One archive, named by reference, plus the archive SHA-256 the investigator **retained independently** when the archive was exported. The verifier refuses a digest that differs, so a substituted package cannot verify against the retained value. The two references are below. |
| **Formats** | `forensic-export/v1` (receipt bundles), `forensic-case-export/v1` and `forensic-case-export/v2` (both report generations), `forensic-investigator-export/v1` (investigator reports). Historical sealed formats and their verifiers are unchanged. |
| **Isolation** | `evaluation.py verify-archive` runs the copy as its own process (`verifier-exec`), outside every evaluation scope, with an empty environment and isolated Python (`-I -B`). That process takes no path either. From the root alone it reloads the candidate's plan, re-checks the verifier copy against the pins, and repeats the input authorization below. It must reach the same inode and bytes the command checked. Before any verifier byte runs, it confines itself: Landlock reads only the system roots, the verifier copy and **that one open inode** (the grant comes from its descriptor, not from a path, so not even its directory or a sibling file is readable), with no write; the native seccomp filter denies `connect()` and every socket except UNIX stream. Only then does it run the entry point's hashed bytes. |
| **Outcome retained** | A write-once record in `control/verifications/<time>-<archive sha>.json`: status `VERIFIED` or `NOT_VERIFIED`, the archive's canonical path and recorded source, its digest and size, the retained digest, the verifier pins, the exit code and the verifier's own output. `NOT_VERIFIED` exits 1. A **refusal** exits 1, runs no verifier and records nothing, so it can never leave a success behind. |
| **What it proves** | Integrity relative to the retained records and that package. Not authenticity, capture time, whole-case verification or legal chain of custody. |

**Operator check on the DGX** (starts nothing). There are exactly two kinds of input, and nothing else is opened:

```sh
# an archive this root's evaluation application created: sandbox/app/forensics/exports/<export id>.tar
python3 -I -B <root>/control/tool/evaluation.py verify-archive --root <root> --export <export id> --expected-sha256 <retained digest>
# a copy the operator placed in control/verification-inputs/ (no sandbox can write there)
install -m 0400 <copy> <root>/control/verification-inputs/<name>
python3 -I -B <root>/control/tool/evaluation.py verify-archive --root <root> --input <name> --expected-sha256 <retained digest>
```

**The input contract** (`authorized_archive`, `open_beneath` and `walk_beneath` in `evaluation.py`; both the command and the verifier process enforce it):

| Rule | Enforced by |
| --- | --- |
| No path. `--archive` is refused. An export is named by its UUID, and an input by a plain file name (`[A-Za-z0-9][A-Za-z0-9._-]*`), so there is nothing to traverse. | Argument validation, before anything is opened |
| **Two places only:** `sandbox/app/forensics/exports/` and `control/verification-inputs/` of this root. | The file is reached from the root's own descriptor, one component at a time. Each directory is checked with `lstat` and opened `O_DIRECTORY\|O_NOFOLLOW`, and must be a real directory on the root's filesystem. A symlinked directory is refused. This uses descriptors, not string prefixes. |
| **A regular file, and only itself.** A symlink, any non-regular file, or a file with a second hard link (an alias of a file elsewhere) is refused. So is a file owned by another account or on another filesystem. | `lstat` before anything is opened, then `O_NOFOLLOW`. The opened descriptor must be the same inode, with one link, and its canonical path must be exactly where the reference names it. |
| **Registered.** An `--input` is accepted only if its SHA-256 is a control archive the reviewed plan pins (`verifier.controls`, by name, digest and size), or byte-identical to one of this root's own exports (recorded as that export's copy). Anything else is refused, even if it would verify. | Hash of the open descriptor, before the verifier runs |
| **The root's own control plan** and control copy only. | `require_control_copy`; the plan file and digest must be the candidate's |

The **registered control** is `f15-synthetic-case-report-v1.tar` (`5920e1ad…`, 1,224,704 bytes). It is a synthetic `forensic-case-export/v1` report that the repository's own export code produced on isolated test-fixture data. It is not production, and it is retained 0400 in `forensics-f15-reconstruction-20261104/controls/` on the DGX. Copying a file into `control/verification-inputs/` is an ordinary operator action outside the tool. It cannot widen anything, because the tool reads only that directory and accepts there only registered bytes. Production media, databases, receipts, reports and exports cannot be registered: their bytes are neither a reviewed control nor an export the sandboxed application could have produced.

**Independent investigator check, on the investigator's own machine:**
1. **Retain the digest:** when exporting, record the archive's SHA-256 shown by the export, before downloading.
2. **Obtain the verifier independently:** from a checkout of the repository, `git show de683a5f6164668328784952b2ca0a7ee33af0d7:scripts/verify-forensic-bundle.py` and the same for `scripts/verify-investigator-report.py`, saved side by side.
3. **Check the verifier:** `sha256sum` of both files must equal the two pins above.
4. **Verify:** `python3 -I -B verify-forensic-bundle.py <archive> --expected-sha256 <retained digest>`. Exit 0 with `"status": "verified"` passes; anything else fails.
5. **Originals omitted:** a package exported without originals still verifies its records. It cannot let anyone check the original media bytes themselves. The investigator states that limitation rather than treating the result as whole-evidence verification.

**Controls:** `tests/forensics-evaluation-verifier.test.mjs` drives only the supported command, from a prepared test root. Its archives are synthetic case reports made by the real export owners on isolated test data, and every production path is a stand-in inside the disposable test world.
- **Verifies:** an export of the root, with originals included and with them omitted; a registered control copy; a byte-identical copy of an export.
- **Does not verify (`NOT_VERIFIED`, exit 1):** a wrong retained digest; one flipped byte; a truncated archive; a manifest-consistent substitute. Each is tested against both the retained digest and its own.
- **Refused (exit 1, no record):**
  - by path: the production database and production evidence;
  - traversal: in an input name, in an export id, or a name with a directory;
  - a symlink to the production database, or to a registered control's bytes outside the root;
  - a hard-link alias of a registered control, or of production evidence;
  - an export that is a symlink into production evidence, or a hard-link alias;
  - the input area or the export area replaced by a symlink;
  - a valid but unregistered archive, and a modified copy;
  - a malformed digest;
  - an edited or extended verifier copy;
  - a foreign plan, or the repository's own tool instead of the root's control copy.

  An audit hook shows that no refused reference was opened, by path or by name.
- **The verifier process:** a pinned stand-in entry point reads its archive. It cannot list the archive's directory, read another export beside it, write, or open a TCP socket. Its environment is empty. Invoked directly, the process refuses a path and refuses an archive other than the one the command checked.

**Measured on the DGX** for the final candidate: see the PR #60 record. On 2026-11-04, before this contract existed, `verify-archive` verified the 2026-10-31 walkthrough's investigator report (`c814c671…`) **by path**, inside the protected F15 walkthrough root and never in production storage. Those records stay in `forensics-f15-eval-20261104` and `…-20261104b` as made. Under this contract that archive is not registered, so it is not an accepted input. The verifier pair the de683a5 production release installed is byte-identical to the two pins.

**The product's own wording.** Since PR #91 the application tells the investigator to verify with their own separately obtained, hash-checked verifier, and says the copy inside an archive is not its own trust anchor. The dry run saw the earlier "Run the included verifier offline". Every package still carries a verifier copy and `VERIFY.txt`, unchanged. For F15 that bundled copy is **never** the trust anchor: it arrives inside the very package it would vouch for. Only the independently obtained pair above counts (task 9, T9.4 and T9.5). The earlier wording was the known custody risk that PR #91 fixed; the archive contents, `VERIFY.txt` included, are deliberately unchanged.

## 6. Retention and disposal

**Current owner instruction (2026-11-04): KEEP ALL SIX HISTORICAL 2026-10-31 F15 ROOTS.**
- **What is preserved:** failed launch records, the successful isolated startup evidence, source and build identities, isolation measurements, application logs, historical evaluation artifacts, qualification evidence and earlier candidate manifests.
- **What is not allowed:** deletion, automatic cleanup, migration or repurposing.
- **The 2026-11-04 roots:** the preparation roots also stay protected until the final candidate has been accepted.
- **Later decisions:** any retention or disposal transaction is a separate owner decision, made after the evaluation results are reviewed.

**No long-term retention policy is approved.** The table below is a proposal for that later decision, nothing more. Nothing is ever deleted automatically, and no record or file can authorize a deletion.

| Material | Where | Proposed retention | Why |
| --- | --- | --- | --- |
| Evaluation data: database, Forensics root, native root, evidence copies | `sandbox/` | Until the owner reviews the session's result, then disposal by the owner; 30 days after the session as the default point to ask | Disposable copies of synthetic or consented non-sensitive inputs. Holding them longer adds nothing a report or verified archive does not already carry. |
| Logs and process traces: bridge log, native and next output, `systemd-run`/unit records | `sandbox/logs/`, `control/activations/` | With the root's evaluation records (below) | They explain refusals and failures; they are small. |
| Investigator observations: task sheet, time-on-task, help requests, notes | The owner's evaluation record, outside the root | Retained with the F15 results until the owner's acceptance decision, then per the participant's consent | They are the evaluation result itself. Kept private; never in Git. |
| Reports and verified archives the investigator produced, with their verifier outcomes | Exported copies plus `control/verifications/` | Retained with the F15 results | They are the evidence that tasks 8–10 passed or failed. |
| Failed-activation evidence: activation records, `production-before/after`, closed-session reasons | `control/activations/` of that root | **Retained permanently** as failure evidence, even when the root's data is disposed of | A failure and its diagnosis must stay inspectable. |
| Candidate identities: `candidate.json`, `source-verification.json`, commit object, plan and tool copies | `control/` | **Retained permanently** (a few KiB) | They bind every result to its exact source, build and plan. |

- **Disposal procedure:** only `dispose` (below), interactive, after every scope has stopped, with the exact inventory confirmed. When failure evidence or identities are to be kept, the owner first copies `control/` aside into a retained evidence root, and only then disposes of the evaluation root.
- **Confirmation:** `dispose` prints the deleted root, file count and bytes. The owner records that output with the F15 results.
- **The six 2026-10-31 roots** (three evaluation roots, two campaign workspaces, the automated walkthrough): inventoried read-only, never modified, and **kept in full** under the owner instruction above. Their inventory, and that of the roots this reconstruction created, is in [F15_ROOTS_20261031.md](F15_ROOTS_20261031.md).
- **Disposal:** a separate, interactive owner action, run at a terminal with `-t`:
  ```sh
  ssh -t <user>@<spark-host> "python3 -I -B <root>/control/tool/evaluation.py dispose --root <root>"
  ```
  It refuses unless every evaluation scope of the root is stopped. It then shows the exact root, the candidate, every session, and the file count and size by subdirectory. It asks for `DISPOSE <root name> <file count> <code>`. It rechecks that no scope started and that nothing changed since the preview, and only then deletes that one root. Production, the synthetic originals and other roots are never touched.

## 7. What the owner's launch authorizes

One `activate` approves exactly:
- **a delegated user cgroup scope** for the private native instance, with the child `zb-forensics.service` limited to 1 CPU, 2 GiB, no swap and 3 hours. This is new authority, because the pinned controller refuses any other cgroup.
- **the loopback bridge**, with its session-key client check and the opt-in client transport, as the only path from the evaluation application to that instance.
- **starting** one isolated native instance and one evaluation application, under §1's limits, for one owner session on the three synthetic files.

## 8. What is verified before launch, and what only at activation

| Verified in Stage 1 and by the tests | Verifiable only at the first approved activation |
| --- | --- |
| **Boundary probes:** native confinement (forked child), the bridge self-fence, and the application fence. **Native's own isolation proof** under the exact native setup (`native-qualify`). | **Running processes:** the native instance starts in its delegated scope and passes its own controller checks. |
| **Source and records:** the source binding; the manifest; tool and plan copies; the start gates and the preview. | **Bridge path:** the bridge relays for the running application, and the application reaches native. |
| **Activation path (simulated):** terminal refusal, the confirmation, the recheck after it, the activation record, the single-use claim, the stop of every scope on a failed launch, and interactive disposal. | **Running application:** it serves the candidate build; the case list is empty. |
| | **The session itself:** the 3-hour stop on the real scopes, and the before/after production comparison. |
