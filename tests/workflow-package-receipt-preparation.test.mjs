import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "workflow-package-receipt-"));
const templatesRoot = path.join(tmp, "templates");
process.env.COCKPIT_DB_PATH = path.join(tmp, "cockpit.db");
await fs.mkdir(templatesRoot, { recursive: true });

const { cockpitDb } = await import("@/lib/server/sqlite");
const {
  compileWorkflowPackage,
} = await import("@/lib/comfy/workflow-package-server");
const { WORKFLOW_CATALOG_MANIFEST } = await import(
  "@/lib/comfy/workflow-catalog-manifest"
);
const {
  sha256Hex,
  stableJsonSha256,
} = await import("@/lib/comfy/template-parity");
const { planWorkflowPackageRunInputLocator } = await import(
  "@/lib/comfy/workflow-package-run-input-plan"
);
const preparation = await import("@/lib/receipts/workflow-package");
const runtime = await import("@/lib/receipts/workflow-package-runtime");
const {
  readGenerationReceipt,
  readGenerationReceiptRunAuthority,
} = await import("@/lib/receipts/read");
const receiptTypes = await import("@/lib/receipts/types");

const db = cockpitDb();
const EPOCH = "workflow-package-preparation-v1:test";
const AT = "2026-07-13T23:00:00.000Z";
const RAW =
  '{"node":{"class_type":"TestNode","inputs":{"prompt":"template prompt","seed":7,"source":"template-source.png","reference":"template-reference.png"}}}\n';
const RAW_SHA256 = sha256Hex(RAW);
const MANIFEST_ENTRY = {
  id: "test-package",
  displayName: "Test package",
  relativePath: "test-package.json",
  expectedRawSha256: RAW_SHA256,
  provenanceClass: "canonical",
  format: "api",
  operationalStatus: "sovereign",
  artifactRole: "execution",
  declaredSlots: [
    {
      id: "prompt",
      label: "Prompt",
      path: ["node", "inputs", "prompt"],
      valueKind: "text",
      description: "Exact bound prompt text.",
    },
    {
      id: "seed",
      label: "Seed",
      path: ["node", "inputs", "seed"],
      valueKind: "integer",
      description: "Exact integer seed.",
    },
    {
      id: "sourceImage",
      label: "Source image",
      path: ["node", "inputs", "source"],
      valueKind: "text",
      description: "Exact source input selector.",
    },
    {
      id: "referenceImage",
      label: "Reference image",
      path: ["node", "inputs", "reference"],
      valueKind: "text",
      description: "Exact reference input selector.",
    },
  ],
  declaredArtifacts: [
    {
      id: "source-image",
      direction: "input",
      mediaKind: "image",
      cardinality: "one",
      slotId: "sourceImage",
      description: "Exact source image consumed by the package.",
    },
    {
      id: "reference-image",
      direction: "input",
      mediaKind: "image",
      cardinality: "one",
      slotId: "referenceImage",
      description: "One caller-bound reference image consumed by the graph.",
    },
    {
      id: "generated-video",
      direction: "output",
      mediaKind: "video",
      cardinality: "one",
      description: "Generated candidate video emitted by the package.",
    },
  ],
  sourceProvenance: {
    label: "Receipt preparation test fixture",
    verification: "repository-pinned",
    upstreamUrl: null,
    upstreamRevision: null,
  },
  publicationTarget: null,
};
const SINGLE_INPUT_MANIFEST_ENTRY = {
  ...MANIFEST_ENTRY,
  id: "single-input-test-package",
  displayName: "Single-input test package",
  declaredArtifacts: [
    MANIFEST_ENTRY.declaredArtifacts[0],
    MANIFEST_ENTRY.declaredArtifacts[2],
  ],
};

await fs.writeFile(path.join(templatesRoot, MANIFEST_ENTRY.relativePath), RAW);

after(async () => {
  delete process.env.COCKPIT_DB_PATH;
  await fs.rm(tmp, { recursive: true, force: true });
});

function insertRun(runId) {
  db.prepare(
    `INSERT INTO cockpit_jobs (
       id, kind, job_class, status, project_id, shot_id, stage,
       payload_json, result_json, created_at, updated_at
     ) VALUES (?, 'render-stage', 'gpu', 'failed', 'package-receipt-project', ?, 'clip',
               '{}', '{}', ?, ?)`,
  ).run(runId, `${runId}-shot`, AT, AT);
}

function resourceFixture(runId, sourceSnapshot = {
  id: `item-${runId}`,
  name: "Exact source item",
  priorImage: { filename: "prior.png", subfolder: "item-library/prior", type: "output" },
}) {
  return {
    type: "item",
    id: `item-${runId}`,
    sourceSnapshot,
    sourceSha256: stableJsonSha256(sourceSnapshot),
  };
}

function insertWorkflowPackageRun(runId, resource) {
  db.prepare(
    `INSERT INTO cockpit_jobs (
       id, kind, job_class, status, project_id, resource_type, resource_id,
       shot_id, stage, payload_json, result_json, created_at, updated_at
     ) VALUES (?, 'workflow-package', 'gpu', 'admitting', '__library__', ?, ?,
               NULL, NULL, ?, '{}', ?, ?)`,
  ).run(
    runId,
    resource.type,
    resource.id,
    JSON.stringify({ resource }),
    AT,
    AT,
  );
}

async function compile(
  boundPrompt = "Raw prompt + explicit caller policy.",
  inputSelectors = {
    sourceImage: "frozen-source.png",
    referenceImage: "frozen-reference.png",
  },
) {
  return compileWorkflowPackage(
    {
      artifactId: MANIFEST_ENTRY.id,
      expectedRevisionId: `${MANIFEST_ENTRY.id}@sha256:${RAW_SHA256}`,
      bindings: [
        { slotId: "seed", value: 4242 },
        { slotId: "prompt", value: boundPrompt },
        { slotId: "sourceImage", value: inputSelectors.sourceImage },
        { slotId: "referenceImage", value: inputSelectors.referenceImage },
      ],
    },
    { templatesRoot, manifest: [MANIFEST_ENTRY] },
  );
}

async function compileSingleInput(
  sourceImage = "prepared/source.png",
  boundPrompt = "Raw prompt + explicit caller policy.",
) {
  return compileWorkflowPackage(
    {
      artifactId: SINGLE_INPUT_MANIFEST_ENTRY.id,
      expectedRevisionId:
        `${SINGLE_INPUT_MANIFEST_ENTRY.id}@sha256:${RAW_SHA256}`,
      bindings: [
        { slotId: "seed", value: 4242 },
        { slotId: "prompt", value: boundPrompt },
        { slotId: "sourceImage", value: sourceImage },
        { slotId: "referenceImage", value: "frozen-reference.png" },
      ],
    },
    { templatesRoot, manifest: [SINGLE_INPUT_MANIFEST_ENTRY] },
  );
}

async function compileModelBoundQwen() {
  const qwen = WORKFLOW_CATALOG_MANIFEST.find(
    (entry) => entry.id === "qwen-image-edit-2511-official-full",
  );
  assert.ok(qwen);
  return compileWorkflowPackage(
    {
      artifactId: qwen.id,
      expectedRevisionId: `${qwen.id}@sha256:${qwen.expectedRawSha256}`,
      bindings: [
        { slotId: "referenceImage", value: "run-source.png" },
        { slotId: "prompt", value: "Preserve the exact subject." },
        { slotId: "seed", value: 424242 },
        { slotId: "outputPrefix", value: "test/model-bound" },
      ],
    },
    { manifest: [{ ...qwen, operationalStatus: "sovereign" }] },
  );
}

function preparedInputArtifact(overrides = {}) {
  return {
    role: "source-image",
    mediaKind: "image",
    cardinality: "one",
    slotId: "sourceImage",
    artifact: {
      sha256: "a".repeat(64),
      byteLength: 321,
      locator: {
        filename: "source.png",
        subfolder: "prepared",
        type: "input",
      },
    },
    ...overrides,
  };
}

function preparedInputBundle(runId) {
  const source = planWorkflowPackageRunInputLocator({
    runId,
    role: "source-image",
    ordinal: 0,
    sha256: "a".repeat(64),
    extension: "png",
  });
  const reference = planWorkflowPackageRunInputLocator({
    runId,
    role: "reference-image",
    ordinal: 0,
    sha256: "b".repeat(64),
    extension: "jpg",
  });
  return {
    source,
    reference,
    inputSelectors: {
      sourceImage: source.selector,
      referenceImage: reference.selector,
    },
    preparedInputArtifacts: [
      {
        role: "source-image",
        mediaKind: "image",
        cardinality: "one",
        slotId: "sourceImage",
        artifact: {
          sha256: source.sha256,
          byteLength: 321,
          locator: source.locator,
        },
      },
      {
        role: "reference-image",
        mediaKind: "image",
        cardinality: "one",
        slotId: "referenceImage",
        artifact: {
          sha256: reference.sha256,
          byteLength: 654,
          locator: reference.locator,
        },
      },
    ],
  };
}

function eventCount(runId) {
  return db.prepare(
    "SELECT COUNT(*) AS count FROM generation_receipt_events WHERE run_id = ?",
  ).get(runId).count;
}

test("preparation atomically records raw intent, exact bindings, package contract, and candidate graph in v1", async () => {
  const runId = "workflow-package-preparation";
  insertRun(runId);
  const boundPrompt = "A dancer crosses the empty stage. Keep the camera locked.";
  const compilation = await compile(boundPrompt);
  const candidateSnapshot = structuredClone(compilation.workflow);
  const rawIntent = {
    prompt: "A dancer crosses the empty stage.",
    seed: 4242,
    promptPolicy: {
      id: "locked-camera-test-policy",
      requestedAddition: "Keep the camera locked.",
    },
  };
  const rawIntentSnapshot = structuredClone(rawIntent);

  const first = preparation.prepareWorkflowPackageGenerationReceipt({
    runId,
    evidenceEpoch: EPOCH,
    rawIntent,
    compilation,
    recordedAt: AT,
  });
  assert.equal(first.insertedCount, 9);
  const replay = preparation.prepareWorkflowPackageGenerationReceipt({
    runId,
    evidenceEpoch: EPOCH,
    rawIntent,
    compilation,
  });
  assert.equal(replay.insertedCount, 0);

  const receipt = readGenerationReceipt(runId);
  assert.equal(receipt.status, "available");
  assert.equal(receiptTypes.GENERATION_RECEIPT_SCHEMA_VERSION, 1);
  assert.equal(receiptTypes.GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION, 1);
  assert.deepEqual(receiptTypes.GENERATION_RECEIPT_LINKS, [
    "intent",
    "workflow-package",
    "declared-bindings",
    "submitted-graph",
    "executed-graph",
    "input-artifact",
    "output-artifact",
    "measurements",
    "human-verdict",
  ]);
  assert.equal(receipt.history.length, 9);
  assert.ok(receipt.history.every((event) => event.schemaVersion === 1));
  assert.ok(receipt.history.every((event) => event.eventKey === `initial:${event.link}`));
  assert.deepEqual(receipt.links.intent.latestEvent.payload, {
    contractVersion: 1,
    rawIntent: rawIntentSnapshot,
  });

  const packageEvidence = receipt.links["workflow-package"].latestEvent.payload;
  assert.equal(packageEvidence.contractVersion, 1);
  assert.equal(packageEvidence.packageId, MANIFEST_ENTRY.id);
  assert.equal(
    packageEvidence.revisionId,
    `${MANIFEST_ENTRY.id}@sha256:${RAW_SHA256}`,
  );
  assert.equal(packageEvidence.rawSourceSha256, RAW_SHA256);
  assert.equal(packageEvidence.sourceGraphSha256, stableJsonSha256(JSON.parse(RAW)));
  assert.deepEqual(packageEvidence.declaredArtifacts, MANIFEST_ENTRY.declaredArtifacts);
  assert.equal(Object.hasOwn(packageEvidence, "modelManifest"), false);
  assert.deepEqual(
    packageEvidence.declaredArtifacts.map(({ id, direction, cardinality }) => ({
      id,
      direction,
      cardinality,
    })),
    [
      { id: "source-image", direction: "input", cardinality: "one" },
      { id: "reference-image", direction: "input", cardinality: "one" },
      { id: "generated-video", direction: "output", cardinality: "one" },
    ],
  );

  const bindings = receipt.links["declared-bindings"].latestEvent.payload;
  assert.equal(bindings.contractVersion, 1);
  assert.deepEqual(
    bindings.slots.map(({ name, expected }) => [name, expected]),
    [
      ["prompt", boundPrompt],
      ["seed", 4242],
      ["sourceImage", "frozen-source.png"],
      ["referenceImage", "frozen-reference.png"],
    ],
  );
  assert.notEqual(bindings.slots[0].expected, rawIntentSnapshot.prompt);
  assert.equal(receipt.links["submitted-graph"].state, "not-run");
  const candidate = receipt.links["submitted-graph"].latestEvent.payload;
  assert.equal(candidate.contractVersion, 1);
  assert.equal(candidate.candidateGraphSha256, stableJsonSha256(candidateSnapshot));
  assert.deepEqual(candidate.candidateGraph, candidateSnapshot);
  assert.equal(receipt.links["executed-graph"].state, "not-run");
  assert.equal(receipt.links["input-artifact"].state, "missing");
  assert.deepEqual(receipt.artifacts, { inputs: [], outputs: [] });

  rawIntent.prompt = "A later mutable prompt.";
  rawIntent.promptPolicy.requestedAddition = "A later mutable policy.";
  assert.throws(
    () => preparation.prepareWorkflowPackageGenerationReceipt({
      runId,
      evidenceEpoch: EPOCH,
      rawIntent,
      compilation,
    }),
    /idempotency conflict/i,
  );
  compilation.workflow.node.inputs.prompt = "A later mutable candidate graph.";
  const unchanged = readGenerationReceipt(runId);
  assert.deepEqual(unchanged.links.intent.latestEvent.payload.rawIntent, rawIntentSnapshot);
  assert.deepEqual(
    unchanged.links["submitted-graph"].latestEvent.payload.candidateGraph,
    candidateSnapshot,
  );
  assert.equal(eventCount(runId), 9);
});

test("preparation binds an exact compiler-owned model manifest into initial package evidence", async () => {
  const runId = "workflow-package-model-bound-preparation";
  insertRun(runId);
  const compilation = await compileModelBoundQwen();
  const expectedManifest = structuredClone(compilation.modelManifest);

  preparation.prepareWorkflowPackageGenerationReceipt({
    runId,
    evidenceEpoch: EPOCH,
    rawIntent: { prompt: "Preserve the exact subject." },
    compilation,
    recordedAt: AT,
  });

  const packageEvidence = readGenerationReceipt(runId)
    .links["workflow-package"].latestEvent.payload;
  assert.deepEqual(packageEvidence.modelManifest, expectedManifest);
  assert.deepEqual(Object.keys(packageEvidence).sort(), [
    "contractVersion",
    "declaredArtifacts",
    "modelManifest",
    "packageId",
    "rawSourceSha256",
    "revisionId",
    "sourceGraphSha256",
  ]);

});

test("preparation atomically initializes one exact declared input as a present v2 binding", async () => {
  const runId = "workflow-package-prepared-input";
  insertRun(runId);
  const compilation = await compileSingleInput();
  const preparedInput = preparedInputArtifact();

  const first = preparation.prepareWorkflowPackageGenerationReceipt({
    runId,
    evidenceEpoch: EPOCH,
    rawIntent: { prompt: "Use the exact prepared source." },
    preparedInputArtifact: preparedInput,
    compilation,
    recordedAt: AT,
  });
  assert.equal(first.insertedCount, 9);
  assert.equal(
    preparation.prepareWorkflowPackageGenerationReceipt({
      runId,
      evidenceEpoch: EPOCH,
      rawIntent: { prompt: "Use the exact prepared source." },
      preparedInputArtifact: preparedInput,
      compilation,
    }).insertedCount,
    0,
  );

  const receipt = readGenerationReceipt(runId);
  assert.equal(receipt.history.length, 9);
  assert.equal(receipt.links["input-artifact"].state, "present");
  assert.equal(
    receipt.links["input-artifact"].latestEvent.eventKey,
    "initial:input-artifact",
  );
  assert.deepEqual(receipt.links["input-artifact"].latestEvent.payload, {
    contractVersion: 2,
    bindingId: "input:source-image:0",
    role: "source-image",
    ordinal: 0,
    mediaKind: "image",
    artifactId: `sha256:${"a".repeat(64)}`,
    sha256: "a".repeat(64),
    byteLength: 321,
    locator: {
      filename: "source.png",
      subfolder: "prepared",
      type: "input",
    },
    producer: {
      state: "missing",
      reason: "No producing Run receipt was claimed for this source artifact.",
    },
    derivedFrom: {
      state: "not-applicable",
      reason: "This binding is source evidence introduced into the current Run.",
    },
  });
  assert.equal(receipt.artifacts.inputs.length, 1);
  assert.equal(receipt.artifacts.inputs[0].bindingId, "input:source-image:0");
  assert.equal(receipt.artifacts.inputs[0].state, "present");
  assert.equal(receipt.artifacts.inputs[0].identity.sha256, "a".repeat(64));
  assert.equal(
    runtime.assertWorkflowPackagePreparedCompilation({
      runId,
      evidenceEpoch: EPOCH,
      compilation,
    }).inputs.length,
    1,
  );

  const initialInputEvent = receipt.links["input-artifact"].latestEvent;
  const recorderReplay = runtime.recordWorkflowPackageInputArtifactPresent({
    runId,
    evidenceEpoch: EPOCH,
    role: "source-image",
    mediaKind: "image",
    cardinality: "one",
    artifact: preparedInput.artifact,
  });
  assert.equal(recorderReplay.inserted, false);
  assert.equal(recorderReplay.event.eventId, initialInputEvent.eventId);
  assert.equal(readGenerationReceipt(runId).status, "available");
  assert.equal(eventCount(runId), 9);

  for (const replayPreparedInput of [
    undefined,
    preparedInputArtifact({
      artifact: {
        ...preparedInput.artifact,
        sha256: "b".repeat(64),
      },
    }),
  ]) {
    assert.throws(
      () => preparation.prepareWorkflowPackageGenerationReceipt({
        runId,
        evidenceEpoch: EPOCH,
        rawIntent: { prompt: "Use the exact prepared source." },
        ...(replayPreparedInput === undefined
          ? {}
          : { preparedInputArtifact: replayPreparedInput }),
        compilation,
      }),
      /idempotency conflict/i,
    );
  }
  assert.equal(readGenerationReceipt(runId).status, "available");
  assert.equal(eventCount(runId), 9);

  assert.throws(
    () => runtime.recordWorkflowPackageInputArtifactPresent({
      runId,
      evidenceEpoch: EPOCH,
      role: "source-image",
      mediaKind: "image",
      cardinality: "one",
      artifact: {
        ...preparedInput.artifact,
        sha256: "b".repeat(64),
      },
    }),
    /already receipt-bound|different exact input/i,
  );
  assert.equal(readGenerationReceipt(runId).status, "available");
  assert.equal(eventCount(runId), 9);
});

test("preparation canonically initializes and replays two exact declared input roles", async () => {
  const runId = "00000000-0000-4000-8000-000000000901";
  insertRun(runId);
  const bundle = preparedInputBundle(runId);
  const compilation = await compile(
    "Use both exact prepared sources.",
    bundle.inputSelectors,
  );

  const first = preparation.prepareWorkflowPackageGenerationReceipt({
    runId,
    evidenceEpoch: EPOCH,
    rawIntent: { prompt: "Use both exact prepared sources." },
    preparedInputArtifacts: bundle.preparedInputArtifacts,
    compilation,
    recordedAt: AT,
  });
  assert.equal(first.insertedCount, 10);
  assert.equal(first.events.length, 10);
  const inputEvents = first.events.filter((event) => event.link === "input-artifact");
  assert.deepEqual(
    inputEvents.map((event) => [event.eventKey, event.payload.role]),
    [
      ["initial:input-artifact", "reference-image"],
      ["artifact:input:source-image:0:present", "source-image"],
    ],
  );
  assert.ok(inputEvents.every((event) => /^[a-f0-9]{64}$/.test(event.eventId)));

  const replay = preparation.prepareWorkflowPackageGenerationReceipt({
    runId,
    evidenceEpoch: EPOCH,
    rawIntent: { prompt: "Use both exact prepared sources." },
    preparedInputArtifacts: [...bundle.preparedInputArtifacts].reverse(),
    compilation,
  });
  assert.equal(replay.insertedCount, 0);
  assert.deepEqual(
    replay.events.map((event) => event.eventId),
    first.events.map((event) => event.eventId),
  );

  const receipt = readGenerationReceipt(runId);
  assert.equal(receipt.history.length, 10);
  assert.deepEqual(
    receipt.history.filter((event) => event.link === "input-artifact")
      .map((event) => event.eventId),
    inputEvents.map((event) => event.eventId),
  );
  assert.deepEqual(
    receipt.artifacts.inputs.map((binding) => [
      binding.role,
      binding.ordinal,
      binding.latestEvent.eventKey,
    ]),
    [
      ["reference-image", 0, "initial:input-artifact"],
      ["source-image", 0, "artifact:input:source-image:0:present"],
    ],
  );
});

test("plural preparation rejects missing, extra, duplicate, and simultaneous input contracts before evidence", async (t) => {
  const cases = [
    {
      name: "missing declared role",
      suffix: "902",
      artifacts(bundle) {
        return [bundle.preparedInputArtifacts[0]];
      },
      pattern: /bundle differs|missing declared role/i,
    },
    {
      name: "extra undeclared role",
      suffix: "903",
      artifacts(bundle) {
        return [
          ...bundle.preparedInputArtifacts,
          {
            ...bundle.preparedInputArtifacts[0],
            role: "mask-image",
          },
        ];
      },
      pattern: /prepared input artifact|declared input role/i,
    },
    {
      name: "duplicate role",
      suffix: "904",
      artifacts(bundle) {
        return [
          bundle.preparedInputArtifacts[0],
          bundle.preparedInputArtifacts[0],
        ];
      },
      pattern: /bundle differs|duplicate member role/i,
    },
  ];
  for (const fixture of cases) {
    await t.test(fixture.name, async () => {
      const runId = `00000000-0000-4000-8000-000000000${fixture.suffix}`;
      insertRun(runId);
      const bundle = preparedInputBundle(runId);
      const compilation = await compile("Use exact sources.", bundle.inputSelectors);
      assert.throws(
        () => preparation.prepareWorkflowPackageGenerationReceipt({
          runId,
          evidenceEpoch: EPOCH,
          rawIntent: { prompt: "Use exact sources." },
          preparedInputArtifacts: fixture.artifacts(bundle),
          compilation,
        }),
        fixture.pattern,
      );
      assert.equal(eventCount(runId), 0);
    });
  }

  const simultaneousRunId = "00000000-0000-4000-8000-000000000905";
  insertRun(simultaneousRunId);
  const single = preparedInputArtifact();
  const singleCompilation = await compileSingleInput();
  assert.throws(
    () => preparation.prepareWorkflowPackageGenerationReceipt({
      runId: simultaneousRunId,
      evidenceEpoch: EPOCH,
      rawIntent: { prompt: "Use the exact source." },
      preparedInputArtifact: single,
      preparedInputArtifacts: [single],
      compilation: singleCompilation,
    }),
    /cannot supply both preparedInputArtifact and preparedInputArtifacts/i,
  );
  assert.equal(eventCount(simultaneousRunId), 0);
});

test("plural preparation rolls back the initial chain when a secondary append fails", async () => {
  const runId = "00000000-0000-4000-8000-000000000906";
  insertRun(runId);
  const bundle = preparedInputBundle(runId);
  const compilation = await compile("Use both exact sources.", bundle.inputSelectors);
  db.exec(`
    CREATE TRIGGER reject_test_secondary_input_event
    BEFORE INSERT ON generation_receipt_events
    WHEN NEW.event_key = 'artifact:input:source-image:0:present'
    BEGIN
      SELECT RAISE(ABORT, 'forced secondary input failure');
    END;
  `);
  try {
    assert.throws(
      () => preparation.prepareWorkflowPackageGenerationReceipt({
        runId,
        evidenceEpoch: EPOCH,
        rawIntent: { prompt: "Use both exact sources." },
        preparedInputArtifacts: bundle.preparedInputArtifacts,
        compilation,
      }),
      /forced secondary input failure/i,
    );
  } finally {
    db.exec("DROP TRIGGER reject_test_secondary_input_event;");
  }
  assert.equal(eventCount(runId), 0);
});

test("prepared input validation fails closed before receipt initialization", async (t) => {
  const singleInputCompilation = await compileSingleInput();
  const multipleInputCompilation = await compile();
  const cases = [
    {
      name: "more than one declared input role",
      compilation: multipleInputCompilation,
      value: preparedInputArtifact(),
      message: /exactly one declared input role/i,
    },
    {
      name: "role mismatch",
      compilation: singleInputCompilation,
      value: preparedInputArtifact({ role: "reference-image" }),
      message: /role differs/i,
    },
    {
      name: "media mismatch",
      compilation: singleInputCompilation,
      value: preparedInputArtifact({ mediaKind: "video" }),
      message: /media kind differs/i,
    },
    {
      name: "cardinality mismatch",
      compilation: singleInputCompilation,
      value: preparedInputArtifact({ cardinality: "many" }),
      message: /cardinality/i,
    },
    {
      name: "slot mismatch",
      compilation: singleInputCompilation,
      value: preparedInputArtifact({ slotId: "referenceImage" }),
      message: /declared slot differs/i,
    },
    {
      name: "non-input locator",
      compilation: singleInputCompilation,
      value: preparedInputArtifact({
        artifact: {
          ...preparedInputArtifact().artifact,
          locator: {
            ...preparedInputArtifact().artifact.locator,
            type: "output",
          },
        },
      }),
      message: /valid ComfyUI input ref/i,
    },
    {
      name: "selector mismatch",
      compilation: singleInputCompilation,
      value: preparedInputArtifact({
        artifact: {
          ...preparedInputArtifact().artifact,
          locator: {
            filename: "different.png",
            subfolder: "prepared",
            type: "input",
          },
        },
      }),
      message: /exact Declared Slot/i,
    },
    {
      name: "selector-equal filename with path components",
      compilation: await compileSingleInput("prepared/source.png"),
      value: preparedInputArtifact({
        artifact: {
          ...preparedInputArtifact().artifact,
          locator: {
            filename: "prepared/source.png",
            subfolder: "",
            type: "input",
          },
        },
      }),
      message: /canonical form/i,
    },
    {
      name: "selector-equal filename with a backslash",
      compilation: await compileSingleInput("prepared\\source.png"),
      value: preparedInputArtifact({
        artifact: {
          ...preparedInputArtifact().artifact,
          locator: {
            filename: "prepared\\source.png",
            subfolder: "",
            type: "input",
          },
        },
      }),
      message: /canonical form/i,
    },
    {
      name: "selector-equal subfolder with an empty path segment",
      compilation: await compileSingleInput("prepared//source.png"),
      value: preparedInputArtifact({
        artifact: {
          ...preparedInputArtifact().artifact,
          locator: {
            filename: "source.png",
            subfolder: "prepared/",
            type: "input",
          },
        },
      }),
      message: /canonical form/i,
    },
    {
      name: "malformed digest",
      compilation: singleInputCompilation,
      value: preparedInputArtifact({
        artifact: { ...preparedInputArtifact().artifact, sha256: "not-a-sha" },
      }),
      message: /identity is malformed/i,
    },
    {
      name: "malformed byte length",
      compilation: singleInputCompilation,
      value: preparedInputArtifact({
        artifact: { ...preparedInputArtifact().artifact, byteLength: -1 },
      }),
      message: /identity is malformed/i,
    },
  ];

  for (const [index, candidate] of cases.entries()) {
    await t.test(candidate.name, () => {
      const runId = `workflow-package-prepared-input-invalid-${index}`;
      insertRun(runId);
      assert.throws(
        () => preparation.prepareWorkflowPackageGenerationReceipt({
          runId,
          evidenceEpoch: EPOCH,
          rawIntent: { prompt: "Exact user request." },
          preparedInputArtifact: candidate.value,
          compilation: candidate.compilation,
        }),
        (error) => {
          assert.ok(error instanceof preparation.WorkflowPackageReceiptPreparationError);
          assert.equal(error.code, "invalid-input");
          assert.match(error.message, candidate.message);
          return true;
        },
      );
      assert.equal(eventCount(runId), 0);
    });
  }
});

test("a generic package receipt exposes one detached resource source and read authority matches its immutable Run payload", async () => {
  const runId = "workflow-package-resource-source";
  const resource = resourceFixture(runId);
  const expected = structuredClone(resource);
  insertWorkflowPackageRun(runId, resource);
  const compilation = await compile();

  const prepared = preparation.prepareWorkflowPackageGenerationReceipt({
    runId,
    evidenceEpoch: EPOCH,
    rawIntent: { prompt: "Exact user request." },
    resource,
    compilation,
    recordedAt: AT,
  });
  assert.equal(prepared.insertedCount, 9, "resource evidence must not add a tenth link");

  const receipt = readGenerationReceipt(runId);
  assert.equal(receipt.status, "available");
  assert.equal(receipt.history.length, 9);
  assert.deepEqual(
    receipt.links["workflow-package"].latestEvent.payload.resource,
    expected,
  );
  const authority = readGenerationReceiptRunAuthority(runId);
  assert.deepEqual(authority.workflowPackageResource, expected);
  assert.equal(
    authority.workflowPackageResource.sourceSha256,
    stableJsonSha256(authority.workflowPackageResource.sourceSnapshot),
  );

  resource.sourceSnapshot.name = "Later mutable source";
  resource.sourceSha256 = "f".repeat(64);
  assert.deepEqual(
    readGenerationReceipt(runId).links["workflow-package"].latestEvent.payload.resource,
    expected,
  );
  assert.deepEqual(readGenerationReceiptRunAuthority(runId).workflowPackageResource, expected);
});

test("resource evidence rejects malformed source envelopes before writing", async () => {
  const compilation = await compile();
  const base = resourceFixture("resource-invalid");
  const cases = [
    { ...base, sourceSha256: "not-a-sha" },
    { ...base, type: "Item" },
    { ...base, id: ` ${base.id}` },
    { ...base, hiddenPolicy: true },
    { ...base, sourceSnapshot: null },
  ];

  for (const [index, resource] of cases.entries()) {
    const runId = `workflow-package-resource-invalid-${index}`;
    insertRun(runId);
    assert.throws(
      () => preparation.prepareWorkflowPackageGenerationReceipt({
        runId,
        evidenceEpoch: EPOCH,
        rawIntent: { prompt: "Exact user request." },
        resource,
        compilation,
      }),
      (error) => {
        assert.ok(error instanceof preparation.WorkflowPackageReceiptPreparationError);
        assert.equal(error.code, "invalid-input");
        return true;
      },
    );
    assert.equal(eventCount(runId), 0);
  }
});

test("the Glass Box fails closed when receipt resource evidence disagrees with the immutable Run payload", async () => {
  const runId = "workflow-package-resource-cross-link";
  const runResource = resourceFixture(runId);
  insertWorkflowPackageRun(runId, runResource);
  const receiptSnapshot = {
    ...runResource.sourceSnapshot,
    name: "A different but internally self-consistent source",
  };
  const receiptResource = {
    ...runResource,
    sourceSnapshot: receiptSnapshot,
    sourceSha256: stableJsonSha256(receiptSnapshot),
  };

  const prepared = preparation.prepareWorkflowPackageGenerationReceipt({
    runId,
    evidenceEpoch: EPOCH,
    rawIntent: { prompt: "Exact user request." },
    resource: receiptResource,
    compilation: await compile(),
  });
  assert.equal(prepared.insertedCount, 9);
  assert.deepEqual(
    readGenerationReceiptRunAuthority(runId).workflowPackageResource,
    runResource,
  );
  const receipt = readGenerationReceipt(runId);
  assert.equal(receipt.status, "unavailable");
  assert.equal(receipt.unavailableReason, "receipt-corrupt");
  assert.match(receipt.message, /resource source disagrees.*immutable.*Run payload/i);
});

test("forged or drifted compilations fail authority before any receipt event is written", async (t) => {
  const cases = [
    {
      name: "forged spread wrapper with a self-consistent package tuple and role",
      code: "unissued-compilation",
      tamper(compilation) {
        return {
          ...compilation,
          artifactId: "forged-package",
          revisionId: `forged-package@sha256:${compilation.receipt.sourceSha256}`,
          declaredArtifacts: [{
            id: "forged-output",
            direction: "output",
            mediaKind: "video",
            cardinality: "many",
            description: "Structurally valid but not catalog-issued.",
          }],
        };
      },
    },
    {
      name: "structured compilation clone",
      code: "unissued-compilation",
      tamper(compilation) {
        return structuredClone(compilation);
      },
    },
    {
      name: "top-level package and revision replacement",
      code: "compilation-drift",
      tamper(compilation) {
        compilation.artifactId = "forged-package";
        compilation.revisionId =
          `forged-package@sha256:${compilation.receipt.sourceSha256}`;
        return compilation;
      },
    },
    {
      name: "top-level artifact declaration replacement",
      code: "compilation-drift",
      tamper(compilation) {
        compilation.declaredArtifacts = [{
          id: "forged-output",
          direction: "output",
          mediaKind: "video",
          cardinality: "one",
          description: "Structurally valid but not catalog-issued.",
        }];
        return compilation;
      },
    },
    {
      name: "nested candidate graph mutation",
      code: "compilation-drift",
      tamper(compilation) {
        compilation.workflow.node.inputs.prompt = "tampered candidate";
        return compilation;
      },
    },
    {
      name: "nested source graph mutation",
      code: "compilation-drift",
      tamper(compilation) {
        compilation.sourceWorkflow.node.inputs.prompt = "tampered source";
        return compilation;
      },
    },
    {
      name: "nested bound slot mutation",
      code: "compilation-drift",
      tamper(compilation) {
        compilation.receipt.slots[0].expected = "a different bound prompt";
        return compilation;
      },
    },
  ];

  for (const [index, candidate] of cases.entries()) {
    await t.test(candidate.name, async () => {
      const runId = `workflow-package-mismatch-${index}`;
      insertRun(runId);
      const compilation = candidate.tamper(await compile());
      assert.throws(
        () => preparation.prepareWorkflowPackageGenerationReceipt({
          runId,
          evidenceEpoch: EPOCH,
          rawIntent: { prompt: "Raw prompt." },
          compilation,
        }),
        (error) => {
          assert.ok(error instanceof preparation.WorkflowPackageReceiptPreparationError);
          assert.equal(error.code, candidate.code);
          return true;
        },
      );
      assert.equal(eventCount(runId), 0);
      assert.equal(readGenerationReceipt(runId).status, "legacy-unreceipted");
    });
  }
});

test("raw intent must become a detached plain-JSON snapshot before persistence", async () => {
  const runId = "workflow-package-invalid-raw-intent";
  insertRun(runId);
  const compilation = await compile();
  assert.throws(
    () => preparation.prepareWorkflowPackageGenerationReceipt({
      runId,
      evidenceEpoch: EPOCH,
      rawIntent: { prompt: "Raw prompt.", observedAt: new Date(AT) },
      compilation,
    }),
    (error) => {
      assert.ok(error instanceof preparation.WorkflowPackageReceiptPreparationError);
      assert.equal(error.code, "invalid-input");
      assert.match(error.message, /detached plain JSON/i);
      return true;
    },
  );
  assert.equal(eventCount(runId), 0);
});
