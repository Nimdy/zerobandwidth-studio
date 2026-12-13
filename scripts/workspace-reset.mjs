#!/usr/bin/env node
/**
 * Archive a Studio workspace and start from a fresh one — reversibly.
 *
 *   inventory [--manifest FILE]     dry run: what would be archived, kept, refused. With --manifest it hashes
 *                                   every file and writes the manifest an owner approves, and prints its digest
 *   apply --confirm <digest> --approved-manifest FILE
 *                                   archive (by rename, hashed, sealed) and leave a factory-fresh workspace;
 *                                   refuses unless the frozen workspace still hashes to the approved digest
 *   verify --archive <id>           re-hash an archive against its manifest
 *   restore --archive <id> --confirm RESTORE-<id>
 *                                   archive the current workspace, then put <id> back
 *   restore --resume --archive <id> --confirm RESTORE-<id>
 *                                   finish a restore of <id> whose process died after its pre-restore archive was
 *                                   sealed; if it cannot finish, it is undone as a failing restore undoes itself
 *   rollback --archive <id> --confirm ROLLBACK-<id>
 *                                   finish undoing an apply, or a restore before its pre-restore seal, whose process
 *                                   died, or a restore that died while being undone
 *   start-services --archive <id>   start Studio and the native service after a completed apply or restore whose
 *                                   own restart failed, with the same unit checks: the factory configuration after a
 *                                   reset; after a restore, each service that ran before the restore, configured as
 *                                   archived
 *   status                          list archives, and the command that finishes any unfinished operation
 *
 * Nothing is deleted. Studio's data, its forensic root (governance included),
 * ComfyUI input and output, the trained LoRAs and the training history move into
 * a sealed archive; base models, the trainer installs, research evidence and
 * every other path stay where they are. See docs/WORKSPACE_RESET.md. This is NOT scripts/reset-cockpit.mjs, the
 * public-alpha reset, which must not be used on the DGX.
 *
 * Common options:
 *   --app-root DIR        the app checkout (default: current directory)
 *   --env-unit UNIT       read the app's environment from this systemd user unit (default zb-studio-next.service)
 *   --env-none            use this process's environment and the app's .env.local instead
 *   --next-unit UNIT      Studio's unit (default zb-studio-next.service)
 *   --next-dropin-dir DIR the drop-in directory of Studio's unit (default: read from systemd)
 *   --forensics-unit UNIT the native forensic unit (default zb-forensics.service)
 *   --next-url URL        Studio's URL (default http://127.0.0.1:3000)
 *   --comfy-url URL       ComfyUI (default: the app's COMFY_URL, else http://127.0.0.1:8188)
 *   --hash-concurrency N  parallel hash streams (default 4)
 *   --json                print the full JSON result
 *   --report FILE         also write the JSON result to FILE (inventory)
 *   --manifest FILE       inventory: hash every file and write the approvable manifest to FILE
 *   --approved-manifest FILE  apply: the manifest the owner approved (its digest must equal --confirm)
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { resolveLayout } from "./workspace-reset/layout.mjs";
import { takeInventory } from "./workspace-reset/inventory.mjs";
import { applyReset, listArchives, restoreArchive, resumeRestore, rollbackOperation, startServices, verifyArchive } from "./workspace-reset/archive.mjs";
import { initDatabaseWithApp } from "./workspace-reset/fresh.mjs";
import { approvedManifest, authorizationDigest } from "./workspace-reset/authorization.mjs";
import { appEnvironment, comfyClient, dropinDirOf, systemdServices } from "./workspace-reset/host.mjs";

const COMMANDS = new Set(["inventory", "apply", "verify", "restore", "rollback", "start-services", "status"]);
const VALUE_FLAGS = new Set(["--app-root", "--env-unit", "--next-unit", "--forensics-unit", "--next-url", "--comfy-url", "--hash-concurrency", "--confirm", "--archive", "--report", "--manifest", "--approved-manifest", "--next-dropin-dir"]);
const BOOLEAN_FLAGS = new Set(["--env-none", "--json", "--resume"]);

export function parseArgs(argv) {
  const [command, ...rest] = argv;
  if (!COMMANDS.has(command)) throw new Error(`Usage: workspace-reset.mjs <${[...COMMANDS].join("|")}> [options]`);
  const options = { command };
  for (let index = 0; index < rest.length; index += 1) {
    const flag = rest[index];
    if (BOOLEAN_FLAGS.has(flag)) {
      options[flag.slice(2)] = true;
    } else if (VALUE_FLAGS.has(flag)) {
      const value = rest[index + 1];
      if (value === undefined || value.startsWith("--")) throw new Error(`${flag} needs a value`);
      options[flag.slice(2)] = value;
      index += 1;
    } else {
      throw new Error(`Unknown option ${flag}`);
    }
  }
  return options;
}

function formatBytes(bytes) {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(unit ? 1 : 0)} ${units[unit]}`;
}

function printInventory(report) {
  const lines = [];
  for (const root of report.roots) {
    lines.push(`\n${root.id}  ${root.path}${root.exists ? "" : "  (absent)"}`);
    for (const entry of root.entries) {
      const size = entry.files !== undefined ? `  ${entry.files} files, ${formatBytes(entry.bytes)}` : "";
      lines.push(`  ${entry.action.padEnd(13)} ${entry.name}${entry.kind.includes("directory") ? "/" : ""}${size}  — ${entry.reason}`);
    }
  }
  lines.push("");
  lines.push(`archive: ${report.totals.archive.entries} entries, ${report.totals.archive.files} files, ${formatBytes(report.totals.archive.bytes)}`);
  lines.push(`keep:    ${report.totals.keep.entries} entries, ${report.totals.keep.files} files, ${formatBytes(report.totals.keep.bytes)}`);
  lines.push(`keep paths outside the roots: ${report.layout.keepPaths.map((entry) => entry.path).join(", ")}`);
  lines.push(`archive base: ${report.layout.archiveBase}`);
  if (report.database) lines.push(`database: ${report.database.tables} tables, ${report.database.rows} rows (bound by content, except ${report.database.volatileTables.join(", ")})`);
  if (report.holders?.length) lines.push(`holders now: ${report.holders.map((holder) => `pid ${holder.pid} ${holder.command.split(" ")[0]}`).join(", ")} (the apply stops Studio and the native service first; any other holder makes it refuse)`);
  if (report.generation) lines.push(`generation: reset into ${report.generation.archiveId}; ${report.generation.pristine ? "factory-fresh" : `used (${report.generation.reasons.slice(0, 4).join("; ")})`}`);
  if (report.refusals.length) {
    lines.push(`\nREFUSALS (${report.refusals.length}) — apply will not run:`);
    for (const refusal of report.refusals) lines.push(`  ${refusal.root ?? ""}${refusal.entry ? ` ${refusal.entry}` : ""}: ${refusal.reason}`);
  }
  lines.push(report.authorizationDigest ? `\nauthorization digest: ${report.authorizationDigest}` : "\n(no authorization digest: run with --manifest FILE to hash every file and produce one)");
  return lines.join("\n");
}

async function context(options) {
  const appRoot = path.resolve(options["app-root"] ?? process.cwd());
  const envUnit = options["env-none"] ? null : options["env-unit"] ?? "zb-studio-next.service";
  const appEnv = options["env-none"] ? { ...(await appEnvironment({ appRoot, unit: null })), ...process.env } : await appEnvironment({ appRoot, unit: envUnit });
  const env = { ...appEnv, ZB_WORKSPACE_ARCHIVE_DIR: process.env.ZB_WORKSPACE_ARCHIVE_DIR ?? appEnv.ZB_WORKSPACE_ARCHIVE_DIR };
  const nextUnit = options["next-unit"] ?? "zb-studio-next.service";
  const nextDropinDir = options["next-dropin-dir"] ?? (options["env-none"] ? null : await dropinDirOf(nextUnit));
  const layout = resolveLayout({ appRoot, env, nextDropinDir });
  const log = (line) => process.stderr.write(`[workspace-reset] ${line}\n`);
  const services = systemdServices({
    appRoot: layout.appRoot,
    forensicsRoot: layout.forensicsRoot,
    nextUnit,
    forensicsUnit: options["forensics-unit"] ?? "zb-forensics.service",
    nextUrl: options["next-url"] ?? "http://127.0.0.1:3000",
    log,
  });
  const comfyUrl = options["comfy-url"] ?? env.COMFY_URL ?? "http://127.0.0.1:8188";
  const deps = {
    services,
    comfy: comfyClient(comfyUrl),
    initDatabase: (dbPath) => initDatabaseWithApp({ sourceRoot: layout.appRoot, dbPath }),
    hashConcurrency: Number(options["hash-concurrency"] ?? 4),
    log,
  };
  return { layout, deps, services };
}

export async function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  if (options.resume && options.command !== "restore") throw new Error("--resume only goes with restore.");
  const { layout, deps } = await context(options);
  let result;
  switch (options.command) {
    case "inventory": {
      const inventory = await takeInventory(layout, { hash: Boolean(options.manifest), hashConcurrency: deps.hashConcurrency });
      const report = inventory.report;
      result = report;
      if (options.report) await fs.writeFile(options.report, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600, flag: "wx" });
      if (options.manifest) await fs.writeFile(options.manifest, `${JSON.stringify(approvedManifest(layout, inventory))}\n`, { mode: 0o400, flag: "wx" });
      if (!options.json) process.stdout.write(`${printInventory(report)}\n`);
      break;
    }
    case "apply": {
      if (!options.confirm || !options["approved-manifest"]) throw new Error("apply needs --confirm <authorization digest> --approved-manifest <the manifest inventory wrote>.");
      const approved = JSON.parse(await fs.readFile(options["approved-manifest"], "utf8"));
      if (authorizationDigest(approved.body) !== options.confirm) throw new Error("The approved manifest does not hash to --confirm.");
      result = await applyReset({ layout, confirm: options.confirm, approved, deps });
      if (!options.json) {
        process.stdout.write(`Reset complete. Archive: ${result.archiveDir}\n`);
        process.stdout.write(`Restore with: node scripts/workspace-reset.mjs restore --archive ${result.archiveId} --confirm RESTORE-${result.archiveId}\n`);
      }
      break;
    }
    case "verify": {
      if (!options.archive) throw new Error("verify needs --archive <id>.");
      const verification = await verifyArchive(path.join(layout.archiveBase, options.archive), { hashConcurrency: deps.hashConcurrency });
      result = { ok: verification.ok, restored: verification.restored, files: verification.files, bytes: verification.bytes, problems: verification.problems };
      if (!options.json) {
        process.stdout.write(verification.restored ? `${options.archive} was restored; nothing to verify in place.\n`
          : verification.ok ? `${options.archive}: OK — ${verification.files} files, ${formatBytes(verification.bytes)} match the manifest.\n`
          : `${options.archive}: FAILED\n  ${verification.problems.slice(0, 20).join("\n  ")}\n`);
      }
      if (!verification.ok) process.exitCode = 1;
      break;
    }
    case "restore": {
      if (!options.archive || !options.confirm) throw new Error(`restore needs ${options.resume ? "--resume " : ""}--archive <id> --confirm RESTORE-<id>.`);
      if (options.resume) {
        result = await resumeRestore({ layout, archiveId: options.archive, confirm: options.confirm, deps });
        if (!options.json) process.stdout.write(`Finished the interrupted restore of ${result.restored}: ${result.alreadyBack} entries were already back, ${result.returnedNow} returned now (${result.files} files proved). The replaced workspace is archived as ${result.preRestoreArchiveId}.\n`);
      } else {
        result = await restoreArchive({ layout, archiveId: options.archive, confirm: options.confirm, deps });
        if (!options.json) process.stdout.write(`Restored ${result.restored} (${result.files} files). The replaced workspace is archived as ${result.preRestoreArchiveId}.\n`);
      }
      break;
    }
    case "rollback": {
      if (!options.archive || options.confirm !== `ROLLBACK-${options.archive}`) throw new Error("rollback needs --archive <id> --confirm ROLLBACK-<id>.");
      result = await rollbackOperation({ layout, archiveId: options.archive, confirm: options.confirm, deps });
      if (!options.json) process.stdout.write(`Rolled back ${result.rollback.returned.length} entries; removed ${result.rollback.removed.length} created paths.\n`);
      break;
    }
    case "start-services": {
      if (!options.archive) throw new Error("start-services needs --archive <id>.");
      result = await startServices({ layout, archiveId: options.archive, deps });
      if (!options.json) process.stdout.write(`Started (${result.configuration} configuration; running what ran ${result.activity}): ${JSON.stringify(result.started)}\n`);
      break;
    }
    case "status": {
      result = await listArchives(layout);
      if (!options.json) {
        for (const archive of result) {
          const unfinished = archive.unfinished ? `  UNFINISHED (${archive.unfinished.kind}): run ${archive.unfinished.next}` : "";
          process.stdout.write(`${archive.archiveId}  ${archive.purpose ?? "?"}  ${archive.phase}  ${archive.createdAt ?? ""}${unfinished}\n`);
        }
      }
      break;
    }
    default:
      throw new Error(`Unknown command ${options.command}`);
  }
  if (options.json) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  return result;
}

const invokedAsScript = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (invokedAsScript) {
  main().catch((error) => {
    process.stderr.write(`[workspace-reset] ${error.name === "ResetRefusal" ? "REFUSED" : "FAILED"}: ${error.message}\n`);
    if (error.reversed) process.stderr.write(`[workspace-reset] undone: ${error.reversed.length} restored entries went back into their archive\n`);
    if (error.rollback) process.stderr.write(`[workspace-reset] rolled back: returned ${error.rollback.returned.length} entries, removed ${error.rollback.removed.length} created paths\n`);
    if (error.undoFailed) process.stderr.write(`[workspace-reset] THE RESTORE WAS NOT UNDONE: ${error.undoFailed}. Run status for the command that finishes it.\n`);
    if (error.restart && !error.restart.started) process.stderr.write(`[workspace-reset] SERVICES DID NOT RESTART: ${error.restart.error}\n`);
    if (error.details?.refusals) for (const refusal of error.details.refusals) process.stderr.write(`  ${refusal.root ?? ""} ${refusal.entry ?? ""}: ${refusal.reason}\n`);
    process.exitCode = 1;
  });
}
