import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { cockpitDb } from "@/lib/server/sqlite";
import { emitTrace } from "@/lib/trace/runtime";
import { buildTraceSnapshot } from "@/lib/trace/snapshot";
import {
  TRACE_BASE_HEIGHT,
  TRACE_EDGES,
  TRACE_NODES,
  TRACE_NODE_ALIASES,
  TRACE_NODE_IDS,
  canonicalTracePath,
  traceGpuNode,
} from "@/lib/trace/topology";

/**
 * THE GLASS BOX DRAWS EVERY PART A SIGNAL IS RECORDED THROUGH (2026-11-16).
 *
 * Measured before this file: emitters wrote paths through "trainer", "planner",
 * "planning-runner", "writers-room", "comfy-memory-policy", "host", "vlm",
 * "external-trainer" and seven more ids the map never drew, and the page drops
 * a hop it cannot place, so a training run, a planning pass, a memory-mode
 * switch and every guardian host-RAM wait moved nothing on the Logs page. The
 * first test reads the emitters themselves, so a new emitter naming a new part
 * fails here until the map draws it; the rest feed the snapshot one record of
 * each kind and read the node, the lit line and the moving signal it makes.
 */

const ROOT = process.cwd();
const ON = { chatBrainOnline: async () => true, plannerOnline: async () => true, criticOnline: async () => false, forensicsOnline: async () => true, hostLabel: () => "DGX Spark", hostMemory: () => ({ availableGb: 41.2, swapUsedGb: 0 }) };
const NO_GPU = { readGpu: async () => ({ available: false }) };

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : /\.tsx?$/.test(name) ? [full] : [];
  });
}

/** Every string a trace emitter writes into a `path`, from the source's syntax, not its text. */
function emittedPathIds() {
  const found = new Map();
  for (const file of [...walk(path.join(ROOT, "lib")), ...walk(path.join(ROOT, "app"))]) {
    const source = readFileSync(file, "utf8");
    const emitter = file.endsWith(path.join("lib", "trace", "runtime.ts")) || /from "@\/lib\/trace\/runtime"/.test(source);
    if (!emitter) continue;
    const syntax = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const collect = (node, afterRoom) => {
      if (ts.isArrayLiteralExpression(node)) {
        let room = false;
        for (const element of node.elements) {
          if (ts.isStringLiteral(element)) {
            if (!room) found.set(element.text, `${path.relative(ROOT, file)}:${syntax.getLineAndCharacterOfPosition(element.getStart()).line + 1}`);
            room = element.text === "writers-room";
          } else {
            room = room || afterRoom; // a dynamic stage after a room is the planner brain
          }
        }
        return;
      }
      ts.forEachChild(node, (child) => collect(child, afterRoom));
    };
    const visit = (node) => {
      if (ts.isPropertyAssignment(node) && node.name.getText(syntax) === "path") collect(node.initializer, false);
      if (ts.isFunctionDeclaration(node) && node.name?.text === "defaultPath") collect(node, false);
      ts.forEachChild(node, visit);
    };
    visit(syntax);
  }
  return found;
}

test("every part a trace emitter names is drawn on the Glass Box map, or read onto one that is", () => {
  const ids = emittedPathIds();
  assert.ok(ids.has("trainer") && ids.has("comfy-queue") && ids.has("writers-room"), "the walk is real: it reaches the training, render and planning emitters");
  const missing = [...ids].filter(([id]) => !TRACE_NODE_IDS.has(id) && !(id in TRACE_NODE_ALIASES)).map(([id, at]) => `${id} (${at})`);
  assert.deepEqual(missing, [], "a part a signal travels through must be drawn, or aliased in lib/trace/topology.ts");
  for (const [alias, target] of Object.entries(TRACE_NODE_ALIASES)) assert.ok(TRACE_NODE_IDS.has(target), `${alias} reads onto ${target}, which is drawn`);
});

test("a recorded path is read onto the drawn parts: aliases resolve, a planning stage is the planner, unknowns are skipped", () => {
  assert.deepEqual(canonicalTracePath(["writers-room", "song-notes"]), ["planning-runner", "planner"]);
  assert.deepEqual(canonicalTracePath(["model-residency", "comfy-memory-policy", "restart-in-place"]), ["model-residency", "comfy-memory-policy"]);
  assert.deepEqual(canonicalTracePath(["model-residency", "external-trainer"]), ["model-residency", "trainer"]);
  assert.deepEqual(canonicalTracePath(["browser", "next-api", "ledger", "vlm", "character-store"]), ["browser", "next-api", "ledger", "vlm", "store"]);
  assert.deepEqual(canonicalTracePath(["somewhere-new", "gpu"]), ["gpu"], "an undrawn hop is skipped, never guessed");
});

test("no two parts' captions overlap and no line passes through a third part, at the narrowest and the default width", () => {
  for (const width of [1100, 1800]) {
    const at = (node) => [node.x * width, node.y * TRACE_BASE_HEIGHT];
    const box = (node) => { const [x, y] = at(node); const half = Math.max(node.label.length * 3.6, 40); return [x - half, y - 9, x + half, y + 40]; };
    for (let i = 0; i < TRACE_NODES.length; i += 1) {
      for (let j = i + 1; j < TRACE_NODES.length; j += 1) {
        const [a, b] = [box(TRACE_NODES[i]), box(TRACE_NODES[j])];
        assert.ok(!(a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]), `${TRACE_NODES[i].id} and ${TRACE_NODES[j].id} overlap at ${width}px`);
      }
    }
    const byId = new Map(TRACE_NODES.map((node) => [node.id, node]));
    for (const edge of TRACE_EDGES) {
      const [ax, ay] = at(byId.get(edge.from));
      const [bx, by] = at(byId.get(edge.to));
      for (const node of TRACE_NODES) {
        if (node.id === edge.from || node.id === edge.to) continue;
        const [px, py] = at(node);
        const len = (bx - ax) ** 2 + (by - ay) ** 2;
        const t = Math.max(0, Math.min(1, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / len));
        const d = Math.hypot(px - (ax + t * (bx - ax)), py - (ay + t * (by - ay)));
        assert.ok(d >= 16, `${edge.from} to ${edge.to} passes ${node.id} at ${d.toFixed(0)}px (${width}px wide)`);
      }
    }
  }
});

test("the GPU node is named from the GPU's own report, else from the machine's hardware profile", async () => {
  const reported = await buildTraceSnapshot({}, { ...ON, readGpu: async () => ({ available: true, name: "NVIDIA GB10", utilGpu: 37, memUsedMB: 61 * 1024, memTotalMB: 119 * 1024, memoryKind: "unified", tempC: 52 }) });
  const gpu = reported.nodes.find((node) => node.id === "gpu");
  assert.equal(gpu.label, "GB10", "the card's own name, not a hard-coded RTX");
  assert.equal(gpu.status, "online");
  assert.match(gpu.sub, /37% busy/);
  assert.match(gpu.sub, /61\/119 GB/);
  assert.match(gpu.about, /unified/, "unified memory is said to be one shared pool");
  assert.match(gpu.title, /NVIDIA GB10 · DGX Spark/);

  const silent = (await buildTraceSnapshot({}, { ...ON, ...NO_GPU })).nodes.find((node) => node.id === "gpu");
  assert.equal(silent.label, "DGX Spark", "a GPU that does not answer is named by the profile, not invented");
  assert.equal(silent.status, "unavailable");
  assert.equal(traceGpuNode({ available: true, name: "NVIDIA GeForce RTX 5090", memoryKind: "discrete", memUsedMB: 2048, memTotalMB: 32768 }, "RTX 5090").label, "RTX 5090");
});

const now = () => new Date().toISOString();
function job(fields) {
  const stamp = now();
  const row = { id: randomUUID(), job_class: "gpu", project_id: "__library__", shot_id: null, stage: null, resource_type: null, resource_id: null, payload_json: "{}", result_json: "{}", ...fields };
  cockpitDb().prepare(`INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, shot_id, stage, resource_type, resource_id, payload_json, result_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(row.id, row.kind, row.job_class, row.status, row.project_id, row.shot_id, row.stage, row.resource_type, row.resource_id, row.payload_json, row.result_json, stamp, stamp);
  return row.id;
}
const signalThrough = (snapshot, ...ids) => snapshot.signals.find((signal) => ids.every((id, i) => signal.path[i] === id));
const edge = (snapshot, from, to) => snapshot.edges.find((entry) => entry.from === from && entry.to === to);
const node = (snapshot, id) => snapshot.nodes.find((entry) => entry.id === id);

test("training, planning, memory-mode, guardian, vision, heavy-lock and Lab records each light their part of the map", async () => {
  const db = cockpitDb();
  const training = job({ kind: "training", status: "running", payload_json: JSON.stringify({ subjectName: "Bandwidth" }), result_json: JSON.stringify({ progress: { phase: "training", step: 1200, maxSteps: 2000 } }) });
  emitTrace({ source: "ledger", kind: "training.launched", message: "Training Bandwidth: launched", jobId: training, path: ["gpu-worker", "trainer"] });

  const passId = randomUUID();
  db.prepare("INSERT INTO planning_jobs (id, project_id, stage, key, inputs_sha, pass_version, status, created_at, updated_at) VALUES (?, 'graph-project', 'song-notes', '', 'sha', 'v1', 'queued', ?, ?)").run(passId, now(), now());
  db.prepare("UPDATE planning_jobs SET status = 'running', updated_at = ? WHERE id = ?").run(now(), passId);
  emitTrace({ source: "planning", kind: "planning.execution", projectId: "graph-project", jobId: passId, message: "song-notes: writing", path: ["writers-room", "song-notes"] });

  emitTrace({ source: "model", kind: "comfy.policy.switch", level: "warn", message: "ComfyUI restarted in place", path: ["model-residency", "comfy-memory-policy", "restart-in-place"] });
  emitTrace({ source: "model", kind: "model.free", level: "warn", message: "Waiting for host RAM before ltx", path: ["model-residency", "host"] });
  emitTrace({ source: "ledger", kind: "job.created", message: "Created character-description", path: ["browser", "next-api", "ledger", "vlm", "character-store"] });

  db.prepare("INSERT INTO cockpit_kv (key, value, updated_at) VALUES ('ltx-slot', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify({ promptId: "graph-heavy-prompt", label: "clip · graph", startedAt: Date.now(), heartbeatAt: Date.now() }), now());

  const ladderId = randomUUID();
  db.prepare("INSERT INTO lab_ladders (ladder_id, name, spec_json, spec_sha256, cell_count, state, created_at, updated_at) VALUES (?, 'Turn test', '{}', ?, 3, 'running', ?, ?)").run(ladderId, "a".repeat(64), now(), now());
  const labRun = job({ kind: "workflow-package", status: "admitting", resource_type: "lab-run", resource_id: randomUUID() });
  emitTrace({ source: "ledger", kind: "job.created", message: "Created workflow-package", jobId: labRun, path: ["next-api", "ledger", "worker-lease"] });
  db.prepare(`INSERT INTO lab_text_runs (text_run_id, task, preset_id, preset_version, instruction, instruction_sha256, engine_role, endpoint, params_json, input_json, status, duration_ms, created_at)
    VALUES (?, 'rewrite', 'surprise', 1, 'x', ?, 'planner', 'http://planner.invalid', '{}', '{}', 'succeeded', 4200, ?)`).run(randomUUID(), "b".repeat(64), now());
  job({ kind: "forensic-analysis", job_class: "cpu", status: "running" });

  const snapshot = await buildTraceSnapshot({}, { ...ON, ...NO_GPU });

  assert.equal(node(snapshot, "trainer").sub, "Bandwidth · step 1,200/2,000");
  assert.equal(node(snapshot, "trainer").status, "busy");
  assert.ok(edge(snapshot, "gpu-worker", "trainer")?.active, "a running training lights worker → trainer");
  assert.ok(signalThrough(snapshot, "gpu-worker", "trainer"), "a training receipt moves a dot to the trainer");
  assert.ok(snapshot.now.some((line) => line.text === "Training Bandwidth · step 1,200 of 2,000"), "the header can say what is training and how far");

  assert.ok(signalThrough(snapshot, "planning-runner", "planner"), "a planning pass moves from the runner to the planner brain");
  assert.match(node(snapshot, "planning-runner").sub, /1 pass running/);
  assert.ok(edge(snapshot, "planning-runner", "planner")?.active);
  assert.equal(node(snapshot, "planner").status, "online");
  assert.equal(node(snapshot, "vlm").status, "offline", "each brain from its own health check");

  assert.ok(signalThrough(snapshot, "model-residency", "comfy-memory-policy"), "a memory-mode switch reaches its part");
  assert.equal(node(snapshot, "comfy-memory-policy").last?.kind, "model.comfy.policy.switch");
  assert.ok(signalThrough(snapshot, "model-residency", "host"), "a guardian host-RAM wait reaches host memory");
  assert.match(node(snapshot, "host").sub, /41 GB free/);
  assert.ok(signalThrough(snapshot, "browser", "next-api", "ledger", "vlm", "store"), "a character description travels through the vision critic to the store");

  assert.equal(node(snapshot, "gpu-lock").status, "held");
  assert.match(node(snapshot, "gpu-lock").sub, /clip · graph/);
  assert.ok(edge(snapshot, "gpu-worker", "gpu-lock")?.active);

  assert.match(node(snapshot, "lab").sub, /1 ladder/);
  assert.ok(edge(snapshot, "lab", "ledger")?.active, "a running ladder lights the Lab's line to the ledger");
  assert.ok(snapshot.now.some((line) => line.text === "Lab ladder “Turn test” · cell 1 of 3"));
  assert.ok(signalThrough(snapshot, "lab", "next-api", "ledger", "worker-lease"), "a Lab Run's ledger receipt starts at the Lab");
  assert.ok(signalThrough(snapshot, "lab", "next-api", "planner"), "a Lab text run on the planner lights Lab → server → planner");

  assert.equal(node(snapshot, "forensics").status, "busy");
  assert.ok(edge(snapshot, "gpu-worker", "forensics")?.active);
  const lane = node(snapshot, `job:${training}`);
  assert.equal(lane.lane, "job");
  assert.match(lane.sub, /on Trainer/, "a job lane names the part that runs it");
});

test("a stopped planner brain is its resting state, not a failure; a stopped chat brain or critic still reads offline", async () => {
  /* The planner is released outside planning by design (planner-residency.ts, D6). The map drew it red, the Failed
     colour, beside a Director Brain that called the same state "installed, not running" (UI review, 2026-12-12).
     Break-test: draw the planner through the same offline rule as the other services; its status goes "offline". */
  const snapshot = await buildTraceSnapshot({}, { ...ON, ...NO_GPU, plannerOnline: async () => false, chatBrainOnline: async () => false });
  const planner = snapshot.nodes.find((node) => node.id === "planner");
  assert.deepEqual([planner.status, planner.sub], ["idle", "35B · not running"]);
  assert.equal(snapshot.nodes.find((node) => node.id === "brain").status, "offline", "the chat brain is always meant to be up");
  assert.equal(snapshot.nodes.find((node) => node.id === "vlm").status, "offline");
  const up = (await buildTraceSnapshot({}, { ...ON, ...NO_GPU })).nodes.find((node) => node.id === "planner");
  assert.deepEqual([up.status, up.sub], ["online", "35B · online"]);
});
