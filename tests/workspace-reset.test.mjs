import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
  linkSync,
  symlinkSync,
} from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import { resolveLayout, LayoutRefusal } from "../scripts/workspace-reset/layout.mjs";
import { takeInventory } from "../scripts/workspace-reset/inventory.mjs";
import {
  applyReset,
  listArchives,
  ResetRefusal,
  restartCapture,
  restoreArchive,
  resumeRestore,
  rollbackArchive,
  rollbackOperation,
  startServices,
  unfinishedOperations,
  verifyArchive,
} from "../scripts/workspace-reset/archive.mjs";
import {
  approvedManifest,
  AUTHORIZATION_SCHEMA,
  AUTHORIZATION_SCHEMA_V1,
  authorizationBody,
  authorizationDigest,
  boundDatabase,
  VOLATILE_TABLES,
} from "../scripts/workspace-reset/authorization.mjs";
import { findActiveWork } from "../scripts/workspace-reset/fence.mjs";
import { freezeRecords, listEntry } from "../scripts/workspace-reset/tree.mjs";
import { initDatabaseWithApp, inspectDatabase } from "../scripts/workspace-reset/fresh.mjs";
import { describeForensicUnit, execStartArgv, factoryUnitText, parseDotEnv, parseSystemdEnvironment, systemdServices } from "../scripts/workspace-reset/host.mjs";
import { parseArgs } from "../scripts/workspace-reset.mjs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SANDBOX = mkdtempSync(path.join(os.tmpdir(), "zb-workspace-reset-test-"));
const SIDE_CARS = /\/cockpit\.db-(wal|shm|journal)$/;
const RUN_ID = "13d4d6a5-f53d-431e-b115-3ff0b56dacc3";

function makeWritable(target) {
  let stat;
  try {
    stat = lstatSync(target);
  } catch {
    return;
  }
  if (stat.isSymbolicLink()) return;
  chmodSync(target, (stat.mode & 0o7777) | 0o700);
  if (stat.isDirectory()) for (const name of readdirSync(target)) makeWritable(path.join(target, name));
}

after(() => {
  makeWritable(SANDBOX);
  rmSync(SANDBOX, { recursive: true, force: true });
});

/** Isolated env for anything that runs the app's own code: never the repo's data/. */
function isolatedAppEnv(dataDir) {
  return {
    NODE_TEST_CONTEXT: "workspace-reset",
    ZB_TEST_PROJECT_DATA_DIR: dataDir,
    ZB_TEST_INGREDIENTS_DATA_DIR: dataDir,
  };
}

function initDb(dbPath) {
  return initDatabaseWithApp({ sourceRoot: REPO, dbPath, extraEnv: isolatedAppEnv(path.dirname(dbPath)) });
}

let fixtureCounter = 0;

/**
 * A complete used workspace: a real-schema database with a row in it, populated
 * JSON stores, a forensic root with governance and case data, ComfyUI input and
 * output with fixtures, trained and downloaded LoRAs, trainer installs with
 * their history, and a workflow template naming the LoRA it loads.
 */
function makeWorkspace({ realDb = true } = {}) {
  fixtureCounter += 1;
  const base = path.join(SANDBOX, `ws-${fixtureCounter}`);
  const app = path.join(base, "app");
  const data = path.join(app, "data");
  const forensics = path.join(data, "forensics");
  const comfy = path.join(base, "ComfyUI");
  const trainers = path.join(base, "trainers");
  const write = (file, content, mode = 0o664) => {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, content);
    chmodSync(file, mode);
  };
  mkdirSync(data, { recursive: true });
  const stamp = "2026-10-01T00:00:00.000Z";
  write(path.join(app, "templates", "ltx25-lab-dev-i2v-two-stage.json"), JSON.stringify({ "12": { inputs: { lora_name: "ltx-2.5-22b-distilled-lora-450-bf16.safetensors" } } }));
  write(path.join(data, "db.json"), JSON.stringify({ projects: [{ id: "p1", name: "Signal Room", createdAt: stamp, updatedAt: stamp, shots: [] }] }));
  write(path.join(data, "characters.json"), JSON.stringify({ characters: [{ id: "c1", name: "Zero", createdAt: stamp, updatedAt: stamp }] }));
  write(path.join(data, "styles.json"), JSON.stringify({ styles: [{ id: "s1", name: "Gouache", builtin: false, createdAt: stamp, updatedAt: stamp }], seededAt: stamp }));
  write(path.join(data, "activity", "p1.jsonl"), "{}\n");
  write(path.join(data, "backups", "db-1.json"), "{}\n");
  if (realDb) {
    initDb(path.join(data, "cockpit.db"));
    const db = new DatabaseSync(path.join(data, "cockpit.db"));
    db.prepare("INSERT INTO cockpit_kv (key, value, updated_at) VALUES (?, ?, ?)").run("fixture", "kept", stamp);
    db.close();
  } else {
    const db = new DatabaseSync(path.join(data, "cockpit.db"));
    db.exec("CREATE TABLE cockpit_jobs (id TEXT, status TEXT); INSERT INTO cockpit_jobs VALUES ('j1', 'succeeded');");
    db.exec("CREATE TABLE cockpit_trace_events (id TEXT); CREATE TABLE cockpit_kv (key TEXT, value TEXT);");
    db.exec("CREATE TABLE director_ledger (id TEXT, status TEXT, updated_at TEXT); INSERT INTO director_ledger VALUES ('d1', 'open', '2026-10-01');");
    db.close();
  }
  mkdirSync(forensics, { mode: 0o700 });
  chmodSync(forensics, 0o700);
  write(path.join(forensics, "authority-generations", "witness.jsonl"), "{\"generation\":1}\n", 0o600);
  chmodSync(path.join(forensics, "authority-generations"), 0o700);
  write(path.join(forensics, "authority-generations.anchor.json"), "{\"schema\":\"anchor\"}", 0o600);
  write(path.join(forensics, "authority-generations.lock"), "", 0o600);
  write(path.join(forensics, "gpu-qualification.json"), "{}", 0o600);
  write(path.join(forensics, "research-scene-admission.json"), "{}", 0o600);
  write(path.join(forensics, "capacity-execution-admissions", "a.json"), "{}", 0o600);
  chmodSync(path.join(forensics, "capacity-execution-admissions"), 0o700);
  for (const [dir, file, content] of [
    ["originals", "ab/abcdef", "evidence-bytes"],
    ["derived", "x/y.json", "{\"derived\":true}"],
    ["exports", "report.pdf", "%PDF-1.7"],
    ["scratch", "attempt/outputs/z.bin", "scratch"],
    ["service-state", "attempt.json", "{}"],
  ]) {
    write(path.join(forensics, dir, file), content, 0o600);
    chmodSync(path.join(forensics, dir), 0o700);
  }
  write(path.join(comfy, "input", "ltx_reference_a.png"), "png-a");
  write(path.join(comfy, "input", "example.png"), "example");
  mkdirSync(path.join(comfy, "input", "3d"), { recursive: true });
  write(path.join(comfy, "input", "zerobandwidth-runs", "r.txt"), "run");
  write(path.join(comfy, "output", "video", "clip_00001_.mp4"), "mp4-bytes");
  write(path.join(comfy, "output", "zb_spike_00001_.png"), "png");
  write(path.join(comfy, "output", "_output_images_will_be_put_here"), "");
  // Models: trained LoRAs (Studio's adapter store and a ComfyUI training save) beside downloads.
  write(path.join(comfy, "models", "loras", "cockpit", "0aebe7d0.safetensors"), "trained-character-weights", 0o444);
  write(path.join(comfy, "models", "loras", "z-image-lora-e47144_00001_.safetensors"), "comfy-trained-weights", 0o600);
  write(path.join(comfy, "models", "loras", "ltx-2.5-22b-distilled-lora-450-bf16.safetensors"), "downloaded-lora");
  write(path.join(comfy, "models", "loras", "put_loras_here"), "");
  write(path.join(comfy, "models", "checkpoints", "base.safetensors"), "base-model");
  // Trainers: two installs (tools) with history inside them, and history beside them.
  write(path.join(trainers, "ai-toolkit", "venv", "bin", "python"), "#!python", 0o775);
  write(path.join(trainers, "ai-toolkit", "src", "run.py"), "print()");
  write(path.join(trainers, "ai-toolkit", "venv-lock.txt"), "torch==2");
  write(path.join(trainers, "ai-toolkit", "runs", "smoke-bf16-f1", "smoke.safetensors"), "smoke-weights");
  write(path.join(trainers, "ai-toolkit", "configs", "smoke-bf16-f1.yaml"), "steps: 1");
  write(path.join(trainers, "ai-toolkit", "logs", "install.log"), "ok");
  write(path.join(trainers, "ltx-trainer", "venv", "lib", "x.py"), "x");
  write(path.join(trainers, "ltx-trainer", "cache", "uv", "wheel.whl"), "wheel");
  write(path.join(trainers, "ltx-trainer", "datasets", "bandwidth-smoke", "a.png"), "frame");
  write(path.join(trainers, "runs", RUN_ID, "dataset", "stills", "1.png"), "still-1");
  write(path.join(trainers, "runs", RUN_ID, "dataset", "stills", "1.txt"), "hzero stands");
  write(path.join(trainers, "runs", RUN_ID, "output", "lora.safetensors"), "run-weights");
  write(path.join(trainers, "datasets", "bw-smoke-2026-09-28", "a.png"), "frame");
  write(path.join(trainers, "smoke-ladder", "results", "r.json"), "{}");
  write(path.join(trainers, ".review-2026-09-27", "originals", "o.png"), "o");
  // The native service's state directory (its socket stays; GPU attempt copies go) and Studio's unit drop-ins.
  const state = path.join(base, "state", "forensics");
  write(path.join(state, "service.sock.lock"), "", 0o600);
  write(path.join(state, `candidate-${RUN_ID}`, "attempt", "gpu-runtime.json"), "{}", 0o600);
  const dropins = path.join(base, "systemd", "zb-studio-next.service.d");
  write(path.join(dropins, "90-lego-finish-viewer.conf"), "[Service]\nEnvironment=\"FORENSICS_RESEARCH_SCENES=lego-30k/v1\"\n", 0o644);
  const env = {
    COMFY_DIR: comfy,
    COMFY_INPUT_DIR: path.join(comfy, "input"),
    COMFY_OUTPUT_DIR: path.join(comfy, "output"),
    COMFY_MODELS_DIR: path.join(comfy, "models"),
    ZB_TRAINERS_DIR: trainers,
    COCKPIT_TRAINERS_DIR: trainers,
    ZB_WORKSPACE_ARCHIVE_DIR: path.join(base, "archives"),
    FORENSICS_STATE_DIR: state,
  };
  const layout = resolveLayout({ appRoot: app, env, home: base, nextDropinDir: dropins });
  return { base, app, data, forensics, comfy, trainers, state, dropins, env, layout };
}

/** Every path under `root` with its bytes and metadata, excluding the archive base and DB sidecars. */
function snapshot(root, { exclude = [] } = {}) {
  const result = {};
  const visit = (absolute) => {
    if (exclude.some((prefix) => absolute === prefix || absolute.startsWith(`${prefix}/`))) return;
    if (SIDE_CARS.test(absolute)) return;
    const stat = lstatSync(absolute, { bigint: true });
    const key = path.relative(root, absolute) || ".";
    const entry = { mode: Number(stat.mode & 0o7777n), ino: String(stat.ino), mtimeNs: String(stat.mtimeNs), size: Number(stat.size) };
    if (stat.isFile()) entry.sha256 = createHash("sha256").update(readFileSync(absolute)).digest("hex");
    if (key !== ".") result[key] = entry;
    if (stat.isDirectory()) {
      // A directory's own mtime and size move when entries are renamed out of it; its children carry the proof.
      if (key !== ".") {
        delete entry.mtimeNs;
        delete entry.size;
      }
      for (const name of readdirSync(absolute)) visit(path.join(absolute, name));
    }
  };
  visit(root);
  return result;
}

function workspaceSnapshot(ws) {
  return snapshot(ws.base, { exclude: [path.join(ws.base, "archives"), path.join(ws.base, "approved.json")] });
}

/** Services that record what is asked of them; `stop` returns `capture`, as the host returns what it found running. */
function fakeServices({ capture = { fake: true } } = {}) {
  const calls = [];
  const starts = [];
  return {
    calls,
    starts,
    preflight: async () => calls.push("preflight"),
    stop: async () => {
      calls.push("stop");
      return structuredClone(capture);
    },
    assertStopped: async () => calls.push("assertStopped"),
    start: async (captured, options = {}) => {
      calls.push("start");
      starts.push({ captured, configuration: options.configuration ?? null });
      return { fake: true };
    },
  };
}

/*
 * Two DIFFERENT captures (#98 item 7): what ran when a workspace was archived, and what
 * runs just before it is restored. With one shared value no test could tell which a
 * restart followed. They differ on purpose: Studio was down when the workspace was
 * archived and runs before the restore; the native unit runs in both, configured
 * differently.
 */
const ARCHIVED_SERVICES = Object.freeze({
  next: { unit: "zb-studio-next.service", wasActive: false, mainPid: null, source: "archive" },
  forensics: { unit: "zb-forensics.service", wasActive: true, mainPid: 11, unitText: "the native unit archived with the workspace", launch: { environment: { FORENSICS_RESEARCH_SCENES: "lego-30k/v1" } }, source: "archive" },
});
const CURRENT_SERVICES = Object.freeze({
  next: { unit: "zb-studio-next.service", wasActive: true, mainPid: 21, source: "current" },
  forensics: { unit: "zb-forensics.service", wasActive: true, mainPid: 22, unitText: "the native unit running before the restore", launch: { environment: { FORENSICS_RESEARCH_SCENES: "" } }, source: "current" },
});

/** A fresh database in a blink: one empty table, all that the apply's checks of a new database ask of it. */
function fastInit(dbPath) {
  const db = new DatabaseSync(dbPath);
  db.exec("CREATE TABLE fresh_marker (x TEXT)");
  db.close();
}

function readJournal(archiveDir) {
  return readFileSync(path.join(archiveDir, "journal.jsonl"), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
}

function stateOf(archiveDir) {
  return JSON.parse(readFileSync(path.join(archiveDir, "state.json"), "utf8"));
}

/** Everything under the world, archives included: what a refusal must leave exactly as it was. */
function worldSnapshot(ws) {
  return snapshot(ws.base, { exclude: [path.join(ws.base, "approved.json")] });
}

function idleComfy(sequence = ["prompt-1"]) {
  let index = 0;
  return {
    read: async () => {
      const newestPromptId = sequence[Math.min(index, sequence.length - 1)];
      index += 1;
      return { running: 0, pending: 0, newestPromptId };
    },
  };
}

function deps(ws, overrides = {}) {
  return {
    services: fakeServices(),
    comfy: idleComfy(),
    initDatabase: (dbPath) => initDb(dbPath),
    hashConcurrency: 2,
    ...overrides,
  };
}

/** What an owner approves: a hashed inventory's digest and its manifest. */
async function authorize(ws) {
  const inventory = await takeInventory(ws.layout, { hash: true });
  return { confirm: inventory.report.authorizationDigest, approved: approvedManifest(ws.layout, inventory), report: inventory.report };
}

/** What the app's own readers return for a data directory, from a separate process. */
function readThroughApp(dataDir) {
  const code = `
    const results = {
      styles: (await (await import("./lib/projects/style-store.ts")).listStyles()).map((s) => ({ id: s.id, builtin: Boolean(s.builtin) })),
      projects: (await (await import("./lib/projects/store.ts")).listProjectsReadOnly()).map((p) => p.id),
      characters: (await (await import("./lib/projects/character-store.ts")).listCharacters()).map((c) => c.id),
      locations: (await (await import("./lib/projects/location-store.ts")).listLocations()).length,
      items: (await (await import("./lib/projects/item-store.ts")).listItems()).length,
      voices: (await (await import("./lib/projects/voice-store.ts")).listVoices()).length,
      tracks: (await (await import("./lib/signal/store-server.ts")).listTracks()).length,
      renders: (await (await import("./lib/projects/ingredients-store.ts")).listIngredientsRenders()).length,
    };
    process.stdout.write(JSON.stringify(results));
  `;
  const result = spawnSync(
    process.execPath,
    [
      "--experimental-strip-types",
      "--disable-warning=ExperimentalWarning",
      "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
      "--conditions",
      "react-server",
      "--import",
      "./scripts/register-path-aliases.mjs",
      "--input-type=module",
      "-e",
      code,
    ],
    {
      cwd: REPO,
      encoding: "utf8",
      env: { PATH: process.env.PATH, HOME: process.env.HOME, ...isolatedAppEnv(dataDir), COCKPIT_DB_PATH: path.join(dataDir, "cockpit.db") },
    },
  );
  assert.equal(result.status, 0, `reader process failed:\n${result.stderr}`);
  return JSON.parse(result.stdout);
}

const actionOf = (report, root, name) => report.roots.find((r) => r.id === root).entries.find((e) => e.name === name)?.action;

describe("workspace reset: dry run", () => {
  test("inventory writes nothing and classifies every entry: history archived, installs and downloads kept", async () => {
    const ws = makeWorkspace();
    const before = workspaceSnapshot(ws);
    const { report } = await takeInventory(ws.layout);
    const hashed = await takeInventory(ws.layout, { hash: true });
    assert.deepEqual(workspaceSnapshot(ws), before, "a dry run, hashed or not, must not change a single byte, mode or inode");
    assert.equal(existsSync(path.join(ws.base, "archives")), false, "a dry run must not create the archive base");
    assert.deepEqual(report.refusals, []);
    assert.deepEqual(report.holders, []);
    assert.equal(report.authorizationDigest, null, "only a hashed inventory can be approved");
    assert.match(hashed.report.authorizationDigest, /^[0-9a-f]{64}$/);
    assert.equal((await takeInventory(ws.layout, { hash: true })).report.authorizationDigest, hashed.report.authorizationDigest, "the digest is deterministic");
    assert.equal(actionOf(report, "data", "db.json"), "archive");
    assert.equal(actionOf(report, "data", "cockpit.db"), "archive");
    const forensicEntry = report.roots.find((r) => r.id === "data").entries.find((e) => e.name === "forensics");
    assert.equal(forensicEntry.action, "archive", "the forensic root moves whole: case data and historical governance");
    assert.equal(forensicEntry.identityBound, 8, "every governance record (files and their directories) is marked never to be chmod'ed");
    assert.equal(actionOf(report, "forensics-state", `candidate-${RUN_ID}`), "archive");
    assert.equal(actionOf(report, "forensics-state", "service.sock.lock"), "keep");
    assert.equal(actionOf(report, "next-dropins", "90-lego-finish-viewer.conf"), "archive");
    assert.equal(actionOf(report, "comfy-input", "3d"), "keep");
    assert.equal(actionOf(report, "comfy-input", "ltx_reference_a.png"), "archive");
    assert.equal(actionOf(report, "comfy-output", "_output_images_will_be_put_here"), "keep");
    assert.equal(actionOf(report, "comfy-loras", "cockpit"), "archive");
    assert.equal(actionOf(report, "comfy-loras", "z-image-lora-e47144_00001_.safetensors"), "archive");
    assert.equal(actionOf(report, "comfy-loras", "ltx-2.5-22b-distilled-lora-450-bf16.safetensors"), "keep");
    assert.equal(actionOf(report, "comfy-loras", "put_loras_here"), "keep");
    for (const name of ["runs", "datasets", "smoke-ladder", ".review-2026-09-27", "ai-toolkit/runs", "ai-toolkit/configs", "ai-toolkit/logs", "ltx-trainer/datasets"]) {
      assert.equal(actionOf(report, "trainers", name), "archive", name);
    }
    for (const name of ["ai-toolkit", "ltx-trainer"]) assert.equal(actionOf(report, "trainers", name), "keep", name);
    assert.equal(report.generation, null);
  });

  test("an unrecognised trainers entry, a LoRA a workflow loads, a foreign hard link or a keep path inside a target refuses, and apply then changes nothing", async () => {
    const ws = makeWorkspace({ realDb: false });
    writeFileSync(path.join(ws.trainers, "mystery.bin"), "?");
    let { report } = await takeInventory(ws.layout);
    assert.ok(report.refusals.some((r) => r.entry === "mystery.bin" && /unrecognised/.test(r.reason)));
    const before = workspaceSnapshot(ws);
    const services = fakeServices();
    await assert.rejects(applyReset({ layout: ws.layout, confirm: "f".repeat(64), deps: deps(ws, { services }) }), /refusals/);
    assert.deepEqual(workspaceSnapshot(ws), before);
    assert.deepEqual(services.calls, [], "a refused inventory must not even reach the services");
    rmSync(path.join(ws.trainers, "mystery.bin"));

    writeFileSync(path.join(ws.comfy, "models", "loras", "shipped_00001_.safetensors"), "required");
    writeFileSync(path.join(ws.app, "templates", "shipped.json"), JSON.stringify({ "3": { inputs: { lora_name: "shipped_00001_.safetensors" } } }));
    ({ report } = await takeInventory(ws.layout));
    assert.ok(report.refusals.some((r) => r.entry === "shipped_00001_.safetensors" && /shipped workflow loads it/.test(r.reason)), "a weight a workflow needs is never archived");
    rmSync(path.join(ws.comfy, "models", "loras", "shipped_00001_.safetensors"));
    rmSync(path.join(ws.app, "templates", "shipped.json"));

    linkSync(path.join(ws.comfy, "models", "checkpoints", "base.safetensors"), path.join(ws.comfy, "output", "base-link.safetensors"));
    ({ report } = await takeInventory(ws.layout));
    assert.ok(report.refusals.some((r) => /hard link shared/.test(r.reason)), "freezing a hard link would change a kept model's mode");
    rmSync(path.join(ws.comfy, "output", "base-link.safetensors"));

    symlinkSync("/etc", path.join(ws.data, "elsewhere"));
    writeFileSync(path.join(ws.state, "stray.json"), "{}");
    ({ report } = await takeInventory(ws.layout));
    assert.ok(report.refusals.some((r) => r.entry === "elsewhere" && /symbolic link/.test(r.reason)));
    assert.ok(report.refusals.some((r) => r.entry === "stray.json" && /state directory/.test(r.reason)));
    rmSync(path.join(ws.data, "elsewhere"));
    rmSync(path.join(ws.state, "stray.json"));

    assert.throws(
      () => resolveLayout({ appRoot: ws.app, env: { ...ws.env, COMFY_MODELS_DIR: path.join(ws.comfy, "output", "models") }, home: ws.base }),
      /inside root comfy-output/,
      "models kept inside an archived root must refuse before anything is listed",
    );
  });

  test("the archive base must share a filesystem with the roots, so every move is a rename", async () => {
    // /dev/shm is a tmpfs on every Linux host this runs on: the second filesystem the refusal needs.
    assert.notEqual(statSync("/dev/shm").dev, statSync(SANDBOX).dev, "this proof needs /dev/shm on a different filesystem from the sandbox");
    const ws = makeWorkspace({ realDb: false });
    const elsewhere = mkdtempSync("/dev/shm/zb-workspace-reset-");
    try {
      const layout = resolveLayout({ appRoot: ws.app, env: { ...ws.env, ZB_WORKSPACE_ARCHIVE_DIR: path.join(elsewhere, "archives") }, home: ws.base });
      const { report } = await takeInventory(layout);
      assert.ok(report.refusals.some((r) => /different filesystem/.test(r.reason)));
    } finally {
      rmSync(elsewhere, { recursive: true, force: true });
    }
  });

  test("layout refuses overlapping roots, a database outside data/ and two trainer directories", () => {
    const ws = makeWorkspace({ realDb: false });
    assert.throws(() => resolveLayout({ appRoot: ws.app, env: { ...ws.env, COCKPIT_DB_PATH: path.join(ws.base, "elsewhere.db") }, home: ws.base }), LayoutRefusal);
    assert.throws(() => resolveLayout({ appRoot: ws.app, env: { ...ws.env, COMFY_OUTPUT_DIR: path.join(ws.data, "out") }, home: ws.base }), LayoutRefusal);
    assert.throws(() => resolveLayout({ appRoot: ws.app, env: { ...ws.env, ZB_WORKSPACE_ARCHIVE_DIR: path.join(ws.data, "archives") }, home: ws.base }), LayoutRefusal);
    assert.throws(() => resolveLayout({ appRoot: ws.app, env: { ...ws.env, COCKPIT_TRAINERS_DIR: path.join(ws.base, "other-trainers") }, home: ws.base }), /two places/);
    assert.throws(() => resolveLayout({ appRoot: ws.app, env: { ...ws.env, COCKPIT_FORENSICS_ROOT: path.join(ws.base, "forensics") }, home: ws.base }), /moves it as one directory/);
  });
});

describe("workspace reset: the authorization binds the file-level inventory", () => {
  test("a new render inside an existing directory invalidates the approval before anything stops", async () => {
    const ws = makeWorkspace({ realDb: false });
    const { confirm, approved } = await authorize(ws);
    writeFileSync(path.join(ws.comfy, "output", "video", "clip_00002_.mp4"), "a render made after the approval");
    const before = workspaceSnapshot(ws);
    const services = fakeServices();
    await assert.rejects(
      applyReset({ layout: ws.layout, confirm, approved, deps: deps(ws, { services }) }),
      (error) => error instanceof ResetRefusal && /no longer matches the authorized inventory/.test(error.message) && error.details.diff.added.includes("comfy-output/video/clip_00002_.mp4"),
    );
    assert.deepEqual(services.calls, [], "a stale approval costs no downtime");
    assert.deepEqual(workspaceSnapshot(ws), before);
    assert.equal(existsSync(path.join(ws.base, "archives")), false);
  });

  test("a changed file with its size and mtime put back passes the listing but is refused on its content, after the freeze, and rolled back", async () => {
    const ws = makeWorkspace({ realDb: false });
    const target = path.join(ws.trainers, "runs", RUN_ID, "dataset", "stills", "1.txt");
    utimesSync(target, 1730000000, 1730000000); // a whole-second mtime, so it can be put back exactly
    const { confirm, approved } = await authorize(ws);
    const stat = statSync(target, { bigint: true });
    writeFileSync(target, "hzero sat!!!".slice(0, Number(stat.size)));
    utimesSync(target, 1730000000, 1730000000);
    const now = statSync(target, { bigint: true });
    assert.equal(now.size, stat.size);
    assert.equal(now.mtimeNs, stat.mtimeNs, "the listing cannot tell the files apart");
    const before = workspaceSnapshot(ws);
    const services = fakeServices();
    await assert.rejects(
      applyReset({ layout: ws.layout, confirm, approved, deps: deps(ws, { services }) }),
      (error) => error instanceof ResetRefusal && /frozen workspace does not match/.test(error.message) && error.details.diff.changed.includes(`trainers/runs/${RUN_ID}/dataset/stills/1.txt`),
    );
    assert.deepEqual(services.calls, ["preflight", "stop", "assertStopped", "start"]);
    assert.deepEqual(workspaceSnapshot(ws), before, "nothing moved, every mode back");
    const [archive] = await listArchives(ws.layout);
    assert.equal(archive.phase, "rolled-back");
  });

  test("the fenced content check binds on its own, without the approved manifest", async () => {
    const ws = makeWorkspace({ realDb: false });
    const { confirm } = await authorize(ws);
    writeFileSync(path.join(ws.data, "activity", "p1.jsonl"), "{}\n{}\n");
    const before = workspaceSnapshot(ws);
    await assert.rejects(applyReset({ layout: ws.layout, confirm, deps: deps(ws) }), /frozen workspace does not match the authorized inventory \(digest [0-9a-f]{64}\)/);
    assert.deepEqual(workspaceSnapshot(ws), before);
  });

  test("a new ledger row invalidates the approval; the app's own start-up rows do not", async () => {
    const ws = makeWorkspace({ realDb: false });
    assert.ok(VOLATILE_TABLES.includes("cockpit_trace_events"));
    let { confirm, approved } = await authorize(ws);
    const db = new DatabaseSync(ws.layout.dbPath);
    db.exec("INSERT INTO cockpit_jobs VALUES ('j9', 'succeeded')");
    db.close();
    await assert.rejects(
      applyReset({ layout: ws.layout, confirm, approved, deps: deps(ws) }),
      (error) => /database table\(s\) changed: cockpit_jobs 1->2 rows/.test(error.message),
    );

    ({ confirm, approved } = await authorize(ws));
    const added = new DatabaseSync(ws.layout.dbPath);
    added.exec("INSERT INTO director_ledger VALUES ('d2', 'open', '2026-11-07')");
    added.close();
    await assert.rejects(applyReset({ layout: ws.layout, confirm, approved, deps: deps(ws) }), /director_ledger 1->2 rows/, "a new ledger row is new work");

    ({ confirm, approved } = await authorize(ws));
    const idle = new DatabaseSync(ws.layout.dbPath);
    idle.exec("INSERT INTO cockpit_trace_events VALUES ('start'); INSERT INTO cockpit_kv VALUES ('director_autonomy', 'ask');");
    idle.exec("UPDATE director_ledger SET status = 'resolved', updated_at = '2026-11-07T14:20'"); // the heartbeat's re-review
    idle.close();
    writeFileSync(path.join(ws.state, "service.sock"), ""); // the running native service's socket, gone once it stops
    const result = await applyReset({ layout: ws.layout, confirm, approved, deps: deps(ws, {
      services: Object.assign(fakeServices(), { stop: async () => { rmSync(path.join(ws.state, "service.sock")); return {}; } }),
    }) });
    assert.ok(result.archiveId, "Studio's own start-up rows, the heartbeat's in-place re-review and the service's socket do not expire an approval");
  });

  test("a manifest that does not hash to the confirmation is refused", async () => {
    const ws = makeWorkspace({ realDb: false });
    const { confirm, approved } = await authorize(ws);
    const forged = structuredClone(approved);
    forged.body.files = forged.body.files.filter((file) => !file.path.startsWith("trainers/runs"));
    await assert.rejects(applyReset({ layout: ws.layout, confirm, approved: forged, deps: deps(ws) }), /does not hash to --confirm/);
    await assert.rejects(applyReset({ layout: ws.layout, confirm: "not-a-digest", deps: deps(ws) }), /64-character authorization digest/);
  });
});

describe("workspace reset: apply, verify, restore", () => {
  test("apply leaves a factory-fresh workspace the app's own readers see as new, keeps installs and downloads, and restore returns every byte, mode and inode", async () => {
    const ws = makeWorkspace();
    const populated = readThroughApp(ws.data);
    assert.deepEqual(populated.projects, ["p1"], "the probe must see the populated workspace, or its empty answer later proves nothing");
    assert.deepEqual(populated.styles, [{ id: "s1", builtin: false }]);
    assert.deepEqual(populated.characters, ["c1"]);

    const original = workspaceSnapshot(ws);
    const keptPattern = /^ComfyUI\/models\/(checkpoints|loras\/ltx-2\.5|loras\/put_loras_here)|^trainers\/(ai-toolkit\/(venv|src|venv-lock)|ltx-trainer\/(venv|cache))|^app\/templates/;
    const kept = Object.fromEntries(Object.entries(original).filter(([key]) => keptPattern.test(key)));
    assert.ok(Object.keys(kept).length >= 10);
    const anchor = path.join(ws.forensics, "authority-generations.anchor.json");
    const anchorBefore = lstatSync(anchor, { bigint: true });
    const { confirm, approved } = await authorize(ws);
    const services = fakeServices({ capture: ARCHIVED_SERVICES });
    const result = await applyReset({ layout: ws.layout, confirm, approved, deps: deps(ws, { services }) });
    assert.deepEqual(services.calls, ["preflight", "stop", "assertStopped", "start"]);
    assert.equal(services.starts[0].configuration, "factory", "the services come back configured as a new install");

    // Governance moved with its directory and kept its identity: inode, mode, mtime AND ctime.
    const archivedAnchor = lstatSync(path.join(result.archiveDir, "roots", "data", "forensics", "authority-generations.anchor.json"), { bigint: true });
    for (const field of ["ino", "mode", "mtimeNs", "ctimeNs"]) assert.equal(archivedAnchor[field], anchorBefore[field], `anchor ${field} unchanged in the archive`);

    // Archived by rename: the archive holds the very same inodes, frozen.
    const archivedClip = path.join(result.archiveDir, "roots", "comfy-output", "video", "clip_00001_.mp4");
    assert.equal(String(statSync(archivedClip, { bigint: true }).ino), original["ComfyUI/output/video/clip_00001_.mp4"].ino);
    assert.equal(statSync(archivedClip).mode & 0o222, 0, "archived files carry no write bit");
    for (const rel of [
      "comfy-loras/cockpit/0aebe7d0.safetensors",
      "comfy-loras/z-image-lora-e47144_00001_.safetensors",
      `trainers/runs/${RUN_ID}/dataset/stills/1.png`,
      "trainers/ai-toolkit/runs/smoke-bf16-f1/smoke.safetensors",
      "trainers/ltx-trainer/datasets/bandwidth-smoke/a.png",
      "data/forensics/authority-generations.anchor.json",
      "data/forensics/gpu-qualification.json",
      `forensics-state/candidate-${RUN_ID}/attempt/gpu-runtime.json`,
      "next-dropins/90-lego-finish-viewer.conf",
    ]) {
      assert.ok(existsSync(path.join(result.archiveDir, "roots", ...rel.split("/"))), `${rel} is in the archive`);
    }
    assert.equal(statSync(result.archiveDir).mode & 0o222, 0, "the archive directory is sealed");
    const verification = await verifyArchive(result.archiveDir);
    assert.equal(verification.ok, true, verification.problems.join("\n"));

    // Base models, downloaded LoRAs, trainer installs and templates: not one field moved.
    const now = workspaceSnapshot(ws);
    for (const [key, value] of Object.entries(kept)) assert.deepEqual(now[key], value, `${key} must be untouched`);

    // The factory-fresh workspace, exactly.
    assert.deepEqual(readdirSync(ws.data).filter((name) => !SIDE_CARS.test(`/${name}`)).sort(), ["cockpit.db"]);
    assert.equal(existsSync(ws.forensics), false, "no historical governance qualifies the new install; its service creates the root");
    assert.deepEqual(readdirSync(ws.state), ["service.sock.lock"]);
    assert.deepEqual(readdirSync(ws.dropins), [], "Studio's unit runs as the installer wrote it");
    assert.deepEqual(readdirSync(path.join(ws.comfy, "input")).sort(), ["3d", "example.png"]);
    assert.deepEqual(readdirSync(path.join(ws.comfy, "output")), ["_output_images_will_be_put_here"]);
    assert.deepEqual(readdirSync(path.join(ws.comfy, "models", "loras")).sort(), ["ltx-2.5-22b-distilled-lora-450-bf16.safetensors", "put_loras_here"]);
    assert.deepEqual(readdirSync(ws.trainers).sort(), ["ai-toolkit", "ltx-trainer"]);
    assert.deepEqual(readdirSync(path.join(ws.trainers, "ai-toolkit")).sort(), ["src", "venv", "venv-lock.txt"]);
    assert.deepEqual(readdirSync(path.join(ws.trainers, "ltx-trainer")).sort(), ["cache", "venv"]);
    const database = inspectDatabase(path.join(ws.data, "cockpit.db"));
    assert.equal(database.integrity, "ok");
    assert.ok(database.tables > 40, `the app's migrations ran (${database.tables} tables)`);
    assert.deepEqual(database.nonEmpty, []);
    const fresh = readThroughApp(ws.data);
    assert.deepEqual({ ...fresh, styles: undefined }, { styles: undefined, projects: [], characters: [], locations: 0, items: 0, voices: 0, tracks: 0, renders: 0 }, "every library is empty through the app's own readers");
    assert.ok(fresh.styles.length > 0 && fresh.styles.every((style) => style.builtin), "the style library holds only the built-ins a new install seeds");

    // Seeding the built-ins on first read keeps it factory-fresh; the same approval cannot archive twice.
    const again = await takeInventory(ws.layout);
    assert.equal(again.report.generation.archiveId, result.archiveId);
    assert.equal(again.report.generation.pristine, true, again.report.generation.reasons.join("; "));
    await assert.rejects(applyReset({ layout: ws.layout, confirm, approved, deps: deps(ws) }), /Already fresh/);

    // The native service creates its root and an empty service-state when it starts.
    mkdirSync(path.join(ws.forensics, "service-state"), { recursive: true, mode: 0o700 });
    chmodSync(ws.forensics, 0o700);
    const fresher = await takeInventory(ws.layout);
    assert.equal(fresher.report.generation.pristine, true, "the empty root and service-state a starting service creates are still factory-fresh");
    // Use the fresh workspace, then restore the original over it.
    writeFileSync(path.join(ws.data, "db.json"), JSON.stringify({ projects: [{ id: "lego", name: "LEGO scene", createdAt: "2026-11-07T00:00:00.000Z", updatedAt: "2026-11-07T00:00:00.000Z", shots: [] }] }));
    mkdirSync(path.join(ws.forensics, "originals"), { mode: 0o700 });
    writeFileSync(path.join(ws.forensics, "originals", "new-evidence"), "new");
    mkdirSync(path.join(ws.trainers, "runs"));
    writeFileSync(path.join(ws.trainers, "runs", "new-run.json"), "{}");
    const restoreServices = fakeServices({ capture: CURRENT_SERVICES });
    // The running native service's socket: it disappears when the restore stops the service.
    writeFileSync(path.join(ws.state, "service.sock"), "");
    const stopRestore = restoreServices.stop;
    restoreServices.stop = async () => { rmSync(path.join(ws.state, "service.sock")); return stopRestore(); };
    await assert.rejects(restoreArchive({ layout: ws.layout, archiveId: result.archiveId, confirm: "RESTORE-wrong", deps: deps(ws) }), /--confirm RESTORE-/);
    const restored = await restoreArchive({ layout: ws.layout, archiveId: result.archiveId, confirm: `RESTORE-${result.archiveId}`, deps: deps(ws, { services: restoreServices }) });
    assert.deepEqual(restoreServices.calls, ["preflight", "stop", "assertStopped", "start"]);
    // #98 items 2 and 7: whether each service runs follows what ran just before the restore;
    // how it runs follows what was archived with the workspace.
    const restart = restoreServices.starts[0];
    assert.equal(restart.configuration, "captured");
    assert.equal(restart.captured.next.wasActive, true, "Studio ran just before the restore, so it runs after it, although the archive recorded it stopped");
    assert.equal(restart.captured.next.source, "current", "the archive recorded no configuration for a stopped Studio, so it runs as it did");
    assert.equal(restart.captured.forensics.wasActive, true);
    assert.equal(restart.captured.forensics.unitText, ARCHIVED_SERVICES.forensics.unitText, "the native service runs as it was archived with this workspace");
    assert.deepEqual(restart.captured.forensics.launch, ARCHIVED_SERVICES.forensics.launch);
    assert.equal(restart.captured.forensics.configuredFrom, "archive");

    const back = workspaceSnapshot(ws);
    const anchorBack = lstatSync(anchor, { bigint: true });
    for (const field of ["ino", "mode", "mtimeNs", "ctimeNs"]) assert.equal(anchorBack[field], anchorBefore[field], `restored anchor ${field} unchanged: the native service accepts the store again`);
    assert.deepEqual(back, original, "restore returns every path with its bytes, mode, mtime and inode");
    assert.deepEqual(readThroughApp(ws.data).projects, ["p1"]);
    const kv = new DatabaseSync(path.join(ws.data, "cockpit.db"), { readOnly: true });
    assert.equal(kv.prepare("SELECT value FROM cockpit_kv WHERE key = 'fixture'").get().value, "kept");
    kv.close();

    // The generation it replaced is itself archived, verified, and holds the new work.
    const pre = path.join(ws.layout.archiveBase, restored.preRestoreArchiveId);
    const preVerification = await verifyArchive(pre);
    assert.equal(preVerification.ok, true, preVerification.problems.join("\n"));
    assert.match(readFileSync(path.join(pre, "roots", "data", "db.json"), "utf8"), /LEGO scene/);
    assert.equal(readFileSync(path.join(pre, "roots", "data", "forensics", "originals", "new-evidence"), "utf8"), "new");
    assert.ok(existsSync(path.join(pre, "roots", "trainers", "runs", "new-run.json")));
    assert.equal((await verifyArchive(result.archiveDir)).restored, true);
    const archives = await listArchives(ws.layout);
    assert.deepEqual(archives.map((a) => [a.purpose, a.phase]), [["reset", "restored"], ["pre-restore", "sealed"]]);
    assert.ok(archives.every((archive) => !archive.unfinished), "a finished restore leaves nothing unfinished");
    assert.equal((await takeInventory(ws.layout)).report.generation, null, "after a restore the workspace is no reset generation");

    // start-services after a restore follows the same rule, reading the capture taken just before that restore.
    const later = fakeServices();
    const restarted = await startServices({ layout: ws.layout, archiveId: result.archiveId, deps: { services: later } });
    assert.equal(restarted.configuration, "captured");
    assert.equal(later.starts[0].captured.next.wasActive, true, "start-services runs Studio because it ran before the restore");
    assert.equal(later.starts[0].captured.forensics.unitText, ARCHIVED_SERVICES.forensics.unitText, "configured as archived");
    await assert.rejects(startServices({ layout: ws.layout, archiveId: restored.preRestoreArchiveId, deps: { services: fakeServices() } }), /follows a completed reset or restore only/);
  });

  test("verify and restore detect a tampered archive, even one byte with size and mtime put back", async () => {
    const ws = makeWorkspace({ realDb: false });
    const { confirm, approved } = await authorize(ws);
    const result = await applyReset({ layout: ws.layout, confirm, approved, deps: deps(ws) });
    assert.equal((await verifyArchive(result.archiveDir)).ok, true);

    const victim = path.join(result.archiveDir, "roots", "data", "forensics", "originals", "ab", "abcdef");
    const stat = statSync(victim);
    chmodSync(victim, 0o600);
    const bytes = readFileSync(victim);
    bytes[0] ^= 0x01;
    writeFileSync(victim, bytes);
    chmodSync(victim, stat.mode & 0o7777);
    utimesSync(victim, stat.atime, stat.mtime);
    const tampered = await verifyArchive(result.archiveDir);
    assert.equal(tampered.ok, false);
    assert.ok(tampered.problems.some((p) => p.includes("originals/ab/abcdef") && /sha256/.test(p)), tampered.problems.join("\n"));

    const before = workspaceSnapshot(ws);
    const services = fakeServices();
    await assert.rejects(
      restoreArchive({ layout: ws.layout, archiveId: result.archiveId, confirm: `RESTORE-${result.archiveId}`, deps: deps(ws, { services }) }),
      /failed verification/,
    );
    assert.deepEqual(services.calls, [], "a tampered archive refuses before anything stops");
    assert.deepEqual(workspaceSnapshot(ws), before);

    // And the manifest itself is bound by its recorded hash.
    const manifest = path.join(result.archiveDir, "manifest.json");
    chmodSync(result.archiveDir, 0o700);
    chmodSync(manifest, 0o600);
    writeFileSync(manifest, readFileSync(manifest, "utf8").replace("\"purpose\": \"reset\"", "\"purpose\": \"other\""));
    assert.ok((await verifyArchive(result.archiveDir)).problems.some((p) => /manifest\.json hashes to/.test(p)));
  });
});

describe("workspace reset: the write fence", () => {
  test("frozen targets cannot be written, extended or added to", async () => {
    const ws = makeWorkspace({ realDb: false });
    const records = await listEntry(path.join(ws.comfy, "output", "video"), "comfy-output/video");
    await freezeRecords(records, { "comfy-output": path.join(ws.comfy, "output") });
    assert.notEqual(process.getuid?.(), 0, "root ignores permissions, so this proof must run as the service user");
    assert.throws(() => writeFileSync(path.join(ws.comfy, "output", "video", "clip_00001_.mp4"), "x"), /EACCES/);
    assert.throws(() => writeFileSync(path.join(ws.comfy, "output", "video", "new.mp4"), "x"), /EACCES/);
  });

  test("a process holding a handle under a target stops the apply, which rolls back to the exact original state and restarts the services", async () => {
    const ws = makeWorkspace({ realDb: false });
    const { confirm, approved } = await authorize(ws);
    const before = workspaceSnapshot(ws);
    const holder = spawn(process.execPath, ["-e", `require("fs").openSync(${JSON.stringify(path.join(ws.comfy, "models", "loras", "cockpit", "0aebe7d0.safetensors"))}, "r"); process.stdout.write("ready"); setInterval(() => {}, 1000);`], { stdio: ["ignore", "pipe", "ignore"] });
    await new Promise((resolve) => holder.stdout.once("data", resolve));
    const services = fakeServices();
    try {
      await assert.rejects(
        applyReset({ layout: ws.layout, confirm, approved, deps: deps(ws, { services }) }),
        (error) => error instanceof ResetRefusal && /hold handles/.test(error.message) && error.details.holders.some((h) => h.pid === holder.pid),
      );
    } finally {
      holder.kill();
    }
    assert.deepEqual(services.calls, ["preflight", "stop", "assertStopped", "start"]);
    assert.deepEqual(workspaceSnapshot(ws), before, "modes restored, nothing moved, nothing created");
    const [archive] = await listArchives(ws.layout);
    assert.equal(archive.phase, "rolled-back");
  });

  test("a failure after every entry has moved returns them all and removes only what the run created", async () => {
    const ws = makeWorkspace({ realDb: false });
    const { confirm, approved } = await authorize(ws);
    const before = workspaceSnapshot(ws);
    const services = fakeServices();
    await assert.rejects(
      applyReset({ layout: ws.layout, confirm, approved, deps: deps(ws, { services, initDatabase: () => { throw new Error("migration exploded"); } }) }),
      /migration exploded/,
    );
    assert.deepEqual(services.calls, ["preflight", "stop", "assertStopped", "start"]);
    assert.equal(services.starts[0].configuration, "captured", "a rolled-back reset restarts the services exactly as they were");
    assert.deepEqual(workspaceSnapshot(ws), before, "nested trainer history is back inside its install too");
    const anchor = lstatSync(path.join(ws.forensics, "authority-generations.anchor.json"), { bigint: true });
    assert.equal(String(anchor.mode & 0o777n), String(0o600), "governance was never chmod'ed");
  });

  /*
   * The review of #95 (2026-11-07): the fresh database is created at the very path the
   * original goes back to. A first rollback that returned the original and was then
   * interrupted, before recording "rolled-back", was followed by the documented rerun, and
   * that rerun unlinked the original database by path. Replayed with the identities the
   * journal now records, and with a journal written before it recorded any.
   */
  for (const legacy of [false, true]) {
    test(`a rollback run again after its first pass returned the originals removes nothing of theirs${legacy ? " (a journal without identities)" : ""}`, async () => {
      const ws = makeWorkspace({ realDb: false });
      const dbPath = ws.layout.dbPath;
      const { confirm, approved } = await authorize(ws);
      const before = workspaceSnapshot(ws);
      const writesThenFails = (target) => {
        writeFileSync(target, "the fresh database");
        writeFileSync(`${target}-wal`, "the fresh write-ahead log");
        throw new Error("migration failed after writing");
      };
      await assert.rejects(
        applyReset({ layout: ws.layout, confirm, approved, deps: deps(ws, { initDatabase: writesThenFails }) }),
        /migration failed after writing/,
      );
      assert.deepEqual(workspaceSnapshot(ws), before, "the first rollback removed the fresh files and returned the originals");
      const [archive] = await listArchives(ws.layout);
      const archiveDir = path.join(ws.layout.archiveBase, archive.archiveId);
      const journal = path.join(archiveDir, "journal.jsonl");
      const entries = readFileSync(journal, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
      assert.ok(entries.some((line) => line.op === "created" && line.path === dbPath && line.ino), "the fresh database was journalled with its identity");

      // The crash: everything is back, but the journal and state stop before "rolled-back".
      chmodSync(archiveDir, 0o700);
      const replay = entries
        .filter((line) => line.op !== "rolled-back" && line.op !== "removed-created")
        .map((line) => {
          if (!legacy || line.op !== "created") return line;
          const { dev: _dev, ino: _ino, ...rest } = line;
          return rest;
        });
      writeFileSync(journal, `${replay.map((line) => JSON.stringify(line)).join("\n")}\n`);
      const state = JSON.parse(readFileSync(path.join(archiveDir, "state.json"), "utf8"));
      writeFileSync(path.join(archiveDir, "state.json"), JSON.stringify({ ...state, phase: "moved" }));

      const again = await rollbackArchive(ws.layout, archiveDir);
      assert.deepEqual(again.removed, [], "nothing that came back is removed");
      assert.ok(again.kept.some((entry) => entry.startsWith(dbPath)), "and the rerun says which created path it left, and why");
      assert.notEqual(readFileSync(dbPath, "utf8"), "the fresh database");
      assert.deepEqual(workspaceSnapshot(ws), before, "the original database survives the rerun, byte for byte");
    });
  }

  test("a restore puts back a ComfyUI fixture that held content, over the empty one the reset recreated", async () => {
    const ws = makeWorkspace();
    writeFileSync(path.join(ws.comfy, "input", "3d", "scan.glb"), "a mesh");
    const { confirm, approved } = await authorize(ws);
    const original = workspaceSnapshot(ws);
    const result = await applyReset({ layout: ws.layout, confirm, approved, deps: deps(ws) });
    assert.deepEqual(readdirSync(path.join(ws.comfy, "input", "3d")), [], "the reset leaves the fixture empty");
    const restored = await restoreArchive({ layout: ws.layout, archiveId: result.archiveId, confirm: `RESTORE-${result.archiveId}`, deps: deps(ws) });
    assert.equal(restored.restored, result.archiveId);
    assert.equal(readFileSync(path.join(ws.comfy, "input", "3d", "scan.glb"), "utf8"), "a mesh");
    assert.deepEqual(workspaceSnapshot(ws), original, "every path is back exactly");
  });

  test("a restore or rollback refuses a workspace whose roots now resolve elsewhere, before anything moves", async () => {
    const ws = makeWorkspace();
    const { confirm, approved } = await authorize(ws);
    const result = await applyReset({ layout: ws.layout, confirm, approved, deps: deps(ws) });
    const elsewhere = path.join(path.dirname(ws.comfy), "comfy-moved");
    mkdirSync(path.join(elsewhere, "input"), { recursive: true });
    mkdirSync(path.join(elsewhere, "output"), { recursive: true });
    const moved = {
      ...ws.layout,
      comfyInput: path.join(elsewhere, "input"),
      roots: ws.layout.roots.map((root) => (root.id === "comfy-input" ? { ...root, path: path.join(elsewhere, "input") } : root)),
    };
    const before = workspaceSnapshot(ws);
    const services = fakeServices();
    await assert.rejects(
      restoreArchive({ layout: moved, archiveId: result.archiveId, confirm: `RESTORE-${result.archiveId}`, deps: deps(ws, { services }) }),
      (error) => error instanceof ResetRefusal && /different workspace layout \(comfyInput, roots\.comfy-input\)/.test(error.message),
    );
    assert.deepEqual(services.calls, [], "refused before any service stopped");
    assert.deepEqual(workspaceSnapshot(ws), before);
    await assert.rejects(
      rollbackArchive(moved, path.join(ws.layout.archiveBase, result.archiveId)),
      (error) => error instanceof ResetRefusal && /layout changed since the apply/.test(error.message),
    );
    assert.deepEqual(workspaceSnapshot(ws), before, "and nothing moved");
  });

  test("ComfyUI running a prompt during the reset refuses and rolls back", async () => {
    const ws = makeWorkspace({ realDb: false });
    const { confirm, approved } = await authorize(ws);
    const before = workspaceSnapshot(ws);
    await assert.rejects(
      applyReset({ layout: ws.layout, confirm, approved, deps: deps(ws, { comfy: idleComfy(["prompt-1", "prompt-2"]) }) }),
      /ComfyUI ran a prompt during the reset/,
    );
    assert.deepEqual(workspaceSnapshot(ws), before);
  });

  test("a privileged writer that bypasses the freeze is caught by the second listing", async () => {
    const ws = makeWorkspace({ realDb: false });
    const { confirm, approved } = await authorize(ws);
    const target = path.join(ws.comfy, "output", "video", "clip_00001_.mp4");
    const original = readFileSync(target);
    let reads = 0;
    const bypassing = {
      read: async () => {
        reads += 1;
        if (reads === 2) {
          // What only a privileged process could do once the targets are frozen.
          chmodSync(target, 0o644);
          writeFileSync(target, Buffer.concat([original, Buffer.from("+late")]));
        }
        return { running: 0, pending: 0, newestPromptId: "p" };
      },
    };
    await assert.rejects(
      applyReset({ layout: ws.layout, confirm, approved, deps: deps(ws, { comfy: bypassing }) }),
      /changed between the listing and the freeze: comfy-output\/video\/clip_00001_\.mp4/,
    );
    assert.ok(existsSync(target), "the entry was not moved");
    assert.equal(statSync(target).mode & 0o777, 0o664, "its recorded mode is back");
  });

  test("a preserved fixture that changes during the reset refuses and rolls back", async () => {
    const ws = makeWorkspace({ realDb: false });
    const { confirm, approved } = await authorize(ws);
    const before = workspaceSnapshot(ws);
    const fixture = path.join(ws.comfy, "input", "example.png");
    let reads = 0;
    const touching = {
      read: async () => {
        reads += 1;
        if (reads === 2) chmodSync(fixture, 0o640); // during the fence: a chmod moves ctime and mode
        return { running: 0, pending: 0, newestPromptId: "p" };
      },
    };
    await assert.rejects(applyReset({ layout: ws.layout, confirm, approved, deps: deps(ws, { comfy: touching }) }), /preserved entry changed/);
    chmodSync(fixture, 0o664);
    const after = workspaceSnapshot(ws);
    assert.deepEqual(Object.keys(after).sort(), Object.keys(before).sort());
    for (const key of Object.keys(before)) if (!key.endsWith("example.png")) assert.deepEqual(after[key], before[key], key);
  });

  test("governance whose ctime moves during the reset refuses: a chmod back to the same mode would already invalidate the authority store", async () => {
    const ws = makeWorkspace({ realDb: false });
    const { confirm, approved } = await authorize(ws);
    const governance = path.join(ws.forensics, "gpu-qualification.json");
    let reads = 0;
    const touching = {
      read: async () => {
        reads += 1;
        if (reads === 2) chmodSync(governance, 0o600); // same mode, new ctime: invisible to sizes, hashes and listings
        return { running: 0, pending: 0, newestPromptId: "p" };
      },
    };
    await assert.rejects(applyReset({ layout: ws.layout, confirm, approved, deps: deps(ws, { comfy: touching }) }), /Governance lost its identity in the move/);
    assert.ok(existsSync(governance), "rolled back into place");
  });

  test("work in flight refuses before anything stops, and work that appears while stopping refuses after", async () => {
    const ws = makeWorkspace({ realDb: false });
    const db = new DatabaseSync(ws.layout.dbPath);
    db.exec("INSERT INTO cockpit_jobs VALUES ('j2', 'queued')");
    db.close();
    let { confirm, approved } = await authorize(ws);
    const services = fakeServices();
    await assert.rejects(applyReset({ layout: ws.layout, confirm, approved, deps: deps(ws, { services }) }), /cockpit_jobs=queued×1/);
    assert.deepEqual(services.calls, ["preflight"]);

    const clean = new DatabaseSync(ws.layout.dbPath);
    clean.exec("UPDATE cockpit_jobs SET status = 'failed' WHERE id = 'j2'");
    clean.close();
    ({ confirm, approved } = await authorize(ws));
    const before = workspaceSnapshot(ws);
    const racing = fakeServices();
    racing.stop = async () => {
      racing.calls.push("stop");
      const late = new DatabaseSync(ws.layout.dbPath);
      late.exec("INSERT INTO cockpit_jobs VALUES ('j3', 'running')");
      late.close();
      return {};
    };
    await assert.rejects(applyReset({ layout: ws.layout, confirm, approved, deps: deps(ws, { services: racing }) }), /After stopping: work is still in flight/);
    assert.deepEqual(racing.calls, ["preflight", "stop", "assertStopped", "start"]);
    const after = workspaceSnapshot(ws);
    for (const key of Object.keys(before)) if (!key.endsWith("cockpit.db")) assert.deepEqual(after[key], before[key], key);
  });

  test("the ledger check treats an unknown status as live work", () => {
    const dir = mkdtempSync(path.join(SANDBOX, "ledger-"));
    const db = new DatabaseSync(path.join(dir, "c.db"));
    db.exec(`CREATE TABLE cockpit_jobs (status TEXT); INSERT INTO cockpit_jobs VALUES ('succeeded'), ('stopping'), ('brand-new');
             CREATE TABLE forensic_attempts (payload_json TEXT); INSERT INTO forensic_attempts VALUES ('{"status":"succeeded"}'), ('{"status":"running"}');`);
    db.close();
    const work = findActiveWork(path.join(dir, "c.db"));
    assert.deepEqual(work.active.map((row) => `${row.table}:${row.value}`).sort(), ["cockpit_jobs:brand-new", "cockpit_jobs:stopping", "forensic_attempts:running"]);
    assert.ok(work.absent.includes("planning_jobs"));
  });
});

describe("workspace reset: host adapter and CLI", () => {
  const unitText = [
    "# This is a transient unit file, created programmatically via the systemd API. Do not edit.",
    "[Unit]",
    "Description=/home/u/.local/share/zerobandwidth/forensics-runtime-v1/venv/bin/python -B /srv/app/forensics-server/server.py",
    "CollectMode=inactive-or-failed",
    "",
    "[Service]",
    "Type=exec",
    "WorkingDirectory=/srv/app",
    'Environment="FORENSICS_SPATIAL_CAPSULE=/home/u/capsule with space.json" "FORENSICS_RESEARCH_SCENES=lego-30k/v1"',
    "ExecStart=",
    'ExecStart="/home/u/.local/share/zerobandwidth/forensics-runtime-v1/venv/bin/python" "-B" "/srv/app/forensics-server/server.py" "--root" "/srv/app/data/forensics" "--socket" "/home/u/.local/state/zerobandwidth/forensics/service.sock" "--capsule" "/home/u/.local/share/zerobandwidth/forensics-runtime-v1/tool-capsule.json"',
    "",
  ].join("\n");

  test("the transient native unit is read back into exactly what its launcher needs", () => {
    assert.equal(execStartArgv(unitText).length, 9);
    const launch = describeForensicUnit(unitText, { appRoot: "/srv/app", forensicsRoot: "/srv/app/data/forensics" });
    assert.deepEqual(launch, {
      runtimeDir: "/home/u/.local/share/zerobandwidth/forensics-runtime-v1",
      root: "/srv/app/data/forensics",
      socket: "/home/u/.local/state/zerobandwidth/forensics/service.sock",
      capsule: "/home/u/.local/share/zerobandwidth/forensics-runtime-v1/tool-capsule.json",
      environment: { FORENSICS_SPATIAL_CAPSULE: "/home/u/capsule with space.json", FORENSICS_RESEARCH_SCENES: "lego-30k/v1" },
    });
    assert.throws(() => describeForensicUnit(unitText, { appRoot: "/srv/other", forensicsRoot: "/srv/app/data/forensics" }), /not this checkout's server/);
    assert.throws(() => describeForensicUnit(unitText, { appRoot: "/srv/app", forensicsRoot: "/srv/app/data/elsewhere" }), /--root/);
  });

  /** A fake systemd user manager and /proc, enough to drive the adapter end to end without a real unit. */
  function fakeHost({ nextWorkingDirectory, pendingReload = [], text = unitText }) {
    const dir = mkdtempSync(path.join(SANDBOX, "host-"));
    const transient = path.join(dir, "transient");
    const proc = path.join(dir, "proc");
    mkdirSync(transient);
    mkdirSync(path.join(proc, "net"), { recursive: true });
    writeFileSync(path.join(proc, "net", "tcp"), "  sl  local_address rem_address   st\n");
    writeFileSync(path.join(proc, "net", "unix"), "Num RefCount Protocol Flags Type St Inode Path\n");
    const fragment = path.join(transient, "zb-forensics.service");
    writeFileSync(fragment, text);
    const units = {
      "zb-studio-next.service": { ActiveState: "active", MainPID: "0", FragmentPath: "/home/u/.config/systemd/user/zb-studio-next.service", WorkingDirectory: nextWorkingDirectory },
      "zb-forensics.service": { ActiveState: "active", MainPID: "0", FragmentPath: fragment, WorkingDirectory: "/srv/app" },
    };
    const calls = [];
    let launcherUnit = null;
    const pending = new Set(pendingReload);
    const run = async (file, args, options = {}) => {
      calls.push([file, ...args]);
      if (file === "systemctl" && args[1] === "list-units") {
        return { stdout: ["-.mount loaded active mounted Root Mount", "zb-studio-next.service loaded active running x", "zb-forensics.service loaded active running y", "zb-comfy.service loaded active running z"].join("\n") };
      }
      if (file === "systemctl" && args[1] === "show" && args.includes("NeedDaemonReload")) {
        // As systemctl does: a unit name starting with "-" is an option unless it comes after "--".
        const separator = args.indexOf("--");
        const options = separator < 0 ? args.slice(2) : args.slice(2, separator);
        const stray = options.find((value, index) => value.startsWith("-") && value !== "-p" && options[index - 1] !== "-p");
        if (stray) throw new Error(`systemctl: invalid option -- '${stray.slice(1, 2)}'`);
        const ids = separator < 0 ? options.filter((value, index, all) => value !== "-p" && all[index - 1] !== "-p") : args.slice(separator + 1);
        return { stdout: ids.map((id) => `Id=${id}\nNeedDaemonReload=${pending.has(id) ? "yes" : "no"}`).join("\n\n") };
      }
      if (file === "systemctl" && args[1] === "daemon-reload") {
        pending.clear();
        return { stdout: "" };
      }
      if (file === "systemctl" && args[1] === "show") {
        const unit = units[args[2]];
        const props = args.slice(3).filter((value) => value !== "-p");
        return { stdout: props.map((prop) => `${prop}=${unit[prop] ?? ""}`).join("\n") };
      }
      if (file === "systemctl" && args[1] === "stop") {
        units[args[2]].ActiveState = "inactive";
        if (args[2] === "zb-forensics.service") rmSync(fragment);
        return { stdout: "" };
      }
      if (file === "systemctl" && args[1] === "start") {
        units[args[2]].ActiveState = "active";
        return { stdout: "" };
      }
      if (file === "bash" && args[1] === "start") {
        calls[calls.length - 1].push(options.env);
        // What the launcher would write for this environment: the factory form when it gets no capsule and no scenes.
        const factory = options.env.FORENSICS_SPATIAL_CAPSULE === undefined && options.env.FORENSICS_RESEARCH_SCENES === "";
        writeFileSync(fragment, launcherUnit ?? (factory ? factoryUnitText(text, process.env.HOME ?? "") : text));
        units["zb-forensics.service"].ActiveState = "active";
        writeFileSync(path.join(proc, "net", "unix"), `x: 00000002 00000000 00010000 0001 01 1 /home/u/.local/state/zerobandwidth/forensics/service.sock\n`);
        return { stdout: "" };
      }
      throw new Error(`unexpected command ${file} ${args.join(" ")}`);
    };
    const fetchImpl = async (url) => ({ ok: true, json: async () => (url.endsWith("/api/queue") ? { items: [] } : {}) });
    const services = systemdServices({ appRoot: "/srv/app", forensicsRoot: "/srv/app/data/forensics", run, procRoot: proc, fetchImpl, transientDir: transient, startTimeoutMs: 2000 });
    return { services, calls, pending, setLauncherUnit: (text) => { launcherUnit = text; } };
  }

  test("the services adapter refuses to stop a Studio that serves another checkout", async () => {
    const host = fakeHost({ nextWorkingDirectory: "/srv/live-app" });
    await assert.rejects(host.services.preflight(), /serves \/srv\/live-app, not \/srv\/app; refusing/);
    await assert.rejects(host.services.stop(), /refusing to stop it/);
    assert.equal(host.calls.some((call) => call[0] === "systemctl" && call[2] === "stop"), false, "nothing was stopped");
  });

  test("the services adapter stops Studio then the native unit, and recreates the native unit through its launcher, identically", async () => {
    const host = fakeHost({ nextWorkingDirectory: "/srv/app" });
    const captured = await host.services.stop();
    assert.deepEqual(host.calls.filter((call) => call[2] === "stop").map((call) => call[3]), ["zb-studio-next.service", "zb-forensics.service"]);
    assert.equal(captured.forensics.unitText, unitText);
    await host.services.assertStopped(captured);
    const started = await host.services.start(captured);
    assert.deepEqual(started, { configuration: "captured", reloaded: false, forensics: { active: "active", identicalUnit: true }, next: { active: "active", queueItems: 0 } });
    const launcher = host.calls.find((call) => call[0] === "bash");
    assert.equal(launcher[1], "/srv/app/forensics-server/forensics-server.sh");
    const env = launcher[3];
    assert.equal(env.FORENSICS_UNIT, "zb-forensics.service");
    assert.equal(env.FORENSICS_RUNTIME_DIR, "/home/u/.local/share/zerobandwidth/forensics-runtime-v1");
    assert.equal(env.COCKPIT_FORENSICS_ROOT, "/srv/app/data/forensics");
    assert.equal(env.FORENSICS_SPATIAL_CAPSULE, "/home/u/capsule with space.json");
    assert.equal(env.FORENSICS_RESEARCH_SCENES, "lego-30k/v1");
    const startOrder = host.calls.filter((call) => call[0] === "bash" || call[2] === "start").map((call) => call[0] === "bash" ? "native" : call[3]);
    assert.deepEqual(startOrder, ["native", "zb-studio-next.service"], "the native service is up before Studio starts probing it");

    const drifted = fakeHost({ nextWorkingDirectory: "/srv/app" });
    const before = await drifted.services.stop();
    drifted.setLauncherUnit(unitText.replace("CollectMode=inactive-or-failed", "CollectMode=inactive"));
    await assert.rejects(drifted.services.start(before), /not the\s+unit captured before the stop/);
  });

  test("a native unit with a DA3-BASE capsule comes back with it, and the factory form provisions none", async () => {
    const capsule = "/home/u/da3 capsule/da3-environment.json";
    const da3Text = unitText.replace('"FORENSICS_RESEARCH_SCENES=lego-30k/v1"', `"FORENSICS_RESEARCH_SCENES=lego-30k/v1" "FORENSICS_DA3_CAPSULE=${capsule}"`);
    assert.notEqual(da3Text, unitText);
    assert.equal(describeForensicUnit(da3Text, { appRoot: "/srv/app", forensicsRoot: "/srv/app/data/forensics" }).environment.FORENSICS_DA3_CAPSULE, capsule);

    const host = fakeHost({ nextWorkingDirectory: "/srv/app", text: da3Text });
    const started = await host.services.start(await host.services.stop());
    assert.equal(started.forensics.identicalUnit, true);
    assert.equal(host.calls.find((call) => call[0] === "bash")[3].FORENSICS_DA3_CAPSULE, capsule, "the launcher is given the captured capsule");

    const factoryHost = fakeHost({ nextWorkingDirectory: "/srv/app", text: da3Text });
    const factoryStarted = await factoryHost.services.start(await factoryHost.services.stop(), { configuration: "factory" });
    assert.equal(factoryStarted.forensics.identicalUnit, true);
    assert.equal(factoryHost.calls.find((call) => call[0] === "bash")[3].FORENSICS_DA3_CAPSULE, "", "a factory start provisions no DA3-BASE capsule");
    assert.match(factoryUnitText(da3Text, "/home/u"), /"FORENSICS_RESEARCH_SCENES=" "FORENSICS_DA3_CAPSULE="\n/);
  });

  test("a factory start brings the native unit back as a new install configures it: launcher-default capsule, no research scenes, every other byte the same", async () => {
    const host = fakeHost({ nextWorkingDirectory: "/srv/app" });
    const captured = await host.services.stop();
    const started = await host.services.start(captured, { configuration: "factory" });
    assert.equal(started.configuration, "factory");
    assert.equal(started.forensics.identicalUnit, true);
    const env = host.calls.find((call) => call[0] === "bash")[3];
    assert.equal("FORENSICS_SPATIAL_CAPSULE" in env, false, "the launcher picks its own default capsule");
    assert.equal(env.FORENSICS_RESEARCH_SCENES, "");
    const factory = factoryUnitText(unitText, "/home/u");
    assert.match(factory, /"FORENSICS_SPATIAL_CAPSULE=\/home\/u\/\.local\/share\/zerobandwidth\/forensics-spatial-v1\/spatial-environment\.json" "FORENSICS_RESEARCH_SCENES="/);
    assert.equal(factory.replace(/Environment=.*\n/, ""), unitText.replace(/Environment=.*\n/, ""), "only the environment line differs");

    const wrong = fakeHost({ nextWorkingDirectory: "/srv/app" });
    const before = await wrong.services.stop();
    wrong.setLauncherUnit(unitText);
    await assert.rejects(wrong.services.start(before, { configuration: "factory" }), /not the factory form/);
  });

  test("a native unit that comes back different no longer leaves Studio stopped: Studio starts, and one error names both outcomes (#98 item 3)", async () => {
    const host = fakeHost({ nextWorkingDirectory: "/srv/app" });
    const captured = await host.services.stop();
    // What a changed systemd-run line in forensics-server.sh does to a restore of an older archive, or to start-services.
    host.setLauncherUnit(unitText.replace("CollectMode=inactive-or-failed", "CollectMode=inactive"));
    await assert.rejects(host.services.start(captured), (error) => {
      assert.match(error.message, /native service: zb-forensics\.service restarted, but its unit is not the\s+unit captured before the stop/);
      assert.match(error.message, /Studio: zb-studio-next\.service started and answers http:\/\/127\.0\.0\.1:3000\/api\/queue/);
      assert.equal(error.started.forensics.identicalUnit, false);
      assert.deepEqual(error.started.next, { active: "active", queueItems: 0 });
      return true;
    });
    assert.ok(
      host.calls.some((call) => call[0] === "systemctl" && call[2] === "start" && call[3] === "zb-studio-next.service"),
      "Studio was started although the native unit failed its identity check",
    );
  });

  test("systemd is reloaded only for Studio's own drop-ins, and never over another unit's unloaded edits", async () => {
    const own = fakeHost({ nextWorkingDirectory: "/srv/app", pendingReload: ["zb-studio-next.service"] });
    await assert.rejects(own.services.preflight(), /edits systemd has not loaded \(zb-studio-next\.service\)/, "the reset starts from a clean manager");
    const captured = await own.services.stop();
    const started = await own.services.start(captured);
    assert.equal(started.reloaded, true);
    assert.ok(own.calls.some((call) => call[2] === "daemon-reload"));

    const other = fakeHost({ nextWorkingDirectory: "/srv/app", pendingReload: ["zb-studio-next.service", "zb-comfy.service"] });
    const otherCaptured = await other.services.stop();
    await assert.rejects(other.services.start(otherCaptured), /zb-comfy\.service/);
    assert.equal(other.calls.some((call) => call[2] === "daemon-reload"), false, "ComfyUI's unloaded edit is never applied by the reset");
    assert.equal(other.calls.some((call) => call[0] === "bash" || call[2] === "start"), false, "nothing starts on a refused reload");
  });

  test("the app environment is the unit's over .env.local", () => {
    assert.deepEqual(parseSystemdEnvironment('HOME=/home/u COMFY_INPUT_DIR=/c/input "SPACED=a b" EMPTY='), { HOME: "/home/u", COMFY_INPUT_DIR: "/c/input", SPACED: "a b", EMPTY: "" });
    assert.deepEqual(parseDotEnv("# c\nA=1\nexport B=\"two\"\n\nC='3'\n"), { A: "1", B: "two", C: "3" });
  });

  test("the CLI takes only known options and requires a confirmation shape per command", () => {
    assert.deepEqual(parseArgs(["apply", "--confirm", "abc", "--app-root", "/srv/app"]), { command: "apply", confirm: "abc", "app-root": "/srv/app" });
    assert.throws(() => parseArgs(["erase"]), /Usage/);
    assert.throws(() => parseArgs(["apply", "--yes"]), /Unknown option/);
    assert.throws(() => parseArgs(["apply", "--confirm"]), /needs a value/);
  });
});

/* ------------------------------------------------ #98: shared machinery */

const CLI = path.join(REPO, "scripts", "workspace-reset.mjs");
const DRIVER = path.join(REPO, "tests", "workspace-reset-crash-driver.mjs");

function layoutArgs(ws) {
  return { appRoot: ws.app, env: ws.env, home: ws.base, nextDropinDir: ws.dropins };
}

/** Start a child process without blocking this one, which serves the ComfyUI stand-in. */
function startChild(args, env) {
  const child = spawn(process.execPath, args, { env, stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => { stdout += chunk; });
  child.stderr.on("data", (chunk) => { stderr += chunk; });
  const done = new Promise((resolve) => child.on("close", (code, signal) => resolve({ code, signal, stdout, stderr })));
  return { child, done };
}

/** One operation in the crash driver (tests/workspace-reset-crash-driver.mjs), killed where `crash` says. */
function runDriver(spec) {
  return startChild([DRIVER, JSON.stringify(spec)], { PATH: process.env.PATH, HOME: spec.layout.home }).done;
}

/**
 * A used workspace, reset (its archive captured ARCHIVED_SERVICES), then used again, so the
 * pre-restore archive of any restore holds real work. `original` is the workspace before
 * the reset; `replaced` the one a restore replaces.
 */
async function resetWorld({ extraOutputs = 0, fixtureContent = false } = {}) {
  const ws = makeWorkspace({ realDb: false });
  for (let index = 1; index <= extraOutputs; index += 1) {
    writeFileSync(path.join(ws.comfy, "output", `render_${String(index).padStart(5, "0")}_.png`), `render ${index}`);
  }
  // A ComfyUI fixture that holds content is archived and recreated empty, and a restore replaces that empty one.
  if (fixtureContent) writeFileSync(path.join(ws.comfy, "input", "3d", "scan.glb"), "a mesh");
  const original = workspaceSnapshot(ws);
  const { confirm, approved } = await authorize(ws);
  const reset = await applyReset({ layout: ws.layout, confirm, approved, deps: deps(ws, { services: fakeServices({ capture: ARCHIVED_SERVICES }), initDatabase: fastInit }) });
  writeFileSync(path.join(ws.data, "db.json"), JSON.stringify({ projects: [{ id: "lego", name: "LEGO scene" }] }));
  writeFileSync(path.join(ws.comfy, "output", "after_reset_00001_.png"), "made after the reset");
  const replaced = workspaceSnapshot(ws);
  const manifest = JSON.parse(readFileSync(path.join(reset.archiveDir, "manifest.json"), "utf8"));
  return { ws, original, replaced, manifest, archiveId: reset.archiveId, archiveDir: reset.archiveDir };
}

/** Restore the world's archive in the crash driver and kill it at `crash`; returns the world with its pre-restore archive. */
async function crashRestore(world, crash) {
  const run = await runDriver({ op: "restore", layout: layoutArgs(world.ws), archiveId: world.archiveId, capture: CURRENT_SERVICES, crash: { journal: path.join(world.archiveDir, "journal.jsonl"), ...crash } });
  assert.equal(run.signal, "SIGKILL", `the restore had to die at ${crash.when}, not ${run.code === 0 ? "finish" : `fail: ${run.stderr}`}`);
  const preRestoreArchiveId = readdirSync(world.ws.layout.archiveBase).find((name) => name.includes("-pre-restore-"));
  return { ...world, preRestoreArchiveId, preDir: path.join(world.ws.layout.archiveBase, preRestoreArchiveId) };
}

const returnedKeys = (archiveDir) => readJournal(archiveDir).filter((line) => line.op === "returned").map((line) => `${line.root}/${line.name}`);

/** A /proc holding one process, `pid`, started at `start` clock ticks after boot (stat field 22). */
function fakeProc(pid, start) {
  const proc = mkdtempSync(path.join(SANDBOX, "proc-"));
  mkdirSync(path.join(proc, String(pid)));
  writeFileSync(path.join(proc, String(pid), "stat"), `${pid} (node worker) ${["S", ...Array(18).fill("0"), start, "0", "0"].join(" ")}\n`);
  return proc;
}

/** The workspace is the archived one again, and both archives say so. */
async function assertRestored(world) {
  assert.deepEqual(workspaceSnapshot(world.ws), world.original, "every path is back with its bytes, mode, mtime and inode");
  assert.equal((await verifyArchive(world.archiveDir)).restored, true);
  assert.equal(stateOf(world.archiveDir).phase, "restored");
  const pre = await verifyArchive(world.preDir);
  assert.equal(pre.ok, true, pre.problems.join("\n"));
  assert.match(readFileSync(path.join(world.preDir, "roots", "data", "db.json"), "utf8"), /LEGO scene/, "the replaced workspace is whole in its archive");
  const keys = returnedKeys(world.archiveDir);
  assert.equal(new Set(keys).size, keys.length, "each entry is journalled as returned once");
  assert.deepEqual([...keys].sort(), world.manifest.entries.map((entry) => `${entry.root}/${entry.name}`).sort());
  assert.deepEqual(await unfinishedOperations(world.ws.layout), []);
}

/** A stand-in `systemctl` for CLI runs: every unit is inactive, nothing awaits a reload, and any change to a unit fails. */
function systemctlShim() {
  const dir = mkdtempSync(path.join(SANDBOX, "systemctl-"));
  writeFileSync(path.join(dir, "systemctl"), [
    "#!/bin/sh",
    "printf '%s\\n' \"$*\" >> \"$(dirname \"$0\")/calls.log\"",
    "for arg in \"$@\"; do",
    "  case \"$arg\" in start|stop|restart|reload|daemon-reload|enable|disable|kill) echo \"systemctl stand-in refuses: $*\" >&2; exit 1;; esac",
    "done",
    "case \" $* \" in *\" list-units \"*) exit 0;; esac",
    "previous=\"\"",
    "for arg in \"$@\"; do",
    "  if [ \"$previous\" = \"-p\" ]; then",
    "    case \"$arg\" in ActiveState) echo \"ActiveState=inactive\";; MainPID) echo \"MainPID=0\";; LoadState) echo \"LoadState=not-found\";; *) echo \"$arg=\";; esac",
    "  fi",
    "  previous=\"$arg\"",
    "done",
    "",
  ].join("\n"), { mode: 0o755 });
  return { dir, calls: () => (existsSync(path.join(dir, "calls.log")) ? readFileSync(path.join(dir, "calls.log"), "utf8").split("\n").filter(Boolean) : []) };
}

/** A stand-in ComfyUI answering from this process: nothing queued, one entry in its history. */
async function comfyStandIn() {
  const server = http.createServer((request, response) => {
    response.setHeader("content-type", "application/json");
    if (request.url.startsWith("/queue")) response.end(JSON.stringify({ queue_running: [], queue_pending: [] }));
    else if (request.url.startsWith("/history")) response.end(JSON.stringify({ "prompt-1": {} }));
    else {
      response.statusCode = 404;
      response.end("{}");
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve) => {
      server.closeAllConnections();
      server.close(resolve);
    }),
  };
}

/** The real CLI against a world: its units are the stand-in's, Studio's URL is a port nothing listens on, ComfyUI is the stand-in. */
function startCli(ws, shim, comfyUrl, args) {
  const env = { PATH: `${shim.dir}${path.delimiter}${process.env.PATH}`, HOME: ws.base, ...ws.env };
  return startChild([
    CLI, ...args,
    "--app-root", ws.app, "--env-none", "--next-dropin-dir", ws.dropins,
    "--next-unit", "zb-test-next.service", "--forensics-unit", "zb-test-forensics.service",
    "--next-url", "http://127.0.0.1:1", "--comfy-url", comfyUrl, "--hash-concurrency", "2",
  ], env);
}

/* ---------------------------------------------- #98 item 1: interrupted restore */

describe("workspace reset: a restore that dies after its pre-restore seal (#98 item 1)", () => {
  test("the CLI restore killed mid-way is flagged by status, refused by restore and rollback, and finished by restore --resume", async () => {
    const world = await resetWorld({ extraOutputs: 40 });
    const { ws, archiveId, archiveDir, manifest } = world;
    const shim = systemctlShim();
    const comfy = await comfyStandIn();
    try {
      const cli = (...args) => startCli(ws, shim, comfy.url, args).done;
      const journal = path.join(archiveDir, "journal.jsonl");
      const returnedLines = () => (existsSync(journal) ? readFileSync(journal, "utf8").split("\n").filter((line) => line.includes("\"op\":\"returned\"")).length : 0);

      const running = startCli(ws, shim, comfy.url, ["restore", "--archive", archiveId, "--confirm", `RESTORE-${archiveId}`, "--json"]);
      while (running.child.exitCode === null && running.child.signalCode === null) {
        if (returnedLines() >= 3) {
          running.child.kill("SIGKILL");
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 1));
      }
      const killed = await running.done;
      assert.equal(killed.signal, "SIGKILL", `the restore had to be killed mid-way, not end: ${killed.stderr}`);
      const back = returnedLines();
      assert.ok(back >= 3 && back < manifest.entries.length, `killed while returning: ${back} of ${manifest.entries.length} entries were journalled back`);
      assert.equal(stateOf(archiveDir).phase, "sealed", "the target still says sealed while its entries are split");
      assert.equal(existsSync(path.join(archiveDir, "restored.json")), false);
      const preRestoreArchiveId = readdirSync(ws.layout.archiveBase).find((name) => name.includes("-pre-restore-"));
      const preDir = path.join(ws.layout.archiveBase, preRestoreArchiveId);
      assert.equal(stateOf(preDir).phase, "sealed");
      assert.equal((await verifyArchive(archiveDir)).ok, false, "a plain verify sees the entries that left");

      const frozen = worldSnapshot(ws);
      const resumeCommand = `restore --resume --archive ${archiveId} --confirm RESTORE-${archiveId}`;
      const status = await cli("status", "--json");
      assert.equal(status.code, 0, status.stderr);
      const flagged = JSON.parse(status.stdout).filter((archive) => archive.unfinished);
      assert.deepEqual(flagged.map((archive) => archive.archiveId).sort(), [archiveId, preRestoreArchiveId].sort());
      assert.ok(flagged.every((archive) => archive.unfinished.next === resumeCommand), "status names the command that finishes it");

      const again = await cli("restore", "--archive", archiveId, "--confirm", `RESTORE-${archiveId}`);
      assert.equal(again.code, 1);
      assert.match(again.stderr, /REFUSED: Restoring .* refused: the restore of .* was interrupted after its pre-restore archive .* was sealed\. Finish it first: restore --resume --archive/);
      const rollback = await cli("rollback", "--archive", preRestoreArchiveId, "--confirm", `ROLLBACK-${preRestoreArchiveId}`);
      assert.equal(rollback.code, 1);
      assert.match(rollback.stderr, /REFUSED: .*sealed pre-restore archive of an interrupted restore.*restore --resume --archive/);
      assert.deepEqual(worldSnapshot(ws), frozen, "status, the refused restore and the refused rollback changed nothing");

      const resumed = await cli("restore", "--resume", "--archive", archiveId, "--confirm", `RESTORE-${archiveId}`, "--json");
      assert.equal(resumed.code, 0, resumed.stderr);
      const result = JSON.parse(resumed.stdout);
      assert.equal(result.resumed, true);
      assert.equal(result.preRestoreArchiveId, preRestoreArchiveId);
      assert.ok(result.alreadyBack >= back, "every entry the killed restore returned was found by its inode");
      assert.equal(result.alreadyBack + result.returnedNow, manifest.entries.length);

      const verifyPre = await cli("verify", "--archive", preRestoreArchiveId, "--json");
      assert.equal(verifyPre.code, 0, verifyPre.stderr);
      assert.equal(JSON.parse(verifyPre.stdout).ok, true);
      const verifyTarget = await cli("verify", "--archive", archiveId, "--json");
      assert.equal(JSON.parse(verifyTarget.stdout).restored, true);
      await assertRestored({ ...world, preRestoreArchiveId, preDir });
      assert.ok(shim.calls().every((call) => /^--user (show|list-units) /.test(call)), `the CLI only read unit state:\n${shim.calls().join("\n")}`);
    } finally {
      await comfy.close();
    }
  });

  test("killed right after the pre-restore seal, the archive still verifies, yet a plain restore, an apply and a rollback refuse, and --resume finishes it", async () => {
    const world = await crashRestore(await resetWorld(), { when: "pre-restore-sealed" });
    const { ws, archiveId, archiveDir, preRestoreArchiveId } = world;
    assert.equal(stateOf(world.preDir).phase, "sealed");
    assert.deepEqual(returnedKeys(archiveDir), [], "nothing of the target had moved");
    assert.equal((await verifyArchive(archiveDir)).ok, true, "the trap: the archive verifies, so only the record of the interrupted restore can stop a second one");
    const frozen = worldSnapshot(ws);

    // A second restore here would archive the near-empty workspace and capture the services the first one stopped.
    const services = fakeServices({ capture: CURRENT_SERVICES });
    await assert.rejects(
      restoreArchive({ layout: ws.layout, archiveId, confirm: `RESTORE-${archiveId}`, deps: deps(ws, { services }) }),
      (error) => error instanceof ResetRefusal && /was interrupted after its pre-restore archive/.test(error.message) && error.message.includes(`restore --resume --archive ${archiveId}`),
    );
    await assert.rejects(applyReset({ layout: ws.layout, confirm: "e".repeat(64), deps: deps(ws, { services }) }), /Resetting refused: the restore of .* was interrupted/);
    await assert.rejects(
      rollbackOperation({ layout: ws.layout, archiveId: preRestoreArchiveId, confirm: `ROLLBACK-${preRestoreArchiveId}`, deps: { services } }),
      /sealed pre-restore archive of an interrupted restore/,
    );
    assert.deepEqual(services.calls, [], "every refusal came before any service was touched");
    assert.deepEqual(worldSnapshot(ws), frozen);
    const listed = await listArchives(ws.layout);
    assert.deepEqual(listed.filter((archive) => archive.unfinished).map((archive) => [archive.archiveId, archive.unfinished.kind]).sort(), [[archiveId, "restore"], [preRestoreArchiveId, "restore"]].sort());

    const resumeServices = fakeServices();
    const result = await resumeRestore({ layout: ws.layout, archiveId, confirm: `RESTORE-${archiveId}`, deps: deps(ws, { services: resumeServices }) });
    assert.equal(result.alreadyBack, 0);
    assert.equal(result.returnedNow, world.manifest.entries.length);
    assert.deepEqual(resumeServices.calls, ["assertStopped", "start"], "the services the restore stopped were checked still stopped, then started");
    assert.equal(resumeServices.starts[0].captured.next.wasActive, true, "Studio ran before the restore, so it runs again");
    assert.equal(resumeServices.starts[0].captured.forensics.unitText, ARCHIVED_SERVICES.forensics.unitText, "configured as archived (#98 item 2)");
    await assertRestored(world);
  });

  test("killed after every entry came back, during the final proof, --resume proves it again and finishes", async () => {
    const world = await resetWorld();
    const crashed = await crashRestore(world, { when: "returned", count: world.manifest.entries.length });
    assert.equal(returnedKeys(crashed.archiveDir).length, world.manifest.entries.length);
    assert.equal(existsSync(path.join(crashed.archiveDir, "restored.json")), false, "the proof never recorded its result");
    const result = await resumeRestore({ layout: crashed.ws.layout, archiveId: crashed.archiveId, confirm: `RESTORE-${crashed.archiveId}`, deps: deps(crashed.ws) });
    assert.equal(result.alreadyBack, world.manifest.entries.length);
    assert.equal(result.returnedNow, 0);
    await assertRestored(crashed);
  });

  test("--resume refuses while the process working on the restore still runs; the same pid started at another time is not that process", async () => {
    const world = await crashRestore(await resetWorld(), { when: "returned", count: 3 });
    const { ws, archiveId, preDir } = world;
    const owner = stateOf(preDir).owner;
    assert.ok(owner?.pid && owner.start, "the restore recorded the process working on it: its pid and start time");
    const frozen = worldSnapshot(ws);
    // Slow, not dead: two runs must never move the same entries.
    await assert.rejects(
      resumeRestore({ layout: ws.layout, archiveId, confirm: `RESTORE-${archiveId}`, deps: deps(ws, { procRoot: fakeProc(owner.pid, owner.start) }) }),
      /Resuming the restore of .* refused: the process working on .* \(pid \d+\) is still running/,
    );
    assert.deepEqual(worldSnapshot(ws), frozen, "nothing moved");
    // The pid was reused by a process that started later: the restore's own process is gone.
    await resumeRestore({ layout: ws.layout, archiveId, confirm: `RESTORE-${archiveId}`, deps: deps(ws, { procRoot: fakeProc(owner.pid, `${owner.start}9`) }) });
    await assertRestored(world);
  });

  test("killed after its proof was recorded, --resume proves again and finishes; a difference found only then is refused, never undone", async () => {
    const world = await crashRestore(await resetWorld(), { when: "proof-recorded" });
    assert.equal(existsSync(path.join(world.archiveDir, "restored.json")), true);
    assert.equal(stateOf(world.archiveDir).phase, "sealed", "the state did not say restored yet");
    await resumeRestore({ layout: world.ws.layout, archiveId: world.archiveId, confirm: `RESTORE-${world.archiveId}`, deps: deps(world.ws) });
    await assertRestored(world);

    // The same moment, but a governance record in the workspace has since changed (a new ctime).
    const later = await crashRestore(await resetWorld(), { when: "proof-recorded" });
    const governance = path.join(later.ws.forensics, "gpu-qualification.json");
    chmodSync(governance, 0o600);
    const services = fakeServices();
    await assert.rejects(
      resumeRestore({ layout: later.ws.layout, archiveId: later.archiveId, confirm: `RESTORE-${later.archiveId}`, deps: deps(later.ws, { services }) }),
      (error) => /Restored governance lost its identity/.test(error.message) && error.reversed === undefined && error.rollback === undefined,
    );
    assert.deepEqual(readdirSync(path.join(later.archiveDir, "roots", "data")), [], "nothing went back into an archive that already recorded its restore");
    assert.equal(existsSync(governance), true);
    assert.equal(stateOf(later.preDir).phase, "sealed", "the replaced workspace stays in its archive");
    assert.deepEqual(services.calls, ["assertStopped"], "and nothing was started over a workspace that no longer proves");
  });

  test("--resume refuses, changing nothing, while a service runs, the pre-restore archive is not whole, something else stands at an entry's path, or a stranger sits in the workspace", async () => {
    const world = await crashRestore(await resetWorld(), { when: "returned", count: 3 });
    const { ws, archiveId, archiveDir, preDir } = world;
    assert.deepEqual(returnedKeys(archiveDir), ["data/activity", "data/backups", "data/characters.json"]);
    const resume = (services = fakeServices()) => resumeRestore({ layout: ws.layout, archiveId, confirm: `RESTORE-${archiveId}`, deps: deps(ws, { services }) });
    const frozen = worldSnapshot(ws);

    const running = Object.assign(fakeServices(), { assertStopped: async () => { throw new Error("zb-studio-next.service is still active."); } });
    await assert.rejects(resume(running), /zb-studio-next\.service is still active/);
    assert.deepEqual(worldSnapshot(ws), frozen, "a running Studio: nothing moved");

    // The replaced workspace is no longer whole in its archive (one file held aside, outside every root).
    const preData = path.join(preDir, "roots", "data");
    const aside = path.join(ws.base, "held-aside-db.json");
    chmodSync(preData, 0o700);
    renameSync(path.join(preData, "db.json"), aside);
    await assert.rejects(resume(), /pre-restore archive .* is not whole .*Nothing was changed/);
    renameSync(aside, path.join(preData, "db.json"));
    chmodSync(preData, 0o500);
    assert.deepEqual(worldSnapshot(ws), frozen, "a broken pre-restore archive: nothing moved");

    // A file that is not the archived one, at the path of an entry still in the archive.
    const waiting = world.manifest.entries.find((entry) => entry.root === "comfy-output" && entry.kind === "file");
    const impostor = path.join(ws.comfy, "output", waiting.name);
    assert.equal(existsSync(path.join(archiveDir, "roots", "comfy-output", waiting.name)), true, "that entry is still in the archive");
    writeFileSync(impostor, "not the archived render");
    await assert.rejects(resume(), (error) => error instanceof ResetRefusal && error.message.includes(`${impostor} holds something other than comfy-output/${waiting.name}`) && /Nothing was changed/.test(error.message));
    rmSync(impostor);
    assert.deepEqual(worldSnapshot(ws), frozen, "an impostor: nothing moved, the archived render untouched");

    // A returned entry replaced in the workspace by another file of its name: only its inode tells them apart.
    const returned = path.join(ws.data, "characters.json");
    const keptAside = path.join(ws.base, "held-aside-characters.json");
    renameSync(returned, keptAside);
    writeFileSync(returned, JSON.stringify({ characters: [] }));
    await assert.rejects(resume(), /data\/characters\.json is neither in the archive nor back in the workspace.*Nothing was changed/);
    rmSync(returned);
    renameSync(keptAside, returned);
    assert.deepEqual(worldSnapshot(ws), frozen, "a look-alike: nothing moved");

    // Something archivable that belongs to neither archive.
    const stranger = path.join(ws.comfy, "output", "late_00001_.png");
    writeFileSync(stranger, "rendered while the restore was down");
    await assert.rejects(resume(), /holds 1 entry that belongs neither to .*first: comfy-output\/late_00001_\.png/);
    rmSync(stranger);
    assert.deepEqual(worldSnapshot(ws), frozen, "a stranger: nothing moved");

    await resume();
    await assertRestored(world);
  });

  test("a resumed restore whose proof fails is undone: the entries go back, frozen, and the replaced workspace and its services come back", async () => {
    const world = await crashRestore(await resetWorld(), { when: "returned", count: 3 });
    const { ws, archiveId, archiveDir, preDir } = world;
    // A governance record still in the archive gets a new ctime (a chmod to its own mode): only the proof sees it.
    chmodSync(path.join(archiveDir, "roots", "data", "forensics", "gpu-qualification.json"), 0o600);
    const services = fakeServices();
    await assert.rejects(
      resumeRestore({ layout: ws.layout, archiveId, confirm: `RESTORE-${archiveId}`, deps: deps(ws, { services }) }),
      (error) => /Restored governance lost its identity/.test(error.message) && error.reversed.length === world.manifest.entries.length && error.restart.started === true,
    );
    assert.deepEqual(workspaceSnapshot(ws), world.replaced, "the workspace the restore replaced is back, byte for byte");
    const verification = await verifyArchive(archiveDir);
    assert.equal(verification.ok, true, `the archive holds every entry again, frozen: ${verification.problems.join("\n")}`);
    assert.equal(stateOf(archiveDir).phase, "sealed");
    assert.equal(stateOf(preDir).phase, "rolled-back");
    assert.deepEqual(await unfinishedOperations(ws.layout), [], "nothing is left half done");
    assert.deepEqual(services.calls, ["assertStopped", "start"]);
    assert.equal(services.starts[0].captured.next.source, "current", "the services restart as they ran before the restore");
    assert.equal(services.starts[0].captured.forensics.unitText, CURRENT_SERVICES.forensics.unitText);
  });

  /** The replaced workspace is back, its empty fixture made again (a new directory, so its inode is not compared). */
  function assertReplacedBack(world) {
    const fixture = path.join(world.ws.comfy, "input", "3d");
    assert.equal(existsSync(fixture), true, "the empty fixture the restore replaced is back");
    assert.deepEqual(readdirSync(fixture), []);
    const fixtureKey = path.relative(world.ws.base, fixture);
    const exceptFixtureInode = (snap) => ({ ...snap, [fixtureKey]: { ...snap[fixtureKey], ino: null } });
    assert.deepEqual(exceptFixtureInode(workspaceSnapshot(world.ws)), exceptFixtureInode(world.replaced), "everything else is the replaced workspace, byte for byte");
  }

  test("a restore killed before its first line in the archive's journal is still one restore to its resumes: each return is journalled once, and an undoing puts back the empty fixture a resume replaced", async () => {
    const world = await crashRestore(await resetWorld({ fixtureContent: true }), { when: "pre-restore-sealed" });
    const { ws, archiveId, archiveDir, preDir, manifest } = world;
    assert.ok(!readJournal(archiveDir).some((line) => line.op === "restore-intent"), "the restore died before its first line in the archive's journal");

    // The first resume dies after returning two entries; the second takes it up.
    const dying = await runDriver({ op: "resume", layout: layoutArgs(ws), archiveId, crash: { when: "returned", count: 2, journal: path.join(archiveDir, "journal.jsonl") } });
    assert.equal(dying.signal, "SIGKILL", dying.stderr);
    assert.equal(returnedKeys(archiveDir).length, 2);
    // Only the proof sees this: a governance record still in the archive gets a new ctime.
    chmodSync(path.join(archiveDir, "roots", "data", "forensics", "gpu-qualification.json"), 0o600);
    await assert.rejects(
      resumeRestore({ layout: ws.layout, archiveId, confirm: `RESTORE-${archiveId}`, deps: deps(ws) }),
      (error) => /Restored governance lost its identity/.test(error.message) && error.reversed.length === manifest.entries.length,
    );
    assertReplacedBack(world);
    const keys = returnedKeys(archiveDir);
    assert.equal(new Set(keys).size, keys.length, "the second resume read the first one's returns: each entry is journalled as returned once");
    assert.equal((await verifyArchive(archiveDir)).ok, true);
    assert.equal(stateOf(preDir).phase, "rolled-back");
    assert.deepEqual(await unfinishedOperations(ws.layout), []);
  });

  test("a restore killed right after it removed the empty fixture has journalled that removal, so the undoing of its resume makes the fixture again", async () => {
    const fixtureWorld = await resetWorld({ fixtureContent: true });
    const fixture = path.join(fixtureWorld.ws.comfy, "input", "3d");
    const world = await crashRestore(fixtureWorld, { when: "fixture-removed", path: fixture });
    const { ws, archiveId, archiveDir, preDir } = world;
    assert.equal(existsSync(fixture), false, "the restore died after removing the empty fixture, before its archived original came back");
    // Only the proof sees this: a governance record gets a new ctime. The forensic root came back
    // before the fixture's turn, so the record is in the workspace.
    const governance = path.join(ws.forensics, "gpu-qualification.json");
    assert.equal(existsSync(governance), true);
    chmodSync(governance, 0o600);
    await assert.rejects(resumeRestore({ layout: ws.layout, archiveId, confirm: `RESTORE-${archiveId}`, deps: deps(ws) }), /Restored governance lost its identity/);
    assertReplacedBack(world);
    assert.ok(readJournal(archiveDir).some((line) => line.op === "fixture-replaced"), "the dead restore had journalled the removal before making it");
    assert.equal((await verifyArchive(archiveDir)).ok, true);
    assert.equal(stateOf(preDir).phase, "rolled-back");
  });

  test("a journal line torn by a kill is dropped, the lines written after it stay readable, and any other malformed line stops the reader", async () => {
    const ws = makeWorkspace({ realDb: false });
    const { confirm, approved } = await authorize(ws);
    const before = workspaceSnapshot(ws);
    await assert.rejects(applyReset({ layout: ws.layout, confirm, approved, deps: deps(ws, { initDatabase: () => { throw new Error("migration exploded"); } }) }), /migration exploded/);
    const [archive] = await listArchives(ws.layout);
    const archiveDir = path.join(ws.layout.archiveBase, archive.archiveId);
    const journal = path.join(archiveDir, "journal.jsonl");
    const whole = readFileSync(journal, "utf8");
    // A run killed in the middle of writing its next line, then rolled back twice.
    writeFileSync(journal, `${whole}{"at":"2026-11-23T00:00:00.000Z","op":"create-int`);
    writeFileSync(path.join(archiveDir, "state.json"), JSON.stringify({ ...stateOf(archiveDir), phase: "moved" }));
    const again = await rollbackArchive(ws.layout, archiveDir);
    assert.deepEqual([again.returned, again.removed], [[], []], "the torn line is read as the step that never began");
    const lines = readFileSync(journal, "utf8").split("\n");
    const fragment = lines.findIndex((line) => line.endsWith("\"op\":\"create-int"));
    assert.ok(fragment > 0 && lines[fragment + 1].includes("\"op\":\"torn-line-above\""), "the fragment is kept on its own line, marked torn");
    const third = await rollbackArchive(ws.layout, archiveDir);
    assert.deepEqual(third.returned, [], "a journal with a marked fragment in the middle stays readable");
    writeFileSync(journal, `{"op":"move-intent"\n${whole}`);
    await assert.rejects(rollbackArchive(ws.layout, archiveDir), /journal\.jsonl line 1 is not JSON/, "a malformed line nothing marked torn is corruption");
    assert.deepEqual(workspaceSnapshot(ws), before);
  });

  test("an undoing that dies is finished by --resume while the pre-restore archive is sealed, and by rollback once it is being undone", async () => {
    // Killed while putting entries back into the archive: the pre-restore archive is still sealed.
    const first = await crashRestore(await resetWorld(), { when: "returned", count: 3 });
    chmodSync(path.join(first.archiveDir, "roots", "data", "forensics", "gpu-qualification.json"), 0o600);
    const dying = await runDriver({ op: "resume", layout: layoutArgs(first.ws), archiveId: first.archiveId, capture: CURRENT_SERVICES, crash: { when: "reversed", count: 2, journal: path.join(first.archiveDir, "journal.jsonl") } });
    assert.equal(dying.signal, "SIGKILL", dying.stderr);
    assert.equal(stateOf(first.preDir).phase, "sealed");
    assert.deepEqual((await unfinishedOperations(first.ws.layout)).map((operation) => operation.kind), ["restore"]);
    await assert.rejects(
      resumeRestore({ layout: first.ws.layout, archiveId: first.archiveId, confirm: `RESTORE-${first.archiveId}`, deps: deps(first.ws) }),
      /Restored governance lost its identity/,
    );
    assert.deepEqual(workspaceSnapshot(first.ws), first.replaced);
    assert.equal((await verifyArchive(first.archiveDir)).ok, true);
    assert.deepEqual(await unfinishedOperations(first.ws.layout), []);

    // Killed while the replaced workspace comes back from its pre-restore archive: rollback finishes it.
    const second = await crashRestore(await resetWorld(), { when: "returned", count: 3 });
    chmodSync(path.join(second.archiveDir, "roots", "data", "forensics", "gpu-qualification.json"), 0o600);
    const dyingAgain = await runDriver({ op: "resume", layout: layoutArgs(second.ws), archiveId: second.archiveId, capture: CURRENT_SERVICES, crash: { when: "pre-restore-reversing" } });
    assert.equal(dyingAgain.signal, "SIGKILL", dyingAgain.stderr);
    assert.equal(stateOf(second.preDir).phase, "reversing");
    const [open] = await unfinishedOperations(second.ws.layout);
    assert.equal(open.next, `rollback --archive ${second.preRestoreArchiveId} --confirm ROLLBACK-${second.preRestoreArchiveId}`);
    await assert.rejects(resumeRestore({ layout: second.ws.layout, archiveId: second.archiveId, confirm: `RESTORE-${second.archiveId}`, deps: deps(second.ws) }), /was being undone when it stopped.*Finish undoing it with: rollback --archive/);
    const services = fakeServices();
    await rollbackOperation({ layout: second.ws.layout, archiveId: second.preRestoreArchiveId, confirm: `ROLLBACK-${second.preRestoreArchiveId}`, deps: { services } });
    assert.deepEqual(workspaceSnapshot(second.ws), second.replaced);
    assert.equal((await verifyArchive(second.archiveDir)).ok, true);
    assert.deepEqual(await unfinishedOperations(second.ws.layout), []);
    assert.equal(services.starts[0].captured.next.source, "current");
  });
});

/* ---------------------------------------------- #98 items 2, 4 and 5 */

describe("workspace reset: restart activity, journalled creation, frozen tops (#98 items 2, 4, 5)", () => {
  test("restartCapture: whether a service runs follows the pre-restore capture, how it runs follows the archive (#98 item 2)", () => {
    const plan = restartCapture(CURRENT_SERVICES, ARCHIVED_SERVICES);
    assert.equal(plan.next.wasActive, true, "Studio ran before the restore; the archive recorded it stopped");
    assert.equal(plan.next.configuredFrom, "pre-restore", "and recorded no configuration for it");
    assert.equal(plan.forensics.unitText, ARCHIVED_SERVICES.forensics.unitText);
    assert.equal(plan.forensics.mainPid, CURRENT_SERVICES.forensics.mainPid);
    assert.equal(plan.forensics.configuredFrom, "archive");

    const downBefore = restartCapture(
      { next: { unit: "n", wasActive: false, mainPid: null }, forensics: { unit: "f", wasActive: false, mainPid: null } },
      { next: { unit: "n", wasActive: true, mainPid: 3 }, forensics: { unit: "f", wasActive: true, mainPid: 4, unitText: "archived" } },
    );
    assert.equal(downBefore.next.wasActive, false, "a service that was not running before the restore is not started");
    assert.equal(downBefore.forensics.wasActive, false);
    assert.deepEqual(restartCapture({ fake: true }, { other: 1 }), { fake: true }, "a capture without services passes through");
    assert.equal(restartCapture(null, ARCHIVED_SERVICES), null);
  });

  test("an apply killed between recreating a ComfyUI fixture and journalling it is rolled back by the tool (#98 item 4)", async () => {
    const ws = makeWorkspace({ realDb: false });
    writeFileSync(path.join(ws.comfy, "input", "3d", "scan.glb"), "a mesh");
    const original = workspaceSnapshot(ws);
    const { confirm, approved } = await authorize(ws);
    const approvedFile = path.join(ws.base, "approved.json");
    writeFileSync(approvedFile, JSON.stringify(approved));
    const fixture = path.join(ws.comfy, "input", "3d");
    const run = await runDriver({ op: "apply", layout: layoutArgs(ws), confirm, approvedFile, capture: ARCHIVED_SERVICES, crash: { when: "created-pending", path: fixture, entry: "comfy-input/3d" } });
    assert.equal(run.signal, "SIGKILL", run.stderr);
    const [archive] = await listArchives(ws.layout);
    const archiveDir = path.join(ws.layout.archiveBase, archive.archiveId);
    const lines = readJournal(archiveDir);
    assert.ok(lines.some((line) => line.op === "create-intent" && line.path === fixture && line.kind === "directory"), "the intent was journalled before the directory was made");
    assert.ok(!lines.some((line) => line.op === "created" && line.path === fixture), "and the run died before recording what it made");
    assert.deepEqual(readdirSync(fixture), [], "the fresh, empty fixture stands where the archived one goes back");
    assert.equal(archive.unfinished?.kind, "reset");

    const services = fakeServices();
    const owner = stateOf(archiveDir).owner;
    await assert.rejects(
      rollbackOperation({ layout: ws.layout, archiveId: archive.archiveId, confirm: `ROLLBACK-${archive.archiveId}`, deps: { services, procRoot: fakeProc(owner.pid, owner.start) } }),
      /Rolling back .* refused: the process working on .* is still running/,
    );
    assert.deepEqual(services.calls, [], "no rollback under a run that is still going");
    const { rollback } = await rollbackOperation({ layout: ws.layout, archiveId: archive.archiveId, confirm: `ROLLBACK-${archive.archiveId}`, deps: { services } });
    assert.deepEqual(rollback.removed, [fixture], "only the run's own empty directory went");
    assert.deepEqual(workspaceSnapshot(ws), original, "every original is back, the fixture with its mesh");
    assert.deepEqual(services.calls, ["assertStopped", "start"]);
    assert.equal(services.starts[0].captured.forensics.unitText, ARCHIVED_SERVICES.forensics.unitText, "restarted as they ran before the apply");
  });

  test("an apply killed inside the fresh database's creation is rolled back by the tool (#98 item 4)", async () => {
    const ws = makeWorkspace({ realDb: false });
    const original = workspaceSnapshot(ws);
    const originalDb = readFileSync(ws.layout.dbPath);
    const { confirm, approved } = await authorize(ws);
    const approvedFile = path.join(ws.base, "approved.json");
    writeFileSync(approvedFile, JSON.stringify(approved));
    const run = await runDriver({ op: "apply", layout: layoutArgs(ws), confirm, approvedFile, capture: ARCHIVED_SERVICES, crash: { when: "in-init-db" } });
    assert.equal(run.signal, "SIGKILL", run.stderr);
    const [archive] = await listArchives(ws.layout);
    const archiveDir = path.join(ws.layout.archiveBase, archive.archiveId);
    const lines = readJournal(archiveDir);
    assert.ok(lines.some((line) => line.op === "create-intent" && line.path === ws.layout.dbPath && line.kind === "database"));
    assert.ok(!lines.some((line) => line.op === "created"), "nothing was recorded as created");
    assert.ok(existsSync(ws.layout.dbPath), "the fresh database stands at the original's path");

    const { rollback } = await rollbackOperation({ layout: ws.layout, archiveId: archive.archiveId, confirm: `ROLLBACK-${archive.archiveId}`, deps: { services: fakeServices() } });
    assert.deepEqual(rollback.removed, [ws.layout.dbPath]);
    assert.deepEqual(readFileSync(ws.layout.dbPath), originalDb, "the original database is back");
    assert.deepEqual(workspaceSnapshot(ws), original);
  });

  /** After a failed apply whose rollback returned everything: the journal as it stood had the rerun died with the database recorded only as an intent. */
  function forgetDatabaseRecords(archiveDir, dbPath) {
    chmodSync(archiveDir, 0o700);
    const lines = readJournal(archiveDir).filter((line) => line.op !== "rolled-back" && line.op !== "removed-created" && !(line.op === "created" && line.path.startsWith(dbPath)));
    assert.ok(lines.some((line) => line.op === "create-intent" && line.path === dbPath), "the database's intent stays");
    writeFileSync(path.join(archiveDir, "journal.jsonl"), `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);
    writeFileSync(path.join(archiveDir, "state.json"), JSON.stringify({ ...stateOf(archiveDir), phase: "moved" }));
  }

  const writesThenFails = (target) => {
    writeFileSync(target, "the fresh database");
    throw new Error("migration failed after writing");
  };

  test("a rerun rollback never removes a sidecar of the returned original database, though the fresh one's sidecar was only an intent (#98 item 4)", async () => {
    const ws = makeWorkspace({ realDb: false });
    const dbPath = ws.layout.dbPath;
    const { confirm, approved } = await authorize(ws);
    const before = workspaceSnapshot(ws);
    await assert.rejects(applyReset({ layout: ws.layout, confirm, approved, deps: deps(ws, { initDatabase: writesThenFails }) }), /migration failed after writing/);
    assert.deepEqual(workspaceSnapshot(ws), before);
    const [archive] = await listArchives(ws.layout);
    const archiveDir = path.join(ws.layout.archiveBase, archive.archiveId);
    // The original database is back, and something that opened it left an index the manifest never saw.
    writeFileSync(`${dbPath}-shm`, "an index the returned original grew");
    forgetDatabaseRecords(archiveDir, dbPath);
    const again = await rollbackArchive(ws.layout, archiveDir);
    assert.deepEqual(again.removed, []);
    assert.ok(again.kept.some((entry) => entry.startsWith(`${dbPath} `) && /an archived original stands there/.test(entry)));
    assert.ok(again.kept.some((entry) => entry.startsWith(`${dbPath}-shm `) && /original database is back at its path/.test(entry)));
    assert.equal(readFileSync(`${dbPath}-shm`, "utf8"), "an index the returned original grew");
    assert.deepEqual(workspaceSnapshot(ws), before);
  });

  test("a rerun rollback never removes an archived original sidecar that came back before its database did (#98 item 4)", async () => {
    const ws = makeWorkspace({ realDb: false });
    const dbPath = ws.layout.dbPath;
    // An index archived with the database; in rollback-journal mode SQLite never reads it.
    writeFileSync(`${dbPath}-shm`, "the original database's index");
    const { confirm, approved } = await authorize(ws);
    const before = workspaceSnapshot(ws);
    await assert.rejects(applyReset({ layout: ws.layout, confirm, approved, deps: deps(ws, { initDatabase: writesThenFails }) }), /migration failed after writing/);
    assert.equal(readFileSync(`${dbPath}-shm`, "utf8"), "the original database's index");
    const [archive] = await listArchives(ws.layout);
    const archiveDir = path.join(ws.layout.archiveBase, archive.archiveId);
    // A rollback returns entries last-moved first: the sidecar came back, then the process died before the database did.
    renameSync(dbPath, path.join(archiveDir, "roots", "data", path.basename(dbPath)));
    forgetDatabaseRecords(archiveDir, dbPath);
    const again = await rollbackArchive(ws.layout, archiveDir);
    assert.deepEqual(again.removed, []);
    assert.ok(again.kept.some((entry) => entry.startsWith(`${dbPath}-shm `) && /an archived original stands there/.test(entry)));
    assert.deepEqual(again.returned, ["data/cockpit.db"]);
    assert.equal(readFileSync(`${dbPath}-shm`, "utf8"), "the original database's index");
    assert.deepEqual(workspaceSnapshot(ws), before);
  });

  test("an undone restore leaves a returned top directory that had no write bit frozen as the archive holds it, so the archive verifies (#98 item 5)", async () => {
    const ws = makeWorkspace({ realDb: false });
    mkdirSync(path.join(ws.data, "sealed-notes"));
    writeFileSync(path.join(ws.data, "sealed-notes", "note.txt"), "a note");
    chmodSync(path.join(ws.data, "sealed-notes"), 0o555);
    const { confirm, approved } = await authorize(ws);
    const reset = await applyReset({ layout: ws.layout, confirm, approved, deps: deps(ws, { initDatabase: fastInit }) });
    const archivedTop = path.join(reset.archiveDir, "roots", "data", "sealed-notes");
    assert.equal(statSync(archivedTop).mode & 0o777, 0o555);
    writeFileSync(path.join(ws.data, "db.json"), "{\"projects\":[]}");
    const replaced = workspaceSnapshot(ws);
    const services = fakeServices();
    const stop = services.stop;
    // While the restore runs, a governance record in the archive gets a new ctime; only the restore's final proof sees it.
    services.stop = async () => {
      chmodSync(path.join(reset.archiveDir, "roots", "data", "forensics", "gpu-qualification.json"), 0o600);
      return stop();
    };
    await assert.rejects(
      restoreArchive({ layout: ws.layout, archiveId: reset.archiveId, confirm: `RESTORE-${reset.archiveId}`, deps: deps(ws, { services }) }),
      (error) => /Restored governance lost its identity/.test(error.message) && error.reversed.includes("data/sealed-notes"),
    );
    assert.equal(statSync(archivedTop).mode & 0o777, 0o555, "the top went back to its frozen mode, not the writable one it was moved with");
    const verification = await verifyArchive(reset.archiveDir);
    assert.equal(verification.ok, true, verification.problems.join("\n"));
    assert.deepEqual(workspaceSnapshot(ws), replaced, "the replaced workspace is back");
    assert.deepEqual(services.calls, ["preflight", "stop", "assertStopped", "start"]);
  });
});

/* ----------------------------------------------------- #98 item 6 */

describe("workspace reset: authorization v2 binds every root, and v1 approvals still verify (#98 item 6)", () => {
  /** authorization.mjs's body exactly as v1 built it (PR #95, 2026-11-07), restated so any change to the v1 branch is caught. */
  function legacyV1Body(layout, inventory) {
    const db = `data/${path.basename(layout.dbPath)}`;
    const skip = new Set([db, `${db}-wal`, `${db}-shm`, `${db}-journal`]);
    const runtime = new Set(["forensics-state/service.sock", "forensics-state/service.sock.lock"]);
    return {
      schema: "zb-workspace-reset-authorization/v1",
      layout: {
        appRoot: layout.appRoot,
        dataDir: layout.dataDir,
        dbPath: layout.dbPath,
        forensicsRoot: layout.forensicsRoot,
        comfyInput: layout.comfyInput,
        comfyOutput: layout.comfyOutput,
        comfyModels: layout.comfyModels,
        trainersDir: layout.trainersDir,
        archiveBase: layout.archiveBase,
      },
      files: [...inventory.archive, ...inventory.keep]
        .filter((record) => !skip.has(record.path))
        .map((record) => ({ path: record.path, type: record.type, size: record.type === "file" ? record.size : null, sha256: record.type === "file" ? record.sha256 ?? null : null, target: record.target ?? null }))
        .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)),
      keep: inventory.keepNames.filter((entry) => !runtime.has(`${entry.root}/${entry.name}`)).sort((a, b) => (`${a.root}/${a.name}` < `${b.root}/${b.name}` ? -1 : 1)),
      database: boundDatabase(inventory.database),
      volatileTables: VOLATILE_TABLES,
    };
  }

  test("authorization v2 binds every root's directory, the drop-ins and the native state included, which v1 could not tell apart (#98 item 6)", async () => {
    const ws = makeWorkspace({ realDb: false });
    const here = await takeInventory(ws.layout, { hash: true });
    assert.equal(here.authorization.schema, AUTHORIZATION_SCHEMA);
    assert.deepEqual(here.authorization.layout.roots, ws.layout.roots.map((root) => ({ id: root.id, path: root.path })));
    const v1Digest = (inventory, layout) => authorizationDigest(authorizationBody({ layout, records: [...inventory.archive, ...inventory.keep], keepNames: inventory.keepNames, database: inventory.database, schema: AUTHORIZATION_SCHEMA_V1 }));

    // The same files, by root id and relative path, with the drop-in directory, then the native
    // state directory, somewhere else. Moved by rename, which keeps every byte and nanosecond mtime.
    const variants = [
      { from: ws.dropins, to: path.join(ws.base, "systemd-elsewhere", "zb-studio-next.service.d"), layout: (to) => resolveLayout({ appRoot: ws.app, env: ws.env, home: ws.base, nextDropinDir: to }) },
      { from: ws.state, to: path.join(ws.base, "state-elsewhere", "forensics"), layout: (to) => resolveLayout({ appRoot: ws.app, env: { ...ws.env, FORENSICS_STATE_DIR: to }, home: ws.base, nextDropinDir: ws.dropins }) },
    ];
    for (const variant of variants) {
      mkdirSync(path.dirname(variant.to), { recursive: true });
      renameSync(variant.from, variant.to);
      try {
        const moved = variant.layout(variant.to);
        const there = await takeInventory(moved, { hash: true });
        assert.deepEqual(there.authorization.files, here.authorization.files, "the files are the same by root id and relative path");
        assert.notEqual(there.report.authorizationDigest, here.report.authorizationDigest, "v2 binds the directory each root resolves to");
        assert.equal(v1Digest(there, moved), v1Digest(here, ws.layout), "v1 bound neither directory: the gap v2 closes");
        const services = fakeServices();
        await assert.rejects(
          applyReset({ layout: moved, confirm: here.report.authorizationDigest, approved: approvedManifest(ws.layout, here), deps: deps(ws, { services }) }),
          /no longer matches the authorized inventory: the roots resolved differently\. Nothing was changed/,
        );
        assert.deepEqual(services.calls, [], "an approval of other directories refuses before anything stops");
      } finally {
        renameSync(variant.to, variant.from);
      }
    }
  });

  test("a v1 approval written before v2 still verifies and applies, with or without its manifest (#98 item 6)", async () => {
    const ws = makeWorkspace({ realDb: false });
    const inventory = await takeInventory(ws.layout, { hash: true });
    const body = authorizationBody({ layout: ws.layout, records: [...inventory.archive, ...inventory.keep], keepNames: inventory.keepNames, database: inventory.database, schema: AUTHORIZATION_SCHEMA_V1 });
    assert.equal(authorizationDigest(body), authorizationDigest(legacyV1Body(ws.layout, inventory)), "the v1 body is byte for byte what v1 built");
    // The digest function itself is unchanged, so every recorded digest still hashes from its manifest's body.
    assert.equal(authorizationDigest({ b: [2, { d: null, c: "x" }], a: 1 }), createHash("sha256").update("{\"a\":1,\"b\":[2,{\"c\":\"x\",\"d\":null}]}").digest("hex"));
    const legacy = { schema: AUTHORIZATION_SCHEMA_V1, digest: authorizationDigest(body), body, mtimes: approvedManifest(ws.layout, inventory).mtimes };
    const result = await applyReset({ layout: ws.layout, confirm: legacy.digest, approved: legacy, deps: deps(ws, { initDatabase: fastInit }) });
    assert.ok(readJournal(result.archiveDir).some((line) => line.op === "authorized" && line.schema === AUTHORIZATION_SCHEMA_V1 && line.digest === legacy.digest));

    const bare = makeWorkspace({ realDb: false });
    const bareInventory = await takeInventory(bare.layout, { hash: true });
    const unknown = { ...authorizationBody({ layout: bare.layout, records: [...bareInventory.archive, ...bareInventory.keep], keepNames: bareInventory.keepNames, database: bareInventory.database }), schema: "zb-workspace-reset-authorization/v9" };
    await assert.rejects(
      applyReset({ layout: bare.layout, confirm: authorizationDigest(unknown), approved: { schema: unknown.schema, digest: authorizationDigest(unknown), body: unknown, mtimes: {} }, deps: deps(bare) }),
      /authorization schema zb-workspace-reset-authorization\/v9, which this tool does not know\. Nothing was changed/,
    );
    const bareDigest = authorizationDigest(legacyV1Body(bare.layout, bareInventory));
    const bareResult = await applyReset({ layout: bare.layout, confirm: bareDigest, deps: deps(bare, { initDatabase: fastInit }) });
    assert.ok(readJournal(bareResult.archiveDir).some((line) => line.op === "authorized" && line.schema === AUTHORIZATION_SCHEMA_V1), "a v1 digest alone is matched in v1");
  });
});
