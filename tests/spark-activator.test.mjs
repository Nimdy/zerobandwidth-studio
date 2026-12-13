/**
 * THE DEPLOY ACTIVATOR AND ITS COMPLETE ROLLBACK (orchestration unit 5, 2026-11-23).
 *
 * `scripts/spark/activate-next-slot.py` replaces the per-deploy copies of `activate-main.py` that lived outside Git.
 * Their rollback never returned the target slot's previous build, left the directories it made, recorded no outcome,
 * could not resume, ignored schema changes, and verified itself with a project page that had been deleted: the one
 * rollback ever run (deploy 88328f4, 2026-11-19) ended "NOT VERIFIED".
 *
 * Each test runs the real script (`python3 -I -B`, as production runs it) against a world in a temporary directory:
 *   - a live tree with two slot builds, a pointer naming slot-a and a few source files;
 *   - a deploy root whose candidate source replaces two files, adds two in new directories, and holds the candidate
 *     build for slot-b, whose source (lib/system/build-identity.ts) makes it report its identity in /api/health;
 *   - a stand-in `systemctl` (and `systemd-run`) that records each call and, like start-next.sh, reads the pointer
 *     and that slot's BUILD_ID when it starts the Next unit;
 *   - an HTTP stand-in for that Next, in this process: it serves what was last started (/api/health with the build
 *     block only for a build that reports one, the static build manifests of that slot, /api/system, /api/queue and
 *     a project page), and answers nothing while the unit is stopped.
 * Every world's live tree is hashed before the activation and compared, file by file, after the rollback.
 *
 * Break-tested 2026-11-23 on the Spark, each mutation applied to the script alone, seen red against the tests named,
 * then restored and its SHA-256 checked (mutation runner; results kept in qualification/rollback-drill-20261123):
 *   - the previous slot's return dropped (previous-<slot> never moved back) -> 2, 3, 5, 6a, 6b, 6c, 8 (4 crashes
 *     before the slot moves, so it has nothing to return);
 *   - the rollback verified with the data probes -> 3;
 *   - the slot-moved phase line not written -> 1, 2, 6a, 11;
 *   - both queue-idle checks dropped -> 7;
 *   - the protected-units preflight dropped -> 7;
 *   - the serving-slot BUILD_ID preflight dropped -> 7 (the case where the server still answers as the recorded build);
 *   - the schema gate dropped -> 6a, 6b;
 *   - the currency guard (a later deploy owns the tree) dropped -> 8;
 *   - the drill fence on the transient adapter's unit names dropped -> 9;
 *   - the fault-injection fence for the production unit dropped -> 10;
 *   - fault injection honoured without the config's consent -> 10;
 *   - the record allowed outside the deploy root -> 12;
 *   - the record kept when the queue turns busy just before the stop -> 7;
 *   - stopping a unit that is already down treated as a failure (the transient unit a drill's kill left collected,
 *     found by the drill itself on 2026-11-23) -> 13;
 *   - prune-snapshots deleting a snapshot whose record is unfinished or awaits the owner -> 14.
 * Added in review, 2026-11-23, each seen red the same way:
 *   - the schema gate keyed on the "started" line instead of the pointer naming the new build -> 6d;
 *   - a snapshot file that is gone treated as present (opening it created an empty database, which restore-snapshot
 *     then put in place of the live one) -> 6e;
 *   - restore-snapshot moving the live database aside before checking the snapshot's SHA-256 -> 6e;
 *   - the phase reader stopping at a torn line, and the phase writer appending onto one -> 4b;
 *   - forensics-server/ and ComfyUI/ copied when the config's `exclude` leaves them out -> 1b.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const ACTIVATOR = path.join(process.cwd(), "scripts", "spark", "activate-next-slot.py");
const NEXT_UNIT = "zb-test-next.service";
const PROTECTED = ["zb-test-forensics.service", "zb-test-comfy.service"];
const ACTIVATION_PHASES = ["planned", "stopped", "files-copied", "slot-moved", "slot-installed", "pointer-written", "started", "verified"];
const servers = [];
const roots = [];
after(() => {
  for (const server of servers) server.close();
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});

function write(root, rel, text) {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

/** The stand-in user manager: `systemctl --user show|stop|start|reset-failed` and `systemd-run --user --unit=X`. */
const STUB = String.raw`#!/usr/bin/env python3
import json, os, sqlite3, sys
from pathlib import Path
STATE = Path(__file__).resolve().parent.parent / "state"
WORLD = json.loads((STATE / "world.json").read_text())
NEXT = WORLD["nextUnit"]
args = sys.argv[1:]
with open(STATE / "calls.log", "a") as log:
    log.write(Path(sys.argv[0]).name + " " + " ".join(args) + "\n")

def unit_path(unit):
    return STATE / ("unit-" + unit)

def load(unit):
    path = unit_path(unit)
    return json.loads(path.read_text()) if path.exists() else {"ActiveState": "active", "MainPID": 4000}

def save(unit, data):
    unit_path(unit).write_text(json.dumps(data))

def start_next():
    live = Path(WORLD["live"])
    lines = (live / ".zb-next-slot").read_text().strip().split("\n")
    dist = live / ".next" / lines[0]
    build = (dist / "BUILD_ID").read_text().strip()
    served = {"slot": lines[0], "buildId": build, "servedRevision": lines[1] if len(lines) > 1 else None,
              "reportsHealth": (dist / "REPORTS_BUILD").exists(),
              "staticIds": sorted(os.listdir(dist / "static")) if (dist / "static").is_dir() else []}
    if (STATE / "migrate-on-start").exists() and build.startswith("build-N"):
        db = sqlite3.connect(str(live / "data" / "cockpit.db"))
        db.execute("CREATE TABLE IF NOT EXISTS new_thing (id INTEGER PRIMARY KEY, v TEXT)")
        db.execute("INSERT INTO new_thing (v) VALUES ('written by the new build')")
        db.commit()
        db.close()
    if (STATE / "alter-on-start").exists() and build.startswith("build-N"):
        db = sqlite3.connect(str(live / "data" / "cockpit.db"))
        if "extra" not in [r[1] for r in db.execute("PRAGMA table_info(projects)")]:
            db.execute("ALTER TABLE projects ADD COLUMN extra TEXT")
        db.commit()
        db.close()
    counter = STATE / "pid-counter"
    pid = int(counter.read_text()) + 1 if counter.exists() else 5000
    counter.write_text(str(pid))
    (STATE / "served.json").write_text(json.dumps(served))
    save(NEXT, {"ActiveState": "active", "MainPID": pid})

if Path(sys.argv[0]).name == "systemd-run":
    unit = next(a.split("=", 1)[1] for a in args if a.startswith("--unit="))
    assert unit == NEXT, unit
    start_next()
    sys.exit(0)
assert args[0] == "--user", args
action, unit = args[1], args[2]
loaded = load(unit).get("loaded", True)
if action == "show":
    data = load(unit)
    if (STATE / ("inactive-" + unit)).exists():
        data["ActiveState"] = "inactive"
    print("ActiveState=%s\nMainPID=%s\nLoadState=%s" % (data["ActiveState"], data["MainPID"], "loaded" if loaded else "not-found"))
elif action == "stop":
    if not loaded:
        print("Failed to stop %s: Unit %s not loaded." % (unit, unit), file=sys.stderr)
        sys.exit(5)
    # A transient unit started with --collect is unloaded as soon as it stops, as systemd does.
    save(unit, {"ActiveState": "inactive", "MainPID": 0, "loaded": not WORLD.get("transient")})
    if unit == NEXT:
        (STATE / "served.json").unlink(missing_ok=True)
elif action == "start":
    assert unit == NEXT, unit
    start_next()
elif action == "reset-failed":
    pass
else:
    sys.exit(2)
`;

/** The stand-in Next: what the unit last started, or no answer at all while it is stopped. */
function startNext(state) {
  let queueCalls = 0;
  const server = createServer((req, res) => {
    const servedFile = path.join(state, "served.json");
    if (!fs.existsSync(servedFile)) { req.socket.destroy(); return; }
    const served = JSON.parse(fs.readFileSync(servedFile, "utf8"));
    const flag = (name) => fs.existsSync(path.join(state, name));
    const send = (status, body, type = "application/json") => {
      res.writeHead(status, { "content-type": type });
      res.end(typeof body === "string" ? body : JSON.stringify(body));
    };
    const url = new URL(req.url, "http://127.0.0.1");
    if (url.pathname === "/api/health") {
      const build = { buildId: served.buildId, slot: served.slot, servedRevision: served.servedRevision };
      return send(200, { online: true, url: "http://127.0.0.1:8188", ...(served.reportsHealth ? { build } : {}) });
    }
    if (url.pathname === "/api/system") return send(flag("system-500") ? 500 : 200, { services: [] });
    if (url.pathname === "/api/queue") {
      queueCalls += 1;
      const from = flag("queue-busy-from") ? Number(fs.readFileSync(path.join(state, "queue-busy-from"), "utf8")) : Infinity;
      return send(200, { items: flag("queue-busy") || queueCalls >= from ? [{ kind: "render batch", jobClass: "gpu" }] : [] });
    }
    const manifest = /^\/_next\/static\/([^/]+)\/_buildManifest\.js$/.exec(url.pathname);
    if (manifest) return served.staticIds.includes(manifest[1]) ? send(200, "self.__BUILD_MANIFEST={}", "text/javascript") : send(404, "", "text/plain");
    if (url.pathname.startsWith("/projects/")) return send(flag("project-404") ? 404 : 200, "<html></html>", "text/html");
    return send(404, "", "text/plain");
  });
  servers.push(server);
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
}

async function makeWorld({ schemaChange = false, database = false, drill = false, previousReportsHealth = false, revisions = null } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "zb-activator-"));
  roots.push(root);
  const live = path.join(root, "live"), deploy = path.join(root, "deploy"), state = path.join(root, "state"), bin = path.join(root, "bin");
  const candidate = path.join(deploy, "candidate", "build-source");
  write(live, "package.json", '{"name":"cockpit"}\n');
  write(live, "lib/a.ts", "export const a = 1;\n");
  write(live, "lib/server/sqlite.ts", revisions ? `const SQLITE_RUNTIME_SCHEMA_REVISION = ${revisions[0]};\n` : "// schema v1\n");
  write(live, "app/page.tsx", "page v1\n");
  write(live, "forensics-server/server.py", "native v1\n");
  write(live, "ComfyUI/comfyui-server.sh", "comfy service v1\n");
  write(live, "node_modules/next/package.json", '{"version":"16.4.3"}\n');
  write(live, ".next/slot-a/BUILD_ID", "build-A1");
  write(live, ".next/slot-a/static/build-A1/_buildManifest.js", "a1");
  write(live, ".next/slot-b/BUILD_ID", "build-B0");
  write(live, ".next/slot-b/static/build-B0/_buildManifest.js", "b0");
  write(live, ".next/slot-b/server/page.js", "the previous slot-b build\n");
  write(live, ".zb-next-slot", "slot-a\nsrcA BUILD_ID=build-A1 2026-11-23T00:00:00+00:00\n");
  write(live, ".zb-deploy-revision", "srcA+native-next16.4.3+native-x\n2026-11-23T00:00:00+00:00 before\n");
  if (previousReportsHealth) {
    write(live, "lib/system/build-identity.ts", "// this build reports its identity in /api/health\n");
    write(live, ".next/slot-a/REPORTS_BUILD", "");
  }
  write(candidate, "package.json", '{"name":"cockpit"}\n');
  write(candidate, "lib/a.ts", "export const a = 2;\n");
  write(candidate, "lib/new/deep/b.ts", "export const b = 1;\n");
  write(candidate, "lib/system/build-identity.ts", "// this build reports its identity in /api/health\n");
  write(candidate, "lib/server/sqlite.ts", revisions ? `const SQLITE_RUNTIME_SCHEMA_REVISION = ${revisions[1]};\n` : schemaChange ? "// schema v2\n" : "// schema v1\n");
  write(candidate, "app/page.tsx", "page v2\n");
  write(candidate, "forensics-server/server.py", "native v2\n");
  write(candidate, "forensics-server/new_module.py", "a module the running service could import\n");
  write(candidate, "ComfyUI/comfyui-server.sh", "comfy service v2\n");
  write(candidate, ".env.local", "NEVER_COPIED=1\n");
  write(candidate, ".next/slot-b/BUILD_ID", "build-N");
  write(candidate, ".next/slot-b/REPORTS_BUILD", "");
  write(candidate, ".next/slot-b/static/build-N/_buildManifest.js", "n");
  write(candidate, ".next/slot-b/required-server-files.json", '{"config":{"distDir":".next/slot-b"}}');
  if (database) {
    fs.mkdirSync(path.join(live, "data"), { recursive: true });
    const db = new DatabaseSync(path.join(live, "data", "cockpit.db"));
    db.exec("PRAGMA journal_mode = WAL; CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT); INSERT INTO projects VALUES ('p1','one'),('p2','two');");
    db.close();
  }
  if (drill) write(root, ".zb-disposable.json", '{"purpose":"activator test"}\n');
  const unit = drill ? "zb-drill-next-test.service" : NEXT_UNIT;
  const protectedUnits = drill ? ["zb-drill-comfy-test.service"] : PROTECTED;
  write(state, "world.json", JSON.stringify({ live, nextUnit: unit, transient: drill }));
  write(state, `unit-${unit}`, JSON.stringify({ ActiveState: "active", MainPID: 4321 }));
  write(state, "served.json", JSON.stringify({ slot: "slot-a", buildId: "build-A1", servedRevision: "srcA BUILD_ID=build-A1 2026-11-23T00:00:00+00:00", reportsHealth: previousReportsHealth, staticIds: ["build-A1"] }));
  for (const name of ["systemctl", "systemd-run"]) {
    write(bin, name, STUB);
    fs.chmodSync(path.join(bin, name), 0o755);
  }
  const port = await startNext(state);
  const config = {
    schema: "zb-next-activation-config/v1",
    liveRoot: live, deployRoot: deploy, candidateSource: candidate,
    recordDir: path.join(deploy, "controlled-deployment"),
    source: "srcN", activeSlot: "slot-a", activeBuild: "build-A1", targetSlot: "slot-b", targetBuild: "build-N",
    port,
    service: drill
      ? { adapter: "transient", unit, command: ["/bin/true"], properties: ["MemoryMax=1G"], systemctl: path.join(bin, "systemctl"), systemdRun: path.join(bin, "systemd-run") }
      : { adapter: "systemd-unit", unit, systemctl: path.join(bin, "systemctl") },
    protectedUnits,
    exclude: ["forensics-server/", "ComfyUI/"],
    nodeModules: { requireDirectory: true, nextVersion: "16.4.3" },
    deployRevision: "{source}+native-next{nextVersion}+native-x",
    deployNote: "activator test",
    dataProbes: [{ kind: "status", path: "/projects/p1?stage=still", expect: 200 }],
    verifySeconds: 8, stopQuietSeconds: 3, faultInjection: true,
    ...(drill ? { drill: true } : {}),
  };
  return { root, live, deploy, state, candidate, config, record: config.recordDir };
}

function configFile(world, overrides = {}) {
  const file = path.join(world.root, `config-${Math.random().toString(36).slice(2)}.json`);
  fs.writeFileSync(file, JSON.stringify({ ...world.config, ...overrides }));
  return file;
}

function run(args, env = {}) {
  return new Promise((resolve) => {
    const childEnv = { ...process.env, ...env };
    if (!("ZB_ACTIVATOR_FAULT" in env)) delete childEnv.ZB_ACTIVATOR_FAULT;
    const child = spawn("python3", ["-I", "-B", ACTIVATOR, ...args], { env: childEnv, stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    child.stdout.on("data", (chunk) => { out += chunk; });
    child.stderr.on("data", (chunk) => { err += chunk; });
    const timer = setTimeout(() => child.kill("SIGKILL"), 120_000);
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      const lines = out.trim().split("\n").reverse();
      let last = null;
      for (const line of lines) { try { last = JSON.parse(line); break; } catch { /* a log line */ } }
      resolve({ code, signal, out, err, last });
    });
  });
}

const execute = (world, overrides, env) => run(["execute", "--config", configFile(world, overrides)], env);
const rollback = (record, ...extra) => run(["rollback", "--record", record, ...extra]);
const resume = (record, ...extra) => run(["resume", "--record", record, ...extra]);

function phases(record) {
  const file = path.join(record, "phases.jsonl");
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
}
const names = (record) => phases(record).map((p) => p.phase);

/** Every file and directory under a tree, by relative path, with each file's SHA-256. */
function snapshot(root, skip = []) {
  const out = {};
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(dir, entry.name), rel = path.relative(root, full);
      if (skip.some((prefix) => rel === prefix || rel.startsWith(`${prefix}/`))) continue;
      if (entry.isDirectory()) { out[rel] = "dir"; walk(full); }
      else out[rel] = createHash("sha256").update(fs.readFileSync(full)).digest("hex");
    }
  };
  walk(root);
  return out;
}
const calls = (world) => (fs.existsSync(path.join(world.state, "calls.log")) ? fs.readFileSync(path.join(world.state, "calls.log"), "utf8") : "");
const read = (file) => fs.readFileSync(file, "utf8");
const explain = (result) => `exit ${result.code} ${result.signal ?? ""}\n${result.out.slice(-4000)}\n${result.err.slice(-2000)}`;

test("1. an activation copies the plan, installs the slot, writes the pointer and verifies the new build by its health identity", async () => {
  const world = await makeWorld();
  const result = await execute(world);
  assert.equal(result.code, 0, explain(result));
  assert.deepEqual(names(world.record), ACTIVATION_PHASES);
  assert.equal(read(path.join(world.live, "lib/a.ts")), "export const a = 2;\n");
  assert.equal(read(path.join(world.live, "lib/new/deep/b.ts")), "export const b = 1;\n");
  assert.equal(read(path.join(world.live, "forensics-server/server.py")), "native v1\n", "an excluded tree is never copied");
  assert.equal(fs.existsSync(path.join(world.live, ".env.local")), false, ".env.local is never copied");
  assert.equal(read(path.join(world.live, ".next/slot-b/BUILD_ID")), "build-N");
  assert.equal(read(path.join(world.record, "rollback/previous-slot-b/BUILD_ID")), "build-B0", "the previous slot-b build is kept");
  assert.match(read(path.join(world.live, ".zb-next-slot")), /^slot-b\nsrcN BUILD_ID=build-N \S+\n$/);
  assert.match(read(path.join(world.live, ".zb-deploy-revision")), /^srcN\+native-next16\.4\.3\+native-x\n\S+ activator test\n$/);
  const verified = phases(world.record).at(-1);
  assert.equal(verified.checks.identity.method, "health");
  assert.deepEqual(verified.checks.identity.got, verified.checks.identity.expected);
  assert.equal(verified.checks.identity.got.buildId, "build-N");
  assert.deepEqual(verified.checks.dataProbes.map((probe) => probe.ok), [true]);
  const activation = JSON.parse(read(path.join(world.record, "activation.json")));
  assert.deepEqual(activation.identityMethods, { previous: "static-manifest", target: "health" });
  assert.deepEqual(activation.createdDirs, ["lib/new", "lib/system", "lib/new/deep"], "made shallowest first, removed deepest first");
  assert.deepEqual(activation.plan.map((row) => `${row.kind} ${row.path}`).sort(),
    ["add lib/new/deep/b.ts", "add lib/system/build-identity.ts", "replace app/page.tsx", "replace lib/a.ts"]);
  assert.match(calls(world), new RegExp(`systemctl --user stop ${NEXT_UNIT}\\n[\\s\\S]*systemctl --user start ${NEXT_UNIT}\\n`));
  assert.deepEqual(result.last, { phase: "verified", serving: { slot: "slot-b", buildId: "build-N" }, next: "16.4.3", record: fs.realpathSync(world.record) });
});

test("1b. the native forensic service and ComfyUI's scripts are never copied, even by a config that excludes nothing", async () => {
  const world = await makeWorld();
  const result = await execute(world, { exclude: [] });
  assert.equal(result.code, 0, explain(result));
  assert.equal(read(path.join(world.live, "forensics-server/server.py")), "native v1\n", "zb-forensics runs this file from the live tree");
  assert.equal(fs.existsSync(path.join(world.live, "forensics-server/new_module.py")), false);
  assert.equal(read(path.join(world.live, "ComfyUI/comfyui-server.sh")), "comfy service v1\n");
  const plan = JSON.parse(read(path.join(world.record, "activation.json"))).plan.map((row) => row.path);
  assert.deepEqual(plan.filter((rel) => rel.startsWith("forensics-server/") || rel.startsWith("ComfyUI/")), []);
});

test("2. a served identity that is not the installed build rolls back automatically and verifies: the tree, the previous slot and the pointers come back", async () => {
  const world = await makeWorld();
  const before = snapshot(world.live);
  const result = await execute(world, {}, { ZB_ACTIVATOR_FAULT: "build-id-mismatch" });
  assert.equal(result.code, 1, explain(result));
  assert.deepEqual(names(world.record), [...ACTIVATION_PHASES.slice(0, -1), "failed", "rolling-back", "rolled-back"]);
  const all = phases(world.record);
  assert.match(all.find((p) => p.phase === "failed").reason, /not the expected build/);
  const outcome = all.at(-1);
  assert.equal(outcome.verified, true, JSON.stringify(outcome));
  assert.equal(outcome.checks.serving.identity.method, "static-manifest", "the build from before reports no health block");
  assert.deepEqual(snapshot(world.live), before, "every file, directory and slot is back, byte for byte");
  assert.equal(fs.existsSync(path.join(world.record, "rollback/previous-slot-b")), false, "the previous slot-b build was returned");
  assert.equal(fs.existsSync(path.join(world.live, "lib/new")), false, "the directories the activation made are gone");
  assert.equal(result.last.verified, true);
});

test("3. a data probe that fails alone fails the activation, and never the rollback's verdict (the 2026-11-19 case)", async () => {
  const world = await makeWorld();
  const before = snapshot(world.live);
  fs.writeFileSync(path.join(world.state, "project-404"), "");
  const result = await execute(world);
  assert.equal(result.code, 1, explain(result));
  const all = phases(world.record);
  assert.match(all.find((p) => p.phase === "failed").reason, /projects\/p1/);
  assert.equal(all.at(-1).phase, "rolled-back");
  assert.equal(all.at(-1).verified, true, "the deleted project still 404s, and the rollback verifies anyway");
  assert.deepEqual(snapshot(world.live), before);
});

test("4. killed after the files are copied, resume rolls back, and ends exactly where a rollback of the same record ends", async () => {
  const worlds = [await makeWorld(), await makeWorld()];
  const before = worlds.map((world) => snapshot(world.live));
  for (const world of worlds) {
    const killed = await execute(world, {}, { ZB_ACTIVATOR_FAULT: "kill-after:files-copied" });
    assert.equal(killed.signal, "SIGKILL", explain(killed));
    assert.deepEqual(names(world.record), ["planned", "stopped", "files-copied"]);
    assert.equal(read(path.join(world.live, "lib/a.ts")), "export const a = 2;\n", "the crash left the new files in place");
  }
  const resumed = await resume(worlds[0].record);
  const rolled = await rollback(worlds[1].record);
  assert.equal(resumed.code, 0, explain(resumed));
  assert.equal(rolled.code, 0, explain(rolled));
  for (const [index, world] of worlds.entries()) {
    assert.deepEqual(snapshot(world.live), before[index]);
    assert.equal(read(path.join(world.live, ".next/slot-b/BUILD_ID")), "build-B0");
    assert.equal(phases(world.record).at(-1).verified, true);
  }
  assert.deepEqual(snapshot(worlds[0].live), snapshot(worlds[1].live), "resume and rollback leave the same tree");
  assert.deepEqual(names(worlds[0].record), names(worlds[1].record));
  assert.equal(phases(worlds[0].record).at(-2).trigger, "resume");
  assert.equal(phases(worlds[1].record).at(-2).trigger, "explicit");
  const again = await resume(worlds[0].record);
  assert.equal(again.code, 0);
  assert.equal(again.last.result, "nothing to resume", "a verified rollback needs nothing more");
});

test("4b. a phase line torn by a crash hides nothing a later resume writes: the rollback is recorded, and a second resume needs nothing", async () => {
  const world = await makeWorld();
  const before = snapshot(world.live);
  const killed = await execute(world, {}, { ZB_ACTIVATOR_FAULT: "kill-after:files-copied" });
  assert.equal(killed.signal, "SIGKILL", explain(killed));
  // Power lost (or the disk full) while the next line was being written: half a line, and no newline.
  fs.appendFileSync(path.join(world.record, "phases.jsonl"), '{"phase": "slot-moved", "at": "2026-11-23T00:0');
  const resumed = await resume(world.record);
  assert.equal(resumed.code, 0, explain(resumed));
  assert.deepEqual(snapshot(world.live), before);
  const status = await run(["status", "--record", world.record]);
  assert.deepEqual(JSON.parse(status.out).phases.map((p) => p.phase), ["planned", "stopped", "files-copied", "rolling-back", "rolled-back"]);
  const again = await resume(world.record);
  assert.equal(again.code, 0, explain(again));
  assert.equal(again.last.result, "nothing to resume", "the verified rollback is seen, so Next is not restarted again");
});

test("5. two rollbacks in a row of a verified activation leave the same tree, both verified", async () => {
  const world = await makeWorld();
  const before = snapshot(world.live);
  assert.equal((await execute(world)).code, 0);
  const first = await rollback(world.record);
  assert.equal(first.code, 0, explain(first));
  const once = snapshot(world.live);
  assert.deepEqual(once, before);
  const second = await rollback(world.record);
  assert.equal(second.code, 0, explain(second));
  assert.deepEqual(snapshot(world.live), once);
  const outcomes = phases(world.record).filter((p) => p.phase === "rolled-back");
  assert.deepEqual(outcomes.map((p) => p.verified), [true, true]);
  assert.equal(read(path.join(world.live, ".next/slot-b/server/page.js")), "the previous slot-b build\n");
  assert.equal(fs.existsSync(path.join(world.record, "rollback/previous-slot-b")), false);
});

test("6a. a rollback after the new build migrated the database refuses without the owner, shows what restoring would lose, and keep-database rolls the code back", async () => {
  const world = await makeWorld({ schemaChange: true, database: true });
  fs.writeFileSync(path.join(world.state, "migrate-on-start"), "");
  const result = await execute(world);
  assert.equal(result.code, 0, explain(result));
  assert.deepEqual(names(world.record), ["planned", "stopped", "db-snapshot", ...ACTIVATION_PHASES.slice(2)]);
  const meta = JSON.parse(read(path.join(world.record, "rollback/cockpit-db-snapshot.json")));
  assert.equal(meta.quickCheck, "ok");
  assert.equal(createHash("sha256").update(fs.readFileSync(path.join(world.record, "rollback", meta.file))).digest("hex"), meta.sha256);
  const db = new DatabaseSync(path.join(world.live, "data", "cockpit.db"));
  db.exec("INSERT INTO projects VALUES ('p3','three'),('p4','four'),('p5','five')");
  db.close();
  const callsBefore = calls(world).length;
  const refused = await rollback(world.record);
  assert.equal(refused.code, 3, explain(refused));
  assert.equal(names(world.record).at(-1), "rollback-refused");
  assert.doesNotMatch(calls(world).slice(callsBefore), / (stop|start) /, "a crossing seen before the stop refuses without stopping the unit");
  const report = JSON.parse(read(path.join(world.record, "rollback/owner-decision.json")));
  assert.deepEqual(report.schemaObjectsAdded, ["table new_thing"]);
  assert.deepEqual(report.rowsSinceSnapshot.map((row) => [row.table, row.gained]), [["new_thing", 1], ["projects", 3]]);
  assert.deepEqual(Object.keys(report.options), ["keep-database", "restore-snapshot"]);
  assert.equal(read(path.join(world.live, ".next/slot-b/BUILD_ID")), "build-N", "nothing was rolled back");
  const resumed = await resume(world.record);
  assert.equal(resumed.code, 3, "resume decides as rollback does");
  const kept = await rollback(world.record, "--owner-decision", "keep-database");
  assert.equal(kept.code, 0, explain(kept));
  assert.equal(phases(world.record).at(-1).verified, true);
  assert.equal(read(path.join(world.live, ".next/slot-b/BUILD_ID")), "build-B0");
  const after = new DatabaseSync(path.join(world.live, "data", "cockpit.db"));
  assert.equal(after.prepare("SELECT count(*) AS n FROM projects").get().n, 5, "every write is kept");
  assert.equal(after.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name = 'new_thing'").get().n, 1);
  after.close();
  assert.equal(recoverySnapshots(world.record).length, 1, "the owner's keep-database also takes a recovery snapshot first");
});

test("6b. restore-snapshot puts the snapshot back and keeps the current database beside it, never deleted", async () => {
  const world = await makeWorld({ schemaChange: true, database: true });
  fs.writeFileSync(path.join(world.state, "migrate-on-start"), "");
  assert.equal((await execute(world)).code, 0);
  const restored = await rollback(world.record, "--owner-decision", "restore-snapshot");
  assert.equal(restored.code, 0, explain(restored));
  const db = new DatabaseSync(path.join(world.live, "data", "cockpit.db"));
  assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name = 'new_thing'").get().n, 0);
  assert.equal(db.prepare("SELECT count(*) AS n FROM projects").get().n, 2);
  db.close();
  const aside = fs.readdirSync(path.join(world.record, "rollback")).find((name) => name.startsWith("db-before-restore-"));
  assert.ok(aside, "the database from before the restore is kept");
  const kept = new DatabaseSync(path.join(world.record, "rollback", aside, "cockpit.db"));
  assert.equal(kept.prepare("SELECT count(*) AS n FROM new_thing").get().n, 1);
  kept.close();
});

test("6c. a schema change the database never received rolls back with no decision", async () => {
  const world = await makeWorld({ schemaChange: true, database: true });
  assert.equal((await execute(world)).code, 0);
  const result = await rollback(world.record);
  assert.equal(result.code, 0, explain(result));
  assert.equal(phases(world.record).at(-1).checks.schemaGate.crossed, false);
});

test("6d. killed once the pointer names the new build, a Next that something else starts migrates the database, and resume waits for the owner", async () => {
  const world = await makeWorld({ schemaChange: true, database: true });
  fs.writeFileSync(path.join(world.state, "migrate-on-start"), "");
  const killed = await execute(world, {}, { ZB_ACTIVATOR_FAULT: "kill-after:pointer-written" });
  assert.equal(killed.signal, "SIGKILL", explain(killed));
  assert.equal(names(world.record).at(-1), "pointer-written", "killed before the started line");
  // A reboot or a hand starts the unit; start-next.sh reads the pointer, which names the new slot.
  execFileSync(world.config.service.systemctl, ["--user", "start", NEXT_UNIT]);
  const resumed = await resume(world.record);
  assert.equal(resumed.code, 3, explain(resumed));
  assert.equal(names(world.record).at(-1), "rollback-refused");
  assert.deepEqual(JSON.parse(read(path.join(world.record, "rollback/owner-decision.json"))).schemaObjectsAdded, ["table new_thing"]);
  assert.equal(read(path.join(world.live, ".next/slot-b/BUILD_ID")), "build-N", "nothing was rolled back");
  const kept = await resume(world.record, "--owner-decision", "keep-database");
  assert.equal(kept.code, 0, explain(kept));
  assert.equal(read(path.join(world.live, ".next/slot-b/BUILD_ID")), "build-B0");
});

test("6e. a snapshot that is gone or altered is never put in place of the live database", async () => {
  const live = (world) => {
    const db = new DatabaseSync(path.join(world.live, "data", "cockpit.db"));
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map((row) => row.name);
    db.close();
    return tables;
  };
  // Gone (pruned, or removed by hand): restore-snapshot is refused for the owner, and nothing is created in its place.
  const gone = await makeWorld({ schemaChange: true, database: true });
  fs.writeFileSync(path.join(gone.state, "migrate-on-start"), "");
  assert.equal((await execute(gone)).code, 0);
  const meta = JSON.parse(read(path.join(gone.record, "rollback/cockpit-db-snapshot.json")));
  fs.unlinkSync(path.join(gone.record, "rollback", meta.file));
  const refused = await rollback(gone.record, "--owner-decision", "restore-snapshot");
  assert.equal(refused.code, 3, explain(refused));
  const report = JSON.parse(read(path.join(gone.record, "rollback/owner-decision.json")));
  assert.match(report.refusedDecision, /no snapshot of this database to restore/);
  assert.equal(fs.existsSync(path.join(gone.record, "rollback", meta.file)), false, "no empty database was created at the snapshot's path");
  assert.deepEqual(live(gone), ["new_thing", "projects"], "the live database is untouched");
  assert.equal((await rollback(gone.record, "--owner-decision", "keep-database")).code, 0);
  // Altered: still a database, but not the bytes the record names. The live database is checked against it before it moves.
  const altered = await makeWorld({ schemaChange: true, database: true });
  fs.writeFileSync(path.join(altered.state, "migrate-on-start"), "");
  assert.equal((await execute(altered)).code, 0);
  const file = JSON.parse(read(path.join(altered.record, "rollback/cockpit-db-snapshot.json"))).file;
  const snap = new DatabaseSync(path.join(altered.record, "rollback", file));
  snap.exec("INSERT INTO projects VALUES ('x', 'not in the snapshot taken')");
  snap.close();
  const failed = await rollback(altered.record, "--owner-decision", "restore-snapshot");
  assert.equal(failed.code, 4, explain(failed));
  assert.match(phases(altered.record).at(-1).reason, /missing or differs from its record/);
  assert.deepEqual(live(altered), ["new_thing", "projects"], "the live database never left its place");
  assert.equal(fs.readdirSync(path.join(altered.record, "rollback")).some((name) => name.startsWith("db-before-restore-")), false);
});

/** The recovery snapshots a keep-database rollback took, each checked against its own record. */
function recoverySnapshots(record) {
  const dir = path.join(record, "rollback");
  return fs.readdirSync(dir).filter((name) => /^recovery-db-.*\.json$/.test(name)).map((name) => {
    const meta = JSON.parse(read(path.join(dir, name)));
    assert.equal(createHash("sha256").update(fs.readFileSync(path.join(dir, meta.file))).digest("hex"), meta.sha256);
    assert.equal(meta.quickCheck, "ok");
    return meta;
  });
}

/** A standing compatibility file (scripts/spark/rollback-compatibility.json's format) for a test world. */
function compatibilityFile(world, records) {
  const file = path.join(world.root, "rollback-compatibility.json");
  fs.writeFileSync(file, JSON.stringify({ schema: "zb-rollback-compatibility/v1", records }));
  return file;
}
const VERIFIED = (overrides = {}) => ({
  id: "test-pair", targetSchemaRevision: 2026112501, currentSchemaRevision: 2026120104, targetSources: ["srcA0000"],
  verdict: "compatible", basis: "additive-only", verifiedAt: "2026-12-01T00:00:00Z", verifiedBy: "test",
  evidence: ["the previous build served the migrated database"], ...overrides,
});
// srcA is the test world's previous source id (its .zb-deploy-revision); a record names it by a 7+ character prefix.
const ACTIVATE_WITH = async (world, records, { alter = false } = {}) => {
  fs.writeFileSync(path.join(world.state, alter ? "alter-on-start" : "migrate-on-start"), "");
  const result = await execute(world, { rollbackCompatibility: compatibilityFile(world, records) });
  assert.equal(result.code, 0, explain(result));
  const db = new DatabaseSync(path.join(world.live, "data", "cockpit.db"));
  db.exec("INSERT INTO projects (id, name) VALUES ('p3','written after the switch')");
  db.close();
};
const liveRows = (world) => {
  const db = new DatabaseSync(path.join(world.live, "data", "cockpit.db"));
  const out = { projects: db.prepare("SELECT count(*) AS n FROM projects").get().n,
    tables: db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map((r) => r.name) };
  db.close();
  return out;
};

test("6f. owner policy 2026-12-01: a recorded verification for this revision pair keeps the current database after a verified recovery snapshot, with no decision given and never a restore", async () => {
  const world = await makeWorld({ schemaChange: true, database: true, revisions: [2026112501, 2026120104] });
  fs.writeFileSync(path.join(world.live, ".zb-deploy-revision"), "srcA0000+native-next16.4.3+native-x\n2026-11-23T00:00:00+00:00 before\n");
  await ACTIVATE_WITH(world, [VERIFIED()]);
  const activation = JSON.parse(read(path.join(world.record, "activation.json")));
  assert.equal(activation.schemaChange.servingRevision, 2026112501);
  assert.equal(activation.schemaChange.candidateRevision, 2026120104);
  const result = await rollback(world.record);
  assert.equal(result.code, 0, explain(result));
  const last = phases(world.record).at(-1);
  assert.equal(last.verified, true);
  assert.equal(last.checks.schemaGate.decision, "keep-database");
  assert.equal(last.checks.schemaGate.byPolicy.record, "test-pair");
  assert.equal(read(path.join(world.live, ".next/slot-b/BUILD_ID")), "build-B0", "the code rolled back");
  assert.deepEqual(liveRows(world), { projects: 3, tables: ["new_thing", "projects"] }, "every write after the switch is kept");
  const [meta] = recoverySnapshots(world.record);
  assert.ok(meta, "a recovery snapshot was taken");
  const copy = new DatabaseSync(path.join(world.record, "rollback", meta.file));
  assert.equal(copy.prepare("SELECT count(*) AS n FROM projects").get().n, 3, "the recovery snapshot holds the CURRENT database");
  copy.close();
  assert.equal(last.checks.recoverySnapshot.file, meta.file);
  assert.equal(fs.readdirSync(path.join(world.record, "rollback")).some((n) => n.startsWith("db-before-restore-")), false, "never restore-snapshot by policy");
});

test("6g. without a verified record for exactly this pair (another revision, another source, no evidence) the rollback still refuses for the owner", async () => {
  for (const [label, record] of [
    ["another current revision", VERIFIED({ currentSchemaRevision: 2026120103 })],
    ["another target source", VERIFIED({ targetSources: ["ccc957cf"] })],
    ["no evidence", VERIFIED({ evidence: [] })],
    ["not additive-only", VERIFIED({ basis: "reviewed" })],
  ]) {
    const world = await makeWorld({ schemaChange: true, database: true, revisions: [2026112501, 2026120104] });
    fs.writeFileSync(path.join(world.live, ".zb-deploy-revision"), "srcA0000+native-next16.4.3+native-x\n2026-11-23T00:00:00+00:00 before\n");
    await ACTIVATE_WITH(world, [record]);
    const refused = await rollback(world.record);
    assert.equal(refused.code, 3, `${label}: ${explain(refused)}`);
    const report = JSON.parse(read(path.join(world.record, "rollback/owner-decision.json")));
    assert.equal(report.compatibility.applies, false, label);
    assert.equal(report.compatibility.targetSchemaRevision, 2026112501, label);
    assert.equal(read(path.join(world.live, ".next/slot-b/BUILD_ID")), "build-N", `${label}: nothing was rolled back`);
    assert.equal(recoverySnapshots(world.record).length, 0, label);
  }
});

test("6h. a matching record does not cover a database whose existing objects changed: the rollback refuses for the owner", async () => {
  const world = await makeWorld({ schemaChange: true, database: true, revisions: [2026112501, 2026120104] });
  fs.writeFileSync(path.join(world.live, ".zb-deploy-revision"), "srcA0000+native-next16.4.3+native-x\n2026-11-23T00:00:00+00:00 before\n");
  await ACTIVATE_WITH(world, [VERIFIED()], { alter: true });
  const refused = await rollback(world.record);
  assert.equal(refused.code, 3, explain(refused));
  const report = JSON.parse(read(path.join(world.record, "rollback/owner-decision.json")));
  assert.deepEqual(report.schemaObjectsChanged, ["table projects"]);
  assert.equal(report.compatibility.record, "test-pair");
  assert.equal(report.compatibility.applies, false);
  assert.equal(read(path.join(world.live, ".next/slot-b/BUILD_ID")), "build-N");
});

test("6i. a recovery snapshot that does not verify refuses the rollback and leaves the new build serving", async () => {
  const world = await makeWorld({ schemaChange: true, database: true, revisions: [2026112501, 2026120104] });
  fs.writeFileSync(path.join(world.live, ".zb-deploy-revision"), "srcA0000+native-next16.4.3+native-x\n2026-11-23T00:00:00+00:00 before\n");
  await ACTIVATE_WITH(world, [VERIFIED()]);
  const refused = await run(["rollback", "--record", world.record], { ZB_ACTIVATOR_FAULT: "recovery-snapshot-differs" });
  assert.equal(refused.code, 3, explain(refused));
  assert.equal(names(world.record).at(-1), "rollback-refused");
  const report = JSON.parse(read(path.join(world.record, "rollback/owner-decision.json")));
  assert.match(report.refusedDecision, /recovery snapshot failed/);
  assert.equal(read(path.join(world.live, ".next/slot-b/BUILD_ID")), "build-N", "nothing was rolled back");
  assert.equal(JSON.parse(read(path.join(world.state, "served.json"))).buildId, "build-N", "the new build serves again");
  assert.deepEqual(liveRows(world), { projects: 3, tables: ["new_thing", "projects"] });
  // The same rollback without the fault keeps the database by policy.
  const kept = await rollback(world.record);
  assert.equal(kept.code, 0, explain(kept));
});

test("6k. the way back to an older build is an activation: an older schema revision needs a recorded verification or the owner's keep-database, snapshots first and never restores", async () => {
  const older = { targetSchemaRevision: 2026112501, currentSchemaRevision: 2026120104, targetSources: ["srcN0000"] };
  const world = async () => {
    const w = await makeWorld({ schemaChange: true, database: true, revisions: [2026120104, 2026112501] });
    return w;
  };
  // No record: refused before anything changes, and no record directory is left.
  const bare = await world();
  const before = snapshot(bare.live);
  const refused = await execute(bare, { source: "srcN0000", rollbackCompatibility: compatibilityFile(bare, []) });
  assert.equal(refused.code, 2, explain(refused));
  assert.match(refused.last.refused, /older than the serving 2026120104/);
  assert.deepEqual(snapshot(bare.live), before, "nothing changed");
  assert.equal(fs.existsSync(path.join(bare.record, "activation.json")), false);
  // restore-snapshot is never an activation's decision.
  const restore = await run(["execute", "--config", configFile(bare, { source: "srcN0000", rollbackCompatibility: compatibilityFile(bare, []) }), "--owner-decision", "restore-snapshot"]);
  assert.equal(restore.code, 2, explain(restore));
  // A recorded verification for exactly this pair and source: activated on the kept database, snapshot taken first.
  const policy = await world();
  const ok = await execute(policy, { source: "srcN0000", rollbackCompatibility: compatibilityFile(policy, [VERIFIED(older)]) });
  assert.equal(ok.code, 0, explain(ok));
  assert.ok(names(policy.record).includes("db-snapshot"), "the database is snapshotted before the files change");
  const activation = JSON.parse(read(path.join(policy.record, "activation.json")));
  assert.equal(activation.schemaChange.downgrade.by, "policy");
  assert.equal(activation.schemaChange.downgrade.record, "test-pair");
  assert.equal(liveRows(policy).projects, 2, "the newer database stays in place");
  // The owner's word instead of a record.
  const owner = await world();
  const said = await run(["execute", "--config", configFile(owner, { source: "srcN0000", rollbackCompatibility: compatibilityFile(owner, []) }), "--owner-decision", "keep-database"]);
  assert.equal(said.code, 0, explain(said));
  assert.equal(JSON.parse(read(path.join(owner.record, "activation.json"))).schemaChange.downgrade.by, "owner decision keep-database");
});

test("6j. the repository's standing record for deploy 243 is valid and names exactly the 243 / 2026120104 pair", () => {
  const data = JSON.parse(read(path.join(process.cwd(), "scripts", "spark", "rollback-compatibility.json")));
  assert.equal(data.schema, "zb-rollback-compatibility/v1");
  const record = data.records.find((r) => r.id === "deploy-243-under-2026120104");
  assert.ok(record);
  assert.equal(record.targetSchemaRevision, 2026112501);
  assert.equal(record.currentSchemaRevision, 2026120104);
  assert.deepEqual(record.targetSources, ["ccc957cf"]);
  assert.equal(record.verdict, "compatible");
  assert.equal(record.basis, "additive-only");
  assert.ok(record.evidence.length >= 2);
  // The activator reads the revision from this declaration; if its spelling changed, no record could ever match.
  assert.match(read(path.join(process.cwd(), "lib", "server", "sqlite.ts")), /const SQLITE_RUNTIME_SCHEMA_REVISION = \d+;/);
});

test("7. preflight refuses, before anything changes and leaving no record, a busy queue, an inactive protected unit, a serving slot rebuilt on disk and a candidate built for the other slot", async () => {
  const cases = [
    ["a busy queue", (world) => fs.writeFileSync(path.join(world.state, "queue-busy"), ""), {}, /queue is not idle/],
    // Idle at preflight, busy at the last look before the stop: the record it began is taken back, so the same
    // config runs again once the queue is idle.
    ["a queue that turns busy just before the stop", (world) => fs.writeFileSync(path.join(world.state, "queue-busy-from"), "2"), {}, /queue is not idle/],
    ["an inactive protected unit", (world) => fs.writeFileSync(path.join(world.state, `inactive-${PROTECTED[1]}`), ""), {}, /protected units not active: zb-test-comfy/],
    // The server still answers as build-A1 (it reports its health identity), but slot-a on disk now holds another
    // build: the rollback would restart into a build nobody recorded.
    ["a serving slot rebuilt on disk", (world) => write(world.live, ".next/slot-a/BUILD_ID", "build-A2"), {}, /serving build differs/, { previousReportsHealth: true }],
    ["a candidate for the other slot", (world) => write(world.candidate, ".next/slot-b/required-server-files.json", '{"config":{"distDir":".next/slot-a"}}'), {}, /built for \.next\/slot-a/],
  ];
  for (const [label, arrange, overrides, message, options] of cases) {
    const world = await makeWorld(options);
    arrange(world);
    const before = snapshot(world.live);
    const result = await execute(world, overrides);
    assert.equal(result.code, 2, `${label}: ${explain(result)}`);
    assert.match(result.last.refused, message, label);
    assert.equal(fs.existsSync(world.record), false, `${label}: no record`);
    assert.deepEqual(snapshot(world.live), before, `${label}: the live tree is untouched`);
    assert.doesNotMatch(calls(world), /stop|start/, `${label}: the unit was never stopped`);
  }
  const world = await makeWorld();
  fs.mkdirSync(world.record, { recursive: true });
  const before = snapshot(world.live);
  const again = await execute(world);
  assert.equal(again.code, 2, explain(again));
  assert.match(again.last.refused, /record directory already exists/);
  assert.deepEqual(snapshot(world.live), before);
});

test("8. a record a later deploy has moved past is never rolled back", async () => {
  const world = await makeWorld();
  const first = path.join(world.deploy, "attempt-1"), second = path.join(world.deploy, "attempt-2");
  assert.equal((await execute(world, { recordDir: first })).code, 0);
  assert.equal((await rollback(first)).code, 0);
  assert.equal((await execute(world, { recordDir: second })).code, 0);
  const deployed = snapshot(world.live);
  const stale = await rollback(first);
  assert.equal(stale.code, 2, explain(stale));
  assert.match(stale.last.refused, /a later deploy owns the tree/);
  assert.deepEqual(snapshot(world.live), deployed, "the later deploy is untouched");
  assert.equal((await rollback(second)).code, 0, "its own record still rolls back");
});

test("9. the transient adapter runs only a fenced drill, and in one starts a collected systemd-run unit", async () => {
  const drill = await makeWorld({ drill: true });
  const plain = await makeWorld();
  for (const [world, overrides, message] of [
    [drill, { service: { ...drill.config.service, unit: "zb-studio-next.service" }, faultInjection: false }, /units must be named zb-drill-\*/],
    [drill, { protectedUnits: ["zb-comfy.service"], faultInjection: false }, /units must be named zb-drill-\*/],
    [drill, { drill: false }, /transient adapter runs only a drill/],
    [drill, { port: 3000 }, /never uses a live service port/],
    [plain, { service: { ...drill.config.service, systemctl: plain.config.service.systemctl }, drill: true, protectedUnits: [] }, /marked disposable/],
  ]) {
    const result = await execute(world, overrides);
    assert.equal(result.code, 2, explain(result));
    assert.match(result.last.refused, message);
  }
  assert.equal(calls(drill) + calls(plain), "", "nothing was run");
  const result = await execute(drill);
  assert.equal(result.code, 0, explain(result));
  assert.match(calls(drill), /systemd-run --user --unit=zb-drill-next-test\.service --collect --quiet --property=MemoryMax=1G -- \/bin\/true\n/);
});

test("10. fault injection needs the config's consent and is refused for the production unit", async () => {
  const world = await makeWorld();
  const ignored = await execute(world, { faultInjection: false }, { ZB_ACTIVATOR_FAULT: "build-id-mismatch" });
  assert.equal(ignored.code, 0, explain(ignored));
  assert.equal(read(path.join(world.live, ".next/slot-b/BUILD_ID")), "build-N");
  assert.equal(JSON.parse(read(path.join(world.record, "activation.json"))).faultInjection, null);
  const production = await makeWorld();
  const refused = await execute(production, { service: { ...production.config.service, unit: "zb-studio-next.service" } }, { ZB_ACTIVATOR_FAULT: "build-id-mismatch" });
  assert.equal(refused.code, 2, explain(refused));
  assert.match(refused.last.refused, /fault injection is refused for the production unit/);
});

test("11. status reads the record and the served build; nothing to undo before planned", async () => {
  const world = await makeWorld();
  assert.equal((await execute(world)).code, 0);
  const status = await run(["status", "--record", world.record]);
  assert.equal(status.code, 0, explain(status));
  const report = JSON.parse(status.out);
  assert.equal(report.recordIsCurrent, true);
  assert.equal(report.servedBuild.buildId, "build-N");
  assert.deepEqual(report.phases.map((p) => p.phase), ACTIVATION_PHASES);
  const empty = path.join(world.deploy, "never-began");
  fs.mkdirSync(empty);
  fs.copyFileSync(path.join(world.record, "activation.json"), path.join(empty, "activation.json"));
  const nothing = await rollback(empty);
  assert.equal(nothing.code, 0);
  assert.equal(nothing.last.result, "nothing to undo");
});

test("12. the record lies inside the deploy root, and the deploy root is not the live tree", async () => {
  const world = await makeWorld();
  for (const [overrides, message, record] of [
    [{ recordDir: path.join(world.root, "outside-record") }, /recordDir must lie inside deployRoot/, path.join(world.root, "outside-record")],
    [{ deployRoot: world.live, recordDir: path.join(world.live, "controlled-deployment") }, /separate trees/, path.join(world.live, "controlled-deployment")],
  ]) {
    const result = await execute(world, overrides);
    assert.equal(result.code, 2, explain(result));
    assert.match(result.last.refused, message);
    assert.equal(fs.existsSync(record), false);
  }
  assert.equal(calls(world), "");
});

test("13. a drill killed after its files are copied resumes, though the user manager has already collected its stopped transient unit", async () => {
  const world = await makeWorld({ drill: true });
  const before = snapshot(world.live);
  const killed = await execute(world, {}, { ZB_ACTIVATOR_FAULT: "kill-after:files-copied" });
  assert.equal(killed.signal, "SIGKILL", explain(killed));
  const resumed = await resume(world.record);
  assert.equal(resumed.code, 0, explain(resumed));
  assert.equal(phases(world.record).at(-1).verified, true);
  assert.deepEqual(snapshot(world.live), before);
  assert.match(calls(world), /systemctl --user stop zb-drill-next-test\.service\n[\s\S]*systemctl --user stop zb-drill-next-test\.service\n/,
    "the resume asked to stop the unit the killed activation had already stopped");
  assert.equal(calls(world).match(/^systemd-run --user --unit=zb-drill-next-test\.service /gm)?.length, 1, "and the resume started it again");
});

test("14. prune-snapshots keeps the newest three and any whose record is unfinished or awaits the owner, and deletes only with --execute", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "zb-activator-prune-"));
  roots.push(root);
  const snapshots = [["t1", "verified"], ["t2", "rollback-refused"], ["t3", "verified"], ["t4", "rolled-back"], ["t5", "verified"], ["t6", "files-copied"]];
  const files = {};
  for (const [index, [name, last]] of snapshots.entries()) {
    const record = path.join(root, `dev-deploy-${name}-main-20261123`, "controlled-deployment");
    const file = `cockpit-db-2026112${index}T000000Z.sqlite`;
    write(record, `rollback/${file}`, `snapshot ${name}`);
    write(record, "rollback/cockpit-db-snapshot.json", JSON.stringify({ schema: "zb-next-activation-db-snapshot/v1", existed: true, file, takenAt: `2026-11-2${index}T00:00:00+00:00`, bytes: 10 }));
    write(record, "phases.jsonl", `${JSON.stringify({ phase: last, at: "x", ...(last === "rolled-back" ? { verified: true } : {}) })}\n`);
    files[name] = path.join(record, "rollback", file);
  }
  const owner = (row) => path.basename(path.dirname(path.dirname(path.dirname(row.snapshot)))).split("-")[2];
  const dry = await run(["prune-snapshots", "--root", root]);
  assert.equal(dry.code, 0, explain(dry));
  assert.deepEqual(Object.fromEntries(JSON.parse(dry.out).snapshots.map((row) => [owner(row), row.action])),
    { t6: "keep", t5: "keep", t4: "keep", t3: "delete", t2: "keep: its record is unfinished or awaits the owner", t1: "delete" });
  assert.ok(Object.values(files).every((file) => fs.existsSync(file)), "a dry run deletes nothing");
  const executed = await run(["prune-snapshots", "--root", root, "--execute"]);
  assert.equal(executed.code, 0, explain(executed));
  assert.deepEqual(Object.fromEntries(Object.entries(files).map(([name, file]) => [name, fs.existsSync(file)])),
    { t1: false, t2: true, t3: false, t4: true, t5: true, t6: true });
  assert.ok(fs.existsSync(path.join(path.dirname(files.t1), "cockpit-db-snapshot.pruned.json")), "a pruned snapshot leaves a note");
  const zero = await run(["prune-snapshots", "--root", root, "--keep", "0"]);
  assert.equal(zero.code, 2, "keeping none is refused");
});
