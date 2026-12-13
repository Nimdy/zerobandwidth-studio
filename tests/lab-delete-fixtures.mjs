/**
 * THE LAB DELETE TESTS' TAKES: real Lab Runs, made through the real admission
 * saga (receipt, staged inputs, curation row, lineage) and settled through the
 * real worker with its ComfyUI calls supplied, as tests/lab-run-admission.test.mjs
 * does, so every row a take really carries is there to be deleted or kept.
 * Nothing reaches ComfyUI or a GPU.
 */
import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";

const sharp = (await import("sharp")).default;
const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
resetRuntimePolicyCache();
const lab = await import("@/lib/lab/lab-run-server");
const contract = await import("@/lib/lab/lab-run-contract");
const inputs = await import("@/lib/lab/lab-inputs-server");
const jobs = await import("@/lib/projects/gpu-job-store");
const worker = await import("@/lib/projects/workflow-package-job-server");
const { WORKFLOW_CATALOG_MANIFEST } = await import("@/lib/comfy/workflow-catalog-manifest");

export const NO_KICK = { ensureWorker: () => undefined, hardwareProfileId: () => "dgx-spark" };
export const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

export function revision(packageId) {
  const entry = WORKFLOW_CATALOG_MANIFEST.find((candidate) => candidate.id === packageId);
  return `${entry.id}@sha256:${entry.expectedRawSha256}`;
}

/** A picture in the Lab input store, by its digest. */
export async function storedPicture(rgb, width = 64, height = 48) {
  const bytes = await sharp({ create: { width, height, channels: 3, background: rgb } }).png().toBuffer();
  return inputs.storeLabImageBytes(new Uint8Array(bytes), "image/png");
}

/** Admit one Lab Run: an edit of `input` when given, words only otherwise. */
export async function admitTake({ input = null, seed = 424242, prompt = "a lamp in an empty room", tags } = {}) {
  const packageId = input ? "flux2-klein-4b-edit" : "z-image-turbo";
  const request = contract.parseLabRunRequest({
    mode: "image",
    packageId,
    expectedRevision: revision(packageId),
    prompt,
    inputs: input ? [input] : [],
    slotValues: { width: 1024, height: 576 },
    seeds: [seed],
  });
  const [admitted] = await lab.admitLabRuns(request, NO_KICK, {}, tags ? { tags } : {});
  return admitted.runId;
}

/**
 * Take the next queued Run through the worker to a succeeded, settled take whose output is a real PNG of
 * `size` written where a Lab still's output goes (`lab/<runId>_00001_.png`).
 */
export async function settleNext(expectedRunId, { size = [1920, 1088], colour = { r: 30, g: 120, b: 200 }, bytes: given = null } = {}) {
  const name = `lab-delete-${randomUUID()}`;
  const generation = jobs.bootWorkerGeneration(name);
  const claimed = jobs.claimNextGpuJob({ workerName: name, owner: name, generation, leaseMs: 30_000 });
  if (claimed?.id !== expectedRunId) throw new Error(`the worker claimed ${claimed?.id}, not ${expectedRunId}`);
  const bytes = given ?? await sharp({ create: { width: size[0], height: size[1], channels: 3, background: colour } }).png().toBuffer();
  const output = { filename: `${expectedRunId}_00001_.png`, subfolder: "lab", type: "output" };
  const file = path.join(process.env.COMFY_OUTPUT_DIR, "lab", output.filename);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, bytes);
  const outcome = await worker.runWorkflowPackageJob(
    claimed,
    { workerName: name, owner: name, generation, leaseMs: 30_000, heartbeatMs: 60_000, cleanupLeaseMs: 120_000, observationWaitMs: 0 },
    {
      reserveGpu: () => ({
        admitted: true,
        lease: { initialOwnerId: name, currentOwnerId: name, attachedPromptId: null, handoff() {}, accept() {}, abortUnaccepted() { return true; }, renew() { return true; }, release() {} },
      }),
      inspectQueue: async () => ({ safe: true }),
      verifyModels: async (manifest) => ({
        manifestSha256: manifest.manifestSha256,
        verifiedAt: "2026-09-28T12:00:00.000Z",
        artifacts: manifest.artifacts.map(({ role, locator, byteLength, sha256 }) => ({ role, locator, byteLength, sha256 })),
      }),
      prepare: async () => ({ coldStart: true, memoryPolicy: { id: "studio", argv: "--gpu-only", source: "system-stats", detail: null, observedAt: "2026-09-28T12:00:00.000Z" } }),
      queue: async (_source, _compilation, options) => {
        await options.beforeSubmit?.();
        return { promptId: expectedRunId, number: 1 };
      },
      observe: async () => ({ state: "terminal", status: { phase: "completed", output: null, error: null, queuePosition: -1 } }),
      history: async () => {
        const graph = jobs.getJob(expectedRunId).result.workflowPackageSubmission.candidateGraph;
        const saveNode = Object.entries(graph).find(([, node]) => /^Save/.test(node.class_type))[0];
        return { [expectedRunId]: { prompt: [1, expectedRunId, graph], outputs: { [saveNode]: { images: [output] } }, status: { completed: true, status_str: "success", messages: [] } } };
      },
      identifyArtifact: async () => ({ sha256: sha(bytes), byteLength: bytes.byteLength }),
      free: async () => undefined,
      recordAttempt: () => true,
      finalizeAttempt: () => undefined,
      recordExecutedWorkflow: () => undefined,
    },
  );
  if (outcome !== "settled") throw new Error(`the take did not settle: ${outcome}`);
  return { output, file, sha256: sha(bytes), bytes };
}

/*
 * SUBJECT TRAINING'S TABLES (#181), exactly as lib/server/sqlite.ts declares them on the integration branch
 * (c7654133), created here only where this tree's schema does not (a branch forked before #181): where it
 * does, IF NOT EXISTS leaves the real tables alone and every row below still fits them. A Training Set item
 * binds a Lab take's bytes by SHA-256 (a take-clip or take-still by its Run, a take-frame by the saved frame
 * in the Lab input store); a queued Training Run's frozen manifest reads the same sources.
 */
const TRAINING_DDL = `
    CREATE TABLE IF NOT EXISTS subject_training_sets (
      set_id TEXT PRIMARY KEY CHECK (length(set_id) = 36),
      name TEXT NOT NULL CHECK (length(trim(name)) > 0),
      subject_kind TEXT NOT NULL CHECK (subject_kind IN ('character')),
      subject_id TEXT NOT NULL CHECK (length(trim(subject_id)) > 0),
      subject_name TEXT NOT NULL,
      trigger_word TEXT NOT NULL CHECK (length(trigger_word) > 0 AND trigger_word = trim(trigger_word)),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS subject_training_set_items (
      item_id TEXT PRIMARY KEY CHECK (length(item_id) = 36),
      set_id TEXT NOT NULL REFERENCES subject_training_sets(set_id),
      position INTEGER NOT NULL CHECK (position >= 1),
      kind TEXT NOT NULL CHECK (kind IN ('take-frame', 'take-clip', 'take-still', 'character-view')),
      source_json TEXT NOT NULL CHECK (json_valid(source_json) AND json_type(source_json) = 'object'),
      bytes_sha256 TEXT NOT NULL CHECK (length(bytes_sha256) = 64),
      byte_length INTEGER NOT NULL CHECK (byte_length > 0),
      extension TEXT NOT NULL CHECK (length(trim(extension)) > 0),
      caption TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('train', 'held-out', 'dropped')),
      dropped_reason TEXT CHECK (
        (role = 'dropped' AND dropped_reason IS NOT NULL AND length(trim(dropped_reason)) > 0)
        OR (role != 'dropped' AND dropped_reason IS NULL)
      ),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (set_id, position),
      UNIQUE (set_id, bytes_sha256)
    );
    CREATE TABLE IF NOT EXISTS subject_training_runs (
      run_id TEXT PRIMARY KEY CHECK (length(run_id) = 36),
      set_id TEXT NOT NULL REFERENCES subject_training_sets(set_id),
      set_digest TEXT NOT NULL CHECK (length(set_digest) = 64),
      manifest_json TEXT NOT NULL CHECK (json_valid(manifest_json) AND json_type(manifest_json) = 'object'),
      subject_id TEXT NOT NULL,
      subject_name TEXT NOT NULL,
      trigger_word TEXT NOT NULL,
      recipe_id TEXT NOT NULL,
      recipe_version INTEGER NOT NULL,
      recipe_digest TEXT NOT NULL CHECK (length(recipe_digest) = 64),
      recipe_json TEXT NOT NULL CHECK (json_valid(recipe_json) AND json_type(recipe_json) = 'object'),
      backend_id TEXT NOT NULL,
      run_dir TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'stopped', 'succeeded', 'failed')),
      record_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(record_json) AND json_type(record_json) = 'object'),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );`;

export function ensureTrainingTables(db) {
  db.exec(TRAINING_DDL);
}

/** A Training Set of one character, named. */
export function trainingSet(db, name = "Bandwidth, angles") {
  ensureTrainingTables(db);
  const setId = randomUUID();
  const at = new Date().toISOString();
  db.prepare("INSERT INTO subject_training_sets (set_id, name, subject_kind, subject_id, subject_name, trigger_word, created_at, updated_at) VALUES (?, ?, 'character', 'char-bandwidth', 'Bandwidth', 'bndwdth', ?, ?)")
    .run(setId, name, at, at);
  return setId;
}

/** One item of a set, as the training routes write it: its kind, its source, and the SHA-256 of the bytes it trains on. */
export function trainingItem(db, setId, { position, kind, runId, bytesSha256, inputSha256 = undefined, role = "train" }) {
  const at = new Date().toISOString();
  const source = { runId, takeSha256: bytesSha256, width: 64, height: 48, ...(inputSha256 ? { inputSha256, frame: 0 } : {}) };
  const itemId = randomUUID();
  db.prepare(`INSERT INTO subject_training_set_items (item_id, set_id, position, kind, source_json, bytes_sha256, byte_length, extension, caption, role, dropped_reason, created_at, updated_at)
              VALUES (?, ?, ?, ?, ?, ?, 1, 'png', 'bndwdth', ?, ?, ?, ?)`)
    .run(itemId, setId, position, kind, JSON.stringify(source), bytesSha256, role, role === "dropped" ? "not this one" : null, at, at);
  return itemId;
}

/** Mark an item dropped, as the Training tab's Save does (PATCH role and reason): the one way an item leaves a set. */
export function dropTrainingItem(db, itemId) {
  db.prepare("UPDATE subject_training_set_items SET role = 'dropped', dropped_reason = 'not this one', updated_at = ? WHERE item_id = ?").run(new Date().toISOString(), itemId);
}

/** A Training Run of a set, frozen with these items, in this state. */
export function trainingRun(db, setId, status, items) {
  const runId = randomUUID();
  const at = new Date().toISOString();
  const manifest = { version: 1, setId, subjectKind: "character", subjectId: "char-bandwidth", subjectName: "Bandwidth", trigger: "bndwdth", items };
  db.prepare(`INSERT INTO subject_training_runs (run_id, set_id, set_digest, manifest_json, subject_id, subject_name, trigger_word, recipe_id, recipe_version, recipe_digest, recipe_json, backend_id, run_dir, status, created_at, updated_at)
              VALUES (?, ?, ?, ?, 'char-bandwidth', 'Bandwidth', 'bndwdth', 'r', 1, ?, '{}', 'aitk', '/nowhere', ?, ?, ?)`)
    .run(runId, setId, "a".repeat(64), JSON.stringify(manifest), "b".repeat(64), status, at, at);
  return runId;
}
