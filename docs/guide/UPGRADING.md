# Configuration, upgrades, rollback and backups

## Configuration

The installer's `--app` stage writes a private `.env.local` with loopback defaults: the hardware profile, the
ComfyUI address and folders, and the Director model ports. Read it before changing anything. It is yours, and no
installer or upgrade rewrites it.

| Setting | Default | Meaning |
| --- | --- | --- |
| `COCKPIT_HARDWARE_PROFILE` | `dgx-spark` (or `rtx5090`) | Which host policy applies |
| `COMFY_URL`, `COMFY_DIR`, `COMFY_MODELS_DIR`, `COMFY_INPUT_DIR`, `COMFY_OUTPUT_DIR` | `http://127.0.0.1:8188`, under `~/work/zb-studio/ComfyUI` | Where ComfyUI runs and keeps models and media |
| `COCKPIT_DB_PATH` | `data/cockpit.db` | The database |
| `ZB_ALLOWED_HOSTS` | unset | Extra host names the browser may use. Keep it unset unless you know why ([SECURITY.md](../../SECURITY.md)). |
| `ZB_RIEMANN_ENABLED` | on | `0` turns the Riemann Lab off |
| `COCKPIT_ENCODE_PROFILE` | unset | `spark-master` turns on the DGX master-quality encode |

Restart the Studio after changing `.env.local`.

## Upgrading to a new release (DGX Spark)

Upgrades are **slot switches with a rollback**. The Studio serves one of two builds (`slot-a` or `slot-b`); an
upgrade builds the new release into the idle slot while the current one keeps serving, then switches. The previous
build stays in place as the rollback.

From your development machine, set up with `scripts/zb-ready.sh` and with the new release checked out:

```sh
ZB_DGX_SSH=<your DGX alias> bash scripts/deploy-dgx.sh <release tag> --note "upgrade to <release tag>"
```

What it does:
1. Sends exactly that release's files (`git archive`) over your SSH alias. The DGX needs no GitHub access.
2. Builds the release into the idle slot.
3. Waits until no render or training job is running.
4. Switches, restarting only the web server, and verifies that the new build is the one serving.

The alias defaults to `spark-dgx`, the name `scripts/zb-ready.sh` suggests. It prints the rollback command at the end. ComfyUI, the Director's models and the Forensics service are not touched.

Working entirely on the DGX? Run the same command with `ZB_DGX_SSH` pointing at the DGX itself (an SSH alias to
`localhost` with your key).

**A release that changes dependencies** (`package-lock.json`) is refused by the deploy, and its release notes say so.
Stop the Studio, run `npm ci` in the installation directory, start it again, then deploy. A release that needs new
models or a new installer stage says so in its notes, with the exact command.

## Rolling back

```sh
python3 -I -B ~/work/zb-studio/zerobandwidth-studio/scripts/spark/activate-next-slot.py rollback \
  --record <deploy record printed by the upgrade>
```

The rollback restores the previous build and the replaced files, restarts the web server and verifies that the
previous build serves.

If the new release changed the database's structure, the rollback stops and asks you, because rolling code back over
newer data is your decision:
- `--owner-decision keep-database` keeps your current data;
- `--owner-decision restore-snapshot` restores the snapshot taken before the upgrade.

## Backups

**The repository does not hold your work.** Back up, with the Studio stopped:

| What | Where (defaults) |
| --- | --- |
| Projects, library, database | `~/work/zb-studio/zerobandwidth-studio/data/` (including `cockpit.db`) |
| Your stills, clips, audio and exports | `~/work/zb-studio/ComfyUI/output/` |
| Your uploads and frozen render inputs | `~/work/zb-studio/ComfyUI/input/` |
| LoRAs you trained | `~/work/zb-studio/ComfyUI/models/loras/cockpit/` and `~/work/zb-studio/trainers/runs/` |
| Riemann Lab uploads and exports | `data/riemann/` |
| Riemann private recovery identities | registered on the host. These are secret: back them up encrypted, or encrypted exports can never be opened again. |
| Your configuration | `.env.local` and `~/.config/systemd/user/zb-*.service` |

Downloaded models can be fetched again, but backing them up saves the download. For a consistent database copy, use
SQLite's backup API (`sqlite3 data/cockpit.db ".backup backup.db"`) while the Studio is stopped.

## Starting over

To clear your work and start fresh, back up first, then use the workspace reset. It moves everything into a sealed
archive it can restore, rather than deleting:
`node scripts/workspace-reset.mjs inventory --manifest <file>`, followed by `apply` with the digest it prints. The
release documentation describes it in full.
