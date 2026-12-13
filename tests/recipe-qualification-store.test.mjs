import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { test } from "node:test";

import {
  QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST,
  QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID,
  QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_REVISION,
  QWEN_IMAGE_EDIT_2511_FULL_SOURCE_GRAPH_SHA256,
  QWEN_IMAGE_EDIT_2511_FULL_SOURCE_SHA256,
} from "@/lib/comfy/qwen-image-edit-2511-official-full";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { executionMemoryEventKey } from "@/lib/receipts/execution-memory";
import { executionMemoryFixture } from "./execution-memory-fixtures.mjs";
import {
  createRecipeQualificationRecord,
} from "@/lib/qualification/recipe-qualification-record";
import {
  appendRecipeQualificationRecordIdempotent,
  insertRecipeQualificationRecordWithinTransaction,
  listRecipeQualificationRecordsFromDb,
  readRecipeQualificationRecordFromDb,
  RecipeQualificationStoreError,
} from "@/lib/qualification/recipe-qualification-store";
import { cockpitDb } from "@/lib/server/sqlite";

const SOURCE_SHA256 = "c".repeat(64);
const PROMPT = "Preserve identity. Show the same person in side profile.";
const PROMPT_SHA256 = createHash("sha256").update(PROMPT).digest("hex");
const SETTINGS = Object.freeze({
  exactPromptSha256: PROMPT_SHA256,
  outputRole: "generated-image",
  seed: 424242,
});
const SCOPE = Object.freeze({
  exactPromptSha256: PROMPT_SHA256,
  seed: 424242,
  sourceArtifactSha256: SOURCE_SHA256,
});
const REQUIRED_INPUTS = Object.freeze([
  Object.freeze({
    role: "source-image",
    mediaKind: "image",
    cardinality: "one",
    slotId: "referenceImage",
  }),
]);

const digest = (value) => createHash("sha256").update(value).digest("hex");

function appendInIndependentProcess(record) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [
      "--experimental-strip-types",
      "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
      "--disable-warning=ExperimentalWarning",
      "--conditions",
      "react-server",
      "--import",
      "./tests/setup.mjs",
      "--input-type=module",
      "--eval",
      `const { appendRecipeQualificationRecordIdempotent } = await import(
         '@/lib/qualification/recipe-qualification-store'
       );
       const result = appendRecipeQualificationRecordIdempotent(
         JSON.parse(process.env.ZB_QUALIFICATION_RECORD)
       );
       process.stdout.write(JSON.stringify({
         inserted: result.inserted,
         qualificationId: result.record.qualificationId,
       }));`,
    ], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        ZB_QUALIFICATION_RECORD: JSON.stringify(record),
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.once("error", reject);
    child.once("close", (code) => {
      if (code !== 0) {
        reject(new Error(stderr || stdout || `append child exited ${code}`));
        return;
      }
      try {
        resolve(JSON.parse(stdout));
      } catch (error) {
        reject(new Error(`append child returned invalid JSON: ${stdout}`, {
          cause: error,
        }));
      }
    });
  });
}

function event(db, {
  runId,
  key,
  link,
  state = "present",
  payload,
  eventId = digest(`${runId}:${key}`),
}) {
  const payloadSha256 = stableJsonSha256(payload);
  db.prepare(
    `INSERT INTO generation_receipt_events (
       schema_version, event_id, event_key, run_id, evidence_epoch,
       link, state, payload_sha256, payload_json, recorded_at
     ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    eventId,
    key,
    runId,
    "qualification-store-fixture-v1",
    link,
    state,
    payloadSha256,
    JSON.stringify(payload),
    "2026-07-15T16:00:00.000Z",
  );
  return { eventId, payloadSha256 };
}

function seedRun(db, runId, outputSha256, raster = null) {
  db.prepare(
    `INSERT INTO cockpit_jobs (
       id, kind, job_class, status, project_id, resource_type, resource_id,
       shot_id, stage, payload_json, result_json, created_at, updated_at,
       started_at, finished_at
     ) VALUES (?, 'workflow-package', 'gpu', 'admitting', '__library__',
       'character-side-profile', 'bandwidth', NULL, NULL, '{}', '{}', ?, ?, ?, ?)`,
  ).run(
    runId,
    "2026-07-15T15:59:00.000Z",
    "2026-07-15T16:01:00.000Z",
    "2026-07-15T15:59:30.000Z",
    "2026-07-15T16:01:00.000Z",
  );
  db.prepare(
    "UPDATE cockpit_jobs SET status = 'succeeded' WHERE id = ?",
  ).run(runId);
  const intent = event(db, {
    runId,
    key: "intent",
    link: "intent",
    payload: {
      contractVersion: 1,
      rawIntent: { runDiscipline: "experiment" },
    },
  });
  const workflowPackage = event(db, {
    runId,
    key: "workflow-package",
    link: "workflow-package",
    payload: {
      contractVersion: 1,
      packageId: QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID,
      revisionId: QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_REVISION,
      rawSourceSha256: QWEN_IMAGE_EDIT_2511_FULL_SOURCE_SHA256,
      sourceGraphSha256: QWEN_IMAGE_EDIT_2511_FULL_SOURCE_GRAPH_SHA256,
      modelManifest: QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST,
      declaredArtifacts: [
        {
          id: "source-image",
          direction: "input",
          mediaKind: "image",
          cardinality: "one",
          slotId: "referenceImage",
        },
        {
          id: "generated-image",
          direction: "output",
          mediaKind: "image",
          cardinality: "one",
        },
      ],
      resource: {
        sourceSnapshot: {
          candidate: {
            recipe: { id: "character-side-profile", version: "1" },
          },
        },
      },
    },
  });
  const declaredBindings = event(db, {
    runId,
    key: "declared-bindings",
    link: "declared-bindings",
    payload: {
      contractVersion: 1,
      slots: [
        { name: "prompt", path: ["8", "inputs", "prompt"], expected: PROMPT },
        { name: "seed", path: ["13", "inputs", "seed"], expected: 424242 },
        ...(raster ? [
          { name: "width", path: ["12", "inputs", "width"], expected: raster.width },
          { name: "height", path: ["12", "inputs", "height"], expected: raster.height },
        ] : []),
      ],
    },
  });
  event(db, {
    runId,
    key: "input-source",
    link: "input-artifact",
    payload: {
      contractVersion: 2,
      role: "source-image",
      ordinal: 0,
      mediaKind: "image",
      sha256: SOURCE_SHA256,
      byteLength: 123,
      locator: { filename: "source.png", subfolder: runId, type: "input" },
    },
  });
  const graphSha256 = digest(`${runId}:graph`);
  const submittedGraph = event(db, {
    runId,
    key: "submitted",
    link: "submitted-graph",
    payload: { contractVersion: 1, graph: {}, graphSha256, promptId: runId },
  });
  const executedGraph = event(db, {
    runId,
    key: "executed",
    link: "executed-graph",
    payload: { contractVersion: 1, graph: {}, graphSha256, promptId: runId },
  });
  const outputArtifact = event(db, {
    runId,
    key: "output",
    link: "output-artifact",
    payload: {
      contractVersion: 2,
      role: "generated-image",
      ordinal: 0,
      mediaKind: "image",
      sha256: outputSha256,
      byteLength: 456,
      locator: { filename: "side.png", subfolder: runId, type: "output" },
    },
  });
  const humanVerdict = event(db, {
    runId,
    key: "human-verdict",
    link: "human-verdict",
    payload: {
      contractVersion: 1,
      artifactSha256: outputSha256,
      verdict: "pass",
      disposition: "approved",
    },
  });
  return {
    runId,
    intentEventId: intent.eventId,
    workflowPackageEventId: workflowPackage.eventId,
    declaredBindingsEventId: declaredBindings.eventId,
    submittedGraphEventId: submittedGraph.eventId,
    executedGraphEventId: executedGraph.eventId,
    outputArtifactEventId: outputArtifact.eventId,
    outputArtifactSha256: outputSha256,
    measurementsEventId: null,
    measurementSetSha256: null,
    instrumentManifestSha256: null,
    humanVerdictEventId: humanVerdict.eventId,
    humanVerdictPayloadSha256: humanVerdict.payloadSha256,
    verdict: "pass",
    disposition: "approved",
  };
}

function qualification(runs, overrides = {}) {
  return createRecipeQualificationRecord({
    scope: {
      id: "character-side-profile-exact-fixture",
      statement: "The exact Side Recipe is approved only for this source, prompt, and seed.",
      constraints: SCOPE,
      constraintsSha256: stableJsonSha256(SCOPE),
      limitations: [
        "Does not qualify another character, source, prompt, seed, package, graph, or model manifest.",
      ],
    },
    evidenceEpoch: "qualification-store-fixture-v1",
    recipe: { id: "character-side-profile", version: "1" },
    workflowPackage: {
      artifactId: QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID,
      revisionId: QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_REVISION,
      rawSourceSha256: QWEN_IMAGE_EDIT_2511_FULL_SOURCE_SHA256,
      sourceGraphSha256: QWEN_IMAGE_EDIT_2511_FULL_SOURCE_GRAPH_SHA256,
    },
    modelManifest: QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST,
    declaredSettings: {
      snapshot: SETTINGS,
      snapshotSha256: stableJsonSha256(SETTINGS),
    },
    requiredInputs: REQUIRED_INPUTS,
    promptAuthorship: "guided",
    evidenceCriteria: [
      {
        id: "artifact-human-review",
        version: "1",
        statement: "Every output has an artifact-bound pass/approved Human Verdict.",
      },
      {
        id: "submitted-executed-parity",
        version: "1",
        statement: "Every Run has identical submitted and executed graph evidence.",
      },
    ],
    qualifyingRuns: runs,
    issuedBy: "fixture-producer",
    issuedAt: "2026-07-15T16:02:00.000Z",
    ...overrides,
  });
}

test("persists only receipt-authoritative immutable Qualification Records", () => {
  const db = cockpitDb();
  const runs = [
    seedRun(db, "11111111-1111-4111-8111-111111111111", "1".repeat(64)),
    seedRun(db, "22222222-2222-4222-8222-222222222222", "2".repeat(64)),
  ];
  const record = qualification(runs);
  const persisted = insertRecipeQualificationRecordWithinTransaction(db, record);

  assert.deepEqual(persisted, record);
  assert.deepEqual(
    readRecipeQualificationRecordFromDb(db, record.qualificationId),
    record,
  );
  assert.deepEqual(
    listRecipeQualificationRecordsFromDb(db, "character-side-profile", "1"),
    [record],
  );
  assert.deepEqual(
    insertRecipeQualificationRecordWithinTransaction(db, record),
    record,
  );
  assert.throws(
    () => db.prepare(
      "UPDATE recipe_qualification_records SET issued_by = 'forged' WHERE qualification_id = ?",
    ).run(record.qualificationId),
    /immutable/,
  );
  assert.throws(
    () => db.prepare(
      "DELETE FROM recipe_qualification_records WHERE qualification_id = ?",
    ).run(record.qualificationId),
    /immutable/,
  );
});

test("rejects syntactically valid promotion evidence that is not receipt-authoritative", () => {
  const db = cockpitDb();
  const run = seedRun(
    db,
    "33333333-3333-4333-8333-333333333333",
    "3".repeat(64),
  );
  const forged = qualification([
    { ...run, outputArtifactEventId: "f".repeat(64) },
  ], { issuedAt: "2026-07-15T16:03:00.000Z" });
  assert.throws(
    () => insertRecipeQualificationRecordWithinTransaction(db, forged),
    RecipeQualificationStoreError,
  );
  assert.equal(
    readRecipeQualificationRecordFromDb(db, forged.qualificationId),
    null,
  );
});

test("qualification evidence is bound to the exact declared raster", () => {
  const db = cockpitDb();
  const exactRaster = { width: 1536, height: 864 };
  const settings = { ...SETTINGS, height: 864, width: 1536 };
  const scope = { ...SCOPE, height: 864, width: 1536 };
  const exactRun = seedRun(
    db,
    "44444444-4444-4444-8444-444444444444",
    "4".repeat(64),
    exactRaster,
  );
  const exact = qualification([exactRun], {
    scope: {
      id: "character-side-profile-exact-raster-fixture",
      statement: "The exact Recipe is approved only for this source, prompt, seed, and raster.",
      constraints: scope,
      constraintsSha256: stableJsonSha256(scope),
      limitations: ["No transfer outside this exact raster."],
    },
    declaredSettings: {
      snapshot: settings,
      snapshotSha256: stableJsonSha256(settings),
    },
    issuedAt: "2026-07-15T16:04:00.000Z",
  });
  assert.deepEqual(
    insertRecipeQualificationRecordWithinTransaction(db, exact),
    exact,
  );

  const driftedRun = seedRun(
    db,
    "55555555-5555-4555-8555-555555555555",
    "5".repeat(64),
    { width: 1024, height: 576 },
  );
  const drifted = qualification([driftedRun], {
    scope: {
      ...exact.scope,
      id: "character-side-profile-drifted-raster-fixture",
    },
    declaredSettings: exact.declaredSettings,
    issuedAt: "2026-07-15T16:05:00.000Z",
  });
  assert.throws(
    () => insertRecipeQualificationRecordWithinTransaction(db, drifted),
    /width drifted from declared settings/,
  );
});

test("one qualifying Run cannot belong to two Qualification Records", () => {
  const db = cockpitDb();
  const run = seedRun(
    db,
    "66666666-6666-4666-8666-666666666666",
    "6".repeat(64),
  );
  const first = qualification([run], {
    issuedAt: "2026-07-15T16:06:00.000Z",
  });
  const overlapping = qualification([run], {
    issuedAt: "2026-07-15T16:07:00.000Z",
  });

  insertRecipeQualificationRecordWithinTransaction(db, first);
  assert.throws(
    () => insertRecipeQualificationRecordWithinTransaction(db, overlapping),
    /qualifying Run.*one Recipe Qualification Record/i,
  );
  assert.deepEqual(
    readRecipeQualificationRecordFromDb(db, first.qualificationId),
    first,
  );
  assert.equal(
    readRecipeQualificationRecordFromDb(db, overlapping.qualificationId),
    null,
  );
});

test("idempotent append returns the original Record for a semantic retry", () => {
  const db = cockpitDb();
  const run = seedRun(
    db,
    "77777777-7777-4777-8777-777777777777",
    "7".repeat(64),
  );
  const first = qualification([run], {
    issuedAt: "2026-07-15T16:08:00.000Z",
  });
  const retry = qualification([run], {
    issuedAt: "2026-07-15T16:09:00.000Z",
  });

  assert.deepEqual(
    appendRecipeQualificationRecordIdempotent(first),
    { record: first, inserted: true },
  );
  assert.deepEqual(
    appendRecipeQualificationRecordIdempotent(retry),
    { record: first, inserted: false },
  );
  assert.equal(
    readRecipeQualificationRecordFromDb(db, retry.qualificationId),
    null,
  );
});

test("concurrent semantic retries claim a qualifying Run exactly once", async () => {
  const db = cockpitDb();
  const run = seedRun(
    db,
    "88888888-8888-4888-8888-888888888888",
    "8".repeat(64),
  );
  const attempts = [
    qualification([run], { issuedAt: "2026-07-15T16:10:00.000Z" }),
    qualification([run], { issuedAt: "2026-07-15T16:11:00.000Z" }),
  ];

  const results = await Promise.all(attempts.map(appendInIndependentProcess));
  assert.deepEqual(
    results.map(({ inserted }) => inserted).sort(),
    [false, true],
  );
  assert.equal(results[0].qualificationId, results[1].qualificationId);

  const persisted = attempts.filter((attempt) =>
    readRecipeQualificationRecordFromDb(db, attempt.qualificationId));
  assert.equal(persisted.length, 1);
  assert.equal(persisted[0].qualificationId, results[0].qualificationId);
});


for (const outputMeasured of [false, true]) test(`atomic qualification keeps execution memory separate from output measurements (${outputMeasured})`, () => {
  const db = cockpitDb();
  const runId = outputMeasured ? "a8800000-0000-4000-8000-000000000001" : "a8800000-0000-4000-8000-000000000002";
  const run = seedRun(db, runId, "a".repeat(64));
  const payload = executionMemoryFixture(runId, runId, digest(`${runId}:graph`));
  event(db, { runId, key: executionMemoryEventKey(payload), link: "measurements", payload });
  if (outputMeasured) event(db, { runId, key: "measurements:output", link: "measurements", payload: {
    contractVersion: 1, artifactSha256: "a".repeat(64), measurements: [],
  } });
  const record = qualification([run]);
  if (outputMeasured) {
    assert.throws(() => insertRecipeQualificationRecordWithinTransaction(db, record), /omits available Measurement evidence/);
    assert.equal(readRecipeQualificationRecordFromDb(db, record.qualificationId), null);
  } else {
    const persisted = insertRecipeQualificationRecordWithinTransaction(db, record);
    assert.deepEqual(persisted, record);
    assert.equal(persisted.qualifyingRuns[0].measurementsEventId, null);
  }
});

for (const corruption of ["semantic-key", "prompt", "graph"]) test(`atomic qualification refuses malformed or foreign execution-memory evidence (${corruption})`, () => {
  const db = cockpitDb();
  const runId = `a881000${["semantic-key", "prompt", "graph"].indexOf(corruption)}-0000-4000-8000-000000000001`;
  const run = seedRun(db, runId, "b".repeat(64));
  const payload = executionMemoryFixture(runId, corruption === "prompt" ? "another-prompt" : runId,
    corruption === "graph" ? "f".repeat(64) : digest(`${runId}:graph`));
  const key = corruption === "semantic-key" ? "measurements:execution-memory:v1:" + "0".repeat(64) : executionMemoryEventKey(payload);
  event(db, { runId, key, link: "measurements", payload });
  const record = qualification([run]);
  assert.throws(() => insertRecipeQualificationRecordWithinTransaction(db, record), /event identity|memory identity/);
  assert.equal(readRecipeQualificationRecordFromDb(db, record.qualificationId), null);
});


function insertQualificationDirectly(db, qualification) {
  return db.prepare(`INSERT INTO recipe_qualification_records (
    schema_version, qualification_id, qualification_sha256,
    policy_id, policy_version, scope_id, scope_constraints_sha256,
    evidence_epoch, recipe_id, recipe_version, workflow_package_revision,
    model_manifest_sha256, declared_settings_sha256, prompt_authorship, issued_by, issued_at, record_json
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    qualification.version, qualification.qualificationId, qualification.qualificationSha256,
    qualification.policy.id, qualification.policy.version, qualification.scope.id, qualification.scope.constraintsSha256,
    qualification.evidenceEpoch, qualification.recipe.id, qualification.recipe.version, qualification.workflowPackage.revisionId,
    qualification.modelManifest.manifestSha256, qualification.declaredSettings.snapshotSha256,
    qualification.promptAuthorship, qualification.issuedBy, qualification.issuedAt, JSON.stringify(qualification),
  );
}

for (const scenario of ["memory", "output", "malformed", "foreign-prompt", "foreign-graph"]) test(`direct qualification INSERT keeps the output-measurement guard with ${scenario} evidence`, () => {
  const db = cockpitDb();
  const runId = `a882000${["memory", "output", "malformed", "foreign-prompt", "foreign-graph"].indexOf(scenario)}-0000-4000-8000-000000000001`;
  const run = seedRun(db, runId, "c".repeat(64));
  const payload = executionMemoryFixture(runId, scenario === "foreign-prompt" ? "another-prompt" : runId,
    scenario === "foreign-graph" ? "f".repeat(64) : digest(`${runId}:graph`));
  if (scenario === "output") event(db, { runId, key: "measurements:output", link: "measurements", payload: {
    contractVersion: 1, artifactSha256: "c".repeat(64), measurements: [],
  } });
  else event(db, { runId, key: scenario === "malformed" ? "measurements:execution-memory:v1:" + "0".repeat(64) : executionMemoryEventKey(payload), link: "measurements", payload });
  const record = qualification([run]);
  if (scenario === "memory") {
    insertQualificationDirectly(db, record);
    assert.deepEqual(readRecipeQualificationRecordFromDb(db, record.qualificationId), record);
  } else {
    assert.throws(() => insertQualificationDirectly(db, record), /malformed or unreceipted/);
    assert.equal(readRecipeQualificationRecordFromDb(db, record.qualificationId), null);
  }
});

// Parity is a private comparison of five takes, never an output measurement or
// an exemption from the existing recipe readiness/SQL measurement guards.
test('a structurally valid Prism intake cannot replace output measurement authority on an unrelated qualifying Run',async()=>{
  const {verdicts}=await import('./fixtures/prism-exact-verdicts.mjs');
  const {parseExactPrismConfiguration,exactPrismScopeSummary,assertPrismParityMeasurementPayload}=await import('@/lib/lab/prism-exact-configuration');
  const db=cockpitDb(),runId='a8830000-0000-4000-8000-000000000001',outputSha='e'.repeat(64);
  const run=seedRun(db,runId,outputSha),v=structuredClone(verdicts['t2v-adapter']);v.runs.observe.runId=runId;
  const content=JSON.stringify(v),sourceSha=digest(content),key='measurements:prism-parity:v1:'+sourceSha;
  const payload={contractVersion:1,artifactSha256:outputSha,measurements:[{instrument:{id:'prism-parity-receipt-verifier',version:'1'},name:'exactPrismParity',value:{version:1,lane:'t2v-adapter',source:{encoding:'utf8',content,sha256:sourceSha,byteLength:Buffer.byteLength(content)},scope:exactPrismScopeSummary(parseExactPrismConfiguration(v.runs.observe.configuration,'t2v-adapter')),receipts:['twin','observe','arm','breaktest','repeat'].map(role=>({role,runId:v.runs[role].runId,events:[{eventId:'a'.repeat(64),payloadSha256:'b'.repeat(64)}],output:{sha256:outputSha,byteLength:123}}))},visibilityLimits:{scope:'exact test configuration'}}]};
  assert.doesNotThrow(()=>assertPrismParityMeasurementPayload(payload,runId,key),'the guard is reached with structurally valid new evidence');
  event(db,{runId,key,link:'measurements',payload});const record=qualification([run]);
  assert.throws(()=>insertRecipeQualificationRecordWithinTransaction(db,record),/omits available Measurement evidence/);
  assert.throws(()=>insertQualificationDirectly(db,record),/malformed or unreceipted/);
  assert.equal(readRecipeQualificationRecordFromDb(db,record.qualificationId),null);
});


// Simulate the prior INSERT gate for TS-owner isolation; all other real SQL
// readiness guards stay active. The new TS guard must refuse before insertion.
function oldAttentionInsertGate(db,work) {
  const name="recipe_qualification_records_validate_insert";
  const sql=db.prepare("SELECT sql FROM sqlite_master WHERE type='trigger' AND name=?").get(name).sql;
  const old=sql.replace("AND receipt.event_key NOT LIKE 'measurements:prism-attention:%'","");
  assert.notEqual(old,sql,"the fixture must remove only the newly added SQL family exclusion");
  db.exec(`DROP TRIGGER ${name}; ${old}`);
  try { return work(); } finally { db.exec(`DROP TRIGGER ${name}; ${sql}`); }
}

// Direct SQL can contain forged payloads. The attention family must never be
// selected as output measurements, even if it carries matching legacy fields.
for (const key of ["measurements:prism-attention:v1:stage1", "measurements:prism-attention:v99:stage2"]) {
  for (const writer of ["TS", "direct SQL"]) test(`${writer} rejects reserved attention as explicit output measurements (${key})`, () => {
    const db = cockpitDb();
    const n = key.includes(":v99:") ? 1 : 0;
    const runId = `a88400${n}${writer === "TS" ? 0 : 1}-0000-4000-8000-000000000001`;
    const run = seedRun(db, runId, "e".repeat(64));
    const measurementSetSha256 = "a".repeat(64), instrumentManifestSha256 = "b".repeat(64);
    const row = event(db, {runId,key,link:"measurements",payload:{contractVersion:1,measurementSetSha256,instrumentManifestSha256}});
    const record = qualification([{...run,measurementsEventId:row.eventId,measurementSetSha256,instrumentManifestSha256}]);
    if (writer === "TS") oldAttentionInsertGate(db,()=>assert.throws(()=>insertRecipeQualificationRecordWithinTransaction(db,record), /Attention|attention|descriptor/));
    else assert.throws(()=>insertQualificationDirectly(db,record), /malformed or unreceipted/);
    assert.equal(readRecipeQualificationRecordFromDb(db,record.qualificationId),null);
  });
}
for (const state of ["present", "failed", "not-run", "missing", "not-applicable"]) test(`reserved malformed attention cannot be silently omitted in state ${state}`, () => {
  const db = cockpitDb(), i = ["present", "failed", "not-run", "missing", "not-applicable"].indexOf(state);
  const runId = `a885000${i}-0000-4000-8000-000000000001`, run = seedRun(db,runId,"f".repeat(64));
  event(db,{runId,key:"measurements:prism-attention:v99:stage1",link:"measurements",state,payload:{contractVersion:1}});
  const record=qualification([run]);
  assert.throws(()=>insertRecipeQualificationRecordWithinTransaction(db,record));
  assert.throws(()=>insertQualificationDirectly(db,record),/malformed or unreceipted/);
  assert.equal(readRecipeQualificationRecordFromDb(db,record.qualificationId),null);
});

for (const writer of ["TS", "direct SQL"]) test(`${writer} still accepts ordinary output measurement evidence`, () => {
  const db=cockpitDb(),runId=`a886000${writer === "TS" ? 0 : 1}-0000-4000-8000-000000000001`,run=seedRun(db,runId,"d".repeat(64));
  const measurementSetSha256="a".repeat(64),instrumentManifestSha256="b".repeat(64);
  const row=event(db,{runId,key:"measurements:ordinary-output",link:"measurements",payload:{contractVersion:1,measurementSetSha256,instrumentManifestSha256}});
  const record=qualification([{...run,measurementsEventId:row.eventId,measurementSetSha256,instrumentManifestSha256}]);
  if(writer === "TS")insertRecipeQualificationRecordWithinTransaction(db,record);else insertQualificationDirectly(db,record);
  assert.deepEqual(readRecipeQualificationRecordFromDb(db,record.qualificationId),record);
});

test("a cached schema3004 connection refreshes its attention INSERT guard without rewriting receipt bytes", () => {
  const db=cockpitDb(),runId="a8870000-0000-4000-8000-000000000001",run=seedRun(db,runId,"d".repeat(64));
  const measurementSetSha256="a".repeat(64),instrumentManifestSha256="b".repeat(64);
  const row=event(db,{runId,key:"measurements:prism-attention:v1:stage1",link:"measurements",payload:{contractVersion:1,measurementSetSha256,instrumentManifestSha256}});
  const record=qualification([{...run,measurementsEventId:row.eventId,measurementSetSha256,instrumentManifestSha256}]);
  const before=db.prepare("SELECT * FROM generation_receipt_events WHERE run_id=? ORDER BY sequence").all(runId);
  oldAttentionInsertGate(db,()=>{
    globalThis.__zerobandwidthCockpitSqliteSchemaRevision=2026093004;
    assert.equal(cockpitDb(),db,"HMR retains the exact connection");
    assert.throws(()=>insertQualificationDirectly(db,record),/malformed or unreceipted/);
  });
  assert.deepEqual(db.prepare("SELECT * FROM generation_receipt_events WHERE run_id=? ORDER BY sequence").all(runId),before);
  assert.equal(readRecipeQualificationRecordFromDb(db,record.qualificationId),null);
});
