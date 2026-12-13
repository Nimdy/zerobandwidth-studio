/**
 * DELETE PERMANENTLY TAKES EVERYTHING THAT GOES WITH A TAKE, AND ONLY THAT
 * (owner, 2026-09-28: "it needs water fall to delete the telemetry and other
 * data that goes with it").
 *
 * One take is given every kind of record and file a take can carry, through
 * the real writers where there are any: a real admission (receipt, staged
 * input, curation row), the real worker (ledger, output), the render
 * telemetry writer, a flight record with its seal and torch series, trace
 * events and prompt nodes, a cockpit-taps session folder, poster sprites from
 * the real poster route, a frame saved from it, a Compare verdict, a chain
 * made from it with a window Run, a "Send to shot" and a "Use as input"
 * through the real routes, a finished ladder whose base and cell it is, and
 * (subject training, #181) a Training Set item binding a second saved frame
 * and a finished Training Run that trained on it. A second take shares its
 * start picture. The take is trashed and deleted permanently through the real
 * routes (the purge inside the real maintenance fence, its ComfyUI queue
 * probe supplied).
 *
 * EVERY TABLE IS DECIDED (review of 2026-09-28): `TABLES` classifies each
 * table the schema source declares, and each this database holds, as removed
 * by a purge, kept (with the manifest line that says so) or unrelated (with
 * what it holds). A table with no line fails, whether or not a writer this
 * fixture calls fills it, until someone decides how it relates to a take; an
 * "unrelated" table that names the take before the purge fails too. Then
 * every table is searched, column by column, for the take's id, and every
 * file under ComfyUI's output and input trees, the poster cache and the data
 * folder for the id and the output's digest. What may remain is exactly what
 * the manifest declared it keeps, each with its reason: the append-only
 * ledger row and receipt, the staged-input record and its claim note, the
 * tombstone row, the chain made from it (and the input-store copy it reads,
 * which Use as input's copy is), the ladder's spec and cell, the frame the
 * Training Set binds with its origin, and the Training Run's record. The
 * shared start picture survives, the shot's adopted still survives with its
 * bytes, and the flight backfill brings nothing back.
 *
 * Break-tested 2026-09-28 (review fixes): a table added to the schema source
 * with no line in TABLES (red: "every table the schema declares is
 * classified"); `lab_ladder_cells` classified unrelated (red: it names the
 * take before the purge); the training count taken out of inputUsers (red:
 * the bound frame's origin row is removed and the frame with it); the
 * manifest's Training Run record line taken out (red: subject_training_runs
 * still names the take and nothing says it is kept).
 *
 * Break-tested 2026-09-28 (each guard removed, seen red, restored):
 *   - the trace-row DELETE in deleteRows: red at "the purge removed
 *     cockpit_trace_events", and, with that check taken out too, the table
 *     sweep alone ("cockpit_trace_events still names the take in 9 row(s)":
 *     three written here, six by the real worker);
 *   - the telemetry children loop: red the same two ways, on
 *     telemetry_workflow_snapshots;
 *   - the taps removal, and the poster sweep: red at the file sweep.
 * The flight backfill's own regression is in tests/lab-delete.test.mjs.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { register } from "node:module";
import { mkProject, mkShot } from "./helpers.mjs";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

process.env.COMFY_URL = "http://127.0.0.1:9";
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
/* No repository evidence in this sandbox: the take is cited by nothing. */
const evidenceRoot = mkdtempSync(path.join(os.tmpdir(), "lab-delete-evidence-"));
after(() => rmSync(evidenceRoot, { recursive: true, force: true }));
mkdirSync(path.join(evidenceRoot, "docs"), { recursive: true });
writeFileSync(path.join(evidenceRoot, "docs", "MEASURED_REFERENCE.md"), "# nothing cites these takes\n");
process.env.LAB_EVIDENCE_ROOT = evidenceRoot;

const fixtures = await import("./lab-delete-fixtures.mjs");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { recordLibraryRenderAttempt, finalizeLibraryRenderAttempt } = await import("@/lib/qa/intelligence");
const { recordLabInputOrigin } = await import("@/lib/lab/lab-input-origins-store");
const { recordLabVerdict } = await import("@/lib/lab/lab-verdict-server");
const { insertLabChain } = await import("@/lib/lab/lab-chain-store");
const { labPosterResponse, labPosterCacheDir } = await import("@/lib/lab/lab-poster-server");
const { backfillLabFlightFromTrace } = await import("@/lib/lab/lab-flight-recorder-server");
const { withLibraryDestructiveMaintenance } = await import("@/lib/projects/destructive-admission");
const { purgeLabRuns } = await import("@/lib/lab/lab-delete-server");
const { resolveLabInput } = await import("@/lib/lab/lab-inputs-server");
const trashRoute = await import("@/app/api/lab/runs/trash/route");
const inputsRoute = await import("@/app/api/lab/inputs/route");
const manifestRoute = await import("@/app/api/lab/runs/delete-manifest/route");
const fromLabRoute = await import("@/app/api/projects/[projectId]/shots/[shotId]/keyframe/from-lab/route");

const OUT = () => process.env.COMFY_OUTPUT_DIR;
const IN = () => process.env.COMFY_INPUT_DIR;
const DATA = () => process.env.ZB_TEST_PROJECT_DATA_DIR;
const QUIET_QUEUE = { inspectQueueSafety: async () => ({ safe: true }) };
export const fence = (resourceId, label, action) => withLibraryDestructiveMaintenance(resourceId, label, action, QUIET_QUEUE);

async function post(route, url, body) {
  const response = await route.POST(new Request(`http://localhost${url}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
  return { status: response.status, body: await response.json() };
}
async function manifestFor(ids, action = "purge") {
  const response = await manifestRoute.GET({ nextUrl: new URL(`http://localhost/api/lab/runs/delete-manifest?ids=${ids.join(",")}&for=${action}`) });
  return { status: response.status, body: await response.json() };
}

/** Every table in the schema, and the rows of each whose any column's text contains `needle`. */
function mentionsInEveryTable(needle) {
  const db = cockpitDb();
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((row) => row.name);
  const found = {};
  for (const table of tables) {
    const columns = db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all().map((row) => row.name);
    if (!columns.length) continue;
    const where = columns.map((column) => `instr(CAST("${column}" AS TEXT), ?) > 0`).join(" OR ");
    const n = db.prepare(`SELECT COUNT(*) AS n FROM "${table}" WHERE ${where}`).get(...columns.map(() => needle)).n;
    if (n > 0) found[table] = n;
  }
  return { tables, found };
}

async function walk(dir) {
  const files = [];
  for (const entry of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(full, ...(await walk(full)));
    else files.push(full);
  }
  return files;
}

/*
 * EVERY TABLE, AND HOW IT RELATES TO A LAB TAKE (review of 2026-09-28: a sweep that only finds rows the
 * fixture's own writers create passes a new table green whether it is a leftover or a consumer):
 *   removed:   a purge deletes every row that names the take;
 *   kept:      rows naming the take outlive it, and the manifest says so under `store` (with `why` matching);
 *   unrelated: names no take and none of a take's bytes (the reason says what it holds).
 * A table that arrives with another branch names it (`arrivesWith`), so a merge finds it already decided.
 */
const TABLES = {
  forensic_cases: { unrelated: "independent forensic cases, never Generation Lab curation" },
  forensic_evidence: { unrelated: "opaque acquisitions in the private forensic object store; no take-owned files" },
  forensic_experiments: { unrelated: "frozen forensic analyzer specifications over their own acquired objects" },
  forensic_attempts: { unrelated: "forensic worker attempts, not generation take attempts" },
  forensic_derivations: { unrelated: "private forensic artifact lineage, not ComfyUI output ownership" },
  forensic_receipts: { unrelated: "sealed forensic receipts independent of Generation Receipts" },
  forensic_audit: { unrelated: "append-only analyst and forensic case actions" },
  forensic_acquisitions: { unrelated: "durable receiving/install journal for private forensic originals" },
  forensic_exports: { unrelated: "offline forensic bundles in their separate private export root" },
  forensic_admissions: { unrelated: "idempotent forensic request identities bound to forensic experiments" },
  forensic_camera_admissions: { unrelated: "immutable controlled-synthetic camera authority, independent of Generation Lab takes" },
  forensic_camera_datasets: { unrelated: "admitted camera dataset metadata over private forensic evidence, not generation outputs" },
  forensic_oracle_reconciliations: { unrelated: "immutable oracle reconciliation proof authority; original failed forensic receipts remain separate" },
  forensic_oracle_stage_bindings: { unrelated: "append-only oracle child authority metadata, independent of Generation Lab takes" },
  forensic_oracle_stage_claims: { unrelated: "unique immutable oracle continuation stage claims, not generation artifacts" },
  forensic_oracle_reconciliation_requests: { unrelated: "durable oracle reconciliation request idempotency, independent of Lab curation" },
  lab_runs: { kept: { store: "lab_runs" }, note: "the tombstone" },
  cockpit_jobs: { kept: { store: "cockpit_jobs + generation_receipt_events" }, note: "append-only ledger row" },
  generation_receipt_events: { kept: { store: "cockpit_jobs + generation_receipt_events" }, note: "append-only receipt" },
  run_relationships: { kept: { store: "run_relationships" }, note: "append-only lineage" },
  workflow_package_run_inputs: { kept: { store: "workflow_package_run_inputs" }, note: "the Run-input reclaimer's" },
  lab_chains: { kept: { store: "lab_chains" }, note: "a chain made from the take keeps its own files" },
  lab_ladders: { kept: { store: "lab_ladders" }, note: "a ladder's frozen spec names its bases" },
  lab_ladder_cells: { kept: { store: "lab_ladders" }, note: "a ladder's cells are its durable cursor" },
  lab_word_readings: { kept: { store: "lab_ladders" }, note: "a Word test's readings of its cells are the ladder's measured evidence (#241)" },
  lab_input_origins: { removed: "with the frame or copy it describes", kept: { store: "lab input store", why: /Training Set/ }, note: "kept only with a frame something still uses" },
  subject_training_set_items: { kept: { store: "lab input store", why: /Training Set/ }, note: "a frame item binds the saved frame, which stays" },
  subject_training_runs: { kept: { store: "subject_training_runs" }, note: "a Training Run's frozen manifest is its evidence" },
  subject_training_sets: { unrelated: "a set names its character and trigger; its items name the takes" },
  adapters: { unrelated: "an adapter names its Training Run's checkpoint and its own file, never a take", arrivesWith: "the adapter registry (#181, integration branch c7654133)" },
  lab_run_flight_events: { removed: "the flight record" },
  lab_run_flight_seals: { removed: "the seal, its log and the torch allocator series" },
  cockpit_trace_events: { removed: "in the same transaction as the flight rows (the backfill copies from them)" },
  cockpit_trace_prompt_nodes: { removed: "the prompt's node names" },
  lab_verdicts: { removed: "Compare verdicts naming it" },
  telemetry_render_attempts: { removed: "the render attempt" },
  telemetry_workflow_snapshots: { removed: "the attempt's graphs" },
  telemetry_keyframe_reviews: { removed: "by attempt or shot id" },
  telemetry_vlm_reviews: { removed: "by attempt or shot id" },
  telemetry_clip_metrics: { removed: "by attempt or shot id" },
  telemetry_preferences: { removed: "by attempt or shot id" },
  telemetry_artifacts: { removed: "by attempt or shot id" },
  telemetry_recommendations: { removed: "by attempt" },
  lab_text_runs: { unrelated: "Prompt-tab records name input-store pictures by digest (counted as a user of a stored input), never a take" },
  cockpit_kv: { unrelated: "leases and flags" },
  cockpit_worker_instances: { unrelated: "worker boot generations" },
  director_ledger: { unrelated: "the Director's project ledger" },
  director_turn_traces: { unrelated: "the Director Brain's turn traces: project, request and message ids, never a Lab take" },
  room_passes: { unrelated: "writers' room passes of a project" },
  planning_artifacts: { unrelated: "planning passes of a project" },
  planning_jobs: { unrelated: "planning passes of a project" },
  board_findings: { unrelated: "a project board's findings" },
  board_finding_snapshots: { unrelated: "a project board's findings" },
  character_reference_candidates: { unrelated: "a character's reference candidates (a picture sent to the Lab is a copy with a character-reference origin)" },
  character_reference_candidate_acceptances: { unrelated: "a character's reference adoptions" },
  character_reference_output_candidates: { unrelated: "a character's reference candidates" },
  character_reference_reviewed_adoptions: { unrelated: "a character's reference adoptions" },
  project_keyframe_reviewed_adoptions: { unrelated: "a shot's reviewed keyframe (Send to shot copies the bytes; the shot keeps its own file)" },
  recipe_qualification_records: { unrelated: "package qualification Runs" },
  host_journal_events: { unrelated: "machine records" },
  host_log_imports: { unrelated: "machine records" },
  host_memwatch_samples: { unrelated: "machine records" },
  /*
   * The Riemann Lab (2026-12-01, lib/riemann/schema-sql.ts, migrated by lib/server/sqlite.ts): its own research
   * domain. Its Runs ride cockpit_jobs as kind 'riemann-task' (its own row, never a Lab take's), its bytes live in
   * its private root (data/riemann or COCKPIT_RIEMANN_ROOT), and no Riemann writer reads a take, its output or the
   * Lab's input store.
   */
  riemann_specs: { unrelated: "frozen Riemann task specifications, content-addressed; never a Lab take" },
  riemann_artifacts: { unrelated: "content-addressed objects in Riemann's private root (uploads, fixtures, outputs), never ComfyUI output" },
  riemann_artifact_provenance: { unrelated: "how a server-generated Riemann fixture was made" },
  riemann_uploads: { unrelated: "raw-body uploads into Riemann's private inputs folder" },
  riemann_runs: { unrelated: "Riemann Runs: their own ids, specs and artifacts" },
  riemann_attempts: { unrelated: "Riemann worker attempts, not generation take attempts" },
  riemann_admissions: { unrelated: "Riemann request idempotency keys bound to Riemann Runs" },
  riemann_events: { unrelated: "append-only Riemann Run lifecycle events" },
  riemann_profile_decisions: { unrelated: "append-only operator admit/retire decisions for a Riemann export profile" },
  riemann_profile_artifacts: { unrelated: "which Riemann artifacts were made under an export profile; Riemann's own ids" },
  riemann_attempt_cleanups: { unrelated: "operator cleanup records of a settled Riemann attempt directory" },
  riemann_receipts: { unrelated: "sealed Riemann receipts, independent of Generation Receipts" },
  riemann_request_keys: { unrelated: "idempotency for Riemann fixtures, datasets, revisions and experiments" },
  riemann_datasets: { unrelated: "Riemann benchmark datasets" },
  riemann_dataset_revisions: { unrelated: "a Riemann dataset's manifests over Riemann artifacts" },
  riemann_experiment_revisions: { unrelated: "frozen Riemann experiment configurations over a dataset revision" },
  riemann_experiment_runs: { unrelated: "the Riemann Runs an experiment revision admitted" },
  riemann_trials: { unrelated: "the cells of a Riemann benchmark report" },
  riemann_benchmark_reports: { unrelated: "verified Riemann benchmark reports, published as Riemann artifacts" },
  riemann_split_access_events: { unrelated: "held-out split access requests over a Riemann dataset manifest" },
  riemann_recipients: { unrelated: "public encryption recipients for Riemann exports" },
  riemann_pq_recipients: { unrelated: "public hybrid post-quantum (age1pq1) encryption recipients for Riemann exports" },
  riemann_protocol_experiments: { unrelated: "frozen-protocol Riemann experiment configurations (H-ARITH-1, H-PRIM-1, H-SPEC-1); no dataset, no take" },
  riemann_research_runs: { unrelated: "the Riemann Runs a frozen-protocol experiment or a zeta-zero computation admitted" },
  riemann_research_records: { unrelated: "the trials or computed zeros of a verified Riemann research report" },
  riemann_research_reports: { unrelated: "verified Riemann research reports, published as Riemann artifacts" },
  riemann_protocol_access_events: { unrelated: "held-out access to a frozen Riemann protocol's held-out split" },
  riemann_upload_labels: { unrelated: "display labels of Riemann uploads (never a path)" },
};

async function project() {
  const projectId = "lab-delete-project";
  const shot = mkShot({ id: "s1", label: "01-wide", prompt: "A still sent from the Lab." });
  const record = mkProject([shot], { id: projectId, slug: projectId, name: "Lab delete" });
  const file = path.join(DATA(), "db.json");
  await fs.mkdir(DATA(), { recursive: true });
  await fs.writeFile(file, JSON.stringify({ projects: [record], __itemsMigrated: true }));
  return { projectId, shotId: "s1", file };
}

test("a take deleted permanently leaves no row that names it in any table but the ones its manifest keeps, and no file", async () => {
  const db = cockpitDb();
  /* The shared start picture, a take that also uses it, the take, and the window Run of a chain made from it. */
  const start = await fixtures.storedPicture({ r: 200, g: 40, b: 40 });
  const take = await fixtures.admitTake({ input: start.sha256, seed: 11 });
  const other = await fixtures.admitTake({ input: start.sha256, seed: 12 });
  const windowRun = await fixtures.admitTake({ seed: 13, prompt: "a window of a chain" });
  const made = await fixtures.settleNext(take);
  await fixtures.settleNext(other, { colour: { r: 10, g: 200, b: 10 } });
  await fixtures.settleNext(windowRun, { colour: { r: 10, g: 10, b: 200 } });

  /* The render telemetry, through its own writer. */
  recordLibraryRenderAttempt({ kind: "workflow-package-lab-run", promptId: take, entityId: take, prompt: "a lamp in an empty room", workflow: { "1": { class_type: "KSampler", inputs: {} } } });
  finalizeLibraryRenderAttempt(take, "succeeded", { artifact: made.output });
  /* The flight record, its seal with the torch allocator series, the trace rows and prompt nodes. */
  const insertFlight = db.prepare("INSERT INTO lab_run_flight_events (run_id, seq, t_ms, clock, type, node_id, payload_json, source) VALUES (?, ?, ?, 'wall', ?, ?, '{}', 'live')");
  ["execution_start", "executing", "progress", "executed", "execution_success"].forEach((type, seq) => insertFlight.run(take, seq, 1_000 + seq, type, seq ? "3" : null));
  db.prepare("INSERT INTO lab_run_flight_seals (prompt_id, sealed_at, trigger, outcome, history_json, log_json, torch_json, notes_json) VALUES (?, ?, 'settle', 'sealed', '[]', '[]', ?, '[]')")
    .run(take, new Date().toISOString(), JSON.stringify({ samples: [{ t: 1, allocated: 123 }] }));
  const insertTrace = db.prepare("INSERT INTO cockpit_trace_events (id, ts, source, kind, level, job_id, prompt_id, node_id, message) VALUES (?, ?, 'comfy', ?, 'info', ?, ?, ?, 'x')");
  insertTrace.run(`t-${take}-1`, new Date().toISOString(), "comfy.execution_start", take, take, null);
  insertTrace.run(`t-${take}-2`, new Date().toISOString(), "comfy.executing", null, take, "3");
  insertTrace.run(`t-${take}-3`, new Date().toISOString(), "job.claimed", take, null, null);
  db.prepare("INSERT INTO cockpit_trace_prompt_nodes (prompt_id, node_id, class_type, title, category, layer, updated_at) VALUES (?, '3', 'KSampler', 'KSampler', 'sampling', 1, ?)").run(take, new Date().toISOString());
  /* A cockpit-taps session folder as the pack writes it. */
  const taps = path.join(OUT(), "cockpit-taps", take);
  await fs.mkdir(path.join(taps, "stage1"), { recursive: true });
  await fs.writeFile(path.join(taps, ".cockpit-taps-session"), "session\n");
  await fs.writeFile(path.join(taps, "manifest.json"), "{}");
  await fs.writeFile(path.join(taps, "stage1", "tap.safetensors"), Buffer.alloc(4096, 1));
  /* Its poster, from the real poster route (a still's sprite). */
  const poster = await labPosterResponse({ runId: take, width: "320", ifNoneMatch: null });
  assert.equal(poster.status, 200, await poster.clone().text());
  /* A frame saved from it (the take-frame origin, the PNG in the input store), used by nothing. */
  const frame = await fixtures.storedPicture({ r: 1, g: 2, b: 3 }, 32, 18);
  recordLabInputOrigin(frame.sha256, { kind: "take-frame", runId: take, frame: 0, frames: 1, ptsSeconds: 0, fps: 24, takeSha256: made.sha256, width: 32, height: 18, streamFormat: null, decoder: "ffmpeg", conversion: "-frames:v 1" });
  /* A Compare verdict naming it. */
  recordLabVerdict({ a: take, b: other, verdict: "a-better", note: "the lamp" });
  /* "Use as input": its output copied into the input store, through the real route (nothing uses the copy). */
  const copied = await inputsRoute.POST(new Request("http://localhost/api/lab/inputs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ fromRunId: take }) }));
  assert.equal(copied.status, 200, JSON.stringify(await copied.clone().json()));
  /* A Training Set of Bandwidth binding a second frame saved from it, and a finished Training Run that trained on its still. */
  const boundFrame = await fixtures.storedPicture({ r: 4, g: 5, b: 6 }, 32, 18);
  recordLabInputOrigin(boundFrame.sha256, { kind: "take-frame", runId: take, frame: 0, frames: 1, ptsSeconds: 0, fps: 24, takeSha256: made.sha256, width: 32, height: 18, streamFormat: null, decoder: "ffmpeg", conversion: "-frames:v 1 -vf null" });
  const setId = fixtures.trainingSet(db);
  fixtures.trainingItem(db, setId, { position: 1, kind: "take-frame", runId: take, bytesSha256: boundFrame.sha256, inputSha256: boundFrame.sha256 });
  fixtures.trainingRun(db, setId, "succeeded", [{ position: 1, kind: "take-still", bytesSha256: made.sha256, byteLength: made.bytes.byteLength, extension: "png", caption: "bndwdth", role: "train", droppedReason: null, source: { runId: take, takeSha256: made.sha256 } }]);
  /* A finished ladder whose base and first cell are the take. */
  const ladderId = "1adde500-0000-4000-8000-000000000001";
  db.prepare("INSERT INTO lab_ladders (ladder_id, name, spec_json, spec_sha256, cell_count, state, created_at, updated_at) VALUES (?, 'l', ?, ?, 1, 'completed', ?, ?)")
    .run(ladderId, JSON.stringify({ bases: [{ index: 0, runId: take, seed: 11, label: "x" }], arms: [], extraSeeds: [], cells: [{ ordinal: 0, base: 0, arm: 0, seed: 11 }] }), "a".repeat(64), new Date().toISOString(), new Date().toISOString());
  db.prepare("INSERT INTO lab_ladder_cells (ladder_id, ordinal, attempt, run_id, created_at) VALUES (?, 0, 1, ?, ?)").run(ladderId, take, new Date().toISOString());
  /* A chain made from it, with a window Run. */
  const chainId = "c0ffee00-0000-4000-8000-000000000001";
  insertLabChain({
    chainId, tool: "upscale", engine: "lanczos", step: "done", status: "completed", createdAt: new Date().toISOString(), spec: {}, result: {},
    source: { origin: { kind: "lab-run", runId: take }, original: { ref: made.output, sha256: made.sha256, byteLength: made.bytes.byteLength }, input: { ref: { filename: `${made.sha256}.png`, subfolder: "lab/inputs", type: "output" }, sha256: made.sha256, byteLength: made.bytes.byteLength, extension: "png", mediaKind: "image" }, width: 1920, height: 1088, frames: null, fpsNumerator: null, fpsDenominator: null, audioCodec: null },
    windows: [{ index: 0, startFrame: 0, frames: 1, status: "completed", runId: windowRun, inputSha256: made.sha256, output: null, error: null }],
  });
  /* "Send to shot", through the real route: the shot gets its own copy. */
  const { projectId, shotId, file: dbFile } = await project();
  const sent = await fromLabRoute.POST(new Request(`http://localhost/api/projects/${projectId}/shots/${shotId}/keyframe/from-lab`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ source: { kind: "lab-run", runId: take } }),
  }), { params: Promise.resolve({ projectId, shotId }) });
  assert.equal(sent.status, 201, JSON.stringify(await sent.clone().json()));
  const shotAfterSend = JSON.parse(await fs.readFile(dbFile, "utf8")).projects[0].shots[0];
  const adopted = path.join(OUT(), shotAfterSend.keyframe.subfolder, shotAfterSend.keyframe.filename);
  assert.equal(fixtures.sha(await fs.readFile(adopted)), made.sha256);

  const before = mentionsInEveryTable(take);
  for (const table of ["lab_runs", "cockpit_jobs", "generation_receipt_events", "workflow_package_run_inputs", "lab_run_flight_events", "lab_run_flight_seals", "cockpit_trace_events", "cockpit_trace_prompt_nodes", "telemetry_render_attempts", "telemetry_workflow_snapshots", "lab_input_origins", "lab_verdicts", "lab_chains", "lab_ladders", "lab_ladder_cells", "subject_training_set_items", "subject_training_runs"]) {
    assert.ok(before.found[table] > 0, `the fixture gives the take rows in ${table} (${JSON.stringify(before.found)})`);
  }
  /* A table classified as naming no take must not name this one, whatever writer the fixture called. */
  for (const [table, n] of Object.entries(before.found)) {
    assert.ok(!TABLES[table]?.unrelated, `${table} is classified as naming no take, and names this one in ${n} row(s)`);
  }

  /* Trash, then read the manifest, then delete permanently with exactly its digest. */
  assert.equal((await post(trashRoute, "/api/lab/runs/trash", { ids: [take], op: "trash" })).status, 200);
  const shown = await manifestFor([take]);
  assert.equal(shown.status, 200, JSON.stringify(shown.body));
  const plan = shown.body.takes[0];
  assert.equal(plan.refusal, null, JSON.stringify(plan.refusal));
  const report = await purgeLabRuns({ ids: [take], manifestSha256: shown.body.manifestSha256, confirmEvidence: [] }, { fence });
  assert.deepEqual(report.purged, [take]);
  assert.ok(report.files.every((file) => file.outcome === "removed"), JSON.stringify(report.files));
  assert.deepEqual([...new Set(report.files.map((file) => file.kind))].sort(), ["frame", "output", "poster", "taps"], "the output, the taps session, the poster and the unused saved frame went");
  assert.deepEqual([...new Set(plan.remove.files.map((file) => file.kind))].sort(), ["frame", "output", "poster", "taps"], "and the manifest said they would");
  /* Use as input's copy is the same content-addressed file the chain made from the take reads: it stays, and says why. */
  assert.ok(plan.keep.some((entry) => entry.what.startsWith("the copy of its output that Use as input made") && /the chain c0ffee00/.test(entry.why)), JSON.stringify(plan.keep));
  for (const store of ["lab_run_flight_events", "lab_run_flight_seals", "cockpit_trace_events", "cockpit_trace_prompt_nodes", "telemetry_render_attempts", "telemetry_workflow_snapshots", "lab_verdicts", "lab_input_origins"]) {
    assert.ok(plan.remove.rows.some((entry) => entry.store === store && entry.count > 0), `the manifest lists ${store}`);
    assert.ok(report.rows.some((entry) => entry.store === store && entry.count > 0), `the purge removed ${store}`);
  }

  /* Every table, from the schema: what still names the take is exactly what the manifest said it keeps. */
  const after = mentionsInEveryTable(take);
  /* The sweep read every table the schema source creates (a table added there later is swept here too). */
  const declared = [...(await fs.readFile("lib/server/sqlite.ts", "utf8")).matchAll(/CREATE TABLE IF NOT EXISTS (\w+) \(/g)].map((match) => match[1]);
  assert.ok(declared.length >= 40, `the schema source declares its tables (${declared.length})`);
  assert.deepEqual(declared.filter((table) => !after.tables.includes(table)), [], "every declared table was swept");
  /*
   * EVERY TABLE IS DECIDED: a table the schema declares (or this database holds) with no line in TABLES fails
   * here, whether or not any writer this fixture calls fills it, until someone decides how it relates to a
   * take. A line for a table no schema declares any more fails too, unless it names the branch it arrives with.
   */
  assert.deepEqual(declared.filter((table) => !TABLES[table]), [], "every table the schema declares is classified in TABLES (removed, kept or unrelated)");
  assert.deepEqual(after.tables.filter((table) => !TABLES[table]), [], "and every table this database holds");
  assert.deepEqual(Object.keys(TABLES).filter((table) => !declared.includes(table) && !after.tables.includes(table) && !TABLES[table].arrivesWith), [], "no classification of a table that no longer exists");
  for (const [table, n] of Object.entries(after.found)) {
    const kept = TABLES[table]?.kept;
    assert.ok(kept, `${table} still names the take in ${n} row(s), and nothing declares it kept`);
    assert.ok(plan.keep.some((entry) => entry.store === kept.store && (!kept.why || kept.why.test(entry.why))), `${table} is kept, and the manifest says so (${plan.keep.map((entry) => `${entry.store}: ${entry.why}`).join(" | ")})`);
  }
  for (const [table, entry] of Object.entries(TABLES)) {
    if (entry.removed && !entry.kept) assert.equal(after.found[table] ?? 0, 0, `${table} is removed by a purge`);
  }
  assert.equal(after.found.lab_runs, 1, "one tombstone row");
  const tombstone = db.prepare("SELECT purged_at, trashed_at, starred, tags_json, note FROM lab_runs WHERE run_id = ?").get(take);
  assert.ok(tombstone.purged_at && tombstone.trashed_at);
  assert.deepEqual([tombstone.starred, tombstone.tags_json, tombstone.note], [0, "[]", ""]);

  /* Every file: nothing named for the take or its bytes, but the staged-input record's claim note, which its reclaimer owns. */
  const roots = [OUT(), IN(), labPosterCacheDir(), DATA()];
  const left = [];
  for (const root of roots) for (const file of await walk(root)) if (file.includes(take) || file.includes(made.sha256)) left.push(file);
  const stagedDir = path.join(IN(), "zerobandwidth-runs", take);
  /* The copy in the input store the manifest said stays (the chain reads it), by the output's digest. */
  const keptCopy = path.join(OUT(), "lab", "inputs", `${made.sha256}.png`);
  const unexpected = left.filter((file) => !(file === stagedDir || file.startsWith(`${stagedDir}${path.sep}`) || file === keptCopy));
  assert.deepEqual(unexpected, [], "no file of the take remains");
  if (left.length) assert.ok(plan.keep.some((entry) => entry.store === "workflow_package_run_inputs"), "the staged-input folder is declared kept");
  assert.equal(await fs.access(made.file).then(() => true, () => false), false, "the output is gone");
  assert.equal(await fs.access(taps).then(() => true, () => false), false, "the taps session is gone");

  /* What others use survives: the shared start picture, the other take, the shot's own copy, the frame a Training Set binds. */
  assert.ok(await resolveLabInput(start.sha256), "the start picture another take uses is still in the input store");
  assert.ok(await resolveLabInput(boundFrame.sha256), "the frame a Training Set binds is still in the input store");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM lab_input_origins WHERE sha256 = ?").get(boundFrame.sha256).n, 1, "with where it came from");
  assert.ok(db.prepare("SELECT 1 FROM lab_runs WHERE run_id = ? AND purged_at IS NULL").get(other), "the other take is untouched");
  assert.equal(fixtures.sha(await fs.readFile(adopted)), made.sha256, "the shot's adopted still keeps its bytes");
  const shotNow = JSON.parse(await fs.readFile(dbFile, "utf8")).projects[0].shots[0];
  assert.deepEqual(shotNow.keyframe, shotAfterSend.keyframe, "and the shot still names it");

  /* The flight backfill (every recorder start and hot reload) brings nothing back. */
  backfillLabFlightFromTrace();
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM lab_run_flight_events WHERE run_id = ?").get(take).n, 0);

  /* A second purge finds nothing left to do: the take is already deleted. */
  const again = await manifestFor([take]);
  assert.equal(again.body.takes[0].refusal.code, "purged");
});
