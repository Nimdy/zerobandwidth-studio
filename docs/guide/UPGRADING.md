# Configuration, upgrades, rollback, backups and uninstalling

Commands on this page run on the DGX, from `~/work/zb-studio/zerobandwidth-studio`, unless a step says otherwise.

## Configuration

The installer's `--app` stage writes a private `.env.local` once, with loopback defaults. It is yours: no installer
or upgrade rewrites it.

| Setting | Written by `--app` | Meaning |
| --- | --- | --- |
| `COCKPIT_HARDWARE_PROFILE` | `dgx-spark` | The host policy. The start command refuses any other value. |
| `COMFY_URL` | `http://127.0.0.1:8188` | Where ComfyUI answers (loopback only) |
| `COMFY_DIR`, `ZB_COMFY_ROOT` | `~/work/zb-studio/ComfyUI` | The ComfyUI installation |
| `COMFY_MODELS_DIR`, `COMFY_INPUT_DIR`, `COMFY_OUTPUT_DIR` | `models`, `input`, `output` under `COMFY_DIR` | Model files, your uploads and inputs, your renders |
| `COMFY_START`, `ZB_STUDIO_DIR` | under `~/work/zb-studio` | ComfyUI's launcher and the installation folder |
| `START_BRAIN`, `NEXT_TELEMETRY_DISABLED` | `0`, `1` | Internal startup settings; leave them |

Settings you may add:

| Setting | Default | Meaning |
| --- | --- | --- |
| `COCKPIT_DB_PATH` | `data/cockpit.db` | The database file (the rest of `data/` does not move with it) |
| `ZB_ALLOWED_HOSTS` | unset | Extra host names a browser may use. Keep it unset unless you know why ([SECURITY.md](../../SECURITY.md)). |
| `ZB_RIEMANN_ENABLED` | on | `0` turns the Riemann Lab off |
| `ZB_RIEMANN_NATIVE_KERNEL` | unset | The built Riemann sample kernel ([INSTALL.md §5](../INSTALL.md#5-optional-components)) |
| `COCKPIT_ENCODE_PROFILE` | unset | `spark-master` turns on the DGX Spark master-quality encode |

After changing `.env.local`, shut the Studio down and start it again ([INSTALL.md §7](../INSTALL.md#7-logging-out-rebooting-and-shutting-down)).

## Upgrading to a new release

An upgrade is a **slot switch with a rollback**. The Studio serves one of two builds, `slot-a` or `slot-b`. An upgrade
builds the new release into the idle slot while the current one keeps serving, then switches. The previous build
stays in place as the rollback.

Before you start:
- Read the release notes. They say whether the release changes dependencies, models or the database, and give any
  extra command.
- **The Studio must be running** (`bash scripts/spark/up-studio.sh`). The upgrade refuses when the current build is
  not serving, because it would have nothing to roll back to.
- The switch waits until no render or other queued job is running (up to four hours).

On the DGX:

```sh
cd ~/work/zb-studio/zerobandwidth-studio
ZB_RELEASE=vX.Y.Z                       # replace with the new release tag
git fetch --tags origin
git rev-parse "$ZB_RELEASE^{commit}"    # must equal the commit in the release notes
ZB_DGX_SSH=local bash scripts/deploy-dgx.sh "$ZB_RELEASE" --plan
ZB_DGX_SSH=local bash scripts/deploy-dgx.sh "$ZB_RELEASE" --note "upgrade to $ZB_RELEASE"
```

`--plan` changes nothing and prints one line: `live … serves slot-b (<build>); deploying <commit> into slot-a`.

`ZB_DGX_SSH=local` runs everything on this machine, with no SSH. The upgrade command does the following:
1. Takes exactly that release's files from Git (`git archive`) and checks their tree.
2. Builds the release into the idle slot.
3. Waits until the queue is idle.
4. Switches, restarting only the web application, and verifies that the new build is the one serving.
5. Installs the release's ComfyUI node packs and runs read-only checks.

ComfyUI, the Director's models and the Forensics service are not restarted by the upgrade.

It ends with the following lines:

```text
DEPLOYED <commit>: slot-a <build> (previous slot-b <build> stays as the rollback)
rollback: python3 -I -B …/scripts/spark/activate-next-slot.py rollback --record …/controlled-deployment
```

**Save the `rollback:` line.**

Afterwards, `git status` in the installation directory lists many changed files. That is expected: the upgrade copied
the new release's files over the ones you first checked out. To see what is served, run
`head -1 .zb-deploy-revision`, or `curl -s http://127.0.0.1:3000/api/health` (its `build` block). Do not run
`git checkout` or `git pull` there.

**Upgrading from another computer.** If you set up the split way of working with `scripts/zb-ready.sh`, run the upgrade
from that computer with your alias, in a checkout of the official repository that has the new tag:

```sh
ZB_DGX_SSH=<your DGX alias> bash scripts/deploy-dgx.sh "$ZB_RELEASE" --note "upgrade to $ZB_RELEASE"
```

Always set `ZB_DGX_SSH`: without it the command uses a built-in default alias name.

**A DGX without access to GitHub.** Make a new bundle on a computer that can reach GitHub, as in
[INSTALL.md §2](../INSTALL.md#2-get-the-source), and copy it over. Then, on the DGX, replace the `git fetch` line above
with:

```sh
git fetch ~/studio.bundle 'refs/tags/*:refs/tags/*'
```

| Refusal | What to do |
| --- | --- |
| `deploy-dgx: unknown commit …` | The tag is not in your checkout: run the `git fetch` line again, and check the tag's spelling. |
| `deploy-dgx: cannot reach … without a password` | You are not on the DGX and the alias does not work. Run `bash scripts/zb-ready.sh` on that computer, or run the upgrade on the DGX with `ZB_DGX_SSH=local`. |
| `deploy-main: … serves no slot yet` | The installation never finished `--build` ([INSTALL.md §4.9](../INSTALL.md#49-the-first-production-build)). |
| `deploy-main: package-lock.json differs from the live tree's …` | The release changes dependencies. See the next section. The Studio was not changed. |
| `deploy-main: the build failed; nothing was switched (log …)` | Read the log it names. The Studio still serves the previous build. |
| `deploy-main: preflight refused; nothing changed (log …)` | Read the last lines it printed. Common causes are `zb-studio-next.service is not active` (start the Studio first), `the queue is not idle` (wait, then try again) and `protected units not active` (start the Studio again so that ComfyUI and Forensics run as before). |
| `the activation did not finish (exit N)` | Exit 1: the switch failed and was rolled back automatically, so the previous build serves. Exit 3: a decision is needed (see Rolling back). Exit 4 or 5: stop and open an Installation problem issue with the output and the record folder it names. |

### A release that changes dependencies

The upgrade refuses a release whose `package-lock.json` differs from the installed one:
`deploy-main: package-lock.json differs from the live tree's: …`. It refuses after copying the release's source into a
new folder under `~/.local/share/zerobandwidth/qualification/` (kept, and named in the message) and before building
anything, so the Studio is unchanged. `--plan` does not detect this; the release notes say when a release changes
dependencies. Install the new dependencies while the Studio is stopped, start it again, then upgrade:

```sh
cd ~/work/zb-studio/zerobandwidth-studio
ZB_STUDIO_ROOT="$PWD" bash scripts/spark/studio-ensure.sh down
git checkout "$ZB_RELEASE" -- package.json package-lock.json
npm ci --no-audit --no-fund
bash scripts/spark/up-studio.sh
ZB_DGX_SSH=local bash scripts/deploy-dgx.sh "$ZB_RELEASE" --note "upgrade to $ZB_RELEASE"
```

Two things follow from this order:
- Between `npm ci` and the switch, the previous build runs on the new dependencies.
- Rolling such an upgrade back restores the previous build and the source files the upgrade replaced, but not the
  dependencies: `node_modules`, `package.json` and `package-lock.json` stay at the new release's.

If the release notes give different steps for that release, follow the release notes.

A release that needs new models or a new installer stage also says so in its notes, with the exact command.

## Rolling back

Run the `rollback:` line that the upgrade printed:

```sh
python3 -I -B ~/work/zb-studio/zerobandwidth-studio/scripts/spark/activate-next-slot.py rollback \
  --record <the record folder from the rollback line>
```

Lost the line? The newest record is:

```sh
ls -dt ~/.local/share/zerobandwidth/qualification/dev-deploy-*/controlled-deployment | head -1
```

The rollback does the following:
- restores the previous build and the files the upgrade replaced;
- removes the files the upgrade added;
- restarts the web application;
- verifies that the previous build serves.

It never restarts the web application while work is queued. With work in the queue it refuses at once, unless you add
`--wait-idle <seconds>` to let it wait. Only the latest upgrade can be rolled back. A record that a later upgrade has
moved past is refused. Exit status 0 means the rollback is verified.

If the upgrade changed the database's structure, the rollback may stop with exit status 3 and ask you. Rolling code
back over newer data is your decision. The record's `rollback/owner-decision.json` says what changed. Run the same
command again with one of these:
- `--owner-decision keep-database` keeps your current data. A recovery copy of it is taken first.
- `--owner-decision restore-snapshot` puts back the database copy taken before the upgrade. Your current database
  files are moved beside it, never deleted.

## Backups

**The repository does not hold your work.** Back it up with the Studio stopped
(`ZB_STUDIO_ROOT="$PWD" bash scripts/spark/studio-ensure.sh down`), so that no file changes while it is copied:

| What | Where (defaults) |
| --- | --- |
| Projects, library, database (with its `-wal`/`-shm` files), Forensics cases, Riemann Lab uploads and exports | `~/work/zb-studio/zerobandwidth-studio/data/` |
| Your stills, clips, audio and exports | `~/work/zb-studio/ComfyUI/output/` |
| Your uploads and frozen render inputs | `~/work/zb-studio/ComfyUI/input/` |
| LoRAs you trained | `~/work/zb-studio/ComfyUI/models/loras/cockpit/` and `~/work/zb-studio/trainers/runs/` |
| Riemann private recovery identities | registered on the host. They are secret: back them up encrypted, or encrypted exports can never be opened again. |
| Your configuration | `~/work/zb-studio/zerobandwidth-studio/.env.local` and `~/.config/systemd/user/zb-*.service` |

For example, to a mounted backup disk at `/media/$USER/backup`:

```sh
B="/media/$USER/backup/zerobandwidth-$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$B"
rsync -a ~/work/zb-studio/zerobandwidth-studio/data ~/work/zb-studio/zerobandwidth-studio/.env.local "$B/app/"
rsync -a ~/work/zb-studio/ComfyUI/output ~/work/zb-studio/ComfyUI/input "$B/comfyui/"
rsync -a ~/work/zb-studio/ComfyUI/models/loras/cockpit "$B/loras/" 2>/dev/null
rsync -a ~/work/zb-studio/trainers/runs "$B/trainer-runs/" 2>/dev/null
```

The last two lines copy nothing if you never trained, which is fine. Start the Studio again afterwards. Downloaded
models can be fetched again, but backing them up saves the download.

Restore into the same paths, with the Studio stopped, before starting it. The records name files by their place
under `input/` and `output/`, so keep the folder layout unchanged.

## Starting over

To clear your work and start fresh, back up first, then use the workspace reset. It moves your work into a sealed
archive that it can restore, rather than deleting it. With the queue idle:

```sh
cd ~/work/zb-studio/zerobandwidth-studio
node scripts/workspace-reset.mjs inventory --manifest /tmp/workspace-manifest.json --report /tmp/workspace-inventory.json
node scripts/workspace-reset.mjs apply --confirm <the digest the inventory printed> --approved-manifest /tmp/workspace-manifest.json
node scripts/workspace-reset.mjs verify --archive <the archive id apply printed>
```

`node scripts/workspace-reset.mjs status` lists the archives. To put one back, run
`node scripts/workspace-reset.mjs restore --archive <id> --confirm RESTORE-<id>`. Archives are kept under
`~/.local/share/zerobandwidth/workspace-archives/` until you delete them. `docs/WORKSPACE_RESET.md` in the source
describes the reset in full.

## Uninstalling

There is no uninstall script. Removal is the manual steps below, in this order.

**First, back up anything you want to keep ([Backups](#backups)).** The steps below delete the following:
- your projects, renders, uploads and trained LoRAs;
- the downloaded models;
- every installed environment.

1. Stop everything and remove the service units:

   ```sh
   cd ~/work/zb-studio/zerobandwidth-studio
   ZB_STUDIO_ROOT="$PWD" bash scripts/spark/studio-ensure.sh down
   bash voice-server/voice-server.sh --stop 2>/dev/null           # if the voice designer was installed
   bash forensics-server/forensics-server.sh stop 2>/dev/null     # if the Forensics tools were installed
   systemctl --user disable --now zb-studio-next.service zb-comfy.service 2>/dev/null
   rm -f ~/.config/systemd/user/zb-studio-next.service ~/.config/systemd/user/zb-comfy.service
   rm -f ~/.config/systemd/user/*.service.d/zb-studio-active.conf
   systemctl --user daemon-reload
   ```

2. Optional: log out of Hugging Face, while its command still exists. The command is removed in the next step.

   ```sh
   ~/work/zb-studio/ComfyUI/venv/bin/hf auth logout
   ```

3. Remove what the installation created. Some folders are made read-only on purpose, for example the pinned provider
   tools and the workspace-reset archives. Make them writable first, or `rm` reports "Permission denied":

   ```sh
   cd ~
   for p in ~/work/zb-studio/zerobandwidth-studio ~/work/zb-studio/ComfyUI ~/work/zb-studio/comfy-node-packs \
            ~/work/zb-studio/models-stage ~/work/zb-studio/trainers ~/cockpit-brain ~/cockpit-audio-venv \
            ~/cockpit-voice-venv ~/.cockpit-voice ~/.local/share/zerobandwidth ~/.local/state/zerobandwidth \
            ~/.config/zb-studio; do
     [ -e "$p" ] && chmod -R u+w "$p" && rm -rf "$p"
   done
   rm -f ~/work/zb-studio/start-comfy.sh
   rmdir ~/work/zb-studio 2>/dev/null
   ```

   | Removed | Made by |
   | --- | --- |
   | `~/work/zb-studio/zerobandwidth-studio` (with `data/`, `.env.local` and both build slots) | the source, `--app`, `--build`, upgrades |
   | `~/work/zb-studio/ComfyUI` (with `models/`, `input/`, `output/`), `comfy-node-packs`, `start-comfy.sh`, `models-stage` | `--comfy`, `--models`, `--services`, the start command |
   | `~/work/zb-studio/trainers` | `--trainers` |
   | `~/cockpit-brain` | `--ai` |
   | `~/cockpit-audio-venv` | `--qa` |
   | `~/cockpit-voice-venv`, `~/.cockpit-voice` | the optional voice designer |
   | `~/.local/share/zerobandwidth` | the Forensics tools, the Riemann providers, upgrade records, workspace-reset archives |
   | `~/.local/state/zerobandwidth`, `~/.config/zb-studio` | the running services |

4. Check that nothing is left:

   ```sh
   systemctl --user list-unit-files 'zb-*'
   ls -d ~/work/zb-studio ~/cockpit-brain ~/cockpit-audio-venv ~/.local/share/zerobandwidth 2>&1
   ```

   Expected: `0 unit files listed.`, and `No such file or directory` for each path.

Left in place on purpose, because other software may use them:
- nvm and its Node (`~/.nvm`, and the two lines added to `~/.bashrc`);
- the system packages from INSTALL §1;
- pip's download cache in `~/.cache/pip`;
- your Hugging Face token, if you skipped step 2 (`~/.cache/huggingface/token`).

Remove them yourself if nothing else needs them. Two settings need root to undo, if you made them:

```sh
sudo loginctl disable-linger "$USER"
sudo rm /etc/sysctl.d/99-zb-spark-studio.conf
```

If you set up the split way of working, the SSH key and the `Host` entry that `scripts/zb-ready.sh` wrote are on your
other computer: `~/.ssh/zerobandwidth_<alias>_ed25519` and a block in `~/.ssh/config` marked
`# ZeroBandwidth Studio`.
