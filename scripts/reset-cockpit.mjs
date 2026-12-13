#!/usr/bin/env node
/**
 * Backup-first public reset for all local Cockpit content.
 *
 * Dry-run (default): node scripts/reset-cockpit.mjs
 * Apply:
 *   node scripts/reset-cockpit.mjs --apply \
 *     --confirm ERASE-ALL-LOCAL-COCKPIT-CONTENT
 *
 * This command never stops services. Apply fails unless Cockpit, ComfyUI, the
 * brain, and the optional VLM are all unambiguously unreachable. It preserves
 * repository templates, source code, downloaded models, and downloaded LoRAs.
 * It backs up and then clears runtime databases/stores, ComfyUI input/output,
 * and only LoRA weights explicitly registered as Cockpit-trained weights.
 *
 * NOT FOR A WORKSPACE THAT HOLDS FORENSIC GOVERNANCE (the DGX). It clears all
 * of data/, and the forensic root inside it carries governance records the
 * native service validates by inode; apply refuses there. Use
 * scripts/workspace-reset.mjs, which archives a workspace by rename and keeps
 * governance in place (docs/WORKSPACE_RESET.md).
 */
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { loadRepoLocalEnv } from "./load-repo-env.mjs";
import { FORENSIC_ADMISSION_DIRECTORY, FORENSIC_GOVERNANCE_ENTRIES } from "./workspace-reset/layout.mjs";

loadRepoLocalEnv();

export const PUBLIC_RESET_CONFIRMATION = "ERASE-ALL-LOCAL-COCKPIT-CONTENT";

const EMPTY_STORES = Object.freeze({
  "db.json": { projects: [] },
  "characters.json": { characters: [] },
  "items.json": { items: [] },
  "locations.json": { locations: [] },
  "signal.json": { tracks: [] },
  "voices.json": { voices: [] },
  "ingredients-renders.json": { renders: [] },
});

const MARKER_FILES = Object.freeze({
  input: "_input_images_will_be_put_here\n",
  output: "_output_images_will_be_put_here\n",
});

function timestamp(value) {
  return value.toISOString().replace(/[:.]/g, "-");
}

function inside(parent, child) {
  const relative = path.relative(parent, child);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

async function exists(filename) {
  try {
    await fs.lstat(filename);
    return true;
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    throw error;
  }
}

async function sha256File(filename) {
  const hash = createHash("sha256");
  const handle = await fs.open(filename, "r");
  try {
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    let position = 0;
    while (true) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, position);
      if (bytesRead === 0) break;
      hash.update(buffer.subarray(0, bytesRead));
      position += bytesRead;
    }
  } finally {
    await handle.close();
  }
  return hash.digest("hex");
}

async function fingerprintTree(root) {
  if (!(await exists(root))) return [];
  const rows = [];
  async function visit(current, relative) {
    const stat = await fs.lstat(current);
    if (stat.isSymbolicLink()) {
      const target = await fs.readlink(current);
      rows.push({
        path: relative,
        kind: "symlink",
        bytes: Buffer.byteLength(target),
        sha256: createHash("sha256").update(`symlink:${target}`).digest("hex"),
      });
      return;
    }
    if (stat.isFile()) {
      rows.push({
        path: relative,
        kind: "file",
        bytes: stat.size,
        sha256: await sha256File(current),
      });
      return;
    }
    if (!stat.isDirectory()) {
      throw new Error(`Reset refuses unsupported filesystem entry: ${current}`);
    }
    const entries = await fs.readdir(current);
    entries.sort();
    if (relative) rows.push({ path: relative, kind: "directory", bytes: 0, sha256: null });
    for (const entry of entries) {
      await visit(path.join(current, entry), relative ? `${relative}/${entry}` : entry);
    }
  }
  await visit(root, "");
  return rows;
}

function fileRows(rows) {
  return rows.filter((row) => row.kind !== "directory");
}

function assertSameFingerprint(source, backup, label) {
  const left = JSON.stringify(fileRows(source));
  const right = JSON.stringify(fileRows(backup));
  if (left !== right) {
    throw new Error(`Backup verification failed for ${label}; no source content was removed.`);
  }
}

function readRegisteredTrainingWeights(databasePath, loraDir) {
  if (!databasePath || !loraDir) return [];
  let db;
  try {
    db = new DatabaseSync(databasePath, { readOnly: true });
    const table = db.prepare(
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'training_weights'",
    ).get();
    if (!table) return [];
    const rows = db.prepare(
      "SELECT DISTINCT weight_ref FROM training_weights WHERE weight_ref IS NOT NULL ORDER BY weight_ref",
    ).all();
    const resolvedRoot = path.resolve(loraDir);
    const weights = [];
    for (const row of rows) {
      const raw = String(row.weight_ref ?? "").trim();
      if (!raw) continue;
      const basename = path.basename(raw);
      if (basename !== raw && path.resolve(raw) !== raw) {
        throw new Error(`Registered training weight has an unsafe relative locator: ${raw}`);
      }
      const candidate = path.resolve(path.isAbsolute(raw) ? raw : path.join(resolvedRoot, basename));
      if (!inside(resolvedRoot, candidate) || candidate === resolvedRoot) {
        throw new Error(`Registered training weight resolves outside models/loras: ${raw}`);
      }
      weights.push(candidate);
    }
    return [...new Set(weights)].sort();
  } catch (error) {
    if (error?.code === "ENOENT" || /unable to open database file/i.test(error?.message ?? "")) return [];
    throw error;
  } finally {
    db?.close();
  }
}

export function createPublicResetConfig(overrides = {}) {
  const root = path.resolve(overrides.root ?? path.dirname(path.dirname(new URL(import.meta.url).pathname)));
  const comfyRoot = path.resolve(overrides.comfyRoot ?? process.env.COMFY_DIR ?? path.join(os.homedir(), "ComfyUI"));
  const dataDir = path.resolve(overrides.dataDir ?? path.join(root, "data"));
  const databasePath = path.resolve(
    overrides.databasePath
      ?? process.env.COCKPIT_DB_PATH
      ?? path.join(dataDir, "cockpit.db"),
  );
  return Object.freeze({
    root,
    dataDir,
    databasePath,
    comfyRoot,
    forensicsRoot: path.resolve(overrides.forensicsRoot ?? (process.env.COCKPIT_FORENSICS_ROOT?.trim() || path.join(dataDir, "forensics"))),
    comfyInputDir: path.resolve(overrides.comfyInputDir ?? path.join(comfyRoot, "input")),
    comfyOutputDir: path.resolve(overrides.comfyOutputDir ?? path.join(comfyRoot, "output")),
    loraDir: path.resolve(overrides.loraDir ?? path.join(comfyRoot, "models", "loras")),
    backupBaseDir: path.resolve(
      overrides.backupBaseDir
        ?? process.env.COCKPIT_RESET_BACKUP_DIR
        ?? path.join(os.homedir(), ".local", "share", "zerobandwidth", "reset-backups"),
    ),
    now: overrides.now ?? (() => new Date()),
    services: overrides.services ?? [
      { name: "cockpit", host: "127.0.0.1", port: 3000 },
      { name: "comfyui", host: "127.0.0.1", port: 8188 },
      { name: "brain", host: "127.0.0.1", port: 8090 },
      { name: "vlm", host: "127.0.0.1", port: 8091 },
    ],
  });
}

export function probeTcpService(service, timeoutMs = 750) {
  return new Promise((resolve) => {
    let settled = false;
    const socket = net.createConnection({ host: service.host, port: service.port });
    const finish = (state, detail) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({ ...service, state, detail });
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish("reachable", "TCP connection accepted"));
    socket.once("timeout", () => finish("indeterminate", "TCP probe timed out"));
    socket.once("error", (error) => {
      if (["ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH"].includes(error?.code)) {
        finish("unreachable", error.code);
      } else {
        finish("indeterminate", error?.code ?? error?.message ?? "probe error");
      }
    });
  });
}

async function inspectServices(config, serviceProbe) {
  return Promise.all(config.services.map((service) => serviceProbe(service)));
}

async function assertServicesStopped(config, serviceProbe) {
  const services = await inspectServices(config, serviceProbe);
  const unsafe = services.filter((service) => service.state !== "unreachable");
  if (unsafe.length > 0) {
    throw new Error(
      `Public reset refused: every local service must be stopped and unambiguously unreachable (${unsafe
        .map((service) => `${service.name}:${service.port}=${service.state}`)
        .join(", ")}).`,
    );
  }
  return services;
}

async function inventorySource(source, backupRelative) {
  const present = await exists(source);
  const stat = present ? await fs.lstat(source) : null;
  if (stat?.isSymbolicLink()) {
    throw new Error(`Reset source must not be a symlink: ${source}`);
  }
  if (stat && !stat.isDirectory() && !stat.isFile()) {
    throw new Error(`Reset source has an unsupported type: ${source}`);
  }
  return { source, backupRelative, present, bytes: stat?.isFile() ? stat.size : null };
}

export async function buildPublicResetInventory(configOrOverrides = {}) {
  const config = configOrOverrides.root && configOrOverrides.services
    ? configOrOverrides
    : createPublicResetConfig(configOrOverrides);
  for (const protectedPath of [config.root, path.join(config.root, "templates"), path.join(config.comfyRoot, "models")]) {
    if (inside(config.dataDir, protectedPath) || inside(config.comfyInputDir, protectedPath) || inside(config.comfyOutputDir, protectedPath)) {
      throw new Error(`Reset source overlaps a protected code/model path: ${protectedPath}`);
    }
  }
  if (
    inside(config.dataDir, config.backupBaseDir)
    || inside(config.comfyInputDir, config.backupBaseDir)
    || inside(config.comfyOutputDir, config.backupBaseDir)
  ) {
    throw new Error("Reset backup directory must be outside every reset source.");
  }

  const trainedWeights = readRegisteredTrainingWeights(config.databasePath, config.loraDir);
  const sources = [
    await inventorySource(config.dataDir, "data"),
    await inventorySource(config.comfyInputDir, "comfy-input"),
    await inventorySource(config.comfyOutputDir, "comfy-output"),
  ];
  for (const [index, source] of trainedWeights.entries()) {
    sources.push(await inventorySource(source, `trained-loras/${index}-${path.basename(source)}`));
  }
  return Object.freeze({ config, sources: Object.freeze(sources), trainedWeights: Object.freeze(trainedWeights) });
}

async function copyAndVerifySource(entry, backupDir) {
  if (!entry.present) return { ...entry, copied: false, entries: 0, bytes: 0 };
  const destination = path.join(backupDir, entry.backupRelative);
  if (!inside(backupDir, destination)) throw new Error("Unsafe backup destination.");
  const before = await fingerprintTree(entry.source);
  await fs.mkdir(path.dirname(destination), { recursive: true });
  await fs.cp(entry.source, destination, {
    recursive: true,
    force: false,
    errorOnExist: true,
    preserveTimestamps: true,
    dereference: false,
  });
  const sourceAfter = await fingerprintTree(entry.source);
  const backup = await fingerprintTree(destination);
  assertSameFingerprint(before, sourceAfter, `${entry.backupRelative} source stability`);
  assertSameFingerprint(before, backup, entry.backupRelative);
  return {
    ...entry,
    copied: true,
    entries: fileRows(before).length,
    bytes: fileRows(before).reduce((sum, row) => sum + row.bytes, 0),
    fingerprint: before,
  };
}

async function recreateEmptyStores(config) {
  await fs.mkdir(config.dataDir, { recursive: true });
  for (const [name, value] of Object.entries(EMPTY_STORES)) {
    await fs.writeFile(path.join(config.dataDir, name), `${JSON.stringify(value, null, 2)}\n`, {
      encoding: "utf8",
      flag: "wx",
      mode: 0o600,
    });
  }
  await fs.mkdir(config.comfyInputDir, { recursive: true });
  await fs.mkdir(config.comfyOutputDir, { recursive: true });
  await fs.writeFile(path.join(config.comfyInputDir, MARKER_FILES.input.trim()), "", { flag: "wx" });
  await fs.writeFile(path.join(config.comfyOutputDir, MARKER_FILES.output.trim()), "", { flag: "wx" });
}

async function removeBackedSources(inventory) {
  const { config } = inventory;
  for (const entry of inventory.sources) {
    if (!entry.present) continue;
    if (entry.source === config.dataDir || entry.source === config.comfyInputDir || entry.source === config.comfyOutputDir) {
      await fs.rm(entry.source, { recursive: true, force: false });
    } else {
      await fs.rm(entry.source, { force: false });
    }
  }
  await recreateEmptyStores(config);
}

/** Governance records in a forensic root this reset would clear (it clears data/). */
export async function forensicGovernanceInScope(config) {
  if (!inside(config.dataDir, config.forensicsRoot)) return [];
  let names = [];
  try {
    names = await fs.readdir(config.forensicsRoot);
  } catch (error) {
    if (error?.code === "ENOENT") return [];
    throw error;
  }
  return names.filter((name) => FORENSIC_GOVERNANCE_ENTRIES.includes(name) || FORENSIC_ADMISSION_DIRECTORY.test(name)).sort();
}

export async function runPublicReset(options = {}) {
  const mode = options.mode ?? "dry-run";
  if (mode !== "dry-run" && mode !== "apply") throw new Error(`Unknown reset mode: ${mode}`);
  const config = options.config ?? createPublicResetConfig(options);
  const serviceProbe = options.serviceProbe ?? probeTcpService;
  const inventory = await buildPublicResetInventory(config);
  const services = mode === "apply"
    ? await assertServicesStopped(config, serviceProbe)
    : await inspectServices(config, serviceProbe);
  const forensicGovernance = await forensicGovernanceInScope(config);
  if (mode === "dry-run") return { mode, mutated: false, inventory, services, forensicGovernance };
  if (forensicGovernance.length) {
    throw new Error(
      `Apply refused: ${config.forensicsRoot} holds forensic governance (${forensicGovernance.join(", ")}), which this public reset would erase. `
        + "Use scripts/workspace-reset.mjs, which archives a workspace and keeps governance in place.",
    );
  }
  if (options.confirmation !== PUBLIC_RESET_CONFIRMATION) {
    throw new Error(`Apply refused. Pass --confirm ${PUBLIC_RESET_CONFIRMATION}.`);
  }

  await assertServicesStopped(config, serviceProbe);
  const stamp = timestamp(config.now());
  const backupDir = path.join(config.backupBaseDir, `cockpit-reset-${stamp}`);
  if (!inside(config.backupBaseDir, backupDir) || await exists(backupDir)) {
    throw new Error(`Reset backup destination already exists or is unsafe: ${backupDir}`);
  }
  await fs.mkdir(backupDir, { recursive: true });

  const copied = [];
  for (const entry of inventory.sources) copied.push(await copyAndVerifySource(entry, backupDir));
  const manifest = {
    kind: "zerobandwidth-public-reset-backup",
    version: 1,
    createdAt: config.now().toISOString(),
    sources: copied.map(({ source, backupRelative, copied: didCopy, entries, bytes, fingerprint }) => ({
      source,
      backupRelative,
      copied: didCopy,
      entries,
      bytes,
      fingerprint,
    })),
  };
  const manifestText = `${JSON.stringify(manifest, null, 2)}\n`;
  await fs.writeFile(path.join(backupDir, "backup-manifest.json"), manifestText, { flag: "wx", mode: 0o600 });
  await fs.writeFile(
    path.join(backupDir, "backup-manifest.sha256"),
    `${createHash("sha256").update(manifestText).digest("hex")}  backup-manifest.json\n`,
    { flag: "wx", mode: 0o600 },
  );

  // Backup may take a long time. Narrow the race window before the first delete.
  await assertServicesStopped(config, serviceProbe);
  await removeBackedSources(inventory);
  return { mode, mutated: true, inventory, services, backupDir, manifest };
}

function parseCli(argv) {
  const apply = argv.includes("--apply");
  const equals = argv.find((value) => value.startsWith("--confirm="));
  const index = argv.indexOf("--confirm");
  const confirmation = equals?.slice("--confirm=".length) ?? (index >= 0 ? argv[index + 1] : null);
  return { mode: apply ? "apply" : "dry-run", confirmation };
}

function formatServices(services) {
  return services.map((service) => `${service.name}=${service.state}`).join(", ");
}

async function main() {
  const result = await runPublicReset(parseCli(process.argv.slice(2)));
  if (result.mode === "dry-run") {
    console.log("── PUBLIC RESET INVENTORY (NO WRITES) ──");
    console.log(`Sources: ${result.inventory.sources.filter((entry) => entry.present).length}`);
    console.log(`Registered trained LoRAs: ${result.inventory.trainedWeights.length}`);
    console.log(`Services: ${formatServices(result.services)}`);
    console.log("Keeps: source, templates, downloaded models, downloaded LoRAs.");
    console.log("Clears after verified backup: data, ComfyUI input/output, registered trained LoRAs.");
    console.log("Nothing changed.");
    console.log(
      `Apply only after stopping every service:\n  node scripts/reset-cockpit.mjs --apply --confirm ${PUBLIC_RESET_CONFIRMATION}`,
    );
    return;
  }
  console.log("── PUBLIC RESET COMPLETE ──");
  console.log(`Verified backup: ${result.backupDir}`);
  console.log("Runtime stores were recreated empty; templates and models were not touched.");
}

const invokedAsScript = process.argv[1]
  && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (invokedAsScript) {
  main().catch((error) => {
    console.error(error?.stack ?? error);
    process.exitCode = 1;
  });
}
