# Workspace reset

`scripts/workspace-reset.mjs` (`npm run workspace:reset -- …`) archives a Studio
workspace and leaves a **factory-fresh** one: only what a clean supported
installation provides. It can put any archived workspace back. It deletes
nothing:
- every move is a rename on the same filesystem;
- every archived file is hashed into a sealed manifest;
- every failure before the seal is rolled back from a journal.

It is the reset for the DGX development app. `scripts/reset-cockpit.mjs` is the
public-alpha reset: it copies and then clears all of `data/`. It refuses to apply
when the forensic root holds governance records, which it always does on the DGX.

## What it touches

Roots are resolved exactly as the app resolves them, from its unit's
`Environment=` and `.env.local`. The drop-in directory comes from systemd.

| Root | Archived | Kept in place | Refused |
| --- | --- | --- | --- |
| `data/` (sweep) | every entry: the database, JSON stores, activity, backups, caches, **and the forensic root as one directory** (case data and historical governance) | nothing | symbolic links; a forensic root that is not a direct child of `data/` |
| `COMFY_INPUT_DIR` (sweep) | every entry | ComfyUI's `example.png` and empty `3d/` | symbolic links |
| `COMFY_OUTPUT_DIR` (sweep) | every entry | `_output_images_will_be_put_here` | symbolic links |
| `<COMFY_MODELS_DIR>/loras` (select) | `cockpit/` (the trained LoRAs Studio registered) and any `*_NNNNN_.safetensors` a ComfyUI training run saved | every downloaded LoRA | a training-named file a shipped template loads |
| trainers directory (select) | `runs/` (Studio's training runs with their datasets and checkpoints), `datasets/`, `probes-preview/`, `smoke-ladder/`, `.review-*`, and inside the installs `ai-toolkit/{runs,probes,logs,configs}` and `ltx-trainer/{datasets,logs,probes}` | the `ai-toolkit` and `ltx-trainer` installs (venv, source, locks, caches, model links) | any other entry |
| native state directory (select; from the forensic socket path) | `candidate-<uuid>/` (GPU attempt working copies) | `service.sock`, `service.sock.lock` | any other entry |
| Studio unit drop-ins (sweep) | every drop-in; the supported installer writes none | nothing | anything that is not a regular file |

**Riemann Lab (added 2026-12-02).** The reset predates Riemann Lab and names none of its roots. Its default object
root, `data/riemann`, moves with the `data/` sweep and its records move with `cockpit.db`, so the two stay together.
A `COCKPIT_RIEMANN_ROOT` set outside `data/` is not touched: after a reset its files remain while the database that
recorded them is fresh. Its providers under `~/.local/share/zerobandwidth/riemann-providers/` are not touched either.

**Never touched:**
- base models;
- downloaded LoRAs and workflows;
- the trainer installs;
- the forensic runtimes and tool capsules;
- research evidence under `~/.local/share/zerobandwidth`;
- every unit file;
- `.env.local`, builds and `node_modules`.

**Why the forensic root moves whole.** Its governance records (authority store,
execution admissions, GPU qualification, research-scene admission) are F5
authority. The supported installation creates none of them. A native service with
an empty root starts and creates only `service-state`, which
`forensics-server/tests/test_authority_store.py` asserts. So a fresh install
starts without them, and F5 capabilities report unavailable with a reason.

The authority store seals its files' device, inode, mode and ctime. A rename of
their parent directory changes none of those, and the reset never chmods them, so
a restored store is accepted again. The apply and the restore both prove it,
ctime included.

**The fresh workspace is what a new install has:**
- `cockpit.db`, created by the app's own `scripts/init-db.ts` (as `npm run db:init`
  does), with zero rows in every table;
- every JSON store absent, which every store reads as empty;
- the style library seeding its built-in styles on first read, exactly as on a new
  install;
- no forensic root; the native service creates it when it starts;
- the native service restarted in its **factory configuration**: the launcher's
  default spatial capsule (`~/.local/share/zerobandwidth/forensics-spatial-v1/…`)
  and no research scenes. Before the reset its captured unit is recorded, and the
  recreated unit must equal that unit with exactly those two values changed;
- Studio's unit running as the installer wrote it. Its drop-ins are archived, and
  systemd is reloaded for them only. The reset refuses if any other unit has edits
  systemd has not loaded.

The generation a workspace was reset into is read from the archive records;
nothing is written into the fresh workspace to say so.

## What an owner authorizes

`inventory --manifest FILE` hashes every file it would archive or keep in a
sweep root and writes the approvable manifest. It prints the **authorization
digest**, which covers:
- every root's directory, by its id: Studio data, ComfyUI input and output, the
  LoRA directory, the trainers directory, the native service's state directory and
  the drop-in directory of Studio's unit;
- every such file's path (its root id and its path inside that root), type, size
  and sha256, and link targets;
- the names of the installed things kept beside the history;
- the database by content: every row of every table, except the three tables the
  idle app writes by itself (`cockpit_kv`, `cockpit_trace_events`,
  `cockpit_worker_instances`). Those were measured on the DGX app.

A new render, a changed file inside an existing directory, a new ledger row, or a
root that now resolves to another directory produces a different digest.

The manifest's schema is `zb-workspace-reset-authorization/v2`. The v1 schema
named nine paths and left out the native state and drop-in directories, so files
under those two roots were bound only by their relative path (#98). A v1 approval
still verifies and applies: the apply rebuilds the body in the approval's own
schema, and the digest function is unchanged, so a recorded v1 digest still
hashes from its manifest. The CLI's `apply` always takes the manifest; only a
caller of `applyReset` that passes the digest alone has it matched in v2 first,
then v1. The `authorized` journal line records which schema matched.

`apply --confirm <digest> --approved-manifest FILE` checks the approval twice:
1. **Before anything stops.** It compares the current listing (path, type, size,
   mtime) and the database content with the manifest. A stale approval refuses
   with no downtime and names what changed.
2. **After the freeze, against the frozen bytes.** It recomputes the digest from
   the sha256 of every file it is about to move and from the database content read
   after the stop. It also checks that the database bytes it archives are the bytes
   whose content it compared. Any difference refuses, rolls back and records the
   difference in `authorization-mismatch.json`.

## The write fence

An empty queue at one instant proves nothing about the next one. After the
gates (digest, Studio's `/api/queue`, ComfyUI's queue, the ledger's terminal-status
whitelist) an apply:

1. **Stops only Studio's Next unit and the native forensic service.** ComfyUI, the
   brain, the VLM and voice keep running.
2. **Reads the ledger again** from the stopped database, and fingerprints its
   content.
3. **Lists every file** with its original mode, then **removes every write bit**,
   except on the governance files, which are never chmod'ed.
4. **Proves the targets are still and unchanged.** No process may hold a working
   directory, descriptor or mapping beneath a target. ComfyUI must have run
   nothing; its newest history entry is unchanged. A second listing must equal the
   first.
5. **Hashes and checks the authorization**, then renames each entry into the
   archive.
6. **Proves the move.** The archive's listing must equal the frozen one (inodes,
   sizes, mtimes), and governance must be unchanged down to its ctime.

From step 4 an unprivileged process can neither open a frozen target for writing
nor keep writing through a handle it already had. The governance files rely on the
stopped service, the handle scan and the identity checks. Two further limits
remain:
- a root-owned process ignores permissions;
- the handle scan cannot read other users' processes, and reports how many it
  could not read.

## Procedure on the DGX

Run it from the app checkout with the app's Node (22.22.2), with nothing on the
ledger:

```sh
cd ~/work/zb-studio/zerobandwidth-studio
node scripts/workspace-reset.mjs inventory --manifest /tmp/workspace-manifest.json --report /tmp/workspace-inventory.json
```

The inventory lists every entry with its action, size and reason. It also
reports any process that would make an apply refuse, such as a LoRA mapping
ComfyUI still holds, and prints the authorization digest. Approve the digest
together with that manifest file, then run:

```sh
node scripts/workspace-reset.mjs apply --confirm <digest> --approved-manifest /tmp/workspace-manifest.json
node scripts/workspace-reset.mjs verify --archive <archive id>
```

The archive is written to `~/.local/share/zerobandwidth/workspace-archives/<id>/`
(or `ZB_WORKSPACE_ARCHIVE_DIR`):

| Path | Contents |
| --- | --- |
| `roots/<root>/` | the archived entries; frozen read-only except the governance files |
| `manifest.json` | every record with its original mode, size, mtime, ctime, inode, sha256 and `bound` flag |
| `manifest.sha256` | binds the manifest |
| `inventory.json` | the dry run the apply started from |
| `journal.jsonl` | every move, every path it creates (its intent first, then its inode), every phase, the authorization check; and for a restore of this archive, every entry returned, an attempt's start, a resume and an undoing |
| `services/captured.json` | the units as they were before the stop, including the native unit file |
| `state.json` | the phase: `listed`, `frozen`, `hashed`, `moved`, `proved`, `fresh`, `sealed`, `restored`, `rolled-back`; a pre-restore archive is `reversing` while a failed restore puts it back |

The archive directory is sealed read-only. Deleting one is an owner decision,
never automatic.

## Restoring

```sh
node scripts/workspace-reset.mjs status
node scripts/workspace-reset.mjs restore --archive <id> --confirm RESTORE-<id>
```

A restore proceeds in four steps:
1. **Re-hashes the archive** and refuses on any difference.
2. **Archives the workspace it is about to replace**, by the same fenced steps, as
   a `pre-restore` archive.
3. **Returns every entry** and puts every original mode back. The returned paths
   have the same inodes and mtimes they had before the reset, and governance keeps
   its ctime.
4. **Restarts the services** that ran just before the restore stopped them, each
   with the configuration recorded in the restored archive, and reloads systemd for
   the returned drop-ins. A service that was down before the restore stays down,
   even if the archive recorded it running. A service the archive recorded as
   stopped has no recorded configuration, so it comes back as it ran before the
   restore.

To return to the replaced workspace afterwards, restore its `pre-restore`
archive.

A restore that fails after it stopped the services undoes itself: every entry it
returned goes back into the archive, found by its recorded inode and frozen as the
archive holds it; the empty ComfyUI fixture it replaced comes back; the replaced
workspace comes back from its `pre-restore` archive; and the services restart as
they ran before the restore.

## When something goes wrong

- **A refusal before anything stops** changes nothing.
- **A refusal or error after the stop and before the seal** is rolled back from the
  journal:
  - every moved entry is returned;
  - every recorded mode is put back;
  - only the paths the run created are removed;
  - the services restart exactly as they were.
- **The process dies between the stop and the seal.** Finish with
  `rollback --archive <id> --confirm ROLLBACK-<id>`. It refuses unless both services
  are stopped (a run that died before it stopped or moved anything needs no stop),
  then restarts them from `services/captured.json`. A path the run
  created is journalled as an intent before it is made, so a process that died
  between making it and recording its inode leaves nothing the rollback has to stop
  at: an intent-only path is removed when it is an empty directory, or the fresh
  database or one of its sidecars whose inode the manifest never recorded while no
  original database stands at its path. Anything else is left and reported.
- **The process dies during a restore, after its pre-restore archive was sealed.**
  The restored archive still says `sealed` while some of its entries are back in the
  workspace, so neither `rollback` nor a second `restore` can act on it; both refuse
  and name the command that does:
  `restore --resume --archive <id> --confirm RESTORE-<id>`. Before anything moves,
  the resume proves the state is the one the restore left, and any difference
  refuses with nothing changed:
  - the process that was restoring is gone. Each run records its pid and its
    start time since boot, so a slow restore is never taken for a dead one, and a
    reused pid does not count. `rollback` applies the same check;
  - the replaced workspace is whole in its sealed `pre-restore` archive;
  - both services are still stopped, and ComfyUI is idle;
  - every entry of the archive is found by the inode its manifest recorded, either
    still in the archive or already back in the workspace, and nothing else stands
    where one has to go;
  - the workspace holds nothing archivable besides the entries already back.

  Then it returns the rest and runs the restore's own proof: modes, listing,
  governance identity and every hash. If the proof fails, the restore is undone as
  above, unless the dead restore had already recorded its proof (`restored.json`):
  then something changed afterwards, and the resume refuses without moving anything
  back. The resume never opens the database, so an archived original comes back
  byte for byte. Do not start Studio by hand on a half-restored workspace; run the
  resume.
- **The process dies while a failed restore is undone.** While the `pre-restore`
  archive is still `sealed`, `restore --resume` takes the restore up again, and
  undoes it again if it still cannot finish. Once that archive is `reversing`,
  `rollback --archive <pre-restore id> --confirm ROLLBACK-<pre-restore id>` finishes
  putting the replaced workspace back.
- **An apply or a restore refuses while an operation is unfinished.** It would
  archive a half-moved workspace and capture the services the interrupted run had
  stopped. `status` marks every unfinished operation with the command that finishes
  it.
- **The services do not start after a completed apply or restore.** The archive is
  sealed and the workspace is in place. Fix the cause, then run
  `start-services --archive <id>`. It starts them with the same unit checks: the
  factory configuration after a reset; after a restore, the services that ran just
  before it, configured as archived. Or restore.
- **The native unit comes back different from the captured one**, for instance
  after `forensics-server.sh` changed its `systemd-run` line. Studio is still started,
  and one error names both outcomes. Restoring an older archive or running
  `start-services` no longer leaves Studio stopped. Fix the native unit, then run
  `start-services` again.

The tool refuses to stop a Next unit whose working directory is not the
`--app-root` being reset. Rehearsals against disposable copies use their own units
through `--next-unit`, `--forensics-unit`, `--env-unit`, `--next-dropin-dir`,
`--next-url` and `--comfy-url`.
