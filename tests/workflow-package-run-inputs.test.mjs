import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "workflow-package-run-inputs-"));
const inputDir = path.join(tmp, "comfy-input");
process.env.COCKPIT_DB_PATH = path.join(tmp, "cockpit.db");
process.env.COMFY_INPUT_DIR = inputDir;
process.env.ZB_TEST_PROJECT_DATA_DIR = tmp;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = tmp;

const { cockpitDb } = await import("@/lib/server/sqlite");
const jobs = await import("@/lib/projects/gpu-job-store");
const { initializeGenerationReceipt, appendGenerationReceiptEvidence } =
  await import("@/lib/receipts/ledger");
const { stableJsonSha256 } = await import("@/lib/comfy/template-parity");
const runInputs = await import("@/lib/projects/workflow-package-run-inputs");
const comfyIo = await import("@/lib/comfy/comfy-io");
const { planWorkflowPackageRunInputLocator } = await import(
  "@/lib/comfy/workflow-package-run-input-plan"
);

const db = cockpitDb();
const EPOCH = "workflow-package-run-inputs-test-v1";
const ROLE = "source-image";
const MEDIA_KIND = "image";
const CANDIDATE_GRAPH = { output: { class_type: "SaveImage", inputs: {} } };
let runOrdinal = 0;

after(async () => {
  delete process.env.COCKPIT_DB_PATH;
  delete process.env.COMFY_INPUT_DIR;
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.ZB_TEST_INGREDIENTS_DATA_DIR;
  await fs.rm(tmp, { recursive: true, force: true });
});

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function nextRunId() {
  runOrdinal += 1;
  return `00000000-0000-4000-8000-${String(runOrdinal).padStart(12, "0")}`;
}

function presentInputPayload(prepared) {
  return {
    contractVersion: 2,
    bindingId: `input:${prepared.role}:${prepared.ordinal}`,
    role: prepared.role,
    ordinal: prepared.ordinal,
    mediaKind: MEDIA_KIND,
    producer: {
      state: "missing",
      reason: "Fixture source has no receipt-bound producer.",
    },
    derivedFrom: {
      state: "not-applicable",
      reason: "This is a direct Run input.",
    },
    artifactId: `sha256:${prepared.sha256}`,
    sha256: prepared.sha256,
    byteLength: prepared.byteLength,
    locator: prepared.locator,
  };
}

function workflowPackageEvidence(declaredInputs) {
  const rawSourceSha256 = "c".repeat(64);
  return {
    contractVersion: 1,
    packageId: "input-set-fixture",
    revisionId: `input-set-fixture@sha256:${rawSourceSha256}`,
    rawSourceSha256,
    sourceGraphSha256: "d".repeat(64),
    declaredArtifacts: declaredInputs.map(({ role, mediaKind = MEDIA_KIND }) => ({
      id: role,
      direction: "input",
      mediaKind,
      cardinality: "one",
      slotId: `${role.replaceAll("-", "_")}_slot`,
      description: `Exact ${role} fixture input.`,
    })),
  };
}

async function stageFixture({
  runId = nextRunId(),
  bytes = Buffer.from(`fixture-${runOrdinal}`),
  role = ROLE,
  ordinal = 0,
  extension = "png",
} = {}) {
  const sourcePath = path.join(tmp, `source-${runId}-${ordinal}.${extension}`);
  await fs.writeFile(sourcePath, bytes);
  const prepared = await runInputs.stageWorkflowPackageRunInput({
    runId,
    role,
    ordinal,
    mediaKind: MEDIA_KIND,
    sourcePath,
    extension,
    expectedSource: { sha256: sha256(bytes), byteLength: bytes.length },
  });
  return { runId, sourcePath, bytes, prepared };
}

function admitAndRegister(prepared) {
  let receiptEventId = null;
  const job = jobs.createWorkflowPackageJobAdmitting({
    id: prepared.runId,
    resourceType: "item",
    resourceId: `fixture-${prepared.runId}`,
    payload: { packageId: "fixture-package" },
    initialize(admitted) {
      const initialized = initializeGenerationReceipt({
        runId: admitted.id,
        evidenceEpoch: EPOCH,
        evidence: {
          "submitted-graph": {
            state: "not-run",
            payload: {
              contractVersion: 1,
              reason: "Fixture candidate has not been accepted.",
              candidateGraphSha256: stableJsonSha256(CANDIDATE_GRAPH),
              candidateGraph: CANDIDATE_GRAPH,
            },
          },
          "input-artifact": {
            state: "present",
            payload: presentInputPayload(prepared),
          },
        },
      });
      receiptEventId = initialized.events.find(
        (event) => event.link === "input-artifact",
      ).eventId;
      runInputs.registerWorkflowPackageRunInputInCurrentTransaction({
        prepared,
        receiptEventId,
        recordedAt: "2026-07-14T12:00:00.000Z",
      });
    },
  });
  return { job, receiptEventId };
}

function appendAcceptedGraph(runId, promptId, graph = CANDIDATE_GRAPH) {
  return appendGenerationReceiptEvidence({
    runId,
    evidenceEpoch: EPOCH,
    eventKey: "submitted-graph:accepted",
    link: "submitted-graph",
    state: "present",
    payload: {
      contractVersion: 1,
      promptId,
      graphSha256: stableJsonSha256(graph),
      graph,
    },
  });
}

test("the reserved Run-input namespace is explicitly server-only", async () => {
  const implementation = await fs.readFile(
    new URL("../lib/comfy/workflow-run-input-namespace.ts", import.meta.url),
    "utf8",
  );
  assert.match(implementation, /^import "server-only";/);
});

test("schema adds immutable append-only Run input lifecycle storage", () => {
  const columns = db.prepare("PRAGMA table_info(workflow_package_run_inputs)").all();
  assert.equal(columns.some((column) => column.name === "run_id"), true);
  assert.equal(columns.some((column) => column.name === "receipt_event_id"), true);
  assert.equal(columns.some((column) => column.name === "state"), true);
  assert.equal(columns.some((column) => column.name === "terminal_history_event_id"), true);
  const tableSql = db.prepare(
    "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'workflow_package_run_inputs'",
  ).get().sql;
  assert.doesNotMatch(
    tableSql,
    /\bterminal_history_event_id\s+TEXT\s+UNIQUE\b/i,
  );
  const triggers = db.prepare(
    `SELECT name, sql FROM sqlite_master
     WHERE type = 'trigger' AND name LIKE 'workflow_package_run_inputs_%'`,
  ).all();
  assert.equal(triggers.length, 7);
  for (const trigger of triggers) {
    assert.doesNotMatch(trigger.sql, /IF NOT EXISTS/i, trigger.name);
  }
});

test("staging publishes exact read-only bytes under the reserved Run namespace", async () => {
  const { runId, sourcePath, bytes, prepared } = await stageFixture();
  const planned = planWorkflowPackageRunInputLocator({
    runId,
    role: ROLE,
    ordinal: 0,
    sha256: sha256(bytes),
    extension: ".png",
  });
  assert.equal(
    prepared.relativePath,
    `zerobandwidth-runs/${runId}/${ROLE}-0-${sha256(bytes)}.png`,
  );
  assert.deepEqual(prepared.locator, planned.locator);
  assert.deepEqual(
    {
      runId: prepared.runId,
      role: prepared.role,
      ordinal: prepared.ordinal,
      sha256: prepared.sha256,
      extension: prepared.extension,
      filename: prepared.filename,
      subfolder: prepared.subfolder,
      relativePath: prepared.relativePath,
      locator: prepared.locator,
    },
    {
      runId: planned.runId,
      role: planned.role,
      ordinal: planned.ordinal,
      sha256: planned.sha256,
      extension: planned.extension,
      filename: planned.filename,
      subfolder: planned.subfolder,
      relativePath: planned.relativePath,
      locator: planned.locator,
    },
  );
  assert.equal(planned.selector, prepared.relativePath);
  assert.deepEqual(
    await runInputs.stageWorkflowPackageRunInput({
      runId,
      role: ROLE,
      ordinal: 0,
      mediaKind: MEDIA_KIND,
      sourcePath,
      extension: "png",
      expectedSource: { sha256: sha256(bytes), byteLength: bytes.length },
    }),
    prepared,
  );
  assert.deepEqual(await fs.readFile(path.join(inputDir, prepared.relativePath)), bytes);
  assert.equal((await fs.stat(path.join(inputDir, prepared.relativePath))).mode & 0o777, 0o444);
  assert.equal(
    (await fs.readdir(path.dirname(path.join(inputDir, prepared.relativePath))))
      .some((name) => name.endsWith(".tmp")),
    false,
  );
});

test("staging rejects changed identity, symlink sources, and non-regular destinations", async () => {
  const runId = nextRunId();
  const bytes = Buffer.from("original bytes");
  const sourcePath = path.join(tmp, `${runId}.png`);
  await fs.writeFile(sourcePath, bytes);
  await assert.rejects(
    runInputs.stageWorkflowPackageRunInput({
      runId,
      role: ROLE,
      ordinal: 0,
      mediaKind: MEDIA_KIND,
      sourcePath,
      extension: "png",
      expectedSource: { sha256: "f".repeat(64), byteLength: bytes.length },
    }),
    /source identity differs/i,
  );

  const symlinkPath = path.join(tmp, `${runId}-link.png`);
  await fs.symlink(sourcePath, symlinkPath);
  await assert.rejects(
    runInputs.stageWorkflowPackageRunInput({
      runId,
      role: ROLE,
      ordinal: 0,
      mediaKind: MEDIA_KIND,
      sourcePath: symlinkPath,
      extension: "png",
      expectedSource: { sha256: sha256(bytes), byteLength: bytes.length },
    }),
    /source.*symbolic link|regular file/i,
  );

  const destination = runInputs.workflowPackageRunInputAbsolutePath({
    runId,
    role: ROLE,
    ordinal: 0,
    sha256: sha256(bytes),
    extension: "png",
  });
  await fs.mkdir(path.dirname(destination), { recursive: true });
  await fs.symlink(sourcePath, destination);
  await assert.rejects(
    runInputs.stageWorkflowPackageRunInput({
      runId,
      role: ROLE,
      ordinal: 0,
      mediaKind: MEDIA_KIND,
      sourcePath,
      extension: "png",
      expectedSource: { sha256: sha256(bytes), byteLength: bytes.length },
    }),
    /destination.*regular file|symbolic link/i,
  );
  assert.equal((await fs.lstat(destination)).isSymbolicLink(), true);
});

test("staging rejects source bytes that have a hardlink alias", async () => {
  const runId = nextRunId();
  const bytes = Buffer.from("hardlinked source bytes");
  const sourcePath = path.join(tmp, `${runId}-hardlinked-source.png`);
  const aliasPath = path.join(tmp, `${runId}-hardlinked-alias.png`);
  await fs.writeFile(sourcePath, bytes);
  await fs.link(sourcePath, aliasPath);

  await assert.rejects(
    runInputs.stageWorkflowPackageRunInput({
      runId,
      role: ROLE,
      ordinal: 0,
      mediaKind: MEDIA_KIND,
      sourcePath,
      extension: "png",
      expectedSource: { sha256: sha256(bytes), byteLength: bytes.length },
    }),
    /single link|hardlink|one link/i,
  );
});

test("one Run role and ordinal can never stage two different immutable bindings", async () => {
  const runId = nextRunId();
  const firstBytes = Buffer.from("first immutable binding");
  const secondBytes = Buffer.from("second immutable binding");
  const firstSource = path.join(tmp, `${runId}-first.png`);
  const secondSource = path.join(tmp, `${runId}-second.png`);
  await Promise.all([
    fs.writeFile(firstSource, firstBytes),
    fs.writeFile(secondSource, secondBytes),
  ]);

  const attempts = await Promise.allSettled([
    runInputs.stageWorkflowPackageRunInput({
      runId,
      role: ROLE,
      ordinal: 0,
      mediaKind: MEDIA_KIND,
      sourcePath: firstSource,
      extension: "png",
      expectedSource: { sha256: sha256(firstBytes), byteLength: firstBytes.length },
    }),
    runInputs.stageWorkflowPackageRunInput({
      runId,
      role: ROLE,
      ordinal: 0,
      mediaKind: MEDIA_KIND,
      sourcePath: secondSource,
      extension: "png",
      expectedSource: { sha256: sha256(secondBytes), byteLength: secondBytes.length },
    }),
  ]);
  assert.equal(attempts.filter((attempt) => attempt.status === "fulfilled").length, 1);
  assert.equal(attempts.filter((attempt) => attempt.status === "rejected").length, 1);
  assert.match(
    attempts.find((attempt) => attempt.status === "rejected").reason.message,
    /immutable binding conflict/i,
  );
  const runDirectory = path.join(inputDir, "zerobandwidth-runs", runId);
  assert.equal(
    (await fs.readdir(runDirectory)).filter((name) => name.startsWith(`${ROLE}-0-`)).length,
    1,
  );
  assert.equal(
    (await fs.stat(path.join(runDirectory, `.${ROLE}-0.binding.json`))).mode & 0o777,
    0o444,
  );

  const loserBytes = attempts[0].status === "fulfilled" ? secondBytes : firstBytes;
  const loserSource = attempts[0].status === "fulfilled" ? secondSource : firstSource;
  await assert.rejects(
    runInputs.stageWorkflowPackageRunInput({
      runId,
      role: ROLE,
      ordinal: 0,
      mediaKind: MEDIA_KIND,
      sourcePath: loserSource,
      extension: "png",
      expectedSource: { sha256: sha256(loserBytes), byteLength: loserBytes.length },
    }),
    /immutable binding conflict/i,
  );
});

test("distinct role and ordinal identities cannot collide by filename prefix", async () => {
  const runId = nextRunId();
  const first = await stageFixture({ runId, role: "source-1", ordinal: 0 });
  const second = await stageFixture({
    runId,
    role: "source",
    ordinal: 1,
    bytes: Buffer.from("second non-colliding binding"),
  });

  assert.notEqual(first.prepared.relativePath, second.prepared.relativePath);
  assert.deepEqual(
    await fs.readFile(path.join(inputDir, first.prepared.relativePath)),
    first.bytes,
  );
  assert.deepEqual(
    await fs.readFile(path.join(inputDir, second.prepared.relativePath)),
    second.bytes,
  );
});

test("Run input namespace accepts only canonical lowercase UUID-v4 Run ids", () => {
  for (const runId of [
    "00000000-0000-1000-8000-000000000001",
    "00000000-0000-4000-1000-000000000001",
    "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa".toUpperCase(),
    "safe-but-not-a-run",
  ]) {
    assert.throws(
      () => runInputs.workflowPackageRunInputAbsolutePath({
        runId,
        role: ROLE,
        ordinal: 0,
        sha256: "a".repeat(64),
        extension: "png",
      }),
      /canonical lowercase UUID v4/i,
    );
  }
});

test("general Comfy input helpers cannot write, copy, or remove reserved Run inputs", async () => {
  const selector = "zerobandwidth-runs/run/source-image-0-deadbeef.png";
  const sourcePath = path.join(tmp, "ordinary-source.png");
  await fs.writeFile(sourcePath, "ordinary");
  await assert.rejects(comfyIo.saveInputFile(selector, Buffer.from("x")), /reserved/i);
  await assert.rejects(comfyIo.copyInputFile(selector, sourcePath), /reserved/i);
  await assert.rejects(
    comfyIo.removeInputFile({
      filename: "source-image-0-deadbeef.png",
      subfolder: "zerobandwidth-runs/run",
      type: "input",
    }),
    /reserved/i,
  );
  assert.equal(runInputs.isWorkflowPackageRunInputPath(selector), true);
  assert.equal(runInputs.isWorkflowPackageRunInputPath(`x/../${selector}`), true);
  assert.equal(runInputs.isWorkflowPackageRunInputPath("ordinary/input.png"), false);
});

test("general Comfy input helpers cannot follow a symlink alias into reserved Run inputs", async () => {
  const namespace = path.join(inputDir, "zerobandwidth-runs");
  const runDirectory = path.join(namespace, nextRunId());
  const alias = path.join(inputDir, "ordinary-alias");
  const sourcePath = path.join(tmp, "ordinary-alias-source.png");
  await fs.mkdir(runDirectory, { recursive: true });
  await fs.symlink(namespace, alias);
  await fs.writeFile(sourcePath, "ordinary");

  await assert.rejects(
    comfyIo.saveInputFile(
      `ordinary-alias/${path.basename(runDirectory)}/saved.png`,
      Buffer.from("x"),
    ),
    /reserved/i,
  );
  await assert.rejects(
    comfyIo.copyInputFile(
      `ordinary-alias/${path.basename(runDirectory)}/copied.png`,
      sourcePath,
    ),
    /reserved/i,
  );
  await assert.rejects(fs.access(path.join(runDirectory, "saved.png")));
  await assert.rejects(fs.access(path.join(runDirectory, "copied.png")));
});

test("general Comfy input helpers cannot mutate reserved bytes through hardlink aliases", async () => {
  const { prepared, bytes } = await stageFixture();
  const artifact = path.join(inputDir, prepared.relativePath);
  const saveAlias = path.join(inputDir, "ordinary-save-hardlink.png");
  const copyAlias = path.join(inputDir, "ordinary-copy-hardlink.png");
  const sourcePath = path.join(tmp, "ordinary-hardlink-copy-source.png");
  await fs.chmod(artifact, 0o644);
  await fs.link(artifact, saveAlias);
  await fs.link(artifact, copyAlias);
  await fs.writeFile(sourcePath, "replacement");

  await assert.rejects(
    comfyIo.saveInputFile("ordinary-save-hardlink.png", Buffer.from("replacement")),
    /hardlink|multiple links|reserved/i,
  );
  await assert.rejects(
    comfyIo.copyInputFile("ordinary-copy-hardlink.png", sourcePath),
    /hardlink|multiple links|reserved/i,
  );
  assert.deepEqual(await fs.readFile(artifact), bytes);
});

test("general Comfy input helpers remain input-contained through path selectors", async () => {
  const sourcePath = path.join(tmp, "path-escape-source.png");
  const escapedSave = path.join(tmp, "escaped-save.png");
  const escapedCopy = path.join(tmp, "escaped-copy.png");
  await fs.writeFile(sourcePath, "ordinary source");

  await assert.rejects(
    comfyIo.saveInputFile("../escaped-save.png", Buffer.from("escaped")),
    /outside the configured input/i,
  );
  await assert.rejects(
    comfyIo.copyInputFile("../escaped-copy.png", sourcePath),
    /outside the configured input/i,
  );
  await assert.rejects(fs.access(escapedSave));
  await assert.rejects(fs.access(escapedCopy));
});

test("general Comfy input helpers preserve ordinary in-root symlink behavior", async () => {
  const target = path.join(inputDir, "ordinary-target.png");
  const alias = path.join(inputDir, "ordinary-link.png");
  const sourcePath = path.join(tmp, "ordinary-link-source.png");
  await fs.mkdir(inputDir, { recursive: true });
  await fs.writeFile(target, "initial");
  await fs.symlink(path.basename(target), alias);
  await fs.writeFile(sourcePath, "copied through alias");

  assert.deepEqual(
    await comfyIo.saveInputFile("ordinary-link.png", Buffer.from("saved through alias")),
    { filename: "ordinary-link.png", subfolder: "", type: "input" },
  );
  assert.equal(await fs.readFile(target, "utf8"), "saved through alias");
  assert.equal((await fs.lstat(alias)).isSymbolicLink(), true);

  assert.deepEqual(
    await comfyIo.copyInputFile("ordinary-link.png", sourcePath),
    { filename: "ordinary-link.png", subfolder: "", type: "input" },
  );
  assert.equal(await fs.readFile(target, "utf8"), "copied through alias");
  assert.equal((await fs.lstat(alias)).isSymbolicLink(), true);
});

test("general Comfy copy preserves source mode and self-copy contents", async () => {
  const sourcePath = path.join(tmp, "ordinary-mode-source.png");
  const contents = Buffer.from("mode-preserving copy");
  await fs.writeFile(sourcePath, contents);
  await fs.chmod(sourcePath, 0o640);

  await comfyIo.copyInputFile("ordinary-mode-copy.png", sourcePath);
  const destination = path.join(inputDir, "ordinary-mode-copy.png");
  assert.deepEqual(await fs.readFile(destination), contents);
  assert.equal((await fs.stat(destination)).mode & 0o777, 0o640);

  await comfyIo.copyInputFile("ordinary-mode-copy.png", destination);
  assert.deepEqual(await fs.readFile(destination), contents);
  assert.equal((await fs.stat(destination)).mode & 0o777, 0o640);
});

test("registration atomically binds exact receipt evidence and rejects identity rewrites", async () => {
  const { prepared } = await stageFixture();
  const { receiptEventId } = admitAndRegister(prepared);
  const record = runInputs.readWorkflowPackageRunInput({
    runId: prepared.runId,
    role: prepared.role,
    ordinal: prepared.ordinal,
  });
  assert.equal(record.state, "ready");
  assert.equal(record.receiptEventId, receiptEventId);
  assert.equal(record.relativePath, prepared.relativePath);
  assert.equal(runInputs.isWorkflowPackageRunInputReady(record), true);

  const replay = runInputs.registerWorkflowPackageRunInputInCurrentTransaction({
    prepared,
    receiptEventId,
    recordedAt: "2026-07-14T12:00:00.000Z",
  });
  assert.deepEqual(replay, record);
  assert.throws(
    () => db.prepare(
      "UPDATE workflow_package_run_inputs SET artifact_sha256 = ? WHERE run_id = ?",
    ).run("f".repeat(64), prepared.runId),
    /identity.*immutable/i,
  );
  assert.throws(
    () => db.prepare(
      "DELETE FROM workflow_package_run_inputs WHERE run_id = ?",
    ).run(prepared.runId),
    /append-only|cannot be deleted/i,
  );
  assert.throws(
    () => runInputs.registerWorkflowPackageRunInputInCurrentTransaction({
      prepared: { ...prepared, byteLength: prepared.byteLength + 1 },
      receiptEventId,
    }),
    /idempotency conflict|matching present input-artifact/i,
  );
});

test("two canonical input-role events register atomically and activate only as one exact ready set", async () => {
  const runId = nextRunId();
  const reference = (await stageFixture({
    runId,
    role: "reference-image",
    bytes: Buffer.from("exact reference bytes"),
    extension: "jpg",
  })).prepared;
  const source = (await stageFixture({
    runId,
    role: "source-image",
    bytes: Buffer.from("exact source bytes"),
    extension: "png",
  })).prepared;
  let receiptEvents = null;

  const job = jobs.createWorkflowPackageJobAdmitting({
    id: runId,
    resourceType: "item",
    resourceId: `fixture-${runId}`,
    payload: { packageId: "two-input-fixture" },
    initialize(admitted) {
      const initialized = initializeGenerationReceipt({
        runId: admitted.id,
        evidenceEpoch: EPOCH,
        evidence: {
          "workflow-package": {
            state: "present",
            payload: workflowPackageEvidence([
              { role: "reference-image" },
              { role: "source-image" },
            ]),
          },
          "input-artifact": {
            state: "present",
            payload: presentInputPayload(reference),
          },
        },
      });
      const initial = initialized.events.find(
        (event) => event.eventKey === "initial:input-artifact",
      );
      const secondary = appendGenerationReceiptEvidence({
        runId: admitted.id,
        evidenceEpoch: EPOCH,
        eventKey: "artifact:input:source-image:0:present",
        link: "input-artifact",
        state: "present",
        payload: presentInputPayload(source),
      });
      receiptEvents = [...initialized.events, secondary.event];
      const records = runInputs.registerWorkflowPackageRunInputBundleInCurrentTransaction({
        prepared: [source, reference],
        receiptEvents,
        recordedAt: "2026-07-14T12:00:00.000Z",
      });
      assert.deepEqual(records.map((record) => record.role), [
        "reference-image",
        "source-image",
      ]);
      assert.equal(records[0].receiptEventId, initial.eventId);
    },
  });

  assert.deepEqual(
    runInputs.readWorkflowPackageRunInputs(runId).map((input) => [
      input.role,
      input.ordinal,
      input.state,
    ]),
    [
      ["reference-image", 0, "ready"],
      ["source-image", 0, "ready"],
    ],
  );
  assert.deepEqual(
    runInputs.registerWorkflowPackageRunInputBundleInCurrentTransaction({
      prepared: [source, reference],
      receiptEvents,
    }),
    runInputs.readWorkflowPackageRunInputs(runId),
  );
  assert.equal(jobs.activateWorkflowPackageJob({
    id: job.id,
    resourceType: job.resourceType,
    resourceId: job.resourceId,
  })?.status, "queued");
  jobs.updateJob(job.id, { status: "failed", finishedAt: new Date().toISOString() });
});

test("one terminal executed-graph receipt binds every retained input in the same Run bundle", async () => {
  const runId = nextRunId();
  const identity = (await stageFixture({
    runId,
    role: "identity-image",
    bytes: Buffer.from("exact identity bytes"),
    extension: "png",
  })).prepared;
  const wardrobe = (await stageFixture({
    runId,
    role: "wardrobe-image",
    bytes: Buffer.from("exact wardrobe bytes"),
    extension: "png",
  })).prepared;

  const job = jobs.createWorkflowPackageJobAdmitting({
    id: runId,
    resourceType: "character",
    resourceId: `fixture-${runId}`,
    payload: { packageId: "terminal-history-input-bundle-fixture" },
    initialize(admitted) {
      const initialized = initializeGenerationReceipt({
        runId: admitted.id,
        evidenceEpoch: EPOCH,
        evidence: {
          "workflow-package": {
            state: "present",
            payload: workflowPackageEvidence([
              { role: "identity-image" },
              { role: "wardrobe-image" },
            ]),
          },
          "submitted-graph": {
            state: "not-run",
            payload: {
              contractVersion: 1,
              reason: "Fixture candidate has not been accepted.",
              candidateGraphSha256: stableJsonSha256(CANDIDATE_GRAPH),
              candidateGraph: CANDIDATE_GRAPH,
            },
          },
          "input-artifact": {
            state: "present",
            payload: presentInputPayload(identity),
          },
        },
      });
      const wardrobeEvent = appendGenerationReceiptEvidence({
        runId: admitted.id,
        evidenceEpoch: EPOCH,
        eventKey: "artifact:input:wardrobe-image:0:present",
        link: "input-artifact",
        state: "present",
        payload: presentInputPayload(wardrobe),
      });
      runInputs.registerWorkflowPackageRunInputBundleInCurrentTransaction({
        prepared: [identity, wardrobe],
        receiptEvents: [...initialized.events, wardrobeEvent.event],
      });
    },
  });
  assert.equal(jobs.activateWorkflowPackageJob({
    id: job.id,
    resourceType: job.resourceType,
    resourceId: job.resourceId,
  })?.status, "queued");

  const inputIdentities = [identity, wardrobe].map((prepared) => ({
    runId,
    role: prepared.role,
    ordinal: prepared.ordinal,
  }));
  for (const input of inputIdentities) {
    assert.equal(runInputs.retainWorkflowPackageRunInput(input).state, "retained");
  }

  const promptId = `prompt-${runId}`;
  db.prepare("UPDATE cockpit_jobs SET prompt_id = ? WHERE id = ?").run(promptId, runId);
  appendAcceptedGraph(runId, promptId);
  const terminal = appendGenerationReceiptEvidence({
    runId,
    evidenceEpoch: EPOCH,
    eventKey: "executed-graph:terminal",
    link: "executed-graph",
    state: "present",
    payload: {
      contractVersion: 1,
      promptId,
      graphSha256: stableJsonSha256(CANDIDATE_GRAPH),
      graph: CANDIDATE_GRAPH,
    },
  });

  for (const input of inputIdentities) {
    assert.equal(
      runInputs.recordWorkflowPackageRunInputTerminalHistory({
        ...input,
        receiptEventId: terminal.event.eventId,
      }).terminalHistoryEventId,
      terminal.event.eventId,
    );
  }
  assert.deepEqual(
    runInputs.readWorkflowPackageRunInputs(runId).map((input) =>
      input.terminalHistoryEventId),
    [terminal.event.eventId, terminal.event.eventId],
  );
  jobs.updateJob(job.id, { status: "failed", finishedAt: new Date().toISOString() });
});

test("activation rejects a receipt input set missing one declared role", async () => {
  const runId = nextRunId();
  const reference = (await stageFixture({
    runId,
    role: "reference-image",
    bytes: Buffer.from("partial reference bytes"),
    extension: "jpg",
  })).prepared;
  const job = jobs.createWorkflowPackageJobAdmitting({
    id: runId,
    resourceType: "item",
    resourceId: `fixture-${runId}`,
    payload: { packageId: "partial-two-input-fixture" },
    initialize(admitted) {
      const initialized = initializeGenerationReceipt({
        runId: admitted.id,
        evidenceEpoch: EPOCH,
        evidence: {
          "workflow-package": {
            state: "present",
            payload: workflowPackageEvidence([
              { role: "reference-image" },
              { role: "source-image" },
            ]),
          },
          "input-artifact": {
            state: "present",
            payload: presentInputPayload(reference),
          },
        },
      });
      runInputs.registerWorkflowPackageRunInputInCurrentTransaction({
        prepared: reference,
        receiptEventId: initialized.events.find(
          (event) => event.eventKey === "initial:input-artifact",
        ).eventId,
      });
    },
  });

  assert.equal(jobs.activateWorkflowPackageJob({
    id: job.id,
    resourceType: job.resourceType,
    resourceId: job.resourceId,
  }), null);
  assert.equal(jobs.getJob(job.id)?.status, "admitting");
  jobs.failWorkflowPackageJobAdmission({
    id: job.id,
    resourceType: job.resourceType,
    resourceId: job.resourceId,
  }, "Fixture settled.");
});

test("activation rejects an extra receipt-bound role outside the declared input set", async () => {
  const runId = nextRunId();
  const reference = (await stageFixture({
    runId,
    role: "reference-image",
    bytes: Buffer.from("declared reference bytes"),
    extension: "jpg",
  })).prepared;
  const source = (await stageFixture({
    runId,
    role: "source-image",
    bytes: Buffer.from("undeclared source bytes"),
    extension: "png",
  })).prepared;
  const job = jobs.createWorkflowPackageJobAdmitting({
    id: runId,
    resourceType: "item",
    resourceId: `fixture-${runId}`,
    payload: { packageId: "extra-input-fixture" },
    initialize(admitted) {
      const initialized = initializeGenerationReceipt({
        runId: admitted.id,
        evidenceEpoch: EPOCH,
        evidence: {
          "workflow-package": {
            state: "present",
            payload: workflowPackageEvidence([{ role: "reference-image" }]),
          },
          "input-artifact": {
            state: "present",
            payload: presentInputPayload(reference),
          },
        },
      });
      const secondary = appendGenerationReceiptEvidence({
        runId: admitted.id,
        evidenceEpoch: EPOCH,
        eventKey: "artifact:input:source-image:0:present",
        link: "input-artifact",
        state: "present",
        payload: presentInputPayload(source),
      });
      runInputs.registerWorkflowPackageRunInputInCurrentTransaction({
        prepared: reference,
        receiptEventId: initialized.events.find(
          (event) => event.eventKey === "initial:input-artifact",
        ).eventId,
      });
      runInputs.registerWorkflowPackageRunInputInCurrentTransaction({
        prepared: source,
        receiptEventId: secondary.event.eventId,
      });
    },
  });

  assert.equal(jobs.activateWorkflowPackageJob({
    id: job.id,
    resourceType: job.resourceType,
    resourceId: job.resourceId,
  }), null);
  jobs.failWorkflowPackageJobAdmission({
    id: job.id,
    resourceType: job.resourceType,
    resourceId: job.resourceId,
  }, "Fixture settled.");
});

test("registration requires matching present input-artifact receipt evidence", async () => {
  const { prepared } = await stageFixture();
  const job = jobs.createWorkflowPackageJobAdmitting({
    id: prepared.runId,
    resourceType: "item",
    resourceId: `fixture-${prepared.runId}`,
    payload: { packageId: "fixture-package" },
    initialize(admitted) {
      const initialized = initializeGenerationReceipt({
        runId: admitted.id,
        evidenceEpoch: EPOCH,
      });
      const wrong = initialized.events.find((event) => event.link === "intent");
      assert.throws(
        () => runInputs.registerWorkflowPackageRunInputInCurrentTransaction({
          prepared,
          receiptEventId: wrong.eventId,
        }),
        /present input-artifact/i,
      );
    },
  });
  assert.equal(job.id, prepared.runId);
  assert.equal(runInputs.readWorkflowPackageRunInput({
    runId: prepared.runId,
    role: ROLE,
    ordinal: 0,
  }), null);
});

test("registration rejects a canonical later event that rebinds the exact initial binding", async () => {
  const { prepared } = await stageFixture();
  jobs.createWorkflowPackageJobAdmitting({
    id: prepared.runId,
    resourceType: "item",
    resourceId: `fixture-${prepared.runId}`,
    payload: { packageId: "fixture-package" },
    initialize(admitted) {
      initializeGenerationReceipt({
        runId: admitted.id,
        evidenceEpoch: EPOCH,
        evidence: {
          "input-artifact": {
            state: "present",
            payload: presentInputPayload(prepared),
          },
        },
      });
      const later = appendGenerationReceiptEvidence({
        runId: admitted.id,
        evidenceEpoch: EPOCH,
        eventKey: "artifact:input:source-image:0:present",
        link: "input-artifact",
        state: "present",
        payload: presentInputPayload(prepared),
      });
      assert.throws(
        () => runInputs.registerWorkflowPackageRunInputInCurrentTransaction({
          prepared,
          receiptEventId: later.event.eventId,
        }),
        /matching present input-artifact/i,
      );
      const at = "2026-07-14T12:00:00.000Z";
      assert.throws(
        () => db.prepare(
          `INSERT INTO workflow_package_run_inputs (
             run_id, role, ordinal, receipt_event_id, artifact_sha256, byte_length,
             extension, filename, subfolder, relative_path, state, created_at,
             ready_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ready', ?, ?, ?)`,
        ).run(
          prepared.runId,
          prepared.role,
          prepared.ordinal,
          later.event.eventId,
          prepared.sha256,
          prepared.byteLength,
          prepared.extension,
          prepared.filename,
          prepared.subfolder,
          prepared.relativePath,
          at,
          at,
          at,
        ),
        /malformed receipt-bound Workflow Package Run input/i,
      );
    },
  });
  assert.equal(runInputs.readWorkflowPackageRunInput(prepared), null);
});

test("registration failure rolls back the Run, receipt, and input row together", async () => {
  const { prepared } = await stageFixture();
  await fs.rm(path.join(inputDir, prepared.relativePath));
  assert.throws(
    () => jobs.createWorkflowPackageJobAdmitting({
      id: prepared.runId,
      resourceType: "item",
      resourceId: `fixture-${prepared.runId}`,
      payload: { packageId: "fixture-package" },
      initialize(admitted) {
        const initialized = initializeGenerationReceipt({
          runId: admitted.id,
          evidenceEpoch: EPOCH,
          evidence: {
            "input-artifact": {
              state: "present",
              payload: presentInputPayload(prepared),
            },
          },
        });
        runInputs.registerWorkflowPackageRunInputInCurrentTransaction({
          prepared,
          receiptEventId: initialized.events.find(
            (event) => event.link === "input-artifact",
          ).eventId,
        });
      },
    }),
    /not present as a regular file/i,
  );
  assert.equal(jobs.getJob(prepared.runId), null);
  assert.equal(
    db.prepare("SELECT count(*) AS count FROM generation_receipt_events WHERE run_id = ?")
      .get(prepared.runId).count,
    0,
  );
  assert.equal(runInputs.readWorkflowPackageRunInput(prepared), null);
});

test("a failed second-role registration rolls back the first role and the whole admission", async () => {
  const runId = nextRunId();
  const reference = (await stageFixture({
    runId,
    role: "reference-image",
    bytes: Buffer.from("rollback reference bytes"),
    extension: "jpg",
  })).prepared;
  const source = (await stageFixture({
    runId,
    role: "source-image",
    bytes: Buffer.from("rollback source bytes"),
    extension: "png",
  })).prepared;
  await fs.rm(path.join(inputDir, source.relativePath));

  assert.throws(
    () => jobs.createWorkflowPackageJobAdmitting({
      id: runId,
      resourceType: "item",
      resourceId: `fixture-${runId}`,
      payload: { packageId: "two-input-rollback-fixture" },
      initialize(admitted) {
        const initialized = initializeGenerationReceipt({
          runId: admitted.id,
          evidenceEpoch: EPOCH,
          evidence: {
            "workflow-package": {
              state: "present",
              payload: workflowPackageEvidence([
                { role: "reference-image" },
                { role: "source-image" },
              ]),
            },
            "input-artifact": {
              state: "present",
              payload: presentInputPayload(reference),
            },
          },
        });
        const secondary = appendGenerationReceiptEvidence({
          runId: admitted.id,
          evidenceEpoch: EPOCH,
          eventKey: "artifact:input:source-image:0:present",
          link: "input-artifact",
          state: "present",
          payload: presentInputPayload(source),
        });
        runInputs.registerWorkflowPackageRunInputBundleInCurrentTransaction({
          prepared: [source, reference],
          receiptEvents: [...initialized.events, secondary.event],
        });
      },
    }),
    /not present as a regular file/i,
  );
  assert.equal(jobs.getJob(runId), null);
  assert.equal(
    db.prepare("SELECT count(*) AS count FROM generation_receipt_events WHERE run_id = ?")
      .get(runId).count,
    0,
  );
  assert.deepEqual(runInputs.readWorkflowPackageRunInputs(runId), []);
});

test("verify, retain, terminal history, and cleanup preserve bytes until safe", async () => {
  const { prepared } = await stageFixture();
  admitAndRegister(prepared);
  const identity = { runId: prepared.runId, role: ROLE, ordinal: 0 };

  assert.equal((await runInputs.verifyWorkflowPackageRunInput(identity)).state, "ready");
  assert.equal(runInputs.retainWorkflowPackageRunInput(identity).state, "retained");
  assert.equal(runInputs.retainWorkflowPackageRunInput(identity).state, "retained");
  assert.equal((await runInputs.cleanupEligibleWorkflowPackageRunInput(identity)).outcome, "not-eligible");
  assert.throws(
    () => db.prepare(
      `UPDATE workflow_package_run_inputs
       SET state = 'deleting', deleting_at = ?
       WHERE run_id = ? AND role = ? AND ordinal = 0`,
    ).run("2026-07-14T12:00:30.000Z", prepared.runId, ROLE),
    /not cleanup-eligible/i,
  );

  const promptId = `prompt-${prepared.runId}`;
  db.prepare("UPDATE cockpit_jobs SET prompt_id = ? WHERE id = ?").run(promptId, prepared.runId);
  appendAcceptedGraph(prepared.runId, promptId);
  const failedHistory = appendGenerationReceiptEvidence({
    runId: prepared.runId,
    evidenceEpoch: EPOCH,
    eventKey: "executed-graph:failed-fixture",
    link: "intent",
    state: "failed",
    payload: {
      contractVersion: 1,
      promptId,
      failureKind: "execution-failed",
      reason: "Positive failure fixture.",
    },
  });
  assert.throws(
    () => runInputs.recordWorkflowPackageRunInputTerminalHistory({
      ...identity,
      receiptEventId: failedHistory.event.eventId,
    }),
    /exact positive terminal executed-graph/i,
  );
  assert.throws(
    () => db.prepare(
      `UPDATE workflow_package_run_inputs
       SET terminal_history_event_id = ?, terminal_history_at = ?
       WHERE run_id = ? AND role = ? AND ordinal = 0`,
    ).run(
      failedHistory.event.eventId,
      "2026-07-14T12:01:30.000Z",
      prepared.runId,
      ROLE,
    ),
    /terminal history must match exact executed-graph/i,
  );
  const terminalGraph = CANDIDATE_GRAPH;
  const terminal = appendGenerationReceiptEvidence({
    runId: prepared.runId,
    evidenceEpoch: EPOCH,
    eventKey: "executed-graph:terminal",
    link: "executed-graph",
    state: "present",
    payload: {
      contractVersion: 1,
      promptId,
      graphSha256: sha256(Buffer.from(JSON.stringify(terminalGraph))),
      graph: terminalGraph,
    },
  });
  assert.equal(
    runInputs.recordWorkflowPackageRunInputTerminalHistory({
      ...identity,
      receiptEventId: terminal.event.eventId,
    }).terminalHistoryEventId,
    terminal.event.eventId,
  );
  assert.equal(
    (await runInputs.cleanupEligibleWorkflowPackageRunInput(identity)).outcome,
    "not-eligible",
  );
  assert.throws(
    () => db.prepare(
      `UPDATE workflow_package_run_inputs
       SET state = 'deleting', deleting_at = ?
       WHERE run_id = ? AND role = ? AND ordinal = 0`,
    ).run("2026-07-14T12:01:45.000Z", prepared.runId, ROLE),
    /not cleanup-eligible/i,
  );
  const terminalAt = "2026-07-14T12:02:00.000Z";
  db.prepare(
    `UPDATE cockpit_jobs
     SET status = 'succeeded', finished_at = ?, updated_at = ? WHERE id = ?`,
  ).run(terminalAt, terminalAt, prepared.runId);
  const cleaned = await runInputs.cleanupEligibleWorkflowPackageRunInput(identity);
  assert.equal(cleaned.outcome, "deleted");
  await assert.rejects(fs.access(path.join(inputDir, prepared.relativePath)));
  assert.equal(
    (await runInputs.cleanupEligibleWorkflowPackageRunInput(identity)).outcome,
    "already-deleted",
  );
  assert.equal(runInputs.readWorkflowPackageRunInput(identity).state, "deleted");
});

test("exact terminal history records on a retained-origin quarantine without blessing or deleting it", async () => {
  const { prepared } = await stageFixture();
  admitAndRegister(prepared);
  const identity = { runId: prepared.runId, role: ROLE, ordinal: 0 };
  const retained = runInputs.retainWorkflowPackageRunInput(identity);
  const file = path.join(inputDir, prepared.relativePath);
  await fs.chmod(file, 0o644);
  await fs.writeFile(file, "tampered after submission boundary");

  await assert.rejects(
    runInputs.verifyWorkflowPackageRunInput(identity),
    /quarantined|identity differs/i,
  );
  const quarantined = runInputs.readWorkflowPackageRunInput(identity);
  assert.equal(quarantined.state, "quarantined");
  assert.equal(quarantined.retainedAt, retained.retainedAt);
  assert.match(quarantined.quarantineReason, /identity differs/i);

  const promptId = `prompt-${prepared.runId}`;
  db.prepare("UPDATE cockpit_jobs SET prompt_id = ? WHERE id = ?")
    .run(promptId, prepared.runId);
  appendAcceptedGraph(prepared.runId, promptId);
  const terminal = appendGenerationReceiptEvidence({
    runId: prepared.runId,
    evidenceEpoch: EPOCH,
    eventKey: "executed-graph:terminal",
    link: "executed-graph",
    state: "present",
    payload: {
      contractVersion: 1,
      promptId,
      graphSha256: stableJsonSha256(CANDIDATE_GRAPH),
      graph: CANDIDATE_GRAPH,
    },
  });

  const recorded = runInputs.recordWorkflowPackageRunInputTerminalHistory({
    ...identity,
    receiptEventId: terminal.event.eventId,
  });
  assert.equal(recorded.state, "quarantined");
  assert.equal(recorded.terminalHistoryEventId, terminal.event.eventId);
  assert.equal(recorded.quarantinedAt, quarantined.quarantinedAt);
  assert.equal(recorded.quarantineReason, quarantined.quarantineReason);
  assert.deepEqual(
    runInputs.recordWorkflowPackageRunInputTerminalHistory({
      ...identity,
      receiptEventId: terminal.event.eventId,
    }),
    recorded,
  );

  const terminalAt = "2026-07-14T12:02:15.000Z";
  db.prepare(
    `UPDATE cockpit_jobs
     SET status = 'failed', finished_at = ?, updated_at = ? WHERE id = ?`,
  ).run(terminalAt, terminalAt, prepared.runId);
  assert.equal(
    (await runInputs.cleanupEligibleWorkflowPackageRunInput(identity)).outcome,
    "quarantined",
  );
  assert.equal(
    runInputs.readWorkflowPackageRunInput(identity).state,
    "quarantined",
  );
  assert.equal(await fs.readFile(file, "utf8"), "tampered after submission boundary");
});

test("a pre-retention quarantine cannot acquire terminal-history authority", async () => {
  const { prepared } = await stageFixture();
  admitAndRegister(prepared);
  const identity = { runId: prepared.runId, role: ROLE, ordinal: 0 };
  const file = path.join(inputDir, prepared.relativePath);
  await fs.chmod(file, 0o644);
  await fs.writeFile(file, "tampered before submission boundary");
  await assert.rejects(
    runInputs.verifyWorkflowPackageRunInput(identity),
    /quarantined|identity differs/i,
  );
  assert.equal(runInputs.readWorkflowPackageRunInput(identity).retainedAt, null);

  const promptId = `prompt-${prepared.runId}`;
  db.prepare("UPDATE cockpit_jobs SET prompt_id = ? WHERE id = ?")
    .run(promptId, prepared.runId);
  appendAcceptedGraph(prepared.runId, promptId);
  const terminal = appendGenerationReceiptEvidence({
    runId: prepared.runId,
    evidenceEpoch: EPOCH,
    eventKey: "executed-graph:terminal",
    link: "executed-graph",
    state: "present",
    payload: {
      contractVersion: 1,
      promptId,
      graphSha256: stableJsonSha256(CANDIDATE_GRAPH),
      graph: CANDIDATE_GRAPH,
    },
  });

  assert.throws(
    () => runInputs.recordWorkflowPackageRunInputTerminalHistory({
      ...identity,
      receiptEventId: terminal.event.eventId,
    }),
    /must have been retained/i,
  );
  assert.throws(
    () => db.prepare(
      `UPDATE workflow_package_run_inputs
       SET terminal_history_event_id = ?, terminal_history_at = ?, updated_at = ?
       WHERE run_id = ? AND role = ? AND ordinal = 0`,
    ).run(
      terminal.event.eventId,
      "2026-07-14T12:02:20.000Z",
      "2026-07-14T12:02:20.000Z",
      prepared.runId,
      ROLE,
    ),
    /retained submission provenance/i,
  );
  const quarantined = runInputs.readWorkflowPackageRunInput(identity);
  assert.equal(quarantined.state, "quarantined");
  assert.equal(quarantined.terminalHistoryEventId, null);
});

test("terminal-history cleanup revalidates the exact current Run prompt", async () => {
  const { prepared } = await stageFixture();
  admitAndRegister(prepared);
  const identity = { runId: prepared.runId, role: ROLE, ordinal: 0 };
  runInputs.retainWorkflowPackageRunInput(identity);
  const originalPromptId = `prompt-${prepared.runId}`;
  db.prepare("UPDATE cockpit_jobs SET prompt_id = ? WHERE id = ?")
    .run(originalPromptId, prepared.runId);
  appendAcceptedGraph(prepared.runId, originalPromptId);
  const terminal = appendGenerationReceiptEvidence({
    runId: prepared.runId,
    evidenceEpoch: EPOCH,
    eventKey: "executed-graph:terminal",
    link: "executed-graph",
    state: "present",
    payload: {
      contractVersion: 1,
      promptId: originalPromptId,
      graphSha256: stableJsonSha256(CANDIDATE_GRAPH),
      graph: CANDIDATE_GRAPH,
    },
  });
  runInputs.recordWorkflowPackageRunInputTerminalHistory({
    ...identity,
    receiptEventId: terminal.event.eventId,
  });
  const terminalAt = "2026-07-14T12:02:30.000Z";
  db.prepare(
    `UPDATE cockpit_jobs
     SET status = 'succeeded', prompt_id = ?, finished_at = ?, updated_at = ?
     WHERE id = ?`,
  ).run(`different-${originalPromptId}`, terminalAt, terminalAt, prepared.runId);

  assert.throws(
    () => db.prepare(
      `UPDATE workflow_package_run_inputs
       SET state = 'deleting', deleting_at = ?
       WHERE run_id = ? AND role = ? AND ordinal = 0`,
    ).run(terminalAt, prepared.runId, ROLE),
    /not cleanup-eligible/i,
  );
  assert.equal(
    (await runInputs.cleanupEligibleWorkflowPackageRunInput(identity)).outcome,
    "not-eligible",
  );
  await fs.access(path.join(inputDir, prepared.relativePath));
});

test("canonical positive failed terminal history releases an exact retained input", async () => {
  const { prepared } = await stageFixture();
  admitAndRegister(prepared);
  const identity = { runId: prepared.runId, role: ROLE, ordinal: 0 };
  runInputs.retainWorkflowPackageRunInput(identity);
  const promptId = `prompt-${prepared.runId}`;
  db.prepare("UPDATE cockpit_jobs SET prompt_id = ? WHERE id = ?")
    .run(promptId, prepared.runId);
  appendAcceptedGraph(prepared.runId, promptId);
  const terminal = appendGenerationReceiptEvidence({
    runId: prepared.runId,
    evidenceEpoch: EPOCH,
    eventKey: "executed-graph:terminal",
    link: "executed-graph",
    state: "failed",
    payload: {
      contractVersion: 1,
      promptId,
      failureKind: "execution-failed",
      reason: "ComfyUI positively reported terminal execution failure.",
    },
  });
  assert.equal(
    runInputs.recordWorkflowPackageRunInputTerminalHistory({
      ...identity,
      receiptEventId: terminal.event.eventId,
    }).terminalHistoryEventId,
    terminal.event.eventId,
  );
  const terminalAt = "2026-07-14T12:02:45.000Z";
  db.prepare(
    `UPDATE cockpit_jobs
     SET status = 'failed', last_error = 'execution failed', finished_at = ?, updated_at = ?
     WHERE id = ?`,
  ).run(terminalAt, terminalAt, prepared.runId);

  assert.equal(
    (await runInputs.cleanupEligibleWorkflowPackageRunInput(identity)).outcome,
    "deleted",
  );
  await assert.rejects(fs.access(path.join(inputDir, prepared.relativePath)));
});

test("malformed present terminal graph is never cleanup authority", async () => {
  const { prepared } = await stageFixture();
  admitAndRegister(prepared);
  const identity = { runId: prepared.runId, role: ROLE, ordinal: 0 };
  runInputs.retainWorkflowPackageRunInput(identity);
  const promptId = `prompt-${prepared.runId}`;
  db.prepare("UPDATE cockpit_jobs SET prompt_id = ? WHERE id = ?")
    .run(promptId, prepared.runId);
  appendAcceptedGraph(prepared.runId, promptId);
  const forgedGraph = { forged: { class_type: "DifferentGraph", inputs: {} } };
  const malformed = appendGenerationReceiptEvidence({
    runId: prepared.runId,
    evidenceEpoch: EPOCH,
    eventKey: "executed-graph:terminal",
    link: "executed-graph",
    state: "present",
    payload: {
      contractVersion: 1,
      promptId,
      graphSha256: stableJsonSha256(forgedGraph),
      graph: forgedGraph,
    },
  });

  assert.throws(
    () => runInputs.recordWorkflowPackageRunInputTerminalHistory({
      ...identity,
      receiptEventId: malformed.event.eventId,
    }),
    /exact positive terminal executed-graph/i,
  );
  assert.throws(
    () => db.prepare(
      `UPDATE workflow_package_run_inputs
       SET terminal_history_event_id = ?, terminal_history_at = ?
       WHERE run_id = ? AND role = ? AND ordinal = 0`,
    ).run(
      malformed.event.eventId,
      "2026-07-14T12:02:47.000Z",
      prepared.runId,
      ROLE,
    ),
    /terminal history must match exact executed-graph/i,
  );
  const terminalAt = "2026-07-14T12:02:48.000Z";
  db.prepare(
    `UPDATE cockpit_jobs
     SET status = 'succeeded', finished_at = ?, updated_at = ? WHERE id = ?`,
  ).run(terminalAt, terminalAt, prepared.runId);
  assert.equal(
    (await runInputs.cleanupEligibleWorkflowPackageRunInput(identity)).outcome,
    "not-eligible",
  );
  await fs.access(path.join(inputDir, prepared.relativePath));
});

test("terminal pre-submit Runs are cleanup-eligible without fabricated history", async () => {
  const { prepared } = await stageFixture();
  const { job } = admitAndRegister(prepared);
  const identity = { runId: prepared.runId, role: ROLE, ordinal: 0 };
  jobs.failWorkflowPackageJobAdmission(
    { id: job.id, resourceType: job.resourceType, resourceId: job.resourceId },
    "Fixture failed before submission.",
  );
  const cleaned = await runInputs.cleanupEligibleWorkflowPackageRunInput(identity);
  assert.equal(cleaned.outcome, "deleted");
  assert.equal(runInputs.readWorkflowPackageRunInput(identity).terminalHistoryEventId, null);
});

test("exact replay cannot resurrect a deleted Run input", async () => {
  const { prepared, sourcePath } = await stageFixture();
  const { job, receiptEventId } = admitAndRegister(prepared);
  jobs.failWorkflowPackageJobAdmission(
    { id: job.id, resourceType: job.resourceType, resourceId: job.resourceId },
    "Fixture failed before submission.",
  );
  assert.equal(
    (await runInputs.cleanupEligibleWorkflowPackageRunInput(prepared)).outcome,
    "deleted",
  );
  const artifact = path.join(inputDir, prepared.relativePath);

  await assert.rejects(
    runInputs.stageWorkflowPackageRunInput({
      runId: prepared.runId,
      role: prepared.role,
      ordinal: prepared.ordinal,
      mediaKind: prepared.mediaKind,
      sourcePath,
      extension: prepared.extension,
      expectedSource: { sha256: prepared.sha256, byteLength: prepared.byteLength },
    }),
    /cannot be replayed from deleted|deleted.*replay/i,
  );
  await assert.rejects(fs.access(artifact));

  await fs.copyFile(sourcePath, artifact);
  assert.throws(
    () => runInputs.registerWorkflowPackageRunInputInCurrentTransaction({
      prepared,
      receiptEventId,
    }),
    /cannot be replayed from deleted|deleted.*replay/i,
  );
});

test("stage and registration reject deleting and quarantined lifecycle replay", async () => {
  for (const lifecycle of ["deleting", "quarantined"]) {
    const { prepared, sourcePath } = await stageFixture();
    const { job, receiptEventId } = admitAndRegister(prepared);
    if (lifecycle === "deleting") {
      jobs.failWorkflowPackageJobAdmission(
        { id: job.id, resourceType: job.resourceType, resourceId: job.resourceId },
        "Fixture failed before submission.",
      );
      db.prepare(
        `UPDATE workflow_package_run_inputs
         SET state = 'deleting', deleting_at = ?
         WHERE run_id = ? AND role = ? AND ordinal = ?`,
      ).run(
        "2026-07-14T12:02:50.000Z",
        prepared.runId,
        prepared.role,
        prepared.ordinal,
      );
    } else {
      db.prepare(
        `UPDATE workflow_package_run_inputs
         SET state = 'quarantined', quarantined_at = ?, quarantine_reason = ?
         WHERE run_id = ? AND role = ? AND ordinal = ?`,
      ).run(
        "2026-07-14T12:02:55.000Z",
        "Fixture quarantine.",
        prepared.runId,
        prepared.role,
        prepared.ordinal,
      );
    }

    await assert.rejects(
      runInputs.stageWorkflowPackageRunInput({
        runId: prepared.runId,
        role: prepared.role,
        ordinal: prepared.ordinal,
        mediaKind: prepared.mediaKind,
        sourcePath,
        extension: prepared.extension,
        expectedSource: { sha256: prepared.sha256, byteLength: prepared.byteLength },
      }),
      new RegExp(`cannot be replayed from ${lifecycle}`, "i"),
    );
    assert.throws(
      () => runInputs.registerWorkflowPackageRunInputInCurrentTransaction({
        prepared,
        receiptEventId,
      }),
      new RegExp(`cannot be replayed from ${lifecycle}`, "i"),
    );
  }
});

function submissionResult(runId, overrides = {}) {
  return {
    workflowPackageSubmission: {
      contractVersion: 1,
      phase: "submitting",
      promptId: runId,
      candidateGraphSha256: stableJsonSha256(CANDIDATE_GRAPH),
      candidateGraph: CANDIDATE_GRAPH,
      ...overrides.submission,
    },
    workflowPackageTerminalIntent: {
      contractVersion: 1,
      status: "failed",
      kind: "submission-rejected",
      reason: "ComfyUI definitively rejected the exact graph.",
      recordedAt: "2026-07-14T12:03:00.000Z",
      ...overrides.intent,
    },
  };
}

test("a terminal durable submission-rejected intent is cleanup authority without history", async () => {
  const { prepared } = await stageFixture();
  admitAndRegister(prepared);
  const identity = { runId: prepared.runId, role: ROLE, ordinal: 0 };
  runInputs.retainWorkflowPackageRunInput(identity);
  const terminalAt = "2026-07-14T12:04:00.000Z";
  db.prepare(
    `UPDATE cockpit_jobs
     SET status = 'failed', prompt_id = ?, result_json = ?,
         last_error = 'definite rejection', finished_at = ?, updated_at = ?
     WHERE id = ?`,
  ).run(
    prepared.runId,
    JSON.stringify(submissionResult(prepared.runId)),
    terminalAt,
    terminalAt,
    prepared.runId,
  );

  const cleaned = await runInputs.cleanupEligibleWorkflowPackageRunInput(identity);
  assert.equal(cleaned.outcome, "deleted");
  assert.equal(cleaned.input.terminalHistoryEventId, null);
  await assert.rejects(fs.access(path.join(inputDir, prepared.relativePath)));
});

test("submission-rejected cleanup requires the exact candidate graph digest", async () => {
  const { prepared } = await stageFixture();
  admitAndRegister(prepared);
  const identity = { runId: prepared.runId, role: ROLE, ordinal: 0 };
  runInputs.retainWorkflowPackageRunInput(identity);
  const terminalAt = "2026-07-14T12:04:30.000Z";
  db.prepare(
    `UPDATE cockpit_jobs
     SET status = 'failed', prompt_id = ?, result_json = ?,
         last_error = 'forged rejection', finished_at = ?, updated_at = ?
     WHERE id = ?`,
  ).run(
    prepared.runId,
    JSON.stringify(submissionResult(prepared.runId, {
      submission: { candidateGraphSha256: "c".repeat(64) },
    })),
    terminalAt,
    terminalAt,
    prepared.runId,
  );

  assert.throws(
    () => db.prepare(
      `UPDATE workflow_package_run_inputs
       SET state = 'deleting', deleting_at = ?
       WHERE run_id = ? AND role = ? AND ordinal = 0`,
    ).run(terminalAt, prepared.runId, ROLE),
    /not cleanup-eligible/i,
  );
  const cleanup = await runInputs.cleanupEligibleWorkflowPackageRunInput(identity);
  assert.equal(cleanup.outcome, "not-eligible");
  await fs.access(path.join(inputDir, prepared.relativePath));
});

test("submission-rejected intent cannot override an accepted submission receipt", async () => {
  const { prepared } = await stageFixture();
  admitAndRegister(prepared);
  const identity = { runId: prepared.runId, role: ROLE, ordinal: 0 };
  runInputs.retainWorkflowPackageRunInput(identity);
  appendAcceptedGraph(prepared.runId, prepared.runId);
  const terminalAt = "2026-07-14T12:04:40.000Z";
  db.prepare(
    `UPDATE cockpit_jobs
     SET status = 'failed', prompt_id = ?, result_json = ?,
         last_error = 'stale rejection', finished_at = ?, updated_at = ?
     WHERE id = ?`,
  ).run(
    prepared.runId,
    JSON.stringify(submissionResult(prepared.runId)),
    terminalAt,
    terminalAt,
    prepared.runId,
  );

  assert.throws(
    () => db.prepare(
      `UPDATE workflow_package_run_inputs
       SET state = 'deleting', deleting_at = ?
       WHERE run_id = ? AND role = ? AND ordinal = 0`,
    ).run(terminalAt, prepared.runId, ROLE),
    /not cleanup-eligible/i,
  );
  assert.equal(
    (await runInputs.cleanupEligibleWorkflowPackageRunInput(identity)).outcome,
    "not-eligible",
  );
  await fs.access(path.join(inputDir, prepared.relativePath));
});

test("ambiguous, absent, runtime-failure, and stopped intents are never rejection cleanup authority", async () => {
  const cases = [
    {
      name: "ambiguous",
      status: "failed",
      result(runId) {
        return submissionResult(runId, { submission: { phase: "ambiguous" } });
      },
    },
    {
      name: "absent terminal intent",
      status: "failed",
      result(runId) {
        const value = submissionResult(runId);
        delete value.workflowPackageTerminalIntent;
        return value;
      },
    },
    {
      name: "runtime failure",
      status: "failed",
      result(runId) {
        return submissionResult(runId, { intent: { kind: "runtime-failure" } });
      },
    },
    {
      name: "stopped",
      status: "stopped",
      result(runId) {
        return submissionResult(runId, { intent: { status: "stopped" } });
      },
    },
  ];

  for (const candidate of cases) {
    const { prepared } = await stageFixture();
    admitAndRegister(prepared);
    const identity = { runId: prepared.runId, role: ROLE, ordinal: 0 };
    runInputs.retainWorkflowPackageRunInput(identity);
    const terminalAt = "2026-07-14T12:05:00.000Z";
    db.prepare(
      `UPDATE cockpit_jobs
       SET status = ?, prompt_id = ?, result_json = ?, finished_at = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      candidate.status,
      prepared.runId,
      JSON.stringify(candidate.result(prepared.runId)),
      terminalAt,
      terminalAt,
      prepared.runId,
    );
    assert.equal(
      (await runInputs.cleanupEligibleWorkflowPackageRunInput(identity)).outcome,
      "not-eligible",
      candidate.name,
    );
    assert.throws(
      () => db.prepare(
        `UPDATE workflow_package_run_inputs
         SET state = 'deleting', deleting_at = ?
         WHERE run_id = ? AND role = ? AND ordinal = 0`,
      ).run(terminalAt, prepared.runId, ROLE),
      /not cleanup-eligible/i,
      candidate.name,
    );
    await fs.access(path.join(inputDir, prepared.relativePath));
  }
});

test("integrity failure quarantines rather than deleting the path", async () => {
  const { prepared } = await stageFixture();
  const { job } = admitAndRegister(prepared);
  const identity = { runId: prepared.runId, role: ROLE, ordinal: 0 };
  jobs.failWorkflowPackageJobAdmission(
    { id: job.id, resourceType: job.resourceType, resourceId: job.resourceId },
    "Fixture failed before submission.",
  );
  const file = path.join(inputDir, prepared.relativePath);
  await fs.chmod(file, 0o644);
  await fs.writeFile(file, "tampered bytes");

  await assert.rejects(
    runInputs.verifyWorkflowPackageRunInput(identity),
    /quarantined|identity differs/i,
  );
  assert.equal(runInputs.readWorkflowPackageRunInput(identity).state, "quarantined");
  assert.equal((await runInputs.cleanupEligibleWorkflowPackageRunInput(identity)).outcome, "quarantined");
  assert.equal(await fs.readFile(file, "utf8"), "tampered bytes");
});

test("cleanup quarantines a hardlinked artifact without deleting either alias", async () => {
  const { prepared, bytes } = await stageFixture();
  const { job } = admitAndRegister(prepared);
  jobs.failWorkflowPackageJobAdmission(
    { id: job.id, resourceType: job.resourceType, resourceId: job.resourceId },
    "Fixture failed before submission.",
  );
  const artifact = path.join(inputDir, prepared.relativePath);
  const alias = path.join(tmp, `${prepared.runId}-artifact-alias.png`);
  await fs.link(artifact, alias);

  const cleanup = await runInputs.cleanupEligibleWorkflowPackageRunInput(prepared);
  assert.equal(cleanup.outcome, "quarantined");
  assert.deepEqual(await fs.readFile(artifact), bytes);
  assert.deepEqual(await fs.readFile(alias), bytes);
});

test("verification quarantines a hardlinked binding claim", async () => {
  const { prepared, bytes } = await stageFixture();
  admitAndRegister(prepared);
  const artifact = path.join(inputDir, prepared.relativePath);
  const binding = path.join(
    path.dirname(artifact),
    `.${prepared.role}-${prepared.ordinal}.binding.json`,
  );
  const alias = path.join(tmp, `${prepared.runId}-binding-alias.json`);
  await fs.link(binding, alias);

  await assert.rejects(
    runInputs.verifyWorkflowPackageRunInput(prepared),
    /single link|hardlink|one link|quarantined/i,
  );
  assert.equal(runInputs.readWorkflowPackageRunInput(prepared).state, "quarantined");
  assert.deepEqual(await fs.readFile(artifact), bytes);
  await fs.access(alias);
});

test("cleanup refuses a Run directory symlink redirected outside the input root", async () => {
  const { prepared, bytes } = await stageFixture();
  const { job } = admitAndRegister(prepared);
  jobs.failWorkflowPackageJobAdmission(
    { id: job.id, resourceType: job.resourceType, resourceId: job.resourceId },
    "Fixture failed before submission.",
  );
  const runDirectory = path.join(inputDir, "zerobandwidth-runs", prepared.runId);
  const redirectedDirectory = path.join(tmp, `${prepared.runId}-redirected-run`);
  await fs.rename(runDirectory, redirectedDirectory);
  await fs.symlink(redirectedDirectory, runDirectory);
  const redirectedArtifact = path.join(redirectedDirectory, prepared.filename);

  const cleanup = await runInputs.cleanupEligibleWorkflowPackageRunInput(prepared);
  assert.equal(cleanup.outcome, "quarantined");
  assert.equal(cleanup.input.state, "quarantined");
  assert.deepEqual(await fs.readFile(redirectedArtifact), bytes);
});

test("a changed immutable binding sidecar quarantines while preserving exact artifact bytes", async () => {
  const { prepared, bytes } = await stageFixture();
  admitAndRegister(prepared);
  const identity = { runId: prepared.runId, role: ROLE, ordinal: 0 };
  const binding = path.join(
    inputDir,
    "zerobandwidth-runs",
    prepared.runId,
    `.${ROLE}-0.binding.json`,
  );
  await fs.chmod(binding, 0o644);
  await fs.writeFile(binding, JSON.stringify({ forged: true }));

  await assert.rejects(
    runInputs.verifyWorkflowPackageRunInput(identity),
    /binding claim differs|quarantined/i,
  );
  assert.equal(runInputs.readWorkflowPackageRunInput(identity).state, "quarantined");
  assert.deepEqual(
    await fs.readFile(path.join(inputDir, prepared.relativePath)),
    bytes,
  );
});

test("a missing binding sidecar never claims deletion while artifact bytes remain", async () => {
  const { prepared, bytes } = await stageFixture();
  const { job } = admitAndRegister(prepared);
  jobs.failWorkflowPackageJobAdmission(
    { id: job.id, resourceType: job.resourceType, resourceId: job.resourceId },
    "Fixture failed before submission.",
  );
  const artifact = path.join(inputDir, prepared.relativePath);
  const binding = path.join(
    path.dirname(artifact),
    `.${prepared.role}-${prepared.ordinal}.binding.json`,
  );
  await fs.rm(binding);

  const cleanup = await runInputs.cleanupEligibleWorkflowPackageRunInput(prepared);
  assert.equal(cleanup.outcome, "quarantined");
  assert.equal(cleanup.input.state, "quarantined");
  assert.deepEqual(await fs.readFile(artifact), bytes);
});

test("reconcile finishes an interrupted exact deletion and never erases a mismatched file", async () => {
  const first = await stageFixture();
  const firstAdmission = admitAndRegister(first.prepared);
  jobs.failWorkflowPackageJobAdmission(
    {
      id: firstAdmission.job.id,
      resourceType: firstAdmission.job.resourceType,
      resourceId: firstAdmission.job.resourceId,
    },
    "Fixture failed before submission.",
  );
  db.prepare(
    `UPDATE workflow_package_run_inputs
     SET state = 'deleting', deleting_at = ?
     WHERE run_id = ? AND role = ? AND ordinal = 0`,
  ).run("2026-07-14T12:01:00.000Z", first.runId, ROLE);
  await fs.rm(path.join(inputDir, first.prepared.relativePath));

  const second = await stageFixture();
  const secondAdmission = admitAndRegister(second.prepared);
  jobs.failWorkflowPackageJobAdmission(
    {
      id: secondAdmission.job.id,
      resourceType: secondAdmission.job.resourceType,
      resourceId: secondAdmission.job.resourceId,
    },
    "Fixture failed before submission.",
  );
  const secondIdentity = { runId: second.runId, role: ROLE, ordinal: 0 };
  const secondFile = path.join(inputDir, second.prepared.relativePath);
  await fs.chmod(secondFile, 0o644);
  await fs.writeFile(secondFile, "foreign replacement");

  const summary = await runInputs.reconcileWorkflowPackageRunInputs();
  assert.equal(summary.deleted >= 1, true);
  assert.equal(summary.quarantined >= 1, true);
  assert.equal(runInputs.readWorkflowPackageRunInput({
    runId: first.runId,
    role: ROLE,
    ordinal: 0,
  }).state, "deleted");
  assert.equal(runInputs.readWorkflowPackageRunInput(secondIdentity).state, "quarantined");
  assert.equal(await fs.readFile(secondFile, "utf8"), "foreign replacement");
});

test("reconcile verifies and finishes an interrupted private tombstone deletion", async () => {
  const { prepared } = await stageFixture();
  const admission = admitAndRegister(prepared);
  jobs.failWorkflowPackageJobAdmission(
    {
      id: admission.job.id,
      resourceType: admission.job.resourceType,
      resourceId: admission.job.resourceId,
    },
    "Fixture failed before submission.",
  );
  const deletingAt = "2026-07-14T12:06:00.000Z";
  db.prepare(
    `UPDATE workflow_package_run_inputs
     SET state = 'deleting', deleting_at = ?
     WHERE run_id = ? AND role = ? AND ordinal = 0`,
  ).run(deletingAt, prepared.runId, prepared.role);
  const artifact = path.join(inputDir, prepared.relativePath);
  const tombstone = path.join(
    path.dirname(artifact),
    `.${prepared.filename}.00000000-0000-4000-8000-000000000001.deleting`,
  );
  await fs.rename(artifact, tombstone);

  const summary = await runInputs.reconcileWorkflowPackageRunInputs({
    runId: prepared.runId,
    recordedAt: deletingAt,
  });
  assert.equal(summary.deleted, 1);
  assert.equal(runInputs.readWorkflowPackageRunInput(prepared).state, "deleted");
  await assert.rejects(fs.access(artifact));
  await assert.rejects(fs.access(tombstone));
});

test("reconcile preserves and quarantines a mismatched private tombstone", async () => {
  const { prepared } = await stageFixture();
  const admission = admitAndRegister(prepared);
  jobs.failWorkflowPackageJobAdmission(
    {
      id: admission.job.id,
      resourceType: admission.job.resourceType,
      resourceId: admission.job.resourceId,
    },
    "Fixture failed before submission.",
  );
  const deletingAt = "2026-07-14T12:06:30.000Z";
  db.prepare(
    `UPDATE workflow_package_run_inputs
     SET state = 'deleting', deleting_at = ?
     WHERE run_id = ? AND role = ? AND ordinal = 0`,
  ).run(deletingAt, prepared.runId, prepared.role);
  const artifact = path.join(inputDir, prepared.relativePath);
  const tombstone = path.join(
    path.dirname(artifact),
    `.${prepared.filename}.00000000-0000-4000-8000-000000000002.deleting`,
  );
  await fs.rename(artifact, tombstone);
  await fs.chmod(tombstone, 0o644);
  await fs.writeFile(tombstone, "foreign tombstone bytes");

  const summary = await runInputs.reconcileWorkflowPackageRunInputs({
    runId: prepared.runId,
    recordedAt: deletingAt,
  });
  assert.equal(summary.quarantined, 1);
  assert.equal(runInputs.readWorkflowPackageRunInput(prepared).state, "quarantined");
  await assert.rejects(fs.access(artifact));
  assert.equal(await fs.readFile(tombstone, "utf8"), "foreign tombstone bytes");
});
