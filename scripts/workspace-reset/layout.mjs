/**
 * WHERE a Studio workspace lives, and what a reset may move.
 *
 * Resolved exactly as the running app resolves it (lib/projects/store-data-dir,
 * lib/server/sqlite, lib/forensics/storage, lib/comfy/comfy-io,
 * lib/training/trainer-backends), so the tool archives what the app actually
 * wrote and nothing else.
 *
 * The target is a FACTORY-FRESH workspace: only what a clean supported install
 * provides. A reset never deletes. It renames entries into an archive on the
 * same filesystem. Two kinds of root:
 *
 *   sweep   every top-level entry is history and is archived (Studio data with
 *           the forensic root inside it, ComfyUI input and output, the drop-ins
 *           added to Studio's unit), apart from ComfyUI's own fixtures;
 *   select  the root also holds installed things that stay (downloaded LoRAs,
 *           the trainer installs, the native service's socket), so only named
 *           history is archived and an entry this file does not recognise is a
 *           REFUSAL, never a guess.
 *
 * The forensic root moves as ONE directory: its governance records are bound by
 * device, inode and ctime (forensics-server/authority_store.py), and a rename of
 * their parent changes none of those, so an archived store is still valid when
 * it is restored. Nothing inside it is ever chmod'ed (see isIdentityBound).
 */
import os from "node:os";
import path from "node:path";

export const ROOT_IDS = Object.freeze(["data", "comfy-input", "comfy-output", "comfy-loras", "trainers", "forensics-state", "next-dropins"]);
export const SWEEP_ROOTS = Object.freeze(new Set(["data", "comfy-input", "comfy-output", "next-dropins"]));

/** A GPU attempt's working copy in the native service's state directory (spatial_candidate_driver.py): history. */
export const FORENSIC_CANDIDATE = /^candidate-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const FORENSIC_STATE_KEEP = Object.freeze(["service.sock", "service.sock.lock"]);

/**
 * Governance the native service reads at construction. A factory-fresh reset
 * archives it with the rest of the forensic root (historical governance must not
 * qualify a new installation); these names stay exported because the public-alpha
 * reset refuses to erase them.
 */
export const FORENSIC_GOVERNANCE_ENTRIES = Object.freeze([
  "authority-generations",
  "authority-generations.anchor.json",
  "authority-generations.lock",
  "d1c-execution-admission.json",
  "gpu-qualification.json",
  "research-scene-admission.json",
  "scene-execution-admission.json",
]);
export const FORENSIC_ADMISSION_DIRECTORY = /^[a-z0-9]+(?:-[a-z0-9]+)*-execution-admissions$/;

/**
 * ComfyUI's own fixtures: git-tracked placeholders, and the `3d` directory its
 * Load3D nodes create at import. Kept when they match; a fixture that has
 * accumulated content is archived and recreated empty.
 */
export const COMFY_FIXTURES = Object.freeze({
  "comfy-input": Object.freeze({ "example.png": "file", "3d": "empty-directory" }),
  "comfy-output": Object.freeze({ "_output_images_will_be_put_here": "file" }),
});

/** Where Studio's adapter import stores the LoRAs it registers (lib/adapters/adapter-import-server.ts). */
export const TRAINED_LORA_DIRECTORY = "cockpit";
/** ComfyUI's own save naming (`<prefix>_00001_.safetensors`): a LoRA a ComfyUI training run wrote, never a download. */
export const COMFY_SAVED_LORA = /_\d{5}_\.safetensors$/;

/** The trainer installs (lib/training/trainer-backends.ts): tools, kept. */
export const TRAINER_TOOLS = Object.freeze(["ai-toolkit", "ltx-trainer"]);
/** Training history at the trainers root: Studio's runs (each with its dataset and checkpoints) and earlier work. */
export const TRAINER_HISTORY = Object.freeze(["runs", "datasets", "probes-preview", "smoke-ladder"]);
export const TRAINER_HISTORY_PATTERN = /^\.review-/;
/** History inside the trainer installs: smoke runs, their configs, probe results, staged datasets and logs. */
export const TRAINER_NESTED_HISTORY = Object.freeze([
  "ai-toolkit/runs",
  "ai-toolkit/probes",
  "ai-toolkit/logs",
  "ai-toolkit/configs",
  "ltx-trainer/datasets",
  "ltx-trainer/logs",
  "ltx-trainer/probes",
]);

export const DEFAULT_ARCHIVE_SUBDIR = path.join(".local", "share", "zerobandwidth", "workspace-archives");

export function inside(parent, child) {
  const relative = path.relative(parent, child);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

function strictlyInside(parent, child) {
  return parent !== child && inside(parent, child);
}

function envPath(env, key) {
  const value = env[key];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export class LayoutRefusal extends Error {
  constructor(message) {
    super(message);
    this.name = "LayoutRefusal";
  }
}

/**
 * The workspace of one app checkout, from that app's environment.
 * `env` is the environment the APP runs with (its unit plus .env.local), not
 * necessarily this process's.
 */
/**
 * `nextDropinDir` is the directory of the drop-ins added to Studio's unit (the
 * CLI reads it from systemd); a supported install writes none.
 */
export function resolveLayout({ appRoot, env = process.env, home = os.homedir(), nextDropinDir = null }) {
  if (typeof appRoot !== "string" || !path.isAbsolute(appRoot)) {
    throw new LayoutRefusal("appRoot must be an absolute path to the app checkout.");
  }
  const root = path.resolve(appRoot);
  const dataDir = path.join(root, "data");
  // lib/server/sqlite.ts: `COCKPIT_DB_PATH?.trim() || <data>/cockpit.db`, resolved by SQLite against the cwd.
  const dbPath = path.resolve(root, envPath(env, "COCKPIT_DB_PATH") ?? path.join("data", "cockpit.db"));
  // lib/forensics/storage.ts: `COCKPIT_FORENSICS_ROOT?.trim() || <cwd>/data/forensics`.
  const forensicsRoot = path.resolve(root, envPath(env, "COCKPIT_FORENSICS_ROOT") ?? path.join("data", "forensics"));
  // lib/comfy/comfy-io.ts: `COMFY_INPUT_DIR ?? ~/ComfyUI/input` (an empty value is not a path).
  const comfyInput = path.resolve(root, envPath(env, "COMFY_INPUT_DIR") ?? path.join(home, "ComfyUI", "input"));
  const comfyOutput = path.resolve(root, envPath(env, "COMFY_OUTPUT_DIR") ?? path.join(home, "ComfyUI", "output"));
  const comfyDir = envPath(env, "COMFY_DIR");
  const comfyModels = path.resolve(root, envPath(env, "COMFY_MODELS_DIR") ?? (comfyDir ? path.join(comfyDir, "models") : path.join(home, "ComfyUI", "models")));
  // lib/training/trainer-backends.ts and lib/adapters/adapter-import-server.ts: one trainers directory.
  const defaultTrainers = path.join(home, "work", "zb-studio", "trainers");
  const trainersDir = path.resolve(envPath(env, "ZB_TRAINERS_DIR") ?? defaultTrainers);
  const importTrainers = path.resolve(envPath(env, "COCKPIT_TRAINERS_DIR") ?? defaultTrainers);
  const archiveBase = path.resolve(envPath(env, "ZB_WORKSPACE_ARCHIVE_DIR") ?? path.join(home, DEFAULT_ARCHIVE_SUBDIR));
  // lib/forensics/service-client.ts: the socket, and with it the native service's state directory.
  const forensicState = envPath(env, "FORENSICS_STATE_DIR") ?? path.join(home, ".local", "state", "zerobandwidth", "forensics");
  const forensicSocket = path.resolve(envPath(env, "FORENSICS_SOCKET") ?? path.join(forensicState, "service.sock"));
  const forensicStateDir = path.dirname(forensicSocket);

  if (path.dirname(dbPath) !== dataDir) {
    throw new LayoutRefusal(`The database (${dbPath}) is not directly inside ${dataDir}; this tool only archives a database that lives in data/.`);
  }
  if (trainersDir !== importTrainers) {
    throw new LayoutRefusal(`ZB_TRAINERS_DIR (${trainersDir}) and COCKPIT_TRAINERS_DIR (${importTrainers}) differ; training history would live in two places.`);
  }
  if (path.dirname(forensicsRoot) !== dataDir) {
    throw new LayoutRefusal(`The forensic root (${forensicsRoot}) is not a direct child of ${dataDir}; this tool moves it as one directory of data/ so its governance keeps its identity.`);
  }

  const roots = [
    { id: "data", path: dataDir },
    { id: "comfy-input", path: comfyInput },
    { id: "comfy-output", path: comfyOutput },
    { id: "comfy-loras", path: path.join(comfyModels, "loras") },
    { id: "trainers", path: trainersDir },
    { id: "forensics-state", path: forensicStateDir },
  ];
  if (nextDropinDir) roots.push({ id: "next-dropins", path: path.resolve(nextDropinDir) });
  for (const a of roots) {
    for (const b of roots) {
      if (a === b) continue;
      if (a.path === b.path) throw new LayoutRefusal(`Roots ${a.id} and ${b.id} are the same directory (${a.path}).`);
      if (strictlyInside(a.path, b.path)) {
        throw new LayoutRefusal(`Root ${b.id} (${b.path}) is inside root ${a.id} (${a.path}).`);
      }
    }
    if (inside(a.path, archiveBase) || inside(archiveBase, a.path)) {
      throw new LayoutRefusal(`The archive base (${archiveBase}) overlaps root ${a.id} (${a.path}).`);
    }
  }

  const keepPaths = [
    { label: "ComfyUI models (base weights; only trained LoRAs move)", path: comfyModels },
    { label: "trainer installs (only their history moves)", path: trainersDir },
    { label: "Next builds", path: path.join(root, ".next") },
    { label: "node_modules", path: path.join(root, "node_modules") },
    { label: "app environment (.env.local)", path: path.join(root, ".env.local") },
  ];

  return Object.freeze({
    appRoot: root,
    dataDir,
    dbPath,
    forensicsRoot,
    forensicSocket,
    comfyInput,
    comfyOutput,
    comfyModels,
    trainersDir,
    archiveBase,
    roots: Object.freeze(roots.map((entry) => Object.freeze({ ...entry, mode: SWEEP_ROOTS.has(entry.id) ? "sweep" : "select" }))),
    keepPaths: Object.freeze(keepPaths.map((entry) => Object.freeze(entry))),
  });
}

/**
 * What happens to one top-level entry of one root.
 * Returns { action: "archive" | "keep" | "separate-root" | "refuse", reason, recreate? }.
 * `context.referencedModels` is the set of model file names the shipped
 * templates load; a LoRA a workflow needs is never archived.
 */
export function classifyEntry(layout, rootId, name, kind, context = {}) {
  const directory = kind === "directory" || kind === "empty-directory";
  if (rootId === "data") {
    if (kind === "symlink") return { action: "refuse", reason: "a symbolic link in data/ could point anywhere; resolve it by hand" };
    if (name === path.basename(layout.forensicsRoot)) {
      return { action: "archive", reason: "the forensic root: case data and historical governance (a fresh install starts without it), moved as one directory" };
    }
    return { action: "archive", reason: "Studio data" };
  }
  if (rootId === "forensics-state") {
    if (FORENSIC_STATE_KEEP.includes(name)) return { action: "keep", reason: "the native service's socket and its lock" };
    if (FORENSIC_CANDIDATE.test(name) && directory) return { action: "archive", reason: "a GPU attempt's working copy (source bundle and logs)" };
    return { action: "refuse", reason: "unrecognised entry in the native service's state directory" };
  }
  if (rootId === "next-dropins") {
    if (kind !== "file") return { action: "refuse", reason: "not a regular drop-in file; resolve it by hand" };
    return { action: "archive", reason: "a drop-in added to Studio's unit after installation (the installer writes none)" };
  }
  if (rootId === "comfy-loras") {
    if (name === TRAINED_LORA_DIRECTORY && directory) return { action: "archive", reason: "trained LoRAs Studio registered (its adapter store)" };
    if (kind === "file" && COMFY_SAVED_LORA.test(name)) {
      if (context.referencedModels?.has(name)) return { action: "refuse", reason: "named like a ComfyUI training output, but a shipped workflow loads it" };
      return { action: "archive", reason: "a LoRA a ComfyUI training run saved; no shipped workflow loads it" };
    }
    return { action: "keep", reason: "installed model" };
  }
  if (rootId === "trainers") {
    if (TRAINER_TOOLS.includes(name) && directory) return { action: "keep", reason: "installed trainer (its history moves separately)" };
    if (TRAINER_HISTORY.includes(name) || TRAINER_HISTORY_PATTERN.test(name)) {
      if (kind === "symlink") return { action: "refuse", reason: "a symbolic link among the training history; resolve it by hand" };
      return { action: "archive", reason: name === "runs" ? "Studio's training runs: datasets, checkpoints, previews" : "earlier training work" };
    }
    return { action: "refuse", reason: "unrecognised entry in the trainers directory: classify it as a tool or as history before resetting" };
  }
  const fixtures = COMFY_FIXTURES[rootId];
  if (!fixtures) throw new Error(`Unknown root id ${rootId}`);
  const fixture = fixtures[name];
  if (fixture === "file" && kind === "file") return { action: "keep", reason: "ComfyUI placeholder (tracked by ComfyUI)" };
  if (fixture === "empty-directory" && kind === "empty-directory") return { action: "keep", reason: "ComfyUI fixture directory (empty)" };
  if (fixture === "empty-directory" && kind === "directory") {
    return { action: "archive", reason: "ComfyUI fixture directory with content", recreate: "directory" };
  }
  if (kind === "symlink") return { action: "refuse", reason: "a symbolic link in a ComfyUI root could point anywhere; resolve it by hand" };
  return { action: "archive", reason: rootId === "comfy-input" ? "ComfyUI input (uploads Studio made)" : "ComfyUI output (renders)" };
}

/**
 * Records the reset never chmods: the forensic governance inside the archived
 * forensic root. The authority store seals file ctimes and modes, so even a
 * chmod back to the same mode would invalidate it. They are fenced by the
 * stopped services, the handle scan and the content and identity checks.
 */
export function isIdentityBound(layout, relPath) {
  const prefix = `data/${path.basename(layout.forensicsRoot)}/`;
  if (!relPath.startsWith(prefix)) return false;
  const top = relPath.slice(prefix.length).split("/")[0];
  return FORENSIC_GOVERNANCE_ENTRIES.includes(top) || FORENSIC_ADMISSION_DIRECTORY.test(top);
}

/** History nested inside a kept entry of a select root, as entry names relative to that root. */
export function nestedHistory(rootId) {
  return rootId === "trainers" ? TRAINER_NESTED_HISTORY : [];
}
