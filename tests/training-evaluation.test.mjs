import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { register } from "node:module";
import { adapterLoraName } from "@/lib/adapters/adapter-registry";
import { trainingEvaluationTake, isControlledTrainingStrengthPair } from "@/lib/training/training-evaluation";
import { compareLabRecipes } from "@/lib/lab/lab-compare";
import { labPackageBinding, labPackageHouseValues } from "@/lib/lab/lab-package-bindings";
import { labSlotRules } from "@/lib/lab/lab-modes";

const SHA = "a".repeat(64);
const OTHER = "b".repeat(64);
const TRAINING_ID = randomUUID();
const WORDS = "example_subject waits by the window.\nThe view moves closer.";
const PACKAGE = "ltx25-lab-t2v-two-stage-adapter";
const bound = labPackageBinding("t2v", PACKAGE).binding;
assert.ok(bound);
const defaults = labPackageHouseValues("t2v", PACKAGE);
const rules = labSlotRules("t2v", { declaredSlotIds: bound.declaredSlots.map((slot) => slot.id), engineId: bound.engine.id });
const VALUES = Object.fromEntries(rules.map((rule) => [rule.id, defaults[rule.id] ?? rule.default]));
function recipe({ sha = SHA, seed = 77, prompt = WORDS, strength = 1 } = {}) {
  const values = { ...VALUES, prompt, negativePrompt: "", seed, adapter: adapterLoraName(sha), adapterStrength: strength };
  const bindings = Object.entries(values).map(([slot, value], index) => ({ slot, value, path: [String(index), "inputs", "value"] }));
  return {
    runId: randomUUID(), available: true, status: "succeeded", createdAt: new Date().toISOString(), startedAt: null, finishedAt: null,
    wallSeconds: null, packageId: PACKAGE, revisionId: bound.revisionId, prompt, bindings, graphSource: "executed", seeds: [],
    weights: [], sampling: [], conditioning: [], output: [],
    other: bindings.map((binding) => ({ nodeId: binding.path[0], classType: "FixtureLiteral", literals: { value: binding.value } })),
    inputs: [], outputs: [{ role: "video", sha256: "c".repeat(64), byteLength: 20, mediaKind: "video", src: null }], memoryPolicy: null, lastError: null,
  };
}

test("completed actual adapter locators and strength zero are retained; foreign checkpoints and unreadable graphs are excluded", () => {
  for (const strength of [0, 0.5, 0.75, 1]) {
    const value = recipe({ strength });
    assert.equal(trainingEvaluationTake(value, new Set([SHA])).strength, strength);
  }
  assert.equal(trainingEvaluationTake(recipe({ sha: OTHER }), new Set([SHA])), null);
  for (const patch of [{ status: "running" }, { graphSource: "submitted" }, { outputs: [] }, { available: false }]) {
    assert.equal(trainingEvaluationTake({ ...recipe(), ...patch }, new Set([SHA])), null);
  }
});

test("every binding must agree with the executed graph, including geometry; duplicate or missing bindings refuse evidence", () => {
  for (const name of ["prompt", "seed", "adapter", "adapterStrength", "width"]) {
    const value = recipe();
    const binding = value.bindings.find((entry) => entry.slot === name);
    value.other.find((node) => node.nodeId === binding.path[0]).literals.value = "changed after admission";
    assert.equal(trainingEvaluationTake(value, new Set([SHA])), null, name);
  }
  const duplicate = recipe(); duplicate.bindings.push({ ...duplicate.bindings[0] });
  assert.equal(trainingEvaluationTake(duplicate, new Set([SHA])), null);
  const missing = recipe(); missing.bindings = missing.bindings.filter((entry) => entry.slot !== "adapterStrength");
  assert.equal(trainingEvaluationTake(missing, new Set([SHA])), null);
});

test("only the same recipe with one strength difference earns controlled strength coverage", () => {
  const a = recipe({ strength: 0 });
  const b = recipe({ strength: 1 });
  assert.equal(isControlledTrainingStrengthPair(compareLabRecipes(a, b)), true);
  assert.equal(isControlledTrainingStrengthPair(compareLabRecipes(a, recipe({ strength: 1, seed: 78 }))), false);
  assert.equal(isControlledTrainingStrengthPair(compareLabRecipes(a, recipe({ strength: 0 }))), false);
});

register(`data:text/javascript,${encodeURIComponent('export function resolve(s,c,n){return n(s==="next/server"?"next/server.js":s,c)}')}`, import.meta.url);
const recipes = new Map();
const verdicts = new Map();
const run = { runId: TRAINING_ID, record: { checkpoints: [{ sha256: SHA, step: null }] }, previewPlan: { cells: [{ index: 0, prompt: WORDS, seed: 77, label: "Window" }] } };
/* A checkpoint trained on the dev BF16 transformer (as ltx-trainer trains), in a run of its own. */
const DEV_SHA = "f".repeat(64);
const DEV_TRAINING_ID = randomUUID();
const { LTX25_DEV_BF16_TRANSFORMER } = await import("@/lib/adapters/adapter-registry");
const devRun = { runId: DEV_TRAINING_ID, record: { checkpoints: [{ sha256: DEV_SHA, step: null }] }, previewPlan: { cells: [{ index: 0, prompt: "example_subject walks through a market.", seed: 424242, label: "Market" }] } };
mock.module("@/lib/training/training-run-store", { namedExports: { readTrainingRun: (id) => id === TRAINING_ID ? run : id === DEV_TRAINING_ID ? devRun : null } });
mock.module("@/lib/adapters/adapter-store", { namedExports: { readAdapter: (sha) => sha === SHA ? { sha256: SHA, state: "candidate", provenance: { trainingRunId: TRAINING_ID, checkpointStep: null } }
  : sha === DEV_SHA ? { sha256: DEV_SHA, state: "candidate", baseSha256: LTX25_DEV_BF16_TRANSFORMER.sha256, provenance: { trainingRunId: DEV_TRAINING_ID, checkpointStep: null } }
    : { sha256: OTHER, state: "candidate", provenance: { trainingRunId: "another-subject", checkpointStep: null } } } });
mock.module("@/lib/receipts/read", { namedExports: { readGenerationReceipt: (id) => recipes.get(id) } });
mock.module("@/lib/lab/lab-recipe", { namedExports: { labRecipeFromReceipt: (value, runtime) => ({ ...value, memoryPolicy: runtime.comfyMemoryPolicy }) } });
mock.module("@/lib/lab/lab-verdict-server", { namedExports: { listLabVerdictsForRun: (id) => verdicts.get(id) ?? [] } });
const { cockpitDb } = await import("@/lib/server/sqlite");
const { readTrainingEvaluation } = await import("@/lib/training/training-evaluation-server");
const route = await import("@/app/api/training/runs/[runId]/evaluation/route");

let policySequence = 0;
const policy = (patch = {}) => ({ id: "studio", argv: "--listen 127.0.0.1 --port 8188 --gpu-only", source: "system-stats", detail: null, observedAt: new Date(Date.UTC(2026, 8, 30, 12, 0, policySequence++)).toISOString(), ...patch });
function save(value, requestedSeed = value.bindings.find((entry) => entry.slot === "seed").value, recordedPolicy = policy()) {
  const db = cockpitDb(); const id = value.runId; const at = value.createdAt;
  db.prepare("INSERT INTO cockpit_jobs(id,kind,job_class,status,project_id,resource_type,resource_id,payload_json,result_json,created_at,updated_at) VALUES (?,'workflow-package','gpu','admitting','__library__','lab-run',?,'{}','{}',?,?)").run(id, id, at, at);
  db.prepare("UPDATE cockpit_jobs SET status='succeeded',result_json=? WHERE id=?").run(JSON.stringify({ comfyMemoryPolicy: recordedPolicy, workflowPackageOutput: { ref: { filename: `${id}.mp4`, subfolder: "video/lab", type: "output" }, sha256: value.outputs[0].sha256, byteLength: 20, mediaKind: "video" } }), id);
  db.prepare("INSERT INTO lab_runs(run_id,mode,package_id,source_sha256,prompt,seed,created_at,updated_at) VALUES (?,'t2v',?,?,?,?,?,?)").run(id, PACKAGE, "d".repeat(64), value.prompt, requestedSeed, at, at);
  value.links = { "workflow-package": { latestEvent: { payload: { resource: { sourceSnapshot: { kind: "lab-run", version: 1 } }, modelManifest: { manifestSha256: "e".repeat(64) } } } } };
  recipes.set(id, value); return id;
}

test("Judge reads exact checkpoint, words and RECEIPT seed, exports real pair verdicts, and changes no ledger row", async () => {
  const a = save(recipe({ strength: 0 })); const b = save(recipe());
  save(recipe({ sha: OTHER })); save(recipe({ seed: 99 }), 77); save(recipe({ prompt: WORDS + " " }));
  const c = recipe(); c.bindings.find((entry) => entry.slot === "adapterStrength").value = 0.5; save(c);
  const verdict = { verdictId: randomUUID(), runA: a, runB: b, verdict: "b-better", comparison: "controlled", knob: "slot:adapterStrength", note: "An artist's saved choice", createdAt: new Date().toISOString() };
  verdicts.set(a, [verdict]); verdicts.set(b, [verdict]);
  const snapshot = () => JSON.stringify(cockpitDb().prepare("SELECT * FROM cockpit_jobs ORDER BY id").all());
  const before = snapshot();
  const response = await route.GET({ nextUrl: new URL(`http://localhost/api/training/runs/${TRAINING_ID}/evaluation`) }, { params: Promise.resolve({ runId: TRAINING_ID }) });
  assert.equal(response.status, 200); const body = await response.json();
  assert.deepEqual(new Set(body.cells[0].takes.map((take) => take.runId)), new Set([a, b]));
  assert.deepEqual(body.coverage, { completedTakes: 2, distinctSeeds: 1, controlledStrengthPairs: 1, judgedPairs: 1 });
  assert.notEqual(body.cells[0].takes[0].recipe.memoryPolicy.observedAt, body.cells[0].takes[1].recipe.memoryPolicy.observedAt);
  for (const take of body.cells[0].takes) {
    const recorded = JSON.parse(cockpitDb().prepare("SELECT result_json FROM cockpit_jobs WHERE id=?").get(take.runId).result_json).comfyMemoryPolicy;
    assert.deepEqual(take.recipe.memoryPolicy, recorded, "observation time remains in exact recipe evidence");
  }
  assert.equal(body.judgments.length, 1); assert.equal(body.judgments[0].verdict, "b-better");
  assert.equal(body.cells[0].prepare.prompt, WORDS); assert.equal(body.cells[0].prepare.negativePrompt, null);
  assert.equal(body.cells[0].prepare.seed, 77); assert.equal(snapshot(), before);
});

test("missing or foreign Run/checkpoint requests refuse, and a stale package is never silently used for a prepared take", async () => {
  assert.equal(readTrainingEvaluation(randomUUID()), null);
  assert.throws(() => readTrainingEvaluation(TRAINING_ID, OTHER), /does not belong/);
  const bad = await route.GET({ nextUrl: new URL("http://localhost/api/training/evaluation?checkpoint=bad") }, { params: Promise.resolve({ runId: TRAINING_ID }) });
  assert.equal(bad.status, 400);
  for (const value of recipes.values()) value.revisionId = "old-revision";
  const body = readTrainingEvaluation(TRAINING_ID);
  assert.equal(body.cells[0].prepare, null); assert.match(body.cells[0].preparationRefusal, /revision has changed/);
});

/*
 * EVERY CHECKPOINT IS JUDGED ON THE DISTILLED FORK (owner, 2026-11-13). For a
 * few hours a dev-trained checkpoint was prepared on the dev (guided) fork,
 * because Bandwidth's distilled takes drew a man; that was the missing pronoun
 * (LTX_2_5_REFERENCE §6), and the owner-accepted adapter of 2026-10-12 was
 * judged on the distilled fork. A dev-trained checkpoint is prepared there
 * too, and the page says the dev fork's takes stay listed. Choosing the
 * package by training base again turns this red.
 */
test("a checkpoint trained on the dev transformer is prepared on the distilled fork, and the page says where the dev takes went", () => {
  const body = readTrainingEvaluation(DEV_TRAINING_ID);
  const prepared = body.cells[0].prepare;
  assert.ok(prepared, body.cells[0].preparationRefusal);
  assert.equal(prepared.packageId, PACKAGE, "a dev-trained checkpoint, on the distilled fork");
  assert.equal(prepared.expectedRevision, bound.revisionId);
  assert.equal(prepared.seed, 424242);
  for (const runId of [DEV_TRAINING_ID, TRAINING_ID]) {
    assert.ok(readTrainingEvaluation(runId).limits.some((line) => /distilled text-to-video fork/.test(line) && /dev \(guided\) fork stay listed/.test(line)), runId);
  }
});

test("research observations or different recorded execution do not earn controlled-strength coverage", () => {
  for (const value of recipes.values()) value.revisionId = bound.revisionId;
  const valid = [...recipes.values()].filter((value) => trainingEvaluationTake(value, new Set([SHA])) && value.prompt === WORDS && value.bindings.find((entry) => entry.slot === "seed").value === 77);
  assert.equal(valid.length, 2);
  valid[0].links["workflow-package"].latestEvent.payload.resource.sourceSnapshot.version = 2;
  assert.equal(readTrainingEvaluation(TRAINING_ID).coverage.controlledStrengthPairs, 0);
  valid[0].links["workflow-package"].latestEvent.payload.resource.sourceSnapshot.version = 1;
  valid[0].links["workflow-package"].latestEvent.payload.modelManifest.manifestSha256 = "f".repeat(64);
  assert.equal(readTrainingEvaluation(TRAINING_ID).coverage.controlledStrengthPairs, 0);
});

test("known execution policy ignores only observation time; changed, missing and unknown policies cannot earn controlled coverage", () => {
  const aRecipe = recipe({ strength: 0, prompt: WORDS + " isolated policy case" });
  const bRecipe = recipe({ strength: 1, prompt: aRecipe.prompt });
  const originalCells = run.previewPlan.cells;
  run.previewPlan.cells = [{ index: 0, prompt: aRecipe.prompt, seed: 77, label: "Policy" }];
  const a = save(aRecipe), b = save(bRecipe);
  const readResult = (id) => JSON.parse(cockpitDb().prepare("SELECT result_json FROM cockpit_jobs WHERE id=?").get(id).result_json);
  const originalA = readResult(a), originalB = readResult(b);
  const writePolicy = (id, value) => { const result = readResult(id); result.comfyMemoryPolicy = value; cockpitDb().prepare("UPDATE cockpit_jobs SET result_json=? WHERE id=?").run(JSON.stringify(result), id); };
  try {
    assert.equal(readTrainingEvaluation(TRAINING_ID).coverage.controlledStrengthPairs, 1);
    const changed = [
      policy({ argv: "--listen 127.0.0.1 --port 8189 --gpu-only" }),
      policy({ id: "d0", argv: "--lowvram --disable-pinned-memory --disable-dynamic-vram --reserve-vram 3" }),
      policy({ id: "d0" }), policy({ source: "unreadable" }), policy({ source: "guessed" }),
      null, {}, policy({ id: "unknown" }), policy({ argv: null }), policy({ detail: "unverified" }),
      policy({ observedAt: "unreadable" }), policy({ observedAt: null }),
      policy({ argv: "--gpu-only\n--cpu" }), policy({ futureFlag: true }),
      Object.fromEntries(Object.entries(policy()).filter(([key]) => key !== "observedAt")),
    ];
    for (const value of changed) {
      writePolicy(b, value);
      assert.equal(readTrainingEvaluation(TRAINING_ID).coverage.controlledStrengthPairs, 0, JSON.stringify(value));
    }
    for (const value of [null, {}, policy({ id: "unknown" }), policy({ source: "unreadable" }), policy({ futureFlag: true })]) {
      writePolicy(a, value); writePolicy(b, value);
      assert.equal(readTrainingEvaluation(TRAINING_ID).coverage.controlledStrengthPairs, 0, "equal invalid policies never establish execution equality");
    }
    writePolicy(a, originalA.comfyMemoryPolicy); writePolicy(b, originalB.comfyMemoryPolicy);
    assert.equal(readTrainingEvaluation(TRAINING_ID).coverage.controlledStrengthPairs, 1);
  } finally {
    cockpitDb().prepare("UPDATE cockpit_jobs SET result_json=? WHERE id=?").run(JSON.stringify(originalA), a);
    cockpitDb().prepare("UPDATE cockpit_jobs SET result_json=? WHERE id=?").run(JSON.stringify(originalB), b);
    run.previewPlan.cells = originalCells;
  }
});
