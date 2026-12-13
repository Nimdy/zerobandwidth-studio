import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "workflow-package-runtime-"));
const templatesRoot = path.join(tmp, "templates");
process.env.COCKPIT_DB_PATH = path.join(tmp, "cockpit.db");
await fs.mkdir(templatesRoot, { recursive: true });

const { cockpitDb } = await import("@/lib/server/sqlite");
const {
  compileWorkflowPackage,
} = await import("@/lib/comfy/workflow-package-server");
const {
  sha256Hex,
  stableJsonSha256,
} = await import("@/lib/comfy/template-parity");
const {
  prepareWorkflowPackageGenerationReceipt,
} = await import("@/lib/receipts/workflow-package");
const runtime = await import("@/lib/receipts/workflow-package-runtime");
const {
  appendGenerationReceiptEvidence,
  initializeGenerationReceipt,
} = await import("@/lib/receipts/ledger");
const { readGenerationReceipt } = await import("@/lib/receipts/read");

const db = cockpitDb();
const EPOCH = "workflow-package-runtime-v1:test";
const AT = "2026-07-13T23:30:00.000Z";
const RAW =
  '{"node":{"class_type":"TestNode","inputs":{"prompt":"template prompt","seed":7,"source":"template.png"}}}\n';
const RAW_SHA256 = sha256Hex(RAW);
const OUTPUT_DECLARATION = {
  id: "generated-image",
  direction: "output",
  mediaKind: "image",
  cardinality: "one",
  description: "Exact generated image emitted by this zero-input package.",
};
const MANIFEST_ENTRY = {
  id: "zero-input-image",
  displayName: "Zero-input image package",
  relativePath: "zero-input-image.json",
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
      description: "Exact prompt text.",
    },
    {
      id: "seed",
      label: "Seed",
      path: ["node", "inputs", "seed"],
      valueKind: "integer",
      description: "Exact seed.",
    },
  ],
  declaredArtifacts: [OUTPUT_DECLARATION],
  sourceProvenance: {
    label: "Runtime receipt test fixture",
    verification: "repository-pinned",
    upstreamUrl: null,
    upstreamRevision: null,
  },
  publicationTarget: null,
};
const INPUT_DECLARATION = {
  id: "source-image",
  direction: "input",
  mediaKind: "image",
  cardinality: "one",
  slotId: "referenceImage",
  description: "Receipt-bound source image selected by this conditioned package.",
};
const CONDITIONED_MANIFEST_ENTRY = {
  ...MANIFEST_ENTRY,
  id: "conditioned-image",
  displayName: "Conditioned image package",
  declaredSlots: [
    ...MANIFEST_ENTRY.declaredSlots,
    {
      id: "referenceImage",
      label: "Source image",
      path: ["node", "inputs", "source"],
      valueKind: "text",
      description: "Exact ComfyUI input selector referenced by the graph.",
    },
  ],
  declaredArtifacts: [INPUT_DECLARATION, OUTPUT_DECLARATION],
};

const MODEL_BOUND_RAW =
  '{"model":{"class_type":"UNETLoader","inputs":{"unet_name":"tiny.safetensors","weight_dtype":"default"}},"node":{"class_type":"TestNode","inputs":{"prompt":"template prompt","seed":7,"source":"template.png"}}}\n';
const MODEL_BOUND_RAW_SHA256 = sha256Hex(MODEL_BOUND_RAW);
const MODEL_MANIFEST_CONTENT = {
  version: 1,
  artifacts: [
    {
      role: "diffusion-model",
      locator: "diffusion_models/tiny.safetensors",
      byteLength: 123,
      sha256: "c".repeat(64),
      uses: [{ nodeId: "model", classType: "UNETLoader", input: "unet_name" }],
    },
  ],
};
const MODEL_MANIFEST = {
  ...MODEL_MANIFEST_CONTENT,
  manifestSha256: stableJsonSha256(MODEL_MANIFEST_CONTENT),
};
const MODEL_BOUND_MANIFEST_ENTRY = {
  ...MANIFEST_ENTRY,
  id: "model-bound-image",
  displayName: "Model-bound image package",
  relativePath: "model-bound-image.json",
  expectedRawSha256: MODEL_BOUND_RAW_SHA256,
  modelManifest: MODEL_MANIFEST,
};

await fs.writeFile(path.join(templatesRoot, MANIFEST_ENTRY.relativePath), RAW);
await fs.writeFile(
  path.join(templatesRoot, MODEL_BOUND_MANIFEST_ENTRY.relativePath),
  MODEL_BOUND_RAW,
);

after(async () => {
  delete process.env.COCKPIT_DB_PATH;
  await fs.rm(tmp, { recursive: true, force: true });
});

function insertRun(runId) {
  db.prepare(
    `INSERT INTO cockpit_jobs (
       id, kind, job_class, status, project_id, shot_id, stage,
       payload_json, result_json, created_at, updated_at
     ) VALUES (?, 'render-stage', 'gpu', 'queued', 'package-runtime-project', ?, 'keyframe',
               '{}', '{}', ?, ?)`,
  ).run(runId, `${runId}-shot`, AT, AT);
}

async function compile(prompt = "A documentary portrait.", seed = 42) {
  return compileWorkflowPackage(
    {
      artifactId: MANIFEST_ENTRY.id,
      expectedRevisionId: `${MANIFEST_ENTRY.id}@sha256:${RAW_SHA256}`,
      bindings: [
        { slotId: "prompt", value: prompt },
        { slotId: "seed", value: seed },
      ],
    },
    { templatesRoot, manifest: [MANIFEST_ENTRY] },
  );
}

async function compileConditioned(
  prompt = "Edit the exact source.",
  seed = 42,
  referenceImage = "frozen-source.png",
) {
  return compileWorkflowPackage(
    {
      artifactId: CONDITIONED_MANIFEST_ENTRY.id,
      expectedRevisionId:
        `${CONDITIONED_MANIFEST_ENTRY.id}@sha256:${RAW_SHA256}`,
      bindings: [
        { slotId: "prompt", value: prompt },
        { slotId: "seed", value: seed },
        { slotId: "referenceImage", value: referenceImage },
      ],
    },
    { templatesRoot, manifest: [CONDITIONED_MANIFEST_ENTRY] },
  );
}

async function compileModelBound(
  prompt = "A model-bound portrait.",
  seed = 42,
) {
  return compileWorkflowPackage(
    {
      artifactId: MODEL_BOUND_MANIFEST_ENTRY.id,
      expectedRevisionId:
        `${MODEL_BOUND_MANIFEST_ENTRY.id}@sha256:${MODEL_BOUND_RAW_SHA256}`,
      bindings: [
        { slotId: "prompt", value: prompt },
        { slotId: "seed", value: seed },
      ],
    },
    { templatesRoot, manifest: [MODEL_BOUND_MANIFEST_ENTRY] },
  );
}

function modelVerification(compilation, overrides = {}) {
  return {
    manifestSha256: compilation.modelManifest.manifestSha256,
    verifiedAt: "2026-07-14T12:00:00.000Z",
    artifacts: compilation.modelManifest.artifacts.map(
      ({ role, locator, byteLength, sha256 }) => ({
        role,
        locator,
        byteLength,
        sha256,
      }),
    ),
    ...overrides,
  };
}

function prepare(runId, compilation) {
  insertRun(runId);
  prepareWorkflowPackageGenerationReceipt({
    runId,
    evidenceEpoch: EPOCH,
    rawIntent: { prompt: "A documentary portrait.", seed: 42 },
    compilation,
    recordedAt: AT,
  });
}

function presentInputPayload(overrides = {}) {
  return {
    contractVersion: 2,
    bindingId: "input:source-image:0",
    role: "source-image",
    ordinal: 0,
    mediaKind: "image",
    artifactId: `sha256:${"a".repeat(64)}`,
    sha256: "a".repeat(64),
    byteLength: 321,
    locator: {
      filename: "frozen-source.png",
      subfolder: "",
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
    ...overrides,
  };
}

function initializeWithInitialInput(runId, compilation, inputPayload) {
  insertRun(runId);
  initializeGenerationReceipt({
    runId,
    evidenceEpoch: EPOCH,
    recordedAt: AT,
    evidence: {
      intent: {
        state: "present",
        payload: {
          contractVersion: 1,
          rawIntent: { prompt: "Exact source edit." },
        },
      },
      "workflow-package": {
        state: "present",
        payload: {
          contractVersion: 1,
          packageId: compilation.artifactId,
          revisionId: compilation.revisionId,
          rawSourceSha256: compilation.receipt.sourceSha256,
          sourceGraphSha256: compilation.receipt.sourceGraphSha256,
          declaredArtifacts: compilation.declaredArtifacts,
        },
      },
      "declared-bindings": {
        state: "present",
        payload: {
          contractVersion: 1,
          slots: compilation.receipt.slots.map((slot) => ({
            name: slot.name,
            path: slot.path,
            expected: slot.expected,
          })),
        },
      },
      "submitted-graph": {
        state: "not-run",
        payload: {
          contractVersion: 1,
          reason: "Candidate graph compiled, but the execution engine has not accepted it.",
          candidateGraphSha256: compilation.receipt.submittedGraphSha256,
          candidateGraph: compilation.workflow,
        },
      },
      "input-artifact": {
        state: "present",
        payload: inputPayload,
      },
    },
  });
}

test("zero-input packages explicitly mark input artifacts not applicable", async () => {
  const runId = "package-runtime-zero-input-receipt";
  const compilation = await compile("A location generated from text alone.", 40);
  prepare(runId, compilation);

  const receipt = readGenerationReceipt(runId);
  assert.equal(receipt.links["input-artifact"].explicit, true);
  assert.equal(receipt.links["input-artifact"].state, "not-applicable");
  assert.match(
    receipt.links["input-artifact"].latestEvent.payload.reason,
    /declares no input artifacts/i,
  );
});

test("conditioned packages bind input identities and record the declared output relationship", async () => {
  const runId = "package-runtime-conditioned-receipt";
  const promptId = "prompt-conditioned";
  const compilation = await compileConditioned();
  prepare(runId, compilation);

  let receipt = readGenerationReceipt(runId);
  assert.equal(receipt.links["input-artifact"].state, "missing");
  assert.deepEqual(receipt.artifacts.inputs, []);

  assert.throws(
    () => runtime.assertWorkflowPackagePreparedCompilation({
      runId,
      evidenceEpoch: EPOCH,
      compilation,
    }),
    /input role source-image.*receipt-bound/i,
  );
  const output = {
    runId,
    evidenceEpoch: EPOCH,
    promptId,
    role: "generated-image",
    mediaKind: "image",
    cardinality: "one",
    artifact: {
      sha256: "b".repeat(64),
      byteLength: 654,
      locator: {
        filename: "conditioned_00001_.png",
        subfolder: "package-runtime",
        type: "output",
      },
    },
    recordedAt: AT,
  };
  const input = {
    runId,
    evidenceEpoch: EPOCH,
    role: "source-image",
    mediaKind: "image",
    cardinality: "one",
    artifact: {
      sha256: "a".repeat(64),
      byteLength: 321,
      locator: {
        filename: "frozen-source.png",
        subfolder: "",
        type: "input",
      },
    },
    recordedAt: AT,
  };
  assert.equal(runtime.recordWorkflowPackageInputArtifactPresent(input).inserted, true);
  assert.equal(runtime.recordWorkflowPackageInputArtifactPresent(input).inserted, false);
  assert.equal(
    runtime.assertWorkflowPackagePreparedCompilation({
      runId,
      evidenceEpoch: EPOCH,
      compilation,
    }).inputs.length,
    1,
  );
  accept(runId, promptId, compilation);
  execute(runId, promptId, compilation.workflow);
  assert.equal(runtime.recordWorkflowPackageOutputArtifactPresent(output).inserted, true);
  assert.equal(runtime.recordWorkflowPackageOutputArtifactPresent(output).inserted, false);

  receipt = readGenerationReceipt(runId);
  const boundInput = receipt.artifacts.inputs[0];
  const boundOutput = receipt.artifacts.outputs[0];
  assert.equal(boundInput.bindingId, "input:source-image:0");
  assert.equal(boundInput.identity.sha256, "a".repeat(64));
  assert.equal(boundInput.producer.state, "missing");
  assert.equal(boundInput.derivedFrom.state, "not-applicable");
  assert.deepEqual(boundOutput.derivedFrom, {
    state: "present",
    artifacts: [{
      runId,
      bindingId: "input:source-image:0",
      artifactId: `sha256:${"a".repeat(64)}`,
    }],
  });
  assert.equal(
    runtime.readWorkflowPackageRuntimeCheckpoint({ runId, evidenceEpoch: EPOCH })
      .inputs[0].identity.sha256,
    "a".repeat(64),
  );
  assert.equal(eventCount(runId), 13);
});

test("conditioned input bindings reject role, media, cardinality, and non-input locators", async () => {
  const runId = "package-runtime-conditioned-input-guards";
  const compilation = await compileConditioned("Guard the source binding.", 43);
  prepare(runId, compilation);
  const base = {
    runId,
    evidenceEpoch: EPOCH,
    role: "source-image",
    mediaKind: "image",
    cardinality: "one",
    artifact: {
      sha256: "c".repeat(64),
      byteLength: 10,
      locator: { filename: "source.png", subfolder: "", type: "input" },
    },
  };
  for (const candidate of [
    { ...base, role: "wrong-role" },
    { ...base, mediaKind: "video" },
    { ...base, cardinality: "many" },
    {
      ...base,
      artifact: {
        ...base.artifact,
        locator: { ...base.artifact.locator, type: "output" },
      },
    },
    {
      ...base,
      artifact: {
        ...base.artifact,
        locator: { ...base.artifact.locator, filename: "different-source.png" },
      },
    },
  ]) {
    assert.throws(
      () => runtime.recordWorkflowPackageInputArtifactPresent(candidate),
      /role|media|cardinality|valid ComfyUI input|declared slot/i,
    );
  }
  assert.deepEqual(readGenerationReceipt(runId).artifacts.inputs, []);
});

test("conditioned input bindings reject selector-equal noncanonical ComfyUI refs", async () => {
  const runId = "package-runtime-conditioned-input-canonical-ref";
  const compilation = await compileConditioned(
    "Guard canonical source decomposition.",
    431,
    "prepared/source.png",
  );
  prepare(runId, compilation);

  assert.throws(
    () => runtime.recordWorkflowPackageInputArtifactPresent({
      runId,
      evidenceEpoch: EPOCH,
      role: "source-image",
      mediaKind: "image",
      cardinality: "one",
      artifact: {
        sha256: "c".repeat(64),
        byteLength: 10,
        locator: {
          filename: "prepared/source.png",
          subfolder: "",
          type: "input",
        },
      },
    }),
    /canonical form/i,
  );
  assert.deepEqual(readGenerationReceipt(runId).artifacts.inputs, []);
});

test("initial present v2 inputs are cross-checked against declaration and exact slot semantics", async (t) => {
  const compilation = await compileConditioned();
  const cases = [
    {
      name: "wrong media kind",
      payload: presentInputPayload({ mediaKind: "video" }),
      message: /changed media kind/i,
    },
    {
      name: "wrong locator",
      payload: presentInputPayload({
        locator: {
          filename: "other.png",
          subfolder: "wrong",
          type: "input",
        },
      }),
      message: /locator differs from its exact Declared Slot/i,
    },
    {
      name: "undeclared binding role",
      payload: presentInputPayload({
        role: "wrong-role",
        bindingId: "input:wrong-role:0",
      }),
      message: /undeclared role wrong-role/i,
    },
    {
      name: "unresolved producer relationship",
      payload: presentInputPayload({
        producer: {
          state: "present",
          runId: "unresolved-producing-run",
          bindingId: "output:source-image:0",
        },
      }),
      message: /unresolved artifact relationship/i,
    },
    {
      name: "unsupported initial derivation relationship",
      payload: presentInputPayload({
        derivedFrom: {
          state: "missing",
          reason: "A derivation relationship was not resolved before initialization.",
        },
      }),
      message: /unresolved artifact relationship/i,
    },
  ];

  for (const [index, candidate] of cases.entries()) {
    await t.test(candidate.name, () => {
      const runId = `package-runtime-initial-input-semantic-${index}`;
      initializeWithInitialInput(runId, compilation, candidate.payload);
      assert.throws(
        () => runtime.assertWorkflowPackagePreparedCompilation({
          runId,
          evidenceEpoch: EPOCH,
          compilation,
        }),
        (error) => {
          assert.equal(error.code, "receipt-corrupt");
          assert.match(error.message, candidate.message);
          return true;
        },
      );
    });
  }
});

test("conditioned input bindings cannot be appended after queue acceptance", async () => {
  const runId = "package-runtime-conditioned-input-too-late";
  const compilation = await compileConditioned("Reject late source evidence.", 44);
  prepare(runId, compilation);

  const input = {
    runId,
    evidenceEpoch: EPOCH,
    role: "source-image",
    mediaKind: "image",
    cardinality: "one",
    artifact: {
      sha256: "d".repeat(64),
      byteLength: 20,
      locator: { filename: "frozen-source.png", subfolder: "", type: "input" },
    },
  };
  runtime.recordWorkflowPackageInputArtifactPresent(input);
  accept(runId, "prompt-too-late", compilation);
  assert.throws(
    () => runtime.recordWorkflowPackageInputArtifactPresent(input),
    /before.*accepted|pending/i,
  );
  assert.equal(readGenerationReceipt(runId).artifacts.inputs.length, 1);
});

function eventCount(runId) {
  return db.prepare(
    "SELECT COUNT(*) AS count FROM generation_receipt_events WHERE run_id = ?",
  ).get(runId).count;
}

function accept(runId, promptId, compilation) {
  return runtime.recordWorkflowPackageSubmittedGraphAccepted({
    runId,
    evidenceEpoch: EPOCH,
    promptId,
    compilation,
    recordedAt: AT,
  });
}

function execute(runId, promptId, graph) {
  return runtime.recordWorkflowPackageExecutedGraphPresent({
    runId,
    evidenceEpoch: EPOCH,
    promptId,
    graph,
    recordedAt: AT,
  });
}

test("the pre-submit compilation assertion proves preparation without appending evidence", async () => {
  const runId = "package-runtime-pre-submit-assertion";
  const compilation = await compile("Read-only assertion fixture.", 41);
  prepare(runId, compilation);

  const before = eventCount(runId);
  const first = runtime.assertWorkflowPackagePreparedCompilation({
    runId,
    evidenceEpoch: EPOCH,
    compilation,
  });
  const replay = runtime.assertWorkflowPackagePreparedCompilation({
    runId,
    evidenceEpoch: EPOCH,
    compilation,
  });

  assert.equal(first.submitted.state, "pending");
  assert.deepEqual(replay, first);
  assert.equal(eventCount(runId), before);
  assert.equal(readGenerationReceipt(runId).history.length, 9);
  assert.throws(
    () => runtime.assertWorkflowPackagePreparedCompilation({
      runId,
      evidenceEpoch: EPOCH,
      compilation: structuredClone(compilation),
    }),
    /issued|authority/i,
  );
  assert.equal(eventCount(runId), before);
});

test("model-bound runtime evidence requires and preserves the exact verification snapshot", async () => {
  const runId = "package-runtime-model-verification";
  const promptId = "prompt-model-verification";
  const compilation = await compileModelBound();
  const verification = modelVerification(compilation);
  prepare(runId, compilation);

  const pending = runtime.assertWorkflowPackagePreparedCompilation({
    runId,
    evidenceEpoch: EPOCH,
    compilation,
  });
  assert.deepEqual(pending.modelManifest, compilation.modelManifest);
  assert.throws(
    () => runtime.recordWorkflowPackageSubmittedGraphAccepted({
      runId,
      evidenceEpoch: EPOCH,
      promptId,
      compilation,
    }),
    /verification/i,
  );
  assert.throws(
    () => runtime.recordWorkflowPackageSubmittedGraphAccepted({
      runId,
      evidenceEpoch: EPOCH,
      promptId,
      compilation,
      modelVerification: {
        ...verification,
        artifacts: [{ ...verification.artifacts[0], sha256: "d".repeat(64) }],
      },
    }),
    /verification|manifest/i,
  );

  const accepted = runtime.recordWorkflowPackageSubmittedGraphAccepted({
    runId,
    evidenceEpoch: EPOCH,
    promptId,
    compilation,
    modelVerification: verification,
    recordedAt: AT,
  });
  assert.equal(accepted.inserted, true);
  const acceptedPayload = readGenerationReceipt(runId)
    .links["submitted-graph"].latestEvent.payload;
  assert.deepEqual(acceptedPayload.modelVerification, verification);
  assert.deepEqual(
    runtime.readWorkflowPackageRuntimeCheckpoint({ runId, evidenceEpoch: EPOCH })
      .submitted.modelVerification,
    verification,
  );

  const corruptRunId = "package-runtime-model-verification-missing";
  const corruptCompilation = await compileModelBound("Missing verification.", 43);
  prepare(corruptRunId, corruptCompilation);
  appendGenerationReceiptEvidence({
    runId: corruptRunId,
    evidenceEpoch: EPOCH,
    eventKey: "submitted-graph:accepted",
    link: "submitted-graph",
    state: "present",
    recordedAt: AT,
    payload: {
      contractVersion: 1,
      promptId: "prompt-missing-verification",
      graphSha256: stableJsonSha256(corruptCompilation.workflow),
      graph: corruptCompilation.workflow,
    },
  });
  assert.throws(
    () => runtime.readWorkflowPackageRuntimeCheckpoint({
      runId: corruptRunId,
      evidenceEpoch: EPOCH,
    }),
    /verification/i,
  );
});

test("resource-bound preparation requires the exact immutable resource at every runtime guard", async () => {
  const runId = "package-runtime-resource-bound";
  const compilation = await compile("Resource-bound runtime guard.", 410);
  const sourceSnapshot = {
    id: "runtime-resource",
    type: "prop",
    name: "Runtime resource fixture",
  };
  const resource = {
    type: "item",
    id: "runtime-resource",
    sourceSnapshot,
    sourceSha256: stableJsonSha256(sourceSnapshot),
  };
  db.prepare(
    `INSERT INTO cockpit_jobs (
       id, kind, job_class, status, project_id, resource_type, resource_id,
       shot_id, stage, payload_json, result_json, created_at, updated_at
     ) VALUES (?, 'workflow-package', 'gpu', 'admitting', '__library__',
               'item', ?, NULL, NULL, ?, '{}', ?, ?)`,
  ).run(
    runId,
    resource.id,
    JSON.stringify({ resource }),
    AT,
    AT,
  );
  prepareWorkflowPackageGenerationReceipt({
    runId,
    evidenceEpoch: EPOCH,
    rawIntent: { prompt: "Resource-bound runtime guard.", seed: 410 },
    resource,
    compilation,
    recordedAt: AT,
  });

  const before = eventCount(runId);
  assert.equal(
    runtime.assertWorkflowPackagePreparedCompilation({
      runId,
      evidenceEpoch: EPOCH,
      compilation,
      resource,
    }).submitted.state,
    "pending",
  );
  assert.throws(
    () => runtime.assertWorkflowPackagePreparedCompilation({
      runId,
      evidenceEpoch: EPOCH,
      compilation,
    }),
    /identity differs from its authoritative snapshot/i,
  );
  assert.throws(
    () => runtime.assertWorkflowPackagePreparedCompilation({
      runId,
      evidenceEpoch: EPOCH,
      compilation,
      resource: {
        ...resource,
        sourceSha256: "f".repeat(64),
      },
    }),
    /identity differs from its authoritative snapshot/i,
  );
  assert.equal(eventCount(runId), before);
});

test("accepted, executed, and role-bound output facts replay idempotently", async () => {
  const runId = "package-runtime-happy";
  const promptId = "comfy-prompt-happy";
  const compilation = await compile();
  prepare(runId, compilation);

  assert.throws(
    () => runtime.recordWorkflowPackageSubmittedGraphAccepted({
      runId,
      evidenceEpoch: EPOCH,
      promptId,
      compilation,
      modelVerification: {
        manifestSha256: "a".repeat(64),
        verifiedAt: "2026-07-14T12:00:00.000Z",
        artifacts: [{
          role: "diffusion-model",
          locator: "diffusion_models/undeclared.safetensors",
          byteLength: 1,
          sha256: "b".repeat(64),
        }],
      },
    }),
    /without a model manifest/i,
  );
  assert.equal(accept(runId, promptId, compilation).inserted, true);
  assert.equal(accept(runId, promptId, compilation).inserted, false);

  assert.deepEqual(
    readGenerationReceipt(runId).links["submitted-graph"].latestEvent.payload,
    {
      contractVersion: 1,
      promptId,
      graphSha256: stableJsonSha256(compilation.workflow),
      graph: compilation.workflow,
    },
  );

  let checkpoint = runtime.readWorkflowPackageRuntimeCheckpoint({
    runId,
    evidenceEpoch: EPOCH,
  });
  assert.equal(checkpoint.submitted.state, "present");
  assert.equal(checkpoint.submitted.promptId, promptId);
  assert.equal(checkpoint.submitted.graphSha256, stableJsonSha256(compilation.workflow));
  assert.equal(Object.hasOwn(checkpoint, "modelManifest"), false);
  assert.equal(Object.hasOwn(checkpoint.submitted, "modelVerification"), false);
  assert.equal(checkpoint.executed.state, "pending");

  assert.equal(execute(runId, promptId, compilation.workflow).inserted, true);
  assert.equal(execute(runId, promptId, compilation.workflow).inserted, false);

  const artifactInput = {
    runId,
    evidenceEpoch: EPOCH,
    promptId,
    role: "generated-image",
    mediaKind: "image",
    cardinality: "one",
    artifact: {
      sha256: "a".repeat(64),
      byteLength: 321,
      locator: {
        filename: "portrait_00001_.png",
        subfolder: "package-runtime",
        type: "output",
      },
    },
    recordedAt: AT,
  };
  assert.equal(runtime.recordWorkflowPackageOutputArtifactPresent(artifactInput).inserted, true);
  assert.equal(runtime.recordWorkflowPackageOutputArtifactPresent(artifactInput).inserted, false);

  checkpoint = runtime.readWorkflowPackageRuntimeCheckpoint({
    runId,
    evidenceEpoch: EPOCH,
  });
  assert.equal(checkpoint.executed.state, "present");
  assert.equal(checkpoint.executed.graphSha256, checkpoint.submitted.graphSha256);
  assert.equal(checkpoint.outputs.length, 1);
  assert.equal(checkpoint.outputs[0].state, "present");
  assert.equal(checkpoint.outputs[0].role, "generated-image");

  const receipt = readGenerationReceipt(runId);
  const output = receipt.artifacts.outputs[0];
  assert.equal(output.contractVersion, 2);
  assert.equal(output.bindingId, "output:generated-image:0");
  assert.equal(output.ordinal, 0);
  assert.deepEqual(output.producer, {
    state: "present",
    runId,
    bindingId: "output:generated-image:0",
  });
  assert.equal(output.derivedFrom.state, "not-applicable");
  assert.match(output.derivedFrom.reason, /no declared input artifacts/i);
  assert.equal(eventCount(runId), 12);
  assert.ok(receipt.history.every((event) => event.schemaVersion === 1));
});

test("explicit positive execution and output failures are terminal and idempotent", async () => {
  const transientRun = "package-runtime-transient";
  const transientCompilation = await compile("Transient history fixture.", 43);
  prepare(transientRun, transientCompilation);
  accept(transientRun, "prompt-transient", transientCompilation);
  for (const failureKind of ["history-unavailable", "history-malformed"]) {
    assert.throws(
      () => runtime.recordWorkflowPackageExecutedGraphFailure({
        runId: transientRun,
        evidenceEpoch: EPOCH,
        promptId: "prompt-transient",
        failureKind,
        reason: `ComfyUI history was ${failureKind}.`,
      }),
      /transient|unavailable|malformed/i,
    );
  }
  assert.equal(
    runtime.readWorkflowPackageRuntimeCheckpoint({
      runId: transientRun,
      evidenceEpoch: EPOCH,
    }).executed.state,
    "pending",
  );

  const executionRun = "package-runtime-execution-failure";
  const executionCompilation = await compile("Mismatch fixture.", 44);
  prepare(executionRun, executionCompilation);
  accept(executionRun, "prompt-execution-failure", executionCompilation);
  const failureInput = {
    runId: executionRun,
    evidenceEpoch: EPOCH,
    promptId: "prompt-execution-failure",
    failureKind: "executed-mismatch",
    reason: "ComfyUI executed a different graph.",
    evidence: { observedGraphSha256: "b".repeat(64) },
    recordedAt: AT,
  };
  assert.equal(runtime.recordWorkflowPackageExecutedGraphFailure(failureInput).inserted, true);
  assert.equal(runtime.recordWorkflowPackageExecutedGraphFailure(failureInput).inserted, false);
  assert.equal(
    runtime.readWorkflowPackageRuntimeCheckpoint({
      runId: executionRun,
      evidenceEpoch: EPOCH,
    }).executed.state,
    "failed",
  );

  const outputRun = "package-runtime-output-failure";
  const outputCompilation = await compile("Missing output fixture.", 45);
  prepare(outputRun, outputCompilation);
  accept(outputRun, "prompt-output-failure", outputCompilation);
  execute(outputRun, "prompt-output-failure", outputCompilation.workflow);
  const outputFailure = {
    runId: outputRun,
    evidenceEpoch: EPOCH,
    promptId: "prompt-output-failure",
    role: "generated-image",
    mediaKind: "image",
    cardinality: "one",
    reason: "Terminal history contained no declared image output.",
    evidence: { status: "output-missing" },
    recordedAt: AT,
  };
  assert.equal(runtime.recordWorkflowPackageOutputArtifactFailure(outputFailure).inserted, true);
  assert.equal(runtime.recordWorkflowPackageOutputArtifactFailure(outputFailure).inserted, false);
  const failedOutput = readGenerationReceipt(outputRun).artifacts.outputs[0];
  assert.equal(failedOutput.state, "failed");
  assert.deepEqual(failedOutput.producer, {
    state: "present",
    runId: outputRun,
    bindingId: "output:generated-image:0",
  });
  assert.equal(failedOutput.derivedFrom.state, "not-applicable");
});

test("compiler authority, candidate graph, prompt, executed graph, and artifact role cross-links fail closed", async () => {
  const authorityRun = "package-runtime-authority";
  const compilation = await compile("Authority fixture.", 46);
  prepare(authorityRun, compilation);
  assert.throws(
    () => accept(authorityRun, "prompt-authority", structuredClone(compilation)),
    /issued|authority/i,
  );
  assert.equal(eventCount(authorityRun), 9);

  const otherCompilation = await compile("A different bound candidate.", 46);
  assert.throws(
    () => accept(authorityRun, "prompt-authority", otherCompilation),
    /candidate|binding|compilation|receipt|authoritative snapshot/i,
  );
  assert.equal(eventCount(authorityRun), 9);

  accept(authorityRun, "prompt-authority", compilation);
  assert.throws(
    () => execute(authorityRun, "another-prompt", compilation.workflow),
    /prompt/i,
  );
  assert.throws(
    () => execute(authorityRun, "prompt-authority", {
      ...compilation.workflow,
      injected: { class_type: "SilentMutation", inputs: {} },
    }),
    /graph|hash/i,
  );
  assert.equal(eventCount(authorityRun), 10);

  const roleRun = "package-runtime-role";
  const roleCompilation = await compile("Role fixture.", 47);
  prepare(roleRun, roleCompilation);
  accept(roleRun, "prompt-role", roleCompilation);
  assert.throws(
    () => runtime.recordWorkflowPackageOutputArtifactPresent({
      runId: roleRun,
      evidenceEpoch: EPOCH,
      promptId: "prompt-role",
      role: "generated-image",
      mediaKind: "image",
      cardinality: "one",
      artifact: {
        sha256: "c".repeat(64),
        byteLength: 1,
        locator: { filename: "too-early.png", subfolder: "", type: "output" },
      },
    }),
    /executed|pending/i,
  );
  execute(roleRun, "prompt-role", roleCompilation.workflow);
  const base = {
    runId: roleRun,
    evidenceEpoch: EPOCH,
    promptId: "prompt-role",
    role: "generated-image",
    mediaKind: "image",
    cardinality: "one",
    artifact: {
      sha256: "c".repeat(64),
      byteLength: 1,
      locator: { filename: "role.png", subfolder: "", type: "output" },
    },
  };
  assert.throws(
    () => runtime.recordWorkflowPackageOutputArtifactPresent({
      ...base,
      role: "undeclared-output",
    }),
    /role|declared/i,
  );
  assert.throws(
    () => runtime.recordWorkflowPackageOutputArtifactPresent({
      ...base,
      mediaKind: "video",
    }),
    /media/i,
  );
  assert.throws(
    () => runtime.recordWorkflowPackageOutputArtifactPresent({
      ...base,
      cardinality: "many",
    }),
    /cardinality/i,
  );
  assert.equal(readGenerationReceipt(roleRun).artifacts.outputs.length, 0);
});

test("the checkpoint rejects a durably corrupt prompt cross-link", async () => {
  const runId = "package-runtime-corrupt-cross-link";
  const compilation = await compile("Corrupt cross-link fixture.", 48);
  prepare(runId, compilation);
  accept(runId, "prompt-correct", compilation);
  appendGenerationReceiptEvidence({
    runId,
    evidenceEpoch: EPOCH,
    eventKey: "executed-graph:terminal",
    link: "executed-graph",
    state: "present",
    recordedAt: AT,
    payload: {
      contractVersion: 1,
      promptId: "prompt-wrong",
      graphSha256: stableJsonSha256(compilation.workflow),
      graph: compilation.workflow,
    },
  });

  assert.throws(
    () => runtime.readWorkflowPackageRuntimeCheckpoint({
      runId,
      evidenceEpoch: EPOCH,
    }),
    /prompt|cross-link|conflict/i,
  );
});
